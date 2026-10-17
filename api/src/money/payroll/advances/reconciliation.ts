import {
  Money,
  type AdvanceReconciliationResponse,
  type AdvanceReconciliationRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { raiseQueueItems } from '../../../operations/attendance/index.js'
import { payrollQueueSlaFor } from '../queue-sla.js'
import { inTransaction } from '../../../platform/db/tx.js'
import type { AdvanceReconciliationService } from '../index.js'
import { traceMoney } from './support.js'

/**
 * P5-T11 — `AdvanceReconciliationService` (spec §2.12, §3; INV-9; case H3).
 *
 * Σ vouchers vs Σ withheld on slips for a cycle (or a period), with the difference
 * LISTED BY ROW — every person whose vouchered total and withheld total disagree, with
 * both amounts and the gap. H3's 25,750 withheld vs 19,280 vouchered ⇒ 6,470 is the
 * FIXTURE's arithmetic, never a constant: the service sums what the rows carry.
 *
 * INV-9: the response states `total_row_count` and the gap over the whole set. Queue
 * creation is opt-in (`raiseQueueItems: true`) for an explicit reconciliation operation;
 * reads and scheduled rechecks never create review items.
 *
 * FILTERING. A `cycle` that names a real `pay_cycle` in scope filters both sides by it
 * (the advance's `pay_cycle_id`; the withholding slip's run's `pay_cycle_id`). A
 * `yyyy-MM` filters the withheld side by `payslip.period_ref` and the vouchered side by
 * an instalment due that month. Anything else reconciles the entity — the H3 fixture
 * carries no cycle and no period, and passes an opaque label.
 */

export function createAdvanceReconciliationService(): AdvanceReconciliationService {
  return {
    async reconcile(
      ctx: ScopeContext,
      cycle: string,
      options: { raiseQueueItems?: boolean; personIds?: readonly string[] } = {},
    ): Promise<AdvanceReconciliationResponse> {
      return inTransaction(async (tx) => {
        const legalEntityId = ctx.principal.legalEntityId
        const withPersonIds = (column: string, values: unknown[]) => options.personIds === undefined
          ? { suffix: '', values }
          : {
              suffix: ` AND ${column} = ANY($${values.length + 1}::text[])`,
              values: [...values, [...options.personIds]],
            }

        const cycleQuery = scoped(
          { text: `SELECT id FROM pay_cycle WHERE id = $1`, values: [cycle] },
          ctx,
          { legal_entity: 'legal_entity_id' },
        )
        const { rows: cycles } = await tx.query<{ id: string }>(cycleQuery.text, cycleQuery.values)
        const isCycle = cycles.length > 0
        const isPeriod = !isCycle && /^\d{4}-(0[1-9]|1[0-2])$/.test(cycle)

        const voucherValues = isCycle || isPeriod ? [cycle] : []
        const voucherPeople = withPersonIds('a.person_id', voucherValues)
        const voucherQuery = scoped(
          {
            text:
              `SELECT a.person_id, COALESCE(a.approved_amount, a.requested_amount)::text AS amount,
                      a.voucher_no
                 FROM advance a
                WHERE a.status IN ('disbursed', 'completed')
                  AND a.voucher_no IS NOT NULL` +
              (isCycle
                ? ` AND a.pay_cycle_id = $1`
                : isPeriod
                  ? ` AND EXISTS (SELECT 1 FROM advance_installment ai
                                   WHERE ai.advance_id = a.id AND ai.due_period = $1)`
                  : '') + voucherPeople.suffix,
            values: voucherPeople.values,
          },
          ctx,
          { legal_entity: 'a.legal_entity_id' },
        )
        const withheldValues = isCycle || isPeriod ? [cycle] : []
        const withheldPeople = withPersonIds('p.person_id', withheldValues)
        const withheldQuery = scoped(
          {
            text:
              `SELECT p.person_id, pl.amount::text AS amount
                 FROM payslip_line pl
                 JOIN payslip p ON p.id = pl.payslip_id` +
              (isCycle ? ` JOIN payroll_run r ON r.id = p.payroll_run_id` : '') +
              ` WHERE pl.line_type = 'advance_repayment'` +
              (isCycle ? ` AND r.pay_cycle_id = $1` : isPeriod ? ` AND p.period_ref = $1` : '') + withheldPeople.suffix,
            values: withheldPeople.values,
          },
          ctx,
          { legal_entity: 'pl.legal_entity_id' },
        )
        const openingWithheldValues = isPeriod ? [cycle] : []
        const openingWithheldPeople = withPersonIds('a.person_id', openingWithheldValues)
        const openingWithheldQuery = scoped(
          {
            text:
              `SELECT a.person_id, ai.amount::text AS amount
                 FROM advance_installment ai
                 JOIN advance a ON a.id = ai.advance_id
                 JOIN person p ON p.id = a.person_id
                WHERE ai.migration_posted AND a.opening_balance_plan_id IS NOT NULL
                  AND ai.legal_entity_id = a.legal_entity_id
                  AND p.legal_entity_id = a.legal_entity_id` +
              (isCycle ? ' AND FALSE' : isPeriod ? ' AND ai.due_period = $1' : '') + openingWithheldPeople.suffix,
            values: openingWithheldPeople.values,
          },
          ctx,
          { legal_entity: 'a.legal_entity_id' },
        )

        const [vouchers, withheld, openingWithheld] = await Promise.all([
          tx.query<{ person_id: string; amount: string; voucher_no: string | null }>(
            voucherQuery.text,
            voucherQuery.values,
          ),
          tx.query<{ person_id: string; amount: string }>(withheldQuery.text, withheldQuery.values),
          tx.query<{ person_id: string; amount: string }>(openingWithheldQuery.text, openingWithheldQuery.values),
        ])

        type Bucket = { vouchered: Money; withheld: Money; vouchers: string[] }
        const buckets = new Map<string, Bucket>()
        const bucketOf = (personId: string): Bucket => {
          const existing = buckets.get(personId)
          if (existing) return existing
          const created: Bucket = { vouchered: Money.zero(4), withheld: Money.zero(4), vouchers: [] }
          buckets.set(personId, created)
          return created
        }
        for (const row of vouchers.rows) {
          const bucket = bucketOf(row.person_id)
          bucket.vouchered = bucket.vouchered.add(Money.of(row.amount, 4))
          if (row.voucher_no !== null) bucket.vouchers.push(row.voucher_no)
        }
        for (const row of withheld.rows) {
          const bucket = bucketOf(row.person_id)
          bucket.withheld = bucket.withheld.add(Money.of(row.amount, 4))
        }
        for (const row of openingWithheld.rows) {
          const bucket = bucketOf(row.person_id)
          bucket.withheld = bucket.withheld.add(Money.of(row.amount, 4))
        }

        const voucheredTotal = Money.sum(
          [...buckets.values()].map((bucket) => bucket.vouchered),
          4,
        )
        const withheldTotal = Money.sum(
          [...buckets.values()].map((bucket) => bucket.withheld),
          4,
        )
        const gap = withheldTotal.sub(voucheredTotal)

        const unmatched: AdvanceReconciliationRow[] = []
        for (const [personId, bucket] of [...buckets.entries()].toSorted(([a], [b]) =>
          a.localeCompare(b),
        )) {
          if (bucket.vouchered.eq(bucket.withheld)) continue
          unmatched.push({
            person_id: personId,
            voucher_no: bucket.vouchers.length === 1 ? bucket.vouchers[0]! : null,
            vouchered: bucket.vouchered.toString(),
            withheld: bucket.withheld.toString(),
            gap: bucket.withheld.sub(bucket.vouchered).toString(),
          })
        }

        if (!gap.isZero() && options.raiseQueueItems === true) {
          await raiseQueueItems(
            tx,
            [
              {
                kind: 'advance_reconciliation_gap',
                subjectRef: { pay_cycle_id: cycle } as never,
                evidence: {
                  vouchered_total: traceMoney(voucheredTotal),
                  withheld_total: traceMoney(withheldTotal),
                  gap: traceMoney(gap),
                  total_row_count: unmatched.length,
                },
                legalEntityId,
              },
            ],
            // P5-FIX-19: the entity's queue_sla rule for the kind (PD-426).
            await (async () => {
              const sla = await payrollQueueSlaFor(tx, legalEntityId, 'advance_reconciliation_gap', false)
              return () => sla
            })(),
          )
        }

        return {
          pay_cycle_id: isCycle ? cycle : null,
          vouchered_total: voucheredTotal.toString(),
          withheld_total: withheldTotal.toString(),
          gap: gap.toString(),
          unmatched_rows: unmatched,
          total_row_count: unmatched.length,
        }
      })
    },
  }
}

/** HTTP reconciliation is scoped to a real, in-entity cycle or a canonical month label. */
export async function hasAdvanceReconciliationScope(ctx: ScopeContext, cycle?: string): Promise<boolean> {
  if (!cycle || cycle.trim() !== cycle) return false
  if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(cycle)) return true
  return inTransaction(async (tx) => {
    const cycleQuery = scoped(
      { text: `SELECT id FROM pay_cycle WHERE id = $1`, values: [cycle] },
      ctx,
      { legal_entity: 'legal_entity_id' },
    )
    const { rows } = await tx.query<{ id: string }>(cycleQuery.text, cycleQuery.values)
    return rows.length > 0
  })
}
