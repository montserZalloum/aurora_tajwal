import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Post-close T-7 probe refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const inventory = JSON.parse(readFileSync(`${runDir}/data/t7-queue-inventory.json`, 'utf8'))
const target = inventory.inventory.find((item: any) => item.kind === 'unpaired_punch')?.sqlRows.find((row: any) => row.alias === 'QA-E04' && row.date === '2026-07-22')
if (!target?.id) throw new Error('Saved pseudonymous T-7 inventory does not identify the R03-002 July item.')
const actor = 'QA-R03-OT-AUTH'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const listed = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-queue' })
  const rowVisible = listed.rows.some((row: any) => row.id === target.id && row.status === 'open')
  let detail: any = null
  let controlStates: Array<{ text: string; enabled: boolean }> = []
  let actionOutcome: Record<string, unknown>
  if (!rowVisible) {
    actionOutcome = { outcome: 'target not listed by T-7 after close', classification: 'product visibility / unverified decision control' }
  } else {
    detail = await t7.openItem(page, { id: target.id }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-detail' })
    controlStates = await page.getByTestId('t7-resolve').evaluateAll((items: Element[]) => items.map((item) => ({
      text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(), enabled: !(item as HTMLButtonElement).disabled,
    })))
    try {
      const response = await t7.resolveItem(page, { resolution: 'discarded' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-T7-decision' })
      actionOutcome = { outcome: 'action returned', classification: 'observe read-back', status: response.status }
    } catch (error) {
      actionOutcome = error instanceof ProductError
        ? { outcome: 'server refusal', classification: 'product response', status: error.status ?? null, kind: error.kind }
        : error instanceof HarnessError
          ? { outcome: 'UI/harness refusal', classification: 'harness or disabled control', kind: error.kind }
          : { outcome: 'no successful action', classification: 'uncertain', kind: error instanceof Error ? error.name : 'unknown' }
      await page.screenshot({ path: `${runDir}/screenshots/C-POSTCLOSE-T7-decision.png`, fullPage: true }).catch(() => undefined)
    }
  }
  const output = {
    database: config.expectedDb, actor, alias: 'QA-E04', date: '2026-07-22', kind: 'unpaired_punch', resolutionAttempted: 'discarded',
    rowVisible, periodClosed: detail?.period_closed === true, controls: controlStates, ...actionOutcome,
  }
  writeFileSync(`${runDir}/data/c-postclose-t7.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
