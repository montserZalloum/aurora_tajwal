import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const runDir = path.resolve(scriptDir, '..')
const worktree = path.resolve(runDir, '../../../../../../')
const sourcePath = path.join(worktree, 'qa/coverage/2026-04_05/shutdown/reference/setup-inputs.md')
const manifestPath = path.join(worktree, 'qa/coverage/2026-04_05/shutdown/punches/manifest.json')
const markdown = readFileSync(sourcePath, 'utf8')
const lines = markdown.split(/\r?\n/)
const headerIndex = lines.findIndex((line) => line.startsWith('| Alias | Row(s) |'))
if (headerIndex < 0) throw new Error('SHUT0405 setup-inputs contract table header was not found.')

const cells = (line) => line.split('|').slice(1, -1).map((value) => value.trim())
const parseRows = (source) => {
  const match = [...source.matchAll(/D(\d+)\s+(blank|\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g)]
  return match.map((row) => ({
    sourceRow: Number(row[1]),
    workbookRate: row[2] === 'blank' ? null : Number(row[2]),
    rateSystemReceives: Number(row[3]),
  }))
}
const people = []
for (const line of lines.slice(headerIndex + 2)) {
  if (!line.startsWith('|')) break
  const row = cells(line)
  if (row.length < 12 || !/^S\d{3}$/.test(row[0])) continue
  const sourceRows = row[1].split(',').map(Number)
  const twinMatch = row[6].match(/^(\d{4}-\d{2}-\d{2})\s+(\d+(?:\.\d+)?)→(\d+(?:\.\d+)?)(?:\s+\(same rate\))?$/)
  const rateRows = parseRows(row[5])
  const segments = [...row[7].matchAll(/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})/g)]
    .map((segment) => ({ start: segment[1], end: segment[2] }))
  const jobTitle = row[4] === '(blank)' ? null : row[4]
  const route = row[10].includes('routing=on_salary')
    ? 'on_salary'
    : row[10].includes('نقدي') ? 'cash'
      : row[10].includes('علاونة') ? 'exchange_house' : null
  const twin = twinMatch ? { effectiveFrom: twinMatch[1], oldRate: Number(twinMatch[2]), newRate: Number(twinMatch[3]) } : null
  const openingRate = twin?.oldRate ?? rateRows[0]?.rateSystemReceives
  if (!sourceRows.length || !rateRows.length || !segments.length || openingRate === undefined || route === null) {
    throw new Error(`SHUT0405 setup-inputs row is incomplete for ${row[0]}.`)
  }
  people.push({
    alias: row[0],
    sourceRows,
    contractStart: row[2],
    contractEnd: row[3],
    normalizedJob: jobTitle,
    jobTitle: jobTitle ?? 'غير محدد',
    jobTitleConvention: jobTitle ? null : 'Source job title is blank; use explicit placeholder «غير محدد» in E-3.',
    rateRows,
    openingDailyRate: openingRate,
    twin,
    segments,
    AR: Number(row[8]),
    AS: Number(row[9]),
    sourceRouting: route,
    p9Routing: route === 'on_salary' ? 'على_راتبه' : 'direct',
    sourceDocumentKey: `المباشرات row ${sourceRows[0]}`,
  })
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const badgeMap = manifest.alias_to_synthetic_badge ?? {}
if (manifest.client !== 'shutdown' || manifest.period !== '2026-04_05' || manifest.source_employee_count !== 41) {
  throw new Error('SHUT0405 punch manifest scope differs from the shutdown subset.')
}
for (const person of people) {
  person.badge = badgeMap[person.alias]
  if (person.badge !== `SHT-${person.alias}`) throw new Error(`SHUT0405 manifest badge mismatch for ${person.alias}.`)
}

const aliases = people.map((person) => person.alias)
const twinAliases = people.filter((person) => person.twin).map((person) => person.alias)
const advancePeople = people.filter((person) => person.AR > 0)
const checks = {
  people: people.length,
  aliasesUnique: new Set(aliases).size,
  rosterSegments: people.reduce((count, person) => count + person.segments.length, 0),
  twinAliases,
  positiveArCount: advancePeople.length,
  positiveArTotal: advancePeople.reduce((sum, person) => sum + person.AR, 0),
  positiveAsCount: people.filter((person) => person.AS > 0).length,
  onSalaryCount: people.filter((person) => person.sourceRouting === 'on_salary').length,
  exchangeHouseCount: people.filter((person) => person.sourceRouting === 'exchange_house').length,
}
if (checks.people !== 41 || checks.aliasesUnique !== 41 || checks.rosterSegments !== 52
  || checks.positiveArCount !== 30 || checks.positiveArTotal !== 3540 || checks.onSalaryCount !== 3
  || twinAliases.sort().join(',') !== 'S014,S027,S085,S164,S260,S263') {
  throw new Error(`SHUT0405 input validation failed: ${JSON.stringify(checks)}.`)
}
if (people.some((person) => person.contractEnd !== '2026-05-17' || !Number.isFinite(person.AR) || !Number.isFinite(person.AS))) {
  throw new Error('SHUT0405 input rows have an invalid date or deduction amount.')
}

const outputPath = path.join(runDir, 'data/stage1b-inputs.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify({
  source: 'reference/setup-inputs.md §§ One-cycle UI workflow + Contract input table (subset); punches/manifest.json',
  conventions: { start: 'Earlier of memo start and first worked day, or first worked day when no memo; source table dates used.',
    rateMissing: { S113: 17, S273: 17, S292: 20 }, end: '2026-05-17', noWorkPackage: true,
    routing: 'cash and exchange-house route to direct because P-9 offers only direct and on-salary.',
    placeholderJob: 'غير محدد for S292 because the source normalized job is blank.' },
  checks,
  people,
}, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`SHUT0405 stage1b input parse PASS ${JSON.stringify(checks)} output=data/stage1b-inputs.json\n`)
