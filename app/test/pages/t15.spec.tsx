import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AuthMeResponse,
  ImportTemplateListResponse,
  ImportTemplateRow,
} from '@tajwal/contracts'
import T15ImportTemplates from '../../src/pages/attendance/T15ImportTemplates'
import { SCREENS } from '../../src/nav/screens'

const T15 = SCREENS.find((screen) => screen.id === 'T-15')!
const SYSTEM_IDS = ['01SYSTEMTEMPLATE000000001', '01SYSTEMTEMPLATE000000002', '01SYSTEMTEMPLATE000000003']

function template(id: string, name: string, isSystem = true): ImportTemplateRow {
  return {
    id,
    legal_entity_id: isSystem ? null : '01LEGALENTITY00000000001',
    name,
    is_system: isSystem,
    status: 'active',
    created_by: null,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_by: null,
    updated_at: '2026-09-02T00:00:00.000Z',
    archived_by: null,
    archived_at: null,
    current_version: {
      id: `${id}-v1`,
      template_id: id,
      version_no: 1,
      reader_mode: isSystem ? 'biotime' : 'generic',
      source_kind: isSystem ? 'biotime_export' : 'csv_upload',
      file_type: isSystem ? 'xlsx' : 'csv',
      delimiter: isSystem ? null : ',',
      has_header: true,
      header_row: 1,
      sheet_name: isSystem ? 'Transaction' : null,
      sheet_index: null,
      date_format: null,
      time_format: null,
      datetime_format: 'yyyy-MM-dd HH:mm',
      mappings: [
        { source_column: 'Badge', target_field: 'raw_badge' },
        { source_column: 'Punch Time', target_field: 'punch_datetime' },
        { source_column: 'State', target_field: 'punch_state' },
      ],
      state_mapping: [
        { source_value: 'Check-In', target_state: 'check_in' },
        { source_value: 'Check-Out', target_state: 'check_out' },
      ],
      created_by: null,
      created_at: '2026-09-01T00:00:00.000Z',
    },
  }
}

function me(permissions: string[]): AuthMeResponse {
  return {
    user: { id: '01USER000000000000000T15', login: 'operator', display_name: 'مشغل' },
    realm: 'staff',
    roles: ['attendance_operator'],
    role_names_ar: ['مشغل الدوام'],
    permissions,
    scopes: [],
    field_visibility: {},
  }
}

type Call = { url: string; init: RequestInit }
let calls: Call[] = []
let rows: ImportTemplateRow[] = SYSTEM_IDS.map((id, index) => template(id, ['BioTime', 'FILO', 'CSV الحالي'][index] ?? `نظامي ${index + 1}`))
let permissions = ['attendance.import_template.read']
let fetchMock: ReturnType<typeof vi.fn>

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T15.path]}><T15ImportTemplates screen={T15} /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  calls = []
  rows = SYSTEM_IDS.map((id, index) => template(id, ['BioTime', 'FILO', 'CSV الحالي'][index] ?? `نظامي ${index + 1}`))
  permissions = ['attendance.import_template.read']
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    const path = url.replace('/api', '')
    if (path.startsWith('/auth/me')) return Promise.resolve(json(me(permissions)))
    if (path.startsWith('/import-templates') && (init.method ?? 'GET') === 'GET' && path.endsWith('/sample')) {
      return Promise.resolve(new Response(new Blob(['Badge,Punch Time,State\nA-100,2026-09-01 08:00,Check-In\n'], { type: 'text/csv' }), {
        status: 200,
        headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="sample.csv"' },
      }))
    }
    if (path.startsWith('/import-templates') && (init.method ?? 'GET') === 'GET') {
      return Promise.resolve(json({ rows, total_row_count: rows.length } satisfies ImportTemplateListResponse))
    }
    if (path === '/import-templates/inspect-sample') {
      return Promise.resolve(json({
        sheet_name: null,
        columns: [
          { source_column: 'Badge', sample_values: ['A-100'] },
          { source_column: 'Punch Time', sample_values: ['2026-09-01 08:00'] },
          { source_column: 'State', sample_values: ['Check-In'] },
        ],
        rows: [{ Badge: 'A-100', 'Punch Time': '2026-09-01 08:00', State: 'Check-In' }],
      }))
    }
    if (path === '/import-templates' && init.method === 'POST') {
      return Promise.resolve(json(template('01CUSTOMTEMPLATE000000001', 'قالب مخصص جديد', false)))
    }
    if (/^\/import-templates\/[^/]+$/.test(path) && init.method === 'PATCH') {
      return Promise.resolve(json(template('01CUSTOMTEMPLATE000000001', 'قالب مخصص معدل', false)))
    }
    if (/^\/import-templates\/[^/]+\/archive$/.test(path) && init.method === 'POST') {
      return Promise.resolve(json({ ...template('01CUSTOMTEMPLATE000000001', 'قالب مخصص', false), status: 'archived' }))
    }
    return Promise.resolve(json({ code: 'NoRouteInT15', message_ar: 'لا يوجد رد', message_en: 'no route' }, 501))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('T-15 list and permissions', () => {
  it('lists the three built-in templates with system badges and hides mutations for read-only users', async () => {
    mount()
    expect(await screen.findByText('BioTime')).toBeTruthy()
    expect(screen.getByText('FILO')).toBeTruthy()
    expect(screen.getByText('CSV الحالي')).toBeTruthy()
    expect(screen.getAllByText('نظامي')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'قالب جديد' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'تعديل' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'أرشفة' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'تنزيل نموذج' })).toHaveLength(3)
  })
})

describe('T-15 typed editor writes', () => {
  it('creates a custom template with typed fields and mapping arrays, never a JSON editor', async () => {
    permissions = ['attendance.import_template.read', 'attendance.import_template.manage']
    rows = []
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'قالب جديد' }))
    const name = screen.getAllByRole('textbox')[0] as HTMLInputElement
    fireEvent.change(name, { target: { value: 'قالب المصنع' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ القالب' }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/import-templates') && call.init.method === 'POST')).toBe(true))
    const call = calls.find((candidate) => candidate.url.endsWith('/import-templates') && candidate.init.method === 'POST')!
    expect(call.init.body).toBeTruthy()
    expect(typeof call.init.body).toBe('string')
    const body = JSON.parse(String(call.init.body)) as Record<string, unknown>
    expect(body.name).toBe('قالب المصنع')
    expect(Array.isArray(body.mappings)).toBe(true)
    expect(Array.isArray(body.state_mapping)).toBe(true)
    expect(screen.queryByRole('textbox', { name: /JSON/i })).toBeNull()
  })

  it('shows the new-version note and PATCHes an edited custom template', async () => {
    permissions = ['attendance.import_template.read', 'attendance.import_template.manage']
    rows = [template('01CUSTOMTEMPLATE000000001', 'قالب مخصص', false)]
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'تعديل' }))
    expect(screen.getByText('الحفظ ينشئ إصداراً جديداً؛ الدفعات السابقة تبقى على إصدارها.')).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue('قالب مخصص'), { target: { value: 'قالب مخصص v2' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ القالب' }))
    await waitFor(() => expect(calls.some((call) => call.init.method === 'PATCH' && call.url.includes('/import-templates/01CUSTOMTEMPLATE'))).toBe(true))
    const call = calls.find((candidate) => candidate.init.method === 'PATCH')!
    const body = JSON.parse(String(call.init.body)) as Record<string, unknown>
    expect(body.name).toBe('قالب مخصص v2')
    expect(Array.isArray(body.mappings)).toBe(true)
  })

  it('archives a custom template and downloads a sample from the template URL', async () => {
    permissions = ['attendance.import_template.read', 'attendance.import_template.manage']
    rows = [template('01CUSTOMTEMPLATE000000001', 'قالب مخصص', false)]
    mount()
    await screen.findByText('قالب مخصص')
    fireEvent.click(screen.getByRole('button', { name: 'تنزيل نموذج' }))
    await waitFor(() => expect(calls.some((call) => call.url.includes('/import-templates/01CUSTOMTEMPLATE000000001/sample'))).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'أرشفة' }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/archive') && call.init.method === 'POST')).toBe(true))
  })

  it('discovers sample columns through the inspection endpoint and exposes them to mapping selects', async () => {
    permissions = ['attendance.import_template.read', 'attendance.import_template.manage']
    rows = []
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'قالب جديد' }))
    const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const file = new File(['Badge,Punch Time,State\nA-100,2026-09-01 08:00,Check-In'], 'sample.csv', { type: 'text/csv' })
    fireEvent.change(picker, { target: { files: [file] } })
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/import-templates/inspect-sample'))).toBe(true))
    await waitFor(() => expect(document.querySelector('datalist option[value="Badge"]')).not.toBeNull())
    expect(screen.getByText(/تم اكتشاف 3 عمود/)).toBeTruthy()
  })
})
