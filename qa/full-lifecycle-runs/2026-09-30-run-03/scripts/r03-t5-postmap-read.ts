import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-5 readback refuses a non-R03 database.')
const imported = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t5-import.json', 'utf8')) as { fileName: string; confirmation: { batchId: string } }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const report = await t5.readCleaningReport(page, { sourceFileName: imported.fileName, batchId: imported.confirmation.batchId }, {
    config, evidence: 'shot', evidenceKey: 'B-t5-postmap-cleaning-report',
  })
  const badgesRaw = readonlyQuery(
    `SELECT json_build_object('open',count(*) FILTER (WHERE status='open'),'mapped',count(*) FILTER (WHERE status='mapped'),'punchCountMapped',COALESCE(sum(punch_count) FILTER (WHERE status='mapped'),0)) FROM unresolved_badge_sighting WHERE device_serial='QA-PHX-R03-D1'`,
    { name: 'b-t5-postmap-badges', config },
  ).result.trim()
  const badges = JSON.parse(badgesRaw) as { open: number; mapped: number; punchCountMapped: number }
  const safe = {
    actor: 'QA-R03-OT-AUTH',
    sourceFileName: imported.fileName,
    batchId: imported.confirmation.batchId,
    report: {
      status: report.status,
      totals: report.totals,
      ruleGroups: report.ruleGroups,
      visibleTiles: report.visibleTiles,
      quarantineRowsVisible: report.quarantineRowsVisible,
      classificationStatusText: report.classificationStatusText,
    },
    badges,
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t5-postmap-readback.json', `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`T-5 post-map status=${report.status} mappedBadges=${badges.mapped} openBadges=${badges.open} classified=${report.classificationStatusText}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
