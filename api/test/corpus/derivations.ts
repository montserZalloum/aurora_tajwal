import { Dec, SS_EMPLOYEE_RATE } from '@tajwal/contracts'
import type { CorpusUnit } from './harness.js'

/**
 * `api/test/corpus/derivations.ts` — the five `computed_from_fixture` rows of
 * `expected-deltas.json` (gate.md §2.4 rows 2, 5, 6, 7, 10; spec §6.4).
 *
 * **A GATE THAT ASSERTS A NUMBER NOBODY DERIVED IS THE v1.0 FAILURE REPEATED**
 * (README §«the bucket rule»). Every function here reads the unit's committed JSON
 * (`inputs.json` / `expected.json` / `exceptions.json` / `profile.json`) and returns
 * its figure with `Dec` arithmetic — never a JS float, never a typed-in constant
 * (INV-5). The harness re-exports these through its five `deriveRow*` seams.
 *
 * The fixtures are the analysis's DESCRIPTIVE surface (`profile.templates` carries
 * the site's observed codes, PD-401); the arithmetic below is the only place a
 * corpus figure is produced. Where the fixture contradicts spec §6.5 the note says
 * so — the burn-down (T27) reads it, the harness is never bent to make a unit green.
 */

export type DerivedPerRow = {
  person_key: string
  figure: string
  /**
   * PD-427: the workbook column the figure is measured on when the row measures several
   * columns per person (row 10's AW/AX/AY, row 2's AY, row 6's BF/BH, row 5's BI, row
   * 3/4's BK, row 11's BL/BM/… cells). Absent when the figure is person-wide.
   */
  column?: string
}

/** What a `deriveRow*` function returns: the row number, its figure(s), the rows, and why. */
export type DerivedRow = {
  row: number
  /** The measured hours, when the row is measured on a quantity. */
  hours?: string
  /** The measured amount in JOD, or null when the row carries no money figure. */
  amount: string | null
  /** Per-person contributions that sum to `hours`/`amount`. */
  per_row: DerivedPerRow[]
  note: string
}

const HOURS_PER_DAY = 8

/** The instance type `Dec` produces; `Dec` itself is the configured constructor, not a type. */
type DecValue = InstanceType<typeof Dec>

function cell(unit: CorpusUnit, personKey: string, column: string): DecValue | null {
  const text = unit.expected.cells[`${personKey}:${column}`]
  if (text === undefined) return null
  return new Dec(text)
}

function decimal(value: string | undefined | null, fallback = '0'): DecValue {
  return new Dec(value === undefined || value === null || value === '' ? fallback : value)
}

function employeeOf(unit: CorpusUnit, personKey: string) {
  return unit.inputs.employees.find((employee) => employee.person_key === personKey)
}

/** `hours_by_day` is an integer second grid keyed by day-of-month; `0` (absent) is unworked. */
function requiredHoursByPattern(unit: CorpusUnit): Record<string, DecValue> {
  const out: Record<string, DecValue> = {}
  for (const pattern of unit.inputs.roster_patterns) {
    let seconds = 0
    for (const value of Object.values(pattern.hours_by_day)) seconds += value
    out[pattern.pattern_code] = new Dec(seconds).div(3600)
  }
  return out
}

function calendarDays(period: string): number {
  const [year, month] = period.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 0)).getUTCDate()
}

function unitMoney(value: DecValue): string {
  return value.toString()
}

/* ─────────────────────────────────────────────────────────────── row 1 · JPMC */

/**
 * Row 1 (PD-435) — JPMC's seven monthly rows whose OT link was DELETED (`محذوفة`). The
 * file's `AN` and `AW` read 0; the hours PRD §8.2 row 1 says the system pays are the
 * analysis's own reconstruction, the ledger's `rule_value` on the deleted `AN` cell —
 * never the fixture's `AW`/`AN` (which the deletion zeroed). Per person: `AN` figure =
 * the ledger hours, `AW` figure = `hours × salary ÷ 248 × 1.25`. Σ AN over the seven
 * monthly rows is 385.5 h (asserted in `expected-deltas-derived.spec.ts`).
 */
export function deriveRow1Jpmc(unit: CorpusUnit): DerivedRow {
  const per_row: DerivedPerRow[] = []
  let hours = new Dec(0)
  let amount = new Dec(0)
  for (const exception of unit.exceptions.exceptions) {
    if (exception.kind !== 'محذوفة' || exception.column !== 'AN') continue
    const employee = employeeOf(unit, exception.person_key)
    if (!employee || employee.attendance_type !== 'شهري') continue
    const otHours = decimal(exception.rule_value)
    if (otHours.isZero()) continue
    const pay = otHours.mul(decimal(employee.pay_rate)).div(248).mul('1.25')
    hours = hours.add(otHours)
    amount = amount.add(pay)
    per_row.push({ person_key: employee.person_key, column: 'AN', figure: unitMoney(otHours) })
    per_row.push({ person_key: employee.person_key, column: 'AW', figure: unitMoney(pay) })
  }
  return {
    row: 1,
    hours: unitMoney(hours),
    amount: unitMoney(amount),
    per_row,
    note: `JPMC OT the file deleted: Σ the ledger's محذوفة AN rule_value × salary ÷ 248 × 1.25 (${per_row.length / 2} monthly rows)`,
  }
}

/* ────────────────────────────────────────────────────────────────── row 2 · Golden */

/**
 * Row 2 — Golden May: the 8 people whose `Friday!AV` carries the 48 h Eid lump, each
 * paid Friday 29 (inside Eid) twice. The population is read from the fixture's
 * declared regions (`exceptions[].source === 'declared_region'`, column `AV`,
 * value 48), the guard from the population's own attendance types: all eight are
 * شهري, so `BR-6a` applies; a يوميات row here would have made the guard `INV-4`.
 *
 * `system − file = −8 h × salary ÷ 248` per monthly person (`−64` h over eight),
 * the basic denominator of an 8 h day on a 31-day month (spec §2.6/§2.7).
 */
export function deriveRow2Golden(unit: CorpusUnit): DerivedRow {
  const lumpCells = unit.exceptions.exceptions.filter(
    (entry) => entry.source === 'declared_region' && entry.column === 'AV' && entry.file_value === '48',
  )
  const population = [...new Set(lumpCells.map((entry) => entry.person_key))]
  const types = new Set<string>()
  const per_row: DerivedPerRow[] = []
  let hours = new Dec(0)
  let amount = new Dec(0)

  for (const personKey of population) {
    const employee = employeeOf(unit, personKey)
    if (!employee) continue
    const attendanceType = employee.attendance_type
    types.add(attendanceType)
    const slot = decimal('8') // the Friday!AR slot (the second pay of the day)
    hours = hours.sub(slot)
    if (attendanceType === 'شهري') {
      const salary = decimal(employee.pay_rate)
      const money = salary.mul(slot).div(248)
      amount = amount.sub(money)
      per_row.push({ person_key: personKey, column: 'AY', figure: unitMoney(money.neg()) })
    }
    // A daily-wage row is priced by INV-4, not BR-6a — no monthly denominator exists, so
    // PD-427 leaves the person with no figure (a difference there is (d), never (b)).
  }

  const dailyWage = types.has('يوميات')
  return {
    row: 2,
    hours: unitMoney(hours),
    amount: unitMoney(amount),
    per_row,
    note: dailyWage
      ? 'BR-6a does not apply: the population carries a daily-wage row (the guard is INV-4)'
      : `BR-6a applies — all ${population.length} rows are شهري; −8 h each × salary ÷ 248, −64 h total`,
  }
}

/* ────────────────────────────────────────────────────────────────── row 5 · Tadamon */

/**
 * Row 5 — Tadamon: annual leave computed then dropped from `gross`. The omitted pay
 * is `Σ annual hours × salary ÷ denominator` from the fixture's `leave_ledgers`
 * (`leave_type === 'annual'`), the denominator being the site's observed 248
 * (`leave_policy.parameters.denominator`; annual_divisor = 1).
 *
 * On the committed July fixture every annual grid is empty (the report's «العطل
 * نائم» line), so the derived figure is exactly 0 — computed, not assumed.
 */
export function deriveRow5Tadamon(unit: CorpusUnit): DerivedRow {
  const template = unit.profile.templates.leave_policy?.parameters as Record<string, unknown> | undefined
  const denominator = decimal(String(template?.denominator ?? '248'), '248')
  const per_row: DerivedPerRow[] = []
  let amount = new Dec(0)
  let omittedHours = new Dec(0)

  for (const ledger of unit.inputs.leave_ledgers as Array<Record<string, unknown>>) {
    if (ledger.leave_type !== 'annual') continue
    const hours = decimal(String(ledger.hours ?? '0'))
    if (hours.isZero()) continue
    const personKey = String(ledger.person_key)
    const employee = employeeOf(unit, personKey)
    if (!employee) continue
    const pay = decimal(employee.pay_rate).mul(hours).div(denominator)
    amount = amount.add(pay)
    omittedHours = omittedHours.add(hours)
    per_row.push({ person_key: personKey, column: 'BI', figure: unitMoney(pay) })
  }

  return {
    row: 5,
    hours: unitMoney(omittedHours),
    amount: unitMoney(amount),
    per_row,
    note:
      per_row.length === 0
        ? 'annual leave is computed then dropped from gross but the committed ledger carries no annual hours (the fault is dormant this month)'
        : `annual leave pay omitted from gross: Σ hours × salary ÷ ${denominator.toString()}`,
  }
}

/* ───────────────────────────────────────────────────────────────── row 6 · Phosphate */

/**
 * Row 6 — Phosphate: the leave denominator. The file fixes `÷240` for both sick and
 * annual (`BE/240×salary`, `BG/240×salary`); the system prices a leave hour on the
 * pay model's basic denominator — `8 × salary ÷ (nominal × calendar_days)` for a
 * monthly contract (÷248 on the 31-day July) and `salary ÷ المطلوب` for a shifts
 * contract (the pattern's required hours: A 168, B 204, …).
 *
 * `amount = Σ (system − file)` over every row carrying leave hours, each figure
 * derived from the fixture's `BE`/`BG` hours and `BF`/`BH` file pay.
 */
export function deriveRow6Phosphate(unit: CorpusUnit): DerivedRow {
  const template = unit.profile.templates.leave_policy?.parameters as Record<string, unknown> | undefined
  const fileDenominator = decimal(String(template?.denominator ?? '240'), '240')
  const required = requiredHoursByPattern(unit)
  const days = calendarDays(unit.profile.period)
  const per_row: DerivedPerRow[] = []
  let amount = new Dec(0)
  let hours = new Dec(0)

  for (const employee of unit.inputs.employees) {
    const personKey = employee.person_key
    const salary = decimal(employee.pay_rate)
    const denominator =
      employee.attendance_type === 'شهري'
        ? new Dec(days * HOURS_PER_DAY)
        : required[employee.pattern_code ?? ''] ?? new Dec(0)
    if (denominator.isZero()) continue
    // PD-427: row 6 measures BF (sick pay) and BH (annual pay) per person — a per-column
    // figure, never the two types' sum. The file's BE/BG are the hours (the request's input),
    // BF/BH the pay it produced.
    for (const type of [
      { hoursCol: 'BE', payCol: 'BF' },
      { hoursCol: 'BG', payCol: 'BH' },
    ] as const) {
      const leaveHours = cell(unit, personKey, type.hoursCol) ?? new Dec(0)
      if (leaveHours.isZero()) continue
      const file = cell(unit, personKey, type.payCol) ?? new Dec(0)
      const system = salary.mul(leaveHours).div(denominator)
      const delta = system.sub(file)
      amount = amount.add(delta)
      hours = hours.add(leaveHours)
      per_row.push({ person_key: personKey, column: type.payCol, figure: unitMoney(delta) })
    }
  }

  return {
    row: 6,
    hours: unitMoney(hours),
    amount: unitMoney(amount),
    per_row,
    note: `leave denominator: file ÷${fileDenominator.toString()} vs system ÷(basic) — monthly ÷${days * HOURS_PER_DAY}, shifts ÷المطلوب`,
  }
}

/* ─────────────────────────────────────────────────────────────────── row 7 · Shutdown */

/**
 * Row 7 — the 456 shutdown workers with no social security at all. Coverage per
 * §2.9 across the free-date cycle's two calendar-month halves (`cycle.halves`):
 * a person-month is covered when its distinct attended days reach the statutory
 * threshold (16), so the count is of covered PERSON-MONTHS, not people.
 *
 * No figure was ever computed for this row (spec §6.4: bucket (c) until the owner
 * confirms). The amount prices the covered month on the person's own flat-cycle
 * wage (`Σ hours × personal_daily_rate ÷ 12`) at the statutory 7.5 %, the pot
 * standing in for the missing `ss_registered_wage` (PD-395: enrolled at the pay
 * rate). Reported, never asserted green.
 */
export function deriveRow7Coverage(unit: CorpusUnit): DerivedRow {
  const cycle = unit.inputs.cycle as
    | { halves?: Array<{ from: string; to: string; year_month: string }>; participants?: Array<Record<string, unknown>> }
    | null
    | undefined
  if (!cycle?.halves || !cycle.participants) {
    return { row: 7, amount: null, per_row: [], note: 'no shutdown cycle in this fixture' }
  }
  const byKey = new Map(unit.inputs.employees.map((employee) => [employee.person_key, employee]))
  const per_row: DerivedPerRow[] = []
  let count = 0
  let amount = new Dec(0)

  for (const participant of cycle.participants) {
    const personKey = String(participant.person_key)
    const employee = byKey.get(personKey)
    if (!employee) continue
    const rate = decimal(
      (participant.personal_daily_rate as string | undefined) ?? employee.pay_rate,
    )
    for (const half of cycle.halves) {
      let distinctDays = 0
      let wage = new Dec(0)
      for (const [dayText, seconds] of Object.entries(employee.hours_by_day)) {
        const iso = `${half.year_month}-${String(Number(dayText)).padStart(2, '0')}`
        if (iso < half.from || iso > half.to) continue
        distinctDays += 1
        wage = wage.add(new Dec(seconds).div(3600).mul(rate).div(12))
      }
      if (distinctDays < 16) continue
      count += 1
      const share = wage.mul(SS_EMPLOYEE_RATE)
      amount = amount.add(share)
      per_row.push({ person_key: `${personKey}@${half.year_month}`, figure: unitMoney(share) })
    }
  }

  return {
    row: 7,
    amount: unitMoney(amount),
    per_row,
    note: `${count} covered person-months (distinct days ≥ 16 in one calendar month across the cycle's ${cycle.halves.length} halves); pot = the month's flat-cycle wage, × ${SS_EMPLOYEE_RATE} — reported, awaiting owner confirmation (bucket (c) until then)`,
  }
}

/* ──────────────────────────────────── row 10 · the ÷248 premium denominator */

/**
 * Row 10 — BR-3's premium denominator wherever a شفتات file prices premiums off `÷248`
 * (`AW/AX/AY = hours × salary ÷ 248 × multiplier`). INV-16 forbids the observed inversion
 * (a premium hour cheaper than a basic hour), so the system prices them off the basic
 * denominator — the pattern's المطلوب (GAS1 156, GAS2 144; Phosphate A1 168 … B 204).
 *
 * PD-429: one row, every ÷248 shifts unit (`units[]`), not GAS alone. PD-427: the figure is
 * per person PER COLUMN — `file premium JOD × (248 ÷ المطلوب − 1)` for each of `AW`/`AX`/`AY`
 * (the file's multipliers are carried, never invented), never the three cells' sum. Only
 * shifts rows are measured.
 */
export function deriveRow10PremiumDenominator(unit: CorpusUnit): DerivedRow {
  const required = requiredHoursByPattern(unit)
  const per_row: DerivedPerRow[] = []
  let amount = new Dec(0)

  for (const employee of unit.inputs.employees) {
    if (employee.attendance_type !== 'شفتات') continue
    const personKey = employee.person_key
    const match = required[employee.pattern_code ?? '']
    if (match === undefined || match.isZero()) continue
    for (const column of ['AW', 'AX', 'AY']) {
      const value = cell(unit, personKey, column)
      if (value === null || value.isZero()) continue
      const delta = value.mul(new Dec(248).div(match).sub(1))
      amount = amount.add(delta)
      per_row.push({ person_key: personKey, column, figure: unitMoney(delta) })
    }
  }

  return {
    row: 10,
    amount: unitMoney(amount),
    per_row,
    note: 'premium denominator: file ÷248 vs system ÷المطلوب, per shifts person per column (AW/AX/AY); INV-16 forbids the observed inversion, so every shifts premium cell differs by design',
  }
}

/* ──────────────────────────────────────────────── row 11 · Tadamon advances */

/**
 * Row 11 — Tadamon's formula-amount advances. A workbook advance whose July amount is a
 * FORMULA is not an input (PD-402; spec §6.3 rule 1): the extractor drops it and omits
 * `amount`, so the harness seeds none and the system's `advance_repayment` is 0 while the
 * file's BL/BM cells carry the workbook's figure. The cells below are the expected
 * deltas, bucketed (b) against this row.
 */
export function formulaAdvanceCells(unit: CorpusUnit): Set<string> {
  const cells = new Set<string>()
  // The column(s) that carry the advance repayment in THIS unit's workbook — `BL`/`BM`
  // at tadamon, `BK` at phosphate (its `BL`/`BM` are empty). Read from `column_map`, so
  // the rule is the unit's own layout rather than a hard-coded pair.
  const advanceColumns = Object.entries(unit.profile.column_map)
    .filter(([, mapped]) => mapped === 'advance_repayment')
    .map(([code]) => code)
  if (advanceColumns.length === 0) return cells
  for (const advance of (unit.inputs.advances ?? []) as Array<Record<string, unknown>>) {
    const amount = advance['amount']
    // An extractor that tags the row (`amount_formula`) is authoritative; an untagged
    // row falls back to "no amount means a dropped formula" (the earlier tadamon shape).
    const formula =
      typeof advance['amount_formula'] === 'boolean'
        ? advance['amount_formula'] === true
        : amount === undefined || amount === null || amount === ''
    if (!formula) continue
    const personKey = String(advance['person_key'] ?? '')
    if (personKey === '') continue
    for (const column of advanceColumns) cells.add(`${personKey}:${column}`)
  }
  return cells
}

/**
 * PD-427: a row-11 cell's expected delta is the file's own figure, `system 0 − file`
 * (the formula advance was never seeded, PD-402) — per cell, never a per-person sum.
 */
export function formulaAdvanceFigure(unit: CorpusUnit, personKey: string, column: string): string | null {
  if (!formulaAdvanceCells(unit).has(`${personKey}:${column}`)) return null
  const file = cell(unit, personKey, column)
  if (file === null) return null
  return unitMoney(file.neg())
}

/** Row 11 as a `DerivedRow` (the report / derived-delta surface). */
export function deriveRow11TadamonAdvances(unit: CorpusUnit): DerivedRow {
  const per_row: DerivedPerRow[] = [...formulaAdvanceCells(unit)].map((key) => {
    const split = key.lastIndexOf(':')
    const person_key = key.slice(0, split)
    const column = key.slice(split + 1)
    return { person_key, column, figure: formulaAdvanceFigure(unit, person_key, column) ?? '0' }
  })
  return {
    row: 11,
    amount: null,
    per_row,
    note: `advance amount is a formula in the source — spec §6.3 rule 1; ${per_row.length} cells bucket (b) at 0 − file`,
  }
}

/* ──────────────────────────────── row 3 · the manual SS list (PD-414 ruling 3) */

/**
 * PD-414 ruling 3 — the units whose workbook settled social security OFF-SHEET: the
 * file's net carries NO `ss_employee` line (its manual list of pots is a standing input,
 * not a deduction), while the engine posts the statutory `pot × employee_rate` as a line.
 * The rule-3 derivation reads the fixture's `ss_pots` and returns each person's share;
 * the harness SYNTHESISES the missing `ss_employee` row (expected file `0`, system the
 * engine's own line) so the totals it moves (`net_payable`) bucket (b) by PD-408 rule 1,
 * not (d). Row 3 of `expected-deltas.json` is the same computation for cementra-main.
 */
export const MANUAL_SS_LIST_UNITS: ReadonlySet<string> = new Set([
  '05/cementra-other',
  '07/cementra',
])

export function deriveRow3ManualSs(unit: CorpusUnit): DerivedRow {
  const per_row: DerivedPerRow[] = []
  let amount = new Dec(0)
  for (const pot of (unit.inputs.ss_pots ?? []) as Array<Record<string, unknown>>) {
    const personKey = String(pot['person_key'] ?? '')
    if (personKey === '') continue
    if (pot['enrolled'] === false) continue
    const rate = decimal(String(pot['employee_rate'] ?? '0.0750'), '0.0750')
    const share = decimal(String(pot['pot'] ?? '0')).mul(rate)
    amount = amount.add(share)
    per_row.push({ person_key: personKey, column: 'BK', figure: unitMoney(share) })
  }
  const offSheet = MANUAL_SS_LIST_UNITS.has(unit.ref)
  return {
    row: 3,
    amount: unitMoney(amount),
    per_row,
    note: offSheet
      ? `SS on a manual list: file net carries NO ss_employee; engine deducts pot × employee_rate (${per_row.length} ss_pots persons, Σ ${unitMoney(amount)})`
      : `SS per person: pot × employee_rate on ss_employee (${per_row.length} ss_pots persons, Σ ${unitMoney(amount)})`,
  }
}

/* ─────────────────────────────────────────── row 4 · GAS's wrongful SS */

/**
 * Row 4 (PD-427) — GAS's two ss_employee rows the file left blank while the run deducts:
 * the per-person figure is the same pot × employee_rate the engine posts (`2 × 21.75` /
 * `300 × 7.5 %`), read from the fixture's `ss_pots`. `advance_repayment` deltas on this row
 * are the `+200` vouchered deduction; where the fixture cannot name the person the figure is
 * absent and the difference is (d).
 */
export function deriveRow4Gas(unit: CorpusUnit): DerivedRow {
  return { ...deriveRow3ManualSs(unit), row: 4, note: 'GAS wrongful SS: pot × employee_rate per person' }
}

const FIGURE_INDEX_CACHE = new WeakMap<CorpusUnit, Map<string, string>>()

/**
 * PD-427: the `(row, person_key, column)` → figure index the harness verifies a difference
 * against, built from every per-row derivation once per unit. A person-wide entry (`column`
 * absent) is keyed with an empty column and used as the fallback for any column.
 */
export function derivedFigures(unit: CorpusUnit): Map<string, string> {
  const cached = FIGURE_INDEX_CACHE.get(unit)
  if (cached) return cached
  const index = new Map<string, string>()
  const rows: DerivedRow[] = [
    deriveRow1Jpmc(unit),
    deriveRow2Golden(unit),
    deriveRow3ManualSs(unit),
    deriveRow4Gas(unit),
    deriveRow5Tadamon(unit),
    deriveRow6Phosphate(unit),
    deriveRow10PremiumDenominator(unit),
    deriveRow11TadamonAdvances(unit),
  ]
  for (const row of rows) {
    for (const entry of row.per_row) {
      index.set(`${row.row}|${entry.person_key}|${entry.column ?? ''}`, entry.figure)
    }
  }
  FIGURE_INDEX_CACHE.set(unit, index)
  return index
}
