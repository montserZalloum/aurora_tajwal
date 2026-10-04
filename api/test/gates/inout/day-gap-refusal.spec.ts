import { describe, expect, it } from 'vitest'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import {
  legalEntityGateScope,
  readUnassessedDayGaps,
} from '../../../src/operations/attendance/facts/unassessed-day-gaps.js'
import {
  buildSheetFingerprint,
  buildSheetFingerprintV1,
  type SheetSnapshotRow,
} from '../../../src/surfaces/workflow/sheet-fingerprint.js'
import {
  seedBillingReadyContractFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import type { ContractFixture } from '../../fixtures/p1/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  seedRoster,
  setPayableSeconds,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'

/**
 * PD-673 R10 — THE LOUD GAP FOR A DAY THAT HAS NO RECORD (WS-F lane F3).
 *
 * 0408's `classification_coverage_gaps` answers «does a RECORD lack a classification row?».
 * That question covered every billable day only while a typed-zero record existed. R10 deletes
 * the record for a day STATE, so after the cut-over the finished rostered work day nobody has
 * decided about is invisible to a record-keyed check — and a run would price the period as if
 * that day did not exist. The owner ruled (3 Oct 2026) that this is a loud refusal, never a
 * silent drop.
 *
 * The witnesses pin the boundary in both directions, because the two failure modes are
 * opposite and both expensive: a gate too narrow IS the silent drop the ruling forbids, and a
 * gate too wide refuses every run over every unattended day of a month.
 */

const HOUR = 3600
const PERIOD = '2026-07'
/** A finished month, so the reader's «finished days only» rule never trims a fixture. */
const DAY = { from: `${PERIOD}-01`, to: `${PERIOD}-31` }
/** §12.0's third clause — the resolved policy that makes a flagged monthly contract exempt. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

/**
 * The «nobody has decided this day» case, produced the way the product produces it: the
 * absence policy is DISABLED, so day-facts has no rule to resolve an unattended work day with
 * and the day reads `not_assessed` (G4 — never attendance). The default rule layer ENABLES the
 * policy, which is the «absent, decided» case and is asserted separately below.
 */
const NO_ABSENCE_POLICY = { absence_policy: { enabled: false } } as const

/**
 * The contract's OWN legal entity. The org fixture builds one per `n`, so the default entity is
 * NOT the right scope here — and reading the contract's is the honest scope for a gate reader
 * that is handed a population rather than an actor.
 */
/**
 * Whether the cut-over date is set. The table is truncated per test, so a MISSING row is the
 * pre-cut-over answer — the same reading `ssDayCount` and `segment-arrival` use.
 */
async function cutoverIsOn(): Promise<boolean> {
  const { rows } = await ownerPool().query<{ segments_required_from: string | null }>(
    `SELECT segments_required_from::text AS segments_required_from FROM attendance_segment_cutover WHERE id`,
  )
  return (rows[0]?.segments_required_from ?? null) !== null
}

async function entityOf(contractId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT legal_entity_id AS id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  return rows[0]!.id
}

async function readGaps(contractId: string, asOf = DAY.to) {
  const legalEntityId = await entityOf(contractId)
  return readUnassessedDayGaps(ownerPool(), legalEntityGateScope(legalEntityId, asOf), {
    legalEntityId,
    contractIds: [contractId],
    from: DAY.from,
    to: DAY.to,
  })
}

/** A real lone check-in is the product shape that keeps an enabled incomplete-day policy pending. */
async function seedOpenUnpairedPunch(personId: string, siteId: string, day: string, suffix: string): Promise<void> {
  const batch = await seedImportBatchFixture({ siteId })
  const { events } = await seedPunchEventsFixture(
    batch.id,
    [{
      deviceSerial: `DGF-${suffix}`,
      rawBadge: `DGF-${suffix}`,
      punchedAt: ammanInstant(day, '08:00'),
      punchState: 'check_in',
      entryDateProvisional: day,
      personId,
      resolutionStatus: 'resolved',
    }],
    { deviceSiteId: siteId },
  )
  const event = events[0]
  if (!event) throw new Error(`day-gap witness: no punch_event for ${suffix}`)
  await seedReviewQueueItemFixture({
    kind: 'unpaired_punch',
    subjectRef: { punch_event_id: event.id },
  })
}

/**
 * PD-673 R1 — this file used to plant the day's segment ITSELF, in a helper of its own, and the
 * comment said why: lane F5 owned converting the shared fixtures, so the spec had to hold in
 * both worlds. F5 has landed and `seedAttendanceDays` writes the day's `supervisor_typed`
 * segment in the same transaction, before the record that sums it. The helper is gone rather
 * than left to run: with the cut-over on it is a SECOND effective segment over the same hours,
 * which is exactly what 1151's exclusion refuses — a fixture that doubled the day's evidence
 * would have made these four witnesses test the constraint instead of the gate.
 */

/** The three clauses of the exempt predicate (§12.0 / R9): flag, monthly pay, dated policy. */
async function setExemptFlag(personId: string, contractId: string): Promise<void> {
  await ownerPool().query(
    `UPDATE person SET fingerprint_exempt = true
      WHERE id = $1 AND EXISTS (SELECT 1 FROM employment_contract WHERE id = $2 AND person_id = $1)`,
    [personId, contractId],
  )
}

describe('PD-673 R10 · an unassessed work day is a gap of its own', () => {
  it('a rostered work day with NO record and NO absence policy is a gap, naming the person and the date', async () => {
    await seedPayrollRuleLayer({ parameters: NO_ABSENCE_POLICY, taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 900 })
    await seedRoster(subject.contract.id, PERIOD, 8)

    const gaps = await readGaps(subject.contract.id)

    expect(
      gaps.length,
      'the whole point — a rostered work day with no attendance and no absence policy is ' +
        'undecided, and an undecided day is invisible to a record-keyed check',
    ).toBeGreaterThan(0)
    const first = gaps[0]!
    expect(first.employment_contract_id).toBe(subject.contract.id)
    expect(first.person_name_ar, 'the refusal must name the person, not a raw id').toBe(subject.person.nameAr)
    expect(first.state === 'pending' || first.state === 'not_assessed').toBe(true)
    expect(first.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('R13: a FIXED-PAY EXEMPT contract-day is never a gap — its own rule owns it, not a missing-record exception', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 901, attendanceType: 'شهري' })
    await setExemptFlag(subject.person.id, subject.contract.id)
    await seedRoster(subject.contract.id, PERIOD, 8)

    expect(
      await readGaps(subject.contract.id),
      'the owner ruled (3 Oct) that fixed-pay exempt contracts are handled by R13, never as ' +
        'missing-record exceptions. An exempt person has no records BY DESIGN, so gapping ' +
        'them would make every exempt contract permanently unpayable',
    ).toEqual([])
  })

  it('a work day RESOLVED as absent by an enabled absence policy is NOT a gap — the policy is the decision', async () => {
    // The default layer ships `absence_policy` ENABLED, so the same rostered, unattended work
    // day reads `absent` rather than `not_assessed`. This is the boundary the whole feature
    // turns on: a gate that ignored the policy would refuse every run over every unattended
    // day of every month, and the fix for that is not to widen the gap but to configure the
    // policy (owner ruling 2's «configure the absence policy»).
    await seedPayrollRuleLayer({ taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 905 })
    await seedRoster(subject.contract.id, PERIOD, 8)

    expect(
      await readGaps(subject.contract.id),
      '`absent` is RESOLVED — the absence policy decided it, so the day is priced as absent ' +
        'rather than held open forever',
    ).toEqual([])
  })

  it('a day WITH attendance is not a gap — the record-keyed half already covers it', async () => {
    const { ruleSetId } = await seedPayrollRuleLayer({ taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 902 })
    await seedRoster(subject.contract.id, PERIOD, 8)
    // R1: the day is a SEGMENT, so `seedAttendanceDays` (F5) writes the day's segment in the
    // same transaction, before the record that sums it. Nothing is planted here.
    const records = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-06`, payableSeconds: 8 * HOUR }],
    })
    await seedDayClassificationRows(
      records.map((record) => ({
        id: `DC-F3-${record.entryDate}`,
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: 'work' as const,
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison' as const,
        ruleSetId,
        ruleSetVersion: 1,
      })),
    )

    const gaps = await readGaps(subject.contract.id)

    expect(
      gaps.map((gap) => gap.date),
      'a PRESENT day is decided; it is not an unassessed day',
    ).not.toContain(`${PERIOD}-06`)
  })

  it('TODAY and the future are not gaps — a day that has not ended cannot be undecided', async () => {
    await seedPayrollRuleLayer({ taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 903, effectiveFrom: '2026-01-01' })
    const legalEntityId = await entityOf(subject.contract.id)
    const today = (
      await ownerPool().query<{ d: string }>(
        `SELECT to_char(now() AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD') AS d`,
      )
    ).rows[0]!.d

    const gaps = await readUnassessedDayGaps(ownerPool(), legalEntityGateScope(legalEntityId, today), {
      legalEntityId,
      contractIds: [subject.contract.id],
      from: today,
      to: '2099-12-31',
    })

    expect(gaps, 'a day that has not happened yet cannot be undecided').toEqual([])
  })
})

/**
 * A roster with exactly ONE work day in the month, so the only day that can be a gap is the one
 * a witness controls. Without this the untouched work days of the rest of July would be gaps in
 * their own right and the assertion would be about them rather than about the day under test.
 */
async function rosterOnlyDay(contractId: string, workDay: string): Promise<void> {
  const restDates = Array.from({ length: 31 }, (_, index) => `${PERIOD}-${String(index + 1).padStart(2, '0')}`)
    .filter((date) => date !== workDay)
  await seedRosterCoverFixture({ contractIds: [contractId], period: PERIOD, hours: 8, restDates })
}

/**
 * The PRE-CUT-OVER shape this next witness is about — an `attendance_record` carrying hours
 * with NO segment behind them — written directly, because the shared fixture can no longer
 * produce it.
 *
 * `seedAttendanceDays` grew a segment of its own when lane F5 converted it (R1: an attended day
 * IS a segment), so it stopped writing this row even in a pre-cut-over world. That is exactly
 * why the old probe had to go rather than be re-pointed: it asserted that the FIXTURE refused,
 * and after F5 it would have gone green on a fixture that had quietly stopped creating the
 * shape at all — a witness that passes because its subject stopped existing, asserting nothing
 * about the product. So the row is written here and the product is asked about IT.
 */
async function insertHoursOnlyRecord(contract: ContractFixture, day: string): Promise<string> {
  const client = await ownerPool().connect()
  const id = `ATR-G1-HOURS-ONLY-${contract.id.slice(-8)}-${day}`
  try {
    await client.query('BEGIN')
    // 0301 guards a direct `payable_seconds` write, and the shared fixture sets the same flag.
    // This row exists to be refused by R1's trigger, not by the payable layer, so the refusal
    // the witness reads has to be R1's alone.
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          captured_at, device_seconds, payable_seconds, source_flag, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7::timestamptz, $8, $8, 'يدوي', 'g1-hours-only')`,
      [
        id,
        contract.personId,
        contract.id,
        contract.siteId,
        contract.departmentId,
        day,
        `${day}T20:00:00+03:00`,
        8 * HOUR,
      ],
    )
    // The trigger is `DEFERRABLE INITIALLY DEFERRED`, so R1 speaks HERE, at the commit — which
    // is the product's own ordering, not a shortcut around it.
    await client.query('COMMIT')
    return id
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

describe('PD-673 R10 · a day that HAS a record is never an unassessed-day gap', () => {
  it('a REDUCED day — segments exist, an approved reduction brings payable to 0 — is priced, not refused', async () => {
    // The reduced day of R10. The data shape is what an `approved_reduction` adjustment (PD-648)
    // produces — a record whose segments are intact and whose payable is 0 — written directly
    // through the payable-layer fixture rather than by driving the whole adjustment service,
    // because the GATE must not care how the 0 arrived.
    const { ruleSetId } = await seedPayrollRuleLayer({
      parameters: NO_ABSENCE_POLICY,
      taxBrackets: false,
      ssBounds: false,
    })
    const subject = await seedEngineSubject({ n: 906 })
    const day = `${PERIOD}-06`
    await rosterOnlyDay(subject.contract.id, day)
    const records = await seedAttendanceDays({ contract: subject.contract, days: [{ date: day, payableSeconds: 8 * HOUR }] })
    await setPayableSeconds(records[0]!.id, 0)
    await seedDayClassificationRows([
      {
        id: `DC-F3-REDUCED-${day}`,
        attendanceRecordId: records[0]!.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: day,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: 'work' as const,
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison' as const,
        ruleSetId,
        ruleSetVersion: 1,
      },
    ])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const entity = await entityOf(subject.contract.id)
    const gaps = await readUnassessedDayGaps(ownerPool(), legalEntityGateScope(entity, DAY.to), {
      legalEntityId: entity,
      contractIds: [subject.contract.id],
      from: DAY.from,
      to: DAY.to,
    })

    expect(
      gaps.map((gap) => gap.date),
      'day-facts reads a payable-0 day as `not_assessed`, which is right for «did the person ' +
        'attend?» and wrong for this gate: the day HAS a record, so 0408 already owns it',
    ).not.toContain(day)

    // And the RUN is not held for it. The claim under test is specifically «not for an
    // unassessed day», so the assertion is on the refusal's own gap list rather than on whether
    // a refusal happened at all: this fixture's classification can be reported STALE (it is
    // stamped before the rule layer is re-activated), and a stale classification is a
    // legitimate, unrelated refusal that 0408 owns.
    const started = await createBillingRunService()
      .start(
        { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
        writeCtx(),
      )
      .catch((error: unknown) => error)
    const runGapKinds = ((started as { details?: { gaps?: Array<{ gap: string }> } }).details?.gaps ?? [])
      .map((gap) => gap.gap)
    expect(
      runGapKinds.filter((kind) => kind === 'unassessed_day'),
      'a reduced day is priced from its classification — holding the run on it as an ' +
        'unassessed day would report one accounted-for day as an undecided one',
    ).toEqual([])
  })

  // PRE-CUT-OVER ONLY, and the skip is the finding rather than a dodge: a record with no segment
  // is ILLEGAL once `segments_required_from` is set (R1's own trigger rejects it), so this shape
  // cannot exist in a cut-over world and there is nothing for the rule to decide there. The
  // reduced-day witness above is the post-cut-over half of the same rule.
  it('a PRE-EXISTING typed-zero record (no segments) is not double-reported either', async () => {
    // The pre-cut-over shape: the record carries no segment, which is legal ONLY while
    // `segments_required_from IS NULL`. It still has a record, so the same rule applies and the
    // day is 0408's business, not this gate's.
    await seedPayrollRuleLayer({ parameters: NO_ABSENCE_POLICY, taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 907 })
    const day = `${PERIOD}-06`
    await rosterOnlyDay(subject.contract.id, day)

    // Read INSIDE the test, not at module scope: the cut-over table is truncated per test, so a
    // module-level read would run before this file's first truncation and answer for whatever
    // the previous file left behind.
    if (await cutoverIsOn()) {
      // Past the cut-over this shape cannot exist, and THAT is the fact worth asserting here,
      // not a skip. R1's own deferred trigger refuses the row at COMMIT, so the gate's second
      // branch — «the day has a record but no segment» — has nothing left to decide, and the
      // reduced-day witness above is the whole of this rule's post-cut-over surface.
      await expect(
        insertHoursOnlyRecord(subject.contract, day),
        'a record with no segment behind it is R1-refused after the cut-over. If this resolved, ' +
          'the hours-only model is writable again and the branch below is deciding a world that ' +
          'no longer exists — which is the silent-loss this whole file exists to prevent',
      ).rejects.toThrow(/effective segment/)
      return
    }

    // PRE-CUT-OVER: the row is legal here, and it still has a record, so the same rule applies
    // and the day is 0408's business rather than this gate's.
    const recordId = await insertHoursOnlyRecord(subject.contract, day)
    await setPayableSeconds(recordId, 0)

    const entity = await entityOf(subject.contract.id)
    const gaps = await readUnassessedDayGaps(ownerPool(), legalEntityGateScope(entity, DAY.to), {
      legalEntityId: entity,
      contractIds: [subject.contract.id],
      from: DAY.from,
      to: DAY.to,
    })

    expect(
      gaps,
      'the cut-over is irrelevant to this rule: «no record» is the test, not «no segment»',
    ).toEqual([])
  })
})

describe('PD-673 R10 · the billing run refuses the unassessed day, loudly', () => {
  it('refuses with ClassificationIncomplete, names the person and the date, and counts no phantom record', async () => {
    const { ruleSetId } = await seedPayrollRuleLayer({
      parameters: NO_ABSENCE_POLICY,
      taxBrackets: false,
      ssBounds: false,
    })
    const subject = await seedEngineSubject({ n: 904 })
    // 06 is ATTENDED, so the run has a real candidate to bill; 07 is rostered, unattended and
    // undecided — the day that used to vanish silently.
    await seedRoster(subject.contract.id, PERIOD, 8)
    // R1: the day is a SEGMENT, so `seedAttendanceDays` (F5) writes the day's segment in the
    // same transaction, before the record that sums it. Nothing is planted here.
    const records = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-06`, payableSeconds: 8 * HOUR }],
    })
    await seedDayClassificationRows(
      records.map((record) => ({
        id: `DC-F3-REFUSE-${record.entryDate}`,
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: 'work' as const,
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison' as const,
        ruleSetId,
        ruleSetVersion: 1,
      })),
    )
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const refusal = await createBillingRunService()
      .start(
        { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
        writeCtx(),
      )
      .catch((error: unknown) => error)

    expect(refusal).toMatchObject({ code: 'ClassificationIncomplete', status: 409 })
    const details = (refusal as { details: Record<string, unknown> }).details
    const dayGaps = (details.gaps as Array<Record<string, unknown>>).filter(
      (gap) => gap.gap === 'unassessed_day',
    )
    expect(
      dayGaps.length,
      'the run must refuse on the undecided day instead of pricing the period without it',
    ).toBeGreaterThan(0)
    expect(details.unassessed_days).toBe(dayGaps.length)
    expect(dayGaps[0]).toMatchObject({ contract: subject.contract.id, person_name_ar: subject.person.nameAr })
    expect(String(dayGaps[0]!.message_ar), 'the refusal must say what to do, per row').toContain('سجّل الحضور')
    // The RECORD counts stay record counts. A day with no record is not a record, so the
    // refusal must not inflate `missing` (or `records`) to cover the day gaps — the coverage
    // maths would then double-count, and the operator would see a «missing classification»
    // for a day that has no record to classify. `stale` is deliberately not asserted: the
    // fixture's classification is stamped before the rule layer is re-activated, which is
    // about this spec's setup and not about the day gap.
    expect(details.missing, 'a day with no record is not a missing RECORD classification').toBe(0)
    expect(
      (details.gaps as Array<Record<string, unknown>>).filter((gap) => gap.gap === 'missing'),
      'and therefore no `missing` row may stand in for the unassessed day',
    ).toEqual([])
  })

  it('refuses a finished pending work day when the run has zero approved attendance candidates', async () => {
    await seedPayrollRuleLayer({
      parameters: { absence_policy: { enabled: true, incomplete_day: 'pending' } },
      taxBrackets: false,
      ssBounds: false,
    })
    const subject = await seedEngineSubject({ n: 908 })
    const day = `${PERIOD}-08`
    await seedRoster(subject.contract.id, PERIOD, 8)
    await seedOpenUnpairedPunch(subject.person.id, subject.org.siteId, day, 'EMPTY')
    expect(await readGaps(subject.contract.id)).toContainEqual(expect.objectContaining({
      date: day,
      state: 'pending',
      hasHold: true,
    }))

    const refusal = await createBillingRunService()
      .start(
        { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
        writeCtx(),
      )
      .catch((error: unknown) => error)

    expect(refusal).toMatchObject({ code: 'ClassificationIncomplete', status: 409 })
    const details = (refusal as { details: { records: number; gaps: Array<Record<string, unknown>> } }).details
    expect(details.records, 'there are no approved records in this contract-month').toBe(0)
    expect(details.gaps).toContainEqual(expect.objectContaining({
      contract: subject.contract.id,
      person_name_ar: subject.person.nameAr,
      date: day,
      gap: 'unassessed_day',
    }))
  })

  it('checks pending no-record days for every contract in the run scope, including a second person', async () => {
    const { ruleSetId } = await seedPayrollRuleLayer({
      parameters: { absence_policy: { enabled: true, incomplete_day: 'pending' } },
      taxBrackets: false,
      ssBounds: false,
    })
    const personA = await seedEngineSubject({ n: 909, nameAr: 'عامل أ' })
    const personB = await seedPersonFixture({ n: 910, nameAr: 'عامل ب' })
    const contractB = await seedBillingReadyContractFixture({
      lookups: personA.lookups,
      n: 910,
      personId: personB.id,
      siteId: personA.org.siteId,
      departmentId: personA.org.openDepartmentId,
      workPackageId: personA.org.workPackageId,
      jobTitleId: personA.lookups.jobTitleIds[0],
    })
    const attendedDay = `${PERIOD}-06`
    const heldDay = `${PERIOD}-09`
    await seedRoster(personA.contract.id, PERIOD, 8)
    await seedRoster(contractB.id, PERIOD, 8)
    const records = await seedAttendanceDays({
      contract: personA.contract,
      days: [{ date: attendedDay, payableSeconds: 8 * HOUR }],
    })
    await seedDayClassificationRows(records.map((record) => ({
      id: `DC-F3-SCOPE-${record.entryDate}`,
      attendanceRecordId: record.id,
      employmentContractId: personA.contract.id,
      personId: personA.person.id,
      entryDate: record.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work' as const,
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison' as const,
      ruleSetId,
      ruleSetVersion: 1,
    })))
    await seedOpenUnpairedPunch(personB.id, personA.org.siteId, heldDay, 'SECOND')
    expect(await readGaps(contractB.id)).toContainEqual(expect.objectContaining({
      date: heldDay,
      state: 'pending',
      hasHold: true,
    }))
    await completeDepartmentDaysFixture({ departmentId: personA.org.openDepartmentId, yearMonth: PERIOD })

    const refusal = await createBillingRunService()
      .start(
        { scope: { commercial_contract_id: personA.org.commercialContractId }, period: PERIOD },
        writeCtx(),
      )
      .catch((error: unknown) => error)

    expect(refusal).toMatchObject({ code: 'ClassificationIncomplete', status: 409 })
    const details = (refusal as { details: { records: number; gaps: Array<Record<string, unknown>> } }).details
    expect(details.records, 'person A contributes one approved attendance candidate').toBe(1)
    expect(details.gaps).toContainEqual(expect.objectContaining({
      contract: contractB.id,
      person_name_ar: personB.nameAr,
      date: heldDay,
      gap: 'unassessed_day',
    }))
  })

  it('allows a policy-resolved absent work day with no record', async () => {
    await seedPayrollRuleLayer({ taxBrackets: false, ssBounds: false })
    const subject = await seedEngineSubject({ n: 911 })
    await seedRoster(subject.contract.id, PERIOD, 8)

    const started = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    expect(started.run_id).toBeTruthy()
  })
})

describe('PD-673 R10 · what the sheet fingerprint hashes', () => {
  const base: SheetSnapshotRow = {
    attendance_record_id: 'ar-1',
    person_id: 'p-1',
    person_name_ar: 'سالم',
    employment_contract_id: 'ec-1',
    payable_seconds: 8 * HOUR,
    actual_seconds: 8 * HOUR,
    manual_in_at: '2026-07-06T06:00:00.000Z',
    manual_out_at: '2026-07-06T14:00:00.000Z',
    first_in_at: '2026-07-06T06:00:00.000Z',
    last_out_at: '2026-07-06T14:00:00.000Z',
    times_unknown: false,
    out_of_roster: false,
    out_of_roster_accepted_by: null,
    out_of_roster_accepted_at: null,
    day_kind: 'work',
    classification_source: 'roster_comparison',
    roster_seconds: 8 * HOUR,
    ph_allowance_seconds: 0,
    standard_day_applied: false,
    qualifies_as_worked_day: true,
    basic_seconds: 8 * HOUR,
    overtime_seconds: 0,
    rest_day_seconds: 0,
    holiday_seconds: 0,
    authorised_overtime_seconds: 0,
    unauthorised_overtime_seconds: 0,
    midnight_split_applied: false,
    midnight_split_source: null,
    source_flag: 'يدوي',
  }

  it('v2 does NOT hash times_unknown — post-cut-over it is false everywhere, so hashing it could only mask a leaked legacy shape', () => {
    expect(
      buildSheetFingerprint([{ ...base, times_unknown: true }]),
      'R10: there is no approved clock-less total after the cut-over, so v2 must not carry the ' +
        'column. A v1 approval is still hashed in v1, where the column is real evidence',
    ).toBe(buildSheetFingerprint([base]))
  })

  it('v1 still hashes times_unknown — the frozen pre-cut-over hash stays computable for stored approvals (§23.1)', () => {
    expect(buildSheetFingerprintV1([{ ...base, times_unknown: true }])).not.toBe(
      buildSheetFingerprintV1([base]),
    )
  })

  it('v2 still hashes the open segment_conflict ids — an open conflict re-opens an approved sheet (§15.4)', () => {
    expect(buildSheetFingerprint([{ ...base, open_segment_conflict_ids: ['q-1'] }])).not.toBe(
      buildSheetFingerprint([base]),
    )
  })
})
