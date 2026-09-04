import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * The phase-3 corpus fixtures — the two real punch exports and the two salary
 * grids they are measured against — loaded once, typed, and checksummed.
 *
 * ONE LOADER, NOT FOUR. Twenty-odd specs across `cases/c`, `cases/l`,
 * `invariants` and `gates/p3` read these files. A spec that does its own
 * `JSON.parse` picks its own field names, its own idea of what a punch is, and
 * its own silent tolerance for a missing key — and twenty specs that disagree
 * about the corpus agree with each other about nothing. Everything below is the
 * one shape; the specs assert against it.
 *
 * THE JSON IS THE INPUT, THE WORKBOOK NEVER IS (CONVENTIONS §5, and CI has no
 * openpyxl). `extract.py` and `verification-scripts/08-filo/filo_20260815.py`
 * produce these files from `docs/files-sent-from-them/`, which is not committed.
 * Both scripts assert every count they write against the audited verification
 * units before writing it, so a golden number here has been reproduced twice
 * from the raw file and never once from this repository's implementation.
 *
 * THE CHECKSUMS ARE PART OF THE FIXTURE. `fixtures.spec.ts` pins the sha256 of
 * each JSON. A regenerated fixture that moves a number moves a checksum, and the
 * checksum is what makes that visible in a diff instead of arriving as four
 * newly-passing tests.
 */

function load<T>(name: string): { text: string; data: T } {
  const text = readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8')
  return { text, data: JSON.parse(text) as T }
}

export function sha256Of(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

// ────────────────────────────────────────────── transaction-july.json

export type BioTimeEmployee = {
  biotime_id: string
  name: string
  position: string
  department: string
  department_id: string
  header_row: number
}

/** One row of the export, verbatim. `null` where the cell was empty. */
export type BioTimePunch = {
  row: number
  biotime_id: string
  /** `yyyy-mm-dd`, Asia/Amman business date as the device wrote it. */
  date: string
  /** `HH:MM`. The export carries no seconds; exactness begins at the pair. */
  time: string
  punch_state: 'Check In' | 'Check Out'
  mask: string | null
  temperature: string | null
  work_code: string | null
  work_code_alias: string | null
  serial: string
  device: string
  data_source: string | null
}

/**
 * The counts the cleaning engine must reproduce, under two NAMED pairing rules.
 *
 * `unpaired_naive` and `midnight_crossings` at the top level are the plain state
 * machine; `oldest_plausible` is spec §2.6's rule — close a check-out against the
 * OLDEST pending check-in within the 20 h window. They differ, and they differ on
 * which DAY a shift lands on, which is BR-5 money. Any assertion picks one.
 */
export type BioTimeExpected = {
  rows: number
  blocks: number
  punches: number
  check_in: number
  check_out: number
  duplicates_within_3min: number
  noise_pairs_within_5min: number
  unpaired_naive: number
  midnight_crossings: number
  month_crossings: number
  oldest_plausible: {
    shifts: number
    orphan_in: number
    orphan_out: number
    stray_in: number
    midnight_crossings: number
    month_crossings: number
    spans_over_16h: number
  }
}

export type TransactionJuly = {
  source: string
  sha256: string
  sheet: string
  window: { start: string; end: string }
  devices: Record<string, string>
  employees: BioTimeEmployee[]
  punches: BioTimePunch[]
  expected: BioTimeExpected
  /** Fingerprint id → the July days that id has any presence on, by ENTRY day. */
  presence_by_biotime_day: Record<string, number[]>
}

const transaction = load<TransactionJuly>('transaction-july.json')
export const TRANSACTION_JULY = transaction.data
export const TRANSACTION_JULY_SHA256 = sha256Of(transaction.text)

// ───────────────────────────────────────────────────── filo-aug.json

export type FiloRow = {
  row: number
  badge: string
  first_name: string
  last_name: string
  dept_code: string
  dept: string
  date: string
  weekday: string
  /** `HH:MM` or `''`. 212 of the 213 rows carry exactly one side. */
  in: string
  out: string
  total: string
  side: 'in' | 'out' | 'both'
}

/**
 * A pair the FILO verification unit reconstructed.
 *
 * `filo_night_repair` is the one that matters: an out-only row at D joined to an
 * in-only row at D−1 because the in clock is later than the out clock. Its
 * `entry_date` is D−1 (BR-5) — the Friday, not the Saturday — and Friday is a
 * weekly rest day when phase 7 prices it.
 */
export type FiloPair = {
  badge: string
  entry_date: string
  in_date: string
  in: string
  out_date: string
  out: string
  method: 'filo_row' | 'filo_night_repair'
  duration_seconds: number
  dept: string
  dept_code: string
  name: string
  rows: number[]
}

export type FiloAug = {
  source: string
  sha256: string
  sheet: string
  window: { from: string; to: string }
  counts: {
    rows: number
    badges: number
    in_only: number
    out_only: number
    both: number
    night_pairs: number
    same_day_pairs: number
    unpaired_in: number
    orphan_out: number
  }
  /** The client's own department strings. EVIDENCE, never a verdict (INV-8). */
  departments: Record<string, string>
  rows: FiloRow[]
  pairs: FiloPair[]
  unpaired_in: Array<{ row: number; badge: string; date: string; in: string }>
  orphan_out: Array<{ row: number; badge: string; date: string; out: string }>
}

const filo = load<FiloAug>('filo-aug.json')
export const FILO_AUG = filo.data
export const FILO_AUG_SHA256 = sha256Of(filo.text)

// ──────────────────────────────────────── the two `الدوام` salary grids

/**
 * One employee row of a `الدوام` sheet.
 *
 * `days` is the raw cell — `null` for an empty cell, a number otherwise —
 * because a blank and a `0` are the SAME claim in these workbooks and are two
 * different facts here (INV-7: no row is no record; a recorded zero is a row).
 * `worked_days` is the derived «the sheet says hours were worked» set.
 */
export type DowamRow = {
  index: number
  row: number
  name: string
  work_code: string | number | null
  days: Array<number | string | null>
  original: number | null
  worked_days: number[]
}

export type PhosphateJulyCells = {
  source: string
  sha256: string
  sheet: string
  period: string
  rows: DowamRow[]
  /** Fingerprint id → `الدوام` row index. Derived from NAMES by the p07 unit. */
  biotime_id_to_row: Record<string, number>
  rows_without_fingerprint: number[]
  presence_differences: Array<{ biotime_id: number; day: number; kind: 'D' | 'B' }>
  note: string
}

const phosphate = load<PhosphateJulyCells>('phosphate-july-cells.json')
export const PHOSPHATE_JULY_CELLS = phosphate.data
export const PHOSPHATE_JULY_CELLS_SHA256 = sha256Of(phosphate.text)

export type TadamonSiteVsSalary = {
  source: string
  sha256: string
  period: string
  rows: DowamRow[]
  biotime_id_to_row: Record<string, number>
  /** The three `SITE` day templates — T, TT, A — the grid is generated from. */
  site_day_templates: Array<{ row: number; type: string; days: Array<number | null> }>
  site_employees: Array<{
    row: number
    index: number | null
    name: string
    salary: number | null
    job_title: string | null
    type: string | null
    days: Array<number | null>
  }>
  /** The three «يوجد بصمه» rows — machine evidence through PHOSPHATE's devices. */
  site_fingerprint_markers: Array<{ row: number; name: string }>
  distinct_day_signatures: number
  most_repeated_signature_rows: number
  note: string
}

const tadamon = load<TadamonSiteVsSalary>('tadamon-site-vs-salary.json')
export const TADAMON_SITE_VS_SALARY = tadamon.data
export const TADAMON_SITE_VS_SALARY_SHA256 = sha256Of(tadamon.text)

// ───────────────────────────────────────────────────────── derivations

/** `2026-07-31` + `17:44` → an ISO instant in Asia/Amman (+03:00, no DST). */
export function ammanInstant(date: string, time: string): string {
  return `${date}T${time}:00+03:00`
}

/** Every punch of one fingerprint id, in chronological order. */
export function punchesOf(biotimeId: string | number): BioTimePunch[] {
  const id = String(biotimeId)
  return TRANSACTION_JULY.punches
    .filter((p) => p.biotime_id === id)
    .sort((a, b) => ammanInstant(a.date, a.time).localeCompare(ammanInstant(b.date, b.time)))
}

/** The employee block header for a fingerprint id, or `undefined`. */
export function employeeOf(biotimeId: string | number): BioTimeEmployee | undefined {
  return TRANSACTION_JULY.employees.find((e) => e.biotime_id === String(biotimeId))
}

/** Every FILO row for one badge, in date order. */
export function filoRowsOf(badge: string): FiloRow[] {
  return FILO_AUG.rows.filter((r) => r.badge === badge).sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * The `الدوام` cell a salary sheet holds for a fingerprint id on a July day.
 *
 * Returns `null` for an empty cell and `0` for a written zero — the distinction
 * the workbook does not make and INV-7 exists to keep. `undefined` means the id
 * has no row in that sheet at all.
 */
export function salaryCell(
  sheet: PhosphateJulyCells | TadamonSiteVsSalary,
  biotimeId: string | number,
  day: number,
): number | string | null | undefined {
  const index = sheet.biotime_id_to_row[String(biotimeId)]
  if (index === undefined) return undefined
  const row = sheet.rows.find((r) => r.index === index)
  if (!row) return undefined
  return row.days[day - 1] ?? null
}

/** The 34 Phosphate ids and the 3 Tadamon ids the fingerprint covers. */
export const PHOSPHATE_FINGERPRINT_IDS = Object.keys(PHOSPHATE_JULY_CELLS.biotime_id_to_row)
export const TADAMON_FINGERPRINT_IDS = Object.keys(TADAMON_SITE_VS_SALARY.biotime_id_to_row)

/** The two Phosphate device serials the export carries, and their names. */
export const PHOSPHATE_DEVICES = TRANSACTION_JULY.devices

/**
 * `gate.md` §1's reference pair: ناجح [10], in 31-07 17:44, out 01-08 06:00.
 * One pair, entry day 31 July, exactly 44,160 seconds. C3 asserts all three.
 */
export const NAJEH_MONTH_CROSSING = {
  biotime_id: '10',
  in: { date: '2026-07-31', time: '17:44' },
  out: { date: '2026-08-01', time: '06:00' },
  entry_date: '2026-07-31',
  duration_seconds: 44_160,
} as const

/** C2/C4's reference rows: the noise pair, and the joined night shift. */
export const TEJ465_NOISE = { badge: 'TEJ465', date: '2026-08-14', in: '16:51', out: '16:52' } as const
export const TB140_NIGHT = {
  badge: 'TB140',
  in_date: '2026-08-14',
  in: '19:34',
  out_date: '2026-08-15',
  out: '07:51',
  entry_date: '2026-08-14',
} as const
