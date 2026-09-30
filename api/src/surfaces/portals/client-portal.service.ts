import {
  type ClientDepartmentsResponse,
  type ClientDepartmentsQuery,
  type ClientApprovalState,
  type ClientSheetDailyQuery,
  type ClientSheetMonthlyQuery,
  type ClientSheetResponse,
  type ClientSheetRow,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { createBatchService, createChainService, type ActorContext } from '../workflow/index.js'
import type { ClientPortalService } from './index.js'
import { assertDepartmentInClient, externalClientOf, monthEnd } from './portal-scope.js'

/**
 * `PgClientPortalService` — C-1/C-2's read surface (spec §2.10, §4; PD-459). Every
 * read is:
 *
 *   - SCOPED by `externalClientOf`/`assertDepartmentInClient` (`portal-scope.ts`) —
 *     the hard `client_id` predicate, never `data_scope` (spec §2.9's last
 *     paragraph, restated for the portal);
 *   - a SINGLE query for the rows (department + date/period, with the person and
 *     `client_approval` joins) plus ONE `flagsFor()` call — no per-row read, which
 *     is what the 456-row/1.5 s budget (spec §7) needs;
 *   - AUDITED as exactly one `audit_event` per view, served or denied (PD-459) —
 *     written with `createAuditWriter().write()` OUTSIDE any wrapping transaction
 *     (this file opens none), so the denied write commits on its own and the 403
 *     thrown right after it can never roll it back.
 *
 * `clientSheetRowSchema` is `.strictObject()` and never carries `national_id`/
 * `pay_rate`/`ss_registered_wage`/a bank field (packages/contracts/src/workflow/
 * portal.ts's own header) — the SELECT below simply never reads them, rather than
 * relying on `kernel/iam`'s `project()` to strip them after the fact.
 */

type SheetRowDb = {
  attendance_record_id: string
  person_id: string
  person_display_name: string
  entry_date: string
  payable_seconds: number
  device_seconds: number
  status: string
  current_station_id: string | null
  ca_state: ClientApprovalState | null
  ca_required: number | null
  ca_first_action_at: Date | null
}

async function loadSheetRows(
  legalEntityId: string,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<SheetRowDb[]> {
  const { rows } = await appPool().query<SheetRowDb>(
    `SELECT ar.id AS attendance_record_id, ar.person_id, p.name_ar AS person_display_name,
            ar.entry_date::text AS entry_date, ar.payable_seconds, ar.device_seconds, ar.status,
            ar.current_station_id,
            ca.state AS ca_state, ca.required_approvals AS ca_required, ca.first_action_at AS ca_first_action_at
       FROM attendance_record ar
       JOIN person p ON p.id = ar.person_id
       LEFT JOIN client_approval ca ON ca.attendance_record_id = ar.id
      WHERE ar.legal_entity_id = $1
        AND ar.department_id = $2
        AND ar.entry_date >= $3::date
        AND ar.entry_date <= $4::date
      ORDER BY ar.entry_date, ar.id`,
    [legalEntityId, departmentId, dateFrom, dateTo],
  )
  return rows
}

type DepartmentContext = { legalEntityId: string; siteId: string; clientId: string }

/** `department -> site -> client` — a plain org-table join, owned locally rather
 *  than reaching into `surfaces/workflow/chain.service.ts`'s own (unexported from
 *  its barrel) `loadDepartmentSubjectContext` (CONVENTIONS §1 — no cross-module
 *  reach for an internal helper; `approval.controller.ts`'s own `notFoundOn404`
 *  is the same idiom, copied rather than imported). */
async function loadDepartmentContext(departmentId: string): Promise<DepartmentContext | undefined> {
  const { rows } = await appPool().query<{ legal_entity_id: string; site_id: string; client_id: string }>(
    `SELECT d.legal_entity_id, d.site_id, s.client_id
       FROM department d
       JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [departmentId],
  )
  const row = rows[0]
  return row ? { legalEntityId: row.legal_entity_id, siteId: row.site_id, clientId: row.client_id } : undefined
}

type DateOrPeriod = { date: string } | { period: string }

async function auditRead(
  actor: ActorContext,
  departmentId: string,
  outcome: 'served' | 'denied',
  after: Record<string, unknown>,
): Promise<void> {
  await createAuditWriter().write({
    actorId: actor.actorId,
    legalEntityId: actor.legalEntityId,
    actorRole: null,
    realm: 'external',
    entityType: 'attendance_sheet',
    entityId: departmentId,
    action: 'read',
    before: null,
    after: { outcome, ...after },
    reason: null,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })
}

/**
 * The one path both `dailySheet`/`monthlySheet` share. `dateOrPeriod` is what
 * PD-459's `after` payload names (`date` for the daily sheet, `period` for the
 * monthly one); `dateFrom`/`dateTo` is the same window as an inclusive
 * `entry_date` range (a single day for the daily sheet).
 */
async function readSheet(
  actor: ActorContext,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
  resolutionEntryDate: string,
  dateOrPeriod: DateOrPeriod,
): Promise<ClientSheetResponse> {
  const pool = appPool()
  const clientId = await externalClientOf(actor.actorId, pool)

  try {
    await assertDepartmentInClient(departmentId, clientId, pool)
  } catch (error) {
    // PD-459: the denied attempt is audited BEFORE the 403 is thrown, in its own
    // write (this function opens no transaction of its own, so there is nothing
    // for the throw right after to roll back).
    await auditRead(actor, departmentId, 'denied', { reason: 'out_of_scope', department_id: departmentId, ...dateOrPeriod })
    throw error
  }

  const deptContext = await loadDepartmentContext(departmentId)
  if (!deptContext) throw new Error(`department ${departmentId} does not exist`)

  const { stations } = await createChainService().resolve({
    legalEntityId: deptContext.legalEntityId,
    departmentId,
    siteId: deptContext.siteId,
    clientId: deptContext.clientId,
    workPackageId: null,
    entryDate: resolutionEntryDate,
  })
  // PD-472: a department whose chain has no client_rep station (client approval off for
  // that client) still shows its sheet to the rep — read-only, `station_id: null`.
  const clientStation = stations.find((s) => s.station_kind === 'client_rep') ?? null

  const rows = await loadSheetRows(deptContext.legalEntityId, departmentId, dateFrom, dateTo)
  const allIds = rows.map((r) => r.attendance_record_id)
  const flagsMap = await createBatchService().flagsFor(allIds, actor.actorId, {
    departmentId,
    dateFrom,
    dateTo,
  })

  // This task's own defect (a): a row with no `client_approval` ITEM yet (the record has
  // not reached the client station this visit — still at the supervisor, say) used to be
  // synthesised as `pending` and counted by the button. `pending_count`/`flagged_count`
  // are now both keyed on the item's actual state — `pending`/`reopened` — never on
  // "every row of the day" (`total_row_count`, unchanged, stays every row).
  let pendingCount = 0
  let flaggedAmongPendingCount = 0
  const mappedRows: ClientSheetRow[] = rows.map((row) => {
    const isPendingItem = row.ca_state === 'pending' || row.ca_state === 'reopened'
    const flags = flagsMap[row.attendance_record_id] ?? []
    if (isPendingItem) {
      pendingCount += 1
      if (flags.length > 0) flaggedAmongPendingCount += 1
    }
    return {
      attendance_record_id: row.attendance_record_id,
      person_id: row.person_id,
      person_display_name: row.person_display_name,
      entry_date: row.entry_date,
      payable_seconds: row.payable_seconds,
      device_seconds: row.device_seconds,
      flags,
      // NULL when the record carries no client_approval item yet — regardless of WHY
      // (not yet at the client station, or the chain has no client_rep station at all,
      // PD-472): either way there is no item to show, never a synthesised state.
      client_approval:
        row.ca_state !== null
          ? {
              state: row.ca_state,
              required_approvals: row.ca_required ?? 1,
              received: row.ca_first_action_at ? 1 : 0,
            }
          : null,
      status: row.status,
      current_station_id: row.current_station_id,
    }
  })

  await auditRead(actor, departmentId, 'served', { record_ids: allIds, ...dateOrPeriod })

  return {
    rows: mappedRows,
    total_row_count: mappedRows.length,
    pending_count: pendingCount,
    flagged_count: flaggedAmongPendingCount,
    station_id: clientStation?.id ?? null,
    // Neither `clientSheetDailyQuerySchema` nor `clientSheetMonthlyQuerySchema`
    // carries a `with_receipt` field (packages/contracts/src/workflow/portal.ts,
    // checked) — a sheet view never writes a `station_view_receipt`.
    view_receipt_id: null,
  }
}

/**
 * PD-473: the departments a rep's session may open — the client's departments (through
 * `site.client_id`) narrowed by the session's dated data scopes: a `client` scope
 * admits them all, a `site` scope its site's, a `department` scope that one.
 */
async function scopedDepartments(
  actor: ActorContext,
  query: ClientDepartmentsQuery,
): Promise<ClientDepartmentsResponse> {
  const pool = appPool()
  const clientId = await externalClientOf(actor.actorId, pool)
  const baseQuery = {
    text: `SELECT d.id, d.name_ar, d.site_id, s.name_ar AS site_name_ar,
            (SELECT c.client_approval_enabled FROM approval_chain c
              WHERE c.scope_kind = 'department' AND c.scope_ref = d.id
                AND c.valid_from <= CURRENT_DATE AND (c.valid_to IS NULL OR CURRENT_DATE < c.valid_to)
              LIMIT 1) AS client_approval_enabled
       FROM department d
       JOIN site s ON s.id = d.site_id
      WHERE d.legal_entity_id = $1 AND s.client_id = $2
        AND (d.closed_on IS NULL OR d.closed_on > CURRENT_DATE)
        AND EXISTS (
          SELECT 1 FROM data_scope ds
           WHERE ds.user_account_id = $3 AND ds.withdrawn_at IS NULL
             AND ds.valid_from <= CURRENT_DATE AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
             AND ((ds.scope_kind = 'department' AND ds.scope_ref = d.id)
            OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
               OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)))`,
    values: [actor.legalEntityId, clientId, actor.actorId],
  }
  return pagedList<ClientDepartmentsResponse['rows'][number], Record<string, never>>(pool, {
    select: 'departments.*',
    from: '(' + baseQuery.text + ') AS departments',
    values: baseQuery.values,
    orderBy: ['site_name_ar ASC', 'name_ar ASC', 'id ASC'],
    mapRow: (raw) => ({
      id: String(raw.id),
      name_ar: String(raw.name_ar),
      site_id: String(raw.site_id),
      site_name_ar: String(raw.site_name_ar),
      client_approval_enabled: Boolean(raw.client_approval_enabled),
    }),
    mapTotals: () => ({}),
    page: pageOf(query),
  })
}

export function createPgClientPortalService(): ClientPortalService {
  return {
    async departments(actor: ActorContext, query: ClientDepartmentsQuery): Promise<ClientDepartmentsResponse> {
      return scopedDepartments(actor, query)
    },

    async dailySheet(query: ClientSheetDailyQuery, actor: ActorContext): Promise<ClientSheetResponse> {
      return readSheet(actor, query.department_id, query.date, query.date, query.date, { date: query.date })
    },

    async monthlySheet(query: ClientSheetMonthlyQuery, actor: ActorContext): Promise<ClientSheetResponse> {
      const from = `${query.period}-01`
      const to = monthEnd(query.period)
      return readSheet(actor, query.department_id, from, to, from, { period: query.period })
    },
  }
}
