import type {
  ActResponse,
  ApprovalActionHistoryRow,
  ApprovalStationRow,
  AttendanceSegment,
  ClientDepartmentRow,
  ClientDepartmentsResponse,
  ClientPortalSheet,
  ClientSheetResponse,
  ClientSheetRow,
  DailySheetChangeSnapshot,
  HistoryResponse,
  RejectResponse,
  SegmentOrigin,
} from '@tajwal/contracts'
import {
  actSchema,
  batchSchema,
  clientDepartmentsResponseSchema,
  clientSheetResponseSchema,
  clientDepartmentsQuerySchema,
  clientSheetDailyQuerySchema,
  clientSheetMonthlyQuerySchema,
  historyQuerySchema,
  historyResponseSchema,
  rejectSchema,
  dailySheetChangeEventSchema,
} from '@tajwal/contracts'
import { vi } from 'vitest'

export const PORTAL_IDS = {
  client: '01CLIENT000000000000P5A1',
  site: '01SITE000000000000000P5A1',
  department: '01DEPT000000000000000P5A1',
  preparer: '01STATION000000000000P5A1',
  clientStation: '01STATION000000000000P5A2',
  finalStation: '01STATION000000000000P5A3',
  preparerRole: '01ROLE00000000000000P5A1',
  clientRole: '01ROLE00000000000000P5A2',
  finalRole: '01ROLE00000000000000P5A3',
  chain: '01CHAIN0000000000000P5A1',
  sheet: '01SHEET0000000000000P5A1',
  flaggedSheet: '01SHEET0000000000000P5A2',
  internalSheet: '01SHEET0000000000000P5A3',
  unsignedSheet: '01SHEET0000000000000P5A4',
  worker: '01RECORD000000000000P5A1',
  flaggedWorker: '01RECORD000000000000P5A2',
  internalWorker: '01RECORD000000000000P5A3',
  unsignedWorker: '01RECORD000000000000P5A4',
  person: '01PERSON000000000000P5A1',
  flaggedPerson: '01PERSON000000000000P5A2',
  reason: '01REASON000000000000P5A1',
  receipt: '01RECEIPT00000000000P5A1',
  action: '01ACTION000000000000P5A1',
  batch: '01BATCH0000000000000P5A1',
} as const

const DATE = '2026-09-30'
const INSTANT = '2026-09-30T08:00:00.000Z'

export const meExternal = {
  user: { id: '01USER00000000000000P5A1', login: 'client', display_name: 'ممثل العميل' },
  realm: 'external' as const,
  roles: ['external_client_rep'],
  permissions: ['portals.client.view', 'portals.client.act', 'portals.client.batch'],
  scopes: [{ kind: 'client' as const, ref: PORTAL_IDS.client }],
  field_visibility: {},
}

export const clientDepartments: ClientDepartmentsResponse = {
  rows: [{
    id: PORTAL_IDS.department,
    name_ar: 'قسم الاختبار',
    site_id: PORTAL_IDS.site,
    site_name_ar: 'موقع الاختبار',
    client_approval_enabled: true,
  } satisfies ClientDepartmentRow],
  total_row_count: 1,
  totals: {},
}

function approvalStation(id: string, roleId: string, sequence: number, kind: ApprovalStationRow['station_kind'], external: boolean): ApprovalStationRow {
  return {
    id,
    legal_entity_id: '01ENTITY000000000000P5A1',
    chain_id: PORTAL_IDS.chain,
    sequence,
    role_id: roleId,
    is_external: external,
    allows_dual: false,
    rotating: false,
    turnaround_sla_hours: 24,
    escalates_to_role_id: null,
    station_kind: kind,
    required: true,
    holds_subject: true,
    gates: [],
  }
}

const stations = [
  { station_id: PORTAL_IDS.preparer, role_id: PORTAL_IDS.preparerRole, role_name_ar: 'المُعِدّ', station_kind: 'preparer' as const, required: true, allows_dual: false, sequence: 1, turnaround_sla_hours: null },
  { station_id: PORTAL_IDS.clientStation, role_id: PORTAL_IDS.clientRole, role_name_ar: 'ممثل العميل', station_kind: 'client_rep' as const, required: true, allows_dual: false, sequence: 2, turnaround_sla_hours: 24 },
  { station_id: PORTAL_IDS.finalStation, role_id: PORTAL_IDS.finalRole, role_name_ar: 'الاعتماد النهائي', station_kind: 'custom' as const, required: true, allows_dual: false, sequence: 3, turnaround_sla_hours: 24 },
]

function portalSheet(id: string, atClientStation: boolean, state: ClientPortalSheet['state'] = 'at_station'): ClientPortalSheet {
  const isClientSheet = atClientStation
  const unsigned = state === 'unsigned' || state === 'no_chain'
  const path: ClientPortalSheet['path'] = unsigned ? [] : [
    { ordinal: 0, station_id: PORTAL_IDS.preparer, station_kind: 'preparer', role_id: PORTAL_IDS.preparerRole, group_id: '01GROUP000000000000P5A1', required: true, entered_at: INSTANT, popped_at: null, carried: false, action_ids: [] },
    ...(isClientSheet ? [{ ordinal: 1, station_id: PORTAL_IDS.clientStation, station_kind: 'client_rep' as const, role_id: PORTAL_IDS.clientRole, group_id: '01GROUP000000000000P5A2', required: true, entered_at: INSTANT, popped_at: null, carried: false, action_ids: [PORTAL_IDS.action] }] : []),
  ]
  return {
    daily_sheet_id: id,
    sheet_date: DATE,
    instance_id: unsigned ? null : '01INSTANCE000000000000P5A1',
    cycle: unsigned ? null : 1,
    state,
    current_station_id: unsigned ? null : isClientSheet ? PORTAL_IDS.clientStation : PORTAL_IDS.preparer,
    action_station_id: isClientSheet ? PORTAL_IDS.clientStation : null,
    current_station_since: unsigned ? null : INSTANT,
    client_station_id: PORTAL_IDS.clientStation,
    at_client_station: isClientSheet,
    worker_count: 1,
    payable_seconds: 28800,
    chain_stations: stations,
    path,
    change_events: atClientStation && id === PORTAL_IDS.sheet ? [dailySheetChangeEventSchema.parse({
      event_type: 'changed_after_submit',
      at: INSTANT,
      actor_id: '01USER00000000000000P5A2',
      actor_display_name: 'م. زياد حدادين',
      source: 'user',
      reason_code_id: PORTAL_IDS.reason,
      reason_ar: 'تحديث ساعات العامل',
      before_fingerprint: 'قبل',
      after_fingerprint: 'بعد',
      rows: [{
        attendance_record_id: PORTAL_IDS.worker,
        person_name_ar: 'عامل اختبار',
        before: changeSnapshot(28_800),
        after: changeSnapshot(25_200),
      }],
    })] : [],
    allowed_next: isClientSheet ? [approvalStation(PORTAL_IDS.finalStation, PORTAL_IDS.finalRole, 3, 'custom', false)] : [],
    route_options: isClientSheet ? [{ from_station_id: PORTAL_IDS.clientStation, destinations: [{ station_id: PORTAL_IDS.finalStation, eligible_for_carry_through: false }] }] : [],
    dual_progress: id === PORTAL_IDS.sheet ? { required: 2, received: 1 } : null,
    latest_rejection: null,
  }
}

function changeSnapshot(payableSeconds: number): DailySheetChangeSnapshot {
  return {
    attendance_record_id: PORTAL_IDS.worker,
    person_id: PORTAL_IDS.person,
    person_name_ar: 'عامل اختبار',
    employment_contract_id: '01CONTRACT000000000000P5A1',
    payable_seconds: payableSeconds,
    actual_seconds: payableSeconds,
    first_in_at: null,
    last_out_at: null,
    out_of_roster: false,
    out_of_roster_accepted_by: null,
    out_of_roster_accepted_at: null,
    day_kind: 'دوام',
    classification_source: null,
    roster_seconds: null,
    ph_allowance_seconds: null,
    standard_day_applied: null,
    qualifies_as_worked_day: null,
    basic_seconds: payableSeconds,
    overtime_seconds: 0,
    rest_day_seconds: 0,
    holiday_seconds: 0,
    authorised_overtime_seconds: 0,
    unauthorised_overtime_seconds: 0,
    midnight_split_applied: false,
    midnight_split_source: null,
    source_flag: 'manual',
  }
}

/**
 * PD-673 R1/D2 — the segments a worker row's hours were produced from, each with its
 * ORIGIN. The fixtures cover the two things the portals have to get right: a device
 * segment and one whose origin is an accepted roster suggestion, which must stay
 * visibly «accepted by a supervisor» all the way to the browser (D2) rather than
 * arriving as an anonymous total.
 */
function segment(pairId: string, origin: SegmentOrigin, inAt: string, outAt: string): AttendanceSegment {
  return { pair_id: pairId, in_at: inAt, out_at: outAt, origin, crosses_midnight: false }
}

const DEVICE_SEGMENT = segment('01PAIR00000000000000P5B1', 'device', '2026-09-30T05:00:00.000Z', '2026-09-30T13:00:00.000Z')
const ACCEPTED_SUGGESTION_SEGMENT = segment('01PAIR00000000000000P5B2', 'roster_suggestion_accepted', '2026-09-30T06:00:00.000Z', '2026-09-30T14:00:00.000Z')

function worker(id: string, recordId: string, personId: string, flagged = false): ClientSheetRow {
  return {
    daily_sheet_id: id,
    attendance_record_id: recordId,
    person_id: personId,
    person_display_name: flagged ? 'عامل مؤشّر' : 'عامل اختبار',
    entry_date: DATE,
    payable_seconds: 28800,
    device_seconds: 28800,
    // The flagged worker's day is the one whose hours a supervisor did NOT take from the
    // device, so it is the row that has to keep saying so.
    segments: flagged
      ? [DEVICE_SEGMENT, ACCEPTED_SUGGESTION_SEGMENT]
      : [DEVICE_SEGMENT, segment('01PAIR00000000000000P5B3', 'device', '2026-09-30T13:30:00.000Z', '2026-09-30T15:30:00.000Z')],
    flags: flagged ? [{ flag: 'unauthorised_overtime', reason_ar: 'عمل إضافي غير مصرَّح' }] : [],
  }
}

export function clientSheetResponse(withReceipt = false): ClientSheetResponse {
  const batchOption = {
    station_id: PORTAL_IDS.clientStation,
    pending_count: 2,
    flagged_count: 1,
    expected_count: 1,
    view_receipt_id: withReceipt ? PORTAL_IDS.receipt : null,
  }
  return {
    sheets: [
      portalSheet(PORTAL_IDS.sheet, true),
      portalSheet(PORTAL_IDS.flaggedSheet, true),
      portalSheet(PORTAL_IDS.internalSheet, false),
      portalSheet(PORTAL_IDS.unsignedSheet, false, 'unsigned'),
    ],
    rows: [
      worker(PORTAL_IDS.sheet, PORTAL_IDS.worker, PORTAL_IDS.person),
      worker(PORTAL_IDS.flaggedSheet, PORTAL_IDS.flaggedWorker, PORTAL_IDS.flaggedPerson, true),
      worker(PORTAL_IDS.internalSheet, PORTAL_IDS.internalWorker, PORTAL_IDS.person),
      worker(PORTAL_IDS.unsignedSheet, PORTAL_IDS.unsignedWorker, PORTAL_IDS.person),
    ],
    total_row_count: 4,
    pending_count: 2,
    flagged_count: 1,
    batch_options: [batchOption],
    station_id: PORTAL_IDS.clientStation,
    view_receipt_id: withReceipt ? PORTAL_IDS.receipt : null,
  }
}

export const workflowReasons = {
  rows: [{ id: PORTAL_IDS.reason, name_ar: 'سبب الإرجاع', requires_note: true }],
}

export const actResponse: ActResponse = {
  subject: { kind: 'daily_sheet', ref: PORTAL_IDS.sheet, status: 'at_station', current_station_id: PORTAL_IDS.finalStation },
  moved_to_station: approvalStation(PORTAL_IDS.finalStation, PORTAL_IDS.finalRole, 3, 'custom', false),
  dual_progress: null,
}

export const rejectResponse: RejectResponse = { moved_to_station: approvalStation(PORTAL_IDS.preparer, PORTAL_IDS.preparerRole, 1, 'preparer', false) }

const historyRow: ApprovalActionHistoryRow = {
  id: PORTAL_IDS.action,
  legal_entity_id: '01ENTITY000000000000P5A1',
  subject_kind: 'daily_sheet',
  subject_ref: PORTAL_IDS.sheet,
  station_id: PORTAL_IDS.clientStation,
  actor_id: '01USER00000000000000P5A2',
  acting_for_user_id: '01USER00000000000000P5A1',
  delegation_id: '01DELEGATION000000000P5A1',
  decision: 'reject',
  reason_code_id: PORTAL_IDS.reason,
  note: null,
  at: INSTANT,
  batch_id: null,
  instance_id: '01INSTANCE000000000000P5A1',
  group_id: '01GROUP000000000000P5A2',
  carried: false,
  from_station_id: PORTAL_IDS.clientStation,
  to_station_id: PORTAL_IDS.preparer,
  subject_hours_snapshot: 28800,
  actor_display_name: 'ريم الشوابكة',
  acting_for_display_name: 'م. زياد حدادين',
  reason_ar: 'مراجعة ساعات العمل',
}

export const historyResponse: HistoryResponse = { rows: [historyRow], total_row_count: 1, totals: {} }

export type ApiCall = { method: string; url: string; path: string; body: unknown }

function requestValid(call: ApiCall): boolean {
  const url = new URL(call.url, 'http://portal.test')
  const query = Object.fromEntries(url.searchParams.entries())
  if (call.method === 'GET' && url.pathname === '/api/portal/client/departments') return clientDepartmentsQuerySchema.safeParse(query).success
  if (call.method === 'GET' && url.pathname === '/api/portal/client/sheets/daily') return clientSheetDailyQuerySchema.safeParse(query).success
  if (call.method === 'GET' && url.pathname === '/api/portal/client/sheets/monthly') return clientSheetMonthlyQuerySchema.safeParse(query).success
  if (call.method === 'GET' && url.pathname.endsWith('/history')) return historyQuerySchema.safeParse(query).success
  if (call.method === 'POST' && /\/approvals\/[^/]+\/act$/.test(url.pathname)) return actSchema.safeParse(call.body).success
  if (call.method === 'POST' && /\/approvals\/[^/]+\/batch$/.test(url.pathname)) return batchSchema.safeParse(call.body).success
  if (call.method === 'POST' && /\/approvals\/daily_sheet\/[^/]+\/reject$/.test(url.pathname)) return rejectSchema.safeParse(call.body).success
  return true
}

export function installPortalMock(
  kind: 'daily' | 'monthly',
  permissions = meExternal.permissions,
  options: { batchStatus?: number; outOfScopeDepartmentId?: string; sheetOverrides?: Partial<ClientPortalSheet> } = {},
) {
  const calls: ApiCall[] = []
  const validationFailures: ApiCall[] = []
  const me = { ...meExternal, permissions: [...permissions] }
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const path = new URL(url, 'http://portal.test').pathname + new URL(url, 'http://portal.test').search
    let body: unknown
    if (init.body) {
      try { body = JSON.parse(String(init.body)) } catch { body = init.body }
    }
    const call = { method, url, path, body }
    calls.push(call)
    if (!requestValid(call)) {
      validationFailures.push(call)
      return new Response(JSON.stringify({ code: 'ContractValidationFailed', message_ar: 'صيغة الطلب غير صالحة', message_en: 'contract validation failed' }), { status: 422, headers: { 'content-type': 'application/json' } })
    }
    const route = new URL(url, 'http://portal.test')
    let response: unknown
    let status = 200
    if (method === 'GET' && route.pathname === '/api/auth/me') response = me
    else if (method === 'GET' && route.pathname === '/api/portal/client/departments') response = clientDepartmentsResponseSchema.parse(clientDepartments)
    else if (method === 'GET' && route.pathname === '/api/portal/client/workflow-reasons') response = workflowReasons
    else if (method === 'GET' && route.pathname === `/api/portal/client/sheets/${kind}` && route.searchParams.get('department_id') === options.outOfScopeDepartmentId) {
      status = 403
      response = { code: 'PermissionDenied', message_ar: 'ليست لديك صلاحية لهذا القسم', message_en: 'department is outside scope' }
    }
    else if (method === 'GET' && route.pathname === `/api/portal/client/sheets/${kind}`) {
      const served = clientSheetResponse(route.searchParams.get('with_receipt') === 'true')
      response = clientSheetResponseSchema.parse({ ...served, sheets: served.sheets.map((sheet) => sheet.daily_sheet_id === PORTAL_IDS.internalSheet
        ? { ...sheet, ...options.sheetOverrides } : sheet) })
    }
    else if (method === 'GET' && route.pathname === `/api/approvals/daily_sheet/${PORTAL_IDS.sheet}/history`) response = historyResponseSchema.parse(historyResponse)
    else if (method === 'POST' && route.pathname === `/api/approvals/${PORTAL_IDS.clientStation}/act`) response = actResponse
    else if (method === 'POST' && route.pathname === `/api/approvals/${PORTAL_IDS.clientStation}/reject`) response = rejectResponse
    else if (method === 'POST' && route.pathname === `/api/approvals/${PORTAL_IDS.clientStation}/batch` && options.batchStatus === 409) {
      status = 409
      response = { code: 'CountMismatch', message_ar: 'تغيّر عدد الكشوف منذ تثبيت العرض', message_en: 'the count changed after the receipt' }
    }
    else if (method === 'POST' && route.pathname === `/api/approvals/${PORTAL_IDS.clientStation}/batch`) response = { batch_id: PORTAL_IDS.batch, approved_count: 1, excluded: [], duration_ms: 18 }
    else response = { code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ لهذا الطلب في الاختبار', message_en: 'missing route' }
    return new Response(JSON.stringify(response), { status: status !== 200 ? status : response && typeof response === 'object' && 'code' in response ? 404 : 200, headers: { 'content-type': 'application/json' } })
  }))
  return { calls, validationFailures }
}
