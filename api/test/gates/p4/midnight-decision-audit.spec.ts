import { describe, expect, it } from 'vitest'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { createMidnightPhDecisionService } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { appRolePool, ownerPool, truncateAll } from '../../setup.js'
import { seedSecondLegalEntity } from '../../support/app.js'

/**
 * `gate.md` §2, `gates/p4/midnight-decision-audit.spec.ts` — `midnight_ph_decision`
 * append-only supersession (PD-348) plus the service that writes it.
 *
 *   > `midnight_ph_decision` is append-only SUPERSESSION (PD-348) … a second decision on the
 *   > same record inserts a new row (a new queue item) and stamps the previous current row
 *   > superseded … exactly one row is CURRENT … the old row stays as immutable evidence …
 *   > a second current row raises `midnight_ph_decision_current`.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The second decision is submitted through
 *   `createMidnightPhDecisionService().decide(…)`, which throws
 *   `owedBy('MidnightPhDecisionService', 'P4-T05')`.
 * - **Reaches the writer.** The service writes the NEW row and stamps the PRIOR one; the
 *   fixture seeds the PRIOR current decision, its resolved queue item, the new open item, the
 *   day row and the reason code — every one a SUBJECT the service acts on.
 * - **Golden not from the SUT.** PD-348's lifecycle; the prior row's decided fields are seeded
 *   and asserted unchanged (immutable evidence).
 * - **Negative control is reachable.** The prior current row is written FIRST, so a service that
 *   inserted without stamping would leave TWO current rows and fail the exactly-one assertion.
 * - **Pins sourced.** PD-348 (append-only supersession, column grants), 0402, gate.md's row.
 * - **Tenancy probe.** The decide route is entity-scoped by id; `api-decide.spec.ts` carries the
 *   second-legal-entity 404 probe.
 */

const DAY_SECONDS = 8 * 3600

const CTX: WriteContext = {
  actorId: 'p4-t05-reviewer',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t05-midnight-decision-audit',
  reason: 'سجل قرار اختيار مصدر الانقسام',
}

type World = {
  recordId: string
  dayId: string
  priorDecisionId: string
  priorItemId: string
  secondItemId: string
  reasonCodeId: string
}

async function insertDecision(
  id: string,
  dayId: string,
  itemId: string,
  reasonCodeId: string,
  chosenSource: 'overtime_first' | 'basic_first',
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO midnight_ph_decision
       (id, legal_entity_id, day_classification_id, review_item_id, first_pass,
        computed_overtime_first, computed_basic_first, weighted_hours_delta, default_source,
        chosen_source, decided_by, reason_code_id)
     VALUES ($1, default_legal_entity_id(), $2, $3,
             '{"actualSeconds":50400,"buckets":{"basic":43200,"overtime":7200,"restDay":0,"holiday":0,"phAllowance":0}}'::jsonb,
             '{"basic":28800,"overtime":0,"restDay":0,"holiday":21600,"phAllowance":0}'::jsonb,
             '{"basic":21600,"overtime":7200,"restDay":0,"holiday":21600,"phAllowance":0}'::jsonb,
             '{"overtime_first":"1.5","basic_first":"-1.5"}'::jsonb, 'overtime_first',
             $4, 'p4-t05', $5)`,
    [id, dayId, itemId, chosenSource, reasonCodeId],
  )
}

async function seedDecisionWorld(withPrior = true): Promise<World> {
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
     VALUES ('RS-P4-MDA', default_legal_entity_id(), 'p4 midnight audit', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-MDA', default_legal_entity_id(), 'record', $1, '2026-05', 'manual',
             'running', 'RS-P4-MDA')`,
    [record.id],
  )
  const priorItem = await seedReviewQueueItemFixture({
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: record.id },
    status: 'resolved',
    resolutionKind: 'candidate_chosen',
  })
  await ownerPool().query(
    `INSERT INTO day_classification
       (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
        roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
        rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
        unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
        rule_set_version, trace_id, classification_source, standard_day_applied,
        qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
        computed_by_run_id)
     VALUES ('DC-P4-MDA', default_legal_entity_id(), $1, $2, $3, '2026-05-14'::date, 43200, 'work',
             50400, 28800, 21600, 0, 0, 0, 21600, 0, true, 'overtime_first', 'RS-P4-MDA', 1, NULL,
             'roster_comparison', false, true, '{}'::jsonb, NULL, 'p4-mda-hash', 'CRUN-P4-MDA')`,
    [record.id, contract.id, person.id],
  )
  const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'MPHDECAUD' })
  if (withPrior) {
    await insertDecision('MPD-P4-MDA-PRIOR', 'DC-P4-MDA', priorItem.id, reasonCodeId, 'overtime_first')
    await ownerPool().query(
      `UPDATE day_classification SET midnight_decision_id = 'MPD-P4-MDA-PRIOR' WHERE id = 'DC-P4-MDA'`,
    )
  }
  const secondItem = await seedReviewQueueItemFixture({
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: record.id },
    status: 'open',
  })

  return {
    recordId: record.id,
    dayId: 'DC-P4-MDA',
    priorDecisionId: withPrior ? 'MPD-P4-MDA-PRIOR' : '',
    priorItemId: priorItem.id,
    secondItemId: secondItem.id,
    reasonCodeId,
  }
}

describe('P4 · midnight_ph_decision append-only supersession and the decide writer', () => {
  it('the application role may ADD a decision but may not edit a decided field or DELETE (PD-348)', async () => {
    const world = await seedDecisionWorld(false)
    const pool = appRolePool()
    try {
      await pool.query(
        `INSERT INTO midnight_ph_decision
           (id, legal_entity_id, day_classification_id, review_item_id, first_pass,
            computed_overtime_first, computed_basic_first, weighted_hours_delta, default_source,
            chosen_source, decided_by, reason_code_id)
         VALUES ('MPD-P4-MDA-NEW', default_legal_entity_id(), $1, $2, '{}'::jsonb, '{}'::jsonb,
                 '{}'::jsonb, '{"overtime_first":"0","basic_first":"0"}'::jsonb, 'overtime_first',
                 'basic_first', 'p4-t05', $3)`,
        [world.dayId, world.secondItemId, world.reasonCodeId],
      )
      await expect(
        pool.query(`UPDATE midnight_ph_decision SET chosen_source = 'basic_first' WHERE id = 'MPD-P4-MDA-NEW'`),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pool.query(`DELETE FROM midnight_ph_decision WHERE id = 'MPD-P4-MDA-NEW'`),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pool.end()
    }
  })

  it('a second decision supersedes the prior current row, repoints the day and audits (P4-T05)', async () => {
    const world = await seedDecisionWorld()

    // RED HERE: the factory throws `owedBy('MidnightPhDecisionService', 'P4-T05')`.
    const response = await createMidnightPhDecisionService().decide(
      world.secondItemId,
      { chosen_source: 'basic_first', reason_code_id: world.reasonCodeId, note: 'تجربة القرار' },
      CTX,
    )

    // The new current row is the chosen source; the day points at it.
    expect(response.decision.chosen_source).toBe('basic_first')
    expect(response.decision.superseded_at).toBeNull()
    expect(response.day_classification.midnight_split_source).toBe('basic_first')
    expect(response.day_classification.midnight_decision_id).toBe(response.decision.id)

    // The PRIOR row is superseded evidence with its decided content untouched.
    const { rows: prior } = await ownerPool().query<{
      chosen_source: string
      superseded_at: Date | null
      superseded_by: string | null
    }>(
      `SELECT chosen_source, superseded_at, superseded_by FROM midnight_ph_decision WHERE id = $1`,
      [world.priorDecisionId],
    )
    expect(prior[0]?.chosen_source, 'the prior decided content is immutable').toBe('overtime_first')
    expect(prior[0]?.superseded_at).not.toBeNull()
    expect(prior[0]?.superseded_by).toBe(response.decision.id)

    // Exactly ONE current decision for the day — the new one.
    const { rows: current } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM midnight_ph_decision
        WHERE day_classification_id = $1 AND superseded_at IS NULL`,
      [world.dayId],
    )
    expect(current.map((row) => row.id)).toEqual([response.decision.id])

    // The decision write is audited (spec §2.3 step 3).
    const { rows: audited } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_event
        WHERE action = 'update' AND entity_type = 'midnight_ph_decision'`,
    )
    expect(audited[0]?.n).not.toBe('0')
  })

  it('audits a second-entity decision under the subject entity, even for an actor from the default entity', async () => {
    const pool = ownerPool()
    const { rows: defaults } = await pool.query<{ id: string }>(
      'SELECT id FROM legal_entity WHERE is_default = true',
    )
    const defaultEntityId = defaults[0]!.id
    const actor = await seedUser({ login: 'p4-mda-default-actor' })
    const second = await seedSecondLegalEntity()

    try {
      // Existing P4 fixtures resolve default_legal_entity_id() while seeding. Make
      // their entire subject chain in B, then restore A before the decision write.
      let world: World
      try {
        await pool.query('UPDATE legal_entity SET is_default = false WHERE id = $1', [defaultEntityId])
        await pool.query('UPDATE legal_entity SET is_default = true WHERE id = $1', [second.id])
        world = await seedDecisionWorld(false)
      } finally {
        await pool.query('UPDATE legal_entity SET is_default = false WHERE id = $1', [second.id])
        await pool.query('UPDATE legal_entity SET is_default = true WHERE id = $1', [defaultEntityId])
      }

      const response = await createMidnightPhDecisionService().decide(
        world.secondItemId,
        { chosen_source: 'basic_first', reason_code_id: world.reasonCodeId, note: 'قرار في الكيان الثاني' },
        { ...CTX, actorId: actor.id, legalEntityId: second.id },
      )
      const { rows } = await pool.query<{ legal_entity_id: string }>(
        `SELECT legal_entity_id FROM audit_event
          WHERE entity_type = 'midnight_ph_decision' AND entity_id = $1 AND action = 'update'`,
        [response.decision.id],
      )
      expect(rows).toEqual([{ legal_entity_id: second.id }])
    } finally {
      // As in the cross-entity ingestion spec: clear the whole business world
      // (including owner-only audit rows and person identifiers) before cleanup
      // removes the preserved legal_entity row. This also runs when an assertion fails.
      await truncateAll()
      await second.cleanup()
    }
  })
})
