// surfaces/sync — offline outbox replay, reference slices, daily sheets. Phase 3.
//
// The other four `surfaces/*` barrels are still one comment line because nothing in them is
// built. This one is not: `0305_daily_sheet_sync.sql` has landed, `POST /api/sync/outbox`
// now has a real controller and service (P3-T13), and this file is the module's public API
// (CONVENTIONS §1) — the two interfaces below moved up from `sync.factories.ts` the day the
// real surface landed, exactly as that file's own doc comment said they would.
//
// The daily-sheet routes (`GET /api/daily-sheets`, `/{id}/print`, `POST /{id}/sign`) live here
// rather than under `operations/attendance` because `0305` is one migration and PD-145 assigns
// all three to P3-T13 with `SyncModule`. They are NOT registered yet (PD-179): no spec in the
// repository asserts any of the three, and `createDailySheetService()` still throws, owed by
// P3-T26/T27, which owe their own falsifying specs first.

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
 * §2.15 — the slice a tablet caches, the outbox it replays, and what it may ask about both.
 *
 * `replayOutbox` takes a `ScopeContext` AS WELL AS a `WriteContext` (widened from the
 * signature the orchestrator first declared): `sync_outbox_receipt` carries no
 * `legal_entity_id` of its own, so every scoped read this service makes joins
 * `sync_device_client` and needs the caller's scope to do it — a repository query with no
 * `ScopeContext` throws `MissingScopeContext` at 500 (`kernel/iam/index.ts`), which is not a
 * risk this route may run.
 *
 * `referenceSlice` is implemented (P3-T26, behind `reference-slice.spec.ts`'s falsifier);
 * `status` is declared and NOT implemented (PD-179): `GET /sync/status` is P3-T27's route
 * and is not registered on `SyncModule` today. It stays on this interface, throwing, for
 * the same reason `createDailySheetService()` throws whole — a control with no spec
 * behind it is how a route ends up present, green and dead, and the alternative
 * (removing the method) would make the next lane redesign the interface instead of
 * filling it in.
 */
export interface SyncService {
  referenceSlice(
    ctx: ScopeContext,
    query: SyncReferenceDataQuery,
  ): Promise<SyncReferenceSliceResponse>
  /** Idempotent per command key; a conflict is QUEUED and never last-writer-wins. */
  replayOutbox(
    input: SyncOutboxInput,
    ctx: WriteContext,
    scope: ScopeContext,
  ): Promise<SyncOutboxReplayResponse>
  status(ctx: ScopeContext, query: SyncStatusQuery): Promise<SyncStatusResponse>
}

/** T-2 and T-9 — the sheet a supervisor signs, and the view it prints from (0305, PD-145).
 *  NOT IMPLEMENTED (PD-179): `createDailySheetService()` throws whole, owed by P3-T26/T27,
 *  whose own falsifying specs land first. */
export interface DailySheetService {
  list(ctx: ScopeContext, query: ListDailySheetsQuery): Promise<ListDailySheetsResponse>
  print(id: string, ctx: ScopeContext): Promise<DailySheetPrintView>
  sign(id: string, input: SignSheetInput, ctx: WriteContext): Promise<DailySheetPrintView>
}

export { createSyncService, createDailySheetService } from './sync.factories.js'
