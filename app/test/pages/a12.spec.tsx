import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A12Completeness from '../../src/pages/admin/A12Completeness'
import { SCREENS } from '../../src/nav/screens'
import { KIND_LABEL_AR } from '../../src/pages/admin/rule-editor/vocab'

/**
 * A-12 «اكتمال الإعدادات» wired to the completeness endpoint (spec §5, §2.4).
 *
 * Automates gate.md §3 check 4 in full — "A-12 on v2: run; the seeded gap fixture
 * appears with its fix link; clicking it lands on A-10 with the rule and parameter
 * focused; acknowledge the flat-OT warning" — so that the human walking the manual
 * checklist is confirming known behaviour rather than discovering it at the gate.
 *
 * Written red; made green by P0-T15, which deletes the module-level `FINDINGS`
 * array in `app/src/pages/admin/A12Completeness.tsx` and reads the report from
 * `useCompleteness()` in `app/src/api/rules.ts` (neither exists yet).
 *
 * ## Why this screen carries this much test
 *
 * The completeness check is what stands between a draft rule set and a payroll run
 * (spec §2.4, guardrail 3). Its report is the only place a payroll accountant is
 * told, before the money moves, that a cohort of people has no rule that covers
 * them. Two failure modes are worth spending assertions on:
 *
 *   A finding nobody can attribute is noise. A row that says "a rule is missing"
 *   without naming the cohort, the kind and the rules involved leaves the
 *   accountant to guess which of ~10³ cohorts and ~26 kinds it means, and the
 *   report gets ignored — which is exactly how the previous vendor's
 *   configuration ended up with gaps nobody had ever read about.
 *
 *   A finding nobody can act on is the same thing. Third meeting §4.3: the customer
 *   asked for the fix link himself — «روح صلّح هون، في قيمة ناقصة». The link is
 *   built by the SERVER (`api/src/kernel/rules/completeness/messages.ts`,
 *   `fixLink()`), because only the server knows which rule won for that cohort and
 *   which of its parameters is empty. A screen that assembles its own
 *   `/admin/rule-editor` URL from the parts it happens to have drops the rule or
 *   the parameter and lands the accountant on a blank editor, which is the report
 *   nobody acts on again, one step later.
 *
 * ## Two deliberate choices
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw. `tasks.md` suggests msw, but
 * msw is not installed and the repo already has this exact pattern working in
 * `api-client.spec.ts` and `auth-boundary.spec.tsx`. One convention beats two.
 * `json()` below is a FACTORY called per request for the same reason
 * `api-client.spec.ts` uses one: a body stream can be consumed once, so a mock that
 * resolves a single shared Response makes the second request look broken.
 *
 * The payloads are the shapes `api/src/kernel/rules/index.ts` really declares
 * (`CompletenessReport`, `CompletenessRow`) — camelCase on the report, `message_ar`
 * and `fix_link` snake_case on the row, exactly as the service returns them and as
 * `dry-run-report.controller.ts` spreads them into the HTTP body. A spec that mocks
 * a tidier shape than the server sends passes against a server that does not exist.
 */

// ── the fixture: draft v2, one report, four findings ────────────────────────
//
// Ids are opaque strings in the style `api-client.spec.ts` already uses; they only
// have to be distinct and recognisable in a failure message.

const DRAFT_SET_ID = '01SETV2'
const REPORT_ID = '01REPORT1'
const RULE_TIE_A = '01RULETIEA'
const RULE_TIE_B = '01RULETIEB'
const RULE_PAY_MODEL = '01RULEPAY'
const RULE_OT_FLAT = '01RULEOTFLAT'

/** `CompletenessRow` — spec §2.4, `api/src/kernel/rules/index.ts`. */
type CompletenessRow = {
  severity: 'error' | 'warning'
  code: string
  kind: string | null
  cohort: Record<string, unknown>
  rules: string[]
  parameter?: string
  message_ar: string
  fix_link: string
}

/**
 * The seeded gap (`api/test/fixtures/p0/`): a cohort with no `rounding` rule at all.
 * A gap has no rule by definition, so its `fix_link` names only the set — the screen
 * must follow that link as sent rather than refusing to render one it thinks is
 * incomplete.
 */
const GAP: CompletenessRow = {
  severity: 'error',
  code: 'gap',
  kind: 'rounding',
  cohort: {
    legal_entity: 'TAJWAL',
    client: 'JPMC',
    site: 'الشيدية',
    department: 'الصيانة المركزية',
    attendance_type: 'شفتات',
    contract_type: 'monthly',
    job_title: 'فني صيانة',
    grade: 'B',
    nationality: 'JO',
    tags: ['overtime_eligible'],
    date: '2026-05-01',
  },
  rules: [],
  message_ar: 'لا توجد قاعدة من نوع «rounding» تنطبق على هذه الفئة — لا يوجد رقم يُحسب لها إطلاقًا',
  fix_link: `/admin/rule-editor?set=${DRAFT_SET_ID}`,
}

/** The seeded tie: the same halt `resolve()` raises at run time (spec §2.2), caught first. */
const AMBIGUOUS: CompletenessRow = {
  severity: 'error',
  code: 'ambiguous',
  kind: 'ot_rule',
  cohort: {
    legal_entity: 'TAJWAL',
    client: 'AMCO',
    site: 'المثلث الذهبي',
    department: 'المناولة',
    attendance_type: 'يوميات',
    tags: ['overtime_eligible'],
    date: '2026-05-01',
  },
  rules: [RULE_TIE_A, RULE_TIE_B],
  message_ar:
    'قاعدتان من نوع «ot_rule» متساويتان في النطاق والأولوية لهذه الفئة — لا يمكن الترجيح بينهما تلقائيًا',
  fix_link: `/admin/rule-editor?set=${DRAFT_SET_ID}&rule=${RULE_TIE_A}`,
}

/**
 * A person-scope finding (third meeting §5.3): the winning rule is one person's, and
 * the missing parameter is reported for that person's cohort only. This is the row
 * whose fix link carries all three parts, so it is the one gate.md §3.4's "lands on
 * A-10 with the rule and parameter focused" is proved against.
 */
const MISSING_DEFAULT: CompletenessRow = {
  severity: 'error',
  code: 'missing_default',
  kind: 'pay_model',
  cohort: {
    legal_entity: 'TAJWAL',
    client: 'AMCO',
    site: 'مشروع الغاز',
    department: 'الإعاشة',
    attendance_type: 'يوميات',
    person_id: 'EMP-1042',
    tags: [],
    date: '2026-05-01',
  },
  rules: [RULE_PAY_MODEL],
  parameter: 'day_divisor',
  message_ar: 'المعامل «day_divisor» في القاعدة الفائزة لنوع «pay_model» بلا قيمة وبلا قيمة افتراضية',
  fix_link: `/admin/rule-editor?set=${DRAFT_SET_ID}&rule=${RULE_PAY_MODEL}&param=day_divisor`,
}

/**
 * The flat-OT warning of gate.md §3.4 (BR-3 / INV-16 as narrowed in PRD §3.3): a
 * negotiated flat overtime rate below the basic rate is a real commercial term, not
 * a typo, so it is a warning a human signs for rather than an error that blocks a
 * live contract.
 *
 * The two amounts inside `message_ar` are the strings the server composed from
 * `Money` (`br3-checks.ts`). They arrive as text and must leave as text: the moment
 * the screen re-formats "1.0000" it has either invented precision or lost it, and
 * INV-5 is over on the browser side where nobody is looking (CONVENTIONS §6).
 */
const WARNING: CompletenessRow = {
  severity: 'warning',
  code: 'premium_below_basic',
  kind: 'ot_rule',
  cohort: {
    legal_entity: 'TAJWAL',
    client: 'العطارات',
    site: 'الحسا',
    department: 'السقالات',
    attendance_type: 'مقطوع',
    tags: ['overtime_eligible'],
    date: '2026-05-01',
  },
  rules: [RULE_OT_FLAT],
  parameter: 'premium_flat_hourly',
  message_ar:
    'سعر ساعة الإضافي المحتسب 1.0000 د.أ أقل من سعر الساعة الأساسية 1.7500 د.أ — قد يكون هذا شرطًا ' +
    'تجاريًا متفقًا عليه، ويتطلب إقرارًا صريحًا قبل التفعيل',
  fix_link: `/admin/rule-editor?set=${DRAFT_SET_ID}&rule=${RULE_OT_FLAT}&param=premium_flat_hourly`,
}

const ROWS = [GAP, AMBIGUOUS, MISSING_DEFAULT, WARNING]

/** `CompletenessReport`, plus the `total_row_count`/`trace_id` the HTTP envelope adds (CONVENTIONS §4). */
const REPORT = {
  id: REPORT_ID,
  ruleSetId: DRAFT_SET_ID,
  versionHash: 'h-v2-9f31c0',
  cohortCount: 1042,
  errorCount: 3,
  warningCount: 1,
  rows: ROWS,
  acknowledgedWarnings: [] as string[],
  acknowledgedBy: null as string | null,
  acknowledgedAt: null as string | null,
  total_row_count: ROWS.length,
  trace_id: '01TRACECOMPLETENESS1',
}

/** What `acknowledge()` returns: the same report with the warning signed for. */
const ACKNOWLEDGED_REPORT = {
  ...REPORT,
  acknowledgedWarnings: ['premium_below_basic'],
  acknowledgedBy: '01USERACCOUNTANT',
  acknowledgedAt: '2026-09-02T07:15:00.000Z',
}

/**
 * RE-009 — a second row sharing the SAME code as `WARNING`, for the KPI test below.
 * A distinct `site` marker only so a failure message could name the row; nothing
 * here asserts on it individually.
 */
const WARNING_SAME_CODE: CompletenessRow = {
  ...WARNING,
  cohort: { ...WARNING.cohort, site: 'الحسا الثانية' },
}

const ROWS_MULTI_WARNING = [WARNING, WARNING_SAME_CODE]

const REPORT_MULTI_WARNING = {
  ...REPORT,
  errorCount: 0,
  warningCount: ROWS_MULTI_WARNING.length,
  rows: ROWS_MULTI_WARNING,
  total_row_count: ROWS_MULTI_WARNING.length,
}

const ACKNOWLEDGED_REPORT_MULTI_WARNING = {
  ...REPORT_MULTI_WARNING,
  acknowledgedWarnings: ['premium_below_basic'],
  acknowledgedBy: '01USERACCOUNTANT',
  acknowledgedAt: '2026-09-02T07:15:00.000Z',
}

/** `GET /rule-sets` — v1 active, v2 the draft under test (spec §4). */
const RULE_SETS = {
  rows: [
    {
      id: '01SETV1',
      legal_entity_id: 'TAJWAL',
      name: 'مجموعة القواعد النظامية',
      kind: 'system',
      status: 'active',
      version: 1,
      version_hash: 'h-v1-4ab210',
      effective_from: '2026-01-01',
      forked_from_id: null,
      superseded_by: null,
      created_by: 'seed',
      activated_by: 'seed',
    },
    {
      id: DRAFT_SET_ID,
      legal_entity_id: 'TAJWAL',
      name: 'مجموعة القواعد النظامية',
      kind: 'system',
      status: 'draft',
      version: 2,
      version_hash: 'h-v2-9f31c0',
      effective_from: null,
      forked_from_id: '01SETV1',
      superseded_by: null,
      created_by: '01USERAUTHOR',
      activated_by: null,
    },
  ],
  total_row_count: 2,
  totals: {},
}

// ── harness ─────────────────────────────────────────────────────────────────

const A12 = SCREENS.find((s) => s.id === 'A-12')!

let fetchMock: ReturnType<typeof vi.fn>
let reportResponse: unknown = REPORT

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/**
 * RE-007 (26 Sep QA run): the acknowledge button's visibility depends on
 * `GET /api/auth/me`'s `permissions`. Defaults to an activator
 * (super_admin/project_manager, matrix.ts) so every EXISTING test in this file —
 * none of which cares about the permission gate — keeps seeing the button it did
 * before. Tests for the gate itself override this per-case.
 */
let meResponse: unknown = {
  user: { id: '01USERACTIVATOR', login: 'pm@tajwal.jo', display_name: 'مدير المشروع' },
  realm: 'staff',
  roles: ['project_manager'],
  permissions: ['rules.completeness_report.acknowledge'],
  scopes: [],
  field_visibility: {},
}

beforeEach(() => {
  reportResponse = REPORT
  meResponse = {
    user: { id: '01USERACTIVATOR', login: 'pm@tajwal.jo', display_name: 'مدير المشروع' },
    realm: 'staff',
    roles: ['project_manager'],
    permissions: ['rules.completeness_report.acknowledge'],
    scopes: [],
    field_visibility: {},
  }
  fetchMock = vi.fn((input: unknown, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'

    if (url.includes('/api/auth/me')) return Promise.resolve(json(meResponse))
    // The specific POSTs first: both paths contain "/rule-sets".
    if (method === 'POST' && url.includes('/completeness-check')) return Promise.resolve(json(reportResponse))
    if (method === 'POST' && url.includes('acknowledge')) return Promise.resolve(json(ACKNOWLEDGED_REPORT))
    if (url.includes('/rule-sets')) return Promise.resolve(json(RULE_SETS))
    if (url.includes('/lookups/contract-types')) return Promise.resolve(json({ rows: [{ id: '01CONTRACTTYPEID00000001', name_ar: 'شهري' }], total_row_count: 1 }))
    if (url.includes('/lookups/nationalities')) return Promise.resolve(json({ rows: [{ id: '01NATIONALITYID00000001', name_ar: 'أردني' }], total_row_count: 1 }))
    if (url.includes('/tags')) return Promise.resolve(json({ rows: [{ id: '01TAGIDENTIFIER00000000001', name_ar: 'مؤهل للإضافي' }], total_row_count: 1 }))
    if (url.includes('/job-titles/') && url.includes('/grades')) return Promise.resolve(json({ rows: [{ id: '01GRADEIDENTIFIER000000001', job_title_id: '01JOBTITLEIDENTIFIER0000001', code: 'B', name_ar: 'خبير' }], total_row_count: 1 }))
    if (url.includes('/job-titles')) return Promise.resolve(json({ rows: [{ id: '01JOBTITLEIDENTIFIER0000001', code: 'JT', name_ar: 'مشغّل رافعة' }], total_row_count: 1 }))
    return Promise.resolve(json({ rows: [], total_row_count: 0, totals: {} }))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type RecordedCall = { url: string; method: string; body: unknown; headers: Headers }

function recordedCalls(): RecordedCall[] {
  return fetchMock.mock.calls.map(([input, init]) => {
    const request = (init ?? {}) as RequestInit
    return {
      url: String(input),
      method: request.method ?? 'GET',
      body: typeof request.body === 'string' ? JSON.parse(request.body) : undefined,
      headers: new Headers(request.headers as HeadersInit | undefined),
    }
  })
}

const postsMatching = (fragment: string) =>
  recordedCalls().filter((call) => call.method === 'POST' && call.url.includes(fragment))

/** Stands in for A-10 so a click can be followed to where it actually lands. */
function RuleEditorProbe() {
  const location = useLocation()
  return <div>{`A-10 ${location.pathname}${location.search}`}</div>
}

function renderScreen() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  // A-9 hands A-12 the version being checked, the same way A-12 hands A-10 the rule
  // being fixed. The rule-set list is stubbed too, so a screen that resolves the
  // draft from `GET /rule-sets` instead of the URL still targets the same v2.
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/admin/completeness?set=${DRAFT_SET_ID}`]}>
        <Routes>
          <Route path="/admin/completeness" element={<A12Completeness screen={A12} />} />
          <Route path="/admin/rule-editor" element={<RuleEditorProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * Findings rendered as table rows, across all four category tables. The empty-state
 * row `DataTable` renders is a single `colSpan` cell, so it is filtered out by cell
 * count rather than by its wording.
 */
function findingRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll('tbody tr')).filter(
    (tr) => tr.querySelectorAll('td').length > 1,
  ) as HTMLElement[]
}

/** The one row that mentions `marker` — a distinct cohort value per fixture row. */
function rowFor(marker: string): HTMLElement {
  const matches = findingRows().filter((tr) => (tr.textContent ?? '').includes(marker))
  if (matches.length !== 1) {
    throw new Error(`expected exactly one report row mentioning «${marker}», found ${matches.length}`)
  }
  return matches[0]!
}

const gapRow = () => rowFor('الشيدية')
const ambiguousRow = () => rowFor('المثلث الذهبي')
const missingDefaultRow = () => rowFor('مشروع الغاز')
const warningRow = () => rowFor('الحسا')

const hrefsIn = (row: HTMLElement) =>
  within(row)
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href'))

/**
 * spec §5 calls the acknowledgement a checkbox; the approved prototype ships a
 * secondary button («إقرار صريح»), and PD-6 says this screen is wired in place, not
 * redrawn. Either is accepted here. What is not accepted is an acknowledgement that
 * is not a named, focusable control, or one offered on a row the server marked an
 * error.
 */
function ackControl(row: HTMLElement): HTMLElement | null {
  return (
    within(row).queryByRole('checkbox') ??
    within(row).queryByRole('button', { name: /إقرار|اعتماد|أقرّ/ })
  )
}

/** Open the screen and run the check, as gate.md §3.4 has a human do. */
async function runCheck() {
  renderScreen()
  fireEvent.click(await screen.findByRole('button', { name: /فحص/ }))
  await waitFor(() => expect(findingRows()).toHaveLength(ROWS.length))
  // The cohort markers are catalogue NAMES resolved by a second read after the report
  // lands; a row can exist before its site name does, so wait for the names too.
  await waitFor(() => {
    gapRow()
    ambiguousRow()
    missingDefaultRow()
    warningRow()
  })
}

// ── the run itself ──────────────────────────────────────────────────────────

describe('A-12 runs the completeness check against the server', () => {
  it('shows no findings before anyone asks for a run', async () => {
    renderScreen()
    // Every run persists a `completeness_report` row and re-points
    // `rule_set.completeness_report_id` at it (`completeness/checker.ts`), so a
    // check that fires on mount writes a report every time someone opens the
    // screen — and the pointer activation reads then belongs to whoever browsed
    // last rather than to whoever ran the check on purpose.
    await waitFor(() => expect(postsMatching('/completeness-check')).toHaveLength(0))
    // And, before the server has answered, there is nothing to show. A row on the
    // screen that no report produced is a finding the accountant cannot act on and
    // cannot make go away.
    expect(findingRows(), 'A-12 is showing findings it was never sent').toHaveLength(0)
  })

  it('posts the run to the rule set under check', async () => {
    await runCheck()
    const posts = postsMatching('/completeness-check')
    expect(posts).toHaveLength(1)
    expect(posts[0]!.url).toBe(`/api/rule-sets/${DRAFT_SET_ID}/completeness-check`)
    // CONVENTIONS §4: every mutating endpoint carries one, and this one mutates —
    // a double-submitted run would otherwise leave two reports and repoint the set
    // at the second.
    expect(posts[0]!.headers.get('Idempotency-Key')).toBeTruthy()
    // The button calls `runCheck.mutate(undefined, …)` (A12Completeness.tsx:178): no
    // variables means the hook must send NO body at all, not `{}` and not
    // `{ period: null }` (rules.ts:378-382 sends the payload only when a period is
    // supplied). The server's handler dereferences `body.period`, so a body this
    // side quietly invents is what turns an accepted run into a 500 — P4-FIX-10.
    expect(posts[0]!.body, 'the completeness POST must carry no JSON body').toBeUndefined()
    expect(
      posts[0]!.headers.get('content-type'),
      'a bodyless POST must not announce a JSON body it does not have',
    ).toBeNull()
  })

  it('renders one row per finding the server returned, and none it did not', async () => {
    await runCheck()
    expect(findingRows()).toHaveLength(ROWS.length)
  })
})

it('resolves catalogue ids to names and keeps legacy non-id values readable', async () => {
  reportResponse = {
    ...REPORT,
    rows: [{
      ...GAP,
      cohort: {
        ...GAP.cohort,
        contract_type: '01CONTRACTTYPEID00000001',
        grade: '01GRADEIDENTIFIER000000001',
        nationality: '01NATIONALITYID00000001',
        tags: ['01TAGIDENTIFIER00000000001'],
      },
    }],
  }
  renderScreen()
  fireEvent.click(await screen.findByRole('button', { name: /فحص/ }))
  await waitFor(() => expect(findingRows()).toHaveLength(1))
  await waitFor(() => expect(gapRow().textContent).toContain('مؤهل للإضافي'))
  const row = gapRow().textContent ?? ''
  expect(row).toContain('شهري')
  expect(row).toContain('مشغّل رافعة · خبير')
  expect(row).toContain('أردني')
  expect(row).toContain('مؤهل للإضافي')
  expect(row).not.toContain('01CONTRACTTYPEID00000001')
  expect(row).not.toContain('01GRADEIDENTIFIER000000001')
  expect(row).not.toContain('01NATIONALITYID00000001')
  expect(row).not.toContain('01TAGIDENTIFIER00000000001')
})

// ── attribution: a finding you cannot trace back is noise ───────────────────

describe('every row says what it is about', () => {
  it('names the cohort, not merely the rule kind', async () => {
    await runCheck()
    // The cohort is the attribute vector the finding was raised for (spec §2.4).
    // Without it "no rounding rule" is a sentence about ~10³ cohorts, and the
    // accountant has no way to tell whether it touches this month's payroll.
    const gap = gapRow().textContent ?? ''
    expect(gap).toContain('الشيدية')
    expect(gap).toContain('الصيانة المركزية')
    expect(gap).toContain('شفتات')

    // The person-scope case (third meeting §5.3): the finding belongs to one
    // person's cohort, and saying so is the difference between a one-line fix and
    // a re-check of a whole site.
    expect(missingDefaultRow().textContent ?? '').toContain('EMP-1042')
  })

  it('names both rules when two of them tie', async () => {
    await runCheck()
    const row = ambiguousRow().textContent ?? ''
    // Spec §2.2 halts on this pair and names both, with no rule_id tiebreak. A
    // report that names one of them sends someone to edit an innocent rule while
    // the tie stands.
    expect(row).toContain(RULE_TIE_A)
    expect(row).toContain(RULE_TIE_B)
  })

  it('names the rule kind and the finding code', async () => {
    await runCheck()
    for (const [row, finding] of [
      [gapRow(), GAP],
      [ambiguousRow(), AMBIGUOUS],
      [missingDefaultRow(), MISSING_DEFAULT],
      [warningRow(), WARNING],
    ] as const) {
      const text = row.textContent ?? ''
      // The kind is what tells you which of the 26 registered kinds is short.
      const kind = finding.kind
      expect(kind).toBeTruthy()
      expect(text, `row for ${finding.code} does not name its kind`).toContain(
        KIND_LABEL_AR[kind as keyof typeof KIND_LABEL_AR],
      )
      // The code is the taxonomy the server owns: it is what an acknowledgement is
      // keyed on (`acknowledge(reportId, warningKeys)` filters by code), what a
      // support question quotes, and what the four Arabic category headings are a
      // rendering of. Signing for a warning you cannot name is not a signature.
      expect(text, `row for ${finding.code} does not show its code`).toContain(finding.code)
    }
  })

  it('renders the server’s Arabic message verbatim, amounts and all', async () => {
    await runCheck()
    const text = warningRow().textContent ?? ''
    // Character for character. The two rates in this sentence were composed from
    // Money on the server; "1.0000" re-rendered as "1.00" is a different claim
    // about a contract, and re-rendered as a float is INV-5 gone on the client
    // (CONVENTIONS §6, DS-51 keeps the digits mono and LTR).
    expect(text).toContain(WARNING.message_ar)
    expect(text).toContain('1.0000')
    expect(text).toContain('1.7500')
  })
})

// ── the fix link: the point of the screen ───────────────────────────────────

describe('the fix link is the server’s link, not one the screen assembled', () => {
  it('renders every finding’s fix_link as a real link with the server’s href', async () => {
    await runCheck()
    for (const [row, finding] of [
      [gapRow(), GAP],
      [ambiguousRow(), AMBIGUOUS],
      [missingDefaultRow(), MISSING_DEFAULT],
      [warningRow(), WARNING],
    ] as const) {
      const hrefs = hrefsIn(row)
      // A link, not a button with an onClick: middle-click, "open in new tab" and
      // the keyboard all work on a link, and an accountant working through a
      // report opens half of it in tabs.
      expect(hrefs.length, `row for ${finding.code} offers no link at all`).toBeGreaterThan(0)
      // Exactly what the server sent. `fixLink()` omits `rule` for a gap and adds
      // `param` only when a parameter is at fault, in that order — a URL the screen
      // built from the pieces it happens to hold will not reproduce that, and the
      // difference is an accountant landing on an editor with nothing selected.
      expect(hrefs, `row for ${finding.code} rewrote its fix link`).toContain(finding.fix_link)
    }
  })

  it('lands on A-10 with the rule and the parameter focused', async () => {
    await runCheck()
    const link = within(missingDefaultRow())
      .getAllByRole('link')
      .find((el) => el.getAttribute('href') === MISSING_DEFAULT.fix_link)
    expect(link, 'the missing-default row has no link to its fix_link').toBeTruthy()

    fireEvent.click(link!)

    // gate.md §3.4. Both parts have to survive the click: the rule, so the editor
    // opens the rule that actually won for this cohort, and the parameter, so the
    // empty field is the one in focus rather than one of a dozen on the form.
    expect(
      await screen.findByText(`A-10 /admin/rule-editor?set=${DRAFT_SET_ID}&rule=${RULE_PAY_MODEL}&param=day_divisor`),
    ).toBeTruthy()
  })

  it('follows the gap’s link even though it names no rule', async () => {
    await runCheck()
    const link = within(gapRow())
      .getAllByRole('link')
      .find((el) => el.getAttribute('href') === GAP.fix_link)
    expect(link, 'the seeded gap row has no fix link').toBeTruthy()

    fireEvent.click(link!)

    // A gap has no winning rule to point at, so the server sends a link to the set
    // alone. That is still a working destination — "add the missing rule here" —
    // and the screen must not suppress it for having fewer parameters than the
    // others.
    expect(await screen.findByText(`A-10 /admin/rule-editor?set=${DRAFT_SET_ID}`)).toBeTruthy()
  })
})

// ── errors and warnings are different things ────────────────────────────────

describe('errors and warnings are told apart', () => {
  it('states the severity of each row in words', async () => {
    await runCheck()
    // One blocks activation outright, the other needs a signature. An accountant
    // scanning the report has to know which is which without opening anything:
    // three blocking errors is an afternoon, one warning is a decision.
    expect(gapRow().textContent ?? '').toMatch(/خطأ|أخطاء/)
    expect(ambiguousRow().textContent ?? '').toMatch(/خطأ|أخطاء/)
    expect(missingDefaultRow().textContent ?? '').toMatch(/خطأ|أخطاء/)
    expect(warningRow().textContent ?? '').toMatch(/تحذير/)
  })

  it('tints the two differently (DS-24)', async () => {
    await runCheck()
    // Semantic row tinting is the reason `DataTable` takes a `rowTone`. Two rows
    // that mean opposite things and look identical are a report read as one flat
    // list of complaints.
    expect(
      warningRow().className,
      'an error row and a warning row are rendered identically',
    ).not.toBe(gapRow().className)
  })

  it('offers acknowledgement on the warning only', async () => {
    await runCheck()
    expect(ackControl(warningRow()), 'the flat-OT warning cannot be acknowledged').toBeTruthy()
    // Errors can never be acknowledged away (spec §2.4; `checker.ts` drops any code
    // that is not a warning on this report). Offering the control at all invites
    // someone to try, and to believe they succeeded.
    expect(ackControl(gapRow())).toBeNull()
    expect(ackControl(ambiguousRow())).toBeNull()
    expect(ackControl(missingDefaultRow())).toBeNull()
  })

  it('posts the acknowledgement to the report and marks the row signed', async () => {
    await runCheck()
    fireEvent.click(ackControl(warningRow())!)

    await waitFor(() => expect(postsMatching('acknowledge')).toHaveLength(1))
    const post = postsMatching('acknowledge')[0]!
    // "Posts to the report" (spec §5): the acknowledgement is recorded on the
    // report it was read from, together with who signed and when — not on the rule
    // set, whose next check would produce a new report and lose the signature.
    // Expected route: POST /api/completeness-reports/{id}/acknowledge.
    expect(post.url, 'the acknowledgement does not name the report it belongs to').toContain(REPORT_ID)
    // Keyed by the warning's code, the argument `acknowledge(reportId, warningKeys)`
    // takes. Acknowledging "the warnings" as a batch means the next unexpected
    // warning is signed for by a click that happened last month.
    expect(JSON.stringify(post.body ?? {})).toContain('premium_below_basic')

    // The row updates from the answer. It must not re-run the check to find out
    // what it already knows — that would persist a second report and repoint the
    // set at it as a side effect of ticking a box.
    await waitFor(() => {
      const control = ackControl(warningRow())
      expect(
        control === null || (control as HTMLInputElement).checked,
        'the warning still reads as unacknowledged after the server accepted it',
      ).toBe(true)
    })
    expect(postsMatching('/completeness-check')).toHaveLength(1)
  })
})

// ── what the report means for activation ────────────────────────────────────

describe('a report with errors blocks activation', () => {
  it('says activation is blocked and how many errors are blocking it', async () => {
    await runCheck()
    // Guardrail 3: activation needs a zero-error report for the current version
    // hash, and `activate()` answers 409 CompletenessErrors otherwise
    // (`activation.service.ts`). A-12 is where that is readable in advance —
    // DS-59's principle, that a blocked state is legible at a glance rather than
    // discovered by pressing the button and reading an error toast.
    const blocking = Array.from(document.querySelectorAll('*')).filter((el) => {
      const text = el.textContent ?? ''
      return /تفعيل/.test(text) && /محجوب|لا يمكن|يمنع/.test(text) && text.includes(String(REPORT.errorCount))
    })
    expect(
      blocking.length,
      'A-12 does not say that these 3 errors block activation of the draft',
    ).toBeGreaterThan(0)
  })

  it('stays blocked after the warning is acknowledged', async () => {
    await runCheck()
    fireEvent.click(ackControl(warningRow())!)
    await waitFor(() => expect(postsMatching('acknowledge')).toHaveLength(1))

    // Acknowledging a warning clears the WarningsUnacknowledged refusal and
    // nothing else. If signing one commercial term appeared to unblock a draft
    // that still has three uncovered cohorts, the signature would be the fastest
    // route past the gate rather than a record of a decision.
    await waitFor(() => {
      const page = document.body.textContent ?? ''
      expect(page).toMatch(/محجوب|لا يمكن|يمنع/)
      expect(page).toContain(String(REPORT.errorCount))
    })
  })
})

// ── RE-009: the "still needs acknowledgement" count is over CODES, not rows ──

describe('the unacknowledged-warning count is over codes, not rows (RE-009)', () => {
  it('reads zero once the one shared code is acknowledged, even though two rows carry it', async () => {
    // Scoped to this test: two warning rows, one code — the shape the QA run's
    // report had (95 rows, one code), scaled down to what the assertion needs.
    // `warningCount - acknowledgedWarnings.length` (the pre-fix arithmetic) would
    // read 2 before acknowledging and STILL 1 after — never zero, because it
    // subtracts a code count from a row count.
    // Reassign the SHARED `fetchMock` (not a fresh one stubbed on top of it) — every
    // helper above (`postsMatching`, `recordedCalls`) reads calls off that one variable.
    fetchMock = vi.fn((input: unknown, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/api/auth/me')) return Promise.resolve(json(meResponse))
      if (method === 'POST' && url.includes('/completeness-check')) {
        return Promise.resolve(json(REPORT_MULTI_WARNING))
      }
      if (method === 'POST' && url.includes('acknowledge')) {
        return Promise.resolve(json(ACKNOWLEDGED_REPORT_MULTI_WARNING))
      }
      if (url.includes('/rule-sets')) return Promise.resolve(json(RULE_SETS))
      return Promise.resolve(json({ rows: [], total_row_count: 0, totals: {} }))
    })
    vi.stubGlobal('fetch', fetchMock)

    renderScreen()
    fireEvent.click(await screen.findByRole('button', { name: /فحص/ }))
    await waitFor(() => expect(findingRows()).toHaveLength(ROWS_MULTI_WARNING.length))

    const pageText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
    await waitFor(() => expect(pageText()).toMatch(/تحذير بحاجة لإقرار صريح/))

    // Acknowledge via whichever row's button — clicking either one signs the CODE,
    // not that one row, and the union both send is the code both rows share.
    const [firstAckButton] = screen.getAllByRole('button', { name: /إقرار|اعتماد|أقرّ/ })
    fireEvent.click(firstAckButton!)
    await waitFor(() => expect(postsMatching('acknowledge')).toHaveLength(1))
    expect(JSON.stringify(postsMatching('acknowledge')[0]?.body ?? {})).toContain('premium_below_basic')

    await waitFor(() =>
      expect(
        pageText(),
        'two rows share one code, and that code was acknowledged — nothing should still read as needing one',
      ).not.toMatch(/تحذير بحاجة لإقرار صريح/),
    )
  })
})

// ── RE-007 (26 Sep QA run): the acknowledge button is permission-gated, and a
//    failed acknowledge is no longer silent ──────────────────────────────────

describe('RE-007 — «إقرار صريح» is hidden for a role that cannot use it, and a refusal is shown', () => {
  it('hides the acknowledge control for a role without rules.completeness_report.acknowledge (e.g. payroll_accountant)', async () => {
    meResponse = {
      user: { id: '01USERPAYACC', login: 'pay@tajwal.jo', display_name: 'محاسب رواتب' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['rules.completeness_check.run'],
      scopes: [],
      field_visibility: {},
    }
    await runCheck()

    expect(
      ackControl(warningRow()),
      'a role holding only rules.completeness_check.run must not see a control it gets 403 for',
    ).toBeNull()
    // The screen still says WHY, rather than just removing the row's action silently.
    expect((warningRow().textContent ?? '')).toMatch(/لا تملك صلاحية الإقرار/)
  })

  it('shows the acknowledge control for an activator (super_admin/project_manager)', async () => {
    await runCheck()
    expect(ackControl(warningRow())).not.toBeNull()
  })

  it('shows the server refusal in a callout when acknowledge 403s, instead of doing nothing visible', async () => {
    fetchMock = vi.fn((input: unknown, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/api/auth/me')) return Promise.resolve(json(meResponse))
      if (method === 'POST' && url.includes('/completeness-check')) return Promise.resolve(json(REPORT))
      if (method === 'POST' && url.includes('acknowledge')) {
        return Promise.resolve(json({
          code: 'PermissionDenied',
          message_ar: 'لا تملك صلاحية إقرار تحذيرات الاكتمال',
          message_en: 'missing rules.completeness_report.acknowledge',
        }, 403))
      }
      if (url.includes('/rule-sets')) return Promise.resolve(json(RULE_SETS))
      return Promise.resolve(json({ rows: [], total_row_count: 0, totals: {} }))
    })
    vi.stubGlobal('fetch', fetchMock)

    await runCheck()
    const control = ackControl(warningRow())
    if (!control) throw new Error('no acknowledge control found to click')
    fireEvent.click(control)

    await waitFor(() =>
      expect(
        screen.getAllByText('لا تملك صلاحية إقرار تحذيرات الاكتمال').length,
        'A-12 must show the server refusal, not fail silently (RE-007)',
      ).toBeGreaterThan(0),
    )
  })
})
