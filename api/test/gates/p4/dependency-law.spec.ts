import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Phase-4 gate, `gate.md` §2, row `gates/p4/dependency-law.spec.ts` — the
 * dependency law (CONVENTIONS.md §1, phase-4 spec §7 and §8, BR-15, AD-6):
 *
 *   > the import rule fails on a test file importing `api/src/money/*` from the
 *   > classification module; `packages/contracts/src/classification` exports no
 *   > `Money` type
 *
 * `classification` NEVER imports `payroll`; payroll and billing are siblings
 * reading this module's output. The priced half of the midnight choice crosses
 * the boundary through the `ClassificationPricer` interface phase 5 implements —
 * never through an import — because the one rule that survives unchanged across
 * every payroll file in the corpus (the BR-1 identity) must not be reachable
 * from the code that prices it: a classification that could read payroll's kinds
 * would quietly inherit pay-model semantics (spec §8's `standard_day_hours`
 * deviation exists for exactly this reason).
 *
 * Written with P4-T02, against a module that is still a barrel of throwing
 * stubs, for the same reason `gates/p1/title-rate-not-in-money-path.spec.ts`
 * gives: the moment this scan is worth having is the moment a lane sits down to
 * write `second-pass-midnight-ph.ts` with a JOD figure one import away. By then
 * nobody re-reads a comment. A red gate is read.
 *
 * Two detectors, each with a positive control that attempts the violation on a
 * synthetic source string (the bad fixture is rejected WITHOUT existing on
 * disk — a real fixture file would itself trip the law), a negative control so
 * the detectors cannot fire on the legitimate shape, and an anti-tautology
 * guard so a renamed directory cannot read as a clean scan. Comments are
 * stripped before scanning: documenting the law — this file's own header, the
 * barrel's — must never read as breaking it.
 */

const API_SRC = path.resolve(import.meta.dirname, '../../../src')
const REPO_ROOT = path.resolve(API_SRC, '../..')
const CLASSIFICATION_PATH = path.join(API_SRC, 'operations/classification')
const CONTRACTS_CLASSIFICATION_PATH = path.join(
  REPO_ROOT,
  'packages/contracts/src/classification',
)

/** Blanks comments while preserving line breaks (the p1 gate's walker, verbatim). */
function stripComments(source: string): string {
  let out = ''
  let index = 0
  let inBlock = false
  let inLine = false
  let quote: string | null = null

  while (index < source.length) {
    const ch = source[index]!
    const next = source[index + 1]

    if (inLine) {
      if (ch === '\n') {
        inLine = false
        out += ch
      } else {
        out += ' '
      }
      index += 1
      continue
    }

    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false
        out += '  '
        index += 2
      } else {
        out += ch === '\n' ? ch : ' '
        index += 1
      }
      continue
    }

    if (quote !== null) {
      out += ch
      if (ch === '\\') {
        out += next ?? ''
        index += 2
        continue
      }
      if (ch === quote) quote = null
      index += 1
      continue
    }

    if (ch === '/' && next === '/') {
      inLine = true
      out += '  '
      index += 2
      continue
    }
    if (ch === '/' && next === '*') {
      inBlock = true
      out += '  '
      index += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      out += ch
      index += 1
      continue
    }

    out += ch
    index += 1
  }

  return out
}

async function typeScriptFilesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await typeScriptFilesUnder(full)))
    } else if (entry.name.endsWith('.ts')) {
      files.push(full)
    }
  }
  return files
}

type Sighting = { file: string; line: number; kind: 'import' | 'money'; detail: string }

/**
 * The module specifier of every static import/export-from, dynamic import and
 * require — the comment-stripped source keeps string literals, and only string
 * literals can carry a path.
 */
const SPECIFIER_PATTERN = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"]+)['"]/g

/**
 * A specifier reaches the money module when `money` is a PATH SEGMENT of it —
 * `../../money/payroll/index.js`, `api/src/money/…`, `@/money/…`. Substring
 * matching on `money` alone would forbid a hypothetical `moneychanger.ts`
 * sibling; segment matching cannot miss `../money/` and cannot invent one.
 */
function reachesMoneyModule(specifier: string): boolean {
  return /(^|\/)money(\/|$)/.test(specifier)
}

/**
 * The money vocabulary that must never appear in CODE in either scanned tree
 * (word-bounded: `MoneyOrder` is not `Money`). `Hours` is deliberately NOT
 * listed: hours are this module's own unit and `Hours` is a contracts
 * primitive, not money.
 */
const MONEY_TOKENS = ['Money', 'MoneyScale', 'MONEY_MAX_DECIMALS', 'moneyString', 'positiveMoneyString'] as const

function sightingsIn(file: string, source: string): Sighting[] {
  const stripped = stripComments(source)
  const lines = stripped.split('\n')
  const found: Sighting[] = []

  for (const [offset, text] of lines.entries()) {
    for (const match of text.matchAll(SPECIFIER_PATTERN)) {
      const specifier = match[1]!
      if (reachesMoneyModule(specifier)) {
        found.push({ file, line: offset + 1, kind: 'import', detail: specifier })
      }
    }
    for (const token of MONEY_TOKENS) {
      if (new RegExp(`\\b${token}\\b`).test(text)) {
        found.push({ file, line: offset + 1, kind: 'money', detail: token })
      }
    }
  }
  return found
}

async function sightingsUnder(dir: string): Promise<{ files: number; sightings: Sighting[] }> {
  const files = await typeScriptFilesUnder(dir)
  const sightings: Sighting[] = []
  for (const file of files) {
    sightings.push(
      ...sightingsIn(path.relative(REPO_ROOT, file), await readFile(file, 'utf8')),
    )
  }
  return { files: files.length, sightings }
}

function report(sightings: readonly Sighting[]): string[] {
  return sightings.map((s) => `${s.kind}:${s.detail}  ${s.file}:${s.line}`)
}

describe('gate · classification never imports the money path', () => {
  it('finds no money import and no Money token under api/src/operations/classification/**', async () => {
    const { sightings } = await sightingsUnder(CLASSIFICATION_PATH)

    expect(
      report(sightings),
      'classification reached into api/src/money/** or named Money. Payroll and ' +
        'billing are SIBLINGS reading this module\'s output (BR-15, AD-6): the ' +
        'priced preview crosses through the ClassificationPricer interface phase 5 ' +
        'implements, never through an import (phase-4 spec §8).',
    ).toEqual([])
  })

  it('finds no Money type or money primitive under packages/contracts/src/classification/**', async () => {
    const { sightings } = await sightingsUnder(CONTRACTS_CLASSIFICATION_PATH)

    expect(
      report(sightings),
      'the classification contracts name a money primitive. Nothing in this ' +
        'module prices: durations are integer seconds, hours cross the wire as ' +
        'decimal strings, and priced_delta is phase 5\'s opaque payload.',
    ).toEqual([])
  })

  it('scanned real directories, so an empty scan cannot read as a clean one', async () => {
    // The anti-tautology guard. `operations/classification` holds the barrel and
    // its stub helper today; `contracts/src/classification` holds six files. A
    // rename that left either path pointing at nothing would make the two
    // assertions above `[] === []` — green through exactly the change they
    // exist to stop.
    const moduleScan = await sightingsUnder(CLASSIFICATION_PATH)
    const contractsScan = await sightingsUnder(CONTRACTS_CLASSIFICATION_PATH)

    expect(moduleScan.files, 'api/src/operations/classification/** holds the T02 barrel').toBeGreaterThanOrEqual(2)
    expect(contractsScan.files, 'packages/contracts/src/classification/** holds six files').toBeGreaterThanOrEqual(6)
  })

  it('rejects the bad fixture, in each way the import gets written', async () => {
    // The falsifier. Four spellings of the same violation — static, type-only,
    // dynamic, side-effect — plus the Money token arriving through the one
    // legitimate package, asserted against a synthetic path so no violating
    // file ever exists on disk.
    const violations = [
      "import { createPayrollService } from '../../money/payroll/index.js'",
      "import type { PayrollRunRow } from '../../money/payroll/index.js'",
      "const payroll = await import('../../money/payroll/index.js')",
      "import '../../money/payroll/seed.js'",
      "export { MonthlyPayModel } from 'api/src/money/payroll/monthly.js'",
      "import { Money } from '@tajwal/contracts'",
      'const scale: MoneyScale = 4',
      'const wage = moneyString.parse(row.wage)',
    ]

    for (const source of violations) {
      expect(
        sightingsIn('api/src/operations/classification/second-pass-midnight-ph.ts', source)
          .length,
        `undetected: ${source}`,
      ).toBeGreaterThan(0)
    }
  })

  it('does not fire on Hours, on the kernel/platform imports, or on prose', () => {
    // The mirror-image failure: a detector that forbade `Hours` would ban this
    // module's own unit, and one that read comments would flag the barrel's own
    // header, which states the law by naming the path.
    const permitted = [
      "import { Hours } from '@tajwal/contracts'",
      "import type { ScopeContext } from '../../kernel/iam/index.js'",
      "import type { WriteContext } from '../../platform/db/repository.js'",
      "import { owedBy } from './not-implemented.js'",
      '// classification never imports ../../money/payroll/index.js — the dependency law',
      '/** JOD arrives through the ClassificationPricer interface, never through Money. */',
    ]

    for (const source of permitted) {
      expect(
        report(sightingsIn('api/src/operations/classification/index.ts', source)),
        `false positive on: ${source}`,
      ).toEqual([])
    }
  })
})
