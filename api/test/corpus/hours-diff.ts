import { Dec } from '@tajwal/contracts'
import type { PayrollMonthFixture } from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'
import type { CorpusUnit, DiffResult } from './harness.js'

/**
 * `api/test/corpus/hours-diff.ts` — the diff for the two July units that carry NO
 * MONEY: `07/amco-housekeeping` (an hours-only sheet) and `07/transaction-fingerprint`
 * (a punch-presence classification). Spec §6.4's cell-by-cell diff is over
 * `payslip_line` amounts for the ten money units; for these two the expected side is
 * the phase-4 classification's own per-day seconds, and there is no payslip to read
 * (`column_map` maps every column to `{line_type: null}`).
 *
 *   · `diffHours`          — AMCO: per person, `REG` ↔ Σ `basic_seconds`,
 *                            `OT` ↔ Σ `overtime_seconds`,
 *                            `OTH` ↔ Σ (`rest_day_seconds + holiday_seconds`)
 *                            (a worked Friday lives in the rest bucket; a marked PH in
 *                            the holiday bucket), each converted to hours with `Dec`.
 *   · `diffClassification` — transaction-fingerprint: day `Dnn` is present (`1`) when
 *                            the phase-4 classification wrote a row for that person-day
 *                            (the machine punch rule: «any check-in that day»).
 *
 * Both return the harness's `DiffResult` shape so `bucketCounts`/`reportUnit` read them
 * unchanged. A difference is bucket (a)/(c) when the profile already declared it and
 * (d) otherwise — the same rule `bucketFor` applies, minus the money rows these units
 * do not have. Everything here is read-only; the engine is T05/T13's.
 */

type Months = Record<string, PayrollMonthFixture>

function difference(
  unit: CorpusUnit,
  personKey: string,
  columnCode: string,
  lineType: string,
  file: string,
  system: string,
  measure: 'money' | 'hours' = 'money',
): DiffResult['differences'][number] | null {
  const delta = new Dec(system).sub(new Dec(file))
  const threshold = Dec.max('1', new Dec(system).abs(), new Dec(file).abs()).mul('1e-9')
  if (delta.abs().lte(threshold)) return null
  const declared = unit.profile.accepted_differences.some(
    (entry) =>
      entry !== null &&
      typeof entry === 'object' &&
      (entry as Record<string, unknown>).person_key === personKey &&
      (entry as Record<string, unknown>).column === columnCode,
  )
  return {
    person_key: personKey,
    column_code: columnCode,
    line_type: lineType,
    measure,
    file,
    system,
    delta: delta.toString(),
    bucket: declared ? 'c' : 'd',
  }
}

/** The three AMCO hour classes and the `day_classification` columns each sums. */
const AMCO_CLASSES: Array<{ column: string; lineType: string; seconds: string[] }> = [
  { column: 'REG', lineType: 'hours:basic', seconds: ['basic_seconds'] },
  { column: 'OT', lineType: 'hours:overtime', seconds: ['overtime_seconds'] },
  { column: 'OTH', lineType: 'hours:rest_or_holiday', seconds: ['rest_day_seconds', 'holiday_seconds'] },
]

/**
 * AMCO's hours diff: sum the phase-4 classification's per-day seconds by class and
 * compare to the sheet's `REG`/`OT`/`OTH` hours. The person must have a seeded month
 * (contract); a person with none is reported rather than skipped.
 */
export async function diffHours(unit: CorpusUnit, months: Months): Promise<DiffResult> {
  const differences: DiffResult['differences'] = []
  for (const employee of unit.inputs.employees) {
    const month = months[employee.person_key]
    if (!month) {
      for (const klass of AMCO_CLASSES) {
        const file = unit.expected.cells[`${employee.person_key}:${klass.column}`]
        if (file === undefined) continue
        differences.push({
          person_key: employee.person_key,
          column_code: klass.column,
          line_type: klass.lineType,
          measure: 'hours',
          file,
          system: '0',
          delta: new Dec('0').sub(new Dec(file)).toString(),
          bucket: 'd',
        })
      }
      continue
    }
    const { rows } = await ownerPool().query<Record<string, string | null>>(
      `SELECT ${AMCO_CLASSES.flatMap((klass) => klass.seconds)
        .map((seconds) => `COALESCE(SUM(${seconds}), 0)::text AS ${seconds}`)
        .join(', ')}
         FROM day_classification WHERE person_id = $1`,
      [month.person.id],
    )
    const row = rows[0] ?? {}
    for (const klass of AMCO_CLASSES) {
      const file = unit.expected.cells[`${employee.person_key}:${klass.column}`]
      if (file === undefined) continue
      let seconds = new Dec(0)
      for (const column of klass.seconds) seconds = seconds.add(new Dec(row[column] ?? '0'))
      const diff = difference(
        unit,
        employee.person_key,
        klass.column,
        klass.lineType,
        file,
        seconds.div(3600).toString(),
        'hours',
      )
      if (diff) differences.push(diff)
    }
  }
  return { unit: unit.ref, run_id: `hours-${unit.ref.replaceAll('/', '-')}`, differences }
}

/**
 * transaction-fingerprint's classification diff: `Dnn` is `1` when a
 * `day_classification` row exists for that person-day, mirroring the machine rule
 * «any check-in that day», and `0` otherwise.
 */
export async function diffClassification(unit: CorpusUnit, months: Months): Promise<DiffResult> {
  const differences: DiffResult['differences'] = []
  const period = unit.profile.period
  for (const [key, file] of Object.entries(unit.expected.cells)) {
    const split = key.lastIndexOf(':')
    const personKey = key.slice(0, split)
    const column = key.slice(split + 1)
    const day = Number(column.replace(/^D/, ''))
    if (!Number.isInteger(day)) continue
    const month = months[personKey]
    const iso = `${period}-${String(day).padStart(2, '0')}`
    let system = '0'
    if (month) {
      const { rows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM day_classification
          WHERE person_id = $1 AND entry_date = $2::date`,
        [month.person.id, iso],
      )
      system = rows[0]?.n === '0' ? '0' : '1'
    }
    const diff = difference(unit, personKey, column, 'classification:presence', file, system)
    if (diff) differences.push(diff)
  }
  return { unit: unit.ref, run_id: `classification-${unit.ref.replaceAll('/', '-')}`, differences }
}
