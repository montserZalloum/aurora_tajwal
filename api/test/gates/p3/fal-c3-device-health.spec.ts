import type { DeviceAlertDetail, DeviceHealthResponse, DevicePullRow } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLE_ID, seedRoles } from '../../../db/seed/access-control.js'
import {
  ensureCorpusDevicesFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  type CorpusDevicesFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P3-FAL-C3, F5–F7 — the three device-health assertions the C3a review proved nothing in
 * the tree makes (`tasks.md` row P3-FAL-C3; PD-191's rule that the red spec is the
 * orchestrator's own step). Written AFTER P3-T12b landed (`106b044`), so every `it()` below
 * is expected green on today's tree; each one is owed a mutation kill before it counts
 * (ORCHESTRATION §2.5 B).
 *
 *   · **F5 — INV-9 totals span the scope regardless of filter** (T12b brief item 5; PD-253's
 *     `breaching_only` coercion; PD-259's ruling that `breaches_silent_hours` stays TRUE for
 *     an `awaiting_credentials` device with a resolved rule — «F5 must exist before the
 *     number is allowed to move»). `health.ts`'s own header: *"both filters narrow `rows`
 *     only"*. Both halves assert `totals` off the UNFILTERED registry while `rows` and
 *     `total_row_count` shrink. The `?breaching_only=true` half is also the falsifier for
 *     PD-253: it is a 200, never a 422, because Express hands the flag over as a string.
 *   · **F6 — the `device_alert` write** (PD-220's explicitly unasserted obligation; PD-256's
 *     D11 for a resolved `notified_role_id`). The first `POST /api/devices/{id}/pull` on an
 *     uncredentialed device with no open alert INSERTs exactly one `no_credentials` alert;
 *     its `detail` is `DeviceAlertDetail`'s `no_credentials` variant (`device.ts:490`) WITH
 *     the `kind` discriminant, its `notified_role_id` is the resolved rule's
 *     `escalates_to_role_id`, and a second pull leaves the count at one (the partial-unique
 *     `ON CONFLICT` path, `pull.ts`'s `raiseNoCredentialsAlert`). The alert row is this
 *     test's OUTCOME and is never seeded — only the rule that resolves the role is.
 *   · **F7 — `punches_last_24h` and `consecutive_failures`** (`device.ts:344-349`, :357-364;
 *     both untested). Punches are counted by `punched_at`, never by ingestion time; the
 *     failure streak skips `skipped_no_credentials` rows and ends at a `succeeded` row. The
 *     `device_pull` rows are hand-written because they are the SUBJECT: nothing in `api/src`
 *     can produce a `succeeded` pull this phase (`punch-source.ts` always throws;
 *     `has_credentials = false` everywhere — PD-154), which is why the streak-terminating
 *     half as a PRODUCTION path is an `it.todo` deferred to P3-T31 with `gate.md:67`'s
 *     clearing clause (PD-221, confirmed by the owner as deferred-not-failed in PD-277).
 *
 * Goldens: the 24 h window and the streak semantics are `device.ts:344-364`'s own words; the
 * `6` silent hours is the rule's DDL default (`0304:138`); the role is the seed's own
 * `OPERATIONS_ROLE` (`estate.ts:115`, `project_manager`). No tenancy probe here — both routes
 * already take theirs in `tenancy-probe.spec.ts` (P3-T29), and `health` is scope-filtered,
 * never by-id.
 *
 * `api/test/setup.ts` truncates every business table before EACH test (PD-147), so every
 * `it()` rebuilds its own small world; the shared fixture site and the three corpus devices
 * are re-created per test through `ensureCorpusDevicesFixture` (idempotent on serial).
 */

const SILENT_HOURS_DEFAULT = 6
const OPERATIONS_ROLE = 'project_manager' as const
const HOUR_MS = 3_600_000

type PullBody = DevicePullRow
type HealthBody = DeviceHealthResponse

type AlertDbRow = {
  id: string
  kind: string
  detail: Record<string, unknown>
  cleared_at: Date | null
  notified_role_id: string | null
}

/** A second site, in the default legal entity, so `?site=` has something to exclude. */
async function seedSecondSite(): Promise<string> {
  await ownerPool().query(
    `INSERT INTO client (id, code, name_ar, created_by)
     VALUES ('CLIF-FALC3', 'FALC3', 'عميل F5', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO site (id, client_id, code, name_ar, created_by)
     VALUES ('SITEF-FALC3', 'CLIF-FALC3', 'FALC3', 'موقع F5', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  return 'SITEF-FALC3'
}

/**
 * The entity-wide `device_alert_rule` (site NULL) with a real escalation role — the SUBJECT
 * of F6's `notified_role_id` assertion and of F5's `breaching_only` half. `seedRoles()` is the
 * seed's own role loader (`db/seed/access-control.ts`), never a hand-written `role` row
 * (PD-233 forbids production code minting catalogue rows; a fixture may load the catalogue).
 */
async function seedEntityAlertRule(silentHours = SILENT_HOURS_DEFAULT): Promise<{ id: string; roleId: string }> {
  await seedRoles()
  const roleId = ROLE_ID(OPERATIONS_ROLE)
  const id = 'DARF-FALC3-ENTITY'
  await ownerPool().query(
    `INSERT INTO device_alert_rule (id, site_id, silent_hours, escalates_to_role_id, enabled)
     VALUES ($1, NULL, $2, $3, true)
     ON CONFLICT (id) DO UPDATE SET silent_hours = EXCLUDED.silent_hours,
                                   escalates_to_role_id = EXCLUDED.escalates_to_role_id`,
    [id, silentHours, roleId],
  )
  return { id, roleId }
}

async function siteOf(deviceId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ site_id: string }>('SELECT site_id FROM device WHERE id = $1', [
    deviceId,
  ])
  const siteId = rows[0]?.site_id
  if (!siteId) throw new Error(`device ${deviceId} has no site — fixture precondition`)
  return siteId
}

async function openAlertsOf(deviceId: string): Promise<AlertDbRow[]> {
  const { rows } = await ownerPool().query<AlertDbRow>(
    `SELECT id, kind, detail, cleared_at, notified_role_id
       FROM device_alert WHERE device_id = $1 AND cleared_at IS NULL ORDER BY raised_at`,
    [deviceId],
  )
  return rows
}

function rowOf(body: HealthBody, serial: string) {
  return body.rows.find((row) => row.serial === serial)
}

describe('fal-c3-device-health — P3-FAL-C3 F5, F6, F7 (PD-253, PD-259, PD-220, PD-256 D11, PD-221/PD-277)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('F5 — INV-9: totals span every device in scope, whatever the filter (health.ts header; PD-259)', () => {
    it('?site=<one> narrows rows to that site while totals.not_polled + awaiting_credentials still count all three devices and totals.open_alerts counts an alert on an EXCLUDED device', async () => {
      const secondSite = await seedSecondSite()
      const devices: CorpusDevicesFixture = await ensureCorpusDevicesFixture({ attaratSiteId: secondSite })
      const phosphateSite = await siteOf(devices.karaj.id)
      expect(phosphateSite, 'the two Phosphate readers and Attarat must sit on DIFFERENT sites').not.toBe(secondSite)

      const { agent } = await app.asStaff()
      // One open alert, on karaj — the device the filter below EXCLUDES. Written by the
      // route under test, never seeded: F6 owns the write's shape; here only its existence
      // matters.
      const pulled = await agent.post(`/api/devices/${devices.karaj.id}/pull`).send({})
      expect(pulled.status, pulled.text).toBe(201)
      expect(await openAlertsOf(devices.karaj.id), 'precondition: karaj holds exactly one open alert').toHaveLength(1)

      const unfiltered = await agent.get('/api/devices/health')
      expect(unfiltered.status, unfiltered.text).toBe(200)
      const all = unfiltered.body as HealthBody
      expect(all.rows.map((r) => r.serial).toSorted()).toEqual(
        [devices.karaj.serial, devices.restaurant.serial, devices.attarat.serial].toSorted(),
      )
      expect(all.total_row_count).toBe(3)

      await expectPagedList(agent, '/api/devices/health', {
        limit: 2,
        orderKey: 'device_id',
        totalsKeys: [
          'breaching',
          'never_succeeded',
          'awaiting_credentials',
          'not_polled',
          'open_alerts',
          'punches_last_24h',
          'breaching_count',
          'by_site',
        ],
      })

      const filtered = await agent.get('/api/devices/health').query({ site: secondSite })
      expect(filtered.status, filtered.text).toBe(200)
      const body = filtered.body as HealthBody
      expect(
        body.rows.map((r) => r.serial),
        'rows narrow to the filtered site — Attarat alone',
      ).toEqual([devices.attarat.serial])
      expect(body.total_row_count, 'total_row_count is the FILTERED count (grid.ts precedent, PD-153)').toBe(1)

      // INV-9: totals are the unfiltered registry's.
      expect(body.totals.not_polled, 'Attarat (client_device) — inside the filter').toBe(1)
      expect(
        body.totals.awaiting_credentials,
        'the two polled, uncredentialed Phosphate readers — both OUTSIDE the filter, both counted',
      ).toBe(2)
      expect(
        body.totals.open_alerts,
        "karaj's no_credentials alert is on an excluded device and is still counted (INV-9)",
      ).toBe(1)
      expect(body.totals, 'the filtered call and the unfiltered call report the SAME totals').toEqual(all.totals)
    })

    it('?breaching_only=true is a 200 (PD-253), narrows rows to the breaching device, and totals still count every device', async () => {
      const devices = await ensureCorpusDevicesFixture()
      await seedEntityAlertRule(SILENT_HOURS_DEFAULT)
      // The SUBJECT: karaj enrolled two days ago with no success since, so its
      // `awaiting_credentials.silent_for` (measured from `enrolled_at`, health.ts
      // `silenceFor`) exceeds the rule's 6 h; restaurant keeps `enrolled_at = now()`.
      await ownerPool().query(`UPDATE device SET enrolled_at = now() - interval '2 days' WHERE id = $1`, [
        devices.karaj.id,
      ])

      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/health').query({ breaching_only: 'true' })
      expect(response.status, `PD-253: the string 'true' must coerce, never 422 — ${response.text}`).toBe(200)
      const body = response.body as HealthBody

      expect(body.rows.map((r) => r.serial), 'only the breaching device survives the filter').toEqual([
        devices.karaj.serial,
      ])
      expect(body.total_row_count).toBe(1)
      const karaj = rowOf(body, devices.karaj.serial)
      expect(karaj?.breaches_silent_hours).toBe(true)
      expect(karaj?.applied_rule?.silent_hours).toBe(SILENT_HOURS_DEFAULT)
      expect(karaj?.silence.state, 'PD-259: an awaiting_credentials device CAN breach').toBe('awaiting_credentials')

      // INV-9 over the whole registry, not the one row returned.
      expect(body.totals.breaching).toBe(1)
      expect(body.totals.awaiting_credentials, 'restaurant is awaiting too, just not breaching').toBe(2)
      expect(body.totals.not_polled, 'Attarat is outside the filter and still counted').toBe(1)

      // The negative control for the coercion: `false` keeps every row.
      const off = await agent.get('/api/devices/health').query({ breaching_only: 'false' })
      expect(off.status, off.text).toBe(200)
      expect((off.body as HealthBody).rows).toHaveLength(3)
    })
  })

  describe('F6 — the device_alert write (PD-220; PD-256 D11)', () => {
    it('the first pull on an uncredentialed device INSERTs one no_credentials alert with a kind-discriminated detail and the resolved role; a second pull leaves the count at one', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const rule = await seedEntityAlertRule()
      expect(await openAlertsOf(devices.karaj.id), 'precondition: no open alert before the pull').toHaveLength(0)
      const { rows: enrolled } = await ownerPool().query<{ enrolled_at: Date }>(
        'SELECT enrolled_at FROM device WHERE id = $1',
        [devices.karaj.id],
      )
      const enrolledAt = enrolled[0]?.enrolled_at
      if (!enrolledAt) throw new Error('fixture precondition: device has an enrolled_at')

      const { agent } = await app.asStaff()
      const first = await agent.post(`/api/devices/${devices.karaj.id}/pull`).send({})
      expect(first.status, first.text).toBe(201)
      const firstPull = first.body as PullBody
      expect(firstPull.status).toBe('skipped_no_credentials')

      const alerts = await openAlertsOf(devices.karaj.id)
      expect(alerts, 'exactly ONE open alert after the first pull').toHaveLength(1)
      const alert = alerts[0]
      expect(alert?.kind).toBe('no_credentials')
      expect(alert?.cleared_at).toBeNull()
      expect(
        alert?.notified_role_id,
        "PD-256 D11: the rule's escalates_to_role_id, resolved — never NULL beside a seeded one",
      ).toBe(rule.roleId)
      const detail = alert?.detail as DeviceAlertDetail
      expect(detail.kind, 'the discriminant T-12 renders the evidence by (device.ts:481-490)').toBe('no_credentials')
      if (detail.kind !== 'no_credentials') throw new Error('unreachable — asserted above')
      expect(detail.device_pull_id, 'the pull that raised it — the response row\'s own id (PD-219)').toBe(firstPull.id)
      expect(detail.since, 'since = the device\'s enrolment instant').toBe(enrolledAt.toISOString())

      // The read side carries the same row — the HTTP surface T-12 reads, not only the table.
      const health = await agent.get('/api/devices/health')
      expect(health.status, health.text).toBe(200)
      const karaj = rowOf(health.body as HealthBody, devices.karaj.serial)
      expect(karaj?.open_alerts.map((a) => a.kind)).toEqual(['no_credentials'])
      expect(karaj?.open_alerts[0]?.detail.kind).toBe('no_credentials')
      expect(karaj?.open_alerts[0]?.notified_role_id).toBe(rule.roleId)

      // A second pull is a second pull (PD-157) but NOT a second alert: the partial-unique
      // `device_alert_one_live_per_kind` (0304:173-174) and pull.ts's ON CONFLICT DO NOTHING.
      const second = await agent.post(`/api/devices/${devices.karaj.id}/pull`).send({})
      expect(second.status, second.text).toBe(201)
      expect((second.body as PullBody).id).not.toBe(firstPull.id)
      const after = await openAlertsOf(devices.karaj.id)
      expect(after, 'still exactly one open alert').toHaveLength(1)
      expect(after[0]?.id, 'the SAME alert row — the first one was kept, not replaced').toBe(alert?.id)
      expect(
        (after[0]?.detail as { device_pull_id?: string } | undefined)?.device_pull_id,
        'the detail still names the FIRST pull (DO NOTHING, not DO UPDATE)',
      ).toBe(firstPull.id)
    })
  })

  describe('F7 — punches_last_24h by punched_at; consecutive_failures skips skips and ends at a success (device.ts:344-364)', () => {
    it('a punch at now − 1 h counts 1, one at now − 30 h counts 0 — counted by punched_at, never by ingestion time', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const batch = await seedImportBatchFixture()
      const now = Date.now()
      await seedPunchEventsFixture(batch.id, [
        {
          deviceSerial: devices.karaj.serial,
          rawBadge: 'FALC3-BADGE-1',
          punchedAt: new Date(now - 1 * HOUR_MS).toISOString(),
          punchState: 'check_in',
        },
        {
          deviceSerial: devices.karaj.serial,
          rawBadge: 'FALC3-BADGE-1',
          punchedAt: new Date(now - 30 * HOUR_MS).toISOString(),
          punchState: 'check_out',
        },
        {
          // A punch on ANOTHER serial inside the window — proves the count is per device.
          deviceSerial: devices.restaurant.serial,
          rawBadge: 'FALC3-BADGE-2',
          punchedAt: new Date(now - 2 * HOUR_MS).toISOString(),
          punchState: 'check_in',
        },
      ])
      // Both karaj rows were ingested just now: an implementation counting by ingestion
      // time (`created_at`/batch) would report 2 here.
      const { rows: counted } = await ownerPool().query<{ n: number }>(
        'SELECT COUNT(*)::int AS n FROM punch_event WHERE device_serial = $1',
        [devices.karaj.serial],
      )
      expect(counted[0]?.n, 'precondition: both karaj punches exist').toBe(2)

      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/health')
      expect(response.status, response.text).toBe(200)
      const body = response.body as HealthBody
      expect(rowOf(body, devices.karaj.serial)?.punches_last_24h, 'now − 1 h counts, now − 30 h does not').toBe(1)
      expect(rowOf(body, devices.restaurant.serial)?.punches_last_24h).toBe(1)
      expect(rowOf(body, devices.attarat.serial)?.punches_last_24h).toBe(0)
      expect(body.totals.punches_last_24h, 'INV-9: the sum over every device in scope').toBe(2)
    })

    it('device_pull rows [failed, failed, skipped_no_credentials, failed, succeeded, failed] newest-first → consecutive_failures 3 (a skip is transparent, PD-280), skipped_pulls_since_success 1, last_success = the succeeded row', async () => {
      const devices = await ensureCorpusDevicesFixture()
      const now = Date.now()
      // Newest first, one hour apart. The `succeeded` row is hand-written on purpose: it is
      // the SUBJECT of the streak-terminating assertion, and no production path can write
      // one this phase (PD-154, PD-221 — see the it.todo below).
      const rows: readonly [string, 'failed' | 'skipped_no_credentials' | 'succeeded'][] = [
        ['FALC3-PULL-1', 'failed'],
        ['FALC3-PULL-2', 'failed'],
        ['FALC3-PULL-3', 'skipped_no_credentials'],
        ['FALC3-PULL-4', 'failed'],
        ['FALC3-PULL-5', 'succeeded'],
        // An OLDER failed row past the success: the one row that makes the streak's
        // terminating `break` falsifiable — a `continue` there would count it and answer 4
        // (the kill pass found the five-row fixture could not observe that line).
        ['FALC3-PULL-6', 'failed'],
      ]
      for (const [index, [id, status]] of rows.entries()) {
        const at = new Date(now - (index + 1) * HOUR_MS).toISOString()
        await ownerPool().query(
          `INSERT INTO device_pull (id, device_id, started_at, finished_at, status, punch_count, error)
           VALUES ($1, $2, $3::timestamptz, $3::timestamptz, $4, 0, $5)`,
          [id, devices.karaj.id, at, status, status === 'succeeded' ? null : `fixture ${status}`],
        )
      }

      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/health')
      expect(response.status, response.text).toBe(200)
      const karaj = rowOf(response.body as HealthBody, devices.karaj.serial)
      // PD-280 (7 Sep 2026): the C3a paragraph said 2, reading the skip as a streak BREAKER; the
      // landed contract says the opposite — `device.ts:357-361`: "Consecutive `failed` pulls since
      // the last success. `skipped_no_credentials` is NOT counted" — i.e. the skip is TRANSPARENT,
      // neither counted nor breaking, and the three failed rows since the success are 3. The
      // contract is the pin; the paragraph's arithmetic was the defect (the orchestrator's own).
      expect(karaj?.consecutive_failures, 'three failed rows since the success; the skip between them is neither counted nor a break (PD-280)').toBe(3)
      expect(karaj?.skipped_pulls_since_success, 'the one skip between the newest pull and the success').toBe(1)
      expect(karaj?.last_pull?.id, 'last_pull is the newest row').toBe('FALC3-PULL-1')
      expect(karaj?.last_success?.id, 'last_success is the succeeded row, not the newest').toBe('FALC3-PULL-5')
      expect(karaj?.last_success?.finished_at).toBe(new Date(now - 5 * HOUR_MS).toISOString())
      expect(
        karaj?.silence.state,
        'has_credentials is still false, so the silence variant stays awaiting_credentials (PD-154) even with a success on record',
      ).toBe('awaiting_credentials')
      if (karaj?.silence.state !== 'awaiting_credentials') throw new Error('unreachable — asserted above')
      expect(karaj.silence.last_success_at, 'and it names the success it measures from').toBe(
        new Date(now - 5 * HOUR_MS).toISOString(),
      )
      expect(rowOf(response.body as HealthBody, devices.restaurant.serial)?.consecutive_failures).toBe(0)
    })

    it.todo(
      'DEFERRED to P3-T31 (PD-221, PD-277): a succeeded pull PRODUCED BY POST /devices/{id}/pull ends the streak and clears the silent alert (gate.md:67) — no fixture can create a credentialed device this phase (PD-154), so health.ts\'s succeeded branch is reachable only through hand-written rows, as above',
    )
  })
})
