import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SS_COVERAGE_BASES,
  SS_POT_WARNINGS,
  SS_COVERAGE_BASIS_LABEL_AR,
  type SsAssessmentRow,
} from '@tajwal/contracts'
import P08SocialSecurity from '../../src/pages/payroll/P08SocialSecurity'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P-8 «تقدير الضمان الاجتماعي» against the real API (phase-5 spec §6.5 «P-8»; gate.md §3 item 5).
 *
 * The §6.5 line: *"assessments with distinct days and contributing statements; coverage
 * basis; pot warning requiring a reason on acknowledge; posting slip; reservation state;
 * override drawer; `ScopeChain` on the resolved `ss_policy`."* gate.md §3 item 5: *"a
 * person with a pot below actual shows the warning; acknowledging requires a reason; the
 * reservation state shows for a person whose primary period has not run."*
 *
 * Payloads, from the contracts:
 *   - `GET /api/ss-assessments?period=&site=&warning=` → `{rows, total_row_count}`
 *     (`ss.ts:12-24`); a row is `ssAssessmentRowSchema` (`rows.ts:465-488`) with
 *     `aggregated_days` (COUNT DISTINCT entry_date, §2.9 v1.1), `contributing_statement_ids`
 *     (BR-9b: the days are aggregated ACROSS statements), `coverage_basis` and `pot_warning`.
 *   - `coverage_basis` is the closed `SS_COVERAGE_BASES` (`enums.ts:208-217`, six values).
 *   - `pot_warning` is the closed `SS_POT_WARNINGS` (`enums.ts:219-226`, four values).
 *   - `POST /ss-assessments/{person}/{month}/acknowledge-warning` body
 *     `acknowledgeSsWarningSchema` `{reason_code_id, note}` (`ss.ts:35-40`) — a REASON is
 *     mandatory; `POST …/override` body `overrideSsAssessmentSchema`
 *     `{pot?, coverage_basis?, reason_code_id, note?}` (`ss.ts:26-33`).
 *
 * Approved UI (PD-6): `P08SocialSecurity.tsx` maps the module-local `SS_ASSESSMENTS` and
 * renders a local `ScopeChain`; its «حفظ التجاوز» only writes local `overrides` state.
 * Nothing reaches the network — every case is red.
 *
 * PIN-NEEDED: `ssAssessmentRowSchema` carries no `reserved` field, so the reservation
 * state for a person whose primary period has not run (`person_month_deduction.status`,
 * spec §2.9) has no wire home on this row. The case below pins it on the visible
 * deduction-status vocabulary (`DEDUCTION_STATUSES`, `enums.ts:100`) and the served
 * `posting_payslip_id`; a later task owes either a field or a companion read.
 *
 * msw is not installed (PD-164): `vi.stubGlobal('fetch', …)` + `serve(method, path, reply)`
 * with a 501 `NoRouteInSpec` envelope.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P8 = screenDef('P-8')

const MONTH = '2026-08'
const SITE = 'JPMC'
const TRACE_ID = '01TRACE000000000000SS00001'
const POSTING_SLIP = '01PAYSLIP000000000000SS001'
const STATEMENT_A = '01STATEMENT000000000000A'
const STATEMENT_B = '01STATEMENT000000000000B'
const WARNING_LABEL: Record<(typeof SS_POT_WARNINGS)[number], string> = {
  none: 'لا تنبيه',
  pot_below_actual: 'الوعاء أدنى من الأجر الفعلي',
  pot_above_actual: 'الوعاء أعلى من الأجر الفعلي',
  pot_above_ceiling: 'الوعاء يتجاوز السقف',
}

function assessment(over: Partial<SsAssessmentRow> = {}): SsAssessmentRow {
  return {
    person_id: '01PERSON000000000000SS001',
    person_name_ar: 'عامل الضمان الاجتماعي',
    master_job_number: '97123',
    year_month: MONTH,
    legal_entity_id: 'TAJWAL',
    employment_types: ['شهري'],
    aggregated_days: 9,
    contributing_contract_ids: ['01CONTRACT0000000000SS001'],
    contributing_statement_ids: [STATEMENT_A, STATEMENT_B],
    covered: true,
    coverage_basis: 'monthly_salaried',
    pot: '1000.0000',
    employee_share: '75.0000',
    employer_share: '142.5000',
    posting_payslip_id: POSTING_SLIP,
    posting_payslip_person_name_ar: 'عامل الضمان الاجتماعي',
    posting_payslip_master_job_number: '97123',
    posting_payslip_period_ref: MONTH,
    override_id: null,
    trace_id: TRACE_ID,
    pot_warning: 'none',
    warning_reason_code_id: null,
    warning_acknowledged_by: null,
    warning_acknowledged_at: null,
    ceiling_applied: null,
    payroll_run_id: '01RUN0000000000000000001',
    ...over,
  }
}

/** One row per coverage basis — all six members of the closed set. */
const BY_BASIS: SsAssessmentRow[] = SS_COVERAGE_BASES.map((basis, i) =>
  assessment({ person_id: `01PERSON-BASIS-${i}`, coverage_basis: basis, contributing_statement_ids: [`STMT-${basis}`] }),
)

/** One row per pot warning — all four members of the closed set. */
const BY_WARNING: SsAssessmentRow[] = SS_POT_WARNINGS.map((warning, i) =>
  assessment({
    person_id: `01PERSON-WARN-${i}`,
    pot_warning: warning,
    contributing_statement_ids: [`STMT-${warning}`],
    posting_payslip_id: warning === 'pot_below_actual' ? null : POSTING_SLIP,
  }),
)

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let fetchMock: ReturnType<typeof vi.fn>

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      return Promise.resolve(
        new Response(JSON.stringify(route.reply.body), {
          status: route.reply.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `p08.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

function serveAssessments(rows: SsAssessmentRow[] = [assessment()]) {
  serve('GET', /^\/api\/ss-assessments(\?.*)?$/, { body: { rows, total_row_count: rows.length } })
  serve('GET', /^\/api\/sites(\?.*)?$/, {
    body: { rows: [{ id: SITE, legal_entity_id: 'TAJWAL', client_id: 'C-1', code: 'JPMC', name_ar: 'منجم الفوسفات' }], total_row_count: 1, totals: {} },
  })
  // PD-571: SS reasons come from A-6's reference list, not from /reason-codes.
  serve('GET', /^\/api\/lookups\/ss-reasons(\?.*)?$/, {
    body: {
      rows: [{ id: 'RC-SS-1', code: 'RC-SS-1', name_ar: 'سبب اختبار', name_en: null, archived_at: null, usage_count: 0 }],
      total_row_count: 1,
      totals: { archived_count: 0, unreferenced_count: 1 },
    },
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P8.path]}>
        <P08SocialSecurity screen={P8} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  // Asserted by THROWING until the wire read happened AND its row rendered, so the
  // cases observe served data rather than the first paint.
  await waitFor(
    () => {
      if (callsTo('GET', /^\/api\/ss-assessments(\?.*)?$/).length === 0) {
        throw new Error('no read of /ss-assessments yet')
      }
      if (!(document.body.textContent ?? '').includes('عامل الضمان الاجتماعي')) {
        throw new Error('the served assessment has not rendered yet')
      }
    },
    { timeout: 1500 },
  ).catch(() => undefined)
}

function drawer(): HTMLElement {
  const panel = document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null
  return panel ?? document.body
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

/** Everything an enum member could be rendered as: text, an option value, a data attribute. */
function renderedTokens(): string {
  const attrs = Array.from(document.querySelectorAll('*'))
    .flatMap((el) => Array.from(el.attributes).map((a) => `${a.name}=${a.value}`))
    .join(' ')
  const options = Array.from(document.querySelectorAll('option')).map((o) => o.value).join(' ')
  return `${document.body.textContent ?? ''} ${attrs} ${options}`
}

describe('P-8 reads the assessments from the wire (spec §6.5 P-8; gate §3.5)', () => {
  it('GETs /ss-assessments with the period query and renders aggregated days + contributing statements', async () => {
    expect(P8.permission, 'P-8 registry permission drifted').toBe('payroll.ss.read')
    serveAssessments()
    mount()
    await settle()

    const reads = callsTo('GET', /^\/api\/ss-assessments(\?.*)?$/)
    if (reads.length === 0) {
      throw new Error(
        'P-8 reads no assessments from the server — it maps the module-local `SS_ASSESSMENTS` and ' +
          'invents the per-statement split with `seeded()`',
      )
    }
    const url = new URL(reads[0].url, 'http://p08.test')
    expect(url.searchParams.get('period'), 'the assessment read carries no `period`').toMatch(/^\d{4}-\d{2}$/)
    // BR-9b: the aggregated days and EVERY contributing statement id are on the row.
    await waitFor(() => expect(document.body.textContent ?? '', 'the served aggregated_days is absent').toMatch(/\b9\b/))
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the contributing statement count is absent').toContain('كشف مساهم'),
    )
    expect(document.body.textContent).not.toContain(STATEMENT_A)
    expect(document.body.textContent).not.toContain(STATEMENT_B)
  })

  it('names the assessed worker (person_name_ar + master_job_number), never the raw id (PD-423)', async () => {
    serveAssessments()
    mount()
    await settle()

    // The list joins `person`; the employee column shows «name — job number».
    await waitFor(() =>
      expect(
        document.body.textContent ?? '',
        'the joined person_name_ar is not rendered in the employee column',
      ).toContain('عامل الضمان الاجتماعي'),
    )
    expect(
      document.body.textContent ?? '',
      'the joined master_job_number is not rendered in the employee column',
    ).toContain('97123')
    expect(
      document.body.textContent ?? '',
      'the raw person id is still printed where a name belongs',
    ).not.toContain('01PERSON000000000000SS001')
  })

  it('represents every SS_COVERAGE_BASES member (the closed set, enums.ts:208)', async () => {
    serveAssessments(BY_BASIS)
    mount()
    await settle()
    expect(SS_COVERAGE_BASES.length, 'SS_COVERAGE_BASES moved').toBe(6)
    const text = document.body.textContent ?? ''
    for (const basis of SS_COVERAGE_BASES) {
      expect(
        text,
        `coverage basis «${basis}» has no Arabic label on P-8`,
      ).toContain(SS_COVERAGE_BASIS_LABEL_AR[basis])
      expect(text).not.toContain(basis)
    }
  })

  it('represents every SS_POT_WARNINGS member, a warning requiring a reason (enums.ts:219)', async () => {
    serveAssessments(BY_WARNING)
    mount()
    await settle()
    expect(SS_POT_WARNINGS.length, 'SS_POT_WARNINGS moved').toBe(4)
    const text = document.body.textContent ?? ''
    for (const warning of SS_POT_WARNINGS) {
      expect(text, `pot warning «${warning}» has no Arabic label on P-8`).toContain(WARNING_LABEL[warning])
      expect(text).not.toContain(warning)
    }
  })
})

describe('P-8 the warning and the reservation (gate §3.5)', () => {
  it('blocking: acknowledging a warning carries the mandatory reason_code_id', async () => {
    serveAssessments([assessment({ pot_warning: 'pot_below_actual', posting_payslip_id: null, pot: '300.0000' })])
    serve('POST', /^\/api\/ss-assessments\/[^/]+\/[^/]+\/acknowledge-warning$/, { body: { ok: true } })
    mount()
    await settle()

    if (!clickIf(/إقرار|إقرار التنبيه|acknowledge|تأكيد التنبيه/)) {
      throw new Error('P-8 exposes no acknowledge-warning control on a warned assessment')
    }
    // Without a reason the confirm is disabled (spec §5.5.6: a warning requires a reason).
    const confirm = Array.from(document.querySelectorAll('button')).find((b) =>
      /تأكيد|إقرار|حفظ/.test(b.textContent ?? ''),
    ) as HTMLButtonElement | undefined
    if (confirm && !confirm.disabled) {
      fireEvent.click(confirm)
      await new Promise((r) => setTimeout(r, 20))
      expect(
        callsTo('POST', /\/acknowledge-warning$/).length,
        'the warning was acknowledged with no reason — spec §5.5.6 requires one',
      ).toBe(0)
    }

    const reason = within(drawer()).queryAllByRole('combobox')[0] as HTMLSelectElement | undefined
    if (!reason) throw new Error('the acknowledge form exposes no reason-code control')
    fireEvent.change(reason, { target: { value: 'RC-SS-1' } })
    if (!clickIf(/تأكيد|إقرار|حفظ/)) throw new Error('the acknowledge form offers no confirm control')
    await waitFor(() => {
      if (callsTo('POST', /\/acknowledge-warning$/).length === 0) {
        throw new Error('the acknowledgement never reached POST …/acknowledge-warning')
      }
    })
    const [call] = callsTo('POST', /\/acknowledge-warning$/)
    expect(call.url).toBe(`/api/ss-assessments/${assessment().person_id}/${MONTH}/acknowledge-warning`)
    const body = bodyOf(call)
    expect(body.reason_code_id, 'the acknowledge body carries the chosen SS reason').toBe('RC-SS-1')
    expect(Object.keys(body).sort(), 'the acknowledge body is not `acknowledgeSsWarningSchema`').toEqual([
      'note',
      'reason_code_id',
    ])
  })

  it('shows the posting slip, and `reserved` for a person whose primary period has not run', async () => {
    serveAssessments([
      assessment({ person_id: '01PERSON-POSTED', posting_payslip_id: POSTING_SLIP }),
      assessment({ person_id: '01PERSON-RESERVED', posting_payslip_id: null }),
    ])
    mount()
    await settle()
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the served posting slip summary is absent').toContain('عامل الضمان الاجتماعي · 97123 · 2026-08'),
    )
    expect(document.body.textContent).not.toContain(POSTING_SLIP)
    // The reservation is the visible deduction status for a primary slip whose period has
    // not run (spec §2.9). PIN-NEEDED: the row carries no `reserved` field.
    expect(
      renderedTokens(),
      'no reservation state («reserved») is shown for the person whose posting slip is null',
    ).toMatch(/reserved|محجوز|حجز|رصيد محتفظ/iu)
  })
})

describe('P-8 the override drawer and the resolved policy chain (spec §6.5 P-8)', () => {
  it('POSTs the pot/coverage_basis override with a reason', async () => {
    serveAssessments()
    serve('POST', /^\/api\/ss-assessments\/[^/]+\/[^/]+\/override$/, { body: { ok: true } })
    mount()
    await settle()

    if (!clickIf(/تجاوز|override/)) throw new Error('P-8 exposes no override drawer control')
    const potInput = within(drawer()).queryAllByRole('spinbutton')[0]
    if (potInput) fireEvent.change(potInput, { target: { value: '1200.0000' } })
    const reason = within(drawer()).queryAllByRole('combobox')[0] as HTMLSelectElement | undefined
    if (!reason) throw new Error('the override drawer exposes no reason-code control')
    fireEvent.change(reason, { target: { value: 'RC-SS-1' } })
    if (!clickIf(/حفظ التجاوز|حفظ|تطبيق/)) throw new Error('the override drawer offers no save control')

    await waitFor(() => {
      if (callsTo('POST', /\/override$/).length === 0) {
        throw new Error('the override never reached POST …/override — `submitOverride()` writes local `overrides` state')
      }
    })
    const body = bodyOf(callsTo('POST', /\/override$/)[0])
    expect(Object.keys(body).sort(), 'the override body is not `overrideSsAssessmentSchema`').toEqual([
      'coverage_basis',
      'note',
      'pot',
      'reason_code_id',
    ])
    expect(body.reason_code_id, 'the override carries the chosen SS reason').toBe('RC-SS-1')
  })

  it('PD-571: the reason selects read A-6\'s «أسباب الضمان الاجتماعي», start unselected, and explain an empty list', async () => {
    serveAssessments([assessment({ pot_warning: 'pot_below_actual', posting_payslip_id: null, pot: '300.0000' })])
    serve('GET', /^\/api\/lookups\/ss-reasons(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: { archived_count: 0, unreferenced_count: 0 } } })
    mount()
    await settle()
    if (!clickIf(/إقرار|إقرار التنبيه|acknowledge|تأكيد التنبيه/)) throw new Error('no acknowledge control')
    await waitFor(() => expect(within(drawer()).getByText('لا توجد أسباب ضمان اجتماعي بعد')).toBeTruthy())
    const reason = within(drawer()).getByRole('combobox', { name: 'سبب الإقرار' }) as HTMLSelectElement
    expect(reason.value, 'nothing is pre-chosen').toBe('')
    expect(callsTo('GET', /^\/api\/reason-codes/), 'P-8 no longer reads /reason-codes').toHaveLength(0)
    expect(callsTo('GET', /^\/api\/lookups\/ss-reasons/).length).toBeGreaterThan(0)
  })

  it('renders the ScopeChain of the resolved ss_policy from the served trace', async () => {
    serveAssessments()
    serve('GET', /^\/api\/traces\//, {
      body: {
        id: TRACE_ID,
        subject: { person_id: assessment().person_id, year_month: MONTH },
        producedValue: null,
        steps: [
          { kind: 'input', label: 'أيام حضور مميزة', from: 'attendance_record:COUNT(DISTINCT entry_date)', value: '9', unit: 'days' },
          { kind: 'parameter', label: 'سياسة الضمان المطبقة', from: 'scope=site(JPMC) · ss_policy', ruleId: 'RULE-SS-JPMC' },
          { kind: 'formula', label: 'الوعاء', from: 'spec §2.9', expr: 'min(ss_registered_wage, 3733)' },
        ],
        ruleSetId: 'RS-1',
        ruleSetVersion: 1,
        computedAt: '2026-09-01T06:00:00+03:00',
      },
    })
    mount()
    await settle()
    if (!clickIf(/لماذا هذا الرقم/)) throw new Error('P-8 exposes no «لماذا هذا الرقم؟» control')
    await waitFor(() => {
      if (callsTo('GET', /^\/api\/traces\//).length === 0) {
        throw new Error('the trace control never read GET /api/traces/{id} — the chain is the local `buildTrace`')
      }
    })
    // The served scope chain renders through the shared `ScopeChain` chrome (site + kind level).
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the resolved ss_policy scope is not shown').toMatch(/ss_policy|سياسة الضمان/),
    )
    expect(document.body.textContent ?? '', 'the served policy rule id is absent').toContain('RULE-SS-JPMC')
  })
})
