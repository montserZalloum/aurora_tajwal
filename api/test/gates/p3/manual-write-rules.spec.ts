import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture, seedSiteGeoFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ATTENDANCE_FIXTURE_ACTOR,
  seedAttendanceRecordFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
} from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

const PERIOD = '2026-08'
const ENTRY_DATE = '2026-08-20'
const HOUR = 3_600
const MANAGE = 'attendance.attendance_record.manage'
const ADJUST = 'attendance.adjustment.create'

/**
 * PD-673 R5/WS-D: acceptance is «the submitted segments equal the server's fresh suggestion»,
 * so the two accept cases below need the roster's own WINDOW, not a number. `seedRosterCover
 * Fixture({ hours: 8 })` covers with `officeId`, whose window is 07:00→15:00
 * (`p2/index.ts`'s `COVER_SHIFT_BY_HOURS` and its shift table). `FRESH_SUGGESTION` is that
 * window verbatim; `STALE_SUGGESTION` is 7 h that is NOT it, which is what makes the second
 * case a stale reference rather than a second acceptance.
 */
const FRESH_SUGGESTION = [{ in_at: '07:00', out_at: '15:00' }]
const STALE_SUGGESTION = [{ in_at: '08:00', out_at: '15:00' }]

type WriteBody = {
  record?: { id: string; source_flag: string; corrected?: boolean }
  adjustment?: { id: string; kind: string; from_seconds: { seconds: number }; to_seconds: { seconds: number } } | null
  code?: string
  /** The Arabic refusal text a supervisor reads. Asserted on the T-6 refusal, because the
   *  message is what tells them WHICH screen to go to next. */
  message_ar?: string
  details?: {
    /** PD-673: `code` and `message_en` are what say WHICH arm was retired, so a refusal
     *  witness asserts them and not only the `path`. */
    fields?: Array<{ path: string; code?: string; message_en?: string }>
    other_contract_id?: string
    other_interval?: { in_at: string; out_at: string }
    /** R7: the origin of the segment the write collided with, on a `DeviceSegmentExists`. */
    other_segment_origin?: string
  }
}

async function seedTwoContractsSamePerson(): Promise<{
  personId: string
  siteId: string
  departmentId: string
  contractAId: string
  contractBId: string
}> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture()
  const contractA = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
  })
  await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8 })
  return {
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    contractAId: contractA.id,
    contractBId: contractB.id,
  }
}

async function countRecords(contractId: string, entryDate: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: number }>(
    'SELECT count(*)::int AS count FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
    [contractId, entryDate],
  )
  return rows[0]?.count ?? 0
}

async function seedAutomaticPair(
  personId: string,
  siteId: string,
  contractId: string,
  entryDate: string,
  inAt: string,
  outAt: string,
): Promise<string> {
  const batch = await seedImportBatchFixture({ siteId })
  const { events } = await seedPunchEventsFixture(batch.id, [
    {
      deviceSerial: `MAA-${entryDate}-${contractId.slice(-4)}`,
      rawBadge: `MAA-${entryDate}-${contractId.slice(-4)}`,
      punchedAt: inAt,
      punchState: 'check_in',
      entryDateProvisional: entryDate,
      personId,
      resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier',
      cleaningState: 'kept',
    },
    {
      deviceSerial: `MAA-${entryDate}-${contractId.slice(-4)}`,
      rawBadge: `MAA-${entryDate}-${contractId.slice(-4)}`,
      punchedAt: outAt,
      punchState: 'check_out',
      entryDateProvisional: entryDate,
      personId,
      resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier',
      cleaningState: 'kept',
    },
  ], { deviceSiteId: siteId })
  const [inEvent, outEvent] = events
  if (!inEvent || !outEvent) throw new Error('automatic pair fixture requires two device events')
  const pair = await seedPunchPairFixture({
    inEventId: inEvent.id,
    inEventPunchedAt: inEvent.punchedAt,
    outEventId: outEvent.id,
    outEventPunchedAt: outEvent.punchedAt,
    inAt,
    outAt,
    entryDate,
    personId,
    employmentContractId: contractId,
    importBatchId: batch.id,
  })
  return pair.id
}

/**
 * PD-673 R1/D5: an attended day is ONE OR MORE COMPLETE SEGMENTS, so a seeded record whose
 * hours are meant to be a real attended day needs a real segment on it — 1150's
 * `attendance_record_has_effective_segment` refuses a post-cut-over record with none, and the
 * fixture's `segmentSeconds` is the ordinary way to give it one.
 *
 * This helper is for the two cases below that `segmentSeconds` CANNOT express, because both
 * are about WHICH segment a write reaches: that option always ends the pair at 20:00, and in
 * these two the window has to sit clear of the hours under test or the segment the case is
 * about would be reported first. The columns are the fixture's own
 * (`attendance-records.ts:433-446`), including the `accepted_by`/`accepted_at` that 1150's
 * `punch_pair_acceptance_is_recorded` requires of a `supervisor_typed` origin.
 */
/**
 * PD-673 §19, and the same `withCutover` idiom `gates/inout/segment-schema-wsb.spec.ts:43`
 * uses: a LEGACY `times_unknown` row is not a thing the ordinary fixture can build at an
 * unknown cut-over, it is a thing to build at a date the gate has not reached. The gate is ONE
 * ROW of data shared by every case in the suite, so it is restored in a `finally` — a leaked
 * one would silently disarm 1150's two triggers for whatever ran next.
 */
async function withLegacyGate<T>(day: string, run: () => Promise<T>): Promise<T> {
  const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
    'SELECT segments_required_from FROM attendance_segment_cutover WHERE id',
  )
  const previous = rows[0]?.segments_required_from ?? null
  // AN UPSERT, NOT AN UPDATE, for `segment-schema-wsb.spec.ts`'s own stated reason: the
  // harness truncates the seeded tables between files, and this table's ONE row is data.
  await ownerPool().query(
    `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, $1::date)
     ON CONFLICT (id) DO UPDATE SET segments_required_from = EXCLUDED.segments_required_from`,
    [day],
  )
  try {
    return await run()
  } finally {
    await ownerPool().query(
      'UPDATE attendance_segment_cutover SET segments_required_from = $1::date WHERE id',
      [previous],
    )
  }
}


/**
 * R1/R5: a segment the fixture derives from `manual_in_at`/`manual_out_at` is `supervisor_typed`
 * and has to name the supervisor who accepted it, and `1150` refuses it otherwise. Cases that
 * seed such a day before `app.asStaff()` has run create their own staff floor here — with a
 * `legal_entity_id`, because that is the column `insertSegments` filters on for its default.
 */
async function staffAcceptorFor(contractId: string): Promise<string> {
  const { rows: ent } = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const legalEntityId = ent[0]?.legal_entity_id
  if (!legalEntityId) throw new Error(`no employment_contract ${contractId} to accept a typed segment for`)
  const { rows: existing } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE legal_entity_id = $1 AND realm = 'staff' ORDER BY created_at LIMIT 1`,
    [legalEntityId],
  )
  const found = existing[0]?.id
  if (found) return found
  const id = `MWRACPT${contractId.slice(-8)}`
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by, legal_entity_id)
     VALUES ($1, 'staff', $2, $2, 'active', 'manual-write-rules-fixture', $3)
     ON CONFLICT (id) DO NOTHING`,
    [id, `mwr-acceptor-${contractId.slice(-8).toLowerCase()}`, legalEntityId],
  )
  return id
}

async function seedTypedSegment(
  personId: string,
  contractId: string,
  entryDate: string,
  inAt: string,
  outAt: string,
): Promise<string> {
  const { rows: entRows } = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  const legalEntityId = entRows[0]?.legal_entity_id
  if (!legalEntityId) throw new Error(`no employment_contract ${contractId} to attribute a typed segment to`)
  const { rows: userRows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE legal_entity_id = $1 AND realm = 'staff' ORDER BY created_at LIMIT 1`,
    [legalEntityId],
  )
  const acceptedBy = userRows[0]?.id
  if (!acceptedBy) throw new Error(`no user_account in legal entity ${legalEntityId} to accept a typed segment`)
  const pairId = ulid()
  await ownerPool().query(
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id, out_event_punched_at,
        in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
        person_id, employment_contract_id, reason_code_id, note, created_by, accepted_by, accepted_at)
     VALUES ($1, $2, NULL, NULL, NULL, NULL, $3::timestamptz, $4::timestamptz, $5::date,
             EXTRACT(EPOCH FROM ($4::timestamptz - $3::timestamptz))::int,
             'manual', 'supervisor_typed', 'manual', $6, $7, NULL, NULL, $8, $9, now())`,
    [pairId, legalEntityId, inAt, outAt, entryDate, personId, contractId, ATTENDANCE_FIXTURE_ACTOR, acceptedBy],
  )
  return pairId
}

describe('manual attendance write rules (MA-1, MA-2, MA-6)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('creates a no-punch 08:00–17:00 day with source, reason audit, classification and payroll input', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_FULL_DAY' })
    const { agent, userAccountId } = await app.asStaff()

    const created = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: ENTRY_DATE,
      in_at: '08:00',
      out_at: '17:00',
      reason_code_id: reasonCodeId,
    })
    expect(created.status, created.text).toBe(201)
    const recordId = (created.body as WriteBody).record?.id
    expect(recordId).toBeTruthy()
    if (!recordId) throw new Error('manual write response omitted record.id')
    expect((created.body as WriteBody).record?.source_flag).toBe('يدوي')

    const { rows: records } = await ownerPool().query<{
      source_flag: string
      device_seconds: number
      times_unknown: boolean
      manual_in_at: Date | null
      manual_out_at: Date | null
    }>(
      `SELECT source_flag, device_seconds, times_unknown, manual_in_at, manual_out_at
         FROM attendance_record WHERE id = $1`,
      [recordId],
    )
    expect(records[0]).toMatchObject({ source_flag: 'يدوي', device_seconds: 9 * HOUR, times_unknown: false })
    expect(records[0]?.manual_in_at).not.toBeNull()
    expect(records[0]?.manual_out_at).not.toBeNull()
    const { rows: punchEvents } = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM punch_event',
    )
    expect(punchEvents[0]?.count, 'the fixture created no device punches').toBe(0)

    const { rows: createAudits } = await ownerPool().query<{
      actor_id: string
      reason: string | null
      reason_code_id: string | null
      before: unknown
      after: Record<string, unknown>
    }>(
      `SELECT actor_id, reason, reason_code_id, before, after
         FROM audit_event
        WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'create'
        ORDER BY at DESC LIMIT 1`,
      [recordId],
    )
    expect(createAudits[0]).toMatchObject({
      actor_id: userAccountId,
      reason: 'MAA_FULL_DAY',
      reason_code_id: reasonCodeId,
      before: null,
    })
    expect(createAudits[0]?.after).toMatchObject({ channel: 'grid', source_flag: 'يدوي' })

    const { rows: classifications } = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM day_classification WHERE attendance_record_id = $1',
      [recordId],
    )
    expect(classifications[0]?.count).toBe(1)

    // PD-673 R8: the payable-target arm is gone from this route, so «the day now pays 8 h»
    // is said as the TIMES that make it 8 h — a from-to correction from the created
    // 08:00–17:00 (9 h) to 08:00–16:00. `kind: 'repair'` is the label R8 leaves on a
    // correction of what happened, and it is in `record.corrected`'s own set
    // (`manual-entry.service.ts:187`), so the flag this case asserts still means «a human
    // re-stated this day».
    const adjusted = await agent.put(`/api/attendance/${recordId}`).send({
      kind: 'repair',
      in_at: '08:00',
      out_at: '16:00',
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: 1,
    })
    expect(adjusted.status, adjusted.text).toBe(200)
    expect((adjusted.body as WriteBody).record?.corrected).toBe(true)
    const { rows: historyRows } = await ownerPool().query<{ kind: string; from_seconds: number; to_seconds: number }>(
      'SELECT kind, from_seconds, to_seconds FROM attendance_adjustment WHERE attendance_record_id = $1',
      [recordId],
    )
    // PD-619: the from-to arm writes a NEUTRAL history row (from = to = the composed figure),
    // so the fold cannot pay the correction twice — and R8 names the row `repair`.
    expect(historyRows).toHaveLength(1)
    expect(historyRows[0]).toMatchObject({ kind: 'repair', from_seconds: 8 * HOUR, to_seconds: 8 * HOUR })
    const { rows: adjustAudits } = await ownerPool().query<{
      actor_id: string
      reason: string | null
      reason_code_id: string | null
      before: Record<string, unknown>
      after: Record<string, unknown>
    }>(
      `SELECT actor_id, reason, reason_code_id, before, after
         FROM audit_event
        WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'update'
          AND reason_code_id = $2
        ORDER BY at DESC LIMIT 1`,
      [recordId, reasonCodeId],
    )
    expect(adjustAudits[0]).toMatchObject({
      actor_id: userAccountId,
      reason: 'MAA_FULL_DAY',
      reason_code_id: reasonCodeId,
    })
    expect(adjustAudits[0]?.before).toBeTruthy()
    // PD-673 R8: the retired `kind` label is gone from this route's audit, and what replaced
    // it is STRONGER evidence — the audit now carries the before/after CLOCK INSTANTS, which
    // is the whole difference between «the hours moved» and «the day now says 08:00–16:00».
    expect(adjustAudits[0]?.after).toMatchObject({ channel: 'grid', device_seconds: 8 * HOUR })
    const { rows: afterClocks } = await ownerPool().query<{ in_at: Date; out_at: Date }>(
      'SELECT manual_in_at AS in_at, manual_out_at AS out_at FROM attendance_record WHERE id = $1',
      [recordId],
    )
    expect(afterClocks[0]?.in_at.toISOString()).toBe(
      new Date(`${ENTRY_DATE}T08:00:00+03:00`).toISOString(),
    )
    expect(afterClocks[0]?.out_at.toISOString()).toBe(
      new Date(`${ENTRY_DATE}T16:00:00+03:00`).toISOString(),
    )

    // Payroll visibility is asserted through the production reader, not a hand-written query:
    // api/src/money/payroll/run/inputs.ts:1201 `readPayrollInputs`.
    const period = await seedAccountingPeriodFixture({ departmentId: contract.departmentId, yearMonth: PERIOD })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    const payrollInputs = await readPayrollInputs(run.id)
    const contractInput = payrollInputs.find((input) => input.contract.id === contract.id)
    expect(contractInput?.classifiedDays.find((day) => day.date === ENTRY_DATE)?.hasRecord).toBe(true)
  })

  it('PD-619 returns the from-to history row on the online correction response', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_FROM_TO' })
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id, entry_date: ENTRY_DATE,
      in_at: '08:00', out_at: '17:00', reason_code_id: reasonCodeId,
    })
    expect(created.status, created.text).toBe(201)
    const recordId = (created.body as WriteBody).record?.id
    expect(recordId).toBeTruthy()
    const changed = await agent.put(`/api/attendance/${recordId}`).send({
      kind: 'repair', in_at: '08:00', out_at: '16:00',
      reason_code_id: reasonCodeId, note: null, override_id: null, expected_version: 1,
    })
    expect(changed.status, changed.text).toBe(200)
    // PD-673 R8: the `kind` on this row is `repair` now — `correction` is retired for new rows
    // because a correction of WHAT HAPPENED is a segment change, and this is one.
    expect((changed.body as WriteBody).adjustment).toMatchObject({
      kind: 'repair', from_seconds: { seconds: 8 * HOUR }, to_seconds: { seconds: 8 * HOUR },
    })
  })

  it('REFUSES a totals-only create with 422: attendance is segments, so a day sum alone is not a day (PD-673 R1/R4)', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_TOTALS_ONLY' })
    const { agent } = await app.asStaff()
    // The retired arm, sent exactly as PD-140's contract taught clients to send it: the whole
    // point of this case is that a client that has NOT been rebuilt gets a refusal, not a write.
    const response = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: ENTRY_DATE,
      seconds: { seconds: 8 * HOUR },
      reason_code_id: reasonCodeId,
    })
    // PD-673 R4: this arm is no longer a second write path, it is not a request. The rule it
    // used to assert — «a totals-only create stores times_unknown» — described a product
    // behaviour the model removed, so the case is kept as the REFUSAL of that arm: the
    // operator who types 8 h into a cell is told the field is gone, and the day is left blank
    // rather than written as a row with no clock behind it.
    expect(response.status, response.text).toBe(422)
    expect((response.body as WriteBody).code).toBe('ValidationFailed')
    const fields = (response.body as WriteBody).details?.fields ?? []
    expect(
      fields.some((f) => f.code === 'unrecognized_keys' && (f.message_en ?? '').includes('seconds')),
      `the refusal must name the RETIRED arm, and it does: ${JSON.stringify(fields)}`,
    ).toBe(true)
    expect(
      fields.some((f) => f.path === 'segments' && (f.message_en ?? '').includes('segments')),
      'and the arm that replaced it — a client is told what to type, not only that it was wrong',
    ).toBe(true)
    expect(await countRecords(contract.id, ENTRY_DATE), 'a refused body writes no record').toBe(0)
    const { rows: pairs } = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM punch_pair WHERE employment_contract_id = $1 AND entry_date = $2::date',
      [contract.id, ENTRY_DATE],
    )
    expect(pairs[0]?.count, 'and no segment — a day sum is not a shift').toBe(0)
  })

  it('refuses dates outside the contract window and suspended contracts before writing', async () => {
    const { agent } = await app.asStaff()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_EFFECTIVE' })
    const cases = [
      { contract: await seedContractFixture({ effectiveFrom: '2026-08-21' }), date: '2026-08-20' },
      { contract: await seedContractFixture({ n: 2, effectiveTo: '2026-08-20' }), date: '2026-08-20' },
      { contract: await seedContractFixture({ n: 3, status: 'suspended' }), date: ENTRY_DATE },
    ]
    for (const { contract, date } of cases) {
      const response = await agent.post('/api/attendance/manual').send({
        contract_id: contract.id,
        entry_date: date,
        segments: [{ in_at: '08:00', out_at: '16:00' }],
        reason_code_id: reasonCodeId,
      })
      expect(response.status, response.text).toBe(422)
      expect((response.body as WriteBody).code).toBe('ContractNotEffective')
      expect(await countRecords(contract.id, date)).toBe(0)
    }
  })

  it('refuses a closed month before insert and reports a duplicate contract-day as 409', async () => {
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_PERIOD' })
    await seedAccountingPeriodFixture({ departmentId: contract.departmentId, yearMonth: PERIOD, status: 'closed' })
    const { agent } = await app.asStaff()
    const before = await countRecords(contract.id, ENTRY_DATE)
    const closed = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: ENTRY_DATE,
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(closed.status, closed.text).toBe(409)
    expect((closed.body as WriteBody).code).toBe('PeriodClosed')
    expect(await countRecords(contract.id, ENTRY_DATE)).toBe(before)

    // This test owns a closed month, so use a separate department/month for the duplicate control.
    const duplicateContract = await seedContractFixture({ n: 2 })
    if (duplicateContract.departmentId === null) throw new Error('manual rule fixture: duplicate contract needs a department')
    await seedRosterCoverFixture({ contractIds: [duplicateContract.id], period: '2026-09', hours: 8 })
    await seedAttendanceRecordFixture({
      employmentContractId: duplicateContract.id,
      departmentId: duplicateContract.departmentId,
      entryDate: '2026-09-10',
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      // R1/D5: 8 h of a day is a segment, not a number. Sized to the hours the case states, so
      // the effective segment sum and the record's own seconds agree.
      segmentSeconds: 8 * HOUR,
    })
    const duplicate = await agent.post('/api/attendance/manual').send({
      contract_id: duplicateContract.id,
      entry_date: '2026-09-10',
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(duplicate.status, duplicate.text).toBe(409)
    expect((duplicate.body as WriteBody).code).toBe('AttendanceRecordExists')
    expect(await countRecords(duplicateContract.id, '2026-09-10')).toBe(1)
  })

  it('refuses overlapping intervals and person-day totals over 24 hours across contracts', async () => {
    const world = await seedTwoContractsSamePerson()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_CROSS_CONTRACT' })
    await seedAttendanceRecordFixture({
      employmentContractId: world.contractAId,
      departmentId: world.departmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: 9 * HOUR,
      payableSeconds: 9 * HOUR,
      sourceFlag: 'يدوي',
      manualInAt: `${ENTRY_DATE}T08:00:00+03:00`,
      manualOutAt: `${ENTRY_DATE}T17:00:00+03:00`,
      segmentSeconds: 9 * HOUR,
    })
    const { agent } = await app.asStaff()
    const overlap = await agent.post('/api/attendance/manual').send({
      contract_id: world.contractBId,
      entry_date: ENTRY_DATE,
      in_at: '16:00',
      out_at: '20:00',
      reason_code_id: reasonCodeId,
    })
    expect(overlap.status, overlap.text).toBe(409)
    expect((overlap.body as WriteBody).code).toBe('AttendanceOverlap')
    expect(await countRecords(world.contractBId, ENTRY_DATE)).toBe(0)

    // A person-day over 24 h is NOT an overlap — it is a long day laid out in SEQUENCE
    // (R1/R7, ruling 2), and 1151 refuses two effective segments on the same minutes. So
    // contract A holds 06:00→19:00 and the write below claims 19:00→07:00 the next day: 25 h
    // across the two contracts, no two segments sharing a minute.
    //
    // This half used to build a `times_unknown` row under `withLegacyGate` — a day the cut-over
    // had not reached. The cut-over is immediate (`segments_required_from = 2000-01-01`), so no
    // such day exists: the shape is gone, and `withLegacyGate` would only be asserting a fiction.
    // A >24 h person-day is reachable through segments, which is what this now proves.
    const totalsDate = '2026-08-25'
    const totalsAcceptor = await staffAcceptorFor(world.contractAId)
    await seedAttendanceRecordFixture({
      employmentContractId: world.contractAId,
      departmentId: world.departmentId,
      entryDate: totalsDate,
      deviceSeconds: 13 * HOUR,
      payableSeconds: 13 * HOUR,
      sourceFlag: 'يدوي',
      manualInAt: `${totalsDate}T06:00:00+03:00`,
      manualOutAt: `${totalsDate}T19:00:00+03:00`,
      acceptedBy: totalsAcceptor,
    })
    const overDay = await agent.post('/api/attendance/manual').send({
      contract_id: world.contractBId,
      entry_date: totalsDate,
      segments: [{ in_at: '19:00', out_at: '07:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(overDay.status, overDay.text).toBe(422)
    expect((overDay.body as WriteBody).code).toBe('PersonDayOver24h')
    expect(await countRecords(world.contractBId, totalsDate)).toBe(0)
  })

  it('compares a manual interval with the same contract night shift from the previous entry date', async () => {
    const world = await seedTwoContractsSamePerson()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_ADJACENT_DAY_OVERLAP' })
    await seedAttendanceRecordFixture({
      employmentContractId: world.contractAId,
      departmentId: world.departmentId,
      entryDate: '2026-08-24',
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      sourceFlag: 'يدوي',
      manualInAt: '2026-08-24T22:00:00+03:00',
      manualOutAt: '2026-08-25T06:00:00+03:00',
      segmentSeconds: 8 * HOUR,
    })
    const { agent } = await app.asStaff()
    const response = await agent.post('/api/attendance/manual').send({
      contract_id: world.contractAId,
      entry_date: '2026-08-25',
      in_at: '05:00',
      out_at: '13:00',
      reason_code_id: reasonCodeId,
    })
    expect(response.status, response.text).toBe(409)
    expect((response.body as WriteBody).code).toBe('AttendanceOverlap')
    expect(await countRecords(world.contractAId, '2026-08-25')).toBe(0)
  })

  it('refuses a from-to over a device day and leaves the device pair intact, for overnight and same-day pairs', async () => {
    await seedPayrollRuleLayer()
    const world = await seedTwoContractsSamePerson()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_AUTO_PAIR_CORRECTION' })
    const cases = [
      {
        date: '2026-08-20',
        inAt: '2026-08-20T06:06:00+03:00',
        outAt: '2026-08-21T00:19:00+03:00',
        correctedIn: '06:30',
        correctedOut: '00:30',
        deviceSeconds: 65_580,
        correctedSeconds: 64_800,
      },
      {
        date: '2026-08-22',
        inAt: '2026-08-22T08:00:00+03:00',
        outAt: '2026-08-22T17:00:00+03:00',
        correctedIn: '08:15',
        correctedOut: '17:15',
        deviceSeconds: 32_400,
        correctedSeconds: 32_400,
      },
    ] as const
    const { agent } = await app.asStaff()

    for (const item of cases) {
      const originalPairId = await seedAutomaticPair(
        world.personId,
        world.siteId,
        world.contractAId,
        item.date,
        item.inAt,
        item.outAt,
      )
      const record = await seedAttendanceRecordFixture({
        employmentContractId: world.contractAId,
        departmentId: world.departmentId,
        entryDate: item.date,
        deviceSeconds: item.deviceSeconds,
        payableSeconds: item.deviceSeconds,
        // PD-673 R1: `originalPairId` above IS this record's segment — the case is about a
        // from-to reaching it. A derived window of the same length would overlap it, and
        // 1151's exclusion constraint would refuse the fixture instead of the write.
        segments: false,
        sourceFlag: 'آلي',
        punchPairId: null,
      })

      // R7 / PD-256 amended: this used to succeed and supersede the automatic pair, which is
      // exactly what the amendment removes. Superseding DEVICE evidence is a T-6 act, so the
      // from-to is refused 409 with the T-6 message — and the device pair is left completely
      // alone, because a refused write must not have moved anything on its way out.
      const response = await agent.put(`/api/attendance/${record.id}`).send({
        kind: 'repair',
        in_at: item.correctedIn,
        out_at: item.correctedOut,
        reason_code_id: reasonCodeId,
        note: null,
        override_id: null,
        expected_version: record.version,
      })
      expect(response.status, response.text).toBe(409)
      expect((response.body as WriteBody).code).toBe('DeviceSegmentExists')
      expect((response.body as WriteBody).message_ar).toBe('يوجد حضور من الجهاز لهذا الوقت — استخدم T-6')

      const { rows } = await ownerPool().query<{
        device_seconds: number
        payable_seconds: number
        punch_pair_id: string | null
        superseded_by_pair_id: string | null
        in_at: string
        out_at: string
      }>(
        `SELECT ar.device_seconds, ar.payable_seconds, ar.punch_pair_id,
                pp.superseded_by_pair_id::text AS superseded_by_pair_id,
                pp.in_at::text AS in_at, pp.out_at::text AS out_at
           FROM attendance_record ar
           JOIN punch_pair pp ON pp.id = $2
          WHERE ar.id = $1`,
        [record.id, originalPairId],
      )
      // The device pair is intact: same hours, still effective, and nothing was minted in its
      // place. The clocks are compared in Postgres' own `timestamptz::text` shape rather than
      // ISO, because that is the shape this read returns.
      expect(rows[0]).toMatchObject({
        device_seconds: item.deviceSeconds,
        payable_seconds: item.deviceSeconds,
        superseded_by_pair_id: null,
        in_at: new Date(item.inAt).toISOString().slice(0, 19).replace('T', ' ') + '+00',
        out_at: new Date(item.outAt).toISOString().slice(0, 19).replace('T', ' ') + '+00',
      })
      // No replacement segment was created: the refused write left the day exactly as it was.
      const { rows: minted } = await ownerPool().query<{ count: number }>(
        `SELECT count(*)::int AS count FROM punch_pair
          WHERE person_id = $1 AND entry_date = $2::date AND id <> $3
            AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL`,
        [world.personId, item.date, originalPairId],
      )
      expect(minted[0]?.count).toBe(0)
    }
  })

  it('still refuses an automatic correction that overlaps the previous entry day', async () => {
    const world = await seedTwoContractsSamePerson()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_AUTO_PREVIOUS_DAY' })
    const previousPairId = await seedAutomaticPair(
      world.personId,
      world.siteId,
      world.contractAId,
      '2026-08-24',
      '2026-08-24T22:00:00+03:00',
      '2026-08-25T06:00:00+03:00',
    )
    await seedAutomaticPair(
      world.personId,
      world.siteId,
      world.contractAId,
      '2026-08-25',
      '2026-08-25T06:00:00+03:00',
      '2026-08-25T14:00:00+03:00',
    )
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractAId,
      departmentId: world.departmentId,
      entryDate: '2026-08-25',
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      sourceFlag: 'آلي',
      punchPairId: null,
      // PD-673 R1: this case seeds its OWN evidence pairs (06:00→14:00 on this very day), so
      // the record must not gain a derived segment of its own — `punch_pair_one_manual_per_
      // person_start` aside, a second window here overlaps the seeded one and 1151's exclusion
      // constraint correctly refuses it at COMMIT. The seeded pair IS this record's segment.
      segments: false,
    })
    const { agent } = await app.asStaff()

    const response = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'repair',
      in_at: '05:00',
      out_at: '13:00',
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: record.version,
    })
    expect(response.status, response.text).toBe(409)
    // R7: the segment this correction reached is DEVICE evidence, so the refusal is the T-6 one.
    // The person-level rule is unchanged — only the code that names the right next move.
    expect((response.body as WriteBody).code).toBe('DeviceSegmentExists')
    const { rows } = await ownerPool().query<{ superseded_by_pair_id: string | null }>(
      'SELECT superseded_by_pair_id FROM punch_pair WHERE id = $1',
      [previousPairId],
    )
    expect(rows[0]?.superseded_by_pair_id).toBeNull()
  })

  it('still counts another contract pair and another record manual interval as correction overlaps', async () => {
    const world = await seedTwoContractsSamePerson()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_AUTO_FOREIGN_OVERLAP' })
    // REWRITTEN UNDER 1151. This case used to seed TWO overlapping attributed pairs (contract A
    // 08:00–16:00 and contract B 15:00–18:00) and then correct a record of contract A, proving
    // the foreign pair was counted even inside the corrected day. That fixture is no longer a
    // thing this system can hold: the exclusion constraint is per PERSON, so the second
    // overlapping pair is refused at INSERT. The coverage the assertion was really after — a
    // typed write on ANOTHER contract is refused against an effective device segment of the same
    // person — is kept, with ONE pair on contract A and a CREATE on contract B that overlaps it.
    //
    // The refusal is now `DeviceSegmentExists` rather than the generic `AttendanceOverlap`
    // (R7 / PD-256 amended): the overlapping segment is device evidence, and a typed write may
    // not replace it. Same 409, same person-level rule, and the details still name the other
    // contract and the other interval, which is what the assertion below is really about.
    await seedAutomaticPair(world.personId, world.siteId, world.contractAId, '2026-08-26', '2026-08-26T08:00:00+03:00', '2026-08-26T16:00:00+03:00')
    const { agent } = await app.asStaff()
    const foreignPair = await agent.post('/api/attendance/manual').send({
      contract_id: world.contractBId,
      entry_date: '2026-08-26',
      in_at: '15:00',
      out_at: '18:00',
      reason_code_id: reasonCodeId,
    })
    expect(foreignPair.status, foreignPair.text).toBe(409)
    expect((foreignPair.body as WriteBody).code).toBe('DeviceSegmentExists')
    expect((foreignPair.body as WriteBody).details).toMatchObject({
      other_contract_id: world.contractAId,
      other_segment_origin: expect.stringMatching(/^device/),
      other_interval: { in_at: '2026-08-26T05:00:00.000Z' },
    })

    // The contract-A device pair on this day is moved OUT of the correction's hours (18:00–20:00
    // against a 08:30–16:30 correction). Under R7 an overlapping device pair would now be
    // refused with `DeviceSegmentExists` first, which would mask the thing THIS half of the
    // case exists to prove: that another record's MANUAL interval on another contract still
    // counts as a correction overlap. Each half of the fixture now trips exactly one rule.
    const contractAPair = await seedAutomaticPair(world.personId, world.siteId, world.contractAId, '2026-08-27', '2026-08-27T18:00:00+03:00', '2026-08-27T20:00:00+03:00')
    const manual = await seedAttendanceRecordFixture({
      employmentContractId: world.contractBId,
      departmentId: world.departmentId,
      entryDate: '2026-08-27',
      deviceSeconds: 3 * HOUR,
      payableSeconds: 3 * HOUR,
      sourceFlag: 'يدوي',
      manualInAt: '2026-08-27T15:00:00+03:00',
      manualOutAt: '2026-08-27T18:00:00+03:00',
    })
    // PD-673 R1/D5 needs no second segment here: the record's own `manual_in_at`/`manual_out_at`
    // already derive its `supervisor_typed` segment, so 1151's `attendance_record_has_effective_segment`
    // is satisfied by 15:00–18:00 itself. A second, narrower segment on the same day would
    // overlap that one and 1151's exclusion constraint would refuse the fixture — the other
    // lane's helper is for records whose hours are NOT already an interval.
    const manualTarget = await seedAttendanceRecordFixture({
      employmentContractId: world.contractAId,
      departmentId: world.departmentId,
      entryDate: '2026-08-27',
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      sourceFlag: 'آلي',
      // PD-673 R1: the device pair this case seeded for contract A on this day (18:00→20:00)
      // IS this record's segment, so the record points at that pair rather than deriving a
      // window of its own. A derived 12:00→20:00 window would overlap it and 1151's exclusion
      // constraint would refuse the fixture rather than the write under test.
      punchPairId: contractAPair,
    })
    const manualOverlap = await agent.put(`/api/attendance/${manualTarget.id}`).send({
      kind: 'repair', in_at: '08:30', out_at: '16:30', reason_code_id: reasonCodeId,
      note: null, override_id: null, expected_version: manualTarget.version,
    })
    expect(manualOverlap.status, manualOverlap.text).toBe(409)
    expect((manualOverlap.body as WriteBody).code).toBe('AttendanceOverlap')
    expect((manualOverlap.body as WriteBody).details).toMatchObject({
      other_attendance_record_id: manual.id,
      other_contract_id: world.contractBId,
      other_interval: { in_at: '2026-08-27T12:00:00.000Z' },
    })
  })

  it('still counts an effective pair from the following entry day when an overnight correction reaches it', async () => {
    const world = await seedTwoContractsSamePerson()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_AUTO_NEXT_DAY' })
    // NO same-day device pair is seeded here, deliberately. This case is about a correction
    // reaching a pair that lives on the FOLLOWING entry day; under R7 a device pair on the
    // corrected day itself is no longer exempted from the overlap check and would be reported
    // first (the read orders by `in_at`), masking the next-day segment this test exists to
    // prove is still counted. The corrected day therefore carries a record with hours but no
    // DEVICE interval, which is what leaves the next-day pair as the only device candidate.
    await seedAutomaticPair(world.personId, world.siteId, world.contractAId, '2026-08-29', '2026-08-29T00:00:00+03:00', '2026-08-29T03:00:00+03:00')
    // PD-673 R1/D5: …and it does need an effective segment, or the schema refuses to hold the
    // day at all. 02:00–04:00 is placed BEFORE the correction's own hours (08:00 → 00:30) for
    // exactly the reason the device pair is absent: a segment the correction reaches would be
    // ordered first and become the answer, and the answer this case wants is the 08-29 pair.
    await seedTypedSegment(
      world.personId, world.contractAId, '2026-08-28',
      '2026-08-28T02:00:00+03:00', '2026-08-28T04:00:00+03:00',
    )
    const target = await seedAttendanceRecordFixture({
      employmentContractId: world.contractAId,
      departmentId: world.departmentId,
      entryDate: '2026-08-28',
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      sourceFlag: 'آلي',
      // PD-673 R1: the correction under test runs 08:00→00:30, which is exactly the window a
      // derived 12:00→20:00 segment would occupy, so the fixture cannot own one here. The
      // 2026-08-29 pair above is the NEXT day's evidence this case exists to reach.
      segments: false,
    })
    const { agent } = await app.asStaff()
    const response = await agent.put(`/api/attendance/${target.id}`).send({
      kind: 'repair', in_at: '08:00', out_at: '00:30', reason_code_id: reasonCodeId,
      note: null, override_id: null, expected_version: target.version,
    })
    expect(response.status, response.text).toBe(409)
    // R7: again a DEVICE segment is what the correction reached, so the T-6 refusal is the
    // correct one and the person-level rule is still what is being asserted.
    expect((response.body as WriteBody).code).toBe('DeviceSegmentExists')
    expect((response.body as WriteBody).details).toMatchObject({
      other_contract_id: world.contractAId,
      other_interval: { in_at: '2026-08-28T21:00:00.000Z' },
    })
  })

  it('requires a live correction reason and a note when the catalogue requires one; a fresh suggestion needs no reason', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const missingReason = await app.asStaff()
    const missing = await missingReason.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: ENTRY_DATE,
      segments: [{ in_at: '08:00', out_at: '16:00' }],
    })
    expect(missing.status, missing.text).toBe(422)
    expect((missing.body as WriteBody).details?.fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'reason_code_id' })]),
    )

    const wrongDomainId = await seedReasonCode({ domain: 'attendance', code: 'MAA_WRONG_DOMAIN' })
    const wrongDomain = await missingReason.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-21',
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: wrongDomainId,
    })
    expect(wrongDomain.status, wrongDomain.text).toBe(422)

    const retiredId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_RETIRED' })
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredId])
    const retired = await missingReason.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-22',
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: retiredId,
    })
    expect(retired.status, retired.text).toBe(422)

    const noteRequiredId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_NOTE_REQUIRED', requiresNote: true })
    const noNote = await missingReason.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-23',
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: noteRequiredId,
    })
    expect(noNote.status, noNote.text).toBe(422)
    expect((noNote.body as WriteBody).code).toBe('ReasonRequired')

    const freshDate = '2026-08-24'
    const accepted = await missingReason.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: freshDate,
      segments: FRESH_SUGGESTION,
      suggested_seconds: { seconds: 8 * HOUR },
      accepted_suggestion: true,
    })
    expect(accepted.status, accepted.text).toBe(201)
    expect((accepted.body as WriteBody).record?.source_flag).toBe('مقترح')

    const stale = await missingReason.agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-26',
      segments: STALE_SUGGESTION,
      suggested_seconds: { seconds: 8 * HOUR },
      accepted_suggestion: true,
    })
    expect(stale.status, stale.text).toBe(422)
    expect((stale.body as WriteBody).code).toBe('ReasonRequired')
    expect(await countRecords(contract.id, '2026-08-26')).toBe(0)
  })

  it('paste diff reports per-cell effective-date and closed-period refusals; apply writes only the valid cell with the block reason', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    await ownerPool().query('UPDATE employment_contract SET effective_to = $2::date WHERE id = $1', [contract.id, '2026-08-21'])
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_PASTE_BLOCK' })
    const { agent } = await app.asStaff()
    const preview = await agent.post('/api/attendance/paste').send({
      department: contract.departmentId,
      period: PERIOD,
      anchor: { employment_contract_id: contract.id, day: 20 },
      block: [['08:00-16:00', '08:00-16:00']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(preview.status, preview.text).toBe(200)
    const diff = preview.body as {
      diff_id: string
      rows: Array<{ date: string; status: string; refusal_codes: string[] }>
      totals: { change: number }
    }
    expect(diff.rows.map((row) => [row.date, row.status])).toEqual([
      ['2026-08-20', 'change'],
      ['2026-08-21', 'invalid'],
    ])
    expect(diff.rows[1]?.refusal_codes).toContain('ContractNotEffective')
    const applied = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: diff.totals.change,
    })
    expect(applied.status, applied.text).toBe(200)
    expect(applied.body.rows).toHaveLength(1)
    expect(await countRecords(contract.id, '2026-08-20')).toBe(1)
    expect(await countRecords(contract.id, '2026-08-21')).toBe(0)
    const createdId = (applied.body.rows[0] as { record_id: string }).record_id
    const { rows: auditRows } = await ownerPool().query<{ reason_code_id: string | null; reason: string | null; after: Record<string, unknown> }>(
      `SELECT reason_code_id, reason, after FROM audit_event
        WHERE entity_type = 'attendance_record' AND entity_id = $1 AND action = 'create'`,
      [createdId],
    )
    expect(auditRows[0]).toMatchObject({ reason_code_id: reasonCodeId, reason: 'MAA_PASTE_BLOCK' })
    expect(auditRows[0]?.after.channel).toBe('paste')

    const closedContract = await seedContractFixture({ n: 2 })
    if (closedContract.departmentId === null) throw new Error('manual rule fixture: closed contract needs a department')
    await seedRosterCoverFixture({ contractIds: [closedContract.id], period: '2026-09', hours: 8 })
    await seedAccountingPeriodFixture({ departmentId: closedContract.departmentId, yearMonth: '2026-09', status: 'closed' })
    const closedPreview = await agent.post('/api/attendance/paste').send({
      department: closedContract.departmentId,
      period: '2026-09',
      anchor: { employment_contract_id: closedContract.id, day: 10 },
      block: [['08:00-16:00']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(closedPreview.status, closedPreview.text).toBe(200)
    const closedDiff = closedPreview.body as { diff_id: string; rows: Array<{ status: string; refusal_codes: string[] }> }
    expect(closedDiff.rows[0]?.status).toBe('locked_conflict')
    expect(closedDiff.rows[0]?.refusal_codes).toContain('PeriodClosed')
    const closedApply = await agent.post(`/api/attendance/paste/${closedDiff.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: 0,
    })
    expect(closedApply.status, closedApply.text).toBe(200)
    expect(closedApply.body.rows).toHaveLength(0)
    expect(await countRecords(closedContract.id, '2026-09-10')).toBe(0)
  })

  it('paste apply refuses a proposed month without writing and applies the same diff after withdrawClose', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture({ n: 9 })
    if (contract.departmentId === null) throw new Error('manual rule fixture: proposed contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8 })
    const period = await seedAccountingPeriodFixture({
      departmentId: contract.departmentId,
      yearMonth: '2026-09',
      status: 'open',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_PASTE_PROPOSED' })
    const { agent } = await app.asStaff()
    const preview = await agent.post('/api/attendance/paste').send({
      department: contract.departmentId,
      period: '2026-09',
      anchor: { employment_contract_id: contract.id, day: 10 },
      block: [['08:00-16:00']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(preview.status, preview.text).toBe(200)
    const diff = preview.body as {
      diff_id: string
      rows: Array<{ date: string; status: string }>
      totals: { change: number }
    }
    expect(diff.rows.map((row) => [row.date, row.status])).toEqual([['2026-09-10', 'change']])
    const input = { reason_code_id: reasonCodeId, note: null, expected_change_count: diff.totals.change }
    await ownerPool().query(
      `UPDATE accounting_period SET status = 'proposed', proposed_at = now() WHERE id = $1`,
      [period.id],
    )
    const refused = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(input)
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.code).toBe('PeriodProposed')
    expect(await countRecords(contract.id, '2026-09-10')).toBe(0)

    const withdrawn = await agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'manual-paste-proposed-withdraw')
      .send({ note: 'سحب اقتراح الإقفال قبل تطبيق اللصق' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    const applied = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(input)
    expect(applied.status, applied.text).toBe(200)
    expect(applied.body.rows).toHaveLength(1)
    expect(await countRecords(contract.id, '2026-09-10')).toBe(1)
  })

  it('a site-scoped user and a second-entity user receive 404 for manual, adjust and paste apply without writes', async () => {
    await seedPayrollRuleLayer()
    const target = await seedContractFixture()
    if (target.departmentId === null) throw new Error('manual rule fixture: target needs a department')
    await seedRosterCoverFixture({ contractIds: [target.id], period: PERIOD, hours: 8 })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: target.id,
      departmentId: target.departmentId,
      entryDate: ENTRY_DATE,
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      segmentSeconds: 8 * HOUR,
    })
    const outsideOrg = await seedOrgFixture({ n: 2 })
    const outsideContract = await seedContractFixture({ n: 2, orgN: 2 })
    expect(outsideContract.siteId).toBe(outsideOrg.siteId)
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_SCOPE' })
    const wide = await app.asStaff()
    const diffResponse = await wide.agent.post('/api/attendance/paste').send({
      department: target.departmentId,
      period: PERIOD,
      anchor: { employment_contract_id: target.id, day: 20 },
      block: [['9']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: 'تعديل الساعات بعد المراجعة',
    })
    expect(diffResponse.status, diffResponse.text).toBe(200)
    const diffId = (diffResponse.body as { diff_id: string }).diff_id

    const scopedUser = await seedUser({
      login: 'manual-write-site-scoped',
      roles: [{ code: 'manual_write_site_scope_supervisor', permissions: [MANAGE, ADJUST] }],
      scopes: [{ kind: 'site', ref: outsideOrg.siteId }],
    })
    const scoped = await app.as(scopedUser.id)
    const create = await scoped.post('/api/attendance/manual').send({
      contract_id: target.id,
      entry_date: '2026-08-21',
      segments: [{ in_at: '08:00', out_at: '16:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(create.status, create.text).toBe(404)
    expect(await countRecords(target.id, '2026-08-21')).toBe(0)

    const adjust = await scoped.put(`/api/attendance/${record.id}`).send({
      kind: 'repair',
      in_at: '08:00',
      out_at: '16:00',
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: 1,
    })
    expect(adjust.status, adjust.text).toBe(404)
    const apply = await scoped.post(`/api/attendance/paste/${diffId}/apply`).send({
      reason_code_id: reasonCodeId,
      note: 'تعديل الساعات بعد المراجعة',
      expected_change_count: 1,
    })
    expect(apply.status, apply.text).toBe(404)
    const { rows: adjustments } = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM attendance_adjustment WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(adjustments[0]?.count).toBe(0)

    const second = await seedSecondLegalEntity()
    try {
      const foreign = await app.asStaffOf(second.id)
      const foreignCreate = await foreign.agent.post('/api/attendance/manual').send({
        contract_id: target.id,
        entry_date: '2026-08-22',
        segments: [{ in_at: '08:00', out_at: '16:00' }],
        reason_code_id: reasonCodeId,
      })
      expect(foreignCreate.status, foreignCreate.text).toBe(404)
      expect(await countRecords(target.id, '2026-08-22')).toBe(0)
    } finally {
      await second.cleanup()
    }
  })

  it('runs the manual person-day alert and the from-to over-20-hour span check', async () => {
    await seedPayrollRuleLayer()
    const contract = await seedContractFixture()
    if (contract.departmentId === null) throw new Error('manual rule fixture: contract needs a department')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_ALERTS' })
    const { agent } = await app.asStaff()
    const response = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-27',
      in_at: '00:00',
      out_at: '17:00',
      reason_code_id: reasonCodeId,
    })
    expect(response.status, response.text).toBe(201)
    const { rows } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item
        WHERE person_id = $1 AND period = '2026-08'
          AND kind IN ('over_16h_person_day', 'over_20h_span') ORDER BY kind`,
      [contract.personId],
    )
    expect(rows.map((row) => row.kind)).toContain('over_16h_person_day')
    expect(rows.map((row) => row.kind)).not.toContain('over_20h_span')

    const long = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: '2026-08-28',
      in_at: '00:00',
      out_at: '21:00',
      reason_code_id: reasonCodeId,
    })
    expect(long.status, long.text).toBe(201)
    const longRecordId = (long.body as WriteBody).record?.id
    const { rows: longAlerts } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item WHERE subject_ref->>'punch_pair_id' =
        (SELECT punch_pair_id FROM attendance_record WHERE id = $1) AND kind = 'over_20h_span'`,
      [longRecordId],
    )
    expect(longAlerts.map((row) => row.kind)).toContain('over_20h_span')
  })

  it('raises a geographic item for two fully manual records using the later attendance-record subject', async () => {
    const orgA = await seedOrgFixture({ n: 1 })
    const orgB = await seedOrgFixture({ n: 2 })
    const siteA = await seedSiteGeoFixture({ code: orgA.siteCode, clientId: orgA.clientId, lat: 31.95, lng: 35.93 })
    const siteB = await seedSiteGeoFixture({ code: orgB.siteCode, clientId: orgB.clientId, lat: 29.53, lng: 35.0 })
    const [siteAId, siteBId] = [siteA.id, siteB.id].toSorted()
    await ownerPool().query(
      `INSERT INTO travel_time_matrix (site_a_id, site_b_id, minimum_minutes, source)
       VALUES ($1, $2, 120, 'computed')`,
      [siteAId, siteBId],
    )

    const person = await seedPersonFixture()
    const contractA = await seedContractFixture({ personId: person.id, siteId: siteA.id, departmentId: orgA.openDepartmentId })
    const contractB = await seedContractFixture({ n: 2, personId: person.id, siteId: siteB.id, departmentId: orgB.openDepartmentId })
    await seedRosterCoverFixture({ contractIds: [contractA.id], period: PERIOD, hours: 8, siteId: siteA.id })
    await seedRosterCoverFixture({ contractIds: [contractB.id], period: PERIOD, hours: 8, siteId: siteB.id })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'MAA_GEO_SUBJECT' })
    const { agent } = await app.asStaff()

    const earlier = await agent.post('/api/attendance/manual').send({
      contract_id: contractA.id,
      entry_date: ENTRY_DATE,
      in_at: '07:00',
      out_at: '08:30',
      reason_code_id: reasonCodeId,
    })
    expect(earlier.status, earlier.text).toBe(201)
    const later = await agent.post('/api/attendance/manual').send({
      contract_id: contractB.id,
      entry_date: ENTRY_DATE,
      in_at: '08:45',
      out_at: '15:00',
      reason_code_id: reasonCodeId,
    })
    expect(later.status, later.text).toBe(201)
    const laterRecordId = (later.body as WriteBody).record?.id
    if (!laterRecordId) throw new Error('manual geographic write response omitted record.id')

    const { rows } = await ownerPool().query<{
      subject_ref: Record<string, unknown>
      evidence: Record<string, unknown>
      site_id: string | null
    }>(
      `SELECT subject_ref, evidence, site_id FROM review_queue_item
        WHERE kind = 'geographic_implausibility' AND person_id = $1 AND period = $2 AND status <> 'resolved'`,
      [person.id, PERIOD],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.subject_ref).toEqual({ attendance_record_id: laterRecordId })
    expect(rows[0]?.site_id).toBe(siteB.id)
    expect(rows[0]?.evidence).toMatchObject({
      person_id: person.id,
      entry_date: ENTRY_DATE,
      later: { attendance_record_id: laterRecordId, source_flag: 'يدوي' },
      required_minimum: { seconds: 120 * 60 },
      observed_separation: { seconds: 105 * 60 },
    })
  })
})
