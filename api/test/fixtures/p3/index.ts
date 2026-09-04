import { createHash } from 'node:crypto'
import { ownerPool } from '../../setup.js'

/**
 * Phase-3 fixtures — the device registry, and the one helper phase 1's own fixtures now
 * need from it.
 *
 * WHY PHASE 1'S FIXTURES REACH IN HERE. `person_identifier.scope_device_serial` has carried
 * a device serial since phase 1 and gained its FOREIGN KEY in migration 0304 (PD-115) —
 * phase 1 wrote the intent into that column's own comment and left the key out because
 * `device` did not exist. It exists now, and `test/setup.ts` truncates every business table
 * before each file, so a fixture scoping a badge to `ATR-DEV-01` inserts into an empty
 * `device` table and raises a foreign-key error two layers from the case it was writing.
 *
 * `ensureDeviceFixture` is therefore called by `seedIdentifierFixture` itself rather than by
 * its twenty callers. A helper every caller must remember is a helper somebody forgets, and
 * the forgetting shows up as a phase-1 case failing for a phase-3 reason.
 */

/** Deterministic, and derived from the serial: the same serial is the same device row. */
export function deviceFixtureId(serial: string): string {
  return `DEVF${createHash('sha256').update(`fixture-device:${serial}`).digest('hex').slice(0, 22)}`
}

/**
 * The site every fixture device hangs off, created if it is not already there.
 *
 * `device.site_id` is NOT NULL — the registry is what gives a punch its site, and a device
 * belonging to no site is the exact hole FR-ATT-1 closes — so a fixture device needs one.
 * It reuses the caller's site when given one, and otherwise makes a single shared fixture
 * site rather than one per device, because nothing in phase 1's cases turns on which site a
 * badge's device sits at.
 */
const FIXTURE_SITE_ID = 'SITEF-DEVICES'
const FIXTURE_CLIENT_ID = 'CLIF-DEVICES'

async function ensureFixtureSite(): Promise<string> {
  await ownerPool().query(
    `INSERT INTO client (id, code, name_ar, created_by)
     VALUES ($1, 'FIXDEV', 'عميل تجهيزات الاختبار', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [FIXTURE_CLIENT_ID],
  )
  await ownerPool().query(
    `INSERT INTO site (id, client_id, code, name_ar, created_by)
     VALUES ($1, $2, 'FIXDEV', 'موقع تجهيزات الاختبار', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [FIXTURE_SITE_ID, FIXTURE_CLIENT_ID],
  )
  return FIXTURE_SITE_ID
}

/**
 * A `device` row for one serial, idempotent on the serial.
 *
 * `ON CONFLICT (serial) DO NOTHING` rather than an upsert: a test that has already created
 * the device with the properties it cares about must not have them overwritten by an
 * incidental call from an identifier fixture.
 */
export async function ensureDeviceFixture(
  serial: string,
  options: { siteId?: string; name?: string; connection?: string } = {},
): Promise<{ id: string; serial: string }> {
  const siteId = options.siteId ?? (await ensureFixtureSite())
  const id = deviceFixtureId(serial)
  await ownerPool().query(
    `INSERT INTO device (id, serial, name, site_id, badge_source, connection, has_credentials,
                         created_by)
     VALUES ($1, $2, $3, $4, 'device', $5, false, 'fixture')
     ON CONFLICT (serial) DO NOTHING`,
    [id, serial, options.name ?? serial, siteId, options.connection ?? 'pull'],
  )
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM device WHERE serial = $1',
    [serial],
  )
  return { id: rows[0]?.id ?? id, serial }
}
