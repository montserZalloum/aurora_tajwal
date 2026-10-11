import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-2 rest-day action refuses a non-Phosphate QA database.')
const siteName = 'الفوسفات — الشيدية'
const departmentName = 'الفوسفات'
const alias = 'E18'
const dates = ['2026-07-06', '2026-07-07', '2026-07-20', '2026-07-21']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Array<Record<string, unknown>> = []
function safeFailure(error: unknown) {
  const candidate = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
  const payload = candidate?.payload as { code?: unknown } | undefined
  return {
    errorKind: typeof candidate?.kind === 'string' ? candidate.kind : typeof candidate?.name === 'string' ? candidate.name : 'UnknownError',
    ...(typeof candidate?.status === 'number' ? { httpStatus: candidate.status } : {}),
    ...(typeof payload?.code === 'string' ? { code: payload.code } : {}),
  }
}
try {
  const page = await loginAs(context, 'U-140', config)
  for (const date of dates) {
    try {
      const result = await t2.acceptOutOfRosterViaDailySheet(page, { alias, date, siteName, departmentName }, { config })
      outcomes.push({ date, status: result.status >= 200 && result.status < 300 ? 'done' : 'refused', httpStatus: result.status, acceptedVisible: result.acceptedVisible })
    } catch (error) {
      outcomes.push({ date, status: 'blocked', ...safeFailure(error) })
    }
    const safe = { screen: 'T-2', actorRole: 'project_manager', alias, outcomes }
    mkdirSync(`${runDir}/data`, { recursive: true })
    writeFileSync(`${runDir}/data/rest-day-acceptances.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(outcomes.at(-1))}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
