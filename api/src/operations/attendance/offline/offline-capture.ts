import type { AdjustRecordInput, ManualEntryInput } from '@tajwal/contracts'
import type { WriteContext } from '../../../platform/db/repository.js'
import { owedBy } from '../not-implemented.js'

/**
 * P3-T13 owns this file, and it lives HERE rather than in `surfaces/sync` for one reason:
 * `attendance_record` is this module's table.
 *
 * THE PROBLEM THIS SEAM EXISTS TO PREVENT. `syncCommandSchema`'s `manual_entry` payload IS
 * `manualEntrySchema` and its `adjustment` payload IS `adjustRecordSchema` — the very
 * inputs `GridService.manualEntry` and `GridService.adjust` take online
 * (`packages/contracts/src/attendance/sync.ts`). So the offline replay and the online grid
 * write the same row from the same payload, and if the replay composed that row inside
 * `surfaces/sync`, this system would have TWO writers of money-bearing attendance hours —
 * «a second place for «a 12-hour shift suggests 12, not 8» to be lost», which is the
 * argument `sync.ts` itself makes one file away about the suggestion.
 *
 * WHY IT IS DECLARED NOW, BY THE ORCHESTRATOR, AND NOT LEFT TO WHICHEVER LANE ARRIVES.
 * P3-T13 is dispatched in sub-wave B and P3-T11 in sub-wave C, so the offline path is
 * written FIRST. `operations/rostering`'s `suggestedSeconds` is the precedent: phase 2 owed
 * phase 3 a day-grain read rather than letting phase 3 write «the fourth implementation of
 * the override-first precedence» (P3-T00b, PD-118). This is the same move one module over.
 *
 * WHAT P3-T13 MAY AND MAY NOT CHANGE. It MAY widen `OfflineCaptureContext` and refine the
 * return shapes — it is writing the only caller and the orchestrator is not — and it must
 * REPORT the final signature. It may NOT move the write into `surfaces/sync`, and it may
 * not duplicate the composition anywhere else. P3-T11's brief will say: build
 * `GridService.manualEntry` and `.adjust` ON these, not beside them.
 *
 * WHAT IS DELIBERATELY NOT HERE. No `AttendanceWriteResult`, because that type carries a
 * `PayableTrace` and `createPayableService()` still throws `owedBy(…, 'P3-T08')`. The three
 * P3-T13 specs read the row itself — `device_seconds` exact, `version = 1`, a non-null
 * `punch_pair_id` (PD-108) — and never a trace, so returning ids is the whole of what this
 * wave can honestly produce. P3-T08 and P3-T11 widen it when they land.
 */
export type OfflineCaptureContext = {
  /** `sync_device_client.id` — the tablet. It is also where `legal_entity_id` comes from
   *  (`0305:108`), which is the one NOT NULL a hand-rolled offline INSERT has no other
   *  source for. */
  deviceClientId: string
  /** The slice the device captured against. Names the instant its knowledge stopped, and is
   *  the only input staleness re-validation and conflict detection have. */
  referenceSliceId: string
  /** The command's own `captured_at` — when the supervisor typed it, not when the tablet
   *  found a network. Both instants land on the record (§1.2) and the audit event records
   *  both; `synced_at` is the server's own now and is NOT this value. */
  capturedAt: string
  /** `attendance_record.stale_reference`. Computed by the caller from
   *  `capturedAt - slice.generated_at` against `legal_entity.sync_staleness_window_days`,
   *  never from `now()` — a `now()` reading makes every offline record stale merely by
   *  sitting in a batch waiting for a connection, which is the condition the whole design
   *  exists to tolerate. */
  staleReference: boolean
}

/**
 * Applies a replayed `manual_entry`: composes the two Asia/Amman instants from the payload's
 * `entry_date` + times (an 18:00→06:00 entry rolls the out-instant to the next day),
 * synthesises the PD-108 `punch_pair` that a from-to entry owes, and writes the
 * `attendance_record` with `device_seconds` EXACT — never rounded, `Hours`/`Money` only
 * (CONVENTIONS §2), no JavaScript arithmetic on the duration.
 *
 * `source_flag` IS NOT A CONSTANT ON THIS PATH. It is `'مقترح'` when the payload accepted
 * the suggestion against a FRESH slice and `'يدوي'` otherwise — including EVERY stale
 * capture, whatever the payload says (`record.ts` holds the mapping). The only assertion of
 * the `'مقترح'` half in the whole tree is in `offline-week.spec.ts`, which is P3-T19's file,
 * so a hardcoded `'يدوي'` is green across all three of P3-T13's own specs and red only at
 * the phase gate.
 */
export async function applyOfflineManualEntry(
  input: ManualEntryInput,
  offline: OfflineCaptureContext,
  ctx: WriteContext,
): Promise<{ recordId: string; punchPairId: string | null }> {
  return owedBy('applyOfflineManualEntry', 'P3-T13', { input, offline, ctx })
}

/**
 * Applies a replayed `adjustment` to an existing record.
 *
 * THE VERSION CHECK IS NOT HERE. `payload.expected_version` versus the row's `version` is
 * the conflict rule, and a conflict means the command is NOT APPLIED at all — receipt
 * `conflict_queued`, `applied_at` and `attendance_record_id` null, and a `sync_conflict`
 * review-queue item holding both versions. That decision belongs to the replay, before this
 * is called; by the time it is called the command has already won.
 */
export async function applyOfflineAdjustment(
  recordId: string,
  input: AdjustRecordInput,
  offline: OfflineCaptureContext,
  ctx: WriteContext,
): Promise<{ recordId: string }> {
  return owedBy('applyOfflineAdjustment', 'P3-T13', { recordId, input, offline, ctx })
}
