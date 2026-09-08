import { useEffect } from 'react'
import { ulid } from 'ulid'
import { useLiveQuery } from 'dexie-react-hooks'
import { outboxDb, type DeviceRow } from './db'

/**
 * The tablet's own identity (`sync.ts:60-66`): a PWA install id, NOT a biometric `device.id`.
 * Generated on first run, persisted in the OUTBOX database beside the commands it will sign
 * (`db.ts`), never regenerated — a fresh id would orphan every receipt the server holds for
 * this tablet, and `GET /sync/status?device_client_id=` would answer «never synced».
 *
 * `site_id` is the site the tablet is provisioned for. It is set on T-11 while a connection
 * exists (`useSites()` → «موقع هذا الجهاز»), and until it is set T-10 falls back to
 * `DEFAULT_SITE_ID` so a tablet that was never provisioned still captures rather than refuses.
 */

/**
 * The phase-3 pilot site — Shidiya, the case §2.15 was written for — and the site
 * `t10.spec.tsx` pins in its request (`site=JPMC`, with no `GET /api/sites` served). A
 * provisioned tablet never reaches this: `device.site_id` wins whenever it is set.
 */
export const DEFAULT_SITE_ID = 'JPMC'

/** `deviceClientId` is `min(8)` (`sync.ts:66`); a ULID is 26 characters. */
function newDeviceClientId(): string {
  return `pwa-${ulid()}`
}

/** Reads the device row, creating it on first run. Idempotent under concurrency: the
 *  transaction re-reads before it writes, so two mounts racing on a fresh tablet get one id. */
export async function getDevice(): Promise<DeviceRow> {
  return outboxDb.transaction('rw', outboxDb.device, async () => {
    const existing = await outboxDb.device.get('device')
    if (existing) return existing
    const created: DeviceRow = {
      key: 'device',
      device_client_id: newDeviceClientId(),
      site_id: null,
      created_at: new Date().toISOString(),
    }
    await outboxDb.device.put(created)
    return created
  })
}

export async function setDeviceSite(siteId: string | null): Promise<DeviceRow> {
  const device = await getDevice()
  const next: DeviceRow = { ...device, site_id: siteId }
  await outboxDb.device.put(next)
  return next
}

/**
 * Live view of the device row; `undefined` until the first read settles.
 *
 * The CREATE runs outside the live query and the live query only READS: Dexie refuses a
 * read-write transaction inside a `liveQuery` context (`ReadOnlyError`), which is what the
 * first version of this hook did — found by both P3-T19 lanes on the first mount, worked
 * around by each, fixed here. `setDeviceSite()`'s `put` re-emits through the same read.
 */
export function useDevice(): DeviceRow | undefined {
  useEffect(() => {
    void getDevice()
  }, [])
  return useLiveQuery(() => outboxDb.device.get('device'), [])
}

/** The site T-10 captures for: the provisioned one, else the pilot default. */
export function effectiveSiteId(device: DeviceRow | undefined): string {
  return device?.site_id ?? DEFAULT_SITE_ID
}
