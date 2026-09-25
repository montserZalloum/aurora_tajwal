import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import {
  reportPreviewResponseSchema, reportTemplateRowSchema, semanticFieldsResponseSchema,
} from '@tajwal/contracts'
import RP1ReportDesigner from '../../src/pages/portal/RP1ReportDesigner'
import { SCREENS } from '../../src/nav/screens'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:28`; spec §5 RP-1 and §2.1–2.3;
 * P8-RULINGS R-10/A-15 (in-file fetch stub), round-1 review item 49, PD-164. The server
 * fixtures use contract Zod schemas; preview count is capped by spec §2.3 at 200, `unfiltered_row_count` feeds
 * the amber callout, hidden fields are absent, and ratio totals are disabled. Owed by P8-T13.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP1ReportDesigner.tsx')
const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const fields = semanticFieldsResponseSchema.parse({
  rows: [
    { id: ID, root: 'payslip', key: 'net', label_ar: 'الصافي', label_en: 'Net', data_type: 'money', measure: true, summable: true, source_expr: 'net', visibility_entity: null, visibility_field: null, scope_kind: null, enum_source: null, sort_order: 1, deprecated_at: null },
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', root: 'payslip', key: 'overtime_pay_percent', label_ar: 'نسبة الإضافي %', label_en: 'Overtime ratio', data_type: 'ratio', measure: true, summable: false, source_expr: 'overtime_pay_percent', visibility_entity: null, visibility_field: null, scope_kind: null, enum_source: null, sort_order: 2, deprecated_at: null },
  ], total_row_count: 2,
})
const preview = reportPreviewResponseSchema.parse({
  rows: [{ name: 'عمر السكري — 82308', net: '857.2600' }],
  totals: { net: { value: '1714.5200', row_count: 2 } }, total_row_count: 2, unfiltered_row_count: 4,
})
const unfilteredPreview = reportPreviewResponseSchema.parse({
  rows: [{ name: 'عمر السكري — 82308', net: '857.2600' }],
  totals: { net: { value: '1714.5200', row_count: 2 } }, total_row_count: 2, unfiltered_row_count: 2,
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

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RP-1 report designer', () => {
  it('uses server fields and preview totals/counts; hidden fields never render and ratio totals stay disabled', async () => {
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
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls.some((url) => url.includes('/semantic-fields'))).toBe(true)
    expect(urls.some((url) => url.includes('/preview'))).toBe(true)
    expect(screen.queryByText('national_id')).not.toBeInTheDocument()
    expect(screen.queryByText('الرقم الوطني')).not.toBeInTheDocument()
    expect(await screen.findByText('857.2600')).toBeInTheDocument()
    expect(await screen.findByText('1714.5200')).toBeInTheDocument()
    expect(screen.getByText('1714.5200')).not.toBe(screen.getByText('857.2600'))
    const amberCallout = document.querySelector('.bg-amber-50')
    expect(amberCallout).toBeInTheDocument()
    expect(amberCallout).toHaveTextContent(/2.*4/)

    fireEvent.click(screen.getByRole('button', { name: 'الإجماليات' }))
    const totalsRatio = screen.getByRole('checkbox', { name: 'نسبة الإضافي %' })
    expect(totalsRatio).toBeDisabled()
    expect(totalsRatio).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'الحقول الدلالية' }))
    expect(screen.getByRole('checkbox', { name: 'نسبة الإضافي %' })).toBeEnabled()

    const callsBeforeUnfilteredPreview = fetchMock.mock.calls.length
    response = unfilteredPreview
    cleanup()
    renderPage()
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeUnfilteredPreview))
    await screen.findByText('1714.5200')
    expect(document.querySelector('.bg-amber-50')).not.toBeInTheDocument()
  })

  it('saves a draft, publishes it, and forks a new version through API requests', async () => {
    const template = reportTemplateRowSchema.parse({
      id: ID, legal_entity_id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', key: 'authored_1', name_ar: 'تقرير جديد',
      kind: 'authored', root: 'payslip', definition: { columns: ['net'], filters: null, group_by: [], totals: ['net'], sort: [], params: [] },
      layout: null, version: 1, status: 'draft', owner_id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
      created_at: '2026-09-25T08:00:00.000Z', published_at: null, superseded_by: null, review_state: 'reviewed',
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/semantic-fields')) return reply(fields)
      if (url.includes('/preview')) return reply(preview)
      return reply(template)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: /حفظ كقالب/ }))
    fireEvent.change(screen.getByPlaceholderText(/مثال: ربحية العقد/), { target: { value: 'تقرير جديد' } })
    fireEvent.click(screen.getByRole('button', { name: /^حفظ$/ }))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2))
    fireEvent.click(screen.getByRole('button', { name: /نشر/ }))
    fireEvent.click(screen.getByRole('button', { name: /نسخ|تفريع/ }))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(4))
    const calls = fetchMock.mock.calls.map(([input, init]) => ({ url: String(input), method: init?.method ?? 'GET' }))
    expect(calls.some(({ url, method }) => url.includes('/report-templates') && method === 'POST')).toBe(true)
    expect(calls.some(({ url }) => url.includes('/publish'))).toBe(true)
    expect(calls.some(({ url }) => url.includes('/fork'))).toBe(true)
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
