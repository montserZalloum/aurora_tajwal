import type { DeviceBadgeListResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedSiteGeoFixture,
} from '../../fixtures/p1/index.js'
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
 * `GET /api/devices/badges?device=&site=` — A-15's «البطاقات المسجّلة» panel, its
 * «عدد البطاقات» column and its «بطاقات مسجّلة» KPI (`device.ts`'s
 * `listDeviceBadgesQuerySchema` / `DeviceBadgeRow` / `DeviceBadgeListResponse` are the
 * contract — «take the shape from the Zod schema, never from prose», PD-159).
 *
 * ## Why the route exists at all
 *
 * Until 22 Sep the three read `packages/seed-data`'s `EMPLOYEES`, flattened and matched to
 * devices by SERIAL, because the only identifier endpoint (`GET /persons/{id}/identifiers`)
 * is keyed by PERSON and cannot answer «which badges are enrolled on this serial». The seed
 * match was quiet rather than empty — the backend seed reuses the prototype's serials — so
 * the panel showed real-looking people with no relationship to the registry on screen.
 *
 * ## What this file guards
 *
 *   1. **The serial is the join.** `person_identifier.scope_device_serial` is a SERIAL and
 *      not a device id (`0103:106`, whose own comment says why), and `0304:76-78` puts a
 *      FOREIGN KEY on it to `device(serial)`. So the join is an inner one that loses nothing,
 *      and the device is where the badge's site and `legal_entity_id` come from —
 *      `person_identifier` carries neither. The FK is pinned below, because the query's
 *      shape is only correct while it holds.
 *   2. **INV-9, the `GET /devices` shape repeated.** `device` narrows `rows` and NOTHING
 *      else; `site` narrows BOTH. `by_device_serial` therefore answers for devices the
 *      caller did not ask the rows of — which is the whole reason A-15 can fill a column
 *      from one call rather than one call per row.
 *   3. **The title is qualified by the DEVICE's site.** One man may hold two live contracts
 *      at two sites under two titles (FR-EMP-1, case A1), so `job_title_ar` is the title on
 *      the live contract AT THIS DEVICE'S SITE as of the caller's as-of date — and `null`,
 *      with the row still present, when he holds none there.
 *   4. **One row per chain per PERIOD.** A badge re-issued to somebody else is two rows on
 *      one serial, both returned, ordered oldest-first.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A): scoped on `device.legal_entity_id` — a list, so a
 *      foreign caller gets an EMPTY 200 with zero totals, never 403 and never 404.
 *   6. **The guard is A-15's code, plus E-4's mapping writer** (`attendance.device.manage` OR
 *      `identity.identifier.create`, PD-527 — every holder of the latter holds `identity.person.read`). `@RequirePermission`
 *      is an OR (`permission.guard.ts:49-56`), so the answer carrying person names is gated
 *      by the one code that opens this screen — `attendance.device_health.read` (T-12's) and
 *      `attendance.import.run` (T-5's) are both refused.
 *   7. **Declaration order** (PD-328): `badges` is a LITERAL segment and must not be
 *      swallowed by a `:id`-shaped route, nor swallow `health`/`alert-rules`.
 *
 * ## Boundary (PD-152)
 *
 * `device-registry-reads.spec.ts` owns `GET /devices`; `device-registry-writes.spec.ts` owns
 * create/update/retire; `device-pull-and-silence.spec.ts` owns `pull` and `health`. Nothing
 * below re-derives any of them — a retired device's badges are asserted here only because
 * INV-10 says retirement is not a delete, and a panel that hid them would contradict it.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, 'a registered route that 500s is the scoped()+ORDER BY trap (tasks.md P3-T26 F4) unmet').not.toBe(500)
}

const SITE_B_CODE = 'BADGB'
const SITE_B_NAME_AR = 'موقع البطاقات الثاني'

/** Serials: A-01 and A-02 at site A, B-01 at site B, and one nobody enrolled. */
const SERIAL_A1 = 'BADG-A-01'
const SERIAL_A2 = 'BADG-A-02'
const SERIAL_B1 = 'BADG-B-01'

type Estate = {
  siteA: string
  siteB: string
  titleA: string
  titleB: string
  /** The man with a contract at site A only — his badge on the site-B device has no title. */
  twoDevicePersonId: string
}

/**
 * The estate, built to make every claim above falsifiable at once:
 *
 *   · `SERIAL_A1` carries THREE badges — two periods of ONE value (the handover) and one
 *     other man's. `SERIAL_A2` carries one. `SERIAL_B1` carries one, belonging to a man
 *     whose only live contract is at site A — so his `job_title_ar` there is `null`.
 */
async function seedEstate(): Promise<Estate> {
  const org = await seedOrgFixture()
  const siteB = await seedSiteGeoFixture({ code: SITE_B_CODE, clientId: org.clientId, nameAr: SITE_B_NAME_AR })

  await ensureDeviceFixture(SERIAL_A1, { siteId: org.siteId, name: 'بوابة أ-1' })
  await ensureDeviceFixture(SERIAL_A2, { siteId: org.siteId, name: 'بوابة أ-2' })
  await ensureDeviceFixture(SERIAL_B1, { siteId: siteB.id, name: 'بوابة ب-1' })

  // Two people, two contracts, both at site A — the second gets a badge on the SITE-B device
  // so the LATERAL has a case where the man is real and the title is honestly absent.
  const personOne = await seedPersonFixture({ n: 1, nameAr: 'عامر الأول', masterJobNumber: '70001' })
  const personTwo = await seedPersonFixture({ n: 2, nameAr: 'باسم الثاني', masterJobNumber: '70002' })
  // DISTINCT titles on purpose: `seedContractFixture` defaults both to `jobTitleIds[0]`, and
  // two men sharing one title would let a query that resolved the WRONG contract pass.
  const catalogue = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  await seedContractFixture({ n: 1, personId: personOne.id, siteId: org.siteId, departmentId: org.openDepartmentId, jobTitleId: catalogue.jobTitleIds[0] })
  await seedContractFixture({ n: 2, personId: personTwo.id, siteId: org.siteId, departmentId: org.openDepartmentId, jobTitleId: catalogue.jobTitleIds[1] })

  /** The title's own `name_ar`, read back rather than re-declared: the fixture owns the row. */
  async function titleNameOf(jobTitleId: string): Promise<string> {
    const { rows } = await ownerPool().query<{ name_ar: string }>('SELECT name_ar FROM job_title WHERE id = $1', [jobTitleId])
    const name = rows[0]?.name_ar
    if (!name) throw new Error(`seedEstate: no job_title row for ${jobTitleId}`)
    return name
  }

  // THE HANDOVER: one value, two periods, on one serial. `BG-A-77` was عامر's until the end
  // of February and باسم's since — two rows, and collapsing them would erase the handover.
  await seedIdentifierFixture({ n: 11, id: 'BADGCHAIN0000000000001', personId: personOne.id, value: 'BG-A-77', scopeDeviceSerial: SERIAL_A1, validFrom: '2026-01-01', validTo: '2026-03-01' })
  await seedIdentifierFixture({ n: 12, id: 'BADGCHAIN0000000000002', personId: personTwo.id, value: 'BG-A-77', scopeDeviceSerial: SERIAL_A1, validFrom: '2026-03-01' })
  await seedIdentifierFixture({ n: 13, id: 'BADGCHAIN0000000000003', personId: personOne.id, value: 'BG-A-90', scopeDeviceSerial: SERIAL_A1, validFrom: '2026-01-01' })
  await seedIdentifierFixture({ n: 14, id: 'BADGCHAIN0000000000004', personId: personTwo.id, value: 'BG-A-91', scopeDeviceSerial: SERIAL_A2, validFrom: '2026-01-01' })
  // Site B's device, a man contracted only at site A: real row, honestly null title.
  await seedIdentifierFixture({ n: 15, id: 'BADGCHAIN0000000000005', personId: personTwo.id, value: 'BG-B-01', scopeDeviceSerial: SERIAL_B1, validFrom: '2026-01-01' })

  return {
    siteA: org.siteId,
    siteB: siteB.id,
    titleA: await titleNameOf(catalogue.jobTitleIds[0]),
    titleB: await titleNameOf(catalogue.jobTitleIds[1]),
    twoDevicePersonId: personTwo.id,
  }
}

function valuesOf(body: DeviceBadgeListResponse): string[] {
  return body.rows.map((row) => row.value)
}

describe('GET /api/devices/badges — A-15 enrolled badges (device.ts listDeviceBadgesQuerySchema)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the serial is the join, and one row per chain per period', () => {
    it("answers 200 with a device's badges oldest-first, both periods of a handed-over value, and never the orphan serial's", async () => {
      await seedEstate()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/badges').query({ device: SERIAL_A1 })
      assertSanity(response, [200])
      const body = response.body as DeviceBadgeListResponse

      // `ORDER BY d.serial, pi.valid_from, pi.id`: BG-A-77's two periods bracket BG-A-90,
      // which opened the same day as the first of them — `pi.id` is what separates those two.
      expect(valuesOf(body), 'the order is serial, then the chain oldest-first, then id').toEqual([
        'BG-A-77',
        'BG-A-90',
        'BG-A-77',
      ])
      const [firstPeriod, , secondPeriod] = body.rows
      expect(firstPeriod?.valid_to, 'the closed period lost its end date').toBe('2026-03-01')
      expect(secondPeriod?.valid_to, 'the live period is not open-ended').toBeNull()
      expect(
        firstPeriod?.person_id === secondPeriod?.person_id,
        'the handover collapsed into one owner — the two periods are two different men',
      ).toBe(false)

    })

    it('cannot be given a badge on a serial no device carries — the FK this query leans on (0304:76-78)', async () => {
      const estate = await seedEstate()
      // The INNER join above loses nothing only while this holds. If the key were ever
      // dropped, the right answer would become a decision (drop the row, or invent a site
      // for it) rather than a join — so the constraint is pinned here, next to the query
      // that assumes it, and not left to the migration to remember on its own.
      await expect(
        ownerPool().query(
          `INSERT INTO person_identifier (id, person_id, kind, value, scope_device_serial, valid_from, source, created_by)
           VALUES ($1, $2, 'client_badge', 'BG-ORPHAN', 'BADG-NOWHERE', '2026-01-01'::date, 'fixture', 'fixture')`,
          ['BADGCHAIN0000000000006', estate.twoDevicePersonId],
        ),
      ).rejects.toThrow(/person_identifier_scope_device_fk/)
    })

    it('keeps a RETIRED device\'s badges (INV-10: retirement is a state, never a delete)', async () => {
      await seedEstate()
      await ownerPool().query("UPDATE device SET retired_at = now() WHERE serial = $1", [SERIAL_A2])
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/badges').query({ device: SERIAL_A2 })
      assertSanity(response, [200])
      expect(
        valuesOf(response.body as DeviceBadgeListResponse),
        'retiring the device hid its enrolled badges — INV-10 says its punches still resolve, so its badges still exist',
      ).toEqual(['BG-A-91'])
    })
  })

  describe('INV-9: `device` narrows the rows and nothing else; `site` narrows both', () => {
    it('answers the same totals for every `device`, and by_device_serial counts devices the rows never mention', async () => {
      await seedEstate()
      const { agent } = await app.asStaff()

      const unfiltered = (await agent.get('/api/devices/badges')).body as DeviceBadgeListResponse
      const scoped = (await agent.get('/api/devices/badges').query({ device: SERIAL_A2 })).body as DeviceBadgeListResponse

      expect(scoped.rows.length, 'the device filter narrowed nothing').toBe(1)
      expect(scoped.total_row_count, '`total_row_count` counts the FILTERED rows').toBe(1)
      expect(scoped.totals, 'the device filter moved the totals — INV-9 says it may not').toEqual(unfiltered.totals)

      // Five enrolled badges across three devices; the orphan is none of them.
      expect(unfiltered.totals.live, 'live = valid_to IS NULL').toBe(4)
      expect(unfiltered.totals.ended).toBe(1)
      expect(scoped.totals.by_device_serial, 'the column cannot be filled from one call unless every serial is here').toEqual({
        [SERIAL_A1]: 3,
        [SERIAL_A2]: 1,
        [SERIAL_B1]: 1,
      })
    })

    it('`value` narrows the rows to that exact badge — both periods of a handover — and never the totals (PD-527)', async () => {
      await seedEstate()
      const { agent } = await app.asStaff()
      const all = await agent.get('/api/devices/badges')
      assertSanity(all, [200])
      const narrowed = await agent.get('/api/devices/badges').query({ device: SERIAL_A1, value: 'BG-A-77' })
      assertSanity(narrowed, [200])
      const body = narrowed.body as DeviceBadgeListResponse
      expect(body.rows.map((row) => [row.value, row.valid_from, row.valid_to])).toEqual([
        ['BG-A-77', '2026-01-01', '2026-03-01'],
        ['BG-A-77', '2026-03-01', null],
      ])
      expect(body.total_row_count).toBe(2)
      expect(body.totals).toEqual((all.body as DeviceBadgeListResponse).totals)

      // Exact, not a prefix or a case-fold: the create-time overlap check compares with `=`.
      for (const near of ['BG-A-7', 'bg-a-77']) {
        const miss = await agent.get('/api/devices/badges').query({ device: SERIAL_A1, value: near })
        assertSanity(miss, [200])
        expect((miss.body as DeviceBadgeListResponse).rows, near).toEqual([])
      }
      // The value on ANOTHER serial is not this serial's.
      const elsewhere = await agent.get('/api/devices/badges').query({ device: SERIAL_A2, value: 'BG-A-77' })
      expect((elsewhere.body as DeviceBadgeListResponse).rows).toEqual([])
    })

    it('`site` narrows the totals too — it is the estate the screen is looking at', async () => {
      const estate = await seedEstate()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/devices/badges').query({ site: estate.siteB })
      assertSanity(response, [200])
      const body = response.body as DeviceBadgeListResponse

      expect(valuesOf(body)).toEqual(['BG-B-01'])
      expect(body.totals.live, 'the site filter left the totals spanning the whole estate').toBe(1)
      expect(body.totals.ended).toBe(0)
      expect(body.totals.by_device_serial, 'site A\'s devices are still counted under a site-B filter').toEqual({ [SERIAL_B1]: 1 })
    })
  })

  describe("the title is the one the man holds AT THIS DEVICE'S SITE", () => {
    it('resolves the live contract at the device\'s own site, and answers null — with the row present — where he holds none', async () => {
      const estate = await seedEstate()
      const { agent } = await app.asStaff()

      const atA = (await agent.get('/api/devices/badges').query({ device: SERIAL_A2 })).body as DeviceBadgeListResponse
      expect(atA.rows[0]?.person_name_ar, 'the person was not resolved onto the row').toBe('باسم الثاني')
      expect(atA.rows[0]?.master_job_number).toBe('70002')
      expect(atA.rows[0]?.job_title_ar, 'the title at the site the device stands on was not resolved').toBe(estate.titleB)

      // The SAME man, a device at site B, where he holds no contract at all.
      const atB = (await agent.get('/api/devices/badges').query({ device: SERIAL_B1 })).body as DeviceBadgeListResponse
      expect(atB.rows.length, 'the badge vanished with the title — the LATERAL became an inner join').toBe(1)
      expect(atB.rows[0]?.person_id).toBe(estate.twoDevicePersonId)
      expect(
        atB.rows[0]?.job_title_ar,
        'a title was invented for a site the man holds no contract at',
      ).toBeNull()
    })

    it('does not answer with a contract that has already ended', async () => {
      const estate = await seedEstate()
      await ownerPool().query(
        `UPDATE employment_contract SET effective_to = '2026-02-01'::date
          WHERE person_id = $1 AND site_id = $2`,
        [estate.twoDevicePersonId, estate.siteA],
      )
      const { agent } = await app.asStaff()
      const response = (await agent.get('/api/devices/badges').query({ device: SERIAL_A2 })).body as DeviceBadgeListResponse
      expect(
        response.rows[0]?.job_title_ar,
        'the title came off a contract that is no longer live — the as-of predicate is missing',
      ).toBeNull()
    })
  })

  describe('paging and validation', () => {
    it('pages without repeating or dropping a row, and keeps the totals stable across pages', async () => {
      await seedEstate()
      const { agent } = await app.asStaff()
      await expectPagedList(agent, '/api/devices/badges', {
        limit: 2,
        orderKey: 'id',
        totalsKeys: ['live', 'ended'],
        totalsValues: { live: 4, ended: 1 },
      })
    })

    it('422s on a key the strict schema does not know, and on an empty `device` or `value`', async () => {
      await seedEstate()
      const { agent } = await app.asStaff()
      const unknown = await agent.get('/api/devices/badges').query({ serial: SERIAL_A1 })
      expect(unknown.status, unknown.text).toBe(422)
      const empty = await agent.get('/api/devices/badges').query({ device: '' })
      expect(empty.status, empty.text).toBe(422)
      const emptyValue = await agent.get('/api/devices/badges').query({ value: '' })
      expect(emptyValue.status, emptyValue.text).toBe(422)
    })
  })

  describe('tenancy and the guard', () => {
    it('answers a caller in a SECOND legal entity with an empty 200 and zero totals — never 403, never 404', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const estate = await seedEstate()

        // POSITIVE CONTROL FIRST (PD-164): the owning entity sees the five.
        const own = await app.asStaff()
        const control = await own.agent.get('/api/devices/badges')
        assertSanity(control, [200])
        expect((control.body as DeviceBadgeListResponse).total_row_count).toBe(5)

        const foreign = await app.asStaffOf(second.id)
        for (const path of ['/api/devices/badges', `/api/devices/badges?site=${estate.siteA}`, `/api/devices/badges?device=${SERIAL_A1}`]) {
          const probe = await foreign.agent.get(path)
          assertSanity(probe, [200])
          const body = probe.body as DeviceBadgeListResponse
          expect(body.rows, path).toEqual([])
          expect(body.total_row_count, path).toBe(0)
          expect(body.totals, path).toEqual({ live: 0, ended: 0, by_device_serial: {} })
        }

        // The scope must bind `device.legal_entity_id` — `person_identifier` carries none of
        // its own, and `site.legal_entity_id` is a second column that would answer the probes
        // above identically while every fixture row sits in entity 1.
        await ownerPool().query('UPDATE device SET legal_entity_id = $2 WHERE serial = $1', [SERIAL_A2, second.id])
        const moved = await foreign.agent.get('/api/devices/badges')
        assertSanity(moved, [200])
        expect(valuesOf(moved.body as DeviceBadgeListResponse), 'scoped on device.legal_entity_id, not site.legal_entity_id').toEqual(['BG-A-91'])
      } finally {
        await ownerPool().query('UPDATE device SET legal_entity_id = default_legal_entity_id() WHERE serial = $1', [SERIAL_A2])
        await second?.cleanup()
      }
    })

    it("opens to A-15's code and E-4's mapping writer (PD-527) — T-12's health read and T-5's import code are both refused", async () => {
      await seedEstate()
      const registry = await app.asStaffWith(['attendance.device.manage'])
      const allowed = await registry.agent.get('/api/devices/badges')
      expect(allowed.status, allowed.text).toBe(200)
      expect((allowed.body as DeviceBadgeListResponse).total_row_count).toBe(5)

      // The answer carries person names, so the two codes that open the OTHER device screens
      // do not open this one — `GET /devices` takes either of them and this route takes
      // neither, which is the distinction a reader of the controller has to be able to trust.
      // PD-527: E-4's pre-import mapping asks «who holds this value here» before it writes.
      const mapper = await app.asStaffWith(['identity.identifier.create'])
      const okMapper = await mapper.agent.get('/api/devices/badges')
      expect(okMapper.status, okMapper.text).toBe(200)
      expect((okMapper.body as DeviceBadgeListResponse).total_row_count).toBe(5)

      for (const code of ['attendance.device_health.read', 'attendance.import.run', 'identity.identifier.read']) {
        const denied = await app.asStaffWith([code])
        const refused = await denied.agent.get('/api/devices/badges')
        expect(refused.status, `${code}: ${refused.text}`).toBe(403)
      }
    })

    it('is not shadowed by, and does not shadow, the other literal /devices routes (PD-328)', async () => {
      await seedEstate()
      const { agent } = await app.asStaff()
      // `badges` must not be read as a device id by a `:id`-shaped route, and declaring it
      // must not have pushed `health`/`alert-rules` behind anything.
      for (const path of ['/api/devices/badges', '/api/devices/health', '/api/devices/alert-rules', '/api/devices']) {
        const response = await agent.get(path)
        expect(response.status, `${path} → ${response.text}`).toBe(200)
      }
    })
  })
})
