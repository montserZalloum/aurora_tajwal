import {
  CLASSIFICATION_QUEUE_KINDS,
  CrossContractOverlapUnresolved,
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
  type ReviewQueueListTotals,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { assertAttendanceDayNotClientFinal } from '../../../kernel/approval/index.js'
import { liveCrossContractOverlap } from '../cross-contract-overlap-live.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { resolveQueueSlaForEntity } from '../cleaning/parameters.js'
import { attendanceRecordWriteHooks } from '../records/write-hooks.js'
import { upsertAttributedRecord } from '../records/record-upsert.js'
import { withAttendanceSheetChangeBatch } from '../records/sheet-change-hooks.js'
import { createPayableService } from '../records.factories.js'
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

type QueueItemPunchAttribution = {
  event_person_id: string | null
  event_person_name_ar: string | null
  event_job_no: string | null
  event_entry_date_label: string | null
}

/**
 * An unpaired-punch queue row can predate a later badge mapping, leaving the queue row's
 * person empty while its event already identifies the worker. Keep the stored queue row
 * immutable and supply that identity on reads so T-7 can name the work item.
 */
const QUEUE_ITEM_WITH_PUNCH_ATTRIBUTION_SELECT = `
  SELECT q.*,
         event_person.id AS event_person_id,
         event_person.name_ar AS event_person_name_ar,
         event_person.master_job_number AS event_job_no,
         CASE WHEN punch_event.entry_date_provisional IS NOT NULL
           THEN to_char(punch_event.entry_date_provisional, 'DD/MM/YYYY')
           ELSE NULL
         END AS event_entry_date_label
    FROM (${QUEUE_ITEM_DETAIL_SELECT}) AS q
    LEFT JOIN punch_event
      ON q.kind IN ('unpaired_punch', 'orphan_out')
     AND punch_event.id = q.subject_ref ->> 'punch_event_id'
     AND punch_event.legal_entity_id = q.legal_entity_id
    LEFT JOIN person event_person
      ON event_person.id = punch_event.person_id
     AND event_person.legal_entity_id = q.legal_entity_id
`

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
    // The queue is the work still to do: a resolved item is off it (its audit row and the
    // item itself stay readable through `get`). Every reader — T-7, T-11, A-19, P-9 — and
    // the rail's `open_count` already assume this; without it a resolved row came back
    // with its action bar after a refresh, and the second click hit the 409 below.
    const conditions: string[] = [`q.status <> 'resolved'`]
    const values: unknown[] = []
    if (query.kind !== undefined) {
      values.push(query.kind)
      conditions.push(`q.kind = $${values.length}`)
    }
    if (query.overdue) {
      // PD-155: retain due_at and its SLA age; an active deferral is not yet actionable.
      conditions.push(`q.status <> 'resolved' AND (q.status <> 'deferred' OR q.deferred_until <= now()) AND q.due_at IS NOT NULL AND q.due_at < now()`)
    }
    if (query.blocks_close !== undefined) {
      values.push(query.blocks_close)
      conditions.push(`q.blocks_close = $${values.length}`)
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

    const scopedRowsQuery = scopedQueueQuery(
      { text: `${QUEUE_ITEM_WITH_PUNCH_ATTRIBUTION_SELECT} ${whereSql}`, values: [...values] },
      ctx,
    )
    const now = new Date()
    const [result, kinds] = await Promise.all([
      pagedList<ReviewQueueListResponse['rows'][number], ReviewQueueListTotals>(appPool(), {
        select: 'q.*',
        from: `(${scopedRowsQuery.text}) AS q`,
        values: scopedRowsQuery.values,
        orderBy: ['detected_at DESC', 'id'],
        aggregates: {
          open: "count(*) FILTER (WHERE status <> 'resolved')",
          overdue: "count(*) FILTER (WHERE status <> 'resolved' AND (status <> 'deferred' OR deferred_until <= now()) AND due_at IS NOT NULL AND due_at < now())",
          deferred: "count(*) FILTER (WHERE status = 'deferred')",
          escalated: "count(*) FILTER (WHERE status = 'escalated')",
          blocks_close: "count(*) FILTER (WHERE blocks_close AND status <> 'resolved')",
          unassigned: "count(*) FILTER (WHERE status <> 'resolved' AND assigned_to IS NULL)",
        },
        mapRow: (raw) => {
          const row = raw as unknown as QueueItemDbRow & QueueItemPunchAttribution
          return mapQueueItemRow({
            ...row,
            person_id: row.person_id ?? row.event_person_id,
            person_name_ar: row.person_name_ar ?? row.event_person_name_ar,
            job_no: row.job_no ?? row.event_job_no,
            entry_date_label: row.entry_date_label ?? row.event_entry_date_label,
          }, now)
        },
        mapTotals: (raw) => ({
          open: Number(raw.open ?? 0),
          overdue: Number(raw.overdue ?? 0),
          deferred: Number(raw.deferred ?? 0),
          escalated: Number(raw.escalated ?? 0),
          blocks_close: Number(raw.blocks_close ?? 0),
          unassigned: Number(raw.unassigned ?? 0),
        }),
        page: pageOf(query),
      }),
      kindsRail(ctx),
    ])
    return {
      rows: result.rows,
      total_row_count: result.total_row_count,
      totals: result.totals,
      kinds,
    }
  }

  async get(id: string, ctx: ScopeContext): Promise<ReviewQueueItemDetail> {
    const itemQuery = scopedQueueQuery(
      { text: `${QUEUE_ITEM_WITH_PUNCH_ATTRIBUTION_SELECT} WHERE q.id = $1`, values: [id] },
      ctx,
    )
    const { rows } = await appPool().query<QueueItemDbRow & QueueItemPunchAttribution>(itemQuery.text, itemQuery.values)
    const rawRow = rows[0]
    const row = requireQueueItemRow(rawRow ? {
      ...rawRow,
      person_id: rawRow.person_id ?? rawRow.event_person_id,
      person_name_ar: rawRow.person_name_ar ?? rawRow.event_person_name_ar,
      job_no: rawRow.job_no ?? rawRow.event_job_no,
      entry_date_label: rawRow.entry_date_label ?? rawRow.event_entry_date_label,
    } : null, id)
    const contractCandidates = await activeAttributionContractCandidates(row)
    return {
      ...mapQueueItemRow(row, new Date()),
      // A resolved item admits nothing (`assertQueueItemStatusAdmits`) — offer no button.
      admissible_resolutions: row.status === 'resolved' ? [] : admissibleResolutionKinds(row.kind).filter((kind) =>
        kind !== 'corrected' || row.kind === 'tax_brackets_missing' || hasAttendanceAdjustmentDay(row),
      ),
      resolution_ref_field: RESOLUTION_REF_FIELD,
      ...(contractCandidates === undefined ? {} : { contract_candidates: contractCandidates }),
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
      await assertQueueItemPeriodOpen(tx, before)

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
      await assertQueueItemPeriodOpen(tx, before)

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
      await assertQueueItemPeriodOpen(tx, before)
      const protectedDate = stringField(before.subject_ref, 'entry_date') ?? stringField(before.evidence, 'entry_date')
      if (before.department_id && protectedDate) await assertAttendanceDayNotClientFinal(tx, {
        legalEntityId: before.legal_entity_id,
        departmentId: before.department_id,
        date: protectedDate,
      })

      if (before.kind === 'cross_contract_overlap') {
        const personId = before.subject_ref['person_id']
        const entryDate = before.subject_ref['entry_date']
        if (typeof personId !== 'string' || typeof entryDate !== 'string') {
          throw new Error(`cross_contract_overlap item ${before.id} has an invalid person-day subject`)
        }
        const liveCheck = await liveCrossContractOverlap(
          tx,
          before.legal_entity_id,
          personId,
          entryDate,
        )
        if (liveCheck.has_positive_overlap) {
          throw new CrossContractOverlapUnresolved({
            operation: 'queue_item_resolve',
            person_days: [{
              queue_item_id: before.id,
              person_id: personId,
              person_name_ar: liveCheck.person_name_ar,
              job_no: liveCheck.job_no,
              entry_date: entryDate,
              employment_contract_ids: liveCheck.employment_contract_ids,
              attendance_record_ids: liveCheck.attendance_record_ids,
              contract_labels_ar: liveCheck.contract_labels_ar,
              entry_date_label: liveCheck.entry_date_label,
              overlap_seconds: liveCheck.overlap_seconds,
            }],
          })
        }
        if (input.resolution_kind !== 'corrected') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'لا يُغلق تداخل العقود إلا بعد إصلاح الفترات والتحقق منها مباشرة',
            messageEn: 'cross-contract overlap can only resolve as corrected after a live interval re-check',
            details: { queue_item_id: before.id, admissible: ['corrected'] },
          })
        }
        const resolutionRef = {
          live_interval_recheck: {
            has_positive_overlap: liveCheck.has_positive_overlap,
            same_date_overlap_seconds: liveCheck.same_date_overlap_seconds,
            cross_date_overlap_seconds: liveCheck.cross_date_overlap_seconds,
            overlap_seconds: liveCheck.overlap_seconds,
            employment_contract_ids: liveCheck.employment_contract_ids,
            attendance_record_ids: liveCheck.attendance_record_ids,
            intervals: liveCheck.contributions.map((row) => ({
              entry_date: row.entry_date,
              attendance_record_id: row.attendance_record_id,
              employment_contract_id: row.employment_contract_id,
              intervals: row.intervals,
            })),
          },
        }
        const resolutionNote =
          'Resolved after live interval re-check found no positive overlap; attendance repair verified.'
        await tx.query(
          `UPDATE review_queue_item
              SET status = 'resolved', resolution_kind = 'corrected',
                  resolution_ref = $2::jsonb, resolution_note = $3,
                  resolved_by = $4, resolved_at = now(), reason_code_id = $5
            WHERE id = $1`,
          [before.id, JSON.stringify(resolutionRef), resolutionNote, ctx.actorId, input.reason_code_id ?? null],
        )
        return requireQueueItemRow(await readQueueItemDetailRow(tx, id), id)
      }

      if (
        before.kind === 'attribution_ambiguous' &&
        input.resolution_kind === 'assigned_contract' &&
        isLegacyPersonDayOverlapEvidence(before.evidence)
      ) {
        throw repairValidation(
          before,
          'assigned_contract',
          'بيانات المرشّحين مفقودة؛ أعد تصنيف الحضور قبل الإسناد',
          'assigned_contract is forbidden for legacy attribution items without candidate_contract_ids',
        )
      }

      // PD-112: the 422 is a DomainError raised HERE, never a Zod refinement — the schema
      // has no path parameter to check the kind against. `admissibleResolutionKinds()`
      // (reading RESOLUTION_KINDS_BY_QUEUE_KIND, PD-116) is the ONE table this checks
      // against; nothing here hand-types the list a second time.
      const admissible = admissibleResolutionKinds(before.kind)
      if (
        input.resolution_kind === 'corrected' &&
        before.kind !== 'tax_brackets_missing' &&
        !hasAttendanceAdjustmentDay(before)
      ) {
        throw repairConflict(
          before,
          'corrected',
          'صحّح مصدر هذا البند ثم أقرّ به؛ لا يُسجّل كتعديل حضور',
          'fix this item at its source, then acknowledge it; it is not an attendance adjustment',
        )
      }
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

      const verifiedAdjustmentId = await performClaimedResolutionRepair(tx, before, input, ctx)
      const resolutionRef = verifiedAdjustmentId
        ? { attendance_adjustment_id: verifiedAdjustmentId }
        : input.resolution_ref

      // The ticket closes only after a claimed repair has happened or its repaired fact has
      // been verified. A decision-only resolution still changes only review_queue_item.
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
          resolutionRef ? JSON.stringify(resolutionRef) : null,
          input.note ?? null,
          ctx.actorId,
          input.reason_code_id ?? null,
        ],
      )
      return requireQueueItemRow(await readQueueItemDetailRow(tx, id), id)
    })
  }
}

type AttributionContractCandidate = {
  employment_contract_id: string
  label_ar: string
}

/** Normalize both persisted phase-3 candidate shapes; seed fixtures use candidate_contracts. */
function phase3CandidateIds(evidence: Record<string, unknown>): string[] | undefined {
  const value = evidence['candidate_contract_ids']
  if (Array.isArray(value)) {
    if (!value.every((id) => typeof id === 'string')) return []
    return value
  }
  const candidates = evidence['candidate_contracts']
  if (!Array.isArray(candidates)) return undefined
  const ids = candidates.map((candidate) =>
    typeof candidate === 'object' && candidate !== null &&
    typeof (candidate as Record<string, unknown>)['contract_id'] === 'string'
      ? (candidate as Record<string, string>)['contract_id']
      : null,
  )
  // The evidence key identifies phase 3 even when corrupted; an empty safe set makes the
  // UI offer nothing and keeps resolve from falling through to decision-only semantics.
  return ids.every((id): id is string => id !== null) ? ids : []
}

function isLegacyPersonDayOverlapEvidence(evidence: Record<string, unknown>): boolean {
  return Array.isArray(evidence['contributions']) && phase3CandidateIds(evidence) === undefined
}

async function activeAttributionContractCandidates(
  item: QueueItemDbRow,
): Promise<readonly AttributionContractCandidate[] | undefined> {
  const ids = phase3CandidateIds(item.evidence)
  if (item.kind !== 'attribution_ambiguous' || ids === undefined) return undefined
  const personId = typeof item.subject_ref['person_id'] === 'string'
    ? item.subject_ref['person_id']
    : item.person_id
  const entryDate = item.subject_ref['entry_date']
  if (!personId || typeof entryDate !== 'string' || ids.length === 0) return []

  const { rows } = await appPool().query<{
    id: string
    start_date: string
    job_title_name_ar: string | null
    department_name_ar: string | null
    site_name_ar: string | null
  }>(
    `SELECT ec.id, to_char(ec.effective_from, 'DD/MM/YYYY') AS start_date,
            jt.name_ar AS job_title_name_ar,
            department.name_ar AS department_name_ar, site.name_ar AS site_name_ar
       FROM employment_contract ec
       LEFT JOIN job_title jt ON jt.id = ec.job_title_id
       LEFT JOIN department ON department.id = ec.department_id
       LEFT JOIN site ON site.id = ec.site_id
      WHERE ec.id = ANY($1::text[])
        AND ec.legal_entity_id = $2 AND ec.person_id = $3
        AND ec.effective_from <= $4::date
        AND (ec.effective_to IS NULL OR $4::date < ec.effective_to)
      ORDER BY jt.name_ar, department.name_ar, site.name_ar, ec.id`,
    [ids, item.legal_entity_id, personId, entryDate],
  )
  return rows.map((row) => ({
    employment_contract_id: row.id,
    label_ar: [row.job_title_name_ar, row.department_name_ar, row.site_name_ar]
      .filter((part): part is string => Boolean(part))
      .join(' — ') + ` — من ${row.start_date}`,
  }))
}

async function performClaimedResolutionRepair(
  tx: Tx,
  item: QueueItemDbRow,
  input: ResolveQueueItemInput,
  ctx: QueueWriteContext,
): Promise<string | null> {
  if (
    item.kind === 'attribution_ambiguous' &&
    input.resolution_kind === 'assigned_contract' &&
    phase3CandidateIds(item.evidence) !== undefined
  ) {
    await assignAttributionContracts(tx, item, input, ctx)
    return null
  }

  switch (input.resolution_kind) {
    case 'paired':
      await verifyPairExistsForQueuePunch(tx, item, input.resolution_ref?.punch_pair_id)
      return null
    case 'mapped_identifier':
      await verifyBadgeReprocessed(tx, item, input.resolution_ref?.person_identifier_id)
      return null
    case 'corrected':
      if (item.kind === 'tax_brackets_missing') {
        await verifyTaxBracketsCoverPeriod(tx, item)
        return null
      } else {
        return await verifyAttendanceCorrection(tx, item, input.resolution_ref?.attendance_adjustment_id)
      }
    case 'candidate_chosen':
      await verifyMidnightDecision(tx, item, input.resolution_ref?.candidate_key)
      return null
    case 'authorisation_attached':
      await verifyOvertimeAuthorisation(tx, item, input.resolution_ref?.overtime_authorization_id)
      return null
    case 'override_applied':
      await verifyPayrollOverride(tx, item, input.resolution_ref?.payroll_override_id)
      return null
    default:
      // Acknowledgements and decisions deliberately settle only the ticket.
      return null
  }
}

/** Corrected is an attendance action only when this item identifies the affected day. */
function hasAttendanceAdjustmentDay(item: QueueItemDbRow): boolean {
  const attendanceRecordId = stringField(item.subject_ref, 'attendance_record_id') ??
    stringField(item.evidence, 'attendance_record_id')
  if (item.kind === 'stale_reference_disagreement') return attendanceRecordId !== null
  if (
    item.kind === 'geographic_implausibility' &&
    stringField(item.subject_ref, 'punch_event_id') !== null
  ) return false
  if (
    item.kind !== 'over_20h_span' &&
    item.kind !== 'over_16h_person_day' &&
    item.kind !== 'over_24h_person_day' &&
    item.kind !== 'geographic_implausibility' &&
    item.kind !== 'negative_rest_gap'
  ) return false
  const personId = item.person_id ?? stringField(item.subject_ref, 'person_id')
  const entryDate = stringField(item.subject_ref, 'entry_date') ?? stringField(item.evidence, 'entry_date')
  return attendanceRecordId !== null || (personId !== null && entryDate !== null)
}

async function assignAttributionContracts(
  tx: Tx,
  item: QueueItemDbRow,
  input: ResolveQueueItemInput,
  ctx: QueueWriteContext,
): Promise<void> {
  const candidateIds = phase3CandidateIds(item.evidence) ?? []
  const personId = stringField(item.subject_ref, 'person_id')
  const entryDate = stringField(item.subject_ref, 'entry_date')
  const contractId = input.resolution_ref?.employment_contract_id
  if (!personId || !entryDate || !contractId) {
    throw repairValidation(item, 'assigned_contract', 'بيانات الإسناد غير مكتملة', 'assigned_contract requires the item date, person, and a contract id')
  }
  if (!candidateIds.includes(contractId)) {
    throw repairValidation(item, 'assigned_contract', 'العقد المختار ليس من مرشّحي هذا البند', 'the selected contract is not one of this item’s offered candidates')
  }

  const { rows: contracts } = await tx.query<{
    id: string
    site_id: string
    department_id: string | null
    legal_entity_id: string
  }>(
    `SELECT id, site_id, department_id, legal_entity_id
       FROM employment_contract
      WHERE id = $1 AND person_id = $2 AND legal_entity_id = $3
        AND effective_from <= $4::date
        AND (effective_to IS NULL OR $4::date < effective_to)
      FOR SHARE`,
    [contractId, personId, item.legal_entity_id, entryDate],
  )
  const contract = contracts[0]
  if (!contract) {
    throw repairValidation(item, 'assigned_contract', 'العقد المختار غير سارٍ في تاريخ البصمة', 'the selected candidate contract is not active for this person on the punch date')
  }

  await assertNoFrozenPeriod(tx, { contractIds: [contract.id], from: entryDate, to: entryDate })

  const { rows: pairs } = await tx.query<{ id: string }>(
    `SELECT id FROM punch_pair
      WHERE legal_entity_id = $1 AND person_id = $2 AND entry_date = $3::date
        AND employment_contract_id IS NULL AND superseded_by_pair_id IS NULL
      ORDER BY id
      FOR UPDATE`,
    [item.legal_entity_id, personId, entryDate],
  )
  if (pairs.length === 0) {
    throw repairConflict(
      item,
      'assigned_contract',
      'لا توجد بصمة حالية غير منسوبة لهذا اليوم؛ لم يُسجَّل الحل',
      'there is no current unattributed punch pair left on this person-day, so no resolution was recorded',
    )
  }

  await withAttendanceSheetChangeBatch(
    tx,
    { legalEntityId: item.legal_entity_id, actorId: ctx.actorId, source: 'user' },
    async () => {
      const recordIds = new Set<string>()
      for (const pair of pairs) {
        const upserted = await upsertAttributedRecord(tx, pair.id, {
          personId,
          employmentContractId: contract.id,
          entryDate,
          siteId: contract.site_id,
          departmentId: contract.department_id,
          legalEntityId: contract.legal_entity_id,
          actorId: ctx.actorId,
        })
        if (upserted.recordId !== null) recordIds.add(upserted.recordId)
        if (upserted.previousRecordId !== null) recordIds.add(upserted.previousRecordId)
      }

      const payable = createPayableService()
      for (const recordId of recordIds) await payable.payable(recordId)

      await attendanceRecordWriteHooks.run({
        tx,
        legalEntityId: item.legal_entity_id,
        attendanceRecordIds: [...recordIds],
        ctx: { ...ctx, legalEntityId: item.legal_entity_id },
      })
    },
  )
}

async function verifyPairExistsForQueuePunch(
  tx: Tx,
  item: QueueItemDbRow,
  pairId: string | undefined,
): Promise<void> {
  const punchEventId = stringField(item.subject_ref, 'punch_event_id')
  if (!pairId || !punchEventId) {
    throw repairConflict(item, 'paired', 'لا يوجد اقتران فعلي لهذه البصمة', 'the referenced punch pair does not prove this punch was paired')
  }
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM punch_pair
      WHERE id = $1 AND superseded_by_pair_id IS NULL
        AND (in_event_id = $2 OR out_event_id = $2)
      LIMIT 1`,
    [pairId, punchEventId],
  )
  if (!rows[0]) {
    throw repairConflict(item, 'paired', 'لا يوجد اقتران فعلي لهذه البصمة', 'the referenced punch pair does not prove this punch was paired')
  }
}

async function verifyBadgeReprocessed(
  tx: Tx,
  item: QueueItemDbRow,
  identifierId: string | undefined,
): Promise<void> {
  const badge = stringField(item.subject_ref, 'raw_badge')
  const device = stringField(item.subject_ref, 'device_serial')
  const period = stringField(item.subject_ref, 'period')
  if (!identifierId || !badge || !device || !period || !item.import_batch_id) {
    throw repairConflict(item, 'mapped_identifier', 'اربط البطاقة وأعد تشغيل الدفعة من شاشة ربط المعرّفات', 'the badge mapping and batch replay have not been verified')
  }
  const { rows: mappings } = await tx.query<{ id: string }>(
    `SELECT id FROM person_identifier
      WHERE id = $1 AND value = $2
        AND (scope_device_serial IS NULL OR scope_device_serial = $3)
        AND (scope_site_id IS NULL OR $4::text IS NULL OR scope_site_id = $4)
        AND valid_from <= (to_date($5 || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date
        AND (valid_to IS NULL OR valid_to > to_date($5 || '-01', 'YYYY-MM-DD'))
      LIMIT 1`,
    [identifierId, badge, device, item.site_id, period],
  )
  const { rows: unresolved } = await tx.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM punch_event
        WHERE import_batch_id = $1 AND raw_badge = $2 AND device_serial = $3
          AND to_char(punched_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM') = $4
          AND resolution_status = 'quarantined'
          AND resolution_reason IN ('unknown_badge', 'ambiguous_badge')
     ) AS exists`,
    [item.import_batch_id, badge, device, period],
  )
  if (!mappings[0] || unresolved[0]?.exists) {
    throw repairConflict(item, 'mapped_identifier', 'لم تُحل بصمات هذه البطاقة بعد؛ اربطها وأعد تشغيل الدفعة من شاشة ربط المعرّفات', 'the badge has not been mapped and reprocessed for this batch')
  }
}

async function verifyAttendanceCorrection(
  tx: Tx,
  item: QueueItemDbRow,
  adjustmentId: string | undefined,
): Promise<string> {
  const attendanceRecordId = stringField(item.subject_ref, 'attendance_record_id') ??
    stringField(item.evidence, 'attendance_record_id')
  const personId = item.person_id ?? stringField(item.subject_ref, 'person_id')
  const entryDate = stringField(item.subject_ref, 'entry_date') ?? stringField(item.evidence, 'entry_date')
  if (!attendanceRecordId && (!personId || !entryDate)) {
    throw repairConflict(item, 'corrected', 'لا توجد بيانات تربط التعديل بهذا البند', 'the item does not identify the attendance day this adjustment must repair')
  }
  const { rows } = await tx.query<{ id: string }>(
    `SELECT aa.id FROM attendance_adjustment aa
       JOIN attendance_record ar ON ar.id = aa.attendance_record_id
      WHERE ($1::text IS NULL OR aa.id = $1)
        AND aa.kind IN ('correction', 'repair', 'discretion')
        AND ($2::text IS NULL OR ar.id = $2)
        AND ($3::text IS NULL OR ar.person_id = $3)
        AND ($4::date IS NULL OR ar.entry_date = $4::date)
        AND aa.at > $5::timestamptz
      ORDER BY aa.at DESC, aa.seq DESC
      LIMIT 1`,
    [adjustmentId ?? null, attendanceRecordId ?? null, personId, entryDate ?? null, item.detected_at],
  )
  if (!rows[0]) {
    throw repairConflict(item, 'corrected', 'لا يوجد تعديل حضور أحدث من تاريخ رصد هذا البند ويثبت تصحيحه', 'no attendance adjustment created after detection proves this item was repaired')
  }
  return rows[0].id
}

async function verifyTaxBracketsCoverPeriod(tx: Tx, item: QueueItemDbRow): Promise<void> {
  const period = item.period ?? stringField(item.subject_ref, 'period')
  if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw repairConflict(
      item,
      'corrected',
      'لا توجد فترة صالحة للتحقق من شرائح الضريبة',
      'the item does not identify a valid tax period to verify',
    )
  }
  const { rows } = await tx.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM income_tax_bracket
        WHERE legal_entity_id = $1
          AND valid_from <= (to_date($2 || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date
          AND (valid_to IS NULL OR (to_date($2 || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date < valid_to)
     ) AS exists`,
    [item.legal_entity_id, period],
  )
  if (!rows[0]?.exists) {
    throw repairConflict(
      item,
      'corrected',
      'لا توجد شرائح ضريبة دخل سارية في آخر يوم من الفترة',
      'no income-tax bracket is effective on the final day of this period',
    )
  }
}

async function verifyMidnightDecision(
  tx: Tx,
  item: QueueItemDbRow,
  chosenSource: string | undefined,
): Promise<void> {
  const attendanceRecordId = stringField(item.subject_ref, 'attendance_record_id')
  if (!chosenSource || !attendanceRecordId) {
    throw repairConflict(item, 'candidate_chosen', 'اعتمد الاختيار من بطاقة الاحتساب أولاً', 'the classification decision has not been applied')
  }
  const { rows } = await tx.query<{ id: string }>(
    `SELECT md.id FROM midnight_ph_decision md
       JOIN day_classification dc ON dc.id = md.day_classification_id
      WHERE md.review_item_id = $1 AND md.chosen_source = $2
        AND md.superseded_at IS NULL AND dc.attendance_record_id = $3
        AND dc.midnight_decision_id = md.id
      LIMIT 1`,
    [item.id, chosenSource, attendanceRecordId],
  )
  if (!rows[0]) {
    throw repairConflict(item, 'candidate_chosen', 'اعتمد الاختيار من بطاقة الاحتساب أولاً', 'the classification decision has not been applied')
  }
}

async function verifyOvertimeAuthorisation(
  tx: Tx,
  item: QueueItemDbRow,
  authorisationId: string | undefined,
): Promise<void> {
  const contractId = stringField(item.subject_ref, 'employment_contract_id')
  const entryDate = stringField(item.subject_ref, 'entry_date')
  if (!authorisationId || !contractId || !entryDate) {
    throw repairConflict(item, 'authorisation_attached', 'أرفق التفويض من شاشة تفويضات العمل الإضافي أولاً', 'the overtime authorisation does not cover this item')
  }
  const { rows } = await tx.query<{ id: string }>(
    `SELECT oa.id FROM overtime_authorization oa
       JOIN employment_contract ec ON ec.id = $2 AND ec.legal_entity_id = oa.legal_entity_id
      WHERE oa.id = $1 AND oa.legal_entity_id = $3 AND oa.status = 'authorised'
        AND oa.from_date <= $4::date AND $4::date <= oa.to_date
        AND (
          (oa.scope_kind IN ('person_day', 'person_period') AND oa.scope_ref = ec.person_id)
          OR (oa.scope_kind = 'contract_period' AND oa.scope_ref = ec.id)
          OR (oa.scope_kind = 'department_period' AND oa.scope_ref = ec.department_id)
          OR (oa.scope_kind = 'work_package' AND oa.scope_ref = ec.work_package_id)
        )
      LIMIT 1`,
    [authorisationId, contractId, item.legal_entity_id, entryDate],
  )
  if (!rows[0]) {
    throw repairConflict(item, 'authorisation_attached', 'أرفق تفويضاً يغطي هذا العقد واليوم أولاً', 'the referenced overtime authorisation does not cover this contract-day')
  }
}

async function verifyPayrollOverride(
  tx: Tx,
  item: QueueItemDbRow,
  overrideId: string | undefined,
): Promise<void> {
  const personId = item.person_id ?? stringField(item.evidence, 'person_id')
  const period = item.period ?? stringField(item.evidence, 'period')
  if (!overrideId || !personId || !period) {
    throw repairConflict(item, 'override_applied', 'لا يوجد قرار رواتب مطبّق لهذا البند', 'the referenced payroll override does not exist')
  }
  const { rows } = await tx.query<{ override_id: string }>(
    `SELECT override_id FROM payroll_negative_net_decision
      WHERE override_id = $1 AND legal_entity_id = $2 AND source_queue_item_id = $3
        AND person_id = $4 AND trim(period_ref::text) = $5 AND status = 'applied'`,
    [overrideId, item.legal_entity_id, item.id, personId, period],
  )
  if (!rows[0]) {
    throw repairConflict(item, 'override_applied', 'لا يوجد قرار رواتب مطبّق لهذا البند', 'the referenced payroll override does not exist')
  }
}

function stringField(value: Record<string, unknown>, key: string): string | null {
  const found = value[key]
  return typeof found === 'string' ? found : null
}

function repairConflict(
  item: QueueItemDbRow,
  resolutionKind: ResolveQueueItemInput['resolution_kind'],
  messageAr: string,
  messageEn: string,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr,
    messageEn,
    details: { queue_item_id: item.id, kind: item.kind, resolution_kind: resolutionKind },
  })
}

function repairValidation(
  item: QueueItemDbRow,
  resolutionKind: ResolveQueueItemInput['resolution_kind'],
  messageAr: string,
  messageEn: string,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details: { queue_item_id: item.id, kind: item.kind, resolution_kind: resolutionKind },
  })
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
 * E2E-014 / PD-631: an attendance item whose effective department scope touches a proposed
 * or closed month takes no decision. Classification of a closed contract-day is locked
 * (`locked_skipped`, money/payroll/close/lock.ts), so a resolution could never reach the
 * frozen pay, and a deferral or an escalation would only hand that dead end to someone else.
 * The shared guard chooses P-2's typed 409 `PeriodProposed` or `PeriodClosed`, routing the
 * correction to withdrawal or فروقات. `assign` stays open: it names who owns the item, and
 * decides nothing.
 */
async function assertQueueItemPeriodOpen(tx: Tx, before: QueueItemDbRow): Promise<void> {
  if (before.period_scope_from === null) return
  await assertNoFrozenPeriod(tx, {
    departmentIds: before.period_scope_department_ids ?? [],
    from: before.period_scope_from,
    to: before.period_scope_to,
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
      legalEntityId: before.legal_entity_id,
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
               WHERE q.status <> 'resolved' AND (q.status <> 'deferred' OR q.deferred_until <= now())
                 AND q.due_at IS NOT NULL AND q.due_at < now()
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
    'cross_contract_overlap',
    'negative_net',
    'tax_brackets_missing',
    'cycle_window_breach',
    'advance_reconciliation_gap',
    'advance_recovery',
    'negative_rest_gap',
    'cross_statement_duplicate',
    // Phase 7's billing detectors raise these two (billing/run/service.ts, corrections/detector.ts).
    'billing_no_rate',
    'billing_correction_choice',
    // PD-673 WS-C1: `segment_conflict` is raised by the arrival path
    // (`segments/segment-arrival.ts`), so T-7 must not grey it out as undetected. Added in
    // WS-C3 alongside the spec's list — the rail and its witness had to move together, because
    // a rail that greys a kind the code already raises tells the supervisor nothing detects it.
    'segment_conflict',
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
      // PD-673 §15.4 — `segment_conflict` is a domain invariant like PD-661's overlap, so it is
      // forced here for the same reason the item is INSERTED with `blocks_close = true`: a site
      // that later edits its `queue_sla` must not be able to quietly unblock closing a month that
      // still holds a contested day.
      blocks_close: kind === 'cross_contract_overlap' || kind === 'segment_conflict' || sla.blocks_close,
      queue_sla_rule_id: resolved?.ruleId ?? null,
      detector_shipped: shipped.has(kind),
    })
  }
  return rail
}
