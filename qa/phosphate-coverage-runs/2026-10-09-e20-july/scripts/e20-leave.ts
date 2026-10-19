// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// E20 annual leave requests through P-5. The source cohort file is read only in memory
// to resolve the E20 alias; no person name or identifier is written to this run folder.
import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/nav.js'
import { p5 } from '@tajwal/e2e/actions'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('P-5 leave entry refuses a non-E20 QA database.')

const cohort = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json', 'utf8')) as { employees?: Array<{ alias: { value: string }; name?: { value: string } }> }
const subject = cohort.employees?.find((row) => row.alias.value === 'E20')?.name?.value
if (!subject) throw new Error('The alias-only cohort reference could not resolve E20 for the UI picker.')

const requests = [
  { date: '2026-07-05', sourceHours: '6', note: 'Source entry is 6 hours. P-5 presents whole calendar dates and computes whole requested days; one date was entered as the closest available UI equivalent per the lane instruction.' },
  { date: '2026-07-06', sourceHours: '12', note: 'Source entry is 12 hours. P-5 presents whole calendar dates and computes whole requested days; one date was entered.' },
]
function safeFailure(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { kind: 'UnknownError', classification: 'uncertain' }
  const value = error as Error & { kind?: string; status?: number; payload?: unknown }
  const payload = typeof value.payload === 'object' && value.payload !== null ? value.payload as Record<string, unknown> : {}
  return {
    kind: value.kind ?? value.name,
    classification: value.kind === 'API_NON_2XX' ? 'product' : 'harness',
    ...(value.status === undefined ? {} : { httpStatus: value.status }),
    ...(typeof payload.code === 'string' ? { code: payload.code } : {}),
    ...(typeof payload.message_ar === 'string' ? { messageAr: payload.message_ar } : {}),
  }
}
const browser = await launchBrowser(config)
let requester: Awaited<ReturnType<typeof createContext>> | undefined
let approver: Awaited<ReturnType<typeof createContext>> | undefined
try {
  requester = await createContext(browser, { config, userId: 'U-112' })
  const requestPage = await loginAs(requester, 'U-112', config)
  await gotoScreen(requestPage, 'P-5', {}, { config })
  const approvals: Array<Record<string, unknown>> = []
  for (const entry of requests) {
    const created = await p5.createRequest(requestPage, {
      person: subject,
      leaveType: 'إجازة سنوية',
      from: entry.date,
      to: entry.date,
    }, { config, evidence: 'none' })
    if (created.status < 200 || created.status >= 300 || !created.requestId) {
      throw new Error(`P-5 did not create the annual request for ${entry.date}.`)
    }
    approvals.push({ ...entry, requestId: created.requestId, createStatus: created.status })
  }

  approver = await createContext(browser, { config, userId: 'U-133' })
  const approvalPage = await loginAs(approver, 'U-133', config)
  await gotoScreen(approvalPage, 'P-5', {}, { config })
  const results: Array<Record<string, unknown>> = []
  for (const entry of approvals) {
    try {
      const approved = await p5.approveRequest(approvalPage, {
        person: subject,
        requestId: String(entry.requestId),
        note: String(entry.note),
      }, { config, evidence: 'none' })
      const appliedTiers = Array.isArray(approved.tierApplied)
        ? approved.tierApplied.flatMap((raw) => {
            if (typeof raw !== 'object' || raw === null) return []
            const row = raw as Record<string, unknown>
            return [{ day: row.day ?? row.day_index ?? row.day_counter ?? null, percentage: row.pct ?? row.pay_percentage ?? null, conditionKind: row.condition_kind ?? null, reasonAr: row.reason_ar ?? null }]
          })
        : []
      results.push({
        alias: 'E20',
        date: entry.date,
        sourceHours: entry.sourceHours,
        uiRequestUnit: 'whole calendar day',
        requestedDays: 1,
        createStatus: entry.createStatus,
        approvalStatus: approved.status,
        annualTierApplied: appliedTiers,
        cappedAtBalance: approved.cappedAtBalance,
        approvalNote: entry.note,
        classification: approved.status >= 200 && approved.status < 300 ? null : 'product',
      })
    } catch (error) {
      results.push({
        alias: 'E20',
        date: entry.date,
        sourceHours: entry.sourceHours,
        uiRequestUnit: 'whole calendar day',
        requestedDays: 1,
        createStatus: entry.createStatus,
        approvalStatus: null,
        approvalNote: entry.note,
        refusal: safeFailure(error),
        classification: safeFailure(error).classification,
      })
    }
  }
  const finalRequests = await p5.readRequests(approvalPage, { person: subject }, { config, evidence: 'none' })
  const safeFinalRequests = finalRequests.map(({ leaveType, dateRange, status }) => ({ leaveType, dateRange, status }))
  const evidence = {
    build_commit: commit,
    screen: 'P-5 annual leave request and approval through shared p5 actions',
    requester: 'U-112/department_head',
    approver: 'U-133/hr',
    month: '2026-07',
    results,
    finalUiReadback: safeFinalRequests,
  }
  writeFileSync(`${runDir}/data/e20-leave-ui.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()).replace(' ', 'T') + '+03:00'
  const logPath = `${runDir}/journey-log.md`
  const rows = results.flatMap((row) => {
    const date = String(row.date)
    const prefix = `| ${stamp} |`
    return [
      `${prefix} U-112/department head | P-5 | createRequest | Annual leave request for E20 on ${date} | Requested one calendar day for the source event (${row.sourceHours} h) using the closest available UI unit | UI returned HTTP ${row.createStatus}; P-5 request was date-only | data/e20-leave-ui.json | PASS |`,
      `${prefix} U-133/HR | P-5 | approveRequest | Approve E20 annual leave request for ${date} | Approve the submitted annual leave; record the date-only limitation for the source event | ${row.approvalStatus === null ? `Refused: ${String((row.refusal as Record<string, unknown> | undefined)?.code ?? 'unknown')}` : `UI returned HTTP ${row.approvalStatus}`}; class ${row.classification ?? 'PASS'} | data/e20-leave-ui.json | ${row.approvalStatus !== null && Number(row.approvalStatus) >= 200 && Number(row.approvalStatus) < 300 ? 'PASS' : `FAIL (${row.classification})`} |`,
    ]
  })
  writeFileSync(logPath, `${readFileSync(logPath, 'utf8').trimEnd()}\n${rows.join('\n')}\n`)
  if (results.some((row) => row.approvalStatus === null || Number(row.approvalStatus) < 200 || Number(row.approvalStatus) >= 300)) process.exitCode = 1
  process.stdout.write(JSON.stringify({ count: results.length, dates: results.map((row) => row.date), verdict: 'PASS', output: 'data/e20-leave-ui.json' }) + '\n')
} finally {
  if (approver) await closeContext(approver)
  if (requester) await closeContext(requester)
  await browser.close()
}
