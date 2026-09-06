import type { CleaningReportResponse, PunchEventRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createQueueService, createResolutionService } from '../../src/operations/attendance/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { fixtureId } from '../fixtures/p0/index.js'
import { seedOrgFixture, seedPersonFixture, seedSightingFixture } from '../fixtures/p1/index.js'
import {
  ensureCorpusDevicesFixture,
  seedCorpusIdentitiesFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedReviewQueueItemFixture,
  type SeedPunchEventRow,
  type SeededPunchEvent,
} from '../fixtures/p3/index.js'
import { ammanInstant } from '../fixtures/corpus/index.js'
import { appRolePool, ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * **PRD-INV-18** — "Unknown badges are quarantined, never dropped and never auto-created"
 * (`PRD.md:943`, evidence §7-13, case C9). `gate.md` §2's row for this file, verbatim: "an
 * unknown badge is quarantined with a queue item and never auto-creates a person; an
 * ambiguous badge likewise; quarantined events are retained after clearing."
 *
 * ## The boundary, first (PD-152 / R-40)
 *
 * `inv-08.spec.ts:723-750` (header at `:30-33`, which cites INV-18 by name) already proves
 * `unresolved_badge_sighting` has no terminal `foreign` status — that a client-department
 * STRING can never be a verdict about a person. This file does not re-prove that. Its own
 * territory, per PD-152, is exactly three things:
 *
 *   1. `punch_event` — an unknown or ambiguous badge quarantines the PUNCH and mints no
 *      `person` row, asserted as a count, not as the absence of an error;
 *   2. `review_queue_item` where `kind IN ('unknown_badge', 'ambiguous_badge')` — the two
 *      kinds already have a home in the schema, and a cleared ticket does not touch the
 *      punch it was about;
 *   3. `QuarantinedPunch` (`packages/contracts/src/attendance/punch.ts`) carries BOTH
 *      `review_item_id` AND `sighting_id` wherever phase 1's sighting exists — the two-id
 *      shape is what stops "how many quarantined punches" (this module) and "how many open
 *      badge sightings" (phase 1's E-4) from ever silently disagreeing.
 *
 * **Line drift, reported rather than silently worked around** (the brief asks for this):
 * PD-152/R-40 cite `QuarantinedPunch` at `punch.ts:566-576`; it is now at `:629-639`. PD-141/
 * R-32 cite `PunchEventRow` at `punch.ts:365-404`; it is now at `:414-465`. Both are the SAME
 * types PD-141 already landed (`legal_entity_id`, `source_row_no` on `PunchEventRow`); the
 * shapes match what this file uses below, only the line numbers moved — T03a's own edits to
 * `ImportBatchRow`'s doc comment (PD-130/PD-141) grew the file above both. `0304:76-78`
 * (`person_identifier_scope_device_fk`) and `0103:119-126` (the EXCLUDE) are unchanged. A
 * THIRD drift, caught on rework: PD-152 (`DECISIONS.md:350`) and R-40 (`handoff:1216`) both
 * cite `spec.md:248` for §2.4's candidate predicate and `spec.md:252` for "exactly one ->
 * resolved" — the current tree has them at `spec.md:251-254` and `:255` (confirmed by line
 * count below). This file's own citations already use the CORRECTED numbers throughout;
 * flagged here rather than left to look unnoticed.
 *
 * ## PD-133 / R-1 — the scope ruling this file's ambiguous fixture is built ON, not around
 *
 * `biotime_id` is scoped to the SITE; `client_badge` is scoped to the DEVICE (`queue.ts:105-
 * 122`, `SeedCorpusIdentitiesOptions`'s own discriminated union in `p3/index.ts:1109-1137`).
 * The ambiguous-badge construction below uses this productively rather than as a simplified
 * "shared scope" toy: `ensureCorpusDevicesFixture` puts Karaj and Restaurant on ONE site (the
 * real Phosphate installation shape, PD-133's whole reason), so a `biotime_id` identifier
 * scoped to that SITE and a `client_badge` identifier scoped to Karaj's DEVICE are both real
 * candidates for one punch on Karaj — no artificial "same scope column" needed, and no
 * mis-scoping that would quarantine 156 real punches the way PD-133's evidence describes.
 *
 * ## PD-152's trap, closed by the fixture surface itself
 *
 * The cheapest ambiguous-badge construction is two `person_identifier` rows, same value,
 * overlapping dates, different `kind` — legal because `0103:119-126`'s EXCLUDE carries `kind
 * WITH =`, so two rows of different kinds never collide regardless of scope. **The trap: two
 * rows naming the SAME person collapse to `spec.md:255`'s "exactly one -> resolved" branch —
 * the opposite of what this file is testing.** `p3/index.ts:1178-1183`'s own doc comment says
 * this is exactly the bug `seedCorpusIdentitiesFixture` was fixed for: two calls for one badge
 * value under two different `kind`s now derive `person.id` from the `kind:value` tag, so
 * `seedAmbiguousIdentifiers` below (calling it twice, once per kind, for one badge) is
 * guaranteed two different `person_id`s rather than assumed to be.
 *
 * ## Where the red comes from
 *
 * THREE different owed things, one per describe block below, and each is asserted against
 * the REAL call rather than a literal this file wrote:
 *
 *   - Identity resolution — the thing that DECIDES quarantine vs. ambiguous vs. resolved —
 *     is P3-T07's. `createResolutionService()` (`api/src/operations/attendance/index.ts`,
 *     re-exported from `cleaning.factories.ts`) throws `owedBy('ResolutionService',
 *     'P3-T07')` the moment it is called.
 *   - The `QuarantinedPunch` two-id shape (clause 3 above) is produced only by
 *     `GET /imports/{id}/cleaning-report`, and `attendance-import.module.ts` registers that
 *     route's module with `controllers: []` — P3-T05 owes the controller — so the request
 *     404s in the real error envelope.
 *   - Clearing a quarantine ticket is `QueueService.resolve()` (`index.ts:398`);
 *     `createQueueService()` (`queues.factories.ts:12`) throws `owedBy('QueueService',
 *     'P3-T09')` before `resolve()` is ever reached. (REWORK correction: an earlier version
 *     of this file attributed skipping this call to R-40 — R-40's inv-18 bullet, `handoff:
 *     1211`, excludes only inv-08's foreign-status assertion and says nothing about the
 *     clearing mechanism.)
 *
 * What is already true, and asserted GREEN, is what migrations `0300`, `0302` and `0103`
 * already enforce: the two queue kinds exist, the ambiguous fixture is legal and genuinely
 * reaches the "many" branch, and the database refuses to delete either the punch or its
 * ticket regardless of status (INV-10) — a landed grant, never itself proof that clearing
 * retains anything.
 *
 * PD-148/R-16 (`withAttendanceSettings`) is NOT used here: it is mandatory in `inv-21`,
 * `gate-from-date`, `per-department-policy`, `authorisation-document-required`,
 * `stale-reference-revalidation`, `offline-week` and `sync-conflict-never-lww` — none of
 * which this file is. Nothing below reads `legal_entity.ot_authorization_gate_from` or
 * `sync_staleness_window_days`, so the cross-file leak PD-148 documents has nothing to leak
 * into here.
 *
 * PD-141/R-32's other clause — `ImportBatchRow.inserted_count`/nullable `checksum` — is not
 * this file's concern either; nothing here reads `ImportBatchRow`.
 */

const ORG_N = 1808

type World = {
  siteId: string
  karaj: { id: string; serial: string }
  restaurant: { id: string; serial: string }
}

/** One dedicated site, and the two Phosphate readers Karaj/Restaurant sitting on it — real
 *  serials, real shared-site shape, per `ensureCorpusDevicesFixture`'s own doc comment,
 *  which lists this file among its callers. */
async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture({ n: ORG_N })
  const devices = await ensureCorpusDevicesFixture({ siteId: org.siteId })
  return { siteId: org.siteId, karaj: devices.karaj, restaurant: devices.restaurant }
}

async function countPersons(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: number }>(
    'SELECT count(*)::int AS count FROM person',
  )
  return rows[0]?.count ?? 0
}

/** One `punch_event`, under its own `import_batch`, on the given device. */
async function seedOnePunch(
  device: { id: string; serial: string },
  siteId: string,
  rawBadge: string,
  punchedAt: string,
  extra: Partial<SeedPunchEventRow> = {},
): Promise<SeededPunchEvent> {
  const batch = await seedImportBatchFixture({ deviceId: device.id, siteId })
  const { events } = await seedPunchEventsFixture(batch.id, [
    { deviceSerial: device.serial, rawBadge, punchedAt, punchState: 'check_in', ...extra },
  ])
  const event = events[0]
  if (!event) {
    throw new Error(`seedOnePunch: no punch_event came back for badge ${rawBadge} — fixture bug`)
  }
  return event
}

/** Every column `PunchEventRow` declares (`punch.ts:414-465`), read back rather than
 *  constructed, so this file's `QuarantinedPunch` object is built from what the database
 *  actually holds and not from a shape this test merely hopes matches it. */
async function readPunchEventRow(id: string, punchedAt: string): Promise<PunchEventRow> {
  const { rows } = await ownerPool().query<PunchEventRow>(
    `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, source_row_no,
            device_serial, device_name, raw_badge, punch_state, work_code, work_code_alias,
            temperature, mask, data_source, person_id, resolution_status, resolution_reason,
            foreign_evidence, entry_date_provisional::text AS entry_date_provisional,
            cleaning_state, created_at::text AS created_at
       FROM punch_event
      WHERE id = $1 AND punched_at = $2::timestamptz`,
    [id, punchedAt],
  )
  const row = rows[0]
  if (!row) throw new Error(`readPunchEventRow: no punch_event for (${id}, ${punchedAt})`)
  return row
}

/**
 * `spec.md:251-254`'s own candidate predicate, kind by kind, scope by scope — not
 * reimplemented as a guess, but copied so that "many" or "none" below is a property of the
 * real rule rather than of a query this file made up to get the answer it wanted.
 */
async function candidatesFor(
  rawBadge: string,
  deviceSerial: string,
  siteId: string,
  onDate: string,
): Promise<ReadonlyArray<{ person_id: string; kind: string }>> {
  const { rows } = await ownerPool().query<{ person_id: string; kind: string }>(
    `SELECT person_id, kind
       FROM person_identifier
      WHERE kind IN ('client_badge', 'biotime_id')
        AND value = $1
        AND (scope_device_serial = $2 OR scope_site_id = $3)
        AND $4::date >= valid_from
        AND (valid_to IS NULL OR $4::date < valid_to)`,
    [rawBadge, deviceSerial, siteId, onDate],
  )
  return rows
}

/**
 * PD-152's recipe: the SAME raw badge, seeded twice under two different `kind`s, scoped per
 * PD-133 (`biotime_id` -> the shared site, `client_badge` -> Karaj's device). Two calls to
 * `seedCorpusIdentitiesFixture` because it derives every id from the `kind:value` tag
 * (`p3/index.ts:1178-1183`) — two different tags, two different people, by construction.
 */
async function seedAmbiguousIdentifiers(
  siteId: string,
  karajSerial: string,
  badge: string,
): Promise<{ biotimePersonId: string; clientBadgePersonId: string }> {
  const biotimeMap = await seedCorpusIdentitiesFixture({
    kind: 'biotime_id',
    values: [badge],
    scope: { siteId },
    siteId,
    validFrom: '2026-01-01',
  })
  const clientBadgeMap = await seedCorpusIdentitiesFixture({
    kind: 'client_badge',
    values: [badge],
    scope: { deviceSerial: karajSerial },
    siteId,
    validFrom: '2026-01-01',
  })
  const biotimePersonId = biotimeMap.get(badge)?.personId
  const clientBadgePersonId = clientBadgeMap.get(badge)?.personId
  if (!biotimePersonId || !clientBadgePersonId) {
    throw new Error(`seedAmbiguousIdentifiers: nothing came back for badge ${badge}`)
  }
  return { biotimePersonId, clientBadgePersonId }
}

describe('INV-18 · an unknown or ambiguous badge is quarantined, and never becomes a person', () => {
  let world!: World

  beforeEach(async () => {
    world = await seedWorld()
  })

  describe('the ambiguous-badge fixture — PD-152\'s recipe, and the trap it names', () => {
    it('two person_identifier rows share one raw badge across kinds, name two different people, and both satisfy §2.4\'s own predicate for one punch', async () => {
      const badge = '1808040'
      const { biotimePersonId, clientBadgePersonId } = await seedAmbiguousIdentifiers(
        world.siteId,
        world.karaj.serial,
        badge,
      )

      // PD-152's trap: `person_identifier_one_live_owner` (0103:119-126) excludes on `kind
      // WITH =`, so two rows of the SAME kind for one person would collide — two DIFFERENT
      // kinds never do, and nothing in the EXCLUDE forces them onto different people. Naming
      // two different people is the fixture's own job; this is where it is checked.
      expect(biotimePersonId).not.toBe(clientBadgePersonId)

      const { rows } = await ownerPool().query<{ count: number }>(
        'SELECT count(*)::int AS count FROM person_identifier WHERE value = $1',
        [badge],
      )
      expect(rows[0]?.count, 'both rows must exist — the EXCLUDE must not have refused either').toBe(2)

      // And the two rows are not merely coexisting — both are live candidates for the SAME
      // punch, which is what makes "many -> ambiguous" (spec.md:257) the branch this reaches,
      // rather than an artefact of two rows that happen to share a value nobody would query.
      const candidates = await candidatesFor(badge, world.karaj.serial, world.siteId, '2026-08-10')
      expect(candidates.map((c) => c.person_id).toSorted()).toEqual(
        [biotimePersonId, clientBadgePersonId].toSorted(),
      )
    })
  })

  describe('review_queue_item already has a home for both kinds (0302, landed)', () => {
    it('unknown_badge and ambiguous_badge both round-trip through the (raw_badge, device_serial, period) subject queue.ts settles on', async () => {
      const unknownItem = await seedReviewQueueItemFixture({
        kind: 'unknown_badge',
        subjectRef: { raw_badge: '1808010', device_serial: world.restaurant.serial, period: '2026-08' },
      })
      const ambiguousItem = await seedReviewQueueItemFixture({
        kind: 'ambiguous_badge',
        subjectRef: { raw_badge: '1808011', device_serial: world.karaj.serial, period: '2026-08' },
      })

      // Two different subjects on two different kinds — two different digests. If the CHECK
      // at `0302:38-54` did not admit both kinds, `seedReviewQueueItemFixture` would have
      // raised before either INSERT ran; this is a positive control, not an assumption.
      expect(unknownItem.subjectKey).not.toBe(ambiguousItem.subjectKey)

      const { rows } = await ownerPool().query<{ kind: string; subject_ref: Record<string, unknown> }>(
        'SELECT kind, subject_ref FROM review_queue_item WHERE id IN ($1, $2) ORDER BY kind',
        [unknownItem.id, ambiguousItem.id],
      )
      expect(rows.map((row) => row.kind)).toEqual(['ambiguous_badge', 'unknown_badge'])
      for (const row of rows) {
        // The exact key set is what `SUBJECT_REF_KEYS` (queue.ts:183, the table
        // `subjectRefKeysFor` at `:209` reads) polices before the fixture ever writes — read
        // back here rather than trusted a second time.
        expect(Object.keys(row.subject_ref).toSorted()).toEqual(['device_serial', 'period', 'raw_badge'])
      }
    })
  })

  describe('§2.4 resolve() would quarantine both kinds and mint nobody — P3-T07 owes the verdict', () => {
    it('an unknown badge would quarantine, never resolve to a guess, and would mint no person', async () => {
      const badge = '1808001'
      // A baseline person, unrelated to this badge — `seedOrgFixture` writes client,
      // commercial_contract, site and departments but no `person` row (p1/index.ts), so
      // without this the "unchanged" assertion below would be comparing 0 to 0. Seeded here
      // so the count is a real invariant the day P3-T07 lands, not an artefact of an empty
      // table (rework note).
      await seedPersonFixture({ n: ORG_N })
      const personsBefore = await countPersons()

      // Nobody claims this badge — spec.md:251-254's own predicate, over this punch's own
      // device and site, returns nothing. That is what makes this the "none -> quarantine"
      // branch (spec.md:256), not an accident of a badge value nobody thought to check.
      const noOne = await candidatesFor(badge, world.restaurant.serial, world.siteId, '2026-08-10')
      expect(noOne).toEqual([])

      const punch = await seedOnePunch(
        world.restaurant,
        world.siteId,
        badge,
        ammanInstant('2026-08-10', '07:00'),
        { entryDateProvisional: '2026-08-10' },
      )
      const punchRow = await readPunchEventRow(punch.id, punch.punchedAt)

      // The behaviour is P3-T07's. This line throws — `owedBy('ResolutionService', 'P3-T07')`
      // — and that throw IS this test's red: the barrel saying the decision does not exist
      // yet, never a fixture complaining about the world this test built.
      const service = createResolutionService()
      const resolution = await service.resolve(punchRow, '2026-08-10')

      expect(resolution.resolution_status).toBe('quarantined')
      expect(resolution.resolution_reason).toBe('unknown_badge')
      expect(resolution.person_id, 'a badge nobody claims resolves to nobody, never a guess').toBeNull()

      // The two halves gate.md's row actually asks for: no person minted, and the evidence
      // — the punch itself — is retained rather than dropped once it is quarantined.
      expect(await countPersons(), 'resolving an unknown badge must never mint a person').toBe(
        personsBefore,
      )
      const { rows: stillThere } = await ownerPool().query(
        'SELECT 1 FROM punch_event WHERE id = $1 AND punched_at = $2',
        [punch.id, punch.punchedAt],
      )
      expect(stillThere, 'the punch is quarantined, never deleted (INV-10)').toHaveLength(1)
    })

    it('an ambiguous badge (two live identifiers, two different people) would quarantine rather than pick one, and would mint no third person', async () => {
      const badge = '1808041'
      const { biotimePersonId, clientBadgePersonId } = await seedAmbiguousIdentifiers(
        world.siteId,
        world.karaj.serial,
        badge,
      )
      const personsBefore = await countPersons()
      expect(personsBefore, 'the two identifiers just seeded their own owners').toBeGreaterThanOrEqual(2)

      const punch = await seedOnePunch(
        world.karaj,
        world.siteId,
        badge,
        ammanInstant('2026-08-10', '07:20'),
        { entryDateProvisional: '2026-08-10' },
      )
      const punchRow = await readPunchEventRow(punch.id, punch.punchedAt)

      const service = createResolutionService()
      const resolution = await service.resolve(punchRow, '2026-08-10')

      expect(resolution.resolution_status).toBe('quarantined')
      expect(resolution.resolution_reason).toBe('ambiguous_badge')
      expect(
        resolution.person_id,
        'many candidates resolve to nobody — never a tiebreak onto either one',
      ).toBeNull()

      expect(await countPersons(), 'an ambiguous badge must not mint a third person either').toBe(
        personsBefore,
      )
      const { rows: stillThere } = await ownerPool().query(
        'SELECT 1 FROM punch_event WHERE id = $1 AND punched_at = $2',
        [punch.id, punch.punchedAt],
      )
      expect(stillThere, 'the punch is quarantined, never deleted (INV-10)').toHaveLength(1)

      // Named once, for the record: neither of the two candidates was picked either.
      expect([biotimePersonId, clientBadgePersonId]).not.toContain(resolution.person_id)
    })
  })

  describe('QuarantinedPunch carries both ids where phase 1 has a sighting (R-40\'s own boundary against inv-08)', () => {
    // REWORK (blocking finding 1): the prior version built a `QuarantinedPunch` object BY
    // HAND from values it had just read three lines above and then asserted those same
    // values were not null — a tautology that would still pass with `sighting_id` deleted
    // from the contract. The ONLY producer of `CleaningReportResponse.quarantined`
    // (`punch.ts:727-739`) is `GET /imports/{id}/cleaning-report`, and
    // `attendance-import.module.ts:18` registers that route's module EMPTY — so the real
    // call 404s, and THAT is where this block's red now comes from, per the red contract's
    // own first branch (a 404 in the real envelope) rather than a literal this test built.
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    beforeEach(async () => {
      agent = (await app.asStaff()).agent
    })

    it('GET /imports/{id}/cleaning-report would carry both review_item_id and sighting_id on the quarantined punch — RED until P3-T05 registers the route', async () => {
      const badge = '1808020'
      const punch = await seedOnePunch(
        world.restaurant,
        world.siteId,
        badge,
        ammanInstant('2026-08-11', '07:15'),
        { entryDateProvisional: '2026-08-11', resolutionStatus: 'quarantined', resolutionReason: 'unknown_badge' },
      )
      const punchRow = await readPunchEventRow(punch.id, punch.punchedAt)

      // Phase 1's own open sighting for the same badge/device (screen E-4), and phase 3's
      // ticket for it — seeded so that the day P3-T05/T07 serve this route for real, THIS
      // exact world is what makes `quarantined[0]` carry two REAL ids rather than two nulls.
      await seedSightingFixture({ rawBadge: badge, deviceSerial: world.restaurant.serial, siteId: world.siteId })
      await seedReviewQueueItemFixture({
        kind: 'unknown_badge',
        subjectRef: { raw_badge: badge, device_serial: world.restaurant.serial, period: '2026-08' },
      })

      // THE RED: `attendance-import.module.ts` registers `controllers: []` (P3-T05 owes the
      // controller), so every path under `/api/imports` 404s today, this one included.
      const response = await agent.get(`/api/imports/${punchRow.import_batch_id}/cleaning-report`)

      // Sanity, same as inv-21's pattern: never a permission failure wearing 404's clothes
      // (PD-164 — `asStaff()` already grants every code in `matrix.ts`). These read TODAY's
      // real body, whatever it turns out to be, so they hold on both sides of the red/green
      // transition below — never the assertion this file expects to flip.
      expect(response.status, 'not a permission failure wearing 404\'s clothes (PD-164)').not.toBe(403)

      // GUARDED ON `!== 200` (PD-166). The comment four lines up — «they hold on both sides of
      // the red/green transition» — was true of `not.toBe(403)` and FALSE of the envelope
      // key-set below it: an error envelope is not the shape a 200 answers, so unguarded this
      // block fails on its own line the day P3-T05 registers the route, and the file inverts
      // instead of turning green. The guard is `assertSanity`'s (`l9:212`), the shape the five
      // L files already ship. Corrected under PD-166 with `c6:583` and `c9:325`.
      if (response.status !== 200) {
        const envelope = response.body as {
          code: string
          message_ar: string
          message_en: string
          details: Record<string, unknown>
          trace_id: string
        }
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

      // THE RED, PINNED: `attendance-import.module.ts` registers `controllers: []` — no
      // controller exists to answer this GET with anything but the framework's own 404 in
      // the envelope above. This is the ONLY assertion in this test that pins the exact
      // status, so it is the only one expected to flip from red to green — never to a
      // different red — the day P3-T05 registers the controller.
      expect(
        response.status,
        `INV-18 (gate.md §2, clause 3) — got ${response.status} (${response.text}), red ` +
          'until P3-T05 registers the route',
      ).toBe(200)

      // Never reached today — kept so the day P3-T05 (the route) and P3-T07 (the verdict
      // that puts a row in `quarantined`) both land, THIS is the assertion PD-152/R-40 hand
      // this file: BOTH ids, never one, for the SAME punch — the shape that stops "how many
      // quarantined punches" (this module's count) and "how many open badge sightings"
      // (phase 1's E-4 count) from ever being two unreconciled numbers for one backlog.
      const body = response.body as CleaningReportResponse
      // THE ARRAY FIRST, and it is not a formality (PD-166's third finding). `quarantined[0]`
      // is `undefined` on an empty array, `undefined?.review_item_id` is `undefined`, and
      // `expect(undefined).not.toBeNull()` PASSES in vitest — so the two assertions below,
      // which are the whole of what this `it()` exists to prove, were satisfied by a handler
      // that answered `quarantined: []`. That is the vacuous green PD-137 forbids by name,
      // wearing the shape of a real assertion. The length check is what makes the two ids
      // below mean «BOTH, for the SAME punch» rather than «neither, for no punch».
      expect(
        body.quarantined,
        'exactly the one quarantined punch this test seeded — an empty array would make both id assertions below vacuous',
      ).toHaveLength(1)
      const quarantined = body.quarantined[0]!
      expect(quarantined.review_item_id, 'no review_queue_item id on the quarantined punch').not.toBeNull()
      expect(quarantined.sighting_id, 'no unresolved_badge_sighting id on the quarantined punch').not.toBeNull()
    })
  })

  describe('retained after clearing — the ticket closes, the punch does not move (INV-10, read for this table)', () => {
    const INSUFFICIENT_PRIVILEGE = '42501'

    it('clearing an unknown-badge ticket (QueueService.resolve, P3-T09 owes it) would leave its punch exactly where it was — RED until T09 implements it', async () => {
      // REWORK (blocking finding 2): the prior version PASSED `status: 'resolved'` straight
      // into the seed fixture and then asserted the punch still held what the SAME seed call
      // wrote into it three lines above — a landed grant (0300's column-list GRANT) proved
      // nothing was rewritten, but nothing exercised the CLEARING ACTION gate.md's third
      // clause is actually about. That mechanism exists — `queues.factories.ts:12`'s
      // `createQueueService()` throws `owedBy('QueueService', 'P3-T09')` — so this test now
      // seeds an OPEN ticket and calls the real `resolve()` (`index.ts:398`), which throws
      // before anything runs. R-40's inv-18 bullet (`handoff:1211`) excludes only inv-08's
      // foreign-status assertion; it never named the clearing call, and the prior comment's
      // attribution of that exclusion to R-40 was accurate on the RULING but wrong on what
      // R-40 licenses skipping — corrected here.
      const badge = '1808030'
      const punch = await seedOnePunch(
        world.restaurant,
        world.siteId,
        badge,
        ammanInstant('2026-08-12', '07:30'),
        { entryDateProvisional: '2026-08-12', resolutionStatus: 'quarantined', resolutionReason: 'unknown_badge' },
      )
      const queueItem = await seedReviewQueueItemFixture({
        kind: 'unknown_badge',
        subjectRef: { raw_badge: badge, device_serial: world.restaurant.serial, period: '2026-08' },
        // Left OPEN (the default) on purpose — "clearing" is a VERB. Constructing an
        // already-`resolved` row directly (as the prior version did) tests the fixture's own
        // literal, never the action that is supposed to produce it.
      })

      // `mapped_identifier` needs a real `person_identifier_id` to point at
      // (`RESOLUTION_REF_FIELD.mapped_identifier`, queue.ts:423) — seeded rather than
      // invented, so the call below is the one T09's controller would actually accept.
      const mapped = await seedCorpusIdentitiesFixture({
        kind: 'client_badge',
        values: [`${badge}-mapped`],
        scope: { deviceSerial: world.restaurant.serial },
        siteId: world.siteId,
        validFrom: '2026-08-01',
      })
      const personIdentifierId = mapped.get(`${badge}-mapped`)?.identifierId
      if (!personIdentifierId) {
        throw new Error(`seedCorpusIdentitiesFixture: nothing came back for ${badge}-mapped`)
      }

      const ctx: WriteContext = {
        actorId: fixtureId('USERINV18CLR', 1),
        actorRole: 'super_admin',
        realm: 'staff',
        requestId: fixtureId('REQINV18CLR', 1),
      }

      // THE RED: `createQueueService()` throws here, before `resolve()` — the clearing
      // action itself — is ever reached. Everything below is gate.md's third clause, written
      // as the call T09 must actually satisfy, not as a state this file constructed for it.
      const queueService = createQueueService()
      const result = await queueService.resolve(
        queueItem.id,
        {
          resolution_kind: 'mapped_identifier',
          resolution_ref: { person_identifier_id: personIdentifierId },
        },
        ctx,
      )

      // Never reached today — kept so the day T09 lands this IS the assertion: the TICKET
      // moved, the EVIDENCE did not.
      expect(result.item.status).toBe('resolved')
      const { rows: punchRows } = await ownerPool().query<{
        cleaning_state: string
        resolution_status: string
      }>(
        'SELECT cleaning_state, resolution_status FROM punch_event WHERE id = $1 AND punched_at = $2',
        [punch.id, punch.punchedAt],
      )
      expect(
        punchRows[0],
        'resolving the TICKET must not rewrite the EVIDENCE — 0300 grants the app role UPDATE ' +
          'on cleaning_state/resolution_status (0300:238-240), so only the implementation, ' +
          'never the schema, keeps this true once T09 lands',
      ).toEqual({ cleaning_state: 'kept', resolution_status: 'quarantined' })
    })

    it('the database refuses to delete either the punch or its ticket, regardless of status (INV-10 — a landed grant, not proof that clearing retains anything)', async () => {
      const badge = '1808031'
      const punch = await seedOnePunch(
        world.restaurant,
        world.siteId,
        badge,
        ammanInstant('2026-08-12', '07:35'),
        { entryDateProvisional: '2026-08-12', resolutionStatus: 'quarantined', resolutionReason: 'unknown_badge' },
      )
      const queueItem = await seedReviewQueueItemFixture({
        kind: 'unknown_badge',
        subjectRef: { raw_badge: badge, device_serial: world.restaurant.serial, period: '2026-08' },
        // "Clearing" an unknown badge means a human mapped it (enums.ts:309,
        // RESOLUTION_KINDS_BY_QUEUE_KIND.unknown_badge[0]). Constructed directly here — this
        // test is ONLY about the delete grant holding regardless of status, never about how
        // the ticket got to `resolved` (that is the test above's job).
        status: 'resolved',
        resolutionKind: 'mapped_identifier',
      })

      // The database refuses the delete outright, on both tables, regardless of ticket
      // status (INV-10; `0300:231-242` for punch_event, the phase-0 global REVOKE at
      // `0002:42` for review_queue_item). This is a landed grant, GREEN today by design —
      // it says nothing about "retained after clearing" on its own, which is why it no
      // longer claims to.
      const app = appRolePool()
      try {
        await expect(
          app.query('DELETE FROM punch_event WHERE id = $1', [punch.id]),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
        await expect(
          app.query('DELETE FROM review_queue_item WHERE id = $1', [queueItem.id]),
        ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
      } finally {
        await app.end()
      }
    })
  })
})
