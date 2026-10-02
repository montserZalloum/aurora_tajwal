import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  patternFitsDepartment,
  type FlipHoursDelta,
  type FlipPayImpact,
  type FlipPreviewReport,
  type FlipReopenSource,
  type FlipScopeKind,
  type StationKind,
  type TargetingSubject,
  type TransitionDayPreview,
  type TransitionDayRule,
} from '@tajwal/contracts'
import { contractSubject } from '../../../kernel/identity/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import type { ApprovalReopenSource, PayImpactEvaluator } from '../index.js'
import { refreshRosteringProjection } from '../index.js'
import { computeTransitionDay, resolveTransitionDayRule, setFlipConfirmFlag } from './transition.js'

/**
 * THE PREVIEW (spec §2.3, §4; CONVENTIONS §4's no-bulk-change-without-a-preview law).
 *
 * `computeFlipPreview()` is the ONE computation both the public `preview()` (this file's
 * `previewFlip`) and `confirm.ts`'s staleness check run — the same walk, twice, with
 * nothing in between but whatever the world did. The two callers differ only in what they
 * do with the result: `preview()` persists it as a row (PD-74) and hands it back;
 * `confirm.ts` hashes it and compares the hash to the one the actor was shown, never
 * touching the database with what it computes.
 *
 * WHY THE BEFORE/AFTER WALK NEVER COMMITS. Both numbers come from
 * `refreshRosteringProjection(tx, …)` — the same function `read.ts` and phase 5's payroll
 * run call — because re-deriving `rostering_projection_walk()`'s SQL in TypeScript would be
 * a second place for that arithmetic to disagree with the one the corpus is checked
 * against. The "after" figure additionally needs the flip's OWN writes (the closed and
 * opened segments, the transition day) to exist for the walk to see them. So the whole
 * thing — the "before" refresh, the simulated writes, the "after" refresh — runs on ONE
 * throwaway connection inside a transaction that is ALWAYS rolled back
 * (`withScratchConnection`), never the ambient request transaction: a preview that left
 * even the "before" refresh's own upsert standing would fail
 * `flip-preview-stale.spec.ts`'s `flipFootprint().projections` count, which is exactly what
 * "a preview is a computation, not a write" means at the row level.
 *
 * `transition_day_override.flip_event_id` is `NOT NULL REFERENCES flip_event(id)`, so the
 * simulation stages exactly one throwaway `flip_event` row too — inside the SAME scratch
 * transaction, gone with everything else the moment it rolls back — purely to give the
 * simulated override row a foreign key to point at.
 */

const OVER_16H_SECONDS = 16 * 3600
const PREVIEW_TTL_MS = 30 * 60 * 1000

export class BackdatedFlip extends DomainError {
  constructor(effectiveFrom: string, todayValue: string) {
    super({
      code: DOMAIN_ERROR_CODES.BackdatedFlip,
      status: 409,
      messageAr: `تاريخ التطبيق ${effectiveFrom} أقدم من اليوم ${todayValue} — القلب يسري للأمام فقط`,
      messageEn: `effective_from ${effectiveFrom} is before today (${todayValue}, Asia/Amman) — a flip is forward-only`,
      details: { effective_from: effectiveFrom, today: todayValue },
    })
  }
}

/**
 * PD-79, and PD-101 for its one exception.
 *
 * `asOf` defaults to the clock and every HTTP caller leaves it there — a flip a person
 * requests today may not be dated yesterday, because the days between have already been
 * approved and paid against the roster that was in force. `pnpm db:seed` is the one caller
 * that passes it, and it passes a DATE, not a clock: the seed is not making a decision, it
 * is RECONSTRUCTING one the demo database is supposed to already contain (spec §6's second
 * segment from 2026-06-16, so R-11 opens on real transition days and R-7 shows a past month
 * with one in it). A seeded flip dated from `today()` would move every time somebody
 * re-seeded, and «idempotent means IDENTICAL» is the property `p2/keys.ts` exists to hold.
 *
 * It is a date and not a `() => Date` deliberately: a clock seam would let any caller drift
 * the guard silently, while a date makes the exception a value somebody had to write down.
 */
export function assertForwardOnly(effectiveFrom: string, asOf?: string): void {
  const todayValue = asOf ?? today()
  if (effectiveFrom < todayValue) throw new BackdatedFlip(effectiveFrom, todayValue)
}

/** `yyyy-MM-dd` → `yyyy-MM`, the projection's own period grain. */
export function periodOf(date: string): string {
  return date.slice(0, 7)
}

type Queryable = Pick<Tx, 'query'>

async function scopeCandidates(
  tx: Queryable,
  scopeKind: FlipScopeKind,
  scopeRef: string,
): Promise<string[]> {
  if (scopeKind === 'contract') return [scopeRef]
  const column = scopeKind === 'department' ? 'department_id' : 'site_id'
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM employment_contract WHERE ${column} = $1`,
    [scopeRef],
  )
  return rows.map((row) => row.id)
}

type TouchedContract = {
  contractId: string
  personId: string
  departmentId: string | null
  siteId: string
  legalEntityCode: string
  attendanceType: string | null
  segmentId: string
  outgoingPatternId: string
  outgoingPatternCode: string
  outgoingPatternNameAr: string
}

type TouchedRow = {
  contract_id: string
  person_id: string
  department_id: string | null
  site_id: string
  legal_entity_code: string
  attendance_type: string | null
  segment_id: string
  outgoing_pattern_id: string
  outgoing_pattern_code: string
  outgoing_pattern_name_ar: string
}

/** Every contract in scope that has a segment covering `date` (spec §2.3's own filter). */
async function touchedContracts(
  tx: Queryable,
  candidateIds: readonly string[],
  date: string,
): Promise<TouchedContract[]> {
  if (candidateIds.length === 0) return []
  const { rows } = await tx.query<TouchedRow>(
    `SELECT ec.id AS contract_id, ec.person_id, ec.department_id, ec.site_id,
            le.code AS legal_entity_code, ec.attendance_type,
            pa.id AS segment_id, pa.roster_pattern_id AS outgoing_pattern_id,
            rp.code AS outgoing_pattern_code, rp.name_ar AS outgoing_pattern_name_ar
       FROM employment_contract ec
       JOIN legal_entity le ON le.id = ec.legal_entity_id
       JOIN pattern_assignment pa ON pa.employment_contract_id = ec.id
       JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
      WHERE ec.id = ANY($1::text[])
        AND pa.valid_from <= $2::date
        AND (pa.valid_to IS NULL OR $2::date < pa.valid_to)
      ORDER BY ec.id`,
    [[...candidateIds], date],
  )
  return rows.map((row) => ({
    contractId: row.contract_id,
    personId: row.person_id,
    departmentId: row.department_id,
    siteId: row.site_id,
    legalEntityCode: row.legal_entity_code,
    attendanceType: row.attendance_type,
    segmentId: row.segment_id,
    outgoingPatternId: row.outgoing_pattern_id,
    outgoingPatternCode: row.outgoing_pattern_code,
    outgoingPatternNameAr: row.outgoing_pattern_name_ar,
  }))
}

async function patternCode(tx: Queryable, patternId: string): Promise<{ code: string; name_ar: string }> {
  const { rows } = await tx.query<{ code: string; name_ar: string }>(
    'SELECT code, name_ar FROM roster_pattern WHERE id = $1',
    [patternId],
  )
  const pattern = rows[0]
  if (!pattern) throw new Error(`roster_pattern ${patternId} does not exist`)
  return pattern
}

/**
 * PD-503: the pattern a flip moves people onto has to fit every one of them — their
 * contract's site, and their department unless it is site-wide. Refused here, before the
 * simulation, rather than left to `pattern_assignment_contract_guard` (0311) mid-way through
 * the scratch writes; `confirmFlip` recomputes this preview first, so it is covered too.
 */
async function assertPatternFitsTouched(
  tx: Queryable,
  patternId: string,
  touched: readonly TouchedContract[],
): Promise<void> {
  const { rows } = await tx.query<{ scope_site_id: string; scope_department_id: string | null }>(
    'SELECT scope_site_id, scope_department_id FROM roster_pattern WHERE id = $1',
    [patternId],
  )
  const pattern = rows[0]
  if (!pattern) return
  const misfits = touched.filter((contract) =>
    contract.siteId !== pattern.scope_site_id || !patternFitsDepartment(pattern, contract.departmentId))
  if (misfits.length === 0) return
  const ids = misfits.map((contract) => contract.contractId)
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: `النمط الجديد لا يناسب ${misfits.length} من العقود المشمولة — اختر نمطاً لقسمهم أو لكل أقسام الموقع`,
    messageEn: `request body failed validation: new_pattern_id: pattern ${patternId} does not fit contracts ${ids.join(', ')}`,
    details: {
      fields: [{
        path: 'new_pattern_id',
        code: 'pattern_scope_mismatch',
        message_en: `pattern ${patternId} is not of these contracts' site or department: ${ids.join(', ')}`,
        message_ar: 'النمط ليس من موقع العقود المشمولة أو ليس لقسمها',
      }],
      contract_ids: ids,
    },
  })
}

async function scopeName(tx: Queryable, scopeKind: FlipScopeKind, scopeRef: string): Promise<string | null> {
  if (scopeKind === 'site' || scopeKind === 'department') {
    const table = scopeKind === 'site' ? 'site' : 'department'
    const { rows } = await tx.query<{ name_ar: string | null }>(
      `SELECT name_ar FROM ${table} WHERE id = $1`,
      [scopeRef],
    )
    return rows[0]?.name_ar ?? null
  }
  const { rows } = await tx.query<{ name_ar: string | null }>(
    `SELECT p.name_ar
       FROM employment_contract ec
       JOIN person p ON p.id = ec.person_id
      WHERE ec.id = $1`,
    [scopeRef],
  )
  return rows[0]?.name_ar ?? null
}

/**
 * The vector the middle precedence level (a `transition_day` RULE) resolves against — the
 * shared runtime builder (`kernel/identity`'s `contractSubject`), so a client-, contract- or
 * tag-targeted transition rule wins here as the completeness check says it does.
 */
async function subjectOf(tx: Queryable, contract: TouchedContract, date: string): Promise<TargetingSubject> {
  const subject = await contractSubject(tx, { employmentContractId: contract.contractId, date })
  if (!subject) throw new Error(`flip preview: no targeting subject for contract ${contract.contractId}`)
  return subject
}

/**
 * Resolves the rule and computes the day, per contract — a pure read, no writes.
 *
 * `cutover_moment` is returned ALONGSIDE the `TransitionDayPreview`, not inside it: the
 * wire type carries one per DAY (spec's own R-6/R-11 row), while the report carries one
 * per FLIP (س6's answer, PD-69) — the two are related but not the same field, and only the
 * caller assembling the report needs the second.
 */
async function transitionDayFor(
  tx: Queryable,
  contract: TouchedContract,
  incomingPatternId: string,
  incomingPattern: { code: string; name_ar: string },
  perEventRule: TransitionDayRule | null,
  date: string,
): Promise<{ preview: TransitionDayPreview; cutoverMoment: string | null }> {
  const resolved = await resolveTransitionDayRule({
    tx,
    perEventRule,
    outgoingPatternId: contract.outgoingPatternId,
    subject: await subjectOf(tx, contract, date),
  })
  const day = await computeTransitionDay({
    tx,
    rule: resolved.rule,
    outgoingPatternId: contract.outgoingPatternId,
    incomingPatternId,
    date,
  })
  return {
    preview: {
      employment_contract_id: contract.contractId,
      person_id: contract.personId,
      date,
      rule_applied: day.rule_applied,
      day_kind: day.day_kind,
      outgoing_seconds: day.outgoing_seconds,
      incoming_seconds: day.incoming_seconds,
      seconds: day.seconds,
      outgoing_pattern_id: contract.outgoingPatternId,
      outgoing_pattern_code: contract.outgoingPatternCode,
      outgoing_pattern_name_ar: contract.outgoingPatternNameAr,
      incoming_pattern_id: incomingPatternId,
      incoming_pattern_code: incomingPattern.code,
      incoming_pattern_name_ar: incomingPattern.name_ar,
      over_16h: day.seconds > OVER_16H_SECONDS,
    },
    cutoverMoment: day.cutover_moment,
  }
}

type ProjectionSnapshot = { required_seconds: number; roster_seconds: number }

async function readProjectionSnapshot(
  tx: Queryable,
  contractIds: readonly string[],
  period: string,
): Promise<Map<string, ProjectionSnapshot>> {
  if (contractIds.length === 0) return new Map()
  const { rows } = await tx.query<{
    employment_contract_id: string
    required_seconds: number
    roster_seconds: number
  }>(
    `SELECT employment_contract_id, required_seconds, roster_seconds
       FROM rostering_projection
      WHERE employment_contract_id = ANY($1::text[]) AND period = $2 AND face = 'payroll'`,
    [[...contractIds], period],
  )
  const map = new Map<string, ProjectionSnapshot>()
  for (const row of rows) {
    map.set(row.employment_contract_id, {
      required_seconds: row.required_seconds,
      roster_seconds: row.roster_seconds,
    })
  }
  return map
}

/** Runs `fn` on its own connection, inside a transaction that is ALWAYS rolled back. */
async function withScratchConnection<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await appPool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('ROLLBACK')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/** The hypothetical writes a confirm of this preview would make — staged, never committed. */
async function simulateFlip(
  tx: Tx,
  touched: readonly TouchedContract[],
  days: ReadonlyMap<string, TransitionDayPreview>,
  scopeKind: FlipScopeKind,
  scopeRef: string,
  newPatternId: string,
  effectiveFrom: string,
): Promise<void> {
  if (touched.length === 0) return

  const anyRule = days.values().next().value?.rule_applied ?? 'enforced_rest'
  const simulatedEventId = ulid()
  await tx.query(
    `INSERT INTO flip_event
       (id, actor_id, authorised_role, effective_from, scope_kind, scope_ref, new_pattern_id,
        transition_day_rule_applied, reason, preview_report, preview_inputs_hash,
        affected_contract_ids)
     VALUES ($1, 'flip-preview', 'system', $2::date, $3, $4, $5, $6,
             'preview simulation — never committed', '{}'::jsonb, 'n/a', '{}')`,
    [simulatedEventId, effectiveFrom, scopeKind, scopeRef, newPatternId, anyRule],
  )

  for (const contract of touched) {
    await tx.query('UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1', [
      contract.segmentId,
      effectiveFrom,
    ])
    await tx.query(
      `INSERT INTO pattern_assignment
         (id, person_id, employment_contract_id, department_id, roster_pattern_id,
          valid_from, valid_to, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, NULL, 'flip-preview-simulation')`,
      [ulid(), contract.personId, contract.contractId, contract.departmentId, newPatternId, effectiveFrom],
    )

    const day = days.get(contract.contractId)
    if (!day) continue
    await setFlipConfirmFlag(tx, true)
    await tx.query(
      `INSERT INTO transition_day_override
         (id, employment_contract_id, date, seconds, day_kind, rule_applied,
          outgoing_pattern_id, incoming_pattern_id, outgoing_seconds, incoming_seconds,
          flip_event_id)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ulid(),
        contract.contractId,
        effectiveFrom,
        day.seconds,
        day.day_kind,
        day.rule_applied,
        day.outgoing_pattern_id,
        day.incoming_pattern_id,
        day.outgoing_seconds,
        day.incoming_seconds,
        simulatedEventId,
      ],
    )
    await setFlipConfirmFlag(tx, false)
  }
}

export type FlipPreviewComputation = {
  scope_kind: FlipScopeKind
  scope_ref: string
  scope_name_ar: string | null
  effective_from: string
  new_pattern_id: string
  new_pattern_code: string
  new_pattern_name_ar: string
  transition_day_rule_applied: TransitionDayRule
  cutover_moment: string | null
  compensation_allowance_rule_id: string | null
  affected_contract_ids: string[]
  transition_days: TransitionDayPreview[]
  hours_deltas: FlipHoursDelta[]
  pay_impact: FlipPayImpact[]
  reopen_days: Array<{
    employment_contract_id: string
    date: string
    station: StationKind
    approval_state: 'completed' | 'in_chain'
  }>
  reopen_source: FlipReopenSource
}

/** Sha256 over everything a "the world moved" check must be sensitive to — never the pay
 *  impact or the re-open list, neither of which moves with a holiday or a shortened segment. */
export function previewInputsHash(computation: FlipPreviewComputation): string {
  const canonical = JSON.stringify({
    scope_kind: computation.scope_kind,
    scope_ref: computation.scope_ref,
    effective_from: computation.effective_from,
    new_pattern_id: computation.new_pattern_id,
    transition_day_rule_applied: computation.transition_day_rule_applied,
    cutover_moment: computation.cutover_moment,
    compensation_allowance_rule_id: computation.compensation_allowance_rule_id,
    affected_contract_ids: [...computation.affected_contract_ids].toSorted(),
    transition_days: computation.transition_days
      .toSorted((a, b) => a.employment_contract_id.localeCompare(b.employment_contract_id))
      .map((day) => [
        day.employment_contract_id,
        day.date,
        day.rule_applied,
        day.day_kind,
        day.outgoing_seconds,
        day.incoming_seconds,
        day.seconds,
        day.outgoing_pattern_id,
        day.incoming_pattern_id,
      ]),
    hours_deltas: computation.hours_deltas
      .toSorted((a, b) =>
        `${a.employment_contract_id}${a.period}`.localeCompare(`${b.employment_contract_id}${b.period}`),
      )
      .map((delta) => [
        delta.employment_contract_id,
        delta.period,
        delta.required_seconds_before,
        delta.required_seconds_after,
        delta.roster_seconds_before,
        delta.roster_seconds_after,
      ]),
  })
  return createHash('sha256').update(canonical).digest('hex')
}

export type FlipComputationInput = {
  scope_kind: FlipScopeKind
  scope_ref: string
  effective_from: string
  new_pattern_id: string
  transition_day_rule: TransitionDayRule | null
  /** FR-PAY-14, off by default. Not part of the preview report; carried through to the
   *  stored `flip_preview`/`flip_event` rows so phase 5's grant hook has it. */
  compensation_allowance_rule_id: string | null
}

export type FlipComputationDeps = {
  approvals: ApprovalReopenSource
  payImpact: PayImpactEvaluator
  /**
   * The date the forward-only guard compares against (PD-101). Omitted by every HTTP
   * caller, which gets `today()` in Asia/Amman. `pnpm db:seed` passes the date it is
   * reconstructing a past decision from — see `assertForwardOnly`.
   */
  asOf?: string
}

/**
 * The one walk `preview()` and `confirm.ts`'s staleness check both run. Writes nothing
 * that survives it — every write below happens on a scratch connection inside a
 * transaction that is unconditionally rolled back (`withScratchConnection`).
 */
/**
 * 0745: a flip changes the pattern under every day from `effective_from` on. A pending or
 * approved coverage exception proved its hour balance against the roster of its own window;
 * a flip inside that window would silently void the proof. Refused — the exception is
 * revoked (or runs out) first. Confirm recomputes this preview, so it is covered too.
 */
async function assertNoCoverageExceptionFrom(
  tx: Queryable,
  touched: readonly TouchedContract[],
  effectiveFrom: string,
): Promise<void> {
  if (touched.length === 0) return
  const { rows } = await tx.query<{ id: string; employment_contract_id: string; from_date: string; to_date: string }>(
    `SELECT id, employment_contract_id, from_date::text AS from_date, to_date::text AS to_date
       FROM roster_coverage_exception
      WHERE employment_contract_id = ANY($1::text[])
        AND status IN ('pending', 'approved')
        AND to_date >= $2::date
      ORDER BY from_date, id
      LIMIT 1`,
    [touched.map((t) => t.contractId), effectiveFrom],
  )
  const exception = rows[0]
  if (!exception) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.CoverageExceptionOverlap,
    status: 409,
    messageAr: `يوجد استثناء تغطية (${exception.from_date} – ${exception.to_date}) على روستر أحد الموظفين المشمولين — اسحبه أو انتظر انتهاءه قبل القلب`,
    messageEn:
      `coverage exception ${exception.id} (${exception.from_date}..${exception.to_date}) on contract ` +
      `${exception.employment_contract_id} rests on the roster this flip would change`,
    details: { conflicting_exception_id: exception.id, employment_contract_id: exception.employment_contract_id },
  })
}

export async function computeFlipPreview(
  input: FlipComputationInput,
  deps: FlipComputationDeps,
): Promise<{ computation: FlipPreviewComputation; hash: string }> {
  const period = periodOf(input.effective_from)

  const computation = await withScratchConnection(async (tx) => {
    const candidateIds = await scopeCandidates(tx, input.scope_kind, input.scope_ref)
    const touched = await touchedContracts(tx, candidateIds, input.effective_from)
    const newPattern = await patternCode(tx, input.new_pattern_id)
    await assertPatternFitsTouched(tx, input.new_pattern_id, touched)
    await assertNoCoverageExceptionFrom(tx, touched, input.effective_from)
    const scopeNameAr = await scopeName(tx, input.scope_kind, input.scope_ref)

    const days = new Map<string, TransitionDayPreview>()
    const cutoverMoments = new Map<string, string | null>()
    for (const contract of touched) {
      const { preview, cutoverMoment } = await transitionDayFor(
        tx,
        contract,
        input.new_pattern_id,
        newPattern,
        input.transition_day_rule,
        input.effective_from,
      )
      days.set(contract.contractId, preview)
      cutoverMoments.set(contract.contractId, cutoverMoment)
    }

    const contractIds = touched.map((t) => t.contractId)

    // BEFORE — the walk as the world stands right now.
    await refreshRosteringProjection(tx, { contractIds, periods: [period] })
    const before = await readProjectionSnapshot(tx, contractIds, period)

    // THE HYPOTHETICAL WRITES, staged only for this scratch transaction.
    await simulateFlip(
      tx,
      touched,
      days,
      input.scope_kind,
      input.scope_ref,
      input.new_pattern_id,
      input.effective_from,
    )

    // AFTER — the same walk, over the hypothetical world.
    await refreshRosteringProjection(tx, { contractIds, periods: [period] })
    const after = await readProjectionSnapshot(tx, contractIds, period)

    const hoursDeltas: FlipHoursDelta[] = touched.map((contract) => {
      const b = before.get(contract.contractId) ?? { required_seconds: 0, roster_seconds: 0 }
      const a = after.get(contract.contractId) ?? { required_seconds: 0, roster_seconds: 0 }
      return {
        employment_contract_id: contract.contractId,
        period,
        required_seconds_before: b.required_seconds,
        required_seconds_after: a.required_seconds,
        roster_seconds_before: b.roster_seconds,
        roster_seconds_after: a.roster_seconds,
      }
    })

    const payImpact: FlipPayImpact[] = []
    for (const contract of touched) {
      const impact = await deps.payImpact.indicative(
        contract.contractId,
        [period],
        { rosterPatternId: contract.outgoingPatternId },
        { rosterPatternId: input.new_pattern_id },
      )
      payImpact.push(...impact)
    }

    const reopenDays: Array<{
      employment_contract_id: string
      date: string
      station: StationKind
      approval_state: 'completed' | 'in_chain'
    }> = []
    for (const contract of touched) {
      const contractDays = await deps.approvals.touchedApprovedDays(contract.contractId, input.effective_from)
      reopenDays.push(...contractDays)
    }

    const transitionDays = [...days.values()]
    const first = transitionDays[0]
    const firstCutover = first ? (cutoverMoments.get(first.employment_contract_id) ?? null) : null

    return {
      scope_kind: input.scope_kind,
      scope_ref: input.scope_ref,
      scope_name_ar: scopeNameAr,
      effective_from: input.effective_from,
      new_pattern_id: input.new_pattern_id,
      new_pattern_code: newPattern.code,
      new_pattern_name_ar: newPattern.name_ar,
      // spec §4's report carries ONE rule and ONE cutover moment; every gate this phase
      // ships flips a single contract, so the first (and, in every tested case, only)
      // touched contract's resolution is what the report names. A multi-contract flip
      // whose contracts resolve to DIFFERENT rules is a real open question this phase
      // does not have a gate for — recorded in the handoff, not invented shut here.
      transition_day_rule_applied: first?.rule_applied ?? 'split_at_handover',
      cutover_moment: firstCutover,
      compensation_allowance_rule_id: input.compensation_allowance_rule_id,
      affected_contract_ids: contractIds,
      transition_days: transitionDays,
      hours_deltas: hoursDeltas,
      pay_impact: payImpact,
      reopen_days: reopenDays,
      reopen_source: deps.approvals.name,
    } satisfies FlipPreviewComputation
  })

  return { computation, hash: previewInputsHash(computation) }
}

/**
 * `POST /flips?preview=true` — the public preview (spec §4). Forward-only (PD-79), and a
 * ROW when it succeeds (PD-74): `flip_preview` outlives this request so `confirm.ts` can
 * take a `preview_id` in a LATER one.
 */
export async function previewFlip(
  input: FlipComputationInput,
  ctx: WriteContext,
  deps: FlipComputationDeps,
): Promise<FlipPreviewReport> {
  assertForwardOnly(input.effective_from, deps.asOf)

  const { computation, hash } = await computeFlipPreview(input, deps)

  const previewId = ulid()
  const computedAt = new Date()
  const expiresAt = new Date(computedAt.getTime() + PREVIEW_TTL_MS)

  const report: FlipPreviewReport = {
    preview_id: previewId,
    scope_kind: computation.scope_kind,
    scope_ref: computation.scope_ref,
    scope_name_ar: computation.scope_name_ar,
    effective_from: computation.effective_from,
    new_pattern_id: computation.new_pattern_id,
    new_pattern_code: computation.new_pattern_code,
    new_pattern_name_ar: computation.new_pattern_name_ar,
    transition_day_rule_applied: computation.transition_day_rule_applied,
    cutover_moment: computation.cutover_moment,
    affected_contract_ids: computation.affected_contract_ids,
    transition_days: computation.transition_days,
    hours_deltas: computation.hours_deltas,
    pay_impact: computation.pay_impact,
    reopen_days: computation.reopen_days,
    reopen_source: computation.reopen_source,
    inputs_hash: hash,
    expires_at: expiresAt.toISOString(),
  }

  await appPool().query(
    `INSERT INTO flip_preview
       (id, actor_id, scope_kind, scope_ref, effective_from, new_pattern_id,
        transition_day_rule_applied, cutover_moment, compensation_allowance_rule_id,
        report, inputs_hash, computed_at, expires_at)
     VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10::jsonb, $11, $12, $13)`,
    [
      previewId,
      ctx.actorId,
      report.scope_kind,
      report.scope_ref,
      report.effective_from,
      report.new_pattern_id,
      report.transition_day_rule_applied,
      report.cutover_moment,
      input.compensation_allowance_rule_id,
      JSON.stringify(report),
      hash,
      computedAt.toISOString(),
      expiresAt.toISOString(),
    ],
  )

  return report
}
