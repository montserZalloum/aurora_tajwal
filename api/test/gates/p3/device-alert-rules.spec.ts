import { createHash } from 'node:crypto'
import type { DeviceAlertRuleListResponse, DeviceAlertRuleRow, ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLE_ID, seedRoles } from '../../../db/seed/access-control.js'
import { seedUser } from '../../fixtures/p0/index.js'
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
 * P3-T31 — `GET /api/devices/alert-rules` and `PUT /api/devices/alert-rules` (A-15's rules
 * editor, T-12's applied-rule read; `device.ts:405-480` — `alertRuleSchema`,
 * `putAlertRulesSchema`, `DeviceAlertRuleRow`, `DeviceAlertRuleListResponse` — are the
 * contract, PD-159). The orchestrator's falsifier, written FIRST (PD-179; PD-216 deferred the
 * two routes to T31 with their spec owed first).
 *
 * ## Where the red comes from
 *
 * `devices.controller.ts` registers `POST :id/pull`, `GET health` and `GET /` only;
 * `PgDeviceService.alertRules()`/`putAlertRules()` throw `owedBy(…, 'P3-T31')`. Every request
 * below answers Nest's router-miss 404 today (`Cannot GET /api/devices/alert-rules`,
 * `Cannot PUT /api/devices/alert-rules`); every assertion states the FUTURE 200/404/422/403.
 *
 * ## What this file is really guarding
 *
 *   1. **Declaration order** (PD-328): `PUT /devices/alert-rules` is a literal segment under
 *      the same prefix as `PUT /devices/:id` (T31 registers both). Nest matches in declaration
 *      order, so a `:id` route declared FIRST swallows `alert-rules` as a device id and answers
 *      `device alert-rules does not exist`. The PUT below asserts the RULES shape came back.
 *   2. **Resolution and `device_count`** (PD-330; `health.ts`'s own `DISTINCT ON (d.id) …
 *      ORDER BY d.id, (r.site_id IS NULL) ASC` over ENABLED rules): a site's enabled rule wins,
 *      else the enabled entity default; a DISABLED rule resolves nobody and counts 0; only
 *      ACTIVE `connection = 'pull'` devices count (a file-drop device is never polled; a retired
 *      device is not watched). `devices_uncovered` = active polled devices resolving to NO
 *      enabled rule — proved by disabling the default and watching two devices fall out.
 *   3. **Order** (PD-330): the entity default first (`site_id IS NULL`), then `site.name_ar`.
 *      Site B's NAME sorts before site A's while its id sorts after — an implementation ordering
 *      by `site_id` fails by name.
 *   4. **The PUT is the whole rule set** (PD-330): a rule the body names is UPSERTed on
 *      `(legal_entity_id, site_id)` (`UNIQUE NULLS NOT DISTINCT`, 0304:149 — the SAME row id
 *      survives an edit), a rule the body omits is DISABLED and never deleted (INV-10; the app
 *      role has no DELETE on `device_alert_rule`, 0304:236-240), a NEW site gets a new row, and
 *      ONE `audit_event` (`entity_type 'device_alert_rule'`, `action 'update'`) carries the
 *      rows before and after — the travel matrix's bulk-write precedent
 *      (`travel-matrix.service.ts`, `travel-matrix-symmetric.spec.ts:330-360`).
 *   5. **Refusals write nothing**: a site in the SECOND entity → 404 in the envelope (PD-223's
 *      shape — never a 422 and never a hint); an unknown `escalates_to_role_id` → 422 on
 *      `['rules', i, 'escalates_to_role_id']` (a role is a catalogue, not an entity-scoped
 *      subject); the schema's own refusals (`device.ts:438-455`'s duplicate-scope superRefine,
 *      `min(1)`, `silent_hours` 1..168). Each is checked against a digest of the table before
 *      and after.
 *   6. **Idempotency** (CONVENTIONS §4; `platform/http/idempotency.interceptor.ts`): the same
 *      PUT under the same `Idempotency-Key` twice answers the STORED body and produces ONE
 *      side effect — one audit event.
 *   7. **Guards** (PD-328; `permission.guard.ts:49-56`): GET is `attendance.device.manage` OR
 *      `attendance.device_health.read` (T-12 reads the applied rule, `screens.ts:112`); PUT is
 *      `attendance.device.manage` alone.
 *   8. **Tenancy**: a session in a SECOND entity lists an EMPTY set with zero totals (a list is
 *      scope-filtered — PD-223's list rule), and its own PUT creates entity 2's own default
 *      without touching entity 1's rows (`device_alert_rule.legal_entity_id`, 0304:143).
 *
 * ## Pins, sourced
 *
 *   · `200` for both (a GET; a PUT that mutates existing rows — PD-328, `sign`/`pair`/`rerun`'s
 *     precedent, and `travel-matrix.controller.ts`'s own PUT). `422 ValidationFailed` —
 *     `validation.pipe.ts:33`; `404` — `NotFoundException` in the envelope
 *     (`error-envelope.filter.ts:53`, `tenancy-probe.spec.ts:112-130`).
 *   · Rule resolution — `health.ts` (`rulesByDevice`, `DISTINCT ON`), `pull.ts`'s
 *     `resolveEscalationRoleId`; the escalation role — `db/seed/access-control.ts`'s `ROLE_ID`
 *     (PD-233: a fixture may load the catalogue, never mint a role row).
 *   · `created_at` is ISO-8601 with an offset (`instantString`, `enums.ts:485-489`; PD-321 §2).
 *   · `site_name_ar` null on the default (`DeviceAlertRuleRow`'s own doc: «A-15 renders «كل
 *     المواقع» for it»).
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so `seedWorld()` runs inside every test; no session is minted in
 * `beforeAll`. Rule rows are written raw (`fal-c3-device-health.spec.ts:85-112`'s idiom —
 * there is no `device_alert_rule` fixture helper); the rows are the SUBJECT, and `device_count`,
 * `site_name_ar` and both totals are the route's (sanity `it`).
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/

/** Site codes chosen so the geo sites' ids (`STEGT31RB…` < `STEGT31RC…`) sort AFTER the org
 *  site's (`STE0…`) while their NAMES sort before it: «الحفر» < «بوابة الشرق» < «موقع 0001». */
const SITE_B_CODE = 'T31RB'
const SITE_B_NAME_AR = 'بوابة الشرق'
const SITE_C_CODE = 'T31RC'
const SITE_C_NAME_AR = 'الحفر'

const RULE_DEFAULT_ID = 'DARF-T31-DEFAULT-000000001'
const RULE_A_ID = 'DARF-T31-SITE-A-0000000001'
const RULE_B_ID = 'DARF-T31-SITE-B-0000000001'

type World = {
  siteA: string
  siteB: string
  siteC: string
  siteANameAr: string
  opsRoleId: string
  hrRoleId: string
  devices: Record<'A1' | 'A2' | 'A3' | 'B1' | 'C1' | 'C2', string>
}

async function insertRule(id: string, siteId: string | null, silentHours: number, roleId: string, enabled: boolean): Promise<void> {
  await ownerPool().query(
    `INSERT INTO device_alert_rule (id, site_id, silent_hours, escalates_to_role_id, enabled)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET silent_hours = EXCLUDED.silent_hours,
                                   escalates_to_role_id = EXCLUDED.escalates_to_role_id,
                                   enabled = EXCLUDED.enabled`,
    [id, siteId, silentHours, roleId, enabled],
  )
}

/**
 * Three sites, three rules, six devices:
 *   default (6 h, enabled, operations) · A's own (12 h, enabled) · B's DISABLED (3 h)
 *   A1, A2 pull @A → A's rule · A3 pull @A RETIRED → nobody · B1 pull @B → the default (B's
 *   rule is disabled) · C1 pull @C → the default (no rule) · C2 export_file @C → never polled.
 * Expected: default count 2 (B1, C1), A 2, B 0; enabled 2; uncovered 0.
 */
async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const siteB = await seedSiteGeoFixture({ code: SITE_B_CODE, clientId: org.clientId, nameAr: SITE_B_NAME_AR })
  const siteC = await seedSiteGeoFixture({ code: SITE_C_CODE, clientId: org.clientId, nameAr: SITE_C_NAME_AR })
  const { rows } = await ownerPool().query<{ name_ar: string }>('SELECT name_ar FROM site WHERE id = $1', [org.siteId])
  const siteANameAr = rows[0]?.name_ar
  if (!siteANameAr) throw new Error('seedWorld: the org site has no name_ar')

  await seedRoles()
  const opsRoleId = ROLE_ID('project_manager')
  const hrRoleId = ROLE_ID('hr')

  await insertRule(RULE_DEFAULT_ID, null, 6, opsRoleId, true)
  await insertRule(RULE_A_ID, org.siteId, 12, opsRoleId, true)
  await insertRule(RULE_B_ID, siteB.id, 3, opsRoleId, false)

  const make = async (serial: string, siteId: string, connection: 'pull' | 'export_file') =>
    (await ensureDeviceFixture(serial, { siteId, name: serial, connection })).id
  const devices = {
    A1: await make('T31R-A-01', org.siteId, 'pull'),
    A2: await make('T31R-A-02', org.siteId, 'pull'),
    A3: await make('T31R-A-03', org.siteId, 'pull'),
    B1: await make('T31R-B-01', siteB.id, 'pull'),
    C1: await make('T31R-C-01', siteC.id, 'pull'),
    C2: await make('T31R-C-02', siteC.id, 'export_file'),
  }
  // A3 is RETIRED — a SUBJECT column the fixture does not take (INV-10: retired, never deleted).
  await ownerPool().query(`UPDATE device SET retired_at = now() WHERE id = $1`, [devices.A3])

  return { siteA: org.siteId, siteB: siteB.id, siteC: siteC.id, siteANameAr, opsRoleId, hrRoleId, devices }
}

type RuleImage = { id: string; site_id: string | null; silent_hours: number; escalates_to_role_id: string | null; enabled: boolean }

async function tableImage(): Promise<RuleImage[]> {
  const { rows } = await ownerPool().query<RuleImage>(
    'SELECT id, site_id, silent_hours, escalates_to_role_id, enabled FROM device_alert_rule ORDER BY id',
  )
  return rows
}

async function digest(): Promise<string> {
  return createHash('sha256').update(JSON.stringify(await tableImage())).digest('hex')
}

async function auditRowsFor(actorId: string): Promise<{ action: string; entity_type: string; before: unknown; after: unknown }[]> {
  const { rows } = await ownerPool().query<{ action: string; entity_type: string; before: unknown; after: unknown }>(
    `SELECT action, entity_type, before, after FROM audit_event WHERE actor_id = $1 ORDER BY at`,
    [actorId],
  )
  return rows
}

function rowBy(body: DeviceAlertRuleListResponse, siteId: string | null): DeviceAlertRuleRow | undefined {
  return body.rows.find((row) => row.site_id === siteId)
}

const ROW_KEYS = [
  'created_at',
  'device_count',
  'enabled',
  'escalates_to_role_id',
  'escalates_to_role_name_ar',
  'id',
  'legal_entity_id',
  'silent_hours',
  'site_id',
  'site_name_ar',
] as const

describe('device-alert-rules.spec.ts — P3-T31: GET and PUT /api/devices/alert-rules (PD-179, PD-216; device.ts:405-480; PD-328, PD-330)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('GET — resolution, device_count, order, the two totals (RED on the router-miss 404 until T31 registers the route)', () => {
    it('lists the default first, then the sites BY NAME (B «بوابة الشرق» before A «موقع 0001» though A\'s id sorts first); device_count follows health.ts\'s resolution — the disabled rule counts 0, the retired and the export_file device count nowhere', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/alert-rules')
      assertSanity(response, [200])
      const body = response.body as DeviceAlertRuleListResponse

      expect(body.rows.map((row) => row.id), 'default, then B (by NAME), then A').toEqual([RULE_DEFAULT_ID, RULE_B_ID, RULE_A_ID])
      expect(body.total_row_count).toBe(3)
      expect(body.totals).toEqual({ enabled: 2, devices_uncovered: 0 })

      const dflt = rowBy(body, null)
      const a = rowBy(body, world.siteA)
      const b = rowBy(body, world.siteB)
      expect(Object.keys(dflt ?? {}).toSorted()).toEqual([...ROW_KEYS])
      expect(dflt).toMatchObject({
        id: RULE_DEFAULT_ID,
        site_id: null,
        site_name_ar: null,
        silent_hours: 6,
        escalates_to_role_id: world.opsRoleId,
        enabled: true,
        escalates_to_role_name_ar: 'مدير المشروع',
        device_count: 2, // B1 (B's rule is disabled) and C1 (no rule at C)
      })
      expect(a).toMatchObject({ site_name_ar: world.siteANameAr, silent_hours: 12, enabled: true, escalates_to_role_name_ar: 'مدير المشروع', device_count: 2 }) // A1, A2 — never the retired A3
      expect(b).toMatchObject({ site_name_ar: SITE_B_NAME_AR, silent_hours: 3, enabled: false, escalates_to_role_name_ar: 'مدير المشروع', device_count: 0 })
      for (const row of body.rows) {
        expect(row.created_at, 'PD-321 §2: an instant on the wire, never timestamptz::text').toMatch(INSTANT)
        expect(typeof row.legal_entity_id).toBe('string')
      }
    })

    it('disabling the default by hand leaves B1 and C1 covered by NOBODY: devices_uncovered 2, the default\'s device_count 0, totals.enabled 1 — the rows still listed (INV-10)', async () => {
      await seedWorld()
      await ownerPool().query('UPDATE device_alert_rule SET enabled = false WHERE id = $1', [RULE_DEFAULT_ID])
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/alert-rules')
      assertSanity(response, [200])
      const body = response.body as DeviceAlertRuleListResponse

      expect(body.total_row_count, 'a disabled rule is listed, never dropped').toBe(3)
      expect(body.totals).toEqual({ enabled: 1, devices_uncovered: 2 })
      expect(rowBy(body, null)?.device_count).toBe(0)
      expect(body.rows.find((row) => row.id === RULE_A_ID)?.device_count, 'A\'s own rule is untouched').toBe(2)
    })
  })

  describe('PUT — the whole rule set (RED on the router-miss 404 until T31 registers the route)', () => {
    it('upserts the named rules on (legal_entity_id, site_id), disables the omitted one, creates the new site\'s, recomputes device_count, answers the GET shape (never a `device alert-rules does not exist` — declaration order, PD-328), and writes ONE audit event carrying before and after', async () => {
      const world = await seedWorld()
      // B's rule is seeded DISABLED for the GET cases; HERE it is enabled first, so the PUT
      // that omits it is what flips it — `before: enabled true`, `after: enabled false` is
      // then the write's own doing and not the fixture's (the first serial run found the
      // fixture and the assertion disagreeing about B's prior state).
      await ownerPool().query('UPDATE device_alert_rule SET enabled = true WHERE id = $1', [RULE_B_ID])
      const countBefore = (await tableImage()).length
      const { agent, userAccountId } = await app.asStaff()

      const response = await agent.put('/api/devices/alert-rules').send({
        rules: [
          { site_id: null, silent_hours: 8, escalates_to_role_id: world.opsRoleId },
          { site_id: world.siteA, silent_hours: 12, escalates_to_role_id: world.hrRoleId },
          { site_id: world.siteC, silent_hours: 4 },
        ],
      })
      assertSanity(response, [200])
      // Declaration order (PD-328): a `PUT /devices/:id` declared before this literal route
      // would have answered a 404 naming a device called «alert-rules». The RULES shape is the
      // proof that it did not.
      expect(response.status, response.text).toBe(200)
      const body = response.body as DeviceAlertRuleListResponse
      expect(Object.keys(body).toSorted()).toEqual(['rows', 'total_row_count', 'totals'])
      expect(body.totals.devices_uncovered).toBe(0)
      expect(body.totals.enabled).toBe(3)
      expect(body.total_row_count, 'three named + the omitted one, disabled, still present').toBe(4)

      const dflt = rowBy(body, null)
      expect(dflt?.id, 'an UPSERT keeps the row id (UNIQUE NULLS NOT DISTINCT, 0304:149)').toBe(RULE_DEFAULT_ID)
      expect(dflt).toMatchObject({ silent_hours: 8, enabled: true, escalates_to_role_name_ar: 'مدير المشروع', device_count: 1 }) // B1 only — C1 now has C's rule
      const a = rowBy(body, world.siteA)
      expect(a?.id).toBe(RULE_A_ID)
      expect(a).toMatchObject({ silent_hours: 12, escalates_to_role_id: world.hrRoleId, escalates_to_role_name_ar: 'الموارد البشرية', enabled: true, device_count: 2 })
      const c = rowBy(body, world.siteC)
      expect(c).toMatchObject({ site_name_ar: SITE_C_NAME_AR, silent_hours: 4, escalates_to_role_id: null, escalates_to_role_name_ar: null, enabled: true, device_count: 1 })
      expect(c?.created_at).toMatch(INSTANT)
      const b = rowBy(body, world.siteB)
      expect(b?.id, 'the omitted rule is DISABLED, never deleted — INV-10, 0304:236-240').toBe(RULE_B_ID)
      expect(b).toMatchObject({ enabled: false, silent_hours: 3, escalates_to_role_name_ar: 'مدير المشروع', device_count: 0 })
      expect(body.rows.map((row) => row.id), 'order after the write: default, C «الحفر», B «بوابة الشرق», A «موقع …»').toEqual([
        RULE_DEFAULT_ID,
        c?.id,
        RULE_B_ID,
        RULE_A_ID,
      ])

      // The table agrees with the answer.
      const image = await tableImage()
      expect(image, 'one row created, none deleted').toHaveLength(countBefore + 1)
      expect(image.find((row) => row.id === RULE_B_ID)?.enabled).toBe(false)
      expect(image.find((row) => row.id === RULE_DEFAULT_ID)?.silent_hours).toBe(8)

      // ONE audit event for the whole write, with the rows before and after (PD-330).
      const audit = await auditRowsFor(userAccountId)
      expect(audit, 'one bulk write, one audit_event — travel-matrix-symmetric.spec.ts:350-353').toHaveLength(1)
      expect(audit[0]).toMatchObject({ entity_type: 'device_alert_rule', action: 'update' })
      const before = JSON.stringify(audit[0]?.before ?? null)
      const after = JSON.stringify(audit[0]?.after ?? null)
      expect(before, '`before` carries B\'s rule while it was still enabled').toContain(RULE_B_ID)
      expect(after, '`after` carries the new C rule').toContain(c?.id ?? '__missing__')
      const beforeB = (JSON.parse(before) as unknown[]).flat().find((row) => (row as RuleImage).id === RULE_B_ID) as RuleImage | undefined
      const afterB = (JSON.parse(after) as unknown[]).flat().find((row) => (row as RuleImage).id === RULE_B_ID) as RuleImage | undefined
      expect(beforeB?.enabled, 'before: enabled').toBe(true)
      expect(afterB?.enabled, 'after: disabled').toBe(false)
      // Both arrays in the GET's own order (review A, finding 5): a reader diffing them
      // positionally must not see phantom changes. Before the PUT the world holds three rules —
      // default, B «بوابة الشرق», A «موقع 0001» — and after it four, in the response's order.
      const beforeIds = (JSON.parse(before) as RuleImage[]).map((row) => row.id)
      const afterIds = (JSON.parse(after) as RuleImage[]).map((row) => row.id)
      expect(beforeIds, 'before: the GET order (default, B, A), never ORDER BY id').toEqual([RULE_DEFAULT_ID, RULE_B_ID, RULE_A_ID])
      expect(afterIds, 'after: the response order').toEqual(body.rows.map((row) => row.id))
    })

    it('a PUT that names ONLY a site rule DISABLES the entity default it omits (PD-330: absent = disabled — `NULL = ANY(non-empty array)` is NULL, not false), leaves it present, and recomputes coverage over the one rule left', async () => {
      const world = await seedWorld()
      const countBefore = (await tableImage()).length
      const { agent } = await app.asStaff()

      const response = await agent.put('/api/devices/alert-rules').send({
        rules: [{ site_id: world.siteB, silent_hours: 3, escalates_to_role_id: world.opsRoleId }],
      })
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as DeviceAlertRuleListResponse
      expect(body.total_row_count, 'nothing deleted').toBe(3)
      expect(rowBy(body, null), 'the OMITTED default is disabled — the NULL-scope row is the one a naive predicate misses').toMatchObject({
        id: RULE_DEFAULT_ID,
        enabled: false,
        device_count: 0,
      })
      expect(rowBy(body, world.siteA)).toMatchObject({ id: RULE_A_ID, enabled: false, device_count: 0 })
      expect(rowBy(body, world.siteB)).toMatchObject({ id: RULE_B_ID, enabled: true, silent_hours: 3, device_count: 1 })
      // A1, A2 and C1 now resolve to nothing; B1 to B's rule.
      expect(body.totals).toEqual({ enabled: 1, devices_uncovered: 3 })

      const image = await tableImage()
      expect(image).toHaveLength(countBefore)
      expect(image.find((row) => row.id === RULE_DEFAULT_ID)?.enabled, 'the table agrees: the default is disabled').toBe(false)
      expect(image.find((row) => row.id === RULE_A_ID)?.enabled).toBe(false)
      expect(image.find((row) => row.id === RULE_B_ID)?.enabled).toBe(true)
    })

    it('the same PUT under the same Idempotency-Key twice answers the stored body and produces ONE audit event (CONVENTIONS §4; idempotency.interceptor.ts)', async () => {
      const world = await seedWorld()
      const { agent, userAccountId } = await app.asStaff()
      const key = 'p3-t31-alert-rules-idem-1'
      const payload = { rules: [{ site_id: null, silent_hours: 9, escalates_to_role_id: world.opsRoleId }] }

      const first = await agent.put('/api/devices/alert-rules').set('Idempotency-Key', key).send(payload)
      assertSanity(first, [200])
      const second = await agent.put('/api/devices/alert-rules').set('Idempotency-Key', key).send(payload)
      expect(second.status, second.text).toBe(200)
      expect(second.body, 'the STORED response, byte for byte').toEqual(first.body)
      expect(await auditRowsFor(userAccountId), 'one side effect').toHaveLength(1)

      // Same key, different body → 422 IdempotencyKeyConflict (the interceptor's own rule).
      const conflict = await agent
        .put('/api/devices/alert-rules')
        .set('Idempotency-Key', key)
        .send({ rules: [{ site_id: null, silent_hours: 10 }] })
      expect(conflict.status, conflict.text).toBe(422)
      expect((conflict.body as ErrorEnvelope).code).toBe('IdempotencyKeyConflict')
    })

    it('a site in the SECOND entity is 404 in the envelope and NOTHING is written; an unknown escalates_to_role_id is 422 on rules[i].escalates_to_role_id and NOTHING is written', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()
        const foreignSite = await seedSiteGeoFixture({ code: 'T31RX', clientId: undefined, nameAr: 'موقع أجنبي', legalEntityId: second.id })
        const before = await digest()
        const { agent, userAccountId } = await app.asStaff()

        // POSITIVE CONTROL: entity 1's own site is accepted (the refusal below is about the
        // ENTITY, not about a body naming a site).
        const control = await agent.put('/api/devices/alert-rules').send({
          rules: [{ site_id: null, silent_hours: 6, escalates_to_role_id: world.opsRoleId }, { site_id: world.siteC, silent_hours: 5 }],
        })
        assertSanity(control, [200])
        const afterControl = await digest()

        const foreign = await agent.put('/api/devices/alert-rules').send({
          rules: [{ site_id: null, silent_hours: 6 }, { site_id: foreignSite.id, silent_hours: 5 }],
        })
        expect(foreign.status, `a foreign site reads like a missing one — got ${foreign.status} (${foreign.text})`).toBe(404)
        expect((foreign.body as ErrorEnvelope).code).toBe('NotFoundException')
        expect((foreign.body as ErrorEnvelope).message_en).toMatch(/does not exist/)
        expect(await digest(), 'nothing written on the 404').toBe(afterControl)

        const unknownRole = await agent.put('/api/devices/alert-rules').send({
          rules: [{ site_id: null, silent_hours: 6 }, { site_id: world.siteA, silent_hours: 7, escalates_to_role_id: 'ROLE-THAT-DOES-NOT-EXIST' }],
        })
        expect(unknownRole.status, unknownRole.text).toBe(422)
        const envelope = unknownRole.body as ErrorEnvelope
        expect(envelope.code).toBe('ValidationFailed')
        const fields = (envelope.details?.fields ?? []) as { path: unknown }[]
        expect(JSON.stringify(fields[0]?.path), 'the field the caller must fix').toMatch(/rules.*1.*escalates_to_role_id/)
        expect(await digest(), 'nothing written on the 422').toBe(afterControl)

        expect(before).not.toBe(afterControl) // the control DID write — the digest is live
        expect((await auditRowsFor(userAccountId)), 'only the control audited').toHaveLength(1)
      } finally {
        await ownerPool().query('DELETE FROM device_alert_rule WHERE legal_entity_id <> default_legal_entity_id()')
        await second?.cleanup()
      }
    })

    it('the schema refuses two rules for one scope (device.ts:438-455), an empty set, and silent_hours outside 1..168 — 422 before any lookup', async () => {
      const world = await seedWorld()
      const before = await digest()
      const { agent } = await app.asStaff()
      const bodies: Record<string, unknown>[] = [
        { rules: [{ site_id: null, silent_hours: 6 }, { site_id: null, silent_hours: 7 }] },
        { rules: [{ site_id: world.siteA, silent_hours: 6 }, { site_id: world.siteA, silent_hours: 7 }] },
        { rules: [] },
        { rules: [{ site_id: null, silent_hours: 0 }] },
        { rules: [{ site_id: null, silent_hours: 169 }] },
        { rules: [{ site_id: null, silent_hours: 6, extra: true }] },
      ]
      for (const body of bodies) {
        const response = await agent.put('/api/devices/alert-rules').send(body)
        assertSanity(response, [422])
        expect((response.body as ErrorEnvelope).code, JSON.stringify(body)).toBe('ValidationFailed')
      }
      expect(await digest(), 'six refusals, zero writes').toBe(before)
    })
  })

  describe('the guard (PD-328)', () => {
    it('GET: device_health.read alone 200, device.manage alone 200, import.run alone 403; PUT: device_health.read alone 403, device.manage alone 200', async () => {
      const world = await seedWorld()
      const reader = await app.asStaffWith(['attendance.device_health.read'])
      const readerGet = await reader.agent.get('/api/devices/alert-rules')
      expect(readerGet.status, readerGet.text).toBe(200)
      expect((readerGet.body as DeviceAlertRuleListResponse).total_row_count).toBe(3)
      const readerPut = await reader.agent
        .put('/api/devices/alert-rules')
        .send({ rules: [{ site_id: null, silent_hours: 6, escalates_to_role_id: world.opsRoleId }] })
      expect(readerPut.status, 'a reader never edits the rules').toBe(403)

      const manager = await app.asStaffWith(['attendance.device.manage'])
      const managerGet = await manager.agent.get('/api/devices/alert-rules')
      expect(managerGet.status, managerGet.text).toBe(200)
      const managerPut = await manager.agent
        .put('/api/devices/alert-rules')
        .send({ rules: [{ site_id: null, silent_hours: 6, escalates_to_role_id: world.opsRoleId }] })
      expect(managerPut.status, managerPut.text).toBe(200)

      const importer = await app.asStaffWith(['attendance.import.run'])
      const importerGet = await importer.agent.get('/api/devices/alert-rules')
      expect(importerGet.status, 'T-5\'s picker code opens the registry list (PD-316), never the rules').toBe(403)
    })
  })

  describe('tenancy (ORCHESTRATION §2.5 A)', () => {
    it('a second-entity session lists an EMPTY set with zero totals after entity 1\'s positive control, and its own PUT creates entity 2\'s default without touching entity 1\'s rows', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()

        const own = await app.asStaff()
        const control = await own.agent.get('/api/devices/alert-rules')
        assertSanity(control, [200])
        expect((control.body as DeviceAlertRuleListResponse).total_row_count).toBe(3)
        const before = await digest()

        const foreign = await app.asStaffOf(second.id)
        const empty = await foreign.agent.get('/api/devices/alert-rules')
        assertSanity(empty, [200])
        expect((empty.body as DeviceAlertRuleListResponse).rows).toEqual([])
        expect((empty.body as DeviceAlertRuleListResponse).total_row_count).toBe(0)
        expect((empty.body as DeviceAlertRuleListResponse).totals).toEqual({ enabled: 0, devices_uncovered: 0 })

        const put = await foreign.agent.put('/api/devices/alert-rules').send({
          rules: [{ site_id: null, silent_hours: 24, escalates_to_role_id: world.opsRoleId }],
        })
        assertSanity(put, [200])
        const putBody = put.body as DeviceAlertRuleListResponse
        expect(putBody.total_row_count, "entity 2 sees only its own new default").toBe(1)
        expect(putBody.rows[0]).toMatchObject({ site_id: null, silent_hours: 24, legal_entity_id: second.id, device_count: 0 })

        const { rows } = await ownerPool().query<{ n: string }>(
          'SELECT count(*)::text AS n FROM device_alert_rule WHERE legal_entity_id = default_legal_entity_id()',
        )
        expect(Number(rows[0]?.n), "entity 1's three rows are untouched").toBe(3)
        const stillOwn = await own.agent.get('/api/devices/alert-rules')
        expect((stillOwn.body as DeviceAlertRuleListResponse).total_row_count).toBe(3)
        const { rows: ownImage } = await ownerPool().query<RuleImage>(
          'SELECT id, site_id, silent_hours, escalates_to_role_id, enabled FROM device_alert_rule WHERE legal_entity_id = default_legal_entity_id() ORDER BY id',
        )
        expect(createHash('sha256').update(JSON.stringify(ownImage)).digest('hex'), "entity 1's rows byte-for-byte").toBe(before)
      } finally {
        // `device_alert_rule.legal_entity_id REFERENCES legal_entity` with no ON DELETE, and the
        // entity row is the one table truncation never empties — remove entity 2's rows FIRST
        // (owner-privileged; the app role has no DELETE) so `cleanup()` can drop the entity.
        await ownerPool().query('DELETE FROM device_alert_rule WHERE legal_entity_id <> default_legal_entity_id()')
        await second?.cleanup()
      }
    })
  })

  describe('scope (review A, finding 3: the rows are scoped(); the counts must be too)', () => {
    it('a permitted session with NO legal-entity data scope lists nothing AND counts nothing — devices_uncovered 0, never the principal entity\'s real devices behind an empty list', async () => {
      await seedWorld()
      // `seedUser` with a permitted role and NO scopes → `scoped()` fails closed to `WHERE FALSE`
      // for the rows; the counts must follow the same scope, not `principal.legalEntityId`.
      const user = await seedUser({
        login: 't31-rules-scopeless',
        status: 'active',
        roles: [{ code: 't31_rules_scopeless_role', permissions: ['attendance.device.manage'] }],
        scopes: [],
      })
      const agent = await app.as(user.id)
      const response = await agent.get('/api/devices/alert-rules')
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as DeviceAlertRuleListResponse
      expect(body.rows).toEqual([])
      expect(body.total_row_count).toBe(0)
      expect(body.totals, 'an empty list carries no count leaked across the scope boundary').toEqual({ enabled: 0, devices_uncovered: 0 })
    })
  })

  describe('sanity — the read-time columns are not stored (ORCHESTRATION §2.5 A «reaches the writer»)', () => {
    it('device_count, devices_uncovered and site_name_ar are not columns of device_alert_rule; the subject columns are', async () => {
      const { rows } = await ownerPool().query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'device_alert_rule'`,
      )
      const columns = new Set(rows.map((row) => row.column_name))
      for (const derived of ['device_count', 'devices_uncovered', 'site_name_ar', 'enabled_count']) {
        expect(columns.has(derived), `${derived} must be computed by the route`).toBe(false)
      }
      for (const subject of ['id', 'legal_entity_id', 'site_id', 'silent_hours', 'escalates_to_role_id', 'enabled', 'created_at']) {
        expect(columns.has(subject), `${subject} is the fixture's`).toBe(true)
      }
    })
  })
})
