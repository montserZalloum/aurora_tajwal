import type { TravelMatrixWriteResult } from '@tajwal/contracts'
import { putTravelMatrixSchema } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedSiteGeoFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:68`, verbatim: «`PUT` on (A,B) is readable as (B,A); computed defaults from
 * `site.geo`; audited.»
 *
 * ## THE NUMBER THIS FILE DOES NOT ASSERT, and why (PD-114, PD-123; §2a:105/:127, R-29)
 *
 * Three sources give three different travel-time formulas, and one names the wrong PAIR:
 * `0304`'s own `COMMENT ON TABLE travel_time_matrix` (`:198-201`) and `spec.md:481` both say
 * great-circle ÷ 70 km/h; `api/db/seed/p3/estate.ts` uses a `ROAD_FACTOR` of 1.35 and an
 * `AVG_ROAD_SPEED_KMH` of 65 (PD-123, `DECISIONS.md:281`) — which reproduces spec §6's OTHER
 * figure exactly, Shidiya↔Sahab = **270 min**, and gives Shidiya↔Attarat **184**, not
 * `gate.md`'s **148**; and `estate.ts`'s own header claims its pair "reproduces spec §6's
 * 270-minute **Sahab↔Attarat** figure" — Attarat↔Sahab is **99**, off by nearly 3×, in the one
 * prose sentence a test author would open for a golden number, asserted by nothing. So this
 * file writes an ARBITRARY value on (A,B), reads it back on (B,A), and asserts THAT
 * (CONVENTIONS §5:88 — "golden numbers come from the corpus, never from the implementation").
 * No number below is a claim about geography, distance, or a road anyone has driven.
 *
 * ## A CITATION `gate.md` ITSELF GETS WRONG — reported here too, not only by the file that
 * ## found it first
 *
 * `gate.md` §2a's row for `travel-matrix-symmetric`/`geographic-implausibility` (`:127`) tags
 * the "write mechanics only" ruling **"PD-150"**. It is not: `DECISIONS.md:348`'s actual
 * `PD-150` is about `out-of-roster.spec.ts`'s `drainAttendanceOutOfRoster` split and never
 * mentions the travel matrix, 148, or either of these two files. `geographic-implausibility
 * .spec.ts` (landed, wave 4) already reports the identical mismatch in its own header — this
 * file independently re-verified it against the current tree (both citations checked above)
 * and found the same thing: the RULING is sound (verified against `device.ts` at the lines
 * cited below), only the PD number `gate.md` attached to it is wrong, and no PD row anywhere
 * in `DECISIONS.md` covers this specific claim under any number. Cited here as `gate.md §2a
 * (:127)` and the handoff's own **R-29** (`2026-09-04-p3-t03a-shared-surface.md:1117-1123`),
 * never as "PD-150".
 *
 * ## What this file is really guarding
 *
 * `putTravelMatrixSchema`'s `superRefine` (`device.ts:558-611`, the refinement itself at
 * `:579-609`) is what makes «symmetric update» a property of the KEY rather than of the
 * caller's discipline: `travel_time_matrix` stores only the ordered pair
 * (`CHECK (site_a_id < site_b_id)`, `0304:195`, PD-114) so `(B,A)` cannot exist as a second
 * row that might drift from `(A,B)`. **The most likely WRONG implementation of "symmetric
 * update" is a service that "supports" it by accepting both directions of one pair in one
 * body** — which is exactly what the schema already refuses, so that refusal is this file's
 * first and cheapest assertion, and it is GREEN today: nothing about it depends on P3-T12.
 * `travelMatrixQuerySchema` (`device.ts:526-530`) carries only a `site` filter, so the actual
 * READ-BACK this file's title promises has no HTTP path at all — it goes through
 * `travel_minimum_minutes(a, b)` (`0304:208-213`), which resolves `LEAST`/`GREATEST` itself
 * and returns NULL for a pair with no row — the "not evaluated" answer, never zero.
 *
 * «COMPUTED DEFAULTS FROM `site.geo`» is a SEED-TIME fact, not a live one: nothing in
 * `device.ts`, `0304`, or `spec.md:481` describes a per-request computation — the seed job
 * (`api/db/seed/p3/estate.ts`) is the only writer of `source = 'computed'` rows, for the real
 * eight-site estate, and `seed-idempotent.spec.ts:234-267` already owns asserting that it did
 * (28 rows, zero unordered, `travel_minimum_minutes(CEM, SHD) ≤ 15`). This file does not
 * duplicate that: it demonstrates the SHAPE — a pair between two geo-carrying sites CAN hold
 * a `'computed'` row, a site with no coordinates has none at all — with its own two-site
 * fixture and its own INSERT, exactly the pattern `geographic-implausibility.spec.ts` already
 * uses for its own 148. Presence only. Never the minutes.
 *
 * «AUDITED» — a matrix edit is a write (CONVENTIONS §4:78, the one error envelope; §4:73,
 * every mutating endpoint). `TravelMatrixWriteResult` (`device.ts:656-669`) carries no
 * `audit_event_id` the way `ReviewQueueActionResult.audit_event_id` does
 * (`queue-actions.spec.ts:28-29`) — no ruling names that convention for this endpoint — so
 * the row below is found by actor, the way `site-profile-apply.spec.ts:483-497` already reads
 * back an `apply()` that hands back no id either ("one apply, one audit event", `entity_type`
 * asserted as one of the plausible values rather than invented).
 *
 * ## Carried-forward 39 — what this file deliberately does NOT assert
 *
 * A pair can never be REMOVED: no `DELETE`/`TRUNCATE` grant on `travel_time_matrix`
 * (`0304:219-227`), no status column, and `0` is not "not evaluated" — it is a claim about a
 * two-minute drive. Nothing below tries to clear a cell or asserts that doing so deletes a
 * row.
 *
 * ## Where the red comes from
 *
 * `AttendanceDeviceModule` is registered EMPTY (`attendance-device.module.ts:19`,
 * `app.module.ts:120`), so `PUT /api/travel-matrix` 404s in the real error envelope today —
 * `createTravelMatrixService()` would throw `owedBy('TravelMatrixService', 'P3-T12')`
 * (`devices.factories.ts:10-12`, `not-implemented.ts:11-13`) the instant a controller called
 * it, but no controller exists to call it yet. Every HTTP assertion below is written against
 * the FUTURE response — 200 with the real `TravelMatrixWriteResult`, 422 for the refused body
 * — never against today's 404. The schema-level block and the "computed default" block are
 * GREEN today: `putTravelMatrixSchema`, `travel_time_matrix`, and `travel_minimum_minutes`
 * are all already shipped.
 *
 * ## Boundary — two files this one does not re-prove
 *
 * `seed-idempotent.spec.ts:234-267` (landed) owns the SEEDED matrix — the real 28 rows and
 * the CEM/SHD minimum. `geographic-implausibility.spec.ts` (landed, wave 4) owns the
 * detector (`AlertsService.geographic()`) and sets its own 148 by INSERT, never through this
 * endpoint (`putTravelMatrixSchema` refuses a `source` field outright — `device.ts:542-544` —
 * "a pair that arrives through this endpoint is `edited` by definition"); neither file is
 * imported here and neither of their site codes or values is reused. This file owns the
 * WRITE PATH only: the schema's own refusal, the write-then-read-back through the ordered
 * key, the preview/apply split (CONVENTIONS §4:76 — "no bulk change without a preview"), and
 * the audit trail. `PD-159` (`DECISIONS.md:367`, the handoff's own **R-24**) is why every
 * body below is shaped `{ pairs, preview }` and every path starts `/api` — never spec.md §4's
 * bare-array sketch (`spec.md:452`).
 *
 * ## Every line reference above, verified against this tree on 2026-09-05
 *
 * All current. None had moved since `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md` and
 * `gate.md` §2a were written, except the PD-150 mislabelling reported above (which is not a
 * drift — it was already wrong when written).
 */

/** `putTravelMatrixSchema`'s own response shape (`device.ts:656-669`), read straight off the
 *  wire — never retyped by hand, so a contract change here fails this file at compile time
 *  rather than silently asserting against a shape that moved. */
type TravelMatrixWriteResultBody = TravelMatrixWriteResult

type ErrorEnvelope = {
  code: string
  message_ar: string
  message_en: string
  details: Record<string, unknown>
  trace_id: string
}

/**
 * The house pattern for a route this wave has not registered a controller for yet
 * (`inv-21.spec.ts:257-303`; the simpler form already replicated by `manual-from-to.spec.ts`
 * and `grace-vs-discretion.spec.ts` under the same name — no shared support file per
 * R-21/PD-147, so this is a fourth copy, not an import). `allowed` names every status this
 * request can legitimately answer with TODAY (404) or once P3-T12 registers
 * `AttendanceDeviceModule`'s controller. 403 and 500 are excluded unconditionally: `asStaff()`
 * already grants `attendance.travel_matrix.manage` (`authz/matrix.ts:291`, PD-164), so a
 * permission failure cannot masquerade as either outcome, and an empty module cannot 500
 * (handoff §B.4). Whenever the answer is not yet `future`, it must be the one error envelope
 * (CONVENTIONS §4:78) — never a bare status a wrong URL or a dropped connection could also
 * produce.
 */
function assertSanity(
  response: { status: number; text: string; body: unknown },
  allowed: readonly number[],
  future: number,
  label: string,
): void {
  expect(allowed, response.text).toContain(response.status)
  expect(
    response.status,
    "not a permission failure wearing this outcome's clothes (PD-164)",
  ).not.toBe(403)
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (handoff §B.4)",
  ).not.toBe(500)
  if (response.status !== future) {
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted()).toEqual([
      'code',
      'details',
      'message_ar',
      'message_en',
      'trace_id',
    ])
    expect(typeof envelope.code, 'the code is a string, never a bare HTTP number').toBe('string')
    expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
  }
  expect(response.status, `${label}: got ${response.status} (${response.text})`).toBe(future)
}

describe('travel-matrix-symmetric — gate.md:68 and §2a:127 (mistagged "PD-150"); PD-114, PD-123, PD-159/R-29', () => {
  describe('putTravelMatrixSchema.superRefine — refuses BOTH directions of one pair in one body (device.ts:558-611, :579-609) — already shipped, GREEN', () => {
    it('(A,B) then (B,A) in the same request: refused, and the issue names the whole SECOND pair', () => {
      // The most likely wrong implementation of "symmetric update" is a service that
      // "supports" it by letting the caller send both directions — which is precisely the
      // drift PD-114 abolished by making the table represent only the ordered pair, and
      // precisely what this refusal exists to keep abolished at the request boundary too.
      const result = putTravelMatrixSchema.safeParse({
        pairs: [
          { site_a: 'TMS-SCHEMA-A', site_b: 'TMS-SCHEMA-B', minimum_minutes: 10 },
          { site_a: 'TMS-SCHEMA-B', site_b: 'TMS-SCHEMA-A', minimum_minutes: 20 },
        ],
      })
      expect(
        result.success,
        'device.ts:598-607: "both directions of one pair in one body collapse to one row, ' +
          'and the last one silently wins"',
      ).toBe(false)
      if (result.success) return
      expect(
        result.error.issues.some(
          (issue) => issue.path.length === 2 && issue.path[0] === 'pairs' && issue.path[1] === 1,
        ),
        'the whole second pair is the issue (device.ts:598-607) — not a single field of it, ' +
          'the way the same-site refusal at :582-592 names `site_b` specifically',
      ).toBe(true)
    })

    it('one direction of a pair, once, is accepted — the refusal is about the DUPLICATE, not about a body naming two pairs', () => {
      const result = putTravelMatrixSchema.safeParse({
        pairs: [
          { site_a: 'TMS-SCHEMA-A', site_b: 'TMS-SCHEMA-B', minimum_minutes: 10 },
          { site_a: 'TMS-SCHEMA-C', site_b: 'TMS-SCHEMA-D', minimum_minutes: 20 },
        ],
      })
      expect(result.success).toBe(true)
    })
  })

  describe('"computed defaults from site.geo" (gate.md:68) — the SHAPE, never the minutes', () => {
    it('documents the seeded travel formula in the database comment (spec.md:180, PD-123)', async () => {
      const { rows } = await ownerPool().query<{ comment: string | null }>(
        `SELECT obj_description('travel_time_matrix'::regclass, 'pg_class') AS comment`,
      )
      expect(rows[0]?.comment).toContain('haversine distance × a road factor of 1.35 ÷ 65 km/h')
    })

    it('a pair between two sites that both carry coordinates CAN hold a computed row; a site with none has no row at all — NULL, never zero', async () => {
      const withGeoA = await seedSiteGeoFixture({ code: 'TMS-GEO-A', lat: 31.9, lng: 35.9 })
      const withGeoB = await seedSiteGeoFixture({ code: 'TMS-GEO-B', lat: 30.9, lng: 35.6 })
      // Neither `lat` nor `lng` given — `seedSiteGeoFixture` (`p1/index.ts:398-434`) leaves
      // both NULL together rather than defaulting one, exactly the pairing
      // `attendance-records.ts`'s own `site_missing_geo` reason depends on.
      const noGeo = await seedSiteGeoFixture({ code: 'TMS-NOGEO' })

      const { rows: sites } = await ownerPool().query<{
        id: string
        geo_lat: string | null
        geo_lng: string | null
      }>(`SELECT id, geo_lat, geo_lng FROM site WHERE id = ANY($1::text[])`, [
        [withGeoA.id, withGeoB.id, noGeo.id],
      ])
      const byId = new Map(sites.map((site) => [site.id, site]))
      expect(byId.get(withGeoA.id)?.geo_lat, 'the fixture wrote coordinates for this one').not.toBeNull()
      expect(byId.get(withGeoB.id)?.geo_lat).not.toBeNull()
      expect(
        byId.get(noGeo.id)?.geo_lat,
        'this site is geo-less on purpose — options.lat/lng both omitted',
      ).toBeNull()
      expect(byId.get(noGeo.id)?.geo_lng).toBeNull()

      // No live per-request computation exists anywhere in the contract or the migrations
      // (`spec.md:481`, `device.ts`, `0304`) — "computed" is a SEED-TIME classification of
      // `source`, written once by `api/db/seed/p3/estate.ts` for the real eight-site estate,
      // which `seed-idempotent.spec.ts:234-267` already owns (28 rows, the CEM/SHD minimum).
      // This is this file's OWN fixture, demonstrating the shape at the row/function level —
      // exactly the pattern `geographic-implausibility.spec.ts` already uses for its own 148
      // — never a claim that a service computes anything live, and never a number from that
      // real matrix.
      const [lesser, greater] = [withGeoA.id, withGeoB.id].toSorted()
      await ownerPool().query(
        `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
         VALUES ($1, $2, 30, 'computed')`,
        [lesser, greater],
      )

      const { rows: present } = await ownerPool().query<{ minutes: number | null }>(
        `SELECT travel_minimum_minutes($1, $2) AS minutes`,
        [withGeoA.id, withGeoB.id],
      )
      expect(
        present[0]?.minutes,
        'a pair whose two sites both carry coordinates CAN hold a default — presence only, ' +
          'never which number (that is seed-idempotent.spec.ts:234-267\'s claim, not this file\'s)',
      ).not.toBeNull()

      const { rows: absent } = await ownerPool().query<{ minutes: number | null }>(
        `SELECT travel_minimum_minutes($1, $2) AS minutes`,
        [noGeo.id, withGeoA.id],
      )
      expect(
        absent[0]?.minutes,
        '0304:215-217: NULL means the pair is not in the matrix — never zero, never "plausible"',
      ).toBeNull()
    })
  })

  describe('PUT /api/travel-matrix — write mechanics (RED until P3-T12 registers the controller)', () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('an arbitrary value written on (A,B) — sent in the UNSORTED order — is readable as (B,A) through travel_minimum_minutes, and the write is audited', async () => {
      const siteX = await seedSiteGeoFixture({ code: 'TMS-WRITE-X' })
      const siteY = await seedSiteGeoFixture({ code: 'TMS-WRITE-Y' })
      // PD-114 / `0304:195`: the table's own CHECK enforces `site_a_id < site_b_id`. The
      // request below is sent in the OPPOSITE order — the greater id first — on purpose: an
      // implementation that forgot to sort the pair before the INSERT would raise a Postgres
      // `23514` against exactly this body and never against one that happened to already
      // arrive sorted, which is precisely the bug a same-order-only test could not catch.
      // Which of siteX/siteY sorts lower is not predicted here — it is read back from the two
      // real ids `seedSiteGeoFixture` just returned.
      const [lesser, greater] = [siteX.id, siteY.id].toSorted()
      // 77 minutes: arbitrary, chosen by this file. Never a claim about geography — see the
      // header's "THE NUMBER THIS FILE DOES NOT ASSERT".
      const MINUTES = 77

      const { agent, userAccountId }: { agent: Agent; userAccountId: string } = await app.asStaff()
      const response = await agent.put('/api/travel-matrix').send({
        pairs: [{ site_a: greater, site_b: lesser, minimum_minutes: MINUTES }],
        preview: false,
      })
      assertSanity(
        response,
        [404, 200],
        200,
        'PUT /api/travel-matrix (arbitrary pair, request sent in the unsorted order)',
      )

      const body = response.body as TravelMatrixWriteResultBody
      expect(body.applied, 'preview:false — this call actually writes').toBe(true)
      expect(body.total_row_count).toBe(1)
      expect(body.totals).toEqual({ created: 1, updated: 0, unchanged: 0 })
      const row = body.rows[0]
      expect(row, 'no row came back for the one pair in the request').toBeDefined()
      if (!row) return
      // The WRITER re-orders it (PD-114) — the stored pair is (lesser, greater) regardless
      // of which order the request named the two sites in.
      expect(row.site_a_id, "PD-114: the writer orders the pair, never the caller's request").toBe(
        lesser,
      )
      expect(row.site_b_id).toBe(greater)
      expect(row.outcome, 'no row existed for this pair before this call').toBe('created')
      expect(
        row.previous_minimum_minutes,
        'device.ts:663-664: NULL on created — not evaluated before, never zero',
      ).toBeNull()
      expect(row.minimum_minutes).toBe(MINUTES)

      // THE READ-BACK, in the OPPOSITE order from the one just asserted above — (B,A), not
      // (A,B). `travelMatrixQuerySchema` (device.ts:526-530) has only a `site` filter, so
      // `travel_minimum_minutes` (0304:208-213) is the only read path for one named pair —
      // not a second write, not a fixture. This is what "PUT on (A,B) is readable as (B,A)"
      // (gate.md:68) actually claims.
      const { rows: minutes } = await ownerPool().query<{ minutes: number | null }>(
        `SELECT travel_minimum_minutes($1, $2) AS minutes`,
        [greater, lesser],
      )
      expect(minutes[0]?.minutes, 'read back in the reverse of the write order').toBe(MINUTES)

      // AUDITED (gate.md:68's third clause). `TravelMatrixWriteResult` (device.ts:656-669)
      // carries no `audit_event_id` the way `ReviewQueueActionResult.audit_event_id` does
      // (queue-actions.spec.ts:28-29) — no ruling names that convention for this endpoint —
      // so the row is found by actor, exactly as `site-profile-apply.spec.ts:483-497` already
      // reads back an `apply()` that hands back no id either ("one apply, one audit event").
      // Truncation is per TEST (PD-147), so one PUT above means exactly one row here.
      const { rows: auditRows } = await ownerPool().query<{
        actor_id: string | null
        action: string
      }>(`SELECT actor_id, action FROM audit_event WHERE actor_id = $1`, [userAccountId])
      expect(
        auditRows,
        'a matrix edit is a write; CONVENTIONS §4 makes every write auditable — ' +
          'site-profile-apply.spec.ts:492\'s own precedent for "one write, one audit_event"',
      ).toHaveLength(1)
      expect(auditRows[0]?.actor_id, 'the ACTOR who called the endpoint').toBe(userAccountId)
      // 'create' matches the response's own outcome vocabulary; 'update' is accepted too — no
      // ruling names which of audit_event.action's CHECK values (0004_audit.sql:52-54) this
      // write uses, and CONVENTIONS §5:88 forbids inventing the one this file did not find
      // named anywhere.
      expect(
        ['create', 'update'],
        `unexpected audit_event.action ${auditRows[0]?.action}`,
      ).toContain(auditRows[0]?.action)
    })

    it('preview:true validates and previews the SAME shape, and writes NOTHING (CONVENTIONS §4:76, device.ts:550-556)', async () => {
      const siteX = await seedSiteGeoFixture({ code: 'TMS-PREVIEW-X' })
      const siteY = await seedSiteGeoFixture({ code: 'TMS-PREVIEW-Y' })
      const [lesser, greater] = [siteX.id, siteY.id].toSorted()
      const MINUTES = 55

      const { agent }: { agent: Agent } = await app.asStaff()
      const response = await agent.put('/api/travel-matrix').send({
        pairs: [{ site_a: siteX.id, site_b: siteY.id, minimum_minutes: MINUTES }],
        preview: true,
      })
      assertSanity(response, [404, 200], 200, 'PUT /api/travel-matrix (preview:true)')

      const body = response.body as TravelMatrixWriteResultBody
      expect(body.applied, 'device.ts:556: preview:true WRITES NOTHING').toBe(false)
      const row = body.rows[0]
      expect(row, 'a preview still reports what WOULD happen, per pair in the request').toBeDefined()
      expect(row?.outcome).toBe('created')
      expect(row?.minimum_minutes).toBe(MINUTES)

      // Not the flag alone — the table itself. A preview that is "applied: false" only in the
      // response and still inserts the row would satisfy every assertion above this one.
      const { rows: stored } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM travel_time_matrix WHERE site_a_id = $1 AND site_b_id = $2`,
        [lesser, greater],
      )
      expect(Number(stored[0]?.n), 'preview:true must not write').toBe(0)
    })

    it('both directions of one pair in the same body are refused with 422 — the schema wired to the real route, never silently collapsed to the last one', async () => {
      const { agent }: { agent: Agent } = await app.asStaff()
      const response = await agent.put('/api/travel-matrix').send({
        pairs: [
          { site_a: 'TMS-DUP-A', site_b: 'TMS-DUP-B', minimum_minutes: 30 },
          { site_a: 'TMS-DUP-B', site_b: 'TMS-DUP-A', minimum_minutes: 999 },
        ],
      })
      // The site ids need not resolve to real rows: `putTravelMatrixSchema`'s `superRefine`
      // runs on the request shape alone (device.ts:579-609), before any lookup — the same
      // reason `manual-from-to.spec.ts`'s schema-level block needs no fixture either.
      assertSanity(
        response,
        [404, 422],
        422,
        'PUT /api/travel-matrix (both directions of one pair, one body)',
      )
    })
  })
})
