import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useForm, type FieldValues } from 'react-hook-form'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCOPE_LEVELS, TARGETING_ATTRS, conditionsOf, scopeLevelOf } from '@tajwal/contracts'
import type { Targeting } from '@tajwal/contracts'
import { SCREENS } from '../../src/nav/screens'
import A10RuleEditor from '../../src/pages/admin/A10RuleEditor'
import { ParamsForm } from '../../src/pages/admin/rule-editor/ParamsForm'
import type { TemplateRow } from '../../src/api/rules'
import { useMe } from '../../src/api/auth'
import { KIND_LABEL_AR } from '../../src/pages/admin/rule-editor/vocab'

/**
 * A-10, the rule editor, wired to the API (spec §5).
 *
 * Automates gate.md §3 check 3 in full — "A-10 on v2: add a `ph_multiplier` rule
 * targeting site JPMC **and** excluding one person; save; the scope level shows
 * `person`; try to save on v1 → locked («مقفل» badge, disabled fields, no error
 * toast — DS-59)" — and the A-10 half of check 4, the landing of A-12's fix link on
 * the named rule and parameter.
 *
 * The assertion this file exists for is the scope level. A rule that names one
 * person is a per-employee decision, and third meeting §4.2 is the agreement that
 * such a decision is filed openly as a rule at `scope_level = person` rather than
 * hidden in a column somewhere. The level is DECLARED by the author and VALIDATED
 * against the targeting on save (spec §1.2) — so an author who files a
 * person-specific rule at system level to duck a priority conflict is exactly the
 * failure the validation exists to stop, and A-10 is where they would try it. The
 * editor must therefore show `person` the moment a person condition is added, and
 * post that level, and it must get the level from `scopeLevelOf()` in
 * `@tajwal/contracts` rather than from a second ladder of its own — a second ladder
 * is a second answer to "how specific is this rule?", and the resolver only honours
 * one of them.
 *
 * The other half of the file is the parameter form. It is GENERATED from the
 * template's `parameter_schema` as returned by the API. A form hard-coded per kind
 * is a second copy of the schema living in the browser: the day a template version
 * adds a parameter, the server starts requiring a value the screen has no field for,
 * and the accountant gets a 422 they cannot act on.
 *
 * Fetch is stubbed with `vi.stubGlobal` rather than msw. tasks.md suggests msw, but
 * msw is not installed and `api-client.spec.ts` and `auth-boundary.spec.tsx` already
 * establish the stub pattern; one convention beats two. This is a deliberate
 * substitution, not an oversight.
 *
 * Written red in P0-T15's wave; made green by P0-T16.
 */

const A10 = SCREENS.find((s) => s.id === 'A-10')!

/**
 * The person the rule excludes. RE-003: `person_id` on the resolver's own subject
 * vector (`api/src/kernel/identity/rule-subject.ts`, `p.id AS person_id`) is
 * `person.id`, never the job number — phase 1 landed `GET /persons` and the picker
 * now reads it, so this is a `PersonListRow` (`packages/contracts`'s shape), not a
 * `@tajwal/seed-data` `EMPLOYEES` entry.
 */
const EXCLUDED = {
  id: '01PERSON00000000000JPMC1',
  master_job_number: '80010',
  name_ar: 'حسن كامل المومني',
  status: 'active' as const,
  sites: ['JPMC'],
  attendance_types: ['شفتات'] as const,
  tags: [],
  merged: false,
}

/* ── fixtures: the shapes `api/src/kernel/rules/index.ts` actually declares ──── */

/**
 * `TemplateRow`. `parameterSchema` is the JSON Schema the seed generates from the
 * Zod schema in `packages/contracts/src/rules/templates/` — every property required
 * and carrying a default (guardrail 1), money-like values as decimal STRINGS.
 */
const TEMPLATE_V1 = {
  id: 'TPL-PH-FLAT-1',
  kind: 'ph_multiplier',
  code: 'flat',
  templateVersion: 1,
  implementationKey: 'NotImplementedTemplate',
  parameterSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['enabled', 'multiplier'],
    properties: {
      enabled: { type: 'boolean', title: 'مفعّلة', default: true },
      multiplier: {
        type: 'string',
        title: 'المضاعف',
        pattern: '^-?\\d+(\\.\\d{1,4})?$',
        default: '1.5000',
      },
    },
  },
}

/**
 * The same template one version on, with a parameter added. `min_hours` carries no
 * `title` on purpose: the generated form must fall back to the property name rather
 * than dropping a field it has no Arabic label for. A dropped field is a parameter
 * the author cannot set and the server still requires.
 */
const TEMPLATE_V2 = {
  ...TEMPLATE_V1,
  id: 'TPL-PH-FLAT-2',
  templateVersion: 2,
  parameterSchema: {
    ...TEMPLATE_V1.parameterSchema,
    required: ['enabled', 'multiplier', 'min_hours'],
    properties: {
      ...TEMPLATE_V1.parameterSchema.properties,
      min_hours: { type: 'integer', default: 0 },
    },
  },
}

const TEMPLATES = [TEMPLATE_V1, TEMPLATE_V2]

/** `RuleRow`. The targeting is the contracts grammar, checked here at compile time. */
const RULE_SITE_AND_PERSON = {
  id: 'RUL-2200',
  ruleSetId: 'RS-V2',
  kind: 'ph_multiplier',
  targeting: {
    all: [
      { attr: 'site', op: 'eq', value: 'JPMC' },
      { attr: 'person', op: 'not_in', value: [EXCLUDED.id] },
    ],
  } as Targeting,
  priority: 20,
  scopeLevel: SCOPE_LEVELS.person,
  templateId: TEMPLATE_V1.id,
  // "2.0000", not 2. A single Number() on the way to the input renders "2" and
  // INV-5 is over on the browser side, quietly, four decimal places at a time.
  parameters: { enabled: true, multiplier: '2.0000' },
  notes: 'مضاعف العطل الرسمية — الفوسفات باستثناء مشرف الوردية',
}

const RULE_SITE_ONLY = {
  id: 'RUL-2201',
  ruleSetId: 'RS-V2',
  kind: 'ph_multiplier',
  targeting: { all: [{ attr: 'site', op: 'eq', value: 'JPMC' }] } as Targeting,
  priority: 10,
  scopeLevel: SCOPE_LEVELS.site,
  templateId: TEMPLATE_V1.id,
  parameters: { enabled: true, multiplier: '1.5000' },
  notes: 'مضاعف العطل الرسمية — الفوسفات',
}

const RULE_ON_V1 = {
  ...RULE_SITE_ONLY,
  id: 'RUL-1100',
  ruleSetId: 'RS-V1',
  parameters: { enabled: true, multiplier: '1.7500' },
}

/** `RuleSetRow & { rules: RuleRow[] }` — what `GET /rule-sets/{id}` returns (spec §4). */
const DRAFT_V2 = {
  id: 'RS-V2',
  legalEntityId: 'LE-TAJWAL',
  name: 'قواعد النظام',
  kind: 'system',
  status: 'draft',
  version: 2,
  versionHash: null,
  effectiveFrom: null,
  forkedFromId: 'RS-V1',
  supersededBy: null,
  createdBy: 'seed',
  activatedBy: null,
  dryRunReportId: null,
  completenessReportId: null,
  rules: [RULE_SITE_AND_PERSON, RULE_SITE_ONLY],
}

const ACTIVE_V1 = {
  ...DRAFT_V2,
  id: 'RS-V1',
  status: 'active',
  version: 1,
  versionHash: 'a1b2c3',
  effectiveFrom: '2026-01-01',
  forkedFromId: null,
  createdBy: 'seed',
  activatedBy: 'U-1',
  dryRunReportId: 'DR-1',
  completenessReportId: 'CR-1',
  rules: [RULE_ON_V1],
}

const RULE_SETS: Record<string, unknown> = { 'RS-V2': DRAFT_V2, 'RS-V1': ACTIVE_V1 }

/* ── harness ────────────────────────────────────────────────────────────────── */

type Sent = { url: string; method: string; headers: Headers; body: Record<string, any> }

let sent: Sent[]
let saveReply: () => Response
let fetchMock: ReturnType<typeof vi.fn>

/**
 * Per-test additions to the shared fetchMock's GET routes — RE-003's own tests use
 * this to serve a real site/department/client/job_title/nationality/tag catalogue
 * WITHOUT changing what every test above them gets: those all rely on the OTHER
 * mapped attributes having no route at all, which is what makes `ConditionBuilder.tsx`
 * fall back to a freeform input and lets `change(..., 'JPMC')` keep working unmodified.
 */
let extraGetRoutes: Array<{ pattern: RegExp; body: unknown }>
function serveExtra(pattern: RegExp, body: unknown) {
  extraGetRoutes.push({ pattern, body })
}

/**
 * A response FACTORY, as in `api-client.spec.ts`: a body stream can be consumed
 * once, so every call builds a fresh Response rather than handing back a shared one.
 */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  sent = []
  extraGetRoutes = []
  saveReply = () => json(RULE_SITE_AND_PERSON)
  fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()

    if (method !== 'GET') {
      sent.push({
        url,
        method,
        headers: new Headers(init.headers as HeadersInit | undefined),
        body: init.body ? JSON.parse(String(init.body)) : {},
      })
      return saveReply()
    }

    if (url.startsWith('/api/rule-templates')) {
      return json({ rows: TEMPLATES, total_row_count: TEMPLATES.length })
    }
    if (url.startsWith('/api/rule-sets/staff-role-options')) {
      return json([{ id: 'ROLE-DH', code: 'department_head', name_ar: 'رئيس القسم' }])
    }
    // RE-003: the person picker's live cohort. Every OTHER mapped attribute
    // (site/department/client/job_title/nationality/tag) has no route here on
    // purpose — `ConditionBuilder.tsx` falls back to a freeform input when its
    // catalogue has not loaded, which is exactly what lets `addCondition()`'s plain
    // `change(..., 'JPMC')` above keep working unmodified.
    if (url.startsWith('/api/persons')) {
      return json({ rows: [EXCLUDED], total_row_count: 1 })
    }
    const setId = /^\/api\/rule-sets\/([^/?]+)/.exec(url)?.[1]
    if (setId && RULE_SETS[setId]) return json(RULE_SETS[setId])

    const extra = extraGetRoutes.find((route) => route.pattern.test(url))
    if (extra) return json(extra.body)

    return json({ code: 'NotFound', message_ar: 'غير موجود', message_en: 'not found' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/**
 * The deep link is A-10's address (spec §2.4, third meeting §4.3):
 * `/admin/rule-editor?set=<id>&rule=<id>&param=<name>`. No `rule` means a new rule
 * on that set — which is how gate §3.3 is performed: open v2, add a rule.
 */
function renderEditor(search: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/admin/rule-editor${search}`]}>
        <A10RuleEditor screen={A10} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const getUrls = () =>
  fetchMock.mock.calls.map((call) => String(call[0]))

function SavedRoleParameter() {
  const me = useMe()
  const form = useForm<FieldValues>({ defaultValues: { parameters: { escalates_to_role: 'department_head' } } })
  const template: TemplateRow = {
    id: 'TPL-QUEUE-SLA', kind: 'queue_sla', code: 'queue', templateVersion: 1,
    implementationKey: 'QueueSla',
    parameterSchema: {
      type: 'object', required: ['escalates_to_role'], properties: {
        escalates_to_role: { type: 'string', title: 'الدور الذي يستلم التصعيد', default: 'department_head' },
      },
    },
  }
  return <>
    <span>{JSON.stringify(me.data?.permissions ?? [])}</span>
    <ParamsForm template={template} disabled={false} register={form.register} control={form.control} setValue={form.setValue} errors={{}} />
  </>
}

/**
 * What the control labelled «مستوى النطاق» is telling the author. The screen may
 * keep the prototype's `<select>` (kept in step with the targeting) or render the
 * derived level read-only; either way this is the one place the author is told how
 * specific their rule is, and «شخص» is the word the prototype already uses for
 * `person`.
 */
function shownScopeLevel(): string {
  const control = screen.getByLabelText('مستوى النطاق')
  if (control instanceof HTMLSelectElement) {
    return (control.selectedOptions[0]?.textContent ?? control.value).trim()
  }
  return (control.textContent ?? '').trim()
}

/**
 * spec §4's endpoint table writes the rule payload in snake_case (`scope_level`,
 * `template_id`) — settled by RE-001: `envelope.spec.ts`'s HTTP-level 422 cases
 * already send that shape, and the wire body camelCase (`scopeLevel`) would only
 * match the service's OWN in-process type, not what a client posts.
 */
function declaredScopeLevel(body: Record<string, any>): unknown {
  return body.scope_level
}

const clickButton = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const change = (el: Element, value: string) => fireEvent.change(el, { target: { value } })

/**
 * Adds a condition to the ROOT group — the first «إضافة شرط» in the document, since
 * a nested group renders inside its parent. Every scenario here builds a flat
 * `all: [...]`; AND/OR nesting is the builder's own affair.
 */
const addCondition = () =>
  fireEvent.click(screen.getAllByRole('button', { name: /إضافة شرط/ })[0])

/* ── the screen reads the server, not its own module ────────────────────────── */

describe('A-10 gets its rule set and its templates from the API', () => {
  it('fetches the set named in the deep link and the template catalogue', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    await waitFor(() =>
      expect(
        getUrls().filter((u) => u.startsWith('/api/rule-sets/RS-V2')),
        'A-10 must load the rule set the deep link names',
      ).not.toHaveLength(0),
    )
    // spec §5: "template select → parameter form generated from parameter_schema".
    // The schema arrives from here and nowhere else.
    await waitFor(() =>
      expect(
        getUrls().filter((u) => u.startsWith('/api/rule-templates')),
        'the template catalogue and its parameter schemas come from GET /api/rule-templates',
      ).not.toHaveLength(0),
    )
  })

  it('shows the rules of the fetched set and none of the page-local fakes', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    // The rule the deep link names, by the human kind label; the opaque id is not
    // the editor's primary text.
    expect(await screen.findByText(KIND_LABEL_AR.ph_multiplier)).toBeTruthy()
    expect(screen.queryByText('RUL-2200')).toBeNull()
    // The prototype's hard-coded rule id and its invented sibling ladder. CONVENTIONS
    // §6 requires the fake-data fallback deleted, not commented out: a screen that
    // still has one will happily show yesterday's rules when a fetch fails, and the
    // person reading it has no way to tell.
    expect(screen.queryByText('RUL-041')).toBeNull()
    expect(screen.queryByText(/مضاعف الإضافي الافتراضي/)).toBeNull()
  })

  it('offers the templates the server returned rather than its own six', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    const select = (await screen.findByLabelText('قالب الاحتساب')) as HTMLSelectElement
    // Template versions are rows, never mutations (spec §1.2). If the select is built
    // from a literal in the screen, an activated set can point at a version the editor
    // cannot even name, and the author silently re-templates the rule on save.
    expect([...select.options].map((o) => o.value).sort()).toEqual(
      [TEMPLATE_V1.id, TEMPLATE_V2.id].sort(),
    )
  })
})

/* ── layer 1: the grammar is the contract's, not the screen's ───────────────── */

describe('the targeting builder speaks the contracts grammar', () => {
  it('offers exactly the closed attribute set', async () => {
    renderEditor('?set=RS-V2')
    addCondition()
    const attr = (await screen.findByLabelText('الخاصية')) as HTMLSelectElement
    // spec §2.1: the attribute set is CLOSED, and a condition on anything else is a
    // 422 at save time. A builder with its own list offers attributes the server will
    // reject (the prototype's `ssEnrolled` and `hireDate`) and hides ones it needs —
    // `person` above all, without which gate §3.3 cannot be performed at all.
    expect([...attr.options].map((o) => o.value).sort()).toEqual([...TARGETING_ATTRS].sort())
  })

  it('offers a tag has and lacks, and nothing else', async () => {
    renderEditor('?set=RS-V2')
    addCondition()
    const attr = (await screen.findByLabelText('الخاصية')) as HTMLSelectElement
    change(attr, 'tag')
    const op = screen.getByLabelText('العملية') as HTMLSelectElement
    // `conditionSchema` refuses `tag eq`. Offering it produces a form that submits and
    // then fails, which teaches the author to distrust the whole screen.
    expect([...op.options].map((o) => o.value).sort()).toEqual(['has', 'lacks'])
  })
})

/* ── RE-003: the value pickers read the live database, not @tajwal/seed-data ── */

describe('the targeting value pickers read the live catalogue', () => {
  // The exact repro from the QA run: a real site named identically to a
  // `@tajwal/seed-data` demo entry, but with the real site's own database id — the
  // one thing that actually matters at resolution time.
  const SITE_PHOSPHATE = { id: 'dd8151159a25fc5ea014d085e3', name_ar: 'الفوسفات — الشيدية' }
  const DEPT_QA_PHX = { id: '01M3CRGXNHA5NKZX0BTBS059P0', name_ar: 'قسم QA-PHX-D1' }
  const CLIENT_REAL = { id: 'CL-REAL-01', name_ar: 'شركة سمنترا' }
  const JOB_TITLE_REAL = { id: 'JT-REAL-01', name_ar: 'مشغّل رافعة' }
  const NATIONALITY_REAL = { id: 'NAT-REAL-01', name_ar: 'أردني' }
  const TAG_REAL = { id: 'TAG-REAL-01', name_ar: 'دوام ليلي', retired_at: null }
  const TAG_RETIRED = { id: 'TAG-RETIRED-01', name_ar: 'تاغ مسحوب', retired_at: '2025-01-01T00:00:00Z' }

  async function openValuePicker(attr: string) {
    renderEditor('?set=RS-V2')
    addCondition()
    change(await screen.findByLabelText('الخاصية'), attr)
    return (await screen.findByLabelText('القيمة')) as HTMLSelectElement
  }

  it('site: offers the real site id under the demo-lookalike Arabic name, and saves that id', async () => {
    serveExtra(/^\/api\/sites/, { rows: [SITE_PHOSPHATE], total_row_count: 1 })
    const picker = await openValuePicker('site')

    // The seed catalogue's own "الفوسفات — الشيدية" carries id `'JPMC'` — RE-003's
    // whole point is that the two must never be interchangeable.
    expect(picker.tagName, 'no live sites loaded yet — the field should still offer one to pick, not stay a freeform box once data exists').toBe('SELECT')
    const options = [...picker.options]
    expect(options.some((o) => o.value === SITE_PHOSPHATE.id && o.textContent === SITE_PHOSPHATE.name_ar)).toBe(true)
    expect(options.some((o) => o.value === 'JPMC'), 'the seed id must not appear now that live data answered').toBe(false)

    change(picker, SITE_PHOSPHATE.id)
    change(await screen.findByLabelText('نوع القاعدة'), 'ph_multiplier')
    change(await screen.findByLabelText('قالب الاحتساب'), TEMPLATE_V1.id)
    clickButton(/حفظ/)

    await waitFor(() => expect(sent).toHaveLength(1))
    const conditions = conditionsOf(sent[0].body.targeting as Targeting)
    expect(conditions[0].value).toBe(SITE_PHOSPHATE.id)
  })

  it('department: is pickable at all, by its real id — RE-003\'s named "cannot be expressed" gap', async () => {
    serveExtra(/^\/api\/departments/, { rows: [DEPT_QA_PHX], total_row_count: 1 })
    const picker = await openValuePicker('department')

    expect(picker.tagName).toBe('SELECT')
    const options = [...picker.options]
    // The seed catalogue's 27 demo department NAMES never included this one — that
    // was RE-003's "no way at all through the UI" half.
    expect(options.some((o) => o.value === DEPT_QA_PHX.id && o.textContent === DEPT_QA_PHX.name_ar)).toBe(true)
  })

  it('client, job_title and nationality each offer the live row\'s id, not a seed one', async () => {
    serveExtra(/^\/api\/clients/, { rows: [CLIENT_REAL], total_row_count: 1 })
    serveExtra(/^\/api\/job-titles/, { rows: [JOB_TITLE_REAL], total_row_count: 1 })
    serveExtra(/^\/api\/lookups\/nationalities/, { rows: [NATIONALITY_REAL], total_row_count: 1 })

    for (const [attr, row] of [
      ['client', CLIENT_REAL],
      ['job_title', JOB_TITLE_REAL],
      ['nationality', NATIONALITY_REAL],
    ] as const) {
      cleanup()
      const picker = await openValuePicker(attr)
      expect(picker.tagName, `${attr}'s value control did not become a live-backed select`).toBe('SELECT')
      const options = [...picker.options]
      expect(
        options.some((o) => o.value === row.id && o.textContent === row.name_ar),
        `${attr} does not offer ${row.id} (${row.name_ar})`,
      ).toBe(true)
    }
  })

  it('tag: offers the live id (what the resolver actually compares), and excludes a retired one', async () => {
    serveExtra(/^\/api\/tags/, { rows: [TAG_REAL, TAG_RETIRED], total_row_count: 2 })
    const picker = await openValuePicker('tag')

    expect(picker.tagName).toBe('SELECT')
    const options = [...picker.options]
    // The rule subject vector resolves tag conditions against tag ids.
    expect(options.some((o) => o.value === TAG_REAL.id && o.textContent === TAG_REAL.name_ar)).toBe(true)
    expect(options.some((o) => o.value === TAG_RETIRED.id), 'a retired tag must not still be offered').toBe(false)
  })

  it('grade: offers archived title-scoped grade ids labelled with the title and grade code', async () => {
    const title = { id: 'JT-GRADE-01', name_ar: 'مشغّل رافعة', archived_at: '2026-01-01' }
    const grade = { id: 'GRADE-REAL-01', job_title_id: title.id, code: 'B', name_ar: 'خبير', archived_at: '2026-01-01' }
    serveExtra(/^\/api\/job-titles(\?|$)/, { rows: [title], total_row_count: 1 })
    serveExtra(new RegExp(`^/api/job-titles/${title.id}/grades(?:\\?|$)`), {
      rows: [grade], total_row_count: 1,
    })
    await openValuePicker('grade')
    await waitFor(() => expect(screen.getByLabelText('القيمة').tagName).toBe('SELECT'))
    const picker = screen.getByLabelText('القيمة') as HTMLSelectElement

    expect(picker.tagName).toBe('SELECT')
    expect([...picker.options].some((option) => option.value === grade.id && option.textContent === 'مشغّل رافعة · B')).toBe(true)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes(`/job-titles/${title.id}/grades?`) && String(url).includes('include_archived=true'))).toBe(true)
  })
})

/* ── the centrepiece: gate §3 check 3 ───────────────────────────────────────── */

describe('the scope level follows the targeting (third meeting §4.2)', () => {
  it('moves to person the moment one person is excluded', async () => {
    renderEditor('?set=RS-V2')
    await screen.findByLabelText('نوع القاعدة')

    // A new rule targets nobody until its author says otherwise.
    expect(screen.queryAllByLabelText('الخاصية')).toHaveLength(0)

    // Condition 1 — site JPMC. While it is the only row its controls are unambiguous.
    addCondition()
    change(await screen.findByLabelText('الخاصية'), 'site')
    change(screen.getByLabelText('العملية'), 'eq')
    change(screen.getByLabelText('القيمة'), 'JPMC')
    expect(shownScopeLevel()).toContain('موقع')

    // Condition 2 — everyone matching the rest, except one person.
    addCondition()
    const attrs = screen.getAllByLabelText('الخاصية')
    change(attrs[attrs.length - 1], 'person')
    const ops = screen.getAllByLabelText('العملية')
    change(ops[ops.length - 1], 'not_in')
    const picker = screen.getByLabelText('الأشخاص') as HTMLSelectElement
    change(picker, EXCLUDED.id)

    // The picker names people. A payroll accountant cannot check an exclusion list of
    // job numbers against the person they meant to exclude.
    expect(picker.selectedOptions[0]?.textContent ?? '').toContain(EXCLUDED.name_ar)

    // gate §3.3, the visible half: adding the person condition moves the rule up the
    // chain on its own. If it does not, an author can leave the level at «موقع» and
    // the resolver will let a site rule outrank a rule about one named person.
    expect(shownScopeLevel()).toContain('شخص')
  })

  it('posts the person scope level, the person id and the priority', async () => {
    renderEditor('?set=RS-V2')
    change(await screen.findByLabelText('نوع القاعدة'), 'ph_multiplier')
    change(await screen.findByLabelText('قالب الاحتساب'), TEMPLATE_V1.id)

    addCondition()
    change(await screen.findByLabelText('الخاصية'), 'site')
    change(screen.getByLabelText('العملية'), 'eq')
    change(screen.getByLabelText('القيمة'), 'JPMC')

    addCondition()
    const attrs = screen.getAllByLabelText('الخاصية')
    change(attrs[attrs.length - 1], 'person')
    const ops = screen.getAllByLabelText('العملية')
    change(ops[ops.length - 1], 'not_in')
    change(screen.getByLabelText('الأشخاص'), EXCLUDED.id)

    change(screen.getByLabelText('الأولوية'), '30')
    clickButton(/حفظ/)

    await waitFor(() => expect(sent).toHaveLength(1))
    const save = sent[0]
    expect(save.method).toBe('POST')
    expect(save.url).toBe('/api/rule-sets/RS-V2/rules')
    // A double-click on save must not file the rule twice (CONVENTIONS §4).
    expect(save.headers.get('Idempotency-Key')).toBeTruthy()

    const body = save.body
    expect(body.kind).toBe('ph_multiplier')
    expect(body.priority).toBe(30)
    // RE-001: the server's own type (`kernel/rules/index.ts`) and `saveRule()`'s
    // validator both read `template_id`, matching spec §4's endpoint table and
    // `envelope.spec.ts`'s HTTP-level 422 cases — `templateId` reaches the server as
    // `undefined` and every save fails regardless of kind, targeting or parameters.
    expect(body.template_id).toBe(TEMPLATE_V1.id)
    expect(body.templateId).toBeUndefined()

    // The AST, in the grammar the server validates with — not a private shape the
    // editor invented and the API has to guess at.
    const conditions = conditionsOf(body.targeting)
    expect(conditions.map((c) => [c.attr, c.op])).toEqual([
      ['site', 'eq'],
      ['person', 'not_in'],
    ])
    expect(conditions[0].value).toBe('JPMC')
    expect(conditions[1].value).toEqual([EXCLUDED.id])

    // The declared level equals the level the targeting implies. This is the exact
    // pair the API re-checks on save (spec §1.2); an editor that posts them apart is
    // an editor that has an opinion about scope, and only `scopeLevelOf` may.
    expect(scopeLevelOf(body.targeting)).toBe(SCOPE_LEVELS.person)
    expect(declaredScopeLevel(body)).toBe(SCOPE_LEVELS.person)

    // A brand-new rule (no `?rule=` deep link) carries no id — `saveRule()`'s
    // same-set-ownership check inserts one rather than mistaking this for an edit.
    expect(body.id).toBeUndefined()
  })
})

/* ── RE-001's second bug: an "edit" must update the rule, not duplicate it ──── */

describe('saving an existing rule sends its id, so the save updates it instead of duplicating it', () => {
  it('carries the deep-linked rule\'s own id', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    await screen.findByLabelText('المضاعف')
    clickButton(/حفظ/)

    await waitFor(() => expect(sent).toHaveLength(1))
    const body = sent[0].body
    // Before this fix, `A10RuleEditor.tsx`'s `onSubmit` built
    // `Omit<RuleRow, 'id' | 'ruleSetId'>` unconditionally — even for a rule opened via
    // `?rule=<id>` — so every "edit" reached the server with no id at all and
    // `saveRule()` inserted a fresh row every time.
    expect(body.id).toBe(RULE_SITE_AND_PERSON.id)
    expect(body.template_id).toBe(RULE_SITE_AND_PERSON.templateId)
  })
})

/* ── layer 3: the parameter form is generated ───────────────────────────────── */

describe('the parameter form is generated from parameter_schema', () => {
  it('renders one field per property, pre-filled with the default as a string', async () => {
    renderEditor('?set=RS-V2')
    change(await screen.findByLabelText('نوع القاعدة'), 'ph_multiplier')
    change(await screen.findByLabelText('قالب الاحتساب'), TEMPLATE_V1.id)

    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement
    expect(screen.getByLabelText('مفعّلة')).toBeTruthy()
    // Guardrail 1: every parameter has a default, so a rule is never partly specified.
    // "1.5000" and not "1.5": the default is a decimal string all the way from the
    // template row to the input, and a Number() anywhere on that path loses the
    // trailing places for good (INV-5).
    expect(multiplier.value).toBe('1.5000')
    // v1 has no min_hours; a form that shows one is not reading the schema.
    expect(screen.queryByLabelText('min_hours')).toBeNull()
  })

  it('follows the template version instead of a form hard-coded per kind', async () => {
    renderEditor('?set=RS-V2')
    change(await screen.findByLabelText('نوع القاعدة'), 'ph_multiplier')
    const template = await screen.findByLabelText('قالب الاحتساب')

    change(template, TEMPLATE_V1.id)
    await screen.findByLabelText('المضاعف')
    expect(screen.queryByLabelText('min_hours')).toBeNull()

    change(template, TEMPLATE_V2.id)
    // A template version that adds a parameter is a NEW row, never an edit (spec
    // §1.2). If the form is hard-coded per kind, v2's parameter has no input, the
    // author cannot supply it, and the save comes back 422 on a field they cannot
    // see. The label falls back to the property name because this property carries
    // no title — a field with an awkward label beats a missing field.
    expect(await screen.findByLabelText('min_hours')).toBeTruthy()
    expect(screen.getByLabelText('المضاعف')).toBeTruthy()
  })

  it('marks the offending input and posts nothing when a parameter fails the schema', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement

    change(multiplier, 'abc')
    clickButton(/حفظ/)

    // The message text is not asserted: it comes from the Zod schema in
    // `packages/contracts`, and a form that restates it in its own words has become a
    // second schema. What matters is that the error is bound to the field that caused
    // it — an author facing one form-wide "تعذّر الحفظ" has to guess which of five
    // parameters is wrong.
    await waitFor(() => expect(multiplier.getAttribute('aria-invalid')).toBe('true'))
    const describedBy = multiplier.getAttribute('aria-describedby')
    expect(describedBy, 'the invalid input must point at the message explaining it').toBeTruthy()
    expect((document.getElementById(describedBy!)?.textContent ?? '').trim().length).toBeGreaterThan(0)

    expect(screen.getByLabelText('مفعّلة').getAttribute('aria-invalid')).not.toBe('true')
    // Nothing left the browser: client-side validation is the same schema the server
    // holds, so a payload it rejects has no business being sent.
    expect(sent).toHaveLength(0)
  })

  // R2-005 (rules-engine QA run 02): a negative/zero/huge multiplier is a valid
  // decimal STRING (it matches the money-shape `pattern` the schema above declares),
  // so the pattern-only check the previous test exercises would let it through. The
  // business bound (`MONEY_PARAMETER_BOUNDS`, `@tajwal/contracts`, shared with the
  // server's `assertParametersValid`) is what this test is for.
  it.each(['-1.5000', '0.0000', '999999.0000'])(
    'marks the multiplier and posts nothing for an out-of-range value (%s)',
    async (value) => {
      renderEditor('?set=RS-V2&rule=RUL-2200')
      const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement

      change(multiplier, value)
      clickButton(/حفظ/)

      await waitFor(() => expect(multiplier.getAttribute('aria-invalid')).toBe('true'))
      const describedBy = multiplier.getAttribute('aria-describedby')
      expect(describedBy, 'the invalid input must point at the message explaining it').toBeTruthy()
      expect((document.getElementById(describedBy!)?.textContent ?? '').trim().length).toBeGreaterThan(0)

      expect(sent).toHaveLength(0)
    },
  )

  it('still accepts an ordinary, in-range multiplier', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement

    change(multiplier, '2.5000')
    clickButton(/حفظ/)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(multiplier.getAttribute('aria-invalid')).not.toBe('true')
  })
})

/* ── the server has the last word ───────────────────────────────────────────── */

describe('a 422 lands on the field the server named', () => {
  it('paints details.fields onto the inputs they address', async () => {
    saveReply = () =>
      json(
        {
          code: 'ValidationFailed',
          message_ar: 'تعذّر حفظ القاعدة — راجع الحقول المعلّمة',
          message_en: 'the rule payload failed validation',
          details: {
            fields: [
              {
                path: 'parameters.multiplier',
                code: 'invalid_string',
                message_ar: 'المضاعف يجب أن يكون رقماً عشرياً بأربع خانات على الأكثر',
                message_en: 'multiplier must be a decimal string with up to 4 places',
              },
            ],
          },
          trace_id: '01TRACE0000000000000000010',
        },
        422,
      )

    renderEditor('?set=RS-V2&rule=RUL-2200')
    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement
    change(multiplier, '9.9999')
    clickButton(/حفظ/)

    await waitFor(() => expect(sent).toHaveLength(1))
    // The server's own Arabic, verbatim. The client cannot know why the template
    // rejected a value — the schema lives on the template row and can change with a
    // version — so a generic "حدث خطأ" throws away the only usable half of the reply.
    // R2-007: the message now legitimately appears TWICE — inline under the field
    // (unchanged) and once more in the parameter-error summary (`ParamsForm`'s own
    // new Callout) — so `findAllByText`, never the ambiguity-refusing `findByText`.
    await waitFor(() =>
      expect(screen.getAllByText(/المضاعف يجب أن يكون رقماً عشرياً/).length).toBeGreaterThan(0),
    )
    // `details.fields[].path` is a dotted path into the payload precisely so a form
    // can bind without parsing prose (`packages/contracts/src/errors.ts`).
    await waitFor(() => expect(multiplier.getAttribute('aria-invalid')).toBe('true'))
    expect(screen.getByLabelText('مفعّلة').getAttribute('aria-invalid')).not.toBe('true')
  })
})

/* ── DS-59 ──────────────────────────────────────────────────────────────────── */

describe('a non-draft rule set is locked, not scolded (DS-59)', () => {
  it('disables the fields, shows «مقفل», and says nothing when an edit is attempted', async () => {
    renderEditor('?set=RS-V1&rule=RUL-1100')

    // INV-15: an activated set is frozen by a database trigger. The screen's job is to
    // make that legible before anyone types — DS-59's "الإقفال لازم يكون مقروء بنظرة،
    // مش برسالة خطأ عند المحاولة".
    expect((await screen.findAllByText('مقفل')).length).toBeGreaterThan(0)

    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement
    expect(multiplier.disabled).toBe(true)
    expect((screen.getByLabelText('الأولوية') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('قالب الاحتساب') as HTMLSelectElement).disabled).toBe(true)
    for (const attr of screen.getAllByLabelText('الخاصية')) {
      expect((attr as HTMLSelectElement).disabled).toBe(true)
    }
    expect((screen.getByRole('button', { name: /حفظ/ }) as HTMLButtonElement).disabled).toBe(true)

    // The value on screen is still the one v1 was activated with, in full precision.
    expect(multiplier.value).toBe('1.7500')

    // An author who tries anyway. (jsdom dispatches events at disabled controls that a
    // browser would swallow, so what is asserted afterwards is the consequence — that
    // nothing was sent and nobody was told off — not the keystroke itself.)
    change(multiplier, '3.0000')
    clickButton(/حفظ/)

    // No alarm, because nothing went wrong: the author looked at a version of the
    // rules that has already been used to pay people, and being told off for it is
    // both rude and uninformative.
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
    expect(screen.queryByText(/خطأ/)).toBeNull()
    expect(sent).toHaveLength(0)
  })
})

/* ── the A-10 half of gate §3 check 4 ───────────────────────────────────────── */

describe('the fix link from A-12 lands on the rule and the parameter it names', () => {
  it('selects the rule and focuses the parameter from the query string', async () => {
    // `completeness_report.rows[].fix_link` is
    // `/admin/rule-editor?set=<id>&rule=<id>&param=<name>` (spec §2.4). A finding you
    // cannot navigate to is noise, and a link that lands on the right screen but the
    // wrong rule is worse than noise — it invites an edit to the wrong rule.
    renderEditor('?set=RS-V2&rule=RUL-2200&param=multiplier')

    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement
    expect(screen.getAllByText(KIND_LABEL_AR.ph_multiplier).length).toBeGreaterThan(0)
    expect(screen.queryByText('RUL-2200')).toBeNull()
    expect(multiplier.value).toBe('2.0000')
    await waitFor(() => expect(document.activeElement).toBe(multiplier))
  })
})

/* ── RE-005 (26 Sep QA run): archiving a rule from a draft ──────────────────── */

const ME_WITH_ARCHIVE = {
  user: { id: '01USER0000000000000HR001', login: 'hr@tajwal.jo', display_name: 'الموارد البشرية' },
  realm: 'staff',
  roles: ['hr'],
  permissions: ['rules.rule.archive'],
  scopes: [],
  field_visibility: {},
}

describe('review finding (item 7, RE-003) — a truncated targeting catalogue is disclosed, not silent', () => {
  it('shows a warning when a picker catalogue (e.g. persons) is cut off at OPTION_PAGE', async () => {
    // A self-contained stub for this one test — `total_row_count` exceeds `rows`,
    // the exact shape `truncatedOf()` (query-plumbing.ts) reads as truncated.
    fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      const method = (init.method ?? 'GET').toUpperCase()
      if (method !== 'GET') return saveReply()
      if (url.startsWith('/api/rule-templates')) return json({ rows: TEMPLATES, total_row_count: TEMPLATES.length })
      if (url.startsWith('/api/persons')) return json({ rows: [EXCLUDED], total_row_count: 600 })
      const setId = /^\/api\/rule-sets\/([^/?]+)/.exec(url)?.[1]
      if (setId && RULE_SETS[setId]) return json(RULE_SETS[setId])
      return json({ code: 'NotFound', message_ar: 'غير موجود', message_en: 'not found' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderEditor('?set=RS-V2&rule=RUL-2200')
    await screen.findByLabelText('المضاعف')

    await waitFor(() =>
      expect(
        screen.getAllByText(/مقتطعة/).length,
        'A-10 gives no signal that a targeting picker catalogue is incomplete',
      ).toBeGreaterThan(0),
    )
  })
})

describe('RE-005 — a rule can be archived from a draft', () => {
  it('shows «أرشفة القاعدة» for a role that holds rules.rule.archive, and sends the archive request only after confirming', async () => {
    serveExtra(/^\/api\/auth\/me$/, ME_WITH_ARCHIVE)
    renderEditor('?set=RS-V2&rule=RUL-2200')
    await screen.findByLabelText('المضاعف')

    const archiveButton = await screen.findByRole('button', { name: /أرشفة القاعدة/ })
    fireEvent.click(archiveButton)

    // The trigger alone must not call the API.
    expect(sent.filter((s) => s.url.includes('/archive'))).toHaveLength(0)

    const confirmButtons = screen.getAllByRole('button', { name: /تأكيد الأرشفة/ })
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!)

    await waitFor(() =>
      expect(
        sent.filter((s) => s.method === 'POST' && s.url.includes('/rules/RUL-2200/archive')).length,
        'confirming «أرشفة القاعدة» sent no POST /rule-sets/{id}/rules/{ruleId}/archive',
      ).toBeGreaterThan(0),
    )
  })

  it('hides «أرشفة القاعدة» for a role that does not hold rules.rule.archive', async () => {
    serveExtra(/^\/api\/auth\/me$/, { ...ME_WITH_ARCHIVE, roles: ['site_manager'], permissions: [] })
    renderEditor('?set=RS-V2&rule=RUL-2200')
    await screen.findByLabelText('المضاعف')

    await waitFor(() => expect(screen.queryByRole('button', { name: /أرشفة القاعدة/ })).toBeNull())
  })

  it('hides «أرشفة القاعدة» once the set is no longer a draft (locked)', async () => {
    serveExtra(/^\/api\/auth\/me$/, ME_WITH_ARCHIVE)
    renderEditor('?set=RS-V1&rule=RUL-1100')
    await screen.findByLabelText('المضاعف')

    expect(screen.queryByRole('button', { name: /أرشفة القاعدة/ })).toBeNull()
  })
})

describe('A-10 queue SLA role parameter', () => {
  it('keeps the saved staff role selected after rule-authoring options load', async () => {
    serveExtra(/^\/api\/auth\/me$/, {
      user: { id: 'PAYROLL-USER', login: 'payroll@example.test', display_name: 'محاسب رواتب' },
      realm: 'staff', roles: ['payroll_accountant'], permissions: ['rules.rule.create'],
      scopes: [], field_visibility: {},
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <SavedRoleParameter />
      </QueryClientProvider>,
    )
    const picker = await screen.findByLabelText('الدور الذي يستلم التصعيد') as HTMLSelectElement
    await waitFor(() => expect(picker.options.length).toBeGreaterThan(1))
    expect(picker.value).toBe('department_head')
    expect(picker.selectedOptions[0]?.textContent).toBe('رئيس القسم')
    expect(await screen.findByText('["rules.rule.create"]')).toBeTruthy()
    expect(getUrls().some((url) => url.startsWith('/api/rule-sets/staff-role-options'))).toBe(true)
  })
})

/* ── UX-002 (26 Sep QA run): unsaved-changes protection ──────────────────────── */

describe('UX-002 — A-10 warns before an unsaved edit is discarded', () => {
  it('blocks a hard reload/close (beforeunload) once a field has been edited, and not before', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    const multiplier = (await screen.findByLabelText('المضاعف')) as HTMLInputElement

    // Nothing edited yet — beforeunload must not be interfered with.
    const cleanEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(cleanEvent)
    expect(cleanEvent.defaultPrevented).toBe(false)

    change(multiplier, '3.0000')
    await waitFor(() => expect(multiplier.value).toBe('3.0000'))

    const dirtyEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyEvent)
    expect(
      dirtyEvent.defaultPrevented,
      'an edited, unsaved rule must call preventDefault() on beforeunload',
    ).toBe(true)
  })

  it('confirms before an in-app navigation click discards an unsaved targeting edit (Layer 1, outside the form)', async () => {
    renderEditor('?set=RS-V2&rule=RUL-2200')
    await screen.findByLabelText('المضاعف')

    // A Layer-1 edit (remove a condition) touches NOTHING in react-hook-form's own
    // dirty state — this is the exact gap `targetingDirty` exists to cover. The
    // remove `IconButton` (ConditionBuilder.tsx) carries no aria-label, so it is
    // found by its icon's lucide class rather than by accessible name.
    const removeIcon = document.querySelector('button svg.lucide-trash-2')
    const removeButton = removeIcon?.closest('button')
    if (!removeButton) throw new Error('no remove-condition button found on the page')
    fireEvent.click(removeButton)

    const link = document.createElement('a')
    link.href = '/admin/rule-sets'
    link.textContent = 'إلى A-9'
    document.body.appendChild(link)

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(link)
    expect(confirmSpy, 'clicking an in-app link with unsaved Layer-1 edits must ask for confirmation').toHaveBeenCalled()

    confirmSpy.mockRestore()
    link.remove()
  })
})

/* ── PD-673 R9 / §12.0b: the exempt cohort's policy needs a reason to be saved ── */

describe('PD-673 R9 · A-10 warns before saving a non-fixed policy over the exempt cohort', () => {
  const RULE_REASONS = [
    { id: 'RCR-01', code: 'CONFIG_CORRECTION', name_ar: 'تصحيح إعداد', domain: 'rules-reasons', requires_note: false },
    { id: 'RCR-02', code: 'CLIENT_REQUEST', name_ar: 'طلب جهة', domain: 'rules-reasons', requires_note: false },
  ]

  /**
   * Drives the form to the exact configuration §12.0b's A-9/A-10 row describes: a
   * `fingerprint_exempt_policy` whose targeting names the exempt cohort.
   *
   * The `policy` parameter is left ABSENT rather than set to a value, and that is the
   * honest fixture rather than a shortcut: the server returns early only on the exact
   * `fixed_salary_no_premiums`, so an unset policy IS the non-fixed case the warning is
   * about. A fixture that spelled out `standard` would test a path the screen cannot
   * reach without a template this catalogue does not carry.
   */
  async function driveExemptCohortPolicy() {
    renderEditor('?set=RS-V2')
    change(await screen.findByLabelText('نوع القاعدة'), 'fingerprint_exempt_policy')
    addCondition()
    change(await screen.findByLabelText('الخاصية'), 'fingerprint_exempt')
    change(await screen.findByLabelText('العملية'), 'eq')
    change(await screen.findByLabelText('القيمة'), 'true')
  }

  it('shows the warning and refuses to save without a reason', async () => {
    serveExtra(/^\/api\/reason-codes/, { rows: RULE_REASONS, total_row_count: RULE_REASONS.length })
    await driveExemptCohortPolicy()

    // RED PROOF: the warning is the `exemptPolicyWarning` branch on `TESTIDS.a10.exemptPolicyWarning`,
    // computed by `exemptStandardPolicyWarning` from the rule kind, the policy parameter
    // and the targeting tree. Revert the helper to `return false` and this fails with
    // «Unable to find an element by: [data-testid="a10-exempt-policy-warning"]».
    const warning = await screen.findByTestId('a10-exempt-policy-warning')
    expect(warning.textContent ?? '').toContain('تُبقي المعفى من البصمة على احتساب ساعاته')
    // The remedy is named in the warning itself, not left for the operator to infer.
    expect(warning.textContent ?? '').toContain('سياسة الراتب الثابت')

    // A reason is MANDATORY, so the save is gated — §12.0b refuses the save being silent,
    // not the save itself.
    const save = await screen.findByTestId('a10-save')
    expect((save as HTMLButtonElement).disabled).toBe(true)
  })

  it('sends the chosen reason as reason_code_id once the save proceeds', async () => {
    serveExtra(/^\/api\/reason-codes/, { rows: RULE_REASONS, total_row_count: RULE_REASONS.length })
    await driveExemptCohortPolicy()

    const reason = await screen.findByTestId('a10-exempt-policy-reason')
    // A PICKER of referenceable reason codes, never a free-text box: the server's
    // `assertReferenceable('rules-reasons', …)` rejects a typed string as a note.
    expect([...(reason as HTMLSelectElement).options].map((o) => o.value)).toContain('RCR-01')
    change(reason, 'RCR-01')

    const save = await screen.findByTestId('a10-save')
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(save)

    // RED PROOF: `useSaveRule` only puts `reason_code_id` on the wire when
    // `reasonCodeId` is passed (`app/src/api/rules.ts`). Drop that spread and the body
    // has no reason at all — the server's `assertExemptPolicyConflictReasoned` would
    // answer `ReasonRequired` and this configuration could never be saved.
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]?.body).toMatchObject({ reason_code_id: 'RCR-01' })
  })

  it('does not warn for a rule that does not target the exempt cohort', async () => {
    serveExtra(/^\/api\/reason-codes/, { rows: RULE_REASONS, total_row_count: RULE_REASONS.length })
    renderEditor('?set=RS-V2')
    change(await screen.findByLabelText('نوع القاعدة'), 'fingerprint_exempt_policy')
    addCondition()
    change(await screen.findByLabelText('الخاصية'), 'site')
    change(await screen.findByLabelText('القيمة'), 'JPMC')

    // A warning that fires on configurations it should not describe is a warning
    // operators learn to dismiss — which is how a real one gets missed.
    // RED PROOF: `targetsExemptCohort` is the only place the `fingerprint_exempt` attr is
    // recognised; make it match any attribute and this fails on the present warning.
    expect(screen.queryByTestId('a10-exempt-policy-warning')).toBeNull()
  })
})
