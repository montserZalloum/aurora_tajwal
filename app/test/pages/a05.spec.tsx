import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A05JobTitles from '../../src/pages/admin/A05JobTitles'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-5 «المسميات الوظيفية والدرجات» against the real API (spec §4's `job-titles` row,
 * §5's A-5 bullet, tasks.md P1-T13).
 *
 * Automates gate.md §2's last row for this screen — *"each wired page renders against
 * [the stubbed API], shows `total_row_count`, and renders masked values verbatim"* —
 * plus the two invariants A-5 is the natural place to break: INV-9 (a list states how
 * many rows the whole filtered set has, not how many it drew) and INV-5 (a rate is the
 * string the server sent, from the database to the pixel). gate.md §3 has no A-5 line
 * of its own; what a human confirms at the gate for this screen is that the rates
 * matrix is reading rows rather than projecting them, and that is what this file makes
 * a machine confirm first.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `GRADE_MULT`, `rateAtGrade()`, `HEADCOUNT` and `RATE_HISTORY`
 * constants in `A05JobTitles.tsx` — and `JOB_TITLES` / `GRADES` from `src/data` — so
 * every assertion below fails. That is the point (ORCHESTRATION §1: the failing tests
 * are written before the implementer's brief, because that is what makes it safe to
 * hand the implementation to somebody else).
 *
 * ## What this screen is actually about
 *
 * The prototype's matrix is a PROJECTION: one base rate per title, multiplied by a
 * per-grade constant, so every cell always has a number and every title has exactly
 * one real rate behind five columns of arithmetic. Three things are wrong with that,
 * and each of them is a case below.
 *
 *   **A rate is a row, not a formula.** `job_title_grade_rate` (migration 0102) holds
 *   one row per (title, grade, period), and «ممكن ميكانيكي يكون فيه أربعة ريتات» —
 *   one mechanic, four grades, four unrelated numbers. No multiplier reproduces them.
 *
 *   **A rate is effective-dated** (`FR-EMP-6`). The range is half-open
 *   `[valid_from, valid_to)` and a change is a SUCCESSOR row, never an edit: the
 *   exclusion constraint on `(job_title_id, grade_id, daterange)` refuses an overlap
 *   outright. So the matrix is only meaningful together with the date it is being read
 *   as of — case A8's memo of 29-4 means the old rate through 04-29 and the new one
 *   from 04-30, zero overlapping days — and the as-of control is what chooses.
 *
 *   **These rates are DEFAULTS, for prefilling a new contract form, and nothing else.**
 *   The contract's own `pay_rate` is authoritative;
 *   `gates/p1/title-rate-not-in-money-path.spec.ts` fails the build if anything under
 *   `api/src/money/**` or `api/src/operations/**` so much as mentions the table. A
 *   screen that shows a rate table without saying which of the two numbers pays a man
 *   is how an operator ends up arguing with a payslip.
 *
 * `headcount` and `grade_count` are the API's, computed from LIVE contracts every call
 * (`job-title.service.ts`), never from the page's own roster: a title that carried
 * thirty men last winter and none today reads zero and can be archived without an
 * argument. And «تدريب التعبئة» is a job title like any other — case A7, no trainee
 * entity anywhere in the system.
 *
 * ## Two deliberate choices, stated once
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md says msw; msw is not
 * installed, and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the five
 * p0 page specs already share this exact fetch-stub pattern. One convention beats two.
 * `json()` below is a response FACTORY for the same reason `api-client.spec.ts` uses
 * one: a body stream is consumed once, so a mock that resolves a single shared
 * `Response` makes the second reader of a query look broken.
 *
 * Every payload is the shape the server really sends, copied from the landed code and
 * the Zod schemas rather than invented: `JobTitleRow`, `GradeRow` and
 * `JobTitleGradeRateRow` from `packages/contracts/src/lookups.ts` (snake_case, money as
 * a decimal string), the `{ predecessor, successor }` pair from `DefaultRateSuccession`
 * (`kernel/lookups/index.ts`), and the 409 envelope verbatim from
 * `default-rate.service.ts`. A spec that stubs a tidier shape than the API sends ships
 * the wiring lane a client for an API that does not exist.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A5 = screenDef('A-5')

// ── the fixture: four titles, a mechanic with five grades and four rates ─────
//
// Ids are opaque strings in the style `api-client.spec.ts` already uses; nothing reads
// them but the routes below.

const MECH = '01JOBTITLE0000000000MECH1'
const SCAF = '01JOBTITLE0000000000SCAF1'
const TRAIN = '01JOBTITLE000000000TRAIN1'
const STORE = '01JOBTITLE000000000STORE1'

const G1 = '01GRADE00000000000MECHG1'
const G2 = '01GRADE00000000000MECHG2'
const G3 = '01GRADE00000000000MECHG3'
const G4 = '01GRADE00000000000MECHG4'
const G5 = '01GRADE00000000000MECHG5'
const S1 = '01GRADE00000000000SCAFS1'
const S2 = '01GRADE00000000000SCAFS2'
const T1 = '01GRADE0000000000TRAING1'

/** `JobTitleRow` — `jobTitleRowSchema`, as `PgJobTitleService.list()` maps it. */
type ApiJobTitleRow = {
  id: string
  name_ar: string
  name_en: string | null
  is_billing_title: boolean
  /** ISO-8601 instant, `null` while the row is live. INV-10: archived, never deleted. */
  archived_at: string | null
  /** LIVE contracts at this title — `employment_contract.status = 'active'` only. */
  headcount: number
  grade_count: number
}

/** `GradeRow` — per title, never global. */
type ApiGradeRow = {
  id: string
  job_title_id: string
  code: string
  name_ar: string | null
  sort_order: number
  archived_at: string | null
  headcount: number
}

/**
 * `JobTitleGradeRateRow`. `default_pay_rate` and `default_billing_rate` are decimal
 * STRINGS (INV-5) — `Money.of()` is the only thing in the system that parses one, and
 * nothing in the browser is `Money`.
 */
type ApiRateRow = {
  id: string
  job_title_id: string
  grade_id: string
  valid_from: string
  valid_to: string | null
  default_pay_rate_kind: 'monthly' | 'daily' | 'hourly'
  default_pay_rate: string
  default_billing_rate: string | null
}

const mechanic: ApiJobTitleRow = {
  id: MECH,
  name_ar: 'فني ميكانيك',
  name_en: 'Mechanic',
  is_billing_title: true,
  archived_at: null,
  // 9 + 14 + 8 + 3 + 0 — the sum of the five grades' live headcounts below, because
  // both numbers are `count(*) FROM employment_contract WHERE status = 'active'` over
  // the same population and a screen that shows them disagreeing has invented one.
  headcount: 34,
  grade_count: 5,
}

const scaffolder: ApiJobTitleRow = {
  id: SCAF,
  name_ar: 'فني سقالات',
  name_en: 'Scaffolder',
  is_billing_title: true,
  archived_at: null,
  headcount: 12,
  grade_count: 2,
}

/**
 * A7. «تدريب التعبئة» is a JOB TITLE — the corpus' trainees are people on a title, and
 * the system has no trainee entity, no trainee flag and no trainee screen. It is in
 * this fixture so a screen that grows one is caught here rather than at the gate.
 */
const packingTraining: ApiJobTitleRow = {
  id: TRAIN,
  name_ar: 'تدريب التعبئة',
  name_en: null,
  is_billing_title: false,
  archived_at: null,
  headcount: 6,
  grade_count: 1,
}

/** Nobody holds it today, which is exactly when a title becomes archivable. */
const storekeeper: ApiJobTitleRow = {
  id: STORE,
  name_ar: 'أمين مستودع',
  name_en: 'Storekeeper',
  is_billing_title: false,
  archived_at: null,
  headcount: 0,
  grade_count: 1,
}

const TITLES = [mechanic, packingTraining, scaffolder, storekeeper]

/**
 * The mechanic's five grades. Not A+…D: grades are per title (`kernel/lookups/index.ts`
 * — "an LP welder at 40/day and an HP welder at 80/day are one title at two grades, and
 * the same letter means different things under two titles"), and the letters the
 * prototype hard-codes are a scale that exists nowhere in the schema.
 */
const GRADES_BY_TITLE: Record<string, ApiGradeRow[]> = {
  [MECH]: [
    { id: G1, job_title_id: MECH, code: 'HP', name_ar: 'ضغط عالٍ', sort_order: 1, archived_at: null, headcount: 9 },
    { id: G2, job_title_id: MECH, code: 'LP', name_ar: 'ضغط منخفض', sort_order: 2, archived_at: null, headcount: 14 },
    { id: G3, job_title_id: MECH, code: 'GEN', name_ar: 'عام', sort_order: 3, archived_at: null, headcount: 8 },
    { id: G4, job_title_id: MECH, code: 'ASST', name_ar: 'مساعد', sort_order: 4, archived_at: null, headcount: 3 },
    // No default rate was ever set for this one. That is ordinary, not an error.
    { id: G5, job_title_id: MECH, code: 'TRN', name_ar: 'تحت التدريب', sort_order: 5, archived_at: null, headcount: 0 },
  ],
  [SCAF]: [
    { id: S1, job_title_id: SCAF, code: 'ADV', name_ar: 'متقدم', sort_order: 1, archived_at: null, headcount: 5 },
    { id: S2, job_title_id: SCAF, code: 'BASE', name_ar: 'أساسي', sort_order: 2, archived_at: null, headcount: 7 },
  ],
  [TRAIN]: [
    { id: T1, job_title_id: TRAIN, code: 'STD', name_ar: null, sort_order: 1, archived_at: null, headcount: 6 },
  ],
  [STORE]: [],
}

/**
 * The mechanic's rate rows. Case A8's shape: one grade whose rate changed on 2026-04-30
 * — the memo of 29-4 — as a CLOSED row plus a successor, half-open `[from, to)`, zero
 * overlapping days. The other three grades carry one open row each.
 *
 * 48.0000 · 32.5000 · 27.0000 · 18.0000 — four unrelated numbers under one title, as
 * «ممكن ميكانيكي يكون فيه أربعة ريتات» describes. No `GRADE_MULT` produces that set from
 * a single base, which is the whole reason the table exists.
 */
const SEED_RATES: ApiRateRow[] = [
  {
    id: '01RATE00000000000MECHHP1',
    job_title_id: MECH,
    grade_id: G1,
    valid_from: '2025-01-01',
    valid_to: '2026-04-30',
    default_pay_rate_kind: 'daily',
    default_pay_rate: '40.0000',
    default_billing_rate: '62.5000',
  },
  {
    id: '01RATE00000000000MECHHP2',
    job_title_id: MECH,
    grade_id: G1,
    valid_from: '2026-04-30',
    valid_to: null,
    default_pay_rate_kind: 'daily',
    default_pay_rate: '48.0000',
    default_billing_rate: '75.0000',
  },
  {
    id: '01RATE00000000000MECHLP1',
    job_title_id: MECH,
    grade_id: G2,
    valid_from: '2025-01-01',
    valid_to: null,
    default_pay_rate_kind: 'daily',
    default_pay_rate: '32.5000',
    default_billing_rate: '52.0000',
  },
  {
    id: '01RATE0000000000MECHGEN1',
    job_title_id: MECH,
    grade_id: G3,
    valid_from: '2025-01-01',
    valid_to: null,
    default_pay_rate_kind: 'daily',
    default_pay_rate: '27.0000',
    default_billing_rate: '43.5000',
  },
  {
    id: '01RATE000000000MECHASST1',
    job_title_id: MECH,
    grade_id: G4,
    valid_from: '2025-01-01',
    valid_to: null,
    default_pay_rate_kind: 'daily',
    default_pay_rate: '18.0000',
    // A title nobody bills for at this grade — the price list is billing's real source.
    default_billing_rate: null,
  },
  {
    id: '01RATE0000000000SCAFADV1',
    job_title_id: SCAF,
    grade_id: S1,
    valid_from: '2025-01-01',
    valid_to: null,
    default_pay_rate_kind: 'daily',
    default_pay_rate: '55.0000',
    default_billing_rate: '88.0000',
  },
  {
    id: '01RATE000000000SCAFBASE1',
    job_title_id: SCAF,
    grade_id: S2,
    valid_from: '2025-01-01',
    valid_to: null,
    default_pay_rate_kind: 'daily',
    default_pay_rate: '38.0000',
    default_billing_rate: '61.0000',
  },
]

/** `default-rate.service.ts`'s 409, envelope and Arabic message verbatim. */
const DATED_ROW_STARTED = {
  code: 'DatedRowStarted',
  message_ar: 'لا يمكن أن يبدأ السعر الجديد في تاريخ سابق أو مطابق للسعر الحالي',
  message_en: 'a new default rate must start after the current one (2026-04-30)',
  details: { job_title_id: MECH, grade_id: G1, valid_from: '2026-04-30' },
  trace_id: '01TRACE00000000000000A051',
}

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
function listOf<T>(rows: T[], totalRowCount = rows.length, totals: Record<string, unknown> = {}) {
  return { rows, total_row_count: totalRowCount, totals }
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
/** Mutable, because `POST /rates` really does close a row and open another. */
let rateRows: ApiRateRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  rateRows = SEED_RATES.map((row) => ({ ...row }))
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } =
        typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed once,
      // and a real `fetch` hands back a fresh object per call. Two components reading
      // the same query must not make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather than
    // thrown, so an unhandled route shows up by name in the message instead of being
    // flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a05.spec.tsx has no route for ${method} ${url}`,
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

/** `?as_of=` off a request url, or `null` when the screen did not send one. */
function asOfIn(url: string): string | null {
  const query = url.split('?')[1]
  return query ? new URLSearchParams(query).get('as_of') : null
}

/**
 * `PgDefaultRateService.list()`, in eight lines: the whole history for the title when
 * no `as_of` is given, and the rows live on that date when one is. Half-open, so the
 * day a successor opens belongs to the successor and to nothing else.
 */
function ratesOf(jobTitleId: string, asOf: string | null): ApiRateRow[] {
  const all = rateRows.filter((row) => row.job_title_id === jobTitleId)
  if (!asOf) return all
  return all.filter((row) => row.valid_from <= asOf && (row.valid_to === null || asOf < row.valid_to))
}

/**
 * The seeded catalogue, every endpoint A-5 touches answered.
 *
 * `total_row_count` is 27 against four rendered rows on purpose — see the INV-9 case
 * for why the two are allowed to differ and why the screen must state the server's.
 */
function serveCatalogue() {
  serve('GET', /^\/api\/job-titles(\?[^#]*)?$/, () => ({ body: listOf(TITLES, 27) }))
  serve('GET', /^\/api\/job-titles\/([^/?]+)\/grades(\?[^#]*)?$/, (match) => ({
    body: listOf(GRADES_BY_TITLE[match[1] ?? ''] ?? []),
  }))
  serve('GET', /^\/api\/job-titles\/([^/?]+)\/rates(\?[^#]*)?$/, (match) => ({
    body: listOf(ratesOf(match[1] ?? '', asOfIn(match[0]))),
  }))
  serve('GET', /^\/api\/job-titles\/([^/?]+)$/, (match) => ({
    body: TITLES.find((title) => title.id === match[1]) ?? TITLES[0],
  }))
}

/**
 * `POST /job-titles/{id}/rates` — the succession, applied to the fixture the way
 * `PgDefaultRateService.create()` applies it to the table: the open row for that grade
 * is CLOSED on the new `valid_from`, a successor is inserted from it, and both come
 * back. The fallbacks are so a payload missing a field produces a failing assertion
 * about the payload rather than an exception inside this stub.
 */
function serveRateSuccession() {
  serve('POST', /^\/api\/job-titles\/([^/?]+)\/rates$/, (match, init) => {
    const jobTitleId = match[1] ?? ''
    const input = JSON.parse(String(init.body ?? '{}')) as Partial<ApiRateRow>
    const gradeId = input.grade_id ?? ''
    const validFrom = input.valid_from ?? '2026-07-01'

    const open = rateRows.find(
      (row) => row.job_title_id === jobTitleId && row.grade_id === gradeId && row.valid_to === null,
    )
    let predecessor: ApiRateRow | null = null
    if (open) {
      predecessor = { ...open, valid_to: validFrom }
      rateRows = rateRows.map((row) => (row.id === open.id ? (predecessor as ApiRateRow) : row))
    }

    const successor: ApiRateRow = {
      id: '01RATE00000000000NEWMECH',
      job_title_id: jobTitleId,
      grade_id: gradeId,
      valid_from: validFrom,
      valid_to: input.valid_to ?? null,
      default_pay_rate_kind: input.default_pay_rate_kind ?? 'daily',
      default_pay_rate: input.default_pay_rate ?? '0.0000',
      default_billing_rate: input.default_billing_rate ?? null,
    }
    rateRows = [...rateRows, successor]
    return { body: { predecessor, successor } }
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A5.path]}>
        <A05JobTitles screen={A5} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

/** The whole page as one line, for the count and notice assertions. */
function pageText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

/**
 * A title's row, located by its displayed Arabic name.
 */
function titleRow(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(name))
  if (!row) {
    throw new Error(
      `A-5 shows no row for «${name}» — the catalogue is not reading GET /api/job-titles`,
    )
  }
  return row
}

/** Any row (title, grade or rate) whose text contains this string. */
function rowContaining(text: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(text))
  if (!row) throw new Error(`no row on the page contains «${text}»`)
  return row
}

/**
 * The rows of a dated history — the ones that carry a `dd/MM/yyyy`. Used to tell a
 * rate's history apart from the matrix without naming either region: a matrix cell
 * states an amount, a dated row states an amount and the window it applied in.
 */
function datedRows(): HTMLElement[] {
  return screen
    .getAllByRole('row')
    .filter((row) => /\d{2}\/\d{2}\/\d{4}/.test(row.textContent ?? ''))
}

/** The approved layout's two tabs; the matrix is the second one. */
function openMatrix() {
  const [tab] = screen.queryAllByRole('button', { name: /مصفوفة/ })
  if (tab) fireEvent.click(tab)
}

function openTable() {
  const [tab] = screen.queryAllByRole('button', { name: /الجدول/ })
  if (tab) fireEvent.click(tab)
}

/**
 * Bring a title's grades and rates into view. Row selection is the approved layout's
 * mechanic (the prototype already opens a per-title drawer on row click), so the
 * helper keeps it out of the tests and they read as statements about behaviour.
 *
 * The catalogue lives in the first tab, so the helper returns to it before choosing —
 * which also encodes the one thing the two tabs must agree on: the selected title
 * survives the switch. A matrix that forgets which title it is of when the operator
 * looks at the table is a matrix nobody can attribute.
 *
 * The wait is on a request for THAT id, because grades and rates are per title: a
 * matrix that never asks for the selected title's own grades is showing somebody
 * else's scale.
 */
async function selectTitle(name: string, id: string) {
  openTable()
  fireEvent.click(titleRow(name))
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/job-titles/${id}/(grades|rates)`)).length,
      `selecting «${name}» sent no request for its own grades or rates — the matrix is ` +
        'still projecting a global scale rather than reading the title it was told to show',
    ).toBeGreaterThan(0),
  )
}

/**
 * Move the as-of control. `Input numeric` renders `input.fld-num`; a date field is the
 * approved primitive for a date (`<Input type="date" numeric />`), so that is what is
 * looked for first. Whatever the wiring lane builds, the requirement the helper encodes
 * is that ONE control on the page chooses the date the matrix is read as of.
 */
function setAsOf(date: string) {
  const [dateInput] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  if (dateInput) {
    fireEvent.change(dateInput, { target: { value: date } })
    return
  }
  const [box] = screen.queryAllByRole('textbox')
  if (box) fireEvent.change(box, { target: { value: date } })
}

/**
 * Click something that opens a form, and hand back only the text fields that were not
 * there before. Every one of these screens already has a search box, and it is the
 * first textbox in the document — a test that fills "the first field" fills the search
 * box, watches the list refetch, and then asserts happily about a payload it never
 * shaped. The fields a dialogue OPENED are the dialogue's.
 */
function fieldsOpenedBy(open: () => void): HTMLInputElement[] {
  const before = new Set(screen.queryAllByRole('textbox'))
  open()
  return (screen.queryAllByRole('textbox') as HTMLInputElement[]).filter(
    (field) => !before.has(field),
  )
}

/** The first numeric field that is not a date — where an amount is typed. */
function fillAmount(value: string) {
  const [field] = Array.from(
    document.querySelectorAll<HTMLInputElement>('input.fld-num'),
  ).filter((input) => input.type !== 'date')
  if (field) fireEvent.change(field, { target: { value } })
}

/**
 * Open whatever affordance adds or amends a rate and submit it. The regex is
 * deliberately about what the control SAYS rather than where it is: «سعر البيع» /
 * «سعر التكلفة» are the existing segmented options and must not be mistaken for it,
 * so the verb is required.
 */
function submitRate(args: { gradeId: string; from: string; amount: string }) {
  const [open] = screen.queryAllByRole('button', {
    name: /(إضافة|تعديل|تحديث|تغيير)\s*(ال)?(سعر|تسعير|أجر)/,
  })
  if (open) fireEvent.click(open)

  const [gradePicker] = screen.queryAllByRole('combobox')
  if (gradePicker) fireEvent.change(gradePicker, { target: { value: args.gradeId } })

  const dates = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  const from = dates[dates.length - 1]
  if (from) fireEvent.change(from, { target: { value: args.from } })

  fillAmount(args.amount)

  const [save] = screen.queryAllByRole('button', { name: /حفظ|تأكيد|اعتماد/ })
  if (save) fireEvent.click(save)
}

/**
 * The smallest element whose own text satisfies every pattern. `document.body` matches
 * any set of patterns that appear anywhere on the page, which is why the match is
 * required to be a sentence-sized element: prose scattered across three cards has not
 * told the reader the two things together.
 */
function sentenceMatching(...patterns: RegExp[]): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('body *'))
    .filter((el) => {
      const text = el.textContent ?? ''
      return text.length > 0 && text.length < 400 && patterns.every((p) => p.test(text))
    })
    .sort((a, b) => (a.textContent ?? '').length - (b.textContent ?? '').length)[0]
}

// ── the catalogue (spec §4, `GET /job-titles`) ──────────────────────────────

describe('the title catalogue comes from GET /api/job-titles', () => {
  it('asks the API for the catalogue and renders the rows it sent', async () => {
    serveCatalogue()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/job-titles(\?|$)/).length,
        'A-5 never asked for GET /api/job-titles — it is still reading src/data JOB_TITLES',
      ).toBeGreaterThan(0),
    )

    const row = await waitFor(() => titleRow('فني ميكانيك'))
    expect(within(row).getByText('فني ميكانيك')).toBeTruthy()
    // `is_billing_title` is FR-BIL-1: what the client is billed for is not always what
    // the man is called, and A-4's price lists offer only the billing titles. The flag
    // is the server's, per row — «تدريب التعبئة» is not billed for and says so.
    expect(within(titleRow('تدريب التعبئة')).getByText(/داخلي|غير فوتري/)).toBeTruthy()
    expect(within(row).getByText(/فوتري/)).toBeTruthy()
  })

  it('takes each headcount from the API, never from the page’s own roster', async () => {
    serveCatalogue()
    mount()

    const row = await waitFor(() => titleRow('فني ميكانيك'))
    // spec §4: "headcount per title computed from live contracts". The prototype counts
    // `EMPLOYEES.filter(e => e.jobCode === code)` over a 240-row fixture that has no
    // relationship to the contracts in the database — a number that looks like a
    // headcount, is presented as one, and is not one. Archiving a title is decided on
    // it, so a stale or invented count is how a live title gets retired under thirty men.
    expect(within(row).getByText('34')).toBeTruthy()
    // Zero is the interesting one: it is what makes a title archivable, and it is the
    // value a page-side `?? 0` fallback also produces, so it has to be the server's.
    expect(within(titleRow('أمين مستودع')).getByText('0')).toBeTruthy()
    expect(within(titleRow('فني سقالات')).getByText('12')).toBeTruthy()
  })

  it('states the row count the server declared, not the number of rows it drew', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))

    // INV-9, and gate.md §2's last row for the page specs («shows total_row_count»).
    // The envelope says 27; four rows are in front of the reader. The two are allowed
    // to differ — the endpoint owns the filtering and the paging, and only it knows how
    // many rows the filtered set has — and a screen that counts what it rendered
    // reports 4. That is case L2 in miniature: a total over a filtered range that never
    // said it was one hid 42,368 JOD.
    //
    // Both count phrasings in the design system are primitives this task may not edit —
    // `DataTable`'s footer «الإجمالي عن N …» derives from `rows.length` and `RowCount`'s
    // «محسوب عن N …» takes a number — so the wired screen must feed the server's number
    // to the one that accepts it.
    expect(
      pageText(),
      'the catalogue states a count that is not the server’s total_row_count',
    ).toMatch(/(محسوب عن|الإجمالي عن) 27/)
  })

  it('sends the search to the server instead of filtering the rows it already holds', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))

    serve('GET', /^\/api\/job-titles\?[^#]*q=/, () => ({ body: listOf([mechanic], 1) }))

    expect(screen.getByPlaceholderText('بحث بالاسم…')).toBeTruthy()
    const [box] = screen.queryAllByPlaceholderText(/بحث/)
    const search = box ?? screen.queryAllByRole('textbox')[0]
    expect(search, 'A-5 has no search control at all').toBeTruthy()
    fireEvent.change(search as HTMLElement, { target: { value: 'ميكانيك' } })

    // `JobTitleListQuery.q` is a server-side name filter (`job-title.service.ts`: Arabic
    // or English name), and it has to stay one. A client that filters the page
    // it happens to be holding can only ever search what the last response contained,
    // and it cannot state a count for the rows it never received — which is the
    // previous assertion's failure mode, one filter later.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/job-titles\?[^#]*q=/).length,
        'typing in the search box sent no q= to the server — the filter is client-side',
      ).toBeGreaterThan(0),
    )
    await waitFor(() => {
      expect(() => titleRow('فني سقالات'), 'the server’s answer to the search was not rendered').toThrow()
    })
    expect(titleRow('فني ميكانيك')).toBeTruthy()
  })

  it('keeps nothing of the prototype catalogue when the request fails', async () => {
    serve('GET', /^\/api\/job-titles(\?|$)/, {
      status: 403,
      body: {
        code: 'Forbidden',
        message_ar: 'لا تملك صلاحية الاطلاع على دليل المسميات',
        message_en: 'the signed-in user may not read the job-title catalogue',
        details: { permission: 'lookups.job_title.read' },
        trace_id: '01TRACE00000000000000A052',
      },
    })
    mount()

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback
    // rather than commenting it out, and the error path is where that matters: a
    // catalogue that silently falls back to fifteen invented titles with invented rates
    // shows an operator a price list nobody approved, and shows it most convincingly
    // exactly when the real one could not be read.
    await waitFor(() =>
      expect(
        screen.getAllByText('لا تملك صلاحية الاطلاع على دليل المسميات').length,
        'the 403 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText('JT-01'),
      'the prototype catalogue is still on screen behind the error',
    ).toHaveLength(0)
    expect(screen.queryAllByText('JT-05')).toHaveLength(0)
    // `2.031` and `3.400` are `JOB_TITLES[2].costRate` / `saleRate` rendered by
    // `fmtMoney(x, 3)`. Nothing in the API produces a three-decimal rate; every rate it
    // sends is a four-place string. So either of these on screen is the fixture.
    expect(screen.queryAllByText('2.031')).toHaveLength(0)
    expect(screen.queryAllByText('3.400')).toHaveLength(0)
  })

  it('shows «تدريب التعبئة» as an ordinary job title (A7 — there is no trainee entity)', async () => {
    serveCatalogue()
    mount()

    const row = await waitFor(() => titleRow('تدريب التعبئة'))
    // Case A7: سامر and علاء فواز are on «تدريب التعبئة», and the corpus' answer is that
    // a trainee is a person on a title — not a trainee record, not a flag on the person,
    // not a second table. The row therefore sits in the same table as every other title,
    // carries the same live headcount, and answers the same endpoints; a separate
    // section or a «متدرب» tab is the entity re-entering by the back door.
    expect(within(row).getByText('تدريب التعبئة')).toBeTruthy()
    expect(within(row).getByText('6')).toBeTruthy()
    expect(
      screen.queryAllByRole('button', { name: /متدرب|المتدربين/ }),
      'A-5 has grown a trainee section; «تدريب التعبئة» is a job title like any other',
    ).toHaveLength(0)

    await selectTitle('تدريب التعبئة', TRAIN)
    expect(callsTo('GET', new RegExp(`^/api/job-titles/${TRAIN}/`)).length).toBeGreaterThan(0)
  })
})

// ── grades (spec §4, `GET /job-titles/{id}/grades`) ─────────────────────────

describe('grades belong to a title, not to a global scale', () => {
  it('loads the selected title’s grades, with each grade’s live headcount', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)

    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/job-titles/${MECH}/grades`)).length,
        'the screen never asked for the title’s grades',
      ).toBeGreaterThan(0),
    )

    // A grade's headcount answers the same question a title's does — "can I archive
    // this?" — one level down, and it is the number that says which of the four
    // mechanic grades is actually staffed.
    await waitFor(() => expect(screen.getAllByText(/ضغط منخفض/).length).toBeGreaterThan(0))
    expect(within(rowContaining('ضغط منخفض')).getByText('14')).toBeTruthy()

    const gradeCardTitle = screen
      .getAllByText(/درجات المسمى/)
      .find((element) => (element.textContent ?? '').includes('فني ميكانيك'))
    expect(gradeCardTitle?.textContent).toContain('فني ميكانيك')
    expect(gradeCardTitle?.textContent).not.toContain('MECH')
    await waitFor(() =>
      expect(
        datedRows().some((row) => (row.textContent ?? '').includes('ضغط عالٍ')),
        'the dated grade history is not name-first',
      ).toBe(true),
    )
  })

  it('builds the matrix from that title’s grades, not from A+ … D', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    openMatrix()

    // `GRADES = ['A+', 'A', 'B', 'C', 'D']` is a prototype constant with no table behind
    // it. In the schema a grade is a row under one title, so the mechanic's scale is
    // HP/LP/GEN/ASST/TRN and the scaffolder's is ADV/BASE — five columns of A+…D under
    // both is a scale the customer does not use, shown as if it were theirs.
    await waitFor(() => expect(screen.getAllByText(/HP/).length).toBeGreaterThan(0))
    for (const label of ['LP', 'GEN', 'ASST', 'TRN']) {
      expect(
        screen.getAllByText(new RegExp(label)).length,
        `the mechanic's «${label}» grade is not in the matrix`,
      ).toBeGreaterThan(0)
    }
    expect(
      screen.queryAllByText('A+'),
      'the matrix still carries the prototype’s global A+ … D scale',
    ).toHaveLength(0)
  })

  it('creates a grade under the title in the path, with an Idempotency-Key', async () => {
    serveCatalogue()
    serve('POST', new RegExp(`^/api/job-titles/${MECH}/grades$`), (_match, init) => {
      const input = JSON.parse(String(init.body ?? '{}')) as Partial<ApiGradeRow>
      return {
        body: {
          id: '01GRADE0000000000NEWMECH',
          job_title_id: MECH,
          code: input.code ?? '',
          name_ar: input.name_ar ?? null,
          sort_order: input.sort_order ?? 0,
          archived_at: null,
          headcount: 0,
        },
      }
    })
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)

    const fields = fieldsOpenedBy(() => {
      const [add] = screen.queryAllByRole('button', { name: /(إضافة|إنشاء)\s*(ال)?درجة/ })
      if (add) fireEvent.click(add)
    })
    for (const field of fields) fireEvent.change(field, { target: { value: 'TURBO' } })
    const [save] = screen.queryAllByRole('button', { name: /حفظ|تأكيد/ })
    if (save) fireEvent.click(save)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/grades$/)
      if (posts.length === 0) throw new Error('the add-grade control sent nothing')
      return posts
    })

    // The title comes from the PATH and is never a field in the payload
    // (`createGradeSchema` has no `job_title_id`, and `RowRepository.insert` supplies it
    // from the route) — a body that carries its own title id is a second, disagreeing
    // answer to which title this grade belongs to.
    expect(post?.url).toBe(`/api/job-titles/${MECH}/grades`)
    const body = bodyOf(post)
    expect(Object.keys(body)).not.toContain('job_title_id')
    expect(typeof body['code'], 'the grade payload has no code').toBe('string')
    // A double-click on a slow connection must not produce two grades to reconcile.
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })
})

// ── the rates matrix (FR-EMP-6, spec §5's A-5 bullet) ───────────────────────

describe('the rates matrix reads job_title_grade_rate', () => {
  it('asks for the title’s rates and renders the exact strings the server sent', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    setAsOf('2026-05-01')
    openMatrix()

    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/job-titles/${MECH}/rates`)).length,
        'the matrix never asked for GET /job-titles/{id}/rates — it is still projecting GRADE_MULT',
      ).toBeGreaterThan(0),
    )

    // INV-5 and CONVENTIONS §6: money is a string from the database to the pixel. The
    // golden line is "48.0000"; a round trip through `Number()` and the app's
    // three-decimal `fmtMoney` renders "48.000", and `rateAtGrade`'s `+(x).toFixed(3)`
    // renders "48". Both look like the rate. Neither is the string the server sent, and
    // the scale a rate was declared at is part of what was agreed.
    const [golden] = await waitFor(() => {
      const found = screen.getAllByText('48.0000')
      if (found.length === 0) throw new Error('the mechanic’s current HP rate is not on screen')
      return found
    })
    expect(screen.queryAllByText('48.000'), 'the rate was reformatted as a float').toHaveLength(0)
    expect(screen.queryAllByText('48')).toHaveLength(0)

    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic page.
    // `.num` is what carries that, whether it lands on the span or on the numeric cell.
    expect(golden?.closest('.num'), 'the rate is not rendering through .num').toBeTruthy()
  })

  it('gives one mechanic four different rates, one per grade', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    setAsOf('2026-05-01')
    openMatrix()

    // «ممكن ميكانيكي يكون فيه أربعة ريتات» — the sentence this whole table exists for.
    // 48.0000 / 32.5000 / 27.0000 / 18.0000 are four unrelated numbers: no multiplier
    // over a single base produces them, which is precisely why the prototype's
    // projection cannot be kept and dressed in real data. Each is a row in
    // `job_title_grade_rate` and each was agreed separately.
    for (const rate of ['48.0000', '32.5000', '27.0000', '18.0000']) {
      await waitFor(() =>
        expect(
          screen.getAllByText(rate).length,
          `the matrix is missing the ${rate} rate — it is showing a projection, not the rows`,
        ).toBeGreaterThan(0),
      )
    }

    // And they belong to the title that was selected. The scaffolder's rates live under
    // the scaffolder; a matrix that shows every title at once cannot have per-title
    // grade columns, and a matrix that keeps the last title's numbers under the new
    // title's name is worse than one that shows nothing.
    expect(screen.queryAllByText('55.0000')).toHaveLength(0)
    await selectTitle('فني سقالات', SCAF)
    openMatrix()
    await waitFor(() => expect(screen.getAllByText('55.0000').length).toBeGreaterThan(0))
    expect(screen.queryAllByText('48.0000')).toHaveLength(0)
  })

  it('shows no rate at all for a grade that has none, rather than a zero', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    setAsOf('2026-05-01')
    openMatrix()

    // The TRN grade has never had a default rate. That is ordinary, not an error —
    // `DefaultRateService.prefill()` says so in as many words: most titles never had a
    // default, and the form leaves the field empty for a human to fill "rather than
    // prefilling a zero somebody then signs". The prototype fills every cell by
    // construction, so the empty one is the assertion that the projection is gone.
    await waitFor(() => expect(screen.getAllByText(/تحت التدريب|TRN/).length).toBeGreaterThan(0))
    expect(
      screen.queryAllByText('0.0000'),
      'a grade with no default rate is being shown as zero',
    ).toHaveLength(0)
    expect(screen.queryAllByText('0.000')).toHaveLength(0)
  })

  it('says on the matrix that these are defaults and the contract’s rate is the one that pays', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    setAsOf('2026-05-01')
    openMatrix()
    await waitFor(() => expect(screen.getAllByText('48.0000').length).toBeGreaterThan(0))

    // `job_title_grade_rate` is DEFAULTS for prefilling a new contract form and NOTHING
    // else; `gates/p1/title-rate-not-in-money-path.spec.ts` fails the build if any money
    // or operations module so much as references the table. The API-side boundary is
    // enforced. The human-side one is a sentence on this screen: an operator looking at
    // a grid of rates under a job title will otherwise read it as what the man is paid,
    // and then argue with a payslip that came off his contract. The prototype's callout
    // explains the multiplier instead, which is the opposite reassurance.
    const notice = sentenceMatching(/افتراض/, /العقد|عقد/)
    expect(
      notice,
      'nothing on the matrix says these rates are defaults and the contract’s own rate governs',
    ).toBeTruthy()
  })
})

// ── the as-of control (FR-EMP-6, case A8) ───────────────────────────────────

describe('the as-of control chooses which rates the matrix shows', () => {
  it('sends as_of on the rates request when the date changes', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    openMatrix()

    setAsOf('2026-04-29')

    // spec §4: `GET /job-titles/{id}/rates?as_of=`. The filter is the SERVER's — it is
    // one `WHERE valid_from <= $2 AND (valid_to IS NULL OR $2 < valid_to)` and it is the
    // same predicate `prefill()` uses to choose a rate for a contract. A screen that
    // fetches the whole history and picks a row in the browser has written a second
    // implementation of the half-open bound, and the two will disagree on exactly one
    // day: the day a successor opens.
    const [dated] = await waitFor(() => {
      const requests = callsTo('GET', new RegExp(`^/api/job-titles/${MECH}/rates\\?`)).filter(
        (call) => asOfIn(call.url) === '2026-04-29',
      )
      if (requests.length === 0) {
        throw new Error('changing the as-of date sent no as_of=2026-04-29 to the server')
      }
      return requests
    })
    expect(dated?.url).toContain('as_of=2026-04-29')
  })

  it('shows the rate that was live on the as-of date, not today’s', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    openMatrix()

    // Case A8. The memo of 29-4 raised the HP mechanic from 40.0000 to 48.0000 with
    // effect from 2026-04-30, so on 04-29 the answer is 40.0000 and on 04-30 it is
    // 48.0000, with no day belonging to both — that is what half-open `[from, to)`
    // buys. A matrix that shows today's rate under a date somebody chose has answered
    // a question nobody asked, and it is the answer that gets copied into a contract.
    //
    // Asserted inside the HP grade's own row, not across the page, for two reasons:
    // the claim is about ONE cell — the rate for this grade on this date — and a rate
    // history shown elsewhere on the screen is legitimate and must stay legitimate.
    // The matrix's row is the grade, since grades are per title and the columns of the
    // old A+ … D projection are gone.
    setAsOf('2026-04-29')
    await waitFor(() =>
      expect(within(rowContaining('ضغط عالٍ')).getAllByText('40.0000').length).toBeGreaterThan(0),
    )
    expect(
      within(rowContaining('ضغط عالٍ')).queryAllByText('48.0000'),
      'the HP cell shows both sides of the 30-04 change at once — the as-of date is decorative',
    ).toHaveLength(0)

    setAsOf('2026-04-30')
    await waitFor(() =>
      expect(within(rowContaining('ضغط عالٍ')).getAllByText('48.0000').length).toBeGreaterThan(0),
    )
    expect(within(rowContaining('ضغط عالٍ')).queryAllByText('40.0000')).toHaveLength(0)
  })

  it('renders a closed rate and its successor as two dated rows, one of them current', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)

    // The history — `GET /rates` with no `as_of`, the service's own behaviour — is where
    // the pair is visible at once, and the pair IS the assertion: a rate change that
    // shows as one row with a new number in it has destroyed the answer to "what were we
    // paying in March?". Exactly one of the two may read as current; two live rates for
    // one (title, grade) is the state the table's exclusion constraint exists to forbid,
    // and a screen that renders it is claiming something the database cannot hold.
    const [closed, open] = await waitFor(() => {
      const dated = datedRows()
      const before = dated.find((row) => (row.textContent ?? '').includes('40.0000'))
      const after = dated.find((row) => (row.textContent ?? '').includes('48.0000'))
      if (!before || !after) {
        throw new Error(
          'the two dated rates for the HP grade are not both on screen — the screen shows ' +
            'only what is in force today, and the history the API sent is nowhere',
        )
      }
      return [before, after]
    })
    expect(closed, 'the two dated rates are collapsed into one row').not.toBe(open)
    expect(open?.textContent ?? '').toMatch(/ساري|مستمر|حالي/)
    expect(
      closed?.textContent ?? '',
      'the superseded rate still reads as if it were in force',
    ).not.toMatch(/ساري|مستمر|حالي/)
    // Both windows are stated, or they are not dated rows at all — «أربعة ريتات» is only
    // attributable if each of them says when it applied.
    expect(open?.textContent ?? '').toMatch(/\d{2}\/\d{2}\/\d{4}/)
  })
})

// ── writing a rate (spec §4, `POST /job-titles/{id}/rates`) ─────────────────

describe('a new rate is a succession, never an edit', () => {
  it('posts the amount as the string it was typed as, and edits no existing row', async () => {
    serveCatalogue()
    serveRateSuccession()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    openMatrix()

    submitRate({ gradeId: G1, from: '2026-07-01', amount: '52.5000' })

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/rates$/)
      if (posts.length === 0) throw new Error('the rate control sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/job-titles/${MECH}/rates`)

    const body = bodyOf(post)
    // `createJobTitleGradeRateSchema`: `grade_id` (the title comes from the path),
    // `valid_from`, `default_pay_rate_kind`, `default_pay_rate`, `default_billing_rate`.
    expect(Object.keys(body)).not.toContain('job_title_id')
    expect(
      [G1, G2, G3, G4, G5],
      'the payload does not say which grade this rate is for',
    ).toContain(body['grade_id'])
    expect(typeof body['valid_from']).toBe('string')
    expect(['monthly', 'daily', 'hourly']).toContain(body['default_pay_rate_kind'])

    // INV-5 does not stop at the network boundary. `positiveMoneyString` is a STRING on
    // the way out as well as the way in; a rate serialised as a JS number has already
    // been through a float by the time the server sees it, and `52.5` is not `52.5000` —
    // the places a rate was declared at are part of what was agreed.
    expect(typeof body['default_pay_rate'], 'the rate was sent as a number').toBe('string')
    expect(body['default_pay_rate']).toBe('52.5000')
    expect(String(post?.init.body ?? '')).not.toMatch(/"default_pay_rate":\s*[\d-]/)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // A rate is never edited in place: 0102's exclusion constraint on (job_title_id,
    // grade_id, daterange) refuses an overlap, so the only legal shape is close-and-open.
    // A screen that offers "edit this rate" is offering a request the database rejects.
    expect(
      callsTo('PUT', /rates/).concat(callsTo('PATCH', /rates/)),
      'the screen tried to edit a rate row in place',
    ).toHaveLength(0)
  })

  it('shows the succession the server returned, re-read from the server', async () => {
    serveCatalogue()
    serveRateSuccession()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    openMatrix()
    setAsOf('2026-05-01')
    await waitFor(() => expect(screen.getAllByText('48.0000').length).toBeGreaterThan(0))

    const before = callsTo('GET', new RegExp(`^/api/job-titles/${MECH}/rates`)).length
    submitRate({ gradeId: G1, from: '2026-07-01', amount: '52.5000' })

    // The server is the source of truth for what is now in force, so the mutation
    // invalidates the query rather than splicing its own response into local state:
    // `create()` closed the predecessor as a side effect, and a screen that only knows
    // about the row it just added still shows 48.0000 as open alongside it.
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/job-titles/${MECH}/rates`)).length,
        'the matrix was not re-read after the rate was saved',
      ).toBeGreaterThan(before),
    )

    // And the succession is visible as one: from 07-01 the HP cell is the new rate, and
    // the one it replaced is not also standing in that cell. Scoped to the grade's row
    // for the reason the as-of case is — a history panel showing 48.0000 as a closed
    // window is right, and must not be what fails here.
    setAsOf('2026-07-01')
    await waitFor(() =>
      expect(within(rowContaining('ضغط عالٍ')).getAllByText('52.5000').length).toBeGreaterThan(0),
    )
    expect(
      within(rowContaining('ضغط عالٍ')).queryAllByText('48.0000'),
      'the superseded rate is still shown as live for a date after its successor opened',
    ).toHaveLength(0)
  })

  it('renders the server’s refusal when the new rate does not start after the current one', async () => {
    serveCatalogue()
    serve('POST', /^\/api\/job-titles\/([^/?]+)\/rates$/, { status: 409, body: DATED_ROW_STARTED })
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    openMatrix()
    setAsOf('2026-05-01')
    await waitFor(() => expect(screen.getAllByText('48.0000').length).toBeGreaterThan(0))

    submitRate({ gradeId: G1, from: '2026-04-30', amount: '52.5000' })

    // `DatedRowStarted` is the ordinary mistake — a `valid_from` that does not move the
    // boundary forward — refused by name before the database's constraint ever sees it.
    // The screen's job is to say what the server said: the message names the date the
    // current rate started, which is the one piece of information that turns the refusal
    // into a next action.
    await waitFor(() =>
      expect(
        screen.getAllByText(DATED_ROW_STARTED.message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    // The refusal replaces nothing: losing the matrix to an error page means losing the
    // rates the operator was comparing against, and the way back to them.
    expect(screen.getAllByText('48.0000').length).toBeGreaterThan(0)
  })
})

// ── the title itself (spec §4, `POST` / `PUT /job-titles`) ──────────────────

describe('creating and renaming a title', () => {
  it('posts the contracts payload and nothing the API has no column for', async () => {
    serveCatalogue()
    serve('POST', /^\/api\/job-titles$/, (_match, init) => {
      const input = JSON.parse(String(init.body ?? '{}')) as Partial<ApiJobTitleRow>
      return {
        body: {
          id: '01JOBTITLE00000000000NEW1',
          name_ar: input.name_ar ?? '',
          name_en: input.name_en ?? null,
          is_billing_title: input.is_billing_title ?? false,
          archived_at: null,
          headcount: 0,
          grade_count: 0,
        },
      }
    })
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))

    // The code field no longer exists; the form collects the title name and optional
    // English name only.
    const fields = fieldsOpenedBy(() =>
      fireEvent.click(screen.getByRole('button', { name: /إضافة مسمى/ })),
    )
    expect(screen.queryAllByLabelText(/رمز المسمى/)).toHaveLength(0)
    if (fields[0]) fireEvent.change(fields[0], { target: { value: 'فني تبريد وتكييف' } })
    if (fields[1]) fireEvent.change(fields[1], { target: { value: 'HVAC' } })
    const [save] = screen.queryAllByRole('button', { name: /حفظ|تأكيد/ })
    if (save) fireEvent.click(save)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/job-titles$/)
      if (posts.length === 0) throw new Error('the add-title form sent nothing')
      return posts
    })

    const body = bodyOf(post)
    expect(String(post?.init.body ?? '')).toContain('فني تبريد وتكييف')
    expect(Object.keys(body)).not.toContain('code')
    expect(Object.keys(body)).toContain('name_ar')
    expect(Object.keys(body)).toContain('is_billing_title')

    // The prototype's modal collects a grade and two rates alongside the name, because
    // in the fixture a title HAS a rate and a grade. In the schema it has neither: a
    // grade is a child row (`POST /job-titles/{id}/grades`) and a rate is an
    // effective-dated row under a (title, grade) pair (`POST /job-titles/{id}/rates`),
    // and `createJobTitleSchema` has four fields. Sending the others gets them dropped
    // silently — the operator typed a rate, watched it be accepted, and it was never
    // stored anywhere.
    for (const invented of ['grade', 'cost_rate', 'sale_rate', 'costRate', 'saleRate', 'default_pay_rate']) {
      expect(
        Object.keys(body),
        `the create payload still carries «${invented}», which job_title has no column for`,
      ).not.toContain(invented)
    }
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('renames a title with PUT and never sends its code', async () => {
    serveCatalogue()
    serve('PUT', new RegExp(`^/api/job-titles/${MECH}$`), (_match, init) => {
      const input = JSON.parse(String(init.body ?? '{}')) as Partial<ApiJobTitleRow>
      return { body: { ...mechanic, ...input } }
    })
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)

    const fields = fieldsOpenedBy(() => {
      const [edit] = screen.queryAllByRole('button', { name: /(تعديل|تحرير)\s*(ال)?مسمى/ })
      if (edit) fireEvent.click(edit)
    })
    for (const field of fields) fireEvent.change(field, { target: { value: 'فني ميكانيك أول' } })
    const [save] = screen.queryAllByRole('button', { name: /حفظ|تأكيد/ })
    if (save) fireEvent.click(save)

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/job-titles\/[^/]+$/)
      if (requests.length === 0) throw new Error('the edit control sent no PUT')
      return requests
    })
    expect(put?.url).toBe(`/api/job-titles/${MECH}`)

    // `updateJobTitleSchema` omits `code` on purpose, and the service filters it out of
    // the update columns as well: the code is the stable handle the seeds, the
    // customer's own sheets and every export join on, and a code that changes under a
    // historical reference is worse than a name spelled wrong. A bad code is fixed by
    // archiving the row and creating its replacement, never by an edit here.
    const body = bodyOf(put)
    expect(
      Object.keys(body),
      'the rename payload carries a code — the API will reject it, and it should',
    ).not.toContain('code')
    expect(Object.keys(body)).toContain('name_ar')
    expect(headerOf(put?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })
})

// ── archive replaces delete, both ways (INV-10, PD-43) ──────────────────────
//
// «تدريب التعبئة» is a job title and stays one (A7): nothing on this screen deletes. A
// title or a grade leaves the new-contract form by ARCHIVE, keeps every contract that
// names it, stays reachable here under «إظهار المؤرشفة», and can be brought back.

describe('archive and unarchive a title or a grade', () => {
  /** The stub keeps the catalogue's archived flags so the widened list can show them. */
  let archivedIds: Set<string>

  function serveLifecycle() {
    archivedIds = new Set()
    const stamp = (id: string) => (archivedIds.has(id) ? '2026-09-20T08:00:00.000Z' : null)
    serve('GET', /^\/api\/job-titles(\?[^#]*)?$/, (match) => {
      const widened = /include_archived=true/.test(match[0])
      const rows = TITLES.map((t) => ({ ...t, archived_at: stamp(t.id) })).filter((t) => widened || !t.archived_at)
      return { body: listOf(rows, rows.length) }
    })
    serve('GET', /^\/api\/job-titles\/([^/?]+)\/grades(\?[^#]*)?$/, (match) => {
      const widened = /include_archived=true/.test(match[0])
      const rows = (GRADES_BY_TITLE[match[1] ?? ''] ?? [])
        .map((g) => ({ ...g, archived_at: stamp(g.id) }))
        .filter((g) => widened || !g.archived_at)
      return { body: listOf(rows) }
    })
    serve('POST', /^\/api\/job-titles\/([^/?]+)\/(archive|unarchive)$/, (match) => {
      const id = match[1] ?? ''
      if (match[2] === 'archive') archivedIds.add(id)
      else archivedIds.delete(id)
      const title = TITLES.find((t) => t.id === id) ?? TITLES[0]
      return { body: { ...title, archived_at: stamp(id) } }
    })
    serve('POST', /^\/api\/job-titles\/([^/?]+)\/grades\/([^/?]+)\/(archive|unarchive)$/, (match) => {
      const gradeId = match[2] ?? ''
      if (match[3] === 'archive') archivedIds.add(gradeId)
      else archivedIds.delete(gradeId)
      const grade = (GRADES_BY_TITLE[match[1] ?? ''] ?? []).find((g) => g.id === gradeId)
      return { body: { ...grade, archived_at: stamp(gradeId) } }
    })
  }

  function reasonField(): HTMLTextAreaElement | undefined {
    return document.querySelector<HTMLTextAreaElement>('textarea') ?? undefined
  }

  function confirm(pattern: RegExp) {
    const [button] = screen.queryAllByRole('button', { name: pattern })
    if (!button) throw new Error(`no confirm button matching ${pattern}`)
    fireEvent.click(button)
  }

  it('archives the selected title with POST …/archive and the typed reason, then drops it from the default list', async () => {
    serveCatalogue()
    serveLifecycle()
    mount()
    await waitFor(() => titleRow('أمين مستودع'))
    await selectTitle('أمين مستودع', STORE)

    const [archive] = screen.queryAllByRole('button', { name: /^أرشفة\s*(ال)?مسمى/ })
    expect(archive, 'A-5 offers no archive button for the selected title').toBeDefined()
    fireEvent.click(archive as HTMLElement)

    const field = reasonField()
    if (field) fireEvent.change(field, { target: { value: 'لم يعد يُتعاقد عليه' } })
    confirm(/تأكيد الأرشفة/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) throw new Error('the archive dialogue sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/job-titles/${STORE}/archive`)
    expect(bodyOf(post)['reason']).toBe('لم يعد يُتعاقد عليه')
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // PD-43: the list is re-read and the archived row is gone from the DEFAULT view.
    await waitFor(() =>
      expect(screen.getAllByRole('row').some((r) => (r.textContent ?? '').includes('أمين مستودع'))).toBe(false),
    )
  })

  it('a blank reason crosses the wire as null, never as an empty string', async () => {
    serveCatalogue()
    serveLifecycle()
    mount()
    await waitFor(() => titleRow('أمين مستودع'))
    await selectTitle('أمين مستودع', STORE)

    const [archive] = screen.queryAllByRole('button', { name: /^أرشفة\s*(ال)?مسمى/ })
    fireEvent.click(archive as HTMLElement)
    confirm(/تأكيد الأرشفة/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) throw new Error('the archive dialogue sent nothing')
      return posts
    })
    expect(bodyOf(post)['reason']).toBeNull()
  })

  it('warns before archiving a title that still carries live contracts, and sends the request anyway', async () => {
    serveCatalogue()
    serveLifecycle()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)

    const [archive] = screen.queryAllByRole('button', { name: /^أرشفة\s*(ال)?مسمى/ })
    fireEvent.click(archive as HTMLElement)

    // The dialogue states the live headcount (34) beside the warning — the decision is
    // taken with the number in view, exactly as A-6 does with `usage_count`.
    await waitFor(() => expect(sentenceMatching(/عليه عقود سارية الآن/)).toBeDefined())
    expect(sentenceMatching(/عقود سارية عليه/, /34/), 'the dialogue does not state the live headcount').toBeDefined()

    confirm(/تأكيد الأرشفة/)
    await waitFor(() => expect(callsTo('POST', new RegExp(`/api/job-titles/${MECH}/archive$`)).length).toBe(1))
  })

  it('shows archived rows only under «إظهار المؤرشفة», sending include_archived=true to the server', async () => {
    serveCatalogue()
    serveLifecycle()
    archivedIds.add(STORE)
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))

    expect(
      screen.getAllByRole('row').some((r) => (r.textContent ?? '').includes('أمين مستودع')),
      'an archived title is on the DEFAULT list',
    ).toBe(false)
    expect(callsTo('GET', /include_archived=true/).length, 'the default list asked for archived rows').toBe(0)

    const toggle = screen.getByLabelText(/إظهار المؤرشفة/)
    fireEvent.click(toggle)

    await waitFor(() => expect(callsTo('GET', /\/api\/job-titles\?[^#]*include_archived=true/).length).toBeGreaterThan(0))
    const row = await waitFor(() => titleRow('أمين مستودع'))
    expect(row.textContent).toContain('مؤرشف')
  })

  it('offers unarchive on an archived title, and POSTs …/unarchive', async () => {
    serveCatalogue()
    serveLifecycle()
    archivedIds.add(STORE)
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    fireEvent.click(screen.getByLabelText(/إظهار المؤرشفة/))
    await waitFor(() => titleRow('أمين مستودع'))
    await selectTitle('أمين مستودع', STORE)

    expect(screen.queryAllByRole('button', { name: /^أرشفة\s*(ال)?مسمى/ }), 'an archived title must not offer archive again').toHaveLength(0)
    const [restore] = screen.queryAllByRole('button', { name: /إلغاء أرشفة\s*(ال)?مسمى/ })
    expect(restore, 'A-5 offers no way back from archive').toBeDefined()
    fireEvent.click(restore as HTMLElement)

    const field = reasonField()
    if (field) fireEvent.change(field, { target: { value: 'عاد التعاقد عليه' } })
    confirm(/تأكيد إلغاء الأرشفة/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/unarchive$/)
      if (posts.length === 0) throw new Error('the unarchive dialogue sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/job-titles/${STORE}/unarchive`)
    expect(bodyOf(post)['reason']).toBe('عاد التعاقد عليه')

    // Back on the list without the badge, from a re-read of the server.
    await waitFor(() => expect(titleRow('أمين مستودع').textContent).not.toContain('مؤرشف'))
  })

  it('archives a grade under its title’s path, and unarchives it from the widened list', async () => {
    serveCatalogue()
    serveLifecycle()
    mount()
    await waitFor(() => titleRow('فني ميكانيك'))
    await selectTitle('فني ميكانيك', MECH)
    await waitFor(() => rowContaining('ASST'))

    fireEvent.click(screen.getByRole('button', { name: /أرشفة الدرجة ASST/ }))
    confirm(/تأكيد الأرشفة/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/grades\/[^/]+\/archive$/)
      if (posts.length === 0) throw new Error('the grade archive dialogue sent nothing')
      return posts
    })
    // The TITLE is in the path — a grade under another title is that route's 404.
    expect(post?.url).toBe(`/api/job-titles/${MECH}/grades/${G4}/archive`)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    await waitFor(() =>
      expect(screen.getAllByRole('row').some((r) => (r.textContent ?? '').includes('ASST')), 'the archived grade left the default grade list').toBe(false),
    )

    fireEvent.click(screen.getByLabelText(/إظهار المؤرشفة/))
    const row = await waitFor(() => rowContaining('ASST'))
    expect(row.textContent).toContain('مؤرشف')

    fireEvent.click(screen.getByRole('button', { name: /إلغاء أرشفة الدرجة ASST/ }))
    confirm(/تأكيد إلغاء الأرشفة/)
    await waitFor(() => expect(callsTo('POST', new RegExp(`/api/job-titles/${MECH}/grades/${G4}/unarchive$`)).length).toBe(1))
    await waitFor(() => expect(rowContaining('ASST').textContent).not.toContain('مؤرشف'))
  })

  it('renders the server’s refusal inside the dialogue instead of closing it', async () => {
    serveCatalogue()
    serveLifecycle()
    serve('POST', new RegExp(`^/api/job-titles/${STORE}/archive$`), {
      status: 403,
      body: {
        code: 'Forbidden',
        message_ar: 'ليست لديك صلاحية أرشفة المسميات',
        message_en: 'lookups.job_title.update is required',
      },
    })
    mount()
    await waitFor(() => titleRow('أمين مستودع'))
    await selectTitle('أمين مستودع', STORE)

    const [archive] = screen.queryAllByRole('button', { name: /^أرشفة\s*(ال)?مسمى/ })
    fireEvent.click(archive as HTMLElement)
    confirm(/تأكيد الأرشفة/)

    await waitFor(() => expect(pageText()).toContain('ليست لديك صلاحية أرشفة المسميات'))
    // Still open, still offering the confirm — the operator reads the refusal where they acted.
    expect(screen.queryAllByRole('button', { name: /تأكيد الأرشفة/ }).length).toBeGreaterThan(0)
  })
})
