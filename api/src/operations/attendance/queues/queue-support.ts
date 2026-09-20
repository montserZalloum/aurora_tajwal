import { NotFoundException } from '@nestjs/common'
import type {
  QueueCandidate,
  QueueKind,
  QueueSeverity,
  QueueStatus,
  ResolutionKind,
  ResolutionRef,
  ReviewQueueItemRow,
  SubjectRef,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import type { Tx } from '../../../platform/db/tx.js'

/**
 * The handful of things `queue.service.ts` and `queue.controller.ts` share, copied rather
 * than imported across a module boundary — the same reason `ingestion/import-support.ts`
 * and `rostering/generator-support.ts` each carry their own copy (CONVENTIONS §1: module
 * boundaries go through a module's own `index.ts`, and there is no shared
 * `operations/attendance/support.ts` for this wave's lanes to fight over).
 */

/** `review_queue_item` is scoped only by `legal_entity` here — the same reasoning
 *  `generator-support.ts`'s `LEGAL_ENTITY_SCOPE` records: the row also carries `site_id`
 *  and `department_id`, but naming either would make every unrestricted staff context
 *  (the only kind `app.asStaff()` seeds) answer with no rows, since `scoped()` fails CLOSED
 *  per dimension it is asked to filter on. */
export const LEGAL_ENTITY_SCOPE = { legal_entity: 'q.legal_entity_id' } as const

export function scopedQueueQuery<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
): Q {
  return scoped(query, ctx, LEGAL_ENTITY_SCOPE) as Q
}

/**
 * `WriteContext` (`platform/db/repository.ts`) carries no legal entity at all — a PLATFORM
 * gap (`Repository.writeAudited` adds no `scoped()` clause despite a comment saying it does)
 * the orchestrator is recording separately; fixing that file is out of this lane's file set
 * and shared with two other lanes. `legalEntityId` is added here, OPTIONALLY, rather than by
 * widening that shared type: the three specs that call `QueueService.resolve()` in-process
 * with a hand-built `WriteContext` (c6-same-state-same-outcome.spec.ts,
 * c9-foreign-contractors.spec.ts, inv-18.spec.ts) construct exactly the base four fields and
 * no more, so a REQUIRED field here would break every one of them. Every caller that goes
 * through `writeContextFrom` — i.e. every real HTTP request — gets it filled; only a
 * hand-built context built outside this file can omit it.
 */
export type QueueWriteContext = WriteContext & { legalEntityId?: string }

/** Builds the `WriteContext` every write below needs, from the request's `ScopeContext`
 *  (`SessionGuard`) plus the request id `bootstrap.ts`'s middleware stamps on every call —
 *  `generator-support.ts`'s `writeContextFrom`, copied for the same module-boundary reason.
 *  `legalEntityId` is the one field that copy does not need to carry: this module's locking
 *  read is scoped by it (`performQueueAction`, `queue.service.ts`), closing the same defect
 *  class as `findPunchById` (wave 1A) in this second module. */
export function writeContextFrom(req: HttpRequest, reason?: string): QueueWriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}

/** The repository throws "… does not exist" for a row that is not there — translated to a
 *  404 the same way every other controller in this module does (`import-support.ts`'s
 *  `notFoundOn404`). */
export async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/**
 * `review_queue_item` (0302) joined to the display fields T-7 renders, read back as ONE row
 * shape shared by every method below — the mutation actions (`assign`/`defer`/`escalate`/
 * `resolve`) read it before AND after their write for the audit `before`/`after`, and
 * `list`/`get` read it for the response.
 *
 * `assigned_to`/`resolved_by` are bare `TEXT` with no foreign key (0302), so there is no
 * table to join for their own `_name_ar` — `mapQueueItemRow` below leaves those two null.
 */
export type QueueItemDbRow = {
  id: string
  legal_entity_id: string
  kind: QueueKind
  severity: QueueSeverity
  subject_ref: Record<string, unknown>
  subject_key: string
  evidence: Record<string, unknown>
  candidates: unknown
  site_id: string | null
  site_name_ar: string | null
  department_id: string | null
  department_name_ar: string | null
  person_id: string | null
  person_name_ar: string | null
  job_no: string | null
  import_batch_id: string | null
  period: string | null
  detected_at: Date
  aged_since: Date
  due_at: Date | null
  escalates_to_role_id: string | null
  escalates_to_role_name_ar: string | null
  escalated_at: Date | null
  blocks_close: boolean
  queue_sla_rule_id: string | null
  status: QueueStatus
  assigned_to: string | null
  assigned_at: Date | null
  deferred_until: Date | null
  defer_reason_code_id: string | null
  resolution_kind: ResolutionKind | null
  resolution_ref: Record<string, unknown> | null
  resolution_note: string | null
  resolved_by: string | null
  resolved_at: Date | null
  reason_code_id: string | null
  created_at: Date
  updated_at: Date
}

type QueueSubjectFields = Pick<
  QueueItemDbRow,
  'subject_ref' | 'period' | 'person_name_ar' | 'job_no' | 'department_name_ar'
>

/** The queue card's stable human summary; identifiers remain in `subject_ref` and details. */
export function queueItemSubject(row: QueueSubjectFields): string {
  const date =
    typeof row.subject_ref['entry_date'] === 'string'
      ? row.subject_ref['entry_date']
      : typeof row.subject_ref['date'] === 'string'
        ? row.subject_ref['date']
        : typeof row.subject_ref['period'] === 'string'
          ? row.subject_ref['period']
          : row.period
  return [row.person_name_ar, row.job_no, date, row.department_name_ar]
    .filter((part): part is string => Boolean(part))
    .join(' · ') || 'عنصر المراجعة'
}

/** One `SELECT`, reused by every read: the row plus the joins its `*_name_ar` fields need.
 *  `person.master_job_number` is `ReviewQueueItemRow.job_no` (0103): the schema's own name
 *  for the column, restated in the API as T-7's own name for it (queue.ts:303). */
export const QUEUE_ITEM_DETAIL_SELECT = `
  SELECT
    q.id, q.legal_entity_id, q.kind, q.severity, q.subject_ref, q.subject_key, q.evidence,
    q.candidates,
    q.site_id, site.name_ar AS site_name_ar,
    q.department_id, department.name_ar AS department_name_ar,
    q.person_id, person.name_ar AS person_name_ar, person.master_job_number AS job_no,
    q.import_batch_id,
    q.period,
    q.detected_at, q.aged_since, q.due_at,
    q.escalates_to_role_id, esc_role.name_ar AS escalates_to_role_name_ar,
    q.escalated_at, q.blocks_close, q.queue_sla_rule_id,
    q.status, q.assigned_to, q.assigned_at,
    q.deferred_until, q.defer_reason_code_id,
    q.resolution_kind, q.resolution_ref, q.resolution_note,
    q.resolved_by, q.resolved_at, q.reason_code_id,
    q.created_at, q.updated_at
  FROM review_queue_item q
  LEFT JOIN site ON site.id = q.site_id
  LEFT JOIN department ON department.id = q.department_id
  LEFT JOIN person ON person.id = q.person_id
  LEFT JOIN role esc_role ON esc_role.id = q.escalates_to_role_id
`

type MinimalQueryable = { query: Tx['query'] }

/**
 * Reads one item, joined. `forUpdate` locks only `review_queue_item` (`FOR UPDATE OF q`) —
 * never the LEFT JOINed `site`/`department`/`person`/`role` rows, which no action here
 * writes to.
 *
 * `legalEntityId`, WHEN GIVEN, adds `AND q.legal_entity_id = $N` — the aliased column, since
 * this SELECT joins (a bare `legal_entity_id` would be ambiguous). Only `performQueueAction`'s
 * LOCKING read passes it (`queue.service.ts`): a caller holding `attendance.queue.manage` in
 * one legal entity must not assign/defer/escalate/resolve a row belonging to another by
 * naming its id — the `findPunchById` defect class (wave 1A), in this second module. If the
 * row exists but in a different entity, this returns no row, `requireQueueItemRow` throws,
 * `mutate` never runs, and the controller's `notFoundOn404` renders 404 — never a 403, the
 * same non-disclosure `ingestion/punches.service.ts` rules for exactly this shape. The
 * UNLOCKED post-mutate re-read every action does afterwards is intentionally NOT re-scoped:
 * by then this transaction has already committed to one row it verified is in scope, and
 * scoping it a second time would be ceremony, not safety.
 */
export async function readQueueItemDetailRow(
  queryable: MinimalQueryable,
  id: string,
  options: { forUpdate?: boolean; legalEntityId?: string } = {},
): Promise<QueueItemDbRow | null> {
  const values: unknown[] = [id]
  let scopeSql = ''
  if (options.legalEntityId !== undefined) {
    values.push(options.legalEntityId)
    scopeSql = ` AND q.legal_entity_id = $${values.length}`
  }
  const { rows } = await queryable.query<QueueItemDbRow>(
    `${QUEUE_ITEM_DETAIL_SELECT} WHERE q.id = $1${scopeSql} ${options.forUpdate ? 'FOR UPDATE OF q' : ''}`,
    values,
  )
  return rows[0] ?? null
}

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a bug the caller
 *  names, not `undefined` silently flowing into a mapper. */
export function requireQueueItemRow(row: QueueItemDbRow | null, id: string): QueueItemDbRow {
  if (!row) throw new Error(`review_queue_item ${id} does not exist`)
  return row
}

/**
 * `QueueItemDbRow` → `ReviewQueueItemRow` (queue.ts:279-372). `age`/`overdue` are the two
 * clock derivations the row type says are computed server-side over the server's clock
 * (queue.ts:320-332) — plain integer-second arithmetic over two `Date` instants, never a
 * `Money`/`Hours` computation (CONVENTIONS's ban is on decimal-string arithmetic, and a
 * duration here is INTEGER SECONDS by CONVENTIONS §3, not a hand-rolled hours figure).
 */
export function mapQueueItemRow(row: QueueItemDbRow, now: Date): ReviewQueueItemRow {
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - row.aged_since.getTime()) / 1000))
  const overdue =
    row.status !== 'resolved' && row.due_at !== null && row.due_at.getTime() < now.getTime()

  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    kind: row.kind,
    severity: row.severity,

    subject_ref: row.subject_ref as SubjectRef,
    subject: queueItemSubject(row),
    subject_key: row.subject_key,
    evidence: row.evidence,
    candidates: (row.candidates as readonly QueueCandidate[] | null) ?? null,

    site_id: row.site_id,
    site_name_ar: row.site_name_ar,
    department_id: row.department_id,
    department_name_ar: row.department_name_ar,
    person_id: row.person_id,
    person_name_ar: row.person_name_ar,
    job_no: row.job_no,
    import_batch_id: row.import_batch_id,

    detected_at: row.detected_at.toISOString(),
    aged_since: row.aged_since.toISOString(),
    due_at: row.due_at ? row.due_at.toISOString() : null,
    age: { seconds: ageSeconds },
    overdue,

    escalates_to_role_id: row.escalates_to_role_id,
    escalates_to_role_name_ar: row.escalates_to_role_name_ar,
    escalated_at: row.escalated_at ? row.escalated_at.toISOString() : null,
    blocks_close: row.blocks_close,
    queue_sla_rule_id: row.queue_sla_rule_id,

    status: row.status,
    assigned_to: row.assigned_to,
    // Bare TEXT, no FK (0302) — nothing to join for a name (see the module comment).
    assigned_to_name_ar: null,
    assigned_at: row.assigned_at ? row.assigned_at.toISOString() : null,
    deferred_until: row.deferred_until ? row.deferred_until.toISOString() : null,
    defer_reason_code_id: row.defer_reason_code_id,

    resolution_kind: row.resolution_kind,
    resolution_ref: row.resolution_ref as ResolutionRef | null,
    resolution_note: row.resolution_note,
    resolved_by: row.resolved_by,
    resolved_by_name_ar: null,
    resolved_at: row.resolved_at ? row.resolved_at.toISOString() : null,
    reason_code_id: row.reason_code_id,

    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  }
}
