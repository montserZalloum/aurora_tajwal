import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TESTIDS } from '../../src/testids'
import A09RuleSets from '../../src/pages/admin/A09RuleSets'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { KIND_LABEL_AR } from '../../src/pages/admin/rule-editor/vocab'
import { businessToday } from '../../src/lib/business-date'
import { dryRunStartInputSchema } from '@tajwal/contracts'

/**
 * A-9 «إصدارات مجموعات القواعد» against the real API (spec §5).
 *
 * Automates gate.md §3 check 2 in full — *"the system rule set v1 is active with a
 * completeness report and a dry-run report attached; fork creates v2 draft; activate
 * on v2 is disabled and says why"* — and the two counting clauses of check 5: the
 * dry-run report's footer states the row count, and a changed person's delta renders
 * as a monospace, LTR, four-decimal string. What is left for a human at the gate is
 * confirming it against a running server, not discovering whether it works.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `VERSIONS`, `RULE_DIFFS`, `DRY_RUN_ROWS` and `TOTAL_TRACE`
 * constants in `A09RuleSets.tsx`, so every assertion below fails — that is the point.
 *
 * Written red in P0-T15's test half; made green by P0-T15 (`app/src/api/rules.ts` +
 * `A09RuleSets.tsx`).
 *
 * Two deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is
 *   not installed and `app/test/api-client.spec.ts` and `auth-boundary.spec.tsx`
 *   already share a working fetch-stub pattern. One convention beats two.
 *
 *   Every mocked payload is the shape the server really sends, copied from the
 *   landed code rather than invented: `GET /rule-sets` from `RuleSetController.list`
 *   (snake_case rows in a `{rows, total_row_count, totals}` envelope),
 *   `GET /rule-sets/{id}` from `RuleSetService.get` (camelCase `RuleSetRow` plus its
 *   rules), `GET /dry-run-reports/{id}` from `DryRunReportController`, and the 409
 *   envelope verbatim from `activation.service.ts`. A spec that passes against a
 *   shape the server never sends has proved nothing.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A9 = screenDef('A-9')

// ── the fixture: the seeded system rule set, and the draft a fork makes ──────
//
// spec §6 seeds the system rule set v1 ACTIVE with a completeness report and a
// dry-run report attached, precisely so A-9 shows a real report on first login.
// gate.md §3.2 then walks: fork → v2 draft → activate refused.

const V1 = '01RULESET0000000000000001'
const V2 = '01RULESET0000000000000002'
const DRY_RUN_REPORT = '01DRYRUN00000000000000001'
const COMPLETENESS_REPORT = '01COMPLETENESS0000000001'
const TEMPLATE_REST = '01TEMPLATE000000000REST01'
const TEMPLATE_OT = '01TEMPLATE00000000000OT01'
const RULE_REST = '01RULE000000000000000REST'
const RULE_OT = '01RULE00000000000000000OT'
const REEM = '01USER0000000000000000001'
const AHMAD = '01USER0000000000000000002'

/**
 * One row of `GET /api/rule-sets`, exactly as `RuleSetController.list` SELECTs it —
 * snake_case, straight off the table — with one addition. `effective_to` is a real
 * `rule_set` column (spec §1.2) that the landed SELECT omits; A-9's «مدى السريان»
 * column cannot render a superseded set's closing date without it. Adding it to the
 * SELECT is part of this task.
 */
type ApiRuleSetRow = {
  id: string
  legal_entity_id: string
  name: string
  kind: 'system' | 'site_profile'
  status: 'draft' | 'dry_run_ready' | 'active' | 'superseded' | 'retired'
  version: number
  version_hash: string | null
  effective_from: string | null
  effective_to: string | null
  forked_from_id: string | null
  superseded_by: string | null
  created_by: string
  activated_by: string | null
}

const SYSTEM_SET_NAME = 'مجموعة قواعد النظام'

// ── the session (`GET /api/auth/me`) — the dry-run control's permission gate ────
//
// `matrix.ts`: `rules.dry_run.run` is held by super_admin/project_manager/hr/
// payroll_accountant, not by site_manager — the same split `rules.rule_set.activate`
// draws. Mirrors `MeResponse` (`app/src/api/auth.ts`).

const ME_PROJECT_MANAGER = {
  user: { id: '01USER0000000000000PM01', login: 'pm@tajwal.jo', display_name: 'مدير المشروع' },
  realm: 'staff',
  roles: ['project_manager'],
  // matrix.ts: project_manager holds `rules.dry_run.run` and `rules.rule_set.activate`
  // (the activation side of the split) but NOT fork/retire/rebase (R2-004, rules-engine
  // QA run 02) — the authoring side ME_HR below holds instead.
  permissions: ['rules.dry_run.run', 'rules.rule_set.activate'],
  scopes: [],
  field_visibility: {},
}

/** `matrix.ts`: site_manager holds neither `rules.dry_run.run` nor
 *  `rules.rule_set.activate` — the gap the dry-run control must not paper over. */
const ME_SITE_MANAGER = {
  ...ME_PROJECT_MANAGER,
  user: { id: '01USER0000000000000SM01', login: 'sm@tajwal.jo', display_name: 'مدير موقع' },
  roles: ['site_manager'],
  permissions: [],
}

const v1Active: ApiRuleSetRow = {
  id: V1,
  legal_entity_id: 'TAJWAL',
  name: SYSTEM_SET_NAME,
  kind: 'system',
  status: 'active',
  version: 1,
  version_hash: 'h-v1-9c2f',
  effective_from: '2026-01-01',
  effective_to: null,
  forked_from_id: null,
  superseded_by: null,
  created_by: 'seed',
  activated_by: REEM,
}

const v2Draft: ApiRuleSetRow = {
  id: V2,
  legal_entity_id: 'TAJWAL',
  name: SYSTEM_SET_NAME,
  kind: 'system',
  status: 'draft',
  version: 2,
  version_hash: 'h-v2-41ab',
  // A draft has not been activated, so it has no effective date at all. Rendering
  // one anyway — today's date, or whatever `new Date(null)` produces — would tell a
  // payroll accountant that unreviewed rules are already in force.
  effective_from: null,
  effective_to: null,
  forked_from_id: V1,
  superseded_by: null,
  created_by: AHMAD,
  activated_by: null,
}

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = (rows: ApiRuleSetRow[]) => ({
  rows,
  total_row_count: rows.length,
  totals: {},
})

/**
 * `GET /api/rule-sets/{id}` — `RuleSetService.get()`'s return, camelCase, carrying
 * the two report ids the list row does not. The casing difference between this and
 * the list is in the landed code, not a slip here: the list is raw SQL, the detail
 * is the service object.
 */
function detailOf(
  row: ApiRuleSetRow,
  attached: { dryRunReportId: string | null; completenessReportId: string | null },
) {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    version: row.version,
    versionHash: row.version_hash,
    effectiveFrom: row.effective_from,
    forkedFromId: row.forked_from_id,
    supersededBy: row.superseded_by,
    createdBy: row.created_by,
    activatedBy: row.activated_by,
    dryRunReportId: attached.dryRunReportId,
    completenessReportId: attached.completenessReportId,
    rules: [
      {
        id: RULE_REST,
        ruleSetId: row.id,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'site', op: 'eq', value: 'JPMC' }] },
        priority: 100,
        scopeLevel: 3,
        templateId: TEMPLATE_REST,
        parameters: { enabled: true, multiplier: '1.2500' },
      },
    ],
  }
}

/**
 * `GET /api/rule-sets/{a}/diff/{b}` — `RuleSetDiff` (kernel/rules/index.ts).
 *
 * Note the parameter values: `templateMoney` parameters cross the wire as decimal
 * STRINGS ("1.5000"), never JS numbers, for the same reason money does — a float
 * that has lost a digit cannot be repaired downstream (INV-5).
 */
const DIFF_V1_TO_V2 = {
  added: [
    {
      id: RULE_OT,
      ruleSetId: V2,
      kind: 'ot_rule',
      targeting: {
        all: [
          { attr: 'site', op: 'eq', value: 'GLD' },
          { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
        ],
      },
      priority: 100,
      scopeLevel: 3,
      templateId: TEMPLATE_OT,
      parameters: { enabled: true, basic_hourly: '1.0000', premium_flat_hourly: '1.0500' },
      notes: 'يغلق فجوة رصدها فحص الاكتمال',
    },
  ],
  removed: [],
  changed: [
    {
      ruleId: RULE_REST,
      parameters: [{ name: 'multiplier', before: '1.2500', after: '1.5000' }],
    },
  ],
}

/**
 * `GET /api/dry-run-reports/{id}` — `DryRunReportController`'s response verbatim.
 *
 * Three rows are shown; six hundred and fifty were computed. That gap is the whole
 * point of the fixture: `total_row_count` and `totals` are the server's numbers over
 * the FULL population, and a screen that re-adds the three rows in front of it
 * reports a net change of 10.5770 JOD when the real one is 4,206.9060 — case L2's
 * 42,368 JOD, in miniature and in the browser this time.
 */
const DRY_RUN_REPORT_BODY = {
  id: DRY_RUN_REPORT,
  rule_set_id: V1,
  version_hash: 'h-v1-9c2f',
  period: '2026-05',
  status: 'complete',
  rows: [
    {
      subject: {
        legal_entity: 'TAJWAL',
        site: 'JPMC',
        department: 'الصيانة المركزية',
        attendance_type: 'شفتات',
        person_id: 'EMP-1042',
        tags: [],
        date: '2026-05-01',
      },
      before: '576.9230',
      after: '600.0000',
      delta: '23.0770',
      traceBeforeId: '01TRACE0000000000000000001',
      traceAfterId: '01TRACE0000000000000000002',
    },
    {
      subject: {
        legal_entity: 'TAJWAL',
        site: 'CEM',
        department: 'الإنتاج',
        attendance_type: 'شهري',
        person_id: 'EMP-2213',
        tags: [],
        date: '2026-05-01',
      },
      before: '480.0000',
      after: '480.0000',
      delta: '0.0000',
    },
    {
      subject: {
        legal_entity: 'TAJWAL',
        site: 'AMCO',
        department: 'الخدمات الفندقية',
        attendance_type: 'يوميات',
        person_id: 'EMP-3391',
        tags: [],
        date: '2026-05-01',
      },
      before: '412.5000',
      after: '400.0000',
      delta: '-12.5000',
    },
  ],
  // Kinds with no evaluator in P0 are reported as skipped, never as a zero delta
  // (spec §3). "No change" and "not computed" are different answers.
  skipped: [{ kind: 'rest_proration', reason: 'NotImplementedTemplate' }],
  total_row_count: 650,
  totals: { delta: '4206.9060' },
  trace_id: '01TRACE0000000000000000009',
  // RE-008/PD-568: the real per-kind preview. `queue_sla` is deliberately the ONE
  // `not_previewable` entry here, so the fixture proves both the ordinary rendering
  // AND the prominent-warning rendering in one report.
  kind_outcomes: [
    {
      kind: 'rest_day_multiplier',
      changed: true,
      status: 'computed',
      outcome: { evaluated_contracts: 12, total_delta: '4206.9060', sample_lines: [] },
    },
    {
      kind: 'income_tax',
      changed: false,
      status: 'computed',
      outcome: { note: 'لا فرق بين قواعد هذا النوع، ولا أثر منقول من نوع آخر — لا تغيير' },
    },
    {
      kind: 'queue_sla',
      changed: true,
      status: 'not_previewable',
      reason: 'money/payroll لم يسجّل معاينة الرواتب (payrollPreviewRegistry) في هذه العملية',
    },
  ],
  truncated: false,
  summary: {
    evaluated_contracts: 12,
    affected_contracts: 3,
    unaffected_contracts: 9,
    net_payroll_delta: '4206.9060',
    period_before_effective: false,
    reprocessing: { recordsRepaid: 8, recordsReclassified: 8, openPeriodsAffected: 1, proposedPeriodsSkipped: 2, closedPeriodsSkipped: 0 },
    not_previewable: [
      { kind: 'queue_sla', reason: 'money/payroll لم يسجّل معاينة الرواتب (payrollPreviewRegistry) في هذه العملية' },
    ],
  },
}

/** `activation.service.ts` guardrail 3a, envelope and Arabic message verbatim. */
const DRY_RUN_REQUIRED = {
  code: 'DryRunRequired',
  message_ar: 'التشغيل التجريبي مطلوب قبل الاعتماد — لا يوجد تقرير مكتمل لهذه النسخة',
  message_en:
    'a complete dry-run report bound to the current version hash is required before activation',
  details: { ruleSetId: V2, versionHash: 'h-v2-41ab', dryRunReportId: null },
  trace_id: '01TRACE0000000000000000010',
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
          message_en: `a09.spec.tsx has no route for ${method} ${url}`,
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
 * The seeded starting state: v1 active, both its reports attached, nothing else, and
 * a project_manager session (holds `rules.dry_run.run`) — a describe block below
 * overrides `GET /api/auth/me` where a case needs a session without it.
 */
function serveSeededState() {
  serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active]) })
  serve('GET', new RegExp(`^/api/rule-sets/${V1}$`), {
    body: detailOf(v1Active, {
      dryRunReportId: DRY_RUN_REPORT,
      completenessReportId: COMPLETENESS_REPORT,
    }),
  })
  serve('GET', new RegExp(`^/api/dry-run-reports/${DRY_RUN_REPORT}`), { body: DRY_RUN_REPORT_BODY })
  serve('GET', /^\/api\/auth\/me$/, { body: ME_PROJECT_MANAGER })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A9.path]}>
        <A09RuleSets screen={A9} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * The version list's row for `vN`. Rows are located by their version code because
 * every system rule set carries the same name — the version is what an accountant
 * points at when they ask which rules produced a given month.
 */
function versionRow(version: number): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(`v${version}`))
  if (!row) {
    throw new Error(
      `A-9 shows no row for v${version} — the version list is not reading GET /api/rule-sets`,
    )
  }
  return row
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/**
 * Bring the given version's detail into view and wait for it to arrive. Selecting a
 * row is how the approved layout switches the lower card; the helper keeps that
 * mechanic out of the tests so they read as statements about behaviour.
 *
 * The wait is on the detail request for THAT id, because the two report ids live
 * only on `GET /rule-sets/{id}` — the list SELECT does not carry them.
 */
async function select(version: number, id: string) {
  fireEvent.click(versionRow(version))
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/rule-sets/${id}$`)).length,
      `selecting v${version} sent no GET /api/rule-sets/${id} — the lower card is ` +
        'still reading the module-level fixture rather than the set it was told to show',
    ).toBeGreaterThan(0),
  )
}

/** Open whichever affordance holds the dry-run report — a tab today, per spec §5. */
function openDryRun() {
  const [control] = screen.queryAllByRole('button', {
    name: /التشغيل الجاف|التشغيل التجريبي/,
  })
  if (control) fireEvent.click(control)
}

/** Open the diff. spec §5 calls it a drawer; the approved layout has it as a tab. */
function openDiff() {
  const [control] = screen.queryAllByRole('button', { name: /الفرق/ })
  if (control) fireEvent.click(control)
}

/**
 * Walk the approved confirmation step. Activation is a sensitive action, so it is
 * confirmed rather than fired on one click (§4.4 G3) and it needs a written reason
 * (spec §2.7). The helper fills whatever field is offered and confirms, so the tests
 * below assert what reaches the server rather than the shape of the dialogue.
 */
function confirmActivation(reason: string) {
  const [field] = screen.queryAllByRole('textbox')
  if (field) fireEvent.change(field, { target: { value: reason } })
  const [confirm] = screen.queryAllByRole('button', { name: /تأكيد/ })
  if (confirm) fireEvent.click(confirm)
}

// ── the version list ────────────────────────────────────────────────────────

describe('the version list comes from GET /api/rule-sets', () => {
  it('renders the seeded system set with the status and effective date the server sent', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/rule-sets(\?|$)/).length,
        'A-9 never asked for GET /api/rule-sets — it is still reading the module-level VERSIONS',
      ).toBeGreaterThan(0),
    )

    const row = await waitFor(() => versionRow(1))
    // `active` is «نشط» in the screen's vocabulary, and the date is the server's
    // `effective_from`, not the prototype's 2025 fixture.
    expect(within(row).getByText('نشط')).toBeTruthy()
    expect(row.textContent, 'the active set shows the date its rules took effect').toContain(
      '01/01/2026',
    )
    expect(within(row).getByText(SYSTEM_SET_NAME)).toBeTruthy()
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))

    // `ريم الشوابكة` and the seven-version history exist only in `A09RuleSets.tsx`'s
    // module-level `VERSIONS`. CONVENTIONS §6 is explicit that a wired screen DELETES
    // its fake-data fallback rather than commenting it out, and this is why: a screen
    // that falls back on a stale list when a request fails shows a rule set that was
    // never activated, next to one that was, with nothing to tell them apart.
    expect(
      screen.queryAllByText('ريم الشوابكة'),
      'the prototype authors are still being rendered — the screen is reading VERSIONS',
    ).toHaveLength(0)
    expect(screen.queryAllByText('أحمد الرياحي')).toHaveLength(0)
    expect(() => versionRow(7), 'the prototype had seven versions; the server sent one').toThrow()
  })

  it('renders every status the API can send as Arabic, and never leaks the raw enum', async () => {
    // A rule set moves draft → dry_run_ready → active → superseded, and a withdrawn
    // one is retired. All five reach this list. `dry_run_ready` and `superseded` are
    // words no Arabic-speaking payroll accountant should ever be shown.
    const wide: ApiRuleSetRow[] = [
      { ...v1Active, id: `${V1}A`, version: 1, status: 'superseded', effective_from: '2025-01-01', effective_to: '2025-12-31', superseded_by: `${V1}B` },
      { ...v1Active, id: `${V1}B`, version: 2, status: 'retired', effective_from: '2025-06-01', effective_to: '2025-12-31' },
      { ...v1Active, id: `${V1}C`, version: 3, status: 'dry_run_ready', effective_from: null, activated_by: null },
      { ...v1Active, id: `${V1}D`, version: 4, status: 'active', effective_from: '2026-01-01', effective_to: null },
      { ...v2Draft, id: `${V1}E`, version: 5 },
    ]
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf(wide) })
    mount()

    await waitFor(() => versionRow(1))

    for (const status of ['draft', 'dry_run_ready', 'active', 'superseded', 'retired']) {
      expect(
        screen.queryAllByText(new RegExp(status)),
        `«${status}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
    expect(within(versionRow(4)).getByText('نشط')).toBeTruthy()
    expect(within(versionRow(5)).getByText('مسوّدة')).toBeTruthy()

    // A closed window states when it closed; the open one says so instead of
    // showing a blank cell that reads as missing data.
    expect(versionRow(1).textContent).toContain('31/12/2025')
    expect(within(versionRow(4)).getByText('مستمر')).toBeTruthy()
  })

  it('shows no effective date at all for a draft, rather than inventing one', async () => {
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    mount()

    const row = await waitFor(() => versionRow(2))
    // `effective_from` is null until activation. `fmtDate` throws on null, so a
    // screen that hands it straight through takes the whole page down; one that
    // coerces it prints 01/01/1970 or today. Neither is a date these rules are
    // in force from, because they are not in force.
    expect(
      row.textContent,
      'a draft has no effective date — the cell must be empty, not fabricated',
    ).not.toMatch(/\d{2}\/\d{2}\/\d{4}/)
  })
})

// ── the active set and its attached reports (gate.md §3.2, first clause) ─────

describe('the active set shows the reports attached to it', () => {
  it('loads the dry-run report by the id the set carries', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)

    // gate.md §3.2 asks a human to confirm a dry-run report is *attached*. Attached
    // means the set's `dryRunReportId` resolves to a report the screen actually
    // fetches — not a panel that says "report available" over nothing.
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`/api/dry-run-reports/${DRY_RUN_REPORT}`)).length,
        'A-9 never fetched the report the active set points at',
      ).toBeGreaterThan(0),
    )
  })

  it('states the period the report was run over', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    // gate.md §3.5 runs the dry run for 2026-05. A report whose month is a fixed
    // caption rather than the report's own `period` will keep saying «تموز 2026»
    // long after somebody runs one for a different month.
    await waitFor(() =>
      expect(screen.getAllByText(/2026-05|أيار 2026/).length).toBeGreaterThan(0),
    )
  })

  it('names the kinds the dry run could not evaluate instead of scoring them zero', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    // spec §3: a kind with no evaluator yet is reported as skipped, never as a zero
    // delta. Folding `skipped` away tells the reader every rule was priced and
    // nothing moved — which is the one thing a dry run must never say falsely.
    await waitFor(() =>
      expect(
        screen.getAllByText(new RegExp(KIND_LABEL_AR.rest_proration)).length,
        'the skipped kinds are not on screen; a zero and a not-computed look identical',
      ).toBeGreaterThan(0),
    )
  })

  // RE-008/PD-568: every one of the 26 kinds, always — a real preview, not the old
  // cohort-monthly evaluator's «0 changed».
  it('shows a real per-kind outcome for a kind the old dry run could never price', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    await waitFor(() =>
      expect(
        screen.getAllByText(new RegExp(KIND_LABEL_AR.rest_day_multiplier)).length,
        'rest_day_multiplier is priced through the real payroll evaluator now, not skipped',
      ).toBeGreaterThan(0),
    )
  })

  it('reports proposed months skipped in the dry-run reprocessing summary', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    await waitFor(() =>
      expect((document.body.textContent ?? '').replace(/\s+/g, ' ')).toContain('و2 فترة مقترحة لن تُلمس'),
    )
  })

  // R2-UX-001 (rules-engine QA run 02): a MONEY_KINDS outcome that changed
  // (`rule_changed: true`) but priced to an exact zero (nobody matched) used to have
  // no `note` at all — `kindOutcomeText`'s own `if (!o.changed) return
  // String(out.note ?? 'لا تغيير')` branch silently fell back to the generic
  // "no change" text, indistinguishable from a kind that never had a rule touched.
  // `kind-preview.ts` now supplies that `note`; this only proves the SAME text
  // path A-9 already had renders it once it exists — no A-9 code changed for this.
  it('shows the changed-but-matched-nobody note instead of a generic «لا تغيير»', async () => {
    serveSeededState()
    serve('GET', new RegExp(`^/api/dry-run-reports/${DRY_RUN_REPORT}`), {
      body: {
        ...DRY_RUN_REPORT_BODY,
        kind_outcomes: [
          ...DRY_RUN_REPORT_BODY.kind_outcomes,
          {
            kind: 'ph_multiplier',
            changed: false,
            status: 'computed',
            outcome: {
              evaluated_contracts: 4,
              total_delta: '0.0000',
              sample_lines: [],
              rule_changed: true,
              matched_lines: 0,
              note: 'القاعدة تغيّرت لكن لم تُطبَّق على أي عقد من العقود المُقيَّمة — لا تغيير في المبلغ لأنها لم تُطابق أحداً',
            },
          },
        ],
      },
    })
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    await waitFor(() =>
      expect(
        screen.getAllByText(/لم تُطبَّق على أي عقد/).length,
        'a changed-but-zero-match outcome must show its own note, not the generic «لا تغيير»',
      ).toBeGreaterThan(0),
    )
  })

  it('shows a not_previewable kind prominently, never folded into the headline as a zero', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    await waitFor(() =>
      expect(
        screen.getAllByText(/لا يمكن معاينة أثر تغيير/).length,
        'a not_previewable kind must get its own prominent warning, not a silent absence',
      ).toBeGreaterThan(0),
    )
    // The headline KPI must say so explicitly rather than showing a bare, misleading
    // number while a kind could not be previewed.
    await waitFor(() =>
      expect(screen.getAllByText(/تعذّرت معاينة/).length, 'the KPI must name the gap, not hide it as a 0').toBeGreaterThan(0),
    )
    // The tab's own total line still reports the real net delta the fixture provides —
    // never zeroed just because one OTHER kind could not be previewed.
    await waitFor(() =>
      expect(screen.getAllByText(/4,?206\.9060/).length).toBeGreaterThan(0),
    )
  })
})

// ── the dry-run report table (gate.md §3.5, INV-9) ──────────────────────────

describe('the dry-run report table', () => {
  it('states the row count the server computed, not the number of rows on the page', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    await waitFor(() => expect(screen.getAllByText('EMP-1042').length).toBeGreaterThan(0))

    // INV-9. The server evaluated 650 subjects and said so; three of them are in
    // front of the reader. Both count phrasings in the design system —
    // `RowCount`'s «محسوب عن N …» and `DataTable`'s footer «الإجمالي عن N …» — are
    // primitives this task may not edit, so one of them must be fed the server's
    // number. A total that does not say what it counted is how 42,368 JOD went
    // missing behind a SUBTOTAL over a filtered range (case L2).
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text, 'the report states a count that is not the server\'s total_row_count').toMatch(
      /(محسوب عن|الإجمالي عن) 650/,
    )
  })

  it('shows the server\'s total delta, not a re-sum of the visible page', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    await waitFor(() => expect(screen.getAllByText('EMP-1042').length).toBeGreaterThan(0))

    // `totals.delta` is computed server-side over all 650 rows with `Money`
    // (CONVENTIONS §4). Adding up the three rendered rows gives 10.5770 — a number
    // that is wrong by 4,196 JOD and looks entirely plausible.
    // Grouped, as every amount in this UI has always been rendered and as this
    // file's own note two hundred lines above writes it. Grouping is a STRING
    // operation on the integer part (fmtMoneyString) — the fraction is passed
    // through at whatever scale the server declared, so the exactness INV-5 cares
    // about is untouched. Asserting the ungrouped form would have forced one
    // amount on this screen to render unlike every other.
    expect(screen.getAllByText('4,206.9060').length).toBeGreaterThan(0)
    expect(
      screen.queryAllByText('10.5770'),
      'the footer is re-adding the visible rows instead of showing the server total',
    ).toHaveLength(0)
  })

  it('renders each amount as the exact string the server sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    // Money is a string from the database to the pixel (INV-5, CONVENTIONS §6). The
    // golden line is "576.9230"; a round trip through `Number()` and the app's
    // three-decimal `fmtMoney` renders "576.923", and "0.0000" — a person the change
    // did not touch — becomes "0.000". Both look right. Neither is what was paid.
    const [golden] = await waitFor(() => {
      const found = screen.getAllByText('576.9230')
      if (found.length === 0) throw new Error('the golden line amount is not on screen')
      return found
    })
    expect(screen.queryAllByText('576.923'), 'the amount was reformatted as a float').toHaveLength(0)
    expect(screen.getAllByText('0.0000').length).toBeGreaterThan(0)
    expect(screen.queryAllByText('0.000')).toHaveLength(0)

    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic
    // page. `.num` is what carries that, whether it lands on the span or on the
    // numeric cell around it.
    expect(golden?.closest('.num'), 'the amount is not rendering through .num').toBeTruthy()
  })

  it('identifies each affected subject by the identity the report actually carries', async () => {
    serveSeededState()
    mount()
    await waitFor(() => versionRow(1))
    await select(1, V1)
    openDryRun()

    // A `DryRunRow.subject` is a `Partial<TargetingSubject>`: person id, site,
    // department, attendance type. There are no employee names in phase 0 — no
    // person table exists yet — so the row is identified by `person_id` and site,
    // and a negative delta must be attributable to somebody.
    const row = await waitFor(() => {
      const found = screen
        .getAllByRole('row')
        .find((candidate) => (candidate.textContent ?? '').includes('EMP-3391'))
      if (!found) throw new Error('the dry-run report is not rendering its subjects')
      return found
    })
    expect(within(row).getAllByText('-12.5000').length).toBeGreaterThan(0)
    expect(row.textContent).toContain('AMCO')
  })
})

// ── fork (gate.md §3.2, second clause) ──────────────────────────────────────

describe('fork', () => {
  it('posts to /rule-sets/{id}/fork with an Idempotency-Key and shows the new draft', async () => {
    serveSeededState()
    // R2-004: project_manager (`serveSeededState()`'s default session) is DENIED
    // `rules.rule_set.fork` — hr is the authoring-side holder that can actually fork.
    serve('GET', /^\/api\/auth\/me$/, { body: ME_HR })

    let forked = false
    serve('GET', /^\/api\/rule-sets(\?|$)/, () => ({
      body: listOf(forked ? [v1Active, v2Draft] : [v1Active]),
    }))
    serve('POST', new RegExp(`^/api/rule-sets/${V1}/fork$`), () => {
      forked = true
      return { body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }) }
    })

    mount()
    await waitFor(() => versionRow(1))

    fireEvent.click(screen.getByRole('button', { name: /تفريع/ }))

    const [fork] = await waitFor(() => {
      const posts = callsTo('POST', /\/fork$/)
      if (posts.length === 0) throw new Error('the fork control sent nothing')
      return posts
    })
    expect(fork?.url).toBe(`/api/rule-sets/${V1}/fork`)
    // A double-click on a slow connection must not produce two drafts to reconcile.
    expect(headerOf(fork?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // The list is the source of truth, so the mutation invalidates it rather than
    // splicing the response into local state — otherwise the draft on screen and
    // the draft on the server drift the moment anyone else forks too.
    const draft = await waitFor(() => versionRow(2))
    expect(within(draft).getByText('مسوّدة')).toBeTruthy()
  })
})

// ── R2-004 (rules-engine QA run 02): «تفريع»/«تفعيل» hide, not merely disable, for a
// role the matrix denies — matching canRetire/canRebase's own established pattern,
// and no longer relying on the server's 403 alone to tell a denied author it will fail.

describe('R2-004 · fork and activate hide behind their permission, not merely disable', () => {
  it('hides «تفريع» for a role denied rules.rule_set.fork (server would 403 it anyway)', async () => {
    serveSeededState() // default session: project_manager, denied fork per matrix.ts
    mount()
    await waitFor(() => versionRow(1))
    expect(screen.queryByRole('button', { name: /تفريع/ })).toBeNull()
  })

  it('shows «تفريع» for a role holding rules.rule_set.fork', async () => {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me$/, { body: ME_HR })
    mount()
    await waitFor(() => versionRow(1))
    expect(await waitFor(() => screen.getByRole('button', { name: /تفريع/ }))).toBeTruthy()
  })

  it('hides «تفعيل» for a role denied rules.rule_set.activate, even on a ready, non-stale draft', async () => {
    serveSeededState()
    // hr: fork/retire/rebase (matrix.ts) — NOT activate. A draft that is fully ready
    // (dry-run + completeness attached, not stale) is exactly the case R2-004's issue
    // named: readiness alone used to decide the button's disabled state, never this
    // permission, so a denied author viewing a ready draft would see it enabled.
    serve('GET', /^\/api\/auth\/me$/, { body: ME_HR })
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: DRY_RUN_REPORT, completenessReportId: COMPLETENESS_REPORT }),
    })
    serve('GET', new RegExp(`^/api/dry-run-reports/${DRY_RUN_REPORT}`), { body: DRY_RUN_REPORT_BODY })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    await settle()

    expect(screen.queryByRole('button', { name: 'تفعيل' })).toBeNull()
    // hr's own authoring control on the SAME draft stays visible — the new gate is
    // scoped to activate alone, not a blanket lockout of the card.
    expect(await waitFor(() => screen.getByRole('button', { name: 'حذف المسودة' }))).toBeTruthy()
  })
})

// ── the diff (spec §5) ──────────────────────────────────────────────────────

describe('the diff', () => {
  beforeEach(() => {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })
    serve('GET', /^\/api\/rule-sets\/[^/]+\/diff\/[^/]+$/, { body: DIFF_V1_TO_V2 })
  })

  it('asks for the diff from the set the draft was forked from, in that order', async () => {
    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    openDiff()

    // `forked_from_id` is what a draft is a change *to*. The argument order is
    // load-bearing: `/diff/{a}/{b}` reads forwards from a to b, so passing the
    // draft first turns every new rule into a deleted one and vice versa.
    const [diff] = await waitFor(() => {
      const requests = callsTo('GET', /\/diff\//)
      if (requests.length === 0) throw new Error('no diff was requested for the draft')
      return requests
    })
    expect(diff?.url).toBe(`/api/rule-sets/${V1}/diff/${V2}`)
  })

  it('renders a changed parameter with both values exactly as sent', async () => {
    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    openDiff()

    // A rest-day multiplier of 1.2500 became 1.5000. Template parameters are decimal
    // strings for the same reason money is; "1.25 → 1.5" is the same change rendered
    // by something that parsed them, and it hides how many places were specified.
    await waitFor(() => expect(screen.getAllByText('1.2500').length).toBeGreaterThan(0))
    expect(screen.getAllByText('1.5000').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/multiplier/).length).toBeGreaterThan(0)
  })

  it('renders an added rule, not only the changed ones', async () => {
    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    openDiff()

    // A rule that did not exist before is the most consequential kind of diff entry
    // — it is what closes a completeness gap, and what starts paying somebody who
    // was not being paid. A diff panel that renders `changed` and drops `added`
    // shows a smaller change than the one about to be activated.
    await waitFor(() => expect(screen.getAllByText(KIND_LABEL_AR.ot_rule).length).toBeGreaterThan(0))
    expect(screen.queryByText('ot_rule')).toBeNull()
    expect(screen.getAllByText(/GLD/).length).toBeGreaterThan(0)
  })
})

// ── activation (gate.md §3.2, third clause · DS-59) ─────────────────────────

describe('activate', () => {
  it('is disabled on a draft with no dry-run report, and says why on the page', async () => {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    const activate = await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ }))
    expect(
      (activate as HTMLButtonElement).disabled,
      'a draft with no dry-run report can be activated from the UI',
    ).toBe(true)

    // DS-59: a refusal is readable at a glance, never a message that only appears
    // after somebody tries. The reason is asserted through `aria-describedby` rather
    // than by hunting the page for sympathetic words, because the screen is already
    // full of prose about dry runs — the callout, the KPI tile, the tab label. What
    // has to be true is that ONE piece of rendered text is the reason THIS control is
    // dead, tied to it, and readable by whoever is looking (including a screen
    // reader). Prose floating elsewhere on the page is not an explanation.
    const describedBy = activate.getAttribute('aria-describedby')
    expect(
      describedBy,
      'the disabled activate button does not point at the reason it is disabled',
    ).toBeTruthy()
    const reason = document.getElementById(describedBy ?? '')
    expect(reason, `aria-describedby="${describedBy}" refers to nothing on the page`).toBeTruthy()
    // The screen's own vocabulary is «التشغيل الجاف», the API's message says
    // «التشغيل التجريبي». Either names the missing prerequisite; «غير متاح» does not.
    expect(reason?.textContent ?? '').toMatch(/تشغيل (جاف|تجريبي)/)
  })

  it('sends nothing when the disabled button is clicked', async () => {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    const activate = await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ }))
    fireEvent.click(activate)

    // The guardrail lives on the server, and it holds regardless. But a button that
    // looks live, opens a confirmation, and only then produces a refusal has walked
    // the user through a decision the system was never going to accept.
    expect(callsTo('POST', /\/activate$/)).toHaveLength(0)
  })

  it('shows the API\'s Arabic message when the server refuses with 409', async () => {
    // The report is attached, so the button is live — and the server still refuses,
    // because the hash it is bound to is one edit old. This is the case the UI
    // cannot pre-empt: whatever it knew was true when the page loaded.
    const readyDraft = { ...v2Draft, status: 'dry_run_ready' as const }
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, readyDraft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(readyDraft, {
        dryRunReportId: DRY_RUN_REPORT,
        completenessReportId: COMPLETENESS_REPORT,
      }),
    })
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/activate$`), {
      status: 409,
      body: DRY_RUN_REQUIRED,
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    const activate = await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ }))
    expect((activate as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(activate)

    confirmActivation('اعتماد تصحيح مضاعف يوم الراحة')

    await waitFor(() =>
      expect(
        screen.getAllByText(DRY_RUN_REQUIRED.message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The refusal replaces nothing. Losing the list to an error page means losing
    // the version the reader was comparing against, and the way back to it.
    expect(versionRow(1)).toBeTruthy()
  })

  it('carries a reason on the activation request', async () => {
    const readyDraft = { ...v2Draft, status: 'dry_run_ready' as const }
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, readyDraft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(readyDraft, {
        dryRunReportId: DRY_RUN_REPORT,
        completenessReportId: COMPLETENESS_REPORT,
      }),
    })
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/activate$`), {
      body: detailOf({ ...readyDraft, status: 'active' }, {
        dryRunReportId: DRY_RUN_REPORT,
        completenessReportId: COMPLETENESS_REPORT,
      }),
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ })))
    confirmActivation('اعتماد تصحيح مضاعف يوم الراحة')

    const [activate] = await waitFor(() => {
      const posts = callsTo('POST', /\/activate$/)
      if (posts.length === 0) throw new Error('activation sent nothing')
      return posts
    })

    // spec §2.7: `reason` is mandatory on a sensitive action and the API answers 422
    // without one. Sending an empty string to satisfy the schema would put a blank
    // line in the audit trail where the answer to "why were May's rules replaced?"
    // is supposed to be.
    const body = JSON.parse(String(activate?.init.body ?? '{}')) as { reason?: string }
    expect(typeof body.reason, 'the activation request carries no reason').toBe('string')
    expect((body.reason ?? '').trim().length, 'the reason is blank').toBeGreaterThan(0)
    expect(headerOf(activate?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })
})

// ── UX-003 / PD-563 (26 Sep QA run) ──────────────────────────────────────────

describe('UX-003 (PD-563) — the confirm modal states the real, automatic effect of activation, and the success callout reports it with numbers', () => {
  const readyDraft = { ...v2Draft, status: 'dry_run_ready' as const }

  function serveReadyV2() {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, readyDraft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(readyDraft, {
        dryRunReportId: DRY_RUN_REPORT,
        completenessReportId: COMPLETENESS_REPORT,
      }),
    })
  }

  it('states, before confirming, that open-period attendance is reprocessed automatically and proposed/closed months are untouched — and never claims activation itself re-prices a payslip', async () => {
    serveReadyV2()
    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ })))

    await waitFor(() =>
      expect(
        screen.getAllByText(/تُعاد حسبة سجلات الحضور من اليوم فصاعداً في الأشهر المفتوحة/).length,
        'the confirm modal never states the PD-563 automatic-reprocessing effect',
      ).toBeGreaterThan(0),
    )
    expect(screen.getAllByText(/لا تُمسّ الأشهر المقترحة أو المقفلة/).length).toBeGreaterThan(0)
    // The stale claim RE-fix review found: activation does not itself re-price a payslip.
    expect(screen.queryByText(/يعيد تسعير كشف رواتب فعلي/)).toBeNull()
    // But since A-9 mentions payroll at all here, it must say plainly a new run is
    // still needed to produce one.
    expect(screen.getAllByText(/يلزم تشغيل رواتب جديد/).length).toBeGreaterThan(0)
  })

  it('reports queued department/contract months and skipped frozen periods after activation', async () => {
    serveReadyV2()
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/activate$`), {
      body: {
        ...detailOf({ ...readyDraft, status: 'active' }, {
          dryRunReportId: DRY_RUN_REPORT,
          completenessReportId: COMPLETENESS_REPORT,
        }),
        reprocessing: {
          departmentMonthsQueued: 3,
          contractMonthsQueued: 2,
          proposedPeriodsSkipped: 1,
          closedPeriodsSkipped: 1,
        },
        queuedClassificationScopes: [
          { requestId: 'REQ-A09-1', scopeKind: 'department', scopeRef: 'DEPT-A09', period: '2026-09' },
        ],
      },
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ })))
    confirmActivation('اعتماد تعديل التقريب')

    await waitFor(() =>
      expect(
        screen.getAllByText(/جُدول تحديث التصنيف تلقائياً/).length,
        'the success callout does not report the durable background work',
      ).toBeGreaterThan(0),
    )
    const pageText = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(pageText).toMatch(/3 شهر قسم/)
    expect(pageText).toMatch(/2 شهر عقد/)
    expect(pageText).toMatch(/شهر مقترح دون تغيير/)
    expect(pageText).toMatch(/تُرك.*1.*شهر مقفل/)
  })

  it('reads as a real, expected zero when no month needed queued work', async () => {
    serveReadyV2()
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/activate$`), {
      body: {
        ...detailOf({ ...readyDraft, status: 'active' }, {
          dryRunReportId: DRY_RUN_REPORT,
          completenessReportId: COMPLETENESS_REPORT,
        }),
        reprocessing: {
          departmentMonthsQueued: 0,
          contractMonthsQueued: 0,
          proposedPeriodsSkipped: 0,
          closedPeriodsSkipped: 0,
        },
      },
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ })))
    confirmActivation('لا تعديل يستدعي إعادة حسبة')

    await waitFor(() =>
      expect(
        screen.getAllByText(/لم يُجدول تحديث لأي شهر بهذا التفعيل/).length,
        'a genuine zero must read as a real answer, not a blank or malformed sentence',
      ).toBeGreaterThan(0),
    )
    // Zero closed-period skips are not worth a clause — nothing was even in scope.
    expect(screen.queryByText(/شهر مقفل دون تغيير/)).toBeNull()
  })
})

// ── RE-dry-run: a draft can now be dry-run from the UI ──────────────────────
//
// Before this fix, `useDryRun` (`app/src/api/rules.ts`) was called nowhere — A-9
// only ever DISPLAYED an already-attached report and told the reader to "run a dry
// run" with no control that did so. A draft could therefore never earn the report
// `activation.service.ts` requires, and could never be activated from the UI at all.

describe('the dry-run control', () => {
  // The picker opens on the business clock's month (`MonthPicker`/`currentPeriod`);
  // pinned so the chosen period below is deterministic whatever day this suite runs.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-10T09:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function monthSelect(): HTMLSelectElement {
    const found = document.querySelector<HTMLSelectElement>('[data-month-picker] select')
    if (!found) throw new Error('the dry-run control has no MonthPicker')
    return found
  }

  function runControl() {
    return screen.queryAllByRole('button', { name: /^تشغيل جاف/ })
  }

  it('is shown on a draft for a session holding rules.dry_run.run, and hidden on the active set', async () => {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })

    mount()
    await waitFor(() => versionRow(1))

    // v1 is active — re-running a dry run against the set already in force is not an
    // affordance this screen offers.
    await select(1, V1)
    await settle()
    expect(runControl(), 'the active set shows a dry-run control it has no use for').toHaveLength(0)

    // v2 is the draft the fix is for.
    await select(2, V2)
    await waitFor(() =>
      expect(runControl().length, 'a draft with rules.dry_run.run shows no way to run a dry run').toBeGreaterThan(0),
    )
  })

  it('is hidden on a draft for a session without rules.dry_run.run', async () => {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me$/, { body: ME_SITE_MANAGER })
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/auth\/me$/).length,
        'A-9 never asked for GET /api/auth/me — the control cannot be reading a permission it never fetched',
      ).toBeGreaterThan(0),
    )
    await settle()
    expect(
      runControl(),
      'a session without rules.dry_run.run still sees «تشغيل جاف»',
    ).toHaveLength(0)
    // R2-004: no real role holds `rules.rule_set.activate` without `rules.dry_run.run`
    // too (matrix.ts: both are exactly {super_admin, project_manager} ∪ {hr,
    // payroll_accountant} for the latter) — site_manager correctly loses «تفعيل» now
    // as well, so this no longer isolates the dry-run gate from it. What this test
    // still owes: the dry-run gate denying ONE control must not blank the rest of the
    // draft's own card — checked here against the version header, which carries no
    // permission gate at all.
    expect(await waitFor(() => screen.getAllByText(/الإصدار/).length)).toBeGreaterThan(0)
  })

  it('shows progress after a queued dry run, then loads its completed report', async () => {
    serveSeededState()
    let ranDryRun = false
    let jobStatus: 'queued' | 'complete' = 'queued'
    let stream: { onmessage: ((event: MessageEvent) => void) | null } | undefined
    class FakeEventSource {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() { stream = this }
      close() { /* the page owns this stream until the job ends */ }
    }
    vi.stubGlobal('EventSource', FakeEventSource)
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), () => ({
      body: detailOf(
        v2Draft,
        ranDryRun
          ? { dryRunReportId: DRY_RUN_REPORT, completenessReportId: null }
          : { dryRunReportId: null, completenessReportId: null },
      ),
    }))
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/dry-run$`), (_match, init) => {
      dryRunStartInputSchema.parse(JSON.parse(String(init.body)))
      return { status: 202, body: { job_id: '01DRYRUNJOB00000000000001', status: 'queued' } }
    })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}/dry-run-jobs/01DRYRUNJOB00000000000001$`), () => ({
      body: { job_id: '01DRYRUNJOB00000000000001', status: jobStatus,
        report_id: jobStatus === 'complete' ? DRY_RUN_REPORT : null, error: null },
    }))

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    const run = await waitFor(() => screen.getByRole('button', { name: /^تشغيل جاف/ }))
    // A period the fixed clock's default month is not, so the request is checked
    // against a value the control had to be TOLD, not one it happened to open on.
    fireEvent.change(monthSelect(), { target: { value: '2026-05' } })
    expect(screen.getByTestId('a9-dry-run-effective-from')).toHaveProperty('value', '2026-05-01')
    fireEvent.click(run)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/dry-run$/)
      if (posts.length === 0) throw new Error('the dry-run control sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/rule-sets/${V2}/dry-run`)
    expect(JSON.parse(String(post?.init.body ?? '{}'))).toEqual({ period: '2026-05', effective_from: '2026-05-01' })

    await waitFor(() => expect(screen.getByTestId(TESTIDS.a9.dryRunProgress).textContent).toMatch(/انتظار|تشغيل/))

    jobStatus = 'complete'
    ranDryRun = true
    act(() => {
      stream?.onmessage?.({ data: JSON.stringify({
        type: 'rules.dry_run.progress', recipient_user_id: REEM,
        job_id: '01DRYRUNJOB00000000000001', rule_set_id: V2,
        status: 'complete', report_id: DRY_RUN_REPORT,
      }) } as MessageEvent)
    })

    // Completion invalidates the set detail and loads the durable report by id;
    // neither the 202 response nor the progress event contains report rows.
    await waitFor(() =>
      expect(screen.getAllByText('EMP-1042').length, 'the fresh report is not shown after the dry run succeeded').toBeGreaterThan(0),
    )
  })

  it('shows the API\'s Arabic message when the server refuses the dry run', async () => {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })
    const DRY_RUN_REFUSED = {
      code: 'Forbidden',
      message_ar: 'لا تملك صلاحية تشغيل تشغيل جاف لهذه المجموعة',
      message_en: 'not permitted to run a dry run for this rule set',
    }
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/dry-run$`), { status: 403, body: DRY_RUN_REFUSED })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^تشغيل جاف/ })))

    await waitFor(() =>
      expect(
        screen.getAllByText(DRY_RUN_REFUSED.message_ar).length,
        'the dry-run refusal came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The refusal replaces nothing — the version list and the draft card stay put.
    expect(versionRow(1)).toBeTruthy()
    expect(versionRow(2)).toBeTruthy()
  })
})

/**
 * `settle()` — a few empty microtask turns for a query that has nothing further to
 * wait on through `waitFor` (e.g. a permission check whose absence is the assertion
 * itself). Mirrors `app/test/pages/a02.spec.tsx`'s helper of the same name/purpose.
 */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

// ── RE-013 / RE-005 (26 Sep QA run) ──────────────────────────────────────────
//
// hr holds `rules.rule_set.fork`/`rules.rule_set.retire`/`rules.rule_set.rebase`
// (matrix.ts) — the authoring side of the split, same as project_manager holds
// `rules.rule_set.activate` on the activation side above.
const ME_HR = {
  ...ME_PROJECT_MANAGER,
  user: { id: '01USER0000000000000HR001', login: 'hr@tajwal.jo', display_name: 'الموارد البشرية' },
  roles: ['hr'],
  permissions: ['rules.dry_run.run', 'rules.rule_set.fork', 'rules.rule_set.retire', 'rules.rule_set.rebase'],
}

const V1_SUPERSEDED: ApiRuleSetRow = {
  ...v1Active,
  status: 'superseded',
  effective_to: '2026-09-26',
  superseded_by: `${V1}9`,
}
const V2_ACTIVE: ApiRuleSetRow = {
  ...v1Active,
  id: `${V1}9`,
  version: 2,
  status: 'active',
  effective_from: '2026-09-26',
  forked_from_id: V1,
}
const STALE_DRAFT: ApiRuleSetRow = {
  ...v2Draft,
  id: `${V1}8`,
  // A real stale fork would also be numbered v2 (fork() computes source.version+1
  // from whatever it forked, so two independent forks of v1 both land on 2) — given
  // a DIFFERENT number here purely so `versionRow(n)` below can find this row
  // unambiguously; RE-005's own "two same-version rows" ambiguity is a separate,
  // already-filed UX finding this fixture is not trying to re-litigate.
  version: 3,
  status: 'draft',
  forked_from_id: V1, // stale: v1 is superseded, V2_ACTIVE is current
}

const EMPTY_DIFF = { added: [], removed: [], changed: [] }

describe('RE-013 — a draft whose ancestor has been superseded shows a warning and cannot activate', () => {
  beforeEach(() => {
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([V1_SUPERSEDED, V2_ACTIVE, STALE_DRAFT]) })
    serve('GET', new RegExp(`^/api/rule-sets/${STALE_DRAFT.id}$`), {
      body: {
        ...detailOf(STALE_DRAFT, { dryRunReportId: DRY_RUN_REPORT, completenessReportId: COMPLETENESS_REPORT }),
        // RE-013 follow-up: `staleAgainst` is server-computed (`computeStaleAgainst()`)
        // and MUST be present for A-9 to detect staleness at all — it no longer
        // derives this from `activeRow` off the (possibly-paged, possibly-missing-
        // the-active-row) `GET /rule-sets` list.
        staleAgainst: { activeId: V2_ACTIVE.id, activeVersion: V2_ACTIVE.version, activeName: SYSTEM_SET_NAME },
      },
    })
    serve('GET', new RegExp(`^/api/rule-sets/${V1}/diff/${STALE_DRAFT.id}$`), { body: EMPTY_DIFF })
    serve('GET', new RegExp(`^/api/rule-sets/${V2_ACTIVE.id}/diff/${STALE_DRAFT.id}$`), { body: EMPTY_DIFF })
    serve('GET', new RegExp(`^/api/dry-run-reports/${DRY_RUN_REPORT}`), { body: DRY_RUN_REPORT_BODY })
    serve('GET', /^\/api\/auth\/me$/, { body: ME_HR })
  })

  it('shows the «مبنية على إصدار قديم» warning and disables «تفعيل»', async () => {
    // R2-004: `rules.rule_set.activate` and `rules.rule_set.rebase` are disjoint
    // (matrix.ts) — no role holds both, so this describe block's shared ME_HR session
    // (needed by the rebase test below) cannot see «تفعيل» at all. This case is about
    // the activator side of the split.
    serve('GET', /^\/api\/auth\/me$/, { body: ME_PROJECT_MANAGER })
    mount()
    await waitFor(() => versionRow(3))
    await select(3, STALE_DRAFT.id)

    await waitFor(() =>
      expect(
        screen.getAllByText(/مبنية على إصدار قديم/).length,
        'A-9 shows no staleness warning for a draft forked from a superseded set',
      ).toBeGreaterThan(0),
    )

    const activateButton = await waitFor(() => screen.getByRole('button', { name: 'تفعيل' }))
    expect((activateButton as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getAllByText(/أعد البناء على الإصدار الحالي|إعادة البناء/).length).toBeGreaterThan(0)
  })

  it('offers «إعادة البناء على الإصدار الحالي» and switches to the new draft it creates', async () => {
    const REBASED = `${V1}7`
    serve('POST', new RegExp(`^/api/rule-sets/${STALE_DRAFT.id}/rebase$`), {
      body: { ruleSetId: REBASED, addedCount: 0, removedCount: 0, changedCount: 1 },
    })
    serve('GET', new RegExp(`^/api/rule-sets/${REBASED}$`), {
      body: detailOf({ ...V2_ACTIVE, id: REBASED, version: 3, status: 'draft', forked_from_id: V2_ACTIVE.id }, {
        dryRunReportId: null,
        completenessReportId: null,
      }),
    })

    mount()
    await waitFor(() => versionRow(3))
    await select(3, STALE_DRAFT.id)

    const rebaseButton = await waitFor(() => screen.getByRole('button', { name: /إعادة البناء على الإصدار الحالي/ }))
    fireEvent.click(rebaseButton)

    await waitFor(() =>
      expect(
        callsTo('POST', new RegExp(`^/api/rule-sets/${STALE_DRAFT.id}/rebase$`)).length,
        'clicking «إعادة البناء» sent no POST /rule-sets/{id}/rebase',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/rule-sets/${REBASED}$`)).length,
        'A-9 did not switch to the newly rebased draft the server returned',
      ).toBeGreaterThan(0),
    )
  })

  it('detects staleness even when the active row is NOT on the current page of GET /rule-sets (RE-013 follow-up)', async () => {
    // The regression this fix exists for: the list omits V2_ACTIVE entirely — the
    // exact shape of "the active row is on another page" — yet the warning must
    // still show, because it now reads the server-computed `detail.staleAgainst`
    // (`GET /rule-sets/{id}`), never `rows.find(status==='active')` off this list.
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([V1_SUPERSEDED, STALE_DRAFT]) })
    // R2-004: same disjoint-permission reasoning as the case above — this one also
    // asserts against «تفعيل», which ME_HR (this describe's shared session) cannot see.
    serve('GET', /^\/api\/auth\/me$/, { body: ME_PROJECT_MANAGER })

    mount()
    await waitFor(() => versionRow(3))
    await select(3, STALE_DRAFT.id)

    await waitFor(() =>
      expect(
        screen.getAllByText(/مبنية على إصدار قديم/).length,
        'the active row was missing from the LIST, and the warning disappeared with it — staleness must not depend on that page',
      ).toBeGreaterThan(0),
    )
    // The version number named in the warning still comes from `staleAgainst`,
    // not from a row this page never had.
    expect(screen.getAllByText(/الإصدار النشط الآن هو v2/).length).toBeGreaterThan(0)
    const activateButton = await waitFor(() => screen.getByRole('button', { name: 'تفعيل' }))
    expect((activateButton as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the diff against the CURRENT active set, not only against the immediate (stale) parent', async () => {
    serve('GET', new RegExp(`^/api/rule-sets/${V2_ACTIVE.id}/diff/${STALE_DRAFT.id}$`), { body: DIFF_V1_TO_V2 })

    mount()
    await waitFor(() => versionRow(3))
    await select(3, STALE_DRAFT.id)
    openDiff()

    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/rule-sets/${V2_ACTIVE.id}/diff/${STALE_DRAFT.id}$`)).length,
        'A-9 never asked for the diff against the CURRENT active set',
      ).toBeGreaterThan(0),
    )
    expect(screen.getAllByText(/الفرق عن النسخة النشطة/).length).toBeGreaterThan(0)
  })
})

describe('RE-005 — a draft can be deleted', () => {
  beforeEach(() => {
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, v2Draft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(v2Draft, { dryRunReportId: null, completenessReportId: null }),
    })
    serve('GET', new RegExp(`^/api/rule-sets/${V1}/diff/${V2}$`), { body: EMPTY_DIFF })
    serve('GET', /^\/api\/auth\/me$/, { body: ME_HR })
  })

  it('shows «حذف المسودة» behind a confirmation before it calls the API', async () => {
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/retire$`), {
      body: detailOf({ ...v2Draft, status: 'retired' }, { dryRunReportId: null, completenessReportId: null }),
    })
    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)

    const deleteButton = await waitFor(() => screen.getByRole('button', { name: 'حذف المسودة' }))
    fireEvent.click(deleteButton)

    // Clicking the trigger alone must not call the API — a confirmation stands between.
    await settle()
    expect(callsTo('POST', new RegExp(`^/api/rule-sets/${V2}/retire$`))).toHaveLength(0)

    const confirmButtons = screen.getAllByRole('button', { name: /تأكيد الحذف/ })
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!)

    await waitFor(() =>
      expect(
        callsTo('POST', new RegExp(`^/api/rule-sets/${V2}/retire$`)).length,
        'confirming «حذف المسودة» sent no POST /rule-sets/{id}/retire',
      ).toBeGreaterThan(0),
    )
  })

  it('surfaces the server refusal when a non-draft set cannot be retired', async () => {
    const FROZEN_REFUSAL = {
      code: 'RuleSetFrozen',
      message_ar: 'مجموعة القواعد بحالة نشط ولا يمكن تعديلها (INV-15) — انسخها إلى مسودة جديدة',
      message_en: 'rule set is active and immutable (INV-15)',
    }
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/retire$`), { status: 409, body: FROZEN_REFUSAL })

    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: 'حذف المسودة' })))
    const confirmButtons = screen.getAllByRole('button', { name: /تأكيد الحذف/ })
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!)

    await waitFor(() =>
      expect(screen.getAllByText(FROZEN_REFUSAL.message_ar).length).toBeGreaterThan(0),
    )
  })
})

// ── E2E-R02-006 (owner ruling 27 Sep 2026) ───────────────────────────────────
//
// Activation used to always take effect from today, so a customer who loaded a
// historical month could never make corrected rules govern it. The dialog now offers
// «يسري من» (default today); a past date shows the open months it would recompute and
// is sent to the API as `effective_from`, with the reason still mandatory.

describe('E2E-R02-006 — the activation dialog backdates inside an open month', () => {
  const readyDraft = { ...v2Draft, status: 'dry_run_ready' as const }
  const PAST = '2026-05-15'

  const PREVIEW = {
    effectiveFrom: PAST,
    isPast: true,
    reasonRequired: true,
    allowed: true,
    refusalCondition: null,
    blockingMonth: null,
    recomputeMonths: ['2026-05', '2026-06'],
    clientFinalPreservedByMonth: { '2026-05': 160, '2026-06': 0 },
  }

  function serveReadyV2() {
    serveSeededState()
    serve('GET', /^\/api\/rule-sets(\?|$)/, { body: listOf([v1Active, readyDraft]) })
    serve('GET', new RegExp(`^/api/rule-sets/${V2}$`), {
      body: detailOf(readyDraft, {
        dryRunReportId: DRY_RUN_REPORT,
        completenessReportId: COMPLETENESS_REPORT,
      }),
    })
  }

  async function openDialogPastDate() {
    mount()
    await waitFor(() => versionRow(1))
    await select(2, V2)
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^تفعيل/ })))
    const dateField = (await waitFor(() => screen.getByTestId(TESTIDS.a9.effectiveFrom))) as HTMLInputElement
    return dateField
  }

  it('defaults «يسري من» to today, shows the recomputed months for a past date, and sends effective_from', async () => {
    serveReadyV2()
    serve('GET', new RegExp(`^/api/rule-sets/${V2}/activation-preview`), { body: PREVIEW })
    serve('POST', new RegExp(`^/api/rule-sets/${V2}/activate$`), {
      body: detailOf({ ...readyDraft, status: 'active' }, {
        dryRunReportId: DRY_RUN_REPORT,
        completenessReportId: COMPLETENESS_REPORT,
      }),
    })

    const dateField = await openDialogPastDate()
    expect(dateField.value, 'the date field must default to the business today').toBe(businessToday())

    fireEvent.change(dateField, { target: { value: PAST } })

    await waitFor(() =>
      expect(
        screen.getByTestId(TESTIDS.a9.recomputePreview).textContent,
        'the dialog must name the open months a backdate would recompute (E2E-R02-006)',
      ).toContain('أيار ٢٠٢٦'),
    )
    expect(screen.getByTestId(TESTIDS.a9.recomputePreview).textContent).toContain('حزيران ٢٠٢٦')
    expect(screen.getByTestId(TESTIDS.a9.recomputePreview).textContent).toContain(
      'أيار ٢٠٢٦ — 160 يوماً معتمداً من العميل تبقى على تصنيفها المعتمد',
    )
    expect(screen.getByTestId(TESTIDS.a9.recomputePreview).textContent).not.toContain('حزيران ٢٠٢٦ —')

    fireEvent.change(screen.getByTestId(TESTIDS.a9.activationReason), {
      target: { value: 'تصحيح قواعد موقع لشهر أيار بعد مراجعة البروفايل' },
    })
    fireEvent.click(screen.getByRole('button', { name: /تأكيد التفعيل/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/activate$/)
      if (posts.length === 0) throw new Error('activation sent nothing')
      return posts
    })
    const body = JSON.parse(String(post?.init.body ?? '{}')) as {
      reason?: string
      effective_from?: string
    }
    expect(body.effective_from, 'the chosen «يسري من» must travel to the API').toBe(PAST)
    expect((body.reason ?? '').trim().length, 'the reason must still be sent').toBeGreaterThan(0)
  })

  it('will not confirm a backdated activation without a reason', async () => {
    serveReadyV2()
    serve('GET', new RegExp(`^/api/rule-sets/${V2}/activation-preview`), { body: PREVIEW })

    const dateField = await openDialogPastDate()
    fireEvent.change(dateField, { target: { value: PAST } })

    const confirm = () => screen.getByRole('button', { name: /تأكيد التفعيل/ }) as HTMLButtonElement
    expect(confirm().disabled, 'a past date with no reason must not be confirmable').toBe(true)

    fireEvent.change(screen.getByTestId(TESTIDS.a9.activationReason), {
      target: { value: 'تصحيح قواعد شهر سابق' },
    })
    expect(confirm().disabled, 'with a reason, a backdated activation is confirmable').toBe(false)
  })

  it('names the first blocking month when the affected window crosses a closed month (PD-582)', async () => {
    serveReadyV2()
    serve('GET', new RegExp(`^/api/rule-sets/${V2}/activation-preview`), {
      body: {
        ...PREVIEW,
        allowed: false,
        refusalCondition: 'inside_closed',
        blockingMonth: '2026-04',
        recomputeMonths: [],
      },
    })

    const dateField = await openDialogPastDate()
    fireEvent.change(dateField, { target: { value: '2026-04-10' } })

    await waitFor(() =>
      expect(
        screen.getByTestId(TESTIDS.a9.activationRefusal).textContent,
        'the refusal must name the blocking month so the clerk knows which one to open',
      ).toContain('نيسان ٢٠٢٦'),
    )

    fireEvent.change(screen.getByTestId(TESTIDS.a9.activationReason), {
      target: { value: 'محاولة تفعيل بأثر رجعي' },
    })
    expect(
      (screen.getByRole('button', { name: /تأكيد التفعيل/ }) as HTMLButtonElement).disabled,
      'a refused date must not be confirmable even with a reason',
    ).toBe(true)
  })
})
