/**
 * Tajwal PWA service worker (spec §5 T-10/T-11, §7: «service worker caches the app shell and
 * the touch screens only»; `navigator.storage.persist()` is requested in `src/pwa/register.ts`).
 *
 * Hand-written on purpose (P3-T19, lane A): the whole policy fits on one screen and the ONE
 * rule that must never be mis-configured is visible at a glance —
 *
 *   `/api/` IS NEVER CACHED. API responses pass straight through to the network. The offline
 *   store is Dexie's (`tajwal-outbox` / `tajwal-cache` in IndexedDB), and a cached API
 *   response would be a second, unaccountable copy of money-bearing data.
 *
 * What IS cached: the app shell (`/`, which is every screen in the SPA) on install and after
 * each successful navigation, and same-origin static assets (the hashed JS/CSS Vite emits)
 * cache-first as they are fetched — so a tablet at a site with «ما فيها بث» cold-starts.
 */
// Bump the suffix to invalidate everything this worker cached. DEBT (review, P3-T19): unhashed
// public assets under this cache are cache-first until the suffix changes; Vite's hashed
// bundles are safe because a deploy changes their names.
const SHELL_CACHE = 'tajwal-shell-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(['/'])))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key)))),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // The rule above everything: API traffic is network-only, never stored.
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // The SPA shell: network first (so a connected tablet picks up deploys), the cached
    // shell when the network is gone — that fallback is the entire offline cold start.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            // waitUntil: the browser may stop the worker once respondWith settles, and a
            // QuotaExceededError under storage pressure must not be an unhandled rejection.
            event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)).catch(() => {}))
          }
          return response
        })
        .catch(async () => (await caches.match('/')) ?? Response.error()),
    )
    return
  }

  // Static assets: cache-first, then fetched and stored for the next cold start.
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone()
            event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {}))
          }
          return response
        }),
    ),
  )
})
