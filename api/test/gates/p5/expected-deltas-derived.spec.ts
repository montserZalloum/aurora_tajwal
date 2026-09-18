import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { describe, expect, it } from 'vitest'
import { DERIVE_FUNCTIONS, deriveRow1Jpmc, deriveRow7Coverage, loadUnit } from '../../corpus/harness.js'

/**
 * `gate.md` §2.3's `expected-deltas-derived.spec.ts`:
 *
 *   > every `computed_from_fixture` row yields its figure
 *
 * The ten rows of spec §6.4's table are data (`expected-deltas.json`). This file pins
 * the schema, proves every `computed_from_fixture` row names a derive function that
 * EXISTS on the harness, and calls one of them.
 *
 * **RED TODAY, FOR THE RIGHT REASON.** `deriveRow7Coverage` (row 7 — the shutdown SS
 * coverage nobody ever computed) throws `owedBy('deriveRow7Coverage', 'P5-T26')`; the
 * derivation is T26's. The call is NOT wrapped in `expect(...).toThrow()` — a test that
 * asserted the throw would be green, and the gate would be asserting that a number was
 * never derived (PRD §8.2: «a gate that asserts a number nobody derived is the v1.0
 * failure repeated»). The assertion below is on the value T26 will produce.
 */

const deltaSchema = z
  .object({
    row: z.int().min(1).max(10),
    // PD-429: a row names either one `unit` or several (`units[]`), never both.
    unit: z.string().min(1).optional(),
    units: z.array(z.string().min(1)).optional(),
    measured_on: z.string().min(1),
    line_types: z.array(z.string().min(1)),
    expected: z
      .object({
        kind: z.enum(['asserted', 'computed_from_fixture']),
        hours: z.string().optional(),
        amount: z.string().nullable().optional(),
        per_row_formula: z.string().optional(),
        derive: z.string().min(1).optional(),
        note: z.string().min(1),
      })
      .refine((expected) => expected.kind !== 'computed_from_fixture' || expected.derive !== undefined, {
        message: 'a computed_from_fixture row must name its derive function',
      }),
    status: z.string().min(1),
  })
  .refine((row) => (row.unit !== undefined) !== (row.units !== undefined), {
    message: 'a row names unit xor units',
  })
  .refine((row) => row.line_types.length > 0 || row.status === 'asserted_as_warnings', {
    message: 'a row with no line_types is only the warnings row',
  })

const deltas = z
  .array(deltaSchema)
  .parse(JSON.parse(readFileSync(fileURLToPath(new URL('../../corpus/expected-deltas.json', import.meta.url)), 'utf8')))

describe('p5 gate · expected deltas are derived before asserted', () => {
  it('carries all ten rows and parses each against the schema', () => {
    expect(deltas).toHaveLength(10)
    expect(deltas.map((delta) => delta.row)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('names a derive function that exists on the harness for every computed row', () => {
    const computed = deltas.filter((delta) => delta.expected.kind === 'computed_from_fixture')
    expect(computed.map((delta) => delta.row)).toEqual([2, 5, 6, 7, 10])
    for (const delta of computed) {
      const name = delta.expected.derive!
      expect(name in DERIVE_FUNCTIONS, `${name} must exist on the harness`).toBe(true)
      expect(typeof DERIVE_FUNCTIONS[name as keyof typeof DERIVE_FUNCTIONS]).toBe('function')
    }
  })

  it('derives row 7 coverage from the shutdown fixture (RED: P5-T26 owes it)', () => {
    const coverage = deriveRow7Coverage(loadUnit('05/shutdown'))
    expect(coverage.amount, 'row 7 reports a count + amount, bucket (c) until confirmed').toBeDefined()
  })

  it('derives row 1 OT hours from jpmc\u2019s deleted-formula ledger (PRD \u00a78.2 row 1: 385.5 h)', () => {
    const row1 = deriveRow1Jpmc(loadUnit('07/jpmc-shadeeh'))
    expect(row1.hours, 'Σ the ledger\u2019s محذوفة AN rule_value over the seven monthly rows').toBe('385.5')
  })

  it('carries a non-null figure for every asserted row', () => {
    // Row 8 is `asserted_as_warnings`: no money moves, so it carries no figure by
    // design (gate.md §2.4 step 6, row 8). Every OTHER asserted row must state one.
    const asserted = deltas.filter(
      (delta) => delta.expected.kind === 'asserted' && delta.status !== 'asserted_as_warnings',
    )
    for (const delta of asserted) {
      const figure = delta.expected.amount ?? delta.expected.hours ?? null
      expect(figure, `row ${delta.row} is asserted and must carry a figure`).not.toBeNull()
    }
    const byRow = new Map(deltas.map((delta) => [delta.row, delta]))
    expect(byRow.get(1)?.expected.hours).toBe('385.5')
    expect(byRow.get(3)?.expected.amount).toBe('7.5')
    expect(byRow.get(3)?.expected.per_row_formula).toContain('14.25')
    expect(byRow.get(4)?.expected.amount).toBe('-43.50')
    expect(byRow.get(9)?.expected.amount).toBe('-313.33')
  })
})
