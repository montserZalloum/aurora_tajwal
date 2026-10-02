import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { raiseQueueItems, type QueueItemWrite } from '../cleaning/review-queue-writer.js'
import { legalEntityCodeById, queueItemSlaFor } from '../records/records-support.js'
import { fixedPayExemptVerdicts } from '../facts/fixed-pay-exempt.js'
import { computeMismatchRows, type ComputedMismatchRow } from './comparison.service.js'

/** Inclusive `from`…`to`, the same day walk `day-facts.ts` uses. */
function eachDate(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    out.push(new Date(at).toISOString().slice(0, 10))
  }
  return out
}

/**
 * P3-T33's contract-month detector (PD-311/PD-312/PD-337/PD-546). It is a job surface, not an
 * HTTP read: the comparison GET stays pure (PD-312), while this caller raises the open
 * `roster_mismatch` items. The computation is `comparison.service.ts`'s own
 * `computeMismatchRows` — the SAME walk `GET /attendance/mismatch` serves, run over the
 * caller's whole entity (no filters) with NO request band, so each contract-month is judged
 * against its own resolved `grace_policy.roster_mismatch_tolerance_hours` (PD-546; PD-312:
 * never a request's slider). One open item per beyond-band `{employment_contract_id, period}`,
 * through `raiseQueueItems`; a rerun re-hit is swallowed by the writer's open-subject
 * `ON CONFLICT DO NOTHING`, so the same four subjects stay the same four rows.
 *
 * PD-546 — A RESOLVED ITEM IS NOT RE-RAISED FOR THE SAME NUMBERS. The writer's conflict rule
 * only sees OPEN items, and `roster-mismatch-trigger.ts` reruns this after every import and on
 * a sweep, so without this check a reviewer who resolves a contract-month would get it back
 * within the hour. A resolution covers the roster, declared and actual seconds it was raised
 * with; when any of the three has moved since, the month is a new finding and is raised again.
 *
 * The SLA resolves through `records-support.ts`'s existing helpers (`legalEntityCodeById`
 * + `queueItemSlaFor`) — rule resolution is never duplicated here.
 *
 * Returns the number of items raised (0 on a rerun).
 */
export async function detectRosterMismatches(
  ctx: ScopeContext,
  period: string,
): Promise<number> {
  const computed = await computeMismatchRows(ctx, period, {})
  const legalEntityId = ctx.principal.legalEntityId

  // PD-673 §12.1 / R9 (PD-546 amended) — a fixed-pay exempt contract is EXCLUDED. Their pay
  // does not come from attendance (OD-6), so «actual vs roster» is a comparison with nothing
  // behind it: an exempt month legitimately has zero actual seconds and would otherwise raise
  // the same finding every month forever. The test is the one dated, per-contract predicate,
  // over the month's own days — a contract that stops being exempt mid-month still has its
  // attendance-based days compared.
  const monthEnd = new Date(`${period}-01T00:00:00Z`)
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1)
  const lastDay = new Date(monthEnd.getTime() - 86_400_000).toISOString().slice(0, 10)
  const verdictDays = eachDate(`${period}-01`, lastDay)
  const verdicts = await fixedPayExemptVerdicts(
    computed.map((entry) => entry.row.employment_contract_id),
    `${period}-01`,
    lastDay,
  )
  const exemptAllMonth = (contractId: string): boolean =>
    verdictDays.every((date) => verdicts.get(`${contractId}|${date}`)?.exempt === true)

  const beyond = computed.filter(
    (entry) => entry.row.beyond_tolerance && !exemptAllMonth(entry.row.employment_contract_id),
  )
  if (beyond.length === 0) return 0
  const reviewed = await resolvedEvidenceBySubject(
    legalEntityId,
    period,
    beyond.map((entry) => entry.row.employment_contract_id),
  )

  const items = beyond
    .filter((entry) => !alreadyReviewed(reviewed.get(entry.row.employment_contract_id), entry))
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
          tolerance_seconds: entry.row.tolerance.seconds,
        },
        personId: entry.row.person_id,
        siteId: entry.row.site_id,
        departmentId: entry.row.department_id,
        period,
        legalEntityId,
      }),
    )
  if (items.length === 0) return 0

  return inTransaction(async (tx) => {
    const sla = await queueItemSlaFor(tx, await legalEntityCodeById(tx, legalEntityId), 'roster_mismatch')
    return raiseQueueItems(tx, items, () => sla)
  })
}

type ReviewedEvidence = {
  roster_seconds: number | null
  declared_seconds: number | null
  actual_seconds: number | null
}

/** Every RESOLVED `roster_mismatch` item's three measured numbers, per contract, for the
 *  period — the subject is `{employment_contract_id, period}` (PD-337). */
async function resolvedEvidenceBySubject(
  legalEntityId: string,
  period: string,
  contractIds: readonly string[],
): Promise<Map<string, ReviewedEvidence[]>> {
  const { rows } = await appPool().query<ReviewedEvidence & { employment_contract_id: string }>(
    `SELECT rqi.subject_ref->>'employment_contract_id' AS employment_contract_id,
            (rqi.evidence->>'roster_seconds')::bigint::int AS roster_seconds,
            (rqi.evidence->>'declared_seconds')::bigint::int AS declared_seconds,
            (rqi.evidence->>'actual_seconds')::bigint::int AS actual_seconds
       FROM review_queue_item rqi
      WHERE rqi.legal_entity_id = $1
        AND rqi.kind = 'roster_mismatch'
        AND rqi.status = 'resolved'
        AND rqi.subject_ref->>'period' = $2
        AND rqi.subject_ref->>'employment_contract_id' = ANY($3)`,
    [legalEntityId, period, [...contractIds]],
  )
  const byContract = new Map<string, ReviewedEvidence[]>()
  for (const row of rows) {
    const list = byContract.get(row.employment_contract_id) ?? []
    list.push(row)
    byContract.set(row.employment_contract_id, list)
  }
  return byContract
}

function alreadyReviewed(reviewed: readonly ReviewedEvidence[] | undefined, entry: ComputedMismatchRow): boolean {
  return (reviewed ?? []).some(
    (evidence) =>
      evidence.roster_seconds === entry.rosterSeconds &&
      evidence.declared_seconds === entry.declaredSeconds &&
      evidence.actual_seconds === entry.actualSeconds,
  )
}
