import {
  Dec,
  type DecimalValue,
  type ReconciliationClassifyResponse,
  type ReconciliationFindingRow,
  type ReconciliationStatement,
  type ReconciliationStatementRow,
} from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import { readPaidSecondsByPerson } from '../../payroll/index.js'
import { createRateResolver } from '../pricing.factories.js'
import type { RateResolution, ReconciliationClassifier } from '../index.js'

type Dec = DecimalValue

type SubjectRow = {
  legal_entity_id: string
  person_ref: string
  person_id: string
  employment_contract_id: string | null
  department_id: string | null
  billing_title_id: string | null
  grade_id: string | null
}

// K3 stores amounts to cents while its department rates are recovered as amount ÷ AG.
// Half a cent is therefore the largest amount difference needed to recognise AR = (AG + AH) × rate.
const STATEMENT_CENT_TOLERANCE = new Dec('0.005')

// K1's two-decimal component amounts can move AL ÷ AG by a few ten-thousandths from the
// price-list value. This is deliberately wider than the K3 within-department spread, but
// still leaves K1's known 2.469 row outside the sale-rate match.
const STATEMENT_RATE_TOLERANCE = new Dec('0.001')

// K2's legacy scale is salary ÷ 248. The three-decimal rates in that fixture can move the
// implied salary by at most 0.124 when multiplied by 248, so this tolerance is the exact
// three-decimal rounding envelope rather than a client-specific rate guess.
const PAYROLL_SCALE_DIVISOR = new Dec('248')
const PAYROLL_SCALE_SALARY_TOLERANCE = new Dec('0.124')
const SECONDS_PER_HOUR = new Dec('3600')
const SALE_HOUR_CLASSES = ['regular', 'overtime'] as const
type SaleHourClass = (typeof SALE_HOUR_CLASSES)[number]

type SaleRates = Record<SaleHourClass, Dec | null>

type StatementAnalysis = {
  row: ReconciliationStatementRow
  regular_rate: Dec | null
  overtime_rate: Dec | null
}

function resolvedRate(rate: RateResolution): rate is Extract<RateResolution, { unit_rate: string }> {
  return 'unit_rate' in rate
}

function dec(value: string | null): Dec | null {
  return value === null ? null : new Dec(value)
}

function componentRate(amount: string | null, hours: string | null): Dec | null {
  if (amount === null || hours === null) return null
  const decimalHours = new Dec(hours)
  if (decimalHours.isZero()) return null
  return new Dec(amount).div(decimalHours)
}

function regularRateOf(row: ReconciliationStatementRow): Dec | null {
  return (
    componentRate(row.regular_amount, row.regular_hours) ??
    dec(row.regular_rate) ??
    dec(row.rate)
  )
}

function overtimeRateOf(row: ReconciliationStatementRow): Dec | null {
  return componentRate(row.overtime_amount, row.overtime_hours) ?? dec(row.overtime_rate)
}

function billedHoursOf(row: ReconciliationStatementRow): Dec {
  // K1's five golden gaps are the statement's billed AG value, not the widened
  // wire total. Fixture row 15 proves the distinction: AG15 = 249.83 while
  // AH15 = 9.625, and `statementOf` constructs `hours` as AG + AH. Compare
  // that billed AG (`regular_hours`) with payroll's total worked seconds.
  return new Dec(row.regular_hours ?? row.hours)
}

function wireDecimal(value: Dec): string {
  // A finding rate is a displayed quotient/evidence, not a money amount.
  // R-6 truncation applies only billing amounts; the reconciliation spec pins
  // HALF_UP at four decimal places for this evidence value.
  const rendered = value.toDecimalPlaces(4, Dec.ROUND_HALF_UP).toString()
  const [integer, fraction = ''] = rendered.split('.')
  return `${integer}.${fraction.padEnd(4, '0')}`
}

function wireHours(value: Dec | string): string {
  return typeof value === 'string' ? value : value.toString()
}

function rateMatches(left: Dec, right: Dec): boolean {
  return left.minus(right).abs().lte(STATEMENT_RATE_TOLERANCE)
}

function amountMatches(left: Dec, right: Dec): boolean {
  return left.minus(right).abs().lte(STATEMENT_CENT_TOLERANCE)
}

function componentsMatchTotal(row: ReconciliationStatementRow): boolean {
  if (row.regular_amount === null || row.overtime_amount === null) return true
  return amountMatches(
    new Dec(row.regular_amount).add(row.overtime_amount),
    new Dec(row.amount),
  )
}

function isOvertimeDoubleCounted(analysis: StatementAnalysis): boolean {
  const { row, regular_rate: regularRate } = analysis
  if (
    regularRate === null ||
    row.regular_hours === null ||
    row.overtime_hours === null ||
    row.regular_amount === null ||
    row.overtime_amount === null
  ) {
    return false
  }

  const expected = new Dec(row.regular_hours).add(row.overtime_hours).mul(regularRate)
  return amountMatches(expected, new Dec(row.amount))
}

function departmentSnapshotSignal(analyses: readonly StatementAnalysis[]): boolean {
  const byDepartment = new Map<string, Dec[]>()
  for (const analysis of analyses) {
    const department = analysis.row.department
    if (department === null || analysis.regular_rate === null) continue
    const rates = byDepartment.get(department) ?? []
    rates.push(analysis.regular_rate)
    byDepartment.set(department, rates)
  }

  const flatGroups: Dec[][] = []
  let departmentRows = 0
  for (const rates of byDepartment.values()) {
    departmentRows += rates.length
    if (rates.length < 2) continue
    let minimum = rates[0]!
    let maximum = rates[0]!
    for (const rate of rates.slice(1)) {
      if (rate.lt(minimum)) minimum = rate
      if (rate.gt(maximum)) maximum = rate
    }
    if (maximum.minus(minimum).lte(STATEMENT_RATE_TOLERANCE)) flatGroups.push(rates)
  }

  const flatRows = flatGroups.reduce((total, group) => total + group.length, 0)
  return (
    flatGroups.length >= 1 &&
    departmentRows > 0 &&
    flatRows * 2 >= departmentRows &&
    analyses.some(isOvertimeDoubleCounted)
  )
}

function impliedPayrollScale(rate: Dec): Dec | null {
  const displayedRate = rate.toDecimalPlaces(3, Dec.ROUND_HALF_UP)
  const impliedSalary = displayedRate.mul(PAYROLL_SCALE_DIVISOR)
  const nearestSalary = impliedSalary.toDecimalPlaces(0, Dec.ROUND_HALF_UP)
  return impliedSalary.minus(nearestSalary).abs().lte(PAYROLL_SCALE_SALARY_TOLERANCE)
    ? nearestSalary
    : null
}

function payrollScaleSignal(analyses: readonly StatementAnalysis[]): boolean {
  const scaleSalaries: Dec[] = []
  let rateRows = 0
  let matchedRows = 0

  for (const analysis of analyses) {
    const rate = analysis.regular_rate
    if (rate === null) continue
    rateRows += 1
    const salary = impliedPayrollScale(rate)
    if (salary === null) continue
    matchedRows += 1
    if (!scaleSalaries.some((candidate) => candidate.eq(salary))) scaleSalaries.push(salary)
  }

  // A single rounded salary ratio also appears in ordinary rate sheets. The K2 signal is
  // the family of at least three distinct salary ÷ 248 ratios over most regular rows.
  return scaleSalaries.length >= 3 && rateRows > 0 && matchedRows * 2 >= rateRows
}

async function loadSubjects(statement: ReconciliationStatement): Promise<Map<string, SubjectRow>> {
  const result = new Map<string, SubjectRow>()
  if (statement.site_id === undefined || statement.rows.every((row) => row.person_ref === null)) {
    return result
  }

  const refs = statement.rows.flatMap((row) => (row.person_ref === null ? [] : [row.person_ref]))
  const values: unknown[] = [refs, `${statement.period}-01`, statement.site_id]
  const contractJoin =
    statement.commercial_contract_id === undefined
      ? ''
      : `JOIN commercial_contract cc
           ON cc.id = $4
          AND cc.legal_entity_id = s.legal_entity_id
          AND cc.client_id = s.client_id
          AND cc.valid_from < ($2::date + INTERVAL '1 month')
          AND (cc.valid_to IS NULL OR $2::date < cc.valid_to)`
  if (statement.commercial_contract_id !== undefined) values.push(statement.commercial_contract_id)

  const { rows } = await appPool().query<SubjectRow>(
    `SELECT s.legal_entity_id,
            p.master_job_number AS person_ref,
            p.id AS person_id,
            ec.id AS employment_contract_id,
            ec.department_id,
            ec.billing_title_id,
            ec.grade_id
       FROM site s
       ${contractJoin}
       JOIN person p
         ON p.legal_entity_id = s.legal_entity_id
        AND p.master_job_number = ANY($1::text[])
       LEFT JOIN LATERAL (
         SELECT ec.id, ec.department_id, ec.billing_title_id, ec.grade_id
           FROM employment_contract ec
          WHERE ec.legal_entity_id = s.legal_entity_id
            AND ec.person_id = p.id
            AND ec.site_id = s.id
            AND ec.effective_from < ($2::date + INTERVAL '1 month')
            AND (ec.effective_to IS NULL OR $2::date < ec.effective_to)
          ORDER BY ec.effective_from DESC, ec.id
          LIMIT 1
       ) ec ON TRUE
      WHERE s.id = $3`,
    values,
  )
  for (const row of rows) result.set(row.person_ref, row)
  return result
}

async function loadPaidHours(
  statement: ReconciliationStatement,
  legalEntityId: string | undefined,
): Promise<Map<string, Dec>> {
  if (statement.site_id === undefined || legalEntityId === undefined) return new Map()

  const refs = statement.rows.flatMap((row) => (row.person_ref === null ? [] : [row.person_ref]))
  const paidSeconds = await readPaidSecondsByPerson({
    legalEntityId,
    siteId: statement.site_id,
    personRefs: refs,
    period: statement.period,
  })
  return new Map(
    [...paidSeconds.entries()].map(([personRef, seconds]) => [
      personRef,
      seconds.div(SECONDS_PER_HOUR),
    ]),
  )
}

async function loadSaleRates(
  statement: ReconciliationStatement,
  subjects: ReadonlyMap<string, SubjectRow>,
): Promise<Map<string, SaleRates>> {
  const result = new Map<string, SaleRates>()
  if (statement.commercial_contract_id === undefined) return result

  const resolver = createRateResolver()
  for (const subject of subjects.values()) {
    if (subject.employment_contract_id === null || subject.billing_title_id === null) continue

    // Statement rows have no work date. Resolve on the period's first day so the
    // dated T05 lookup is deterministic; a mid-month list version change cannot
    // be selected per row, so later-version rows may surface as rate findings
    // rather than being silently blended into one month-level verdict.
    const rates: SaleRates = { regular: null, overtime: null }
    for (const hourClass of SALE_HOUR_CLASSES) {
      const resolution = await resolver.resolve({
        commercialContractId: statement.commercial_contract_id,
        priceListId: null,
        departmentId: subject.department_id,
        personId: subject.person_id,
        billingTitleId: subject.billing_title_id,
        gradeId: subject.grade_id,
        hourClass,
        // Sale rates are per hour (PD-673 R13 / §12.4): a monthly cell is not an hourly
        // rate, and the corrections path must price a correction the same way the original
        // line was priced or the delta is computed against two different units.
        uom: 'hour',
        workDate: `${statement.period}-01`,
      })
      if (resolvedRate(resolution)) rates[hourClass] = new Dec(resolution.unit_rate)
    }
    result.set(subject.person_ref, rates)
  }
  return result
}

function analysisOf(rows: readonly ReconciliationStatementRow[]): StatementAnalysis[] {
  return rows.map((row) => ({
    row,
    regular_rate: regularRateOf(row),
    overtime_rate: overtimeRateOf(row),
  }))
}

function finding(
  index: number,
  row: ReconciliationStatementRow,
  kind: ReconciliationFindingRow['finding'],
  billedHours: Dec | string | null,
  paidHours: Dec | null,
  rate: Dec | null,
  detail: string,
): ReconciliationFindingRow {
  return {
    row_index: index + 1,
    row_ref: row.row_ref,
    finding: kind,
    billed_hours: billedHours === null ? null : wireHours(billedHours),
    paid_hours: paidHours === null ? null : wireHours(paidHours),
    rate: rate === null ? null : wireDecimal(rate),
    detail,
  }
}

export function createReconciliationClassifierImpl(): ReconciliationClassifier {
  return {
    async classify(statement): Promise<ReconciliationClassifyResponse> {
      const analyses = analysisOf(statement.rows)
      const subjects = await loadSubjects(statement)
      const legalEntityId = [...subjects.values()][0]?.legal_entity_id
      const paidHours = await loadPaidHours(statement, legalEntityId)
      const saleRates = await loadSaleRates(statement, subjects)

      let saleEligible = 0
      let saleMatches = 0
      let noDeductions = true
      for (const analysis of analyses) {
        if (!componentsMatchTotal(analysis.row)) noDeductions = false
        if (analysis.row.person_ref === null) continue
        const rates = saleRates.get(analysis.row.person_ref)
        if (rates === undefined || analysis.regular_rate === null || rates.regular === null) continue
        saleEligible += 1
        if (rateMatches(analysis.regular_rate, rates.regular)) saleMatches += 1
      }

      const saleRateSignal =
        noDeductions && saleEligible >= 2 && saleMatches * 4 >= saleEligible * 3
      const departmentSignal = departmentSnapshotSignal(analyses)
      const payrollSignal = payrollScaleSignal(analyses)
      const verdict = saleRateSignal
        ? 'sale_rate_statement'
        : departmentSignal
          ? 'department_rate_snapshot'
          : payrollSignal
            ? 'payroll_rate_recalc'
            : 'unknown'

      const findings: ReconciliationFindingRow[] = []
      for (const [index, analysis] of analyses.entries()) {
        const { row } = analysis
        const billedHours = billedHoursOf(row)
        const billedHoursText = row.regular_hours ?? row.hours
        const personRef = row.person_ref
        const subject = personRef === null ? undefined : subjects.get(personRef)
        const paid = personRef === null ? undefined : paidHours.get(personRef)

        if (paid !== undefined && !paid.eq(billedHours)) {
          findings.push(
            finding(
              index,
              row,
              'billed_vs_paid_hours',
              billedHoursText,
              paid,
              null,
              'statement billed hours differ from the payroll payslip quantity for this period',
            ),
          )
        }

        if (
          statement.site_id !== undefined &&
          personRef !== null &&
          (subject === undefined || subject.employment_contract_id === null)
        ) {
          findings.push(
            finding(
              index,
              row,
              'billed_without_contract',
              billedHoursText,
              null,
              null,
              `statement person reference ${personRef} has no employment contract in force for this site and period`,
            ),
          )
        }

        if (verdict === 'sale_rate_statement' && personRef !== null) {
          const rates = saleRates.get(personRef)
          const overtimeRate = analysis.overtime_rate
          if (rates !== undefined && overtimeRate !== null) {
            // A flat price list can resolve no overtime item. In that case its
            // regular item is the one sale rate the statement can be checked
            // against; the regular component itself is never this finding.
            const saleRate = rates.overtime ?? rates.regular
            const saleClass = rates.overtime === null ? 'regular' : 'overtime'
            if (saleRate !== null && !rateMatches(overtimeRate, saleRate)) {
              findings.push(
                finding(
                  index,
                  row,
                  'worker_rate_in_billing',
                  billedHoursText,
                  paid ?? null,
                  overtimeRate,
                  `overtime amount ÷ overtime hours does not match the ${saleClass} sale rate resolved for the worker`,
                ),
              )
            }
          }
        }

        if (verdict === 'department_rate_snapshot' && isOvertimeDoubleCounted(analysis)) {
          findings.push(
            finding(
              index,
              row,
              'ot_double_counted',
              billedHoursText,
              paid ?? null,
              null,
              'the statement total prices regular and overtime hours together while the overtime component adds them again',
            ),
          )
        }
      }

      return { verdict, findings, row_count: statement.rows.length }
    },
  }
}
