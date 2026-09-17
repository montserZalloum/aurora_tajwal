import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  EosAccrualResponse,
  EosAccrualRow,
  PersonListRow,
  ResolutionTrace,
  TerminatePreviewResponse,
} from '@tajwal/contracts'
import E10EndOfService from '../../src/pages/employee/E10EndOfService'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * E-10 «نهاية الخدمة» — the wired screen (`E10EndOfService.tsx`).
 *
 * `spec.md` («5. Frontend wiring», the E-10 row — the brief's «§6.5»):
 *
 *   > **E-10**: person picker → `/eos/{id}?as_of=`; the trace on the accrued figure
 *   > (`WhyThisNumber`); termination reason → `/terminate` preview → settlement; the
 *   > `unconfirmed` badge on the template parameters.
 *
 * `gate.md` §3 item 10: *"the seeded person hired 2023-06-01 on 600 shows the accrued
 * figure that matches the hand calculation in `eos-from-hire-date.spec.ts`, with the
 * `unconfirmed` badge on the template parameters."*
 *
 * PINS.
 *   · `GET /eos/{person_id}?as_of=` · `POST /eos/{person_id}/terminate` — spec.md §4
 *     (`eos.ts` route table).
 *   · `EosAccrualResponse` — `packages/contracts/src/payroll/eos.ts:28`;
 *     `EosTemplateParameters` (`unconfirmed: z.literal(true)`) — `eos.ts:17-25`;
 *     `TerminatePreviewResponse.settlement_preview.net_payable` — `eos.ts:50-58`.
 *   · The golden `1900.6160` is `gates/p5/eos-from-hire-date.spec.ts:24-26,77`: 1157
 *     service days ÷ 365.25 × 600.0000 = 3.167693… years × 600 = **1900.6160** (DD-6,
 *     PD-369). It is NOT recomputed here — the string is served and rendered as given
 *     (INV-5; `fmtMoneyString` groups it to `1,900.6160`).
 *   · The trace is `ResolutionTrace` (`packages/contracts/src/rules/trace.ts:42`);
 *     the renderer maps kinds through `TRACE_LAYER_BY_KIND` (`trace.ts:57-64`), so a
 *     `formula` step draws as `أولوية` and a `rounding` step as `ناتج`.
 *   · `net_payable` of `1900.6160` truncated once is `'1900.61'` (INV-6, `netPayableString`,
 *     `rows.ts:80-82`).
 *
 * The approved page (PD-6) today reads `EMPLOYEES` / `employeeByJobNo` and computes the
 * accrual locally (`diffYMD`, `eosTiers`); no request leaves the browser. Every assertion
 * below fails on that state — a route never called, or a wire string absent — which is
 * the red this file exists for. `pnpm typecheck` compiles it against today's tree
 * (`E10EndOfService.tsx` exists; the `src/api/eos.ts` module the wiring lane creates is
 * NOT imported — a spec that cannot compile is a broken build, not a red test).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E10 = screenDef('E-10')

// ── the fixture ─────────────────────────────────────────────────────────────

const PERSON_ID = '01PERSON0000000000E10EOS01'
const JOB_NO = '80431'
const PERSON_NAME = 'سالم حسين المجالي'
const AS_OF = '2026-08-01'
const TRACE_ID = '01TRACE000000000E10EOS01'

/** `gates/p5/eos-from-hire-date.spec.ts:24-26` — the hand arithmetic, served verbatim. */
const ACCRUED = '1900.6160'
const SERVICE_YEARS = '3.167693'
const LAST_BASIC_WAGE = '600.0000'
const SERVICE_DAYS = 1157
/** The first INV-6 cut of `ACCRUED`: `trunc(1900.6160, 2)` = `1900.61` (rows.ts:80). */
const NET_PAYABLE = '1900.61'

const PERSON_ROW: PersonListRow = {
  id: PERSON_ID,
  master_job_number: JOB_NO,
  name_ar: PERSON_NAME,
  status: 'active',
  sites: ['SHD'],
  attendance_types: ['شهري'],
  tags: [],
  merged: false,
}

const EOS_ROW: EosAccrualRow = {
  id: '01EOSACCRUAL00000E10EOS01',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ID,
  as_of: AS_OF,
  hire_date: '2023-06-01',
  service_days: SERVICE_DAYS,
  service_years: SERVICE_YEARS,
  last_basic_wage: LAST_BASIC_WAGE,
  template_code: 'eos',
  enrolment_date: null,
  enrolled_service_share: '0.000000',
  accrued: ACCRUED,
  trace_id: TRACE_ID,
  confirmed: false,
}

/** `eos.ts:28-40` — the accrual with its trace link and its `unconfirmed` parameters. */
const EOS_RESPONSE: EosAccrualResponse = {
  person_id: PERSON_ID,
  as_of: AS_OF,
  service_days: SERVICE_DAYS,
  service_years: SERVICE_YEARS,
  last_basic_wage: LAST_BASIC_WAGE,
  accrued: ACCRUED,
  template_code: 'eos',
  template_parameters: {
    months_per_year: 1,
    year_basis: '365.2500',
    enrolled_service_share: '0.0000',
    wage_base: 'last_basic_wage',
    accrue_after_ssc_enrolment: false,
    unconfirmed: true,
  },
  trace_id: TRACE_ID,
  confirmed: false,
}

/** `trace.ts:26-40` — the ordered steps of the DD-6 accrual (PD-369). */
const TRACE_FORMULA_LABEL = 'صيغة المكافأة — شهر عن كل سنة خدمة'
const TRACE_ROUNDING_LABEL = 'قطع المكافأة إلى أربع خانات عشرية'

const TRACE: ResolutionTrace = {
  id: TRACE_ID,
  subject: { entity: 'person', person_id: PERSON_ID, as_of: AS_OF },
  producedValue: { service_days: SERVICE_DAYS, service_years: SERVICE_YEARS, accrued: ACCRUED },
  steps: [
    {
      kind: 'input',
      label: 'مدة الخدمة من تاريخ التعيين',
      from: 'person.hire_date 2023-06-01',
      value: String(SERVICE_DAYS),
      unit: 'يوم',
    },
    {
      kind: 'parameter',
      label: 'معاملات قالب نهاية الخدمة',
      from: 'template defaults (unconfirmed)',
      value: 'months_per_year=1, year_basis=365.25',
    },
    {
      kind: 'formula',
      label: TRACE_FORMULA_LABEL,
      from: 'eos',
      expr: `${SERVICE_DAYS} ÷ 365.25 × ${LAST_BASIC_WAGE} × 1`,
      value: ACCRUED,
      unit: 'JOD',
    },
    {
      kind: 'rounding',
      label: TRACE_ROUNDING_LABEL,
      from: 'INV-6 — the first truncation site',
      value: ACCRUED,
      unit: 'JOD',
    },
  ],
  ruleSetId: 'RS-EOS-1',
  ruleSetVersion: 1,
  computedAt: '2026-08-01T06:00:00+03:00',
}

/** `eos.ts:50-58` — the termination preview; `net_payable` is the wire's 2-dp string. */
const TERMINATE_RESPONSE: TerminatePreviewResponse = {
  eos_accrual: EOS_ROW,
  settlement_preview: {
    gross: ACCRUED,
    deductions: '0.0000',
    net: ACCRUED,
    net_payable: NET_PAYABLE,
  },
}

// ── the fetch stub (PD-164 — no msw; the house `vi.stubGlobal('fetch')`) ─────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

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
          message_en: `e10.spec.tsx has no route for ${method} ${url}`,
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

/** Every read the wired E-10 makes: the person catalogue, the accrual, its trace, terminate. */
function serveE10(terminate: Reply = { body: TERMINATE_RESPONSE }) {
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: { rows: [PERSON_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/eos\/[^/?]+(\?.*)?$/, { body: EOS_RESPONSE })
  serve('GET', new RegExp(`^/api/traces/${TRACE_ID}$`), { body: TRACE })
  serve('POST', /^\/api\/eos\/[^/]+\/terminate$/, terminate)
}

function eosCalls() {
  return calls.filter((call) => call.method === 'GET' && /^\/api\/eos\//.test(call.url))
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E10.path]}>
        <E10EndOfService screen={E10} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * PD-423: the person control is a server-backed picker, not a `<select>` over the first
 * page. Type the name (≥2 characters), wait for `/persons?q=…`, then pick the option.
 *
 * Best-effort: on today's page the option never appears, and each `it()` below must fail
 * on ITS OWN assertion (the route it names, the figure it names), not on this helper.
 */
async function pickPerson() {
  try {
    const input = await waitFor(() => screen.getByPlaceholderText('اسم أو رقم وظيفي…'), {
      timeout: 1500,
    })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: PERSON_NAME } })
    // Wait for the debounced server search before picking — otherwise the first-page row
    // (still rendered while the debounce is pending) would be chosen and no q= would fire.
    await waitFor(
      () =>
        expect(
          calls.some((call) => call.method === 'GET' && /^\/api\/persons\?q=/.test(call.url)),
        ).toBe(true),
      { timeout: 2000 },
    )
    const option = await waitFor(() => screen.getAllByTestId('person-picker-option')[0], {
      timeout: 2000,
    })
    fireEvent.click(option)
  } catch {
    // The case's own assertion is the red.
  }
}

// ── the accrual read (spec §5 E-10: `/eos/{id}?as_of=`) ─────────────────────

describe('E-10 reads the accrual from /eos/{id}?as_of= and renders the wire figure', () => {
  it('calls GET /api/eos/{person} with as_of, and shows 1900.6160 at the wire scale', async () => {
    serveE10()
    mount()
    await pickPerson()

    await waitFor(() =>
      expect(
        eosCalls().length,
        'E-10 sent nothing to GET /api/eos/{id}?as_of= — the accrual is still the local `eosTiers` math',
      ).toBeGreaterThan(0),
    )
    const [request] = eosCalls()
    const url = new URL(request.url, 'http://e10.test')
    expect(url.pathname, 'the accrual read named a route other than /payroll/eos/{id}').toBe(
      `/api/eos/${PERSON_ID}`,
    )
    expect(url.searchParams.get('as_of'), 'the accrual read carries no as_of').toBeTruthy()

    // INV-5: the amount is the served string, never a locally-priced number. `fmtMoneyString`
    // groups the integer part and passes the fraction through at the scale the server sent.
    await waitFor(() =>
      expect(
        screen.getAllByText('1,900.6160').length,
        'the served accrued figure «1900.6160» is not on screen — E-10 still computes it locally',
      ).toBeGreaterThan(0),
    )
    expect(
      [...document.querySelectorAll('.num')].some((el) =>
        (el.textContent ?? '').includes('1,900.6160'),
      ),
      'the accrued figure is rendered outside `.num` — it will not be monospace/LTR (DS-11)',
    ).toBe(true)

    // PD-423: the person control searches the register, not just the first page.
    expect(
      calls.some((call) => call.method === 'GET' && /^\/api\/persons\?q=/.test(call.url)),
      'the person picker never sent a q= search to GET /api/persons',
    ).toBe(true)
  })

  it('names the person the SERVER sent, never the prototype roster', async () => {
    serveE10()
    mount()
    await pickPerson()

    await waitFor(() =>
      expect(
        screen.getAllByText(new RegExp(PERSON_NAME)).length,
        'the served person is not on screen',
      ).toBeGreaterThan(0),
    )
  })
})

// ── the unconfirmed badge (gate.md §3 item 10; DD-6) ────────────────────────

describe('E-10 badges the template parameters as unconfirmed (DD-6; gate §3.10)', () => {
  it('renders the template parameters with an unconfirmed badge, because counsel has not signed DD-6', async () => {
    serveE10()
    mount()
    await pickPerson()

    // `EosTemplateParameters.unconfirmed` is `z.literal(true)` (`eos.ts:24`) and the
    // accrual's own `confirmed` is `false`: the figure is shown, and it is marked as not
    // yet signed off, exactly as gate §3.10 asks. A parameter block that hides the badge
    // states a confidence the customer has not given.
    await waitFor(() =>
      expect(
        screen.getAllByText(/غير مؤكّد|غير مؤكد|unconfirmed/i).length,
        'the template parameters render no unconfirmed badge',
      ).toBeGreaterThan(0),
    )
  })
})

// ── «لماذا هذا الرقم؟» over the served trace (spec §5 E-10) ─────────────────

describe('E-10 opens WhyThisNumber over the served trace', () => {
  it('fetches /api/traces/{trace_id} and draws the formula and rounding steps', async () => {
    serveE10()
    mount()
    await pickPerson()

    const marker = await waitFor(
      () => {
        const found = document.querySelector<HTMLElement>('button[title="لماذا هذا الرقم؟"]')
        if (!found) throw new Error('E-10 exposes no «لماذا هذا الرقم؟» control')
        return found
      },
      { timeout: 3000 },
    )
    fireEvent.click(marker)

    await waitFor(
      () =>
        expect(
          calls.some((call) => call.method === 'GET' && call.url === `/api/traces/${TRACE_ID}`),
          `no GET /api/traces/${TRACE_ID} — the accrued figure has no trace action`,
        ).toBe(true),
      { timeout: 3000 },
    )

    // The opened disclosure's own chrome (unique to `src/ui/Trace.tsx`) proves the shared
    // component drew it, and the labels prove the SERVED steps reached it.
    await waitFor(() => expect(screen.getByText('§4.5 · G1')).toBeTruthy())
    expect(screen.getByText('الناتج النهائي')).toBeTruthy()
    expect(screen.getByText(TRACE_FORMULA_LABEL)).toBeTruthy()
    expect(screen.getByText(TRACE_ROUNDING_LABEL)).toBeTruthy()

    // `TRACE_LAYER_BY_KIND` (`trace.ts:57-64`): `formula` → أولوية, `rounding` → ناتج.
    expect(screen.getByText('أولوية')).toBeTruthy()
    expect(screen.getByText('ناتج')).toBeTruthy()
  })
})

// ── the termination preview (spec §5 E-10: `/terminate` → settlement) ────────

describe('E-10 previews the settlement on terminate (spec §5 E-10; gate §3.10)', () => {
  it('POSTs /api/eos/{id}/terminate and renders the served net_payable', async () => {
    serveE10()
    mount()
    await pickPerson()

    const action = await waitFor(
      () => {
        const found = screen
          .queryAllByRole('button')
          .find((button) => /اعتماد التسوية|إنهاء الخدمة|صرف/i.test(button.textContent ?? ''))
        if (!found) throw new Error('E-10 has no terminate/approve action')
        return found as HTMLButtonElement
      },
      { timeout: 3000 },
    )
    fireEvent.click(action)

    await waitFor(
      () =>
        expect(
          calls.some(
            (call) => call.method === 'POST' && /^\/api\/eos\/[^/]+\/terminate$/.test(call.url),
          ),
          'the approve action sent nothing to POST /api/eos/{id}/terminate',
        ).toBe(true),
      { timeout: 3000 },
    )

    const [terminate] = calls.filter(
      (call) => call.method === 'POST' && /\/terminate$/.test(call.url),
    )
    const body = JSON.parse(String(terminate?.init.body ?? '{}')) as Record<string, unknown>
    expect(
      typeof body.termination_date,
      'the terminate body names no termination_date',
    ).toBe('string')

    // The preview's `net_payable` is the 2-dp wire string (`eos.ts:56`), truncated once
    // from the accrual: `1900.6160` → `1900.61` (INV-6). It is rendered, not recomputed.
    await waitFor(() =>
      expect(
        screen.getAllByText('1,900.61').length,
        'the served settlement net_payable «1900.61» is not on screen',
      ).toBeGreaterThan(0),
    )
  })
})
