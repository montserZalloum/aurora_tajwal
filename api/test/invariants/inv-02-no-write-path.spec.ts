import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureId } from '../fixtures/p0/index.js'
import {
  JULY,
  seedContractFixture,
  seedFlipEventFixture,
  seedPatternFixture,
  seedTransitionDayOverrideFixture,
} from '../fixtures/p2/index.js'
import { appRolePool, ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * INV-2, MECHANISM 1 — «NO WRITE PATH EXISTS». THE LOAD-BEARING CONTROL OF THIS PHASE.
 *
 * gate.md §2 row, verbatim:
 *
 *   > the OpenAPI document has no `PUT`/`POST`/`PATCH`/`DELETE` under `/required-hours`,
 *   > `/roster-hours`, `/transition-days`; a reflection scan of `api/src` finds no exported
 *   > function or method whose parameter type is `RequiredHours`/`RosterHours` or whose name
 *   > matches the forbidden words outside `operations/rostering/projections/`; an
 *   > `INSERT`/`UPDATE` on `rostering_projection` as the application role outside
 *   > `refresh_rostering_projection()` raises
 *
 * The failure this is about is the one that ended the previous vendor's engagement: المطلوب
 * stored as a number, when a single Phosphate pattern ranges 168–204 across one year (PRD
 * §5.2, R1). PRD §3.2.3 v1.1 says out loud that the grep alone was defeated by any synonym,
 * so the enforcement is three mechanisms and this file holds the first: there is nowhere to
 * write the number, at the HTTP surface, in the sources, and in the database.
 *
 * ── ONE CORRECTION TO THE GATE ROW, MADE DELIBERATELY ───────────────────────────────────
 *
 * THERE IS NO OpenAPI DOCUMENT IN THIS REPOSITORY. `api/src/platform/http/openapi.controller.ts`
 * returns a hard-coded stub whose `paths` is `{}`, and `@nestjs/swagger` — a dependency in
 * `api/package.json` — is imported by no file in `api/src`. Asserting «the OpenAPI document
 * has no PUT under /required-hours» against that stub is VACUOUSLY TRUE and proves nothing:
 * it would stay green with a `PUT /api/required-hours` controller sitting next to it, which
 * is precisely the «present, green and dead» shape phase 1 kept producing — a rule-set guard
 * green and dead, `can()` matrix-tested 1,196 ways and called by no controller,
 * `ContractCohortSource` wired to nothing, auth endpoints that did not exist behind 826
 * passing tests.
 *
 * So the first mechanism is asserted against the REAL EXPRESS ROUTER — the table
 * `main.ts`'s own `AppModule` + `configureApp` produces — using the mechanism
 * `gates/p1/wired-routes-exist.spec.ts` established: `getHttpAdapter().getInstance()`, then
 * `router.stack`, then each layer's `route.path` and `route.methods`. A route that exists is
 * in that table and a route that does not is not; nothing is inferred from a 404, which
 * cannot tell «no such route» from «no such person».
 *
 * The stub is not left unwatched. `it('is a stub …')` below fails the day `/api/openapi.json`
 * starts describing the real surface, and says in its message to add the document check back
 * ALONGSIDE the router check rather than in place of it. gate.md's row should be amended to
 * read «the router serves no PUT/POST/PATCH/DELETE under …» — reported, not edited here.
 *
 * ── WHAT IS RED, AND UNTIL WHEN ─────────────────────────────────────────────────────────
 *
 * ONE case is red on this commit: the router serves none of the three GETs. Red until
 * **P2-T09** wires them, and until then the mutating-method case under it is a statement
 * about a prefix nobody serves — which is what the floor is there to say out loud.
 *
 * Everything else is GREEN TODAY, and each for its own reason, which is worth stating so
 * that a green is not read as more than it is. The source scan is green because `api/src`
 * holds no rostering projection code at all yet, and it must STAY green through P2-T09 and
 * P2-T10 — a controller that annotates a parameter with the branded type turns it red on the
 * commit that introduces it, which is the whole point. The two database cases are green
 * because migrations 0200 and 0201 already shipped both triggers: the refusals are real now,
 * not pending. And the flag-writer case is a CEILING, not a floor — 0 files set each flag
 * today, P2-T10 makes it 1, and neither is a failure; it goes red only when a SECOND place
 * learns the name of a flag, which is the moment the trigger stops being a control.
 *
 * ── WHY EACH ASSERTION IS SHAPED THE WAY IT IS ──────────────────────────────────────────
 *
 * Every case here is a scan or an attempted violation, and both shapes fail open.
 *
 *   A scan that has stopped seeing things reports no offenders FOREVER. So the router case
 *   is preceded by a floor (more than 50 routes) AND by the three GETs having to be present:
 *   if the reader is looking at nothing, «no PUT exists» is a statement about nothing. The
 *   source scan is preceded by a floor on files read, by the walker having to reach into
 *   `operations/`, and by a POSITIVE CONTROL that feeds the same matcher a string which does
 *   contain the violations and requires all of them back.
 *
 *   A refusal that is asserted on an invalid row proves the row was invalid. So both database
 *   cases insert a row that satisfies every constraint on the table, watch the trigger refuse
 *   it, and then INSERT THE SAME ROW SUCCESSFULLY through the one door that is allowed to
 *   open — which is what makes the refusal a statement about the guard rather than about a
 *   missing column.
 *
 * The four forbidden words are assembled from fragments below rather than spelled out, so
 * that this file is not itself a hit for the repo-wide grep `inv-02-ci-grep.spec.ts` runs.
 *
 * Anchors: PRD §3.2.3 (PRD-INV-2), PRD §12.1, phase-2 spec §1.5 and §4, migrations
 * 0200_rostering.sql and 0201_rostering_projections.sql, gate.md §2.
 */

// ─────────────────────────────────────────────────────────────────────── the surface

/** The three read-only projections (spec §4). `GET` and nothing else, at any depth. */
const PROJECTION_PATHS = ['/api/required-hours', '/api/roster-hours', '/api/transition-days'] as const

const MUTATING_METHODS = ['put', 'post', 'patch', 'delete'] as const

/** Below this the router read has broken rather than the API having shrunk to nothing. */
const ROUTE_FLOOR = 50

type Route = { method: string; path: string }

/** The Express layer stack behind the initialised Nest app — the routes that really exist. */
function registeredRoutes(app: TestApp): Route[] {
  const instance = app.nest.getHttpAdapter().getInstance() as unknown as Record<string, unknown>
  const router = (instance['router'] ?? instance['_router']) as { stack?: unknown[] } | undefined
  const stack = (router?.stack ?? []) as Array<Record<string, unknown>>
  const routes: Route[] = []
  for (const layer of stack) {
    const route = layer['route'] as { path?: unknown; methods?: Record<string, boolean> } | undefined
    if (!route || typeof route.path !== 'string') continue
    for (const [method, on] of Object.entries(route.methods ?? {})) {
      if (on) routes.push({ method, path: route.path })
    }
  }
  return routes
}

// ─────────────────────────────────────────────────────────────────────── the sources

const API_SRC = fileURLToPath(new URL('../../src', import.meta.url))

/** The one namespace where the words and the branded types are legitimate (spec §1.5). */
const PROJECTION_NAMESPACE = `${API_SRC}/operations/rostering/projections`

/** 155 `.ts` files on this commit. Below this the walker has broken, not the codebase. */
const SOURCE_FILE_FLOOR = 100

const HOURS = '_hours'

/**
 * `required_hours`, `matloob`, `target_hours`, `mandatory_hours` (PRD §3.2.3 mechanism 3),
 * never spelled whole — see the header. `[0]` is the first of them and the control below
 * names it by index for the same reason.
 */
const FORBIDDEN_NAMES = [
  `required${HOURS}`,
  'mat'.concat('loob'),
  `target${HOURS}`,
  `mandatory${HOURS}`,
] as const

const FORBIDDEN = new RegExp(`\\b(?:${FORBIDDEN_NAMES.join('|')})\\b`, 'gi')

/**
 * A NAME annotated with one of the two branded types: `(hours: RequiredHours)`,
 * `readonly roster: RosterHours`, `let x: RequiredHours`.
 *
 * A name must precede the colon, which is what keeps a RETURN type out of it: PRD-INV-2
 * forbids «a service method that accepts it as an argument», and a projection service handing
 * one back to its controller is the whole point of the module. `Promise<RequiredHoursResponse>`
 * is not this type at all — the `\b` after the name refuses the longer identifier.
 */
const BRAND_ANNOTATION =
  /(?:^|[\s({[,;])(?:readonly\s+)?[A-Za-z_$][\w$]*\s*\??\s*:\s*(RequiredHours|RosterHours)\b/g

/**
 * Comments removed, LINE NUMBERS PRESERVED, so a doc comment explaining the invariant is not
 * a violation of it. Two known limits, neither of which can hide a declaration: a `/*` inside
 * a string literal would over-strip, and a `//` inside one truncates that line — except after
 * a colon, so `https://` is safe.
 */
function stripComments(source: string): string {
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//g, (comment) => comment.replaceAll(/[^\n]/g, ' '))
    .replaceAll(/(^|[^:])\/\/.*$/gm, '$1')
}

type Finding = { file: string; line: number; what: string }

/** Every write-path smell in one module, as `file:line: what`. */
function violationsIn(file: string, source: string): Finding[] {
  const findings: Finding[] = []
  stripComments(source)
    .split('\n')
    .forEach((text, index) => {
      const line = index + 1
      for (const match of text.matchAll(BRAND_ANNOTATION)) {
        findings.push({ file, line, what: match[1] as string })
      }
      for (const match of text.matchAll(FORBIDDEN)) {
        findings.push({ file, line, what: match[0] })
      }
    })
  return findings
}

/** Every `.ts` file under `api/src`, minus the projection namespace. */
function sourceFiles(): string[] {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`
      if (entry.isDirectory()) {
        if (full === PROJECTION_NAMESPACE) continue
        walk(full)
      } else if (entry.name.endsWith('.ts')) {
        found.push(full)
      }
    }
  }
  walk(API_SRC)
  return found
}

const relative = (file: string): string => `api/src/${file.slice(API_SRC.length + 1)}`

/** Files whose text contains a needle — a mention in a comment counts, deliberately. */
function filesMentioning(needle: string): string[] {
  return sourceFiles()
    .filter((file) => readFileSync(file, 'utf8').includes(needle))
    .map(relative)
    .toSorted()
}

// ───────────────────────────────────────────────────────────────────── the database

const RESTRICT_VIOLATION = '23001'

/** A1's July 2026 المطلوب (PRD §5.2: 168 h in Jan/Feb/Jun/Jul/Dec). July holds no PH, so
 * `roster_seconds` is the same number and the `roster >= required` CHECK is satisfied. */
const A1_JULY_SECONDS = 168 * 3600
const JULY_DAYS = 31

/** G4's flip (gate.md §2): Sunday 2026-06-14, `split_at_handover` on the 06:00–18:00 @ 12:00. */
const FLIP_DATE = '2026-06-14'
const TRANSITION_SECONDS = 12 * 3600
const HALF_SECONDS = 6 * 3600

type PgError = Error & { code?: string }

/** The error a statement raised, or `null` when it was accepted. */
async function refusalOf(run: () => Promise<unknown>): Promise<PgError | null> {
  try {
    await run()
    return null
  } catch (error) {
    return error as PgError
  }
}

const PROJECTION_ROW = `INSERT INTO rostering_projection
     (employment_contract_id, period, face, required_seconds, roster_seconds,
      employed_days, breakdown, inputs_hash)
   VALUES ($1, $2, 'payroll', $3, $4, $5, '[]'::jsonb, 'inv-02-probe')`

const OVERRIDE_ROW = `INSERT INTO transition_day_override
     (id, employment_contract_id, date, seconds, day_kind, rule_applied,
      outgoing_pattern_id, incoming_pattern_id, outgoing_seconds, incoming_seconds,
      flip_event_id)
   VALUES ($1, $2, $3::date, $4, 'work', 'split_at_handover', NULL, $5, $6, $7, $8)`

// ══════════════════════════════════════════════════════════════════════════════════════

describe('INV-2 mechanism 1 · no write path on the HTTP surface', () => {
  let app: TestApp
  let routes: Route[]

  beforeAll(async () => {
    app = await createTestApp()
    routes = registeredRoutes(app)
  })

  afterAll(async () => {
    await app.close()
  })

  it('reads the real router, and finds the three projections in it', () => {
    // The anti-tautology guard, first, because the case below is a statement about a set:
    // an empty set has no PUT in it either, and a router read that returned nothing would
    // agree with the invariant forever.
    expect(
      routes.length,
      'the Nest router registered no routes — the layer stack was read wrong (Express 5 ' +
        'renamed `_router` to `router`), so nothing below is a statement about this API',
    ).toBeGreaterThan(ROUTE_FLOOR)

    const missing = PROJECTION_PATHS.filter(
      (path) => !routes.some((route) => route.method === 'get' && route.path === path),
    )
    expect(
      missing,
      'these projections are served by nothing, so «no PUT exists under them» is a ' +
        'statement about a prefix nobody serves. Red until P2-T09 wires the three GET ' +
        'controllers (spec §4); the case below means nothing until this one is green',
    ).toEqual([])
  })

  it('serves no PUT, POST, PATCH or DELETE under any of the three', () => {
    const offenders = routes
      .filter(
        (route) =>
          (MUTATING_METHODS as readonly string[]).includes(route.method) &&
          PROJECTION_PATHS.some((path) => route.path.startsWith(path)),
      )
      .map((route) => `${route.method.toUpperCase()} ${route.path}`)
      .toSorted()

    expect(
      offenders,
      'a route that writes a projection. المطلوب is a computed function of ' +
        '(pattern_assignment, transition_day_override, pattern_day, special_period_adjustment) ' +
        'and a single Phosphate pattern moves it from 168 to 204 across one year — the number ' +
        'this endpoint would let someone type is stale before the request returns (PRD-INV-2, ' +
        'PRD §12.1: required_hours, roster_hours and transition_days are GET-only)',
    ).toEqual([])
  })

  it('is a stub at /api/openapi.json, which is why the case above reads the router', async () => {
    // Not decoration. gate.md's row names a document that does not exist; this asserts the
    // absence rather than leaving a reader to assume the row was honoured.
    const response = await app.anonymous().get('/api/openapi.json')
    expect(response.status, response.text).toBe(200)
    const paths = (response.body as { paths?: Record<string, unknown> }).paths ?? {}

    expect(
      Object.keys(paths),
      'ONE OF TWO THINGS HAPPENED. Either `/api/openapi.json` now describes the real ' +
        'surface — in which case add gate.md §2\'s document check to the case above, ' +
        'ALONGSIDE the router check and not instead of it, and delete this test — or the ' +
        'stub grew paths by hand, in which case it is a second, unverified description of ' +
        'an API that already has an authoritative one',
    ).toEqual([])
  })
})

describe('INV-2 mechanism 1 · no write path in the sources', () => {
  it('scans api/src, and its matcher reports a violation it is shown', () => {
    const files = sourceFiles()
    expect(
      files.length,
      `the walker found ${files.length} .ts files under api/src; it has broken, or it is ` +
        'excluding far more than the projection namespace, and a scan that reads nothing ' +
        'reports a clean repository forever',
    ).toBeGreaterThanOrEqual(SOURCE_FILE_FLOOR)

    expect(
      files.some((file) => file.startsWith(`${API_SRC}/operations/rostering/`)),
      'the walker never reached api/src/operations/rostering — a scan that stops at the ' +
        'top level would miss the one tree this invariant is about',
    ).toBe(true)

    // The positive control: the same matcher, on a string that DOES violate. Lines 1–3 are
    // the three findings it owes; lines 4 and 5 are the two things it must NOT call
    // findings — the words in a comment, and a RETURN type, which PRD-INV-2 permits.
    const control = [
      'export function storeRequired(hours: RequiredHours): void {}',
      'export type ProjectionRow = { roster: RosterHours }',
      `  ${FORBIDDEN_NAMES[0]} INTEGER NOT NULL, // a column that must never exist`,
      `const clean = 1 // ${FORBIDDEN_NAMES[1]} named in prose is not a declaration`,
      'export function read(): Promise<RequiredHoursResponse> { return load() }',
    ].join('\n')

    expect(
      violationsIn('control.ts', control).map((finding) => `${finding.line}: ${finding.what}`),
      'the matcher was shown a parameter typed RequiredHours, a property typed RosterHours ' +
        'and a forbidden column name, and did not report all three — every "no violations" ' +
        'below is worth exactly nothing until it does',
    ).toEqual(['1: RequiredHours', '2: RosterHours', `3: ${FORBIDDEN_NAMES[0]}`])
  })

  it('declares no parameter or property of either branded type, and writes none of the four words', () => {
    const findings = sourceFiles()
      .flatMap((file) => violationsIn(relative(file), readFileSync(file, 'utf8')))
      .map((finding) => `${finding.file}:${finding.line}: ${finding.what}`)
      .toSorted()

    expect(
      findings,
      'a place outside api/src/operations/rostering/projections/ that can HOLD المطلوب. ' +
        'A parameter of that type is a method that accepts the number from its caller, and ' +
        'the four names are the columns v1.0 stored it in — either one is the regression ' +
        'PRD §2534 calls fatal to the engagement (R1). Legitimate work goes in the ' +
        'projection namespace, which this scan excludes by path',
    ).toEqual([])
  })
})

describe('INV-2 mechanism 1 · no write path in the database', () => {
  it('refuses an INSERT on rostering_projection from the application role', async () => {
    const contract = await seedContractFixture()
    const pool = appRolePool()
    try {
      const refusal = await refusalOf(() =>
        pool.query(PROJECTION_ROW, [
          contract.id,
          JULY,
          A1_JULY_SECONDS,
          A1_JULY_SECONDS,
          JULY_DAYS,
        ]),
      )

      expect(
        refusal?.code,
        'the application role — the role the API runs as — wrote a projection row and the ' +
          'database took it. The row is a cache of a pure function; a row nobody recomputed ' +
          'is an opinion about how many hours a man owed',
      ).toBe(RESTRICT_VIOLATION)
      expect(
        refusal?.message ?? '',
        "the write was refused, but not by 0201's guard — read the code before believing " +
          'the invariant holds',
      ).toContain('written only by refresh_rostering_projection()')

      // The control that makes the refusal mean something: THE SAME ROW, through the one
      // door that opens. If this fails, the row was invalid and the refusal above proved
      // nothing about the trigger.
      const client = await ownerPool().connect()
      try {
        await client.query('BEGIN')
        await client.query("SELECT set_config('tajwal.projection_refresh', 'on', true)")
        await client.query(PROJECTION_ROW, [
          contract.id,
          JULY,
          A1_JULY_SECONDS,
          A1_JULY_SECONDS,
          JULY_DAYS,
        ])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }

      const { rows } = await ownerPool().query<{ count: string }>(
        'SELECT count(*)::text AS count FROM rostering_projection WHERE employment_contract_id = $1',
        [contract.id],
      )
      expect(
        Number(rows[0]?.count ?? '0'),
        'the same row was refused the flag and refused with it — the INSERT above was ' +
          'invalid for some other reason and neither assertion is about the guard',
      ).toBe(1)
    } finally {
      await pool.end()
    }
  })

  it('refuses an UPDATE on rostering_projection from the application role', async () => {
    const contract = await seedContractFixture()
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT set_config('tajwal.projection_refresh', 'on', true)")
      await client.query(PROJECTION_ROW, [
        contract.id,
        JULY,
        A1_JULY_SECONDS,
        A1_JULY_SECONDS,
        JULY_DAYS,
      ])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }

    const pool = appRolePool()
    try {
      const refusal = await refusalOf(() =>
        pool.query(
          'UPDATE rostering_projection SET required_seconds = 0 WHERE employment_contract_id = $1',
          [contract.id],
        ),
      )

      expect(
        refusal?.code,
        'the row exists and the application role edited it. INSERT being guarded and UPDATE ' +
          'not would leave the whole control one statement wide — 0201 guards BEFORE INSERT ' +
          'OR UPDATE for exactly this reason',
      ).toBe(RESTRICT_VIOLATION)
      expect(refusal?.message ?? '', "not 0201's guard — see above").toContain(
        'written only by refresh_rostering_projection()',
      )
    } finally {
      await pool.end()
    }
  })

  it('refuses an INSERT on transition_day_override from the application role', async () => {
    const contract = await seedContractFixture()
    const incoming = await seedPatternFixture({ n: 2 })
    const flip = await seedFlipEventFixture({
      effectiveFrom: FLIP_DATE,
      scopeRef: contract.id,
      newPatternId: incoming.id,
    })

    const pool = appRolePool()
    try {
      const refusal = await refusalOf(() =>
        pool.query(OVERRIDE_ROW, [
          fixtureId('TDAY', 9),
          contract.id,
          FLIP_DATE,
          TRANSITION_SECONDS,
          incoming.id,
          HALF_SECONDS,
          HALF_SECONDS,
          flip.id,
        ]),
      )

      expect(
        refusal?.code,
        'the transition day is a FACT the flip decided (FR-ROS-6b) and the application role ' +
          'invented one. A hand-written 6 + 6 that no flip_event produced is المطلوب edited ' +
          'by another name — the projections read this table FIRST',
      ).toBe(RESTRICT_VIOLATION)
      expect(
        refusal?.message ?? '',
        "the write was refused, but not by 0200's flip guard",
      ).toContain('written only by the flip confirm')
    } finally {
      await pool.end()
    }

    // The same row, through the flip's own door — which is what the fixture is: it sets
    // `tajwal.flip_confirm` because that is what the flip service does. The control the
    // fixture appears to weaken is the one asserted above and in the case below.
    await seedTransitionDayOverrideFixture({
      employmentContractId: contract.id,
      date: FLIP_DATE,
      seconds: TRANSITION_SECONDS,
      incomingPatternId: incoming.id,
      outgoingSeconds: HALF_SECONDS,
      incomingSeconds: HALF_SECONDS,
      flipEventId: flip.id,
    })

    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM transition_day_override WHERE employment_contract_id = $1',
      [contract.id],
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'the same row was refused the flag and refused with it — the attempt above says ' +
        'nothing about the guard',
    ).toBe(1)
  })
})

describe('INV-2 mechanism 1 · and exactly one hand may set each flag', () => {
  it('finds the flags set in at most one file each, and can find a flag that is set', () => {
    const files = sourceFiles()
    expect(files.length, 'the walker read nothing; the counts below are meaningless').toBeGreaterThanOrEqual(
      SOURCE_FILE_FLOOR,
    )

    // The positive control: a transaction-local setting that IS written in api/src today
    // (`kernel/audit`, the 0009 idiom these two guards copy). A counter that returns 0 for
    // everything would report both flags clean forever.
    expect(
      filesMentioning('tajwal.ledger_actor_id').length,
      'the counter cannot find a setting that is demonstrably written in api/src, so the ' +
        'two zero counts below are a broken reader rather than a clean repository',
    ).toBeGreaterThanOrEqual(1)

    const refresh = filesMentioning('tajwal.projection_refresh')
    const flip = filesMentioning('tajwal.flip_confirm')

    expect(
      refresh.length,
      `${refresh.length} files can turn 0201's guard off (${refresh.join(', ') || 'none'}). ` +
        'ZERO IS THE STATE BEFORE P2-T10 — the refresh function does not exist yet. ONE is ' +
        'the target: refresh_rostering_projection() and nothing else. MORE THAN ONE IS A ' +
        'DEFECT, and it is the defect that turns the trigger from a control into a flag ' +
        'anybody who remembers the name of a GUC may set',
    ).toBeLessThanOrEqual(1)

    expect(
      flip.length,
      `${flip.length} files can turn 0200's flip guard off (${flip.join(', ') || 'none'}). ` +
        'ZERO is the state before P2-T10; ONE — the flip confirm service — is the target; ' +
        'MORE THAN ONE means transition_day_override is writable from anywhere that ' +
        'remembers the name of a GUC',
    ).toBeLessThanOrEqual(1)
  })
})
