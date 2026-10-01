import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * The phase-4 fixture barrel: the five group-D corpus grids plus the five
 * AUTHORED phase-4 fixtures (spec.md §6, tasks.md P4-T01).
 *
 * This is a NEW loader, deliberately not part of `../corpus/index.ts`: that
 * barrel is a highly shared phase-3 surface (34 spec files) and P4-T01 is
 * forbidden to touch it. Everything phase 4 needs lands here.
 *
 * THE JSON IS THE INPUT, THE WORKBOOK NEVER IS (CONVENTIONS §5). The grids were
 * produced by `tools/corpus/extract-grid.py` from the read-only customer
 * workbooks, which assert every documented control at extraction time and stop
 * on a contradiction instead of normalizing one. Bucket values under
 * `expected` / `expected_totals` / `salary_row` are the file's OWN cells — the
 * الدوام engine blocks (Over_1 = overtime, Over_2 = rest_day, Over-ph =
 * holiday) and the SALARY money block — never output of this repository's
 * classification logic.
 *
 * CORPUS vs AUTHORED is a load-bearing distinction in this directory. Every
 * file carries an `origin` field: `corpus` = read out of a customer workbook
 * (with its sha256 and sheet/column provenance); `authored` = written for
 * phase 4 because the corpus has no instance (the PH-crossing night, PRD
 * §5.4.3) or because the evidence lives outside any workbook (authorisation
 * rows). The gate report must say which is which.
 *
 * THE CHECKSUMS ARE PART OF THE FIXTURE (same rule as the phase-3 corpus):
 * `fixtures.spec.ts` pins the sha256 of each JSON, so a regenerated grid that
 * moves a number arrives as a red test, not as four newly-passing ones.
 */

function load<T>(name: string): { text: string; data: T } {
  const text = readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8')
  return { text, data: JSON.parse(text) as T }
}

function loadCorpus<T>(unit: string): { text: string; data: T } {
  const text = readFileSync(
    fileURLToPath(new URL(`../corpus/${unit}/grid.json`, import.meta.url)),
    'utf8',
  )
  return { text, data: JSON.parse(text) as T }
}

export function sha256Of(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

// ──────────────────────────────────────────── the corpus grids (group D)

/** `work` | `rest` | `public_holiday` — from the roster block the engine used. */
export type GridRosterKind = 'work' | 'rest' | 'public_holiday'

/**
 * The file's own bucket cells for one day. `overtime` = the Over_1 block,
 * `rest_day` = Over_2, `holiday` = Over-ph. THE HEADER LABELS ARE NOT THE
 * MEANING — AO/AQ are crossed relative to their sources and differ across
 * files (each grid's `provenance.label_warning`); these keys follow the engine
 * blocks, which are the one invariant across every payroll file.
 */
export type GridDayExpected = {
  basic: number
  overtime: number
  rest_day: number
  holiday: number
}

export type GridDay = {
  date: string
  roster_kind: GridRosterKind
  /** The roster cell: a number (a written 0 is a rest day) or null («PH» text or blank). */
  roster_hours: number | null
  /**
   * The SALARY day cell (a pasted constant): `null` = BLANK, `0` = a WRITTEN
   * ZERO — the distinction the workbooks' engine erases and INV-7 exists to
   * keep (مجدي's 31 written zeros vs عبد العظيم's 31 blanks, phosphate grid).
   */
  actual_hours: number | null
  expected: GridDayExpected
}

/** How a SALARY money-block cell got its value — the D3 evidence. */
export type GridCellKind = 'formula' | 'constant' | 'blank'

export type GridRow = {
  /** Row numbers in the workbook: `row` in SALARY, `engine_row` in الدوام. */
  row: number
  engine_row: number
  serial: number
  person: string
  department: string | null
  job: string | null
  contract: string | null
  attendance_type: string | null
  pattern: string | null
  rate: number | null
  allowance: number | null
  days: GridDay[]
  /** The engine's own block totals (الدوام AI, BP, CW, ED, FK, GR). */
  expected_totals: {
    actual: number
    required: number
    basic: number
    overtime: number
    rest_day: number
    holiday: number
  }
  /** The SALARY money-block cells (AK, AL, AM, AN, AO, AQ, AR), with each
   * bucket cell's kind — a `blank` overtime cell is a DELETED link (the JPMC
   * 385.5 h), a `constant` is a hand-typed number (قصي's 27). */
  salary_row: {
    total_actual: number | null
    required: number | string | null
    basic: number | null
    overtime: number | null
    holiday: number | null
    rest_day: number | null
    continuity_flag: boolean | null
    cell_kinds: Record<'basic' | 'overtime' | 'holiday' | 'rest_day', GridCellKind>
  }
}

export type GridPattern = {
  helper_row: number
  scheduled_days: number | null
  required_hours: number | null
  /** The SALARY helper row's day cells: hours, «PH», or null (blank = rest). */
  template_days: Array<number | 'PH' | null>
}

export type CorpusGrid = {
  unit: string
  origin: 'corpus'
  generated_by: string
  period: string
  source: {
    workbook: string
    workbook_sha256: string
    workbook_path: string
    salary_sheet: string
    engine_sheet: string
    note: string
  }
  provenance: {
    salary_columns: Record<string, string>
    engine_blocks: Record<string, string>
    label_warning: string
    header_notes: string[]
    bucket_meaning: string
  }
  patterns: Record<string, GridPattern>
  rows: GridRow[]
}

const jpmc = loadCorpus<CorpusGrid>('07-jpmc-shadeeh')
export const GRID_JPMC_SHADEEH = jpmc.data
export const GRID_JPMC_SHADEEH_SHA256 = sha256Of(jpmc.text)

const cementraOther = loadCorpus<CorpusGrid>('05-cementra-other')
export const GRID_CEMENTRA_OTHER = cementraOther.data
export const GRID_CEMENTRA_OTHER_SHA256 = sha256Of(cementraOther.text)

const phosphate = loadCorpus<CorpusGrid>('07-phosphate')
export const GRID_PHOSPHATE = phosphate.data
export const GRID_PHOSPHATE_SHA256 = sha256Of(phosphate.text)

const gas = loadCorpus<CorpusGrid>('05-gas')
export const GRID_GAS = gas.data
export const GRID_GAS_SHA256 = sha256Of(gas.text)

const cementraMain = loadCorpus<CorpusGrid>('05-cementra-main')
export const GRID_CEMENTRA_MAIN = cementraMain.data
export const GRID_CEMENTRA_MAIN_SHA256 = sha256Of(cementraMain.text)

/** The five grids in unit order — for assertions that hold for all of them. */
export const CORPUS_GRIDS = [
  GRID_JPMC_SHADEEH,
  GRID_CEMENTRA_OTHER,
  GRID_PHOSPHATE,
  GRID_GAS,
  GRID_CEMENTRA_MAIN,
] as const

// ──────────────────────────────────────────── the authored phase-4 fixtures

export type PhCrossingDistribution = {
  basic_hours: number
  overtime_hours: number
  rest_day_hours: number
  holiday_hours: number
}

export type PhCrossingCase = {
  key: string
  orientation: string
  person_ref: string
  contract_ref: string
  entry_date: string
  entry_day_kind: 'work' | 'public_holiday'
  next_date: string
  next_day_kind: 'work' | 'public_holiday'
  punch_in: string
  punch_out: string
  actual_hours: number
  roster_hours: number | null
  ph_seconds_inside: number
  first_pass: PhCrossingDistribution
  /**
   * Both `bucket_source` candidates. The forward orientation (a work day crossing
   * INTO the PH) differs by construction (PRD §5.4.3: 8/0/6 versus 6/2/6); the
   * entry-day-is-PH orientation classifies by physical segment against the entry
   * PH day's carried `R` (PD-349), so its two candidates coincide at 8/0/0/6.
   */
  expected: { overtime_first: PhCrossingDistribution; basic_first: PhCrossingDistribution }
  /**
   * The weighted-hours delta between the two candidates, where the shape records
   * it: `0` for the entry-day-is-PH orientation, because a PH day carries `R` and
   * the split is by physical segment, not bucket order (PD-349).
   */
  weighted_hours_delta_hours?: number
  expected_note: string
}

export type PhCrossingNight = {
  origin: 'authored'
  fixture: 'ph-crossing-night'
  authored_by: string
  why_authored: string
  expectation_source: string
  timezone: string
  default_bucket_source: 'overtime_first'
  cases: PhCrossingCase[]
}

const phCrossing = load<PhCrossingNight>('ph-crossing-night.json')
export const PH_CROSSING_NIGHT = phCrossing.data
export const PH_CROSSING_NIGHT_SHA256 = sha256Of(phCrossing.text)

export type StandardDayCohort = {
  origin: 'authored'
  fixture: 'standard-day-cohort'
  authored_by: string
  why_authored: string
  expectation_source: string
  period: string
  cohort: {
    site_ref: string
    department_ref: string
    attendance_type: string
    standard_day_hours: number
    pattern_assignments: string
  }
  day_shape: string
  expected: {
    with_standard_day: {
      per_person: { basic_hours: number; overtime_hours: number; rest_day_hours: number; standard_day_applied: boolean }
      cohort: { actual_hours: number; basic_hours: number; overtime_hours: number }
      note: string
    }
    without_standard_day: {
      per_person: { basic_hours: number; overtime_hours: number; rest_day_hours: number; standard_day_applied: boolean }
      note: string
    }
  }
  rows: Array<{ person_ref: string; contract_ref: string; name_ar: string; days: Record<string, number> }>
}

const standardDay = load<StandardDayCohort>('standard-day-cohort.json')
export const STANDARD_DAY_COHORT = standardDay.data
export const STANDARD_DAY_COHORT_SHA256 = sha256Of(standardDay.text)

export type AuthorisationRecord = {
  record_ref: string
  person_ref: string
  contract_ref: string
  department_ref: string
  entry_date: string
  overtime_hours: number
}

export type AuthorisationCases = {
  origin: 'authored'
  fixture: 'authorisation-cases'
  authored_by: string
  why_authored: string
  expectation_source: string
  gate_from: string
  gate_rule: string
  cases: Array<Record<string, unknown>>
  invariant: string
}

const authorisation = load<AuthorisationCases>('authorisation-cases.json')
export const AUTHORISATION_CASES = authorisation.data
export const AUTHORISATION_CASES_SHA256 = sha256Of(authorisation.text)

export type TotalsOnlyDay = {
  origin: 'authored'
  fixture: 'totals-only-day'
  authored_by: string
  why_authored: string
  expectation_source: string
  person_ref: string
  entry_date: string
  statutory_day_hours: number
  records: Array<{
    record_ref: string
    contract_ref: string
    actual_hours: number
    punch_in: string | null
    punch_out: string | null
  }>
  expected: {
    per_contract_overtime_hours: number[]
    person_day: {
      total_actual_hours: number
      summed_contract_hours: number
      statutory_basic_hours: number
      statutory_overtime_hours: number
      contract_count: number
      over_16h: boolean
      over_24h: boolean
      concurrency_check_kind: 'day_sum_only'
    }
    note: string
  }
}

const totalsOnly = load<TotalsOnlyDay>('totals-only-day.json')
export const TOTALS_ONLY_DAY = totalsOnly.data
export const TOTALS_ONLY_DAY_SHA256 = sha256Of(totalsOnly.text)

export type OverlappingTimedRecords = {
  origin: 'authored'
  fixture: 'overlapping-timed-records'
  authored_by: string
  why_authored: string
  expectation_source: string
  timezone: string
  person_ref: string
  overlap_case: {
    entry_date: string
    records: Array<{
      record_ref: string
      contract_ref: string
      punch_in: string
      punch_out: string
      actual_hours: number
    }>
    expected: {
      concurrency_check_kind: 'time_overlap'
      overlap_seconds: number
      overlap_window: { from: string; to: string }
      queue_item: 'cross_contract_overlap'
      summed_contract_hours: number
      person_day_total_hours: number
      over_16h: boolean
    }
  }
  non_overlapping_control: {
    entry_date: string
    records: Array<{
      record_ref: string
      contract_ref: string
      punch_in: string
      punch_out: string
      actual_hours: number
    }>
    expected: {
      concurrency_check_kind: 'time_overlap'
      overlap_seconds: number
      queue_item: null
      summed_contract_hours: number
      person_day_total_hours: number
      over_16h: boolean
    }
    note: string
  }
}

const overlapping = load<OverlappingTimedRecords>('overlapping-timed-records.json')
export const OVERLAPPING_TIMED_RECORDS = overlapping.data
export const OVERLAPPING_TIMED_RECORDS_SHA256 = sha256Of(overlapping.text)

/** The five authored fixtures, for assertions that hold for all of them. */
export const AUTHORED_FIXTURES = [
  PH_CROSSING_NIGHT,
  STANDARD_DAY_COHORT,
  AUTHORISATION_CASES,
  TOTALS_ONLY_DAY,
  OVERLAPPING_TIMED_RECORDS,
] as const

// ─────────────────────────────────────────────────────────────── accessors

/** A grid's row for one person, by the workbook's own name string. */
export function gridRowByName(grid: CorpusGrid, person: string): GridRow {
  const row = grid.rows.find((r) => r.person === person)
  if (!row) throw new Error(`${grid.unit}: no row named «${person}»`)
  return row
}

/**
 * The four buckets of a row summed from its DAY CELLS — the derivation the
 * reconciliation controls are made of, so a spec sums stored cells rather than
 * trusting a stored total (P4-T01: controls come from row/cell data).
 */
export function dayBucketSums(row: GridRow): GridDayExpected & { actual: number } {
  const out = { basic: 0, overtime: 0, rest_day: 0, holiday: 0, actual: 0 }
  for (const day of row.days) {
    out.basic += day.expected.basic
    out.overtime += day.expected.overtime
    out.rest_day += day.expected.rest_day
    out.holiday += day.expected.holiday
    out.actual += day.actual_hours ?? 0
  }
  return out
}
