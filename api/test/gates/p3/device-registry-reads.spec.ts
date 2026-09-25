import {
  DEVICE_CONNECTIONS,
  type DeviceConnection,
  type DeviceListResponse,
  type DeviceRow,
  type ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture, seedSiteGeoFixture } from '../../fixtures/p1/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P3-T32 — `GET /api/devices?site=&connection=&include_retired=` (A-15's registry list and
 * T-5's device picker; spec §4:466; `device.ts:172-225` — `listDevicesQuerySchema`,
 * `DeviceRow`, `DeviceListResponse` — are the contract, «take the shape from the Zod schema,
 * never from §4's prose», PD-159). The orchestrator's falsifier, written FIRST (PD-179; the
 * P3-T32 row in `tasks.md`: «the orchestrator writes the falsifiers FIRST»).
 *
 * ## Where the red comes from
 *
 * `attendance-device.module.ts`'s header: «The other seven `/devices*` routes … are
 * P3-T31's and stay unregistered», and `devices.controller.ts` registers `POST :id/pull` and
 * `GET health` ONLY (PD-216). `PgDeviceService.list()` throws `owedBy('DeviceService.list',
 * 'P3-T31')` (`device.service.ts`) — the list moved to P3-T32 when T16 found T-5's picker
 * wired to it (tasks.md P3-T32; PD-316). Every request below answers Nest's router-miss 404
 * in the real envelope today (`Cannot GET /api/devices`); every assertion states the FUTURE
 * 200/403/422.
 *
 * **THE SHADOWING HAZARD, repeated from both headers:** this task registers `GET /devices`
 * ONLY — never `GET /devices/:id`, which would SHADOW `GET /devices/health` (P3-T31 owns the
 * by-id read and the ordering problem that comes with it).
 *
 * ## What this file is really guarding
 *
 *   1. **Order** (PD-320): `site_name_ar, site_id, name, id`. The fixture builds two sites
 *      whose `name_ar` order is the REVERSE of their `id` order (`بوابة الجنوب` sorts before
 *      `موقع 0001` under `en_US.utf8`, checked against the lane database; the geo site's id
 *      `STEG…` sorts after the org site's `STE0…`), and device names within a site whose
 *      order differs from their serial/id order — so an implementation ordering by id,
 *      serial or site_id fails by name.
 *   2. **INV-9, and the one filter that never narrows the totals** (PD-320; `DeviceListResponse`'s
 *      own doc: «computed over the whole registry the caller's data scope admits, not over the
 *      page — `without_credentials` in particular is the number A-15 exists to drive down»):
 *      `include_retired` narrows `rows` and `total_row_count` and NOTHING else — `totals.retired`
 *      is 2 on the default request that lists no retired row. `site` and `connection` DO narrow
 *      the totals. `by_connection` counts ACTIVE devices and carries all four keys
 *      (`DEVICE_CONNECTIONS`, `enums.ts:368`) with zeros, so Σ `by_connection` = `active`.
 *   3. **`without_credentials`** = active AND `connection = 'pull'` AND NOT `has_credentials`
 *      (PD-320): the retired pull device without credentials is NOT counted, and neither is the
 *      `export_file` device (a file drop has no password to be missing).
 *   4. **Query-string coercion is the route owner's precondition** (PD-294, PD-316):
 *      `listDevicesQuerySchema.include_retired` is a bare `z.boolean()` at
 *      `device.ts:172-181` today and a URL carries only `'true'` — `app/src/api/devices.ts`
 *      sends exactly that string. `deviceHealthQuerySchema.breaching_only`'s `z.preprocess`
 *      (`device.ts:321-326`) is the precedent to copy. Garbage (`maybe`) must 422, so a
 *      coercion that swallows it cannot pass either.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A; PD-223's rule for a LIST): `device.legal_entity_id`
 *      is `NOT NULL DEFAULT default_legal_entity_id()` (`0304:33`), every filter is a
 *      predicate, so a session in a SECOND legal entity gets an EMPTY 200 with zero totals —
 *      never 403, never 404, never a foreign row — and so does `?site=<entity 1's site>`.
 *   6. **The guard is the two-code form** (PD-316; `permission.guard.ts:49-56`):
 *      `attendance.device.manage` (A-15, `matrix.ts:1297`) OR `attendance.import.run` (T-5's
 *      picker, `matrix.ts:1273`). Proved by a refusal from `attendance.device_health.read`
 *      alone (T-12's read code, which must NOT open the registry) and a success from EACH of
 *      the two codes alone.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     the strict list schema validates the canonical `page`/`limit` pair,
 *     `connection` is `deviceConnection` (the CHECK's own four values, `0304:43-44`).
 *   · `site_name_ar` = `site.name_ar` (`0101_org.sql:110`); `DeviceRow`'s own doc:
 *     «Denormalised for A-15's list: the site is the point of the row, not a second fetch».
 *   · `retired_at: null` ⇔ active — `0304:63`'s partial index `WHERE retired_at IS NULL` is the
 *     registry's own reading of «active»; INV-10: retired, never deleted.
 *   · Instants are ISO-8601 with an offset (`DeviceRow.enrolled_at`'s doc) — compared by
 *     instant, never by string, so the server's offset rendering is not pinned here.
 *   · `id` is `z.string().min(1).max(64)` (`common.ts:85`), so `?site=` (empty) is a 422.
 *
 * ## Boundary (PD-152)
 *
 * `device-pull-and-silence.spec.ts` owns `pull` and `health`; P3-T31's falsifiers will own
 * `POST /devices`, `PUT /devices/{id}`, `retire`, the alert rules and the metrics. This file
 * owns the LIST and nothing else.
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so `seedRegistry()` runs inside every test that reads rows, and no
 * session is minted in `beforeAll`.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

/** `0304:59-60` — `retired_at >= enrolled_at`; both instants are the fixture's own. */
const ENROLLED_AT = '2026-08-01T07:00:00+03:00'
const RETIRED_AT = '2026-09-01T10:00:00+03:00'

/** Site B's name sorts BEFORE site A's (`موقع 0001`) — ب before م — while its id sorts after. */
const SITE_B_CODE = 'T32DB'
const SITE_B_NAME_AR = 'بوابة الجنوب'

type Seeded = {
  serial: string
  name: string
  connection: DeviceConnection
  site: 'A' | 'B'
  retired?: true
  credentials?: true
}

/**
 * Site A (the org fixture's `موقع 0001`): serial order A-01 < A-02 < A-03 < A-04; NAME order
 * `المخزن` (retired) < `بوابة الإدارة` (A-02) < `كرفان الحراسة` (A-03) < `مدخل المصنع` (A-01).
 * Site B: NAME order `المستودع` (retired) < `بوابة الحفر` (B-02) < `مكتب الموقع` (B-01).
 */
const REGISTRY: readonly Seeded[] = [
  { serial: 'T32D-A-01', name: 'مدخل المصنع', connection: 'pull', site: 'A', credentials: true },
  { serial: 'T32D-A-02', name: 'بوابة الإدارة', connection: 'pull', site: 'A' },
  { serial: 'T32D-A-03', name: 'كرفان الحراسة', connection: 'export_file', site: 'A' },
  { serial: 'T32D-A-04', name: 'المخزن', connection: 'pull', site: 'A', retired: true },
  { serial: 'T32D-B-01', name: 'مكتب الموقع', connection: 'client_device', site: 'B' },
  { serial: 'T32D-B-02', name: 'بوابة الحفر', connection: 'none', site: 'B' },
  { serial: 'T32D-B-03', name: 'المستودع', connection: 'client_device', site: 'B', retired: true },
]

/** The PD-320 order, by serial, as the fixture above makes it — derived by hand, never sorted here. */
const ACTIVE_ORDER = ['T32D-B-02', 'T32D-B-01', 'T32D-A-02', 'T32D-A-03', 'T32D-A-01'] as const
const ALL_ORDER = ['T32D-B-03', 'T32D-B-02', 'T32D-B-01', 'T32D-A-04', 'T32D-A-02', 'T32D-A-03', 'T32D-A-01'] as const

const ZERO_BY_CONNECTION: Record<DeviceConnection, number> = { pull: 0, export_file: 0, client_device: 0, none: 0 }

type Registry = { siteA: string; siteB: string; siteANameAr: string; ids: Map<string, string> }

async function seedRegistry(): Promise<Registry> {
  const org = await seedOrgFixture()
  const siteB = await seedSiteGeoFixture({ code: SITE_B_CODE, clientId: org.clientId, nameAr: SITE_B_NAME_AR })
  const { rows: siteRows } = await ownerPool().query<{ name_ar: string }>('SELECT name_ar FROM site WHERE id = $1', [
    org.siteId,
  ])
  const siteANameAr = siteRows[0]?.name_ar
  if (!siteANameAr) throw new Error('seedRegistry: the org fixture site has no name_ar')

  const ids = new Map<string, string>()
  for (const device of REGISTRY) {
    const { id } = await ensureDeviceFixture(device.serial, {
      siteId: device.site === 'A' ? org.siteId : siteB.id,
      name: device.name,
      connection: device.connection,
    })
    ids.set(device.serial, id)
    // SUBJECT columns the fixture does not take: the row is still the fixture's, the totals
    // and the denormalised name are the route's.
    await ownerPool().query(
      `UPDATE device
          SET enrolled_at = $2::timestamptz,
              retired_at = $3::timestamptz,
              has_credentials = $4,
              model = $5, location = $6, ip = $7, poll_minutes = $8, notes = $9
        WHERE id = $1`,
      [
        id,
        ENROLLED_AT,
        device.retired ? RETIRED_AT : null,
        device.credentials ?? false,
        `model-${device.serial}`,
        `location-${device.serial}`,
        device.connection === 'pull' ? '10.0.0.1' : null,
        device.connection === 'pull' ? 30 : 60,
        `notes-${device.serial}`,
      ],
    )
  }
  return { siteA: org.siteId, siteB: siteB.id, siteANameAr, ids }
}

function serialsOf(body: DeviceListResponse): string[] {
  return body.rows.map((row) => row.serial)
}

describe('GET /api/devices — P3-T32 (PD-179; device.ts:172-225; PD-316, PD-320)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the list (order, INV-9, the one filter that never narrows the totals)', () => {
    it('answers 200 with the five ACTIVE devices ordered site_name_ar, site_id, name, id — and totals over the whole registry, retired rows included though none is listed', async () => {
      const registry = await seedRegistry()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices')
      assertSanity(response, [200])
      const body = response.body as DeviceListResponse

      expect(serialsOf(body), 'the PD-320 order: site B (بوابة الجنوب) before site A (موقع …), names within a site').toEqual([
        ...ACTIVE_ORDER,
      ])
      expect(body.total_row_count).toBe(5)
      expect(body.totals).toEqual({
        active: 5,
        retired: 2,
        without_credentials: 1,
        by_connection: { pull: 2, export_file: 1, client_device: 1, none: 1 },
      })

      for (const row of body.rows) {
        const seeded = REGISTRY.find((device) => device.serial === row.serial)
        if (!seeded) throw new Error(`unexpected serial ${row.serial}`)
        const full: DeviceRow = {
          id: registry.ids.get(row.serial) ?? '',
          legal_entity_id: expect.any(String) as unknown as string,
          serial: seeded.serial,
          name: seeded.name,
          model: `model-${seeded.serial}`,
          site_id: seeded.site === 'A' ? registry.siteA : registry.siteB,
          site_name_ar: seeded.site === 'A' ? registry.siteANameAr : SITE_B_NAME_AR,
          location: `location-${seeded.serial}`,
          badge_source: 'device',
          connection: seeded.connection,
          ip: seeded.connection === 'pull' ? '10.0.0.1' : null,
          poll_minutes: seeded.connection === 'pull' ? 30 : 60,
          has_credentials: seeded.credentials ?? false,
          enrolled_at: expect.any(String) as unknown as string,
          retired_at: null,
          notes: `notes-${seeded.serial}`,
          created_by: 'fixture',
          created_at: expect.any(String) as unknown as string,
        }
        expect(row).toEqual(full)
        expect(new Date(row.enrolled_at).toISOString()).toBe(new Date(ENROLLED_AT).toISOString())
        expect(row.enrolled_at, 'an instant on the wire carries an offset (DeviceRow.enrolled_at)').toMatch(
          /(Z|[+-]\d{2}:?\d{2})$/,
        )
      }
    })

    it('`?include_retired=true` — the STRING (PD-294, PD-316) — lists all seven with non-null retired_at on two, and leaves the totals IDENTICAL', async () => {
      await seedRegistry()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices?include_retired=true')
      assertSanity(response, [200])
      const body = response.body as DeviceListResponse

      expect(serialsOf(body)).toEqual([...ALL_ORDER])
      expect(body.total_row_count).toBe(7)
      expect(body.totals).toEqual({
        active: 5,
        retired: 2,
        without_credentials: 1,
        by_connection: { pull: 2, export_file: 1, client_device: 1, none: 1 },
      })
      const retired = body.rows.filter((row) => row.retired_at !== null)
      expect(retired.map((row) => row.serial).toSorted()).toEqual(['T32D-A-04', 'T32D-B-03'])
      for (const row of retired) {
        expect(new Date(row.retired_at ?? '').toISOString()).toBe(new Date(RETIRED_AT).toISOString())
        // Review B (M10): `enrolled_at` alone carried the offset pin; the other two instants
        // are the same contract sentence («as every instant in this package»).
        expect(row.retired_at).toMatch(/(Z|[+-]\d{2}:?\d{2})$/)
        expect(row.created_at).toMatch(/(Z|[+-]\d{2}:?\d{2})$/)
      }
    })

    it('`?site=` narrows rows AND totals to that site — all four by_connection keys still present', async () => {
      const registry = await seedRegistry()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/devices?site=${registry.siteB}`)
      assertSanity(response, [200])
      const body = response.body as DeviceListResponse

      expect(serialsOf(body)).toEqual(['T32D-B-02', 'T32D-B-01'])
      expect(body.total_row_count).toBe(2)
      expect(body.totals).toEqual({
        active: 2,
        retired: 1,
        without_credentials: 0,
        by_connection: { pull: 0, export_file: 0, client_device: 1, none: 1 },
      })
    })

    it('`?connection=pull` narrows rows AND totals — the retired pull device counts in `retired`, never in `without_credentials`', async () => {
      await seedRegistry()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices?connection=pull')
      assertSanity(response, [200])
      const body = response.body as DeviceListResponse

      expect(serialsOf(body)).toEqual(['T32D-A-02', 'T32D-A-01'])
      expect(body.total_row_count).toBe(2)
      expect(body.totals).toEqual({
        active: 2,
        retired: 1,
        without_credentials: 1,
        by_connection: { pull: 2, export_file: 0, client_device: 0, none: 0 },
      })
    })

    it('valid paging is accepted; invalid filters remain 422 ValidationFailed (strictObject; the CHECK\'s four values; id min(1))', async () => {
      await seedRegistry()
      const { agent } = await app.asStaff()
      const paged = await agent.get('/api/devices?page=1&limit=2')
      assertSanity(paged, [200])
      expect((paged.body as DeviceListResponse).rows).toHaveLength(2)
      expect((paged.body as DeviceListResponse).total_row_count).toBe(5)
      await expectPagedList(agent, '/api/devices', {
        limit: 2,
        orderKey: 'id',
        totalsKeys: ['active', 'retired', 'without_credentials', 'by_connection'],
      })

      for (const query of ['connection=polled', 'include_retired=maybe', 'page=abc', 'site=']) {
        const response = await agent.get(`/api/devices?${query}`)
        assertSanity(response, [422])
        expect((response.body as ErrorEnvelope).code, query).toBe('ValidationFailed')
      }
    })
  })

  describe('tenancy (ORCHESTRATION §2.5 A — a LIST answers a foreign caller with nothing, never 403/404)', () => {
    it('a caller in a SECOND legal entity sees an empty registry with zero totals — with and without `?site=<entity 1\'s site>` — after the owning entity\'s positive control', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const registry = await seedRegistry()

        // POSITIVE CONTROL FIRST: the owning entity sees the five.
        const own = await app.asStaff()
        const control = await own.agent.get('/api/devices')
        assertSanity(control, [200])
        expect((control.body as DeviceListResponse).total_row_count).toBe(5)

        const foreign = await app.asStaffOf(second.id)
        for (const path of ['/api/devices', `/api/devices?site=${registry.siteA}`, '/api/devices?include_retired=true']) {
          const probe = await foreign.agent.get(path)
          assertSanity(probe, [200])
          const body = probe.body as DeviceListResponse
          expect(body.rows, path).toEqual([])
          expect(body.total_row_count, path).toBe(0)
          expect(body.totals, path).toEqual({
            active: 0,
            retired: 0,
            without_credentials: 0,
            by_connection: ZERO_BY_CONNECTION,
          })
          expect(Object.keys(body.totals.by_connection).toSorted()).toEqual([...DEVICE_CONNECTIONS].toSorted())
        }

        // Review B (M8): the scope predicate must bind `device.legal_entity_id`, not the
        // joined `site.legal_entity_id` — both columns exist and, with every fixture row in
        // entity 1, either one answered the probes above. A device moved to entity 2 while
        // its SITE stays in entity 1 tells them apart: entity 2 sees exactly it, entity 1
        // no longer does. The move is reverted in `finally` so `second.cleanup()` can drop
        // the entity (device.legal_entity_id REFERENCES legal_entity, 0304:33).
        await ownerPool().query('UPDATE device SET legal_entity_id = $2 WHERE serial = $1', ['T32D-A-01', second.id])
        const moved = await foreign.agent.get('/api/devices')
        assertSanity(moved, [200])
        expect(serialsOf(moved.body as DeviceListResponse), 'scoped on device.legal_entity_id, not site.legal_entity_id').toEqual(['T32D-A-01'])
        const remaining = await own.agent.get('/api/devices')
        expect((remaining.body as DeviceListResponse).total_row_count).toBe(4)
      } finally {
        await ownerPool().query("UPDATE device SET legal_entity_id = default_legal_entity_id() WHERE serial = 'T32D-A-01'")
        await second?.cleanup()
      }
    })
  })

  describe('the guard (PD-316: attendance.device.manage OR attendance.import.run; PD-527: OR identity.identifier.create)', () => {
    it('device_health.read alone is 403; device.manage, import.run and identifier.create alone are each 200', async () => {
      await seedRegistry()
      const denied = await app.asStaffWith(['attendance.device_health.read'])
      const refused = await denied.agent.get('/api/devices')
      expect(refused.status, refused.text).toBe(403)

      const registry = await app.asStaffWith(['attendance.device.manage'])
      const okRegistry = await registry.agent.get('/api/devices')
      expect(okRegistry.status, okRegistry.text).toBe(200)
      expect((okRegistry.body as DeviceListResponse).total_row_count).toBe(5)

      const importer = await app.asStaffWith(['attendance.import.run'])
      const okImporter = await importer.agent.get('/api/devices')
      expect(okImporter.status, okImporter.text).toBe(200)
      expect((okImporter.body as DeviceListResponse).total_row_count).toBe(5)

      // PD-527: E-4's «ربط بطاقة بموظف قبل الاستيراد» picks the serial from this list, and
      // the people who may write that mapping (`hr`, `data_entry`) hold neither code above.
      const mapper = await app.asStaffWith(['identity.identifier.create'])
      const okMapper = await mapper.agent.get('/api/devices')
      expect(okMapper.status, okMapper.text).toBe(200)
      expect((okMapper.body as DeviceListResponse).total_row_count).toBe(5)

      // A read-only identifier holder is still refused: the widening is the WRITER's.
      const reader = await app.asStaffWith(['identity.identifier.read'])
      const refusedReader = await reader.agent.get('/api/devices')
      expect(refusedReader.status, refusedReader.text).toBe(403)
    })
  })

  it('sanity: the fixture writes the SUBJECT of these tests and none of their OUTCOMES (ORCHESTRATION §2.5 A, «reaches the writer»)', async () => {
    // `site_name_ar`, `total_row_count` and every total are computed by the route at read
    // time; the fixture writes the device rows. This guards the file against a future
    // fixture that starts writing a derived column.
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'device'`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of ['site_name_ar', 'active', 'without_credentials', 'by_connection', 'total_row_count']) {
      expect(columns.has(derived), `${derived} must be computed, never stored`).toBe(false)
    }
    expect(columns.has('retired_at'), 'retired_at is the fixture\'s SUBJECT column (0304:52)').toBe(true)
  })
})
