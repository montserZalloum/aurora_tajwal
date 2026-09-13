import { beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { appRolePool, ownerPool } from '../../setup.js'

/**
 * Phase 4, P4-T02 (delta) — `midnight_ph_decision` append-only supersession (PD-348).
 *
 * The old schema carried a blanket `UNIQUE (day_classification_id)`, which contradicted the
 * spec's own rule that «a wrong decision is superseded by a new queue item and a new row»
 * (`spec.md` §1.3, `gate.md` §2's `midnight-decision-audit.spec.ts`): under that UNIQUE a
 * second row for the same day was impossible, so the first decision could never be
 * superseded while remaining immutable evidence.
 *
 * The redesign removes the blanket UNIQUE and adds `superseded_at`/`superseded_by` plus a
 * PARTIAL unique index on `(day_classification_id) WHERE superseded_at IS NULL`, so exactly
 * one row is current and any number stay as evidence. A composite self-FK requires a
 * supersession target to be a decision about the SAME day classification and legal entity.
 * The application role may ADD a row and stamp the lifecycle columns, but a decided field is
 * immutable and DELETE is refused — the column-level UPDATE grant (0301/PD-107). This file
 * proves all halves at the database, with real `day_classification` rows built through the
 * phase-1/phase-3 fixtures.
 *
 * The decision service (`POST /classification/midnight-ph/{item}/decide`) is P4-T05/T10; this
 * is the schema the service writes through.
 */

const DAY_ONE = '2026-05-14'
const DAY_TWO = '2026-05-15'
const DAY_SECONDS = 8 * 3600

type World = {
  dayOneId: string
  dayTwoId: string
  recordOneId: string
  recordTwoId: string
  reasonCodeId: string
}

async function seedDecisionWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const recordOne = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: DAY_ONE,
    payableSeconds: DAY_SECONDS,
  })
  const recordTwo = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: DAY_TWO,
    payableSeconds: DAY_SECONDS,
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'MPHDEC' })

  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-MIDNIGHT', default_legal_entity_id(), 'p4 midnight world', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-MIDNIGHT', default_legal_entity_id(), 'record', $1, '2026-05', 'manual',
             'running', 'RS-P4-MIDNIGHT')`,
    [recordOne.id],
  )

  const seedDay = async (id: string, recordId: string, entryDate: string): Promise<void> => {
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_day_kind, actual_seconds, basic_seconds, overtime_seconds, rest_day_seconds,
          holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::date, 'work', 28800, 28800, 0, 0, 0, 0,
               0, 0, false, NULL, 'RS-P4-MIDNIGHT', 1, NULL, 'roster_comparison', false, true,
               '{}'::jsonb, NULL, 'p4-t02-hash', 'CRUN-P4-MIDNIGHT')`,
      [id, recordId, contract.id, person.id, entryDate],
    )
  }
  await seedDay('DC-P4-MIDNIGHT-1', recordOne.id, DAY_ONE)
  await seedDay('DC-P4-MIDNIGHT-2', recordTwo.id, DAY_TWO)

  return {
    dayOneId: 'DC-P4-MIDNIGHT-1',
    dayTwoId: 'DC-P4-MIDNIGHT-2',
    recordOneId: recordOne.id,
    recordTwoId: recordTwo.id,
    reasonCodeId,
  }
}

async function seedQueueItem(id: string, attendanceRecordId: string): Promise<string> {
  await ownerPool().query(
    `INSERT INTO review_queue_item (id, legal_entity_id, kind, subject_ref)
     VALUES ($1, default_legal_entity_id(), 'midnight_ph_choice',
             jsonb_build_object('attendance_record_id', $2::text))`,
    [id, attendanceRecordId],
  )
  return id
}

/** Closes an item the way the decide service does, so a new one for the subject may open. */
async function resolveQueueItem(id: string): Promise<void> {
  await ownerPool().query(
    `UPDATE review_queue_item
        SET status = 'resolved', resolution_kind = 'acknowledged',
            resolved_by = 'fixture-actor', resolved_at = now()
      WHERE id = $1`,
    [id],
  )
}

async function insertDecision(
  id: string,
  dayClassificationId: string,
  reviewItemId: string,
  reasonCodeId: string,
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO midnight_ph_decision
       (id, legal_entity_id, day_classification_id, review_item_id, first_pass,
        computed_overtime_first, computed_basic_first, weighted_hours_delta, default_source,
        chosen_source, decided_by, reason_code_id)
     VALUES ($1, default_legal_entity_id(), $2, $3, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
             '{"overtime_first":"3.5","basic_first":"-3.5"}'::jsonb, 'overtime_first',
             'overtime_first', 'fixture-actor', $4)`,
    [id, dayClassificationId, reviewItemId, reasonCodeId],
  )
}

/** The supersession write the service will make: stamp the current row, insert the new one. */
async function supersede(
  currentDecisionId: string,
  replacementDecisionId: string,
  dayClassificationId: string,
  reviewItemId: string,
  reasonCodeId: string,
): Promise<void> {
  await withTransaction(async (tx) => {
    await tx.query(
      `UPDATE midnight_ph_decision SET superseded_at = now(), superseded_by = $2 WHERE id = $1`,
      [currentDecisionId, replacementDecisionId],
    )
    await tx.query(
      `INSERT INTO midnight_ph_decision
         (id, legal_entity_id, day_classification_id, review_item_id, first_pass,
          computed_overtime_first, computed_basic_first, weighted_hours_delta, default_source,
          chosen_source, decided_by, reason_code_id)
       VALUES ($1, default_legal_entity_id(), $2, $3, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
               '{"overtime_first":"3.5","basic_first":"-3.5"}'::jsonb, 'overtime_first',
               'basic_first', 'reviewer-actor', $4)`,
      [replacementDecisionId, dayClassificationId, reviewItemId, reasonCodeId],
    )
  })
}

async function currentDecisionIds(dayClassificationId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM midnight_ph_decision
      WHERE day_classification_id = $1 AND superseded_at IS NULL ORDER BY id`,
    [dayClassificationId],
  )
  return rows.map((row) => row.id)
}

describe('P4 · midnight_ph_decision supersession lifecycle (PD-348)', () => {
  let world: World

  beforeEach(async () => {
    world = await seedDecisionWorld()
  })

  it('refuses a second CURRENT decision, so one-per-day is a schema fact', async () => {
    const item = await seedQueueItem('RQI-1', world.recordOneId)
    await insertDecision('MPD-1', world.dayOneId, item, world.reasonCodeId)
    await expect(
      insertDecision('MPD-2', world.dayOneId, item, world.reasonCodeId),
    ).rejects.toMatchObject({ code: '23505', constraint: 'midnight_ph_decision_current' })
    expect(await currentDecisionIds(world.dayOneId)).toEqual(['MPD-1'])
  })

  it('lets a later decision supersede the first: a NEW queue item, old row immutable evidence', async () => {
    const firstItem = await seedQueueItem('RQI-1', world.recordOneId)
    await insertDecision('MPD-1', world.dayOneId, firstItem, world.reasonCodeId)
    // The service closes the settled item before a new one can open for the same subject
    // (`review_queue_item_one_open_per_subject`).
    await resolveQueueItem(firstItem)
    const secondItem = await seedQueueItem('RQI-2', world.recordOneId)

    await supersede('MPD-1', 'MPD-2', world.dayOneId, secondItem, world.reasonCodeId)

    expect(await currentDecisionIds(world.dayOneId)).toEqual(['MPD-2'])
    const { rows } = await ownerPool().query<{
      superseded_at: Date | null
      superseded_by: string | null
      chosen_source: string
    }>('SELECT superseded_at, superseded_by, chosen_source FROM midnight_ph_decision WHERE id = $1', [
      'MPD-1',
    ])
    // The old row is evidence: its DECIDED content is untouched, only the lifecycle moved.
    expect(rows[0]?.chosen_source).toBe('overtime_first')
    expect(rows[0]?.superseded_at).not.toBeNull()
    expect(rows[0]?.superseded_by).toBe('MPD-2')

    // The replacement names the DISTINCT new queue item, not the settled one.
    const replacement = await ownerPool().query<{ review_item_id: string; superseded_at: Date | null }>(
      'SELECT review_item_id, superseded_at FROM midnight_ph_decision WHERE id = $1',
      ['MPD-2'],
    )
    expect(replacement.rows[0]?.review_item_id).toBe(secondItem)
    expect(replacement.rows[0]?.superseded_at).toBeNull()
  })

  it('gives the application role the supersession stamp and nothing else', async () => {
    // The supersession write above already ran as the application role (`withTransaction`
    // connects on `appPool`), proving the two lifecycle columns are writable. This case adds
    // the other direction.
    const item = await seedQueueItem('RQI-1', world.recordOneId)
    await insertDecision('MPD-1', world.dayOneId, item, world.reasonCodeId)

    const pool = appRolePool()
    try {
      await expect(
        pool.query(`UPDATE midnight_ph_decision SET chosen_source = 'basic_first' WHERE id = $1`, [
          'MPD-1',
        ]),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pool.query('DELETE FROM midnight_ph_decision WHERE id = $1', ['MPD-1']),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
  })

  it('keeps the paired lifecycle invariant: an instant with no replacement is refused', async () => {
    const item = await seedQueueItem('RQI-1', world.recordOneId)
    await insertDecision('MPD-1', world.dayOneId, item, world.reasonCodeId)
    await expect(
      ownerPool().query(`UPDATE midnight_ph_decision SET superseded_at = now() WHERE id = 'MPD-1'`),
    ).rejects.toMatchObject({ code: '23514', constraint: 'midnight_ph_decision_superseded_pair' })
  })

  it('refuses a supersession target from ANOTHER day classification (and rolls back)', async () => {
    const itemOne = await seedQueueItem('RQI-1', world.recordOneId)
    const itemTwo = await seedQueueItem('RQI-2', world.recordTwoId)
    await insertDecision('MPD-1', world.dayOneId, itemOne, world.reasonCodeId)
    // A current decision about the OTHER day. It must not be usable as this day's replacement.
    await insertDecision('MPD-2', world.dayTwoId, itemTwo, world.reasonCodeId)

    // The composite self-FK is deferred, so the refusal surfaces at COMMIT — and the whole
    // transaction rolls back, leaving MPD-1 current and unstamped.
    await expect(
      withTransaction(async (tx) => {
        await tx.query(
          `UPDATE midnight_ph_decision SET superseded_at = now(), superseded_by = $2 WHERE id = $1`,
          ['MPD-1', 'MPD-2'],
        )
      }),
    ).rejects.toMatchObject({ code: '23503', constraint: 'midnight_ph_decision_superseded_same_day' })

    expect(await currentDecisionIds(world.dayOneId)).toEqual(['MPD-1'])
    const { rows } = await ownerPool().query<{ superseded_at: Date | null }>(
      'SELECT superseded_at FROM midnight_ph_decision WHERE id = $1',
      ['MPD-1'],
    )
    expect(rows[0]?.superseded_at, 'a refused supersession moves nothing').toBeNull()
  })
})
