import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Phase-1 exit gate, `gate.md` §2, row `gates/p1/title-rate-not-in-money-path.spec.ts` —
 * rule: **"rates live on the contract"**:
 *
 *   > no module under `api/src/money/**` or `api/src/operations/**` references
 *   > `job_title_grade_rate`; the contract form prefill is the only reader
 *
 * The corpus line is `docs/requirements.md` §2 (glossary, عقد): "Rates live on the
 * contract, **not** the title («ممكن ميكانيكي يكون فيه أربعة ريتات»)" — one job title,
 * four different rates, all of them correct at once. A2 is the same fact with numbers on
 * it: عتويل holds two live Cementra contracts at `"1.2500"` and `"2.2500"` an hour, the
 * two rates swap between May and July, and the source sheet claims 2.25 for both (س53).
 * There is no rate for «ميكانيكي» to read. A payslip that reached for one would produce a
 * number that is defensible in isolation, arrives on time, reconciles against the title
 * table, and is wrong for at least one of عتويل's two contracts every month.
 *
 * So `job_title_grade_rate` is DEFAULTS, for prefilling a new employment-contract form,
 * and nothing else — migration 0102's own `COMMENT ON TABLE` says so and names this file,
 * and `kernel/lookups/index.ts` says it again over `DefaultRateService`.
 *
 * **The value of this scan is entirely in later phases.** `api/src/money/**` and
 * `api/src/operations/**` hold six module skeletons today — declarations with throwing
 * bodies, no SQL, no imports of the lookups module — so the scan reads six files and finds
 * nothing. It is written now, and put in phase 1's gate rather than phase 4's, because the
 * moment it is worth having is the moment P4-T`xx` sits down to write `payslip.service.ts`
 * with a job title and a grade already in hand and a rate that is one join away. By then
 * nobody re-reads a comment in 0102. A red gate is read.
 *
 * What makes it fail, concretely:
 *   - `api/src/money/payroll/payslip.service.ts` selects from `job_title_grade_rate`;
 *   - the same file instead calls `createDefaultRateService().prefill(...)` — the same
 *     read, laundered through the module that is allowed to do it, which is why the
 *     SERVICE names are scanned as well as the table's;
 *   - `api/src/operations/classification/*` fills a missing contract rate from the title's
 *     default rather than raising the gap;
 *   - anything under `surfaces/reporting` reports "the rate for a title", which is the
 *     same claim with an export attached.
 *
 * Every detector carries a positive control asserting it catches a real reference, and the
 * walker carries an anti-tautology guard: a scan of an empty directory list is `[] === []`
 * and would stay green through exactly the change it exists to stop.
 *
 * Comments are stripped before scanning. `kernel/lookups/index.ts` names the table in
 * prose — it must, it is the table's own module — and `permission-coverage.spec.ts` makes
 * the same choice for the same reason: documenting a rule must never read as breaking it.
 */

const API_SRC = path.resolve(import.meta.dirname, '../../../src')
const REPO_ROOT = path.resolve(API_SRC, '../..')

/** `gate.md`'s two named directories: the money path and the operations path. */
const MONEY_PATH = path.join(API_SRC, 'money')
const OPERATIONS_PATH = path.join(API_SRC, 'operations')

/**
 * Reading the TABLE: its name in SQL, its Drizzle/type spellings, and the two columns that
 * exist nowhere else in the schema. `employment_contract` carries `pay_rate` and
 * `billing_rate`; only `job_title_grade_rate` carries `default_pay_rate` and
 * `default_billing_rate`, so a query that names either of those is reading the title's
 * default however it spells the FROM clause.
 */
const TABLE_TOKENS = [
  'job_title_grade_rate',
  'jobTitleGradeRate',
  'JobTitleGradeRate',
  'default_pay_rate',
  'default_billing_rate',
  'defaultPayRate',
  'defaultBillingRate',
] as const

/**
 * Reading it through the MODULE. Scanned separately from the table because the laundered
 * read is the likelier one: a payroll service that calls `prefill()` has not touched the
 * table and has still put a title's default into a payslip. `prefill` alone is too common
 * a word to scan for; the service that owns it is not.
 */
const SERVICE_TOKENS = [
  'DefaultRateService',
  'createDefaultRateService',
  'defaultRateService',
  'DefaultRateSuccession',
  'DefaultRateListQuery',
] as const

/**
 * Where a reference is legitimate.
 *
 * `kernel/lookups/` owns the table: `DefaultRateService.list/create/prefill` and the A-5
 * rate matrix behind them live there, and so does the `GET /job-titles/{id}/rates`
 * controller. `kernel/identity/` is the contract form's server side — P1-T06's employment
 * contract endpoints, which is the ONE legitimate caller of `prefill()` (the new-contract
 * form asks the catalogue for a suggestion and writes it into an editable field). It may
 * call the SERVICE; it has no business naming the table.
 *
 * Kept explicitly rather than by loosening the patterns, so that widening it is a decision
 * somebody makes in a review — the same discipline `permission-coverage.spec.ts` applies
 * to its `NOT_PERMISSIONS` list. If a later phase needs another reader, the argument for
 * it belongs here in writing, next to the reason the rule exists.
 */
const TABLE_READERS = ['api/src/kernel/lookups/'] as const
const SERVICE_READERS = ['api/src/kernel/lookups/', 'api/src/kernel/identity/'] as const

/** Blanks comments while preserving line breaks. See the module doc comment above. */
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

type Sighting = { file: string; line: number; kind: 'table' | 'service'; token: string }

/**
 * A plain substring match, on purpose.
 *
 * Every token above is long and distinctive, and the families built on them are the same
 * reference by another name: `job_title_grade_rate_id` and the constraint
 * `job_title_grade_rate_no_overlap` are the same table, `JobTitleGradeRateRow` and
 * `CreateJobTitleGradeRateInput` are its row and write types, `default_pay_rate_kind` is
 * one of its columns. A word-bounded match would miss every one of those and leave the
 * scan looking clean while a payslip read the table through a type import.
 *
 * The one near-collision that matters is the permission code `lookups.job_title_rate.read`,
 * which the authorisation matrix carries legitimately — a different string, matching
 * nothing here.
 */
function sightingsIn(file: string, source: string): Sighting[] {
  const stripped = stripComments(source)
  const lines = stripped.split('\n')
  const found: Sighting[] = []

  const scan = (tokens: readonly string[], kind: 'table' | 'service'): void => {
    for (const token of tokens) {
      for (const [offset, text] of lines.entries()) {
        if (text.includes(token)) found.push({ file, line: offset + 1, kind, token })
      }
    }
  }

  scan(TABLE_TOKENS, 'table')
  scan(SERVICE_TOKENS, 'service')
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
  return sightings.map((s) => `${s.kind}:${s.token}  ${s.file}:${s.line}`)
}

function isUnder(file: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => file.startsWith(prefix))
}

describe('gate · the title default rate is not in the money path', () => {
  it('is not referenced anywhere under api/src/money/**', async () => {
    const { sightings } = await sightingsUnder(MONEY_PATH)

    expect(
      report(sightings),
      'a money module reads job_title_grade_rate. The contract\'s own pay_rate is ' +
        'authoritative — «ممكن ميكانيكي يكون فيه أربعة ريتات» — and عتويل holds two live ' +
        'contracts at 1.2500 and 2.2500 an hour (A2, س53). A payslip that reads a title ' +
        'default is wrong for at least one of them every month.',
    ).toEqual([])
  })

  it('is not referenced anywhere under api/src/operations/**', async () => {
    const { sightings } = await sightingsUnder(OPERATIONS_PATH)

    expect(
      report(sightings),
      'an operations module reads job_title_grade_rate. Attendance and classification ' +
        'carry a contract id; the rate hangs off that contract, and a missing rate is a ' +
        'gap to raise, never a default to substitute.',
    ).toEqual([])
  })

  it('scanned real directories, so an empty scan cannot read as a clean one', async () => {
    // BOTH named directories exist and hold modules. Six skeletons today
    // (money: billing, disbursement, payroll; operations: attendance, classification,
    // rostering). If a rename left either path pointing at nothing, the two assertions
    // above would be `[] === []` and would stay green through the change they exist to
    // catch — which is precisely how a dead guard survives a phase.
    const money = await sightingsUnder(MONEY_PATH)
    const operations = await sightingsUnder(OPERATIONS_PATH)

    expect(money.files, 'api/src/money/** holds modules').toBeGreaterThanOrEqual(3)
    expect(operations.files, 'api/src/operations/** holds modules').toBeGreaterThanOrEqual(3)
  })

  it('names the contract form prefill as the only reader in the whole estate', async () => {
    // gate.md's second clause. Stronger than the first two on purpose: money and
    // operations are the two directories that were named, and `surfaces/reporting`,
    // `surfaces/sync` and `surfaces/portals` would each publish "the rate for a title" as
    // confidently and just as wrongly.
    //
    // The table itself may be touched only by the module that owns it. The SERVICE may
    // additionally be called by the employment-contract endpoints, which is the form's
    // server side and the one legitimate caller of `prefill()`.
    const files = await typeScriptFilesUnder(API_SRC)
    expect(files.length, 'api/src should not be empty').toBeGreaterThan(20)

    const strays: Sighting[] = []
    for (const file of files) {
      const relative = path.relative(REPO_ROOT, file)
      for (const sighting of sightingsIn(relative, await readFile(file, 'utf8'))) {
        const readers = sighting.kind === 'table' ? TABLE_READERS : SERVICE_READERS
        if (!isUnder(relative, readers)) strays.push(sighting)
      }
    }

    expect(
      report(strays),
      'job_title_grade_rate has a reader outside kernel/lookups (the table) and ' +
        'kernel/identity (the contract form that prefills from it). Either the read ' +
        'belongs on the contract, or this file\'s TABLE_READERS/SERVICE_READERS list ' +
        'needs a new entry and a written reason for it.',
    ).toEqual([])
  })

  it('catches a real reference, in each way one gets written', async () => {
    // The sabotage test, kept in the file. Six spellings of the same mistake: raw SQL, a
    // Drizzle table object, a type import, the two columns that exist on no other table,
    // and the laundered read through the service that is allowed to make it.
    const violations = [
      'const q = `SELECT default_pay_rate FROM job_title_grade_rate WHERE job_title_id = $1`',
      'const rate = await db().select().from(jobTitleGradeRate).where(eq(x.gradeId, g))',
      "import type { JobTitleGradeRateRow } from '@tajwal/contracts'",
      'const q = `SELECT r.default_billing_rate FROM rates r WHERE r.grade_id = $1`',
      'const fallback = row.defaultPayRate ?? contract.payRate',
      "import { createDefaultRateService } from '../../kernel/lookups/index.js'",
      'const rate = await defaultRateService.prefill({ jobTitleId, gradeId, on })',
    ]

    for (const source of violations) {
      expect(
        sightingsIn('api/src/money/payroll/payslip.service.ts', source).length,
        `undetected: ${source}`,
      ).toBeGreaterThan(0)
    }
  })

  it('does not fire on the contract\'s own rate, or on prose, or on the permission code', () => {
    // The mirror-image failure. `employment_contract.pay_rate` and `billing_rate` are the
    // authoritative figures and are read by the money path constantly; a scan that could
    // not tell them from the title's defaults would forbid payroll from reading a rate at
    // all. `lookups.job_title_rate.read` is a permission code the matrix carries, and it
    // is a different string.
    const permitted = [
      'const q = `SELECT pay_rate, billing_rate FROM employment_contract WHERE id = $1`',
      'const rate = contract.pay_rate',
      "const guard = 'lookups.job_title_rate.read'",
      '// the payslip never reads job_title_grade_rate — the contract is authoritative',
      '/** DefaultRateService.prefill() is the form, not the payslip. */',
      'const q = `SELECT c.pay_rate FROM employment_contract c WHERE c.person_id = $1`',
    ]

    for (const source of permitted) {
      expect(
        report(sightingsIn('api/src/money/payroll/payslip.service.ts', source)),
        `false positive on: ${source}`,
      ).toEqual([])
    }
  })

  it('still finds the table\'s own module, so the token is the right one', async () => {
    // The scanner's calibration. `kernel/lookups/index.ts` declares `DefaultRateService`
    // in CODE (not only in prose), so a token set that had drifted — a renamed service, a
    // typo in `job_title_grade_rate` — would show up here as silence rather than as a
    // false green in the four assertions above.
    const lookups = await sightingsUnder(path.join(API_SRC, 'kernel/lookups'))
    expect(
      lookups.sightings.filter((s) => s.kind === 'service').map((s) => s.token),
      'kernel/lookups declares the default-rate service',
    ).toContain('DefaultRateService')
  })
})
