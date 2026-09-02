/**
 * `platform/object-store` — the local-volume adapter behind the `ObjectStore` port
 * (PD-2). The PORT itself is declared in `kernel/identity/onboarding/index.ts`, whose
 * own note says this interface should move here once an adapter exists; moving it is a
 * change to that file's public API and belongs to whoever next edits it, not to the
 * adapter.
 */
export { createLocalVolumeObjectStore, objectStoreRoot } from './local-volume.store.js'
