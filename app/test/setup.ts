// jsdom ships no IndexedDB. `fake-indexeddb/auto` installs an in-memory one on the global
// BEFORE any module opens a Dexie database (`app/src/pwa/db.ts` opens lazily, on first use),
// so the PWA specs and any screen that reads the outbox or the cache run against a real
// IndexedDB implementation rather than a mock of one. State persists for the life of the
// worker: a spec that needs a clean outbox clears it in `beforeEach`.
import 'fake-indexeddb/auto'

// Each test starts with an empty outbox and cache. The databases are module singletons
// (`db.ts`) and fake-indexeddb keeps their contents for the life of the worker, so without
// this a slice one test stored would be the slice the next test's screen renders first —
// and a screen that renders from the cache before its fetch answers (which is the point of
// T-10) would then be asserted against the previous test's data. The device row is kept:
// an id that changes between tests is not what a tablet does.
import { beforeEach } from 'vitest'
import { cacheDb, outboxDb } from '../src/pwa/db'

beforeEach(async () => {
  await Promise.all([
    outboxDb.commands.clear(),
    outboxDb.receipts.clear(),
    outboxDb.attempts.clear(),
    cacheDb.slices.clear(),
  ])
})
