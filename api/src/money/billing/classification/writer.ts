import {
  billingClassificationRowSchema,
  DOMAIN_ERROR_CODES,
  DomainError,
  type BillingClassificationRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createTraceStore } from '../../../kernel/rules/index.js'
import { Repository, type WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { rosterDays } from '../../../operations/rostering/index.js'
import { billingFaceSplit, type BillingFaceSplitDay } from './billing-face.js'

type BillingWriteContext = WriteContext & { legalEntityId?: string }

type DayClassificationDbRow = {
  legal_entity_id: string
  attendance_record_id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  roster_seconds: number | null
  roster_day_kind: BillingFaceSplitDay['roster_day_kind']
  actual_seconds: number
  basic_seconds: number
  rest_day_seconds: number
  holiday_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  rule_set_id: string
  rule_set_version: number
  trace_id: string | null
  classification_source: BillingClassificationRow['source_code']
}

type BillingClassificationDbRow = {
  id: string
  legal_entity_id: string
  attendance_record_id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  source_code: BillingClassificationRow['source_code']
  face: BillingClassificationRow['face']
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
}

type NewBillingClassification = Omit<BillingClassificationRow, 'superseded_at' | 'computed_at'>

const BILLING_CLASSIFICATION_COLUMNS = `
  id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
  entry_date::text AS entry_date, source_code, face, actual_seconds, regular_seconds,
  overtime_seconds, overtime_holiday_seconds, held_overtime_seconds, rule_set_id,
  rule_set_version, trace_id, superseded_at, computed_at`

/** The row writer deliberately cannot import the classification evaluator or runner. */
class BillingClassificationRepository extends Repository<BillingClassificationRow> {
  protected readonly table = 'billing_classification'

  async supersede(
    ctx: WriteContext,
    previous: BillingClassificationDbRow,
    legalEntityId: string,
  ): Promise<void> {
    await this.writeAudited(
      {
        ...ctx,
        action: 'update',
        entityId: previous.id,
        before: mapBillingClassification(previous) as unknown as Record<string, unknown>,
      },
      async (tx) => {
        const { rows } = await tx.query<BillingClassificationDbRow>(
          `UPDATE billing_classification
              SET superseded_at = now()
            WHERE id = $1 AND legal_entity_id = $2 AND superseded_at IS NULL
         RETURNING ${BILLING_CLASSIFICATION_COLUMNS}`,
          [previous.id, legalEntityId],
        )
        const row = rows[0]
        if (!row) throw new Error(`live billing_classification ${previous.id} disappeared before supersession`)
        return mapBillingClassification(row)
      },
    )
  }

  async insert(ctx: WriteContext, row: NewBillingClassification): Promise<BillingClassificationRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) => {
      const { rows } = await tx.query<BillingClassificationDbRow>(
        `INSERT INTO billing_classification
           (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
            entry_date, source_code, face, actual_seconds, regular_seconds, overtime_seconds,
            overtime_holiday_seconds, held_overtime_seconds, rule_set_id, rule_set_version, trace_id)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING ${BILLING_CLASSIFICATION_COLUMNS}`,
        [
          row.id,
          row.legal_entity_id,
          row.attendance_record_id,
          row.employment_contract_id,
          row.person_id,
          row.entry_date,
          row.source_code,
          row.face,
          row.actual_seconds,
          row.regular_seconds,
          row.overtime_seconds,
          row.overtime_holiday_seconds,
          row.held_overtime_seconds,
          row.rule_set_id,
          row.rule_set_version,
          row.trace_id,
        ],
      )
      const inserted = rows[0]
      if (!inserted) throw new Error(`billing_classification ${row.id} missing after insert`)
      return mapBillingClassification(inserted)
    })
  }
}

type BillingClassificationWriterShape = {
  writeFor(attendanceRecordIds: readonly string[], ctx: WriteContext): Promise<BillingClassificationRow[]>
}

export function buildBillingClassificationWriter(): BillingClassificationWriterShape {
  const repository = new BillingClassificationRepository()

  return {
    async writeFor(attendanceRecordIds, ctx) {
      const orderedIds = [...new Set(attendanceRecordIds)]
      if (orderedIds.length === 0) return []

      return inTransaction(async (tx) => {
        const legalEntityId = await resolveLegalEntityId(tx, ctx as BillingWriteContext)
        const dayRows = await loadDayClassifications(tx, legalEntityId, orderedIds)
        const dayByRecord = new Map(dayRows.map((row) => [row.attendance_record_id, row]))
        const missing = orderedIds.filter((id) => !dayByRecord.has(id))
        if (missing.length > 0) throw missingDayClassification(missing, legalEntityId)

        const currentRows = await loadCurrentBillingClassifications(tx, legalEntityId, orderedIds)
        const currentByRecord = new Map(currentRows.map((row) => [row.attendance_record_id, row]))
        const billingRosterByDay = await loadBillingRosterByDay(tx, dayRows)
        const traceStore = createTraceStore()
        const resultByRecord = new Map<string, BillingClassificationRow>()

        for (const attendanceRecordId of orderedIds) {
          const day = dayByRecord.get(attendanceRecordId)
          if (!day) throw new Error(`day_classification ${attendanceRecordId} vanished during mapping`)
          const current = currentByRecord.get(attendanceRecordId)
          const billingRosterSeconds = billingRosterByDay.get(dayKey(day)) ?? null
          const split = billingFaceSplit(day, billingRosterSeconds)
          const mapped = mappingOf(day, legalEntityId, split)

          // R-13: a retry of the same persisted classification is a no-op, not a new
          // live row. A changed day remains append-only evidence below.
          if (
            current &&
            mappingUnchangedIgnoringTrace(current, mapped) &&
            (split.split || current.trace_id === mapped.trace_id)
          ) {
            resultByRecord.set(attendanceRecordId, mapBillingClassification(current))
            continue
          }

          if (split.split) {
            mapped.trace_id = await traceStore.record({
              subject: {
                attendance_record_id: day.attendance_record_id,
                employment_contract_id: day.employment_contract_id,
                entry_date: day.entry_date,
                source: 'billing_face',
              },
              producedValue: {
                payroll_face: {
                  roster_seconds: day.roster_seconds,
                  regular_seconds: day.basic_seconds,
                  overtime_seconds: day.authorised_overtime_seconds,
                  held_overtime_seconds: day.unauthorised_overtime_seconds,
                },
                billing_face: {
                  roster_seconds: billingRosterSeconds,
                  regular_seconds: split.regular_seconds,
                  overtime_seconds: split.overtime_seconds,
                  held_overtime_seconds: split.held_overtime_seconds,
                },
              },
              steps: [
                {
                  kind: 'input',
                  label: 'payroll-face roster seconds',
                  from: `day_classification:${day.attendance_record_id}`,
                  value: String(day.roster_seconds),
                  unit: 'seconds',
                },
                {
                  kind: 'input',
                  label: 'billing-face roster seconds',
                  from: `rostering_day:${day.employment_contract_id}:${day.entry_date}`,
                  value: String(billingRosterSeconds),
                  unit: 'seconds',
                },
                {
                  kind: 'formula',
                  label: 'R-28 billing-face split',
                  from: 'billingFaceSplit',
                  value: String(split.regular_seconds),
                  unit: 'seconds',
                  expr:
                    'regular_b = min(basic + authorised_overtime + unauthorised_overtime, billing_roster)',
                },
              ],
              ruleSetId: day.rule_set_id,
              ruleSetVersion: day.rule_set_version,
            })
          }

          if (current) await repository.supersede(ctx, current, legalEntityId)
          const inserted = await repository.insert(ctx, { ...mapped, id: ulid() })
          resultByRecord.set(attendanceRecordId, inserted)
        }

        return orderedIds.map((id) => resultByRecord.get(id)!).filter(Boolean)
      })
    },
  }
}

async function resolveLegalEntityId(tx: Tx, ctx: BillingWriteContext): Promise<string> {
  const { rows } = await tx.query<{ legal_entity_id: string }>(
    'SELECT COALESCE($1::text, default_legal_entity_id()) AS legal_entity_id',
    [ctx.legalEntityId ?? null],
  )
  const legalEntityId = rows[0]?.legal_entity_id
  if (!legalEntityId) throw new Error('billing classification writer could not resolve legal_entity_id')
  return legalEntityId
}

async function loadDayClassifications(
  tx: Tx,
  legalEntityId: string,
  attendanceRecordIds: readonly string[],
): Promise<DayClassificationDbRow[]> {
  const { rows } = await tx.query<DayClassificationDbRow>(
    `SELECT legal_entity_id, attendance_record_id, employment_contract_id, person_id,
            entry_date::text AS entry_date, roster_seconds, roster_day_kind,
            actual_seconds, basic_seconds, rest_day_seconds,
            holiday_seconds, authorised_overtime_seconds, unauthorised_overtime_seconds,
            rule_set_id, rule_set_version, trace_id, classification_source
       FROM day_classification
      WHERE legal_entity_id = $1 AND attendance_record_id = ANY($2::text[])
      ORDER BY attendance_record_id
      `,
    [legalEntityId, attendanceRecordIds],
  )
  return rows
}

function dayKey(day: Pick<DayClassificationDbRow, 'employment_contract_id' | 'entry_date'>): string {
  return `${day.employment_contract_id}:${day.entry_date}`
}

async function loadBillingRosterByDay(
  tx: Tx,
  days: readonly DayClassificationDbRow[],
): Promise<Map<string, number>> {
  const contractIds = [...new Set(days.map((day) => day.employment_contract_id))]
  const dates = days.map((day) => day.entry_date).toSorted()
  const from = dates[0]
  const to = dates.at(-1)
  if (!from || !to) return new Map()

  const roster = await rosterDays(contractIds, from, to, 'billing', tx)
  // `rosterDays` returns an explicit `source = none` row when no billing roster
  // covers a day.  That is absence of a billing-face override, not zero roster
  // seconds; treating it as zero would erase the seeded payroll classification
  // in worlds that have no phase-2 roster projection.
  return new Map(
    roster
      .filter((day) => day.source !== 'none')
      .map((day) => [`${day.employment_contract_id}:${day.date}`, day.roster_seconds]),
  )
}

async function loadCurrentBillingClassifications(
  tx: Tx,
  legalEntityId: string,
  attendanceRecordIds: readonly string[],
): Promise<BillingClassificationDbRow[]> {
  const { rows } = await tx.query<BillingClassificationDbRow>(
    `SELECT ${BILLING_CLASSIFICATION_COLUMNS}
       FROM billing_classification
      WHERE legal_entity_id = $1
        AND attendance_record_id = ANY($2::text[])
        AND superseded_at IS NULL
      ORDER BY attendance_record_id
      FOR UPDATE`,
    [legalEntityId, attendanceRecordIds],
  )
  return rows
}

function mappingOf(
  day: DayClassificationDbRow,
  legalEntityId: string,
  split: ReturnType<typeof billingFaceSplit>,
): NewBillingClassification {
  return {
    id: '',
    legal_entity_id: legalEntityId,
    attendance_record_id: day.attendance_record_id,
    employment_contract_id: day.employment_contract_id,
    person_id: day.person_id,
    entry_date: day.entry_date,
    source_code: day.classification_source,
    face: 'billing',
    actual_seconds: day.actual_seconds,
    regular_seconds: split.regular_seconds,
    overtime_seconds: split.overtime_seconds,
    overtime_holiday_seconds: split.overtime_holiday_seconds,
    held_overtime_seconds: split.held_overtime_seconds,
    rule_set_id: day.rule_set_id,
    rule_set_version: day.rule_set_version,
    trace_id: day.trace_id,
  }
}

function mappingUnchangedIgnoringTrace(
  current: BillingClassificationDbRow,
  mapped: NewBillingClassification,
): boolean {
  return (
    current.legal_entity_id === mapped.legal_entity_id &&
    current.attendance_record_id === mapped.attendance_record_id &&
    current.employment_contract_id === mapped.employment_contract_id &&
    current.person_id === mapped.person_id &&
    current.entry_date === mapped.entry_date &&
    current.source_code === mapped.source_code &&
    current.face === mapped.face &&
    current.actual_seconds === mapped.actual_seconds &&
    current.regular_seconds === mapped.regular_seconds &&
    current.overtime_seconds === mapped.overtime_seconds &&
    current.overtime_holiday_seconds === mapped.overtime_holiday_seconds &&
    current.held_overtime_seconds === mapped.held_overtime_seconds &&
    current.rule_set_id === mapped.rule_set_id &&
    current.rule_set_version === mapped.rule_set_version
  )
}

function mapBillingClassification(row: BillingClassificationDbRow): BillingClassificationRow {
  return billingClassificationRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    attendance_record_id: row.attendance_record_id,
    employment_contract_id: row.employment_contract_id,
    person_id: row.person_id,
    entry_date: row.entry_date,
    source_code: row.source_code,
    face: row.face,
    actual_seconds: row.actual_seconds,
    regular_seconds: row.regular_seconds,
    overtime_seconds: row.overtime_seconds,
    overtime_holiday_seconds: row.overtime_holiday_seconds,
    held_overtime_seconds: row.held_overtime_seconds,
    rule_set_id: row.rule_set_id,
    rule_set_version: row.rule_set_version,
    trace_id: row.trace_id,
    superseded_at: row.superseded_at ? row.superseded_at.toISOString() : null,
    computed_at: row.computed_at.toISOString(),
  })
}

function missingDayClassification(ids: readonly string[], legalEntityId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'لا يمكن إنشاء تصنيف الفوترة قبل وجود تصنيف اليوم المحفوظ',
    messageEn:
      'billing classification requires a persisted day_classification row for every record it was asked to price',
    // PD-673 R10: the wording this replaces ended «no zero row was written», which described a
    // model that no longer exists — a typed-zero record used to be what an unattended day
    // produced, and the operator read the absence of one as an error to create by hand. It is
    // kept as an error, not removed, and the honest statement is the one above: this writer was
    // ASKED to price these records and one of them has no classification row.
    //
    // NOTHING IS DROPPED SILENTLY. A day state post-cut-over (absent, leave, rest, holiday,
    // exempt) is not a record at all, so it can never reach this writer — it is caught by the
    // PD-673 R10 unassessed-day gap in `run/classification-gate.ts`, which refuses the run
    // before it gets here, naming the person and the date. Reaching this error instead means
    // the gate passed and a day that DID have attendance lacks its classification, which is a
    // classification problem rather than a missing-record one.
    details: { legal_entity_id: legalEntityId, missing_attendance_record_ids: ids },
  })
}
