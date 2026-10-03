import {
  type ClientDepartmentsResponse,
  type ClientDepartmentsQuery,
  type ClientSheetDailyQuery,
  type ClientSheetMonthlyQuery,
  type ClientSheetResponse,
  type ClientSheetRow,
  type ClientPortalSheet,
  type ApprovalPathStep,
  type ApprovalPathStation,
  type ApprovalRouteOption,
  type ApprovalStationRow,
  type DailySheetChangeEvent,
  type DailySheetChangeSnapshot,
  dailySheetChangeEventSchema,
  dailySheetChangeSnapshotSchema,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction } from '../../platform/db/tx.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { businessDateStart, today } from '../../platform/time.js'
import { createBatchService, type ActorContext } from '../workflow/index.js'
import { loadEffectiveSegmentsForLegalEntity, segmentKey } from '../../operations/attendance/segments/effective-segments.js'
import type { ClientPortalService } from './index.js'
import { assertDepartmentInClient, externalClientOf, monthEnd } from './portal-scope.js'
import { allowedNext } from '../workflow/state-machine.js'

/**
 * `PgClientPortalService` — C-1/C-2's read surface (spec §2.10, §4; PD-459). Every
 * read is:
 *
 *   - SCOPED by `externalClientOf`/`assertDepartmentInClient` (`portal-scope.ts`) —
 *     the hard `client_id` predicate, never `data_scope` (spec §2.9's last
 *     paragraph, restated for the portal);
 *   - a sheet-instance query for each dated sheet/path plus one worker-row query
 *     and ONE `flagsFor()` call — no per-row read, which is what the 456-row/1.5 s
 *     budget (spec §7) needs;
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
  /** PD-673 R1/D2 — the key effective segments group on. Never leaves the server. */
  employment_contract_id: string
  entry_date: string
  payable_seconds: number
  device_seconds: number
}

async function loadSheetRows(
  legalEntityId: string,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<SheetRowDb[]> {
  const { rows } = await appPool().query<SheetRowDb>(
    `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id, ar.person_id, p.name_ar AS person_display_name,
            ar.employment_contract_id,
            ar.entry_date::text AS entry_date, ar.payable_seconds, ar.device_seconds
       FROM attendance_record ar
       JOIN daily_sheet ds
         ON ds.legal_entity_id = ar.legal_entity_id
        AND ds.department_id = ar.department_id
        AND ds.sheet_date = ar.entry_date
       JOIN person p ON p.id = ar.person_id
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
  site_id: string
  client_id: string
  sheet_date: string
  sheet_status: string
  instance_id: string | null
  chain_id: string | null
  cycle: number | null
  instance_state: 'at_station' | 'returned' | 'completed' | 'superseded' | null
  current_station_id: string | null
  current_station_kind: string | null
  current_station_since: Date | null
  client_station_id: string | null
  worker_count: number
  payable_seconds: number
  path: ApprovalPathStep[] | null
  chain_stations: ApprovalPathStation[] | null
  station_rows: ApprovalStationRow[] | null
  dual_received: number | null
  rejection_reason_code_id: string | null
  rejection_reason_ar: string | null
  rejection_note: string | null
  rejection_at: Date | null
}

type PortalChangeEventDb = {
  instance_id: string
  event_type: DailySheetChangeEvent['event_type']
  at: Date
  actor_id: string | null
  actor_display_name: string
  source: 'user' | 'job'
  reason_code_id: string | null
  reason_ar: string | null
  before_fingerprint: string | null
  after_fingerprint: string | null
  rows: Array<{
    attendance_record_id: string
    person_name_ar?: string
    before: PortalChangeSnapshotDb | null
    after: PortalChangeSnapshotDb | null
  }> | null
}

/** Snapshot query rows carry the sheet grouping key; the event contract does not. */
type PortalChangeSnapshotDb = DailySheetChangeSnapshot & { daily_sheet_id?: string }

/** The contract's own key list, so «project» cannot drift from the schema it projects onto. */
const CHANGE_SNAPSHOT_KEYS = Object.keys(dailySheetChangeSnapshotSchema.shape) as (keyof DailySheetChangeSnapshot)[]

/**
 * PD-673 WS-C: a stored change row is EVIDENCE, and evidence carries more than the contract does.
 *
 * The sheet-fingerprint material gained a field on this branch — `open_segment_conflict_ids`, one row
 * per day listing the unresolved `segment_conflict` items behind that worker — and
 * `sheet-recheck.ts`'s `changedWorkers` stores each side of the diff VERBATIM, because §15's
 * recheck is a real deliverable and the held ids are the reason a recheck fired at all. The writer
 * therefore got a field the read never learned, and this strict `parse` was the one place that
 * noticed: the portal answered 422 `unrecognized_keys: open_segment_conflict_ids` for EVERY changed
 * sheet, on a field no client is ever entitled to see.
 *
 * So this PROJECT rather than parses. The external contract is what the portal serves (PRD §7.3:
 * a `review_queue_item` id is not client material), and unknown stored material is dropped
 * instead of refused — a read that fails closed on a field it does not publish turns an internal
 * fingerprint change into an outage for the client. The internal reader already picks its fields
 * this same way (`approval.service.ts`'s `changeSnapshot`), so both sides of one event now say the
 * same thing, and the next fingerprint field cannot break either of them.
 */
function portalChangeSnapshot(snapshot: PortalChangeSnapshotDb | null): DailySheetChangeSnapshot | null {
  if (!snapshot) return null
  const stored = snapshot as unknown as Record<string, unknown>
  return dailySheetChangeSnapshotSchema.parse(
    Object.fromEntries(CHANGE_SNAPSHOT_KEYS.map((key) => [key, stored[key]])),
  )
}

async function loadPortalChangeEvents(instanceIds: readonly string[]): Promise<Map<string, DailySheetChangeEvent[]>> {
  if (instanceIds.length === 0) return new Map()
  const { rows } = await appPool().query<PortalChangeEventDb>(
    `SELECT event.instance_id, event.event_type, event.created_at AS at, event.actor_id,
            CASE WHEN event.source = 'job' OR event.actor_id IS NULL OR actor.is_system THEN 'النظام'
                 ELSE actor.display_name END AS actor_display_name,
            event.source, event.reason_code_id,
            COALESCE(event.details->>'reason_ar', reason.name_ar) AS reason_ar,
            event.details->>'before_fingerprint' AS before_fingerprint,
            event.details->>'after_fingerprint' AS after_fingerprint,
            event.details->'rows' AS rows
       FROM approval_instance_event event
       JOIN LATERAL (
         SELECT step.entered_by_action_id
           FROM approval_instance_step step
          WHERE step.instance_id = event.instance_id AND step.popped_at IS NULL
          ORDER BY step.ordinal DESC LIMIT 1
       ) active_step ON true
       LEFT JOIN user_account actor ON actor.id = event.actor_id
       LEFT JOIN reason_code reason
         ON reason.id = event.reason_code_id AND reason.legal_entity_id = event.legal_entity_id
      WHERE event.instance_id = ANY($1::text[])
        AND event.event_type IN ('changed_after_submit', 'returned_holder_edit', 'change_reconciled')
        AND event.details->>'baseline_action_id' = active_step.entered_by_action_id
      ORDER BY event.created_at, event.id`,
    [instanceIds],
  )
  const grouped = new Map<string, DailySheetChangeEvent[]>()
  for (const row of rows) {
    const event = dailySheetChangeEventSchema.parse({
      event_type: row.event_type,
      at: row.at.toISOString(),
      actor_id: row.actor_id,
      actor_display_name: row.actor_display_name,
      source: row.source,
      reason_code_id: row.reason_code_id,
      reason_ar: row.reason_ar,
      before_fingerprint: row.before_fingerprint,
      after_fingerprint: row.after_fingerprint,
      rows: (row.rows ?? []).map((change) => ({
        attendance_record_id: change.attendance_record_id,
        person_name_ar: change.person_name_ar ?? change.after?.person_name_ar ?? change.before?.person_name_ar ?? 'عامل',
        before: portalChangeSnapshot(change.before),
        after: portalChangeSnapshot(change.after),
      })),
    })
    const events = grouped.get(row.instance_id) ?? []
    events.push(event)
    grouped.set(row.instance_id, events)
  }
  return grouped
}

async function loadPortalSheets(
  actor: ActorContext,
  clientId: string,
  departmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<ClientPortalSheet[]> {
  const { rows } = await appPool().query<PortalSheetDb>(
    `SELECT ds.id AS daily_sheet_id, ds.site_id, s.client_id,
            ds.sheet_date::text AS sheet_date, ds.status AS sheet_status,
            ai.id AS instance_id, ai.chain_id, ai.cycle, ai.state AS instance_state,
            ai.current_station_id, current_station.station_kind AS current_station_kind,
            ai.current_station_since,
            CASE WHEN current_station.station_kind = 'client_rep' THEN current_station.id ELSE NULL END AS client_station_id,
            worker_totals.worker_count, worker_totals.payable_seconds,
            COALESCE(path.steps, '[]'::jsonb) AS path,
            COALESCE(configured.path_stations, '[]'::jsonb) AS chain_stations,
            COALESCE(configured.full_stations, '[]'::jsonb) AS station_rows,
            dual.received AS dual_received,
            rejection.reason_code_id AS rejection_reason_code_id,
            reason.name_ar AS rejection_reason_ar,
            rejection.note AS rejection_note, rejection.at AS rejection_at
       FROM daily_sheet ds
       JOIN site s ON s.id = ds.site_id
       LEFT JOIN LATERAL (
         SELECT instance.*
           FROM approval_instance instance
          WHERE instance.daily_sheet_id = ds.id AND instance.state <> 'superseded'
          ORDER BY instance.cycle DESC LIMIT 1
       ) ai ON true
       LEFT JOIN approval_station current_station ON current_station.id = ai.current_station_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object(
                    'station_id', station.id, 'role_id', station.role_id,
                    'role_name_ar', role.name_ar, 'station_kind', station.station_kind,
                    'required', station.required, 'allows_dual', station.allows_dual,
                    'sequence', station.sequence,
                    'turnaround_sla_hours', station.turnaround_sla_hours
                  ) ORDER BY station.sequence) AS path_stations,
                jsonb_agg(jsonb_build_object(
                    'id', station.id, 'legal_entity_id', station.legal_entity_id,
                    'chain_id', station.chain_id, 'sequence', station.sequence,
                    'role_id', station.role_id, 'is_external', station.is_external,
                    'allows_dual', station.allows_dual, 'rotating', station.rotating,
                    'turnaround_sla_hours', station.turnaround_sla_hours,
                    'escalates_to_role_id', station.escalates_to_role_id,
                    'station_kind', station.station_kind, 'required', station.required,
                    'holds_subject', station.holds_subject, 'gates', station.gates
                  ) ORDER BY station.sequence) AS full_stations
           FROM approval_station station JOIN role ON role.id = station.role_id
          WHERE station.chain_id = ai.chain_id
       ) configured ON true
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
                    'action_ids', COALESCE((
                      SELECT jsonb_agg(action.id ORDER BY action.at, action.id)
                        FROM approval_action action
                       WHERE action.instance_id = step.instance_id
                         AND action.station_id = step.station_id AND action.group_id = step.group_id
                    ), '[]'::jsonb),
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
       LEFT JOIN reason_code reason ON reason.id = rejection.reason_code_id
       LEFT JOIN LATERAL (
         SELECT count(DISTINCT coalesce(action.acting_for_user_id, action.actor_id))::int AS received
           FROM approval_instance_step step
           LEFT JOIN approval_action action
             ON action.instance_id = step.instance_id AND action.station_id = step.station_id
            AND action.group_id = step.group_id AND action.decision = 'approve'
          WHERE step.instance_id = ai.id AND step.station_id = ai.current_station_id
            AND step.popped_at IS NULL
       ) dual ON current_station.allows_dual
      WHERE ds.legal_entity_id = $1 AND ds.department_id = $2
        AND ds.sheet_date >= $3::date AND ds.sheet_date <= $4::date
      ORDER BY ds.sheet_date, ds.id`,
    [actor.legalEntityId, departmentId, dateFrom, dateTo],
  )

  const asOf = today()
  const changeEventsByInstance = await loadPortalChangeEvents(rows.flatMap((row) => row.instance_id ? [row.instance_id] : []))
  const { rows: grantRows } = actor.realm === 'external'
    ? await appPool().query<{ role_id: string; scope_kind: string; scope_ref: string }>(
        `SELECT ur.role_id, ds.scope_kind, ds.scope_ref
           FROM user_role ur
           JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
           JOIN user_account ua ON ua.id = ur.user_account_id
             AND ua.status = 'active' AND ua.is_system = false
           JOIN external_user_link link ON link.user_account_id = ua.id
          WHERE ur.user_account_id = $1 AND ua.legal_entity_id = $2
            AND link.client_id = $3 AND link.offboarded_at IS NULL
            AND (link.reverify_due_at IS NULL OR link.reverify_due_at >= $4::timestamptz)
            AND ur.withdrawn_at IS NULL AND ur.valid_from <= $5::date
            AND (ur.valid_to IS NULL OR $5::date < ur.valid_to)
            AND ds.withdrawn_at IS NULL AND ds.valid_from <= $5::date
            AND (ds.valid_to IS NULL OR $5::date < ds.valid_to)`,
        [actor.actorId, actor.legalEntityId, clientId, businessDateStart(asOf), asOf],
      )
    : { rows: [] }
  const eligibleAt = (station: ApprovalStationRow, row: PortalSheetDb) =>
    actor.realm === 'external' && station.station_kind === 'client_rep' && grantRows.some((grant) =>
      grant.role_id === station.role_id && (
        (grant.scope_kind === 'department' && grant.scope_ref === departmentId)
        || (grant.scope_kind === 'site' && grant.scope_ref === row.site_id)
        || (grant.scope_kind === 'client' && grant.scope_ref === row.client_id)
        || (grant.scope_kind === 'legal_entity' && grant.scope_ref === actor.legalEntityId)
      ),
    )

  return rows.map((row) => {
    const state: ClientPortalSheet['state'] = row.instance_id
      ? row.instance_state === 'superseded' ? 'no_chain' : row.instance_state ?? 'no_chain'
      : row.sheet_status === 'open' ? 'unsigned' : 'no_chain'
    const stations = row.station_rows ?? []
    const activeSteps = (row.path ?? []).filter((step) => step.popped_at === null)
    const headGroupId = activeSteps.at(-1)?.group_id
    const actionStep = headGroupId
      ? [...activeSteps].reverse().find((step) => {
          if (step.group_id !== headGroupId) return false
          const candidate = stations.find((station) => station.id === step.station_id)
          return candidate ? eligibleAt(candidate, row) : false
        })
      : undefined
    const actionStationId = actionStep?.station_id ?? null
    const routeOptions: ApprovalRouteOption[] = stations.flatMap((from) => {
      const destinations = allowedNext(stations, from)
      return destinations.length === 0 ? [] : [{
        from_station_id: from.id,
        destinations: destinations.map((destination) => ({
          station_id: destination.id,
          eligible_for_carry_through: eligibleAt(destination, row),
        })),
      }]
    })
    const current = stations.find((station) => station.id === row.current_station_id)
    const atClientStation = (state === 'at_station' || state === 'returned') && actionStationId !== null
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
      action_station_id: actionStationId,
      worker_count: row.worker_count,
      payable_seconds: row.payable_seconds,
      chain_stations: row.chain_stations ?? [],
      path: row.path ?? [],
      change_events: atClientStation && row.instance_id ? changeEventsByInstance.get(row.instance_id) ?? [] : [],
      allowed_next: current ? allowedNext(stations, current) : [],
      route_options: routeOptions,
      dual_progress: current?.allows_dual ? { required: 2, received: row.dual_received ?? 0 } : null,
      latest_rejection: row.rejection_reason_code_id
        ? {
            reason_code_id: row.rejection_reason_code_id,
            reason_ar: row.rejection_reason_ar ?? 'سبب الرفض',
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
  withReceipt = false,
): Promise<ClientSheetResponse> {
  const pool = appPool()
  const clientId = await externalClientOf(actor.actorId, pool)

  await assertDepartmentInClient(departmentId, clientId, pool)

  const deptContext = await loadDepartmentContext(departmentId)
  if (!deptContext) throw new Error(`department ${departmentId} does not exist`)

  // The portal reads the pinned instance on each dated sheet. Monthly ranges can cross
  // a chain-version boundary, so one resolution for the first day would mislabel later
  // sheets.
  const sheets = await loadPortalSheets(actor, clientId, departmentId, dateFrom, dateTo)
  const rows = await loadSheetRows(deptContext.legalEntityId, departmentId, dateFrom, dateTo)
  const allIds = rows.map((r) => r.attendance_record_id)
  const flagsMap = await createBatchService().flagsFor(allIds, actor.actorId, {
    departmentId,
    dateFrom,
    dateTo,
  })

  // PD-673 R1/D2 — the approver signs hours, so the row carries the segments those hours
  // were produced from. THE SAME READER the grid and T-4 use (`loadEffectiveSegmentsForLegalEntity`
  // is `effectiveSegmentPredicateForDay` + `groupSegments`, the one definition of «effective»),
  // keyed `contract|date` and pinned by the legal entity the sheet is already pinned by. There is
  // no second «effective» definition here to drift: an open, superseded or held pair is evidence
  // and is not in the payload, and the visible `origin` of an accepted roster suggestion stays
  // accepted all the way to the browser.
  const segmentsByCell = await loadEffectiveSegmentsForLegalEntity(
    deptContext.legalEntityId,
    [...new Set(rows.map((r) => r.employment_contract_id))],
    dateFrom,
    dateTo,
  )

  // Actionability belongs to the sheet instance's actual head station. Counts and
  // flags below are restricted to sheets currently at a client_rep station.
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
      segments: segmentsByCell.get(segmentKey(row.employment_contract_id, row.entry_date)) ?? [],
      flags,
    }
  })

  const pendingSheets = sheets.filter((sheet) => sheet.at_client_station)
  const stationId = pendingSheets[0]?.client_station_id ?? sheets.find((sheet) => sheet.client_station_id)?.client_station_id ?? null
  const batchCounts = new Map<string, { pending_count: number; flagged_count: number }>()
  for (const sheet of pendingSheets) {
    if (!sheet.current_station_id) continue
    const counts = batchCounts.get(sheet.current_station_id) ?? { pending_count: 0, flagged_count: 0 }
    counts.pending_count += 1
    if (flaggedSheetIds.has(sheet.daily_sheet_id)) counts.flagged_count += 1
    batchCounts.set(sheet.current_station_id, counts)
  }
  const batchOptions = await Promise.all([...batchCounts.entries()].map(async ([currentStationId, counts]) => {
    let viewReceiptId: string | null = null
    if (withReceipt) {
      viewReceiptId = ulid()
      await withTransaction((tx) => tx.query(
        `INSERT INTO station_view_receipt
           (id, legal_entity_id, station_id, actor_id, scope_ref, subject_count, flagged_count)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
        [
          viewReceiptId,
          actor.legalEntityId,
          currentStationId,
          actor.actorId,
          JSON.stringify({ department_id: departmentId, date_from: dateFrom, date_to: dateTo }),
          counts.pending_count,
          counts.flagged_count,
        ],
      ))
    }
    return {
      station_id: currentStationId,
      pending_count: counts.pending_count,
      flagged_count: counts.flagged_count,
      expected_count: counts.pending_count - counts.flagged_count,
      view_receipt_id: viewReceiptId,
    }
  }))

  return {
    sheets,
    rows: mappedRows,
    total_row_count: mappedRows.length,
    pending_count: pendingSheets.length,
    flagged_count: pendingSheets.filter((sheet) => flaggedSheetIds.has(sheet.daily_sheet_id)).length,
    batch_options: batchOptions,
    station_id: stationId,
    view_receipt_id: batchOptions.find((option) => option.view_receipt_id)?.view_receipt_id ?? null,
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
  const asOf = today()
  const baseQuery = {
    text: `SELECT d.id, d.name_ar, d.site_id, s.name_ar AS site_name_ar,
            EXISTS (
              SELECT 1 FROM approval_chain c
              JOIN approval_station station ON station.chain_id = c.id
               WHERE c.scope_kind = 'client' AND c.scope_ref = s.client_id
                 AND c.legal_entity_id = d.legal_entity_id
                 AND c.valid_from <= $4::date AND (c.valid_to IS NULL OR $4::date < c.valid_to)
                 AND station.station_kind = 'client_rep'
            ) AS client_approval_enabled
       FROM department d
       JOIN site s ON s.id = d.site_id
      WHERE d.legal_entity_id = $1 AND s.client_id = $2
        AND (d.closed_on IS NULL OR d.closed_on > $4::date)
        AND EXISTS (
          SELECT 1 FROM data_scope ds
           WHERE ds.user_account_id = $3 AND ds.withdrawn_at IS NULL
             AND ds.valid_from <= $4::date AND (ds.valid_to IS NULL OR $4::date < ds.valid_to)
             AND ((ds.scope_kind = 'department' AND ds.scope_ref = d.id)
            OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
               OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)))`,
    values: [actor.legalEntityId, clientId, actor.actorId, asOf],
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
      return readSheet(actor, query.department_id, query.date, query.date, query.with_receipt)
    },

    async monthlySheet(query: ClientSheetMonthlyQuery, actor: ActorContext): Promise<ClientSheetResponse> {
      const from = `${query.period}-01`
      const to = monthEnd(query.period)
      return readSheet(actor, query.department_id, from, to, query.with_receipt)
    },
  }
}
