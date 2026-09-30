import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type FlipEventRow,
  type FlipPreviewReport,
  type FlipScopeKind,
  type TransitionDayRule,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { Repository, type WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import { flipHooks, type ApprovalReopenSource, type PayImpactEvaluator } from '../index.js'
import { drainRefreshQueue } from '../projections/drain.js'
import { assignablePatternId, ensureCycleCoverage } from '../generator/cycle-cache.js'
import { UlidRowIds, type RowIdSource } from '../row-ids.js'
import { computeFlipPreview } from './preview.js'
import { setFlipConfirmFlag } from './transition.js'

/**
 * THE CONFIRM (spec §2.3) — ONE transaction, and its whole content:
 *
 *   close the current assignment segment at `effective_from` exclusive · open a new
 *   segment from `effective_from` on the new pattern · WRITE the `transition_day_override`
 *   row per touched contract · `refreshRosteringProjection(tx, …)` IN THAT SAME
 *   TRANSACTION · record the `flip_event` with actor, role, reason, scope, the rule
 *   applied, `cutover_moment`, the stored `preview_report` and `affected_contract_ids` ·
 *   call `ApprovalReopenSource.reopen(…)` with the real contract and range.
 *
 * WHAT IS APPLIED IS THE STORED PICTURE, NOT A FRESH ONE. `storedReport.transition_days`
 * carries the exact seconds, rule and pattern ids the actor was shown; confirm writes
 * THOSE, never a value recomputed at this moment — «applying something other than what
 * was previewed is worse than failing» (PD-40, `flip_preview`'s own comment). The ONLY
 * thing recomputed here is the STALENESS CHECK itself: `computeFlipPreview()` runs the
 * SAME walk `preview.ts` ran, on the world as it stands now, and its hash is compared
 * against `flip_preview.inputs_hash`. A mismatch is `409 PreviewStale`; a match means
 * nothing material moved, and only then does confirm apply the stored numbers.
 */

export class ReasonRequired extends DomainError {
  constructor() {
    super({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: 'سبب تأكيد قلب الروستر إلزامي — إجراء حساس (PD-44)',
      messageEn: 'confirming a flip is sensitive (rostering.flip.confirm) and requires a reason',
      details: {},
    })
  }
}

export class PreviewStale extends DomainError {
  constructor(previewId: string, summary: string, previewInputsHash: string, currentInputsHash: string) {
    super({
      code: DOMAIN_ERROR_CODES.PreviewStale,
      status: 409,
      messageAr: `المعاينة ${summary} لم تعد تعكس حالة النظام الحالية`,
      messageEn: `the preview ${summary} no longer reflects the current state — re-preview before confirming`,
      details: {
        preview_id: previewId,
        preview_inputs_hash: previewInputsHash,
        current_inputs_hash: currentInputsHash,
      },
    })
  }
}

function previewSummary(report: FlipPreviewReport, effectiveFromLabel?: string): string {
  return [effectiveFromLabel ?? report.effective_from, report.scope_name_ar, report.new_pattern_name_ar]
    .filter((part): part is string => Boolean(part))
    .join(' · ') || report.scope_kind
}

type StoredPreviewRow = {
  id: string
  actor_id: string
  scope_kind: FlipScopeKind
  scope_ref: string
  effective_from: string
  effective_from_label: string
  new_pattern_id: string
  transition_day_rule_applied: TransitionDayRule
  compensation_allowance_rule_id: string | null
  report: FlipPreviewReport
  inputs_hash: string
  expires_at: string
  consumed_at: string | null
}

async function loadPreview(previewId: string): Promise<StoredPreviewRow | undefined> {
  const { rows } = await appPool().query<StoredPreviewRow>(
    `SELECT id, actor_id, scope_kind, scope_ref, effective_from::text AS effective_from,
            to_char(effective_from, 'DD/MM/YYYY') AS effective_from_label,
            new_pattern_id, transition_day_rule_applied, compensation_allowance_rule_id,
            report, inputs_hash, expires_at::text AS expires_at, consumed_at::text AS consumed_at
       FROM flip_preview WHERE id = $1`,
    [previewId],
  )
  return rows[0]
}

type SegmentRow = { id: string; roster_pattern_id: string; valid_from: string; valid_to: string | null }

/** `pattern_assignment` — the one table this file writes besides `transition_day_override`
 *  and `flip_event`, audited exactly the way `assignment.service.ts` audits its own writes. */
class ConfirmAssignmentRepository extends Repository<Record<string, unknown>> {
  protected readonly table = 'pattern_assignment'

  async findCovering(contractId: string, date: string): Promise<SegmentRow | undefined> {
    const { rows } = await this.tx().query<SegmentRow>(
      `SELECT id, roster_pattern_id, valid_from::text AS valid_from, valid_to::text AS valid_to
         FROM pattern_assignment
        WHERE employment_contract_id = $1
          AND valid_from <= $2::date
          AND (valid_to IS NULL OR $2::date < valid_to)`,
      [contractId, date],
    )
    return rows[0]
  }

  async close(segment: SegmentRow, effectiveFrom: string, ctx: WriteContext): Promise<void> {
    await this.writeAudited({ ...ctx, action: 'update', before: segment }, async (tx) => {
      const { rows } = await tx.query(
        'UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1 RETURNING *',
        [segment.id, effectiveFrom],
      )
      return rows[0] as Record<string, unknown>
    })
  }

  async open(args: {
    personId: string
    contractId: string
    departmentId: string | null
    patternId: string
    effectiveFrom: string
    flipEventId: string
    ids: RowIdSource
    ctx: WriteContext
  }): Promise<void> {
    await this.writeAudited({ ...args.ctx, action: 'create' }, async (tx) => {
      // 0735: the incoming segment follows its cycle, not the snapshot the flip named.
      const rosterPatternId = await assignablePatternId(tx, args.patternId)
      const { rows } = await tx.query(
        `INSERT INTO pattern_assignment
           (id, person_id, employment_contract_id, department_id, roster_pattern_id,
            valid_from, valid_to, reason, flip_event_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::date, NULL, $7, $8, $9)
         RETURNING *`,
        [
          // (contract, first day) is the segment's own identity: `pattern_assignment`'s
          // EXCLUDE already refuses a second segment covering that day for that contract.
          args.ids.newId('pattern_assignment', `${args.contractId}:${args.effectiveFrom}`),
          args.personId,
          args.contractId,
          args.departmentId,
          rosterPatternId,
          args.effectiveFrom,
          args.ctx.reason ?? null,
          args.flipEventId,
          args.ctx.actorId,
        ],
      )
      return rows[0] as Record<string, unknown>
    })
  }
}

class FlipEventRepository extends Repository<Record<string, unknown>> {
  protected readonly table = 'flip_event'

  async record(args: {
    id: string
    scopeKind: FlipScopeKind
    scopeRef: string
    effectiveFrom: string
    newPatternId: string
    ruleApplied: TransitionDayRule
    cutoverMoment: string | null
    previewReport: FlipPreviewReport
    previewInputsHash: string
    affectedContractIds: readonly string[]
    compensationAllowanceRuleId: string | null
    ctx: WriteContext
  }): Promise<FlipEventRow> {
    const row = await this.writeAudited(
      { ...args.ctx, action: 'create', entityId: args.id },
      async (tx) => {
        const { rows } = await tx.query(
          `WITH ins AS (
             INSERT INTO flip_event
               (id, actor_id, authorised_role, effective_from, scope_kind, scope_ref,
                new_pattern_id, transition_day_rule_applied, reason, cutover_moment,
                preview_report, preview_inputs_hash, affected_contract_ids,
                compensation_allowance_rule_id)
             VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10::time, $11::jsonb, $12,
                     $13::text[], $14)
             RETURNING *
           )
           SELECT ins.id, ins.legal_entity_id, ins.actor_id, ins.authorised_role,
                  authorised_role_ref.name_ar AS authorised_role_name_ar,
                  decided_at::text AS decided_at, effective_from::text AS effective_from,
                  ins.scope_kind, ins.scope_ref, ins.new_pattern_id, ins.transition_day_rule_applied, ins.reason,
                  ins.preview_report->>'scope_name_ar' AS scope_name_ar,
                  ins.preview_report->>'new_pattern_name_ar' AS new_pattern_name_ar,
                  to_char(ins.cutover_moment, 'HH24:MI') AS cutover_moment, ins.preview_report,
                  ins.affected_contract_ids, ins.compensation_allowance_rule_id,
                  ins.created_at::text AS created_at
             FROM ins
             LEFT JOIN role authorised_role_ref ON authorised_role_ref.code = ins.authorised_role`,
          [
            args.id,
            args.ctx.actorId,
            args.ctx.actorRole,
            args.effectiveFrom,
            args.scopeKind,
            args.scopeRef,
            args.newPatternId,
            args.ruleApplied,
            args.ctx.reason,
            args.cutoverMoment,
            JSON.stringify(args.previewReport),
            args.previewInputsHash,
            [...args.affectedContractIds],
            args.compensationAllowanceRuleId,
          ],
        )
        return rows[0] as Record<string, unknown>
      },
    )
    return row as unknown as FlipEventRow
  }
}

type ContractDepartment = { department_id: string | null; person_id: string; legal_entity_id: string }

async function contractDepartment(tx: Tx, contractId: string): Promise<ContractDepartment> {
  const { rows } = await tx.query<ContractDepartment>(
    'SELECT department_id, person_id, legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const row = rows[0]
  if (!row) throw new Error(`employment contract ${contractId} does not exist`)
  return row
}

export type ConfirmDeps = {
  approvals: ApprovalReopenSource
  payImpact: PayImpactEvaluator
  /**
   * Where the three rows a confirm writes get their ids. Omitted everywhere except
   * `pnpm db:seed`, which passes a derived source so a from-scratch re-seed reproduces
   * every `flip_event`, `pattern_assignment` and `transition_day_override` id (PD-100).
   */
  ids?: RowIdSource
}

export async function confirmFlip(
  previewId: string,
  reason: string,
  ctx: WriteContext,
  deps: ConfirmDeps,
): Promise<FlipEventRow> {
  const trimmedReason = (reason ?? '').trim()
  if (trimmedReason.length < 3) throw new ReasonRequired()

  const stored = await loadPreview(previewId)
  // Unknown id and "not this actor's preview" answer identically: naming a preview the
  // caller may not see is itself a disclosure (flip-preview-stale.spec.ts's own reasoning).
  if (!stored || stored.actor_id !== ctx.actorId) {
    throw new Error(`flip_preview ${previewId} does not exist`)
  }

  // A preview already spent, or one whose 30 minutes ran out, cannot be confirmed again —
  // both are folded into `PreviewStale` rather than a third code, because the remedy is
  // identical either way: take a new preview.
  if (stored.consumed_at) {
    throw new PreviewStale(
      previewId,
      previewSummary(stored.report, stored.effective_from_label),
      stored.inputs_hash,
      'consumed',
    )
  }
  if (Date.now() > Date.parse(stored.expires_at)) {
    throw new PreviewStale(
      previewId,
      previewSummary(stored.report, stored.effective_from_label),
      stored.inputs_hash,
      'expired',
    )
  }

  const { hash: currentHash } = await computeFlipPreview(
    {
      scope_kind: stored.scope_kind,
      scope_ref: stored.scope_ref,
      effective_from: stored.effective_from,
      new_pattern_id: stored.new_pattern_id,
      transition_day_rule: stored.transition_day_rule_applied,
      compensation_allowance_rule_id: stored.compensation_allowance_rule_id,
    },
    deps,
  )
  if (currentHash !== stored.inputs_hash) {
    throw new PreviewStale(
      previewId,
      previewSummary(stored.report, stored.effective_from_label),
      stored.inputs_hash,
      currentHash,
    )
  }

  const report = stored.report
  const ids = deps.ids ?? UlidRowIds
  // A flip is identified by what it decided: this scope, on this date, onto this pattern.
  // A second, genuinely different flip of the same scope on the same day onto the same
  // pattern is not a thing the seed does; under a derived source it would collide on the
  // primary key and say so, which is the honest failure (PD-100).
  const flipEventId = ids.newId(
    'flip_event',
    `${report.scope_kind}:${report.scope_ref}:${report.effective_from}:${report.new_pattern_id}`,
  )

  return inTransaction(async (tx) => {
    // Classification freshness (30 Sep 2026): confirm closes the current assignment and
    // opens the replacement from effective_from onward for every affected contract. Check
    // that exact contract/date scope before recording the event or changing the roster.
    await assertNoFrozenPeriod(tx, {
      contractIds: report.affected_contract_ids,
      from: report.effective_from,
      to: null,
    })

    const assignments = new ConfirmAssignmentRepository()
    const events = new FlipEventRepository()

    // The event FIRST: both `pattern_assignment.flip_event_id` and
    // `transition_day_override.flip_event_id` are `NOT NULL REFERENCES flip_event(id)`, so
    // the row every other write points at has to exist before they do.
    const event = await events.record({
      id: flipEventId,
      scopeKind: report.scope_kind,
      scopeRef: report.scope_ref,
      effectiveFrom: report.effective_from,
      newPatternId: report.new_pattern_id,
      ruleApplied: report.transition_day_rule_applied,
      cutoverMoment: report.cutover_moment,
      previewReport: report,
      previewInputsHash: stored.inputs_hash,
      affectedContractIds: report.affected_contract_ids,
      compensationAllowanceRuleId: stored.compensation_allowance_rule_id,
      ctx: { ...ctx, reason: trimmedReason },
    })

    for (const day of report.transition_days) {
      const covering = await assignments.findCovering(day.employment_contract_id, report.effective_from)
      if (!covering) {
        throw new Error(
          `pattern_assignment covering ${day.employment_contract_id} on ${report.effective_from} ` +
            'no longer exists — this should have been caught as a stale preview',
        )
      }
      const { department_id, person_id } = await contractDepartment(tx, day.employment_contract_id)

      await assignments.close(covering, report.effective_from, ctx)
      await assignments.open({
        personId: person_id,
        contractId: day.employment_contract_id,
        departmentId: department_id,
        patternId: report.new_pattern_id,
        effectiveFrom: report.effective_from,
        flipEventId,
        ids,
        ctx,
      })

      await setFlipConfirmFlag(tx, true)
      await tx.query(
        `INSERT INTO transition_day_override
           (id, employment_contract_id, date, seconds, day_kind, rule_applied,
            outgoing_pattern_id, incoming_pattern_id, outgoing_seconds, incoming_seconds,
            flip_event_id)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          // `transition_day_override` is UNIQUE (employment_contract_id, date) — the row's
          // own identity, so the key is that pair and nothing else.
          ids.newId('transition_day_override', `${day.employment_contract_id}:${day.date}`),
          day.employment_contract_id,
          day.date,
          day.seconds,
          day.day_kind,
          day.rule_applied,
          day.outgoing_pattern_id,
          day.incoming_pattern_id,
          day.outgoing_seconds,
          day.incoming_seconds,
          flipEventId,
        ],
      )
      await setFlipConfirmFlag(tx, false)
    }

    // 0735: the opened segments' cycle patterns are cached over their whole windows first.
    await ensureCycleCoverage(tx, { contractIds: report.affected_contract_ids })

    // spec §2.4: the interactive path awaits its own refresh. The closed and opened
    // `pattern_assignment` segments (and the transition-day override) above are exactly the
    // writes 0201's triggers enqueue, so the flip drains the queue on THIS tx — the same
    // call the assignment and holiday writers make — rather than recomputing a scoped
    // projection directly. `drainRefreshQueue` refreshes the projection for every
    // outstanding pair (the flip's among them) AND runs each registered consumer, so the
    // classification run the flip owes commits with the flip (P4-FIX-12c). `ctx` travels
    // through so the run carries the confirming actor.
    await drainRefreshQueue(tx, ctx)

    for (const contractId of report.affected_contract_ids) {
      await deps.approvals.reopen(contractId, report.effective_from, flipEventId)

      // P6-T04 ADDITIVE: `ApprovalReopenSource` above stays `NoApprovals` (a landed
      // phase-2 gate pins `preview.reopen_source` to it — `flip/reopen-hooks.ts`'s own
      // header) — this is a SEPARATE registry, fired in the SAME transaction, that
      // actually re-opens the touched approved days' client items and internal chain
      // position (FR-ROS-6). `contractDepartment` is re-read here (not carried from the
      // `transition_days` loop above) because `affected_contract_ids` is its own list.
      const identity = await contractDepartment(tx, contractId)
      await flipHooks.run({
        tx,
        legalEntityId: identity.legal_entity_id,
        contractId,
        personId: identity.person_id,
        actorId: ctx.actorId,
        dates: [report.effective_from],
      })
    }

    await tx.query(
      `UPDATE flip_preview SET consumed_at = now(), consumed_by_flip_event_id = $2 WHERE id = $1`,
      [previewId, flipEventId],
    )

    return event
  })
}
