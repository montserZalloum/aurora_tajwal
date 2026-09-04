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
 * produce these files from `docs/files-sent-from-them/`. Both scripts assert
 * every count they write against the audited verification units before writing
 * it, so a golden number here has been reproduced twice from the raw file and
 * never once from this repository's implementation. Those fifteen workbooks ARE
 * TRACKED today and are on their way out — CONVENTIONS §7 forbids committing
 * them — so finding one on disk is not permission to read it: a spec that opens
 * the `.xlsx` is a spec built on a file the project has decided to delete.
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
  /**
   * The sheet's PHYSICAL height, and the number `gate.md` §3 counts. It is not
   * `punches`, and the 148 rows between them are not `unpaired_naive`'s 148 —
   * two unrelated quantities that happen to be the same integer, which is why
   * the parts are emitted and the identity is written down:
   *
   *   1708 = 1 title + 1 «From … To …» window line + 37 section headers
   *        + 37 column headers (`header_rows`) + 72 blanks (`blank_rows`)
   *        + 1560 punches
   *
   * `extract.py` fails if that does not close. (PD-130)
   */
  rows: number
  /** One «Date | Time | Punch State | …» column header per employee block. */
  header_rows: number
  /** The all-empty spacer rows between blocks. */
  blank_rows: number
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

/**
 * The `SITE` sheet's cell for one employee row and one July day.
 *
 * THE ONLY ACCESSOR HERE THAT CAN RETURN `null`, and the reason it exists.
 * `salaryCell()` reads a `الدوام` grid, and neither grid holds a single empty
 * day cell — Phosphate writes 516 zeros, Tadamon 111, and both write a number
 * everywhere else, so `salaryCell`'s `?? null` only ever fires past index 30.
 * All 142 genuinely blank cells in this corpus live in
 * `TADAMON_SITE_VS_SALARY.site_employees`, which in turn writes no zero at all.
 * The sheet with the zeros has no blanks and the sheet-view with the blanks has
 * no zeros: INV-7's two halves — «no row is no record» and «a recorded zero is
 * a row» — are only both writable across the pair.
 *
 * Keyed by the SITE sheet's own ROW NUMBER, not by `index`. `index` is the
 * workbook's own numbering and it REPEATS: 9 sits on row 32 and again on row
 * 51, the same row-position-not-key binding that put 112 shifted references in
 * this workbook. `row` is unique across all 34 entries.
 *
 * `undefined` = no such SITE row. `null` = the cell is empty. A number
 * otherwise. The three fully-blank rows — 36, 38 and 51 — are exactly the three
 * «يوجد بصمه» employees of `site_fingerprint_markers`: the template declines to
 * fill the days it knows the fingerprint owns.
 */
export function tadamonSiteCell(row: number, day: number): number | null | undefined {
  const employee = TADAMON_SITE_VS_SALARY.site_employees.find((e) => e.row === row)
  if (!employee) return undefined
  // THE TWO ABSENCES ARE DIFFERENT FACTS AND THIS ACCESSOR KEEPS THEM APART, because that
  // distinction IS inv-07: `undefined` = no such row in the sheet; `null` = the row exists
  // and the cell is BLANK, which INV-7 says is «no record» and must not read as a zero.
  // A bare `?? null` would fold an out-of-range `day` into `null` and hand inv-07 a blank
  // cell that does not exist — the sheet has 31 days and asking for day 32 is a bug in the
  // caller, not a blank in the corpus. `days` is exactly 31 long on every row here.
  if (day < 1 || day > employee.days.length) return undefined
  return employee.days[day - 1] ?? null
}

export type PresenceDifference = { biotime_id: number; day: number; kind: 'D' | 'B' }

/**
 * The `الدوام` grid against the fingerprint, cell by cell — COMPUTED, not read.
 *
 * The inputs are the fixtures' own two arrays: `TRANSACTION_JULY
 * .presence_by_biotime_day` and `PHOSPHATE_JULY_CELLS.rows[].days`, over the 34
 * ids in `biotime_id_to_row`. `D` = the sheet claims hours and the device saw
 * nobody; `B` = the device saw somebody and the sheet claims zero.
 *
 * WHY COMPUTED. `PHOSPHATE_JULY_CELLS.presence_differences` was a hand-written
 * constant in `extract.py`, copied out of `verification-scripts/07/
 * transaction-fingerprint/` and never run against the data the same script
 * writes. It was wrong in two places — `{19,15,D}` was false, `{25,26,B}` was
 * missing — and the two errors cancelled, so the count stayed 4 and
 * `toHaveLength(4)` held for as long as it was the only assertion. Both errors
 * were the same divergence: this fixture credits an orphan check-out to its own
 * day, the verification unit does not. `extract.py` now computes the stored
 * value and this recomputes it, so the two cannot drift apart again (PD-129).
 *
 * The join is through `row.index` — the workbook's own row number, which is
 * what `biotime_id_to_row` holds — and NEVER through array position; the rows
 * are not stored in index order. `worked_days` is the fixture's single
 * definition of «a non-zero numeric cell», derived from `days` by the same
 * script in the same run.
 *
 * The denominator is 1,054 cells (34 ids × 31 days), so four differences is
 * 99.62 % — the rate `gates/p3/pairing-rate.spec.ts` measures against.
 */
export function presenceDifferences(): readonly PresenceDifference[] {
  const out: PresenceDifference[] = []
  const ids = Object.keys(PHOSPHATE_JULY_CELLS.biotime_id_to_row).sort((a, b) => Number(a) - Number(b))
  for (const id of ids) {
    const index = PHOSPHATE_JULY_CELLS.biotime_id_to_row[id]
    const row = PHOSPHATE_JULY_CELLS.rows.find((r) => r.index === index)
    // LOUD, NOT SILENT. `extract.py`'s own version calls `fail()` here, and a `continue`
    // would drop an id out of the comparison and shrink the denominator without shrinking
    // the count — the exact shape of the defect this function exists to have fixed, where
    // two errors cancelled and `toHaveLength(4)` stayed green. A map entry naming a row the
    // sheet does not have is a corrupt fixture, not a missing difference.
    if (!row) {
      throw new Error(
        `presenceDifferences: biotime_id ${id} maps to row index ${index}, which is not in ` +
          'PHOSPHATE_JULY_CELLS.rows — regenerate the corpus with extract.py',
      )
    }
    const device = new Set(TRANSACTION_JULY.presence_by_biotime_day[id] ?? [])
    const sheet = new Set(row.worked_days)
    // The month's length comes from the data, not from a literal: `days` is the sheet's own
    // per-day array and every row here is exactly 31 long. A hard-coded 31 silently walks off
    // the end of any month the corpus is ever extended with.
    for (let day = 1; day <= row.days.length; day += 1) {
      if (sheet.has(day) && !device.has(day)) out.push({ biotime_id: Number(id), day, kind: 'D' })
      else if (device.has(day) && !sheet.has(day)) out.push({ biotime_id: Number(id), day, kind: 'B' })
    }
  }
  return out
}

/**
 * The FILO pairs the verification unit reconstructed under one method.
 *
 * `FILO_AUG.pairs` is SIXTEEN entries and only FIFTEEN of them are night
 * repairs. The sixteenth — the single `filo_row` — is TEJ465: 2026-08-14,
 * 16:51 → 16:52, 60 seconds, from row 207 alone, which is `TEJ465_NOISE` and
 * c2's noise pair. So «16 night pairs» silently counts a piece of device noise
 * as a repaired night shift; assert `filoPairsBy('filo_night_repair').length`,
 * never `FILO_AUG.pairs.length`.
 */
export function filoPairsBy(method: FiloPair['method']): readonly FiloPair[] {
  return FILO_AUG.pairs.filter((p) => p.method === method)
}

/**
 * The three punch rows the database cannot hold — verified exhaustively over
 * `TRANSACTION_JULY.punches`, and there are exactly three.
 *
 * `0300`'s UNIQUE on `(device_serial, raw_badge, punched_at, punch_state)`
 * refuses the second of each byte-identical pair, so the file's 1,560 rows
 * become 1,557 `punch_event`s: `1560 = 1557 + 3`. A fixture that inserts all
 * 1,560 raises `23505`, and these three are counted among the file's 48
 * `duplicates_within_3min`, which is why at most 45 can ever be collapsed by the
 * cleaner. A natural-key rejection is `punch_events_already_present`, never a
 * collapse. (PD-128)
 *
 * All three are on `BRMC220860113`, all on 2026-07-03, all zero-gap. Join back
 * to the corpus by `rows` — `punches.find((p) => p.row === 202)` — rather than
 * by parsing `at`.
 *
 * A FOURTH NEAR-MISS IS NOT A COLLISION: rows 650/651, badge 32, 2026-07-21
 * 17:15, one Check In and one Check Out. Same device, same badge, same minute —
 * a different `punch_state`, so the natural key separates them and the database
 * takes both. It is a zero-second pair: c2's noise shape sitting inside the
 * BioTime corpus, and one of the 13 `noise_pairs_within_5min`.
 */
export const TRANSACTION_JULY_NATURAL_KEY_COLLISIONS = [
  { rows: [202, 203], serial: 'BRMC220860113', biotime_id: '13', at: '2026-07-03 05:57', state: 'Check In' },
  { rows: [1470, 1471], serial: 'BRMC220860113', biotime_id: '61', at: '2026-07-03 06:47', state: 'Check Out' },
  { rows: [1662, 1663], serial: 'BRMC220860113', biotime_id: '8', at: '2026-07-03 05:57', state: 'Check In' },
] as const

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
/**
 * `duration_seconds` is TB140's own `FILO_AUG.pairs` entry read out, not
 * 19:34 → 07:51 done in a reader's head. `NAJEH_MONTH_CROSSING` carries its
 * 44,160 the same way and the two constants are symmetric: a spec that needs a
 * night-shift duration has one to import in both corpora, and neither number
 * came from arithmetic performed by the thing being tested. `fixtures.spec.ts`
 * pins it against the pairs entry so the two cannot separate.
 */
export const TB140_NIGHT = {
  badge: 'TB140',
  in_date: '2026-08-14',
  in: '19:34',
  out_date: '2026-08-15',
  out: '07:51',
  entry_date: '2026-08-14',
  duration_seconds: 44_220,
} as const
