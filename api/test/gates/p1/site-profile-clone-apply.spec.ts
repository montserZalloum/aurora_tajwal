import { DOMAIN_ERROR_CODES, type ErrorEnvelope } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { seedId } from '../../../db/seed/ids.js'
import { siteId } from '../../../db/seed/p1/keys.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * A-11 (E2E-R02-001) — «استنساخ» posts to `POST /site-profiles/{id}/clone`, which the
 * API never routed, so the UI's write returned 404 and created nothing. This file is
 * the gate for the missing route and for the profile-onto-an-EXISTING-site path A-2
 * could not reach: `site.profile_id` was only ever set at site CREATE, so a site that
 * already existed (Run 02's ATR) could never be given a profile.
 *
 * Clone is guardrail 4 (PRD §4.4): pick the nearest ready-made profile and adjust,
 * never fill forty fields from blank. It copies every rule of the source into a NEW
 * draft `rule_set` (a site_profile is a rule_set, spec §1.4) in the caller's legal
 * entity, writes a new catalogue row pointing at it, records where it came from, and
 * audits the act.
 *
 * Apply is the phase-1 semantic (`site-profile.apply.ts`, PD-32): the profile's rules
 * are copied into a successor DRAFT of the ACTIVE system set, retargeted onto the real
 * site, and the call stops — activation stays on A-9's own path with PD-572's
 * open-period bound. This file also asserts `site.profile_id` is pointed at the
 * profile, the half an existing site (Run 02's ATR) was missing.
 *
 * Red before the fix: the clone route does not exist (404), and applying never moves
 * `site.profile_id`.
 */

const REASON = 'تهيئة موقع العطارات من نموذج الصيانة الجاهز'

type ProfileRow = {
  id: string
  name_ar: string
  description: string | null
  rule_set_id: string
  cloned_from_id: string | null
}

function envelopeOf(response: { body: unknown; text: string }): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

async function profileBySeedKey(seedKey: string): Promise<ProfileRow> {
  const id = seedId('site_profile', seedKey)
  const { rows } = await ownerPool().query<ProfileRow>(
    `SELECT id, name_ar, description, rule_set_id, cloned_from_id
       FROM site_profile WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`site_profile seed key ${seedKey} is not seeded`)
  return row
}

async function siteBySeedKey(seedKey: string): Promise<{ id: string; profile_id: string | null }> {
  const { rows } = await ownerPool().query<{ id: string; profile_id: string | null }>(
    'SELECT id, profile_id FROM site WHERE id = $1',
    [siteId(seedKey)],
  )
  const row = rows[0]
  if (!row) throw new Error(`site seed key ${seedKey} is not seeded`)
  return row
}

async function countForksOf(ruleSetId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM rule_set WHERE forked_from_id = $1',
    [ruleSetId],
  )
  return Number(rows[0]?.count ?? '0')
}

describe('P1 gate · A-11 clone and apply-to-an-existing-site (E2E-R02-001)', () => {
  let app: TestApp
  let agent: Agent
  let maint: ProfileRow
  let atr: { id: string; profile_id: string | null }

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await seedThrough('p1')
    const staff = await app.asStaff()
    agent = staff.agent
    maint = await profileBySeedKey('MAINT')
    atr = await siteBySeedKey('ATR')
  })

  describe('clone a seeded profile', () => {
    it('a. creates a new DRAFT catalogue row with every parameter copied, audited, and visible after reload', async () => {
      const response = await agent.post(`/api/site-profiles/${maint.id}/clone`).send({
        name_ar: 'ATR-MAINT — صيانة العطارات شهري',
        description: 'نسخة مرجعية لموقع العطارات',
      })

      expect(response.status, response.text).toBe(201)
      const created = response.body as ProfileRow
      expect(created.id, 'the server mints the new id').toBeTruthy()
      expect(created.id).not.toBe(maint.id)
      expect(created).not.toHaveProperty('code')
      expect(created.name_ar).toBe('ATR-MAINT — صيانة العطارات شهري')
      expect(created.description).toBe('نسخة مرجعية لموقع العطارات')
      expect(created.cloned_from_id, 'provenance is the source catalogue row').toBe(maint.id)
      expect(created.rule_set_id, 'a clone is its own rule set').not.toBe(maint.rule_set_id)

      const setState = await ownerPool().query<{ status: string; kind: string }>(
        'SELECT status, kind FROM rule_set WHERE id = $1',
        [created.rule_set_id],
      )
      expect(setState.rows[0]).toEqual({ status: 'draft', kind: 'site_profile' })

      const counts = await ownerPool().query<{ source: string; clone: string }>(
        `SELECT
           (SELECT count(*)::text FROM rule WHERE rule_set_id = $1 AND archived_at IS NULL) AS source,
           (SELECT count(*)::text FROM rule WHERE rule_set_id = $2 AND archived_at IS NULL) AS clone`,
        [maint.rule_set_id, created.rule_set_id],
      )
      expect(Number(counts.rows[0]?.clone)).toBe(Number(counts.rows[0]?.source))
      expect(Number(counts.rows[0]?.clone)).toBeGreaterThan(0)

      const targeting = await ownerPool().query<{ targeting: unknown }>(
        'SELECT targeting FROM rule WHERE rule_set_id = $1 LIMIT 1',
        [created.rule_set_id],
      )
      expect(
        JSON.stringify(targeting.rows[0]?.targeting),
        'the copied rule still targets the profile placeholder, not a real site',
      ).toContain('$PROFILE')

      const reload = await agent.get('/api/site-profiles?page=1&limit=200')
      expect(reload.status, reload.text).toBe(200)
      expect(
        (reload.body.rows as ProfileRow[]).map((row) => row.id),
        'the clone shows after reload',
      ).toContain(created.id)

      const audit = await ownerPool().query<{ actor_id: string | null }>(
        `SELECT actor_id FROM audit_event
          WHERE entity_type = 'site_profile' AND entity_id = $1 AND action IN ('create', 'clone')`,
        [created.id],
      )
      expect(audit.rows.length, 'the clone is audited').toBeGreaterThan(0)
    })

    it('b. a clone of MAINT keeps the source parameters byte-for-byte', async () => {
      const created = (
        await agent.post(`/api/site-profiles/${maint.id}/clone`).send({ name_ar: 'نسخة الصيانة' })
      ).body as ProfileRow

      const { rows } = await ownerPool().query<{ kind: string; parameters: unknown; template_id: string }>(
        `SELECT kind, parameters, template_id FROM rule WHERE rule_set_id = $1 ORDER BY kind`,
        [created.rule_set_id],
      )
      const source = await ownerPool().query<{ kind: string; parameters: unknown; template_id: string }>(
        `SELECT kind, parameters, template_id FROM rule WHERE rule_set_id = $1 ORDER BY kind`,
        [maint.rule_set_id],
      )
      expect(rows).toEqual(source.rows)
    })

    it('c. a missing Arabic name is refused 422 on the name_ar field', async () => {
      const response = await agent.post(`/api/site-profiles/${maint.id}/clone`).send({})
      expect(response.status, response.text).toBe(422)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect(
        ((envelope.details?.['fields'] ?? []) as Array<{ path: string }>).map((f) => f.path),
      ).toContain('name_ar')
    })

    it('d. cloning onto a live profile name returns a handled 409', async () => {
      const response = await agent.post(`/api/site-profiles/${maint.id}/clone`).send({ name_ar: maint.name_ar })
      expect(response.status, response.text).toBe(409)
      const envelope = envelopeOf(response)
      expect(envelope.code).toBe(DOMAIN_ERROR_CODES.SiteProfileNameExists)
      expect(envelope.message_ar).toContain(maint.name_ar)
    })

    it('d. a profile in another legal entity is refused 404, and nothing is created', async () => {
      const foreign = await seedSecondLegalEntity()
      const ruleSetId = `RS-FOREIGN-${foreign.id}`
      const profileId = `SP-FOREIGN-${foreign.id}`
      try {
        await ownerPool().query(
          `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
           VALUES ($1, $2, 'Foreign profile', 'site_profile', 'draft', 1, 'seed')`,
          [ruleSetId, foreign.id],
        )
        await ownerPool().query(
          `INSERT INTO site_profile (id, legal_entity_id, name_ar, rule_set_id)
           VALUES ($1, $2, 'بروفايل كيان آخر', $3)`,
          [profileId, foreign.id, ruleSetId],
        )

        const before = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM site_profile')
        const response = await agent.post(`/api/site-profiles/${profileId}/clone`).send({ name_ar: 'ممنوع' })
        expect(response.status, response.text).toBe(404)
        const after = await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM site_profile')
        expect(after.rows[0]?.count, 'a refused clone writes nothing').toBe(before.rows[0]?.count)
      } finally {
        await ownerPool().query('DELETE FROM site_profile WHERE id = $1', [profileId])
        await ownerPool().query('DELETE FROM rule_set WHERE id = $1', [ruleSetId])
        await foreign.cleanup()
      }
    })
  })

  describe('apply a profile to an existing site', () => {
    it('e. points site.profile_id at the profile, writes a retargeted draft, and audits the apply', async () => {
      const system = await ownerPool().query<{ id: string }>(
        `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
      )
      const activeSystemId = system.rows[0]?.id ?? ''

      const response = await agent
        .post(`/api/site-profiles/${maint.id}/apply`)
        .send({ site_id: atr.id, reason: REASON })

      expect(response.status, response.text).toBe(201)
      const applied = response.body as { rule_set_id: string; site_id: string; retargeted_rule_count: number }
      expect(applied.site_id).toBe(atr.id)
      expect(applied.retargeted_rule_count).toBeGreaterThan(0)

      const movedSite = await siteBySeedKey('ATR')
      expect(movedSite.profile_id, 'an existing site now carries the profile').toBe(maint.id)

      const draft = await ownerPool().query<{ status: string; kind: string; forked_from_id: string | null }>(
        'SELECT status, kind, forked_from_id FROM rule_set WHERE id = $1',
        [applied.rule_set_id],
      )
      expect(draft.rows[0]).toEqual({ status: 'draft', kind: 'system', forked_from_id: activeSystemId })

      const audit = await ownerPool().query<{ actor_id: string | null; reason: string | null }>(
        `SELECT actor_id, reason FROM audit_event WHERE action = 'apply'`,
      )
      expect(audit.rows, 'one apply, one audit event').toHaveLength(1)
      expect(audit.rows[0]?.reason).toBe(REASON)
    })

    it('f. a missing reason is refused 422 ReasonRequired and leaves no draft', async () => {
      const active = await ownerPool().query<{ id: string }>(
        `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
      )
      const activeSystemId = active.rows[0]?.id ?? ''
      const before = await countForksOf(activeSystemId)

      const response = await agent
        .post(`/api/site-profiles/${maint.id}/apply`)
        .send({ site_id: atr.id, reason: '   ' })

      expect(response.status, response.text).toBe(422)
      expect(envelopeOf(response).code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
      expect(await countForksOf(activeSystemId), 'a refused apply leaves no half-built draft').toBe(before)
      expect((await siteBySeedKey('ATR')).profile_id, 'nothing moved').toBe(atr.profile_id)
    })

    it('g. an unknown site is refused 404 and leaves no draft', async () => {
      const active = await ownerPool().query<{ id: string }>(
        `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
      )
      const activeSystemId = active.rows[0]?.id ?? ''
      const before = await countForksOf(activeSystemId)

      const response = await agent
        .post(`/api/site-profiles/${maint.id}/apply`)
        .send({ site_id: 'STE-NOT-A-SITE', reason: REASON })

      expect(response.status, response.text).toBe(404)
      expect(await countForksOf(activeSystemId), 'a refused apply leaves no half-built draft').toBe(before)
    })

    it('h. a site in another legal entity is refused 404', async () => {
      const foreign = await seedSecondLegalEntity()
      try {
        await ownerPool().query(
          `INSERT INTO client (id, legal_entity_id, name_ar)
             VALUES ($1, $2, 'عميل خارجي')`,
          [`CLI-FOREIGN-${foreign.id}`, foreign.id],
        )
        await ownerPool().query(
          `INSERT INTO site (id, legal_entity_id, client_id, name_ar)
             VALUES ($1, $2, $3, 'موقع خارجي')`,
          [`STE-FOREIGN-${foreign.id}`, foreign.id, `CLI-FOREIGN-${foreign.id}`],
        )

        const response = await agent
          .post(`/api/site-profiles/${maint.id}/apply`)
          .send({ site_id: `STE-FOREIGN-${foreign.id}`, reason: REASON })
        expect(response.status, response.text).toBe(404)
      } finally {
        await ownerPool().query('DELETE FROM site WHERE id = $1', [`STE-FOREIGN-${foreign.id}`])
        await ownerPool().query('DELETE FROM client WHERE id = $1', [`CLI-FOREIGN-${foreign.id}`])
        await foreign.cleanup()
      }
    })

    it('i. an empty site_id is refused 422 ValidationFailed', async () => {
      const response = await agent
        .post(`/api/site-profiles/${maint.id}/apply`)
        .send({ site_id: '', reason: REASON })
      expect(response.status, response.text).toBe(422)
      expect(envelopeOf(response).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    })
  })

  describe('authorisation', () => {
    it('a read-only holder of rules.site_profile.read may neither clone nor apply', async () => {
      // matrix.ts: both clone and apply are authoring acts (they open a draft), held by
      // payroll_accountant — never by a role that may only READ the catalogue.
      const { agent: reader } = await app.asStaffWith(['rules.site_profile.read'])

      const clone = await reader.post(`/api/site-profiles/${maint.id}/clone`).send({ name_ar: 'ممنوع' })
      expect(clone.status, clone.text).toBe(403)
      expect(envelopeOf(clone).code).toBe('PermissionDenied')

      const apply = await reader
        .post(`/api/site-profiles/${maint.id}/apply`)
        .send({ site_id: atr.id, reason: REASON })
      expect(apply.status, apply.text).toBe(403)
      expect(envelopeOf(apply).code).toBe('PermissionDenied')
    })
  })
})
