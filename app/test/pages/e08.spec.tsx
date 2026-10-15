import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import E08Mobilization from '../../src/pages/employee/E08Mobilization'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * E-8 «كشف المباشرات» against the real API (spec §5, `POST /mobilization/batches` →
 * preview → `POST …/commit {preview_hash}`).
 *
 * Automates gate.md §3 check 6 in full — *"E-8 on a tablet width: paste/enter 20 rows
 * incl. one duplicate national id → preview shows 19 new + 1 candidate; commit → 19
 * persons in probation with contracts on the chosen package"* — and the two clauses
 * gate.md §2 assigns to `gates/p1/mobilization-preview.spec.ts` at the API layer, from
 * the other end of the wire: the four outcomes are COUNTED and every row is in exactly
 * one of them, and a commit whose hash no longer matches is refused rather than applied.
 * What is left for a human at the gate is a tablet and a real server, not discovering
 * whether the screen calls the endpoint.
 *
 * This is CONVENTIONS §4's preview rule at its sharpest. `mobilization.controller.ts`
 * says it in its own header: there is deliberately no `PUT /mobilization/batches/{id}`
 * and no way to edit a row after the preview, because *"a batch whose rows changed is a
 * batch whose preview is a lie"*. Case A6 is the argument for every assertion below —
 * 456 rows went in, 452 were real men, the four spelling variants were found by hand
 * months later in an advances aggregation, and by then eleven pairs had been merged by
 * somebody reading names off a screen. **A bulk action that applies something other
 * than what was previewed is worse than one that fails**, because 456 rows is more than
 * anybody re-reads.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `INITIAL_ROWS = makeRows(14)`, `TARGET_HEADCOUNT` and
 * `SUPERVISORS` constants in `E08Mobilization.tsx`, holds the sheet in a local
 * `useState`, and its «إرسال الكشف للاعتماد» button opens a confirmation modal over
 * that array and sets a local `locked` flag. Nothing leaves the browser. So every
 * assertion below fails — that is the point.
 *
 * Written red by the orchestrator; made green by P1-T18 (`app/src/api/onboarding.ts`
 * + `E08Mobilization.tsx`).
 *
 * Three deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md's T18 row suggests msw;
 *   msw is not installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx`
 *   and the five p0 page specs already share a working fetch-stub pattern. One
 *   convention beats two.
 *
 *   Nothing here imports `app/src/api/onboarding.ts`. That module does not exist yet —
 *   the wiring lane creates it — and importing it would break `pnpm typecheck`, which
 *   is part of the gate. A spec that cannot compile is not a red test, it is a broken
 *   build. So this file imports the PAGE and stubs `fetch` underneath it.
 *
 *   Every mocked payload is the shape the server really sends, built from
 *   `packages/contracts/src/onboarding.ts` rather than invented:
 *   `mobilizationPreviewSchema`'s `{batch_id, site_id, work_package_id, department_id,
 *   attendance_type, status, rows, counts, total_row_count, preview_hash}`,
 *   `mobilizationRowPreviewSchema`'s server-computed `outcome` / `invalid_reasons` /
 *   `matched_on` / `candidate_person_id`, `mobilizationCommitResultSchema`'s per-row
 *   `{row_no, outcome, committed, person_id, contract_id}`, and the 409 envelope
 *   verbatim from `mobilization.service.ts`'s `previewStale()`. The `counts` in every
 *   fixture are TALLIED from its own rows by `previewOf` below, so a fixture here
 *   cannot claim an arithmetic the server would never produce — the same superRefine
 *   the contract applies («the four counts must account for every row in the batch»).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E8 = screenDef('E-8')

// ── the fixture: gate.md §3.6's own sheet ───────────────────────────────────
//
// Twenty rows, one of which carries a national id that already belongs to a live
// person — «حسين ابو صعيليك» against the file's «حسين أبو صعيليك», one hamza apart.
// That is A6 in miniature and it is why PD-41 exists: the ids are EQUAL, so the row
// cannot be `new_person`; the names DISAGREE, so the server refuses to call it
// `matched_existing` and hands the row to a human instead. The name difference is what
// stops the server reaching a verdict — it never produces one (INV-8).

const BATCH = '01MOBBATCH00000000000001'
const PREVIEW_HASH = 'p1-mob-9c2f41ab7d3e5580'
const LIVE_PERSON = '01PERSON0000000000000042'
const LIVE_PERSON_NAME = 'محمد عبدالله'
const NEW_PERSON = '01PERSON0000000000000901'
const NEW_CONTRACT = '01CONTRACT000000000000901'
const JOB_TITLE = '01JOBTITLE000000000000001'
const GRADE = '01GRADE00000000000000001'
const WORK_PACKAGE = '01WORKPACKAGE00000000001'
const DEPARTMENT = '01DEPARTMENT000000000001'

/** `mobilizationRowSchema` — one row of the sheet as it is pasted or typed. */
type ApiRow = {
  row_no: number
  name_ar: string
  national_id: string | null
  id_or_passport: string | null
  job_title_id: string | null
  grade_id: string | null
  /** A decimal string, never a JS number (INV-5); `NUMERIC(18,4)` on the row. */
  daily_rate: string | null
  start_date: string | null
  readiness: { medical: boolean; safety: boolean; equipment: boolean }
  notes: string | null
}

type Outcome = 'new_person' | 'matched_existing' | 'duplicate_candidate' | 'invalid'

/** `MOBILIZATION_INVALID_REASONS` — five members; the fifth is PD-54's. */
type InvalidReason =
  | 'no_id_document'
  | 'unknown_job_title'
  | 'start_date_too_old'
  | 'duplicate_row_in_batch'
  | 'no_pay_rate'

/** `mobilizationRowPreviewSchema` — the submitted row plus what the server decided. */
type ApiPreviewRow = ApiRow & {
  outcome: Outcome
  invalid_reasons: InvalidReason[]
  /** `MOBILIZATION_MATCH_KEYS` has two members and no `name`, and never will (INV-8). */
  matched_on: 'national_id' | 'passport' | null
  person_id: string | null
  candidate_person_id: string | null
  candidate_person_name_ar?: string | null
  contract_id: string | null
}

/** `mobilizationPreviewCountsSchema` — one count per `MOBILIZATION_OUTCOMES` member. */
type Counts = Record<Outcome, number>

type ApiPreview = {
  batch_id: string
  site_id: string
  work_package_id: string | null
  department_id: string | null
  attendance_type: 'شهري' | 'شفتات' | 'يوميات' | 'مقطوع'
  status: 'previewed' | 'committed' | 'abandoned'
  rows: ApiPreviewRow[]
  counts: Counts
  total_row_count: number
  preview_hash: string
}

/** `mobilizationCommitResultSchema` — what commit did with each row. */
type ApiCommitRow = {
  row_no: number
  outcome: Outcome
  /** False for `duplicate_candidate` and `invalid`: the row stays for a human to settle. */
  committed: boolean
  person_id: string | null
  contract_id: string | null
}

type ApiCommitResult = {
  batch_id: string
  preview_hash: string
  rows: ApiCommitRow[]
  counts: Counts
  total_row_count: number
}

const FIRST = ['محمد', 'أحمد', 'خالد', 'رامي', 'نضال', 'فادي', 'مهند', 'أنس', 'باسل', 'جمال']
const LAST = [
  'أبو صعيليك', 'الخطيب', 'بني عطا', 'الزيود', 'السميرات', 'الطوالبة',
  'الجبور', 'الشرايري', 'الدلابيح', 'الرواشدة', 'الفقهاء',
]

/** The row whose national id already belongs to `LIVE_PERSON`, spelled differently. */
const DUPLICATE_ROW_NO = 7
const DUPLICATE_NATIONAL_ID = '9812345678'
const DUPLICATE_NAME = 'حسين ابو صعيليك'

/**
 * The daily rate every row carries. `"40.0000"` is A9's own number — نورالدين احمد's
 * contract rate, four decimals, a string from the database to the pixel — and it is
 * here rather than `40` so that any `Number()` anywhere on the path shows up as a
 * changed value rather than as an identical one (INV-5).
 */
const DAILY_RATE = '40.0000'

/** The twenty rows the operator pastes or types (gate.md §3.6). */
const SHEET: ApiRow[] = Array.from({ length: 20 }, (_, index) => {
  const rowNo = index + 1
  const duplicate = rowNo === DUPLICATE_ROW_NO
  return {
    row_no: rowNo,
    name_ar: duplicate ? DUPLICATE_NAME : `${FIRST[index % FIRST.length]} ${LAST[index % LAST.length]}`,
    national_id: duplicate ? DUPLICATE_NATIONAL_ID : String(9901000000 + rowNo),
    id_or_passport: null,
    job_title_id: JOB_TITLE,
    grade_id: GRADE,
    daily_rate: DAILY_RATE,
    start_date: '2026-04-15',
    readiness: { medical: true, safety: true, equipment: false },
    notes: null,
  }
})

/**
 * A four-row sheet for the cases that are about the commit rather than about the
 * counting. Its third row is the duplicate. Four rows instead of twenty because every
 * cell is typed through the grid one `fireEvent` at a time, and the arithmetic the
 * long sheet exists to prove is proved once, where it belongs, in «the preview counts
 * the four outcomes» below.
 */
const DUPLICATE_SHORT_ROW_NO = 3
const SHORT: ApiRow[] = [SHEET[0], SHEET[1], SHEET[DUPLICATE_ROW_NO - 1], SHEET[3]].map(
  (row, index) => ({ ...row, row_no: index + 1 }),
)

/**
 * Build a preview the way the server does: decide each row, then TALLY the counts off
 * the decisions. `mobilizationPreviewSchema`'s superRefine refuses a preview whose four
 * counts do not account for every row, so a fixture that set them by hand could quietly
 * describe a response the API can never send — and this file would then be sending the
 * wiring lane to build a client for an API that does not exist.
 */
function previewOf(
  rows: ApiRow[],
  decide: (row: ApiRow) => Partial<ApiPreviewRow> = () => ({}),
  over: Partial<ApiPreview> = {},
): ApiPreview {
  const decided: ApiPreviewRow[] = rows.map((row) => ({
    ...row,
    outcome: 'new_person',
    invalid_reasons: [],
    matched_on: null,
    person_id: null,
    candidate_person_id: null,
    contract_id: null,
    ...decide(row),
  }))
  const counts: Counts = { new_person: 0, matched_existing: 0, duplicate_candidate: 0, invalid: 0 }
  for (const row of decided) counts[row.outcome] += 1
  return {
    batch_id: BATCH,
    site_id: 'SHD',
    work_package_id: WORK_PACKAGE,
    department_id: DEPARTMENT,
    attendance_type: 'يوميات',
    status: 'previewed',
    rows: decided,
    counts,
    total_row_count: decided.length,
    preview_hash: PREVIEW_HASH,
    ...over,
  }
}

/** The duplicate's decision: an id match against a live person, name spelled otherwise. */
const asDuplicate: Partial<ApiPreviewRow> = {
  outcome: 'duplicate_candidate',
  matched_on: 'national_id',
  candidate_person_id: LIVE_PERSON,
  candidate_person_name_ar: LIVE_PERSON_NAME,
}

/** gate.md §3.6's answer: 19 new + 1 candidate out of 20. */
const PREVIEW_20 = previewOf(SHEET, (row) => (row.row_no === DUPLICATE_ROW_NO ? asDuplicate : {}))

/**
 * All four outcomes at once, and all five invalid reasons across three rows — 14 new,
 * 1 matched, 2 candidates, 3 invalid. This is the fixture the counting cases use,
 * because an outcome set that never produces a `matched_existing` or an `invalid` row
 * cannot tell a screen that renders three of the four from one that renders four.
 */
const PREVIEW_MIXED = previewOf(SHEET, (row) => {
  switch (row.row_no) {
    // Neither a national id nor a passport, AND a title the lookup does not know. Both
    // reasons are on the row, because a sheet fixed one reason per trip is a sheet
    // fixed four times.
    case 3:
      return {
        national_id: null,
        id_or_passport: null,
        job_title_id: null,
        outcome: 'invalid',
        invalid_reasons: ['no_id_document', 'unknown_job_title'],
      }
    // PD-54. `employment_contract.pay_rate` is NOT NULL and `daily_rate` is nullable,
    // so this row cannot become a contract — and until `no_pay_rate` existed the
    // refusal happened at COMMIT, which is the one thing a preview is for.
    case 4:
      return { daily_rate: null, outcome: 'invalid', invalid_reasons: ['no_pay_rate'] }
    // §2.4: a start date before today − 60 days is `invalid`, not a backdated
    // mobilization. `MOBILIZATION_MAX_BACKDATE_DAYS` is 60.
    case 5:
      return {
        start_date: '2025-11-01',
        outcome: 'invalid',
        invalid_reasons: ['start_date_too_old'],
      }
    case DUPLICATE_ROW_NO:
      return asDuplicate
    // The second match key. A row decided on a passport must SAY passport — an
    // operator who is told «الرقم الوطني» goes and looks at the wrong column.
    case 9:
      return {
        id_or_passport: 'P-4471902',
        outcome: 'duplicate_candidate',
        matched_on: 'passport',
        candidate_person_id: LIVE_PERSON,
        candidate_person_name_ar: LIVE_PERSON_NAME,
      }
    // The id matched a live person and the name AGREES: he is already on file, so
    // commit gives him a contract and creates nobody (§2.4).
    case 11:
      return { outcome: 'matched_existing', matched_on: 'national_id', person_id: LIVE_PERSON }
    default:
      return {}
  }
})

/** The four-row preview: 3 new + 1 candidate. */
const PREVIEW_4 = previewOf(SHORT, (row) =>
  row.row_no === DUPLICATE_SHORT_ROW_NO ? asDuplicate : {},
)

/**
 * What commit did with `PREVIEW_4`. Three men created with a contract each; the
 * candidate row `committed: false`, its `person_id` and `contract_id` still null.
 * A6's four, at the scale a test can type: they stay on the batch for a human, keyed
 * on the id and never on the spelling (PD-42).
 */
const COMMIT_4: ApiCommitResult = {
  batch_id: BATCH,
  preview_hash: PREVIEW_HASH,
  rows: PREVIEW_4.rows.map((row) => ({
    row_no: row.row_no,
    outcome: row.outcome,
    committed: row.outcome === 'new_person',
    person_id: row.outcome === 'new_person' ? `${NEW_PERSON}${row.row_no}` : null,
    contract_id: row.outcome === 'new_person' ? `${NEW_CONTRACT}${row.row_no}` : null,
  })),
  counts: PREVIEW_4.counts,
  total_row_count: PREVIEW_4.total_row_count,
}

/**
 * `mobilization.service.ts`'s `previewStale()`, envelope and Arabic verbatim. The
 * `details.batch_id` is not decoration: the service's own comment says it is *"what E-8
 * re-opens the batch on"*.
 */
const PREVIEW_STALE = {
  code: 'PreviewStale',
  message_ar: 'تغيّرت البيانات بعد المعاينة — راجع الكشف من جديد',
  message_en: `the preview of mobilization batch ${BATCH} is stale: the population moved since the preview was computed`,
  details: { batch_id: BATCH, reason: 'the population moved since the preview was computed' },
  trace_id: '01TRACE0000000000000000031',
}

/** The same 409 for the other stale state: a batch that has already been applied. */
const ALREADY_COMMITTED = {
  code: 'PreviewStale',
  message_ar: 'تم تثبيت هذا الكشف مسبقاً',
  message_en: `the preview of mobilization batch ${BATCH} is stale: the batch is already committed`,
  details: { batch_id: BATCH, reason: 'the batch is already committed' },
  trace_id: '01TRACE0000000000000000032',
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
      const { status = 200, body } =
        typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed once,
      // and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query must not
      // make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather than
    // thrown, so the failure shows up as an unhandled route in the message instead of
    // being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `e08.spec.tsx has no route for ${method} ${url}`,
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

/**
 * The three routes of spec §4's mobilization row. `POST /batches` returns the preview,
 * `GET /batches/{id}` returns the STORED preview unchanged (the service is explicit
 * that it does not recompute — E-8 reopens a batch on a tablet that went offline
 * mid-review, and a re-read that recomputed would hand back a hash the operator never
 * approved), and `POST /batches/{id}/commit` applies exactly it.
 */
function serveMobilization(preview: ApiPreview, commit: Reply = { body: COMMIT_4 }) {
  serve('POST', /^\/api\/mobilization\/batches$/, { body: preview })
  serve('GET', new RegExp(`^/api/mobilization/batches/${BATCH}$`), { body: preview })
  serve('POST', new RegExp(`^/api/mobilization/batches/${BATCH}/commit$`), commit)
  serveCatalogue()
}

/**
 * The four catalogue reads the toolbar makes (P1-FIX-27).
 *
 * The site, department, work package and job title used to come from `app/src/data` — the
 * prototype population — which meant the ids this screen posts into
 * `POST /mobilization/batches` were SEED ids. Against a real database that is a batch
 * naming a site that does not exist, or, worse, one that does and is somebody else's. They
 * come from the server now, so the stub has to serve them, and the ids below are the ones
 * every assertion in this file about `site_id` and `work_package_id` reads back.
 */
// `WORK_PACKAGE`, `DEPARTMENT` and `JOB_TITLE` are already the batch's own ids above; the
// catalogue serves the SAME ones, so what the toolbar picks and what the preview echoes are
// one id rather than two that happen to agree.
const SITE = '01SITE0000000000000000SHD'
const CLIENT = '01CLIENT00000000000000001'

function serveCatalogue() {
  serve('GET', /^\/api\/sites(\?.*)?$/, {
    body: {
      rows: [{ id: SITE, client_id: CLIENT, code: 'SHD', name_ar: 'الشت داون (حشد موسمي)' }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(\?.*)?$/, {
    body: {
      rows: [{ id: DEPARTMENT, site_id: SITE, series_id: DEPARTMENT, name_ar: 'السقالات' }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/work-packages(\?.*)?$/, {
    body: {
      rows: [
        {
          id: WORK_PACKAGE,
          client_id: CLIENT,
          po_number: 'PO-SHD-2026-01',
          name: 'حشد الشت داون',
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/job-titles(\?.*)?$/, {
    body: {
      rows: [
        { id: JOB_TITLE, code: 'SCAFF', name_ar: 'فني سقايل', is_billing_title: true },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E8.path]}>
        <E08Mobilization screen={E8} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

/**
 * The preview panel's own box. `ui/Modal` is a DO-NOT-EDIT primitive and sets no
 * `role="dialog"`, so its overlay — the one fixed, z-50 element the design system
 * produces — is the only handle there is. Falls back to the page, so a case that fails
 * fails on the number it came for rather than on the chrome around it.
 */
function panel(): HTMLElement {
  return (document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null) ?? document.body
}

/** The sheet's own rows: `<tr>`s in the grid's body, never the totals row in `tfoot`. */
function dataRows(): HTMLElement[] {
  return screen.queryAllByRole('row').filter((row) => row.closest('tbody') !== null)
}

/**
 * The cells of one sheet row, located positionally. The approved layout is a grid: its
 * columns are headed once at the top and there is no per-cell label to query by, so the
 * order is `screens.md`'s row for E-8 — الاسم، الرقم الوطني، الهوية/الجواز، المهنة
 * والدرجة، الأجر اليومي، تاريخ المباشرة، الجاهزية، ملاحظات — which is also the order
 * the sheet the operator is copying from is printed in.
 */
function cellsOf(row: HTMLElement) {
  const all = [...row.querySelectorAll('input')]
  return {
    text: all.filter((el) => el.type === 'text'),
    rate: all.find((el) => el.type === 'number'),
    date: all.find((el) => el.type === 'date'),
  }
}

function fillRow(row: HTMLElement, cell: ApiRow) {
  const { text, rate, date } = cellsOf(row)
  const set = (el: HTMLInputElement | undefined, value: string, column: string) => {
    if (!el) {
      throw new Error(
        `E-8's sheet row has no «${column}» cell — screens.md's row for E-8 lists it ` +
          'among the eight the operator fills',
      )
    }
    fireEvent.change(el, { target: { value } })
  }
  set(text[0], cell.name_ar, 'الاسم')
  set(text[1], cell.national_id ?? '', 'الرقم الوطني')
  set(text[2], cell.id_or_passport ?? '', 'الهوية / الجواز')
  set(rate ?? text[3], cell.daily_rate ?? '', 'الأجر اليومي')
  set(date, cell.start_date ?? '', 'تاريخ المباشرة')
}

/**
 * Put a sheet in the grid. gate.md §3.6 says «paste/enter 20 rows», and the two verbs
 * are one affordance or two depending on what the wiring lane builds: a paste box that
 * swallows the tab-separated sheet the operator already has in his hand, or «إضافة صف»
 * once per row with the cells typed. This helper takes the paste box when there is one
 * and falls back to the row-by-row path, because the cases below state what has to be
 * true of the sheet that REACHES THE SERVER, not which of the two ways it got there.
 */
function enterSheet(rows: ApiRow[]) {
  const [box] = screen.queryAllByRole('textbox').filter((el) => el.tagName === 'TEXTAREA')
  if (box) {
    const tsv = rows
      .map((row) =>
        [
          row.name_ar,
          row.national_id ?? '',
          row.id_or_passport ?? '',
          '',
          row.daily_rate ?? '',
          row.start_date ?? '',
        ].join('\t'),
      )
      .join('\n')
    fireEvent.change(box, { target: { value: tsv } })
    const [apply] = screen.queryAllByRole('button', { name: /لصق|تحليل|إدراج/ })
    if (apply) fireEvent.click(apply)
    return
  }
  for (const cell of rows) {
    const [add] = screen.queryAllByRole('button', { name: /إضافة صف/ })
    if (!add) {
      throw new Error(
        'E-8 offers no way to put a row in the sheet — neither a paste box nor «إضافة صف»',
      )
    }
    fireEvent.click(add)
    const grid = dataRows()
    fillRow(grid[grid.length - 1], cell)
  }
}

/**
 * Send the sheet for its preview. The one primary action on the view (DS-54) posts the
 * batch; the preview modal that follows is what the operator approves.
 */
/**
 * The toolbar reads its site, department, work package and job title from the server
 * (P1-FIX-27), so the batch cannot name any of them until those four have arrived. Waiting
 * for the site option is waiting for the whole catalogue: they are fetched together and the
 * site is the one the other three hang off.
 */
async function catalogueLoaded() {
  await waitFor(() =>
    expect(
      screen.queryAllByRole('option').some((option) => /الشت داون/.test(option.textContent ?? '')),
      'the site picker never filled — E-8 posts a batch naming no site',
    ).toBe(true),
  )
}

async function previewSheet() {
  await catalogueLoaded()
  const [action] = screen.queryAllByRole('button', { name: /إرسال الكشف|معاينة/ })
  if (!action) throw new Error('E-8 has no primary action to send the sheet with')
  fireEvent.click(action)
  await waitFor(() =>
    expect(
      callsTo('POST', /^\/api\/mobilization\/batches$/).length,
      'E-8 sent nothing to POST /api/mobilization/batches — the sheet is still the ' +
        'local `rows` useState, and «إرسال الكشف للاعتماد» only opens a confirmation ' +
        'over it and sets `locked`',
    ).toBeGreaterThan(0),
  )
}

/** Approve the preview. spec §5: *commit with the preview hash*. */
async function commitPreview() {
  const [confirm] = within(panel()).queryAllByRole('button', { name: /تثبيت|اعتماد|تأكيد/ })
  if (!confirm) {
    throw new Error(
      'the preview offers nothing to commit — spec §5 asks for a preview modal ' +
        'listing the four outcomes whose primary action commits with the hash',
    )
  }
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(callsTo('POST', /\/commit$/).length, 'the commit control sent nothing').toBeGreaterThan(
      0,
    ),
  )
}

/**
 * The number the preview states for one outcome. A count and its label live in the same
 * box whether the panel draws tiles or a summary line, so the helper climbs from the
 * label outwards to the nearest box that also holds a `.num` and reads it — which
 * doubles as the DS-11 check, because a count that is not inside `.num` is not
 * monospace and not LTR-isolated inside the Arabic page.
 *
 * Labels inside a table are skipped: these four words appear twice on a wired E-8, once
 * as the panel's count tiles and once as a per-row badge, and it is the tiles that carry
 * the server's arithmetic. A badge in a row counts one man.
 */
function outcomeCount(label: RegExp): string {
  const box = panel()
  const found = within(box).queryAllByText(label)
  const [labelNode] = found.filter((node) => !node.closest('table')).concat(found)
  if (!labelNode) {
    throw new Error(`the preview states no «${label.source}» count`)
  }
  let node: HTMLElement | null = labelNode
  for (let depth = 0; node && depth < 4; depth += 1) {
    const value = node.querySelector('.num')?.textContent?.trim()
    if (value) return value
    node = node.parentElement
  }
  throw new Error(`«${label.source}» is on screen with no number beside it`)
}

/** The sheet row holding a given national id — located by the value in its own cell. */
function sheetRowFor(nationalId: string): HTMLElement {
  const cell = [...document.querySelectorAll('input')].find((el) => el.value === nationalId)
  const row = cell?.closest('tr')
  if (!row) {
    throw new Error(`no sheet row carries the national id ${nationalId}`)
  }
  return row as HTMLElement
}

// ── the sheet is previewed, never written (CONVENTIONS §4) ──────────────────

describe('the sheet goes out as a preview and creates nobody', () => {
  it('posts it to /api/mobilization/batches with an Idempotency-Key, and commits nothing', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()

    const [request] = callsTo('POST', /^\/api\/mobilization\/batches$/)
    expect(request?.url).toBe('/api/mobilization/batches')

    // CONVENTIONS §4: no bulk change without a preview, and the preview has to be OF
    // the thing that will actually be applied. The first press creates a batch and a
    // preview and nothing else — no person, no contract, and above all no commit that
    // the operator has not looked at.
    expect(
      callsTo('POST', /\/commit$/),
      'the sheet was committed by the same press that previewed it',
    ).toHaveLength(0)

    // A tablet in the field double-taps. Two batches for one sheet is two previews to
    // reconcile and, if both are committed, a crew filed twice.
    expect(
      headerOf(request?.init ?? {}, 'Idempotency-Key'),
      'the preview request carries no Idempotency-Key',
    ).toBeTruthy()
  })

  it('puts the site, the work package and the department on the BATCH, never on a row', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()

    const body = bodyOf(callsTo('POST', /^\/api\/mobilization\/batches$/)[0])
    // `createMobilizationBatchSchema` carries them at batch level on purpose: a
    // mobilization sheet is one crew arriving at one place, and putting the site per
    // row invites 456 chances to mistype it.
    expect(typeof body.site_id, 'the batch names no site').toBe('string')
    expect(String(body.site_id).length).toBeGreaterThan(0)
    expect(body, 'the batch names no work package').toHaveProperty('work_package_id')
    expect(body, 'the batch names no department').toHaveProperty('department_id')

    const rows = (body.rows ?? []) as Array<Record<string, unknown>>
    for (const row of rows) {
      expect(row, 'a row carries its own site — the batch is where that lives').not.toHaveProperty(
        'site_id',
      )
      expect(row).not.toHaveProperty('work_package_id')
    }
  })

  it('sends the optional device work code on the mobilization row', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    const code = dataRows()[0]?.querySelector('[data-testid="e8-device-work-code"]')
    if (!(code instanceof HTMLInputElement)) throw new Error('E-8 row has no device work code input')
    fireEvent.change(code, { target: { value: 'CEMO05-07' } })
    await previewSheet()

    const rows = (bodyOf(callsTo('POST', /^\/api\/mobilization\/batches$/)[0]).rows ??
      []) as Array<Record<string, unknown>>
    expect(rows[0]?.device_work_code).toBe('CEMO05-07')
  })

  it('names how the crew\'s attendance is counted, because the batch default has none', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()

    const body = bodyOf(callsTo('POST', /^\/api\/mobilization\/batches$/)[0])
    // `attendance_type` is required with NO default in `createMobilizationBatchSchema`,
    // and the comment above it says why: how a man's attendance is counted decides how
    // he is paid, and a silent default is how a crew of شفتات becomes a crew of يوميات.
    // The prototype's toolbar has site, department, work package, date and supervisor
    // and no attendance type at all — adding that control is part of this wiring.
    expect(
      ['شهري', 'شفتات', 'يوميات', 'مقطوع'],
      'the batch carries no attendance type, or one the enum does not contain',
    ).toContain(body.attendance_type)
  })

  it('numbers every row with the operator\'s own row number, 1-based and unique', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()

    const rows = (bodyOf(callsTo('POST', /^\/api\/mobilization\/batches$/)[0]).rows ??
      []) as Array<Record<string, unknown>>
    expect(rows, 'the sheet reached the server with a different number of rows').toHaveLength(
      SHORT.length,
    )

    // `mobilization_row`'s primary key is `(batch_id, row_no)` — the OPERATOR's own row
    // number — so a commit cannot renumber the sheet it was given, and the commit diff
    // has something to key on. A client that sends 0-based indices puts row 4's outcome
    // against row 3 in the diff the operator reads afterwards.
    const numbers = rows.map((row) => row.row_no)
    expect(numbers).toEqual(SHORT.map((row) => row.row_no))
    expect(new Set(numbers).size, 'two rows went out under the same number').toBe(numbers.length)
  })

  it('sends the daily rate as the decimal string it was typed as, never as a JS number', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()

    const rows = (bodyOf(callsTo('POST', /^\/api\/mobilization\/batches$/)[0]).rows ??
      []) as Array<Record<string, unknown>>
    for (const row of rows) {
      // `mobilizationRowSchema.daily_rate` is `positiveMoneyString` — `/^\d+(\.\d{1,4})?$/`
      // — and the column is `NUMERIC(18,4)`. Today the page holds `wage: number` and
      // computes it as `+(costRate * 8).toFixed(3)`, so "40.0000" leaves as 40 and the
      // contract commit writes a rate that is not the one on the sheet (INV-5, and A9
      // is what happens when a number reaches a contract without a decision behind it).
      expect(typeof row.daily_rate, 'the daily rate crossed the wire as a JS number').toBe('string')
      expect(String(row.daily_rate)).toMatch(/^\d+(\.\d{1,4})?$/)
      expect(row.daily_rate).toBe(DAILY_RATE)
    }
  })

  it('starts from an empty sheet — the prototype\'s fourteen men are deleted, not hidden', async () => {
    serveMobilization(PREVIEW_4)
    mount()

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback
    // rather than commenting it out, and E-8 is the sharpest case for it: `INITIAL_ROWS
    // = makeRows(14)` is fourteen invented men with invented national ids sitting in a
    // sheet whose primary action creates people. A screen that previews them creates a
    // crew nobody hired.
    await waitFor(() =>
      expect(
        dataRows(),
        'the sheet opens pre-loaded with the prototype crew — `makeRows(14)` is still there',
      ).toHaveLength(0),
    )
    expect(
      screen.queryAllByDisplayValue(/^99\d{8}$/),
      'invented national ids are on screen before the operator has typed anything',
    ).toHaveLength(0)
  })
})

// ── the preview counts the four outcomes (gate.md §3.6, §2's preview row) ───

describe('the preview counts the four outcomes', () => {
  it('states gate.md §3.6\'s own answer — 19 new and 1 candidate — in Arabic', async () => {
    serveMobilization(PREVIEW_20)
    mount()
    enterSheet(SHEET)
    await previewSheet()

    await waitFor(() => expect(outcomeCount(/جديد|جدد/)).toBe('19'))
    expect(outcomeCount(/تكرار|مرشّح|مرشح/)).toBe('1')

    // Zero and not-computed are different answers. An outcome tile that disappears when
    // its count is zero tells the operator that outcome was not considered; here it was
    // considered and came back empty, and the sheet is only trustworthy if all four
    // were looked for.
    expect(outcomeCount(/مطابق|موجود/), 'the matched-existing count vanished at zero').toBe('0')
    expect(outcomeCount(/غير صالح|مرفوض/), 'the invalid count vanished at zero').toBe('0')

    // The four outcomes are a server enum. «duplicate_candidate» is not a word any
    // Arabic-speaking mobilization supervisor should be shown.
    for (const outcome of ['new_person', 'matched_existing', 'duplicate_candidate', 'invalid']) {
      expect(
        within(panel()).queryAllByText(new RegExp(outcome)),
        `«${outcome}» is being shown to the operator instead of its Arabic label`,
      ).toHaveLength(0)
    }
  })

  it('states the batch\'s total_row_count, not the number of rows it drew', async () => {
    serveMobilization(PREVIEW_MIXED)
    mount()
    enterSheet(SHEET)
    await previewSheet()

    // INV-9. Six of the twenty rows need a human — three invalid, two candidates, one
    // matched — and those are the rows the panel draws. The batch is twenty. A panel
    // that states the count of what it rendered says 6, and 6 is the number of problems,
    // not the number of men about to be filed. That gap is exactly how 42,368 JOD went
    // missing behind a SUBTOTAL over a filtered range (case L2), and at 456 rows it is
    // how four ghosts survive an import.
    const text = () => (panel().textContent ?? '').replace(/\s+/g, ' ')
    await waitFor(() =>
      expect(
        text(),
        'the preview states a count that is not the server\'s total_row_count',
      ).toMatch(/(محسوب عن|الإجمالي عن)\s*20\b/),
    )
    expect(
      text(),
      'the preview is counting the rows it drew rather than the rows in the batch',
    ).not.toMatch(/(محسوب عن|الإجمالي عن)\s*6\b/)
  })

  it('puts every row in exactly one outcome — the four counts add up to the batch', async () => {
    serveMobilization(PREVIEW_MIXED)
    mount()
    enterSheet(SHEET)
    await previewSheet()

    // `mobilizationPreviewSchema` refuses a preview whose four counts do not account
    // for every row, and the screen is the last place that promise can be broken: a
    // panel that renders three of the four tiles is a panel whose numbers do not add
    // up to the sheet, and nobody adds them up on a tablet. 14 + 1 + 2 + 3 = 20.
    await waitFor(() => expect(outcomeCount(/جديد|جدد/)).toBe('14'))
    const shown = [
      outcomeCount(/جديد|جدد/),
      outcomeCount(/مطابق|موجود/),
      outcomeCount(/تكرار|مرشّح|مرشح/),
      outcomeCount(/غير صالح|مرفوض/),
    ].map((value) => Number(value.replace(/,/g, '')))

    expect(shown).toEqual([14, 1, 2, 3])
    expect(
      shown.reduce((sum, value) => sum + value, 0),
      'the four counts on screen do not account for every row in the batch',
    ).toBe(PREVIEW_MIXED.total_row_count)
  })

  it('shows an invalid row\'s reasons — all of them, so the sheet is fixed in one trip', async () => {
    serveMobilization(PREVIEW_MIXED)
    mount()
    enterSheet(SHEET)
    await previewSheet()

    // Row 3 carries TWO reasons: no id document and an unknown job title. A panel that
    // renders `invalid_reasons[0]` sends the operator back to the sheet, the sheet back
    // to the server, and the second reason arrives on the next trip — four trips for a
    // row with four problems, on a tablet, on a site, at 06:00.
    const text = () => (panel().textContent ?? '').replace(/\s+/g, ' ')
    await waitFor(() =>
      expect(text(), 'the missing id document is not named').toMatch(/رقم وطني|الرقم الوطني|هوية|جواز/),
    )
    expect(text(), 'the unknown job title is not named').toMatch(/مهنة|المهنة|درجة/)
    expect(text(), 'the too-old start date is not named').toMatch(/تاريخ|قديم|٦٠|60/)

    // The reasons are a server enum too. `start_date_too_old` on a tablet is not a
    // sentence anybody acts on.
    for (const reason of [
      'no_id_document',
      'unknown_job_title',
      'start_date_too_old',
      'duplicate_row_in_batch',
      'no_pay_rate',
    ]) {
      expect(
        within(panel()).queryAllByText(new RegExp(reason)),
        `«${reason}» is being shown raw instead of in Arabic`,
      ).toHaveLength(0)
    }
  })

  it('shows the row with no daily rate as refused HERE, in the preview (PD-54)', async () => {
    serveMobilization(PREVIEW_MIXED)
    mount()
    enterSheet(SHEET)
    await previewSheet()

    // PD-54's whole point. `employment_contract.pay_rate` is NOT NULL and the sheet's
    // `daily_rate` is nullable, so the refusal existed either way — it was just
    // happening at COMMIT, which means the operator approved twenty outcomes and got a
    // different answer. The preview is where a row that cannot become a contract has to
    // say so, and the screen is where the operator has to be able to read it.
    await waitFor(() =>
      expect(
        (panel().textContent ?? '').replace(/\s+/g, ' '),
        'the row that cannot become a contract does not say the daily rate is what it lacks',
      ).toMatch(/الأجر اليومي|أجر يومي|الأجر/),
    )
  })

  it('says which id key decided a duplicate, and never that the names looked alike', async () => {
    serveMobilization(PREVIEW_MIXED)
    mount()
    enterSheet(SHEET)
    await previewSheet()

    // INV-8 and PD-41. `MOBILIZATION_MATCH_KEYS` has two members and no `name`: row 7
    // collided on a national id, row 9 on a passport, and the operator who is told the
    // wrong one goes and looks at the wrong column of his sheet. The differing spelling
    // is what a human then SEES on the comparison — it is not what decided anything, and
    // a screen that says «الاسم متشابه» has invented a verdict the server refused to
    // reach. A6 is four men found months later because somebody read names off a screen.
    const text = () => (panel().textContent ?? '').replace(/\s+/g, ' ')
    await waitFor(() => expect(text(), 'no duplicate names its match key').toMatch(/الرقم الوطني/))
    expect(text(), 'the passport collision is reported as a national-id one').toMatch(/جواز/)
    expect(
      within(panel()).queryAllByText(/تشابه.*الاسم|الاسم.*متشابه|تطابق الاسم/),
      'the panel claims a name decided a row — INV-8 forbids a free-text string producing a verdict',
    ).toHaveLength(0)

    // And the live person the id belongs to is named, so the operator can go and settle
    // it. The id stays in the response for the action, not as the human-facing label.
    expect(text(), 'the candidate is not identified at all').toContain(LIVE_PERSON_NAME)
    expect(screen.queryByText(LIVE_PERSON)).toBeNull()
  })

  it('renders a national id as an identifier and a rate as the string it was typed as', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)

    // DS-11 / DS-51: a national id is a number and renders monospace and LTR — but it
    // is an IDENTIFIER, not an amount, and thousands-grouping it turns 9812345678 into
    // 9,812,345,678, which is not a number anybody can match against a sheet or a
    // civil-status record. `<Code>` is the primitive for this; `<Num>` is not.
    const typed = [...document.querySelectorAll('input')].find(
      (el) => el.value === DUPLICATE_NATIONAL_ID,
    )
    expect(typed, 'the national id the operator typed is not in the sheet').toBeTruthy()

    // And the rate stays the string he typed. Today `onChange` runs `Number(e.target.value)
    // || 0`, so "40.0000" becomes 40 and the cell redraws as "40" — the operator's own
    // four-decimal rate silently rescaled before it has even left the tablet (INV-5).
    const rateCell = cellsOf(sheetRowFor(DUPLICATE_NATIONAL_ID)).rate
    expect(
      rateCell?.value,
      'the rate the operator typed was parsed and re-rendered at another scale',
    ).toBe(DAILY_RATE)

    await previewSheet()
    const shown = () => (panel().textContent ?? '').replace(/\s+/g, ' ')
    await waitFor(() =>
      expect(shown(), 'the duplicate row does not show the id it collided on').toContain(
        DUPLICATE_NATIONAL_ID,
      ),
    )
    expect(
      shown(),
      'a national id is being rendered as an amount — grouped as though it were money',
    ).not.toContain('9,812,345,678')

    // DS-11 / DS-51 the rest of the way: whatever carries it is monospace and
    // LTR-isolated, so the digits do not reorder inside the Arabic sentence around them.
    expect(
      [...panel().querySelectorAll('.num')].some((el) =>
        (el.textContent ?? '').includes(DUPLICATE_NATIONAL_ID),
      ),
      'the national id is on screen outside `.num` — it will render RTL among the Arabic',
    ).toBe(true)
  })
})

// ── commit carries the hash of the preview the operator saw ─────────────────

describe('commit carries the hash of the preview the operator saw', () => {
  it('offers nothing to commit until a preview has come back', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)

    // CONVENTIONS §4. A commit control that is live before a preview exists is a bulk
    // change with no preview, whatever the server does about it afterwards — and the
    // server's refusal arrives after the operator has already decided.
    expect(
      callsTo('POST', /\/commit$/),
      'a commit went out before any preview was requested',
    ).toHaveLength(0)

    await previewSheet()
    await waitFor(() =>
      expect(
        within(panel()).queryAllByRole('button', { name: /تثبيت|اعتماد|تأكيد/ }).length,
        'the preview came back and there is nothing on it to approve',
      ).toBeGreaterThan(0),
    )
  })

  it('posts the batch id and the hash the server issued — and nothing else', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()
    await commitPreview()

    const [commit] = callsTo('POST', /\/commit$/)
    expect(commit?.url).toBe(`/api/mobilization/batches/${BATCH}/commit`)

    const body = bodyOf(commit)
    // `commitMobilizationBatchSchema` is a `strictObject` of exactly one key, and the
    // controller says why: *"the body carries the hash and nothing else, because
    // anything else in it would be a change nobody previewed."* A client that helpfully
    // re-sends the rows, or a reason, or the site, gets a 422 — and deserves one.
    expect(Object.keys(body).sort(), 'the commit body carries more than the hash').toEqual([
      'preview_hash',
    ])
    // The hash the SERVER issued, not one the client computed over what it holds. It is
    // the operator's receipt for the twenty outcomes he was shown.
    expect(body.preview_hash, 'the commit sent a hash the preview did not issue').toBe(
      PREVIEW_HASH,
    )
  })

  it('carries an Idempotency-Key, so a dropped connection does not double a crew', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()
    await commitPreview()

    const [commit] = callsTo('POST', /\/commit$/)
    // CONVENTIONS §4. The service takes `FOR UPDATE` on the batch for the same reason —
    // *"two operators pressing «تثبيت» on one batch is the retry-after-a-dropped-
    // connection case"* — and the client's half of that guarantee is the key.
    expect(
      headerOf(commit?.init ?? {}, 'Idempotency-Key'),
      'the commit request carries no Idempotency-Key',
    ).toBeTruthy()
  })
})

// ── refusals (spec §4: 409 PreviewStale) ────────────────────────────────────

describe('a stale preview is refused, and the refusal is legible', () => {
  it('tells the operator to look again, and leaves the sheet exactly where it was', async () => {
    serveMobilization(PREVIEW_4, { status: 409, body: PREVIEW_STALE })
    mount()
    enterSheet(SHORT)
    await previewSheet()
    await commitPreview()

    // The one case the UI cannot pre-empt: somebody created, archived or merged one of
    // these people while the tablet was open, so a row that was `new_person` is now
    // `matched_existing` and committing the old preview would file him twice. The
    // server writes nothing and says so in Arabic; the screen's whole job is to put
    // that sentence in front of the man holding the tablet.
    await waitFor(() =>
      expect(
        screen.getAllByText(PREVIEW_STALE.message_ar).length,
        'the 409 came back and the operator was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The refusal replaces nothing. Losing the sheet to an error page means retyping
    // twenty rows on a tablet, which is how a sheet becomes nineteen rows.
    expect(
      sheetRowFor(DUPLICATE_NATIONAL_ID),
      'the sheet was cleared by a refusal that wrote nothing',
    ).toBeTruthy()

    // And nothing may look applied. A commit that failed and a commit that succeeded
    // must not produce the same screen (DS-59 the other way round: the sheet is not
    // locked, because nothing was committed).
    const { text } = cellsOf(sheetRowFor(DUPLICATE_NATIONAL_ID))
    expect(
      text[0]?.disabled,
      'the sheet locked itself on a commit the server refused',
    ).toBeFalsy()
  })

  it('refuses a second commit of an applied batch the same way, and re-reads the batch it names', async () => {
    serveMobilization(PREVIEW_4, { status: 409, body: ALREADY_COMMITTED })
    mount()
    enterSheet(SHORT)
    await previewSheet()
    await commitPreview()

    // `previewed` is the only state a commit may start from — a retry after a dropped
    // connection must not double a crew — and the batch says so in its own words.
    await waitFor(() =>
      expect(screen.getAllByText(ALREADY_COMMITTED.message_ar).length).toBeGreaterThan(0),
    )

    // `details.batch_id` is not decoration. `mobilization.service.ts` says it is *"what
    // E-8 re-opens the batch on"*: after a stale refusal the screen re-reads the stored
    // preview so the operator sees the state the batch is actually in, rather than the
    // state his screen still believes.
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/mobilization/batches/${BATCH}$`)).length,
        'the refusal named a batch and nothing went and looked at it',
      ).toBeGreaterThan(0),
    )
  })
})

// ── after the commit (spec §5: per-row outcome badges) ──────────────────────

describe('after the commit', () => {
  it('puts the server\'s outcome on every row, one badge each', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()
    await commitPreview()

    // spec §5's last clause for E-8: *per-row outcome badges after commit*. The commit
    // response is keyed on `row_no`, and the join has to be on that number rather than
    // on position — the sheet is the operator's, the numbering is his, and a screen
    // that re-indexes puts row 4's badge on row 3.
    const created = await waitFor(() => sheetRowFor(SHORT[0].national_id ?? ''))
    expect(
      within(created).getAllByText(/تم|أُنشئ|جديد/).length,
      'a row the server created carries no outcome',
    ).toBeGreaterThan(0)

    // A6's four, at the scale a test can type. `committed: false` — the man is NOT
    // created, and the row stays on the batch with its `candidate_person_id` for a
    // human to settle, keyed on the id and never on the spelling (PD-42). A row that
    // shows the same badge as its nineteen neighbours has told the operator that the
    // one thing needing his attention does not.
    const candidate = sheetRowFor(DUPLICATE_NATIONAL_ID)
    expect(
      within(candidate).getAllByText(/تكرار|مرشّح|مرشح/).length,
      'the uncommitted duplicate is not marked as one on the sheet',
    ).toBeGreaterThan(0)
    expect(
      within(candidate).queryAllByText(/أُنشئ|تم الإنشاء/),
      'a row the server refused to commit is shown as created',
    ).toHaveLength(0)
  })

  it('locks the sheet once the server has applied it (DS-59)', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)
    await previewSheet()
    await commitPreview()

    // There is no `PUT /mobilization/batches/{id}` and no way to edit a row after the
    // preview: *"a batch whose rows changed is a batch whose preview is a lie, and the
    // fix for a bad sheet is a new batch"*. DS-59 is how a screen says that — disabled
    // fields and a «مقفل» badge, never an error message on an attempted edit. Today
    // `locked` is a local flag set by `confirmSubmit()` with no server round trip, so
    // the sheet locks whether or not anything was applied.
    await waitFor(() =>
      expect(
        cellsOf(sheetRowFor(SHORT[0].national_id ?? '')).text[0]?.disabled,
        'the sheet is still editable after the server applied it',
      ).toBe(true),
    )
    expect(
      screen.getAllByText(/مقفل|مثبّت|مثبت/).length,
      'a committed sheet shows no lock state at all',
    ).toBeGreaterThan(0)
  })
})

// ── DS-54: this is a tablet, in a field, in gloves ──────────────────────────

describe('the whole commit path is usable on a tablet (DS-54)', () => {
  it('gives the preview\'s own controls the same ≥44px targets the sheet has', async () => {
    serveMobilization(PREVIEW_4)
    mount()
    enterSheet(SHORT)

    // `screens.md` marks E-8 Touch, and `app/AGENTS.md` turns that into ≥44px targets
    // and a `text-sm` base. jsdom has no layout, so the 44px is asserted through the
    // class the design system's `touch` prop puts there — `min-h-[44px]` on `Button`,
    // `w-11 h-11` on `IconButton` — which is what a reviewer greps for anyway. The
    // proxy is stated rather than hidden: it is the size of the target that matters,
    // and this is the only handle a jsdom test has on it.
    const [action] = screen.queryAllByRole('button', { name: /إرسال الكشف|معاينة/ })
    expect(action?.className, 'the primary action is not a touch target').toMatch(
      /min-h-\[44px\]|h-11/,
    )

    await previewSheet()

    // The commit button is the one press in this whole flow that files a crew, and it
    // is pressed on a tablet on a site. It is the last control that should be a 28px
    // desktop button because it happened to be added to a modal.
    const [confirm] = await waitFor(() => {
      const found = within(panel()).queryAllByRole('button', { name: /تثبيت|اعتماد|تأكيد/ })
      if (found.length === 0) throw new Error('the preview has no commit control to size')
      return found
    })
    expect(confirm?.className, 'the commit control is not a touch target').toMatch(
      /min-h-\[44px\]|h-11/,
    )
  })
})
