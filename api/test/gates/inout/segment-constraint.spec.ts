import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  ammanInstant,
  dayOf,
  postDeviceImport,
  postManualSegment,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { effectiveSegmentPredicateForDay } from '../../../src/operations/attendance/segments/effective-segments.js'

/**
 * `gates/inout/segment-constraint.spec.ts` — WS-C's migration 1151, the
 * `EXCLUDE USING gist` constraint, proved rather than asserted to exist.
 *
 * ## WHAT THE STUDY ASKED FOR AND WHAT THIS FILE ANSWERS
 * §15 «Implementation constraints»: the constraint is `DEFERRABLE INITIALLY DEFERRED`
 * because the from-to correction inserts the replacement pair and only then points the older
 * ones at it. §22 «WS-C additions»: «Exclusion constraint deferred-commit tests (from-to
 * correction over a device day; §15 Edit). Rerun, badge reprocess and merge never abort.»
 *
 * So three facts, and each one can only be shown by making the database do the thing:
 *
 *  1. **An overlapping pair is refused** — the constraint is really there and really covering.
 *     A hand-written overlap that bypasses the held path must die with 23P01.
 *  2. **Insert-then-supersede COMMITS** — the ordering the deferral exists for. A transaction
 *     that holds two overlapping effective segments for a moment must still commit.
 *  3. **A HELD pair does not collide** — the constraint's predicate excludes it structurally,
 *     which is why an import never has to catch 23P01.
 *
 * The writers that must never abort (a re-import, the from-to correction, a badge reprocess)
 * are exercised through their REAL endpoints above these cases, because a unit test that
 * inserts rows by hand would prove nothing about the paths the plan names.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

describe('PD-673 WS-C · the effective-segment exclusion constraint (migration 1151)', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSCONSTRAINT' })
  })

  it('exists, is DEFERRABLE INITIALLY DEFERRED, and covers attributed non-superseded non-held segments', async () => {
    const { rows } = await ownerPool().query<{
      conname: string
      contype: string
      condeferrable: boolean
      condeferred: boolean
      pg_get_constraintdef: string
    }>(
      `SELECT conname, contype, condeferrable, condeferred, pg_get_constraintdef(oid) AS pg_get_constraintdef
         FROM pg_constraint
        WHERE conrelid = 'punch_pair'::regclass
          AND contype = 'x'
          AND conname = 'punch_pair_effective_segments_do_not_overlap'`,
    )
    expect(rows, 'migration 1151 must have created the EXCLUDE constraint on punch_pair').toHaveLength(1)
    expect(rows[0]?.condeferrable, '§15 — DEFERRABLE, or the insert-then-supersede order cannot commit').toBe(true)
    expect(rows[0]?.condeferred, '§15 — INITIALLY DEFERRED, so the question is asked at COMMIT').toBe(true)

    const definition = rows[0]?.pg_get_constraintdef ?? ''
    expect(definition, 'R1/R7 — the overlap is per PERSON, not per contract').toContain('person_id')
    expect(definition, "the range is the segment's own half-open interval").toContain('tstzrange')
    expect(definition, 'R3 — a HELD segment is structurally exempt, which is why the import never catches 23P01')
      .toContain('held_by_item_id IS NULL')
  })

  it('refuses an overlapping effective segment with 23P01 — the constraint is real, not a comment', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    const [typed] = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(typed, 'the effective segment must exist for the collision to have a target').toBeDefined()

    // A hand-written overlapping pair that BYPASSES the held path — which is precisely the
    // state a future writer could create if it forgot to call `decideHeldOrEffective`. The
    // constraint is the backstop, and it is what makes forgetting loud instead of silent.
    let errorCode: string | null = null
    try {
      await inTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO punch_pair
             (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
              origin, confidence, person_id, employment_contract_id)
           VALUES ($1, (SELECT legal_entity_id FROM punch_pair WHERE id = $2),
                   $3::timestamptz, $4::timestamptz, $5::date, 3600, 'state_machine',
                   'device', 'machine', $6, $7)`,
          [
            `wsc1-overlap-${Date.now()}`,
            typed!.id,
            ammanInstant(ENTRY_DATE, '10:00'),
            ammanInstant(ENTRY_DATE, '11:00'),
            ENTRY_DATE,
            world.personId,
            world.contractId,
          ],
        )
      })
    } catch (error) {
      errorCode = (error as { code?: string }).code ?? null
    }
    expect(
      errorCode,
      'two overlapping EFFECTIVE segments of one person must be refused at COMMIT — 23P01 is the ' +
        'exclusion-constraint SQLSTATE, and DEFERRABLE means it surfaces here, not at INSERT',
    ).toBe('23P01')
  })

  it('commits insert-then-supersede: two overlapping effective segments never coexist at COMMIT', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '08:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '12:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const [devicePair] = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(devicePair, 'the device segment must exist for the correction to supersede').toBeDefined()

    // The EXACT ordering the from-to correction uses (offline-capture.ts:629-658): insert the
    // replacement pair FIRST, then point the earlier one at it. At the midpoint the person has
    // two overlapping EFFECTIVE segments, so an IMMEDIATE constraint would abort this
    // transaction — which is exactly what `DEFERRABLE INITIALLY DEFERRED` exists to allow.
    // The assertion is that the TRANSACTION COMMITS, and that one effective segment survives.
    const replacementId = `wsc1-replacement-${Date.now()}`
    // R1/R5 + `punch_pair_acceptance_is_recorded` (1150, live since the WS-F cut-over): a
    // `supervisor_typed` segment is an acceptance ACT, so it names a real `user_account` that
    // pressed it and when. The replacement below is exactly the shape the from-to correction
    // writes, so it must be a shape the running product can write — a typed segment vouched
    // for by nobody is not one, and the trigger refuses it before the deferral is ever asked.
    const { rows: acceptors } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM user_account
        WHERE legal_entity_id = (SELECT legal_entity_id FROM punch_pair WHERE id = $1)
          AND realm = 'staff' AND status = 'active'
        ORDER BY created_at LIMIT 1`,
      [devicePair!.id],
    )
    const acceptorId = acceptors[0]?.id
    expect(acceptorId, 'the world must hold an active staff account to accept a typed segment').toBeTruthy()
    await inTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO punch_pair
           (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
            origin, confidence, person_id, employment_contract_id, accepted_by, accepted_at)
         VALUES ($1, (SELECT legal_entity_id FROM punch_pair WHERE id = $2),
                 $3::timestamptz, $4::timestamptz, $5::date, 14400, 'manual',
                 'supervisor_typed', 'manual', $6, $7, $8, $9::timestamptz)`,
        [
          replacementId,
          devicePair!.id,
          ammanInstant(ENTRY_DATE, '08:30'),
          ammanInstant(ENTRY_DATE, '12:30'),
          ENTRY_DATE,
          world.personId,
          world.contractId,
          acceptorId,
          `${ENTRY_DATE}T21:00:00+03:00`,
        ],
      )
      await tx.query(
        'UPDATE punch_pair SET superseded_by_pair_id = $1 WHERE id = $2',
        [replacementId, devicePair!.id],
      )
    })

    const effective = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM punch_pair p
        WHERE p.person_id = $1 AND p.employment_contract_id = $2 AND p.entry_date = $3::date
          AND p.superseded_by_pair_id IS NULL
          AND ${effectiveSegmentPredicateForDay('p')}`,
      [world.personId, world.contractId, ENTRY_DATE],
    )
    expect(
      Number(effective.rows[0]?.n),
      'the transaction committed and exactly one effective segment survives — the superseded ' +
        'one stays readable as evidence (R2) and out of every reader',
    ).toBe(1)

    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      record?.device_seconds,
      'and the record is the replacement 08:30 → 12:30 (4 h) — the Σ recomputes from the ' +
        'effective segment rather than accumulating, so a correction is not a double count',
    ).toBe(4 * 3600)
  })

  it('a HELD segment does not collide with the effective segment it was held against', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    // The import itself is the proof: it COMMITS while two overlapping intervals for one person
    // exist on this day, which is only possible because the arriving pair was held before the
    // constraint was reached (§15: «Writers place a colliding device segment as held *before*
    // insert, so an import never fails on the constraint»).
    expect(
      imported.status,
      `an import whose pair collides must be ACCEPTED — the evidence is held, not refused. ` +
        `Got ${imported.status} (${imported.text})`,
    ).toBe(201)

    const held = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))
      .filter((segment) => segment.held_by_item_id !== null)
    expect(held, 'the colliding pair is stored, held, and inside the constraint\'s predicate').toHaveLength(1)
  })
})
