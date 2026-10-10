import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import P02PayrollRun from '../../src/pages/payroll/P02PayrollRun'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/** PD-542 · plan §E: P-2 renders the classification 409 and gates its reasoned override. */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P2 = screenDef('P-2')
const PERIOD_ID = '01ACCOUNTINGPERIOD000000001'
const DEPARTMENT_ID = '01DEPARTMENT000000000001'
const PERIOD = '2026-09'
const GAP_RESPONSE = {
  code: 'ClassificationIncomplete',
  message_ar: 'لا يمكن بدء الرواتب قبل اكتمال تصنيف سجلات الحضور',
  message_en: 'classification is incomplete',
  details: {
    missing: 1,
    stale: 1,
    halted: 1,
    gaps: [{
      contract: '01EMPLOYMENTCONTRACT000001',
      person_name_ar: 'سلمى الحسن',
      job_no: 'JOB-104',
      date: '2026-09-04',
      gap: 'missing',
      halt: { subject: '01PERSON000001', code: 'AmbiguousRuleResolution', rules: ['RULE-A', 'RULE-B'] },
    }],
    total_gaps: 2,
    scope: { accounting_period_id: PERIOD_ID, pay_cycle_id: null },
  },
  trace_id: 'TRACE-PD542-1',
}

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

function serveBase(options: { permissions?: string[]; start?: Reply } = {}) {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
    body: {
      rows: [{
        accounting_period_id: PERIOD_ID,
        department_id: DEPARTMENT_ID,
        year_month: PERIOD,
        status: 'open',
        blocking: [],
        target_day: null,
        days_late: 0,
        alert: false,
      }],
      total_row_count: 1,
    },
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/pay-cycles(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: {
      rows: [{
        id: '01REASONCODE000000000000P12',
        domain: 'payroll',
        system_key: 'payroll.classification_override',
        name_ar: 'احتساب الرواتب رغم نقص تصنيف أيام الدوام',
        name_en: null,
        requires_note: true,
        requires_approval: true,
        created_at: '2026-01-01T00:00:00.000Z',
        retired_at: null,
      }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'USER-1', login: 'payroll', display_name: 'محاسب الرواتب' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: options.permissions ?? ['payroll.run.execute', 'payroll.run.override_classification'],
      scopes: [],
      field_visibility: {},
    },
  })
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('POST', /^\/api\/payroll\/runs$/, options.start ?? { status: 409, body: GAP_RESPONSE })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P2.path]}>
        <P02PayrollRun screen={P2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function startMonthlyRun() {
  const picker = await screen.findByLabelText('القسم × الشهر') as HTMLSelectElement
  await waitFor(() => expect(picker.value).toBe(`${DEPARTMENT_ID}|${PERIOD}`))
  fireEvent.click(screen.getByRole('button', { name: 'احتساب الرواتب' }))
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
})

describe('P-2 classification refusal and override (PD-542 · plan §E)', () => {
  it('shows the 409 refusal, first gap details, and the department-month readiness link', async () => {
    serveBase()
    mount()
    await startMonthlyRun()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p2.classificationRefusal)).toBeTruthy())
    expect(document.body.textContent).toContain('لا يمكن احتساب الرواتب: تصنيف أيام الدوام غير مكتمل (')
    expect(document.body.textContent).toContain('سلمى الحسن')
    expect(document.body.textContent).toContain('JOB-104')
    expect(document.body.textContent).toContain('ناقص')
    expect(document.body.textContent).toContain('تعارض بين قواعد التصنيف')
    expect(screen.getByRole('link', { name: 'افتح جاهزية التصنيف' }).getAttribute('href'))
      .toBe(`/payroll/close?department=${DEPARTMENT_ID}&period=${PERIOD}`)
  })

  it('PD-673 R10: an unassessed DAY renders as its own kind with the server instruction, not as «قديم»', async () => {
    // The regression this pins: the screen used to render `gap === 'missing' ? 'ناقص' : 'قديم'`,
    // so the third kind fell through to «قديم» — «stale», which is a different problem (an
    // out-of-date classification) and tells the operator nothing about the undecided day.
    serveBase({ start: {
      status: 409,
      body: {
        code: 'ClassificationIncomplete',
        message_ar: 'لا يمكن بدء الرواتب قبل اكتمال تصنيف أيام الدوام: أيام دوام لم تُحسم بعد، سجّل الحضور أو احسم اليوم من سياسة الغياب',
        message_en: 'classification is incomplete',
        details: {
          missing: 0,
          stale: 0,
          halted: 0,
          unassessed_days: 1,
          gaps: [{
            contract: '01EMPLOYMENTCONTRACT000001',
            person_name_ar: 'سلمى الحسن',
            job_no: 'JOB-104',
            date: '2026-09-04',
            gap: 'unassessed_day',
            halt: null,
            message_ar: 'سلمى الحسن بتاريخ 2026-09-04: يوم دوام بلا حضور وبلا سياسة غياب تساويه: سجّل الحضور أو فعّل سياسة الغياب ثم أعد الحساب',
          }],
          total_gaps: 1,
          scope: { accounting_period_id: PERIOD_ID, pay_cycle_id: null },
        },
        trace_id: 'TRACE-PD542-1',
      },
    } })
    mount()
    await startMonthlyRun()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p2.classificationRefusal)).toBeTruthy())
    expect(document.body.textContent).toContain('يوم دوام لم يُحسم')
    expect(
      document.body.textContent,
      'the refusal must carry the per-row instruction, or the operator is told what is wrong ' +
        'and not what to do',
    ).toContain('سجّل الحضور أو فعّل سياسة الغياب')
    expect(
      document.body.textContent?.includes('قديم'),
      'the unassessed day must not be labelled stale — that is a different problem',
    ).toBe(false)
  })

  it('renders person-day names, job number, date and contracts for the non-overridable overlap 409', async () => {
    serveBase({ start: {
      status: 409,
      body: {
        code: 'CrossContractOverlapUnresolved',
        message_ar: 'لا يمكن بدء الرواتب حتى إصلاح تداخل العقود',
        message_en: 'cross-contract overlap remains unresolved',
        details: {
          operation: 'payroll_run_start',
          person_days: [{
            queue_item_id: 'RQ-OVERLAP-1',
            person_id: 'PERSON-OVERLAP-1',
            person_name_ar: 'ليان الحسن',
            job_no: 'JOB-661',
            entry_date: '2026-09-04',
            entry_date_label: '04/09/2026',
            employment_contract_ids: ['CONTRACT-A', 'CONTRACT-B'],
            attendance_record_ids: ['RECORD-A', 'RECORD-B'],
            contract_labels_ar: ['موقع التعبئة — فني', 'موقع الشحن — مراقب'],
            overlap_seconds: 4 * 3600,
          }],
        },
      },
    } })
    mount()
    await startMonthlyRun()

    const refusal = await screen.findByTestId(TESTIDS.p2.overlapRefusal)
    expect(refusal.textContent).toContain('ليان الحسن')
    expect(refusal.textContent).toContain('JOB-661')
    expect(refusal.textContent).toContain('04/09/2026')
    expect(refusal.textContent).toContain('موقع التعبئة — فني')
    expect(refusal.textContent).toContain('موقع الشحن — مراقب')
    expect(refusal.textContent).not.toContain('PERSON-OVERLAP-1')
    expect(refusal.textContent).not.toContain('CONTRACT-A')
    expect(refusal.textContent).not.toContain('CONTRACT-B')
    expect(refusal.textContent).not.toContain('RECORD-A')
    expect(screen.queryByRole('button', { name: 'احتساب رغم النقص' })).toBeNull()
  })

  it('shows the override only with permission and re-POSTs a reasoned classification_override', async () => {
    serveBase({ permissions: ['payroll.run.execute'] })
    mount()
    await startMonthlyRun()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p2.classificationRefusal)).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'احتساب رغم النقص' })).toBeNull()

    cleanup()
    routes = []
    calls = []
    serveBase()
    mount()
    await startMonthlyRun()
    await waitFor(() => expect(screen.getByRole('button', { name: 'احتساب رغم النقص' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'احتساب رغم النقص' }))

    const confirm = screen.getByRole('button', { name: 'تأكيد الاحتساب رغم النقص' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: '01REASONCODE000000000000P12' } })
    expect(confirm.disabled, 'RC-P12 requires a note').toBe(true)
    fireEvent.change(screen.getByLabelText('ملاحظة تجاوز نقص التصنيف'), { target: { value: 'موافقة مدير المشروع' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() => expect(calls.filter((call) => call.method === 'POST' && call.url === '/api/payroll/runs')).toHaveLength(2))
    const postCalls = calls.filter((call) => call.method === 'POST' && call.url === '/api/payroll/runs')
    const body = JSON.parse(String(postCalls[1]?.init.body ?? '{}')) as Record<string, unknown>
    expect(body['classification_override']).toEqual({
      reason_code_id: '01REASONCODE000000000000P12',
      note: 'موافقة مدير المشروع',
    })
    expect(body['accounting_period_id']).toBe(PERIOD_ID)
  })

  it.each([
    [403, 'لا تملك صلاحية بدء تشغيل الرواتب'],
    [422, 'ملاحظة السبب مطلوبة'],
  ])('renders an Arabic API message for %s responses', async (status, message) => {
    serveBase({ start: { status, body: {
      code: status === 403 ? 'PermissionDenied' : 'ValidationFailed',
      message_ar: message,
      message_en: 'request refused',
      details: {},
    } } })
    mount()
    await startMonthlyRun()
    await waitFor(() => expect(document.body.textContent).toContain(message))
  })
})
