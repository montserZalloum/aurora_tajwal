import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import {
  reportRowsPageResponseSchema, reportRunEnqueueResponseSchema, reportRunHistoryResponseSchema,
  reportRunRowSchema, reportRunRowsQuerySchema, reportScheduleRowSchema, reportTemplatesResponseSchema, reportTemplateRowSchema,
  reportScheduleRecipientsResponseSchema, reportScheduleRequestSchema,
} from '@tajwal/contracts'
import RP2ReportRunner from '../../src/pages/portal/RP2ReportRunner'
import { TESTIDS, optionTestId } from '../../src/testids'
import { SCREENS } from '../../src/nav/screens'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:28`; spec §5 RP-2, §2.3 (186–190);
 * R-2/A-2/A-15 row 25, round-1 review item 49, W3-1/W3-2/W3-3, and R-15/PD-164.
 * Catalog badges are server `review_state`; run progress is polled (no EventSource);
 * rows carry repeated totals that stay identical across pages; exports link to API paths;
 * a failed export is shown without un-succeeding the run; schedules explain there is no
 * email transport. Owed by P8-T14. Page-local totals are forbidden by the grep gate.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP2ReportRunner.tsx')
const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const template = reportTemplateRowSchema.parse({
  id: ID, legal_entity_id: ID, key: 'profitability', name_ar: 'تحليل الربحية',
  kind: 'fixed', root: 'fixed:profitability', definition: { columns: ['margin'], filters: null, group_by: [], totals: ['margin'], sort: [], params: [] },
  layout: null, version: 1, status: 'published', owner_id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
  created_at: '2026-09-25T08:00:00.000Z', published_at: '2026-09-25T08:00:00.000Z', superseded_by: null, review_state: 'unreviewed',
})
const awaitingTemplate = reportTemplateRowSchema.parse({
  ...template, id: '01ARZ3NDEKTSV4RRFFQ69G5FBB', key: 'payslip_statement',
  name_ar: 'كشف الرواتب', root: 'fixed:payslip_statement', review_state: 'awaiting_customer_layout',
})
const templatesResponse = reportTemplatesResponseSchema.parse({ rows: [template, awaitingTemplate], total_row_count: 2 })
const run = reportRunRowSchema.parse({
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAY', template_id: ID, template_version: 1, legal_entity_id: template.legal_entity_id,
  requested_by: template.owner_id, trigger: 'manual', schedule_id: null, period_ref: '2026-08', params: {},
  scope_snapshot: {
    principal: { userAccountId: template.owner_id, realm: 'staff', roles: ['payroll_accountant'],
      permissions: ['reporting.report.run', 'payroll.payslip.read'], legalEntityId: template.legal_entity_id },
    scopes: [{ kind: 'legal_entity', ref: template.legal_entity_id }], fieldVisibility: {}, asOf: '2026-09-25',
  }, queued_at: '2026-09-25T08:00:00.000Z',
  started_at: '2026-09-25T08:00:01.000Z', finished_at: null, status: 'running', row_count: null,
  requested_exports: [], kpis: {}, export_errors: {}, totals: null, error: null, export_keys: null, trace_id: null,
})
const succeededRun = reportRunRowSchema.parse({
  ...run, status: 'succeeded', finished_at: '2026-09-25T08:00:02.000Z', row_count: 51,
  totals: { margin: { value: '1714.5200', row_count: 51 } },
  export_keys: { xlsx: 'report-runs/row.xlsx', pdf: 'report-runs/row.pdf' },
})
const SCHEDULED_RUN_ID = '01ARZ3NDEKTSV4RRFFQ69G5FBY'
const scheduledRun = reportRunRowSchema.parse({
  ...succeededRun, id: SCHEDULED_RUN_ID, trigger: 'scheduled', schedule_id: '01ARZ3NDEKTSV4RRFFQ69G5FBC',
})
const history = reportRunHistoryResponseSchema.parse({ rows: [], page: 1, size: 20, total_row_count: 0 })
const rowTotals = { margin: { value: '1714.5200', row_count: 51 } }
const rowsPage1 = reportRowsPageResponseSchema.parse({
  rows: [{ person_name_ar: 'عمر السكري — 82308', margin: '857.2600' }], page: 1, size: 1, total_row_count: 51, totals: rowTotals,
})
const rowsPage2 = reportRowsPageResponseSchema.parse({
  rows: [{ person_name_ar: 'موظف آخر', margin: '1000.0000' }], page: 2, size: 1, total_row_count: 51, totals: rowTotals,
})
const scheduledRowsPage = reportRowsPageResponseSchema.parse({
  rows: [{ person_name_ar: 'موظف مجدول', margin: '810.0000' }], page: 1, size: 50, total_row_count: 1, totals: rowTotals,
})
const schedule = reportScheduleRowSchema.parse({
  id: '01ARZ3NDEKTSV4RRFFQ69G5FBA', template_id: ID, legal_entity_id: template.legal_entity_id,
  cadence: 'monthly_on_close', anchor_time: '09:00', anchor_day: null, params: {}, recipients: [template.owner_id],
  active: true, next_run_at: '2026-09-30T06:00:00.000Z', last_run_id: null, created_by: template.owner_id,
  created_at: '2026-09-25T08:00:00.000Z', paused_by: null,
})
const scheduleResponse = { rows: [schedule], total_row_count: 1 }

function reply(body: unknown): Response { return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) }
function screenDef() { const value = SCREENS.find((entry) => entry.id === 'RP-2'); if (!value) throw new Error('RP-2 missing'); return value }
function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><MemoryRouter><RP2ReportRunner screen={screenDef()} /></MemoryRouter></QueryClientProvider>) }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RP-2 report runner', () => {
  it('loads review-state catalog, polls a run, pages rows with stable totals, and links to API exports', async () => {
    let runPolls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/report-templates')) return reply(templatesResponse)
      if (url.includes('/report-schedules')) return reply(scheduleResponse)
      if (url.includes('/semantic-fields')) return reply({ rows: [], total_row_count: 0 })
      if (method === 'POST' && url.endsWith('/report-runs')) return reply(reportRunEnqueueResponseSchema.parse({ run_id: run.id }))
      if (url.includes(`/report-runs/${run.id}/rows`)) {
        const page = new URL(url, 'http://app.test').searchParams.get('page')
        return reply(page === '2' ? rowsPage2 : rowsPage1)
      }
      if (url.includes(`/report-runs/${run.id}`)) { runPolls += 1; return reply(runPolls === 1 ? run : succeededRun) }
      if (url.includes('/report-runs')) return reply(history)
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(document.body.textContent).not.toMatch(/Crystal Reports|§\s*5\.9|§\s*4\.11|FR-BIL-7|تشغيل، جدولة، تصدير Excel و PDF/)
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/report-templates'))).toBe(true)
    expect(screen.queryByText('unreviewed')).not.toBeInTheDocument()
    expect(await screen.findByTestId(TESTIDS.rp2.review(ID))).toHaveTextContent('غير مراجَع')
    expect(screen.getByTestId(TESTIDS.rp2.review(ID))).toHaveClass('bg-amber-100')
    expect(screen.getByTestId(TESTIDS.rp2.review(awaitingTemplate.id))).toHaveTextContent('بانتظار تخطيط العميل')
    expect(screen.getByTestId(TESTIDS.rp2.review(awaitingTemplate.id))).toHaveClass('bg-slate-100')
    fireEvent.click(await screen.findByTestId(TESTIDS.rp2.catalog(ID)))
    fireEvent.click(screen.getByTestId(TESTIDS.rp2.run))
    await waitFor(() => expect(runPolls).toBeGreaterThan(1), { timeout: 10_000 })
    const rows = await screen.findByTestId(TESTIDS.rp2.rows)
    expect(await within(rows).findByText('857.2600')).toBeInTheDocument()
    expect(within(rows).getByText('1,714.5200')).toBeInTheDocument()
    expect(screen.getByTestId(TESTIDS.rp2.exportXlsx)).toHaveAttribute('href', expect.stringMatching(/\/api\/report-runs\/.*\/export\/xlsx/))
    expect(screen.getByTestId(TESTIDS.rp2.exportPdf)).toHaveAttribute('href', expect.stringMatching(/\/api\/report-runs\/.*\/export\/pdf/))
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/EventSource/)

    // Paging: page 2 keeps the server's totals and row count byte-for-byte.
    fireEvent.click(screen.getByTestId(TESTIDS.rp2.next))
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes(`/report-runs/${run.id}/rows?page=2`))).toBe(true))
    await within(rows).findByText('1,000.0000')
    expect(within(rows).getByText('1,714.5200')).toBeInTheDocument()
    expect(screen.getByTestId(TESTIDS.rp2.rowCount)).toHaveTextContent(/51/)
    expect(screen.getByTestId(TESTIDS.rp2.next)).toBeDisabled()

    const pollsAtSuccess = runPolls
    // Wait longer than one expected poll interval so a still-active poller cannot pass early.
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    expect(runPolls).toBe(pollsAtSuccess)
  })

  it('shows an export_errors entry while the run still reads as succeeded', async () => {
    const failedExportRun = reportRunRowSchema.parse({
      ...succeededRun, export_keys: { xlsx: 'report-runs/row.xlsx' }, export_errors: { pdf: 'PrintBundleMissing' },
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/report-templates')) return reply(templatesResponse)
      if (url.includes('/report-schedules')) return reply(scheduleResponse)
      if (url.includes('/semantic-fields')) return reply({ rows: [], total_row_count: 0 })
      if (method === 'POST' && url.endsWith('/report-runs')) return reply(reportRunEnqueueResponseSchema.parse({ run_id: run.id }))
      if (url.includes(`/report-runs/${run.id}/rows`)) return reply(rowsPage1)
      if (url.includes(`/report-runs/${run.id}`)) return reply(failedExportRun)
      if (url.includes('/report-runs')) return reply(history)
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId(TESTIDS.rp2.catalog(ID)))
    fireEvent.click(screen.getByTestId(TESTIDS.rp2.run))
    expect(await screen.findByTestId(TESTIDS.rp2.exportErrorPdf)).toBeInTheDocument()
    expect(screen.getByTestId(TESTIDS.rp2.exportXlsx)).toBeInTheDocument()
    expect(within(screen.getByTestId(TESTIDS.rp2.exportErrorPdf)).getByText(/تعذّر تصدير PDF/)).toBeInTheDocument()
    // The run is still succeeded — a failed export never un-succeeds it (W2-10).
    expect(screen.getByText('نجح')).toBeInTheDocument()
  })

  it('opens a scheduled history run in the results panel and links its rows and exports', async () => {
    const scheduledHistory = reportRunHistoryResponseSchema.parse({ rows: [scheduledRun], page: 1, size: 20, total_row_count: 1 })
    const rowQueries: Array<{ page: number; size: number }> = []
    const runDetails: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/report-templates')) return reply(templatesResponse)
      if (url.includes('/report-schedules')) return reply(scheduleResponse)
      if (url.includes('/semantic-fields')) return reply({ rows: [], total_row_count: 0 })
      if (url.includes(`/report-runs/${SCHEDULED_RUN_ID}/rows`)) {
        const search = new URL(url, 'http://app.test').searchParams
        rowQueries.push(reportRunRowsQuerySchema.parse({ page: search.get('page'), size: search.get('size') }))
        return reply(scheduledRowsPage)
      }
      if (url.includes(`/report-runs/${SCHEDULED_RUN_ID}`)) {
        runDetails.push(SCHEDULED_RUN_ID)
        return reply(scheduledRun)
      }
      if (url.includes('/report-runs')) return reply(scheduledHistory)
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    const historyRow = await screen.findByTestId(TESTIDS.rp2.historyRow)
    expect(historyRow).toHaveAttribute('data-row-key', SCHEDULED_RUN_ID)
    expect(within(historyRow).getByRole('button', { name: 'فتح نتائج التقرير تحليل الربحية' })).toBeInTheDocument()
    fireEvent.click(historyRow)

    const rowsTable = await screen.findByTestId(TESTIDS.rp2.rows)
    await waitFor(() => expect(rowQueries).toEqual([{ page: 1, size: 50 }]))
    expect(runDetails).toEqual([SCHEDULED_RUN_ID])
    expect(await within(rowsTable).findByText('810.0000')).toBeInTheDocument()
    expect(within(rowsTable).getByText('1,714.5200')).toBeInTheDocument()
    expect(screen.getAllByText('نجح').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByTestId(TESTIDS.rp2.rowCount)).toHaveTextContent(/1/)
    expect(screen.getByTestId(TESTIDS.rp2.exportXlsx)).toHaveAttribute('href', `/api/report-runs/${SCHEDULED_RUN_ID}/export/xlsx`)
    expect(screen.getByTestId(TESTIDS.rp2.exportPdf)).toHaveAttribute('href', `/api/report-runs/${SCHEDULED_RUN_ID}/export/pdf`)
  })

  it('loads schedules and keeps the in-system no-email callout visible', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/report-templates')) return reply(templatesResponse)
      if (url.includes('/report-schedules')) return reply(scheduleResponse)
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp2.tabs, 'schedules')))
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/report-schedules'))).toBe(true))
    expect(screen.getByTestId(TESTIDS.rp2.noEmail)).toHaveTextContent(/البريد/)
    expect(document.body.textContent).not.toMatch(/§\s*5\.9|§\s*4\.11|FR-BIL-7/)
  })

  it('loads only schedule-eligible recipients after a template is selected and validates the saved request', async () => {
    const recipientId = '01ARZ3NDEKTSV4RRFFQ69G5FBB'
    const postBodies: unknown[] = []
    const recipientOptions = reportScheduleRecipientsResponseSchema.parse({
      items: [{ user_account_id: recipientId, display_name_ar: 'محاسب التقارير' }],
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (method === 'POST' && url.endsWith('/report-schedules')) {
        const body = JSON.parse(String(init?.body)) as unknown
        if (!reportScheduleRequestSchema.safeParse(body).success) {
          return new Response(JSON.stringify({ code: 'ValidationFailed', message_ar: 'بيانات الطلب غير صالحة' }), { status: 422 })
        }
        postBodies.push(body)
        return reply(schedule)
      }
      if (url.endsWith(`/report-schedules/${ID}/recipients`)) return reply(recipientOptions)
      if (url.endsWith('/report-schedules')) return reply(scheduleResponse)
      if (url.includes('/report-templates')) return reply(templatesResponse)
      return reply({ rows: [], total_row_count: 0 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    fireEvent.click(screen.getByTestId(optionTestId(TESTIDS.rp2.tabs, 'schedules')))
    fireEvent.click(await screen.findByTestId(TESTIDS.rp2.newSchedule))
    const dialog = await screen.findByTestId('dialog-new-schedule')
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/recipients'))).toBe(false)
    fireEvent.change(within(dialog).getByTestId('rp2-schedule-template'), { target: { value: ID } })
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith(`/report-schedules/${ID}/recipients`))).toBe(true))
    const recipient = await within(dialog).findByTestId(`rp2-schedule-recipient-${recipientId}`)
    expect(within(dialog).getByText('محاسب التقارير')).toBeInTheDocument()
    fireEvent.click(recipient)
    fireEvent.click(within(dialog).getByTestId('rp2-schedule-create'))
    await waitFor(() => expect(postBodies).toHaveLength(1))
    expect(postBodies[0]).toMatchObject({ template_id: ID, recipients: [recipientId] })
    expect(reportScheduleRequestSchema.safeParse(postBodies[0]).success).toBe(true)
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/users'))).toBe(false)
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
