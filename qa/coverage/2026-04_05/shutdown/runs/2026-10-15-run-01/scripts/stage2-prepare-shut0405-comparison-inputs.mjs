import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const runDir = path.resolve('qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01')
const expectedPath = path.join(runDir, 'calc/expected.json')
const expected = JSON.parse(readFileSync(expectedPath, 'utf8'))
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8'))
const worldAliases = new Set(world.people.map(person => person.alias))
const subsetAliases = expected.subset?.aliases
if (!Array.isArray(subsetAliases) || subsetAliases.length !== 41
  || subsetAliases.some(alias => !worldAliases.has(alias))
  || [...worldAliases].some(alias => !subsetAliases.includes(alias))) {
  throw new Error('SHUT0405 comparator inputs refused: REF subset aliases do not exactly match the 41 alias world.')
}
const selected = expected.employees.filter(employee => subsetAliases.includes(employee.alias))
if (selected.length !== 41) throw new Error(`SHUT0405 expected subset resolved ${selected.length} employees, expected 41.`)
const output = { ...expected, employees: selected, subset: { ...expected.subset, filter_source: 'calc/expected.json subset.aliases' } }
const dataDir = path.join(runDir, 'data')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(dataDir, 'stage2-shut0405-expected-subset.json'), `${JSON.stringify(output)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/billing.json'), `${JSON.stringify({ meta: {
  source: 'not in scope for this payroll-only Shutdown run',
  status: 'not exercised',
  reason: 'Orchestrator ruling 1 excludes work package, A-4 and B-1; no billable input exists.',
}, days: [] }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ sourceExpected: expectedPath, selectedPeople: selected.length,
  aliases: subsetAliases, subsetHoursShare: expected.subset.hours_share, subsetGrossShare: expected.subset.gross_share,
  output: path.join(dataDir, 'stage2-shut0405-expected-subset.json'), billing: path.join(runDir, 'system/billing.json') })}\n`)
