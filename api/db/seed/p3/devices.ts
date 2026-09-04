import { DEVICES, SITES, UNRESOLVED_BADGES } from '@tajwal/seed-data'
import { seedId } from '../ids.js'
import { siteId } from '../p1/keys.js'
import { ownerPool } from '../owner-pool.js'

/**
 * `device` — the registry that gives a punch its site (A-15, migration 0304).
 *
 * IT RUNS INSIDE PHASE 1'S ORDER, between `seedOrg()` and `seedPersons()`, and that is
 * not a filing mistake. `person_identifier.scope_device_serial` has carried a device
 * serial since phase 1 and gained its FOREIGN KEY in 0304 (PD-115) — phase 1 wrote the
 * intent into the column's own comment and left the key out because `device` did not
 * exist. It exists now, so the ten devices have to be on the table before the identifier
 * rows that point at them, and after the sites they point at.
 *
 * A device that is only reachable through phase 3's own loader would make `pnpm db:seed`
 * fail on a fresh database — which is exactly what it did, once, and is why this file is
 * here rather than in `p3/index.ts` with the pulls and the alert rules.
 *
 * `has_credentials` is FALSE for every one of them, deliberately. BioTime credentials are
 * pending (PRD §11.3), and the demo database must not show ten devices the scheduler
 * appears able to poll: a pull with no credentials records `skipped_no_credentials` and
 * raises an alert, and that is the honest state of this estate today. The Attarat device
 * is `client_device` besides — it is the client's hardware and its export arrives as a
 * file (FR-ATT-2), which is a different thing from a device we cannot reach.
 */

export const deviceId = (serial: string): string => seedId('device', serial)

/**
 * THE REGISTRY IS WIDER THAN `DEVICES`, and the difference is a real finding rather than a
 * seeding convenience.
 *
 * `DEVICES` (ten rows) is T-12's HEALTH list — the estate somebody watches. The employee
 * generator scopes every badge to `<SITE>-DEV-01`, and roughly one in six to
 * `<SITE>-DEV-02` (`packages/seed-data/src/employees.ts`), across all eight sites. Those
 * serials are not all in `DEVICES`: `GAS-DEV-02` is the first one the foreign key catches.
 *
 * A badge scoped to a device that does not exist is a badge §2.4 cannot resolve — the
 * lookup is `person_identifier WHERE value = raw_badge AND scope matches (device or site)`,
 * and a scope naming nothing matches nothing. So the registry must hold every serial a
 * badge names, and it does: the two-per-site pair below is derived from the same rule the
 * generator uses, so the registry and the badges cannot drift apart the next time either
 * side gains a site.
 */
function everySerial(): Array<{ serial: string; siteCode: string; model: string; location: string; firmware: string }> {
  const known = new Map(DEVICES.map((device) => [device.serial, device]))
  const out = DEVICES.map((device) => ({
    serial: device.serial,
    siteCode: device.siteId,
    model: device.model,
    location: device.location,
    firmware: device.firmware,
  }))
  for (const site of SITES) {
    for (const suffix of ['DEV-01', 'DEV-02']) {
      const serial = `${site.id}-${suffix}`
      if (known.has(serial)) continue
      out.push({
        serial,
        siteCode: site.id,
        model: 'ZKTeco iClock-680',
        location: 'غير مسجَّل',
        firmware: 'unknown',
      })
    }
  }
  for (const sighting of UNRESOLVED_BADGES) {
    if (known.has(sighting.device) || out.some((device) => device.serial === sighting.device)) continue
    out.push({
      serial: sighting.device,
      siteCode: sighting.site,
      model: 'ZKTeco iClock-680',
      location: 'غير مسجَّل',
      firmware: 'unknown',
    })
  }
  return out
}

/**
 * When the estate was enrolled — the start of the seeded year, in Asia/Amman, one instant for
 * all of them. The corpus does not say when each terminal was installed and inventing a
 * different date per device would be inventing evidence; what matters is that it is DERIVED and
 * not read from the clock (see the INSERT below).
 */
const DEVICE_ENROLLED_AT = '2026-01-01T00:00:00+03:00'

/** The one device in the estate that is not ours to poll: Attarat's, whose export is FILO. */
const CLIENT_DEVICE_SERIALS = new Set(['ATR-DEV-01'])

export async function loadDevices(): Promise<void> {
  for (const device of everySerial()) {
    await ownerPool().query(
      `INSERT INTO device
         (id, serial, name, model, site_id, location, badge_source, connection,
          poll_minutes, has_credentials, enrolled_at, notes, created_by)
       -- enrolled_at is WRITTEN, not left to its DEFAULT now(). It was the one clock read
       -- that survived this file, and it is a column a person reads: T-12 shows «مسجَّل منذ»,
       -- and silent_since on a device that has never succeeded is measured from it. A DEFAULT
       -- would make db:reset + db:seed in March and in September produce two different
       -- estates — which the from-scratch case of gates/p3/seed-idempotent.spec.ts compares
       -- instants precisely to catch. Found by P3-T04's adversarial pass over the sibling
       -- loader that had been told to avoid exactly this.
       VALUES ($1, $2, $3, $4, $5, $6, 'device', $7, $8, false, $10::timestamptz, $9, 'seed')
       ON CONFLICT (serial) DO UPDATE SET
         name         = EXCLUDED.name,
         model        = EXCLUDED.model,
         site_id      = EXCLUDED.site_id,
         location     = EXCLUDED.location,
         connection   = EXCLUDED.connection,
         poll_minutes = EXCLUDED.poll_minutes,
         enrolled_at  = EXCLUDED.enrolled_at,
         notes        = EXCLUDED.notes`,
      [
        deviceId(device.serial),
        device.serial,
        `${device.model} — ${device.location}`,
        device.model,
        siteId(device.siteCode),
        device.location,
        CLIENT_DEVICE_SERIALS.has(device.serial) ? 'client_device' : 'pull',
        60,
        `firmware ${device.firmware}`,
        DEVICE_ENROLLED_AT,
      ],
    )
  }
}
