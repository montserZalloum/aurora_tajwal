import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersonListRow, PersonRow, SiteRow } from '@tajwal/contracts'
import E01EmployeeList from '../../src/pages/employee/E01EmployeeList'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { EMPLOYEES } from '@tajwal/seed-data'

/**
 * E-1 «سجل الموظفين» against the real API (spec §5, task P1-T15).
 *
 * Automates gate.md §3 check 1 in full — *"log in as HR: E-1 lists 240 + the
 * witnesses with the footer row count; press F3, type 82308 → حسام's file opens;
 * type the merged number of a seeded merge → the survivor opens with the «مدموج»
 * badge"* — plus the three clauses spec §5 adds for this screen: `usePersons`, the
 * F3 focus that is KEPT, and the «موقف فقط» filter that is REMOVED until phase 5
 * behind a `Callout` that says why. What is left for a human at the gate is
 * confirming it against a running server, not discovering whether it works.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `EMPLOYEES`, `employeeByJobNo`, `siteById` and `TAGS`
 * constants through `src/data`, so every assertion below about API data fails —
 * that is the point.
 *
 * Written red by the orchestrator before the implementer brief (ORCHESTRATION §1);
 * made green by P1-T15 (`app/src/api/identity.ts` + `E01EmployeeList.tsx`).
 *
 * Three deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is
 *   not installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and
 *   the five p0 page specs already share a working fetch-stub pattern. One
 *   convention beats two.
 *
 *   Nothing here imports `app/src/api/identity.ts`. That module does not exist yet —
 *   the wiring lane creates it — and a spec that cannot compile is not a red test,
 *   it is a broken build. The page is imported, `fetch` is stubbed, and what the
 *   screen asks the server for is read off the stub.
 *
 *   Every mocked payload is the shape the server really sends, taken from the landed
 *   code rather than invented: rows are `PersonListRow` exactly as `searchPersons()`
 *   maps them (`kernel/identity/search.ts`) inside the `{rows, total_row_count,
 *   totals}` envelope (`platform/http/pagination.ts`), the F3 lookup is `PersonRow`
 *   as `PersonController.byJobNumber` returns it, and `GET /api/sites` is `SiteRow`
 *   as `SiteController.list` returns it. The types are imported from
 *   `@tajwal/contracts` — the same file the API validates against — so a fixture
 *   that drifts from the wire fails to compile instead of teaching the wiring lane
 *   to write a client for an API that does not exist.
 *
 * E-1 is a read-only register: it mutates nothing, so there is no `Idempotency-Key`
 * and no PD-44 reason prompt to assert here. Both belong to E-3/E-5.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E1 = screenDef('E-1')
const E2 = screenDef('E-2')

// ── the fixture: the witnesses, as the API returns them ─────────────────────
//
// spec §6 seeds 240 persons plus the ten corpus witnesses, and gate.md §3.1 walks
// E-1 over exactly those. The people below are the seeded witnesses, keyed and
// numbered as `api/db/seed/p1/witness-persons.ts` writes them, because a spec whose
// fixture is invented cannot be checked against the running system at the gate.

/**
 * Ids the seed produces are `sha256('tajwal-seed:<namespace>:<key>')` truncated to 26
 * characters (`api/db/seed/ids.ts`) — opaque, and deliberately so. They are shaped
 * like that here for one reason: an id is a join key, never a label, and nothing on
 * this screen may print one at a human.
 */
const seedIdLike = (tag: string) => tag.padEnd(26, '0')

const HUSSAM = seedIdLike('person-a1-hussam')
const ZAID = seedIdLike('person-a3-zaid')
const CROSS_SITE = seedIdLike('person-a4-worker1')
const AMMOUSH_ONE = seedIdLike('person-a5-ammoush1')
const AMMOUSH_TWO = seedIdLike('person-a5-ammoush2')
const SURVIVOR = seedIdLike('person-a6-survivor')
const MERGED_SHELL = seedIdLike('person-a6-merged')
const UNNUMBERED = seedIdLike('person-e7-draft')

const SITE_CEM = seedIdLike('site-cem')
const SITE_JPMC = seedIdLike('site-jpmc')
const SITE_SHD = seedIdLike('site-shd')

/** `A1_JOB_NUMBER` in `api/db/seed/p1/witnesses.ts`, and the number in gate.md §3.1. */
const HUSSAM_JOB_NUMBER = '82308'
/** The number on the client's paperwork for a man whose file was merged away (A6). */
const MERGED_JOB_NUMBER = '82461'
const SURVIVOR_JOB_NUMBER = '82460'

/**
 * `national_id` is NOT a member of `PersonListRow` — the list projection does not
 * carry it (`kernel/identity/search.ts` selects five columns and three aggregates).
 * The server still matches on it EXACTLY (`p.national_id = $1`), which is the whole
 * point of the search box: it finds a man by a number the browser has never been
 * told. This map models the server's side of that, and nothing else — no assertion
 * below may read a national id out of the page.
 */
const NATIONAL_IDS: Record<string, string> = {
  [HUSSAM]: '9990000001',
  [ZAID]: '9990000003',
  [CROSS_SITE]: '9990000010',
  [AMMOUSH_ONE]: '9990000020',
  [AMMOUSH_TWO]: '9990000021',
}

const hussam: PersonListRow = {
  id: HUSSAM,
  master_job_number: HUSSAM_JOB_NUMBER,
  name_ar: 'حسام الزغبي',
  status: 'active',
  sites: [SITE_CEM],
  attendance_types: ['شهري'],
  tags: ['01JTAGEXEMPT0000000000000001'],
  merged: false,
}

/** A3: monthly in التعبئة and daily in الشافطة, both live on the same day, one man. */
const zaid: PersonListRow = {
  id: ZAID,
  master_job_number: '82402',
  name_ar: 'زيد المشاقبة',
  status: 'active',
  sites: [SITE_CEM],
  attendance_types: ['شهري', 'يوميات'],
  tags: [],
  merged: false,
}

/** A4: billed at Cementra, paid from the Phosphate site — two sites, one person. */
const crossSite: PersonListRow = {
  id: CROSS_SITE,
  master_job_number: '82410',
  name_ar: 'م. عامل 1',
  status: 'active',
  sites: [SITE_CEM, SITE_JPMC],
  attendance_types: ['شهري', 'يوميات'],
  tags: [],
  merged: false,
}

/**
 * A5, both halves of it. ONE name string, two men, two job numbers, two national
 * ids — and both hold a live contract, because the other half of the case is that a
 * name-keyed join made the second row invisible to the totals.
 */
const ammoushOne: PersonListRow = {
  id: AMMOUSH_ONE,
  master_job_number: '82420',
  name_ar: 'سامي العموش',
  status: 'active',
  sites: [SITE_CEM],
  attendance_types: ['شهري'],
  tags: [],
  merged: false,
}

const ammoushTwo: PersonListRow = { ...ammoushOne, id: AMMOUSH_TWO, master_job_number: '82421' }

/** The A6 spelling-variant duplicate, after E-5 merged it into the survivor. */
const survivor: PersonListRow = {
  id: SURVIVOR,
  master_job_number: SURVIVOR_JOB_NUMBER,
  name_ar: 'محمود عوض العتيبي',
  status: 'active',
  sites: [SITE_SHD],
  attendance_types: ['مقطوع'],
  tags: ['01JTAGNIGHT000000000000000001'],
  merged: false,
}

/**
 * `PersonListRow.merged` is `merged_into_person_id !== null` (`search.ts`): the row
 * IS the shell somebody was merged into another file. `PersonRow.merged` is set when
 * the LOOKUP followed the redirect to get here. Different derivations, one meaning
 * for the reader — *what you are holding is not this file's number any more* — and
 * one badge, «مدموج».
 */
const mergedShell: PersonListRow = {
  id: MERGED_SHELL,
  master_job_number: MERGED_JOB_NUMBER,
  name_ar: 'محمود عوض العتيبى',
  status: 'archived',
  sites: [SITE_SHD],
  attendance_types: ['مقطوع'],
  tags: [],
  merged: true,
}

/**
 * FR-EMP-8: a person created by field onboarding (E-7) has no master job number
 * until HR approves him — `master_job_number` is `string | null` in the contract and
 * NULL in the column. He is excluded by default (`p.status <> 'draft'`) and included
 * by `include_drafts=true`, and when he is included he is still a row.
 */
const unnumbered: PersonListRow = {
  id: UNNUMBERED,
  master_job_number: null,
  name_ar: 'مراد الشوابكة',
  status: 'draft',
  sites: [SITE_SHD],
  attendance_types: [],
  tags: [],
  merged: false,
}

const WORKFORCE: PersonListRow[] = [hussam, zaid, crossSite, ammoushOne, ammoushTwo, survivor]

/**
 * The seeded population `spec.md` §7 sizes at 1,106 persons. Every list response
 * below states it, whatever it puts in `rows` — that gap is the assertion INV-9 is
 * about.
 */
const WHOLE_SET = 1106

/** The envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = (rows: unknown[], totalRowCount = rows.length) => ({
  rows,
  total_row_count: totalRowCount,
  totals: {},
})

/**
 * `GET /api/sites` — `SiteController.list`'s `SiteRow`. E-1 needs it because a
 * person row carries site IDs and nothing else: `array_agg(DISTINCT ec.site_id)`.
 * The names live here and only here.
 */
function siteRow(id: string, code: string, nameAr: string, tone: string): SiteRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    client_id: seedIdLike(`client-${code}`),
    code,
    name_ar: nameAr,
    name_en: null,
    geo_label: null,
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone,
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  }
}

const SITES: SiteRow[] = [
  siteRow(SITE_CEM, 'CEM', 'سمنترا', 'blue'),
  siteRow(SITE_JPMC, 'JPMC', 'الفوسفات — الشيدية', 'emerald'),
  siteRow(SITE_SHD, 'SHD', 'الشت داون (حشد موسمي)', 'red'),
]

/**
 * `PersonRow` as `PersonController.byJobNumber` returns it, projected for a SITE
 * SUPERVISOR rather than for HR. gate.md §3.1 logs in as HR and §3.2 logs in as
 * سامي العبادي, and only the second projection can prove anything about PD-26: the
 * national id arrives as the literal `'•••'` with its key named in `_masked`, and
 * `passport_no` — hidden rather than masked — is ABSENT, so the client cannot tell
 * «hidden from you» from «never recorded». Neither value is on the wire, which is
 * what makes «nothing in the page can un-mask it» a fact rather than a promise.
 */
function personRow(over: Partial<PersonRow> & { id: string; name_ar: string }): PersonRow {
  return {
    legal_entity_id: 'TAJWAL',
    master_job_number: null,
    name_en: null,
    national_id: '•••',
    nationality_id: seedIdLike('nationality-jo'),
    hire_date: '2026-05-01',
    birth_date: '•••',
    gender: 'male',
    status: 'active',
    ss_enrolled: true,
    ss_enrolled_from: null,
    ss_number: null,
    fingerprint_exempt: false,
    primary_contract_id: null,
    phone: null,
    notes: null,
    merged_into_person_id: null,
    merged: false,
    archived_at: null,
    created_at: '2026-05-01T00:00:00.000Z',
    _masked: { national_id: true, birth_date: true },
    ...over,
  }
}

const HUSSAM_FILE = personRow({
  id: HUSSAM,
  master_job_number: HUSSAM_JOB_NUMBER,
  name_ar: 'حسام الزغبي',
})

/**
 * The merge redirect, followed. `by-job-number/82461` answers with the SURVIVOR —
 * his id, his name, his number — carrying `merged: true` to say the lookup did not
 * land where the caller pointed it. FR-EMP-5: a merged job number is never a 404,
 * because it is printed on paper the client is still holding.
 */
const SURVIVOR_FILE = personRow({
  id: SURVIVOR,
  master_job_number: SURVIVOR_JOB_NUMBER,
  name_ar: 'محمود عوض العتيبي',
  merged: true,
})

/** `PersonService.byJobNumber` → `notFound()` → Nest's 404 in the error envelope. */
const NO_SUCH_JOB_NUMBER = {
  code: 'NotFound',
  message_ar: 'لا يوجد موظف يحمل هذا الرقم الوظيفي',
  message_en: 'person with master job number 99999 does not exist',
  details: {},
  trace_id: '01TRACE0000000000000000031',
}

const LIST_UNAVAILABLE = {
  code: 'ServiceUnavailable',
  message_ar: 'تعذّر تحميل سجل الموظفين',
  message_en: 'the person register could not be read',
  details: {},
  trace_id: '01TRACE0000000000000000032',
}

/** One prototype employee, to prove the fake register is gone rather than hidden. */
const PROTOTYPE = EMPLOYEES.filter((employee) => employee.nationalId !== '')[0]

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
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed
      // once, and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query
      // must not make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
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
          message_en: `e01.spec.tsx has no route for ${method} ${url}`,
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

const paramsOf = (url: string) => new URLSearchParams(url.split('?')[1] ?? '')

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

const listCalls = () => callsTo('GET', /^\/api\/persons(\?|$)/)

/**
 * The server's `q`, modelled from the SQL it actually runs (`search.ts`): job number
 * by PREFIX, national id EXACTLY, name by CONTAINS — three OR'ed clauses in a WHERE,
 * over rows already selected from `person`, and not one of them a JOIN. The national
 * id is matched against a value the row itself never carries, which is why the
 * browser cannot reproduce this filter and must not try (INV-8, case A5).
 */
function matchesQuery(row: PersonListRow, q: string): boolean {
  if (!q) return true
  return (
    (row.master_job_number ?? '').startsWith(q) ||
    NATIONAL_IDS[row.id] === q ||
    row.name_ar.includes(q)
  )
}

/**
 * The seeded starting state: the register answers, the site catalogue answers, and
 * the whole filtered set is 1,106 people however few of them fit on a page.
 */
function serveSeededState(population: PersonListRow[] = WORKFORCE, total = WHOLE_SET) {
  serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES) })
  serve('GET', /^\/api\/persons(\?|$)/, (match) => {
    const params = paramsOf(match.input)
    const rows = population.filter((row) => matchesQuery(row, params.get('q') ?? ''))
    return { body: listOf(rows, params.get('q') ? rows.length : total) }
  })
}

// ── mounting, and the affordances the approved layout already has ───────────

let location = ''

function LocationProbe() {
  const current = useLocation()
  location = `${current.pathname}${current.search}`
  return null
}

function mount() {
  location = ''
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E1.path]}>
        <LocationProbe />
        <E01EmployeeList screen={E1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The whole page as one line of text, for the assertions about what it declares. */
const pageText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

/**
 * A row is located by a string a human would point at — a name, a job number —
 * because that is what the reader has. `getAllByRole('row')` includes the header and
 * the totals row; neither carries a person's name.
 */
function rowFor(text: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(text))
  if (!row) {
    throw new Error(`E-1 shows no row for «${text}» — the register is not reading GET /api/persons`)
  }
  return row
}

/** DS-55's box. Found the way a user finds it: it is the one you search in. */
function searchBox(): HTMLInputElement {
  const boxes = [...screen.queryAllByRole('searchbox'), ...screen.queryAllByRole('textbox')]
  const found =
    boxes.find((box) => /بحث/.test(box.getAttribute('placeholder') ?? '')) ?? boxes[0]
  if (!found) throw new Error('E-1 has no search box — F3 (DS-55) has nothing to focus')
  return found as HTMLInputElement
}

function pressF3() {
  fireEvent.keyDown(document.body, { key: 'F3', code: 'F3' })
}

function typeSearch(value: string) {
  fireEvent.change(searchBox(), { target: { value } })
}

/**
 * Ask the box for the man. Enter is how a keyboard-first ERP screen submits (DS-55),
 * and the helper also clicks a submit affordance if the approved layout grows one,
 * so the tests below assert what reaches the server rather than the shape of the
 * gesture.
 */
function submitSearch() {
  const box = searchBox()
  fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' })
  const [go] = screen.queryAllByRole('button', { name: /^بحث|فتح الرقم|انتقال/ })
  if (go) fireEvent.click(go)
}

/**
 * Open whatever the screen put in front of the file. The approved layout previews a
 * selected person in a `Drawer` whose footer button is «فتح الملف الكامل» (PD-6:
 * that drawer stays); a wiring that routes straight to E-2 needs no second click.
 * Either way the assertion is on where the user ends up.
 */
function openFullFile() {
  const [open] = screen.queryAllByRole('button', { name: /الملف الكامل/ })
  if (open) fireEvent.click(open)
}

/** The toolbar select that offers the given option — the controls carry no label element. */
function filterOffering(optionText: RegExp): HTMLSelectElement {
  const found = screen
    .getAllByRole('combobox')
    .find((select) =>
      Array.from(select.querySelectorAll('option')).some((option) =>
        optionText.test(option.textContent ?? ''),
      ),
    )
  if (!found) throw new Error(`E-1 has no filter offering ${optionText}`)
  return found as HTMLSelectElement
}

// ── the register itself (spec §5 «usePersons(filters, page)») ───────────────

describe('the register comes from GET /api/persons', () => {
  it('asks the server for the workforce and renders the people it sent', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        listCalls().length,
        'E-1 never asked for GET /api/persons — it is still reading the module-level EMPLOYEES',
      ).toBeGreaterThan(0),
    )

    // The witnesses gate.md §3.1 walks, by the two things printed on their file:
    // the master job number and the name.
    const row = await waitFor(() => rowFor('حسام الزغبي'))
    expect(within(row).getByText(HUSSAM_JOB_NUMBER)).toBeTruthy()
    expect(rowFor('زيد المشاقبة')).toBeTruthy()
    expect(rowFor('م. عامل 1')).toBeTruthy()

    // FR-EMP-8: a person field onboarding created and HR has not approved is not a
    // member of the workforce this screen lists. The server already excludes him
    // (`p.status <> 'draft'`); the client must not switch that off to make the
    // register look fuller than the payroll it feeds.
    const first = paramsOf(listCalls()[0]?.url ?? '')
    expect(
      first.get('include_drafts'),
      'E-1 asked for draft persons without anybody asking for them (FR-EMP-8)',
    ).not.toBe('true')
  })

  it('has no trace of the prototype register left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback
    // rather than commenting it out, and E-1 is why the rule is worded that way: a
    // register that falls back on 240 generated people when a request fails shows an
    // HR officer a workforce that does not exist, in the same table, in the same
    // font, as the six people who do.
    expect(
      screen.queryAllByText(PROTOTYPE?.jobNo ?? '—'),
      'the prototype employees are still being rendered — the screen is reading EMPLOYEES',
    ).toHaveLength(0)
    expect(screen.queryAllByText(PROTOTYPE?.name ?? '—')).toHaveLength(0)
    expect(
      screen.getAllByRole('row').length,
      `${EMPLOYEES.length} prototype rows are still on screen; the server sent ${WORKFORCE.length}`,
    ).toBeLessThan(12)
  })

  it('states the count the server computed over the whole set, not the rows it drew', async () => {
    // INV-9, the reason this screen carries `refId="PRD-INV-9"` on its card. The
    // server evaluated 1,106 people and said so; two of them are in front of the
    // reader. `DataTable`'s own footer counts the rows it was handed and is a
    // primitive this task may not edit, so the server's number has to be declared by
    // the toolbar's «N من M موظف» or by `RowCount`'s «محسوب عن N …». A total that
    // does not say what it counted is how 42,368 JOD went missing behind a SUBTOTAL
    // over a filtered range (case L2).
    serveSeededState([hussam, zaid], WHOLE_SET)
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    expect(
      pageText(),
      'E-1 states no count that is the server\'s total_row_count',
    ).toMatch(/(محسوب عن|الإجمالي عن|من) (1,106|1106)/)
    // The prototype's headline number is 240 because `EMPLOYEES.length` is 240. If
    // it is still on screen, the screen is counting its own fixture.
    expect(pageText(), 'the register is still sizing itself from EMPLOYEES').not.toMatch(
      new RegExp(`من ${EMPLOYEES.length} موظف`),
    )
  })

  it('renders every status the API can send in Arabic, and never leaks the raw enum', async () => {
    // `person.status` is `draft | probation | active | suspended | archived`
    // (`PERSON_STATUSES`), not the four Arabic words the prototype's `Employee` type
    // uses. All five reach this list — `archived` arrives on every merged shell —
    // and none of them is a word to show an Arabic-speaking HR officer.
    const wide: PersonListRow[] = [
      { ...hussam, status: 'active' },
      { ...zaid, status: 'probation' },
      { ...crossSite, status: 'suspended' },
      { ...survivor, status: 'archived' },
      { ...unnumbered, status: 'draft' },
    ]
    serveSeededState(wide, wide.length)
    mount()

    await waitFor(() => rowFor('حسام الزغبي'))

    for (const status of ['draft', 'probation', 'active', 'suspended', 'archived']) {
      expect(
        screen.queryAllByText(new RegExp(status)),
        `«${status}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
    // The four the screen's own vocabulary already has words for. `draft` is left to
    // the wiring lane to name; what it may not do is print the English.
    expect(within(rowFor('حسام الزغبي')).getByText('نشط')).toBeTruthy()
    expect(within(rowFor('زيد المشاقبة')).getByText('تحت التجربة')).toBeTruthy()
    expect(within(rowFor('م. عامل 1')).getByText('موقوف')).toBeTruthy()
    expect(within(rowFor('محمود عوض العتيبي')).getByText('مؤرشف')).toBeTruthy()
  })

  it('renders the master job number as a monospace LTR string', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('حسام الزغبي'))
    const number = within(row).getByText(HUSSAM_JOB_NUMBER)
    // DS-11 / DS-51: a job number is a Latin code inside an Arabic page, and an
    // unisolated one reorders its own digits next to Arabic text. `.num` is what
    // carries that, whether it lands on the `<Code>` span or on the cell around it.
    expect(number.closest('.num'), 'the job number is not rendering through <Code>/.num').toBeTruthy()
  })

  it('gives a person with no master job number a row of his own', async () => {
    // FR-EMP-8 again, from the other side: `master_job_number` is NULL until HR
    // approves the onboarding, and `rowKey` cannot be the job number — two
    // unapproved people share the same NULL, React drops one of the two `<tr>`s, and
    // the man who disappears is the one nobody notices is missing (case A5's shape,
    // in the browser). The row is keyed by `person.id`, which every person has.
    serveSeededState([unnumbered, { ...unnumbered, id: seedIdLike('person-e7-draft2') }], 2)
    mount()

    await waitFor(() =>
      expect(
        screen.getAllByRole('row').filter((row) => (row.textContent ?? '').includes('مراد الشوابكة'))
          .length,
        'a person without a job number was dropped from the register',
      ).toBe(2),
    )
    // «null», «undefined» and «NaN» are all things a missing number renders as when
    // nobody decided what an empty cell looks like.
    expect(pageText()).not.toMatch(/null|undefined|NaN/)
  })
})

// ── the search box: INV-8 made visible (case A5) ────────────────────────────

describe('the search box', () => {
  it('sends the search to the server instead of filtering the page in the browser', async () => {
    // The clinching fixture: زيد is NOT on the first page, and the term is his
    // NATIONAL ID — a value `PersonListRow` deliberately does not carry (PD-26). A
    // browser filtering the rows it already has could not produce him under any
    // implementation, which is the point: the three matching rules (job number by
    // prefix, national id exactly, name by contains) live in one SQL WHERE clause
    // and are not reproducible client-side.
    serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES) })
    serve('GET', /^\/api\/persons(\?|$)/, (match) => {
      const q = paramsOf(match.input).get('q') ?? ''
      if (!q) return { body: listOf([hussam, crossSite], WHOLE_SET) }
      return { body: listOf(WORKFORCE.filter((row) => matchesQuery(row, q))) }
    })
    mount()

    await waitFor(() => rowFor('حسام الزغبي'))
    typeSearch(NATIONAL_IDS[ZAID] ?? '')

    await waitFor(() =>
      expect(
        listCalls().filter((call) => paramsOf(call.url).get('q')).length,
        'nothing was sent to the server — the search box is filtering the page it already drew',
      ).toBeGreaterThan(0),
    )
    expect(await waitFor(() => rowFor('زيد المشاقبة'))).toBeTruthy()
    expect(paramsOf(listCalls().at(-1)?.url ?? '').get('q')).toBe(NATIONAL_IDS[ZAID])
  })

  it('returns both live men behind one identical name, and says two', async () => {
    // Case A5, verbatim: «سامي العموش duplicated without the "1" suffix: second row
    // invisible to totals». Two men, one name string, distinct job numbers and
    // distinct national ids. The name is a FILTER and never a join key (INV-8), so
    // both rows come back — and the count says 2, because the row that is invisible
    // to the total is the row that stops being paid.
    serveSeededState()
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    typeSearch('سامي العموش')

    await waitFor(() =>
      expect(
        listCalls().some((call) => paramsOf(call.url).get('q') === 'سامي العموش'),
        'the search term never reached the server',
      ).toBe(true),
    )
    const searchCall = listCalls().find((call) => paramsOf(call.url).get('q') === 'سامي العموش')!
    expect(searchCall.url).toBe(`/api/persons?${new URLSearchParams({ q: 'سامي العموش' }).toString()}&page=1&limit=50`)
    await waitFor(() =>
      expect(
        screen.getAllByRole('row').filter((row) => (row.textContent ?? '').includes('سامي العموش'))
          .length,
        'one of the two سامي العموش rows is missing — the list is keyed on the name',
      ).toBe(2),
    )
    expect(screen.getByText('82420')).toBeTruthy()
    expect(screen.getByText('82421')).toBeTruthy()
    expect(pageText(), 'the search result does not state that it found two people').toMatch(
      /(محسوب عن|الإجمالي عن|من) 2\b/,
    )
  })

  it('does not write one audited read per keystroke', async () => {
    // §2.7 and §7.3: `GET /persons` writes ONE `audit_event(action = read)` per
    // REQUEST, with the returned ids in `after`. A box that queries on every
    // character turns «who looked up this man?» into five rows of noise per lookup,
    // and does it to the one table an investigation reads. Debounced, or submitted
    // on Enter — either satisfies this; querying per character does not.
    serveSeededState()
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    for (const value of ['8', '82', '823', '8230', '82308']) typeSearch(value)

    await waitFor(() =>
      expect(listCalls().filter((call) => paramsOf(call.url).get('q')).length).toBeGreaterThan(0),
    )
    expect(
      listCalls().filter((call) => paramsOf(call.url).get('q')).length,
      'the search box sends a request — and an audited read — per keystroke',
    ).toBeLessThanOrEqual(2)
  })
})

// ── F3 and the job-number lookup (gate.md §3.1) ─────────────────────────────

describe('F3', () => {
  it('still focuses the search box', () => {
    // DS-55, and spec §5's «F3 focuses the search box (kept)». The shell's own hint
    // renders the F3 chip next to this box; wiring the screen to the API must not
    // cost the one keystroke the people who use it all day actually use.
    //
    // The ONE case in this file that is green before the wiring lane starts, and
    // deliberately so: «kept» is a promise about something that already works, and
    // the way to specify it is a test that passes now and must still pass after. It
    // waits for no row for the same reason — a keyboard shortcut that only works
    // once the register has loaded is not the shortcut this screen shipped with.
    serveSeededState()
    mount()

    searchBox().blur()
    pressF3()

    expect(document.activeElement, 'F3 no longer focuses the search box (DS-55)').toBe(searchBox())
  })

  it('opens the man\'s file for the job number typed into it', async () => {
    // gate.md §3.1: «press F3, type 82308 → حسام's file opens». The lookup is
    // `GET /persons/by-job-number/{n}` and not the list filter, because that
    // endpoint is the one that FOLLOWS the merge redirect — the next test is why
    // that matters.
    serveSeededState()
    serve('GET', new RegExp(`^/api/persons/by-job-number/${HUSSAM_JOB_NUMBER}$`), {
      body: HUSSAM_FILE,
    })
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    pressF3()
    typeSearch(HUSSAM_JOB_NUMBER)
    submitSearch()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/api\/persons\/by-job-number\//).length,
        'the job number was never looked up — F3 only filtered the list',
      ).toBeGreaterThan(0),
    )
    expect(callsTo('GET', /by-job-number/)[0]?.url).toBe(
      `/api/persons/by-job-number/${HUSSAM_JOB_NUMBER}`,
    )

    openFullFile()
    // spec §5: «row click → E-2 route with the id». The file that opens is opened by
    // ID — the job number is what the user typed, the id is what the record is.
    await waitFor(() => {
      expect(location, 'the lookup did not open E-2').toContain(E2.path)
      expect(location, 'E-2 was opened without saying which person to show').toContain(HUSSAM)
    })
  })

  it('lands on the survivor when the number typed is a merged one', async () => {
    // gate.md §3.1's third clause and FR-EMP-5. 82461 is on paper the client is
    // still holding; the file behind it was merged into 82460 last week. The server
    // walks `merged_into_person_id` and answers with the survivor, so a merged
    // number is never a 404 — and the screen must carry the SURVIVOR's id onwards,
    // not the number it was handed. Opening the shell would show an archived file
    // with none of the identifiers, contracts or documents on it any more.
    serveSeededState()
    serve('GET', new RegExp(`^/api/persons/by-job-number/${MERGED_JOB_NUMBER}$`), {
      body: SURVIVOR_FILE,
    })
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    pressF3()
    typeSearch(MERGED_JOB_NUMBER)
    submitSearch()

    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`by-job-number/${MERGED_JOB_NUMBER}`)).length,
        'the merged number was not looked up',
      ).toBeGreaterThan(0),
    )

    openFullFile()
    await waitFor(() => {
      expect(location, 'the merged number opened nothing').toContain(E2.path)
      expect(location, 'the merged number did not land on the survivor').toContain(SURVIVOR)
    })
    expect(location, 'the merged shell was opened instead of the survivor').not.toContain(
      MERGED_SHELL,
    )
  })

  it('shows the «مدموج» badge on a record the server marked merged', async () => {
    // The other half of the same gate clause. `merged` is a field on the row, and
    // the badge is the only thing that tells a reader why the file in front of him
    // is archived and empty: it was merged, and the survivor holds his history now.
    // Rendering an archived merged shell as an ordinary archived person invites
    // somebody to re-create the record that was just merged away.
    serveSeededState([survivor, mergedShell], 2)
    mount()

    const row = await waitFor(() => rowFor(MERGED_JOB_NUMBER))
    expect(
      within(row).getByText('مدموج'),
      'a merged record is on screen with nothing to say it was merged',
    ).toBeTruthy()
    expect(within(rowFor(SURVIVOR_JOB_NUMBER)).queryByText('مدموج')).toBeNull()
  })

  it('refuses a job number nobody holds instead of opening somebody else\'s file', async () => {
    serveSeededState()
    serve('GET', /^\/api\/persons\/by-job-number\/99999$/, { status: 404, body: NO_SUCH_JOB_NUMBER })
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    pressF3()
    typeSearch('99999')
    submitSearch()

    // A mistyped digit is the single most likely thing to happen at this box. What
    // must not happen is a file opening anyway — the nearest match, the first row,
    // the previously selected man — because from that point every correction the
    // user makes is made to the wrong person's record.
    await waitFor(() =>
      expect(
        screen.getAllByText(NO_SUCH_JOB_NUMBER.message_ar).length,
        'the 404 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(location, 'a job number nobody holds opened a file').not.toContain(E2.path)
  })
})

// ── the columns, and what the row may not invent ────────────────────────────

describe('what a row shows', () => {
  it('names every site the man holds a live contract at', async () => {
    // screens.md's E-1 row: «Master job number, name, site(s), type, status» — plural
    // deliberately, cases A3 and A4. One man is billed at Cementra and paid from the
    // Phosphate site, and a screen showing `sites[0]` says he works at one place.
    //
    // The row carries site IDs (`array_agg(DISTINCT ec.site_id)`), and a seeded site
    // id is a 26-character digest. The names live on `GET /api/sites`. Note what
    // happens without that join: `siteById()` returns SITES[0] for an id it does not
    // know, so every row in the register would read «سمنترا» — confidently, and
    // wrongly, for 1,106 people.
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('م. عامل 1'))
    expect(within(row).getByText('سمنترا')).toBeTruthy()
    expect(
      within(row).getByText('الفوسفات — الشيدية'),
      'the second site is missing, or every site resolved to the first one in the catalogue',
    ).toBeTruthy()
    expect(pageText(), 'a raw site id is being shown to a human').not.toContain(SITE_JPMC)
  })

  it('shows every attendance type the man is counted under', async () => {
    // Case A3: monthly in التعبئة and daily in الشافطة, both live on the same day.
    // `attendance_types` is an array for exactly that reason, and the type is what
    // decides which rules price his hours — showing one of two is showing half his pay.
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('زيد المشاقبة'))
    expect(within(row).getByText('شهري')).toBeTruthy()
    expect(within(row).getByText('يوميات'), 'the second attendance type is not on the row').toBeTruthy()
  })

  it('shows no national id, because GET /persons does not send one', async () => {
    // PD-26, both halves. `PersonListRow` has no `national_id` key at all — the
    // projection drops it — and the F3 lookup returns the supervisory projection,
    // where the value is the literal «•••» named in `_masked` and `passport_no` is
    // absent entirely. So there is nothing on the client to render, and the only way
    // a national id can appear in this table is if the screen went back to
    // `EMPLOYEES` for it. Field visibility is enforced server-side; the UI reflects
    // it and never implements it (spec §7).
    serveSeededState()
    serve('GET', new RegExp(`^/api/persons/by-job-number/${HUSSAM_JOB_NUMBER}$`), {
      body: HUSSAM_FILE,
    })
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    pressF3()
    typeSearch(HUSSAM_JOB_NUMBER)
    submitSearch()
    await waitFor(() =>
      expect(callsTo('GET', /by-job-number/).length).toBeGreaterThan(0),
    )

    expect(
      pageText(),
      'a national id is on screen that the API never sent — the screen is reading the fixture',
    ).not.toMatch(/\b999000\d{4}\b/)
    expect(screen.queryAllByText(PROTOTYPE?.nationalId ?? '—')).toHaveLength(0)
    // A masked value renders as the exact string the server sent. «***», «محجوب» or
    // an empty cell are three different re-encodings of one fact, and a reader who
    // learns to read one of them cannot read the API's.
    expect(pageText(), 'a masked value was re-encoded on the client').not.toMatch(/\*\*\*|محجوب/)
  })
})

// ── the filters (spec §4's query string) ────────────────────────────────────

describe('the filters', () => {
  it('sends each filter as the value the server compares against', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    // `?site=` is compared against `employment_contract.site_id` — an id, never a
    // code and never «الفوسفات — الشيدية». The option's LABEL is for the human, its
    // VALUE is for the query.
    const site = filterOffering(/الفوسفات|كل المواقع/)
    const option = Array.from(site.querySelectorAll('option')).find((o) => o.value === SITE_JPMC)
    expect(option, 'the site filter\'s options do not carry the ids the API filters by').toBeTruthy()
    fireEvent.change(site, { target: { value: SITE_JPMC } })
    await waitFor(() =>
      expect(
        listCalls().some((call) => paramsOf(call.url).get('site') === SITE_JPMC),
        'choosing a site did not narrow the query on the server',
      ).toBe(true),
    )

    // `?attendance_type=` is compared against a column whose closed set is written in
    // ARABIC (`ATTENDANCE_TYPES` — «the four ways a man's attendance is counted,
    // exactly as the customer writes them»). This is the one filter whose label and
    // value are the same string, and it is worth asserting precisely because the
    // next one is the opposite.
    fireEvent.change(filterOffering(/شفتات/), { target: { value: 'شفتات' } })
    await waitFor(() =>
      expect(
        listCalls().some((call) => paramsOf(call.url).get('attendance_type') === 'شفتات'),
        'the attendance-type filter did not reach the server',
      ).toBe(true),
    )

    // `?status=` is the opposite: the column is `PERSON_STATUSES`, in English, and
    // «تحت التجربة» is a label the API has never heard of. A screen that posts its
    // own label back gets an empty register and no error — the WHERE clause simply
    // matches nothing.
    fireEvent.change(filterOffering(/تحت التجربة/), { target: { value: 'probation' } })
    await waitFor(() =>
      expect(
        listCalls().some((call) => paramsOf(call.url).get('status') === 'probation'),
        'the status filter sent its Arabic label instead of the API\'s enum value',
      ).toBe(true),
    )
  })

  it('has no «موقف فقط» filter, and says why it is missing', async () => {
    // spec §5: «the "held only" filter is removed until phase 5 (a `Callout`
    // explains)». «موقف» is a PAYMENT status — FR-PAY-17(b), the net withheld to a
    // suspense account — and phase 1 creates nothing that can answer it: the seed
    // note is explicit that «`held` becomes nothing here». A checkbox that filters on
    // a field the API does not send returns everybody, or nobody, and either way it
    // tells an HR officer something about who is being paid.
    serveSeededState()
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    expect(
      screen.queryAllByLabelText(/موقف فقط/),
      'the «held only» filter is still on the toolbar with nothing behind it',
    ).toHaveLength(0)
    expect(screen.queryAllByRole('checkbox', { name: /موقف/ })).toHaveLength(0)

    // Removed, and SAID to be removed. A filter that silently disappears between two
    // demos is read as a bug by the person who used it last week.
    expect(
      pageText(),
      'nothing on the screen explains where the «موقف للصرف» view went',
    ).toMatch(/(المرحلة|مرحلة)\s*(5|الخامسة)/)

    // And no tile quietly counts it anyway: `totals` is `{}` and no row carries
    // `held`, so any number under that label was computed from the page.
    expect(pageText()).not.toMatch(/NaN|undefined/)
  })
})

// ── selection, and the states the row in screens.md requires ────────────────

describe('the register\'s states', () => {
  it('opens E-2 for the person whose row was clicked', async () => {
    // spec §5: «row click → E-2 route with the id». By id — two men share the name
    // سامي العموش and a route keyed on anything else opens one of them at random
    // (case A5, one more time).
    serveSeededState()
    mount()

    fireEvent.click(await waitFor(() => rowFor('سامي العموش')))
    openFullFile()

    await waitFor(() => {
      expect(location, 'clicking a row opened nothing').toContain(E2.path)
      expect(location, 'E-2 was opened without a person id').toContain(AMMOUSH_ONE)
    })
  })

  it('says the register failed instead of quietly showing an empty one', async () => {
    // An empty register and a broken register look identical, and the first one
    // invites an HR officer to create a person who already exists — which is exactly
    // how the 4 shutdown ghost rows of case A6 were made.
    serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES) })
    serve('GET', /^\/api\/persons(\?|$)/, { status: 503, body: LIST_UNAVAILABLE })
    mount()

    expect(await screen.findByText(LIST_UNAVAILABLE.message_ar)).toBeTruthy()
    expect(
      screen.queryAllByText(PROTOTYPE?.jobNo ?? '—'),
      'the failed request fell back on the prototype register',
    ).toHaveLength(0)
  })

  it('states zero when the server found nobody', async () => {
    // The empty state screens.md requires of every screen. Zero is an answer, and it
    // has to be stated as one: a table that renders nothing and a table whose search
    // matched nobody are the same picture with two different meanings.
    serveSeededState()
    mount()
    await waitFor(() => rowFor('حسام الزغبي'))

    typeSearch('لا أحد بهذا الاسم')

    await waitFor(() =>
      expect(listCalls().filter((call) => paramsOf(call.url).get('q')).length).toBeGreaterThan(0),
    )
    await waitFor(() => {
      expect(screen.queryAllByText('حسام الزغبي')).toHaveLength(0)
      expect(pageText()).toMatch(/(محسوب عن|الإجمالي عن|من) 0\b|لا توجد بيانات|لا يوجد/)
    })
  })
})
