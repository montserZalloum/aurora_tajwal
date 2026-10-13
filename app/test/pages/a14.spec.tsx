import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  approvalChainEditorOptionsSchema,
  approvalChainPreviewSchema,
  approvalChainPreviewResponseSchema,
  approvalChainsResponseSchema,
  approvalChainTreeQuerySchema,
  approvalStatsResponseSchema,
  chainCoverageQuerySchema,
  chainCoverageResponseSchema,
  chainsQuerySchema,
  createApprovalChainSchema,
  endApprovalChainSchema,
  updateApprovalChainSchema,
  updateStationSchema,
  type ApprovalChainWithStations,
  type ApprovalStationRow,
  type ApprovalChainTreeResponse,
  type ChainCoverageRow,
  type CreateApprovalChainInput,
} from '@tajwal/contracts'
import A14ApprovalChains from '../../src/pages/admin/A14ApprovalChains'
import { SCREENS } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { fmtDate } from '../../src/lib/format'
import { businessToday } from '../../src/lib/business-date'

const A14 = SCREENS.find((entry) => entry.id === 'A-14')!
const ENTITY_ID = '01ENTITY000000000000P5A14'
const USER_ID = '01USER00000000000000P5A14'
const CLIENT_ID = '01CLIENT000000000000P5A14'
const EMPTY_CLIENT_ID = '01CLIENT000000000000P5A15'
const SITE_A = '01SITE00000000000000P5A14'
const SITE_B = '01SITE00000000000000P5A15'
const SITE_EMPTY = '01SITE00000000000000P5A16'
const DEPT_OWN = '01DEPT0000000000000P5A14'
const DEPT_SITE = '01DEPT0000000000000P5A15'
const DEPT_CLIENT = '01DEPT0000000000000P5A16'
const DEPT_INVALID = '01DEPT0000000000000P5A17'
const DEPT_NONE = '01DEPT0000000000000P5A18'
const PREPARER_ROLE = '01ROLE0000000000000P5A14'
const SUPERVISOR_ROLE = '01ROLE0000000000000P5A15'
const CLIENT_ROLE = '01ROLE0000000000000P5A16'
const OLD_CLIENT_CHAIN = '01CHAIN0000000000000P5A13'
const CLIENT_CHAIN = '01CHAIN0000000000000P5A14'
const SITE_CHAIN = '01CHAIN0000000000000P5A17'
const DEPT_CHAIN = '01CHAIN0000000000000P5A18'
const INVALID_CHAIN = '01CHAIN0000000000000P5A19'
const NEW_CHAIN = '01CHAIN0000000000000P5A16'
const CLIENT_REP_STATION_ID = `${CLIENT_CHAIN}S3`

const roleRows = [
  { id: PREPARER_ROLE, name_ar: 'المُعِدّ', realm: 'staff' as const },
  { id: SUPERVISOR_ROLE, name_ar: 'المشرف', realm: 'staff' as const },
  { id: CLIENT_ROLE, name_ar: 'ممثل العميل', realm: 'external' as const },
]

type Kind = ApprovalStationRow['station_kind']

function stationRow(chainId: string, sequence: number, roleId: string, kind: Kind, patch: Partial<ApprovalStationRow> = {}): ApprovalStationRow {
  return {
    id: `${chainId}S${sequence}`,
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

type ChainSpec = {
  id: string
  scope_kind: 'client' | 'site' | 'department'
  scope_ref: string
  scope_name_ar: string
  site_id?: string | null
  site_name_ar?: string | null
  name_ar: string
  valid_from: string
  valid_to?: string | null
  stations: { role: string; kind: Kind }[]
  governed?: number
  warnings?: ApprovalChainWithStations['warnings']
  unstaffed?: string[]
}

function chainRow(spec: ChainSpec): ApprovalChainWithStations {
  return {
    id: spec.id,
    legal_entity_id: ENTITY_ID,
    scope_kind: spec.scope_kind,
    scope_ref: spec.scope_ref,
    name_ar: spec.name_ar,
    valid_from: spec.valid_from,
    valid_to: spec.valid_to ?? null,
    created_by: USER_ID,
    created_at: `${spec.valid_from}T08:00:00.000Z`,
    scope_name_ar: spec.scope_name_ar,
    client_id: CLIENT_ID,
    client_name_ar: 'عميل الاختبار',
    site_id: spec.site_id ?? null,
    site_name_ar: spec.site_name_ar ?? null,
    governed_department_count: spec.governed ?? 1,
    warnings: spec.warnings ?? [],
    unstaffed_client_station_ids: spec.unstaffed ?? [],
    stations: spec.stations.map((station, index) => stationRow(spec.id, index + 1, station.role, station.kind, station.kind === 'client_rep' ? { is_external: true } : {})),
  }
}

const CLIENT_CHAIN_ROW = chainRow({
  id: CLIENT_CHAIN, scope_kind: 'client', scope_ref: CLIENT_ID, scope_name_ar: 'عميل الاختبار',
  name_ar: 'سلسلة اعتماد العميل', valid_from: '2026-01-01',
  stations: [{ role: PREPARER_ROLE, kind: 'preparer' }, { role: SUPERVISOR_ROLE, kind: 'supervisor' }, { role: CLIENT_ROLE, kind: 'client_rep' }],
  warnings: ['single_person_chain'],
  unstaffed: [],
})
const OLD_CLIENT_CHAIN_ROW = chainRow({
  id: OLD_CLIENT_CHAIN, scope_kind: 'client', scope_ref: CLIENT_ID, scope_name_ar: 'عميل الاختبار',
  name_ar: 'سلسلة اعتماد العميل القديمة', valid_from: '2025-01-01', valid_to: '2026-01-01',
  stations: [{ role: PREPARER_ROLE, kind: 'preparer' }, { role: SUPERVISOR_ROLE, kind: 'supervisor' }],
})
const SITE_CHAIN_ROW = chainRow({
  id: SITE_CHAIN, scope_kind: 'site', scope_ref: SITE_A, scope_name_ar: 'موقع المصنع', site_id: SITE_A, site_name_ar: 'موقع المصنع',
  name_ar: 'سلسلة الموقع أ', valid_from: '2026-03-01',
  stations: [{ role: PREPARER_ROLE, kind: 'preparer' }, { role: SUPERVISOR_ROLE, kind: 'supervisor' }],
})
const DEPT_CHAIN_ROW = chainRow({
  id: DEPT_CHAIN, scope_kind: 'department', scope_ref: DEPT_OWN, scope_name_ar: 'قسم التشغيل', site_id: SITE_A, site_name_ar: 'موقع المصنع',
  name_ar: 'سلسلة القسم التشغيلي', valid_from: '2026-04-01',
  stations: [{ role: PREPARER_ROLE, kind: 'preparer' }, { role: CLIENT_ROLE, kind: 'client_rep' }],
})
const INVALID_CHAIN_ROW = chainRow({
  id: INVALID_CHAIN, scope_kind: 'department', scope_ref: DEPT_INVALID, scope_name_ar: 'قسم مُعطّل', site_id: SITE_B, site_name_ar: 'موقع المستودع',
  name_ar: 'سلسلة القسم المعطّل', valid_from: '2026-05-01',
  stations: [{ role: PREPARER_ROLE, kind: 'preparer' }],
})

function refOf(chain: ApprovalChainWithStations) {
  return { id: chain.id, name_ar: chain.name_ar, scope_kind: chain.scope_kind, valid_from: chain.valid_from, valid_to: chain.valid_to, station_count: chain.stations.length }
}

/** Client CLIENT_ID: a client chain, a site override (site A), a department override (site A), an inheriting site and department, and an invalid override (site B). */
function treeFor(clientId: string): ApprovalChainTreeResponse {
  if (clientId === EMPTY_CLIENT_ID) {
    return {
      client: { id: EMPTY_CLIENT_ID, name_ar: 'عميل بلا سلسلة', chain: null },
      sites: [{ id: SITE_EMPTY, name_ar: 'موقع بلا سلسلة', own_chain: null, overrides: null, departments: [
        { id: DEPT_NONE, name_ar: 'قسم بلا سلسلة', own_chain: null, effective: { chain: null, source: 'none', valid: false }, overrides: null },
      ] }],
    }
  }
  return {
    client: { id: CLIENT_ID, name_ar: 'عميل الاختبار', chain: refOf(CLIENT_CHAIN_ROW) },
    sites: [
      { id: SITE_A, name_ar: 'موقع المصنع', own_chain: refOf(SITE_CHAIN_ROW), overrides: 'client', departments: [
        { id: DEPT_OWN, name_ar: 'قسم التشغيل', own_chain: refOf(DEPT_CHAIN_ROW), effective: { chain: refOf(DEPT_CHAIN_ROW), source: 'department', valid: true }, overrides: 'site' },
        { id: DEPT_SITE, name_ar: 'قسم الصيانة', own_chain: null, effective: { chain: refOf(SITE_CHAIN_ROW), source: 'site', valid: true }, overrides: null },
      ] },
      { id: SITE_B, name_ar: 'موقع المستودع', own_chain: null, overrides: null, departments: [
        { id: DEPT_CLIENT, name_ar: 'قسم الأمن', own_chain: null, effective: { chain: refOf(CLIENT_CHAIN_ROW), source: 'client', valid: true }, overrides: null },
        { id: DEPT_INVALID, name_ar: 'قسم مُعطّل', own_chain: refOf(INVALID_CHAIN_ROW), effective: { chain: refOf(INVALID_CHAIN_ROW), source: 'department', valid: false }, overrides: 'client' },
      ] },
    ],
  }
}

const COVERAGE: ChainCoverageRow[] = [
  { department_id: DEPT_NONE, department_name_ar: 'قسم بلا سلسلة', site_id: SITE_EMPTY, site_name_ar: 'موقع بلا سلسلة', client_id: EMPTY_CLIENT_ID, client_name_ar: 'عميل بلا سلسلة', reason: 'missing', chain_id: null, chain_scope_kind: null, valid_to: null },
  { department_id: DEPT_INVALID, department_name_ar: 'قسم مُعطّل', site_id: SITE_B, site_name_ar: 'موقع المستودع', client_id: CLIENT_ID, client_name_ar: 'عميل الاختبار', reason: 'invalid', chain_id: INVALID_CHAIN, chain_scope_kind: 'department', valid_to: null },
  { department_id: DEPT_SITE, department_name_ar: 'قسم الصيانة', site_id: SITE_A, site_name_ar: 'موقع المصنع', client_id: CLIENT_ID, client_name_ar: 'عميل الاختبار', reason: 'ending_soon', chain_id: SITE_CHAIN, chain_scope_kind: 'site', valid_to: '2026-10-20' },
]

const me = {
  user: { id: USER_ID, login: 'admin', display_name: 'مسؤول السلاسل' },
  realm: 'staff' as const,
  roles: ['approval_chain_manager'],
  permissions: ['workflow.approval_chain.read', 'workflow.approval_chain.update', 'workflow.approval.read'],
  scopes: [{ kind: 'legal_entity' as const, ref: ENTITY_ID }],
  field_visibility: {},
}

type Call = { method: string; url: string; path: string; body?: unknown }
type MockOptions = { permissions?: string[]; createFieldError?: boolean; forkFieldError?: boolean; removeInUse?: boolean; unstaffed?: string[] }

function json(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function validation(fields: { path: string; code?: string; message_ar: string }[]) {
  return { code: 'ValidationFailed', message_ar: 'فشل التحقق من صحة الطلب', message_en: 'request body failed validation', details: { fields: fields.map((field) => ({ ...field, message_en: field.message_ar })) } }
}

function withStations(input: CreateApprovalChainInput, id: string, scope: { scope_name_ar: string; site_id: string | null; site_name_ar: string | null }): ApprovalChainWithStations {
  return {
    id, legal_entity_id: ENTITY_ID, scope_kind: input.scope_kind, scope_ref: input.scope_ref, name_ar: input.name_ar,
    valid_from: input.valid_from, valid_to: null, created_by: USER_ID, created_at: `${input.valid_from}T08:00:00.000Z`,
    scope_name_ar: scope.scope_name_ar, client_id: CLIENT_ID, client_name_ar: 'عميل الاختبار', site_id: scope.site_id, site_name_ar: scope.site_name_ar,
    governed_department_count: 1, warnings: [],
    stations: input.stations.map((station) => ({
      ...stationRow(id, station.sequence, station.role_id, station.station_kind),
      required: station.required, allows_dual: station.allows_dual, rotating: station.rotating,
      turnaround_sla_hours: station.turnaround_sla_hours, escalates_to_role_id: station.escalates_to_role_id,
    })),
  }
}

const CHAIN_LIST = [OLD_CLIENT_CHAIN_ROW, CLIENT_CHAIN_ROW, SITE_CHAIN_ROW, DEPT_CHAIN_ROW, INVALID_CHAIN_ROW]

function installMock(options: MockOptions = {}) {
  const calls: Call[] = []
  const validationFailures: Call[] = []
  const created: ApprovalChainWithStations[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const parsedUrl = new URL(url, 'http://a14.test')
    const path = parsedUrl.pathname + parsedUrl.search
    let body: unknown
    if (init.body) {
      try { body = JSON.parse(String(init.body)) } catch { body = init.body }
    }
    const call: Call = { method, url, path, body }
    calls.push(call)
    const query = Object.fromEntries(parsedUrl.searchParams.entries())
    const p = parsedUrl.pathname
    let valid = true
    if (method === 'GET' && p === '/api/approval-chains') valid = chainsQuerySchema.safeParse(query).success
    if (method === 'GET' && p === '/api/approval-chains/coverage') valid = chainCoverageQuerySchema.safeParse(query).success
    if (method === 'GET' && p === '/api/approval-chains/tree') valid = approvalChainTreeQuerySchema.safeParse(query).success
    if (method === 'POST' && p === '/api/approval-chains') valid = createApprovalChainSchema.safeParse(body).success
    if (method === 'POST' && p === '/api/approval-chains/preview') valid = approvalChainPreviewSchema.safeParse(body).success
    if (method === 'PUT' && /^\/api\/approval-chains\/[^/]+$/.test(p)) valid = updateApprovalChainSchema.safeParse(body).success
    if (method === 'PUT' && /^\/api\/approval-chains\/[^/]+\/stations\/[^/]+$/.test(p)) valid = updateStationSchema.safeParse(body).success
    if (method === 'POST' && /^\/api\/approval-chains\/[^/]+\/end$/.test(p)) valid = endApprovalChainSchema.safeParse(body).success
    if (!valid) {
      validationFailures.push(call)
      return json(422, { code: 'ContractValidationFailed', message_ar: 'صيغة الطلب غير صالحة', message_en: 'contract validation failed' })
    }

    if (method === 'GET' && p === '/api/auth/me') return json(200, { ...me, permissions: options.permissions ?? me.permissions })
    if (method === 'GET' && p === '/api/approval-chains/editor-options') return json(200, approvalChainEditorOptionsSchema.parse({
      clients: [{ id: CLIENT_ID, name_ar: 'عميل الاختبار' }, { id: EMPTY_CLIENT_ID, name_ar: 'عميل بلا سلسلة' }], roles: roleRows,
    }))
    if (method === 'GET' && p === '/api/approval-chains/coverage') return json(200, chainCoverageResponseSchema.parse({ rows: COVERAGE }))
    if (method === 'GET' && p === '/api/approvals/stats') return json(200, approvalStatsResponseSchema.parse({ stations: [], departments: [] }))
    if (method === 'GET' && p === '/api/approval-chains/tree') return json(200, treeFor(String(query.client_id)))
    if (method === 'GET' && p === '/api/approval-chains') {
      const rows = query.client_id === CLIENT_ID ? [...CHAIN_LIST, ...created].map((row) => (
        row.id === CLIENT_CHAIN && options.unstaffed ? { ...row, unstaffed_client_station_ids: options.unstaffed } : row
      )) : []
      return json(200, approvalChainsResponseSchema.parse({ rows, total_row_count: rows.length, totals: {} }))
    }
    if (method === 'POST' && p === '/api/approval-chains/preview') return json(200, approvalChainPreviewResponseSchema.parse({ warnings: ['single_person_chain'] }))
    if (method === 'POST' && p === '/api/approval-chains') {
      if (options.createFieldError) return json(422, validation([{ path: 'name_ar', message_ar: 'أدخل اسماً عربياً' }]))
      const input = createApprovalChainSchema.parse(body)
      const row = withStations(input, NEW_CHAIN, { scope_name_ar: 'نطاق جديد', site_id: null, site_name_ar: null })
      created.push(row)
      return json(200, row)
    }
    if (method === 'PUT' && p === `/api/approval-chains/${CLIENT_CHAIN}` && options.forkFieldError) {
      return json(422, validation([{ path: 'stations.1.station_kind', message_ar: 'اختر نوع المحطة' }]))
    }
    if (method === 'PUT' && p === `/api/approval-chains/${CLIENT_CHAIN}`) {
      const update = updateApprovalChainSchema.parse(body)
      const row = withStations({ scope_kind: 'client', scope_ref: CLIENT_ID, name_ar: CLIENT_CHAIN_ROW.name_ar, valid_from: update.valid_from, stations: update.stations }, NEW_CHAIN, { scope_name_ar: 'عميل الاختبار', site_id: null, site_name_ar: null })
      created.push(row)
      return json(200, row)
    }
    if (method === 'PUT' && p === `/api/approval-chains/${CLIENT_CHAIN}/stations/${CLIENT_CHAIN}S2`) {
      const update = updateStationSchema.parse(body)
      return json(200, stationRow(CLIENT_CHAIN, 2, update.role_id, 'supervisor', update))
    }
    if (method === 'POST' && /^\/api\/approval-chains\/[^/]+\/end$/.test(p)) {
      const id = p.split('/')[3]!
      const chain = CHAIN_LIST.find((row) => row.id === id)
      if (!chain) return json(404, { code: 'NotFound', message_ar: 'غير موجود', message_en: 'not found' })
      return json(200, { ...chain, valid_to: endApprovalChainSchema.parse(body).valid_to })
    }
    if (method === 'DELETE' && /^\/api\/approval-chains\/[^/]+$/.test(p)) {
      if (options.removeInUse) {
        return json(422, validation([{ path: 'chain_id', code: 'chain_in_use', message_ar: 'السلسلة استُخدمت في اعتماد سابق؛ يمكن إنهاؤها فقط' }]))
      }
      return new Response(null, { status: 204 })
    }
    return json(404, { code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ لهذا الطلب في الاختبار', message_en: 'missing route' })
  }))
  return { calls, validationFailures }
}

function mountAt(url: string = A14.path) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={[url]}><A14ApprovalChains screen={A14} /></MemoryRouter></QueryClientProvider>)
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

/** The tree row for one node: `client`, `site:<id>` or `department:<id>`. */
function nodeRow(key: string): HTMLElement {
  return screen.getAllByTestId(TESTIDS.a14.treeNode).find((row) => row.getAttribute('data-row-key') === key)!
}

function detailText(): string {
  return screen.getByTestId(TESTIDS.a14.detail).textContent ?? ''
}

async function openClient() {
  await chooseClient('عميل الاختبار')
  await screen.findByTestId(TESTIDS.a14.tree)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('A-14 inheritance tree', () => {
  it('labels each level of the client tree with its badge and what it replaces', async () => {
    const mock = installMock()
    mountAt()
    await openClient()

    expect(screen.getByTestId(TESTIDS.a14.tree).textContent).toContain('عميل الاختبار')
    const badges = () => screen.getAllByTestId(TESTIDS.a14.nodeBadge).map((badge) => badge.textContent)
    expect(badges()).toContain('سلسلة خاصة بالموقع')
    expect(badges()).toContain('تحل محل سلسلة العميل')
    expect(badges()).toContain('تتبع سلسلة العميل')
    expect(badges()).toContain('سلسلة خاصة بالقسم')
    expect(badges()).toContain('تحل محل سلسلة الموقع')
    expect(badges()).toContain('تتبع سلسلة الموقع')
    expect(badges()).toContain('السلسلة المطبّقة غير صالحة')
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('opens an inherited department on the chain it inherits and says so', async () => {
    installMock()
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`department:${DEPT_SITE}`))
    await waitFor(() => expect(screen.getByTestId(TESTIDS.a14.nodeTitle).textContent).toContain('قسم الصيانة'))
    expect(screen.getByTestId(TESTIDS.a14.inheritedNote).textContent).toContain('سلسلة مُورَثة من الموقع')
    expect(detailText()).toContain('سلسلة الموقع أ')
    expect(screen.queryByTestId(TESTIDS.a14.removeOverride)).toBeNull()
  })

  it('opens the department deep link on its own chain', async () => {
    installMock()
    mountAt(`${A14.path}?client=${CLIENT_ID}&department=${DEPT_OWN}`)

    await waitFor(() => expect(screen.getByTestId(TESTIDS.a14.nodeTitle).textContent).toContain('قسم التشغيل'))
    expect(screen.getByTestId(TESTIDS.a14.chainName).textContent).toBe('سلسلة القسم التشغيلي')
    expect(screen.queryByTestId(TESTIDS.a14.inheritedNote)).toBeNull()
  })

  it('finds a department deep link\'s client from the coverage list when only the department is named', async () => {
    installMock()
    mountAt(`${A14.path}?department=${DEPT_NONE}`)

    await waitFor(() => expect(screen.getByTestId(TESTIDS.a14.nodeTitle).textContent).toContain('قسم بلا سلسلة'))
    expect(screen.getByTestId(TESTIDS.a14.noChain).textContent).toContain('بلا سلسلة اعتماد سارية')
  })
})

describe('A-14 override create, end and remove', () => {
  it('creates a department override prefilled from the inherited chain and states the impact first', async () => {
    const mock = installMock()
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`department:${DEPT_SITE}`))
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.createOverride))
    const dialog = screen.getByTestId(TESTIDS.a14.dialog)
    expect((within(dialog).getByTestId(TESTIDS.a14.name) as HTMLInputElement).value).toBe('قسم الصيانة — سلسلة خاصة')
    expect(within(dialog).getAllByTestId(TESTIDS.a14.station)).toHaveLength(2)
    expect((within(dialog).getAllByTestId(`${TESTIDS.a14.role}-input`)[0] as HTMLInputElement).textContent).toBe('')
    const impact = await within(dialog).findByTestId(TESTIDS.a14.overrideImpact)
    expect(impact.textContent).toContain(`من تاريخ ${fmtDate(businessToday())} ستتبع هذه السلسلة الأقسام التالية: قسم الصيانة.`)
    expect(impact.textContent).toContain('الكشوف التي في مسار الاعتماد تبقى على سلسلتها الحالية.')

    fireEvent.click(within(dialog).getByTestId(TESTIDS.a14.save))
    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains')).toBe(true))
    const body = createApprovalChainSchema.parse(mock.calls.find((call) => call.method === 'POST')!.body)
    expect(body).toMatchObject({
      scope_kind: 'department',
      scope_ref: DEPT_SITE,
      name_ar: 'قسم الصيانة — سلسلة خاصة',
      stations: [
        { sequence: 1, role_id: PREPARER_ROLE, station_kind: 'preparer', required: true },
        { sequence: 2, role_id: SUPERVISOR_ROLE, station_kind: 'supervisor', required: true },
      ],
    })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('lists only the departments a site override would govern, leaving out those with their own chain', async () => {
    installMock()
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`site:${SITE_B}`))
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.createOverride))
    const dialog = screen.getByTestId(TESTIDS.a14.dialog)
    expect(within(dialog).getAllByTestId(TESTIDS.a14.station)).toHaveLength(3)
    const impact = await within(dialog).findByTestId(TESTIDS.a14.overrideImpact)
    expect(impact.textContent).toContain('قسم الأمن')
    expect(impact.textContent).not.toContain('قسم مُعطّل')
  })

  it('shows the Arabic field error the server returns for a rejected override', async () => {
    installMock({ createFieldError: true })
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`department:${DEPT_SITE}`))
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.createOverride))
    fireEvent.click(within(screen.getByTestId(TESTIDS.a14.dialog)).getByTestId(TESTIDS.a14.save))
    await screen.findByText('أدخل اسماً عربياً')
  })

  it('ends an override from a date and names the level the scope falls back to', async () => {
    const mock = installMock()
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`department:${DEPT_OWN}`))
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.endOverride))
    const dialog = await screen.findByTestId(TESTIDS.a14.dialogEnd)
    expect((within(dialog).getByTestId(TESTIDS.a14.endConfirm) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(within(dialog).getByTestId(TESTIDS.a14.endDate), { target: { value: '2026-10-20' } })
    expect(within(dialog).getByTestId(TESTIDS.a14.endText).textContent).toBe(`من تاريخ ${fmtDate('2026-10-20')} يعود القسم «قسم التشغيل» إلى سلسلة الموقع`)
    fireEvent.click(within(dialog).getByTestId(TESTIDS.a14.endConfirm))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === `/api/approval-chains/${DEPT_CHAIN}/end`)).toBe(true))
    expect(mock.calls.find((call) => call.path.endsWith('/end'))!.body).toEqual({ valid_to: '2026-10-20' })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('removes an unreferenced override after a confirmation', async () => {
    const mock = installMock()
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`department:${DEPT_OWN}`))
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.removeOverride))
    const dialog = await screen.findByTestId(TESTIDS.a14.dialogRemove)
    expect(mock.calls.some((call) => call.method === 'DELETE')).toBe(false)
    fireEvent.click(within(dialog).getByTestId(TESTIDS.a14.removeConfirm))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'DELETE' && call.path === `/api/approval-chains/${DEPT_CHAIN}`)).toBe(true))
  })

  it('explains that a referenced override cannot be removed and points to ending it', async () => {
    installMock({ removeInUse: true })
    mountAt()
    await openClient()

    fireEvent.click(nodeRow(`department:${DEPT_OWN}`))
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.removeOverride))
    const dialog = await screen.findByTestId(TESTIDS.a14.dialogRemove)
    fireEvent.click(within(dialog).getByTestId(TESTIDS.a14.removeConfirm))

    const notice = await screen.findByTestId(TESTIDS.a14.removeInUse)
    expect(notice.textContent).toContain('لا يمكن حذف سلسلة استُخدمت في اعتماد كشوف — استخدم «إنهاء التخصيص»')
  })
})

describe('A-14 coverage', () => {
  it('lists departments without a valid chain, grouped by client, with the reason', async () => {
    installMock()
    mountAt()

    const rows = await screen.findAllByTestId(TESTIDS.a14.coverageRow)
    expect(rows).toHaveLength(3)
    expect(screen.getAllByTestId(TESTIDS.a14.coverageGroup).map((group) => group.getAttribute('data-row-key'))).toEqual([EMPTY_CLIENT_ID, CLIENT_ID, CLIENT_ID].filter((value, index, all) => all.indexOf(value) === index))
    expect(rows[0]!.textContent).toContain('بلا سلسلة سارية')
    expect(rows[1]!.textContent).toContain('السلسلة المطبّقة غير صالحة')
    expect(rows[2]!.textContent).toContain(`تنتهي في ${fmtDate('2026-10-20')} ولا توجد سلسلة بعدها`)
  })

  it('creates a chain for a missing department with the scope choice offered', async () => {
    const mock = installMock()
    mountAt()

    const missing = (await screen.findAllByTestId(TESTIDS.a14.coverageRow))[0]!
    fireEvent.click(within(missing).getByTestId(TESTIDS.a14.coverageAction))
    const dialog = await screen.findByTestId(TESTIDS.a14.dialog)
    const scope = within(dialog).getByTestId(TESTIDS.a14.scopeKind) as HTMLSelectElement
    expect(Array.from(scope.options, (option) => option.value)).toEqual(['department', 'site', 'client'])
    await chooseRole(0, 'المُعِدّ')
    await chooseRole(1, 'المشرف')
    fireEvent.click(within(dialog).getByTestId(TESTIDS.a14.save))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains')).toBe(true))
    expect(createApprovalChainSchema.parse(mock.calls.find((call) => call.method === 'POST')!.body)).toMatchObject({ scope_kind: 'department', scope_ref: DEPT_NONE })
  })

  it('opens an invalid department\'s chain in the tree', async () => {
    installMock()
    mountAt()

    const invalid = (await screen.findAllByTestId(TESTIDS.a14.coverageRow))[1]!
    fireEvent.click(within(invalid).getByTestId(TESTIDS.a14.coverageAction))
    await waitFor(() => expect(screen.getByTestId(TESTIDS.a14.nodeTitle).textContent).toContain('قسم مُعطّل'))
    expect(screen.getAllByTestId(TESTIDS.a14.nodeBadge).some((badge) => badge.textContent === 'السلسلة المطبّقة غير صالحة')).toBe(true)
  })

  it('hides the create action from a read-only caller and keeps the open action', async () => {
    const mock = installMock({ permissions: ['workflow.approval_chain.read'] })
    mountAt()

    const rows = await screen.findAllByTestId(TESTIDS.a14.coverageRow)
    expect(within(rows[0]!).queryByTestId(TESTIDS.a14.coverageAction)).toBeNull()
    expect(within(rows[1]!).getByTestId(TESTIDS.a14.coverageAction).textContent).toBe('فتح السلسلة')
    await openClient()
    expect(screen.queryByTestId(TESTIDS.a14.create)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.a14.createOverride)).toBeNull()
    fireEvent.click(nodeRow(`department:${DEPT_OWN}`))
    expect(screen.queryByTestId(TESTIDS.a14.endOverride)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.a14.removeOverride)).toBeNull()
    expect(mock.calls.some((call) => ['POST', 'PUT', 'DELETE'].includes(call.method))).toBe(false)
  })
})

describe('A-14 client chain versions (PD-720 keeps fork and live edits at every level)', () => {
  it('creates a client chain from the header with the client scope, as before', async () => {
    const mock = installMock()
    mountAt()
    await chooseClient('عميل بلا سلسلة')
    fireEvent.click(await screen.findByTestId(TESTIDS.a14.create))
    const dialog = screen.getByTestId(TESTIDS.a14.dialog)
    expect((within(dialog).getByTestId(TESTIDS.a14.name) as HTMLInputElement).value).toBe('سلسلة اعتماد')
    await chooseRole(0, 'المُعِدّ')
    await chooseRole(1, 'المشرف')
    fireEvent.click(within(dialog).getByTestId(TESTIDS.a14.save))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains')).toBe(true))
    expect(createApprovalChainSchema.parse(mock.calls.find((call) => call.method === 'POST')!.body)).toMatchObject({ scope_kind: 'client', scope_ref: EMPTY_CLIENT_ID })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('lists a client chain\'s versions with the served route preview and the single-person warning', async () => {
    const mock = installMock()
    mountAt()
    await openClient()

    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    expect(screen.getByText(/من المُعِدّ: المشرف/)).toBeTruthy()
    expect(screen.getByText('تنبيه: شخص واحد مؤهل للمسار كله')).toBeTruthy()
    fireEvent.click(screen.getByTestId(TESTIDS.a14.editLive))
    const editor = screen.getByTestId(TESTIDS.a14.dialog)
    await within(editor).findByText('تنبيه: شخص واحد مؤهل للمسار كله')
    expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains/preview')).toBe(true)
    const modeOptions = screen.getAllByTestId(TESTIDS.a14.mode).flatMap((select) => Array.from((select as HTMLSelectElement).options, (option) => option.textContent))
    expect(modeOptions).toContain('اعتماد واحد')
    expect(modeOptions).toContain('موافقتان مستقلتان')
    expect(modeOptions).toContain('اعتماد بالتناوب')
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('shows an advisory on an unstaffed client-rep station without disabling chain actions', async () => {
    const mock = installMock({ unstaffed: [CLIENT_REP_STATION_ID] })
    mountAt()
    await openClient()

    const warning = await screen.findByTestId(TESTIDS.a14.unstaffedClientRepStationWarning)
    expect(warning.textContent).toContain('لا يوجد حساب نشط')
    expect((screen.getByTestId(TESTIDS.a14.fork) as HTMLButtonElement).disabled).toBe(false)
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('forks a version with a reordered station list through the update contract', async () => {
    const mock = installMock()
    mountAt()
    await openClient()
    await screen.findByText('تنبيه: شخص واحد مؤهل للمسار كله')
    fireEvent.click(screen.getByTestId(TESTIDS.a14.fork))
    expect((screen.getByTestId(TESTIDS.a14.save) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId(TESTIDS.a14.reason), { target: { value: '   ' } })
    expect((screen.getByTestId(TESTIDS.a14.save) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId(TESTIDS.a14.reason), { target: { value: '  إعادة ترتيب محطات الاعتماد  ' } })
    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path === '/api/approval-chains/preview')).toBe(true))
    expect((screen.getAllByTestId(`${TESTIDS.a14.role}-input`)[1] as HTMLInputElement).disabled).toBe(true)
    expect((screen.getAllByTestId(TESTIDS.a14.mode)[1] as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getAllByTestId(TESTIDS.a14.required)[1] as HTMLSelectElement).disabled).toBe(false)
    fireEvent.change(screen.getByTestId(TESTIDS.a14.validFrom), { target: { value: '2026-10-02' } })
    expect(screen.getByTestId(TESTIDS.a14.save).textContent).toContain(`حفظ كنسخة جديدة من تاريخ ${fmtDate('2026-10-02')}`)
    fireEvent.click(screen.getAllByTestId(TESTIDS.a14.moveUp)[2]!)
    fireEvent.click(screen.getByTestId(TESTIDS.a14.save))

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path === `/api/approval-chains/${CLIENT_CHAIN}`)).toBe(true))
    const body = updateApprovalChainSchema.parse(mock.calls.find((call) => call.method === 'PUT')!.body)
    expect(body.valid_from).toBe('2026-10-02')
    expect(body.reason).toBe('إعادة ترتيب محطات الاعتماد')
    expect(body.stations.map((station) => station.station_kind)).toEqual(['preparer', 'client_rep', 'supervisor'])
    expect(body.stations.map((station) => station.sequence)).toEqual([1, 2, 3])
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('updates live station fields in place with exactly the supported PUT fields', async () => {
    const mock = installMock()
    mountAt()
    await openClient()
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    fireEvent.click(screen.getByTestId(TESTIDS.a14.editLive))
    // Station 2 is the supervisor station: only internal roles are eligible there.
    const roles = screen.getAllByTestId(`${TESTIDS.a14.role}-input`)
    fireEvent.click(roles[1]!)
    fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: 'المُعِدّ' }))
    fireEvent.change(screen.getAllByTestId(TESTIDS.a14.mode)[1]!, { target: { value: 'rotating' } })
    fireEvent.change(screen.getAllByTestId(TESTIDS.a14.sla)[1]!, { target: { value: '48' } })
    fireEvent.click(screen.getAllByTestId(TESTIDS.a14.saveStation)[1]!)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'PUT' && call.path.includes('/stations/'))).toBe(true))
    const call = mock.calls.find((entry) => entry.method === 'PUT' && entry.path.includes('/stations/'))!
    expect(updateStationSchema.parse(call.body)).toStrictEqual({
      role_id: PREPARER_ROLE,
      allows_dual: false,
      rotating: true,
      turnaround_sla_hours: 48,
      escalates_to_role_id: null,
    })
    expect(mock.calls.some((entry) => entry.method === 'PUT' && entry.path === `/api/approval-chains/${CLIENT_CHAIN}`)).toBe(false)
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('renders the Arabic field error returned for a station kind on fork', async () => {
    const mock = installMock({ forkFieldError: true })
    mountAt()
    await openClient()
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    fireEvent.click(screen.getByTestId(TESTIDS.a14.fork))
    fireEvent.change(screen.getByTestId(TESTIDS.a14.reason), { target: { value: 'تعديل نوع المحطة' } })
    fireEvent.click(screen.getByTestId(TESTIDS.a14.save))
    await screen.findByText('اختر نوع المحطة')
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('keeps the client picker and the chain list read on the client_id contract', async () => {
    const mock = installMock()
    mountAt()
    await openClient()
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.a14.version)).toHaveLength(2))
    expect(mock.calls.some((call) => call.method === 'GET' && call.path === `/api/approval-chains?client_id=${CLIENT_ID}&page=1&limit=200`)).toBe(true)
    expect(mock.calls.some((call) => call.method === 'GET' && call.path.startsWith(`/api/approval-chains/tree?client_id=${CLIENT_ID}`))).toBe(true)
  })
})
