import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3, p2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_maint05_settled') {
  throw new HarnessError('CONFIGURATION', 'G-82 primary verification requires the guarded Maint May clone with an open payroll period.')
}

const target = { alias: 'N16', jobNumber: '90015' }
const month = '2026-05'
const department = 'Maintenance'
const hrActor = 'QA-MAINT05-HR'
const payrollActor = 'QA-MAINT05-PAYROLL'
const outputDir = path.join(config.runDir, 'data')
const screenshotDir = path.join(config.runDir, 'screenshots')
mkdirSync(outputDir, { recursive: true, mode: 0o700 })
mkdirSync(screenshotDir, { recursive: true, mode: 0o700 })

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrActor })
const payrollContext = await createContext(browser, { config, userId: payrollActor })
let beforeRun: { id: string; sequence: number; status: string } | null = null
let afterRun: { id: string; sequence: number; status: string } | null = null
let actionError: string | null = null
let actionOutcome: Record<string, unknown> | null = null

try {
  const hr = await loginAs(hrContext, hrActor, config)
  const payroll = await loginAs(payrollContext, payrollActor, config)
  try {
    actionOutcome = await step(payroll, {
      name: 'G-82 Maint allowance void from its start date',
      actor: 'QA-MAINT05-HR for E-3; QA-MAINT05-PAYROLL for P-2',
      screen: 'E-3 → P-2',
      action: 'Create the known mis-keyed N16 personal allowance through E-3, verify the May line, void it with reason, and recompute.',
      expected: 'The 100 JOD personal row is audited as voided, its May payslip component disappears, and the existing approval route remains completed.',
    }, async () => {
      const contractRead = await e3.readContracts(hr, { person: target.jobNumber, asOf: '2026-05-01' }, { config })
      const contracts = contractRead.contracts.filter((row) => row.id)
      if (contracts.length !== 1) throw new HarnessError('CONFIGURATION', `G-82 expected one N16 contract row and found ${contracts.length}.`)
      const contractId = contracts[0]!.id
      let allowanceRead = await e3.readAllowances(hr, { person: target.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
      let personal = allowanceRead.allowances.filter((row) => row.scope.includes('شخصي') && Number(row.amount.replaceAll(',', '')) === 100)
      if (personal.length === 0) {
        await e3.addAllowance(hr, {
          person: target.jobNumber,
          contract: contractId,
          scope: 'personal',
          amount: '100',
          validFrom: '2026-05-01',
          reason: 'G-82 QA fixture: reproduce allowance keyed to wrong person.',
          note: 'Derived from Maint May source correction; voided in this retest.',
        }, { config })
        allowanceRead = await e3.readAllowances(hr, { person: target.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
        personal = allowanceRead.allowances.filter((row) => row.scope.includes('شخصي') && Number(row.amount.replaceAll(',', '')) === 100)
      }
      if (personal.length !== 1 || personal[0]!.scope.includes('ملغى')) {
        throw new HarnessError('DATABASE_GUARD', 'G-82 requires exactly one live N16 personal 100 JOD allowance dated 2026-05-01.')
      }
      await hr.getByTestId('dialog-e3-allowances').screenshot({ path: path.join(screenshotDir, 'g82-e3-before-void.png'), animations: 'disabled' })

      beforeRun = await p2.runPayroll(payroll, { month, scope: department, stage: 'audit' }, { config })
      await payroll.screenshot({ path: path.join(screenshotDir, 'g82-p2-before-void.png'), animations: 'disabled' })
      const voidResult = await e3.voidAllowance(hr, {
        person: target.jobNumber,
        contract: contractId,
        allowance: personal[0]!.id,
        reason: 'G-82 correction: allowance was keyed to the wrong person.',
        asOf: '2026-05-01',
      }, { config })
      allowanceRead = await e3.readAllowances(hr, { person: target.jobNumber, contract: contractId, asOf: '2026-05-01' }, { config })
      personal = allowanceRead.allowances.filter((row) => row.scope.includes('شخصي') && Number(row.amount.replaceAll(',', '')) === 100)
      if (personal.length !== 1 || !personal[0]!.scope.includes('ملغى')) {
        throw new HarnessError('DATABASE_GUARD', 'G-82 E-3 readback did not show the personal allowance as voided.')
      }
      await hr.getByTestId('dialog-e3-allowances').screenshot({ path: path.join(screenshotDir, 'g82-e3-after-void.png'), animations: 'disabled' })

      afterRun = await p2.runPayroll(payroll, { month, scope: department, stage: 'audit' }, { config })
      await payroll.screenshot({ path: path.join(screenshotDir, 'g82-p2-after-void.png'), animations: 'disabled' })
      return {
        alias: target.alias,
        setup: 'Known mis-keyed 100 JOD personal allowance recreated through E-3 because the guarded clone includes the earlier SQL workaround state.',
        beforeRun: { sequence: beforeRun.sequence, status: beforeRun.status },
        voidStatus: voidResult.status,
        voidReadback: { scope: personal[0]!.scope, amount: personal[0]!.amount, validity: personal[0]!.validity, reasonPresent: personal[0]!.note.includes('G-82 correction') },
        afterRun: { sequence: afterRun.sequence, status: afterRun.status },
      }
    }, config, { evidence: 'full' }) as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : 'Unclassified action failure.'
  }

  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
  const runIds = [beforeRun, afterRun].filter((run): run is NonNullable<typeof run> => !!run)
  const runRows = runIds.map((run, index) => `('${index === 0 ? 'before_void' : 'after_void'}',${quote(run.id)})`).join(',') || "('unavailable','')"
  const sql = `
    WITH chosen_runs(label,id) AS (VALUES ${runRows}), target_person AS (
      SELECT id FROM person WHERE master_job_number='90015'
    ), target_department AS (
      SELECT d.id FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE d.name_ar='Maintenance' AND s.name_ar='MHD صيانة — العطارات'
        AND c.name_ar='شركة العطارات للتشغيل والصيانة (OMCO)'
    ), run_evidence AS (
      SELECT cr.label,r.sequence,r.status,COALESCE((SELECT json_agg(json_build_object(
        'lineType',pl.line_type,'exactAmount',pl.exact_amount::text,'displayAmount',pl.amount::text,'payable',pl.payable
      ) ORDER BY pl.line_type) FROM payslip ps JOIN target_person tp ON tp.id=ps.person_id
        JOIN payslip_line pl ON pl.payslip_id=ps.id
        WHERE ps.payroll_run_id=r.id AND pl.line_type::text ILIKE '%allowance%'),'[]'::json) AS allowance_lines
      FROM chosen_runs cr JOIN payroll_run r ON r.id=cr.id WHERE cr.id<>''
    )
    SELECT json_build_object(
      'database',current_database(),
      'alias','N16',
      'allowanceRows',(SELECT COALESCE(json_agg(json_build_object('scope',ca.scope,'amount',ca.amount::text,
        'validFrom',ca.valid_from::text,'voided',ca.voided_at IS NOT NULL,'reasonSaved',ca.void_reason IS NOT NULL)
        ORDER BY ca.scope,ca.valid_from),'[]'::json) FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id
        JOIN person p ON p.id=ec.person_id WHERE p.master_job_number='90015'),
      'runs',COALESCE((SELECT json_agg(json_build_object('checkpoint',label,'sequence',sequence,'status',status,
        'allowanceLines',allowance_lines) ORDER BY sequence) FROM run_evidence),'[]'::json),
      'periodStatus',(SELECT ap.status FROM accounting_period ap JOIN target_department td ON td.id=ap.department_id WHERE ap.year_month='2026-05'),
      'approvalStatus',json_build_object(
        'periodSheets',(SELECT count(*) FROM daily_sheet ds JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
        'sheetStates',(SELECT COALESCE(json_agg(json_build_object('status',status,'count',n) ORDER BY status),'[]'::json)
          FROM (SELECT ds.status,count(*)::int n FROM daily_sheet ds JOIN target_department td ON td.id=ds.department_id
            WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' GROUP BY ds.status) s),
        'completedInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
          JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
        'incompleteInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
          JOIN target_department td ON td.id=ds.department_id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state<>'completed'),
        'routeSteps',COALESCE((SELECT json_agg(json_build_object('ordinal',route.ordinal,'stationKind',route.station_kind,
          'roleCode',route.role_code,'routedSheets',route.routed_sheets,'completedSteps',route.completed_steps) ORDER BY route.ordinal)
          FROM (SELECT ais.ordinal,st.station_kind,role.code role_code,count(DISTINCT ai.daily_sheet_id)::int routed_sheets,
            count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int completed_steps
            FROM daily_sheet ds JOIN target_department td ON td.id=ds.department_id JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
            JOIN approval_instance_step ais ON ais.instance_id=ai.id JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
            LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id AND aa.decision='approve'
            WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
            GROUP BY ais.ordinal,st.station_kind,role.code) route),'[]'::json)
      )
    )::text
  `
  const readback = readonlyQuery(sql, { name: 'g82-maint-allowance-void-readback', config })
  const data = JSON.parse(readback.result.trim()) as Record<string, any>
  const beforeSqlRun = data.runs?.find((run: Record<string, unknown>) => run.checkpoint === 'before_void')
  const afterSqlRun = data.runs?.find((run: Record<string, unknown>) => run.checkpoint === 'after_void')
  if (actionOutcome && beforeSqlRun && afterSqlRun) {
    actionOutcome.beforeRun = { sequence: beforeSqlRun.sequence, status: beforeSqlRun.status }
    actionOutcome.afterRun = { sequence: afterSqlRun.sequence, status: afterSqlRun.status }
  }
  const beforeLines = data.runs?.find((run: Record<string, unknown>) => run.checkpoint === 'before_void')?.allowanceLines ?? []
  const afterLines = data.runs?.find((run: Record<string, unknown>) => run.checkpoint === 'after_void')?.allowanceLines ?? []
  const beforePersonal = beforeLines.filter((line: Record<string, unknown>) => /personal/i.test(String(line.lineType)))
  const afterPersonal = afterLines.filter((line: Record<string, unknown>) => /personal/i.test(String(line.lineType)))
  const activeMisKeyed = (data.allowanceRows as Array<Record<string, unknown>>).filter((row) => row.scope === 'personal' && Number(row.amount) === 100 && row.validFrom === '2026-05-01' && !row.voided)
  data.expectedVsActual = {
    beforeHasPersonal100: beforePersonal.some((line: Record<string, unknown>) => Number(line.exactAmount) === 100),
    afterHasPersonal100: afterPersonal.some((line: Record<string, unknown>) => Number(line.exactAmount) === 100),
    voidedRowReasonSaved: (data.allowanceRows as Array<Record<string, unknown>>).some((row) => row.scope === 'personal' && Number(row.amount) === 100 && row.voided && row.reasonSaved),
    existingGeneral50Retained: (data.allowanceRows as Array<Record<string, unknown>>).some((row) => row.scope === 'general' && Number(row.amount) === 50 && !row.voided),
    approvalInstancesComplete: Number(data.approvalStatus?.completedInstances) > 0 && Number(data.approvalStatus?.incompleteInstances) === 0,
    activeMisKeyedRowsAfter: activeMisKeyed.length,
  }
  const output = { gap: 'G-82', database: config.expectedDb, actors: ['QA-MAINT05-HR', 'QA-MAINT05-PAYROLL'], actionOutcome, actionError,
    sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'), readback: data }
  writeFileSync(path.join(outputDir, 'g82-maint-allowance-void.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ gap: 'G-82', actionFailed: Boolean(actionError), beforeSequence: beforeSqlRun?.sequence ?? null,
    afterSequence: afterSqlRun?.sequence ?? null,
    beforePersonal100: data.expectedVsActual.beforeHasPersonal100,
    afterPersonal100: data.expectedVsActual.afterHasPersonal100, reasonSaved: data.expectedVsActual.voidedRowReasonSaved,
    approvalsComplete: data.expectedVsActual.approvalInstancesComplete })}\n`)
} finally {
  await closeContext(payrollContext)
  await closeContext(hrContext)
  await browser.close()
}
