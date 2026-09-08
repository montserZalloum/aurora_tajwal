// The PWA surface (spec §2.15, §5 T-10/T-11) — P3-T19. One import for the two screens.
export {
  OUTBOX_DB_NAME,
  CACHE_DB_NAME,
  outboxDb,
  cacheDb,
  type OutboxCommandRow,
  type OutboxReceiptRow,
  type SyncAttemptRow,
  type DeviceRow,
  type CachedSliceRow,
} from './db'
export { DEFAULT_SITE_ID, getDevice, setDeviceSite, useDevice, effectiveSiteId } from './device'
export { isOnline, useOnline } from './online'
export {
  enqueueCommands,
  listOutbox,
  outboxDepth,
  pendingSheetCount,
  applyReceipts,
  markAttemptFailed,
  recordAttempt,
  listAttempts,
  listReceipts,
  emptyTotals,
  useOutbox,
  useOutboxDepth,
  usePendingSheetCount,
  useSyncAttempts,
  useReceipts,
} from './outbox'
export { storeSlice, readSlice, evictCache, useCachedSlice } from './cache'
export { sliceVerdict, statusVerdict, effectiveNow, ammanDate, useNow, type ReceivedAt, type StalenessVerdict } from './staleness'
export { buildCaptureCommands, type BuildCaptureInput, type CaptureRowInput } from './capture'
export { replayOutbox, REPLAY_BATCH_MAX, type ReplayOutcome } from './replay'
export { registerPwa } from './register'
