import { payrollVersionKey, payrollVersionOrder } from '../payroll/version-order.js'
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
import type { WriteContext } from '../../platform/db/repository.js'
import type { SettlementService } from './index.js'
import { assertBookingMonthOpen } from '../payroll/index.js'
import {
  assertNoTransmittedDifferenceForPayrollRuns,
  assertPayrollRunsAllowanceFresh,
} from '../payroll/run/freshness.js'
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
 * WHICH RUN'S SLIPS (PD-656 / F-1). Settlement reads only frozen payment-version runs. There
 * is no completed, halted, audit or post-audit fallback: payment freeze is the approval gate,
 * so settlement inherits the full-chain requirement from that immutable version.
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
          await assertPayrollRunsAllowanceFresh(
            tx,
            await latestPersonPaymentRuns(tx, { payCycleId: input.pay_cycle_id, personId: input.person_id }, scope),
          )
          slips = await cycleSlips(tx, input.pay_cycle_id, input.person_id, scope)
        } else {
          periodRef = input.period as string
          await assertPayrollRunsAllowanceFresh(
            tx,
            await latestPersonPaymentRuns(tx, { period: periodRef, personId: input.person_id }, scope),
          )
          slips = await periodSlips(tx, input.period as string, input.person_id, scope)
          if (slips[0]) legalEntityId = String(slips[0]['legal_entity_id'])
        }

        await assertPayrollRunsAllowanceFresh(
          tx,
          slips.map((slip) => String(slip['payroll_run_id'])),
        )
        await assertNoTransmittedDifferenceForPayrollRuns(tx, {
          runIds: slips.map((slip) => String(slip['payroll_run_id'])),
          subjects: slips.map((slip) => ({
            personId: String(slip['person_id']),
            periodRef: String(slip['period_ref']).trim(),
          })),
          screen: 'P-12',
        })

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
          // E2E-R02-014: `slips` above already read the CURRENT frozen payment run (latest
          // sequence — the same `periodSlips`/`cycleSlips` `target_runs` logic). A newer frozen
          // payment run replaces `live`'s slips with a different set;
          // refresh it in place rather than returning the stale row unexamined.
          const refreshed = await refreshIfStale(tx, live, slips, writeCtx)
          return { settlement: mapSettlementRow(refreshed) }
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

        const { rows: sourceRuns } = await tx.query<{
          payroll_run_id: string
          person_id: string
          period_ref: string
        }>(
          `SELECT DISTINCT p.payroll_run_id, p.person_id, trim(p.period_ref::text) AS period_ref
             FROM payslip p
            WHERE p.id = ANY($1::text[])
            ORDER BY p.payroll_run_id, p.person_id, period_ref`,
          [current.payslip_ids],
        )
        await assertPayrollRunsAllowanceFresh(
          tx,
          sourceRuns.map((source) => source.payroll_run_id),
        )
        await assertNoTransmittedDifferenceForPayrollRuns(tx, {
          runIds: sourceRuns.map((source) => source.payroll_run_id),
          subjects: sourceRuns.map((source) => ({
            personId: source.person_id,
            periodRef: source.period_ref,
          })),
          screen: 'P-12',
        })

        // Legacy/dev settlements may have been assembled before PD-656 restricted the
        // source. Recheck every referenced slip here, including the idempotent settled path.
        const { rows: invalidSlips } = await tx.query<{ payslip_id: string }>(
          `WITH requested AS (
             SELECT unnest($1::text[]) AS payslip_id
           )
           SELECT requested.payslip_id
             FROM requested
             LEFT JOIN payslip p ON p.id = requested.payslip_id
             LEFT JOIN payroll_run r
               ON r.id = p.payroll_run_id AND r.legal_entity_id = p.legal_entity_id
            WHERE p.id IS NULL
               OR p.legal_entity_id IS DISTINCT FROM $2
               OR r.id IS NULL
               OR r.version_kind IS DISTINCT FROM 'payment'
               OR r.status IS DISTINCT FROM 'frozen'
               OR EXISTS (
                 SELECT 1 FROM payroll_run newer
                  WHERE newer.legal_entity_id = r.legal_entity_id
                    AND newer.accounting_period_id IS NOT DISTINCT FROM r.accounting_period_id
                    AND newer.pay_cycle_id IS NOT DISTINCT FROM r.pay_cycle_id
                    AND newer.version_kind = 'payment'
                    AND newer.status <> 'failed'
                    AND ${payrollVersionKey('newer')} > ${payrollVersionKey('r')}
               )`,
          [current.payslip_ids, String(row['legal_entity_id'])],
        )
        if (invalidSlips.length > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن الصرف إلا من أحدث نسخة دفع مجمّدة',
            messageEn: 'settlement payslips must belong to the latest frozen payment-version run',
            details: { settlement_id: settlementId, invalid_payslip_count: invalidSlips.length },
          })
        }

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

        // PD-629: money never lands in a locked month — the booking month is the
        // settlement's `period_ref` (a cycle's END month, PD-441), per the departments of
        // its slips' contracts (PD-400, the same join as PD-625's reopen refusal).
        const { rows: departments } = await tx.query<{ department_id: string }>(
          `SELECT DISTINCT ec.department_id
             FROM payslip p
             JOIN employment_contract ec ON ec.id = p.employment_contract_id
            WHERE p.id = ANY ($1::text[]) AND ec.department_id IS NOT NULL`,
          [current.payslip_ids],
        )
        await assertBookingMonthOpen(tx, {
          legalEntityId: String(row['legal_entity_id']),
          yearMonth: current.period_ref,
          departmentIds: departments.map((d) => d.department_id),
          action: 'settle',
        })

        const net = Money.of(current.net, 4)
        if (net.isNegative()) {
          throw new NegativeNet({
            personId: current.person_id,
            period: current.period_ref,
            summedNet: current.net,
          })
        }
        const payable = netPayableOf(net)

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

async function latestPersonPaymentRuns(
  tx: Tx,
  target: { period: string; personId: string } | { payCycleId: string; personId: string },
  scope: ScopeContext,
): Promise<string[]> {
  const monthly = 'period' in target
  const query = scoped(
    {
      text: monthly
        ? `WITH latest_runs AS MATERIALIZED (
             SELECT DISTINCT ON (r.accounting_period_id) r.id, r.status
               FROM payroll_run r
               JOIN accounting_period ap ON ap.id = r.accounting_period_id
              WHERE trim(ap.year_month::text) = $1
                AND r.version_kind = 'payment'
                AND r.status <> 'failed'
              ORDER BY r.accounting_period_id, ${payrollVersionOrder('r')}
           )
           SELECT DISTINCT p.payroll_run_id
             FROM latest_runs latest
             JOIN payslip p ON p.payroll_run_id = latest.id
            WHERE p.person_id = $2 AND latest.status = 'frozen'`
        : `WITH latest_runs AS MATERIALIZED (
             SELECT r.id, r.status
               FROM payroll_run r
              WHERE r.pay_cycle_id = $1
                AND r.version_kind = 'payment'
                AND r.status <> 'failed'
              ORDER BY ${payrollVersionOrder('r')}
              LIMIT 1
           )
           SELECT DISTINCT p.payroll_run_id
             FROM latest_runs latest
             JOIN payslip p ON p.payroll_run_id = latest.id
            WHERE p.person_id = $2 AND latest.status = 'frozen'`,
      values: monthly ? [target.period, target.personId] : [target.payCycleId, target.personId],
    },
    scope,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await tx.query<{ payroll_run_id: string }>(query.text, query.values)
  return rows.map((row) => row.payroll_run_id)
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

/** The latest frozen payment-version run per participating period is the only source. */
async function periodSlips(
  tx: Tx,
  period: string,
  personId: string,
  scope: ScopeContext,
): Promise<Record<string, unknown>[]> {
  const query = scoped(
    {
      text: `WITH latest_runs AS (
               SELECT DISTINCT ON (r.accounting_period_id) r.id, r.status
                 FROM payroll_run r
                 JOIN accounting_period ap ON ap.id = r.accounting_period_id
                WHERE ap.year_month = $1
                  AND r.pay_cycle_id IS NULL
                  AND r.version_kind = 'payment'
                  AND r.status <> 'failed'
                ORDER BY r.accounting_period_id, ${payrollVersionOrder('r')}
             ), target_runs AS (
               SELECT id FROM latest_runs WHERE status = 'frozen'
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
          text: `WITH latest_runs AS (
               SELECT DISTINCT ON (COALESCE(r.accounting_period_id, r.pay_cycle_id)) r.id, r.status
                 FROM payroll_run r
                WHERE r.pay_cycle_id = $1
                  AND r.version_kind = 'payment'
                  AND r.status <> 'failed'
                ORDER BY COALESCE(r.accounting_period_id, r.pay_cycle_id), ${payrollVersionOrder('r')}
             ), target_runs AS (
               SELECT id FROM latest_runs WHERE status = 'frozen'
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

function sameSlipSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].toSorted()
  const sortedB = [...b].toSorted()
  return sortedA.every((id, index) => id === sortedB[index])
}

/**
 * INV-6's second and LAST truncation site — the only `truncate()` call in this module.
 * `settle()` and the E2E-R02-014 refresh both bring a settlement's net to its 2-dp payable
 * here, so a refreshed settlement is truncated exactly as a freshly settled one.
 */
function netPayableOf(net: Money): Money {
  return truncate(net, 2)
}

/**
 * E2E-R02-014 (PD-406/PD-577/PD-578) — refreshes a LIVE settlement in place when the
 * CURRENT target run's slips (already read by `periodSlips`/`cycleSlips`) differ from the
 * ones it was built from, instead of returning it stale-and-unexamined.
 *
 * REFRESH IN PLACE, not supersede-and-reassemble: 0510's `payment_instruction_settlement_
 * unique` ties ONE instruction to ONE settlement for its whole life, so a fresh settlement
 * row would need a second instruction row — and the task's own requirement ("every UNFILED
 * instruction follows its settlement's new amount") means the SAME instruction, not a
 * twin. Refreshing keeps the settlement id AND the instruction id stable; `net_payable` is
 * written under the SAME `tajwal.settle_write` guard `settle()` uses (PD-356 guards WHO
 * writes it, not literally which function), and the guarded UPDATE re-derives it through
 * `truncate()` exactly as `settle()` does (INV-6's one other truncation site — never a
 * third cut).
 *
 * An UNFILED instruction's `amount` follows. A FILED one is left untouched (PD-575: a
 * filed instruction is frozen until its file is voided/recalled) — it now reads `amount <>
 * settlement.net_payable`, which `generate()` and `transmit()` treat as "stale" (E2E-R02-014
 * required behaviour: block transmitting a stale file, never silently edit a filed row).
 *
 * The run's OWN slips that this settlement no longer includes (an earlier, now-replaced
 * run's payslips) are left `settled`: PD-374/INV-10 style, they are the historical record
 * of what that run version paid, and `periodSlips`/`cycleSlips` never re-select an
 * outranked run's slips regardless of their status, so nothing depends on freeing them —
 * unlike the override/فروقات/transfer supersede sites (PD-419), which mutate a line on the
 * SAME slip and must free it to be re-selected.
 *
 * A fresh net that is negative is left alone (the settlement stays at its prior figure):
 * a negative net is a halt decision (INV-12/BR-9d), never a silent write here — a person in
 * that state is normally excluded from `periodSlips`/`cycleSlips` already (the halted
 * slip-status filter, PD-406), so this is a defensive floor, not the expected path.
 */
async function refreshIfStale(
  tx: Tx,
  live: Record<string, unknown>,
  freshSlips: ReadonlyArray<Record<string, unknown>>,
  ctx: DisbursementWriteContext,
): Promise<Record<string, unknown>> {
  const freshIds = freshSlips.map((slip) => String(slip['id']))
  const liveIds = ((live['payslip_ids'] as string[]) ?? []).map(String)
  if (freshIds.length === 0 || sameSlipSet(freshIds, liveIds)) return live

  const settlementId = String(live['id'])
  const scope = scopeFor(ctx)
  const gross = slipMoney(freshSlips, 'gross')
  const deductions = slipMoney(freshSlips, 'deductions')
  const net = slipMoney(freshSlips, 'net')

  if (live['status'] === 'assembled') {
    await tx.query(
      `UPDATE settlement
          SET payslip_ids = $2::text[], gross = $3::numeric, deductions = $4::numeric, net = $5::numeric
        WHERE id = $1`,
      [settlementId, freshIds, gross, deductions, net],
    )
  } else {
    const netMoney = Money.of(net, 4)
    if (netMoney.isNegative()) return live
    // Money already SENT is final: when this settlement's instruction sits in a transmitted
    // (or recalled) file, the settlement keeps the figure that was paid — rewriting it would
    // make the record claim an amount the bank never received. A later difference is a
    // payroll correction (فروقات, spec §2.13), never a silent rewrite (orchestrator review of
    // E2E-R02-014).
    // E2E-R02-019: the test is the instruction's state, NOT its `payment_file_id` — recall
    // clears that id, so a join through it can never see a recalled file. Money went out when
    // (a) the instruction is in a TRANSMITTED file, or (b) it was recalled: a `suspense_
    // balance` of source 'recall' is linked (`suspense_balance_id`, set by recall) — whether
    // open or since cleared by a فروقات line, the figure that was sent stands.
    const { rows: sent } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM payment_instruction pi
         LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id
         LEFT JOIN suspense_balance sb ON sb.id = pi.suspense_balance_id
        WHERE pi.settlement_id = $1
          AND (pf.status = 'transmitted' OR sb.source = 'recall')`,
      [settlementId],
    )
    if (Number(sent[0]?.n ?? '0') > 0) return live
    const payable = netPayableOf(netMoney)
    await ensureActor(tx, ctx.actorId, ctx.realm)
    await tx.query(`SELECT set_config('tajwal.settle_write', 'on', true)`)
    await tx.query(
      `UPDATE settlement
          SET payslip_ids = $2::text[], gross = $3::numeric, deductions = $4::numeric, net = $5::numeric,
              net_payable = $6::numeric
        WHERE id = $1`,
      [settlementId, freshIds, gross, deductions, net, payable.toString()],
    )
    await tx.query(
      `UPDATE payslip SET status = 'settled' WHERE id = ANY($1::text[]) AND status IN ${SLIP_STATUSES}`,
      [freshIds],
    )
    // E2E-R02-014: the settlement's OWN unfiled instruction follows (0510's one-per-
    // settlement UNIQUE — there is never a second row to update instead).
    await tx.query(
      `UPDATE payment_instruction SET amount = $2::numeric
        WHERE settlement_id = $1 AND payment_file_id IS NULL`,
      [settlementId, payable.toString()],
    )
    // PD-590 ruling: a plain HOLD (`source = 'hold'`) sent nothing, so it is not protected
    // above — the held instruction follows the corrected net and release pays it. Its OPEN
    // suspense balance follows too, so P-10's parked figure is what release will pay. A zero
    // net cannot be parked (`amount > 0`): that balance keeps its prior figure.
    await tx.query(
      `UPDATE suspense_balance sb SET amount = $2::numeric
         FROM payment_instruction pi
        WHERE pi.settlement_id = $1 AND sb.id = pi.suspense_balance_id
          AND sb.source = 'hold' AND sb.cleared_at IS NULL AND $2::numeric > 0`,
      [settlementId, payable.toString()],
    )
  }

  const refreshed = await loadSettlementScoped(tx, settlementId, scope)
  if (!refreshed) throw new Error(`settlement ${settlementId} does not exist`)
  await auditSettlement(ctx, 'update', mapSettlementRow(refreshed), live)
  return refreshed
}

/**
 * E2E-R02-014 — called from `surfaces/workflow`'s subscriber on `runFinishedHooks`
 * (`money/payroll/run/run-hooks.ts`) when a run reaches `completed`/`halted`/`frozen`: every LIVE
 * settlement of the run's own month/cycle is refreshed from the CURRENT target run's slips
 * (never a closed month's — PD-374/PD-406; a frozen run's payment is final while its
 * accounting period may remain open for P-12 and P-10 before P-11 close, PD-689).
 */
export async function refreshSettlementsForRun(
  tx: Tx,
  runScope: { legalEntityId: string; accountingPeriodId: string | null; payCycleId: string | null },
  ctx: WriteContext,
): Promise<void> {
  const writeCtx: DisbursementWriteContext = { ...ctx, legalEntityId: runScope.legalEntityId }
  const scope = scopeFor(writeCtx)

  let periodRef: string | null = null
  if (!runScope.payCycleId) {
    if (!runScope.accountingPeriodId) return
    const { rows } = await tx.query<{ year_month: string; status: string }>(
      `SELECT year_month, status FROM accounting_period WHERE id = $1`,
      [runScope.accountingPeriodId],
    )
    const period = rows[0]
    // PD-374/PD-406: a closed month's payment run is final — nothing refreshes it.
    if (!period || period.status === 'closed') return
    periodRef = period.year_month.trim()
  }

  const { rows: settlements } = await tx.query<{
    id: string
    person_id: string
    pay_cycle_id: string | null
    period_ref: string
    status: string
    payslip_ids: string[]
  }>(
    runScope.payCycleId
      ? `SELECT id, person_id, pay_cycle_id, period_ref, status, payslip_ids
           FROM settlement
          WHERE legal_entity_id = $1 AND pay_cycle_id = $2 AND status IN ('assembled', 'settled')`
      : `SELECT id, person_id, pay_cycle_id, period_ref, status, payslip_ids
           FROM settlement
          WHERE legal_entity_id = $1 AND pay_cycle_id IS NULL AND period_ref = $2
            AND status IN ('assembled', 'settled')`,
    [runScope.legalEntityId, runScope.payCycleId ?? periodRef],
  )

  for (const settlement of settlements) {
    const freshSlips = settlement.pay_cycle_id
      ? await cycleSlips(tx, settlement.pay_cycle_id, settlement.person_id, scope)
      : await periodSlips(tx, settlement.period_ref, settlement.person_id, scope)
    await refreshIfStale(tx, settlement as unknown as Record<string, unknown>, freshSlips, writeCtx)
  }
}

async function auditSettlement(
  ctx: DisbursementWriteContext,
  action: 'create' | 'update',
  after: SettlementResponse['settlement'],
  before: Record<string, unknown> | null,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId: after.legal_entity_id,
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
