import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VarianceRow } from '@tajwal/contracts'
import R10Variance from '../../src/pages/roster/R10Variance'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-10 «فروقات الروستر» against the real API (`GET /api/roster-variance`, spec §2.7 and
 * §4; `BR-24`, `FR-ROS-8`).
 *
 * The screen is one idea, and it is an idea about NOT reconciling. Maint's client declares
 * 24 of 39 workers on `"12*2"` while payroll computes all 39 as monthly 8 h + 1.25 OT, and
 * BOTH ARE CORRECT: one is a coverage commitment the client bought, the other is the
 * employment agreement the men are paid under. So this is a MAPPING WITH AN INTENTIONAL
 * GAP — «the gap is the margin» — and a screen that presents it as a discrepancy to be
 * closed is a screen that will get somebody to close it.
 *
 * This file automates the second half of gate.md §3 check 11 — *«R-10 shows 24 declared vs
 * 39 employed for that department, priced column disabled»* — and the parts of §5's R-10
 * row a human would otherwise have to walk: `useVariance()`, the period and department
 * filters reaching the server, the sign convention, and the priced column rendered
 * disabled with a phase-7 hint.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `ROSTER_VARIANCE` from `src/data` — twenty-nine department rows SYNTHESISED from a
 * `seeded()` PRNG over `SITES`, where `employedHeads = declaredHeads − floor(rnd()×6)` and
 * `pricedGap = gapHours × 3.4`. Every assertion below fails against that, and that is the
 * point; two of them fail against it *structurally*, which is the interesting part:
 *
 *   the seed can never produce a NEGATIVE head gap (`employedHeads ≤ declaredHeads` by
 *   construction), and the gate's own number is `24 − 39 = −15`;
 *
 *   the seed's `pricedGap` is a price the browser invented by multiplying hours by 3.4,
 *   and the API has no `priced` field at all — pricing is phase 7.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R10Variance.tsx`.
 *
 * ── the five choices a01.spec.tsx states once, restated for this file ──────────────────
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw — msw is not installed, and the
 *   existing page specs already share this pattern. Each reply is built INSIDE the mock so
 *   every call gets a fresh `Response`; a body stream can be consumed once.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of the
 *   gate. A spec that cannot compile is not a red test, it is a broken build. So the PAGE
 *   is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken from the landed code.
 *   `VarianceRow` is imported from `@tajwal/contracts` rather than retyped;
 *   `GET /roster-variance` comes back in the `{rows, total_row_count, totals}` envelope
 *   `VarianceController.list` builds over `readVariance()`'s FULL filtered set (CONVENTIONS
 *   §4, INV-9) — three phase-2 specs read that body flat and it cost a day (PD-94), so this
 *   one does not; and the stub applies `pageOf`'s own defaults (`limit` 50, `offset` 0)
 *   after the count and the totals are already computed, exactly as the controller does.
 *   The 403 is `PermissionGuard`'s envelope with this controller's own permission code,
 *   `rostering.variance.read`.
 *
 *   No case asks for a REASON anywhere, and that is deliberate. R-10 is a REPORT: the only
 *   route it owns is a `GET`, §5.8's sensitive list does not mention the variance, and
 *   `VarianceController` exposes no write at all. One case asserts the opposite of a reason
 *   prompt — that the screen sends nothing but reads.
 *
 *   No date is hard-coded against the clock. The period is not «today» here — it is the
 *   corpus's own month — so the fixture states `2026-05` and every test DRIVES the period
 *   control rather than assuming what the screen defaults to. The default is the wiring
 *   lane's to choose; what this file fixes is that whatever it is, it reaches the server.
 *
 * ── the numbers, and why each one is what it is ────────────────────────────────────────
 *
 * Money and hours stay exact. There is no money in this response at all (see the priced
 * describe below), and every duration is an INTEGER NUMBER OF SECONDS on the wire —
 * `declared_seconds` and `roster_seconds` are bare integers on `VarianceRow`, NOT the
 * `{seconds: n}` wrapper `GET /required-hours` and `GET /roster-hours` answer with. Nothing
 * here runs `Number()` or `parseFloat()` over a string the API sent; seconds become hours
 * by an exact division by 3600 and render through `<Num kind="hours">` (DS-11 / DS-51,
 * spec §5: «hours arrive as `{seconds}` and render through `<Num kind="hours">`»).
 *
 * `declared_seconds = declared_headcount × hours_from_the_duty_string × 3600 × days`
 * (spec §2.7, «heads × duty × days»; `declaration-support.ts#dutyHours`). A duty string is
 * `<hours>*<shifts>`: `"12*2"` is a twelve-hour POST covered by two shifts, so one head's
 * own day is twelve hours, not twenty-four.
 *
 * The gate row is the corpus's, not this file's: «التعبئة», May 2026, 24 heads on `"12*2"`
 * → `24 × 12 × 3600 × 31 = 32,140,800 s` declared, against 39 contracts holding a May
 * segment on the 168-hour monthly `M` → `39 × 168 × 3600 = 23,587,200 s` rostered. Both
 * constants are `api/test/cases/b/b6-client-roster-translation.spec.ts`'s own.
 *
 * ── the two hard properties ────────────────────────────────────────────────────────────
 *
 *   **The variance is HEADS AND SECONDS ONLY.** `VarianceRow` has no `priced` field and
 *   `variance.ts` says in its own header that it never will — pricing and the
 *   coverage-commitment report are phase 7 (`B-4`, third meeting §4.5; spec §8). The
 *   column stays on the approved layout and renders DISABLED with a phase hint, and the
 *   screen computes no price of its own from what it is showing. A disabled column quietly
 *   printing a locally-computed number is worse than no column: it is a margin figure with
 *   a plausible provenance and none of the price list behind it.
 *
 *   **SIGN CONVENTION (PD-91).** `head_gap` and `seconds_gap` are DECLARED MINUS the
 *   employed side, and a NEGATIVE gap is a real answer — the client declared fewer heads
 *   than the department employs. `24 − 39 = −15`, and a screen showing `15` says the
 *   opposite of what happened. The approved layout already documents the direction: the
 *   hours-gap header carries the sub-label «معلَن − فعلي». What it has never had is data
 *   that runs the other way.
 *
 * ── the aggregates (INV-9) ─────────────────────────────────────────────────────────────
 *
 * `readVariance()` returns the WHOLE filtered set and the controller pages `rows` AFTER
 * `total_row_count` and `totals` are computed over all of it. The fixture therefore serves
 * a 57-department estate for the period, and the default `page=1&limit=50` is the first
 * page. Every total the screen states must be the server's over 57, never
 * a sum over the 50 it is holding. That gap is not decorative: Case L2 hid 42,368.42 JOD
 * behind a `SUBTOTAL` over a filtered range, which is why `ListResponse` has the shape it
 * has.
 *
 * ── controls, and the anti-tautology pair ──────────────────────────────────────────────
 *
 * Every case here would fail against a component that rendered nothing: each one names a
 * department, a header or a message that has to be on screen before anything else is
 * asked. The two POSITIVE CONTROLS are stated where they are used:
 *
 *   *«the gate row reads 24 against 39»* would pass against a hard-coded fixture. It is
 *   paired with *«the numbers follow the period»*, which serves the SAME department a
 *   corrected declaration (31 heads, gap −8) for a different period — a constant passes
 *   the first and fails the second.
 *
 *   *«the totals are the server's»* would pass against a browser that happened to sum the
 *   page correctly if the page were the whole set. It is paired with the assertion that the
 *   PAGE SUMS are absent from the screen — a component summing what it holds prints −95 and
 *   −20,304.0 h where the server said −109 and −23,776.0 h.
 *
 * ── new surface this file names ────────────────────────────────────────────────────────
 *
 * The endpoint's dimensions are `client`, `site`, `contract`, `department` and `period`;
 * the screen cascades client → site → department → period as R-9 does (the last describe
 * owns why). These accessible names are part of the specification:
 *
 *   **«الفترة»** — a control whose VALUE is the `yyyy-MM` string the API takes.
 *   `varianceQuerySchema` makes `period` MANDATORY, so a screen without one cannot ask the
 *   question at all.
 *
 *   **«القسم»** — a select whose option labels are `department_name_ar` and whose option
 *   VALUES are `department_id`, because that is what goes on the query string (INV-8: an id
 *   is a filter, never a display value).
 *
 *   **the unmapped codes** — `VarianceRow.unmapped_codes` rendered on the row it belongs
 *   to. A declared side that did not fully map means the gap is not yet the margin; showing
 *   the gap without saying so states a number that is quietly incomplete.
 *
 *   **the priced column's disabled marker** — `aria-disabled="true"` on the priced header
 *   (on the `<th>` or on an element inside it; `DataTable` is a DO-NOT-EDIT primitive whose
 *   `header` slot takes a `ReactNode`, so inside it is the reachable place), plus a
 *   phase hint naming المرحلة السابعة within the same card. DS-33/DS-59's rule for a locked
 *   surface is that it reads as locked at a glance, never as an error on attempt — and a
 *   column has no native disabled state to inherit that from.
 *
 *   **«الأثر المسعّر» LEAVES the «ترتيب حسب» control.** This is the one place the file asks
 *   for approved surface to be REMOVED rather than wired, so it is declared here rather
 *   than argued at the assertion. PD-6 keeps the layout; it does not oblige a screen to
 *   keep an ordering it can no longer compute. `GET /roster-variance` sends no price, so
 *   ordering by one means the browser INVENTING one for every row — the same defect as
 *   printing it in the disabled column, but arranged instead of shown, and therefore
 *   unattributable. Today it is worse than that: `sortKey` DEFAULTS to `'priced'`, so the
 *   first arrangement a reader sees would be one that no figure on screen explains.
 *
 * Everything else is queried by the text a user would actually look for, and by the column
 * headers the approved layout already has.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R10 = screenDef('R-10')

// ── periods ─────────────────────────────────────────────────────────────────
//
// `periodString` is `yyyy-MM` (`packages/contracts/src/common.ts`) and it is MANDATORY on
// `varianceQuerySchema`. Three periods carry meaning in this file and every other one is
// honestly empty — a department with nothing on either side is silence, not a zero row
// (`readVariance`'s own comment).

/** The corpus month: b6's world, 31 days, the Eid block inside it. */
const ESTATE_PERIOD = '2026-05'
/** A later month the client re-declared. Used as the hard-coding control. */
const CORRECTED_PERIOD = '2026-07'
/** A month nobody declared and nobody staffed. */
const SILENT_PERIOD = '2026-03'

const PERIOD_SHAPE = /^\d{4}-(0[1-9]|1[0-2])$/

const HOUR = 3600
const MAY_DAYS = 31

// ── the departments ─────────────────────────────────────────────────────────

const PACKING = '01JDEPT0000000000000PACK1'
const GUARD = '01JDEPT0000000000000GUAR2'
const LINES = '01JDEPT0000000000000LINE3'
const NIGHT = '01JDEPT0000000000000NGHT4'
const WRAP = '01JDEPT0000000000000WRAP5'

const PACKING_AR = 'التعبئة'
const GUARD_AR = 'الحراسة'
const LINES_AR = 'صيانة الخطوط'
const NIGHT_AR = 'التشغيل الليلي'
const WRAP_AR = 'التغليف'

/**
 * Departments that exist only in `packages/seed-data`'s `SITES` and never in this file's
 * answers — the fallback detector. CONVENTIONS §6 is explicit that a wired screen DELETES
 * its fake-data fallback rather than commenting it out, and this is why: a variance list
 * that quietly falls back on the seed shows a margin for departments no client ever
 * declared, next to one that a client did, with nothing to tell them apart.
 */
const PROTOTYPE_ONLY_DEPARTMENTS = ['السقالات', 'الحراريات', 'المختبر', 'المناولة']

// ── the org the estate sits in ──────────────────────────────────────────────
//
// Client A holds the whole estate at one site, so every case above the last describe reads
// exactly what it read before the scope existed. Client B is the scope describe's own: two
// sites, each with a department called «الحراسة» — the name alone cannot tell them apart.

const CLIENT_A = '01JCLNT00000000000000CLIA'
const CLIENT_B = '01JCLNT00000000000000CLIB'
const CLIENT_A_AR = 'شركة الأسمدة'
const CLIENT_B_AR = 'مصفاة البترول'

const SITE_A1 = '01JSITE0000000000000SITA1'
const SITE_B1 = '01JSITE0000000000000SITB1'
const SITE_B2 = '01JSITE0000000000000SITB2'
const SITE_A1_AR = 'مصنع العقبة'
const SITE_B1_AR = 'موقع الشمال'
const SITE_B2_AR = 'موقع الجنوب'

const CLIENT_OF_SITE: Record<string, string> = {
  [SITE_A1]: CLIENT_A,
  [SITE_B1]: CLIENT_B,
  [SITE_B2]: CLIENT_B,
}
const SITE_NAME: Record<string, string> = {
  [SITE_A1]: SITE_A1_AR,
  [SITE_B1]: SITE_B1_AR,
  [SITE_B2]: SITE_B2_AR,
}

// ── the estate for ESTATE_PERIOD ────────────────────────────────────────────

const varianceRow = (row: {
  id: string
  name: string
  declaredHeads: number
  employedHeads: number
  declaredSeconds: number
  rosterSeconds: number
  unmapped?: readonly string[]
  site?: string
}): VarianceRow => ({
  department_id: row.id,
  department_name_ar: row.name,
  site_id: row.site ?? SITE_A1,
  site_name_ar: SITE_NAME[row.site ?? SITE_A1] ?? '',
  period: ESTATE_PERIOD,
  declared_heads: row.declaredHeads,
  employed_heads: row.employedHeads,
  declared_seconds: row.declaredSeconds,
  roster_seconds: row.rosterSeconds,
  // PD-91, and `readVariance` computes exactly this: declared MINUS employed, both ways.
  head_gap: row.declaredHeads - row.employedHeads,
  seconds_gap: row.declaredSeconds - row.rosterSeconds,
  unmapped_codes: row.unmapped ?? [],
})

/**
 * **The gate row.** gate.md §3.11: «R-10 shows 24 declared vs 39 employed for that
 * department». `24 × 12 h × 31 d = 32,140,800 s` declared against `39 × 168 h = 23,587,200 s`
 * rostered — both constants straight out of `b6-client-roster-translation.spec.ts`, which
 * owns the corpus's own 24-vs-39.
 *
 * `head_gap = −15`; `seconds_gap = +8,553,600` (2,376 h). The two gaps DISAGREE IN SIGN,
 * and they are supposed to: the client bought coverage from fewer heads for longer posts
 * than the department employs on a monthly agreement. A screen that derives one sign from
 * the other, or renders either as a magnitude, gets this row exactly backwards.
 */
const PACKING_ROW = varianceRow({
  id: PACKING,
  name: PACKING_AR,
  declaredHeads: 24,
  employedHeads: 39,
  declaredSeconds: 24 * 12 * HOUR * MAY_DAYS,
  rosterSeconds: 39 * 168 * HOUR,
})

/** Declared and mapped, staffed by nobody: `roster_seconds` is 0 and the gap is all of it. */
const GUARD_ROW = varianceRow({
  id: GUARD,
  name: GUARD_AR,
  declaredHeads: 4,
  employedHeads: 0,
  declaredSeconds: 4 * 6 * HOUR * MAY_DAYS,
  rosterSeconds: 0,
})

/**
 * Never declared at all, and staffed. The SECOND negative head gap, and the one negative
 * `seconds_gap` among the named rows — `0 − 1,209,600`, the orientation
 * `gates/p2/roster-variance-hours.spec.ts` fixes and PD-91 settled.
 */
const LINES_ROW = varianceRow({
  id: LINES,
  name: LINES_AR,
  declaredHeads: 0,
  employedHeads: 2,
  declaredSeconds: 0,
  rosterSeconds: 2 * 168 * HOUR,
})

/**
 * Heads match exactly and hours do not — the ZERO head gap, which must render as `0` and
 * not as a blank, an em dash or «مطابق». Three of its declared codes mapped onto no
 * internal pattern, so its declared side is incomplete and the row has to say so.
 */
const NIGHT_ROW = varianceRow({
  id: NIGHT,
  name: NIGHT_AR,
  declaredHeads: 9,
  employedHeads: 9,
  declaredSeconds: 9 * 12 * HOUR * MAY_DAYS,
  rosterSeconds: 9 * 168 * HOUR,
  unmapped: ['D12', 'N12', 'OFF'],
})

/**
 * The mirror image of the gate row: head gap POSITIVE (`30 − 22 = +8`) while the hours gap
 * is NEGATIVE (`20,088,000 − 29,462,400 = −9,374,400`, −2,604 h). The client declared more
 * heads on six-hour posts than the department employs on twelve-hour rosters, so it bought
 * fewer hours from more people. Paired with `PACKING_ROW`, this kills every shortcut that
 * takes one column's sign from another's.
 */
const WRAP_ROW = varianceRow({
  id: WRAP,
  name: WRAP_AR,
  declaredHeads: 30,
  employedHeads: 22,
  declaredSeconds: 30 * 6 * HOUR * MAY_DAYS,
  rosterSeconds: 22 * 12 * HOUR * MAY_DAYS,
})

/**
 * Fifty-two more departments across the estate, identical to each other on purpose: they
 * exist so the FILTERED SET is larger than the default page (`pageOf`'s `limit` is 50), and
 * uniform so the difference between the server's totals and a browser's sum over the page
 * is arithmetic anybody can check — seven of these fall off the page, and seven times
 * `(10 heads, 12 heads, −496 h)` is the whole discrepancy.
 *
 * `01JDEPTZ…` sorts after every named id, and `readVariance` returns departments sorted by
 * id, so the named five are always on the first page.
 */
const FILLER_COUNT = 52
const FILLER_ROWS: VarianceRow[] = Array.from({ length: FILLER_COUNT }, (_unused, index) =>
  varianceRow({
    id: `01JDEPTZFILL${String(index + 1).padStart(2, '0')}00000000`,
    name: `وحدة ${index + 1}`,
    declaredHeads: 10,
    employedHeads: 12,
    declaredSeconds: 10 * 8 * HOUR * MAY_DAYS,
    rosterSeconds: 12 * 8 * HOUR * MAY_DAYS,
  }),
)

const NAMED_ROWS = [GUARD_ROW, LINES_ROW, NIGHT_ROW, PACKING_ROW, WRAP_ROW]
/** Sorted by `department_id`, the order `readVariance` returns. */
const ESTATE: VarianceRow[] = [...NAMED_ROWS, ...FILLER_ROWS].sort((a, b) =>
  a.department_id.localeCompare(b.department_id),
)

/** 5 named + 52 filler. The server counts all of them; the page holds 50. */
const ESTATE_ROW_COUNT = 57
const DEFAULT_PAGE_SIZE = 50

/**
 * The same department, a different month, after the client corrected its declaration:
 * 31 heads on `"12*2"` in a 31-day July against the same 39 men on a 176-hour monthly
 * roster. `head_gap = −8`, and every one of its numbers differs from May's.
 *
 * The 31 heads are AUTHORED — the corpus fixes 24 and says nothing about a correction —
 * and 176 h is B1's own `M` read in July the way b6 reads it in May: 8 h × the month's
 * work days once Friday and Saturday are rest, which is 22 in July 2026 against May's 21
 * (`b6-client-roster-translation.spec.ts`, «`M` is 168 h … 21 work days × 8 h»). The
 * period control is what this row exists to test; its magnitudes only have to differ.
 */
const CORRECTED_ROW: VarianceRow = {
  ...PACKING_ROW,
  period: CORRECTED_PERIOD,
  declared_heads: 31,
  employed_heads: 39,
  declared_seconds: 31 * 12 * HOUR * 31,
  roster_seconds: 39 * 176 * HOUR,
  head_gap: 31 - 39,
  seconds_gap: 31 * 12 * HOUR * 31 - 39 * 176 * HOUR,
}

/**
 * Client B's two «الحراسة», one per site, with numbers nothing in client A shares: 7 and 13
 * declared heads. A row printed without its site is one of two indistinguishable lines.
 */
const NORTH_GUARD = '01JDEPT0000000000000NGRD6'
const SOUTH_GUARD = '01JDEPT0000000000000SGRD7'
const NORTH_GUARD_ROW = varianceRow({
  id: NORTH_GUARD,
  name: GUARD_AR,
  site: SITE_B1,
  declaredHeads: 7,
  employedHeads: 5,
  declaredSeconds: 7 * 8 * HOUR * MAY_DAYS,
  rosterSeconds: 5 * 8 * HOUR * MAY_DAYS,
})
const SOUTH_GUARD_ROW = varianceRow({
  id: SOUTH_GUARD,
  name: GUARD_AR,
  site: SITE_B2,
  declaredHeads: 13,
  employedHeads: 16,
  declaredSeconds: 13 * 8 * HOUR * MAY_DAYS,
  rosterSeconds: 16 * 8 * HOUR * MAY_DAYS,
})
const CLIENT_B_ESTATE = [NORTH_GUARD_ROW, SOUTH_GUARD_ROW]

// ── the numbers this file asserts, stated once ──────────────────────────────

/**
 * Server totals over all 57 (`readVariance`'s own reduce), and the sums a browser would
 * reach over the 50 rows it is holding. Every pair differs, which is the only reason the
 * INV-9 assertion means anything.
 *
 *   declared_heads   587 over the set · 517 over the page
 *   employed_heads   696 over the set · 612 over the page
 *   head_gap        −109 over the set ·  −95 over the page
 *   declared_seconds 531,216,000 s = 147,560.0 h · 468,720,000 s = 130,200.0 h
 *   roster_seconds   616,809,600 s = 171,336.0 h · 541,814,400 s = 150,504.0 h
 *   seconds_gap      −85,593,600 s = −23,776.0 h · −73,094,400 s = −20,304.0 h
 */
const SET_TOTALS = {
  declaredHeads: 587,
  employedHeads: 696,
  headGap: -109,
  declaredHours: '147,560.0',
  rosterHours: '171,336.0',
  gapHours: '-23,776.0',
}

const PAGE_SUMS = {
  declaredHeads: 517,
  employedHeads: 612,
  headGap: -95,
  declaredHours: '130,200.0',
  rosterHours: '150,504.0',
  gapHours: '-20,304.0',
}

// ── formatting, stated independently of the code under test ─────────────────

/**
 * `fmtInt` — `toLocaleString('en-US')`. Written out here rather than imported from
 * `src/lib/format` so the expectation is stated independently of the formatter it is
 * checking; a spec that formats its expectation with the code under test agrees with
 * itself no matter what either of them does.
 */
const intText = (value: number) =>
  `${value < 0 ? '-' : ''}${String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`

/**
 * Seconds on the wire → the hours `<Num kind="hours">` renders: one decimal place, grouped,
 * Western digits, LTR (DS-11 / DS-51). The division by 3600 is exact for every figure in
 * this file, and it is a division of an INTEGER SECOND COUNT — not a parse of a string the
 * server sent, which INV-5 forbids on the browser side too.
 */
function hoursText(seconds: number): string {
  const tenths = Math.round((seconds * 10) / HOUR)
  const sign = tenths < 0 ? '-' : ''
  const magnitude = Math.abs(tenths)
  const whole = String(Math.trunc(magnitude / 10)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${sign}${whole}.${magnitude % 10}`
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
}

type Route = {
  method: string
  path: RegExp
  reply: Reply | ((req: Recorded, match: RegExpExecArray) => Reply | Promise<Reply>)
}

const VARIANCE_PATH = /^\/api\/roster-variance$/

let routes: Route[] = []
let calls: Recorded[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to 2026, the fixtures' year so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-15T09:00:00Z'))
  routes = []
  calls = []

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
      }
      calls.push(recorded)

      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        const reply = typeof route.reply === 'function' ? route.reply(recorded, match) : route.reply
        return Promise.resolve(reply).then(
          ({ status = 200, body }) =>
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
            message_en: `r10.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * The full filtered set for a request, before any paging — `readVariance`'s own answer.
 *
 * Two periods mean something and every other one answers the estate. That is a fixture
 * convenience with a reason: the screen's DEFAULT period is the wiring lane's to choose, so
 * a case that is not about the period must not fail merely because it guessed the default
 * wrong. What the period is actually for is asserted twice and on purpose — that it reaches
 * the server at all, and that the numbers follow it when it changes.
 */
type Scope = { client: string | null; site: string | null; department: string | null }

function filteredSet(period: string, scope: Scope): VarianceRow[] {
  if (period === SILENT_PERIOD) return []
  const rows =
    period === CORRECTED_PERIOD
      ? [CORRECTED_ROW]
      : [...ESTATE, ...CLIENT_B_ESTATE].map((row) => ({ ...row, period }))
  // `readVariance`'s own narrowing: every dimension is a predicate on the department,
  // through department → site → client, and they compose.
  return rows.filter(
    (row) =>
      (scope.client === null || CLIENT_OF_SITE[row.site_id] === scope.client) &&
      (scope.site === null || row.site_id === scope.site) &&
      (scope.department === null || row.department_id === scope.department),
  )
}

/**
 * `readVariance`'s totals reduce, seeded with all six keys so an empty set answers zeros
 * rather than an empty object — copied in shape from `variance.ts` so a screen reading a
 * key the server does not send fails here rather than in production.
 */
function totalsOf(rows: readonly VarianceRow[]): Record<string, number> {
  return rows.reduce<Record<string, number>>(
    (acc, row) => ({
      declared_heads: (acc['declared_heads'] ?? 0) + row.declared_heads,
      employed_heads: (acc['employed_heads'] ?? 0) + row.employed_heads,
      declared_seconds: (acc['declared_seconds'] ?? 0) + row.declared_seconds,
      roster_seconds: (acc['roster_seconds'] ?? 0) + row.roster_seconds,
      head_gap: (acc['head_gap'] ?? 0) + row.head_gap,
      seconds_gap: (acc['seconds_gap'] ?? 0) + row.seconds_gap,
    }),
    {
      declared_heads: 0,
      employed_heads: 0,
      declared_seconds: 0,
      roster_seconds: 0,
      head_gap: 0,
      seconds_gap: 0,
    },
  )
}

/**
 * `GET /roster-variance` as `VarianceController.list` really answers: the service returns
 * the whole filtered set, `total_row_count` and `totals` are computed over ALL of it, and
 * only then is `rows` narrowed to the requested page (CONVENTIONS §4, INV-9). The order of
 * those three lines is the whole invariant, so the stub keeps it.
 */
function serveVariance(options: { hold?: (req: Recorded) => Promise<void> | undefined } = {}) {
  serve('GET', VARIANCE_PATH, async (req) => {
    await options.hold?.(req)
    // `varianceQuerySchema.period` carries no `.optional()` and no default, so a read
    // without a `yyyy-MM` never reaches `readVariance` at all: `varianceQuerySchema.parse`
    // throws and `ErrorEnvelopeFilter` answers 422. Answered here as that 422 rather than
    // shrugged into an empty list, because an empty list is a statement ABOUT THE BUSINESS
    // — «nobody declared and nobody staffed» — and this is a statement about the request.
    const period = req.query.get('period')
    if (period === null || !PERIOD_SHAPE.test(period)) {
      return { status: 422, body: PERIOD_REQUIRED }
    }
    // `VarianceController.list` puts `department` (and `contract`) into the parsed query
    // only when it is NON-EMPTY — `...(query['department'] ? {...} : {})` — so an «all
    // departments» option that sends `department=` is, to the server, the same request as
    // one that omits it. A stub reading '' as a department id would answer an empty estate
    // where the real endpoint answers all of it, and the screen would be debugged against
    // a bug this file invented.
    const rows = filteredSet(period, {
      client: req.query.get('client') || null,
      site: req.query.get('site') || null,
      department: req.query.get('department') || null,
    })
    // The only two `Number()` calls in this file, and they are `pageOf`'s own: a page
    // window off the query string, never a decimal the server sent. Nothing here parses a
    // money or an hours value — the response carries no money at all, and its durations are
    // already integers (INV-5).
    const limit = Number(req.query.get('limit') ?? DEFAULT_PAGE_SIZE)
    const page = Number(req.query.get('page') ?? 1)
    const offset = (page - 1) * limit
    return {
      body: {
        rows: rows.slice(offset, offset + limit),
        total_row_count: rows.length,
        totals: totalsOf(rows),
      },
    }
  })

  // The scope catalogue: clients, a client's sites, a site's departments — the same reads
  // R-9's cascade makes.
  const list = (rows: unknown[]) => ({ body: { rows, total_row_count: rows.length, totals: {} } })
  serve('GET', /^\/api\/clients$/, list([
    { id: CLIENT_A, code: 'CL-A', name_ar: CLIENT_A_AR },
    { id: CLIENT_B, code: 'CL-B', name_ar: CLIENT_B_AR },
  ]))
  serve('GET', /^\/api\/sites$/, (req) =>
    list(
      Object.keys(CLIENT_OF_SITE)
        .filter((site) => CLIENT_OF_SITE[site] === req.query.get('client'))
        .map((site) => ({ id: site, client_id: CLIENT_OF_SITE[site], name_ar: SITE_NAME[site] })),
    ),
  )
  serve('GET', /^\/api\/sites\/([^/]+)\/departments$/, (_req, match) =>
    list(
      [...NAMED_ROWS, ...CLIENT_B_ESTATE]
        .filter((row) => row.site_id === match[1])
        .map((row) => ({ id: row.department_id, site_id: row.site_id, name_ar: row.department_name_ar })),
    ),
  )
}

/**
 * `ErrorEnvelopeFilter`'s own 422 for a `ZodError` off `varianceQuerySchema` — the answer
 * `GET /roster-variance` really gives a read that carries no period.
 */
const PERIOD_REQUIRED = {
  code: 'ValidationFailed',
  message_ar: 'البيانات المُرسَلة غير صالحة',
  message_en: 'the request payload failed validation',
  details: {
    fields: [
      {
        path: 'period',
        code: 'invalid_type',
        message_ar: 'قيمة غير صالحة',
        message_en: 'Invalid input: expected string, received undefined',
      },
    ],
  },
  trace_id: '01JTRACE00000000000000422',
}

/** `PermissionGuard`'s 403 with this controller's own code (`variance.controller.ts`). */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.variance.read',
  details: { required: ['rostering.variance.read'] },
  trace_id: '01JTRACE00000000000000403',
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R10.path]}>
        <R10Variance screen={R10} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. R-10 owns one `GET` and nothing else (spec §4). */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

const controlLabel = (el: Element) =>
  `${el.closest('label')?.textContent ?? ''} ${el.parentElement?.textContent ?? ''}`

/**
 * The «الفترة» control. `varianceQuerySchema` makes `period` mandatory, so the screen
 * cannot ask its question without one — and the value it carries has to be the `yyyy-MM`
 * string the API takes, not a rendered Arabic month name. Recognised three ways so the
 * wiring lane may pick the widget: a value already shaped like a period, a native month
 * input, or a control the layout labels as the period.
 */
function findPeriodControl(): HTMLInputElement | HTMLSelectElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'),
  ).find(
    (el) =>
      PERIOD_SHAPE.test(el.value) ||
      (el instanceof HTMLInputElement && el.type === 'month') ||
      /الفترة|الشهر/.test(controlLabel(el)),
  )
}

function periodControl(): HTMLInputElement | HTMLSelectElement {
  const found = findPeriodControl()
  if (!found) {
    throw new Error(
      'R-10 offers no «الفترة» control — GET /roster-variance requires period=yyyy-MM and ' +
        'the screen cannot ask the question without one',
    )
  }
  return found
}

/**
 * Drive the period, then wait until the server was actually asked for it.
 *
 * Deliberately tolerant of the control being absent: the cases below are about heads,
 * seconds, signs, prices and totals, and each of them should fail saying THAT rather than
 * all fifteen failing on one missing widget. What every one of them still insists on is
 * that a read carrying this period reached the server — which is the fact that a screen
 * reading `ROSTER_VARIANCE` from `src/data` cannot produce.
 */
async function selectPeriod(period: string) {
  const control = findPeriodControl()
  if (control) {
    if (control instanceof HTMLSelectElement) {
      const option = Array.from(control.options).find((candidate) => candidate.value === period)
      if (!option) {
        throw new Error(
          `the «الفترة» control offers no option valued ${period} — its option values must be ` +
            'the yyyy-MM strings the API takes, not the Arabic month labels',
        )
      }
    }
    fireEvent.change(control, { target: { value: period } })
  }
  await waitFor(() =>
    expect(
      callsTo('GET', VARIANCE_PATH).some((call) => call.query.get('period') === period),
      `no read of GET /api/roster-variance carried period=${period} — R-10 is still reading ` +
        'ROSTER_VARIANCE from src/data',
    ).toBe(true),
  )
}

/** The select offering an option labelled `label`, found the way a user finds it. */
function selectOffering(label: string): HTMLSelectElement {
  const found = Array.from(document.querySelectorAll('select')).find((select) =>
    Array.from(select.options).some((option) => (option.textContent ?? '').trim() === label),
  )
  if (!found) throw new Error(`R-10 offers no control listing «${label}»`)
  return found
}

/** Choose `label` in whichever control offers it, once it does. */
async function pick(label: string) {
  const select = await waitFor(() => selectOffering(label))
  const option = Array.from(select.options).find((o) => (o.textContent ?? '').trim() === label)
  fireEvent.change(select, { target: { value: option?.value } })
}

/** The «القسم» select, found by the department it must be able to offer. */
function departmentSelect(name: string): HTMLSelectElement {
  const found = Array.from(document.querySelectorAll('select')).find((select) =>
    Array.from(select.options).some((option) => (option.textContent ?? '').includes(name)),
  )
  if (!found) {
    throw new Error(
      `R-10 offers no «القسم» control listing «${name}» — GET /roster-variance filters by ` +
        'department, and the gate walk narrows to one',
    )
  }
  return found
}

/**
 * The text of every body row of every table on the page.
 *
 * Absence of a department is asked THIS way rather than of the whole document, because
 * this file also REQUIRES a «القسم» control that lists «التعبئة» — and a filter that
 * still offers a department when the chosen period is empty is correct, not a fallback.
 * A page-wide `queryAllByText(PACKING_AR)` would forbid the one control the file demands.
 * What no answer may produce is a ROW.
 */
const tableRowTexts = () =>
  Array.from(document.querySelectorAll('tbody tr')).map((row) => row.textContent ?? '')

/** The `<tr>` carrying a department, located the way a user points at one. */
function rowFor(name: string): { table: HTMLTableElement; row: HTMLTableRowElement } {
  for (const table of Array.from(document.querySelectorAll('table'))) {
    const row = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr')).find(
      (candidate) => (candidate.textContent ?? '').includes(name),
    )
    if (row) return { table, row }
  }
  throw new Error(
    `no row for «${name}» on R-10 — the table is not rendering GET /api/roster-variance`,
  )
}

/** The index of the column whose header matches, in the table that has it. */
function headerIndex(table: HTMLTableElement, header: RegExp): number {
  const index = Array.from(table.querySelectorAll('thead th')).findIndex((th) =>
    header.test(th.textContent ?? ''),
  )
  if (index === -1) throw new Error(`this table has no ${header} column`)
  return index
}

const DECLARED_HEADS_COL = /عدد الموظفين المعلن/
const EMPLOYED_HEADS_COL = /عدد الموظفين على الروستر/
const HEAD_GAP_COL = /فرق عدد الموظفين/
const DECLARED_HOURS_COL = /الساعات المعلنة/
/** The prototype calls the employed side «الساعات الفعلية»; `roster_seconds` is the
 *  ROSTERED hours, not attendance (which is phase 3), so a corrected label is accepted. */
const ROSTER_HOURS_COL = /الساعات الفعلية|ساعات الروستر/
const HOURS_GAP_COL = /فارق الساعات/
const PRICED_COL = /الأثر المسعّر/

/** The text of one department's cell in one column. */
function cellOf(name: string, header: RegExp): string {
  const { table, row } = rowFor(name)
  const cell = row.cells[headerIndex(table, header)]
  if (!cell) throw new Error(`the row for «${name}» has no cell under ${header}`)
  return (cell.textContent ?? '').trim()
}

/** Every table that still carries the priced column, and where it sits. */
function pricedColumns(): { table: HTMLTableElement; index: number }[] {
  return Array.from(document.querySelectorAll('table')).flatMap((table) => {
    const index = Array.from(table.querySelectorAll('thead th')).findIndex((th) =>
      PRICED_COL.test(th.textContent ?? ''),
    )
    return index === -1 ? [] : [{ table, index }]
  })
}

/** Every cell under the priced column — body rows and the totals row alike. */
function pricedCells(): HTMLTableCellElement[] {
  return pricedColumns().flatMap(({ table, index }) =>
    Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr, tfoot tr')).flatMap((row) => {
      const cell = row.cells[index]
      return cell ? [cell] : []
    }),
  )
}

const textsOf = (nodes: readonly Element[]) => nodes.map((node) => (node.textContent ?? '').trim())

/**
 * `<Num kind="money">` renders three decimal places, always (`fmtMoney(n, 3)`), and a
 * three-decimal figure is the only thing on this screen that could be one. Hours render at
 * one decimal place and heads at none, so this pattern matches money and nothing else.
 */
const MONEY_SHAPE = /\d\.\d{3}(?!\d)/

// ── the read (GET /api/roster-variance) ─────────────────────────────────────

describe('the variance comes from GET /api/roster-variance', () => {
  it('renders the departments the server sent for the period, and only those', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)

    // «التعبئة» exists only in the server's answer and «السقالات» only in
    // `packages/seed-data`. Both directions matter: a fallback that ADDS the seed shows a
    // margin for departments no client declared, and one that DROPS the server's rows
    // hides the department the gate is about.
    expect(await waitFor(() => rowFor(PACKING_AR).row)).toBeTruthy()
    expect(rowFor(LINES_AR).row).toBeTruthy()
    for (const name of PROTOTYPE_ONLY_DEPARTMENTS) {
      expect(
        screen.queryAllByText(name),
        `«${name}» is on screen and the server never sent it — R-10 is reading ROSTER_VARIANCE`,
      ).toHaveLength(0)
    }

    // Every request carries the mandatory period. Without it `varianceQuerySchema` answers
    // 422 and the screen shows nothing at all — so a screen that forgets it is not
    // slightly wrong, it is blank.
    const reads = callsTo('GET', VARIANCE_PATH)
    expect(reads.length, 'R-10 never asked GET /api/roster-variance').toBeGreaterThan(0)
    expect(reads[0]?.query.get('page')).toBe('1')
    expect(reads[0]?.query.get('limit')).toBe('50')
    expect(
      reads.every((call) => PERIOD_SHAPE.test(call.query.get('period') ?? '')),
      'a variance read went out without a yyyy-MM period',
    ).toBe(true)

    // R-10 is a report: `variance.controller.ts` exposes one `GET` and no write at all.
    // A report screen that posts is a report screen that changes the thing it describes.
    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'R-10 sent a write — the variance is read-only (spec §4)',
    ).toHaveLength(0)
  })

  it('offers a period control whose value is the yyyy-MM the API takes', async () => {
    serveVariance()
    mount()

    // `varianceQuerySchema` has no default for `period` and no `.optional()` on it: a
    // request without one is a 422 before the service is ever reached. So the period is not
    // a filter this screen may leave off — it is the question. And the value the control
    // carries has to be the API's own `yyyy-MM`, not the Arabic month name a user reads:
    // «أيار 2026» on the query string matches no `client_roster_declaration.period` and
    // comes back as an empty report rather than an error.
    const control = periodControl()
    fireEvent.change(control, { target: { value: ESTATE_PERIOD } })
    await waitFor(() =>
      expect(
        callsTo('GET', VARIANCE_PATH).map((call) => call.query.get('period')),
        'the period the control carries did not reach the server as yyyy-MM',
      ).toContain(ESTATE_PERIOD),
    )
    expect(PERIOD_SHAPE.test(control.value), 'the control holds something else').toBe(true)
  })

  it('sends the department filter as the department id, never as its Arabic name', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    // The department list is the chosen site's catalogue, so the site comes first.
    await pick(SITE_A1_AR)
    const select = await waitFor(() => departmentSelect(PACKING_AR))
    const option = Array.from(select.options).find((candidate) =>
      (candidate.textContent ?? '').includes(PACKING_AR),
    )
    if (!option) throw new Error('the «القسم» control lost its option between two reads')
    fireEvent.change(select, { target: { value: option.value } })

    // The user picks «التعبئة»; `varianceQuerySchema.department` is an id. A screen that
    // puts the NAME on the query string asks the server for a department that matches no
    // row, and `readVariance` answers an empty set — an empty report that looks like a fact
    // about the business rather than a mistranslation (INV-8: an id is a filter, never a
    // display value).
    await waitFor(() =>
      expect(
        callsTo('GET', VARIANCE_PATH).map((call) => call.query.get('department')),
        'the department filter did not reach the server as its id',
      ).toContain(PACKING),
    )
    expect(
      callsTo('GET', VARIANCE_PATH).map((call) => call.query.get('department')),
      'the department filter was sent as the Arabic name the user read',
    ).not.toContain(PACKING_AR)
  })

  it('re-reads for the period it is asked for, and the numbers follow it', async () => {
    // POSITIVE CONTROL. The case above would pass against a hard-coded 24/39/−15; this one
    // serves the SAME department a corrected declaration for a different month, so a
    // constant passes there and fails here. A period is not decoration on this screen: the
    // same department's declared coverage and rostered hours are different numbers in
    // May and in July (B2 — `KK` is 248 h in May and 208 h in July), and a variance shown
    // under the wrong month is a margin computed against the wrong commitment.
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => expect(cellOf(PACKING_AR, DECLARED_HEADS_COL)).toBe('24'))

    await selectPeriod(CORRECTED_PERIOD)

    await waitFor(() => expect(cellOf(PACKING_AR, DECLARED_HEADS_COL)).toBe('31'))
    expect(cellOf(PACKING_AR, HEAD_GAP_COL), 'the corrected gap is 31 − 39 = −8').toBe('-8')
    expect(cellOf(PACKING_AR, DECLARED_HOURS_COL)).toBe(hoursText(CORRECTED_ROW.declared_seconds))
    expect(
      screen.queryAllByText(hoursText(PACKING_ROW.declared_seconds)),
      'May’s declared hours are still on screen under July',
    ).toHaveLength(0)
    expect(
      screen.queryAllByText(intText(PACKING_ROW.head_gap)),
      'the May gap survived the period change — the numbers are not following the query',
    ).toHaveLength(0)
  })

  it('shows a period nobody declared as empty, not as the seed’s twenty-nine departments', async () => {
    serveVariance()
    mount()
    await selectPeriod(SILENT_PERIOD)

    // A department with nothing on either side is silence, not a zero row (`readVariance`'s
    // own comment), so an untouched month is legitimately empty. The failure this guards is
    // not cosmetic: a demo list rendered over a month nobody declared invites somebody to
    // quote a margin that no declaration and no roster stand behind.
    await waitFor(() =>
      expect(
        tableRowTexts().filter((text) => text.includes(PACKING_AR)),
        'the server returned no variance and the table listed a department anyway',
      ).toHaveLength(0),
    )
    for (const name of PROTOTYPE_ONLY_DEPARTMENTS) {
      expect(
        screen.queryAllByText(name),
        `«${name}» is on screen for an empty period — the seed fallback is still there`,
      ).toHaveLength(0)
    }
    expect(bodyText(), 'the empty period says nothing at all').toMatch(/لا توجد|لا يوجد/)
  })

  it("shows the API's Arabic message when the read is refused, and no fixture behind it", async () => {
    serveVariance()
    serve('GET', VARIANCE_PATH, { status: 403, body: PERMISSION_DENIED })
    mount()

    // `rostering.variance.read` is the permission `VarianceController` requires and the one
    // on R-10's `ScreenDef`. The sidebar keeps the screen out of a department head's menu,
    // but the sidebar is not the security boundary — the API is — and a screen reached by a
    // bookmark must say what the server said. Falling back to `ROSTER_VARIANCE` here would
    // show a commercial margin to exactly the roles the matrix denies it to.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    for (const name of PROTOTYPE_ONLY_DEPARTMENTS) {
      expect(screen.queryAllByText(name)).toHaveLength(0)
    }
  })
})

// ── the sign convention (PD-91, gate.md §3.11) ──────────────────────────────

describe('the gap is DECLARED minus employed, and a negative gap stays negative', () => {
  it('reads 24 declared against 39 employed, and states the gap as −15', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    // gate.md §3 check 11, verbatim: *«R-10 shows 24 declared vs 39 employed for that
    // department»*. Both numbers on one row, because the whole claim of this screen is that
    // the two sides are DIFFERENT PROMISES sitting side by side — a coverage commitment and
    // an employment agreement — and neither is the other's error.
    expect(cellOf(PACKING_AR, DECLARED_HEADS_COL)).toBe('24')
    expect(cellOf(PACKING_AR, EMPLOYED_HEADS_COL)).toBe('39')
    // The headcount is roster coverage for the month, not payroll employment: the old
    // «الرؤوس» / «الموظَّفة» wording read as both.
    expect(document.body.textContent, 'the old headcount wording is still on screen').not.toMatch(/الرؤوس|الموظَّفة/)

    // `24 − 39 = −15` (PD-91). A screen showing `15` says the client declared FIFTEEN MORE
    // heads than the department employs, which is the opposite of what happened, and it is
    // the direction that reads as «we owe them coverage» rather than «we staffed more than
    // they bought». The prototype cannot produce this number at all: its seed builds
    // `employedHeads = declaredHeads − floor(rnd()×6)`, so its head gap is never negative.
    expect(
      cellOf(PACKING_AR, HEAD_GAP_COL),
      'the head gap is not −15 — either the sign is inverted or it is shown as a magnitude',
    ).toBe('-15')
    expect(
      screen.queryAllByText('15'),
      'the gap is on screen as 15 — an absolute value says the opposite of what happened',
    ).toHaveLength(0)
  })

  it('shows both gaps of one row as sent, even when they disagree in sign', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    // The same row: `head_gap = −15` while `seconds_gap = 32,140,800 − 23,587,200 =
    // +8,553,600` (2,376 h). Fewer heads, more hours — the client bought twelve-hour posts
    // from 24 men where the department employs 39 on a 168-hour monthly agreement. The two
    // columns are two different questions and a screen may not derive one's sign from the
    // other's.
    expect(cellOf(PACKING_AR, DECLARED_HOURS_COL)).toBe(hoursText(PACKING_ROW.declared_seconds))
    expect(cellOf(PACKING_AR, ROSTER_HOURS_COL)).toBe(hoursText(PACKING_ROW.roster_seconds))
    expect(cellOf(PACKING_AR, HOURS_GAP_COL)).toBe(hoursText(PACKING_ROW.seconds_gap))
    expect(cellOf(PACKING_AR, HEAD_GAP_COL)).toBe('-15')

    // And the mirror image, so neither sign can be a constant: «التغليف» declares MORE
    // heads (+8) on six-hour posts than the department employs on twelve-hour rosters, and
    // therefore buys FEWER hours (−2,604.0).
    expect(cellOf(WRAP_AR, HEAD_GAP_COL)).toBe('8')
    expect(cellOf(WRAP_AR, HOURS_GAP_COL)).toBe(hoursText(WRAP_ROW.seconds_gap))
  })

  it('shows a department nobody declared with a negative head gap too', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(LINES_AR))

    // `0 − 2` heads and `0 − 1,209,600` seconds — the orientation
    // `gates/p2/roster-variance-hours.spec.ts` fixes and PD-91 settled. A department the
    // client never declared and that payroll staffs anyway is a real, common state: it is
    // work being done outside the coverage commitment, and it is the half of the margin
    // that costs money rather than earning it.
    expect(cellOf(LINES_AR, DECLARED_HEADS_COL)).toBe('0')
    expect(cellOf(LINES_AR, EMPLOYED_HEADS_COL)).toBe('2')
    expect(cellOf(LINES_AR, HEAD_GAP_COL)).toBe('-2')
    expect(cellOf(LINES_AR, HOURS_GAP_COL)).toBe(hoursText(LINES_ROW.seconds_gap))
    expect(hoursText(LINES_ROW.seconds_gap), 'the fixture itself must be the negative case').toBe(
      '-336.0',
    )
  })

  it('renders a gap of zero as zero, not as an empty cell', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(NIGHT_AR))

    // «التشغيل الليلي» declares nine heads and employs nine. A blank, a dash or «مطابق»
    // there is not a tidier zero — it is an unanswered question, and on a report whose
    // whole subject is the difference between two sides, «no gap» and «not computed» must
    // not look the same. The hours still differ, which is exactly why the head gap being
    // zero is information rather than noise.
    expect(cellOf(NIGHT_AR, HEAD_GAP_COL)).toBe('0')
    expect(cellOf(NIGHT_AR, HOURS_GAP_COL)).toBe(hoursText(NIGHT_ROW.seconds_gap))
  })

  it('names the codes the declaration could not map, on the row they came from', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(NIGHT_AR))

    // `unmapped_codes` is the reason a person is reading this at all (the import's own
    // preview leads with them, `declaration.ts`). A declared side carrying codes that map
    // onto no internal pattern is INCOMPLETE, so the gap on that row is not yet the margin
    // — and a screen that prints the gap without saying so states a number that is quietly
    // provisional. R-9 is where they get mapped; R-10 is where somebody notices.
    const night = rowFor(NIGHT_AR).row
    for (const code of NIGHT_ROW.unmapped_codes) {
      expect(
        within(night).queryAllByText(new RegExp(code)).length,
        `«${code}» is unmapped on this row and the screen does not say so`,
      ).toBeGreaterThan(0)
    }

    // And not on the rows where every code mapped — an unmapped-codes marker that shows
    // everywhere marks nothing.
    const packing = rowFor(PACKING_AR).row
    for (const code of NIGHT_ROW.unmapped_codes) {
      expect(
        within(packing).queryAllByText(new RegExp(code)),
        `«${code}» is shown on a row whose declared codes all mapped`,
      ).toHaveLength(0)
    }
  })
})

// ── seconds on the wire, hours on the screen ────────────────────────────────

describe('durations are integer seconds on the wire and hours on the screen', () => {
  it('renders every duration as hours, and never the second count itself', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(GUARD_AR))

    // `declared_seconds` and `roster_seconds` are INTEGER SECONDS (CONVENTIONS §3,
    // PRD-INV-5) and they are bare integers on `VarianceRow` — not the `{seconds: n}`
    // wrapper `GET /required-hours` and `/roster-hours` answer with. The screen divides by
    // 3600 and renders through `<Num kind="hours">`: one decimal, grouped, LTR inside the
    // Arabic page (DS-11 / DS-51).
    expect(cellOf(GUARD_AR, DECLARED_HOURS_COL)).toBe(hoursText(GUARD_ROW.declared_seconds))
    expect(cellOf(GUARD_AR, DECLARED_HOURS_COL), '4 heads × 6 h × 31 d = 744 h').toBe('744.0')

    // A department staffed by nobody has zero rostered seconds, and zero hours is a real
    // reading of a real month — not a missing value.
    expect(cellOf(GUARD_AR, ROSTER_HOURS_COL)).toBe('0.0')

    // Raw seconds on screen would be a number two orders of magnitude off anything a
    // person reads a roster in, and it would still look like a plausible figure.
    const text = bodyText()
    for (const seconds of [PACKING_ROW.declared_seconds, PACKING_ROW.roster_seconds]) {
      expect(text, 'a raw second count is on screen instead of hours').not.toContain(
        intText(seconds),
      )
      expect(text, 'a raw second count is on screen instead of hours').not.toContain(
        String(seconds),
      )
    }
  })
})

// ── the priced column is phase 7's ──────────────────────────────────────────

describe('the priced column is phase 7, disabled and empty', () => {
  it('keeps the column, marks it disabled, and says which phase fills it', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    // Spec §5's R-10 row: «the priced column disabled with a phase-7 hint». The column
    // STAYS — removing it would hide the fact that the margin is the point of this report
    // and that it is coming — but it must read as locked at a glance rather than as an
    // error on attempt (DS-33, DS-59). A column has no native disabled state to inherit,
    // so the marker is `aria-disabled` on the header, which `DataTable`'s `header` slot can
    // carry without touching the primitive.
    const columns = pricedColumns()
    expect(
      columns.length,
      'the priced column is gone — phase 7 is coming and the report says where it lands',
    ).toBeGreaterThan(0)

    for (const { table, index } of columns) {
      const head = table.querySelectorAll('thead th')[index]
      expect(head, 'the priced column has no header').toBeTruthy()
      const marked =
        head?.getAttribute('aria-disabled') === 'true' ||
        head?.querySelector('[aria-disabled="true"]') !== null
      expect(marked, 'the priced column is not marked disabled for anyone who cannot see it').toBe(
        true,
      )

      // The hint belongs beside the column, not in a page footer somebody scrolls past.
      const card = table.closest('section.card') ?? table
      expect(
        (card.textContent ?? '').replace(/\s+/g, ' '),
        'the priced column does not say which phase fills it',
      ).toMatch(/المرحلة (السابعة|7)/)
    }
  })

  it('states no price anywhere — not in a cell, not in a tile, not as an ordering', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    // The response has NO `priced` field and `variance.ts` says in its own header that it
    // never will in this phase. So every price on this screen today is one the browser
    // invented: `ROSTER_VARIANCE` multiplies its own synthetic hour gap by 3.4, and the
    // page prints that in a column, in a «صافي الأثر المسعّر» tile, and in three chips
    // inside the `BR-24` callout. A disabled column quietly showing a locally-computed
    // number is worse than no column — it is a margin figure with a plausible provenance
    // and no price list behind it, and the first report that touches it will read it as
    // real.
    const cells = pricedCells()
    expect(cells.length, 'the priced column has no cells to check').toBeGreaterThan(0)
    for (const text of textsOf(cells)) {
      expect(text, `the disabled priced column is showing «${text}»`).not.toMatch(/\d/)
    }

    // `<Num kind="money">` renders three decimals, always. Nothing else on this screen
    // does: hours carry one and heads carry none. So a three-decimal figure anywhere is a
    // price, wherever it is rendered.
    expect(
      bodyText(),
      'a money figure is on screen and the API sent no money — it was computed here',
    ).not.toMatch(MONEY_SHAPE)

    // And it may not be the ordering either. Sorting by a column that has no values is
    // sorting by nothing, and the prototype's sort control DEFAULTS to «الأثر المسعّر» —
    // so the first arrangement a reader sees would be one no data on screen explains.
    expect(
      screen.queryAllByRole('option', { name: PRICED_COL }),
      'the disabled priced column is still offered as a sort key',
    ).toHaveLength(0)
  })
})

// ── the aggregates (INV-9) ──────────────────────────────────────────────────

describe('the aggregates are the server’s, over the whole filtered set', () => {
  it('states the totals and the count the server computed, not the sums of its page', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    // `readVariance` returns the WHOLE filtered set and `VarianceController.list` computes
    // `total_row_count` and `totals` over all of it BEFORE slicing `rows` to the page
    // (CONVENTIONS §4, INV-9). Fifty-seven departments have a variance this month; fifty
    // are on the page. The moment the browser sums what it is holding, the total stops
    // being about the estate and starts being about the scroll position — and that gap is
    // how a SUBTOTAL over a filtered range hid 42,368.42 JOD (PRD-INV-9, case L2).
    expect(ESTATE, 'the fixture must be larger than one page for this to mean anything').toHaveLength(
      ESTATE_ROW_COUNT,
    )

    const stated = bodyText()
    expect(stated, 'R-10 does not state how many departments the server counted').toMatch(
      new RegExp(`(محسوب عن|الإجمالي عن) ${ESTATE_ROW_COUNT} `),
    )

    for (const [label, value] of [
      ['declared heads', intText(SET_TOTALS.declaredHeads)],
      ['employed heads', intText(SET_TOTALS.employedHeads)],
      ['head gap', intText(SET_TOTALS.headGap)],
      ['declared hours', SET_TOTALS.declaredHours],
      ['roster hours', SET_TOTALS.rosterHours],
      ['hours gap', SET_TOTALS.gapHours],
    ] as const) {
      expect(
        screen.queryAllByText(value).length,
        `the ${label} total the server computed over ${ESTATE_ROW_COUNT} departments (${value}) ` +
          'is not on screen',
      ).toBeGreaterThan(0)
    }

    // The paired control: these are what a browser summing its own 50 rows would print.
    // Every one of them differs from the server's answer by the seven departments that fell
    // off the page, and none of them is any row's own value — so if one is on screen, the
    // number was computed here.
    for (const [label, value] of [
      ['declared heads', intText(PAGE_SUMS.declaredHeads)],
      ['employed heads', intText(PAGE_SUMS.employedHeads)],
      ['head gap', intText(PAGE_SUMS.headGap)],
      ['declared hours', PAGE_SUMS.declaredHours],
      ['roster hours', PAGE_SUMS.rosterHours],
      ['hours gap', PAGE_SUMS.gapHours],
    ] as const) {
      expect(
        screen.queryAllByText(value),
        `the ${label} total (${value}) is the sum of the ${DEFAULT_PAGE_SIZE} rows on the page, ` +
          `not the ${ESTATE_ROW_COUNT} the server counted`,
      ).toHaveLength(0)
    }
  })

  it('restates the aggregates over the narrowed set when one department is chosen', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))
    expect(bodyText()).toMatch(new RegExp(`(محسوب عن|الإجمالي عن) ${ESTATE_ROW_COUNT} `))

    // The department list is the chosen site's catalogue, so the site comes first.
    await pick(SITE_A1_AR)
    const select = await waitFor(() => departmentSelect(PACKING_AR))
    const option = Array.from(select.options).find((candidate) =>
      (candidate.textContent ?? '').includes(PACKING_AR),
    )
    if (!option) throw new Error('the «القسم» control lost its option between two reads')
    fireEvent.change(select, { target: { value: option.value } })

    // The gate walk narrows to one department and reads its numbers. The aggregates must
    // narrow with it, because the server recomputes them over the FILTERED set — and this
    // is the case the prototype gets structurally wrong: its four KPI tiles reduce over the
    // whole `ROSTER_VARIANCE` array and never look at the filter at all, so today the
    // headline numbers stay put while the table underneath them changes.
    await waitFor(() =>
      expect(bodyText(), 'the count still describes the whole estate').toMatch(
        /(محسوب عن|الإجمالي عن) 1 /,
      ),
    )
    expect(
      screen.queryAllByText(intText(SET_TOTALS.headGap)),
      'the head-gap total still counts departments the server excluded from the answer',
    ).toHaveLength(0)
    expect(
      screen.queryAllByText(intText(SET_TOTALS.declaredHeads)),
      'the declared-heads total still counts departments the server excluded from the answer',
    ).toHaveLength(0)
    expect(screen.getAllByText(hoursText(PACKING_ROW.seconds_gap)).length).toBeGreaterThan(0)
  })
})

// ── the scope: client → site → department → period ─────────────────────────

describe('the scope is one client at a time, and a site names its departments', () => {
  // A department belongs to one site and a site to one client (migration 0101), so the
  // variance is narrowed by client and site on the server, on BOTH sides alike. Without it a
  // month's report adds two clients' coverage commitments into one headline number, and two
  // sites' «الحراسة» print as two identical-looking lines.

  const readsOf = () => callsTo('GET', VARIANCE_PATH)
  const guardRows = () => tableRowTexts().filter((text) => text.includes(GUARD_AR))

  it('reads the first client by default, never the whole estate', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    expect(
      readsOf().map((call) => call.query.get('client')),
      'a variance read went out with no client — its totals would add two clients together',
    ).toEqual(readsOf().map(() => CLIENT_A))
    expect(
      tableRowTexts().some((text) => text.includes(SITE_B1_AR) || text.includes(SITE_B2_AR)),
      'client B’s rows are on client A’s report',
    ).toBe(false)
  })

  it('shows only the new client’s variances after a switch, and none of the old one’s while it loads', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    serveVariance({ hold: (req) => (req.query.get('client') === CLIENT_B ? held : undefined) })
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    await pick(CLIENT_B_AR)
    await waitFor(() =>
      expect(readsOf().some((call) => call.query.get('client') === CLIENT_B)).toBe(true),
    )
    // Client B's answer is still in flight. Client A's rows kept as a placeholder would sit
    // under client B's name — the mixing this whole describe exists to forbid.
    expect(
      tableRowTexts().some((text) => text.includes(PACKING_AR)),
      'client A’s التعبئة is still on screen under client B',
    ).toBe(false)
    expect(bodyText(), 'client A’s totals are still on screen under client B').not.toContain(
      intText(SET_TOTALS.declaredHeads),
    )

    release()
    await waitFor(() => expect(guardRows()).toHaveLength(2))
    expect(tableRowTexts().some((text) => text.includes(PACKING_AR))).toBe(false)
    // 7 + 13 declared: client B's own total, and nothing of client A's 587.
    expect(screen.getAllByText('20').length).toBeGreaterThan(0)
  })

  it('prints each same-named department with its site, and narrows to one site when asked', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await pick(CLIENT_B_AR)
    await waitFor(() => expect(guardRows()).toHaveLength(2))

    const north = guardRows().find((text) => text.includes(SITE_B1_AR))
    const south = guardRows().find((text) => text.includes(SITE_B2_AR))
    expect(north, 'the north «الحراسة» does not say which site it is').toBeDefined()
    expect(south, 'the south «الحراسة» does not say which site it is').toBeDefined()
    expect(north).toContain(hoursText(NORTH_GUARD_ROW.declared_seconds))
    expect(south).toContain(hoursText(SOUTH_GUARD_ROW.declared_seconds))

    await pick(SITE_B2_AR)
    await waitFor(() =>
      expect(
        readsOf().some((call) => call.query.get('site') === SITE_B2 && call.query.get('client') === CLIENT_B),
        'the site did not reach the server as its id',
      ).toBe(true),
    )
    await waitFor(() => expect(guardRows()).toHaveLength(1))
    expect(guardRows()[0]).toContain(hoursText(SOUTH_GUARD_ROW.declared_seconds))
    expect(
      tableRowTexts().some((text) => text.includes(hoursText(NORTH_GUARD_ROW.declared_seconds))),
      'the other site’s «الحراسة» survived the narrowing',
    ).toBe(false)
  })

  it('lists the chosen site’s departments, and clears site and department when the client changes', async () => {
    serveVariance()
    mount()
    await selectPeriod(ESTATE_PERIOD)
    await waitFor(() => rowFor(PACKING_AR))

    const departmentControl = () => selectOffering('كل الأقسام')
    expect(departmentControl().disabled, 'a department is picked within a site, so it waits for one').toBe(true)

    await pick(SITE_A1_AR)
    await waitFor(() => expect(departmentControl().disabled).toBe(false))
    // The site's catalogue, not the rows of the page on screen: client B's departments never
    // appear, and a department stays offered after it is chosen.
    const offered = () => Array.from(departmentControl().options).map((o) => o.value)
    await waitFor(() => expect(offered()).toContain(PACKING))
    expect(offered()).not.toContain(NORTH_GUARD)
    fireEvent.change(departmentControl(), { target: { value: PACKING } })
    await waitFor(() => expect(readsOf().at(-1)?.query.get('department')).toBe(PACKING))
    expect(offered(), 'choosing a department emptied the list of the others').toContain(GUARD)

    await pick(CLIENT_B_AR)
    await waitFor(() => expect(readsOf().at(-1)?.query.get('client')).toBe(CLIENT_B))
    const last = readsOf().at(-1)
    expect(last?.query.get('site'), 'client A’s site was carried into client B').toBeNull()
    expect(last?.query.get('department'), 'client A’s department was carried into client B').toBeNull()
  })
})
