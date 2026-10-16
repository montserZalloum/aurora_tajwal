import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmploymentContractRow, GradeRow } from '@tajwal/contracts'
import E03ContractLinking from '../../src/pages/employee/E03ContractLinking'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { fmtDate } from '../../src/lib/format'

/**
 * E-3 «ربط وإدارة العقود المتعددة» against the real API (spec §5).
 *
 * This screen is the reference implementation for `FR-EMP-2` — many concurrent
 * contracts per person is the NORMAL case, not an exception — and the file automates
 * gate.md §3 check 3 in full:
 *
 *   *"E-3 for زيد: add a third contract at the same site/department/title overlapping
 *   the live one → inline 409 on the dates; change the department → saved with the
 *   amber overlap warning; amend the rate with an effective date → two dated rows,
 *   `[from, to)`."*
 *
 * Those are THREE separate refusals-or-permissions and the cases below keep them
 * apart, because conflating any two of them is how the screen ends up wrong:
 *
 *   the 409 is a REFUSAL and renders inline on the date fields (a form-wide banner
 *   makes the reviewer guess which of eleven inputs the server meant);
 *
 *   `warnings[]` is an ADVISORY and must not block the save (a screen that refuses a
 *   cross-department overlap has re-implemented, in the browser, the rule the
 *   database deliberately does not have — عتويل holds two contracts at one site with
 *   different titles, A2, and زيد a شهري and a يوميات at two departments, A3);
 *
 *   the amendment is a CLOSE PLUS A SUCCESSOR and produces two dated rows sharing
 *   zero days. A8's one undated memo was never split, so a man was paid the wrong
 *   rate for a month; DD-9 pays the memo day at the OLD rate, which is why the form
 *   derives `effective_from` as memo + 1 day and says so on screen.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `EMPLOYEES` / `FEATURED` / `SITES` / `JOB_TITLES` constants
 * through `src/data`, keeps its contracts in a `useState`, and refuses overlaps with
 * its own `rangesOverlap()` before anything reaches the server — so every assertion
 * below fails. That is the point.
 *
 * Written red in P1-T12's test half; made green by P1-T12 (`app/src/api/identity.ts`
 * + `E03ContractLinking.tsx`).
 *
 * Two deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is
 *   not installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the
 *   five p0 page specs already share a working fetch-stub pattern. One convention
 *   beats two.
 *
 *   Every mocked payload is the shape the server really sends, copied from the landed
 *   code rather than invented: the list envelope from `PersonContractController.
 *   forPerson`, the row from `EmploymentContractRow` (imported, so a field this file
 *   makes up is a type error), `{contract, warnings}` and `{closed, successor,
 *   warnings}` from `api/src/kernel/identity/index.ts`, and the 409 / 422 envelopes
 *   verbatim from `contract.service.ts`. A spec that passes against a shape the server
 *   never sends has proved nothing, and it sends the wiring lane off to write a client
 *   for an API that does not exist.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E3 = screenDef('E-3')

// ── the fixture: زيد المشاقبة (case A3) ─────────────────────────────────────
//
// spec §6 seeds him with a شهري contract in التعبئة and a يوميات contract in
// الشافطة, both live on the same day, in two files at once. Mixed attendance types
// on one man is the normal case; a schema that forced one contract per person is
// what made the customer's two source sheets impossible to reconcile.
//
// Ids are readable rather than realistic ULIDs on purpose: a failure message that
// says «no row for 01CONTRACT…ZAIDSUCT» is one a human can act on.

const ZAID = '01PERSON000000000000ZAID1'
const CEM = 'ST-CEM'
const CEM_CLIENT = 'CL-CEM'
const WORK_PACKAGE = 'WP-CEM-2026'
const OTHER_SITE = 'ST-OTHER'
const OTHER_CLIENT = 'CL-OTHER'
const OTHER_WORK_PACKAGE = 'WP-OTHER-2026'
const PACKING = 'DP-CEM-PACK'
const SUCTION = 'DP-CEM-SUCT'
const JT_LABOURER = 'JT-01'
const JT_OPERATOR = 'JT-06'
const GRADE_LABOURER = 'GRADE-LABOURER-A'
const GRADE_OPERATOR = 'GRADE-OPERATOR-B'
const PERSON_NAME_AR = 'زيد المشاقبة'
const SITE_NAME_AR = 'موقع الإسمنت'
const PACKING_NAME_AR = 'التعبئة'
const SUCTION_NAME_AR = 'الشافطة'
const LABOURER_NAME_AR = 'عامل إنتاج'
const OPERATOR_NAME_AR = 'مشغّل معدّات'

const C_MONTHLY = '01CONTRACT00000ZAIDPACK1'
const C_DAILY = '01CONTRACT00000ZAIDSUCT1'
const C_PROBATION = '01CONTRACT00000ZAIDPROB1'
const C_THIRD = '01CONTRACT0000ZAIDTHIRD1'
const C_SUCCESSOR = '01CONTRACT00000ZAIDSUCC1'

const RC_SETTLEMENT = '01REASONCODE0000000RC0701'
const RC_CLOSURE = '01REASONCODE0000000RC0901'

/**
 * Rates are decimal STRINGS on the wire and stay strings to the pixel (INV-5,
 * CONVENTIONS §6). `600.0000` is a monthly rate, `25.0000` a daily one; the
 * amendment moves the daily one to `28.0000`. Nothing in this file calls `Number()`
 * on any of them, and neither may the screen: a round trip through the app's
 * three-decimal `fmtMoney` renders "25.000", which looks right and is not what the
 * contract says.
 */
const MONTHLY_RATE = '600.0000'
const MONTHLY_BILLING = '780.0000'
const DAILY_RATE = '25.0000'
const DAILY_BILLING = '34.5000'
const AMENDED_DAILY_RATE = '28.0000'
const PROBATION_RATE = '18.0000'

/** A8, verbatim: the memo is dated 29-4 and the new rate starts the day after. */
const MEMO_DATE = '2026-04-29'
const NEW_RATE_FROM = '2026-04-30'

/** PD-26. A masked field is this literal, never `null` (`api/src/kernel/iam/index.ts`). */
const MASKED = '•••'

const gradeLabourer: GradeRow = {
  id: GRADE_LABOURER, job_title_id: JT_LABOURER, code: 'A', name_ar: 'درجة أ', sort_order: 1,
  archived_at: null, headcount: 1,
}
const gradeOperator: GradeRow = {
  id: GRADE_OPERATOR, job_title_id: JT_OPERATOR, code: 'B', name_ar: 'درجة ب', sort_order: 1,
  archived_at: null, headcount: 0,
}

/**
 * `GET /persons/{id}/contracts?as_of=` rows, imported rather than restated so a field
 * this file invents fails `tsc` instead of misleading the wiring lane.
 */
type ApiContractRow = EmploymentContractRow

function contractRow(over: Partial<ApiContractRow> & { id: string }): ApiContractRow {
  return {
    legal_entity_id: 'TAJWAL',
    person_id: ZAID,
    site_id: CEM,
    site_name_ar: SITE_NAME_AR,
    department_id: PACKING,
    department_name_ar: PACKING_NAME_AR,
  work_package_id: null,
    job_title_id: JT_LABOURER,
    person_name_ar: PERSON_NAME_AR,
    job_title_ar: LABOURER_NAME_AR,
    grade_id: null,
    contract_type_id: null,
    attendance_type: 'شهري',
    effective_from: '2026-01-01',
    effective_to: null,
    pay_rate_kind: 'monthly',
    pay_rate: MONTHLY_RATE,
    billing_title_id: null,
    billing_rate: MONTHLY_BILLING,
    overtime_eligible: false,
    is_primary: false,
    pay_model_override_id: null,
    device_work_code: null,
    supersedes_contract_id: null,
    status: 'active',
    closed_reason_code_id: null,
    tags: [],
    created_at: '2026-01-01T05:00:00.000Z',
    ...over,
  }
}

/** التعبئة, شهري, 600.0000/month. The primary — SS and advances come off this one. */
const packing = contractRow({
  id: C_MONTHLY,
  department_id: PACKING,
  job_title_id: JT_LABOURER,
  grade_id: GRADE_LABOURER,
  attendance_type: 'شهري',
  pay_rate_kind: 'monthly',
  pay_rate: MONTHLY_RATE,
  billing_rate: MONTHLY_BILLING,
  overtime_eligible: false,
  is_primary: true,
  device_work_code: 'WC-PACK-01',
  work_package_id: WORK_PACKAGE,
  work_package_name_ar: 'حزمة الصيانة',
  work_package_client_name_ar: 'عميل الإسمنت',
  work_package_commercial_contract_name: 'عقد الإسمنت',
})

/** الشافطة, يوميات, 25.0000/day. The same man, the same day, a different post. */
const suction = contractRow({
  id: C_DAILY,
  department_id: SUCTION,
  department_name_ar: SUCTION_NAME_AR,
  job_title_id: JT_OPERATOR,
  job_title_ar: OPERATOR_NAME_AR,
  attendance_type: 'يوميات',
  pay_rate_kind: 'daily',
  pay_rate: DAILY_RATE,
  billing_rate: DAILY_BILLING,
  overtime_eligible: true,
  tags: ['مؤهل للإضافي'],
  device_work_code: 'WC-SUCT-07',
})
const suctionWithPackage = contractRow({
  ...suction,
  work_package_id: WORK_PACKAGE,
  work_package_name_ar: 'حزمة الصيانة',
  work_package_client_name_ar: 'عميل الإسمنت',
  work_package_commercial_contract_name: 'عقد الإسمنت',
})

/**
 * What he was on last December — closed the day the two live contracts opened, so
 * `[from, to)` gives the year-start day to the new rows and not to this one. It
 * exists so the as-of control has a different answer to show.
 */
const probation = contractRow({
  id: C_PROBATION,
  department_id: PACKING,
  attendance_type: 'يوميات',
  pay_rate_kind: 'daily',
  pay_rate: PROBATION_RATE,
  billing_rate: '24.0000',
  effective_from: '2025-06-01',
  effective_to: '2026-01-01',
  status: 'ended',
  is_primary: false,
})

/** The third contract of gate §3.3 — same site, DIFFERENT department, overlapping. */
const third = contractRow({
  id: C_THIRD,
  department_id: 'DP-CEM-LAB',
  department_name_ar: 'المختبر',
  job_title_id: JT_OPERATOR,
  job_title_ar: OPERATOR_NAME_AR,
  attendance_type: 'شفتات',
  pay_rate_kind: 'monthly',
  pay_rate: '2.2500',
  billing_rate: '3.1000',
  effective_from: '2026-05-01',
  overtime_eligible: true,
})

/** The amendment's two rows, from ONE transaction (`ContractAmendResult`). */
const closedDaily = contractRow({
  ...suction,
  effective_to: NEW_RATE_FROM,
  status: 'ended',
})
const successorDaily = contractRow({
  ...suction,
  id: C_SUCCESSOR,
  effective_from: NEW_RATE_FROM,
  pay_rate: AMENDED_DAILY_RATE,
  supersedes_contract_id: C_DAILY,
})

/**
 * `overlaps[]` — the SAME overlap `warnings[]` reports, read off the stored rows by
 * `withOverlaps()` on every `GET /persons/{id}/contracts` (`contract.service.ts`).
 *
 * It is a separate fixture from `SAME_SITE_WARNING` below on purpose, because the two
 * have separate LIFETIMES and that is the whole subject of the last block in this file:
 * the warning answers one save and is gone on the next reload, this is on the row every
 * time it is read. A screen that derived the badge from the save's response would pass
 * every case built on a POST and fail the one that only ever does a GET.
 */
const suctionOverlapsPacking: NonNullable<ApiContractRow['overlaps']> = [{
  contract_id: C_MONTHLY,
  code: 'overlap_same_site',
  site_id: CEM,
  site_name_ar: SITE_NAME_AR,
  department_name_ar: PACKING_NAME_AR,
  job_title_ar: LABOURER_NAME_AR,
  effective_from: '2026-01-01',
  effective_to: null,
}]

/** زيد's other half of A3: the same man, the same days, ANOTHER site. */
const packingOverlapsSuction: NonNullable<ApiContractRow['overlaps']> = [{
  contract_id: C_DAILY,
  code: 'overlap_other_site',
  site_id: 'ST-PHOS',
  site_name_ar: 'موقع الفوسفات',
  department_name_ar: SUCTION_NAME_AR,
  job_title_ar: OPERATOR_NAME_AR,
  effective_from: '2026-01-01',
  effective_to: '2026-06-30',
}]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[], totalRowCount = rows.length) => ({
  rows,
  total_row_count: totalRowCount,
  totals: {},
})

/**
 * `ContractWarning` / `ContractWriteResult` / `ContractAmendResult`
 * (`api/src/kernel/identity/index.ts`). Declared here rather than imported because
 * they live in `api/`, which `app/` may not reach; the shape is copied field for
 * field and the Arabic is `warningsFor()`'s own.
 */
type ApiContractWarning = {
  code: 'overlap_same_site' | 'overlap_other_site'
  contract_id: string
  site_id: string
  message_ar: string
}

const SAME_SITE_WARNING: ApiContractWarning = {
  code: 'overlap_same_site',
  contract_id: C_MONTHLY,
  site_id: CEM,
  message_ar: 'يوجد عقد آخر ساري لنفس الشخص على نفس الموقع في نفس الفترة',
}

/**
 * `samePostOverlap()`, envelope and Arabic verbatim. The code is `DatedRowStarted`
 * because that is the member of the closed union this refusal maps onto, and
 * `details.overlapping_contract_id` is the answer to «مع أي عقد؟» — the reviewer's
 * question is never "does an overlap exist".
 */
const SAME_POST_OVERLAP = {
  code: 'DatedRowStarted',
  message_ar: 'يوجد عقد آخر لنفس الشخص على نفس الموقع والقسم والمسمى في نفس الفترة',
  message_en:
    'a contract for the same person, site, department and job title already covers ' +
    'part of this period',
  details: { overlapping_contract_id: C_MONTHLY },
  trace_id: '01TRACE000000000000000E31',
}

/** `amend()`'s refusal of A8's undated memo — `validationFailed`, field path and all. */
const UNDATED_AMENDMENT = {
  code: 'ValidationFailed',
  message_ar: 'فشل التحقق من صحة الطلب',
  message_en: 'amend requires effective_from: the first day at the new value',
  details: {
    fields: [
      {
        path: 'effective_from',
        code: 'required',
        message_ar: 'تاريخ سريان التعديل مطلوب',
        message_en: 'an amendment must carry the first day at the new value',
      },
    ],
  },
  trace_id: '01TRACE000000000000000E32',
}

const PROPOSED_PERIOD_AMENDMENT = {
  code: 'PeriodProposed',
  message_ar: 'الشهر 2026-08 مقترح للإقفال — اسحب اقتراح الإقفال أولاً',
  message_en: 'the 2026-08 period is proposed for close — withdraw the proposal first',
  details: { year_month: '2026-08', department_id: PACKING },
  trace_id: '01TRACE000000000000000E33',
}

/** `GET /api/reason-codes` (`kernel/audit/reason-code.controller.ts`). */
const REASON_CODES = [
  {
    id: RC_SETTLEMENT,
    domain: 'settlement',
    code: 'RC-07',
    name_ar: 'تسوية فرق شهر سابق',
    name_en: null,
    requires_note: true,
    requires_approval: false,
    created_at: '2026-01-01T00:00:00.000Z',
    retired_at: null,
  },
  {
    id: RC_CLOSURE,
    domain: 'closure',
    code: 'RC-09',
    name_ar: 'إعادة فتح كشف مقفل',
    name_en: null,
    requires_note: true,
    requires_approval: false,
    created_at: '2026-01-01T00:00:00.000Z',
    retired_at: null,
  },
]

const REASON_CODE_IDS = REASON_CODES.map((row) => row.id)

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
  // The screen opens on the business clock's month (MonthPicker); pin it to 2026, the fixtures' year so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-15T09:00:00Z'))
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
      // A response FACTORY, not a shared response: a body stream can be consumed
      // once, and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query must
      // not make the second one look broken.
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
          message_en: `e03.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ── routes ──────────────────────────────────────────────────────────────────

const CONTRACTS_PATH = /^\/api\/persons\/[^/]+\/contracts(\?|$)/

/** `GET /api/contracts/{id}/allowances?` — the per-row allowance read (E2E-R02-003). */
const ALLOWANCES_PATH = /^\/api\/contracts\/([^/]+)\/allowances(\?|$)/
const DEVICE_WORK_CODE_HISTORY_PATH = /^\/api\/contracts\/([^/]+)\/device-work-code-history(\?|$)/

/**
 * The seeded starting state: زيد's two live contracts and the closed reason
 * vocabulary, answered for WHATEVER person id the screen asks about.
 *
 * Deliberately permissive on the id: how E-3 learns which man it is showing (a route
 * param from E-1's row click, a picker, a person passed down) is the wiring lane's
 * choice, and only one case below has an opinion about it. Every other case is about
 * contracts, and pinning the id here would make them all fail for the wrong reason.
 */
function serveSeededState() {
  serve('GET', CONTRACTS_PATH, { body: listOf([packing, suction]) })
  serve('GET', /^\/api\/reason-codes(\?|$)/, { body: listOf(REASON_CODES) })
  serve('GET', /^\/api\/sites(\?|$)/, {
    body: listOf([{ id: CEM, code: 'CEM', name_ar: SITE_NAME_AR, client_id: CEM_CLIENT }]),
  })
  serve('GET', /^\/api\/employment-contracts\/work-package-options(?:\?|$)/, { body: listOf([{
    id: WORK_PACKAGE, legal_entity_id: 'LE-1', client_id: CEM_CLIENT, client_name_ar: 'عميل الإسمنت',
    commercial_contract_id: 'CC-CEM', commercial_contract_code: 'عقد الإسمنت',
    commercial_contract_valid_from: '2026-01-01', commercial_contract_valid_to: null,
    po_number: null, name: 'حزمة الصيانة', name_ar: 'حزمة الصيانة', valid_from: '2026-01-01',
    valid_to: null, status: 'active', budget: null, created_by: null, created_at: '2026-01-01T00:00:00.000Z',
  }]) })
  serve('GET', /^\/api\/departments(\?|$)/, {
    body: listOf([
      { id: PACKING, site_id: CEM, code: 'PACK', name_ar: PACKING_NAME_AR },
      { id: SUCTION, site_id: CEM, code: 'SUCTION', name_ar: SUCTION_NAME_AR },
      { id: 'DP-CEM-LAB', site_id: CEM, code: 'LAB', name_ar: 'المختبر' },
    ]),
  })
  serve('GET', /^\/api\/job-titles(\?|$)/, {
    body: listOf([
      { id: JT_LABOURER, name_ar: LABOURER_NAME_AR },
      { id: JT_OPERATOR, name_ar: OPERATOR_NAME_AR },
    ]),
  })
  serve('GET', /^\/api\/job-titles\/([^/?]+)\/grades(?:\?|$)/, (match) => ({
    body: listOf(match[1] === JT_LABOURER ? [gradeLabourer] : match[1] === JT_OPERATOR ? [gradeOperator] : []),
  }))
  serve('GET', /^\/api\/tags(\?|$)/, {
    body: listOf([{
      id: 'TAG-OVERTIME', name_ar: 'مؤهل للإضافي', description: null,
      applies_to: ['contract'], created_at: '2026-01-01T00:00:00.000Z', retired_at: null,
    }]),
  })
  // E2E-R02-003: every contract row reads its own live allowances. Default: none, so the
  // suite's contract cases render «—» and only the allowance cases register their own.
  serve('GET', ALLOWANCES_PATH, { body: { rows: [], total_row_count: 0 } })
}

function mount(search = '') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`${E3.path}${search}`]}>
        <E03ContractLinking screen={E3} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── helpers ─────────────────────────────────────────────────────────────────

const isoToday = () => {
  const now = new Date()
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function queryOf(url: string): URLSearchParams {
  const mark = url.indexOf('?')
  return new URLSearchParams(mark === -1 ? '' : url.slice(mark + 1))
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

function contractLabel(contract: ApiContractRow): string {
  return [
    contract.person_name_ar,
    contract.job_title_ar,
    contract.site_name_ar,
    contract.department_name_ar,
    fmtDate(contract.effective_from),
  ].filter(Boolean).join(' · ') || 'عقد عمل'
}

const CONTRACT_LABELS = new Map(
  [packing, suction, probation, third, closedDaily, successorDaily].map((contract) => [contract.id, contractLabel(contract)]),
)

/** The table row is located by its human summary; the opaque id remains a wire/test key. */
function row(contractId: string): HTMLElement {
  const label = CONTRACT_LABELS.get(contractId)
  if (!label) throw new Error(`no human contract label is defined for ${contractId}`)
  const found = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(label))
  if (!found) {
    throw new Error(
      `E-3 shows no row for contract ${label} — the table is not reading ` +
        'GET /api/persons/{id}/contracts',
    )
  }
  expect(screen.queryByText(contractId)).toBeNull()
  return found
}

/**
 * The form control carrying a label. `Field` renders its `<label>` as a SIBLING of the
 * input rather than wrapping it, and the toolbar's `Control` uses a `<span>`, so
 * `getByLabelText` alone only finds controls the wiring lane bound explicitly. The
 * fallbacks make this helper work either way, which keeps the failures below about the
 * rule under test instead of about how a label was attached.
 */
function control(label: string | RegExp): HTMLElement {
  const direct = screen.queryAllByLabelText(label)
  if (direct.length > 0) return direct[0] as HTMLElement

  const matches = (text: string) =>
    typeof label === 'string' ? text.includes(label) : label.test(text)

  for (const tag of ['label', 'span'] as const) {
    for (const node of Array.from(document.querySelectorAll(tag))) {
      if (!matches(node.textContent ?? '')) continue
      const field = node.parentElement?.querySelector('input, select, textarea')
      if (field) return field as HTMLElement
    }
  }
  throw new Error(`E-3 has no form control labelled ${String(label)}`)
}

function setControl(label: string | RegExp, value: string) {
  const field = control(label)
  if (field.getAttribute('role') === 'combobox') {
    const labels: Record<string, string> = {
      [CEM]: SITE_NAME_AR,
      [OTHER_SITE]: 'الموقع الآخر',
      [PACKING]: PACKING_NAME_AR,
      [SUCTION]: SUCTION_NAME_AR,
      'DP-CEM-LAB': 'المختبر',
      [JT_LABOURER]: LABOURER_NAME_AR,
      [JT_OPERATOR]: OPERATOR_NAME_AR,
    }
    fireEvent.focus(field)
    fireEvent.click(field)
    const option = screen.getAllByRole('option').find((candidate) =>
      (candidate.querySelector('span')?.textContent ?? candidate.textContent ?? '').trim() === labels[value],
    )
    if (!option) throw new Error(`E-3 has no SearchSelect option for ${value}`)
    fireEvent.click(option)
    return
  }
  fireEvent.change(field, { target: { value } })
}

function clickButton(name: RegExp) {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`E-3 has no button matching ${String(name)}`)
  fireEvent.click(button)
}

/** The «إضافة عقد جديد» dialogue of gate §3.3's first two clauses. */
function openAdd() {
  clickButton(/إضافة عقد/)
}

/**
 * The amendment dialogue for one contract. There is deliberately no
 * `PUT /contracts/{id}`: a rate change is `amend` — dated, close plus successor — and
 * the absence of the verb is the refusal (A9, س59). The row's edit action must open
 * THAT, not an in-place editor.
 */
function openAmend(contractId: string) {
  const [button] = within(row(contractId)).queryAllByRole('button', { name: /تعديل/ })
  if (!button) throw new Error(`the row for ${contractId} offers no amendment action`)
  fireEvent.click(button)
}

function openClose(contractId: string) {
  const [button] = within(row(contractId)).queryAllByRole('button', { name: /إنهاء|إغلاق/ })
  if (!button) throw new Error(`the row for ${contractId} offers no close action`)
  fireEvent.click(button)
}

/** Fill the add-contract form with a posting that overlaps زيد's live شهري row. */
async function fillThirdContract({ department }: { department: string }) {
  await waitFor(() => setControl(/^الموقع/, CEM), { timeout: 1000 })
  await waitFor(() => setControl(/القسم/, department), { timeout: 1000 })
  await waitFor(() => setControl(/المسمى/, JT_OPERATOR), { timeout: 1000 })
  setControl(/نوع الدوام/, 'شفتات')
  setControl(/ريت أجر الموظف/, '2.2500')
  setControl(/ساري من تاريخ/, '2026-05-01')
}

/** Wait until the two seeded rows are on screen. */
async function seededRows() {
  await waitFor(() => {
    expect(
      callsTo('GET', CONTRACTS_PATH).length,
      'E-3 never asked GET /api/persons/{id}/contracts — it is still reading the ' +
        'module-level EMPLOYEES fixture through src/data',
    ).toBeGreaterThan(0)
  })
  await waitFor(() => row(C_MONTHLY))
}

// ── the list (spec §2.2, §5 · INV-9) ────────────────────────────────────────

describe('the contract list comes from GET /api/persons/{id}/contracts', () => {
  it('asks the server for this person\'s contracts, as of a date', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)

    await seededRows()
    const [first] = callsTo('GET', CONTRACTS_PATH)

    // The endpoint answers "every contract live on THIS date". Sending no `as_of` at
    // all leaves the server to assume today, which is right until somebody reopens
    // May — and then the screen has no way to ask the question it exists to answer.
    expect(
      queryOf(first?.url ?? '').get('as_of'),
      'the first read carries no as_of; E-3 can never show a closed month',
    ).toBe(isoToday())

    // Which man is being shown comes from the route, not from a module-level
    // `FEATURED`. E-1's row click is what puts him there (spec §5), and a screen that
    // ignores it shows one person's contracts under another person's name.
    expect(first?.url).toContain(`/api/persons/${ZAID}/contracts`)
  })

  it('re-asks the server when the as-of date changes, and shows that day\'s answer', async () => {
    serveSeededState()
    serve('GET', CONTRACTS_PATH, (match) => {
      const asOf = queryOf(match.input).get('as_of')
      return { body: listOf(asOf === '2025-12-31' ? [probation] : [packing, suction]) }
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    setControl(/كما في تاريخ/, '2025-12-31')

    // The point of the control. `[effective_from, effective_to)` means the probation
    // row is live on 31/12/2025 and the two current rows are not; a screen that
    // filters the rows it already has can only ever narrow today's answer, and it
    // would show an empty table for a month the man was certainly paid for.
    await waitFor(() =>
      expect(
        callsTo('GET', CONTRACTS_PATH).some((c) => queryOf(c.url).get('as_of') === '2025-12-31'),
        'changing the as-of date did not re-ask the server',
      ).toBe(true),
    )
    await waitFor(() => row(C_PROBATION))
    expect(screen.getAllByText(PROBATION_RATE).length).toBeGreaterThan(0)
    expect(screen.queryAllByText(MONTHLY_RATE)).toHaveLength(0)
  })

  it('renders both concurrent contracts, each with its own type and rate, and marks the primary the server named', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    // FR-EMP-2 and the PRD's own P1 gate sentence: a person with two concurrent
    // contracts is representable. زيد is شهري in one department and يوميات in
    // another ON THE SAME DAY, and the two rates belong to their own rows — the
    // customer's sheets could not say this, which is why the man appeared twice and
    // reconciled to nobody.
    const monthly = row(C_MONTHLY)
    expect(within(monthly).getByText('شهري')).toBeTruthy()
    expect(within(monthly).getAllByText(MONTHLY_RATE).length).toBeGreaterThan(0)

    const daily = row(C_DAILY)
    expect(within(daily).getByText('يوميات')).toBeTruthy()
    expect(within(daily).getAllByText(DAILY_RATE).length).toBeGreaterThan(0)

    // `is_primary` is the server's answer, mirrored by `person.primary_contract_id`,
    // and phase 5's SS allocation and advance instalments come off THAT contract
    // exclusively (PRD-INV-20). A screen that decides for itself — first row, oldest
    // row, highest rate — deducts from a contract nobody chose.
    const [primaryToggle] = within(monthly).queryAllByRole('button', { name: /أساسي/ })
    expect(primaryToggle, 'the primary marker is not on the row the server flagged').toBeTruthy()
    expect(primaryToggle?.getAttribute('aria-pressed')).toBe('true')
    const [otherToggle] = within(daily).queryAllByRole('button', { name: /أساسي/ })
    expect(otherToggle?.getAttribute('aria-pressed')).toBe('false')
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    // The prototype's contract ids are `CNT-<jobNo>-<n>`, minted by `nextContractId`
    // in the page itself; the server's are opaque row ids. CONVENTIONS §6 is explicit
    // that a wired screen DELETES its fake-data fallback rather than commenting it
    // out, and this is why: a contract that exists only in the browser can be starred,
    // amended and billed, and then not exist.
    expect(
      screen.queryAllByText(/^CNT-\d+-\d+$/),
      'prototype contract ids are still being rendered — the screen is reading src/data',
    ).toHaveLength(0)
    expect(screen.getAllByRole('row').length).toBeGreaterThan(1)
  })

  it('states the row count the server computed, not the number of rows on screen', async () => {
    // spec §2.7: a scoped reader sees only the contracts inside his scope, and
    // `total_row_count` stays honest about the whole filtered set anyway — E-3 shows
    // the difference as a «خارج نطاقك» placeholder rather than quietly reporting two.
    serveSeededState()
    serve('GET', CONTRACTS_PATH, { body: listOf([packing, suction], 3) })

    mount(`?person=${ZAID}`)
    await seededRows()

    // INV-9. Both count phrasings in the design system — `RowCount`'s «محسوب عن N …»
    // and `DataTable`'s footer «الإجمالي عن N …» — are primitives this task may not
    // edit, so one of them must be fed the server's number. A total that does not say
    // what it counted is how 42,368 JOD went missing behind a SUBTOTAL over a
    // filtered range (case L2).
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text, 'the footer counts the rows it rendered, not the set it was told about').toMatch(
      /(محسوب عن|الإجمالي عن) 3/,
    )
    expect(text).not.toMatch(/(محسوب عن|الإجمالي عن) 2/)
  })

  it('renders every rate as the exact string the server sent, monospace and LTR', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    // Money is a string from the database to the pixel (INV-5, CONVENTIONS §6). A
    // round trip through `Number()` and the app's three-decimal `fmtMoney` renders
    // "25.000" and "600.000" — both look right, neither is what the contract says,
    // and four-decimal rates are exactly where عتويل's 1.2500 and 2.2500 live (A2).
    const [rate] = screen.getAllByText(DAILY_RATE)
    expect(screen.queryAllByText('25.000'), 'the rate was reformatted as a float').toHaveLength(0)
    expect(screen.queryAllByText('600.000')).toHaveLength(0)
    expect(screen.getAllByText(MONTHLY_BILLING).length).toBeGreaterThan(0)

    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic page.
    // `.num` is what carries that, whether it lands on the span or on the numeric
    // cell around it.
    expect(rate?.closest('.num'), 'the rate is not rendering through .num').toBeTruthy()
  })

  it('renders a masked rate as «•••» and offers nothing that could un-mask it', async () => {
    // PD-26 / spec §2.5: both rates are maskable, and a site supervisor reading
    // زيد's file gets the mask rather than the number. Field visibility is projection
    // filtering SERVER-SIDE (CONVENTIONS §4) — the value never left the server, so
    // there is nothing for the client to reveal, and any control that offers to
    // reveal it is a promise the system cannot keep.
    serveSeededState()
    serve('GET', CONTRACTS_PATH, {
      body: listOf([
        { ...packing, pay_rate: MASKED, _masked: { pay_rate: true } } as ApiContractRow,
        suction,
      ]),
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    const monthly = row(C_MONTHLY)
    expect(
      within(monthly).getAllByText(MASKED).length,
      'the masked rate is not rendered as the API sent it',
    ).toBeGreaterThan(0)
    // Not «0.0000», not «—», not the real number from some other read.
    expect(within(monthly).queryAllByText(MONTHLY_RATE)).toHaveLength(0)
    expect(
      screen.queryAllByRole('button', { name: /إظهار|كشف|عرض الأجر/ }),
      'the page offers to un-mask a value it does not have',
    ).toHaveLength(0)
    // The other contract's rate is untouched: masking is per field per row, not a
    // page-wide mode.
    expect(within(row(C_DAILY)).getAllByText(DAILY_RATE).length).toBeGreaterThan(0)
  })

  it('leaves a hidden rate blank rather than inventing a value for it', async () => {
    // The other half of PD-26: a HIDDEN field's key is absent entirely, and it is
    // named nowhere — mentioning it would confirm it exists. So the row arrives with
    // no `billing_rate` key at all.
    const withoutBillingRate: ApiContractRow = { ...packing }
    delete withoutBillingRate.billing_rate
    serveSeededState()
    serve('GET', CONTRACTS_PATH, { body: listOf([withoutBillingRate, suction]) })

    mount(`?person=${ZAID}`)
    await seededRows()

    const monthly = row(C_MONTHLY)
    // `undefined` through `Number()` is `NaN`; through `??  0` it is a billing rate of
    // zero, which reads as "we bill the client nothing for this man" — a sentence the
    // API never said. An empty cell is the only honest render of a value the reader
    // was not given.
    expect(within(monthly).queryAllByText(/^0\.0{3,4}$/)).toHaveLength(0)
    expect(within(monthly).queryAllByText(/NaN/)).toHaveLength(0)
    expect(within(monthly).queryAllByText(MASKED)).toHaveLength(0)
  })
})

// ── adding a third contract (gate.md §3 check 3, first and second clauses) ──

describe('adding a third contract', () => {
  it('posts it to POST /api/persons/{id}/contracts with an Idempotency-Key and rates as strings', async () => {
    serveSeededState()
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [] } })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    const packageSelect = within(screen.getByTestId(TESTIDS.e3.addDialog)).getByTestId(TESTIDS.e3.workPackage) as HTMLSelectElement
    await waitFor(() => expect([...packageSelect.options].some((option) => option.value === WORK_PACKAGE)).toBe(true))
    const [optionsRead] = callsTo('GET', /^\/api\/employment-contracts\/work-package-options(?:\?|$)/)
    expect(queryOf(optionsRead?.url ?? '').get('site_id')).toBe(CEM)
    expect(queryOf(optionsRead?.url ?? '').get('effective_from')).toBe('2026-05-01')
    fireEvent.change(packageSelect, { target: { value: WORK_PACKAGE } })
    setField(TESTIDS.e3.deviceWorkCode, 'CEMO05-07')
    clickButton(/تثبيت/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', CONTRACTS_PATH)
      if (posts.length === 0) throw new Error('the add-contract form sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/persons/${ZAID}/contracts`)
    // A double-click on a slow connection must not put the man on two contracts he
    // was hired for once (CONVENTIONS §4).
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    const body = bodyOf(post)
    // `createContractSchema`: `pay_rate` is `positiveMoneyString`, a decimal STRING.
    // A JS number here is 2.25 on the wire, and 2.25 and 2.2500 are the same value
    // until somebody asks how many places were agreed (A2's rate-authority conflict).
    expect(typeof body.pay_rate, 'the rate was sent as a number').toBe('string')
    expect(body.pay_rate).toBe('2.2500')
    // The client's ruling of 21 Sep: «بالعقد نفسه الـ HR ما له دخل يحط قديش بايع
    // البوزيشن». HR states no sale price, so the body carries an explicit null — the
    // key is SENT rather than omitted, because a screen that silently drops the field
    // and a screen that means "no price" are indistinguishable at the repository.
    expect(body.billing_rate).toBeNull()
    // شفتات is one of the three ruled types, so the unit is derived and never typed —
    // monthly, the salary the shifts model prorates (E2E-006).
    expect(body.pay_rate_kind).toBe('monthly')
    // Mandatory on the contract and never a tag (PD-10, third meeting §5.4).
    expect(body.attendance_type).toBe('شفتات')
    expect(body.effective_from).toBe('2026-05-01')
    expect(body.site_id).toBe(CEM)
    expect(body.work_package_id).toBe(WORK_PACKAGE)
    expect(body.device_work_code).toBe('CEMO05-07')
  })

  it('shows the no-package billing hint and sends null when no package is selected', async () => {
    serveSeededState()
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [] } })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    const form = within(screen.getByTestId(TESTIDS.e3.addDialog))
    expect(form.getByTestId(TESTIDS.e3.workPackageHint).textContent).toContain('بدون حزمة عمل لن يُفوتر هذا العقد')
    clickButton(/تثبيت/)
    await waitFor(() => expect(callsTo('POST', CONTRACTS_PATH)).toHaveLength(1))
    expect(bodyOf(callsTo('POST', CONTRACTS_PATH)[0]).work_package_id).toBeNull()
  })

  it('shows a visible field error when the narrow package options request fails', async () => {
    serveSeededState()
    serve('GET', /^\/api\/employment-contracts\/work-package-options(?:\?|$)/, {
      status: 403,
      body: { code: 'PermissionDenied', message_ar: 'ممنوع', message_en: 'Forbidden' },
    })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    const form = within(screen.getByTestId(TESTIDS.e3.addDialog))
    expect((await form.findByTestId(TESTIDS.e3.workPackageError)).textContent).toContain('تعذّر تحميل حزم العمل')
    expect(form.queryByTestId(TESTIDS.e3.workPackageHint)).toBeNull()
  })

  it('clears the selected package when the create form site changes and posts null', async () => {
    serveSeededState()
    serve('GET', /^\/api\/sites(?:\?|$)/, { body: listOf([
      { id: CEM, code: 'CEM', name_ar: SITE_NAME_AR, client_id: CEM_CLIENT },
      { id: OTHER_SITE, code: 'OTHER', name_ar: 'الموقع الآخر', client_id: OTHER_CLIENT },
    ]) })
    serve('GET', /^\/api\/employment-contracts\/work-package-options(?:\?|$)/, (match) => {
      const site = new URL(match.input ?? '', 'http://test').searchParams.get('site_id')
      return { body: listOf(site === OTHER_SITE ? [{
        id: OTHER_WORK_PACKAGE, legal_entity_id: 'LE-1', client_id: OTHER_CLIENT, client_name_ar: 'العميل الآخر', commercial_contract_id: 'CC-OTHER', commercial_contract_code: 'عقد آخر', commercial_contract_valid_from: '2026-01-01', commercial_contract_valid_to: null, po_number: null, name: 'حزمة أخرى', name_ar: 'حزمة أخرى', valid_from: '2026-01-01', valid_to: null, status: 'active', budget: null, created_by: null, created_at: '2026-01-01T00:00:00.000Z',
      }] : [{
        id: WORK_PACKAGE, legal_entity_id: 'LE-1', client_id: CEM_CLIENT, client_name_ar: 'عميل الإسمنت', commercial_contract_id: 'CC-CEM', commercial_contract_code: 'عقد الإسمنت', commercial_contract_valid_from: '2026-01-01', commercial_contract_valid_to: null, po_number: null, name: 'حزمة الصيانة', name_ar: 'حزمة الصيانة', valid_from: '2026-01-01', valid_to: null, status: 'active', budget: null, created_by: null, created_at: '2026-01-01T00:00:00.000Z',
      }]) }
    })
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [] } })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    const form = within(screen.getByTestId(TESTIDS.e3.addDialog))
    const packageSelect = form.getByTestId(TESTIDS.e3.workPackage) as HTMLSelectElement
    await waitFor(() => expect([...packageSelect.options].some((option) => option.value === WORK_PACKAGE)).toBe(true))
    fireEvent.change(packageSelect, { target: { value: WORK_PACKAGE } })
    expect(packageSelect.value).toBe(WORK_PACKAGE)
    setControl(/^الموقع/, OTHER_SITE)
    clickButton(/تثبيت/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', CONTRACTS_PATH)
      if (!posts.length) throw new Error('the add-contract form sent nothing')
      return posts
    })
    expect(bodyOf(post).work_package_id).toBeNull()
  })

  it('clears the selected package when the create effective date makes it unavailable and posts null', async () => {
    serveSeededState()
    serve('GET', /^\/api\/employment-contracts\/work-package-options(?:\?|$)/, (match) => {
      const date = new URL(match.input ?? '', 'http://test').searchParams.get('effective_from') ?? ''
      return { body: listOf(date < '2026-06-01' ? [{
        id: WORK_PACKAGE, legal_entity_id: 'LE-1', client_id: CEM_CLIENT, client_name_ar: 'عميل الإسمنت', commercial_contract_id: 'CC-CEM', commercial_contract_code: 'عقد الإسمنت', commercial_contract_valid_from: '2026-01-01', commercial_contract_valid_to: '2026-06-01', po_number: null, name: 'حزمة الصيانة', name_ar: 'حزمة الصيانة', valid_from: '2026-01-01', valid_to: '2026-06-01', status: 'active', budget: null, created_by: null, created_at: '2026-01-01T00:00:00.000Z',
      }] : []) }
    })
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [] } })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    const form = within(screen.getByTestId(TESTIDS.e3.addDialog))
    const packageSelect = form.getByTestId(TESTIDS.e3.workPackage) as HTMLSelectElement
    await waitFor(() => expect([...packageSelect.options].some((option) => option.value === WORK_PACKAGE)).toBe(true))
    fireEvent.change(packageSelect, { target: { value: WORK_PACKAGE } })
    fireEvent.change(form.getByTestId(TESTIDS.e3.effectiveFrom), { target: { value: '2026-07-01' } })
    clickButton(/تثبيت/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', CONTRACTS_PATH)
      if (!posts.length) throw new Error('the add-contract form sent nothing')
      return posts
    })
    expect(bodyOf(post).work_package_id).toBeNull()
  })

  it('asks the server instead of refusing the overlap itself', async () => {
    serveSeededState()
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [SAME_SITE_WARNING] } })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    // The same site as the live شهري row, a different department, dates that overlap
    // it. `employment_contract_no_same_post_overlap` keys on (person, site,
    // department, TITLE) — this one is legal, and it is the second clause of gate
    // §3.3. The prototype's own `rangesOverlap()` refuses it on (site, department)
    // alone, in the browser, before anything is asked.
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    clickButton(/تثبيت/)

    await waitFor(() =>
      expect(
        callsTo('POST', CONTRACTS_PATH).length,
        'the form refused the overlap locally — E-3 is enforcing a rule the database ' +
          'deliberately does not have, and A2/A3 are both unsaveable through this screen',
      ).toBeGreaterThan(0),
    )
  })

  it('renders the server\'s 409 inline on the date fields and names the contract it collides with', async () => {
    serveSeededState()
    serve('POST', CONTRACTS_PATH, { status: 409, body: SAME_POST_OVERLAP })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    // Same site, same department, same title, overlapping dates — the one shape the
    // exclusion constraint refuses, and gate §3.3's first clause.
    await fillThirdContract({ department: PACKING })
    setControl(/المسمى/, JT_LABOURER)
    clickButton(/تثبيت/)

    // The dates are what is wrong. A form-wide «تعذّر الحفظ» leaves the reviewer to
    // work out which of eleven inputs the server meant, and the answer is never the
    // rate or the OT flag — it is always the period.
    const from = await waitFor(() => {
      const field = control(/ساري من تاريخ/)
      expect(field.getAttribute('aria-invalid')).toBe('true')
      return field
    })
    const describedBy = from.getAttribute('aria-describedby')
    expect(describedBy, 'the invalid date input points at no explanation').toBeTruthy()
    expect((document.getElementById(describedBy ?? '')?.textContent ?? '').trim().length)
      .toBeGreaterThan(0)

    // The server's own Arabic, verbatim: the client cannot know which of the four
    // key columns collided, and «حدث خطأ» throws away the only usable half of the reply.
    expect(screen.getAllByText(SAME_POST_OVERLAP.message_ar).length).toBeGreaterThan(0)
    // «مع أي عقد؟» is the reviewer's next question and `details` carries the answer.
    expect((document.body.textContent ?? '')).toContain(CONTRACT_LABELS.get(C_MONTHLY)!)
    expect(screen.queryByText(C_MONTHLY)).toBeNull()

    // The refusal replaces nothing. Losing the form means retyping seven fields;
    // losing the list means losing the row the new contract collided with.
    expect(control(/ريت أجر الموظف/)).toBeTruthy()
    expect(row(C_MONTHLY)).toBeTruthy()
    expect(row(C_DAILY)).toBeTruthy()
  })

  it('renders warnings[] as an amber advisory and saves anyway', async () => {
    serveSeededState()
    let saved = false
    serve('GET', CONTRACTS_PATH, () => ({
      body: listOf(saved ? [packing, suction, third] : [packing, suction]),
    }))
    serve('POST', CONTRACTS_PATH, () => {
      saved = true
      return { body: { contract: third, warnings: [SAME_SITE_WARNING] } }
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    clickButton(/تثبيت/)

    // The server's own sentence, which the client could not have written: it names
    // the OTHER contract and the site, because «مع أي عقد؟» is the question.
    const advisory = await screen.findByText(SAME_SITE_WARNING.message_ar)
    expect((document.body.textContent ?? '')).toContain(CONTRACT_LABELS.get(SAME_SITE_WARNING.contract_id)!)
    expect(screen.queryByText(SAME_SITE_WARNING.contract_id)).toBeNull()

    // Amber (advisory), never red (refusal). The whole difference between the two
    // clauses of gate §3.3 is that this one SAVED, and a save dressed as a failure
    // sends the reviewer back to undo something that was correct.
    expect(
      advisory.closest('.bg-amber-50'),
      'the overlap advisory is not rendered in the amber tone',
    ).toBeTruthy()
    expect(advisory.closest('.bg-red-50'), 'a legal overlap is being shown as an error').toBeNull()

    // And it really saved: the third contract is in the list, from a re-read of the
    // server rather than spliced into local state.
    await waitFor(() => row(C_THIRD))
  })

  it('shows no overlap advisory when the server sent none, however the dates look', async () => {
    serveSeededState()
    // Dates that overlap زيد's live rows, and `warnings: []` — because the row it
    // would have warned about is `ended`, or outside the reader's scope, or any of
    // the other things the server knows and the browser does not.
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [] } })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    clickButton(/تثبيت/)

    await waitFor(() => expect(callsTo('POST', CONTRACTS_PATH).length).toBeGreaterThan(0))

    // This is the case that tells a screen reading `warnings[]` apart from one that
    // kept the prototype's `rangesOverlap()` and merely stopped blocking on it. A
    // warning the client invents is a warning nobody can act on: there is no other
    // contract to go and look at, and the next real one gets ignored with it.
    expect(
      screen.queryAllByText(SAME_SITE_WARNING.message_ar),
      'the screen manufactured an overlap warning the server did not send',
    ).toHaveLength(0)
    expect(
      screen.queryAllByText(/تعارض|تزامن عقود/),
      'the prototype\'s locally-computed overlap banner is still on the page',
    ).toHaveLength(0)
  })
})

// ── the overlap indicator that SURVIVES a reload ────────────────────────────
//
// The amber strip above is the server's answer to ONE save and lives in `useState`; it
// is gone the moment the operator refreshes, walks the as-of date, or opens the file
// tomorrow. FR-EMP-2 makes that a real gap rather than a cosmetic one: many concurrent
// contracts per person is the NORMAL case, so the reviewer who needs to know that زيد's
// شهري row is not the whole story is precisely the one arriving a month later.
//
// So the row carries `overlaps[]`, computed by the server from the STORED rows on every
// read. Every case below mounts the screen on a plain GET and never posts anything —
// which is the only arrangement in which "derived from the save response" fails.

describe('the overlap indicator is derived from the stored contracts', () => {
  function serveOverlappingRows() {
    serveSeededState()
    serve('GET', CONTRACTS_PATH, {
      body: listOf([
        { ...packing, overlaps: packingOverlapsSuction },
        { ...suction, overlaps: suctionOverlapsPacking },
      ]),
    })
  }

  it('badges an overlapping row on a first load, with no save anywhere', async () => {
    serveOverlappingRows()
    mount(`?person=${ZAID}`)
    await seededRows()

    // Nothing was written. If the badge needs a POST to appear, this is where it dies.
    expect(callsTo('POST', CONTRACTS_PATH)).toHaveLength(0)
    expect(within(row(C_MONTHLY)).getByText(/عقد متداخل/)).toBeTruthy()
    expect(within(row(C_DAILY)).getByText(/عقد متداخل/)).toBeTruthy()
  })

  it('tells A3 apart from A2 on the row, in the vocabulary the warning uses', async () => {
    serveOverlappingRows()
    mount(`?person=${ZAID}`)
    await seededRows()

    // «من أي موقع يُدفع له؟» is the question زيد's cross-site pair raises …
    expect(within(row(C_MONTHLY)).getByText('عقد متداخل — موقع آخر')).toBeTruthy()
    // … and «هل المسميان مختلفان؟» the one عتويل's same-site pair raises.
    expect(within(row(C_DAILY)).getByText('عقد متداخل — نفس الموقع')).toBeTruthy()
  })

  it('answers «مع أي عقد؟» with the other post and its period, not with an id', async () => {
    serveOverlappingRows()
    mount(`?person=${ZAID}`)
    await seededRows()

    const badge = within(row(C_MONTHLY)).getByText(/عقد متداخل/).closest('[title]')
    const detail = badge?.getAttribute('title') ?? ''
    expect(detail).toContain('موقع الفوسفات')
    expect(detail).toContain(OPERATOR_NAME_AR)
    expect(detail).toContain(`من ${fmtDate('2026-01-01')} إلى ${fmtDate('2026-06-30')}`)
    // The id is a wire key. A reviewer reading a man's file has no use for it, and the
    // list already refuses to print one anywhere else (`row()`).
    expect(detail).not.toContain(C_DAILY)
  })

  it('is advisory: the row keeps both of its actions', async () => {
    serveOverlappingRows()
    mount(`?person=${ZAID}`)
    await seededRows()

    // The badge REPORTS. عتويل's file is not broken and زيد's is not either, so nothing
    // on an overlapping row may be disabled or withheld because of it (FR-EMP-2).
    const actions = within(row(C_MONTHLY)).queryAllByRole('button', { name: /تعديل|إنهاء|إغلاق/ })
    expect(actions.length).toBeGreaterThanOrEqual(2)
    for (const action of actions) expect((action as HTMLButtonElement).disabled).toBe(false)
  })

  it('badges nothing when the server reports no overlap, however the dates look', async () => {
    // `packing` and `suction` are both live on 2026-01-01 onwards and share every day.
    // The browser is not allowed to notice: liveness on a date is not overlap (a row
    // can be `ended`, or outside the reader's scope), and a badge the client invented
    // points at a contract the reviewer cannot go and look at.
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    expect(
      screen.queryAllByText(/عقد متداخل/),
      'the screen computed an overlap the server did not report',
    ).toHaveLength(0)
  })

  it('survives the reload that clears the amber strip', async () => {
    let saved = false
    serveSeededState()
    serve('GET', CONTRACTS_PATH, () => ({
      body: listOf(saved
        ? [packing, suction, { ...third, overlaps: suctionOverlapsPacking }]
        : [packing, suction]),
    }))
    serve('POST', CONTRACTS_PATH, () => {
      saved = true
      return { body: { contract: third, warnings: [SAME_SITE_WARNING] } }
    })

    mount(`?person=${ZAID}`)
    await seededRows()
    openAdd()
    await fillThirdContract({ department: 'DP-CEM-LAB' })
    clickButton(/تثبيت/)

    await screen.findByText(SAME_SITE_WARNING.message_ar)
    await waitFor(() => row(C_THIRD))

    // The reload: a fresh mount, one GET, no save response in sight. The strip is gone
    // by construction — it lived in the unmounted tree's state — and the badge is not.
    cleanup()
    mount(`?person=${ZAID}`)
    await waitFor(() => row(C_THIRD))
    expect(screen.queryAllByText(SAME_SITE_WARNING.message_ar)).toHaveLength(0)
    expect(within(row(C_THIRD)).getByText(/عقد متداخل/)).toBeTruthy()
  })
})

// ── amending a rate (gate.md §3 check 3, third clause · A8 · DD-9) ──────────

// ── the client's ruling of 21 Sep: HR's half of the contract, and only HR's half ──

describe('the sale rate is not on HR\'s screen', () => {
  it('offers no box for the client\'s billing rate when adding a contract', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    // «بالعقد نفسه الـ HR ما له دخل يحط قديش بايع البوزيشن» — the price the position is
    // sold at belongs to the commercial contract (A-1) and the price list (A-4), and the
    // authorisation matrix already masks `employment_contract.billing_rate` for `hr`. A
    // box that demands a number the same role is then forbidden to read back is the
    // contradiction this removes.
    expect(() => control(/ريت الفوترة/)).toThrow()
    // The pay side is untouched: HR still states what the MAN is paid.
    expect(() => control(/ريت أجر الموظف/)).not.toThrow()
  })

  it('offers no box for the client\'s billing rate when amending one', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    expect(() => control(/ريت الفوترة/)).toThrow()
    expect(() => control(/ريت أجر الموظف/)).not.toThrow()
  })
})

describe('the rate unit and overtime follow the attendance type', () => {
  it('derives the unit for the three the client ruled and never asks for it', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    // شهري ⇒ per month, يوميات ⇒ per day, شفتات ⇒ per month (E2E-006). «ما رح يكون شهري ويكون ريته
    // يومي»: the unit is not a second decision the operator can get wrong, so the form
    // states it in the rate's own label and offers no control for it.
    for (const [attendanceType, unit] of [['شهري', 'شهر'], ['يوميات', 'يوم'], ['شفتات', 'شهر']]) {
      setControl(/نوع الدوام/, attendanceType as string)
      expect(() => control(/وحدة الأجر/)).toThrow()
      expect(control(/ريت أجر الموظف/).closest('div')?.parentElement?.textContent ?? '')
        .toContain(`JOD/${unit}`)
    }
  })

  it('asks for the unit on مقطوع, which the client has not ruled', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    setControl(/نوع الدوام/, 'مقطوع')
    // The one cell nobody has answered. E-3's own map used to say `monthly` and the seed
    // generator said `ساعة` — two written-down guesses that disagreed. Until the client
    // rules, the operator states it and the form records what he said.
    expect(() => control(/وحدة الأجر/)).not.toThrow()
  })

  it('refuses overtime on a مقطوع contract and posts it as ineligible', async () => {
    serveSeededState()
    serve('POST', CONTRACTS_PATH, { body: { contract: third, warnings: [] } })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    await waitFor(() => setControl(/^الموقع/, CEM), { timeout: 1000 })
    await waitFor(() => setControl(/القسم/, 'DP-CEM-LAB'), { timeout: 1000 })
    await waitFor(() => setControl(/المسمى/, JT_OPERATOR), { timeout: 1000 })
    setControl(/نوع الدوام/, 'مقطوع')
    setControl(/ريت أجر الموظف/, '2.2500')
    setControl(/ساري من تاريخ/, '2026-05-01')

    // «في إشي اسمه مقطوع عندي مش مسموح له عمل إضافي». The box starts ticked for the
    // other three, so switching to مقطوع has to untick it ON SCREEN — a box that still
    // looks ticked while the body says false is the screen lying about what it sent.
    const overtime = control(/مؤهل للعمل الإضافي/) as HTMLInputElement
    expect(overtime.checked).toBe(false)
    expect(overtime.disabled).toBe(true)

    clickButton(/تثبيت/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', CONTRACTS_PATH)
      if (posts.length === 0) throw new Error('the add-contract form sent nothing')
      return posts
    })
    const body = bodyOf(post)
    expect(body.attendance_type).toBe('مقطوع')
    expect(body.overtime_eligible).toBe(false)
  })
})

describe('amending a rate', () => {
  it('loads create grades for the selected title and posts the selected grade', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/[^/]+\/contracts$/, { body: { contract: suction, warnings: [] } })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAdd()

    await waitFor(() => setControl(/الموقع/, CEM))
    await waitFor(() => setControl(/القسم/, PACKING))
    await waitFor(() => setControl(/المسمى الوظيفي/, JT_OPERATOR))
    const gradeSelect = screen.getByTestId(TESTIDS.e3.grade) as HTMLSelectElement
    await waitFor(() => expect([...gradeSelect.options].some((option) => option.value === GRADE_OPERATOR)).toBe(true))
    expect(gradeSelect.options[0]?.textContent).toBe('بدون درجة — يُسعَّر من خانة كل الدرجات')
    expect([...gradeSelect.options].some((option) => option.value === GRADE_LABOURER)).toBe(false)
    fireEvent.change(gradeSelect, { target: { value: GRADE_OPERATOR } })
    fireEvent.change(screen.getByTestId(TESTIDS.e3.attendanceType), { target: { value: 'شفتات' } })
    fireEvent.change(screen.getByTestId(TESTIDS.e3.payRate), { target: { value: '325.0000' } })
    fireEvent.change(screen.getByTestId(TESTIDS.e3.effectiveFrom), { target: { value: '2026-10-01' } })
    fireEvent.click(screen.getByTestId(TESTIDS.e3.submitAdd))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/persons\/[^/]+\/contracts$/)
      if (!posts.length) throw new Error('the add-contract form sent nothing')
      return posts
    })
    expect(bodyOf(post).grade_id).toBe(GRADE_OPERATOR)
  })

  it('shows a contract grade in the row and lets a successor explicitly clear it', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_MONTHLY}/amend$`), {
      body: { closed: closedDaily, successor: successorDaily, warnings: [] },
    })
    mount(`?person=${ZAID}`)
    const monthly = await seededRows().then(() => row(C_MONTHLY))
    expect(within(monthly).getByTestId(TESTIDS.e3.contractGrade).textContent).toBe('درجة أ')

    openAmend(C_MONTHLY)
    const form = within(screen.getByTestId(TESTIDS.e3.amendDialog))
    const gradeSelect = form.getByTestId(TESTIDS.e3.amendGrade) as HTMLSelectElement
    await waitFor(() => expect(gradeSelect.value).toBe(GRADE_LABOURER))
    fireEvent.change(gradeSelect, { target: { value: '' } })
    fireEvent.change(form.getByTestId(TESTIDS.e3.amendEffectiveFrom), { target: { value: NEW_RATE_FROM } })
    fireEvent.change(form.getByTestId(TESTIDS.e3.amendReason), { target: { value: 'مسح الدرجة من العقد الخلف' } })
    fireEvent.click(form.getByTestId(TESTIDS.e3.submitAmend))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/amend$/)
      if (!posts.length) throw new Error('the amendment sent nothing')
      return posts
    })
    expect(bodyOf(post).changes).toMatchObject({ grade_id: null })
  })

  it('shows the contract work-package name, client and commercial contract', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    const monthly = await seededRows().then(() => row(C_MONTHLY))
    expect(within(monthly).getByTestId(TESTIDS.e3.contractWorkPackage).textContent).toContain('حزمة الصيانة · عميل الإسمنت · عقد الإسمنت')
    expect(within(monthly).getByTestId(TESTIDS.e3.contractDeviceWorkCode).textContent).toBe('WC-PACK-01')
  })

  it('derives the first day at the new rate from the memo date as memo + 1 day', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)

    // DD-9's shipped default: the memo day is paid at the OLD rate, so «فني سقايل من
    // 29-4» means the new value starts on the 30th. The API takes an unambiguous
    // `effective_from` (the FIRST DAY AT THE NEW VALUE) precisely so this convention
    // lives in one place — the form — and a confirmed DD-9 answer changes the default
    // here rather than the meaning of the field (spec §2.2).
    await waitFor(() =>
      expect(
        (control(/أول يوم|تاريخ السريان/) as HTMLInputElement).value,
        `memo ${MEMO_DATE} must propose ${NEW_RATE_FROM}, not the memo day itself`,
      ).toBe(NEW_RATE_FROM),
    )
  })

  it('says on the form why the day after the memo is the first day at the new value', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)

    // spec §2.2 asks the form to SHOW the convention, and A8 is why: the twin rows in
    // the source system split cleanly and the effective day was still paid at the old
    // rate, so anybody reading a date here has to be told which side of it the money
    // falls on. A derived date with no explanation is a number the operator will
    // "correct" back to the memo day.
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text, 'the form derives a date it never explains (DD-9)').toMatch(
      /(القيمة|الأجر|الريت|السعر)\s*القديم/,
    )
  })

  it('posts effective_from, the one changed field, a reason and an Idempotency-Key', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      body: { closed: closedDaily, successor: successorDaily, warnings: [] },
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)
    setControl(/ريت أجر الموظف/, AMENDED_DAILY_RATE)
    const workPackageSelect = within(screen.getByTestId(TESTIDS.e3.amendDialog)).getByTestId(TESTIDS.e3.amendWorkPackage) as HTMLSelectElement
    await waitFor(() => expect([...workPackageSelect.options].some((option) => option.value === WORK_PACKAGE)).toBe(true))
    fireEvent.change(workPackageSelect, { target: { value: WORK_PACKAGE } })
    setControl(/السبب/, 'مذكرة رفع أجر يومي مؤرخة 29-4')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    const [amend] = await waitFor(() => {
      const posts = callsTo('POST', /\/amend$/)
      if (posts.length === 0) throw new Error('the amendment sent nothing')
      return posts
    })
    expect(amend?.url).toBe(`/api/contracts/${C_DAILY}/amend`)
    expect(headerOf(amend?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    const body = bodyOf(amend)
    expect(body.effective_from).toBe(NEW_RATE_FROM)

    const changes = (body.changes ?? {}) as Record<string, unknown>
    expect(changes.pay_rate, 'the new rate is not in `changes`').toBe(AMENDED_DAILY_RATE)
    expect(changes.work_package_id).toBe(WORK_PACKAGE)
    expect(typeof changes.pay_rate, 'the new rate was sent as a number').toBe('string')
    // `contractChangesSchema` is a `strictObject().partial()`: `site_id` is not
    // amendable at all (a move to another site is a close plus a new contract,
    // because the overlap key is scoped per site) and an unrecognised key is a 422
    // rather than a silent strip — a stripped key is an amendment the user believes
    // he made and the successor row does not carry.
    expect(changes).not.toHaveProperty('site_id')
    // The sale rate is not HR's to amend (client, 21 Sep). An amendment from this screen
    // must leave `billing_rate` untouched, and `successorFieldsFrom` copies the
    // predecessor's value for every key `changes` does not name — so the ABSENCE of the
    // key is what carries the commercial side's number onto the successor row.
    expect(changes).not.toHaveProperty('billing_rate')
    expect(changes).not.toHaveProperty('billing_title_id')

    // spec §7 lists a contract amendment among the sensitive operations, and
    // `identity.contract.amend` is in SENSITIVE_PERMISSIONS. A blank string would
    // satisfy the schema and put an empty line in the audit trail where the answer to
    // "why was this man's rate changed in April?" is supposed to be.
    expect(typeof body.reason).toBe('string')
    expect(String(body.reason).trim().length).toBeGreaterThan(0)
  })

  it('offers an explicit first-day correction for pay rate, package, and grade with a required reason', async () => {
    serveSeededState()
    const corrected = contractRow({ ...suction, pay_rate: AMENDED_DAILY_RATE })
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      body: { kind: 'correction', before: suction, corrected, warnings: [] },
    })

    mount(`?person=${ZAID}`)
    await seededRows()
    openAmend(C_DAILY)
    const dialog = within(screen.getByTestId(TESTIDS.e3.amendDialog))
    const correction = dialog.queryByTestId(TESTIDS.e3.correctRateFromStart)
    expect(correction, 'E-3 must expose the explicit first-day correction choice').not.toBeNull()
    fireEvent.click(correction!)

    const effectiveFrom = dialog.getByTestId(TESTIDS.e3.amendEffectiveFrom) as HTMLInputElement
    await waitFor(() => expect(effectiveFrom.value).toBe(suction.effective_from))
    expect(effectiveFrom.disabled || effectiveFrom.readOnly).toBe(true)
    expect(dialog.queryByTestId(TESTIDS.e3.amendMemoDate)).toBeNull()
    const workPackage = dialog.getByTestId(TESTIDS.e3.amendWorkPackage) as HTMLSelectElement
    await waitFor(() => expect([...workPackage.options].some((option) => option.value === WORK_PACKAGE)).toBe(true))
    fireEvent.change(workPackage, { target: { value: WORK_PACKAGE } })
    const grade = dialog.getByTestId(TESTIDS.e3.amendGrade) as HTMLSelectElement
    await waitFor(() => expect([...grade.options].some((option) => option.value === GRADE_OPERATOR)).toBe(true))
    fireEvent.change(grade, { target: { value: GRADE_OPERATOR } })

    fireEvent.change(dialog.getByTestId(TESTIDS.e3.amendPayRate), { target: { value: AMENDED_DAILY_RATE } })
    fireEvent.change(dialog.getByTestId(TESTIDS.e3.amendReason), {
      target: { value: 'تصحيح أجر يوميات أُدخل بقيمة الراتب الشهري' },
    })
    fireEvent.click(dialog.getByTestId(TESTIDS.e3.submitAmend))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`))
      if (!posts.length) throw new Error('the first-day correction sent nothing')
      return posts
    })
    const body = bodyOf(post)
    expect(body.effective_from).toBe(suction.effective_from)
    expect(body.correction_from_start).toBe(true)
    expect(body.changes).toEqual({
      pay_rate: AMENDED_DAILY_RATE,
      work_package_id: WORK_PACKAGE,
      grade_id: GRADE_OPERATOR,
    })
    expect(String(body.reason).trim()).toContain('تصحيح أجر يوميات')
    expect(screen.getByText('اعتُمد التصحيح من بداية العقد')).toBeTruthy()
  })

  it('does not send a first-day correction without a reason', async () => {
    serveSeededState()
    mount(`?person=${ZAID}`)
    await seededRows()
    openAmend(C_DAILY)
    const dialog = within(screen.getByTestId(TESTIDS.e3.amendDialog))
    fireEvent.click(dialog.getByTestId(TESTIDS.e3.correctRateFromStart))
    fireEvent.change(dialog.getByTestId(TESTIDS.e3.amendPayRate), { target: { value: AMENDED_DAILY_RATE } })
    fireEvent.click(dialog.getByTestId(TESTIDS.e3.submitAmend))

    await waitFor(() => expect(dialog.getByTestId(TESTIDS.e3.amendReason).getAttribute('aria-invalid')).toBe('true'))
    expect(callsTo('POST', /\/amend$/)).toHaveLength(0)
  })

  it('leaves work_package_id unnamed so the successor inherits the current package', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      body: { closed: closedDaily, successor: successorDaily, warnings: [] },
    })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAmend(C_DAILY)
    setControl(/أول يوم|تاريخ السريان/, NEW_RATE_FROM)
    setControl(/ريت أجر الموظف/, AMENDED_DAILY_RATE)
    setControl(/السبب/, 'تعديل بالأجر مع وراثة حزمة العمل')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)
    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/amend$/)
      if (!posts.length) throw new Error('the amendment sent nothing')
      return posts
    })
    expect(bodyOf(post).changes).not.toHaveProperty('work_package_id')
  })

  it('shows and inherits a current package outside the successor choices', async () => {
    serveSeededState()
    serve('GET', CONTRACTS_PATH, { body: listOf([packing, suctionWithPackage]) })
    serve('GET', /^\/api\/employment-contracts\/work-package-options(?:\?|$)/, { body: { rows: [] } })
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      body: { closed: closedDaily, successor: successorDaily, warnings: [] },
    })
    mount(`?person=${ZAID}`)
    await seededRows()
    openAmend(C_DAILY)
    setControl(/أول يوم|تاريخ السريان/, NEW_RATE_FROM)
    const form = within(screen.getByTestId(TESTIDS.e3.amendDialog))
    const packageSelect = form.getByTestId(TESTIDS.e3.amendWorkPackage) as HTMLSelectElement
    const currentOption = [...packageSelect.options].find((option) => option.value === WORK_PACKAGE)
    expect(currentOption?.textContent).toContain('حزمة الصيانة · عميل الإسمنت · عقد الإسمنت')
    expect(currentOption?.textContent).toContain('(الحالية — غير متاحة للاختيار الجديد)')
    expect(packageSelect.value).toBe(WORK_PACKAGE)
    fireEvent.change(packageSelect, { target: { value: WORK_PACKAGE } })
    setControl(/ريت أجر الموظف الجديد/, AMENDED_DAILY_RATE)
    setControl(/السبب/, 'تعديل مع إبقاء الحزمة الحالية')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/amend$/)
      if (!posts.length) throw new Error('the amendment sent nothing')
      return posts
    })
    expect(bodyOf(post).changes).not.toHaveProperty('work_package_id')
  })

  it('sends nothing when the amendment carries no reason', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      body: { closed: closedDaily, successor: successorDaily, warnings: [] },
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)
    setControl(/ريت أجر الموظف/, AMENDED_DAILY_RATE)
    setControl(/السبب/, '   ')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    // PD-44. The server answers `ReasonRequired` either way, but a form that ships the
    // request has already walked the user through a decision the system was never
    // going to accept — and the same form is the only place the reason can still be
    // typed without starting over.
    await waitFor(() =>
      expect(
        control(/السبب/).getAttribute('aria-invalid'),
        'the reason field is not marked as the thing that is missing',
      ).toBe('true'),
    )
    expect(
      callsTo('POST', /\/amend$/),
      'an amendment with a blank reason left the browser',
    ).toHaveLength(0)
  })

  it('binds the server\'s 422 to the effective-date field when the amendment is undated', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      status: 422,
      body: UNDATED_AMENDMENT,
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/ريت أجر الموظف/, AMENDED_DAILY_RATE)
    setControl(/السبب/, 'مذكرة بلا تاريخ — بانتظار التوثيق')
    setControl(/أول يوم|تاريخ السريان/, '')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    // A8's one undated memo: never split in the source system, so a rate change
    // applied silently to the whole month. The API refuses it, and
    // `details.fields[].path` is a dotted path into the payload precisely so a form
    // can bind the refusal without parsing prose (`packages/contracts/src/errors.ts`).
    await waitFor(() =>
      expect(
        control(/أول يوم|تاريخ السريان/).getAttribute('aria-invalid'),
        'the 422 named `effective_from` and the field was not marked',
      ).toBe('true'),
    )
    expect(
      screen.getAllByText(UNDATED_AMENDMENT.details.fields[0]!.message_ar).length,
    ).toBeGreaterThan(0)
    // Not a silent split at today's date, and not an in-place edit: the daily row is
    // still on screen at the rate it was.
    expect(within(row(C_DAILY)).getAllByText(DAILY_RATE).length).toBeGreaterThan(0)
  })

  it('corrects a legacy شفتات/hourly unit on an amendment that names no rate (E2E-011)', async () => {
    const legacyShifts = { ...suction, attendance_type: 'شفتات', pay_rate_kind: 'hourly' as const }
    serveSeededState()
    serve('GET', CONTRACTS_PATH, { body: listOf([packing, legacyShifts]) })
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      body: { closed: closedDaily, successor: successorDaily, warnings: [] },
    })

    mount(`?person=${ZAID}`)
    await seededRows()
    expect(within(row(C_DAILY)).getByText(/وحدة قديمة/)).toBeTruthy()

    openAmend(C_DAILY)
    expect(screen.getByText('يُصحَّح العقد مع هذا التعديل')).toBeTruthy()
    setControl(/تاريخ المذكرة/, MEMO_DATE)
    setControl(/السبب/, 'تصحيح وحدة أجر عقد شفتات')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    const [amend] = await waitFor(() => {
      const posts = callsTo('POST', /\/amend$/)
      if (posts.length === 0) throw new Error('the amendment sent nothing')
      return posts
    })
    // The server checks the MERGED successor: an inherited `hourly` is
    // `pay_rate_kind_mismatch`, so the ruled unit must travel even with no new rate.
    expect(bodyOf(amend).changes).toEqual({ pay_rate_kind: 'monthly' })
  })

  it('shows the 422 reasons that no box on the form can carry (E2E-011)', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      status: 422,
      body: {
        code: 'ValidationFailed',
        message_ar: 'فشل التحقق من صحة الطلب',
        message_en: 'an amendment must change something',
        details: {
          fields: [{
            path: 'changes',
            code: 'custom',
            message_ar: 'لم يتغيّر شيء في العقد',
            message_en: 'an amendment must change something; name at least one field',
          }],
        },
        trace_id: '01TRACE000000000000000E33',
      },
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)
    setControl(/السبب/, 'بلا تغيير')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    await waitFor(() => expect(screen.getByText('لم يتغيّر شيء في العقد')).toBeTruthy())
  })

  it('binds a proposed-period refusal to the effective-date field', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), {
      status: 409,
      body: PROPOSED_PERIOD_AMENDMENT,
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)
    setControl(/ريت أجر الموظف/, AMENDED_DAILY_RATE)
    setControl(/السبب/, 'تعديل داخل شهر مقترح للإقفال')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    const effectiveDate = await waitFor(() => {
      const field = control(/أول يوم|تاريخ السريان/)
      expect(field.getAttribute('aria-invalid')).toBe('true')
      return field
    })
    const describedBy = effectiveDate.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy ?? '')?.textContent).toBe(PROPOSED_PERIOD_AMENDMENT.message_ar)
    expect(screen.getAllByText(PROPOSED_PERIOD_AMENDMENT.message_ar)).toHaveLength(1)
    expect(within(row(C_DAILY)).getAllByText(DAILY_RATE).length).toBeGreaterThan(0)
  })

  it('renders the closed row and its successor sharing zero days', async () => {
    serveSeededState()
    let amended = false
    serve('GET', CONTRACTS_PATH, () => ({
      body: listOf(amended ? [packing, successorDaily] : [packing, suction]),
    }))
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/amend$`), () => {
      amended = true
      return { body: { closed: closedDaily, successor: successorDaily, warnings: [] } }
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAmend(C_DAILY)
    setControl(/تاريخ المذكرة/, MEMO_DATE)
    setControl(/ريت أجر الموظف/, AMENDED_DAILY_RATE)
    setControl(/السبب/, 'مذكرة رفع أجر يومي مؤرخة 29-4')
    clickButton(/اعتماد التعديل|حفظ التعديل|تثبيت التعديل/)

    // gate §3.3's third clause, on the values the screen was actually handed.
    // `ContractAmendResult` returns BOTH rows from one transaction for exactly this
    // reason — so E-3 can render the split without a second read, which an
    // as-of-today re-read could not give it: the predecessor is not live today.
    const successor = await waitFor(() => row(C_SUCCESSOR))
    expect(within(successor).getAllByText(AMENDED_DAILY_RATE).length).toBeGreaterThan(0)

    // The predecessor is still named, and still at the rate it was. April was worked
    // and paid at 25; a screen that shows only the successor has answered "what is he
    // on now" in place of "what was he paid for the month in question".
    const text = document.body.textContent ?? ''
    expect(text, 'the amended-away contract is no longer identified').toContain(CONTRACT_LABELS.get(C_DAILY)!)
    expect(screen.queryByText(C_DAILY)).toBeNull()
    expect(text, 'the amended-away rate has disappeared from the screen').toContain(DAILY_RATE)

    // `[from, to)`: the predecessor closes AT 30/04 and the successor opens ON 30/04,
    // so 04-29 resolves the old rate, 04-30 the new, and the two rows share zero days.
    // The screen's own date convention is `fmtDate` — dd/MM/yyyy — as every other
    // dated cell on it renders.
    expect(text, 'the boundary date the two rows share is not on screen').toContain('30/04/2026')
    expect(within(successor).getAllByText(/30\/04\/2026/).length).toBeGreaterThan(0)
  })
})

describe('correcting a device work code', () => {
  it('requires a reason and submits the trimmed code and reason to the correction endpoint', async () => {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me(\?|$)/, {
      body: { permissions: ['identity.person.read', 'identity.contract.read', 'identity.contract.amend'] },
    })
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/device-work-code/correct$`), {
      body: {
        kind: 'device_work_code_correction',
        before: { ...suction, device_work_code: null },
        corrected: { ...suction, device_work_code: 'CEM-WORK-07' },
        reprocessing: { candidates: 0, attributed: 0, attributed_by_step: {}, protected: 0, pending: 0 },
      },
    })
    mount(`?person=${ZAID}`)
    await seededRows()

    fireEvent.click(within(row(C_DAILY)).getByTestId(TESTIDS.e3.correctDeviceWorkCode))
    const dialog = within(screen.getByTestId(TESTIDS.e3.correctDeviceWorkCodeDialog))
    expect(dialog.getByText(/تصحيح إداري موثّق على العقد نفسه/)).toBeTruthy()
    fireEvent.change(dialog.getByTestId(TESTIDS.e3.correctDeviceWorkCodeValue), {
      target: { value: '  CEM-WORK-07  ' },
    })
    fireEvent.click(dialog.getByTestId(TESTIDS.e3.submitDeviceWorkCodeCorrection))
    expect(dialog.getByText(/سبب التصحيح مطلوب/)).toBeTruthy()
    expect(callsTo('POST', /device-work-code\/correct$/)).toHaveLength(0)

    fireEvent.change(dialog.getByTestId(TESTIDS.e3.correctDeviceWorkCodeReason), {
      target: { value: '  تصحيح الرمز حسب سجل الموقع  ' },
    })
    fireEvent.click(dialog.getByTestId(TESTIDS.e3.submitDeviceWorkCodeCorrection))
    const [correction] = await waitFor(() => {
      const posts = callsTo('POST', /device-work-code\/correct$/)
      if (!posts.length) throw new Error('the correction request was not sent')
      return posts
    })
    expect(correction?.url).toBe(`/api/contracts/${C_DAILY}/device-work-code/correct`)
    expect(bodyOf(correction)).toEqual({
      device_work_code: 'CEM-WORK-07',
      reason: 'تصحيح الرمز حسب سجل الموقع',
    })
    await waitFor(() => expect(screen.queryByTestId(TESTIDS.e3.correctDeviceWorkCodeDialog)).toBeNull())
  })

  it('shows the previous and new codes, actor, time and reason in the contract history', async () => {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me(\?|$)/, {
      body: { permissions: ['identity.person.read', 'identity.contract.read'] },
    })
    serve('GET', DEVICE_WORK_CODE_HISTORY_PATH, {
      body: {
        rows: [{
          audit_id: 'AUD-WCODE-1',
          previous_code: null,
          new_code: 'CEM-WORK-07',
          actor_id: 'USER-HR-1',
          actor_display_name: 'مسؤول الموارد البشرية',
          corrected_at: '2026-09-15T09:00:00.000Z',
          reason: 'تصحيح الرمز حسب سجل الموقع',
        }],
      },
    })
    mount(`?person=${ZAID}`)
    await seededRows()

    fireEvent.click(within(row(C_DAILY)).getByTestId(TESTIDS.e3.deviceWorkCodeHistory))
    const history = within(screen.getByTestId(TESTIDS.e3.deviceWorkCodeHistoryDialog))
    await waitFor(() => expect(history.getByText('تصحيح الرمز حسب سجل الموقع')).toBeTruthy())
    expect(history.getByText(/مسؤول الموارد البشرية/)).toBeTruthy()
    expect(history.getByText('الرمز السابق:')).toBeTruthy()
    expect(history.getByText('الرمز الجديد:')).toBeTruthy()
    expect(history.getByText('CEM-WORK-07')).toBeTruthy()
    expect(callsTo('GET', DEVICE_WORK_CODE_HISTORY_PATH)).toHaveLength(1)
  })
})

// ── the primary contract, and closing one (PRD-INV-20 · INV-10 · PD-39) ─────

describe('the primary contract and closing one', () => {
  it('moves the primary through POST /contracts/{id}/set-primary and re-reads the list', async () => {
    serveSeededState()
    let moved = false
    serve('GET', CONTRACTS_PATH, () => ({
      body: listOf(
        moved
          ? [{ ...packing, is_primary: false }, { ...suction, is_primary: true }]
          : [packing, suction],
      ),
    }))
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/set-primary$`), () => {
      moved = true
      return { body: { ...suction, is_primary: true } }
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    const [star] = within(row(C_DAILY)).queryAllByRole('button', { name: /أساسي/ })
    expect(star, 'the row offers no way to make this contract the primary one').toBeTruthy()
    fireEvent.click(star!)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/set-primary$/)
      if (posts.length === 0) throw new Error('the primary toggle sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/contracts/${C_DAILY}/set-primary`)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // `employment_contract_one_primary` allows exactly one, and `person.
    // primary_contract_id` mirrors it. The list is the source of truth, so the
    // mutation invalidates it rather than flipping a local `useState` — otherwise the
    // star on screen and the contract phase 5 deducts social security from are two
    // different answers to the same question.
    await waitFor(() =>
      expect(
        within(row(C_DAILY)).queryAllByRole('button', { name: /أساسي/ })[0]
          ?.getAttribute('aria-pressed'),
      ).toBe('true'),
    )
    expect(
      within(row(C_MONTHLY)).queryAllByRole('button', { name: /أساسي/ })[0]
        ?.getAttribute('aria-pressed'),
      'two contracts are showing as primary at once',
    ).toBe('false')
  })

  it('closes a contract with a dated effective_to and a reason CODE, and deletes nothing', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_DAILY}/close$`), {
      body: { ...suction, effective_to: '2026-07-01', status: 'ended', closed_reason_code_id: RC_CLOSURE },
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openClose(C_DAILY)
    setControl(/تاريخ الإغلاق|أول يوم/, '2026-07-01')
    setControl(/السبب/, RC_CLOSURE)
    clickButton(/تأكيد/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/close$/)
      if (posts.length === 0) throw new Error('the close dialogue sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/contracts/${C_DAILY}/close`)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    const body = bodyOf(post)
    // PD-39: `effective_to` is the FIRST DAY THE CONTRACT IS NOT LIVE. A7's «gone by
    // July» is 2026-07-01 and not 2026-06-30 — the two read the same in English and
    // differ by a day of the man's June pay in a half-open schema.
    expect(body.effective_to).toBe('2026-07-01')
    // The reason is a `reason_code` row and not free text, so offboarding reasons stay
    // countable across two hundred exceptions (INV-8, migration 0004's own comment).
    expect(
      REASON_CODE_IDS,
      'the close sent free text where a reason code belongs',
    ).toContain(body.reason_code_id)

    // INV-10: no hard delete anywhere. The application role has no DELETE grant on
    // business tables, and a screen whose "end contract" button issues one is a
    // screen that will one day appear to work against a database that refuses.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'E-3 issued a DELETE; a closed contract is a dated row, not a missing one',
    ).toHaveLength(0)
  })
})

// ── recurring allowances (E2E-R02-003) ──────────────────────────────────────
//
// The customer's recurring allowance (Run 02: a general 50/50/50/0 and a personal 50)
// must be captured on E-3 WITHOUT being folded into the basic rate. It is a separate
// effective-dated `contract_allowance` row (0513/PD-371), created after the contract
// exists, and amended with the same close-plus-successor + reason pattern as the contract.

type ApiAllowanceRow = {
  id: string
  employment_contract_id: string
  allowance_type_id: string | null
  scope: 'general' | 'personal' | 'purpose' | 'bonus'
  amount: string
  valid_from: string
  valid_to: string | null
  note: string | null
  created_by: string | null
  created_at: string
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
}

function allowanceRow(over: Partial<ApiAllowanceRow> & { id: string }): ApiAllowanceRow {
  return {
    employment_contract_id: C_MONTHLY,
    allowance_type_id: null,
    scope: 'general',
    amount: '50.0000',
    valid_from: '2026-01-01',
    valid_to: null,
    note: null,
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    voided_at: null,
    voided_by: null,
    void_reason: null,
    ...over,
  }
}

function openAllowances(contractId: string) {
  fireEvent.click(within(row(contractId)).getByTestId(TESTIDS.e3.allowances))
}

function setField(testid: string, value: string) {
  fireEvent.change(screen.getByTestId(testid), { target: { value } })
}

describe('E2E-R02-003 · E-3 captures, amends and ends a contract’s recurring allowance', () => {
  it('shows a contract’s live allowances on its row, beside the rate', async () => {
    serveSeededState()
    serve('GET', ALLOWANCES_PATH, {
      body: { rows: [allowanceRow({ id: 'CALW-1' })], total_row_count: 1 },
    })
    mount(`?person=${ZAID}`)
    await seededRows()

    await waitFor(() =>
      expect(within(row(C_MONTHLY)).getByText(/بدل عام/)).toBeTruthy(),
    )
    // The amount stays the string the server sent (INV-5) and is NOT folded into the rate.
    expect(within(row(C_MONTHLY)).getByText('50.0000')).toBeTruthy()
  })

  it('creates the allowance beside a NEW contract from the add dialog', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/persons/${ZAID}/contracts$`), {
      status: 201,
      body: { contract: third, warnings: [] },
    })
    serve('POST', new RegExp(`^/api/contracts/${C_THIRD}/allowances$`), {
      status: 201,
      body: allowanceRow({ id: 'CALW-NEW', employment_contract_id: C_THIRD, amount: '60.0000' }),
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAdd()
    await fillThirdContract({ department: PACKING })
    fireEvent.click(screen.getByTestId(TESTIDS.e3.addAllowanceToggle))
    setField(TESTIDS.e3.addAllowanceAmount, '60.0000')
    setField(TESTIDS.e3.addAllowanceReason, 'بدل عام على العقد الجديد')
    clickButton(/تثبيت العقد/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/api\/contracts\/[^/]+\/allowances$/)
      if (posts.length === 0) throw new Error('the add dialog sent no allowance')
      return posts
    })
    expect(post?.url).toBe(`/api/contracts/${C_THIRD}/allowances`)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
    const body = bodyOf(post)
    expect(body.scope).toBe('general')
    expect(body.amount).toBe('60.0000')
    // The allowance lives inside the contract's own window.
    expect(body.valid_from).toBe(third.effective_from)
    expect(body.reason).toBe('بدل عام على العقد الجديد')
  })

  it('adds an allowance from the contract’s allowance manager', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/contracts/${C_MONTHLY}/allowances$`), {
      status: 201,
      body: allowanceRow({ id: 'CALW-2', scope: 'personal' }),
    })

    mount(`?person=${ZAID}`)
    await seededRows()

    openAllowances(C_MONTHLY)
    clickButton(/إضافة بدل/)
    // The scope is the model's own §2.8 vocabulary; the operator picks the type.
    const scope = screen.getByTestId(TESTIDS.e3.allowanceScope) as HTMLSelectElement
    expect([...scope.options].map((option) => option.value)).toEqual(['general', 'personal', 'purpose'])
    setField(TESTIDS.e3.allowanceScope, 'personal')
    setField(TESTIDS.e3.allowanceAmount, '50.0000')
    setField(TESTIDS.e3.allowanceFrom, '2026-01-01')
    setField(TESTIDS.e3.allowanceReason, 'بدل شخصي متكرر')
    clickButton(/حفظ البدل/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', new RegExp(`^/api/contracts/${C_MONTHLY}/allowances$`))
      if (posts.length === 0) throw new Error('the allowance manager sent nothing')
      return posts
    })
    const body = bodyOf(post)
    expect(body.scope).toBe('personal')
    expect(body.amount).toBe('50.0000')
    expect(body.valid_from).toBe('2026-01-01')
    expect(body.reason).toBe('بدل شخصي متكرر')
  })

  it('amends an allowance with an effective date: close plus successor (DD-9)', async () => {
    serveSeededState()
    serve('GET', ALLOWANCES_PATH, {
      body: { rows: [allowanceRow({ id: 'CALW-1' })], total_row_count: 1 },
    })
    serve('POST', new RegExp(`^/api/contracts/${C_MONTHLY}/allowances/CALW-1/amend$`), {
      status: 201,
      body: {
        closed: allowanceRow({ id: 'CALW-1', valid_to: '2026-05-30' }),
        successor: allowanceRow({ id: 'CALW-1B', amount: '75.0000', valid_from: '2026-05-30' }),
      },
    })

    mount(`?person=${ZAID}`)
    await seededRows()
    openAllowances(C_MONTHLY)

    const dialog = screen.getByTestId(TESTIDS.e3.allowancesDialog)
    await waitFor(() => within(dialog).getByTestId(TESTIDS.e3.allowanceAmend))
    fireEvent.click(within(dialog).getByTestId(TESTIDS.e3.allowanceAmend))

    setField(TESTIDS.e3.allowanceAmendMemoDate, '2026-05-29')
    setField(TESTIDS.e3.allowanceAmendAmount, '75.0000')
    setField(TESTIDS.e3.allowanceAmendReason, 'رفع البدل العام')
    clickButton(/اعتماد/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/allowances\/CALW-1\/amend$/)
      if (posts.length === 0) throw new Error('the allowance amendment sent nothing')
      return posts
    })
    const body = bodyOf(post)
    // DD-9: the memo day is paid at the OLD amount, so the new one starts the day after.
    expect(body.effective_from).toBe('2026-05-30')
    expect(body.changes).toEqual({ amount: '75.0000' })
    expect(body.reason).toBe('رفع البدل العام')
  })

  it('ends an allowance at the first day it is NOT live (PD-39)', async () => {
    serveSeededState()
    serve('GET', ALLOWANCES_PATH, {
      body: { rows: [allowanceRow({ id: 'CALW-1' })], total_row_count: 1 },
    })
    serve('POST', new RegExp(`^/api/contracts/${C_MONTHLY}/allowances/CALW-1/end$`), {
      status: 201,
      body: allowanceRow({ id: 'CALW-1', valid_to: '2026-04-01' }),
    })

    mount(`?person=${ZAID}`)
    await seededRows()
    openAllowances(C_MONTHLY)

    const dialog = screen.getByTestId(TESTIDS.e3.allowancesDialog)
    await waitFor(() => within(dialog).getByTestId(TESTIDS.e3.allowanceEnd))
    fireEvent.click(within(dialog).getByTestId(TESTIDS.e3.allowanceEnd))

    setField(TESTIDS.e3.allowanceEndDate, '2026-04-01')
    setField(TESTIDS.e3.allowanceEndReason, 'إيقاف البدل')
    clickButton(/تأكيد الإنهاء/)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/allowances\/CALW-1\/end$/)
      if (posts.length === 0) throw new Error('the allowance end sent nothing')
      return posts
    })
    expect(bodyOf(post).effective_to).toBe('2026-04-01')
  })

  it('voids a mis-keyed allowance through the reasoned confirmation dialog', async () => {
    serveSeededState()
    serve('GET', ALLOWANCES_PATH, {
      body: { rows: [allowanceRow({ id: 'CALW-1' })], total_row_count: 1 },
    })
    serve('POST', new RegExp('^/api/contracts/' + C_MONTHLY + '/allowances/CALW-1/void$'), {
      status: 201,
      body: allowanceRow({
        id: 'CALW-1',
        voided_at: '2026-09-15T09:00:00.000Z',
        voided_by: 'QA-HR',
        void_reason: 'أُدخل البدل على العقد الخطأ',
      }),
    })

    mount('?person=' + ZAID)
    await seededRows()
    openAllowances(C_MONTHLY)

    const manager = screen.getByTestId(TESTIDS.e3.allowancesDialog)
    await waitFor(() => within(manager).getByTestId(TESTIDS.e3.allowanceVoid))
    fireEvent.click(within(manager).getByTestId(TESTIDS.e3.allowanceVoid))
    const confirmDialog = screen.getByTestId(TESTIDS.e3.allowanceVoidDialog)
    fireEvent.change(within(confirmDialog).getByTestId(TESTIDS.e3.allowanceVoidReason), {
      target: { value: 'أُدخل البدل على العقد الخطأ' },
    })
    fireEvent.click(within(confirmDialog).getByTestId(TESTIDS.e3.confirmAllowanceVoid))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/allowances\/CALW-1\/void$/)
      if (!posts.length) throw new Error('the allowance void action sent nothing')
      return posts
    })
    expect(bodyOf(post).reason).toBe('أُدخل البدل على العقد الخطأ')
  })
})

// ── PD-673 R9 / study §12.0b: the per-contract exempt verdict and its remediation list ──
//
// OD-6: a person flagged `fingerprint_exempt` whose contract is يوميات/hourly, or monthly
// under a non-fixed policy, is a CONFIGURATION CONFLICT — attendance-based in fact, and a
// data fault for HR to correct, never a business case. §12.0b splits that into a WRITE-time
// refusal (E-2/E-3) and a DETECT list; these are the DETECT half as E-3 shows it. The
// verdict column and the list are asserted SEPARATELY on purpose: the column is how a row
// explains itself, the list is how the remediation is worked through, and a screen that
// only had the list would leave a passing contract looking like an unexamined one.
describe('PD-673 R9 · E-3 shows the per-contract exempt verdict', () => {
  const EXEMPT_CONFLICTS_PATH = /^\/api\/contracts\/exempt-conflicts(\?|$)/
  const ME_PATH = /^\/api\/auth\/me(\?|$)/

  /**
   * `GET /contracts/exempt-conflicts?on=` exactly as `ContractController.exemptConflicts`
   * returns it: the date asked about, the rows, and the SERVER's own `total_row_count`
   * (a data-quality report, not a paged table — `exemptConflictListResponseSchema`).
   */
  function conflictsBody(reason: 'pay_not_monthly' | 'policy_not_fixed' | 'policy_missing_on_date') {
    return {
      on: isoToday(),
      rows: [
        {
          person_id: ZAID,
          person_name_ar: 'زيد العطية',
          master_job_number: '80042',
          employment_contract_id: C_DAILY,
          pay_rate_kind: 'daily',
          reason,
          effective_from: '2026-07-01',
          effective_to: null,
        },
      ],
      total_row_count: 1,
    }
  }

  function serveHrSession() {
    serve('GET', ME_PATH, { body: { permissions: ['identity.person.read', 'identity.contract.read'] } })
  }

  it('marks the conflicting contract row and leaves a passing contract unmarked', async () => {
    serveSeededState()
    serveHrSession()
    serve('GET', EXEMPT_CONFLICTS_PATH, { body: conflictsBody('pay_not_monthly') })
    mount(`?person=${ZAID}`)

    // The verdict is the row's own answer to «exempt or attendance-based?».
    // RED PROOF: the «الإعفاء من البصمة» column's `render` is the only place
    // `conflictByContract` is read; delete the column and this fails on the missing
    // `e3-exempt-verdict` testid.
    const verdict = await screen.findByTestId('e3-exempt-verdict')
    expect(verdict.textContent ?? '').toContain('تعارض إعداد')
    // The reason is chosen by CODE, in the plan's plain Arabic.
    expect(verdict.textContent ?? '').toContain('الأجر ليس شهريًا')

    // Exactly ONE row is marked: `packing` is monthly and passes, so it carries the
    // column's empty marker. A verdict on every row would make the exception unreadable.
    expect(screen.getAllByTestId('e3-exempt-verdict')).toHaveLength(1)
  })

  it('renders the remediation list with the reason in Arabic and no internal references', async () => {
    serveSeededState()
    serveHrSession()
    serve('GET', EXEMPT_CONFLICTS_PATH, { body: conflictsBody('policy_not_fixed') })
    mount(`?person=${ZAID}`)

    // RED PROOF: the conflicts `<ul>` is `TESTIDS.e3.exemptConflicts`; remove the card
    // and this fails on the missing `e3-exempt-conflicts` testid.
    const list = await screen.findByTestId('e3-exempt-conflicts')
    const text = list.textContent ?? ''
    expect(text).toContain('تعارض إعداد')
    expect(text).toContain('سياسة الإعفاء ليست راتبًا ثابتًا')
    // The pay-rate LABEL, never the contract id: a ULID on screen is unreadable.
    expect(text).not.toContain(C_DAILY)
    // Rendered text carries no enum key and no internal reference.
    expect(text).not.toContain('policy_not_fixed')
    expect(text).not.toContain('PD-673')
  })

  it('says plainly that there is no conflict rather than showing an empty table', async () => {
    serveSeededState()
    serveHrSession()
    serve('GET', EXEMPT_CONFLICTS_PATH, { body: { on: isoToday(), rows: [], total_row_count: 0 } })
    mount(`?person=${ZAID}`)

    // RED PROOF: the empty branch is `personConflicts.length === 0` rendering
    // `TESTIDS.e3.exemptConflictsEmpty`.
    await screen.findByTestId('e3-exempt-conflicts-empty')
    expect(screen.queryByTestId('e3-exempt-conflicts')).toBeNull()
  })

  it('asks the server for the verdict on the date the list is showing', async () => {
    serveSeededState()
    serveHrSession()
    serve('GET', EXEMPT_CONFLICTS_PATH, { body: conflictsBody('pay_not_monthly') })
    mount(`?person=${ZAID}`)
    await screen.findByTestId('e3-exempt-conflicts')

    // The verdict is DATED (§12.0), so the date is a real parameter and is always sent —
    // a badge and its contract describing two different days is two answers to one question.
    const [call] = calls.filter((c) => c.method === 'GET' && EXEMPT_CONFLICTS_PATH.test(c.url))
    expect(call?.url).toContain(`on=${isoToday()}`)
  })

  it('does not fetch the list without identity.contract.read', async () => {
    serveSeededState()
    serve('GET', ME_PATH, { body: { permissions: ['identity.person.read'] } })
    mount(`?person=${ZAID}`)

    // The list is `identity.contract.read`. A screen that fires a query the caller cannot
    // answer is a 403 in the console and nothing on the page.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && CONTRACTS_PATH.test(c.url)).length).toBeGreaterThan(0),
    )
    expect(calls.filter((c) => c.method === 'GET' && EXEMPT_CONFLICTS_PATH.test(c.url))).toHaveLength(0)
    expect(screen.queryByTestId('e3-exempt-conflicts')).toBeNull()
  })
})
