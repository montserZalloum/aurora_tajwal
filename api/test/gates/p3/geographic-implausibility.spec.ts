import { beforeEach, describe, expect, it } from 'vitest'
import { createAlertsService } from '../../../src/operations/attendance/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedSiteGeoFixture,
} from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2 — `geographic-implausibility.spec.ts`, verbatim (`gate.md:58`): "Shidiya then
 * Attarat 41 min apart with a 148 min minimum → item with both records; Qatrana adjacency
 * inside the minimum → no item; a site without geo → not evaluated." `spec.md` §2.9
 * (`FR-ATT-9`, `spec.md:351`): "two records of one person at two sites whose `in_at`
 * separation is shorter than `travel_time_matrix.minimum_minutes` → `geographic_implausibility`
 * with both records in `evidence`, never an automatic rejection."
 *
 * ## THE 148 IS THIS FILE'S OWN NUMBER, SET BY INSERT — never through `PUT /travel-matrix`
 *
 * `gate.md` §2a (`:105`, PD-123) settles a real disagreement: haversine × 1.35 ÷ 65 km/h
 * (`api/db/seed/p3/estate.ts`) reproduces spec §6's other figure EXACTLY — Shidiya↔Sahab =
 * **270 min** — and gives Shidiya↔Attarat **184**, not 148 (the straight-line legs are 216.5 km
 * and 147.5 km, ratio 1.47, against 270:148's ratio of 1.82 — no distance-proportional formula
 * produces both). 270 is the one that survives the seed; **148 stays valid only as the number
 * THIS FILE sets for its own fixture**, and the case holds under either figure because 41
 * minutes is implausible against both. So the row below is an `INSERT`, not a call through
 * `TravelMatrixService` (which this file never imports): `putTravelMatrixSchema`
 * (`device.ts:558-611`) is a `strictObject` that REFUSES a `source` field outright
 * (`device.ts:542-544` — "a pair that arrives through this endpoint is `edited` by definition
 * … `computed` is written only by the seeding job"), and a seeded row is `computed`, never
 * `edited`. `travel-matrix-symmetric.spec.ts` (wave 7) owns the `PUT` path itself and its own
 * write mechanics; this file only ever reads the table it wrote to directly.
 *
 * ## A CITATION THIS BRIEF ITSELF GOT WRONG — reported, not silently followed
 *
 * `gate.md` §2a's row for this file (`:127`) tags the "148 by INSERT, never by PUT" ruling
 * "PD-150". It is not: `DECISIONS.md`'s actual `PD-150` entry is about
 * `out-of-roster.spec.ts`'s `drainAttendanceOutOfRoster` split and never mentions the travel
 * matrix, 148, or this file. The ruling itself is sound and independently verified against the
 * tree above (the schema really does refuse `source`, at the lines cited) — only the PD number
 * `gate.md` attached to it is wrong, and no PD row anywhere in `DECISIONS.md` covers this
 * specific claim under any number. Cited here as `gate.md §2a (:127)` rather than by a PD
 * number that does not hold it.
 *
 * ## THE EVIDENCE SHAPE — a second contradiction found, not fixed
 *
 * `packages/contracts/src/attendance/device.ts:693-719` types `GeographicSeparationEvidence`
 * — `{ person_id, entry_date, earlier, later, observed_separation, required_minimum,
 * shortfall, matrix }` — as "the shape that lands in `review_queue_item.evidence`". The
 * ALREADY-SEEDED `geographic_implausibility` items disagree with it: `api/db/seed/p3/queue.ts`
 * `geographicImplausibility()` (`:607-629`) writes evidence shaped
 * `{ device_serial, raw_badge, job_no, name_ar, punched_at, entry_date, arriving_site_id,
 * previous_site_id, gap_minutes }` — none of which is a field the contract type declares. The
 * two documents agree on `subject_ref` (`{ punch_event_id }`, `queue.ts` (contracts)
 * `:139,196` and the seed's own `subjectRef: { punch_event_id: row.id }` at `:619`) and
 * disagree on everything past it. This file does not referee the disagreement — it asserts
 * against `AlertsService.geographic()`'s typed return (`GeographicCheckOutcome`,
 * `device.ts:734-759`), which is unambiguous, and writes no `review_queue_item` row at all, so
 * it never has to choose which evidence shape is real. `docs/handoffs/…shared-surface.md:447`
 * lists this file among `seedReviewQueueItemFixture`'s callers; it is not used here for exactly
 * this reason, and because the helper's own subject-ref discipline
 * (`attendance-records.ts:1031`, `SUBJECT_REF_KEYS`) would need a real `punch_event`, which a
 * from-to manual pair — the construction PD-137 licenses below — never has.
 *
 * ## PD-137 — why this file seeds no roster, and asserts nothing about out-of-roster
 *
 * `geographic-implausibility` was on the ledger's roster-cover list and PD-137 TOOK IT OFF:
 * the check reads `site_id` and `in_at` only (`GeographicEvidenceRecord`, `device.ts:674-690`)
 * and its `not_evaluated` union (`device.ts:734-759`) has no out-of-roster branch — so a record
 * with no roster proves the case exactly, and asserting `out_of_roster` or `payable_seconds`
 * here would be asserting something this file is not about. No `seedRosterCoverFixture` call
 * appears anywhere below.
 *
 * ## What this file is really guarding
 *
 * `GeographicCheckOutcome` (`device.ts:734-759`) is a three-way union, and the failure mode
 * worth guarding against is not "does it detect the obvious case" — it is a detector that
 * COLLAPSES two of the three answers into one:
 *
 *   - **IMPLAUSIBLE** — two records, two sites, a gap shorter than the minimum → one item
 *     naming BOTH records (`earlier`/`later`, ordered by `in_at`). An item naming only one
 *     record cannot be actioned — there is nothing for a supervisor to compare it against —
 *     so both ids are asserted, and asserted UNEQUAL to each other.
 *   - **PLAUSIBLE** — the negative control. Without it, a detector that flags every pair on
 *     the estate would still pass the implausible case alone. Two sites are seeded with a
 *     SMALL minimum of this file's own choosing (`gate.md`'s "Qatrana adjacency" is flavour
 *     text for "two sites close enough that a short gap is still fine" — no real coordinates
 *     for an actual Qatrana site exist anywhere in this tree, so none are claimed here; the
 *     minimum and the gap are both this file's own fixture numbers, exactly as 148 is above).
 *   - **NOT EVALUATED** — a site with no coordinates. `site.geo_lat`/`geo_lng` are
 *     "informational" for the matrix itself (`0101_org.sql:125-129`: "phase 3's travel-time
 *     matrix keys on site PAIRS, not on a computed distance"), so `site_missing_geo` has to be
 *     a fact the check looks up about the SITE, independently of whether a matrix row happens
 *     to exist. **The assertion that matters most in this file is `expect(outcome.verdict).not
 *     .toBe('plausible')` on this branch** — a detector that finds nothing wrong with a pair
 *     it never actually looked at is a false green wearing the shape of a real answer, and
 *     that is the one failure `toBe('not_evaluated')` alone does not, by itself, rule out as
 *     loudly.
 *
 * ## The boundary — two files already own, or will own, adjacent ground
 *
 * **`seed-idempotent.spec.ts:234-267`** (landed) owns the SEEDED matrix — 28 rows (`C(8,2)`),
 * zero unordered pairs, and `travel_minimum_minutes(CEM, SHD) ≤ 15` for the two co-located
 * sites. `CEM`/`SHD` there are Cementra and the Shutdown Surge — the SAME place
 * (`packages/seed-data/src/core.ts:36,43`), not "Shidiya"; this file never reads that matrix
 * or those codes, and seeds its own six sites and two rows instead, exactly as PD-150's ruling
 * (mislabelled above, but sound) requires. **`travel-matrix-symmetric.spec.ts`** (wave 7) owns
 * `PUT /travel-matrix`'s write mechanics — direction-independence, the preview, the audit trail
 * — none of which this file exercises; `TravelMatrixService` is never imported here.
 * Carried-forward 39 (the label is reused for at least three unrelated facts across this tree;
 * this is the travel-matrix one, per the handoff's own §D wave-7 note) records that a pair can
 * never be REMOVED — no `DELETE` grant, no status column, and `0` is not "not evaluated" — so
 * nothing below asserts that clearing a cell removes a pair; that claim belongs to wave 7, if
 * anywhere.
 *
 * ## Where the red comes from
 *
 * `createAlertsService()` (`records.factories.ts:14-16`) throws
 * `owedBy('AlertsService', 'P3-T08')` (`not-implemented.ts:11-13`, "`${service} is not
 * implemented yet — ${task} owes it`") the INSTANT it is called — before `.geographic()` is
 * ever reached (`AlertsService`, `index.ts:382-385`). Every "future correct behaviour" `it()`
 * below calls it as its own last line before the assertions it documents, so the one failure is
 * always that throw, never a fixture error underneath it: every `expect` ABOVE that line runs
 * today, for real, against real seeded rows, and is GREEN — each branch gets its own paired
 * "the fixture itself" test proving exactly that, the way `attribution-chain.spec.ts` splits
 * its four steps. `TravelMatrixService` throws the same way for `P3-T12`, but nothing below
 * calls it — see "THE 148 IS THIS FILE'S OWN NUMBER" above. No route in `spec.md` §4 answers a
 * `geographic_implausibility` finding directly (`AlertsService` has no HTTP surface of its
 * own — `person-day-alerts.spec.ts`, this wave's sibling, is the other caller of the same
 * factory), so this file makes no HTTP request and needs no `createTestApp()`.
 *
 * ## The harness
 *
 * `api/test/setup.ts`'s `beforeEach` truncates every business table before EACH test
 * (PD-147 corrects "per file" to "per test"; verified current at `setup.ts:128-130` — five
 * lines past where PD-147 itself cites it, `:123-126`, the same drift
 * `attribution-chain.spec.ts`'s header already records). `legal_entity` survives truncation
 * (`setup.ts:57`, PD-148/R-16), but nothing below reads `ot_authorization_gate_from` or
 * `sync_staleness_window_days`, so `withAttendanceSettings` is not needed. Nothing here imports
 * a heavy corpus (R-21's one-`it()`-per-import exception names `c1`, `c3`, `no-silent-cleaning`,
 * `pairing-rate`, `c5`, `c6` — not this file), so each branch below rebuilds its own small
 * world in its own `beforeEach`.
 */

describe('geographic-implausibility · IMPLAUSIBLE — Shidiya then Attarat, 41 min apart, a 148-min minimum (gate.md:58)', () => {
  type World = {
    personId: string
    shidiyaSiteId: string
    attaratSiteId: string
    earlierRecordId: string
    laterRecordId: string
    entryDate: string
  }
  let world!: World

  const ENTRY_DATE = '2026-08-10'

  beforeEach(async () => {
    const org = await seedOrgFixture()

    // Real published coordinates (`packages/seed-data/src/core.ts:37,42` — JPMC/الشيدية and
    // العطارات), used only so a reader who checks does not find an invented location. They do
    // not drive the outcome: `0101_org.sql:125-129` — "the coordinates are informational
    // here; phase 3's travel-time matrix keys on site PAIRS, not on a computed distance" — and
    // every minimum below is set by this file's own INSERT regardless of them.
    const shidiya = await seedSiteGeoFixture({
      code: 'GEOIMP-SHIDIYA',
      nameAr: 'الشديّة (فحص جغرافي)',
      lat: 29.9333,
      lng: 36.2333,
    })
    const attarat = await seedSiteGeoFixture({
      code: 'GEOIMP-ATTARAT',
      nameAr: 'العطارات (فحص جغرافي)',
      lat: 31.25,
      lng: 36.4167,
    })

    const [siteAId, siteBId] = [shidiya.id, attarat.id].toSorted()
    await ownerPool().query(
      `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
       VALUES ($1, $2, 148, 'computed')`,
      [siteAId, siteBId],
    )

    const person = await seedPersonFixture()
    // One person, two contracts, one entry day — the exact construction the seed's own
    // generator deliberately AVOIDS for its 251 real contracts (`gate.md` §2a, the
    // P3-T04/PD-124 row): "a SECONDARY contract is seeded only on days its holder's primary is
    // not working — otherwise the generator would seed one person a full shift at two sites on
    // one date, manufacturing the `geographic_implausibility` the detector exists to find."
    // This file manufactures exactly that, on purpose.
    const primary = await seedContractFixture({
      personId: person.id,
      siteId: shidiya.id,
      departmentId: org.openDepartmentId,
      isPrimary: true,
    })
    const secondary = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: attarat.id,
      departmentId: org.openDepartmentId,
    })

    // PD-137: no `seedRosterCoverFixture` call — see the header. Both records land
    // `out_of_roster = true` and `payable_seconds = 0`; neither is asserted on.
    const earlierRecord = await seedAttendanceRecordFixture({
      employmentContractId: primary.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T06:00:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T14:00:00+03:00`,
    })
    // 41 minutes after the first record's `in_at` — `gate.md`'s own figure (`gate.md:58`).
    const laterRecord = await seedAttendanceRecordFixture({
      employmentContractId: secondary.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T06:41:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T14:41:00+03:00`,
    })

    world = {
      personId: person.id,
      shidiyaSiteId: shidiya.id,
      attaratSiteId: attarat.id,
      earlierRecordId: earlierRecord.id,
      laterRecordId: laterRecord.id,
      entryDate: ENTRY_DATE,
    }
  })

  it('the fixture itself: 148 minutes by this file’s own INSERT, two records 41 minutes apart at two different sites — GREEN, no service involved', async () => {
    // `travel_minimum_minutes` (migration `0304:208-213`) already ships — this proves the
    // fixture wrote a row it can read, not that anything about the check works yet.
    const { rows: minutes } = await ownerPool().query<{ minutes: number | null }>(
      `SELECT travel_minimum_minutes($1, $2) AS minutes`,
      [world.shidiyaSiteId, world.attaratSiteId],
    )
    expect(minutes[0]?.minutes).toBe(148)

    const { rows: records } = await ownerPool().query<{
      id: string
      site_id: string
      manual_in_at_epoch: string
    }>(
      `SELECT id, site_id, extract(epoch from manual_in_at)::text AS manual_in_at_epoch
         FROM attendance_record
        WHERE id = ANY($1::text[])`,
      [[world.earlierRecordId, world.laterRecordId]],
    )
    const earlier = records.find((row) => row.id === world.earlierRecordId)
    const later = records.find((row) => row.id === world.laterRecordId)
    expect(earlier?.site_id, 'the earlier record sits at Shidiya').toBe(world.shidiyaSiteId)
    expect(later?.site_id, 'the later record sits at Attarat').toBe(world.attaratSiteId)
    // The gap really is 41 minutes (2460 s) — read back from the row, not from the two literal
    // strings above, so a typo in either `manualInAt` would fail HERE rather than silently
    // changing what the (currently unreachable) detector would have been asked to judge.
    const gapSeconds = Number(later?.manual_in_at_epoch) - Number(earlier?.manual_in_at_epoch)
    expect(gapSeconds).toBe(41 * 60)
  })

  it('AlertsService.geographic() would answer implausible, naming BOTH records — RED, P3-T08 owes AlertsService', async () => {
    const alerts = createAlertsService()
    const outcome = await alerts.geographic(world.personId, world.entryDate, await defaultLegalEntityId())

    if (outcome.verdict !== 'implausible') {
      throw new Error(`geographic-implausibility: expected 'implausible', got '${outcome.verdict}'`)
    }
    // Both records named, and distinct — an item naming one record cannot be actioned.
    expect(outcome.earlier.attendance_record_id).toBe(world.earlierRecordId)
    expect(outcome.later.attendance_record_id).toBe(world.laterRecordId)
    expect(outcome.earlier.attendance_record_id).not.toBe(outcome.later.attendance_record_id)
    expect(outcome.earlier.site_id).toBe(world.shidiyaSiteId)
    expect(outcome.later.site_id).toBe(world.attaratSiteId)
    expect(outcome.observed_separation).toEqual({ seconds: 41 * 60 })
    expect(outcome.required_minimum).toEqual({ seconds: 148 * 60 })
    // `required_minimum − observed_separation`, positive by construction (`device.ts:715-716`).
    expect(outcome.shortfall).toEqual({ seconds: 148 * 60 - 41 * 60 })
    expect(outcome.matrix.minimum_minutes).toBe(148)
    expect(outcome.matrix.source).toBe('computed')
    expect(outcome.matrix.updated_by, 'a computed row has no human editor').toBeNull()
  })
})

describe('geographic-implausibility · PLAUSIBLE — the negative control (gate.md:58’s "Qatrana adjacency")', () => {
  type World = {
    personId: string
    northSiteId: string
    southSiteId: string
    earlierRecordId: string
    laterRecordId: string
    entryDate: string
  }
  let world!: World

  const ENTRY_DATE = '2026-08-11'

  beforeEach(async () => {
    const org = await seedOrgFixture()

    // Not a real place. `gate.md`'s "Qatrana adjacency" names an example of two sites close
    // enough together that even a short gap is still plausible; no coordinates for an actual
    // Qatrana site exist anywhere in this tree, so none are claimed here (CONVENTIONS §5 — no
    // golden number from prose, and that includes not inventing one of our own dressed up as
    // real). The pair and its minimum are this file's own fixture, exactly as 148 is above.
    const north = await seedSiteGeoFixture({ code: 'GEOIMP-ADJ-N', lat: 31.26, lng: 36.05 })
    const south = await seedSiteGeoFixture({ code: 'GEOIMP-ADJ-S', lat: 31.24, lng: 36.06 })

    const [siteAId, siteBId] = [north.id, south.id].toSorted()
    // 15 minutes — small on purpose: without a plausible case, a detector that flags EVERY
    // pair on the estate would still satisfy the implausible test above on its own.
    await ownerPool().query(
      `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
       VALUES ($1, $2, 15, 'computed')`,
      [siteAId, siteBId],
    )

    const person = await seedPersonFixture()
    const primary = await seedContractFixture({
      personId: person.id,
      siteId: north.id,
      departmentId: org.openDepartmentId,
      isPrimary: true,
    })
    const secondary = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: south.id,
      departmentId: org.openDepartmentId,
    })

    const earlierRecord = await seedAttendanceRecordFixture({
      employmentContractId: primary.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T06:00:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T14:00:00+03:00`,
    })
    // 20 minutes later — clears the 15-minute minimum comfortably (§2.9: implausible only
    // when the gap is SHORTER than the minimum), so the margin does not turn on a `>` vs `>=`
    // reading at the boundary.
    const laterRecord = await seedAttendanceRecordFixture({
      employmentContractId: secondary.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T06:20:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T14:20:00+03:00`,
    })

    world = {
      personId: person.id,
      northSiteId: north.id,
      southSiteId: south.id,
      earlierRecordId: earlierRecord.id,
      laterRecordId: laterRecord.id,
      entryDate: ENTRY_DATE,
    }
  })

  it('the fixture itself: 15 minutes by this file’s own INSERT, and a 20-minute gap that clears it — GREEN, no service involved', async () => {
    const { rows: minutes } = await ownerPool().query<{ minutes: number | null }>(
      `SELECT travel_minimum_minutes($1, $2) AS minutes`,
      [world.northSiteId, world.southSiteId],
    )
    expect(minutes[0]?.minutes).toBe(15)

    // The negative control is only a control if the two records really landed at two
    // DIFFERENT sites and really are 20 minutes apart — otherwise `seedContractFixture`
    // resolving both to one site would turn this into a same-site pair (whose contract answer
    // is `not_evaluated`/`same_site`, `device.ts:755-756`, never `plausible`), and the RED
    // test below would then be failing against a CORRECT implementation. Read back from the
    // row, not from the literals above, exactly as the IMPLAUSIBLE branch does.
    const { rows: records } = await ownerPool().query<{
      id: string
      site_id: string
      manual_in_at_epoch: string
    }>(
      `SELECT id, site_id, extract(epoch from manual_in_at)::text AS manual_in_at_epoch
         FROM attendance_record
        WHERE id = ANY($1::text[])`,
      [[world.earlierRecordId, world.laterRecordId]],
    )
    const earlier = records.find((row) => row.id === world.earlierRecordId)
    const later = records.find((row) => row.id === world.laterRecordId)
    expect(earlier?.site_id, 'the earlier record sits at the north site').toBe(world.northSiteId)
    expect(later?.site_id, 'the later record sits at the south site').toBe(world.southSiteId)
    const gapSeconds = Number(later?.manual_in_at_epoch) - Number(earlier?.manual_in_at_epoch)
    expect(gapSeconds).toBe(20 * 60)
  })

  it('AlertsService.geographic() would answer plausible — no item — RED, P3-T08 owes AlertsService', async () => {
    const alerts = createAlertsService()
    const outcome = await alerts.geographic(world.personId, world.entryDate, await defaultLegalEntityId())

    if (outcome.verdict !== 'plausible') {
      throw new Error(`geographic-implausibility: expected 'plausible', got '${outcome.verdict}'`)
    }
    expect(outcome.observed_separation).toEqual({ seconds: 20 * 60 })
    expect(outcome.required_minimum).toEqual({ seconds: 15 * 60 })
    expect(outcome.matrix.minimum_minutes).toBe(15)
  })
})

describe('geographic-implausibility · NOT EVALUATED — a site without geo, and never silently reported as plausible (gate.md:58)', () => {
  type World = {
    personId: string
    withGeoSiteId: string
    noGeoSiteId: string
    entryDate: string
  }
  let world!: World

  const ENTRY_DATE = '2026-08-12'

  beforeEach(async () => {
    const org = await seedOrgFixture()

    const withGeo = await seedSiteGeoFixture({ code: 'GEOIMP-HASGEO', lat: 29.9333, lng: 36.2333 })
    // `org.siteId` (`seedOrgFixture`, `p1/index.ts:232-346`) carries NO geo columns — its own
    // INSERT (`:279-292`) never sets `geo_lat`/`geo_lng`, exactly as every real `site` row
    // never did before P3-T04 filled the seeded eight (PD-123, `gate.md` §2a `:105`). No
    // `travel_time_matrix` row is inserted for this pair AT ALL: a genuinely geo-less site
    // could never have earned a `computed` row from the seeding job, and this test is about
    // that fact, not about whether some operator has since typed a number in anyway.
    const noGeoSiteId = org.siteId

    const person = await seedPersonFixture()
    const primary = await seedContractFixture({
      personId: person.id,
      siteId: withGeo.id,
      departmentId: org.openDepartmentId,
      isPrimary: true,
    })
    const secondary = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: noGeoSiteId,
      departmentId: org.openDepartmentId,
    })

    await seedAttendanceRecordFixture({
      employmentContractId: primary.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T06:00:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T14:00:00+03:00`,
    })
    // The gap (45 min) is deliberately irrelevant: whatever it were, geo absence must win.
    await seedAttendanceRecordFixture({
      employmentContractId: secondary.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T06:45:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T14:45:00+03:00`,
    })

    world = { personId: person.id, withGeoSiteId: withGeo.id, noGeoSiteId, entryDate: ENTRY_DATE }
  })

  it('the fixture itself: one site with real coordinates, one with none, and no matrix row for the pair — GREEN, no service involved', async () => {
    const { rows: geo } = await ownerPool().query<{ geo_lat: string | null; geo_lng: string | null }>(
      `SELECT geo_lat, geo_lng FROM site WHERE id = $1`,
      [world.noGeoSiteId],
    )
    expect(geo[0]?.geo_lat).toBeNull()
    expect(geo[0]?.geo_lng).toBeNull()

    // `travel_minimum_minutes` (migration `0304:208-213`) returns NULL for an absent pair —
    // its own COMMENT (`:215-217`) says the geographic check "must treat [it] as «not
    // evaluated» and never as zero." Green today: the function ships: this fixture simply
    // never gave it a row to find.
    const { rows: minutes } = await ownerPool().query<{ minutes: number | null }>(
      `SELECT travel_minimum_minutes($1, $2) AS minutes`,
      [world.withGeoSiteId, world.noGeoSiteId],
    )
    expect(minutes[0]?.minutes).toBeNull()
  })

  it('AlertsService.geographic() would answer not_evaluated, never plausible — RED, P3-T08 owes AlertsService', async () => {
    const alerts = createAlertsService()
    const outcome = await alerts.geographic(world.personId, world.entryDate, await defaultLegalEntityId())

    // "NOT EVALUATED" IS NOT "PLAUSIBLE" (`device.ts:724-728`) — asserted as its own named
    // expectation, ahead of the narrowing below, so a detector that reports `plausible` for a
    // pair it never looked at fails on THIS line with a message that says so, not on a generic
    // thrown error two lines later.
    expect(outcome.verdict, 'a pair the check could not judge must not read as fine').not.toBe('plausible')

    if (outcome.verdict !== 'not_evaluated') {
      throw new Error(`geographic-implausibility: expected 'not_evaluated', got '${outcome.verdict}'`)
    }
    expect(outcome.reason).toBe('site_missing_geo')
    expect([outcome.site_a_id, outcome.site_b_id].toSorted()).toEqual(
      [world.withGeoSiteId, world.noGeoSiteId].toSorted(),
    )
  })
})
