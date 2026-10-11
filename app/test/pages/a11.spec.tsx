import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A11 from '../../src/pages/admin/A11SiteProfiles'
import { SCREENS } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * A-11 — site profiles, wired to the API (spec §5).
 *
 * Automates gate.md §3 check 6: *clone Phosphate → edit one parameter → the clone
 * passes completeness; apply to site is disabled with the phase-1 hint.* The first
 * two legs and the last are covered here; the completeness leg is A-12's screen and
 * stays a manual step (a11 never runs the check itself, it only produces the draft
 * that A-12 checks).
 *
 * Why this screen matters. Guardrail 4 (PRD §4.4) is the promise that configuring a
 * new site is *pick the nearest of four and adjust*, not forty empty fields. The
 * prototype keeps that promise with four profiles written into the file. The moment
 * the API is the source of truth, a hard-coded four is worse than none: an admin
 * clones «شهري ثابت» from the screen, the server clones something the screen has
 * never named, and the two disagree silently for as long as nobody looks. Hence the
 * first test is not "the list renders" but "the list is the server's list".
 *
 * The four seeded profiles are PHOSPHATE, MAINT, GOLDEN and SHUTDOWN
 * (`api/db/seed/site-profiles.ts`) — deliberately NOT the four Arabic labels the
 * prototype carries, so the fixtures below cannot pass by accident.
 *
 * Written red in P0-T17-tests; made green by P0-T17.
 *
 * Two notes on method:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not intercepted with msw. tasks.md
 *   suggests msw; msw is not installed, and `app/test/api-client.spec.ts` and
 *   `auth-boundary.spec.tsx` already establish a fetch-stub pattern in this
 *   directory. One convention beats two. Each stubbed reply is built INSIDE the
 *   mock implementation so every call gets a fresh `Response` — a body stream can
 *   only be consumed once (`api-client.spec.ts`'s factory note).
 *
 *   Two accessible names are part of this spec because the prototype has no such
 *   control yet: a per-profile button whose name contains «المعاملات» opens the
 *   parameter editor, and the phase-1 action's name contains «تطبيق». Everything
 *   else is queried by text a user would actually look for.
 */

const SCREEN = SCREENS.find((s) => s.id === 'A-11')!

// ---------------------------------------------------------------- fixtures
//
// Shapes are the landed ones, and the API is not uniform about case: rows that come
// straight out of SQL are snake_case (`site-profile.controller.ts`), rows that come
// back through a kernel service are camelCase (`kernel/rules/index.ts`'s
// `RuleSetRow` / `RuleRow` / `TemplateRow`). Both are reproduced verbatim rather
// than tidied, because a screen tidied against a shape the server never sends is a
// screen that passes its tests and fails on first login.

const PROFILE_ROWS = [
  {
    id: 'SP-PHOSPHATE',
    code: 'PHOSPHATE',
    name_ar: 'الفوسفات — شفتات',
    description: 'شفتات دوّارة — الأجر ÷ المطلوب، العلاوات ÷ 248',
    rule_set_id: 'RS-SP-PHOSPHATE',
    cloned_from_id: null,
    created_at: '2026-01-04T07:00:00.000Z',
  },
  {
    id: 'SP-MAINT',
    code: 'MAINT',
    name_ar: 'الصيانة — يوميات',
    description: 'يوميات — الأجر بالساعة على نسبة ثابتة 18/16',
    rule_set_id: 'RS-SP-MAINT',
    cloned_from_id: null,
    created_at: '2026-01-04T07:00:01.000Z',
  },
  {
    id: 'SP-GOLDEN',
    code: 'GOLDEN',
    name_ar: 'المثلث الذهبي — يوميات',
    description: 'يوميات — (الأساسي ÷ 12) × (الراتب ÷ 27)',
    rule_set_id: 'RS-SP-GOLDEN',
    cloned_from_id: null,
    created_at: '2026-01-04T07:00:02.000Z',
  },
  {
    id: 'SP-SHUTDOWN',
    code: 'SHUTDOWN',
    name_ar: 'الشت داون — دورة مقطوعة',
    description: 'دورة مقطوعة، 12 ساعة، ÷12',
    rule_set_id: 'RS-SP-SHUTDOWN',
    cloned_from_id: null,
    created_at: '2026-01-04T07:00:03.000Z',
  },
]

/** What `POST /site-profiles/{id}/clone` hands back — a new catalogue row whose id,
 *  code and draft rule set are the SERVER's, not the browser's. */
const PHOSPHATE_CLONE = {
  id: 'SP-01JCLONE0000000000000001',
  code: 'PHOSPHATE-2027',
  name_ar: 'الفوسفات — عقد 2027',
  description: 'تجربة تسعيرة العقد الجديد',
  rule_set_id: 'RS-01JCLONE0000000000000001',
  cloned_from_id: 'SP-PHOSPHATE',
  created_at: '2026-09-02T09:15:00.000Z',
}

/**
 * `GET /rule-templates` — `TemplateRow`, camelCase, `parameterSchema` being the JSON
 * Schema the seed generates from the Zod template (`api/db/seed/templates.ts`).
 * `multiplier` is money: a STRING with four decimal places, pattern and all.
 */
const PH_MULTIPLIER_TEMPLATE = {
  id: 'RT-ph_multiplier',
  kind: 'ph_multiplier',
  code: 'default',
  templateVersion: 1,
  parameterSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['enabled', 'multiplier'],
    properties: {
      enabled: { type: 'boolean', default: true },
      multiplier: { type: 'string', pattern: '^-?\\d+\\.\\d{4}$', default: '1.5000' },
    },
  },
  implementationKey: 'NotImplementedTemplate',
}

/** `GET /rule-sets/{id}` — `RuleSetRow & { rules: RuleRow[] }`, camelCase. */
const PHOSPHATE_RULE_SET = {
  id: 'RS-SP-PHOSPHATE',
  legalEntityId: 'TAJWAL',
  name: 'Site profile — PHOSPHATE',
  kind: 'site_profile',
  status: 'draft',
  version: 1,
  versionHash: null,
  effectiveFrom: null,
  forkedFromId: null,
  supersededBy: null,
  createdBy: 'seed',
  activatedBy: null,
  dryRunReportId: null,
  completenessReportId: null,
  rules: [
    {
      id: 'RULE-PHOSPHATE-ph_multiplier',
      ruleSetId: 'RS-SP-PHOSPHATE',
      kind: 'ph_multiplier',
      targeting: { all: [{ attr: 'site', op: 'not_in', value: ['$PROFILE'] }] },
      priority: 0,
      scopeLevel: 3,
      templateId: 'RT-ph_multiplier',
      // Deliberately NOT the template default of "1.5000": the form must show what
      // this profile says, not what the template would say if nobody had.
      parameters: { enabled: true, multiplier: '1.7500' },
    },
  ],
}

// ------------------------------------------------------------------ harness

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}

let requests: Recorded[] = []

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const list = (rows: unknown[]) => ({ rows, total_row_count: rows.length, totals: {} })
const profileList = (rows: Array<{ cloned_from_id: string | null }>, total = rows.length) => ({
  rows,
  total_row_count: total,
  totals: {
    original_count: rows.filter((row) => row.cloned_from_id === null).length,
    cloned_count: rows.filter((row) => row.cloned_from_id !== null).length,
  },
})

/**
 * Installs the fetch stub. `reply` returns the answer for one request, or
 * `undefined` for a route the test never set up — which comes back as a 501 naming
 * the route rather than as `undefined` unwrapping three components deep, so a
 * screen that reaches for an endpoint nobody planned says so out loud.
 */
function stubApi(reply: (req: Recorded) => { status?: number; body: unknown } | undefined) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      requests.push(recorded)
      const answer = reply(recorded)
      if (!answer) {
        return Promise.resolve(
          json(
            {
              code: 'RouteNotStubbed',
              message_ar: 'مسار لم يُهيَّأ في الاختبار',
              message_en: `${recorded.method} ${recorded.path}`,
            },
            501,
          ),
        )
      }
      return Promise.resolve(json(answer.body, answer.status ?? 200))
    }),
  )
}

/** The whole profiles screen answering happily — the baseline most tests start from. */
function stubHappyPath(overrides: (req: Recorded) => { status?: number; body: unknown } | undefined = () => undefined) {
  const cloned: Array<{ cloned_from_id: string | null }> = []
  stubApi((req) => {
    const override = overrides(req)
    if (override) return override
    if (req.method === 'GET' && req.path === '/api/site-profiles') {
      return { body: profileList([...PROFILE_ROWS, ...cloned]) }
    }
    if (req.method === 'POST' && /^\/api\/site-profiles\/[^/]+\/clone$/.test(req.path)) {
      const created = { ...PHOSPHATE_CLONE, name_ar: String(req.body?.['name_ar'] ?? PHOSPHATE_CLONE.name_ar) }
      cloned.push(created)
      return { body: created }
    }
    if (req.method === 'GET' && req.path === '/api/rule-sets/RS-SP-PHOSPHATE') {
      return { body: PHOSPHATE_RULE_SET }
    }
    if (req.method === 'GET' && req.path === '/api/rule-templates') {
      return { body: list([PH_MULTIPLIER_TEMPLATE]) }
    }
    return undefined
  })
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[SCREEN.path]}>
        <A11 screen={SCREEN} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const requestsMatching = (method: string, path: RegExp) =>
  requests.filter((r) => r.method === method && path.test(r.path))

/**
 * The action belonging to one profile, found by climbing out of that profile's name
 * until exactly one matching button is in scope. Picking the first button on the
 * page instead would silently act on whichever profile the server happened to list
 * first — and `GET /site-profiles` orders by `code`, so that is GOLDEN, not
 * PHOSPHATE.
 */
function actionNear(label: HTMLElement, name: RegExp): HTMLElement {
  let node: HTMLElement | null = label
  while (node) {
    const found = within(node).queryAllByRole('button', { name })
    if (found.length === 1) return found[0]!
    node = node.parentElement
  }
  throw new Error(`no single button matching ${name} near «${label.textContent}»`)
}

/** jsdom replaces the global `URL`, and `fileURLToPath` refuses the object that one
 *  produces — hence the string form, then plain path joining. */
const ADMIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/pages/admin')
const adminSource = (file: string) => readFileSync(resolve(ADMIN_DIR, file), 'utf8')

beforeEach(() => {
  requests = []
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ------------------------------------------------------------------- specs

describe('A-11 lists the profiles the server seeded', () => {
  it('renders the four seeded profiles and none of the prototype four', async () => {
    stubHappyPath()
    renderScreen()

    for (const row of PROFILE_ROWS) {
      expect(await screen.findByText(row.name_ar), `profile ${row.code} is missing`).toBeTruthy()
    }
    // The prototype's four are a different taxonomy («شهري ثابت» is a pay pattern,
    // PHOSPHATE is a site profile). Leaving them on screen next to live data gives
    // an admin two catalogues and no way to tell which one clone will act on.
    expect(screen.queryByText('شهري ثابت')).toBeNull()
    expect(screen.queryByText('شفتات دوّارة')).toBeNull()

    expect(requestsMatching('GET', /^\/api\/site-profiles$/).length).toBeGreaterThan(0)
  })

  it('follows the count the server states rather than counting the cards it drew', async () => {
    // INV-9 on the client side. A fifth profile exists the moment somebody clones
    // one, and `total_row_count` is how a paged list still tells the truth about
    // how many there are.
    stubHappyPath((req) =>
      req.method === 'GET' && req.path === '/api/site-profiles'
        ? { body: { rows: PROFILE_ROWS, total_row_count: 9, totals: {} } }
        : undefined,
    )
    renderScreen()

    await screen.findByText('الفوسفات — شفتات')
    expect(screen.getAllByText('9').length).toBeGreaterThan(0)
  })

  it('says the list failed instead of quietly showing an empty catalogue', async () => {
    // An empty profiles screen and a broken profiles screen look identical, and the
    // first one invites an admin to build a fifth profile that already exists.
    stubHappyPath((req) =>
      req.method === 'GET' && req.path === '/api/site-profiles'
        ? {
            status: 503,
            body: { code: 'ServiceUnavailable', message_ar: 'تعذّر تحميل البروفايلات', message_en: 'db down' },
          }
        : undefined,
    )
    renderScreen()

    expect(await screen.findByText(/تعذّر تحميل البروفايلات|تعذّر/)).toBeTruthy()
  })
})

describe('cloning a profile', () => {
  async function openCloneFor(nameAr: string) {
    renderScreen()
    const profile = await screen.findByText(nameAr)
    fireEvent.click(actionNear(profile, /استنساخ/))
    return await screen.findByLabelText(/اسم المسودة/)
  }

  it('posts the clone to the server and shows the copy the server made', async () => {
    stubHappyPath()
    const nameInput = await openCloneFor('الفوسفات — شفتات')

    fireEvent.change(nameInput, { target: { value: 'الفوسفات — عقد 2027' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء المسودة/ }))

    await waitFor(() =>
      expect(
        requestsMatching('POST', /\/clone$/).length,
        'cloning never reached POST /api/site-profiles/{id}/clone',
      ).toBe(1),
    )
    const posted = requestsMatching('POST', /\/clone$/)[0]!
    // The clone is of PHOSPHATE, by the id the server gave that profile — not by
    // an Arabic label, which is a display string and will be edited one day.
    expect(posted.path).toBe('/api/site-profiles/SP-PHOSPHATE/clone')
    expect(posted.body?.['name_ar']).toBe('الفوسفات — عقد 2027')
    // spec §4 marks clone idempotent; the key is what makes a double-submitted
    // modal one profile rather than two.
    expect(posted.headers.get('Idempotency-Key')).toBeTruthy()

    expect(await screen.findByText('الفوسفات — عقد 2027')).toBeTruthy()
  })

  it('shows the clone as a draft, because a profile is never activated', async () => {
    stubHappyPath()
    const nameInput = await openCloneFor('الفوسفات — شفتات')
    fireEvent.change(nameInput, { target: { value: 'الفوسفات — عقد 2027' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء المسودة/ }))

    await screen.findByText('الفوسفات — عقد 2027')
    // A profile's rule set is seeded `draft` and stays there: it is applied by
    // copying in phase 1, never activated (`api/db/seed/site-profiles.ts`). An
    // admin who reads the clone as live will expect it to affect payroll.
    expect(await screen.findByText(/مسوّدة/)).toBeTruthy()
  })

  it('shows the server-assigned profile name and keeps the generated id internal', async () => {
    stubHappyPath()
    const nameInput = await openCloneFor('الفوسفات — شفتات')
    fireEvent.change(nameInput, { target: { value: 'الفوسفات — عقد 2027' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء المسودة/ }))

    await screen.findByText('الفوسفات — عقد 2027')
    const cloneTitle = screen.getByText('الفوسفات — عقد 2027')
    expect(cloneTitle.closest(`[data-testid="${TESTIDS.a11.row}"]`)?.getAttribute('data-row-key')).toBeTruthy()
    expect(screen.queryByText(PHOSPHATE_CLONE.code)).toBeNull()
  })

  it('suggests a clone name with a counter', async () => {
    stubHappyPath()
    const nameInput = await openCloneFor('الفوسفات — شفتات')
    expect((nameInput as HTMLInputElement).value).toBe('الفوسفات — شفتات — نسخة معدَّلة 1')
  })

  it('re-reads the list from the server rather than trusting its own optimistic copy', async () => {
    stubHappyPath()
    const nameInput = await openCloneFor('الفوسفات — شفتات')
    const before = requestsMatching('GET', /^\/api\/site-profiles$/).length

    fireEvent.change(nameInput, { target: { value: 'الفوسفات — عقد 2027' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء المسودة/ }))

    // Server truth after a write, every time: the clone the server made may differ
    // from the one the browser asked for (a trimmed name), and
    // the row an admin then clicks must be the one that exists.
    await waitFor(() =>
      expect(
        requestsMatching('GET', /^\/api\/site-profiles$/).length,
        'the profiles list was not re-read from the server after the clone',
      ).toBeGreaterThan(before),
    )
  })

  it('shows nothing new when the clone is refused', async () => {
    stubHappyPath((req) =>
      req.method === 'POST' && /\/clone$/.test(req.path)
        ? {
            status: 409,
            body: {
              code: 'SiteProfileNameExists',
              message_ar: 'اسم الملف «الفوسفات — عقد 2027» مستخدم من قبل',
              message_en: 'profile name already exists',
              trace_id: '01TRACE0000000000000000011',
            },
          }
        : undefined,
    )
    const nameInput = await openCloneFor('الفوسفات — شفتات')
    fireEvent.change(nameInput, { target: { value: 'الفوسفات — عقد 2027' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء المسودة/ }))

    // A phantom row that survives a failed write is the worst outcome available: it
    // is edited, cloned again, and only disappears on the next refresh, by which
    // time somebody has spent an afternoon configuring nothing.
    const cloneDialog = screen.getByTestId(TESTIDS.a11.cloneDialog)
    expect(await within(cloneDialog).findByText(/اسم الملف «الفوسفات — عقد 2027» مستخدم من قبل/)).toBeTruthy()
    expect(screen.queryByText('الفوسفات — عقد 2027')).toBeNull()
  })
})

describe('the parameter editor is A-10s generated form', () => {
  async function openParametersFor(nameAr: string) {
    renderScreen()
    const profile = await screen.findByText(nameAr)
    fireEvent.click(actionNear(profile, /المعاملات/))
  }

  it('reads the rule set the profile points at, by the id the server gave', async () => {
    stubHappyPath()
    await openParametersFor('الفوسفات — شفتات')

    // `site_profile.rule_set_id` is the pointer; deriving the rule set id from the
    // profile code instead would work for the four seeded profiles and break on the
    // first clone.
    await waitFor(() =>
      expect(
        requestsMatching('GET', /^\/api\/rule-sets\/RS-SP-PHOSPHATE$/).length,
        'the parameter editor never read the rule set the profile points at',
      ).toBeGreaterThan(0),
    )
  })

  it('shows the money parameter as the string the server sent', async () => {
    stubHappyPath()
    await openParametersFor('الفوسفات — شفتات')

    // INV-5 all the way to the input box. "1.7500" parsed to a float and re-rendered
    // is "1.75", and a public-holiday multiplier that loses its last two decimals is
    // a payroll difference nobody will find by reading the screen.
    expect(await screen.findByDisplayValue('1.7500')).toBeTruthy()
    expect(screen.queryByDisplayValue('1.75')).toBeNull()
  })

  it('renders a parameter the screen has never heard of', async () => {
    // The proof that the form is generated from `parameterSchema` rather than
    // hand-written: a template version that adds a parameter must show up on both
    // A-10 and A-11 with no screen edit (spec §3, guardrail 1 — every parameter
    // carries a default, so an unset one still has a value to show).
    //
    // UX-001 (26 Sep QA run) filled in `RULE_FIELD_LABEL_AR`/`COMPLETENESS_PARAMETER_LABEL_AR`
    // for every REAL parameter key, `premium_denominator` included — so a formerly-unlabelled
    // key is now the wrong falsifier for "the screen has never heard of it". `min_hours`
    // carries no title on purpose and no map entry (a10.spec.tsx's own TEMPLATE_V2 uses the
    // same key for the same reason), so it still falls through to the raw wire key —
    // paramSchema.ts's `fieldLabel()` last resort.
    stubHappyPath((req) =>
      req.method === 'GET' && req.path === '/api/rule-templates'
        ? {
            body: list([
              {
                ...PH_MULTIPLIER_TEMPLATE,
                templateVersion: 2,
                parameterSchema: {
                  ...PH_MULTIPLIER_TEMPLATE.parameterSchema,
                  properties: {
                    ...PH_MULTIPLIER_TEMPLATE.parameterSchema.properties,
                    min_hours: { type: 'string', pattern: '^-?\\d+\\.\\d{4}$', default: '248.0000' },
                  },
                },
              },
            ]),
          }
        : undefined,
    )
    await openParametersFor('الفوسفات — شفتات')

    expect(await screen.findByDisplayValue('248.0000')).toBeTruthy()
    // Named, not merely present: A-12's fix links focus a rule AND a parameter
    // (third meeting §4.3), which needs the parameter to be addressable by name.
    expect(screen.getByLabelText(/min_hours/)).toBeTruthy()
    // The other half of UX-001: a REAL, known key (`multiplier`, on this same template,
    // already covered by RULE_FIELD_LABEL_AR) renders its Arabic label, not its wire key —
    // the two parameters on this one screen prove both branches of `fieldLabel()`'s fallback.
    expect(screen.getByLabelText('المضاعف')).toBeTruthy()
    expect(screen.queryByLabelText(/multiplier/)).toBeNull()
  })

  it('is A-10s form module, not a second copy of it', () => {
    // Two generated forms drift: one learns about a new JSON Schema keyword, the
    // other does not, and the profile editor starts silently dropping a parameter
    // the rule editor saves. A-10 and A-11 sit in the same directory, so an
    // identical relative specifier in both is literally the same module.
    const shared = sharedLocalModules(adminSource('A10RuleEditor.tsx'), adminSource('A11SiteProfiles.tsx'))
    expect(
      shared,
      'A-11 shares no page-level module with A-10 — the generated parameter form must be one component, imported by both',
    ).not.toEqual([])
  })
})

describe('applying a profile to an existing site', () => {
  const SITE_ROWS = [
    { id: 'STE-ATR', name_ar: 'العطارات', client_id: 'CL-07', profile_id: null },
    { id: 'STE-JPMC', name_ar: 'الفوسفات — الشيدية', client_id: 'CL-02', profile_id: 'SP-MAINT' },
  ]

  /** The apply path needs the server's site list and the apply write, on top of the happy path. */
  function stubApplyPath() {
    stubHappyPath((req) => {
      if (req.method === 'GET' && req.path === '/api/sites') return { body: list(SITE_ROWS) }
      if (req.method === 'GET' && req.path === '/api/clients') {
        return { body: list([
          { id: 'CL-07', name_ar: 'شركة العطارات' },
          { id: 'CL-02', name_ar: 'شركة الفوسفات' },
        ]) }
      }
      if (req.method === 'POST' && /\/apply$/.test(req.path)) {
        return {
          body: { rule_set_id: 'RS-APPLIED', site_id: req.body?.['site_id'], retargeted_rule_count: 1 },
        }
      }
      return undefined
    })
  }

  async function openApplyFor(nameAr: string) {
    renderScreen()
    const profile = await screen.findByText(nameAr)
    fireEvent.click(actionNear(profile, /تطبيق/))
    return await screen.findByTestId(TESTIDS.a11.applySite)
  }

  it('opens a dialog naming the profile and offering the server site list', async () => {
    // Not hidden behind «المرحلة 1» any more: a site that already exists can be given a
    // profile, and the control lives on the profile card it will apply.
    stubApplyPath()
    await openApplyFor('الفوسفات — شفتات')

    expect(screen.getByText(/تطبيق — الفوسفات/)).toBeTruthy()
    expect(screen.getByRole('option', { name: 'العطارات · شركة العطارات' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'الفوسفات — الشيدية · شركة الفوسفات' })).toBeTruthy()
    expect(requestsMatching('POST', /\/apply$/)).toHaveLength(0)
  })

  it('shows the impact preview: current profile → new profile, and the rule count', async () => {
    stubApplyPath()
    await openApplyFor('الفوسفات — شفتات')
    fireEvent.change(screen.getByTestId(TESTIDS.a11.applySite), { target: { value: 'STE-JPMC' } })

    // The site already carries MAINT; the preview names it and the profile about to replace it.
    const dialog = within(screen.getByTestId(TESTIDS.a11.applyDialog))
    expect(await dialog.findByText('الصيانة — يوميات')).toBeTruthy()
    expect(dialog.getByText('الفوسفات — شفتات')).toBeTruthy()
    // The rule count comes from the profile's rule set, not from a guessed number.
    expect(await dialog.findByText(/قاعدة تُعاد توجيهها/)).toBeTruthy()
  })

  it('posts the apply with the chosen site and a reason, then re-reads the list', async () => {
    stubApplyPath()
    const before = requestsMatching('GET', /^\/api\/site-profiles$/).length
    await openApplyFor('الفوسفات — شفتات')

    fireEvent.change(screen.getByTestId(TESTIDS.a11.applySite), { target: { value: 'STE-ATR' } })
    fireEvent.change(screen.getByTestId(TESTIDS.a11.applyReason), { target: { value: 'تهيئة موقع العطارات' } })
    fireEvent.click(screen.getByTestId(TESTIDS.a11.confirmApply))

    await waitFor(() => expect(requestsMatching('POST', /\/apply$/)).toHaveLength(1))
    const posted = requestsMatching('POST', /\/apply$/)[0]!
    expect(posted.path).toBe('/api/site-profiles/SP-PHOSPHATE/apply')
    expect(posted.body).toMatchObject({ site_id: 'STE-ATR', reason: 'تهيئة موقع العطارات' })
    expect(posted.headers.get('Idempotency-Key')).toBeTruthy()

    // Server truth after a write: the sites list changed, so it is re-read, never spliced.
    await waitFor(() =>
      expect(
        requestsMatching('GET', /^\/api\/site-profiles$/).length,
        'the profiles list was not re-read after the apply',
      ).toBeGreaterThan(before),
    )
  })

  it('will not confirm without a site and a reason', async () => {
    stubApplyPath()
    await openApplyFor('الفوسفات — شفتات')
    expect((screen.getByTestId(TESTIDS.a11.confirmApply) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('the prototype dataset is gone, not commented out', () => {
  it('imports no seed data into A-11', () => {
    // CONVENTIONS §6: a wired screen deletes its fake-data fallback. `SITES` in
    // particular has to go — there is no `site` table before phase 1, so a card
    // that still lists "the sites using this profile" is prototype fiction sitting
    // beside live server data, which is worse than either alone.
    const source = adminSource('A11SiteProfiles.tsx')
    expect(source).not.toMatch(/from\s+'\.\.\/\.\.\/data(\/[^']*)?'/)
    expect(source).not.toMatch(/@tajwal\/seed-data/)
  })
})

/**
 * Relative import specifiers both files share, excluding the shared furniture every
 * screen imports (`ui`, `lib`, `nav`, `data`) and the API hook modules — what is
 * left is a shared page-level component.
 */
function sharedLocalModules(a: string, b: string): string[] {
  const specifiersOf = (source: string) =>
    [...source.matchAll(/from\s+'(\.[^']*)'/g)]
      .map((match) => match[1]!)
      .filter((spec) => !/\/(ui|lib|nav|data|api)(\/|$)/.test(spec))
  const inB = new Set(specifiersOf(b))
  return [...new Set(specifiersOf(a))].filter((spec) => inB.has(spec))
}
