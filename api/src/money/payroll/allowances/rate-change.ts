import { Dec } from '@tajwal/contracts'
import type pg from 'pg'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { EvaluatedLine, RateChangeSplitter } from '../index.js'
import { loadContract, periodBounds, queryable } from './support.js'

/**
 * P5-T09 — the mid-cycle rate/title change split (spec §2.13, PRD §5.5.7, FR-PAY-11).
 *
 * THE SHAPE IN PHASE 1 (read from `kernel/identity` and migration 0103). A change is a
 * close + successor in one transaction: `employment_contract.effective_to` closes the old
 * row and a NEW row carries `supersedes_contract_id = old.id` with the successor's
 * `effective_from`. No rate is ever edited in place (0103:193-197). The chain is walked
 * through `supersedes_contract_id` only — there is no `superseded_by` column.
 *
 * THE SPLIT (DD-9, shipped default). The boundary is the successor's `effective_from`.
 * Hours BEFORE the boundary are priced at the OLD rate; hours AFTER it at the NEW rate;
 * and THE BOUNDARY DAY ITSELF IS AT THE OLD RATE (DD-9) — a positive choice, because the
 * splitter runs on days the successor's records cover. The old segment is therefore
 * `[period_start, boundary]`, the new one `[boundary + 1, period_end]`.
 *
 * NO TWIN ROWS WITH A `"1"` SUFFIX. The corpus did the split by hand with a name suffix;
 * here the contract's own effective-dated history is the only source, so `ruleId` is NULL
 * and no line carries a twin reference.
 *
 * TRACE (open point). The §2.13 sketch names a trace step `rate_change_effective_day_old_rate`
 * carrying the date and both rates. `EvaluatedLine` (`../index.ts:323-332`) has no trace
 * or step field and `split()` returns `EvaluatedLine[]`, so there is nowhere for that step
 * to travel on the returned lines; it is recorded here only in this comment until T05's
 * run owns a line-with-trace carrier.
 *
 * AMOUNT. `unitRate` is the segment contract's `pay_rate` (the monthly salary the gate
 * spec pins at `500.0000` / `560.0000` — a mid-cycle split is about which rate applies,
 * not yet a final line). `exactAmount` is the segment's share of the month at a nominal
 * 8 h day; T05's line builder owns the final 4-dp cut (INV-6) and no truncation call is
 * made here.
 */

type ChainContract = {
  id: string
  payRate: string
  effectiveFrom: string
  effectiveTo: string | null
  supersedesContractId: string | null
}

async function loadChain(q: Pick<pg.Pool, 'query'>, startId: string): Promise<ChainContract[]> {
  const seen = new Map<string, ChainContract>()
  const read = async (id: string): Promise<ChainContract | undefined> => {
    const { rows } = await q.query<{
      id: string
      pay_rate: string
      effective_from: string
      effective_to: string | null
      supersedes_contract_id: string | null
    }>(
      `SELECT id, pay_rate::text AS pay_rate, effective_from::text AS effective_from,
              effective_to::text AS effective_to, supersedes_contract_id
         FROM employment_contract WHERE id = $1`,
      [id],
    )
    const row = rows[0]
    if (!row) return undefined
    return {
      id: row.id,
      payRate: row.pay_rate,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
      supersedesContractId: row.supersedes_contract_id,
    }
  }

  // Up the chain: predecessors named by `supersedes_contract_id`.
  let cursor = await read(startId)
  if (!cursor) throw new Error(`rate-change splitter: employment_contract ${startId} does not exist`)
  seen.set(cursor.id, cursor)
  while (cursor.supersedesContractId) {
    const predecessor = await read(cursor.supersedesContractId)
    if (!predecessor || seen.has(predecessor.id)) break
    seen.set(predecessor.id, predecessor)
    cursor = predecessor
  }

  // Down the chain: successors whose `supersedes_contract_id` names a member.
  let frontier = [...seen.keys()]
  for (;;) {
    const { rows } = await q.query<{
      id: string
      pay_rate: string
      effective_from: string
      effective_to: string | null
      supersedes_contract_id: string | null
    }>(
      `SELECT id, pay_rate::text AS pay_rate, effective_from::text AS effective_from,
              effective_to::text AS effective_to, supersedes_contract_id
         FROM employment_contract WHERE supersedes_contract_id = ANY($1::text[])`,
      [frontier],
    )
    const fresh: string[] = []
    for (const row of rows) {
      if (seen.has(row.id)) continue
      seen.set(row.id, {
        id: row.id,
        payRate: row.pay_rate,
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        supersedesContractId: row.supersedes_contract_id,
      })
      fresh.push(row.id)
    }
    if (fresh.length === 0) break
    frontier = fresh
  }

  return [...seen.values()].toSorted((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
}

/** The calendar day after a `yyyy-MM-dd`. Date-only arithmetic, never a money operation. */
function dayAfter(date: string): string {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString().slice(0, 10)
}

function calendarDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  return Math.floor((b - a) / 86_400_000) + 1
}

async function sumPayableSeconds(
  q: Pick<pg.Pool, 'query'>,
  contractIds: readonly string[],
  from: string,
  to: string,
): Promise<number> {
  const { rows } = await q.query<{ seconds: number }>(
    `SELECT COALESCE(SUM(payable_seconds), 0)::int AS seconds
       FROM attendance_record
      WHERE employment_contract_id = ANY($1::text[])
        AND entry_date BETWEEN $2::date AND $3::date`,
    [[...contractIds], from, to],
  )
  return rows[0]?.seconds ?? 0
}

export function createRateChangeSplitter(): RateChangeSplitter {
  return {
    async split(
      input: { employmentContractId: string; personId: string; periodRef: string },
      _ctx: WriteContext,
    ): Promise<EvaluatedLine[]> {
      const q = queryable()
      const given = await loadContract(q, input.employmentContractId)
      if (!given) {
        throw new Error(
          `rate-change splitter: employment_contract ${input.employmentContractId} does not exist`,
        )
      }
      const { from, to } = periodBounds(input.periodRef)
      const chain = await loadChain(q, input.employmentContractId)
      const contractIds = chain.map((contract) => contract.id)

      type Segment = { from: string; to: string; contract: ChainContract }
      const segments: Segment[] = []
      let segmentStart = from
      for (let index = 0; index < chain.length - 1; index += 1) {
        const boundary = chain[index + 1]!.effectiveFrom
        if (boundary < from || boundary > to) continue
        segments.push({ from: segmentStart, to: boundary, contract: chain[index]! })
        segmentStart = dayAfter(boundary)
        if (segmentStart > to) break
      }
      if (segments.length === 0) {
        segments.push({ from, to, contract: chain[chain.length - 1]! })
      } else {
        segments.push({ from: segmentStart, to, contract: chain[chain.length - 1]! })
      }

      const lines: EvaluatedLine[] = []
      for (const segment of segments) {
        const seconds = await sumPayableSeconds(q, contractIds, segment.from, segment.to)
        const days = calendarDays(segment.from, segment.to)
        const exact = new Dec(segment.contract.payRate)
          .mul(seconds)
          .div(new Dec(8).mul(3600).mul(days))
        lines.push({
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: seconds,
          quantity: null,
          unitRate: segment.contract.payRate,
          exactAmount: exact.toString(),
          ruleId: null,
          sequence: lines.length + 1,
        })
      }
      return lines
    },
  }
}
