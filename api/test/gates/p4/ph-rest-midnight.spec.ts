import { describe, expect, it } from 'vitest'
import { Decimal } from 'decimal.js'
import { SCOPE_LEVELS } from '@tajwal/contracts'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { createClassificationRunner, createMidnightPhDecisionService } from '../../../src/operations/classification/index.js'
import { ownerPool } from '../../setup.js'
import { buildPremiumLines } from '../../../src/money/payroll/templates/premiums.js'
import type { PayModelEvaluationInput } from '../../../src/money/payroll/index.js'

const CTX = { actorId: 'qp1-091', actorRole: 'system', realm: 'staff' as const, requestId: 'qp1-091', reason: 'قرار العطلة' }
const ENTRY = '2026-06-17'
const IN_AT = '2026-06-17T17:21:00+03:00'
const OUT_AT = '2026-06-18T06:31:00+03:00'

async function world(orientation: 'out' | 'in', recognised = true, entryRest = true) {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({
    contractIds: [contract.id], period: '2026-06', hours: 8,
    restDates: orientation === 'out' ? [ENTRY] : entryRest ? [ENTRY, '2026-06-18'] : ['2026-06-18'],
  })
  const holidayDate = orientation === 'out' ? ENTRY : '2026-06-18'
  await seedHolidayFixture({
    dates: [holidayDate], confirmed: true,
    recognitions: [{ commercialContractId: org.commercialContractId, recognised, billingTreatment: 'as_holiday' }],
  })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: ENTRY,
    deviceSeconds: 47400, payableSeconds: 47700, sourceFlag: 'يدوي',
    segments: [{ inAt: IN_AT, outAt: OUT_AT, origin: 'supervisor_typed' }],
    acceptOutOfRoster: orientation === 'out',
  })
  await seedAttendanceRuleLayer()
  const { rows: systemRules } = await ownerPool().query<{
    kind: RuleSpec['kind']; targeting: RuleSpec['targeting']; priority: number;
    scope_level: RuleSpec['scopeLevel']; template_id: string; parameters: Record<string, unknown>
  }>(`SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
        FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
       WHERE s.kind = 'system' AND s.status = 'active' AND r.archived_at IS NULL`)
  await supersedeActiveSystemRuleSetFixture([
    ...systemRules.map((r) => ({ kind: r.kind, targeting: r.targeting, priority: r.priority,
      scopeLevel: r.scope_level, templateId: r.template_id,
      parameters: r.parameters })),
    ...(['rest_day_multiplier', 'ph_multiplier'] as const).map((kind) => ({
      kind, targeting: { all: [{ attr: 'person' as const, op: 'in' as const, value: [person.id] }] },
      scopeLevel: SCOPE_LEVELS.person, priority: 20,
      templateId: systemRules.find((r) => r.kind === kind)!.template_id,
      parameters: { enabled: true, multiplier: kind === 'rest_day_multiplier' ? '1.2500' : '2.0000' },
    })),
  ], { effectiveFrom: '2026-06-01' })
  return record.id
}

async function result(recordId: string) {
  const { rows } = await ownerPool().query<{
    id: string; trace_id: string; basic_seconds: number; overtime_seconds: number; rest_day_seconds: number;
    holiday_seconds: number; midnight_split_applied: boolean; midnight_split_source: string | null;
    resolved_multipliers: { rest_day: { value: string }; ph: { value: string } }
  }>(`SELECT id, trace_id, basic_seconds, overtime_seconds, rest_day_seconds, holiday_seconds,
            midnight_split_applied, midnight_split_source, resolved_multipliers
       FROM day_classification WHERE attendance_record_id = $1`, [recordId])
  expect(rows).toHaveLength(1)
  const { rows: choices } = await ownerPool().query<{ id: string; evidence: {
    computed_overtime_first: { restDay: number; holiday: number }
    computed_basic_first: { restDay: number; holiday: number }
    weighted_hours_delta: { overtime_first: string; basic_first: string }
  } }>(
    `SELECT id, evidence FROM review_queue_item
      WHERE kind = 'midnight_ph_choice' AND subject_ref->>'attendance_record_id' = $1`, [recordId],
  )
  return { day: rows[0]!, choices }
}

describe('PD-621 · a confirmed, client-recognised PH on a roster rest day', () => {
  it.each([
    ['out', 23760, 23940],
    ['in', 24240, 23460],
  ] as const)('%s: splits physical PH seconds, conserves payable seconds and queues one choice', async (orientation, rest, holiday) => {
    const recordId = await world(orientation)
    await createClassificationRunner().reclassify(recordId, CTX)
    const { day, choices } = await result(recordId)
    expect(day).toMatchObject({ basic_seconds: 0, overtime_seconds: 0, rest_day_seconds: rest,
      holiday_seconds: holiday, midnight_split_applied: true, midnight_split_source: 'overtime_first' })
    expect(rest + holiday).toBe(47700)
    expect(choices).toHaveLength(1)
    expect(choices[0]!.evidence.computed_overtime_first).toMatchObject({ restDay: rest, holiday })
    expect(choices[0]!.evidence.computed_basic_first).toMatchObject({ restDay: rest, holiday })
    expect(choices[0]!.evidence.weighted_hours_delta).toEqual({ overtime_first: '0', basic_first: '0' })
    const multipliers = day.resolved_multipliers
    expect(multipliers.rest_day.value).not.toBe(multipliers.ph.value)
    // A 1 JD basic hourly rate makes the payroll premium amounts equal weighted hours.
    const pricingInput: PayModelEvaluationInput = {
      employmentContractId: 'QP1091-CONTRACT', personId: 'QP1091-PERSON', periodRef: '2026-06',
      calendarDays: 30, employedDays: 30, attendanceType: 'يوميات', payRateKind: 'hourly',
      personalDailyRate: null, basicSeconds: 0, overtimeSeconds: 0, actualSeconds: 47700,
      phAllowanceSeconds: 0, requiredSeconds: 0, rosterSeconds: 0,
      restEntitlementSeconds: 0, holidayAllowanceSeconds: 0, restEntitlementRational: null,
      ruleId: null, ruleSetId: 'QP1091-RULESET', ruleSetVersion: 1,
      fingerprintExempt: false, resolutionFrom: null, restEntitlementDetail: null,
      templateCode: 'daily_wage', parameters: { rate_source: 'personal_hourly', day_divisor: 8 },
      payRate: '1.0000', restDaySeconds: rest, holidaySeconds: holiday,
      restDayMultiplier: multipliers.rest_day.value, phMultiplier: multipliers.ph.value,
      authorisedOvertimeSeconds: 0, unauthorisedOvertimeSeconds: 0,
      authorisationGateOff: true, otRuleParameters: null,
    }
    const priced = buildPremiumLines(pricingInput)
    expect(priced.map((line) => [line.lineType, line.quantitySeconds])).toEqual([
      ['rest_day_work', rest], ['holiday_work', holiday],
    ])
    const weighted = priced.reduce((sum, line) => sum.plus(line.exactAmount), new Decimal(0))
    expect(weighted.toString()).toBe(orientation === 'out' ? '21.55' : '21.45')
    const { rows: traces } = await ownerPool().query<{ steps: Array<{ kind: string }> }>(
      `SELECT steps FROM resolution_trace WHERE id = $1`, [day.trace_id])
    expect(traces[0]?.steps.some((step) => step.kind === 'split')).toBe(true)
  })

  it.each(['out', 'in'] as const)('%s: does not split a PH not recognised for the client', async (orientation) => {
    const recordId = await world(orientation, false)
    await createClassificationRunner().reclassify(recordId, CTX)
    const { day, choices } = await result(recordId)
    expect(day).toMatchObject({ rest_day_seconds: 47700, holiday_seconds: 0, midnight_split_applied: false })
    expect(choices).toHaveLength(0)
  })

  it('crossing into a PH/rest day keeps a workday entry segment in basic', async () => {
    const recordId = await world('in', true, false)
    await createClassificationRunner().reclassify(recordId, CTX)
    const { day, choices } = await result(recordId)
    expect(day).toMatchObject({ basic_seconds: 24240, overtime_seconds: 0,
      rest_day_seconds: 0, holiday_seconds: 23460, midnight_split_applied: true })
    expect(choices).toHaveLength(1)
  })

  it('decides a rest-day choice and supersedes a prior decision', async () => {
    const recordId = await world('out')
    await createClassificationRunner().reclassify(recordId, CTX)
    const first = await result(recordId)
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'QP1091' })
    const service = createMidnightPhDecisionService()
    const prior = await service.decide(first.choices[0]!.id,
      { chosen_source: 'overtime_first', reason_code_id: reasonCodeId, note: 'القرار الأول' }, CTX)
    const secondItem = await seedReviewQueueItemFixture({ kind: 'midnight_ph_choice',
      subjectRef: { attendance_record_id: recordId }, status: 'open' })
    await ownerPool().query(`UPDATE review_queue_item SET evidence = $2::jsonb WHERE id = $1`,
      [secondItem.id, JSON.stringify(first.choices[0]!.evidence)])
    const next = await service.decide(secondItem.id,
      { chosen_source: 'basic_first', reason_code_id: reasonCodeId, note: 'القرار الثاني' }, CTX)
    expect(next.day_classification).toMatchObject({ rest_day_seconds: 23760, holiday_seconds: 23940,
      midnight_split_applied: true, midnight_split_source: 'basic_first' })
    const { rows } = await ownerPool().query<{ id: string; superseded_by: string | null }>(
      `SELECT id, superseded_by FROM midnight_ph_decision WHERE day_classification_id = $1 ORDER BY decided_at`, [first.day.id])
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === prior.decision.id)?.superseded_by).toBe(next.decision.id)
  })
})
