import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const expectedDb = 'tajwal_qa_cem05_202605'
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== expectedDb || config.apiPort !== 3600 || config.appPort !== 4773) throw new Error('CEM05 world readback requires the guarded main database and ports 3600/4773.')
const runDir = config.runDir
const readJson = <T>(file: string) => JSON.parse(readFileSync(path.join(runDir, 'data', file), 'utf8')) as T
const setup = readJson<any>('world-setup-readback.json')
const payroll = readJson<any>('stage1-cementra-payroll-setup-readback.json')
const hireDates = readJson<any>('stage1-cem05-e2-hire-dates.json')
const rules = readJson<any>('stage1-cem05-site-rules.json')
const advances = readJson<any>('stage1-e9-cem05-advances.json')
const allowances = readJson<any>('stage1-cem05-allowances-readback.json')
const adjustments = readJson<any>('stage1-cem05-adjustments.json')
const device = readJson<any>('stage1-cem05-device-readback.json')
const badges = readJson<any>('stage1-cem05-badge-mappings.json')
const ssBounds = readJson<any>('stage1-p8-cem05-ss-wage-bound.json')
const tax = readJson<any>('stage1-cem05-workaround-tax-brackets.json')
const referencePath = path.resolve(runDir, '../../reference/employees.json')
const reference = JSON.parse(readFileSync(referencePath, 'utf8')) as { employee_count: number; employees: any[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string; personId: string }>
const sourceByAlias = new Map(reference.employees.map((row) => [row.alias, row]))
const registeredByAlias = new Map(registered.map((row) => [row.alias, row]))
const contractResults = new Map(payroll.contractResults.map((row: any) => [row.alias, row]))
const ssResults = new Map(payroll.ss.readback.map((row: any) => [row.alias, row]))
const assignments = new Map(payroll.rosterAssignments.map((row: any) => [row.alias, row]))
const allowanceByContract = new Map<string, any[]>()
for (const row of allowances.readback as any[]) {
  const list = allowanceByContract.get(row.contractId) ?? []
  list.push(row)
  allowanceByContract.set(row.contractId, list)
}
const hireByAlias = new Map((hireDates.results as any[]).map((row) => [row.alias, row]))
const advanceByAlias = new Map<string, any[]>()
for (const row of advances.advance_plans as any[]) {
  const list = advanceByAlias.get(row.alias) ?? []
  list.push(row)
  advanceByAlias.set(row.alias, list)
}
const adjustmentByAlias = new Map((adjustments.requested as any[]).map((row) => [row.alias, row]))
const badgeByAlias = new Map((badges.mappings as any[]).map((row) => [row.alias, row]))
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`
const personIds = registered.map((row) => sqlText(row.personId)).join(',')
const badgeValues = (badges.mappings as any[]).map((row) => sqlText(row.rawBadge)).join(',')
const batchLabel = advances.batch.label
const deviceSerial = device.device.serial
const siteId = device.device.siteId
const siteDepartment = JSON.parse(readonlyQuery(`
  SELECT json_build_object('siteId',s.id,'departmentId',d.id)::text
  FROM site s JOIN department d ON d.site_id=s.id JOIN client c ON c.id=s.client_id
  WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الراجحي' AND d.name_ar='الراجحي'
`, { name: 'cem05-final-world-site-department-identity', config }).result.trim()) as { siteId: string; departmentId: string }
if (!siteDepartment?.siteId || !siteDepartment?.departmentId || siteDepartment.siteId !== siteId) throw new Error('CEM05 final DB identity does not match the Cementra site/device scope.')
const deptId = siteDepartment.departmentId

const dbReadbackRaw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'counts',json_build_object(
      'people',(SELECT count(*) FROM person p WHERE p.id IN (${personIds}) AND p.archived_at IS NULL),
      'contracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id IN (${personIds}) AND ec.site_id='${siteId}' AND ec.department_id='${deptId}' AND ec.effective_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND ec.status='active'),
      'primaryContracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id IN (${personIds}) AND ec.site_id='${siteId}' AND ec.department_id='${deptId}' AND ec.effective_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND ec.status='active' AND ec.is_primary),
      'patternAssignments',(SELECT count(*) FROM pattern_assignment pa JOIN employment_contract ec ON ec.id=pa.employment_contract_id WHERE ec.person_id IN (${personIds}) AND pa.valid_from=ec.effective_from AND pa.valid_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND ec.status='active'),
      'contractAllowances',(SELECT count(*) FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id WHERE ec.person_id IN (${personIds}) AND ec.site_id='${siteId}' AND ec.department_id='${deptId}'),
      'ssEnrolled',(SELECT count(*) FROM person p WHERE p.id IN (${personIds}) AND p.ss_enrolled IS TRUE),
      'ssNotEnrolled',(SELECT count(*) FROM person p WHERE p.id IN (${personIds}) AND p.ss_enrolled IS FALSE),
      'postedAdvancePlans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batchLabel}' AND p.kind='advance_plan' AND p.status='posted'),
      'postedHireDatePlans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batchLabel}' AND p.kind='hire_date' AND p.status='posted'),
      'devices',(SELECT count(*) FROM device WHERE serial='${deviceSerial}' AND retired_at IS NULL),
      'siteBadges',(SELECT count(*) FROM person_identifier pi WHERE pi.kind='client_badge' AND pi.scope_site_id='${siteId}' AND pi.value IN (${badgeValues})),
      'mayPeriods',(SELECT count(*) FROM accounting_period WHERE year_month='2026-05'),
      'mayPayrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),
      'mayPayslips',(SELECT count(*) FROM payslip WHERE period_ref='2026-05'),
      'maySettlementComponents',(SELECT count(*) FROM payslip_line pl JOIN payslip p ON p.id=pl.payslip_id WHERE p.period_ref='2026-05' AND pl.line_type='settlement_component')
    ),
    'people',(SELECT COALESCE(json_agg(json_build_object(
      'personId',p.id,'jobNumber',p.master_job_number,'hireDate',p.hire_date::text,
      'ssEnrolled',p.ss_enrolled,'registeredWage',p.ss_registered_wage::text,'ssEnrolledFrom',p.ss_enrolled_from::text,
      'contracts',(SELECT COALESCE(json_agg(json_build_object(
        'contractId',ec.id,'jobTitle',jt.name_ar,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,
        'payRateKind',ec.pay_rate_kind,'isPrimary',ec.is_primary,'effectiveFrom',ec.effective_from::text,
        'status',ec.status,'siteId',ec.site_id,'departmentId',ec.department_id,'workPackageId',ec.work_package_id,
        'allowances',(SELECT COALESCE(json_agg(json_build_object('scope',ca.scope,'amount',ca.amount::text,'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text,'note',ca.note) ORDER BY ca.scope),'[]'::json) FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id),
        'patternAssignments',(SELECT COALESCE(json_agg(json_build_object('assignmentId',pa.id,'pattern',rp.code,'patternId',rp.id,'validFrom',pa.valid_from::text,'validTo',pa.valid_to::text) ORDER BY pa.valid_from),'[]'::json) FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.employment_contract_id=ec.id AND pa.valid_from=ec.effective_from)
      ) ORDER BY ec.created_at),'[]'::json)
       FROM employment_contract ec JOIN job_title jt ON jt.id=ec.job_title_id
       WHERE ec.person_id=p.id AND ec.site_id='${siteId}' AND ec.department_id='${deptId}' AND ec.effective_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31' AND ec.status='active')
    ) ORDER BY p.master_job_number),'[]'::json) FROM person p WHERE p.id IN (${personIds}) AND p.archived_at IS NULL)
  )::text
`, { name: 'cem05-final-world-database-readback', config }).result.trim()
const dbReadback = JSON.parse(dbReadbackRaw) as { database: string; counts: Record<string, number>; people: any[] }
if (dbReadback.database !== expectedDb || dbReadback.people.length !== 60
  || Number(dbReadback.counts.people) !== 60 || Number(dbReadback.counts.contracts) !== 60 || Number(dbReadback.counts.primaryContracts) !== 60
  || Number(dbReadback.counts.patternAssignments) !== 60 || Number(dbReadback.counts.contractAllowances) !== 8
  || Number(dbReadback.counts.ssEnrolled) !== 34 || Number(dbReadback.counts.ssNotEnrolled) !== 26
  || Number(dbReadback.counts.postedAdvancePlans) !== 29 || Number(dbReadback.counts.postedHireDatePlans) !== 28
  || Number(dbReadback.counts.devices) !== 1 || Number(dbReadback.counts.siteBadges) !== 60) {
  throw new Error(`CEM05 final DB world counts differ from the pre-import plan: ${JSON.stringify(dbReadback.counts)}`)
}

const people = dbReadback.people.map((dbPerson) => {
  const entry = registered.find((row) => row.personId === dbPerson.personId)
  if (!entry) throw new Error(`CEM05 final DB person ${dbPerson.personId} is not in the registered alias map.`)
  const source = sourceByAlias.get(entry.alias)
  const contract = contractResults.get(entry.alias) as any
  const ss = ssResults.get(entry.alias) as any
  const assignment = assignments.get(entry.alias) as any
  if (!source || !contract || !ss || !assignment || dbPerson.contracts.length !== 1 || dbPerson.contracts[0].contractId !== contract.contractId) {
    throw new Error(`CEM05 final per-person readback is incomplete or not one-contract for ${entry.alias}.`)
  }
  const actualContract = dbPerson.contracts[0]
  const expectedEnrolled = source.money_inputs.BK.value === '21.75'
  if (actualContract.jobTitle !== source.job_title.value || actualContract.attendanceType !== source.attendance_type.value
    || actualContract.effectiveFrom !== contract.contractStart || actualContract.payRate !== contract.payRate
    || actualContract.patternAssignments.length !== 1 || actualContract.patternAssignments[0].pattern !== `CEM05-${source.pattern_code.value}-MAY2026`
    || dbPerson.ssEnrolled !== expectedEnrolled || Number(dbPerson.registeredWage) !== (expectedEnrolled ? 290 : 0)) {
    throw new Error(`CEM05 final contract/rule input readback differs from the source for ${entry.alias}.`)
  }
  const hireDatePlan = hireByAlias.get(entry.alias) as any
  const requestedAdjustment = adjustmentByAlias.get(entry.alias) as any
  const requestedSick = entry.alias === 'M33' ? {
    hours: source.money_inputs.BF.value,
    datesFromEvidence: source.sick_records,
    entered: false,
    reason: 'employees.json has sick_records=[]; leave dates cannot be determined, so the approved sick leave was skipped under ruling 13.',
  } : null
  return {
    alias: entry.alias,
    jobNumber: entry.jobNumber,
    personId: entry.personId,
    source: { salaryRow: source.salary_row, attendanceRow: source.attendance_row, jobTitle: source.job_title.value, attendanceType: source.attendance_type.value, patternCode: source.pattern_code.value },
    salaryMoneyInputs: source.money_inputs,
    contract: {
      contractId: actualContract.contractId,
      jobTitle: actualContract.jobTitle,
      attendanceType: actualContract.attendanceType,
      payRate: actualContract.payRate,
      payRateKind: actualContract.payRateKind,
      payRateInterpretation: contract.e3Unit,
      payRateSource: contract.payrollRateSource,
      isPrimary: actualContract.isPrimary,
      workPackageId: actualContract.workPackageId,
      startDate: actualContract.effectiveFrom,
      endDate: null,
      hireDate: dbPerson.hireDate,
      hireDateOverride: hireDatePlan ? { requested: hireDatePlan.requested, reason: hireDatePlan.reason, saved: hireDatePlan.saved, path: 'E-2 / setHireDate' } : null,
      allowances: actualContract.allowances,
      patternAssignments: actualContract.patternAssignments,
    },
    socialSecurity: { enrolled: dbPerson.ssEnrolled, registeredWage: dbPerson.registeredWage, enrolledFrom: dbPerson.ssEnrolledFrom, sourceReadback: ss },
    advances: advanceByAlias.get(entry.alias) ?? [],
    adjustment: requestedAdjustment ? { ...requestedAdjustment, enteredBeforeP2: false, disposition: 'environment: P-7 has no settlement categories or May period in this p0 world; leave for delta 3.' } : null,
    requestedSickLeave: requestedSick,
    deviceBadge: badgeByAlias.get(entry.alias),
  }
})
if (people.length !== 60 || people.some((person) => !person.contract.isPrimary || person.contract.workPackageId !== null || person.contract.endDate !== null || person.contract.patternAssignments.length !== 1)) {
  throw new Error('CEM05 final per-person world violated the one-primary-contract, no-work-package, no-end-date or one-pattern rules.')
}

const monthlySample = rules.sampleContractsResolved.find((row: any) => row.attendanceType === 'شهري')
const dailySample = rules.sampleContractsResolved.find((row: any) => row.attendanceType === 'يوميات')
if (!monthlySample || !dailySample) throw new Error('CEM05 final resolved rule readback is missing one attendance type.')
const output = {
  schemaVersion: 1,
  stage: 'delta 1 / pre-import world',
  database: expectedDb,
  generatedAt: new Date().toISOString(),
  scope: {
    client: 'شركة سمنترا (Cementra)', site: 'سمنترا — الراجحي', department: 'الراجحي',
    billing: 'Payroll only; no work package, A-4 sale rate or invoice evidence; A-8 client billing recognition is false.',
    personCount: 60, contractCount: 60, contractsPerPerson: 1, excluded: { alias: 'M61', reason: 'OR-01: row 88 duplicates M20 name, has no rate/pattern/hours and is outside workbook totals.' },
    conventions: ['SITE-INPUT', 'EMPLOYMENT-DATES', 'SS-LIST-MAY', 'ADV', 'OR-01', 'OR-09', 'OR-10'],
  },
  finalDatabaseReadback: dbReadback,
  siteDepartment,
  organization: setup.organizationReadback,
  rolesAndActors: setup.scopes,
  createdByRoles: {
    clientSiteDepartmentTitlesAndApprovalChain: setup.actor,
    onboarding: 'U-121 / site supervisor prepared E-7; U-133 / HR approved and activated onboarding.',
    contractsSsHolidays: payroll.actors.contractsAndSs,
    shiftsPatternsAssignments: payroll.actors.shiftsCyclesAssignments,
    socialSecurityBounds: ssBounds.actor,
    payrollRuleProfile: rules.actors,
    advances: advances.actorFlow,
    allowances: allowances.actor,
    adjustmentAttempt: adjustments.actor,
    device: device.actor,
    badgeMappings: badges.actor,
    taxWorkaround: tax.applied_by,
  },
  approvalChain: setup.approvalChain,
  representative: setup.representative,
  persons: people,
  shifts: payroll.shifts,
  cyclesAndPatterns: payroll.cyclesAndPatterns,
  patternAssignments: payroll.rosterAssignments,
  holidays: payroll.publicHolidays,
  ruleProfile: {
    profile: rules.siteProfile,
    scope: rules.scope,
    activation: rules.completenessDryRunPreviewActivation,
    activeRuleSet: rules.activeRuleSet,
    requestedRules: rules.rules,
    resolvedMonthlyPerson: monthlySample,
    resolvedDailyPerson: dailySample,
    limitations: {
      monthlyDivisor: '290 / (8 × 31) = 290/248 JOD/hour is expressed by the monthly salary plus denominator_hours_per_day=8 and May 31-day period; there is no literal 248 field.',
      dailyRate: 'E-3 accepts daily JOD/day: 9 JOD per 8-hour day; A-10 daily_wage uses fixed_site_rate=9 and day_divisor=8 for 1.125 JOD/hour.',
      weeklyRest: 'Monthly BR-6a weighted proration is set with nominal 8 hours and min_qualifying_days=3.',
      holidayAllowance: 'Monthly source roster_hours_of_day, continuity=true, denial_cutoff=3; daily disabled.',
      allowanceProration: rules.allowanceProrationFinding,
      dailyPublicHoliday: 'K patterns request every-day work with no PH days, but the global legal-entity calendar overlays May 25–30 as PH on six K dates; the resolved K PH multiplier is disabled, so the UI offers no 1.5 PH premium.',
      ssArrayParameter: 'A-10 renders counted_entitled_states as a plain text input; submitting [] as text is rejected. The inherited empty array was retained. Same A-10 scalar-array editor issue as G-40.',
      dryRun: 'Completeness: cohortCount=60, errorCount=0, warningCount=0. Dry run status=complete, row_count=38, changed_subjects=38, skipped_kinds=25; skipped subjects cite pay_model.daily_wage reading contract rate while the cohort form cannot price it. Activation preview allowed and the profile was activated.',
      gapIds: ['G-40'],
    },
  },
  socialSecurity: { cohort: payroll.ss.convention, readbackCounts: { enrolled: 34, notEnrolled: 26 }, wageBounds: ssBounds.readback },
  advances: { batch: advances.batch, plans: advances.advance_plans, hireDatePlans: advances.hire_date_plans, controlTotals: advances.controls, convention: advances.convention },
  adjustmentAttempt: adjustments,
  leave: { requestedM33SickLeave: people.find((person) => person.alias === 'M33')?.requestedSickLeave, decision: 'Not entered: no sick dates exist in the supplied sick evidence.' },
  tax: tax,
  device: device,
  badgeMappings: badges,
  import: { performed: false, stopPoint: 'Before import; snapshot _snap_world taken from the verified pre-import DB.' },
  sources: { employeeInputs: 'qa/coverage/2026-05/cementra/reference/employees.json', badgeManifest: 'qa/coverage/2026-05/cementra/punches/manifest.json' },
}
const outputPath = path.join(runDir, 'system', 'world.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`CEM05 WORLD READBACK PASS ${JSON.stringify({ database: expectedDb, people: people.length, contracts: dbReadback.counts.contracts, monthlyResolved: monthlySample.alias, dailyResolved: dailySample.alias, ssEnrolled: dbReadback.counts.ssEnrolled, advances: advances.advance_plans.length, allowances: dbReadback.counts.contractAllowances, badges: badges.mappings.length, output: 'system/world.json' })}\n`)
