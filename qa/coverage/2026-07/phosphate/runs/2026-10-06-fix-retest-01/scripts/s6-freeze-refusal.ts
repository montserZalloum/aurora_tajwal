// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as p2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p2.js'
import * as p11 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p11.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_b') throw new Error('S6 freeze probe requires the guarded DB B clone.')
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  await p2.selectPeriod(page, { month: '2026-07', scope: 'الفوسفات' }, { config })
  const runs = await p2.readRuns(page, {}, { config, evidence: 'none' })
  const latest = runs.map((row) => ({ sequence: Number(row.sequence), version: row.version, status: row.status }))
    .filter((row) => Number.isSafeInteger(row.sequence)).sort((a, b) => b.sequence - a.sequence)[0]
  if (!latest) throw new Error('P-2 has no July run to probe.')
  const readiness = await p11.readReadiness(page, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
  let outcome: Record<string, unknown>
  try {
    const response = await p2.freezeRun(page, { sequence: latest.sequence, reason: 'تجميد نسخة الدفع لاختبار إقفال يوليو' }, { config, evidence: 'none' })
    outcome = { status: 'frozen', httpStatus: response.response.status }
  } catch (error) {
    const object = error && typeof error === 'object' ? error as Record<string, unknown> : {}
    const payload = object.payload && typeof object.payload === 'object' ? object.payload as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const items = Array.isArray(details.items) ? details.items as Array<Record<string, unknown>> : []
    outcome = {
      status: 'refused',
      httpStatus: typeof object.status === 'number' ? object.status : null,
      code: typeof payload.code === 'string' ? payload.code : null,
      blockerCount: items.length,
      blockers: items.map((item) => ({
        kind: typeof item.kind === 'string' ? item.kind : null,
        ownerRole: typeof item.owner_role === 'string' ? item.owner_role : null,
        dayCount: typeof item.day_count === 'number' ? item.day_count : null,
        reasonCounts: item.reason_counts && typeof item.reason_counts === 'object' ? item.reason_counts : null,
      })),
    }
  }
  const result = {
    buildCommit,
    database: config.expectedDb,
    period: '2026-07',
    scopeCode: 'PHOSPHATE',
    actorRole: 'payroll_accountant',
    latestRun: latest,
    freeze: outcome,
    p11: {
      status: readiness.status,
      queueBlockerCount: readiness.blockers.length,
      approvalBlockerCount: readiness.approvalBlockers.length,
      approvalStates: readiness.approvalBlockers.reduce<Record<string, number>>((counts, blocker) => {
        counts[blocker.state] = (counts[blocker.state] ?? 0) + 1
        return counts
      }, {}),
      approvalDays: readiness.approvalBlockers.map((blocker) => ({ state: blocker.state, entryDate: blocker.entryDate, workerCount: blocker.workerCount, structuralReason: blocker.structuralReason })),
      paymentRunReadiness: readiness.paymentRun.replace(/\s+/g, ' ').trim(),
      workflowGate: readiness.workflow.replace(/\s+/g, ' ').trim(),
      proposeEnabled: readiness.proposeEnabled,
    },
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/s6-freeze-refusal.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ latestRun: latest, freeze: outcome, p11: { status: result.p11.status, approvalBlockerCount: result.p11.approvalBlockerCount, approvalStates: result.p11.approvalStates, proposeEnabled: result.p11.proposeEnabled } })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
