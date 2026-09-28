import { ulid } from 'ulid'
import type { WriteContext } from '../../../platform/db/repository.js'
import { currentTx } from '../../../platform/db/tx.js'
import { appPool } from '../../../platform/db/pool.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import {
  computeInputsHash,
  readPayrollInputs,
  serializePayrollInputs,
  type PayrollInputs,
} from './inputs.js'

/**
 * P5-T05 — the input snapshot writer (AD-2, spec §1.1): the inputs a run read are
 * serialised to the object store and a `payroll_input_snapshot` row records the hash,
 * the storage key and the per-table row counts. WRITTEN AT START, before compute.
 *
 * `payroll_input_snapshot` is append-only by privilege (migration 0503 revokes UPDATE),
 * so the writer only ever INSERTs. The snapshot is what a 2027 re-run of May 2026 reads:
 * the same inputs reproduce the same numbers, or the difference is a reportable event.
 */

function queryable() {
  return currentTx() ?? appPool()
}

/** Per-source-table row counts, so the diff can say «the population changed». */
function rowCounts(inputs: readonly PayrollInputs[]): Record<string, number> {
  const persons = new Set(inputs.map((input) => input.person.id))
  let dayRows = 0
  let patternRows = 0
  let leaveRows = 0
  let instalmentRows = 0
  let participationRows = 0
  const appliedOverrides = new Set<string>()
  const negativeNetDecisions = new Set<string>()
  const carriedNegativeNets = new Set<string>()
  for (const input of inputs) {
    dayRows += input.classifiedDays.length
    patternRows += input.rosterByDate.size
    leaveRows += input.leaveRequests.length
    instalmentRows += input.advanceInstalments.length
    for (const override of input.appliedOverrides) appliedOverrides.add(override.id)
    for (const decision of input.negativeNetDecisions) negativeNetDecisions.add(decision.overrideId)
    for (const carried of input.carriedNegativeNets) carriedNegativeNets.add(carried.id)
    if (input.participation) participationRows += 1
  }
  return {
    employment_contract: inputs.length,
    person: persons.size,
    day_classification: dayRows,
    pattern_day: patternRows,
    leave_request: leaveRows,
    advance_installment: instalmentRows,
    override: appliedOverrides.size,
    negative_net_decision: negativeNetDecisions.size,
    carried_negative_net: carriedNegativeNets.size,
    pay_cycle_participation: participationRows,
  }
}

/**
 * Serialises the inputs, writes the bytes through the object-store port and INSERTs the
 * ledger-adjacent snapshot row. Returns the ids the run records.
 */
export async function writePayrollInputSnapshot(
  runId: string,
  inputs: readonly PayrollInputs[],
  ctx: WriteContext & { legalEntityId?: string },
): Promise<{
  snapshotId: string
  contentHash: string
  storageKey: string
  rowCounts: Record<string, number>
}> {
  const payload = serializePayrollInputs(inputs)
  const bytes = new TextEncoder().encode(payload)
  const contentHash = computeInputsHash(inputs)
  const store = createLocalVolumeObjectStore()
  const stored = await store.put({
    bucket: `payroll/runs/${runId}`,
    file: { bytes, contentType: 'application/json', originalName: 'inputs.json' },
    uploadedBy: ctx.actorId,
  })

  const snapshotId = ulid()
  const counts = rowCounts(inputs)
  const { rows } = await queryable().query<{ legal_entity_id: string }>(
    `SELECT legal_entity_id FROM payroll_run WHERE id = $1`,
    [runId],
  )
  const legalEntityId = ctx.legalEntityId ?? rows[0]?.legal_entity_id ?? null
  await queryable().query(
    `INSERT INTO payroll_input_snapshot
       (id, legal_entity_id, payroll_run_id, content_hash, storage_key, row_counts)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6::jsonb)`,
    [snapshotId, legalEntityId, runId, contentHash, stored.key, JSON.stringify(counts)],
  )
  return { snapshotId, contentHash, storageKey: stored.key, rowCounts: counts }
}

export function createPayrollInputSnapshotWriter() {
  return {
    async write(runId: string, ctx: WriteContext) {
      const inputs = await readPayrollInputs(runId, ctx)
      return writePayrollInputSnapshot(runId, inputs, ctx)
    },
  }
}
