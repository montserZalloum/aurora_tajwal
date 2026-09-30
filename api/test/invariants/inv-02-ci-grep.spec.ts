import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../setup.js'

/**
 * INV-2, mechanism 3 — the CI check on the forbidden column names.
 *
 * gate.md §2, verbatim:
 *
 *   > the repo-wide grep for `required_hours|matloob|target_hours|mandatory_hours`
 *   > returns hits only in the allowlisted namespace and this test; a fixture migration
 *   > adding `target_hours` to `employment_contract` fails `pnpm lint:money`
 *
 * The mechanism is not a grep step of its own. It is `tools/lint-money.ts`'s
 * `projection-column` rule, which `pnpm lint:money` runs over `api/src`,
 * `api/db/migrations`, `packages/contracts/src` and `packages/seed-data/src` on every
 * `pnpm gate` — so this file drives the linter's CLI and asserts on its `--json` output.
 *
 * The corpus failure: the previous vendor STORED المطلوب. One Phosphate pattern ranges
 * 168–204 hours across 2026 (FR-ROS-3b), so the stored number was wrong for as long as
 * nobody looked, and the engagement ended on it. 0201's header calls this the third of
 * three mechanisms and the least load-bearing — the missing write path is the first —
 * but it is the one that catches the *innocent* migration: a one-line
 * `ADD COLUMN target_hours` that passes review because it reads like a convenience.
 *
 * THIS SPEC IS GREEN TODAY, and that is deliberate. It is the one phase-2 invariant
 * satisfied by migrations 0200 and 0201 alone, with no service code at all. It stays in
 * the suite for the phase that adds the column: nothing here goes red until then, and on
 * that day this is what says so.
 *
 * Anti-tautology, because every assertion here is a scan. Two positive controls feed the
 * rule a real violation — the committed bad fixture, and a temp migration shaped exactly
 * like gate.md's own example. The allowlist is shown to be a PATH rule by linting one
 * file with and without it. The database scan carries a floor on how many columns it
 * actually looked at, so an empty result set cannot pass for a clean schema.
 */

const run = promisify(execFile)
const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const LINT = 'tools/lint-money.ts'

type Finding = { file: string; line: number; column: number; rule: string; message: string }

/**
 * The linter's CLI, exactly as `pnpm lint:money` invokes it. Copied from
 * `inv-05.spec.ts` rather than imported: a spec that reaches into another spec for its
 * harness fails for that spec's reasons.
 */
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

/** INV-2's four words. The rule's own list; this spec restates it so a silent edit shows. */
const FORBIDDEN = ['required_hours', 'matloob', 'target_hours', 'mandatory_hours'] as const

const BAD_FIXTURE = 'tools/fixtures/money/bad/projection-column.sql'
const PROJECTION_FIXTURE = 'tools/fixtures/money/ok/projections/roster-hours.ts'
const PROJECTION_DIR = 'tools/fixtures/money/ok/projections'
const MIGRATIONS = [
  'api/db/migrations/0200_rostering.sql',
  'api/db/migrations/0201_rostering_projections.sql',
] as const

describe('INV-2 · mechanism 3 — lint:money rejects the stored-المطلوب column names', () => {
  it('is clean over the targets pnpm lint:money actually scans', async () => {
    const { code, findings, stderr } = await lint([])
    expect(
      findings,
      'a finding here means one of the four names entered api/src, api/db/migrations or ' +
        'the packages — i.e. someone is storing a figure INV-2 says is derived',
    ).toEqual([])
    expect(code, `lint:money must exit 0 on a clean repository — ${stderr}`).toBe(0)
  })

  it('POSITIVE CONTROL · still reports the committed bad fixture', async () => {
    // Without this, a `projection-column` rule that had quietly stopped matching would
    // look exactly like a rule being obeyed: the test above would pass forever.
    const { code, findings } = await lint([BAD_FIXTURE])
    expect(
      findings.map((f) => f.rule),
      'the bad fixture exists to trip projection-column; if it no longer does, the rule ' +
        'is broken and the clean run above proves nothing',
    ).toContain('projection-column')
    expect(
      findings.map((f) => f.message),
      'both planted names must be named, not just the first — the rule scans, it does ' +
        'not stop at one hit',
    ).toEqual([
      expect.stringContaining("'target_hours'"),
      expect.stringContaining("'required_hours'"),
    ])
    expect(findings[0]?.line, 'a finding must point at a line a human can open').toBe(4)
    expect(code, 'a file with two forbidden columns must fail the lint').toBe(1)
  })

  it('POSITIVE CONTROL · catches bare arithmetic in a TSX screen', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'inv-02-ci-grep-tsx-'))
    const screen = path.join(dir, 'BadScreen.tsx')
    try {
      await writeFile(
        screen,
        "import type { Money } from '@tajwal/contracts'\n" +
          'export function BadScreen(a: Money, b: Money) {\n' +
          '  // @ts-expect-error deliberate violation\n' +
          '  const total = a + b\n' +
          '  return total\n' +
          '}\n',
        'utf8',
      )

      const { code, findings } = await lint([screen])
      expect(findings.map((f) => f.rule), 'screen files are in the money-lint target').toContain(
        'money-arithmetic',
      )
      expect(code, 'a Money violation in TSX must fail the lint').toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('POSITIVE CONTROL · fails gate.md’s own example: target_hours on employment_contract', async () => {
    // The hazard in the shape it would really arrive in — a migration adding the stored
    // المطلوب to the contract row. Written outside the repository on purpose: a stray
    // .sql under api/db/migrations would be picked up by the run above and by every
    // other developer's gate.
    const dir = await mkdtemp(path.join(tmpdir(), 'inv-02-ci-grep-'))
    const migration = path.join(dir, '0299_store_the_matloob.sql')
    try {
      expect(
        migration.startsWith(REPO),
        'this control must never write inside the repository — it would then be linted ' +
          'by the whole-repo run and by everyone else’s gate',
      ).toBe(false)
      await writeFile(
        migration,
        'ALTER TABLE employment_contract ADD COLUMN target_hours INTEGER;\n',
        'utf8',
      )

      const { code, findings } = await lint([migration])
      expect(
        findings.map((f) => f.rule),
        'a migration adding target_hours to employment_contract is the exact regression ' +
          'INV-2 exists for; lint:money must refuse it',
      ).toEqual(['projection-column'])
      expect(findings[0]?.file, 'the finding must name the offending file').toBe(migration)
      expect(findings[0]?.line, 'and the line of the ADD COLUMN').toBe(1)
      expect(code, 'pnpm lint:money must exit non-zero, which is what fails CI').toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('allowlists the projection namespace by PATH, not by the rule being absent', async () => {
    // One file, two runs. Clean only when the exemption points at its directory, so the
    // allowlist is a decision about *where*, not a rule that has stopped firing.
    const outside = await lint([PROJECTION_FIXTURE])
    expect(
      outside.findings.map((f) => f.rule),
      'required_hours outside the projection namespace is the violation; if this run is ' +
        'clean the exemption is not doing the work — the rule is simply dead',
    ).toEqual(['projection-column', 'projection-column'])
    expect(outside.code).toBe(1)

    const inside = await lint([PROJECTION_FIXTURE, `--projection-dir=${PROJECTION_DIR}`])
    expect(
      inside.findings,
      'inside the projection namespace the derived names are the module’s own ' +
        'vocabulary — it is the GET-only code that computes them',
    ).toEqual([])
    expect(inside.code).toBe(0)
  })

  it('lets 0200 and 0201 discuss the words in prose — masking is why that is fine', async () => {
    // Both migrations talk about المطلوب at length: 0201's header is thirty lines on why
    // the figure is derived, and line 23 of it spells out all four forbidden words while
    // describing THIS rule. `maskSql` blanks `--` comments, block comments and string
    // literals before scanning, so the words are matched as IDENTIFIERS only. Without the
    // masking, the migration that documents INV-2 would be the file that violates it.
    const text = await readFile(path.join(REPO, MIGRATIONS[1]), 'utf8')
    for (const word of FORBIDDEN) {
      expect(
        text.includes(word),
        `0201 must actually contain '${word}' in its prose, or the clean lint below is ` +
          'measuring an absence rather than the masking',
      ).toBe(true)
    }

    const { code, findings } = await lint([...MIGRATIONS])
    expect(
      findings,
      'a hit in 0200/0201 means either a real stored-hours column or a masking bug — and ' +
        'a masking bug makes every comment about المطلوب unwritable',
    ).toEqual([])
    expect(code).toBe(0)
  })
})

describe('INV-2 · mechanism 3 — and no such column exists in the database either', () => {
  it('has no column matching the four names anywhere in schema public', async () => {
    // The lint reads the migration text; this reads the schema those migrations built.
    // Substring match, deliberately wider than the linter's word-boundary regex:
    // `contract_required_hours` would slip past `\brequired_hours\b` and is the same
    // stored figure under a longer name.
    const { rows } = await ownerPool().query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (column_name ILIKE '%required_hours%'
            OR column_name ILIKE '%matloob%'
            OR column_name ILIKE '%target_hours%'
            OR column_name ILIKE '%mandatory_hours%')
        ORDER BY table_name, column_name`,
    )
    expect(
      rows.map((r) => `${r.table_name}.${r.column_name}`),
      'a column with one of these names is the stored المطلوب the previous engagement ' +
        'died on — it can only ever disagree with the roster underneath it',
    ).toEqual([])

    // Floor: without this, a schema that failed to migrate — or a query typo returning
    // nothing — reads exactly like a schema that obeys INV-2.
    const { rows: counted } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM information_schema.columns
        WHERE table_schema = 'public'`,
    )
    expect(
      Number(counted[0]?.count ?? '0'),
      'the scan must have seen a migrated schema; an empty result set is not a clean one',
    ).toBeGreaterThan(200)
  })

  it('names the projection columns required_seconds and roster_seconds instead', async () => {
    // The quantities exist — this is not INV-2 by omission. They live in
    // rostering_projection as a cache of a pure function, named in INTEGER SECONDS
    // (CONVENTIONS §3), and the two are distinct: المطلوب excludes public holidays,
    // roster_seconds includes them (PRD-INV-22).
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'rostering_projection'
          AND column_name IN ('required_seconds', 'roster_seconds')
        ORDER BY column_name`,
    )
    expect(
      rows.map((r) => r.column_name),
      'both projection columns must exist under their seconds names — if they are absent ' +
        'the assertion above is vacuous, and if they are renamed to hours INV-2 and ' +
        'CONVENTIONS §3 fell together',
    ).toEqual(['required_seconds', 'roster_seconds'])
  })
})
