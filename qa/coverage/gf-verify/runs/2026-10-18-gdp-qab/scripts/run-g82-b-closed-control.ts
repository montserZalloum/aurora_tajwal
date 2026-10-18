import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as e3 from '../../../../../../tools/e2e/actions/e3.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; jobNumber: string; personId: string; nameAr: string; employeeNumber?: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpb_proposed') throw new HarnessError('CONFIGURATION', 'Closed-month control requires its closed QA clone.')

const runDir = config.runDir
const month = '2026-05'
const scope = (JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/stage2-gold05-p2-seq2-run.json'), 'utf8')) as { departmentId: string }).departmentId
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((item) => item.alias === 'D05')
if (!person) throw new HarnessError('DATABASE_GUARD', 'Closed-month control alias is unavailable.')
const redactions = people.flatMap((item) => [item.nameAr, item.jobNumber, item.personId, item.employeeNumber ?? '']).filter(Boolean)
const hash = createHash('md5').update(person.jobNumber).digest('hex')
const hrLogin = 'QA-GOLD05-HR'

function q(value: string) { return `'${value.replaceAll("'", "''")}'` }
function clean(value: any): any {
  if (typeof value === 'string') {
    for (const item of redactions) if (item.length >= 4) value = value.split(item).join('[alias]')
    return value
  }
  if (Array.isArray(value)) return value.map(clean)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]))
  return value
}
function lifecycle(name: string) {
  const sql = `WITH period AS (SELECT id,status FROM accounting_period WHERE department_id=${q(scope)} AND year_month=${q(month)}), run AS (SELECT r.id,r.sequence,r.status,r.frozen,r.input_change_at FROM payroll_run r JOIN period ap ON ap.id=r.accounting_period_id WHERE r.version_kind='payment' ORDER BY r.sequence DESC LIMIT 1), slip AS (SELECT count(*) AS slip_count,COALESCE(sum(ps.net),0)::numeric(18,4)::text AS net_sum,md5(COALESCE(string_agg(ps.id||'|'||ps.net::text,E'\\n' ORDER BY ps.id),'')) AS payslip_hash FROM payslip ps JOIN run ON run.id=ps.payroll_run_id), changes AS (SELECT count(*) AS event_count FROM payroll_run_input_change_event e JOIN payroll_run r ON r.id=e.payroll_run_id JOIN period ap ON ap.id=r.accounting_period_id), allowances AS (SELECT count(*) AS allowance_count,COALESCE(sum(ca.amount),0)::numeric(18,4)::text AS allowance_sum FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id WHERE md5(p.master_job_number)=${q(hash)} AND ca.valid_from<=${q('2026-05-31')}::date AND (ca.valid_to IS NULL OR ca.valid_to>${q('2026-05-01')}::date) AND ca.voided_at IS NULL) SELECT json_build_object('periodStatus',(SELECT status FROM period),'run',(SELECT json_build_object('sequence',sequence,'status',status,'frozen',frozen,'inputChanged',input_change_at IS NOT NULL) FROM run),'payslips',(SELECT json_build_object('count',slip_count,'netSum',net_sum,'hash',payslip_hash) FROM slip),'inputChangeEventCount',(SELECT event_count FROM changes),'personAllowance',(SELECT json_build_object('count',allowance_count,'sum',allowance_sum) FROM allowances))::text`
  const evidence = readonlyQuery(sql, { name, config })
  return { state: JSON.parse(evidence.result), evidence: path.relative(runDir, evidence.path).split(path.sep).join('/') }
}

const browser = await launchBrowser(config)
const hrCtx = await createContext(browser, { config, userId: hrLogin })
let write: Record<string, unknown> = {}
let before: ReturnType<typeof lifecycle> | undefined
let after: ReturnType<typeof lifecycle> | undefined
let allowanceAudit: unknown = []
let failure: unknown
try {
  const hr = await loginAs(hrCtx, hrLogin, config)
  await hr.addStyleTag({ content: 'main input,[data-testid="e3-row"]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#111827!important;text-shadow:none!important;filter:blur(12px)!important}' }).catch(() => undefined)
  for (const value of redactions.filter((item) => item.length >= 4)) {
    const matches = hr.getByText(value, { exact: true })
    for (let index = 0; index < await matches.count(); index++) {
      await matches.nth(index).evaluate((node) => {
        const element = node as HTMLElement
        element.style.color = 'transparent'
        element.style.backgroundColor = '#111827'
        element.style.textShadow = 'none'
      }).catch(() => undefined)
    }
  }
  before = lifecycle('g82-b-closed-control-before')
  if (before.state.periodStatus !== 'closed' || before.state.run?.frozen !== true) throw new HarnessError('DATABASE_GUARD', 'Closed-month control did not start from a closed period with a frozen run.')
  const contracts = await e3.readContracts(hr, { person: person.jobNumber, asOf: '2026-05-01' }, { config })
  if (contracts.contracts.length !== 1) throw new HarnessError('DATABASE_GUARD', 'Alias B does not have exactly one contract for May.')
  try {
    const result = await e3.addAllowance(hr, {
      person: person.jobNumber,
      contract: contracts.contracts[0]!.id,
      scope: 'personal',
      amount: '5.0000',
      validFrom: '2026-05-01',
      validTo: '2026-06-01',
      reason: 'G-82 QA: attempt a May allowance write after the period was closed.',
      note: 'Closed-month control; personal allowance is non-prorated.',
    }, { config })
    write = { outcome: 'accepted', status: result.status }
  } catch (error) {
    if (error instanceof ProductError) write = { outcome: 'refused', kind: error.kind, status: error.status ?? null, payload: clean(error.payload), message: error.message }
    else throw error
  }
  await hr.screenshot({ path: path.join(runDir, 'screenshots', 'g82-b-closed-month-e3-write.png'), fullPage: true, animations: 'disabled' })
  after = lifecycle('g82-b-closed-control-after')
  const audit = readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('entity',entity_type,'action',action,'actorRole',actor_role,'actorPresent',actor_id IS NOT NULL,'reasonPresent',reason IS NOT NULL AND length(trim(reason))>0,'at',at) ORDER BY at),'[]'::json)::text FROM audit_event WHERE at>=now()-interval '20 minutes' AND entity_type IN ('contract_allowance','employment_contract')`, { name: 'g82-b-closed-control-allowance-audit', config })
  allowanceAudit = JSON.parse(audit.result)
  const data = {
    case: 'allowance write dated in already-closed month',
    database: config.expectedDb,
    alias: person.alias,
    month,
    write: clean(write),
    before: before.state,
    after: after.state,
    allowanceAudit: clean(allowanceAudit),
    sqlEvidence: [before.evidence, after.evidence, path.relative(runDir, audit.path).split(path.sep).join('/')],
    result: after.state.periodStatus === 'closed' && after.state.run?.inputChanged === false && after.state.payslips?.hash === before.state.payslips?.hash
      ? { class: 'PASS', note: 'Closed period and frozen payslips remained unchanged.' }
      : { class: 'product', note: 'Closed period, frozen-run marker, or frozen payslip values changed.' },
    evidence: ['screenshots/g82-b-closed-month-e3-write.png'],
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data', 'g82-b-closed-control.json'), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  process.stdout.write(JSON.stringify(data) + '\n')
} catch (error) {
  failure = error
  process.stdout.write(JSON.stringify({ class: error instanceof HarnessError ? 'harness' : 'uncertain', kind: error instanceof HarnessError ? error.kind : undefined, message: error instanceof Error ? error.message : 'unknown', before: before?.state, after: after?.state, write, allowanceAudit }) + '\n')
} finally {
  await closeContext(hrCtx)
  await browser.close()
}

if (failure) process.exitCode = 1
