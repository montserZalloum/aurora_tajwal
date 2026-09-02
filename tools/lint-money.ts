import { promises as fs } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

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

const MONEY_TYPE_NAMES: readonly string[] = MONEY_TYPES

/** `+ - * / % **` and their compound assignments. */
const MONEY_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken,
  ts.SyntaxKind.AsteriskAsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken,
  ts.SyntaxKind.PercentEqualsToken,
])

const MATH_ROUNDING_FNS: ReadonlySet<string> = new Set(['round', 'floor', 'ceil', 'trunc'])

/**
 * `parseFloat`/`parseInt` take only strings, so a type check can never see what
 * the string holds — and a parsed float is exactly the escape this linter exists
 * to catch. They are banned outright; exact parsing is `Money.of` / `new Dec`.
 */
const FLOAT_PARSERS: ReadonlySet<string> = new Set(['parseFloat', 'parseInt'])

const COLUMN_PATTERNS = FORBIDDEN_COLUMN_NAMES.map(
  (name) => [name, new RegExp(`\\b${name}\\b`, 'gi')] as const,
)

const SQL_TYPE_PATTERNS = FORBIDDEN_SQL_TYPES.map(
  (type) => [type, new RegExp(`\\b${type.replace(' ', '\\s+')}\\b`, 'gi')] as const,
)

/** Directory names that never hold lintable sources. */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git'])

function isUnder(dir: string, file: string): boolean {
  const relative = path.relative(dir, file)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** Recursively collects lintable files; a missing input means the linter cannot run. */
async function collectFiles(input: string): Promise<string[]> {
  const stat = await fs.stat(input).catch(() => null)
  if (!stat) throw new Error(`lint:money cannot run: path does not exist: ${input}`)
  if (stat.isFile()) return [input]
  if (!stat.isDirectory()) {
    throw new Error(`lint:money cannot run: not a file or directory: ${input}`)
  }
  const collected: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (SKIPPED_DIRS.has(entry.name)) continue
      const entryPath = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(entryPath)
      else if (entry.isFile()) collected.push(entryPath)
    }
  }
  await walk(input)
  return collected
}

function typeNameOf(type: ts.Type): string | undefined {
  return type.getSymbol()?.getName() ?? type.aliasSymbol?.getName()
}

/**
 * Type-based, not name-based: a value is money because its TYPE is Money, Hours
 * or Decimal (`DecimalValue` included — the alias resolves to the Decimal class),
 * however the variable happened to be named.
 */
function isMoneyType(type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some(isMoneyType)
  const names = [type.getSymbol()?.getName(), type.aliasSymbol?.getName()]
  return names.some((name) => name !== undefined && MONEY_TYPE_NAMES.includes(name))
}

type TsRuleContext = {
  checker: ts.TypeChecker
  sourceFile: ts.SourceFile
  display: string
  exemptToNumber: boolean
  findings: Finding[]
}

function report(
  ctx: TsRuleContext,
  node: ts.Node,
  rule: LintRule,
  message: string,
): void {
  const { line, character } = ts.getLineAndCharacterOfPosition(
    ctx.sourceFile,
    node.getStart(ctx.sourceFile),
  )
  ctx.findings.push({ file: ctx.display, line: line + 1, column: character + 1, rule, message })
}

function checkBinaryExpression(ctx: TsRuleContext, node: ts.BinaryExpression): void {
  if (!MONEY_OPERATORS.has(node.operatorToken.kind)) return
  const left = ctx.checker.getTypeAtLocation(node.left)
  const right = ctx.checker.getTypeAtLocation(node.right)
  const moneyType = [left, right].find(isMoneyType)
  if (!moneyType) return
  report(
    ctx,
    node,
    'money-arithmetic',
    `bare \`${node.operatorToken.getText(ctx.sourceFile)}\` on ${typeNameOf(moneyType) ?? 'a money value'} — ` +
      'use the value-type methods (.add/.sub/.mul/.div) so no float ever forms (INV-5)',
  )
}

function checkCallExpression(ctx: TsRuleContext, node: ts.CallExpression): void {
  const callee = node.expression
  if (ts.isPropertyAccessExpression(callee)) {
    const name = callee.name.text
    if (name === 'toNumber') {
      if (ctx.exemptToNumber) return
      const receiver = ctx.checker.getTypeAtLocation(callee.expression)
      if (isMoneyType(receiver)) {
        report(
          ctx,
          node,
          'money-to-number',
          `.toNumber() takes a ${typeNameOf(receiver) ?? 'money value'} back to a float — ` +
            'there is deliberately no way to do that (INV-5)',
        )
      }
      return
    }
    if (name === 'toFixed') {
      const receiver = ctx.checker.getTypeAtLocation(callee.expression)
      if (isMoneyType(receiver)) {
        report(
          ctx,
          node,
          'money-rounding',
          `.toFixed() rounds a ${typeNameOf(receiver) ?? 'money value'} outside truncate() — ` +
            'truncation toward zero lives in truncate() only (INV-6)',
        )
      }
      return
    }
    if (FLOAT_PARSERS.has(name)) {
      report(
        ctx,
        node,
        'money-rounding',
        `${name}() parses into a float — parse exactly with Money.of / new Dec (INV-5)`,
      )
      return
    }
    if (
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Math' &&
      MATH_ROUNDING_FNS.has(name)
    ) {
      const argument = node.arguments[0]
      if (argument && isMoneyType(ctx.checker.getTypeAtLocation(argument))) {
        report(
          ctx,
          node,
          'money-rounding',
          `Math.${name}() rounds a money value outside truncate() (INV-6)`,
        )
      }
      return
    }
    return
  }
  if (ts.isIdentifier(callee)) {
    if (FLOAT_PARSERS.has(callee.text)) {
      report(
        ctx,
        node,
        'money-rounding',
        `${callee.text}() parses into a float — parse exactly with Money.of / new Dec (INV-5)`,
      )
      return
    }
    if (callee.text === 'Number') {
      const argument = node.arguments[0]
      if (argument && isMoneyType(ctx.checker.getTypeAtLocation(argument))) {
        report(
          ctx,
          node,
          'money-rounding',
          'Number() puts a money value through a float (INV-5)',
        )
      }
    }
  }
}

/**
 * One TS program for every .ts input (this runs on every `pnpm gate`). The
 * `@tajwal/contracts` path mapping points at the sources so the check does not
 * depend on a stale or missing `dist` build.
 */
function lintTypeScriptFiles(
  files: readonly string[],
  context: { cwd: string; contractsDir: string },
): Finding[] {
  const absoluteFiles = files.map((f) => path.resolve(context.cwd, f))
  const displayByAbsolute = new Map(absoluteFiles.map((abs, i) => [abs, files[i] ?? abs]))
  const program = ts.createProgram({
    rootNames: absoluteFiles,
    options: {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true,
      esModuleInterop: true,
      skipLibCheck: true,
      noEmit: true,
      paths: {
        '@tajwal/contracts': [path.resolve(context.cwd, 'packages/contracts/src/index.ts')],
      },
    },
  })

  // A linter that cannot parse its inputs must never read as a clean repository:
  // syntax-level diagnostics (and option/global ones) surface as exit 2, not 0.
  // Semantic diagnostics are expected instead — fixtures carry deliberate
  // type errors behind @ts-expect-error — and do not stop the checker from
  // resolving the types these rules match on.
  const fatal = [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSyntacticDiagnostics(),
  ]
  const firstFatal = fatal[0]
  if (firstFatal) {
    throw new Error(
      `lint:money cannot run: ${ts.flattenDiagnosticMessageText(firstFatal.messageText, ' ')}`,
    )
  }

  const checker = program.getTypeChecker()
  const findings: Finding[] = []
  for (const absolute of absoluteFiles) {
    const sourceFile = program.getSourceFile(absolute)
    if (!sourceFile) throw new Error(`lint:money cannot run: ${absolute} was not loaded`)
    const ctx: TsRuleContext = {
      checker,
      sourceFile,
      display: displayByAbsolute.get(absolute) ?? absolute,
      exemptToNumber: isUnder(context.contractsDir, absolute),
      findings,
    }
    const visit = (node: ts.Node): void => {
      if (ts.isBinaryExpression(node)) checkBinaryExpression(ctx, node)
      else if (ts.isCallExpression(node)) checkCallExpression(ctx, node)
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }
  return findings
}

/**
 * Offsets preserved, contents blanked: `--` line comments, block comments and
 * '...' string literals (with '' escapes). A column TYPE is matched in code
 * positions only — the word "real" inside a comment or a COMMENT ON COLUMN
 * string is not a floating-point column.
 */
function maskSql(text: string): string {
  const chars = text.split('')
  const blank = (index: number): void => {
    if (chars[index] !== '\n') chars[index] = ' '
  }
  let i = 0
  while (i < chars.length) {
    const c = chars[i]
    const next = chars[i + 1]
    if (c === '-' && next === '-') {
      while (i < chars.length && chars[i] !== '\n') {
        blank(i)
        i++
      }
    } else if (c === '/' && next === '*') {
      blank(i)
      blank(i + 1)
      i += 2
      while (i < chars.length && !(chars[i] === '*' && chars[i + 1] === '/')) {
        blank(i)
        i++
      }
      if (i < chars.length) {
        blank(i)
        blank(i + 1)
        i += 2
      }
    } else if (c === "'") {
      blank(i)
      i++
      while (i < chars.length) {
        if (chars[i] === "'" && chars[i + 1] === "'") {
          blank(i)
          blank(i + 1)
          i += 2
        } else if (chars[i] === "'") {
          blank(i)
          i++
          break
        } else {
          blank(i)
          i++
        }
      }
    } else {
      i++
    }
  }
  return chars.join('')
}

function positionAt(text: string, offset: number): { line: number; column: number } {
  let line = 1
  let lineStart = 0
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) {
      line++
      lineStart = i + 1
    }
  }
  return { line, column: offset - lineStart + 1 }
}

function scanColumns(
  display: string,
  text: string,
  findings: Finding[],
): void {
  for (const [name, pattern] of COLUMN_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const { line, column } = positionAt(text, match.index)
      findings.push({
        file: display,
        line,
        column,
        rule: 'projection-column',
        message:
          `'${name}' outside the projection namespace — the required-hours figure is ` +
          'derived, never stored (INV-2)',
      })
    }
  }
}

async function lintSqlFile(
  display: string,
  projectionDirs: readonly string[],
): Promise<Finding[]> {
  const findings: Finding[] = []
  const text = await fs.readFile(display, 'utf8')
  const masked = maskSql(text)
  for (const [type, pattern] of SQL_TYPE_PATTERNS) {
    for (const match of masked.matchAll(pattern)) {
      const { line, column } = positionAt(masked, match.index)
      findings.push({
        file: display,
        line,
        column,
        rule: 'migration-float',
        message:
          `'${type}' is a floating-point column type — money is NUMERIC(18,4), ` +
          'durations are INTEGER seconds (INV-5, CONVENTIONS §3)',
      })
    }
  }
  const absolute = path.resolve(display)
  if (!projectionDirs.some((dir) => isUnder(dir, absolute))) {
    scanColumns(display, masked, findings)
  }
  return findings
}

/**
 * Lints the given files and directories. Returns every finding; the caller decides
 * what to do with them. An empty array means clean.
 */
export async function lintMoney(
  paths: readonly string[],
  options: LintOptions = {},
): Promise<Finding[]> {
  const cwd = process.cwd()
  const projectionDirs = (options.projectionDirs ?? DEFAULT_PROJECTION_DIRS).map((dir) =>
    path.resolve(cwd, dir),
  )
  const contractsDir = path.resolve(cwd, options.contractsDir ?? 'packages/contracts')

  const tsFiles: string[] = []
  const sqlFiles: string[] = []
  for (const input of paths) {
    for (const file of await collectFiles(input)) {
      if (file.endsWith('.ts')) tsFiles.push(file)
      else if (file.endsWith('.sql')) sqlFiles.push(file)
    }
  }

  const findings: Finding[] = []
  if (tsFiles.length > 0) {
    findings.push(...lintTypeScriptFiles(tsFiles, { cwd, contractsDir }))
    for (const file of tsFiles) {
      const absolute = path.resolve(cwd, file)
      if (projectionDirs.some((dir) => isUnder(dir, absolute))) continue
      scanColumns(file, await fs.readFile(file, 'utf8'), findings)
    }
  }
  for (const file of sqlFiles) {
    findings.push(...(await lintSqlFile(file, projectionDirs)))
  }
  return findings.toSorted(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
  )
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
