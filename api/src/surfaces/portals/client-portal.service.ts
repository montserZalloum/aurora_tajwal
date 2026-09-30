import {
  type ClientDepartmentsResponse,
  type ClientDepartmentsQuery,
  type ClientSheetDailyQuery,
  type ClientSheetMonthlyQuery,
  type ClientSheetResponse,
  type ClientSheetRow,
  type ClientPortalSheet,
  type ApprovalPathStep,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { createBatchService, type ActorContext } from '../workflow/index.js'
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
 *   - PD-620: sheet views, including denied attempts, do not write read audits.
 *
 * `clientSheetRowSchema` is `.strictObject()` and never carries `national_id`/
 * `pay_rate`/`ss_registered_wage`/a bank field (packages/contracts/src/workflow/
 * portal.ts's own header) — the SELECT below simply never reads them, rather than
 * relying on `kernel/iam`'s `project()` to strip them after the fact.
 */

type SheetRowDb = {
  daily_sheet_id: string
  attendance_record_id: string
  person_id: string
  person_display_name: string
  entry_date: string
  payable_seconds: number
  device_seconds: number
  status: string
  current_station_id: string | null
}

async function loadSheetRows(
  legalEntityId: string,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<SheetRowDb[]> {
  const { rows } = await appPool().query<SheetRowDb>(
    `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id, ar.person_id, p.name_ar AS person_display_name,
            ar.entry_date::text AS entry_date, ar.payable_seconds, ar.device_seconds, ar.status,
            ai.current_station_id
       FROM attendance_record ar
       JOIN daily_sheet ds
         ON ds.legal_entity_id = ar.legal_entity_id
        AND ds.department_id = ar.department_id
        AND ds.sheet_date = ar.entry_date
       JOIN person p ON p.id = ar.person_id
       LEFT JOIN LATERAL (
         SELECT instance.current_station_id
           FROM approval_instance instance
          WHERE instance.daily_sheet_id = ds.id AND instance.state <> 'superseded'
          ORDER BY instance.cycle DESC LIMIT 1
       ) ai ON true
      WHERE ar.legal_entity_id = $1
        AND ar.department_id = $2
        AND ar.entry_date >= $3::date
        AND ar.entry_date <= $4::date
      ORDER BY ar.entry_date, ar.id`,
    [legalEntityId, departmentId, dateFrom, dateTo],
  )
  return rows
}

type PortalSheetDb = {
  daily_sheet_id: string
  sheet_date: string
  sheet_status: string
  instance_id: string | null
  cycle: number | null
  instance_state: 'at_station' | 'returned' | 'completed' | 'superseded' | null
  current_station_id: string | null
  current_station_kind: string | null
  current_station_since: Date | null
  client_station_id: string | null
  worker_count: number
  payable_seconds: number
  path: ApprovalPathStep[] | null
  rejection_reason_code_id: string | null
  rejection_note: string | null
  rejection_at: Date | null
}

async function loadPortalSheets(
  legalEntityId: string,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<ClientPortalSheet[]> {
  const { rows } = await appPool().query<PortalSheetDb>(
    `SELECT ds.id AS daily_sheet_id, ds.sheet_date::text AS sheet_date, ds.status AS sheet_status,
            ai.id AS instance_id, ai.cycle, ai.state AS instance_state,
            ai.current_station_id, current_station.station_kind AS current_station_kind,
            ai.current_station_since,
            client_station.id AS client_station_id,
            worker_totals.worker_count, worker_totals.payable_seconds,
            COALESCE(path.steps, '[]'::jsonb) AS path,
            rejection.reason_code_id AS rejection_reason_code_id,
            rejection.note AS rejection_note, rejection.at AS rejection_at
       FROM daily_sheet ds
       LEFT JOIN LATERAL (
         SELECT instance.*
           FROM approval_instance instance
          WHERE instance.daily_sheet_id = ds.id AND instance.state <> 'superseded'
          ORDER BY instance.cycle DESC LIMIT 1
       ) ai ON true
       LEFT JOIN approval_station current_station ON current_station.id = ai.current_station_id
       LEFT JOIN LATERAL (
         SELECT station.id
           FROM approval_station station
          WHERE station.chain_id = ai.chain_id AND station.station_kind = 'client_rep'
          ORDER BY station.sequence LIMIT 1
       ) client_station ON true
       LEFT JOIN LATERAL (
         SELECT count(ar.id)::int AS worker_count,
                COALESCE(sum(ar.payable_seconds), 0)::int AS payable_seconds
           FROM attendance_record ar
          WHERE ar.legal_entity_id = ds.legal_entity_id
            AND ar.department_id = ds.department_id AND ar.entry_date = ds.sheet_date
       ) worker_totals ON true
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(
                  jsonb_build_object(
                    'ordinal', step.ordinal,
                    'station_id', step.station_id,
                    'station_kind', station.station_kind,
                    'role_id', station.role_id,
                    'group_id', step.group_id,
                    'required', station.required,
                    'entered_at', to_char(step.entered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                    'popped_at', CASE WHEN step.popped_at IS NULL THEN NULL ELSE to_char(step.popped_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
                    'carried', EXISTS (
                      SELECT 1 FROM approval_action action
                       WHERE action.instance_id = step.instance_id
                         AND action.station_id = step.station_id
                         AND action.group_id = step.group_id AND action.carried
                    )
                  ) ORDER BY step.ordinal
                ) AS steps
           FROM approval_instance_step step
           JOIN approval_station station ON station.id = step.station_id
          WHERE step.instance_id = ai.id
       ) path ON true
       LEFT JOIN LATERAL (
         SELECT action.reason_code_id, action.note, action.at
           FROM approval_action action
          WHERE action.instance_id = ai.id AND action.decision = 'reject'
          ORDER BY action.at DESC, action.id DESC LIMIT 1
       ) rejection ON true
      WHERE ds.legal_entity_id = $1 AND ds.department_id = $2
        AND ds.sheet_date >= $3::date AND ds.sheet_date <= $4::date
      ORDER BY ds.sheet_date, ds.id`,
    [legalEntityId, departmentId, dateFrom, dateTo],
  )
  return rows.map((row) => {
    const state: ClientPortalSheet['state'] = row.instance_id
      ? row.instance_state === 'superseded' ? 'no_chain' : row.instance_state ?? 'no_chain'
      : row.sheet_status === 'open' ? 'unsigned' : 'no_chain'
    const atClientStation =
      (state === 'at_station' || state === 'returned') && row.current_station_kind === 'client_rep'
    return {
      daily_sheet_id: row.daily_sheet_id,
      sheet_date: row.sheet_date,
      instance_id: row.instance_id,
      cycle: row.cycle,
      state,
      current_station_id: row.current_station_id,
      current_station_since: row.current_station_since?.toISOString() ?? null,
      client_station_id: row.client_station_id,
      at_client_station: atClientStation,
      worker_count: row.worker_count,
      payable_seconds: row.payable_seconds,
      path: row.path ?? [],
      latest_rejection: row.rejection_reason_code_id
        ? {
            reason_code_id: row.rejection_reason_code_id,
            note: row.rejection_note,
            at: row.rejection_at!.toISOString(),
          }
        : null,
    }
  })
}

type DepartmentContext = { legalEntityId: string }

/** `department -> site -> client` — a plain org-table join, owned locally rather
 *  than reaching into `surfaces/workflow/chain.service.ts`'s own (unexported from
 *  its barrel) `loadDepartmentSubjectContext` (CONVENTIONS §1 — no cross-module
 *  reach for an internal helper; `approval.controller.ts`'s own `notFoundOn404`
 *  is the same idiom, copied rather than imported). */
async function loadDepartmentContext(departmentId: string): Promise<DepartmentContext | undefined> {
  const { rows } = await appPool().query<{ legal_entity_id: string }>(
    `SELECT d.legal_entity_id FROM department d WHERE d.id = $1`,
    [departmentId],
  )
  const row = rows[0]
  return row ? { legalEntityId: row.legal_entity_id } : undefined
}

/**
 * The one path both `dailySheet`/`monthlySheet` share. `dateFrom`/`dateTo` is an inclusive
 * `entry_date` range (a single day for the daily sheet).
 */
async function readSheet(
  actor: ActorContext,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<ClientSheetResponse> {
  const pool = appPool()
  const clientId = await externalClientOf(actor.actorId, pool)

  await assertDepartmentInClient(departmentId, clientId, pool)

  const deptContext = await loadDepartmentContext(departmentId)
  if (!deptContext) throw new Error(`department ${departmentId} does not exist`)

  // The portal reads the pinned instance on each dated sheet. Monthly ranges can cross
  // a chain-version boundary, so one resolution for the first day would mislabel later
  // sheets.
  const sheets = await loadPortalSheets(deptContext.legalEntityId, departmentId, dateFrom, dateTo)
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
  const flaggedSheetIds = new Set<string>()
  const mappedRows: ClientSheetRow[] = rows.map((row) => {
    const flags = flagsMap[row.attendance_record_id] ?? []
    if (flags.length > 0) flaggedSheetIds.add(row.daily_sheet_id)
    return {
      daily_sheet_id: row.daily_sheet_id,
      attendance_record_id: row.attendance_record_id,
      person_id: row.person_id,
      person_display_name: row.person_display_name,
      entry_date: row.entry_date,
      payable_seconds: row.payable_seconds,
      device_seconds: row.device_seconds,
      flags,
      // Attendance client_approval rows are retired by the sheet engine.
      client_approval: null,
      status: row.status,
      current_station_id: row.current_station_id,
    }
  })

  const pendingSheets = sheets.filter((sheet) => sheet.at_client_station)
  const stationId = pendingSheets[0]?.client_station_id ?? sheets.find((sheet) => sheet.client_station_id)?.client_station_id ?? null

  return {
    sheets,
    rows: mappedRows,
    total_row_count: mappedRows.length,
    pending_count: pendingSheets.length,
    flagged_count: pendingSheets.filter((sheet) => flaggedSheetIds.has(sheet.daily_sheet_id)).length,
    station_id: stationId,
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
            EXISTS (
              SELECT 1 FROM approval_chain c
              JOIN approval_station station ON station.chain_id = c.id
               WHERE c.scope_kind = 'client' AND c.scope_ref = s.client_id
                 AND c.legal_entity_id = d.legal_entity_id
                 AND c.valid_from <= CURRENT_DATE AND (c.valid_to IS NULL OR CURRENT_DATE < c.valid_to)
                 AND station.station_kind = 'client_rep'
            ) AS client_approval_enabled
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
      return readSheet(actor, query.department_id, query.date, query.date)
    },

    async monthlySheet(query: ClientSheetMonthlyQuery, actor: ActorContext): Promise<ClientSheetResponse> {
      const from = `${query.period}-01`
      const to = monthEnd(query.period)
      return readSheet(actor, query.department_id, from, to)
    },
  }
}
