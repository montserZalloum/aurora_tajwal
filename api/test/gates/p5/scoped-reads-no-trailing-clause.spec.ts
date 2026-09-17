import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * `P5-FIX-10` — the static guard for FIX-04's defect class (PD-420).
 *
 * `kernel/iam/index.ts` `scoped()` appends the tenancy predicate to the statement TEXT
 * it is handed (`… AND legal_entity_id IN ($n)`). A text whose top level ends in
 * `ORDER BY` or `LIMIT` therefore parses as `ORDER BY col AND legal_entity_id IN (…)`
 * — 42804 «argument of AND must be type boolean» — and the route answers 500. FIX-04
 * fixed six such reads and pinned them by route (`scoped-reads-order.spec.ts`); the
 * gate walk found a seventh (`GET /payroll/payslips/{person}/assembled`,
 * `run/reads.ts` `assembled`) and an eighth (`cycles/service.ts`'s accounting-period
 * lookup). A route-by-route pin cannot close the class; this scan does: EVERY
 * `scoped({ text: \`…\` })` literal in `api/src` whose top-level text carries `ORDER BY`
 * or `LIMIT` fails here. Sort in memory, or wrap the ordered statement in a subquery.
 *
 * ## §2.5 A
 * - **Red for the right reason.** Two sites at HEAD; the list below names them.
 * - **Reaches the writer.** The scan reads the source the build ships.
 * - **Golden not from the SUT.** The forbidden shape is `scoped()`'s own contract.
 * - **Negative control.** A `LIMIT` inside a parenthesised subquery is allowed (the
 *   predicate lands after the outer WHERE) — the scan tracks parenthesis depth.
 */

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) out.push(full)
  }
  return out
}

/** The `scoped({ text: \`…\` …` literals whose top-level text ends in an ORDER BY / LIMIT. */
export function scopedTextsWithTrailingClause(root: string): string[] {
  const offenders: string[] = []
  for (const file of walk(root, [])) {
    const source = readFileSync(file, 'utf8')
    const pattern = /scoped\(\s*\{\s*text:\s*`([^`]*)`/g
    for (const match of source.matchAll(pattern)) {
      const text = match[1] ?? ''
      const last = Math.max(text.lastIndexOf('ORDER BY'), text.lastIndexOf('LIMIT'))
      if (last < 0) continue
      const before = text.slice(0, last)
      const depth = (before.match(/\(/g)?.length ?? 0) - (before.match(/\)/g)?.length ?? 0)
      if (depth === 0) {
        const line = source.slice(0, match.index ?? 0).split('\n').length
        offenders.push(`${relative(root, file)}:${line}`)
      }
    }
  }
  return offenders.sort()
}

describe('p5 gate · no scoped() statement carries a top-level ORDER BY / LIMIT (PD-420)', () => {
  it('every scoped text is a bare WHERE the tenancy predicate can extend', () => {
    const root = join(process.cwd(), 'src')
    expect(scopedTextsWithTrailingClause(root), 'sort in memory, or subquery the ordered statement').toEqual([])
  })
})
