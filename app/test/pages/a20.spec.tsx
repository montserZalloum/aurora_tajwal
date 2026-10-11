import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { putTravelMatrixSchema } from '@tajwal/contracts'
import type { TravelMatrixResponse, TravelMatrixRow, TravelMatrixWriteResult } from '@tajwal/contracts'
import A20TravelMatrix from '../../src/pages/admin/A20TravelMatrix'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-20 «مصفوفة أزمنة التنقّل» (the travel-time matrix) — `A20TravelMatrix.tsx`, a LANDED
 * prototype (CONVENTIONS §6:98 — "until a screen is wired, it keeps reading
 * `packages/seed-data`", read in full, all 232 lines, before writing a line here). Owner of
 * the wiring: **P3-T18** (`tasks.md:98` — "Wire A-15, A-17, A-20", depends on T10, T12,
 * whose acceptance clause is "symmetric matrix edits"). `docs/screens.md:60`'s A-20 row and
 * `app/src/nav/screens.ts:73` (permission `attendance.travel_matrix.manage`, path
 * `/admin/travel-matrix`) agree on what this screen is: site pairs → minimum travel minutes,
 * feeding the geographic-implausibility check (`FR-ATT-5`).
 *
 * ## R-29 IS THIS FILE'S GOVERNING RULING — write mechanics only, and NO golden minutes
 *
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1117-1123` (R-29, «Three travel-time
 * formulas, and the seed loader names the wrong pair») settles what this file may assert.
 * Three sources in the tree state three different travel times for the same pairs — `0304`'s
 * prose, `estate.ts`'s header, and spec §6 — and `estate.ts:324` additionally names the WRONG
 * PAIR, claiming its 270 is Sahab↔Attarat when 270 is Shidiya↔Sahab and Attarat↔Sahab is 99.
 * The ruling is explicit: `travel-matrix-symmetric.spec.ts` and **`a20.spec.tsx` assert write
 * mechanics only — an arbitrary value written on (A,B), read back on (B,A) — and take no
 * number from `0304`'s prose or `estate.ts`'s header.** Every minute in this file is
 * therefore an ARBITRARY fixture value chosen to collide with nothing (see `MATRIX` below);
 * not one of them is 148, 184, 270, 135 or 99, and no assertion here would change if the
 * seeding formula's constants were retuned tomorrow.
 *
 * ## «الشيدية» IS `JPMC`, NOT `SHD` — the trap this file's own pair choice walks into
 *
 * `gate.md:141` (§3 item 9) is A-20's checklist clause, verbatim: *"A-20: edit
 * Shidiya↔Attarat minutes; the mirrored cell updates; T-7 shows a `geographic_implausibility`
 * item for the seeded pair."* Shidiya is **`JPMC`** (`core.ts:37`, «الفوسفات — الشيدية»,
 * nameEn `JPMC Shadeeh`). `SHD` is **«الشت داون (حشد موسمي)»** (`core.ts:43`, nameEn
 * `Shutdown Surge`) — a seasonal surge crew in Rashadiya-Tafileh, three letters that read
 * like "Shidiya" and are not it. The edited pair below is therefore `JPMC ↔ ATR`, and the
 * `CEM ↔ SHD` pair appears only as the shared-compound case the prototype's own second
 * callout is about (`A20TravelMatrix.tsx:212-218`).
 *
 * ## What the landed prototype actually does (grepped, not assumed)
 *
 * `grep -n "fetch(" A20TravelMatrix.tsx` finds nothing. `:23-32` hard-codes all 28 pair
 * minutes as a module-level `PAIR_MINUTES` literal, folds them into `DEFAULT_MINUTES`, and
 * reads that once into `useState` (`:80`); `setPair` (`:87-89`) mutates local state and
 * nothing else; `resetDefaults` (`:90-93`) restores the literal. **There is no save control
 * on the screen at all** — `:178`'s only action is «استعادة القيم الافتراضية». The
 * detections table below the grid is `RAW_DETECTIONS` (`:52-59`), six rows built from
 * `EMPLOYEES` at module scope, re-verdicted client-side by `buildDetections` (`:62-72`).
 * Every assertion below is written against the WIRED behaviour `device.ts:507-668` and
 * spec §4 describe, so each fails today for the same root cause — the screen never asks the
 * server anything and has nothing to save with — and turns green the day
 * `useTravelMatrix`/`A20TravelMatrix.tsx` are wired, with no edit to this file. The first
 * `describe` confirms the component still mounts and renders against its own local dataset,
 * which is what makes every failure below category (c) and never a fixture error.
 *
 * ## The boundary — three landed specs already own the server side, and T-7 owns the queue
 *
 * `api/test/gates/p3/travel-matrix-symmetric.spec.ts` (wave 7) owns the SERVER's ordering
 * guarantee: a `PUT` on (A,B) read back as (B,A) through `travel_minimum_minutes()`. This
 * file does not re-prove it; it proves the CLIENT half R-29 leaves to A-20 — that the screen
 * sends one pair per edit in one direction, and takes the mirrored cell from the answer.
 * `api/test/gates/p3/seed-idempotent.spec.ts:234-267` owns the seeded matrix (28 rows, zero
 * unordered, `travel_minimum_minutes(CEM,SHD) ≤ 15`) and R-29 says in terms: **do not
 * duplicate it** — so nothing below asserts the seeded population, only this file's own
 * fixture. `api/test/gates/p3/geographic-implausibility.spec.ts` sets its own 148 by INSERT
 * and owns the CHECK itself. And gate item 9's third clause — «T-7 shows a
 * `geographic_implausibility` item for the seeded pair» — is `t07.spec.tsx`'s (landed, wave
 * 11): the queue is that file's subject, and A-20's obligation stops at the threshold the
 * check reads. The detections table this prototype renders is therefore asserted here only
 * as something the wired screen must stop inventing locally.
 *
 * ## Carried-forward 39 — a pair is never REMOVED, so no test here clears a cell
 *
 * R-29's last clause (`:1123`): *"carried-forward 39 says a pair can never be removed (no
 * DELETE, no status, and 0 is not 'not evaluated'), so no spec asserts that clearing a cell
 * removes a pair."* `minimumMinutes` is `z.int().min(0).max(1440)` (`device.ts:524`) — zero
 * is a LEGAL threshold meaning "no minimum", while "not evaluated" is the ABSENCE of a row,
 * which `travel_minimum_minutes()` answers as NULL (`0304:208-213`). The two are different
 * facts and the API has no way to express the second. The no-DELETE test below is paired
 * with a positive PUT assertion for that reason: on a screen that sends no requests at all,
 * "sent no DELETE" is true for the wrong reason and would pass vacuously.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((s) => s.id === id)
  if (!found) throw new Error(`no ScreenDef for ${id} in app/src/nav/screens.ts`)
  return found
}

const A20: ScreenDef = screenDef('A-20')

// ── the fixture: four pairs, none of them the prototype's 28 (R-29: arbitrary, not golden) ──

/**
 * Site ids, from `packages/seed-data/src/core.ts:36-43`. Named as constants because the
 * ordered-pair rule below sorts them and a reader should not have to know Latin collation to
 * follow which of the two lands in `site_a_id`.
 */
const CEM = 'CEM'
const JPMC = 'JPMC' // «الفوسفات — الشيدية» — Shidiya. See the header.
const GLD = 'GLD'
const AMCO = 'AMCO'
const GAS = 'GAS'
const TAD = 'TAD'
const ATR = 'ATR' // «العطارات» — Attarat.
const SHD = 'SHD' // «الشت داون» — NOT Shidiya.

/** The eight live sites, in `SITES` order (`core.ts:36-43`) — the column order of the grid. */
const SITE_ORDER = [CEM, JPMC, GLD, GAS, TAD, AMCO, ATR, SHD] as const

/**
 * R2-002-class fix (rules-engine QA run 02 sweep, orchestrator-confirmed 27 Sep 2026):
 * the grid's own axis is `GET /sites` now (`useSites()`, `app/src/api/org.ts`), never
 * `@tajwal/seed-data`'s `SITES` — this fixture's eight ids double as `SiteRow.id` AND
 * `SiteRow.code` (a real deployment might use a ULID for the former and keep these
 * short codes only for the latter; either way `A20TravelMatrix.tsx` reads `.id` for
 * every PUT and `.code` only for the two hard-coded prose mentions, so a fixture that
 * uses the same string for both stays internally consistent and changes nothing this
 * file already asserts about symmetric writes, totals or the preview/commit split).
 */
function siteRow(id: string): { id: string; legal_entity_id: string; client_id: string; code: string; name_ar: string; name_en: string | null; geo_label: string | null; geo_lat: string | null; geo_lng: string | null; timezone: string; profile_id: string | null; tone: string | null; archived_at: string | null; created_by: string | null; created_at: string } {
  return {
    id, legal_entity_id: 'TAJWAL', client_id: 'CLIENT-1', code: id, name_ar: siteNameAr(id),
    name_en: null, geo_label: null, geo_lat: null, geo_lng: null, timezone: 'Asia/Amman',
    profile_id: null, tone: null, archived_at: null, created_by: null, created_at: '2026-01-01T00:00:00.000Z',
  }
}

/** `GET /sites` for the eight matrix sites — the default every test gets unless it overrides it. */
function serveSites(ids: readonly string[] = SITE_ORDER) {
  serve('GET', /^\/api\/sites(\?|$)/, {
    body: { rows: ids.map(siteRow), total_row_count: ids.length, totals: {} },
  })
}

/**
 * `TravelMatrixRow.site_a_id` is ALWAYS the lower of the two ids — the ordered pair is the
 * primary key (`device.ts:614-615`, PD-114, `0304`'s `CHECK (site_a_id < site_b_id)`). Built
 * through this helper rather than hand-ordered so the fixture cannot quietly encode the
 * wrong direction and then "prove" a symmetry the server never provided.
 */
function matrixRow(
  one: string,
  other: string,
  minimumMinutes: number,
  source: TravelMatrixRow['source'],
): TravelMatrixRow {
  const [a, b] = [one, other].sort()
  return {
    site_a_id: a,
    site_b_id: b,
    site_a_name_ar: siteNameAr(a),
    site_b_name_ar: siteNameAr(b),
    minimum_minutes: minimumMinutes,
    source,
    updated_by: source === 'edited' ? '01USER0000000000000000QA' : null,
    updated_at: '2026-08-30T09:00:00+03:00',
  }
}

/** The Arabic names the grid's own first column renders (`core.ts:36-43`). */
function siteNameAr(id: string): string {
  const names: Record<string, string> = {
    CEM: 'سمنترا',
    JPMC: 'الفوسفات — الشيدية',
    GLD: 'المثلث الذهبي',
    GAS: 'مشروع الغاز',
    TAD: 'التضامن',
    AMCO: 'AMCO — الخدمات الفندقية',
    ATR: 'العطارات',
    SHD: 'الشت داون (حشد موسمي)',
  }
  const name = names[id]
  if (!name) throw new Error(`no seeded site named ${id}`)
  return name
}

/**
 * Four pairs, deliberately FEWER than the 28 a full matrix holds — coverage is the point of
 * `TravelMatrixResponse.totals` (`device.ts:627-633`: *"`pairs_not_evaluated` is what A-20
 * exists to drive to zero … a matrix that is 40 % populated reports no findings for the other
 * 60 % and looks exactly like a matrix with nothing wrong"*), and a fixture that is already
 * complete could not tell a screen reading that total apart from one recounting its own rows.
 *
 * Every minute here is arbitrary (R-29) and chosen to appear NOWHERE in the prototype's
 * `PAIR_MINUTES` (`A20TravelMatrix.tsx:23-31`, whose values are 8, 20, 75, 90, 110, 120, 130,
 * 135, 150, 180, 200, 210, 220, 270) — so a grid still rendering the local literal cannot
 * accidentally satisfy an assertion meant for a served value.
 */
const MATRIX: readonly TravelMatrixRow[] = [
  matrixRow(JPMC, ATR, 137, 'computed'), // Shidiya ↔ Attarat — gate.md:141's edited pair
  matrixRow(CEM, SHD, 9, 'edited'), // the shared-compound case the prototype's :212 callout is about
  matrixRow(GLD, AMCO, 23, 'computed'),
  matrixRow(CEM, JPMC, 246, 'computed'),
]

/** `n × (n − 1) / 2` over the eight live sites — the denominator of coverage (`device.ts:640`). */
const PAIRS_POSSIBLE = (SITE_ORDER.length * (SITE_ORDER.length - 1)) / 2

/**
 * Totals computed from `MATRIX`, never hand-typed, so they cannot drift from the fixture they
 * describe. `sites_without_geo: 1` is load-bearing: the prototype hard-codes the claim that
 * every site participates (`A20TravelMatrix.tsx:190`, KPI context «تشارك جميعها بإحداثيات»),
 * and §5.3.5's own rule is that a site with no coordinates does not participate at all. One
 * such site makes that fixed sentence false against this response — the same defect shape
 * `a15.spec.tsx` tests for with the fabricated «سليم» health verdict.
 */
const MATRIX_TOTALS: TravelMatrixResponse['totals'] = {
  computed: MATRIX.filter((row) => row.source === 'computed').length,
  edited: MATRIX.filter((row) => row.source === 'edited').length,
  pairs_possible: PAIRS_POSSIBLE,
  pairs_not_evaluated: PAIRS_POSSIBLE - MATRIX.length,
  sites_without_geo: 1,
}

function matrixResponse(rows: readonly TravelMatrixRow[] = MATRIX): TravelMatrixResponse {
  return { rows, total_row_count: rows.length, totals: MATRIX_TOTALS }
}

/** The arbitrary new threshold every edit below writes. Not in `PAIR_MINUTES`, not a golden number. */
const EDITED_MINUTES = 313

/**
 * What `PUT /api/travel-matrix` answers — the same shape for the preview and the commit,
 * differing only in `applied` (`device.ts:648-668`). `previous_minimum_minutes` is the
 * fixture's own 137, so a screen that renders the diff cannot source the "before" locally.
 */
function writeResult(applied: boolean): TravelMatrixWriteResult {
  const [a, b] = [JPMC, ATR].sort()
  return {
    applied,
    rows: [
      {
        site_a_id: a,
        site_b_id: b,
        outcome: 'updated',
        previous_minimum_minutes: 137,
        minimum_minutes: EDITED_MINUTES,
      },
    ],
    total_row_count: 1,
    totals: { created: 0, updated: 1, unchanged: 0 },
  }
}

// ── the fetch stub (PD-164 / A.6): every screen spec builds its own ─────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so one test can override a default without unstubbing. */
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
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match) : route.reply
      // A response FACTORY, not a shared response — a body stream can be consumed once
      // (`a09.spec.tsx`'s own note), and two readers of one query must not make the second
      // one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a20.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  // R2-002-class fix: the grid's own axis, live. See `serveSites`'s own note.
  serveSites()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The seeded starting state: the matrix, and a PUT that echoes whichever `preview` came in. */
function serveSeededState() {
  serve('GET', /^\/api\/travel-matrix(?:\?.*)?$/, { body: matrixResponse() })
  serve('PUT', /^\/api\/travel-matrix$/, { body: writeResult(true) })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A20.path]}>
        <A20TravelMatrix screen={A20} />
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

/**
 * Let every deferred path that COULD have sent a request actually run, before asserting that
 * none did. `waitFor` cannot do this job: it resolves on its FIRST successful poll, and an
 * empty request log succeeds immediately — including in the instant before the mutation it
 * was meant to catch has run. Copied from `a02.spec.tsx:409-427`, which states the same
 * reasoning; three rounds, one for the resolver, one for the mutation, one for the render.
 */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

/**
 * Wait until the grid is showing the SERVED matrix rather than the module-level literal.
 * Twelve of the tests below open with this, so it carries the diagnosis for all of them: a
 * bare `expect(cell.value).toBe('137')` reports only «expected '110' to be '137'», which
 * tells a wiring lane nothing about which of the two numbers is the fixture and which is the
 * prototype's own `PAIR_MINUTES[JPMC|ATR]` (`A20TravelMatrix.tsx:25`, 110).
 */
async function awaitServedMatrix() {
  await waitFor(() => {
    const shown = cell(JPMC, ATR).value
    if (shown !== '137') {
      throw new Error(
        `the Shidiya↔Attarat cell still reads ${shown}. This file serves 137 for that pair; ` +
          '110 is A20TravelMatrix.tsx:25\'s hard-coded PAIR_MINUTES entry. The grid is still ' +
          'rendering the module-level literal, so GET /api/travel-matrix is not wired (P3-T18).',
      )
    }
  })
}

/** The grid row for a site, found by the Arabic name its own first column renders. */
function matrixRowEl(siteId: string): HTMLElement {
  const name = siteNameAr(siteId)
  const row = screen.getAllByRole('row').find((candidate) =>
    (candidate.textContent ?? '').includes(name) && candidate.querySelector('input[type="number"]'),
  )
  if (!row) {
    throw new Error(`A-20 shows no matrix row for ${siteId} («${name}») — is GET /api/travel-matrix wired yet?`)
  }
  return row
}

/**
 * The editable cell at (row site, column site). The diagonal renders «—» and no input
 * (`A20TravelMatrix.tsx:127`), so a row holds one input per OTHER site, in `SITES` order —
 * which is what makes the index arithmetic below correct rather than lucky.
 */
function cell(rowSite: string, colSite: string): HTMLInputElement {
  if (rowSite === colSite) throw new Error('the diagonal has no cell — a site is never far from itself')
  const inputs = within(matrixRowEl(rowSite)).getAllByRole('spinbutton') as HTMLInputElement[]
  // `SITE_ORDER` is `as const`, so its element type is the union of the eight literals and
  // `indexOf(string)` will not typecheck against it. Widened here rather than at the
  // declaration, which would give up the literal type the fixture helpers rely on.
  const columnOrder: readonly string[] = SITE_ORDER
  const index = columnOrder.filter((id) => id !== rowSite).indexOf(colSite)
  if (index < 0) throw new Error(`${colSite} is not one of the eight seeded sites`)
  const input = inputs[index]
  if (!input) {
    throw new Error(
      `row ${rowSite} renders ${inputs.length} editable cells, not the ${SITE_ORDER.length - 1} a ` +
        'symmetric matrix over the eight live sites needs — the grid is not the served matrix',
    )
  }
  return input
}

/**
 * The save control the wired screen must offer. The prototype has NONE — `:175-180`'s only
 * action is «استعادة القيم الافتراضية» (`resetDefaults`, `:90-93`), and `setPair` (`:87-89`)
 * writes to `useState` and stops there. Throws with the whole citation trail rather than
 * failing three assertions later, mirroring `a17.spec.tsx`'s `documentInput()`.
 */
function saveButton(): HTMLButtonElement {
  const [button] = screen.queryAllByRole('button', { name: /^(حفظ|اعتماد|تطبيق|تأكيد)/ })
  if (!button) {
    throw new Error(
      'A-20 offers no save control at all — A20TravelMatrix.tsx:175-180 renders only ' +
        '«استعادة القيم الافتراضية», and setPair (:87-89) writes to local useState. ' +
        'PUT /api/travel-matrix (device.ts:533-611) is a bulk, audited, Idempotency-Key-carrying ' +
        'write that CONVENTIONS §4 requires a preview for — none of which a screen with no save ' +
        'button can perform. tasks.md:98 gives P3-T18 this field by name («symmetric matrix edits»).',
    )
  }
  return button as HTMLButtonElement
}

/** The parsed body of a PUT, as the screen actually sent it. */
function putBody(init: RequestInit): unknown {
  return JSON.parse(String(init.body ?? 'null'))
}

/** The value cell of the KPI card whose label matches — robust to whatever number lands there. */
function kpiValue(label: string): string {
  const labelNode = screen.getByText(label)
  const card = labelNode.closest('.card')
  if (!card) throw new Error(`no KPI card found for label "${label}"`)
  const value = card.querySelector('.text-2xl')
  if (!value) throw new Error(`KPI card "${label}" has no value node`)
  return (value.textContent ?? '').trim()
}

// ── the landed prototype mounts cleanly (category (c)'s own precondition) ───────────────

describe('the landed prototype mounts cleanly against its own local dataset', () => {
  it('renders the KPI row, the matrix grid and the detections table without throwing', async () => {
    mount()
    expect(screen.getByText('مصفوفة أدنى زمن تنقّل (دقيقة)')).toBeTruthy() // :208
    expect(screen.getByText('تنبيهات الاستحالة الجغرافية الناتجة')).toBeTruthy() // :220
    // Eight rows of eight columns, one diagonal blank each: 8 × 7 editable cells — once
    // GET /sites (a live query, R2-002-class fix) has actually resolved.
    await waitFor(() =>
      expect(screen.getAllByRole('spinbutton')).toHaveLength(SITE_ORDER.length * (SITE_ORDER.length - 1)),
    )
  })

  it('keeps the geographic note free of hard-coded site codes', async () => {
    mount()
    await waitFor(() => expect(screen.getAllByRole('spinbutton')).toHaveLength(SITE_ORDER.length * (SITE_ORDER.length - 1)))
    const noteTitle = screen.getByText('ملاحظة جغرافية — موقعان مشتركا الإحداثية')
    expect(noteTitle.closest('div.border')?.textContent).not.toMatch(/\b(?:CEM|SHD|GLD|AMCO)\b/)
  })
})

// ── R2-002-class fix: the grid's own axis is GET /sites, live, never SITES ──────────────

describe('the matrix axis is GET /sites, live — a site @tajwal/seed-data never had is pickable', () => {
  const LIVE_SITE_ID = '01SITE0000000000000LIVE01'
  const LIVE_SITE_NAME = 'موقع حي من الخادم — لا يوجد في seed-data'

  function serveNineSites() {
    serve('GET', /^\/api\/sites(\?|$)/, {
      body: {
        rows: [
          ...SITE_ORDER.map(siteRow),
          { ...siteRow(SITE_ORDER[0]), id: LIVE_SITE_ID, code: LIVE_SITE_ID, name_ar: LIVE_SITE_NAME },
        ],
        total_row_count: SITE_ORDER.length + 1,
        totals: {},
      },
    })
  }

  it('renders the live-only site as both a row and a column', async () => {
    serveNineSites()
    serveSeededState()
    mount()

    await waitFor(() => expect(screen.getAllByText(LIVE_SITE_NAME).length).toBeGreaterThan(0))
    // Nine sites now: 9 × 8 editable cells — a grid still reading the fixed eight-site
    // `SITES` array could never grow past 8 × 7 no matter what GET /sites answers.
    await waitFor(() => expect(screen.getAllByRole('spinbutton')).toHaveLength(9 * 8))
  })

  it("posts the live-only site's own id when its cell is edited — never a @tajwal/seed-data code", async () => {
    serveNineSites()
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(LIVE_SITE_NAME).length).toBeGreaterThan(0))

    const row = screen.getAllByRole('row').find((r) =>
      (r.textContent ?? '').includes(LIVE_SITE_NAME) && r.querySelector('input[type="number"]'),
    )
    if (!row) throw new Error('no grid row for the live-only site')
    const firstCell = within(row).getAllByRole('spinbutton')[0] as HTMLInputElement
    fireEvent.change(firstCell, { target: { value: '42' } })
    fireEvent.click(saveButton())

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/travel-matrix$/)
      if (puts.length === 0) throw new Error("editing the live-only site's cell sent no PUT /api/travel-matrix")
      return puts
    })
    const body = putBody(put.init) as { pairs?: Array<{ site_a: string; site_b: string }> }
    const pair = body.pairs?.[0]
    expect(
      pair && [pair.site_a, pair.site_b].includes(LIVE_SITE_ID),
      "the PUT does not carry the live-only site's own id",
    ).toBe(true)
  })
})

// ── the matrix is GET /api/travel-matrix, never the module-level literal ────────────────

describe('the matrix comes from GET /api/travel-matrix, never PAIR_MINUTES (CONVENTIONS §6:98)', () => {
  it('asks the server for the matrix on mount', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/travel-matrix/),
        'A-20 never asked for GET /api/travel-matrix — it is still reading the module-level ' +
          'PAIR_MINUTES (A20TravelMatrix.tsx:23-32)',
      ).not.toHaveLength(0),
    )
  })

  it("renders this file's own served minutes, and none of the prototype's 28 hard-coded ones", async () => {
    serveSeededState()
    mount()

    // 137 is served for Shidiya↔Attarat; the literal says 110 (`:25`). Both cells of the
    // pair are asserted, because the grid renders each unordered pair twice and a screen
    // that reads the response into only one direction is exactly the drift PD-114 abolished.
    await awaitServedMatrix()
    expect(cell(JPMC, ATR).value).toBe('137')
    expect(cell(ATR, JPMC).value, 'the mirrored cell disagrees with its own pair').toBe('137')

    // The shared-compound pair: served 9, literal 8 (`:24`) — one apart on purpose, so a
    // grid still rendering the literal fails this rather than passing on a coincidence.
    expect(cell(CEM, SHD).value).toBe('9')
    expect(cell(SHD, CEM).value).toBe('9')
  })

  it('shows no minute the response did not carry — an unserved pair is «not evaluated», never 0', async () => {
    serveSeededState()
    mount()

    await awaitServedMatrix()

    // `GAS↔TAD` is absent from MATRIX. `travel_minimum_minutes()` answers NULL for an
    // absent pair (`0304:208-213`) and carried-forward 39 is explicit that 0 is a legal
    // threshold, NOT the absence of one — so a wired grid must not render this pair as the
    // prototype's 150 (`:27`), and must not invent a 0 either.
    const notEvaluated = cell(GAS, TAD).value
    expect(
      notEvaluated === '' || notEvaluated === '—',
      `A-20 renders "${notEvaluated}" for a pair the server never sent. 0 is a minimum of zero ` +
        '(minimumMinutes is z.int().min(0), device.ts:524); "not evaluated" is the absence of a row ' +
        '(device.ts:627-633). A grid that conflates them reports full coverage over a half-filled matrix.',
    ).toBe(true)
  })
})

// ── coverage is the server's totals, never a recount of the rendered grid ───────────────

describe("coverage is the server's own totals (device.ts:627-641), never a recount of the grid", () => {
  it('reads pairs_possible from the response rather than recomputing n×(n−1)/2 locally', async () => {
    serveSeededState()
    mount()

    await awaitServedMatrix()
    expect(kpiValue('أزواج المصفوفة')).toBe(String(MATRIX_TOTALS.pairs_possible))
  })

  it('never claims every site participates — sites_without_geo is a number this response carries', async () => {
    serveSeededState()
    mount()

    await awaitServedMatrix()

    // `:190`'s KPI context is the fixed string «تشارك جميعها بإحداثيات» — "all of them
    // participate, with coordinates". §5.3.5 («sites with no coordinates simply do not
    // participate») and `totals.sites_without_geo` exist precisely because that is not
    // always true, and it is false against this response. A screen that keeps asserting it
    // tells the operator his matrix is complete while the check silently skips a site.
    expect(
      screen.queryAllByText('تشارك جميعها بإحداثيات'),
      'A-20 still hard-codes the claim that every site has coordinates, while the server ' +
        `reported sites_without_geo = ${MATRIX_TOTALS.sites_without_geo}`,
    ).toHaveLength(0)
  })

  it('surfaces pairs_not_evaluated — the number the screen exists to drive to zero', async () => {
    serveSeededState()
    mount()

    await awaitServedMatrix()
    expect(
      (document.body.textContent ?? '').includes(String(MATRIX_TOTALS.pairs_not_evaluated)),
      `nothing on A-20 shows pairs_not_evaluated (${MATRIX_TOTALS.pairs_not_evaluated} of ` +
        `${MATRIX_TOTALS.pairs_possible}). device.ts:627-633: a matrix that is 40 % populated ` +
        'reports no findings for the other 60 % and looks exactly like a matrix with nothing wrong.',
    ).toBe(true)
  })
})

// ── the edit: one pair, one direction, and the schema is the judge (R-29's own assertion) ──

describe('an edited cell is written as ONE pair in ONE direction (PD-114, device.ts:533-611)', () => {
  it('sends a body the real putTravelMatrixSchema accepts', async () => {
    serveSeededState()
    mount()
    await awaitServedMatrix()

    fireEvent.change(cell(JPMC, ATR), { target: { value: String(EDITED_MINUTES) } })
    fireEvent.click(saveButton())

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/travel-matrix$/)
      if (puts.length === 0) throw new Error('editing a cell and saving sent no PUT /api/travel-matrix at all')
      return puts
    })

    // The contract itself is the assertion. `putTravelMatrixSchema` is a `strictObject`
    // wrapping a `strictObject` array, so this one parse refuses in a single step: §4's bare
    // array, a `source` field the endpoint does not accept (`device.ts:546-549` — "a pair that
    // arrives through this endpoint is `edited` by definition"), a self-pair, a minute outside
    // 0…1440, and both directions of one pair in one body.
    const parsed = putTravelMatrixSchema.safeParse(putBody(put.init))
    expect(
      parsed.success ? null : JSON.stringify(parsed.error.issues),
      "the screen's PUT body is refused by the schema the endpoint validates with",
    ).toBe(null)
  })

  it('never sends both directions of the same pair — the one wrong "symmetric update" the schema names', async () => {
    serveSeededState()
    mount()
    await awaitServedMatrix()

    fireEvent.change(cell(JPMC, ATR), { target: { value: String(EDITED_MINUTES) } })
    fireEvent.click(saveButton())

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/travel-matrix$/)
      if (puts.length === 0) throw new Error('editing a cell and saving sent no PUT /api/travel-matrix at all')
      return puts
    })

    const body = putBody(put.init) as { pairs?: Array<{ site_a: string; site_b: string; minimum_minutes: number }> }
    const pairs = body.pairs ?? []

    // R-29 (`:1123`): *"putTravelMatrixSchema's superRefine refuses both directions of one
    // pair in one body — the most likely wrong implementation of 'symmetric update' is
    // exactly that, so it is the assertion worth writing."* A screen that "updates the
    // mirror" by appending a second entry reintroduces, inside one request, the drift the
    // ordered-pair primary key abolished.
    expect(pairs, 'one edited cell must travel as exactly one pair').toHaveLength(1)
    expect(
      [pairs[0]?.site_a, pairs[0]?.site_b].sort(),
      'the edited pair is not the one the operator touched',
    ).toEqual([JPMC, ATR].sort())
    expect(pairs[0]?.minimum_minutes, 'the typed minutes did not reach the request').toBe(EDITED_MINUTES)

    // And `source` is never claimed by the client, in any shape.
    expect('source' in (pairs[0] ?? {}), 'the client claimed a source the endpoint refuses').toBe(false)
  })

  it('takes the mirrored cell from the server, not from local state (gate.md:141)', async () => {
    serve('GET', /^\/api\/travel-matrix(?:\?.*)?$/, { body: matrixResponse() })
    serve('PUT', /^\/api\/travel-matrix$/, { body: writeResult(true) })
    mount()
    await awaitServedMatrix()

    // After the commit the server is the one that reports the new threshold, on the ordered
    // pair. Serve the refreshed matrix so a screen that refetches sees it.
    serve('GET', /^\/api\/travel-matrix(?:\?.*)?$/, {
      body: matrixResponse([
        matrixRow(JPMC, ATR, EDITED_MINUTES, 'edited'),
        ...MATRIX.filter((row) => !(row.site_a_id === [JPMC, ATR].sort()[0] && row.site_b_id === [JPMC, ATR].sort()[1])),
      ]),
    })

    fireEvent.change(cell(JPMC, ATR), { target: { value: String(EDITED_MINUTES) } })
    fireEvent.click(saveButton())

    // Gate item 9's second clause: «the mirrored cell updates». Both directions, because the
    // grid renders the pair twice and the mirror is the half a local-state screen gets right
    // for the wrong reason.
    await waitFor(() => expect(cell(ATR, JPMC).value).toBe(String(EDITED_MINUTES)))
    expect(cell(JPMC, ATR).value).toBe(String(EDITED_MINUTES))
  })

  it('carries an Idempotency-Key, because the write is audited and repeatable', async () => {
    serveSeededState()
    mount()
    await awaitServedMatrix()

    fireEvent.change(cell(JPMC, ATR), { target: { value: String(EDITED_MINUTES) } })
    fireEvent.click(saveButton())

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/travel-matrix$/)
      if (puts.length === 0) throw new Error('editing a cell and saving sent no PUT /api/travel-matrix at all')
      return puts
    })

    // `device.ts:533` names it on the endpoint itself; `app/src/api/client.ts:100` puts one on
    // every non-GET, which `app/test/api-client.spec.ts:70-93` already pins — so this asserts
    // that A-20 goes through that client rather than hand-rolling a fetch beside it.
    expect(headerOf(put.init, 'Idempotency-Key'), 'the matrix PUT carries no Idempotency-Key').toBeTruthy()
  })
})

// ── the bulk write obeys the preview rule (CONVENTIONS §4) ──────────────────────────────

describe('the matrix save is a bulk write, so it previews first (CONVENTIONS §4, device.ts:551-557)', () => {
  it('sends preview: true before it sends preview: false, with the same pairs in both', async () => {
    serve('GET', /^\/api\/travel-matrix(?:\?.*)?$/, { body: matrixResponse() })
    // The preview answers `applied: false` — "what WOULD change" — and the commit `true`.
    serve('PUT', /^\/api\/travel-matrix$/, (): Reply => {
      const priorPuts = calls.filter((call) => call.method === 'PUT' && /travel-matrix/.test(call.url))
      return { body: writeResult(priorPuts.length > 1) }
    })
    mount()
    await awaitServedMatrix()

    fireEvent.change(cell(JPMC, ATR), { target: { value: String(EDITED_MINUTES) } })
    fireEvent.click(saveButton())
    await settle()

    const puts = callsTo('PUT', /^\/api\/travel-matrix$/)
    expect(
      puts.length,
      'a matrix save that sends no request at all cannot have previewed anything',
    ).toBeGreaterThan(0)

    const first = putBody(puts[0]!.init) as { preview?: boolean; pairs?: unknown }
    expect(
      first.preview,
      'the FIRST call a bulk matrix save makes must be the preview. device.ts:551-557: up to ' +
        "500 thresholds change in one save, and A-20's operator must see the diff BEFORE the " +
        'matrix that drives geographic_implausibility moves under him.',
    ).toBe(true)

    // The confirm is the IDENTICAL body with the flag flipped — `device.ts:606-611`'s own
    // reason for putting `preview` in the body rather than the URL: "the two calls are one
    // payload". A confirm that recomputes its pairs can commit something the operator never
    // saw in the diff.
    const confirm = puts.find((call) => (putBody(call.init) as { preview?: boolean }).preview === false)
    expect(
      confirm,
      'A-20 previewed but never committed — no PUT with preview: false followed the diff',
    ).toBeTruthy()
    expect(
      (putBody(confirm!.init) as { pairs?: unknown }).pairs,
      'the committed pairs differ from the previewed ones — the operator confirmed a diff he was not shown',
    ).toEqual(first.pairs)
  })
})

// ── carried-forward 39: a pair is never removed ─────────────────────────────────────────

describe('a pair is never removed — no DELETE, and 0 is a threshold, not an absence (carried-forward 39)', () => {
  it('clearing a cell to zero writes zero; it never deletes the pair', async () => {
    serveSeededState()
    mount()
    await awaitServedMatrix()

    fireEvent.change(cell(JPMC, ATR), { target: { value: '0' } })
    fireEvent.click(saveButton())

    // POSITIVE half first, so the negative below cannot pass vacuously on a screen that
    // simply sends nothing — the failure mode a15.spec.tsx's blank-serial test documents.
    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/travel-matrix$/)
      if (puts.length === 0) throw new Error('zeroing a cell and saving sent no PUT /api/travel-matrix at all')
      return puts
    })
    const pairs = (putBody(put.init) as { pairs?: Array<{ minimum_minutes: number }> }).pairs ?? []
    expect(pairs[0]?.minimum_minutes, 'a zeroed cell must be written as the legal minimum 0').toBe(0)

    // NEGATIVE half. `travelMatrixQuerySchema` has only a `site` filter and the module
    // exposes no removal path at all: no DELETE verb, no status column, no `active` flag.
    await settle()
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'A-20 sent a DELETE — a travel pair has no removal path (carried-forward 39): the row is ' +
        'the only thing that distinguishes «a minimum of zero» from «never evaluated»',
    ).toHaveLength(0)
  })
})

// ── the detections table is the server's, not six rows built from EMPLOYEES ─────────────

describe("the detections list is the server's, never buildDetections over module-level EMPLOYEES", () => {
  it('stops re-verdicting implausibility in the browser from a local RAW_DETECTIONS literal', async () => {
    serveSeededState()
    mount()
    await awaitServedMatrix()

    // `RAW_DETECTIONS` (`:52-59`) is six rows built from `EMPLOYEES` at module scope, and
    // `buildDetections` (`:62-72`) decides `flagged` client-side by comparing a locally
    // computed gap against the locally held matrix. The verdict belongs to the server: the
    // queue item is raised by the check (§5.3.5), and `t07.spec.tsx` owns the queue itself —
    // this file only asserts A-20 stops inventing the list. `GEO-1` is the prototype's own
    // id format (`:67`) and appears in no contract.
    expect(
      screen.queryAllByText('GEO-1'),
      "A-20 still renders its own fabricated detection ids — the geographic_implausibility " +
        'items are review-queue items the server raises, not a client-side recount',
    ).toHaveLength(0)
  })
})
