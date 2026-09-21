import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Money,
  NegativeNet,
  truncate,
  type CreateSettlementInput,
  type SettleSettlementResponse,
  type SettlementResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { type Tx } from '../../platform/db/tx.js'
import { appPool } from '../../platform/db/pool.js'
import type { SettlementService } from './index.js'
import { createPaymentInstructionService } from './instruction.service.js'
import {
  ensureActor,
  SETTLEMENT_READ_COLUMNS,
  mapSettlementRow,
  run,
  scopeFor,
  type DisbursementWriteContext,
} from './support.js'

/**
 * T13 — `SettlementService` (spec §1.7, §2.14, §2.16, §2.17; INV-6, BR-13, FR-PAY-16,
 * PD-374, PD-375).
 *
 * `assemble` gathers EVERY slip the person is being paid for together — the monthly halves of
 * a free-date cycle AND the sibling slips of concurrent contracts — into ONE payment entity,
 * so the multi-contract person gets one instruction and `TRUNC(net, 2)` has a single place to
 * land. gross/deductions/net are Money.sum at 4 dp: SUMS, never truncations.
 *
 * WHICH RUN'S SLIPS (spec §2.17). For a monthly period the slips are those of the period's
 * PAYMENT version; when a period has no payment version yet, its LATEST completed run's slips
 * stand in, so an audit/post-audit run can be assembled before the close freezes the payment
 * version. For a cycle the same rule applies per participating accounting period — the cycle's
 * runs are selected payment-first, latest sequence, and the halves are whatever periods those
 * runs name. A HALTED run is a finished run whose halt is per person (spec §2.1: `halt(person,
 * reason)`, the run's status is the roll-up) — its computed slips settle like a completed
 * run's, and the halted person's own slips are excluded by the slip-status filter (P5-FIX-05 d).
 *
 * `settle` is INV-6's SECOND and LAST truncation site — the ONLY `truncate` call in this
 * module. It runs in ONE transaction that sets `tajwal.settle_write = 'on'` transaction-locally
 * (P5002 otherwise), writes `net_payable = trunc(net, 2)` (the CHECK
 * `settlement_net_payable_is_truncated_net` decides WHAT may be written), creates the payment
 * instruction (the P5003 trigger makes its amount this exact figure), and moves every
 * constituent slip's `status` to `settled` — STATUS ONLY, because a frozen run is otherwise
 * immutable (PD-374).
 */

const SLIP_STATUSES = `('computed','approved')`

function slipMoney(slips: ReadonlyArray<Record<string, unknown>>, column: string): string {
  return Money.sum(
    slips.map((slip) => Money.of(String(slip[column]), 4)),
    4,
  ).toString()
}

/** A `date` column from pg may arrive as a Date; render the business date it names. */
function businessDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value)
}

export function createSettlementService(): SettlementService {
  return {
    async assemble(input: CreateSettlementInput, ctx): Promise<SettlementResponse> {
      const writeCtx = ctx as DisbursementWriteContext
      const scope = scopeFor(writeCtx)
      return run(async (tx) => {
        let periodRef: string
        let workPackageIds: string[] = []
        let legalEntityId: string | undefined = writeCtx.legalEntityId
        let slips: Record<string, unknown>[]

        if (input.pay_cycle_id) {
          const cycle = await loadCycle(tx, input.pay_cycle_id, scope)
          periodRef = businessDate(cycle['period_end'] ?? cycle['period_start']).slice(0, 7)
          workPackageIds = Array.isArray(cycle['work_package_ids'])
            ? (cycle['work_package_ids'] as string[])
            : []
          legalEntityId = String(cycle['legal_entity_id'])
          slips = await cycleSlips(tx, input.pay_cycle_id, input.person_id, scope)
        } else {
          periodRef = input.period as string
          slips = await periodSlips(tx, input.period as string, input.person_id, scope)
          if (slips[0]) legalEntityId = String(slips[0]['legal_entity_id'])
        }

        if (slips.length === 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا توجد سلف (قسائم) قابلة للتسوية لهذا الشخص في هذه الفترة',
            messageEn:
              `no payable slips to assemble for person ${input.person_id} ` +
              `(${input.pay_cycle_id ? `cycle ${input.pay_cycle_id}` : `period ${periodRef}`}); ` +
              'a settlement aggregates slips a run produced, it never invents them',
            details: {
              person_id: input.person_id,
              period: periodRef,
              pay_cycle_id: input.pay_cycle_id ?? null,
            },
          })
        }

        // P5-FIX-02(a): the partial UNIQUE index (0518) is the rail over LIVE rows only.
        // A live (assembled/settled) row is returned as-is rather than minting a twin; a
        // SUPERSEDED row — the reopen path's leftover — leaves the index, so a fresh row is
        // inserted and the predecessor it replaced is pointed at the new id.
        const existing = await findExisting(tx, input.pay_cycle_id ?? null, input.person_id, periodRef, scope)
        const live = existing.find((row) => row['status'] !== 'superseded')
        if (live) {
          return { settlement: mapSettlementRow(live) }
        }
        // The most recent superseded row (ULID order) is the immediate predecessor.
        const predecessor = existing.find((row) => row['status'] === 'superseded')

        const id = ulid()
        await tx.query(
          `INSERT INTO settlement
             (id, legal_entity_id, pay_cycle_id, person_id, period_ref, payslip_ids,
              gross, deductions, net, work_package_ids)
           VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6::text[],
                   $7::numeric, $8::numeric, $9::numeric, $10::text[])
           RETURNING *`,
          [
            id,
            legalEntityId ?? null,
            input.pay_cycle_id ?? null,
            input.person_id,
            periodRef,
            slips.map((slip) => String(slip['id'])),
            slipMoney(slips, 'gross'),
            slipMoney(slips, 'deductions'),
            slipMoney(slips, 'net'),
            workPackageIds,
          ],
        )
        const storedSettlement = await loadSettlementScoped(tx, id, scope)
        if (!storedSettlement) throw new Error(`settlement ${id} does not exist`)
        const settlement = mapSettlementRow(storedSettlement)
        // P5-FIX-02(a): the superseded predecessor names its successor. `net_payable` is
        // untouched, so the P5002 guard's UPDATE branch stays silent (0510:107-109).
        if (predecessor) {
          await tx.query(
            `UPDATE settlement SET superseded_by_settlement_id = $2 WHERE id = $1`,
            [String(predecessor['id']), settlement.id],
          )
        }
        await auditSettlement(ctx as DisbursementWriteContext, 'create', settlement, null)
        return { settlement }
      })
    },

    async get(ctx, settlementId): Promise<SettlementResponse> {
      const row = await loadSettlementScoped(appPool(), settlementId, ctx)
      if (!row) throw new Error(`settlement ${settlementId} does not exist`)
      return { settlement: mapSettlementRow(row) }
    },

    async settle(settlementId, ctx): Promise<SettleSettlementResponse> {
      const writeCtx = ctx as DisbursementWriteContext
      const scope = scopeFor(writeCtx)
      return run(async (tx) => {
        const row = await lockSettlement(tx, settlementId, scope)
        const current = mapSettlementRow(row)

        if (current.status === 'settled') {
          const { rows } = await tx.query<{ id: string }>(
            `SELECT id FROM payment_instruction WHERE settlement_id = $1`,
            [settlementId],
          )
          if (rows[0]) {
            return { settlement: current, payment_instruction_id: rows[0].id }
          }
        }
        if (current.status === 'superseded') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'التسوية مُستبدلة — أعد التجميع بعد إعادة الفتح',
            messageEn:
              `settlement ${settlementId} is superseded (the reopen path); assemble a fresh one`,
            details: { settlement_id: settlementId },
          })
        }

        const net = Money.of(current.net, 4)
        if (net.isNegative()) {
          throw new NegativeNet({
            personId: current.person_id,
            period: current.period_ref,
            summedNet: current.net,
          })
        }
        // INV-6's second and LAST truncation site — the only `truncate()` call in this module.
        const payable = truncate(net, 2)

        // PD-356: transaction-local. Only settle() sets it (P5002 otherwise).
        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(`SELECT set_config('tajwal.settle_write', 'on', true)`)
        await tx.query(
          `UPDATE settlement
              SET net_payable = $2::numeric, status = 'settled',
                  settled_at = now(), settled_by = $3
            WHERE id = $1
            RETURNING *`,
          [settlementId, payable.toString(), ctx.actorId],
        )
        const settlementRow = await loadSettlementScoped(tx, settlementId, scope)
        if (!settlementRow) throw new Error(`settlement ${settlementId} does not exist`)
        const settlement = mapSettlementRow(settlementRow)

        const instruction = await createPaymentInstructionService().create(settlement, ctx)

        // PD-374: the frozen run's slips are immutable, but `payslip.status` is writable for
        // precisely this act. Status ONLY — never money, never lines.
        await tx.query(
          `UPDATE payslip SET status = 'settled'
            WHERE id = ANY($1::text[]) AND status IN ${SLIP_STATUSES}`,
          [settlement.payslip_ids],
        )

        await auditSettlement(writeCtx, 'update', settlement, current as unknown as Record<string, unknown>)
        return { settlement, payment_instruction_id: instruction.id }
      })
    },
  }
}

async function loadCycle(tx: Tx, cycleId: string, scope: ScopeContext): Promise<Record<string, unknown>> {
  const query = scoped(
    {
      text: `SELECT id, legal_entity_id, work_package_ids,
                    to_char(period_start, 'YYYY-MM-DD') AS period_start,
                    to_char(period_end, 'YYYY-MM-DD') AS period_end
               FROM pay_cycle WHERE id = $1`,
      values: [cycleId],
    },
    scope,
    { legal_entity: 'legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  const row = rows[0]
  if (!row) throw new Error(`pay cycle ${cycleId} does not exist`)
  return row as Record<string, unknown>
}

/**
 * Every settlement for the key, newest first (ULID order). At most one is live (0518's
 * partial index); the rest are the superseded predecessors the reopen path left behind.
 */
async function loadSettlementScoped(
  tx: Pick<Tx, 'query'>,
  settlementId: string,
  scope: ScopeContext,
  forUpdate = false,
): Promise<Record<string, unknown> | undefined> {
  const query = scoped(
    {
      text: `SELECT ${SETTLEMENT_READ_COLUMNS}
               FROM settlement s
               JOIN person p ON p.id = s.person_id
               LEFT JOIN user_account settled ON settled.id = s.settled_by
              WHERE s.id = $1`,
      values: [settlementId],
    },
    scope,
    { legal_entity: 's.legal_entity_id' },
  )
  const { rows } = await tx.query(forUpdate ? `${query.text} FOR UPDATE OF s` : query.text, query.values)
  return rows[0] as Record<string, unknown> | undefined
}

async function findExisting(
  tx: Tx,
  cycleId: string | null,
  personId: string,
  periodRef: string,
  scope: ScopeContext,
): Promise<Record<string, unknown>[]> {
  const query = scoped(
    {
      text: `SELECT ${SETTLEMENT_READ_COLUMNS}
               FROM settlement s
               JOIN person p ON p.id = s.person_id
               LEFT JOIN user_account settled ON settled.id = s.settled_by
              WHERE s.pay_cycle_id IS NOT DISTINCT FROM $1
                AND s.person_id = $2 AND s.period_ref = $3`,
      values: [cycleId, personId, periodRef],
    },
    scope,
    { legal_entity: 's.legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  // Newest first (ULID order) — `scoped()` appends its predicate, so the ORDER BY lives
  // here rather than in the SQL text.
  return (rows as Record<string, unknown>[]).toSorted((a, b) =>
    String(b['id']).localeCompare(String(a['id'])),
  )
}

async function lockSettlement(
  tx: Tx,
  settlementId: string,
  scope: ScopeContext,
): Promise<Record<string, unknown>> {
  const row = await loadSettlementScoped(tx, settlementId, scope, true)
  if (!row) throw new Error(`settlement ${settlementId} does not exist`)
  return row
}

/**
 * The chosen run per participating period: the PAYMENT version when it exists, otherwise the
 * latest completed/frozen run (spec §2.17's audit → post_audit → payment sequence).
 */
async function periodSlips(
  tx: Tx,
  period: string,
  personId: string,
  scope: ScopeContext,
): Promise<Record<string, unknown>[]> {
  const query = scoped(
    {
      text: `WITH target_runs AS (
               SELECT DISTINCT ON (r.accounting_period_id) r.id
                 FROM payroll_run r
                 JOIN accounting_period ap ON ap.id = r.accounting_period_id
                WHERE ap.year_month = $1
                  AND r.pay_cycle_id IS NULL
                  AND r.status IN ('completed', 'halted', 'frozen')
                ORDER BY r.accounting_period_id,
                         CASE WHEN r.version_kind = 'payment' THEN 0 ELSE 1 END,
                         r.sequence DESC
             )
             SELECT p.* FROM payslip p
             JOIN target_runs t ON t.id = p.payroll_run_id
            WHERE p.person_id = $2 AND p.status IN ('computed', 'approved')`,
      values: [period, personId],
    },
    scope,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  return rows as Record<string, unknown>[]
}

async function cycleSlips(
  tx: Tx,
  cycleId: string,
  personId: string,
  scope: ScopeContext,
): Promise<Record<string, unknown>[]> {
  const query = scoped(
    {
      text: `WITH target_runs AS (
               SELECT DISTINCT ON (COALESCE(r.accounting_period_id, r.id)) r.id
                 FROM payroll_run r
                WHERE r.pay_cycle_id = $1
                  AND r.status IN ('completed', 'halted', 'frozen')
                ORDER BY COALESCE(r.accounting_period_id, r.id),
                         CASE WHEN r.version_kind = 'payment' THEN 0 ELSE 1 END,
                         r.sequence DESC
             )
             SELECT p.* FROM payslip p
             JOIN target_runs t ON t.id = p.payroll_run_id
            WHERE p.person_id = $2 AND p.status IN ('computed', 'approved')`,
      values: [cycleId, personId],
    },
    scope,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  return rows as Record<string, unknown>[]
}

async function auditSettlement(
  ctx: DisbursementWriteContext,
  action: 'create' | 'update',
  after: SettlementResponse['settlement'],
  before: Record<string, unknown> | null,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.actorId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'settlement',
    entityId: after.id,
    action,
    before,
    after: after as unknown as Record<string, unknown>,
    reason: ctx.reason ?? null,
    reasonCodeId: null,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}
