import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoundaryRole, DayKind, PatternDayRow, PatternRow, PeriodKind } from '@tajwal/contracts'
import R04YearlyPlan from '../../src/pages/roster/R04YearlyPlan'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-4 «الخطة السنوية» against the real API (spec §4, §5 and README §6).
 *
 * This file automates `gate.md` §3 check 1 — the most specific manual check in phase 2,
 * and the only one that names numbers:
 *
 *   > **R-4**: open Phosphate A1; day 1 is leftmost and days ascend rightwards while the
 *   > page, sidebar and the name column stay RTL; boundary Sundays show as half-cells
 *   > reading `6`; the month strip reads 168 · 168 · 198 · 192 · 198 · 168 · 168 · 186 ·
 *   > 192 · 204 · 174 · 168 for 2026.
 *
 * Three claims, three groups of cases below, plus the two endpoints §5 gives R-4 that the
 * gate walk does not exercise (the pattern list it picks a plan from, and *generate
 * slices*).
 *
 * ── the golden numbers ──────────────────────────────────────────────────────
 *
 * Those twelve numbers are **A1's own**, off the customer's `Roster` sheet, and they are
 * READ FROM the committed corpus fixture rather than typed into this file:
 * `api/test/fixtures/p2/phosphate-roster-2026.json`, whose `patterns.A1.monthly_hours_2026`
 * is the vector `gate.md` quotes and whose sha256 `b3-phosphate-403-day-plan.spec.ts`
 * asserts. The fixture module states the reason in its own words and it is binding here
 * too: *a golden number that can be edited to match an implementation is not a golden
 * number.* Retyping the twelve into this file would put a second, editable copy beside the
 * committed one, and the first time the two disagreed the spec would be the one that moved.
 *
 * The JSON is read the way `api/test/fixtures/p2/index.ts` reads it — `readFileSync` +
 * `JSON.parse` — rather than imported through that module, for two reasons that both
 * matter: the module is an API-side test fixture that pulls in `api/test/setup.ts`'s
 * `ownerPool` and the p0/p1 seed builders, which would drag a Postgres pool into a jsdom
 * page spec; and `app/tsconfig.app.json` sets no `resolveJsonModule`, so a bare
 * `import … from '…json'` would not compile. Reading the file keeps the numbers, the
 * dates, the 403-day range and the 58 boundary Sundays all sourced from the one artefact
 * the API gate is measured against.
 *
 * Everything else this file needs is DERIVED from that vector rather than stated: the
 * `pattern_day` payload (a `0` is a rest day, anything else a work day), which dates are
 * boundary days (`patterns.A1.six_hour_days`), the fourteen months the plan touches, the
 * per-month totals of the 2027 tail, and A2's contrasting shape.
 *
 * ── the screen today ────────────────────────────────────────────────────────
 *
 * R-4 is approved UI (PD-6): it is wired in place, never rewritten. Today it calls
 * `yearlyPlanDays(patternCode, '2025-10-01', 403)` from `packages/seed-data` — a plan
 * SYNTHESISED by `i % cycle.length` over a four-on/four-off array that is not the
 * Phosphate cycle, starting fifteen months before the corpus does. Its 2026 months read
 * 162 · 132 · 168 · 168 · 162 · 144 · 156 · 168 · 168 · 168 · 36 and no December at all.
 * Every assertion below fails against that, and that is the point.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R04YearlyPlan.tsx`.
 *
 * ── five choices worth stating once (a01.spec.tsx's, and binding here) ──────
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is not installed, and
 *   `app/test/api-client.spec.ts` plus the sixteen landed page specs already share a
 *   working fetch-stub pattern. One convention beats two. Each reply is built INSIDE the
 *   mock so every call gets a fresh `Response` — a body stream can be consumed once, and
 *   the plan strip and the month table read the same query.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of the
 *   gate. A spec that cannot compile is not a red test, it is a broken build. So the PAGE
 *   is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, read off the landed controllers.
 *   `PatternRow` and `PatternDayRow` come from `@tajwal/contracts` rather than being
 *   retyped. `GET /patterns` and `GET /patterns/{id}/days` answer in the
 *   `{rows, total_row_count, totals}` envelope their controller builds
 *   (`pattern.controller.ts`) — three phase-2 specs read a phase-2 body flat and it cost a
 *   day (PD-94). `POST /patterns/{id}/slices` does NOT: `PatternSliceController.slices`
 *   returns `Promise<PatternRow[]>`, a bare array, and this stub returns a bare array.
 *   `GET /patterns` without `period` answers `422 PatternScopeRequired` with
 *   `pattern-support.ts`'s Arabic message verbatim, and filters on `period_start = period
 *   || '-01'` because that is the `WHERE` clause `pattern.service.ts` actually runs. A
 *   LISTED row's `period_seconds`, `work_days`, `rest_days` and `boundary_split_days` are
 *   then the QUERIED MONTH's, not the plan's: `LIST_AGGREGATE_JOIN` sums `pattern_day` over
 *   `monthWindow(period)`, and `GET /patterns/{id}` — which joins
 *   `WHOLE_PATTERN_AGGREGATE_JOIN` instead — is the route that answers with the whole year.
 *   `GET /patterns/{id}/days` treats `to` as EXCLUSIVE (`date < $n::date`), which is not a
 *   detail: a wiring that asks `to=2027-02-07` for a plan that ends on 2027-02-07 loses
 *   the last day of the year and never sees it happen. The stub honours the half-open
 *   bound, so the case below fails on the missing day rather than on the query string.
 *
 *   No case asks for a REASON on R-4's one write, and that is deliberate. `sliceSchema`
 *   (`packages/contracts/src/rostering/pattern.ts`) is `{ months: string[] }` and nothing
 *   else; `PatternSliceController` builds its `WriteContext` with `writeContextFrom(req)`
 *   and passes `ctx.reason ?? null` — an undefined it never asks for. `rostering.pattern.write`
 *   is not a sensitive permission. Asserting a reason prompt here would send the wiring
 *   lane to build a field the Zod schema strips and the audit row stores as null. For the
 *   same reason no case asserts a preview-before-confirm: the slice controller's own
 *   comment settles it — the response IS the result, and there is nothing to preview that
 *   the yearly plan's days did not already settle.
 *
 *   Nothing here is computed from the wall clock. Unlike A-1's contract chain, every date
 *   R-4 shows is fixed by the corpus: the Phosphate plan runs 2026-01-01 → 2027-02-07 and
 *   those are the dates the seed generates and the fixture holds. A date derived from
 *   `new Date()` would be a date the server has no row for.
 *
 * ── money, hours and seconds ────────────────────────────────────────────────
 *
 * `pattern_day.seconds` is an INTEGER SECONDS column (CONVENTIONS §3, PRD-INV-5). The
 * fixture's cells are 0 / 21,600 / 43,200, and the screen must render 0 / 6 / 12. Nothing
 * in this file parses a money string, because R-4 shows no money at all; what it does
 * assert is the mirror of that rule — the seconds the API sent are never put on screen raw.
 *
 * ── new surface this file names ─────────────────────────────────────────────
 *
 * Where an assertion needs a handle the approved layout does not already give, the name is
 * stated here and IS part of the specification the wiring lane builds to:
 *
 *   «توليد الشرائح الشهرية» opens the slice action. The prototype has no such control —
 *   §5's R-4 row asks for *generate slices* and §4 gives it `POST /patterns/{id}/slices`.
 *
 *   Each day cell of the «الخطة الكاملة» strip carries a `title` naming its own date as
 *   `dd/MM/yyyy`. The prototype already does this; it becomes part of the spec because on
 *   a 20 px cell a tooltip is the only thing a user — or a test — can ask "which day is
 *   this?" and get an answer from.
 *
 *   A boundary day's cell is drawn at a DIFFERENT SIZE from a whole day's — that is what
 *   «half-cell» means in `gate.md` §3.1 and `spec.md` §5. A corner flag, a badge or a
 *   different colour does not satisfy it: those all say "something about this day", and
 *   the thing being said is specifically that the day is worth HALF a shift. The
 *   prototype draws a 6-hour Sunday and a 12-hour Monday as the same `w-5 h-5` box with a
 *   blue triangle in the corner of one of them, and the case below fails on exactly that.
 *
 *   The per-month total renders through `.num`, inside the element that names the month.
 *   DS-11 / DS-51 already require every number on screen to be monospace and LTR-isolated,
 *   and `.num` is what carries that; the strip's totals are the numbers `gate.md` §3.1
 *   reads out loud, so they are held to it.
 *
 *   The plan picker — the «الخطط السنوية المتاحة» card the approved layout already has —
 *   lists YEARLY PLANS only.
 *
 * ── the two controls, and what each is for ──────────────────────────────────
 *
 * POSITIVE CONTROL: *«the month strip reads A1's twelve numbers»* is a case that a page
 * with `const A1_2026 = [168, 168, 198, …]` written into it would pass. It is here because
 * it is the gate's own sentence and it has to be checked. It is PAIRED with two cases that
 * such a page fails: A2's strip — same plan length, same 2,436 h a year, five months
 * distributed differently — and a case that serves A1's own days with ONE March day
 * zeroed and requires March to read 186 instead of 198. A table keyed by month survives
 * the first and dies on either of the other two.
 *
 * ANTI-TAUTOLOGY: several cases would pass against a component that rendered nothing at
 * all if they only asserted absences, so each group carries one positive count —
 * `dayCells()` is exactly 403 long, the strip names all fourteen months, the picker offers
 * exactly two plans. `expect(…).toHaveLength(0)` never stands alone in this file.
 *
 * ── what was found wrong while writing this ─────────────────────────────────
 *
 * Recorded rather than worked around, in the words of `gate.md` §2a's own preamble:
 *
 *   The brief and README §6 give R-4 `GET /patterns?period_kind=yearly_plan`. There is no
 *   such parameter. `listPatternsQuerySchema` is `{site?, department?, period, person?,
 *   include_retired}`, `period` is MANDATORY as a `yyyy-MM` string, and
 *   `PatternService.list` filters `WHERE rp.period_start = $1::date`. A yearly plan is
 *   therefore reachable only by asking for the month it STARTS in, and `period_kind` is
 *   not a filter the server knows. The cases below assert the OBSERVABLE content of that
 *   clause — R-4 sends a `period` (BR-14), and a `monthly_slice` row that comes back in
 *   the same answer is not offered as a plan — which holds whether the wiring filters on
 *   the client or the API lane later adds the parameter.
 *
 *   `spec.md` §5 sources R-4's month strip from *"`/patterns?period=` totals"*.
 *   `PatternService.list` returns `totals: {}` — always, unconditionally. There is no
 *   month strip in that field. The strip is therefore asserted as a sum over the days
 *   `GET /patterns/{id}/days` returned, which is also the only reading that survives the
 *   third control below.
 *
 *   `spec.md` §5 calls that strip «per-month المطلوب». It is not. المطلوب is PH-exclusive
 *   (PRD-INV-22) and lives behind `GET /required-hours`, which is not one of R-4's
 *   endpoints; a sum of `pattern_day.seconds` is `roster_hours`. The two coincide on this
 *   fixture only because the Phosphate `Roster` sheet marks no public holiday. No case
 *   below asserts the strip's LABEL, because asserting against the spec's own word is a
 *   decision for the orchestrator, not for a test.
 */

// ── the corpus ──────────────────────────────────────────────────────────────

type CorpusPattern = {
  name_ar: string
  seconds: number[]
  monthly_hours_2026: number[]
  monthly_seconds_2026: number[]
  six_hour_days: string[]
  six_hour_day_count: number
  total_seconds: number
}

type Corpus = {
  source: { workbook: string; workbook_sha256: string; sheet: string }
  range: { from: string; to: string; days: number; sundays: number }
  dates: string[]
  patterns: Record<string, CorpusPattern>
}

const CORPUS_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../api/test/fixtures/p2/phosphate-roster-2026.json',
)
const CORPUS = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus

function corpusPattern(code: string): CorpusPattern {
  const found = CORPUS.patterns[code]
  if (!found) throw new Error(`the corpus fixture holds no pattern «${code}»`)
  return found
}

const A1 = corpusPattern('A1')
const A2 = corpusPattern('A2')

/** The full shift, in seconds — the largest cell the sheet holds. 43,200 = 12 h. */
const NOMINAL_SECONDS = Math.max(...A1.seconds)
/**
 * The boundary half, in seconds — READ off A1's first boundary Sunday, not computed as half
 * of the nominal. Same rule as the twelve months: 21,600 is a number the corpus holds, and
 * `NOMINAL_SECONDS / 2` is a number this file would keep producing after the fixture had
 * stopped agreeing with it. The first boundary case checks the two against each other.
 */
const HALF_SECONDS = A1.seconds[CORPUS.dates.indexOf(A1.six_hour_days[0] ?? '')] ?? 0

/** '2026-01' … '2027-02' — the fourteen months 403 consecutive days touch. */
const PLAN_MONTHS = Array.from(new Set(CORPUS.dates.map((date) => date.slice(0, 7))))

/** Hours per calendar month for one corpus pattern, summed off its own seconds vector. */
function monthlyHours(pattern: CorpusPattern): Map<string, number> {
  const seconds = new Map<string, number>()
  CORPUS.dates.forEach((date, index) => {
    const key = date.slice(0, 7)
    seconds.set(key, (seconds.get(key) ?? 0) + (pattern.seconds[index] ?? 0))
  })
  return new Map(Array.from(seconds, ([key, value]) => [key, value / 3600]))
}

const A1_MONTHS = monthlyHours(A1)
const A2_MONTHS = monthlyHours(A2)

/**
 * The twelve Arabic month names the app renders (`src/lib/format.ts`'s `MONTHS_AR`),
 * written out here rather than imported for a01's reason: an expectation stated with the
 * code under test agrees with itself no matter what either of them does.
 */
const MONTHS_AR = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
]

const monthLabel = (period: string) => MONTHS_AR[Number(period.slice(5, 7)) - 1] ?? period
const yearOf = (period: string) => period.slice(0, 4)

// ── the fixture the server answers with ─────────────────────────────────────

const LEGAL_ENTITY = 'TAJWAL'
const JPMC_SITE = '01JSITE00000000000000JPMC'
const MINING_DEPT = '01JDEPT000000000000MINING'
const PHOSPHATE_CYCLE = '01JCYCLE0000000000PHOS014'
const MORNING_SHIFT = '01JSHIFT000000000000D1200'
const EVENING_SHIFT = '01JSHIFT000000000000N1800'

const A1_PLAN_ID = '01JPATTERN000000PHOSA1YR1'
const A2_PLAN_ID = '01JPATTERN000000PHOSA2YR1'

/** `PatternDayRow` as `PatternController.days` sends it, built from the corpus vector. */
function daysOf(patternId: string, pattern: CorpusPattern, shiftTypeId: string): PatternDayRow[] {
  const boundaries = new Set(pattern.six_hour_days)
  return CORPUS.dates.map((date, index) => {
    const seconds = pattern.seconds[index] ?? 0
    const split = boundaries.has(date)
    const previous = index > 0 ? pattern.seconds[index - 1] ?? 0 : 0
    const dayKind: DayKind = seconds === 0 ? 'rest' : 'work'
    // `generator/boundary.ts`: the ENTRY day of a work block is the crew arriving
    // (`incoming`), the day AFTER the block ends is the crew leaving (`outgoing`). Both
    // are 21,600 s on a 06:00–18:00 @ 12:00 shift, and the block closes at
    // 6 + 6×12 + 6 = 84 h either way — which is why A1 and A2 total the same year.
    const role: BoundaryRole | null = split ? (previous > 0 ? 'outgoing' : 'incoming') : null
    return {
      roster_pattern_id: patternId,
      date,
      day_kind: dayKind,
      seconds,
      shift_type_id: seconds === 0 ? null : shiftTypeId,
      boundary_split: split,
      boundary_role: role,
    }
  })
}

const A1_DAYS = daysOf(A1_PLAN_ID, A1, MORNING_SHIFT)
const A2_DAYS = daysOf(A2_PLAN_ID, A2, EVENING_SHIFT)

/**
 * The pattern row a yearly plan is. Its aggregates here are the WHOLE plan's — which is what
 * `GET /patterns/{id}` sends (`readScopedPatternRowOrThrow` joins
 * `WHOLE_PATTERN_AGGREGATE_JOIN`). The LIST re-scopes them to the queried month; see
 * `withMonthAggregates`.
 */
function planRow(id: string, code: string, pattern: CorpusPattern, days: PatternDayRow[]): PatternRow {
  return {
    id,
    legal_entity_id: LEGAL_ENTITY,
    scope_site_id: JPMC_SITE,
    scope_department_id: MINING_DEPT,
    code,
    name_ar: pattern.name_ar,
    name_en: null,
    period_kind: 'yearly_plan' as PeriodKind,
    period_start: CORPUS.range.from,
    period_end: CORPUS.range.to,
    generated_from_cycle_id: PHOSPHATE_CYCLE,
    generator_version: 1,
    crew_offset: 0,
    sliced_from_pattern_id: null,
    // GENERATED in the database from `generated_from_cycle_id IS NULL`.
    authored: false,
    person_id: null,
    dedup_of_pattern_id: null,
    period_seconds: pattern.total_seconds,
    work_days: days.filter((day) => day.day_kind === 'work').length,
    rest_days: days.filter((day) => day.day_kind === 'rest').length,
    boundary_split_days: days.filter((day) => day.boundary_split).length,
    retired_at: null,
    created_by: 'generator',
    created_at: '2026-01-01T05:00:00.000Z',
  }
}

const A1_PLAN = planRow(A1_PLAN_ID, 'A1', A1, A1_DAYS)
const A2_PLAN = planRow(A2_PLAN_ID, 'A2', A2, A2_DAYS)

/**
 * A listed row's aggregates, over the QUERIED MONTH rather than over the pattern.
 * `LIST_AGGREGATE_JOIN` (`pattern.service.ts`) sums `pattern_day` for
 * `date >= $2 AND date < $3` — the `monthWindow` of the `period` that was asked for — so a
 * yearly plan listed for 2026-01 reports JANUARY's 168 h and never the year's 2,436. That
 * is one more reason `spec.md` §5's «/patterns totals» cannot be the month strip: the list
 * knows one month at a time, and it is the month the caller already named.
 */
function withMonthAggregates(row: PatternRow, period: string): PatternRow {
  const inMonth = (days[row.id] ?? []).filter((day) => day.date.startsWith(period))
  return {
    ...row,
    period_seconds: inMonth.reduce((sum, day) => sum + day.seconds, 0),
    work_days: inMonth.filter((day) => day.day_kind === 'work').length,
    rest_days: inMonth.filter((day) => day.day_kind === 'rest').length,
    boundary_split_days: inMonth.filter((day) => day.boundary_split).length,
  }
}

/** The calendar last day of a `yyyy-MM`, the way `generator/slices.ts` computes it. */
function lastDayOfMonth(period: string): string {
  const year = Number(period.slice(0, 4))
  const month = Number(period.slice(5, 7))
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${period}-${String(last).padStart(2, '0')}`
}

/**
 * A monthly slice, exactly as `insertSlice` writes one: the SAME `code` and the SAME
 * `name_ar` as the yearly plan it was cut from, `period_kind = 'monthly_slice'`,
 * `sliced_from_pattern_id` pointing back. PD-84 is precisely that a yearly plan and its own
 * January slice share a `period_start` and a name and are still two different patterns —
 * which is why R-4 cannot tell them apart by anything a user reads, and must not try.
 */
function sliceRow(yearly: PatternRow, days: PatternDayRow[], period: string): PatternRow {
  const inMonth = days.filter((day) => day.date.startsWith(period))
  return {
    ...yearly,
    id: `01JSLICE00000000${yearly.code}${period.replace('-', '')}`,
    period_kind: 'monthly_slice' as PeriodKind,
    period_start: `${period}-01`,
    period_end: lastDayOfMonth(period),
    sliced_from_pattern_id: yearly.id,
    period_seconds: inMonth.reduce((sum, day) => sum + day.seconds, 0),
    work_days: inMonth.filter((day) => day.day_kind === 'work').length,
    rest_days: inMonth.filter((day) => day.day_kind === 'rest').length,
    boundary_split_days: inMonth.filter((day) => day.boundary_split).length,
  }
}

/**
 * The January slice already exists when R-4 loads — the seed cuts monthly slices for 2026
 * (spec §6). It shares `period_start` with the yearly plan, so `GET /patterns?period=2026-01`
 * returns BOTH, and a screen that renders the server's answer as its plan list offers the
 * user a one-month "yearly plan".
 */
const SEEDED_SLICE = sliceRow(A1_PLAN, A1_DAYS, PLAN_MONTHS[0] ?? '2026-01')

const SEEDED_PATTERNS: PatternRow[] = [A1_PLAN, A2_PLAN, SEEDED_SLICE]

const DAYS_BY_PATTERN: Record<string, PatternDayRow[]> = {
  [A1_PLAN_ID]: A1_DAYS,
  [A2_PLAN_ID]: A2_DAYS,
  [SEEDED_SLICE.id]: A1_DAYS.filter((day) => day.date.startsWith(SEEDED_SLICE.period_start.slice(0, 7))),
}

/** In `packages/seed-data`'s `PATTERNS` and in nothing the server sends — the fallback detector. */
const PROTOTYPE_ONLY_PATTERNS = [
  'الفوسفات A1 — صباحي',
  'الفوسفات A2 — ليلي',
  'الفوسفات A3 — صباحي (مكرّر)',
  'الفوسفات B1 — أسبوعي',
]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResult`). */
const listOf = <T,>(rows: readonly T[]) => ({
  rows,
  // Neither `/patterns` nor `/patterns/{id}/days` is paged — `listPatternsQuerySchema`
  // carries no limit/offset and `PatternController.days` takes the length of what it read
  // — so this fixture cannot make `total_row_count` differ from `rows.length` without
  // inventing an API. It is here because INV-9 says the count comes from the server.
  total_row_count: rows.length,
  totals: {},
})

/** `pattern-support.ts`'s refusal, envelope and Arabic message verbatim (BR-14). */
const PATTERN_SCOPE_REQUIRED = {
  code: 'PatternScopeRequired',
  message_ar: 'يجب تحديد الفترة (period) عند طلب الأنماط — رمز النمط وحده ليس مفتاحاً (BR-14)',
  message_en:
    'GET /patterns requires `period`: BR-14 makes pattern identity (code, site/department, ' +
    'period) — a query without a period does not return the wrong pattern, it returns A ' +
    'pattern, and nothing downstream can tell which',
  details: {},
  trace_id: '01JTRACE00000000000000422',
}

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.pattern.read',
  details: { required: ['rostering.pattern.read'] },
  trace_id: '01JTRACE00000000000000403',
}

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

/** A `string[]` body field, narrowed without reaching for `any`. */
function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const items: unknown[] = value
  return items.every((item) => typeof item === 'string') ? (items as string[]) : null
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
/** Mutable per test: the slice endpoint writes into it, so a refetch sees the pattern list
 *  as the server now holds it rather than as the test set it up. */
let patterns: PatternRow[] = []
/** Mutable per test: one case serves A1's own days with a single day zeroed. */
let days: Record<string, PatternDayRow[]> = {}

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // R-4 opens on the business clock's month (`currentPeriod()`); pin it inside the plan.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-15T09:00:00+03:00'))
  routes = []
  calls = []
  patterns = [...SEEDED_PATTERNS]
  days = Object.fromEntries(Object.entries(DAYS_BY_PATTERN).map(([id, rows]) => [id, [...rows]]))

  // `app/index.html` is `<html lang="ar" dir="rtl">`; jsdom starts with neither. PRD §6.0(3)
  // is a statement about a day axis INSIDE an RTL page, and an axis that merely inherits
  // `ltr` from an undeclared document proves nothing — so the page's own context is
  // reproduced here and the cases below ask what each element's nearest DECLARED direction
  // is.
  document.documentElement.setAttribute('dir', 'rtl')
  document.documentElement.setAttribute('lang', 'ar')

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body:
          typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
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
            message_en: `r04.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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
  vi.useRealTimers()
  document.documentElement.removeAttribute('dir')
  document.documentElement.removeAttribute('lang')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The seeded starting state: two yearly plans and January's slice, with their days. */
function serveSeededState() {
  serve('GET', /^\/api\/patterns$/, (req) => {
    // BR-14 in the query string, and the `WHERE` clause `PatternService.list` really runs:
    // `period` is mandatory, and a pattern is listed in every month its range overlaps.
    const period = req.query.get('period')
    if (!period) return { status: 422, body: PATTERN_SCOPE_REQUIRED }
    const site = req.query.get('site')
    const rows = patterns
      .filter((row) => row.period_start <= lastDayOfMonth(period) && row.period_end >= `${period}-01`)
      .filter((row) => !site || row.scope_site_id === site)
      .map((row) => withMonthAggregates(row, period))
    return { body: listOf(rows) }
  })

  serve('GET', /^\/api\/patterns\/([^/]+)$/, (_req, match) => {
    const row = patterns.find((pattern) => pattern.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('roster_pattern', match[1] ?? '') }
  })

  serve('GET', /^\/api\/patterns\/([^/]+)\/days$/, (req, match) => {
    const id = match[1] ?? ''
    if (!patterns.some((pattern) => pattern.id === id)) {
      return { status: 404, body: notFound('roster_pattern', id) }
    }
    const from = req.query.get('from')
    const to = req.query.get('to')
    // `PatternService.days`: `date >= from` and `date < to`. HALF-OPEN, both in the code
    // and in CONVENTIONS §3. A `to` of the plan's own last day drops that day silently.
    const rows = (days[id] ?? []).filter(
      (day) => (!from || day.date >= from) && (!to || day.date < to),
    )
    return { body: listOf(rows) }
  })

  serve('POST', /^\/api\/patterns\/([^/]+)\/slices$/, (req, match) => {
    const id = match[1] ?? ''
    const yearly = patterns.find((pattern) => pattern.id === id)
    if (!yearly) return { status: 404, body: notFound('roster_pattern', id) }
    const months = stringArray(req.body?.['months']) ?? []
    const created = months.map((month) => sliceRow(yearly, days[id] ?? [], month))
    for (const slice of created) {
      if (!patterns.some((pattern) => pattern.id === slice.id)) patterns = [...patterns, slice]
      days[slice.id] = (days[id] ?? []).filter((day) => day.date.startsWith(slice.period_start.slice(0, 7)))
    }
    // `PatternSliceController.slices` returns `Promise<PatternRow[]>` — a BARE ARRAY, not
    // the list envelope. The one write on this screen answers in a different shape from
    // the two reads, and a client that unwraps `.rows` here gets `undefined`.
    return { body: created }
  })

  // R-4's toolbar shows the cycle the plan was generated from. `GET /cycles` is R-2's
  // endpoint and out of this file's scope, so it answers with an honest empty list and no
  // case asserts on it — present only so a wiring that reaches for it is not met with a 501.
  serve('GET', /^\/api\/cycles$/, { body: listOf([]) })
  serve('GET', /^\/api\/shift-types$/, { body: listOf([]) })
}

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R4 = screenDef('R-4')

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R4.path]}>
        <R04YearlyPlan screen={R4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

const listCalls = () => callsTo('GET', /^\/api\/patterns$/)
const dayCallsFor = (patternId: string) =>
  callsTo('GET', new RegExp(`^/api/patterns/${patternId}/days$`))

/** Everything that is not a read. Used where INV-2 needs "nothing was sent". */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

/**
 * The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive and
 * its header is the only stable handle on a region of this page — R-4 has five cards and
 * most of the assertions below are about ONE of them.
 */
function cardTitledOrNull(title: RegExp): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
      title.test(card.querySelector('header')?.textContent ?? ''),
    ) ?? null
  )
}

function cardTitled(title: RegExp): HTMLElement {
  const found = cardTitledOrNull(title)
  if (!found) throw new Error(`R-4 has no card titled ${title} on screen`)
  return found
}

/** The plans R-4 offers to load — the body rows of the «الخطط السنوية المتاحة» card. */
function planRows(): HTMLElement[] {
  const card = cardTitledOrNull(/الخطط السنوية المتاحة/)
  if (!card) return []
  return within(card)
    .queryAllByRole('row')
    .filter((row) => row.closest('tbody') !== null)
}

/**
 * Load one plan the way a user does. The approved layout offers two routes to it — a row
 * of the «الخطط السنوية المتاحة» card and the «النمط» select in the toolbar — so the helper takes whichever
 * is there and keeps the mechanic out of the cases, which are statements about behaviour.
 */
async function selectPlan(plan: PatternRow) {
  // WAIT for the plan to be REACHABLE before acting on it, and this is the whole reason:
  // `openA1()` waits only for the list REQUEST to have been sent, and the `fetch` stub records
  // the call BEFORE its promise settles — so the very first `await` after `mount()` resolves
  // while the screen is still on its loading state. Reading the DOM synchronously there found
  // neither a row nor a select and raised the «R-4 offers no way to load this plan» message
  // below against a screen that had simply not painted yet, which reads as a page defect and
  // is not one. Every other landed page spec waits here (`a01.spec.tsx`'s `selectClient`,
  // `r05.spec.tsx`'s `timelineLoaded`, `r07.spec.tsx`'s `openEmployeeMonth`); this file was
  // the outlier. Found by P2-T13's reviewer, which proved it by patching a throwaway copy of
  // this file and watching nine of the eleven failures turn green (P2-FIX-04).
  type Target =
    | { kind: 'row'; el: HTMLElement }
    | { kind: 'select'; el: HTMLElement; value: string }

  let target: Target
  try {
    target = await waitFor((): Target => {
      const row = planRows().find((candidate) => (candidate.textContent ?? '').includes(plan.name_ar))
      if (row) return { kind: 'row', el: row }

      const select = screen
        .queryAllByRole('combobox')
        .find((candidate) =>
          within(candidate)
            .queryAllByRole('option')
            .some((option) => (option.textContent ?? '').includes(plan.name_ar)),
        )
      if (!select) throw new Error('not reachable yet')

      const option = within(select)
        .getAllByRole('option')
        .find((candidate) => (candidate.textContent ?? '').includes(plan.name_ar)) as
        | HTMLOptionElement
        | undefined
      return { kind: 'select', el: select, value: option?.value ?? plan.id }
    })
  } catch {
    // The real failure the helper exists to report, preserved verbatim — it now means «still
    // not there after the wait» rather than «not there on the first tick».
    throw new Error(
      `R-4 offers no way to load «${plan.name_ar}» (${plan.code}) — neither the أنماط card ` +
        'nor the النمط select names it, so the picker is still reading PATTERNS from packages/seed-data',
    )
  }

  if (target.kind === 'row') {
    fireEvent.click(target.el)
  } else {
    fireEvent.change(target.el, { target: { value: target.value } })
  }

  await waitFor(() =>
    expect(
      dayCallsFor(plan.id).length,
      `loading «${plan.name_ar}» sent no GET /api/patterns/${plan.id}/days — the strip is still ` +
        'reading yearlyPlanDays() from packages/seed-data',
    ).toBeGreaterThan(0),
  )

  // And then wait for the RESPONSE to have painted. The assertion above proves the request
  // WENT OUT; every case below reads DOM that only exists once it came back, and the `fetch`
  // stub records a call before its promise settles. Without this, a case reads the strip, the
  // day cells or the toolbar's «الشرائح» button one tick too early and reports «the slice
  // action sent nothing» or «expected 0 to be 403» — both of which read as page defects and
  // are not (P2-FIX-04).
  await waitFor(() =>
    expect(
      dayCells().length,
      `«${plan.name_ar}» requested its days but painted none — the full-plan strip is empty`,
    ).toBeGreaterThan(0),
  )
}

/** Serve the seeded state, mount, and load A1 — the plan `gate.md` §3.1 opens. */
async function openA1() {
  serveSeededState()
  mount()
  await waitFor(() => expect(listCalls().length).toBeGreaterThan(0))
  await selectPlan(A1_PLAN)
}

/**
 * A number as a reader sees it, normalised: thousands separators and bidi marks removed,
 * an hours suffix dropped, and `fmtHours`'s trailing `.0` treated as the same number it
 * prints beside. `168`, `168.0` and `168 ساعة` are one value; `604800` is not.
 */
function hoursText(raw: string): string {
  return raw
    .replace(/[\s,\u200e\u200f\u061c]/g, '')
    .replace(/ساعات?|hrs?$/g, '')
    .replace(/\.0$/, '')
}

/**
 * Every day cell of the «الخطة الكاملة» strip, in DOM order, keyed by the date its `title`
 * names. Nested titled elements are dropped so a cell is counted once.
 */
function dayCells(): { date: string; el: HTMLElement }[] {
  const strip = cardTitled(/الخطة الكاملة/)
  const found: { date: string; el: HTMLElement }[] = []
  for (const el of Array.from(strip.querySelectorAll<HTMLElement>('[title]'))) {
    const match = /(\d{2})\/(\d{2})\/(\d{4})/.exec(el.getAttribute('title') ?? '')
    if (!match) continue
    found.push({ date: `${match[3]}-${match[2]}-${match[1]}`, el })
  }
  return found.filter(
    (cell) => !found.some((other) => other.el !== cell.el && other.el.contains(cell.el)),
  )
}

function dayCell(date: string): HTMLElement {
  const found = dayCells().find((cell) => cell.date === date)
  if (!found) {
    throw new Error(
      `the plan strip has no cell for ${date} — the 403 days it is drawing are not the ` +
        `${CORPUS.range.from} → ${CORPUS.range.to} the server sent`,
    )
  }
  return found.el
}

/** The nearest DECLARED direction above (or on) an element — PRD §6.0(3)'s actual subject. */
function declaredDir(el: HTMLElement): string {
  let node: HTMLElement | null = el
  while (node) {
    const dir = node.getAttribute('dir')
    if (dir) return dir.toLowerCase()
    node = node.parentElement
  }
  return (document.documentElement.getAttribute('dir') ?? '').toLowerCase()
}

/**
 * The tokens that decide how big a box is drawn — Tailwind's size utilities plus any
 * inline width/height. Two cells drawn at the same size have the same string; a half-cell
 * and a whole cell must not.
 */
const SIZE_TOKEN = /^(w|h|size|min-w|min-h|max-w|max-h|basis|aspect)-/
const SIZE_PROPERTY =
  /^(width|height|min-width|min-height|max-width|max-height|block-size|inline-size|flex-basis|aspect-ratio|scale|zoom)$/
function boxGeometry(el: HTMLElement): string {
  const classes = Array.from(el.classList).filter((token) => SIZE_TOKEN.test(token)).sort()
  // ONLY the size-bearing inline declarations. Comparing the whole `style` attribute made
  // any inline difference count as a difference in size, and the commonest way to mark a
  // boundary day is exactly that — `style={{ background: … }}` on an otherwise identical
  // box. That implementation is the one the half-cell rule exists to refuse, and it passed.
  const sized: string[] = []
  for (let index = 0; index < el.style.length; index += 1) {
    const property = el.style.item(index)
    if (SIZE_PROPERTY.test(property)) sized.push(`${property}:${el.style.getPropertyValue(property)}`)
  }
  return `${classes.join(' ')}|${sized.sort().join(';')}`
}

/**
 * The rows that name one month of the plan — the strip entries, wherever the approved
 * layout puts them (the mini-calendar rows and the hours-comparison bars both qualify).
 */
function monthRows(period: string): HTMLElement[] {
  const label = monthLabel(period)
  const year = yearOf(period)
  const rows = new Set<HTMLElement>()
  for (const anchor of screen.queryAllByText(new RegExp(`^\\s*${label}\\s*$`))) {
    const row = anchor.closest<HTMLElement>('button, tr, li, [role="row"], [role="listitem"]')
    const scope = row ?? anchor.parentElement
    if (scope && (scope.textContent ?? '').includes(year)) rows.add(scope)
  }
  return Array.from(rows)
}

/**
 * Every whole number the strip states for one month, through `.num` (DS-11 / DS-51), with
 * the year itself excluded — it is the only other number a month row carries.
 */
function monthStripHours(period: string): string[] {
  const year = yearOf(period)
  const stated: string[] = []
  for (const row of monthRows(period)) {
    for (const el of Array.from(row.querySelectorAll<HTMLElement>('.num'))) {
      const text = hoursText(el.textContent ?? '')
      if (/^\d+$/.test(text) && text !== year) stated.push(text)
    }
  }
  return stated
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-4 offers no ${name} control — ${why}`)
  return button
}

/** Walk a confirmation step if the screen offers one, so the cases assert what reaches the
 *  server rather than the shape of the dialogue. */
function confirmIfAsked() {
  const [confirm] = screen.queryAllByRole('button', { name: /تأكيد|نعم، / })
  if (confirm) fireEvent.click(confirm)
}

// ── the plan list (GET /patterns) ───────────────────────────────────────────

describe('the plans come from GET /patterns', () => {
  it('lists the two yearly plans the server sent, and never a monthly slice', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        listCalls().length,
        'R-4 never asked for GET /api/patterns — it is still reading PATTERNS from packages/seed-data',
      ).toBeGreaterThan(0),
    )

    // BR-14: `period` is MANDATORY, and the server answers 422 PatternScopeRequired
    // without it. `M` is 200 h at GAS and 168 h at Cementra in the same May; `KK` is
    // 248 h in May and 208 h in July at one department. A list without a period does not
    // return the wrong pattern — it returns A pattern, and nothing downstream can tell which.
    expect(
      listCalls().every((call) => (call.query.get('period') ?? '') !== ''),
      'R-4 asked GET /api/patterns without a period — the server answers 422 PatternScopeRequired',
    ).toBe(true)

    await waitFor(() =>
      expect(
        planRows().length,
        `the picker offers ${planRows().length} plans; the server sent two yearly plans and one ` +
          'monthly slice, and a slice is not a yearly plan (PD-84)',
      ).toBe(2),
    )

    const listed = planRows().map((row) => row.textContent ?? '')
    expect(listed.some((text) => text.includes(A1.name_ar))).toBe(true)
    expect(listed.some((text) => text.includes(A2.name_ar))).toBe(true)

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback rather
    // than commenting it out, and this is why: a plan list that quietly falls back on the
    // seed offers a roster nobody generated beside one somebody did, with nothing to tell
    // them apart, and R-4's whole job is to be the thing you read the roster off.
    for (const invented of PROTOTYPE_ONLY_PATTERNS) {
      expect(
        screen.queryAllByText(invented),
        `«${invented}» is on screen and the server never sent it — the picker is reading PATTERNS`,
      ).toHaveLength(0)
    }
  })

  it("shows the API's Arabic message when the read is refused, and no seed plan behind it", async () => {
    serveSeededState()
    serve('GET', /^\/api\/patterns$/, { status: 403, body: PERMISSION_DENIED })
    mount()

    // The `permission` column on `ScreenDef` keeps R-4 out of a sidebar that may not have
    // it, but the sidebar is not the security boundary — the API is — and a screen reached
    // by a bookmark must say what the server said. Falling back on `yearlyPlanDays()` here
    // shows a plausible year of rosters to somebody the server just refused.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    for (const invented of PROTOTYPE_ONLY_PATTERNS) {
      expect(screen.queryAllByText(invented)).toHaveLength(0)
    }
  })
})

// ── the day axis (gate.md §3.1, first clause; PRD §6.0(3)) ──────────────────

describe('the day axis runs left to right inside the RTL page', () => {
  it('puts day 1 leftmost and ascends rightwards while the name column stays RTL', async () => {
    await openA1()

    const cells = await waitFor(() => {
      const found = dayCells()
      if (found.length === 0) throw new Error('the plan strip drew no day cells at all')
      return found
    })

    // PRD §6.0(3) is a LAYOUT LAW, not a per-screen choice: "day 1 is leftmost, ascending
    // rightwards, in every calendar strip, grid header and timeline — while the page,
    // sidebar, name column and reading order remain RTL". Inside `<html dir="rtl">` a
    // container that declares nothing inherits RTL and silently reverses the year, so the
    // axis has to say `ltr` itself. Asserting that days are merely present would pass on
    // an axis running backwards.
    const axis = cells[0]?.el.closest('[dir]')
    expect(axis, 'no element between the day cells and <html> declares a direction').toBeTruthy()
    expect(axis).not.toBe(document.documentElement)
    expect(
      declaredDir(cells[0]!.el),
      'the day axis is inheriting RTL from the page — day 1 is drawn on the right',
    ).toBe('ltr')

    // …and the name column beside it does NOT flip. The month names are Arabic text in an
    // Arabic layout; an `ltr` wrapper around the whole row would put them on the left and
    // break the reading order the payroll accountant expects.
    const names = screen.getAllByText(new RegExp(`^\\s*${monthLabel(PLAN_MONTHS[0] ?? '2026-01')}\\s*$`))
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      expect(declaredDir(name), 'the month/name column was flipped to LTR with the day axis').toBe(
        'rtl',
      )
    }

    // Leftmost in an LTR container is first in the DOM, which is the one part of "leftmost"
    // jsdom can actually answer: it has no layout, so geometry is not available and order is.
    const dates = cells.map((cell) => cell.date)
    expect(dates, 'the days are not in ascending order along the axis').toEqual([...dates].sort())
    expect(
      dates[0],
      `the axis starts at ${dates[0]}; the corpus plan starts at ${CORPUS.range.from}`,
    ).toBe(CORPUS.range.from)
  })

  it('draws every one of the 403 days the server sent, through the last one', async () => {
    await openA1()

    const cells = await waitFor(() => {
      const found = dayCells()
      if (found.length < 2) throw new Error('the plan strip drew no day cells at all')
      return found
    })

    // 403 dated columns, 2026-01-01 → 2027-02-07. The count is the fixture's own
    // `range.days`, and it is not decoration: the plan is the roster eight crews are paid
    // against, and a strip that draws 402 of it has dropped a day somebody works.
    expect(
      cells.length,
      `the strip drew ${cells.length} days; the server sent ${CORPUS.range.days}`,
    ).toBe(CORPUS.range.days)

    // The last day is where the half-open range bites. `PatternService.days` filters
    // `date < to`, so a wiring that asks `to=2027-02-07` for a plan ending 2027-02-07 gets
    // 402 rows and no error — the year quietly ends a day early, on a boundary Sunday
    // worth 6 h.
    expect(
      cells[cells.length - 1]?.date,
      `the strip ends at ${cells[cells.length - 1]?.date}; the plan ends at ${CORPUS.range.to} — ` +
        'GET /patterns/{id}/days treats `to` as EXCLUSIVE',
    ).toBe(CORPUS.range.to)

    expect(
      dayCallsFor(A1_PLAN_ID).length,
      'the days of the plan were never fetched',
    ).toBeGreaterThan(0)

    // `yearlyPlanDays()` starts on 2025-10-01. Nothing before the corpus range may appear.
    expect(
      cells.filter((cell) => cell.date < CORPUS.range.from).map((cell) => cell.date),
      'the strip is drawing days from before the plan begins — it is still synthesising them',
    ).toHaveLength(0)
  })
})

// ── the boundary Sundays (gate.md §3.1, second clause) ──────────────────────

describe('a boundary Sunday is a half-cell reading 6', () => {
  it('draws the 6-hour day at a different size from the 12-hour day beside it', async () => {
    await openA1()

    const boundaryDate = A1.six_hour_days[0] ?? ''
    const wholeDate = CORPUS.dates[A1.seconds.indexOf(NOMINAL_SECONDS)] ?? ''
    expect(boundaryDate, 'the corpus holds no boundary day for A1').not.toBe('')
    expect(wholeDate, 'the corpus holds no whole shift for A1').not.toBe('')
    expect(
      HALF_SECONDS * 2,
      'the corpus half-day is not half of the corpus nominal shift — the vector changed shape',
    ).toBe(NOMINAL_SECONDS)

    const boundary = await waitFor(() => dayCell(boundaryDate))
    const whole = dayCell(wholeDate)

    // `pattern_day.seconds` is INTEGER SECONDS (CONVENTIONS §3, PRD-INV-5). 21,600 renders
    // as 6 and 43,200 as 12; neither renders as itself.
    expect(
      hoursText(boundary.textContent ?? ''),
      `${boundaryDate} is a boundary day worth ${HALF_SECONDS} s and the cell does not read 6`,
    ).toBe(String(HALF_SECONDS / 3600))
    expect(
      hoursText(whole.textContent ?? ''),
      `${wholeDate} is a whole shift worth ${NOMINAL_SECONDS} s and the cell does not read 12`,
    ).toBe(String(NOMINAL_SECONDS / 3600))
    expect(
      (document.body.textContent ?? '').includes(String(NOMINAL_SECONDS)),
      'the raw seconds the API sent are on screen — hours are rendered, seconds are transported',
    ).toBe(false)

    // And the two are drawn DIFFERENTLY. `spec.md` §5 and `gate.md` §3.1 both say
    // half-cell, and the word is doing work: the reader is scanning a 403-column strip for
    // the days worth half a shift, and a 6 that occupies the same box as a 12 is a number
    // to read rather than a shape to see. The prototype marks the day with a 6 px blue
    // corner triangle on an identical `w-5 h-5` box — that says "something about this day",
    // not "this day is worth half".
    expect(
      boxGeometry(boundary),
      'the boundary day and the whole day are drawn at the same size — R-4 is drawing 6 and 12 ' +
        'the same way, and the half-cell of gate.md §3.1 is not there',
    ).not.toBe(boxGeometry(whole))
  })

  it('marks 58 boundary Sundays on A1 and none at all on A2', async () => {
    await openA1()

    const halfCells = await waitFor(() => {
      const found = dayCells().filter(
        (cell) => hoursText(cell.el.textContent ?? '') === String(HALF_SECONDS / 3600),
      )
      if (found.length === 0) throw new Error('the strip drew no 6-hour day anywhere in the plan')
      return found
    })

    // 58/58 is the number PRD §9's gate names, and every one of them is a Sunday because
    // the Phosphate block boundary IS Sunday — a property of where the handover moment
    // falls inside the incoming shift's window, not of the pattern. The dates are asserted,
    // not just the count: 58 half-cells in the wrong places is the same number and a
    // different roster.
    expect(halfCells.map((cell) => cell.date)).toEqual(A1.six_hour_days)
    expect(halfCells).toHaveLength(A1.six_hour_day_count)
    expect(
      halfCells.every((cell) => new Date(`${cell.date}T00:00:00Z`).getUTCDay() === 0),
      'a 6-hour day landed on something other than a Sunday',
    ).toBe(true)

    // A2 is the same crew on the evening shift, 18:00–06:00 handing over AT 18:00 — on the
    // window's own edge, so the incoming crew takes the whole day and nothing is left to
    // split. Same 403 days, same 2,436 h in the year, ZERO half-cells. This is the handover
    // edge case in the real data, and it is the control that a hard-coded «every Sunday is
    // 6 hours» cannot pass.
    await selectPlan(A2_PLAN)
    await waitFor(() =>
      expect(
        hoursText(dayCell(A1.six_hour_days[0] ?? '').textContent ?? ''),
        `${A1.six_hour_days[0]} is a whole 12-hour day on A2 — the split is a property of the ` +
          "incoming shift's handover, not of the calendar",
      ).toBe(String(NOMINAL_SECONDS / 3600)),
    )
    expect(A2.six_hour_day_count, 'the corpus disagrees with this case about A2').toBe(0)
    expect(
      dayCells().filter((cell) => hoursText(cell.el.textContent ?? '') === String(HALF_SECONDS / 3600)),
      'A2 is drawing boundary half-cells the corpus does not have',
    ).toHaveLength(0)
  })
})

// ── the month strip (gate.md §3.1, third clause) ────────────────────────────

describe('the month strip states the hours of each month of the plan', () => {
  it("reads A1's twelve 2026 numbers from the corpus", async () => {
    await openA1()

    // gate.md §3.1, verbatim: 168 · 168 · 198 · 192 · 198 · 168 · 168 · 186 · 192 · 204 ·
    // 174 · 168. One Phosphate pattern ranging 168–204 across a year is the reason
    // المطلوب may not be stored (FR-ROS-3b, PRD §5.2) and the reason the previous vendor's
    // engagement ended; the twelve numbers are what "it varies" looks like when it is
    // written down.
    //
    // POSITIVE CONTROL: a page with the twelve written into it passes this case. That is
    // deliberate — it is the gate's own sentence — and it is paired with the two cases
    // below, which such a page fails.
    await waitFor(() =>
      expect(
        monthStripHours(PLAN_MONTHS[0] ?? '2026-01'),
        'the strip states no hours for the first month of the plan',
      ).not.toHaveLength(0),
    )

    A1.monthly_hours_2026.forEach((hours, index) => {
      const period = `2026-${String(index + 1).padStart(2, '0')}`
      expect(
        monthStripHours(period),
        `${monthLabel(period)} 2026 should read ${hours} h — the corpus fixture's own ` +
          'monthly_hours_2026, which is the vector gate.md §3.1 quotes',
      ).toContain(String(hours))
    })

    // `yearlyPlanDays()` gives November 2026 a 36-hour tail because its 403-day window
    // runs out mid-month. 36 is not a month of anybody's roster.
    expect(
      monthStripHours('2026-11'),
      'the strip is still showing the synthesised plan’s truncated November',
    ).not.toContain('36')
  })

  it("reads A2's numbers when A2 is loaded — the same year, distributed differently", async () => {
    await openA1()
    await selectPlan(A2_PLAN)

    // A1 and A2 work the SAME number of hours in the year — 2,436 — because a work block
    // closes at 84 h from either end of it (6 + 6×12 + 6, or 7 × 12). Only the monthly
    // distribution tells them apart, which is exactly why the annual total is useless as a
    // check and the strip is not.
    expect(A1.total_seconds, 'the corpus disagrees with this case about the two crews').toBe(
      A2.total_seconds,
    )

    const differing = A2.monthly_hours_2026
      .map((hours, index) => (hours === A1.monthly_hours_2026[index] ? -1 : index))
      .filter((index) => index >= 0)
    expect(differing.length, 'the corpus makes A1 and A2 identical month by month').toBeGreaterThan(0)

    // Wrapped in `waitFor` because switching plans REPAINTS the strip: `selectPlan` waits for
    // A2's days to be requested and for the strip to be non-empty, but the strip it sees may
    // still be A1's for one tick. The assertion is unchanged — it is the wait that is new.
    await waitFor(() => {
      A2.monthly_hours_2026.forEach((hours, index) => {
        const period = `2026-${String(index + 1).padStart(2, '0')}`
        expect(
          monthStripHours(period),
          `${monthLabel(period)} 2026 on A2 should read ${hours} h`,
        ).toContain(String(hours))
      })
    })

    // The paired half of the control: in the months where the two crews differ, A1's
    // number must be GONE. A strip built from a constant table keyed by month still shows
    // 198 for March here.
    for (const index of differing) {
      const period = `2026-${String(index + 1).padStart(2, '0')}`
      expect(
        monthStripHours(period),
        `${monthLabel(period)} 2026 still reads A1's ${A1.monthly_hours_2026[index]} h with A2 loaded`,
      ).not.toContain(String(A1.monthly_hours_2026[index]))
    }
  })

  it('sums each month from the days the server sent, not from a table keyed by month', async () => {
    serveSeededState()
    // One interior weekday of March turned into a rest day — a day off, a correction, a
    // regeneration against a changed cycle. The server is the only thing that knows, and
    // the strip has to follow it: March is now 198 − 12 = 186 h.
    const zeroed = CORPUS.dates.find(
      (date) => date.startsWith('2026-03') && !A1.six_hour_days.includes(date) && A1.seconds[CORPUS.dates.indexOf(date)] === NOMINAL_SECONDS,
    )
    expect(zeroed, 'the corpus holds no whole March shift to stand down').toBeTruthy()
    days[A1_PLAN_ID] = (days[A1_PLAN_ID] ?? []).map((day) =>
      day.date === zeroed ? { ...day, day_kind: 'rest' as DayKind, seconds: 0, shift_type_id: null } : day,
    )

    mount()
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(0))
    await selectPlan(A1_PLAN)

    const expected = String((A1.monthly_seconds_2026[2] ?? 0) / 3600 - NOMINAL_SECONDS / 3600)
    await waitFor(() =>
      expect(
        monthStripHours('2026-03'),
        `March should read ${expected} h — the days the server actually sent — and not the ` +
          `${A1.monthly_hours_2026[2]} of a month table`,
      ).toContain(expected),
    )
    expect(
      monthStripHours('2026-03'),
      'March still reads the corpus number after the server stood a day down — the strip is a constant',
    ).not.toContain(String(A1.monthly_hours_2026[2]))
  })

  it('covers all fourteen months of the plan, the 2027 tail included', async () => {
    await openA1()

    // 403 days from 1 January 2026 run into February 2027, and the two partial months at
    // the ends are months of the plan like any other: January 2027 is a full 174 h and
    // February 2027 is the 78 h that remain. A strip that stops at December is a strip
    // that stops before the plan does.
    await waitFor(() =>
      expect(monthRows(PLAN_MONTHS[0] ?? '2026-01').length).toBeGreaterThan(0),
    )
    expect(PLAN_MONTHS, 'the corpus range is not the fourteen months this case is about').toHaveLength(
      14,
    )

    for (const period of PLAN_MONTHS) {
      expect(
        monthRows(period).length,
        `${monthLabel(period)} ${yearOf(period)} is a month of the plan and the strip does not name it`,
      ).toBeGreaterThan(0)
    }

    for (const period of ['2027-01', '2027-02']) {
      expect(
        monthStripHours(period),
        `${monthLabel(period)} ${yearOf(period)} should read ${A1_MONTHS.get(period)} h`,
      ).toContain(String(A1_MONTHS.get(period)))
    }

    // The synthesised plan begins on 2025-10-01 and its first three months are 2025's.
    for (const period of ['2025-10', '2025-11', '2025-12']) {
      expect(
        monthRows(period),
        `${monthLabel(period)} ${yearOf(period)} is on screen and the plan does not reach it`,
      ).toHaveLength(0)
    }

    // A cross-check on this file's own arithmetic: the twelve summed off the seconds vector
    // are the twelve the fixture states. If they ever disagree, the fixture changed and
    // these cases are measuring the wrong year.
    A1.monthly_hours_2026.forEach((hours, index) => {
      expect(A1_MONTHS.get(`2026-${String(index + 1).padStart(2, '0')}`)).toBe(hours)
    })
    expect(A2_MONTHS.get('2026-03')).toBe(A2.monthly_hours_2026[2])
  })
})

// ── generate slices (POST /patterns/{id}/slices) ────────────────────────────

describe('the monthly slices are cut by the server', () => {
  it('posts the months as yyyy-MM, inside the plan, with an Idempotency-Key', async () => {
    await openA1()

    fireEvent.click(
      actionButton(/الشرائح/, "§5's R-4 row asks for *generate slices* and §4 gives it POST /patterns/{id}/slices"),
    )
    confirmIfAsked()

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/slices$/)
      if (posts.length === 0) throw new Error('the slice action sent nothing')
      return posts
    })

    expect(post?.path).toBe(`/api/patterns/${A1_PLAN_ID}/slices`)

    const requested = stringArray(post?.body?.['months'])
    expect(requested, 'the slice request carries no months array of strings').not.toBeNull()
    expect((requested ?? []).length, 'the slice request asked for no months at all').toBeGreaterThan(0)
    expect((requested ?? []).length, '`sliceSchema` accepts at most 24 months').toBeLessThanOrEqual(24)

    // `periodString` is `yyyy-MM` and nothing else (`packages/contracts/src/common.ts`).
    // A date, a month name or a `yyyy-MM-dd` fails the Zod schema at the boundary and the
    // user is shown a 422 for a button they pressed once.
    for (const month of requested ?? []) {
      expect(month, `«${month}» is not a yyyy-MM period`).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/)
      expect(
        PLAN_MONTHS,
        `the request asks to slice ${month}, which is not a month this plan covers`,
      ).toContain(month)
    }

    // Two deliberate presses are two intentions; one press on a slow connection is not a
    // second year of slices to reconcile afterwards. CONVENTIONS §4: every mutating
    // endpoint accepts — and needs — one.
    expect(idempotencyKeyOf(post!), 'the slice request went out without an Idempotency-Key').toBeTruthy()
  })

  it('re-reads the pattern list once the slices land, and still offers only the plans', async () => {
    await openA1()
    const readsBefore = listCalls().length

    fireEvent.click(actionButton(/الشرائح/, '§4 gives R-4 POST /patterns/{id}/slices'))
    confirmIfAsked()

    await waitFor(() => {
      if (callsTo('POST', /\/slices$/).length === 0) throw new Error('the slice action sent nothing')
    })

    // The server is the source of truth for the pattern registry, so the mutation
    // invalidates the list rather than splicing its response into local state — otherwise
    // the list on screen and the list on the server drift the moment anyone else generates
    // a plan too.
    await waitFor(() =>
      expect(
        listCalls().length,
        'the pattern list was not re-read after the slices were cut',
      ).toBeGreaterThan(readsBefore),
    )

    // And the answer now contains the new slices, which share the plan's `period_start`,
    // its `code` and its `name_ar` (PD-84). A picker that renders what came back offers a
    // one-month "yearly plan" that looks exactly like the real one.
    await waitFor(() =>
      expect(
        planRows().length,
        'the freshly cut monthly slices are being offered as yearly plans',
      ).toBe(2),
    )
  })
})

// ── the plan is read, never written (PRD-INV-2) ─────────────────────────────

describe('R-4 reads the plan and writes nothing to it', () => {
  it('renders and browses the whole plan without sending a single write', async () => {
    await openA1()
    await waitFor(() => expect(dayCells().length).toBe(CORPUS.range.days))

    // Browse: another plan, another month.
    await selectPlan(A2_PLAN)
    const [novemberRow] = monthRows('2026-11')
    if (novemberRow) fireEvent.click(novemberRow)

    // PRD-INV-2 is the whole point of phase 2: the plan is generated by the cycle and read
    // by the projections, and there is no write path from a screen to a `pattern_day` —
    // `PUT /patterns/{id}/days` exists only for AUTHORED patterns and answers a generated
    // one with `409 GeneratedPattern`. R-4 shows a generated year. The only mutation this
    // screen has is *generate slices*, and nothing above touched it.
    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'browsing the yearly plan sent a write',
    ).toHaveLength(0)

    // INV-10, restated at the client: nothing in this system is deleted.
    expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(0)

    // Anti-tautology: the two absences above would both hold against a screen that rendered
    // nothing at all, so the case states what it did see.
    expect(dayCells().length).toBe(CORPUS.range.days)
    expect(planRows().length).toBe(2)
  })
})
