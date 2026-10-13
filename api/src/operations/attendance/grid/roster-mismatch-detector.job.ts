import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { raiseQueueItems, type QueueItemWrite } from '../cleaning/review-queue-writer.js'
import { closeClearedQueueItems, excludedFromRecheckSql } from '../queues/auto-close.js'
import { legalEntityCodeById, queueItemSlaFor } from '../records/records-support.js'
import { fixedPayExemptVerdicts } from '../facts/fixed-pay-exempt.js'
import { computeMismatchRows, type ComputedMismatchRow } from './comparison.service.js'
import { periodBounds } from './grid-support.js'

/** Inclusive `from`…`to`, the same day walk `day-facts.ts` uses. */
function eachDate(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    out.push(new Date(at).toISOString().slice(0, 10))
  }
  return out
}

/** One finished contract-month measurement, split by the band. A fixed-pay exempt month is in
 *  neither list: it is excluded from the comparison, not measured within it. */
export type RosterMismatchMonth = {
  beyond: ComputedMismatchRow[]
  settled: ComputedMismatchRow[]
}

export async function measureRosterMismatchMonth(
  ctx: ScopeContext,
  period: string,
): Promise<RosterMismatchMonth> {
  const computed = await computeMismatchRows(ctx, period, {})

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

  const measured = computed.filter((entry) => !exemptAllMonth(entry.row.employment_contract_id))
  return {
    beyond: measured.filter((entry) => entry.row.beyond_tolerance),
    settled: measured.filter((entry) => !entry.row.beyond_tolerance),
  }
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
 * AN ITEM WHOSE MONTH IS BACK INSIDE ITS BAND IS CLOSED BY THE SYSTEM. The finding is a
 * measurement, not a decision: when a later run measures the same contract-month within its
 * band (classification finished, a manual entry, an accepted out-of-roster day, a roster or
 * band edit), nothing is left for a reviewer to act on, and the shared closer
 * (`queues/auto-close.ts`) resolves it as `condition_cleared` with the new numbers in the
 * note. The same measurement is this kind's registered re-check (`rosterMismatchRecheck`,
 * the trigger), so the hourly queue sweep closes it even when no detector run comes by. A
 * contract-month that is no longer measured at all (out of scope, gone from the population)
 * is NOT closed — a missing measurement is not a settled one — and neither is a fixed-pay
 * exempt month, which is excluded from the comparison rather than measured within band.
 * The one exception is a contract that no longer EXISTS in that month (`orphanedRosterMismatches`).
 *
 * Returns the number of items raised (0 on a rerun).
 */
export async function detectRosterMismatches(
  ctx: ScopeContext,
  period: string,
): Promise<number> {
  const legalEntityId = ctx.principal.legalEntityId
  const { beyond, settled } = await measureRosterMismatchMonth(ctx, period)

  await closeSettledRosterMismatches(legalEntityId, period, settled)
  await closeOrphanedRosterMismatches(legalEntityId, period)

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
 *  period — the subject is `{employment_contract_id, period}` (PD-337). A system closure is
 *  not a review: the numbers it was RAISED with were never accepted by anyone, so when the
 *  month returns to exactly those numbers it is a finding again. */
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
        AND rqi.resolution_kind <> 'condition_cleared'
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

function hoursText(seconds: number): string {
  return String(Math.round((seconds / 3600) * 100) / 100)
}

/** The Arabic note a system closure carries — the numbers that settled the month. */
export function settledRosterMismatchNote(entry: ComputedMismatchRow): string {
  const declared =
    entry.declaredSeconds === null ? '' : `، المعلن ${hoursText(entry.declaredSeconds)} س`
  return (
    `أُغلق تلقائياً — زال عدم التطابق: الروستر ${hoursText(entry.rosterSeconds)} س، ` +
    `الفعلي ${hoursText(entry.actualSeconds)} س${declared}، ` +
    `الفرق ${hoursText(entry.row.deviation_vs_roster.seconds)} س ضمن السماحية ` +
    `${hoursText(entry.row.tolerance.seconds)} س`
  )
}

/** Closes the unresolved items of `period` whose contract-month this run measured settled —
 *  never one the shared sweep would skip (a frozen month, a migrated finding). */
async function closeSettledRosterMismatches(
  legalEntityId: string,
  period: string,
  settled: readonly ComputedMismatchRow[],
): Promise<void> {
  if (settled.length === 0) return
  const byContract = new Map(settled.map((entry) => [entry.row.employment_contract_id, entry]))
  await inTransaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; employment_contract_id: string }>(
      `SELECT q.id, q.subject_ref->>'employment_contract_id' AS employment_contract_id
         FROM review_queue_item q
        WHERE q.legal_entity_id = $1 AND q.kind = 'roster_mismatch' AND q.status <> 'resolved'
          AND q.subject_ref->>'period' = $2
          AND q.subject_ref->>'employment_contract_id' = ANY($3)
          AND NOT ${excludedFromRecheckSql('q')}`,
      [legalEntityId, period, [...byContract.keys()]],
    )
    await closeClearedQueueItems(
      tx,
      'roster_mismatch',
      rows.map((row) => ({ id: row.id, note: settledRosterMismatchNote(byContract.get(row.employment_contract_id)!) })),
    )
  })
}

/**
 * G-59 (Cementra Other July 2026) — an open item whose contract is no longer employed in the
 * item's month at all. The item was a true finding when raised; then an amendment or a close
 * ended the contract before the month (C01–C14: September items raised at 07:38 on
 * open-ended contracts, which a 2 Jul amendment ended at 10:51 — the successors carry their
 * own September items). The contract-month leaves the measured population (`fetchContracts`'
 * live-window predicate), so the settled-month closer never sees it, and by the rule above a
 * missing measurement stays open — forever, naming 208 h of roster the contract can no
 * longer have.
 *
 * This is not a missing measurement: outside its window a contract has no roster
 * (`rostering_day` clips to it), and when it also has NO attendance record in the month its
 * actual is 0 by construction, so the month is measured empty. Only then is the item closed,
 * with a note naming the contract's window. A record still on the ended contract in that month
 * is a different problem (attendance outside employment) and the item stays open. A frozen
 * month or a migrated finding is never touched (`excludedFromRecheckSql`). Nothing about the
 * contract's dates is inferred: an open-ended contract is live, and its item stays.
 */
export async function orphanedRosterMismatches(
  legalEntityId: string,
  period: string,
  itemIds?: readonly string[],
): Promise<{ id: string; note: string }[]> {
  const { start, end } = periodBounds(period)
  const { rows } = await appPool().query<{ id: string; effective_from: string; effective_to: string | null }>(
    `SELECT q.id, ec.effective_from::text AS effective_from, ec.effective_to::text AS effective_to
       FROM review_queue_item q
       JOIN employment_contract ec
         ON ec.id = q.subject_ref->>'employment_contract_id' AND ec.legal_entity_id = q.legal_entity_id
      WHERE q.legal_entity_id = $1 AND q.kind = 'roster_mismatch' AND q.status <> 'resolved'
        AND q.subject_ref->>'period' = $2
        AND NOT (ec.effective_from < $4::date AND (ec.effective_to IS NULL OR ec.effective_to > $3::date))
        AND NOT EXISTS (
              SELECT 1 FROM attendance_record ar
               WHERE ar.employment_contract_id = ec.id
                 AND ar.entry_date >= $3::date AND ar.entry_date < $4::date)
        AND ($5::text[] IS NULL OR q.id = ANY($5::text[]))
        AND NOT ${excludedFromRecheckSql('q')}`,
    [legalEntityId, period, start, end, itemIds ? [...itemIds] : null],
  )
  return rows.map((row) => ({
    id: row.id,
    note:
      `أُغلق تلقائياً — العقد غير سارٍ في ${period} ` +
      `(سريانه من ${row.effective_from}${row.effective_to ? ` حتى ${row.effective_to}` : ''}): ` +
      'لا روستر ولا حضور عليه في هذا الشهر',
  }))
}

async function closeOrphanedRosterMismatches(legalEntityId: string, period: string): Promise<void> {
  const orphaned = await orphanedRosterMismatches(legalEntityId, period)
  if (orphaned.length === 0) return
  await inTransaction((tx) => closeClearedQueueItems(tx, 'roster_mismatch', orphaned))
}
