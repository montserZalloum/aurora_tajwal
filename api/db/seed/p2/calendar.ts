import { CLIENTS, HOLIDAYS_2026, SPECIAL_MONTHS, type Holiday } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { commercialContractId, siteId } from '../p1/keys.js'
import { departmentCode } from '../p1/org.js'
import {
  CONFIRMED_RATIO,
  RAMADAN_FROM,
  RAMADAN_TO,
  SEED_ACTOR,
  authoredPatternId,
  holidayBlockId,
  holidayCalendarId,
  holidayId,
  specialPeriodId,
} from './keys.js'

/**
 * `loadCalendar()` — the 2026 holiday calendar, one row per DAY, and its per-client
 * recognition. `loadSpecialPeriods()` — Ramadan and the prototype's three `SPECIAL_MONTHS`,
 * re-expressed as dated windows (spec §6, §1.4, §2.5; migration 0200).
 *
 * BOTH HALVES SHIP «unconfirmed» WHERE THE CORPUS DOES NOT SETTLE THE NUMBER, in each
 * table's own vocabulary. The 2026 holiday calendar («أنا ما حدّدت العطل بالسنة», third
 * meeting §9) is expressed as `holiday.confirmed_at IS NULL` — the new model's default, and
 * the state the calendar is DERIVED as `unconfirmed` from (migration 0610, PD-482) — while
 * every special-period window on a pattern length outside 12 h → 9 h and 8 h → 6 h carries
 * `special_period_adjustment.unconfirmed` (س7). The two are independent facts on independent
 * tables and neither substitutes for the other.
 *
 * A confirmed act cannot be seeded: `holiday.confirmed_by` references a real `user_account`,
 * and `SEED_ACTOR` is not one. That is deliberate — the backfill in 0610 leaves the seeded
 * calendar unconfirmed for exactly this reason.
 */

// ------------------------------------------------------------------ loadCalendar()

const CALENDAR_YEAR = 2026

/**
 * Golden (`CL-03`) is absent from EVERY `recognisedBy` list in `HOLIDAYS_2026` — it never
 * recognises a single entry, which is B7's own convention («Golden treats
 * Eid as plain rest»). A missing row already carries that meaning (it resolves through the
 * billing_recognition rule kind, phase 7, DD-8 default) — but B7 needs a SEEDED example of
 * the OTHER path too: an explicit `recognised = false` row, not merely an absent one, so
 * A-8's toggle has something to render already set. The Eid blocks and adjacent Arafah
 * day are where the corpus names the convention, so the explicit refusal is written there.
 * Every other holiday is left as a genuinely missing row for CL-03, which is the "leave some clients
 * with no row at all" half of the same requirement.
 */
const EXPLICIT_REFUSAL_CLIENT = 'CL-03'

/** `YYYY-MM-DD` + n days, plain calendar arithmetic (every date here is already civil). */
function addDaysStr(date: string, n: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const t = Date.UTC(year ?? 2026, (month ?? 1) - 1, (day ?? 1) + n)
  return new Date(t).toISOString().slice(0, 10)
}

type HolidayDayRow = {
  id: string
  date: string
  nameAr: string
  blockId: string | null
  lengthDays: number
  dayIndex: number
}

type ExpandedHoliday = { entry: Holiday; days: HolidayDayRow[] }

/**
 * `holiday`'s own migration comment is the specification: a four-day Eid block is FOUR
 * ROWS sharing a `block_id`, each carrying its `day_index` and the block's `length_days` —
 * because `UNIQUE (calendar_id, date)` is what stops two blocks overlapping. A `days: 1`
 * entry has `block_id` NULL and `length_days` 1; the `holiday_block_shape` CHECK enforces
 * `(length_days = 1) = (block_id IS NULL)`.
 */
function expandHolidays(): ExpandedHoliday[] {
  return HOLIDAYS_2026.map((entry) => {
    if (entry.days <= 1) {
      return {
        entry,
        days: [{ id: holidayId(entry.date), date: entry.date, nameAr: entry.name, blockId: null, lengthDays: 1, dayIndex: 1 }],
      }
    }
    const blockId = holidayBlockId(entry.block ?? entry.name)
    const days: HolidayDayRow[] = Array.from({ length: entry.days }, (_, i) => {
      const date = addDaysStr(entry.date, i)
      return { id: holidayId(date), date, nameAr: entry.name, blockId, lengthDays: entry.days, dayIndex: i + 1 }
    })
    return { entry, days }
  })
}

async function insertCalendar(): Promise<void> {
  await appPool().query(
    // No confirmation is seeded: `confirmed_at` defaults NULL, which is what makes the
    // calendar DERIVE as `unconfirmed` («أنا ما حدّدت العطل بالسنة», third meeting §9).
    `INSERT INTO holiday_calendar (id, legal_entity_id, year, created_by)
     VALUES ($1, default_legal_entity_id(), $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [holidayCalendarId(CALENDAR_YEAR), CALENDAR_YEAR, SEED_ACTOR],
  )
}

async function insertHolidayDays(expanded: readonly ExpandedHoliday[]): Promise<void> {
  const calendarId = holidayCalendarId(CALENDAR_YEAR)
  const pool = appPool()
  for (const { days } of expanded) {
    for (const day of days) {
      await pool.query(
        // `confirmed_at`/`confirmed_by` take their NULL defaults — every day of the
        // undelivered calendar is unconfirmed, exactly as the calendar row is.
        `INSERT INTO holiday
           (id, calendar_id, date, name_ar, block_id, length_days, day_index, created_by)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [day.id, calendarId, day.date, day.nameAr, day.blockId, day.lengthDays, day.dayIndex, SEED_ACTOR],
      )
    }
  }
}

/**
 * `client_holiday_recognition`, from `recognisedBy` — one row per (commercial_contract,
 * holiday DAY) for every client named on that entry, `recognised = true`. PLUS the explicit
 * `recognised = false` rows for `EXPLICIT_REFUSAL_CLIENT` on the Eid blocks and Arafah (B7). Every
 * other (client, holiday) pair absent from `recognisedBy` gets NO row at all — a missing
 * row is not the same fact as a `recognised = false` row, and both paths need an example.
 */
async function insertRecognitions(expanded: readonly ExpandedHoliday[]): Promise<void> {
  const pool = appPool()
  const contractNoByClient = new Map(CLIENTS.map((client) => [client.id, client.contractNo]))

  for (const { entry, days } of expanded) {
    for (const clientId of entry.recognisedBy) {
      const contractNo = contractNoByClient.get(clientId)
      if (!contractNo) throw new Error(`seed-data HOLIDAYS_2026: unknown client ${clientId} in recognisedBy`)
      const contractId = commercialContractId(contractNo)
      for (const day of days) {
        await pool.query(
          `INSERT INTO client_holiday_recognition
             (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
           VALUES ($1, $2, true, 'as_holiday', $3)
           ON CONFLICT (commercial_contract_id, holiday_id) DO NOTHING`,
          [contractId, day.id, SEED_ACTOR],
        )
      }
    }

    // B7: Arafah shares its neighbours' recognition, including Golden's explicit refusal.
    // Other single-day holidays left off `recognisedBy` remain genuinely missing rows.
    if ((entry.days > 1 || entry.date === '2026-05-26') && !entry.recognisedBy.includes(EXPLICIT_REFUSAL_CLIENT)) {
      const contractNo = contractNoByClient.get(EXPLICIT_REFUSAL_CLIENT)
      if (!contractNo) throw new Error(`seed-data CLIENTS: unknown client ${EXPLICIT_REFUSAL_CLIENT}`)
      const contractId = commercialContractId(contractNo)
      for (const day of days) {
        await pool.query(
          `INSERT INTO client_holiday_recognition
             (commercial_contract_id, holiday_id, recognised, billing_treatment, created_by)
           VALUES ($1, $2, false, 'as_worked', $3)
           ON CONFLICT (commercial_contract_id, holiday_id) DO NOTHING`,
          [contractId, day.id, SEED_ACTOR],
        )
      }
    }
  }
}

export async function loadCalendar(): Promise<void> {
  const expanded = expandHolidays()
  await insertCalendar()
  await insertHolidayDays(expanded)
  await insertRecognitions(expanded)
}

// -------------------------------------------------------------- loadSpecialPeriods()

const TWELVE_HOUR_SECONDS = 12 * 3600
const EIGHT_HOUR_SECONDS = 8 * 3600

/** `شهر سنة` (Arabic month name + Gregorian year, `SPECIAL_MONTHS[].month`'s own shape) → a
 *  half-open `[valid_from, valid_to)` calendar-month window (PD-64). */
const ARABIC_MONTHS: Record<string, string> = {
  'كانون الثاني': '01', 'شباط': '02', 'آذار': '03', 'نيسان': '04',
  'أيار': '05', 'حزيران': '06', 'تموز': '07', 'آب': '08',
  'أيلول': '09', 'تشرين الأول': '10', 'تشرين الثاني': '11', 'كانون الأول': '12',
}

function monthWindow(label: string): { validFrom: string; validTo: string } {
  const spaceIndex = label.lastIndexOf(' ')
  const name = label.slice(0, spaceIndex)
  const year = Number(label.slice(spaceIndex + 1))
  const mm = ARABIC_MONTHS[name]
  if (!mm || !Number.isInteger(year)) {
    throw new Error(`seed-data SPECIAL_MONTHS: unparseable month label "${label}"`)
  }
  const validFrom = `${year}-${mm}-01`
  const validTo = mm === '12' ? `${year + 1}-01-01` : `${year}-${String(Number(mm) + 1).padStart(2, '0')}-01`
  return { validFrom, validTo }
}

/**
 * `special_period_adjustment.roster_pattern_id`'s own length — `max(pattern_day.seconds)
 * WHERE day_kind <> 'rest'`, the same expression `gates/p2/seed-idempotent.spec.ts` groups
 * by. Throws when the pattern carries no days at all: "a window pointing at a pattern with
 * no days cannot be classified by pattern length" is the gate's own assertion, and a window
 * this loader cannot classify is a window it must not seed rather than seed unflagged.
 */
async function patternLengthSeconds(patternId: string): Promise<number> {
  const { rows } = await appPool().query<{ len: number | null }>(
    `SELECT max(seconds)::int AS len FROM pattern_day WHERE roster_pattern_id = $1 AND day_kind <> 'rest'`,
    [patternId],
  )
  const len = rows[0]?.len
  if (len == null) {
    throw new Error(
      `special periods: roster_pattern ${patternId} carries no pattern_day rows — cannot classify its ` +
        'length for the س7 flag; did loadPatterns() run first?',
    )
  }
  return len
}

/** The live yearly-plan pattern for (site, code) — QUERIED, never re-derived: this loader
 *  has no business knowing the generator's own `generator_version` (keys.ts's own warning
 *  on `generatedPatternId`, and the brief's instruction for the assignments loader applies
 *  here just as much). */
async function yearlyPlanId(site: string, code: string): Promise<string> {
  const { rows } = await appPool().query<{ id: string }>(
    `SELECT id FROM roster_pattern
      WHERE scope_site_id = $1 AND code = $2 AND period_kind = 'yearly_plan' AND retired_at IS NULL`,
    [siteId(site), code],
  )
  const id = rows[0]?.id
  if (!id) throw new Error(`special periods: no live yearly_plan roster_pattern for ${site}/${code}`)
  return id
}

type WindowSpec = {
  key: string
  scopeRef: string
  patternId: string
  validFrom: string
  validTo: string
  adjustKind: 'ratio' | 'explicit_hours'
  adjustValue: string
  nameAr: string
  reason: string
  billingAdjustKind?: 'ratio' | 'explicit_hours'
  billingAdjustValue?: string
}

/**
 * `unconfirmed` is computed HERE, never passed in — a pure function of the pattern's own
 * length, exactly the rule the gate applies and the brief restates verbatim: a window
 * naming a 12 h or 8 h pattern must NOT carry the flag; every other length MUST. This is
 * mechanical by design (0200's own comment states it as a length rule, not a "is this
 * Ramadan" rule) — it is what lets `SPECIAL_MONTHS`' non-Ramadan windows land correctly
 * without a second, separately-maintained classification.
 */
async function insertWindow(spec: WindowSpec): Promise<void> {
  const length = await patternLengthSeconds(spec.patternId)
  const unconfirmed = length !== TWELVE_HOUR_SECONDS && length !== EIGHT_HOUR_SECONDS

  await appPool().query(
    `INSERT INTO special_period_adjustment
       (id, legal_entity_id, scope_kind, scope_ref, valid_from, valid_to, roster_pattern_id,
        adjust_kind, adjust_value, billing_adjust_kind, billing_adjust_value, name_ar, reason,
        unconfirmed, created_by)
     VALUES ($1, default_legal_entity_id(), 'site', $2, $3::date, $4::date, $5, $6, $7::numeric,
             $8, $9::numeric, $10, $11, $12, $13)
     ON CONFLICT (id) DO NOTHING`,
    [
      specialPeriodId(spec.key),
      spec.scopeRef,
      spec.validFrom,
      spec.validTo,
      spec.patternId,
      spec.adjustKind,
      spec.adjustValue,
      spec.billingAdjustKind ?? null,
      spec.billingAdjustValue ?? null,
      spec.nameAr,
      spec.reason,
      unconfirmed,
      SEED_ACTOR,
    ],
  )
}

function specialMonth(id: string): (typeof SPECIAL_MONTHS)[number] {
  const found = SPECIAL_MONTHS.find((month) => month.id === id)
  if (!found) throw new Error(`seed-data SPECIAL_MONTHS: no entry ${id}`)
  return found
}

export async function loadSpecialPeriods(): Promise<void> {
  const a1 = await yearlyPlanId('JPMC', 'A1')
  const a2 = await yearlyPlanId('JPMC', 'A2')
  const cemD8a = authoredPatternId('CEM', departmentCode('CEM', 0), 'CEM-D8-A', '2026-01-01')
  const shdD10a = authoredPatternId('SHD', departmentCode('SHD', 0), 'SHD-D10-A', '2026-08-01')

  // Ramadan 2026 — the two س7-confirmed mappings, both ratio 0.75. At least one 12-hour
  // pattern (A1, Phosphate morning) and one 8-hour pattern (CEM-D8-A, Cementra's M).
  await insertWindow({
    key: 'ramadan-2026-jpmc-a1',
    scopeRef: siteId('JPMC'),
    patternId: a1,
    validFrom: RAMADAN_FROM,
    validTo: RAMADAN_TO,
    adjustKind: 'ratio',
    adjustValue: CONFIRMED_RATIO,
    nameAr: 'رمضان 2026 — الفوسفات A1 (12 ساعة ← 9)',
    reason: 'التخفيض الافتراضي المقترح لرمضان — نسبة 0.75 (س7، مؤكَّد)',
    // R-8's second face: at least one window overrides the billing face for itself. JPMC's
    // contract mode is `نسبة` (ratio); this override bills the ORIGINAL hours regardless —
    // «لا دخل لي، أنا أحاسبكم على العشر ساعات» has a seeded example.
    billingAdjustKind: 'ratio',
    billingAdjustValue: '1.0000',
  })
  await insertWindow({
    key: 'ramadan-2026-cem-d8a',
    scopeRef: siteId('CEM'),
    patternId: cemD8a,
    validFrom: RAMADAN_FROM,
    validTo: RAMADAN_TO,
    adjustKind: 'ratio',
    adjustValue: CONFIRMED_RATIO,
    nameAr: 'رمضان 2026 — سمنترا M (8 ساعات ← 6)',
    reason: 'التخفيض الافتراضي المقترح لرمضان — نسبة 0.75 (س7، مؤكَّد)',
  })

  // The prototype's three SPECIAL_MONTHS, re-expressed as windows (spec §6). Each targets
  // the DB pattern closest to its own `siteId`/`patternCode` — JPMC's `PT-JPMC-A1` becomes
  // A2 here rather than A1 (a DIFFERENT JPMC pattern, still 12 h) purely to keep this
  // window's EXCLUDE key distinct from the Ramadan-on-A1 window above; the two would
  // otherwise collide over the days late February through mid-March both windows touch.
  // SM-01's own numbers (192 payroll / 204 billing hours for the WHOLE month) are a
  // monthly total in the prototype's data model, which this schema has no column for —
  // `adjust_value` replaces ONE DAY's seconds, not a month's. Re-expressed here as a flat
  // 10-hour explicit-hours override for the month, which is honestly a substitution for the
  // prototype's own monthly figure, not a derivation from it (REPORTED, not silently
  // invented) — the classification (unconfirmed = false, its pattern is 12 h) is unaffected
  // either way, since it is computed from the pattern's length alone.
  const sm01 = specialMonth('SM-01')
  const marchWindow = monthWindow(sm01.month)
  await insertWindow({
    key: 'sm01-jpmc-a2',
    scopeRef: siteId('JPMC'),
    patternId: a2,
    validFrom: marchWindow.validFrom,
    validTo: marchWindow.validTo,
    adjustKind: 'explicit_hours',
    adjustValue: '10.0000',
    nameAr: `${sm01.month} — الفوسفات (SPECIAL_MONTHS ${sm01.id}, معاد التعبير كنافذة)`,
    reason: sm01.note,
  })

  const sm02 = specialMonth('SM-02')
  const mayWindow = monthWindow(sm02.month)
  await insertWindow({
    key: 'sm02-cem-d8a',
    scopeRef: siteId('CEM'),
    patternId: cemD8a,
    validFrom: mayWindow.validFrom,
    validTo: mayWindow.validTo,
    adjustKind: 'ratio',
    adjustValue: '0.9200',
    nameAr: `${sm02.month} — سمنترا (SPECIAL_MONTHS ${sm02.id}, معاد التعبير كنافذة)`,
    reason: sm02.note,
  })

  // SM-03 (Shutdown, August): value 310 = SHD-D10-A's own natural monthly total
  // (31 days × 10 h, restWeekdays: [] in patterns.ts) — payrollFace = billingFace = 310, no
  // actual gap. Re-expressed as an explicit 10 h/day override, which reproduces exactly
  // that total: the honest re-expression of "nothing changed" is a no-op override, not the
  // absence of a window. This is the ONE window on a pattern length س7 does not confirm
  // (10 h, neither 12 nor 8) — precisely why `SHD-D10-A` exists (patterns.ts's own header).
  const sm03 = specialMonth('SM-03')
  const augustWindow = monthWindow(sm03.month)
  await insertWindow({
    key: 'sm03-shd-d10a',
    scopeRef: siteId('SHD'),
    patternId: shdD10a,
    validFrom: augustWindow.validFrom,
    validTo: augustWindow.validTo,
    adjustKind: 'explicit_hours',
    adjustValue: '10.0000',
    nameAr: `${sm03.month} — الشت داون (SPECIAL_MONTHS ${sm03.id}, معاد التعبير كنافذة)`,
    reason: sm03.note,
  })
}
