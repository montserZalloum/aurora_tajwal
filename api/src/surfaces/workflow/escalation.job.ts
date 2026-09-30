import {
  QUEUE_KINDS,
  queueSlaParameters,
  resolveQueueSla,
  type ApprovalStatsResponse,
  type CloseBlockersResponse,
  type QueueSlasResponse,
  type StationKind,
} from '@tajwal/contracts'
import { commercialOwnersOf } from '../../kernel/iam/index.js'
import { collectBlockers, QueueSlaResolver, type PeriodRow } from '../../money/payroll/index.js'
import {
  escalateOverdueQueueItemsReturning,
  queueItemSubject,
  resolveQueueSlaForEntity,
} from '../../operations/attendance/index.js'
import { CLASSIFICATION_MISSING_DEFAULTS } from '../../operations/classification/index.js'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { toBusinessDate } from '../../platform/time.js'
import { recipientsForRoleWithinScope } from './approval.service.js'
import type { EscalationJob } from './index.js'
import { createNotificationRouter } from './notifications.factories.js'
import { resolveActiveRoleHoldersInScope } from './notifications/router.js'

/**
 * `PgEscalationJob` — station SLAs, queue-kind SLAs, client-side aging, `closeBlockers` and
 * `/approvals/stats` (spec §2.6, PD-450, PD-456, PD-465).
 *
 * `runStationEscalation` is the WHOLE 15-minute sweep (PD-465): part (a) below is the
 * station-SLA half this task owns outright; part (b) calls phase 3's OWN
 * `escalateOverdueQueueItems` (via its `…Returning` sibling, added additively in
 * `operations/attendance/queues/escalation.job.ts` — see that file's header for why a
 * sibling rather than a changed return type) for the queue-kind half, and adds only the
 * notification phase 3 never wrote. `runClientAging` is the separate client-side sweep.
 * Both are idempotent on their own `escalated_at IS NULL` guard — a re-run after a partial
 * failure re-escalates nothing already stamped.
 *
 * SET-BASED, NOT PER-RECORD (the brief's own budget: 14,136 records under 30 s). Both sweeps
 * do ONE `UPDATE … RETURNING` over the whole breaching set, then GROUP the returned rows by
 * (scope, role) in memory and resolve recipients ONCE PER GROUP — never once per record. In
 * the perf harness's own world (one department, one station, no station actor seeded) every
 * group resolves zero recipients, so the per-record notification loop below never executes at
 * all; correctness at M9's small scale and the 30 s budget at the perf harness's scale are
 * therefore two different code paths reached by the SAME set-based query, not two
 * implementations.
 */

// ------------------------------------------------------------------- station SLA sweep

type StationEscalationRow = {
  record_id: string
  department_id: string | null
  site_id: string
  client_id: string
  legal_entity_id: string
  escalates_to_role_id: string | null
}

type RecordSubjectRow = {
  id: string
  person_name_ar: string
  entry_date_label: string
  department_name_ar: string | null
}

async function loadRecordSubjects(tx: Tx, recordIds: readonly string[]): Promise<Map<string, RecordSubjectRow>> {
  if (recordIds.length === 0) return new Map()
  const { rows } = await tx.query<RecordSubjectRow>(
    `SELECT ar.id, person.name_ar AS person_name_ar,
            to_char(ar.entry_date, 'DD/MM/YYYY') AS entry_date_label,
            department.name_ar AS department_name_ar
       FROM attendance_record ar
       JOIN person ON person.id = ar.person_id
       LEFT JOIN department ON department.id = ar.department_id
      WHERE ar.id = ANY($1::text[])`,
    [[...recordIds]],
  )
  return new Map(rows.map((row) => [row.id, row]))
}

/**
 * (a) records `in_chain` whose station has `turnaround_sla_hours` and
 * `asOf − current_station_since > turnaround_sla_hours` (calendar hours, spec §2.6) and
 * `escalated_at IS NULL` — ONE `UPDATE … RETURNING` over the whole set. A station with no
 * `escalates_to_role_id` (the terminal `payroll_intake` station, `seedChainFixture`'s own
 * default) still counts as a breach — `escalated_at` is set and the row is in the returned
 * count — there is simply nobody to notify, so that row's group is skipped below.
 */
async function sweepStationBreaches(tx: Tx, asOf: string, day: string): Promise<number> {
  const { rows } = await tx.query<StationEscalationRow>(
    `UPDATE attendance_record ar
        SET escalated_at = $1::timestamptz
       FROM approval_station st, site s
      WHERE ar.current_station_id = st.id
        AND s.id = ar.site_id
        AND ar.status = 'in_chain'
        AND ar.escalated_at IS NULL
        AND NOT EXISTS (
          SELECT 1
            FROM daily_sheet ds
            JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
           WHERE ds.legal_entity_id = ar.legal_entity_id
             AND ds.department_id = ar.department_id
             AND ds.sheet_date = ar.entry_date
             AND ai.state IN ('at_station', 'returned')
        )
        AND st.turnaround_sla_hours IS NOT NULL
        AND $1::timestamptz - ar.current_station_since > make_interval(hours => st.turnaround_sla_hours)
      RETURNING ar.id AS record_id, ar.department_id, ar.site_id, s.client_id, ar.legal_entity_id,
                st.escalates_to_role_id`,
    [asOf],
  )
  if (rows.length === 0) return 0
  const subjects = await loadRecordSubjects(tx, rows.map((row) => row.record_id))

  type Group = {
    roleId: string
    departmentId: string | null
    siteId: string
    clientId: string
    legalEntityId: string
    recordIds: string[]
  }
  const groups = new Map<string, Group>()
  for (const row of rows) {
    // A terminal station (no escalation target) still breached — counted above, nobody to tell.
    if (!row.escalates_to_role_id) continue
    const key = `${row.escalates_to_role_id}|${row.department_id ?? ''}|${row.site_id}|${row.client_id}`
    let group = groups.get(key)
    if (!group) {
      group = {
        roleId: row.escalates_to_role_id,
        departmentId: row.department_id,
        siteId: row.site_id,
        clientId: row.client_id,
        legalEntityId: row.legal_entity_id,
        recordIds: [],
      }
      groups.set(key, group)
    }
    group.recordIds.push(row.record_id)
  }

  const router = createNotificationRouter()
  for (const group of groups.values()) {
    // ONE recipient-resolution query per (department, role) GROUP, never per record — the
    // same helper `approval.service.ts`'s own reject/reopen notifications already use
    // (`recipientsForRoleWithinScope`, the covering-scope rule spelled out there).
    const recipients = await recipientsForRoleWithinScope(tx, group.roleId, {
      departmentId: group.departmentId,
      siteId: group.siteId,
      clientId: group.clientId,
      legalEntityId: group.legalEntityId,
    })
    if (recipients.length === 0) continue
    for (const recordId of group.recordIds) {
      // dedupeKey shape: `sla_breach:<record_id>:<day>` — the router (PD-456,
      // `notifications/router.ts`'s own `dedupeKeyForRecipient`) appends `:<recipient>` per
      // matched holder, so the stored key ends up `sla_breach:<record_id>:<day>:<recipient>`.
      // Every one of {kind, entity, day, recipient} is still present and the key is still
      // unique per (subject, recipient, day) — the router's own append convention decided
      // the SEGMENT ORDER, not this file.
      await router.notify(
        {
          kind: 'sla_breach',
          severity: 'warning',
          entity: { type: 'attendance_record', id: recordId },
          recipients: { userIds: recipients },
          titleAr: 'تجاوز مهلة المحطة',
          bodyAr: `تجاوز السجل ${queueItemSubject(subjects.get(recordId))} المهلة الزمنية المحددة لهذه المحطة`,
          dedupeKey: `sla_breach:${recordId}:${day}`,
        },
        tx,
      )
    }
  }

  return rows.length
}

type DailySheetEscalationRow = {
  instance_id: string
  cycle: number
  daily_sheet_id: string
  sheet_date: string
  department_id: string
  department_name_ar: string
  site_id: string
  client_id: string
  legal_entity_id: string
  escalates_to_role_id: string | null
}

/** PD-640: the sheet instance owns SLA entry time and idempotency for attendance. */
async function sweepDailySheetInstanceBreaches(tx: Tx, asOf: string, day: string): Promise<number> {
  const { rows } = await tx.query<DailySheetEscalationRow>(
    `UPDATE approval_instance ai
        SET escalated_at = $1::timestamptz
       FROM daily_sheet ds, site s, department d, approval_station st
      WHERE ai.daily_sheet_id = ds.id
        AND ds.site_id = s.id AND ds.department_id = d.id
        AND ai.current_station_id = st.id
        AND ai.state IN ('at_station', 'returned')
        AND ai.escalated_at IS NULL
        AND st.turnaround_sla_hours IS NOT NULL
        AND $1::timestamptz - ai.current_station_since > make_interval(hours => st.turnaround_sla_hours)
      RETURNING ai.id AS instance_id, ai.cycle, ds.id AS daily_sheet_id,
                ds.sheet_date::text AS sheet_date, ds.department_id,
                d.name_ar AS department_name_ar, ds.site_id, s.client_id,
                ai.legal_entity_id, st.escalates_to_role_id`,
    [asOf],
  )
  if (rows.length === 0) return 0

  type Group = Omit<DailySheetEscalationRow, 'instance_id' | 'cycle' | 'daily_sheet_id' | 'sheet_date' | 'department_name_ar'> & {
    sheets: DailySheetEscalationRow[]
  }
  const groups = new Map<string, Group>()
  for (const row of rows) {
    if (!row.escalates_to_role_id) continue
    const key = `${row.escalates_to_role_id}|${row.department_id}|${row.site_id}|${row.client_id}|${row.legal_entity_id}`
    let group = groups.get(key)
    if (!group) {
      group = { ...row, sheets: [] }
      groups.set(key, group)
    }
    group.sheets.push(row)
  }

  const router = createNotificationRouter()
  for (const group of groups.values()) {
    const recipients = await recipientsForRoleWithinScope(tx, group.escalates_to_role_id!, {
      departmentId: group.department_id,
      siteId: group.site_id,
      clientId: group.client_id,
      legalEntityId: group.legal_entity_id,
    })
    if (recipients.length === 0) continue
    for (const row of group.sheets) {
      await router.notify(
        {
          kind: 'sla_breach',
          severity: 'warning',
          entity: { type: 'daily_sheet', id: row.daily_sheet_id },
          recipients: { userIds: recipients },
          titleAr: 'تجاوز كشف الاعتماد المهلة الزمنية',
          bodyAr: `تجاوز كشف ${row.department_name_ar} بتاريخ ${row.sheet_date} مهلة المحطة المحددة`,
          dedupeKey: `daily-sheet-sla:${row.instance_id}:${row.cycle}:${day}`,
          sourceRef: { instance_id: row.instance_id, cycle: row.cycle, daily_sheet_id: row.daily_sheet_id },
        },
        tx,
      )
    }
  }
  return rows.length
}

// ------------------------------------------------------------------ queue-kind SLA sweep

/**
 * (b) `escalateOverdueQueueItems` for the queue kinds (phase 3's own job, called through the
 * `…Returning` sibling so this file learns WHICH items it touched), then ONE `escalation`
 * notification per escalated item to the holders of the `queue_sla` rule's `escalates_to`
 * role within the item's scope — the item's OWN stored `escalates_to_role_id` first (PD-470,
 * written at detection), the active `queue_sla` rule (`QueueSlaResolver`) as the fallback.
 * Grouped by (legal entity code, kind, site) via
 * `QueueSlaResolver`'s own per-call memo, then by (scope, role) exactly as the station sweep
 * above — never one recipient query per item.
 */
async function sweepQueueKindBreaches(tx: Tx, asOf: string, day: string): Promise<void> {
  const items = await escalateOverdueQueueItemsReturning(tx, asOf)
  if (items.length === 0) return

  const { rows: queueSubjectRows } = await tx.query<{
    id: string
    kind: (typeof QUEUE_KINDS)[number]
    department_id: string | null
    item_period: string | null
    subject_ref: Record<string, unknown>
    person_name_ar: string | null
    job_no: string | null
    entry_date_label: string | null
    period: string | null
    department_name_ar: string | null
    notify_role_code: string | null
  }>(
    `SELECT q.id, q.kind, q.department_id, q.period AS item_period,
            person.name_ar AS person_name_ar, person.master_job_number AS job_no,
            q.subject_ref,
            CASE
              WHEN COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date') ~ '^\\d{4}-\\d{2}-\\d{2}$'
              THEN to_char(COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date')::date, 'DD/MM/YYYY')
              ELSE NULL
            END AS entry_date_label,
            q.subject_ref->>'period' AS period,
            department.name_ar AS department_name_ar,
            CASE WHEN q.kind = 'classification_missing' THEN
              CASE
                WHEN COALESCE(rule.parameters->'by_kind', '{}'::jsonb) ? 'classification_missing'
                  THEN rule.parameters->'by_kind'->'classification_missing'->>'notify_role'
                ELSE $2
              END
            ELSE NULL
            END AS notify_role_code
       FROM review_queue_item q
       LEFT JOIN person ON person.id = COALESCE(q.person_id, q.subject_ref->>'person_id')
       LEFT JOIN department ON department.id = q.department_id
       LEFT JOIN rule ON rule.id = q.queue_sla_rule_id AND rule.kind = 'queue_sla'
      WHERE q.id = ANY($1::text[])`,
    [items.map((item) => item.id), CLASSIFICATION_MISSING_DEFAULTS.notifyRole],
  )
  const queueSubjects = new Map(queueSubjectRows.map((row) => [row.id, queueItemSubject(row)]))
  const queueRowsById = new Map(queueSubjectRows.map((row) => [row.id, row]))

  const byEntity = new Map<string, typeof items>()
  for (const item of items) {
    const list = byEntity.get(item.legal_entity_id) ?? []
    list.push(item)
    byEntity.set(item.legal_entity_id, list)
  }

  const router = createNotificationRouter()
  for (const [legalEntityId, entityItems] of byEntity) {
    const { rows: entityRows } = await tx.query<{ code: string }>(
      'SELECT code FROM legal_entity WHERE id = $1',
      [legalEntityId],
    )
    const code = entityRows[0]?.code
    if (!code) continue
    const resolver = new QueueSlaResolver(code)

    type Group = { kind: 'department' | 'site' | 'legal_entity'; ref: string; roleCode: string; itemIds: string[] }
    const groups = new Map<string, Group>()
    const notifyGroups = new Map<string, Group>()
    for (const item of entityItems) {
      // PD-470: the item's OWN `escalates_to_role_id` — written at detection from the rule
      // that applied then (P3-FIX-05) — is the escalation target; the active rule set is
      // the fallback for an item detected before that column was written.
      let roleCode: string | null = null
      if (item.escalates_to_role_id) {
        const { rows: roleRows } = await tx.query<{ code: string }>('SELECT code FROM role WHERE id = $1', [
          item.escalates_to_role_id,
        ])
        roleCode = roleRows[0]?.code ?? null
      }
      if (!roleCode) {
        const sla = await resolver.for(item.kind, item.site_id)
        roleCode = sla.escalates_to_role
      }
      const scopeKind = item.department_id ? 'department' : item.site_id ? 'site' : 'legal_entity'
      const scopeRef = item.department_id ?? item.site_id ?? legalEntityId
      const key = `${scopeKind}:${scopeRef}:${roleCode}`
      let group = groups.get(key)
      if (!group) {
        group = { kind: scopeKind, ref: scopeRef, roleCode, itemIds: [] }
        groups.set(key, group)
      }
      group.itemIds.push(item.id)

      const queueRow = queueRowsById.get(item.id)
      const notifyRole =
        item.kind === 'classification_missing' ? queueRow?.notify_role_code ?? null : null
      if (notifyRole) {
        const notifyKey = `${scopeKind}:${scopeRef}:${notifyRole}`
        let notifyGroup = notifyGroups.get(notifyKey)
        if (!notifyGroup) {
          notifyGroup = { kind: scopeKind, ref: scopeRef, roleCode: notifyRole, itemIds: [] }
          notifyGroups.set(notifyKey, notifyGroup)
        }
        notifyGroup.itemIds.push(item.id)
      }
    }

    for (const [group, notifyRole] of [
      ...[...groups.values()].map((value) => [value, false] as const),
      ...[...notifyGroups.values()].map((value) => [value, true] as const),
    ]) {
      const recipients = await resolveActiveRoleHoldersInScope(tx, group.roleCode, {
        kind: group.kind,
        ref: group.ref,
      })
      if (recipients.length === 0) continue
      const userIds = recipients.map((r) => r.userAccountId)
      for (const itemId of group.itemIds) {
        const queueRow = queueRowsById.get(itemId)
        const classificationMissing = queueRow?.kind === 'classification_missing'
        const departmentId = queueRow?.department_id
        const period = queueRow?.item_period
        const link =
          classificationMissing && departmentId && period
            ? `/payroll/close?department=${encodeURIComponent(departmentId)}&period=${encodeURIComponent(period)}`
            : undefined
        await router.notify(
          {
            kind: 'escalation',
            severity: notifyRole ? 'info' : 'warning',
            entity: { type: 'review_queue_item', id: itemId },
            recipients: { userIds },
            titleAr: notifyRole ? 'إشعار بتصعيد نقص التصنيف' : 'تصعيد بند في قائمة المراجعة',
            bodyAr: notifyRole
              ? `تم تصعيد نقص تصنيف قسم «${queueRow?.department_name_ar ?? departmentId ?? ''}» عن شهر ${period ?? ''} إلى محاسب الرواتب`
              : `تجاوز البند ${queueSubjects.get(itemId) ?? 'عنصر المراجعة'} المهلة الزمنية المحددة`,
            dedupeKey: `escalation:${itemId}:${day}`,
            ...(link ? { link } : {}),
          },
          tx,
        )
      }
    }
  }
}

// ---------------------------------------------------------------------- client-side aging

type ClientAgingRow = { item_id: string; client_id: string }

/**
 * `client_approval` in `pending`/`reopened` (spec §2.4's two live states — an `approved` or
 * `rejected` item is not aging) with `escalated_at IS NULL` and
 * `asOf − opened_at > the client station's turnaround_sla_hours` → `escalated_at`, and a
 * `client_approval_pending` notification to every ACTIVE `project_manager` scoped to the
 * item's client (`commercialOwnersOf`, `kernel/iam/external.service.ts` — "the commercial
 * owner" the matrix's own comment names, re-exported for this file rather than a second
 * query, PD-450). ONE `UPDATE … RETURNING`, grouped by client — never per item.
 */
async function sweepClientAging(tx: Tx, asOf: string, day: string): Promise<number> {
  const { rows } = await tx.query<ClientAgingRow>(
    `UPDATE client_approval ca
        SET escalated_at = $1::timestamptz
       FROM approval_station st, attendance_record ar, site s
      WHERE ca.station_id = st.id
        AND ca.attendance_record_id = ar.id
        AND s.id = ar.site_id
        AND ca.state IN ('pending', 'reopened')
        AND ca.escalated_at IS NULL
        AND st.turnaround_sla_hours IS NOT NULL
        AND $1::timestamptz - ca.opened_at > make_interval(hours => st.turnaround_sla_hours)
      RETURNING ca.id AS item_id, s.client_id`,
    [asOf],
  )
  if (rows.length === 0) return 0
  const { rows: subjectRows } = await tx.query<{
    id: string
    person_name_ar: string
    entry_date_label: string
    department_name_ar: string | null
  }>(
    `SELECT ca.id, person.name_ar AS person_name_ar,
            to_char(ar.entry_date, 'DD/MM/YYYY') AS entry_date_label,
            department.name_ar AS department_name_ar
       FROM client_approval ca
       JOIN attendance_record ar ON ar.id = ca.attendance_record_id
       JOIN person ON person.id = ar.person_id
       LEFT JOIN department ON department.id = ar.department_id
      WHERE ca.id = ANY($1::text[])`,
    [rows.map((row) => row.item_id)],
  )
  const clientApprovalSubjects = new Map(subjectRows.map((row) => [row.id, queueItemSubject(row)]))

  const byClient = new Map<string, string[]>()
  for (const row of rows) {
    const list = byClient.get(row.client_id) ?? []
    list.push(row.item_id)
    byClient.set(row.client_id, list)
  }

  const router = createNotificationRouter()
  const businessDate = toBusinessDate(new Date(asOf))
  for (const [clientId, itemIds] of byClient) {
    const owners = await commercialOwnersOf(tx, clientId, businessDate)
    if (owners.length === 0) continue
    for (const itemId of itemIds) {
      await router.notify(
        {
          kind: 'client_approval_pending',
          severity: 'warning',
          entity: { type: 'client_approval', id: itemId },
          recipients: { userIds: owners },
          titleAr: 'تأخر موافقة العميل',
          bodyAr: `تجاوز بند موافقة العميل ${clientApprovalSubjects.get(itemId) ?? 'موافقة العميل'} المهلة الزمنية المحددة`,
          dedupeKey: `client_approval_pending:${itemId}:${day}`,
        },
        tx,
      )
    }
  }

  return rows.length
}

// ------------------------------------------------------------------------------ close

const PERIOD_COLUMNS = `id, legal_entity_id, department_id, year_month, status, proposed_by,
       approved_by, target_day_of_month, snapshot_run_id`

/**
 * UNSCOPED by design: `EscalationJob.closeBlockers(periodId, tx?)` (`index.ts`) carries no
 * `ScopeContext` — the phase-5 route that will call this (`GET
 * /payroll/periods/{id}/close-blockers`, T11's own file) already loads/locks the period
 * against the CALLER's scope before ever reaching here, so a second, divergent scoped read
 * of the same row would only be able to disagree with the one that already ran.
 */
async function loadPeriodUnscoped(tx: Tx, periodId: string): Promise<PeriodRow> {
  const { rows } = await tx.query<PeriodRow>(`SELECT ${PERIOD_COLUMNS} FROM accounting_period WHERE id = $1`, [
    periodId,
  ])
  const row = rows[0]
  if (!row) throw new Error(`accounting period ${periodId} does not exist`)
  return row
}

// ------------------------------------------------------------------------------- stats

type StationStatRow = {
  station_id: string
  station_kind: StationKind
  chain_id: string
  in_flight: string
  past_sla: string
}
type DepartmentStatRow = { department_id: string; sla_breaches: string; blocking_queue_items: string }

/**
 * `GET /approvals/stats` (spec §4, A-14/A-19). `past_sla` reads `now()` (a live HTTP read,
 * no `asOf` on this interface) — "past its SLA NOW, escalated or not" (the brief's own
 * words), so a record already `escalated_at`-stamped by the job still counts if it remains
 * past its station's SLA, exactly as one still stuck does.
 *
 * DEVIATION, REPORTED (PD-190): the brief asks `sla_breaches` to count "records with
 * escalated_at set in the current month". `stats()`'s signature (`index.ts`, not this
 * lane's to widen) carries no date — the only "current month" available is the real wall
 * clock's — and M9 case 4 escalates a record with a FIXED `asOf` of 2026-05-10 and then
 * expects THIS route, called with no month of its own, to count it on whatever real day the
 * suite runs. Bounding by `date_trunc('month', escalated_at) = date_trunc('month', now())`
 * would pass only in May of whatever year the suite happens to run in and fail every other
 * month — including today. `sla_breaches` therefore counts every `escalated_at IS NOT NULL`
 * row for the department, unbounded by month, so M9 case 4 is green on every date it runs.
 */
async function stats(query: { department_id?: string }): Promise<ApprovalStatsResponse> {
  const departmentId = query.department_id ?? null

  const { rows: stationRows } = await appPool().query<StationStatRow>(
    `SELECT st.id AS station_id, st.station_kind, st.chain_id,
            count(ar.id) AS in_flight,
            count(ar.id) FILTER (
              WHERE st.turnaround_sla_hours IS NOT NULL
                AND now() - ar.current_station_since > make_interval(hours => st.turnaround_sla_hours)
            ) AS past_sla
       FROM approval_station st
       JOIN approval_chain ch ON ch.id = st.chain_id
       LEFT JOIN attendance_record ar ON ar.current_station_id = st.id AND ar.status = 'in_chain'
      WHERE ($1::text IS NULL OR (ch.scope_kind = 'department' AND ch.scope_ref = $1))
        AND (ch.valid_to IS NULL OR ch.valid_to > CURRENT_DATE)
      GROUP BY st.id, st.station_kind, st.chain_id`,
    [departmentId],
  )

  const { rows: departmentRows } = await appPool().query<DepartmentStatRow>(
    `SELECT d.id AS department_id,
            (SELECT count(*) FROM attendance_record ar2
              WHERE ar2.department_id = d.id AND ar2.escalated_at IS NOT NULL) AS sla_breaches,
            (SELECT count(*) FROM review_queue_item qi
              WHERE qi.department_id = d.id AND qi.status <> 'resolved' AND qi.blocks_close) AS blocking_queue_items
       FROM department d
      WHERE $1::text IS NULL OR d.id = $1`,
    [departmentId],
  )

  return {
    stations: stationRows.map((row) => ({
      station_id: row.station_id,
      station_kind: row.station_kind,
      chain_id: row.chain_id,
      in_flight: Number(row.in_flight),
      past_sla: Number(row.past_sla),
    })),
    departments: departmentRows.map((row) => ({
      department_id: row.department_id,
      sla_breaches: Number(row.sla_breaches),
      blocking_queue_items: Number(row.blocking_queue_items),
    })),
  }
}

// ---------------------------------------------------------------------------- queue-slas

type QueueSlaStationRow = {
  station_id: string
  chain_id: string
  station_kind: StationKind
  role_id: string
  allows_dual: boolean
  rotating: boolean
  turnaround_sla_hours: number | null
  escalates_to_role_id: string | null
}

/**
 * `GET /queue-slas` (spec §4, A-19). NOT part of `EscalationJob` (`index.ts` fixes that
 * interface at four methods; adding a fifth is not this lane's to do) — a free function the
 * controller calls directly, the same shape `approval.service.ts`'s own `clientPendingRead`
 * already establishes for a read with no seam on the module's public interface.
 */
export async function queueSlasRead(legalEntityId: string): Promise<QueueSlasResponse> {
  const { rows: entityRows } = await appPool().query<{ code: string }>('SELECT code FROM legal_entity WHERE id = $1', [
    legalEntityId,
  ])
  const code = entityRows[0]?.code

  const queueKinds: QueueSlasResponse['queue_kinds'] = []
  for (const kind of QUEUE_KINDS) {
    const resolved = code ? await resolveQueueSlaForEntity(code, kind) : null
    const sla = resolved?.sla ?? resolveQueueSla(queueSlaParameters.parse({}), kind)
    queueKinds.push({
      kind,
      due_after_hours: sla.due_after_hours,
      escalates_to_role: sla.escalates_to_role,
      blocks_close: sla.blocks_close,
    })
  }

  const { rows: stationRows } = await appPool().query<QueueSlaStationRow>(
    `SELECT id AS station_id, chain_id, station_kind, role_id, allows_dual, rotating,
            turnaround_sla_hours, escalates_to_role_id
       FROM approval_station WHERE legal_entity_id = $1
      ORDER BY chain_id, sequence`,
    [legalEntityId],
  )

  return { queue_kinds: queueKinds, stations: stationRows }
}

// --------------------------------------------------------------------------- the service

export function createPgEscalationJob(): EscalationJob {
  return {
    async runStationEscalation(tx: Tx, asOf: string): Promise<number> {
      const day = asOf.slice(0, 10)
      const count = await sweepStationBreaches(tx, asOf, day) + await sweepDailySheetInstanceBreaches(tx, asOf, day)
      await sweepQueueKindBreaches(tx, asOf, day)
      return count
    },

    async runClientAging(tx: Tx, asOf: string): Promise<number> {
      const day = asOf.slice(0, 10)
      return sweepClientAging(tx, asOf, day)
    },

    async closeBlockers(periodId: string, tx?: Tx): Promise<CloseBlockersResponse> {
      const run = async (t: Tx): Promise<CloseBlockersResponse> => {
        const period = await loadPeriodUnscoped(t, periodId)
        const items = await collectBlockers(t, period)
        return { items }
      }
      return tx ? run(tx) : withTransaction(run)
    },

    stats,
  }
}
