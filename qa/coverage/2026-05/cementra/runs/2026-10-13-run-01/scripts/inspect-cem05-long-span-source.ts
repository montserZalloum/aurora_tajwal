import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 T-6 long-span inspection requires the guarded main DB and ports 3600/4773.')
}
const dbRead = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cem05-queue-details.json'), 'utf8')) as {
  items: Array<Record<string, any>>; globalOver16Items: Array<Record<string, any>>
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as { persons: Array<{ alias: string; personId: string }> }
const expected = JSON.parse(readFileSync(path.join(config.runDir, 'calc/expected.json'), 'utf8')) as {
  employees: Array<{ alias: string; expected_classification_by_day: Array<{ date: string; actual_hours: string | null }> }>
}
const aliasByPerson = new Map(world.persons.map(person => [person.personId, person.alias]))
const hoursByKey = new Map(expected.employees.flatMap(employee => employee.expected_classification_by_day.map(day => [`${employee.alias}:${day.date}`, day.actual_hours === null ? null : Number(day.actual_hours)] as const)))
const days = new Map<string, { alias: string; date: string; kinds: string[] }>()
for (const item of dbRead.items.filter(item => item.kind === 'over_20h_span')) {
  const alias = aliasByPerson.get(String(item.personId ?? '')) ?? String(item.alias ?? '')
  const date = String(item.entryDate ?? '')
  if (alias && date) {
    const key = `${alias}:${date}`
    const current = days.get(key) ?? { alias, date, kinds: [] }
    current.kinds.push('over_20h_span'); days.set(key, current)
  }
}
for (const item of dbRead.globalOver16Items) {
  const alias = aliasByPerson.get(String(item.personId ?? ''))
  const date = String(item.entryDate ?? '')
  if (alias && date) {
    const key = `${alias}:${date}`
    const current = days.get(key) ?? { alias, date, kinds: [] }
    current.kinds.push('over_16h_person_day'); days.set(key, current)
  }
}
const probes = [...days.values()].map(row => ({ ...row, expectedHours: hoursByKey.get(`${row.alias}:${row.date}`) ?? null }))
if (probes.length !== 23 || probes.some(row => row.expectedHours === null)) {
  throw new HarnessError('CONFIGURATION', `Expected 23 unique long-span person-days across both queue kinds; found ${probes.length}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const readbacks: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const probe of probes) {
    const result = await t6.readPunchesForPersonDay(page, { alias: probe.alias, date: probe.date }, {
      config,
      evidence: probe.alias === 'M01' && probe.date === '2026-05-19' ? 'shot' : 'none',
      evidenceKey: probe.alias === 'M01' && probe.date === '2026-05-19' ? 'stage2-t6-cem05-over16-18h-inspection' : undefined,
    })
    const pairs = result.pairs as Array<{ duration_seconds?: number; entry_date?: string; crosses_midnight?: boolean }>
    readbacks.push({ ...probe, rawPunchRows: result.rows.length, pairs, totals: result.totals,
      durationHours: pairs.map(pair => Number(pair.duration_seconds ?? 0) / 3600),
      matchedOnePair: pairs.length === 1 && Number(pairs[0]?.duration_seconds ?? 0) === probe.expectedHours * 3600,
    })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const errors = readbacks.filter(row => row.matchedOnePair !== true)
const report = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-6 source inspection via the route named by T-7',
  attemptedAction: 'Read each of the 19 unique long-span person-days; no segment or pair was changed.',
  counts: { longSpanDays: probes.length, singlePairMatches: readbacks.length - errors.length, mismatches: errors.length },
  readbacks,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-long-span-source.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, counts: report.counts, days: readbacks.map(({ alias, date, expectedHours, durationHours, kinds }) => ({ alias, date, expectedHours, durationHours, kinds })) })}\n`)
