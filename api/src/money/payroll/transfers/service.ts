import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  Dec,
  DomainError,
  Money,
  type CreateInternalTransferInput,
  type InternalTransferPreviewResponse,
  type InternalTransferListTotals,
  type InternalTransferResponse,
  type InternalTransfersQuery,
  type InternalTransfersResponse,
  type TransferPreviewLine,
  type VoidInternalTransferInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { EvaluatedLine, InternalTransferService } from '../index.js'
import { toPayslipLine } from '../templates/line-builder.js'
import { scale20 } from '../templates/pay-model/common.js'
import {
  affectedSourceLines,
  type MovedLine,
  ensureActor,
  entityIdOf,
  loadPayslip,
  loadTransfer,
  mapTransferRow,
  markCycleInstructionTransferred,
  nextSequence,
  refNamesDepartmentPeriod,
  refPersonId,
  rederiveTransferTotals,
  resolveRefSlip,
  supersedeSettlements,
 targetBasicHourly,
 TRANSFER_COLUMNS,
  TRANSFER_READ_COLUMNS,
  type PayslipRow,
  type TransferDbRow,
} from './support.js'

/**
 * P5-T14 — `InternalTransferService` (spec §1.7, §2.15, §4; IR-8, BR-18, PRD §5.5.8).
 *
 * A transfer MOVES hours or money between two payroll objects — it never copies
 * (spec §2.15, requirements.md BR-18). `preview` computes both slips' deltas WITHOUT
 * writing; `create` records the draft (reason required, 0511); `apply` performs the
 * whole move in ONE transaction; `void` reverses it WITHOUT deleting (INV-10 — the app
 * role has no DELETE).
 *
 * ONE TRANSACTION (spec §2.15's «apply(transfer) in one transaction»). Apply (a) marks
 * the source's affected lines `payable = false`, `source_status = 'transferred'`,
 * `transfer_id` — their amount and row STAY (visible with zero payable); (b) writes a
 * `transfer_out` line on the source, `hour_class = 'transfer'`, `quantity_seconds`
 * = the hours, `exact_amount = −Σ moved`; (c) writes the target's `transfer_in`
 * (`exact_amount = hours × the TARGET contract's own basic hourly`, or the amount for
 * an amount transfer); (d) re-derives both slips' gross/deductions/net over ALL their
 * lines; (e) supersedes any settlement holding either slip (T13 re-assembles); (f) sets
 * status applied, applied_at, both slip ids. A failure anywhere rolls the whole thing
 * back — the spec's «a failure on the target line leaves no source line».
 *
 * PD-374. A frozen run's lines are immutable (0514, SQLSTATE P5004): the source-line
 * UPDATE and the total re-derive would each raise it, and both surface here as a 409
 * `PeriodClosed` before any of it commits.
 *
 * «على راتبه» (kind `على_راتبه_cycle_to_monthly`, spec §2.15). The source is the
 * person's cycle slip and the target the monthly slip of the cycle-end month; the cycle
 * instruction — when T13's payment instruction already exists — moves to
 * `transferred_على_راتبه`, otherwise the superseded settlement is the record.
 *
 * A DEVICE ON THE REF SHAPES. `{payslip_id}` names the side directly;
 * `{department_id, period}` names the department × month whose slip must already exist
 * (the period must have been run — a missing side is a 409 with
 * `details.reason = '<side>_slip_missing'`). A transfer is applied against SLIPS and
 * nothing else (PD-398): a draft names an intent, an APPLIED transfer explains a move to
 * INV-4's detector, and 0511's `internal_transfer_applied_is_complete` CHECK is the rail.
 */

const TRANSFER_HOUR_CLASS = 'transfer'

function validationError(
  messageAr: string,
  messageEn: string,
  details: Record<string, unknown>,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details,
  })
}

/** The target period has not been run — there is no slip to receive the move (spec §4). */
/** A side whose ref names no slip: the period must have been run before the transfer applies. */
function slipMissingError(side: 'source' | 'target', ref: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr:
      side === 'source'
        ? 'مرجع المصدر لا يشير إلى كشف — يجب تشغيل الفترة قبل النقل'
        : 'فترة الكشف الهدف لم تُشغَّل بعد — لا يوجد كشف لاستقبال النقل',
    messageEn: `the ${side} ref names no payslip; its period must have been run before a transfer can apply`,
    details: { reason: `${side}_slip_missing`, ref },
  })
}

function targetSlipMissingError(ref: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'فترة الكشف الهدف لم تُشغَّل بعد — لا يوجد كشف لاستقبال النقل',
    messageEn:
      'the target department x period names no payslip; the target period must have been run ' +
      'before a transfer can point at it',
    details: { reason: 'target_slip_missing', to_ref: ref },
  })
}

/** PD-374: a frozen run is immutable; P5004 reads as this 409 (spec §2.17). */
function frozenRunError(payslipId: string, periodRef: string | null): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PeriodClosed,
    status: 409,
    messageAr: 'تشغيل الرواتب المجمّد غير قابل للتعديل — التصحيح عبر فروقات في فترة لاحقة',
    messageEn:
      `payslip ${payslipId} belongs to a frozen payroll_run (PD-374, SQLSTATE P5004); a frozen ` +
      'run is immutable — the path is a settlement component in a later period or a reopen',
    details: { payslip_id: payslipId, reason: 'frozen_run', year_month: periodRef },
  })
}

/** Maps SQLSTATE P5004 (0514) to the 409 the frozen-run rail promises. */
function mapFrozen(error: unknown, payslipId: string, periodRef: string | null): never {
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P5004') {
    throw frozenRunError(payslipId, periodRef)
  }
  throw error
}

function assertSlipWritable(slip: PayslipRow): void {
  if (slip.frozen) throw frozenRunError(slip.id, slip.period_ref)
}

/** Resolves the person a preview/create/apply works over. */
async function personOf(
  tx: Tx,
  fromRef: Record<string, unknown>,
  toRef: Record<string, unknown>,
): Promise<{
  personId: string
  sourceSlip: PayslipRow | undefined
  targetSlip: PayslipRow | undefined
}> {
  const hint = refPersonId(fromRef) ?? refPersonId(toRef) ?? ''
  const sourceSlip = await resolveRefSlip(tx, fromRef, hint)
  const personId = sourceSlip?.person_id ?? hint
  const targetSlip = await resolveRefSlip(tx, toRef, personId)
  return { personId, sourceSlip, targetSlip }
}

/** One prospective line, exactly as the line builder will store it. */
type ProspectiveLine = EvaluatedLine & { storedAmount: string }

function prospective(line: EvaluatedLine): ProspectiveLine {
  const built = toPayslipLine(line)
  return { ...line, storedAmount: built.amount }
}

/**
 * The SOURCE side of a move (PD-424, P5-FIX-16).
 *
 *   · an hours transfer that names attendance records, and every amount transfer («على
 *     راتبه» — the cycle slip's whole net moves to the monthly settlement): the affected
 *     payable lines are zeroed (`transferred`) and the move is their Σ (T14's shape);
 *   · an hours transfer that names NO records: the days are not identified, so no line is
 *     zeroed — the source posts −(hours × its own basic hourly, PD-405) and the move is
 *     refused when the source's basic line carries fewer hours than the transfer. Every
 *     other line (a deduction, an allowance, a ledger line) is untouched.
 */
async function sourceMove(
  tx: Tx,
  sourceSlip: PayslipRow,
  kind: string,
  hoursSeconds: number | null | undefined,
  attendanceRecordIds: readonly string[],
): Promise<{ movedLines: MovedLine[]; movedSum: Money }> {
  const hoursOnly = kind === 'نقل_department_hours' && hoursSeconds != null && attendanceRecordIds.length === 0
  if (!hoursOnly) {
    const movedLines = await affectedSourceLines(tx, sourceSlip.id, attendanceRecordIds)
    return { movedLines, movedSum: Money.sum(movedLines.map((line) => Money.of(line.amount, 4)), 4) }
  }
  const { rows } = await tx.query<{ seconds: number | null }>(
    `SELECT SUM(quantity_seconds)::int AS seconds FROM payslip_line
      WHERE payslip_id = $1 AND hour_class = 'basic' AND payable = true`,
    [sourceSlip.id],
  )
  const basicSeconds = rows[0]?.seconds ?? 0
  const hourly = await targetBasicHourly(tx, sourceSlip.id)
  if (hourly === null || basicSeconds < hoursSeconds) {
    throw validationError(
      'ساعات المصدر أقل من ساعات النقل — لا يمكن نقل ما لم يُعمل',
      `the source payslip ${sourceSlip.id} carries ${basicSeconds} basic seconds, fewer than the ${hoursSeconds} moved`,
      { payslip_id: sourceSlip.id, reason: 'source_hours_unavailable', basic_seconds: basicSeconds, hours_seconds: hoursSeconds },
    )
  }
  const exact = new Dec(hoursSeconds).div(3600).mul(hourly).toString()
  const built = toPayslipLine({
    lineType: 'transfer_out', hourClass: TRANSFER_HOUR_CLASS, quantitySeconds: hoursSeconds, quantity: null,
    unitRate: null, exactAmount: exact, ruleId: null, sequence: 0,
  })
  return { movedLines: [], movedSum: Money.of(built.amount, 4) }
}

/**
 * The target's line value. An amount transfer carries its own amount; an hours
 * transfer is priced at the TARGET department's own basic hourly (read off the target
 * slip's priced basic line), so a move into a differently-priced department arrives at
 * that department's rate — stated, not inferred by a re-resolved rule.
 */
async function targetLineValue(
  tx: Tx,
  targetSlip: PayslipRow,
  hoursSeconds: number | undefined,
  amount: string | undefined,
): Promise<ProspectiveLine> {
  if (hoursSeconds !== undefined) {
    const hourly = await targetBasicHourly(tx, targetSlip.id)
    if (hourly === null) {
      throw validationError(
        'لا يمكن تسعير ساعات النقل — كشف الهدف بلا بند أساسي بساعات',
        `the target payslip ${targetSlip.id} prices no basic hour-class line, so its basic ` +
          'hourly cannot be read for an hours transfer',
        { payslip_id: targetSlip.id, reason: 'target_rate_unavailable' },
      )
    }
    const exact = new Dec(hoursSeconds).div(3600).mul(hourly).toString()
    return prospective({
      lineType: 'transfer_in',
      hourClass: TRANSFER_HOUR_CLASS,
      quantitySeconds: hoursSeconds,
      quantity: null,
      unitRate: scale20(hourly),
      exactAmount: exact,
      ruleId: null,
      sequence: 0,
    })
  }
  return prospective({
    lineType: 'transfer_in',
    hourClass: null,
    quantitySeconds: null,
    quantity: null,
    unitRate: null,
    exactAmount: amount ?? '0',
    ruleId: null,
    sequence: 0,
  })
}

function previewLine(payslipId: string | null, line: ProspectiveLine): TransferPreviewLine {
  return {
    payslip_id: payslipId,
    line_type: line.lineType as TransferPreviewLine['line_type'],
    amount: line.storedAmount,
    hours_seconds: line.quantitySeconds,
  }
}

/** Inserts a transfer line (built through INV-6's one truncation site) on a slip. */
async function insertTransferLine(
  tx: Tx,
  slip: PayslipRow,
  line: EvaluatedLine,
  transferId: string,
): Promise<void> {
  const built = toPayslipLine(line)
  const sequence = await nextSequence(tx, slip.id)
  await tx.query(
    `INSERT INTO payslip_line
       (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds, quantity,
        unit_rate, exact_amount, amount, transfer_id, sequence, leave_type_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11, $12, $13)`,
    [
      ulid(),
      slip.legal_entity_id,
      slip.id,
      built.lineType,
      built.hourClass,
      built.quantitySeconds,
      built.quantity,
      built.unitRate,
      built.exactAmount,
      built.amount,
      transferId,
      sequence,
      // transfer_in/transfer_out only — never leave_pay — so explicitly NULL.
      null,
    ],
  )
}


export function createInternalTransferService(): InternalTransferService {
  return {
    /**
     * P5-FIX-01 — `GET /internal-transfers?person=&period=` (PD-94): the scoped transfer
     * list. `period` matches the ref's own `period` key or the source/target payslip's
     * `period_ref`. Ordered `decided_at DESC, id`.
     */
    async list(ctx: ScopeContext, query: InternalTransfersQuery): Promise<InternalTransfersResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      if (query.person !== undefined) {
        values.push(query.person)
        conditions.push(`it.person_id = $${values.length}`)
      }
      if (query.period !== undefined) {
        values.push(query.period)
        const ref = `$${values.length}`
        conditions.push(
          `(it.from_ref->>'period' = ${ref} OR it.to_ref->>'period' = ${ref}` +
            ` OR EXISTS (SELECT 1 FROM payslip ps WHERE ps.id IN (it.source_payslip_id, it.target_payslip_id) AND ps.period_ref = ${ref}))`,
        )
      }
      const scopedQuery = scoped(
        {
          text: `SELECT ${TRANSFER_READ_COLUMNS}
                   FROM internal_transfer it
                   JOIN person p ON p.id = it.person_id
                   LEFT JOIN user_account decided ON decided.id = it.decided_by
                   LEFT JOIN user_account voided ON voided.id = it.voided_by
                   LEFT JOIN payslip source_p ON source_p.id = it.source_payslip_id
                   LEFT JOIN person source_person ON source_person.id = source_p.person_id
                   LEFT JOIN payslip target_p ON target_p.id = it.target_payslip_id
                   LEFT JOIN person target_person ON target_person.id = target_p.person_id${
            conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
          }`,
          values,
        },
        ctx,
        { legal_entity: 'it.legal_entity_id' },
      )
      const result = await pagedList<InternalTransfersResponse['rows'][number], InternalTransferListTotals>(appPool(), {
        select: 'transfers.*',
        from: '(' + scopedQuery.text + ') AS transfers',
        values: scopedQuery.values,
        orderBy: ['decided_at DESC', 'id ASC'],
        aggregates: {
          by_status: "COALESCE((SELECT jsonb_object_agg(status, status_count) FROM (SELECT status, count(*)::int AS status_count FROM filtered GROUP BY status) status_totals), '{}'::jsonb)",
          by_kind: "COALESCE((SELECT jsonb_object_agg(kind, kind_count) FROM (SELECT kind, count(*)::int AS kind_count FROM filtered GROUP BY kind) kind_totals), '{}'::jsonb)",
        },
        mapRow: (raw) => mapTransferRow(raw as TransferDbRow),
        mapTotals: (raw) => ({
          by_status: raw.by_status && typeof raw.by_status === 'object'
            ? raw.by_status as InternalTransferListTotals['by_status']
            : {},
          by_kind: raw.by_kind && typeof raw.by_kind === 'object'
            ? raw.by_kind as InternalTransferListTotals['by_kind']
            : {},
        }),
        page: pageOf(query),
      })
      return result
    },

    async preview(
      input: CreateInternalTransferInput,
      _ctx: ScopeContext,
    ): Promise<InternalTransferPreviewResponse> {
      return inTransaction(async (tx) => {
        const { personId, sourceSlip, targetSlip } = await personOf(tx, input.from_ref, input.to_ref)
        if (personId === '') {
          throw validationError(
            'لا يمكن تحديد الشخص من المرجعين — يجب أن يشير أحدهما إلى كشف',
            'neither from_ref nor to_ref resolves a payslip, so the transfer has no person',
            { from_ref: input.from_ref, to_ref: input.to_ref },
          )
        }
        if (targetSlip === undefined && refNamesDepartmentPeriod(input.to_ref)) {
          throw targetSlipMissingError(input.to_ref)
        }

        const { movedLines, movedSum } = sourceSlip
          ? await sourceMove(tx, sourceSlip, input.kind, input.hours_seconds, input.source_attendance_record_ids)
          : { movedLines: [] as MovedLine[], movedSum: Money.zero(4) }

        const targetLine =
          targetSlip !== undefined
            ? await targetLineValue(tx, targetSlip, input.hours_seconds, input.amount)
            : null
        const targetAmount =
          targetLine !== null ? Money.of(targetLine.storedAmount, 4) : Money.zero(4)

        const sourceDelta =
          sourceSlip !== undefined
            ? movedSum.neg()
            : input.amount !== undefined
              ? Money.of(input.amount, 4).neg()
              : Money.zero(4)

        const sourcePreview: TransferPreviewLine[] = movedLines.map((line) => ({
          payslip_id: sourceSlip?.id ?? null,
          line_type: line.line_type as TransferPreviewLine['line_type'],
          amount: Money.of(line.amount, 4).toString(),
          hours_seconds: line.quantity_seconds,
        }))
        const targetPreview: TransferPreviewLine[] =
          targetLine !== null ? [previewLine(targetSlip?.id ?? null, targetLine)] : []

        return {
          source_delta: sourceDelta.toString(),
          target_delta: targetAmount.toString(),
          source_lines: sourcePreview,
          target_lines: targetPreview,
        }
      })
    },

    async create(
      input: CreateInternalTransferInput,
      ctx: WriteContext,
    ): Promise<InternalTransferResponse> {
      const legalEntityId = entityIdOf(ctx)
      return inTransaction(async (tx) => {
        const { personId, targetSlip } = await personOf(tx, input.from_ref, input.to_ref)
        if (personId === '') {
          throw validationError(
            'لا يمكن تحديد الشخص من المرجعين — يجب أن يشير أحدهما إلى كشف',
            'neither from_ref nor to_ref resolves a payslip, so the transfer has no person',
            { from_ref: input.from_ref, to_ref: input.to_ref },
          )
        }
        if (targetSlip === undefined && refNamesDepartmentPeriod(input.to_ref)) {
          throw targetSlipMissingError(input.to_ref)
        }
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const id = ulid()
        await tx.query<TransferDbRow>(
          `INSERT INTO internal_transfer
             (id, legal_entity_id, person_id, from_ref, to_ref, kind, hours_seconds, amount,
              source_attendance_record_ids, decided_by, reason, status)
           VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4::jsonb, $5::jsonb,
                   $6, $7::int, $8::numeric, $9::text[], $10, $11, 'draft')
           RETURNING ${TRANSFER_COLUMNS}`,
          [
            id,
            legalEntityId,
            personId,
            JSON.stringify(input.from_ref),
            JSON.stringify(input.to_ref),
            input.kind,
            input.hours_seconds ?? null,
            input.amount ?? null,
            [...input.source_attendance_record_ids],
            ctx.actorId,
            input.reason,
          ],
        )
        const insertedRow = await loadTransfer(tx, id, legalEntityId, ctx)
        if (!insertedRow) throw new Error(`internal_transfer ${id} does not exist`)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: insertedRow.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'internal_transfer',
          entityId: id,
          action: 'create',
          before: null,
          after: { id, person_id: personId, kind: input.kind, reason: input.reason },
          reason: input.reason,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { transfer: mapTransferRow(insertedRow) }
      })
    },

    /**
     * R-7/A-13 — opening migration records the person separately because 0511 refs
     * intentionally contain only a payslip or department-period key. The referenced
     * slips and department are checked inside this entity before the phase-5 writer
     * creates its auditable draft.
     */
    async createOpeningBalanceDraft(
      input: CreateInternalTransferInput,
      personId: string,
      ctx: WriteContext & { legalEntityId: string; reasonCodeId?: string | null },
    ): Promise<InternalTransferResponse> {
      const legalEntityId = ctx.legalEntityId
      return inTransaction(async (tx) => {
        const person = await tx.query<{ id: string }>(
          `SELECT p.id FROM person p WHERE p.id = $1 AND p.legal_entity_id = $2`,
          [personId, legalEntityId],
        )
        if (!person.rows[0]) {
          throw validationError(
            'الشخص غير موجود في الجهة القانونية',
            'the transfer person does not exist in this legal entity',
            { person_id: personId },
          )
        }

        for (const [side, ref] of [['from_ref', input.from_ref], ['to_ref', input.to_ref]] as const) {
          const keys = Object.keys(ref).toSorted()
          const payslipId = ref['payslip_id']
          const departmentId = ref['department_id']
          const period = ref['period']
          if (keys.length === 1 && keys[0] === 'payslip_id' && typeof payslipId === 'string') {
            const slip = await tx.query<{ id: string }>(
              `SELECT ps.id FROM payslip ps
                 JOIN person p ON p.id = ps.person_id
                WHERE ps.id = $1 AND ps.person_id = $2
                  AND ps.legal_entity_id = $3 AND p.legal_entity_id = $3`,
              [payslipId, personId, legalEntityId],
            )
            if (!slip.rows[0]) {
              throw validationError(
                'كشف الرواتب لا يخص الشخص في هذه الجهة القانونية',
                'the referenced payslip does not belong to the transfer person in this legal entity',
                { side, payslip_id: payslipId, person_id: personId },
              )
            }
            continue
          }
          if (
            keys.length === 2 && keys[0] === 'department_id' && keys[1] === 'period' &&
            typeof departmentId === 'string' && typeof period === 'string'
          ) {
            const department = await tx.query<{ id: string }>(
              `SELECT d.id FROM department d WHERE d.id = $1 AND d.legal_entity_id = $2`,
              [departmentId, legalEntityId],
            )
            if (!department.rows[0]) {
              throw validationError(
                'القسم غير موجود في الجهة القانونية',
                'the referenced department does not exist in this legal entity',
                { side, department_id: departmentId },
              )
            }
            continue
          }
          throw validationError(
            'مرجع النقل لا يطابق شكل 0511',
            'the transfer ref must be {payslip_id} or {department_id, period} (0511, A-13)',
            { side, ref },
          )
        }

        await ensureActor(tx, ctx.actorId, ctx.realm)
        const id = ulid()
        await tx.query<TransferDbRow>(
          `INSERT INTO internal_transfer
             (id, legal_entity_id, person_id, from_ref, to_ref, kind, hours_seconds, amount,
              source_attendance_record_ids, decided_by, reason, status)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::int, $8::numeric, $9::text[], $10, $11, 'draft')
           RETURNING ${TRANSFER_COLUMNS}`,
          [
            id,
            legalEntityId,
            personId,
            JSON.stringify(input.from_ref),
            JSON.stringify(input.to_ref),
            input.kind,
            input.hours_seconds ?? null,
            input.amount ?? null,
            [...input.source_attendance_record_ids],
            ctx.actorId,
            input.reason,
          ],
        )
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'internal_transfer',
          entityId: id,
          action: 'create',
          before: null,
          after: { id, person_id: personId, kind: input.kind, reason: input.reason },
          reason: input.reason,
          reasonCodeId: ctx.reasonCodeId ?? null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        const insertedRow = await loadTransfer(tx, id, legalEntityId, ctx)
        if (!insertedRow) throw new Error(`internal_transfer ${id} does not exist`)
        return { transfer: mapTransferRow(insertedRow) }
      })
    },

    async apply(id: string, ctx: WriteContext): Promise<InternalTransferResponse> {
      const legalEntityId = entityIdOf(ctx)
      return inTransaction(async (tx) => {
        const transfer = await loadTransfer(tx, id, legalEntityId, ctx)
        if (!transfer) throw new Error(`internal_transfer ${id} does not exist`)
        // Idempotent: an already-applied transfer is returned as it stands.
        if (transfer.status === 'applied') return { transfer: mapTransferRow(transfer) }
        if (transfer.status === 'void') {
          throw validationError(
            'لا يمكن تطبيق نقل ملغى',
            `internal_transfer ${id} is void; a voided transfer is evidence, not a draft`,
            { transfer_id: id, reason: 'already_void' },
          )
        }

        const sourceSlip =
          transfer.source_payslip_id !== null
            ? await loadPayslip(tx, transfer.source_payslip_id)
            : await resolveRefSlip(tx, transfer.from_ref, transfer.person_id)
        const targetSlip =
          transfer.target_payslip_id !== null
            ? await loadPayslip(tx, transfer.target_payslip_id)
            : await resolveRefSlip(tx, transfer.to_ref, transfer.person_id)

        // A transfer is applied against SLIPS (spec §2.15: the source slip gets a
        // transfer_out line, the target a transfer_in); a ref that names no slip cannot be
        // applied — the period must have been run first (0511's applied CHECK is the rail).
        if (sourceSlip === undefined) throw slipMissingError('source', transfer.from_ref)
        if (targetSlip === undefined) throw slipMissingError('target', transfer.to_ref)

        const movedIds = new Set<string>(transfer.source_attendance_record_ids)
        let sourcePayslipId: string | null = null
        let targetPayslipId: string | null = null
        let movedSum = Money.zero(4)

        if (sourceSlip !== undefined) {
          assertSlipWritable(sourceSlip)
          const move = await sourceMove(
            tx,
            sourceSlip,
            transfer.kind,
            transfer.hours_seconds,
            transfer.source_attendance_record_ids,
          )
          const moved = move.movedLines
          movedSum = move.movedSum
          for (const line of moved) {
            if (line.attendance_record_id !== null) movedIds.add(line.attendance_record_id)
          }
          if (moved.length > 0 || !movedSum.isZero()) {
            if (moved.length > 0) {
              try {
                await tx.query(
                  `UPDATE payslip_line
                      SET payable = false, source_status = 'transferred', transfer_id = $2
                    WHERE id = ANY($1::text[])`,
                  [moved.map((line) => line.id), id],
                )
              } catch (error) {
                mapFrozen(error, sourceSlip.id, sourceSlip.period_ref)
              }
            }
            const hours = transfer.hours_seconds
            await insertTransferLine(
              tx,
              sourceSlip,
              {
                lineType: 'transfer_out',
                hourClass: hours !== null ? TRANSFER_HOUR_CLASS : null,
                quantitySeconds: hours,
                quantity: null,
                unitRate: null,
                exactAmount: movedSum.neg().toString(),
                ruleId: null,
                sequence: 0,
              },
              id,
            )
          }
          sourcePayslipId = sourceSlip.id
          // A rollup line (the monthly basic, PD-364) names no attendance record, so a
          // transfer that named none moves the SOURCE CONTRACT's records of the period —
          // the evidence INV-4's detector consults. A partial move names its records.
          if (movedIds.size === 0) {
            const { rows: records } = await tx.query<{ id: string }>(
              `SELECT id FROM attendance_record
                WHERE employment_contract_id = $1
                  AND to_char(entry_date, 'YYYY-MM') = $2`,
              [sourceSlip.employment_contract_id, sourceSlip.period_ref],
            )
            for (const record of records) movedIds.add(record.id)
          }
        }

        if (targetSlip !== undefined) {
          assertSlipWritable(targetSlip)
          const targetLine = await targetLineValue(
            tx,
            targetSlip,
            transfer.hours_seconds ?? undefined,
            transfer.amount ?? undefined,
          )
          await insertTransferLine(tx, targetSlip, targetLine, id)
          targetPayslipId = targetSlip.id
        }

        // (d) both slips' totals over ALL their lines (the moved source stays visible).
        if (sourceSlip !== undefined) await rederiveTransferTotals(tx, sourceSlip.id)
        if (targetSlip !== undefined) await rederiveTransferTotals(tx, targetSlip.id)

        // (e) any settlement holding either slip re-assembles (T13).
        await supersedeSettlements(
          tx,
          [sourceSlip?.id, targetSlip?.id].filter((value): value is string => value !== undefined),
        )
        if (transfer.kind === 'على_راتبه_cycle_to_monthly' && sourceSlip !== undefined) {
          await markCycleInstructionTransferred(tx, sourceSlip.id)
        }

        // (f) status applied, applied_at, both slip ids, the moved records (0511's CHECK).
        const appliedAt = new Date()
        await tx.query<TransferDbRow>(
          `UPDATE internal_transfer
              SET status = 'applied', applied_at = $2::timestamptz,
                  source_attendance_record_ids = $3::text[],
                  source_payslip_id = $4, target_payslip_id = $5
            WHERE id = $1
            RETURNING ${TRANSFER_COLUMNS}`,
          [id, appliedAt, [...movedIds], sourcePayslipId, targetPayslipId],
        )
        await auditApply(ctx, id, transfer.legal_entity_id, transfer.reason, sourcePayslipId, targetPayslipId, movedSum)
        const appliedRow = await loadTransfer(tx, id, legalEntityId, ctx)
        if (!appliedRow) throw new Error(`internal_transfer ${id} does not exist`)
        return { transfer: mapTransferRow(appliedRow) }
      })
    },

    async void(
      id: string,
      input: VoidInternalTransferInput,
      ctx: WriteContext,
    ): Promise<InternalTransferResponse> {
      const legalEntityId = entityIdOf(ctx)
      return inTransaction(async (tx) => {
        const transfer = await loadTransfer(tx, id, legalEntityId, ctx)
        if (!transfer) throw new Error(`internal_transfer ${id} does not exist`)
        if (transfer.status === 'void') return { transfer: mapTransferRow(transfer) }

        await ensureActor(tx, ctx.actorId, ctx.realm)
        if (transfer.status === 'applied') {
          await reverseMove(tx, transfer, id)
        }

        const voidedAt = new Date()
        await tx.query<TransferDbRow>(
          `UPDATE internal_transfer
              SET status = 'void', voided_by = $2, voided_at = $3::timestamptz, void_reason = $4
            WHERE id = $1
            RETURNING ${TRANSFER_COLUMNS}`,
          [id, ctx.actorId, voidedAt, input.reason],
        )
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: transfer.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'internal_transfer',
          entityId: id,
          action: 'update',
          before: { status: transfer.status },
          after: { status: 'void', void_reason: input.reason },
          reason: input.reason,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        const voidedRow = await loadTransfer(tx, id, legalEntityId, ctx)
        if (!voidedRow) throw new Error(`internal_transfer ${id} does not exist`)
        return { transfer: mapTransferRow(voidedRow) }
      })
    },
  }
}

async function auditApply(
  ctx: WriteContext,
  id: string,
  legalEntityId: string,
  reason: string,
  sourcePayslipId: string | null,
  targetPayslipId: string | null,
  movedSum: Money,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'internal_transfer',
    entityId: id,
    action: 'update',
    before: { status: 'draft' },
    after: {
      status: sourcePayslipId !== null ? 'applied' : 'draft',
      source_payslip_id: sourcePayslipId,
      target_payslip_id: targetPayslipId,
      moved_sum: movedSum.toString(),
    },
    reason,
    reasonCodeId: null,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

/**
 * INV-10's reversal: the moved source lines return to `payable = true` /
 * `source_status = null`, and REVERSAL lines are written — a `transfer_in` on the
 * source of +Σ and a `transfer_out` on the target of −Σ, both carrying the
 * `transfer_id` — so the two original transfer lines and their reversals stay as
 * evidence (nothing is deleted) and both slips net back to their pre-transfer figures.
 */
async function reverseMove(tx: Tx, transfer: TransferDbRow, transferId: string): Promise<void> {
  const sourceSlipId = transfer.source_payslip_id
  const targetSlipId = transfer.target_payslip_id

  if (sourceSlipId !== null) {
    const sourceSlip = await loadPayslip(tx, sourceSlipId)
    if (sourceSlip) assertSlipWritable(sourceSlip)
    const { rows } = await tx.query<{ amount: string }>(
      `SELECT amount::text AS amount FROM payslip_line
        WHERE payslip_id = $1 AND transfer_id = $2 AND line_type = 'transfer_out'
        ORDER BY sequence`,
      [sourceSlipId, transferId],
    )
    const movedSum = Money.sum(
      rows.map((row) => Money.of(row.amount, 4)),
      4,
    ).abs()
    try {
      await tx.query(
        `UPDATE payslip_line
            SET payable = true, source_status = NULL, transfer_id = NULL
          WHERE payslip_id = $1 AND transfer_id = $2 AND source_status = 'transferred'`,
        [sourceSlipId, transferId],
      )
    } catch (error) {
      mapFrozen(error, sourceSlipId, sourceSlip?.period_ref ?? null)
    }
    if (sourceSlip) {
      await insertTransferLine(
        tx,
        sourceSlip,
        {
          lineType: 'transfer_in',
          hourClass: null,
          quantitySeconds: null,
          quantity: null,
          unitRate: null,
          exactAmount: movedSum.toString(),
          ruleId: null,
          sequence: 0,
        },
        transferId,
      )
      await rederiveTransferTotals(tx, sourceSlipId)
    }
  }

  if (targetSlipId !== null) {
    const targetSlip = await loadPayslip(tx, targetSlipId)
    if (targetSlip) assertSlipWritable(targetSlip)
    const { rows } = await tx.query<{ amount: string }>(
      `SELECT amount::text AS amount FROM payslip_line
        WHERE payslip_id = $1 AND transfer_id = $2 AND line_type = 'transfer_in'
        ORDER BY sequence`,
      [targetSlipId, transferId],
    )
    const targetSum = Money.sum(
      rows.map((row) => Money.of(row.amount, 4)),
      4,
    )
    if (targetSlip) {
      await insertTransferLine(
        tx,
        targetSlip,
        {
          lineType: 'transfer_out',
          hourClass: null,
          quantitySeconds: null,
          quantity: null,
          unitRate: null,
          exactAmount: targetSum.neg().toString(),
          ruleId: null,
          sequence: 0,
        },
        transferId,
      )
      await rederiveTransferTotals(tx, targetSlipId)
    }
  }

  await supersedeSettlements(
    tx,
    [sourceSlipId, targetSlipId].filter((value): value is string => value !== null),
  )
}
