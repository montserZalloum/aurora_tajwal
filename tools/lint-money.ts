/**
 * `pnpm lint:money` — the INV-5 / INV-2 gate.
 *
 * TypeScript already refuses `money + money`, but that is not the hazard. The
 * hazard is the deliberate escape: `Number(row.amount)`, `dec.toNumber() * 1.5`,
 * `total.toFixed(2)`, `Math.round(x)`, a `double precision` column that looks
 * harmless in a migration, a `target_hours` column that re-introduces the stored
 * matloob this system exists to derive. Each of those is one line, passes review,
 * and is invisible until a payslip is wrong.
 *
 * So the rules are:
 *
 *   money-arithmetic    `+ - * / % **` (and their compound assignments) where an
 *                       operand's type is Money, Hours or Decimal.
 *   money-to-number     `.toNumber()` on Money, Hours or Decimal. Money has none;
 *                       Decimal does, and that is the way back to a float.
 *   money-rounding      `Math.round|floor|ceil|trunc`, `.toFixed(`, `Number(`,
 *                       `parseFloat(`, `parseInt(` applied to those types.
 *   migration-float     `double precision | real | float4 | float8 | float` in
 *                       api/db/migrations/*.sql. Money is NUMERIC(18,4); durations
 *                       are INTEGER seconds (CONVENTIONS §3).
 *   projection-column   `required_hours | matloob | target_hours | mandatory_hours`
 *                       anywhere outside the projection namespace (INV-2). The
 *                       required-hours figure is derived, never stored, never
 *                       written to.
 *
 * P0-T03 fixes this contract and its fixtures. P0-T05 implements it.
 */

export const LINT_RULES = [
  'money-arithmetic',
  'money-to-number',
  'money-rounding',
  'migration-float',
  'projection-column',
] as const

export type LintRule = (typeof LINT_RULES)[number]

export type Finding = {
  file: string
  line: number
  column: number
  rule: LintRule
  message: string
}

export type LintOptions = {
  /**
   * Directories where the INV-2 column names are legitimate — the projection
   * namespace. Defaults to `api/src/operations/rostering/projections/`.
   */
  projectionDirs?: readonly string[]
  /** Where the money value types themselves are defined; exempt from money-to-number. */
  contractsDir?: string
}

export const DEFAULT_PROJECTION_DIRS = ['api/src/operations/rostering/projections'] as const

/** The types whose values may never meet a float. */
export const MONEY_TYPES = ['Money', 'Hours', 'Decimal'] as const

/** INV-2: names that would re-introduce a stored required-hours column. */
export const FORBIDDEN_COLUMN_NAMES = [
  'required_hours',
  'matloob',
  'target_hours',
  'mandatory_hours',
] as const

/** Column types that put an amount or a duration through a float. */
export const FORBIDDEN_SQL_TYPES = [
  'double precision',
  'real',
  'float4',
  'float8',
  'float',
] as const

/**
 * Lints the given files and directories. Returns every finding; the caller decides
 * what to do with them. An empty array means clean.
 */
export async function lintMoney(
  _paths: readonly string[],
  _options: LintOptions = {},
): Promise<Finding[]> {
  throw new Error('lintMoney is implemented by P0-T05')
}

export function formatFindings(findings: readonly Finding[]): string {
  return findings
    .map((f) => `${f.file}:${f.line}:${f.column}: ${f.rule}: ${f.message}`)
    .join('\n')
}

const DEFAULT_TARGETS = [
  'api/src',
  'api/db/migrations',
  'packages/contracts/src',
  'packages/seed-data/src',
]

/**
 * CLI contract, relied on by `api/test/invariants/inv-05.spec.ts`:
 *
 *   node tools/lint-money.ts [--json] [--projection-dir=<path>]... [paths...]
 *
 * Exit 0 clean, 1 with findings, 2 if the linter itself could not run — a broken
 * linter must never read as a clean repository.
 */
export function parseArgv(argv: readonly string[]): {
  json: boolean
  projectionDirs: string[]
  paths: string[]
} {
  const json = argv.includes('--json')
  const projectionDirs = argv
    .filter((a) => a.startsWith('--projection-dir='))
    .map((a) => a.slice('--projection-dir='.length))
  const paths = argv.filter((a) => !a.startsWith('-'))
  return { json, projectionDirs, paths }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`

if (invokedDirectly) {
  const { json, projectionDirs, paths } = parseArgv(process.argv.slice(2))
  try {
    const findings = await lintMoney(paths.length > 0 ? paths : DEFAULT_TARGETS, {
      projectionDirs: projectionDirs.length > 0 ? projectionDirs : undefined,
    })
    if (json) console.log(JSON.stringify(findings, null, 2))
    if (findings.length > 0) {
      if (!json) console.error(formatFindings(findings))
      console.error(`lint:money — ${findings.length} violation(s)`)
      process.exit(1)
    }
    if (!json) console.log('lint:money — clean')
  } catch (error) {
    console.error(`lint:money — ${(error as Error).message}`)
    process.exit(2)
  }
}
