import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  actResponseSchema,
  actSchema,
  adjustRecordSchema,
  approvalInboxFilterOptionsSchema,
  approvalInboxQuerySchema,
  approvalInboxResponseSchema,
  batchResponseSchema,
  batchSchema,
  dailySheetApprovalResponseSchema,
  dailySheetChangeEventSchema,
  putRecordSegmentsSchema,
  type AttendanceSegment,
  type DailySheetChangeSnapshot,
  type DailySheetWorkerApprovalRow,
  historyQuerySchema,
  historyResponseSchema,
  rejectResponseSchema,
  rejectSchema,
  workflowReasonCodesResponseSchema,
  attendanceCorrectionReasonsResponseSchema,
  type ApprovalActionHistoryRow,
  type ApprovalInboxRow,
  type DailySheetApprovalResponse,
} from '@tajwal/contracts'
import T16ApprovalInbox from '../../src/pages/attendance/T16ApprovalInbox'
import { SCREENS } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

const HERE = dirname(fileURLToPath(import.meta.url))
/** The page's own source, for the guard that it derives no duration of its own. */
const SOURCE = resolve(HERE, '../../src/pages/attendance/T16ApprovalInbox.tsx')
const at = (child: string, index: number | string) => `${child}-${index}`

const T16 = SCREENS.find((entry) => entry.id === 'T-16')!
const IDS = {
  entity: '01ENTITY000000000000P5T16', client: '01CLIENT000000000000P5T16', site: '01SITE0000000000000P5T16',
  department: '01DEPT00000000000000P5T16', preparer: '01STATION0000000000P5T16P', supervisor: '01STATION0000000000P5T16S',
  engineer: '01STATION0000000000P5T16E', clientStation: '01STATION0000000000P5T16C', final: '01STATION0000000000P5T16F',
  preparerRole: '01ROLE00000000000000P5T16P', supervisorRole: '01ROLE00000000000000P5T16S', engineerRole: '01ROLE00000000000000P5T16E',
  clientRole: '01ROLE00000000000000P5T16C', finalRole: '01ROLE00000000000000P5T16F', chain: '01CHAIN000000000000P5T16',
  sheetReturned: '01SHEET00000000000P5T16R', sheetWaiting: '01SHEET00000000000P5T16W', instance: '01INSTANCE000000000P5T16',
  record: '01RECORD00000000000P5T16', person: '01PERSON00000000000P5T16', contract: '01CONTRACT00000000P5T16',
  reason: '01REASON00000000000P5T16', correctionReason: '01CORRECTION0000000P5T16', receipt: '01RECEIPT000000000P5T16',
  actor: '01USER0000000000000P5T16A', delegate: '01USER0000000000000P5T16D', groupPreparer: '01GROUP0000000000P5T16P',
  groupSupervisor: '01GROUP0000000000P5T16S', groupEngineer: '01GROUP0000000000P5T16E', groupClient: '01GROUP0000000000P5T16C',
} as const
const DATE = '2026-09-30'
const WAITING_SINCE = new Date(Date.now() - 35 * 60_000).toISOString()
const ACTOR_NAME = 'فلان العجارمة'
const DELEGATE_NAME = 'م. رامي الحياري'

const stations = [
  { station_id: IDS.preparer, role_id: IDS.preparerRole, role_name_ar: 'المُعِدّ', station_kind: 'preparer' as const, required: true, allows_dual: false, sequence: 1, turnaround_sla_hours: null },
  { station_id: IDS.supervisor, role_id: IDS.supervisorRole, role_name_ar: 'المشرف', station_kind: 'supervisor' as const, required: true, allows_dual: false, sequence: 2, turnaround_sla_hours: 24 },
  { station_id: IDS.engineer, role_id: IDS.engineerRole, role_name_ar: 'مهندس الموقع', station_kind: 'hr' as const, required: true, allows_dual: false, sequence: 3, turnaround_sla_hours: 12 },
  { station_id: IDS.clientStation, role_id: IDS.clientRole, role_name_ar: 'مهندس العميل', station_kind: 'client_rep' as const, required: true, allows_dual: false, sequence: 4, turnaround_sla_hours: 24 },
  { station_id: IDS.final, role_id: IDS.finalRole, role_name_ar: 'الاعتماد النهائي', station_kind: 'custom' as const, required: true, allows_dual: false, sequence: 5, turnaround_sla_hours: 24 },
]
const approvalStations = stations.map((station) => ({
  id: station.station_id,
  legal_entity_id: IDS.entity,
  chain_id: IDS.chain,
  sequence: station.sequence,
  role_id: station.role_id,
  is_external: station.station_kind === 'client_rep',
  allows_dual: station.allows_dual,
  rotating: false,
  turnaround_sla_hours: station.turnaround_sla_hours,
  escalates_to_role_id: null,
  station_kind: station.station_kind,
  required: station.required,
  holds_subject: true,
  gates: station.station_kind === 'client_rep' ? ['invoice' as const] : ['payroll' as const],
}))

function pathStep(stationId: string, ordinal: number, groupId: string, poppedAt: string | null = null) {
  const station = stations.find((candidate) => candidate.station_id === stationId)!
  return {
    ordinal,
    station_id: station.station_id,
    station_kind: station.station_kind,
    role_id: station.role_id,
    group_id: groupId,
    required: station.required,
    entered_at: WAITING_SINCE,
    popped_at: poppedAt,
    carried: false,
    action_ids: stationId === IDS.supervisor ? ['01ACTION00000000000P5T16'] : [],
  }
}

const approvalPath = [
  pathStep(IDS.preparer, 0, IDS.groupPreparer),
  pathStep(IDS.supervisor, 1, IDS.groupSupervisor),
]

const historyAction: ApprovalActionHistoryRow = {
  id: '01ACTION00000000000P5T16',
  legal_entity_id: IDS.entity,
  subject_kind: 'daily_sheet',
  subject_ref: IDS.sheetReturned,
  station_id: IDS.supervisor,
  actor_id: IDS.actor,
  acting_for_user_id: IDS.delegate,
  delegation_id: '01DELEGATION0000000P5T16',
  decision: 'approve',
  reason_code_id: null,
  note: null,
  at: WAITING_SINCE,
  batch_id: null,
  instance_id: IDS.instance,
  group_id: IDS.groupSupervisor,
  carried: false,
  from_station_id: IDS.preparer,
  to_station_id: IDS.supervisor,
  subject_hours_snapshot: 28_800,
  actor_display_name: ACTOR_NAME,
  acting_for_display_name: DELEGATE_NAME,
  reason_ar: null,
}

function inboxRow(id: string, state: ApprovalInboxRow['state'], date = DATE): ApprovalInboxRow {
  const returned = state === 'returned'
  return {
    daily_sheet_id: id,
    instance_id: IDS.instance,
    cycle: returned ? 2 : 1,
    state,
    client_id: IDS.client,
    client_name_ar: 'شركة الاختبار',
    site_id: IDS.site,
    site_name_ar: 'موقع العقبة',
    department_id: IDS.department,
    department_name_ar: 'قسم الحراسة',
    sheet_date: date,
    submitted_by: IDS.actor,
    submitted_by_name_ar: 'مقدّم الكشف',
    current_station_id: IDS.supervisor,
    current_station_kind: 'supervisor',
    current_station_since: WAITING_SINCE,
    action_station_id: IDS.supervisor,
    acting_for_user_id: null,
    acting_for_display_name: null,
    latest_rejection: returned ? { reason_code_id: IDS.reason, note: 'أكمل ساعات العامل', at: WAITING_SINCE, reason_ar: 'ساعات غير مكتملة' } : null,
    worker_count: 1,
    payable_seconds: 28_800,
    flagged_count: returned ? 1 : 0,
    has_changes: returned,
    path: approvalPath,
    workers: [],
  }
}

function changeSnapshot(payableSeconds: number, personName = 'العامل سامر'): DailySheetChangeSnapshot {
  return {
    attendance_record_id: IDS.record, person_id: IDS.person, person_name_ar: personName,
    employment_contract_id: IDS.contract, payable_seconds: payableSeconds, actual_seconds: payableSeconds,
    first_in_at: null, last_out_at: null,
    out_of_roster: false, out_of_roster_accepted_by: null, out_of_roster_accepted_at: null,
    day_kind: null, classification_source: null, roster_seconds: null, ph_allowance_seconds: null,
    standard_day_applied: null, qualifies_as_worked_day: null, basic_seconds: payableSeconds,
    overtime_seconds: 0, rest_day_seconds: 0, holiday_seconds: 0, authorised_overtime_seconds: 0,
    unauthorised_overtime_seconds: 0, midnight_split_applied: null, midnight_split_source: null, source_flag: 'manual',
  }
}

function changeEventRows(count = 1, eventType: 'changed_after_submit' | 'returned_holder_edit' = 'changed_after_submit') {
  return dailySheetChangeEventSchema.parse({
    event_type: eventType, at: WAITING_SINCE, actor_id: IDS.actor, actor_display_name: ACTOR_NAME,
    source: 'user', reason_code_id: IDS.reason, reason_ar: eventType === 'returned_holder_edit' ? 'عُدِّل بعد الإرجاع' : 'تحديث ساعات العامل',
    before_fingerprint: 'قبل', after_fingerprint: 'بعد',
    rows: Array.from({ length: count }, (_, index) => ({
      attendance_record_id: IDS.record, person_name_ar: `العامل ${index + 1}`,
      before: changeSnapshot(28_800, `العامل ${index + 1}`), after: changeSnapshot(25_200, `العامل ${index + 1}`),
    })),
  })
}

const inboxRows = [inboxRow(IDS.sheetReturned, 'returned'), inboxRow(IDS.sheetWaiting, 'at_station', '2026-09-29')]

/** PD-673 R1: the day as SEGMENTS — an Amman instant per end, and WHO vouched for it. */
function segment(pairId: string, inAt: string, outAt: string, origin: AttendanceSegment['origin'], crossesMidnight = false): AttendanceSegment {
  return { pair_id: pairId, in_at: `2026-09-30T${inAt}:00+03:00`, out_at: `2026-09-30T${outAt}:00+03:00`, origin, crosses_midnight: crossesMidnight }
}

/** A SPLIT day: two periods, one off the device and one the supervisor typed. */
const SPLIT_SEGMENTS = [
  segment('01PAIR000000000000P5T16A', '08:00', '12:00', 'device'),
  segment('01PAIR000000000000P5T16B', '14:00', '18:00', 'supervisor_typed'),
]

/** A 24-hour day: the only spelling is equal clocks plus the flag (R1). */
const FULL_DAY_SEGMENTS = [segment('01PAIR000000000000P5T16C', '06:00', '06:00', 'device', true)]

/** The default worker row, with the day's segments swapped in. */
function workerWith(segments: AttendanceSegment[]): DailySheetWorkerApprovalRow {
  const base = detailFor(IDS.sheetReturned).workers[0]!
  return { ...base, segments, version: 3 }
}

function detailFor(sheetId: string, patch: Partial<DailySheetApprovalResponse> = {}): DailySheetApprovalResponse {
  const currentStationId = patch.current_station_id ?? IDS.supervisor
  const detail: DailySheetApprovalResponse = {
    daily_sheet_id: sheetId,
    change_events: [],
    legal_entity_id: IDS.entity,
    client_id: IDS.client,
    client_name_ar: 'شركة الاختبار',
    site_id: IDS.site,
    site_name_ar: 'موقع العقبة',
    department_id: IDS.department,
    department_name_ar: 'قسم الحراسة',
    sheet_date: DATE,
    sheet_status: 'supervisor_signed',
    instance_id: IDS.instance,
    cycle: 2,
    state: 'returned',
    chain_status: 'available',
    chain_id: IDS.chain,
    chain_scope_kind: 'client',
    chain_name_ar: 'سلسلة اعتماد العميل',
    chain_scope_name_ar: 'العميل',
    chain_stations: stations,
    unstaffed_client_station_ids: [],
    current_station_id: currentStationId,
    action_station_id: patch.action_station_id ?? currentStationId,
    current_station_since: WAITING_SINCE,
    can_edit_returned: false,
    submitted_by: IDS.actor,
    submitted_by_name_ar: 'مقدّم الكشف',
    path: approvalPath,
    allowed_next: [approvalStations[2]!],
    route_options: [
      { from_station_id: IDS.supervisor, destinations: [{ station_id: IDS.engineer, eligible_for_carry_through: true }] },
      { from_station_id: IDS.engineer, destinations: [{ station_id: IDS.clientStation, eligible_for_carry_through: true }] },
      { from_station_id: IDS.clientStation, destinations: [{ station_id: IDS.final, eligible_for_carry_through: false }] },
    ],
    dual_progress: null,
    latest_rejection: { reason_code_id: IDS.reason, reason_ar: 'ساعات غير مكتملة', note: 'أكمل ساعات العامل', at: WAITING_SINCE },
    worker_count: 1,
    payable_seconds: 28_800,
    workers: [{
      segments: [segment('01PAIR000000000000P5T16D', '08:00', '16:00', 'supervisor_typed')],
      attendance_record_id: IDS.record,
      person_id: IDS.person,
      person_name_ar: 'العامل سامر',
      employment_contract_id: IDS.contract,
      payable_seconds: 28_800,
      first_in_at: '2026-09-30T08:00:00+03:00',
      last_out_at: '2026-09-30T16:00:00+03:00',
      out_of_roster: false,
      out_of_roster_accepted: false,
      day_kind: null,
      basic_seconds: 28_800,
      overtime_seconds: 0,
      rest_day_seconds: 0,
      holiday_seconds: 0,
      authorised_overtime_seconds: 0,
      unauthorised_overtime_seconds: 0,
      source_flag: 'manual',
      version: 3,
      contract_exempt: false,
    }],
    ...patch,
  }
  return dailySheetApprovalResponseSchema.parse(detail)
}

const me = {
  user: { id: IDS.actor, login: 'approver', display_name: ACTOR_NAME },
  realm: 'staff' as const,
  roles: ['approval_supervisor'],
  permissions: ['workflow.approval.read', 'workflow.approval.act', 'workflow.approval.reject', 'workflow.approval.batch', 'attendance.adjustment.create'],
  scopes: [{ kind: 'legal_entity' as const, ref: IDS.entity }],
  field_visibility: {},
}

type Call = { method: string; path: string; query: Record<string, string>; body?: unknown }

function installMock({
  permissions = me.permissions,
  detailPatch = {},
  totalRowCount = 126,
  adjustmentRefused = false,
  batchRefused = false,
}: {
  permissions?: string[]
  detailPatch?: Partial<DailySheetApprovalResponse>
  totalRowCount?: number
  adjustmentRefused?: boolean
  batchRefused?: boolean
} = {}) {
  const calls: Call[] = []
  const validationFailures: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://t16.test')
    const method = (init.method ?? 'GET').toUpperCase()
    let body: unknown
    if (init.body) {
      try { body = JSON.parse(String(init.body)) } catch { body = init.body }
    }
    const query = Object.fromEntries(url.searchParams.entries())
    const call: Call = { method, path: url.pathname, query, body }
    calls.push(call)

    let valid = true
    if (method === 'GET' && url.pathname === '/api/approvals/inbox') valid = approvalInboxQuerySchema.safeParse(query).success
    if (method === 'GET' && /\/history$/.test(url.pathname)) valid = historyQuerySchema.safeParse(query).success
    if (method === 'POST' && url.pathname.endsWith('/act')) valid = actSchema.safeParse(body).success
    if (method === 'POST' && url.pathname.endsWith('/reject')) valid = rejectSchema.safeParse(body).success
    if (method === 'POST' && url.pathname.endsWith('/batch')) valid = batchSchema.safeParse(body).success
    if (method === 'PUT' && /^\/api\/attendance\/[^/]+$/.test(url.pathname)) valid = adjustRecordSchema.safeParse(body).success
    // PD-673 R1: the segmented write is its own body, and the stub holds the page to the same
    // schema the server runs — a `seconds`/`to_seconds` body is a 422 here, not a pass.
    if (method === 'PUT' && /^\/api\/attendance\/[^/]+\/segments$/.test(url.pathname)) valid = putRecordSegmentsSchema.safeParse(body).success
    if (!valid) {
      validationFailures.push(call)
      return new Response(JSON.stringify({ code: 'ContractValidationFailed', message_ar: 'صيغة الطلب غير صالحة', message_en: 'contract validation failed' }), { status: 422, headers: { 'content-type': 'application/json' } })
    }

    let response: unknown
    let status = 200
    if (method === 'GET' && url.pathname === '/api/auth/me') response = { ...me, permissions }
    else if (method === 'GET' && url.pathname === '/api/approvals/inbox/filter-options') response = approvalInboxFilterOptionsSchema.parse({
      clients: [{ id: IDS.client, name_ar: 'شركة الاختبار' }],
      sites: [{ id: IDS.site, name_ar: 'موقع العقبة', client_id: IDS.client }],
      departments: [{ id: IDS.department, name_ar: 'قسم الحراسة', site_id: IDS.site }],
      stations: [{ id: IDS.supervisor, name_ar: 'المشرف', station_kind: 'supervisor', turnaround_sla_hours: 24 }],
    })
    else if (method === 'GET' && url.pathname === '/api/approvals/inbox') {
      const servedRows = query.changed === 'true' ? inboxRows.filter((row) => row.has_changes) : inboxRows
      response = approvalInboxResponseSchema.parse({
      rows: servedRows,
      total_row_count: query.changed === 'true' ? servedRows.length : totalRowCount,
      flagged_count: 1,
      view_receipt_id: query.with_receipt === 'true' ? IDS.receipt : null,
      batch_expected_count: query.with_receipt === 'true' ? 1 : null,
      totals: {},
    })
    }
    else if (method === 'GET' && /^\/api\/daily-sheets\/[^/]+\/approval$/.test(url.pathname)) response = detailFor(url.pathname.split('/')[3]!, detailPatch)
    else if (method === 'GET' && /^\/api\/approvals\/daily_sheet\/[^/]+\/history$/.test(url.pathname)) response = historyResponseSchema.parse({ rows: [historyAction], total_row_count: 101, totals: {} })
    else if (method === 'GET' && url.pathname === '/api/approvals/workflow-reasons') response = workflowReasonCodesResponseSchema.parse({ rows: [{ id: IDS.reason, name_ar: 'ساعات غير مكتملة', requires_note: true }] })
    else if (method === 'GET' && url.pathname === '/api/attendance/correction-reasons') response = attendanceCorrectionReasonsResponseSchema.parse({ rows: [{ id: IDS.correctionReason, name_ar: 'تصحيح ساعات', requires_note: false }] })
    else if (method === 'POST' && url.pathname.endsWith('/act')) response = actResponseSchema.parse({
      subject: { kind: 'daily_sheet', ref: (body as { subject_ref: string }).subject_ref, status: 'at_station', current_station_id: IDS.clientStation },
      moved_to_station: approvalStations[2],
      dual_progress: null,
    })
    else if (method === 'POST' && url.pathname.endsWith('/reject')) response = rejectResponseSchema.parse({ moved_to_station: approvalStations[0] })
    else if (method === 'POST' && url.pathname.endsWith('/batch')) {
      if (batchRefused) {
        status = 422
        response = { code: 'BatchRouteInvalid', message_ar: 'المسار الذي اخترته غير صالح لكل الكشوف المحددة', message_en: 'the selected route is invalid for every sheet', details: {}, trace_id: '01TRACE0000000000000T16BATCH' }
      } else {
        response = batchResponseSchema.parse({ batch_id: '01BATCH000000000000P5T16', approved_count: (body as { expected_count: number }).expected_count, excluded: [], duration_ms: 18 })
      }
    }
    else if (method === 'PUT' && (/^\/api\/attendance\/[^/]+$/.test(url.pathname) || /^\/api\/attendance\/[^/]+\/segments$/.test(url.pathname)) && adjustmentRefused) {
      status = 403
      response = { code: 'ReturnedSheetEditDenied', message_ar: 'لا يتيح الخادم تعديل هذا الصف الآن.', message_en: 'edit is not allowed now' }
    }
    else if (method === 'PUT' && /^\/api\/attendance\/[^/]+$/.test(url.pathname)) response = { record_id: IDS.record, version: 4, payable_seconds: 28_800 }
    else if (method === 'PUT' && /^\/api\/attendance\/[^/]+\/segments$/.test(url.pathname)) response = { record_id: IDS.record, version: 4, payable_seconds: 28_800 }
    else response = { code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ لهذا الطلب في الاختبار', message_en: 'missing route' }

    return new Response(JSON.stringify(response), { status, headers: { 'content-type': 'application/json' } })
  }))
  return { calls, validationFailures }
}

function mount(entry = T16.path) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={[entry]}><T16ApprovalInbox screen={T16} /></MemoryRouter></QueryClientProvider>)
}

async function openReturnedSheet() {
  await screen.findAllByText('شركة الاختبار')
  const returned = screen.getByTestId(TESTIDS.t16.returnedTable)
  fireEvent.click(within(returned).getAllByTestId(TESTIDS.t16.open)[0]!)
  const dialog = await screen.findByTestId(TESTIDS.t16.sheetDialog)
  await screen.findByText('العامل سامر')
  return dialog
}

async function chooseSearchOption(testId: string, label: string) {
  const input = screen.getByTestId(`${testId}-input`)
  fireEvent.click(input)
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('T-16 attendance approval inbox', () => {
  it('opens the sheet named by an in-app notification link', async () => {
    const mock = installMock()
    mount(`${T16.path}?sheet_id=${IDS.sheetReturned}`)

    await screen.findByTestId(TESTIDS.t16.sheetDialog)
    await screen.findByText('العامل سامر')
    expect(screen.queryByTestId(TESTIDS.t16.unstaffedClientStationWarning)).toBeNull()
    expect(mock.calls.some((call) => call.method === 'GET' && call.path === `/api/daily-sheets/${IDS.sheetReturned}/approval`)).toBe(true)
  })

  it('warns about an unstaffed client station ahead in the forwarding path', async () => {
    const mock = installMock({
      detailPatch: {
        unstaffed_client_station_ids: [IDS.clientStation],
      } as Partial<DailySheetApprovalResponse>,
    })
    mount(`${T16.path}?sheet_id=${IDS.sheetReturned}`)

    const warning = await screen.findByTestId(TESTIDS.t16.unstaffedClientStationWarning)
    expect(warning.textContent).toContain('مهندس العميل')
    expect(mock.validationFailures).toEqual([])
  })

  it('shows returned sheets first, shows server waiting details, and pages by the server total', async () => {
    const mock = installMock()
    mount()

    await screen.findAllByTestId(TESTIDS.t16.row)
    const returned = screen.getByTestId(TESTIDS.t16.returnedTable)
    const waiting = screen.getByTestId(TESTIDS.t16.waitingTable)
    await within(returned).findByText(/ساعات غير مكتملة/)
    expect(within(returned).getAllByText('مقدّم الكشف').length).toBe(2)
    expect(within(waiting).getByText('29/09/2026')).toBeTruthy()
    expect(screen.getAllByTestId(TESTIDS.t16.row).map((row) => row.getAttribute('data-row-key'))).toEqual([IDS.sheetReturned, IDS.sheetWaiting])
    expect(screen.getAllByText(/بانتظار منذ/).length).toBeGreaterThan(0)
    expect(mock.calls.find((call) => call.path === '/api/approvals/inbox')?.query).toMatchObject({ page: '1', limit: '25' })
    expect(mock.validationFailures).toEqual([])

    fireEvent.click(screen.getByTestId(TESTIDS.t16.next))
    await waitFor(() => expect(mock.calls.filter((call) => call.path === '/api/approvals/inbox').some((call) => call.query.page === '2')).toBe(true))
    expect((approvalInboxQuerySchema.parse(mock.calls.find((call) => call.path === '/api/approvals/inbox' && call.query.page === '2')!.query)).page).toBe(2)
  })

  it('filters changed sheets on the server and shows the inbox marker', async () => {
    const mock = installMock()
    mount()
    await screen.findAllByTestId(TESTIDS.t16.row)
    expect(screen.getByText('تغيّر بعد إرساله إليك')).toBeTruthy()
    fireEvent.click(screen.getByTestId(TESTIDS.t16.changedOnly))
    await waitFor(() => expect(mock.calls.some((call) => call.path === '/api/approvals/inbox' && call.query.changed === 'true')).toBe(true))
    expect(approvalInboxQuerySchema.parse(mock.calls.find((call) => call.path === '/api/approvals/inbox' && call.query.changed === 'true')!.query).changed).toBe(true)
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.t16.row).every((row) => row.getAttribute('data-row-key') === IDS.sheetReturned)).toBe(true))
    expect(mock.validationFailures).toEqual([])
  })

  it('shows actor, time, reason and a five-row diff preview with expansion in the sheet view', async () => {
    installMock({ detailPatch: { change_events: [changeEventRows(6)] } })
    mount(`${T16.path}?sheet_id=${IDS.sheetReturned}`)
    const marker = await screen.findByTestId(TESTIDS.t16.changes)
    expect(marker.textContent).toContain('تغيّر بعد إرساله إليك')
    expect(marker.textContent).toContain(ACTOR_NAME)
    expect(marker.textContent).toContain('تحديث ساعات العامل')
    expect(marker.textContent).toContain('العامل 1: ٨٫٠ ← ٧٫٠ ساعة')
    expect(within(marker).getAllByRole('listitem')).toHaveLength(5)
    fireEvent.click(screen.getByTestId(TESTIDS.t16.changesToggle))
    expect(within(marker).getAllByRole('listitem')).toHaveLength(6)
  })

  it('shows the return-to-send hand-off marker and aggregate worker diff at the receiving station', async () => {
    installMock({ detailPatch: { change_events: [changeEventRows(1, 'returned_holder_edit')] } })
    mount(`${T16.path}?sheet_id=${IDS.sheetReturned}`)

    const changes = await screen.findByTestId(TESTIDS.t16.changes)
    expect(changes.textContent).toContain('عُدِّل بعد الإرجاع')
    expect(changes.textContent).toContain('العامل 1: ٨٫٠ ← ٧٫٠ ساعة')
  })

  it('builds the selected carry-through route and shows the return reason, path, workers, and delegated history', async () => {
    const mock = installMock({ detailPatch: { current_station_id: IDS.engineer, action_station_id: IDS.supervisor } })
    mount()
    await openReturnedSheet()

    expect(screen.getByText(/أكمل ساعات العامل/)).toBeTruthy()
    expect(screen.getByTestId(TESTIDS.t16.approvalPath)).toBeTruthy()
    expect(screen.getByText('العامل سامر')).toBeTruthy()
    await screen.findByTestId(TESTIDS.t16.history)
    expect(screen.getAllByText(new RegExp(`نيابةً عن ${DELEGATE_NAME}`)).length).toBeGreaterThan(0)
    expect((screen.getByTestId(TESTIDS.t16.historyNext) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByTestId(TESTIDS.t16.historyNext))
    await waitFor(() => expect(mock.calls.filter((entry) => entry.path.endsWith('/history')).some((entry) => entry.query.page === '2')).toBe(true))

    expect(screen.getByTestId(TESTIDS.t16.approveOpen).textContent).toContain('إعادة الإرسال')
    fireEvent.click(screen.getByTestId(TESTIDS.t16.approveOpen))
    await screen.findByText('اعتمادك يغطي ٢ محطة في هذا المسار')
    expect(screen.getAllByText('أنت مخوّل هنا — يُحتسب اعتمادك لها').length).toBe(2)
    expect((screen.getByRole('combobox', { name: 'الوجهة التالية' }) as HTMLInputElement).getAttribute('data-value')).toBe(IDS.engineer)
    expect((screen.getByTestId(TESTIDS.t16.routeDestinationNext) as HTMLInputElement).getAttribute('data-value')).toBe(IDS.clientStation)
    fireEvent.click(screen.getByTestId(TESTIDS.dialog.confirm))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/act'))).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'POST' && entry.path.endsWith('/act'))!
    expect(call.path).toBe(`/api/approvals/${IDS.supervisor}/act`)
    expect(actSchema.parse(call.body)).toMatchObject({ subject_ref: IDS.sheetReturned, route: [IDS.engineer, IDS.clientStation, IDS.final] })
    expect(mock.validationFailures).toEqual([])
  })

  it('keeps a carried route incomplete until it reaches a non-eligible or final station, and labels the final destination', async () => {
    const mock = installMock({ detailPatch: {
      state: 'at_station',
      route_options: [
        { from_station_id: IDS.supervisor, destinations: [
          { station_id: IDS.engineer, eligible_for_carry_through: true },
          { station_id: IDS.final, eligible_for_carry_through: false },
        ] },
        { from_station_id: IDS.engineer, destinations: [
          { station_id: IDS.clientStation, eligible_for_carry_through: true },
          { station_id: IDS.final, eligible_for_carry_through: false },
        ] },
        { from_station_id: IDS.clientStation, destinations: [{ station_id: IDS.final, eligible_for_carry_through: false }] },
      ],
    } })
    mount()
    await openReturnedSheet()
    fireEvent.click(screen.getByTestId(TESTIDS.t16.approveOpen))

    const confirm = screen.getByTestId(TESTIDS.dialog.confirm) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(screen.getByRole('combobox', { name: 'الوجهة التالية' }))
    fireEvent.click(await screen.findByRole('option', { name: /مهندس الموقع/ }))
    const next = await screen.findByRole('combobox', { name: 'الوجهة التالية بعد الاعتماد' })
    expect(confirm.disabled).toBe(true)
    fireEvent.click(next)
    fireEvent.click(await screen.findByRole('option', { name: 'المحطة النهائية — الاعتماد النهائي' }))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/act'))).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'POST' && entry.path.endsWith('/act'))!
    expect(actSchema.parse(call.body)).toMatchObject({ route: [IDS.engineer, IDS.final] })
    expect(mock.validationFailures).toEqual([])
  })

  it('shows a final approval action with no destination when the caller is at the final station', async () => {
    installMock({ detailPatch: { state: 'at_station', current_station_id: IDS.final, action_station_id: IDS.final } })
    mount()
    await openReturnedSheet()
    fireEvent.click(screen.getByTestId(TESTIDS.t16.approveOpen))

    expect(screen.getByText('المحطة الحالية هي المحطة النهائية')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'الوجهة التالية' })).toBeNull()
    const confirm = screen.getByTestId(TESTIDS.dialog.confirm) as HTMLButtonElement
    expect(confirm.textContent).toContain('اعتماد نهائي')
    expect(confirm.disabled).toBe(false)
  })

  it('requires a workflow reason and any required note before rejecting, and names the return station', async () => {
    const mock = installMock({ detailPatch: { current_station_id: IDS.engineer, action_station_id: IDS.supervisor } })
    mount()
    await openReturnedSheet()

    fireEvent.click(screen.getByTestId(TESTIDS.t16.rejectOpen))
    expect(screen.getByText('سيعود إلى: المُعِدّ')).toBeTruthy()
    const confirm = screen.getByTestId(TESTIDS.dialog.confirm) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByTestId(TESTIDS.t16.rejectReason), { target: { value: IDS.reason } })
    expect(await screen.findByTestId(TESTIDS.t16.rejectNote)).toBeTruthy()
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByTestId(TESTIDS.t16.rejectNote), { target: { value: 'أكمل ساعات العامل' } })
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/reject'))).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'POST' && entry.path.endsWith('/reject'))!
    expect(call.path).toBe(`/api/approvals/daily_sheet/${IDS.sheetReturned}/reject`)
    expect(rejectSchema.parse(call.body)).toEqual({ station_id: IDS.supervisor, reason_code_id: IDS.reason, note: 'أكمل ساعات العامل' })
    expect(mock.validationFailures).toEqual([])
  })

  it('requests a view receipt for the exact batch scope and submits the server count, route, and receipt', async () => {
    const mock = installMock()
    mount()
    await screen.findAllByText('شركة الاختبار')
    await chooseSearchOption(TESTIDS.t16.client, 'شركة الاختبار')
    await chooseSearchOption(TESTIDS.t16.site, 'موقع العقبة')
    await chooseSearchOption(TESTIDS.t16.department, 'قسم الحراسة')
    fireEvent.change(screen.getByTestId(TESTIDS.t16.dateFrom), { target: { value: '2026-09-29' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t16.dateTo), { target: { value: DATE } })
    await chooseSearchOption(TESTIDS.t16.station, 'المشرف')
    fireEvent.click(screen.getByTestId(TESTIDS.t16.batch))

    await screen.findByTestId(TESTIDS.t16.batchDialog)
    await waitFor(() => expect(mock.calls.some((call) => call.path === '/api/approvals/inbox' && call.query.with_receipt === 'true')).toBe(true))
    fireEvent.change(screen.getByTestId(TESTIDS.t16.batchReason), { target: { value: 'اعتماد الكشوف بعد المراجعة' } })
    const confirm = await screen.findByTestId(TESTIDS.dialog.confirm)
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/batch'))).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'POST' && entry.path.endsWith('/batch'))!
    expect(batchSchema.parse(call.body)).toMatchObject({
      scope: { department_id: IDS.department, date_from: '2026-09-29', date_to: DATE },
      expected_count: 1,
      filter: { exclude_flagged: true },
      route: [IDS.engineer, IDS.clientStation, IDS.final],
      view_receipt_id: IDS.receipt,
    })
    const listCall = mock.calls.find((entry) => entry.path === '/api/approvals/inbox' && entry.query.with_receipt === 'true')!
    expect(approvalInboxQuerySchema.parse(listCall.query)).toMatchObject({ client_id: IDS.client, site_id: IDS.site, department_id: IDS.department, station_id: IDS.supervisor, with_receipt: true })
    expect(mock.validationFailures).toEqual([])
  })

  it('shows the server refusal when the common batch route does not cover every selected sheet', async () => {
    const mock = installMock({ batchRefused: true })
    mount()
    await screen.findAllByText('شركة الاختبار')
    await chooseSearchOption(TESTIDS.t16.client, 'شركة الاختبار')
    await chooseSearchOption(TESTIDS.t16.site, 'موقع العقبة')
    await chooseSearchOption(TESTIDS.t16.department, 'قسم الحراسة')
    await chooseSearchOption(TESTIDS.t16.station, 'المشرف')
    fireEvent.change(screen.getByTestId(TESTIDS.t16.dateFrom), { target: { value: '2026-09-29' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t16.dateTo), { target: { value: DATE } })
    fireEvent.click(screen.getByTestId(TESTIDS.t16.batch))
    await screen.findByTestId(TESTIDS.t16.batchDialog)
    await waitFor(() => expect(mock.calls.some((call) => call.path === '/api/approvals/inbox' && call.query.with_receipt === 'true')).toBe(true))
    fireEvent.change(screen.getByTestId(TESTIDS.t16.batchReason), { target: { value: 'اعتماد الكشوف بعد المراجعة' } })
    const confirm = await screen.findByTestId(TESTIDS.dialog.confirm)
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirm)
    await screen.findByText('المسار الذي اخترته غير صالح لكل الكشوف المحددة')
    expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/batch'))).toBe(true)
    expect(mock.validationFailures).toEqual([])
  })

  /**
   * PD-673 R1/R8: the correction this screen offers is a correction of WHAT HAPPENED, so it is a
   * clock pair per period on `PUT /attendance/{id}/segments` — the `to_seconds` + `kind:
   * 'correction'` body this row used to send is retired, and a server refusal must still arrive
   * in the supervisor's own words.
   */
  it('offers the segment correction only on an editable returned internal sheet and shows the server refusal in Arabic', async () => {
    const mock = installMock({ detailPatch: { can_edit_returned: true }, adjustmentRefused: true })
    mount()
    await openReturnedSheet()
    fireEvent.click(screen.getByTestId(TESTIDS.t16.editWorker))
    const dialog = await screen.findByTestId(TESTIDS.t16.editDialog)
    expect(within(dialog).queryByTestId(TESTIDS.t16.editHours)).toBeNull()
    fireEvent.change(within(dialog).getByTestId(TESTIDS.t16.editSegmentIn), { target: { value: '08:00' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.t16.editSegmentOut), { target: { value: '16:00' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.t16.editReason), { target: { value: IDS.correctionReason } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.dialog.confirm))

    // The segment modal carries the refusal in BOTH its draft-error and its mutation-error slots,
    // so the words are looked up as a set rather than as a single node.
    expect((await screen.findAllByText('لا يتيح الخادم تعديل هذا الصف الآن.')).length).toBeGreaterThan(0)
    const call = mock.calls.find((entry) => entry.method === 'PUT' && entry.path === `/api/attendance/${IDS.record}/segments`)!
    expect(putRecordSegmentsSchema.parse(call.body)).toMatchObject({
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: IDS.correctionReason,
      expected_version: 3,
    })
    expect(mock.calls.some((entry) => entry.method === 'PUT' && entry.path === `/api/attendance/${IDS.record}`)).toBe(false)
    expect(mock.validationFailures).toEqual([])
  })

  it('does not treat adjustment permission as edit authority when the sheet read denies it', async () => {
    const mock = installMock({ detailPatch: { can_edit_returned: false } })
    mount()
    await openReturnedSheet()

    expect(me.permissions).toContain('attendance.adjustment.create')
    expect(screen.queryByTestId(TESTIDS.t16.editWorker)).toBeNull()
    expect(mock.calls.some((entry) => entry.path === '/api/attendance/correction-reasons')).toBe(false)
  })

  it('does not offer rejection or fetch rejection reasons at the preparer origin', async () => {
    const mock = installMock({ detailPatch: { current_station_id: IDS.preparer } })
    mount()
    await openReturnedSheet()

    expect(screen.queryByTestId(TESTIDS.t16.rejectOpen)).toBeNull()
    expect(mock.calls.some((call) => call.path === '/api/approvals/workflow-reasons')).toBe(false)
  })

  it('hides operational controls and reason reads from a read-only caller', async () => {
    const mock = installMock({ permissions: ['workflow.approval.read'], totalRowCount: 2 })
    mount()
    await openReturnedSheet()

    expect(screen.queryByTestId(TESTIDS.t16.approveOpen)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t16.rejectOpen)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t16.batch)).toBeNull()
    expect(mock.calls.some((call) => call.path === '/api/approvals/workflow-reasons')).toBe(false)
    expect(mock.calls.some((call) => call.path === '/api/attendance/correction-reasons')).toBe(false)
    expect(mock.validationFailures).toEqual([])
  })

  it('reads the returned day as clock pairs with the origin of each, and never derives hours from seconds', async () => {
    installMock({ detailPatch: { can_edit_returned: true, workers: [workerWith(SPLIT_SEGMENTS)] } })
    mount()
    await openReturnedSheet()

    // A first-in/last-out pair cannot say «he was away for two hours in the middle».
    const cells = screen.getByTestId(at(TESTIDS.t16.workerSegments, IDS.record))
    expect(cells.textContent).toBe('08:00 – 12:00 · من الجهاز   ·   14:00 – 18:00 · يدوي')
    // PD-673 R3: the hours are the server's, and the page holds no seconds-to-hours division
    // at all — the exact walk lives once, in the contracts, and a screen cannot re-derive one.
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/3600/)
    expect(within(screen.getByTestId(TESTIDS.t16.workerRow)).getByText('8.0')).toBeTruthy()
  })

  it('renders UTC-serialized segment instants as Amman clocks', async () => {
    const utcSegments = [
      { ...segment('01PAIR000000000000P5T16Z1', '16:00', '17:00', 'supervisor_typed'),
        in_at: '2026-09-30T16:00:00.000Z', out_at: '2026-09-30T17:00:00.000Z' },
    ] satisfies AttendanceSegment[]
    installMock({ detailPatch: { workers: [workerWith(utcSegments)] } })
    mount()
    await openReturnedSheet()

    expect(screen.getByTestId(at(TESTIDS.t16.workerSegments, IDS.record)).textContent)
      .toContain('19:00 – 20:00 · يدوي')
  })

  it('saves a split day as segments on the record, and never as an hours correction', async () => {
    const mock = installMock({ detailPatch: { can_edit_returned: true, workers: [workerWith(SPLIT_SEGMENTS)] } })
    mount()
    await openReturnedSheet()

    fireEvent.click(screen.getByTestId(TESTIDS.t16.editWorker))
    const dialog = await screen.findByTestId(TESTIDS.t16.editDialog)
    expect(within(dialog).getByTestId(at(TESTIDS.t16.segmentIn, 1)).getAttribute('type')).toBe('time')
    expect((within(dialog).getByTestId(at(TESTIDS.t16.segmentIn, 1)) as HTMLInputElement).value).toBe('08:00')
    expect((within(dialog).getByTestId(at(TESTIDS.t16.segmentOut, 1)) as HTMLInputElement).value).toBe('12:00')
    expect((within(dialog).getByTestId(at(TESTIDS.t16.segmentIn, 2)) as HTMLInputElement).value).toBe('14:00')
    // «إضافة فترة» is the second half of a split shift, and it names its own period.
    fireEvent.click(within(dialog).getByTestId(TESTIDS.t16.segmentAdd))
    expect(within(dialog).getByTestId(at(TESTIDS.t16.segmentIn, 3))).toBeTruthy()
    fireEvent.click(within(dialog).getByTestId(at(TESTIDS.t16.segmentRemove, 3)))

    fireEvent.change(within(dialog).getByTestId(at(TESTIDS.t16.segmentOut, 2)), { target: { value: '19:30' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.t16.editReason), { target: { value: IDS.correctionReason } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.dialog.confirm))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path === `/api/attendance/${IDS.record}/segments`)).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'PUT' && entry.path === `/api/attendance/${IDS.record}/segments`)!
    expect(putRecordSegmentsSchema.parse(call.body)).toEqual({
      segments: [{ in_at: '08:00', out_at: '12:00' }, { in_at: '14:00', out_at: '19:30' }],
      reason_code_id: IDS.correctionReason,
      note: null,
      expected_version: 3,
    })
    // The hours box is not on this row's dialog, and no `to_seconds` correction is sent.
    expect(within(dialog).queryByTestId(TESTIDS.t16.editHours)).toBeNull()
    expect(mock.calls.some((entry) => entry.method === 'PUT' && entry.path === `/api/attendance/${IDS.record}`)).toBe(false)
    expect(mock.validationFailures).toEqual([])
  })

  it('pre-checks «ينتهي في اليوم التالي» on a 24-hour day and sends the equal clocks with it', async () => {
    const mock = installMock({ detailPatch: { can_edit_returned: true, workers: [workerWith(FULL_DAY_SEGMENTS.map((segment) => ({ ...segment, origin: 'supervisor_typed' })))] } })
    mount()
    await openReturnedSheet()

    fireEvent.click(screen.getByTestId(TESTIDS.t16.editWorker))
    const dialog = await screen.findByTestId(TESTIDS.t16.editDialog)
    // ONE period, so the shared pair ids are the ones this screen owns.
    expect((within(dialog).getByTestId(TESTIDS.t16.editSegmentIn) as HTMLInputElement).value).toBe('06:00')
    expect((within(dialog).getByTestId(TESTIDS.t16.editSegmentOut) as HTMLInputElement).value).toBe('06:00')
    const nextDay = within(dialog).getByTestId(at(TESTIDS.t16.segmentEndsNextDay, 1)) as HTMLInputElement
    expect(nextDay.checked).toBe(true)

    fireEvent.change(within(dialog).getByTestId(TESTIDS.t16.editReason), { target: { value: IDS.correctionReason } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.dialog.confirm))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path === `/api/attendance/${IDS.record}/segments`)).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'PUT' && entry.path === `/api/attendance/${IDS.record}/segments`)!
    // R1: equal clocks are a 24-hour day ONLY with the flag; without it the same pair is a
    // zero-length claim and the server refuses it.
    expect(putRecordSegmentsSchema.parse(call.body).segments).toEqual([{ in_at: '06:00', out_at: '06:00', ends_next_day: true }])
    expect(mock.validationFailures).toEqual([])
  })

  it('saves an unchanged existing UTC segment with the same Amman clocks', async () => {
    const utcSegments = [
      { ...segment('01PAIR000000000000P5T16Z2', '16:00', '17:00', 'supervisor_typed'),
        in_at: '2026-09-30T16:00:00.000Z', out_at: '2026-09-30T17:00:00.000Z' },
    ] satisfies AttendanceSegment[]
    const mock = installMock({ detailPatch: { can_edit_returned: true, workers: [workerWith(utcSegments)] } })
    mount()
    await openReturnedSheet()
    fireEvent.click(screen.getByTestId(TESTIDS.t16.editWorker))
    const dialog = await screen.findByTestId(TESTIDS.t16.editDialog)
    expect((within(dialog).getByTestId(TESTIDS.t16.editSegmentIn) as HTMLInputElement).value).toBe('19:00')
    expect((within(dialog).getByTestId(TESTIDS.t16.editSegmentOut) as HTMLInputElement).value).toBe('20:00')
    fireEvent.change(within(dialog).getByTestId(TESTIDS.t16.editReason), { target: { value: IDS.correctionReason } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.dialog.confirm))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path === `/api/attendance/${IDS.record}/segments`)).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'PUT' && entry.path === `/api/attendance/${IDS.record}/segments`)!
    expect(putRecordSegmentsSchema.parse(call.body).segments).toEqual([{ in_at: '19:00', out_at: '20:00' }])
  })

  /**
   * PD-673 R9: an exempt day carries no attendance segments, and the review sheet names that
   * state explicitly for the approver.
   */
  it('prints «معفى من البصمة» for an exempt contract-day', async () => {
    const base = detailFor(IDS.sheetReturned).workers[0]!
    const mock = installMock({
      detailPatch: { workers: [{ ...base, segments: [], contract_exempt: true, version: 3 }] },
    })
    mount()
    await openReturnedSheet()

    const cell = screen.getByTestId(at(TESTIDS.t16.workerSegments, IDS.record))
    expect(cell.textContent).toBe('معفى من البصمة')
    // The word is the shared constant, so no screen can spell its own second version of it.
    expect(readFileSync(SOURCE, 'utf8')).toContain('EXEMPT_AR')
    // The hours are still the server's and still visible: an exemption changes what the clock
    // means for this worker, not the number the approver signs.
    expect(within(screen.getByTestId(TESTIDS.t16.workerRow)).getByText('8.0')).toBeTruthy()
    // And the raw verdict never reaches the screen.
    expect(screen.queryByText('true')).toBeNull()
    expect(mock.validationFailures).toEqual([])
  })

  it('does not offer an edit button for a segmentless non-exempt row', async () => {
    const base = detailFor(IDS.sheetReturned).workers[0]!
    const mock = installMock({
      detailPatch: { can_edit_returned: true, workers: [{ ...base, segments: [], contract_exempt: false }] },
    })
    mount()
    await openReturnedSheet()

    expect(screen.getByTestId(at(TESTIDS.t16.workerSegments, IDS.record)).textContent).toBe('—')
    expect(screen.queryByTestId(TESTIDS.t16.editWorker)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t16.editDialog)).toBeNull()
    expect(mock.validationFailures).toEqual([])
  })
})

describe('G-16 device-only returned attendance', () => {
  it.each([
    { origin: 'device', canManagePunches: true },
    { origin: 'device', canManagePunches: false },
    { origin: 'device_repaired', canManagePunches: true },
    { origin: 'device_repaired', canManagePunches: false },
  ] as const)('explains $origin attendance; punch permission=$canManagePunches', async ({ origin, canManagePunches }) => {
    const permissions = [...me.permissions, ...(canManagePunches ? ['attendance.punch.manage'] : [])]
    const mock = installMock({ permissions, detailPatch: { can_edit_returned: true, workers: [workerWith(FULL_DAY_SEGMENTS.map((segment) => ({ ...segment, origin })))] } })
    mount()
    await openReturnedSheet()

    expect(screen.queryByTestId(TESTIDS.t16.editWorker)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t16.editDialog)).toBeNull()
    const guidance = screen.getByTestId(TESTIDS.t16.deviceGuidance)
    expect(guidance.textContent).toContain('فاحص البصمات')
    expect(guidance.textContent).not.toMatch(/T-6|T-16|DeviceSegmentExists/)
    const link = within(guidance).queryByRole('link')
    if (canManagePunches) {
      expect(link?.getAttribute('href')).toBe(`/attendance/punch-inspector?person_id=${IDS.person}&date=${DATE}`)
    } else {
      expect(link).toBeNull()
      expect(guidance.textContent).toContain('مشرف الموقع')
    }
    expect(mock.calls.some((call) => call.method === 'PUT')).toBe(false)
  })
})
