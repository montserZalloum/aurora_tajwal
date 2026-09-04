// surfaces/sync — offline outbox replay, reference slices, daily sheets. Phase 3.
//
// The other four `surfaces/*` barrels are still one comment line because nothing in them is
// built. This one is not: `0305_daily_sheet_sync.sql` has landed and P3-T13 owns the module,
// so the barrel exists now, in T03a's commit, for the reason ORCHESTRATION §2.3 gives — it is
// the one file every later lane would otherwise edit.
//
// The daily-sheet routes (`GET /api/daily-sheets`, `/{id}/print`, `POST /{id}/sign`) live here
// rather than under `operations/attendance` because `0305` is one migration and PD-145 assigns
// all three to P3-T13 with `SyncModule`; they were in no task's file list until then.
export * from './sync.factories.js'
