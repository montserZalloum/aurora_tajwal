import { DEFAULT_MISMATCH_TOLERANCE_SECONDS } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { raiseQueueItems, type QueueItemWrite } from '../cleaning/review-queue-writer.js'
import { legalEntityCodeById, queueItemSlaFor } from '../records/records-support.js'
import { computeMismatchRows } from './comparison.service.js'

/**
 * P3-T33's contract-month detector (PD-311/PD-312/PD-337). It is a job surface, not an
 * HTTP read: the comparison GET stays pure (PD-312), while this caller raises the open
 * `roster_mismatch` items. The computation is `comparison.service.ts`'s own
 * `computeMismatchRows` — the SAME walk `GET /attendance/mismatch` serves, run over the
 * caller's whole entity (no filters) at `DEFAULT_MISMATCH_TOLERANCE_SECONDS` (PD-312: the
 * band is the constant, never a request's slider). One open item per beyond-band
 * `{employment_contract_id, period}`, through `raiseQueueItems`; a rerun re-hit is
 * swallowed by the writer's open-subject `ON CONFLICT DO NOTHING`, so the same four
 * subjects stay the same four rows.
 *
 * The SLA resolves through `records-support.ts`'s existing helpers (`legalEntityCodeById`
 * + `queueItemSlaFor`) — rule resolution is never duplicated here.
 */
export async function detectRosterMismatches(
  ctx: ScopeContext,
  period: string,
): Promise<void> {
  const computed = await computeMismatchRows(ctx, period, {}, DEFAULT_MISMATCH_TOLERANCE_SECONDS)
  const legalEntityId = ctx.principal.legalEntityId

  const items = computed
    .filter((entry) => entry.row.beyond_tolerance)
    .map(
      (entry): QueueItemWrite<'roster_mismatch'> => ({
        kind: 'roster_mismatch',
        subjectRef: { employment_contract_id: entry.row.employment_contract_id, period },
        // Exactly the six keys PD-337 records; a null declaration/deviation stays null.
        evidence: {
          roster_seconds: entry.rosterSeconds,
          declared_seconds: entry.declaredSeconds,
          actual_seconds: entry.actualSeconds,
          deviation_vs_roster: entry.row.deviation_vs_roster.seconds,
          deviation_vs_declared: entry.row.deviation_vs_declared?.seconds ?? null,
          tolerance_seconds: DEFAULT_MISMATCH_TOLERANCE_SECONDS,
        },
        personId: entry.row.person_id,
        siteId: entry.row.site_id,
        departmentId: entry.row.department_id,
        period,
        legalEntityId,
      }),
    )
  if (items.length === 0) return

  await inTransaction(async (tx) => {
    const sla = await queueItemSlaFor(tx, await legalEntityCodeById(tx, legalEntityId), 'roster_mismatch')
    await raiseQueueItems(tx, items, () => sla)
  })
}
