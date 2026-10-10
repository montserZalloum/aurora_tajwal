import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { fixedReportResultSchema } from '@tajwal/contracts'
import RP3Exceptions from '../../src/pages/portal/RP3Exceptions'
import { SCREENS } from '../../src/nav/screens'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:23,28`; spec §5 RP-3 / §2.4 (203);
 * P8-RULINGS A-10/A-15/A-24, W2-15/W2-17, W3-6, round-1 review items 39 and 1–10. RP-3 is
 * read-only; filters map to request params; MIG-UNEXPLAINED is excluded from the reasoned
 * share server-side; the chase list is its own `unexplained=true` query and its count is the
 * server's; the runner resolves the person/actor names and RP-3 never renders a raw ULID.
 * Owed by P8-T11/T15.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP3Exceptions.tsx')
const PERSON_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const ACTOR_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW'
const SITE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAX'
const REASON_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAY'
const MIG_REASON_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAZ'
const CORPUS_REASON_ID = '01ARZ3NDEKTSV4RRFFQ69G5FBE'
const CORPUS_REASON_NAME = 'خلية يدوية من ملف العميل'
const ULID = /[0-9A-HJKMNP-TV-Z]{26}/

const LEDGER_ROWS = [
  { id: '01ARZ3NDEKTSV4RRFFQ69G5FBA', kind: 'applied', delta: '-142.7400', reason_code: 'استقطاع إداري', reason_code_id: REASON_ID, person_id: PERSON_ID, person_name_ar: 'عمر السكري', actor_id: ACTOR_ID, actor_name: 'محاسب الرواتب', site_id: SITE_ID, at: '2026-08-14T09:01:00.000Z', note: null },
  { id: '01ARZ3NDEKTSV4RRFFQ69G5FBB', kind: 'reversal', delta: '142.7400', reason_code: 'استقطاع إداري', reason_code_id: REASON_ID, person_id: PERSON_ID, person_name_ar: 'عمر السكري', actor_id: ACTOR_ID, actor_name: 'محاسب الرواتب', site_id: SITE_ID, at: '2026-08-15T09:00:00.000Z', note: null },
  { id: '01ARZ3NDEKTSV4RRFFQ69G5FBC', kind: 'applied', delta: '-100.0000', reason_code: 'تجاوز قائم بلا تفسير موثق', unexplained: true, reason_code_id: MIG_REASON_ID, person_id: PERSON_ID, person_name_ar: 'موظف التقارير 2', actor_id: ACTOR_ID, actor_name: 'محاسب الرواتب', site_id: SITE_ID, at: '2026-08-16T09:01:00.000Z', note: 'متابعة مطلوبة' },
]
const ledgerResponse = fixedReportResultSchema.parse({
  rows: LEDGER_ROWS, totals: {}, total_row_count: 3, unfiltered_row_count: 3,
  kpis: { total_row_count: '3', reasoned_count: '2', unreasoned_count: '1', reasoned_percent: '66.67' },
})
const chaseResponse = fixedReportResultSchema.parse({
  rows: [LEDGER_ROWS[2]], totals: {}, total_row_count: 7, unfiltered_row_count: 7,
  kpis: { total_row_count: '7', reasoned_count: '0', unreasoned_count: '7', reasoned_percent: '0.00' },
})
const reasonCodes = { rows: [
  { id: REASON_ID, domain: 'payroll', system_key: null, name_ar: 'استقطاع إداري' },
  { id: MIG_REASON_ID, domain: 'migration', system_key: 'migration.unexplained', name_ar: 'تجاوز بلا تفسير' },
  { id: CORPUS_REASON_ID, domain: 'payroll', system_key: null, name_ar: CORPUS_REASON_NAME },
], total_row_count: 3, totals: {} }
const sites = { rows: [{ id: SITE_ID, name_ar: 'موقع الرياض' }], total_row_count: 1, totals: {} }
const me = { user: { id: '01ARZ3NDEKTSV4RRFFQ69G5FBD', login: 'auditor', display_name: 'مدقق' }, realm: 'staff', roles: [], permissions: ['payroll.opening_balance.manage'], scopes: [], field_visibility: {} }

function reply(body: unknown): Response { return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) }
function errorReply(status: number, body: unknown): Response { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }) }
function screenDef() { const value = SCREENS.find((entry) => entry.id === 'RP-3'); if (!value) throw new Error('RP-3 missing'); return value }
function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><MemoryRouter><RP3Exceptions screen={screenDef()} /></MemoryRouter></QueryClientProvider>) }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function baseFetch(ledgerCalls: string[], ledger: unknown = ledgerResponse) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/auth/me')) return reply(me)
    if (url.includes('/reason-codes')) return reply(reasonCodes)
    if (url.includes('/sites')) return reply(sites)
    if (url.includes('/reports/exceptions-ledger')) {
      ledgerCalls.push(url)
      const unexplained = new URL(url, 'http://app.test').searchParams.get('unexplained') === 'true'
      return reply(unexplained ? chaseResponse : ledger)
    }
    return reply({ rows: [], total_row_count: 0, totals: {} })
  })
}
function param(call: string, key: string): string | null {
  return new URL(call, 'http://app.test').searchParams.get(key)
}

describe('RP-3 exceptions ledger', () => {
  it('renders the server-provided manual-cell reason name without a key', async () => {
    vi.stubGlobal('fetch', baseFetch([]))
    renderPage()
    expect(await screen.findByRole('option', { name: CORPUS_REASON_NAME })).toHaveTextContent(CORPUS_REASON_NAME)
    expect(screen.queryByRole('option', { name: /corpus_manual_cell/ })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('corpus_manual_cell')
  })

  it('sends every filter to the ledger endpoint and renders the server reasoned share', async () => {
    const ledgerCalls: string[] = []
    vi.stubGlobal('fetch', baseFetch(ledgerCalls))
    renderPage()
    await waitFor(() => expect(ledgerCalls.length).toBeGreaterThan(0))
    expect(await screen.findByText('66.67')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('الفاعل'), { target: { value: ACTOR_ID } })
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'actor') === ACTOR_ID)).toBe(true))
    fireEvent.change(screen.getByLabelText('الموقع'), { target: { value: SITE_ID } })
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'site') === SITE_ID)).toBe(true))
    fireEvent.change(screen.getByLabelText('الفترة'), { target: { value: '2026-08' } })
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'period') === '2026-08')).toBe(true))
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: REASON_ID } })
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'reason') === REASON_ID && param(call, 'unexplained') === null)).toBe(true))
    fireEvent.change(screen.getByLabelText('النطاق'), { target: { value: 'payroll' } })
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'domain') === 'payroll')).toBe(true))
  })

  it('fetches the chase list from its own unexplained query and uses the server count', async () => {
    const ledgerCalls: string[] = []
    const calls: { method: string; url: string }[] = []
    const mock = baseFetch(ledgerCalls)
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input) })
      return mock(input)
    }))
    renderPage()
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'unexplained') === 'true')).toBe(true))
    expect(await screen.findByTestId('rp3-chase-count')).toHaveTextContent('7')
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'NONE' } })
    await waitFor(() => expect(ledgerCalls.some((call) => param(call, 'unexplained') === 'true')).toBe(true))
    const link = await screen.findByRole('link', { name: 'تجاوزات مرحّلة' })
    expect(link).toHaveAttribute('href', '/employee/opening-balances?panel=migrated-overrides')
    expect(screen.queryByRole('dialog', { name: /تعديل/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /توثيق السبب|تعديل/ })).not.toBeInTheDocument()
    expect(calls.every(({ method }) => ['GET', 'HEAD'].includes(method.toUpperCase()))).toBe(true)
  })

  it('renders the resolved names and never a raw ULID', async () => {
    const ledgerCalls: string[] = []
    vi.stubGlobal('fetch', baseFetch(ledgerCalls))
    renderPage()
    await waitFor(() => expect(ledgerCalls.length).toBeGreaterThan(0))
    expect((await screen.findAllByText('موظف التقارير 2')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('محاسب الرواتب').length).toBeGreaterThan(0)
    expect(screen.getAllByText('تجاوز بلا تفسير').length).toBeGreaterThan(0)
    expect(ULID.test(document.body.textContent ?? '')).toBe(false)
  })

  it('shows an Arabic error state instead of stale KPIs', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/me')) return reply(me)
      if (url.includes('/reason-codes')) return reply(reasonCodes)
      if (url.includes('/sites')) return reply(sites)
      if (url.includes('/reports/exceptions-ledger')) {
        return errorReply(403, { code: 'Forbidden', message_ar: 'لا تملك صلاحية قراءة سجل الاستثناءات' })
      }
      return reply({ rows: [], total_row_count: 0, totals: {} })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    expect(await screen.findByText('لا تملك صلاحية قراءة سجل الاستثناءات')).toBeInTheDocument()
    expect(screen.queryByText('66.67')).not.toBeInTheDocument()
  })

  it('renders the migrated-override chase action as plain text without the opening-balance permission', async () => {
    const ledgerCalls: string[] = []
    const mock = baseFetch(ledgerCalls)
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/me')) return reply({ ...me, permissions: [] })
      return mock(input)
    }))
    renderPage()
    expect(await screen.findByText('تجاوز مرحّل بلا تفسير')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'تجاوزات مرحّلة' })).toBeNull()
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
