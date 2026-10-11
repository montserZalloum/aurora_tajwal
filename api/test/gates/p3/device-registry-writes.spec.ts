import {
  DOMAIN_ERROR_CODES,
  type CreateDeviceInput,
  type DeviceListResponse,
  type DeviceRow,
  type ErrorEnvelope,
  type UpdateDeviceInput,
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

/**
 * P3-T31 — the registry WRITES A-15 is wired to and nothing serves: `POST /api/devices`,
 * `PUT /api/devices/{id}`, `POST /api/devices/{id}/retire` (spec §4:466; `device.ts:76-170` —
 * `deviceFields`, `createDeviceSchema`, `updateDeviceSchema`, `retireDeviceSchema` — and
 * `DeviceRow` (`:189-217`) are the contract; «take the shape from the Zod schema, never from
 * §4's prose», PD-159). The orchestrator's falsifier, written FIRST (PD-179; tasks.md P3-T31:
 * «the orchestrator writes each falsifier FIRST»). Rulings: PD-328 (guards, statuses,
 * declaration order), PD-329 (the writes).
 *
 * ## Where the red comes from
 *
 * `devices.controller.ts` registers `POST :id/pull`, `GET health` and `GET /` ONLY (PD-216,
 * PD-320); `PgDeviceService.create/update/retire` throw `owedBy(…, 'P3-T31')`
 * (`device.service.ts`). So today every request below answers Nest's router-miss 404 in the
 * real envelope — `Cannot POST /api/devices`, `Cannot PUT /api/devices/<id>`, `Cannot POST
 * /api/devices/<id>/retire` — before any guard or service runs. Every assertion states the
 * FUTURE 201/200/404/409/422/403. **THE SHADOWING HAZARD stands** (PD-216/PD-328): this task
 * registers `PUT /devices/:id` — and `PUT`/`GET /devices/alert-rules` (fork B's file) must be
 * DECLARED BEFORE it — but never `GET /devices/:id`, which would shadow `health`.
 *
 * ## What this file is really guarding
 *
 *   1. **Create is the server's row, not the body echoed** (PD-329): `legal_entity_id` is the
 *      caller's entity, `created_by` the actor, `enrolled_at`/`created_at` the server's clock
 *      (pinned INSIDE the call's own window and to `instantString`'s wire form — PD-321 §2),
 *      `site_name_ar` the joined site's; the answer is `list.ts`'s `mapDeviceRow` shape — all
 *      EIGHTEEN `DeviceRow` keys, no more, no fewer. ONE `audit_event {device, create}`.
 *   2. **A taken serial is a named 409** (PD-329): `device.serial` is UNIQUE across legal
 *      entities (`0304:33`), so `DeviceSerialExists` names the existing device, keeps
 *      `details {serial}` actionable, and never identifies the other registry. The schema
 *      cannot see the other rows (`device.ts:80-85`), which is why it is a domain refusal
 *      and never a 422.
 *   3. **A site is a by-id SUBJECT** (PD-223's shape, PD-329): a site in another entity and a
 *      site that does not exist answer the SAME 404 text, and nothing is written.
 *   4. **Update replaces the body minus the serial** (`device.ts:136-149`): a body carrying
 *      `serial` is a 422 (`updateDeviceSchema = deviceFields.omit({ serial })` + strictObject);
 *      the serial on the row does not move. A RETIRED device is read-only: 409
 *      `DeviceRetired` (PD-329 — the contract's own remedy is «retired and re-enrolled»).
 *   5. **Retire writes `retired_at` and nothing else**, the serial still resolves (a retired
 *      device's punches stay attributable — INV-10, `0304:66-69`), the reason lands on the
 *      `audit_event` (`action 'archive'`, the tree's archive idiom: `lookups/repository.ts:84`,
 *      `person.service.ts:272`); a back-dated `retired_at` before `enrolled_at` is a 422 on
 *      that field (the contract: «the service checks it and returns 422», `device.ts:165-168`;
 *      the DDL's own CHECK at `0304:66-69` would otherwise 23514 → 500); a second retire is
 *      409 `DeviceRetired`.
 *   6. **Tenancy** (ORCHESTRATION §2.5 A): `device.legal_entity_id` is `NOT NULL DEFAULT
 *      default_legal_entity_id()` (`0304:33`), so `PUT /devices/{id}` and `POST
 *      /devices/{id}/retire` are BY-ID writes — a session in a SECOND legal entity naming an
 *      entity-1 device gets 404 in the envelope (never 403 — PD-164) and the row does not move.
 *      Every probe is preceded by the owning entity's positive control.
 *   7. **The guard** (PD-328; `matrix.ts:1297`): the three writes take
 *      `attendance.device.manage` ALONE — `attendance.device_health.read` (T-12) and
 *      `attendance.import.run` (which OPENS the list, PD-316) are refused with 403.
 *
 * ## Pins, sourced
 *
 *   · `201` on `POST /devices` — a POST that creates the row it answers with (`pull`'s own
 *     reasoning, PD-219; Nest's default; PD-328). `200` on `PUT /devices/{id}` and
 *     `POST /devices/{id}/retire` — mutations of an existing row (`pair`/`rerun`/`sign`'s
 *     precedent; `@HttpCode(200)` on the retire POST; PD-328).
 *   · `422 ValidationFailed` — `validation.pipe.ts:25-41`'s `details.fields[]` shape, on:
 *     `has_credentials true` with `connection 'export_file'` (`credentialsMismatch`,
 *     `device.ts:71-77`, path `has_credentials`); an extra field (`strictObject`); `serial` on
 *     an update (`device.ts:145`); a missing `reason` (`reasonText`, `common.ts:109`);
 *     `retired_at < enrolled_at` (the SERVICE's check, path `retired_at`).
 *   · `409 DeviceSerialExists` / `409 DeviceRetired` — `errors.ts` (added in T31's red commit);
 *     `details {serial}` / `details {device_id, retired_at}` (PD-329).
 *   · `404` — `NotFoundException` in the envelope with «does not exist» (`tenancy-probe.spec.ts:
 *     112-130`'s shape, distinguishing a scoped miss from a router miss).
 *   · `DeviceRow`'s 18 keys — `device.ts:189-217`; `site_name_ar` = `site.name_ar`
 *     (`0101_org.sql:110`).
 *   · Instants match `instantString` (`enums.ts:485-489`) and are compared by `Date.parse`.
 *   · `enrolled_at DEFAULT now()`, `created_at DEFAULT now()` (`0304:53,58`) — the create's
 *     instants fall inside `[before, after]` read around the call.
 *
 * ## Boundary (PD-152)
 *
 * `device-registry-reads.spec.ts` owns the LIST; `device-pull-and-silence.spec.ts` owns `pull`
 * and `health`; fork B's `device-alert-rules.spec.ts` owns the rules. This file owns the three
 * WRITES and nothing else — it calls `GET /api/devices` only as the landed positive control
 * that a write became visible.
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so every test seeds its own org and devices; no session is minted
 * in `beforeAll`. `ensureDeviceFixture` hardcodes `has_credentials false` — the SUBJECT rows
 * here need nothing else.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet — or the DDL CHECK the service was meant to pre-empt',
  ).not.toBe(500)
}

/** `instantString`'s own regex (`enums.ts:485-489`) — PD-321 §2's wire-form pin. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/

const DEVICE_ROW_KEYS = [
  'badge_source',
  'connection',
  'created_at',
  'created_by',
  'enrolled_at',
  'has_credentials',
  'id',
  'ip',
  'legal_entity_id',
  'location',
  'model',
  'name',
  'notes',
  'poll_minutes',
  'retired_at',
  'serial',
  'site_id',
  'site_name_ar',
] as const

type DeviceDbImage = {
  id: string
  legal_entity_id: string
  serial: string
  name: string
  model: string | null
  site_id: string
  location: string | null
  badge_source: string
  connection: string
  ip: string | null
  poll_minutes: number
  has_credentials: boolean
  enrolled_at: Date
  retired_at: Date | null
  notes: string | null
  created_by: string | null
  created_at: Date
}

async function readDevice(id: string): Promise<DeviceDbImage | undefined> {
  const { rows } = await ownerPool().query<DeviceDbImage>(
    `SELECT id, legal_entity_id, serial, name, model, site_id, location, badge_source, connection, ip,
            poll_minutes, has_credentials, enrolled_at, retired_at, notes, created_by, created_at
       FROM device WHERE id = $1`,
    [id],
  )
  return rows[0]
}

async function readDeviceBySerial(serial: string): Promise<DeviceDbImage | undefined> {
  const { rows } = await ownerPool().query<DeviceDbImage>(
    `SELECT id, legal_entity_id, serial, name, model, site_id, location, badge_source, connection, ip,
            poll_minutes, has_credentials, enrolled_at, retired_at, notes, created_by, created_at
       FROM device WHERE serial = $1`,
    [serial],
  )
  return rows[0]
}

async function countDevices(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM device')
  return Number(rows[0]?.n ?? '0')
}

type AuditImage = { id: string; actor_id: string | null; action: string; reason: string | null; before: unknown; after: unknown }

async function auditEventsFor(deviceId: string): Promise<AuditImage[]> {
  const { rows } = await ownerPool().query<AuditImage>(
    `SELECT id, actor_id, action, reason, before, after FROM audit_event
      WHERE entity_type = 'device' AND entity_id = $1 ORDER BY at`,
    [deviceId],
  )
  return rows
}

/** A JSON-safe image of the row, for byte-for-byte «unchanged» comparisons. */
function imageOf(row: DeviceDbImage | undefined): string {
  return JSON.stringify(row, (_key, value: unknown) => (value instanceof Date ? value.toISOString() : value))
}

type World = { orgSiteId: string; orgSiteNameAr: string; clientId: string; legalEntityId: string }

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const { rows } = await ownerPool().query<{ name_ar: string }>('SELECT name_ar FROM site WHERE id = $1', [org.siteId])
  const nameAr = rows[0]?.name_ar
  if (!nameAr) throw new Error('seedWorld: the org site has no name_ar')
  return { orgSiteId: org.siteId, orgSiteNameAr: nameAr, clientId: org.clientId, legalEntityId: org.legalEntityId }
}

function createBody(world: World, overrides: Partial<Record<string, unknown>> = {}): CreateDeviceInput & Record<string, unknown> {
  return {
    serial: 'T31W-NEW-01',
    name: 'بوابة الورشة',
    model: 'BioTime T2',
    site_id: world.orgSiteId,
    location: 'كرفان الورشة',
    badge_source: 'device',
    connection: 'pull',
    ip: '10.20.0.7',
    poll_minutes: 45,
    has_credentials: false,
    notes: 'أُدخل من A-15',
    ...overrides,
  } as CreateDeviceInput & Record<string, unknown>
}

function updateBody(siteId: string, overrides: Partial<Record<string, unknown>> = {}): UpdateDeviceInput & Record<string, unknown> {
  return {
    name: 'بوابة الورشة — بعد النقل',
    model: 'BioTime T2',
    site_id: siteId,
    location: 'مبنى الإدارة',
    badge_source: 'device',
    connection: 'export_file',
    ip: null,
    poll_minutes: 120,
    has_credentials: false,
    notes: 'نُقل بعد التوسعة',
    ...overrides,
  } as UpdateDeviceInput & Record<string, unknown>
}

function fieldPaths(body: unknown): string[] {
  const details = (body as ErrorEnvelope).details as { fields?: { path: string }[] } | undefined
  return (details?.fields ?? []).map((field) => field.path)
}

function expectTenancy404(response: { status: number; body: unknown; text: string }, where: string): void {
  expect(response.status, `${where}: never 403 — a permission failure wearing 404's clothes (PD-164) — got ${response.status} (${response.text})`).not.toBe(403)
  expect(response.status, `${where}: a foreign-entity row is a row that does not exist — got ${response.status} (${response.text})`).toBe(404)
  const envelope = response.body as ErrorEnvelope
  expect(Object.keys(envelope).toSorted(), `${where}: the one error envelope, five keys`).toEqual([
    'code',
    'details',
    'message_ar',
    'message_en',
    'trace_id',
  ])
  expect(envelope.code, `${where}: Nest exceptions carry their class name — error-envelope.filter.ts:53`).toBe('NotFoundException')
  expect(
    envelope.message_en,
    `${where}: expected the repository's own "… does not exist" text, not a router miss — got ${JSON.stringify(envelope.message_en)}`,
  ).toMatch(/does not exist/)
  expect(envelope.trace_id, `${where}: a failure with no trace id cannot be looked up later`).toBeTruthy()
}

describe('device-registry-writes.spec.ts — P3-T31: POST /api/devices, PUT /api/devices/{id}, POST /api/devices/{id}/retire (PD-179; device.ts:76-217; PD-328, PD-329)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('POST /api/devices (RED on the router-miss 404 until T31 registers the route)', () => {
    it('a full valid body → 201 with the SERVER\'s row: all 18 DeviceRow keys, the caller\'s entity, the actor as created_by, server instants inside the call\'s window, site_name_ar from the join, one audit_event {device, create} — and the landed list then shows it', async () => {
      const world = await seedWorld()
      const { agent, userAccountId } = await app.asStaff()
      const countBefore = await countDevices()

      const before = new Date()
      const response = await agent.post('/api/devices').send(createBody(world))
      const after = new Date()
      assertSanity(response, [201])
      expect(response.status, `POST /api/devices: expected 201 (PD-328) — got ${response.status} (${response.text})`).toBe(201)
      const row = response.body as DeviceRow

      expect(Object.keys(row).toSorted(), 'DeviceRow, device.ts:189-217 — eighteen keys, nothing more').toEqual([...DEVICE_ROW_KEYS])
      expect(row.serial).toBe('T31W-NEW-01')
      expect(row.name).toBe('بوابة الورشة')
      expect(row.model).toBe('BioTime T2')
      expect(row.site_id).toBe(world.orgSiteId)
      expect(row.site_name_ar, 'denormalised from site.name_ar (0101_org.sql:110), never echoed from the body').toBe(world.orgSiteNameAr)
      expect(row.location).toBe('كرفان الورشة')
      expect(row.badge_source).toBe('device')
      expect(row.connection).toBe('pull')
      expect(row.ip).toBe('10.20.0.7')
      expect(row.poll_minutes).toBe(45)
      expect(row.has_credentials).toBe(false)
      expect(row.notes).toBe('أُدخل من A-15')
      expect(row.retired_at).toBeNull()
      expect(row.legal_entity_id, 'the caller\'s own entity (PD-329)').toBe(world.legalEntityId)
      expect(row.created_by, 'the session\'s account, never the body\'s claim').toBe(userAccountId)
      for (const instant of [row.enrolled_at, row.created_at]) {
        expect(instant, 'PD-321 §2: an instant on the wire is ISO-8601 with an offset').toMatch(INSTANT)
        const at = Date.parse(instant)
        expect(at, 'the server\'s clock, inside the call').toBeGreaterThanOrEqual(before.getTime() - 1000)
        expect(at).toBeLessThanOrEqual(after.getTime() + 1000)
      }

      // The DB row agrees with the answer — the answer is the row's own identity, never a
      // literal built beside it.
      const stored = await readDevice(row.id)
      expect(stored, 'the row exists').toBeDefined()
      expect(stored?.serial).toBe('T31W-NEW-01')
      expect(stored?.site_id).toBe(world.orgSiteId)
      expect(stored?.created_by).toBe(userAccountId)
      expect(stored?.legal_entity_id).toBe(world.legalEntityId)
      expect(stored?.enrolled_at.toISOString()).toBe(new Date(row.enrolled_at).toISOString())
      expect(stored?.retired_at).toBeNull()
      expect(await countDevices()).toBe(countBefore + 1)

      const audit = await auditEventsFor(row.id)
      expect(audit, 'ONE audit_event for the enrolment').toHaveLength(1)
      expect(audit[0]?.action).toBe('create')
      expect(audit[0]?.actor_id).toBe(userAccountId)
      expect(audit[0]?.before, 'a create has no before image').toBeNull()
      expect((audit[0]?.after as { serial?: string } | null)?.serial).toBe('T31W-NEW-01')

      // POSITIVE CONTROL through the landed read: the write is visible where A-15 lists.
      const list = await agent.get('/api/devices')
      expect(list.status, list.text).toBe(200)
      const listed = (list.body as DeviceListResponse).rows.find((candidate) => candidate.id === row.id)
      expect(listed, 'GET /api/devices (P3-T32) lists the new device').toBeDefined()
      expect(listed).toEqual(row)
    })

    it('the shape refusals are 422 ValidationFailed naming the field: has_credentials on an export_file device (credentialsMismatch, device.ts:71-77), an extra field (strictObject), a serial with a space (code, common.ts:98-102) — nothing written', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()
      const countBefore = await countDevices()

      const mismatch = await agent.post('/api/devices').send(createBody(world, { connection: 'export_file', has_credentials: true }))
      assertSanity(mismatch, [422])
      expect(mismatch.status, mismatch.text).toBe(422)
      expect((mismatch.body as ErrorEnvelope).code).toBe('ValidationFailed')
      expect(fieldPaths(mismatch.body), 'the superRefine names has_credentials (device.ts:131)').toContain('has_credentials')

      const extra = await agent.post('/api/devices').send(createBody(world, { firmware: 'v9' }))
      assertSanity(extra, [422])
      expect(extra.status, extra.text).toBe(422)
      expect((extra.body as ErrorEnvelope).code).toBe('ValidationFailed')

      const badSerial = await agent.post('/api/devices').send(createBody(world, { serial: 'T31W NEW 01' }))
      assertSanity(badSerial, [422])
      expect(badSerial.status, badSerial.text).toBe(422)
      expect(fieldPaths(badSerial.body)).toContain('serial')

      expect(await countDevices(), 'a refused body writes nothing').toBe(countBefore)
    })

    it('a serial already registered → 409 DeviceSerialExists names the device and keeps the serial in details (PD-329; device.serial UNIQUE across entities, 0304:33)', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const first = await agent.post('/api/devices').send(createBody(world))
      assertSanity(first, [201])
      expect(first.status, first.text).toBe(201)
      const countBefore = await countDevices()

      const again = await agent.post('/api/devices').send(createBody(world, { name: 'اسم آخر' }))
      assertSanity(again, [409])
      expect(again.status, `expected 409 — got ${again.status} (${again.text})`).toBe(409)
      const envelope = again.body as ErrorEnvelope
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.DeviceSerialExists)
      expect(envelope.message_ar).toContain('بوابة الورشة')
      expect(envelope.message_ar).toContain('T31W-NEW-01')
      expect(envelope.details, 'the actionable serial remains in details').toEqual({ serial: 'T31W-NEW-01' })
      expect(envelope.trace_id).toBeTruthy()
      expect(await countDevices()).toBe(countBefore)
      // The first row is untouched — its name is still the first body's.
      expect((await readDeviceBySerial('T31W-NEW-01'))?.name).toBe('بوابة الورشة')
    })

    it('a serial held by a device in the SECOND legal entity is still 409 DeviceSerialExists with the device name and serial — the serial is global (0304:33), never a 201 in this entity (review A, mutation 6)', async () => {
      let second: SecondLegalEntity | null = null
      const serial = 'T31W-DUP-ENTITY-2'
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()
        const other = await ensureDeviceFixture(serial, { name: 'جهاز الجهة الثانية', siteId: world.orgSiteId, connection: 'pull' })
        await ownerPool().query('UPDATE device SET legal_entity_id = $2 WHERE id = $1', [other.id, second.id])
        const { agent } = await app.asStaff()
        const countBefore = await countDevices()

        const response = await agent.post('/api/devices').send(createBody(world, { serial }))
        assertSanity(response, [409])
        expect(response.status, `expected 409 — got ${response.status} (${response.text})`).toBe(409)
        expect((response.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DeviceSerialExists)
        expect((response.body as ErrorEnvelope).message_ar).toContain('جهاز الجهة الثانية')
        expect((response.body as ErrorEnvelope).message_ar).toContain(serial)
        expect((response.body as ErrorEnvelope).details, 'the serial is actionable without exposing the other registry').toEqual({ serial })
        expect(await countDevices()).toBe(countBefore)
        expect((await readDeviceBySerial(serial))?.legal_entity_id, 'the entity-2 row is untouched').toBe(second.id)
      } finally {
        await ownerPool().query('UPDATE device SET legal_entity_id = default_legal_entity_id() WHERE serial = $1', [serial])
        await second?.cleanup()
      }
    })

    it('a site in a SECOND legal entity and a site that does not exist answer the SAME 404 text (PD-223/PD-329), and nothing is written either way', async () => {
      let second: SecondLegalEntity | null = null
      let foreignSiteId: string | undefined
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()
        // A site genuinely in entity 2: `seedSiteGeoFixture`'s own doc says pass `clientId`
        // explicitly so the client FK is satisfied without seeding a second default-entity org.
        const foreignSite = await seedSiteGeoFixture({ code: 'T31WFS', clientId: world.clientId, legalEntityId: second.id })
        foreignSiteId = foreignSite.id
        const { agent } = await app.asStaff()
        const countBefore = await countDevices()

        const foreign = await agent.post('/api/devices').send(createBody(world, { serial: 'T31W-FOREIGN-SITE', site_id: foreignSite.id }))
        expectTenancy404(foreign, 'POST /api/devices with a foreign site_id')

        const unknown = await agent.post('/api/devices').send(createBody(world, { serial: 'T31W-UNKNOWN-SITE', site_id: 'SITE-T31-DOES-NOT-EXIST' }))
        expectTenancy404(unknown, 'POST /api/devices with an unknown site_id')

        // The two messages differ ONLY by the id they echo: a caller cannot tell a foreign site
        // from a missing one (PD-223 — «never a hint which of the two it was»).
        const normalise = (text: string) => text.replace(foreignSite.id, '<id>').replace('SITE-T31-DOES-NOT-EXIST', '<id>')
        expect(normalise((foreign.body as ErrorEnvelope).message_en)).toBe(normalise((unknown.body as ErrorEnvelope).message_en))

        expect(await countDevices(), 'a 404 writes nothing').toBe(countBefore)
        expect(await readDeviceBySerial('T31W-FOREIGN-SITE')).toBeUndefined()
        expect(await readDeviceBySerial('T31W-UNKNOWN-SITE')).toBeUndefined()
      } finally {
        // The foreign site row is entity 2's own and blocks `cleanup()`'s DELETE FROM
        // legal_entity (site.legal_entity_id REFERENCES legal_entity, 0101:107) — moved back
        // before the entity is dropped, the daily-sheet-sign lesson.
        if (foreignSiteId !== undefined) {
          await ownerPool().query('UPDATE site SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [foreignSiteId])
        }
        await second?.cleanup()
      }
    })
  })

  describe('PUT /api/devices/{id} (RED on the router-miss 404 until T31 registers the route)', () => {
    it('a full body replaces the nine editable fields → 200 with the updated DeviceRow, the serial UNCHANGED, one audit_event {device, update} carrying before.name and after.name', async () => {
      const world = await seedWorld()
      const siteB = await seedSiteGeoFixture({ code: 'T31WSB', clientId: world.clientId, nameAr: 'مبنى الإدارة' })
      const device = await ensureDeviceFixture('T31W-UPD-01', { siteId: world.orgSiteId, name: 'بوابة الورشة', connection: 'pull' })
      const { agent, userAccountId } = await app.asStaff()
      const storedBefore = await readDevice(device.id)

      const response = await agent.put(`/api/devices/${device.id}`).send(updateBody(siteB.id))
      assertSanity(response, [200])
      expect(response.status, `PUT /api/devices/{id}: expected 200 (PD-328) — got ${response.status} (${response.text})`).toBe(200)
      const row = response.body as DeviceRow

      expect(Object.keys(row).toSorted()).toEqual([...DEVICE_ROW_KEYS])
      expect(row.id).toBe(device.id)
      expect(row.serial, 'the serial is not in the body and does not move (device.ts:136-149)').toBe('T31W-UPD-01')
      expect(row.name).toBe('بوابة الورشة — بعد النقل')
      expect(row.site_id).toBe(siteB.id)
      expect(row.site_name_ar, 'the NEW site\'s name — the join follows the row').toBe('مبنى الإدارة')
      expect(row.location).toBe('مبنى الإدارة')
      expect(row.connection).toBe('export_file')
      expect(row.ip).toBeNull()
      expect(row.poll_minutes).toBe(120)
      expect(row.has_credentials).toBe(false)
      expect(row.notes).toBe('نُقل بعد التوسعة')
      expect(row.retired_at).toBeNull()
      // The server's columns do not move on an update.
      expect(new Date(row.enrolled_at).toISOString()).toBe(storedBefore?.enrolled_at.toISOString())
      expect(new Date(row.created_at).toISOString()).toBe(storedBefore?.created_at.toISOString())
      expect(row.created_by).toBe(storedBefore?.created_by ?? null)
      expect(row.enrolled_at).toMatch(INSTANT)

      const stored = await readDevice(device.id)
      expect(stored?.name).toBe('بوابة الورشة — بعد النقل')
      expect(stored?.site_id).toBe(siteB.id)
      expect(stored?.connection).toBe('export_file')
      expect(stored?.poll_minutes).toBe(120)
      expect(stored?.serial).toBe('T31W-UPD-01')

      const audit = await auditEventsFor(device.id)
      expect(audit, 'ONE audit_event for the update').toHaveLength(1)
      expect(audit[0]?.action).toBe('update')
      expect(audit[0]?.actor_id).toBe(userAccountId)
      expect((audit[0]?.before as { name?: string } | null)?.name).toBe('بوابة الورشة')
      expect((audit[0]?.after as { name?: string } | null)?.name).toBe('بوابة الورشة — بعد النقل')
    })

    it('a body carrying `serial` is 422 (updateDeviceSchema omits it, device.ts:145); has_credentials on a non-pull device is 422 — the row untouched', async () => {
      const world = await seedWorld()
      const device = await ensureDeviceFixture('T31W-UPD-02', { siteId: world.orgSiteId, connection: 'pull' })
      const { agent } = await app.asStaff()
      const image = imageOf(await readDevice(device.id))

      const withSerial = await agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId, { serial: 'T31W-RENAMED' }))
      assertSanity(withSerial, [422])
      expect(withSerial.status, withSerial.text).toBe(422)
      expect((withSerial.body as ErrorEnvelope).code).toBe('ValidationFailed')

      const mismatch = await agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId, { connection: 'client_device', has_credentials: true }))
      assertSanity(mismatch, [422])
      expect(mismatch.status, mismatch.text).toBe(422)
      expect(fieldPaths(mismatch.body)).toContain('has_credentials')

      expect(imageOf(await readDevice(device.id)), 'a 422 writes nothing').toBe(image)
    })

    it('a RETIRED device is read-only: 409 DeviceRetired with details {device_id, retired_at}, the row byte-for-byte unchanged (PD-329, INV-10)', async () => {
      const world = await seedWorld()
      const device = await ensureDeviceFixture('T31W-UPD-03', { siteId: world.orgSiteId, connection: 'pull' })
      // `enrolled_at` defaults to now() and `device_retired_after_enrolled` (0304:66-69) refuses
      // a retirement before it — so the SUBJECT is back-dated on BOTH columns (the first serial
      // run on 9 Sep 2026 tripped the CHECK inside this fixture line, not in the code under test).
      await ownerPool().query(
        "UPDATE device SET enrolled_at = '2026-08-01T08:00:00+03:00'::timestamptz, retired_at = '2026-08-20T10:00:00+03:00'::timestamptz WHERE id = $1",
        [device.id],
      )
      const { agent } = await app.asStaff()
      const image = imageOf(await readDevice(device.id))

      const response = await agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId))
      assertSanity(response, [409])
      expect(response.status, `expected 409 — got ${response.status} (${response.text})`).toBe(409)
      const envelope = response.body as ErrorEnvelope
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.DeviceRetired)
      const details = envelope.details as { device_id?: string; retired_at?: string }
      expect(Object.keys(details).toSorted()).toEqual(['device_id', 'retired_at'])
      expect(details.device_id).toBe(device.id)
      expect(Date.parse(details.retired_at ?? '')).toBe(Date.parse('2026-08-20T10:00:00+03:00'))
      expect(imageOf(await readDevice(device.id))).toBe(image)
      expect(await auditEventsFor(device.id)).toHaveLength(0)
    })

    it('an unknown id is 404; a foreign site in the body is 404 with the row untouched; a second-entity session naming an entity-1 device is 404 in the envelope after the owner\'s positive control (ORCHESTRATION §2.5 A)', async () => {
      let second: SecondLegalEntity | null = null
      let foreignSiteId: string | undefined
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()
        const foreignSite = await seedSiteGeoFixture({ code: 'T31WFU', clientId: world.clientId, legalEntityId: second.id })
        foreignSiteId = foreignSite.id
        const device = await ensureDeviceFixture('T31W-UPD-04', { siteId: world.orgSiteId, connection: 'pull' })
        const { agent } = await app.asStaff()

        const unknown = await agent.put('/api/devices/DEVF-T31-DOES-NOT-EXIST').send(updateBody(world.orgSiteId))
        expectTenancy404(unknown, 'PUT /api/devices/{unknown}')

        const image = imageOf(await readDevice(device.id))
        const foreignSiteBody = await agent.put(`/api/devices/${device.id}`).send(updateBody(foreignSite.id))
        expectTenancy404(foreignSiteBody, 'PUT /api/devices/{id} with a foreign site_id')
        expect(imageOf(await readDevice(device.id)), 'a refused site moves nothing').toBe(image)

        // POSITIVE CONTROL: the owning entity CAN update it.
        const control = await agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId, { name: 'تحديث المالك' }))
        expect(control.status, `control: expected 200 — got ${control.status} (${control.text})`).toBe(200)
        const imageAfterControl = imageOf(await readDevice(device.id))

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId, { name: 'تحديث دخيل' }))
        expectTenancy404(probe, 'PUT /api/devices/{id} from a second legal entity')
        expect(imageOf(await readDevice(device.id)), 'the foreign PUT moved nothing').toBe(imageAfterControl)
        expect((await readDevice(device.id))?.name).toBe('تحديث المالك')
      } finally {
        if (foreignSiteId !== undefined) {
          await ownerPool().query('UPDATE site SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [foreignSiteId])
        }
        await second?.cleanup()
      }
    })
  })

  describe('POST /api/devices/{id}/retire (RED on the router-miss 404 until T31 registers the route)', () => {
    it('{reason} → 200, retired_at = the server\'s now, every other column unchanged, the serial still resolves, one audit_event {device, archive} carrying the reason; the landed list then omits it by default and lists it under ?include_retired=true', async () => {
      const world = await seedWorld()
      const device = await ensureDeviceFixture('T31W-RET-01', { siteId: world.orgSiteId, connection: 'pull' })
      const { agent, userAccountId } = await app.asStaff()
      const storedBefore = await readDevice(device.id)

      const before = new Date()
      const response = await agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'استُبدل الجهاز بموديل أحدث' })
      const after = new Date()
      assertSanity(response, [200])
      expect(response.status, `POST /api/devices/{id}/retire: expected 200 (PD-328) — got ${response.status} (${response.text})`).toBe(200)
      const row = response.body as DeviceRow

      expect(Object.keys(row).toSorted()).toEqual([...DEVICE_ROW_KEYS])
      expect(row.id).toBe(device.id)
      expect(row.retired_at, 'set').not.toBeNull()
      expect(row.retired_at).toMatch(INSTANT)
      const retiredAt = Date.parse(row.retired_at ?? '')
      expect(retiredAt).toBeGreaterThanOrEqual(before.getTime() - 1000)
      expect(retiredAt).toBeLessThanOrEqual(after.getTime() + 1000)
      expect(row.serial).toBe('T31W-RET-01')
      expect(row.name).toBe(storedBefore?.name)
      expect(row.site_id).toBe(storedBefore?.site_id)

      const stored = await readDevice(device.id)
      expect(stored?.retired_at?.toISOString()).toBe(new Date(row.retired_at ?? '').toISOString())
      // Everything but retired_at is byte-for-byte the row before.
      expect(imageOf(stored ? { ...stored, retired_at: null } : undefined)).toBe(imageOf(storedBefore))
      // INV-10 / device.ts:152-160: the serial stays live — a punch on a retired device still
      // finds its site.
      expect((await readDeviceBySerial('T31W-RET-01'))?.id).toBe(device.id)

      const audit = await auditEventsFor(device.id)
      expect(audit, 'ONE audit_event for the retirement').toHaveLength(1)
      expect(audit[0]?.action, 'the tree\'s archive idiom (lookups/repository.ts:84, person.service.ts:272)').toBe('archive')
      expect(audit[0]?.actor_id).toBe(userAccountId)
      expect(audit[0]?.reason, 'the body\'s reason is the audit\'s reason — the one thing that later says whether the silence was expected').toBe('استُبدل الجهاز بموديل أحدث')

      const list = await agent.get('/api/devices')
      expect(list.status, list.text).toBe(200)
      expect((list.body as DeviceListResponse).rows.some((candidate) => candidate.id === device.id), 'omitted by default').toBe(false)
      const withRetired = await agent.get('/api/devices?include_retired=true')
      expect(withRetired.status, withRetired.text).toBe(200)
      const listBody = withRetired.body as DeviceListResponse
      expect(listBody.rows.some((candidate) => candidate.id === device.id), 'listed under include_retired').toBe(true)
      expect(listBody.totals.retired).toBe(1)
    })

    it('a back-dated retired_at AFTER enrolled_at is accepted exactly; one BEFORE enrolled_at is 422 on `retired_at` (the service pre-empts the DDL CHECK, device.ts:165-168, 0304:66-69) with the row untouched; a missing reason is 422', async () => {
      const world = await seedWorld()
      const device = await ensureDeviceFixture('T31W-RET-02', { siteId: world.orgSiteId, connection: 'pull' })
      await ownerPool().query("UPDATE device SET enrolled_at = '2026-08-01T07:00:00+03:00'::timestamptz WHERE id = $1", [device.id])
      const { agent } = await app.asStaff()
      const image = imageOf(await readDevice(device.id))

      const tooEarly = await agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'تاريخ قبل التسجيل', retired_at: '2026-07-31T23:59:00+03:00' })
      assertSanity(tooEarly, [422])
      expect(tooEarly.status, `expected 422 — got ${tooEarly.status} (${tooEarly.text})`).toBe(422)
      expect((tooEarly.body as ErrorEnvelope).code).toBe('ValidationFailed')
      expect(fieldPaths(tooEarly.body), 'the refusal names retired_at').toContain('retired_at')
      expect(imageOf(await readDevice(device.id)), 'a 422 writes nothing').toBe(image)

      const noReason = await agent.post(`/api/devices/${device.id}/retire`).send({})
      assertSanity(noReason, [422])
      expect(noReason.status, noReason.text).toBe(422)
      expect(fieldPaths(noReason.body)).toContain('reason')
      expect(imageOf(await readDevice(device.id))).toBe(image)

      const backdated = await agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'أُزيل عن الجدار الأسبوع الماضي', retired_at: '2026-08-25T14:30:00+03:00' })
      assertSanity(backdated, [200])
      expect(backdated.status, backdated.text).toBe(200)
      expect(Date.parse((backdated.body as DeviceRow).retired_at ?? ''), 'the given instant, exactly').toBe(Date.parse('2026-08-25T14:30:00+03:00'))
      expect((await readDevice(device.id))?.retired_at?.toISOString()).toBe(new Date('2026-08-25T14:30:00+03:00').toISOString())
    })

    it('the pre-emption is exact to the MICROSECOND (review A, finding 2): enrolled_at .123456 and retired_at .123 (456 µs earlier) is 422 on retired_at — never a 500 on device_retired_after_enrolled; retired_at EQUAL to enrolled_at is 200 at full and at whole-second precision (the DDL allows >=)', async () => {
      const world = await seedWorld()
      const micro = await ensureDeviceFixture('T31W-RET-05', { siteId: world.orgSiteId, connection: 'pull' })
      await ownerPool().query("UPDATE device SET enrolled_at = '2026-08-01T08:00:00.123456+03:00'::timestamptz WHERE id = $1", [micro.id])
      const whole = await ensureDeviceFixture('T31W-RET-06', { siteId: world.orgSiteId, connection: 'pull' })
      await ownerPool().query("UPDATE device SET enrolled_at = '2026-08-01T08:00:00+03:00'::timestamptz WHERE id = $1", [whole.id])
      const { agent } = await app.asStaff()
      const image = imageOf(await readDevice(micro.id))

      // The same millisecond, 456 µs BEFORE the stored instant: a service comparing the
      // ms-truncated ISO string lets it through and the DDL CHECK answers 500 — the outcome
      // assertSanity forbids and PD-329 says the service exists to pre-empt.
      const earlier = await agent.post(`/api/devices/${micro.id}/retire`).send({ reason: 'أقدم بميكروثوانٍ', retired_at: '2026-08-01T08:00:00.123+03:00' })
      assertSanity(earlier, [422])
      expect(earlier.status, `expected 422 — got ${earlier.status} (${earlier.text})`).toBe(422)
      expect(fieldPaths(earlier.body)).toContain('retired_at')
      expect(imageOf(await readDevice(micro.id)), 'a 422 writes nothing').toBe(image)

      // EXACTLY equal, full precision: the DDL's `>=` admits it.
      const equalMicro = await agent.post(`/api/devices/${micro.id}/retire`).send({ reason: 'في اللحظة نفسها', retired_at: '2026-08-01T08:00:00.123456+03:00' })
      assertSanity(equalMicro, [200])
      expect(equalMicro.status, `retired_at == enrolled_at (µs) is admitted — got ${equalMicro.status} (${equalMicro.text})`).toBe(200)
      const { rows: eq } = await ownerPool().query<{ same: boolean }>('SELECT retired_at = enrolled_at AS same FROM device WHERE id = $1', [micro.id])
      expect(eq[0]?.same, 'stored equal to the microsecond').toBe(true)

      // EXACTLY equal at whole-second precision (kills a `<=` in the service).
      const equalWhole = await agent.post(`/api/devices/${whole.id}/retire`).send({ reason: 'في اللحظة نفسها', retired_at: '2026-08-01T08:00:00+03:00' })
      assertSanity(equalWhole, [200])
      expect(equalWhole.status, equalWhole.text).toBe(200)
      expect(Date.parse((equalWhole.body as DeviceRow).retired_at ?? '')).toBe(Date.parse('2026-08-01T08:00:00+03:00'))
    })

    it('two concurrent retires of ONE device: exactly one 200 and one 409, ONE archive event — the FOR UPDATE row lock (review A, mutation 1)', async () => {
      const world = await seedWorld()
      const device = await ensureDeviceFixture('T31W-RET-07', { siteId: world.orgSiteId, connection: 'pull' })
      const { agent } = await app.asStaff()
      const [first, second] = await Promise.all([
        agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'السباق الأول' }),
        agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'السباق الثاني' }),
      ])
      const statuses = [first.status, second.status].toSorted()
      expect(statuses, `${first.text} | ${second.text}`).toEqual([200, 409])
      const loser = first.status === 409 ? first : second
      expect((loser.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DeviceRetired)
      expect(await auditEventsFor(device.id), 'one archive, never two').toHaveLength(1)
      expect((await readDevice(device.id))?.retired_at).not.toBeNull()
    })

    it('a second retire is 409 DeviceRetired and moves nothing; an unknown id is 404; a second-entity session naming an entity-1 device is 404 in the envelope and the device stays active (positive control on a sibling first)', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()
        const control = await ensureDeviceFixture('T31W-RET-03', { siteId: world.orgSiteId, connection: 'pull' })
        const target = await ensureDeviceFixture('T31W-RET-04', { siteId: world.orgSiteId, connection: 'pull' })
        const { agent } = await app.asStaff()

        // POSITIVE CONTROL: the owner retires a sibling — then a second retire is refused.
        const first = await agent.post(`/api/devices/${control.id}/retire`).send({ reason: 'ضابط إيجابي' })
        expect(first.status, `control: expected 200 — got ${first.status} (${first.text})`).toBe(200)
        const image = imageOf(await readDevice(control.id))
        const again = await agent.post(`/api/devices/${control.id}/retire`).send({ reason: 'مرة ثانية' })
        assertSanity(again, [409])
        expect(again.status, `expected 409 — got ${again.status} (${again.text})`).toBe(409)
        expect((again.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DeviceRetired)
        expect(((again.body as ErrorEnvelope).details as { device_id?: string }).device_id).toBe(control.id)
        expect(imageOf(await readDevice(control.id)), 'the first retirement instant does not move').toBe(image)
        expect(await auditEventsFor(control.id), 'no second archive event').toHaveLength(1)

        const unknown = await agent.post('/api/devices/DEVF-T31-DOES-NOT-EXIST/retire').send({ reason: 'لا جهاز' })
        expectTenancy404(unknown, 'POST /api/devices/{unknown}/retire')

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.post(`/api/devices/${target.id}/retire`).send({ reason: 'محاولة من كيان آخر' })
        expectTenancy404(probe, 'POST /api/devices/{id}/retire from a second legal entity')
        expect((await readDevice(target.id))?.retired_at, 'still active').toBeNull()
        expect(await auditEventsFor(target.id)).toHaveLength(0)
      } finally {
        await second?.cleanup()
      }
    })
  })

  describe('the guard (PD-328: attendance.device.manage ALONE on all three writes)', () => {
    it('device_health.read alone is 403 on all three; import.run alone (which opens the LIST, PD-316) is 403 on all three; device.manage alone is 201/200/200', async () => {
      const world = await seedWorld()
      const device = await ensureDeviceFixture('T31W-GRD-01', { siteId: world.orgSiteId, connection: 'pull' })

      for (const code of ['attendance.device_health.read', 'attendance.import.run'] as const) {
        const denied = await app.asStaffWith([code])
        const create = await denied.agent.post('/api/devices').send(createBody(world, { serial: 'T31W-GRD-DENIED' }))
        expect(create.status, `${code}: POST /api/devices — ${create.text}`).toBe(403)
        const update = await denied.agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId))
        expect(update.status, `${code}: PUT /api/devices/{id} — ${update.text}`).toBe(403)
        const retire = await denied.agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'محاولة بلا صلاحية' })
        expect(retire.status, `${code}: POST /api/devices/{id}/retire — ${retire.text}`).toBe(403)
      }
      expect((await readDevice(device.id))?.retired_at, 'a 403 wrote nothing').toBeNull()
      expect(await readDeviceBySerial('T31W-GRD-DENIED'), 'a 403 enrolled nothing').toBeUndefined()

      const manager = await app.asStaffWith(['attendance.device.manage'])
      const create = await manager.agent.post('/api/devices').send(createBody(world, { serial: 'T31W-GRD-OK' }))
      expect(create.status, `device.manage: POST /api/devices — ${create.text}`).toBe(201)
      const update = await manager.agent.put(`/api/devices/${device.id}`).send(updateBody(world.orgSiteId))
      expect(update.status, `device.manage: PUT /api/devices/{id} — ${update.text}`).toBe(200)
      const retire = await manager.agent.post(`/api/devices/${device.id}/retire`).send({ reason: 'بصلاحية الإدارة' })
      expect(retire.status, `device.manage: POST /api/devices/{id}/retire — ${retire.text}`).toBe(200)
    })
  })

  describe('sanity (green by design — §2.5 A «reaches the writer»)', () => {
    it('site_name_ar is NOT a device column (it is the join\'s), the subject columns are, and the landed GET /api/devices still answers 200', async () => {
      const world = await seedWorld()
      await ensureDeviceFixture('T31W-SANE-01', { siteId: world.orgSiteId, connection: 'pull' })
      const { rows } = await ownerPool().query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'device'",
      )
      const columns = new Set(rows.map((row) => row.column_name))
      expect(columns.has('site_name_ar'), 'read-time, never stored').toBe(false)
      for (const column of ['serial', 'site_id', 'retired_at', 'enrolled_at', 'created_by', 'has_credentials']) {
        expect(columns.has(column), column).toBe(true)
      }
      const { agent } = await app.asStaff()
      const list = await agent.get('/api/devices')
      expect(list.status, list.text).toBe(200)
      expect((list.body as DeviceListResponse).total_row_count).toBe(1)
    })
  })
})
