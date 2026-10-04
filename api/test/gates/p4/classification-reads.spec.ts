import {
  classificationCoverageResponseSchema,
  classificationDayResponseSchema,
  personDayResponseSchema,
  type ClassificationDayResponse,
  type ErrorEnvelope,
  type PersonDayResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * P4-FIX-08 — the classification day and person-day reads (P4-T14 repair scope 4).
 *
 * The T14 gate found both published phase-4 read contracts with no route in front of them:
 *
 *   > `ClassificationController` registers run, summary, run-by-id and midnight decision,
 *   > but not day or person-day reads. (gate review, repair scope 4)
 *
 * `gate.md` §2 has no row for either route, so this file is the regression pin the repair
 * brief is written against. It exercises the ALREADY-PUBLISHED contracts
 * (`classificationDayQuerySchema` / `classificationDayResponseSchema`,
 * `personDayQuerySchema` / `personDayResponseSchema`, `packages/contracts/src/classification/api.ts`)
 * over real HTTP against real seeded rows.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Both routes are unregistered: every request answers the
 *   router-miss 404 and the future 200/422 pins fail. No assertion here accepts a 404 as the
 *   expected answer for the day read, and the `assertReached` guards below exclude 403/500 so
 *   a permission failure or a throwing handler cannot satisfy a pin.
 * - **Reaches the writer.** The route is the subject. The fixtures seed the SUBJECTS only —
 *   org, person, contract, roster cover, attendance records, `day_classification`,
 *   `person_day_classification` and review-queue rows through `ownerPool()` and the p1/p2/p3
 *   helpers. Nothing pre-builds a response payload.
 * - **Golden not from the SUT.** Every expected value is a hand-written INPUT (spec §4's route
 *   table, `CONVENTIONS.md` §4's `{rows, total_row_count}` aggregate law/INV-9, PD-347's
 *   `superseded_at IS NULL` current-row rule, PD-349's roster-cover semantics). No service is
 *   called and no total is read back before it is asserted.
 * - **Negative control is reachable.** Each scope assertion has a contrasting row that must NOT
 *   appear: a RESOLVED classification item, an item on another record, a non-classification
 *   kind, a superseded person-day row, and a second legal entity's session.
 * - **Pins sourced.** spec §4 (`GET /classification/day?record=`, `person-day?person=&date=` /
 *   `?person=&period=`, CURRENT unless `include_superseded=true`); PD-347; PD-348; INV-9;
 *   CONVENTIONS §4 (422 one envelope, aggregates state the row count); the tenancy rule
 *   (ORCHESTRATION §2.5 A: a foreign id is an indistinguishable 404).
 * - **Tenancy probes (genuine).** The day route addresses an entity-scoped row by id, so the
 *   same-entity call must first REACH a handler (not 404), then the foreign call must be a 404
 *   in the error envelope IDENTICAL to a missing id's. The person-day list read is scoped by
 *   the caller's entity, so a second entity sees `rows: []`, `total_row_count: 0`.
 *
 * Serial-safe and tenant-specific: one world per `it()`, all ids distinct per suffix, all
 * scope reads driven by the seeded entity/person/record rather than literals.
 */

const HOUR = 3600

type ReadWorld = {
  legalEntityId: string
  personId: string
  contractId: string
  recordId: string
  otherRecordId: string
  dayId: string
  otherDayId: string
  traceId: string
  currentDay14Id: string
  currentDay15Id: string
  supersededDay15Id: string
  openItemId: string
  resolvedItemId: string
  otherRecordItemId: string
  nonClassificationItemId: string
}

/**
 * One classification read world. `suffix` keeps every hand-written id distinct within a test
 * (the harness truncates between tests, but not within one).
 */
async function seedReadWorld(suffix: string): Promise<ReadWorld> {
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
    payableSeconds: 13 * HOUR,
  })
  const otherRecord = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: '2026-05-15',
    payableSeconds: 9 * HOUR,
  })

  const ruleSetId = `RS-P4-FIX08-${suffix}`
  const runId = `CRUN-P4-FIX08-${suffix}`
  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, $2, 'p4 fix08 reads', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [ruleSetId, org.legalEntityId],
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ($1, $2, 'contract', $3, '2026-05', 'manual', 'running', $4)`,
    [runId, org.legalEntityId, contract.id, ruleSetId],
  )

  // Two day rows. 13 h: basic 7.5 + OT 1.5 (authorised) + rest 0.5 + holiday 3.5. The
  // continuity and authorised/unauthorised CHECKs hold by construction.
  const day14 = {
    id: `DC-P4-FIX08-14-${suffix}`,
    actual: 13 * HOUR,
    basic: 7.5 * HOUR,
    overtime: 1.5 * HOUR,
    rest: 0.5 * HOUR,
    holiday: 3.5 * HOUR,
    authorised: 1.5 * HOUR,
    unauthorised: 0,
    trace: `TR-P4-FIX08-14-${suffix}`,
  }
  const day15 = {
    id: `DC-P4-FIX08-15-${suffix}`,
    actual: 9 * HOUR,
    basic: 8 * HOUR,
    overtime: 1 * HOUR,
    rest: 0,
    holiday: 0,
    authorised: 1 * HOUR,
    unauthorised: 0,
    trace: `TR-P4-FIX08-15-${suffix}`,
  }
  for (const [index, day] of [day14, day15].entries()) {
    const recordId = index === 0 ? record.id : otherRecord.id
    const date = index === 0 ? '2026-05-14' : '2026-05-15'
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
         VALUES ($1, $2, $3, $4, $5, $6::date, 28800, 'work', $7, $8, $9, $10, $11, 0,
                 $12, $13, false, NULL, $14, 1, $15, 'roster_comparison', false, true,
                 '{}'::jsonb, NULL, $16, $17)`,
      [
        day.id,
        org.legalEntityId,
        recordId,
        contract.id,
        person.id,
        date,
        day.actual,
        day.basic,
        day.overtime,
        day.rest,
        day.holiday,
        day.authorised,
        day.unauthorised,
        ruleSetId,
        day.trace,
        `p4-fix08-${suffix}-${index}`,
        runId,
      ],
    )
  }

  await ownerPool().query(
    `UPDATE classification_run
        SET status = 'complete', record_count = 2, finished_at = '2026-05-16T06:00:00Z'
      WHERE id = $1`,
    [runId],
  )

  // The person-day layer for the same person: 2026-05-14 current, 2026-05-15 current, and a
  // SUPERSEDED 2026-05-15 evidence row (PD-347). The superseded row is the negative control
  // for the default `superseded_at IS NULL` filter.
  const current14 = `PDC-P4-FIX08-14-${suffix}`
  const current15 = `PDC-P4-FIX08-15-${suffix}`
  const superseded15 = `PDC-P4-FIX08-15S-${suffix}`
  const personDayRows = [
    {
      id: current14,
      date: '2026-05-14',
      total: 13 * HOUR,
      basic: 8 * HOUR,
      overtime: 5 * HOUR,
      supersededAt: null as string | null,
      supersededBy: null as string | null,
    },
    {
      id: current15,
      date: '2026-05-15',
      total: 9 * HOUR,
      basic: 8 * HOUR,
      overtime: 1 * HOUR,
      supersededAt: null,
      supersededBy: null,
    },
    {
      // 10 h: 8 statutory basic + 2 statutory overtime — deliberately different from the
      // current 15th row so an include_superseded response is distinguishable.
      id: superseded15,
      date: '2026-05-15',
      total: 10 * HOUR,
      basic: 8 * HOUR,
      overtime: 2 * HOUR,
      supersededAt: '2026-05-16T06:00:00+03:00',
      supersededBy: current15,
    },
  ]
  for (const row of personDayRows) {
    await ownerPool().query(
      `INSERT INTO person_day_classification
         (id, legal_entity_id, person_id, entry_date, total_actual_seconds,
          statutory_basic_seconds, statutory_overtime_seconds, contract_count,
          contributing_contract_ids, trace_id, concurrency_check_kind, over_16h, over_24h,
          statutory_day_seconds, superseded_at, superseded_by)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, 1, ARRAY[$8]::text[], $9, 'time_overlap',
               false, false, 28800, $10::timestamptz, $11)`,
      [
        row.id,
        org.legalEntityId,
        person.id,
        row.date,
        row.total,
        row.basic,
        row.overtime,
        contract.id,
        `PDTR-P4-FIX08-${row.id}`,
        row.supersededAt,
        row.supersededBy,
      ],
    )
  }

  // Queue items on the record: one open classification item (must be returned), one RESOLVED
  // classification item (must not), one open item on the OTHER record (must not), and one open
  // item of a NON-classification kind (must not — the read returns classification refs only).
  const openItem = await seedReviewQueueItemFixture({
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: record.id },
    status: 'open',
  })
  const resolvedItem = await seedReviewQueueItemFixture({
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: record.id },
    status: 'resolved',
  })
  const otherRecordItem = await seedReviewQueueItemFixture({
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: otherRecord.id },
    status: 'open',
  })
  const nonClassificationItem = await seedReviewQueueItemFixture({
    kind: 'stale_reference_disagreement',
    subjectRef: { attendance_record_id: record.id },
    status: 'open',
  })

  return {
    legalEntityId: org.legalEntityId,
    personId: person.id,
    contractId: contract.id,
    recordId: record.id,
    otherRecordId: otherRecord.id,
    dayId: day14.id,
    otherDayId: day15.id,
    traceId: day14.trace,
    currentDay14Id: current14,
    currentDay15Id: current15,
    supersededDay15Id: superseded15,
    openItemId: openItem.id,
    resolvedItemId: resolvedItem.id,
    otherRecordItemId: otherRecordItem.id,
    nonClassificationItemId: nonClassificationItem.id,
  }
}

/** The red must never be a permission failure or a throwing handler wearing the route gap's clothes. */
function assertReached(response: { status: number; text: string }, expected: number): void {
  expect(response.status, `not a permission failure: ${response.text}`).not.toBe(403)
  expect(response.status, `a registered controller that throws is not a missing route: ${response.text}`).not.toBe(500)
  expect(response.status, `expected ${expected}, got ${response.status} (${response.text})`).toBe(expected)
}

describe('P4-FIX-08 · the classification day read (GET /api/classification/day?record=)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('returns the caller-entity current row, its trace_id and only that record\u2019s open classification refs', async () => {
    const world = await seedReadWorld('day')
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/classification/day?record=${world.recordId}`)

    // RED HERE: the route is unregistered, so this is the router-miss 404.
    assertReached(response, 200)
    if (response.status !== 200) return
    const body = response.body as ClassificationDayResponse
    // The published contract, parsed — a route that returns a shape the contract refuses is
    // not the wired read.
    const parsed = classificationDayResponseSchema.parse(body)

    expect(parsed.day_classification.id).toBe(world.dayId)
    expect(parsed.day_classification.attendance_record_id).toBe(world.recordId)
    expect(parsed.day_classification.legal_entity_id).toBe(world.legalEntityId)
    expect(parsed.day_classification.actual_seconds).toBe(13 * HOUR)
    expect(parsed.trace_id).toBe(world.traceId)

    // Only the record's OPEN CLASSIFICATION item: not the resolved one, not the other
    // record's, not the non-classification kind.
    expect(parsed.open_queue_items.map((item) => item.id)).toEqual([world.openItemId])
    expect(parsed.open_queue_items[0]?.kind).toBe('midnight_ph_choice')
    for (const excluded of [
      world.resolvedItemId,
      world.otherRecordItemId,
      world.nonClassificationItemId,
    ]) {
      expect(
        parsed.open_queue_items.map((item) => item.id),
        `the day read leaked queue item ${excluded}`,
      ).not.toContain(excluded)
    }
  })

  it('answers a foreign record and a missing record with the SAME 404 in the error envelope', async () => {
    const world = await seedReadWorld('day-tenancy')
    const second = await seedSecondLegalEntity()
    try {
      // STEP 1: the route must REACH its handler for the owning entity. Today it is
      // unregistered and answers 404, so this fails — which keeps the foreign 404 below from
      // being satisfied by the router miss.
      const own = await app.asStaff()
      const sameEntity = await own.agent.get(`/api/classification/day?record=${world.recordId}`)
      expect(
        sameEntity.status,
        `the route has not reached a handler — got ${sameEntity.status} (${sameEntity.text})`,
      ).not.toBe(404)

      // STEP 2: a foreign entity's identical request and a truly missing id are the same 404.
      const foreign = await app.asStaffOf(second.id)
      const foreignResponse = await foreign.agent.get(`/api/classification/day?record=${world.recordId}`)
      const missing = await own.agent.get(`/api/classification/day?record=DC-P4-FIX08-MISSING`)
      expect(foreignResponse.status, 'a foreign entity sees 404, never 403').toBe(404)
      expect(missing.status, 'a missing record sees 404').toBe(404)
      const foreignEnvelope = foreignResponse.body as ErrorEnvelope
      const missingEnvelope = missing.body as ErrorEnvelope
      expect(foreignEnvelope.code, 'the error envelope is used, not a bare 404').toBeTruthy()
      expect(foreignEnvelope.code, 'foreign and missing are indistinguishable').toBe(missingEnvelope.code)
    } finally {
      await second.cleanup()
    }
  })

  it('422s a malformed query (no record, empty record, unknown parameter)', async () => {
    await seedReadWorld('day-422')
    const { agent } = await app.asStaff()

    const noRecord = await agent.get('/api/classification/day')
    assertReached(noRecord, 422)
    const emptyRecord = await agent.get('/api/classification/day?record=')
    assertReached(emptyRecord, 422)
    const unknownParam = await agent.get('/api/classification/day?record=DC-P4-FIX08-ANY&bogus=1')
    assertReached(unknownParam, 422)
  })
})

describe('P4-FIX-08 · the classification person-day read (GET /api/classification/person-day)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('answers person+date with the current row and person+period with the month, stating the scope count', async () => {
    const world = await seedReadWorld('pd')
    const { agent } = await app.asStaff()

    const byDate = await agent.get(
      `/api/classification/person-day?person=${world.personId}&date=2026-05-14`,
    )
    // RED HERE: the route is unregistered, so this is the router-miss 404.
    assertReached(byDate, 200)
    if (byDate.status !== 200) return
    const dateBody = personDayResponseSchema.parse(byDate.body as PersonDayResponse)
    expect(dateBody.rows.map((row) => row.id)).toEqual([world.currentDay14Id])
    expect(dateBody.total_row_count, 'INV-9: the date scope states its own count').toBe(1)
    expect(dateBody.rows[0]?.statutory_basic_seconds).toBe(8 * HOUR)
    expect(dateBody.rows[0]?.statutory_overtime_seconds).toBe(5 * HOUR)

    const byPeriod = await agent.get(
      `/api/classification/person-day?person=${world.personId}&period=2026-05`,
    )
    assertReached(byPeriod, 200)
    const periodBody = personDayResponseSchema.parse(byPeriod.body as PersonDayResponse)
    expect(periodBody.rows.map((row) => row.id).toSorted()).toEqual(
      [world.currentDay14Id, world.currentDay15Id].toSorted(),
    )
    expect(periodBody.total_row_count, 'INV-9: the period scope states its own count').toBe(2)
  })

  it('reads a stored day_sum_only person-day row for legacy frozen and superseded history', async () => {
    const world = await seedReadWorld('pd-day-sum-compat')
    const { agent } = await app.asStaff()
    await ownerPool().query(
      `UPDATE person_day_classification SET concurrency_check_kind = 'day_sum_only'
        WHERE id = $1`,
      [world.currentDay14Id],
    )

    const response = await agent.get(
      `/api/classification/person-day?person=${world.personId}&date=2026-05-14`,
    )
    assertReached(response, 200)
    expect(response.status).toBe(200)
    const body = personDayResponseSchema.parse(response.body as PersonDayResponse)
    expect(body.rows[0]?.concurrency_check_kind).toBe('day_sum_only')
  })

  it('returns CURRENT rows only by default and appends the superseded evidence with include_superseded=true', async () => {
    const world = await seedReadWorld('pd-superseded')
    const { agent } = await app.asStaff()

    const current = await agent.get(
      `/api/classification/person-day?person=${world.personId}&period=2026-05`,
    )
    assertReached(current, 200)
    if (current.status !== 200) return
    const currentBody = personDayResponseSchema.parse(current.body as PersonDayResponse)
    expect(
      currentBody.rows.map((row) => row.id),
      'the default read must exclude a superseded row (PD-347)',
    ).not.toContain(world.supersededDay15Id)
    expect(currentBody.total_row_count).toBe(2)

    const withHistory = await agent.get(
      `/api/classification/person-day?person=${world.personId}&period=2026-05&include_superseded=true`,
    )
    assertReached(withHistory, 200)
    const historyBody = personDayResponseSchema.parse(withHistory.body as PersonDayResponse)
    expect(historyBody.rows.map((row) => row.id)).toContain(world.supersededDay15Id)
    expect(historyBody.total_row_count, 'the audit view states the wider count').toBe(3)
    const evidence = historyBody.rows.find((row) => row.id === world.supersededDay15Id)
    expect(evidence?.superseded_at).not.toBeNull()
    expect(evidence?.superseded_by).toBe(world.currentDay15Id)

    const dayWithHistory = await agent.get(
      `/api/classification/person-day?person=${world.personId}&date=2026-05-15&include_superseded=true`,
    )
    assertReached(dayWithHistory, 200)
    const dayHistoryBody = personDayResponseSchema.parse(dayWithHistory.body as PersonDayResponse)
    expect(dayHistoryBody.rows.map((row) => row.id).toSorted()).toEqual(
      [world.currentDay15Id, world.supersededDay15Id].toSorted(),
    )
    expect(dayHistoryBody.total_row_count).toBe(2)
  })

  it('422s the mutual-exclusion and malformed query values (both/neither date-period, missing person, bad include_superseded)', async () => {
    const world = await seedReadWorld('pd-422')
    const { agent } = await app.asStaff()

    const both = await agent.get(
      `/api/classification/person-day?person=${world.personId}&date=2026-05-14&period=2026-05`,
    )
    assertReached(both, 422)
    const neither = await agent.get(`/api/classification/person-day?person=${world.personId}`)
    assertReached(neither, 422)
    const noPerson = await agent.get('/api/classification/person-day?period=2026-05')
    assertReached(noPerson, 422)
    const badDate = await agent.get(`/api/classification/person-day?person=${world.personId}&date=14/05/2026`)
    assertReached(badDate, 422)
    const badPeriod = await agent.get(`/api/classification/person-day?person=${world.personId}&period=2026-5`)
    assertReached(badPeriod, 422)
    const badInclude = await agent.get(
      `/api/classification/person-day?person=${world.personId}&period=2026-05&include_superseded=maybe`,
    )
    assertReached(badInclude, 422)
  })

  it('exposes nothing to a second legal entity (rows [], total_row_count 0)', async () => {
    const world = await seedReadWorld('pd-tenancy')
    const second = await seedSecondLegalEntity()
    try {
      const own = await app.asStaff()
      const sameEntity = await own.agent.get(
        `/api/classification/person-day?person=${world.personId}&period=2026-05`,
      )
      // STEP 1: the route must reach a handler for the owning entity before the foreign read
      // below can mean anything.
      assertReached(sameEntity, 200)

      const foreign = await app.asStaffOf(second.id)
      const foreignResponse = await foreign.agent.get(
        `/api/classification/person-day?person=${world.personId}&period=2026-05`,
      )
      expect(foreignResponse.status, 'never a 403').not.toBe(403)
      expect(foreignResponse.status, 'a scoped list read answers 200').toBe(200)
      const foreignBody = personDayResponseSchema.parse(foreignResponse.body as PersonDayResponse)
      expect(foreignBody.rows, 'a foreign entity reads no person-day rows').toEqual([])
      expect(foreignBody.total_row_count).toBe(0)
    } finally {
      await second.cleanup()
    }
  })
})

describe('P4-FIX-08 · control — the 422 pin is reachable on an already-registered classification route', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('GET /api/classification/summary with no scope answers 422 in the error envelope', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/classification/summary?period=2026-05')
    expect(response.status, response.text).toBe(422)
    expect((response.body as ErrorEnvelope).code).toBeTruthy()
  })
})

describe('P4/P5 · classification coverage reads', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('reads the live contract set and adds the same scoped coverage to the summary', async () => {
    const world = await seedReadWorld('coverage')
    const { agent } = await app.asStaff()
    const response = await agent.get(
      `/api/classification/coverage?contract=${world.contractId}&period=2026-05`,
    )
    expect(response.status, response.text).toBe(200)
    const coverage = classificationCoverageResponseSchema.parse(response.body)
    expect(coverage.contracts.map((row) => row.employment_contract_id)).toEqual([world.contractId])
    expect(coverage.coverage.records).toBe(2)
    expect(coverage.coverage.classified).toBe(2)
    expect(coverage.coverage.in_flight).toBeNull()
    expect(coverage.coverage.in_flight_error).toBeNull()
    expect(coverage.coverage.last_run_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)

    const summary = await agent.get(
      `/api/classification/summary?contract=${world.contractId}&period=2026-05`,
    )
    expect(summary.status, summary.text).toBe(200)
    expect(classificationCoverageResponseSchema.shape.coverage.parse(
      (summary.body as { coverage: unknown }).coverage,
    ).records).toBe(2)
  })

  it('requires classification.run.execute for coverage', async () => {
    const world = await seedReadWorld('coverage-forbidden')
    const { agent } = await app.asStaffWith(['payroll.run.compute'])
    const response = await agent.get(
      `/api/classification/coverage?contract=${world.contractId}&period=2026-05`,
    )
    expect(response.status, response.text).toBe(403)
  })
})
