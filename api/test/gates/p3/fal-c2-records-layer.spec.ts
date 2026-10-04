import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  gracePolicyParameters,
  roundingParameters,
} from '@tajwal/contracts'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createAlertsService,
  createAttributionService,
  createPayableService,
} from '../../../src/operations/attendance/index.js'
import { appPool } from '../../../src/platform/db/pool.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, target, type RuleSpec } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedSiteGeoFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceAdjustmentFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { seedSecondLegalEntity, type SecondLegalEntity } from '../../support/app.js'

/**
 * P3-FAL-C3's "C2 carried list" (STATUS.md's sub-wave C record: *negative fold, disabled
 * rule, the 23:00 wrap, two-entity attribution/alerts, the three-record geographic day,
 * one-record `insufficient_records`*) — the assertions the C2 review of P3-T08 proved
 * nothing in the tree makes, written the day after the fixes landed (`e09c09e`), so every
 * case below is GREEN on the tree and exists to go RED under one mutation each (ORCHESTRATION
 * §2.5 B). Plus PD-276, the owner's own ruling of 7 Sep 2026, which closes PD-197's
 * "nothing tests it".
 *
 * Same shape as `t08-falsifiers.spec.ts`: direct calls to `createPayableService()`,
 * `createAlertsService()`, `createAttributionService()` through the barrel — none of the
 * three has an HTTP surface (`spec.md` §4), so no `createTestApp()` and no by-id tenancy
 * probe; the two-entity cases below ARE this file's tenancy half, at the layer the reads
 * live in.
 *
 * PINS, ALL SOURCED:
 *   · PD-229 — `PayableWentNegative`, 409, refused BEFORE the recompute GUC is set; never
 *     clamped. `details` names the record, `rounded_seconds`, `running_seconds` and the
 *     crossing adjustment (M2/F12 in the C2 synthesis).
 *   · `common.ts`'s `templateEnabled` (M3/F9) — "every template can be switched off without
 *     deleting the rule that carries it"; `payable.service.ts`'s `resolveOrNull` is the one
 *     choke point that must read it, for BOTH kinds.
 *   · PD-235 — the grace predicate branches on the WRAP of `start + grace`, returns false at
 *     `graceMinutes = 0`; S1/F10 — `>=` at the window start (`spec.md:358`, PD-202's `≤`).
 *     The 23:00 window is `packages/seed-data/src/roster.ts:21`'s SH-N8 shape, built here by
 *     re-pointing the cover's own 8 h shift (window length must equal `nominal_seconds`,
 *     `0200:122-125`, and 23:00→07:00 is 8 h).
 *   · PD-231 — `personDay()`/`geographic()` take the entity as a PARAMETER; every read
 *     carries it; `contributions[]` is `ORDER BY employment_contract_id`.
 *   · PD-232 / M6 — attribution's open-queue-item re-read is entity-scoped: a foreign
 *     entity's open item with the SAME subject is never handed back as this entity's.
 *   · PD-228 — `insufficient_records`, `site_b_id: null`, never a throw. PD-236 — the day's
 *     first implausible CONSECUTIVE pair wins, so a same-site pair first does not hide it.
 *   · PD-276 (PD-197) — a `rejected` record COUNTS toward the 16 h / 24 h person-day sum.
 *   · `0302:130-133`'s partial UNIQUE is `(kind, subject_key)` with NO entity column
 *     (P3-FIX-08, not landed): every two-entity case below that raises a queue item keeps the
 *     two entities on DIFFERENT subjects (a different entry date), or reads the suppression
 *     honestly (the M6 case) — this file does not assert FIX-08's behaviour either way.
 *
 * FIXTURE DISCIPLINE (§2.5 A): every record's `payable_seconds` the payable layer is expected
 * to WRITE is left at the fixture default 0; records the alert detectors READ carry the
 * number the case is about (the column is the detector's input, PD-197). Second-entity rows
 * are built through `seedSecondLegalEntity()` (`test/support/app.ts`, P3-T29's fixture) and
 * moved with an owner-pool `UPDATE … SET legal_entity_id`, the way `asStaffOf()` itself does
 * for `user_account`, because no p1/p3 fixture takes an entity option for a contract, a
 * record or a queue item.
 */

const PERIOD = '2026-08'
const HOUR = 3_600

/** ISO-instant arithmetic, this file's own (CONVENTIONS §5). */
function addSeconds(instant: string, seconds: number): string {
  return new Date(new Date(instant).getTime() + seconds * 1000).toISOString()
}

function roundingRule(parameters: Record<string, unknown>): RuleSpec {
  return {
    kind: 'rounding',
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    scopeLevel: 0,
    templateId: templateId('rounding'),
    parameters: roundingParameters.parse(parameters),
  }
}

function graceRule(parameters: Record<string, unknown>): RuleSpec {
  return {
    kind: 'grace_policy',
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    scopeLevel: 0,
    templateId: templateId('grace_policy'),
    parameters: gracePolicyParameters.parse(parameters),
  }
}

/** PD-138: a fresh minimal `system` set — `t08-falsifiers.spec.ts`'s own shape. */
async function activateRules(rules: RuleSpec[]): Promise<void> {
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({ rules })
  await activateSeededRuleSet(id)
}

/** PD-137: roster cover first, or every payable second is withheld. Returns the cover's own
 *  shift so a case can re-point its window. */
async function seedCoveredContract(): Promise<{
  contractId: string
  departmentId: string
  shiftTypeId: string
}> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error('fal-c2 fixture: seedContractFixture returned a NULL departmentId — a fixture error')
  }
  const cover = await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  return { contractId: contract.id, departmentId: contract.departmentId, shiftTypeId: cover.shiftTypeId }
}

/** SH-N8's shape on the cover's own 8 h shift: 23:00 → 07:00, crossing midnight. The window
 *  length still equals `nominal_seconds` (`shift_type_nominal_matches_window`, `0200:122-125`),
 *  so the row does not lie; `shift_type_crosses_midnight_agrees` (`0200:118-119`) is satisfied
 *  by setting the flag with the window. */
async function makeNightShift(shiftTypeId: string): Promise<void> {
  const { rowCount } = await ownerPool().query(
    `UPDATE shift_type SET window_start = '23:00', window_end = '07:00', crosses_midnight = true
      WHERE id = $1`,
    [shiftTypeId],
  )
  if (rowCount !== 1) throw new Error(`fal-c2 fixture: no shift_type ${shiftTypeId} to re-point`)
}

async function graceRowsFor(recordId: string): Promise<Array<{ rule_id: string | null }>> {
  const { rows } = await ownerPool().query<{ rule_id: string | null }>(
    `SELECT rule_id FROM attendance_adjustment WHERE attendance_record_id = $1 AND kind = 'grace'`,
    [recordId],
  )
  return rows
}

async function payableSecondsOf(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ payable_seconds: number }>(
    'SELECT payable_seconds FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return rows[0]?.payable_seconds ?? -1
}

async function queueItemEntity(itemId: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM review_queue_item WHERE id = $1',
    [itemId],
  )
  return rows[0]?.legal_entity_id
}

async function moveContractToEntity(contractId: string, legalEntityId: string): Promise<void> {
  const { rowCount } = await ownerPool().query(
    'UPDATE employment_contract SET legal_entity_id = $2 WHERE id = $1',
    [contractId, legalEntityId],
  )
  if (rowCount !== 1) throw new Error(`fal-c2 fixture: no employment_contract ${contractId} to move`)
}

async function moveRecordToEntity(recordId: string, legalEntityId: string): Promise<void> {
  // Only `legal_entity_id` moves: `attendance_payable_only_by_layer()` (0301:353-379) fires on
  // a payable_seconds CHANGE, and this touches none.
  const { rowCount } = await ownerPool().query(
    'UPDATE attendance_record SET legal_entity_id = $2 WHERE id = $1',
    [recordId, legalEntityId],
  )
  if (rowCount !== 1) throw new Error(`fal-c2 fixture: no attendance_record ${recordId} to move`)
}

async function seedTwoGeoSites(): Promise<{
  org: Awaited<ReturnType<typeof seedOrgFixture>>
  lookups: Awaited<ReturnType<typeof seedLookupsFixture>>
  shidiya: string
  attarat: string
}> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const shidiya = await seedSiteGeoFixture({ code: 'FALC2-SHIDIYA', clientId: org.clientId, lat: 29.9333, lng: 36.2333 })
  const attarat = await seedSiteGeoFixture({ code: 'FALC2-ATTARAT', clientId: org.clientId, lat: 31.25, lng: 36.4167 })
  const [a, b] = [shidiya.id, attarat.id].toSorted()
  await ownerPool().query(
    `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
     VALUES ($1, $2, 148, 'computed')`,
    [a, b],
  )
  return { org, lookups, shidiya: shidiya.id, attarat: attarat.id }
}

/** The next calendar day, so a window that crosses midnight is still a real instant. */
function nextDay(iso: string): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10)
}

/**
 * R1/R5: a `supervisor_typed` segment has to name the supervisor who accepted it, and `1150`
 * refuses it otherwise. This file seeds days straight from typed segments (all
 * TYPED) and has no HTTP app to create a session user, so it names one here — the same
 * staff-`user_account` floor every other fixture uses.
 */
async function staffAcceptorFor(contractId: string): Promise<string> {
  const { rows: ent } = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const legalEntityId = ent[0]?.legal_entity_id
  if (!legalEntityId) throw new Error(`no employment_contract ${contractId} to accept a typed segment for`)
  const { rows: existing } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE legal_entity_id = $1 AND realm = 'staff' ORDER BY created_at LIMIT 1`,
    [legalEntityId],
  )
  const found = existing[0]?.id
  if (found) return found
  const id = `FALACPT${contractId.slice(-8)}`
  await ownerPool().query(
    // `legal_entity_id` is what `insertSegments` filters on to find a default acceptor, so a
    // user without it does not satisfy the lookup.
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by, legal_entity_id)
     VALUES ($1, 'staff', $2, $2, 'active', 'fal-c2-fixture', $3)
     ON CONFLICT (id) DO NOTHING`,
    [id, `fal-c2-acceptor-${contractId.slice(-8).toLowerCase()}`, legalEntityId],
  )
  return id
}

describe('fal-c2-records-layer.spec.ts — the C2 carried falsifiers at the records layer (P3-FAL-C3; PD-229, PD-231, PD-232, PD-228, PD-235, PD-236, PD-276)', () => {
  describe('1. the negative fold is REFUSED, 409 PayableWentNegative, before the GUC is set (PD-229)', () => {
    it('a correction folding the base below zero: DomainError with the crossing adjustment named; payable_seconds untouched; the guard trigger still armed afterwards', async () => {
      const entryDate = '2026-08-11'
      const DEVICE = 8 * HOUR
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: DEVICE,
      })
      expect(record.outOfRoster, 'PD-137').toBe(false)
      expect(record.payableSeconds, 'the SUBJECT — the layer is the writer').toBe(0)

      // base 28,800 − 36,000 + 0 = −7,200. `from_seconds`/`to_seconds` are each `>= 0`
      // (0301:170-171) but nothing relates `from_seconds` to the base — PD-229's own evidence.
      const crossing = await seedAttendanceAdjustmentFixture({
        attendanceRecordId: record.id,
        kind: 'correction',
        fromSeconds: 36_000,
        toSeconds: 0,
      })

      let caught: unknown = null
      try {
        await createPayableService().payable(record.id)
      } catch (error) {
        caught = error
      }
      expect(caught, 'PD-229 — refused, never clamped to 0').toBeInstanceOf(DomainError)
      const domainError = caught as DomainError
      expect(domainError.code).toBe(DOMAIN_ERROR_CODES.PayableWentNegative)
      expect(domainError.status).toBe(409)
      expect(domainError.details).toMatchObject({
        attendance_record_id: record.id,
        entry_date: entryDate,
        rounded_seconds: DEVICE,
        running_seconds: DEVICE - 36_000,
        crossing_adjustment_id: crossing.id,
        crossing_ordinal: 1,
      })

      expect(await payableSecondsOf(record.id), 'no write on the refusal path').toBe(0)

      // The GUC was never set on this path (PD-229: "before the recompute GUC is set"), and
      // the transaction it would have lived in rolled back: the guard is still armed for the
      // app role — 23001 (PD-151), exactly as FAL-1 asserts on the success path.
      await expect(
        appPool().query('UPDATE attendance_record SET payable_seconds = 1 WHERE id = $1', [record.id]),
      ).rejects.toMatchObject({ code: '23001' })
    })
  })

  describe('2. a rule with enabled: false is no rule, at the one choke point, BOTH kinds (M3/F9, templateEnabled)', () => {
    it('rounding disabled on a nearest_half rule: no rounding applied, rule_id null, payable = device_seconds (40,920 stays 40,920)', async () => {
      await activateRules([roundingRule({ enabled: false, granularity: 'nearest_half' })])
      const entryDate = '2026-08-12'
      const DEVICE = 40_920 // c7's own figure — nearest_half would move it to 41,400
      const { contractId, departmentId } = await seedCoveredContract()
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: DEVICE,
      })
      expect(record.outOfRoster).toBe(false)

      const trace = await createPayableService().payable(record.id)
      expect(trace.rounding.applied, 'a switched-off rule applies nothing').toBe(false)
      expect(trace.rounding.rule_id, 'no rule — PD-195\'s no-op trace, not the disabled rule\'s id').toBeNull()
      expect(trace.rounding.to.seconds).toBe(DEVICE)
      expect(trace.payable_seconds.seconds).toBe(DEVICE)
      expect(await payableSecondsOf(record.id)).toBe(DEVICE)
    })

    it('grace_policy disabled: an arrival 5 minutes inside the window writes ZERO grace rows (the row could never be removed — 0301:397 grants no DELETE)', async () => {
      await activateRules([roundingRule({}), graceRule({ enabled: false })])
      const entryDate = '2026-08-13'
      const { contractId, departmentId, shiftTypeId } = await seedCoveredContract()
      const { rows } = await ownerPool().query<{ window_start: string }>(
        'SELECT window_start::text FROM shift_type WHERE id = $1',
        [shiftTypeId],
      )
      const windowStart = rows[0]?.window_start
      if (!windowStart) throw new Error('fal-c2 fixture: no shift_type window to read')
      const [hh, mm] = windowStart.split(':').map(Number) as [number, number]
      const inAt = ammanInstant(entryDate, `${String(hh).padStart(2, '0')}:${String(mm + 5).padStart(2, '0')}`)

      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: 8 * HOUR,
        segments: [{ inAt: inAt, outAt: addSeconds(inAt, 8 * HOUR), origin: 'supervisor_typed' }],
      })
      expect(record.outOfRoster).toBe(false)

      await createPayableService().payable(record.id)
      expect(await graceRowsFor(record.id), 'enabled: false — no grace row, ever').toHaveLength(0)
    })
  })

  describe('3. the 23:00 window (PD-235, S1/F10) — the wrap, the zero guard, and >= at the window start', () => {
    it('window 23:00 + grace 60 wraps past midnight: in_at 23:20 → exactly one grace row (unsatisfiable without the wrap branch)', async () => {
      await activateRules([roundingRule({}), graceRule({ lateness_grace_minutes: 60 })])
      const entryDate = '2026-08-14'
      const { contractId, departmentId, shiftTypeId } = await seedCoveredContract()
      await makeNightShift(shiftTypeId)
      const inAt = ammanInstant(entryDate, '23:20')
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: 8 * HOUR,
        segments: [{ inAt: inAt, outAt: addSeconds(inAt, 8 * HOUR), origin: 'supervisor_typed' }],
      })
      expect(record.outOfRoster, 'the cover still covers the entry date after re-pointing the shift').toBe(false)

      await createPayableService().payable(record.id)
      const grace = await graceRowsFor(record.id)
      expect(grace, 'PD-235 — 23:20 is inside [23:00, 00:00] once the wrap is read').toHaveLength(1)
      expect(grace[0]?.rule_id).not.toBeNull()
    })

    it('the same window with grace 0: zero grace rows (the zero guard — without it the wrap branch graces the whole day)', async () => {
      await activateRules([roundingRule({}), graceRule({ lateness_grace_minutes: 0 })])
      const entryDate = '2026-08-15'
      const { contractId, departmentId, shiftTypeId } = await seedCoveredContract()
      await makeNightShift(shiftTypeId)
      const inAt = ammanInstant(entryDate, '23:20')
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: 8 * HOUR,
        segments: [{ inAt: inAt, outAt: addSeconds(inAt, 8 * HOUR), origin: 'supervisor_typed' }],
      })
      expect(record.outOfRoster).toBe(false)

      await createPayableService().payable(record.id)
      expect(await graceRowsFor(record.id), 'PD-235 — graceMinutes = 0 graces nobody').toHaveLength(0)
    })

    it('an arrival EXACTLY at 23:00 with a non-wrapping grace (15 min) is graced — the >= pin (S1/F10, spec.md:358)', async () => {
      await activateRules([roundingRule({}), graceRule({ lateness_grace_minutes: 15 })])
      const entryDate = '2026-08-16'
      const { contractId, departmentId, shiftTypeId } = await seedCoveredContract()
      await makeNightShift(shiftTypeId)
      const inAt = ammanInstant(entryDate, '23:00')
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId,
        entryDate,
        deviceSeconds: 8 * HOUR,
        segments: [{ inAt: inAt, outAt: addSeconds(inAt, 8 * HOUR), origin: 'supervisor_typed' }],
      })
      expect(record.outOfRoster).toBe(false)

      await createPayableService().payable(record.id)
      expect(
        await graceRowsFor(record.id),
        'S1 — on the window start is graced; a strict > makes it indistinguishable from "no window"',
      ).toHaveLength(1)
    })
  })

  describe('two-entity cases (PD-231, PD-232) — a person with contracts in two legal entities', () => {
    let second: SecondLegalEntity

    beforeEach(async () => {
      second = await seedSecondLegalEntity()
    })

    afterAll(async () => {
      // The last test's entity-2 contract/record/site rows are still live here (no
      // truncation between a file's last test and its afterAll): clear them before the
      // entity's own cleanup DELETEs the site chain, or the FK refuses it.
      await truncateAll()
      await second?.cleanup()
    })

    /** One person: contract A in the default entity, contract B in the second — B's site
     *  is the second entity's own (`seedSiteGeoFixture`'s option), and the contract row is
     *  moved after the fact (no fixture takes an entity for a contract). */
    async function seedSplitPerson(withGeo: boolean): Promise<{
      personId: string
      departmentId: string
      entityOneId: string
      contractA: string
      contractB: string
      siteA: string
      siteB: string
    }> {
      const org = await seedOrgFixture()
      const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const person = await seedPersonFixture()
      const siteA = await seedSiteGeoFixture({
        code: 'FALC2-E1',
        clientId: org.clientId,
        ...(withGeo ? { lat: 29.9333, lng: 36.2333 } : {}),
      })
      const siteB = await seedSiteGeoFixture({
        code: 'FALC2-E2',
        clientId: org.clientId,
        legalEntityId: second.id,
        ...(withGeo ? { lat: 31.25, lng: 36.4167 } : {}),
      })
      const contractA = await seedContractFixture({
        n: 1,
        personId: person.id,
        siteId: siteA.id,
        departmentId: org.openDepartmentId,
        jobTitleId: lookups.jobTitleIds[0],
      })
      const contractB = await seedContractFixture({
        n: 2,
        personId: person.id,
        siteId: siteB.id,
        departmentId: org.openDepartmentId,
        jobTitleId: lookups.jobTitleIds[1],
      })
      await moveContractToEntity(contractB.id, second.id)
      return {
        personId: person.id,
        departmentId: org.openDepartmentId,
        entityOneId: await defaultLegalEntityId(),
        contractA: contractA.id,
        contractB: contractB.id,
        siteA: siteA.id,
        siteB: siteB.id,
      }
    }

    it('personDay(): the entity is the PARAMETER — each entity sees only its own record, and the ticket lands in the entity asked for (PD-231)', async () => {
      await seedRoles()
      await seedAttendanceRuleLayer()
      const world = await seedSplitPerson(false)
      const seventeen = Hours.fromDecimalHours('17').seconds

      // Day 1: BOTH records exist, one per entity. Only entity 1 is asked; its answer must
      // name A alone. (Asking entity 2 on the SAME subject would run into 0302:130-133's
      // entity-less partial UNIQUE — P3-FIX-08 — so entity 2 is asked on day 2 instead.)
      const day1 = '2026-08-17'
      const recordA = await seedAttendanceRecordFixture({
        employmentContractId: world.contractA,
        departmentId: world.departmentId,
        entryDate: day1,
        deviceSeconds: seventeen,
        payableSeconds: seventeen,
        // PD-673 R1/R7: one person's day is a SEQUENCE and 1151 refuses two effective segments
        // on the same minutes. Two 17 h contracts are not an overlap — they are a 34 h day laid
        // out back to back, which is what R1 makes of it. The entity-scoping this case is about
        // is untouched: entity 1 still sees A alone.
        segments: [{ inAt: ammanInstant(day1, '06:00'), outAt: ammanInstant(day1, '23:00'), origin: 'supervisor_typed' }],
      })
      const recordB1 = await seedAttendanceRecordFixture({
        employmentContractId: world.contractB,
        departmentId: world.departmentId,
        entryDate: day1,
        deviceSeconds: seventeen,
        payableSeconds: seventeen,
        segments: [{ inAt: ammanInstant(day1, '23:00'), outAt: ammanInstant(nextDay(day1), '16:00'), origin: 'supervisor_typed' }],
        acceptedBy: await staffAcceptorFor(world.contractB),
      })
      await moveRecordToEntity(recordB1.id, second.id)

      const alerts = createAlertsService()
      const entityOne = await alerts.personDay(world.personId, day1, world.entityOneId)
      expect(entityOne.map((a) => a.kind), '17 h crosses 16 h only — 34 h would also cross 24 h').toEqual([
        'over_16h_person_day',
      ])
      const alert = entityOne[0]!
      expect(alert.total_seconds.seconds, 'A alone, never A + B').toBe(seventeen)
      expect(alert.contributions.map((c) => c.attendance_record_id)).toEqual([recordA.id])
      expect(await queueItemEntity(alert.review_queue_item_id!), 'the ticket is entity 1\'s').toBe(world.entityOneId)

      // Day 2: only B (entity 2). Entity 1 sees nothing; entity 2 gets its own ticket.
      const day2 = '2026-08-18'
      const recordB2 = await seedAttendanceRecordFixture({
        employmentContractId: world.contractB,
        departmentId: world.departmentId,
        entryDate: day2,
        deviceSeconds: seventeen,
        payableSeconds: seventeen,
        // R1/R7: B's day-1 window crosses midnight and ends 16:00 on day 2, so day 2 starts
        // AFTER it. One person's day is a sequence and 1151 refuses the overlap; the
        // entity-scoping this case is about is untouched.
        segments: [{ inAt: ammanInstant(day2, '16:00'), outAt: ammanInstant(nextDay(day2), '09:00'), origin: 'supervisor_typed' }],
        acceptedBy: await staffAcceptorFor(world.contractB),
      })
      await moveRecordToEntity(recordB2.id, second.id)
      expect(await alerts.personDay(world.personId, day2, world.entityOneId), 'entity 1 has no record on day 2').toEqual([])
      const entityTwo = await alerts.personDay(world.personId, day2, second.id)
      expect(entityTwo.map((a) => a.kind)).toEqual(['over_16h_person_day'])
      expect(entityTwo[0]!.contributions.map((c) => c.attendance_record_id)).toEqual([recordB2.id])
      expect(await queueItemEntity(entityTwo[0]!.review_queue_item_id!), 'the ticket is entity 2\'s').toBe(second.id)
    })

    it('geographic(): the candidate read is entity-scoped — a 41-minute hop onto a foreign entity\'s site is insufficient_records for each entity, never implausible (PD-231/PD-232)', async () => {
      const world = await seedSplitPerson(true)
      const acceptedBy = await staffAcceptorFor(world.contractA)
      const entryDate = '2026-08-19'
      const [siteAId, siteBId] = [world.siteA, world.siteB].toSorted()
      await ownerPool().query(
        `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
         VALUES ($1, $2, 148, 'computed')`,
        [siteAId, siteBId],
      )
      await seedAttendanceRecordFixture({
        employmentContractId: world.contractA,
        departmentId: world.departmentId,
        entryDate,
        sourceFlag: 'يدوي',
        // The HOP is the gap between consecutive `in_at`, so the records are SHORT and the hop
        // is 41 minutes of real gap. Eight-hour records would have to overlap to be 41 minutes
        // apart, and R7 refuses that; the subject here is the travel gap, not the duration.
        segments: [{ inAt: ammanInstant(entryDate, '06:00'), outAt: ammanInstant(entryDate, '06:10'), origin: 'supervisor_typed' }],
        acceptedBy,
      })
      const recordB = await seedAttendanceRecordFixture({
        employmentContractId: world.contractB,
        departmentId: world.departmentId,
        entryDate,
        sourceFlag: 'يدوي',
        segments: [{ inAt: ammanInstant(entryDate, '06:41'), outAt: ammanInstant(entryDate, '06:51'), origin: 'supervisor_typed' }],
        acceptedBy: await staffAcceptorFor(world.contractB),
      })
      await moveRecordToEntity(recordB.id, second.id)

      const alerts = createAlertsService()
      const fromOne = await alerts.geographic(world.personId, entryDate, world.entityOneId)
      expect(fromOne).toMatchObject({
        verdict: 'not_evaluated',
        reason: 'insufficient_records',
        site_a_id: world.siteA,
        site_b_id: null,
      })
      const fromTwo = await alerts.geographic(world.personId, entryDate, second.id)
      expect(fromTwo).toMatchObject({
        verdict: 'not_evaluated',
        reason: 'insufficient_records',
        site_a_id: world.siteB,
        site_b_id: null,
      })
    })

    it('attribute(): the open-item re-read is entity-scoped — entity 2\'s open attribution_ambiguous on the same subject is never returned as entity 1\'s (PD-232/M6)', async () => {
      await seedRoles()
      await seedAttendanceRuleLayer()
      const entryDate = '2026-08-20'
      const org = await seedOrgFixture()
      const worker = await seedPersonFixture({ n: 1 })
      // attribution-chain STEP 4's shape: two active contracts, no work code, no roster.
      await seedContractFixture({ n: 1, personId: worker.id, siteId: org.siteId, departmentId: org.openDepartmentId })
      await seedContractFixture({ n: 2, personId: worker.id, siteId: org.siteId, departmentId: null })
      const batch = await seedImportBatchFixture({ siteId: org.siteId })
      const inAt = ammanInstant(entryDate, '06:00')
      const outAt = ammanInstant(entryDate, '14:00')
      const { events } = await seedPunchEventsFixture(
        batch.id,
        [
          { deviceSerial: 'FALC2-DEV', rawBadge: 'FALC2-BADGE', punchedAt: inAt, punchState: 'check_in', entryDateProvisional: entryDate, personId: worker.id, resolutionStatus: 'resolved' },
          { deviceSerial: 'FALC2-DEV', rawBadge: 'FALC2-BADGE', punchedAt: outAt, punchState: 'check_out', entryDateProvisional: entryDate, personId: worker.id, resolutionStatus: 'resolved' },
        ],
        { deviceSiteId: org.siteId },
      )
      const [inPunch, outPunch] = events
      if (!inPunch || !outPunch) throw new Error('fal-c2 fixture: punches missing')
      const pair = await seedPunchPairFixture({
        inEventId: inPunch.id,
        inEventPunchedAt: inPunch.punchedAt,
        outEventId: outPunch.id,
        outEventPunchedAt: outPunch.punchedAt,
        inAt,
        outAt,
        entryDate,
        personId: worker.id,
        importBatchId: batch.id,
      })

      // The FOREIGN open item on the identical subject — entity 2's.
      const foreign = await seedReviewQueueItemFixture({
        kind: 'attribution_ambiguous',
        subjectRef: { person_id: worker.id, entry_date: entryDate },
        personId: worker.id,
      })
      await ownerPool().query('UPDATE review_queue_item SET legal_entity_id = $2 WHERE id = $1', [foreign.id, second.id])
      expect(await queueItemEntity(foreign.id)).toBe(second.id)

      let outcome: Awaited<ReturnType<ReturnType<typeof createAttributionService>['attribute']>> | null = null
      let thrown: unknown = null
      try {
        outcome = await createAttributionService().attribute(pair.id)
      } catch (error) {
        thrown = error
      }

      if (outcome !== null) {
        // After P3-FIX-08 (entity in the partial UNIQUE): entity 1 gets its OWN item.
        expect(outcome.outcome).toBe('ambiguous')
        if (outcome.outcome !== 'ambiguous') throw new Error('unreachable')
        expect(outcome.queue_item_id, 'never the foreign row').not.toBe(foreign.id)
        expect(await queueItemEntity(outcome.queue_item_id)).toBe(await defaultLegalEntityId())
      } else {
        // Today: 0302:130-133 suppresses entity 1's INSERT (ON CONFLICT DO NOTHING, no entity
        // column) and the SCOPED re-read honestly finds nothing — the service refuses rather
        // than hand back entity 2's id. An UNSCOPED re-read would have returned `foreign.id`
        // as a 200-shaped 'ambiguous' outcome, which is the defect this case exists for.
        expect(thrown).toBeInstanceOf(Error)
        expect((thrown as Error).message).toMatch(/reported no attribution_ambiguous item/)
      }
    })
  })

  describe('geographic() over a three-record day and a one-record day (PD-236, PD-228)', () => {
    it('same-site pair first (06:00, 06:20), implausible hop second (06:41 at 148 min): the HOP is reported, naming the 06:20 and 06:41 records', async () => {
      const entryDate = '2026-08-21'
      const { org, lookups, shidiya, attarat } = await seedTwoGeoSites()
      const person = await seedPersonFixture()
      const c1 = await seedContractFixture({ n: 1, personId: person.id, siteId: shidiya, departmentId: org.openDepartmentId, jobTitleId: lookups.jobTitleIds[0], isPrimary: true })
      const c2 = await seedContractFixture({ n: 2, personId: person.id, siteId: shidiya, departmentId: org.openDepartmentId, jobTitleId: lookups.jobTitleIds[1] })
      const c3 = await seedContractFixture({ n: 3, personId: person.id, siteId: attarat, departmentId: org.openDepartmentId, jobTitleId: lookups.jobTitleIds[0] })
      const seedAt = (contractId: string, inTime: string, outTime: string) =>
        seedAttendanceRecordFixture({
          employmentContractId: contractId,
          departmentId: org.openDepartmentId,
          entryDate,
          sourceFlag: 'يدوي',
          segments: [{ inAt: ammanInstant(entryDate, inTime), outAt: ammanInstant(entryDate, outTime), origin: 'supervisor_typed' }],
        })
      // The verdict is decided by the GAP between consecutive `in_at` (20 min, then 21 min), so
      // the records stay short and disjoint. Same-site 06:00→06:20 is fine; 06:20→06:41 across
      // sites is 21 minutes against a 148-minute minimum, which is the implausible one.
      await seedAt(c1.id, '06:00', '06:10')
      const second = await seedAt(c2.id, '06:20', '06:30')
      const third = await seedAt(c3.id, '06:41', '06:51')

      const outcome = await createAlertsService().geographic(person.id, entryDate, await defaultLegalEntityId())
      expect(outcome.verdict, 'PD-236 — the first implausible CONSECUTIVE pair, not the earliest pair\'s same_site').toBe('implausible')
      if (outcome.verdict !== 'implausible') throw new Error('unreachable')
      expect(outcome.earlier.attendance_record_id).toBe(second.id)
      expect(outcome.later.attendance_record_id).toBe(third.id)
      expect(outcome.observed_separation.seconds, '06:20 → 06:41').toBe(21 * 60)
      expect(outcome.required_minimum.seconds).toBe(148 * 60)
      expect(outcome.shortfall.seconds).toBe(148 * 60 - 21 * 60)
    })

    it('one record on the day: not_evaluated / insufficient_records with site_a_id = its site and site_b_id null — never a throw (PD-228)', async () => {
      const entryDate = '2026-08-22'
      const { org, shidiya } = await seedTwoGeoSites()
      const person = await seedPersonFixture()
      const c1 = await seedContractFixture({ n: 1, personId: person.id, siteId: shidiya, departmentId: org.openDepartmentId })
      await seedAttendanceRecordFixture({
        employmentContractId: c1.id,
        departmentId: org.openDepartmentId,
        entryDate,
        sourceFlag: 'يدوي',
        segments: [{ inAt: ammanInstant(entryDate, '06:00'), outAt: ammanInstant(entryDate, '14:00'), origin: 'supervisor_typed' }],
      })
      const outcome = await createAlertsService().geographic(person.id, entryDate, await defaultLegalEntityId())
      expect(outcome).toEqual({
        verdict: 'not_evaluated',
        person_id: person.id,
        entry_date: entryDate,
        reason: 'insufficient_records',
        site_a_id: shidiya,
        site_b_id: null,
      })
    })
  })

  describe('7. a rejected record COUNTS toward the person-day sum (PD-276, owner-confirmed; PD-197)', () => {
    it('9 h captured + 8 h rejected = 17 h → over_16h with BOTH contributions, ordered by employment_contract_id (PD-231)', async () => {
      await seedRoles()
      await seedAttendanceRuleLayer()
      const entryDate = '2026-08-23'
      const org = await seedOrgFixture()
      const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const person = await seedPersonFixture()
      const contractA = await seedContractFixture({ n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId, jobTitleId: lookups.jobTitleIds[0] })
      const contractB = await seedContractFixture({ n: 2, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId, jobTitleId: lookups.jobTitleIds[1] })
      await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8 })

      const nine = Hours.fromDecimalHours('9').seconds
      const eight = Hours.fromDecimalHours('8').seconds
      const captured = await seedAttendanceRecordFixture({
        employmentContractId: contractA.id,
        departmentId: org.openDepartmentId,
        entryDate,
        deviceSeconds: nine,
        payableSeconds: nine,
      })
      const rejected = await seedAttendanceRecordFixture({
        employmentContractId: contractB.id,
        departmentId: org.openDepartmentId,
        entryDate,
        deviceSeconds: eight,
        payableSeconds: eight,
        // PD-452: a rejected record has no status of its own — it steps back to
        // `captured` (no chain, no prior station) or `in_chain` at the previous
        // station. This fixture predates the chain, so `captured` is the record a
        // rejection with nowhere to fall back to actually leaves behind; the point
        // of the case (PD-276/PD-197 — a rejected record still counts toward the
        // person-day sum) does not turn on which of the two it is.
      })
      expect(captured.outOfRoster).toBe(false)
      expect(rejected.outOfRoster).toBe(false)
      // 9 h alone is under 16 h: the alert below exists ONLY because the rejected row counts.
      expect(nine).toBeLessThan(16 * HOUR)
      expect(nine + eight).toBeGreaterThan(16 * HOUR)

      const alerts = await createAlertsService().personDay(person.id, entryDate, await defaultLegalEntityId())
      expect(alerts.map((a) => a.kind), 'PD-276').toEqual(['over_16h_person_day'])
      const alert = alerts[0]!
      expect(alert.total_seconds.seconds).toBe(nine + eight)
      expect(
        alert.contributions.map((c) => c.attendance_record_id).toSorted(),
        'the rejected record is a contribution, not a footnote',
      ).toEqual([captured.id, rejected.id].toSorted())
      expect(
        alert.contributions.map((c) => c.employment_contract_id),
        'PD-231 — ORDER BY employment_contract_id, deterministic across re-runs',
      ).toEqual([contractA.id, contractB.id].toSorted())
    })
  })
})
