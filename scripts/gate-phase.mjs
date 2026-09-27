// `pnpm gate:phase <n>` — runs the phase's automated gate specs, then prints the
// manual checklist from docs/phases/phase-<n>-*/gate.md (ORCHESTRATION.md §5).
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const phase = process.argv[2]
if (!/^[0-8]$/.test(phase ?? '')) {
  console.error('usage: pnpm gate:phase <0-8>')
  process.exit(2)
}

const root = resolve(import.meta.dirname, '..')
const folder = readdirSync(resolve(root, 'docs/phases')).find((d) =>
  d.startsWith(`phase-${phase}-`),
)
if (!folder) {
  console.error(`no docs/phases/phase-${phase}-* folder`)
  process.exit(2)
}

console.log(`\n=== automated: api/test/gates/p${phase} ===\n`)
// The API test wrapper removes pnpm's literal `--` before Vitest reads its spec filter.
execFileSync('pnpm', ['-C', 'api', 'test', `test/gates/p${phase}`], {
  cwd: root,
  stdio: 'inherit',
})

const gate = readFileSync(resolve(root, 'docs/phases', folder, 'gate.md'), 'utf8')
const manual = gate.slice(gate.indexOf('## 3. Manual'))
console.log(`\n=== manual checklist — docs/phases/${folder}/gate.md ===\n`)
console.log(manual)
