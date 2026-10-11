import { readFileSync } from 'node:fs'

const leftPath = process.argv[2]
const rightPath = process.argv[3]
if (!leftPath || !rightPath) throw new Error('Pass two deterministic readback JSON files to compare.')
type Readback = { database: string; migrationHead: number; rowCounts: Record<string, number>; configValues: Record<string, unknown> }
const left = JSON.parse(readFileSync(leftPath, 'utf8')) as Readback
const right = JSON.parse(readFileSync(rightPath, 'utf8')) as Readback
const stable = (value: Readback) => JSON.stringify({ migrationHead: value.migrationHead, rowCounts: value.rowCounts, configValues: value.configValues })
if (stable(left) !== stable(right)) {
  const differentTables = Object.keys(left.rowCounts).filter((key) => left.rowCounts[key] !== right.rowCounts[key])
  const differentConfig = Object.keys(left.configValues).filter((key) => JSON.stringify(left.configValues[key]) !== JSON.stringify(right.configValues[key]))
  throw new Error(`Deterministic setup readbacks differ: rowCounts=${differentTables.join(',') || 'none'} config=${differentConfig.join(',') || 'none'}.`)
}
process.stdout.write(`READBACKS EQUAL PASS ${left.database} == ${right.database} migration=${left.migrationHead}\n`)
