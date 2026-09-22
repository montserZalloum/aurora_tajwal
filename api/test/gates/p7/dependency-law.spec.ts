import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Phase-7 gate, `docs/phases/phase-7-billing/gate.md:35` —
 * `api/test/gates/p7/dependency-law.spec.ts`:
 *
 *   > `api/src/money/billing` imports nothing from `api/src/money/payroll` except its
 *   > `index.ts`; `classification` imports nothing from `billing` (dependency-cruiser)
 *
 * Pins R-7 (`P7-RULINGS.md:141-143`) and CONVENTIONS §1's arrow direction:
 * `billing` and `payroll` are SIBLINGS reading classification's output; a cross-module
 * import goes through the other module's ONE `index.ts` public API. The landed
 * `gates/p4/dependency-law.spec.ts` scans classification's edge; this file scans
 * billing's, which had no witness before T04.
 *
 * EXPECTED GREEN TODAY. The billing module is a barrel of throwing stubs; nothing in it
 * imports payroll, and classification imports nothing from billing. A scan that is worth
 * having is one that is green BEFORE the lane that would break it sits down — by then
 * nobody re-reads a comment, and a red gate is read. Its falsification is a SABOTAGE
 * proof, not an owedBy (see the report): a scratch file with a forbidden import turns it
 * red; deleting the file turns it green again.
 *
 * The scan is comment-stripped, so documenting the law (this header, the barrel's own
 * prose) can never read as breaking it. Two detectors, each with a positive control that
 * attempts the violation on a synthetic source string (so no violating file ever exists
 * on disk), a negative control so the detector cannot fire on the legitimate shape, and an
 * anti-tautology guard so a renamed directory cannot read as a clean scan.
 */

const API_SRC = path.resolve(import.meta.dirname, '../../../src')
const REPO_ROOT = path.resolve(API_SRC, '../..')
const BILLING_PATH = path.join(API_SRC, 'money/billing')
const CLASSIFICATION_PATH = path.join(API_SRC, 'operations/classification')

/** Blanks comments while preserving line breaks (the p4 gate's walker, verbatim). */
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

type Sighting = { file: string; line: number; detail: string }

/** The module specifier of every static import/export-from, dynamic import and require. */
const SPECIFIER_PATTERN = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"]+)['"]/g

/** `money/payroll` or `payroll` as a PATH SEGMENT of the specifier — the p4 walker's rule. */
function reachesPayroll(specifier: string): boolean {
  return /(^|\/)payroll(\/|$)/.test(specifier)
}

/**
 * The ONE permitted payroll specifier: the payroll barrel. `../payroll/index.js`,
 * `../../money/payroll/index.js` and `@tajwal/…/payroll/index.js` all pass; a deep import
 * (`../payroll/run/inputs.js`, `../payroll/templates/line-builder.js`) does not.
 */
function isPayrollBarrel(specifier: string): boolean {
  return /(^|\/)payroll\/index(\.js)?$/.test(specifier)
}

/** `money/billing` as a path segment — what classification may never reach. */
function reachesBilling(specifier: string): boolean {
  return /(^|\/)money\/billing(\/|$)/.test(specifier)
}

/** `operations/classification` as a path segment — billing's own sibling edge (barrel's prose). */
function reachesClassification(specifier: string): boolean {
  return /(^|\/)operations\/classification(\/|$)/.test(specifier)
}

function payrollSightings(file: string, source: string): Sighting[] {
  const found: Sighting[] = []
  const lines = stripComments(source).split('\n')
  for (const [offset, text] of lines.entries()) {
    for (const match of text.matchAll(SPECIFIER_PATTERN)) {
      const specifier = match[1]!
      if (reachesPayroll(specifier) && !isPayrollBarrel(specifier)) {
        found.push({ file, line: offset + 1, detail: specifier })
      }
    }
  }
  return found
}

function billingSightings(file: string, source: string): Sighting[] {
  const found: Sighting[] = []
  const lines = stripComments(source).split('\n')
  for (const [offset, text] of lines.entries()) {
    for (const match of text.matchAll(SPECIFIER_PATTERN)) {
      const specifier = match[1]!
      if (reachesBilling(specifier)) found.push({ file, line: offset + 1, detail: specifier })
    }
  }
  return found
}

function classificationSightings(file: string, source: string): Sighting[] {
  const found: Sighting[] = []
  const lines = stripComments(source).split('\n')
  for (const [offset, text] of lines.entries()) {
    for (const match of text.matchAll(SPECIFIER_PATTERN)) {
      const specifier = match[1]!
      if (reachesClassification(specifier)) found.push({ file, line: offset + 1, detail: specifier })
    }
  }
  return found
}

function report(sightings: readonly Sighting[]): string[] {
  return sightings.map((s) => `${s.detail}  ${s.file}:${s.line}`)
}

async function scan(
  dir: string,
  detector: (file: string, source: string) => Sighting[],
): Promise<{ files: number; sightings: Sighting[] }> {
  const files = await typeScriptFilesUnder(dir)
  const sightings: Sighting[] = []
  for (const file of files) {
    sightings.push(...detector(path.relative(REPO_ROOT, file), await readFile(file, 'utf8')))
  }
  return { files: files.length, sightings }
}

describe('gate · billing imports payroll only through the payroll barrel (R-7)', () => {
  it('finds no deep payroll import under api/src/money/billing/**', async () => {
    const { sightings } = await scan(BILLING_PATH, payrollSightings)
    expect(
      report(sightings),
      'billing reached around payroll\'s public API. `money/billing` and `money/payroll` are ' +
        'SIBLINGS (CONVENTIONS §1, R-7): the cost side of profitability crosses through ' +
        '`money/payroll/index.js` and nowhere else.',
    ).toEqual([])
  })

  it('scanned real directories, so an empty scan cannot read as a clean one', async () => {
    const billing = await scan(BILLING_PATH, payrollSightings)
    expect(billing.files, 'api/src/money/billing/** holds the T02 barrel and its factories').toBeGreaterThanOrEqual(8)
  })

  it('rejects every spelling of a deep payroll import', () => {
    const violations = [
      "import { createPayrollRunService } from '../payroll/run/inputs.js'",
      "import type { PayrollRunRow } from '../../money/payroll/run/inputs.js'",
      "const inputs = await import('../payroll/templates/line-builder.js')",
      "import '../payroll/seed.js'",
      "export { MonthlyPayModel } from 'api/src/money/payroll/monthly.js'",
    ]
    for (const source of violations) {
      expect(
        payrollSightings('api/src/money/billing/run.ts', source).length,
        `undetected: ${source}`,
      ).toBeGreaterThan(0)
    }
  })

  it('does not fire on the payroll barrel, the kernel, platform or prose', () => {
    const permitted = [
      "import { createPayrollRunService } from '../payroll/index.js'",
      "import type { PayrollRunRow } from '../../money/payroll/index.js'",
      "import type { ScopeContext } from '../../kernel/iam/index.js'",
      "import type { WriteContext } from '../../platform/db/repository.js'",
      "import { owedBy } from './not-implemented.js'",
      '// billing imports ../payroll/run/inputs.js only through ../payroll/index.js — the law',
      '/** The payroll barrel is ../payroll/index.js; nothing reaches past it. */',
    ]
    for (const source of permitted) {
      expect(
        report(payrollSightings('api/src/money/billing/run.ts', source)),
        `false positive on: ${source}`,
      ).toEqual([])
    }
  })
})

describe('gate · classification imports nothing from billing (R-7, BR-15)', () => {
  it('finds no billing import under api/src/operations/classification/**', async () => {
    const { sightings } = await scan(CLASSIFICATION_PATH, billingSightings)
    expect(
      report(sightings),
      'classification reached into money/billing. Payroll and billing are siblings reading ' +
        'this module\'s output; the priced half crosses through an interface, never an import ' +
        '(gates/p4/dependency-law.spec.ts owns the money edge).',
    ).toEqual([])
  })

  it('rejects the bad fixture, in each way the import gets written', () => {
    const violations = [
      "import { createRateResolver } from '../../money/billing/index.js'",
      "import type { BillingLineRow } from '../../money/billing/index.js'",
      "const billing = await import('../../money/billing/index.js')",
      "import '../../money/billing/amounts.js'",
    ]
    for (const source of violations) {
      expect(
        billingSightings('api/src/operations/classification/runner.ts', source).length,
        `undetected: ${source}`,
      ).toBeGreaterThan(0)
    }
  })

  it('does not fire on the legitimate shapes or on prose', () => {
    const permitted = [
      "import { owedBy } from './not-implemented.js'",
      "import type { WriteContext } from '../../platform/db/repository.js'",
      '// classification never imports money/billing — the dependency law',
      '/** The billing module reads OUR output; we never read its. */',
    ]
    for (const source of permitted) {
      expect(
        report(billingSightings('api/src/operations/classification/runner.ts', source)),
        `false positive on: ${source}`,
      ).toEqual([])
    }
  })
})

describe('gate · billing imports nothing from classification (R-7, barrel prose)', () => {
  it('finds no classification import under api/src/money/billing/**', async () => {
    const { sightings } = await scan(BILLING_PATH, classificationSightings)
    expect(
      report(sightings),
      'billing reached into operations/classification. Billing reads the PERSISTED ' +
        'classification output (R-1); it never re-runs the source and never imports the ' +
        'module that did.',
    ).toEqual([])
  })
})
