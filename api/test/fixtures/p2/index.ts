import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type {
  AdjustKind,
  BillingTreatment,
  BoundaryRole,
  DayKind,
  PeriodKind,
  SpecialPeriodScopeKind,
  TransitionDayRule,
} from '@tajwal/contracts'
import { ownerPool } from '../../setup.js'
import { fixtureId } from '../p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../p1/index.js'

/**
 * Phase-2 gate fixtures — shift types, cycles, patterns and their days, dated segments,
 * flips, holidays, special periods and the client's declared roster.
 *
 * The same four harness facts shape these that shape phase 1's, and the third one is the
 * one that matters most here:
 *
 *   **Truncation is per TEST** (`api/test/setup.ts` registers it in a `beforeEach`), so
 *   every builder below is written to be called from a `beforeEach` and to be cheap.
 *
 *   **`legal_entity` is the only table that survives.** Shift types, cycles and holiday
 *   calendars are all seeded here rather than assumed from `pnpm db:seed`.
 *
 *   **A DAY SHAPE COMES FROM THE CORPUS, NOT FROM THE GENERATOR.** `corpusMonth()` takes
 *   the workbook row as written — a number is worked hours, `null` is a blank rest cell,
 *   `{ ph: n }` is the literal `PH` the sheet holds — and turns it into `pattern_day` rows.
 *   Cases B1, B2, B4, B5 and B7 are AUTHORED patterns built this way and are therefore
 *   independent of the generator entirely: if the generator is wrong they do not fail,
 *   which is what makes their failures mean something different from B3's.
 *
 *   THREE CASES DELIBERATELY DO NOT USE IT. B3 is the FIDELITY case — does a generated
 *   403-day plan match a committed workbook vector, cell for cell? B8 is the
 *   CONFIGURABILITY case — can the generator be driven into six different rest conventions
 *   from parameters alone, which is what «generated from cycle definitions, not typed» in
 *   its gate row is asking? And B9 generates Golden's two guard rosters from one cycle at
 *   two crew offsets, while its `M` and `K` stay authored. If those three used authored
 *   days they would assert nothing about the thing they are named for.
 *
 *   **Ids are derived, never random** (`fixtureId`), and every prefix here avoids I, L, O
 *   and U, which that function collapses to `'0'`.
 *
 * One deliberate asymmetry. `seedTransitionDayOverrideFixture()` sets the
 * `tajwal.flip_confirm` transaction setting that migration 0200's trigger demands. That is
 * exactly what the flip service does, and a fixture that could not do it could not build a
 * world in which the override exists. The control it appears to weaken is asserted
 * elsewhere, in the only way that means anything: `inv-02-no-write-path.spec.ts` attempts
 * the INSERT as the application role WITHOUT the setting and watches it raise, and scans
 * `api/src` to show the setting is written in exactly one file.
 *
 * Anchors: PRD §3.2.3, §5.2; phase-2 spec §1–§2, §6; migrations 0200 and 0201;
 * gate.md §2 (cases B1–B9 and the `gates/p2/*` rows).
 */

// ------------------------------------------------------------------- constants

/** The Phosphate corpus range: 403 dated columns of the `Roster` sheet. */
export const PLAN_FROM = '2026-01-01'
export const PLAN_TO = '2027-02-07'

/**
 * The cycle's phase (PD-58). The first Sunday of the corpus range, and the reason the
 * generator gets 1–3 January right: those three days are the tail of a block that began
 * 2025-12-28, outside every range anybody asks it to generate.
 */
export const PHOSPHATE_ANCHOR = '2026-01-04'

/** ISO weekday of every Phosphate block boundary. All 58 six-hour days are Sundays. */
export const PHOSPHATE_BOUNDARY_DAY = 7

/** The month case B3's monthly table and most projection specs work in. */
export const JULY = '2026-07'

/** The month the whole PH story lives in — B1, B5, B7, B9. */
export const MAY = '2026-05'

/**
 * The corpus's public-holiday block: ONE contiguous run of six days, marked `PH` in every
 * PH-marking pattern of every May workbook — GAS (3 patterns), Cementra, Cementra Other
 * and Maint (20 of its 21). `gate.md` §2 names «2026-05-27 block of 4» and
 * `HOLIDAYS_2026` covers only five of the six; neither can produce the 48 h Eid lump that
 * six eight-hour days add up to (FR-FRI-7). Recorded in DECISIONS.md.
 */
export const MAY_PH_BLOCK = [
  '2026-05-25',
  '2026-05-26',
  '2026-05-27',
  '2026-05-28',
  '2026-05-29',
  '2026-05-30',
] as const

/** Ramadan 2026, half-open (PD-64): 18 February through 19 March inclusive. */
export const RAMADAN_FROM = '2026-02-18'
export const RAMADAN_TO = '2026-03-20'

const HOUR = 3600

// --------------------------------------------------------------- the corpus fixture

export type PhosphatePattern = {
  name_ar: string
  seconds: number[]
  monthly_hours_2026: number[]
  monthly_seconds_2026: number[]
  six_hour_days: string[]
  six_hour_day_count: number
  total_seconds: number
}

export type PhosphateFixture = {
  source: { workbook: string; workbook_sha256: string; sheet: string }
  range: { from: string; to: string; days: number; sundays: number }
  dates: string[]
  patterns: Record<string, PhosphatePattern>
}

const FIXTURE_PATH = fileURLToPath(new URL('./phosphate-roster-2026.json', import.meta.url))
const FIXTURE_TEXT = readFileSync(FIXTURE_PATH, 'utf8')

/**
 * The sha256 of the committed fixture. Asserted by `b3-phosphate-403-day-plan.spec.ts`.
 *
 * The workbook itself is a customer file and is never committed (CONVENTIONS §7), so this
 * JSON is the only copy of the golden numbers in the repository — and a golden number that
 * can be edited to match an implementation is not a golden number. Regenerate with
 * `extract_roster.py` and update this constant deliberately, or not at all.
 */
export const PHOSPHATE_FIXTURE_SHA256 =
  '02e74e4a8c9b7acf0018c8f44865f5e6e9ebbe077de91ce93f987a12cd1d6f80'

export const PHOSPHATE: PhosphateFixture = JSON.parse(FIXTURE_TEXT) as PhosphateFixture

export function phosphateFixtureSha256(): string {
  return createHash('sha256').update(FIXTURE_TEXT).digest('hex')
}

/** The fixture's seconds for one pattern on one date, or `undefined` if outside the range. */
export function phosphateSecondsOn(code: string, date: string): number | undefined {
  const index = PHOSPHATE.dates.indexOf(date)
  if (index < 0) return undefined
  return PHOSPHATE.patterns[code]?.seconds[index]
}

// ------------------------------------------------------------------- day shapes

/**
 * One workbook cell. A number is worked hours; `null` is a blank rest cell; `{ ph: n }` is
 * the literal `PH` the sheet writes, carrying the hours the pattern WOULD have demanded.
 *
 * That last distinction is the whole of PRD-INV-22 in one union member: a `PH` day leaves
 * المطلوب and stays in `roster_hours`, so it has to know what it would have been worth.
 */
export type CorpusCell = number | null | { ph: number }

export type DaySpec = {
  date: string
  day_kind: DayKind
  seconds: number
  shift_type_id?: string | null
  boundary_split?: boolean
  boundary_role?: BoundaryRole | null
}

/** Days in a `yyyy-MM`, Gregorian. */
export function daysInMonth(period: string): number {
  const [year, month] = period.split('-').map(Number)
  return new Date(Date.UTC(year ?? 2026, month ?? 1, 0)).getUTCDate()
}

/** `2026-07` + 5 → `2026-07-05`. */
export function dateOf(period: string, day: number): string {
  return `${period}-${String(day).padStart(2, '0')}`
}

/** ISO weekday, 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

/** Every date of a month, in order. */
export function datesOf(period: string): string[] {
  return Array.from({ length: daysInMonth(period) }, (_, index) => dateOf(period, index + 1))
}

/**
 * A month of `pattern_day` rows straight from a workbook row, LITERALLY.
 *
 * `cells[0]` is day 1. A month whose array is short is padded with rest, which is how the
 * corpus's own shorter rows read — a blank cell and a missing cell mean the same nothing.
 *
 * `{ ph: n }` transcribes a `PH` cell and says what the pattern would have demanded there.
 * Use it only for dates the pattern WAS scheduled to work: the workbook stamps `PH` across
 * every row on the block's dates regardless, and `applyPublicHolidays()` below is the
 * honest way to lay a block over a shape (PD-66).
 */
export function corpusMonth(
  period: string,
  cells: ReadonlyArray<CorpusCell>,
  shiftTypeId: string | null = null,
): DaySpec[] {
  const length = daysInMonth(period)
  return Array.from({ length }, (_, index) => {
    const cell = cells[index] ?? null
    const date = dateOf(period, index + 1)
    if (cell === null) return { date, day_kind: 'rest' as DayKind, seconds: 0, shift_type_id: null }
    if (typeof cell === 'number') {
      return {
        date,
        day_kind: 'work' as DayKind,
        seconds: Math.round(cell * HOUR),
        shift_type_id: shiftTypeId,
      }
    }
    return {
      date,
      day_kind: 'public_holiday' as DayKind,
      seconds: Math.round(cell.ph * HOUR),
      shift_type_id: shiftTypeId,
    }
  })
}

/**
 * The shape most of the corpus's monthly patterns actually have: so many hours every day
 * except a set of weekdays, with an optional PH block laid over it.
 *
 * PD-66 is enforced here rather than left to the caller: a holiday converts a WORK day
 * only. Cementra's Friday 29 May 2026 is blank in the roster and stamped `PH` in the
 * helper row, and crediting it with eight hours would inflate `roster_hours` by a day
 * nobody was ever asked to work.
 */
export function weekdayMonth(
  period: string,
  options: {
    hours: number
    /** ISO weekdays that are rest. `[5]` is Fridays; `[5, 6]` is Friday and Saturday. */
    restWeekdays?: readonly number[]
    /** Dates that are public holidays. A rest day among them stays rest (PD-66). */
    publicHolidays?: readonly string[]
    /** Dates that are rest whatever their weekday — the irregular sets Golden uses. */
    restDates?: readonly string[]
    shiftTypeId?: string | null
  },
): DaySpec[] {
  const rest = new Set(options.restWeekdays ?? [])
  const restDates = new Set(options.restDates ?? [])
  const holidays = new Set(options.publicHolidays ?? [])
  return datesOf(period).map((date) => {
    const isRest = rest.has(isoWeekday(date)) || restDates.has(date)
    if (isRest) return { date, day_kind: 'rest' as DayKind, seconds: 0, shift_type_id: null }
    return {
      date,
      day_kind: (holidays.has(date) ? 'public_holiday' : 'work') as DayKind,
      seconds: Math.round(options.hours * HOUR),
      shift_type_id: options.shiftTypeId ?? null,
    }
  })
}

/**
 * Lays a holiday block over a pattern's own shape, converting WORK DAYS ONLY (PD-66).
 *
 * This is what the generator does — «a date that is a holiday becomes (date,
 * public_holiday, the same seconds)» (spec §2.1) — and it is deliberately NOT what the
 * corpus's helper rows do. The workbook stamps `PH` across every pattern row on the
 * block's dates whether that pattern was working them or not: GAS1's May row reads `PH` on
 * 26–29 May, which belong to GAS2's block and which GAS1 would have rested. Transcribed
 * literally, those four cells would credit GAS1 with 48 hours nobody was ever going to ask
 * for, and `roster_hours` — the denominator BR-6a prorates rest pay against — would be 228
 * instead of 180.
 *
 * So `corpusMonth()` stays a literal transcription of a row, and a spec that wants the
 * block applies it through here, over the shape the pattern had BEFORE the holiday.
 */
export function applyPublicHolidays(
  days: readonly DaySpec[],
  dates: readonly string[],
): DaySpec[] {
  const block = new Set(dates)
  return days.map((day) =>
    block.has(day.date) && day.day_kind === 'work'
      ? { ...day, day_kind: 'public_holiday' as DayKind }
      : { ...day },
  )
}

/** Σ of what these days demand of the employee — public holidays excluded (spec §2.4). */
export function requiredSecondsOf(days: readonly DaySpec[]): number {
  return days.reduce((sum, day) => (day.day_kind === 'work' ? sum + day.seconds : sum), 0)
}

/** Σ of what the pattern demanded — public holidays INCLUDED at their own hours (BR-6a). */
export function rosterSecondsOf(days: readonly DaySpec[]): number {
  return days.reduce((sum, day) => (day.day_kind === 'rest' ? sum : sum + day.seconds), 0)
}

// ------------------------------------------------------------------ shift types

export type ShiftTypesFixture = {
  /** Phosphate morning, 06:00–18:00 handed over at 12:00 — the 6 + 6. */
  morningId: string
  /** Phosphate evening, 18:00–06:00 handed over at 18:00 — on the edge, transfers whole. */
  eveningId: string
  /** An eight-hour office day with no handover at all. Never splits. */
  officeId: string
  /** Golden's sixteen-hour guard shift (case B9). */
  guardId: string
  /**
   * A twelve-hour daily with no handover — GAS's `GAS1`/`GAS2` and Golden's `K`.
   *
   * NOT Cementra's `KK`, which the corpus puts at 8 h × 31 = 248 h in May and 8 h × 26 =
   * 208 h in July (case B2); use `officeId` for that one. Twelve would give 372 h and
   * 312 h, and the two codes are near enough alike to be swapped by anybody reading fast.
   */
  dailyId: string
  /** A copy of the morning shift handed over at 10:00 — the 4 + 8 with no code change. */
  tenOClockId: string
}

export type SeedShiftTypesOptions = { siteId?: string | null }

/**
 * The six shift types every phase-2 spec draws from, including the two that matter:
 * a handover strictly inside a window and a handover on its edge. Between them they
 * explain why Phosphate A1 has all 58 of the year's six-hour Sundays and A2 has none.
 *
 * Idempotent on fixed ids, so three builders may each call it in one test.
 */
export async function seedShiftTypesFixture(
  options: SeedShiftTypesOptions = {},
): Promise<ShiftTypesFixture> {
  const siteId = options.siteId ?? null
  const rows: ReadonlyArray<
    [key: keyof ShiftTypesFixture, n: number, code: string, nameAr: string, start: string, end: string, crosses: boolean, seconds: number, handover: string | null]
  > = [
    ['morningId', 1, 'SH-D12', 'صباحي ١٢ ساعة', '06:00', '18:00', false, 12 * HOUR, '12:00'],
    ['eveningId', 2, 'SH-N12', 'مسائي ١٢ ساعة', '18:00', '06:00', true, 12 * HOUR, '18:00'],
    ['officeId', 3, 'SH-D8', 'نهاري ٨ ساعات', '07:00', '15:00', false, 8 * HOUR, null],
    ['guardId', 4, 'SH-G16', 'حراسة ١٦ ساعة', '06:00', '22:00', false, 16 * HOUR, null],
    ['dailyId', 5, 'SH-Y12', 'يوميات ١٢ ساعة', '06:00', '18:00', false, 12 * HOUR, null],
    ['tenOClockId', 6, 'SH-D12X', 'صباحي ١٢ ساعة (تسليم ١٠:٠٠)', '06:00', '18:00', false, 12 * HOUR, '10:00'],
  ]

  const fixture = {} as ShiftTypesFixture
  for (const [key, n, code, nameAr, start, end, crosses, seconds, handover] of rows) {
    const id = fixtureId('SHFT', n)
    await ownerPool().query(
      `INSERT INTO shift_type
         (id, site_id, code, name_ar, window_start, window_end, crosses_midnight,
          nominal_seconds, handover_moment, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'fixture')
       ON CONFLICT (id) DO NOTHING`,
      [id, siteId, code, nameAr, start, end, crosses, seconds, handover],
    )
    fixture[key] = id
  }
  return fixture
}

// ---------------------------------------------------------------------- cycles

export type CycleFixture = {
  /** `[morning 7, rest 7]` over 14 days. A1 at crew offset 0, B1 at 7. */
  fixedMorningId: string
  /** `[evening 7, rest 7]` over 14 days. A2 at 0, B2 at 7 — and no six-hour day all year. */
  fixedEveningId: string
  /** `[morning 7, rest 7, evening 7, rest 7]` over 28. A3 at 0, B4 at 7, A4 at 14, B3 at 21. */
  flippingId: string
  /** GAS's 4-on/4-off, which claims NO boundary weekday because it does not keep one. */
  gasId: string
  /**
   * Golden's sixteen-hour guard rotation (case B9, spec §6): `[guard 7, rest 7]` over
   * fourteen days, boundary Sunday, anchored 2026-04-26. `S1` is crew offset 0 and `S2` is
   * offset 7, and between them they cover every day of May 2026 — one cycle, two crews,
   * 256 h and 240 h.
   */
  guardId: string
}

export type SeedCycleOptions = {
  siteId?: string
  departmentId?: string | null
  shifts?: ShiftTypesFixture
  anchorDate?: string
  /**
   * The cycle's DEFAULT transition-day rule (FR-ROS-6b) — what a flip does on the day the
   * roster turns over when the flip itself names no rule. `split_at_handover` is the
   * shipped default (س6); a spec asserting the precedence between the cycle default, the
   * resolved `transition_day` rule and the flip's own choice needs to set it.
   */
  transitionDayRule?: TransitionDayRule
}

/**
 * Phosphate's three cycles and GAS's one.
 *
 * The Phosphate three are the whole 403-day plan: eight patterns, three cycles, eight crew
 * offsets. A and B are not two tables — they are one cycle read half a rotation apart,
 * which is what «مرآة» means and what makes both crews get 6 h on the SAME Sunday, one
 * arriving and one leaving.
 */
export async function seedCycleFixture(options: SeedCycleOptions = {}): Promise<CycleFixture> {
  const org = options.siteId === undefined ? await seedOrgFixture() : undefined
  const siteId = options.siteId ?? org?.siteId
  if (!siteId) throw new Error('seedCycleFixture: no site')
  const shifts = options.shifts ?? (await seedShiftTypesFixture())
  const anchor = options.anchorDate ?? PHOSPHATE_ANCHOR
  const departmentId = options.departmentId ?? null

  const rows: ReadonlyArray<
    [key: keyof CycleFixture, n: number, code: string, nameAr: string, length: number, boundary: number | null, sequence: unknown]
  > = [
    [
      'fixedMorningId', 1, 'CY-PHOS-FM', 'الفوسفات — صباحي ثابت', 14, PHOSPHATE_BOUNDARY_DAY,
      [{ shift_type_id: shifts.morningId, days: 7 }, { shift_type_id: null, days: 7 }],
    ],
    [
      'fixedEveningId', 2, 'CY-PHOS-FE', 'الفوسفات — مسائي ثابت', 14, PHOSPHATE_BOUNDARY_DAY,
      [{ shift_type_id: shifts.eveningId, days: 7 }, { shift_type_id: null, days: 7 }],
    ],
    [
      'flippingId', 3, 'CY-PHOS-FL', 'الفوسفات — متقلب', 28, PHOSPHATE_BOUNDARY_DAY,
      [
        { shift_type_id: shifts.morningId, days: 7 },
        { shift_type_id: null, days: 7 },
        { shift_type_id: shifts.eveningId, days: 7 },
        { shift_type_id: null, days: 7 },
      ],
    ],
    [
      'gasId', 4, 'CY-GAS', 'الغاز — ٤ عمل / ٤ راحة', 8, null,
      [{ shift_type_id: shifts.dailyId, days: 4 }, { shift_type_id: null, days: 4 }],
    ],
    [
      'guardId', 5, 'CY-GLD-S', 'المثلث الذهبي — حراسة ١٦ ساعة', 14, PHOSPHATE_BOUNDARY_DAY,
      [{ shift_type_id: shifts.guardId, days: 7 }, { shift_type_id: null, days: 7 }],
    ],
  ]

  const fixture = {} as CycleFixture
  for (const [key, n, code, nameAr, length, boundary, sequence] of rows) {
    const id = fixtureId('CYC', n)
    await ownerPool().query(
      `INSERT INTO cycle_definition
         (id, scope_site_id, scope_department_id, code, name_ar, cycle_length_days,
          boundary_day, anchor_date, shift_sequence, transition_day_rule, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::jsonb, $10, 'fixture')
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        siteId,
        departmentId,
        code,
        nameAr,
        length,
        boundary,
        anchor,
        JSON.stringify(sequence),
        options.transitionDayRule ?? 'split_at_handover',
      ],
    )
    fixture[key] = id
  }
  return fixture
}

// --------------------------------------------------------------------- patterns

export type PatternFixture = {
  id: string
  code: string
  siteId: string
  departmentId: string | null
  periodStart: string
  periodEnd: string
  days: DaySpec[]
  requiredSeconds: number
  rosterSeconds: number
}

export type SeedPatternOptions = {
  n?: number
  id?: string
  code?: string
  nameAr?: string
  siteId?: string
  departmentId?: string | null
  periodKind?: PeriodKind
  periodStart?: string
  periodEnd?: string
  /** A personal pattern (case B4): assignable only to this person. */
  personId?: string | null
  generatedFromCycleId?: string | null
  generatorVersion?: number | null
  crewOffset?: number | null
  slicedFromPatternId?: string | null
  /** The days, straight from the corpus. Omitted = an empty pattern the caller fills. */
  days?: readonly DaySpec[]
}

/**
 * One AUTHORED pattern and its days.
 *
 * Every case-bank pattern outside B3 is built this way, from the workbook row rather than
 * from the generator, so a generator defect cannot make a case-bank test pass or fail. The
 * period bounds default to the span of the days given, because BR-14 keys identity on the
 * period start and a pattern whose declared period disagrees with its rows is one nobody
 * can find twice.
 */
export async function seedPatternFixture(options: SeedPatternOptions = {}): Promise<PatternFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('PTRN', n)
  const org = options.siteId === undefined ? await seedOrgFixture() : undefined
  const siteId = options.siteId ?? org?.siteId
  if (!siteId) throw new Error('seedPatternFixture: no site')
  const departmentId = options.departmentId ?? null
  const days = [...(options.days ?? [])]
  const dates = days.map((day) => day.date).toSorted()
  const periodStart = options.periodStart ?? dates[0] ?? PLAN_FROM
  const periodEnd = options.periodEnd ?? dates.at(-1) ?? periodStart
  const code = options.code ?? `PT-${n}`

  await ownerPool().query(
    `INSERT INTO roster_pattern
       (id, scope_site_id, scope_department_id, code, name_ar, period_kind, period_start,
        period_end, generated_from_cycle_id, generator_version, crew_offset,
        sliced_from_pattern_id, person_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9, $10, $11, $12, $13, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      siteId,
      departmentId,
      code,
      options.nameAr ?? `نمط ${code}`,
      options.periodKind ?? 'monthly_slice',
      periodStart,
      periodEnd,
      options.generatedFromCycleId ?? null,
      options.generatorVersion ?? null,
      options.crewOffset ?? null,
      options.slicedFromPatternId ?? null,
      options.personId ?? null,
    ],
  )

  if (days.length > 0) await seedPatternDays(id, days)

  return {
    id,
    code,
    siteId,
    departmentId,
    periodStart,
    periodEnd,
    days,
    requiredSeconds: requiredSecondsOf(days),
    rosterSeconds: rosterSecondsOf(days),
  }
}

/** Writes `pattern_day` rows in ONE statement — a 403-day plan is one insert, not 403. */
export async function seedPatternDays(
  rosterPatternId: string,
  days: readonly DaySpec[],
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO pattern_day
       (roster_pattern_id, date, day_kind, seconds, shift_type_id, boundary_split, boundary_role)
     SELECT $1, d.date::date, d.day_kind, d.seconds::int, d.shift_type_id,
            d.boundary_split::boolean, d.boundary_role
       FROM jsonb_to_recordset($2::jsonb)
            AS d(date text, day_kind text, seconds int, shift_type_id text,
                 boundary_split boolean, boundary_role text)
     ON CONFLICT (roster_pattern_id, date) DO UPDATE
        SET day_kind = EXCLUDED.day_kind,
            seconds = EXCLUDED.seconds,
            shift_type_id = EXCLUDED.shift_type_id,
            boundary_split = EXCLUDED.boundary_split,
            boundary_role = EXCLUDED.boundary_role`,
    [
      rosterPatternId,
      JSON.stringify(
        days.map((day) => ({
          date: day.date,
          day_kind: day.day_kind,
          seconds: day.seconds,
          shift_type_id: day.shift_type_id ?? null,
          boundary_split: day.boundary_split ?? false,
          boundary_role: day.boundary_role ?? null,
        })),
      ),
    ],
  )
}

// ------------------------------------------------------------------ assignments

export type AssignmentFixture = {
  id: string
  personId: string
  employmentContractId: string
  departmentId: string | null
  rosterPatternId: string
  validFrom: string
  validTo: string | null
}

export type SeedAssignmentOptions = {
  n?: number
  id?: string
  employmentContractId?: string
  personId?: string
  departmentId?: string | null
  rosterPatternId?: string
  validFrom?: string
  validTo?: string | null
  reason?: string | null
  flipEventId?: string | null
}

/**
 * One dated segment. `valid_to` defaults to null — OPEN-ENDED, because that is what the
 * customer said the normal case is: «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1).
 *
 * The segment's department is read from the contract when the caller does not name one,
 * because migration 0200's trigger refuses any other value and a fixture that guessed
 * would fail with a constraint error two layers from the spec that caused it.
 */
export async function seedAssignmentFixture(
  options: SeedAssignmentOptions = {},
): Promise<AssignmentFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('ASGN', n)
  const contract =
    options.employmentContractId === undefined ? await seedContractFixture({ n }) : undefined
  const employmentContractId = options.employmentContractId ?? contract?.id
  if (!employmentContractId) throw new Error('seedAssignmentFixture: no contract')

  const { rows } = await ownerPool().query<{ person_id: string; department_id: string | null }>(
    'SELECT person_id, department_id FROM employment_contract WHERE id = $1',
    [employmentContractId],
  )
  const owner = rows[0]
  if (!owner) throw new Error(`seedAssignmentFixture: no contract ${employmentContractId}`)

  const rosterPatternId = options.rosterPatternId ?? (await seedPatternFixture({ n })).id
  const validFrom = options.validFrom ?? PLAN_FROM
  const validTo = options.validTo ?? null

  await ownerPool().query(
    `INSERT INTO pattern_assignment
       (id, person_id, employment_contract_id, department_id, roster_pattern_id,
        valid_from, valid_to, reason, flip_event_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.personId ?? owner.person_id,
      employmentContractId,
      options.departmentId === undefined ? owner.department_id : options.departmentId,
      rosterPatternId,
      validFrom,
      validTo,
      options.reason ?? 'إسناد أولي عند المباشرة',
      options.flipEventId ?? null,
    ],
  )

  return {
    id,
    personId: options.personId ?? owner.person_id,
    employmentContractId,
    departmentId: options.departmentId === undefined ? owner.department_id : options.departmentId,
    rosterPatternId,
    validFrom,
    validTo,
  }
}

// ------------------------------------------------------------------ roster cover
//
// PD-137. Phase 3's records need a roster before they mean anything, and the reason is
// not documentation: `0301_attendance_record.sql:289-297` is an AFTER INSERT/UPDATE
// STATEMENT trigger that sets `out_of_roster` from `rostering_day()` for every row a
// statement writes, and `PayableOutOfRosterGate` (`contracts/src/attendance/record.ts:547-566`)
// withholds the WHOLE day's payable seconds while `out_of_roster` is true and
// `out_of_roster_accepted_by` is NULL. So a record seeded without a roster does not fail
// — it silently lands `payable_seconds = 0`, and the likeliest reading of that zero is
// that the spec's expectation was wrong. Eight phase-3 specs are required to build their
// cover through this builder for exactly that reason.

/** The one thing every hours-per-day here must be: a shift type whose nominal seconds match. */
const COVER_SHIFT_BY_HOURS: Readonly<Record<number, keyof ShiftTypesFixture>> = {
  8: 'officeId',
  12: 'dailyId',
  16: 'guardId',
}

/**
 * A short, deterministic, base32-safe tag. Hex is `0-9a-f`, and uppercased that is inside
 * the alphabet `fixtureId` keeps, so nothing collapses to `'0'` on the way through.
 */
function coverTag(...parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 8).toUpperCase()
}

export type RosterCoverFixture = {
  shiftTypeId: string
  patternId: string
  assignmentIds: string[]
}

export type SeedRosterCoverOptions = {
  contractIds: readonly string[]
  /** `yyyy-MM`. The cover is exactly this month — see the segment's half-open range below. */
  period: string
  /** Per WORK day. 8 by default; 12 for the suggested-fill case; 16 is the guard shift. */
  hours?: number
  /** ISO weekdays that are rest. EMPTY by default — the whole month is covered. */
  restWeekdays?: readonly number[]
  /**
   * Dates that are rest whatever their weekday — the irregular sets Golden and Maint's MHD
   * patterns use (phase-5 E9: 232 / 224 / 216 / 208 roster hours from 29 / 28 / 27 / 26 work
   * days). Plumbed straight into `weekdayMonth`'s `restDates`; the pattern code carries a
   * short hash of the set so two irregular covers in one site never collide (P5-T03 L2).
   */
  restDates?: readonly string[]
  /** Defaults to the contracts' own site, which they all have to share. */
  siteId?: string
  /**
   * An EXPLICIT shift type, for the witnesses whose claim is about a window that
   * `hours` cannot express. `COVER_SHIFT_BY_HOURS` picks by LENGTH, and two twelve-hour shifts
   * are the same length and opposite windows — `dailyId` is 06:00→18:00 and `eveningId` is
   * 18:00→06:00. A night-shift witness cannot be written against the day one: §16's rule 1
   * only groups a small-hours check-in onto the previous roster day when a window CROSSING
   * MIDNIGHT covers it, so «which twelve-hour shift» is the whole claim under test.
   */
  shiftTypeKey?: keyof ShiftTypesFixture
}

/**
 * A roster the given contracts are actually on for a month — shift type, pattern, days,
 * and one dated segment per contract.
 *
 * It composes the builders above rather than writing SQL of its own:
 * `seedShiftTypesFixture`, `weekdayMonth` + `seedPatternFixture` (which writes the
 * `pattern_day` rows through `seedPatternDays` in one statement), and
 * `seedAssignmentFixture` per contract.
 *
 * **The constraints it satisfies:**
 *
 *   · `pattern_assignment_no_overlap` (`0200:375-379`) is an EXCLUDE on
 *     `(employment_contract_id, daterange(valid_from, valid_to, '[)'))`, so the segment is
 *     the month HALF-OPEN — `[period-01, next month-01)` — not open-ended. Two calls for
 *     two consecutive months therefore compose, where two open-ended segments would raise
 *     `23P01`. Calling it twice with the same arguments is free: the ids below are pure
 *     functions of the arguments and every INSERT beneath is `ON CONFLICT (id) DO NOTHING`.
 *     Calling it twice for one contract and month with DIFFERENT hours raises `23P01`,
 *     which is the honest answer — one contract cannot be on two rosters at once.
 *   · The assignment's `department_id` is the contract's own; migration 0200's trigger
 *     refuses any other value, and `seedAssignmentFixture` reads it from the contract.
 *   · `roster_pattern.scope_site_id` is NOT NULL (`0200:218`), so the contracts must
 *     share a site or the caller must name one. A pattern is scoped to ONE site (BR-14),
 *     and quietly filing a Shidiya contract against an Attarat pattern is the kind of
 *     wrong-scope fixture that only surfaces two layers away.
 *   · `roster_pattern_identity_live` (`0200:243-245`) keys on
 *     `(legal_entity_id, site, department, code, period_start)`, so the code carries the
 *     hours and the rest days: two covers of one month at one site that differ only in
 *     their shape would otherwise collide on it.
 *   · `roster_pattern_generation_complete` (`0200:237-239`) makes
 *     `generated_from_cycle_id`, `generator_version` and `crew_offset` all-or-nothing,
 *     and `authored` is `GENERATED ALWAYS AS (generated_from_cycle_id IS NULL)`. This
 *     pattern is AUTHORED — its days come from `weekdayMonth`, not from the generator —
 *     so it names no cycle. See the note below.
 *   · `pattern_day_rest_is_empty` and `pattern_day_seconds_sane` (`0200:280-282`) —
 *     `weekdayMonth` gives every work day `hours * 3600` and every rest day 0, so both
 *     hold for any `hours` in 1…24; the throw below is narrower than that and says why.
 *
 * **`restWeekdays` is empty by default, deliberately.** Every other roster in this file
 * rests Fridays, and a Friday-resting default here would put a record seeded on a Friday
 * back in exactly the hole PD-137 exists to keep specs out of — intermittently, on one
 * day in seven, which is worse than never covering at all. A cover covers.
 *
 * **`hours` is 8, 12 or 16 and nothing else.** Nothing compares `pattern_day.seconds` to
 * its `shift_type.nominal_seconds`, so a mismatched pair would be accepted by the
 * database and would simply be a lie on the row — the pattern demanding ten hours under
 * a shift type called «نهاري ٨ ساعات». The three values are the seeded types that match
 * (`seedShiftTypesFixture` above); a fourth means adding a shift type there first.
 *
 * **It does not seed a cycle.** `seedCycleFixture` is the one phase-2 builder in this
 * area that is not composed here: `rostering_day()` walks `pattern_assignment` →
 * `roster_pattern` → `pattern_day` and never reads `cycle_definition`, and naming a cycle
 * on an authored pattern would trip the generation CHECK above unless a
 * `generator_version` and `crew_offset` were invented to go with it — which would then
 * claim, through the generated `authored` column, that these days came from a generator
 * that never ran. A spec that needs a generated pattern builds it from
 * `seedCycleFixture` directly.
 *
 * **The last statement is a check, not a seed.** It asks `rostering_day()` — the same
 * function the trigger asks — whether every contract now has at least one work day in the
 * period, and throws naming the contract if one does not. A silent zero is the failure
 * mode this builder exists to prevent, and a builder that could return one while looking
 * successful would just move the silence one layer up.
 */
export async function seedRosterCoverFixture(
  options: SeedRosterCoverOptions,
): Promise<RosterCoverFixture> {
  const contractIds = [...new Set(options.contractIds)]
  if (contractIds.length === 0) throw new Error('seedRosterCoverFixture: no contracts to cover')

  const hours = options.hours ?? 8
  const shiftKey = options.shiftTypeKey ?? COVER_SHIFT_BY_HOURS[hours]
  if (!shiftKey) {
    throw new Error(
      `seedRosterCoverFixture: hours must be one of ${Object.keys(COVER_SHIFT_BY_HOURS).join(', ')} ` +
        `— ${hours} has no shift type whose nominal_seconds match, and a pattern day under a ` +
        'shift type of another length is a row that lies. Add the shift type to ' +
        'seedShiftTypesFixture first, or pass `shiftTypeKey` for a shift `hours` cannot name.',
    )
  }

  const { rows: contracts } = await ownerPool().query<{ id: string; site_id: string }>(
    'SELECT id, site_id FROM employment_contract WHERE id = ANY($1::text[])',
    [contractIds],
  )
  if (contracts.length !== contractIds.length) {
    const found = new Set(contracts.map((row) => row.id))
    throw new Error(
      `seedRosterCoverFixture: no employment_contract ${contractIds.filter((id) => !found.has(id)).join(', ')}`,
    )
  }
  const sites = new Set(contracts.map((row) => row.site_id))
  if (options.siteId === undefined && sites.size > 1) {
    throw new Error(
      `seedRosterCoverFixture: the contracts span ${sites.size} sites and a roster_pattern is ` +
        'scoped to one — name the site, or build a cover per site',
    )
  }
  const siteId = options.siteId ?? contracts[0]!.site_id

  const restWeekdays = options.restWeekdays ?? []
  const restDates = [...(options.restDates ?? [])].toSorted()
  const restLabel =
    (restWeekdays.length === 0 ? 'NONE' : [...restWeekdays].toSorted().join('')) +
    (restDates.length === 0
      ? ''
      : `-D${createHash('sha256').update(restDates.join(',')).digest('hex').slice(0, 6)}`)
  const shifts = await seedShiftTypesFixture()
  const shiftTypeId = shifts[shiftKey]

  const pattern = await seedPatternFixture({
    id: fixtureId(`RCP${coverTag(siteId, options.period, String(hours), restLabel)}`, 1),
    code: `RC-${options.period}-${hours}H-${restLabel}`,
    nameAr: `تغطية ${options.period}`,
    siteId,
    days: weekdayMonth(options.period, { hours, restWeekdays, restDates, shiftTypeId }),
  })

  const periodStart = dateOf(options.period, 1)
  const periodEnd = dateOf(options.period, daysInMonth(options.period))
  const assignmentIds: string[] = []
  for (const contractId of contractIds) {
    const assignment = await seedAssignmentFixture({
      // `siteId` belongs in this tag for the same reason it is in the pattern's tag one line
      // above: without it, two covers for one contract and period differing only in SITE
      // resolve to the same fixture id, and the second call's assignment silently keeps
      // pointing at the FIRST call's pattern.
      id: fixtureId(`RCA${coverTag(contractId, siteId, options.period, String(hours), restLabel)}`, 1),
      employmentContractId: contractId,
      rosterPatternId: pattern.id,
      validFrom: periodStart,
      validTo: nextPeriodStart(options.period),
      reason: `تغطية دوام ${options.period}`,
    })
    assignmentIds.push(assignment.id)
  }

  const { rows: covered } = await ownerPool().query<{ employment_contract_id: string }>(
    `SELECT DISTINCT employment_contract_id
       FROM rostering_day($1::text[], $2::date, $3::date)
      WHERE day_kind = 'work'`,
    [contractIds, periodStart, periodEnd],
  )
  const withCover = new Set(covered.map((row) => row.employment_contract_id))
  const uncovered = contractIds.filter((id) => !withCover.has(id))
  if (uncovered.length > 0) {
    throw new Error(
      `seedRosterCoverFixture: ${uncovered.join(', ')} still has no work day in ${options.period} ` +
        '— rostering_day() sees no cover, so the out_of_roster trigger will flag every record ' +
        'and the payable gate will withhold the whole day (PD-137). Check the contract is ' +
        'effective in this period.',
    )
  }

  // WHAT THIS CHECK IS, EXACTLY: a FLOOR, not a guarantee. It proves each contract has at
  // least ONE work day somewhere in the period, which catches the real failure — a contract
  // not effective in this period at all, the shape P3-FIX-02 found in six of the eight sites.
  // It does NOT prove cover on any particular date, and it cannot: the helper does not know
  // which dates the caller will write records for. 0301:265-272's trigger evaluates cover PER
  // DATE (`r.date = c.entry_date`), so with a non-empty `restWeekdays` a record dated on a rest
  // day is still `out_of_roster = true` — by design, since that is the case
  // `out-of-roster.spec.ts` exists for. A spec that needs a record IN roster dates it on a
  // work day.
  return { shiftTypeId, patternId: pattern.id, assignmentIds }
}

/** The first day of the month after `period` — the half-open upper bound of one month. */
function nextPeriodStart(period: string): string {
  const [year, month] = period.split('-').map(Number)
  if (!year || !month) throw new Error(`seedRosterCoverFixture: ${period} is not a yyyy-MM period`)
  return month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, '0')}-01`
}

// --------------------------------------------------------------------- holidays

export type HolidayFixture = {
  calendarId: string
  /** One row per DAY, in date order. */
  holidayIds: string[]
  dates: string[]
}

export type SeedHolidayOptions = {
  n?: number
  year?: number
  /** Defaults to the corpus's six-day May block. */
  dates?: readonly string[]
  nameAr?: string
  blockId?: string | null
  /**
   * Confirms the whole block: every day carries the same `confirmed_at = now()` and a real
   * `user_account.id` in `confirmed_by`. Default false — the new model's unconfirmed state,
   * which is what the seeded 2026 calendar is.
   */
  confirmed?: boolean
  /** The confirming account. A fresh one is minted when `confirmed` and this is omitted. */
  confirmedBy?: string
  /** `client_holiday_recognition` rows to write alongside. */
  recognitions?: ReadonlyArray<{
    commercialContractId: string
    recognised: boolean
    billingTreatment: BillingTreatment
  }>
}

let holidayConfirmerSeq = 0

/**
 * A real `user_account` id for `holiday.confirmed_by`'s FK. `holiday_confirmation_pair`
 * makes the moment and the author move together, and the author is an account — a fixture
 * cannot write 'fixture' into that column and still be telling the truth (migration 0610's
 * backfill leaves such rows unconfirmed for exactly this reason).
 */
async function holidayConfirmer(): Promise<string> {
  holidayConfirmerSeq += 1
  const id = fixtureId('HCFM', holidayConfirmerSeq)
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $2, $2, 'active', 'fixture')
     ON CONFLICT DO NOTHING`,
    [id, `holiday-confirmer-${holidayConfirmerSeq}`],
  )
  return id
}

/**
 * A holiday calendar and one row per day of a block (spec §1.4).
 *
 * The default is the six days the corpus actually marks, 2026-05-25 to 2026-05-30, as a
 * single block — because 48 h of Eid lump is six eight-hour days and a five-day calendar
 * cannot produce it. The block is UNCONFIRMED by default: the customer has not delivered a
 * calendar («أنا ما حدّدت العطل بالسنة», third meeting §9), and in the new model that is
 * `confirmed_at IS NULL`, which the calendar derives as `unconfirmed` (PD-482).
 */
export async function seedHolidayFixture(
  options: SeedHolidayOptions = {},
): Promise<HolidayFixture> {
  const n = options.n ?? 1
  const dates = [...(options.dates ?? MAY_PH_BLOCK)].toSorted()
  const year = options.year ?? Number(dates[0]?.slice(0, 4) ?? 2026)
  const calendarId = fixtureId('HYR', year - 2000)
  const confirmed = options.confirmed ?? false
  const confirmedBy = confirmed ? options.confirmedBy ?? (await holidayConfirmer()) : null

  await ownerPool().query(
    `INSERT INTO holiday_calendar (id, year, created_by)
     VALUES ($1, $2, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [calendarId, year],
  )

  const blockId =
    options.blockId === undefined
      ? dates.length > 1
        ? `BLOCK-${dates[0]}`
        : null
      : options.blockId

  const holidayIds: string[] = []
  for (const [index, date] of dates.entries()) {
    const id = fixtureId('HDAY', n * 100 + index)
    await ownerPool().query(
      `INSERT INTO holiday
         (id, calendar_id, date, name_ar, block_id, length_days, day_index,
          confirmed_at, confirmed_by, created_by)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7,
               CASE WHEN $8::boolean THEN now() ELSE NULL END, $9, 'fixture')
       ON CONFLICT (calendar_id, date) DO NOTHING`,
      [
        id,
        calendarId,
        date,
        options.nameAr ?? 'عطلة رسمية',
        blockId,
        dates.length,
        index + 1,
        confirmed,
        confirmedBy,
      ],
    )
    holidayIds.push(id)

    for (const recognition of options.recognitions ?? []) {
      await ownerPool().query(
        `INSERT INTO client_holiday_recognition
           (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
         VALUES ($1, $2, $3, $4, 'fixture')
         ON CONFLICT (commercial_contract_id, holiday_id) DO NOTHING`,
        [
          recognition.commercialContractId,
          id,
          recognition.recognised,
          recognition.billingTreatment,
        ],
      )
    }
  }

  return { calendarId, holidayIds, dates }
}

// -------------------------------------------------------------- special periods

export type SpecialPeriodFixture = {
  id: string
  validFrom: string
  validTo: string
}

export type SeedSpecialPeriodOptions = {
  n?: number
  scopeKind?: SpecialPeriodScopeKind
  scopeRef: string
  validFrom?: string
  validTo?: string
  rosterPatternId?: string | null
  adjustKind?: AdjustKind
  adjustValue?: string
  billingAdjustKind?: AdjustKind | null
  billingAdjustValue?: string | null
  nameAr?: string
  unconfirmed?: boolean
}

/**
 * A dated window (PD-9). Defaults to Ramadan 2026 at ×0.75 — the ratio that reproduces
 * both reductions the corpus confirms, 12 → 9 and 8 → 6 — and half-open, so the window
 * ending `2026-03-20` covers 19 March and not the 20th (PD-64).
 */
export async function seedSpecialPeriodFixture(
  options: SeedSpecialPeriodOptions,
): Promise<SpecialPeriodFixture> {
  const n = options.n ?? 1
  const id = fixtureId('SPRD', n)
  const validFrom = options.validFrom ?? RAMADAN_FROM
  const validTo = options.validTo ?? RAMADAN_TO

  await ownerPool().query(
    `INSERT INTO special_period_adjustment
       (id, scope_kind, scope_ref, valid_from, valid_to, roster_pattern_id, adjust_kind,
        adjust_value, billing_adjust_kind, billing_adjust_value, name_ar, unconfirmed, created_by)
     VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8::numeric, $9, $10::numeric, $11, $12, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.scopeKind ?? 'site',
      options.scopeRef,
      validFrom,
      validTo,
      options.rosterPatternId ?? null,
      options.adjustKind ?? 'ratio',
      options.adjustValue ?? '0.7500',
      options.billingAdjustKind ?? null,
      options.billingAdjustValue ?? null,
      options.nameAr ?? 'رمضان ٢٠٢٦',
      options.unconfirmed ?? false,
    ],
  )

  return { id, validFrom, validTo }
}

// ------------------------------------------------------- flips and transition days

export type FlipEventFixture = { id: string; effectiveFrom: string }

export type SeedFlipEventOptions = {
  n?: number
  actorId?: string
  authorisedRole?: string
  effectiveFrom: string
  scopeKind?: 'site' | 'department' | 'contract'
  scopeRef: string
  newPatternId: string
  transitionDayRule?: TransitionDayRule
  reason?: string
  cutoverMoment?: string | null
  previewReport?: unknown
  previewInputsHash?: string
  affectedContractIds?: readonly string[]
}

export async function seedFlipEventFixture(
  options: SeedFlipEventOptions,
): Promise<FlipEventFixture> {
  const n = options.n ?? 1
  const id = fixtureId('FEVT', n)
  await ownerPool().query(
    `INSERT INTO flip_event
       (id, actor_id, authorised_role, effective_from, scope_kind, scope_ref, new_pattern_id,
        transition_day_rule_applied, reason, cutover_moment, preview_report,
        preview_inputs_hash, affected_contract_ids)
     VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10::time, $11::jsonb, $12, $13::text[])
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.actorId ?? 'fixture',
      options.authorisedRole ?? 'project_manager',
      options.effectiveFrom,
      options.scopeKind ?? 'contract',
      options.scopeRef,
      options.newPatternId,
      options.transitionDayRule ?? 'split_at_handover',
      options.reason ?? 'قلب روستر — تجهيز اختبار',
      options.cutoverMoment ?? null,
      JSON.stringify(options.previewReport ?? {}),
      options.previewInputsHash ?? 'fixture-hash',
      options.affectedContractIds ?? [],
    ],
  )
  return { id, effectiveFrom: options.effectiveFrom }
}

export type SeedTransitionDayOptions = {
  n?: number
  employmentContractId: string
  date: string
  seconds: number
  dayKind?: DayKind
  ruleApplied?: TransitionDayRule
  outgoingPatternId?: string | null
  incomingPatternId: string
  outgoingSeconds: number
  incomingSeconds: number
  flipEventId: string
}

/**
 * A `transition_day_override` row, written the way the flip service writes one.
 *
 * The `tajwal.flip_confirm` setting is what migration 0200's trigger demands, and setting
 * it here is not a hole in the control: the control is that NOTHING ELSE sets it, and
 * `inv-02-no-write-path.spec.ts` proves both halves — the INSERT without it raises, and a
 * scan of `api/src` finds the setting written in exactly one file.
 */
export async function seedTransitionDayOverrideFixture(
  options: SeedTransitionDayOptions,
): Promise<{ id: string }> {
  const id = fixtureId('TDAY', options.n ?? 1)
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('tajwal.flip_confirm', 'on', true)")
    await client.query(
      `INSERT INTO transition_day_override
         (id, employment_contract_id, date, seconds, day_kind, rule_applied,
          outgoing_pattern_id, incoming_pattern_id, outgoing_seconds, incoming_seconds,
          flip_event_id)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (employment_contract_id, date) DO NOTHING`,
      [
        id,
        options.employmentContractId,
        options.date,
        options.seconds,
        options.dayKind ?? (options.seconds === 0 ? 'rest' : 'work'),
        options.ruleApplied ?? 'split_at_handover',
        options.outgoingPatternId ?? null,
        options.incomingPatternId,
        options.outgoingSeconds,
        options.incomingSeconds,
        options.flipEventId,
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
  return { id }
}

// ------------------------------------------------------- client roster declaration

export type SeedDeclarationOptions = {
  n?: number
  commercialContractId: string
  departmentId: string
  period?: string
  rows: ReadonlyArray<{
    declaredShiftCode: string
    dutyString?: string | null
    declaredHeadcount: number
    mappedPatternId?: string | null
  }>
  importBatchRef?: string | null
}

/**
 * The client's own plan (BR-24). Maint's is 24 of 39 workers on `"12*2"` while payroll
 * computes all 39 as monthly — a coverage commitment beside an employment agreement, and
 * the gap between them is the margin, not a discrepancy.
 */
export async function seedDeclarationFixture(
  options: SeedDeclarationOptions,
): Promise<{ ids: string[] }> {
  const n = options.n ?? 1
  const period = options.period ?? MAY
  const ids: string[] = []
  for (const [index, row] of options.rows.entries()) {
    const id = fixtureId('DECR', n * 100 + index)
    await ownerPool().query(
      `INSERT INTO client_roster_declaration
         (id, commercial_contract_id, department_id, period, declared_shift_code, duty_string,
          declared_headcount, raw_source, mapped_pattern_id, import_batch_ref, imported_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '{}'::jsonb, $8, $9, 'fixture')
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        options.commercialContractId,
        options.departmentId,
        period,
        row.declaredShiftCode,
        row.dutyString ?? null,
        row.declaredHeadcount,
        row.mappedPatternId ?? null,
        options.importBatchRef ?? null,
      ],
    )
    ids.push(id)
  }
  return { ids }
}

// ------------------------------------------------------------------ departments

/**
 * One extra department at an existing site.
 *
 * `seedOrgFixture` gives every site two — «التعبئة», open, and «الغسيل», closed on
 * 2026-03-01 — which is right for phase 1's dated-entity cases and not enough for phase 2:
 * a roster variance is reported PER DEPARTMENT (BR-24), an assignment segment is per
 * department (third meeting §3.1), and Cementra's `KK` lives in «الراجحي-اقسام»
 * specifically. Three wave-0 specs each wrote the same raw INSERT before this existed.
 *
 * Opens on the org fixture's own `validFrom` so a segment starting there does not run
 * through a department that was not yet open.
 */
export async function seedDepartmentFixture(options: {
  n: number
  siteId: string
  code?: string
  nameAr?: string
  openedOn?: string
  closedOn?: string | null
}): Promise<{ id: string; code: string }> {
  const id = fixtureId('DEPTP2', options.n)
  const code = options.code ?? `P2D-${String(options.n).padStart(2, '0')}`
  await ownerPool().query(
    `INSERT INTO department (id, site_id, series_id, name_ar, opened_on, closed_on, created_by)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      options.siteId,
      code,
      options.nameAr ?? `قسم ${options.n}`,
      options.openedOn ?? '2026-01-01',
      options.closedOn ?? null,
    ],
  )
  return { id, code }
}

// ---------------------------------------------------- the billing face of a contract

/**
 * Sets a commercial contract's `special_period_billing_face` (PD-62, migration 0200).
 *
 * `accept_adjustment` is the default and the ordinary case: the client takes the reduced
 * hours on its invoice. `bill_original` is «لا دخل لي، أنا أحاسبكم على العشر ساعات» — the
 * client that refuses the Ramadan reduction — and the gap between the two faces posts as
 * its own profitability line in phase 7.
 *
 * It lives here rather than as an option on `seedOrgFixture` because the column is phase
 * 2's and phase 1's builder should not have to know about it.
 */
export async function setSpecialPeriodBillingFace(
  commercialContractId: string,
  face: 'accept_adjustment' | 'bill_original',
): Promise<void> {
  await ownerPool().query(
    'UPDATE commercial_contract SET special_period_billing_face = $2 WHERE id = $1',
    [commercialContractId, face],
  )
}

// ------------------------------------------------------------------ re-exports

export { seedContractFixture, seedOrgFixture, seedPersonFixture }
