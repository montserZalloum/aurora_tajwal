import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CycleRow, DepartmentRow, GenerateSummary, GeneratedCyclePattern, ShiftTypeRow, SiteRow } from '@tajwal/contracts'
import R02Cycles from '../../src/pages/roster/R02Cycles'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * R-2 «تعريفات الدورات» against the real API (spec §4's `/cycles` block and §5's R-2 row).
 *
 * The screen is one idea: **a cycle is its sequence, and nothing else**. A length, an
 * anchor date, an ordered run of `(shift, days)` segments where `null` means rest, and a
 * rule for the day the roster turns over. There is no `flipping` flag (PD-60) — a flipping
 * cycle is one whose sequence names two work shifts over a doubled length, and A and B are
 * the SAME cycle read at different crew offsets. Everything else on this screen is
 * derived: «متبادلة» is a reading of the sequence, the six-hour day is a reading of the
 * shift's handover moment, and the year's 403 days are a reading of the anchor.
 *
 * This file automates gate.md §3 check 3's first two thirds — *"generate a monthly slice
 * for the Cementra 6×1 cycle; **the dialog shows the per-month المطلوب before closing**"* —
 * and the parts of §5's R-2 bullet a human would otherwise have to walk: `useCycles()`,
 * the sequence editor bound to `shift_sequence`, the transition-day rule as a control
 * rather than a caption, and `useGenerate()` rendering the `GenerateSummary` it gets back.
 * The third of check 3 — *"R-3 lists it as `مولَّد` with the period"* — is `r03.spec.tsx`'s;
 * nothing here asserts across the screen boundary.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `CYCLES` and `PATTERNS` from `src/data` (`packages/seed-data`), keeps the whole list in
 * `useState`, and answers a save with `setConfirm('تم حفظ تسلسل …')` — a toast, and no
 * request. Its 28-day projection is `projectDays()`: a walk that phases the cycle from
 * whatever date the user typed in the toolbar and hard-codes **12 hours** for every work
 * day and 6 for a boundary day. Every assertion below fails against that, and that is the
 * point — the projection tells a Cementra planner his eight-hour cycle demands twelve-hour
 * days, in a monospace number, with no sign that nobody computed it.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R02Cycles.tsx`.
 *
 * Five choices worth stating once (the same five `a01.spec.tsx` states, applied here):
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw — msw is not installed and the p0/p1
 *   page specs already share this pattern. Each reply is built INSIDE the mock so every
 *   call gets a fresh `Response`; a body stream can be consumed once.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of the
 *   gate. So the PAGE is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, read off the landed code:
 *   `CycleRow`, `ShiftTypeRow`, `SiteRow` and `GenerateSummary` are imported from
 *   `@tajwal/contracts` rather than retyped; **`GET /cycles` answers in the
 *   `{rows, total_row_count, totals}` envelope** `CycleController.list` builds (CONVENTIONS
 *   §4, INV-9, PD-94 — three phase-2 specs read a rostering body flat and it cost a day),
 *   while `GET /cycles/{id}` answers with the row itself; `POST /cycles/{id}/generate`
 *   answers with the `GenerateSummary` `generator/yearly-plan.ts` builds, and its
 *   `unchanged` flag drives the status the controller sets at runtime — `201` when
 *   something changed, `200` when the plan was already there.
 *
 *   No case asks for a REASON on any of R-2's writes, and that is deliberate. Only
 *   `rostering.flip.confirm` is in `SENSITIVE_PERMISSIONS` (`api/test/authz/matrix.ts`);
 *   `rostering.cycle.write` and `rostering.cycle.generate` are not, `createCycleSchema` and
 *   `generateSchema` have no `reason` field, and `writeContextFrom(req)` is called without
 *   one. Asserting a reason prompt here would send the wiring lane to build a field the
 *   Zod schema strips and the audit row never stores.
 *
 *   Durations are INTEGER SECONDS on the wire and hours on the screen. `43_200` is twelve
 *   hours, `21_600` the six-hour half of a split boundary day, `28_800` an eight-hour
 *   Cementra day; the months of a `GenerateSummary` carry `required_seconds` and
 *   `roster_seconds`, and this file states its expectations in seconds and converts once,
 *   in `statesHours()`, at the point of comparison. Nothing here parses a money string.
 *
 * The dates that mean "next month" are computed from the clock, because the gate's own
 * wording is "generate a monthly slice" and a fixture pinned to a 2026 month stops meaning
 * "a month you can still generate" the year after somebody reads it. The two ANCHORS are
 * written down: they are historical facts about the cycles, not positions relative to now,
 * and Phosphate's is the corpus's own `2026-01-04` (PD-58 — a Sunday, which `boundary_day
 * = 7` and migration 0200's `cycle_definition_anchor_on_boundary` both require).
 *
 * New surface this file names (the prototype has no generate control, no create form, and
 * no live sequence editor, so these accessible names are part of the specification):
 * «توليد» opens the generate dialog and submits it; inside it «من تاريخ» and «إلى تاريخ»
 * are the range, «نوع الفترة» the `period_kind` select whose options are «خطة سنوية»
 * (`yearly_plan`) · «شريحة شهرية» (`monthly_slice`) · «مدى تواريخ» (`date_range`), «رمز
 * النمط» the `pattern_codes` entry, and «إغلاق» dismisses it; the summary states «المطلوب»
 * and «ساعات الروستر» per month and «أيام العمل» · «أيام الراحة» · «أيام الحد المقسومة» per
 * pattern; a generation that changed something says «تم التوليد» and one that did not says
 * «لم يتغيّر شيء». «دورة جديدة» creates a cycle, and both editors label their fields «الرمز»
 * · «الاسم بالعرب…» · «الموقع» · «طول الدورة» · «تاريخ بداية الدورة» (the anchor, PD-58) · «يوم
 * الحد» · «الشفت» + «عدد الأيام» per segment · «قاعدة يوم الانتقال». The three rules get the
 * Arabic labels «شفت مزدوج» (`double_shift`) · «راحة إجبارية» (`enforced_rest`) · «تقسيم
 * عند التسليم» (`split_at_handover`), and the shift select's rest option is «راحة». The
 * empty list says «لا توجد دورات». Everything else is queried by text a user would look for.
 *
 * ── the two positive controls, and what each is for ─────────────────────────
 *
 *   **المطلوب is not `roster_hours`.** The Cementra monthly slice has no public holiday in
 *   it, so `required_seconds === roster_seconds` for its month: a dialog that renders one
 *   number under both headings passes that case. The Phosphate range puts a public holiday
 *   inside a work block, so its middle month's المطلوب is exactly one twelve-hour day
 *   BELOW its `roster_hours` — and the same dialog fails. That is PRD-INV-22 at the only
 *   place a user meets it, and the pair is why the equal case is in this file at all.
 *
 *   **`unchanged` is not a synonym for success.** The first generation answers
 *   `unchanged: false` and must read «تم التوليد»; re-running the identical request answers
 *   `unchanged: true` and must read «لم يتغيّر شيء». A dialog that always announces success
 *   passes the first and fails the second — and re-running a generation is the idempotence
 *   R-2 relies on (`generate-idempotent.spec.ts`), so "it did nothing" is the ANSWER, not
 *   a failure to report.
 *
 *   Anti-tautology: the first case asserts a cycle name, a code and a site name that exist
 *   only in the server's answer, so a component that rendered nothing fails it before any
 *   negative assertion is reached; every `queryAllByText(...).toHaveLength(0)` in this file
 *   is paired with a positive assertion in the same test.
 *
 * ── three contradictions found while writing this, asserted as the CODE has them ──
 *
 *   **A 6×1 cycle cannot declare a boundary weekday.** `createCycleSchema`'s refinement and
 *   migration 0200's `cycle_boundaries_aligned()` both require every segment to start a
 *   whole number of weeks after the anchor; `[work 6, rest 1]` puts segment two at day six,
 *   so `boundary_day` MUST be null on the very cycle gate §3.3 names. It is a seven-day
 *   cycle whose blocks do not turn over on a weekday, and the screen has to be able to say
 *   so — hence «يوم الحد: لا يوجد» rather than a number. The 58 boundary Sundays are a
 *   property of 7-on/7-off, not of any weekly cycle.
 *
 *   **The prototype's three transition-rule captions are a different taxonomy.**
 *   `RULE_EXPLAIN` keys on «تقسيم 6/6» · «ساعات كاملة لليوم الداخل» · «ساعات كاملة لليوم
 *   الخارج» — three answers to *which crew gets the boundary day*. The model's three rules
 *   answer a different question, *what happens on the day the roster turns over*, and two
 *   of them (`enforced_rest`, a zero-hour day; `double_shift`, an eighteen-hour one) have
 *   no caption in the prototype at all. This file names Arabic labels for the API's three
 *   and asserts the raw enum never reaches the user.
 *
 *   **«الأنماط المستخدِمة لهذه الدورة» cannot be filled by any landed endpoint.**
 *   `listPatternsQuerySchema` takes `site`, `department`, `period`, `person` — `period` is
 *   MANDATORY (BR-14) and there is no `cycle` filter, so "the patterns generated from this
 *   cycle" is not a question `GET /patterns` can be asked, and R-2 has no period control to
 *   ask it with. Rather than invent an endpoint, this file asserts only that the card stops
 *   showing the membership counts it invents today («الفوسفات A1 — صباحي · 52 موظف»), and
 *   the gap is reported upward.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R2 = screenDef('R-2')

// ── dates ───────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const NOW = new Date()
/** The first of the month `n` months from now, and the last day of that month. */
const monthStart = (n: number) => iso(new Date(NOW.getFullYear(), NOW.getMonth() + n, 1))
const monthEnd = (n: number) => iso(new Date(NOW.getFullYear(), NOW.getMonth() + n + 1, 0))
const period = (n: number) => monthStart(n).slice(0, 7)

const DAY_MS = 86_400_000
const at = (dateISO: string) => Date.parse(`${dateISO}T00:00:00Z`)
/** Whole days from `anchor` to `date`; UTC so a DST change in Asia/Amman cannot shift it. */
const daysSince = (anchorISO: string, dateISO: string) => Math.round((at(dateISO) - at(anchorISO)) / DAY_MS)
const mod = (n: number, m: number) => ((n % m) + m) % m

function datesBetween(fromISO: string, toISO: string): string[] {
  const out: string[] = []
  for (let t = at(fromISO); t <= at(toISO); t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

// ── the fixture ─────────────────────────────────────────────────────────────

const CEM_SITE = '01JSITE00000000000000CEM1'
const PHOS_SITE = '01JSITE0000000000000JPMC1'

const SH_MORNING = '01JSHIFT000000000MORNING1'
const SH_EVENING = '01JSHIFT000000000EVENING1'
const SH_CEM_DAY = '01JSHIFT000000000CEMDAY01'
const SH_NUR_D12 = '01JSHIFT000000000NURD1201'

const CEM_CYCLE = '01JCYCLE000000000CEM6X1AA'
const PHOS_MORNING_CYCLE = '01JCYCLE00000000PHOSMORN1'
const PHOS_FLIPPING_CYCLE = '01JCYCLE00000000PHOSFLIP1'

/**
 * The two anchors. `anchor_date` is the cycle's PHASE (PD-58): `boundary_day` can say
 * which weekday blocks turn over on, but not which Sunday crew A's block starts, and with
 * a fortnightly cycle that is a coin flip. Phosphate's is the corpus's own — 2026-01-04, a
 * Sunday, which `cycle_definition_anchor_on_boundary` requires of any cycle claiming
 * `boundary_day = 7`.
 */
const PHOS_ANCHOR = '2026-01-04'
const CEM_ANCHOR = '2026-01-01'

const CEM_SITE_NAME = 'موقع مصنع سمنترا'
const PHOS_SITE_NAME = 'موقع منجم الشيدية'

const CEM_CYCLE_NAME = 'سمنترا — ستة أيام وراحة'
const PHOS_MORNING_NAME = 'الفوسفات — صباحي ثابت'
const PHOS_FLIPPING_NAME = 'الفوسفات — متبادل'

const site = (over: Partial<SiteRow> & Pick<SiteRow, 'id' | 'code' | 'name_ar'>): SiteRow => ({
  legal_entity_id: 'TAJWAL',
  client_id: '01JCLIENT0000000000000CL1',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'blue',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
  ...over,
})

/**
 * `GET /sites` is A-2's endpoint, borrowed here for one reason worth stating: the cycle row
 * carries `scope_site_id`, an ID and never a label (INV-8), and the approved layout puts a
 * SITE BADGE on every row (DS-53). The prototype resolves it with
 * `siteById(id) ?? SITES[0]` — a fallback that answers «سمنترا» for every id it has never
 * seen, so a wired screen that keeps it labels the Phosphate cycles with the Cementra site
 * and nothing looks broken. Both names below are absent from `packages/seed-data`, so that
 * fallback cannot accidentally agree with them.
 */
const SITE_ROWS: SiteRow[] = [
  site({ id: CEM_SITE, code: 'CEM', name_ar: CEM_SITE_NAME }),
  site({ id: PHOS_SITE, code: 'JPMC', name_ar: PHOS_SITE_NAME, tone: 'emerald' }),
]

// Q-28 — the departments «النطاق» offers, per site. The Phosphate site's must never appear
// when the Cementra site is chosen.
const CEM_MAINT_DEPT = '01JDEPT0000000000CEMMAINT'
const CEM_OPS_DEPT = '01JDEPT00000000000CEMOPS1'
const PHOS_OPS_DEPT = '01JDEPT0000000000PHOSOPS1'
const department = (over: Pick<DepartmentRow, 'id' | 'site_id' | 'code' | 'name_ar'>): DepartmentRow => ({
  legal_entity_id: 'TAJWAL',
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 0,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
  ...over,
})
const DEPARTMENT_ROWS: DepartmentRow[] = [
  department({ id: CEM_MAINT_DEPT, site_id: CEM_SITE, code: 'CEM-MNT', name_ar: 'صيانة سمنترا' }),
  department({ id: CEM_OPS_DEPT, site_id: CEM_SITE, code: 'CEM-OPS', name_ar: 'تشغيل سمنترا' }),
  department({ id: PHOS_OPS_DEPT, site_id: PHOS_SITE, code: 'JPMC-OPS', name_ar: 'تشغيل الشيدية' }),
]

const shift = (
  over: Partial<ShiftTypeRow> & Pick<ShiftTypeRow, 'id' | 'name_ar' | 'window_start' | 'window_end' | 'nominal_seconds'>,
): ShiftTypeRow => ({
  legal_entity_id: 'TAJWAL',
  site_id: null,
  name_en: null,
  crosses_midnight: false,
  handover_moment: null,
  usage_count: 0,
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
  ...over,
})

/**
 * The three shifts the sequences below name. The handover moments are the corpus's, and
 * they are what makes a boundary day split: 12:00 inside 06:00–18:00 gives 6 + 6, 18:00 on
 * the edge of 18:00–06:00 transfers whole, and a `handover_moment` of null never splits at
 * all — which is why the Cementra 6×1 generates zero boundary-split days below and the
 * Phosphate morning cycle generates two per fortnight.
 */
const SHIFT_ROWS: ShiftTypeRow[] = [
  shift({
    id: SH_MORNING,
    site_id: PHOS_SITE,
    name_ar: 'صباحي الفوسفات',
    window_start: '06:00',
    window_end: '18:00',
    nominal_seconds: 43_200,
    handover_moment: '12:00',
    usage_count: 4,
  }),
  shift({
    id: SH_EVENING,
    site_id: PHOS_SITE,
    name_ar: 'مسائي الفوسفات',
    window_start: '18:00',
    window_end: '06:00',
    crosses_midnight: true,
    nominal_seconds: 43_200,
    handover_moment: '18:00',
    usage_count: 4,
  }),
  shift({
    id: SH_CEM_DAY,
    site_id: CEM_SITE,
    name_ar: 'نهاري سمنترا',
    window_start: '07:00',
    window_end: '15:00',
    nominal_seconds: 28_800,
    usage_count: 2,
  }),
  // The 4-on/4-off cases below: a twelve-hour day shift with no handover moment.
  shift({
    id: SH_NUR_D12,
    site_id: CEM_SITE,
    name_ar: 'نهاري تمريض 12',
    window_start: '07:00',
    window_end: '19:00',
    nominal_seconds: 43_200,
  }),
]

const cycle = (over: Partial<CycleRow> & Pick<CycleRow, 'id' | 'scope_site_id' | 'code' | 'name_ar' | 'cycle_length_days' | 'anchor_date' | 'shift_sequence'>): CycleRow => ({
  legal_entity_id: 'TAJWAL',
  scope_department_id: null,
  name_en: null,
  boundary_day: null,
  transition_day_rule: 'split_at_handover',
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
  generated_pattern_count: 0,
  last_generated_at: null,
  ...over,
})

/**
 * Three cycles, and the three transition-day rules between them — one per row, so a screen
 * that hard-codes a rule label, or keeps the prototype's caption keyed on its own three
 * Arabic strings, cannot show all three correctly. All three values are legal on all three
 * cycles: the rule is configuration, not a consequence of the sequence.
 *
 * `CY-CEM-6X1` is the cycle gate §3.3 generates from, and its `boundary_day` is NULL by
 * necessity — see the header. `CY-PHOS-M` is the fixed-morning crew: fourteen days,
 * `[morning 7, rest 7]`, blocks turning over on Sunday. `CY-PHOS-F` is the flipping crew:
 * twenty-eight days naming BOTH work shifts, which is the whole of what "flipping" means
 * (PD-60) — there is no flag beside it, and A/B are this cycle at crew offsets 0 and 7.
 */
const CEMENTRA_6X1: CycleRow = cycle({
  id: CEM_CYCLE,
  scope_site_id: CEM_SITE,
  code: 'CY-CEM-6X1',
  name_ar: CEM_CYCLE_NAME,
  cycle_length_days: 7,
  anchor_date: CEM_ANCHOR,
  shift_sequence: [
    { shift_type_id: SH_CEM_DAY, days: 6 },
    { shift_type_id: null, days: 1 },
  ],
  transition_day_rule: 'enforced_rest',
})

const PHOSPHATE_MORNING: CycleRow = cycle({
  id: PHOS_MORNING_CYCLE,
  scope_site_id: PHOS_SITE,
  code: 'CY-PHOS-M',
  name_ar: PHOS_MORNING_NAME,
  cycle_length_days: 14,
  boundary_day: 7,
  anchor_date: PHOS_ANCHOR,
  shift_sequence: [
    { shift_type_id: SH_MORNING, days: 7 },
    { shift_type_id: null, days: 7 },
  ],
  transition_day_rule: 'split_at_handover',
})

const PHOSPHATE_FLIPPING: CycleRow = cycle({
  id: PHOS_FLIPPING_CYCLE,
  scope_site_id: PHOS_SITE,
  code: 'CY-PHOS-F',
  name_ar: PHOS_FLIPPING_NAME,
  cycle_length_days: 28,
  boundary_day: 7,
  anchor_date: PHOS_ANCHOR,
  shift_sequence: [
    { shift_type_id: SH_MORNING, days: 7 },
    { shift_type_id: null, days: 7 },
    { shift_type_id: SH_EVENING, days: 7 },
    { shift_type_id: null, days: 7 },
  ],
  transition_day_rule: 'double_shift',
})

/** `CycleService.list` orders by `code`. */
const CYCLE_ROWS: CycleRow[] = [CEMENTRA_6X1, PHOSPHATE_FLIPPING, PHOSPHATE_MORNING]

/**
 * In `packages/seed-data` and not in the server's answer — the fallback detector. The last
 * two are the membership chips of «الأنماط المستخدِمة لهذه الدورة», which the prototype
 * builds from `PATTERNS` for whichever cycle it has selected; there is no endpoint behind
 * them and the head counts are invented.
 */
const PROTOTYPE_ONLY = [
  'دورة الفوسفات A2 (ليلي مقابل)',
  'دورة الشت داون المستمرة',
  'دورة سمنترا الثلاثية',
  'الفوسفات A1 — صباحي',
  'الفوسفات A3 — صباحي (مكرّر)',
]

/** The list envelope every list endpoint returns (CONVENTIONS §4, INV-9, `ListResponse`). */
const listOf = <T,>(rows: readonly T[], totalRows: readonly T[] = rows) => ({
  rows,
  // `CycleService.list` counts the filtered set before applying page/limit. The sequence
  // editor below remains bounded to the selected cycle; only this catalogue is paged.
  total_row_count: totalRows.length,
  totals: {},
})

// ── what the generator would produce, day by day ────────────────────────────

type GeneratedDay = { date: string; seconds: number; kind: 'work' | 'rest' | 'public_holiday'; split: boolean }

/**
 * One public holiday, placed on the first twelve-hour day of the MIDDLE month of the
 * Phosphate range. `pattern_day` for a holiday CARRIES ITS HOURS: they are excluded from
 * المطلوب and included in `roster_hours` (spec §1.2, PRD-INV-22), which is the whole reason
 * the two columns of the dialog are two columns.
 */
const PHOSPHATE_RANGE_FROM = monthStart(1)
const PHOSPHATE_RANGE_TO = monthEnd(3)
const PHOSPHATE_PERIODS = [period(1), period(2), period(3)]

const phosphatePosition = (dateISO: string) => mod(daysSince(PHOS_ANCHOR, dateISO), 14)

const HOLIDAY_DATE = (() => {
  const middle = datesBetween(monthStart(2), monthEnd(2)).find((date) => {
    const position = phosphatePosition(date)
    return position >= 1 && position <= 6
  })
  if (!middle) throw new Error('no full twelve-hour day in the middle month — impossible for a 14-day cycle')
  return middle
})()

/**
 * The day the generator would emit for a cycle and a date, as `generator/yearly-plan.ts`
 * emits it — per CREW, which is why a boundary day carries the crew's HALF and not the
 * whole shift.
 *
 * The Phosphate morning block is spec §2.1's closure, literally: `6 + (6 × 12) + 6 = 84 h`
 * over eight calendar days, then six days of rest — the arriving crew works from the 12:00
 * handover to 18:00 on the day the block opens, the leaving crew works 06:00 to 12:00 on
 * the day it closes, and both of those days are Sundays because the anchor is a Sunday and
 * the segments are whole weeks. Two blocks make the 168 h the corpus records for A1 in a
 * 28-day month. The evening block never splits (18:00 is the window's own edge, PD-92), and
 * the Cementra shift has no handover moment at all, so it never splits either.
 */
function generatedDay(row: CycleRow, dateISO: string): GeneratedDay {
  const holiday = dateISO === HOLIDAY_DATE
  const work = (seconds: number, split = false): GeneratedDay => ({
    date: dateISO,
    seconds,
    kind: holiday ? 'public_holiday' : 'work',
    split,
  })
  const rest: GeneratedDay = { date: dateISO, seconds: 0, kind: 'rest', split: false }

  if (row.id === CEM_CYCLE) {
    return mod(daysSince(CEM_ANCHOR, dateISO), 7) < 6 ? work(28_800) : rest
  }

  const length = row.id === PHOS_FLIPPING_CYCLE ? 28 : 14
  const position = mod(daysSince(PHOS_ANCHOR, dateISO), length)
  if (position === 0 || position === 7) return work(21_600, true)
  if (position < 7) return work(43_200)
  if (length === 14) return rest
  // The flipping cycle's second fortnight: an evening block, handed over on the window's
  // own edge, so the whole day transfers and nothing is halved.
  if (position >= 14 && position < 21) return work(43_200)
  return rest
}

/**
 * `summarize()` from `generator/yearly-plan.ts`, mirrored: months keyed by `date.slice(0, 7)`
 * in ascending order, `work_days` counting only `day_kind = work` (a public holiday is not
 * one), `total_seconds` over every day including the holiday's.
 */
function summarize(
  patternId: string,
  code: string,
  crewOffset: number,
  days: readonly GeneratedDay[],
  mode: 'create' | 'regenerate' = 'create',
): GenerateSummary['patterns'][number] {
  const months = new Map<string, { required_seconds: number; roster_seconds: number }>()
  let workDays = 0
  let restDays = 0
  let boundarySplitDays = 0
  let totalSeconds = 0

  for (const day of days) {
    const key = day.date.slice(0, 7)
    const bucket = months.get(key) ?? { required_seconds: 0, roster_seconds: 0 }
    if (day.kind === 'work') {
      workDays += 1
      bucket.required_seconds += day.seconds
      bucket.roster_seconds += day.seconds
    } else if (day.kind === 'public_holiday') {
      bucket.roster_seconds += day.seconds
    } else {
      restDays += 1
    }
    months.set(key, bucket)
    if (day.split) boundarySplitDays += 1
    totalSeconds += day.seconds
  }

  return {
    roster_pattern_id: patternId,
    code,
    crew_offset: crewOffset,
    mode,
    months: [...months.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, totals]) => ({ period: key, ...totals })),
    work_days: workDays,
    rest_days: restDays,
    boundary_split_days: boundarySplitDays,
    total_seconds: totalSeconds,
  }
}

const summaryFor = (row: CycleRow, from: string, to: string, code: string, offset: number, mode: 'create' | 'regenerate' = 'create') =>
  summarize('01JPATTERN00000000000GEN1', code, offset, datesBetween(from, to).map((date) => generatedDay(row, date)), mode)

/** The two generations the tests below walk, precomputed so the assertions can name numbers. */
const CEM_PATTERN_CODE = 'PT-CEM-6X1'
const PHOS_PATTERN_CODE = 'PT-PHOS-A1'
const CEM_SLICE = summaryFor(CEMENTRA_6X1, monthStart(1), monthEnd(1), CEM_PATTERN_CODE, 0)
const PHOS_RANGE = summaryFor(PHOSPHATE_MORNING, PHOSPHATE_RANGE_FROM, PHOSPHATE_RANGE_TO, PHOS_PATTERN_CODE, 0)

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const denied = (permission: string, trace: string) => ({
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: `this action requires one of: ${permission}`,
  details: { required: [permission] },
  trace_id: trace,
})

const READ_DENIED = denied('rostering.cycle.read', '01JTRACE00000000000000403')
const GENERATE_DENIED = denied('rostering.cycle.generate', '01JTRACE00000000000000413')

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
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
/** Mutable per test: `POST`/`PUT` write into it so a refetch sees the list as the server
 *  now holds it rather than as the test set it up. */
let cycles: CycleRow[] = []
/** The generations this stub has already served, keyed the way the real one finds a plan
 *  already there — `findLivePattern`'s own identity, `(cycle scope, code, period_kind,
 *  period_start)`, plus the end of the range. A second identical request answers
 *  `unchanged`. */
let generations = new Set<string>()
/** PD-628: the live generated snapshots per cycle, as `GET /cycles/{id}/generated-patterns` answers. */
let generated = new Map<string, GeneratedCyclePattern[]>()

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  cycles = [...CYCLE_ROWS]
  generations = new Set<string>()
  generated = new Map()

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
        const { status = 200, body } = typeof route.reply === 'function' ? route.reply(recorded, match) : route.reply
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
            message_en: `r02.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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
  serve('GET', /^\/api\/cycles$/, (req) => {
    // The server owns the filter (`CycleService.list`): `site` and `department` are ids,
    // never labels (INV-8), and `retired_at IS NULL` is applied there, not here.
    const scopeSite = req.query.get('site')
    const filteredRows = cycles.filter((row) => !scopeSite || row.scope_site_id === scopeSite)
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    const rows = filteredRows.slice((page - 1) * limit, page * limit)
    return { body: listOf(rows, filteredRows) }
  })

  serve('GET', /^\/api\/cycles\/([^/]+)$/, (_req, match) => {
    const row = cycles.find((candidate) => candidate.id === match[1])
    // NOT the list envelope: `CycleController.get` returns the row itself (PD-94 is about
    // the LIST shape, and reading one shape into the other is exactly the mistake it names).
    return row ? { body: row } : { status: 404, body: notFound('cycle_definition', match[1] ?? '') }
  })

  serve('POST', /^\/api\/cycles$/, (req) => {
    const created: CycleRow = {
      ...CEMENTRA_6X1,
      ...(req.body as Partial<CycleRow>),
      id: '01JCYCLE00000000000000NEW',
      retired_at: null,
      created_at: new Date().toISOString(),
    }
    cycles = [...cycles, created]
    return { body: created }
  })

  serve('PUT', /^\/api\/cycles\/([^/]+)$/, (req, match) => {
    const row = cycles.find((candidate) => candidate.id === match[1])
    if (!row) return { status: 404, body: notFound('cycle_definition', match[1] ?? '') }
    const updated: CycleRow = { ...row, ...(req.body as Partial<CycleRow>) }
    cycles = cycles.map((candidate) => (candidate.id === updated.id ? updated : candidate))
    return { body: updated }
  })

  /**
   * `POST /cycles/{id}/generate`. `201` when the call created or changed something, `200`
   * when it found the plan already there — the status `CycleController.generate` sets at
   * runtime from the summary's own `unchanged`, because Nest's route metadata can only
   * declare one.
   */
  serve('POST', /^\/api\/cycles\/([^/]+)\/generate$/, (req, match) => {
    const row = cycles.find((candidate) => candidate.id === match[1])
    if (!row) return { status: 404, body: notFound('cycle_definition', match[1] ?? '') }
    const from = String(req.body?.['from'] ?? '')
    const to = String(req.body?.['to'] ?? '')
    const codes = (req.body?.['pattern_codes'] as string[] | undefined) ?? []
    const offsets = (req.body?.['crew_offsets'] as number[] | undefined) ?? [0]
    const kind = String(req.body?.['period_kind'] ?? '')
    const key = `${row.id}|${kind}|${from}|${to}|${codes.join(',')}`
    const unchanged = generations.has(key)
    generations.add(key)
    // `findLivePattern`'s identity: code + period_kind + period_start; a later end extends it.
    const snapshots = generated.get(row.id) ?? []
    const modes = codes.map((code, index) => {
      const existing = snapshots.find((p) => p.code === code && p.period_kind === kind && p.period_start === from)
      if (existing) {
        if (to > existing.period_end) existing.period_end = to
        return 'regenerate' as const
      }
      snapshots.push({
        roster_pattern_id: `01JPATTERN0000000000GEN${snapshots.length + 1}${index}`,
        code,
        crew_offset: offsets[index] ?? 0,
        period_kind: kind as GeneratedCyclePattern['period_kind'],
        period_start: from,
        period_end: to,
        created_at: '2026-09-30T09:00:00.000Z',
        last_generated_at: '2026-09-30T09:00:00.000Z',
      })
      return 'create' as const
    })
    generated.set(row.id, snapshots)
    cycles = cycles.map((candidate) =>
      candidate.id === row.id
        ? { ...candidate, generated_pattern_count: snapshots.length, last_generated_at: '2026-09-30T09:00:00.000Z' }
        : candidate,
    )
    const summary: GenerateSummary = {
      cycle_id: row.id,
      // `GENERATOR_VERSION` (`generator/yearly-plan.ts`) — 1, stamped on every pattern this
      // generator produces. Nothing on screen reads it; it is stated correctly because a
      // fixture that invents a field's value has stopped being the server's answer, and the
      // next reader cannot tell which of its numbers are the server's and which are made up.
      generator_version: 1,
      patterns: codes.map((code, index) => summaryFor(row, from, to, code, offsets[index] ?? 0, modes[index])),
      unchanged,
    }
    return { status: unchanged ? 200 : 201, body: summary }
  })

  serve('GET', /^\/api\/cycles\/([^/]+)\/generated-patterns$/, (_req, match) => {
    const row = cycles.find((candidate) => candidate.id === match[1])
    return row ? { body: generated.get(row.id) ?? [] } : { status: 404, body: notFound('cycle_definition', match[1] ?? '') }
  })

  serve('GET', /^\/api\/shift-types$/, { body: listOf(SHIFT_ROWS) })
  serve('GET', /^\/api\/sites$/, { body: listOf(SITE_ROWS) })
  serve('GET', /^\/api\/sites\/([^/]+)\/departments$/, (_req, match) => ({
    body: listOf(DEPARTMENT_ROWS.filter((row) => row.site_id === match[1])),
  }))
  serve('GET', /^\/api\/departments$/, { body: listOf(DEPARTMENT_ROWS) })
  // R-3's endpoint, present only so a wiring that reaches for it is not answered with a
  // 501. No case asserts on it — see the header: «الأنماط المستخدِمة لهذه الدورة» cannot be
  // asked of `GET /patterns` at all, because there is no `cycle` filter and `period` is
  // mandatory.
  serve('GET', /^\/api\/patterns$/, { body: listOf([]) })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R2.path]}>
        <R02Cycles screen={R2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const norm = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ')

const callsTo = (method: string, path: RegExp) => calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. Used where "nothing was sent" is the claim. */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

/**
 * Does this text state that duration in HOURS? The API sends integer seconds; `<Num
 * kind="hours">` renders `43_200` as `12.0` and a `dp: 0` reading as `12`, so both are
 * accepted — what is not accepted is the seconds themselves, a different number, or the
 * digits of a longer one (`120` must not satisfy `12`).
 */
function statesHours(text: string | null | undefined, seconds: number): boolean {
  if (seconds % 3600 !== 0) throw new Error(`this fixture only uses whole hours; ${seconds}s is not one`)
  const hours = (seconds / 3600).toLocaleString('en-US')
  const escaped = hours.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\d.,])${escaped}(\\.0+)?($|[^\\d.,])`).test(norm(text))
}

/**
 * The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive and
 * its header is the only stable handle on a region of this page — R-2 has four cards and
 * most of the assertions below are about ONE of them.
 */
function cardTitled(title: RegExp): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
    title.test(card.querySelector('header')?.textContent ?? ''),
  )
  if (!found) throw new Error(`R-2 has no card titled ${title} on screen`)
  return found
}

/** The list entry for a cycle, located the way a user points at one: by its code. */
function cycleEntry(code: string): HTMLElement {
  const found = screen
    .getAllByRole('button')
    .find((candidate) => (candidate.textContent ?? '').includes(code))
  if (!found) {
    throw new Error(`the cycle list has no entry for ${code} — it is not reading GET /api/cycles`)
  }
  return found
}

/** Select a cycle and wait for the editor to describe IT. */
async function selectCycle(row: CycleRow) {
  fireEvent.click(cycleEntry(row.code))
  await waitFor(() =>
    expect(
      norm(cardTitled(/التسلسل/).textContent),
      `selecting ${row.code} did not move the sequence editor onto «${row.name_ar}»`,
    ).toContain(row.name_ar),
  )
}

/** Everything the definition of the selected cycle is stated in: its row and its editor. */
const definitionText = (row: CycleRow) => norm(`${cycleEntry(row.code).textContent} ${cardTitled(/التسلسل/).textContent}`)

/**
 * The open Modal/Drawer surface. Neither primitive sets `role="dialog"`
 * (`src/ui/Modal.tsx`), so the overlay is what identifies it; scoping form queries to it
 * matters because the create form and the in-place editor label the same fields.
 */
function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('no dialog is open — the action did not open one')
  return dialog
}

const dialogIsOpen = () => document.querySelector('.fixed.inset-0.z-50') !== null

/**
 * Every labelled control whose label matches, in document order.
 *
 * Two shapes count as a label, because the approved layout uses both: `<Field>`'s
 * `<label class="lbl">`, which is a SIBLING of its control and not a wrapper of it
 * (`src/ui/Field.tsx`), and `<Control>`'s chip `<span>`, which is how the toolbar labels
 * «من تاريخ» on this very screen. A helper that knew only about `<label>` would fail the
 * projection's own date control and read as "the field is missing" when it is right there.
 */
function fieldControls(label: RegExp, root: HTMLElement): HTMLElement[] {
  const owners = [
    ...Array.from(root.querySelectorAll<HTMLElement>('label')),
    ...Array.from(root.querySelectorAll<HTMLElement>('span')).filter((el) => el.children.length === 0),
  ].filter((candidate) => label.test(candidate.textContent ?? ''))

  const found: HTMLElement[] = []
  for (const owner of owners) {
    const control =
      owner.querySelector<HTMLElement>('input, select, textarea') ??
      owner.parentElement?.querySelector<HTMLElement>('input, select, textarea') ??
      null
    if (control && !found.includes(control)) found.push(control)
  }
  return found
}

function fieldControl(label: RegExp, root: HTMLElement = document.body): HTMLElement {
  const [found] = fieldControls(label, root)
  if (!found) throw new Error(`no field labelled ${label} in this form`)
  return found
}

const controlValue = (control: HTMLElement) => (control as HTMLInputElement | HTMLSelectElement).value

/**
 * The underlying VALUE a control carries — an id, never a label (INV-8). A native
 * `<select>`'s own `.value` already is that; `SearchSelect`'s combobox `<input>` shows the
 * chosen option's Arabic LABEL as its `.value` (that is what the user reads), so its real
 * value rides along on `data-value` instead (`src/ui/SearchSelect.tsx`).
 */
const controlId = (control: HTMLElement) => control.getAttribute('data-value') ?? controlValue(control)

/** The Arabic a user reads on the chosen option of a select. */
function selectedText(control: HTMLElement): string {
  if (!(control instanceof HTMLSelectElement)) {
    // `SearchSelect`'s combobox shows nothing chosen as its PLACEHOLDER (`emptyLabel`,
    // e.g. «راحة»), not as `.value` — `.value` is '' until something is picked.
    return norm(controlValue(control)) || norm((control as HTMLInputElement).placeholder)
  }
  const chosen = Array.from(control.options).find((option) => option.value === control.value)
  return norm(chosen?.textContent)
}

/**
 * Pick an option by the Arabic text a user reads, and return the VALUE that was sent. Both
 * a native `<select>` and a `SearchSelect` combobox (`src/ui/SearchSelect.tsx`) answer to
 * this — the combobox has to be opened (focus + click) before its options exist in the DOM.
 */
function chooseOption(control: HTMLElement, label: RegExp): string {
  if (control.getAttribute('role') === 'combobox') {
    fireEvent.focus(control)
    fireEvent.click(control)
    const option = screen.getByRole('option', { name: label })
    fireEvent.click(option)
    return option.getAttribute('data-value') ?? ''
  }
  const option = within(control).getByRole('option', { name: label }) as HTMLOptionElement
  fireEvent.change(control, { target: { value: option.value } })
  return option.value
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-2 offers no ${name} control — ${why}`)
  return button
}

/** The 28-day projection's cells, in the LTR day axis the approved layout renders them in. */
function projectionCells(): HTMLElement[] {
  const card = cardTitled(/معاينة الدورة على التقويم/)
  const grid = card.querySelector<HTMLElement>('[dir="ltr"]')
  if (!grid) throw new Error('the projection has no LTR day axis — PRD §6.0(3) requires one')
  return Array.from(grid.children) as HTMLElement[]
}

/**
 * A projection cell states its DATE as well as its hours — «12/03» in the approved layout,
 * both halves zero-padded — and reading the cell whole would find the digits of a
 * TWELVE-HOUR DAY in the calendar rather than in the number under the slot. Every 28-day
 * window contains a 12th of some month, so «no cell states twelve hours» read off the raw
 * text would fail a screen that had the hours exactly right, every time.
 *
 * So the date shapes come out first: `dd/MM`, `dd/MM/yyyy` (`fmtDate`) and `yyyy-MM-dd`.
 * `12.0`, which is what `<Num kind="hours">` renders, is not one of them and survives.
 */
const cellHours = (cell: HTMLElement | undefined) =>
  norm(cell?.textContent).replace(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, ' ')

// ── the generate dialog ─────────────────────────────────────────────────────

const MONTHS_AR = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
]

/** The ways a month may legitimately be named on screen. Written out here rather than
 *  imported from `src/lib/format` so the expectation is stated independently of the code
 *  it is checking. */
function monthLabels(key: string): string[] {
  const [year, month] = key.split('-')
  const name = MONTHS_AR[Number(month) - 1] ?? ''
  return [key, `${name} ${year}`, `${month}/${year}`]
}

/**
 * The smallest element of the open dialog that names ONE month and states a number of its
 * own. The walk upward stops at the first ancestor that also names another month, so a
 * summary that renders every month into one blob cannot satisfy a per-month assertion —
 * attributing August's المطلوب to July is the same class of error as showing last year's
 * contract under this year's client.
 */
function monthRow(key: string, others: readonly string[]): HTMLElement {
  const dialog = openDialog()
  const mine = monthLabels(key)
  const foreign = others.flatMap(monthLabels)
  const named = (el: HTMLElement) => mine.some((label) => norm(el.textContent).includes(label))
  const clean = (el: HTMLElement) => !foreign.some((label) => norm(el.textContent).includes(label))
  const numberBeyondLabel = (el: HTMLElement) => {
    let text = norm(el.textContent)
    for (const label of mine) text = text.split(label).join(' ')
    return /\d/.test(text)
  }

  const candidates = Array.from(dialog.querySelectorAll<HTMLElement>('*')).filter(
    (el) => named(el) && clean(el),
  )
  let node = candidates.sort((a, b) => (a.textContent ?? '').length - (b.textContent ?? '').length)[0]
  if (!node) throw new Error(`the generate summary names no month ${key} of its own`)

  while (!numberBeyondLabel(node)) {
    const parent = node.parentElement
    if (!parent || parent === dialog || !clean(parent)) break
    node = parent
  }
  return node
}

/**
 * Fill the generate dialog and submit it. The dialog is re-queried between fields rather
 * than captured once: a form that re-renders its own controls as the range changes — a
 * period-kind select that disables the end date for a monthly slice, say — would otherwise
 * be typed into through a node React has already replaced.
 */
function fillGenerate(args: { from: string; to: string; kind: RegExp; code: string }) {
  fireEvent.change(fieldControl(/من تاريخ/, openDialog()), { target: { value: args.from } })
  fireEvent.change(fieldControl(/إلى تاريخ/, openDialog()), { target: { value: args.to } })
  chooseOption(fieldControl(/نوع الفترة/, openDialog()), args.kind)
  fireEvent.change(fieldControl(/رمز النمط/, openDialog()), { target: { value: args.code } })
  fireEvent.click(within(openDialog()).getByRole('button', { name: /توليد|تنفيذ/ }))
}

async function generationSent(cycleId: string): Promise<Recorded> {
  return await waitFor(() => {
    const [post] = callsTo('POST', new RegExp(`^/api/cycles/${cycleId}/generate$`))
    if (!post) throw new Error('the generate dialog sent nothing to the server')
    return post
  })
}

// ── the cycle list (GET /api/cycles) ────────────────────────────────────────

describe('the cycle list comes from GET /api/cycles', () => {
  it('renders the cycles the server sent, and only those', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/cycles$/).length,
        'R-2 never asked for GET /api/cycles — it is still reading the CYCLES fixture',
      ).toBeGreaterThan(0),
    )
    const firstListCall = callsTo('GET', /^\/api\/cycles$/)[0]
    expect(firstListCall?.query.get('page')).toBe('1')
    expect(firstListCall?.query.get('limit')).toBe('50')

    // «سمنترا — ستة أيام وراحة» exists only in the server's answer; «دورة سمنترا الثلاثية»
    // and «دورة الشت داون المستمرة» only in `packages/seed-data`. CONVENTIONS §6 is explicit
    // that a wired screen DELETES its fake-data fallback rather than commenting it out, and
    // this is why: a cycle list that quietly falls back on the seed offers *generate* on a
    // cycle definition nobody wrote, and the 403 days it produces land under a real
    // pattern code.
    expect(await waitFor(() => cycleEntry('CY-CEM-6X1'))).toBeTruthy()
    expect(norm(cycleEntry('CY-CEM-6X1').textContent)).toContain(CEM_CYCLE_NAME)
    expect(cycleEntry('CY-PHOS-M')).toBeTruthy()
    for (const invented of PROTOTYPE_ONLY) {
      expect(
        screen.queryAllByText(new RegExp(invented.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
        `«${invented}» is on screen and the server never sent it — R-2 is reading src/data`,
      ).toHaveLength(0)
    }

    // The prototype's membership chips («… · 52 موظف») are the sharpest case: no endpoint
    // counts the EMPLOYEES on a cycle, so such a number is arithmetic over a seed array. (The
    // generated-pattern count R-2 does show is the server's — PD-628's `generated_pattern_count`.)
    expect(
      screen.queryAllByText(/\d[\d,]*\s*موظف/),
      'the patterns card still states a head count no endpoint can produce',
    ).toHaveLength(0)
  })

  it('states the row count the SERVER computed (INV-9)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))

    // Three cycles, and the server says three; the prototype's own footer says five,
    // because it counts the array it was compiled with. The moment the browser counts for
    // itself the number stops being about the SET the server holds and starts being about
    // the page — the gap that hid 42,368 JOD under a subtotal (PRD-INV-9).
    expect(
      norm(document.body.textContent),
      'the list does not state how many cycles the server counted',
    ).toMatch(/(محسوب عن|الإجمالي عن) 3 /)
  })

  it('labels each cycle with the SITE the server named, not the first site in the seed', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))

    // `scope_site_id` is an id, and an id is a join key, never a label (INV-8). The
    // prototype resolves it with `siteById(id) ?? SITES[0]`, which answers «سمنترا» for
    // every id it has not seen — so a wired screen that keeps that helper puts the Cementra
    // site on the Phosphate cycles and looks entirely correct while doing it.
    await waitFor(() =>
      expect(
        norm(cycleEntry('CY-PHOS-M').textContent),
        'the Phosphate cycle is not labelled with the site the server gave it',
      ).toContain(PHOS_SITE_NAME),
    )
    expect(norm(cycleEntry('CY-CEM-6X1').textContent)).toContain(CEM_SITE_NAME)
    expect(
      screen.queryAllByText('سمنترا'),
      'a site name from packages/seed-data is on screen — siteById is still resolving the badge',
    ).toHaveLength(0)
  })

  it('renders the sequence as the shifts and days the server sent, with null meaning rest', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    // `shift_sequence` is `[{shift_type_id, days}]`. The prototype renders `string[]` of
    // 'D' | 'N' | 'OFF' — one letter per DAY, with no shift behind it, which cannot express
    // a segment at all: a 403-day plan is three segments, not 403 letters, and two sites
    // whose morning shifts differ by four hours get the same 'D'.
    const editor = cardTitled(/التسلسل/)
    const shifts = fieldControls(/الشفت/, editor)
    const days = fieldControls(/عدد الأيام/, editor)
    expect(shifts, 'the editor offers no shift control per segment').toHaveLength(2)
    expect(days, 'the editor offers no day count per segment').toHaveLength(2)
    // The chosen shift is carried by its ID, because `shift_type_id` is what goes into the
    // sequence and an id is a join key, never a label (INV-8).
    expect(controlId(shifts[0]!), 'the first segment does not run the shift the server named').toBe(
      SH_CEM_DAY,
    )
    expect(selectedText(shifts[0]!), 'the shift is not named to the user at all').toContain('نهاري سمنترا')
    fireEvent.click(shifts[0]!)
    expect(screen.getAllByText('07:00–15:00').length, 'the picker omits the shift window').toBeGreaterThan(0)
    fireEvent.keyDown(shifts[0]!, { key: 'Escape' })
    expect(controlValue(days[0]!), 'the first segment does not cover the days the server sent').toBe('6')
    // `shift_type_id: null` is rest — stated explicitly rather than by omitting the segment,
    // because a cycle whose days do not add up to its length is a cycle with a hole in it,
    // and the sum is what the database CHECKs.
    expect(selectedText(shifts[1]!), 'the rest segment is not shown as rest').toMatch(/راحة/)
    expect(controlValue(days[1]!), 'the rest segment does not cover the day the server sent').toBe('1')
    expect(
      screen.queryAllByText('OFF'),
      'the editor still paints slot letters — a letter is not a shift the server knows',
    ).toHaveLength(0)
  })

  it('reads «متبادلة» off the sequence, and never sends a flipping flag (PD-60)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))

    // THE POSITIVE CONTROL, first half. There is no `flipping` column and no `flipping`
    // field on `CycleRow` — a flipping cycle is one whose sequence NAMES TWO WORK SHIFTS
    // over a doubled length, and that is the only complete statement of it: a flag cannot
    // say WHICH shift a shift flips to. The prototype carries `flipping: boolean` on its
    // seed rows and paints the badge from it, which is right by luck for its own five rows
    // and unavailable for every real one.
    await waitFor(() =>
      expect(
        norm(cycleEntry('CY-PHOS-F').textContent),
        'a cycle whose sequence names a morning AND an evening shift is not shown as flipping',
      ).toMatch(/متبادلة/),
    )
    // …and the half that a hard-coded badge fails: one work shift, so nothing flips.
    expect(
      norm(cycleEntry('CY-CEM-6X1').textContent),
      'a cycle with one work shift in its sequence is being shown as flipping',
    ).toMatch(/ثابتة/)
    expect(
      norm(cycleEntry('CY-CEM-6X1').textContent),
      'a cycle with one work shift in its sequence is being shown as flipping',
    ).not.toMatch(/متبادلة/)
  })

  it('renders the boundary day as a weekday, the rule in Arabic, and neither as a raw value', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(PHOSPHATE_MORNING)

    // `boundary_day` is an ISO WEEKDAY (PD-59), not an index into the cycle: read as "the
    // day number inside the cycle" it is always 0 and says nothing, and read as a weekday
    // and enforced it is the reason every six-hour day in the corpus is a Sunday — all 58
    // of them. `7` is Sunday; the prototype prints the integer.
    expect(
      definitionText(PHOSPHATE_MORNING),
      'the boundary day is not stated as the weekday blocks turn over on',
    ).toMatch(/أحد/)
    // `transition_day_rule` is `double_shift | enforced_rest | split_at_handover`, stored
    // in English because it is a database CHECK. Those are three phrases no Arabic-speaking
    // planner should be shown — and «enforced_rest» beside a twelve-hour day reads as a
    // state, wrongly.
    expect(definitionText(PHOSPHATE_MORNING), 'the transition-day rule is not named in Arabic').toMatch(
      /تقسيم عند التسليم/,
    )

    // And the cycle gate §3.3 generates from claims NO boundary weekday: `[work 6, rest 1]`
    // puts its second segment six days after the anchor, and both `createCycleSchema` and
    // `cycle_boundaries_aligned()` refuse a `boundary_day` on a sequence like that. A
    // screen that prints a number here is stating a claim the database would not accept.
    await selectCycle(CEMENTRA_6X1)
    expect(definitionText(CEMENTRA_6X1), 'the rule of the selected cycle is not the one it carries').toMatch(
      /راحة إجبارية/,
    )
    expect(
      definitionText(CEMENTRA_6X1),
      'a cycle that claims no boundary weekday is being given one anyway',
    ).not.toMatch(/أحد|إثنين|ثلاثاء|أربعاء|خميس|جمعة|سبت/)
    // …and SAYS so, rather than leaving the space empty. `boundary_day: null` is a claim the
    // cycle makes — «these blocks do not turn over on a weekday» — and the negative above is
    // satisfied just as well by a field nobody rendered, which is the other reading of a
    // blank: «somebody has not filled this in yet». The two are not the same fact about a
    // cycle somebody is about to generate 403 days from.
    expect(
      definitionText(CEMENTRA_6X1),
      'the «no boundary weekday» state is not stated at all — the weekday is merely absent',
    ).toMatch(/لا يوجد/)

    for (const raw of ['split_at_handover', 'enforced_rest', 'double_shift', 'monthly_slice']) {
      expect(
        screen.queryAllByText(new RegExp(raw)),
        `«${raw}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
  })

  it("shows the API's Arabic message when the read is refused, and no fixture behind it", async () => {
    serveSeededState()
    serve('GET', /^\/api\/cycles$/, { status: 403, body: READ_DENIED })
    mount()

    // `rostering.cycle.read` is denied to `external_client_rep` and `data_entry`
    // (`api/test/authz/matrix.ts`). The permission column on `ScreenDef` keeps R-2 out of
    // their sidebar, but the sidebar is not the security boundary — the API is — and a
    // screen reached by a bookmark must say what the server said.
    await waitFor(() => expect(screen.getAllByText(READ_DENIED.message_ar).length).toBeGreaterThan(0))
    expect(screen.queryAllByText(CEM_CYCLE_NAME)).toHaveLength(0)
    expect(screen.queryAllByText('دورة سمنترا الثلاثية')).toHaveLength(0)
  })

  it('shows an empty list when the server has none, not the five it used to have', async () => {
    serveSeededState()
    serve('GET', /^\/api\/cycles$/, { body: listOf([]) })
    mount()

    // A legal entity with no cycles yet is the first screen of a fresh install. The failure
    // this guards is not cosmetic: a demo list rendered over an empty database invites
    // somebody to press *generate* on a cycle that does not exist, and the 404 arrives
    // after they have chosen a range and a pattern code.
    await waitFor(() =>
      expect(
        screen.queryAllByText('دورة الفوسفات A1 (4×12 / 4 راحة)'),
        'the server returned no cycles and the screen showed the fixture anyway',
      ).toHaveLength(0),
    )
    expect(screen.getAllByText(/لا توجد دورات|لا يوجد دورات/).length).toBeGreaterThan(0)
  })
})

// ── the 28-day projection ───────────────────────────────────────────────────

describe('the projection is the cycle, not a drawing of one', () => {
  it('uses the shift the sequence names and the phase the anchor sets', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    // The projection starts on a date the cycle rests: `(date − anchor) mod 7 === 6`. The
    // start is computed from the clock and from the ANCHOR, never written down — that is
    // the point of the test. `projectDays()` phases the cycle from whatever the user typed
    // (`pos = i % period`), so its first cell is always the first slot of the sequence, and
    // the whole 28-day picture is off by however far the typed date sits from the anchor.
    // PD-58 exists because that error is invisible: every total still looks plausible.
    const start = datesBetween(monthStart(1), monthEnd(1)).find(
      (date) => mod(daysSince(CEM_ANCHOR, date), 7) === 6,
    )
    if (!start) throw new Error('no rest-phase day next month — impossible for a 7-day cycle')
    fireEvent.change(fieldControl(/من تاريخ/, cardTitled(/معاينة الدورة على التقويم/)), { target: { value: start } })

    await waitFor(() => expect(projectionCells()).toHaveLength(28))
    const cells = projectionCells()
    expect(
      statesHours(cellHours(cells[0]), 28_800),
      'the projection opens on a rest day of this cycle and shows it as worked — it is phased from the typed date, not the anchor',
    ).toBe(false)
    expect(
      statesHours(cellHours(cells[1]), 28_800),
      'the day after the rest day is not showing the shift’s eight hours',
    ).toBe(true)
    expect(cells[1].textContent).toContain('نهاري سمنترا')
    expect(cells[1].textContent).toContain('07:00–15:00')
    expect(cells[1].textContent?.match(/07:00–15:00/g)).toHaveLength(1)

    // Four rest days and twenty-four eight-hour days in twenty-eight — and not one twelve.
    // Twelve is `projectDays()`'s constant, and on a Cementra cycle it is a lie told in a
    // monospace number: the shift's window is 07:00–15:00 and its `nominal_seconds` is
    // 28,800.
    const worked = cells.filter((cell) => statesHours(cellHours(cell), 28_800))
    expect(worked, 'the projection is not counting this cycle’s work days').toHaveLength(24)
    expect(
      cells.filter((cell) => statesHours(cellHours(cell), 43_200)),
      'the projection is showing twelve-hour days for an eight-hour shift',
    ).toHaveLength(0)
    expect(mutations(), 'drawing the projection sent something to the server').toHaveLength(0)
  })
})

describe('the projection shows the generator’s boundary days, not a plain 12 h / rest picture', () => {
  async function projectFromDate(row: CycleRow, from: string) {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(row)
    fireEvent.change(fieldControl(/من تاريخ/, cardTitled(/معاينة الدورة على التقويم/)), { target: { value: from } })
    await waitFor(() => expect(projectionCells()).toHaveLength(28))
    return projectionCells()
  }

  it('morning cycle: 6 h entry 12:00–18:00, six 12 h days, 6 h exit 06:00–12:00, six rest days', async () => {
    // 2026-09-13 is 252 = 18 × 14 days after the anchor: cycle position 0.
    const cells = await projectFromDate(PHOSPHATE_MORNING, '2026-09-13')

    expect(statesHours(cellHours(cells[0]), 21_600), `the entry Sunday is not 6 h: ${cellHours(cells[0])} ${cells[0]!.textContent}`).toBe(true)
    expect(cells[0]!.getAttribute('data-boundary-role')).toBe('incoming')
    expect(cells[0]!.textContent).toContain('12:00–18:00')
    expect(cells[0]!.textContent?.match(/12:00–18:00/g)).toHaveLength(1)
    expect(cells[0]!.textContent).toContain('صباحي الفوسفات')
    expect(cells[0]!.textContent).toContain('دخول')

    for (let i = 1; i <= 6; i++) {
      expect(statesHours(cellHours(cells[i]), 43_200), `day ${i + 1} of the block is not a whole 12 h shift`).toBe(true)
      expect(cells[i]!.getAttribute('data-boundary-role')).toBeNull()
    }

    expect(statesHours(cellHours(cells[7]), 21_600), 'the exit Sunday is shown as rest instead of the leaving 6 h').toBe(true)
    expect(cells[7]!.getAttribute('data-boundary-role')).toBe('outgoing')
    expect(cells[7]!.textContent).toContain('06:00–12:00')
    expect(cells[7]!.textContent?.match(/06:00–12:00/g)).toHaveLength(1)
    expect(cells[7]!.textContent).toContain('خروج')

    for (let i = 8; i <= 13; i++) {
      expect(statesHours(cellHours(cells[i]), 21_600) || statesHours(cellHours(cells[i]), 43_200), `day ${i + 1} should rest`).toBe(false)
      expect(cells[i]!.getAttribute('data-boundary-role')).toBeNull()
    }
    // and the cycle repeats: day 15 is the next entry Sunday
    expect(cells[14]!.getAttribute('data-boundary-role')).toBe('incoming')
  })

  it('the evening block transfers whole: 12 h nights with no entry/exit half and no exit day', async () => {
    // Position 14 of the 28-day flipping cycle — the first evening day (18:00 is the window's own edge).
    const cells = await projectFromDate(PHOSPHATE_FLIPPING, '2026-09-27')

    for (let i = 0; i <= 6; i++) {
      expect(statesHours(cellHours(cells[i]), 43_200), `evening day ${i + 1} is not a whole 12 h shift`).toBe(true)
      expect(cells[i]!.getAttribute('data-boundary-role'), 'the evening block must not split').toBeNull()
    }
    for (let i = 7; i <= 13; i++) {
      expect(cells[i]!.getAttribute('data-boundary-role')).toBeNull()
      expect(statesHours(cellHours(cells[i]), 43_200)).toBe(false)
      expect(statesHours(cellHours(cells[i]), 21_600)).toBe(false)
    }
    expect(cells.some((cell, i) => i < 14 && /دخول|خروج/.test(cell.textContent ?? ''))).toBe(false)
    // the next morning block (position 0 of the cycle) still opens with its entry half
    expect(cells[14]!.getAttribute('data-boundary-role')).toBe('incoming')
  })
})

// ── writing a cycle (POST/PUT /cycles) ──────────────────────────────────────

describe('a cycle is written through the API, not into local state', () => {
  it('PUTs the whole row when the transition-day rule changes, and re-reads it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(PHOSPHATE_MORNING)

    chooseOption(fieldControl(/قاعدة يوم الانتقال/, cardTitled(/التسلسل/)), /راحة إجبارية/)
    const readsBefore = callsTo('GET', /^\/api\/cycles/).length
    fireEvent.click(within(cardTitled(/التسلسل/)).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/cycles\//)
      // The prototype answers a save with `setConfirm('تم حفظ تسلسل …')` and nothing else:
      // a toast that confirms a change that was never sent anywhere, and that disappears
      // after 2.4 s leaving the screen showing a cycle the server has never heard of.
      if (requests.length === 0) throw new Error('the sequence editor saved nothing to the server')
      return requests
    })
    expect(put?.path).toBe(`/api/cycles/${PHOS_MORNING_CYCLE}`)
    expect(put?.body?.['transition_day_rule'], 'the rule the user chose did not reach the server').toBe(
      'enforced_rest',
    )

    // `updateCycleSchema` IS `createCycleSchema` — a `PUT` is a FULL REPLACEMENT, not a
    // patch. That is not a stylistic choice: `boundary_day`, `scope_department_id` and
    // `transition_day_rule` all carry `.default()`, so a body that simply does not mention
    // `boundary_day` writes NULL over the weekday claim every six-hour Sunday rests on, and
    // one that omits `anchor_date` fails validation rather than silently re-phasing the
    // cycle — the two failures are not symmetrical and only one of them is loud.
    expect(put?.body?.['boundary_day'], 'the PUT dropped the boundary weekday').toBe(7)
    expect(put?.body?.['anchor_date'], 'the PUT dropped the anchor the cycle is phased from').toBe(PHOS_ANCHOR)
    expect(put?.body?.['cycle_length_days']).toBe(14)
    expect(put?.body?.['code']).toBe('CY-PHOS-M')
    expect(put?.body?.['name_ar']).toBe(PHOS_MORNING_NAME)
    expect(put?.body?.['scope_site_id']).toBe(PHOS_SITE)
    expect(put?.body?.['shift_sequence'], 'the PUT re-stated the sequence as something else').toEqual([
      { shift_type_id: SH_MORNING, days: 7 },
      { shift_type_id: null, days: 7 },
    ])
    // PD-60 again, from the write side: there is nothing to send.
    expect(put?.body, 'the body carries a flipping flag the model does not have').not.toHaveProperty('flipping')
    expect(idempotencyKeyOf(put!), 'the save went out without an Idempotency-Key').toBeTruthy()

    // The list is the source of truth, so the mutation invalidates it rather than pushing
    // the response into local state — otherwise the screen and the server drift the moment
    // anybody else edits a cycle too.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/cycles/).length,
        'the cycle was not re-read from the server after the save',
      ).toBeGreaterThan(readsBefore),
    )
  })

  it('never sends a sequence with a hole in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    // Six work days become five while the cycle is still seven days long. `createCycleSchema`'s
    // own refinement refuses it — *"the sequence covers 6 days but the cycle is 7"* — and
    // `cycle_definition_sequence_covers_cycle` refuses it again in the database. §5 binds
    // these forms to the contracts' Zod schema, the same schema the API validates with,
    // precisely so the refusal arrives as a field error rather than as a 422 after the
    // round trip. A cycle with a hole generates a year of days that silently skip one.
    fireEvent.change(fieldControls(/عدد الأيام/, cardTitled(/التسلسل/))[0]!, { target: { value: '5' } })
    // Pressed if it is offered at all: an editor that disables save while the sequence does
    // not cover its cycle is a correct answer to the same requirement, and this case is
    // about what reaches the SERVER either way.
    const save = within(cardTitled(/التسلسل/)).queryAllByRole('button', { name: /حفظ/ })[0]
    if (save) fireEvent.click(save)

    expect(
      callsTo('PUT', /^\/api\/cycles\//),
      'a sequence that does not cover its cycle was posted to the server',
    ).toHaveLength(0)
    expect(
      norm(cardTitled(/التسلسل/).textContent),
      'the editor reports a save that never happened — the prototype’s «تم حفظ تسلسل …» toast',
    ).not.toMatch(/تم حفظ/)
  })

  it('creates a cycle through POST /cycles and re-reads the list', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    const readsBefore = callsTo('GET', /^\/api\/cycles$/).length

    fireEvent.click(actionButton(/دورة جديدة/, 'spec §4 gives R-2 POST /cycles'))
    fireEvent.change(fieldControl(/الرمز/, openDialog()), { target: { value: 'CY-SHD-7X0' } })
    fireEvent.change(fieldControl(/الاسم بالعرب/, openDialog()), { target: { value: 'الشت داون — تشغيل مستمر' } })
    chooseOption(fieldControl(/الموقع/, openDialog()), new RegExp(CEM_SITE_NAME))
    await waitFor(() => chooseOption(fieldControl(/النطاق/, openDialog()), /صيانة سمنترا/))
    fireEvent.change(fieldControl(/طول الدورة/, openDialog()), { target: { value: '7' } })
    fireEvent.change(fieldControl(/تاريخ بداية الدورة/, openDialog()), { target: { value: monthStart(1) } })
    chooseOption(fieldControl(/الشفت/, openDialog()), /نهاري سمنترا/)
    fireEvent.change(fieldControl(/عدد الأيام/, openDialog()), { target: { value: '7' } })
    fireEvent.click(within(openDialog()).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/cycles$/)
      if (posts.length === 0) throw new Error('the new-cycle form sent nothing')
      return posts
    })
    expect(post?.body?.['code']).toBe('CY-SHD-7X0')
    expect(post?.body?.['name_ar']).toBe('الشت داون — تشغيل مستمر')
    // The site is an id, taken from `GET /sites`, never the label the user read (INV-8).
    expect(post?.body?.['scope_site_id'], 'the site went out as something other than its id').toBe(CEM_SITE)
    // Q-28: the department chosen in «النطاق», as its id.
    expect(post?.body?.['scope_department_id'], 'the chosen department did not go out as the cycle scope').toBe(CEM_MAINT_DEPT)
    // `cycle_length_days` and `days` are `z.int()`: a form that submits the input's string
    // value — which is what an uncontrolled number input hands you — is answered with a 422
    // that reads like an arithmetic error.
    expect(post?.body?.['cycle_length_days'], 'the cycle length went out as a string').toBe(7)
    expect(post?.body?.['anchor_date']).toBe(monthStart(1))
    expect(post?.body?.['shift_sequence'], 'the segment did not go out as {shift_type_id, days}').toEqual([
      { shift_type_id: SH_CEM_DAY, days: 7 },
    ])
    expect(post?.body, 'the body carries a flipping flag the model does not have').not.toHaveProperty('flipping')
    expect(idempotencyKeyOf(post!), 'the create went out without an Idempotency-Key').toBeTruthy()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/cycles$/).length,
        'the list was not re-read after the cycle was created',
      ).toBeGreaterThan(readsBefore),
    )
  })

  it('creates a 4 work + 4 rest cycle from two segments, and holds save until they cover the length', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))

    fireEvent.click(actionButton(/دورة جديدة/, 'spec §4 gives R-2 POST /cycles'))
    fireEvent.change(fieldControl(/الرمز/, openDialog()), { target: { value: 'CY-NUR-4X4' } })
    fireEvent.change(fieldControl(/الاسم بالعرب/, openDialog()), { target: { value: 'تمريض — أربعة وأربعة' } })
    chooseOption(fieldControl(/الموقع/, openDialog()), new RegExp(CEM_SITE_NAME))
    chooseOption(fieldControl(/النطاق/, openDialog()), /كل أقسام الموقع/)
    fireEvent.change(fieldControl(/طول الدورة/, openDialog()), { target: { value: '8' } })
    fireEvent.change(fieldControl(/تاريخ بداية الدورة/, openDialog()), { target: { value: monthStart(1) } })
    chooseOption(fieldControl(/الشفت/, openDialog()), /نهاري تمريض 12/)
    fireEvent.change(fieldControl(/عدد الأيام/, openDialog()), { target: { value: '4' } })

    // One segment of four days on an eight-day cycle: the sequence has a hole, so the
    // dialog says how much is covered, says it is short, and does not offer save.
    const save = () => within(openDialog()).getByRole('button', { name: /^حفظ$/ }) as HTMLButtonElement
    expect(norm(openDialog().textContent)).toContain('تم تغطية 4 من 8 أيام')
    expect(norm(openDialog().textContent)).toMatch(/أقصر من الدورة — ينقصه 4 أيام/)
    expect(save().disabled, 'save is offered on a sequence that covers half its cycle').toBe(true)

    // The second segment. It is chosen as a shift first and then switched to «راحة», so
    // the explicit rest option — not merely an untouched picker — is what sends null.
    fireEvent.click(within(openDialog()).getByRole('button', { name: /إضافة قطعة/ }))
    const shifts = () => fieldControls(/الشفت/, openDialog())
    const days = () => fieldControls(/عدد الأيام/, openDialog())
    expect(shifts()).toHaveLength(2)
    chooseOption(shifts()[1]!, /نهاري تمريض 12/)
    // Anchored on its hint: the transition-rule select's «راحة إجبارية» is also an option.
    chooseOption(shifts()[1]!, /^راحة\s*بدون شفت$/)
    expect(controlId(shifts()[1]!), 'the rest option carries a shift id').toBe('')

    // Too long is refused as clearly as too short.
    fireEvent.change(days()[1]!, { target: { value: '5' } })
    expect(norm(openDialog().textContent)).toContain('تم تغطية 9 من 8 أيام')
    expect(norm(openDialog().textContent)).toMatch(/أطول من الدورة بـ 1 يوم/)
    expect(save().disabled).toBe(true)

    fireEvent.change(days()[1]!, { target: { value: '4' } })
    expect(norm(openDialog().textContent)).toContain('تم تغطية 8 من 8 أيام')
    expect(save().disabled, 'save stays withheld on a sequence that covers its cycle exactly').toBe(false)
    expect(callsTo('POST', /^\/api\/cycles$/), 'nothing may be sent before save is pressed').toHaveLength(0)
    fireEvent.click(save())

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/cycles$/)
      if (posts.length === 0) throw new Error('the new-cycle form sent nothing')
      return posts
    })
    expect(post?.body?.['cycle_length_days']).toBe(8)
    // Q-28: site-wide is sent as an explicit null — the key is present, not left out.
    expect(post?.body, 'a site-wide choice must be sent, not omitted').toHaveProperty('scope_department_id', null)
    expect(post?.body?.['shift_sequence'], 'the two segments did not go out in order, rest as null').toEqual([
      { shift_type_id: SH_NUR_D12, days: 4 },
      { shift_type_id: null, days: 4 },
    ])
    await waitFor(() => expect(dialogIsOpen(), 'the dialog stayed open after the create succeeded').toBe(false))
  })

  it('makes the scope an explicit choice: nothing is sent until a department or «كل أقسام الموقع» is picked (Q-28)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))

    fireEvent.click(actionButton(/دورة جديدة/, 'spec §4 gives R-2 POST /cycles'))
    const scope = () => fieldControl(/النطاق/, openDialog()) as HTMLSelectElement
    expect(scope().disabled, 'the scope is offered before a site says which departments exist').toBe(true)

    fireEvent.change(fieldControl(/الرمز/, openDialog()), { target: { value: 'CY-NO-SCOPE' } })
    fireEvent.change(fieldControl(/الاسم بالعرب/, openDialog()), { target: { value: 'دورة بلا نطاق' } })
    chooseOption(fieldControl(/الموقع/, openDialog()), new RegExp(CEM_SITE_NAME))
    fireEvent.change(fieldControl(/طول الدورة/, openDialog()), { target: { value: '7' } })
    fireEvent.change(fieldControl(/تاريخ بداية الدورة/, openDialog()), { target: { value: monthStart(1) } })
    chooseOption(fieldControl(/الشفت/, openDialog()), /نهاري سمنترا/)
    fireEvent.change(fieldControl(/عدد الأيام/, openDialog()), { target: { value: '7' } })

    // Only the chosen site's departments, beside the explicit site-wide option.
    await waitFor(() => expect(within(scope()).queryByRole('option', { name: /صيانة سمنترا/ })).not.toBeNull())
    const offered = Array.from(scope().options).map((option) => norm(option.textContent))
    expect(offered).toEqual(['— اختر —', 'كل أقسام الموقع', 'صيانة سمنترا', 'تشغيل سمنترا'])
    expect(scope().value, 'an untouched scope must not read as a choice').toBe('')

    fireEvent.click(within(openDialog()).getByRole('button', { name: /^حفظ$/ }))
    expect(norm(openDialog().textContent)).toMatch(/اختر النطاق/)
    expect(callsTo('POST', /^\/api\/cycles$/), 'a cycle with no chosen scope was sent').toHaveLength(0)

    // Changing the site clears the scope — a department of the old site is not carried over.
    chooseOption(scope(), /تشغيل سمنترا/)
    chooseOption(fieldControl(/الموقع/, openDialog()), new RegExp(PHOS_SITE_NAME))
    expect(scope().value).toBe('')
  })

  it('shows every cycle’s scope in the list and in the editor (Q-28)', async () => {
    serveSeededState()
    cycles = [
      ...CYCLE_ROWS,
      cycle({
        id: '01JCYCLE0000000000CEMMNT1',
        scope_site_id: CEM_SITE,
        scope_department_id: CEM_MAINT_DEPT,
        code: 'CY-CEM-MNT',
        name_ar: 'صيانة سمنترا — أربعة وأربعة',
        cycle_length_days: 8,
        anchor_date: CEM_ANCHOR,
        shift_sequence: [{ shift_type_id: SH_CEM_DAY, days: 4 }, { shift_type_id: null, days: 4 }],
      }),
    ]
    mount()

    await waitFor(() => expect(norm(cycleEntry('CY-CEM-MNT').textContent)).toContain('صيانة سمنترا'))
    expect(norm(cycleEntry('CY-CEM-6X1').textContent)).toContain('كل أقسام الموقع')

    fireEvent.click(cycleEntry('CY-CEM-MNT'))
    await waitFor(() =>
      expect(norm(screen.getByTestId(TESTIDS.r2.cycleScope).textContent)).toMatch(
        new RegExp(`${CEM_SITE_NAME} — صيانة سمنترا.*لهذا القسم فقط`),
      ),
    )
    fireEvent.click(cycleEntry('CY-CEM-6X1'))
    await waitFor(() =>
      expect(norm(screen.getByTestId(TESTIDS.r2.cycleScope).textContent)).toMatch(/كل أقسام الموقع.*لكل أقسام الموقع/),
    )
  })

  it('edits a single-segment cycle into 4 work + 4 rest, adding and removing segments', async () => {
    // The shape the one-segment create dialog could produce: eight days, all work.
    const allWork: CycleRow = cycle({
      id: '01JCYCLE0000000000NURALL8',
      scope_site_id: CEM_SITE,
      code: 'CY-NUR-8',
      name_ar: 'تمريض — ثمانية أيام عمل',
      cycle_length_days: 8,
      anchor_date: '2026-10-05',
      shift_sequence: [{ shift_type_id: SH_NUR_D12, days: 8 }],
    })
    serveSeededState()
    cycles = [...cycles, allWork]
    mount()
    await waitFor(() => cycleEntry('CY-NUR-8'))
    await selectCycle(allWork)

    const editor = () => cardTitled(/التسلسل/)
    const save = () => within(editor()).getByRole('button', { name: /^حفظ$/ }) as HTMLButtonElement
    expect(norm(editor().textContent)).toContain('تم تغطية 8 من 8 أيام')
    expect(within(editor()).getByRole('button', { name: /حذف القطعة 1/ })).toHaveProperty('disabled', true)

    fireEvent.change(fieldControls(/عدد الأيام/, editor())[0]!, { target: { value: '4' } })
    expect(norm(editor().textContent)).toContain('تم تغطية 4 من 8 أيام')
    expect(save().disabled).toBe(true)

    // Two segments added, the surplus one removed — a new segment starts as rest.
    fireEvent.click(within(editor()).getByRole('button', { name: /إضافة قطعة/ }))
    fireEvent.click(within(editor()).getByRole('button', { name: /إضافة قطعة/ }))
    expect(fieldControls(/الشفت/, editor())).toHaveLength(3)
    fireEvent.click(within(editor()).getByRole('button', { name: /حذف القطعة 3/ }))
    expect(fieldControls(/الشفت/, editor())).toHaveLength(2)
    expect(selectedText(fieldControls(/الشفت/, editor())[1]!), 'a new segment does not read as rest').toMatch(/راحة/)

    fireEvent.change(fieldControls(/عدد الأيام/, editor())[1]!, { target: { value: '4' } })
    expect(norm(editor().textContent)).toContain('تم تغطية 8 من 8 أيام')
    expect(save().disabled).toBe(false)
    fireEvent.click(save())

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/cycles\//)
      if (requests.length === 0) throw new Error('the sequence editor saved nothing to the server')
      return requests
    })
    expect(put?.path).toBe(`/api/cycles/${allWork.id}`)
    expect(put?.body?.['cycle_length_days'], 'the editor changed the explicit cycle length').toBe(8)
    expect(put?.body?.['shift_sequence']).toEqual([
      { shift_type_id: SH_NUR_D12, days: 4 },
      { shift_type_id: null, days: 4 },
    ])
  })

  it('explains «تاريخ بداية الدورة» in a help modal that opens and closes, and touches nothing else', async () => {
    serveSeededState()
    mount()
    fireEvent.click(actionButton(/دورة جديدة/, 'spec §4 gives R-2 POST /cycles'))

    const trigger = within(openDialog()).getByRole('button', { name: /شرح تاريخ بداية الدورة/ })
    expect(dialogIsOpen(), 'the create-cycle dialog itself counts as open before the hint is touched').toBe(true)

    fireEvent.click(trigger)
    const help = await waitFor(() => {
      const dialogs = document.querySelectorAll('.fixed.inset-0.z-50')
      // The create-cycle Modal is still mounted underneath; the help Modal is the SECOND one.
      const [, second] = Array.from(dialogs)
      if (!second) throw new Error('the help trigger did not open a second Modal')
      return second as HTMLElement
    })
    expect(norm(help.textContent), 'the modal does not name the field it explains').toContain('تاريخ بداية الدورة')
    expect(
      norm(help.textContent),
      'the modal does not say the date is day one of the cycle, used to project future dates',
    ).toMatch(/اليوم الأول.*تكرر الدورة/)
    expect(
      norm(help.textContent),
      'the modal does not disclaim the contract/assignment start date',
    ).toContain('ليس بالضرورة')
    expect(norm(help.textContent), 'the modal drops the worked example').toMatch(/2026-10-05/)

    // Closing the hint must not close the create-cycle form behind it, and must not touch
    // the field it explains — this is a UI-only explanation, never a value. `Modal`'s own
    // close control is an icon-only button in its header (`src/ui/Modal.tsx`), with no
    // accessible name of its own to query by.
    const closeButton = help.querySelector<HTMLButtonElement>('header button')
    if (!closeButton) throw new Error('the help modal has no close control in its header')
    fireEvent.click(closeButton)
    await waitFor(() =>
      expect(document.querySelectorAll('.fixed.inset-0.z-50')).toHaveLength(1),
    )
    expect(dialogIsOpen(), 'closing the hint closed the create-cycle dialog too').toBe(true)
    expect(controlValue(fieldControl(/تاريخ بداية الدورة/, openDialog())), 'the hint wrote into the anchor field').toBe('')
  })
})

// ── generate (gate.md §3 check 3) ───────────────────────────────────────────

describe('generate answers with its own preview (CONVENTIONS §4)', () => {
  // 0735: the range is a preview/snapshot; it is not where the cycle begins, and assignments
  // follow the cycle beyond it — the dialog must say so next to the range fields.
  it('tells the user the range does not start the cycle nor bound an assignment', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)
    fireEvent.click(actionButton(/توليد/, 'the generate dialog opens from this screen'))
    const note = within(openDialog()).getByTestId(TESTIDS.r2.generateRangeNote)
    expect(note.textContent).toContain('لا يغيّر بداية الدورة')
    expect(note.textContent).toContain('يتبع الدورة طوال مدة إسناده')
  })

  it('posts the range, the period kind as the API enum, and one pattern code per crew offset', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    fireEvent.click(actionButton(/توليد/, 'gate.md §3.3 generates a monthly slice from this screen'))
    fillGenerate({ from: monthStart(1), to: monthEnd(1), kind: /شريحة شهرية/, code: CEM_PATTERN_CODE })

    const post = await generationSent(CEM_CYCLE)
    expect(post.body?.['from']).toBe(monthStart(1))
    expect(post.body?.['to']).toBe(monthEnd(1))
    // The user picks «شريحة شهرية»; `period_kind` is `monthly_slice`. A screen that puts the
    // label on the body is answered with a 422 by `generateSchema`'s enum — and if it were
    // ever accepted, `roster_pattern.period_kind` is what BR-14 identity is keyed on, so the
    // wrong value there makes "A1 in July" and "A1 for the year" the same row.
    expect(post.body?.['period_kind'], 'the period kind did not reach the server as its enum value').toBe(
      'monthly_slice',
    )
    // PD-77: `pattern_codes` is REQUIRED by the contract even though spec §4's prose does
    // not mention it, and the schema refuses a request whose codes and offsets differ in
    // length — one code per offset, in the same order, because each offset produces its own
    // pattern and a pattern with no code of its own cannot be found again.
    expect(post.body?.['pattern_codes'], 'the generated pattern was given no code').toEqual([CEM_PATTERN_CODE])
    // `crew_offsets` carries `.default([0])`, so a dialog with no crew-offset control of its
    // own may legally leave it off the body and let the schema fill it — asserting it must be
    // present would be this file inventing a requirement the contract does not have. What the
    // dialog may NOT do is send a list of a different length from `pattern_codes`:
    // `generateSchema`'s refinement refuses that outright («one pattern code per crew offset,
    // in the same order»), because each offset produces its own pattern and a pattern with no
    // code of its own cannot be found again.
    const offsets = post.body?.['crew_offsets']
    if (offsets !== undefined) {
      expect(Array.isArray(offsets), 'crew_offsets went out as something other than an array').toBe(true)
      expect(
        (offsets as unknown[]).length,
        'crew_offsets and pattern_codes disagree in length — generateSchema refuses that',
      ).toBe((post.body?.['pattern_codes'] as unknown[]).length)
    }
    expect(idempotencyKeyOf(post), 'the generation went out without an Idempotency-Key').toBeTruthy()
  })

  it('shows the per-month المطلوب before the dialog can be dismissed (gate §3.3)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    fireEvent.click(actionButton(/توليد/, 'gate.md §3.3 generates a monthly slice from this screen'))
    fillGenerate({ from: monthStart(1), to: monthEnd(1), kind: /شريحة شهرية/, code: CEM_PATTERN_CODE })
    await generationSent(CEM_CYCLE)

    // gate.md §3 check 3, verbatim: *the dialog shows the per-month المطلوب BEFORE closing*.
    // CONVENTIONS §4 states the law it comes from — «a bulk endpoint that only says ok is a
    // defect» — and a generated month is a few hundred `pattern_day` rows nobody will read
    // afterwards. The one moment a human can still check them is this dialog, so the dialog
    // must survive the response.
    const month = CEM_SLICE.months[0]
    if (!month) throw new Error('the fixture generated no month')
    await waitFor(() =>
      expect(
        statesHours(openDialog().textContent, month.required_seconds),
        'the generation finished and the dialog never stated the المطلوب it produced',
      ).toBe(true),
    )
    expect(dialogIsOpen(), 'the dialog closed on its own before anybody had read the summary').toBe(true)

    const dialog = openDialog()
    const shown = norm(dialog.textContent)
    expect(shown, 'the summary does not say which month the hours belong to').toMatch(
      new RegExp(monthLabels(month.period).map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')),
    )
    expect(shown, 'the summary does not name المطلوب').toMatch(/المطلوب/)
    expect(shown, 'the summary does not name ساعات الروستر beside it').toMatch(/ساعات الروستر|روستر/)
    // The raw pattern code is an internal key — the summary names the pattern, never its code.
    expect(shown, 'the summary printed the raw pattern code at the user').not.toContain(CEM_PATTERN_CODE)
    // Hours, never the seconds the wire carried.
    expect(shown, 'the summary printed raw seconds at the user').not.toContain(String(month.required_seconds))
    // A generation that changed something says so — the other half of the `unchanged` pair
    // below.
    expect(shown, 'the dialog does not say the generation produced anything').toMatch(/تم التوليد/)

    // And it closes only when somebody dismisses it.
    fireEvent.click(within(dialog).getByRole('button', { name: /إغلاق|تم$|حسناً|موافق/ }))
    await waitFor(() => expect(dialogIsOpen()).toBe(false))
  })

  it('states المطلوب and ساعات الروستر as the two different quantities they are', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(PHOSPHATE_MORNING)

    fireEvent.click(actionButton(/توليد/, 'gate.md §3.3 generates from this screen'))
    fillGenerate({
      from: PHOSPHATE_RANGE_FROM,
      to: PHOSPHATE_RANGE_TO,
      // PD-77: the CONTRACT accepts `date_range`, and where §4's prose and the Zod schema
      // disagree the schema wins — it is what validates the request and what the form binds
      // to.
      kind: /مدى تواريخ/,
      code: PHOS_PATTERN_CODE,
    })
    const post = await generationSent(PHOS_MORNING_CYCLE)
    expect(post.body?.['period_kind']).toBe('date_range')

    await waitFor(() => expect(dialogIsOpen()).toBe(true))
    await waitFor(() => expect(openDialog().textContent).toContain('تم التوليد'))

    // THE POSITIVE CONTROL. One public holiday sits inside a work block of the middle
    // month: `pattern_day` keeps its hours, المطلوب excludes them and `roster_hours`
    // includes them (PRD-INV-22 — v1.0 used one word for both, and that is the defect v1.1
    // corrected). So the first and last months read the same number twice, and a dialog
    // that renders one column under two headings passes those two; the middle month is
    // exactly one twelve-hour day apart, and the same dialog fails it.
    for (const month of PHOS_RANGE.months) {
      const others = PHOSPHATE_PERIODS.filter((candidate) => candidate !== month.period)
      const row = monthRow(month.period, others)
      expect(
        statesHours(row.textContent, month.required_seconds),
        `the summary does not state ${month.period}'s المطلوب against that month`,
      ).toBe(true)
      expect(
        statesHours(row.textContent, month.roster_seconds),
        `the summary does not state ${month.period}'s ساعات الروستر against that month`,
      ).toBe(true)
    }

    const holidayMonth = PHOS_RANGE.months.find((month) => month.period === HOLIDAY_DATE.slice(0, 7))
    if (!holidayMonth) throw new Error('the fixture put its holiday outside the generated range')
    expect(
      holidayMonth.roster_seconds - holidayMonth.required_seconds,
      'the fixture no longer differs by one public-holiday day — the control has stopped controlling',
    ).toBe(43_200)
    const holidayRow = monthRow(
      holidayMonth.period,
      PHOSPHATE_PERIODS.filter((candidate) => candidate !== holidayMonth.period),
    )
    expect(
      statesHours(holidayRow.textContent, holidayMonth.required_seconds) &&
        statesHours(holidayRow.textContent, holidayMonth.roster_seconds),
      'the public-holiday month shows one number under both headings — المطلوب and roster_hours are not the same quantity',
    ).toBe(true)
  })

  it('reports the days the server counted, including the boundary splits', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(PHOSPHATE_MORNING)

    fireEvent.click(actionButton(/توليد/, 'gate.md §3.3 generates from this screen'))
    fillGenerate({
      from: PHOSPHATE_RANGE_FROM,
      to: PHOSPHATE_RANGE_TO,
      kind: /مدى تواريخ/,
      code: PHOS_PATTERN_CODE,
    })
    await generationSent(PHOS_MORNING_CYCLE)

    // `boundary_split_days` is what makes «58/58 boundary Sundays» a number a human can
    // check rather than a property of a fixture, and it is generated — a consequence of the
    // shift's handover moment falling strictly inside its window, never a stored rule. The
    // prototype computes its own: `boundary && transitionRule === 'تقسيم 6/6' ? 6 : 12`,
    // over a rule string the API does not have.
    await waitFor(() => {
      const shown = norm(openDialog().textContent)
      expect(shown, 'the summary does not report the boundary splits it generated').toMatch(
        new RegExp(`أيام الحد المقسومة[^\\d]{0,40}${PHOS_RANGE.boundary_split_days}`),
      )
    })
    const shown = norm(openDialog().textContent)
    expect(PHOS_RANGE.boundary_split_days, 'the fixture generated no split days to report').toBeGreaterThan(0)
    expect(shown, 'the summary does not report the work days').toMatch(
      new RegExp(`أيام العمل[^\\d]{0,40}${PHOS_RANGE.work_days}`),
    )
    expect(shown, 'the summary does not report the rest days').toMatch(
      new RegExp(`أيام الراحة[^\\d]{0,40}${PHOS_RANGE.rest_days}`),
    )
  })

  it('reads unchanged: true as «nothing changed», not as success', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    const generate = () => {
      fireEvent.click(actionButton(/توليد/, 'gate.md §3.3 generates a monthly slice from this screen'))
      fillGenerate({ from: monthStart(1), to: monthEnd(1), kind: /شريحة شهرية/, code: CEM_PATTERN_CODE })
    }

    generate()
    await generationSent(CEM_CYCLE)
    await waitFor(() => expect(norm(openDialog().textContent)).toMatch(/تم التوليد/))
    fireEvent.click(within(openDialog()).getByRole('button', { name: /إغلاق|تم$|حسناً|موافق/ }))
    await waitFor(() => expect(dialogIsOpen()).toBe(false))

    // THE POSITIVE CONTROL, second half. Generation is idempotent per `(cycle, range,
    // generator_version, crew_offset)` — the pattern rows are COMPARED, not replaced
    // (`generate-idempotent.spec.ts`), the audit event is written only when something
    // changed, and the controller answers 200 instead of 201. Re-running is therefore a
    // normal thing to do, and «تم التوليد» after a run that touched nothing is a false
    // statement about 403 rows: it invites somebody to go looking for the change they were
    // just told about.
    generate()
    await waitFor(() => {
      expect(callsTo('POST', new RegExp(`^/api/cycles/${CEM_CYCLE}/generate$`)).length).toBe(2)
    })
    await waitFor(() => expect(norm(openDialog().textContent)).toMatch(/لم يتغيّر شيء/))
    const shown = norm(openDialog().textContent)
    expect(shown, 'a generation that changed nothing is being reported as one that did').not.toMatch(/تم التوليد/)
    // The numbers are still the answer: "it did nothing" is what the plan already says, not
    // an absence of one.
    const month = CEM_SLICE.months[0]
    if (!month) throw new Error('the fixture generated no month')
    expect(
      statesHours(shown, month.required_seconds),
      'the unchanged answer dropped the المطلوب it came with',
    ).toBe(true)
  })

  it('says what the server said when a generation is refused, and invents no summary', async () => {
    serveSeededState()
    serve('POST', /^\/api\/cycles\/([^/]+)\/generate$/, { status: 403, body: GENERATE_DENIED })
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)

    fireEvent.click(actionButton(/توليد/, 'gate.md §3.3 generates a monthly slice from this screen'))
    fillGenerate({ from: monthStart(1), to: monthEnd(1), kind: /شريحة شهرية/, code: CEM_PATTERN_CODE })
    await generationSent(CEM_CYCLE)

    // `rostering.cycle.generate` is separated from `rostering.cycle.write` on purpose
    // (`api/test/authz/matrix.ts`): «editing a cycle is a proposal and generating from it is
    // what makes the proposal real for everybody assigned to the patterns it produces». A
    // site supervisor may read this screen and may not press this button, and the refusal
    // arrives from the server, not from the sidebar.
    await waitFor(() => expect(screen.getAllByText(GENERATE_DENIED.message_ar).length).toBeGreaterThan(0))
    expect(dialogIsOpen(), 'the dialog closed as though something had been generated').toBe(true)
    const shown = norm(openDialog().textContent)
    expect(shown, 'a refused generation is reported as a successful one').not.toMatch(/تم التوليد/)
    const month = CEM_SLICE.months[0]
    if (!month) throw new Error('the fixture generated no month')
    expect(
      statesHours(shown, month.required_seconds),
      'the dialog shows a المطلوب the server never computed — nothing was generated',
    ).toBe(false)
  })
})

// ── PD-628: generated state, regeneration in place, no accidental duplicate ─────

describe('R-2 states whether a cycle is generated, and regenerates in place', () => {
  const EXISTING: GeneratedCyclePattern = {
    roster_pattern_id: '01JPATTERN0000000000GENEX',
    code: CEM_PATTERN_CODE,
    crew_offset: 0,
    period_kind: 'monthly_slice',
    period_start: monthStart(1),
    period_end: monthEnd(1),
    created_at: '2026-09-01T08:00:00.000Z',
    last_generated_at: '2026-09-15T10:30:00.000Z',
  }

  function seedGenerated() {
    generated.set(CEM_CYCLE, [{ ...EXISTING }])
    cycles = cycles.map((row) =>
      row.id === CEM_CYCLE ? { ...row, generated_pattern_count: 1, last_generated_at: EXISTING.last_generated_at } : row,
    )
  }

  const stateOf = (code: string) =>
    within(cycleEntry(code)).getByTestId(TESTIDS.r2.generatedState)

  it('the list marks a generated cycle with its snapshot count and a never-generated one as such', async () => {
    serveSeededState()
    seedGenerated()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    expect(stateOf('CY-CEM-6X1').getAttribute('data-generated')).toBe('yes')
    expect(norm(stateOf('CY-CEM-6X1').textContent)).toContain('مولَّدة')
    expect(norm(stateOf('CY-CEM-6X1').textContent)).toContain('1')
    expect(stateOf(PHOSPHATE_MORNING.code).getAttribute('data-generated')).toBe('no')
    expect(norm(stateOf(PHOSPHATE_MORNING.code).textContent)).toContain('غير مولَّدة')
  })

  it('a never-generated cycle says Generate is needed before R-5; after generating it lists the snapshot', async () => {
    serveSeededState()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)
    const panel = await screen.findByTestId(TESTIDS.r2.generatedPatterns)
    await waitFor(() => expect(norm(panel.textContent)).toContain('لم تُولَّد أنماط من هذه الدورة بعد'))

    fireEvent.click(within(cardTitled(/توليد الأنماط/)).getByTestId(TESTIDS.r2.generate))
    fillGenerate({ from: monthStart(1), to: monthEnd(1), kind: /شريحة شهرية/, code: CEM_PATTERN_CODE })
    const mode = await within(openDialog()).findByTestId(TESTIDS.r2.generateMode)
    expect(mode.getAttribute('data-mode')).toBe('create')
    fireEvent.click(within(openDialog()).getByTestId(TESTIDS.r2.closeGenerate))

    const row = await within(screen.getByTestId(TESTIDS.r2.generatedPatterns)).findByTestId(TESTIDS.r2.generatedRow)
    expect(row.getAttribute('data-row-key')).toBe(CEM_PATTERN_CODE)
    expect(norm(row.textContent)).toContain(monthStart(1))
    expect(norm(row.textContent)).toContain(monthEnd(1))
    await waitFor(() => expect(stateOf('CY-CEM-6X1').getAttribute('data-generated')).toBe('yes'))
  })

  it('«إعادة التوليد» repeats the snapshot identity, so the server updates it instead of adding one', async () => {
    serveSeededState()
    seedGenerated()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)
    const row = await screen.findByTestId(TESTIDS.r2.generatedRow)
    expect(norm(row.textContent)).toContain('شريحة شهرية')
    fireEvent.click(within(row).getByTestId(TESTIDS.r2.regenerate))

    const dialog = openDialog()
    expect(controlValue(fieldControl(/من تاريخ/, dialog))).toBe(EXISTING.period_start)
    expect(controlValue(fieldControl(/إلى تاريخ/, dialog))).toBe(EXISTING.period_end)
    expect(controlValue(fieldControl(/نوع الفترة/, dialog))).toBe('monthly_slice')
    expect(controlValue(fieldControl(/رمز النمط/, dialog))).toBe(CEM_PATTERN_CODE)
    expect(within(dialog).getByTestId(TESTIDS.r2.duplicateWarning).getAttribute('data-kind')).toBe('update')

    fireEvent.click(within(dialog).getByRole('button', { name: /^توليد$/ }))
    const mode = await within(openDialog()).findByTestId(TESTIDS.r2.generateMode)
    expect(mode.getAttribute('data-mode')).toBe('regenerate')
    expect(generated.get(CEM_CYCLE)).toHaveLength(1)
  })

  it('the same code under another start date warns of a second snapshot and offers the existing identity', async () => {
    serveSeededState()
    seedGenerated()
    mount()
    await waitFor(() => cycleEntry('CY-CEM-6X1'))
    await selectCycle(CEMENTRA_6X1)
    await screen.findByTestId(TESTIDS.r2.generatedRow)
    fireEvent.click(within(cardTitled(/توليد الأنماط/)).getByTestId(TESTIDS.r2.generate))

    const dialog = openDialog()
    fireEvent.change(fieldControl(/من تاريخ/, dialog), { target: { value: monthStart(2) } })
    fireEvent.change(fieldControl(/إلى تاريخ/, dialog), { target: { value: monthEnd(2) } })
    fireEvent.change(fieldControl(/رمز النمط/, dialog), { target: { value: CEM_PATTERN_CODE } })
    const warning = within(dialog).getByTestId(TESTIDS.r2.duplicateWarning)
    expect(warning.getAttribute('data-kind')).toBe('duplicate')
    expect(norm(warning.textContent)).toContain('سيُنشأ نمط ثانٍ بنفس الرمز')

    fireEvent.click(within(dialog).getByTestId(TESTIDS.r2.useExisting))
    expect(controlValue(fieldControl(/من تاريخ/, dialog))).toBe(EXISTING.period_start)
    expect(controlValue(fieldControl(/نوع الفترة/, dialog))).toBe('monthly_slice')
    expect(within(dialog).getByTestId(TESTIDS.r2.duplicateWarning).getAttribute('data-kind')).toBe('update')
  })
})
