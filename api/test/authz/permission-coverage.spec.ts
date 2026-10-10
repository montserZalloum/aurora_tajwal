import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from './matrix.js'

/**
 * The other half of the matrix: the `matrix*.spec.ts` shards prove that every row is
 * honoured, and this file proves that every permission the CODE actually asks for has a
 * row.
 *
 * Phase-1 `gate.md` §2 states the requirement as "the generator fails on a permission
 * that exists in code but not in the matrix". Until now nothing did that. TypeScript
 * refuses a `GRID` with a missing row, which catches a permission added to `PERMISSIONS`
 * and left undecided — but it cannot see a controller that guards itself with a string
 * nobody ever put in `PERMISSIONS` at all. That direction is the dangerous one:
 *
 *   a permission code in the grid but not in the code   is a row that asserts nothing.
 *   a permission code in the code but not in the grid   is an endpoint whose authorisation
 *                                                       NOBODY HAS DECIDED, and which the
 *                                                       matrix suite reports as fully
 *                                                       covered because it cannot see it.
 *
 * It is also how a typo becomes a hole rather than an error. `can()` takes a bare string
 * (`api/src/kernel/iam/index.ts`), so `identity.person.raed` is not a compile error — it
 * is a permission no role holds, on an endpoint no role can reach, until somebody
 * "fixes" the endpoint by removing the guard.
 *
 * The scan is shape-based because that is the only handle available: the permission code
 * shape `<module>.<entity>.<action>` is fixed by a CHECK constraint on the `permission`
 * table (migration 0005), and three lowercase snake_case segments separated by dots is
 * distinctive enough not to collide with anything else this codebase quotes. Comments are
 * stripped before scanning, so prose that names a code — which the doc comments do
 * constantly, and should — is not evidence of anything.
 */

const API_SRC = path.resolve(import.meta.dirname, '../../src')

/** `<module>.<entity>.<action>`, as `permission_code_is_module_entity_action` fixes it. */
const PERMISSION_SHAPE = /^[a-z][a-z_]*\.[a-z][a-z_]*\.[a-z][a-z_]*$/

/**
 * Quoted strings, in the three JavaScript flavours. Template literals are included
 * without their substitutions: a code assembled by interpolation would not match the
 * shape anyway, and a guard whose permission is computed at runtime is a separate
 * problem this file cannot see.
 */
const QUOTED = /'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\$\n]*)`/g

/**
 * Strings that have the shape of a permission code and are not one. Kept explicitly
 * rather than by loosening the pattern, so that adding to this list is a decision
 * somebody makes in a review.
 */
const NOT_PERMISSIONS = new Set<string>([
  // BD-A07 (30 Sep 2026). The SSE event type `dry-run.job.ts` publishes for an A-9 dry-run
  // job; its routes are gated by `rules.dry_run.run`.
  'rules.dry_run.progress',
  // Phase 4 (reviewed 16 Sep 2026, P4-FIX-13). The two SSE event types
  // `classification.controller.ts` publishes on the in-process bus, and the five labels
  // `third-pass-authorisation.ts` hands `assertSeconds()` so a non-integer seconds value
  // names the quantity that carried it. None is asked of `@RequirePermission`.
  'classification.run.started',
  'classification.run.completed',
  'subject.overtime.seconds',
  'coverage.covered.seconds',
  'coverage.uncovered.seconds',
  'coverage.remaining.seconds',
  'coverage.threshold.seconds',
  // A-13 (21 Sep 2026). The reason-required error's action label for `POST
  // /users/:id/reactivate` (`IAM_SENSITIVE_ACTIONS` in contracts/iam.ts). The endpoint
  // itself is guarded by `iam.users.deactivate` — the authority that may archive an
  // account may restore it — which the matrix decides.
  'iam.users.reactivate',
  // Code-field refactor L2 (10 Oct 2026). Reserved-reason `system_key`s for the three
  // negative-net decisions (`kernel/audit/reserved-reasons.ts`); they name reason rows,
  // not authorities — the override routes are gated by the payroll override permissions.
  'payroll.negative_net.carry_forward',
  'payroll.negative_net.employer_absorbs',
  'payroll.negative_net.documented_suspension',
])

/**
 * Blanks comments while preserving offsets, so a code named in prose is not mistaken for
 * a code the program uses. The same approach `tools/lint-money.ts` takes with SQL, and
 * for the same reason: this repo's comments quote its own identifiers on purpose.
 */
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

type Sighting = { file: string; line: number; code: string }

async function permissionSightings(): Promise<Sighting[]> {
  const files = await typeScriptFilesUnder(API_SRC)
  const sightings: Sighting[] = []

  for (const file of files) {
    const source = stripComments(await readFile(file, 'utf8'))
    const lines = source.split('\n')
    for (const [offset, text] of lines.entries()) {
      for (const match of text.matchAll(QUOTED)) {
        const value = match[1] ?? match[2] ?? match[3]
        if (value === undefined || value === '') continue
        if (!PERMISSION_SHAPE.test(value)) continue
        if (NOT_PERMISSIONS.has(value)) continue
        sightings.push({
          file: path.relative(path.resolve(API_SRC, '../..'), file),
          line: offset + 1,
          code: value,
        })
      }
    }
  }

  return sightings
}

describe('the authorisation matrix covers every permission the code asks for', () => {
  it('names no permission that the matrix has not decided', async () => {
    const known = new Set<string>(PERMISSIONS)
    const unknown = (await permissionSightings()).filter((s) => !known.has(s.code))

    // The message carries the file and line because the fix is never "add it to the
    // matrix" reflexively — it is to look at the endpoint and decide who may call it.
    expect(
      unknown.map((s) => `${s.code}  (${s.file}:${s.line})`),
      'these permission codes appear in api/src but have no row in api/test/authz/matrix.ts — ' +
        'an endpoint whose authorisation nobody has decided is not covered by a suite that ' +
        'cannot see it',
    ).toEqual([])
  })

  it('scans a real tree, so a broken scanner cannot read as a clean one', async () => {
    // Without this, a bug that made `typeScriptFilesUnder` return nothing would turn the
    // assertion above into a tautology — the exact failure mode `lint:money` exits 2 for.
    const files = await typeScriptFilesUnder(API_SRC)
    expect(files.length, 'api/src should not be empty').toBeGreaterThan(20)
  })

  it('strips comments, so prose naming a code is not evidence the code is used', () => {
    const source = [
      "// grants identity.person.read to hr",
      '/** and org.client.archive in a block */',
      "const guard = 'identity.person.create'",
    ].join('\n')

    const stripped = stripComments(source)
    const found = [...stripped.matchAll(QUOTED)]
      .map((m) => m[1] ?? m[2] ?? m[3])
      .filter((v): v is string => v !== undefined && PERMISSION_SHAPE.test(v))

    expect(found, 'only the string literal counts').toEqual(['identity.person.create'])
  })

  it('recognises the shape the database enforces, and nothing wider', () => {
    // `permission_code_is_module_entity_action` (migration 0005) is
    // `code = module || '.' || entity || '.' || action`. Two segments or four is not a
    // permission code, and neither is anything carrying a capital or a dash — so a
    // version string, a MIME type or a dotted file name cannot be mistaken for one.
    for (const code of PERMISSIONS) {
      expect(PERMISSION_SHAPE.test(code), `${code} must match the scanner's own shape`).toBe(true)
    }
    for (const notACode of [
      'a.b',
      'a.b.c.d',
      'Asia.Amman.Now',
      'application.json.utf8'.toUpperCase(),
      'some-file.spec.ts',
      '1.2.3',
    ]) {
      expect(PERMISSION_SHAPE.test(notACode), `${notACode} must not look like a permission`).toBe(
        false,
      )
    }
  })
})
