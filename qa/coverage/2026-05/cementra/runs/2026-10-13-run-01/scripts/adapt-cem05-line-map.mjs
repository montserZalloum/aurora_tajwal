import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const runDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(runDir, 'calc/compare-line-map.json')
const outputPath = path.join(runDir, 'data/stage2-cem05-compare-line-map-adapter.json')
const sourceBytes = readFileSync(sourcePath)
const lineMap = JSON.parse(sourceBytes.toString('utf8'))
lineMap.allowances = ['allowance_general', 'allowance_personal']
writeFileSync(outputPath, `${JSON.stringify(lineMap, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ output: outputPath, source: 'calc/compare-line-map.json', sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'), added: { allowances: lineMap.allowances } })}\n`)
