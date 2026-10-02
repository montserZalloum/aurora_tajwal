import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AttendanceMonthSummary,
  ClassificationCoverage,
  PersonMonthResponse,
  PersonMonthTotals,
} from '@tajwal/contracts'
import T04EmployeeMonth from '../../src/pages/attendance/T04EmployeeMonth'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-4's PD-542 coverage states: each bucket blank has an operator explanation, a
 * permitted person can queue the contracts' department/contract scopes, and a 403 on
 * person-day details stays beside the attendance-owned coverage answer.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T4 = screenDef('T-4')
const JOB_NO = '90001'
const PERSON_ID = '01PERSON00000000T4COV01'
const DEPARTMENT_ID = '01DEPT0000000000T4COV01'
const CONTRACT_WITHOUT_DEPARTMENT = '01CONTRACT000000T4COV02'
const PERIOD = '2026-08'
const DAYS = 31

function coverage(
  status: ClassificationCoverage['status'],
  inFlight: ClassificationCoverage['in_flight'] = null,
  reasonCode: ClassificationCoverage['refresh_reason_code'] = inFlight === 'failed' ? 'request_failed' : null,
): ClassificationCoverage {
  const records = status === 'empty' ? 0 : 3
  const missing = status === 'none' ? records : status === 'partial' ? 1 : 0
  return {
    status,
    records,
    classified: status === 'none' ? 0 : records - missing,
    missing,
    stale: status === 'stale' ? 1 : 0,
    halted: status === 'partial' ? 1 : 0,
    in_flight: inFlight,
    in_flight_error: inFlight === 'failed'
      ? reasonCode === 'no_active_rule_set' ? 'لا توجد مجموعة قواعد فعّالة لهذا الشهر' : 'تعذّر التصنيف بعد محاولات تلقائية.'
      : null,
    last_run_at: null,
    refresh_state: inFlight === 'failed'
      ? 'attention'
      : inFlight === 'pending' || inFlight === 'running' || missing > 0 || status === 'stale'
        ? 'refreshing'
        : 'current',
    refresh_reason: inFlight === 'failed'
      ? reasonCode === 'no_active_rule_set' ? 'لا توجد مجموعة قواعد فعّالة لهذا الشهر' : 'تعذّر التصنيف بعد محاولات تلقائية.'
      : null,
    refresh_reason_code: reasonCode,
  }
}

function totals(overrides: Partial<PersonMonthTotals> = {}): PersonMonthTotals {
  return {
    device: { seconds: 28_800 },
    payable: { seconds: 28_800 },
    required: null,
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    recorded_days: 1,
    zero_days: 0,
    out_of_roster_days: 0,
    unaccepted_out_of_roster_days: 0,
    adjusted_days: 0,
    ...overrides,
  }
}

const NO_ATTENDANCE: AttendanceMonthSummary = {
  present_days: 0,
  absent_days: 0,
  pending_days: 0,
  not_assessed_days: 0,
  late_days: 0,
  late_seconds: 0,
  lateness_not_assessed_days: 0,
  absent_dates: [],
  pending_dates: [],
}

function monthResponse(value: ClassificationCoverage, monthTotals: PersonMonthTotals = totals()): PersonMonthResponse {
  const cells = Array.from({ length: DAYS }, (_, index) => ({
    segments: [],
    superseded_segments: [],
    // PD-673 R9/R6 — an ordinary day: not exempt, no open `unpaired_punch`/`orphan_out`.
    contract_exempt: false,
    has_open_evidence: false,
    day: index + 1,
    date: `${PERIOD}-${String(index + 1).padStart(2, '0')}`,
    attendance_record_id: null,
    payable_seconds: null,
    hours: null,
    day_kind: 'عمل' as const,
    source: null,
    adjusted: false,
    corrected: false,
    crosses_midnight: false,
    out_of_roster: false,
    out_of_roster_accepted: false,
    times_unknown: false,
    locked: false,
    suggested_seconds: null,
    // G-21: the server's day fact; these specs are about classification coverage, not attendance.
    attendance: {
      employment_contract_id: '',
      date: '',
      status: 'not_assessed' as const,
      absence_rule_id: null,
      pending_reasons: [],
      lateness: null,
      lateness_not_assessed: null,
      leave_paid: null,
    },
  }))
  const strip = (id: string, departmentId: string | null) => ({
    employment_contract_id: id,
    job_title_ar: 'فني اختبار',
    department_id: departmentId,
    department_name_ar: departmentId ? 'قسم الاختبار' : null,
    classification_coverage: value,
    site_id: '01SITE00000000000T4COV01',
    site_name_ar: 'موقع الاختبار',
    attendance_type: 'شهري' as const,
    employed_days: DAYS,
    cells,
    totals: totals(),
    attendance: NO_ATTENDANCE,
  })

  return {
    person_id: PERSON_ID,
    person_name_ar: 'اختبار تغطية التصنيف',
    job_no: JOB_NO,
    period: PERIOD,
    days_in_month: DAYS,
    classification_coverage: value,
    rows: [strip('01CONTRACT000000T4COV01', DEPARTMENT_ID), strip(CONTRACT_WITHOUT_DEPARTMENT, null)],
    total_row_count: 2,
    totals: monthTotals,
    attendance: NO_ATTENDANCE,
    person_days: [],
    alerts: [],
    locked_days: [],
    trace_id: '01TRACE0000000000T4COV01',
  }
}

type StaticReply = { status?: number; body: unknown }
type Reply = StaticReply | (() => StaticReply)
type Route = { method: string; path: RegExp; reply: Reply }
type FetchCall = { method: string; url: string }

let routes: Route[] = []
let calls: FetchCall[] = []
let postedRequests = 0
let monthRequests = 0

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  routes = []
  calls = []
  postedRequests = 0
  monthRequests = 0
  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const value: StaticReply = typeof route.reply === 'function' ? route.reply() : route.reply
      return Promise.resolve(new Response(JSON.stringify(value.body), {
        status: value.status ?? 200,
        headers: { 'content-type': 'application/json' },
      }))
    }
    return Promise.resolve(new Response(JSON.stringify({
      code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ معرّف لهذا الطلب', message_en: `${method} ${url}`,
    }), { status: 501, headers: { 'content-type': 'application/json' } }))
  }))
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(options: {
  coverage?: ClassificationCoverage
  permissions?: string[]
  personDayStatus?: number
  pendingAfterEnqueue?: boolean
  totals?: PersonMonthTotals
  personDayRows?: unknown[]
} = {}) {
  const initialCoverage = options.coverage ?? coverage('none')
  const pendingCoverage = coverage(initialCoverage.status, 'pending')
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: { total_row_count: 1, totals: {}, rows: [{
      id: PERSON_ID, legal_entity_id: 'TAJWAL', master_job_number: JOB_NO,
      name_ar: 'اختبار تغطية التصنيف', name_en: null, nationality_id: null,
      hire_date: '2020-01-01', gender: null, status: 'active', ss_enrolled: false,
      ss_number: null, fingerprint_exempt: false, primary_contract_id: null, phone: null,
      notes: null, merged_into_person_id: null, merged: false, archived_at: null,
      created_at: '2020-01-01T00:00:00.000Z',
    }] },
  })
  serve('GET', /^\/api\/attendance\/person-month\?/, () => {
    monthRequests += 1
    const switched = options.pendingAfterEnqueue && postedRequests >= 2
    return { body: monthResponse(switched ? pendingCoverage : initialCoverage, options.totals) }
  })
  serve('GET', /^\/api\/classification\/person-day\?/, {
    status: options.personDayStatus ?? 200,
    body: { person_id: PERSON_ID, period: PERIOD, rows: options.personDayRows ?? [], total_row_count: options.personDayRows?.length ?? 0 },
  })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: '01USER0000000000T4COV01', login: 'test', display_name: 'اختبار' },
      realm: 'staff', roles: [], permissions: options.permissions ?? [], scopes: [], field_visibility: {},
    },
  })
  serve('POST', /^\/api\/classification\/requests\?/, () => {
    postedRequests += 1
    return {
      body: {
        id: `01REQUEST000000000T4COV0${postedRequests}`, legal_entity_id: 'TAJWAL',
        scope_kind: 'department', scope_ref: DEPARTMENT_ID, period: PERIOD,
        status: 'pending', source_kind: 'manual', source_kinds: ['manual'], source_ref: null, attempts: 0,
        not_before: null, last_error_code: null, last_error: null, run_id: null,
        requested_by: null, requested_at: '2026-08-31T09:00:00.000Z', started_at: null, finished_at: null,
      },
    }
  })

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T4.path]}>
        <T04EmployeeMonth screen={T4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: JOB_NO } })
  fireEvent.click(await waitFor(() => screen.getByTestId(TESTIDS.t4.personSearchOption), { timeout: 1500 }))
}

async function loadedMonth() {
  await screen.findByTestId(TESTIDS.t4.monthTotals)
  await waitFor(() => expect(monthRequests).toBeGreaterThan(0))
}

function callsTo(method: string, path: RegExp) {
  return calls.filter((call) => call.method === method && path.test(call.url))
}

describe('T-4 classification coverage callout (PD-542)', () => {
  it('explains none and keeps the not-yet-classified bucket blanks', async () => {
    await mount({ coverage: coverage('none') })
    await loadedMonth()

    expect(screen.getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.queryByText('المسؤول عن التصنيف: محاسب الرواتب.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeNull()
  })

  it('explains partial coverage, halted days and marks bucket totals as incomplete', async () => {
    await mount({ coverage: coverage('partial') })
    await loadedMonth()

    expect(screen.getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(screen.getAllByText('ناقص').length).toBeGreaterThan(0)
  })

  it('explains stale coverage and labels the totals as possibly outdated', async () => {
    await mount({ coverage: coverage('stale') })
    await loadedMonth()

    expect(screen.getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(screen.getAllByText('قد لا يكون محدَّثاً').length).toBeGreaterThan(0)
  })

  it.each(['complete', 'empty'] as const)('renders no coverage callout for %s', async (status) => {
    await mount({ coverage: coverage(status) })
    await loadedMonth()
    expect(screen.queryByTestId(TESTIDS.t4.classificationCoverage)).toBeNull()
  })

  it.each(['pending', 'running'] as const)('shows the blue in-flight state for %s and refreshes the month every five seconds', async (state) => {
    await mount({ coverage: coverage('partial', state) })
    await loadedMonth()
    expect(screen.getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(screen.getByLabelText('جارٍ التحديث')).toBeTruthy()

    const before = monthRequests
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    await waitFor(() => expect(monthRequests).toBeGreaterThan(before))
  })

  it('shows a retryable request failure and lets an authorised user retry each department/contract scope', async () => {
    await mount({
      coverage: coverage('none', 'failed'),
      permissions: ['classification.run.execute'],
    })
    await loadedMonth()
    expect(screen.getByText('تعذّر تحديث التصنيف تلقائياً')).toBeTruthy()
    expect(screen.getByText('تعذّر التصنيف بعد محاولات تلقائية.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة يدوياً' }))

    await waitFor(() => expect(callsTo('POST', /^\/api\/classification\/requests\?/)).toHaveLength(2))
    const requests = callsTo('POST', /^\/api\/classification\/requests\?/).map((call) => new URL(call.url, window.location.origin))
    expect(requests.map((request) => [request.searchParams.get('scope'), request.searchParams.get('ref'), request.searchParams.get('period')])).toEqual([
      ['department', DEPARTMENT_ID, PERIOD],
      ['contract', CONTRACT_WITHOUT_DEPARTMENT, PERIOD],
    ])
  })

  it('does not offer retry for missing active rules and directs the rules owner', async () => {
    await mount({
      coverage: coverage('none', 'failed', 'no_active_rule_set'),
      permissions: ['classification.run.execute'],
    })
    await loadedMonth()
    expect(screen.getByText('لا توجد مجموعة قواعد فعّالة لهذا الشهر')).toBeTruthy()
    expect(screen.getByText('المسؤول عن تفعيل القواعد أو مراجعتها: مالك القواعد.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeNull()
  })

  it('shows halted-day attention without polling or retry and includes the halted count', async () => {
    await mount({
      coverage: {
        ...coverage('partial'),
        refresh_state: 'attention',
        refresh_reason: 'أيام متوقفة بسبب تعارض في قواعد الاحتساب — راجع القواعد.',
        refresh_reason_code: 'halted',
        halted: 1,
      },
      permissions: ['classification.run.execute'],
    })
    await loadedMonth()
    expect(screen.getByText('أيام متوقفة بسبب تعارض في قواعد الاحتساب — راجع القواعد.')).toBeTruthy()
    expect(screen.getByText('عدد الأيام المتوقفة: 1')).toBeTruthy()
    expect(screen.queryByLabelText('جارٍ التحديث')).toBeNull()
    expect(screen.getByText('المسؤول عن تفعيل القواعد أو مراجعتها: مالك القواعد.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeNull()
  })

  it('renders current quietly and keeps frozen months free of stale wording or actions', async () => {
    await mount({ coverage: { ...coverage('complete'), refresh_state: 'current' }, permissions: ['classification.run.execute'] })
    await loadedMonth()
    expect(screen.queryByTestId(TESTIDS.t4.classificationCoverage)).toBeNull()
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeNull()
    cleanup()

    await mount({
      coverage: { ...coverage('stale'), period_closed: true, period_frozen: true, refresh_state: 'frozen' },
      permissions: ['classification.run.execute'],
    })
    await loadedMonth()
    expect(screen.queryByText('قد لا يكون محدَّثاً')).toBeNull()
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة يدوياً' })).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t4.classificationCoverage)).toBeNull()
  })

  it('shows a not-permitted details callout alongside attendance coverage and inside the person-day card', async () => {
    await mount({ coverage: coverage('none'), personDayStatus: 403 })
    await loadedMonth()

    expect(screen.getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(screen.getAllByText('لا تملك صلاحية عرض تفاصيل التصنيف.').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('الامتثال لساعات العمل القانونية')).toBeTruthy()
  })

  it('switches to the in-flight callout after enqueue invalidates attendance', async () => {
    await mount({
      coverage: coverage('none', 'failed'),
      permissions: ['classification.run.execute'],
      pendingAfterEnqueue: true,
    })
    await loadedMonth()
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة يدوياً' }))

    await screen.findByText('جارٍ تحديث التصنيف تلقائياً…')
    expect(postedRequests).toBe(2)
    expect(monthRequests).toBeGreaterThan(1)
  })
})

function personDayRow(date: string, actual: number, basic: number, overtime: number) {
  return {
    id: `01PDAY00000000000${date.replaceAll('-', '')}`, legal_entity_id: 'TAJWAL', person_id: PERSON_ID,
    entry_date: date, total_actual_seconds: actual, summed_contract_seconds: actual,
    interval_union_seconds: null, overlap_seconds: null, cross_contract_overlap_open: false,
    statutory_basic_seconds: basic,
    statutory_overtime_seconds: overtime, contract_count: 1, contributing_contract_ids: ['01CONTRACT000000T4COV01'],
    trace_id: null, concurrency_check_kind: 'day_sum_only', over_16h: false, over_24h: false,
    statutory_day_seconds: 28_800, computed_at: '2026-08-31T09:00:00.000Z', superseded_at: null, superseded_by: null,
  }
}

// The demo's July 5 / July 7 shape: attendance, roster-capped basic, the two overtime kinds
// and the statutory compliance split must read as four different things, not one number.
describe('T-4 terminology: attendance vs payable vs overtime vs compliance', () => {
  it('separates attendance, roster, payable basic and the two overtime kinds', async () => {
    await mount({
      coverage: coverage('complete'),
      totals: totals({
        device: { seconds: 27_120 + 44_760 },
        payable: { seconds: 27_000 + 45_000 },
        required: { seconds: 21_600 + 43_200 },
        basic: { seconds: 21_600 + 43_200 },
        ot_authorised: { seconds: 0 },
        ot_unauthorised: { seconds: 5_400 + 1_800 },
        rest: { seconds: 0 },
        holiday: { seconds: 0 },
      }),
      personDayRows: [personDayRow('2026-08-05', 27_000, 27_000, 0), personDayRow('2026-08-07', 45_000, 28_800, 16_200)],
    })
    await loadedMonth()

    expect(screen.queryByText('فعلي (مدفوع)')).toBeNull()
    const attendance = screen.getByTestId(TESTIDS.t4.totalActual)
    expect(attendance.querySelector('label')?.textContent).toBe('الحضور حسب البصمات')
    expect(attendance.querySelector('.num')?.textContent).toMatch(/^20(\.0+)?/)
    expect(screen.getByText('بعد التقريب — ليس بالضرورة مدفوعاً')).toBeTruthy()
    expect(screen.getByText('المطلوب حسب الروستر')).toBeTruthy()
    expect(screen.getByText('الساعات الأساسية المستحقة')).toBeTruthy()
    expect(screen.getByText('إضافي مفوَّض')).toBeTruthy()
    expect(screen.getByText('يُدفع كإضافي')).toBeTruthy()
    expect(screen.getByText('إضافي غير مفوَّض')).toBeTruthy()
    expect(screen.getByText('حضور زائد مسجَّل — لا يُدفع إلا بعد تفويضه')).toBeTruthy()

    const card = await screen.findByTestId(TESTIDS.t4.personDayClassification)
    expect(screen.getByText('الامتثال لساعات العمل القانونية')).toBeTruthy()
    expect(card.textContent).toContain('لأغراض الامتثال فقط — لا يغيّر الأجر مباشرة.')
    expect(card.textContent).toContain('ضمن الحد اليومي القانوني')
    expect(card.textContent).toContain('فوق الحد اليومي القانوني')
    expect(card.textContent).not.toContain('أساسي نظامي')
    expect(card.textContent).not.toContain('إضافي نظامي')
  })

  // The 01/09 question: a 12 h shift rostered and worked in full is 12 basic / 0 paid
  // overtime for pay, and still 8 within + 4 above the legal day for compliance. Both stay
  // on screen; the compliance 4 is never worded or coloured as overtime.
  it('shows a fully rostered 12 h day as 12 basic / 0 overtime in pay and 8 + 4 in the legal view', async () => {
    await mount({
      coverage: coverage('complete'),
      totals: totals({
        device: { seconds: 43_620 },
        payable: { seconds: 43_200 },
        required: { seconds: 43_200 },
        basic: { seconds: 43_200 },
        ot_authorised: { seconds: 0 },
        ot_unauthorised: { seconds: 0 },
        rest: { seconds: 0 },
        holiday: { seconds: 0 },
      }),
      personDayRows: [personDayRow('2026-08-05', 43_200, 28_800, 14_400)],
    })
    await loadedMonth()

    // Pay: labels and meaning unchanged, 12 basic and 0 in both overtime kinds.
    const payTotals = screen.getByTestId(TESTIDS.t4.monthTotals)
    const payField = (label: string) => {
      const field = Array.from(payTotals.children).find((child) => child.querySelector('label')?.textContent?.startsWith(label))
      if (!field) throw new Error(`pay field «${label}» is missing`)
      return field.querySelector('.num')?.textContent ?? ''
    }
    expect(payField('المطلوب حسب الروستر')).toMatch(/^12(\.0+)?$/)
    expect(payField('الساعات الأساسية المستحقة')).toMatch(/^12(\.0+)?$/)
    expect(payField('إضافي مفوَّض')).toMatch(/^0(\.0+)?$/)
    expect(payField('إضافي غير مفوَّض')).toMatch(/^0(\.0+)?$/)
    expect(screen.getByText('يُدفع كإضافي')).toBeTruthy()

    // Compliance: visible although every hour is rostered and basic.
    const card = await screen.findByTestId(TESTIDS.t4.personDayClassification)
    const day = card.querySelector(`[data-row-key="2026-08-05"]`) as HTMLElement
    expect(day, 'the compliance day is hidden').toBeTruthy()
    const within = Array.from(day.querySelectorAll('span')).find((el) => el.firstChild?.textContent?.startsWith('ضمن الحد اليومي القانوني'))
    const above = Array.from(day.querySelectorAll('span')).find((el) => el.firstChild?.textContent?.startsWith('فوق الحد اليومي القانوني'))
    expect(within?.querySelector('.num')?.textContent).toMatch(/^8(\.0+)?$/)
    expect(above?.querySelector('.num')?.textContent).toMatch(/^4(\.0+)?$/)
    // The legal 4 is neither called overtime nor painted as a warning.
    expect(day.textContent).not.toMatch(/إضافي|overtime/i)
    expect(above?.querySelector('.num')?.className).not.toMatch(/amber|red|rose/)
    // The explicit no-direct-pay-effect copy and the limit it measures against.
    expect(card.textContent).toContain('لأغراض الامتثال فقط — لا يغيّر الأجر مباشرة.')
    expect(card.textContent).toContain('الساعات فوق هذا الحد ليست ساعات إضافية مدفوعة')
    expect(card.textContent).toMatch(/الحد اليومي القانوني \(8(\.0+)? ساعات\)/)
    // No developer text (API routes) reaches the user.
    expect(card.textContent).not.toMatch(/GET \/|\/classification\//)
    // The pay totals and the compliance section stay separate surfaces.
    expect(payTotals.contains(card)).toBe(false)
    expect(card.contains(payTotals)).toBe(false)
  })
})
