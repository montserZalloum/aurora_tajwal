import {
  CLASSIFICATION_QUEUE_KINDS,
  DOMAIN_ERROR_CODES,
  DomainError,
  PHASE_3_QUEUE_KINDS,
  QUEUE_KIND_LABEL_AR,
  QUEUE_KINDS,
  RESOLUTION_KIND_LABEL_AR,
  RESOLUTION_REF_FIELD,
  admissibleResolutionKinds,
  queueSlaParameters,
  resolveQueueSla,
  type AssignQueueItemInput,
  type DeferQueueItemInput,
  type EscalateQueueItemInput,
  type InadmissibleResolutionDetails,
  type QueueKind,
  type QueueQuery,
  type ResolveQueueItemInput,
  type ReviewQueueActionResult,
  type ReviewQueueItemDetail,
  type ReviewQueueKindRailEntry,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { resolveQueueSlaForEntity } from '../cleaning/parameters.js'
import type { QueueService } from '../index.js'
import {
  QUEUE_ITEM_DETAIL_SELECT,
  mapQueueItemRow,
  queueItemSubject,
  readQueueItemDetailRow,
  requireQueueItemRow,
  scopedQueueQuery,
  type QueueItemDbRow,
  type QueueWriteContext,
} from './queue-support.js'

/**
 * `PgQueueService` — §2.13 and §4's «إجراءات تحت التحقق» (P3-T09).
 *
 * `list`/`get` are READS over `ScopeContext`; `assign`/`defer`/`escalate`/`resolve` are the
 * four human actions, each `WriteContext`-only (`operations/attendance/index.ts`'s own
 * `QueueService` declaration). There is no `raise()` here on purpose — detectors raise
 * (`raiseQueueItems`, `cleaning/review-queue-writer.ts`) and this class only ever acts on a
 * row that already exists.
 *
 * EVERY ACTION OPENS ITS OWN TRANSACTION with `inTransaction` (joins one already open,
 * opens one otherwise) and writes its `audit_event` through `createAuditWriter().write()`
 * DIRECTLY — never `Repository.writeAudited` and never `auditAs`, because both discard the
 * ulid `write()` returns and `ReviewQueueActionResult.audit_event_id` is that ulid
 * (queue.ts:619). The landed precedent for this exact shape — a closed-vocabulary `action`
 * ('update') recording an open-vocabulary status change on an existing row, entity type the
 * table's own singular name — is `UnresolvedBadgeService`
 * (`kernel/identity/onboarding/unresolved-badge.service.ts`).
 *
 * `resolve()` MUST NOT write to `punch_event`: resolving a ticket is a decision about the
 * TICKET, and the punch's own `cleaning_state`/`resolution_status` — the EVIDENCE — stays
 * exactly where the detector left it (0300 grants the app role UPDATE on both columns, so
 * only this implementation, never the schema, keeps that true).
 */
export class PgQueueService implements QueueService {
  async list(ctx: ScopeContext, query: QueueQuery): Promise<ReviewQueueListResponse> {
    const pageSize = 50
    const offset = (Math.max(query.page, 1) - 1) * pageSize

    const conditions: string[] = []
    const values: unknown[] = []
    if (query.kind !== undefined) {
      values.push(query.kind)
      conditions.push(`q.kind = $${values.length}`)
    }
    if (query.overdue) {
      conditions.push(`q.status <> 'resolved' AND q.due_at IS NOT NULL AND q.due_at < now()`)
    }
    if (query.assigned !== undefined) {
      values.push(query.assigned)
      conditions.push(`q.assigned_to = $${values.length}`)
    }
    if (query.site !== undefined) {
      values.push(query.site)
      conditions.push(`q.site_id = $${values.length}`)
    }
    if (query.department !== undefined) {
      values.push(query.department)
      conditions.push(`q.department_id = $${values.length}`)
    }
    if (query.age !== undefined) {
      values.push(query.age)
      conditions.push(`q.aged_since <= now() - make_interval(hours => $${values.length}::int)`)
    }
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    // THE ORDER BY TRAP (tasks.md P3-T26, F4): `scoped()` appends its
    // `AND q.legal_entity_id IN (…)` at the LITERAL END of the text (`kernel/iam/index.ts:
    // 111-144`), so ORDER BY/LIMIT/OFFSET cannot ride in the text handed to
    // `scopedQueueQuery` — the first scoped request answered 42601 → 500. Scope the
    // SELECT+WHERE only, then append the ordering and page with the two numbers bound
    // AFTER the scoped values — `rostering/declaration.service.ts:307-317`'s own pattern.
    const scopedRowsQuery = scopedQueueQuery(
      { text: `${QUEUE_ITEM_DETAIL_SELECT} ${whereSql}`, values: [...values] },
      ctx,
    )
    const limitIdx = scopedRowsQuery.values.length + 1
    const offsetIdx = scopedRowsQuery.values.length + 2
    const rowsQuery = {
      // `, q.id` is the tiebreaker: 52 rows at one identical `detected_at` are a real
      // fixture, and without it LIMIT/OFFSET is not a guaranteed partition of the set.
      text: `${scopedRowsQuery.text} ORDER BY q.detected_at DESC, q.id LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      values: [...scopedRowsQuery.values, pageSize, offset],
    }
    const countQuery = scopedQueueQuery(
      { text: `SELECT count(*)::text AS count FROM review_queue_item q ${whereSql}`, values: [...values] },
      ctx,
    )
    // `scoped()` picks WHERE-vs-AND by regexing the text for «where» — and the two
    // aggregate queries carry FILTER (WHERE …) clauses, so with an EMPTY filter set it
    // would append `AND q.legal_entity_id IN (…)` where no WHERE exists, and the rail's
    // GROUP BY would take the predicate after the grouping (both 42601, same trap family
    // as the ORDER BY above). Both therefore scope a plain SELECT FIRST and aggregate
    // over the scoped subquery — the same rows, the same numbers, the same FILTER text.
    const scopedTotalsBase = scopedQueueQuery(
      { text: `SELECT q.* FROM review_queue_item q ${whereSql}`, values: [...values] },
      ctx,
    )
    const totalsQuery = {
      text: `SELECT
               count(*) FILTER (WHERE q.status <> 'resolved')::text AS open,
               count(*) FILTER (
                 WHERE q.status <> 'resolved' AND q.due_at IS NOT NULL AND q.due_at < now()
               )::text AS overdue,
               count(*) FILTER (WHERE q.status = 'deferred')::text AS deferred,
               count(*) FILTER (WHERE q.status = 'escalated')::text AS escalated,
               count(*) FILTER (WHERE q.blocks_close AND q.status <> 'resolved')::text AS blocks_close,
               count(*) FILTER (
                 WHERE q.status <> 'resolved' AND q.assigned_to IS NULL
               )::text AS unassigned
             FROM (${scopedTotalsBase.text}) q`,
      values: scopedTotalsBase.values,
    }

    const pool = appPool()
    const [{ rows }, { rows: countRows }, { rows: totalsRows }, kinds] = await Promise.all([
      pool.query<QueueItemDbRow>(rowsQuery.text, rowsQuery.values),
      pool.query<{ count: string }>(countQuery.text, countQuery.values),
      pool.query<{
        open: string
        overdue: string
        deferred: string
        escalated: string
        blocks_close: string
        unassigned: string
      }>(totalsQuery.text, totalsQuery.values),
      kindsRail(ctx),
    ])

    const now = new Date()
    const totals = totalsRows[0]
    return {
      rows: rows.map((row) => mapQueueItemRow(row, now)),
      total_row_count: Number(countRows[0]?.count ?? 0),
      totals: {
        open: Number(totals?.open ?? 0),
        overdue: Number(totals?.overdue ?? 0),
        deferred: Number(totals?.deferred ?? 0),
        escalated: Number(totals?.escalated ?? 0),
        blocks_close: Number(totals?.blocks_close ?? 0),
        unassigned: Number(totals?.unassigned ?? 0),
      },
      kinds,
    }
  }

  async get(id: string, ctx: ScopeContext): Promise<ReviewQueueItemDetail> {
    const itemQuery = scopedQueueQuery(
      { text: `${QUEUE_ITEM_DETAIL_SELECT} WHERE q.id = $1`, values: [id] },
      ctx,
    )
    const { rows } = await appPool().query<QueueItemDbRow>(itemQuery.text, itemQuery.values)
    const row = requireQueueItemRow(rows[0] ?? null, id)
    return {
      ...mapQueueItemRow(row, new Date()),
      admissible_resolutions: admissibleResolutionKinds(row.kind),
      resolution_ref_field: RESOLUTION_REF_FIELD,
    }
  }

  async assign(
    id: string,
    input: AssignQueueItemInput,
    ctx: WriteContext,
  ): Promise<ReviewQueueActionResult> {
    return performQueueAction(id, ctx, async (tx) => {
      await tx.query(
        `UPDATE review_queue_item SET assigned_to = $2, assigned_at = now() WHERE id = $1`,
        [id, input.assignee],
      )
      return requireQueueItemRow(await readQueueItemDetailRow(tx, id), id)
    })
  }

  async defer(
    id: string,
    input: DeferQueueItemInput,
    ctx: WriteContext,
  ): Promise<ReviewQueueActionResult> {
    return performQueueAction(id, ctx, async (tx, before) => {
      // 0302's own CHECKs are the source (`review_queue_item_unresolved_is_clean`): once
      // `status = 'resolved'`, `resolution_kind`/`resolved_at`/`resolved_by` are non-null and
      // stay that way, and this UPDATE moves `status` away from 'resolved' without clearing
      // them — Postgres refuses with 23514, which the error filter renders as a 500. Caught
      // HERE, before the UPDATE, as a real 409 instead.
      assertQueueItemStatusAdmits('defer', before)

      // NEVER moves due_at (PD-155: a deferral is the human saying "not yet", never a way to
      // push the SLA out) and, just as deliberately, never checks `reason_code.requires_note`
      // — deferQueueItemSchema carries no note field and 0302 has no column for one, so any
      // such enforcement here would refuse every request the schema itself accepts.
      //
      // `aged_since` IS LEFT UNCHANGED. No PD rules on this (0302's own comments contradict
      // each other about it — see queue-sla-escalation.spec.ts's file header) and the
      // simplest thing is to do nothing to a column nothing here is asked to move.
      await tx.query(
        `UPDATE review_queue_item
            SET status = 'deferred', deferred_until = $2::timestamptz, defer_reason_code_id = $3
          WHERE id = $1`,
        [id, input.until, input.reason_code_id],
      )
      return requireQueueItemRow(await readQueueItemDetailRow(tx, id), id)
    })
  }

  async escalate(
    id: string,
    _input: EscalateQueueItemInput,
    ctx: WriteContext,
  ): Promise<ReviewQueueActionResult> {
    return performQueueAction(id, ctx, async (tx, before) => {
      // Same CHECK, same reason as `defer` above: `status = 'resolved'` leaves the
      // resolution columns non-null, and moving `status` to 'escalated' without clearing
      // them is `review_queue_item_unresolved_is_clean` refusing with 23514 — a 500 unless
      // caught here first.
      assertQueueItemStatusAdmits('escalate', before)

      // The HUMAN escalation — a different mechanism from the hourly
      // `escalateOverdueQueueItems` job (queues/escalation.job.ts), which this method does
      // not call and does not share code with beyond the column names. Never touches due_at.
      await tx.query(
        `UPDATE review_queue_item SET status = 'escalated', escalated_at = now() WHERE id = $1`,
        [id],
      )
      return requireQueueItemRow(await readQueueItemDetailRow(tx, id), id)
    })
  }

  async resolve(
    id: string,
    input: ResolveQueueItemInput,
    ctx: WriteContext,
  ): Promise<ReviewQueueActionResult> {
    // Its OWN transaction (`inTransaction`, inside `performQueueAction`) — never `requireTx()`
    // and never an assumption that a controller opened one. Three specs outside this lane's
    // own two files call this method in-process with a hand-built WriteContext and no request
    // in flight (c9-foreign-contractors.spec.ts, c6-same-state-same-outcome.spec.ts,
    // inv-18.spec.ts): `requireTx()` would throw "no transaction in scope" for every one of
    // them.
    return performQueueAction(id, ctx, async (tx, before) => {
      // Unlike defer/escalate, a SECOND resolve hits no CHECK at all: `resolved_is_complete`
      // and `unresolved_is_clean` both stay satisfied by `status = 'resolved'` with all three
      // resolution columns non-null, whatever they are overwritten WITH. Left unguarded, this
      // UPDATE would succeed silently and replace who settled the ticket, and when, with
      // whoever clicked last — never raised by Postgres, so it can only be caught here.
      assertQueueItemStatusAdmits('resolve', before)

      // PD-112: the 422 is a DomainError raised HERE, never a Zod refinement — the schema
      // has no path parameter to check the kind against. `admissibleResolutionKinds()`
      // (reading RESOLUTION_KINDS_BY_QUEUE_KIND, PD-116) is the ONE table this checks
      // against; nothing here hand-types the list a second time.
      const admissible = admissibleResolutionKinds(before.kind)
      if (!admissible.includes(input.resolution_kind)) {
        const details: InadmissibleResolutionDetails = {
          queue_item_id: id,
          kind: before.kind,
          resolution_kind: input.resolution_kind,
          admissible,
        }
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr:
            `نوع الحل «${RESOLUTION_KIND_LABEL_AR[input.resolution_kind]}» غير مقبول ` +
            `لعنصر من نوع «${QUEUE_KIND_LABEL_AR[before.kind]}»`,
          messageEn:
            `resolution_kind '${input.resolution_kind}' is not admissible for queue kind ` +
            `'${before.kind}' — admissible: ${admissible.join(', ')}`,
          details,
        })
      }

      // Never touches punch_event (see the class comment): only review_queue_item's own
      // columns move.
      await tx.query(
        `UPDATE review_queue_item
            SET status = 'resolved',
                resolution_kind = $2,
                resolution_ref = $3::jsonb,
                resolution_note = $4,
                resolved_by = $5,
                resolved_at = now(),
                reason_code_id = $6
          WHERE id = $1`,
        [
          id,
          input.resolution_kind,
          input.resolution_ref ? JSON.stringify(input.resolution_ref) : null,
          input.note ?? null,
          ctx.actorId,
          input.reason_code_id ?? null,
        ],
      )
      return requireQueueItemRow(await readQueueItemDetailRow(tx, id), id)
    })
  }
}

/**
 * The one status rule 0302's own vocabulary and CHECKs admit — never this file's judgement.
 * `review_queue_item.status` is `open | deferred | escalated | resolved` (0302:94-95), and
 * `resolved` is the one absorbing state: `review_queue_item_resolved_is_complete` and
 * `review_queue_item_unresolved_is_clean` together make `resolution_kind`/`resolved_at`/
 * `resolved_by` non-null IF AND ONLY IF `status = 'resolved'`. That is the ENTIRE schema-level
 * distinction between "still open for action" and "settled" — nothing in 0302 distinguishes
 * open from deferred from escalated for the purpose of what may still happen to an item, so
 * `defer`/`escalate`/`resolve` all admit exactly the same three non-resolved statuses and
 * refuse exactly the one resolved status:
 *
 *   - `defer` and `escalate` move `status` AWAY FROM 'resolved' without touching the
 *     resolution columns — on an already-resolved item that leaves them non-null while
 *     `status <> 'resolved'`, which `unresolved_is_clean` refuses with 23514 (a 500, unless
 *     caught here first).
 *   - `resolve` on an already-resolved item hits no CHECK at all (`status = 'resolved'` stays
 *     satisfied either way) and would silently overwrite who settled the ticket, and when.
 *
 * `assign` is DELIBERATELY NOT gated here: it writes only `assigned_to`/`assigned_at`, 0302
 * ties no CHECK to `status` for that pair, and no defect against it was found — extending
 * this guard to `assign` would be inventing a rule the schema does not carry, which is
 * exactly what this function exists to avoid doing.
 *
 * The code is `DatedRowStarted` — not a literal match by name, but the established reuse for
 * "the closest member of the closed union" when `packages/contracts` is out of scope to edit
 * and the refusal is about the ROW'S OWN state rather than a field: `calendar-support.ts`'s
 * `withUniqueMapped`, `kernel/org/support.ts`'s `withOverlapMapped` and
 * `identity/contract.service.ts`'s `samePostOverlap` all reuse it for the identical shape of
 * reasoning (see `open_points` for why no closer code exists).
 */
function assertQueueItemStatusAdmits(
  action: 'defer' | 'escalate' | 'resolve',
  before: QueueItemDbRow,
): void {
  if (before.status !== 'resolved') return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr: `العنصر ${queueItemSubject(before)} محلول بالفعل — لا يمكن تنفيذ الإجراء عليه`,
    messageEn: `the review item ${queueItemSubject(before)} is already resolved — '${action}' is not admissible once an item is resolved`,
    details: { queue_item_id: before.id, status: before.status, action },
  })
}

/**
 * The write path every one of the four actions shares: lock the row (`FOR UPDATE OF q`,
 * inside the transaction `mutate` also writes through), let `mutate` change it, then write
 * the ONE audit_event that records who did it — `entity_type: 'review_queue_item'`,
 * `action: 'update'` (audit_event.action's CHECK has no assign/defer/escalate/resolve word;
 * `unresolved-badge.service.ts` is the landed precedent for recording a state change on an
 * existing row this way).
 */
async function performQueueAction(
  id: string,
  ctx: QueueWriteContext,
  mutate: (tx: Tx, before: QueueItemDbRow) => Promise<QueueItemDbRow>,
): Promise<ReviewQueueActionResult> {
  return inTransaction(async (tx) => {
    const before = requireQueueItemRow(
      // Scoped to the caller's own legal entity (`ctx.legalEntityId`, threaded from
      // `writeContextFrom`'s `ScopeContext`): the ONE predicate that closes the
      // cross-entity hole (see `readQueueItemDetailRow`'s own comment). A row belonging to
      // another entity comes back as no row here, `requireQueueItemRow` throws, `mutate`
      // never runs, and no UPDATE fires.
      await readQueueItemDetailRow(tx, id, { forUpdate: true, legalEntityId: ctx.legalEntityId }),
      id,
    )
    const after = await mutate(tx, before)

    const auditEventId = await createAuditWriter().write({
      actorId: ctx.actorId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'review_queue_item',
      entityId: id,
      action: 'update',
      before,
      after,
      reason: ctx.reason ?? null,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    return { item: mapQueueItemRow(after, new Date()), audit_event_id: auditEventId }
  })
}

/**
 * T-7's left rail (queue.ts's `ReviewQueueKindRailEntry`), across all twenty kinds, filtered
 * by SCOPE ONLY and never by the `list()` caller's own `?kind=`/`?age=`/… filters (the module
 * comment's own rule: a rail that honoured its own selection would empty every bar but the
 * one just clicked). Every number but the two counts comes from the RESOLVED `queue_sla`
 * rule (`resolveQueueSlaForEntity`), never a client-side constant.
 */
async function kindsRail(ctx: ScopeContext): Promise<ReviewQueueKindRailEntry[]> {
  const pool = appPool()
  // Same `scoped()` trap as `list()`'s totals: the FILTER (WHERE …) clauses would make it
  // append `AND q.legal_entity_id IN (…)` AFTER the GROUP BY (42601 on every call). Scope
  // a plain SELECT first, aggregate over the scoped subquery — scope by the CALLER only,
  // never by the `list()` caller's `?kind=`/`?site=`/… filters (the module comment's own
  // rule: a rail that honoured its own selection would empty every bar but the one just
  // clicked).
  const scopedRailBase = scopedQueueQuery(
    { text: 'SELECT q.* FROM review_queue_item q', values: [] },
    ctx,
  )
  const countsQuery = {
    text: `SELECT q.kind,
             count(*) FILTER (WHERE q.status <> 'resolved')::text AS open,
             count(*) FILTER (
               WHERE q.status <> 'resolved' AND q.due_at IS NOT NULL AND q.due_at < now()
             )::text AS overdue
           FROM (${scopedRailBase.text}) q
           GROUP BY q.kind`,
    values: scopedRailBase.values,
  }
  const { rows: countRows } = await pool.query<{ kind: QueueKind; open: string; overdue: string }>(
    countsQuery.text,
    countsQuery.values,
  )
  const countsByKind = new Map(countRows.map((row) => [row.kind, row]))

  const { rows: legalEntityRows } = await pool.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [ctx.principal.legalEntityId],
  )
  const legalEntityCode = legalEntityRows[0]?.code
  if (legalEntityCode === undefined) {
    throw new Error(`kindsRail: no legal_entity row for id ${ctx.principal.legalEntityId}`)
  }

  const shipped = new Set<QueueKind>([
    ...(PHASE_3_QUEUE_KINDS as readonly QueueKind[]),
    ...(CLASSIFICATION_QUEUE_KINDS as readonly QueueKind[]),
  ])
  const rail: ReviewQueueKindRailEntry[] = []
  for (const kind of QUEUE_KINDS) {
    const counts = countsByKind.get(kind)
    const resolved = await resolveQueueSlaForEntity(legalEntityCode, kind)

    // PD-122: when NO `queue_sla` rule resolves, the fallback is the TEMPLATE SCHEMA'S OWN
    // defaults put through `resolveQueueSla()` — the ONE place the fallback is applied
    // (the fixture resolves the same way, `attendance-records.ts:935-942`). That is how
    // `unauthorised_overtime` and `negative_rest_gap` keep `blocks_close: true` rule or no
    // rule: `ReviewQueueKindRailEntry.blocks_close` is deliberately NOT nullable
    // (queue.ts:660-676), so a `?? false` there is a claim — the client-side constant this
    // payload exists to abolish. `queue_sla_rule_id` stays null, the honest half.
    const sla = resolved?.sla ?? resolveQueueSla(queueSlaParameters.parse({}), kind)

    const { rows: roleRows } = await pool.query<{ id: string; name_ar: string }>(
      'SELECT id, name_ar FROM role WHERE code = $1',
      [sla.escalates_to_role],
    )
    const escalatesToRoleId = roleRows[0]?.id ?? null
    const escalatesToRoleNameAr = roleRows[0]?.name_ar ?? null

    rail.push({
      kind,
      open_count: Number(counts?.open ?? 0),
      overdue_count: Number(counts?.overdue ?? 0),
      due_after_hours: sla.due_after_hours,
      escalates_to_role_id: escalatesToRoleId,
      escalates_to_role_name_ar: escalatesToRoleNameAr,
      blocks_close: sla.blocks_close,
      queue_sla_rule_id: resolved?.ruleId ?? null,
      detector_shipped: shipped.has(kind),
    })
  }
  return rail
}
