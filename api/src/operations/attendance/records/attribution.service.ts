import type { AttributionOutcome, AttributionService } from '../index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { findFrozenPeriods } from '../../../platform/periods/frozen-periods.js'
import { raiseQueueItems } from '../cleaning/review-queue-writer.js'
import { resolveSettledAttributionAmbiguousItems } from '../queues/attribution-queue-reconciliation.js'
import { upsertAttributedRecord } from './record-upsert.js'
import { isClientFinalAttendanceDay } from '../../../kernel/approval/index.js'
import { createPayableService } from './payable.service.js'
import { withAttendanceSheetChangeBatch } from './sheet-change-hooks.js'
import { legalEntityCodeById, openQueueItemId, queueItemSlaFor } from './records-support.js'
import { instantWithinWindow, shiftWindowFor } from './shift-window.js'

/**
 * FR-EMP-15, §2.7 — the four-step chain, in order, each step raised the instant it answers
 * so a later step never gets to disagree with an earlier one (`attribution-chain.spec.ts`'s
 * own discipline: every fixture is built so ONLY its own step can answer it).
 *
 *   1. work_code            pair.in_event.work_code -> a contract sharing it (switchable per site)
 *   2. roster_window        exactly one active contract whose roster window contains in_at
 *   3. sole_active_contract exactly one contract active on entry_date
 *   4. attribution_ambiguous -> review_queue_item; the fallback is OFFERED, never applied
 *
 * `AttributionService` has no HTTP surface (`spec.md` §4; `index.ts:368-371`'s own comment)
 * — it runs inside the ingestion pipeline, called with a `punch_pair.id`.
 */

type PairRow = {
  id: string
  personId: string
  inAt: string
  entryDate: string
  workCode: string | null
  legalEntityId: string
  employmentContractId: string | null
}

async function loadPair(tx: Tx, pairId: string): Promise<PairRow> {
  const { rows } = await tx.query<{
    id: string
    person_id: string
    in_at: string
    entry_date: string
    work_code: string | null
    legal_entity_id: string
    employment_contract_id: string | null
  }>(
    `SELECT pp.id, pp.person_id, pp.in_at::text AS in_at, pp.entry_date::text AS entry_date,
            pe.work_code, pp.legal_entity_id, pp.employment_contract_id
       FROM punch_pair pp
       LEFT JOIN punch_event pe
         ON pe.id = pp.in_event_id AND pe.punched_at = pp.in_event_punched_at
      WHERE pp.id = $1`,
    [pairId],
  )
  const row = rows[0]
  if (!row) throw new Error(`AttributionService.attribute: no punch_pair ${pairId}`)
  return {
    id: row.id,
    personId: row.person_id,
    inAt: row.in_at,
    entryDate: row.entry_date,
    workCode: row.work_code,
    legalEntityId: row.legal_entity_id,
    employmentContractId: row.employment_contract_id,
  }
}

type ContractRow = {
  id: string
  siteId: string
  departmentId: string | null
  legalEntityId: string
}

/**
 * Step 3's own predicate, and step 4's candidate pool: PD-592's date liveness is
 * the half-open `[effective_from, effective_to)` range, independent of current status.
 * A later amendment must not erase an earlier punch's contract. Scoped by the PAIR's legal
 * entity (M7/F6): `employment_contract.legal_entity_id` (`0103:145-146`) is an INDEPENDENT
 * column with no composite FK to `person_id`, so one person can hold contracts in two
 * entities, and an entity-1 pair must never attribute to an entity-2 contract.
 */
async function activeContractsOn(
  tx: Tx,
  personId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<ContractRow[]> {
  const { rows } = await tx.query<{
    id: string
    site_id: string
    department_id: string | null
    legal_entity_id: string
  }>(
    `SELECT id, site_id, department_id, legal_entity_id
       FROM employment_contract
      WHERE person_id = $1 AND legal_entity_id = $2
        AND effective_from <= $3::date
        AND (effective_to IS NULL OR $3::date < effective_to)
      ORDER BY id`,
    [personId, legalEntityId, entryDate],
  )
  return rows.map((r) => ({
    id: r.id,
    siteId: r.site_id,
    departmentId: r.department_id,
    legalEntityId: r.legal_entity_id,
  }))
}

/** Step 1 uses the pair's entry-date range, including contracts ended since that day.
 * It is scoped by the pair's entity for the same reason as `activeContractsOn` (M7/F6). */
async function workCodeContracts(
  tx: Tx,
  personId: string,
  workCode: string,
  legalEntityId: string,
  entryDate: string,
): Promise<ContractRow[]> {
  const { rows } = await tx.query<{
    id: string
    site_id: string
    department_id: string | null
    legal_entity_id: string
  }>(
    `SELECT id, site_id, department_id, legal_entity_id
       FROM employment_contract
      WHERE person_id = $1 AND device_work_code = $2 AND legal_entity_id = $3
        AND effective_from <= $4::date
        AND (effective_to IS NULL OR $4::date < effective_to)
      ORDER BY id`,
    [personId, workCode, legalEntityId, entryDate],
  )
  return rows.map((r) => ({
    id: r.id,
    siteId: r.site_id,
    departmentId: r.department_id,
    legalEntityId: r.legal_entity_id,
  }))
}

/** Step 4: raises `attribution_ambiguous`, `{person_id, entry_date}`-keyed, candidates in
 *  `evidence` — OFFERED, never applied (PD-196's `period`/`legalEntityId` obligations). */
async function raiseAmbiguous(
  tx: Tx,
  pair: PairRow,
  candidateContractIds: readonly string[],
): Promise<string> {
  const legalEntityCode = await legalEntityCodeById(tx, pair.legalEntityId)
  const sla = await queueItemSlaFor(tx, legalEntityCode, 'attribution_ambiguous')

  await raiseQueueItems(
    tx,
    [
      {
        kind: 'attribution_ambiguous',
        subjectRef: { person_id: pair.personId, entry_date: pair.entryDate },
        evidence: { candidate_contract_ids: candidateContractIds },
        personId: pair.personId,
        period: pair.entryDate.slice(0, 7),
        legalEntityId: pair.legalEntityId,
      },
    ],
    () => sla,
  )

  // M6/F15 (in-lane half): scoped by the pair's own entity, or a second entity's identical
  // person-day subject can hand this call a FOREIGN row's id (`0302:130-133`'s partial
  // UNIQUE carries no entity column — P3-FIX-08 is the suppression half, a schema change,
  // filed separately).
  const itemId = await openQueueItemId(
    tx,
    'attribution_ambiguous',
    { person_id: pair.personId, entry_date: pair.entryDate },
    pair.legalEntityId,
  )
  if (!itemId) {
    throw new Error(
      `AttributionService.attribute: raiseQueueItems reported no attribution_ambiguous item ` +
        `for (${pair.personId}, ${pair.entryDate})`,
    )
  }
  return itemId
}

export function createAttributionService(): AttributionService {
  return {
    async attribute(pairId: string): Promise<AttributionOutcome> {
      return inTransaction(async (tx) => {
        const pair = await loadPair(tx, pairId)
        return withAttendanceSheetChangeBatch(
          tx,
          { legalEntityId: pair.legalEntityId, actorId: null, source: 'job' },
          async () => {

        // Step 1.
        if (pair.workCode !== null) {
          const matches = await workCodeContracts(tx, pair.personId, pair.workCode, pair.legalEntityId, pair.entryDate)
          if (matches.length === 1) {
            return attribute(tx, pairId, pair, matches[0]!, 'work_code')
          }
        }

        const active = await activeContractsOn(tx, pair.personId, pair.entryDate, pair.legalEntityId)

        // Step 2.
        const withWindow: ContractRow[] = []
        for (const contract of active) {
          const window = await shiftWindowFor(tx, contract.id, pair.entryDate)
          if (!window) continue
          if (await instantWithinWindow(tx, window, pair.inAt)) withWindow.push(contract)
        }
        if (withWindow.length === 1) {
          return attribute(tx, pairId, pair, withWindow[0]!, 'roster_window')
        }

        // Step 3.
        if (active.length === 1) {
          return attribute(tx, pairId, pair, active[0]!, 'sole_active_contract')
        }

        // Step 4 — none of the first three answered.
        const queueItemId = await raiseAmbiguous(
          tx,
          pair,
          active.map((c) => c.id),
        )
        return {
          outcome: 'ambiguous',
          queue_item_id: queueItemId,
          candidate_contract_ids: active.map((c) => c.id),
        }
          },
        )
      })
    },
  }
}

/**
 * RE-012: the resolved contract's DEPARTMENT for the resolved ENTRY DAY — the same pair
 * `createAccountingPeriodLock` (money/payroll/close/lock.ts) and `assertNoClosedPeriodOver`
 * (kernel/identity/contract.service.ts) already check, duplicated here rather than imported
 * because `operations/attendance` has no dependency on `money/payroll` (CONVENTIONS §1's
 * arrow direction) and the check is one indexed lookup, not a service. A contract with no
 * department (`contract.departmentId IS NULL`) is not scoped to any `accounting_period` and
 * is never locked by this check — the same convention `createAccountingPeriodLock` already
 * accepts for that case.
 */
async function frozenPeriodFor(
  tx: Tx,
  departmentId: string | null,
  entryDate: string,
): Promise<{ id: string; departmentId: string; yearMonth: string; status: 'proposed' | 'closed' } | null> {
  if (departmentId === null) return null
  const [first] = await findFrozenPeriods(tx, {
    departmentIds: [departmentId],
    from: entryDate,
    to: entryDate,
  })
  return first ?? null
}

async function attribute(
  tx: Tx,
  pairId: string,
  pair: PairRow,
  contract: ContractRow,
  step: 'work_code' | 'roster_window' | 'sole_active_contract',
): Promise<AttributionOutcome> {
  // Badge reprocessing and repeat imports can try to move a pair away from its prior
  // contract. Preserve a final source day too; guarding only the new target would still
  // rewrite the old signed attendance row during reattribution.
  if (pair.employmentContractId !== null) {
    const { rows: oldContractRows } = await tx.query<{ department_id: string | null }>(
      `SELECT department_id FROM employment_contract
        WHERE id = $1 AND legal_entity_id = $2`,
      [pair.employmentContractId, pair.legalEntityId],
    )
    const oldDepartmentId = oldContractRows[0]?.department_id ?? null
    if (oldDepartmentId && await isClientFinalAttendanceDay(tx, {
      legalEntityId: pair.legalEntityId,
      departmentId: oldDepartmentId,
      date: pair.entryDate,
    })) {
      const { rows: sheetRows } = await tx.query<{ id: string }>(
        `SELECT id FROM daily_sheet
          WHERE legal_entity_id = $1 AND department_id = $2 AND sheet_date = $3::date
          ORDER BY id LIMIT 1`,
        [pair.legalEntityId, oldDepartmentId, pair.entryDate],
      )
      return {
        outcome: 'client_final',
        employment_contract_id: pair.employmentContractId,
        entry_date: pair.entryDate,
        department_id: oldDepartmentId,
        daily_sheet_id: sheetRows[0]?.id ?? '',
      }
    }
  }
  // RE-012 + classification freshness (30 Sep 2026): refuse the WRITE, not the resolution —
  // the chain above already answered whose day this is; a frozen month means the answer is
  // never persisted. `pairId`'s punch stays exactly as `resolveBatch` left
  // it — no attendance_record, no device_seconds, no payable, nothing for classification to
  // enqueue — and the caller (`attributeAndPay`) counts and reports it.
  const frozen = await frozenPeriodFor(tx, contract.departmentId, pair.entryDate)
  if (frozen && contract.departmentId !== null) {
    return {
      outcome: frozen.status === 'proposed' ? 'period_proposed' : 'period_closed',
      employment_contract_id: contract.id,
      entry_date: pair.entryDate,
      department_id: frozen.departmentId,
      year_month: frozen.yearMonth,
    }
  }
  if (contract.departmentId !== null && await isClientFinalAttendanceDay(tx, {
    legalEntityId: contract.legalEntityId,
    departmentId: contract.departmentId,
    date: pair.entryDate,
  })) {
    const { rows: sheetRows } = await tx.query<{ id: string }>(
      `SELECT id FROM daily_sheet
        WHERE legal_entity_id = $1 AND department_id = $2 AND sheet_date = $3::date
        ORDER BY id LIMIT 1`,
      [contract.legalEntityId, contract.departmentId, pair.entryDate],
    )
    return {
      outcome: 'client_final',
      employment_contract_id: contract.id,
      entry_date: pair.entryDate,
      department_id: contract.departmentId,
      daily_sheet_id: sheetRows[0]?.id ?? '',
    }
  }
  const { recordId, previousRecordId } = await upsertAttributedRecord(tx, pairId, {
    personId: pair.personId,
    employmentContractId: contract.id,
    entryDate: pair.entryDate,
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    legalEntityId: contract.legalEntityId,
    // S17: no `WriteContext` reaches this path at all — `attribute()` runs inside the
    // ingestion pipeline, not behind a request — so there is genuinely no actor. `null`,
    // explicit, rather than an optional field an editor can forget to set.
    actorId: null,
  })
  // WS-C3: the chain answered whose day this is, and the answer was then REFUSED as
  // attendance — the exempt overlap left the pair unattributed. This is NOT `ambiguous`
  // (the chain did answer) and NOT a frozen-period refusal (the period is open): the pair
  // stays exactly as `resolveBatch` left it, readable as evidence on T-4/T-6 and outside
  // every reader, and the import commits. The caller counts it as evidence, not attendance.
  if (recordId === null) {
    return {
      outcome: 'left_unattributed',
      punch_pair_id: pairId,
      employment_contract_id: contract.id,
      entry_date: pair.entryDate,
    }
  }
  // PD-619: both payable rows follow their pair sums in this same transaction. The
  // import/manual callers schedule classification for both returned record ids.
  const payable = createPayableService()
  if (previousRecordId !== null) await payable.payable(previousRecordId)
  await payable.payable(recordId)
  // The chain answered, so a step-4 item raised for this person-day on an EARLIER run may now
  // have nothing left to decide. Settle it here — inside this transaction, so the attribution
  // and the closure of its queue item commit or roll back together (the same pairing precedent,
  // `resolvePairedUnpairedPunchItems`). Its own doc carries why a stale item is money-bearing
  // after the cut-over; the reader half is `loadHoldingItems` in `facts/day-facts.ts`.
  await resolveSettledAttributionAmbiguousItems(tx, pair.legalEntityId, {
    personId: pair.personId,
    entryDate: pair.entryDate,
  })
  return {
    outcome: 'attributed',
    record_id: recordId,
    previous_record_id: previousRecordId,
    employment_contract_id: contract.id,
    entry_date: pair.entryDate,
    step,
  }
}
