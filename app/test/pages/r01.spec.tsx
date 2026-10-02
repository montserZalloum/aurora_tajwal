import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShiftTypeRow, SiteRow } from '@tajwal/contracts'
import R01ShiftTypes from '../../src/pages/roster/R01ShiftTypes'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-1 «أنواع الشفتات» against the real API (phase-2 spec §4 and §5, README §6).
 *
 * The screen is one idea: **a shift is a window and a handover moment, and those two
 * fields generate the boundary day**. Nothing on this screen stores a "six-hour Sunday"
 * flag; the six-hour day is a consequence of where the handover falls inside the window
 * (FR-ROS-3a, migration 0200's `shift_type` comment). A site that moves its handover from
 * 12:00 to 10:00 needs a configuration change and not a data migration, and the way a
 * user finds that out before pressing save is **the live split hint** — which is what this
 * file is mostly about.
 *
 * It automates gate.md §3 check 2, verbatim: *«R-1: set a copy of the morning shift's
 * handover to 10:00; the live hint reads `4 + 8`; set it to 06:00 (edge) and the hint
 * reads «تحويل كامل»»* — plus the parts of §5's R-1 row a human would otherwise have to
 * walk: the CRUD, the window/handover validation, and the usage count. The gate says «a
 * copy» because a human walking a live database should not re-date the seeded Phosphate
 * morning shift; here nothing is written unless a test presses «حفظ», so the same reading
 * is taken from the real row's open edit form and no copy is needed.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `SHIFT_TYPES`, `CYCLES`, `PATTERNS` and `SITES` from `src/data` and derives everything
 * from them — including the «الأنماط المستهلِكة» count, which it computes in the browser by
 * joining three seed arrays on a `D`/`N` token. Every assertion below fails against that,
 * and that is the point.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R01ShiftTypes.tsx`.
 *
 * ── THE LIVE SPLIT HINT IS NEW SURFACE ──────────────────────────────────────────────
 *
 * The prototype has no hint. It has a paragraph of prose under the detail card that
 * DESCRIBES the rule («إذا وقعت اللحظة داخل نافذة الشفت التالي يُقسَّم اليوم تناسبياً») and
 * shows nothing for the shift in front of you. So the names below are not a description of
 * an existing layout — they ARE the specification the wiring lane must build:
 *
 *   • On the shift-type form (add and edit), a read-only computed field (DS-33) labelled
 *     **«ناتج يوم الحد»**.
 *   • It states the two halves of the boundary day, **each half immediately beside its own
 *     crew word**: «خارجة» for the crew handing the day over, «داخلة» for the crew arriving
 *     onto it. «4 ساعات خارجة + 8 ساعات داخلة» and «4.0 خارجة + 8.0 داخلة» both read
 *     correctly; «4 + 8» alone does not, and the reason is the whole of PD-92 below.
 *     («الوردية الخارجة» / «الوردية الداخلة» is R-4's own wording for the same two crews,
 *     and «يوم الحد» is R-4's own name for the day — this file borrows both rather than
 *     inventing a third vocabulary.)
 *   • It adds the words **«تحويل كامل»** exactly when one half is the whole nominal length
 *     and the other is zero — the gate's own phrase.
 *   • It is LIVE and LOCAL: it recomputes as the handover field changes, before any save,
 *     and asks the server nothing.
 *
 * Three further names this file fixes, because the prototype's controls have no accessible
 * name at all (a bare `IconButton` with a Pencil in it) or do not exist:
 * **«تعديل نوع الشفت»** on each row opens the edit form, **«سحب من الخدمة»** retires a
 * shift type, **«إظهار المسحوبة»** asks the server for the retired ones
 * (`include_retired=true`), and a row whose `retired_at` is set is marked **«مسحوب»** —
 * the same shape A-6 and A-8 give «إظهار المؤرشفة» / «مؤرشف», with this lane's verb
 * because the endpoint is `retire` and not `archive`. WHERE «سحب من الخدمة» sits — on the
 * row or beside the selected shift type — is a layout question, and PD-6 leaves layout to
 * the approved screen: the tests below look for it in the row first and on the page after,
 * and assert only the name, the endpoint and what happens to the list. «إضافة نوع شفت» and
 * «حفظ» keep the names the approved layout already gives them.
 *
 * ── PD-92: ASSERT THE ATTRIBUTION, NOT THE TOTAL ────────────────────────────────────
 *
 * `boundarySplit()` (packages/contracts) is not symmetric and the tests here are written
 * around that. A handover strictly INSIDE the window splits the day —
 * `outgoing = offset(window_start, handover)`, `incoming = nominal − outgoing`. A handover
 * on the window's OWN START gives the whole day to the crew ARRIVING (`0 + nominal`); one
 * on the window's OWN END gives it to the crew ALREADY WORKING it (`nominal + 0`). The two
 * edges are mirror images, and `boundarySplit`'s first version collapsed them into one
 * reading. That defect survived 3,224 corpus cells, because every check on the SUM passes
 * either way — `outgoing + incoming = nominal` is preserved by both answers — and it is
 * visible only in WHICH CREW IS CREDITED. Sent through the flip (PD-69, PD-71) it would
 * have handed a transition day to the pattern the man was arriving on instead of the one
 * he was leaving. So every hint case below asserts the two halves BY NAME, and the edge
 * cases also assert the mirror reading is ABSENT.
 *
 * The expected splits are written out as literals and never computed by importing
 * `boundarySplit`: a spec that derives its expectation from the function it is checking
 * agrees with itself no matter what either of them does.
 *
 * ── the controls, said out loud ─────────────────────────────────────────────────────
 *
 * ANTI-BLANK: «حراسة مستمرة» is a shift type only the server has, and the first case
 * asserts it is on screen. A component that renders nothing fails there.
 *
 * POSITIVE CONTROL 1 (hard-coded value). *«06:00–18:00 @ 12:00 splits 6 + 6»* would pass
 * against a hint that renders the constant «6 + 6», or against one that renders
 * `nominal ÷ 2`. It is paired with *«@ 10:00 gives 4 + 8»*, which neither of those passes.
 *
 * POSITIVE CONTROL 2 (the collapsed edge — the PD-92 defect itself). *«@ 06:00 hands the
 * whole day to the arriving crew»* passes against a `boundarySplit` that answers "the
 * incoming crew takes the whole shift" at EITHER edge. It is paired with *«@ 18:00 keeps
 * the whole day with the crew already working it»*, which that implementation fails, and
 * with *«the same clock time is a different edge on a different window»*, which fails any
 * implementation that keys on the wall clock rather than on the window it sits in.
 *
 * POSITIVE CONTROL 3 (the 24-hour window). A page that re-derives the nominal length with
 * `offsetSeconds(window_start, window_end)` gets 0 for a 24-hour window instead of 86,400
 * — and then `boundarySplit` reports `0 + 0`, a day nobody worked. The list case reads 24.0
 * hours off such a row and the hint case reads `12 + 12` off its form.
 *
 * ── five choices, the same five a01.spec.tsx states ─────────────────────────────────
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is not installed;
 *   `app/test/api-client.spec.ts` and the phase-1 page specs already share this pattern,
 *   and one convention beats two. Each reply is built INSIDE the mock so every call gets a
 *   fresh `Response` — a body stream can be consumed once.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of the
 *   gate. A spec that cannot compile is not a red test, it is a broken build. So the PAGE
 *   is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken from the landed code.
 *   `ShiftTypeRow` and `SiteRow` come from `@tajwal/contracts` rather than being retyped;
 *   `GET /shift-types` answers in the `{rows, total_row_count, totals}` envelope
 *   `PgShiftTypeService.list` builds (CONVENTIONS §4, INV-9); `usage_count` is a column the
 *   SERVER computes in `USAGE_COUNT_SUBQUERY` and not something a browser could derive;
 *   and the times carry SECONDS — `'06:00:00'`, not `'06:00'` — because the service selects
 *   `window_start::text` and a PostgreSQL `time` cast to text is `HH:MM:SS`. That last one
 *   is a defect this file was written on top of rather than around, and §"what is wrong"
 *   at the foot of this header says so.
 *
 *   No case asks for a REASON on any of R-1's writes. §5.8's sensitive list does not name
 *   shift types, `createShiftTypeSchema` has no reason field, and none of
 *   `rostering.shift_type.{read,write,retire}` is a sensitive permission — asserting a
 *   reason prompt here would send the wiring lane to build a field the Zod schema strips.
 *
 *   Nothing is written down that the clock decides. There are no dated rows on this screen
 *   at all: a shift type is a window, not a period, so no fixture here hangs off `new
 *   Date()` and none needs to.
 *
 * ── what is wrong upstream, found while writing this ────────────────────────────────
 *
 *   `GET /shift-types` answers `window_start: "06:00:00"` (the service's `::text` cast)
 *   while `updateShiftTypeSchema` — which IS `createShiftTypeSchema` — accepts only
 *   `timeString`, `/^([01]\d|2[0-3]):[0-5]\d$/`. The row a `GET` returns therefore cannot
 *   be `PUT` back unchanged: the full-replacement update refuses its own read. Other
 *   phase-2 tests that need `HH:MM` reach for `to_char(window_start,'HH24:MI')` instead,
 *   so the shape is known elsewhere in the repository. This file sends the honest
 *   `HH:MM:SS` the landed service produces and asserts the page renders `HH:MM` and posts
 *   `HH:MM` — assertions that hold whichever end is repaired.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R1 = screenDef('R-1')

// ── the fixture ─────────────────────────────────────────────────────────────

const JPMC_SITE = '01JSITE00000000000000JPMC'
const GOLD_SITE = '01JSITE00000000000000GOLD'

const JPMC_NAME = 'الفوسفات — الشيدية'
const GOLD_NAME = 'المثلث الذهبي'

const MORNING = '01JSHIFT000000000000SHD12'
const EVENING = '01JSHIFT000000000000SHN12'
const OFFICE = '01JSHIFT0000000000000SHD8'
const GUARD = '01JSHIFT000000000000SHGRD'
const RETIRED = '01JSHIFT0000000000000SHA8'

const MORNING_NAME = 'صباحي الفوسفات — 12 ساعة'
const EVENING_NAME = 'ليلي الفوسفات — 12 ساعة'
const OFFICE_NAME = 'دوام مكتبي — 8 ساعات'
const GUARD_NAME = 'حراسة مستمرة'
const RETIRED_NAME = 'مسائي — 8 ساعات'

/**
 * `SHIFT_TYPES` shipped «صباحي 12 ساعة», 06:00–18:00, handover **06:00**. Spec §6 calls
 * that a seed bug and corrects it: *«the prototype's `SH-D12` carries `handover: '06:00'`,
 * which would never split — fix the seed, not the generator»*. Read literally, that
 * morning shift hands over at the moment it begins, which is the edge that gives the whole
 * day to the arriving crew — and the entire Phosphate year would have generated without a
 * single six-hour Sunday. The seed lane has since applied the correction in the working
 * tree, so `packages/seed-data` now says 12:00 too; what still separates the two is
 * everything else about this row, and — the case below — the `HH:MM` rendering, since the
 * server's own answer arrives as `12:00:00`.
 */
const MORNING_SHIFT: ShiftTypeRow = {
  id: MORNING,
  legal_entity_id: 'TAJWAL',
  site_id: JPMC_SITE,
  code: 'SH-D12',
  name_ar: MORNING_NAME,
  name_en: 'Phosphate morning',
  window_start: '06:00:00',
  window_end: '18:00:00',
  crosses_midnight: false,
  nominal_seconds: 43_200,
  handover_moment: '12:00:00',
  // Computed by the server over `roster_pattern ⋈ cycle_definition` (`USAGE_COUNT_SUBQUERY`).
  // Deliberately not a number the browser could reach: the prototype's own join of
  // `CYCLES` × `PATTERNS` for this shift answers 3.
  usage_count: 5,
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-01-02T06:00:00.000Z',
}

/**
 * The mirror. 18:00 is this window's own START — the crew arriving at 18:00 was always
 * going to work all twelve hours — which is why Phosphate's evening patterns A2 and B2
 * have zero six-hour days across the whole 403-day plan while A1 and B1 have all 58.
 * The SAME clock time on `MORNING_SHIFT` is that window's own END and means the opposite.
 */
const EVENING_SHIFT: ShiftTypeRow = {
  ...MORNING_SHIFT,
  id: EVENING,
  code: 'SH-N12',
  name_ar: EVENING_NAME,
  name_en: 'Phosphate evening',
  window_start: '18:00:00',
  window_end: '06:00:00',
  crosses_midnight: true,
  handover_moment: '18:00:00',
  usage_count: 4,
}

/** `handover_moment` NULL: «an eight-hour office day has no handover and never splits». */
const OFFICE_SHIFT: ShiftTypeRow = {
  ...MORNING_SHIFT,
  id: OFFICE,
  site_id: null,
  code: 'SH-D8',
  name_ar: OFFICE_NAME,
  name_en: 'Office day',
  window_start: '07:00:00',
  window_end: '15:00:00',
  crosses_midnight: false,
  nominal_seconds: 28_800,
  handover_moment: null,
  usage_count: 0,
}

/**
 * The 24-hour window. `window_end = window_start` is 86,400 s and NOT the zero
 * `offsetSeconds` alone reports — migration 0200's `shift_type_nominal_matches_window`
 * says so in a `CASE`, and `boundarySplit` says so in an `if`. The row cannot be created
 * through `POST /shift-types` (`createShiftTypeSchema` refuses it: «a shift window of
 * exactly 24 hours is a pattern, not a shift»), so this is a READ-side case — the CHECK
 * that anticipates the row is the reason a row like it can exist to be read at all.
 *
 * Handed over at 20:00, twelve hours into the window: `12 + 12`. A page that recomputes
 * the nominal length instead of reading `nominal_seconds` gets 0, and then reports a day
 * of `0 + 0` — a shift nobody worked, stated with confidence.
 */
const GUARD_SHIFT: ShiftTypeRow = {
  ...MORNING_SHIFT,
  id: GUARD,
  site_id: GOLD_SITE,
  code: 'SH-GRD',
  name_ar: GUARD_NAME,
  name_en: 'Continuous guard',
  window_start: '08:00:00',
  window_end: '08:00:00',
  crosses_midnight: true,
  nominal_seconds: 86_400,
  handover_moment: '20:00:00',
  usage_count: 2,
}

/** Retired, not deleted (INV-10). Absent from the default list; present on request. */
const RETIRED_SHIFT: ShiftTypeRow = {
  ...MORNING_SHIFT,
  id: RETIRED,
  site_id: GOLD_SITE,
  code: 'SH-A8',
  name_ar: RETIRED_NAME,
  name_en: 'Afternoon',
  window_start: '15:00:00',
  window_end: '23:00:00',
  crosses_midnight: false,
  nominal_seconds: 28_800,
  handover_moment: null,
  usage_count: 0,
  retired_at: '2026-07-01T09:00:00.000Z',
}

const SEEDED_CATALOGUE = [MORNING_SHIFT, EVENING_SHIFT, OFFICE_SHIFT, GUARD_SHIFT, RETIRED_SHIFT]

/**
 * In `SHIFT_TYPES` and not in the server's answer — the fallback detector. The fixture
 * differs from the prototype in both directions, the way a01's does: it ADDS «حراسة
 * مستمرة», which `src/data` has never heard of, and DROPS three shift types it has.
 */
const PROTOTYPE_ONLY = [
  { code: 'SH-D10', name: 'يوميات 10 ساعات' },
  { code: 'SH-HK', name: 'خدمات فندقية' },
  { code: 'SH-N8', name: 'ليلي 8 ساعات' },
]

/**
 * `siteById()` (`packages/seed-data/core.ts`) falls back to `SITES[0]` — «سمنترا» — for any
 * id it does not know, and every site id here is a ULID it does not know. So a screen still
 * resolving site names through the seed labels EVERY row «سمنترا», silently and uniformly.
 */
const SEED_SITE_FALLBACK = 'سمنترا'

const SITE_ROWS: SiteRow[] = [
  {
    id: JPMC_SITE,
    legal_entity_id: 'TAJWAL',
    client_id: '01JCLIENT0000000000000CL2',
    code: 'JPMC',
    name_ar: JPMC_NAME,
    name_en: 'JPMC Shadeeh',
    geo_label: 'الشيدية — معان',
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'emerald',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-02T05:00:00.000Z',
  },
  {
    id: GOLD_SITE,
    legal_entity_id: 'TAJWAL',
    client_id: '01JCLIENT0000000000000CL3',
    code: 'GLD',
    name_ar: GOLD_NAME,
    name_en: 'Golden Triangle',
    geo_label: 'العقبة',
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'amber',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-02T05:00:00.000Z',
  },
]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[], totalRows: readonly T[] = rows) => ({
  rows,
  // `PgShiftTypeService.list` counts the FILTERED set before the page window. The table
  // receives only the requested page; the footer must still state the server's count.
  total_row_count: totalRows.length,
  totals: {},
})

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.shift_type.read',
  details: { required: ['rostering.shift_type.read'] },
  trace_id: '01JTRACE00000000000000403',
}

/**
 * `zodBody`'s refusal (`platform/http/validation.pipe.ts`), envelope and Arabic verbatim,
 * carrying the field path `createShiftTypeSchema`'s `superRefine` puts on the issue.
 */
const HANDOVER_OUTSIDE_WINDOW = {
  code: 'ValidationFailed',
  message_ar: 'فشل التحقق من صحة الطلب',
  message_en:
    'request body failed validation: handover_moment: the handover moment falls outside ' +
    'the shift window — a shift handed over to a crew that is not there yet',
  details: {
    fields: [
      {
        path: 'handover_moment',
        code: 'custom',
        message_en:
          'the handover moment falls outside the shift window — a shift handed over to a ' +
          'crew that is not there yet',
        message_ar: 'فشل التحقق من صحة الحقل',
      },
    ],
  },
  trace_id: '01JTRACE00000000000000422',
}

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `shift_type ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}

type Route = {
  method: string
  path: RegExp
  reply: Reply | ((req: Recorded, match: RegExpExecArray) => Reply)
}

let routes: Route[] = []
let calls: Recorded[] = []
/** Mutable per test: the writes below update it, so a refetch sees the catalogue as the
 *  server now holds it rather than as the test set it up. */
let catalogue: ShiftTypeRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  catalogue = SEEDED_CATALOGUE.map((row) => ({ ...row }))

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body:
          typeof init.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)

      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(recorded, match) : route.reply
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }

      // Nothing in this file answers that request. Returned as an envelope rather than
      // thrown, so a screen reaching for an endpoint nobody planned says so out loud
      // instead of having the failure flattened into the client's NetworkError.
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `r01.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
            details: {},
            trace_id: '01JTRACE00000000000000501',
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function serveSeededState() {
  /**
   * `ShiftTypeController.list` → `PgShiftTypeService.list`, filter for filter.
   *
   * `site` is `site_id = $1` and NOTHING ELSE — the site-agnostic rows whose `site_id` is
   * NULL are dropped by it, even though the column's own comment calls them «a catalogue
   * entry usable by every site». That is the landed behaviour and it is reproduced here
   * exactly, because the screen's job is to show what the server answered, not to improve
   * on it in the browser. (Reported: see the header.)
   */
  serve('GET', /^\/api\/shift-types$/, (req) => {
    const site = req.query.get('site')
    const includeRetired = req.query.get('include_retired') === 'true'
    const filteredRows = catalogue.filter((row) => {
      const matchesSite = site === null || row.site_id === site
      const matchesRetired = includeRetired || row.retired_at === null
      return matchesSite && matchesRetired
    })
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    const rows = filteredRows.slice((page - 1) * limit, page * limit)
    return { body: listOf(rows, filteredRows) }
  })

  serve('GET', /^\/api\/shift-types\/([^/]+)$/, (_req, match) => {
    const row = catalogue.find((shift) => shift.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound(match[1] ?? '') }
  })

  // R-1 shows the site each shift type is scoped to and offers a site filter. `GET /sites`
  // is A-2's endpoint and out of this file's scope, so it answers honestly and only two
  // assertions touch it: the filter sends the id the server gave it, and «سمنترا» — the
  // seed's fallback name — is never on screen.
  serve('GET', /^\/api\/sites$/, { body: listOf(SITE_ROWS) })

  /**
   * `ShiftTypeRepository.create` returns the literal `0 AS usage_count` where `update` and
   * `retire` both run `USAGE_COUNT_SUBQUERY` — reproduced, because a stub that answered
   * the real count on a create would hide it.
   */
  serve('POST', /^\/api\/shift-types$/, (req) => {
    const created = storedShiftType(req.body ?? {}, {
      ...MORNING_SHIFT,
      id: '01JSHIFT00000000000000NEW',
      usage_count: 0,
      retired_at: null,
      created_at: '2026-09-03T07:00:00.000Z',
    })
    catalogue = [...catalogue, created]
    return { body: created }
  })

  /**
   * A FULL REPLACEMENT and not a patch: `updateShiftTypeSchema` IS `createShiftTypeSchema`
   * and the service's `UPDATE` writes every column from the body. So the answer is built
   * the same way the create's is — never by spreading the request over the stored row,
   * which would hand a form that posted `nominal_seconds` its own number straight back
   * and let the case below pass for the wrong reason.
   */
  serve('PUT', /^\/api\/shift-types\/([^/]+)$/, (req, match) => {
    const row = catalogue.find((shift) => shift.id === match[1])
    if (!row) return { status: 404, body: notFound(match[1] ?? '') }
    const updated = storedShiftType(req.body ?? {}, row)
    catalogue = catalogue.map((shift) => (shift.id === updated.id ? updated : shift))
    return { body: updated }
  })

  serve('POST', /^\/api\/shift-types\/([^/]+)\/retire$/, (_req, match) => {
    const row = catalogue.find((shift) => shift.id === match[1])
    if (!row) return { status: 404, body: notFound(match[1] ?? '') }
    const retired: ShiftTypeRow = { ...row, retired_at: '2026-09-03T07:30:00.000Z' }
    catalogue = catalogue.map((shift) => (shift.id === retired.id ? retired : shift))
    return { body: retired }
  })
}

/**
 * The row the SERVICE would really have stored for this body, for both writes.
 *
 * Every column is written from the payload — `PgShiftTypeService.update`'s `UPDATE` sets
 * all of them unconditionally and `create`'s `INSERT` names all of them. `nominal_seconds`
 * and `crosses_midnight` are DERIVED from the window with the arithmetic the database
 * CHECKs the row against; they are not in `createShiftTypeSchema` and a body carrying them
 * would have been stripped before the service saw it, so a form that DOES send them cannot
 * be rewarded by having its own value handed back. And the times come back with SECONDS on
 * them, because `SHIFT_TYPE_COLUMNS` selects `window_start::text` and a PostgreSQL `time`
 * cast to text is `HH:MM:SS` — the defect this file is written on top of.
 *
 * `id`, `legal_entity_id`, `usage_count`, `retired_at`, `created_by` and `created_at` come
 * from `base`: the write never touches them.
 */
function storedShiftType(body: Record<string, unknown>, base: ShiftTypeRow): ShiftTypeRow {
  const windowStart = String(body['window_start'] ?? '')
  const windowEnd = String(body['window_end'] ?? '')
  const handover = body['handover_moment']
  return {
    ...base,
    site_id: (body['site_id'] as string | null | undefined) ?? null,
    code: String(body['code'] ?? ''),
    name_ar: String(body['name_ar'] ?? ''),
    name_en: (body['name_en'] as string | null | undefined) ?? null,
    window_start: `${windowStart}:00`,
    window_end: `${windowEnd}:00`,
    crosses_midnight: windowEnd <= windowStart,
    nominal_seconds: secondsBetween(windowStart, windowEnd),
    handover_moment: handover === null || handover === undefined ? null : `${String(handover)}:00`,
  }
}

/**
 * The window's length in seconds, unrolled across midnight, with the 24-hour window
 * answering 86,400 the way migration 0200's CHECK states it. Written out here rather than
 * imported from `@tajwal/contracts` for the same reason the expected splits are: the stub
 * must not agree with the code under test by construction.
 */
function secondsBetween(from: string, to: string): number {
  const at = (hhmm: string) => {
    const [hours, minutes] = hhmm.split(':')
    return (Number(hours) * 60 + Number(minutes)) * 60
  }
  const span = at(to) - at(from)
  if (span > 0) return span
  return span === 0 ? 86_400 : span + 86_400
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R1.path]}>
        <R01ShiftTypes screen={R1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. Used where "nothing was sent" is the claim. */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

/** Whitespace-normalised text, so a reading is not hostage to how the JSX wraps. */
const flat = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

/** The catalogue row carrying `text`, located the way a user points at one. */
function shiftRow(text: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(text))
  if (!row) {
    throw new Error(
      `the catalogue has no row for «${text}» — it is not reading GET /api/shift-types`,
    )
  }
  return row
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-1 offers no ${name} control — ${why}`)
  return button
}

/**
 * The open Modal surface. `Modal` sets no `role="dialog"` (`src/ui/Modal.tsx`), so the
 * overlay is what identifies it; scoping form queries to it matters because the detail
 * card and the form label the same fields.
 */
function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('no form is open — the action did not open one')
  return dialog
}

/** The input/select of the `<Field>` whose label matches. */
function fieldControl(label: RegExp, root: HTMLElement = document.body): HTMLElement {
  const found = Array.from(root.querySelectorAll('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`no field labelled ${label} in this form`)
  const inner = found.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  const control = found.parentElement?.querySelector<HTMLElement>('input, select, textarea')
  if (!control) throw new Error(`the field labelled ${label} has no control in it`)
  return control
}

/** The `<Field>` wrapper a control sits in — where `Field error` renders (DS-33). */
function fieldOf(control: HTMLElement): HTMLElement {
  let node: HTMLElement | null = control.parentElement
  while (node && !node.querySelector('label')) node = node.parentElement
  if (!node) throw new Error('the control is not inside a <Field>')
  return node
}

/** Open one row's edit form. «تعديل نوع الشفت» is new surface — see the header. */
function openEditForm(code: string): HTMLElement {
  const [edit] = within(shiftRow(code)).queryAllByRole('button', { name: /تعديل/ })
  if (!edit) {
    throw new Error(
      `the row for ${code} offers no «تعديل نوع الشفت» control — the prototype's pencil ` +
        'IconButton has no accessible name at all',
    )
  }
  fireEvent.click(edit)
  return openDialog()
}

// ── the live split hint ─────────────────────────────────────────────────────

const HINT_LABEL = 'ناتج يوم الحد'

/**
 * The hint's reading. The label is located first, then the smallest ancestor that carries
 * both the label and a number is taken as the hint — so a `ReadOnly`, a `Field`, a `Stat`
 * or a plain labelled `div` all satisfy the specification and none of them is mandated.
 */
function splitHint(root: HTMLElement = openDialog()): string {
  const carriers = Array.from(root.querySelectorAll<HTMLElement>('*')).filter((el) =>
    (el.textContent ?? '').includes(HINT_LABEL),
  )
  const deepest = carriers.find(
    (el) => !carriers.some((other) => other !== el && el.contains(other)),
  )
  if (!deepest) {
    throw new Error(
      `the form has no «${HINT_LABEL}» hint on it — the live split hint is the point of ` +
        'this screen (gate.md §3.2) and the prototype has only a paragraph describing it',
    )
  }
  let node: HTMLElement | null = deepest
  for (let hops = 0; node && hops < 5; hops += 1) {
    const text = flat(node).split(HINT_LABEL).join(' ').replace(/\s+/g, ' ').trim()
    if (/\d/.test(text)) return text
    node = node.parentElement
  }
  throw new Error(`«${HINT_LABEL}» is on the form but states no numbers`)
}

/**
 * True when `hours` is stated immediately beside `crew` — «6 خارجة», «6.0 ساعات خارجة»,
 * «خارجة: 6.0». The crew word is what carries the attribution; the position of the number
 * relative to it is not something this file needs to legislate.
 */
function halfIs(text: string, crew: 'خارجة' | 'داخلة', hours: number): boolean {
  const n = `${hours}(?:\\.0+)?`
  return (
    new RegExp(`(?:^|[^\\d.])${n}\\s*(?:ساعات|ساعة|س)?\\s*${crew}`).test(text) ||
    new RegExp(`${crew}\\s*[:：]?\\s*${n}(?![\\d.])`).test(text)
  )
}

function expectHalves(text: string, outgoing: number, incoming: number, why: string) {
  expect(
    halfIs(text, 'خارجة', outgoing),
    `${why} — the hint reads «${text}», which does not state ${outgoing} خارجة`,
  ).toBe(true)
  expect(
    halfIs(text, 'داخلة', incoming),
    `${why} — the hint reads «${text}», which does not state ${incoming} داخلة`,
  ).toBe(true)
}

/** Set the handover field of an open form and hand back the hint's new reading. */
function setHandover(form: HTMLElement, at: string): string {
  fireEvent.change(fieldControl(/لحظة التسليم/, form), { target: { value: at } })
  return splitHint(form)
}

/**
 * Press a labelled switch ONCE, whichever of the approved controls the wiring lane
 * reaches for. `Checkbox` wraps a real `<input>`; `Toggle` is a `<label>` around a
 * `<span onClick>` with no input at all (`src/ui/Field.tsx`), so neither
 * `role="checkbox"` nor `getByLabelText` reaches both; a `Button` is neither.
 *
 * ONCE is the whole difficulty. `Toggle`'s handler is on the OUTER span and the knob is
 * a span inside it, so clicking every span in the label fires `onChange` twice — the
 * switch goes on and straight back off, the request never carries `include_retired=true`,
 * and the case is red for a reason that has nothing to do with the screen. So exactly one
 * element is clicked, and the outermost span is the one that carries the handler.
 */
function pressSwitch(label: RegExp) {
  const [box] = screen.queryAllByRole('checkbox', { name: label })
  if (box) {
    fireEvent.click(box)
    return
  }
  const [button] = screen.queryAllByRole('button', { name: label })
  if (button) {
    fireEvent.click(button)
    return
  }
  const found = Array.from(document.querySelectorAll<HTMLElement>('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`R-1 offers no ${label} switch — the retired rows cannot be asked for`)
  const inner = found.querySelector<HTMLElement>('input') ?? found.querySelector<HTMLElement>('span')
  fireEvent.click(inner ?? found)
}

/**
 * The retire control for one shift type. WHERE it sits is not this file's business —
 * PD-6 wires the approved screen in place, and a control on the row and a control beside
 * the selected row are both that screen. So the row is searched first and the page after
 * it, and what the case asserts is the name, the endpoint and what happens to the list.
 */
function retireControl(row: HTMLElement): HTMLElement {
  const [inRow] = within(row).queryAllByRole('button', { name: /سحب من الخدمة/ })
  if (inRow) return inRow
  const [onPage] = screen.queryAllByRole('button', { name: /سحب من الخدمة/ })
  if (!onPage) {
    throw new Error(
      'R-1 offers no «سحب من الخدمة» control — INV-10 replaces deletion with retirement ' +
        'and the prototype offers neither',
    )
  }
  return onPage
}

/** The catalogue rows carrying `text` — zero of them is the claim after a retire. */
const shiftRowsFor = (text: string) =>
  screen.queryAllByRole('row').filter((row) => (row.textContent ?? '').includes(text))

/** Walk a confirmation step if the screen offers one. */
function confirmIfAsked() {
  const [confirm] = screen.queryAllByRole('button', { name: /تأكيد|نعم، / })
  if (confirm) fireEvent.click(confirm)
}

// ── the catalogue (GET /api/shift-types) ────────────────────────────────────

describe('the catalogue comes from GET /api/shift-types', () => {
  it('renders the shift types the server sent, and only those', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/shift-types$/).length,
        'R-1 never asked for GET /api/shift-types — it is still reading the SHIFT_TYPES fixture',
      ).toBeGreaterThan(0),
    )
    const firstListCall = callsTo('GET', /^\/api\/shift-types$/)[0]
    expect(firstListCall?.query.get('page')).toBe('1')
    expect(firstListCall?.query.get('limit')).toBe('50')

    // «حراسة مستمرة» exists only in the server's answer and «يوميات 10 ساعات» only in
    // `packages/seed-data`. CONVENTIONS §6 is explicit that a wired screen DELETES its
    // fake-data fallback rather than commenting it out, and this is why: a shift type is
    // consumed by a cycle, which generates a pattern, which is what المطلوب is computed
    // from. A catalogue that quietly falls back on the seed offers a planner windows
    // nobody configured, and the number that comes out the far end has no owner.
    expect(await waitFor(() => shiftRow(GUARD_NAME))).toBeTruthy()
    expect(shiftRow(MORNING_NAME)).toBeTruthy()
    for (const absent of PROTOTYPE_ONLY) {
      expect(
        screen.queryAllByText(absent.name),
        `«${absent.name}» is on screen and the server never sent it — the list is reading SHIFT_TYPES`,
      ).toHaveLength(0)
      expect(screen.queryAllByText(absent.code)).toHaveLength(0)
    }

    // The retired one is not in the default answer, so it is not on screen either.
    expect(
      screen.queryAllByText(RETIRED_NAME),
      'a retired shift type is being offered as though it were live',
    ).toHaveLength(0)

    // `code` is what a shift type is called in every cycle's `shift_sequence`; a list that
    // shows only a name cannot be reconciled against a cycle definition.
    expect(screen.getAllByText('SH-GRD').length).toBeGreaterThan(0)

    // Every site id in this fixture is a ULID `siteById` does not know, and it answers
    // `SITES[0]` for anything it does not know rather than failing.
    expect(
      screen.queryAllByText(SEED_SITE_FALLBACK),
      'every row is labelled «سمنترا» — site names are still resolved through packages/seed-data',
    ).toHaveLength(0)
  })

  it("shows the server's handover moment, not the seed value that never splits", async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    // Spec §6: `SH-D12` shipped with `handover: '06:00'` and the corrected value is
    // `12:00`. Both are legal times inside a 06:00–18:00 window and both render without
    // complaint; the difference is that one of them produces 58 six-hour Sundays a year
    // and the other produces none. This is exactly the class of wrong value a fake-data
    // fallback hides — nothing looks broken, the plan is simply a different plan — and the
    // fix landing in `packages/seed-data` does not make the fallback safe, it only makes
    // this particular symptom of it invisible.
    const row = shiftRow(MORNING_NAME)
    expect(
      flat(row),
      'the morning shift is not showing the 12:00 handover the server sent',
    ).toMatch(/12:00/)

    // And the seconds the `::text` cast appends are not shown to anybody: `timeString` is
    // `HH:mm` precisely so a handover can be typed back in the way it was read out.
    expect(
      flat(row),
      'the row prints the raw PostgreSQL time — 12:00:00 is not a value this form accepts back',
    ).not.toMatch(/12:00:00/)
  })

  it('states the usage count the SERVER computed, not one derived from the seed', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    // README §6 gives R-1 a «usage count», and `USAGE_COUNT_SUBQUERY` computes it over
    // `roster_pattern ⋈ cycle_definition` — live patterns only, matched by
    // `shift_sequence ->> 'shift_type_id'`. The browser cannot reach that: it would have to
    // hold every pattern and every cycle in the estate to count them. The prototype tries
    // anyway, by matching a shift's `crossesMidnight` flag against a generic `D`/`N` token
    // in a seed cycle's sequence, and answers 3 for this shift. Five patterns consume it.
    expect(
      flat(shiftRow(MORNING_NAME)),
      'the usage count is a join the browser performed over CYCLES × PATTERNS',
    ).toMatch(/(^|[^\d.])5([^\d.]|$)/)
    expect(
      flat(shiftRow(OFFICE_NAME)),
      'the office shift is consumed by nothing and the screen still claims otherwise',
    ).toMatch(/(^|[^\d.])0([^\d.]|$)/)

    // Four live rows, and the server says four (INV-9). `DataTable`'s footer counts the
    // rows it was handed and the card's own footer states the number it is given, so
    // either can carry this — but the number must come from `total_row_count`, because the
    // moment the browser counts for itself the count stops being about the filtered SET.
    expect(
      flat(document.body),
      'the catalogue does not state how many shift types the server counted',
    ).toMatch(/(محسوب عن|الإجمالي عن) 4 /)
  })

  it('filters at the server: the site goes out as an id and the answer is rendered as sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    const select = screen
      .getAllByRole('combobox')
      .find((candidate) => /كل المواقع/.test(candidate.textContent ?? ''))
    if (!select) throw new Error('R-1 has no site filter on screen')
    const option = within(select).getByRole('option', { name: JPMC_NAME }) as HTMLOptionElement
    fireEvent.change(select, { target: { value: option.value } })

    // The user picks «الفوسفات — الشيدية»; `site_id` is a ULID. A screen that puts the
    // Arabic label on the query string asks for a site that does not exist and is answered
    // with an empty set — an empty catalogue that looks like a fact about the estate.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/shift-types$/).map((call) => call.query.get('site')),
        'the site filter did not reach the server as the id it was given',
      ).toContain(JPMC_SITE),
    )

    // And the answer is rendered as the server sent it. `PgShiftTypeService.list` filters
    // `site_id = $1`, which drops the site-agnostic rows — so «دوام مكتبي» goes, even
    // though it is usable at JPMC. The prototype's own filter keeps `siteId === null` rows
    // deliberately, and a screen that keeps filtering locally shows a catalogue the server
    // did not answer with. Whether the API's filter is right is a question for the API;
    // whether the browser may quietly disagree with it is not.
    await waitFor(() =>
      expect(
        screen.queryAllByText(OFFICE_NAME),
        'the browser is still filtering a list it already had',
      ).toHaveLength(0),
    )
    expect(shiftRow(EVENING_NAME)).toBeTruthy()
    expect(flat(document.body), 'the count still describes the unfiltered catalogue').toMatch(
      /(محسوب عن|الإجمالي عن) 2 /,
    )
  })

  it("shows the API's Arabic message when the read is refused, and no fixture behind it", async () => {
    serveSeededState()
    serve('GET', /^\/api\/shift-types$/, { status: 403, body: PERMISSION_DENIED })
    mount()

    // `rostering.shift_type.read` gates this screen and the sidebar is not the security
    // boundary — the API is. A screen reached by a bookmark must say what the server said;
    // falling back to `SHIFT_TYPES` here would show a plausible catalogue to somebody the
    // matrix denies, and the first thing they would do with it is quote a window.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    expect(screen.queryAllByText(MORNING_NAME)).toHaveLength(0)
  })
})

// ── the live split hint (gate.md §3 check 2) ────────────────────────────────

describe('the live split hint states which crew is credited (PD-92)', () => {
  it('splits 6 + 6 when the handover is at the middle of the window', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))
    const form = openEditForm('SH-D12')

    // 06:00–18:00 @ 12:00 — the Phosphate morning shift, and the reading spec §1.1 and
    // migration 0200's table comment both write out. POSITIVE CONTROL: this case alone
    // passes against a hint hard-coded to «6 + 6» and against one that renders nominal ÷ 2.
    // The next case is what those two fail.
    expectHalves(splitHint(form), 6, 6, 'a 12:00 handover inside 06:00–18:00 splits the day evenly')

    // It splits, so it is not a transfer. The word matters: «تحويل كامل» is what the gate
    // reads at an edge, and a hint that says it here says the boundary Sunday does not
    // exist on the one pattern the whole 403-day plan is checked against.
    expect(
      splitHint(form),
      'the hint calls an even split a whole transfer',
    ).not.toMatch(/تحويل كامل/)
  })

  it('gives 4 + 8 at 10:00 — the same generator, with no code change (gate §3.2)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))
    const form = openEditForm('SH-D12')

    // gate.md §3 check 2, first half, verbatim: *set the morning shift's handover to 10:00;
    // the live hint reads 4 + 8*. This is FR-ROS-1's «maximally configurable» made
    // checkable — the six-hour day is a property of where the handover sits, not of the
    // pattern, and a site that moves it needs a configuration change and not a migration.
    const hint = setHandover(form, '10:00')
    expectHalves(hint, 4, 8, 'a 10:00 handover inside 06:00–18:00 gives four hours to the outgoing crew')

    // Written the other way round it is the same total and a different day's work: the
    // outgoing crew is credited four hours, not eight. `outgoing + incoming = nominal`
    // cannot tell the two apart, which is the entire reason PD-92 exists.
    expect(
      halfIs(hint, 'خارجة', 8),
      `the hint reads «${hint}» — the halves are attributed to the wrong crews`,
    ).toBe(false)
    expect(hint, 'a proportional split is being called a whole transfer').not.toMatch(/تحويل كامل/)
  })

  it("hands the whole day to the ARRIVING crew at the window's own start (gate §3.2)", async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))
    const form = openEditForm('SH-D12')

    // gate.md §3 check 2, second half: *set it to 06:00 (edge) and the hint reads «تحويل
    // كامل»*. 06:00 is this window's own START — nothing is left behind, and the crew
    // arriving at 06:00 was always going to work all twelve hours.
    const hint = setHandover(form, '06:00')
    expect(hint, 'the gate asks for «تحويل كامل» at the edge and the hint does not say it').toMatch(
      /تحويل كامل/,
    )
    expectHalves(hint, 0, 12, 'the window’s own start gives the whole day to the arriving crew')

    // POSITIVE CONTROL: this case passes against the collapsed `boundarySplit` PD-92
    // records — the version that answered "the incoming crew takes the whole shift" at
    // EITHER edge. The next case is the one it fails.
    expect(
      halfIs(hint, 'خارجة', 12),
      `the hint reads «${hint}» — it credits the day to the crew that is leaving`,
    ).toBe(false)
  })

  it("keeps the whole day with the crew ALREADY WORKING it at the window's own end", async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))
    const form = openEditForm('SH-D12')

    // 18:00 on a 06:00–18:00 window is the window's own END: nobody arrives inside it at
    // all, so the whole day belongs to the crew that has been working it. This is the
    // mirror of the case above and the defect PD-92 records is that they were one case.
    // It survived 3,224 fixture cells because every check on the SUM passes either way,
    // and PD-69 sends the flip through this same function — so on a shift like this one a
    // `split_at_handover` would have credited the transition day to the pattern the man
    // was ARRIVING on rather than the one he was LEAVING. That is the precise
    // hours-vanish-at-a-flip failure `transition_day_override` exists to prevent.
    const hint = setHandover(form, '18:00')
    expect(hint, 'an edge handover is not being called a whole transfer').toMatch(/تحويل كامل/)
    expectHalves(hint, 12, 0, 'the window’s own end keeps the whole day with the crew working it')
    expect(
      halfIs(hint, 'داخلة', 12),
      `the hint reads «${hint}» — both edges are being collapsed into one reading (PD-92)`,
    ).toBe(false)
  })

  it('reads the same clock time as opposite edges of two different windows', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    // 18:00 is the morning shift's END and the evening shift's START. Same wall clock,
    // mirror answers — and this is not a curiosity: it is why Phosphate's A2 and B2 have
    // zero six-hour days across the whole 403-day plan while A1 and B1 have all 58. A hint
    // that keys on the time rather than on the window it sits inside gives one answer to
    // both, and the plan it describes is a plan the corpus does not contain.
    const evening = openEditForm('SH-N12')
    const eveningHint = setHandover(evening, '18:00')
    expect(eveningHint, 'the evening shift’s own start is an edge too').toMatch(/تحويل كامل/)
    expectHalves(
      eveningHint,
      0,
      12,
      '18:00 opens the 18:00–06:00 window, so the arriving crew takes all of it',
    )

    fireEvent.click(within(evening).getByRole('button', { name: /إلغاء/ }))

    const morning = openEditForm('SH-D12')
    const morningHint = setHandover(morning, '18:00')
    expectHalves(
      morningHint,
      12,
      0,
      '18:00 closes the 06:00–18:00 window, so the crew working it keeps all of it',
    )
  })

  it('never splits a shift that has no handover moment at all', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(OFFICE_NAME))
    const form = openEditForm('SH-D8')

    // `handover_moment` NULL means «this shift always transfers whole», and the contracts
    // say why the field is nullable rather than defaulted to the window's start: the two
    // read the same and mean the same, and only one of them says so. An eight-hour office
    // day has no handover; the hint must not invent one.
    const hint = splitHint(form)
    expect(hint, 'a shift with no handover is not being called a whole transfer').toMatch(
      /تحويل كامل/,
    )
    expectHalves(hint, 0, 8, 'a shift with no handover is worked whole by the crew on it')
  })

  it('reads a 24-hour window as 86,400 seconds and not as zero', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(GUARD_NAME))

    // `window_end = window_start` is the case a naive `offsetSeconds` gets wrong: it reads
    // zero elapsed where migration 0200's `shift_type_nominal_matches_window` says 86,400.
    // In the list that is a day's guard duty rendered as no hours at all.
    expect(
      flat(shiftRow(GUARD_NAME)),
      'the 24-hour window is not rendering its 86,400 nominal seconds as 24 hours',
    ).toMatch(/(^|[^\d.])24\.0(?!\d)/)

    // POSITIVE CONTROL for the same mistake one level down. A hint that derives the
    // nominal length from the window with a bare `offsetSeconds` gets 0 here, and then
    // `outgoing >= nominal` sends it down the whole-transfer branch and it reports `0 + 0`
    // — a day nobody worked, stated with confidence, on a shift somebody is standing.
    const form = openEditForm('SH-GRD')
    const hint = splitHint(form)
    expectHalves(hint, 12, 12, 'a 20:00 handover splits a 24-hour window in half')
    expect(hint, 'a 24-hour window split in half is not a whole transfer').not.toMatch(
      /تحويل كامل/,
    )
  })

  it('recomputes as the field changes and asks the server nothing', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))
    const form = openEditForm('SH-D12')
    const before = calls.length

    // LIVE is the requirement in §5's R-1 row — *«shows the resulting split live»* — and it
    // is what makes the field self-explaining instead of a number you find out about after
    // saving. The arithmetic is `boundarySplit`'s, which is in `@tajwal/contracts` for
    // exactly this reason: the same function the generator applies and the database CHECKs
    // against, running in the browser as the user types.
    expectHalves(setHandover(form, '12:00'), 6, 6, 'the hint did not follow the field to 12:00')
    expectHalves(setHandover(form, '10:00'), 4, 8, 'the hint did not follow the field to 10:00')
    expectHalves(setHandover(form, '09:00'), 3, 9, 'the hint did not follow the field to 09:00')

    expect(
      calls.slice(before).map((call) => `${call.method} ${call.path}`),
      'typing a handover moment sent a request — the split is computed, not fetched',
    ).toHaveLength(0)
    expect(mutations(), 'reading the hint wrote something to the server').toHaveLength(0)
  })
})

// ── the writes ──────────────────────────────────────────────────────────────

describe('a shift type is created and replaced through the API', () => {
  it('posts the window and the handover, and never the two fields the server derives', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))
    const readsBefore = callsTo('GET', /^\/api\/shift-types$/).length

    fireEvent.click(actionButton(/إضافة نوع شفت/, '§4 gives R-1 POST /shift-types'))
    const form = openDialog()
    fireEvent.change(fieldControl(/الكود/, form), { target: { value: 'SH-E10' } })
    fireEvent.change(fieldControl(/الاسم(?!ية)/, form), { target: { value: 'مسائي 10 ساعات' } })
    fireEvent.change(fieldControl(/بداية النافذة/, form), { target: { value: '06:00' } })
    fireEvent.change(fieldControl(/نهاية النافذة/, form), { target: { value: '18:00' } })
    fireEvent.change(fieldControl(/لحظة التسليم/, form), { target: { value: '10:00' } })

    // `nominal_seconds` is DERIVED from the window and is not a free field — the service
    // computes it with `offsetSeconds` and the database CHECKs that the two agree. So the
    // form states it and does not collect it; the prototype's editable «الساعات الاسمية»
    // box, its mismatch warning and its «تصحيح تلقائي» button are all machinery for
    // keeping two numbers in step that the server never lets diverge.
    expect(
      flat(form),
      'the form does not state the nominal length its window implies',
    ).toMatch(/(^|[^\d.])12\.0(?!\d)/)

    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/shift-types$/)
      if (posts.length === 0) throw new Error('the new-shift-type form sent nothing')
      return posts
    })

    expect(post?.body?.['code']).toBe('SH-E10')
    expect(post?.body?.['name_ar']).toBe('مسائي 10 ساعات')
    // `timeString` is `HH:mm` and refuses anything longer, so the form must send the shape
    // the schema accepts even though the row it was opened from arrived as `HH:MM:SS`.
    expect(post?.body?.['window_start'], 'the window start is not the HH:mm the schema takes').toBe(
      '06:00',
    )
    expect(post?.body?.['window_end']).toBe('18:00')
    expect(post?.body?.['handover_moment']).toBe('10:00')

    // Sending them invites the row the client believes in to differ from the row the
    // database will accept, and the failure surfaces as a CHECK violation far from here.
    expect(
      post?.body?.['nominal_seconds'],
      'the form posted a nominal length the server derives for itself',
    ).toBeUndefined()
    expect(
      post?.body?.['crosses_midnight'],
      'the form posted crosses_midnight, which is a consequence of the window',
    ).toBeUndefined()

    expect(idempotencyKeyOf(post!), 'the create went out without an Idempotency-Key').toBeTruthy()

    // The catalogue is the source of truth, so the mutation invalidates it rather than
    // pushing the response into local state — otherwise the list on screen and the list on
    // the server drift the moment anybody else adds a shift type too.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/shift-types$/).length,
        'the catalogue was not re-read after the shift type was created',
      ).toBeGreaterThan(readsBefore),
    )
  })

  it('opens a new shift with no handover, and the × clears one back to NULL', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    // A pre-filled handover records a moment nobody chose; a native time input has no
    // clear control, so «no handover» must be the default and reachable in one click.
    fireEvent.click(actionButton(/إضافة نوع شفت/, '§4 gives R-1 POST /shift-types'))
    const created = openDialog()
    expect(
      (fieldControl(/لحظة التسليم/, created) as HTMLInputElement).value,
      'a new shift type opens with a handover nobody picked',
    ).toBe('')
    expect(within(created).queryByTestId('r1-handover-clear')).toBeNull()
    fireEvent.click(within(created).getByRole('button', { name: /إلغاء/ }))

    const form = openEditForm('SH-D12')
    fireEvent.click(within(form).getByTestId('r1-handover-clear'))
    expect((fieldControl(/لحظة التسليم/, form) as HTMLInputElement).value).toBe('')
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/shift-types\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    expect(put?.body?.['handover_moment'], 'a cleared handover was not sent as NULL').toBeNull()
  })

  it('PUTs the whole row, not a patch of the handover that changed', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    const form = openEditForm('SH-D12')
    setHandover(form, '10:00')
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/shift-types\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })

    expect(put?.path).toBe(`/api/shift-types/${MORNING}`)
    expect(put?.body?.['handover_moment'], 'the change the user made did not reach the server').toBe(
      '10:00',
    )

    // `updateShiftTypeSchema` IS `createShiftTypeSchema` — a `PUT` is a FULL REPLACEMENT,
    // not a patch. That is not a stylistic choice: `site_id`, `name_en` and
    // `handover_moment` all carry `.default(null)`, so a body that simply does not mention
    // `site_id` unscopes a shift type that belonged to one site, and the service's `UPDATE`
    // writes every column unconditionally. A form that submits only what the user touched
    // quietly rewrites the rest.
    expect(put?.body?.['code'], 'the PUT omitted the code and would blank it').toBe('SH-D12')
    expect(put?.body?.['name_ar']).toBe(MORNING_NAME)
    expect(put?.body?.['site_id'], 'the PUT omitted the site and would unscope the shift').toBe(
      JPMC_SITE,
    )
    expect(put?.body?.['window_start']).toBe('06:00')
    expect(put?.body?.['window_end']).toBe('18:00')
    expect(idempotencyKeyOf(put!), 'the edit went out without an Idempotency-Key').toBeTruthy()
  })

  it('refuses a handover outside the window with the schema, before sending anything', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    const form = openEditForm('SH-D12')
    // 20:00 is two hours past the end of a 06:00–18:00 window: `createShiftTypeSchema`'s
    // `superRefine` calls it «a shift handed over to a crew that is not there yet», and
    // migration 0200's `shift_type_handover_inside_window` refuses the row outright.
    // CONVENTIONS §6 binds these forms to the Zod schema in `packages/contracts` — the
    // same schema the API validates with — and spec §5's R-1 row asks for the handover
    // field to validate against the window, precisely so the refusal arrives as a field
    // error the form can render rather than as a 422 after the round trip.
    setHandover(form, '20:00')
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    expect(
      callsTo('PUT', /^\/api\/shift-types\//),
      'a handover outside its own window was posted to the server',
    ).toHaveLength(0)
    expect(
      document.querySelector('.fixed.inset-0.z-50'),
      'the form closed as though something had been saved',
    ).toBeTruthy()

    // On the field it is about, because the fix is a time. DS-33's read-only treatment is
    // for computed values; a refusal belongs where the value that caused it is.
    expect(
      flat(fieldOf(fieldControl(/لحظة التسليم/, openDialog()))),
      'the refusal is somewhere on the page but not on the field it is about',
    ).toMatch(/خارج|النافذة|غير صالح/)
  })

  it("renders the server's 422 and keeps what the user typed", async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/shift-types/${MORNING}$`), {
      status: 422,
      body: HANDOVER_OUTSIDE_WINDOW,
    })
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    const form = openEditForm('SH-D12')
    setHandover(form, '10:00')
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // The form holds its own copy of the schema and the server holds the authority. When
    // they disagree — a contracts package the browser has not reloaded, a CHECK the schema
    // does not mirror — the server wins, and what the user needs is to be told, not to
    // watch the dialog close over an unsaved change. Losing the typed handover to a toast
    // means retyping it to find out whether it was the value or the connection.
    await waitFor(() =>
      expect(
        screen.getAllByText(HANDOVER_OUTSIDE_WINDOW.message_ar).length,
        'the 422 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    const reopened = openDialog()
    expect(
      (fieldControl(/لحظة التسليم/, reopened) as HTMLInputElement).value,
      'the refusal discarded the value the user typed',
    ).toMatch(/^10:00/)
  })
})

// ── retire, never delete (INV-10) ───────────────────────────────────────────

describe('a shift type is retired, never deleted', () => {
  it('retires through POST /shift-types/{id}/retire and sends no DELETE anywhere', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(GUARD_NAME))
    fireEvent.click(shiftRow(GUARD_NAME))

    fireEvent.click(retireControl(shiftRow(GUARD_NAME)))
    confirmIfAsked()

    const [retire] = await waitFor(() => {
      const posts = callsTo('POST', /\/retire$/)
      if (posts.length === 0) throw new Error('the retire control sent nothing')
      return posts
    })
    expect(retire?.path).toBe(`/api/shift-types/${GUARD}/retire`)
    expect(idempotencyKeyOf(retire!)).toBeTruthy()

    // INV-10: nothing in this system is deleted. `retired_at` is set and the row stays,
    // because every cycle whose `shift_sequence` names this shift type, every pattern
    // generated from that cycle and every `pattern_day` carrying `shift_type_id` must keep
    // resolving — a retired shift type is still the answer to "what was that six-hour
    // Sunday in March?". `ShiftTypeService.retire` carries no mandatory reason and §5.8
    // does not list shift types, so no reason prompt is asserted here on purpose.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'R-1 sent a DELETE — nothing in this system is deleted (INV-10)',
    ).toHaveLength(0)

    // Retired means no longer offered to a new cycle, which is what the default list is.
    // Asserted over the CATALOGUE ROWS and not over the whole document on purpose: the
    // approved layout's detail card («تفاصيل — …») names whatever is selected, and a card
    // still naming the shift the user has just withdrawn is a layout question, not a
    // claim that it is still on offer.
    await waitFor(() =>
      expect(
        shiftRowsFor(GUARD_NAME),
        'the retired shift type is still being offered as though it were live',
      ).toHaveLength(0),
    )
  })

  it('asks the server for the retired ones rather than hiding rows it already has', async () => {
    serveSeededState()
    mount()
    await waitFor(() => shiftRow(MORNING_NAME))

    // `include_retired` is a query parameter, not a client-side filter, and the difference
    // is what INV-9's row count means: «محسوب عن 5» has to describe the set the server
    // answered with. A screen that fetches everything and hides some of it states a count
    // over rows the user cannot see.
    pressSwitch(/إظهار المسحوبة/)

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/shift-types$/).map((call) => call.query.get('include_retired')),
        'the retired filter never reached the server',
      ).toContain('true'),
    )

    // The row is still there — that is the whole claim retirement makes over deletion —
    // and it is visibly not live.
    // «مسحوب» is the badge this file declares (see the header) — the same shape A-6 and
    // A-8 give «مؤرشف»/«مؤرشفة», with the verb the endpoint uses. A row that comes back
    // only because the switch was pressed and looks exactly like a live one is worse than
    // not showing it: it is a window a planner can quote at a cycle that may no longer
    // have it. «مسحوبة» matches too — the gender of the word is not the specification.
    const row = await waitFor(() => shiftRow(RETIRED_NAME))
    expect(flat(row), 'a retired shift type is shown with nothing to say it is retired').toMatch(
      /مسحوب/,
    )
    expect(flat(document.body)).toMatch(/(محسوب عن|الإجمالي عن) 5 /)
  })
})
