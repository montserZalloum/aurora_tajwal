import type { ErrorEnvelope, TravelMatrixResponse, TravelMatrixRow } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture, seedSiteGeoFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * P3-T31 — `GET /api/travel-matrix?site=` (A-20's grid and its coverage KPIs; spec §4:467;
 * `device.ts:537-541` `travelMatrixQuerySchema`, `:624-655` `TravelMatrixRow`/
 * `TravelMatrixResponse` — «take the shape from the Zod schema, never from §4's prose»,
 * PD-159). The orchestrator's falsifier, written FIRST (PD-179; the P3-T31 row in `tasks.md`:
 * «the orchestrator writes each falsifier FIRST»).
 *
 * ## Where the red comes from
 *
 * `travel-matrix.controller.ts` registers `PUT /travel-matrix` ONLY («`GET /travel-matrix` is
 * P3-T31's (PD-216) and is deliberately not registered here»), and
 * `PgTravelMatrixService.get()` throws `owedBy('TravelMatrixService.get', 'P3-T31')`. Every
 * `GET` below answers Nest's router-miss 404 in the real envelope today (`Cannot GET
 * /api/travel-matrix`); every assertion states the FUTURE 200/403/422. The `PUT`s the fixture
 * makes go through the LANDED route and are green today — that is the point: the two `edited`
 * rows are written by the writer that owns `source = 'edited'` and `updated_by`, never by hand.
 *
 * ## What this file is really guarding (PD-331)
 *
 *   1. **Scope is `site.legal_entity_id` on BOTH joins** — `travel_time_matrix` has no entity
 *      column of its own (`0304:183-196`, PD-223). A row between two entity-2 sites is absent
 *      from entity 1's answer and entity 2's sites do not enter entity 1's `pairs_possible`.
 *   2. **`?site=` is a PURE FILTER on `rows`** — an unknown or foreign site answers an EMPTY
 *      200 (the list rule, PD-223; `suggest`'s shape), never a 404 — **and the totals are
 *      ENTITY-WIDE, never narrowed by it** (INV-9; PD-320's `include_retired` shape). The
 *      coverage numbers are the point of the screen (`device.ts:627-641`), so a `?site=` view
 *      that recomputed them over three rows would tell A-20 the matrix is fuller than it is.
 *   3. **The three coverage totals count LIVE sites** (`archived_at IS NULL`, `0101:118`):
 *      `pairs_possible = C(n, 2)`; `pairs_not_evaluated = pairs_possible − rows whose two sites
 *      are both live`; `sites_without_geo` = live sites with a null coordinate. The archived
 *      site S7 breaks every tie: its row IS listed (it is a scoped row), it does NOT reduce
 *      `pairs_not_evaluated`, and its geo does NOT count it out of `sites_without_geo` because
 *      it is not counted at all.
 *   4. **Order** `site_a_name_ar, site_b_name_ar, site_a_id, site_b_id` — the fixture's site
 *      NAMES sort in the OPPOSITE order to their ids (S1's name `دار` sorts last, its id first),
 *      verified against this lane database's `en_US.utf8` collation with psql before pinning;
 *      an implementation ordering by id fails by name.
 *   5. **Instants** (PD-321 §2): `updated_at` matches `instantString`'s own regex.
 *   6. **The guard** is `attendance.travel_matrix.manage` alone (A-20's code, `screens.ts:73`,
 *      `matrix.ts:1313`; PD-328) — `attendance.device.manage` (A-15) does not open it.
 *
 * ## The world, and the goldens by hand
 *
 * Entity 1: the org fixture's own site (`موقع 0001`, given geo here so it is a live geo site
 * like the others) plus S1…S5 live with geo, S6 live WITHOUT geo, S7 ARCHIVED with geo.
 * Ids ascend S1 < S2 < … < S7 (`fixtureId('STEG<code>')` — the code is the id's head); names
 * S6 `أكاديمية` < S4 `بوابة` < S5 `تلة` < S2 `جسر` < S3 `حديقة` < S7 `خزان` < S1 `دار`.
 *
 *   rows  (S1,S2) computed 137 · (S1,S3) edited 45 · (S2,S3) edited 9 · (S4,S5) computed 300 ·
 *         (S1,S7) computed 60
 *   order by (a name, b name): (S4 بوابة, S5) · (S2 جسر, S3) · (S1 دار, S2 جسر) ·
 *         (S1 دار, S3 حديقة) · (S1 دار, S7 خزان)   — NOT the id order
 *   live sites = org + S1…S6 = 7 → pairs_possible 21
 *   rows with both sites live = 4 (S1–S7 excluded) → pairs_not_evaluated 17
 *   sites_without_geo = 1 (S6; S7 is archived and never counted)
 *   computed 3 · edited 2 · total_row_count 5
 *
 * Every subset count is distinct (21, 17, 1, 3, 2, 5), so no wrong predicate can agree by
 * coincidence.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     `strictObject` refuses `?page=`; `id` is `z.string().min(1)` (`common.ts:85`) so `?site=`
 *     empty is a 422.
 *   · `403` — `permission.guard.ts`; the guard proved by `asStaffWith` (PD-164: a 403 must never
 *     wear another outcome's clothes, so the positive branch is asserted beside it).
 *   · `source` is the CHECK's own two values (`0304:186-187`); `updated_by` is what the writer
 *     wrote (`travel-matrix.service.ts`'s INSERT binds `writeCtx.actorId`), null on the raw
 *     computed rows this file inserts with no `updated_by`.
 *   · `site_a_id < site_b_id` always — `travel_time_matrix_ordered_pair` (`0304:195`, PD-114).
 *
 * ## Boundary (PD-152)
 *
 * `travel-matrix-symmetric.spec.ts` owns `PUT` (preview, audit, the order of the pair). This
 * file owns the READ and nothing else. Seeding is per `it()` (PD-147/PD-173 — truncation is
 * per test; no session in `beforeAll`).
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

/** `instantString`'s own regex (`enums.ts:485-490`) — the PD-321 §2 pin. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/

const ROW_KEYS = [
  'minimum_minutes',
  'site_a_id',
  'site_a_name_ar',
  'site_b_id',
  'site_b_name_ar',
  'source',
  'updated_at',
  'updated_by',
] as const

/** Codes ascend → ids ascend (S1 < … < S7); names deliberately do NOT. */
const SITES = {
  S1: { code: 'T31D-S1', name: 'دار', geo: true, archived: false },
  S2: { code: 'T31D-S2', name: 'جسر', geo: true, archived: false },
  S3: { code: 'T31D-S3', name: 'حديقة', geo: true, archived: false },
  S4: { code: 'T31D-S4', name: 'بوابة', geo: true, archived: false },
  S5: { code: 'T31D-S5', name: 'تلة', geo: true, archived: false },
  S6: { code: 'T31D-S6', name: 'أكاديمية', geo: false, archived: false },
  S7: { code: 'T31D-S7', name: 'خزان', geo: true, archived: true },
} as const
type SiteKey = keyof typeof SITES

type World = { org: OrgFixture; ids: Record<SiteKey, string>; userAccountId: string }

async function insertComputed(a: string, b: string, minutes: number): Promise<void> {
  const [lesser, greater] = [a, b].toSorted()
  await ownerPool().query(
    `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
     VALUES ($1, $2, $3, 'computed')`,
    [lesser, greater, minutes],
  )
}

/** The seven sites, the geo on the org site, and the five rows — two of them through the
 *  LANDED `PUT` so `source = 'edited'` and `updated_by` are the writer's own. */
async function seedWorld(app: TestApp): Promise<World> {
  const org = await seedOrgFixture()
  // The org site is live and, without this, geo-less — give it coordinates so S6 is the ONE
  // geo-less live site and `sites_without_geo` is falsifiable as exactly 1.
  await seedSiteGeoFixture({ code: org.siteCode, clientId: org.clientId, lat: 31.95, lng: 35.93 })
  const ids = {} as Record<SiteKey, string>
  let step = 0
  for (const key of Object.keys(SITES) as SiteKey[]) {
    const site = SITES[key]
    step += 1
    const seeded = await seedSiteGeoFixture({
      code: site.code,
      clientId: org.clientId,
      nameAr: site.name,
      ...(site.geo ? { lat: 30 + step * 0.1, lng: 36 + step * 0.1 } : {}),
    })
    ids[key] = seeded.id
    if (site.archived) {
      await ownerPool().query('UPDATE site SET archived_at = now() WHERE id = $1', [seeded.id])
    }
  }
  // Ids ascend with the codes — the whole order argument rests on it, so it is asserted here
  // rather than assumed.
  expect([ids.S1, ids.S2, ids.S3, ids.S4, ids.S5, ids.S6, ids.S7].toSorted()).toEqual([
    ids.S1, ids.S2, ids.S3, ids.S4, ids.S5, ids.S6, ids.S7,
  ])

  await insertComputed(ids.S1, ids.S2, 137)
  await insertComputed(ids.S4, ids.S5, 300)
  await insertComputed(ids.S1, ids.S7, 60)

  const { agent, userAccountId } = await app.asStaff()
  const put = await agent.put('/api/travel-matrix').send({
    pairs: [
      { site_a: ids.S3, site_b: ids.S1, minimum_minutes: 45 },
      { site_a: ids.S2, site_b: ids.S3, minimum_minutes: 9 },
    ],
    preview: false,
  })
  expect(put.status, `fixture: the LANDED PUT must write — ${put.text}`).toBe(200)

  return { org, ids, userAccountId }
}

const ENTITY_TOTALS = {
  computed: 3,
  edited: 2,
  pairs_possible: 21,
  pairs_not_evaluated: 17,
  sites_without_geo: 1,
}

function pairsOf(body: TravelMatrixResponse): [string, string][] {
  return body.rows.map((row) => [row.site_a_id, row.site_b_id])
}

describe('travel-matrix-reads.spec.ts — P3-T31: GET /api/travel-matrix (PD-328, PD-331)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('the entity-wide read (RED on the router-miss 404 until T31 registers GET)', () => {
    it('lists the five scoped rows ordered site_a_name_ar, site_b_name_ar (never by id), each with the 8 TravelMatrixRow keys, the writer\'s own source/updated_by, ISO instants — and the coverage totals over LIVE sites', async () => {
      const world = await seedWorld(app)
      const { ids } = world
      const { agent } = await app.asStaff()

      const response = await agent.get('/api/travel-matrix')
      assertSanity(response, [200])
      const body = response.body as TravelMatrixResponse

      expect(Object.keys(body).toSorted()).toEqual(['rows', 'total_row_count', 'totals'])
      expect(body.total_row_count).toBe(5)
      // Derived by hand (header): بوابة < جسر < دار, then within S1's three by b name.
      expect(pairsOf(body), 'PD-331 order — an id-ordered list puts (S1,S2) first').toEqual([
        [ids.S4, ids.S5],
        [ids.S2, ids.S3],
        [ids.S1, ids.S2],
        [ids.S1, ids.S3],
        [ids.S1, ids.S7],
      ])

      const byPair = new Map(body.rows.map((row) => [`${row.site_a_id}|${row.site_b_id}`, row]))
      const row = (a: SiteKey, b: SiteKey): TravelMatrixRow => {
        const found = byPair.get(`${ids[a]}|${ids[b]}`)
        if (!found) throw new Error(`row (${a},${b}) missing from the answer`)
        return found
      }
      for (const r of body.rows) {
        expect(Object.keys(r).toSorted(), 'TravelMatrixRow — exactly these eight').toEqual([...ROW_KEYS])
        expect(r.updated_at, 'PD-321 §2 — ISO with an offset, never timestamptz::text').toMatch(INSTANT)
        expect(r.site_a_id < r.site_b_id, 'PD-114 — the ordered pair, always').toBe(true)
      }
      // Names are denormalised from `site.name_ar` — S1's own, on both sides it appears.
      expect(row('S1', 'S2')).toMatchObject({ site_a_name_ar: 'دار', site_b_name_ar: 'جسر', minimum_minutes: 137, source: 'computed', updated_by: null })
      expect(row('S4', 'S5')).toMatchObject({ site_a_name_ar: 'بوابة', site_b_name_ar: 'تلة', minimum_minutes: 300, source: 'computed' })
      expect(row('S1', 'S7')).toMatchObject({ site_b_name_ar: 'خزان', minimum_minutes: 60, source: 'computed' })
      // The two the LANDED writer wrote: `edited`, and `updated_by` is the session that PUT.
      expect(row('S1', 'S3')).toMatchObject({ minimum_minutes: 45, source: 'edited', updated_by: world.userAccountId })
      expect(row('S2', 'S3')).toMatchObject({ site_a_name_ar: 'جسر', site_b_name_ar: 'حديقة', minimum_minutes: 9, source: 'edited', updated_by: world.userAccountId })

      expect(body.totals, 'PD-331: C(7,2) over LIVE sites; S1–S7 listed but not evaluated-against; S6 the one geo-less live site').toEqual(ENTITY_TOTALS)
    })

    it('`?site=` narrows ROWS to the pairs touching that site (S1 → its three, in the entity order) and leaves the totals entity-wide; an unknown site and a second entity\'s site answer EMPTY rows with the SAME totals — never a 404', async () => {
      const second = await seedSecondLegalEntity()
      const foreignSites: string[] = []
      try {
        const world = await seedWorld(app)
        const { ids } = world
        const foreignSite = await seedSiteGeoFixture({
          code: 'T31D-F1',
          clientId: world.org.clientId,
          legalEntityId: second.id,
          lat: 32.1,
          lng: 36.1,
        })
        foreignSites.push(foreignSite.id)
        const { agent } = await app.asStaff()

        const narrowed = await agent.get(`/api/travel-matrix?site=${ids.S1}`)
        assertSanity(narrowed, [200])
        const narrowedBody = narrowed.body as TravelMatrixResponse
        expect(pairsOf(narrowedBody)).toEqual([
          [ids.S1, ids.S2],
          [ids.S1, ids.S3],
          [ids.S1, ids.S7],
        ])
        expect(narrowedBody.total_row_count).toBe(3)
        expect(narrowedBody.totals, 'INV-9 / PD-331: `site` narrows rows and NOTHING else').toEqual(ENTITY_TOTALS)

        // S6 is live and has no row at all: an empty rows array, the same entity-wide totals.
        const empty = await agent.get(`/api/travel-matrix?site=${ids.S6}`)
        assertSanity(empty, [200])
        expect((empty.body as TravelMatrixResponse).rows).toEqual([])
        expect((empty.body as TravelMatrixResponse).totals).toEqual(ENTITY_TOTALS)

        for (const [label, site] of [
          ['an unknown site', 'T31D-NO-SUCH-SITE-000000000'],
          ["a second entity's site", foreignSite.id],
        ] as const) {
          const probe = await agent.get(`/api/travel-matrix?site=${site}`)
          assertSanity(probe, [200])
          const probeBody = probe.body as TravelMatrixResponse
          expect(probe.status, `${label}: a pure filter answers 200, never 404`).toBe(200)
          expect(probeBody.rows, label).toEqual([])
          expect(probeBody.total_row_count, label).toBe(0)
          expect(probeBody.totals, `${label}: totals stay entity 1's — the foreign site is not in them`).toEqual(ENTITY_TOTALS)
        }
      } finally {
        if (foreignSites.length > 0) {
          await ownerPool().query('DELETE FROM travel_time_matrix WHERE site_a_id = ANY($1) OR site_b_id = ANY($1)', [foreignSites])
        }
        await second.cleanup()
      }
    })

    it('a live site with EXACTLY ONE coordinate (geo_lat set, geo_lng null) is a site without geo — sites_without_geo 2, every other total unchanged (device.ts:641; the check is OR, never AND)', async () => {
      const world = await seedWorld(app)
      // The fixture refuses one-null on purpose (0101's columns are a pair); the SUBJECT row
      // is put into that state by hand — the geographic check treats it as non-participating.
      await ownerPool().query('UPDATE site SET geo_lng = NULL WHERE id = $1', [world.ids.S5])
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/travel-matrix')
      assertSanity(response, [200])
      expect((response.body as TravelMatrixResponse).totals).toEqual({ ...ENTITY_TOTALS, sites_without_geo: 2 })
    })

    it('`?page=1` and an empty `?site=` are 422 ValidationFailed — strictObject, and id.min(1) (common.ts:85)', async () => {
      await seedWorld(app)
      const { agent } = await app.asStaff()
      for (const path of ['/api/travel-matrix?page=1', '/api/travel-matrix?site=']) {
        const response = await agent.get(path)
        assertSanity(response, [422])
        expect(response.status, `${path}: ${response.text}`).toBe(422)
        expect((response.body as ErrorEnvelope).code).toBe('ValidationFailed')
      }
    })
  })

  describe('the guard (PD-328: attendance.travel_matrix.manage alone)', () => {
    it('attendance.device.manage alone is 403; attendance.travel_matrix.manage alone is 200', async () => {
      await seedWorld(app)
      const denied = await app.asStaffWith(['attendance.device.manage'])
      const refused = await denied.agent.get('/api/travel-matrix')
      expect(refused.status, `A-15's code must not open A-20's matrix — ${refused.text}`).toBe(403)
      expect((refused.body as ErrorEnvelope).code).toBe('PermissionDenied')

      const allowed = await app.asStaffWith(['attendance.travel_matrix.manage'])
      const granted = await allowed.agent.get('/api/travel-matrix')
      assertSanity(granted, [200])
      expect((granted.body as TravelMatrixResponse).total_row_count).toBe(5)
    })
  })

  describe('tenancy (ORCHESTRATION §2.5 A; PD-223: the scope is site.legal_entity_id on BOTH joins)', () => {
    it("a row between two entity-2 sites is absent from entity 1's answer and its sites are not in entity 1's coverage; entity 2 sees only its own row with pairs_possible 1 — after entity 1's positive control", async () => {
      const second = await seedSecondLegalEntity()
      const foreignSites: string[] = []
      try {
        const world = await seedWorld(app)
        const f1 = await seedSiteGeoFixture({ code: 'T31D-F1', clientId: world.org.clientId, legalEntityId: second.id, lat: 32.1, lng: 36.1 })
        const f2 = await seedSiteGeoFixture({ code: 'T31D-F2', clientId: world.org.clientId, legalEntityId: second.id, lat: 32.2, lng: 36.2 })
        foreignSites.push(f1.id, f2.id)
        await insertComputed(f1.id, f2.id, 88)
        // A MIXED row — one live entity-1 site, one entity-2 site (representable: the table
        // has no entity column and no cross-check, 0304:183-196). Absent from BOTH entities'
        // reads: PD-223/PD-331 scope BOTH joins, and dropping either one lets this row leak
        // into one side (review B ran that mutation green before this row existed).
        await insertComputed(world.ids.S2, f1.id, 77)

        // POSITIVE CONTROL FIRST: entity 1 sees exactly its five, and its coverage does not
        // count the two foreign sites (21, not C(9,2) = 36).
        const own = await app.asStaff()
        const control = await own.agent.get('/api/travel-matrix')
        assertSanity(control, [200])
        const controlBody = control.body as TravelMatrixResponse
        expect(controlBody.total_row_count, 'five own rows — neither the entity-2 row nor the MIXED row').toBe(5)
        expect(pairsOf(controlBody).some(([a, b]) => foreignSites.includes(a) || foreignSites.includes(b)), 'an entity-2 or mixed row leaked into entity 1').toBe(false)
        expect(controlBody.totals, 'the mixed row evaluates nothing for entity 1').toEqual(ENTITY_TOTALS)

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.get('/api/travel-matrix')
        assertSanity(probe, [200])
        const probeBody = probe.body as TravelMatrixResponse
        const [lesser, greater] = [f1.id, f2.id].toSorted()
        expect(pairsOf(probeBody), 'entity 2 sees ONLY its own row — never the mixed one whose other site is entity 1\'s').toEqual([[lesser, greater]])
        expect(probeBody.total_row_count).toBe(1)
        expect(probeBody.totals, 'two live geo sites, one row: fully evaluated').toEqual({
          computed: 1,
          edited: 0,
          pairs_possible: 1,
          pairs_not_evaluated: 0,
          sites_without_geo: 0,
        })
      } finally {
        if (foreignSites.length > 0) {
          await ownerPool().query('DELETE FROM travel_time_matrix WHERE site_a_id = ANY($1) OR site_b_id = ANY($1)', [foreignSites])
        }
        await second.cleanup()
      }
    })
  })

  describe('sanity — the totals are read-time, the pairs are ordered (green by design)', () => {
    it('none of the five totals is a travel_time_matrix column, and every seeded pair satisfies site_a_id < site_b_id', async () => {
      await seedWorld(app)
      const { rows: columns } = await ownerPool().query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'travel_time_matrix'`,
      )
      const names = new Set(columns.map((c) => c.column_name))
      for (const total of Object.keys(ENTITY_TOTALS)) {
        expect(names.has(total), `${total} must be computed at read time, never stored`).toBe(false)
      }
      const { rows: pairs } = await ownerPool().query<{ ok: boolean }>(
        'SELECT bool_and(site_a_id < site_b_id) AS ok FROM travel_time_matrix',
      )
      expect(pairs[0]?.ok, 'PD-114 — the fixture wrote ordered pairs').toBe(true)
    })
  })
})
