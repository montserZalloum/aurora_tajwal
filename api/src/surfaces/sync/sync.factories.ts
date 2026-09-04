import type {
  DailySheetPrintView,
  ListDailySheetsQuery,
  ListDailySheetsResponse,
  SignSheetInput,
  SyncOutboxInput,
  SyncOutboxReplayResponse,
  SyncReferenceDataQuery,
  SyncReferenceSliceResponse,
  SyncStatusQuery,
  SyncStatusResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * P3-T13 owns this file: the reference slice, outbox replay and its receipts, the conflict
 * that becomes a queue item, stale re-validation, and the signed daily sheet (PD-145).
 *
 * WHY THE INTERFACES ARE IN THE FACTORIES FILE. `surfaces/sync/index.ts` is the module's
 * public API (CONVENTIONS §1) and it is still the one comment line phase 0 left there. T03a
 * registers this lane's module and its factory seam and nothing else, so the two interfaces
 * live beside the factories that return them; P3-T13 moves them up into `index.ts` when it
 * writes that module's real surface, and until then nothing outside this directory imports
 * them — because nothing outside it can: every route above answers 404.
 *
 * WHY `owedBy` IS DUPLICATED RATHER THAN IMPORTED. The identical helper exists at
 * `operations/attendance/not-implemented.ts`, which is another module's INTERNAL file:
 * cross-module imports go through `index.ts` (CONVENTIONS §1), and making `surfaces/sync`
 * depend on `operations/attendance` for a piece of scaffolding would draw a dependency arrow
 * that the phase's real code does not need and that nobody would think to remove later.
 */

/** §2.15 — the slice a tablet caches, the outbox it replays, and what it may ask about both. */
export interface SyncService {
  referenceSlice(
    ctx: ScopeContext,
    query: SyncReferenceDataQuery,
  ): Promise<SyncReferenceSliceResponse>
  /** Idempotent per command key; a conflict is QUEUED and never last-writer-wins. */
  replayOutbox(input: SyncOutboxInput, ctx: WriteContext): Promise<SyncOutboxReplayResponse>
  status(ctx: ScopeContext, query: SyncStatusQuery): Promise<SyncStatusResponse>
}

/** T-2 and T-9 — the sheet a supervisor signs, and the view it prints from (0305, PD-145). */
export interface DailySheetService {
  list(ctx: ScopeContext, query: ListDailySheetsQuery): Promise<ListDailySheetsResponse>
  print(id: string, ctx: ScopeContext): Promise<DailySheetPrintView>
  sign(id: string, input: SignSheetInput, ctx: WriteContext): Promise<DailySheetPrintView>
}

export function createSyncService(): SyncService {
  return owedBy('SyncService', 'P3-T13')
}

export function createDailySheetService(): DailySheetService {
  return owedBy('DailySheetService', 'P3-T13')
}

/**
 * The one place a phase-3 factory in this module with no implementation yet says so. It
 * THROWS and names the task that owes it rather than returning a plausible empty object,
 * which is how a control comes to be present, green and dead.
 */
function owedBy(service: string, task: string): never {
  throw new Error(`${service} is not implemented yet — ${task} owes it`)
}
