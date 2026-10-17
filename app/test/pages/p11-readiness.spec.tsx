import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClassificationCoverageResponse, ClassificationRequestRow, PayrollRunRow } from '@tajwal/contracts'
import P11Close from '../../src/pages/payroll/P11Close'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/** PD-542 · plan §E: P-11 readiness deep links, coverage states, and blocker routing. */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P11 = screenDef('P-11')
const DEPARTMENT_ID = '01DEPARTMENT000000000001'
const CLIENT_ID = '01CLIENT000000000000000001'
const OTHER_DEPARTMENT_ID = '01DEPARTMENT000000000002'
const PERIOD_ID = '01ACCOUNTINGPERIOD000000001'
const PERIOD = '2026-09'
const DEEP_LINK_PERIOD = '2025-01'
const LEDGER = '2026-09-25T06:00:00.000Z'

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

function requestRow(status: ClassificationRequestRow['status']): ClassificationRequestRow {
  return {
    id: '01CLASSIFICATIONREQUEST000001',
    legal_entity_id: 'LE-1',
    scope_kind: 'department',
    scope_ref: DEPARTMENT_ID,
    period: PERIOD,
    status,
    source_kind: 'manual',
    source_kinds: ['manual'],
    source_ref: null,
    attempts: status === 'failed' ? 2 : 1,
    not_before: null,
    last_error_code: status === 'failed' ? 'NoActiveRuleSet' : null,
    last_error: status === 'failed' ? 'لا توجد مجموعة قواعد تصنيف نشطة' : null,
    run_id: null,
    requested_by: 'USER-1',
    requested_at: LEDGER,
    started_at: status === 'pending' ? null : LEDGER,
    finished_at: status === 'complete' || status === 'failed' ? LEDGER : null,
  }
}

function coverage(
  status: ClassificationCoverageResponse['coverage']['status'],
  inFlight: ClassificationCoverageResponse['coverage']['in_flight'] = null,
): ClassificationCoverageResponse {
  const complete = status === 'complete'
  const empty = status === 'empty'
  return {
    coverage: {
      status,
      records: empty ? 0 : 2,
      classified: complete ? 2 : 1,
      missing: status === 'none' ? 2 : status === 'partial' ? 1 : 0,
      stale: status === 'stale' ? 1 : 0,
      halted: status === 'partial' || inFlight === 'failed' ? 1 : 0,
      in_flight: inFlight,
      in_flight_error: inFlight === 'failed' ? 'تعذّر التصنيف بعد محاولات تلقائية.' : null,
      last_run_at: complete ? LEDGER : null,
      refresh_state: complete || empty ? 'current' : inFlight === 'failed' ? 'attention' : 'refreshing',
      refresh_reason: inFlight === 'failed' ? 'تعذّر التصنيف بعد محاولات تلقائية.' : null,
      refresh_reason_code: inFlight === 'failed' ? 'request_failed' : null,
      period_frozen: false,
    },
    contracts: [],
    gaps: status === 'partial' ? [{
      attendance_record_id: '01ATTENDANCERECORD00000001',
      employment_contract_id: '01EMPLOYMENTCONTRACT000001',
      entry_date: `${PERIOD}-04`,
      gap: 'missing',
      halt: { subject: 'PERSON-1', code: 'AmbiguousRuleResolution', rules: ['RULE-1', 'RULE-2'] },
    }] : [],
  }
}

function serveBase(options: {
  coverage?: ClassificationCoverageResponse
  coverageStatus?: number
  requests?: ClassificationRequestRow[]
  requestsStatus?: number
  permissions?: string[]
  classificationBlocker?: boolean
  workflowStatus?: PayrollRunRow['status'] | null
  workflowState?: 'allowance_stale'
} = {}) {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
    body: {
      rows: [
        {
          accounting_period_id: PERIOD_ID,
          department_id: DEPARTMENT_ID,
          year_month: PERIOD,
          status: 'open',
          blocking: options.classificationBlocker ? [{
            kind: 'classification_missing',
            owner_role: 'payroll_accountant',
            owner_role_name_ar: 'محاسب الرواتب',
            subject: '2026-09',
            count: 1,
          }] : [],
          target_day: 5,
          days_late: 0,
          alert: false,
        },
        {
          accounting_period_id: '01ACCOUNTINGPERIOD000000002',
          department_id: OTHER_DEPARTMENT_ID,
          year_month: '2026-08',
          status: 'open',
          blocking: [],
          target_day: 5,
          days_late: 0,
          alert: false,
        },
      ],
      total_row_count: 2,
    },
  })
  serve('GET', /^\/api\/classification\/coverage\?department=.*&period=.*$/, {
    status: options.coverageStatus,
    body: options.coverage ?? coverage('none'),
  })
  serve('GET', /^\/api\/classification\/requests\?department=.*&period=.*$/, {
    status: options.requestsStatus,
    body: { rows: options.requests ?? [requestRow('pending')] },
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: { rows: [], total_row_count: 0, totals: {} },
  })
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/audit(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/roles(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/users(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'USER-1', login: 'payroll', display_name: 'محاسب الرواتب' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: options.permissions ?? ['classification.run.execute', 'payroll.period.read'],
      scopes: [],
      field_visibility: {},
    },
  })
  serve('GET', /^\/api\/close-policies(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
    body: {
      items: [],
      workflow: {
        latest_payment_run_id: options.workflowStatus === null ? null : '01PAYMENTRUN0000000001',
        latest_payment_run_status: options.workflowStatus === undefined ? 'frozen' : options.workflowStatus,
        unsettled_slip_count: 0,
        unready_instruction_count: 0,
        state: options.workflowState ?? (options.workflowStatus === null
          ? 'missing_run'
          : options.workflowStatus === 'frozen'
            ? 'ready'
            : 'run_not_frozen'),
        ready: !options.workflowState && (options.workflowStatus === 'frozen' || options.workflowStatus === undefined),
      },
    },
  })
}

function mount(initialPath = P11.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <P11Close screen={P11} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  routes = []
  calls = []
  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    const route = routes.find((candidate) => candidate.method === method && candidate.path.test(url))
    const reply = route?.reply ?? {
      status: 501,
      body: { code: 'NoRouteInSpec', message_ar: `لا يوجد ردّ معرّف لهذا الطلب: ${method} ${url}`, message_en: 'No route in spec' },
    }
    return Promise.resolve(new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json' },
    }))
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

describe('P-11 classification readiness (PD-542 · plan §E)', () => {
  it('reads approval blockers by department-month while the period matrix has no accounting period id', async () => {
    serveBase({ coverage: coverage('complete') })
    serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
      body: {
        rows: [{
          accounting_period_id: null,
          department_id: DEPARTMENT_ID,
          year_month: PERIOD,
          status: 'open',
          blocking: [],
          target_day: 5,
          days_late: 0,
          alert: false,
        }],
        total_row_count: 1,
      },
    })
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD}/close-blockers\\?department_id=${DEPARTMENT_ID}$`), {
      body: {
        items: [{
          kind: 'unapproved_days',
          owner_role: 'super_admin',
          owner_role_name_ar: 'مدير النظام',
          owner_permission: 'workflow.approval_chain.update',
          subject: '3 كشوف يومية لم يكتمل اعتمادها — بلا سلسلة اعتماد سارية: 3 (عن شهر 2026-09)',
          queue_item_id: `unapproved_days:${DEPARTMENT_ID}:${PERIOD}`,
          halt_reason: null,
          day_count: 3,
          reason_counts: { no_chain: 3 },
          reason_owners: { no_chain: 'super_admin' },
          reason_permissions: { no_chain: 'workflow.approval_chain.update' },
          days: [{
            attendance_record_id: '01ATTENDANCERECORD00000001', person_name_ar: 'عامل تجريبي', job_no: '9001',
            entry_date: '2026-09-03', status: 'no_chain', department_id: DEPARTMENT_ID,
            department_name_ar: 'قسم التعبئة', client_id: CLIENT_ID, client_name_ar: 'عميل تجريبي',
            daily_sheet_id: '01DAILYSHEET000000000001', reason: 'no_chain',
            worker_count: 1, current_station_id: null, current_station_since: null,
            current_station_name_ar: null, station_name_ar: null, reason_owner_role: 'super_admin',
            reason_owner_permission: 'workflow.approval_chain.update',
          }, {
            attendance_record_id: '01ATTENDANCERECORD00000002', person_name_ar: 'عامل تجريبي', job_no: '9001',
            entry_date: '2026-09-04', status: 'no_chain', department_id: DEPARTMENT_ID,
            department_name_ar: 'قسم التعبئة', client_id: CLIENT_ID, client_name_ar: 'عميل تجريبي',
            daily_sheet_id: '01DAILYSHEET000000000002', reason: 'no_chain',
            worker_count: 1, current_station_id: null, current_station_since: null,
            current_station_name_ar: null, station_name_ar: null, reason_owner_role: 'super_admin',
            reason_owner_permission: 'workflow.approval_chain.update',
          }, {
            attendance_record_id: '01ATTENDANCERECORD00000003', person_name_ar: 'عامل تجريبي', job_no: '9001',
            entry_date: '2026-09-05', status: 'no_chain', department_id: DEPARTMENT_ID,
            department_name_ar: 'قسم التعبئة', client_id: CLIENT_ID, client_name_ar: 'عميل تجريبي',
            daily_sheet_id: '01DAILYSHEET000000000003', reason: 'no_chain',
            worker_count: 1, current_station_id: null, current_station_since: null,
            current_station_name_ar: null, station_name_ar: null, reason_owner_role: 'super_admin',
            reason_owner_permission: 'workflow.approval_chain.update',
          }],
        }],
      },
    })

    mount()

    const days = await waitFor(() => screen.getAllByTestId(TESTIDS.p11.unapprovedDay))
    expect(days).toHaveLength(3)
    const day = days[0]!
    expect(day.textContent).toContain('2026')
    expect(day.textContent).toContain('عميل تجريبي')
    expect(day.textContent).toContain('قسم التعبئة')
    expect(day.textContent).toContain('بلا سلسلة اعتماد سارية')
    expect(document.body.textContent).toContain('مسؤول سلاسل الاعتماد')
    expect(document.body.textContent).toContain('قبل اعتماد الكشف أو بدء الرواتب')
    expect(screen.queryByRole('link', { name: 'إعداد سلسلة الاعتماد' })).toBeNull()
    const summary = await waitFor(() => screen.getByTestId(TESTIDS.p11.noChainSummary))
    expect(summary.textContent).toContain('أيام محجوبة: بلا سلسلة اعتماد سارية')
    expect(summary.textContent).toContain('3 أيام')
    expect(summary.textContent).toContain('عميل تجريبي / قسم التعبئة')
    expect(summary.textContent).toContain('03/09/2026')
    expect(summary.textContent).toContain('04/09/2026')
    expect(summary.textContent).toContain('على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.')
    expect(summary.querySelector('a')).toBeNull()
    const periodListTitle = screen.getByText('فترات الإقفال', { exact: true })
    expect(summary.compareDocumentPosition(periodListTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const details = screen.getByTestId(TESTIDS.p11.unapprovedDays)
    fireEvent.click(screen.getByRole('button', { name: 'عرض التفاصيل' }))
    expect(scrollIntoView).toHaveBeenCalled()
    expect(scrollIntoView.mock.contexts[0]).toBe(details)
    const read = calls.find((call) => call.method === 'GET' && call.url.includes(`/payroll/periods/${PERIOD}/close-blockers`))
    expect(read?.url).toBe(`/api/payroll/periods/${PERIOD}/close-blockers?department_id=${DEPARTMENT_ID}`)
  })

  it('links chain readers from a no-chain day to A-14', async () => {
    serveBase({
      coverage: coverage('complete'),
      permissions: ['classification.run.execute', 'payroll.period.read', 'workflow.approval_chain.read'],
    })
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
      body: {
        items: [{
          kind: 'unapproved_days',
          owner_role: 'super_admin',
          owner_role_name_ar: 'مدير النظام',
          owner_permission: 'workflow.approval_chain.update',
          subject: '1 كشف يومي لم يكتمل اعتماده — بلا سلسلة اعتماد سارية: 1 (عن شهر 2026-09)',
          queue_item_id: `unapproved_days:${DEPARTMENT_ID}:${PERIOD}`,
          halt_reason: null,
          day_count: 1,
          reason_counts: { no_chain: 1 },
          reason_owners: { no_chain: 'super_admin' },
          reason_permissions: { no_chain: 'workflow.approval_chain.update' },
          days: [{
            attendance_record_id: '01ATTENDANCERECORD00000001', person_name_ar: 'عامل تجريبي', job_no: '9001',
            entry_date: '2026-09-03', status: 'no_chain', department_id: DEPARTMENT_ID,
            department_name_ar: 'قسم التعبئة', client_id: CLIENT_ID, client_name_ar: 'عميل تجريبي',
            daily_sheet_id: '01DAILYSHEET000000000001', reason: 'no_chain', worker_count: 1,
            current_station_id: null, current_station_since: null, current_station_name_ar: null, station_name_ar: null,
            reason_owner_role: 'super_admin', reason_owner_permission: 'workflow.approval_chain.update',
          }],
        }],
      },
    })

    mount()

    const summary = await waitFor(() => screen.getByTestId(TESTIDS.p11.noChainSummary))
    const link = summary.querySelector('a')
    expect(link?.textContent).toBe('إعداد سلسلة الاعتماد')
    expect(link?.getAttribute('href')).toBe('/admin/approval-chains')
    // The per-day link names the day's department, so A-14 opens that department's row (PD-720 §6).
    const dayLinks = screen.getAllByRole('link', { name: 'إعداد سلسلة الاعتماد' })
    expect(dayLinks.map((dayLink) => dayLink.getAttribute('href'))).toContain(`/admin/approval-chains?client=${CLIENT_ID}&department=${DEPARTMENT_ID}`)
  })

  it('does not show the no-chain summary when the selected period has no no-chain days', async () => {
    serveBase({ coverage: coverage('complete') })
    mount()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p11.period)).toBeTruthy())
    expect(screen.queryByTestId(TESTIDS.p11.noChainSummary)).toBeNull()
  })

  it('preselects the department × month named by the notification link', async () => {
    serveBase({ coverage: coverage('complete') })
    // The notification can point outside P-11's default recent-month picker window.
    serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
      body: {
        rows: [{
          accounting_period_id: PERIOD_ID,
          department_id: DEPARTMENT_ID,
          year_month: DEEP_LINK_PERIOD,
          status: 'open',
          blocking: [],
          target_day: 5,
          days_late: 0,
          alert: false,
        }],
        total_row_count: 1,
      },
    })
    mount(`${P11.path}?department=${DEPARTMENT_ID}&period=${DEEP_LINK_PERIOD}`)
    const picker = await waitFor(() => {
      const found = [...document.querySelectorAll('select')].find((select) =>
        [...select.options].some((option) => option.value === `${DEPARTMENT_ID}::${DEEP_LINK_PERIOD}`),
      )
      if (!found) throw new Error('the department-month picker has no deep-linked row')
      return found as HTMLSelectElement
    })
    await waitFor(() => expect(picker.value).toBe(`${DEPARTMENT_ID}::${DEEP_LINK_PERIOD}`))
    expect(calls.some((call) => call.url.includes(`from=${DEEP_LINK_PERIOD}&to=${DEEP_LINK_PERIOD}`))).toBe(true)
    expect(calls.some((call) => call.url.includes(`/classification/coverage?department=${DEPARTMENT_ID}&period=${DEEP_LINK_PERIOD}`))).toBe(true)
  })

  it.each([
    ['none', null, 'جارٍ تحديث التصنيف تلقائياً…'],
    ['partial', null, 'جارٍ تحديث التصنيف تلقائياً…'],
    ['partial', 'running', 'جارٍ تحديث التصنيف تلقائياً…'],
    ['partial', 'failed', 'تعذّر تحديث التصنيف تلقائياً'],
    ['complete', null, 'التصنيف محدَّث'],
  ] as const)('renders the %s/%s readiness state', async (status, inFlight, expected) => {
    serveBase({ coverage: coverage(status, inFlight) })
    mount()
    await waitFor(() => expect(document.body.textContent).toContain(expected))
  })

  it('shows counts, the latest request error/time, halt evidence, and a run action only with permission', async () => {
    serveBase({
      coverage: coverage('partial', 'failed'),
      requests: [requestRow('failed')],
      permissions: ['classification.run.execute', 'payroll.period.read'],
    })
    mount()
    await waitFor(() => expect(document.body.textContent).toContain('تعارض بين قواعد التصنيف'))
    expect(document.body.textContent).toContain('سجلات')
    expect(document.body.textContent).toContain('مصنَّفة')
    expect(document.body.textContent).toContain('ناقصة')
    expect(document.body.textContent).toContain('قديمة')
    expect(document.body.textContent).toContain('متوقفة')
    expect(document.body.textContent).toContain('تعذّر التصنيف بعد محاولات تلقائية.')
    expect(document.body.textContent).toContain('25/09/2026')
    expect(document.body.textContent).toContain('فشل')
    expect(screen.getByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeTruthy()

    cleanup()
    routes = []
    calls = []
    serveBase({ coverage: coverage('partial'), permissions: ['payroll.period.read'] })
    mount()
    await waitFor(() => expect(document.body.textContent).toContain('جارٍ تحديث التصنيف تلقائياً…'))
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeNull()
  })

  it('shows the slate permission line on a 403 and routes classification blockers back to P-11', async () => {
    serveBase({ coverageStatus: 403, requestsStatus: 403, classificationBlocker: true })
    mount(`${P11.path}?department=${DEPARTMENT_ID}&period=${PERIOD}`)
    await waitFor(() => expect(document.body.textContent).toContain('لا تملك صلاحية عرض تفاصيل التصنيف.'))
    expect(document.body.textContent).toContain('تصنيف الشهر غير مكتمل')
    const blockerLink = Array.from(document.querySelectorAll('a')).find((link) => link.textContent?.includes('افتح جاهزية التصنيف'))
    expect(blockerLink?.getAttribute('href')).toBe(`/payroll/close?department=${DEPARTMENT_ID}&period=${PERIOD}`)
    expect(blockerLink?.getAttribute('href')).not.toContain('/attendance/queues')
  })
})

describe('P-11 names the halt and the payment-run precondition (E2E-008)', () => {
  function servePeriod(paymentRunStatus: string | null) {
    serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
      body: {
        rows: [{
          accounting_period_id: PERIOD_ID,
          department_id: DEPARTMENT_ID,
          year_month: PERIOD,
          status: 'open',
          blocking: [],
          target_day: 5,
          days_late: 0,
          alert: false,
          payment_run_status: paymentRunStatus,
        }],
        total_row_count: 1,
      },
    })
  }

  function serveHaltedSlipBlocker() {
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
      body: {
        items: [{
          // The owner/SLA fallback kind — the halt reason is what names the cause.
          kind: 'negative_net',
          owner_role: 'payroll_accountant',
          owner_role_name_ar: 'محاسب الرواتب',
          subject: 'موظف تجريبي — 2026-09',
          queue_item_id: '01PAYSLIP00000000000000001',
          halt_reason: 'ss_pot_missing',
        }],
      },
    })
  }

  it('labels a halted ss_pot_missing slip by its halt reason, never «صافي سالب», and points at P-2', async () => {
    serveBase({ coverage: coverage('complete') })
    servePeriod('halted')
    serveHaltedSlipBlocker()
    mount()
    await waitFor(() => expect(document.body.textContent).toContain('قسيمة محجوبة — وعاء الضمان مفقود'))
    expect(document.body.textContent).not.toContain('صافي سالب')
    expect(document.body.textContent).toContain('البنود الحاجبة للإقفال — 1 بند')
    const rerun = Array.from(document.querySelectorAll('a')).find((link) => link.textContent?.includes('أعد تشغيل الرواتب'))
    expect(rerun?.getAttribute('href')).toBe('/payroll/run')
  })

  it('PD-656/657: lists per-sheet reasons and stations, tolerates a missing worker count, and offers no override', async () => {
    serveBase({ coverage: coverage('complete') })
    servePeriod('halted')
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
      body: {
        items: [{
          kind: 'unapproved_days',
          owner_role: 'payroll_accountant',
          owner_permission: null,
          owner_role_name_ar: 'محاسب الرواتب',
          subject: '2 كشف يومي لم يكتمل اعتماده — غير موقّع: 1، في سلسلة الاعتماد: 1 (عن شهر 2026-09)',
          queue_item_id: `unapproved_days:DEPT:2026-09`,
          halt_reason: null,
          day_count: 2,
          reason_counts: { unsigned: 1, in_chain: 1 },
          reason_owners: { unsigned: 'payroll_accountant', in_chain: 'payroll_accountant' },
          reason_permissions: {},
          days: [
            {
              attendance_record_id: 'ATR1', person_name_ar: 'سامي الموظف', job_no: '9001',
              entry_date: '2026-09-03', status: 'unsigned', department_id: 'DEPT',
              department_name_ar: 'قسم التعبئة', daily_sheet_id: null, reason: 'unsigned',
              worker_count: 1, current_station_id: null, current_station_since: null,
              current_station_name_ar: null, station_name_ar: null, reason_owner_role: 'payroll_accountant',
            },
            {
              attendance_record_id: 'ATR2', person_name_ar: 'سامي الموظف', job_no: '9001',
              entry_date: '2026-09-04', status: 'in_chain', department_id: 'DEPT',
              department_name_ar: 'قسم التعبئة', daily_sheet_id: 'SHEET2', reason: 'in_chain',
              current_station_id: 'STATION2', current_station_since: '2026-09-04T09:00:00.000Z',
              current_station_name_ar: 'مشرف الموقع', station_name_ar: 'مشرف الموقع',
              reason_owner_role: 'payroll_accountant',
            },
          ],
        }],
      },
    })
    mount()
    await waitFor(() => expect(document.body.textContent).toContain('كشوف يومية بانتظار الاعتماد'))
    const list = screen.getByTestId(TESTIDS.p11.unapprovedDays)
    expect(screen.getAllByTestId(TESTIDS.p11.unapprovedDay)).toHaveLength(2)
    expect(list.textContent).toContain('كشف غير موقّع: 1')
    expect(list.textContent).toContain('بانتظار المحطة: 1')
    expect(list.textContent).toContain('1 عامل')
    const workerCountLabels = Array.from(list.querySelectorAll('li span'))
      .map((node) => node.textContent?.trim() ?? '')
      .filter((text) => text.includes('عامل'))
    expect(workerCountLabels).toEqual(['1 عامل'])
    expect(list.textContent).toContain('قسم التعبئة')
    expect(list.textContent).toContain('عند مشرف الموقع')
    expect(list.textContent).not.toContain('undefined عامل')
    expect(screen.queryAllByTestId(TESTIDS.p11.override)).toHaveLength(0)
    const grid = Array.from(document.querySelectorAll('a')).find((link) => link.textContent?.includes('افتح شبكة الدوام'))
    expect(grid?.getAttribute('href')).toBe('/attendance/monthly-grid')
  })

  it('keeps close actions disabled while settlement or disbursement readiness is pending', async () => {
    serveBase({ coverage: coverage('complete') })
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
      body: {
        items: [],
        workflow: {
          latest_payment_run_id: '01PAYMENTRUN0000000001',
          latest_payment_run_status: 'frozen',
          unsettled_slip_count: 1,
          unready_instruction_count: 0,
          state: 'settlement_pending',
          ready: false,
        },
      },
    })
    mount()

    const gate = await waitFor(() => screen.getByTestId(TESTIDS.p11.workflowGate))
    expect(gate.textContent).toContain('أكمل التسوية')
    expect((screen.getByRole('button', { name: 'اقتراح الإقفال' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'اعتماد الإقفال' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('marks an allowance-stale payment run and keeps close actions disabled with a P-2 recompute link', async () => {
    serveBase({ coverage: coverage('complete'), workflowStatus: 'completed', workflowState: 'allowance_stale' })
    servePeriod('completed')
    mount()

    const gate = await waitFor(() => screen.getByTestId(TESTIDS.p11.allowanceStale))
    expect(gate.textContent).toContain('أعد احتساب الرواتب')
    expect(gate.textContent).not.toContain('P-2')
    expect(gate.querySelector('a')?.getAttribute('href')).toBe('/payroll/run')
    expect((screen.getByTestId(TESTIDS.p11.propose) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId(TESTIDS.p11.approve) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps the checklist red after every blocker is overridden while the payment run is halted', async () => {
    serveBase({ coverage: coverage('complete'), workflowStatus: 'halted' })
    servePeriod('halted')
    mount()
    await waitFor(() => expect(document.body.textContent).toContain('البنود الحاجبة للإقفال — 0 بند'))
    const line = screen.getByTestId(TESTIDS.p11.paymentRunReadiness)
    expect(line.textContent).toContain('غير مجمّدة (محجوب)')
    expect(line.textContent).toContain('جمّدها قبل اعتماد التسوية')
  })

  it.each([
    [null, 'لا توجد نسخة دفع لهذه الفترة'],
    ['completed', 'غير مجمّدة'],
    ['frozen', 'مجمّدة'],
  ] as const)('reads payment_run_status %s as «%s»', async (status, expected) => {
    serveBase({ coverage: coverage('complete'), workflowStatus: status })
    servePeriod(status)
    mount()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p11.paymentRunReadiness).textContent).toContain(expected))
  })
})

describe('P-11 withdraws a proposed close (E2E-009)', () => {
  function serveProposed() {
    serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
      body: {
        rows: [{
          accounting_period_id: PERIOD_ID,
          department_id: DEPARTMENT_ID,
          year_month: PERIOD,
          status: 'proposed',
          blocking: [],
          target_day: 5,
          days_late: 0,
          alert: false,
          payment_run_status: 'halted',
        }],
        total_row_count: 1,
      },
    })
  }

  it('sends the withdraw with its reason and names the way back to P-2', async () => {
    serveBase({ coverage: coverage('complete'), permissions: ['payroll.period.read', 'payroll.period.propose_close'] })
    serveProposed()
    serve('POST', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/withdraw-close$`), {
      body: { period_id: PERIOD_ID, status: 'open' },
    })
    mount()
    const open = await waitFor(() => screen.getByRole('button', { name: 'سحب الاقتراح' }))
    await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(false))
    open.click()
    await waitFor(() => expect(document.body.textContent).toContain('فيمكن تشغيل الرواتب من جديد'))
    const confirm = screen.getByRole('button', { name: 'تأكيد السحب' }) as HTMLButtonElement
    expect(confirm.disabled, 'the reason is mandatory').toBe(true)

    const reason = [...document.querySelectorAll('textarea')].find((t) => t.placeholder.includes('أجر الضمان')) as HTMLTextAreaElement
    fireEvent.change(reason, { target: { value: 'إعادة تشغيل الرواتب' } })
    await waitFor(() => expect(confirm.disabled).toBe(false))
    confirm.click()

    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/withdraw-close'))).toBe(true))
    const sent = calls.find((call) => call.method === 'POST' && call.url.endsWith('/withdraw-close'))
    expect(JSON.parse(String(sent?.init.body))).toEqual({ reason_code_id: null, note: 'إعادة تشغيل الرواتب' })
  })

  it('offers no withdraw on an open month, and disables it without a close permission', async () => {
    serveBase({ coverage: coverage('complete') })
    mount()
    await waitFor(() => expect(screen.getByRole('button', { name: 'اقتراح الإقفال' })).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'سحب الاقتراح' })).toBeNull()

    cleanup()
    routes = []
    serveBase({ coverage: coverage('complete'), permissions: ['payroll.period.read'] })
    serveProposed()
    mount()
    const button = await waitFor(() => screen.getByRole('button', { name: 'سحب الاقتراح' }) as HTMLButtonElement)
    await waitFor(() => expect(document.body.textContent).toContain('مقترح للإقفال'))
    expect(button.disabled).toBe(true)
  })
})
