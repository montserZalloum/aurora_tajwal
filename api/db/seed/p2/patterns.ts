import { EMPLOYEES, siteById } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { generateFromCycle, sliceYearlyPlan } from '../../../src/operations/rostering/index.js'
import { convertPatternHolidays } from '../../../src/operations/rostering/calendar-support.js'
import { departmentCode } from '../p1/org.js'
import { departmentId, personId, siteId } from '../p1/keys.js'
import {
  PLAN_FROM,
  PLAN_TO,
  SEED_ACTOR,
  authoredPatternId,
  cycleId,
  seedRowIds,
  shiftTypeId,
} from './keys.js'

/**
 * The eight Phosphate yearly plans and their twelve 2026 monthly slices — through THE
 * GENERATOR and THE SLICER, `seedRowIds` on every call (PD-100) — plus the authored
 * patterns for every other seed site, the two personal patterns (`KK/ناجح`, `F/طاعي`,
 * case B4) and the `A3 ≡ A1` duplicate pair the dedup finder is for (spec §6).
 *
 * THE EIGHT YEARLY PLANS AND THE TWELVE SLICES ARE THE GATED HALF of this file:
 * `seed-phosphate-plan-matches-fixture.spec.ts` asserts them cell for cell, and its
 * `yearlyPlans()` query is unfiltered — nothing else this loader writes may carry
 * `period_kind = 'yearly_plan'`. Everything below that line is `monthly_slice`.
 *
 * EVERYTHING AFTER THE SLICES IS BEST-EFFORT against spec §6, gated by neither test file
 * this task answers to (every other `gates/p2/*.spec.ts` and `cases/b/*.spec.ts` seeds its
 * own fixture rather than calling `seedAll()` — `grep -l seedAll` finds only the two named
 * in the brief). It exists because P2-T11-2's assignments need somewhere to point:
 *
 *   - one authored pattern per seed site other than Phosphate (`CEM`, `GLD`, `GAS`, `TAD`,
 *     `AMCO`, `ATR`, `SHD`), each on a real shift type from `SHIFT_TYPES` — not every
 *     department of every site, which `pnpm db:seed`'s own budget does not obviously
 *     afford and which P2-T11-2 can extend once assignments show which departments need
 *     one. `SHD`'s is on `SH-D10` (10h), which is also the pattern
 *     `gates/p2/seed-idempotent.spec.ts`'s س7 case needs classified as neither 12h nor 8h;
 *     `CEM`'s is on `SH-D8` (8h) and the `A1`/`A3` pair below is on `SH-D12` (12h), so the
 *     two lengths س7 confirms both exist in the seeded database without a dedicated row
 *     for either.
 *   - `KK`/`ناجح` and `F`/`طاعي` (case B4): personal patterns with `person_id` set. The
 *     corpus names two specific men — ناجح سليم عبدالله المعايطة and إبراهيم مصطفى
 *     عبدالمعطي القواسمي — who do not exist in `EMPLOYEES` (a synthetic 240-person
 *     population, drawn deterministically, not a transcription of the corpus's named
 *     individuals); `KK` and `F` are therefore hosted on the first two JPMC employees by
 *     job number, which is deterministic and reproducible but is a REPORTED substitution,
 *     not a claim that these are the corpus's own two men. The day shapes ARE the
 *     corpus's: KK works 1–7, 12–20, 26–31 (22 × 12h = 264h) and rests the rest; F works
 *     6–14 and 20–28 whole (18 × 12h) plus half-shifts on the 5th and 19th (2 × 6h),
 *     228h total — both July 2026, both on JPMC's corrected `SH-D12`.
 *   - the `A3 ≡ A1` pair: two AUTHORED patterns (not the generated yearly plans, which
 *     spec §6 and this file both leave untouched) at JPMC's «الصيانة المركزية» — the
 *     prototype's own department for `PT-JPMC-A3` — carrying an IDENTICAL 6-on/1-off 12h
 *     January 2026, so `gates/p2/dedup-finder.spec.ts`'s own fixture is not the only
 *     demonstration in the estate. BR-14 identity is (site, department, code, period_kind,
 *     period_start); this pair differs from the generated `A1`/`A3` yearly plans in
 *     department AND period_kind AND period_start, so the unique index does not collide.
 *
 * NOT SEEDED, AND WHY (REPORTED, not silently skipped): spec §6 also names GAS1/GAS2
 * (mirrored 13×12/12×12) and Golden S1/S2 (16-hour guards). Both need a shift type this
 * task's brief does not authorise adding to `packages/seed-data/src/roster.ts`
 * `SHIFT_TYPES` — a 12h shift scoped to `GAS` and a 16h shift anywhere — so `cycles.ts`
 * does not declare their cycles and this file seeds no pattern for them either. Seeding a
 * pattern on a borrowed shift type (JPMC's `SH-D12` at `GAS`, say) would be exactly the
 * "cycle that satisfies the constraint but not the corpus" the brief says to report
 * instead of inventing.
 */

// -------------------------------------------------------------------- date helpers
//
// Plain calendar arithmetic, deliberately not routed through `platform/time.ts`: every
// date here is already a civil date (`YYYY-MM-DD`), and CONVENTIONS §3's timezone helper
// is for converting a business MOMENT into one, which nothing in this file does — the
// same reasoning `generator/cycle.ts`'s own date helpers rest on.

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function lastDayOfMonth(period: string): string {
  const [year, month] = period.split('-').map(Number)
  const last = new Date(Date.UTC(year ?? 2026, month ?? 1, 0)).getUTCDate()
  return `${period}-${pad2(last)}`
}

function dateOf(period: string, day: number): string {
  return `${period}-${pad2(day)}`
}

function addDaysStr(date: string, n: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const t = Date.UTC(year ?? 2026, (month ?? 1) - 1, day ?? 1) + n * 86_400_000
  return new Date(t).toISOString().slice(0, 10)
}

function isoWeekdayOf(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  const weekday = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, day ?? 1)).getUTCDay()
  return weekday === 0 ? 7 : weekday
}

const MONTHS_2026 = Array.from({ length: 12 }, (_, index) => `2026-${pad2(index + 1)}`)

// ------------------------------------------------------------- 4a/4b: the generated half

async function loadGeneratedPlans(): Promise<void> {
  const fixedMorning = await generateFromCycle({
    cycleId: cycleId('JPMC', 'fixed_morning'),
    from: PLAN_FROM,
    to: PLAN_TO,
    periodKind: 'yearly_plan',
    crewOffsets: [0, 7],
    patternCodes: ['A1', 'B1'],
    ids: seedRowIds,
  })
  await generateFromCycle({
    cycleId: cycleId('JPMC', 'fixed_evening'),
    from: PLAN_FROM,
    to: PLAN_TO,
    periodKind: 'yearly_plan',
    crewOffsets: [0, 7],
    patternCodes: ['A2', 'B2'],
    ids: seedRowIds,
  })
  await generateFromCycle({
    cycleId: cycleId('JPMC', 'flipping'),
    from: PLAN_FROM,
    to: PLAN_TO,
    periodKind: 'yearly_plan',
    crewOffsets: [0, 14, 21, 7],
    patternCodes: ['A3', 'A4', 'B3', 'B4'],
    ids: seedRowIds,
  })

  const a1 = fixedMorning.patterns.find((pattern) => pattern.code === 'A1')
  if (!a1) throw new Error('generateFromCycle(fixed_morning) answered with no A1 pattern')

  // 4b: A1's twelve 2026 monthly slices, taking A1's id from the generator's own summary
  // rather than querying for it (brief's own instruction — `GenerateSummary.patterns[]`
  // already carries `roster_pattern_id`).
  await sliceYearlyPlan({ patternId: a1.roster_pattern_id, months: MONTHS_2026, ids: seedRowIds })
}

// ------------------------------------------------------------- 4c: the authored half

type Day = {
  date: string
  day_kind: 'work' | 'rest'
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: null
}

function workDay(date: string, shiftId: string, seconds: number): Day {
  return { date, day_kind: 'work', seconds, shift_type_id: shiftId, boundary_split: false, boundary_role: null }
}

function restDay(date: string): Day {
  return { date, day_kind: 'rest', seconds: 0, shift_type_id: null, boundary_split: false, boundary_role: null }
}

/** A whole month, one weekly rest weekday set (ISO 1–7), on one shift type. */
function weeklyRestMonth(
  periodStart: string,
  periodEnd: string,
  shiftId: string,
  nominalSeconds: number,
  restWeekdays: readonly number[],
): Day[] {
  const days: Day[] = []
  for (let date = periodStart; date <= periodEnd; date = addDaysStr(date, 1)) {
    days.push(
      restWeekdays.includes(isoWeekdayOf(date)) ? restDay(date) : workDay(date, shiftId, nominalSeconds),
    )
  }
  return days
}

async function insertAuthoredPattern(row: {
  id: string
  siteRowId: string
  departmentRowId: string | null
  code: string
  nameAr: string
  periodKind: 'monthly_slice' | 'date_range'
  periodStart: string
  periodEnd: string
  personRowId?: string | null
}): Promise<void> {
  await appPool().query(
    `INSERT INTO roster_pattern
       (id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar,
        period_kind, period_start, period_end, person_id, created_by)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6, $7::date, $8::date, $9, $10)
     -- P3-FIX-02 repairs the WINDOW on an install that already has these patterns: a bare
     -- DO NOTHING would leave every existing database with the one-month coverage that made
     -- six sites roster-less in the demo month. Nothing else about the row is touched.
     ON CONFLICT (id) DO UPDATE SET period_kind = EXCLUDED.period_kind,
                                    period_end  = EXCLUDED.period_end`,
    [
      row.id,
      row.siteRowId,
      row.departmentRowId,
      row.code,
      row.nameAr,
      row.periodKind,
      row.periodStart,
      row.periodEnd,
      row.personRowId ?? null,
      SEED_ACTOR,
    ],
  )
}

async function insertPatternDays(rosterPatternId: string, days: readonly Day[]): Promise<void> {
  if (days.length === 0) return
  await appPool().query(
    `INSERT INTO pattern_day
       (roster_pattern_id, date, day_kind, seconds, shift_type_id, boundary_split, boundary_role)
     SELECT $1, d.date::date, d.day_kind, d.seconds::int, d.shift_type_id, d.boundary_split::boolean,
            d.boundary_role
       FROM jsonb_to_recordset($2::jsonb)
            AS d(date text, day_kind text, seconds int, shift_type_id text, boundary_split boolean,
                 boundary_role text)
     ON CONFLICT (roster_pattern_id, date) DO NOTHING`,
    [
      rosterPatternId,
      JSON.stringify(
        days.map((day) => ({
          date: day.date,
          day_kind: day.day_kind,
          seconds: day.seconds,
          shift_type_id: day.shift_type_id,
          boundary_split: day.boundary_split,
          boundary_role: day.boundary_role,
        })),
      ),
    ],
  )
}

/** One authored pattern per seed site other than Phosphate, each on a real `SHIFT_TYPES` row. */
type SiteAuthoredSpec = {
  site: string
  deptIndex: number
  code: string
  shiftCode: string
  shiftSite: string | null
  nominalSeconds: number
  periodStart: string
  /** P3-FIX-02: the LAST day the pattern covers. Was implicitly the end of `periodStart`'s
   *  own month, which is what left six sites with no roster in the demo month. */
  periodEnd: string
  restWeekdays: readonly number[]
}

/**
 * P3-FIX-02 — THESE COVER THE YEAR, and until phase 3 seeded a month of attendance they
 * covered ONE MONTH each.
 *
 * Every one of them was a `monthly_slice` starting 2026-01-01 (2026-08-01 for Shutdown), so
 * `pattern_day` held thirty-one rows per pattern and nothing else. The assignments that point
 * at them are OPEN-ENDED — one segment per contract from its hire date, no `valid_to`
 * (`assignments.ts`) — so from February onwards `rostering_day()` answered `day_kind = NULL`
 * for every contract at six of the eight sites: «the segment covers this date and the pattern
 * does not». In آب 2026, the month `SEED_PERIOD` names and T-1 opens on, that was **208 of
 * 286 contracts**. المطلوب was undefined for them, T-13's three-way comparison and T-14's
 * roster-vs-actual had nothing to compare, and every attendance record captured there came out
 * `out_of_roster = true` — correctly, which is what made it invisible.
 *
 * The fact was already written down: `assignments.ts`'s header states «every non-Phosphate
 * authored pattern covers exactly one month — January 2026 for six sites, August 2026 for
 * Shutdown» and uses it to justify scoping the flip population to JPMC. Nobody followed it
 * through to the month the application opens on, and phase 2's gate could not: its cases
 * target the Phosphate plans and the January window.
 *
 * `period_kind` moves from `monthly_slice` to **`date_range`**, which is what these have always
 * been — a site's standing roster, not a cut from a yearly plan. `period_start` does NOT move,
 * because `authoredPatternId()` derives the id from it and every `pattern_assignment`,
 * `special_period_adjustment` and `client_roster_declaration` already points at those ids.
 *
 * Shutdown keeps its **August** start. It is a seasonal surge («حشد موسمي»), and a roster that
 * began in January would be a claim about a crew that did not exist.
 */
const SITE_AUTHORED_PATTERNS: readonly SiteAuthoredSpec[] = [
  { site: 'CEM', deptIndex: 0, code: 'CEM-D8-A', shiftCode: 'SH-D8', shiftSite: null, nominalSeconds: 8 * 3600, periodStart: '2026-01-01', periodEnd: '2026-12-31', restWeekdays: [5] },
  { site: 'GLD', deptIndex: 0, code: 'GLD-D8-A', shiftCode: 'SH-D8', shiftSite: null, nominalSeconds: 8 * 3600, periodStart: '2026-01-01', periodEnd: '2026-12-31', restWeekdays: [5] },
  { site: 'GAS', deptIndex: 0, code: 'GAS-D8-A', shiftCode: 'SH-D8', shiftSite: null, nominalSeconds: 8 * 3600, periodStart: '2026-01-01', periodEnd: '2026-12-31', restWeekdays: [5] },
  { site: 'TAD', deptIndex: 0, code: 'TAD-D8-A', shiftCode: 'SH-D8', shiftSite: null, nominalSeconds: 8 * 3600, periodStart: '2026-01-01', periodEnd: '2026-12-31', restWeekdays: [5] },
  { site: 'AMCO', deptIndex: 0, code: 'AMCO-HK-A', shiftCode: 'SH-HK', shiftSite: 'AMCO', nominalSeconds: 8 * 3600, periodStart: '2026-01-01', periodEnd: '2026-12-31', restWeekdays: [5] },
  { site: 'ATR', deptIndex: 0, code: 'ATR-D8-A', shiftCode: 'SH-D8', shiftSite: null, nominalSeconds: 8 * 3600, periodStart: '2026-01-01', periodEnd: '2026-12-31', restWeekdays: [5] },
  // SHD: continuous, no weekly rest (spec §6's "7×0") — and the pattern
  // `gates/p2/seed-idempotent.spec.ts`'s س7 case needs at a length outside 12h/8h.
  { site: 'SHD', deptIndex: 0, code: 'SHD-D10-A', shiftCode: 'SH-D10', shiftSite: 'SHD', nominalSeconds: 10 * 3600, periodStart: '2026-08-01', periodEnd: '2026-12-31', restWeekdays: [] },
]

async function loadSiteAuthoredPatterns(): Promise<void> {
  for (const spec of SITE_AUTHORED_PATTERNS) {
    const site = siteById(spec.site)
    const deptCode = departmentCode(spec.site, spec.deptIndex)
    const id = authoredPatternId(spec.site, deptCode, spec.code, spec.periodStart)

    await insertAuthoredPattern({
      id,
      siteRowId: siteId(spec.site),
      // SITE-WIDE (PD-503): P2-T11-2's assignments put every department of the site on this
      // one pattern, so it is «كل أقسام الموقع», not the first department's — the assignment
      // guard (0311) refuses a department pattern to another department. The id keeps its
      // first-department key so every row already pointing at it is unchanged.
      departmentRowId: null,
      code: spec.code,
      nameAr: `${site.name} — ${spec.code}`,
      periodKind: 'date_range',
      periodStart: spec.periodStart,
      periodEnd: spec.periodEnd,
    })

    const shiftId = shiftTypeId(spec.shiftCode, spec.shiftSite)
    await insertPatternDays(
      id,
      weeklyRestMonth(spec.periodStart, spec.periodEnd, shiftId, spec.nominalSeconds, spec.restWeekdays),
    )
  }
}

/** KK/`ناجح` — 22 × 12h (1–7, 12–20, 26–31), rest 8–11 and 21–25. 264h, July 2026. */
function kkDays(period: string, shiftId: string): Day[] {
  const workRanges: ReadonlyArray<readonly [number, number]> = [[1, 7], [12, 20], [26, 31]]
  const workDates = new Set(workRanges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)))
  return Array.from({ length: 31 }, (_, index) => index + 1).map((day) =>
    workDates.has(day) ? workDay(dateOf(period, day), shiftId, 12 * 3600) : restDay(dateOf(period, day)),
  )
}

/** F/`طاعي` — 18 × 12h (6–14, 20–28) + 2 × 6h (5th, 19th). 228h, July 2026. */
function fDays(period: string, shiftId: string): Day[] {
  const fullRanges: ReadonlyArray<readonly [number, number]> = [[6, 14], [20, 28]]
  const fullDates = new Set(fullRanges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)))
  const halfDates = new Set([5, 19])
  return Array.from({ length: 31 }, (_, index) => index + 1).map((day) => {
    const date = dateOf(period, day)
    if (halfDates.has(day)) return workDay(date, shiftId, 6 * 3600)
    if (fullDates.has(day)) return workDay(date, shiftId, 12 * 3600)
    return restDay(date)
  })
}

/** A whole 6-on/1-off (Friday) 12h January 2026 — identical for the `A1`/`A3` dedup pair. */
function duplicatePairDays(period: string, shiftId: string): Day[] {
  return weeklyRestMonth(dateOf(period, 1), lastDayOfMonth(period), shiftId, 12 * 3600, [5])
}

async function loadPersonalAndDuplicatePatterns(): Promise<void> {
  const jpmcShiftD12 = shiftTypeId('SH-D12', 'JPMC')

  // KK/`ناجح`, F/`طاعي` — case B4. The corpus names two specific men who are not part of
  // the synthetic `EMPLOYEES` population (see this file's header); hosted, deterministically
  // and reproducibly, on the first two JPMC employees by job number.
  const jpmcEmployees = EMPLOYEES.filter((employee) => employee.siteId === 'JPMC').toSorted((a, b) =>
    a.jobNo.localeCompare(b.jobNo),
  )
  const kkEmployee = jpmcEmployees[0]
  const fEmployee = jpmcEmployees[1]
  if (!kkEmployee || !fEmployee) {
    throw new Error('seed-data EMPLOYEES: fewer than two JPMC employees to host personal patterns KK/F')
  }

  const personalDeptCode = departmentCode('JPMC', 0)
  const personalSiteRowId = siteId('JPMC')
  const personalDeptRowId = departmentId('JPMC', personalDeptCode)
  const julyStart = '2026-07-01'
  const julyEnd = '2026-07-31'

  const kkId = authoredPatternId('JPMC', personalDeptCode, 'KK', julyStart)
  await insertAuthoredPattern({
    id: kkId,
    siteRowId: personalSiteRowId,
    departmentRowId: personalDeptRowId,
    code: 'KK',
    nameAr: 'ناجح',
    periodKind: 'monthly_slice',
    periodStart: julyStart,
    periodEnd: julyEnd,
    personRowId: personId(kkEmployee.jobNo),
  })
  await insertPatternDays(kkId, kkDays('2026-07', jpmcShiftD12))

  const fId = authoredPatternId('JPMC', personalDeptCode, 'F', julyStart)
  await insertAuthoredPattern({
    id: fId,
    siteRowId: personalSiteRowId,
    departmentRowId: personalDeptRowId,
    code: 'F',
    nameAr: 'طاعي',
    periodKind: 'monthly_slice',
    periodStart: julyStart,
    periodEnd: julyEnd,
    personRowId: personId(fEmployee.jobNo),
  })
  await insertPatternDays(fId, fDays('2026-07', jpmcShiftD12))

  // The `A3 ≡ A1` authored duplicate pair (the prototype's `PT-JPMC-A3 duplicateOf
  // PT-JPMC-A1`, both AUTHORED here — the eight generated yearly plans are untouched).
  const dupDeptCode = departmentCode('JPMC', 2) // «الصيانة المركزية», the prototype's own department for A3
  const dupDeptRowId = departmentId('JPMC', dupDeptCode)
  const dupPeriodStart = '2026-01-01'
  const dupPeriodEnd = '2026-01-31'
  const dupDays = duplicatePairDays('2026-01', jpmcShiftD12)

  const a1DupId = authoredPatternId('JPMC', dupDeptCode, 'A1', dupPeriodStart)
  await insertAuthoredPattern({
    id: a1DupId,
    siteRowId: personalSiteRowId,
    departmentRowId: dupDeptRowId,
    code: 'A1',
    nameAr: 'الفوسفات — الصيانة المركزية — A1',
    periodKind: 'monthly_slice',
    periodStart: dupPeriodStart,
    periodEnd: dupPeriodEnd,
  })
  await insertPatternDays(a1DupId, dupDays)

  const a3DupId = authoredPatternId('JPMC', dupDeptCode, 'A3', dupPeriodStart)
  await insertAuthoredPattern({
    id: a3DupId,
    siteRowId: personalSiteRowId,
    departmentRowId: dupDeptRowId,
    code: 'A3',
    nameAr: 'الفوسفات — الصيانة المركزية — A3 (مكرر)',
    periodKind: 'monthly_slice',
    periodStart: dupPeriodStart,
    periodEnd: dupPeriodEnd,
  })
  await insertPatternDays(a3DupId, dupDays)
}

export async function loadPatterns(): Promise<void> {
  await loadGeneratedPlans()
  await loadSiteAuthoredPatterns()
  await loadPersonalAndDuplicatePatterns()
  await convertAuthoredHolidays()
}

/**
 * G-04: `loadCalendar()` ran first, so no holiday create converted the authored patterns
 * above — the generated plans got theirs from the generator. Without this the estate held
 * two treatments of one holiday (2026-08-26 a `public_holiday` in every generated plan and
 * a `work` day in every authored pattern). Idempotent: a converted day is no longer `work`.
 */
async function convertAuthoredHolidays(): Promise<void> {
  const client = await appPool().connect()
  try {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM roster_pattern WHERE authored AND retired_at IS NULL ORDER BY id`,
    )
    for (const row of rows) await convertPatternHolidays(client, row.id)
  } finally {
    client.release()
  }
}
