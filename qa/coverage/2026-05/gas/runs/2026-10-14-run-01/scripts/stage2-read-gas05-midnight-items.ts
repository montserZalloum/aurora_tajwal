import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gas05_202605' || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 midnight item read requires the guarded DB and ports 3620/4793.')
}
const runDir = config.runDir
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gas05-may29-readiness.json'), 'utf8')) as {
  readiness: { blockers: Array<{ kind: string; employee: { employee_number: string }; day: string; resolution?: { href?: string } }> }
}
const blockers = readiness.readiness.blockers
if (blockers.length !== 3 || blockers.some(row => row.kind !== 'midnight_ph_choice' || row.day !== '2026-05-29' || !row.resolution?.href)) {
  throw new HarnessError('CONFIGURATION', `May 29 readiness no longer has the three linked midnight choices: ${JSON.stringify(blockers)}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const items: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [index, blocker] of blockers.entries()) {
    const id = new URL(blocker.resolution!.href!, 'http://tajwal.invalid').searchParams.get('item')
    if (!id) throw new HarnessError('CONFIGURATION', `Readiness link has no item ID: ${blocker.resolution!.href}.`)
    const detail = await t7.openDeepLinkedItem(page, { id }, index === 0 || index === blockers.length - 1
      ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage2-t7-gas05-midnight-first-detail' : 'stage2-t7-gas05-midnight-last-detail' }
      : { config })
    if (detail.id !== id || detail.kind !== 'midnight_ph_choice') throw new HarnessError('DATABASE', `Readiness link opened an unexpected queue item: ${JSON.stringify({ id, detail })}.`)
    const candidates = await Promise.all(['overtime_first', 'basic_first'].map(async source => {
      const control = page.getByTestId(`t7-midnight-ph-candidate-${source}`)
      return { source, count: await control.count(), visible: await control.isVisible().catch(() => false),
        text: await control.innerText().catch(() => ''), checked: await control.isChecked().catch(() => null) }
    }))
    const reasonOptions = await page.getByTestId('t7-midnight-ph-reason').locator('option').evaluateAll(nodes => nodes.map(node => ({
      value: node.getAttribute('value') ?? '', text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })))
    items.push({ id, kind: detail.kind, aliasByEmployeeNumber: blocker.employee.employee_number,
      day: blocker.day, href: blocker.resolution?.href, detail, candidates, reasonOptions })
  }
} finally { await closeContext(context); await browser.close() }
const report = { database: config.expectedDb, actor: 'U-140 / entity-scoped project manager', source: 'T-2 readiness resolution links; item details opened individually through shared T-7 deep-link action.', items }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gas05-midnight-item-details.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, items: items.map(item => ({ id: item.id, alias: item.aliasByEmployeeNumber,
  candidates: item.candidates, reasonOptions: item.reasonOptions, renderedText: (item.detail as any).renderedText })) })}\n`)
