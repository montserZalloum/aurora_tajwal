import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('July out-of-roster acceptance refuses a non-main gx-qa-a database.')
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const outcomes: Array<Record<string, unknown>> = []
const save = async () => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/july-out-of-roster-acceptance.json`, `${JSON.stringify({
    case: 'July source-backed out-of-roster decisions through T-2',
    database: config.expectedDb,
    actor: 'U-121',
    results: outcomes,
  }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  for (const date of dates) {
    const readiness = await t2.readDailySheetReadiness(page, { date, site, department }, { config })
    const targets = readiness.blockers.filter((blocker) => blocker.kind === 'out_of_roster_not_accepted')
    for (const blocker of targets) {
      const alias = aliasOf(blocker.employee.display_name)
      const outcome: Record<string, unknown> = { date, day: blocker.day, alias, status: 'not-attempted' }
      outcomes.push(outcome)
      if (!alias || blocker.day !== date) {
        Object.assign(outcome, { status: 'BLOCKED', class: 'uncertain', reason: 'The exact T-2 blocker did not expose one cohort alias on the selected day.' })
        await save()
        continue
      }
      try {
        const accepted = await t2.acceptOutOfRosterViaDailySheet(page, {
          date,
          siteName: site,
          departmentName: department,
          worker: blocker.employee.display_name,
        }, { config })
        const after = await t2.readDailySheetReadiness(page, { date, site, department }, { config })
        const stillPresent = after.blockers.some((candidate) => candidate.kind === 'out_of_roster_not_accepted'
          && candidate.day === date && aliasOf(candidate.employee.display_name) === alias)
        Object.assign(outcome, {
          status: accepted.status >= 200 && accepted.status < 300 && !stillPresent ? 'PASS' : 'FAIL',
          httpStatus: accepted.status,
          acceptedVisible: accepted.acceptedVisible,
          readinessBlockerCleared: !stillPresent,
          class: stillPresent ? 'product' : undefined,
        })
      } catch (error) {
        Object.assign(outcome, {
          status: 'NON_PASS',
          class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
          errorKind: error instanceof ProductError || error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'UnknownError',
          httpStatus: error instanceof ProductError ? error.status ?? null : null,
        })
      }
      await save()
    }
    if (!targets.length) outcomes.push({ date, status: 'NO_OUT_OF_ROSTER_BLOCKER' })
  }
  await save()
  process.stdout.write(`${JSON.stringify({
    case: 'July source-backed out-of-roster decisions through T-2',
    database: config.expectedDb,
    actor: 'U-121',
    candidateRows: outcomes.filter((row) => row.alias).length,
    passRows: outcomes.filter((row) => row.status === 'PASS').length,
    nonPassRows: outcomes.filter((row) => row.alias && row.status !== 'PASS').length,
    noBlockerDates: outcomes.filter((row) => row.status === 'NO_OUT_OF_ROSTER_BLOCKER').length,
  })}\n`)
} finally {
  await save()
  await closeContext(context)
  await browser.close()
}
