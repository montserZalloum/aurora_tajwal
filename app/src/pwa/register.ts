/**
 * Service-worker registration (spec §5: «service worker caches the app shell and the touch
 * screens only»; §7: `navigator.storage.persist()` requested).
 *
 * IMPLEMENTED in P3-T19 (lane A): registers the hand-written `public/sw.js` (chosen over
 * `vite-plugin-pwa` — no dependency, no build-config churn; the worker is twelve lines of
 * platform API and the only rule that matters, «`/api/` is NEVER cached», reads better
 * written out than configured), then requests durable storage so iPadOS is less likely to
 * evict the outbox under pressure (sync.ts:33-36). Called once from `main.tsx`.
 *
 * A silent no-op — never a throw — where `serviceWorker` is absent (jsdom, an unsupported
 * browser): the app still runs, it just does not survive a cold start offline.
 */
export async function registerPwa(): Promise<void> {
  // Never under the dev server: Vite serves `public/sw.js` at `/sw.js` in dev too, and a
  // cache-first worker over unhashed `/src/*.tsx` modules breaks HMR and serves stale code
  // until the user clears site data (found in review).
  if (!import.meta.env.PROD) return
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register('/sw.js')
  } catch {
    // A refused registration (insecure context, a proxy that swallowed the worker) must
    // never take the app down — offline capture degrades to «works until the tab closes».
  }
  try {
    // Best-effort and the result deliberately ignored: a refused persist() changes nothing
    // this app does; it only raises the odds the outbox survives an eviction.
    await navigator.storage?.persist?.()
  } catch {
    // same — a persistence refusal is not an error this screen can act on
  }
}
