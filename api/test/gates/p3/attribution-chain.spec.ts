import { RESOLUTION_KINDS_BY_QUEUE_KIND, RESOLUTION_REF_FIELD } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createAttributionService } from '../../../src/operations/attendance/index.js'
import { createClassificationRunner, createPersonDayClassificationService } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedAssignmentFixture, seedPatternFixture, seedShiftTypesFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
} from '../../fixtures/p3/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'
import { upsertAttributedRecord } from '../../../src/operations/attendance/records/record-upsert.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedRoles } from '../../../db/seed/access-control.js'

/**
 * `gate.md` §2 — `attribution-chain.spec.ts`, verbatim (`gate.md:55`): "work code → contract;
 * roster window («سلامة عامة صباحي» vs «مسائي») → contract; single active contract →
 * contract; otherwise `attribution_ambiguous` with the fallback offered, not applied."
 *
 * A CITATION CORRECTION BEFORE ANYTHING ELSE. The row's own Arabic pair does not exist as a
 * single shift-type name anywhere in the tree — neither the corpus nor either seed catalogue
 * carries «سلامة عامة صباحي» as one string. «السلامة العامة» (general safety) is a DEPARTMENT
 * name (`packages/seed-data/src/core.ts:37`); «صباحي» / «مسائي» are two DIFFERENT catalogues'
 * SHIFT names — `packages/seed-data/src/roster.ts:18,20` ("صباحي ١٢ ساعة" 06:00-18:00 /
 * "مسائي ٨ ساعات" 15:00-23:00, a different pair of windows) and the one this file actually
 * draws on, `seedShiftTypesFixture` (`api/test/fixtures/p2/index.ts:343-344`): `morningId` =
 * code `SH-D12`, `name_ar` **"صباحي ١٢ ساعة"**, window `06:00-18:00`; `eveningId` = code
 * `SH-N12`, `name_ar` **"مسائي ١٢ ساعة"**, window `18:00-06:00` (`crosses_midnight = true`).
 * The gate row quotes a compound description, not a literal name; this file uses the real
 * morning/evening pair phase 2's own fixture builder ships, and names each one against its
 * actual `name_ar` below rather than inventing the row's phrase as a string nothing seeds.
 *
 * ## What this file is really guarding
 *
 * `spec.md` §2.7 (`FR-EMP-15`, `spec.md:316-328`), quoted in full because the ORDER is the
 * subject and every case below turns on which step gets there first:
 *
 * ```
 * attribute(pair, person, entry_date):
 *     1. pair.in_event.work_code maps to a contract            # switchable per site
 *     2. exactly one active contract whose roster window contains in_at
 *     3. exactly one contract active on entry_date               # the overwhelming majority
 *     4. -> review_queue(attribution_ambiguous)                  # supervisor classifies; the
 *                                                                # configurable fallback is OFFERED
 *                                                                # in the queue, never applied
 * ```
 *
 * `operations/attendance/index.ts:334` names the three positive steps as a closed union —
 * `AttributionStep = 'work_code' | 'roster_window' | 'sole_active_contract'` — and `:344-352`
 * gives the fourth outcome its own shape, `{ outcome: 'ambiguous', queue_item_id,
 * candidate_contract_ids }`, with NO `employment_contract_id` field at all. That omission is
 * not this file's discovery — it is the enforcement. A caller cannot read an "applied"
 * contract out of the ambiguous branch, because the TYPE has nowhere to put one.
 *
 * FOUR CASES, each built so ONLY its own step can answer it — the discipline the brief names
 * as the whole difficulty of this file. A case where a later step would ALSO answer, and
 * would AGREE, proves nothing about the order; STEP 1 and STEP 2 below therefore each build a
 * SECOND contract whose own step would give a DIFFERENT verdict, and each has a GREEN test —
 * today, against no unimplemented service — proving the fixture really does disagree with
 * itself before anything asks what `attribute()` would do about it.
 *
 * A NAME COLLISION WORTH FLAGGING SO THE NEXT READER DOES NOT CONFUSE THE TWO. `roster_window`
 * is ALSO a `punch_pair.pairing_method` value (`0300_attendance_ingestion.sql:325-329`,
 * `PAIRING_METHODS`, `enums.ts:129-139`) — station B's own tie-break for a same-state punch
 * against an ambiguous shift boundary (`spec.md` §2.6, the paragraph beginning "`roster_window`
 * is used when Punch State alone is untrustworthy"). That is a PAIRING decision made before
 * this file's world begins. The `AttributionStep` of the same name (`index.ts:334`) is a
 * CONTRACT-attribution decision made after a pair already exists. Every pair seeded below
 * carries `pairing_method: 'state_machine'` (`seedPunchPairFixture`'s own default)
 * precisely so nothing here is mistaken for exercising the other one.
 *
 * ## The boundary — two files already own adjacent ground, one more will
 *
 * **`resolution-entry-date.spec.ts` (landed, wave 2) owns WHICH PERSON a badge is** — identity
 * resolution, `spec.md` §2.4, run on the entry day, before pairing. This file starts one step
 * later: every punch below is seeded already `resolutionStatus: 'resolved'`, `personId` set,
 * exactly as that file's own `beforeEach` explains it must be for a pairing-and-after test
 * (`resolution-entry-date.spec.ts:96-110`) — `punch_event.person_id`'s own comment
 * (`0300_attendance_ingestion.sql:244-249`) says resolution runs AFTER the insert, and
 * `POST /imports/{id}/rerun`'s own comment (`:257`, "re-runs resolve, clean and pair over
 * the same punches") names the order explicitly: resolve, then clean, then pair.
 * PD-133/R-1 is the same fact from the other side: identifier SCOPE is resolution's problem
 * — a device-scoped seed error there changes which punches even ARRIVE as a pair — never
 * which contract one attributes to. No `person_identifier` row is seeded anywhere below.
 *
 * **`c8-attendance-truth-hierarchy.spec.ts` (wave 5, not yet landed) will own WHICH EVIDENCE
 * WINS** when the machine, a manual entry and a suggestion disagree about one record's
 * numbers. This file never asks that question: every case has exactly one pair and no
 * competing evidence; `device_seconds` is asserted once, as the exact `out_at - in_at` the
 * pair's own CHECK computed, never adjusted, never compared against a second source.
 *
 * **`spec.md:351` (§2.9) also raises `attribution_ambiguous`, from a DIFFERENT detector** —
 * same-instant overlap across two ALREADY-ATTRIBUTED records at different sites, an
 * `AlertsService` concurrency finding. STEP 4 below is the OTHER route into the same kind —
 * `attribute()`'s own step 4, raised on a single pair with no attributed record on EITHER
 * side yet. `person-day-alerts.spec.ts` (this wave's sibling, also unwritten) owns the §2.9
 * route; STEP 4 has one pair and one candidate set, never two already-written records, so the
 * two cannot be confused by construction.
 *
 * ## Where the red comes from
 *
 * `createAttributionService()` (`records.factories.ts:6-8`) throws
 * `owedBy('AttributionService', 'P3-T08')` (`not-implemented.ts:11-13`,
 * "`${service} is not implemented yet — ${task} owes it`") the INSTANT it is called — before
 * `.attribute()` is ever reached. Every `it()` below calls it as the first line of the block
 * that documents the future call, so the one failure is always that throw, never a fixture
 * error underneath it: every `expect` ABOVE that line runs today, for real, against real
 * seeded rows, and is GREEN. `AttributionService` has no HTTP surface in `spec.md` §4 at all
 * (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md` §B.1's barrel table, row 6 —
 * attribution runs inside the ingestion pipeline, never behind a controller), so this file
 * makes no HTTP request and needs no `createTestApp()`.
 * `createQueueService()` (`queues.factories.ts:12-14`) throws the
 * same way for `P3-T09`, but nothing below calls it: the review-queue ROW STEP 4's
 * `attribute()` must write is read back with a plain `ownerPool()` query — the way a fixture
 * error would be caught in any other file here — not through the service that will one day
 * let a human ACT on it.
 *
 * ## The harness
 *
 * `api/test/setup.ts`'s `beforeEach` truncates every business table before EACH test (PD-147
 * corrects "per file" to "per test"; verified current at `setup.ts:128-130`, five lines past
 * where PD-147 itself cites it — the truncation call moved, the rule did not). Nothing here
 * imports a heavy corpus (R-21's one-`it()`-per-import exception names `c1`, `c3`,
 * `no-silent-cleaning`, `pairing-rate`, `c5`, `c6` — not this file), so every `it()` below
 * simply rebuilds its own small world in its own `beforeEach`, the way
 * `resolution-entry-date.spec.ts` does. `legal_entity` survives truncation (PD-148, R-16),
 * but nothing here reads `ot_authorization_gate_from` or `sync_staleness_window_days`, so
 * `withAttendanceSettings` is not needed. `seedAttendanceRuleLayer()` IS needed once, in
 * STEP 4 alone — the only case that creates a `review_queue_item`, whose
 * `due_at`/`escalates_to_role_id`/`blocks_close` are resolved from the active `queue_sla`
 * rule at detection (`spec.md` §2.13) and would otherwise resolve against no rule at all.
 */

/** A `shift_type` window, read back exactly as phase 2 stored it — never guessed. */
type RosterWindow = { windowStart: string; windowEnd: string; crossesMidnight: boolean; nameAr: string }

/**
 * `spec.md:322`'s step 3 predicate, copied rather than reimplemented — the same discipline
 * `resolution-entry-date.spec.ts:138-155`'s `candidatesFor` follows for step 1's own
 * predicate: "exactly one contract active on entry_date." `employment_contract.status` and
 * the half-open `[effective_from, effective_to)` range (`0103_identity.sql`'s
 * `employment_contract` columns) are the only two facts the sentence names, so this reads
 * exactly those two and nothing a guessed implementation might add on top.
 */
async function activeContractIdsOn(personId: string, entryDate: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM employment_contract
      WHERE person_id = $1 AND status = 'active'
        AND effective_from <= $2::date
        AND (effective_to IS NULL OR $2::date < effective_to)
      ORDER BY id`,
    [personId, entryDate],
  )
  return rows.map((row) => row.id)
}

/**
 * The shift window step 2 needs for one contract on one date — `pattern_assignment` to
 * `pattern_day` to `shift_type`, the same three tables phase 2's roster-cover section names
 * as "phase 2's shift windows" (`api/test/fixtures/p2/index.ts`, immediately above
 * `SeedRosterCoverOptions`). Returns `undefined` when no assignment covers the date at all —
 * the shape PD-137/R-6 describes: "a fixture without roster cover cannot exercise step 2 at
 * all," which for this predicate means it has nothing to compare, never a false match.
 */
async function rosterWindowOn(contractId: string, entryDate: string): Promise<RosterWindow | undefined> {
  const { rows } = await ownerPool().query<{
    window_start: string
    window_end: string
    crosses_midnight: boolean
    name_ar: string
  }>(
    `SELECT st.window_start::text, st.window_end::text, st.crosses_midnight, st.name_ar
       FROM pattern_assignment pa
       JOIN pattern_day pd ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = $2::date
       JOIN shift_type st ON st.id = pd.shift_type_id
      WHERE pa.employment_contract_id = $1
        AND pa.valid_from <= $2::date
        AND (pa.valid_to IS NULL OR $2::date < pa.valid_to)`,
    [contractId, entryDate],
  )
  const row = rows[0]
  if (!row) return undefined
  return {
    windowStart: row.window_start,
    windowEnd: row.window_end,
    crossesMidnight: row.crosses_midnight,
    nameAr: row.name_ar,
  }
}

/**
 * Whether a wall-clock `HH:MM` instant sits inside a shift window — the same wrap
 * `shift_type_crosses_midnight_agrees` (`0200_rostering.sql:118-119`,
 * `CHECK (crosses_midnight = (window_end <= window_start))`) encodes at the schema level.
 * Pure arithmetic on two fixed clock strings this file itself chose, never a number pulled
 * from an implementation.
 */
function windowContainsTime(window: RosterWindow, hhmm: string): boolean {
  const start = window.windowStart.slice(0, 5)
  const end = window.windowEnd.slice(0, 5)
  return window.crossesMidnight ? hhmm >= start || hhmm < end : hhmm >= start && hhmm < end
}

/**
 * Step 1's own predicate, read back exactly as `activeContractIdsOn` reads step 3's and
 * `rosterWindowOn` reads step 2's: which ACTIVE contracts, if any, carry this exact
 * `employment_contract.device_work_code` (`seedContractFixture`'s `deviceWorkCode`,
 * `api/test/fixtures/p1/index.ts:813,882`). Every STEP-1-shaped case below is proven by
 * BOTH ends of the fixture's own disagreement — a window alone is not step 1's fact.
 */
async function workCodeContractIdsFor(personId: string, workCode: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM employment_contract
      WHERE person_id = $1 AND device_work_code = $2 AND status = 'active'
      ORDER BY id`,
    [personId, workCode],
  )
  return rows.map((row) => row.id)
}

/**
 * `employment_contract.device_work_code`, read back off one contract by id — the other
 * direction of the same fact `workCodeContractIdsFor` reads, needed wherever a case's own
 * title claims a contract carries NO code rather than naming which one does.
 */
async function contractDeviceWorkCode(contractId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ device_work_code: string | null }>(
    'SELECT device_work_code FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const row = rows[0]
  if (!row) throw new Error(`contractDeviceWorkCode: no employment_contract row for ${contractId}`)
  return row.device_work_code
}

/**
 * `punch_event.work_code`, read back off one punch by id (`api/test/fixtures/p3/index.ts:765,
 * 768`, the column `seedPunchEventsFixture`'s own `workCode` option writes). `SeededPunchEvent`
 * — what `seedPunchEventsFixture` hands back — carries only `{id, punchedAt, deviceSerial,
 * rawBadge}`; it never echoes the code back, so proving what the IN-PUNCH actually carries
 * needs this same plain read-back the file already uses for every other fixture fact.
 */
async function punchWorkCode(punchEventId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ work_code: string | null }>(
    'SELECT work_code FROM punch_event WHERE id = $1',
    [punchEventId],
  )
  const row = rows[0]
  if (!row) throw new Error(`punchWorkCode: no punch_event row for ${punchEventId}`)
  return row.work_code
}

/** `punch_pair.employment_contract_id` — "Set by attribution (§2.7), which runs after
 *  pairing. Null until it does." (`packages/contracts/src/attendance/punch.ts:793-795`). */
async function pairEmploymentContractId(pairId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ employment_contract_id: string | null }>(
    'SELECT employment_contract_id FROM punch_pair WHERE id = $1',
    [pairId],
  )
  const row = rows[0]
  if (!row) throw new Error(`pairEmploymentContractId: no punch_pair row for ${pairId}`)
  return row.employment_contract_id
}

type RecordRow = {
  id: string
  person_id: string
  employment_contract_id: string
  entry_date: string
  device_seconds: number
  source_flag: string
  site_id: string
  department_id: string | null
  out_of_roster: boolean
}

/** The upsert `spec.md:328` describes, read back by its own unique key
 *  (`0301_attendance_record.sql:99`, `UNIQUE (person_id, employment_contract_id, entry_date)`). */
async function attendanceRecordFor(
  personId: string,
  contractId: string,
  entryDate: string,
): Promise<RecordRow | undefined> {
  const { rows } = await ownerPool().query<RecordRow>(
    `SELECT id, person_id, employment_contract_id, entry_date::text, device_seconds,
            source_flag, site_id, department_id, out_of_roster
       FROM attendance_record
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
    [personId, contractId, entryDate],
  )
  return rows[0]
}

/** Every `attendance_record` on a person's day, regardless of which contract — the count
 *  STEP 4's "no record is written attributing the shift" reads, so a fallback silently
 *  applied to EITHER candidate is caught, not only one named in advance. */
async function attendanceRecordCountOn(personId: string, entryDate: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date',
    [personId, entryDate],
  )
  return Number(rows[0]?.count ?? '0')
}

type QueueItemRow = {
  id: string
  kind: string
  status: string
  person_id: string | null
  subject_ref: unknown
  evidence: Record<string, unknown>
  candidates: unknown
  due_at: string | null
  escalates_to_role_id: string | null
  queue_sla_rule_id: string | null
  blocks_close: boolean
  /** FAL-3 (PD-196): `period = entry_date.slice(0, 7)`, on every kind. */
  period: string | null
  /** FAL-3 (PD-196): set explicitly, never left to the column's own DEFAULT. */
  legal_entity_id: string
}

/** Every column STEP 4 asserts on, off `review_queue_item` (`0302_review_queue.sql`) by id. */
async function queueItemById(id: string): Promise<QueueItemRow | undefined> {
  const { rows } = await ownerPool().query<QueueItemRow>(
    `SELECT id, kind, status, person_id, subject_ref, evidence, candidates,
            due_at::text, escalates_to_role_id, queue_sla_rule_id, blocks_close,
            period, legal_entity_id
       FROM review_queue_item
      WHERE id = $1`,
    [id],
  )
  return rows[0]
}

/** The seconds between two Amman wall-clock instants this file chose itself — never a number
 *  read off an implementation or copied from the corpus (CONVENTIONS §5). */
function secondsBetween(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

describe('STEP 1 · a work code names a contract a later step would have named differently', () => {
  const ENTRY_DATE = '2026-08-10'
  const WORK_CODE = 'WC-EVE-07'
  const IN_TIME = '07:00'
  const OUT_TIME = '15:00'

  type World = {
    personId: string
    siteId: string
    codedContractId: string
    codedDepartmentId: string | null
    morningShiftId: string
    otherContractId: string
    pairId: string
    inPunchId: string
    inAt: string
    outAt: string
  }
  let world!: World

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 1, nameAr: 'مطابقة رمز العمل' })

    // The CODED contract sits on the EVENING window — chosen so that, if step 1 did not
    // exist, step 2 would have nothing here to agree with it.
    const coded = await seedContractFixture({
      n: 1,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      deviceWorkCode: WORK_CODE,
    })
    // The OTHER contract carries no code and sits on the MORNING window the punch's own
    // clock actually falls inside — the DIFFERENT answer a roster-window-only reading would
    // give. Both are active and overlap in time; only the department differs
    // (`employment_contract_no_same_post_overlap`, `0103_identity.sql:178-184`, EXCLUDEs on
    // person + site + department + job_title — a differing department is what lets both live).
    const other = await seedContractFixture({
      n: 2,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: null,
    })

    const shifts = await seedShiftTypesFixture()
    const evening = await seedPatternFixture({
      n: 1,
      code: 'PT-S1-EVE',
      siteId: org.siteId,
      days: [{ date: ENTRY_DATE, day_kind: 'work', seconds: 12 * 3600, shift_type_id: shifts.eveningId }],
    })
    await seedAssignmentFixture({ n: 1, employmentContractId: coded.id, rosterPatternId: evening.id })
    const morning = await seedPatternFixture({
      n: 2,
      code: 'PT-S1-MORN',
      siteId: org.siteId,
      days: [{ date: ENTRY_DATE, day_kind: 'work', seconds: 12 * 3600, shift_type_id: shifts.morningId }],
    })
    await seedAssignmentFixture({ n: 2, employmentContractId: other.id, rosterPatternId: morning.id })

    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
    const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'ATTR-S1-DEV',
          rawBadge: 'ATTR-S1-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          workCode: WORK_CODE,
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'ATTR-S1-DEV',
          rawBadge: 'ATTR-S1-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) {
      throw new Error('STEP 1 beforeEach: seedPunchEventsFixture did not return both punches')
    }

    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: worker.id,
      importBatchId: batch.id,
    })

    world = {
      personId: worker.id,
      siteId: org.siteId,
      codedContractId: coded.id,
      codedDepartmentId: coded.departmentId,
      morningShiftId: shifts.morningId,
      otherContractId: other.id,
      pairId: pair.id,
      inPunchId: inPunch.id,
      inAt,
      outAt,
    }
  })

  it('honours a historical work code on an ended contract before its effective_to', async () => {
    await ownerPool().query(
      `UPDATE employment_contract SET status = 'ended', effective_to = '2026-08-11'::date
        WHERE id = $1`,
      [world.codedContractId],
    )
    const outcome = await createAttributionService().attribute(world.pairId)
    expect(outcome.outcome).toBe('attributed')
    if (outcome.outcome !== 'attributed') throw new Error('expected an attributed outcome')
    expect(outcome.step).toBe('work_code')
    expect(outcome.employment_contract_id).toBe(world.codedContractId)
  })

  it("the fixture itself: the in-punch carries the work code, only the CODED contract answers to it, and only the OTHER one's window holds 07:00 — GREEN, no service involved", async () => {
    // The WORK-CODE half of step 1's own disagreement, proven first: the in-punch really
    // does carry the code, and it is the CODED contract — never the OTHER one — that answers
    // to it. Without this half, "step 1 wins" is only ever demonstrated by its window losing.
    expect(await punchWorkCode(world.inPunchId), "seedPunchEventsFixture's own workCode option").toBe(
      WORK_CODE,
    )
    const codedByWorkCode = await workCodeContractIdsFor(world.personId, WORK_CODE)
    expect(codedByWorkCode, 'exactly the coded contract, never the other one').toEqual([
      world.codedContractId,
    ])

    // The ROSTER-WINDOW half: step 3 could not have answered alone either — both contracts
    // are active on the entry date — so this case's only route to a single answer, absent
    // step 1, runs through step 2.
    const active = await activeContractIdsOn(world.personId, ENTRY_DATE)
    expect(active.toSorted()).toEqual([world.codedContractId, world.otherContractId].toSorted())

    const codedWindow = await rosterWindowOn(world.codedContractId, ENTRY_DATE)
    const otherWindow = await rosterWindowOn(world.otherContractId, ENTRY_DATE)
    expect(codedWindow?.nameAr, "phase 2's own evening shift, SH-N12").toBe('مسائي ١٢ ساعة')
    expect(otherWindow?.nameAr, "phase 2's own morning shift, SH-D12").toBe('صباحي ١٢ ساعة')
    if (!codedWindow || !otherWindow) return
    expect(windowContainsTime(codedWindow, IN_TIME), '18:00-06:00 does not hold 07:00').toBe(false)
    expect(
      windowContainsTime(otherWindow, IN_TIME),
      'a roster-window-only reading would name the OTHER contract, never the coded one',
    ).toBe(true)
  })

  it('AttributionService would attribute the pair to the CODED contract, never the one the window alone would pick — RED, P3-T08 owes AttributionService', async () => {
    // THE RED: throws before `.attribute()` is ever reached.
    const service = createAttributionService()

    const outcome = await service.attribute(world.pairId)
    expect(outcome.outcome).toBe('attributed')
    if (outcome.outcome !== 'attributed') throw new Error('expected an attributed outcome')
    expect(outcome.step, 'step 1 answers before step 2 is ever consulted').toBe('work_code')
    expect(outcome.employment_contract_id).toBe(world.codedContractId)
    expect(outcome.entry_date).toBe(ENTRY_DATE)

    expect(await pairEmploymentContractId(world.pairId), 'punch.ts:793-795').toBe(world.codedContractId)

    const record = await attendanceRecordFor(world.personId, world.codedContractId, ENTRY_DATE)
    expect(record, "spec.md:328's upsert on (person, contract, entry_date)").toBeDefined()
    if (!record) return
    expect(record.id).toBe(outcome.record_id)
    expect(record.device_seconds, "station B's exact seconds, never rounded").toBe(
      secondsBetween(world.inAt, world.outAt),
    )
    expect(record.source_flag).toBe('آلي')
    expect(record.site_id, "spec.md:328: site_id/department_id from the CONTRACT").toBe(world.siteId)
    expect(record.department_id).toBe(world.codedDepartmentId)
    expect(record.out_of_roster, 'the coded contract IS covered by a roster').toBe(false)
  })

  it('PD-619 moves a paid pair from A to B and refreshes both contract-day payables', async () => {
    await seedAttendanceRuleLayer()
    // Both contracts cover the same hours; work-code step 1 selects the key, so a
    // changed code is the only reason the pair moves. A must lose real payable time.
    await ownerPool().query(
      `UPDATE pattern_day SET shift_type_id = $3
        WHERE roster_pattern_id IN (
          SELECT roster_pattern_id FROM pattern_assignment WHERE employment_contract_id = $1
        ) AND date = $2::date`,
      [world.codedContractId, ENTRY_DATE, world.morningShiftId],
    )
    const service = createAttributionService()
    const first = await service.attribute(world.pairId)
    expect(first.outcome).toBe('attributed')
    if (first.outcome !== 'attributed') throw new Error('expected A attribution')
    const { rows: before } = await ownerPool().query<{ device_seconds: number; payable_seconds: number }>(
      'SELECT device_seconds, payable_seconds FROM attendance_record WHERE id = $1', [first.record_id],
    )
    expect(before[0]).toMatchObject({ device_seconds: 28_800, payable_seconds: 28_800 })
    const ctx: WriteContext = { actorId: 'bd-b18', actorRole: 'system', realm: 'staff', requestId: 'bd-b18' }
    const runner = createClassificationRunner()
    await runner.reclassify(first.record_id, ctx)

    await ownerPool().query('UPDATE employment_contract SET device_work_code = NULL WHERE id = $1', [world.codedContractId])
    await ownerPool().query('UPDATE employment_contract SET device_work_code = $1 WHERE id = $2', [WORK_CODE, world.otherContractId])
    const second = await service.attribute(world.pairId)
    expect(second.outcome).toBe('attributed')
    if (second.outcome !== 'attributed') throw new Error('expected B attribution')
    expect(second.previous_record_id).toBe(first.record_id)
    const { rows } = await ownerPool().query<{
      id: string; employment_contract_id: string; device_seconds: number; payable_seconds: number; pair_seconds: number
    }>(
      `SELECT ar.id, ar.employment_contract_id, ar.device_seconds, ar.payable_seconds,
              COALESCE(SUM(pp.duration_seconds), 0)::integer AS pair_seconds
         FROM attendance_record ar
         LEFT JOIN punch_pair pp ON pp.person_id = ar.person_id
          AND pp.employment_contract_id = ar.employment_contract_id AND pp.entry_date = ar.entry_date
          AND pp.superseded_by_pair_id IS NULL
        WHERE ar.person_id = $1 AND ar.entry_date = $2::date
        GROUP BY ar.id ORDER BY ar.employment_contract_id`,
      [world.personId, ENTRY_DATE],
    )
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.device_seconds).toBe(row.pair_seconds)
    expect(rows.find((row) => row.id === first.record_id)).toMatchObject({ pair_seconds: 0, payable_seconds: 0 })
    expect(rows.find((row) => row.id === second.record_id)).toMatchObject({ pair_seconds: 28_800, payable_seconds: 28_800 })
    // Both classification keys are refreshed after the pair move. Their day rows
    // remain separate, and the emptied A contributes no priced bucket seconds.
    await runner.reclassify(first.record_id, ctx)
    await runner.reclassify(second.record_id, ctx)
    const { rows: classified } = await ownerPool().query<{
      attendance_record_id: string; actual_seconds: number; basic_seconds: number;
      overtime_seconds: number; rest_day_seconds: number; holiday_seconds: number
    }>(
      `SELECT attendance_record_id, actual_seconds, basic_seconds, overtime_seconds,
              rest_day_seconds, holiday_seconds
         FROM day_classification WHERE attendance_record_id = ANY($1::text[])`,
      [[first.record_id, second.record_id]],
    )
    expect(classified.find((day) => day.attendance_record_id === first.record_id)).toMatchObject({
      actual_seconds: 0, basic_seconds: 0, overtime_seconds: 0, rest_day_seconds: 0, holiday_seconds: 0,
    })
    expect(classified.find((day) => day.attendance_record_id === second.record_id)?.actual_seconds).toBe(28_800)
    const { rows: personDays } = await ownerPool().query<{
      contributing_contract_ids: string[]; interval_union_seconds: number; summed_contract_seconds: number
    }>(
      `SELECT contributing_contract_ids, interval_union_seconds, summed_contract_seconds
         FROM person_day_classification
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [world.personId, ENTRY_DATE],
    )
    expect(personDays).toHaveLength(1)
    expect(personDays[0]).toMatchObject({
      contributing_contract_ids: [world.otherContractId],
      interval_union_seconds: 28_800,
      summed_contract_seconds: 28_800,
    })
  })
})

describe('BD-B18 changed pair attribution', () => {
  const ENTRY_DATE = '2026-08-14'
  // PD-619 resolves PD-204's deferred lifecycle: retain the emptied row at zero.
  it('recomputes the old contract-day when its only pair moves to another contract', async () => {
    const org = await seedOrgFixture({ n: 9891 })
    const otherOrg = await seedOrgFixture({ n: 9892 })
    const person = await seedPersonFixture({ n: 9891 })
    const first = await seedContractFixture({ n: 9891, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
    const second = await seedContractFixture({ n: 9892, personId: person.id, siteId: otherOrg.siteId, departmentId: otherOrg.openDepartmentId })
    const pair = await seedPunchPairFixture({
      inAt: ammanInstant(ENTRY_DATE, '08:00'), outAt: ammanInstant(ENTRY_DATE, '16:00'),
      entryDate: ENTRY_DATE, personId: person.id, pairingMethod: 'manual',
    })
    const legalEntityId = await defaultLegalEntityId()
    const input = (contractId: string, siteId: string, departmentId: string) => ({
      personId: person.id, employmentContractId: contractId, entryDate: ENTRY_DATE,
      siteId, departmentId, legalEntityId, actorId: null,
    })
    await withTransaction((tx) => upsertAttributedRecord(tx, pair.id, input(first.id, org.siteId, org.openDepartmentId)))
    await withTransaction((tx) => upsertAttributedRecord(tx, pair.id, input(second.id, otherOrg.siteId, otherOrg.openDepartmentId)))
    const { rows } = await ownerPool().query<{ employment_contract_id: string; device_seconds: number }>(
      `SELECT employment_contract_id, device_seconds FROM attendance_record
        WHERE person_id = $1 AND entry_date = $2::date ORDER BY employment_contract_id`,
      [person.id, ENTRY_DATE],
    )
    expect(rows.find((row) => row.employment_contract_id === first.id)?.device_seconds).toBe(0)
    expect(rows.find((row) => row.employment_contract_id === second.id)?.device_seconds).toBe(28800)
  })

  it('keeps a split day countable when one segment moves and other effective segments remain', async () => {
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture({ n: 9893 })
    const otherOrg = await seedOrgFixture({ n: 9894 })
    const person = await seedPersonFixture({ n: 9893 })
    const first = await seedContractFixture({
      n: 9893, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
    })
    const second = await seedContractFixture({
      n: 9894, personId: person.id, siteId: otherOrg.siteId, departmentId: otherOrg.openDepartmentId,
    })
    const pairInputs = [
      { in: '00:00', out: '08:00' },
      { in: '08:00', out: '12:00' },
      { in: '13:00', out: '18:00' },
    ]
    const pairs = await Promise.all(pairInputs.map(({ in: from, out }) => seedPunchPairFixture({
      inAt: ammanInstant(ENTRY_DATE, from), outAt: ammanInstant(ENTRY_DATE, out),
      entryDate: ENTRY_DATE, personId: person.id, pairingMethod: 'manual',
    })))
    const legalEntityId = await defaultLegalEntityId()
    const input = (contractId: string, siteId: string, departmentId: string) => ({
      personId: person.id, employmentContractId: contractId, entryDate: ENTRY_DATE,
      siteId, departmentId, legalEntityId, actorId: null,
    })
    for (const pair of pairs) {
      await withTransaction((tx) => upsertAttributedRecord(
        tx, pair.id, input(first.id, org.siteId, org.openDepartmentId),
      ))
    }
    const sourceA = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record
        WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
      [person.id, first.id, ENTRY_DATE],
    )
    const moved = await withTransaction((tx) => upsertAttributedRecord(
      tx, pairs[0]!.id, input(second.id, otherOrg.siteId, otherOrg.openDepartmentId),
    ))
    expect(moved.previousRecordId).toBe(sourceA.rows[0]?.id)

    const records = await ownerPool().query<{
      id: string; employment_contract_id: string; device_seconds: number; voided_by_reattribution: boolean
    }>(
      `SELECT id, employment_contract_id, device_seconds, voided_by_reattribution
         FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date
        ORDER BY employment_contract_id`,
      [person.id, ENTRY_DATE],
    )
    const recordA = records.rows.find((row) => row.employment_contract_id === first.id)!
    const recordB = records.rows.find((row) => row.employment_contract_id === second.id)!
    expect(recordA).toMatchObject({ device_seconds: 9 * 3600, voided_by_reattribution: false })
    expect(recordB.device_seconds).toBe(8 * 3600)

    await ownerPool().query(
      `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ('RS-BD-B18-SPLIT', $1, 'split-day witness', 'system', 'draft', 1, 'fixture')`,
      [legalEntityId],
    )
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
       VALUES ('CRUN-BD-B18-SPLIT', $1, 'person', $2, '2026-08', 'manual', 'running',
               'RS-BD-B18-SPLIT')`,
      [legalEntityId, person.id],
    )
    for (const row of [recordA, recordB]) {
      const basic = Math.min(row.device_seconds, 8 * 3600)
      await ownerPool().query(
        `INSERT INTO day_classification
           (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
            roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
            rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
            unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
            rule_set_version, trace_id, classification_source, standard_day_applied,
            qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
            computed_by_run_id)
         VALUES ('DC-BD-B18-' || $1, $2, $1, $3, $4, $5::date, 43200, 'work', $6, $7,
                 $6::integer - $7::integer, 0, 0, 0, 0, $6::integer - $7::integer, false, NULL, 'RS-BD-B18-SPLIT', 1, NULL,
                 'roster_comparison', false, true, '{}'::jsonb, NULL, 'bd-b18-' || $1,
                 'CRUN-BD-B18-SPLIT')`,
        [row.id, legalEntityId, row.employment_contract_id, person.id, ENTRY_DATE, row.device_seconds, basic],
      )
    }

    const ctx: WriteContext = { actorId: 'bd-b18-split', actorRole: 'system', realm: 'staff', requestId: 'bd-b18-split' }
    const personDay = await createPersonDayClassificationService().classify(
      { personId: person.id, entryDate: ENTRY_DATE, statutoryDaySeconds: 8 * 3600 }, ctx,
    )
    expect(personDay).toMatchObject({
      total_actual_seconds: 17 * 3600,
      over_16h: true,
      contributing_contract_ids: [first.id, second.id],
    })
    const alerts = await ownerPool().query<{ kind: string; status: string }>(
      `SELECT kind, status FROM review_queue_item
        WHERE kind = 'over_16h_person_day' AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2`,
      [person.id, ENTRY_DATE],
    )
    expect(alerts.rows).toEqual([{ kind: 'over_16h_person_day', status: 'open' }])
  })
})

describe('STEP 2 · a roster window names a contract "exactly one active contract" alone could not', () => {
  const ENTRY_DATE = '2026-08-11'
  const IN_TIME = '07:00'
  const OUT_TIME = '15:00'

  type World = {
    personId: string
    siteId: string
    morningContractId: string
    morningDepartmentId: string | null
    eveningContractId: string
    pairId: string
    inPunchId: string
    inAt: string
    outAt: string
  }
  let world!: World

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 1, nameAr: 'مطابقة نافذة المناوبة' })

    // Neither contract carries a work code, so step 1 has nothing to read. Both are active
    // on the entry date — step 3 could not answer alone, "exactly one" fails with two — so
    // the ONLY route to a single answer runs through step 2's window.
    const morning = await seedContractFixture({
      n: 1,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const evening = await seedContractFixture({
      n: 2,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: null,
    })

    const shifts = await seedShiftTypesFixture()
    const morningPattern = await seedPatternFixture({
      n: 1,
      code: 'PT-S2-MORN',
      siteId: org.siteId,
      days: [{ date: ENTRY_DATE, day_kind: 'work', seconds: 12 * 3600, shift_type_id: shifts.morningId }],
    })
    await seedAssignmentFixture({ n: 1, employmentContractId: morning.id, rosterPatternId: morningPattern.id })
    const eveningPattern = await seedPatternFixture({
      n: 2,
      code: 'PT-S2-EVE',
      siteId: org.siteId,
      days: [{ date: ENTRY_DATE, day_kind: 'work', seconds: 12 * 3600, shift_type_id: shifts.eveningId }],
    })
    await seedAssignmentFixture({ n: 2, employmentContractId: evening.id, rosterPatternId: eveningPattern.id })

    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
    const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'ATTR-S2-DEV',
          rawBadge: 'ATTR-S2-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'ATTR-S2-DEV',
          rawBadge: 'ATTR-S2-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) {
      throw new Error('STEP 2 beforeEach: seedPunchEventsFixture did not return both punches')
    }

    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: worker.id,
      importBatchId: batch.id,
    })

    world = {
      personId: worker.id,
      siteId: org.siteId,
      morningContractId: morning.id,
      morningDepartmentId: morning.departmentId,
      eveningContractId: evening.id,
      pairId: pair.id,
      inPunchId: inPunch.id,
      inAt,
      outAt,
    }
  })

  it('the fixture itself: no work code exists to read on the punch or on either contract, both contracts are live, and only the MORNING window holds 07:00 — GREEN, no service involved', async () => {
    // The WORK-CODE half, proven rather than assumed: this title says step 1 has nothing to
    // read, so the in-punch's own code and both contracts' own codes are checked directly,
    // never inferred from the fact that neither `beforeEach` above passed one in.
    expect(await punchWorkCode(world.inPunchId), 'no workCode option was ever set on the in-punch').toBeNull()
    expect(
      await contractDeviceWorkCode(world.morningContractId),
      'neither seedContractFixture call above passed deviceWorkCode',
    ).toBeNull()
    expect(await contractDeviceWorkCode(world.eveningContractId)).toBeNull()

    const active = await activeContractIdsOn(world.personId, ENTRY_DATE)
    expect(active, '"exactly one" fails on two — step 3 cannot answer this case alone').toHaveLength(2)
    expect(active.toSorted()).toEqual([world.morningContractId, world.eveningContractId].toSorted())

    const morningWindow = await rosterWindowOn(world.morningContractId, ENTRY_DATE)
    const eveningWindow = await rosterWindowOn(world.eveningContractId, ENTRY_DATE)
    expect(morningWindow?.nameAr).toBe('صباحي ١٢ ساعة')
    expect(eveningWindow?.nameAr).toBe('مسائي ١٢ ساعة')
    if (!morningWindow || !eveningWindow) return
    expect(windowContainsTime(morningWindow, IN_TIME)).toBe(true)
    expect(windowContainsTime(eveningWindow, IN_TIME)).toBe(false)
  })

  it('AttributionService would attribute the pair to the MORNING contract, via the window, never a work code that does not exist — RED, P3-T08 owes AttributionService', async () => {
    // THE RED: throws before `.attribute()` is ever reached.
    const service = createAttributionService()

    const outcome = await service.attribute(world.pairId)
    expect(outcome.outcome).toBe('attributed')
    if (outcome.outcome !== 'attributed') throw new Error('expected an attributed outcome')
    expect(outcome.step, 'no work code exists to read — step 1 finds nothing and yields to step 2').toBe(
      'roster_window',
    )
    expect(outcome.employment_contract_id).toBe(world.morningContractId)
    expect(outcome.entry_date).toBe(ENTRY_DATE)

    expect(await pairEmploymentContractId(world.pairId)).toBe(world.morningContractId)

    const record = await attendanceRecordFor(world.personId, world.morningContractId, ENTRY_DATE)
    expect(record).toBeDefined()
    if (!record) return
    expect(record.id).toBe(outcome.record_id)
    expect(record.device_seconds).toBe(secondsBetween(world.inAt, world.outAt))
    expect(record.source_flag).toBe('آلي')
    expect(record.site_id).toBe(world.siteId)
    expect(record.department_id).toBe(world.morningDepartmentId)
    expect(record.out_of_roster, 'the morning contract IS covered by a roster').toBe(false)
  })
})

describe('STEP 3 · a sole active contract, with no roster to consult at all', () => {
  const ENTRY_DATE = '2026-08-12'
  const IN_TIME = '09:00'
  const OUT_TIME = '17:00'

  type World = {
    personId: string
    siteId: string
    soleContractId: string
    soleDepartmentId: string | null
    pairId: string
    inAt: string
    outAt: string
  }
  let world!: World

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 1, nameAr: 'عقد وحيد بلا تغطية مناوبة' })

    // ONE contract, no work code, and — the point of this case — NO shift type, pattern or
    // assignment is seeded for it at all. PD-137/R-6: without roster cover step 2 cannot
    // even be EVALUATED, not merely fail to narrow to one; the fixture-truth test below
    // reads that absence back directly rather than assuming it.
    const sole = await seedContractFixture({
      n: 1,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })

    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
    const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'ATTR-S3-DEV',
          rawBadge: 'ATTR-S3-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'ATTR-S3-DEV',
          rawBadge: 'ATTR-S3-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) {
      throw new Error('STEP 3 beforeEach: seedPunchEventsFixture did not return both punches')
    }

    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: worker.id,
      importBatchId: batch.id,
    })

    world = {
      personId: worker.id,
      siteId: org.siteId,
      soleContractId: sole.id,
      soleDepartmentId: sole.departmentId,
      pairId: pair.id,
      inAt,
      outAt,
    }
  })

  it('the fixture itself: exactly one active contract, and step 2 has nothing at all to read — GREEN, no service involved', async () => {
    const active = await activeContractIdsOn(world.personId, ENTRY_DATE)
    expect(active).toEqual([world.soleContractId])

    // PD-137/R-6, read directly rather than assumed: no `pattern_assignment` covers this
    // contract on this date, so step 2's own predicate has no row to answer with — it is not
    // that the window fails to contain `in_at`, there IS no window.
    expect(await rosterWindowOn(world.soleContractId, ENTRY_DATE)).toBeUndefined()
  })

  it('attributes a historical pair to its ended contract while the entry date is in its range', async () => {
    await ownerPool().query(
      `UPDATE employment_contract SET status = 'ended', effective_to = '2026-08-13'::date
        WHERE id = $1`,
      [world.soleContractId],
    )
    const outcome = await createAttributionService().attribute(world.pairId)
    expect(outcome.outcome).toBe('attributed')
    if (outcome.outcome !== 'attributed') throw new Error('expected an attributed outcome')
    expect(outcome.employment_contract_id).toBe(world.soleContractId)
    expect(await pairEmploymentContractId(world.pairId)).toBe(world.soleContractId)
  })

  it('AttributionService would attribute the pair to the sole contract by elimination, never by a window that does not exist — RED, P3-T08 owes AttributionService', async () => {
    // THE RED: throws before `.attribute()` is ever reached.
    const service = createAttributionService()

    const outcome = await service.attribute(world.pairId)
    expect(outcome.outcome).toBe('attributed')
    if (outcome.outcome !== 'attributed') throw new Error('expected an attributed outcome')
    expect(
      outcome.step,
      'steps 1 and 2 both find nothing to read — only elimination answers this case',
    ).toBe('sole_active_contract')
    expect(outcome.employment_contract_id).toBe(world.soleContractId)
    expect(outcome.entry_date).toBe(ENTRY_DATE)

    expect(await pairEmploymentContractId(world.pairId)).toBe(world.soleContractId)

    const record = await attendanceRecordFor(world.personId, world.soleContractId, ENTRY_DATE)
    expect(record).toBeDefined()
    if (!record) return
    expect(record.id).toBe(outcome.record_id)
    expect(record.device_seconds).toBe(secondsBetween(world.inAt, world.outAt))
    expect(record.source_flag).toBe('آلي')
    expect(record.site_id).toBe(world.siteId)
    expect(record.department_id).toBe(world.soleDepartmentId)
    // `attendance_record_out_of_roster_insert` (`0301_attendance_record.sql:289-292`) is an
    // AFTER INSERT STATEMENT trigger that sets this from `rostering_day()` for every row the
    // statement wrote — with no roster at all, `rostering_day()` returns no work day, so this
    // upsert lands `out_of_roster = true`. Its PAYABLE consequence (seconds withheld until a
    // supervisor accepts the day, `PayableOutOfRosterGate`,
    // `packages/contracts/src/attendance/record.ts:633-653` — PD-137 cites `record.ts:547-566`,
    // which has moved) is `PayableService`'s territory, not this file's; only the flag is
    // asserted here.
    expect(record.out_of_roster, 'no roster covers this contract on this date at all').toBe(true)
  })
})

describe('STEP 4 · none of the first three steps answers — attribution_ambiguous, the fallback OFFERED, never APPLIED', () => {
  const ENTRY_DATE = '2026-08-13'
  const IN_TIME = '09:00'
  const OUT_TIME = '17:00'

  type World = {
    personId: string
    firstContractId: string
    secondContractId: string
    pairId: string
    inPunchId: string
    inAt: string
    outAt: string
  }
  let world!: World

  beforeEach(async () => {
    // Needed ONLY here: the review-queue item this case creates has its `due_at` /
    // `escalates_to_role_id` / `blocks_close` resolved from the active `queue_sla` rule at
    // detection (`spec.md` §2.13) — with no active rule set, there is nothing to resolve
    // against. PD-147 binds this to `beforeEach`, never `beforeAll`.
    // `role` is truncated before every test and `seedAttendanceRuleLayer()` seeds no role catalogue,
    // so `queue_sla.ts`'s default `escalates_to_role: 'department_head'` would resolve to nothing and
    // the non-null assertion below would hold only if PRODUCTION minted the row — which it must not
    // (`0005_iam.sql`: «seeded, not created at runtime»; PD-233). Seed the catalogue here instead.
    await seedRoles()
    await seedAttendanceRuleLayer()

    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 1, nameAr: 'يوم بلا تغطية ولا رمز عمل' })

    // TWO active contracts, no work code on the punch, and NO roster for either — step 1
    // finds nothing, step 2 has nothing to read for either candidate, step 3's "exactly one"
    // fails on two. Nothing left to answer with but the queue.
    const first = await seedContractFixture({
      n: 1,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const second = await seedContractFixture({
      n: 2,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: null,
    })

    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
    const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'ATTR-S4-DEV',
          rawBadge: 'ATTR-S4-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'ATTR-S4-DEV',
          rawBadge: 'ATTR-S4-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) {
      throw new Error('STEP 4 beforeEach: seedPunchEventsFixture did not return both punches')
    }

    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: worker.id,
      importBatchId: batch.id,
    })

    world = {
      personId: worker.id,
      firstContractId: first.id,
      secondContractId: second.id,
      pairId: pair.id,
      inPunchId: inPunch.id,
      inAt,
      outAt,
    }
  })

  it('the fixture itself: two live contracts, no work code on the punch or on either contract, no roster for either — GREEN, no service involved', async () => {
    // The WORK-CODE half: neither `seedContractFixture` call above passed `deviceWorkCode`,
    // and no `workCode` option was ever set on the in-punch — checked directly, the same
    // discipline as STEP 2's fixture-truth test, because this title makes the identical claim.
    expect(await punchWorkCode(world.inPunchId)).toBeNull()
    expect(await contractDeviceWorkCode(world.firstContractId)).toBeNull()
    expect(await contractDeviceWorkCode(world.secondContractId)).toBeNull()

    const active = await activeContractIdsOn(world.personId, ENTRY_DATE)
    expect(active, '"exactly one" fails on two').toHaveLength(2)
    expect(active.toSorted()).toEqual([world.firstContractId, world.secondContractId].toSorted())
    expect(await rosterWindowOn(world.firstContractId, ENTRY_DATE)).toBeUndefined()
    expect(await rosterWindowOn(world.secondContractId, ENTRY_DATE)).toBeUndefined()
  })

  it('the vocabulary itself refuses an automatic pick — GREEN, landed contracts, no service needed at all', () => {
    // `enums.ts:302-323`'s `RESOLUTION_KINDS_BY_QUEUE_KIND` is what a 422 is checked against
    // (PD-116) and what T-7's action bar is built from (`admissibleResolutionKinds`,
    // `queue.ts:441-443`). For `attribution_ambiguous` it names exactly one resolution, and
    // that resolution POINTS AT A CONTRACT A HUMAN NAMES — this is shipped today, needs no
    // task to land, and is the mechanism "the fallback is offered, never applied" runs on.
    expect(RESOLUTION_KINDS_BY_QUEUE_KIND.attribution_ambiguous).toEqual(['assigned_contract'])
    // `queue.ts:417-431`'s `RESOLUTION_REF_FIELD`: settling the ambiguity requires
    // `resolution_ref.employment_contract_id` — a human's choice, recorded as a reference,
    // never a value `attribute()` could have written for itself.
    expect(RESOLUTION_REF_FIELD.assigned_contract).toBe('employment_contract_id')
  })

  it('AttributionService would raise attribution_ambiguous with both candidates, write NOTHING to attendance_record, and leave the pair unattributed — RED, P3-T08 owes AttributionService', async () => {
    // THE RED: throws before `.attribute()` is ever reached.
    const service = createAttributionService()

    const outcome = await service.attribute(world.pairId)
    expect(outcome.outcome).toBe('ambiguous')
    if (outcome.outcome !== 'ambiguous') throw new Error('expected an ambiguous outcome')
    // Structural, not merely observed: the 'ambiguous' branch of `AttributionOutcome`
    // (`operations/attendance/index.ts:344-352`) has NO `employment_contract_id` field at
    // all — there is nowhere on this value for an "applied" contract to live.
    expect(outcome).not.toHaveProperty('employment_contract_id')
    expect(outcome.queue_item_id).toBeTypeOf('string')
    expect(
      [...outcome.candidate_contract_ids].toSorted(),
      'the fallback is OFFERED — both candidates travel with the outcome',
    ).toEqual([world.firstContractId, world.secondContractId].toSorted())

    // NEVER APPLIED, on the pair: `punch_pair.employment_contract_id` stays NULL
    // (`punch.ts:793-795`) — nobody guessed on this man's behalf.
    expect(await pairEmploymentContractId(world.pairId)).toBeNull()
    // NEVER APPLIED, on the record: no `attendance_record` exists for this person's day AT
    // ALL — not under the first candidate, not under the second. A system that quietly wrote
    // one under either has attributed a man's hours to a cost centre nobody chose.
    expect(await attendanceRecordCountOn(world.personId, ENTRY_DATE)).toBe(0)

    const item = await queueItemById(outcome.queue_item_id)
    expect(item, 'attribute() must write the review_queue_item itself — no QueueService call here').toBeDefined()
    if (!item) return
    expect(item.kind).toBe('attribution_ambiguous')
    expect(item.status).toBe('open')
    expect(item.person_id).toBe(world.personId)
    // `SubjectRefByQueueKind.attribution_ambiguous` (`queue.ts:104`) and its key list
    // (`SUBJECT_REF_KEYS`, `queue.ts:189`): exactly these two keys, per person-day.
    expect(item.subject_ref).toEqual({ person_id: world.personId, entry_date: ENTRY_DATE })
    // `review_queue_item.candidates` (`0302_review_queue.sql:64-66,167-170`;
    // `ReviewQueueItemRow.candidates`, `queue.ts:293-294`) is the PRICED-alternative column —
    // "phase 4 fills these for midnight_ph_choice" — and stays NULL for every other kind,
    // this one included. The two candidate CONTRACTS this file requires live in `evidence`
    // (open by design, `queue.ts:225-240`) under the same field name the outcome itself
    // carries them under, so a reader never has to hold two names for one fact.
    expect(item.candidates).toBeNull()
    expect(item.evidence).toMatchObject({
      candidate_contract_ids: expect.arrayContaining([world.firstContractId, world.secondContractId]),
    })
    expect((item.evidence.candidate_contract_ids as string[]).toSorted()).toEqual(
      [world.firstContractId, world.secondContractId].toSorted(),
    )
    // PD-155's own principle, applied to a second detector: a created item that resolved no
    // SLA at all would satisfy a test that checked only for the item's existence. All three
    // are asserted NON-NULL, not compared against a specific rule's numbers — this file does
    // not re-prove `queue-sla-per-kind.spec.ts`.
    expect(item.due_at, 'spec.md §3: every queue kind has one').not.toBeNull()
    expect(item.escalates_to_role_id).not.toBeNull()
    expect(item.queue_sla_rule_id).not.toBeNull()
    // This finding is not one of the queue kinds that blocks the close by default.
    expect(item.blocks_close).toBe(false)
    // FAL-3 (PD-196): every kind sets `period` from the entry date and `legal_entity_id`
    // explicitly — `pairing.service.ts:274-275, 287-288, 302-303`'s own precedent, applied
    // to `attribute()`'s own raise. `period` is the falsifier: `0302:36-37`'s column
    // DEFAULT has no opinion about it, so this assertion can only pass if the writer sets
    // it. `legal_entity_id` DEFAULTS to `default_legal_entity_id()` (`0302:36-37`), and
    // every fixture below runs in that same entity — so a writer that binds NOTHING would
    // also pass this line. It stays, as a schema-shape control (PD-196 still names the
    // obligation), but only a foreign-entity write — `tenancy-probe.spec.ts`'s probes —
    // can actually falsify whether the bind is explicit.
    expect(item.period, 'PD-196 — period = entry_date.slice(0, 7)').toBe(ENTRY_DATE.slice(0, 7))
    expect(
      item.legal_entity_id,
      'PD-196 — a schema-default control only (see the comment above); not a falsifier on its own',
    ).toBe(await defaultLegalEntityId())
  })
})
