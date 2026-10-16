import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4, p10, p11, p12 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated final read traces require the guarded gfvc Cementra July world on ports 3743/4943.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const audit = JSON.parse(readFileSync(path.join(runDir, 'data/gf-integrated-p2-audit.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; sequence: number; status: string }>
}
const payment = JSON.parse(readFileSync(path.join(runDir, 'data/gf-integrated-p2-frozen-payment.json'), 'utf8')) as {
  database: string; after: { run: { id: string; sequence: number; status: string; frozen: boolean } }
}
const p11Close = JSON.parse(readFileSync(path.join(runDir, 'data/gf-integrated-p11-close-readback.json'), 'utf8')) as {
  database: string; pass: boolean
}
const c07 = world.persons.find((person) => person.alias === 'C07')
if (audit.database !== config.expectedDb || audit.runs.length !== 1 || audit.runs[0]?.sequence !== 1 || audit.runs[0]?.status !== 'completed'
  || payment.database !== config.expectedDb || payment.after.run.status !== 'frozen' || !payment.after.run.frozen
  || !p11Close.pass || !c07) {
  throw new HarnessError('CONFIGURATION', 'Integrated trace capture requires the completed audit, frozen payment, closed period and C07 alias.')
}

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
let result: Record<string, unknown>
try {
  const page = await loginAs(payrollContext, 'U-104', config)
  const auditSummary = await p2.readExistingRunSummary(page, {
    month: '2026-07', scope: world.scope.department.id, versionKind: 'audit', sequence: 1, returnedRunId: audit.runs[0]!.id,
  }, { config, evidence: 'full', evidenceKey: 'gf-integrated-p2-audit-final' }) as { selectedRunId: string; visibleRows: number; visibleTotals: Record<string, string> }
  const paymentSummary = await p2.readExistingRunSummary(page, {
    month: '2026-07', scope: world.scope.department.id, versionKind: 'payment', sequence: 1, returnedRunId: payment.after.run.id,
  }, { config, evidence: 'full', evidenceKey: 'gf-integrated-p2-payment-final' }) as { selectedRunId: string; visibleRows: number; visibleTotals: Record<string, string> }
  const c07Slip = await p4.readPayslip(page, { person: c07.jobNumber, month: '2026-07' }, {
    config, evidence: 'full', evidenceKey: 'gf-integrated-p4-c07-oracle-final',
  }) as { status: string; net: string; lines: Array<{ type: string; amount: string; text: string }> }
  const c07P12 = await p12.readRunReadiness(page, { person: c07.jobNumber, month: '2026-07' }, {
    config, evidence: 'full', evidenceKey: 'gf-integrated-p12-c07-settlement-final',
  }) as { readinessVisible: boolean; assembleEnabled: boolean; settleEnabled: boolean; readinessText: string }
  const p10Readback = await p10Read(page)
  result = {
    database: config.expectedDb,
    actor: 'U-104 / payroll accountant',
    period: '2026-07',
    reads: {
      p2Audit: { runId: auditSummary.selectedRunId, payslipRows: auditSummary.visibleRows, totals: auditSummary.visibleTotals },
      p2Payment: { runId: paymentSummary.selectedRunId, payslipRows: paymentSummary.visibleRows, totals: paymentSummary.visibleTotals },
      p4C07: { status: c07Slip.status, net: c07Slip.net, lineCount: c07Slip.lines.length,
        incomeTaxLines: c07Slip.lines.filter((line) => /income.?tax|ضريبة الدخل/i.test(`${line.type} ${line.text}`)).map((line) => line.amount) },
      p12C07: { readinessVisible: c07P12.readinessVisible, assembleEnabled: c07P12.assembleEnabled, settleEnabled: c07P12.settleEnabled },
      p10Cash: { instructionRows: p10Readback.rows.length, scope: p10Readback.scope, channel: p10Readback.channel },
    },
    traces: [
      'traces/gf-integrated-p2-audit-final.zip',
      'traces/gf-integrated-p2-payment-final.zip',
      'traces/gf-integrated-p4-c07-oracle-final.zip',
      'traces/gf-integrated-p12-c07-settlement-final.zip',
      'traces/gf-integrated-p10-cash-file-final.zip',
      'traces/gf-integrated-p11-closed-final.zip',
    ],
    readOnly: true,
  }
} finally {
  await closeContext(payrollContext)
}

const closeContextFinal = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(closeContextFinal, 'U-140', config)
  const closed = await p11.readReadiness(page, { month: '2026-07', scope: world.scope.department.name }, {
    config, evidence: 'full', evidenceKey: 'gf-integrated-p11-closed-final',
  }) as { status: string; blockers: unknown[]; approvalBlockers: unknown[] }
  ;(result as { reads: Record<string, unknown> }).reads.p11Closed = {
    status: closed.status,
    blockerCount: closed.blockers.length,
    approvalBlockerCount: closed.approvalBlockers.length,
  }
} finally {
  await closeContext(closeContextFinal)
  await browser.close()
}

async function p10Read(page: Awaited<ReturnType<typeof loginAs>>) {
  return p10.readInstructions(page, { scope: '2026-07', channel: 'cash' }, {
    config, evidence: 'full', evidenceKey: 'gf-integrated-p10-cash-file-final',
  }) as Promise<{ scope: string; channel: string; rows: Array<Record<string, string>> }>
}

mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/gf-integrated-final-trace-reads.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
