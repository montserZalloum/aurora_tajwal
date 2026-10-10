/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:19-22; spec.md §1.1/§2.7.
 * Pins P8-RULINGS.md R-7/R-15/A-13/A-15. Goldens from verification-analysis.md:327,333
 * are synthetic R-15 inputs: suspense 568.33 and unvouchered 6470.00 (2 dp). All eight
 * plan kinds post to their domain rows, audit reason is MIG-OPENING-POST, invalid transfer
 * sources/subject refs/merged persons are rejected. Owed by P8-T05.
 */
import { expect, it } from 'vitest'
import { Dec } from '@tajwal/contracts'
import { createOpeningBalanceBatchService, createMigrationControlTotalService, createOpeningBalancePostingService, createOpeningBalancePlanService, createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { expectServiceError, migrationReadContext, migrationWriteContext, seedMigrationActors, tableCount, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

it('posts all eight plan kinds to audited domain records and rejects invalid source subjects', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة الأنواع الاصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/kinds.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const plans = createOpeningBalancePlanService()
  const liveAdvanceSubject = world.batchPlanSubjects[2]
  const liveAdvancePlan = world.planInputs.find((row) => row.kind === 'advance_plan' && row.person_id === liveAdvanceSubject?.person.id)
  if (!liveAdvanceSubject || !liveAdvancePlan || liveAdvancePlan.kind !== 'advance_plan') throw new Error('synthetic live-advance voucher subject missing')
  await seedAdvanceFixture({
    personId: liveAdvanceSubject.person.id,
    requestedAmount: '25.0000',
    approvedAmount: '25.0000',
    status: 'disbursed',
    voucherNo: 'SYN-LIVE-ADVANCE-VOUCHER',
    channel: 'bank',
  })
  const voucherError = await expectServiceError(
    () => plans.create(batch.id, { ...liveAdvancePlan, voucher_no: 'SYN-LIVE-ADVANCE-VOUCHER' }, migrationWriteContext(actors.entererId)),
    { status: 409, code: 'ValidationFailed' },
  )
  expect((voucherError as Error).message).toMatch(/voucher_no|voucher/i)
  const entered: Awaited<ReturnType<typeof plans.create>>[] = []
  const preservedSocialSecurity = world.planInputs.find((row) => row.kind === 'ss_registered_wage')
  if (!preservedSocialSecurity || preservedSocialSecurity.kind !== 'ss_registered_wage') {
    throw new Error('synthetic SS preservation subject missing')
  }
  const existingSsNumber = 'SYN-SS-EXISTING-8206'
  const existingSsEnrolledFrom = '2017-04-05'
  await ownerPool().query(
    'UPDATE person SET ss_number = $2, ss_enrolled_from = $3::date WHERE id = $1',
    [preservedSocialSecurity.person_id, existingSsNumber, existingSsEnrolledFrom],
  )
  const postInputs = world.planInputs.map((row) =>
    row.kind === 'ss_registered_wage' && row.person_id === preservedSocialSecurity.person_id
      ? { ...row, ss_number: null, ss_enrolled_from: null }
      : row,
  )
  const unenrolledSocialSecurity = postInputs.find(
    (row) => row.kind === 'ss_registered_wage' && row.person_id !== preservedSocialSecurity.person_id,
  )
  if (!unenrolledSocialSecurity || unenrolledSocialSecurity.kind !== 'ss_registered_wage') {
    throw new Error('synthetic unenrolled SS plan subject missing')
  }
  await ownerPool().query(
    'UPDATE person SET ss_enrolled = true, ss_enrolled_from = $2::date WHERE id = $1',
    [unenrolledSocialSecurity.person_id, '2019-02-03'],
  )
  const postInputsWithUnenrollment = postInputs.map((row) =>
    row.kind === 'ss_registered_wage' && row.person_id === unenrolledSocialSecurity.person_id
      ? { ...row, ss_enrolled: false, ss_enrolled_from: null }
      : row,
  )
  let duplicateVoucherChecked = false
  for (const input of postInputsWithUnenrollment) {
    entered.push(await plans.create(batch.id, input, migrationWriteContext(actors.entererId)))
    if (input.kind === 'advance_plan' && !duplicateVoucherChecked) {
      const otherAdvance = world.planInputs.find((row) => row.kind === 'advance_plan' && row.person_id !== input.person_id)
      if (!otherAdvance || otherAdvance.kind !== 'advance_plan') throw new Error('second synthetic advance plan is missing')
      const duplicateVoucher = await expectServiceError(
        () => plans.create(batch.id, {
          ...otherAdvance,
          voucher_no: input.voucher_no,
          source_ref: `${otherAdvance.source_ref}/duplicate-voucher`,
        }, migrationWriteContext(actors.entererId)),
        { status: 409, code: 'ValidationFailed' },
      )
      expect((duplicateVoucher as Error).message).toMatch(/voucher_no|voucher/i)
      duplicateVoucherChecked = true
    }
  }
  const transfer = world.planInputs.find((row) => row.kind === 'in_flight_transfer')
  if (!transfer || transfer.kind !== 'in_flight_transfer') throw new Error('synthetic transfer plan missing')
  await expectServiceError(
    () => plans.create(batch.id, { ...transfer, transfer_from_ref: { department_id: world.subjects.find((row) => row.person.id === transfer.person_id)?.contract.departmentId ?? '', period: '2026-08' } }, migrationWriteContext(actors.entererId)),
    { status: 422, code: 'InFlightSourceBeforeCutover' },
  )
  const review = world.planInputs.find((row) => row.kind === 'open_review_item')
  if (!review || review.kind !== 'open_review_item') throw new Error('synthetic open-review plan missing')
  const foreignReviewContract = world.subjects.find((row) => row.person.id !== review.person_id)
  if (!foreignReviewContract) throw new Error('synthetic foreign review-contract subject missing')
  const foreignContract = await expectServiceError(
    () => plans.create(batch.id, {
      ...review,
      review_kind: 'unauthorised_overtime',
      review_subject_ref: {
        employment_contract_id: foreignReviewContract.contract.id,
        entry_date: '2026-08-31',
      },
      source_ref: `${review.source_ref}/foreign-contract`,
    }, migrationWriteContext(actors.entererId)),
    { status: 422, code: 'ValidationFailed' },
  )
  expect((foreignContract as Error).message).toMatch(/employment_contract_id/i)
  const invalidKind = await expectServiceError(
    () => plans.create(batch.id, { ...review, review_kind: 'not_in_allowlist' } as never, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect((invalidKind as Error).message).toMatch(/review_kind/i)
  const merged = world.subjects[24]
  const mergeTarget = world.subjects[25]
  if (!merged || !mergeTarget) throw new Error('synthetic merged-person subject missing')
  await ownerPool().query("UPDATE person SET status = 'archived', archived_at = now(), merged_into_person_id = $2 WHERE id = $1", [merged.person.id, mergeTarget.person.id])
  const mergedPlan = world.planInputs[0]
  if (!mergedPlan) throw new Error('synthetic merged-person plan template missing')
  await expectServiceError(
    () => plans.create(batch.id, { ...mergedPlan, person_id: merged.person.id, employment_contract_id: merged.contract.id, source_ref: 'SYNTHETIC/merged-person/refused' }, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )

  const suspensePlan = world.planInputs.find((row) => row.kind === 'suspense')
  if (!suspensePlan || suspensePlan.kind !== 'suspense') throw new Error('synthetic suspense plan missing')
  const invalidAmount = await expectServiceError(
    () => plans.create(batch.id, { ...suspensePlan, source_ref: `${suspensePlan.source_ref}/three-decimals`, amount: '568.335' } as never, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect((invalidAmount as Error).message).toMatch(/amount/i)
  const validReviewRef = world.planInputs.find((row) => row.kind === 'open_review_item')
  if (!validReviewRef || validReviewRef.kind !== 'open_review_item') throw new Error('synthetic open review plan missing')
  const wrongSubject = await expectServiceError(
    () => plans.create(batch.id, { ...validReviewRef, review_subject_ref: { unexpected_subject_key: 'synthetic' } } as never, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect((wrongSubject as Error).message).toMatch(/review_subject_ref/i)

  // A-16: the plans entered above are the batch's plans — entering them again is a uniqueness clash.
  await verifyPlans(entered, actors.verifierId)
  await createMigrationControlTotalService().supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId))
  await createOpeningBalancePostingService().post(batch.id, migrationWriteContext(actors.posterId))

  const amounts = await ownerPool().query<{ source: string; amount: string; reason: string; source_ref: string }>(
    `SELECT source, amount::text, reason, source_ref FROM suspense_balance
      WHERE source_ref IN (SELECT id FROM opening_balance_plan WHERE batch_id = $1)
      ORDER BY source, amount`, [batch.id],
  )
  expect(amounts.rows).toHaveLength(12)
  const planById = new Map(entered.map((row) => [row.id, row]))
  for (const row of amounts.rows) {
    const plan = planById.get(row.source_ref)
    expect(plan).toBeDefined()
    if (row.source === 'opening_held') {
      expect(row.reason).toBe('تعليق صرف قائم وقت القطع')
      expect(row.amount).toMatch(/^\d+\.\d{2}$/)
      expect(plan?.kind).toBe('suspense')
      const source = world.planInputs.find((candidate) => candidate.source_ref === plan?.source_ref)
      expect(new Dec(source?.kind === 'suspense' ? source.amount : '0.0000').toFixed(2)).toBe(row.amount)
    } else {
      expect(row.source).toBe('opening_withheld_unvouchered')
      expect(row.reason).toBe('سلم لم توزع')
      expect(row.amount).toMatch(/^\d+\.\d{2}$/)
      expect(plan?.kind).toBe('withheld_unvouchered')
      const source = world.planInputs.find((candidate) => candidate.source_ref === plan?.source_ref)
      expect(new Dec(source?.kind === 'withheld_unvouchered' ? source.amount : '0.00').toFixed(2)).toBe(row.amount)
    }
  }
  expect(amounts.rows.some((row) => row.source === 'opening_held' && row.amount === '568.33' && row.source_ref === entered.find((plan) => plan.kind === 'suspense' && plan.amount != null && new Dec(plan.amount).eq('568.33'))?.id)).toBe(true)
  expect(amounts.rows.some((row) => row.source === 'opening_withheld_unvouchered' && row.amount === '6470.00' && row.source_ref === entered.find((plan) => plan.kind === 'withheld_unvouchered' && plan.amount != null && new Dec(plan.amount).eq('6470.00'))?.id)).toBe(true)
  const transferPersonIds = world.planInputs.filter((row) => row.kind === 'in_flight_transfer').map((row) => row.person_id)
  expect(await tableCount("SELECT count(*) FROM internal_transfer WHERE status = 'draft' AND person_id = ANY($1::text[])", [transferPersonIds])).toBe(2)
  const reviewPersonIds = world.planInputs.filter((row) => row.kind === 'open_review_item').map((row) => row.person_id)
  expect(await tableCount("SELECT count(*) FROM review_queue_item WHERE kind = 'negative_net' AND person_id = ANY($1::text[]) AND period = '2026-09'", [reviewPersonIds])).toBe(2)
  const reviewRows = await ownerPool().query<{ person_id: string; subject_ref: Record<string, unknown>; subject_key: string }>(
    "SELECT person_id, subject_ref, subject_key FROM review_queue_item WHERE kind = 'negative_net' AND person_id = ANY($1::text[]) AND period = '2026-09' ORDER BY person_id",
    [reviewPersonIds],
  )
  expect(reviewRows.rows).toHaveLength(2)
  for (const row of reviewRows.rows) {
    expect(Object.keys(row.subject_ref).toSorted()).toEqual(['period', 'person_id'])
    expect(row.subject_ref).toEqual({ person_id: row.person_id, period: '2026-09' })
    expect(row.subject_key).toMatch(/^[a-f0-9]{32}$/)
  }
  const recoveryPersonIds = world.planInputs.filter((row) => row.kind === 'withheld_unvouchered').map((row) => row.person_id)
  const recoveryRows = await ownerPool().query<{ person_id: string; period: string; department_id: string | null; subject_ref: Record<string, unknown>; evidence: Record<string, unknown>; blocks_close: boolean }>(
    "SELECT person_id, period, department_id, subject_ref, evidence, blocks_close FROM review_queue_item WHERE kind = 'advance_recovery' AND person_id = ANY($1::text[]) AND period = '2026-09' ORDER BY person_id",
    [recoveryPersonIds],
  )
  expect(recoveryRows.rows).toHaveLength(6)
  for (const item of recoveryRows.rows) {
    const sourcePlan = entered.find((row) => row.kind === 'withheld_unvouchered' && row.person_id === item.person_id)
    expect(sourcePlan?.kind).toBe('withheld_unvouchered')
    expect(item.subject_ref).toEqual({ person_id: item.person_id, period: '2026-09' })
    expect(item.department_id).toBe(world.subjects.find((row) => row.person.id === item.person_id)?.contract.departmentId)
    expect(item.evidence).toMatchObject({ plan_id: sourcePlan?.id, amount: sourcePlan?.amount, source_ref: sourcePlan?.source_ref })
    expect(item.blocks_close).toBe(false)
  }
  const transfers = await ownerPool().query<{ person_id: string; decided_by: string; reason: string; hours_seconds: number | null; amount: string | null; status: string }>(
    "SELECT person_id, decided_by, reason, hours_seconds, amount::text, status FROM internal_transfer WHERE person_id = ANY($1::text[]) ORDER BY person_id",
    [transferPersonIds],
  )
  expect(transfers.rows).toHaveLength(2)
  expect(transfers.rows.every((row) => row.decided_by === actors.posterId && row.reason === 'تحويل داخلي قائم عند تاريخ القطع' && row.status === 'draft')).toBe(true)
  expect(transfers.rows.some((row) => row.hours_seconds === 3600 && row.amount === null)).toBe(true)
  expect(transfers.rows.some((row) => row.hours_seconds === null && row.amount === '75.0000')).toBe(true)
  const advanceRows = await ownerPool().query<{ id: string; requested_amount: string; approved_amount: string | null; channel: string | null; disbursed_at: string | null; requested_at: string; reviewed_by: string | null; approved_by: string | null; recovery_status: string; opening_balance_plan_id: string; plan_entered_by: string; plan_verified_by: string; as_of_date: string }>(
    `SELECT a.id, a.requested_amount::text, a.approved_amount::text, a.channel, a.disbursed_at::date::text,
            a.requested_at::date::text, a.reviewed_by, a.approved_by, a.recovery_status, a.opening_balance_plan_id,
            b.as_of_date::text AS as_of_date,
            p.entered_by AS plan_entered_by, p.verified_by AS plan_verified_by
       FROM advance a JOIN opening_balance_plan p ON p.id = a.opening_balance_plan_id
       JOIN opening_balance_batch b ON b.id = p.batch_id
      WHERE p.batch_id = $1 ORDER BY p.person_id`, [batch.id],
  )
  expect(advanceRows.rows).toHaveLength(12)
  for (const row of advanceRows.rows) {
    const plan = entered.find((entry) => entry.id === row.opening_balance_plan_id)
    expect(plan?.kind).toBe('advance_plan')
    expect(row).toMatchObject({
      requested_amount: plan?.amount,
      approved_amount: plan?.amount,
      channel: plan?.kind === 'advance_plan' ? plan.disbursed_channel : null,
      reviewed_by: row.plan_entered_by,
      approved_by: row.plan_verified_by,
      recovery_status: 'none',
      opening_balance_plan_id: plan?.id,
      disbursed_at: row.as_of_date,
      requested_at: row.as_of_date,
    })
    expect(row.disbursed_at).not.toBeNull()
    expect(row.requested_at).not.toBeNull()
  }
  const socialSecurityPlans = entered.filter((row) => row.kind === 'ss_registered_wage')
  for (const plan of socialSecurityPlans) {
    const person = world.subjects.find((row) => row.person.id === plan.person_id)
    const saved = await ownerPool().query<{ ss_registered_wage: string | null; ss_enrolled: boolean; ss_number: string | null; ss_enrolled_from: string | null }>(
      'SELECT ss_registered_wage::text, ss_enrolled, ss_number, ss_enrolled_from::text FROM person WHERE id = $1', [plan.person_id],
    )
    expect(saved.rows[0]).toMatchObject({ ss_registered_wage: plan.amount, ss_enrolled: plan.ss_enrolled })
    if (plan.person_id === preservedSocialSecurity.person_id) {
      expect(saved.rows[0]).toMatchObject({ ss_number: existingSsNumber, ss_enrolled_from: existingSsEnrolledFrom })
    } else if (plan.person_id === unenrolledSocialSecurity.person_id) {
      expect(plan.ss_enrolled).toBe(false)
      expect(saved.rows[0]).toMatchObject({ ss_enrolled: false, ss_enrolled_from: null })
    } else {
      expect(saved.rows[0]).toMatchObject({ ss_number: plan.ss_number, ss_enrolled_from: plan.ss_enrolled_from })
    }
    expect(person).toBeDefined()
  }

  const hirePlans = entered.filter((row) => row.kind === 'hire_date')
  expect(hirePlans).toHaveLength(24)
  for (const plan of hirePlans) {
    if (plan.kind !== 'hire_date') continue
    const subject = world.subjects.find((row) => row.person.id === plan.person_id)
    expect(subject).toBeDefined()
    expect(plan.hire_date).not.toBe(subject?.hireDate)
    const saved = await ownerPool().query<{ hire_date: string }>('SELECT hire_date::text FROM person WHERE id = $1', [plan.person_id])
    expect(saved.rows[0]?.hire_date).toBe(plan.hire_date)
    const audit = await ownerPool().query<{ action: string; before: Record<string, unknown>; after: Record<string, unknown> }>(
      `SELECT action, before, after FROM audit_event
        WHERE reason_code_id = $1 AND entity_type = 'person' AND entity_id = $2 ORDER BY at DESC LIMIT 1`,
      [world.reasonCodeIds['MIG-OPENING-POST'], plan.person_id],
    )
    expect(audit.rows[0]).toMatchObject({ action: 'apply', before: { hire_date: subject?.hireDate }, after: { hire_date: plan.hire_date } })
  }
  expect(await tableCount("SELECT count(*) FROM audit_event WHERE reason_code_id = $1 AND action = 'apply' AND entity_type = 'opening_balance_plan' AND entity_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $2)", [world.reasonCodeIds['MIG-OPENING-POST'], batch.id])).toBe(60)
  const rawInsertAudits = await ownerPool().query<{ entity_type: string; count: string; actions: string[] }>(
    `SELECT entity_type, count(*)::text AS count, array_agg(DISTINCT action) AS actions
       FROM audit_event WHERE reason_code_id = $1
        AND entity_type IN ('advance','advance_installment','suspense_balance')
      GROUP BY entity_type ORDER BY entity_type`,
    [world.reasonCodeIds['MIG-OPENING-POST']],
  )
  expect(rawInsertAudits.rows).toEqual([
    { entity_type: 'advance', count: '12', actions: ['apply'] },
    { entity_type: 'advance_installment', count: '25', actions: ['apply'] },
    { entity_type: 'suspense_balance', count: '12', actions: ['apply'] },
  ])
  expect(new Set(world.planInputs.map((plan) => plan.kind))).toEqual(new Set([
    'advance_plan',
    'withheld_unvouchered',
    'suspense',
    'leave_balance',
    'ss_registered_wage',
    'hire_date',
    'in_flight_transfer',
    'open_review_item',
  ]))
})

it('refuses a withheld-unvouchered post whose advance-recovery queue item already exists', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة استرداد اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/recovery-conflict.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const inputs = world.planInputs
  const plans = createOpeningBalancePlanService()
  const entered: Awaited<ReturnType<typeof plans.create>>[] = []
  for (const input of inputs) entered.push(await plans.create(batch.id, input, migrationWriteContext(actors.entererId)))
  const withheld = entered.find((row) => row.kind === 'withheld_unvouchered')
  if (!withheld) throw new Error('synthetic withheld-unvouchered post subject missing')
  const subject = world.subjects.find((row) => row.person.id === withheld.person_id)
  if (!subject) throw new Error('synthetic withheld-unvouchered contract missing')
  await ownerPool().query(
    `INSERT INTO review_queue_item
       (id, legal_entity_id, kind, severity, subject_ref, evidence, department_id, person_id, period, blocks_close, status)
     VALUES ('SYN-P8-PRIOR-ADVANCE-RECOVERY', default_legal_entity_id(), 'advance_recovery', 'normal', $1::jsonb, '{}'::jsonb, $2, $3, '2026-09', false, 'open')`,
    [JSON.stringify({ person_id: withheld.person_id, period: '2026-09' }), subject.contract.departmentId, withheld.person_id],
  )
  await verifyPlans(entered, actors.verifierId)
  await createMigrationControlTotalService().supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId))
  await expectServiceError(
    () => createOpeningBalancePostingService().post(batch.id, migrationWriteContext(actors.posterId)),
    { status: 409 },
  )
})

it('refuses an open-review-item plan when the same subject is already open at entry', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة عنصر مفتوح اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/open-review-conflict.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const review = world.planInputs.find((row) => row.kind === 'open_review_item')
  if (!review || review.kind !== 'open_review_item') throw new Error('synthetic open-review entry subject missing')
  const person = world.subjects.find((row) => row.person.id === review.person_id)
  if (!person) throw new Error('synthetic open-review contract missing')
  const ref = review.review_subject_ref
  if (!ref || typeof ref !== 'object') throw new Error('synthetic open-review subject_ref missing')
  await ownerPool().query(
    `INSERT INTO review_queue_item
       (id, legal_entity_id, kind, severity, subject_ref, evidence, department_id, person_id, period, blocks_close, status)
     VALUES ('SYN-P8-PRIOR-OPEN-REVIEW', default_legal_entity_id(), $1, 'normal', $2::jsonb, '{}'::jsonb, $3, $4, '2026-09', false, 'open')`,
    [review.review_kind, JSON.stringify(ref), person.contract.departmentId, review.person_id],
  )
  await expectServiceError(
    () => createOpeningBalancePlanService().create(batch.id, { ...review, source_ref: `${review.source_ref}/same-open-subject` }, migrationWriteContext(actors.entererId)),
    { status: 409 },
  )
})
