import type { PunchEventRow } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createPairingService,
  createResolutionService,
} from '../../../src/operations/attendance/index.js'
import { seedIdentifierFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  ensureCorpusDevicesFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  type SeededPunchEvent,
} from '../../fixtures/p3/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2 — `resolution-entry-date.spec.ts`, verbatim: "a 06:00 out-punch whose badge
 * validity ended at midnight pairs with its 17:44 in-punch; a badge reassigned on the 1st
 * does not attribute a 31st-to-1st shift to the new holder." Checked against every one of
 * §2a's nineteen T03a corrections (PD-128…PD-164) before writing a line here — this row is
 * not among them, and stands exactly as written.
 *
 * ## What this file is really guarding
 *
 * spec.md §2.4's whole algorithm (`spec.md:242-260`), quoted because both cases below turn
 * on its one date-sensitive clause:
 *
 * ```
 * resolve(device_serial, raw_badge, punched_at):
 *     entry_date := provisional_entry_date(device_serial, raw_badge, punched_at)
 *                   # BR-5: the day of the FIRST entry punch of the shift, in Asia/Amman.
 *                   # For an out-punch this is the pending in-punch's date; if no in-punch
 *                   # is pending, it is the punch's own local date.
 *     candidate  := person_identifier WHERE kind IN (client_badge, biotime_id)
 *                                       AND value = raw_badge
 *                                       AND scope matches (device or site)
 *                                       AND entry_date ∈ [valid_from, valid_to)
 *     exactly one -> resolved
 *     none        -> quarantine(unknown_badge)        # NEVER auto-create (INV-18)
 *     many        -> quarantine(ambiguous_badge)      # a badge reused across periods
 * ```
 *
 * BOTH CASES BELOW ARE THE SAME MISTAKE FROM OPPOSITE SIDES. A resolver that read
 * `punched_at` instead of `entry_date` would fail CASE ONE by *dropping* a shift and CASE
 * TWO by *stealing* one — no single "just use punched_at" implementation survives both:
 *
 *   - **CASE ONE (validity ends at midnight).** A badge good only through 31 July
 *     (`valid_to = 2026-08-01`, half-open) still owns the out-punch of a shift that started
 *     at 17:44 on the 31st and closed at 06:00 on the 1st, because that SHIFT's entry_date
 *     is the 31st. Judged on `punched_at` the badge has already expired and the out-punch
 *     quarantines as `unknown_badge`, orphaning the in-punch it belongs to.
 *   - **CASE TWO (the badge is reassigned).** The same digits are reissued to a second man
 *     starting 1 August. The SAME 31st→1st shift must still credit the OLD holder, because
 *     its entry_date is still the 31st — the new holder was not even employed when the man
 *     clocked in. Judged on `punched_at` the out-punch resolves to the NEW holder: a man
 *     credited with hours another man worked, which is the defect the case exists to stop.
 *
 * ## The boundary — three files already own adjacent ground, and none of them is re-proved
 *
 * **`api/test/gates/p1/identity-resolution.spec.ts` (P1-T07, landed, GREEN) already proves
 * this exact algorithm — both clauses (a) and (b) of PRD §3.5, word for word the two cases
 * above — at the KERNEL level.** `createIdentityResolver()` (`resolve.factories.ts:7-8`)
 * returns a real `PgIdentityResolver` whose `resolve(deviceSerial, siteId, rawBadge,
 * punchedAt)` asks an INJECTED `pendingInPunch` callback for the entry date and answers
 * straight off `person_identifier`. Reseeding that file's cases here against the same
 * mocked callback would prove the algorithm a second time and the WIRING never. **This
 * file's own territory is what that one cannot reach**: phase 3's
 * `ResolutionService.resolve(event: PunchEventRow, on: string)` — a different,
 * `PunchEventRow`-shaped surface P3-T07 owes (`operations/attendance/index.ts:257-259`) —
 * exercised against REAL seeded `punch_event` rows this file writes itself (never a stubbed
 * callback), and the PAIRING outcome on top of it: whether `PairingService.pair()`
 * (`:324-326`) actually joins the two real punches into ONE `punch_pair` naming the right
 * person and the right `entry_date` — a table the kernel spec never touches at all.
 *
 * `inv-18.spec.ts` (landed wave 1) owns quarantine mechanics proper — the `unknown_badge`/
 * `ambiguous_badge` review-queue kinds, the two-id `QuarantinedPunch` shape, "never
 * auto-creates a person" — and none of that is re-proved here (PD-152). This file asserts
 * only that WHICH resolution — resolved-and-paired, or quarantined-and-why — is the one the
 * ENTRY-DATE rule predicts, never the queue mechanics behind a quarantine. `inv-08.spec.ts`
 * owns `unresolved_badge_sighting`, untouched below.
 *
 * ## PD-133/R-1 — both scopes exercised, on purpose
 *
 * `biotime_id` is scoped to the SITE, `client_badge` to the DEVICE (`queue.ts:105-115`,
 * `person_identifier_scope_device_fk`, `0304:76-78`). CASE ONE uses `biotime_id` scoped to
 * Karaj's SITE (the real Phosphate shape — both Phosphate readers share one site); CASE TWO
 * uses `client_badge` scoped to Attarat's DEVICE (the real client-badge shape, spec.md
 * §2.3) — so the file exercises the predicate's own "scope matches (device or site)" on
 * both sides rather than picking one and asserting nothing about the other. Both
 * identifiers below are seeded through `seedIdentifierFixture`, which takes both scope
 * columns EXPLICITLY (never an omitted `scopeDeviceSerial`, which defaults to a JPMC
 * device and would mis-scope the badge before either case gets to run).
 *
 * ## Pairing starts from an already-resolved world
 *
 * Both cases' punches are seeded `resolutionStatus: 'resolved'`, `personId: oldHolder.id` —
 * NEVER `unresolved`/`NULL`. `punch_event.person_id`'s own COMMENT (`0300:244-246`) says
 * resolution runs BEFORE pairing, and `POST /imports/{id}/rerun` (`0300:257`) names the order
 * explicitly: resolve, then clean, then pair. `PairingService` is exercised alone here, never
 * wired to `ResolutionService` — the wiring is P3-T07's to build, not this spec's to prove —
 * so the fixture has to hand `.pair()` the world it will actually receive: punches a real
 * resolve() run already attributed. Seeding them `unresolved` would make `punch_pair.person_id`
 * unsatisfiable BY CONSTRUCTION even once P3-T07 lands correctly, because nothing between the
 * insert and `.pair()` would ever have written a person onto either row — a defect this file's
 * own `beforeEach` fell into in an earlier revision, and does not repeat. One consequence: CASE
 * TWO's "the new holder gets NOTHING" control lives in the `ResolutionService` test alone (a
 * FRESH `.resolve()` call against `person_identifier`, independent of what this fixture
 * pre-seeds) rather than in the `PairingService` test, which — with no punch of the new
 * holder's ever seeded — could only assert that count as a vacuous 0.
 *
 * ## Where the red comes from
 *
 * `createResolutionService()` and `createPairingService()` (`cleaning.factories.ts:6-8`,
 * `:14-16`) each throw `owedBy('…', 'P3-T07')` the instant they are called — before any
 * `.resolve()` / `.pair()` call is ever reached. Everything below that line in each `it()`
 * documents the call P3-T07 must satisfy — the exact behaviour
 * `operations/attendance/index.ts`'s own doc comments already commit to (`:247-256`,
 * `:313-322`) — and is unreached today by construction; it turns green the day P3-T07
 * lands, with no edit here. `person_identifier`'s EXCLUDE (`0103:119-126`) and the two
 * identifiers' non-overlapping ranges are GREEN today and stay that way — the
 * "fixture itself" checks below read that directly, through the raw predicate spec.md
 * states, never through a service.
 *
 * `beforeEach`, not `beforeAll` (PD-147): `test/setup.ts` truncates every business table
 * before EACH test, and the world here is one or two people and two punches per case —
 * cheap enough that paying for it three times a case costs nothing and buys independence
 * between the `it()`s. `withAttendanceSettings` (PD-148) is not needed: nothing below reads
 * `legal_entity.ot_authorization_gate_from` or `sync_staleness_window_days`.
 */

/** spec.md:251-254's own candidate predicate, copied rather than reimplemented — a helper
 *  that guessed at the query would tell the reader nothing about whether the FIXTURE
 *  differs by date; this one proves it against the same words the resolver is bound by.
 *  Copied from `inv-18.spec.ts:179-200`'s `candidatesFor` (same five clauses, same four
 *  parameters), minus the `kind` column this file's callers never read — noted here rather
 *  than shared because no fixture module was this lane's to touch (P3-T03a's boundary). */
async function candidatesFor(
  rawBadge: string,
  deviceSerial: string,
  siteId: string,
  onDate: string,
): Promise<string[]> {
  const { rows } = await ownerPool().query<{ person_id: string }>(
    `SELECT person_id
       FROM person_identifier
      WHERE kind IN ('client_badge', 'biotime_id')
        AND value = $1
        AND (scope_device_serial = $2 OR scope_site_id = $3)
        AND $4::date >= valid_from
        AND (valid_to IS NULL OR $4::date < valid_to)`,
    [rawBadge, deviceSerial, siteId, onDate],
  )
  return rows.map((row) => row.person_id)
}

/** Every column `PunchEventRow` declares (`punch.ts:414-465`), read back rather than
 *  constructed — the same query `inv-18.spec.ts:163-177` already verified against the tree. */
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

/** The one `punch_pair` a successful pairing run would leave behind for a given in-punch —
 *  `punch_pair_one_per_in_event` (`0300:362-363`) guarantees at most one exists.
 *  `crosses_midnight` is read too: it is a GENERATED column (`0300:312-316`, `BOOLEAN
 *  GENERATED ALWAYS AS … STORED`), so a `true` here corroborates "this shift crossed
 *  midnight" for free — the database's own arithmetic on `in_at`/`out_at`, never a value
 *  either case asserts by fiat. */
async function pairRowFor(inEventId: string): Promise<
  | {
      person_id: string | null
      entry_date: string
      duration_seconds: number | null
      out_event_id: string | null
      crosses_midnight: boolean
    }
  | undefined
> {
  const { rows } = await ownerPool().query<{
    person_id: string | null
    entry_date: string
    duration_seconds: number | null
    out_event_id: string | null
    crosses_midnight: boolean
  }>(
    `SELECT person_id, entry_date::text, duration_seconds, out_event_id, crosses_midnight
       FROM punch_pair
      WHERE in_event_id = $1`,
    [inEventId],
  )
  return rows[0]
}

/** Computed from the two instants this file itself chose — never a number pulled from the
 *  corpus or guessed at the implementation (CONVENTIONS §5). */
function expectedDurationSeconds(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

describe('CASE ONE · a badge whose validity ends exactly at the midnight a shift crosses', () => {
  const BADGE = '9101'
  /** The night the shift starts, and BR-5's entry date for BOTH of its punches. */
  const SHIFT_ENTRY_DATE = '2026-07-31'
  /** The out-punch's OWN local date — one tick past the badge's `valid_to`. */
  const OUT_PUNCH_OWN_DATE = '2026-08-01'
  const VALID_FROM = '2026-07-01'
  /** Half-open: the badge is live THROUGH 31 July and expires the instant the 1st begins. */
  const VALID_TO = '2026-08-01'

  type World = {
    siteId: string
    deviceSerial: string
    oldHolderId: string
    inPunch: SeededPunchEvent
    outPunch: SeededPunchEvent
    batchId: string
  }

  let world!: World

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const devices = await ensureCorpusDevicesFixture({ siteId: org.siteId })
    const oldHolder = await seedPersonFixture({ n: 1, nameAr: 'حامل البصمة قبل منتصف الليل' })

    // PD-133: biotime_id -> the SITE, and both Phosphate readers (Karaj, Restaurant) already
    // share this one site (`ensureCorpusDevicesFixture`'s own doc comment). `scopeDeviceSerial`
    // is an EXPLICIT null, never an omission — an omitted field defaults to a JPMC device and
    // silently mis-scopes the badge before this test ever runs.
    await seedIdentifierFixture({
      n: 1,
      personId: oldHolder.id,
      kind: 'biotime_id',
      value: BADGE,
      scopeDeviceSerial: null,
      scopeSiteId: org.siteId,
      validFrom: VALID_FROM,
      validTo: VALID_TO,
    })

    const batch = await seedImportBatchFixture({ deviceId: devices.karaj.id, siteId: org.siteId })
    // The same clock, to the minute, as the corpus's own signature crossing pair —
    // "ناجح 31-07 17:44 → 01-08 06:00 → 31 July" (spec.md:62, :312; PD-161's "40 punches
    // dated 2026-08-01, including ناجح's 06:00 out-punch, the phase's signature pair"). Not
    // that literal row (this batch is this file's own, never `TRANSACTION_JULY`) — chosen to
    // mirror it so the instants are traceable to a real shape rather than an arbitrary one.
    const inAt = ammanInstant(SHIFT_ENTRY_DATE, '17:44')
    const outAt = ammanInstant(OUT_PUNCH_OWN_DATE, '06:00')
    // REWORK (blocking finding): both rows are seeded ALREADY RESOLVED to `oldHolder`,
    // never `unresolved`/`NULL`. `punch_event.person_id`'s own COMMENT (0300:244-246) says
    // it is "written by resolution, which runs AFTER the insert"; `POST /imports/{id}/rerun`
    // (0300:257) runs resolve, THEN clean, THEN pair — pairing is never the thing that
    // decides whose punch this is. This file's PairingService test exercises pairing ALONE,
    // never wired to ResolutionService (that wiring is P3-T07's, not this spec's, to prove),
    // so the fixture has to start the world at the point pairing actually receives it: after
    // a resolution this file is not re-running. Leaving these NULL would make `pair.person_id`
    // unsatisfiable BY CONSTRUCTION even once P3-T07 lands correctly — nothing between the
    // insert and `.pair()` would ever have written a person onto either row.
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: devices.karaj.serial,
        rawBadge: BADGE,
        punchedAt: inAt,
        punchState: 'check_in',
        // BR-5: no in-punch is pending before the FIRST entry punch of a shift, so its own
        // local date IS the entry date.
        entryDateProvisional: SHIFT_ENTRY_DATE,
        personId: oldHolder.id,
        resolutionStatus: 'resolved',
      },
      {
        deviceSerial: devices.karaj.serial,
        rawBadge: BADGE,
        punchedAt: outAt,
        punchState: 'check_out',
        // BR-5: an out-punch's entry date is the PENDING in-punch's date, never its own.
        entryDateProvisional: SHIFT_ENTRY_DATE,
        personId: oldHolder.id,
        resolutionStatus: 'resolved',
      },
    ])
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) {
      throw new Error('CASE ONE beforeEach: seedPunchEventsFixture did not return both punches')
    }

    world = {
      siteId: org.siteId,
      deviceSerial: devices.karaj.serial,
      oldHolderId: oldHolder.id,
      inPunch,
      outPunch,
      batchId: batch.id,
    }
  })

  it('the fixture itself names a candidate on the shift\'s entry day and none at all on the out-punch\'s own day — GREEN, spec.md\'s own predicate over seeded data, never a service', async () => {
    const onEntryDate = await candidatesFor(BADGE, world.deviceSerial, world.siteId, SHIFT_ENTRY_DATE)
    expect(onEntryDate).toEqual([world.oldHolderId])

    const onOwnDate = await candidatesFor(BADGE, world.deviceSerial, world.siteId, OUT_PUNCH_OWN_DATE)
    expect(onOwnDate, 'valid_to is exactly this midnight and the range is half-open [valid_from, valid_to)').toEqual(
      [],
    )
  })

  it('ResolutionService would resolve the out-punch on its shift\'s entry date, and would quarantine it on its own local date instead — RED, P3-T07 owes ResolutionService', async () => {
    const outRow = await readPunchEventRow(world.outPunch.id, world.outPunch.punchedAt)

    // THE RED: `createResolutionService()` throws `owedBy('ResolutionService', 'P3-T07')`
    // the instant it is called (`cleaning.factories.ts:6-8`) — before `.resolve()` is ever
    // reached. Everything below documents the call P3-T07 must satisfy, never a state this
    // file constructed for it.
    const service = createResolutionService()

    // Judged on the shift's entry date (BR-5's pending-in-punch day): resolved to the man
    // whose badge covered it, exactly as identity-resolution.spec.ts's clause (a) already
    // proves at the kernel level — restated here against the PHASE-3 surface, a real
    // PunchEventRow and a real person_identifier row, no injected callback.
    const onEntryDate = await service.resolve(outRow, SHIFT_ENTRY_DATE)
    expect(onEntryDate.resolution_status).toBe('resolved')
    expect(onEntryDate.person_id).toBe(world.oldHolderId)
    expect(onEntryDate.entry_date_provisional, 'judged ON the date given, never on punched_at').toBe(
      SHIFT_ENTRY_DATE,
    )

    // The mistake entry_date exists to prevent: judged on the out-punch's OWN local date,
    // the badge has already expired (valid_to is that exact midnight) and no candidate is
    // left — spec.md:256's "none -> quarantine(unknown_badge)" branch, never a guess and
    // never the in-punch owner by default.
    const onPunchedAt = await service.resolve(outRow, OUT_PUNCH_OWN_DATE)
    expect(onPunchedAt.resolution_status).toBe('quarantined')
    expect(onPunchedAt.resolution_reason).toBe('unknown_badge')
    expect(onPunchedAt.person_id, 'a badge nobody holds resolves to nobody, never a guess').toBeNull()
  })

  it('PairingService would join the two punches into ONE pair on the shift\'s entry day — RED, P3-T07 owes PairingService', async () => {
    // THE RED: `createPairingService()` throws the same way, before `.pair()` runs.
    const pairing = createPairingService()

    // The seeded world holds exactly ONE shift's two punches, so a correct run creates
    // exactly one pair and orphans nothing — cheap corroboration read off the summary
    // `pair()` returns, which the assertions below on `punch_pair` alone never touch.
    const summary = await pairing.pair(world.batchId, 'oldest_plausible')
    expect(summary.pairs_created, 'one shift, one pair — nothing else was seeded').toBe(1)
    expect(summary.orphan_outs_queued, 'the out-punch has its in-punch — it never orphans').toBe(0)

    const pair = await pairRowFor(world.inPunch.id)
    expect(pair, 'the out-punch pairs with the pending in-punch — it never orphans').toBeDefined()
    expect(pair?.out_event_id).toBe(world.outPunch.id)
    expect(pair?.entry_date, 'BR-5: the day of the FIRST entry punch, not the out-punch\'s own day').toBe(
      SHIFT_ENTRY_DATE,
    )
    expect(pair?.person_id).toBe(world.oldHolderId)
    expect(pair?.duration_seconds).toBe(
      expectedDurationSeconds(ammanInstant(SHIFT_ENTRY_DATE, '17:44'), ammanInstant(OUT_PUNCH_OWN_DATE, '06:00')),
    )
    // `crosses_midnight` is GENERATED from `in_at`/`out_at` alone (0300:312-316) — the
    // database's own corroboration that this is the crossing shift CASE ONE is about,
    // never a value this test asserts by fiat.
    expect(pair?.crosses_midnight, '17:44 the 31st to 06:00 the 1st — two different Amman dates').toBe(true)
  })
})

describe('CASE TWO · a badge reassigned on the 1st does not take the previous holder\'s crossing shift', () => {
  const BADGE = 'TB777'
  const SHIFT_ENTRY_DATE = '2026-07-31'
  /** The day the badge changes hands — closed for the old holder, opened for the new one. */
  const REASSIGNMENT_DAY = '2026-08-01'
  const OLD_VALID_FROM = '2026-07-01'

  type World = {
    siteId: string
    deviceSerial: string
    oldHolderId: string
    newHolderId: string
    inPunch: SeededPunchEvent
    outPunch: SeededPunchEvent
    batchId: string
  }

  let world!: World

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const devices = await ensureCorpusDevicesFixture({ siteId: org.siteId })
    const oldHolder = await seedPersonFixture({ n: 1, nameAr: 'الحامل السابق للبطاقة' })
    const newHolder = await seedPersonFixture({ n: 2, nameAr: 'الحامل الجديد للبطاقة' })

    // PD-133: client_badge -> the DEVICE. Two rows, one badge, adjacent half-open periods —
    // legal under `person_identifier_one_live_owner` (`0103:119-126`) because the ranges
    // share zero days, and it is exactly how a real reassignment is recorded: CLOSE the old
    // row, OPEN the new one, never edit the value in place.
    await seedIdentifierFixture({
      n: 1,
      personId: oldHolder.id,
      kind: 'client_badge',
      value: BADGE,
      scopeDeviceSerial: devices.attarat.serial,
      scopeSiteId: null,
      validFrom: OLD_VALID_FROM,
      validTo: REASSIGNMENT_DAY,
    })
    await seedIdentifierFixture({
      n: 2,
      personId: newHolder.id,
      kind: 'client_badge',
      value: BADGE,
      scopeDeviceSerial: devices.attarat.serial,
      scopeSiteId: null,
      validFrom: REASSIGNMENT_DAY,
      validTo: null,
    })

    const batch = await seedImportBatchFixture({ deviceId: devices.attarat.id, siteId: org.siteId })
    const inAt = ammanInstant(SHIFT_ENTRY_DATE, '20:15')
    const outAt = ammanInstant(REASSIGNMENT_DAY, '05:30')
    // REWORK (blocking finding): pre-resolved to `oldHolder`, same reasoning as CASE ONE —
    // pairing runs AFTER resolution (0300:244-246, 0300:257) and this test exercises
    // PairingService alone, so it has to hand it punches a real resolve() run would have
    // already attributed. The NEW holder's negative control ("judged on punched_at he would
    // get this shift") stays where it actually bites: the ResolutionService test below
    // (`wronglyJudged`), which calls `.resolve()` fresh against `person_identifier` and does
    // not depend on what this fixture pre-seeded here.
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: devices.attarat.serial,
        rawBadge: BADGE,
        punchedAt: inAt,
        punchState: 'check_in',
        entryDateProvisional: SHIFT_ENTRY_DATE,
        personId: oldHolder.id,
        resolutionStatus: 'resolved',
      },
      {
        deviceSerial: devices.attarat.serial,
        rawBadge: BADGE,
        punchedAt: outAt,
        punchState: 'check_out',
        // BR-5: this out-punch's entry date is the 31st (the pending in-punch's date), even
        // though its own local date is the 1st — the reassignment day.
        entryDateProvisional: SHIFT_ENTRY_DATE,
        personId: oldHolder.id,
        resolutionStatus: 'resolved',
      },
    ])
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) {
      throw new Error('CASE TWO beforeEach: seedPunchEventsFixture did not return both punches')
    }

    world = {
      siteId: org.siteId,
      deviceSerial: devices.attarat.serial,
      oldHolderId: oldHolder.id,
      newHolderId: newHolder.id,
      inPunch,
      outPunch,
      batchId: batch.id,
    }
  })

  it('the SAME badge names the old holder on the shift\'s entry day and the new holder on the out-punch\'s own day — GREEN, spec.md\'s own predicate over seeded data, never a service', async () => {
    const onEntryDate = await candidatesFor(BADGE, world.deviceSerial, world.siteId, SHIFT_ENTRY_DATE)
    expect(onEntryDate).toEqual([world.oldHolderId])

    const onOwnDate = await candidatesFor(BADGE, world.deviceSerial, world.siteId, REASSIGNMENT_DAY)
    expect(onOwnDate, 'the badge changed hands exactly at this boundary — the two rows share zero days').toEqual([
      world.newHolderId,
    ])
  })

  it('ResolutionService would attribute the whole shift to the OLD holder on its entry date, and to the incoming NEW holder if judged on punched_at instead — RED, P3-T07 owes ResolutionService', async () => {
    const inRow = await readPunchEventRow(world.inPunch.id, world.inPunch.punchedAt)
    const outRow = await readPunchEventRow(world.outPunch.id, world.outPunch.punchedAt)

    // THE RED, same as CASE ONE: the factory throws before `.resolve()` is ever reached.
    const service = createResolutionService()

    // Both punches of ONE shift, judged on the SAME entry date — the day it started — both
    // resolve to the OLD holder. This is the "does not attribute a 31st-to-1st shift to the
    // new holder" half of gate.md's row, asserted BY ID rather than by an "unchanged" count.
    const inResolved = await service.resolve(inRow, SHIFT_ENTRY_DATE)
    expect(inResolved.resolution_status).toBe('resolved')
    expect(inResolved.person_id).toBe(world.oldHolderId)

    const outResolved = await service.resolve(outRow, SHIFT_ENTRY_DATE)
    expect(outResolved.resolution_status).toBe('resolved')
    expect(outResolved.person_id, 'the badge that covers 31 July is still the OLD holder\'s').toBe(
      world.oldHolderId,
    )

    // The mistake entry_date exists to prevent, named explicitly: judged on the out-punch's
    // OWN local date (the reassignment day), the ONLY candidate left is the NEW holder — a
    // man credited with a night he did not work. This is `ResolutionService`'s designed
    // sensitivity to `on`, which is exactly why the CALLER must pass the entry date and not
    // `punched_at` — never a claim that resolve() itself is wrong to answer per the date it
    // is given.
    const wronglyJudged = await service.resolve(outRow, REASSIGNMENT_DAY)
    expect(wronglyJudged.resolution_status).toBe('resolved')
    expect(wronglyJudged.person_id).toBe(world.newHolderId)
  })

  it('PairingService would join the crossing shift into ONE pair carrying the OLD holder — RED, P3-T07 owes PairingService', async () => {
    // THE RED, same as CASE ONE.
    const pairing = createPairingService()

    // Same corroboration as CASE ONE, and it matters MORE here: a buggy pairing rule that
    // fabricated a SECOND pair (one per identifier row instead of one per shift) would still
    // pass a bare "pair exists" check below, but not `pairs_created === 1`.
    const summary = await pairing.pair(world.batchId, 'oldest_plausible')
    expect(summary.pairs_created, 'one shift, one pair — nothing else was seeded').toBe(1)
    expect(summary.orphan_outs_queued, 'the out-punch has its in-punch — it never orphans').toBe(0)

    // REWORK (blocking finding): the prior version asserted `count(*) FROM punch_pair WHERE
    // person_id = newHolder` was 0 — but this fixture now seeds NO punch that could ever
    // attribute to the new holder (both rows are pre-resolved to `oldHolder`, per the
    // `beforeEach` comment above), so that count was 0 by construction and proved nothing a
    // typo couldn't also satisfy. The genuine "new holder gets NOTHING from `punched_at`"
    // control already lives above, at `wronglyJudged` — a FRESH `.resolve()` call against
    // `person_identifier`, independent of anything this fixture pre-seeds. What is left for
    // PAIRING alone to prove is the join and the date, scoped to what `pair()` actually owns:
    // it does not re-run resolution, so it is judged only on whether it (a) joins the two
    // real punches into one row rather than orphaning either, (b) computes `entry_date` from
    // BR-5 (the in-punch's day, the 31st) rather than the out-punch's own day (the 1st, the
    // reassignment day), and (c) carries forward the person its punches ALREADY carry rather
    // than dropping it, duplicating it, or re-deriving it from `punched_at`.
    const pair = await pairRowFor(world.inPunch.id)
    expect(pair, 'the two punches join into one pair rather than becoming two people\'s orphans').toBeDefined()
    expect(pair?.out_event_id, 'the join').toBe(world.outPunch.id)
    expect(pair?.entry_date, 'BR-5: the 31st, from the in-punch, never the 1st').toBe(SHIFT_ENTRY_DATE)
    expect(pair?.duration_seconds).toBe(
      expectedDurationSeconds(ammanInstant(SHIFT_ENTRY_DATE, '20:15'), ammanInstant(REASSIGNMENT_DAY, '05:30')),
    )
    expect(
      pair?.person_id,
      'the pair carries the person its punches already carry, unchanged by the join',
    ).toBe(world.oldHolderId)
    // Same GENERATED corroboration as CASE ONE (0300:312-316): 20:15 the 31st to 05:30 the
    // 1st are two different Amman dates.
    expect(pair?.crosses_midnight, 'the reassignment happens at exactly this midnight').toBe(true)
  })
})
