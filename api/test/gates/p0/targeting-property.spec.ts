import {
  SCOPE_LEVELS,
  scopeLevelOf,
  targetingSchema,
  type Node,
  type Targeting,
  type TargetingAttr,
  type TargetingSubject,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTargetingCompiler, type TargetingCompiler } from '../../../src/kernel/rules/index.js'
import { condition, target } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 gate · the targeting compiler's two faces must be one predicate.
 *
 * spec §2.1, last bullet: "The compiler produces two things from one AST:
 * matches(subject): boolean (used by the resolver) and a SQL fragment over the
 * cohort view (used by the completeness check). A property test asserts the two
 * agree on 1,000 random subjects." This file is that property test. It has no row
 * of its own in gate.md §2; it underwrites two that do —
 * `completeness-gap-and-ambiguity.spec.ts` and `completeness-person-scope.spec.ts` —
 * because both of those only mean anything if the check and the resolver are asking
 * the same question.
 *
 * Why it is worth a file. The completeness check enumerates cohorts in SQL and
 * decides, per cohort, whether a rule covers it. The resolver decides the same thing
 * in memory at payroll time. If the two predicates drift apart the check reports gaps
 * that are not gaps and — the expensive direction — stays silent about cohorts that
 * really are uncovered, or blesses a winner that is not the winner at run time. That
 * is the previous vendor's failure exactly (third meeting §5.3: «الفحص يصادق على
 * فائزٍ ليس هو الفائز الفعلي» — the check certifies a winner that is not the actual
 * winner). Widening the enumeration to every targeting attribute, which §5.3 asks
 * for, only helps if the widened enumeration means the same thing as the resolver.
 *
 * The disagreements this catches are not exotic. They are the ordinary seam between
 * a language with `undefined` and a language with three-valued logic: `NOT (client =
 * 'X')` is NULL — and therefore false — for a cohort with no client, while
 * `!(subject.client === 'X')` is true. One is a rule that covers the cohort, the
 * other is a gap. Several trees below are chosen to sit on that seam. The property
 * does not dictate WHICH answer is right; it dictates that both halves give the same
 * one, and that whoever implements P0-T09 has to decide on purpose.
 *
 * The cohort relation. No migration defines a cohort view yet (the P0 CohortSource is
 * seed-backed), so this file builds the relation `toSql` is compiled against and, in
 * doing so, fixes its shape: one column per `TargetingSubject` field, same names,
 * `tags TEXT[]`, `date DATE`, absent attributes as NULL. It lives in its own schema
 * rather than in `public` because `public` belongs to the migrations — truncateAll()
 * and the business-table scans walk it, and a probe fixture must not look like a
 * business table to either of them.
 *
 * Red until P0-T09: `createTargetingCompiler()` throws today. The scopeLevelOf block
 * at the bottom is green today and is meant to be — that function already exists in
 * the contracts, and the rest of the engine is built on it being right.
 */

// ------------------------------------------------------------- the universe
//
// Small and closed on purpose. A thousand subjects drawn from a wide universe would
// mostly miss every tree; drawn from this one they collide constantly, which is where
// the two predicates get a chance to differ. `undefined` is a member of the
// organisational attributes because a real cohort vector has holes — not every person
// is under a client, and the completeness check must enumerate those cohorts too.

const LEGAL_ENTITY = 'TAJWAL'
const CLIENTS = ['CL-JPMC', 'CL-CEMENTRA', 'CL-LAFARGE', undefined] as const
const COMMERCIAL_CONTRACTS = ['CC-JPMC-2026', 'CC-CEMENTRA-2026', undefined] as const
const SITES = ['SITE-JPMC', 'SITE-CEMENTRA', 'SITE-SHUTDOWN', undefined] as const
const DEPARTMENTS = ['DEPT-MAINT-CENTRAL', 'DEPT-STORES', 'DEPT-OPERATIONS', undefined] as const
const CONTRACT_TYPES = ['full_time', 'seasonal', 'daily_wage'] as const
const ATTENDANCE_TYPES = ['shift', 'daily', 'flat_cycle'] as const
const JOB_TITLES = ['fitter', 'electrician', 'driver'] as const
const GRADES = ['A', 'B', 'C'] as const
const NATIONALITIES = ['JO', 'EG', 'BD'] as const
const TAGS = ['01JTAGNIGHT000000000000000001', '01JTAGEXEMPT0000000000000001', '01JTAGACTING0000000000000001'] as const
const TAG_NIGHT_ID = TAGS[0]
const TAG_EXEMPT_ID = TAGS[1]

/**
 * FR-EMP-11, the vector's one boolean. `undefined` is a member for the same reason it
 * is a member of the organisational attributes: `TargetingSubject.fingerprint_exempt`
 * is optional and phase 0's seed source does not set it, so a cohort reaches SQL with
 * the column NULL — and PD-22 says such a cohort SATISFIES a negative condition. A
 * universe of `true | false` alone would let a NULL-blind `not_in` pass this file.
 */
const FINGERPRINT_EXEMPT = [true, false, undefined] as const

const PERSONS: string[] = Array.from(
  { length: 12 },
  (_, index) => `PERSON-${String(index + 1).padStart(4, '0')}`,
)

/** Two business dates in every month of 2026, so `between` has boundaries to land on. */
const DATES: string[] = Array.from({ length: 12 }, (_, month) =>
  String(month + 1).padStart(2, '0'),
).flatMap((month) => [`2026-${month}-01`, `2026-${month}-15`])

/** spec §2.1 names the number: a thousand subjects, every run, the same thousand. */
const SUBJECT_COUNT = 1_000

/** Any fixed seed would do; this one is the golden case's period (spec §2.6). */
const SEED = 20260515

// --------------------------------------------------------------- generation

/**
 * The house xorshift (`packages/seed-data/src/rand.ts`, PD-7), copied rather than
 * imported so this file's thousand subjects are pinned to the bit sequence written
 * here and cannot quietly change when the reference dataset's generator does.
 * Math.random() would make a failure unreproducible, which for a property test means
 * unfixable.
 */
function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >> 17
    s ^= s << 5
    s >>>= 0
    return s / 4294967296
  }
}

function pick<T>(rnd: () => number, values: readonly T[]): T {
  return values[Math.floor(rnd() * values.length) % values.length] as T
}

function generateSubjects(): TargetingSubject[] {
  const rnd = seeded(SEED)
  const subjects: TargetingSubject[] = []
  for (let n = 0; n < SUBJECT_COUNT; n++) {
    subjects.push({
      legal_entity: LEGAL_ENTITY,
      client: pick(rnd, CLIENTS),
      commercial_contract: pick(rnd, COMMERCIAL_CONTRACTS),
      site: pick(rnd, SITES),
      department: pick(rnd, DEPARTMENTS),
      contract_type: pick(rnd, CONTRACT_TYPES),
      attendance_type: pick(rnd, ATTENDANCE_TYPES),
      job_title: pick(rnd, JOB_TITLES),
      grade: pick(rnd, GRADES),
      nationality: pick(rnd, NATIONALITIES),
      // Each tag drawn independently, so all eight combinations occur — including
      // the empty set, which is where `lacks` and `has` disagree most easily.
      tags: TAGS.filter(() => rnd() < 0.4),
      person_id: pick(rnd, PERSONS),
      date: pick(rnd, DATES),
      // Drawn last on purpose: every field above takes the same bits it took before
      // this attribute existed, so the thirteen older trees still face the population
      // they were written against.
      fingerprint_exempt: pick(rnd, FINGERPRINT_EXEMPT),
    })
  }
  return subjects
}

const SUBJECTS = generateSubjects()

// ---------------------------------------------------------- the cohort relation

const PROBE_SCHEMA = 'targeting_probe'
const COHORT = `${PROBE_SCHEMA}.cohort`
const DECOY = `${PROBE_SCHEMA}.other_cohort`

/**
 * One column per TargetingSubject field, same names. `row_no` is the only addition:
 * the two halves are compared by row identity, and a cohort vector is not unique.
 * `date` is quoted because it is a keyword in the col_name class — a compiler that
 * qualifies with its alias (`c.date`) never has to care, which is the point of the
 * alias test below.
 */
const COHORT_COLUMNS = `
  row_no               INTEGER PRIMARY KEY,
  legal_entity         TEXT NOT NULL,
  client               TEXT,
  commercial_contract  TEXT,
  site                 TEXT,
  department           TEXT,
  contract_type        TEXT,
  attendance_type      TEXT,
  job_title            TEXT,
  grade                TEXT,
  nationality          TEXT,
  fingerprint_exempt   BOOLEAN,
  tags                 TEXT[] NOT NULL DEFAULT '{}',
  person_id            TEXT,
  "date"               DATE NOT NULL
`

async function buildCohortRelation(): Promise<void> {
  const owner = ownerPool()
  // Dropped on the way in as well as on the way out: a run that died mid-file must
  // not leave the next one asserting against a half-built population.
  await owner.query(`DROP SCHEMA IF EXISTS ${PROBE_SCHEMA} CASCADE`)
  await owner.query(`CREATE SCHEMA ${PROBE_SCHEMA}`)
  await owner.query(`CREATE TABLE ${COHORT} (${COHORT_COLUMNS})`)
  await owner.query(`CREATE TABLE ${DECOY} (${COHORT_COLUMNS})`)

  await owner.query(
    `INSERT INTO ${COHORT}
       (row_no, legal_entity, client, commercial_contract, site, department, contract_type,
        attendance_type, job_title, grade, nationality, fingerprint_exempt, tags,
        person_id, "date")
     SELECT (r->>'row_no')::int,
            r->>'legal_entity', r->>'client', r->>'commercial_contract', r->>'site',
            r->>'department', r->>'contract_type', r->>'attendance_type', r->>'job_title',
            r->>'grade', r->>'nationality', (r->>'fingerprint_exempt')::boolean,
            ARRAY(SELECT jsonb_array_elements_text(r->'tags')),
            r->>'person_id', (r->>'date')::date
       FROM jsonb_array_elements($1::jsonb) AS r`,
    // JSON.stringify drops undefined-valued keys, so an absent attribute arrives as a
    // missing key and `->>` yields NULL — which is exactly how the real cohort view
    // will represent "this person is under no client".
    [JSON.stringify(SUBJECTS.map((subject, row_no) => ({ row_no, ...subject })))],
  )

  // One row, same column names. See the alias test.
  await owner.query(
    `INSERT INTO ${DECOY} (row_no, legal_entity, tags, "date")
     VALUES (0, $1, '{}'::text[], DATE '2026-05-15')`,
    [LEGAL_ENTITY],
  )
}

// -------------------------------------------------------------- the two halves

function memoryMatches(compiler: TargetingCompiler, targeting: Targeting): number[] {
  const matched: number[] = []
  SUBJECTS.forEach((subject, rowNo) => {
    if (compiler.matches(targeting, subject)) matched.push(rowNo)
  })
  return matched
}

/**
 * The fragment is parenthesised because that is how the completeness check will use
 * it — ANDed with its own cohort scoping — and a fragment that only works as the
 * whole of a WHERE clause is a fragment that breaks the first time it is composed.
 */
async function sqlMatches(fragment: { text: string; values: unknown[] }): Promise<number[]> {
  const { rows } = await ownerPool().query<{ row_no: number }>(
    `SELECT c.row_no FROM ${COHORT} c WHERE (${fragment.text}) ORDER BY c.row_no`,
    fragment.values,
  )
  return rows.map((row) => row.row_no)
}

/** A failure has to name a subject someone can read, not a row number. */
function sample(rows: number[]): Array<{ row: number; subject: TargetingSubject | undefined }> {
  return rows.slice(0, 3).map((row) => ({ row, subject: SUBJECTS[row] }))
}

// ------------------------------------------------------------------- the trees

type TargetingCase = { name: string; targeting: Targeting }

/**
 * What an A-10 rule actually looks like once an author has been at it: an org
 * condition, an alternative, an exclusion, a period and a person carve-out. It is
 * named because three of the tests below need one tree that exercises every corner
 * of the grammar at once.
 */
const EVERYTHING: Targeting = {
  all: [
    condition('legal_entity', 'eq', LEGAL_ENTITY),
    {
      any: [
        condition('site', 'in', ['SITE-JPMC', 'SITE-CEMENTRA']),
        condition('client', 'eq', 'CL-LAFARGE'),
      ],
    },
    {
      not: {
        any: [
          condition('tag', 'has', TAG_EXEMPT_ID),
          condition('attendance_type', 'eq', 'flat_cycle'),
        ],
      },
    },
    condition('date_range', 'between', { from: '2026-03-01', to: '2026-10-01' }),
    condition('person', 'not_in', PERSONS.slice(0, 2)),
  ],
}

const TREES: TargetingCase[] = [
  {
    name: 'eq · site',
    targeting: target('site', 'eq', 'SITE-JPMC'),
  },
  {
    name: 'in · department',
    targeting: target('department', 'in', ['DEPT-MAINT-CENTRAL', 'DEPT-STORES']),
  },
  {
    // The attribute is always present, so this one is about the list only.
    name: 'not_in · nationality, always present',
    targeting: target('nationality', 'not_in', ['EG']),
  },
  {
    // The attribute is sometimes absent. In SQL `client NOT IN ('CL-JPMC')` is NULL
    // for a cohort with no client and the row drops out; in JavaScript the same
    // condition is plainly true. Whichever answer P0-T09 picks, a rule that covers a
    // cohort in the resolver and not in the check is a gap the report will not show.
    name: 'not_in · client, sometimes absent',
    targeting: target('client', 'not_in', ['CL-JPMC']),
  },
  {
    // FR-EMP-11. The one boolean column: in memory `String(true) === String(true)`, in
    // SQL `fingerprint_exempt::text = 'true'`. Without the cast Postgres has no
    // `boolean = text` operator at all and this tree cannot even run.
    name: 'eq · fingerprint_exempt, written as a boolean',
    targeting: target('fingerprint_exempt', 'eq', true),
  },
  {
    // The same attribute written the other legal way. An author who types 'true' and an
    // author who types true must select the same cohort, in both halves.
    name: 'in · fingerprint_exempt, written as a string',
    targeting: target('fingerprint_exempt', 'in', ['true']),
  },
  {
    // The PD-22 seam on a boolean: the cohorts whose flag is NULL must match, exactly
    // as `undefined` does in memory. `fingerprint_exempt::text <> ALL(...)` alone is
    // NULL for them and they drop out of the completeness check but not the resolver.
    name: 'not_in · fingerprint_exempt, sometimes absent',
    targeting: target('fingerprint_exempt', 'not_in', ['true']),
  },
  {
    name: 'has · tag',
    targeting: target('tag', 'has', TAG_NIGHT_ID),
  },
  {
    // `lacks` over an empty tag array: the cohorts with no tags at all must match, in
    // both halves. `NOT (tags @> ...)` and `!tags.includes(...)` agree here only if
    // the SQL side never lets the array be NULL.
    name: 'lacks · tag',
    targeting: target('tag', 'lacks', TAG_EXEMPT_ID),
  },
  {
    // Half-open [from, to), the house convention for every dated range (CONVENTIONS
    // §3, `daterange(valid_from, valid_to, '[)')`). The population lands exactly on
    // both boundaries: 2026-04-01 is inside, 2026-07-01 is outside. If one half reads
    // the range closed and the other half-open, the disagreement is one day per
    // boundary — a day of a different multiplier for a whole site.
    name: 'between · date_range, closed at both ends',
    targeting: target('date_range', 'between', { from: '2026-04-01', to: '2026-07-01' }),
  },
  {
    name: 'between · date_range, open-ended',
    targeting: target('date_range', 'between', { from: '2026-09-01', to: null }),
  },
  {
    name: 'nested · any inside all, with a not',
    targeting: {
      all: [
        {
          any: [
            condition('site', 'eq', 'SITE-JPMC'),
            condition('site', 'eq', 'SITE-CEMENTRA'),
          ],
        },
        { not: condition('tag', 'has', TAG_EXEMPT_ID) },
        condition('contract_type', 'in', ['full_time', 'seasonal']),
      ],
    },
  },
  {
    name: 'not · around a group',
    targeting: {
      not: {
        any: [condition('site', 'eq', 'SITE-SHUTDOWN'), condition('grade', 'eq', 'C')],
      },
    },
  },
  {
    // The same seam as the not_in case, reached through the grammar's own negation.
    name: 'not · around a condition on a sometimes-absent attribute',
    targeting: { not: { all: [condition('client', 'eq', 'CL-JPMC')] } },
  },
  {
    // Third meeting §4.2: "only these people". The completeness check has to see
    // person-scope rules or it validates a winner that never wins (§5.3).
    name: 'person · in',
    targeting: {
      all: [condition('site', 'eq', 'SITE-JPMC'), condition('person', 'in', PERSONS.slice(0, 3))],
    },
  },
  {
    // "everyone matching the rest, except these" — the excluded people must fall out
    // of the SQL cohort exactly as they fall out of the resolver's candidate list.
    name: 'person · not_in',
    targeting: {
      all: [
        condition('site', 'eq', 'SITE-JPMC'),
        condition('person', 'not_in', PERSONS.slice(0, 1)),
      ],
    },
  },
  { name: 'everything at once', targeting: EVERYTHING },
]

// ------------------------------------------------------------------- the tests

describe('phase-0 gate · matches() and toSql() are one predicate', () => {
  beforeAll(async () => {
    await buildCohortRelation()
  })

  afterAll(async () => {
    await ownerPool().query(`DROP SCHEMA IF EXISTS ${PROBE_SCHEMA} CASCADE`)
  })

  it('generates the same thousand subjects on every run', () => {
    expect(SUBJECTS).toHaveLength(SUBJECT_COUNT)
    // Two independent draws from the same seed. If this ever fails, something in the
    // generator has reached for the clock or for Math.random(), and every failure
    // this file reports afterwards would be unreproducible.
    expect(generateSubjects()).toEqual(SUBJECTS)
  })

  it('covers the whole attribute universe, so no tree is tested against a slice', () => {
    const distinct = (read: (subject: TargetingSubject) => string | undefined): number =>
      new Set(SUBJECTS.map(read)).size

    expect(distinct((s) => s.legal_entity)).toBe(1)
    expect(distinct((s) => s.client), 'including the cohorts with no client').toBe(CLIENTS.length)
    expect(distinct((s) => s.commercial_contract)).toBe(COMMERCIAL_CONTRACTS.length)
    expect(distinct((s) => s.site)).toBe(SITES.length)
    expect(distinct((s) => s.department)).toBe(DEPARTMENTS.length)
    expect(distinct((s) => s.contract_type)).toBe(CONTRACT_TYPES.length)
    expect(distinct((s) => s.attendance_type)).toBe(ATTENDANCE_TYPES.length)
    expect(distinct((s) => s.job_title)).toBe(JOB_TITLES.length)
    expect(distinct((s) => s.grade)).toBe(GRADES.length)
    expect(distinct((s) => s.nationality)).toBe(NATIONALITIES.length)
    expect(distinct((s) => s.person_id)).toBe(PERSONS.length)
    expect(distinct((s) => s.date)).toBe(DATES.length)
    // All eight tag combinations, the empty set included.
    expect(new Set(SUBJECTS.map((s) => [...s.tags].join(','))).size).toBe(2 ** TAGS.length)
    expect(
      new Set(SUBJECTS.map((s) => s.fingerprint_exempt)),
      'including the cohorts whose exemption flag is not set at all (PD-22)',
    ).toEqual(new Set(FINGERPRINT_EXEMPT))
  })

  it('mirrors every subject into the cohort relation, NULLs and all', async () => {
    const { rows } = await ownerPool().query<{
      total: string
      with_client: string
      night_tagged: string
      distinct_dates: string
    }>(
      `SELECT count(*)::text                                                AS total,
              count(client)::text                                           AS with_client,
              (count(*) FILTER (WHERE tags @> ARRAY['${TAG_NIGHT_ID}']))::text AS night_tagged,
              count(DISTINCT "date")::text                                  AS distinct_dates
         FROM ${COHORT}`,
    )
    expect(rows[0]?.total).toBe(String(SUBJECT_COUNT))
    expect(rows[0]?.distinct_dates).toBe(String(DATES.length))
    expect(Number(rows[0]?.night_tagged ?? 0)).toBeGreaterThan(0)
    const withClient = Number(rows[0]?.with_client ?? 0)
    expect(withClient).toBeGreaterThan(0)
    // The NULL cohorts are the whole reason several trees exist; if the fixture lost
    // them the property would pass without ever visiting the interesting case.
    expect(withClient, 'some cohorts must reach SQL with no client at all').toBeLessThan(
      SUBJECT_COUNT,
    )
  })

  it.each(TREES)('$name is legal targeting grammar', ({ name, targeting }) => {
    // A tree the grammar would reject at save time proves nothing about the compiler.
    const parsed = targetingSchema.safeParse(targeting)
    expect(parsed.success ? [] : parsed.error.issues, `${name} is not valid targeting`).toEqual([])
  })

  it.each(TREES)('$name · the two halves agree on all 1,000 subjects', async (tree) => {
    const { name, targeting } = tree
    const compiler = createTargetingCompiler()
    const inMemory = memoryMatches(compiler, targeting)
    const inSql = await sqlMatches(compiler.toSql(targeting, 'c'))

    const sqlRows = new Set(inSql)
    const memoryRows = new Set(inMemory)
    expect(
      {
        resolverOnly: sample(inMemory.filter((row) => !sqlRows.has(row))),
        completenessCheckOnly: sample(inSql.filter((row) => !memoryRows.has(row))),
      },
      `${name}: the resolver's predicate and the completeness check's predicate disagree`,
    ).toEqual({ resolverOnly: [], completenessCheckOnly: [] })

    // Agreement on nobody is agreement about nothing. Both bounds are assertions
    // about this file's own universe: if a tree stops selecting a proper subset the
    // property has quietly become vacuous and needs a new tree, not a green tick.
    expect(inMemory.length, `${name} matched no subject at all`).toBeGreaterThan(0)
    expect(inMemory.length, `${name} matched every subject`).toBeLessThan(SUBJECT_COUNT)
  })

  it('qualifies every column with the alias it was given', async () => {
    // The completeness check will not run this fragment against a lone table; it will
    // run it beside the cohort's own joins. An unqualified `site` is correct on its
    // own and ambiguous in company, which is the kind of defect that ships. Here the
    // company is a second relation with identical column names: if the compiler emits
    // one bare column reference, Postgres raises 42702 and this test fails.
    const compiler = createTargetingCompiler()
    const fragment = compiler.toSql(EVERYTHING, 'c')
    const { rows } = await ownerPool().query<{ matched: string }>(
      `SELECT count(*)::text AS matched
         FROM ${COHORT} c CROSS JOIN ${DECOY} d
        WHERE (${fragment.text})`,
      fragment.values,
    )
    expect(rows[0]?.matched).toBe(String(memoryMatches(compiler, EVERYTHING).length))
  })

  it('carries targeting values as parameters, never as SQL text', async () => {
    // Targeting values are author input from A-10. The completeness check runs them
    // against the database as the owner, so a value that reaches the SQL text is not
    // a formatting problem — it is arbitrary DDL. Attempt it and assert it is inert.
    const hostile = "SITE-JPMC'; DROP TABLE targeting_probe.cohort; --"
    const compiler = createTargetingCompiler()
    const fragment = compiler.toSql(target('site', 'eq', hostile), 'c')

    expect(fragment.text, 'the value must not appear in the SQL text').not.toContain('DROP TABLE')
    expect(await sqlMatches(fragment), 'no cohort is on a site with that name').toEqual([])

    const { rows } = await ownerPool().query<{ total: string }>(
      `SELECT count(*)::text AS total FROM ${COHORT}`,
    )
    expect(rows[0]?.total, 'the cohort relation must still be standing').toBe(
      String(SUBJECT_COUNT),
    )
  })

  it('produces the same fragment from the same tree', async () => {
    // The completeness check caches nothing and runs a fragment per kind per cohort
    // class. A compiler that emits a different fragment each call — a counter in a
    // placeholder, a Map iteration in an OR list — makes the report unrepeatable, and
    // an unrepeatable report cannot be the thing activation is bound to (guardrail 3).
    const compiler = createTargetingCompiler()
    const once = compiler.toSql(EVERYTHING, 'c')
    const twice = compiler.toSql(EVERYTHING, 'c')
    expect(twice).toEqual(once)
    expect(await sqlMatches(twice)).toEqual(await sqlMatches(once))
  })
})

describe('phase-0 · scopeLevelOf, the scope a targeting tree declares', () => {
  // Green today: scopeLevelOf already exists in the contracts. It is asserted here
  // because resolution order is (scope_level DESC, priority DESC) and nothing else —
  // so if this function is wrong, every rule in the system is filed at the wrong
  // altitude and the resolver's determinism is determinism about the wrong answer.

  it('makes a rule person-scoped whether it includes or excludes people', () => {
    // The API validates the author's declared scope_level against this. Without it an
    // author could file a person-specific rule at system level to duck a conflict,
    // and the resolver would hand back the wrong number with a straight face.
    expect(scopeLevelOf(target('person', 'in', PERSONS.slice(0, 2)))).toBe(SCOPE_LEVELS.person)
    expect(scopeLevelOf(target('person', 'not_in', PERSONS.slice(0, 2)))).toBe(SCOPE_LEVELS.person)
  })

  it('finds the person condition however deeply it is nested', () => {
    const buried: Targeting = {
      all: [
        condition('site', 'eq', 'SITE-JPMC'),
        { not: { any: [condition('person', 'in', PERSONS.slice(0, 1))] } },
      ],
    }
    expect(scopeLevelOf(buried)).toBe(SCOPE_LEVELS.person)
  })

  it('does not let a tag raise the scope level', () => {
    // Third meeting §5.4 settled that a tag describes a contract; it does not make a
    // rule more specific. A site rule must still beat a system-wide "all night-shift
    // workers" rule, or every tag anyone adds silently outranks the org chart.
    expect(scopeLevelOf(target('tag', 'has', TAG_NIGHT_ID))).toBe(SCOPE_LEVELS.system)
    expect(scopeLevelOf(target('tag', 'lacks', TAG_EXEMPT_ID))).toBe(SCOPE_LEVELS.system)
    expect(
      scopeLevelOf({
        all: [condition('site', 'eq', 'SITE-JPMC'), condition('tag', 'has', TAG_NIGHT_ID)],
      }),
      'a tag beside a site condition leaves the rule at site',
    ).toBe(SCOPE_LEVELS.site)
  })

  it('treats the other descriptive attributes the same way', () => {
    const descriptive: TargetingAttr[] = [
      'contract_type',
      'attendance_type',
      'job_title',
      'grade',
      'nationality',
    ]
    for (const attr of descriptive) {
      expect(
        scopeLevelOf(target(attr, 'eq', 'X')),
        `${attr} describes a population, it does not scope one`,
      ).toBe(SCOPE_LEVELS.system)
    }
  })

  it('takes the most specific attribute in a nested tree', () => {
    const tree: Targeting = {
      all: [
        condition('legal_entity', 'eq', LEGAL_ENTITY),
        {
          any: [
            condition('client', 'eq', 'CL-JPMC'),
            condition('commercial_contract', 'eq', 'CC-JPMC-2026'),
          ],
        },
        { not: condition('tag', 'has', TAG_EXEMPT_ID) },
        {
          all: [
            condition('site', 'eq', 'SITE-JPMC'),
            condition('department', 'eq', 'DEPT-STORES'),
          ],
        },
      ],
    }
    expect(scopeLevelOf(tree), 'department is the deepest attribute present').toBe(
      SCOPE_LEVELS.department,
    )
  })

  it('ranks a period above a department and a person above a period', () => {
    const dated: Node[] = [
      condition('department', 'eq', 'DEPT-STORES'),
      condition('date_range', 'between', { from: '2026-01-01', to: '2026-02-01' }),
    ]
    expect(scopeLevelOf({ all: dated })).toBe(SCOPE_LEVELS.period)
    expect(
      scopeLevelOf({ all: [...dated, condition('person', 'in', PERSONS.slice(0, 1))] }),
      'a dated carve-out for named people is still a person rule',
    ).toBe(SCOPE_LEVELS.person)
  })
})
