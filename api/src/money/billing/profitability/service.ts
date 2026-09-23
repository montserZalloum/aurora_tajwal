import {
  Dec,
  DOMAIN_ERROR_CODES,
  DomainError,
  type DecimalValue,
  coverageCommitmentSnapshotRowSchema,
  profitabilitySnapshotRowSchema,
  type CoverageCommitmentSnapshotRow,
  type CoverageReadQuery,
  type CoverageReadResponse,
  type CostBasis,
  type ProfitabilityComputeRequest,
  type ProfitabilityComputeResponse,
  type ProfitabilityDecompositionRow,
  type ProfitabilityReadQuery,
  type ProfitabilityReadResponse,
  type ProfitabilityScopeKind,
  type ProfitabilitySnapshotRow,
  type ResolutionTraceStep,
} from '@tajwal/contracts'
import { NotFoundException } from '@nestjs/common'
import type pg from 'pg'
import { ulid } from 'ulid'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { createTraceStore } from '../../../kernel/rules/index.js'
import {
  readProfitabilityPayrollCosts,
  readProfitabilityPayrollRates,
  type ProfitabilityPayrollRate,
} from '../../payroll/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, onCommit, type Tx } from '../../../platform/db/tx.js'
import { publishEvent } from '../../../platform/sse.js'
import { rosterDays, type RosterDay } from '../../../operations/rostering/index.js'
import { createRateResolver } from '../pricing.factories.js'
import { costAmount, lineAmount, ratioPct } from '../amounts.js'
import { billingFaceSplit } from '../classification/billing-face.js'
import type { BillingFaceSplitDay } from '../classification/billing-face.js'

type BillingWriteContext = WriteContext & { legalEntityId?: string }
type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

type PeriodWindow = {
  from: string
  to: string
  months: string[]
}

type ScopeContract = {
  id: string
  person_id: string
  site_id: string
  department_id: string | null
  work_package_id: string | null
  commercial_contract_id: string
  billing_title_id: string
  grade_id: string | null
  pay_rate: string
  pay_rate_kind: 'monthly' | 'daily' | 'hourly'
  cost_basis: CostBasis
}

type Scope = {
  kind: ProfitabilityScopeKind
  ref: string
  legalEntityId: string
  contracts: ScopeContract[]
  contractIds: string[]
  commercialContractIds: string[]
  departmentIds: string[]
}

type AttendanceAnalysisRow = BillingFaceSplitDay & {
  attendance_record_id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  department_id: string | null
  commercial_contract_id: string
  billing_title_id: string
  grade_id: string | null
  billing_overtime_seconds: number | null
  billing_overtime_holiday_seconds: number | null
  billing_held_overtime_seconds: number | null
  billing_regular_seconds: number | null
  billing_actual_seconds: number | null
}

type RevenueResult = {
  amount: DecimalValue
  rowCount: number
  invoiceIds: string[]
  creditNoteIds: string[]
  corrections: DecimalValue
}

type CostResult = {
  amount: DecimalValue
  rowCount: number
  payrollRunIds: string[]
  overtimeByContract: Map<string, { unitRates: string[]; seconds: number }>
}

type NonLaborResult = {
  amount: DecimalValue
  rowCount: number
}

type UnbilledResult = {
  amount: DecimalValue
  rowCount: number
  traceDetails: readonly Record<string, unknown>[]
}

type CoverageComputation = {
  rows: CoverageCommitmentSnapshotRow[]
  gapValue: DecimalValue
  rowCount: number
  traceDetails: readonly Record<string, unknown>[]
}

type Component = {
  amount: DecimalValue
  rowCount: number
  traceId: string | null
  traceDetails: readonly Record<string, unknown>[]
}

type TraceRule = {
  id: string
  version: number
}

type CoverageDeclaration = {
  id: string
  department_id: string
  declared_headcount: number
  mapped_pattern_id: string | null
  mapped_seconds: number | null
}

type CoverageDepartment = {
  departmentId: string
  declarations: CoverageDeclaration[]
}

type CoverageDbRow = {
  id: string
  legal_entity_id: string
  commercial_contract_id: string
  department_id: string
  period: string
  declared_posts: number
  declared_seconds: number | null
  employed_heads: number
  employed_roster_seconds: number
  delivered_seconds: number
  ot_covered_seconds: number
  coverage_pct: string | null
  gap_seconds: number | null
  gap_value: string | null
  ot_cover_margin: string | null
  declaration_ids: string[]
  trace_id: string | null
  computed_at: Date | string
}

type ProfitabilityDbRow = {
  id: string
  legal_entity_id: string
  scope_kind: ProfitabilityScopeKind
  scope_ref: string
  period: string
  revenue: string
  labour_cost: string
  non_labour_cost: string
  special_month_gap: string
  roster_variance: string
  margin: string
  coverage_gap: string
  unbilled_cost: string
  corrections_applied: string
  cost_basis: CostBasis
  row_counts: Record<string, number>
  invoice_ids: string[]
  credit_note_ids: string[]
  payroll_run_ids: string[]
  computed_at: Date | string
  trace_id: string | null
  component_trace_ids: Record<string, string | null> | null
}

type ProfitabilityReadRow = ProfitabilitySnapshotRow & {
  componentTraceIds: Record<string, string | null>
}

type AttendanceDbRow = Omit<AttendanceAnalysisRow, 'actual_seconds' | 'roster_seconds'> & {
  actual_seconds: number
  roster_seconds: number | null
}

type DeclarativeDbRow = {
  id: string
  department_id: string
  declared_headcount: number
  mapped_pattern_id: string | null
  mapped_seconds: string | null
}

type RevenueDbRow = {
  period_of_work: string
  amount: string
  invoice_id: string | null
  credit_note_id: string | null
  source_kind: string | null
}

type NonLaborDbRow = {
  quantity: string
  cost_rate: string
}

type UnbilledLineDbRow = {
  id: string
  attendance_record_id: string
  employment_contract_id: string
  hour_class: 'regular' | 'overtime' | 'overtime_holiday'
  quantity_seconds: number
  cost_charged_to_department_id: string | null
}

type CoverageDeliveredRow = {
  attendance_record_id: string
  employment_contract_id: string
  person_id: string
  department_id: string
  entry_date: string
  actual_seconds: number
  overtime_seconds: number
  commercial_contract_id: string
  billing_title_id: string
  grade_id: string | null
}

type PayrollRateByContractClass = Map<string, ProfitabilityPayrollRate[]>

function queryable(tx?: Tx): Queryable {
  return tx ?? appPool()
}

function periodOf(value: string): string {
  return /^\d{4}-\d{2}$/.test(value) ? value : value.slice(0, 7)
}

function monthAfter(period: string): string {
  const [yearText, monthText] = period.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const date = new Date(Date.UTC(year, month, 1))
  return date.toISOString().slice(0, 7)
}

function lastDayOf(period: string): string {
  const [yearText, monthText] = period.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const date = new Date(Date.UTC(year, month, 0))
  return date.toISOString().slice(0, 10)
}

function periodWindow(fromValue: string, toValue: string): PeriodWindow {
  const from = periodOf(fromValue)
  const to = periodOf(toValue)
  if (from > to) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'بداية الفترة يجب ألا تتجاوز نهايتها',
      messageEn: 'profitability from must be before or equal to to',
      details: { from, to, bound: '[from, to)' },
    })
  }
  const months: string[] = []
  let cursor = from
  // The API range is half-open for distinct endpoints. Equal endpoints are the
  // useful single-month form used by the coverage/pay-not-billed contracts.
  while (cursor < to || (cursor === from && from === to)) {
    months.push(cursor)
    cursor = monthAfter(cursor)
  }
  if (months.length > 36) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'نافذة الربحية لا تتجاوز 36 شهراً',
      messageEn: 'profitability window cannot exceed 36 months',
      details: { from, to, months: months.length, maximum_months: 36 },
    })
  }
  return { from, to, months }
}

function isoInstant(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function scopeTable(kind: ProfitabilityScopeKind): { table: string; alias: string } {
  switch (kind) {
    case 'commercial_contract':
      return { table: 'commercial_contract', alias: 'cc' }
    case 'work_package':
      return { table: 'work_package', alias: 'wp' }
    case 'client':
      return { table: 'client', alias: 'c' }
    case 'site':
      return { table: 'site', alias: 's' }
    case 'department':
      return { table: 'department', alias: 'd' }
  }
}

async function entityIdFor(tx: Tx | undefined, ctx: BillingWriteContext): Promise<string> {
  const { rows } = await queryable(tx).query<{ legal_entity_id: string }>(
    'SELECT COALESCE($1::text, default_legal_entity_id()) AS legal_entity_id',
    [ctx.legalEntityId ?? null],
  )
  const entityId = rows[0]?.legal_entity_id
  if (!entityId) throw new Error('profitability could not resolve legal_entity_id')
  return entityId
}

async function assertScope(
  tx: Tx | undefined,
  kind: ProfitabilityScopeKind,
  ref: string,
  legalEntityId: string,
  ctx?: ScopeContext,
): Promise<void> {
  const { table, alias } = scopeTable(kind)
  const base = {
    text: `SELECT ${alias}.id FROM ${table} ${alias} WHERE ${alias}.id = $1`,
    values: [ref] as unknown[],
  }
  const query = ctx
    ? scoped(base, ctx, { legal_entity: `${alias}.legal_entity_id` })
    : {
        text: `${base.text} AND ${alias}.legal_entity_id = $2`,
        values: [ref, legalEntityId],
      }
  const { rows } = await queryable(tx).query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw new NotFoundException(`${kind} is not in the caller scope`)
}

async function loadScope(
  tx: Tx | undefined,
  kind: ProfitabilityScopeKind,
  ref: string,
  legalEntityId: string,
  from: string,
  to: string,
  ctx?: ScopeContext,
): Promise<Scope> {
  await assertScope(tx, kind, ref, legalEntityId, ctx)
  const scopeJoin = (() => {
    switch (kind) {
      case 'commercial_contract':
        return `LEFT JOIN work_package wp
                  ON wp.id = ec.work_package_id
                 AND wp.legal_entity_id = ec.legal_entity_id
                JOIN commercial_contract cc
                  ON cc.id = $2
                 AND cc.legal_entity_id = ec.legal_entity_id
                 AND (
                   cc.id = wp.commercial_contract_id
                   OR (
                     wp.id IS NULL
                     AND NOT EXISTS (
                       SELECT 1
                         FROM commercial_contract concurrent_cc
                        WHERE concurrent_cc.client_id = cc.client_id
                          AND concurrent_cc.legal_entity_id = cc.legal_entity_id
                          AND concurrent_cc.id <> cc.id
                          AND concurrent_cc.valid_from < $4::date
                          AND (concurrent_cc.valid_to IS NULL OR $3::date < concurrent_cc.valid_to)
                     )
                   )
                 )`
      case 'work_package':
        return `JOIN work_package wp
                  ON wp.id = $2
                 AND wp.legal_entity_id = ec.legal_entity_id
                 AND wp.id = ec.work_package_id
                JOIN commercial_contract cc
                  ON cc.id = wp.commercial_contract_id
                 AND cc.legal_entity_id = ec.legal_entity_id`
      default:
        return `LEFT JOIN work_package wp
                  ON wp.id = ec.work_package_id
                 AND wp.legal_entity_id = ec.legal_entity_id
                JOIN commercial_contract cc
                  ON cc.legal_entity_id = ec.legal_entity_id
                 AND (
                   cc.id = wp.commercial_contract_id
                   OR (
                     wp.id IS NULL
                     AND cc.client_id = s.client_id
                     AND NOT EXISTS (
                       SELECT 1
                         FROM commercial_contract concurrent_cc
                        WHERE concurrent_cc.client_id = cc.client_id
                          AND concurrent_cc.legal_entity_id = cc.legal_entity_id
                          AND concurrent_cc.id <> cc.id
                          AND concurrent_cc.valid_from < $4::date
                          AND (concurrent_cc.valid_to IS NULL OR $3::date < concurrent_cc.valid_to)
                     )
                   )
                 )`
    }
  })()
  const scopeWhere = (() => {
    switch (kind) {
      case 'client':
        return 'AND cc.client_id = $2'
      case 'site':
        return 'AND ec.site_id = $2'
      case 'department':
        return 'AND ec.department_id = $2'
      default:
        return ''
    }
  })()
  const { rows } = await queryable(tx).query<ScopeContract>(
    `SELECT
            ec.id, ec.person_id, ec.site_id, ec.department_id, ec.work_package_id,
            cc.id AS commercial_contract_id,
            COALESCE(ec.billing_title_id, ec.job_title_id) AS billing_title_id,
            ec.grade_id, ec.pay_rate::text AS pay_rate, ec.pay_rate_kind,
            cc.cost_basis
       FROM employment_contract ec
       JOIN site s
         ON s.id = ec.site_id
        AND s.legal_entity_id = ec.legal_entity_id
       ${scopeJoin}
      WHERE ec.legal_entity_id = $1
        ${scopeWhere}
        AND ec.effective_from < $4::date
        AND (ec.effective_to IS NULL OR $3::date < ec.effective_to)
        AND cc.valid_from < $4::date
        AND (cc.valid_to IS NULL OR $3::date < cc.valid_to)
      ORDER BY ec.id, cc.id`,
    [legalEntityId, ref, `${from}-01`, `${to}-01`],
  )
  const contracts = rows.map((row) => ({ ...row, cost_basis: row.cost_basis as CostBasis }))
  return {
    kind,
    ref,
    legalEntityId,
    contracts,
    contractIds: contracts.map((row) => row.id),
    commercialContractIds: unique(contracts.map((row) => row.commercial_contract_id)),
    departmentIds: unique(
      contracts.flatMap((row) => (row.department_id === null ? [] : [row.department_id])),
    ),
  }
}

function documentScopeCondition(
  alias: string,
  scope: Scope,
  placeholder = '$3',
): string {
  switch (scope.kind) {
    case 'commercial_contract':
      return `${alias}.commercial_contract_id = ${placeholder}`
    case 'work_package':
      return `${alias}.work_package_id = ${placeholder}`
    case 'client':
      return `${alias}.client_id = ${placeholder}`
    case 'site':
    case 'department':
      return `${alias}.commercial_contract_id = ANY(${placeholder}::text[])`
  }
}

function lineScopeCondition(alias: string, scope: Scope, placeholder = '$3'): string {
  switch (scope.kind) {
    case 'commercial_contract':
      return `${alias}.commercial_contract_id = ${placeholder}`
    case 'work_package':
      return `${alias}.work_package_id = ${placeholder}`
    default:
      return `${alias}.commercial_contract_id = ANY(${placeholder}::text[])`
  }
}

function scopeParameter(scope: Scope): string | string[] {
  return scope.kind === 'commercial_contract' || scope.kind === 'work_package'
    ? scope.ref
    : scope.commercialContractIds
}

async function activeTraceRule(tx: Tx, legalEntityId: string): Promise<TraceRule | null> {
  const { rows } = await tx.query<TraceRule>(
    `SELECT id, version
       FROM rule_set
      WHERE legal_entity_id = $1 AND status = 'active'
      ORDER BY version DESC, id DESC
      LIMIT 1`,
    [legalEntityId],
  )
  return rows[0] ?? null
}

async function recordTrace(
  tx: Tx,
  legalEntityId: string,
  rule: TraceRule | null,
  subject: Record<string, unknown>,
  producedValue: unknown,
  steps: readonly ResolutionTraceStep[],
): Promise<string | null> {
  if (rule === null) return null
  // The trace store uses the ambient transaction and mints the ULID/timestamp pair
  // together (P4-FIX-15). `legalEntityId` remains part of this helper's call shape so
  // every caller makes tenancy explicit; the kernel trace table carries rule ownership.
  void tx
  void legalEntityId
  return createTraceStore().record({
    subject,
    producedValue,
    steps: [...steps],
    ruleSetId: rule.id,
    ruleSetVersion: rule.version,
  })
}

async function readAttendanceRows(
  tx: Tx,
  scope: Scope,
  period: string,
): Promise<AttendanceAnalysisRow[]> {
  if (scope.contractIds.length === 0) return []
  const { rows } = await tx.query<AttendanceDbRow>(
    `SELECT ar.id AS attendance_record_id,
            ar.employment_contract_id, ar.person_id, ar.entry_date::text AS entry_date,
            COALESCE(ar.department_id, ec.department_id) AS department_id,
            COALESCE(ec.billing_title_id, ec.job_title_id) AS billing_title_id, ec.grade_id,
            dc.actual_seconds, dc.roster_seconds, dc.roster_day_kind,
            dc.holiday_seconds, dc.rest_day_seconds, dc.basic_seconds,
            dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds,
            dc.classification_source,
            bc.actual_seconds AS billing_actual_seconds,
            bc.regular_seconds AS billing_regular_seconds,
            bc.overtime_seconds AS billing_overtime_seconds,
            bc.overtime_holiday_seconds AS billing_overtime_holiday_seconds,
            bc.held_overtime_seconds AS billing_held_overtime_seconds
       FROM attendance_record ar
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id
        AND ec.legal_entity_id = ar.legal_entity_id
       JOIN day_classification dc
         ON dc.attendance_record_id = ar.id
        AND dc.legal_entity_id = ar.legal_entity_id
       LEFT JOIN billing_classification bc
         ON bc.attendance_record_id = ar.id
        AND bc.legal_entity_id = ar.legal_entity_id
        AND bc.superseded_at IS NULL
      WHERE ar.legal_entity_id = $1
        AND ar.employment_contract_id = ANY($2::text[])
        AND ar.entry_date >= $3::date
        AND ar.entry_date < $3::date + INTERVAL '1 month'
      ORDER BY ar.entry_date, ar.id`,
    [scope.legalEntityId, scope.contractIds, `${period}-01`],
  )
  const commercialByContract = new Map(
    scope.contracts.map((contract) => [contract.id, contract.commercial_contract_id]),
  )
  return rows.map((row) => ({
    ...row,
    commercial_contract_id: commercialByContract.get(row.employment_contract_id) ?? scope.ref,
    billing_title_id: row.billing_title_id,
  }))
}

async function readRosters(
  tx: Tx,
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<{ billing: Map<string, RosterDay> }> {
  if (contractIds.length === 0) return { billing: new Map() }
  const billingRows = await rosterDays(contractIds, from, to, 'billing', tx)
  const key = (row: RosterDay): string => `${row.employment_contract_id}:${row.date}`
  return {
    billing: new Map(billingRows.map((row) => [key(row), row])),
  }
}

type RateRequest = {
  commercialContractId: string
  departmentId: string | null
  personId: string
  billingTitleId: string
  gradeId: string | null
  workDate: string
  hourClass: 'regular' | 'overtime'
}

function rateKey(input: RateRequest): string {
  // The resolver's dated list lookup is the version boundary. Keep the person
  // out of the profitability cache key so a month's ordinary title/grade/class
  // cells are resolved once; the person remains an input to the resolver for its
  // precedence trace (R-29 performance rule).
  return [
    input.commercialContractId,
    input.departmentId ?? '',
    input.billingTitleId,
    input.gradeId ?? '',
    input.workDate,
    input.hourClass,
  ].join(':')
}

async function saleRateFor(
  resolver: ReturnType<typeof createRateResolver>,
  cache: Map<string, DecimalValue | null>,
  input: RateRequest,
): Promise<DecimalValue | null> {
  const key = rateKey(input)
  const cached = cache.get(key)
  if (cache.has(key)) return cached ?? null
  const resolution = await resolver.resolve({
    commercialContractId: input.commercialContractId,
    priceListId: null,
    departmentId: input.departmentId,
    personId: input.personId,
    billingTitleId: input.billingTitleId,
    gradeId: input.gradeId,
    hourClass: input.hourClass,
    workDate: input.workDate,
  })
  const rate = 'unit_rate' in resolution ? new Dec(resolution.unit_rate) : null
  cache.set(key, rate)
  return rate
}

async function readDeclarations(
  tx: Tx,
  scope: Scope,
  period: string,
): Promise<CoverageDeclaration[]> {
  if (scope.commercialContractIds.length === 0) return []
  const { rows } = await tx.query<DeclarativeDbRow>(
    `SELECT crd.id, crd.department_id, crd.declared_headcount,
            crd.mapped_pattern_id,
            CASE WHEN crd.mapped_pattern_id IS NULL THEN NULL
                 ELSE COALESCE(SUM(pd.seconds), 0)::text
            END AS mapped_seconds
       FROM client_roster_declaration crd
       LEFT JOIN pattern_day pd
         ON pd.roster_pattern_id = crd.mapped_pattern_id
        AND pd.date >= $3::date
        AND pd.date < $3::date + INTERVAL '1 month'
      WHERE crd.legal_entity_id = $1
        AND crd.commercial_contract_id = ANY($2::text[])
        AND crd.period = $4
      GROUP BY crd.id, crd.department_id, crd.declared_headcount, crd.mapped_pattern_id
      ORDER BY crd.department_id, crd.id`,
    [scope.legalEntityId, scope.commercialContractIds, `${period}-01`, period],
  )
  const allowedDepartments = new Set(scope.departmentIds)
  return rows
    .filter((row) => scope.kind !== 'department' || allowedDepartments.has(row.department_id))
    .map((row) => ({
      id: row.id,
      department_id: row.department_id,
      declared_headcount: Number(row.declared_headcount),
      mapped_pattern_id: row.mapped_pattern_id,
      mapped_seconds: row.mapped_seconds === null ? null : Number(row.mapped_seconds),
    }))
}

async function readCoverageDeliveredRows(
  tx: Tx,
  scope: Scope,
  period: string,
): Promise<CoverageDeliveredRow[]> {
  if (scope.commercialContractIds.length === 0) return []
  const condition = (() => {
    switch (scope.kind) {
      case 'commercial_contract':
        return `(wp.commercial_contract_id = $3 OR (
                  wp.id IS NULL
                  AND NOT EXISTS (
                    SELECT 1
                      FROM commercial_contract concurrent_cc
                     WHERE concurrent_cc.client_id = s.client_id
                       AND concurrent_cc.legal_entity_id = s.legal_entity_id
                       AND concurrent_cc.id <> $3
                       AND concurrent_cc.valid_from < $2::date + INTERVAL '1 month'
                       AND (concurrent_cc.valid_to IS NULL OR $2::date < concurrent_cc.valid_to)
                  )
                ))`
      case 'work_package':
        return 'wp.id = $3'
      case 'client':
        return 'wp.commercial_contract_id = ANY($3::text[])'
      case 'site':
        return `wp.commercial_contract_id = ANY($3::text[])
                AND COALESCE(ar.department_id, ec.department_id) IN (
                  SELECT d.id FROM department d
                   WHERE d.legal_entity_id = $1 AND d.site_id = $4
                )`
      case 'department':
        return `wp.commercial_contract_id = ANY($3::text[])
                AND COALESCE(ar.department_id, ec.department_id) = $4`
    }
  })()
  const coverageValues: unknown[] = [
    scope.legalEntityId,
    `${period}-01`,
    scopeParameter(scope),
  ]
  if (scope.kind === 'site' || scope.kind === 'department') coverageValues.push(scope.ref)
  const deliveredCommercialContract =
    scope.kind === 'commercial_contract'
      ? 'COALESCE(wp.commercial_contract_id, $3)'
      : 'wp.commercial_contract_id'
  const { rows } = await tx.query<CoverageDeliveredRow>(
    `SELECT bc.attendance_record_id,
            ar.employment_contract_id, ar.person_id,
            COALESCE(ar.department_id, ec.department_id) AS department_id,
            ar.entry_date::text AS entry_date,
            bc.actual_seconds, bc.overtime_seconds,
            ${deliveredCommercialContract} AS commercial_contract_id,
            COALESCE(ec.billing_title_id, ec.job_title_id) AS billing_title_id,
            ec.grade_id
       FROM billing_classification bc
       JOIN attendance_record ar
         ON ar.id = bc.attendance_record_id
        AND ar.legal_entity_id = bc.legal_entity_id
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id
        AND ec.legal_entity_id = ar.legal_entity_id
       JOIN site s
         ON s.id = ec.site_id
        AND s.legal_entity_id = ec.legal_entity_id
       LEFT JOIN work_package wp
         ON wp.id = ec.work_package_id
        AND wp.legal_entity_id = ec.legal_entity_id
      WHERE bc.legal_entity_id = $1
        AND bc.superseded_at IS NULL
        AND ar.entry_date >= $2::date
        AND ar.entry_date < $2::date + INTERVAL '1 month'
        AND COALESCE(ar.department_id, ec.department_id) IS NOT NULL
        AND ${condition}
      ORDER BY department_id, ar.entry_date, bc.attendance_record_id`,
    coverageValues,
  )
  return rows.map((row) => ({
    ...row,
    actual_seconds: Number(row.actual_seconds),
    overtime_seconds: Number(row.overtime_seconds),
  }))
}

function groupDeclarations(rows: readonly CoverageDeclaration[]): CoverageDepartment[] {
  const grouped = new Map<string, CoverageDeclaration[]>()
  for (const row of rows) {
    const list = grouped.get(row.department_id) ?? []
    list.push(row)
    grouped.set(row.department_id, list)
  }
  return [...grouped.entries()].map(([departmentId, declarations]) => ({
    departmentId,
    declarations,
  }))
}

function payrollCostBasis(
  contract: ScopeContract,
  row: { gross_cost: string; employer_ss_cost: string } | undefined,
): DecimalValue {
  if (row === undefined) return new Dec(0)
  const gross = new Dec(row.gross_cost)
  return contract.cost_basis === 'gross_plus_employer_ss'
    ? gross.add(row.employer_ss_cost)
    : gross
}

async function readRevenue(tx: Tx, scope: Scope, period: string): Promise<RevenueResult> {
  if (scope.commercialContractIds.length === 0) {
    return { amount: new Dec(0), rowCount: 0, invoiceIds: [], creditNoteIds: [], corrections: new Dec(0) }
  }
  const documentCondition = (alias: string): string => {
    if (scope.kind === 'client') return `${alias}.client_id = $4`
    return documentScopeCondition(alias, scope, '$3')
  }
  const lineCondition = (() => {
    switch (scope.kind) {
      case 'commercial_contract':
      case 'work_package':
        return lineScopeCondition('bl', scope, '$3')
      case 'client':
        return `bl.commercial_contract_id = ANY($3::text[])`
      case 'site':
        return `bl.commercial_contract_id = ANY($3::text[])
                AND bl.department_id IN (
                  SELECT d.id FROM department d
                   WHERE d.legal_entity_id = $1 AND d.site_id = $4
                )`
      case 'department':
        return `bl.commercial_contract_id = ANY($3::text[])
                AND bl.department_id = $4`
    }
  })()
  const scopeValues: unknown[] = [scope.legalEntityId, period, scopeParameter(scope)]
  if (scope.kind === 'client' || scope.kind === 'site' || scope.kind === 'department') {
    scopeValues.push(scope.ref)
  }
  const documentValues =
    scope.kind === 'site' || scope.kind === 'department' ? scopeValues.slice(0, 3) : scopeValues
  // TODO(P7-T10 merge): once 0714 is present, classify corrections by
  // billing_correction_id / carried_correction_id. Until then the adjustment link
  // plus the superseded-original guard excludes supersede ± copies.
  const { rows: billingRows } = await tx.query<RevenueDbRow>(
    `SELECT bl.period_of_work::text AS period_of_work, bl.amount::text AS amount,
            i.id AS invoice_id, cn.id AS credit_note_id,
            CASE
              WHEN bl.source_kind = 'adjustment'
               AND bl.adjusts_billing_line_id IS NOT NULL
               AND NOT EXISTS (
                 SELECT 1
                   FROM billing_line adjusted
                   JOIN invoice adjusted_invoice
                     ON adjusted_invoice.id = adjusted.invoice_id
                    AND adjusted_invoice.legal_entity_id = adjusted.legal_entity_id
                  WHERE adjusted.id = bl.adjusts_billing_line_id
                    AND adjusted_invoice.status = 'superseded'
               )
              THEN 'correction'
              ELSE NULL
            END AS source_kind
       FROM billing_line bl
       LEFT JOIN invoice i
         ON i.id = bl.invoice_id
        AND i.legal_entity_id = bl.legal_entity_id
       LEFT JOIN credit_note cn
         ON cn.id = bl.credit_note_id
        AND cn.legal_entity_id = bl.legal_entity_id
       LEFT JOIN invoice cni
         ON cni.id = cn.invoice_id
        AND cni.legal_entity_id = bl.legal_entity_id
      WHERE bl.legal_entity_id = $1
        AND bl.period_of_work = $2
        AND bl.amount IS NOT NULL
       AND bl.status <> 'void'
        AND (i.status IN ('issued', 'credited', 'superseded') OR cn.status = 'issued')
        AND ${lineCondition}
        AND ((i.id IS NOT NULL AND ${documentCondition('i')})
             OR (cni.id IS NOT NULL AND ${documentCondition('cni')}))`,
    scopeValues,
  )
  const { rows: invoiceRows } = await tx.query<RevenueDbRow>(
    `SELECT il.period_of_work::text AS period_of_work, il.amount::text AS amount,
            i.id AS invoice_id, NULL::text AS credit_note_id, NULL::text AS source_kind
       FROM invoice_line il
       JOIN invoice i
         ON i.id = il.invoice_id
        AND i.legal_entity_id = il.legal_entity_id
      WHERE il.legal_entity_id = $1
        AND il.period_of_work = $2
        AND il.voided_at IS NULL
        AND i.status IN ('issued', 'credited', 'superseded')
        AND ${documentCondition('i')}
        AND NOT EXISTS (
          SELECT 1 FROM billing_line bl
           WHERE bl.invoice_id = i.id
             AND bl.legal_entity_id = il.legal_entity_id
             AND bl.status <> 'void'
        )`,
    documentValues,
  )
  const { rows: creditRows } = await tx.query<RevenueDbRow>(
    `SELECT cnl.period_of_work::text AS period_of_work, cnl.amount::text AS amount,
            NULL::text AS invoice_id, cn.id AS credit_note_id,
            CASE
              WHEN adjusted.source_kind = 'adjustment'
               AND adjusted.adjusts_billing_line_id IS NOT NULL
               AND NOT EXISTS (
                 SELECT 1
                   FROM billing_line original
                   JOIN invoice original_invoice
                     ON original_invoice.id = original.invoice_id
                    AND original_invoice.legal_entity_id = original.legal_entity_id
                  WHERE original.id = adjusted.adjusts_billing_line_id
                    AND original_invoice.status = 'superseded'
               )
              THEN 'correction'
              ELSE NULL
            END AS source_kind
       FROM credit_note_line cnl
       JOIN credit_note cn
         ON cn.id = cnl.credit_note_id
        AND cn.legal_entity_id = cnl.legal_entity_id
       JOIN invoice i
         ON i.id = cn.invoice_id
        AND i.legal_entity_id = cn.legal_entity_id
       JOIN billing_line adjusted
         ON adjusted.id = cnl.billing_line_id
        AND adjusted.legal_entity_id = cnl.legal_entity_id
      WHERE cnl.legal_entity_id = $1
        AND cnl.period_of_work = $2
        AND cnl.voided_at IS NULL
        AND cn.status = 'issued'
        AND ${documentCondition('i')}
        AND NOT EXISTS (
          SELECT 1 FROM billing_line bl
           WHERE bl.credit_note_id = cn.id
             AND bl.legal_entity_id = cnl.legal_entity_id
             AND bl.status <> 'void'
        )`,
    documentValues,
  )

  const rows = [...billingRows, ...invoiceRows, ...creditRows]
  let amount = new Dec(0)
  let corrections = new Dec(0)
  for (const row of rows) {
    const value = new Dec(row.amount)
    amount = amount.add(value)
    if (row.source_kind === 'correction') corrections = corrections.add(value)
  }
  return {
    amount,
    rowCount: rows.length,
    invoiceIds: unique(rows.flatMap((row) => (row.invoice_id === null ? [] : [row.invoice_id]))),
    creditNoteIds: unique(
      rows.flatMap((row) => (row.credit_note_id === null ? [] : [row.credit_note_id])),
    ),
    corrections,
  }
}

async function readNonLabor(tx: Tx, scope: Scope, period: string): Promise<NonLaborResult> {
  if (scope.commercialContractIds.length === 0) return { amount: new Dec(0), rowCount: 0 }
  const condition = lineScopeCondition('nlu', scope)
  const { rows } = await tx.query<NonLaborDbRow>(
    `SELECT nlu.quantity::text AS quantity, nli.cost_rate::text AS cost_rate
       FROM non_labor_usage nlu
       JOIN non_labor_item nli
         ON nli.id = nlu.non_labor_item_id
        AND nli.legal_entity_id = nlu.legal_entity_id
      WHERE nlu.legal_entity_id = $1
        AND nlu.period = $2
        AND nlu.voided_at IS NULL
        AND nli.cost_rate IS NOT NULL
        AND ${condition}`,
    [scope.legalEntityId, period, scopeParameter(scope)],
  )
  return {
    amount: rows.reduce((sum, row) => sum.add(costAmount(row.quantity, row.cost_rate)), new Dec(0)),
    rowCount: rows.length,
  }
}

async function readUnbilled(
  tx: Tx,
  scope: Scope,
  period: string,
  contractsById: Map<string, ScopeContract>,
): Promise<UnbilledResult> {
  if (scope.commercialContractIds.length === 0) {
    return { amount: new Dec(0), rowCount: 0, traceDetails: [] }
  }
  const condition = lineScopeCondition('bl', scope)
  const departmentFilter = (() => {
    switch (scope.kind) {
      case 'site':
        return `AND bl.cost_charged_to_department_id IN (
                  SELECT d.id FROM department d
                   WHERE d.legal_entity_id = $1 AND d.site_id = $4
                )`
      case 'department':
        return 'AND bl.cost_charged_to_department_id = $4'
      default:
        return ''
    }
  })()
  const values = [scope.legalEntityId, period, scopeParameter(scope)] as unknown[]
  if (scope.kind === 'site' || scope.kind === 'department') values.push(scope.ref)
  const { rows } = await tx.query<UnbilledLineDbRow>(
    `SELECT bl.id, bl.attendance_record_id, bl.employment_contract_id,
            bl.hour_class, bl.quantity_seconds, bl.cost_charged_to_department_id
       FROM billing_line bl
      WHERE bl.legal_entity_id = $1
        AND bl.period_of_work = $2
        AND bl.source_kind = 'attendance'
        AND bl.billable = false
        AND bl.hold_reason IS NULL
        AND bl.status IN ('draft', 'held', 'invoiced')
        AND bl.attendance_record_id IS NOT NULL
        AND ${condition}
        ${departmentFilter}
      ORDER BY bl.attendance_record_id, bl.id`,
    values,
  )
  if (rows.length === 0) return { amount: new Dec(0), rowCount: 0, traceDetails: [] }

  const payrollRates = await readProfitabilityPayrollRates(
    { legalEntityId: scope.legalEntityId, contractIds: scope.contractIds, period },
    tx,
  )
  const ratesByClass: PayrollRateByContractClass = new Map()
  for (const rate of payrollRates) {
    const key = `${rate.employment_contract_id}:${rate.hour_class}`
    const list = ratesByClass.get(key) ?? []
    list.push(rate)
    ratesByClass.set(key, list)
  }
  let amount = new Dec(0)
  const records = new Set<string>()
  const traceDetails: Record<string, unknown>[] = []
  for (const row of rows) {
    const contract = contractsById.get(row.employment_contract_id)
    if (!contract) continue
    records.add(row.attendance_record_id)
    const payrollHourClass =
      row.hour_class === 'regular'
        ? 'basic'
        : row.hour_class === 'overtime'
          ? 'overtime'
          : 'holiday'
    const rate = (ratesByClass.get(`${row.employment_contract_id}:${payrollHourClass}`) ?? []).find(
      (candidate) => candidate.unit_rate !== null,
    )
    if (rate?.unit_rate === null || rate === undefined) {
      traceDetails.push({
        attendance_record_id: row.attendance_record_id,
        billing_line_id: row.id,
        reason: 'no_cost_rate',
        hour_class: row.hour_class,
      })
      continue
    }
    const line = lineAmount({ quantitySeconds: row.quantity_seconds, unitRate: rate.unit_rate })
    let cost = new Dec(line.amount)
    if (contract.cost_basis === 'gross_plus_employer_ss' && !new Dec(rate.gross).isZero()) {
      cost = cost.add(costAmount(line.amount, new Dec(rate.employer_ss_cost).div(rate.gross).toString()))
    }
    amount = amount.add(cost)
    traceDetails.push({
      attendance_record_id: row.attendance_record_id,
      billing_line_id: row.id,
      hour_class: row.hour_class,
      payroll_hour_class: payrollHourClass,
      quantity_seconds: row.quantity_seconds,
      unit_rate: rate.unit_rate,
      amount: cost.toString(),
    })
  }
  return { amount, rowCount: records.size, traceDetails }
}

async function readPayrollCosts(
  tx: Tx,
  scope: Scope,
  period: string,
): Promise<CostResult> {
  const rows = await readProfitabilityPayrollCosts(
    { legalEntityId: scope.legalEntityId, contractIds: scope.contractIds, period },
    tx,
  )
  const byContract = new Map(rows.map((row) => [row.employment_contract_id, row]))
  const amount = scope.contracts.reduce(
    (sum, contract) => sum.add(payrollCostBasis(contract, byContract.get(contract.id))),
    new Dec(0),
  )
  return {
    amount,
    rowCount: rows.reduce((sum, row) => sum + row.payslip_line_count, 0),
    payrollRunIds: unique(rows.flatMap((row) => row.payroll_run_ids)),
    overtimeByContract: new Map(
      rows.map((row) => [
        row.employment_contract_id,
        { unitRates: row.overtime_unit_rates, seconds: row.overtime_seconds },
      ]),
    ),
  }
}

function billingOvertimeSecondsOf(row: AttendanceAnalysisRow): number {
  if (row.billing_overtime_seconds === null) return 0
  // R-29: only persisted billing-classification overtime is covered OT. Holiday,
  // rest and held quantities are separate explanatory buckets, never OT-covered.
  return row.billing_overtime_seconds
}

async function computeSpecialMonthGap(
  tx: Tx,
  scope: Scope,
  period: string,
  rows: readonly AttendanceAnalysisRow[],
  rosters: { billing: Map<string, RosterDay> },
  resolver: ReturnType<typeof createRateResolver>,
  rateCache: Map<string, DecimalValue | null>,
  rule: TraceRule | null,
): Promise<Component> {
  let amount = new Dec(0)
  let rowCount = 0
  const traceDetails: Record<string, unknown>[] = []
  for (const row of rows) {
    const key = `${row.employment_contract_id}:${row.entry_date}`
    const billingRoster = rosters.billing.get(key)
    if (billingRoster?.special_period === null || billingRoster === undefined) continue
    rowCount += 1
    // R-28's one pure split is retained as an evidence cross-check. The persisted
    // billing row is the priced fact (R-29); this call never supplies the quantity.
    const faceCheck = billingFaceSplit(row, billingRoster.roster_seconds)
    if (row.billing_regular_seconds === null) {
      traceDetails.push({
        attendance_record_id: row.attendance_record_id,
        reason: 'missing_billing_classification',
        formula_regular_seconds: faceCheck.regular_seconds,
      })
      continue
    }
    const gapSeconds = row.billing_regular_seconds - row.basic_seconds
    const regularRate = await saleRateFor(resolver, rateCache, {
      commercialContractId: row.commercial_contract_id,
      departmentId: row.department_id,
      personId: row.person_id,
      billingTitleId: row.billing_title_id,
      gradeId: row.grade_id,
      workDate: row.entry_date,
      hourClass: 'regular',
    })
    if (regularRate !== null) {
      const product = lineAmount({ quantitySeconds: gapSeconds, unitRate: regularRate.toString() })
      amount = amount.add(product.exactAmount)
      traceDetails.push({
        attendance_record_id: row.attendance_record_id,
        gap_seconds: gapSeconds,
        formula_regular_seconds: faceCheck.regular_seconds,
        persisted_regular_seconds: row.billing_regular_seconds,
        unit_rate: regularRate.toString(),
        exact_amount: product.exactAmount,
      })
    } else {
      traceDetails.push({
        attendance_record_id: row.attendance_record_id,
        gap_seconds: gapSeconds,
        reason: 'no_rate',
        hour_class: 'regular',
      })
    }
  }
  void tx
  void scope
  void period
  void rule
  return { amount, rowCount, traceId: null, traceDetails }
}

async function computeRosterVariance(
  tx: Tx,
  scope: Scope,
  period: string,
  rows: readonly AttendanceAnalysisRow[],
  declarations: readonly CoverageDeclaration[],
  payrollCosts: CostResult,
  resolver: ReturnType<typeof createRateResolver>,
  rateCache: Map<string, DecimalValue | null>,
  rule: TraceRule | null,
): Promise<Component> {
  const mappedDepartments = new Set(
    groupDeclarations(declarations)
      .filter((group) =>
        group.declarations.some(
          (declaration) => declaration.mapped_pattern_id !== null && declaration.declared_headcount > 0,
        ),
      )
      .map((group) => group.departmentId),
  )
  const contractsById = new Map(scope.contracts.map((contract) => [contract.id, contract]))
  let amount = new Dec(0)
  let rowCount = 0
  const traceDetails: Record<string, unknown>[] = []
  for (const row of rows) {
    if (row.department_id === null || !mappedDepartments.has(row.department_id)) continue
    const seconds = billingOvertimeSecondsOf(row)
    if (seconds <= 0) continue
    rowCount += 1
    const contract = contractsById.get(row.employment_contract_id)
    if (!contract) continue
    const saleRate = await saleRateFor(resolver, rateCache, {
      commercialContractId: row.commercial_contract_id,
      departmentId: row.department_id,
      personId: row.person_id,
      billingTitleId: row.billing_title_id,
      gradeId: row.grade_id,
      workDate: row.entry_date,
      hourClass: 'overtime',
    })
    if (saleRate === null) {
      traceDetails.push({
        attendance_record_id: row.attendance_record_id,
        overtime_seconds: seconds,
        reason: 'no_rate',
        hour_class: 'overtime',
      })
      continue
    }
    const payrollRate = payrollCosts.overtimeByContract.get(contract.id)
    const costRate = payrollRate?.unitRates[0]
    if (costRate === undefined) {
      traceDetails.push({
        attendance_record_id: row.attendance_record_id,
        overtime_seconds: seconds,
        reason: 'no_cost_rate',
      })
      continue
    }
    const saleProduct = lineAmount({ quantitySeconds: seconds, unitRate: saleRate.toString() })
    const costProduct = lineAmount({ quantitySeconds: seconds, unitRate: costRate })
    amount = amount.add(saleProduct.exactAmount).sub(costProduct.exactAmount)
    traceDetails.push({
      attendance_record_id: row.attendance_record_id,
      overtime_seconds: seconds,
      sale_unit_rate: saleRate.toString(),
      cost_unit_rate: costRate,
      sale_exact_amount: saleProduct.exactAmount,
      cost_exact_amount: costProduct.exactAmount,
    })
  }
  void tx
  void scope
  void period
  void rule
  return { amount, rowCount, traceId: null, traceDetails }
}

async function computeCoverage(
  tx: Tx,
  scope: Scope,
  period: string,
  rows: readonly AttendanceAnalysisRow[],
  rosters: { billing: Map<string, RosterDay> },
  declarations: readonly CoverageDeclaration[],
  deliveredRows: readonly CoverageDeliveredRow[],
  payrollCosts: CostResult,
  resolver: ReturnType<typeof createRateResolver>,
  rateCache: Map<string, DecimalValue | null>,
  rule: TraceRule | null,
): Promise<CoverageComputation> {
  void rows
  const contractsByDepartment = new Map<string, ScopeContract[]>()
  const billingRosterSecondsByContract = new Map<string, number>()
  for (const roster of rosters.billing.values()) {
    billingRosterSecondsByContract.set(
      roster.employment_contract_id,
      (billingRosterSecondsByContract.get(roster.employment_contract_id) ?? 0) + roster.roster_seconds,
    )
  }
  for (const contract of scope.contracts) {
    if (contract.department_id === null) continue
    const list = contractsByDepartment.get(contract.department_id) ?? []
    list.push(contract)
    contractsByDepartment.set(contract.department_id, list)
  }
  const groups = new Map<string, CoverageDeclaration[]>()
  for (const group of groupDeclarations(declarations)) groups.set(group.departmentId, group.declarations)
  for (const departmentId of contractsByDepartment.keys()) {
    if (!groups.has(departmentId)) groups.set(departmentId, [])
  }
  for (const row of deliveredRows) {
    if (!groups.has(row.department_id)) groups.set(row.department_id, [])
  }

  const result: CoverageCommitmentSnapshotRow[] = []
  let gapValue = new Dec(0)
  const traceDetails: Record<string, unknown>[] = []
  const contractRef = scope.kind === 'commercial_contract'
    ? scope.ref
    : scope.commercialContractIds[0]
  if (contractRef === undefined) return { rows: [], gapValue, rowCount: 0, traceDetails }

  const deliveredByDepartment = new Map<string, CoverageDeliveredRow[]>()
  for (const row of deliveredRows) {
    const list = deliveredByDepartment.get(row.department_id) ?? []
    list.push(row)
    deliveredByDepartment.set(row.department_id, list)
  }

  const allocateSeconds = (
    totalSeconds: number,
    workers: readonly { weight: number }[],
  ): number[] => {
    if (workers.length === 0) return []
    const positive = workers.map((worker) => Math.max(0, worker.weight))
    const weights = positive.some((weight) => weight > 0)
      ? positive
      : workers.map(() => 1)
    const total = weights.reduce((sum, weight) => sum + BigInt(weight), 0n)
    const totalBig = BigInt(totalSeconds)
    let used = 0n
    return weights.map((weight, index) => {
      const share = index === weights.length - 1
        ? totalBig - used
        : (totalBig * BigInt(weight)) / total
      used += share
      return Number(share)
    })
  }

  for (const [departmentId, departmentDeclarations] of groups) {
    const departmentContracts = contractsByDepartment.get(departmentId) ?? []
    const departmentRows = deliveredByDepartment.get(departmentId) ?? []
    const declaredPosts = departmentDeclarations.reduce(
      (sum, declaration) => sum + declaration.declared_headcount,
      0,
    )
    const hasUnmapped = departmentDeclarations.some((declaration) => declaration.mapped_pattern_id === null)
    const mappedDeclaredSeconds = departmentDeclarations.reduce(
      (sum, declaration) =>
        sum +
        (declaration.mapped_seconds === null
          ? 0
          : declaration.mapped_seconds * declaration.declared_headcount),
      0,
    )
    const declaredSeconds =
      departmentDeclarations.length === 0 || hasUnmapped ? null : mappedDeclaredSeconds
    const employedHeads = new Set([
      ...departmentContracts.map((contract) => contract.person_id),
      ...departmentRows.map((row) => row.person_id),
    ]).size
    const employedRosterSeconds = departmentContracts.reduce(
      (sum, contract) => sum + (billingRosterSecondsByContract.get(contract.id) ?? 0),
      0,
    )
    const deliveredSeconds = departmentRows.reduce(
      (sum, row) => sum + row.actual_seconds,
      0,
    )
    const otCoveredSeconds = departmentRows.reduce(
      (sum, row) => sum + row.overtime_seconds,
      0,
    )
    const coveragePct =
      declaredSeconds !== null && declaredSeconds > 0
        ? ratioPct(deliveredSeconds, declaredSeconds)
        : null
    const gapSeconds = declaredSeconds === null ? null : declaredSeconds - deliveredSeconds

    const workers = new Map<string, {
      contractId: string
      personId: string
      commercialContractId: string
      billingTitleId: string
      gradeId: string | null
      rosterSeconds: number
      deliveredSeconds: number
      sampleDate: string
    }>()
    for (const contract of departmentContracts) {
      workers.set(contract.id, {
        contractId: contract.id,
        personId: contract.person_id,
        commercialContractId: contract.commercial_contract_id,
        billingTitleId: contract.billing_title_id,
        gradeId: contract.grade_id,
        rosterSeconds: billingRosterSecondsByContract.get(contract.id) ?? 0,
        deliveredSeconds: 0,
        sampleDate: `${period}-01`,
      })
    }
    for (const row of departmentRows) {
      const worker = workers.get(row.employment_contract_id) ?? {
        contractId: row.employment_contract_id,
        personId: row.person_id,
        commercialContractId: row.commercial_contract_id,
        billingTitleId: row.billing_title_id,
        gradeId: row.grade_id,
        rosterSeconds: 0,
        deliveredSeconds: 0,
        sampleDate: row.entry_date,
      }
      worker.deliveredSeconds += row.actual_seconds
      if (worker.sampleDate === `${period}-01`) worker.sampleDate = row.entry_date
      workers.set(row.employment_contract_id, worker)
    }

    let exactGapValue: DecimalValue | null = null
    if (gapSeconds !== null) {
      const workerList = [...workers.values()]
      const allocated = allocateSeconds(
        declaredSeconds ?? 0,
        workerList.map((worker) => ({ weight: worker.rosterSeconds })),
      )
      for (const [index, worker] of workerList.entries()) {
        const workerGap = allocated[index]! - worker.deliveredSeconds
        const regularRate = await saleRateFor(resolver, rateCache, {
          commercialContractId: worker.commercialContractId,
          departmentId,
          personId: worker.personId,
          billingTitleId: worker.billingTitleId,
          gradeId: worker.gradeId,
          workDate: worker.sampleDate,
          hourClass: 'regular',
        })
        if (regularRate === null) {
          traceDetails.push({
            department_id: departmentId,
            employment_contract_id: worker.contractId,
            gap_seconds: workerGap,
            reason: 'no_rate',
            hour_class: 'regular',
          })
          continue
        }
        const product = lineAmount({ quantitySeconds: workerGap, unitRate: regularRate.toString() })
        exactGapValue = (exactGapValue ?? new Dec(0)).add(product.exactAmount)
        traceDetails.push({
          department_id: departmentId,
          employment_contract_id: worker.contractId,
          gap_seconds: workerGap,
          unit_rate: regularRate.toString(),
          exact_amount: product.exactAmount,
        })
      }
      if (exactGapValue !== null) gapValue = gapValue.add(exactGapValue)
    }

    let otCoverMargin = new Dec(0)
    const otTraceDetails: Record<string, unknown>[] = []
    for (const row of departmentRows) {
      const saleRate = await saleRateFor(resolver, rateCache, {
        commercialContractId: row.commercial_contract_id,
        departmentId,
        personId: row.person_id,
        billingTitleId: row.billing_title_id,
        gradeId: row.grade_id,
        workDate: row.entry_date,
        hourClass: 'overtime',
      })
      const payrollRate = payrollCosts.overtimeByContract.get(row.employment_contract_id)
      const costRate = payrollRate?.unitRates[0]
      if (row.overtime_seconds <= 0) continue
      if (saleRate === null || costRate === undefined) {
        otTraceDetails.push({
          attendance_record_id: row.attendance_record_id,
          overtime_seconds: row.overtime_seconds,
          reason: saleRate === null ? 'no_rate' : 'no_cost_rate',
        })
        continue
      }
      const saleProduct = lineAmount({ quantitySeconds: row.overtime_seconds, unitRate: saleRate.toString() })
      const costProduct = lineAmount({ quantitySeconds: row.overtime_seconds, unitRate: costRate })
      otCoverMargin = otCoverMargin.add(saleProduct.exactAmount).sub(costProduct.exactAmount)
      otTraceDetails.push({
        attendance_record_id: row.attendance_record_id,
        overtime_seconds: row.overtime_seconds,
        sale_unit_rate: saleRate.toString(),
        cost_unit_rate: costRate,
        sale_exact_amount: saleProduct.exactAmount,
        cost_exact_amount: costProduct.exactAmount,
      })
    }

    const traceId = await recordTrace(
      tx,
      scope.legalEntityId,
      rule,
      { scope: scope.ref, period, department_id: departmentId, component: 'coverage' },
      {
        declared_seconds: declaredSeconds,
        delivered_seconds: deliveredSeconds,
        unmapped_declaration: hasUnmapped,
        no_declaration: departmentDeclarations.length === 0,
        gap_components: traceDetails.filter((detail) => detail.department_id === departmentId),
        ot_components: otTraceDetails,
      },
      [
        {
          kind: 'formula',
          label: 'coverage commitment',
          from: 'R-12/R-21',
        value: String(deliveredSeconds),
        unit: 'seconds',
        expr: 'delivered = Σ live billing_classification.actual_seconds',
        },
      ],
    )
    const id = ulid()
    await tx.query(
      `INSERT INTO coverage_commitment_snapshot
         (id, legal_entity_id, commercial_contract_id, department_id, period,
          declared_posts, declared_seconds, employed_heads, employed_roster_seconds,
          delivered_seconds, ot_covered_seconds, coverage_pct, gap_seconds, gap_value,
          ot_cover_margin, declaration_ids, trace_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        id,
        scope.legalEntityId,
        contractRef,
        departmentId,
        period,
        declaredPosts,
        declaredSeconds,
        employedHeads,
        employedRosterSeconds,
        deliveredSeconds,
        otCoveredSeconds,
        coveragePct,
        gapSeconds,
        exactGapValue?.toString() ?? null,
        otCoverMargin.toString(),
        departmentDeclarations.map((declaration) => declaration.id),
        traceId,
      ],
    )
    const computedAt = new Date().toISOString()
    const parsed = coverageCommitmentSnapshotRowSchema.parse({
      id,
      legal_entity_id: scope.legalEntityId,
      commercial_contract_id: contractRef,
      department_id: departmentId,
      period,
      declared_posts: declaredPosts,
      declared_seconds: declaredSeconds,
      employed_heads: employedHeads,
      employed_roster_seconds: employedRosterSeconds,
      delivered_seconds: deliveredSeconds,
      ot_covered_seconds: otCoveredSeconds,
      coverage_pct: coveragePct,
      gap_seconds: gapSeconds,
      gap_value: exactGapValue?.toString() ?? null,
      ot_cover_margin: otCoverMargin.toString(),
      declaration_ids: departmentDeclarations.map((declaration) => declaration.id),
      trace_id: traceId,
      computed_at: computedAt,
    })
    result.push(parsed)
    traceDetails.push({
      department_id: departmentId,
      declared_seconds: declaredSeconds,
      delivered_seconds: deliveredSeconds,
      gap_seconds: gapSeconds,
      gap_value: exactGapValue?.toString() ?? null,
      ot_cover_margin: otCoverMargin.toString(),
    })
  }
  return { rows: result, gapValue, rowCount: result.length, traceDetails }
}

/** Non-contract scopes consume the contract snapshots; they never create coverage rows. */
async function readCoverageForScope(
  tx: Tx,
  scope: Scope,
  period: string,
): Promise<CoverageComputation> {
  if (scope.commercialContractIds.length === 0) {
    return { rows: [], gapValue: new Dec(0), rowCount: 0, traceDetails: [] }
  }
  const filters = [
    'cs.legal_entity_id = $1',
    'cs.commercial_contract_id = ANY($2::text[])',
    'cs.period = $3',
  ]
  const values: unknown[] = [scope.legalEntityId, scope.commercialContractIds, period]
  if (scope.kind === 'department') {
    values.push(scope.ref)
    filters.push(`cs.department_id = $${values.length}`)
  } else if (scope.kind === 'site') {
    values.push(scope.ref)
    filters.push(
      `cs.department_id IN (
         SELECT d.id FROM department d
          WHERE d.legal_entity_id = $1 AND d.site_id = $${values.length}
       )`,
    )
  }
  const { rows } = await tx.query<CoverageDbRow>(
    `SELECT DISTINCT ON (cs.commercial_contract_id, cs.department_id, cs.period)
            cs.id, cs.legal_entity_id, cs.commercial_contract_id, cs.department_id,
            cs.period, cs.declared_posts, cs.declared_seconds, cs.employed_heads,
            cs.employed_roster_seconds, cs.delivered_seconds, cs.ot_covered_seconds,
            cs.coverage_pct::text, cs.gap_seconds, cs.gap_value::text,
            cs.ot_cover_margin::text, cs.declaration_ids, cs.trace_id, cs.computed_at
       FROM coverage_commitment_snapshot cs
      WHERE ${filters.join(' AND ')}
      ORDER BY cs.commercial_contract_id, cs.department_id, cs.period, cs.computed_at DESC, cs.id DESC`,
    values,
  )
  const mapped = rows.map(mapCoverageRow)
  return {
    rows: mapped,
    gapValue: mapped.reduce(
      (sum, row) => sum.add(row.gap_value ?? '0'),
      new Dec(0),
    ),
    rowCount: mapped.length,
    traceDetails: mapped.map((row) => ({
      coverage_snapshot_id: row.id,
      department_id: row.department_id,
      gap_seconds: row.gap_seconds,
      gap_value: row.gap_value,
      trace_id: row.trace_id,
    })),
  }
}

async function insertProfitabilitySnapshot(
  tx: Tx,
  scope: Scope,
  period: string,
  revenue: RevenueResult,
  labourCost: CostResult,
  nonLabor: NonLaborResult,
  specialGap: Component,
  rosterVariance: Component,
  coverage: CoverageComputation,
  unbilled: UnbilledResult,
  rule: TraceRule | null,
): Promise<ProfitabilitySnapshotRow> {
  const margin = revenue.amount.sub(labourCost.amount).sub(nonLabor.amount)
  const costBases = unique(scope.contracts.map((contract) => contract.cost_basis))
  const costBasis =
    costBases.length === 1 ? (costBases[0] as CostBasis) : ('gross_plus_employer_ss' as CostBasis)
  const id = ulid()

  const componentTrace = async (
    component: string,
    amount: DecimalValue,
    rowCount: number,
    details: readonly Record<string, unknown>[],
    expression: string,
  ): Promise<string | null> =>
    recordTrace(
      tx,
      scope.legalEntityId,
      rule,
      { snapshot_id: id, scope: scope.ref, period, component },
      {
        amount: amount.toString(),
        row_count: rowCount,
        components: details,
        cost_basis_by_contract: scope.contracts.map((contract) => ({
          employment_contract_id: contract.id,
          cost_basis: contract.cost_basis,
        })),
      },
      [
        {
          kind: 'formula',
          label: component,
          from: 'spec §2.8–§2.12 / R-29',
          value: amount.toString(),
          unit: 'money',
          expr: expression,
        },
      ],
    )

  const specialTraceId = await componentTrace(
    'special_month_gap',
    specialGap.amount,
    specialGap.rowCount,
    specialGap.traceDetails,
    'lineAmount({ quantitySeconds: billing_regular_seconds − payroll_regular_seconds, unitRate: regular_sale_rate }).exactAmount',
  )
  const rosterTraceId = await componentTrace(
    'roster_variance',
    rosterVariance.amount,
    rosterVariance.rowCount,
    rosterVariance.traceDetails,
    'Σ sale OT product − cost OT product over persisted billing overtime seconds',
  )
  const coverageTraceId = await componentTrace(
    'coverage_gap',
    coverage.gapValue,
    coverage.rowCount,
    coverage.traceDetails,
    'Σ declared seconds − delivered seconds, priced at each worker rate',
  )
  const unbilledTraceId = await componentTrace(
    'unbilled_cost',
    unbilled.amount,
    unbilled.rowCount,
    unbilled.traceDetails,
    'Σ non-billable person-day payroll products at the payslip line rate',
  )
  const traceId = await recordTrace(
    tx,
    scope.legalEntityId,
    rule,
    { scope: scope.ref, scope_kind: scope.kind, period, component: 'profitability' },
    {
      revenue: revenue.amount.toString(),
      labour_cost: labourCost.amount.toString(),
      non_labour_cost: nonLabor.amount.toString(),
      margin: margin.toString(),
      component_trace_ids: {
        special_month_gap: specialTraceId,
        roster_variance: rosterTraceId,
        coverage_gap: coverageTraceId,
        unbilled_cost: unbilledTraceId,
      },
      mixed_cost_basis: costBases.length > 1,
      cost_basis_by_contract: scope.contracts.map((contract) => ({
        employment_contract_id: contract.id,
        cost_basis: contract.cost_basis,
      })),
    },
    [
      {
        kind: 'formula',
        label: 'profitability margin',
        from: 'spec §2.12',
        value: margin.toString(),
        unit: 'money',
        expr: 'revenue − labour_cost − non_labour_cost',
      },
    ],
  )
  const rowCounts = {
    revenue: revenue.rowCount,
    payroll_lines: labourCost.rowCount,
    non_labor_usage: nonLabor.rowCount,
    special_month_gap: specialGap.rowCount,
    roster_variance: rosterVariance.rowCount,
    coverage_gap: coverage.rowCount,
    unbilled_cost: unbilled.rowCount,
  }
  await tx.query(
    `INSERT INTO profitability_snapshot
       (id, legal_entity_id, scope_kind, scope_ref, period, revenue, labour_cost,
        non_labour_cost, special_month_gap, roster_variance, margin, coverage_gap,
        unbilled_cost, corrections_applied, cost_basis, row_counts, invoice_ids,
        credit_note_ids, payroll_run_ids, trace_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             $16::jsonb, $17, $18, $19, $20)`,
    [
      id,
      scope.legalEntityId,
      scope.kind,
      scope.ref,
      period,
      revenue.amount.toString(),
      labourCost.amount.toString(),
      nonLabor.amount.toString(),
      specialGap.amount.toString(),
      rosterVariance.amount.toString(),
      margin.toString(),
      coverage.gapValue.toString(),
      unbilled.amount.toString(),
      revenue.corrections.toString(),
      costBasis,
      JSON.stringify(rowCounts),
      revenue.invoiceIds,
      revenue.creditNoteIds,
      labourCost.payrollRunIds,
      traceId,
    ],
  )
  const computedAt = new Date().toISOString()
  return profitabilitySnapshotRowSchema.parse({
    id,
    legal_entity_id: scope.legalEntityId,
    scope_kind: scope.kind,
    scope_ref: scope.ref,
    period,
    revenue: revenue.amount.toString(),
    labour_cost: labourCost.amount.toString(),
    non_labour_cost: nonLabor.amount.toString(),
    special_month_gap: specialGap.amount.toString(),
    roster_variance: rosterVariance.amount.toString(),
    margin: margin.toString(),
    coverage_gap: coverage.gapValue.toString(),
    unbilled_cost: unbilled.amount.toString(),
    corrections_applied: revenue.corrections.toString(),
    cost_basis: costBasis,
    row_counts: rowCounts,
    invoice_ids: revenue.invoiceIds,
    credit_note_ids: revenue.creditNoteIds,
    payroll_run_ids: labourCost.payrollRunIds,
    computed_at: computedAt,
    trace_id: traceId,
  })
}

async function computePeriod(
  tx: Tx,
  scope: Scope,
  period: string,
  rosters: { billing: Map<string, RosterDay> },
): Promise<ProfitabilitySnapshotRow> {
  const rule = await activeTraceRule(tx, scope.legalEntityId)
  const rows = await readAttendanceRows(tx, scope, period)
  const declarations = await readDeclarations(tx, scope, period)
  const deliveredRows = await readCoverageDeliveredRows(tx, scope, period)
  const payrollCosts = await readPayrollCosts(tx, scope, period)
  const contractsById = new Map(scope.contracts.map((contract) => [contract.id, contract]))
  const revenue = await readRevenue(tx, scope, period)
  const nonLabor = await readNonLabor(tx, scope, period)
  const unbilled = await readUnbilled(tx, scope, period, contractsById)
  const resolver = createRateResolver()
  const rateCache = new Map<string, DecimalValue | null>()
  const specialGap = await computeSpecialMonthGap(
    tx,
    scope,
    period,
    rows,
    rosters,
    resolver,
    rateCache,
    rule,
  )
  const rosterVariance = await computeRosterVariance(
    tx,
    scope,
    period,
    rows,
    declarations,
    payrollCosts,
    resolver,
    rateCache,
    rule,
  )
  const coverage =
    scope.kind === 'commercial_contract'
      ? await computeCoverage(
          tx,
          scope,
          period,
          rows,
          rosters,
          declarations,
          deliveredRows,
          payrollCosts,
          resolver,
          rateCache,
          rule,
        )
      : await readCoverageForScope(tx, scope, period)
  return insertProfitabilitySnapshot(
    tx,
    scope,
    period,
    revenue,
    payrollCosts,
    nonLabor,
    specialGap,
    rosterVariance,
    coverage,
    unbilled,
    rule,
  )
}

function mapProfitabilityRow(row: ProfitabilityDbRow): ProfitabilitySnapshotRow {
  return profitabilitySnapshotRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    scope_kind: row.scope_kind,
    scope_ref: row.scope_ref,
    period: row.period,
    revenue: String(row.revenue),
    labour_cost: String(row.labour_cost),
    non_labour_cost: String(row.non_labour_cost),
    special_month_gap: String(row.special_month_gap),
    roster_variance: String(row.roster_variance),
    margin: String(row.margin),
    coverage_gap: String(row.coverage_gap),
    unbilled_cost: String(row.unbilled_cost),
    corrections_applied: String(row.corrections_applied),
    cost_basis: row.cost_basis,
    row_counts: row.row_counts,
    invoice_ids: row.invoice_ids,
    credit_note_ids: row.credit_note_ids,
    payroll_run_ids: row.payroll_run_ids,
    computed_at: isoInstant(row.computed_at),
    trace_id: row.trace_id,
  })
}

function mapCoverageRow(row: CoverageDbRow): CoverageCommitmentSnapshotRow {
  return coverageCommitmentSnapshotRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    commercial_contract_id: row.commercial_contract_id,
    department_id: row.department_id,
    period: row.period,
    declared_posts: Number(row.declared_posts),
    declared_seconds: row.declared_seconds === null ? null : Number(row.declared_seconds),
    employed_heads: Number(row.employed_heads),
    employed_roster_seconds: Number(row.employed_roster_seconds),
    delivered_seconds: Number(row.delivered_seconds),
    ot_covered_seconds: Number(row.ot_covered_seconds),
    coverage_pct: row.coverage_pct === null ? null : String(row.coverage_pct),
    gap_seconds: row.gap_seconds === null ? null : Number(row.gap_seconds),
    gap_value: row.gap_value === null ? null : String(row.gap_value),
    ot_cover_margin: row.ot_cover_margin === null ? null : String(row.ot_cover_margin),
    declaration_ids: row.declaration_ids,
    trace_id: row.trace_id,
    computed_at: isoInstant(row.computed_at),
  })
}

async function latestProfitabilityRows(
  tx: Tx | undefined,
  ctx: ScopeContext,
  query: ProfitabilityReadQuery,
): Promise<ProfitabilityReadRow[]> {
  const window = periodWindow(query.from, query.to)
  const from = window.from
  const to = window.from === window.to ? monthAfter(window.to) : window.to
  const base = {
    text: `SELECT DISTINCT ON (ps.period)
                  ps.id, ps.legal_entity_id, ps.scope_kind, ps.scope_ref, ps.period,
                  ps.revenue::text, ps.labour_cost::text, ps.non_labour_cost::text,
                  ps.special_month_gap::text, ps.roster_variance::text, ps.margin::text,
                  ps.coverage_gap::text, ps.unbilled_cost::text, ps.corrections_applied::text,
                  ps.cost_basis, ps.row_counts, ps.invoice_ids, ps.credit_note_ids,
                  ps.payroll_run_ids, ps.computed_at, ps.trace_id,
                  COALESCE(component_traces.component_trace_ids, '{}'::jsonb) AS component_trace_ids
             FROM profitability_snapshot ps
             LEFT JOIN LATERAL (
               SELECT jsonb_object_agg(rt.subject_ref->>'component', rt.id) AS component_trace_ids
                 FROM resolution_trace rt
                WHERE rt.subject_ref->>'snapshot_id' = ps.id
                  AND rt.subject_ref->>'scope' = ps.scope_ref
                  AND rt.subject_ref->>'period' = ps.period::text
             ) component_traces ON true
            WHERE ps.scope_kind = $1
              AND ps.scope_ref = $2
              AND ps.period >= $3
              AND ps.period < $4
            `,
    values: [query.scope_kind, query.scope_ref, from, to] as unknown[],
  }
  const scopedBase = scoped(base, ctx, { legal_entity: 'ps.legal_entity_id' })
  const scopedQuery = {
    text: `${scopedBase.text} ORDER BY ps.period, ps.computed_at DESC, ps.id DESC`,
    values: scopedBase.values,
  }
  const { rows } = await queryable(tx).query<ProfitabilityDbRow>(scopedQuery.text, scopedQuery.values)
  return rows.map((row) => ({
    ...mapProfitabilityRow(row),
    componentTraceIds: row.component_trace_ids ?? {},
  }))
}

function decomposition(
  rows: readonly ProfitabilityReadRow[],
  field: 'special_month_gap' | 'roster_variance' | 'coverage_gap' | 'unbilled_cost',
): ProfitabilityDecompositionRow[] {
  return rows.map((row) => ({
    scope_ref: row.scope_ref,
    period: row.period,
    amount: row[field],
    row_count: row.row_counts[field] ?? 0,
    trace_id: row.componentTraceIds[field] ?? null,
  }))
}

async function latestCoverageRows(
  tx: Tx | undefined,
  ctx: ScopeContext,
  query: CoverageReadQuery,
): Promise<CoverageCommitmentSnapshotRow[]> {
  const values: unknown[] = [query.contract]
  const filters = ['cs.commercial_contract_id = $1']
  if (query.department !== undefined) {
    values.push(query.department)
    filters.push(`cs.department_id = $${values.length}`)
  }
  if (query.period !== undefined) {
    values.push(periodOf(query.period))
    filters.push(`cs.period = $${values.length}`)
  }
  const base = {
    text: `SELECT DISTINCT ON (cs.department_id, cs.period)
                  cs.id, cs.legal_entity_id, cs.commercial_contract_id, cs.department_id,
                  cs.period, cs.declared_posts, cs.declared_seconds, cs.employed_heads,
                  cs.employed_roster_seconds, cs.delivered_seconds, cs.ot_covered_seconds,
                  cs.coverage_pct::text, cs.gap_seconds, cs.gap_value::text,
                  cs.ot_cover_margin::text, cs.declaration_ids, cs.trace_id, cs.computed_at
             FROM coverage_commitment_snapshot cs
            WHERE ${filters.join(' AND ')}
            `,
    values,
  }
  const scopedBase = scoped(base, ctx, { legal_entity: 'cs.legal_entity_id' })
  const scopedQuery = {
    text: `${scopedBase.text} ORDER BY cs.department_id, cs.period, cs.computed_at DESC, cs.id DESC`,
    values: scopedBase.values,
  }
  const { rows } = await queryable(tx).query<CoverageDbRow>(scopedQuery.text, scopedQuery.values)
  return rows.map(mapCoverageRow)
}

function coverageTotals(rows: readonly CoverageCommitmentSnapshotRow[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const row of rows) result[row.department_id] = (result[row.department_id] ?? 0) + 1
  return result
}

export function createProfitabilityServiceImpl() {
  return {
    async read(ctx: ScopeContext, query: ProfitabilityReadQuery): Promise<ProfitabilityReadResponse> {
      await assertScope(undefined, query.scope_kind, query.scope_ref, ctx.principal.legalEntityId, ctx)
      const rows = await latestProfitabilityRows(undefined, ctx, query)
      const rowCounts: Record<string, number> = {}
      for (const row of rows) {
        for (const [key, value] of Object.entries(row.row_counts)) {
          rowCounts[key] = (rowCounts[key] ?? 0) + Number(value)
        }
      }
      return {
        rows,
        lines: {
          special_month_gap: decomposition(rows, 'special_month_gap'),
          roster_variance: decomposition(rows, 'roster_variance'),
          coverage_gap: decomposition(rows, 'coverage_gap'),
          unbilled_cost: decomposition(rows, 'unbilled_cost'),
        },
        row_counts: rowCounts,
      }
    },

    async compute(
      input: ProfitabilityComputeRequest,
      ctx: WriteContext,
    ): Promise<ProfitabilityComputeResponse> {
      const writeCtx = ctx as BillingWriteContext
      const window = periodWindow(input.from, input.to)
      const jobId = ulid()
      const result = await inTransaction(async (tx) => {
        const legalEntityId = await entityIdFor(tx, writeCtx)
        const snapshots: ProfitabilitySnapshotRow[] = []
        const progress: Array<{ period: string; snapshotId: string }> = []
        const scopes: Array<{ period: string; scope: Scope }> = []
        for (const period of window.months) {
          const scope = await loadScope(
            tx,
            input.scope_kind,
            input.scope_ref,
            legalEntityId,
            period,
            monthAfter(period),
          )
          scopes.push({ period, scope })
        }
        const rosterScopeContractIds = unique(scopes.flatMap(({ scope }) => scope.contractIds))
        const firstPeriod = window.months[0]!
        const lastPeriod = window.months.at(-1)!
        const rosters = await readRosters(
          tx,
          rosterScopeContractIds,
          `${firstPeriod}-01`,
          lastDayOf(lastPeriod),
        )
        for (const { period, scope } of scopes) {
          snapshots.push(await computePeriod(tx, scope, period, rosters))
          progress.push({ period, snapshotId: snapshots.at(-1)!.id })
        }
        onCommit(tx, () => {
          for (const [index, item] of progress.entries()) {
            publishEvent({
              type: 'profitability_progress',
              status: 'complete',
              job_id: jobId,
              period: item.period,
              scope_kind: input.scope_kind,
              scope_ref: input.scope_ref,
              snapshot_id: item.snapshotId,
              completed_periods: index + 1,
              total_periods: progress.length,
              recipient_user_id: writeCtx.actorId,
            })
          }
        })
        const snapshotIds = snapshots.map((snapshot) => snapshot.id)
        return { job_id: jobId, snapshot_ids: snapshotIds }
      })
      return result
    },
  }
}

export function createCoverageServiceImpl() {
  return {
    async read(ctx: ScopeContext, query: CoverageReadQuery): Promise<CoverageReadResponse> {
      await assertScope(
        undefined,
        'commercial_contract',
        query.contract,
        ctx.principal.legalEntityId,
        ctx,
      )
      // Coverage is an insert-only snapshot. A GET is read-only; an empty result
      // is the contract's explicit “compute first” signal (R-29).
      const rows = await latestCoverageRows(undefined, ctx, query)
      const offset = (query.page - 1) * query.limit
      return {
        rows: rows.slice(offset, offset + query.limit),
        total_row_count: rows.length,
        totals: { by_department: coverageTotals(rows) },
      }
    },
  }
}
