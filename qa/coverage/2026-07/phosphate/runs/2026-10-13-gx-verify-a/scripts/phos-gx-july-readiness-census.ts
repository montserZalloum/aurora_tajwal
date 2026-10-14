import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('July readiness census refuses a non-main gx-qa-a database.')
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
const rows: Array<Record<string, unknown>> = []
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })

try {
  const page = await loginAs(context, 'U-121', config)
  for (const date of dates) {
    try {
      const readiness = await t2.readDailySheetReadiness(page, {
        date,
        site: 'الفوسفات — الشيدية',
        department: 'الفوسفات',
      }, { config })
      const counts = readiness.blockers.reduce<Record<string, number>>((byKind, blocker) => {
        byKind[blocker.kind] = (byKind[blocker.kind] ?? 0) + 1
        return byKind
      }, {})
      rows.push({
        date,
        status: 'READ',
        ready: readiness.ready,
        signDisabled: readiness.signDisabled,
        blockerCount: readiness.blockers.length,
        blockerKinds: counts,
        blockers: readiness.blockers.map((blocker) => ({
          kind: blocker.kind,
          alias: aliasOf(blocker.employee.display_name),
          day: blocker.day,
          hasResolutionLink: Boolean(blocker.resolution?.href),
        })),
      })
    } catch (error) {
      const errorKind = error instanceof HarnessError || error instanceof ProductError
        ? error.kind
        : error instanceof Error ? error.name : 'UnknownError'
      rows.push({
        date,
        status: 'NON_PASS',
        class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
        errorKind,
        httpStatus: error instanceof ProductError ? error.status ?? null : null,
      })
    }
  }
  const summary = {
    case: 'July whole-month T-2 readiness census',
    database: config.expectedDb,
    actor: 'U-121',
    datesRead: rows.filter((row) => row.status === 'READ').length,
    nonPasses: rows.filter((row) => row.status !== 'READ').length,
    readyDates: rows.filter((row) => row.status === 'READ' && row.ready === true).length,
    blockedDates: rows.filter((row) => row.status === 'READ' && row.ready === false).length,
    dates: rows,
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/july-readiness-census.json`, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ ...summary, dates: rows.map(({ date, status, ready, blockerCount, blockerKinds, class: failureClass, errorKind }) => ({ date, status, ready, blockerCount, blockerKinds, class: failureClass, errorKind })) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
