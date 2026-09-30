import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Money,
  SameActor,
  validateChannelData,
  type DisbursementProfile,
  type HoldPaymentInstructionInput,
  type PaymentChannel,
  type PaymentInstructionRow,
  type PaymentListTotals,
  type PaymentScopesResponse,
  type PaymentsQuery,
  type PaymentsResponse,
  type PutPaymentChannelDataInput,
  type SettlementRow,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { createDisbursementService } from '../../kernel/identity/onboarding/index.js'
import { effectiveIdentities, scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import { type Tx } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import type { PaymentInstructionService } from './index.js'
import {
  lastDayOfMonth,
  ensureActor,
  INSTRUCTION_READ_COLUMNS,
  mapInstructionRow,
  run,
  scopeFor,
  type DisbursementWriteContext,
} from './support.js'

/**
 * T13 — `PaymentInstructionService` (spec §1.7, §2.16; FR-PAY-17, PD-375, PD-365).
 *
 * ONE instruction per settlement (0510's UNIQUE). Its `amount` IS the settlement's
 * `net_payable` — a typed figure is impossible: the P5003 trigger reads the settlement and
 * refuses a mismatch, so the payment layer can never invent an amount.
 *
 * CHANNEL AND STATUS ARE SEPARATE (FR-PAY-17a). The channel and the coordinates are copied
 * from `person_disbursement_profile` as of the settlement's PERIOD END at creation and never
 * re-read afterwards (PD-375) — a later profile change must not rewrite a filed instruction.
 *
 * PD-365: `incomplete` is decided by `validateChannelData().ok`, not by its `missing` list.
 * A present-but-invalid value (a name in the phone column, I4) is as incomplete as a missing
 * one; the instruction is LISTED and never in a payment file.
 *
 * INV-14: release requires a different actor from the holder. The service answers `SameActor`
 * first; `payment_instruction_hold_release_segregated` is the second rail.
 */

/**
 * The phase-1 column's channel value → the phase-5 payment channel (PD-357 ASCII codes).
 * The four payable channels map to themselves because 0104 already stores ASCII; `cheque` is
 * the one profile value with no payment-channel analogue (0510's CHECK has four values), so it
 * rides the bank file — a cheque is a bank instrument — and is stated here rather than silently
 * dropped.
 */
export function paymentChannelFor(channel: DisbursementProfile['channel']): PaymentChannel {
  switch (channel) {
    case 'bank':
    case 'cheque':
      return 'bank'
    case 'cash':
      return 'cash'
    case 'exchange_house':
      return 'exchange_house'
    case 'wallet':
      return 'wallet'
  }
}

/**
 * The `channel_data` shape spec §1.7 names, copied from the profile (PD-375). Every channel's
 * required fields are present as keys so `validateChannelData` can NAME what is absent; a
 * channel the profile cannot complete (cash has no voucher until a cashier fills it,
 * exchange-house has no `recipient_reference` column at all) becomes `incomplete`, which is
 * the point (I6: 141,220 JOD went out with no coordinates).
 */
export function channelDataFor(
  channel: PaymentChannel,
  profile: DisbursementProfile,
): Record<string, unknown> {
  switch (channel) {
    case 'bank':
      return {
        bank_id: profile.bank_id,
        iban: profile.iban,
        swift: profile.swift,
        account_name: profile.account_name_en,
      }
    case 'wallet':
      return { provider: profile.wallet_provider, phone: profile.wallet_phone }
    case 'exchange_house':
      return { exchange_house: profile.exchange_house }
    case 'cash':
      return {}
  }
}

/** The settlement's period end: a cycle's `period_end`, else the last day of `period_ref`. */
async function settlementPeriodEnd(settlement: SettlementRow, tx: Tx): Promise<string> {
  if (settlement.pay_cycle_id) {
    const { rows } = await tx.query<{ period_start: string; period_end: string | null }>(
      `SELECT to_char(period_start, 'YYYY-MM-DD') AS period_start,
              to_char(period_end, 'YYYY-MM-DD') AS period_end
         FROM pay_cycle WHERE id = $1`,
      [settlement.pay_cycle_id],
    )
    const cycle = rows[0]
    if (cycle) return cycle.period_end ?? cycle.period_start
  }
  return lastDayOfMonth(settlement.period_ref)
}

export function createPaymentInstructionService(): PaymentInstructionService {
  return {
    async create(settlement, ctx): Promise<PaymentInstructionRow> {
      return run(async (tx) => {
        if (settlement.net_payable === null) {
          throw new Error(
            `payment instruction: settlement ${settlement.id} has no net_payable — settle() must run first`,
          )
        }
        const asOf = await settlementPeriodEnd(settlement, tx)
        const profile = await createDisbursementService().get(settlement.person_id, asOf)
        // A person mobilized this morning has no profile yet; the instruction is still
        // LISTED (cash, empty coordinates) and never paid until the coordinates land.
        const channel: PaymentChannel = profile ? paymentChannelFor(profile.channel) : 'cash'
        const channelData = profile ? channelDataFor(channel, profile) : {}
        const validation = validateChannelData(channel, channelData)
        const status = validation.ok ? 'normal' : 'incomplete'

        const id = ulid()
        await tx.query(
          `INSERT INTO payment_instruction
             (id, legal_entity_id, settlement_id, person_id, channel, status, amount, channel_data)
           VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::jsonb)
           RETURNING *`,
          [
            id,
            settlement.legal_entity_id,
            settlement.id,
            settlement.person_id,
            channel,
            status,
            settlement.net_payable,
            JSON.stringify(channelData),
          ],
        )
        const insertedRow = await loadInstructionForUpdate(tx, id, ctx as DisbursementWriteContext)
        const row = mapInstructionRow(insertedRow)

        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: row.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'payment_instruction',
          entityId: row.id,
          action: 'create',
          before: null,
          after: row as unknown as Record<string, unknown>,
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        return row
      })
    },

    /** P-10's picker uses the same settlement period that the list filters on. */
    async scopes(ctx: ScopeContext): Promise<PaymentScopesResponse> {
      const query = scoped(
        {
          text: `SELECT DISTINCT s.period_ref
                   FROM payment_instruction pi
                   JOIN settlement s ON s.id = pi.settlement_id`,
          values: [],
        },
        ctx,
        { legal_entity: 'pi.legal_entity_id' },
      )
      const { rows } = await appPool().query<{ period_ref: string }>(
        `${query.text} ORDER BY s.period_ref DESC`,
        query.values,
      )
      return { scopes: rows.map((row) => String(row.period_ref)) }
    },

    /**
     * P5-FIX-01 — `GET /payments?scope=&channel=&status=` (PD-94): the scoped instruction
     * list. `scope` narrows on the settlement's `period_ref`; `channel`/`status` are the
     * instruction's own columns. `payment_instruction` has no `created_at`, so the
     * deterministic order is the time-ordered ULID `id DESC`.
     */
    async list(ctx: ScopeContext, query: PaymentsQuery): Promise<PaymentsResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      if (query.scope !== undefined) {
        values.push(query.scope)
        conditions.push(`s.period_ref = $${values.length}`)
      }
      if (query.channel !== undefined) {
        values.push(query.channel)
        conditions.push(`pi.channel = $${values.length}`)
      }
      if (query.status !== undefined) {
        values.push(query.status)
        conditions.push(`pi.status = $${values.length}`)
      }
      const scopedQuery = scoped(
        {
          text: `SELECT ${INSTRUCTION_READ_COLUMNS}
                   FROM payment_instruction pi
                   JOIN settlement s ON s.id = pi.settlement_id
                   JOIN person p ON p.id = pi.person_id
                   LEFT JOIN user_account held ON held.id = pi.held_by
                   LEFT JOIN user_account released ON released.id = pi.released_by
                   LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id${
                     conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
                   }`,
          values,
        },
        ctx,
        { legal_entity: 'pi.legal_entity_id' },
      )
      const result = await pagedList<PaymentInstructionRow, PaymentListTotals>(appPool(), {
        select: 'payments.*',
        from: '(' + scopedQuery.text + ') AS payments',
        values: scopedQuery.values,
        orderBy: ['id DESC'],
        aggregates: {
          amount_total: "to_char(COALESCE(sum(amount), 0)::numeric(18,4), 'FM99999999999990.0000')",
          by_channel: "COALESCE((SELECT jsonb_object_agg(channel, jsonb_build_object('count', channel_count, 'amount_total', channel_amount)) FROM (SELECT channel, count(*)::int AS channel_count, to_char(COALESCE(sum(amount), 0)::numeric(18,4), 'FM99999999999990.0000') AS channel_amount FROM filtered GROUP BY channel) channel_totals), '{}'::jsonb)",
          // E2E-R02-015: what `generate()` would actually file for this scope+channel —
          // over the WHOLE filtered set, never the page — so P-10 can disable "تصدير ملف
          // الدفع" before an empty-file request ever reaches the server.
          eligible_count: "count(*) FILTER (WHERE status = 'normal' AND payment_file_id IS NULL AND amount > 0)::int",
        },
        mapRow: (raw) => mapInstructionRow(raw),
        mapTotals: (raw) => ({
          amount_total: String(raw.amount_total ?? '0.0000'),
          by_channel: raw.by_channel && typeof raw.by_channel === 'object'
            ? raw.by_channel as PaymentListTotals['by_channel']
            : {},
          eligible_count: Number(raw.eligible_count ?? 0),
        }),
        page: pageOf(query),
      })
      return result
    },

    async hold(id, input: HoldPaymentInstructionInput, ctx): Promise<PaymentInstructionRow> {
      return run(async (tx) => {
        const row = await loadInstructionForUpdate(tx, id, ctx)
        const current = mapInstructionRow(row)
        if (current.payment_file_id !== null) {
          // E2E-R02-011: holding a filed instruction is a status mutation, and the file's
          // bytes would stop matching it. Which escape hatch applies depends on the file:
          // a generated file is VOIDED, a transmitted one is RECALLED (runbook 4).
          const generated = current.payment_file_status === 'generated'
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.BlockingItems,
            status: 409,
            messageAr: generated
              ? 'هذه الدفعة ضمن ملف دفع مُولَّد — ألغِ ملف الدفع أولًا ثم أوقف الصرف'
              : 'الدفعة داخل ملف مُرسل — المسار هو الاستدعاء، لا الإيقاف',
            messageEn:
              `payment instruction ${id} is in file ${current.payment_file_id} ` +
              `(${current.payment_file_status ?? 'unknown'}); void a generated file, recall a transmitted one`,
            details: {
              payment_file_id: current.payment_file_id,
              payment_file_status: current.payment_file_status ?? null,
            },
          })
        }

        // PD-591: zero net cannot be parked; fail before suspense_balance's amount > 0 CHECK.
        if (Money.of(String(current.amount), 2).isZero()) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ZeroAmountInstruction,
            status: 409,
            messageAr: 'لا يمكن حجز تعليمة دفع بصافي صفري؛ لا يوجد مبلغ يُرحَّل إلى الأمانات',
            messageEn: `payment instruction ${id} has zero net and cannot be held in suspense`,
            details: { instruction_id: id, amount: current.amount },
          })
        }

        const suspenseId = ulid()
        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
          `INSERT INTO suspense_balance
             (id, legal_entity_id, person_id, amount, reason, source, source_ref)
           VALUES ($1, $2, $3, $4::numeric, $5, 'hold', $6)`,
          [
            suspenseId,
            current.legal_entity_id,
            current.person_id,
            current.amount,
            'hold',
            current.id,
          ],
        )

        await tx.query(
          `UPDATE payment_instruction
              SET status = 'موقف', held_by = $2, held_at = now(),
                  held_reason_code_id = $3, suspense_balance_id = $4
            WHERE id = $1
            RETURNING *`,
          [id, ctx.actorId, input.reason_code_id, suspenseId],
        )
        const heldRow = await loadInstructionForUpdate(tx, id, ctx as DisbursementWriteContext)
        const held = mapInstructionRow(heldRow)
        await auditInstruction(ctx, 'update', held, current as unknown as Record<string, unknown>)
        return held
      })
    },

    async release(id, ctx): Promise<PaymentInstructionRow> {
      return run(async (tx) => {
        const row = await loadInstructionForUpdate(tx, id, ctx)
        const current = mapInstructionRow(row)
        if (current.status !== 'موقف') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يوجد إيقاف على هذه الدفعة',
            messageEn: `payment instruction ${id} is not held (status ${current.status})`,
            details: { status: current.status },
          })
        }
        // INV-14: the holder may not release their own hold, and segregation SURVIVES
        // delegation (spec §2.8, INV-14-portal): a delegate acting for the holder — or
        // who the holder delegated FOR — cannot release it either, even when the
        // delegate also holds `disbursement.instruction.release` independently. The
        // CHECK (`payment_instruction_hold_release_segregated`, 0510) is the rail; the
        // service answers first so the refusal is a named 409 and not a 23514.
        const releaserIdentities = await effectiveIdentities(tx, ctx.actorId, today())
        if (current.held_by !== null && releaserIdentities.has(current.held_by)) {
          throw new SameActor({ periodId: id, actorId: ctx.actorId })
        }

        // Release RESUMES a normal instruction. INV-14's spec asserts `normal` for a held
        // cash row whose only coordinate is its voucher number, so release does NOT re-run
        // the per-channel schema: `incomplete` is decided at create()/setChannelData(), where
        // the coordinates are written (PD-365), not by a hold being lifted.
        const status = 'normal'
        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
          `UPDATE payment_instruction
              SET status = $2, released_by = $3, released_at = now()
            WHERE id = $1
            RETURNING *`,
          [id, status, ctx.actorId],
        )
        if (current.suspense_balance_id) {
          await tx.query(
            `UPDATE suspense_balance
                SET cleared_at = now(), cleared_by = $2, cleared_to_ref = $3
              WHERE id = $1`,
            [current.suspense_balance_id, ctx.actorId, id],
          )
        }
        const releasedRow = await loadInstructionForUpdate(tx, id, ctx as DisbursementWriteContext)
        const released = mapInstructionRow(releasedRow)
        await auditInstruction(ctx, 'update', released, current as unknown as Record<string, unknown>)
        return released
      })
    },

    async setChannelData(
      id,
      input: PutPaymentChannelDataInput,
      ctx,
    ): Promise<PaymentInstructionRow> {
      return run(async (tx) => {
        const row = await loadInstructionForUpdate(tx, id, ctx)
        const current = mapInstructionRow(row)
        // E2E-R02-011 (owner ruling 28 Sep 2026): an instruction inside a file is FROZEN
        // until that file is voided (generated) or recalled (transmitted). Any channel-data
        // change — a coordinate, the channel itself, or a value that would make the row
        // incomplete — would make the stored bytes and their sha256 describe something
        // other than the live row, which is exactly what the file's digest exists to
        // prevent. The old check only refused making a filed instruction incomplete; a
        // valid-coordinate edit slipped through and broke the file's evidence.
        if (current.payment_file_id !== null) {
          const generated = current.payment_file_status === 'generated'
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.BlockingItems,
            status: 409,
            messageAr: generated
              ? 'هذه الدفعة ضمن ملف دفع مُولَّد — ألغِ ملف الدفع أولًا ثم عدّل'
              : 'هذه الدفعة ضمن ملف دفع أُرسل — استدعِ الملف أولًا ثم عدّل',
            messageEn:
              `payment instruction ${id} is in file ${current.payment_file_id} ` +
              `(${current.payment_file_status ?? 'unknown'}); edit after the file is voided or recalled`,
            details: {
              payment_file_id: current.payment_file_id,
              payment_file_status: current.payment_file_status ?? null,
            },
          })
        }
        // `channel` and `channel_data` are written together: the body names the channel its
        // data is for, and the pair is what `validateChannelData` judges.
        const channel = input.channel
        const channelData = input.channel_data
        const validation = validateChannelData(channel, channelData)
        // A held instruction stays موقف: correcting its coordinates is not a release, which
        // is a separate, segregated act (INV-14).
        const status =
          current.status === 'موقف'
            ? 'موقف'
            : validation.ok
              ? 'normal'
              : 'incomplete'
        await tx.query(
          `UPDATE payment_instruction
              SET channel = $2, channel_data = $3::jsonb, status = $4
            WHERE id = $1
            RETURNING *`,
          [id, channel, JSON.stringify(channelData), status],
        )
        const updatedRow = await loadInstructionForUpdate(tx, id, ctx as DisbursementWriteContext)
        const updated = mapInstructionRow(updatedRow)
        await auditInstruction(ctx, 'update', updated, current as unknown as Record<string, unknown>)
        return updated
      })
    },
  }
}

async function loadInstructionForUpdate(
  tx: Tx,
  id: string,
  ctx: DisbursementWriteContext,
): Promise<Record<string, unknown>> {
  const query = scoped(
    {
      text: `SELECT ${INSTRUCTION_READ_COLUMNS}
               FROM payment_instruction pi
               JOIN settlement s ON s.id = pi.settlement_id
               JOIN person p ON p.id = pi.person_id
               LEFT JOIN user_account held ON held.id = pi.held_by
               LEFT JOIN user_account released ON released.id = pi.released_by
               LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id
              WHERE pi.id = $1`,
      values: [id],
    },
    scopeFor(ctx),
    { legal_entity: 'pi.legal_entity_id' },
  )
  const locked = { text: `${query.text} FOR UPDATE OF pi`, values: query.values }
  const { rows } = await tx.query(locked.text, locked.values)
  const row = rows[0]
  if (!row) throw new Error(`payment instruction ${id} does not exist`)
  return row as Record<string, unknown>
}

async function auditInstruction(
  ctx: DisbursementWriteContext,
  action: 'update' | 'create',
  after: PaymentInstructionRow,
  before: Record<string, unknown> | null,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId: after.legal_entity_id,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'payment_instruction',
    entityId: after.id,
    action,
    before,
    after: after as unknown as Record<string, unknown>,
    reason: ctx.reason ?? null,
    reasonCodeId: after.held_reason_code_id,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}
