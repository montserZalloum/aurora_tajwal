import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  approvalChainEditorOptionsSchema,
  approvalChainPreviewSchema,
  approvalChainPreviewResponseSchema,
  approvalChainsResponseSchema,
  approvalStatsResponseSchema,
  chainCoverageQuerySchema,
  chainCoverageResponseSchema,
  chainsQuerySchema,
  createApprovalChainSchema,
  updateApprovalChainSchema,
  updateStationSchema,
  type ApprovalChainWithStations,
  type CreateApprovalChainInput,
  type ApprovalStationRow,
} from '@tajwal/contracts'
import A14ApprovalChains from '../../src/pages/admin/A14ApprovalChains'
import { SCREENS } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { fmtDate } from '../../src/lib/format'

const A14 = SCREENS.find((entry) => entry.id === 'A-14')!
const ENTITY_ID = '01ENTITY000000000000P5A14'
const CLIENT_ID = '01CLIENT000000000000P5A14'
const MISSING_CLIENT_ID = '01CLIENT000000000000P5A15'
const PREPARER_ROLE = '01ROLE0000000000000P5A14'
const SUPERVISOR_ROLE = '01ROLE0000000000000P5A15'
const CLIENT_ROLE = '01ROLE0000000000000P5A16'
const CHAIN_ID_1 = '01CHAIN0000000000000P5A14'
const CHAIN_ID_2 = '01CHAIN0000000000000P5A15'
const NEW_CHAIN_ID = '01CHAIN0000000000000P5A16'
const CLIENT_REP_STATION_ID = '01STATION0000000000P53A14'

const roleRows = [
  { id: PREPARER_ROLE, name_ar: 'المُعِدّ', realm: 'staff' as const },
  { id: SUPERVISOR_ROLE, name_ar: 'المشرف', realm: 'staff' as const },
  { id: CLIENT_ROLE, name_ar: 'ممثل العميل', realm: 'external' as const },
]

function stationRow(id: string, chainId: string, sequence: number, roleId: string, kind: ApprovalStationRow['station_kind'], patch: Partial<ApprovalStationRow> = {}): ApprovalStationRow {
  return {
    id,
    legal_entity_id: ENTITY_ID,
    chain_id: chainId,
    sequence,
    role_id: roleId,
    is_external: kind === 'client_rep',
    allows_dual: false,
    rotating: false,
    turnaround_sla_hours: sequence === 1 ? null : 24,
    escalates_to_role_id: null,
    station_kind: kind,
    required: true,
    holds_subject: true,
    gates: [],
    ...patch,
  }
}

function chain(id: string, validFrom: string, roles: string[], warnings: ApprovalChainWithStations['warnings'] = []): ApprovalChainWithStations {
  const kinds: ApprovalStationRow['station_kind'][] = ['preparer', 'supervisor', 'client_rep']
  return {
    id,
    legal_entity_id: ENTITY_ID,
    scope_kind: 'client',
    scope_ref: CLIENT_ID,
    name_ar: 'سلسلة اعتماد العميل',
    valid_from: validFrom,
    valid_to: null,
    created_by: '01USER00000000000000P5A14',
    created_at: `${validFrom}T08:00:00.000Z`,
    scope_name_ar: 'عميل الاختبار',
    client_id: CLIENT_ID,
    client_name_ar: 'عميل الاختبار',
    site_id: null,
    site_name_ar: null,
    governed_department_count: 1,
    warnings,
    stations: roles.map((roleId, index) => stationRow(
      `01STATION0000000000P5${String(index + 1)}A14`, id, index + 1, roleId, kinds[index]!,
      id === CHAIN_ID_2 && index === 1 ? { allows_dual: true } : id === CHAIN_ID_2 && index === 2 ? { rotating: true } : {},
    )),
  }
}

const CHAIN_VERSIONS = [chain(CHAIN_ID_1, '2025-01-01', [PREPARER_ROLE, SUPERVISOR_ROLE]), chain(CHAIN_ID_2, '2026-01-01', [PREPARER_ROLE, SUPERVISOR_ROLE, CLIENT_ROLE], ['single_person_chain'])]

function withStations(input: CreateApprovalChainInput, id: string): ApprovalChainWithStations {
  return {
    id, legal_entity_id: ENTITY_ID, scope_kind: 'client', scope_ref: input.scope_ref,
    name_ar: input.name_ar, valid_from: input.valid_from, valid_to: null,
    created_by: '01USER00000000000000P5A14', created_at: `${input.valid_from}T08:00:00.000Z`, warnings: [],
    scope_name_ar: 'عميل الاختبار', client_id: CLIENT_ID, client_name_ar: 'عميل الاختبار', site_id: null, site_name_ar: null,
    governed_department_count: 1,
    stations: input.stations.map((station, index) => ({
      ...stationRow(`01STATION0000000000P5${String(index + 1)}A16`, id, station.sequence, station.role_id, station.station_kind),
      required: station.required,
      allows_dual: station.allows_dual,
      rotating: station.rotating,
      turnaround_sla_hours: station.turnaround_sla_hours,
      escalates_to_role_id: station.escalates_to_role_id,
    })),
  }
}

const me = {
  user: { id: '01USER00000000000000P5A14', login: 'admin', display_name: 'مسؤول السلاسل' },
  realm: 'staff' as const,
  roles: ['approval_chain_manager'],
  permissions: ['workflow.approval_chain.read', 'workflow.approval_chain.update', 'workflow.approval.read'],
  scopes: [{ kind: 'legal_entity' as const, ref: ENTITY_ID }],
  field_visibility: {},
}

type Call = { method: string; url: string; path: string; body?: unknown }

function installMock(permissions = me.permissions, fieldErrors = false, unstaffedClientStationIds: string[] = []) {
  const calls: Call[] = []
  const validationFailures: Call[] = []
  let created: ApprovalChainWithStations | null = null
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const parsedUrl = new URL(url, 'http://a14.test')
    const path = parsedUrl.pathname + parsedUrl.search
    let body: unknown
    if (init.body) {
      try { body = JSON.parse(String(init.body)) } catch { body = init.body }
    }
    const call = { method, url, path, body }
    calls.push(call)
    const query = Object.fromEntries(parsedUrl.searchParams.entries())
    let valid = true
    if (method === 'GET' && parsedUrl.pathname === '/api/approval-chains') valid = chainsQuerySchema.safeParse(query).success
    if (method === 'GET' && parsedUrl.pathname === '/api/approval-chains/coverage') valid = chainCoverageQuerySchema.safeParse(query).success
    if (method === 'POST' && parsedUrl.pathname === '/api/approval-chains') valid = createApprovalChainSchema.safeParse(body).success
    if (method === 'POST' && parsedUrl.pathname === '/api/approval-chains/preview') valid = approvalChainPreviewSchema.safeParse(body).success
    if (method === 'PUT' && /^\/api\/approval-chains\/[^/]+$/.test(parsedUrl.pathname)) valid = updateApprovalChainSchema.safeParse(body).success
    if (method === 'PUT' && /^\/api\/approval-chains\/[^/]+\/stations\/[^/]+$/.test(parsedUrl.pathname)) valid = updateStationSchema.safeParse(body).success
    if (!valid) {
      validationFailures.push(call)
      return new Response(JSON.stringify({ code: 'ContractValidationFailed', message_ar: 'صيغة الطلب غير صالحة', message_en: 'contract validation failed' }), { status: 422, headers: { 'content-type': 'application/json' } })
    }

    let response: unknown
    let status = 200
    if (method === 'GET' && parsedUrl.pathname === '/api/auth/me') response = { ...me, permissions }
    else if (method === 'GET' && parsedUrl.pathname === '/api/approval-chains/editor-options') response = approvalChainEditorOptionsSchema.parse({
      clients: [{ id: CLIENT_ID, name_ar: 'عميل لديه إصدارات' }, { id: MISSING_CLIENT_ID, name_ar: 'عميل بلا سلسلة' }], roles: roleRows,
    })
    else if (method === 'GET' && parsedUrl.pathname === '/api/approval-chains/coverage') response = chainCoverageResponseSchema.parse({ rows: [{ department_id: '01DEPT0000000000000P5A15', department_name_ar: 'قسم بلا سلسلة', site_id: '01SITE00000000000000P5A15', site_name_ar: 'موقع', client_id: MISSING_CLIENT_ID, client_name_ar: 'عميل بلا سلسلة', reason: 'missing', chain_id: null, chain_scope_kind: null, valid_to: null }] })
    else if (method === 'GET' && parsedUrl.pathname === '/api/approvals/stats') response = approvalStatsResponseSchema.parse({ stations: [], departments: [] })
    else if (method === 'POST' && parsedUrl.pathname === '/api/approval-chains/preview') response = approvalChainPreviewResponseSchema.parse({ warnings: ['single_person_chain'] })
    else if (method === 'GET' && parsedUrl.pathname === '/api/approval-chains') {
      const result = parsedUrl.searchParams.get('scope_ref') === CLIENT_ID ? [...CHAIN_VERSIONS, ...(created ? [created] : [])] : created ? [created] : []
      const flaggedResult = result.map((row) => ({
        ...row,
        unstaffed_client_station_ids: row.id === CHAIN_ID_2 ? unstaffedClientStationIds : [],
      }))
      response = approvalChainsResponseSchema.parse({ rows: flaggedResult, total_row_count: flaggedResult.length, totals: {} })
    } else if (method === 'POST' && parsedUrl.pathname === '/api/approval-chains' && fieldErrors) {
      status = 422
      response = { code: 'ValidationFailed', message_ar: 'راجع الحقول المطلوبة', message_en: 'invalid fields', details: { fields: [{ path: 'name_ar', message_ar: 'أدخل اسماً عربياً' }] } }
    } else if (method === 'POST' && parsedUrl.pathname === '/api/approval-chains') {
      const input = createApprovalChainSchema.parse(body)
      created = withStations(input, NEW_CHAIN_ID)
      response = created
    } else if (method === 'PUT' && parsedUrl.pathname === `/api/approval-chains/${CHAIN_ID_2}/stations/01STATION0000000000P52A14`) {
      const update = updateStationSchema.parse(body)
      response = stationRow('01STATION0000000000P52A14', CHAIN_ID_2, 2, update.role_id, 'supervisor', update)
    } else if (method === 'PUT' && parsedUrl.pathname === `/api/approval-chains/${CHAIN_ID_2}` && fieldErrors) {
      status = 422
      response = { code: 'ValidationFailed', message_ar: 'راجع الحقول المطلوبة', message_en: 'invalid fields', details: { fields: [{ path: 'stations.1.station_kind', message_ar: 'اختر نوع المحطة' }] } }
    } else if (method === 'PUT' && parsedUrl.pathname === `/api/approval-chains/${CHAIN_ID_2}`) {
      const update = updateApprovalChainSchema.parse(body)
      const source = CHAIN_VERSIONS[1]!
      const input = { scope_kind: 'client' as const, scope_ref: source.scope_ref, name_ar: source.name_ar, valid_from: update.valid_from, stations: update.stations }
      created = withStations(input, NEW_CHAIN_ID)
      response = created
    } else response = { code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ لهذا الطلب في الاختبار', message_en: 'missing route' }

    return new Response(JSON.stringify(response), { status: status !== 200 ? status : response && typeof response === 'object' && 'code' in response ? 404 : 200, headers: { 'content-type': 'application/json' } })
  }))
  return { calls, validationFailures }
}

function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={[A14.path]}><A14ApprovalChains screen={A14} /></MemoryRouter></QueryClientProvider>)
}

async function chooseClient(name: string) {
  const input = screen.getByRole('combobox', { name: 'العميل' })
  fireEvent.click(input)
  fireEvent.change(input, { target: { value: name } })
  fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name }))
}

async function chooseRole(index: number, name: string) {
  const input = screen.getAllByTestId(`${TESTIDS.a14.role}-input`)[index]!
  fireEvent.click(input)
  fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('A-14 client chain editor', () => {
  it('shows missing-chain clients and opens a valid new chain from that row', async () => {
    const mock = installMock()
    mount()

    await screen.findByText('عميل بلا سلسلة')
    expect(mock.calls.some((call) => call.method === 'GET' && call.path.startsWith('/api/approval-chains?'))).toBe(false)
    fireEvent.click(screen.getByTestId(TESTIDS.a14.createForClient))
    expect(screen.getByTestId(TESTIDS.a14.dialog)).toBeTruthy()
    expect((screen.getByTestId(TESTIDS.a14.save) as HTMLButtonElement).disabled).toBe(true)
    await chooseRole(0, 'المُعِدّ')
    await chooseRole(1, 'المشرف')
    fireEvent.click(screen.getByTestId(TESTIDS.a14.save))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains')).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'POST' && entry.path === '/api/approval-chains')!
    const body = createApprovalChainSchema.parse(call.body)
    expect(body).toMatchObject({ scope_kind: 'client', scope_ref: MISSING_CLIENT_ID, stations: [{ sequence: 1, role_id: PREPARER_ROLE, station_kind: 'preparer', required: true }, { sequence: 2, role_id: SUPERVISOR_ROLE, station_kind: 'custom', required: true }] })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('lists a client’s versions and shows the served route preview and single-person warning', async () => {
    const mock = installMock()
    mount()
    await screen.findByText('عميل بلا سلسلة')
    await chooseClient('عميل لديه إصدارات')

    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    expect(screen.getByText(/من المُعِدّ: المشرف/)).toBeTruthy()
    expect(screen.getByText('تنبيه: شخص واحد مؤهل للمسار كله')).toBeTruthy()
    expect(screen.queryByTestId(TESTIDS.a14.unstaffedClientRepStationWarning)).toBeNull()
    fireEvent.click(screen.getByTestId(TESTIDS.a14.editLive))
    const editor = screen.getByTestId(TESTIDS.a14.dialog)
    await within(editor).findByText('تنبيه: شخص واحد مؤهل للمسار كله')
    expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains/preview')).toBe(true)
    const modeOptions = screen.getAllByTestId(TESTIDS.a14.mode).flatMap((select) => Array.from((select as HTMLSelectElement).options, (option) => option.textContent))
    expect(modeOptions).toContain('اعتماد واحد')
    expect(modeOptions).toContain('موافقتان مستقلتان')
    expect(modeOptions).toContain('اعتماد بالتناوب')
    expect(screen.getByTestId(TESTIDS.a14.versions).textContent).toContain(fmtDate('2026-01-01'))
    expect(screen.getByTestId(TESTIDS.a14.versions).textContent).not.toContain('2026-01-01')
    expect(mock.calls.some((call) => call.method === 'GET' && call.path.startsWith('/api/approvals/stats'))).toBe(true)
    expect(mock.calls.some((call) => call.method === 'GET' && call.path.includes(`scope_ref=${CLIENT_ID}`))).toBe(true)
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('shows an advisory on an unstaffed client-rep station without disabling chain actions', async () => {
    const mock = installMock(me.permissions, false, [CLIENT_REP_STATION_ID])
    mount()
    await screen.findByText('عميل بلا سلسلة')
    await chooseClient('عميل لديه إصدارات')

    const warning = await screen.findByTestId(TESTIDS.a14.unstaffedClientRepStationWarning)
    expect(warning.textContent).toContain('ممثل العميل')
    expect((screen.getByTestId(TESTIDS.a14.fork) as HTMLButtonElement).disabled).toBe(false)
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('forks a version with a reordered station list through the update contract', async () => {
    const mock = installMock()
    mount()
    await screen.findByText('عميل بلا سلسلة')
    await chooseClient('عميل لديه إصدارات')
    await screen.findByText('تنبيه: شخص واحد مؤهل للمسار كله')
    fireEvent.click(screen.getByTestId(TESTIDS.a14.fork))
    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains/preview')).toBe(true))
    expect((screen.getAllByTestId(`${TESTIDS.a14.role}-input`)[1] as HTMLInputElement).disabled).toBe(true)
    expect((screen.getAllByTestId(TESTIDS.a14.mode)[1] as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getAllByTestId(TESTIDS.a14.required)[1] as HTMLSelectElement).disabled).toBe(false)
    fireEvent.change(screen.getByTestId(TESTIDS.a14.validFrom), { target: { value: '2026-10-02' } })
    expect(screen.getByTestId(TESTIDS.a14.save).textContent).toContain(`حفظ كنسخة جديدة من تاريخ ${fmtDate('2026-10-02')}`)
    const moveUpButtons = screen.getAllByTestId(TESTIDS.a14.moveUp)
    fireEvent.click(moveUpButtons[2]!)
    fireEvent.click(screen.getByTestId(TESTIDS.a14.save))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path === `/api/approval-chains/${CHAIN_ID_2}`)).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'PUT')!
    const body = updateApprovalChainSchema.parse(call.body)
    expect(body.valid_from).toBe('2026-10-02')
    expect(body.stations.map((station) => station.station_kind)).toEqual(['preparer', 'client_rep', 'supervisor'])
    expect(body.stations.map((station) => station.sequence)).toEqual([1, 2, 3])
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('updates live station fields in place with exactly the supported PUT fields', async () => {
    const mock = installMock()
    mount()
    await screen.findByText('عميل بلا سلسلة')
    await chooseClient('عميل لديه إصدارات')
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    fireEvent.click(screen.getByTestId(TESTIDS.a14.editLive))
    expect(screen.getAllByTestId(TESTIDS.a14.saveStation)[1]?.textContent).toBe('حفظ')
    const roles = screen.getAllByTestId(`${TESTIDS.a14.role}-input`)
    fireEvent.click(roles[1]!)
    fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: 'المُعِدّ' }))
    fireEvent.change(screen.getAllByTestId(TESTIDS.a14.mode)[1]!, { target: { value: 'rotating' } })
    fireEvent.change(screen.getAllByTestId(TESTIDS.a14.sla)[1]!, { target: { value: '48' } })
    const escalation = screen.getAllByTestId(`${TESTIDS.a14.escalation}-input`)[1]!
    fireEvent.click(escalation)
    fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: 'المشرف' }))
    fireEvent.click(screen.getAllByTestId(TESTIDS.a14.saveStation)[1]!)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path.includes('/stations/'))).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'PUT' && entry.path.includes('/stations/'))!
    expect(updateStationSchema.parse(call.body)).toStrictEqual({
      role_id: PREPARER_ROLE,
      allows_dual: false,
      rotating: true,
      turnaround_sla_hours: 48,
      escalates_to_role_id: SUPERVISOR_ROLE,
    })
    expect(mock.calls.some((entry) => entry.method === 'PUT' && entry.path === `/api/approval-chains/${CHAIN_ID_2}`)).toBe(false)
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('renders field-level Arabic errors returned for name_ar and station_kind', async () => {
    const mock = installMock(me.permissions, true)
    mount()
    await screen.findByText('عميل بلا سلسلة')
    await chooseClient('عميل لديه إصدارات')
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    fireEvent.click(screen.getByTestId(TESTIDS.a14.create))
    await chooseRole(0, 'المُعِدّ')
    await chooseRole(1, 'المشرف')
    fireEvent.click(screen.getByTestId(TESTIDS.a14.save))
    await screen.findByText('أدخل اسماً عربياً')

    fireEvent.click(within(screen.getByTestId(TESTIDS.a14.dialog)).getByRole('button', { name: 'إلغاء' }))
    fireEvent.click(screen.getByTestId(TESTIDS.a14.fork))
    fireEvent.change(screen.getAllByTestId(TESTIDS.a14.required)[1]!, { target: { value: 'skippable' } })
    fireEvent.click(screen.getByTestId(TESTIDS.a14.save))
    await screen.findByText('اختر نوع المحطة')
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('hides chain writes from a read-only caller', async () => {
    const mock = installMock(['workflow.approval_chain.read'])
    mount()
    await screen.findByText('عميل بلا سلسلة')
    expect(screen.queryByTestId(TESTIDS.a14.create)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.a14.createForClient)).toBeNull()
    expect(mock.calls.some((call) => call.method === 'POST' || call.method === 'PUT')).toBe(false)
  })
})
