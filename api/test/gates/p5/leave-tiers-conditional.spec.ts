import { describe, expect, it } from 'vitest'
import { DOMAIN_ERROR_CODES, type CreateLeaveTypeInput, type DecideLeaveRequestInput } from '@tajwal/contracts'
import type pg from 'pg'
import { createLeaveRequestService, createLeaveTypeService } from '../../../src/money/payroll/index.js'
import { leaveDayPayPercentage } from '../../../src/kernel/leave/tier-pct.js'
import { leaveTypeFindings } from '../../../src/kernel/rules/completeness/additional-checks.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/leave-tiers-conditional.spec.ts` — `gate.md:99` (§2.3):
 *
 *   > `leave-tiers-conditional.spec.ts` … | day 20 unhospitalised ≠ 100 %; salary/31, /14,
 *   > /16; caps; lapse
 *
 * `docs/PRD.md:1727` (§5.5.4 v1.1) is the rule this file exists for: «tiers 2 and 3 are
 * **conditions, not day ranges** … an employee on sick day 20 with no hospitalisation and no
 * committee referral is paid full salary, up to 28 days per case. `leave_tier` now carries
 * `condition_kind` … and contiguity is asserted **within each condition**». `spec.md:176-181`
 * and `spec.md:495` repeat it. The `leave_policy` template's `sick_tiers`
 * (`packages/contracts/src/rules/templates/leave_policy.ts:44-81`) ships the statutory three:
 * `(1, 1–14, 100 %, none)`, `(2, 15–28, 100 %, hospitalised)`,
 * `(3, 15–28, 50 %, medical_committee)`. §17 (`requirements.md:789`) is the statute:
 * «14 days per year at full pay … extendable by 14 further days at **full** pay if
 * hospitalised, or 14 at **half** pay … on an approved medical committee's report».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createLeaveRequestService()` throws
 *   `owedBy('LeaveRequestService', 'P5-T08')`.
 * - **Reaches the writer.** The prior approved request and the new one are the SUBJECT;
 *   `tier_applied` is written by `decide()`, never by the fixture (its default is `[]`).
 * - **Golden not from the SUT.** 100 %/50 %/0 % and the day-20 boundary are PRD §5.5.4 and
 *   the `sick_tiers` parameter above.
 * - **Negative control is reachable.** The day-20 request is real in all three cases; only
 *   the evidence differs, so a service that pays 100 % unconditionally fails case 1 and one
 *   that pays 0 % unconditionally fails case 2.
 * - **Pins sourced.** gate.md:99; PRD.md:1727; spec.md:176-181,495; leave_policy.ts:44-81;
 *   requirements.md:789 (§17); PD-372 (the approval STATES the condition).
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * PD-372 (`packages/contracts/src/payroll/leave.ts:156-161`): an approval STATES the
 * `condition_kind` its evidence supports — `'hospitalised'`, `'medical_committee'`, or `null`
 * for the unconditional tiers — and `document_key` is the evidence; the mapping is never a
 * filename guess. An evidence-requiring condition without a document is refused 422.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-leave-tiers',
  actorRole: 'hr_officer',
  realm: 'staff',
  requestId: 'p5-gate-leave-tiers',
}

/** The tier that applied on the second leave day (index 1) — day 20 of the ladder. */
function day(tierApplied: readonly unknown[], index: number): { pct?: string } {
  const entry = tierApplied[index] as { pct?: string } | undefined
  if (entry?.pct === undefined) {
    throw new Error(`no tier_applied[${index}] — the approval wrote ${JSON.stringify(tierApplied)}`)
  }
  return entry
}

describe('gate p5 · leave-tiers-conditional: sick day 20 is conditional, never unconditional 100 %', () => {
  it('A-7 refuses an empty schedule and completeness points legacy empty schedules to A-7', async () => {
    const emptyType: CreateLeaveTypeInput = {
      kind: 'other',
      name_ar: 'إجازة غير مكتملة',
      annual_entitlement_days: '0.00',
      accrual_rule: 'none',
      carries_over: false,
      expires_with_contract_year: false,
      balance_cap_days: null,
      requires_document: false,
      direct_grant: false,
      counts_toward_rest_week: false,
      window_kind: 'per_contract_year',
      tiers: [],
    }
    await expect(createLeaveTypeService().create(emptyType, CTX)).rejects.toMatchObject({
      status: 422,
      code: 'ValidationFailed',
      details: { fix_link: '/admin/leave-types' },
    })

    const findings = leaveTypeFindings('test-rule-set', [{
      id: 'empty-leave-type',
      name_ar: emptyType.name_ar,
      legal_entity_id: 'TAJWAL',
      tiers: [],
      has_window: true,
    }])
    expect(findings).toContainEqual(expect.objectContaining({
      severity: 'error',
      code: 'leave_tiers_missing',
      fix_link: '/admin/leave-types',
    }))
  })

  it('creates an intentionally unpaid leave type with a single 0.00% tier and returns that saved tier', async () => {
    const created = await createLeaveTypeService().create({
      kind: 'other',
      name_ar: 'إجازة بلا أجر اختبارية',
      annual_entitlement_days: '0.00',
      accrual_rule: 'none',
      carries_over: false,
      expires_with_contract_year: false,
      balance_cap_days: null,
      requires_document: false,
      direct_grant: false,
      counts_toward_rest_week: false,
      window_kind: 'per_contract_year',
      tiers: [{
        sequence: 1,
        from_day: 1,
        to_day: null,
        pay_percentage: '0.00',
        condition_kind: 'none',
        condition_evidence_required: false,
      }],
    }, CTX)

    expect(created.leave_type.kind).toBe('other')
    expect(created.tiers).toEqual([
      expect.objectContaining({ sequence: 1, from_day: 1, to_day: null, pay_percentage: '0.00', condition_kind: 'none' }),
    ])
  })

  it('returns a handled Arabic 409 when an entity already has the requested legal kind', async () => {
    await seedLeaveTypesFixture()
    await expect(createLeaveTypeService().create({
      kind: 'sick',
      name_ar: 'نوع مرضي إضافي',
      annual_entitlement_days: '1.00',
      accrual_rule: 'none',
      carries_over: false,
      expires_with_contract_year: false,
      balance_cap_days: null,
      requires_document: false,
      direct_grant: false,
      counts_toward_rest_week: true,
      window_kind: 'per_contract_year',
      tiers: [{ sequence: 1, from_day: 1, to_day: null, pay_percentage: '100.00', condition_kind: 'none', condition_evidence_required: false }],
    }, CTX)).rejects.toMatchObject({
      status: 409,
      code: DOMAIN_ERROR_CODES.LeaveTypeKindExists,
      messageAr: 'يوجد نوع إجازة آخر من التصنيف نفسه لهذه الجهة',
    })
  })

  it('allows a replacement sick type after archival and gives it the statutory sick tier', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const oldSickId = leaveTypes.SICK
    if (oldSickId === undefined) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const { rows: oldRows } = await ownerPool().query<{ kind: string; archived_at: string | null }>(
      'UPDATE leave_type SET archived_at = now() WHERE id = $1 RETURNING kind, archived_at::text',
      [oldSickId],
    )
    expect(oldRows, 'the seeded sick type exists before archival').toHaveLength(1)
    expect(oldRows[0]).toMatchObject({ kind: 'sick' })
    expect(oldRows[0]?.archived_at).toBeTruthy()

    const replacement = await createLeaveTypeService().create({
      kind: 'sick',
      name_ar: 'إجازة مرضية بديلة اختبارية',
      annual_entitlement_days: '14.00',
      accrual_rule: 'annual_grant',
      carries_over: false,
      expires_with_contract_year: true,
      balance_cap_days: null,
      requires_document: true,
      direct_grant: false,
      counts_toward_rest_week: true,
      window_kind: 'per_contract_year',
      tiers: [{
        sequence: 1,
        from_day: 1,
        to_day: null,
        pay_percentage: '100.00',
        condition_kind: 'none',
        condition_evidence_required: false,
      }],
    }, CTX)
    expect(replacement.leave_type.id).not.toBe(oldSickId)
    expect(replacement.leave_type.kind).toBe('sick')

    const percentage = await leaveDayPayPercentage({
      async query() { return { rows: [{ pay_percentage: '100.00' }] } },
    } as unknown as Pick<pg.Pool, 'query'>, {
      tierApplied: null,
      leaveTypeId: replacement.leave_type.id,
      typeKind: replacement.leave_type.kind,
      policyParameters: { sick_tiers: [{ from_day: 15, to_day: 28, pay_percentage: '50.00' }] },
      dayIndex: 20,
    })
    expect(percentage).toBe('50.00')
  })

  it('returns a handled Arabic 409 for a duplicate live Arabic name', async () => {
    await seedLeaveTypesFixture()
    await expect(createLeaveTypeService().create({
      kind: 'other',
      name_ar: 'إجازة سنوية',
      annual_entitlement_days: '1.00',
      accrual_rule: 'none',
      carries_over: false,
      expires_with_contract_year: false,
      balance_cap_days: null,
      requires_document: false,
      direct_grant: false,
      counts_toward_rest_week: true,
      window_kind: 'per_contract_year',
      tiers: [{ sequence: 1, from_day: 1, to_day: null, pay_percentage: '100.00', condition_kind: 'none', condition_evidence_required: false }],
    }, CTX)).rejects.toMatchObject({
      status: 409,
      code: DOMAIN_ERROR_CODES.LeaveTypeNameExists,
      messageAr: 'يوجد نوع إجازة آخر باسم «إجازة سنوية» لهذه الجهة',
    })
  })

  it('P-5 refuses an old leave type with no live tiers before it writes an approval', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'requested',
    })
    await ownerPool().query(
      `UPDATE leave_tier SET archived_at = now()
        WHERE leave_type_id = $1 AND archived_at IS NULL`,
      [annual],
    )

    await expect(createLeaveRequestService().decide(
      request.id,
      { note: null, document_key: null, condition_kind: null },
      CTX,
    )).rejects.toMatchObject({
      status: 422,
      code: 'ValidationFailed',
      message: expect.stringContaining('A-7 Leave Types'),
      details: { leave_type_id: annual, fix_link: '/admin/leave-types' },
    })

    const { rows } = await ownerPool().query<{ status: string; tier_applied: unknown[] }>(
      'SELECT status, tier_applied FROM leave_request WHERE id = $1',
      [request.id],
    )
    expect(rows[0]).toMatchObject({ status: 'requested', tier_applied: [] })
  })

  it('an explicit 0% tier remains a valid intentionally unpaid leave policy', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const unpaid = leaveTypes.UNPAID
    if (unpaid === undefined) throw new Error('seedLeaveTypesFixture returned no UNPAID id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: unpaid,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'requested',
    })

    const approved = await createLeaveRequestService().decide(
      request.id,
      { note: null, document_key: null, condition_kind: null },
      CTX,
    )
    expect(approved.request.status).toBe('approved')
    expect(day(approved.tier_applied, 0).pct).toBe('0.00')
    expect((approved.tier_applied[0] as { sequence: number | null }).sequence).toBe(1)
  })

  it('a normal paid annual leave tier still snapshots 100%', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'requested',
    })

    const approved = await createLeaveRequestService().decide(
      request.id,
      { note: null, document_key: null, condition_kind: null },
      CTX,
    )
    expect(approved.request.status).toBe('approved')
    expect(day(approved.tier_applied, 0).pct).toBe('100.00')
  })

  it('an existing approved request cannot be cancelled, rejected or re-approved; its saved snapshot stays intact', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const annual = leaveTypes.ANNUAL
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const priorSnapshot = [{ date: '2026-05-04', pct: '0.00', sequence: null }]
    const approved = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: annual,
      from: '2026-05-04',
      to: '2026-05-04',
      days: '1.00',
      status: 'approved',
      tierApplied: priorSnapshot,
    })
    const before = await ownerPool().query(
      `SELECT status, tier_applied FROM leave_request WHERE id = $1`,
      [approved.id],
    )

    const service = createLeaveRequestService()
    const input = { note: null, document_key: null, condition_kind: null }
    for (const decision of ['cancel', 'reject', 'approve'] as const) {
      await expect(service.decide(approved.id, input, CTX, decision)).rejects.toMatchObject({
        status: 409,
        code: 'ValidationFailed',
        details: { leave_request_id: approved.id, status: 'approved' },
      })
    }

    const after = await ownerPool().query(
      `SELECT status, tier_applied FROM leave_request WHERE id = $1`,
      [approved.id],
    )
    expect(after.rows).toEqual(before.rows)
    expect(after.rows[0]).toMatchObject({ status: 'approved', tier_applied: priorSnapshot })
  })

  it('day 20 with NO hospitalisation evidence pays 0 % (not 100 %)', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    // 19 days earlier in the contract year, so the new request starts at sick day 20.
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const day20 = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // No condition is stated and no evidence supplied: the day-20 tier is the unconditional
    // `none` ladder, which ends at day 14 (PD-372).
    const decide: DecideLeaveRequestInput = { note: null, document_key: null, condition_kind: null }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(day20.id, decide, CTX)
    expect(day(approved.tier_applied, 1).pct, 'day 20 unhospitalised has no tier').toBe('0.00')
  })

  it('day 20 WITH hospitalisation evidence pays 100 %', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const day20 = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // The approver STATES hospitalisation and supplies its evidence (PD-372).
    const decide: DecideLeaveRequestInput = {
      note: null,
      document_key: 'p5-hospital-report',
      condition_kind: 'hospitalised',
    }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(day20.id, decide, CTX)
    expect(day(approved.tier_applied, 1).pct, 'hospitalised day 20 is full pay').toBe('100.00')
  })

  it('day 20 BY medical committee pays 50 %', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const day20 = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // The approver STATES the medical-committee condition and supplies its evidence (PD-372).
    const decide: DecideLeaveRequestInput = {
      note: null,
      document_key: 'p5-medical-committee-report',
      condition_kind: 'medical_committee',
    }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it`.
    const approved = await createLeaveRequestService().decide(day20.id, decide, CTX)
    expect(day(approved.tier_applied, 1).pct, 'the committee tranche is half pay').toBe('50.00')
  })

  it('an evidence-requiring condition with NO document is refused 422 (PD-372)', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [],
      classify: false,
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // `hospitalised` requires evidence; `document_key: null` is the refusal (PD-372).
    const decide: DecideLeaveRequestInput = {
      note: null,
      document_key: null,
      condition_kind: 'hospitalised',
    }

    // RED HERE: `LeaveRequestService is not implemented yet — P5-T08 owes it` (observed
    // through the 422 pin — the service's refusal is a contracts 422-class DomainError).
    await expect(createLeaveRequestService().decide(request.id, decide, CTX)).rejects.toMatchObject({
      status: 422,
      code: 'ValidationFailed',
    })
  })
})
