import { describe, expect, it } from 'vitest'
import type { Buckets, DayInput } from '@tajwal/contracts'
import {
  ContinuityViolation,
  createClassificationSourceRegistry,
  createContinuityGuard,
} from '../../src/operations/classification/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'

/**
 * PRD-INV-1 — **the continuity invariant**, the one rule that survives unchanged across
 * every payroll file in the corpus (PRD §5.4). `gate.md` §2 names this file:
 *
 *   > a direct INSERT/UPDATE of a `day_classification` whose buckets do not sum to
 *   > `actual_seconds` raises the CHECK; one whose authorised + unauthorised ≠ overtime
 *   > raises; a second row for the same `attendance_record_id` raises UNIQUE; in code, a
 *   > `ClassificationSource` returning non-summing buckets throws `ContinuityViolation`
 *   > before any write (PRD §8.1: the violation is attempted, not merely absent).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The three DATABASE cases are GREEN today: they attempt
 *   a real violation of the landed 0400 constraints (`day_classification_continuity`,
 *   `day_classification_authorisation`, `day_classification_record_unique`) and assert the
 *   constraint refuses it. The CODE case calls `createContinuityGuard()` /
 *   `createClassificationSourceRegistry()`, which throw `owedBy(…, 'P4-T04')` — the red is
 *   that one throw, never a `toThrow` on the owning seam itself.
 * - **Reaches the writer.** Every row the file asserts is inserted by the file (subjects:
 *   an attendance record, a contract, a person, a rule set, a run). The violations are
 *   attempted directly, as PRD §8.1 requires; no fixture writes a valid classification.
 * - **Golden not from the SUT.** The constraint names and SQLSTATEs come from
 *   `0400_day_classification.sql:96-110`; the branch arithmetic (10 h work vs 8 h roster)
 *   is spec §2.2's own example. Nothing here reads a classification response.
 * - **Negative control is reachable.** The first case inserts a VALID all-zero row first
 *   (`A = 0` on a work day, INV-7) so the failing INSERT is a deliberate second attempt,
 *   not the only shape the schema accepts.
 * - **Pins sourced.** `23514`/`23505` and the constraint names: 0400 lines 96-110.
 * - **Tenancy probe: N/A.** No route, no entity-scoped read by id — this is a schema and
 *   pure-function test.
 */

const DAY_SECONDS = 8 * 3600

type InvWorld = {
  personId: string
  contractId: string
  departmentId: string
  recordId: string
  ruleSetId: string
  runId: string
}

/** The subjects only: a person, a contract, roster cover, one attendance record, a rule
 *  set and a run. The classification row is then inserted by the case itself. */
async function seedInvWorld(): Promise<InvWorld> {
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
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8 })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: '2026-05-14',
    payableSeconds: DAY_SECONDS,
  })

  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-INV1', default_legal_entity_id(), 'p4 inv-01 world', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-INV1', default_legal_entity_id(), 'record', $1, '2026-05', 'manual',
             'running', 'RS-P4-INV1')`,
    [record.id],
  )

  return {
    personId: person.id,
    contractId: contract.id,
    departmentId: org.openDepartmentId,
    recordId: record.id,
    ruleSetId: 'RS-P4-INV1',
    runId: 'CRUN-P4-INV1',
  }
}

type DayBuckets = {
  basic: number
  overtime: number
  restDay: number
  holiday: number
  actual: number
  authorised: number
  unauthorised: number
}

/** A direct 0400 INSERT — the violation is attempted, never hidden behind the service. */
async function insertDay(
  world: InvWorld,
  id: string,
  buckets: Partial<DayBuckets>,
): Promise<void> {
  const b: DayBuckets = {
    basic: 0,
    overtime: 0,
    restDay: 0,
    holiday: 0,
    actual: 0,
    authorised: 0,
    unauthorised: 0,
    ...buckets,
  }
  await ownerPool().query(
    `INSERT INTO day_classification
       (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
        roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
        rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
        unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
        rule_set_version, trace_id, classification_source, standard_day_applied,
        qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
        computed_by_run_id)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, '2026-05-14'::date, 28800, 'work',
             $5, $6, $7, $8, $9, 0, $10, $11, false, NULL, $12, 1, NULL, 'roster_comparison',
             false, $6 > 0, '{}'::jsonb, NULL, 'p4-inv1-hash', $13)`,
    [
      id,
      world.recordId,
      world.contractId,
      world.personId,
      b.actual,
      b.basic,
      b.overtime,
      b.restDay,
      b.holiday,
      b.authorised,
      b.unauthorised,
      world.ruleSetId,
      world.runId,
    ],
  )
}

describe('INV-1 · the BR-1 continuity invariant is a database fact, not a warning', () => {
  it('refuses a row whose buckets do not sum to actual_seconds (day_classification_continuity)', async () => {
    const world = await seedInvWorld()

    // The negative control: an all-zero row is a recorded zero-hour day (INV-7) and lands.
    await insertDay(world, 'DC-INV1-ZERO', { actual: 0 })
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE id = 'DC-INV1-ZERO'`,
    )
    expect(rows[0]?.n, 'a valid all-zero row is the control').toBe('1')

    // Attempt the violation: 100 s of buckets against 200 s actual.
    await expect(
      insertDay(world, 'DC-INV1-CONTINUITY', { actual: 200, basic: 100 }),
    ).rejects.toMatchObject({ code: '23514', constraint: 'day_classification_continuity' })
    const after = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE id = 'DC-INV1-CONTINUITY'`,
    )
    expect(after.rows[0]?.n, 'the violating row did not persist').toBe('0')

    // The UPDATE half (gate.md: INSERT/UPDATE): the same CHECK fires when a later edit
    // breaks the identity, so a reclassification cannot slip past it either.
    await expect(
      ownerPool().query(
        `UPDATE day_classification SET basic_seconds = 100 WHERE id = 'DC-INV1-ZERO'`,
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'day_classification_continuity' })
  })

  it('refuses a row whose authorised + unauthorised overtime does not sum to overtime_seconds (day_classification_authorisation)', async () => {
    const world = await seedInvWorld()

    // basic 100 + overtime 10 = actual 110 satisfies continuity, so the authorisation CHECK
    // is the only one that can speak — a clean falsifier for it.
    await expect(
      insertDay(world, 'DC-INV1-AUTH', {
        actual: 110,
        basic: 100,
        overtime: 10,
        authorised: 4,
        unauthorised: 4,
      }),
    ).rejects.toMatchObject({ code: '23514', constraint: 'day_classification_authorisation' })
  })

  it('refuses a second row for one attendance_record_id (day_classification_record_unique)', async () => {
    const world = await seedInvWorld()
    await insertDay(world, 'DC-INV1-FIRST', { actual: DAY_SECONDS, basic: DAY_SECONDS })

    await expect(
      insertDay(world, 'DC-INV1-SECOND', { actual: DAY_SECONDS, basic: DAY_SECONDS }),
    ).rejects.toMatchObject({ code: '23505', constraint: 'day_classification_record_unique' })
  })

  it('the code continuity guard rejects non-summing buckets before any write (P4-T04)', () => {
    const input: DayInput = {
      actualSeconds: 10 * 3600,
      roster: { kind: 'work', seconds: 8 * 3600 },
      standardDaySeconds: null,
      entryDate: '2026-05-14',
      weekday: 4,
      calendarFlags: { recognisedPublicHoliday: false },
    }
    const nonSumming: Buckets = {
      basic: 8 * 3600,
      overtime: 1 * 3600,
      restDay: 0,
      holiday: 0,
      phAllowance: 0,
    }

    // RED HERE: both factories throw `owedBy(…, 'P4-T04')`. Everything above is real; the
    // assertion below documents the FUTURE guard (spec §2.2, `ContinuityViolation`).
    const guard = createContinuityGuard()
    const source = createClassificationSourceRegistry().forKey('roster_comparison')
    expect(source.key).toBe('roster_comparison')
    expect(() => guard.check(input, nonSumming)).toThrow(ContinuityViolation)
  })
})
