import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Money, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../setup.js'

/**
 * INV-5 — "no floating-point type appears anywhere near money or hours".
 *
 * The invariant is asserted the way PRD §8.1 requires: by attempting the violation
 * and showing it is caught, not by observing that nobody happened to commit one.
 * Three surfaces, three attempts:
 *
 *   the linter    `pnpm lint:money` over deliberate bad fixtures — one per rule.
 *   the type      `Money` has no `toNumber()`, so there is no supported way back
 *                 to a float from an amount.
 *   the database  a NUMERIC column arrives as a string; if a driver upgrade ever
 *                 flips that default, every amount in the system silently becomes
 *                 a float and this test is what says so.
 *
 * Written red in P0-T03; made green by P0-T05.
 */

const run = promisify(execFile)
const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const LINT = 'tools/lint-money.ts'
const FIXTURES = 'tools/fixtures/money'

type Finding = { file: string; line: number; column: number; rule: string; message: string }

async function lint(
  args: readonly string[],
): Promise<{ code: number; findings: Finding[]; stderr: string }> {
  try {
    const { stdout, stderr } = await run('node', [LINT, '--json', ...args], { cwd: REPO })
    return { code: 0, findings: JSON.parse(stdout) as Finding[], stderr }
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string }
    let findings: Finding[] = []
    try {
      findings = JSON.parse(e.stdout ?? '[]') as Finding[]
    } catch {
      findings = []
    }
    return { code: e.code ?? 1, findings, stderr: e.stderr ?? '' }
  }
}

/** Every bad fixture, and the rule it exists to trip. */
const BAD_FIXTURES: ReadonlyArray<[file: string, rule: string]> = [
  ['bare-add.ts', 'money-arithmetic'],
  ['bare-mul.ts', 'money-arithmetic'],
  ['compound-assign.ts', 'money-arithmetic'],
  ['to-number.ts', 'money-to-number'],
  ['to-fixed.ts', 'money-rounding'],
  ['math-round.ts', 'money-rounding'],
  ['number-cast.ts', 'money-rounding'],
  ['parse-float.ts', 'money-rounding'],
  ['float-column.sql', 'migration-float'],
  ['projection-column.sql', 'projection-column'],
  // Phase 2's branded durations (PRD-INV-22, P2-T02). The second one is the reason the
  // first is not enough: `RequiredHours` is `Hours & { …brand }`, an INTERSECTION, and
  // until `isMoneyType` learned to walk one, `a + b` on two of them reported nothing at
  // all — the brands would have switched INV-5 off for the whole rostering module while
  // reading as extra safety.
  ['hours-brand-cast.ts', 'hours-brand-cast'],
  ['branded-hours-arithmetic.ts', 'money-arithmetic'],
]

describe('INV-5 · lint:money catches every escape from the value types', () => {
  it.each(BAD_FIXTURES)('rejects %s with %s', async (file, rule) => {
    const { code, findings } = await lint([`${FIXTURES}/bad/${file}`])
    expect(code, `${file} should fail the lint`).toBe(1)
    expect(findings.map((f) => f.rule)).toContain(rule)
    expect(findings[0]?.line, 'a finding must point at a line').toBeGreaterThan(0)
  })

  it('passes the ok fixtures, including the projection namespace (INV-2)', async () => {
    const { code, findings } = await lint([
      `${FIXTURES}/ok`,
      `--projection-dir=${FIXTURES}/ok/projections`,
    ])
    expect(findings, 'no violations expected in the ok fixtures').toEqual([])
    expect(code).toBe(0)
  })

  it('reports the required-hours column names outside the projection namespace', async () => {
    // The same file, linted without the exemption, must trip INV-2 — which proves
    // the exemption is a path rule and not the rule being absent.
    const { code, findings } = await lint([`${FIXTURES}/ok/projections/roster-hours.ts`])
    expect(code).toBe(1)
    expect(findings.map((f) => f.rule)).toContain('projection-column')
  })

  it('exempts the brand mint file by PATH, not by the rule being absent (INV-22)', async () => {
    // The same file that lints clean as the mint file trips twice when the exemption is
    // pointed somewhere else. Without this, a rule that had quietly stopped matching would
    // look exactly like a rule that was being obeyed.
    const mint = 'packages/contracts/src/rostering/hours.ts'
    const clean = await lint([mint])
    expect(clean.findings, 'the mint file is where the brands are minted').toEqual([])
    expect(clean.code).toBe(0)

    const elsewhere = await lint([mint, `--hours-mint-file=${FIXTURES}/ok/hours-brands.ts`])
    expect(elsewhere.code).toBe(1)
    expect(elsewhere.findings.map((f) => f.rule)).toEqual(['hours-brand-cast', 'hours-brand-cast'])
  })

  it('exits 2 rather than 0 when the linter itself cannot run', async () => {
    // A broken linter must never read as a clean repository.
    const { code } = await lint(['tools/fixtures/money/does-not-exist'])
    expect(code).not.toBe(0)
  })

  it('lints the whole repository clean', async () => {
    const { code, findings } = await lint([])
    expect(findings).toEqual([])
    expect(code).toBe(0)
  })
})

describe('INV-5 · the value types have no way back to a float', () => {
  it('Money exposes no toNumber', () => {
    expect('toNumber' in Money.prototype).toBe(false)
  })

  it('truncate never rounds', () => {
    expect(truncate(Money.of('0.9999'), 2).toString()).toBe('0.99')
  })
})

describe('INV-5 · the database hands money over as a string', () => {
  it('reads NUMERIC as a string, not a number', async () => {
    await ownerPool().query(
      'CREATE TABLE IF NOT EXISTS numeric_probe (id TEXT PRIMARY KEY, amount NUMERIC(18,4))',
    )
    try {
      await ownerPool().query("INSERT INTO numeric_probe VALUES ('a', '576.9230')")
      const { rows } = await ownerPool().query<{ amount: unknown }>(
        'SELECT amount FROM numeric_probe',
      )
      expect(typeof rows[0]?.amount).toBe('string')
      expect(rows[0]?.amount).toBe('576.9230')
      // …and it round-trips through Money without ever being a float.
      expect(Money.of(String(rows[0]?.amount)).toString()).toBe('576.9230')
    } finally {
      await ownerPool().query('DROP TABLE IF EXISTS numeric_probe')
    }
  })

  it('has no floating-point column anywhere in the schema', async () => {
    const { rows } = await ownerPool().query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND data_type IN ('double precision', 'real')`,
    )
    expect(rows).toEqual([])
  })
})
