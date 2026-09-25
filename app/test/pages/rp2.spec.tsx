import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { reportRowsPageResponseSchema, reportRunEnqueueResponseSchema, reportRunRowSchema, reportScheduleRowSchema, reportTemplateRowSchema } from '@tajwal/contracts'
import RP2ReportRunner from '../../src/pages/portal/RP2ReportRunner'
import { SCREENS } from '../../src/nav/screens'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:28`; spec §5 RP-2, §2.3 (186–190);
 * R-2/A-2/A-15 row 25, round-1 review item 49, and R-15/PD-164.
 * Catalog badges are server `review_state`; run progress is polled (no EventSource),
 * rows carry repeated totals, exports link to API paths, and schedules explain there is
 * no email transport. Owed by P8-T14. Page-local totals are forbidden by the grep gate.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP2ReportRunner.tsx')
const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const template = reportTemplateRowSchema.parse({
  id: ID, legal_entity_id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', key: 'profitability', name_ar: 'تحليل الربحية',
  kind: 'fixed', root: 'fixed:profitability', definition: { columns: ['margin'], filters: null, group_by: [], totals: ['margin'], sort: [], params: [] },
  layout: null, version: 1, status: 'published', owner_id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
  created_at: '2026-09-25T08:00:00.000Z', published_at: '2026-09-25T08:00:00.000Z', superseded_by: null, review_state: 'unreviewed',
})
const awaitingTemplate = reportTemplateRowSchema.parse({
  ...template, id: '01ARZ3NDEKTSV4RRFFQ69G5FBB', key: 'payslip_statement',
  name_ar: 'كشف الرواتب', root: 'fixed:payslip_statement', review_state: 'awaiting_customer_layout',
})
const run = reportRunRowSchema.parse({
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAY', template_id: ID, template_version: 1, legal_entity_id: template.legal_entity_id,
  requested_by: template.owner_id, trigger: 'manual', schedule_id: null, period_ref: '2026-08', params: {},
  scope_snapshot: {
    principal: { userAccountId: template.owner_id, realm: 'staff', roles: ['payroll_accountant'],
      permissions: ['reporting.report.run', 'payroll.payslip.read'], legalEntityId: template.legal_entity_id },
    scopes: [{ kind: 'legal_entity', ref: template.legal_entity_id }], fieldVisibility: {}, asOf: '2026-09-25',
  }, queued_at: '2026-09-25T08:00:00.000Z',
  started_at: '2026-09-25T08:00:01.000Z', finished_at: null, status: 'running', row_count: null,
  totals: null, error: null, export_keys: null, trace_id: null,
})
const rows = reportRowsPageResponseSchema.parse({
  rows: [{ person_name_ar: 'عمر السكري — 82308', margin: '857.2600' }], page: 1, size: 1,
  total_row_count: 2, totals: { margin: { value: '1714.5200', row_count: 2 } },
})
const succeededRun = reportRunRowSchema.parse({
  ...run, status: 'succeeded', finished_at: '2026-09-25T08:00:02.000Z', row_count: 2,
  totals: { margin: { value: '1714.5200', row_count: 2 } },
  export_keys: { xlsx: 'report-runs/01ARZ3NDEKTSV4RRFFQ69G5FAY.xlsx', pdf: 'report-runs/01ARZ3NDEKTSV4RRFFQ69G5FAY.pdf' },
})
const schedule = reportScheduleRowSchema.parse({
  id: '01ARZ3NDEKTSV4RRFFQ69G5FBA', template_id: ID, legal_entity_id: template.legal_entity_id,
  cadence: 'monthly_on_close', anchor_time: '09:00', anchor_day: null, params: {}, recipients: [template.owner_id],
  active: true, next_run_at: '2026-09-30T06:00:00.000Z', last_run_id: null, created_by: template.owner_id,
  created_at: '2026-09-25T08:00:00.000Z', paused_by: null,
})

function reply(body: unknown): Response { return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) }
function screenDef() { const value = SCREENS.find((entry) => entry.id === 'RP-2'); if (!value) throw new Error('RP-2 missing'); return value }
function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><MemoryRouter><RP2ReportRunner screen={screenDef()} /></MemoryRouter></QueryClientProvider>) }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RP-2 report runner', () => {
  it('loads review-state catalog, polls a run, pages rows with totals, and links to API exports without EventSource', async () => {
    let runPolls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/report-templates')) return reply({ rows: [template, awaitingTemplate], total_row_count: 2 })
      if (url.includes('/report-schedules')) return reply({ rows: [schedule], total_row_count: 1 })
      if (method === 'POST' && url.includes('/report-runs')) return reply(reportRunEnqueueResponseSchema.parse({ run_id: run.id }))
      if (url.includes('/report-runs/') && url.includes('/rows')) return reply(rows)
      if (url.includes('/report-runs/')) { runPolls += 1; return reply(runPolls === 1 ? run : succeededRun) }
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/report-templates'))).toBe(true)
    expect(screen.queryByText('unreviewed')).not.toBeInTheDocument()
    const unreviewedBadge = await screen.findByText('غير مراجَع')
    expect(unreviewedBadge).toHaveClass('bg-amber-100')
    const awaitingBadge = screen.getByText('بانتظار تخطيط العميل')
    expect(awaitingBadge).toHaveClass('bg-slate-100')
    fireEvent.click(screen.getByRole('button', { name: /تحليل الربحية/ }))
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }))
    await waitFor(() => expect(runPolls).toBeGreaterThan(1), { timeout: 10_000 })
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/report-runs/') && !String(input).includes('/rows'))).toBe(true)
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/report-runs/') && String(input).includes('/rows?page=1'))).toBe(true)
    expect(await screen.findByText('857.2600')).toBeInTheDocument()
    expect(screen.getByText('1714.5200')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Excel|xlsx/i })).toHaveAttribute('href', expect.stringMatching(/\/api\/report-runs\/.*\/export\/xlsx/))
    expect(screen.getByRole('link', { name: /PDF/i })).toHaveAttribute('href', expect.stringMatching(/\/api\/report-runs\/.*\/export\/pdf/))
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/EventSource/)
    const pollsAtSuccess = runPolls
    // Wait longer than one expected poll interval so a still-active poller cannot pass early.
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    expect(runPolls).toBe(pollsAtSuccess)
  })

  it('loads schedules and keeps the in-system no-email callout visible', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => reply({ rows: [schedule], total_row_count: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: /الجدولة/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/report-schedules'))).toBe(true))
    expect(screen.getByText(/لا.*بريد|no email/i)).toBeInTheDocument()
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
