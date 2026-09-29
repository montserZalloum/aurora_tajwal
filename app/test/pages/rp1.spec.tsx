import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import {
  reportPreviewResponseSchema, reportTemplateRowSchema, semanticFieldsResponseSchema,
} from '@tajwal/contracts'
import RP1ReportDesigner from '../../src/pages/portal/RP1ReportDesigner'
import { TESTIDS, optionTestId } from '../../src/testids'
import { SCREENS } from '../../src/nav/screens'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:28`; spec §5 RP-1 and §2.1–2.3;
 * P8-RULINGS R-10/A-15/W3-1/W3-2/W3-3/W3-4, round-1 review items 49, PD-164. The server
 * fixtures use contract Zod schemas; preview count is capped by spec §2.3 at 200,
 * `unfiltered_row_count` feeds the amber callout, hidden fields are absent, masked and
 * ratio fields are refused in totals, and the page never sums (the gate greps). Owed by P8-T13.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP1ReportDesigner.tsx')
const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const FORK_ID = '01ARZ3NDEKTSV4RRFFQ69G5FZZ'
const fields = semanticFieldsResponseSchema.parse({
  rows: [
    { id: ID, root: 'payslip', key: 'net', label_ar: 'الصافي', label_en: 'Net', data_type: 'money', measure: true, summable: true, source_expr: 'net', visibility_entity: null, visibility_field: null, scope_kind: null, enum_source: null, sort_order: 1, deprecated_at: null, visibility: 'visible' },
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', root: 'payslip', key: 'overtime_pay_percent', label_ar: 'نسبة الإضافي %', label_en: 'Overtime ratio', data_type: 'ratio', measure: true, summable: false, source_expr: 'overtime_pay_percent', visibility_entity: null, visibility_field: null, scope_kind: null, enum_source: null, sort_order: 2, deprecated_at: null, visibility: 'visible' },
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAX', root: 'payslip', key: 'national_id', label_ar: 'الرقم الوطني', label_en: 'National id', data_type: 'text', measure: false, summable: false, source_expr: 'national_id', visibility_entity: 'person', visibility_field: 'national_id', scope_kind: null, enum_source: null, sort_order: 3, deprecated_at: null, visibility: 'masked' },
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAY', root: 'payslip', key: 'ss_registered_wage', label_ar: 'الوعاء التأميني', label_en: 'Registered wage', data_type: 'money', measure: true, summable: true, source_expr: 'ss_registered_wage', visibility_entity: 'person', visibility_field: 'ss_registered_wage', scope_kind: null, enum_source: null, sort_order: 4, deprecated_at: null, visibility: 'masked' },
  ], total_row_count: 4,
})
const preview = reportPreviewResponseSchema.parse({
  rows: [{ name: 'عمر السكري — 82308', net: '857.2600' }],
  totals: { net: { value: '1714.5200', row_count: 2 } }, total_row_count: 2, unfiltered_row_count: 4,
})
const unfilteredPreview = reportPreviewResponseSchema.parse({
  rows: [{ name: 'عمر السكري — 82308', net: '857.2600' }],
  totals: { net: { value: '1714.5200', row_count: 2 } }, total_row_count: 2, unfiltered_row_count: 2,
})
const template = reportTemplateRowSchema.parse({
  id: ID, legal_entity_id: ID, key: 'authored_1', name_ar: 'تقرير جديد',
  kind: 'authored', root: 'payslip', definition: { columns: ['net'], filters: null, group_by: [], totals: ['net'], sort: [], params: [] },
  layout: null, version: 1, status: 'draft', owner_id: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
  created_at: '2026-09-25T08:00:00.000Z', published_at: null, superseded_by: null, review_state: 'reviewed',
})

function reply(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}
function screenDef() {
  const screen = SCREENS.find((entry) => entry.id === 'RP-1')
  if (!screen) throw new Error('RP-1 is missing from the screen registry')
  return screen
}
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter><RP1ReportDesigner screen={screenDef()} /></MemoryRouter></QueryClientProvider>)
}
function bodyOf(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RP-1 report designer', () => {
  it('uses server fields and preview totals/counts; hidden fields never render and ratio/masked totals stay disabled', async () => {
    let response = preview
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) return reply(response)
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(document.body.textContent).not.toMatch(/Crystal Reports|§\s*5\.9|FR-BIL-7/)
    const urls = (): string[] => fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls().some((url) => url.includes('/semantic-fields'))).toBe(true)
    await waitFor(() => expect(urls().some((url) => url.includes('/preview'))).toBe(true))
    // A field the server never sent (hidden) is absent; a masked one is present.
    expect(screen.queryByText('salary')).not.toBeInTheDocument()
    expect(screen.queryByText('الراتب الأساسي')).not.toBeInTheDocument()
    expect(await screen.findByText('857.2600')).toBeInTheDocument()
    expect(await screen.findByText('1,714.5200')).toBeInTheDocument()
    expect(screen.getByText('1,714.5200')).not.toBe(screen.getByText('857.2600'))
    const amberCallout = screen.getByTestId(TESTIDS.rp1.filteredCallout)
    expect(amberCallout).toBeInTheDocument()
    expect(amberCallout).toHaveTextContent(/2.*4/)

    // W3-4: a masked field is a column but is refused in totals and filters.
    expect(screen.getByTestId(TESTIDS.rp1.field('national_id'))).toBeEnabled()
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp1.tabs, 'totals')))
    const ratioTotal = screen.getByTestId(TESTIDS.rp1.total('overtime_pay_percent'))
    expect(ratioTotal).toBeDisabled()
    expect(screen.getByTestId(TESTIDS.rp1.total('overtime_pay_percent'))).not.toBeChecked()
    expect(screen.getByTestId(TESTIDS.rp1.total('ss_registered_wage'))).toBeDisabled()
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp1.tabs, 'filters')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.addGroup))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.addCondition))
    expect(within(screen.getByTestId(TESTIDS.rp1.filterField(0, 0))).getByRole('option', { name: /الرقم الوطني/ })).toBeDisabled()
    expect(within(screen.getByTestId(TESTIDS.rp1.filterField(0, 0))).getByRole('option', { name: /الوعاء التأميني/ })).toBeDisabled()
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp1.tabs, 'fields')))
    expect(screen.getByTestId(TESTIDS.rp1.field('overtime_pay_percent'))).toBeEnabled()

    const callsBeforeUnfilteredPreview = fetchMock.mock.calls.length
    response = unfilteredPreview
    cleanup()
    renderPage()
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeUnfilteredPreview))
    await screen.findByText('1,714.5200')
    expect(screen.queryByTestId(TESTIDS.rp1.filteredCallout)).not.toBeInTheDocument()
  })

  it('posts the A-21 two-valued filter tree in the preview body', async () => {
    const previewBodies: Record<string, unknown>[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) { previewBodies.push(bodyOf(init)); return reply(preview) }
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp1.tabs, 'filters')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.addGroup))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.addCondition))
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.filterField(0, 0)), { target: { value: 'net' } })
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.filterValue(0, 0)), { target: { value: '1000' } })
    await waitFor(() => {
      expect(previewBodies.some((body) => (body.definition as { filters?: unknown } | undefined)?.filters != null)).toBe(true)
    }, { timeout: 5_000 })
    const withFilter = previewBodies.find((body) => {
      const definition = body.definition as { filters?: unknown } | undefined
      return definition?.filters != null
    })
    expect((withFilter?.definition as { filters: unknown }).filters).toEqual({
      all: [{ field: 'net', op: 'eq', value: '1000' }],
    })
  })

  it('saves a draft with POST, updates it with PUT, then publishes and forks that id', async () => {
    const calls: { method: string; url: string; body: Record<string, unknown> }[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) return reply(preview)
      calls.push({ method, url, body: bodyOf(init) })
      if (url.endsWith('/publish')) return reply({ ...template, status: 'published', published_at: '2026-09-25T09:00:00.000Z' })
      if (url.endsWith('/fork')) return reply({ ...template, id: FORK_ID, version: 2, status: 'draft' })
      if (method === 'PUT') {
        const body = bodyOf(init)
        return reply({ ...template, name_ar: String(body.name_ar), definition: body.definition })
      }
      return reply(template)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    fireEvent.click(screen.getByTestId(TESTIDS.rp1.save))
    const saveDialog = await screen.findByTestId('dialog-save-report-template')
    expect(saveDialog.textContent).not.toMatch(/§\s*5\.9|FR-BIL-7/)
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.templateName), { target: { value: 'تقرير جديد' } })
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.confirmSave))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/report-templates'))).toBe(true))

    // A draft now exists: editing it and pressing Save must PUT, not POST again.
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp1.tabs, 'fields')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.field('overtime_pay_percent')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.save))
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT')).toBe(true))
    const put = calls.find((call) => call.method === 'PUT')!
    expect(put.url).toContain(`/report-templates/${ID}`)
    expect((put.body.definition as { columns: string[] }).columns).toContain('overtime_pay_percent')

    fireEvent.click(screen.getByTestId(TESTIDS.rp1.publish))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.includes(`/report-templates/${ID}/publish`))).toBe(true))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.fork))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.includes(`/report-templates/${ID}/fork`))).toBe(true))
  })

  it('debounces several quick keystrokes into a single preview request', async () => {
    let previewCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) { previewCalls += 1; return reply(preview) }
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(previewCalls).toBeGreaterThanOrEqual(1))
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp1.tabs, 'filters')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.addGroup))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.addCondition))
    const before = previewCalls
    // Keystrokes spaced INSIDE the debounce window: a 400 ms debounce folds them into
    // one request; without it each keystroke is its own audited preview.
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.filterValue(0, 0)), { target: { value: '1' } })
    await new Promise((resolve) => setTimeout(resolve, 60))
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.filterValue(0, 0)), { target: { value: '12' } })
    await new Promise((resolve) => setTimeout(resolve, 60))
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.filterValue(0, 0)), { target: { value: '123' } })
    await waitFor(() => expect(previewCalls).toBeGreaterThan(before), { timeout: 3_000 })
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(previewCalls - before).toBe(1)
  })

  it('PUTs the on-screen definition before publishing when there are unsaved edits', async () => {
    const calls: { method: string; url: string }[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) return reply(preview)
      calls.push({ method, url })
      if (url.endsWith('/publish')) return reply({ ...template, status: 'published', published_at: '2026-09-25T09:00:00.000Z' })
      if (method === 'PUT') { const body = bodyOf(init); return reply({ ...template, name_ar: String(body.name_ar), definition: body.definition }) }
      return reply(template)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.save))
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.templateName), { target: { value: 'تقرير جديد' } })
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.confirmSave))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/report-templates'))).toBe(true))

    // Edit without saving, then publish: the PUT must land before the publish POST.
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.field('overtime_pay_percent')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.publish))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.includes('/publish'))).toBe(true))
    const putIndex = calls.findIndex((call) => call.method === 'PUT')
    const publishIndex = calls.findIndex((call) => call.method === 'POST' && call.url.includes('/publish'))
    expect(putIndex).toBeGreaterThanOrEqual(0)
    expect(publishIndex).toBeGreaterThan(putIndex)
  })

  it('saves a forked draft with PUT to the fork id', async () => {
    const calls: { method: string; url: string }[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) return reply(preview)
      calls.push({ method, url })
      if (url.endsWith('/fork')) return reply({ ...template, id: FORK_ID, version: 2, status: 'draft' })
      if (method === 'PUT') {
        const id = url.slice(url.indexOf('/report-templates/') + '/report-templates/'.length).split('/')[0]!
        const body = bodyOf(init)
        return reply({ ...template, id, name_ar: String(body.name_ar), definition: body.definition })
      }
      return reply(template)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.save))
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.templateName), { target: { value: 'تقرير جديد' } })
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.confirmSave))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/report-templates'))).toBe(true))

    fireEvent.click(screen.getByTestId(TESTIDS.rp1.fork))
    await waitFor(() => expect(calls.some((call) => call.url.includes(`/report-templates/${ID}/fork`))).toBe(true))
    // The forked draft is the current one: editing and saving PUTs to the FORK id.
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.field('overtime_pay_percent')))
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.save))
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT' && call.url.includes(`/report-templates/${FORK_ID}`))).toBe(true))
  })

  it('shows the Arabic message when publish is refused', async () => {
    const refusal = {
      code: 'ValidationFailed', message_ar: 'تعذّر نشر القالب — راجع الحقول المختارة',
      message_en: 'publish refused', details: {}, trace_id: 'test',
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) return reply(preview)
      if (url.endsWith('/publish')) return new Response(JSON.stringify(refusal), { status: 422, headers: { 'content-type': 'application/json' } })
      return reply(template)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.save))
    fireEvent.change(screen.getByTestId(TESTIDS.rp1.templateName), { target: { value: 'تقرير جديد' } })
    fireEvent.click(screen.getByTestId(TESTIDS.rp1.confirmSave))
    fireEvent.click(await screen.findByTestId(TESTIDS.rp1.publish))
    const alert = await screen.findByTestId(TESTIDS.rp1.actionError)
    expect(alert).toHaveTextContent('تعذّر نشر القالب — راجع الحقول المختارة')
    expect(alert).not.toHaveTextContent('publish refused')
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
