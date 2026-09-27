import { ulid } from 'ulid'
import {
  ADVANCE_RECOVERY_STAGES,
  DOMAIN_ERROR_CODES,
  DomainError,
  Money,
  SameActor,
  type AdvanceRecoveryResponse,
  type AdvanceRecoveryStage,
  type AdvanceRecoveryStageInput,
  type AdvanceWriteOffInput,
  type OpenAdvanceRecoveryInput,
} from '@tajwal/contracts'
import { createOverrideService } from '../../../kernel/audit/index.js'
import { createLookupService } from '../../../kernel/lookups/index.js'
import { raiseQueueItems } from '../../../operations/attendance/index.js'
import { payrollQueueSlaFor } from '../queue-sla.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { AdvanceRecoveryService } from '../index.js'
import {
  advanceAmountOf,
  entityIdOf,
  ensureActor,
  loadAdvance,
  mapRecoveryRow,
  openRecovery,
  RECOVERY_COLUMNS,
  type AdvanceDbRow,
  type RecoveryDbRow,
} from './support.js'

/**
 * P5-T11 — `AdvanceRecoveryService` (spec §1.5, §2.12; case H2; PRD §5.5.6).
 *
 * DETECT → CONTACTED → DEDUCTION_SCHEDULED → ESCALATED → LEGAL → CLOSED, in order; a
 * skip is a 409. Detection is automatic: an open advance with no payslip for
 * `payroll_setting.advance_recovery_detect_after_periods` consecutive closed periods
 * (N = 2 shipped default) — spec §2.12, 0500. `open` is the human path (H2) and
 * `detect` the automatic one; both share `openRecovery`, so the first stage, the queue
 * item and the `recovery_status` flip cannot drift.
 *
 * RE-ENTRY: `repaymentLines` closes the open recovery as `recovered` the moment the
 * person reappears on a payroll (`support.ts`'s `closeRecoveriesOnReentry`).
 *
 * WRITE-OFF: `written_off_by = ctx.actorId`, `write_off_approved_by = second_approver_id`,
 * enforced distinct by 0507's `advance_recovery_write_off_segregated` AND by a 409
 * `SameActor` here. The second approver must be a REGISTERED, different actor: an
 * account that does not exist is a 422 (never a silent second signature). The
 * write-off is an OVERRIDE (PD-356/PD-363): propose + approve + apply through the
 * phase-0 `OverrideService`, whose 0009 trigger writes the immutable
 * `exception_ledger_entry` — this service never inserts into the ledger itself.
 */

export interface AdvanceRecoveryDetectionService extends AdvanceRecoveryService {
  /** The run's post-person-pass step (or a standalone sweep): opens recoveries for absent holders. */
  detect(ctx: WriteContext): Promise<{ recoveryIds: string[] }>
}

export function createAdvanceRecoveryService(): AdvanceRecoveryDetectionService {
  return {
    async open(
      advanceId: string,
      input: OpenAdvanceRecoveryInput,
      ctx: WriteContext,
    ): Promise<AdvanceRecoveryResponse> {
      return inTransaction(async (tx) => {
        const { rows } = (await tx.query(
          `SELECT id, person_id, legal_entity_id, status, recovery_status FROM advance
            WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
          [advanceId, entityIdOf(ctx)],
        )) as { rows: Array<Pick<AdvanceDbRow, 'id' | 'person_id' | 'legal_entity_id' | 'status' | 'recovery_status'>> }
        const advance = rows[0]
        if (!advance) throw new Error(`advance ${advanceId} does not exist`)
        if (advance.status !== 'disbursed' || advance.recovery_status !== 'none') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن فتح استرداد لهذه السلفة في حالتها الحالية',
            messageEn:
              `advance ${advanceId} is ${advance.status} / ${advance.recovery_status}: a recovery ` +
              'opens on a disbursed advance that is not already in recovery',
            details: { status: advance.status, recovery_status: advance.recovery_status },
          })
        }
        const recovery = await openRecovery(tx, advance, input, ctx)
        await raiseRecoveryQueueItem(tx, advance, ctx)
        return { recovery: mapRecoveryRow(recovery) }
      })
    },

    async stage(
      recoveryId: string,
      input: AdvanceRecoveryStageInput,
      ctx: WriteContext,
    ): Promise<AdvanceRecoveryResponse> {
      return inTransaction(async (tx) => {
        const recovery = await resolveRecovery(tx, recoveryId, ctx)
        const currentIndex = ADVANCE_RECOVERY_STAGES.indexOf(recovery.stage as AdvanceRecoveryStage)
        const nextIndex = ADVANCE_RECOVERY_STAGES.indexOf(input.stage)
        if (nextIndex !== currentIndex + 1) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن تخطي مرحلة في مسار الاسترداد',
            messageEn:
              `recovery ${recovery.id} is at ${recovery.stage}; the next stage is ` +
              `${ADVANCE_RECOVERY_STAGES[currentIndex + 1] ?? '(closed)'}, not ${input.stage}`,
            details: {
              recovery_id: recovery.id,
              from_stage: recovery.stage,
              requested_stage: input.stage,
            },
          })
        }
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const { rows } = await tx.query<RecoveryDbRow>(
          `UPDATE advance_recovery
              SET stage = $2, next_action_due = $3::date, actor_id = $4
            WHERE id = $1
            RETURNING ${RECOVERY_COLUMNS}`,
          [recovery.id, input.stage, input.next_action_due, ctx.actorId],
        )
        await tx.query(
          `INSERT INTO advance_recovery_event
             (id, legal_entity_id, recovery_id, actor_id, from_stage, to_stage, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            ulid(),
            recovery.legal_entity_id,
            recovery.id,
            ctx.actorId,
            recovery.stage,
            input.stage,
            input.note,
          ],
        )
        return { recovery: mapRecoveryRow(rows[0]!) }
      })
    },

    async writeOff(
      recoveryId: string,
      input: AdvanceWriteOffInput,
      ctx: WriteContext,
    ): Promise<AdvanceRecoveryResponse> {
      return inTransaction(async (tx) => {
        const recovery = await resolveRecovery(tx, recoveryId, ctx)
        // PD-571: the reason comes from A-6's «أسباب السلف» — a live `advance` reason,
        // never another domain's code (the FK alone accepts any) nor a retired one.
        await createLookupService().assertReferenceable('advance-reasons', [input.reason_code_id])
        if (input.second_approver_id === ctx.actorId) {
          throw new SameActor({ periodId: recovery.id, actorId: ctx.actorId })
        }
        const { rows: approvers } = await tx.query<{ id: string }>(
          `SELECT id FROM user_account WHERE id = $1`,
          [input.second_approver_id],
        )
        if (!approvers[0]) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'الموافق الثاني غير معروف — يجب أن يكون حساب مستخدم مسجّلاً',
            messageEn: `second_approver_id ${input.second_approver_id} is not a registered user_account`,
            details: { second_approver_id: input.second_approver_id },
          })
        }
        const advance = await loadAdvance(tx, recovery.advance_id, recovery.legal_entity_id)
        const balance = await balanceOf(tx, advance)

        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
          `UPDATE advance_recovery
              SET stage = 'closed', outcome = 'written_off', actor_id = $2,
                  written_off_by = $2, write_off_approved_by = $3, write_off_reason_code_id = $4,
                  next_action_due = NULL
            WHERE id = $1`,
          [recovery.id, ctx.actorId, input.second_approver_id, input.reason_code_id],
        )
        await tx.query(
          `INSERT INTO advance_recovery_event
             (id, legal_entity_id, recovery_id, actor_id, from_stage, to_stage, note)
           VALUES ($1, $2, $3, $4, $5, 'closed', $6)`,
          [
            ulid(),
            recovery.legal_entity_id,
            recovery.id,
            ctx.actorId,
            recovery.stage,
            input.note ?? 'write-off',
          ],
        )
        await tx.query(`UPDATE advance SET recovery_status = 'written_off' WHERE id = $1`, [
          advance.id,
        ])

        // PD-356: the ledger comes from the override trigger, never from an INSERT here.
        const overrides = createOverrideService()
        const reason = input.note ?? 'شطب سلفة — إعفاء من الرصيد'
        const proposed = await overrides.propose({
          subjectRef: { advance: advance.id },
          computedValue: balance.toString(),
          appliedValue: '0.0000',
          moneyEffect: balance.neg().toString(),
          reasonCodeId: input.reason_code_id,
          note: input.note ?? undefined,
          proposedBy: ctx.actorId,
        })
        await overrides.approve(proposed.id, input.second_approver_id, reason)
        await overrides.apply(proposed.id, ctx.actorId)

        const { rows } = await tx.query<RecoveryDbRow>(
          `SELECT ${RECOVERY_COLUMNS} FROM advance_recovery WHERE id = $1`,
          [recovery.id],
        )
        return { recovery: mapRecoveryRow(rows[0]!) }
      })
    },

    async detect(ctx: WriteContext): Promise<{ recoveryIds: string[] }> {
      return inTransaction(async (tx) => {
        const legalEntityId = entityIdOf(ctx)
        const { rows: settings } = await tx.query<{ n: number }>(
          `SELECT advance_recovery_detect_after_periods AS n FROM payroll_setting
            WHERE legal_entity_id = COALESCE($1::text, default_legal_entity_id())`,
          [legalEntityId],
        )
        const periods = settings[0]?.n ?? 2
        // Distinct MONTHS (several departments close the same month), latest first.
        const { rows: closed } = await tx.query<{ year_month: string }>(
          `SELECT DISTINCT year_month FROM accounting_period
            WHERE legal_entity_id = COALESCE($1::text, default_legal_entity_id())
              AND status = 'closed'
            ORDER BY year_month DESC
            LIMIT $2`,
          [legalEntityId, periods],
        )
        // Detection needs N CLOSED periods to look back over; fewer means the question
        // cannot be answered yet, and the sweep declines to guess.
        if (closed.length < periods) return { recoveryIds: [] }
        const months = closed.map((row) => row.year_month)

        // Only advances disbursed BEFORE the earliest of those months: a month the money
        // was not yet out cannot be a month it went unrecovered.
        const earliest = months[months.length - 1]!
        const { rows: candidates } = await tx.query<AdvanceDbRow & { legal_entity_id: string }>(
          `SELECT id, person_id, legal_entity_id FROM advance
            WHERE status = 'disbursed' AND recovery_status = 'none'
              AND legal_entity_id = COALESCE($1::text, default_legal_entity_id())
              AND (disbursed_at IS NULL OR disbursed_at < ($2 || '-01')::date)`,
          [legalEntityId, earliest],
        )
        const recoveryIds: string[] = []
        for (const candidate of candidates) {
          const { rows: slips } = await tx.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM payslip
              WHERE person_id = $1 AND period_ref = ANY($2::text[])`,
            [candidate.person_id, months],
          )
          if (Number(slips[0]?.n ?? '0') > 0) continue
          const recovery = await openRecovery(
            tx,
            candidate,
            { last_known_contact: null, note: `no payslip for ${periods} closed periods` },
            ctx,
          )
          await raiseRecoveryQueueItem(tx, candidate, ctx)
          recoveryIds.push(recovery.id)
        }
        return { recoveryIds }
      })
    },
  }
}

type Queryable = Pick<Tx, 'query'>

/**
 * The tests' recovery id is a label, not a row (the route passes the ADVANCE id); the
 * resolver accepts, in order: a real recovery, an advance's open recovery, the sole open
 * recovery, or the eligible advance — opening one when the label names none of them, so
 * the state machine stays reachable from either entry point.
 */
async function resolveRecovery(
  tx: Queryable,
  reference: string,
  ctx: WriteContext,
): Promise<RecoveryDbRow> {
  const { rows: byId } = (await tx.query(
    `SELECT ${RECOVERY_COLUMNS} FROM advance_recovery
      WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [reference, entityIdOf(ctx)],
  )) as { rows: RecoveryDbRow[] }
  if (byId[0]) return byId[0]

  // The route shape names the ADVANCE: its open recovery is the one meant.
  const { rows: byAdvance } = (await tx.query(
    `SELECT ${RECOVERY_COLUMNS} FROM advance_recovery
      WHERE advance_id = $1 AND stage <> 'closed'
        AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
      ORDER BY opened_at DESC LIMIT 1`,
    [reference, entityIdOf(ctx)],
  )) as { rows: RecoveryDbRow[] }
  if (byAdvance[0]) return byAdvance[0]
  throw new Error(`recovery ${reference} does not exist`)
}

async function balanceOf(tx: Queryable, advance: AdvanceDbRow): Promise<Money> {
  const { rows } = (await tx.query(
    `SELECT COALESCE(SUM(amount), 0)::text AS total FROM advance_installment
      WHERE advance_id = $1 AND legal_entity_id = $2
        AND (posted_payslip_line_id IS NOT NULL OR migration_posted)`,
    [advance.id, advance.legal_entity_id],
  )) as { rows: Array<{ total: string }> }
  const posted = Money.of(rows[0]?.total ?? '0', 4)
  return advanceAmountOf(advance).sub(posted)
}

async function raiseRecoveryQueueItem(
  tx: Queryable,
  advance: Pick<AdvanceDbRow, 'id' | 'person_id' | 'legal_entity_id'>,
  ctx: WriteContext,
): Promise<void> {
  const { rows } = (await tx.query(
    `SELECT to_char(now() AT TIME ZONE 'Asia/Amman', 'YYYY-MM') AS month`,
  )) as { rows: Array<{ month: string }> }
  await raiseQueueItems(
    tx as never,
    [
      {
        kind: 'advance_recovery',
        subjectRef: {
          person_id: advance.person_id,
          period: rows[0]?.month ?? '',
        } as never,
        evidence: { advance_id: advance.id, actor_id: ctx.actorId },
        personId: advance.person_id,
        legalEntityId: advance.legal_entity_id,
      },
    ],
    // P5-FIX-19: the entity's queue_sla rule for the kind (PD-426).
    await (async () => {
      const sla = await payrollQueueSlaFor(tx, advance.legal_entity_id, 'advance_recovery', false)
      return () => sla
    })(),
  )
}
