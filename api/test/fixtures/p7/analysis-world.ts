import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Dec } from '@tajwal/contracts'
import type {
  ReconciliationStatement,
  ReconciliationStatementRow,
} from '@tajwal/contracts'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  type LookupsFixture,
  type OrgFixture,
} from '../p1/index.js'
import { seedDayClassificationRows } from './engine-world.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../p5/index.js'
import { seedAttendanceMonthFixture, seedAttendanceRecordFixture } from '../p3/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { ownerPool } from '../../setup.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { completeDepartmentDaysFixture } from '../approval/complete-sheets.js'

/**
 * `analysis-world.ts` — the shared world builder for the T04 analysis/infrastructure lane
 * (`P7-T04γ`): the reconciliation cases K1–K3, the special-period/roster/coverage and
 * profitability gates, and the `profitability.perf.ts` generator.
 *
 * CONVENTIONS §5 / ORCHESTRATION §2.5 A — a fixture creates the SUBJECT, never the OUTCOME.
 * Everything here seeds subjects: clients, contracts, price lists, persons, payslips. The
 * outcome (a billing line, a snapshot, a classifier verdict) is produced by the seam each
 * spec calls, and that call is the one thing that is red today.
 *
 * INV-5 — no JS number arithmetic on money or hours. Every derived rate goes through `Dec`
 * and every amount is a decimal STRING. Durations are integer SECONDS.
 */

const DIR = fileURLToPath(new URL('.', import.meta.url))

/**
 * `seedK1StatementRecords` seeds a month of records so the reconciliation statement has days to
 * reconcile against, then rewrites each day to the statement's own hours — the segment included,
 * because R3 makes `device_seconds` the Σ of the effective segments and a record that claims
 * hours its evidence does not contain is the defect this branch is here to remove. The seed
 * length is therefore only ever a placeholder: it exists so `seedAttendanceMonthFixture` has a
 * non-zero length to write, and it is overwritten in the same transaction.
 */
const STATEMENT_PLACEHOLDER_SECONDS = 8 * 60 * 60

/** Read one committed fixture under `api/test/fixtures/p7/`. */
export function readP7Fixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${DIR}${name}`, 'utf8')) as T
}

/* ─────────────────────────────────────────────────────── the statement shape */

/** One worker row of an external parallel statement, as the sheets carry it. */
export type StatementWorker = {
  row: number
  name: string
  ref: string
  /** AG «مجموع الساعات». */
  basicHours: string
  /** AL «الراتب الاساسي» (K1/K2) or «الاستحقاق» — the basic money column. */
  basicAmount: string
  /** AH «الاضافي» — the overtime hours, when the sheet carries any. */
  otHours: string | null
  /** AM «بدل اضافي» — the overtime money, when the sheet carries any. */
  otAmount: string | null
  /** AR «مجموع المستحق» — the sheet's own total, the double-count witness. */
  totalAmount: string
  /** AJ «القسم» — the department name, when the sheet carries one. */
  department: string | null
}

type RawCell = { raw?: string; cached?: string }
type RawRow = { row: number; cells: Record<string, RawCell> }

function cell(row: RawRow, col: string): string | null {
  const raw = row.cells[col]?.raw ?? row.cells[col]?.cached
  return raw === undefined || raw === '' ? null : raw
}

/** A `=SUM(...)` cell carries its computed value in `cached`; prefer it. */
function numericCell(row: RawRow, col: string): string | null {
  const entry = row.cells[col]
  if (!entry) return null
  if (entry.cached !== undefined && entry.cached !== '') return entry.cached
  const raw = entry.raw
  if (raw === undefined || raw === '' || raw.startsWith('=')) return null
  return raw
}

function toWorker(row: RawRow, over: Partial<StatementWorker> = {}): StatementWorker {
  const name = cell(row, 'A') ?? ''
  const ref = cell(row, 'BE') ?? ''
  return {
    row: row.row,
    name,
    ref,
    basicHours: numericCell(row, 'AG') ?? '0',
    basicAmount: numericCell(row, 'AL') ?? '0',
    otHours: numericCell(row, 'AH'),
    otAmount: numericCell(row, 'AM'),
    totalAmount: numericCell(row, 'AR') ?? numericCell(row, 'AZ') ?? '0',
    department: cell(row, 'AJ'),
    ...over,
  }
}

/**
 * The Maint / GAS / JPMC sheet rows, read from the committed fixtures. K1–K3's input is the
 * statement; the worker rows are the SUBJECT of the classifier (the outcome is its verdict).
 */
export function maintWorkers(): StatementWorker[] {
  const fixture = readP7Fixture<{ rows: RawRow[] }>('maint-2026-05-sheet1.json')
  return fixture.rows.map((row) => toWorker(row))
}

export function gasCementraWorkers(): StatementWorker[] {
  const fixture = readP7Fixture<{
    sections: Record<string, { rows: RawRow[] }>
  }>('gas-cementra-2026-05-sheet1.json')
  return [...(fixture.sections.gas?.rows ?? []), ...(fixture.sections.cementra?.rows ?? [])].map((row) =>
    toWorker(row),
  )
}

export function jpmcWorkers(): StatementWorker[] {
  const fixture = readP7Fixture<{
    sections: Record<string, { rows: RawRow[] }>
  }>('jpmc-2026-07-sheet1.json')
  return (fixture.sections.sheet1?.rows ?? []).map((row) => toWorker(row))
}

/** The paid hours the Maint corpus says the system paid, by reference (Σ seconds ÷ 3600). */
export function maintPaidHours(): Map<string, string> {
  const corpus = readP7Fixture<{
    employees: Array<{ person_ref: number | string; hours_by_day: Record<string, number> }>
  }>('../../corpus/units/05-maint/inputs.json')
  const paid = new Map<string, string>()
  for (const employee of corpus.employees) {
    const seconds = Object.values(employee.hours_by_day ?? {}).reduce((sum, value) => sum + value, 0)
    paid.set(String(employee.person_ref), new Dec(seconds).div(3600).toString())
  }
  return paid
}

/**
 * Build the classifier's statement from the sheet rows (spec §2.13; the widened
 * `reconciliationStatementRowSchema`). ONE sheet row → ONE statement row, with the components
 * the statement's own columns carry:
 *
 *   · `row_ref`  — the sheet's row number (`AG`-cell row, e.g. `AG15` → `15`).
 *   · `person_ref` — `BE` «الرقم المرجعي»; NULL when the sheet has none (K2's six rows).
 *   · `name` — `A` «الاسم»; `department` — `AJ` «القسم».
 *   · `regular_hours` — `AG` «مجموع الساعات»; `overtime_hours` — `AH` «الاضافي»;
 *     `hours` — their sum (`AG + AH`), the row's total hours.
 *   · `regular_amount` — `AL` «الراتب الاساسي»; `overtime_amount` — `AM` «بدل اضافي».
 *   · `amount` — `AR` «مجموع المستحق» (the sheet's own total, K3's double-count witness).
 *   · `regular_rate` = AL ÷ AG, `overtime_rate` = AM ÷ AH, `rate` — NULL for a two-component
 *     row (the classifier reads the component rates); the quotient is full precision (INV-5).
 *
 * The family differences the sheets carry:
 *   · K1 Maint — a flat per-worker rate; AH/AM are populated only on the three OT rows.
 *   · K2 GAS/Cementra — `AG` «مجموع الساعات» is the divisor column and `AL ÷ AG` is the ÷248
 *     scale; AH/AM are the OT components.
 *   · K3 JPMC — `AG` and `AH` are PASTED constants and AR = (AG + AH) × department rate, so the
 *     components are exactly what `ot_double_counted` reads.
 *
 * No JS number arithmetic on money or hours: every quotient goes through `Dec` and every
 * amount is a decimal STRING.
 */
export function statementOf(
  workers: readonly StatementWorker[],
  options: { siteId?: string; period: string; sourceLabel: string; commercialContractId?: string },
): ReconciliationStatement {
  const rows: ReconciliationStatementRow[] = workers.map((worker) => {
    const otHours = worker.otHours !== null && new Dec(worker.otHours).gt(0) ? worker.otHours : null
    const otAmount =
      worker.otAmount !== null && new Dec(worker.otAmount).gt(0) ? worker.otAmount : null
    const totalHours = new Dec(worker.basicHours).add(otHours ?? '0').toString()
    return {
      row_ref: String(worker.row),
      person_ref: worker.ref === '' ? null : worker.ref,
      name: worker.name === '' ? null : worker.name,
      department: worker.department,
      regular_hours: worker.basicHours,
      overtime_hours: otHours,
      hours: totalHours,
      regular_rate: new Dec(worker.basicAmount).div(worker.basicHours).toString(),
      overtime_rate:
        otHours !== null && otAmount !== null ? new Dec(otAmount).div(otHours).toString() : null,
      rate: null,
      regular_amount: worker.basicAmount,
      overtime_amount: otAmount,
      amount: worker.totalAmount,
    }
  })
  return {
    source_label: options.sourceLabel,
    ...(options.siteId === undefined ? {} : { site_id: options.siteId }),
    ...(options.commercialContractId === undefined
      ? {}
      : { commercial_contract_id: options.commercialContractId }),
    period: options.period,
    rows,
  }
}

/* ────────────────────────────────────────────────────────────── the world */

export type AnalysisWorker = {
  ref: string
  nameAr: string
  /** The system's paid seconds for the period (the payroll input the classifier reads). */
  paidSeconds: number
  /** Which grade's price-list cell prices this worker (K1: helper vs technician). */
  gradeIndex?: 0 | 1 | 2
}

export type AnalysisWorld = {
  org: OrgFixture
  lookups: LookupsFixture
  priceListId: string
  payrollRunId: string
  accountingPeriodId: string
  /** ref → the person and contract seeded for it. */
  byRef: Map<string, { personId: string; contractId: string }>
  /** The persons seeded WITHOUT a contract (K1's «billed without contract»). */
  uncontracted: Map<string, string>
  /** contractId → the price-list grade this worker's contract carries. */
  gradeByRef: Map<string, { gradeIndex: 0 | 1 | 2; gradeId: string }>
}

export type SeedAnalysisWorldOptions = {
  /** Disambiguates the org and the fixture ids (A4's second client, …). */
  n?: number
  clientCode: string
  period: string
  /** The price-list cells to write: one `regular` item per rate at the given grade. */
  rates: ReadonlyArray<{ gradeIndex: 0 | 1 | 2; rate: string }>
  workers: readonly AnalysisWorker[]
  uncontracted?: ReadonlyArray<{ ref: string; nameAr: string }>
}

/**
 * The subject world for the analysis lane: the phase-5 rule layer, one org with its price
 * list, a payroll run, and one person + contract + payslip per worker. The payslip carries
 * the worker's paid seconds as a `regular` line — the payroll the classifier compares the
 * statement against.
 */
export async function seedAnalysisWorld(
  options: SeedAnalysisWorldOptions,
): Promise<AnalysisWorld> {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture({ n: options.n, clientCode: options.clientCode })
  const lookups = await seedLookupsFixture({
    commercialContractId: org.commercialContractId,
    // A draft list never prices (the wave-1 ruling on «in force»): the priced world's list is active.
    priceListStatus: 'active',
  })

  // The A-4 matrix cells the statement's rates must match (K1's 2.50 helper / 3.125 technician,
  // K3's department rates). `price_list_item_live` keys on (list, title, grade, hour_class), so
  // a distinct grade is a distinct cell.
  for (const { gradeIndex, rate } of options.rates) {
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, $4, 'regular', $5::numeric, 'hour')
       ON CONFLICT (id) DO UPDATE SET unit_rate = EXCLUDED.unit_rate`,
      [
        `PLIT-${options.clientCode}-${gradeIndex}`,
        lookups.priceListId,
        lookups.billingTitleId,
        lookups.gradeIds[gradeIndex],
        rate,
      ],
    )
  }

  const accountingPeriodId = (
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: options.period,
    })
  ).id
  const payrollRunId = (
    await seedPayrollRunFixture({ accountingPeriodId, versionKind: 'payment' })
  ).id

  const byRef = new Map<string, { personId: string; contractId: string }>()
  const uncontracted = new Map<string, string>()
  const gradeByRef = new Map<string, { gradeIndex: 0 | 1 | 2; gradeId: string }>()

  for (const [index, worker] of options.workers.entries()) {
    const n = index + 1
    const person = await seedPersonFixture({ n, masterJobNumber: worker.ref, nameAr: worker.nameAr })
    const gradeIndex = worker.gradeIndex ?? 0
    const contract = await seedContractFixture({
      n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[gradeIndex],
      billingTitleId: lookups.billingTitleId,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      isPrimary: true,
    })
    await seedPayslipFixture({
      payrollRunId,
      personId: person.id,
      contractId: contract.id,
      periodRef: options.period,
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      isPrimary: true,
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: worker.paidSeconds,
          exactAmount: '0.0000',
        },
      ],
    })
    byRef.set(worker.ref, { personId: person.id, contractId: contract.id })
    gradeByRef.set(worker.ref, { gradeIndex, gradeId: lookups.gradeIds[gradeIndex] })
  }

  for (const [index, person] of (options.uncontracted ?? []).entries()) {
    const seeded = await seedPersonFixture({
      n: options.workers.length + index + 1,
      masterJobNumber: person.ref,
      nameAr: person.nameAr,
    })
    uncontracted.set(person.ref, seeded.id)
  }

  return {
    org,
    lookups,
    priceListId: lookups.priceListId,
    payrollRunId,
    accountingPeriodId,
    byRef,
    uncontracted,
    gradeByRef,
  }
}

/**
 * A `department.price_list_override_id` (phase 1, precedence step 3, K3): a price list on the
 * department whose cells outrank the contract's. Returns the price-list id.
 */
export async function seedDepartmentOverride(options: {
  org: OrgFixture
  departmentId: string
  code: string
  billingTitleId: string
  gradeId: string
  hourClasses: ReadonlyArray<{ hourClass: string; rate: string }>
}): Promise<string> {
  const priceListId = `DPL-${options.code}`
  // Preserve the former code-group lineage for this fixture while keeping it test-local.
  const seriesId = `SERIES-${options.code}`
  await ownerPool().query(
    `INSERT INTO price_list
       (id, series_id, legal_entity_id, commercial_contract_id, valid_from, status, created_by)
     VALUES ($1, $2, default_legal_entity_id(), $3, '2026-01-01'::date, 'active', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [priceListId, seriesId, options.org.commercialContractId],
  )
  for (const [index, item] of options.hourClasses.entries()) {
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour')
       ON CONFLICT (id) DO UPDATE SET unit_rate = EXCLUDED.unit_rate`,
      [
        `${priceListId}-${index}`,
        priceListId,
        options.billingTitleId,
        options.gradeId,
        item.hourClass,
        item.rate,
      ],
    )
  }
  await ownerPool().query('UPDATE department SET price_list_override_id = $2 WHERE id = $1', [
    options.departmentId,
    priceListId,
  ])
  return priceListId
}

/* ─────────────────────────────────────────── the read context */

/**
 * A `ScopeContext` for the profitability/coverage READ seams (a read takes `ScopeContext`,
 * a write takes `WriteContext` — `money/billing/index.ts`'s own note). Fully permitted on the
 * default legal entity, the p5 read specs' idiom.
 */
export async function readerContext(asOf: string): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: 'p7-t04-reader',
      realm: 'staff',
      roles: ['commercial_owner'],
      permissions: ['billing.profitability.read', 'billing.coverage.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

/* ─────────────────────────────────────────── the K1 schema clause's subject */

export type AttendanceSubject = {
  attendanceRecordId: string
  billingClassificationId: string
}

let SUBJECT_SEQ = 0

/**
 * An `attendance_record` (payable 0 — no roster needed) plus the `billing_classification`
 * row a `billing_line` of `source_kind = 'attendance'` requires (0703's
 * `billing_line_subject_by_kind`). The K1 schema clause inserts a line against this with
 * `employment_contract_id = NULL` and expects the CHECK to refuse it.
 */
export async function seedAttendanceSubject(options: {
  employmentContractId: string
  personId: string
  departmentId: string
  entryDate: string
  period: string
}): Promise<AttendanceSubject> {
  const record = await seedAttendanceRecordFixture({
    employmentContractId: options.employmentContractId,
    departmentId: options.departmentId,
    entryDate: options.entryDate,
    payableSeconds: 0,
  })
  SUBJECT_SEQ += 1
  const classificationId = `K1-BCLS-${SUBJECT_SEQ}`
  await ownerPool().query(
    `INSERT INTO billing_classification
       (id, attendance_record_id, employment_contract_id, person_id, entry_date, source_code,
        actual_seconds, regular_seconds)
     VALUES ($1, $2, $3, $4, $5::date, 'roster_comparison', 28800, 28800)`,
    [classificationId, record.id, options.employmentContractId, options.personId, options.entryDate],
  )
  return { attendanceRecordId: record.id, billingClassificationId: classificationId }
}

/** Insert one `billing_line` with the given columns (K1's schema clause's subject). */
export async function insertBillingLine(
  values: Record<string, unknown>,
): Promise<void> {
  const columns = Object.keys(values)
  const params = columns.map((_, index) => `$${index + 1}`)
  await ownerPool().query(
    `INSERT INTO billing_line (${columns.map((column) => `"${column}"`).join(', ')})
     VALUES (${params.join(', ')})`,
    columns.map((column) => values[column]),
  )
}

/* ─────────────────────────────────────────── K1's billing-run pricing half */

/**
 * One attendance record per worker-day of the period, payable, so the billing run has
 * records to price. This is the SUBJECT of the run (spec §2.1: `status = approved`), never
 * its outcome — the run itself writes `billing_line`.
 *
 * A check is made: each contract must have at least one record in the period, or
 * `seedAttendanceMonthFixture` throws by name rather than yielding a silent zero.
 */
export async function seedRunRecords(options: {
  contractIds: readonly string[]
  period: string
  secondsPerDay: number
  days: readonly number[]
}): Promise<number> {
  const { recordCount } = await seedAttendanceMonthFixture({
    contractIds: options.contractIds,
    period: options.period,
    secondsPerDay: options.secondsPerDay,
    days: options.days,
    payable: true,
  })
  const { rows: people } = await ownerPool().query<{ person_id: string }>(
    `SELECT DISTINCT person_id
       FROM employment_contract
      WHERE id = ANY($1::text[])`,
    [options.contractIds],
  )
  for (const person of people.toSorted((left, right) => left.person_id.localeCompare(right.person_id))) {
    await createClassificationRunner().run(
      { scope: 'person', ref: person.person_id, period: options.period },
      { actorId: 'p7-t09-fixture', actorRole: 'system', realm: 'staff', requestId: 'p7-t09-fixture' },
    )
  }
  // Billing subjects are approved by the workflow engine after classifications settle.
  const { rows: departments } = await ownerPool().query<{ department_id: string }>(
    `SELECT DISTINCT department_id FROM employment_contract WHERE id = ANY($1::text[])`,
    [options.contractIds],
  )
  for (const { department_id } of departments) {
    await completeDepartmentDaysFixture({ departmentId: department_id, yearMonth: options.period })
  }
  return recordCount
}

/**
 * K1's pricing subject: the statement's AG regular hours are persisted in phase 4's
 * `day_classification`, spread across May's 31 approved records. This deliberately seeds
 * the phase-4 output with the statement's AG seconds (as `engine-world.seedDayClassificationRows`
 * does), never a billing line; T09 must write the billing classification and price the subject.
 * PD-452 leaves billing eligible only at `approved`.
 */
export async function seedK1StatementRecords(options: {
  world: AnalysisWorld
  statement: ReconciliationStatement
  period: string
}): Promise<void> {
  const contractIds = [...options.world.byRef.values()].map((entry) => entry.contractId)
  const days = await periodDays(options.period)
  // The analysis world is also used by classifier-only cases and leaves this optional phase-1
  // relation empty. The billing scope needs the same commercial work package as the world.
  await ownerPool().query(
    `UPDATE employment_contract
        SET work_package_id = $2
      WHERE id = ANY($1::text[])`,
    [contractIds, options.world.org.workPackageId],
  )
  await seedAttendanceMonthFixture({
    contractIds,
    period: options.period,
    // PD-673 R1: a record with `secondsPerDay: 0` is a row with no segment behind it, which
    // `attendance_record_has_effective_segment` refuses at COMMIT since the cut-over. The ROWS
    // are the point of this helper — the statement's days have to exist to be reconciled — so
    // they are seeded with a real segment and the per-day length is corrected to the statement's
    // own hours in the transaction below, which also rewrites the segment. A placeholder length
    // here is not left in the data: R3 says `device_seconds` IS the Σ of the effective segments,
    // and the UPDATE keeps those two the same number.
    secondsPerDay: STATEMENT_PLACEHOLDER_SECONDS,
    days,
    payable: true,
  })
  const statementByRef = new Map(
    options.statement.rows
      .filter((row) => row.person_ref !== null && options.world.byRef.has(row.person_ref))
      .map((row) => [row.person_ref!, row]),
  )
  const { rows: records } = await ownerPool().query<{
    id: string
    employment_contract_id: string
    person_id: string
    entry_date: string
    person_ref: string
  }>(
    `SELECT ar.id, ar.employment_contract_id, ar.person_id, ar.entry_date::text AS entry_date,
            p.master_job_number AS person_ref
       FROM attendance_record ar
       JOIN person p ON p.id = ar.person_id
      WHERE ar.employment_contract_id = ANY($1::text[])
        AND ar.entry_date >= $2::date
        AND ar.entry_date < ($2::date + INTERVAL '1 month')
      ORDER BY ar.employment_contract_id, ar.entry_date`,
    [contractIds, `${options.period}-01`],
  )

  const recordsByContract = new Map<string, typeof records>()
  for (const record of records) {
    const bucket = recordsByContract.get(record.employment_contract_id) ?? []
    bucket.push(record)
    recordsByContract.set(record.employment_contract_id, bucket)
  }
  const payableRows: Array<{ id: string; entry_date: string; payable_seconds: number }> = []
  for (const [ref, worker] of options.world.byRef) {
    const statementRow = statementByRef.get(ref)
    if (!statementRow) throw new Error(`seedK1StatementRecords: no statement row for ${ref}`)
    const workerRecords = recordsByContract.get(worker.contractId) ?? []
    if (workerRecords.length !== days.length) {
      throw new Error(
        `seedK1StatementRecords: ${ref} has ${workerRecords.length} records, expected ${days.length}`,
      )
    }
    const regularHours = statementRow.regular_hours
    if (regularHours === null) throw new Error(`seedK1StatementRecords: no AG hours for ${ref}`)
    const totalSeconds = BigInt(new Dec(regularHours).mul(3600).toFixed(0))
    const perDay = totalSeconds / BigInt(days.length)
    const remainder = totalSeconds % BigInt(days.length)
    for (const [index, record] of workerRecords.entries()) {
      payableRows.push({
        id: record.id,
        entry_date: record.entry_date,
        payable_seconds: Number(perDay + (BigInt(index) < remainder ? 1n : 0n)),
      })
    }
  }

  // The payable-layer setting is the same guard used by phase 3's fixture. Approval is
  // completed through the workflow after all fingerprinted attendance content is final.
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query(
      `UPDATE attendance_record ar
          SET payable_seconds = input.payable_seconds,
              device_seconds = input.payable_seconds
         FROM jsonb_to_recordset($1::jsonb) AS input(id text, payable_seconds int)
        WHERE ar.id = input.id
          AND ar.employment_contract_id = ANY($2::text[])`,
      [JSON.stringify(payableRows), contractIds],
    )
    // R3: the SEGMENT carries the device evidence, so it has to be the statement's per-day hours
    // too — a record whose `device_seconds` is the statement's figure while its only segment is
    // the placeholder length would be a record that lies about what happened. One segment per
    // day, anchored at MIDNIGHT, so a day of statement hours cannot run into the next day's: R7
    // draws the exclusion over the clock, and midnight leaves the whole day free, where an 08:00
    // anchor would already collide at 16 h. (A day cannot carry more than 24 h — R1, and
    // `packages/contracts`' own 0–86400 ceiling on a day — so midnight is always enough room.)
    await client.query(
      // The record set is built in a subquery because the UPDATE's target alias is not visible
      // inside its own FROM clause — a JOIN ON that mentions `pp` is a parse error, not a
      // correlation. The set carries `(contract, entry_date)` out of `attendance_record` so the
      // outer WHERE can match the pair to its own day.
      `UPDATE punch_pair pp
          SET in_at = s.entry_date::date + TIME '00:00',
              out_at = s.entry_date::date + TIME '00:00' + make_interval(secs => s.payable_seconds),
              duration_seconds = s.payable_seconds
         FROM (
           SELECT input.entry_date AS entry_date,
                  input.payable_seconds AS payable_seconds,
                  ar.employment_contract_id AS contract_id,
                  ar.entry_date AS record_date
             FROM jsonb_to_recordset($1::jsonb)
                      AS input(id text, entry_date text, payable_seconds int)
             JOIN attendance_record ar ON ar.id = input.id
         ) s
        WHERE pp.employment_contract_id = s.contract_id
          AND pp.entry_date = s.record_date
          AND pp.superseded_by_pair_id IS NULL
          AND pp.held_by_item_id IS NULL`,
      [JSON.stringify(payableRows)],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  const { rows: ruleRows } = await ownerPool().query<{ id: string; version: number }>(
    `SELECT rs.id, rs.version
       FROM rule_set rs
       JOIN rule r ON r.rule_set_id = rs.id
      WHERE rs.kind = 'system'
        AND rs.status = 'active'
        AND r.kind = 'classification_source'
        AND rs.effective_from <= $1::date
        AND (rs.effective_to IS NULL OR $1::date < rs.effective_to)
      ORDER BY rs.version DESC, rs.id DESC
      LIMIT 1`,
    [`${options.period}-01`],
  )
  const ruleSet = ruleRows[0]
  if (!ruleSet) throw new Error('seedK1StatementRecords: no active classification rule set')
  const dayRows = records.flatMap((record) => {
    const statementRow = statementByRef.get(record.person_ref)
    if (!statementRow?.regular_hours) return []
    const workerRecords = recordsByContract.get(record.employment_contract_id) ?? []
    const totalSeconds = BigInt(new Dec(statementRow.regular_hours).mul(3600).toFixed(0))
    const perDay = totalSeconds / BigInt(days.length)
    const remainder = totalSeconds % BigInt(days.length)
    const index = workerRecords.findIndex((candidate) => candidate.id === record.id)
    const basicSeconds = Number(perDay + (BigInt(index) < remainder ? 1n : 0n))
    return [{
      id: `K1-DC-${record.id}`,
      attendanceRecordId: record.id,
      employmentContractId: record.employment_contract_id,
      personId: record.person_id,
      entryDate: record.entry_date,
      rosterSeconds: basicSeconds,
      rosterDayKind: 'work' as const,
      basicSeconds,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison' as const,
      ruleSetId: ruleSet.id,
      ruleSetVersion: ruleSet.version,
    }]
  })
  await seedDayClassificationRows(dayRows)
  const { rows: departments } = await ownerPool().query<{ department_id: string }>(
    'SELECT DISTINCT department_id FROM employment_contract WHERE id = ANY($1::text[])',
    [contractIds],
  )
  for (const { department_id } of departments) {
    await completeDepartmentDaysFixture({ departmentId: department_id, yearMonth: options.period })
  }
}

/** The period's approved attendance records must exist before `BillingRunService.start`. */
export async function periodDays(period: string): Promise<number[]> {
  const [year, month] = period.split('-').map(Number)
  const days = new Date(Date.UTC(year!, month!, 0)).getUTCDate()
  return Array.from({ length: days }, (_, index) => index + 1)
}

/**
 * Read the system's own billing from `billing_line` for one contract and period, keyed by
 * the person's `master_job_number` (the statement's reference). The reported amount is the
 * sum of stored `amount`, the billed figure. R-6 intentionally truncates each billing line
 * at four decimals, so this read compares the statement with the amount the invoice would
 * actually take rather than the hidden exact product.
 *
 * The line is the run's OUTCOME; this reads it, it never writes one.
 */
export async function readSystemLineAmounts(options: {
  commercialContractId: string
  period: string
}): Promise<
  Map<
    string,
    { quantitySeconds: number; amount: string; byClass: Record<string, { quantitySeconds: number; amount: string }> }
  >
> {
  const { rows } = await ownerPool().query<{
    ref: string
    hour_class: string
    quantity_seconds: number
    amount: string | null
  }>(
    `SELECT p.master_job_number AS ref, l.hour_class, l.quantity_seconds, l.amount::text AS amount
       FROM billing_line l
       JOIN person p ON p.id = l.person_id
      WHERE l.commercial_contract_id = $1
        AND l.period_of_work = $2
        AND l.source_kind = 'attendance'
        AND l.status <> 'void'`,
    [options.commercialContractId, options.period],
  )
  const byRef = new Map<
    string,
    { quantitySeconds: number; amount: string; byClass: Record<string, { quantitySeconds: number; amount: string }> }
  >()
  for (const row of rows) {
    if (row.amount === null) {
      throw new Error(
        `readSystemLineAmounts: unpriced ${row.ref}/${row.hour_class} ` +
          `(${row.quantity_seconds} seconds) appeared in the K1 billing subject`,
      )
    }
    const entry =
      byRef.get(row.ref) ??
      { quantitySeconds: 0, amount: '0', byClass: {} as Record<string, { quantitySeconds: number; amount: string }> }
    entry.quantitySeconds += row.quantity_seconds
    entry.amount = new Dec(entry.amount).add(row.amount).toString()
    const classCell =
      entry.byClass[row.hour_class] ?? { quantitySeconds: 0, amount: '0' }
    classCell.quantitySeconds += row.quantity_seconds
    classCell.amount = new Dec(classCell.amount).add(row.amount).toString()
    entry.byClass[row.hour_class] = classCell
    byRef.set(row.ref, entry)
  }
  return byRef
}
