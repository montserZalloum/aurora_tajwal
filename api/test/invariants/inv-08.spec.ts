import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  MERGE_MATCH_SIGNALS,
  type MergeExecuteInput,
  type MergeMatchSignal,
  type MergePreviewInput,
  type ResolveIdentityInput,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { MERGE_SIGNAL_WEIGHTS, type IdentityResolver } from '../../src/kernel/identity/index.js'
import { A5_NAME_AR, seedMergeCandidateFixture, seedPersonFixture } from '../fixtures/p1/index.js'
import { ownerPool } from '../setup.js'

/**
 * **PRD-INV-8** — "No join is keyed on a name, anywhere — and no free-text string ever
 * produces a terminal verdict about a person" (PRD §3.3, evidence §7-5, cases A5 and C9).
 *
 * Phase-1 `gate.md` §2, row `invariants/inv-08.spec.ts`, three clauses:
 *
 *   1. a static scan of `api/src/**` query text finds no `JOIN … ON … name_ar|name_en`
 *      and no Drizzle relation on a name column;
 *   2. `resolve()` and the merge scorer have no name input;
 *   3. `merge_candidate.matched_on` rejects the value `name` at the schema (`CHECK`).
 *
 * The corpus is A5 (`docs/requirements.md` §10, Cementra 5 r88): سامي العموش was keyed
 * twice — once with the "1" suffix the file used to disambiguate, once without. Two
 * different men, two national ids, ONE `name_ar` string. The name-keyed join showed the
 * totals one of them, and الدوام read the OTHER man's hours onto him. Both numbers looked
 * ordinary, so nobody went looking. C9 is the same failure on the import side: a client
 * department STRING was made a terminal `foreign` status, so a Tajwal employee whose
 * department was typed differently left payroll silently — `foreign` is not `quarantined`,
 * so PRD-INV-18's review queue never fired on him (PRD §3.2.4, the v1.1 correction).
 *
 * **This file is GREEN today, and that is correct.** Two of its three clauses are static
 * properties of a source tree that has not yet grown the code which would break them, and
 * the third is a `CHECK` migration 0103 has already landed. A green scan earns its place
 * only if it BITES later, so every detector below carries a positive control that feeds it
 * a real violation and asserts it is caught, and every scan carries an anti-tautology
 * guard: a walker that returned nothing, or a scanner that read no SQL, would otherwise
 * turn this whole file into an expensive way of asserting `[] === []`.
 *
 * What makes it fail, concretely:
 *   - P1-T05 writes `GET /persons?q=` as a join between `person` and a totals view on
 *     `name_ar` instead of filtering names over rows already joined on ids;
 *   - P1-T08's scanner scores name similarity into `matched_on`;
 *   - phase 3's importer joins the الدوام sheet to `person` by name;
 *   - a later phase adds `nameAr` to `resolve()`'s parameters or to the merge inputs.
 *
 * Comments are stripped before every scan, for the reason `permission-coverage.spec.ts`
 * strips them: this repo's doc comments name the forbidden constructs constantly and on
 * purpose — `kernel/identity/index.ts` says "never a join key (INV-8)" in prose, 0103's
 * comments quote the constraint's whole reasoning — and prose describing a rule must never
 * read as a breach of it, or the pressure becomes to stop writing the prose.
 */

const API_SRC = path.resolve(import.meta.dirname, '../../src')
const REPO_ROOT = path.resolve(API_SRC, '../..')
const IDENTITY_MODULE = path.join(API_SRC, 'kernel/identity/index.ts')

const CHECK_VIOLATION = '23514'

/** The two name columns every named business entity carries (CONVENTIONS §3). */
const NAME_COLUMN = /\bname_(?:ar|en)\b/i

/**
 * Where a SQL clause ends. `AND` and `OR` are deliberately absent: an `ON` predicate
 * conjoined with a name equality — `ON b.id = a.id AND b.name_ar = a.name_ar` — is a
 * name-keyed join wearing an id join's clothes, and it is the spelling a reviewer skims.
 */
const CLAUSE_END =
  /\b(?:where|group\s+by|order\s+by|having|limit|offset|union|except|intersect|returning|values|set|from|join)\b|;/i

/**
 * Blanks comments while preserving line breaks, so a construct named in prose is not
 * mistaken for one the program performs.
 *
 * Local rather than imported from `authz/permission-coverage.spec.ts`: a helper shared
 * between two gate scans is one edit away from weakening both at once, and this one has to
 * survive template literals that span lines, which that one never sees.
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

type QueryText = { line: number; text: string }

/**
 * The "query text" PRD §3.3's static check is about: every string literal in the file,
 * whitespace-normalised onto one line.
 *
 * Literals rather than the whole source, because a SQL statement in this codebase is
 * always inside a quoted string and a literal is a bounded unit — an `ON` clause cannot
 * run off the end of one and collect a `name_ar` from a statement forty lines below.
 * `${…}` substitutions become ` ? `: a fragment assembled at runtime is a separate problem
 * this scan cannot see, and leaving the expression in would let TypeScript identifiers
 * leak into text that is then read as SQL.
 */
function queryTexts(stripped: string): QueryText[] {
  const found: QueryText[] = []
  let index = 0
  let line = 1

  while (index < stripped.length) {
    const ch = stripped[index]
    if (ch === '\n') {
      line += 1
      index += 1
      continue
    }
    if (ch !== "'" && ch !== '"' && ch !== '`') {
      index += 1
      continue
    }

    const quote = ch
    const startLine = line
    let text = ''
    index += 1

    while (index < stripped.length) {
      const c = stripped[index]
      if (c === '\\') {
        text += ' '
        index += 2
        continue
      }
      if (c === quote) {
        index += 1
        break
      }
      if (c === '\n') {
        line += 1
        text += ' '
        index += 1
        continue
      }
      if (quote === '`' && c === '$' && stripped[index + 1] === '{') {
        let depth = 1
        index += 2
        while (index < stripped.length && depth > 0) {
          const d = stripped[index]
          if (d === '{') depth += 1
          else if (d === '}') depth -= 1
          else if (d === '\n') line += 1
          index += 1
        }
        text += ' ? '
        continue
      }
      text += c
      index += 1
    }

    found.push({ line: startLine, text: text.replace(/\s+/g, ' ').trim() })
  }

  return found
}

/** Every `ON` predicate in one query text, one entry per `JOIN`. */
function joinOnPredicates(text: string): string[] {
  const predicates: string[] = []
  for (const part of text.split(/\bjoin\b/i).slice(1)) {
    const on = /\bon\b/i.exec(part)
    if (!on) continue
    const rest = part.slice(on.index + on[0].length)
    const end = CLAUSE_END.exec(rest)
    predicates.push(end ? rest.slice(0, end.index) : rest)
  }
  return predicates
}

type Sighting = { file: string; line: number; rule: string; evidence: string }

/**
 * The four ways one query text can key a join on a name. Four rules rather than one
 * pattern, because they fail differently and the reviewer needs to be told WHICH:
 *
 *   join-on       `JOIN sheet s ON s.name_ar = p.name_ar` — the A5 defect, verbatim.
 *   join-using    `JOIN sheet USING (name_ar)` — the same join, spelled shorter.
 *   natural-join  joins on EVERY same-named column, which on this schema includes
 *                 `name_ar`. There is no natural join over two business tables here that
 *                 is not also a name-keyed join.
 *   comma-join    `FROM person a, person b WHERE a.name_ar = b.name_ar` — a name join with
 *                 no JOIN keyword in it at all, which is how the customer's own
 *                 reconciliation queries were written.
 */
function nameKeyedJoins(file: string, stripped: string): Sighting[] {
  const sightings: Sighting[] = []
  for (const query of queryTexts(stripped)) {
    for (const predicate of joinOnPredicates(query.text)) {
      if (NAME_COLUMN.test(predicate)) {
        sightings.push({ file, line: query.line, rule: 'join-on', evidence: predicate.trim() })
      }
    }
    if (/\busing\s*\(\s*[^)]*\bname_(?:ar|en)\b/i.test(query.text)) {
      sightings.push({ file, line: query.line, rule: 'join-using', evidence: query.text })
    }
    if (/\bnatural\s+(?:(?:inner|left|right|full)\s+)?(?:outer\s+)?join\b/i.test(query.text)) {
      sightings.push({ file, line: query.line, rule: 'natural-join', evidence: query.text })
    }
    if (/\b(?:\w+\.)?name_(?:ar|en)\s*=\s*(?:\w+\.)?name_(?:ar|en)\b/i.test(query.text)) {
      sightings.push({ file, line: query.line, rule: 'comma-join', evidence: query.text })
    }
  }
  return sightings
}

/**
 * The ORM half of clause 1. `drizzle-orm` is a dependency and `platform/db/pool.ts`
 * already hands out a `drizzle()` handle, so the day somebody writes a schema module the
 * relation declarations are where a name join hides: `references(() => person.nameAr)`
 * generates SQL the scan above never sees, because the SQL never appears in the source.
 *
 * Both patterns require a QUALIFIED column (`table.nameAr`), which is how drizzle names a
 * column and is not how a form config lists field names — `fields: ['name_ar']` is a list
 * of strings and is not a relation. No schema module exists today, so this finds nothing;
 * its positive control is what makes that nothing mean something.
 */
function ormRelationsOnName(file: string, stripped: string): Sighting[] {
  const sightings: Sighting[] = []
  const patterns: ReadonlyArray<readonly [string, RegExp]> = [
    [
      'orm-references',
      /\breferences\s*\(\s*\(\s*\)\s*=>[^)\n]*\b\w+\.(?:nameAr|nameEn|name_ar|name_en)\b/g,
    ],
    [
      'orm-relation-fields',
      /\b(?:fields|references|foreignColumns)\s*:\s*\[[^\]\n]*\b\w+\.(?:nameAr|nameEn|name_ar|name_en)\b/g,
    ],
  ]

  for (const [rule, pattern] of patterns) {
    for (const match of stripped.matchAll(pattern)) {
      const line = stripped.slice(0, match.index).split('\n').length
      sightings.push({ file, line, rule, evidence: match[0].replace(/\s+/g, ' ') })
    }
  }
  return sightings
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

type Scan = { files: number; queries: number; sqlQueries: number; sightings: Sighting[] }

async function scanApiSrc(): Promise<Scan> {
  const files = await typeScriptFilesUnder(API_SRC)
  const sightings: Sighting[] = []
  let queries = 0
  let sqlQueries = 0

  for (const file of files) {
    const relative = path.relative(REPO_ROOT, file)
    const stripped = stripComments(await readFile(file, 'utf8'))
    for (const query of queryTexts(stripped)) {
      queries += 1
      if (/\b(?:select|insert\s+into|update|delete\s+from|from|join)\b/i.test(query.text)) {
        sqlQueries += 1
      }
    }
    sightings.push(...nameKeyedJoins(relative, stripped), ...ormRelationsOnName(relative, stripped))
  }

  return { files: files.length, queries, sqlQueries, sightings }
}

function report(sightings: readonly Sighting[]): string[] {
  return sightings.map((s) => `${s.rule}  ${s.file}:${s.line}  ${s.evidence.slice(0, 120)}`)
}

// --------------------------------------------------------- compile-time clause 2
//
// The signature half of clause 2, asserted where signatures live: the type system. A change
// to any of these does not make an assertion below fail — it makes this FILE FAIL TO
// COMPILE, which `pnpm -C api exec tsc --noEmit` reports by name and vitest reports as the
// file erroring. That is the right blast radius for "resolution grew a name parameter":
// louder than a red test, and impossible to skip past.

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T

/** Any member of a union whose text contains `name` — `never` while none does. */
type NameLike<T> = Extract<T, `${string}name${string}`>

/**
 * Referenced by an `it` below, because `noUnusedLocals` is on and an unreferenced type
 * assertion is one deletion away from being nothing at all.
 */
const SIGNATURE_TYPE_ASSERTIONS: readonly [
  // resolve(deviceSerial, siteId, rawBadge, punchedAt) — four, and a fifth is a breach
  // whatever it happens to be called.
  Assert<Equals<Parameters<IdentityResolver['resolve']>['length'], 4>>,
  Assert<Parameters<IdentityResolver['resolve']> extends readonly string[] ? true : false>,
  // The wire shape of the same call (`POST /identity/resolve`): a device serial, a site, a
  // raw badge, an instant, and BR-5's provisional entry date. No name, no department string.
  Assert<
    Equals<
      Exclude<
        keyof ResolveIdentityInput,
        'device_serial' | 'site_id' | 'raw_badge' | 'punched_at' | 'pending_in_entry_date'
      >,
      never
    >
  >,
  // The merge scorer's alphabet. A5 is why `name` is not expressible: two men, one string.
  Assert<Equals<NameLike<MergeMatchSignal>, never>>,
  Assert<Equals<Exclude<keyof MergePreviewInput, 'a' | 'b' | 'survivor'>, never>>,
  Assert<
    Equals<
      Exclude<
        keyof MergeExecuteInput,
        'a' | 'b' | 'survivor' | 'reason_code_id' | 'note' | 'preview_hash'
      >,
      never
    >
  >,
] = [true, true, true, true, true, true]

describe('INV-8 · no join in api/src is keyed on a name', () => {
  it('finds no name-keyed join and no ORM relation on a name column', async () => {
    const scan = await scanApiSrc()

    // The message carries file, line and the offending fragment, because the fix is never
    // "delete the join" — it is to use the id both sides already have. A5's two rows differ
    // by national id AND by job number; the join that broke had both available to it.
    expect(
      report(scan.sightings),
      'api/src keys a join on a name (PRD-INV-8). سامي العموش is two men behind one ' +
        'name_ar string: a name-keyed join shows one of them and reads the other one\'s ' +
        'hours onto him. Join on person_id; filter by name over rows already joined.',
    ).toEqual([])
  })

  it('scanned a real tree, so a broken scanner cannot read as a clean one', async () => {
    // Without this, the assertion above is `[] === []` for whatever reason it happens to
    // be. The floors are well under today's counts (72 files, ~1,170 literals, ~98 of them
    // SQL) and are statements about the SCANNER, not about how big the codebase is.
    const scan = await scanApiSrc()
    expect(scan.files, 'api/src should not be empty').toBeGreaterThan(20)
    expect(scan.queries, 'string literals read').toBeGreaterThan(200)
    expect(
      scan.sqlQueries,
      'a scanner that reads no SQL proves nothing about SQL',
    ).toBeGreaterThan(20)
  })

  it('catches every spelling of a name-keyed join', () => {
    // The sabotage test, kept in the file. Each line is a real way the defect gets written,
    // and the scan has to survive somebody reformatting a query.
    const violations = [
      'const q = `SELECT p.id FROM person p JOIN sheet s ON s.name_ar = p.name_ar`',
      'const q = `SELECT 1 FROM person p LEFT JOIN d ON d.name_en = p.name_en WHERE p.id = $1`',
      // The one a reviewer skims past: a correct id join with a name equality conjoined.
      'const q = `SELECT 1 FROM a INNER JOIN b ON b.id = a.id AND b.name_ar = a.name_ar`',
      // Split over lines, the way a real query in this repo is written.
      'const q = `SELECT 1\n  FROM person p\n  JOIN attendance_sheet s\n' +
        '    ON s.name_ar = p.name_ar`',
      'const q = `SELECT 1 FROM a JOIN b USING (name_ar)`',
      'const q = `SELECT 1 FROM person NATURAL JOIN import_row`',
      'const q = `SELECT 1 FROM person a, person b WHERE a.name_ar = b.name_ar`',
      // Drizzle, where the join is generated and the SQL scan can never see it.
      'const rel = { fields: [person.nameAr], references: [importRow.nameAr] }',
      'const col = text("x").references(() => person.nameAr)',
    ]

    for (const source of violations) {
      const stripped = stripComments(source)
      const caught = [
        ...nameKeyedJoins('probe.ts', stripped),
        ...ormRelationsOnName('probe.ts', stripped),
      ]
      expect(caught.length, `undetected: ${source}`).toBeGreaterThan(0)
    }
  })

  it('does not call a name FILTER a name join', () => {
    // The mirror-image failure, and the one that would make this gate unusable. E-1's
    // search box matches a name by CONTAINS over rows already joined on ids
    // (`PersonListQuery.q`), A5 requires `q = 'سامي العموش'` to return BOTH men, and every
    // list screen orders by name. A scan that forbade the word would forbid the feature.
    const permitted = [
      'const q = `SELECT id, name_ar FROM person WHERE name_ar ILIKE $1`',
      'const q = `SELECT 1 FROM person p JOIN r ON r.person_id = p.id WHERE p.name_ar ILIKE $1`',
      'const q = `SELECT p.name_ar FROM person p JOIN site s ON s.id = p.site_id' +
        ' ORDER BY p.name_ar`',
      'const q = `INSERT INTO person (id, name_ar, name_en) VALUES ($1, $2, $3)`',
      'const q = `SELECT 1 FROM a JOIN b ON b.person_id = a.person_id GROUP BY a.name_ar`',
      // A bare-string column list is a projection, not a drizzle relation.
      "const columns = { fields: ['name_ar', 'name_en'] }",
    ]

    for (const source of permitted) {
      const stripped = stripComments(source)
      const caught = [
        ...nameKeyedJoins('probe.ts', stripped),
        ...ormRelationsOnName('probe.ts', stripped),
      ]
      expect(report(caught), `false positive on: ${source}`).toEqual([])
    }
  })

  it('strips comments, so prose naming the defect is not evidence of it', () => {
    const source = [
      '// never write JOIN sheet s ON s.name_ar = p.name_ar',
      '/** the A5 defect was `JOIN x ON x.name_en = p.name_en` */',
      'const q = `SELECT 1 FROM person p JOIN x ON x.person_id = p.id`',
    ].join('\n')

    const stripped = stripComments(source)
    expect(report(nameKeyedJoins('probe.ts', stripped))).toEqual([])
    expect(queryTexts(stripped).map((q) => q.text)).toEqual([
      'SELECT 1 FROM person p JOIN x ON x.person_id = p.id',
    ])
  })
})

describe('A5 · resolution and the merge scorer take no name', () => {
  it('holds the compile-time signature assertions', () => {
    // These are `true` at runtime by construction; the assertion that matters was made by
    // the type checker, above. This `it` exists so the constant is referenced and so a
    // reader of the test output sees that the clause was claimed at all.
    expect(SIGNATURE_TYPE_ASSERTIONS).toEqual([true, true, true, true, true, true])
  })

  it('declares resolve() with no name parameter', async () => {
    // The source-text half, because the compile-time half cannot say WHICH parameter is
    // wrong and this is the message the implementer reads. §3.5's resolver takes a device
    // serial, a site, a raw badge and an instant: a badge resolves through a scoped
    // identifier chain or it quarantines. A name would be a second, softer key into the
    // same lookup, and the soft key is the one that wins arguments.
    const stripped = stripComments(await readFile(IDENTITY_MODULE, 'utf8')).replace(/\s+/g, ' ')
    const signatures = [...stripped.matchAll(/\bresolve\s*\(([^)]*)\)/g)]

    expect(
      signatures.length,
      'resolve() must be declared in kernel/identity — a scan that found no signature ' +
        'proves nothing about the signature',
    ).toBeGreaterThanOrEqual(1)

    for (const signature of signatures) {
      const parameters = (signature[1] ?? '')
        .split(',')
        .map((parameter) => parameter.trim())
        .filter((parameter) => parameter !== '')
      expect(
        parameters.filter((parameter) => /name/i.test(parameter)),
        'IdentityResolver.resolve takes no name (INV-8)',
      ).toEqual([])
    }
  })

  it('declares the resolver dependencies with no name input', async () => {
    // The callback the caller supplies is the resolver's only other input (BR-5's pending
    // in-punch). If a name were ever to reach the resolver, it would reach it here.
    const stripped = stripComments(await readFile(IDENTITY_MODULE, 'utf8')).replace(/\s+/g, ' ')

    const punch = /export type PendingInPunchLookup = \(punch: \{([^}]*)\}/.exec(stripped)
    expect(punch, 'PendingInPunchLookup must be declared').not.toBeNull()
    expect(/name/i.test(punch?.[1] ?? 'name'), 'the punch shape carries no name').toBe(false)

    const deps = /export type ResolverDeps = \{([^}]*)\}/.exec(stripped)
    expect(deps, 'ResolverDeps must be declared').not.toBeNull()
    expect(/name/i.test(deps?.[1] ?? 'name'), 'ResolverDeps carries no name').toBe(false)
  })

  it('weights only the four id signals, and weights them as decimal strings', () => {
    // The scorer IS `MERGE_SIGNAL_WEIGHTS`: §2.3 makes `score` the sum of the weights of
    // `matched_on` and of nothing else. A name-similarity weight would have to appear here
    // as a key, so the key set is the scorer's entire input alphabet.
    expect(Object.keys(MERGE_SIGNAL_WEIGHTS).toSorted()).toEqual(
      [...MERGE_MATCH_SIGNALS].toSorted(),
    )
    expect(
      Object.keys(MERGE_SIGNAL_WEIGHTS).filter((key) => /name/i.test(key)),
      'a name may be computed and shown beside a pair, and may never carry weight',
    ).toEqual([])

    for (const [signal, weight] of Object.entries(MERGE_SIGNAL_WEIGHTS)) {
      // INV-5: `score` is NUMERIC(5,2) at rest and a string on the wire. A float that has
      // already lost precision cannot be recovered, and a threshold compared against one is
      // a merge decided by rounding.
      expect(typeof weight, `${signal}'s weight is a decimal string`).toBe('string')
      expect(weight, `${signal}'s weight is a decimal string`).toMatch(/^\d+\.\d{2}$/)
    }
  })
})

describe('A5 · the schema refuses a name as merge evidence', () => {
  let personA: string
  let personB: string

  beforeEach(async () => {
    // Seeded per TEST: setup.ts truncates in a beforeEach, so a beforeAll would leave these
    // two men gone before the first assertion ran.
    //
    // Ids, job numbers and national ids are spelled out rather than left to
    // `seedPersonFixture`'s `n` defaults. `person.master_job_number` is UNIQUE, and so is
    // the `internal_reference` identifier the builder derives from the last six characters
    // of the person id — so every spec that takes the default `n` is claiming the same
    // keys as every other. These two men belong to this file and to nothing else.
    personA = (
      await seedPersonFixture({
        id: '01INV08PERSONA0000000000A1',
        nameAr: A5_NAME_AR,
        masterJobNumber: '810001',
        nationalId: '9880000001',
      })
    ).id
    personB = (
      await seedPersonFixture({
        // A5's shape on purpose: the identical name string, two different men. The pair
        // every assertion below is about.
        id: '01INV08PERSONB0000000000B2',
        nameAr: A5_NAME_AR,
        masterJobNumber: '810002',
        nationalId: '9880000002',
      })
    ).id
  })

  /**
   * Attempts one candidate row and rolls back, whatever happens.
   *
   * Rolled back rather than committed because `merge_candidate_pair` allows ONE candidate
   * per unordered pair, so a dozen attempts over the same two men would otherwise collide
   * on a unique index and report `23505` for every case after the first — a false green
   * dressed as a failure. Raw SQL rather than `seedMergeCandidateFixture`, because
   * `matched_on` is typed `MergeMatchSignal[]` and a name is not expressible through it:
   * the point of this describe is that the DATABASE refuses one too.
   */
  async function attemptCandidate(matchedOn: readonly string[]): Promise<void> {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO merge_candidate (id, person_a_id, person_b_id, score, matched_on, status)
         VALUES ('01MCNDPROBE00000000000001', $1, $2, 0.60, $3::text[], 'pending')`,
        [personA, personB, matchedOn],
      )
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
  }

  it('rejects matched_on = {name} with a check violation', async () => {
    // GREEN TODAY, deliberately: migration 0103 has landed, and INV-8's third clause is a
    // property of the database rather than of code still to be written. The constraint is
    // named in the assertion because a check violation raised by some OTHER constraint
    // would otherwise read as this one holding.
    await expect(attemptCandidate(['name'])).rejects.toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'merge_candidate_matched_on_is_evidence',
    })
  })

  it('rejects every other spelling, and a name riding along with a real signal', async () => {
    // A scorer that cannot record its reason cannot reach its verdict — refused by the
    // DATABASE, not by the service and not by the form. The mixed case matters most:
    // `['national_id', 'name']` is what gets written when somebody adds "and the names are
    // close" to a rule that already worked.
    for (const matchedOn of [
      ['name'],
      ['name_ar'],
      ['name_en'],
      ['name_similarity'],
      ['display_name'],
      ['national_id', 'name'],
    ]) {
      await expect(
        attemptCandidate(matchedOn),
        `matched_on = {${matchedOn.join(', ')}} must be refused`,
      ).rejects.toMatchObject({ code: CHECK_VIOLATION })
    }
  })

  it('rejects an empty matched_on — a candidate with no reason is a verdict', async () => {
    await expect(attemptCandidate([])).rejects.toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'merge_candidate_matched_on_is_evidence',
    })
  })

  it('accepts the four id signals, so the refusal is about the name', async () => {
    // The positive control. Without it, a fixture that could not write a candidate row at
    // all would make every rejection above pass for entirely the wrong reason.
    for (const signal of MERGE_MATCH_SIGNALS) {
      await expect(
        attemptCandidate([signal]),
        `${signal} must be admissible`,
      ).resolves.toBeUndefined()
    }
    await expect(attemptCandidate([...MERGE_MATCH_SIGNALS])).resolves.toBeUndefined()
  })

  it('admits exactly the signals @tajwal/contracts declares, and no fifth', async () => {
    // The two closed sets — `MERGE_MATCH_SIGNALS` in the contracts package and the ARRAY
    // inside the CHECK — must not drift apart. If they do, one of them is decorative:
    // either the database admits a signal the type forbids, or the type offers one that
    // every insert refuses. Read out of `pg_get_constraintdef` rather than out of the
    // migration file, so this is the constraint the database is actually enforcing.
    const { rows } = await ownerPool().query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition
         FROM pg_constraint
        WHERE conname = 'merge_candidate_matched_on_is_evidence'`,
    )
    const definition = rows[0]?.definition
    expect(definition, 'the CHECK must exist — migration 0103').toBeDefined()

    const admitted = [...(definition ?? '').matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1])
    expect(admitted.toSorted()).toEqual([...MERGE_MATCH_SIGNALS].toSorted())
    expect(definition, 'a candidate with no evidence is refused too').toContain(
      'cardinality(matched_on) > 0',
    )
  })

  it('keeps the pending candidate a fixture writes with an id signal', async () => {
    // A6's four spelling variants: the pair is proposed on the shared NATIONAL ID, and the
    // different spellings are what a human is then shown — never what the machine decided
    // on. `count(*)::text`, because pg returns counts as strings.
    const candidate = await seedMergeCandidateFixture({
      personAId: personA,
      personBId: personB,
      matchedOn: ['national_id'],
    })

    const { rows } = await ownerPool().query<{ matched_on: string[]; status: string }>(
      'SELECT matched_on, status FROM merge_candidate WHERE id = $1',
      [candidate.id],
    )
    expect(rows[0]?.matched_on).toEqual(['national_id'])
    expect(rows[0]?.status).toBe('pending')

    const counted = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM merge_candidate',
    )
    expect(Number(counted.rows[0]?.count ?? '0')).toBe(1)
  })
})

describe('C9 · a free-text string never becomes a terminal status', () => {
  it('has no terminal `foreign` sighting status — only `foreign_candidate`', async () => {
    // INV-8's second half, at the schema, and GREEN today because 0104 has landed. PRD
    // §3.2.4 records the v1.1 correction: `foreign` WAS a terminal state reached by
    // matching a client department STRING, so a Tajwal employee whose department was typed
    // differently left payroll silently — `foreign` is not `quarantined`, so PRD-INV-18's
    // review queue never fired on him. The string is evidence into a queue now, and the
    // closed set is what makes the old state unwritable.
    const attempt = (id: string, badge: string, status: string) =>
      ownerPool().query(
        `INSERT INTO unresolved_badge_sighting
           (id, raw_badge, device_serial, site_id, first_seen_at, last_seen_at, punch_count,
            status)
         VALUES ($1, $2, 'PROBE-DEV-01', NULL, now(), now(), 1, $3)`,
        [id, badge, status],
      )

    await expect(
      attempt('01SGHTPROBE00000000000001', '7741', 'foreign'),
      'a department string is evidence into a queue, never a verdict',
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })

    // …while the candidate state, which puts the badge into E-4's queue, is accepted. The
    // contrast is what makes the refusal a policy rather than a broken insert. Distinct
    // badges, because `UNIQUE (raw_badge, device_serial)` would otherwise answer 23505.
    await expect(attempt('01SGHTPROBE00000000000002', '7742', 'foreign_candidate')).resolves
      .toBeDefined()
    await expect(attempt('01SGHTPROBE00000000000003', '7743', 'open')).resolves.toBeDefined()
  })
})
