import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Post-close T-7 read-back refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const inventory = JSON.parse(readFileSync(`${runDir}/data/t7-queue-inventory.json`, 'utf8'))
const target = inventory.inventory.find((item: any) => item.kind === 'unpaired_punch')?.sqlRows.find((row: any) => row.alias === 'QA-E04' && row.date === '2026-07-22')
const actor = 'QA-R03-OT-AUTH'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const list = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-readback' })
  const row = list.rows.find((item: any) => item.id === target.id)
  const detail = row ? await t7.openItem(page, { id: target.id }, { config }) : null
  const result = {
    database: config.expectedDb, actor, alias: 'QA-E04', date: '2026-07-22', kind: 'unpaired_punch',
    rowVisible: !!row, rowStatus: row?.status ?? null, periodClosed: detail?.period_closed ?? null,
    detailStatus: detail?.status ?? null, resolution: detail?.resolution ?? detail?.resolution_code ?? null,
  }
  writeFileSync(`${runDir}/data/c-postclose-t7-readback.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
