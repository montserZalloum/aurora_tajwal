import type { CleaningSummary } from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx, inTransaction } from '../../../platform/db/tx.js'
import type { CleaningEngine } from '../index.js'
import { type CleaningActionWrite, writeCleaningActions } from './cleaning-action.js'
import { resolveCleaningParameters } from './parameters.js'
import { runPairingMachine } from './state-machine.js'
import { loadBatchStreams, type StreamPunch } from './streams.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is open (AD-7, `tx.ts`), the app pool otherwise. Every
 *  read and write below goes through this rather than `appPool()` directly, so the whole of
 *  `clean()` (wrapped in `inTransaction` below) commits or rolls back as one unit — a
 *  half-finished run must never leave a punch `collapsed_duplicate` with no
 *  `cleaning_action` row naming the rule that moved it (`no-silent-cleaning.spec.ts`). */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/** `import_batch.warnings`' own `row_out_of_declared_window` marker — duplicated here as a
 *  literal (rather than imported from T05's `import.service.ts`) so this lane's own file
 *  does not depend on another lane's export surviving unchanged; the value is the wire
 *  format the column stores, not an implementation detail either side owns exclusively. */
const OUT_OF_WINDOW_CODE = 'row_out_of_declared_window'

type BatchCounts = {
  legalEntityId: string
  rowCount: number
  physicalRows: number
  insertedCount: number
  warningsCount: number
  rowsRejected: number
  filoNightRepairs: number
}

async function loadBatchCounts(batchId: string): Promise<BatchCounts> {
  const { rows } = await queryable().query<{
    legal_entity_id: string
    row_count: number
    physical_rows: number
    inserted_count: number
    warnings_count: number
    rows_rejected: number
  }>(
    `SELECT legal_entity_id, row_count, physical_rows, inserted_count,
            jsonb_array_length(warnings) AS warnings_count,
            (SELECT count(*)
               FROM jsonb_array_elements(warnings) w
              WHERE w ->> 'code' = $2)::int AS rows_rejected
       FROM import_batch
      WHERE id = $1`,
    [batchId, OUT_OF_WINDOW_CODE],
  )
  const row = rows[0]
  if (!row) throw new Error(`CleaningEngine.clean: no import_batch found for id ${batchId}`)

  // T06's own repairs, formed at import time (§2.3's night re-pairing) or by the importer's
  // same-day filo_row pair — read back, never recomputed: this engine writes no punch_pair.
  const { rows: filoRows } = await queryable().query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM punch_pair
      WHERE import_batch_id = $1 AND pairing_method = 'filo_night_repair'`,
    [batchId],
  )

  return {
    legalEntityId: row.legal_entity_id,
    rowCount: Number(row.row_count),
    physicalRows: Number(row.physical_rows),
    insertedCount: Number(row.inserted_count),
    warningsCount: Number(row.warnings_count),
    rowsRejected: Number(row.rows_rejected),
    filoNightRepairs: Number(filoRows[0]?.n ?? 0),
  }
}

type ResolutionCounts = {
  quarantined: number
  foreignCandidates: number
  departmentMismatches: number
}

/**
 * PD-167: `clean()` never resolves — these three counts are read straight off whatever
 * `punch_event.resolution_status`/`resolution_reason` already say for the batch, never
 * computed by running `ResolutionService` here. On every spec in this lane nothing has
 * resolved anything before `clean()` runs, so all three are legitimately zero for the whole
 * phase today — a debt named in the lane's own report, not a silent default.
 */
async function loadResolutionCounts(batchId: string): Promise<ResolutionCounts> {
  const { rows } = await queryable().query<{ quarantined: string; foreign: string; mismatches: string }>(
    `SELECT
       count(*) FILTER (WHERE resolution_status = 'quarantined')::text AS quarantined,
       count(*) FILTER (WHERE resolution_status = 'foreign_candidate')::text AS foreign,
       count(*) FILTER (WHERE resolution_reason = 'department_string_mismatch')::text AS mismatches
     FROM punch_event
    WHERE import_batch_id = $1`,
    [batchId],
  )
  const row = rows[0]
  return {
    quarantined: Number(row?.quarantined ?? 0),
    foreignCandidates: Number(row?.foreign ?? 0),
    departmentMismatches: Number(row?.mismatches ?? 0),
  }
}

/**
 * `CleaningEngine.clean(batchId, runNo)` — §2.5's declared rules, and ONLY those (PD-167).
 *
 * Order per `0300`'s own comment on `cleaning_action.run_no` ("resolve, then clean, then
 * pair"): this method never resolves and never writes a `punch_pair` — it (1) collapses
 * same-state duplicates within `duplicate_window_minutes`, keying on the raw stream so a
 * three-in-a-row chain collapses against its own PREVIOUS RAW punch, never against a
 * survivor (the 45-not-44 ruling); (2) discards sub-window in/out noise pairs, keying the
 * same way — the two sets are made DISJOINT before either is written or counted, so a punch
 * that would otherwise qualify for both is charged to exactly one (whichever UPDATE runs
 * last decides the punch's actual `cleaning_state`, so that is the set it stays counted
 * under); (3) runs §2.6's machine over what is left — PURELY to COUNT and itemise the
 * orphan/over-20h/breach residue, never to persist a pair; (4) writes one `cleaning_action`
 * row per rule this run touched; (5) returns the batch's cumulative `CleaningSummary` and
 * writes it onto `import_batch.cleaning_report`.
 *
 * The whole method runs inside one transaction (AD-7) — the two `cleaning_state` UPDATEs,
 * the `cleaning_action` itemisation and the `cleaning_report` write commit or roll back
 * together, so a mid-run failure never leaves a punch moved with nothing naming the rule.
 */
export class PgCleaningEngine implements CleaningEngine {
  async clean(batchId: string, runNo = 1): Promise<CleaningSummary> {
    return inTransaction(async () => {
      const params = await resolveCleaningParameters(batchId)
      const streams = await loadBatchStreams(batchId)

      const collapsed = new Set<string>()
      const discarded = new Set<string>()
      const breaches = new Set<string>()

      for (const stream of streams.values()) {
        for (let i = 1; i < stream.length; i += 1) {
          const prev = stream[i - 1]!
          const curr = stream[i]!
          const gapSeconds =
            (new Date(curr.punchedAt).getTime() - new Date(prev.punchedAt).getTime()) / 1000
          if (gapSeconds < 0) continue

          if (prev.punchState === curr.punchState) {
            if (gapSeconds <= params.duplicateWindowMinutes * 60) {
              collapsed.add(curr.id) // the LATER punch moves; the earlier one is kept
            } else {
              breaches.add(curr.id)
            }
          } else if (
            prev.punchState === 'check_in' &&
            curr.punchState === 'check_out' &&
            gapSeconds <= params.noisePairMinutes * 60
          ) {
            discarded.add(prev.id)
            discarded.add(curr.id)
          }
        }
      }

      // Make the two rules disjoint BEFORE either is written or counted. The single
      // adjacent-pair walk above can add one punch to `collapsed` (as the LATER of a
      // same-state pair) and then, on the very next iteration, to `discarded` (as the
      // EARLIER of an in/out noise pair) — e.g. `in 07:00, in 07:01, out 07:02` at the
      // 3 min/5 min defaults. The `discarded_noise` UPDATE below runs after the
      // `collapsed_duplicate` one and wins in the database, so `discarded` is the set a
      // double-claimed punch actually ends up in; dropping it from `collapsed` here keeps
      // `duplicates_collapsed`, the `same_state_duplicate` action row and `kept` all
      // agreeing with the one state the punch is actually left in, instead of `kept`
      // double-subtracting it and a `collapsed` action row naming a punch the database
      // records as `discarded_noise`.
      for (const id of discarded) collapsed.delete(id)

      if (collapsed.size > 0) {
        await queryable().query(
          `UPDATE punch_event SET cleaning_state = 'collapsed_duplicate' WHERE id = ANY($1::text[])`,
          [[...collapsed]],
        )
      }
      if (discarded.size > 0) {
        await queryable().query(
          `UPDATE punch_event SET cleaning_state = 'discarded_noise' WHERE id = ANY($1::text[])`,
          [[...discarded]],
        )
      }

      // §2.6's machine, over what is left, purely to count and itemise the residue.
      const removed = new Set<string>([...collapsed, ...discarded])
      let unpairedQueued = 0
      let orphanOutsQueued = 0
      let over20hFlagged = 0
      const orphanActionIds: string[] = []
      const over20hActionIds: string[] = []

      for (const stream of streams.values()) {
        const kept: StreamPunch[] = stream.filter((punch) => !removed.has(punch.id))
        const result = runPairingMachine(
          kept,
          'oldest_plausible',
          params.pairingWindowHours,
          params.maxSpanHours,
        )
        unpairedQueued += result.orphanIn.length + result.strayIn.length
        orphanOutsQueued += result.orphanOut.length
        orphanActionIds.push(
          ...result.orphanIn.map((p) => p.id),
          ...result.strayIn.map((p) => p.id),
          ...result.orphanOut.map((p) => p.id),
        )
        for (const shift of result.shifts) {
          if (shift.over20h) {
            over20hFlagged += 1
            over20hActionIds.push(shift.inPunch.id, shift.outPunch.id)
          }
        }
      }

      const batch = await loadBatchCounts(batchId)

      const actions: CleaningActionWrite[] = []
      if (collapsed.size > 0) {
        actions.push({
          batchId,
          legalEntityId: batch.legalEntityId,
          runNo,
          rule: 'same_state_duplicate',
          action: 'collapsed',
          parameterValue: `${params.duplicateWindowMinutes} minutes`,
          ruleId: params.ruleId,
          punchEventIds: [...collapsed],
        })
      }
      if (discarded.size > 0) {
        actions.push({
          batchId,
          legalEntityId: batch.legalEntityId,
          runNo,
          rule: 'noise_pair',
          action: 'discarded',
          parameterValue: `${params.noisePairMinutes} minutes`,
          ruleId: params.ruleId,
          punchEventIds: [...discarded],
        })
      }
      if (orphanActionIds.length > 0) {
        // BOTH residue directions — unpaired_punch and orphan_out — land under this ONE rule
        // value (`c1:383-387`'s own identity: the sum of cardinalities equals
        // unpaired_punches_queued + orphan_outs_queued). `writeCleaningActions` skips this
        // insert when `pair()` already wrote the same `(batch, run, rule, action)` row —
        // the mechanism that keeps a clean()-then-pair() composition from double-itemising
        // one run's residue.
        actions.push({
          batchId,
          legalEntityId: batch.legalEntityId,
          runNo,
          rule: 'orphan',
          action: 'queued',
          parameterValue: `${params.pairingWindowHours} hours`,
          ruleId: params.ruleId,
          punchEventIds: [...new Set(orphanActionIds)],
        })
      }
      if (over20hActionIds.length > 0) {
        actions.push({
          batchId,
          legalEntityId: batch.legalEntityId,
          runNo,
          rule: 'over_20h_span',
          action: 'flagged',
          parameterValue: `${params.maxSpanHours} hours`,
          ruleId: params.ruleId,
          punchEventIds: [...new Set(over20hActionIds)],
        })
      }
      if (breaches.size > 0) {
        actions.push({
          batchId,
          legalEntityId: batch.legalEntityId,
          runNo,
          rule: 'punch_state_breach',
          action: 'monitored',
          parameterValue: null,
          ruleId: params.ruleId,
          punchEventIds: [...breaches],
        })
      }
      await writeCleaningActions(queryable(), actions)

      const resolutionCounts = await loadResolutionCounts(batchId)
      const kept = batch.insertedCount - collapsed.size - discarded.size

      const summary: CleaningSummary = {
        parsed_rows: batch.rowCount,
        physical_rows: batch.physicalRows,
        // PD-170: rows that reached `ingest()` as a `PunchRow` and were then refused for
        // lying outside the declared window — read back from `import_batch.warnings`
        // (`row_out_of_declared_window`), never folded into `punch_events_already_present`
        // (PD-128 forbids conflating a natural-key rejection with any other category, and
        // this is the same conflation run backwards).
        rows_rejected: batch.rowsRejected,
        punch_events_inserted: batch.insertedCount,
        punch_events_already_present: Math.max(
          batch.rowCount - batch.insertedCount - batch.rowsRejected,
          0,
        ),
        kept,
        duplicates_collapsed: collapsed.size,
        noise_punches_discarded: discarded.size,
        noise_pairs_discarded: discarded.size / 2,
        pairs_created: 0, // PD-167: clean() never writes a punch_pair — pair() merges the
        // real batch total onto `import_batch.cleaning_report` after it runs.
        unpaired_punches_queued: unpairedQueued,
        orphan_outs_queued: orphanOutsQueued,
        over_20h_spans_flagged: over20hFlagged,
        punch_state_breaches_monitored: breaches.size,
        filo_night_repairs: batch.filoNightRepairs,
        punches_quarantined: resolutionCounts.quarantined,
        foreign_candidates: resolutionCounts.foreignCandidates,
        department_string_mismatches: resolutionCounts.departmentMismatches,
        parse_warnings: batch.warningsCount,
      }

      await queryable().query('UPDATE import_batch SET cleaning_report = $2::jsonb WHERE id = $1', [
        batchId,
        JSON.stringify(summary),
      ])

      return summary
    })
  }
}
