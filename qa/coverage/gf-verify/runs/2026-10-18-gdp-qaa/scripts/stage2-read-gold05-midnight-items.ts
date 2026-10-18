import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveShot } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 midnight item read requires the guarded qaa DB and ports 3761/4961.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { nameAr: string }; department: { nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const items: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  const readiness = await t2.readDailySheetReadiness(page, {
    date: '2026-05-30', site: world.scope.site.nameAr, department: world.scope.department.nameAr,
  }, { config }) as any
  const blockers = readiness.blockers as Array<any>
  if (blockers.length !== 3 || blockers.some(row => row.kind !== 'midnight_ph_choice' || row.day !== '2026-05-30' || !row.resolution?.href)) {
    throw new HarnessError('CONFIGURATION', `May 30 readiness no longer has the three linked midnight choices.`)
  }
  for (const [index, blocker] of blockers.entries()) {
    const href = blocker.resolution!.href!
    const id = new URL(href, 'http://tajwal.invalid').searchParams.get('item')
    if (!id) throw new HarnessError('CONFIGURATION', `Readiness link has no item ID: ${href}.`)
    const detail = await t7.openDeepLinkedItem(page, { id }, { config })
    if (index === 0 || index === blockers.length - 1) await saveShot(page, world.persons.find(person =>
      person.jobNumber === blocker.employee.employee_number)?.alias ?? 'D01', index === 0
      ? 'stage2-t7-gold05-midnight-first-detail' : 'stage2-t7-gold05-midnight-last-detail')
    if (detail.id !== id || detail.kind !== 'midnight_ph_choice') {
      throw new HarnessError('DATABASE', `Readiness link opened an unexpected queue item: ${JSON.stringify({ id, detail })}.`)
    }
    const candidates = await Promise.all(['overtime_first', 'basic_first'].map(async source => {
      const control = page.getByTestId(`t7-midnight-ph-candidate-${source}`)
      return { source, count: await control.count(), visible: await control.isVisible().catch(() => false),
        text: await control.innerText().catch(() => ''), checked: await control.isChecked().catch(() => null) }
    }))
    const reasonOptions = await page.getByTestId('t7-midnight-ph-reason').locator('option').evaluateAll(nodes => nodes.map(node => ({
      value: node.getAttribute('value') ?? '', text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })))
    items.push({ id, kind: detail.kind, alias: world.persons.find(person => person.jobNumber === blocker.employee.employee_number)?.alias ?? null,
      employeeNumber: blocker.employee.employee_number, day: blocker.day, href, detail, candidates, reasonOptions })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'U-140 / entity-scoped project manager',
  source: 'T-2 readiness resolution links; each BR-5a item opened individually through the shared T-7 deep-link action.', items }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-midnight-item-details.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, items: items.map(item => ({ alias: item.alias,
  date: item.day, kind: item.kind, candidateCount: (item.candidates as Array<Record<string, unknown>>).length,
  reasonOptionCount: (item.reasonOptions as Array<Record<string, unknown>>).length })) })}\n`)
