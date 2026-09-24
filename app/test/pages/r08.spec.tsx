import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  PatternRow,
  SiteRow,
  SpecialPeriodOverlapDetails,
  SpecialPeriodRow,
} from '@tajwal/contracts'
import R08SpecialPeriods from '../../src/pages/roster/R08SpecialMonths'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-8 «الأشهر الخاصة» against the real API (phase-2 spec §1.4, §2.5, §4 and §5).
 *
 * The screen is one idea, and the title is wrong about it: **these are not months**
 * (PD-9). «رمضان بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه» (third meeting
 * §3.2), so a special period is a dated WINDOW — `[valid_from, valid_to)`, half-open like
 * every other dated row in this schema (PD-64) — and one calendar month may carry two
 * hour regimes. `special_month_adjustment(month)` could not express that, which is why
 * PD-9 replaced it with `special_period_adjustment(valid_from, valid_to)` and why the
 * server sends `periods_touched` per row: the months a window reaches are a fact it
 * computes (`months_in_range`, migration 0201), not something the screen may guess from a
 * label.
 *
 * This file automates gate.md §3 check 9's first half — *"R-8: add a Ramadan window
 * crossing two months"* — and the parts of §5's R-8 row a human would otherwise have to
 * walk: `useSpecialPeriods()`, the from/to fields, scope and pattern (or all), ratio or
 * explicit hours, both faces, the month strip, and the 0.75 pre-fill. The SECOND half of
 * check 9 — *"R-7 for a 12-hour employee shows 9-hour days inside the window in both
 * months"* — is R-7's file, not this one, and deliberately so: 0.75 × 12 h = 9 h is a
 * multiplication of a decimal STRING by a pattern length nobody sends R-8, and a screen
 * that computed it here would be parsing the one value INV-5 says must not be parsed. R-8
 * states the window; the projection states the hours.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `SPECIAL_MONTHS`, `PATTERNS` and `SITES` from `src/data` and prices the gap between the
 * two faces at a module-level `HOUR_RATE = 3.4` JOD/h that exists nowhere else in this
 * system. Every assertion below fails against that, and that is the point.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R08SpecialMonths.tsx`.
 *
 * The five choices a01.spec.tsx states once, kept here:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw — msw is not installed, and the
 *   phase-1 page specs already share this pattern. Each reply is built INSIDE the mock so
 *   every call gets a fresh `Response`; a body stream can be consumed once.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the
 *   wiring lane creates it — and importing it would break `pnpm typecheck`, which is part
 *   of the gate. The PAGE is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken from the landed code.
 *   `SpecialPeriodRow`, `SpecialPeriodOverlapDetails`, `PatternRow` and `SiteRow` are
 *   imported from `@tajwal/contracts` rather than retyped. `GET /special-periods` and
 *   `GET /patterns` come back in the `{rows, total_row_count, totals}` envelope their
 *   controllers build — CONVENTIONS §4, INV-9, and PD-94, which cost a day when three
 *   phase-2 specs read a projection body flat. `POST` and `PUT /special-periods/{id}`
 *   answer with the BARE row (`SpecialPeriodController.create` / `.update`), not an
 *   envelope, and the fixture says so. The 409 is `calendar-support.ts`'s
 *   `withSpecialPeriodOverlapMapped` envelope verbatim, Arabic message and all.
 *
 *   No case asks for a REASON on any R-8 write. `createSpecialPeriodSchema.reason` is
 *   `nullable().default(null)` and `rostering.special_period.write` is NOT in
 *   `SENSITIVE_PERMISSIONS` (`api/test/authz/matrix.ts` — phase 2 put only
 *   `rostering.flip.confirm` there). Asserting a reason prompt would send the wiring lane
 *   to build a mandatory field the schema treats as optional.
 *
 *   The dates are LITERAL here, and that is the exception a01's fifth rule allows for.
 *   A-1's fixture hangs off the clock because `CommercialContractService.update()`
 *   compares `valid_from` to `today()`. Nothing in `special-period.service.ts` compares a
 *   window to today — a special period may be seeded years back — and Ramadan 2026 is the
 *   gate's own window (`gate.md` §2's `special-period-window.spec.ts`, README §9, spec
 *   §5's seed list). A window whose dates drifted with the wall calendar would stop being
 *   the thing the gate walks.
 *
 * New surface this file names (the prototype's form is a MONTH form, so these accessible
 * names are part of the specification the wiring lane must build):
 *
 *   «اسم النافذة» replaces the prototype's «الشهر» — a window is not a month, and a field
 *   that asks for one invites «آذار 2026» to be typed where `رمضان 2026` belongs.
 *   «من تاريخ» is `valid_from`. «آخر يوم» (or «حتى تاريخ» / «إلى تاريخ») is the INCLUSIVE
 *   last day — the day the user reads in the table and types in the form — and the body
 *   carries that day PLUS ONE as the exclusive `valid_to`. «كل الأنماط» is the pattern
 *   select's `roster_pattern_id: null` option. «غير مؤكد» is the س7 flag. «حسب عقد
 *   العميل» is the billing face of a row with no override, and «تجاوز» marks the face of
 *   a row that has one. The row's edit control needs an accessible name — «تعديل» —
 *   because the prototype's is an icon-only `IconButton` with none, which is unreachable
 *   to a screen reader and to this file alike.
 *
 *   One MESSAGE is named here too, not a name: PD-95's refusal renders in `Field`'s own
 *   `error` slot (DS-33, an approved primitive) and must say what is wrong in the words
 *   the rule is about — «ثانية» / «ثوان» / «عدد صحيح». `createSpecialPeriodSchema` states
 *   it in English («explicit_hours must be a whole number of seconds»); a field error
 *   that only said «قيمة غير صالحة» would leave the user to guess that 6.5 is fine and
 *   6.5001 is not.
 *
 * The two controls this file is built on, stated once:
 *
 *   ANTI-BLANK. Case 1 fails if the page renders nothing at all: it demands the four
 *   window names the server sent, by the text a user would look for.
 *
 *   POSITIVE CONTROLS, in pairs, because every claim here has a shape a hard-coded answer
 *   would satisfy. The month strip: Ramadan touches TWO months and the maintenance window
 *   touches ONE — a strip that always prints two, or always one, fails. The س7 flag: two
 *   rows carry `unconfirmed` and two do not — a screen that always warns passes the first
 *   half and fails the second, and a warning on the one number the customer did confirm
 *   is how people are trained to ignore warnings. The billing face: one row resolves
 *   through the contract and one overrides it. And PD-95's refusal: `explicit_hours =
 *   6.5001` is refused while `6.5` (exactly 23,400 s) and a FOUR-DECIMAL ratio are
 *   accepted — a form that simply refuses anything with more than two decimals would pass
 *   the refusal and fail both acceptances.
 *
 * Two things found while writing this file, reported rather than worked around:
 *
 *   `SCREENS`'s R-8 entry is gated on `rostering.special_month.manage`. No such
 *   permission exists: the landed API guards `rostering.special_period.read` and
 *   `.write`, and `api/test/authz/matrix.ts` grants those. PD-9 renamed the entity and
 *   the registry kept the old word. This file asserts the 403 the API really sends
 *   (`rostering.special_period.read`) and does not touch `screens.ts`.
 *
 *   `gate.md` §2, README §9 and spec §5 all describe the seeded window as «2026-02-18 →
 *   2026-03-19», while PD-64 and `special-period.ts` store it as `[2026-02-18,
 *   2026-03-20)`. Both are the same window said two ways — the docs quote the INCLUSIVE
 *   last day, the schema stores the EXCLUSIVE bound — and that is precisely the ambiguity
 *   this screen must not pass on to the user. The fixture stores `2026-03-20` and every
 *   assertion below reads `19/03/2026`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R8 = screenDef('R-8')

// ── dates ───────────────────────────────────────────────────────────────────

/**
 * dd/MM/yyyy — what `fmtDate` renders. Written out here rather than imported from
 * `src/lib/format` so the expectation is stated independently of the formatter it is
 * checking; a spec that formats its expectation with the code under test agrees with
 * itself no matter what either of them does.
 */
const displayed = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

/** Ramadan 2026 — the gate's window, crossing February into March. */
const RAMADAN_FROM = '2026-02-18'
/** EXCLUSIVE. The stored bound, and the number the docs never print. */
const RAMADAN_TO = '2026-03-20'
/** INCLUSIVE. `RAMADAN_TO` minus one day — what R-8 shows and what R-8 asks for. */
const RAMADAN_LAST_DAY = '2026-03-19'

/** A window that lives inside ONE month and closes on a month boundary. */
const MAINT_FROM = '2026-05-01'
const MAINT_TO = '2026-06-01'
const MAINT_LAST_DAY = '2026-05-31'

const SHUTDOWN_FROM = '2026-08-01'
const SHUTDOWN_TO = '2026-09-16'
const SHUTDOWN_LAST_DAY = '2026-09-15'

// ── the fixture ─────────────────────────────────────────────────────────────

const SITE_JPMC = '01JSITE00000000000000JPMC'
const SITE_CEM = '01JSITE000000000000000CEM'
const SITE_SHD = '01JSITE000000000000000SHD'

const PAT_A1 = '01JPATTERN0000000000A1P01'
const PAT_M10 = '01JPATTERN000000000M10P01'
const PAT_M8 = '01JPATTERN0000000000M8P01'

const W_RAMADAN = '01JSPECIAL0000000RAMADAN1'
const W_RAMADAN_CEM = '01JSPECIAL000000RAMADAN10'
const W_MAINT = '01JSPECIAL00000000MAINT01'
const W_SHUTDOWN = '01JSPECIAL000000SHUTDOWN1'

const RAMADAN_NAME = 'رمضان 2026 — الشيدية'
const RAMADAN_CEM_NAME = 'رمضان 2026 — سمنترا'
const MAINT_NAME = 'الصيانة السنوية 2026'
const SHUTDOWN_NAME = 'حشد الشت داون 2026'

const JPMC_NAME = 'الفوسفات — الشيدية'
const CEM_NAME = 'سمنترا'
const SHD_NAME = 'الشت داون (حشد موسمي)'

/**
 * In `SPECIAL_MONTHS` / `PATTERNS` and nowhere in the server's answer — the fallback
 * detector. The pattern CODE is the handle rather than the month label, because
 * «آذار 2026» and «أيار 2026» are both a prototype row's `month` AND a real month one of
 * the fixture's windows touches; a detector that cannot tell those apart proves nothing.
 */
const PROTOTYPE_ONLY = ['PT-JPMC-A1', 'PT-CEM-01', 'PT-SHD-01', 'الفوسفات A1 — صباحي', 'الشت داون — مستمر']

/** `SiteService.list`'s row, used only to resolve `scope_ref` into something readable. */
const JPMC_SITE: SiteRow = {
  id: SITE_JPMC,
  legal_entity_id: 'TAJWAL',
  client_id: 'CL-02',
  code: 'JPMC',
  name_ar: JPMC_NAME,
  name_en: 'JPMC Shadeeh',
  geo_label: 'الشيدية — معان',
  geo_lat: '30.148000',
  geo_lng: '36.099000',
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'emerald',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00.000Z',
}

const CEM_SITE: SiteRow = { ...JPMC_SITE, id: SITE_CEM, code: 'CEM', name_ar: CEM_NAME, name_en: 'Cementra', client_id: 'CL-01' }
const SHD_SITE: SiteRow = { ...JPMC_SITE, id: SITE_SHD, code: 'SHD', name_ar: SHD_NAME, name_en: 'Shutdown Surge', client_id: 'CL-01' }

const SITE_ROWS = [JPMC_SITE, CEM_SITE, SHD_SITE]

/**
 * `GET /patterns` rows. `period` is MANDATORY on that query — a bare list is `422
 * PatternScopeRequired` (`pattern-support.ts`, BR-14: `M` is 200 h at GAS and 168 h at
 * Cementra in the same May 2026) — so the pattern picker of a window that starts on
 * 18 February must ask for `2026-02`, and case 12 asserts it does.
 */
const A1_PATTERN: PatternRow = {
  id: PAT_A1,
  legal_entity_id: 'TAJWAL',
  scope_site_id: SITE_JPMC,
  scope_department_id: null,
  code: 'A1',
  name_ar: 'الفوسفات A1 — الطاقم الصباحي',
  name_en: null,
  period_kind: 'monthly_slice',
  period_start: '2026-02-01',
  period_end: '2026-02-28',
  generated_from_cycle_id: '01JCYCLE00000000000000A1C',
  generator_version: 1,
  crew_offset: 0,
  sliced_from_pattern_id: null,
  authored: false,
  person_id: null,
  dedup_of_pattern_id: null,
  // 14 twelve-hour days in the slice. Present because `PatternRow` carries it, asserted
  // nowhere: R-8 does not multiply a pattern's seconds by a ratio (see the header).
  period_seconds: 604_800,
  work_days: 14,
  rest_days: 14,
  boundary_split_days: 2,
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00.000Z',
}

const M10_PATTERN: PatternRow = {
  ...A1_PATTERN,
  id: PAT_M10,
  scope_site_id: SITE_CEM,
  code: 'M10',
  name_ar: 'سمنترا — عشر ساعات',
  period_seconds: 936_000,
  work_days: 26,
  rest_days: 2,
}

const M8_PATTERN: PatternRow = {
  ...A1_PATTERN,
  id: PAT_M8,
  scope_site_id: SITE_CEM,
  code: 'M8',
  name_ar: 'سمنترا — الشهري الثابت',
  period_seconds: 748_800,
  work_days: 26,
  rest_days: 2,
}

/** JPMC's MARCH slice — the Ramadan window's SECOND month. A picker that asks only for the
 *  window's first month never offers it. */
const B2_PATTERN: PatternRow = {
  ...A1_PATTERN,
  id: '01JPATTERN0000000000B2P01',
  code: 'B2',
  name_ar: 'الفوسفات B2 — طاقم آذار',
  period_start: '2026-03-01',
  period_end: '2026-03-31',
}

const PATTERN_ROWS = [A1_PATTERN, M10_PATTERN, M8_PATTERN, B2_PATTERN]

/**
 * The four windows, exactly as `PgSpecialPeriodService.list` returns them: snake_case,
 * `valid_to` EXCLUSIVE, `adjust_value` a decimal STRING (`NUMERIC(10,4)` does not survive
 * a float — INV-5), `periods_touched` computed by the server, `unconfirmed` per س7.
 *
 * They are chosen as two pairs, so that no assertion below can be satisfied by a constant:
 *
 *   crossing a month boundary  — Ramadan (Feb + Mar) and the shutdown (Aug + Sep)
 *   inside one month           — the maintenance window (May only)
 *   confirmed by the corpus    — Ramadan 12 → 9 (ratio 0.75) and maintenance 8 → 6
 *   unconfirmed (س7)           — the same ratio on a TEN-hour pattern, and 16 h explicit
 *   billing face from contract — Ramadan at Phosphate, no `billing_*` pair
 *   billing face overridden    — Cementra's window, billed at the original ten hours
 */
const RAMADAN: SpecialPeriodRow = {
  id: W_RAMADAN,
  legal_entity_id: 'TAJWAL',
  scope_kind: 'site',
  scope_ref: SITE_JPMC,
  valid_from: RAMADAN_FROM,
  valid_to: RAMADAN_TO,
  roster_pattern_id: PAT_A1,
  roster_pattern_code: 'A1',
  adjust_kind: 'ratio',
  adjust_value: '0.7500',
  // No override: the billing face resolves through `commercial_contract
  // .special_period_billing_face` (FR-ROS-5a(c), PD-62 — the phase-2 column, whose
  // vocabulary is `{accept_adjustment, bill_original}`; the phase-1
  // `special_month_billing_face` is a DIFFERENT column with a different vocabulary and is
  // not what resolves this face). It is a fact about the CLIENT and not about this row,
  // and R-8 may not invent a number for it.
  billing_adjust_kind: null,
  billing_adjust_value: null,
  name_ar: RAMADAN_NAME,
  reason: null,
  // 12 → 9 is one of the two mappings the corpus confirms (س7).
  unconfirmed: false,
  periods_touched: ['2026-02', '2026-03'],
  created_by: 'seed',
  created_at: '2026-01-11T08:00:00.000Z',
  // On the row because the COLUMN is on the row (`SpecialPeriodRow`, migration 0200).
  // Phase 2 ships no route that sets it — spec §4 lists `GET/POST/PUT` and nothing else —
  // which is the whole of case 17's DELETE tripwire, and a fixture that omitted the field
  // would be describing a row the server does not send.
  archived_at: null,
}

const RAMADAN_CEM: SpecialPeriodRow = {
  ...RAMADAN,
  id: W_RAMADAN_CEM,
  scope_kind: 'site',
  scope_ref: SITE_CEM,
  roster_pattern_id: PAT_M10,
  roster_pattern_code: 'M10',
  adjust_kind: 'ratio',
  adjust_value: '0.7500',
  // «لا دخل لي، أنا أحاسبكم على العشر ساعات» — the client's own sentence (third meeting).
  // The row overrides the contract's face for THIS ONE WINDOW.
  billing_adjust_kind: 'explicit_hours',
  billing_adjust_value: '10.0000',
  name_ar: RAMADAN_CEM_NAME,
  // 0.75 × 10 h = 7.5 h. Plausible, arithmetically identical to the confirmed pair, and
  // agreed by nobody — س7's residue, and the reason the flag exists.
  unconfirmed: true,
  created_at: '2026-01-11T08:05:00.000Z',
}

const MAINT: SpecialPeriodRow = {
  ...RAMADAN,
  id: W_MAINT,
  scope_kind: 'site',
  scope_ref: SITE_CEM,
  valid_from: MAINT_FROM,
  valid_to: MAINT_TO,
  roster_pattern_id: PAT_M8,
  roster_pattern_code: 'M8',
  adjust_kind: 'explicit_hours',
  adjust_value: '6.0000',
  billing_adjust_kind: null,
  billing_adjust_value: null,
  name_ar: MAINT_NAME,
  reason: 'الصيانة السنوية — ساعات مخفّضة على الوجهين',
  // 8 → 6 is the other confirmed mapping.
  unconfirmed: false,
  periods_touched: ['2026-05'],
  created_at: '2026-02-02T09:00:00.000Z',
}

const SHUTDOWN: SpecialPeriodRow = {
  ...RAMADAN,
  id: W_SHUTDOWN,
  scope_kind: 'site',
  scope_ref: SITE_SHD,
  valid_from: SHUTDOWN_FROM,
  valid_to: SHUTDOWN_TO,
  // `null` = every pattern in scope (`special-period.ts`). PD-83: this is the window the
  // trigger — not the EXCLUDE — keeps from colliding with a per-pattern one.
  roster_pattern_id: null,
  roster_pattern_code: null,
  adjust_kind: 'explicit_hours',
  // A window may INCREASE hours as well as reduce them (spec §2.5).
  adjust_value: '16.0000',
  billing_adjust_kind: null,
  billing_adjust_value: null,
  name_ar: SHUTDOWN_NAME,
  reason: null,
  unconfirmed: true,
  periods_touched: ['2026-08', '2026-09'],
  created_at: '2026-06-30T05:00:00.000Z',
}

const SEEDED_WINDOWS = [RAMADAN, RAMADAN_CEM, MAINT, SHUTDOWN]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[], totalRows: readonly T[] = rows) => ({
  rows,
  total_row_count: totalRows.length,
  totals: {},
})

function specialTotals(rows: readonly SpecialPeriodRow[]) {
  return {
    unconfirmed_count: rows.filter((row) => row.unconfirmed).length,
    override_count: rows.filter((row) => row.billing_adjust_kind !== null).length,
  }
}

/** `withSpecialPeriodOverlapMapped`'s refusal — envelope and Arabic message verbatim. */
const specialPeriodOverlap = (conflict: SpecialPeriodRow, attempted: SpecialPeriodRow) => {
  const details: SpecialPeriodOverlapDetails = {
    scope_kind: attempted.scope_kind,
    scope_ref: attempted.scope_ref,
    roster_pattern_id: attempted.roster_pattern_id,
    conflicting_window: {
      id: conflict.id,
      name_ar: conflict.name_ar,
      valid_from: conflict.valid_from,
      valid_to: conflict.valid_to,
    },
  }
  return {
    code: 'SpecialPeriodOverlap',
    message_ar: 'نافذة الفترة الخاصة تتداخل مع نافذة أخرى لنفس النطاق والنمط',
    message_en:
      'special period window overlaps another window for the same scope and pattern ' +
      '(spec §2.4: at most one window may be in force on a day, PD-83)',
    details,
    trace_id: '01JTRACE00000000000000409',
  }
}

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.special_period.read',
  details: { required: ['rostering.special_period.read'] },
  trace_id: '01JTRACE00000000000000403',
}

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
/** Mutable per test: `POST` appends, so a refetch sees the register as the server now
 *  holds it rather than as the test set it up. */
let windows: SpecialPeriodRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  windows = [...SEEDED_WINDOWS]

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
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
            message_en: `r08.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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

/** The seeded starting state: four windows, three sites, three patterns. */
function serveSeededState() {
  serve('GET', /^\/api\/special-periods$/, (req) => {
    // The server owns the filter, and it owns only two: `id` and `scope_ref`
    // (`PgSpecialPeriodService.list` — `WHERE ($1::text IS NULL OR spa.id = $1) AND
    // ($2::text IS NULL OR spa.scope_ref = $2)`). Anything else on the query string is
    // ignored by the API, which is worth knowing before a toolbar promises it — and both
    // are honoured here, so a screen that asks for one row by id does not silently get
    // the whole register back and look right.
    const rowId = req.query.get('id')
    const scopeRef = req.query.get('scope_ref')
    const filteredRows = windows.filter(
      (row) => (!rowId || row.id === rowId) && (!scopeRef || row.scope_ref === scopeRef),
    )
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    const rows = filteredRows.slice((page - 1) * limit, page * limit)
    return { body: { ...listOf(rows, filteredRows), totals: specialTotals(filteredRows) } }
  })

  serve('GET', /^\/api\/special-periods\/([^/]+)$/, (_req, match) => {
    const row = windows.find((window) => window.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('special period', match[1] ?? '') }
  })

  // `SpecialPeriodController.create` returns the BARE row, not an envelope.
  serve('POST', /^\/api\/special-periods$/, (req) => {
    const created: SpecialPeriodRow = {
      ...RAMADAN,
      ...(req.body as Partial<SpecialPeriodRow>),
      id: '01JSPECIAL00000000000NEW1',
      roster_pattern_code:
        PATTERN_ROWS.find((pattern) => pattern.id === req.body?.['roster_pattern_id'])?.code ?? null,
      periods_touched: monthsTouched(
        String(req.body?.['valid_from'] ?? ''),
        String(req.body?.['valid_to'] ?? ''),
      ),
      created_at: new Date().toISOString(),
    }
    windows = [...windows, created]
    return { body: created }
  })

  serve('PUT', /^\/api\/special-periods\/([^/]+)$/, (req, match) => {
    const existing = windows.find((window) => window.id === match[1])
    if (!existing) return { status: 404, body: notFound('special period', match[1] ?? '') }
    const updated: SpecialPeriodRow = { ...existing, ...(req.body as Partial<SpecialPeriodRow>) }
    windows = windows.map((window) => (window.id === updated.id ? updated : window))
    return { body: updated }
  })

  serve('GET', /^\/api\/patterns$/, (req) => {
    const site = req.query.get('site')
    // The server lists a pattern in every month its [period_start, period_end] overlaps.
    const period = req.query.get('period')
    const inPeriod = (pattern: PatternRow) =>
      !period || (pattern.period_start.slice(0, 7) <= period && pattern.period_end.slice(0, 7) >= period)
    return {
      body: listOf(PATTERN_ROWS.filter((pattern) => (!site || pattern.scope_site_id === site) && inPeriod(pattern))),
    }
  })

  // A-2's endpoint, borrowed so `scope_ref` can be shown as something a person recognises.
  serve('GET', /^\/api\/sites$/, { body: listOf(SITE_ROWS) })
}

/**
 * `months_in_range(valid_from, valid_to - 1)` in TypeScript — the server's own
 * `periods_touched`, so the row a `POST` returns carries the months the API would have
 * computed rather than the months the screen hoped for.
 */
function monthsTouched(from: string, toExclusive: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(toExclusive)) return []
  const last = new Date(`${toExclusive}T00:00:00Z`)
  last.setUTCDate(last.getUTCDate() - 1)
  const months: string[] = []
  const cursor = new Date(`${from.slice(0, 7)}-01T00:00:00Z`)
  const stop = `${last.toISOString().slice(0, 7)}`
  for (let guard = 0; guard < 36; guard += 1) {
    const period = cursor.toISOString().slice(0, 7)
    months.push(period)
    if (period >= stop) break
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return months
}

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R8.path]}>
        <R08SpecialPeriods screen={R8} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

/** The register row carrying `name`, located the way a user points at one. */
function windowRow(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(name))
  if (!row) {
    throw new Error(
      `the register has no row for «${name}» — R-8 is not reading GET /api/special-periods`,
    )
  }
  return row
}

const rowText = (name: string) => (windowRow(name).textContent ?? '').replace(/\s+/g, ' ')

/** Every dd/MM/yyyy in an element, in document order. */
const datesIn = (el: HTMLElement) => (el.textContent ?? '').match(/\d{2}\/\d{2}\/\d{4}/g) ?? []

/** The text of everything rendered through `.num` — DS-11 / DS-51's own handle. */
const numTextIn = (el: HTMLElement) =>
  Array.from(el.querySelectorAll<HTMLElement>('.num'))
    .map((node) => (node.textContent ?? '').replace(/\s+/g, ' '))
    .join(' ')

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-8 offers no ${name} control — ${why}`)
  return button
}

/**
 * The open Modal surface. `Modal` sets no `role="dialog"` (`src/ui/Modal.tsx`), so the
 * overlay is what identifies it; scoping form queries to it matters because the register
 * behind it labels the same columns the form labels its fields.
 */
function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('no form is open — the action did not open one')
  return dialog
}

const dialogIsOpen = () => document.querySelector('.fixed.inset-0.z-50') !== null

/** The input/select of the `<Field>` whose label matches. */
function fieldControl(label: RegExp, root: HTMLElement = document.body): HTMLElement {
  const found = labelsIn(root).find((candidate) => label.test(candidate.textContent ?? ''))
  if (!found) throw new Error(`no field labelled ${label} in this form`)
  return controlOf(found, label)
}

function controlOf(label: HTMLElement, which: RegExp): HTMLElement {
  const inner = label.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  const control = label.parentElement?.querySelector<HTMLElement>('input, select, textarea')
  if (!control) throw new Error(`the field labelled ${which} has no control in it`)
  return control
}

const labelsIn = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('label'))

/**
 * The payroll `adjust_value` control. Located by exclusion as well as by match: «القيمة»
 * appears in the billing-override field too, and a spec that silently typed the payroll
 * ratio into the billing face would assert nothing it thinks it is asserting.
 */
function valueControl(root: HTMLElement): HTMLElement {
  const found = labelsIn(root).find((candidate) => {
    const text = candidate.textContent ?? ''
    return /القيمة|النسبة/.test(text) && !/فوترة|الرواتب|العميل/.test(text)
  })
  if (!found) throw new Error('the form has no «القيمة» / «النسبة» field on it')
  return controlOf(found, /القيمة|النسبة/)
}

/** The `<Field>` wrapper a control sits in — where `Field error` renders (DS-33). */
function fieldOf(control: HTMLElement): HTMLElement {
  let node: HTMLElement | null = control.parentElement
  while (node && !node.querySelector('label')) node = node.parentElement
  if (!node) throw new Error('the control is not inside a <Field>')
  return node
}

/**
 * Choose `explicit_hours` or `ratio`. Tolerant of the two shapes the approved layout
 * could carry it in — the prototype's `Segmented` (buttons) or a `Select` — because
 * `adjust_kind` is the value that matters, not the widget.
 */
function pickAdjustKind(root: HTMLElement, label: RegExp) {
  const button = Array.from(root.querySelectorAll<HTMLElement>('button')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (button) {
    fireEvent.click(button)
    return
  }
  for (const select of Array.from(root.querySelectorAll<HTMLSelectElement>('select'))) {
    const option = Array.from(select.options).find((candidate) => label.test(candidate.textContent ?? ''))
    if (option) {
      fireEvent.change(select, { target: { value: option.value } })
      return
    }
  }
  throw new Error(`the form offers no way to choose ${label}`)
}

/** Pick the option whose text matches, by its VALUE — which is what the payload carries. */
function pickOption(control: HTMLElement, label: RegExp) {
  const select = control as HTMLSelectElement
  const option = Array.from(select.options).find((candidate) => label.test(candidate.textContent ?? ''))
  if (!option) throw new Error(`no option matching ${label} in this select`)
  fireEvent.change(select, { target: { value: option.value } })
  return option
}

const setField = (control: HTMLElement, value: string) =>
  fireEvent.change(control, { target: { value } })

function openCreateForm(): HTMLElement {
  fireEvent.click(actionButton(/إضافة/, '§4 gives R-8 POST /special-periods'))
  return openDialog()
}

/** The window's identity: name, the half-open range as the user states it, and the site. */
function fillWindow(
  form: HTMLElement,
  window: { name: string; from: string; lastDay: string; site?: RegExp },
) {
  setField(fieldControl(/اسم|التسمية/, form), window.name)
  setField(fieldControl(/من تاريخ|بداية النافذة/, form), window.from)
  setField(fieldControl(/آخر يوم|حتى تاريخ|إلى تاريخ/, form), window.lastDay)
  if (window.site) pickOption(fieldControl(/النطاق|الموقع/, form), window.site)
}

const saveForm = (form: HTMLElement) =>
  fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

/**
 * The row's own edit control. The prototype's is an icon-only `IconButton` with no
 * `aria-label`, which has no accessible name at all — invisible to a screen reader and to
 * this file alike — so «تعديل» is named in the header as part of the specification.
 */
function editControlIn(row: HTMLElement): HTMLElement {
  const [button] = within(row).queryAllByRole('button', { name: /تعديل|تحرير/ })
  if (!button) {
    throw new Error(
      'the row offers no «تعديل» control — the icon button needs an accessible name (aria-label)',
    )
  }
  return button
}

async function postedWindows() {
  return await waitFor(() => {
    const posts = callsTo('POST', /^\/api\/special-periods$/)
    if (posts.length === 0) throw new Error('the window form sent nothing to the server')
    return posts
  })
}

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

const occurrencesOf = (text: string, needle: string) => text.split(needle).length - 1

// ── the register (GET /special-periods) ─────────────────────────────────────

describe('the register comes from GET /api/special-periods', () => {
  it('renders the windows the server sent, and none of the prototype’s three', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/special-periods$/).length,
        'R-8 never asked for GET /api/special-periods — it is still reading SPECIAL_MONTHS',
      ).toBeGreaterThan(0),
    )
    const firstListCall = callsTo('GET', /^\/api\/special-periods$/)[0]
    expect(firstListCall?.query.get('page')).toBe('1')
    expect(firstListCall?.query.get('limit')).toBe('50')

    // The anti-blank control: four rows, by the text a user would look for. It also
    // proves the envelope was unwrapped — a screen that reads the body flat gets
    // `undefined` where `rows` should be and renders an empty register (PD-94).
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())
    for (const name of [RAMADAN_CEM_NAME, MAINT_NAME, SHUTDOWN_NAME]) {
      expect(windowRow(name)).toBeTruthy()
    }

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback
    // rather than commenting it out, and this is why: a register that quietly falls back
    // on the seed shows adjustments nobody agreed to beside adjustments somebody did,
    // with nothing on the row to tell them apart.
    for (const invented of PROTOTYPE_ONLY) {
      expect(
        screen.queryAllByText(invented),
        `«${invented}» is on screen and the server never sent it — R-8 is reading src/data`,
      ).toHaveLength(0)
    }
  })

  it('states the row count the server counted over the windows it sent (INV-9)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // Four windows, and the server says four. `DataTable`'s footer states the number it
    // is given; the number must be the one that arrived WITH the rows, because the moment
    // the browser counts for itself the count stops being about the set the server
    // filtered and starts being about the page it happened to render. That gap is how a
    // subtotal over a filtered range hid 42,368 JOD (PRD-INV-9).
    expect(
      bodyText(),
      'the register does not state how many windows the server counted — the prototype says three',
    ).toMatch(/(محسوب عن|الإجمالي عن) 4 /)
  })

  it('shows an empty register when the server has none, not the three it used to have', async () => {
    serveSeededState()
    serve('GET', /^\/api\/special-periods$/, { body: listOf([]) })
    mount()

    // A legal entity with no special periods is the normal state of eleven months of the
    // year. The failure this guards is not cosmetic: a demo window rendered over an empty
    // table is a reduction somebody will believe is in force, and المطلوب will disagree.
    await waitFor(() =>
      expect(
        screen.queryAllByText('PT-JPMC-A1'),
        'the server returned no windows and the screen showed the fixture anyway',
      ).toHaveLength(0),
    )
    expect(bodyText()).toMatch(/لا توجد|لا يوجد/)
  })

  it('shows the API’s Arabic message when the read is refused, and no fixture behind it', async () => {
    serveSeededState()
    serve('GET', /^\/api\/special-periods$/, { status: 403, body: PERMISSION_DENIED })
    mount()

    // `rostering.special_period.read` is denied to `external_client_rep` and `data_entry`
    // (`api/test/authz/matrix.ts`). The permission column on `ScreenDef` keeps R-8 out of
    // their sidebar, but the sidebar is not the security boundary — the API is — and a
    // screen reached by a bookmark must say what the server said rather than falling back
    // to a register of invented reductions.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    expect(screen.queryAllByText('PT-JPMC-A1')).toHaveLength(0)
  })
})

// ── PD-9: a window is not a month ───────────────────────────────────────────

describe('a special period is a dated window, not a month (PD-9)', () => {
  it('names every month the window touches, and no month it does not', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // «رمضان بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه». `periods_touched` is
    // the server's own answer (`months_in_range`, migration 0201) and it is the whole
    // point of PD-9: February AND March, because both months carry two hour regimes and
    // المطلوب is derived day by day from whichever window is in force that day.
    const ramadan = rowText(RAMADAN_NAME)
    expect(ramadan, 'the Ramadan window does not say it reaches February').toMatch(/شباط|2026-02/)
    expect(ramadan, 'the Ramadan window does not say it reaches March').toMatch(/آذار|2026-03/)

    // The positive control. A strip that always prints two months would satisfy the two
    // assertions above and still be wrong: the maintenance window opens on 1 May and
    // closes on the exclusive 1 June, so it touches MAY ONLY. A screen deriving the strip
    // from `valid_from`…`valid_to` rather than from the row's own answer says June too,
    // and every reader of that row believes June's hours were reduced.
    const maint = rowText(MAINT_NAME)
    expect(maint, 'the maintenance window does not say it reaches May').toMatch(/أيار|2026-05/)
    expect(
      maint,
      'the maintenance window claims June — the half-open bound was read as a month it touches',
    ).not.toMatch(/حزيران|2026-06/)
  })

  it('renders the inclusive last day by subtracting one from the half-open bound (PD-64)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // The window is stored `[2026-02-18, 2026-03-20)` and the last day inside it is the
    // 19th. Every other dated table in this schema is half-open for the same reason
    // (PD-23, CONVENTIONS §3), and R-8 subtracts one exactly as R-5 does for assignment
    // segments. This is not presentation: `gate.md`, README §9 and spec §5 all write the
    // window down as «2026-02-18 → 2026-03-19» while the schema stores the 20th, so a
    // screen that shows the stored bound teaches its reader to type a window one day long
    // — and the EXCLUDE will accept it.
    const ramadan = windowRow(RAMADAN_NAME)
    expect(datesIn(ramadan), 'the Ramadan window does not read as 18 February → 19 March').toEqual([
      displayed(RAMADAN_FROM),
      displayed(RAMADAN_LAST_DAY),
    ])
    expect(
      rowText(RAMADAN_NAME),
      'the exclusive bound 20/03/2026 is on screen — the user is being shown a day the window does not cover',
    ).not.toContain(displayed(RAMADAN_TO))

    // The control that a naïve «print the month, drop the day» cannot pass: this window's
    // exclusive bound is the FIRST OF THE NEXT MONTH, so subtracting one crosses a month
    // boundary backwards.
    expect(datesIn(windowRow(MAINT_NAME))).toEqual([displayed(MAINT_FROM), displayed(MAINT_LAST_DAY)])
    expect(rowText(MAINT_NAME)).not.toContain(displayed(MAINT_TO))
    expect(datesIn(windowRow(SHUTDOWN_NAME))).toEqual([
      displayed(SHUTDOWN_FROM),
      displayed(SHUTDOWN_LAST_DAY),
    ])

    // DS-11 / DS-51: every date, amount, hour and code is monospace and LTR-isolated
    // inside the RTL page. A date that inherits RTL renders its segments in the wrong
    // order at the Arabic/digit boundary — 19/03/2026 read as 2026/03/19.
    expect(
      numTextIn(ramadan),
      'the window dates are not rendering through .num — they will read right-to-left',
    ).toContain(displayed(RAMADAN_LAST_DAY))
  })
})

// ── FR-ROS-5a: two independent faces ────────────────────────────────────────

describe('the payroll face and the billing face are independent', () => {
  it('shows the payroll face as the decimal string the server sent, never multiplied out', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // `adjust_value` is `NUMERIC(10,4)` and crosses the wire as a STRING for the reason
    // INV-5 gives: a decimal does not survive a float, and the network boundary is not
    // where that stops being true. `<Num value={string}>` renders it at the scale it
    // arrived at and never parses it (`fmtMoneyString`).
    //
    // The prototype does the opposite — `<Num value={r.value * 100} dp={1} suffix="%" />`
    // — and 0.75 × 100 is a `Number()` on a value the schema deliberately keeps out of
    // one. It is also a lie about the ratio's precision: 0.7500 and 0.75 are the same
    // number, and 75.0% is a third rendering of it that no longer matches the stored row.
    expect(
      rowText(RAMADAN_NAME),
      'the ratio is not the string the server sent — it has been parsed and re-rendered',
    ).toContain('0.7500')

    // The other kind, on the same claim: `explicit_hours` arrives as hours with four
    // decimal places, not as seconds and not as a JS number.
    expect(rowText(MAINT_NAME)).toContain('6.0000')
    expect(rowText(SHUTDOWN_NAME)).toContain('16.0000')
  })

  it('resolves the billing face through the client contract unless the row overrides it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // FR-ROS-5a(c), PD-62. The payroll face is the row's own `(adjust_kind,
    // adjust_value)`. The billing face is NOT on the row unless `billing_*` is set: it
    // resolves through `commercial_contract.special_period_billing_face`, which a client
    // may set to `bill_original` — «لا دخل لي، أنا أحاسبكم على العشر ساعات». Ramadan at Phosphate
    // carries no override, so R-8 has no billing number to show and must say where the
    // answer comes from instead of inventing one.
    const ramadan = rowText(RAMADAN_NAME)
    expect(
      ramadan,
      'the billing face of a window with no override does not say it resolves through the client contract',
    ).toMatch(/عقد العميل|من العقد|حسب العقد/)
    // And it must not echo the payroll value into the billing column. Two faces that
    // always agree on screen are indistinguishable from one face, which is the defect
    // FR-ROS-5a exists to prevent: the gap between them is a profitability line in phase 7.
    expect(
      occurrencesOf(ramadan, '0.7500'),
      'the payroll ratio is rendered twice — the billing face is echoing a value the row does not carry',
    ).toBe(1)

    // The pair. Cementra's window DOES override, for this one window only, and the
    // override is the client's own sentence: bill the original ten hours.
    const cementra = rowText(RAMADAN_CEM_NAME)
    expect(
      cementra,
      'the row-level billing override is not on screen — the client is being billed the reduced hours',
    ).toContain('10.0000')
    expect(
      cementra,
      'nothing marks the billing face as an override of the contract’s own setting',
    ).toMatch(/تجاوز|خاص بهذه النافذة|خاصّ بالنافذة/)
  })

  it('renders the kind and the scope in Arabic, and never a raw enum or a raw id', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // `adjust_kind` and `scope_kind` are closed sets stored in English because they are
    // database CHECKs. Those are words no Arabic-speaking planner should be shown, and
    // `explicit_hours` beside a ratio is worse than untranslated — it reads as a state.
    expect(rowText(RAMADAN_NAME)).toMatch(/نسبة/)
    expect(rowText(MAINT_NAME)).toMatch(/ساعات|قيمة/)
    for (const raw of ['explicit_hours', 'ratio', 'legal_entity', 'scope_kind']) {
      expect(
        screen.queryAllByText(new RegExp(`\\b${raw}\\b`)),
        `«${raw}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }

    // `scope_ref` is a ULID. A register that prints it has told the reader nothing about
    // WHOSE hours were reduced, and the same is true of `roster_pattern_id` — the row
    // carries `roster_pattern_code` precisely so the screen never has to.
    const text = bodyText()
    for (const id of [SITE_JPMC, SITE_CEM, PAT_A1, PAT_M10, W_RAMADAN]) {
      expect(text, `the raw id ${id} is on screen`).not.toContain(id)
    }
    expect(rowText(RAMADAN_NAME), 'the scope does not name the site it applies to').toContain(JPMC_NAME)
    expect(rowText(RAMADAN_NAME), 'the pattern code the server sent is not on the row').toContain('A1')

    // `roster_pattern_id: null` means every pattern in scope, and it is a materially
    // different window from one attached to a single pattern — PD-83 needed a trigger to
    // stop the two colliding. A blank cell says the same thing as "we do not know".
    expect(
      rowText(SHUTDOWN_NAME),
      'an all-patterns window does not say so — a blank pattern cell reads as missing data',
    ).toMatch(/كل الأنماط|جميع الأنماط/)
  })
})

// ── س7: the flag on the numbers nobody confirmed ────────────────────────────

describe('س7 — a window on an unconfirmed pattern length carries the flag', () => {
  it('flags the unconfirmed windows and leaves the two confirmed ones unflagged', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // The corpus confirms exactly two mappings: 12 → 9 and 8 → 6, both ratio 0.75. Every
    // other pattern length carries `unconfirmed` (spec §3's prerequisites, س7) because
    // «a plausible number nobody agreed to is how a suggestion becomes a policy» — 0.75
    // on a ten-hour pattern is 7.5 h, arithmetically identical and agreed by no one.
    expect(
      rowText(RAMADAN_CEM_NAME),
      'the ten-hour window is not flagged — an unagreed reduction is indistinguishable from an agreed one',
    ).toMatch(/غير\s*مؤك/)
    expect(rowText(SHUTDOWN_NAME), 'the sixteen-hour window is not flagged').toMatch(/غير\s*مؤك/)

    // The other half, and the reason it matters as much: a warning printed on the one
    // number the customer DID confirm is how people are trained to ignore warnings. Two
    // flagged and two unflagged means neither a constant nor an inverted constant passes.
    expect(
      rowText(RAMADAN_NAME),
      'the 12 → 9 window is flagged unconfirmed — the corpus confirms it',
    ).not.toMatch(/غير\s*مؤك/)
    expect(
      rowText(MAINT_NAME),
      'the 8 → 6 window is flagged unconfirmed — the corpus confirms it',
    ).not.toMatch(/غير\s*مؤك/)
  })
})

// ── adding a window (gate.md §3 check 9, the R-8 half) ──────────────────────

describe('a window is added as a half-open range', () => {
  it('posts the last day PLUS ONE as valid_to, with the 0.75 pre-fill, and re-reads the list', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())
    const readsBefore = callsTo('GET', /^\/api\/special-periods$/).length

    const form = openCreateForm()

    // spec §2.5 and §5's R-8 row: the ×0.75 that reproduces both observed reductions is a
    // SUGGESTED DEFAULT, not a rule — «offered and freely overwritten», and the row
    // records what was chosen. It is pre-filled as a RATIO because that is what it is;
    // a percent field would have to divide the string by a hundred to post it, and that
    // division is a `Number()` on the one value INV-5 keeps out of one.
    expect(
      (valueControl(form) as HTMLInputElement).value,
      'the form does not pre-fill the suggested Ramadan ratio (spec §2.5)',
    ).toMatch(/^0?\.75/)

    fillWindow(form, {
      name: 'رمضان 2026 — الشيدية (إضافة)',
      from: RAMADAN_FROM,
      lastDay: RAMADAN_LAST_DAY,
      site: /الفوسفات/,
    })
    saveForm(form)

    const [post] = await postedWindows()
    expect(post?.path).toBe('/api/special-periods')
    expect(post?.body?.['valid_from']).toBe(RAMADAN_FROM)

    // THE assertion of this file. The user typed 19 March — the last day of the window,
    // the day the gate file and the README both name — and the row must be stored
    // `[2026-02-18, 2026-03-20)`. A form that posts the typed day verbatim silently
    // shortens Ramadan by a day, on the one date whose hours the whole window exists to
    // change, and nothing downstream can tell: `valid_to = 2026-03-19` is a perfectly
    // valid window that simply ends a day early.
    expect(
      post?.body?.['valid_to'],
      'the form posted the inclusive last day as the exclusive bound — the window is one day short',
    ).toBe(RAMADAN_TO)

    // Scope is `(kind, ref)`: the enum and an id. A body carrying the site's Arabic name,
    // or its `code`, points at nothing the EXCLUDE can key on.
    expect(post?.body?.['scope_kind']).toBe('site')
    expect(post?.body?.['scope_ref'], 'scope_ref is not the id the server sent').toBe(SITE_JPMC)

    expect(post?.body?.['adjust_kind']).toBe('ratio')
    expect(
      typeof post?.body?.['adjust_value'],
      'adjust_value was posted as a JS number — the decimal is already damaged (INV-5)',
    ).toBe('string')
    expect(String(post?.body?.['adjust_value'])).toMatch(/^0\.75(0{1,2})?$/)

    // Two deliberate submissions are two intentions; one submission clicked twice on a
    // slow connection is not two overlapping windows to reconcile afterwards — and this
    // one would collide with itself on the second try.
    expect(idempotencyKeyOf(post!), 'the window went out without an Idempotency-Key').toBeTruthy()

    // The register is the source of truth, so the mutation invalidates it rather than
    // pushing the response into local state: `periods_touched` is computed by the server
    // and a screen that splices its own optimistic row in has to invent that array.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/special-periods$/).length,
        'the register was not re-read after the window was created',
      ).toBeGreaterThan(readsBefore),
    )
    await waitFor(() => expect(windowRow('رمضان 2026 — الشيدية (إضافة)')).toBeTruthy())
  })

  it('offers the patterns the server sent for the window’s own month, and posts the id', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    const form = openCreateForm()
    fillWindow(form, {
      name: 'رمضان 2026 — نمط A1',
      from: RAMADAN_FROM,
      lastDay: RAMADAN_LAST_DAY,
      site: /الفوسفات/,
    })

    // `GET /patterns` REQUIRES `period`: a query without one is `422
    // PatternScopeRequired`, not a generic validation failure, because BR-14 makes
    // identity `(code, site/department, period)` and a periodless query «does not return
    // the wrong pattern — it returns A pattern, and nothing downstream can tell which»
    // (`pattern-support.ts`).
    //
    // WHICH period a window's picker asks for is a question nothing states: the API takes
    // one month, `parseListPatternsQuery` demands it, and a window may span several. So
    // this asserts the rule that IS written down — every call carries a period, or the
    // API refuses it — and then only that the month asked for is one the window actually
    // touches. The first month, the last, or one call per month are all defensible; a
    // periodless call and a month outside the window are not.
    await waitFor(() => {
      const periods = callsTo('GET', /^\/api\/patterns$/).map((call) => call.query.get('period'))
      expect(periods.length, 'the pattern picker never asked the server for patterns').toBeGreaterThan(0)
      expect(
        periods.filter((period) => period === null || period === ''),
        'a /patterns call went out without a period — the API answers 422 PatternScopeRequired (BR-14)',
      ).toHaveLength(0)
      expect(
        periods.filter((period) => monthsTouched(RAMADAN_FROM, RAMADAN_TO).includes(period!)),
        'the pattern picker asked for a month the window does not touch',
      ).not.toHaveLength(0)
    })

    const patternField = fieldControl(/النمط/, form)
    // «null = every pattern in scope» is a first-class choice, not the absence of one
    // (`special-period.ts`), and it is the shape of the shutdown window in the seed.
    expect(
      Array.from((patternField as HTMLSelectElement).options).some((option) =>
        /كل الأنماط|جميع الأنماط/.test(option.textContent ?? ''),
      ),
      'the pattern select offers no «كل الأنماط» option — an all-patterns window cannot be created',
    ).toBe(true)
    expect(
      (form.textContent ?? ''),
      'the picker is still listing the prototype’s PATTERNS array',
    ).not.toContain('PT-JPMC-A1')

    pickOption(patternField, /A1/)
    saveForm(form)

    const [post] = await postedWindows()
    // `roster_pattern_id`, not `roster_pattern_code`. The prototype keys its whole form on
    // the code — and BR-14 is the rule that a code is not a key: `A1` at Phosphate in
    // February and `A1` somewhere else are two patterns, and a window attached to the
    // wrong one reduces the wrong crew's hours.
    expect(
      post?.body?.['roster_pattern_id'],
      'the window was attached to a pattern CODE — a code is not a key (BR-14)',
    ).toBe(PAT_A1)
  })

  it('the pattern picker depends on the site: none before a site, only that site’s after, cleared on a change', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    const form = openCreateForm()
    fillWindow(form, { name: 'رمضان 2026 — حسب الموقع', from: RAMADAN_FROM, lastDay: RAMADAN_LAST_DAY })
    const patternField = () => fieldControl(/النمط/, form) as HTMLSelectElement
    const offered = () => Array.from(patternField().options).map((option) => option.textContent ?? '')

    // No site yet: the picker is disabled and lists nothing but «كل الأنماط».
    expect(patternField().disabled, 'the pattern picker is usable before a site is chosen').toBe(true)
    expect(offered().filter((label) => /A1|M10|M8/.test(label))).toHaveLength(0)

    pickOption(fieldControl(/الموقع/, form), /الفوسفات/)
    await waitFor(() => expect(offered().some((label) => /A1/.test(label))).toBe(true))
    // The window spans February AND March: March's slice is offered too.
    await waitFor(() =>
      expect(offered().some((label) => /B2/.test(label)), 'the window’s second month was never asked for').toBe(true),
    )
    expect(offered().some((label) => /M10|M8/.test(label)), 'another site’s patterns are offered').toBe(false)
    pickOption(patternField(), /A1/)
    expect(patternField().value).toBe(PAT_A1)

    // Switching site drops the chosen pattern — A1 is not a سمنترا pattern.
    pickOption(fieldControl(/الموقع/, form), /سمنترا/)
    expect(patternField().value, 'the previous site’s pattern survived the site change').toBe('')
    await waitFor(() => expect(offered().some((label) => /M10/.test(label))).toBe(true))
    expect(offered().some((label) => /A1/.test(label)), 'the previous site’s patterns are still offered').toBe(false)
  })

  it('refuses an explicit_hours value that is not a whole number of seconds (PD-95)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    const form = openCreateForm()
    fillWindow(form, {
      name: 'صيانة — قيمة كسرية',
      from: MAINT_FROM,
      lastDay: MAINT_LAST_DAY,
      site: /سمنترا/,
    })
    pickAdjustKind(form, /ساعات|قيمة/)
    setField(valueControl(form), '6.5001')
    saveForm(form)

    // PD-95. `adjust_value` allows four decimal places because the column is
    // `NUMERIC(10,4)`, and four decimal places of an HOUR is 0.36 s — finer than the unit
    // this schema stores durations in. One stored window was 23,400 s to the projection's
    // SQL and a thrown `RangeError` to every TypeScript caller of the same row, and
    // `POST /special-periods` accepted the input that separated them. The refusal now
    // lives in `createSpecialPeriodSchema` and is enforced BY `Hours.fromDecimalHours`
    // itself, so the check cannot drift from the behaviour it stands for.
    //
    // Which means the form can refuse it locally, with the same schema, and must: a
    // round trip that ends in a 422 has walked the user through a decision the system was
    // never going to accept.
    expect(
      callsTo('POST', /^\/api\/special-periods$/),
      'a value that is not a whole number of seconds was posted to the server',
    ).toHaveLength(0)
    expect(dialogIsOpen(), 'the form closed as though something had been saved').toBe(true)

    // And the refusal is attached to the FIELD it is about (DS-33), because the fix is a
    // number: 6.5 or 6.51, not 6.5001.
    expect(
      (fieldOf(valueControl(openDialog())).textContent ?? ''),
      'the value was refused somewhere on the page but not on the field it is about',
    ).toMatch(/ثانية|ثوان|عدد صحيح/)
  })

  it('accepts 6.5 h and a four-decimal ratio — the refusal is about seconds, not decimals', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // The positive control for the case above. 6.5 h is exactly 23,400 s, so
    // `Hours.fromDecimalHours` accepts it and so must the form: a screen that refuses
    // anything with more than two decimal places would pass PD-95's refusal and quietly
    // forbid half the values the column exists to hold.
    const first = openCreateForm()
    fillWindow(first, {
      name: 'صيانة — ست ساعات ونصف',
      from: MAINT_FROM,
      lastDay: MAINT_LAST_DAY,
      site: /سمنترا/,
    })
    pickAdjustKind(first, /ساعات|قيمة/)
    setField(valueControl(first), '6.5')
    saveForm(first)

    const posts = await postedWindows()
    expect(posts[0]?.body?.['adjust_kind']).toBe('explicit_hours')
    // A STRING (INV-5), and 6.5 hours to the scale the column holds. «6.5», «6.50» and
    // «6.5000» are the same 23,400 s and `adjustValue`'s own regex accepts all three, so
    // the assertion is about the VALUE and not about whether the form pads it — pinning
    // one spelling would make a correct implementation fail for a formatting choice.
    expect(
      String(posts[0]?.body?.['adjust_value']),
      'the accepted hours value did not go out as 6.5 h',
    ).toMatch(/^6\.5(0{1,3})?$/)

    // And a RATIO needs no such rule at all — `Hours.scale()` and migration 0204's SQL
    // both truncate toward zero, which is a defined answer rather than a disagreement.
    // Four decimal places of a ratio is exactly what `NUMERIC(10,4)` is for.
    const second = openCreateForm()
    fillWindow(second, {
      name: 'رمضان — نسبة بأربع منازل',
      from: RAMADAN_FROM,
      lastDay: RAMADAN_LAST_DAY,
      site: /الفوسفات/,
    })
    pickAdjustKind(second, /نسبة/)
    setField(valueControl(second), '0.7501')
    saveForm(second)

    await waitFor(() =>
      expect(
        callsTo('POST', /^\/api\/special-periods$/).length,
        'a four-decimal RATIO was refused — PD-95 is about explicit_hours only',
      ).toBe(2),
    )
    const [, ratio] = callsTo('POST', /^\/api\/special-periods$/)
    expect(ratio?.body?.['adjust_kind']).toBe('ratio')
    expect(ratio?.body?.['adjust_value']).toBe('0.7501')
  })

  it('shows the 409 overlap inline, names the conflicting window, and adds nothing', async () => {
    serveSeededState()
    serve('POST', /^\/api\/special-periods$/, (req) => ({
      status: 409,
      body: specialPeriodOverlap(RAMADAN, {
        ...RAMADAN,
        ...(req.body as Partial<SpecialPeriodRow>),
      }),
    }))
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    const form = openCreateForm()
    fillWindow(form, {
      name: 'تمديد الصيانة',
      from: '2026-03-01',
      lastDay: '2026-03-10',
      site: /الفوسفات/,
    })
    saveForm(form)

    // At most one window may be in force on a day (PD-83), enforced by a trigger as well
    // as by the EXCLUDE, both raising `23P01`, both answered as one `409
    // SpecialPeriodOverlap`. The UI cannot pre-empt it — the register on screen is a
    // moment old and somebody else may have added the colliding window since — so what
    // the user needs is not a toast that vanishes but the refusal where the decision is,
    // naming the window that already owns those days. Otherwise the only way to find out
    // WHICH window collided is to close the form and read the register, by which point
    // what was typed is gone.
    await waitFor(() =>
      expect(
        screen.getAllByText(specialPeriodOverlap(RAMADAN, RAMADAN).message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(dialogIsOpen(), 'the form closed on a refusal — everything typed into it is gone').toBe(true)
    expect(
      (openDialog().textContent ?? ''),
      'the refusal does not name the window that already covers those days',
    ).toContain(RAMADAN_NAME)

    // Nothing was written, so nothing may appear. An optimistic row here is a window a
    // planner will believe is in force.
    expect(
      screen.queryAllByText('تمديد الصيانة'),
      'the refused window is in the register — it was never written',
    ).toHaveLength(0)
  })
})

// ── editing a window ────────────────────────────────────────────────────────

describe('a window is edited by replacing it whole', () => {
  it('PUTs every field, so the billing override and the unconfirmed tag survive an edit', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_CEM_NAME)).toBeTruthy())

    fireEvent.click(editControlIn(windowRow(RAMADAN_CEM_NAME)))
    const form = openDialog()
    setField(fieldControl(/اسم|التسمية/, form), 'رمضان 2026 — سمنترا (مُعدَّل)')
    saveForm(form)

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/special-periods\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    expect(put?.path).toBe(`/api/special-periods/${W_RAMADAN_CEM}`)
    expect(put?.body?.['name_ar']).toBe('رمضان 2026 — سمنترا (مُعدَّل)')

    // `updateSpecialPeriodSchema` IS `createSpecialPeriodSchema` — a `PUT` is a FULL
    // REPLACEMENT, not a patch, and the repository's `UPDATE` sets every column
    // unconditionally. That is not a stylistic choice: `billing_adjust_kind`,
    // `billing_adjust_value`, `roster_pattern_id` and `unconfirmed` all carry
    // `.default()`, so a body that simply does not mention them writes `null`, `null`,
    // `null` and `false` over a row that had all four — the client's «أحاسبكم على العشر
    // ساعات» override is deleted, the window silently widens to every pattern in the
    // scope, and the س7 flag disappears from a number nobody ever confirmed. All of it
    // from renaming a window.
    expect(put?.body?.['billing_adjust_kind'], 'the PUT dropped the billing override').toBe(
      'explicit_hours',
    )
    expect(put?.body?.['billing_adjust_value']).toBe('10.0000')
    expect(put?.body?.['roster_pattern_id'], 'the PUT widened the window to every pattern').toBe(PAT_M10)
    expect(put?.body?.['unconfirmed'], 'the PUT cleared the س7 flag').toBe(true)
    expect(put?.body?.['adjust_kind']).toBe('ratio')
    expect(put?.body?.['adjust_value']).toBe('0.7500')
    expect(put?.body?.['scope_kind']).toBe('site')
    expect(put?.body?.['scope_ref']).toBe(SITE_CEM)
    expect(put?.body?.['valid_from']).toBe(RAMADAN_FROM)

    // The round trip that shortens a window by a day every time somebody opens it: the
    // form LOADED the exclusive 2026-03-20, SHOWED the inclusive 19th, and must post the
    // 20th back. A form that shows the 19th and posts the 19th loses one day per edit.
    expect(
      put?.body?.['valid_to'],
      'the edit posted the inclusive day back as the exclusive bound — the window lost a day',
    ).toBe(RAMADAN_TO)

    expect(idempotencyKeyOf(put!), 'the edit went out without an Idempotency-Key').toBeTruthy()
  })

  it('prices nothing and deletes nothing — the gap between the faces is phase 7’s line', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(windowRow(RAMADAN_NAME)).toBeTruthy())

    // The prototype prices the gap between the two faces at a module-level `HOUR_RATE =
    // 3.4` JOD/h, multiplies it by a `members` count taken from the same seed file, and
    // renders the result as a KPI, a column and a totals row. Not one of those numbers
    // exists: there is no rate on `SpecialPeriodRow`, no head count on it, and no priced
    // field anywhere in `GET /special-periods`. Spec §2.5 says where the money goes —
    // «the gap between the two faces posts as its own line in the profitability report
    // (phase 7)» — and README §6 says the same of R-10's priced column. A JOD figure on
    // this screen in phase 2 is an invented number in the currency the customer settles
    // in, which is the one kind of invention this project treats as a defect rather than
    // a placeholder.
    const text = bodyText()
    expect(text, 'R-8 is still pricing the gap — the rate is invented and pricing is phase 7').not.toMatch(
      /مسعّر|د\.أ/,
    )
    // `HOUR_RATE = 3.4` reaches the screen as «3.400» and only as that — the KPI renders
    // it through `<Num kind="money" dp={3}>`, and `fmtMoney` pads to three places. The
    // original spelling of this check also allowed `/3\.4 /`, which `queryAllByText`
    // trims off every element's text before matching and so could never fire.
    expect(
      screen.queryAllByText(/3\.400/),
      'the prototype’s invented JOD/h rate is still on screen',
    ).toHaveLength(0)

    // INV-10: nothing in this system is deleted, and `special_period_adjustment` carries
    // `archived_at` for that reason — but phase 2 ships no archive route for it (spec §4
    // lists `GET/POST/PUT` and nothing else). So a control that appears to remove a window
    // has nowhere to send it, and this is the tripwire for the day somebody adds one.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'R-8 sent a DELETE — nothing in this system is deleted (INV-10)',
    ).toHaveLength(0)
  })
})

describe('R-8 «شرح الشاشة»', () => {
  it('opens a help modal from beside the title, explains the confusing terms, and closes', async () => {
    serveSeededState()
    mount()
    await screen.findByText(RAMADAN_NAME)

    const trigger = screen.getByRole('button', { name: /شرح الشاشة/ })
    expect(dialogIsOpen(), 'the help modal is open before anyone asked for it').toBe(false)

    fireEvent.click(trigger)
    const dialog = within(openDialog())

    // The overview, in the user's own words.
    expect(dialog.getByRole('heading', { name: /ما وظيفة هذه الشاشة؟/ })).toBeTruthy()
    expect(dialog.getByText(/تغيير الساعات المطلوبة مؤقتاً/)).toBeTruthy()

    // The terms that mislead, each with the behaviour that matters.
    for (const term of ['تجاوز الفوترة', 'غير مؤكدة', 'النسبة', 'كل الأنماط', 'آخر يوم']) {
      expect(dialog.getByRole('heading', { name: term }), `no explanation of «${term}»`).toBeTruthy()
    }
    const override = within(dialog.getByRole('article', { name: 'تجاوز الفوترة' }))
    expect(override.getByText('يؤثر على الفوترة')).toBeTruthy()
    expect(override.getByText('لا يغيّر الرواتب تلقائياً')).toBeTruthy()
    expect(override.getByText('حسب عقد العميل')).toBeTruthy()
    const unconfirmed = within(dialog.getByRole('article', { name: 'غير مؤكدة' }))
    expect(unconfirmed.getByText('لا يوقف الحساب')).toBeTruthy()
    expect(unconfirmed.getByText('لا يوقف النافذة')).toBeTruthy()
    expect(dialog.getByRole('heading', { name: /تنبيهات مهمة/ })).toBeTruthy()

    // It is help, not a write: opening it sends nothing.
    expect(calls.filter((call) => call.method !== 'GET')).toHaveLength(0)

    fireEvent.click(dialog.getByRole('button', { name: 'إغلاق' }))
    expect(dialogIsOpen(), 'the help modal did not close').toBe(false)
    // The screen is still usable behind it.
    expect(screen.getByText(RAMADAN_NAME)).toBeTruthy()
  })
})
