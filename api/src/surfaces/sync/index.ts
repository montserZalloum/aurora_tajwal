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
// all three to `SyncModule`. They LANDED under P3-T27 (9 Sep 2026, PD-322…PD-326) on their own
// `DailySheetsController`, alongside `GET /sync/status` (PD-327) on `SyncController`.

import type {
  DailySheetPrintView,
  DailySheetRow,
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
 * `status` is implemented (P3-T27, PD-327, behind `sync-status.spec.ts`'s falsifier) —
 * `GET /sync/status` is registered on `SyncController` behind `attendance.sync_status.read`
 * alone.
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

/**
 * T-2 and T-9 — the sheet a supervisor signs, and the view it prints from (0305, PD-145).
 * LANDED under P3-T27 (9 Sep 2026, PD-322…PD-326), behind the orchestrator's three
 * falsifiers (`test/gates/p3/daily-sheet-list`, `daily-sheet-print`, `daily-sheet-sign`) —
 * `createDailySheetService()` returns `PgDailySheetService` (`daily-sheet.service.ts`).
 *
 * `list` MATERIALISES the (department, date) row when both address fields are present,
 * including T-2's additional site/page/limit list filters, and is a pure read when either
 * address field is absent (PD-323); it therefore
 * takes the caller's `AuthService`-answerable scope and nothing else, and the writer is the
 * service, never the controller. `sign` answers the UPDATED `DailySheetRow` — the shape
 * `app/src/api/sheets.ts`'s `useSignSheet` has typed since P3-T15 (PD-326); it was declared
 * here as the print view before any spec existed, and the spec, not the interface, decides
 * (PD-159's rule applied to the tree's own draft). `sign` takes the `ScopeContext` too: the
 * sheet is read by id under the caller's scope BEFORE anything is written, and
 * `WriteContext` alone cannot scope a read (`replayOutbox`'s own widening, above).
 */
export interface DailySheetService {
  list(ctx: ScopeContext, query: ListDailySheetsQuery): Promise<ListDailySheetsResponse>
  print(id: string, ctx: ScopeContext): Promise<DailySheetPrintView>
  sign(id: string, input: SignSheetInput, ctx: WriteContext, scope: ScopeContext): Promise<DailySheetRow>
}

export { createSyncService, createDailySheetService } from './sync.factories.js'

/**
 * P6-FIX-03 — re-exported here (rather than left as a sibling-file import) the same
 * way `operations/attendance`'s barrel carries `attendanceRecordWriteHooks`: the
 * OTHER module's subscriber (`surfaces/workflow/subscriptions/sign.ts`) reaches this
 * registry through the module's public API, never a deep import of `sign-hooks.ts`
 * itself (CONVENTIONS §1).
 */
export { dailySheetSignedHooks, type DailySheetSignedEvent } from './sign-hooks.js'
