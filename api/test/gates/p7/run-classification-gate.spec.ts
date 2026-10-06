import { describe, expect, it } from 'vitest'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { activateSeededRuleSet, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  setPayableSeconds,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedLegacyApprovedMissingClassification } from '../../fixtures/approval/legacy-approved.js'

/**
 * PD-543 — a billing run's classification readiness gate.
 *
 * Billing used to drop an approved record with no `day_classification` row silently (a
 * trace count, no line) and to price a stale row's old buckets. The run now reads 0408's
 * `classification_coverage_gaps` (the definition payroll's start gate and the close block
 * read) over the records it would bill, and refuses with `ClassificationIncomplete` while
 * any of them is missing or stale. The refusal writes nothing but its audit row.
 */

const HOUR = 3600
const PERIOD = '2026-07'

type Day = { date: string; classified: boolean }

async function world(n: number, days: readonly Day[], completeApproval = true) {
  const subject = await seedEngineSubject({ n })
  const rules = await seedDraftRuleSet({})
  await activateSeededRuleSet(rules.id, { effectiveFrom: '2026-01-01' })
  const records = await seedAttendanceDays({
    contract: subject.contract,
    days: days.map((day) => ({ date: day.date, payableSeconds: 8 * HOUR })),
  })
  // First create a ready day and complete its real approval. Cases marked unclassified below
  // are then restored as explicitly legacy approved gaps through ownerPool.
  await seedDayClassificationRows(records.map((record) => ({
    id: `DC-PD543-${n}-${record.entryDate}`,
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
    ruleSetId: rules.id,
    ruleSetVersion: 1,
  })))
  if (completeApproval) {
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const legacyMissing = records.filter((_, index) => !days[index]!.classified)
    await seedLegacyApprovedMissingClassification(legacyMissing.map(({ id }) => id))
  }
  const run = () => createBillingRunService().start(
    { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
    writeCtx(),
  )
  return { subject, records, run }
}

async function contractRuns(commercialContractId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM billing_run
      WHERE scope_kind = 'commercial_contract' AND scope_ref = $1`,
    [commercialContractId],
  )
  return Number(rows[0]?.n)
}

async function liveLines(contractId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM billing_line
      WHERE employment_contract_id = $1 AND source_kind = 'attendance' AND status <> 'void'`,
    [contractId],
  )
  return Number(rows[0]?.n)
}

async function refusalAudits(commercialContractId: string) {
  const { rows } = await ownerPool().query<{ entity_id: string; action: string; after: Record<string, unknown> }>(
    `SELECT entity_id, action, after FROM audit_event
      WHERE entity_type = 'billing_run'
        AND after->>'code' = 'ClassificationIncomplete'
        AND after->'scope'->>'commercial_contract_id' = $1`,
    [commercialContractId],
  )
  return rows
}

describe('PD-543 · a billing run refuses missing or stale day classification', () => {
  it('complete: every billed record classified and current — the run completes and prices', async () => {
    const { subject, run } = await world(501, [
      { date: `${PERIOD}-06`, classified: true },
      { date: `${PERIOD}-07`, classified: true },
    ])
    const started = await run()
    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_run WHERE id = $1',
      [started.run_id],
    )
    expect(rows[0]?.status).toBe('complete')
    expect(await liveLines(subject.contract.id)).toBeGreaterThan(0)
    expect(await refusalAudits(subject.org.commercialContractId)).toHaveLength(0)
  })

  it('missing: no record classified — refuses with status none, names the record, writes only the audit', async () => {
    const { subject, records, run } = await world(502, [{ date: `${PERIOD}-06`, classified: false }])
    const refusal = await run().catch((error: unknown) => error)
    expect(refusal).toMatchObject({
      code: 'ClassificationIncomplete',
      status: 409,
      messageAr: 'لا يمكن تشغيل الفوترة قبل اكتمال تصنيف أيام الدوام: أيام دوام لم تُحسم بعد، سجّل الحضور أو احسم اليوم من سياسة الغياب',
      details: {
        status: 'none',
        records: 1,
        missing: 1,
        stale: 0,
        total_gaps: 1,
        scope: { billing_period: PERIOD, commercial_contract_id: subject.org.commercialContractId },
        gaps: [{
          contract: subject.contract.id,
          attendance_record_id: records[0]!.id,
          person_name_ar: subject.person.nameAr,
          date: `${PERIOD}-06`,
          gap: 'missing',
        }],
      },
    })
    expect(await contractRuns(subject.org.commercialContractId), 'a refused run leaves no billing_run row').toBe(0)
    expect(await liveLines(subject.contract.id)).toBe(0)
    const audits = await refusalAudits(subject.org.commercialContractId)
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ action: 'reject', after: { start_refused: true, missing: 1, stale: 0 } })
  })

  it('partial: one of two records missing — refuses with status partial and prices neither', async () => {
    const { subject, records, run } = await world(503, [
      { date: `${PERIOD}-06`, classified: true },
      { date: `${PERIOD}-07`, classified: false },
    ])
    await expect(run()).rejects.toMatchObject({
      code: 'ClassificationIncomplete',
      details: {
        status: 'partial',
        records: 2,
        missing: 1,
        stale: 0,
        gaps: [{ attendance_record_id: records[1]!.id, gap: 'missing' }],
      },
    })
    expect(await liveLines(subject.contract.id), 'the classified record is not billed from a partial month').toBe(0)
    expect(await contractRuns(subject.org.commercialContractId)).toBe(0)
  })

  it('PD-543 stale classification: a current approval does not permit an outdated classifier result', async () => {
    const { subject, records, run } = await world(507, [{ date: `${PERIOD}-06`, classified: true }])
    await ownerPool().query(
      `UPDATE day_classification
          SET classifier_version = classifier_version + 1
        WHERE attendance_record_id = $1`,
      [records[0]!.id],
    )
    await expect(run()).rejects.toMatchObject({
      code: 'ClassificationIncomplete',
      status: 409,
      details: { records: 1, missing: 0, stale: 1, gaps: [{ attendance_record_id: records[0]!.id, gap: 'stale' }] },
    })
    expect(await contractRuns(subject.org.commercialContractId)).toBe(0)
    expect(await liveLines(subject.contract.id)).toBe(0)
  })

  it('an unapproved changed sheet is excluded and counted before classification gaps', async () => {
    const { subject, records, run } = await world(504, [{ date: `${PERIOD}-06`, classified: true }])
    await setPayableSeconds(records[0]!.id, 9 * HOUR)
    const started = await run()
    const { rows } = await ownerPool().query<{
      counts: { records: number; approval_incomplete: number; approval_incomplete_by_reason: Record<string, number> }
    }>('SELECT counts FROM billing_run WHERE id = $1', [started.run_id])
    expect(rows[0]?.counts).toMatchObject({
      records: 1,
      approval_incomplete: 1,
      approval_incomplete_by_reason: { changed_after_approval: 1 },
    })
    expect(await liveLines(subject.contract.id)).toBe(0)
  })

  it('stale: an unconsumed roster refresh for the month — refuses, and completes once it is consumed', async () => {
    const { subject, run } = await world(505, [{ date: `${PERIOD}-06`, classified: true }])
    await ownerPool().query(
      `INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
       VALUES ($1, $2, 'pd543-spec')`,
      [subject.contract.id, PERIOD],
    )
    await expect(run()).rejects.toMatchObject({
      code: 'ClassificationIncomplete',
      details: { status: 'stale', missing: 0, stale: 1 },
    })
    await ownerPool().query(
      `INSERT INTO rostering_refresh_consumption (employment_contract_id, period, consumer, consumed_generation)
       SELECT employment_contract_id, period, 'classification', generation
         FROM rostering_projection_refresh_queue
        WHERE employment_contract_id = $1 AND period = $2`,
      [subject.contract.id, PERIOD],
    )
    const started = await run()
    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_run WHERE id = $1',
      [started.run_id],
    )
    expect(rows[0]?.status).toBe('complete')
  })

  it('excludes an unsigned unclassified day and records its approval reason instead of treating it as a classification gap', async () => {
    const { subject, run } = await world(506, [
      { date: `${PERIOD}-06`, classified: false },
    ], false)
    const started = await run()
    const { rows } = await ownerPool().query<{ status: string; counts: { records: number; approval_incomplete: number; approval_incomplete_by_reason: Record<string, number> } }>(
      'SELECT status, counts FROM billing_run WHERE id = $1',
      [started.run_id],
    )
    expect(rows[0]?.status).toBe('complete')
    expect(rows[0]?.counts).toMatchObject({
      records: 1,
      approval_incomplete: 1,
      approval_incomplete_by_reason: { no_chain: 1 },
    })
    expect(await liveLines(subject.contract.id)).toBe(0)
    expect(await refusalAudits(subject.org.commercialContractId)).toHaveLength(0)
  })
})
