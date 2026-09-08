/**
 * Service-worker registration (spec §5: «service worker caches the app shell and the touch
 * screens only»; §7: `navigator.storage.persist()` requested).
 *
 * OWED BY P3-T19 (lane A): the registration, the persistence request, and the worker itself
 * (or the Vite PWA plugin that generates it). Called once from `main.tsx`. Must be a no-op —
 * never a throw — where `serviceWorker` is absent (jsdom, an unsupported browser): the app
 * still runs, it just does not survive a cold start offline.
 */
export async function registerPwa(): Promise<void> {
  // owed by P3-T19 (lane A)
}
