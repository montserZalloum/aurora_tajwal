import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import {
  AUDIT_EXPLORER_KINDS, auditExplorerActorsResponseSchema, auditExplorerDiffResponseSchema,
  auditExplorerEntitiesResponseSchema, auditExplorerTimelineResponseSchema, auditListQuerySchema,
} from '@tajwal/contracts'
import RP4AuditExplorer from '../../src/pages/portal/RP4AuditExplorer'
import { SCREENS } from '../../src/nav/screens'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:24, 28`; spec §§2.7/5 RP-4
 * (244–248); P8-RULINGS R-12/A-13/A-15/A-22 and PD-164. The seven-kind picker, server
 * timeline/diff, actor/action filters, default-off reads, and retention callout are
 * asserted with contract-parsed in-file fetch stubs. Owed by P8-T15.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = resolve(HERE, '../../src/pages/portal/RP4AuditExplorer.tsx')
const ACTOR_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const EVENT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW'
const entityIds = [
  '01ARZ3NDEKTSV4RRFFQ69G5FAX', '01ARZ3NDEKTSV4RRFFQ69G5FAY',
  '01ARZ3NDEKTSV4RRFFQ69G5FAZ', '01ARZ3NDEKTSV4RRFFQ69G5FBA',
  '01ARZ3NDEKTSV4RRFFQ69G5FBB', '01ARZ3NDEKTSV4RRFFQ69G5FBC',
  '01ARZ3NDEKTSV4RRFFQ69G5FBD', '01ARZ3NDEKTSV4RRFFQ69G5FBE',
]
const pickerLabels = [
  'موظف', 'عقد', 'يوم دوام', 'قسيمة', 'فاتورة', 'مستخدم', 'قاعدة', 'بند مراجعة',
] as const
const entities = auditExplorerEntitiesResponseSchema.parse({
  rows: AUDIT_EXPLORER_KINDS.map((type, index) => ({
    type, id: entityIds[index]!, label_ar: pickerLabels[index]!,
  })),
  total_row_count: AUDIT_EXPLORER_KINDS.length,
})
const timeline = auditExplorerTimelineResponseSchema.parse({
  rows: [{ id: EVENT_ID, at: '2026-09-01T00:01:00.000Z', actor_id: ACTOR_ID,
    actor_display_name: 'محاسب الرواتب', actor_role: 'payroll_accountant', realm: 'staff',
    entity_type: 'person', entity_type_label_ar: 'موظف', entity_id: entityIds[0], action: 'update',
    before: { name_ar: 'عمر السكري' }, after: { name_ar: 'عمر السكري — 82308' },
    reason: null, reason_code_id: null }],
  total_row_count: 1,
})
const diff = auditExplorerDiffResponseSchema.parse({
  event_id: EVENT_ID,
  changed_fields: ['name_ar', 'national_id'],
  before: { name_ar: 'عمر السكري', national_id: '8800000001' },
  after: { name_ar: 'عمر السكري — 82308', national_id: '8899999999' },
})
const actors = auditExplorerActorsResponseSchema.parse({
  rows: [{ id: ACTOR_ID, display_name: 'محاسب الرواتب' }], total_row_count: 1,
})

function reply(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}
function screenDef() {
  const value = SCREENS.find((entry) => entry.id === 'RP-4')
  if (!value) throw new Error('RP-4 missing')
  return value
}
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter><RP4AuditExplorer screen={screenDef()} /></MemoryRouter></QueryClientProvider>)
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RP-4 audit explorer', () => {
  it('renders the eight picker kinds and uses the server timeline and projection-safe diff', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(entities)
      if (url.includes('/diff')) return reply(diff)
      if (url.includes('/audit/actors')) return reply(actors)
      return reply(timeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(AUDIT_EXPLORER_KINDS).toEqual([
      'person', 'employment_contract', 'attendance_record', 'payslip', 'invoice', 'user_account', 'rule_set',
      'review_queue_item',
    ])
    for (const label of pickerLabels) expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    expect(await screen.findByText('عمر السكري — 82308')).toBeInTheDocument()
    expect(await screen.findByText('الرقم الوطني')).toBeInTheDocument()
    // W3-8: the raw key never renders; its Arabic label does.
    expect(screen.queryByText('national_id')).toBeNull()
    const auditUrls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(auditUrls.some((url) => url.includes('/audit?'))).toBe(true)
    expect(auditUrls.find((url) => url.includes('/audit?entity_type=person'))).toContain(`entity_id=${entityIds[0]}`)
    expect(auditUrls.some((url) => url.includes('/diff'))).toBe(true)
    expect(screen.getByText(/احتفاظاً غير محدود/)).toBeInTheDocument()
  })

  it('sends the instance search term to /audit/entities and counts the server total', async () => {
    const entityCalls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) { entityCalls.push(url); return reply(entities) }
      if (url.includes('/diff')) return reply(diff)
      if (url.includes('/audit/actors')) return reply(actors)
      return reply(timeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(entityCalls.length).toBeGreaterThan(0))
    fireEvent.change(screen.getByLabelText('بحث'), { target: { value: '82308' } })
    await waitFor(() => {
      const searchCall = entityCalls.at(-1)
      if (!searchCall || !new URL(searchCall, 'http://app.test').searchParams.get('q')) {
        throw new Error('the debounced search never reached /audit/entities')
      }
    }, { timeout: 2000 })
    expect(new URL(entityCalls.at(-1)!, 'http://app.test').searchParams.get('q')).toBe('82308')
  })

  it('never calls the timeline until an instance is selected (no entity_id-less read)', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(auditExplorerEntitiesResponseSchema.parse({ rows: [], total_row_count: 0 }))
      if (url.includes('/audit/actors')) return reply(actors)
      return reply(timeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/audit/entities'))).toBe(true))
    expect(await screen.findByText('اختر سجلاً لعرض خطه الزمني')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/audit?'))).toBe(false)
  })

  it('uses the audit-scoped actor read when /users is not readable', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(entities)
      if (url.includes('/diff')) return reply(diff)
      if (url.includes('/users')) return new Response(JSON.stringify({ code: 'Forbidden', message_ar: 'لا صلاحية' }), { status: 403, headers: { 'content-type': 'application/json' } })
      if (url.includes('/audit/actors')) return reply(auditExplorerActorsResponseSchema.parse(actors))
      return reply(timeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    fireEvent.change(screen.getByLabelText('طريقة العرض'), { target: { value: 'actor' } })
    expect(await screen.findByRole('option', { name: 'محاسب الرواتب' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/users'))).toBe(false)
    expect(screen.getByLabelText('نوع الإجراء')).toBeInTheDocument()
  })

  it('renders an id diff field as its document label, never a bare ULID', async () => {
    const idDiff = auditExplorerDiffResponseSchema.parse({
      event_id: EVENT_ID,
      changed_fields: ['person_id', 'department_id'],
      before: { person_id: entityIds[0], person_name_ar: 'عمر السكري' },
      after: { person_id: entityIds[1], person_name_ar: 'موظف التقارير 2', department_id: entityIds[2] },
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(entities)
      if (url.includes('/diff')) return reply(idDiff)
      if (url.includes('/audit/actors')) return reply(actors)
      return reply(timeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    expect(await screen.findByText('موظف التقارير 2')).toBeInTheDocument()
    expect(screen.getByText('(معرّف)')).toBeInTheDocument()
    expect(document.body.textContent ?? '').not.toContain(entityIds[1])
    expect(document.body.textContent ?? '').not.toContain(entityIds[2])
  })

  it('names a T-7 queue action by its verb and shows the queue diff values in Arabic', async () => {
    const queueTimeline = auditExplorerTimelineResponseSchema.parse({
      rows: [{ id: EVENT_ID, at: '2026-10-01T08:00:00.000Z', actor_id: ACTOR_ID,
        actor_display_name: 'مشرف الدوام', actor_role: 'attendance_supervisor', realm: 'staff',
        entity_type: 'review_queue_item', entity_type_label_ar: 'بند طابور المراجعة', entity_id: entityIds[7],
        action: 'update', action_detail_ar: 'إقرار',
        before: { status: 'open' }, after: { status: 'resolved', resolution_kind: 'acknowledged' },
        reason: null, reason_code_id: null }],
      total_row_count: 1,
    })
    const queueDiff = auditExplorerDiffResponseSchema.parse({
      event_id: EVENT_ID,
      changed_fields: ['status', 'resolution_kind', 'resolved_by'],
      before: { status: 'open', resolution_kind: null, resolved_by: null },
      after: { status: 'resolved', resolution_kind: 'acknowledged', resolved_by: ACTOR_ID },
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(entities)
      if (url.includes('/diff')) return reply(queueDiff)
      if (url.includes('/audit/actors')) return reply(actors)
      return reply(queueTimeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'بند مراجعة' }))
    expect(await screen.findByText('محلول')).toBeInTheDocument()
    expect(screen.getByText('مفتوح')).toBeInTheDocument()
    // The timeline row and the event's action badge both say «إقرار», never «تعديل»; the
    // decision value in the diff says it too.
    expect(screen.getAllByText('إقرار').length).toBeGreaterThanOrEqual(3)
    const row = screen.getByTestId('rp4-event-row')
    expect(row.textContent).toContain('إقرار')
    expect(row.textContent).not.toContain('تعديل')
    expect(screen.getByText('حسمه')).toBeInTheDocument()
    expect(document.body.textContent ?? '').not.toContain('acknowledged')
    expect(document.body.textContent ?? '').not.toContain(ACTOR_ID)
  })

  it('pages the timeline through the server count', async () => {
    const pagedTimeline = { ...timeline, total_row_count: 120 }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(entities)
      if (url.includes('/diff')) return reply(diff)
      if (url.includes('/audit/actors')) return reply(actors)
      return reply(pagedTimeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('عمر السكري — 82308')
    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة التالية' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([input]) => String(input))
      if (!urls.some((url) => url.includes('/audit?') && url.includes('page=2'))) {
        throw new Error('the pager never asked for page 2')
      }
    })
  })

  it('defaults reads off, then sends a concrete actor id and action with reads on', async () => {
    const actorSourceCalls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/audit/entities')) return reply(entities)
      if (url.includes('/audit/actors')) {
        actorSourceCalls.push(url)
        return reply(actors)
      }
      if (url.includes('/diff')) return reply(diff)
      return reply(timeline)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const initialAudit = fetchMock.mock.calls
      .map(([input]) => String(input)).filter((url) => url.includes('/audit?')).at(-1)
    const initialQuery = new URL(initialAudit ?? 'http://app.test/audit', 'http://app.test')
    const defaultReadQuery = auditListQuerySchema.parse({
      include_reads: initialQuery.searchParams.get('include_reads') ?? undefined,
    })
    expect(defaultReadQuery.include_reads).toBe(false)
    fireEvent.change(screen.getByLabelText('طريقة العرض'), { target: { value: 'actor' } })
    await waitFor(() => expect(actorSourceCalls.length).toBeGreaterThan(0))

    const actor = screen.getByLabelText('الفاعل') as HTMLSelectElement
    expect(await screen.findByRole('option', { name: 'محاسب الرواتب' })).toHaveValue(ACTOR_ID)
    fireEvent.change(actor, { target: { value: ACTOR_ID } })
    const action = screen.getByLabelText('نوع الإجراء')
    fireEvent.change(action, { target: { value: 'read' } })
    const toggle = screen.getByRole('checkbox', { name: /قراءة|reads/i })
    fireEvent.click(toggle)
    await waitFor(() => {
      const url = fetchMock.mock.calls.map(([input]) => String(input))
        .filter((candidate) => candidate.includes('/audit?')).at(-1)
      const query = new URL(url ?? 'http://app.test/audit', 'http://app.test')
      const filters = auditListQuerySchema.parse({
        actor_id: query.searchParams.get('actor_id') ?? undefined,
        action: query.searchParams.get('action') ?? undefined,
        include_reads: query.searchParams.get('include_reads') ?? undefined,
      })
      expect(filters.actor_id).toBe(ACTOR_ID)
      expect(filters.action).toBe('read')
      expect(filters.include_reads).toBe(true)
    })
  })

  it('lists entity-free report reads by actor and action with the server Arabic entity label', async () => {
    const queryCalls: URL[] = []
    const reportRunTimeline = auditExplorerTimelineResponseSchema.parse({
      rows: [{ id: EVENT_ID, at: '2026-09-02T08:00:00.000Z', actor_id: ACTOR_ID,
        actor_display_name: 'محاسب الرواتب', actor_role: 'payroll_accountant', realm: 'staff',
        entity_type: 'report_run', entity_type_label_ar: 'تشغيل تقرير', entity_id: '01RUN000000000000000000001',
        action: 'read', before: null, after: null, reason: null, reason_code_id: null }],
      total_row_count: 1,
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://app.test')
      if (url.pathname.endsWith('/audit/entities')) return reply(entities)
      if (url.pathname.endsWith('/audit/actors')) return reply(auditExplorerActorsResponseSchema.parse(actors))
      if (url.pathname.endsWith('/audit')) {
        queryCalls.push(url)
        auditListQuerySchema.parse(Object.fromEntries(url.searchParams.entries()))
        return reply(reportRunTimeline)
      }
      if (url.pathname.endsWith('/diff')) return reply(diff)
      return reply({ rows: [], total_row_count: 0, totals: {} })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    fireEvent.change(screen.getByLabelText('طريقة العرض'), { target: { value: 'actor' } })
    await screen.findByRole('option', { name: 'محاسب الرواتب' })
    fireEvent.change(screen.getByLabelText('الفاعل'), { target: { value: ACTOR_ID } })
    fireEvent.change(screen.getByLabelText('نوع الإجراء'), { target: { value: 'read' } })
    fireEvent.click(screen.getByTestId('rp4-include-reads'))

    expect((await screen.findAllByText('تشغيل تقرير')).length).toBeGreaterThan(0)
    await waitFor(() => {
      const found = queryCalls.some((url) => url.searchParams.get('actor_id') === ACTOR_ID
        && url.searchParams.get('action') === 'read' && url.searchParams.get('include_reads') === 'true')
      if (!found) {
        throw new Error(`actor + action + include_reads query has not reached the API: ${queryCalls.map((url) => url.search).join(' | ')}`)
      }
    })
    const query = queryCalls.findLast((url) => url.searchParams.get('actor_id') === ACTOR_ID
      && url.searchParams.get('action') === 'read' && url.searchParams.get('include_reads') === 'true')!
    const parsed = auditListQuerySchema.parse(Object.fromEntries(query.searchParams.entries()))
    expect(parsed).toMatchObject({ actor_id: ACTOR_ID, action: 'read', include_reads: true })
    expect(query.searchParams.has('entity_type')).toBe(false)
    expect(query.searchParams.has('entity_id')).toBe(false)
    expect(document.body.textContent ?? '').not.toContain('01RUN000000000000000000001')
  })

  it('keeps the no-client-reduce gate in the page source', () => {
    expect(readFileSync(SOURCE, 'utf8')).not.toMatch(/\.reduce\s*\(/)
  })
})
