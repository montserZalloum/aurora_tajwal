import path from 'node:path'
import { readFileSync } from 'node:fs'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { saveData, saveShot, traceIdentifiers } from './gdpa-helpers.js'

const config = loadConfig()
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { nameAr: string }; department: { nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
const aliasByNumber = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-SUPERVISOR' })
try {
  const page = await loginAs(context, 'QA-GOLD05-SUPERVISOR', config)
  const readiness = await t2.readDailySheetReadiness(page, { date: '2026-05-30', site: world.scope.site.nameAr,
    department: world.scope.department.nameAr, allowEmpty: true }, { config }) as any
  const blockers = readiness.blockers.map((row: any) => {
    const alias = aliasByNumber.get(row.employee.employee_number) ?? null
    if (row.resolution?.href) {
      const item = new URL(row.resolution.href, 'http://tajwal.invalid').searchParams.get('item')
      if (item) traceIdentifiers.push(item)
    }
    return { alias, kind: row.kind, date: row.day, hasResolutionRoute: Boolean(row.resolution?.href) }
  })
  await saveShot(page, 'D01', 'stage2-t2-may30-readiness-discovery')
  const report = { database: config.expectedDb, date: '2026-05-30', ready: readiness.ready,
    blockers, signControlPresent: readiness.signControlPresent, signDisabled: readiness.signDisabled,
    sqlEvidence: null, evidence: 'screenshots/stage2-t2-may30-readiness-discovery.png' }
  saveData('stage2-may30-readiness-discovery', report)
  process.stdout.write(`${JSON.stringify(report)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
