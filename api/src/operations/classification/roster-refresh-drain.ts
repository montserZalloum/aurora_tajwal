import { ulid } from 'ulid'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import {
  REFRESH_CONSUMERS,
  markRefreshConsumed,
  outstandingRefreshPairs,
  type RefreshPair,
} from '../rostering/index.js'
import { createClassificationTriggerDispatcher } from './index.js'
import { NoActiveRuleSetError } from './runner.js'

/**
 * P4-FIX-12c — classification as the refresh queue's third consumer (spec §2.9, PD-335).
 *
 * THE MECHANISM. Every roster writer already dirties exactly the (contract, period) pairs it
 * touched: 0201's five statement triggers enqueue on `pattern_assignment`,
 * `transition_day_override`, `pattern_day` and `special_period_adjustment`, and 0298/0309 gave
 * the queue a per-consumer consumption row so more than one reader can consume the same pair.
 * `drainRefreshQueue` (the projection's own drain) runs every registered consumer's hook on
 * the SAME transaction after its own work, so a roster write and the classification it
 * triggers commit or roll back together — the interactive path awaits it, exactly as spec
 * §2.4 requires. Nothing under `operations/rostering` is edited to emit an event; this file
 * READS the queue through rostering's own surface, the same direction `attendance`'s own
 * `drainAttendanceOutOfRoster` takes (`grid/out-of-roster-drain.ts`, PD-150/PD-335).
 *
 * ONE RUN PER OUTSTANDING PAIR, over the pair's own period. `triggers.ts`'s `roster_change`
 * mapping already opens one run per affected contract × period from a contract-date range;
 * the queue's grain is already that pair, so the range is the period's first and last day.
 *
 * NOTHING TO CLASSIFY IS NOT AN ERROR (spec §2.9, the same rule P4-FIX-12a's attendance
 * consumer follows):
 *
 *   · A pair with NO `attendance_record` rows in its period opens no run at all. A roster
 *     generated for months nobody has attended yet must not litter `classification_run`
 *     with empty rows — the run exists to carry a classification, and there is none. The
 *     pair is still marked consumed: the roster change it records is genuinely seen.
 *   · A `NoActiveRuleSetError` for a pair means the same thing — a run cannot exist without
 *     a `rule_set_id` (0402's NOT NULL FK) — so it is caught, the pair is marked consumed,
 *     and the next pair is served. Anything else propagates and rolls the writer back: a
 *     genuine defect is never swallowed. Subject halts and locked contract-days are
 *     recorded on the run rows by `processRecords` and never thrown.
 *
 * `ctx` is the writing request's context when `drainRefreshQueue` has one, so a triggered
 * run carries the actor who clicked (`triggered_by`). When there is none — the generator's
 * own drain, a spec's direct drain — this builds the minimal hook context the classification
 * module uses and the writer's actor stays absent from the run row (the column is nullable by
 * design); the empty actor is mapped to NULL by `insertRun`.
 */
export async function drainClassificationRefresh(tx: Tx, ctx?: WriteContext): Promise<number> {
  const pairs = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.classification)
  if (pairs.length === 0) return 0

  // Deterministic order, the reason `out-of-roster-drain.ts` orders its targets: two
  // concurrent drains mark an overlapping pair set in the SAME order, so their writes into
  // `rostering_refresh_consumption` cannot deadlock (`40P01`) with nothing to retry them.
  const ordered = [...pairs].toSorted(
    (a, b) =>
      a.employment_contract_id.localeCompare(b.employment_contract_id) ||
      a.period.localeCompare(b.period),
  )

  const withRecords = await pairsWithAttendance(tx, ordered)
  if (withRecords.size > 0) {
    const dispatcher = createClassificationTriggerDispatcher()
    // A drain with no session (the generator's regeneration of a pattern with live
    // assignments; a spec's direct `drainRefreshQueue(tx)`) is attributed to the reserved
    // `system` actor rather than to nobody: the run may open or close an
    // `unauthorised_overtime` item, and 0302 requires a resolver's name on a resolved item —
    // an empty string would satisfy the CHECK and name no one. `system` is the same reserved
    // actor the dev seed activates the rule set as.
    for (const pair of ordered) {
      const legalEntityId = withRecords.get(pairKey(pair))
      if (!legalEntityId) continue
      const runCtx: WriteContext = ctx ?? {
        actorId: 'system', actorRole: '', realm: 'staff', requestId: ulid(), legalEntityId,
      }
      const { fromDate, toDate } = periodBounds(pair.period)
      try {
        await dispatcher.dispatch(
          {
            kind: 'roster_change',
            employmentContractId: pair.employment_contract_id,
            fromDate,
            toDate,
          },
          runCtx,
        )
      } catch (error) {
        if (error instanceof NoActiveRuleSetError) continue
        throw error
      }
    }
  }

  // Read-then-mark, exactly as `drainRefreshQueue` does for its own consumer: mark exactly
  // the pairs this drain read, at the generation it read them, so a concurrent re-dirty
  // stays outstanding for the next drain. A rolled-back write rolls this mark back too, so
  // the pairs stay outstanding for the next attempt.
  await markRefreshConsumed(tx, REFRESH_CONSUMERS.classification, ordered)
  return ordered.length
}

function pairKey(pair: RefreshPair): string {
  return `${pair.employment_contract_id}|${pair.period}`
}

/**
 * The pairs in this batch that have at least one `attendance_record` in their period — one
 * set-oriented read over the whole batch, the shape `out-of-roster-drain.ts` uses for its
 * targets. A pair absent from this set has nothing to classify.
 */
async function pairsWithAttendance(
  tx: Tx,
  pairs: readonly RefreshPair[],
): Promise<Map<string, string>> {
  const { rows } = await tx.query<{
    employment_contract_id: string
    period: string
    legal_entity_id: string
  }>(
    `SELECT DISTINCT ar.employment_contract_id, to_char(ar.entry_date, 'YYYY-MM') AS period,
            ar.legal_entity_id
       FROM attendance_record ar
       JOIN unnest($1::text[], $2::text[]) AS pair(employment_contract_id, period)
         ON pair.employment_contract_id = ar.employment_contract_id
        AND ar.entry_date >= to_date(pair.period || '-01', 'YYYY-MM-DD')
        AND ar.entry_date <  to_date(pair.period || '-01', 'YYYY-MM-DD') + interval '1 month'`,
    [pairs.map((pair) => pair.employment_contract_id), pairs.map((pair) => pair.period)],
  )
  return new Map(rows.map((row) => [
    `${row.employment_contract_id}|${row.period}`,
    row.legal_entity_id,
  ]))
}

/** The inclusive `yyyy-MM-dd` window of one `yyyy-MM` period. */
function periodBounds(period: string): { fromDate: string; toDate: string } {
  const [year, month] = period.split('-').map(Number)
  if (!year || !month) {
    throw new Error(`classification roster-refresh-drain: ${period} is not a yyyy-MM period`)
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { fromDate: `${period}-01`, toDate: `${period}-${String(lastDay).padStart(2, '0')}` }
}
