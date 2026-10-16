import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4, p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
type World = { scope: { department: { id: string } } }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_sickpay' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'G-84 sick read traces require the guarded gfvc Maint May world on ports 3743/4943.')
}
const runDir = config.runDir
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world2.json'), 'utf8')) as World
const observed = JSON.parse(readFileSync(path.join(runDir, 'data/g84-sick-pay-readback.json'), 'utf8')) as {
  database: string
  sqlReadback: { payslips: Array<{ alias: string; runSequence: number; status: string; runStatus: string }> }
}
if (observed.database !== config.expectedDb) throw new HarnessError('DATABASE_GUARD', 'G-84 trace evidence is from a different database.')
const n09 = people.find((person) => person.alias === 'N09')
const n10 = people.find((person) => person.alias === 'N10')
if (!n09 || !n10) throw new HarnessError('CONFIGURATION', 'Maint May N09/N10 fixtures are missing.')
const slip = observed.sqlReadback.payslips.find((row) => row.alias === 'N09')
if (!slip || slip.runStatus !== 'completed') throw new HarnessError('CONFIGURATION', 'G-84 has no completed P-2 run to trace.')

const runRaw = readonlyQuery(`
  SELECT json_build_object('id',r.id,'sequence',r.sequence,'kind',r.version_kind,'status',r.status)::text
    FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
   WHERE ap.department_id='${world.scope.department.id.replaceAll("'", "''")}'
     AND ap.year_month='2026-05' AND r.sequence=${slip.runSequence}
     AND r.status='completed'
   ORDER BY (r.version_kind='audit') DESC,r.started_at DESC
   LIMIT 1
`, { name: 'g84-sick-final-trace-run', config }).result.trim()
if (!runRaw) throw new HarnessError('DATABASE', 'G-84 did not resolve the recorded completed payroll version for the full trace.')
const run = JSON.parse(runRaw) as { id: string; sequence: number; kind: 'audit' | 'payment'; status: string }

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const payrollContext = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
let result: Record<string, unknown>
try {
  const hr = await loginAs(hrContext, 'QA-MAINT05-HR', config)
  const summaryN09 = await p5.readSummary(hr, { person: n09.jobNumber, asOf: '2026-05-31' }, {
    config, evidence: 'full', evidenceKey: 'g84-sick-n09-balance-final',
  }) as { balanceRows: number; requestRows: number }
  const requestsN09 = await p5.readRequests(hr, { person: n09.jobNumber, asOf: '2026-05-31' }, {
    config, evidence: 'full', evidenceKey: 'g84-sick-n09-approved-request-final',
  }) as Array<{ leaveType: string; dateRange: string; status: string; unpaidLabel: string | null }>
  const summaryN10 = await p5.readSummary(hr, { person: n10.jobNumber, asOf: '2026-05-31' }, {
    config, evidence: 'full', evidenceKey: 'g84-sick-n10-balance-final',
  }) as { balanceRows: number; requestRows: number }
  const requestsN10 = await p5.readRequests(hr, { person: n10.jobNumber, asOf: '2026-05-31' }, {
    config, evidence: 'full', evidenceKey: 'g84-sick-n10-approved-request-final',
  }) as Array<{ leaveType: string; dateRange: string; status: string; unpaidLabel: string | null }>
  const payroll = await loginAs(payrollContext, 'QA-MAINT05-PAYROLL', config)
  const p2Run = await p2.readExistingRunSummary(payroll, {
    month: '2026-05', scope: world.scope.department.id, versionKind: run.kind, sequence: run.sequence, returnedRunId: run.id,
  }, { config, evidence: 'full', evidenceKey: 'g84-sick-p2-run-final' }) as { selectedRunId: string; visibleRows: number; visibleTotals: Record<string, string> }
  const p4N09 = await p4.readPayslip(payroll, { person: n09.jobNumber, month: '2026-05' }, {
    config, evidence: 'full', evidenceKey: 'g84-sick-p4-n09-unpaid-tier-final',
  }) as { net: string; lines: Array<{ type: string; amount: string; text: string }> }
  const p4N10 = await p4.readPayslip(payroll, { person: n10.jobNumber, month: '2026-05' }, {
    config, evidence: 'full', evidenceKey: 'g84-sick-p4-n10-unpaid-tier-final',
  }) as { net: string; lines: Array<{ type: string; amount: string; text: string }> }
  result = {
    database: config.expectedDb,
    actors: ['QA-MAINT05-HR', 'QA-MAINT05-PAYROLL'],
    period: '2026-05',
    p5: {
      N09: { balanceRows: summaryN09.balanceRows, requestRows: summaryN09.requestRows,
        sickRequest: requestsN09.filter((row) => row.leaveType === 'إجازة مرضية' && row.status === 'approved') },
      N10: { balanceRows: summaryN10.balanceRows, requestRows: summaryN10.requestRows,
        sickRequests: requestsN10.filter((row) => row.leaveType === 'إجازة مرضية' && row.status === 'approved') },
    },
    p2: { runId: p2Run.selectedRunId, sequence: run.sequence, kind: run.kind, visibleRows: p2Run.visibleRows, totals: p2Run.visibleTotals },
    p4: {
      N09: { net: p4N09.net, lines: p4N09.lines.filter((line) => /basic|sick|مرض|إجازة/i.test(`${line.type} ${line.text}`)).map(({ type, amount, text }) => ({ type, amount, text })) },
      N10: { net: p4N10.net, lines: p4N10.lines.filter((line) => /basic|sick|مرض|إجازة/i.test(`${line.type} ${line.text}`)).map(({ type, amount, text }) => ({ type, amount, text })) },
    },
    traces: [
      'traces/g84-sick-n09-balance-final.zip', 'traces/g84-sick-n09-approved-request-final.zip',
      'traces/g84-sick-n10-balance-final.zip', 'traces/g84-sick-n10-approved-request-final.zip',
      'traces/g84-sick-p2-run-final.zip', 'traces/g84-sick-p4-n09-unpaid-tier-final.zip',
      'traces/g84-sick-p4-n10-unpaid-tier-final.zip',
    ],
    readOnly: true,
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/g84-sick-final-trace-reads.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
