import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { b1, e3, a5, t4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvb_amco_g43' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-43 retest requires the guarded AMCO delta-1 clone on ports 3742/4942.')
}

const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g43-amco-${name}`, config }).result.trim()
const asJson = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type SourceContract = { alias: string; person_id: string; contract_id: string; pay_rate: string; effective_from: string }
type ContractState = {
  contractId: string
  personId: string
  alias: string | null
  payRate: string
  effectiveFrom: string
  effectiveTo: string | null
  workPackageId: string | null
  gradeId: string | null
  titleName: string
  july1Records: number
  july1Seconds: number
}

const worktreeRoot = path.resolve(config.runDir, '../../../../../')
const originalRun = path.join(worktreeRoot, 'qa/coverage/2026-07/amco/runs/2026-10-11-run-01/data/contracts.json')
const sourceRows = (JSON.parse(readFileSync(originalRun, 'utf8')) as { rows: SourceContract[] }).rows
const sourceById = new Map(sourceRows.map((row) => [row.contract_id, row]))
const contractIds = sourceRows.map((row) => q(row.contract_id)).join(',')
const contracts = asJson<ContractState[]>(read(`
  SELECT coalesce(json_agg(to_jsonb(x) ORDER BY x.alias), '[]'::json)::text
  FROM (
    SELECT ec.id AS "contractId", ec.person_id AS "personId", p.master_job_number::text AS alias,
           ec.pay_rate::text AS "payRate", ec.effective_from::text AS "effectiveFrom",
           ec.effective_to::text AS "effectiveTo", ec.work_package_id AS "workPackageId",
           ec.grade_id AS "gradeId", jt.name_ar AS "titleName",
           (SELECT count(*) FROM attendance_record ar WHERE ar.employment_contract_id = ec.id
             AND ar.entry_date = DATE '2026-07-01' AND NOT ar.voided_by_reattribution) AS "july1Records",
           (SELECT coalesce(sum(ar.payable_seconds), 0) FROM attendance_record ar WHERE ar.employment_contract_id = ec.id
             AND ar.entry_date = DATE '2026-07-01' AND NOT ar.voided_by_reattribution) AS "july1Seconds"
    FROM employment_contract ec
    JOIN person p ON p.id = ec.person_id
    JOIN job_title jt ON jt.id = ec.job_title_id
    WHERE ec.id IN (${contractIds})
  ) x
`, 'original-contracts-before-correction'))

const affected = contracts
  .filter((row) => row.effectiveFrom === '2026-07-01' && row.july1Records > 0)
  .map((row) => ({ ...row, source: sourceById.get(row.contractId)! }))
  .sort((a, b) => a.source.alias.localeCompare(b.source.alias, undefined, { numeric: true }))
const affectedHours = affected.reduce((total, row) => total + row.july1Seconds, 0) / 3600
if (affected.length !== 42 || affectedHours !== 417) {
  throw new Error(`G-43 fixture differs from run-01 delta-3 oracle: ${affected.length} affected contracts / ${affectedHours} hours.`)
}

const packageRaw = read(`
  SELECT json_build_object('id', wp.id, 'name', wp.name, 'validFrom', wp.valid_from::text, 'validTo', wp.valid_to::text)::text
  FROM work_package wp
  WHERE wp.status = 'active' AND wp.valid_from = DATE '2026-07-01' AND wp.valid_to = DATE '2026-08-01'
  ORDER BY wp.created_at DESC, wp.id DESC LIMIT 1
`, 'active-package')
const workPackage = asJson<{ id: string; name: string; validFrom: string; validTo: string }>(packageRaw)
if (!workPackage?.id || !workPackage.name) throw new Error('The AMCO July work package must exist before the correction retest.')

const baselineBilling = asJson<Array<{ id: string; status: string; records: number; linesByHourClass: Record<string, number> }>>(read(`
  SELECT coalesce(json_agg(json_build_object('id', r.id, 'status', r.status,
      'records', (r.counts->>'records')::int, 'linesByHourClass', r.counts->'lines_by_hour_class')
      ORDER BY r.started_at, r.id), '[]'::json)::text
  FROM billing_run r
  WHERE trim(r.period::text) = '2026-07' AND r.scope_kind = 'commercial_contract'
`, 'billing-before-correction'))
const baseline = baselineBilling[0]
if (!baseline || baseline.records !== 1223) throw new Error('The AMCO July baseline B-1 run must contain the original 1,223 candidates.')

const baselineRates = asJson<Array<{ rate: string }>>(read(`
  SELECT coalesce(json_agg(json_build_object('rate', ec.pay_rate::text) ORDER BY ec.id), '[]'::json)::text
  FROM employment_contract ec WHERE ec.id IN (${affected.map((row) => q(row.contractId)).join(',')})
`, 'rates-before-correction'))
const distinctRates = [...new Set(baselineRates.map((row) => row.rate))]
if (distinctRates.length !== 1 || distinctRates[0] !== '300.0000') {
  throw new Error(`G-43 AMCO rate convention changed unexpectedly: ${distinctRates.join(', ')}`)
}

const titleForGrade = affected.find((row) => row.source.alias === 'A01')?.titleName
if (!titleForGrade) throw new Error('A01 must be one of the July 1 out-of-scope rows for the first-day correction proof.')
const gradeExists = Number(read(`
  SELECT count(*) FROM grade g JOIN job_title jt ON jt.id = g.job_title_id
  WHERE jt.name_ar = ${q(titleForGrade)} AND g.code = 'A' AND g.archived_at IS NULL
`, 'grade-a-before'))

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const billingContext = await createContext(browser, { config, userId: 'U-104' })
const t4Context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Array<{ alias: string; status: number | string }> = []
let gradeCreation: unknown = null
let firstDayForm: unknown = null
let firstDayFormSummary: Record<string, unknown> | null = null
let firstCorrectionReadback: unknown = null
let t4Result: unknown = null
let billingAction: unknown = null
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const admin = await loginAs(adminContext, 'U-152', config)
  const billing = await loginAs(billingContext, 'U-104', config)
  const t4Page = await loginAs(t4Context, 'U-140', config)

  if (!gradeExists) {
    const created = await a5.createGrade(admin, { titleName: titleForGrade, code: 'A', nameAr: 'الدرجة أ' }, {
      config, evidence: 'shot', evidenceKey: 'g43-a5-first-day-grade-setup',
    })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-5 createGrade returned HTTP ${created.status}.`)
    gradeCreation = { status: created.status, title: titleForGrade, code: 'A' }
  } else {
    gradeCreation = { status: 'already_present', title: titleForGrade, code: 'A' }
  }

  const first = affected[0]!
  firstDayForm = await e3.inspectFirstDayCorrectionMode(hr, {
    person: first.source.alias, personId: first.personId, contract: first.contractId,
    originalStart: '2026-07-01', asOf: '2026-07-01',
  }, { config, evidence: 'shot', evidenceKey: 'g43-e3-first-day-form-controls' })
  const form = firstDayForm as { correctionChecked?: boolean; effectiveFrom?: string; payRateVisible?: boolean; workPackageVisible?: boolean; gradeVisible?: boolean }
  if (!form.correctionChecked || form.effectiveFrom !== '2026-07-01' || !form.payRateVisible || !form.workPackageVisible || !form.gradeVisible) {
    throw new Error(`E-3 first-day form did not expose the expected rate/package/grade controls: ${JSON.stringify(firstDayForm)}`)
  }
  firstDayFormSummary = {
    personAlias: first.source.alias,
    correctionChecked: form.correctionChecked,
    effectiveFrom: form.effectiveFrom,
    payRateVisible: form.payRateVisible,
    workPackageVisible: form.workPackageVisible,
    gradeVisible: form.gradeVisible,
  }

  for (const [index, row] of affected.entries()) {
    if (row.workPackageId === workPackage.id) {
      outcomes.push({ alias: row.source.alias, status: 'already_corrected_in_prior_browser_actions' })
      continue
    }
    const result = await e3.amendContract(hr, {
      person: row.source.alias,
      personId: row.personId,
      contract: row.contractId,
      newRate: row.payRate,
      effectiveFrom: '2026-07-01',
      reason: 'تصحيح من بداية العقد: إسناد حزمة العمل والدرجة من 01/07/2026 مع إبقاء الأجر القائم دون تغيير.',
      asOf: '2026-07-01',
      workPackage: workPackage.name,
      ...(row.source.alias === 'A01' ? { grade: 'A' } : {}),
      correctionFromStart: true,
    }, index === 0
      ? { config, evidence: 'full', evidenceKey: 'g43-e3-a01-first-day-package-grade' }
      : { config, evidence: 'none' })
    if (result.status < 200 || result.status >= 300) throw new Error(`E-3 correction returned HTTP ${result.status} for ${row.source.alias}.`)
    outcomes.push({ alias: row.source.alias, status: result.status })
    process.stdout.write(`E-3 first-day correction ${row.source.alias} ${index + 1}/${affected.length}: HTTP ${result.status}\n`)

    if (index === 0) {
      const firstRead = read(`
        SELECT json_build_object('effectiveFrom', ec.effective_from::text, 'effectiveTo', ec.effective_to::text,
          'payRate', ec.pay_rate::text, 'hasWorkPackage', ec.work_package_id IS NOT NULL,
          'hasGrade', ec.grade_id IS NOT NULL, 'packageName', wp.name,
          'july1Records', (SELECT count(*) FROM attendance_record ar WHERE ar.employment_contract_id = ec.id
            AND ar.entry_date = DATE '2026-07-01' AND NOT ar.voided_by_reattribution))::text
        FROM employment_contract ec LEFT JOIN work_package wp ON wp.id = ec.work_package_id
        WHERE ec.id = ${q(row.contractId)} AND ec.person_id = ${q(row.personId)}
      `, 'first-correction-readback')
      firstCorrectionReadback = asJson(firstRead)
      const check = firstCorrectionReadback as { effectiveFrom?: string; payRate?: string; hasWorkPackage?: boolean; hasGrade?: boolean; packageName?: string }
      if (check.effectiveFrom !== '2026-07-01' || check.payRate !== row.payRate || !check.hasWorkPackage || !check.hasGrade || check.packageName !== workPackage.name) {
        throw new Error(`A01 first-day correction read-back did not match the selected values: ${firstRead}`)
      }
    }
  }

  const correctionsReadback = read(`
    WITH affected_contracts AS (
      SELECT ec.id, ec.work_package_id, ec.grade_id, ec.effective_from, ec.effective_to, ec.pay_rate,
             ar.id AS attendance_record_id, ar.payable_seconds
      FROM employment_contract ec
      JOIN attendance_record ar ON ar.employment_contract_id = ec.id
      WHERE ec.effective_from = DATE '2026-07-01'
        AND ar.entry_date = DATE '2026-07-01' AND NOT ar.voided_by_reattribution
    )
    SELECT json_build_object(
      'affectedContractCount', count(DISTINCT id),
      'affectedContractsWithPackage', count(DISTINCT id) FILTER (WHERE work_package_id = ${q(workPackage.id)}),
      'affectedContractsWithGrade', count(DISTINCT id) FILTER (WHERE grade_id IS NOT NULL),
      'july1RecordCount', count(DISTINCT attendance_record_id),
      'july1PayableHours', sum(payable_seconds) / 3600.0,
      'july1UnlinkedRecords', count(DISTINCT attendance_record_id) FILTER (WHERE work_package_id IS NULL),
      'allJulyRecords', (SELECT count(*) FROM attendance_record ar WHERE ar.entry_date >= DATE '2026-07-01'
         AND ar.entry_date < DATE '2026-08-01' AND NOT ar.voided_by_reattribution),
      'allJulyRecordsResolvedToPackage', (SELECT count(*) FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
         WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
           AND NOT ar.voided_by_reattribution AND COALESCE(ar.work_package_id, ec.work_package_id) = ${q(workPackage.id)})
    )::text
    FROM affected_contracts
  `, 'all-correction-and-scope-readback')
  const correctionSummary = asJson<{
    affectedContractCount: number; affectedContractsWithPackage: number; affectedContractsWithGrade: number
    july1RecordCount: number; july1PayableHours: number; july1UnlinkedRecords: number
    allJulyRecords: number; allJulyRecordsResolvedToPackage: number
  }>(correctionsReadback)
  if (correctionSummary.affectedContractCount !== 42 || correctionSummary.affectedContractsWithPackage !== 42
    || correctionSummary.july1RecordCount !== 42 || correctionSummary.july1PayableHours !== 417
    || correctionSummary.july1UnlinkedRecords !== 0 || correctionSummary.allJulyRecords !== 1265
    || correctionSummary.allJulyRecordsResolvedToPackage !== 1265) {
    throw new Error(`G-43 corrected contract/attendance scope did not match the 42-row, 417-hour oracle: ${correctionsReadback}`)
  }

  if (!first.alias) throw new Error('A01 has no T-4 person search key.')
  const t4Month = await t4.readEmployeeMonth(t4Page, { alias: first.alias, month: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'g43-t4-a01-july-after-correction',
  })
  t4Result = { alias: 'A01', masterJobNumberPresent: Boolean(first.alias), visibleTotals: t4Month.visibleTotals, totals: t4Month.totals, rowCount: t4Month.rows.length }

  const completedAfterCorrection = Number(read(`
    SELECT count(*) FROM billing_run r
    WHERE trim(r.period::text) = '2026-07' AND r.scope_kind = 'commercial_contract'
      AND (r.counts->>'records')::int = 1265 AND r.status = 'complete'
  `, 'completed-post-correction-billing-run-count'))
  if (completedAfterCorrection === 0) {
    billingAction = await b1.runBilling(billing, { contract: 'AMCO-2026-07', period: '2026-07' }, {
      config, evidence: 'full', evidenceKey: 'g43-b1-july-after-first-day-correction',
    })
  } else {
    billingAction = { status: 'already_completed', runCount: completedAfterCorrection }
  }
  const billingSummary = billingAction as { response?: Record<string, unknown>; approval_incomplete?: number; summary?: string }
  const latestReadback = asJson<Record<string, unknown>>(read(`
    WITH latest AS (
      SELECT r.* FROM billing_run r
      WHERE trim(r.period::text) = '2026-07' AND r.scope_kind = 'commercial_contract'
      ORDER BY r.started_at DESC, r.id DESC LIMIT 1
    )
    SELECT json_build_object(
      'runId', latest.id, 'status', latest.status, 'counts', latest.counts,
      'lineCount', count(bl.id),
      'candidateRecords', count(DISTINCT bl.attendance_record_id),
      'regularHours', coalesce(sum(bl.quantity_seconds) FILTER (WHERE bl.hour_class = 'regular'), 0) / 3600.0,
      'overtimeHours', coalesce(sum(bl.quantity_seconds) FILTER (WHERE bl.hour_class = 'overtime'), 0) / 3600.0,
      'overtimeHolidayHours', coalesce(sum(bl.quantity_seconds) FILTER (WHERE bl.hour_class = 'overtime_holiday'), 0) / 3600.0
    )::text
    FROM latest LEFT JOIN billing_line bl ON bl.run_id = latest.id
    GROUP BY latest.id, latest.status, latest.counts
  `, 'billing-after-correction'))
  const run = latestReadback as { status?: string; counts?: { records?: number }; lineCount?: number; candidateRecords?: number; regularHours?: number; overtimeHours?: number; overtimeHolidayHours?: number }
  if (run.status !== 'complete' || Number(run.counts?.records) !== 1265 || run.candidateRecords !== 1265
    || run.regularHours !== 8655.5 || run.overtimeHours !== 2071 || run.overtimeHolidayHours !== 1759) {
    throw new Error(`G-43 B-1 billing read-back did not reach the run-01 delta-3 oracle: ${JSON.stringify(latestReadback)}`)
  }

  const baselineReadback = asJson<{
    runId: string; status: string; candidateRecords: number; regularHours: number; overtimeHours: number; overtimeHolidayHours: number
  }>(read(`
    SELECT json_build_object(
      'runId', r.id, 'status', r.status, 'candidateRecords', count(DISTINCT bl.attendance_record_id),
      'regularHours', coalesce(sum(bl.quantity_seconds) FILTER (WHERE bl.hour_class = 'regular'), 0) / 3600.0,
      'overtimeHours', coalesce(sum(bl.quantity_seconds) FILTER (WHERE bl.hour_class = 'overtime'), 0) / 3600.0,
      'overtimeHolidayHours', coalesce(sum(bl.quantity_seconds) FILTER (WHERE bl.hour_class = 'overtime_holiday'), 0) / 3600.0
    )::text
    FROM billing_run r LEFT JOIN billing_line bl ON bl.run_id = r.id
    WHERE r.id = ${q(baseline.id)}
    GROUP BY r.id, r.status
  `, 'baseline-billing-quantity-readback'))
  if (!['complete', 'void'].includes(baselineReadback.status) || baselineReadback.candidateRecords !== 1223
    || baselineReadback.regularHours !== 8319.5 || baselineReadback.overtimeHours !== 1990
    || baselineReadback.overtimeHolidayHours !== 1759) {
    throw new Error(`G-43 baseline B-1 read-back did not match run-01 delta-3: ${JSON.stringify(baselineReadback)}`)
  }
  const billingDelta = {
    candidateRecords: Number(run.candidateRecords) - baselineReadback.candidateRecords,
    regularHours: Number(run.regularHours) - baselineReadback.regularHours,
    overtimeHours: Number(run.overtimeHours) - baselineReadback.overtimeHours,
    overtimeHolidayHours: Number(run.overtimeHolidayHours) - baselineReadback.overtimeHolidayHours,
  }
  if (billingDelta.candidateRecords !== 42 || billingDelta.regularHours !== 336
    || billingDelta.overtimeHours !== 81 || billingDelta.overtimeHolidayHours !== 0) {
    throw new Error(`G-43 B-1 delta did not match the 42-record / 336 regular / 81 overtime oracle: ${JSON.stringify(billingDelta)}`)
  }

  const output = {
    database: config.expectedDb,
    sourceSnapshot: 'tajwal_qa_amco_202607_r2_snap_computed',
    migrationHead: 1290,
    actor: 'U-133 / HR',
    reason: 'تصحيح من بداية العقد: إسناد حزمة العمل والدرجة من 01/07/2026 مع إبقاء الأجر القائم دون تغيير.',
    correctionFromStart: { effectiveFrom: '2026-07-01', correctedContracts: outcomes.length, firstDayForm: firstDayFormSummary, firstCorrectionReadback, outcomes },
    gradeSetup: gradeCreation,
    package: { name: workPackage.name, validFrom: workPackage.validFrom, validTo: workPackage.validTo },
    fixtureOracle: { affectedContracts: affected.length, july1Records: 42, july1Hours: affectedHours, rate: '300.0000', baselineBillingRun: baseline },
    correctionScope: correctionSummary,
    t4: t4Result,
    billingAction: { approvalIncomplete: billingSummary.approval_incomplete, summary: billingSummary.summary },
    baselineBillingReadback: baselineReadback,
    billingReadback: latestReadback,
    billingDelta,
    expectedAfter: { candidates: 1265, regularHours: 8655.5, overtimeHours: 2071, overtimeHolidayHours: 1759 },
  }
  save('g43-amco-first-day-correction-billing', output)
  process.stdout.write(`PASS G-43 first-day corrections ${JSON.stringify({ corrected: outcomes.length, t4: t4Result, billingReadback: latestReadback })}\n`)
} finally {
  await closeContext(t4Context)
  await closeContext(billingContext)
  await closeContext(adminContext)
  await closeContext(hrContext)
  await browser.close()
}
