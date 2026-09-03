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
// `pnpm -C api test -- <path>` does NOT filter. `test` is `vitest run`, so pnpm hands the
// path across the `--` and vitest 4 treats it as a passthrough argument rather than as a
// file filter: the command runs the ENTIRE suite and prints a header claiming it ran one
// directory. Phase 1's gate never noticed, because the whole suite was green and the wrong
// thing passing looks exactly like the right thing passing (P2-T03).
//
// `pnpm exec vitest run <path>` reaches vitest's own argv, where a bare path IS the filter.
execFileSync('pnpm', ['-C', 'api', 'exec', 'vitest', 'run', `test/gates/p${phase}`], {
  cwd: root,
  stdio: 'inherit',
})

const gate = readFileSync(resolve(root, 'docs/phases', folder, 'gate.md'), 'utf8')
const manual = gate.slice(gate.indexOf('## 3. Manual'))
console.log(`\n=== manual checklist — docs/phases/${folder}/gate.md ===\n`)
console.log(manual)
