import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  CoverageExceptionPreview,
  CoverageExceptionRow,
  DepartmentRow,
  EmploymentContractRow,
  PersonRow,
  SiteRow,
} from '@tajwal/contracts'
import R12CoverageExceptions from '../../src/pages/roster/R12CoverageExceptions'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-12 «استثناء تغطية مؤقت» against a stubbed `/api/coverage-exceptions`.
 *
 * The case: a 12-hour worker covers his absent colleague's shift as well as his own (24 h),
 * then rests on a day he was rostered to work (12 → 0). Σ before = Σ after = 24 h. The
 * stubbed `preview` computes balance from the posted draft the same way the server does
 * (Σ proposed − Σ baseline), so an edit that breaks the balance is answered as unbalanced
 * by the stub, not by a fixture that already knew.
 */

const R12: ScreenDef = (() => {
  const found = SCREENS.find((s) => s.id === 'R-12')
  if (!found) throw new Error('R-12 is missing from the screen registry')
  return found
})()

const hours = (h: number) => h * 3600

const LE = '01JLEGALENTITY000TAJWAL01'
const SITE_ID = '01JSITE00000000000JPMC001'
const DEPT_ID = '01JDEPT0000000000MINEA001'
const PERSON_ID = '01JPERSON000000000COVER01'
const ABSENT_PERSON_ID = '01JPERSON00000000ABSENT01'
const CONTRACT_ID = '01JCONTRACT0000000COVER01'
const ABSENT_CONTRACT_ID = '01JCONTRACT00000ABSENT001'
const ME_ID = '01JUSER00000000000ME00001'
const OTHER_USER_ID = '01JUSER0000000000OTHER001'
const EXCEPTION_ID = '01JCOVEREXC00000000000001'

const COVER_DATE = '2026-10-05'
const REST_DATE = '2026-10-06'
const REASON = 'غياب الزميل بسبب إجازة مرضية'

const SITE = {
  id: SITE_ID, legal_entity_id: LE, client_id: '01JCLIENT0000000000000CL2', code: 'JPMC',
  name_ar: 'الفوسفات — الشيدية', name_en: 'JPMC', geo_label: null, geo_lat: null, geo_lng: null,
  timezone: 'Asia/Amman', profile_id: null, tone: 'emerald', archived_at: null,
  created_by: 'seed', created_at: '2026-01-04T07:00:00.000Z',
} as unknown as SiteRow

const DEPARTMENT = {
  id: DEPT_ID, legal_entity_id: LE, site_id: SITE_ID, series_id: DEPT_ID, name_ar: 'التعدين — شفت A',
  name_en: null, opened_on: '2026-01-01', closed_on: null, outside_base_contract: false,
  price_list_override_id: null, cost_centre: null, headcount: 2, created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
} as unknown as DepartmentRow

const person = (id: string, name: string, job: string, contract: string) => ({
  id, legal_entity_id: LE, master_job_number: job, name_ar: name, name_en: null,
  nationality_id: null, hire_date: '2025-03-01', gender: 'male', status: 'active',
  ss_enrolled: true, ss_enrolled_from: null, ss_number: null, fingerprint_exempt: false,
  primary_contract_id: contract, phone: null, notes: null, merged_into_person_id: null,
  merged: false, archived_at: null, created_at: '2025-03-01T06:00:00.000Z',
}) as unknown as PersonRow

const PERSONS = [
  person(PERSON_ID, 'سامي عبدالله المعايطة', '11402', CONTRACT_ID),
  person(ABSENT_PERSON_ID, 'خالد محمود الحويطات', '11417', ABSENT_CONTRACT_ID),
]

const contract = (id: string, personId: string) => ({
  id, legal_entity_id: LE, person_id: personId, site_id: SITE_ID, department_id: DEPT_ID,
  work_package_id: null, job_title_id: '01JJOBTITLE000000OPER0001', grade_id: null,
  contract_type_id: null, attendance_type: 'شفتات', effective_from: '2025-03-01',
  effective_to: null, pay_rate_kind: 'monthly', billing_title_id: null, overtime_eligible: true,
  is_primary: true, pay_model_override_id: null, device_work_code: null,
  supersedes_contract_id: null, status: 'active', closed_reason_code_id: null, tags: [],
  created_at: '2025-03-01T06:00:00.000Z',
}) as unknown as EmploymentContractRow

const CONTRACTS = [contract(CONTRACT_ID, PERSON_ID), contract(ABSENT_CONTRACT_ID, ABSENT_PERSON_ID)]

/** The roster WITHOUT the exception: two 12-hour A1 work days, 06:00 → 18:00. */
const BASELINE: Record<string, { seconds: number; kind: 'work' | 'rest' }> = {
  '2026-10-04': { seconds: 0, kind: 'rest' },
  [COVER_DATE]: { seconds: hours(12), kind: 'work' },
  [REST_DATE]: { seconds: hours(12), kind: 'work' },
  '2026-10-07': { seconds: hours(12), kind: 'work' },
}

const baselineDay = (date: string) => {
  const b = BASELINE[date] ?? { seconds: 0, kind: 'rest' as const }
  return {
    source: 'segment' as const,
    day_kind: b.kind,
    seconds: b.seconds,
    pattern_code: 'A1',
    window: b.kind === 'work' ? { window_start: '06:00', window_end: '18:00', crosses_midnight: false } : null,
  }
}

type DraftDay = { date: string; day_kind: 'work' | 'rest'; seconds: number; window_start: string | null }

/** What the server answers for a draft: the same Σ-before vs Σ-after arithmetic it runs. */
function previewOf(days: readonly DraftDay[], extra: Partial<CoverageExceptionPreview> = {}): CoverageExceptionPreview {
  const out = days.map((d) => {
    const baseline = baselineDay(d.date)
    return {
      date: d.date,
      baseline,
      proposed: {
        day_kind: d.day_kind,
        seconds: d.seconds,
        window: d.day_kind === 'work'
          ? { window_start: d.window_start ?? '06:00', window_end: '06:00', crosses_midnight: d.seconds > hours(12) }
          : null,
      },
      changed: baseline.day_kind !== d.day_kind || baseline.seconds !== d.seconds,
    }
  })
  const baselineSeconds = out.reduce((s, d) => s + d.baseline.seconds, 0)
  const proposedSeconds = out.reduce((s, d) => s + d.proposed.seconds, 0)
  const difference = proposedSeconds - baselineSeconds
  const issues = difference === 0 ? [] : [{
    date: null,
    code: 'unbalanced' as const,
    message_ar: `مجموع الساعات المقترح يختلف عن الروستر بمقدار ${difference / 3600} ساعة`,
    message_en: 'unbalanced',
  }]
  return {
    employment_contract_id: CONTRACT_ID,
    person_id: PERSON_ID,
    person_name_ar: 'سامي عبدالله المعايطة',
    master_job_number: '11402',
    department_id: DEPT_ID,
    from_date: days[0]!.date,
    to_date: days[days.length - 1]!.date,
    days: out,
    baseline_seconds: baselineSeconds,
    proposed_seconds: proposedSeconds,
    difference_seconds: difference,
    balanced: difference === 0,
    issues,
    can_submit: issues.length === 0,
    baseline_hash: 'hash',
    absent_employment_contract_id: null,
    absent_person_name_ar: null,
    covered_shift_type_id: null,
    covered_position: null,
    ...extra,
  }
}

const PROPOSED_DAYS: DraftDay[] = [
  { date: COVER_DATE, day_kind: 'work', seconds: hours(24), window_start: '06:00' },
  { date: REST_DATE, day_kind: 'rest', seconds: 0, window_start: null },
]

function exceptionRow(over: Partial<CoverageExceptionRow> = {}): CoverageExceptionRow {
  return {
    id: EXCEPTION_ID,
    legal_entity_id: LE,
    status: 'pending',
    employment_contract_id: CONTRACT_ID,
    person_id: PERSON_ID,
    person_name_ar: 'سامي عبدالله المعايطة',
    master_job_number: '11402',
    department_id: DEPT_ID,
    department_name_ar: 'التعدين — شفت A',
    from_date: COVER_DATE,
    to_date: REST_DATE,
    reason: REASON,
    absent_employment_contract_id: ABSENT_CONTRACT_ID,
    absent_person_name_ar: 'خالد محمود الحويطات',
    covered_shift_type_id: null,
    covered_shift_name_ar: null,
    covered_position: 'بوابة 3',
    baseline_seconds: hours(24),
    proposed_seconds: hours(24),
    requested_by: OTHER_USER_ID,
    requested_by_name: 'مشرف الموقع',
    requested_at: '2026-10-04T09:00:00.000Z',
    decided_by: null,
    decided_by_name: null,
    decided_at: null,
    decision_note: null,
    revoked_by: null,
    revoked_by_name: null,
    revoked_at: null,
    revoke_reason: null,
    invalidated_at: null,
    invalidation_reason: null,
    days: [
      { date: COVER_DATE, baseline_source: 'segment', baseline_day_kind: 'work', baseline_seconds: hours(12), baseline_pattern_code: 'A1', day_kind: 'work', seconds: hours(24), window: { window_start: '06:00', window_end: '06:00', crosses_midnight: true } },
      { date: REST_DATE, baseline_source: 'segment', baseline_day_kind: 'work', baseline_seconds: hours(12), baseline_pattern_code: 'A1', day_kind: 'rest', seconds: 0, window: null },
    ],
    ...over,
  }
}

const listOf = <T,>(rows: readonly T[]) => ({ rows, total_row_count: rows.length, totals: {} })

const me = (permissions: string[]) => ({
  user: { id: ME_ID, login: 'me', display_name: 'أنا' },
  realm: 'staff',
  roles: ['project_manager'],
  permissions,
  scopes: [],
  field_visibility: {},
})

// ── the fetch stub ──────────────────────────────────────────────────────────────

type Recorded = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | undefined }
type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: (req: Recorded, match: RegExpExecArray) => Reply }

let routes: Route[] = []
let calls: Recorded[] = []
let exceptions: CoverageExceptionRow[] = []
let permissions: string[] = []

function serve(method: string, path: RegExp, reply: Reply | Route['reply']) {
  routes.unshift({ method, path, reply: typeof reply === 'function' ? reply : () => reply })
}

beforeEach(() => {
  routes = []
  calls = []
  exceptions = []
  permissions = ['rostering.coverage_exception.read', 'rostering.coverage_exception.request']

  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://tajwal.test')
    const recorded: Recorded = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      query: url.searchParams,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
    }
    calls.push(recorded)
    for (const route of routes) {
      const match = route.path.exec(recorded.path)
      if (!match || route.method !== recorded.method) continue
      const { status = 200, body } = route.reply(recorded, match)
      return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
    }
    return Promise.resolve(new Response(JSON.stringify({
      code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ', message_en: `r12.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
      details: {}, trace_id: 'x',
    }), { status: 501, headers: { 'content-type': 'application/json' } }))
  }))

  serve('GET', /^\/api\/auth\/me$/, () => ({ body: me(permissions) }))
  serve('GET', /^\/api\/sites$/, { body: listOf([SITE]) })
  serve('GET', /^\/api\/sites\/[^/]+\/departments$/, { body: listOf([DEPARTMENT]) })
  serve('GET', /^\/api\/sites\/[^/]+\/departments\/[^/]+\/contracts$/, { body: listOf(CONTRACTS) })
  serve('GET', /^\/api\/persons$/, { body: listOf(PERSONS) })
  serve('GET', /^\/api\/shift-types$/, { body: listOf([]) })
  serve('GET', /^\/api\/coverage-exceptions$/, () => ({ body: listOf(exceptions) }))
  serve('GET', /^\/api\/coverage-exceptions\/([^/]+)$/, (_req, m) => {
    const row = exceptions.find((e) => e.id === m[1])
    return row ? { body: row } : { status: 404, body: { code: 'NotFoundException', message_ar: 'غير موجود', message_en: '', details: {}, trace_id: 'x' } }
  })
  serve('POST', /^\/api\/coverage-exceptions\/propose$/, { body: previewOf(PROPOSED_DAYS, { compensating_rest_date: REST_DATE }) })
  serve('POST', /^\/api\/coverage-exceptions\/preview$/, (req) => ({ body: previewOf(req.body?.['days'] as DraftDay[]) }))
  serve('POST', /^\/api\/coverage-exceptions$/, (req) => {
    const row = exceptionRow({ id: '01JCOVEREXC00000000000NEW', requested_by: ME_ID, reason: String(req.body?.['reason']) })
    exceptions = [row, ...exceptions]
    return { status: 201, body: row }
  })
  serve('POST', /^\/api\/coverage-exceptions\/([^/]+)\/approve$/, (_req, m) => {
    exceptions = exceptions.map((e) => e.id === m[1] ? { ...e, status: 'approved', decided_by: ME_ID, decided_by_name: 'أنا', decided_at: '2026-10-04T10:00:00.000Z' } : e)
    return { status: 201, body: exceptions.find((e) => e.id === m[1]) }
  })
  serve('POST', /^\/api\/coverage-exceptions\/([^/]+)\/reject$/, (_req, m) => {
    exceptions = exceptions.map((e) => e.id === m[1] ? { ...e, status: 'rejected' } : e)
    return { status: 201, body: exceptions.find((e) => e.id === m[1]) }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R12.path]}>
        <R12CoverageExceptions screen={R12} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const callsTo = (method: string, path: RegExp) => calls.filter((c) => c.method === method && path.test(c.path))
const dayRow = (date: string) => document.querySelector<HTMLElement>(`[data-testid="r12-day-row"][data-row-key="${date}"]`)
const submitButton = () => screen.getByTestId('r12-submit') as HTMLButtonElement

async function proposeDefault() {
  // Wait until the contract picker holds the covering worker, so the propose names him.
  await waitFor(() => expect((screen.getByTestId('r12-contract') as HTMLSelectElement).value).toBe(CONTRACT_ID))
  fireEvent.click(screen.getByTestId('r12-propose'))
  await waitFor(() => expect(dayRow(COVER_DATE)).not.toBeNull())
}

describe('R-12 — the temporary coverage exception', () => {
  it('says what it is, and points a permanent change to R-6', async () => {
    mount()
    const explainer = screen.getByTestId('r12-explainer')
    expect(explainer.textContent).toContain('ليس عملاً إضافياً')
    expect(screen.getByTestId('r12-flip-link').getAttribute('href')).toBe('/roster/flip')
  })

  it('proposes a balanced distribution and shows every day before and after', async () => {
    mount()
    await proposeDefault()

    const propose = callsTo('POST', /^\/api\/coverage-exceptions\/propose$/)
    expect(propose).toHaveLength(1)
    expect(propose[0]!.body).toMatchObject({ employment_contract_id: CONTRACT_ID, compensating_rest_date: null })

    const cover = dayRow(COVER_DATE)!
    expect(within(cover).getByTestId('r12-day-before').textContent).toContain('12.0')
    expect(within(cover).getByTestId('r12-day-before').textContent).toContain('A1')
    expect((within(cover).getByTestId('r12-day-hours') as HTMLInputElement).value).toBe('24')
    expect((within(cover).getByTestId('r12-day-kind') as HTMLSelectElement).value).toBe('work')

    const rest = dayRow(REST_DATE)!
    expect((within(rest).getByTestId('r12-day-kind') as HTMLSelectElement).value).toBe('rest')
    expect(within(rest).getByTestId('r12-day-changed')).toBeTruthy()

    expect(screen.getByTestId('r12-balance').textContent).toContain('متوازن ✓')
    expect(screen.getByTestId('r12-total-before').textContent).toContain('24.0')
    expect(screen.getByTestId('r12-total-after').textContent).toContain('24.0')

    // Balanced, but no reason yet — the reason is required.
    expect(submitButton().disabled).toBe(true)
    fireEvent.change(screen.getByTestId('r12-reason'), { target: { value: REASON } })
    expect(submitButton().disabled).toBe(false)
  })

  it('an unbalanced edit shows the difference and keeps the request from being filed', async () => {
    mount()
    await proposeDefault()
    fireEvent.change(screen.getByTestId('r12-reason'), { target: { value: REASON } })
    expect(submitButton().disabled).toBe(false)

    fireEvent.change(within(dayRow(COVER_DATE)!).getByTestId('r12-day-hours'), { target: { value: '20' } })
    // Edited but not yet previewed: the old preview no longer matches the draft.
    expect(submitButton().disabled).toBe(true)

    await waitFor(() => expect(screen.getByTestId('r12-balance').textContent).toContain('غير متوازن'), { timeout: 3000 })
    expect(screen.getByTestId('r12-balance').textContent).toContain('-4.0')
    expect(screen.getByTestId('r12-balance').textContent).toContain('لا يضيف ولا ينقص')
    expect(screen.getAllByTestId('r12-issue').map((li) => li.textContent).join(' ')).toContain('يختلف عن الروستر')
    const preview = callsTo('POST', /^\/api\/coverage-exceptions\/preview$/).at(-1)!
    expect((preview.body?.['days'] as DraftDay[])[0]).toMatchObject({ date: COVER_DATE, seconds: hours(20) })
    expect(submitButton().disabled).toBe(true)
  })

  it('a day added at the edge starts as rostered, and the window stays balanced', async () => {
    mount()
    await proposeDefault()
    fireEvent.click(screen.getByTestId('r12-add-after'))
    await waitFor(() => expect(dayRow('2026-10-07')).not.toBeNull())
    // The roster says 07/10 is a 12-hour work day — once the preview answers, the new row holds that.
    await waitFor(() => {
      const added = dayRow('2026-10-07')!
      expect((within(added).getByTestId('r12-day-kind') as HTMLSelectElement).value).toBe('work')
      expect((within(added).getByTestId('r12-day-hours') as HTMLInputElement).value).toBe('12')
    }, { timeout: 3000 })
    await waitFor(() => {
      const last = callsTo('POST', /^\/api\/coverage-exceptions\/preview$/).at(-1)
      expect((last?.body?.['days'] as DraftDay[] | undefined)?.at(-1)).toMatchObject({ date: '2026-10-07', day_kind: 'work', seconds: hours(12) })
    }, { timeout: 3000 })
    await waitFor(() => expect(screen.getByTestId('r12-balance').textContent).toContain('متوازن ✓'), { timeout: 3000 })

    fireEvent.change(screen.getByTestId('r12-reason'), { target: { value: REASON } })
    await waitFor(() => expect(submitButton().disabled).toBe(false), { timeout: 3000 })
    fireEvent.click(screen.getByTestId('r12-remove-last'))
    expect(dayRow('2026-10-07')).toBeNull()
  })

  it('files the previewed draft with its reason', async () => {
    mount()
    await proposeDefault()
    fireEvent.change(screen.getByTestId('r12-reason'), { target: { value: REASON } })
    fireEvent.click(submitButton())

    await waitFor(() => expect(callsTo('POST', /^\/api\/coverage-exceptions$/)).toHaveLength(1))
    const body = callsTo('POST', /^\/api\/coverage-exceptions$/)[0]!.body!
    expect(body).toMatchObject({
      employment_contract_id: CONTRACT_ID,
      reason: REASON,
      absent_employment_contract_id: null,
      days: [
        { date: COVER_DATE, day_kind: 'work', seconds: hours(24), window_start: '06:00' },
        { date: REST_DATE, day_kind: 'rest', seconds: 0, window_start: null },
      ],
    })
    await waitFor(() => expect(screen.getByTestId('r12-submitted')).toBeTruthy())
  })

  it('shows approve and reject only to a holder of the approve permission', async () => {
    exceptions = [exceptionRow()]
    mount()
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-testid="r12-row"][data-row-key="${EXCEPTION_ID}"]`)
      expect(found).not.toBeNull()
      return found!
    })
    fireEvent.click(row)
    await waitFor(() => expect(screen.getByTestId('r12-detail')).toBeTruthy())
    expect(screen.getByTestId('r12-detail').textContent).toContain('خالد محمود الحويطات')
    expect(screen.queryByTestId('r12-approve')).toBeNull()
    expect(screen.queryByTestId('r12-reject')).toBeNull()
  })

  it('lets an approver approve another user\'s pending request', async () => {
    permissions = [...permissions, 'rostering.coverage_exception.approve']
    exceptions = [exceptionRow()]
    mount()
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-testid="r12-row"][data-row-key="${EXCEPTION_ID}"]`)
      expect(found).not.toBeNull()
      return found!
    })
    fireEvent.click(row)
    await waitFor(() => expect(screen.getByTestId('r12-approve')).toBeTruthy())
    expect(screen.getByTestId('r12-reject')).toBeTruthy()
    expect(screen.queryByTestId('r12-cancel')).toBeNull()

    fireEvent.click(screen.getByTestId('r12-approve'))
    expect(screen.getByTestId('dialog-coverage-approve')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    await waitFor(() => expect(callsTo('POST', /\/approve$/)).toHaveLength(1))
    expect(callsTo('POST', /\/approve$/)[0]!.path).toBe(`/api/coverage-exceptions/${EXCEPTION_ID}/approve`)
    expect(callsTo('POST', /\/approve$/)[0]!.body).toEqual({ note: null })
    await waitFor(() => expect(screen.getByTestId('r12-detail-status').textContent).toBe('معتمد'))
  })

  it('never offers approval of one\'s own request, and offers its withdrawal instead', async () => {
    permissions = [...permissions, 'rostering.coverage_exception.approve']
    exceptions = [exceptionRow({ requested_by: ME_ID })]
    mount()
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-testid="r12-row"][data-row-key="${EXCEPTION_ID}"]`)
      expect(found).not.toBeNull()
      return found!
    })
    fireEvent.click(row)
    await waitFor(() => expect(screen.getByTestId('r12-cancel')).toBeTruthy())
    expect((screen.getByTestId('r12-approve') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('r12-self-note')).toBeTruthy()
  })
})
