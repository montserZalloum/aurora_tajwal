import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { financialAccountResponseSchema, type Maskable } from '@tajwal/contracts'
import E06FinancialAccount from '../../src/pages/employee/E06FinancialAccount'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * E-6 «الحساب المالي للموظف» against the real API (spec §4, §5 and §8).
 *
 * Automates gate.md §2's last row for this screen — *"each wired page renders
 * against [the API], shows `total_row_count`, and renders masked values verbatim"* —
 * and spec §5's bullet in full: *"E-6: `useFinancialAccount(personId)`; every section
 * renders its `EmptyState` with the phase-5 note and `RowCount 0`."* gate.md §3's
 * manual walk names no E-6 step at all: the human doing the gate opens E-1 through
 * E-8 and never this one. That is precisely why the automated row has to carry it
 * whole — nobody downstream is going to notice that this screen lies.
 *
 * What makes E-6 unlike every other screen in this wave: the endpoint is real and
 * the answer is EMPTY. spec §8's deviation table, verbatim — *"§6.2 E-6 · financial
 * account in P1 · wired to a real endpoint that returns empty ledgers · its data is
 * phase 5's; the screen still runs on the API, not on fake data."* So what is under
 * test here is not a table of rows. It is whether a screen with nothing to show can
 * still tell the truth about WHY it has nothing.
 *
 * A loading account, an empty account and a broken account are three different
 * facts about a person's money, and the prototype's grey `EmptyState` is a
 * plausible render of all three. A payroll accountant who opens this screen for
 * عتويل and sees «لا توجد حركات مالية مسجَّلة» cannot tell whether the man has no
 * advance, whether the ledger has not arrived yet, or whether the request died at
 * the proxy — and the third one is the one where he goes on to approve a second
 * advance on top of a live one. A screen that shows nothing for three different
 * reasons has told the reader nothing, while looking finished. Half of this file is
 * about that single sentence.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `ADVANCES`, `EMPLOYEES` and `LEAVE_TYPES` fixtures through
 * `buildOldAdvances`, `buildSchedule`, `buildLeaveBalances` and `buildLedger` in
 * `E06FinancialAccount.tsx` — a seeded RNG invents a closed advance, a repayment
 * schedule and seven leave balances for whoever is picked. Every assertion below
 * fails against that. That is the point.
 *
 * Written red in P1-T17's test half; made green by P1-T17 (`app/src/api/identity.ts`
 * + `E06FinancialAccount.tsx`).
 *
 * Three deliberate choices, stated once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md's row for this task
 *   says msw; msw is not installed, and `app/test/api-client.spec.ts`,
 *   `auth-boundary.spec.tsx` and the five p0 page specs already share a working
 *   fetch-stub pattern. One convention beats two.
 *
 *   THE ENDPOINT IS NOT LANDED, AND THIS FILE IS WHERE ITS SHAPE IS DECIDED. Unlike
 *   `a09.spec.tsx`, whose every payload was copied out of a landed controller,
 *   `api/src/kernel/identity/person.controller.ts` has no `financial-account` route
 *   and `packages/contracts` has no schema for one — `grep -rn financial` over the
 *   workspace finds `docs/` and `screens.ts` and nothing else. The only written
 *   statement of the shape is spec §4's row, `{advances: {rows: [],
 *   total_row_count: 0}, suspense: …, leave: …, as_of}`, and those ellipses are
 *   real. What fills them below is derived, never invented: the
 *   `{rows, total_row_count, totals}` envelope from CONVENTIONS §4; money — and
 *   every other decimal, days included — as STRINGS from the same place, because
 *   INV-5 does not stop at the network boundary; and the row fields from the phase-5
 *   tables that will one day fill them (`advance`, `advance_installment`,
 *   `leave_balance`, `suspense_balance` — phase-5 `spec.md` §1). Each fixture says
 *   where its fields come from. The T05 lane lands THIS shape or edits THIS FILE
 *   first: two shapes and one screen is how a client gets written for an API that
 *   nobody serves.
 *
 *   The person is named in the URL as `?person=<id>`. E-6's route
 *   (`/employee/financial-account`) carries no path parameter, and A-12 already
 *   takes its subject off the query string that way (`?set=`, gate.md §3.4). And it
 *   is a PERSON id, not a job number: a financial account belongs to the human
 *   being, not to one of his contracts — the witness here is عتويل علي سالم, who
 *   holds two live Cementra contracts (case A2) and exactly one ledger.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E6 = screenDef('E-6')

// ── the people ──────────────────────────────────────────────────────────────

/** عتويل علي سالم — spec §6's A2 witness. Two contracts, one financial account. */
const PERSON = '01PERSON00000000000000001'
/** زيد المشاقبة — the A3 witness. Here only to prove the screen reads the URL. */
const OTHER_PERSON = '01PERSON00000000000000002'

const ATWIL = 'عتويل علي سالم'
const ZAID = 'زيد المشاقبة'

// ── the response shape ──────────────────────────────────────────────────────

/** CONVENTIONS §4: `{rows, total_row_count, totals}`, on every list in the system. */
type ListEnvelope<T> = {
  rows: T[]
  /** Over the WHOLE filtered set, not the page. INV-9 is this field. */
  total_row_count: number
  /** Server-computed over the same whole set. Decimal strings. */
  totals: Record<string, string>
}

/**
 * One closed advance, from phase-5 `spec.md` §1's
 * `advance(id, person_id, requested_amount, approved_amount, voucher_no NOT NULL,
 * …, status, requested_at, …)`.
 *
 * `outstanding_balance` is BR-12's number and it is computed server-side for a
 * reason: *balance = total − POSTED repayments, never future-scheduled ones*. That
 * is Tadamon's 2,650 «متبقّي» mirage (case H6) — a screen that subtracts the whole
 * schedule from the principal reports an advance as settled while the money is
 * still out.
 */
type ApiAdvanceRow = {
  id: string
  person_id: string
  status: 'requested' | 'under_review' | 'approved' | 'disbursed' | 'completed' | 'rejected' | 'cancelled'
  requested_amount: string
  approved_amount: string | null
  /** INV-17: `NOT NULL AND <> ''`. Every voucher carries a person key. */
  voucher_no: string
  requested_at: string
  closed_at: string | null
  installment_count: number
  posted_installment_count: number
  outstanding_balance: string
}

/** `advance_installment(advance_id, sequence, due_period, amount, posted_payslip_line_id NULL)`. */
type ApiInstallmentRow = {
  advance_id: string
  sequence: number
  /** `YYYY-MM` — the pay cycle it is recovered in. */
  due_period: string
  due_date: string
  amount: string
  /**
   * POSTED, not due. `posted_payslip_line_id` being null is what "scheduled but not
   * yet recovered" means, and the two must never render alike (BR-12).
   */
  posted: boolean
  posted_payslip_line_id: string | null
}

/**
 * One line of the running statement — the screen's «كشف الحركة المالية». Debit,
 * credit and the running balance are the server's, computed with `Money` over the
 * full ledger; `balance` on a row is the balance AFTER that row, which is why the
 * closing balance is in `totals` and not the last row on the page.
 */
type ApiLedgerRow = {
  entry_date: string
  kind: 'advance_disbursed' | 'advance_installment_posted' | 'suspense_opened' | 'suspense_released'
  description_ar: string
  reference: string | null
  debit: string
  credit: string
  balance: string
}

/**
 * `leave_balance(person_id, leave_type_id, as_of, opening_days, accrued, taken,
 * adjusted, available)` (phase-5 `spec.md` §1) plus the contractual anniversary
 * window FR-PAY-15 states the balance over — «المرساة التعاقدية», the screen's own
 * column. Days are decimal STRINGS for the same reason money is: they are NUMERIC
 * at rest, and a leave balance that arrives as 12.75 and renders as 12.8 has
 * quietly given somebody half a day.
 */
type ApiLeaveRow = {
  leave_type_id: string
  leave_type_name_ar: string
  anchor_from: string
  anchor_to: string
  opening_days: string
  accrued_days: string
  taken_days: string
  adjusted_days: string
  available_days: string
}

/** The live plan and its schedule — the screen's top card, FR-PAY-10. */
type ApiCurrentAdvance = {
  id: string
  voucher_no: string
  status: ApiAdvanceRow['status']
  requested_amount: string
  approved_amount: string
  requested_at: string
  outstanding_balance: string
  /** Withheld from payslips so far vs actually documented by a disbursement voucher. */
  withheld_to_date: string
  vouchered_to_date: string
  /**
   * The reconciliation FR-PAY-10 asks for, computed server-side. It is one
   * subtraction and it is still not the browser's to make: `Number(withheld) −
   * Number(vouchered)` is a float, and a float is how a difference of 225 becomes
   * 224.99999999999997 in front of an accountant.
   */
  undocumented_gap: string
  installments: ListEnvelope<ApiInstallmentRow>
}

/**
 * `GET /api/persons/{id}/financial-account`.
 *
 * spec §4's row names `advances`, `suspense`, `leave` and `as_of`; `current_advance`
 * and `ledger` are the other two things screens.md's E-6 row lists («السلفة الحالية
 * … الرصيد») and they need somewhere to live. Three of the members are list
 * envelopes and one is a scalar block, which is why §9's count assertions below
 * cover three sections and not four.
 */
type ApiFinancialAccount = {
  person_id: string
  person_name_ar: string
  master_job_number: string
  /**
   * The business date the balances are stated at, in Asia/Amman (CONVENTIONS §3).
   * A balance without a date is not a balance.
   */
  as_of: string
  current_advance: ApiCurrentAdvance | null
  advances: ListEnvelope<ApiAdvanceRow>
  ledger: ListEnvelope<ApiLedgerRow>
  leave: ListEnvelope<ApiLeaveRow>
  suspense: {
    /** FR-PAY-17(b) — the withheld net, parked where somebody can see it. */
    balance: Maskable<string>
    opened_at: string | null
    reason_name_ar: string | null
    held: boolean
  }
  /** PD-26's sibling marker; present only when something was masked for this caller. */
  _masked?: { suspense_balance?: true }
  trace_id: string
}

// ── phase 1's answer: a real endpoint with nothing in it ────────────────────
//
// This is what the endpoint returns for every person for the whole of phase 1
// (spec §8). Note what it is NOT: it is not a 404, not a 501, not an empty body.
// It is a complete, well-formed account whose ledgers happen to be empty, with
// `total_row_count: 0` stated three times over. The screen's job is to render that
// as an answer rather than as an absence.

const emptyList = <T,>(totals: Record<string, string>): ListEnvelope<T> => ({
  rows: [],
  total_row_count: 0,
  totals,
})

const AS_OF = '2026-08-31'

const EMPTY_ACCOUNT: ApiFinancialAccount = {
  person_id: PERSON,
  person_name_ar: ATWIL,
  master_job_number: '82441',
  as_of: AS_OF,
  current_advance: null,
  advances: emptyList({ approved_amount: '0.0000', outstanding_balance: '0.0000' }),
  ledger: emptyList({ debit: '0.0000', credit: '0.0000', closing_balance: '0.0000' }),
  leave: emptyList({ available_days: '0.0' }),
  suspense: { balance: '0.0000', opened_at: null, reason_name_ar: null, held: false },
  trace_id: '01TRACE00000000000000E060',
}

const ZAIDS_EMPTY_ACCOUNT: ApiFinancialAccount = {
  ...EMPTY_ACCOUNT,
  person_id: OTHER_PERSON,
  person_name_ar: ZAID,
  master_job_number: '81190',
  trace_id: '01TRACE00000000000000E061',
}

/**
 * The failure. `message_ar` is what the user is owed — CONVENTIONS §4's one error
 * envelope, and `ApiError.messageAr` is where `app/src/api/client.ts` puts it.
 */
const ACCOUNT_UNAVAILABLE = {
  code: 'ServiceUnavailable',
  message_ar: 'تعذّر تحميل الحساب المالي — الخدمة غير متاحة مؤقتاً',
  message_en: 'the financial account service is unavailable',
  details: { person_id: PERSON },
  trace_id: '01TRACE00000000000000E062',
}

// ── phase 5's answer, in the shape this endpoint will send it ───────────────
//
// Nothing in phase 1 produces this payload. It is here because every empty-state
// assertion in this file is satisfiable by a screen that renders the empty state
// unconditionally — `RowCount 0` is trivially true if the 0 is a literal. These
// cases are the ones that make the emptiness DATA. They also carry the counting and
// exactness clauses the gate row asks for, which a payload of nothing cannot test:
// you cannot prove a total is the server's when every total is zero.

const ADVANCE_ID = '01ADVANCE000000000000CURR'

/**
 * Twelve installments of 250, five of them POSTED. The principal is 3,000 and the
 * outstanding balance is 1,750 — 3,000 less the five that were actually recovered.
 * A screen that nets the whole schedule shows 0 and reports a live advance as
 * settled; a screen that shows the last visible row's balance shows 2,500. Both
 * numbers are wrong and both look entirely plausible (BR-12, case H6).
 */
const CURRENT_INSTALLMENTS: ApiInstallmentRow[] = Array.from({ length: 12 }, (_, i) => ({
  advance_id: ADVANCE_ID,
  sequence: i + 1,
  due_period: `2026-${String(3 + i).padStart(2, '0')}`,
  due_date: `2026-${String(3 + i).padStart(2, '0')}-05`,
  amount: '250.0000',
  posted: i < 5,
  posted_payslip_line_id: i < 5 ? `01PAYSLIPLINE00000000${String(i).padStart(4, '0')}` : null,
}))

const CURRENT_ADVANCE: ApiCurrentAdvance = {
  id: ADVANCE_ID,
  voucher_no: 'VCH-P5-00412',
  status: 'disbursed',
  requested_amount: '3000.0000',
  approved_amount: '3000.0000',
  requested_at: '2026-02-01',
  outstanding_balance: '1750.0000',
  withheld_to_date: '1250.0000',
  vouchered_to_date: '1025.0000',
  undocumented_gap: '225.0000',
  installments: {
    rows: CURRENT_INSTALLMENTS,
    total_row_count: 12,
    totals: { amount: '3000.0000' },
  },
}

/**
 * Three lines of a statement four hundred and twelve lines long. The gap between
 * the two numbers is the whole fixture: `totals.closing_balance` is 500.0000 over
 * all 412 rows, while the last row on the page closes at 2,500.0000. Re-adding what
 * is on screen is exactly the SUBTOTAL-over-a-filtered-range that hid 42,368 JOD
 * (case L2, and the reason INV-9 exists).
 */
const LEDGER_PAGE: ApiLedgerRow[] = [
  {
    entry_date: '2026-02-01',
    kind: 'advance_disbursed',
    description_ar: 'سلفة — صرف',
    reference: 'VCH-P5-00412',
    debit: '3000.0000',
    credit: '0.0000',
    balance: '3000.0000',
  },
  {
    entry_date: '2026-03-05',
    kind: 'advance_installment_posted',
    description_ar: 'قسط سلفة مسدَّد',
    reference: 'VCH-P5-00412',
    debit: '0.0000',
    credit: '250.0000',
    balance: '2750.0000',
  },
  {
    entry_date: '2026-04-05',
    kind: 'advance_installment_posted',
    description_ar: 'قسط سلفة مسدَّد',
    reference: 'VCH-P5-00412',
    debit: '0.0000',
    credit: '250.0000',
    balance: '2500.0000',
  },
]

/**
 * Two of seven leave types. `available_days` is "12.75", which is the trap: a client
 * that parses it and re-renders it at the screen's one-decimal scale prints 12.8 and
 * has handed the man six extra minutes of annual leave — every year, invisibly. The
 * server's total over all seven is 48.50, not the 26.75 the two visible rows add to.
 */
const LEAVE_PAGE: ApiLeaveRow[] = [
  {
    leave_type_id: 'LV-01',
    leave_type_name_ar: 'إجازة سنوية',
    anchor_from: '2026-03-01',
    anchor_to: '2027-03-01',
    opening_days: '0.00',
    accrued_days: '14.00',
    taken_days: '1.25',
    adjusted_days: '0.00',
    available_days: '12.75',
  },
  {
    leave_type_id: 'LV-02',
    leave_type_name_ar: 'إجازة مرضية',
    anchor_from: '2026-03-01',
    anchor_to: '2027-03-01',
    opening_days: '0.00',
    accrued_days: '14.00',
    taken_days: '0.00',
    adjusted_days: '0.00',
    available_days: '14.00',
  },
]

const FILLED_ACCOUNT: ApiFinancialAccount = {
  person_id: PERSON,
  person_name_ar: ATWIL,
  master_job_number: '82441',
  as_of: AS_OF,
  current_advance: CURRENT_ADVANCE,
  advances: {
    rows: [
      {
        id: '01ADVANCE000000000000OLD1',
        person_id: PERSON,
        status: 'completed',
        requested_amount: '600.0000',
        approved_amount: '450.0000',
        voucher_no: 'VCH-P5-00311',
        requested_at: '2025-04-02',
        closed_at: '2025-10-05',
        installment_count: 6,
        posted_installment_count: 6,
        outstanding_balance: '0.0000',
      },
    ],
    total_row_count: 1,
    totals: { approved_amount: '450.0000', outstanding_balance: '1750.0000' },
  },
  ledger: {
    rows: LEDGER_PAGE,
    total_row_count: 412,
    totals: { debit: '4200.0000', credit: '2450.0000', closing_balance: '500.0000' },
  },
  leave: {
    rows: LEAVE_PAGE,
    total_row_count: 7,
    totals: { available_days: '48.50' },
  },
  suspense: {
    balance: '568.3300',
    opened_at: '2026-06-30',
    reason_name_ar: 'تعليق صرف قائم وقت القطع',
    held: true,
  },
  trace_id: '01TRACE00000000000000E063',
}

/**
 * The same account as a supervisory role sees it. PD-26: a masked value is the
 * literal «•••» with the key named in `_masked`; a HIDDEN field's key is absent
 * entirely so nobody can tell "not yours" from "never recorded". No field of this
 * endpoint has a row in phase 1's visibility matrix yet — spec §2.5's field rows
 * stop at the person, the contract and the disbursement profile — but the
 * projection is server-side for every person-scoped read (spec §7), and a suspense
 * balance is money about a named man. What the screen owes the projection is the
 * same thing every other screen owes it: render what arrived, and never try to
 * repair it.
 */
const MASKED_ACCOUNT: ApiFinancialAccount = {
  ...FILLED_ACCOUNT,
  suspense: { ...FILLED_ACCOUNT.suspense, balance: '•••' },
  _masked: { suspense_balance: true },
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body?: unknown; pending?: boolean }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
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
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const reply = typeof route.reply === 'function' ? route.reply(match, init) : route.reply

      // A request that never answers. This is the loading state: not a slow test,
      // a held-open connection, which is the only honest way to look at what the
      // screen renders while it genuinely does not know yet.
      if (reply.pending) return new Promise<Response>(() => {})

      // A response FACTORY, not a shared response: a body stream can be consumed
      // once, and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query must
      // not make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(reply.body), {
          status: reply.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather
    // than thrown, so the failure shows up as an unhandled route in the message
    // instead of being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `e06.spec.tsx has no route for ${method} ${url}`,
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

const ACCOUNT_ROUTE = /^\/api\/persons\/([^/?]+)\/financial-account(\?|$)/

/** The account endpoint, answering per person id — the id is match[1]. */
function serveAccount(byPerson: Record<string, Reply>) {
  serve('GET', ACCOUNT_ROUTE, (match) => {
    const reply = byPerson[match[1] ?? '']
    if (!reply) {
      return {
        status: 404,
        body: {
          code: 'PersonNotFound',
          message_ar: 'لا يوجد شخص بهذا المعرّف',
          message_en: `e06.spec.tsx has no account fixture for ${match[1]}`,
        },
      }
    }
    if ((reply.status ?? 200) >= 400) return reply
    return { ...reply, body: financialAccountResponseSchema.parse(reply.body) }
  })
}

/**
 * `GET /api/persons` is served — not asserted — so a screen that resolves its
 * toolbar picker from the person list gets an answer instead of a 501 that would
 * show up as a spurious second failure. spec §5's E-6 bullet names one hook,
 * `useFinancialAccount(personId)`; where the picker's options come from is the
 * wiring lane's call and nothing here depends on it.
 */
function servePersonList() {
  serve('GET', /^\/api\/persons(\?|$)/, {
    body: {
      rows: [
        { id: PERSON, master_job_number: '82441', name_ar: ATWIL, sites: ['CEM'], attendance_types: ['يوميات'], status: 'active', tags: [] },
        { id: OTHER_PERSON, master_job_number: '81190', name_ar: ZAID, sites: ['CEM'], attendance_types: ['شهري', 'يوميات'], status: 'active', tags: [] },
      ],
      total_row_count: 2,
      totals: {},
    },
  })
}

function mount(personId: string = PERSON) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`${E6.path}?person=${personId}`]}>
        <Routes>
          <Route path={E6.path} element={<E06FinancialAccount screen={E6} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/**
 * The first thing every case waits for. When it throws, the message is the whole
 * diagnosis: the screen has not been wired at all.
 */
async function waitForAccountRequest(personId: string = PERSON) {
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/persons/${personId}/financial-account`)).length,
      `E-6 never asked for GET /api/persons/${personId}/financial-account — it is still ` +
        'reading the module-level ADVANCES / EMPLOYEES / LEAVE_TYPES fixtures',
    ).toBeGreaterThan(0),
  )
}

/**
 * Wait for the request AND for its answer to have painted. `waitForAccountRequest()`
 * alone only proves the request went OUT — the `fetch` stub records a call before its
 * promise settles (`beforeEach` above), so the very next line can still be reading a
 * still-loading DOM. A fixed two-microtask `flush()` used to stand in for this and was
 * enough on an idle machine but not under the full 37-file suite, where three different
 * cases in this file caught a loading render where a settled one was expected
 * (P2-FIX-05 — the same defect P2-FIX-04 fixed in `r04.spec.tsx`'s `selectPlan` and
 * `r09.spec.tsx`, commit 67854ad). The fix is the same one landed there: wait on
 * something only the SETTLED state renders, never on a fixed number of ticks. Each of
 * the three helpers below waits on the one string that only its own state produces —
 * the loading marker, the phase-5 empty note, or the API's own failure message — so a
 * case built on it is reading the render it asked for, not whichever one happened to be
 * on screen when the ticks ran out.
 */
async function waitForLoadingState(personId: string = PERSON) {
  await waitForAccountRequest(personId)
  await waitFor(() =>
    expect(saysItIsLoading(), 'nothing on E-6 says the account has not arrived yet').toBe(true),
  )
}

/** The phase-5 note is the one string only a SETTLED, empty response renders — never the
 *  loading state (`LOADING_TEXT`) and never the failed state (`FAILED`). */
async function waitForEmptyState(personId: string = PERSON) {
  await waitForAccountRequest(personId)
  await waitFor(() =>
    expect(pageText(), 'no section says its data arrives in phase 5 yet').toMatch(PHASE_FIVE_NOTE),
  )
}

/** The server's own message is the one string only a SETTLED failure renders. */
async function waitForFailedState(personId: string = PERSON) {
  await waitForAccountRequest(personId)
  await waitFor(() =>
    expect(
      pageText(),
      "the request failed and the API's message never painted",
    ).toContain(ACCOUNT_UNAVAILABLE.message_ar),
  )
}

const pageText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ').trim()

/**
 * A card, located by its header. Cards are `<section>`s and the KPI tiles are
 * `<div>`s, so this cannot pick up a tile by accident.
 */
function sectionOf(label: RegExp): HTMLElement {
  const sections = Array.from(document.querySelectorAll('section')) as HTMLElement[]
  const found = sections.find((card) => label.test(card.querySelector('header')?.textContent ?? ''))
  if (!found) {
    throw new Error(
      `E-6 renders no card whose header matches ${label} — the section has been ` +
        'hidden rather than shown empty, or its title has changed (PD-6: the ' +
        'approved layout is wired in place, not rewritten)',
    )
  }
  return found
}

/** A KPI tile, located by its `micro` label (DS-40). */
function kpiOf(label: RegExp): HTMLElement {
  const tiles = Array.from(document.querySelectorAll('div.card')) as HTMLElement[]
  const found = tiles.find((tile) => label.test(tile.querySelector('.micro')?.textContent ?? ''))
  if (!found) throw new Error(`E-6 renders no KPI tile labelled ${label}`)
  return found
}

/**
 * Every row count DECLARED inside an element, in either of the design system's two
 * phrasings — `RowCount`'s «محسوب عن N …» and `DataTable`'s footer «الإجمالي عن N …».
 * Both are primitives this task may not edit, so the assertion is about the number
 * that appears, not about which component put it there.
 */
function declaredCounts(el: HTMLElement): string[] {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ')
  return Array.from(text.matchAll(/(?:محسوب عن|الإجمالي عن)\s*([\d,]+)/g)).map((m) => m[1] ?? '')
}

const PLAN_CARD = /خطة السلفة الحالية/
const OLD_ADVANCES_CARD = /السلف القديمة/
const LEAVE_CARD = /أرصدة الإجازات/
const LEDGER_CARD = /كشف الحركة المالية/

/** The three sections backed by a list envelope, and the label each counts in. */
const LIST_CARDS: Array<[RegExp, string]> = [
  [OLD_ADVANCES_CARD, 'advances'],
  [LEAVE_CARD, 'leave'],
  [LEDGER_CARD, 'ledger'],
]

/**
 * The note spec §5 asks every empty section to carry. The wording is the wiring
 * lane's; naming phase five is not optional, because "empty" and "not built yet"
 * are different answers and only one of them means "this man has no advance".
 */
const PHASE_FIVE_NOTE = /المرحلة\s*(?:الخامسة|٥|5)|phase\s*5/i

/**
 * "The screen says it is still asking." Two ways to say it and either will do: the
 * house's landed loading vocabulary — «جارٍ التحميل…», in A-10, A-12 and A-16's
 * table slots — or an ARIA live region, which is the same statement made to a
 * reader who cannot see the greyed table.
 *
 * The word matters more than it looks. «جارٍ» alone is not enough: this screen's own
 * KPI is labelled «الرصيد الجاري للسلفة» and its ledger column is «الرصيد الجاري»,
 * so a bare /جارٍ|جاري/ is true of the unwired page and would assert nothing at all.
 * «تحميل» alone is no better, because the failure treatment in the same screens is
 * «تعذّر تحميل …» — and a check that cannot tell loading from failed is precisely
 * the confusion this file exists to forbid.
 */
const LOADING_TEXT = /(?:جارٍ|جاري)\s*(?:ال)?تحميل/
const FAILED = /تعذّر|فشل/

function saysItIsLoading(): boolean {
  if (LOADING_TEXT.test(pageText())) return true
  return document.querySelector('[role="status"], [aria-busy="true"]') !== null
}

/**
 * Everything on this screen that can only have come from `packages/seed-data` by way
 * of the page's own module-level builders. CONVENTIONS §6: a wired screen DELETES
 * its fake-data fallback rather than commenting it out — and this is the screen
 * where that matters most, because a stale advance rendered next to a real balance
 * is indistinguishable from a real one.
 */
const PROTOTYPE_ARTEFACTS: Array<[RegExp, string]> = [
  [/ADV-2026-\d{3}/, "`ADVANCES` — the prototype's own advance ids"],
  [/ADV-OLD-\d+-\d/, '`buildOldAdvances` — a closed advance invented per employee by a seeded RNG'],
  [/VCH-\d{5}/, "`ADVANCES` — the prototype's voucher numbers"],
  [/إجازة سنوية|إجازة مرضية|إجازة أمومة/, '`LEAVE_TYPES` — seven leave balances the API never sent'],
]

// ── what it asks for ────────────────────────────────────────────────────────

describe('the account E-6 asks for', () => {
  it('reads the person from the URL and asks the API for that person', async () => {
    // spec §5: `useFinancialAccount(personId)`. The endpoint is per person and the
    // id is a person id — عتويل holds two live contracts (A2) and one account, so
    // there is no contract to key this on even if somebody wanted to.
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount(PERSON)

    await waitForAccountRequest(PERSON)
    const [request] = callsTo('GET', ACCOUNT_ROUTE)
    expect(request?.url).toContain(`/api/persons/${PERSON}/financial-account`)
    // A job number is not a key. `master_job_number` is a human-facing string that
    // survives merges by being reassigned; INV-8's whole subject is what happens
    // when a lookup is keyed on the readable thing instead of the id.
    expect(
      request?.url,
      'E-6 is addressing the endpoint by job number rather than by person id',
    ).not.toContain('82441')
  })

  it('asks for the person the URL names, not a person it remembered', async () => {
    // The prototype opens on `DEFAULT_JOBNO` — whichever advance in the fixture
    // happens to carry a note — and E-1's row click has to be able to land here on
    // somebody specific. A query keyed on anything but the URL's id answers the
    // second visit with the first man's balances.
    servePersonList()
    serveAccount({
      [PERSON]: { body: EMPTY_ACCOUNT },
      [OTHER_PERSON]: { body: ZAIDS_EMPTY_ACCOUNT },
    })
    mount(OTHER_PERSON)

    await waitForAccountRequest(OTHER_PERSON)
    expect(
      callsTo('GET', new RegExp(`/api/persons/${PERSON}/financial-account`)),
      "E-6 asked for the other person's account as well — the query is not keyed on the URL",
    ).toHaveLength(0)

    // And the man on screen is the man the API answered about.
    await waitFor(() => expect(pageText()).toContain(ZAID))
  })

  it('keeps nothing of the prototype ledger once the API has answered', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount()

    await waitForEmptyState()

    // The API said this man's ledgers are empty. Every string below is one the page
    // can only produce by still running `buildOldAdvances` / `buildSchedule` /
    // `buildLeaveBalances` / `buildLedger` over the seeded fixture — an advance,
    // a repayment schedule and seven leave balances for a person the server has
    // just told us has none of them.
    const text = pageText()
    for (const [pattern, source] of PROTOTYPE_ARTEFACTS) {
      expect(text, `E-6 is still rendering ${source}`).not.toMatch(pattern)
    }
  })
})

// ── the three silences ──────────────────────────────────────────────────────

describe('loading, empty and failed are three different answers', () => {
  it('says it is still asking while the request is in flight', async () => {
    servePersonList()
    serve('GET', ACCOUNT_ROUTE, { pending: true })
    mount()

    await waitForLoadingState()

    const text = pageText()
    // The landed vocabulary from the p0 screens: «جارٍ التحميل…» in the table's
    // empty slot while `isPending`, never the empty state itself.
    expect(saysItIsLoading(), 'nothing on E-6 says the account has not arrived yet').toBe(true)
    // And it must not have committed to either of the other two answers. A page
    // that shows «لا توجد حركات مالية مسجَّلة» for two seconds and then fills in has
    // told a payroll accountant, in writing, that this man has no advance.
    expect(
      text,
      'E-6 claims the account is empty while it is still waiting for it',
    ).not.toMatch(PHASE_FIVE_NOTE)
    expect(text, 'E-6 claims the request failed while it is still in flight').not.toMatch(FAILED)
  })

  it('says every section is empty and says why (spec §5)', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount()

    await waitForEmptyState()

    // spec §5, E-6: *every section renders its `EmptyState` with the phase-5 note*.
    // Every section, not one banner at the top of the page: the reader of the leave
    // card is asking a different question from the reader of the ledger, and «لا
    // توجد» over the leave table with the explanation three cards away is the same
    // silence with better manners. spec §8 is why the note exists at all — the
    // ledgers are empty because phase 5 has not run, not because the man is clean.
    for (const card of [PLAN_CARD, OLD_ADVANCES_CARD, LEAVE_CARD, LEDGER_CARD]) {
      const text = (sectionOf(card).textContent ?? '').replace(/\s+/g, ' ')
      expect(text, `the ${card} card does not say it is empty`).toMatch(/لا (توجد|يوجد)|لا بيانات/)
      expect(
        text,
        `the ${card} card is empty and does not say that its data arrives in phase 5`,
      ).toMatch(PHASE_FIVE_NOTE)
    }
  })

  it('shows the API\'s own message when the request fails, and does not dress it as an empty account', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { status: 503, body: ACCOUNT_UNAVAILABLE } })
    mount()

    await waitForAccountRequest()
    await waitFor(() =>
      expect(
        pageText(),
        'the account request failed and the user was not told what it said',
      ).toContain(ACCOUNT_UNAVAILABLE.message_ar),
    )

    // The one that matters. An empty account and a broken account are the same
    // picture, and only one of them means it is safe to approve a new advance.
    expect(
      pageText(),
      'a failed request is being rendered as an empty account with a phase-5 note',
    ).not.toMatch(PHASE_FIVE_NOTE)

    // And the failure replaces nothing: the page frame, its human title and the person
    // stay, so the reader can see whose account failed and go somewhere else.
    expect(screen.getAllByText('الحساب المالي للموظف').length).toBeGreaterThan(0)
  })

  it('does not fall back to the prototype numbers when the request fails', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { status: 503, body: ACCOUNT_UNAVAILABLE } })
    mount()

    await waitForAccountRequest()
    await waitFor(() => expect(pageText()).toContain(ACCOUNT_UNAVAILABLE.message_ar))

    // CONVENTIONS §6 again, in its sharpest form. A screen that keeps the fixture
    // as a fallback shows a full, believable financial account — a live advance,
    // a schedule, a balance — for a request that never succeeded, with a red strip
    // above it that reads as a stale-data warning rather than as "none of this is
    // real".
    const text = pageText()
    for (const [pattern, source] of PROTOTYPE_ARTEFACTS) {
      expect(text, `E-6 fell back to ${source} after the request failed`).not.toMatch(pattern)
    }
  })

  it('renders the three of them differently', async () => {
    // The header of this file, as an assertion. Each state is rendered on its own
    // and the three are compared: if any two are the same page, the screen has one
    // answer for three different questions about a man's money.
    servePersonList()
    serve('GET', ACCOUNT_ROUTE, { pending: true })
    mount()
    await waitForLoadingState()
    const whileLoading = pageText()
    cleanup()

    routes = []
    calls = []
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount()
    await waitForEmptyState()
    const whenEmpty = pageText()
    cleanup()

    routes = []
    calls = []
    servePersonList()
    serveAccount({ [PERSON]: { status: 503, body: ACCOUNT_UNAVAILABLE } })
    mount()
    await waitForFailedState()
    const whenBroken = pageText()

    expect(whileLoading, 'a loading account and an empty account are the same render').not.toBe(
      whenEmpty,
    )
    expect(whenEmpty, 'an empty account and a failed request are the same render').not.toBe(
      whenBroken,
    )
    expect(whileLoading, 'a loading account and a failed request are the same render').not.toBe(
      whenBroken,
    )
  })
})

// ── an empty account is still an account (INV-9, spec §5) ───────────────────

describe('an empty account still states what it counted', () => {
  it('states a row count of zero in every list section instead of hiding it', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount()

    await waitForEmptyState()

    // INV-9 and spec §5's «RowCount 0», together. `DataTable`'s own footer counts
    // the rows it drew and disappears entirely when there are none — that is the
    // primitive's behaviour and this task may not edit it — so a section that
    // states nothing at zero has quietly dropped the one number the reader needs:
    // that the server looked, and found none. «لا توجد بيانات» alone is a screen
    // that might not have asked.
    for (const [card, member] of LIST_CARDS) {
      const counts = declaredCounts(sectionOf(card))
      expect(
        counts,
        `the ${card} card declares no row count — the server said ${member}.total_row_count = 0 ` +
          'and the section says nothing at all',
      ).not.toHaveLength(0)
      expect(counts, `the ${card} card declares a count that is not the server's 0`).toContain('0')
    }
  })

  it('shows the zeros the server sent, in the strings it sent them in', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount()

    await waitForEmptyState()

    // A zero balance is a fact and «—» is not: the first says the man owes nothing,
    // the second says the screen does not know. And the scale is the server's — the
    // API sends NUMERIC(18,4) as "0.0000", while the prototype's `fmtMoney(n, 3)`
    // prints "0.000". Both look like zero; only one of them is what the balance
    // column actually holds, and a screen that rounds a zero rounds everything else
    // too (INV-5, CONVENTIONS §6).
    const balance = kpiOf(/الرصيد الجاري للسلفة/)
    expect(within(balance).getAllByText('0.0000').length).toBeGreaterThan(0)
    expect(
      within(balance).queryAllByText('0.000'),
      'the balance was reformatted at the prototype\'s three-decimal scale',
    ).toHaveLength(0)

    const suspense = kpiOf(/رصيد الأمانات/)
    expect(within(suspense).getAllByText('0.0000').length).toBeGreaterThan(0)

    // Leave days come from `leave.totals.available_days`, not from adding up rows
    // that do not exist.
    const leave = kpiOf(/إجمالي أيام الإجازات/)
    expect(within(leave).getAllByText('0.0').length).toBeGreaterThan(0)
  })

  it('states the date the balances are stated as of', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { body: EMPTY_ACCOUNT } })
    mount()

    await waitForEmptyState()

    // spec §4 puts `as_of` in the response for this reason. A balance is a claim
    // about a moment, and the prototype's own `anniversaryRange(hireDate, today =
    // '2026-08-26')` is the failure in miniature: a date baked into the module,
    // still being presented as "now" a year later. The server computes the business
    // date in Asia/Amman (CONVENTIONS §3); the browser's clock is not consulted.
    expect(
      pageText(),
      'E-6 never says which date these balances are stated at — the server sent `as_of` and it was dropped',
    ).toContain('31/08/2026')
  })
})

// ── the shape phase 5 will send (and the counting clauses it carries) ───────

describe('when phase 5 starts filling the ledger', () => {
  beforeEach(() => {
    servePersonList()
    serveAccount({ [PERSON]: { body: FILLED_ACCOUNT } })
  })

  it('drops the empty state when the server sends rows', async () => {
    mount()
    await waitForAccountRequest()

    // The guard on every other case in this file. `RowCount 0` and a phase-5 note
    // are trivially satisfiable by a screen that renders them unconditionally, and
    // such a screen passes phase 1's gate and then silently shows «لا توجد حركات»
    // over a real ledger the first time phase 5 writes one. The emptiness has to be
    // the server's, not the screen's.
    const ledger = await waitFor(() => {
      const card = sectionOf(LEDGER_CARD)
      if (!(card.textContent ?? '').includes('سلفة — صرف')) {
        throw new Error('the ledger card is not rendering the rows the server sent')
      }
      return card
    })
    expect(
      (ledger.textContent ?? '').replace(/\s+/g, ' '),
      'the ledger has rows and is still showing its phase-5 empty note',
    ).not.toMatch(PHASE_FIVE_NOTE)
  })

  it('states the count the server computed, not the rows it drew', async () => {
    mount()
    await waitForAccountRequest()

    const ledger = await waitFor(() => {
      const card = sectionOf(LEDGER_CARD)
      if (!(card.textContent ?? '').includes('سلفة — صرف')) throw new Error('no ledger rows on screen')
      return card
    })

    // INV-9. The server totalled 412 lines and sent three; a footer that says «3»
    // is the SUBTOTAL over a filtered range that hid 42,368 JOD (case L2).
    expect(
      declaredCounts(ledger),
      "the ledger states a count that is not the server's total_row_count",
    ).toContain('412')

    // The ledger closes at 500.0000; the separate advance KPI below must read its
    // 1,750.0000 outstanding total instead of borrowing this ledger balance.
    expect(within(ledger).getAllByText('500.0000').length).toBeGreaterThan(0)
  })

  it('renders every amount as the exact string the server sent', async () => {
    mount()
    await waitForAccountRequest()

    // Money is a string from the database to the pixel (INV-5, CONVENTIONS §6).
    // Grouped, because that is how every amount in this UI has always rendered and
    // `fmtMoneyString` groups the integer part as a STRING — the fraction is passed
    // through at whatever scale the server declared, so the exactness INV-5 cares
    // about is untouched.
    const [principal] = await waitFor(() => {
      const found = screen.getAllByText('3,000.0000')
      if (found.length === 0) throw new Error('the disbursement line amount is not on screen')
      return found
    })
    expect(
      screen.queryAllByText('3,000.000'),
      'the amount went through Number() and came back at three decimals',
    ).toHaveLength(0)
    expect(screen.getAllByText('250.0000').length).toBeGreaterThan(0)

    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic
    // page. `.num` is what carries that, whether it lands on the span or on the
    // numeric cell around it.
    expect(principal?.closest('.num'), 'the amount is not rendering through .num').toBeTruthy()
  })

  it('shows the plan the server sent, and does not read a scheduled installment as a repaid one', async () => {
    mount()
    await waitForAccountRequest()

    const plan = await waitFor(() => {
      const card = sectionOf(PLAN_CARD)
      if (!(card.textContent ?? '').includes('VCH-P5-00412')) {
        throw new Error('the current advance card is not showing the plan the server sent')
      }
      return card
    })

    expect(pageText()).toContain('تعليق صرف قائم وقت القطع')
    expect(pageText()).not.toMatch(/FR-PAY|BR-12|PRD-INV-9|MIG-HOLD|INV-5/)

    // BR-12, and Tadamon's 2,650 «متبقّي» mirage (case H6): the balance is the
    // principal less the POSTED installments, never the scheduled ones. Five of the
    // twelve have a payslip line; the outstanding balance is 1,750, not the 0 a
    // screen that nets the whole schedule would print — and 0 on this tile reads as
    // "settled, safe to lend again".
    expect(within(kpiOf(/الرصيد الجاري للسلفة/)).getAllByText('1,750.0000').length).toBeGreaterThan(0)

    // The two states are told apart per row, in the screen's own words.
    expect(within(plan).getAllByText('مرحّل'), 'the posted installments are not five').toHaveLength(5)
    expect(
      within(plan).getAllByText('غير مرحّل'),
      'the unposted installments are not seven — a scheduled deduction is being shown as taken',
    ).toHaveLength(7)

    // And the API's enum never reaches the reader. `status` is `disbursed` on the
    // wire; «مصروفة» is what a payroll accountant is owed.
    expect(
      (plan.textContent ?? ''),
      'the raw status enum is being shown instead of its Arabic label',
    ).not.toMatch(/disbursed|completed/)
  })

  it('renders a null approved amount as an em dash', async () => {
    const accountWithNullApproval: ApiFinancialAccount = {
      ...FILLED_ACCOUNT,
      advances: {
        ...FILLED_ACCOUNT.advances,
        rows: FILLED_ACCOUNT.advances.rows.map((row) => ({ ...row, approved_amount: null })),
      },
    }
    serveAccount({ [PERSON]: { body: accountWithNullApproval } })
    mount()

    const row = await waitFor(() => {
      const found = screen.getByText('VCH-P5-00311').closest('tr')
      if (!found) throw new Error('the closed advance row is not on screen')
      return found
    })
    expect(within(row).getByText('—')).toBeTruthy()
  })

  it('shows the reconciliation the server computed rather than one done in the browser', async () => {
    mount()
    await waitForAccountRequest()

    // FR-PAY-10, the card's own refId: withheld from payslips vs documented by a
    // voucher. All three numbers are the server's, and the third one is the reason
    // — `Number("1250.0000") - Number("1025.0000")` is a float subtraction, and the
    // client is the one place in this system where nobody is checking. A gap
    // rendered as 224.99999999999997, or as the prototype's three-decimal 225.000,
    // is a number an accountant cannot match against anything.
    await waitFor(() => expect(screen.getAllByText('1,250.0000').length).toBeGreaterThan(0))
    expect(screen.getAllByText('1,025.0000').length).toBeGreaterThan(0)
    expect(
      screen.getAllByText('225.0000').length,
      "the undocumented gap is not the server's `undocumented_gap`",
    ).toBeGreaterThan(0)
  })

  it('shows the leave balances the server sent, at their anchor, unrounded', async () => {
    mount()
    await waitForAccountRequest()

    const leave = await waitFor(() => {
      const card = sectionOf(LEAVE_CARD)
      if (!(card.textContent ?? '').includes('إجازة سنوية')) {
        throw new Error('the leave card is not rendering the rows the server sent')
      }
      return card
    })

    // FR-PAY-15: the balance is stated over the CONTRACTUAL anniversary window the
    // server computed, not the calendar year and not one derived in the browser
    // from a hire date and a hardcoded "today".
    expect((leave.textContent ?? '')).toContain('01/03/2026')

    // 12.75 days, at the scale it arrived at. The screen's own leave column renders
    // at one decimal (`<Num kind="num" dp={1}>`), so a client that parses the string
    // prints 12.8 — half a day, granted every year, to everybody, invisibly.
    expect(within(leave).getAllByText('12.75').length).toBeGreaterThan(0)
    expect(
      within(leave).queryAllByText('12.8'),
      'the leave balance was rounded to the column scale',
    ).toHaveLength(0)

    // Seven types exist; two are on the page. The count and the total are both the
    // server's — 48.50 days across all seven, not the 26.75 the two visible rows
    // add up to.
    expect(declaredCounts(leave), "the leave card is counting its own rows").toContain('7')
    expect(within(kpiOf(/إجمالي أيام الإجازات/)).getAllByText('48.50').length).toBeGreaterThan(0)
    expect(
      screen.queryAllByText('26.75'),
      'the leave total is a re-sum of the rows on screen',
    ).toHaveLength(0)
  })
})

// ── the sensitive figure (PD-26) ────────────────────────────────────────────

describe('a masked balance', () => {
  it('renders exactly what the projection sent, and nothing on the page undoes it', async () => {
    servePersonList()
    serveAccount({ [PERSON]: { body: MASKED_ACCOUNT } })
    mount()

    await waitForAccountRequest()

    // PD-26: masking is projection filtering done server-side and the UI reflects
    // it, never implements it (CONVENTIONS §4, spec §7). «•••» is a legal value of
    // a money field on the wire, and the two ways a screen gets this wrong are both
    // silent: coercing it — `Number('•••')` is NaN, and `fmtMoney(NaN, 3)` is "NaN"
    // — or treating an unreadable amount as a missing one and printing 0.0000,
    // which tells a site supervisor that a held man is owed nothing.
    const suspense = await waitFor(() => {
      const tile = kpiOf(/رصيد الأمانات/)
      if (!(tile.textContent ?? '').includes('•••')) {
        throw new Error('the masked suspense balance is not rendered as the «•••» the API sent')
      }
      return tile
    })
    const text = suspense.textContent ?? ''
    expect(text, 'the masked amount was coerced to a number').not.toMatch(/NaN/)
    expect(text, 'a masked balance is being shown as zero').not.toContain('0.0000')
    // 568.3300 is the value behind the mask (case I3's 568.33, held inside a total
    // where nobody could see it). It is not in this response and must not be on the
    // page: nothing client-side can un-mask a field, because nothing client-side
    // was ever given it.
    expect(pageText(), 'the masked value is on the page').not.toContain('568.33')
  })
})
