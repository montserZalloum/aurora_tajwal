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
 * P8-RULINGS A-10/A-15, round-1 review item 39, and R-15/PD-164. RP-3 is read-only; filters become request
 * params; MIG-UNEXPLAINED is excluded from the reasoned share; chase rows link to E-9's
 * migrated-overrides panel; the prototype edit modal is removed. Owed by P8-T11/T15.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP3Exceptions.tsx')
const response = fixedReportResultSchema.parse({
  rows: [
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', kind: 'applied', delta: '-142.7400', reason_code: 'P8-REPORTING-REASON', note: null, domain: 'migration' },
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', kind: 'reversal', delta: '142.7400', reason_code: 'P8-REPORTING-REASON', note: null, domain: 'migration' },
    { id: '01ARZ3NDEKTSV4RRFFQ69G5FAX', kind: 'applied', delta: '-100.0000', reason_code: 'MIG-UNEXPLAINED', note: 'متابعة مطلوبة', domain: 'migration' },
  ], totals: { delta: { value: '-100.0000', row_count: 3 } }, total_row_count: 3, unfiltered_row_count: 3,
  kpis: { total_row_count: '3', reasoned_count: '2', unreasoned_count: '1', reasoned_percent: '66.67' },
})
function reply(body: unknown): Response { return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) }
function screenDef() { const value = SCREENS.find((entry) => entry.id === 'RP-3'); if (!value) throw new Error('RP-3 missing'); return value }
function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><MemoryRouter><RP3Exceptions screen={screenDef()} /></MemoryRouter></QueryClientProvider>) }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RP-3 exceptions ledger', () => {
  it('maps the unexplained filter to endpoint params and renders the server reasoned share', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => reply(response))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'NONE' } })
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('/reports/exceptions-ledger'))
    const request = new URL(String(fetchMock.mock.calls.at(-1)?.[0]), 'http://app.test')
    expect(request.searchParams.get('unexplained')).toBe('true')
    expect(screen.getByText('66.67')).toBeInTheDocument()
  })

  it('is read-only and sends a chase-list link to E-9 migrated overrides without an edit modal', async () => {
    const calls: { method: string; url: string }[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input) })
      return reply(response)
    }))
    renderPage()
    await waitFor(() => expect(screen.getByRole('link', { name: /تجاوز|ترحيل/ })).toBeInTheDocument())
    expect(screen.getByRole('link', { name: /تجاوز|ترحيل/ })).toHaveAttribute('href', '/employee/opening-balances?panel=migrated-overrides')
    expect(screen.queryByRole('dialog', { name: /تعديل/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /توثيق السبب|تعديل/ })).not.toBeInTheDocument()
    expect(calls.every(({ method }) => ['GET', 'HEAD'].includes(method.toUpperCase()))).toBe(true)
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
