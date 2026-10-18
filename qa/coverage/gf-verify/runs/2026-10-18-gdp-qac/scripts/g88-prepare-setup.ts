import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { e3, p6 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  BASELINE_ADVANCE_VOUCHER,
  TARGET_ADVANCE_VOUCHER,
  assert2xx,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  readback,
  saveJson,
  safeCycleCount,
} from './g88-support.js'
import type { PrivateTarget } from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdpc_g88_june_carry'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 setup requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const actors = {
  hr: 'QA-GDPC-G88-HR',
  payroll: 'QA-GDPC-G88-PAYROLL',
  approver: 'QA-GDPC-G88-ATTENDANCE-MANAGER',
}
const amount = '400.00'
const preflight = readback(config, `WITH unpaid AS (
  SELECT row_number() OVER (ORDER BY p.master_job_number,ai.sequence)::int AS candidate_no,
    ai.amount,ec.effective_from,ec.effective_to,ec.attendance_type,ec.pay_rate_kind,ec.pay_rate
  FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
  JOIN person p ON p.id=a.person_id JOIN employment_contract ec ON ec.id=p.primary_contract_id
  WHERE a.status='disbursed' AND ai.due_period='2026-05' AND ai.cancelled_at IS NULL
    AND ai.posted_payslip_line_id IS NULL AND ec.effective_from <= DATE '2026-05-01'
)
SELECT json_build_object(
  'database',current_database(),
  'unpaidMayInstalmentCount',(SELECT count(*) FROM unpaid),
  'eligibleContractThroughJuneCount',(SELECT count(*) FROM unpaid WHERE effective_to IS NULL OR effective_to >= DATE '2026-06-30'),
  'candidates',coalesce((SELECT json_agg(json_build_object(
    'candidateAlias','MAY-DUE-'||candidate_no,'amount',amount::text,
    'contractFrom',effective_from::text,'contractTo',effective_to::text,
    'attendanceType',attendance_type,'payRateKind',pay_rate_kind,'payRate',pay_rate::text
  ) ORDER BY candidate_no) FROM unpaid),'[]'::json),
  'targetAdvanceVoucherAlreadyExists',EXISTS(SELECT 1 FROM advance WHERE voucher_no='${TARGET_ADVANCE_VOUCHER}')
)::text`, 'g88-real-data-preflight')
const candidates = preflight.candidates as Array<Record<string, unknown>>
if (safeCycleCount(preflight.eligibleContractThroughJuneCount) !== 0) {
  throw new Error('Preflight found an existing eligible due instalment; use that real-data candidate before deriving S002.')
}
if (preflight.targetAdvanceVoucherAlreadyExists) throw new Error('The derived G-88 voucher already exists in this clone.')

const browser = await launchBrowser(config)
const contexts = new Map<string, Awaited<ReturnType<typeof createContext>>>()
try {
  for (const actor of Object.values(actors)) contexts.set(actor, await createContext(browser, { config, userId: actor }))
  const hrPage = await loginAs(contexts.get(actors.hr)!, actors.hr, config)
  const payrollPage = await loginAs(contexts.get(actors.payroll)!, actors.payroll, config)
  const approverPage = await loginAs(contexts.get(actors.approver)!, actors.approver, config)

  const contractSql = `WITH target AS (
    SELECT p.id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='${BASELINE_ADVANCE_VOUCHER}'
  ), chain AS (
    SELECT ec.* FROM employment_contract ec JOIN target t ON t.id=ec.person_id
  )
  SELECT json_build_object(
    'database',current_database(),'alias','${ALIAS}',
    'segments',coalesce((SELECT json_agg(json_build_object(
      'effectiveFrom',effective_from::text,'effectiveTo',effective_to::text,
      'attendanceType',attendance_type,'payRateKind',pay_rate_kind,'payRate',pay_rate::text,'status',status
    ) ORDER BY effective_from) FROM chain),'[]'::json),
    'maySegmentBeforeBoundary',EXISTS(SELECT 1 FROM chain WHERE effective_from <= DATE '2026-05-01' AND effective_to=DATE '2026-05-17'),
    'boundaryContract',EXISTS(SELECT 1 FROM chain WHERE effective_from=DATE '2026-05-17' AND effective_to=DATE '2026-05-18'),
    'juneContract',EXISTS(SELECT 1 FROM chain WHERE effective_from=DATE '2026-05-18'
      AND (effective_to IS NULL OR effective_to > DATE '2026-06-30') AND status='active'),
    'sameTermsAtJuneBoundary',EXISTS(SELECT 1 FROM chain previous JOIN chain current ON current.effective_from=DATE '2026-05-18'
      WHERE previous.effective_to=DATE '2026-05-18' AND previous.site_id=current.site_id
        AND previous.department_id=current.department_id AND previous.job_title_id=current.job_title_id
        AND previous.grade_id IS NOT DISTINCT FROM current.grade_id
        AND previous.contract_type_id IS NOT DISTINCT FROM current.contract_type_id
        AND previous.work_package_id IS NOT DISTINCT FROM current.work_package_id
        AND previous.attendance_type=current.attendance_type AND previous.pay_rate_kind=current.pay_rate_kind
        AND previous.pay_rate=current.pay_rate)
  )::text`
  let contractReadback = readback(config, contractSql, 'g88-e3-contract-chain-before-continuation')
  let amendment: { status: number } | null = null
  if (contractReadback.boundaryContract !== true) {
    amendment = await evidenceStep({
      page: hrPage, config, actor: actors.hr, screen: 'E-3', action: 'Continue the original May contract chain',
      expected: 'A same-terms successor takes over on 17 May, before the original segment ends.',
      evidenceKey: 'g88-e3-amend-may-boundary', identifiers: sensitive,
      fn: () => e3.amendContract(hrPage, {
        person: target.employeeNumber,
        contract: target.contractId,
        newRate: target.payRate,
        memoDate: '2026-05-31',
        effectiveFrom: '2026-05-17',
        reason: 'DERIVED G-88 QA: continue the same Shutdown contract terms from 17 May for June carry recovery verification.',
        asOf: '2026-05-01',
      }, { config, evidence: 'none' }),
    }) as { status: number }
    assert2xx(amendment.status, 'E-3 contract amendment')
    contractReadback = readback(config, contractSql, 'g88-e3-amendment-readback')
  }
  if (contractReadback.maySegmentBeforeBoundary !== true || contractReadback.boundaryContract !== true) {
    throw new Error('E-3 readback does not show the May contract boundary needed to continue coverage.')
  }

  let contractCreate: { status: number } | null = null
  if (contractReadback.juneContract !== true) {
    if (target.contractEnd !== '2026-05-18' || !target.site || !target.department || !target.jobTitle) {
      throw new Error('The E-3 continuation boundary or required visible contract catalogues are unavailable.')
    }
    contractCreate = await evidenceStep({
      page: hrPage, config, actor: actors.hr, screen: 'E-3', action: 'Create the same-terms contract from the 18 May boundary',
      expected: 'The new E-3 contract starts where the prior segment ends, has no end date, and preserves the visible role and daily rate.',
      evidenceKey: 'g88-e3-create-open-may-june-contract', identifiers: sensitive,
      fn: () => e3.createContract(hrPage, {
        person: target.employeeNumber,
        site: target.site,
        department: target.department,
        jobTitle: target.jobTitle,
        attendanceType: target.attendanceType,
        ...(target.payRateKind === 'daily' ? {} : { payRateKind: target.payRateKind }),
        payRate: target.payRate,
        effectiveFrom: target.contractEnd!,
        isPrimary: true,
        workPackage: target.workPackage ?? undefined,
        grade: target.grade,
      }, { config, evidence: 'none' }),
    }) as { status: number }
    assert2xx(contractCreate.status, 'E-3 open-ended May/June contract creation')
    contractReadback = readback(config, contractSql, 'g88-e3-create-contract-readback')
  }
  if (contractReadback.maySegmentBeforeBoundary !== true || contractReadback.boundaryContract !== true
    || contractReadback.juneContract !== true || contractReadback.sameTermsAtJuneBoundary !== true) {
    throw new Error('E-3 readback does not show continuous same-terms contract coverage through June.')
  }

  const requested = await evidenceStep({
    page: hrPage, config, actor: actors.hr, screen: 'P-6', action: 'Request the derived May instalment',
    expected: 'A JOD 400 single instalment is requested for May through the HR P-6 form.',
    evidenceKey: 'g88-p6-request-may-400', identifiers: sensitive,
    fn: () => p6.requestAdvance(hrPage, {
      person: target.employeeNumber, amount, issueDate: '2026-04-20', firstDuePeriod: '2026-05', instalmentCount: 1,
    }, { config, evidence: 'none' }),
  }) as { status: number; json: Record<string, unknown> }
  assert2xx(requested.status, 'P-6 advance request')
  const requestBody = requested.json
  const advanceBody = (requestBody.advance && typeof requestBody.advance === 'object' ? requestBody.advance : requestBody.request) as Record<string, unknown> | undefined
  const advanceId = String(advanceBody?.id ?? requestBody.id ?? '')
  if (!/^[A-Za-z0-9_-]{20,32}$/.test(advanceId)) throw new Error('P-6 request response omitted the derived advance identifier.')
  const evidenceIds = [...sensitive, advanceId]

  await payrollPage.reload()
  const reviewed = await evidenceStep({
    page: payrollPage, config, actor: actors.payroll, screen: 'P-6', action: 'Review the derived May instalment',
    expected: 'Payroll reviews the full JOD 400 amount.', evidenceKey: 'g88-p6-review-may-400', identifiers: evidenceIds,
    fn: () => p6.reviewAdvance(payrollPage, { id: advanceId, approvedAmount: amount }, { config, evidence: 'none' }),
  }) as { status: number }
  assert2xx(reviewed.status, 'P-6 advance review')

  await approverPage.reload()
  const approved = await evidenceStep({
    page: approverPage, config, actor: actors.approver, screen: 'P-6', action: 'Approve the derived May instalment',
    expected: 'A separate project-manager account approves the JOD 400 request.',
    evidenceKey: 'g88-p6-approve-may-400', identifiers: evidenceIds,
    fn: () => p6.approveAdvance(approverPage, { id: advanceId }, { config, evidence: 'none' }),
  }) as { status: number }
  assert2xx(approved.status, 'P-6 advance approval')

  await payrollPage.reload()
  const vouchered = await evidenceStep({
    page: payrollPage, config, actor: actors.payroll, screen: 'P-6', action: 'Voucher the derived May instalment',
    expected: 'The approved advance receives its QA voucher.',
    evidenceKey: 'g88-p6-voucher-may-400', identifiers: evidenceIds,
    fn: () => p6.voucherAdvance(payrollPage, { id: advanceId, voucherNo: TARGET_ADVANCE_VOUCHER }, { config, evidence: 'none' }),
  }) as { status: number }
  assert2xx(vouchered.status, 'P-6 advance voucher')

  await payrollPage.reload()
  const disbursed = await evidenceStep({
    page: payrollPage, config, actor: actors.payroll, screen: 'P-6', action: 'Disburse the derived May instalment',
    expected: 'P-6 marks the JOD 400 advance disbursed before May payroll.',
    evidenceKey: 'g88-p6-disburse-may-400', identifiers: evidenceIds,
    fn: () => p6.disburseAdvance(payrollPage, { id: advanceId }, { config, evidence: 'none' }),
  }) as { status: number }
  assert2xx(disbursed.status, 'P-6 advance disbursement')

  await payrollPage.reload()
  const schedule = await evidenceStep({
    page: payrollPage, config, actor: actors.payroll, screen: 'P-6', action: 'Read the derived instalment schedule',
    expected: 'P-6 shows one outstanding JOD 400 instalment due in May.',
    evidenceKey: 'g88-p6-may-schedule', identifiers: evidenceIds,
    fn: () => p6.readInstallments(payrollPage, { id: advanceId, keepOpen: true }, { config, evidence: 'none' }),
  }) as { advanceId: string; rows: Array<{ key: string; text: string }> }
  const scheduleMatches = schedule.rows.length === 1 && schedule.rows[0]!.text.includes('2026-05') && /400[.,]0{2,4}/.test(schedule.rows[0]!.text)
  if (!scheduleMatches) throw new Error('P-6 did not render exactly one JOD 400 May instalment.')

  const setupReadback = readback(config, `WITH target AS (
    SELECT a.id,a.person_id FROM advance a WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
  )
  SELECT json_build_object(
    'database',current_database(),'alias','${ALIAS}','voucher','${TARGET_ADVANCE_VOUCHER}',
    'advanceStatus',(SELECT status FROM advance WHERE voucher_no='${TARGET_ADVANCE_VOUCHER}'),
    'duePeriod',(SELECT ai.due_period FROM target t JOIN advance_installment ai ON ai.advance_id=t.id),
    'instalmentAmount',(SELECT ai.amount::text FROM target t JOIN advance_installment ai ON ai.advance_id=t.id),
    'postedBeforeMayRun',(SELECT ai.posted_payslip_line_id IS NOT NULL FROM target t JOIN advance_installment ai ON ai.advance_id=t.id),
    'mayCycleCount',(SELECT count(*) FROM target t JOIN pay_cycle_participation pp ON pp.employment_contract_id=(
        SELECT ec.id FROM employment_contract ec WHERE ec.person_id=t.person_id ORDER BY ec.effective_from LIMIT 1
      )
      JOIN pay_cycle c ON c.id=pp.pay_cycle_id WHERE c.kind='free_date' AND c.period_start < DATE '2026-05-01'
      AND c.period_end >= DATE '2026-05-01')
  )::text`, 'g88-derived-setup-readback')
  if (setupReadback.advanceStatus !== 'disbursed' || setupReadback.duePeriod !== '2026-05'
    || Number(setupReadback.instalmentAmount) !== 400 || setupReadback.postedBeforeMayRun !== false
    || safeCycleCount(setupReadback.mayCycleCount) < 1) {
    throw new Error('P-6 setup readback does not match the expected disbursed, unposted JOD 400 May instalment.')
  }

  saveJson(config, 'g88-setup.json', {
    database,
    alias: ALIAS,
    derivedSetup: {
      changedVariable: 'continuous employment contract coverage through June; old segment ends at the exclusive 2026-05-17 boundary and a same-terms successor starts that day',
      e3: {
        actor: actors.hr,
        amendmentStatus: amendment?.status ?? 'already-present-on-resume',
        continuationStatus: contractCreate?.status ?? 'already-present-on-resume',
        effectiveFrom: '2026-05-18',
        payRateChanged: false,
        result: contractReadback,
      },
      advance: { actors: [actors.hr, actors.payroll, actors.approver], amount: 400, duePeriod: '2026-05', status: setupReadback.advanceStatus },
      scheduleRows: schedule.rows.length,
    },
    preflight: {
      eligibleExistingMayInstalmentsCoveringJune: preflight.eligibleContractThroughJuneCount,
      unpaidMayCandidates: candidates,
      selectedAlias: ALIAS,
    },
    expected: { amount: 400, duePeriod: '2026-05', postedBeforeMayRun: false, contractCoverageThroughJune: true },
    actual: setupReadback,
    result: 'PASS',
  })
  process.stdout.write('PASS G-88 DERIVED setup: E-3 continuity through June and P-6 JOD 400 May instalment established.\n')
} finally {
  for (const context of contexts.values()) await closeContext(context)
  await browser.close()
}
