import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p2, p3, p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const output = path.join(config.runDir, 'data/gx-b1-r2-g20-recompute.json')
const artifact = JSON.parse(readFileSync(output, 'utf8')) as Record<string, any>
const first = JSON.parse(readFileSync(path.join(config.runDir, 'data/gx-b1-r2-first-p2.json'), 'utf8')) as { firstRun: { id: string } }
const readbacks = (artifact.recomputes as Array<Record<string, any>>).map((item) => item.result?.readback).filter(Boolean) as Array<{ id: string; sequence: number; kind: 'audit' | 'post_audit' | 'payment' }>
const byKey = new Map((artifact.recomputes as Array<Record<string, any>>).map((item) => [item.key, item.result?.readback]))
const audit2 = byKey.get('audit-recompute') as { id: string; sequence: number; kind: 'audit' }
const postAudit = byKey.get('post-audit') as { id: string; sequence: number; kind: 'post_audit' }
const payment1 = byKey.get('payment') as { id: string; sequence: number; kind: 'payment' }
const payment2 = byKey.get('payment-recompute') as { id: string; sequence: number; kind: 'payment' }
assert.deepEqual([audit2?.kind, postAudit?.kind, payment1?.kind, payment2?.kind], ['audit', 'post_audit', 'payment', 'payment'])
const chronological = [
  { id: first.firstRun.id, sequence: 1, kind: 'audit' as const },
  audit2,
  postAudit,
  payment1,
  payment2,
]
assert.equal(chronological.length, 5)
assert.equal(readbacks.length, 4)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const pairs: Array<Record<string, unknown>> = []
  for (let index = 1; index < chronological.length; index += 1) {
    const before = chronological[index - 1]!
    const after = chronological[index]!
    const diff = await p3.readComparison(page, {
      before: { kind: before.kind, sequence: before.sequence },
      after: { kind: after.kind, sequence: after.sequence },
    }, { config, evidence: 'none' })
    pairs.push({ from: { kind: before.kind, sequence: before.sequence }, to: { kind: after.kind, sequence: after.sequence }, diff })
  }
  artifact.comparisons = pairs
  artifact.comparisonNote = 'P-3 comparisons were re-read in actual kind transition order; sequence numbers are scoped to version kind.'
  artifact.p2Runs = await p2.readRuns(page, {}, { config, evidence: 'none' })

  const reads: Array<Record<string, unknown>> = []
  const targets = [
    ...chronological.map((run) => ({ alias: 'E25', run, evidence: run.kind === 'payment' && run.sequence === 2 || run.kind === 'audit' && run.sequence === 1 ? 'shot' as const : 'none' as const })),
    { alias: 'E20', run: chronological[0]!, evidence: 'none' as const },
    { alias: 'E20', run: payment2, evidence: 'none' as const },
    { alias: 'E40', run: chronological[0]!, evidence: 'none' as const },
    { alias: 'E40', run: payment2, evidence: 'shot' as const },
  ]
  for (const target of targets) {
    const result = await p4.readPayslip(page, { person: target.alias, month: '2026-07', version: target.run.id }, {
      config,
      evidence: target.evidence,
      ...(target.evidence === 'shot' ? { evidenceKey: `GX-B1-R2-G20-P4-${target.alias}-${target.run.kind}-${target.run.sequence}` } : {}),
    })
    reads.push({ alias: target.alias, versionKind: target.run.kind, sequence: target.run.sequence, selectedVersion: result.version, status: result.status, net: result.net, lines: result.lines })
  }
  artifact.p4Reads = reads
  artifact.p4VersionReadback = 'P-4 displayed all five E25 run versions plus the previous/current E20 and E40 versions by selecting the visible run versions through the shared readPayslip action.'
  writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`)
  console.log(JSON.stringify({ output, p3Pairs: pairs.length, p4Reads: reads.length, p3Rows: pairs.map((pair) => (pair.diff as any).totalRowCount) }))
} finally {
  await closeContext(context, { config })
  await browser.close()
}
