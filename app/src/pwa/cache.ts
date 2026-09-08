import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import type { SyncReferenceSliceResponse } from '@tajwal/contracts'
import { CACHE_DB_NAME, cacheDb, type CachedSliceRow } from './db'

/**
 * The reference-data cache (spec §2.15: «the tablet stores it in an IndexedDB cache store
 * (disposable)»). A `GET /sync/reference-data` response is stored whole, keyed by its own
 * `reference_slice_id`, with the (site, department) it was cut for.
 *
 * DISPOSABLE MEANS: `readSlice()` answering `null` is «fetch again», never «refuse». And a
 * STALE slice is still served — staleness is a verdict (`staleness.ts`) T-10 renders as a
 * greyed suggestion with its age, not a reason to withhold the cohort (PRD §7.2, `sync.ts:307-333`).
 */

export async function storeSlice(slice: SyncReferenceSliceResponse): Promise<void> {
  await cacheDb.slices.put({
    reference_slice_id: slice.reference_slice_id,
    site_id: slice.site_id,
    department_id: slice.department_id,
    stored_at: new Date().toISOString(),
    slice,
  })
}

/**
 * The freshest slice cached for this (site, department) — by the server's `generated_at`,
 * never by the device's `stored_at` (the tablet's clock is not evidence, `sync.ts:300-306`).
 * `department: null` asks for the whole-site slice; a department-specific request falls back
 * to the whole-site slice, which covers it (`sync.ts:108`).
 */
export async function readSlice(
  siteId: string,
  departmentId: string | null = null,
): Promise<CachedSliceRow | null> {
  const rows = await cacheDb.slices.where('site_id').equals(siteId).toArray()
  const candidates = rows.filter(
    (row) => row.department_id === null || row.department_id === departmentId,
  )
  if (candidates.length === 0) return null
  // Compared as instants: `instantString` admits `Z` or `±HH:MM`, so a string compare
  // sorts two offsets wrongly (found in review).
  candidates.sort((a, b) => Date.parse(b.slice.generated_at) - Date.parse(a.slice.generated_at))
  return candidates[0] ?? null
}

/** The whole cache, gone — what iPadOS does under pressure, and what a refresh may do first. */
export async function evictCache(): Promise<void> {
  cacheDb.close()
  await Dexie.delete(CACHE_DB_NAME)
  await cacheDb.open()
}

/** `undefined` until the first read settles; `null` when nothing is cached for the site. */
export function useCachedSlice(
  siteId: string | undefined,
  departmentId: string | null = null,
): CachedSliceRow | null | undefined {
  return useLiveQuery(
    () => (siteId ? readSlice(siteId, departmentId) : Promise.resolve(null)),
    [siteId, departmentId],
  )
}
