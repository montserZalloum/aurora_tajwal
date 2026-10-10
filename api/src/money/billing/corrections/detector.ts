import { createHash } from 'node:crypto'
import {
  Dec,
  DomainError,
  NoRuleResolves,
  billingClassificationRowSchema,
  correctionPolicyParameters,
  type DecimalValue,
  type TargetingSubject,
  type BillingClassificationRow,
  type BillingCorrectionRow,
} from '@tajwal/contracts'
import { commercialOwnersOf } from '../../../kernel/iam/index.js'
import { contractSubject } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import { createLinePricer } from '../pricing.factories.js'
import { createInvoiceService } from '../invoices.factories.js'
import { readAttendanceApprovals } from '../invoices/attendance-approval-hooks.js'
import type { AttendanceDayApproval } from '../../../kernel/approval/index.js'
import { currentTx, inTransaction, type Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { lineAmount } from '../amounts.js'
import {
  acceptedUnauthorisedOvertimeItemId,
  loadLatestUnauthorisedOvertimeReviews,
} from '../pricing/unauthorised-overtime-review.js'
import type {
  BillingLineDraft,
  CorrectionDetectionOptions,
  CorrectionDetectionResult,
  CorrectionDetector,
} from '../index.js'
import {
  createAppliedLedgerEntry,
  ensureCorrectionReason,
  integerSeconds,
  money4,
  moneySum,
  resourceNotFound,
  resolveCallerLegalEntity,
  type CorrectionDbRow,
  type CorrectionPolicy,
  type CorrectionWriteContext,
} from './support.js'
import { ulid } from 'ulid'

type SubjectLine = {
  id: string
  legal_entity_id: string
  source_kind: string
  attendance_record_id: string
  billing_classification_id: string | null
  person_id: string | null
  employment_contract_id: string | null
  entry_date: string | null
  period_of_work: string
  work_package_id: string | null
  commercial_contract_id: string
  client_id: string
  department_id: string | null
  site_id: string | null
  billing_title_id: string | null
  billing_title_override_reason: string | null
  grade_id: string | null
  hour_class: string
  classification_source: string
  quantity_seconds: number | null
  quantity: string | null
  uom: 'hour' | 'month' | 'unit'
  unit_rate: string | null
  rate_source: string | null
  price_list_item_id: string | null
  non_labor_usage_id: string | null
  exact_amount: string | null
  amount: string | null
  billable: boolean
  hold_reason: string | null
  invoice_id: string | null
  status: 'draft' | 'held' | 'invoiced' | 'void'
  trace_id: string | null
  run_id: string | null
  created_at: Date
}

type CurrentClass = {
  hourClass: string
  rawSeconds: DecimalValue
  billable: boolean
  unitRate: string | null
  rateSource: string | null
  priceListItemId: string | null
  billingTitleOverrideReason: string | null
  line: BillingLineDraft | null
}

type BilledClass = {
  seconds: DecimalValue
  amount: DecimalValue
  rates: string[]
}

type CorrectionClassification = BillingClassificationRow & {
  dayComputedAt: Date
}

export type DetectionComputation =
  | { kind: 'delta'; detection: CorrectionDetection }
  | { kind: 'zero' }
  | { kind: 'blocked'; reason: 'approval_incomplete' | 'classification_missing' | 'held' | 'no_rate' | 'invoice_missing' }

export type CorrectionDeltaLine = {
  hourClass: string
  quantitySeconds: number
  amount: string
  unitRate: string
  rateSource: string | null
  priceListItemId: string | null
  billingTitleId: string | null
  gradeId: string | null
  billingTitleOverrideReason: string | null
  original: SubjectLine | null
  current: BillingLineDraft | null
}

export type CorrectionDetection = {
  correctionId: string
  subject: SubjectLine
  anchor: SubjectLine
  originals: SubjectLine[]
  classification: CorrectionClassification
  deltas: CorrectionDeltaLine[]
  cause: BillingCorrectionRow['cause']
  current: Record<string, unknown>
  billed: Record<string, unknown>
  policy: CorrectionPolicy
  policySource: Record<string, unknown>
  basisRef: string
  approvalInstanceId: string
  approvedFingerprint: string
  liveInvoice: LiveInvoice
}

export type LiveInvoice = {
  id: string
  legal_entity_id: string
  status: 'draft' | 'issued' | 'credited' | 'superseded' | 'cancelled'
  commercial_contract_id: string
  work_package_id: string | null
  period: string
  tax_rate: string
  currency: string
  client_id: string
}

const CLASS_ORDER = ['regular', 'overtime', 'overtime_holiday', 'rest_pay', 'holiday_unworked']

function classRank(value: string): number {
  const index = CLASS_ORDER.indexOf(value)
  return index < 0 ? CLASS_ORDER.length : index
}

function sortClassLines(left: SubjectLine, right: SubjectLine): number {
  const rank = classRank(left.hour_class) - classRank(right.hour_class)
  if (rank !== 0) return rank
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

export async function lockAttendanceRecord(tx: Tx, recordId: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [recordId])
}

export async function tryLockAttendanceRecord(tx: Tx, recordId: string): Promise<boolean> {
  const { rows } = await tx.query<{ locked: boolean }>(
    'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
    [recordId],
  )
  return rows[0]?.locked === true
}

async function loadSubjectLines(tx: Tx, legalEntityId: string): Promise<SubjectLine[]> {
  const { rows } = await tx.query<SubjectLine>(
    `SELECT bl.id, bl.legal_entity_id, bl.source_kind, bl.attendance_record_id,
            bl.billing_classification_id, bl.person_id, bl.employment_contract_id,
            bl.entry_date::text AS entry_date, bl.period_of_work::text AS period_of_work,
            bl.work_package_id, bl.commercial_contract_id, cc.client_id, bl.department_id,
            ar.site_id, bl.billing_title_id, bl.billing_title_override_reason,
            bl.grade_id, bl.hour_class,
            bl.classification_source, bl.quantity_seconds, bl.quantity, bl.uom,
            bl.unit_rate, bl.rate_source, bl.price_list_item_id, bl.non_labor_usage_id,
            bl.exact_amount, bl.amount, bl.billable, bl.hold_reason, bl.invoice_id,
            bl.status, bl.trace_id, bl.run_id, bl.created_at
       FROM billing_line bl
       JOIN commercial_contract cc ON cc.id = bl.commercial_contract_id
       LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id
      WHERE bl.legal_entity_id = $1
        AND bl.source_kind = 'attendance'
        AND bl.attendance_record_id IS NOT NULL
        AND bl.adjusts_billing_line_id IS NULL
        AND bl.status = 'invoiced'
      ORDER BY bl.attendance_record_id, bl.hour_class, bl.id`,
    [legalEntityId],
  )
  return rows
}

async function loadOpenRecordIds(
  tx: Tx,
  recordIds: readonly string[],
  legalEntityId: string,
): Promise<Set<string>> {
  if (recordIds.length === 0) return new Set()
  const { rows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT bl.attendance_record_id
       FROM billing_correction bc
       JOIN billing_line bl ON bl.id = bc.original_billing_line_id
      WHERE bl.attendance_record_id = ANY($1::text[])
        AND bc.legal_entity_id = $2
        AND bc.status IN ('detected', 'awaiting_choice')`,
    [recordIds, legalEntityId],
  )
  return new Set(rows.map((row) => row.attendance_record_id))
}

async function loadBilled(
  tx: Tx,
  recordId: string,
  legalEntityId: string,
): Promise<Map<string, BilledClass>> {
  const { rows } = await tx.query<{
    hour_class: string
    quantity_seconds: string
    amount: string
    rates: string[] | null
  }>(
    `SELECT bl.hour_class,
            COALESCE(sum(quantity_seconds), 0)::text AS quantity_seconds,
            COALESCE(sum(amount), 0)::text AS amount,
            array_agg(DISTINCT unit_rate::text) FILTER (WHERE unit_rate IS NOT NULL) AS rates
       FROM billing_line bl
      WHERE bl.attendance_record_id = $1 AND bl.legal_entity_id = $2
        AND bl.status IN ('draft', 'invoiced')
        AND bl.billable
        AND bl.hold_reason IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM billing_correction manual_bc
           WHERE manual_bc.id = bl.billing_correction_id
             AND manual_bc.cause = 'manual'
        )
      GROUP BY bl.hour_class`,
    [recordId, legalEntityId],
  )
  return new Map(rows.map((row) => [row.hour_class, {
    seconds: new Dec(row.quantity_seconds),
    amount: new Dec(row.amount),
    rates: row.rates ?? [],
  }]))
}

async function loadClassification(tx: Tx, recordId: string, legalEntityId: string): Promise<CorrectionClassification | null> {
  const { rows } = await tx.query<{
    id: string
    legal_entity_id: string
    attendance_record_id: string
    employment_contract_id: string
    person_id: string
    entry_date: string
    source_code: string
    face: 'billing'
    actual_seconds: number
    regular_seconds: number
    overtime_seconds: number
    overtime_holiday_seconds: number
    held_overtime_seconds: number
    rule_set_id: string | null
    rule_set_version: number | null
    trace_id: string | null
    superseded_at: Date | null
    computed_at: Date
    day_computed_at: Date
  }>(
    `SELECT bc.id, bc.legal_entity_id, bc.attendance_record_id, bc.employment_contract_id,
            bc.person_id, bc.entry_date::text AS entry_date, bc.source_code, bc.face,
            bc.actual_seconds, bc.regular_seconds, bc.overtime_seconds,
            bc.overtime_holiday_seconds, bc.held_overtime_seconds, bc.rule_set_id,
            bc.rule_set_version, bc.trace_id, bc.superseded_at, bc.computed_at,
            dc.computed_at AS day_computed_at
       FROM billing_classification bc
       JOIN day_classification dc
         ON dc.attendance_record_id = bc.attendance_record_id
        AND dc.legal_entity_id = bc.legal_entity_id
      WHERE bc.attendance_record_id = $1
        AND bc.legal_entity_id = $2
        AND bc.superseded_at IS NULL
      LIMIT 1`,
    [recordId, legalEntityId],
  )
  const row = rows[0]
  if (!row) return null
  const { day_computed_at, ...classificationRow } = row
  const parsed = billingClassificationRowSchema.parse({
    ...classificationRow,
    superseded_at: row.superseded_at?.toISOString() ?? null,
    computed_at: row.computed_at.toISOString(),
  })
  return { ...parsed, dayComputedAt: day_computed_at }
}

async function loadPricingContext(
  tx: Tx,
  classification: BillingClassificationRow,
  fallback: SubjectLine,
): Promise<{
  billingTitleId: string
  gradeId: string | null
  departmentId: string | null
  workPackageId: string | null
}> {
  const { rows } = await tx.query<{
    billing_title_id: string | null
    job_title_id: string
    is_billing_title: boolean
    grade_id: string | null
    department_id: string | null
    work_package_id: string | null
  }>(
    `SELECT ec.billing_title_id, ec.job_title_id, jt.is_billing_title,
            ec.grade_id, ec.department_id, ec.work_package_id
       FROM employment_contract ec
       JOIN job_title jt ON jt.id = ec.job_title_id
      WHERE ec.id = $1 AND ec.legal_entity_id = $2
      LIMIT 1`,
    [classification.employment_contract_id, classification.legal_entity_id],
  )
  const row = rows[0]
  return {
    billingTitleId: row?.billing_title_id
      ?? (row?.is_billing_title ? row.job_title_id : null)
      ?? fallback.billing_title_id
      ?? '',
    gradeId: row?.grade_id ?? fallback.grade_id,
    departmentId: row?.department_id ?? fallback.department_id,
    workPackageId: row?.work_package_id ?? fallback.work_package_id,
  }
}

/**
 * The line's targeting subject. With a contract behind the line it is the shared runtime
 * builder's (`kernel/identity`'s `contractSubject`) at the line's own site, department and
 * work package, billed against the line's commercial contract — so client, commercial
 * contract and the tags live on the entry date all participate, as the completeness check
 * certifies. The line's billing grade stays authoritative (a billing grade may differ from
 * the contract's). A line with no contract (non-labour) keeps the vector its lineage carries.
 */
async function subjectForRule(
  tx: Tx,
  classification: BillingClassificationRow,
  subject: SubjectLine,
  legalEntityCode: string,
  clientId: string,
): Promise<TargetingSubject> {
  if (subject.employment_contract_id !== null) {
    const shared = await contractSubject(tx, {
      employmentContractId: subject.employment_contract_id,
      date: classification.entry_date,
      placement:
        subject.site_id !== null
          ? { siteId: subject.site_id, departmentId: subject.department_id, workPackageId: subject.work_package_id }
          : undefined,
      commercialContractId: subject.commercial_contract_id,
    })
    if (shared) {
      if (subject.grade_id === null) return shared
      return { ...shared, grade: subject.grade_id }
    }
  }
  return {
    legal_entity: legalEntityCode,
    client: clientId,
    commercial_contract: subject.commercial_contract_id,
    site: subject.site_id ?? undefined,
    department: subject.department_id ?? undefined,
    person_id: classification.person_id,
    grade: subject.grade_id ?? undefined,
    tags: [],
    date: classification.entry_date,
  }
}

// R-42: a correction keeps its original contract id, but policy follows its successor chain.
// The path guard also keeps a malformed cycle from recursing indefinitely.
const CONTRACT_LINEAGE_CTE = `WITH RECURSIVE contract_lineage AS (
  SELECT cc.id, cc.legal_entity_id, cc.client_id, cc.series_id, cc.valid_from, cc.valid_to,
         cc.correction_policy, ARRAY[cc.id]::text[] AS lineage_path
    FROM commercial_contract cc
   WHERE cc.id = $1 AND cc.legal_entity_id = $2
  UNION ALL
  SELECT successor.id, successor.legal_entity_id, successor.client_id, successor.series_id,
         successor.valid_from, successor.valid_to, successor.correction_policy,
         predecessor.lineage_path || successor.id
    FROM commercial_contract successor
    JOIN contract_lineage predecessor
      ON successor.supersedes_commercial_contract_id = predecessor.id
   WHERE successor.legal_entity_id = $2
     AND successor.client_id = predecessor.client_id
     AND successor.series_id = predecessor.series_id
     AND NOT successor.id = ANY(predecessor.lineage_path)
)`

type ContractPolicyVersion = {
  id: string
  correction_policy: CorrectionPolicy | null
  client_id: string
  legal_entity_code: string
}

/** The source contract's descendant that is live on a business date (R-42, R-25). */
async function contractVersionInForce(
  tx: Tx,
  sourceContractId: string,
  legalEntityId: string,
  on: string,
): Promise<ContractPolicyVersion | null> {
  const { rows } = await tx.query<ContractPolicyVersion>(
    `${CONTRACT_LINEAGE_CTE}
     SELECT lineage.id, lineage.correction_policy, lineage.client_id,
            le.code AS legal_entity_code
       FROM contract_lineage lineage
       JOIN legal_entity le ON le.id = lineage.legal_entity_id
      WHERE lineage.valid_from <= $3::date
        AND (lineage.valid_to IS NULL OR $3::date < lineage.valid_to)
      ORDER BY lineage.valid_from DESC, lineage.id
      LIMIT 1`,
    [sourceContractId, legalEntityId, on],
  )
  return rows[0] ?? null
}

async function resolvePolicy(
  tx: Tx,
  subject: SubjectLine,
  classification: BillingClassificationRow,
): Promise<{ policy: CorrectionPolicy; source: Record<string, unknown> }> {
  const detectionDate = today()
  const contract = await contractVersionInForce(
    tx,
    subject.commercial_contract_id,
    subject.legal_entity_id,
    detectionDate,
  )
  if (!contract) throw resourceNotFound('commercial contract', subject.commercial_contract_id)
  if (contract.correction_policy !== null) {
    return {
      policy: contract.correction_policy,
      source: { kind: 'commercial_contract', commercial_contract_id: contract.id },
    }
  }

  try {
    const ruleSubject = {
      ...(await subjectForRule(tx, classification, subject, contract.legal_entity_code, contract.client_id)),
      commercial_contract: contract.id,
      date: detectionDate,
    }
    const resolution = await createResolver().resolve(
      'correction_policy',
      ruleSubject,
      detectionDate,
    )
    const params = correctionPolicyParameters.parse(resolution.parameters)
    return {
      policy: params.policy,
      source: { kind: 'rule', rule_id: resolution.rule.id, step: resolution.step },
    }
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    return { policy: 'next_period_adjustment', source: { kind: 'DD-18', default: true } }
  }
}

async function loadLiveInvoice(
  tx: Tx,
  invoiceId: string,
  legalEntityId: string,
  forUpdate = false,
): Promise<LiveInvoice> {
  let currentId: string | null = invoiceId
  const seen = new Set<string>()
  while (currentId !== null) {
    if (seen.has(currentId)) throw new Error(`invoice supersession cycle at ${currentId}`)
    seen.add(currentId)
    const result: { rows: Array<LiveInvoice & { superseded_by_invoice_id: string | null }> } =
      await tx.query<LiveInvoice & { superseded_by_invoice_id: string | null }>(
      `SELECT i.id, i.legal_entity_id, i.status, i.commercial_contract_id,
              i.work_package_id, i.period, i.tax_rate, i.currency, i.client_id,
              i.superseded_by_invoice_id
         FROM invoice i
        WHERE i.id = $1 AND i.legal_entity_id = $2
        LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
      [currentId, legalEntityId],
      )
    const row: (LiveInvoice & { superseded_by_invoice_id: string | null }) | undefined = result.rows[0]
    if (!row) throw resourceNotFound('invoice', currentId)
    if (row.superseded_by_invoice_id === null) return row
    currentId = row.superseded_by_invoice_id
  }
  throw new Error(`invoice ${invoiceId} has no live successor`)
}

async function loadCurrentClasses(
  tx: Tx,
  classification: CorrectionClassification,
  subject: SubjectLine,
  context: Awaited<ReturnType<typeof loadPricingContext>>,
  originals: readonly SubjectLine[],
): Promise<{ classes: Map<string, CurrentClass>; held: boolean }> {
  const anchor = originals.toSorted(sortClassLines)[0] ?? subject
  const classOverrides = new Map<string, SubjectLine>()
  for (const hourClass of CLASS_ORDER) {
    const original = originals
      .filter((line) => line.hour_class === hourClass)
      .toSorted((left, right) => left.id.localeCompare(right.id))[0]
    classOverrides.set(
      hourClass,
      original?.billing_title_override_reason !== null && original !== undefined
        ? original
        : anchor,
    )
  }
  for (const original of originals) {
    if (!classOverrides.has(original.hour_class)) classOverrides.set(original.hour_class, original)
  }

  const overrideGroups = new Map<string, { source: SubjectLine; classes: Set<string> }>()
  for (const [hourClass, source] of classOverrides) {
    const key = `${source.billing_title_override_reason ?? ''}\u0000${source.billing_title_id ?? ''}`
    const group = overrideGroups.get(key) ?? { source, classes: new Set<string>() }
    group.classes.add(hourClass)
    overrideGroups.set(key, group)
  }

  const pricer = createLinePricer()
  const acceptedUnauthorisedItemId = acceptedUnauthorisedOvertimeItemId(
    (await loadLatestUnauthorisedOvertimeReviews(
      classification.legal_entity_id,
      [classification.attendance_record_id],
      tx,
    )).get(classification.attendance_record_id),
  )
  const drafts: BillingLineDraft[] = []
  for (const group of overrideGroups.values()) {
    const priced = await pricer.price(classification, {
      commercialContractId: subject.commercial_contract_id,
      personId: classification.person_id,
      employmentContractId: classification.employment_contract_id,
      billingTitleId: context.billingTitleId,
      gradeId: context.gradeId,
      workPackageId: context.workPackageId,
      departmentId: context.departmentId,
      periodOfWork: subject.period_of_work,
      priceListId: null,
      billingTitleOverrideId: group.source.billing_title_override_reason === null
        ? null
        : group.source.billing_title_id,
      billingTitleOverrideReason: group.source.billing_title_override_reason,
      acceptedUnauthorisedOvertimeItemId: acceptedUnauthorisedItemId,
    })
    drafts.push(...priced.filter((draft) => group.classes.has(draft.hour_class)))
  }
  const classes = new Map<string, CurrentClass>()
  let held = false
  for (const draft of drafts) {
    if (draft.hold_reason !== null) held = true
    const existing = classes.get(draft.hour_class)
    if (!existing) {
      classes.set(draft.hour_class, {
        hourClass: draft.hour_class,
        rawSeconds: new Dec(String(draft.quantity_seconds ?? 0)),
        billable: draft.billable,
        unitRate: draft.unit_rate,
        rateSource: draft.rate_source,
        priceListItemId: draft.price_list_item_id,
        billingTitleOverrideReason: classOverrides.get(draft.hour_class)?.billing_title_override_reason ?? null,
        line: draft,
      })
      continue
    }
    existing.rawSeconds = existing.rawSeconds.add(new Dec(String(draft.quantity_seconds ?? 0)))
    existing.billable = existing.billable && draft.billable
  }
  return { classes, held }
}

function currentAmount(current: CurrentClass | undefined): string {
  if (current === undefined || !current.billable || current.unitRate === null) return '0'
  return lineAmount({
    quantitySeconds: integerSeconds(current.rawSeconds),
    unitRate: current.unitRate,
  }).amount
}

function currentSeconds(current: CurrentClass | undefined): DecimalValue {
  if (current === undefined || !current.billable) return new Dec(0)
  return current.rawSeconds
}

function currentRate(current: CurrentClass | undefined): string | null {
  return current?.unitRate ?? null
}

function rateDiffers(current: string | null | undefined, billed: BilledClass | undefined): boolean {
  if (current === null || current === undefined || billed === undefined || billed.rates.length === 0) return false
  return billed.rates.some((rate) => !new Dec(current).eq(new Dec(rate)))
}

function buildBasis(
  current: Map<string, CurrentClass>,
  billed: Map<string, BilledClass>,
  existingCorrectionIds: readonly string[],
): string {
  const classes = [...new Set([...current.keys(), ...billed.keys()])].toSorted((a, b) => {
    const rank = classRank(a) - classRank(b)
    return rank === 0 ? a.localeCompare(b) : rank
  }).map((hourClass) => {
    const item = current.get(hourClass)
    return {
      hour_class: hourClass,
      seconds: item?.rawSeconds.toString() ?? '0',
      unit_rate: item?.unitRate === null || item?.unitRate === undefined
        ? null
        : new Dec(item.unitRate).toString(),
      billable: item?.billable ?? false,
    }
  })
  return createHash('sha256')
    .update(JSON.stringify({ classes, correction_line_ids: [...existingCorrectionIds].toSorted() }))
    .digest('hex')
}

async function correctionLineIds(tx: Tx, recordId: string, legalEntityId: string): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT bl.id
       FROM billing_line bl
      WHERE bl.attendance_record_id = $1 AND bl.legal_entity_id = $2
        AND bl.billing_correction_id IS NOT NULL
        AND bl.status <> 'void'
        AND NOT EXISTS (
          SELECT 1 FROM billing_correction manual_bc
           WHERE manual_bc.id = bl.billing_correction_id
             AND manual_bc.cause = 'manual'
        )
      ORDER BY bl.id`,
    [recordId, legalEntityId],
  )
  return rows.map((row) => row.id)
}

function deltaFor(
  hourClass: string,
  current: CurrentClass | undefined,
  billed: BilledClass | undefined,
  originals: readonly SubjectLine[],
): CorrectionDeltaLine | 'missing_rate' | null {
  const currentQ = currentSeconds(current)
  const billedQ = billed?.seconds ?? new Dec(0)
  const deltaQ = currentQ.sub(billedQ)
  const currentMoney = currentAmount(current)
  const billedMoney = billed?.amount.toString() ?? '0'
  const deltaMoney = money4(new Dec(currentMoney).sub(new Dec(billedMoney)))
  if (deltaQ.isZero() && new Dec(deltaMoney).isZero()) return null
  const original = originals
    .filter((line) => line.hour_class === hourClass)
    .toSorted((left, right) => left.id.localeCompare(right.id))[0] ?? null
  const unitRate = currentRate(current) ?? original?.unit_rate ?? billed?.rates.toSorted()[0] ?? null
  if (unitRate === null || unitRate === undefined) return 'missing_rate'
  return {
    hourClass,
    quantitySeconds: integerSeconds(deltaQ),
    amount: deltaMoney,
    unitRate: new Dec(unitRate).toString(),
    rateSource: current?.rateSource ?? original?.rate_source ?? null,
    priceListItemId: current?.priceListItemId ?? original?.price_list_item_id ?? null,
    billingTitleId: current?.line?.billing_title_id ?? original?.billing_title_id ?? null,
    gradeId: current?.line?.grade_id ?? original?.grade_id ?? null,
    billingTitleOverrideReason: (
      original?.billing_title_override_reason === null || original === null
        ? originals.toSorted(sortClassLines)[0]?.billing_title_override_reason
        : original.billing_title_override_reason
    ) ?? null,
    original,
    current: current?.line ?? null,
  }
}

function causeFor(
  anchor: SubjectLine,
  classification: CorrectionClassification,
  current: Map<string, CurrentClass>,
  billed: Map<string, BilledClass>,
): BillingCorrectionRow['cause'] {
  const classes = [...new Set([...current.keys(), ...billed.keys()])]
  const quantitiesAndBillabilityUnchanged = classes.length > 0
    && classes.every((hourClass) => {
      const currentLine = current.get(hourClass)
      const billedLine = billed.get(hourClass)
      return currentLine !== undefined
        && billedLine !== undefined
        && currentLine.rawSeconds.eq(billedLine.seconds)
        && currentLine.billable === !billedLine.seconds.isZero()
    })
  const rateOnly = quantitiesAndBillabilityUnchanged
    && classes.some((hourClass) => rateDiffers(current.get(hourClass)?.unitRate, billed.get(hourClass)))
  if (rateOnly) return 'rate_corrected'

  const billableOnly = classes.length > 0
    && classes.every((hourClass) => {
      const currentLine = current.get(hourClass)
      const billedLine = billed.get(hourClass)
      if (currentLine === undefined || billedLine === undefined) return false
      return currentLine.rawSeconds.eq(billedLine.seconds)
        && !rateDiffers(currentLine.unitRate, billedLine)
        && currentLine.billable !== !billedLine.seconds.isZero()
    })
  if (billableOnly) return 'billable_changed'

  if (classification.dayComputedAt.getTime() > anchor.created_at.getTime()) {
    return 'attendance_reopened'
  }
  return 'classification_changed'
}

function isRecordLevelError(error: DomainError): boolean {
  const details = error.details
  if ('actor_id' in details || 'legal_entity_id' in details && !('attendance_record_id' in details)) {
    return false
  }
  return [
    'attendance_record_id',
    'billing_line_id',
    'correction_id',
    'credit_note_id',
    'invoice_id',
  ].some((key) => key in details)
}

async function computeDetection(
  tx: Tx,
  originals: SubjectLine[],
  correctionId: string,
  approvalBasis?: AttendanceDayApproval,
): Promise<DetectionComputation> {
  const anchor = originals.toSorted(sortClassLines)[0]
  if (!anchor) return { kind: 'zero' }
  const legalEntityId = anchor.legal_entity_id
  const approval = approvalBasis ?? (await readAttendanceApprovals({
    tx,
    legalEntityId,
    attendanceRecordIds: [anchor.attendance_record_id],
  }))[0]
  if (approval?.approved !== true) return { kind: 'blocked', reason: 'approval_incomplete' }
  if (!approval.approval_instance_id || !approval.approved_fingerprint) {
    throw new Error(`approved attendance record ${anchor.attendance_record_id} has no approval basis`)
  }
  const classification = await loadClassification(tx, anchor.attendance_record_id, legalEntityId)
  if (!classification) return { kind: 'blocked', reason: 'classification_missing' }
  const context = await loadPricingContext(tx, classification, anchor)
  const { classes: current, held } = await loadCurrentClasses(tx, classification, anchor, context, originals)
  if (held) return { kind: 'blocked', reason: 'held' }
  const billed = await loadBilled(tx, anchor.attendance_record_id, legalEntityId)
  const allClasses = [...new Set([...current.keys(), ...billed.keys()])].toSorted((a, b) => {
    const rank = classRank(a) - classRank(b)
    return rank === 0 ? a.localeCompare(b) : rank
  })
  const deltaResults = allClasses
    .map((hourClass) => deltaFor(hourClass, current.get(hourClass), billed.get(hourClass), originals))
  if (deltaResults.some((line) => line === 'missing_rate')) {
    return { kind: 'blocked', reason: 'no_rate' }
  }
  const deltas = deltaResults.filter((line): line is CorrectionDeltaLine => line !== null && line !== 'missing_rate')
  if (deltas.length === 0) return { kind: 'zero' }
  if (anchor.invoice_id === null) return { kind: 'blocked', reason: 'invoice_missing' }
  const liveInvoice = await loadLiveInvoice(tx, anchor.invoice_id, legalEntityId)
  const { policy, source } = await resolvePolicy(tx, anchor, classification)
  const existingCorrectionLines = await correctionLineIds(tx, anchor.attendance_record_id, legalEntityId)
  const basis = buildBasis(current, billed, existingCorrectionLines)
  const currentValue = Object.fromEntries(allClasses.map((hourClass) => {
    const value = current.get(hourClass)
    return [hourClass, {
      seconds: value?.rawSeconds.toString() ?? '0',
      unit_rate: value?.unitRate === null || value?.unitRate === undefined
        ? null
        : new Dec(value.unitRate).toString(),
      billable: value?.billable ?? false,
    }]
  }))
  const billedValue = Object.fromEntries(allClasses.map((hourClass) => {
    const value = billed.get(hourClass)
    return [hourClass, {
      seconds: value?.seconds.toString() ?? '0',
      amount: value?.amount.toString() ?? '0',
      rates: value?.rates ?? [],
    }]
  }))
  const cause = causeFor(anchor, classification, current, billed)
  return {
    kind: 'delta',
    detection: {
      correctionId,
      subject: anchor,
      anchor,
      originals,
      classification,
      deltas,
      cause,
      current: currentValue,
      billed: billedValue,
      policy,
      policySource: source,
      basisRef: basis,
      approvalInstanceId: approval.approval_instance_id,
      approvedFingerprint: approval.approved_fingerprint,
      liveInvoice,
    },
  }
}

async function detectSubject(
  tx: Tx,
  originals: SubjectLine[],
  ctx: CorrectionWriteContext,
  approvalBasis?: AttendanceDayApproval,
): Promise<CorrectionDetection | null> {
  const correctionId = ulid()
  const computation = await computeDetection(tx, originals, correctionId, approvalBasis)
  if (computation.kind !== 'delta') return null
  const detection = computation.detection

  const liveInvoice = await loadLiveInvoice(
    tx,
    detection.anchor.invoice_id!,
    detection.anchor.legal_entity_id,
    true,
  )
  detection.liveInvoice = liveInvoice

  const { rows: existing } = await tx.query<{ id: string }>(
    `SELECT id FROM billing_correction
      WHERE original_billing_line_id = $1 AND basis_ref = $2
        AND legal_entity_id = $3 AND status <> 'void'
      LIMIT 1`,
    [detection.anchor.id, detection.basisRef, detection.anchor.legal_entity_id],
  )
  if (existing[0]) return null

  const reasonCodeId = await ensureCorrectionReason(tx, detection.anchor.legal_entity_id)
  const ledgerEntryId = await createAppliedLedgerEntry({
    tx,
    ctx,
    legalEntityId: detection.anchor.legal_entity_id,
    correctionId,
    attendanceRecordId: detection.anchor.attendance_record_id,
    current: detection.current,
    billed: detection.billed,
    // Client choice records the detection override for audit, but its monetary
    // effect is not committed until the owner chooses a route and recomputes Δ.
    moneyEffect: detection.policy === 'client_choice' && detection.liveInvoice.status !== 'draft'
      ? null
      : moneySum(detection.deltas.map((line) => line.amount)),
    reasonCodeId,
  })
  await tx.query(
    `INSERT INTO billing_correction
       (id, legal_entity_id, commercial_contract_id, work_package_id, period_of_work,
        original_billing_line_id, basis_ref, cause, source_ref, policy_applied,
        exception_ledger_entry_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
    [
      correctionId,
      detection.anchor.legal_entity_id,
      detection.liveInvoice.commercial_contract_id,
      detection.liveInvoice.work_package_id,
      detection.anchor.period_of_work,
      detection.anchor.id,
      detection.basisRef,
      detection.cause,
      JSON.stringify({
        attendance_record_id: detection.anchor.attendance_record_id,
        billing_classification_id: detection.classification.id,
        policy: detection.policySource,
      }),
      detection.policy,
      ledgerEntryId,
    ],
  )
  return detection
}

async function createCorrectionLine(
  tx: Tx,
  detection: CorrectionDetection,
  correctionId: string,
  line: CorrectionDeltaLine,
  invoiceId: string | null,
  creditNoteId: string | null,
): Promise<string> {
  const id = ulid()
  const original = line.original ?? detection.anchor
  await tx.query(
    `INSERT INTO billing_line
       (id, legal_entity_id, source_kind, attendance_record_id, billing_classification_id,
        person_id, employment_contract_id, entry_date, period_of_work, work_package_id,
        commercial_contract_id, department_id, billing_title_id, grade_id, hour_class,
        classification_source, quantity_seconds, quantity, uom, unit_rate, rate_source,
        price_list_item_id, exact_amount, amount, billable, hold_reason, invoice_id,
        adjusts_billing_line_id, credit_note_id, status, trace_id, run_id, billing_correction_id,
        billing_title_override_reason, approval_instance_id, approved_fingerprint)
     VALUES ($1, $2, 'adjustment', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14, $15, $16, NULL, 'hour', $17, $18, $19, $20, $21, true, NULL, $22,
             $23, $24, 'draft', $25, $26, $27, $28, $29, $30)`,
    [
      id,
      detection.anchor.legal_entity_id,
      detection.anchor.attendance_record_id,
      detection.classification.id,
      detection.classification.person_id,
      detection.classification.employment_contract_id,
      detection.classification.entry_date,
      detection.anchor.period_of_work,
      original.work_package_id,
      detection.liveInvoice.commercial_contract_id,
      original.department_id,
      line.billingTitleId,
      line.gradeId,
      line.hourClass,
      detection.classification.source_code,
      line.quantitySeconds,
      line.unitRate,
      line.rateSource,
      line.priceListItemId,
      line.amount,
      line.amount,
      invoiceId,
      line.original?.id ?? original.id,
      creditNoteId,
      detection.classification.trace_id,
      original.run_id,
      correctionId,
      line.billingTitleOverrideReason,
      detection.approvalInstanceId,
      detection.approvedFingerprint,
    ],
  )
  return id
}

async function insertCreditNoteLine(
  tx: Tx,
  lineId: string,
  detection: CorrectionDetection,
  line: CorrectionDeltaLine,
  creditNoteId: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO credit_note_line
       (id, legal_entity_id, credit_note_id, billing_line_id, billing_title_id, hour_class,
        quantity_seconds, quantity, uom, unit_rate, amount, period_of_work)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 'hour', $8, $9, $10)`,
    [
      ulid(),
      detection.anchor.legal_entity_id,
      creditNoteId,
      lineId,
      line.billingTitleId,
      line.hourClass,
      line.quantitySeconds,
      line.unitRate,
      line.amount,
      detection.anchor.period_of_work,
    ],
  )
}

async function ensureCorrectionCreditNote(
  tx: Tx,
  detection: CorrectionDetection,
  ctx: CorrectionWriteContext,
  reasonCodeId: string,
): Promise<string> {
  await tx.query(
    'SELECT id FROM invoice WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE',
    [detection.liveInvoice.id, detection.anchor.legal_entity_id],
  )
  const { rows } = await tx.query<{ id: string }>(
    `SELECT cn.id
       FROM credit_note cn
      WHERE cn.invoice_id = $1 AND cn.legal_entity_id = $2
        AND cn.purpose = 'correction' AND cn.status = 'draft'
      ORDER BY cn.prepared_at, cn.id
      LIMIT 1
      FOR UPDATE`,
    [detection.liveInvoice.id, detection.anchor.legal_entity_id],
  )
  const existing = rows[0]
  if (existing) return existing.id
  const id = ulid()
  await tx.query(
    `INSERT INTO credit_note
       (id, legal_entity_id, invoice_id, status, purpose, reason_code_id, prepared_by,
        total, tax, currency, grand_total)
     VALUES ($1, $2, $3, 'draft', 'correction', $4, $5, 0, 0, $6, 0)`,
    [
      id,
      detection.anchor.legal_entity_id,
      detection.liveInvoice.id,
      reasonCodeId,
      ctx.actorId,
      detection.liveInvoice.currency,
    ],
  )
  return id
}

async function nextPeriodDraft(tx: Tx, detection: CorrectionDetection): Promise<string | null> {
  // R-27 still chooses the earliest draft month after the work month. R-42 resolves that
  // month against the contract lineage, then selects the draft belonging to that version.
  const { rows: periods } = await tx.query<{ period: string }>(
    `${CONTRACT_LINEAGE_CTE}
     SELECT i.period::text AS period
       FROM invoice i
       JOIN contract_lineage lineage ON lineage.id = i.commercial_contract_id
      WHERE i.legal_entity_id = $2
        AND i.work_package_id IS NOT DISTINCT FROM $3::text
        AND i.period > $4
        AND i.status = 'draft'
      ORDER BY i.period, i.id
      LIMIT 1
      FOR UPDATE OF i`,
    [
      detection.liveInvoice.commercial_contract_id,
      detection.anchor.legal_entity_id,
      detection.liveInvoice.work_package_id,
      detection.anchor.period_of_work,
    ],
  )
  const targetPeriod = periods[0]?.period
  if (!targetPeriod) return null

  const contract = await contractVersionInForce(
    tx,
    detection.liveInvoice.commercial_contract_id,
    detection.anchor.legal_entity_id,
    `${targetPeriod}-01`,
  )
  if (!contract) return null

  const { rows: drafts } = await tx.query<{ id: string }>(
    `SELECT i.id
       FROM invoice i
      WHERE i.legal_entity_id = $1
        AND i.commercial_contract_id = $2
        AND i.work_package_id IS NOT DISTINCT FROM $3::text
        AND i.period = $4
        AND i.status = 'draft'
      ORDER BY i.id
      LIMIT 1
      FOR UPDATE`,
    [
      detection.anchor.legal_entity_id,
      contract.id,
      detection.liveInvoice.work_package_id,
      targetPeriod,
    ],
  )
  return drafts[0]?.id ?? null
}

async function queueChoice(
  tx: Tx,
  detection: CorrectionDetection,
  correctionId: string,
): Promise<void> {
  const owners = await commercialOwnersOf(tx, detection.liveInvoice.client_id, today())
  const owner = owners[0] ?? null
  await tx.query(
    `INSERT INTO review_queue_item
       (id, legal_entity_id, kind, subject_ref, evidence, person_id, site_id,
        department_id, period, severity, blocks_close, assigned_to, assigned_at)
     VALUES ($1, $2, 'billing_correction_choice', $3::jsonb, $4::jsonb, $5, $6, $7,
             $8, 'normal', false, $9::text, CASE WHEN $9::text IS NULL THEN NULL ELSE now() END)
     ON CONFLICT (legal_entity_id, kind, subject_key) WHERE status <> 'resolved' DO NOTHING`,
    [
      ulid(),
      detection.anchor.legal_entity_id,
      JSON.stringify({
        billing_correction_id: correctionId,
        commercial_contract_id: detection.liveInvoice.commercial_contract_id,
        work_package_id: detection.liveInvoice.work_package_id,
        period_of_work: detection.anchor.period_of_work,
      }),
      JSON.stringify({
        attendance_record_id: detection.anchor.attendance_record_id,
        current: detection.current,
        billed: detection.billed,
      }),
      detection.anchor.person_id,
      detection.anchor.site_id,
      detection.anchor.department_id,
      detection.anchor.period_of_work,
      owner,
    ],
  )
}

export async function routeCorrection(
  tx: Tx,
  detection: CorrectionDetection,
  policy: CorrectionPolicy,
  ctx: CorrectionWriteContext,
): Promise<CorrectionDbRow> {
  const legalEntityId = detection.anchor.legal_entity_id
  const live = await loadLiveInvoice(tx, detection.anchor.invoice_id!, legalEntityId, true)
  detection.liveInvoice = live
  if (live.status !== 'draft' && policy === 'client_choice') {
    await tx.query(
      `UPDATE billing_correction
          SET status = 'awaiting_choice', policy_applied = 'client_choice'
        WHERE id = $1 AND legal_entity_id = $2`,
      [detection.correctionId, legalEntityId],
    )
    await queueChoice(tx, detection, detection.correctionId)
    return loadCorrection(tx, detection.correctionId, legalEntityId, true)
  }

  let targetInvoiceId: string | null = null
  let targetCreditNoteId: string | null = null
  let creditNoteId: string | null = null
  if (live.status === 'draft') {
    targetInvoiceId = live.id
  } else if (policy === 'credit_note') {
    const reasonCodeId = await ensureCorrectionReason(tx, legalEntityId)
    creditNoteId = await ensureCorrectionCreditNote(tx, detection, ctx, reasonCodeId)
    targetCreditNoteId = creditNoteId
  } else {
    targetInvoiceId = await nextPeriodDraft(tx, detection)
  }

  let firstLineId: string | null = null
  for (const line of detection.deltas.toSorted((left, right) => {
    const rank = classRank(left.hourClass) - classRank(right.hourClass)
    return rank === 0 ? left.hourClass.localeCompare(right.hourClass) : rank
  })) {
    const lineId = await createCorrectionLine(
      tx,
      detection,
      detection.correctionId,
      line,
      targetInvoiceId,
      creditNoteId,
    )
    firstLineId ??= lineId
    if (creditNoteId !== null) await insertCreditNoteLine(tx, lineId, detection, line, creditNoteId)
  }

  await tx.query(
    `UPDATE billing_correction
        SET adjusting_billing_line_id = $2, target_credit_note_id = $3,
            target_invoice_id = $4, policy_applied = $5, status = 'routed',
            decided_by = $6, decided_at = now()
      WHERE id = $1 AND legal_entity_id = $7`,
    [detection.correctionId, firstLineId, targetCreditNoteId, targetInvoiceId, policy, ctx.actorId, legalEntityId],
  )

  if (creditNoteId !== null) {
    const { rows } = await tx.query<{ tax_rate: string }>(
      'SELECT tax_rate FROM invoice WHERE id = $1 AND legal_entity_id = $2',
      [live.id, legalEntityId],
    )
    const { updateCreditNoteTotals } = await import('./support.js')
    await updateCreditNoteTotals(tx, creditNoteId, legalEntityId, rows[0]?.tax_rate ?? live.tax_rate)
  }
  if (targetInvoiceId !== null) {
    await createInvoiceService().regenerate(targetInvoiceId, ctx)
  }
  return loadCorrection(tx, detection.correctionId, legalEntityId, true)
}

export async function loadCorrection(
  tx: Pick<Tx, 'query'>,
  correctionId: string,
  legalEntityId?: string,
  forUpdate = false,
): Promise<CorrectionDbRow> {
  const values: unknown[] = [correctionId]
  const entity = legalEntityId === undefined ? '' : ' AND bc.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const lock = forUpdate ? ' FOR UPDATE' : ''
  const { rows } = await tx.query<CorrectionDbRow>(
    `SELECT bc.* FROM billing_correction bc WHERE bc.id = $1${entity}${lock}`,
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('billing correction', correctionId)
  return row
}

export async function recomputeCorrection(
  tx: Tx,
  correction: CorrectionDbRow,
): Promise<DetectionComputation> {
  const entity = correction.legal_entity_id
  const { rows: originalRows } = await tx.query<{ attendance_record_id: string }>(
    'SELECT attendance_record_id FROM billing_line WHERE id = $1 AND legal_entity_id = $2',
    [correction.original_billing_line_id, entity],
  )
  const original = originalRows[0]
  if (!original) throw resourceNotFound('billing line', correction.original_billing_line_id)
  const all = await tx.query<SubjectLine>(
    `SELECT bl.id, bl.legal_entity_id, bl.source_kind, bl.attendance_record_id,
            bl.billing_classification_id, bl.person_id, bl.employment_contract_id,
            bl.entry_date::text AS entry_date, bl.period_of_work::text AS period_of_work,
            bl.work_package_id, bl.commercial_contract_id, cc.client_id, bl.department_id,
            ar.site_id, bl.billing_title_id, bl.billing_title_override_reason,
            bl.grade_id, bl.hour_class,
            bl.classification_source, bl.quantity_seconds, bl.quantity, bl.uom,
            bl.unit_rate, bl.rate_source, bl.price_list_item_id, bl.non_labor_usage_id,
            bl.exact_amount, bl.amount, bl.billable, bl.hold_reason, bl.invoice_id,
            bl.status, bl.trace_id, bl.run_id, bl.created_at
       FROM billing_line bl
       JOIN commercial_contract cc ON cc.id = bl.commercial_contract_id
       LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id
      WHERE bl.attendance_record_id = $1
        AND bl.source_kind = 'attendance'
        AND bl.adjusts_billing_line_id IS NULL
        AND bl.status = 'invoiced'
        AND bl.legal_entity_id = $2
      ORDER BY bl.hour_class, bl.id`,
    [original.attendance_record_id, entity],
  )
  if (all.rows.length === 0) throw resourceNotFound('billing line', correction.original_billing_line_id)
  return computeDetection(tx, all.rows, correction.id)
}

export class PgCorrectionDetector implements CorrectionDetector {
  async detect(ctx: WriteContext, options: CorrectionDetectionOptions = {}): Promise<CorrectionDetectionResult> {
    const ownsTransaction = currentTx() === undefined
    let deadlockAttempt = 0
    while (true) {
      try {
        return await inTransaction(async (tx) => {
      const writeCtx = ctx as CorrectionWriteContext
      const legalEntityId = await resolveCallerLegalEntity(tx, writeCtx)
      const scopedCtx: CorrectionWriteContext = { ...writeCtx, legalEntityId }
      const subjects = await loadSubjectLines(tx, legalEntityId)
      const selectedRecordIds = options.attendanceRecordIds === undefined
        ? null
        : new Set(options.attendanceRecordIds)
      const selectedSubjects = selectedRecordIds === null
        ? subjects
        : subjects.filter((subject) => selectedRecordIds.has(subject.attendance_record_id))
      const grouped = new Map<string, SubjectLine[]>()
      for (const subject of selectedSubjects) {
        const group = grouped.get(subject.attendance_record_id) ?? []
        group.push(subject)
        grouped.set(subject.attendance_record_id, group)
      }
      const correctionIds: string[] = []
      const blockedRecordIds: string[] = []
      const skippedRecordIds: string[] = []
      const openRecordIds = await loadOpenRecordIds(tx, [...grouped.keys()], legalEntityId)
      const approvalRows = await readAttendanceApprovals({
        tx,
        legalEntityId,
        attendanceRecordIds: [...grouped.keys()],
      })
      const approvalByRecordId = new Map(approvalRows.map((row) => [row.attendance_record_id, row]))
      for (const recordId of [...grouped.keys()].toSorted()) {
        const originals = grouped.get(recordId) ?? []
        const ordered = originals.toSorted(sortClassLines)
        if (!ordered[0]) continue
        if (openRecordIds.has(recordId)) continue
        while (true) {
          await tx.query('SAVEPOINT billing_correction_record')
          try {
            if (!await tryLockAttendanceRecord(tx, recordId)) {
              skippedRecordIds.push(recordId)
              await tx.query('RELEASE SAVEPOINT billing_correction_record')
              break
            }
            const open = await loadOpenRecordIds(tx, [recordId], legalEntityId)
            if (open.has(recordId)) {
              await tx.query('RELEASE SAVEPOINT billing_correction_record')
              break
            }
            const detection = await detectSubject(tx, ordered, scopedCtx, approvalByRecordId.get(recordId))
            if (detection) {
              const routed = detection.policy === 'client_choice'
                ? await routeCorrection(tx, detection, 'client_choice', scopedCtx)
                : await routeCorrection(tx, detection, detection.policy, scopedCtx)
              correctionIds.push(routed.id)
            }
            await tx.query('RELEASE SAVEPOINT billing_correction_record')
            break
          } catch (error) {
            const dbError = error as { code?: string; constraint?: string }
            // PostgreSQL aborts the entire transaction on a deadlock, so a savepoint
            // cannot make that connection usable again. The outer retry replays the
            // scan on a fresh transaction; the correction-once constraint makes the
            // records already completed in the first attempt idempotent.
            if (dbError.code === '40P01') throw error
            await tx.query('ROLLBACK TO SAVEPOINT billing_correction_record').catch(() => {})
            await tx.query('RELEASE SAVEPOINT billing_correction_record').catch(() => {})
            if (dbError.code === '23505' && dbError.constraint === 'billing_correction_once') break
            if (error instanceof DomainError && isRecordLevelError(error)) {
              blockedRecordIds.push(recordId)
              break
            }
            throw error
          }
        }
      }
      return {
        correction_ids: correctionIds,
        blocked_record_ids: blockedRecordIds,
        blocked_count: blockedRecordIds.length,
        skipped_record_ids: skippedRecordIds,
        skipped_count: skippedRecordIds.length,
      }
        })
      } catch (error) {
        const dbError = error as { code?: string }
        if (ownsTransaction && dbError.code === '40P01' && deadlockAttempt === 0) {
          deadlockAttempt += 1
          continue
        }
        throw error
      }
    }
  }
}

export function createCorrectionDetectorImpl(): CorrectionDetector {
  return new PgCorrectionDetector()
}
