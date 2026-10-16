import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3, p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive, step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const mode = config.expectedDb.endsWith('_control') ? 'control' : config.expectedDb.endsWith('_amended') ? 'amended' : null
const scenario = config.expectedDb.includes('_jpmc_') ? 'jpmc-july' : 'gold05-may'
if (!mode || !config.expectedDb.startsWith(`tajwal_qa_gfva_d4_${scenario === 'jpmc-july' ? 'jpmc_' : 'gold05_'}`)) {
  throw new HarnessError('CONFIGURATION', 'Delta 4 G-60 requires its guarded Golden May or JPMC July control/amended clone.')
}
const month = scenario === 'jpmc-july' ? '2026-07' : '2026-05'
const monthlyRate = scenario === 'jpmc-july' ? '600.0000' : '430.0000'
const target = scenario === 'jpmc-july'
  ? { alias: 'J02', jobNumber: '90001', personId: '01M4R2ZHQBDA8TB7MA5MBC4PN3', nameAr: '' }
  : { alias: 'D04', jobNumber: '90003', personId: '01M4XVSFHSK07Y5E2NDFKAJ908', nameAr: '' }
const departmentId = scenario === 'jpmc-july' ? '01M4R2PTAAFZ555YG1C3K7YMPV' : '01M4XVRAWMNHY9SFP870TVN9T1'
const peoplePath = scenario === 'jpmc-july'
  ? path.join(config.worktree, 'qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/registered-people.json')
  : path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as Array<{ alias: string; jobNumber: string; nameAr?: string }>
const mapped = people.find(person => person.alias === target.alias && person.jobNumber === target.jobNumber)
if (!mapped) throw new HarnessError('CONFIGURATION', 'The registered Golden May alias map does not include D04.')
target.nameAr = mapped.nameAr ?? ''

let runId: string | null = null
let e3Result: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
try {
  if (mode === 'amended') {
    const hrUser = scenario === 'jpmc-july' ? 'U-133' : 'QA-GOLD05-HR'
    const hr = await createContext(browser, { config, userId: hrUser })
    try {
      const page = await loginAs(hr, hrUser, config)
      const outcome = await step(page, {
        name: 'Delta 4 G-60 derived same-rate amendment', actor: scenario === 'jpmc-july' ? 'U-133 / HR' : 'QA-GOLD05-HR / HR', screen: 'E-3',
        action: `Amend alias ${target.alias} monthly contract at unchanged ${monthlyRate} JOD effective 2 ${month === '2026-07' ? 'July' : 'May'} 2026.`,
        expected: 'E-3 creates one dated successor effective on day 2 without changing the monthly rate.',
      }, async () => {
        const contracts = await e3.readContracts(page, { person: target.jobNumber, personId: target.personId, asOf: `${month}-31` }, { config, evidence: 'none' })
        const candidates = contracts.contracts.filter(row => String(row.rate ?? '').includes(monthlyRate) && String(row.rate ?? '').includes('لكل شهر'))
        if (candidates.length !== 1 || !candidates[0]?.id) {
          const visible = contracts.contracts.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'id')))
          throw new HarnessError('CONFIGURATION', `Expected one ${monthlyRate} monthly contract; found ${candidates.length}; visible ${JSON.stringify(visible)}.`)
        }
        const change = await e3.amendContract(page, {
          person: target.jobNumber, personId: target.personId, contract: candidates[0].id,
          newRate: monthlyRate, effectiveFrom: `${month}-02`, reason: 'فحص G-60 مشتق: تعديل نفس الأجر في منتصف الشهر', asOf: `${month}-31`,
        }, { config, evidence: 'none' })
        return { alias: target.alias, effectiveFrom: `${month}-02`, monthlyRateUnchanged: monthlyRate, responseStatus: change.status }
      }, config, { evidence: 'full', evidenceKey: `delta4-g60-${scenario}-e3-${mode}` }) as Record<string, unknown>
      e3Result = outcome
    } finally {
      await closeContext(hr)
    }
  }

  const payrollUser = scenario === 'jpmc-july' ? 'U-104' : 'QA-GOLD05-PAYROLL'
  const payroll = await createContext(browser, { config, userId: payrollUser })
  try {
    const page = await loginAs(payroll, payrollUser, config)
    const outcome = await step(page, {
      name: `Delta 4 G-60 ${mode} P-2 recompute and P-4 payslip`, actor: scenario === 'jpmc-july' ? 'U-104 / payroll accountant' : 'QA-GOLD05-PAYROLL / payroll accountant', screen: 'P-2 → P-4',
      action: `Recompute ${month} audit and open the assembled payslip for alias ${target.alias}.`,
      expected: 'P-2 computes the monthly basic lines and P-4 shows the assembled payslip; missing tax or SS fixture blockers may remain.',
    }, async () => {
      const run = await p2.runPayroll(page, { month, scope: departmentId, stage: 'audit' }, { config, evidence: 'none' })
      runId = run.id
      const p2Css = 'main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}'
      await page.addStyleTag({ content: p2Css })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', `delta4-g60-${scenario}-${mode}-p2.png`), animations: 'disabled', fullPage: true })
      const slip = await p4.readPayslip(page, { person: target.jobNumber, month }, { config, evidence: 'none' })
      const p4Css = '[data-testid="p4-person-search"]{visibility:hidden!important}[data-testid="p4-tab"]{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}main section.card.shrink-0{visibility:hidden!important}'
      await page.addStyleTag({ content: p4Css })
      await page.screenshot({ path: path.join(config.runDir, 'screenshots', `delta4-g60-${scenario}-${mode}-p4.png`), animations: 'disabled', fullPage: true })
      return { alias: target.alias, sequence: run.sequence, runStatus: run.status, haltCount: run.halts.length, payslipStatus: slip.status, net: slip.net,
        lines: slip.lines.map(line => ({ type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount })) }
    }, config, { evidence: 'full', evidenceKey: `delta4-g60-${scenario}-${mode}-p2-p4` }) as Record<string, unknown>
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    const resultPath = path.join(config.runDir, 'data', `delta4-g60-${scenario}-${mode}-browser.json`)
    const safeTarget = { alias: target.alias }
    const safe = { gap: 'G-60', label: `DERIVED one-variable same-rate ${month}-02 amendment`, scenario, month, mode, database: config.expectedDb,
      source: scenario === 'jpmc-july' ? 'tajwal_qa_jpmc_202607_snap_imported' : 'tajwal_qa_gold05_202605_snap_imported', target: safeTarget,
      amendment: e3Result, payroll: outcome, runId }
    writeFileSync(resultPath, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify({ mode, database: config.expectedDb, e3: e3Result, payroll: outcome })}\n`)
  } finally {
    await closeContext(payroll)
  }
} catch (error) {
  const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
  process.stderr.write(`${JSON.stringify({ mode, database: config.expectedDb, error: error instanceof Error ? error.message : 'Unclassified browser failure.', status: error instanceof ProductError ? error.status ?? null : null, code: payload.code ?? payload.error ?? null })}\n`)
  throw error
} finally {
  await browser.close()
}

for (const stem of [`delta4-g60-${scenario}-e3-${mode}`, `delta4-g60-${scenario}-${mode}-p2-p4`]) {
  const trace = path.join(config.runDir, 'traces', `${stem}.zip`)
  if (existsSync(trace)) sanitizeTraceArchive(trace, { identifiers: [target.jobNumber, target.nameAr] })
  for (const suffix of ['before', 'after']) rmSync(path.join(config.runDir, 'screenshots', `${stem}-${suffix}.png`), { force: true })
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const filter = runId && /^[0-9A-Z]{26}$/.test(runId) ? `AND r.id=${quote(runId)}` : "AND r.version_kind='audit'"
const readback = readonlyQuery(`
WITH run_pick AS (SELECT r.id,r.sequence,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
 WHERE ap.department_id=${quote(departmentId)} AND ap.year_month=${quote(month)} ${filter} ORDER BY r.sequence DESC LIMIT 1),
 contracts AS (SELECT ec.id,ec.supersedes_contract_id,ec.effective_from,ec.effective_to,ec.pay_rate FROM employment_contract ec JOIN person p ON p.id=ec.person_id
 WHERE p.master_job_number=${quote(target.jobNumber)} AND ec.pay_rate_kind='monthly' AND ec.effective_from<(${quote(month)}||'-01')::date + interval '1 month' AND (ec.effective_to IS NULL OR ec.effective_to>=(${quote(month)}||'-01')::date)),
 segments AS (SELECT c.id,c.supersedes_contract_id,c.effective_from,c.effective_to,c.pay_rate,
 COALESCE(SUM(pl.exact_amount) FILTER(WHERE pl.line_type='basic' AND pl.payable),0)::text AS basic_exact,
 COALESCE(SUM(pl.amount) FILTER(WHERE pl.line_type='basic' AND pl.payable),0)::text AS basic_amount,
 COALESCE(SUM(pl.exact_amount) FILTER(WHERE pl.line_type='leave_pay' AND pl.payable),0)::text AS leave_pay_exact,
 COALESCE(MAX(ps.net),0)::text AS net
 FROM contracts c CROSS JOIN run_pick rp LEFT JOIN payslip ps ON ps.payroll_run_id=rp.id AND ps.employment_contract_id=c.id LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id
 GROUP BY c.id,c.supersedes_contract_id,c.effective_from,c.effective_to,c.pay_rate)
 SELECT json_build_object('database',current_database(),'run',(SELECT json_build_object('sequence',sequence,'status',status) FROM run_pick),
 'contractVersions',COALESCE((SELECT json_agg(json_build_object('effectiveFrom',effective_from::text,'effectiveTo',effective_to::text,'rate',pay_rate::text,
 'kind',CASE WHEN supersedes_contract_id IS NULL THEN 'predecessor' ELSE 'successor' END) ORDER BY effective_from) FROM contracts),'[]'::json),
 'segments',COALESCE((SELECT json_agg(json_build_object('kind',CASE WHEN supersedes_contract_id IS NULL THEN 'predecessor' ELSE 'successor' END,
 'effectiveFrom',effective_from::text,'effectiveTo',effective_to::text,'rate',pay_rate::text,'basicExact',basic_exact,'basicAmount',basic_amount,'leavePayExact',leave_pay_exact,'net',net) ORDER BY effective_from) FROM segments),'[]'::json),
 'basicExactTotal',(SELECT SUM(basic_exact::numeric)::text FROM segments),'basicAmountTotal',(SELECT SUM(basic_amount::numeric)::text FROM segments),
 'netTotal',(SELECT SUM(net::numeric)::text FROM segments))::text`, { name: `delta4-g60-${mode}-payslip-readback`, config })
const readPath = path.relative(config.runDir, readback.path).split(path.sep).join('/')
const filePath = path.join(config.runDir, 'data', `delta4-g60-${scenario}-${mode}-readback.json`)
const readData = JSON.parse(readback.result.trim()) as Record<string, unknown>
const browserPath = path.join(config.runDir, 'data', `delta4-g60-${scenario}-${mode}-browser.json`)
const browserData = JSON.parse(readFileSync(browserPath, 'utf8'))
const combined = { ...browserData, sqlEvidence: readPath, readback: readData }
writeFileSync(filePath, `${JSON.stringify(combined, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ mode, readback: readData, sqlEvidence: readPath })}\n`)
