import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) throw new HarnessError('T-6 inspection requires CEM05 guarded stack.')
const queue = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cem05-queue-details.json'), 'utf8')) as { items: Array<Record<string, any>>; globalOver16Items: Array<Record<string, any>> }
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as { persons: Array<{ alias: string; personId: string }> }
const expected = JSON.parse(readFileSync(path.join(config.runDir, 'calc/expected.json'), 'utf8')) as { employees: Array<{ alias: string; expected_classification_by_day: Array<{ date: string; actual_hours: string | null }> }> }
const aliasByPerson = new Map(world.persons.map(person => [person.personId, person.alias]))
const expectedByKey = new Map(expected.employees.flatMap(employee => employee.expected_classification_by_day.map(day => [`${employee.alias}:${day.date}`, day.actual_hours === null ? null : Number(day.actual_hours)] as const)))
const probeMap = new Map<string, { alias: string; date: string; kinds: string[]; queueIds: string[] }>()
const add = (alias: string, date: string, kind: string, id: string) => {
  const key = `${alias}:${date}`; const current = probeMap.get(key) ?? { alias, date, kinds: [], queueIds: [] }
  current.kinds.push(kind); current.queueIds.push(id); probeMap.set(key, current)
}
for (const item of queue.items.filter(item => item.kind === 'over_20h_span')) add(String(item.alias), String(item.entryDate), 'over_20h_span', String(item.id))
for (const item of queue.globalOver16Items) {
  const alias = aliasByPerson.get(String(item.personId ?? ''))
  if (alias) add(alias, String(item.entryDate), 'over_16h_person_day', String(item.id))
}
const probes = [...probeMap.values()].map(row => ({ ...row, expectedHours: expectedByKey.get(`${row.alias}:${row.date}`) ?? null }))
if (probes.length !== 23 || probes.some(row => row.expectedHours === null)) throw new HarnessError('CONFIGURATION', `T-6 inspection plan expected 23 person-days; got ${probes.length}.`)
const progressPath = path.join(config.runDir, 'data/stage2-cem05-long-span-source-progress.json')
const progress = existsSync(progressPath) ? JSON.parse(readFileSync(progressPath, 'utf8')) as { readbacks: Array<Record<string, any>> } : { readbacks: [] }
const done = new Map(progress.readbacks.map(row => [`${row.alias}:${row.date}`, row]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  for (const probe of probes) {
    if (done.has(`${probe.alias}:${probe.date}`)) continue
    try {
      const evidence = probe.alias === 'M01' && probe.date === '2026-05-19'
      const result = await t6.readPunchesForPersonDay(page, { alias: probe.alias, date: probe.date }, evidence
        ? { config, evidence: 'shot', evidenceKey: 'stage2-t6-cem05-long-span-18h-inspection' } : { config })
      const pairs = result.pairs as Array<{ duration_seconds?: number; entry_date?: string; crosses_midnight?: boolean }>
      done.set(`${probe.alias}:${probe.date}`, { ...probe, rawPunchRows: result.rows.length, pairs, totals: result.totals,
        durationHours: pairs.map(pair => Number(pair.duration_seconds ?? 0) / 3600), matchedOnePair: pairs.length === 1 && Number(pairs[0]?.duration_seconds ?? 0) === Number(probe.expectedHours) * 3600,
        repairModes: result.repairModes, formFields: result.formFields, inspection: 'Read-only T-6 source inspection; no repairMode selected.' })
    } catch (error) {
      done.set(`${probe.alias}:${probe.date}`, { ...probe, readError: error instanceof Error ? `${error.name}: ${error.message}` : String(error), classification: 'harness (T-6 read timeout/selector); no source change' })
    }
    const readbacks = [...done.values()]
    mkdirSync(path.dirname(progressPath), { recursive: true, mode: 0o700 })
    writeFileSync(progressPath, `${JSON.stringify({ database: config.expectedDb, expectedCount: probes.length, readbacks }, null, 2)}\n`, { mode: 0o600 })
  }
} finally { await closeContext(context); await browser.close() }
const readbacks = [...done.values()]
const report = { database: config.expectedDb, actor: 'U-140/project manager; T-6 source inspection opened from T-7 correction path.',
  attemptedAction: 'Read each unique over_16h_person_day / over_20h_span person-day in T-6; no segment or pair was changed.',
  counts: { uniquePersonDays: probes.length, readbacks: readbacks.filter(row => !row.readError).length,
    readErrors: readbacks.filter(row => row.readError).length, onePairMatches: readbacks.filter(row => row.matchedOnePair === true).length },
  classification: 'Synthetic spans remain source input. No correction was made because the XLSX supplies whole-day hours only and the pair start/end clock choices are synthetic; a correction would alter the input rather than repair device noise.',
  readbacks, queueItems: queue.items.filter(item => item.kind === 'over_20h_span').map(item => ({ id: item.id, alias: item.alias, date: item.entryDate, kind: item.kind })) }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-long-span-source.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, counts: report.counts, errors: readbacks.filter(row => row.readError).map(row => ({ alias: row.alias, date: row.date, error: row.readError })) })}\n`)
