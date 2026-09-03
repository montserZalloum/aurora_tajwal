import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  JULY,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedHolidayFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * INV-22 — المطلوب and `roster_hours` are two quantities, not one word.
 *
 * `docs/phases/phase-2-rostering/gate.md` §2, the row this file is named in:
 *
 *   > `RequiredHours` and `RosterHours` are distinct branded types (assigning one to the
 *   > other fails `pnpm typecheck` in a fixture and `lint:money`); for a July 2026 monthly
 *   > pattern with one PH the two endpoints differ by exactly the PH day's pattern seconds;
 *   > the projection row stores both and the API never returns one under the other's key.
 *
 * The corpus failure. v1.0 called both quantities «roster hours» and paid for it: PRD
 * §5.5.3 tabulates 619.35 JOD against a 600 salary — 103.2 %, an overpayment of 3.2 % of a
 * salary per public holiday — because a PH day widened the `BR-6a` gap AND drew its own
 * allowance on top. Cementra's `M` in May 2026 is the same two numbers standing side by
 * side: المطلوب is 168 h and what the pattern demanded is 208 h, and every one of those
 * forty hours is owed or not owed depending on which word the reader had in mind.
 *
 * So this file asserts the separation at the four places it can actually be broken, in the
 * order a mistake would travel:
 *
 *   the compiler   assigning a `RosterHours` to a `RequiredHours` does not compile. The
 *                  first net, and the only one that costs nothing to maintain.
 *   the linter     `as RequiredHours` is the one way round a compile error, and
 *                  `lint:money`'s `hours-brand-cast` rule refuses it outside the mint file.
 *   the numbers    a July 2026 pattern with ONE public holiday, where the two endpoints
 *                  must differ by exactly that day's own pattern seconds and by nothing
 *                  else. Types stop a swap; only arithmetic shows the two walks differ.
 *   the keys       and the shape v1.0 actually shipped — the right number under the wrong
 *                  name — which no type and no lint can see, because the brands are erased
 *                  at runtime and both serialise as `{ seconds }`.
 *
 * The compiler and the linter halves are GREEN today (P2-T02 minted the brands and taught
 * `lint:money` the rule). Everything from `INV-22 · July 2026` down is RED UNTIL P2-T09,
 * which builds `refresh_rostering_projection()` and the two read-only endpoints: the routes
 * answer 404 and `rostering_projection` is empty.
 */

const run = promisify(execFile)
const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const LINT = 'tools/lint-money.ts'

/** The one file `lint:money` exempts from `hours-brand-cast`, and the reason it can. */
const MINT_FILE = 'packages/contracts/src/rostering/hours.ts'

/** inv-05's own exemption control points the flag here; so does the positive control below. */
const ELSEWHERE = 'tools/fixtures/money/ok/hours-brands.ts'

// ------------------------------------------------------------------ the compiler

/**
 * `tsconfig.base.json`'s module resolution, and only it: the fixture is compiled the way
 * the repository compiles, or a green run proves nothing about `pnpm typecheck`. `paths`
 * points at the contracts SOURCE rather than at `dist`, so the check cannot pass against a
 * stale build — the same choice `tools/lint-money.ts` makes for the same reason.
 */
const REPO_COMPILER_OPTIONS = {
  target: 'ES2023',
  lib: ['ES2023'],
  module: 'NodeNext',
  moduleResolution: 'nodenext',
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  types: [],
} as const

type TypecheckResult = { code: number; output: string }

/**
 * Type-checks one source file OUTSIDE the repository — `os.tmpdir()`, never a path under
 * the working tree, because a fixture that does not compile is exactly what this test wants
 * and a fixture left inside `api/` or `packages/` would break `pnpm typecheck` for everyone
 * the moment it were forgotten. The directory is removed in a `finally` whatever happens.
 */
async function typecheck(source: string): Promise<TypecheckResult> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tajwal-inv22-'))
  try {
    await writeFile(path.join(dir, 'fixture.ts'), source, 'utf8')
    await writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            ...REPO_COMPILER_OPTIONS,
            paths: {
              '@tajwal/contracts': [path.join(REPO, 'packages/contracts/src/index.ts')],
            },
          },
          files: ['fixture.ts'],
        },
        null,
        2,
      ),
      'utf8',
    )
    try {
      const { stdout, stderr } = await run(
        'npx',
        ['tsc', '--noEmit', '--project', path.join(dir, 'tsconfig.json')],
        { cwd: REPO },
      )
      return { code: 0, output: `${stdout}${stderr}` }
    } catch (error) {
      const e = error as { code?: number; stdout?: string; stderr?: string }
      return { code: e.code ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The violation: a walk that COUNTED the public holidays, handed over as المطلوب. */
const SWAPPED = `import { asRosterHours, Hours, type RequiredHours } from '@tajwal/contracts'

const walked = Hours.fromSeconds(748_800)
export const mislabelled: RequiredHours = asRosterHours(walked)
`

/** The same two lines with each walk named after the walk it did. */
const HONEST = `import {
  asRequiredHours,
  asRosterHours,
  Hours,
  type RequiredHours,
  type RosterHours,
} from '@tajwal/contracts'

const walked = Hours.fromSeconds(748_800)
export const matloub: RequiredHours = asRequiredHours(walked)
export const pattern: RosterHours = asRosterHours(walked)
`

describe('INV-22 · the compiler refuses the swap', () => {
  it('fails to type-check a RosterHours assigned to a RequiredHours', async () => {
    const result = await typecheck(SWAPPED)

    expect(result.code, `tsc accepted the swap:\n${result.output}`).not.toBe(0)
    // …and for the RIGHT reason. A non-zero exit is also what an unresolved import, a
    // mistyped compiler option or a missing `paths` entry produce, and any of those would
    // let this case stay green for years after the brands were quietly collapsed into one
    // alias. The diagnostic has to name both quantities.
    expect(result.output, 'the diagnostic must name the type that was offered').toMatch(
      /RosterHours/,
    )
    expect(result.output, 'and the type it was offered as').toMatch(/RequiredHours/)
    expect(result.output, 'an assignability error, not a resolution failure').toMatch(
      /not assignable/,
    )
  }, 60_000)

  it('compiles the same two lines when each walk is named after the walk it did', async () => {
    // The positive control, and the reason the case above means anything: this fixture is
    // built by the same helper, against the same `paths`, in the same temp directory. If it
    // did not compile, the failure above would be about the harness and not about the
    // brands — which is precisely how a compile-time control goes dead without anyone
    // noticing, because "tsc exited non-zero" reads the same either way.
    const result = await typecheck(HONEST)

    expect(result.code, `the honest fixture must compile:\n${result.output}`).toBe(0)
  }, 60_000)
})

// -------------------------------------------------------------------- the linter

type Finding = { file: string; line: number; column: number; rule: string; message: string }

/** inv-05's helper, unchanged: exit 0 clean, 1 with findings, 2 if the linter cannot run. */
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

/** Lints one throwaway source file from `os.tmpdir()`, cleaned up in a `finally`. */
async function lintSource(
  source: string,
  args: readonly string[] = [],
): Promise<{ code: number; findings: Finding[] }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tajwal-inv22-lint-'))
  try {
    const file = path.join(dir, 'cast.ts')
    await writeFile(file, source, 'utf8')
    const { code, findings } = await lint([file, ...args])
    return { code, findings }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The way round a compile error, and the only one: assert the duration into the brand. */
const CAST = `import { Hours, type RequiredHours } from '@tajwal/contracts'

const walked = Hours.fromSeconds(748_800)
export const mislabelled: RequiredHours = walked as RequiredHours
`

const MINTED = `import { asRequiredHours, Hours, type RequiredHours } from '@tajwal/contracts'

const walked = Hours.fromSeconds(720_000)
export const matloub: RequiredHours = asRequiredHours(walked)
`

describe('INV-22 · and lint:money refuses the way round it', () => {
  it('reports hours-brand-cast on `as RequiredHours` outside the mint file', async () => {
    const { code, findings } = await lintSource(CAST)

    expect(code, 'a type assertion into a brand must fail the lint').toBe(1)
    expect(
      findings.map((f) => f.rule),
      'the compile error is stopped by the type; the workaround is stopped here',
    ).toContain('hours-brand-cast')
    expect(findings[0]?.line, 'a finding must point at the assertion').toBe(4)
    expect(findings[0]?.message, 'and say where a brand may legitimately be minted').toMatch(
      /asRequiredHours\(\)\/asRosterHours\(\)/,
    )
  })

  it('says nothing about the same value minted through asRequiredHours', async () => {
    // The negative control. A rule that fired on every mention of `RequiredHours` would trip
    // the case above and forbid the sanctioned path with it, leaving the whole rostering
    // module with no way to produce either quantity — and the case above could not tell the
    // difference between that and the rule working.
    const { code, findings } = await lintSource(MINTED)

    expect(findings, 'minting through the named walk is the supported path').toEqual([])
    expect(code).toBe(0)
  })

  it('exempts the mint file by PATH, and trips twice when the path moves', async () => {
    // The exemption is what makes `hours-brand-cast` liveable: `asRequiredHours` and
    // `asRosterHours` are two `as` assertions, and they have to be somewhere. Asserting only
    // that the mint file lints clean would pass identically if the rule had stopped matching
    // altogether — so the SAME file is linted again with the exemption pointed elsewhere,
    // and it must then report both assertions. (`inv-05` carries this control from the
    // linter's side; it is here because gate.md's INV-22 row names it as this file's.)
    const clean = await lint([MINT_FILE])
    expect(clean.findings, 'the mint file is where the two brands are minted').toEqual([])
    expect(clean.code).toBe(0)

    const moved = await lint([MINT_FILE, `--hours-mint-file=${ELSEWHERE}`])
    expect(moved.code, 'the rule is present, not merely unmatched').toBe(1)
    expect(
      moved.findings.map((f) => f.rule),
      'asRequiredHours and asRosterHours — one finding each',
    ).toEqual(['hours-brand-cast', 'hours-brand-cast'])
  })
})

// --------------------------------------------------------------------- the numbers

/**
 * July 2026, the month gate.md names. 31 days, five Fridays — 3, 10, 17, 24 and 31 — so 26
 * days the pattern demands and five it does not.
 *
 * Every number below is written as a literal and derived in its comment, never computed
 * from a helper (CONVENTIONS §5). The fixture's own `requiredSecondsOf` / `rosterSecondsOf`
 * are used ONCE, in the world's floor assertion, and compared AGAINST these literals — a
 * check that the month seeded is the month described, in that direction and not the other.
 */
const JULY_START = '2026-07-01'

/** ISO weekday 5. The corpus's monthly patterns rest on Friday and work everything else. */
const FRIDAY = 5

/** A Wednesday, and a day this pattern works: PD-66 converts a `work` day only. */
const PH_DATE = '2026-07-15'

const JULY_FRIDAYS = ['2026-07-03', '2026-07-10', '2026-07-17', '2026-07-24', '2026-07-31']

/** The 26 days the pattern demanded — 25 work days plus the one that became a holiday. */
const PATTERN_DAYS = 26

/** One eight-hour day, in seconds. The whole difference between the two quantities. */
const PH_DAY_SECONDS = 28_800

/** المطلوب: 25 × 8 h = 200 h. The PH day demands nothing of the employee. */
const REQUIRED_SECONDS = 720_000

/** `roster_hours`: 26 × 8 h = 208 h. The PH day at the hours the pattern would have wanted. */
const ROSTER_SECONDS = 748_800

type HoursOnTheWire = { seconds: number }

/** Both keys optional, so "the other one is absent" is a thing this type can express. */
type ProjectionResponse = {
  contract?: string
  period?: string
  face?: string
  required?: HoursOnTheWire
  roster?: HoursOnTheWire
  employed_days?: number
  breakdown?: readonly unknown[]
}

/**
 * The list envelope, unwrapped.
 *
 * CONVENTIONS §4 and INV-9 make EVERY list/total response `{ rows, total_row_count, totals }`,
 * and `ProjectionService` declares `Promise<ListResult<…>>` for both endpoints — so one row
 * comes back inside `rows`, not at the top level. This file and
 * `gates/p2/projection-reads-override-first.spec.ts` were written reading `response.body`
 * flat; `gates/p2/required-hours-faces.spec.ts` was written against the envelope and was
 * corrected during P2-T03. P2-T09's lane hit the disagreement, implemented the envelope —
 * the binding convention, the interface's own signature, and the precedent every other
 * query-filtered GET in this repository follows — and reported the two files rather than
 * bending the response to them. It was right (PD-94).
 */
function projectionRow(response: { body: unknown }): ProjectionResponse {
  const body = response.body as { rows?: ProjectionResponse[] }
  const row = body.rows?.[0]
  if (!row) throw new Error(`no projection row in ${JSON.stringify(response.body)}`)
  return row
}

type World = { contractId: string; patternId: string; days: DaySpec[] }

/**
 * One man, one contract, one monthly pattern of eight-hour days with Fridays off, and one
 * public holiday laid over a Wednesday he was scheduled to work.
 *
 * The holiday calendar row is seeded alongside the `pattern_day` because a July with a
 * `public_holiday` day and no holiday behind it is a world that cannot happen; the walk
 * itself reads `pattern_day` (spec §2.4, and migration 0201's enqueue comment: a holiday
 * reaches the projections through `pattern_day` and by no other path).
 */
async function buildJuly(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  await seedHolidayFixture({ dates: [PH_DATE], unconfirmed: false })

  const days = weekdayMonth(JULY, {
    hours: 8,
    restWeekdays: [FRIDAY],
    publicHolidays: [PH_DATE],
    shiftTypeId: shifts.officeId,
  })
  const pattern = await seedPatternFixture({
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: 'M-2026-07',
    nameAr: 'شهري ٨ ساعات — تموز',
    days,
  })
  const assignment = await seedAssignmentFixture({
    rosterPatternId: pattern.id,
    validFrom: JULY_START,
  })

  return { contractId: assignment.employmentContractId, patternId: pattern.id, days }
}

describe('INV-22 · July 2026, one public holiday, two numbers', () => {
  let app: TestApp
  let world: World
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST, not per file: `test/setup.ts` truncates in its own `beforeEach`, so a world
    // built once would be gone before the first case ran.
    world = await buildJuly()
    agent = (await app.asStaff()).agent
  })

  it('seeds the month gate.md describes: 26 pattern days, one of them a holiday', async () => {
    // The floor. Every assertion below is about the difference between two totals, and two
    // totals computed over the wrong month can differ by 28,800 s for reasons that have
    // nothing to do with a public holiday. So the shape is pinned first, in the fixture and
    // in the database, before a single number is claimed of an endpoint.
    const rest = world.days.filter((day) => day.day_kind === 'rest')
    const work = world.days.filter((day) => day.day_kind === 'work')
    const holidays = world.days.filter((day) => day.day_kind === 'public_holiday')

    expect(world.days, 'July has 31 days').toHaveLength(31)
    expect(rest.map((day) => day.date), 'five Fridays, and nothing else rests').toEqual(
      JULY_FRIDAYS,
    )
    expect(holidays.map((day) => day.date), 'one public holiday, on a Wednesday').toEqual([
      PH_DATE,
    ])
    expect(work, '26 pattern days less the one the holiday took').toHaveLength(25)
    expect(
      holidays[0]?.seconds,
      'a PH day carries the hours the pattern WOULD have demanded — it is not a rest day',
    ).toBe(PH_DAY_SECONDS)

    // The fixture's two summations against the literals above, in that direction: this says
    // the seeded month is the month described, and never supplies the expected value.
    expect(requiredSecondsOf(world.days), 'المطلوب over the seeded shape').toBe(REQUIRED_SECONDS)
    expect(rosterSecondsOf(world.days), 'what the pattern demanded over it').toBe(ROSTER_SECONDS)

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind <> 'rest'`,
      [world.patternId],
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'and the rows the projection will actually walk are in the database',
    ).toBe(PATTERN_DAYS)
  })

  it('GET /required-hours leaves the public holiday out — 200 h', async () => {
    const response = await agent.get(
      `/api/required-hours?contract=${world.contractId}&period=${JULY}&face=payroll`,
    )
    expect(response.status, response.text).toBe(200)

    const body = projectionRow(response)
    expect(
      body.required?.seconds,
      'المطلوب is 25 work days at 8 h — a public holiday demands nothing of the employee',
    ).toBe(REQUIRED_SECONDS)
    expect(body.period, 'answered for the month that was asked for').toBe(JULY)
  })

  it("GET /roster-hours keeps it at the day's own pattern hours — 208 h", async () => {
    const response = await agent.get(
      `/api/roster-hours?contract=${world.contractId}&period=${JULY}`,
    )
    expect(response.status, response.text).toBe(200)

    const body = projectionRow(response)
    expect(
      body.roster?.seconds,
      'what the PATTERN demanded is 26 days at 8 h — the holiday at the hours it would have wanted',
    ).toBe(ROSTER_SECONDS)
    expect(body.period).toBe(JULY)
  })

  it("the two differ by exactly the PH day's pattern seconds and by nothing else", async () => {
    // The substance of the gate row. Types keep the two names apart and lint keeps the
    // assertion out; neither can tell whether the two WALKS differ, and a projection that
    // ran the PH-exclusive walk twice would satisfy every case above this line.
    const required = await agent.get(
      `/api/required-hours?contract=${world.contractId}&period=${JULY}&face=payroll`,
    )
    const roster = await agent.get(
      `/api/roster-hours?contract=${world.contractId}&period=${JULY}`,
    )
    expect(required.status, required.text).toBe(200)
    expect(roster.status, roster.text).toBe(200)

    const requiredSeconds = projectionRow(required).required?.seconds
    const rosterSeconds = projectionRow(roster).roster?.seconds

    expect(
      typeof requiredSeconds === 'number' && typeof rosterSeconds === 'number',
      'both endpoints must answer with a duration in whole seconds',
    ).toBe(true)
    expect(
      (rosterSeconds ?? Number.NaN) - (requiredSeconds ?? Number.NaN),
      'one public holiday at 8 h, and no other day between the two walks',
    ).toBe(PH_DAY_SECONDS)
    expect(
      requiredSeconds,
      'and they are two numbers: a walk that skipped the holiday in both would report one',
    ).not.toBe(rosterSeconds)
  })

  it("never returns one quantity under the other's key", async () => {
    // The defect v1.0 shipped, and the only one nothing above can catch: the brands are
    // erased at runtime and both quantities serialise as `{ seconds }`, so the wire cannot
    // tell them apart by shape. The KEY is the whole of the distinction on the wire.
    const required = await agent.get(
      `/api/required-hours?contract=${world.contractId}&period=${JULY}&face=payroll`,
    )
    const roster = await agent.get(
      `/api/roster-hours?contract=${world.contractId}&period=${JULY}`,
    )
    expect(required.status, required.text).toBe(200)
    expect(roster.status, roster.text).toBe(200)

    const requiredKeys = Object.keys(projectionRow(required))
    const rosterKeys = Object.keys(projectionRow(roster))

    expect(requiredKeys, '/required-hours answers under `required`').toContain('required')
    expect(
      requiredKeys,
      'and carries no `roster` key at all — a reader must not have to guess which walk he got',
    ).not.toContain('roster')
    expect(rosterKeys, '/roster-hours answers under `roster`').toContain('roster')
    expect(rosterKeys, 'and carries no `required` key').not.toContain('required')

    // …and the number under each key is that key's own quantity. Returning the right key
    // with the other walk's total is the exact shape of the v1.0 conflation.
    expect(
      projectionRow(required).required?.seconds,
      '`required` must never hold the PH-inclusive total',
    ).not.toBe(ROSTER_SECONDS)
    expect(
      projectionRow(roster).roster?.seconds,
      '`roster` must never hold المطلوب',
    ).not.toBe(REQUIRED_SECONDS)
  })

  it('stores both columns on one rostering_projection row for (contract, period, face)', async () => {
    // The interactive path awaits its own refresh (spec §2.4), so reading the endpoint is
    // what materialises the row — there is no write path to reach for instead (PRD-INV-2).
    const response = await agent.get(
      `/api/required-hours?contract=${world.contractId}&period=${JULY}&face=payroll`,
    )
    expect(response.status, response.text).toBe(200)

    const { rows } = await ownerPool().query<{
      required_seconds: number
      roster_seconds: number
    }>(
      `SELECT required_seconds, roster_seconds
         FROM rostering_projection
        WHERE employment_contract_id = $1 AND period = $2 AND face = 'payroll'`,
      [world.contractId, JULY],
    )

    expect(rows, 'one row per (contract, period, face) — both quantities, one place').toHaveLength(
      1,
    )
    const [row] = rows
    expect(row?.required_seconds, 'المطلوب, PH-exclusive').toBe(REQUIRED_SECONDS)
    expect(row?.roster_seconds, 'what the pattern demanded, PH-inclusive').toBe(ROSTER_SECONDS)
    // Migration 0201 also CHECKs this, which is a statement about what the table will
    // ACCEPT. The value is a statement about what the refresh actually computed, and only
    // the second one fails when both columns are filled from the same PH-exclusive walk.
    expect(
      row?.roster_seconds ?? Number.NaN,
      'the PH-inclusive quantity can never be the smaller of the two',
    ).toBeGreaterThanOrEqual(row?.required_seconds ?? Number.NaN)
  })
})
