import {
  NoRuleResolves,
  billingRecognitionParameters,
  classificationSourceParameters,
  type BillingClassificationRow,
  type ResolutionTraceStep,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { contractSubject } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx, type Tx } from '../../../platform/db/tx.js'
import { lineAmount } from '../amounts.js'
import type {
  BillingLineDraft,
  LinePricer,
  LinePricerContext,
  RateResolution,
  RateResolver,
} from '../index.js'
import { createRateResolverImpl } from './rate-resolver.js'

type Queryable = Pick<pg.Pool, 'query'>

type DayRow = {
  roster_day_kind: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  holiday_seconds: number
  rest_day_seconds: number
}

type AttendanceRow = {
  billable: boolean
}

type HolidayRow = {
  id: string
  billing_treatment: 'as_worked' | 'as_holiday' | 'not_billed' | null
}

type RuleSubjectRow = {
  employment_contract_id: string
  legal_entity: string
  client: string | null
  commercial_contract: string
  site: string | null
  department: string | null
  contract_type: string | null
  attendance_type: string | null
  job_title: string | null
  grade: string | null
  person_id: string
}

type HolidayTreatment = {
  hourClass: 'overtime' | 'overtime_holiday'
  billable: boolean
  traceSteps: ResolutionTraceStep[]
}

type DayDetails = {
  rosterDayKind: DayRow['roster_day_kind'] | null
  holidaySeconds: number
  restDaySeconds: number
  billable: boolean
  holidayTreatment: HolidayTreatment | null
  classificationSourceTraceSteps: ResolutionTraceStep[]
}

type Bucket = {
  hourClass: BillingLineDraft['hour_class']
  seconds: number
  holdReason: 'unauthorised_overtime' | 'roster_unassigned' | null
  billable: boolean
  label: string
  traceSteps?: ResolutionTraceStep[]
}

type BillingRunReadCaches = {
  holidays: Map<string, Promise<HolidayRow | undefined>>
  ruleSubjects: Map<string, Promise<RuleSubjectRow | undefined>>
  targetingSubjects: Map<string, Promise<TargetingSubject | undefined>>
}

function readCachesForCurrentTransaction(
  cachesByTransaction: WeakMap<Tx, BillingRunReadCaches>,
): BillingRunReadCaches | undefined {
  const tx = currentTx()
  if (!tx) return undefined
  let caches = cachesByTransaction.get(tx)
  if (!caches) {
    caches = { holidays: new Map(), ruleSubjects: new Map(), targetingSubjects: new Map() }
    cachesByTransaction.set(tx, caches)
  }
  return caches
}

function memoizedRead<T>(
  cache: Map<string, Promise<T | undefined>> | undefined,
  key: string,
  read: () => Promise<T | undefined>,
): Promise<T | undefined> {
  if (!cache) return read()
  const existing = cache.get(key)
  if (existing) return existing
  const pending = read()
  cache.set(key, pending)
  void pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key)
  })
  return pending
}

function treatmentOf(bucket: Bucket): string {
  return `${bucket.hourClass}/${bucket.holdReason ?? 'none'}/${bucket.billable ? 'billable' : 'not_billed'}`
}

/** A billing row cannot represent two meanings under the same one-price key. */
export class BillingBucketConflictError extends Error {
  readonly recordId: string

  constructor(recordId: string, first: Bucket, second: Bucket) {
    super(
      `billing bucket treatment conflict for attendance_record ${recordId}: ` +
        `${treatmentOf(first)} versus ${treatmentOf(second)}`,
    )
    this.name = 'BillingBucketConflictError'
    this.recordId = recordId
  }
}

function queryable(): Queryable {
  return currentTx() ?? appPool()
}

function traceInput(
  classification: BillingClassificationRow,
  label: string,
  seconds: number,
  expr: string,
): ResolutionTraceStep {
  return {
    kind: 'input',
    label,
    from: `billing_classification:${classification.id}`,
    value: String(seconds),
    unit: 'seconds',
    expr,
  }
}

function overrideTrace(context: LinePricerContext): ResolutionTraceStep[] {
  if (context.billingTitleOverrideId === null) return []
  return [
    {
      kind: 'override',
      label: 'billing title override',
      from: `billing_title:${context.billingTitleOverrideId}`,
      value: context.billingTitleOverrideId,
      ...(context.billingTitleOverrideReason === null
        ? {}
        : { expr: context.billingTitleOverrideReason }),
    },
  ]
}

function isPriced(rate: RateResolution): rate is Extract<RateResolution, { unit_rate: string }> {
  return 'unit_rate' in rate
}

function takeSeconds(remaining: number, available: number): number {
  return remaining < available ? remaining : available
}

async function dayRow(
  classification: BillingClassificationRow,
  context: LinePricerContext,
): Promise<DayRow | undefined> {
  const { rows } = await queryable().query<DayRow>(
    `SELECT dc.roster_day_kind, dc.holiday_seconds, dc.rest_day_seconds
       FROM commercial_contract cc
       JOIN day_classification dc
         ON dc.legal_entity_id = cc.legal_entity_id
       AND dc.attendance_record_id = $2
        AND dc.employment_contract_id = $3
        AND dc.person_id = $4
        AND dc.entry_date = $5::date
      WHERE cc.id = $1
        AND cc.legal_entity_id = $6
      ORDER BY dc.computed_at DESC, dc.id DESC
      LIMIT 1`,
    [
      context.commercialContractId,
      classification.attendance_record_id,
      context.employmentContractId,
      context.personId,
      classification.entry_date,
      classification.legal_entity_id,
    ],
  )
  return rows[0]
}

async function attendanceRow(
  classification: BillingClassificationRow,
  context: LinePricerContext,
): Promise<AttendanceRow | undefined> {
  const { rows } = await queryable().query<AttendanceRow>(
    `SELECT ar.billable
       FROM commercial_contract cc
       JOIN attendance_record ar
         ON ar.id = $2
        AND ar.legal_entity_id = cc.legal_entity_id
        AND ar.employment_contract_id = $3
        AND ar.person_id = $4
        AND ar.entry_date = $5::date
      WHERE cc.id = $1
        AND cc.legal_entity_id = $6
      LIMIT 1`,
    [
      context.commercialContractId,
      classification.attendance_record_id,
      context.employmentContractId,
      context.personId,
      classification.entry_date,
      classification.legal_entity_id,
    ],
  )
  return rows[0]
}

async function holidayRow(
  context: LinePricerContext,
  entryDate: string,
  readCaches: BillingRunReadCaches | undefined,
): Promise<HolidayRow | undefined> {
  const key = JSON.stringify([context.commercialContractId, entryDate])
  return memoizedRead(readCaches?.holidays, key, async () => {
    const { rows } = await queryable().query<HolidayRow>(
      `SELECT h.id, chr.billing_treatment
         FROM commercial_contract cc
         JOIN holiday_calendar hc ON hc.legal_entity_id = cc.legal_entity_id
         JOIN holiday h
           ON h.calendar_id = hc.id
          AND h.date = $2::date
          AND h.archived_at IS NULL
         LEFT JOIN client_holiday_recognition chr
           ON chr.commercial_contract_id = cc.id
          AND chr.holiday_id = h.id
        WHERE cc.id = $1
        ORDER BY h.id
        LIMIT 1`,
      [context.commercialContractId, entryDate],
    )
    return rows[0]
  })
}

async function ruleSubject(
  context: LinePricerContext,
  readCaches: BillingRunReadCaches | undefined,
): Promise<RuleSubjectRow | undefined> {
  const key = JSON.stringify([
    context.commercialContractId,
    context.employmentContractId,
    context.personId,
  ])
  return memoizedRead(readCaches?.ruleSubjects, key, async () => {
    const { rows } = await queryable().query<RuleSubjectRow>(
      `SELECT ec.id AS employment_contract_id,
              le.code AS legal_entity,
              cc.client_id AS client,
              cc.id AS commercial_contract,
              ec.site_id AS site,
              ec.department_id AS department,
              ec.contract_type_id AS contract_type,
              ec.attendance_type,
              ec.job_title_id AS job_title,
              ec.grade_id AS grade,
              ec.person_id
         FROM commercial_contract cc
         JOIN legal_entity le ON le.id = cc.legal_entity_id
         JOIN employment_contract ec
           ON ec.id = $2
          AND ec.legal_entity_id = cc.legal_entity_id
          AND ec.person_id = $3
        WHERE cc.id = $1
        LIMIT 1`,
      [context.commercialContractId, context.employmentContractId, context.personId],
    )
    return rows[0]
  })
}

function defaultRecognition(): HolidayTreatment {
  return {
    hourClass: 'overtime_holiday',
    billable: true,
    traceSteps: [
      {
        kind: 'parameter',
        label: 'billing_recognition',
        from: 'DD-8',
        value: 'recognised',
      },
    ],
  }
}

/**
 * The shared runtime builder (`kernel/identity`'s `contractSubject`): the contract's own
 * placement and the commercial contract the line bills against (which also decides the
 * client). Tags live on the entry date are included — the
 * hand-built vector passed `tags: []`, so a tag-targeted billing rule never won here.
 */
async function subjectFor(
  row: RuleSubjectRow,
  entryDate: string,
  readCaches: BillingRunReadCaches | undefined,
): Promise<TargetingSubject> {
  const key = JSON.stringify([row.employment_contract_id, row.commercial_contract, entryDate])
  const subject = await memoizedRead(readCaches?.targetingSubjects, key, () =>
    contractSubject(queryable(), {
      employmentContractId: row.employment_contract_id,
      date: entryDate,
      commercialContractId: row.commercial_contract,
    }),
  )
  if (!subject) throw new Error(`line pricer: no targeting subject for contract ${row.employment_contract_id}`)
  return subject
}

type ClassificationSourceDecision = {
  forceOvertimeHoliday: boolean
  traceSteps: ResolutionTraceStep[]
}

async function classificationSourceDecision(
  subjectRow: RuleSubjectRow | undefined,
  entryDate: string,
  readCaches: BillingRunReadCaches | undefined,
): Promise<ClassificationSourceDecision> {
  if (subjectRow === undefined) return { forceOvertimeHoliday: false, traceSteps: [] }

  try {
    const resolution = await createResolver().resolve(
      'classification_source',
      await subjectFor(subjectRow, entryDate, readCaches),
      entryDate,
    )
    const params = classificationSourceParameters.parse(resolution.parameters)
    const weekday = new Date(`${entryDate}T00:00:00Z`).getUTCDay()
    const isoWeekday = weekday === 0 ? 7 : weekday
    const dateOverride = params.date_overrides.find((override) => override.date === entryDate)
    const weekdayMatch = params.weekday_as_holiday.includes(isoWeekday)
    if (!dateOverride && !weekdayMatch) {
      return { forceOvertimeHoliday: false, traceSteps: [] }
    }

    const reason = dateOverride
      ? `date_overrides:${dateOverride.hour_class}`
      : `weekday_as_holiday:${isoWeekday}`
    return {
      forceOvertimeHoliday: true,
      traceSteps: [
        resolution.step,
        {
          kind: 'parameter',
          label: 'classification source holiday class',
          from: `rule:${resolution.rule.id}`,
          value: 'overtime_holiday',
          expr: reason,
        },
      ],
    }
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    return { forceOvertimeHoliday: false, traceSteps: [] }
  }
}

async function missingRecognitionTreatment(
  subjectRow: RuleSubjectRow | undefined,
  entryDate: string,
  readCaches: BillingRunReadCaches | undefined,
): Promise<HolidayTreatment> {
  if (subjectRow === undefined) return defaultRecognition()

  try {
    const resolution = await createResolver().resolve(
      'billing_recognition',
      await subjectFor(subjectRow, entryDate, readCaches),
      entryDate,
    )
    const params = billingRecognitionParameters.parse(resolution.parameters)
    if (params.public_holiday === 'not_recognised') {
      return { hourClass: 'overtime', billable: true, traceSteps: [resolution.step] }
    }
    if (params.public_holiday === 'special' && params.work_class === 'overtime') {
      return { hourClass: 'overtime', billable: true, traceSteps: [resolution.step] }
    }
    return { hourClass: 'overtime_holiday', billable: true, traceSteps: [resolution.step] }
  } catch (error) {
    if (!(error instanceof NoRuleResolves)) throw error
    return defaultRecognition()
  }
}

async function loadDetails(
  classification: BillingClassificationRow,
  context: LinePricerContext,
  readCaches: BillingRunReadCaches | undefined,
): Promise<DayDetails> {
  // These reads deliberately stay sequential: a caller may be inside the billing run's
  // single transaction client, where concurrent queries would lose the snapshot.
  const day = await dayRow(classification, context)
  const attendance = await attendanceRow(classification, context)
  const holiday = await holidayRow(context, classification.entry_date, readCaches)
  const subjectRow = await ruleSubject(context, readCaches)
  const sourceDecision = await classificationSourceDecision(subjectRow, classification.entry_date, readCaches)

  let holidayTreatment: HolidayTreatment | null = null
  if (holiday !== undefined) {
    if (sourceDecision.forceOvertimeHoliday) {
      holidayTreatment = {
        hourClass: 'overtime_holiday',
        billable: true,
        traceSteps: [],
      }
    } else if (holiday.billing_treatment === 'as_worked') {
      holidayTreatment = {
        hourClass: 'overtime',
        billable: true,
        traceSteps: [
          {
            kind: 'parameter',
            label: 'client holiday recognition',
            from: `client_holiday_recognition:${holiday.id}`,
            value: 'as_worked',
          },
        ],
      }
    } else if (holiday.billing_treatment === 'not_billed') {
      holidayTreatment = {
        hourClass: 'overtime_holiday',
        billable: false,
        traceSteps: [
          {
            kind: 'parameter',
            label: 'client holiday recognition',
            from: `client_holiday_recognition:${holiday.id}`,
            value: 'not_billed',
          },
        ],
      }
    } else if (holiday.billing_treatment === 'as_holiday') {
      holidayTreatment = {
        hourClass: 'overtime_holiday',
        billable: true,
        traceSteps: [
          {
            kind: 'parameter',
            label: 'client holiday recognition',
            from: `client_holiday_recognition:${holiday.id}`,
            value: 'as_holiday',
          },
        ],
      }
    } else {
      holidayTreatment = await missingRecognitionTreatment(subjectRow, classification.entry_date, readCaches)
    }
  }

  return {
    rosterDayKind: day?.roster_day_kind ?? null,
    holidaySeconds: day?.holiday_seconds ?? 0,
    restDaySeconds: day?.rest_day_seconds ?? 0,
    billable: attendance?.billable ?? true,
    holidayTreatment,
    classificationSourceTraceSteps: sourceDecision.traceSteps,
  }
}

function bucketsOf(
  classification: BillingClassificationRow,
  details: DayDetails,
  acceptedUnauthorisedOvertimeItemId: string | null,
): Bucket[] {
  const buckets: Bucket[] = []
  if (classification.regular_seconds > 0) {
    buckets.push({
      hourClass: 'regular',
      seconds: classification.regular_seconds,
      holdReason: null,
      billable: true,
      label: 'regular_seconds',
    })
  }
  if (classification.overtime_seconds > 0) {
    buckets.push({
      hourClass: 'overtime',
      seconds: classification.overtime_seconds,
      holdReason: null,
      billable: true,
      label: 'overtime_seconds',
    })
  }

  let holidayRemaining = classification.overtime_holiday_seconds
  const holidaySeconds = takeSeconds(holidayRemaining, details.holidaySeconds)
  holidayRemaining -= holidaySeconds
  if (holidaySeconds > 0) {
    const treatment = details.holidayTreatment ?? defaultRecognition()
    buckets.push({
      hourClass: treatment.hourClass,
      seconds: holidaySeconds,
      holdReason: null,
      billable: treatment.billable,
      label: 'holiday_seconds → overtime_holiday_seconds',
    })
  }

  const restSeconds = takeSeconds(holidayRemaining, details.restDaySeconds)
  holidayRemaining -= restSeconds
  if (restSeconds > 0) {
    const unassigned = details.rosterDayKind === 'unassigned'
    buckets.push({
      hourClass: 'overtime_holiday',
      seconds: restSeconds,
      holdReason: unassigned ? 'roster_unassigned' : null,
      billable: !unassigned,
      label: 'rest_day_seconds → overtime_holiday_seconds',
    })
  }
  if (holidayRemaining > 0) {
    buckets.push({
      hourClass: 'overtime_holiday',
      seconds: holidayRemaining,
      holdReason: null,
      billable: true,
      label: 'overtime_holiday_seconds',
    })
  }

  if (classification.held_overtime_seconds > 0) {
    if (acceptedUnauthorisedOvertimeItemId !== null) {
      buckets.push({
        hourClass: 'regular',
        seconds: classification.held_overtime_seconds,
        holdReason: null,
        billable: true,
        label: 'accepted_unauthorised_overtime_seconds',
        traceSteps: [{
          kind: 'input',
          label: 'accepted_unauthorised overtime → regular rate',
          from: `review_queue_item:${acceptedUnauthorisedOvertimeItemId}`,
          value: String(classification.held_overtime_seconds),
          unit: 'seconds',
          expr: 'accepted_unauthorised overtime is billed at the regular rate; no premium applies',
        }],
      })
    } else {
      buckets.push({
        hourClass: 'overtime',
        seconds: classification.held_overtime_seconds,
        holdReason: 'unauthorised_overtime',
        billable: false,
        label: 'held_overtime_seconds',
      })
    }
  }
  return buckets
}

/** The billing-line one-price index permits one original per class and hold state. */
function consolidatedBuckets(
  recordId: string,
  buckets: readonly Bucket[],
): Bucket[] {
  const result: Bucket[] = []
  for (const bucket of buckets) {
    const existing = result.find(
      (candidate) =>
        candidate.hourClass === bucket.hourClass &&
        (candidate.holdReason === 'unauthorised_overtime') ===
          (bucket.holdReason === 'unauthorised_overtime'),
    )
    if (existing === undefined) {
      result.push({ ...bucket })
      continue
    }
    if (existing.holdReason !== bucket.holdReason || existing.billable !== bucket.billable) {
      throw new BillingBucketConflictError(recordId, existing, bucket)
    }
    existing.seconds += bucket.seconds
    existing.label = `${existing.label} + ${bucket.label}`
    existing.traceSteps = [...(existing.traceSteps ?? []), ...(bucket.traceSteps ?? [])]
  }
  return result
}

function amountTrace(amount: string): ResolutionTraceStep {
  return {
    kind: 'rounding',
    label: 'billing line amount',
    from: 'amounts.lineAmount',
    value: amount,
    unit: 'money',
    expr: 'quantity_seconds / 3600 × unit_rate',
  }
}

function draftOf(
  classification: BillingClassificationRow,
  context: LinePricerContext,
  bucket: Bucket,
  rate: RateResolution,
  details: DayDetails,
): BillingLineDraft {
  const priced = isPriced(rate)
  const holdReason = priced ? bucket.holdReason : 'no_rate'
  const status = holdReason === null ? 'draft' : 'held'
  const billable = holdReason === null ? details.billable && bucket.billable : false
  const titleId = context.billingTitleOverrideId ?? context.billingTitleId
  const recognitionTrace = bucket.label.includes('holiday_seconds')
    ? [
        ...details.classificationSourceTraceSteps,
        ...(details.holidayTreatment?.traceSteps ?? []),
      ]
    : []
  const traceSteps: ResolutionTraceStep[] = [
    ...overrideTrace(context),
    ...recognitionTrace,
    traceInput(classification, bucket.label, bucket.seconds, bucket.label),
    ...(bucket.traceSteps ?? []),
    ...rate.trace_steps,
  ]

  let unitRate: string | null = null
  let exactAmount: string | null = null
  let amount: string | null = null
  if (priced) {
    unitRate = rate.unit_rate
    const lineMoney = lineAmount({ quantitySeconds: bucket.seconds, unitRate: rate.unit_rate })
    exactAmount = lineMoney.exactAmount
    amount = lineMoney.amount
    traceSteps.push(amountTrace(lineMoney.amount))
  }

  return {
    source_kind: 'attendance',
    attendance_record_id: classification.attendance_record_id,
    billing_classification_id: classification.id,
    person_id: context.personId,
    employment_contract_id: context.employmentContractId,
    entry_date: classification.entry_date,
    period_of_work: context.periodOfWork,
    work_package_id: context.workPackageId,
    commercial_contract_id: context.commercialContractId,
    department_id: context.departmentId,
    billing_title_id: titleId,
    grade_id: context.gradeId,
    hour_class: bucket.hourClass,
    classification_source: classification.source_code,
    // Every attendance-priced line measures actual attendance (PD-673 R13); the rostered
    // basis is reachable only through the manual `roster_required` writer.
    quantity_basis: 'actual_attendance',
    quantity_seconds: bucket.seconds,
    quantity: null,
    uom: 'hour',
    unit_rate: unitRate,
    rate_source: priced ? rate.rate_source : 'none',
    price_list_item_id: priced ? rate.price_list_item_id : null,
    exact_amount: exactAmount,
    amount,
    billable,
    hold_reason: holdReason,
    status,
    trace_steps: traceSteps,
  }
}

type ResolvedBucket = {
  bucket: Bucket
  rate: RateResolution
}

function mergeNoRateOvertime(
  classification: BillingClassificationRow,
  buckets: readonly ResolvedBucket[],
): ResolvedBucket[] {
  const result: ResolvedBucket[] = []
  let noRateOvertime: ResolvedBucket | undefined
  for (const entry of buckets) {
    if (entry.bucket.hourClass !== 'overtime' || isPriced(entry.rate)) {
      result.push(entry)
      continue
    }

    if (noRateOvertime === undefined) {
      noRateOvertime = {
        bucket: {
          ...entry.bucket,
          holdReason: null,
          billable: false,
          traceSteps: [],
        },
        rate: entry.rate,
      }
      result.push(noRateOvertime)
    } else {
      noRateOvertime.bucket.seconds += entry.bucket.seconds
    }
    noRateOvertime.bucket.label =
      noRateOvertime.bucket.label === entry.bucket.label
        ? noRateOvertime.bucket.label
        : `${noRateOvertime.bucket.label} + ${entry.bucket.label}`
    if (entry.bucket.holdReason === 'unauthorised_overtime') {
      noRateOvertime.bucket.traceSteps = [
        ...(noRateOvertime.bucket.traceSteps ?? []),
        traceInput(
          classification,
          'held_overtime_seconds included in no_rate overtime line',
          entry.bucket.seconds,
          'held_overtime_seconds merged into the overtime no_rate hold',
        ),
      ]
    }
  }
  return result
}

export function createLinePricerImpl(
  rateResolver: RateResolver = createRateResolverImpl(),
): LinePricer {
  const cachesByTransaction = new WeakMap<Tx, BillingRunReadCaches>()
  return {
    async price(classification, context): Promise<BillingLineDraft[]> {
      const details = await loadDetails(
        classification,
        context,
        readCachesForCurrentTransaction(cachesByTransaction),
      )
      const billingTitleId = context.billingTitleOverrideId ?? context.billingTitleId
      const buckets = consolidatedBuckets(
        classification.attendance_record_id,
        bucketsOf(classification, details, context.acceptedUnauthorisedOvertimeItemId ?? null),
      )
      const resolvedBuckets: ResolvedBucket[] = []
      for (const bucket of buckets) {
        const rate = await rateResolver.resolve({
          commercialContractId: context.commercialContractId,
          priceListId: context.priceListId,
          departmentId: context.departmentId,
          personId: context.personId,
          billingTitleId,
          gradeId: context.gradeId,
          hourClass: bucket.hourClass,
          workDate: classification.entry_date,
        })
        resolvedBuckets.push({ bucket, rate })
      }
      return mergeNoRateOvertime(classification, resolvedBuckets).map(({ bucket, rate }) =>
        draftOf(classification, context, bucket, rate, details),
      )
    },
  }
}
