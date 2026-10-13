import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 T-7 long-span inspection requires the guarded main DB and ports 3600/4773.')
}
const dbRead = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cem05-queue-details.json'), 'utf8')) as {
  database: string; items: Array<Record<string, any>>; globalOver16Items: Array<Record<string, any>>
}
if (dbRead.database !== config.expectedDb) throw new HarnessError('CONFIGURATION', 'CEM05 long-span detail read requires the matching queue DB readback.')
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as { persons: Array<{ alias: string; personId: string }> }
const aliasByPerson = new Map(world.persons.map(person => [person.personId, person.alias]))
const byId = new Map<string, { id: string; kind: string; alias: string | null; date: string; origin: string }>()
for (const row of dbRead.items.filter(row => row.kind === 'over_20h_span')) {
  byId.set(String(row.id), { id: String(row.id), kind: String(row.kind), alias: row.alias ?? null, date: String(row.entryDate ?? ''), origin: 'site-filtered T-7 list + read-only DB' })
}
for (const row of dbRead.globalOver16Items) {
  byId.set(String(row.id), { id: String(row.id), kind: 'over_16h_person_day', alias: aliasByPerson.get(String(row.personId)) ?? null,
    date: String(row.entryDate ?? ''), origin: 'T-7 rail count + read-only DB global item; site_id is null' })
}
const wanted = [...byId.values()]
if (wanted.length !== 37) throw new HarnessError('CONFIGURATION', `Expected 18 over_20h_span and 19 over_16h_person_day IDs, got ${wanted.length}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const details: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const item of wanted) {
    try {
      const detail = await t7.openDeepLinkedItem(page, { id: item.id }, item.kind === 'over_16h_person_day' && !details.some(row => row.kind === item.kind)
        ? { config, evidence: 'shot', evidenceKey: 'stage2-t7-cem05-over16-detail' }
        : { config })
      const controls = await t7.readResolutionControls(page, {}, { config })
      details.push({ item, detail, controls, detailRead: 'PASS' })
    } catch (error) {
      details.push({ item, detailRead: 'FAIL', errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        errorName: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : String(error) })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-7 item detail reader',
  source: 'Deep-linked every 18 site-listed over_20h_span item and every 19 global over_16h_person_day item; no queue resolution was submitted.',
  counts: { wanted: wanted.length, detailRead: details.filter(row => row.detailRead === 'PASS').length, errors: details.filter(row => row.detailRead === 'FAIL').length },
  details,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-long-span-details.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, counts: report.counts, samples: details.slice(0, 4).map(row => {
  const detail = row.detail as Record<string, unknown> | undefined
  return { kind: row.item && (row.item as { kind?: string }).kind, id: row.item && (row.item as { id?: string }).id, detailRead: row.detailRead, controls: row.controls, text: detail?.renderedText ?? row.message }
}) })}\n`)
