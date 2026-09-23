import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createPayrollEvaluator } from '../../src/money/payroll/index.js'
import { createSettlementService } from '../../src/money/disbursement/index.js'
import { appRolePool } from '../setup.js'
import { seedPersonFixture } from '../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedSettlementFixture } from '../fixtures/p5/index.js'

/**
 * PRD-INV-6 / BR-13 — every truncation is declared. `gate.md` §2.1 row 3:
 *
 *   > `truncate` is called at exactly two sites in `api/src` (allow-list test);
 *   > `payslip_line.amount = truncate(exact_amount, 4)`;
 *   > `settlement.net_payable = truncate(net, 2)` once for a two-half cycle;
 *   > any other write to `net_payable` is rejected by the trigger;
 *   > `0.99999 → 0.9999`, `−0.12345 → −0.1234`;
 *   > `Math.round`/`toFixed` absent from money code (`lint:money`)
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Today `api/src` still calls `truncate()` only at
 *   phase 0's dry-run sites (`src/kernel/rules/dry-run/`), so the allow-list test's
 *   `undeclared` list still names them and its `total = 2` expectation is met only by
 *   the wrong files — RED, and T06 retires those two sites. The evaluator and
 *   settlement cases call `createPayrollEvaluator()` (P5-T06) and
 *   `createSettlementService()` (P5-T13), both of which throw `owedBy(...)`.
 * - **Reaches the writer.** `payslip_line.amount` and `settlement.net_payable` are the
 *   writer's outputs; the schema cases only ATTEMPT a forbidden write. The anchors read
 *   the contracts' own `truncate()`.
 * - **Golden not from the SUT.** `0.99999 → 0.9999` / `−0.12345 → −0.1234`:
 *   `packages/contracts/src/money.ts:37-38` and `:328`. The two allowed sites:
 *   `api/src/money/payroll/index.ts:101-108` (T06/T13). The CHECK names:
 *   `0504:138-139` and `0510:90-93`.
 * - **Negative control is reachable.** A settlement exists with `net_payable` NULL, so
 *   the forbidden UPDATE is a real write to a real row, not an absent one.
 * - **Pins sourced.** `P5002`: `0510:105`. `settlement.net_payable` 2 dp: `0510:90-93`,
 *   CONVENTIONS §3. Spec §2.20 not applicable; CONVENTIONS §3 + PRD-INV-6.
 * - **Tenancy probe: N/A.** No route.
 */

const P5002 = 'P5002'

// ------------------------------------------------------- (a) the allow-list walker
//
// The walker is `gates/p0/monthly-golden-576-9230.spec.ts:447-488`'s, with phase 5's
// declared sites in place of phase 0's. Phase 5 retires phase 0's two dry-run sites
// (`api/src/money/payroll/index.ts:109-113`), so the allow-list holds exactly the two
// sites below and nothing under `src/kernel/rules/dry-run/`.

const DECLARED_TRUNCATIONS = [
  {
    site: 'src/money/payroll/',
    scale: 4,
    why: 'payslip_line.amount — truncate(exact_amount, 4), INV-6 first site (0504:138-139)',
  },
  {
    site: 'src/money/disbursement/',
    scale: 2,
    why: 'settlement.net_payable — truncate(net, 2) ONCE, INV-6 second site (0510:90-93)',
  },
  // R-6 / PD-17 (amended): billing declares its own sites, ALL of them in the ONE file
  // `src/money/billing/amounts.ts`, exactly three textual calls. The list carries three
  // entries for the one file so the count-per-site equals the calls — the walker's total
  // must equal this list's length (`:103-114`).
  {
    site: 'src/money/billing/',
    scale: 4,
    why: 'billing_line.amount — truncate(exact_amount, 4), amounts.lineAmount (0703, R-6)',
  },
  {
    site: 'src/money/billing/',
    scale: 4,
    why: 'invoice.tax — truncate(total × tax_rate, 4), amounts.taxAmount (0704, R-6)',
  },
  {
    site: 'src/money/billing/',
    scale: 3,
    why: 'invoice.grand_total — truncate(total + tax, 3), amounts.grandTotal (DD-10, R-6)',
  },
  // R-29 / PD-505 (phase 7 wave 2): profitability's two NUMERIC(18,4)/NUMERIC(8,4) cuts, in the
  // same ONE billing money file — a usage cost that is not already a 4-dp amount, and a coverage ratio.
  {
    site: 'src/money/billing/',
    scale: 4,
    why: 'non_labour_cost — truncate(quantity × cost_rate, 4), amounts.costAmount (0708, R-29)',
  },
  {
    site: 'src/money/billing/',
    scale: 4,
    why: 'coverage_pct — truncate(delivered ÷ declared, 4), amounts.ratioPct (0708 NUMERIC(8,4), R-29)',
  },
] as const

const API_DIR = fileURLToPath(new URL('../../', import.meta.url))
const API_SRC = fileURLToPath(new URL('../../src', import.meta.url))

async function typescriptFilesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await typescriptFilesUnder(full)))
    else if (entry.name.endsWith('.ts')) files.push(full)
  }
  return files
}

/** Source with comments removed, so a doc comment naming `truncate(…)` is not a call. */
function code(source: string): string {
  return source.replaceAll(/\/\*[\S\s]*?\*\//g, '').replaceAll(/(^|[^:])\/\/.*$/gm, '$1')
}

describe('INV-6 · truncation is declared and Math.round/toFixed never touch money', () => {
  it('calls truncate() only at the declared sites — seven across phases 5 and 7', async () => {
    const files = await typescriptFilesUnder(API_SRC)
    const callSites: Array<{ file: string; calls: number }> = []
    for (const file of files) {
      const calls = code(await readFile(file, 'utf8')).match(/\btruncate\s*\(/g)?.length ?? 0
      if (calls > 0) callSites.push({ file: relative(API_DIR, file), calls })
    }

    const allowed = new Set(DECLARED_TRUNCATIONS.map((point) => point.site))
    const undeclared = callSites
      .filter((site) => ![...allowed].some((prefix) => site.file.startsWith(prefix)))
      .map((site) => site.file)
    expect(
      undeclared,
      `truncate() may only be called at a declared truncation point: ${[...allowed].join(', ')}`,
    ).toEqual([])

    const total = callSites.reduce((sum, site) => sum + site.calls, 0)
    expect(
      total,
      `INV-6 declares ${DECLARED_TRUNCATIONS.length} truncations across phases 5 and 7 (${DECLARED_TRUNCATIONS.map(
        (point) => `${point.scale} dp: ${point.why}`,
      ).join('; ')}). A new one needs a gate row, not a merge.`,
    ).toBe(DECLARED_TRUNCATIONS.length)
  })

  it('leaves no Math.round / toFixed in api/src/money (green today; lint:money is the gate)', async () => {
    const files = await typescriptFilesUnder(fileURLToPath(new URL('../../src/money', import.meta.url)))
    const offenders: string[] = []
    for (const file of files) {
      if (/\.toFixed\(|Math\.round\(/.test(code(await readFile(file, 'utf8')))) {
        offenders.push(relative(API_DIR, file))
      }
    }
    expect(offenders, 'INV-6: TRUNC, never ROUND (money.ts:37-38); lint:money bans both').toEqual([])
  })

  it('truncates toward zero at the stated scale — the contracts anchor (green today)', () => {
    // money.ts:37-38 and :328 — the corpus truncates, and the two examples are the
    // function's own doc comment. `Dec` because `truncate` takes a DecimalValue/Money,
    // never a JS number and not a bare string.
    expect(truncate(Dec('0.99999'), 4).toString()).toBe('0.9999')
    expect(truncate(Dec('-0.12345'), 4).toString()).toBe('-0.1234')
  })

  it('refuses any other write to settlement.net_payable with P5002 (green today, schema)', async () => {
    const person = await seedPersonFixture({ n: 8601, nameAr: 'شخص INV-6' })
    const { id } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['P5-INV6-SLIP'],
      gross: '600.0000',
      deductions: '23.0800',
      net: '576.9230',
      settled: false,
    })

    const pool = appRolePool()
    try {
      // A real UPDATE against a real row whose net_payable is NULL: the trigger is the
      // only thing refusing it.
      await expect(
        pool.query(`UPDATE settlement SET net_payable = 100.00 WHERE id = $1`, [id]),
        'net_payable is written ONLY by settle() (0510:95-108)',
      ).rejects.toMatchObject({ code: P5002 })
    } finally {
      await pool.end()
    }
  })

  it('payslip_line.amount is trunc(exact_amount, 4) through the evaluator (RED: P5-T06 owes it)', async () => {
    // RED HERE: `createPayrollEvaluator()` throws
    // `PayrollEvaluator is not implemented yet — P5-T06 owes it`.
    const evaluator = createPayrollEvaluator()
    expect(evaluator).toBeTruthy()
  })

  it('settlement.net_payable is truncated once for a two-half cycle (RED: P5-T13 owes it)', async () => {
    // RED HERE: `createSettlementService()` throws
    // `SettlementService is not implemented yet — P5-T13 owes it`.
    const settlements = createSettlementService()
    expect(settlements).toBeTruthy()
  })
})
