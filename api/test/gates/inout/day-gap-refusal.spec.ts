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
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  seedRoster,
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

/**
 * One EFFECTIVE segment for an attended day, so the fixture satisfies PD-673 R1's own database
 * guard («an attended day needs at least one effective segment») once the cut-over date is set.
 *
 * Lane F5 owns converting the shared fixtures to write segments; this spec seeds its own so the
 * witnesses below hold in BOTH worlds — with the cut-over on, the segment is what the day is
 * made of, and with it off the extra row is inert. `supervisor_typed` + `manual` is the honest
 * shape for a day whose attendance came from a typed entry, which is what `seedAttendanceDays`
 * writes (`manual_in_at`/`manual_out_at`).
 */
async function seedEffectiveSegment(record: {
  personId: string
  employmentContractId: string
  entryDate: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds,
        pairing_method, confidence, person_id, employment_contract_id, origin, accepted_by, accepted_at)
     SELECT $1, ec.legal_entity_id, $2::timestamptz, $3::timestamptz, $4::date,
            EXTRACT(epoch FROM ($3::timestamptz - $2::timestamptz))::int,
            'manual', 'manual', $5, ec.id, 'supervisor_typed', 'system', now()
       FROM employment_contract ec
      WHERE ec.id = $6`,
    [
      `PP-F3-${record.personId}-${record.entryDate}`,
      `${record.entryDate}T06:00:00Z`,
      `${record.entryDate}T14:00:00Z`,
      record.entryDate,
      record.personId,
      record.employmentContractId,
    ],
  )
}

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
    // The segment is written FIRST, because R1's guard is a BEFORE INSERT trigger: at the
    // moment the attendance row is written, the day's evidence must already be there.
    await seedEffectiveSegment({
      personId: subject.person.id,
      employmentContractId: subject.contract.id,
      entryDate: `${PERIOD}-06`,
    })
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
    // The segment is written FIRST, because R1's guard is a BEFORE INSERT trigger: at the
    // moment the attendance row is written, the day's evidence must already be there.
    await seedEffectiveSegment({
      personId: subject.person.id,
      employmentContractId: subject.contract.id,
      entryDate: `${PERIOD}-06`,
    })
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
