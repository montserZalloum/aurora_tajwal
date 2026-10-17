import { ulid } from 'ulid'
import type { WriteContext } from '../../../platform/db/repository.js'
import { currentTx, withTransaction } from '../../../platform/db/tx.js'
import { appPool } from '../../../platform/db/pool.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import {
  computeInputsHash,
  readPayrollAllowanceFingerprint,
  readPayrollInputs,
  serializePayrollInputs,
  type PayrollInputs,
} from './inputs.js'
import { lockPayrollAllowanceContracts, lockPayrollRunSubject } from './freshness.js'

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
function rowCounts(
  inputs: readonly PayrollInputs[],
  allowanceRows: number,
): Record<string, number> {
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
    contract_allowance: allowanceRows,
  }
}

/**
 * Serialises the inputs, writes the bytes through the object-store port and INSERTs the
 * ledger-adjacent snapshot row. Returns the ids the run records.
 */
export async function writePayrollInputSnapshot(
  runId: string,
  inputs: readonly PayrollInputs[],
  ctx: WriteContext & {
    legalEntityId?: string
    allowanceFingerprint: string
    allowanceRowCount: number
  },
): Promise<{
  snapshotId: string
  contentHash: string
  storageKey: string
  rowCounts: Record<string, number>
}> {
  const payload = serializePayrollInputs(inputs)
  const bytes = new TextEncoder().encode(payload)
  const contentHash = computeInputsHash(inputs, ctx.allowanceFingerprint)
  const store = createLocalVolumeObjectStore()
  const stored = await store.put({
    bucket: `payroll/runs/${runId}`,
    file: { bytes, contentType: 'application/json', originalName: 'inputs.json' },
    uploadedBy: ctx.actorId,
  })

  const snapshotId = ulid()
  const counts = rowCounts(inputs, ctx.allowanceRowCount)
  const { rows } = await queryable().query<{ legal_entity_id: string }>(
    `SELECT legal_entity_id FROM payroll_run WHERE id = $1`,
    [runId],
  )
  const legalEntityId = ctx.legalEntityId ?? rows[0]?.legal_entity_id ?? null
  await queryable().query(
    `INSERT INTO payroll_input_snapshot
       (id, legal_entity_id, payroll_run_id, content_hash, allowance_fingerprint, storage_key, row_counts)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6, $7::jsonb)`,
    [
      snapshotId,
      legalEntityId,
      runId,
      contentHash,
      ctx.allowanceFingerprint,
      stored.key,
      JSON.stringify(counts),
    ],
  )
  return { snapshotId, contentHash, storageKey: stored.key, rowCounts: counts }
}

export function createPayrollInputSnapshotWriter() {
  return {
    async write(runId: string, ctx: WriteContext) {
      const write = async () => {
        const tx = queryable()
        await lockPayrollRunSubject(tx, runId)
        const inputs = await readPayrollInputs(runId, ctx)
        await lockPayrollAllowanceContracts(tx, inputs.map((input) => input.contract.id))
        const allowance = await readPayrollAllowanceFingerprint(inputs)
        return writePayrollInputSnapshot(runId, inputs, {
          ...ctx,
          allowanceFingerprint: allowance.fingerprint,
          allowanceRowCount: allowance.rowCount,
        })
      }
      return currentTx() ? write() : withTransaction(write)
    },
  }
}
