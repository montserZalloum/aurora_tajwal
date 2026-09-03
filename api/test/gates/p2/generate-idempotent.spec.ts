import type { GenerateInput, GenerateSummary } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  PHOSPHATE_ANCHOR,
  phosphateSecondsOn,
  seedCycleFixture,
  seedOrgFixture,
  seedShiftTypesFixture,
  type CycleFixture,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, gate.md §2 — `gates/p2/generate-idempotent.spec.ts`:
 *
 *   > generating the same cycle/range/version twice leaves the same `pattern_day` rows
 *   > (no duplicates, no churn in `audit_event`); bumping `generator_version` produces a
 *   > new pattern row, never mutates the old one
 *
 * The corpus failure underneath it is `requirements.md` §5's FR-ROS-9: «Pattern
 * deduplication tooling (M ≡ MHD4, MHD1 ≡ MHD12 cell-for-cell today)». The workbook
 * already carries pattern columns that are identical cell for cell under two names,
 * produced by hand a month at a time, and nobody can now say which of the pair a given
 * month's roster was actually run against. A generator that is not idempotent
 * manufactures those pairs at machine speed, eight crews at a time — and R-2's *generate*
 * is one button, pressed again whenever the first attempt looked wrong, whenever somebody
 * asked, whenever the page was refreshed.
 *
 * Four things, in the order the gate row states them.
 *
 * ONE — the same request twice leaves the same rows. Not "an equal number of rows": the
 * SAME rows, compared cell by cell and then compared again at the storage level through
 * `xmin`, because spec §2.1 does not say the second run is harmless, it says «the pattern
 * rows are COMPARED, not replaced». A generator that deletes and re-inserts, or that
 * writes the same values back through `ON CONFLICT DO UPDATE`, produces a database that
 * looks identical and an audit trail that says the plan changed on a day nobody changed
 * it. `xmin` is the only instrument that tells those two apart, and it is why the second
 * case below feeds itself a real rewrite before trusting the reading.
 *
 * TWO — `GenerateSummary.unchanged`. R-2's dialog shows the per-month المطلوب and does not
 * close until somebody has looked at it (contracts `cycle.ts`); a screen that cannot tell
 * «generated» from «it was already there» tells a planner he changed something he did not,
 * and the correction for that arrives a month later in a payroll question.
 *
 * THREE — a bumped `generator_version` is a NEW pattern, never an edit of the old one.
 * This is not hypothetical bookkeeping: spec §6 records that the prototype's `SH-D12`
 * carried `handover: '06:00'`, which would never split, so the very first change this
 * generator is going to see is one that makes every boundary Sunday of the 403-day plan
 * come out differently. If that regeneration rewrote the pattern rows in place, every
 * month already computed against the old plan would silently acquire a different المطلوب
 * and no record would exist that it had ever been anything else.
 *
 * FOUR — regenerating a different window takes nothing away. There is no DELETE grant on
 * `roster_pattern` or `pattern_day` (INV-10) and a generator that «tidied up» the days
 * outside its range would be asking for one; the last case attempts the deletion as the
 * application role and watches the database refuse.
 *
 * Then a floor, because every assertion above is satisfied by a generator that emits one
 * fixed vector for every input: two crew offsets of ONE cycle must produce two patterns
 * whose days differ, and the corpus says exactly how they differ. A1 and B1 over this
 * range hold the SAME total — 174 h each — and agree on only five of twenty-nine days, so
 * a check on totals alone proves nothing and this file does not make one.
 *
 * Staging note for the third case. `generateSchema` has no `generator_version` field —
 * spec §2.1 stamps the SERVICE's version on what it produces — so the bump cannot be
 * asked for over the wire. It is staged from the other end: the pattern already in the
 * database is aged by one version, which is precisely the state a deployment leaves behind
 * the day the generator changes. What the case deliberately does NOT assert is
 * `retired_at` on the superseded row. `roster_pattern_identity_live` (migration 0200) is a
 * unique index over `(entity, site, department, code, period_start) WHERE retired_at IS
 * NULL`, so two live patterns of one code and period cannot coexist and P2-T04 has to
 * settle that one way or another; the gate row's claim is about not LOSING and not
 * REWRITING the old plan, and that is what is asserted here.
 *
 * The status code, which `b3-phosphate-403-day-plan.spec.ts` leaves to this file. Nothing
 * in the PRD, `spec.md` §4 or CONVENTIONS §4 picks 200 or 201 for an action endpoint, so a
 * run that writes a plan is accepted as either. The REPLAY is pinned to 200, and that is a
 * consequence rather than a preference: `201 Created` is a claim that something was
 * created, the gate row is that nothing was, and the offline outbox and the browser cache
 * both read the status before anybody reads `unchanged`.
 *
 * Red until P2-T04. Today `POST /api/cycles/{id}/generate` does not exist and every case
 * fails on its first request with a 404 envelope.
 */

// ------------------------------------------------------------------ the range

/**
 * The generated window, INCLUSIVE at both ends — spec §2.1's `for each date in
 * [from_date, to_date]`. It opens on `PHOSPHATE_ANCHOR` and closes on a boundary Sunday
 * four weeks later, so both edges of the range are handover days and the generator cannot
 * get either right by ignoring the block that runs in from outside the range (PD-58).
 */
const FROM = '2026-01-04'
const TO = '2026-02-01'

/** 2026-01-04 … 2026-02-01 inclusive: 28 January days and one February day. */
const RANGE_DAYS = 29

/** The next window a planner would ask for, disjoint from the first. 2026-02-08 … 2026-03-01. */
const NEXT_FROM = '2026-02-08'
const NEXT_TO = '2026-03-01'
const NEXT_DAYS = 22

/** A narrower window sitting INSIDE the first one. 2026-01-11 … 2026-01-25. */
const MID_FROM = '2026-01-11'
const MID_TO = '2026-01-25'
const MID_DAYS = 15

// --------------------------------------------------------- the corpus's numbers

const HOUR = 3600

/** A boundary day: 06:00–18:00 handed over at 12:00 (fixture `SH-D12`), so half of it. */
const SIX_HOURS = 6 * HOUR

/**
 * Every boundary Sunday inside the range, from the fixture's `six_hour_days` for A1 and
 * B1 — the first five of the year's 58. Both crews hold six hours on every one of them,
 * one arriving and one leaving («مرآة», `seedCycleFixture`'s header).
 */
const BOUNDARY_SUNDAYS = [
  '2026-01-04',
  '2026-01-11',
  '2026-01-18',
  '2026-01-25',
  '2026-02-01',
] as const

/**
 * A1's shape over the range, straight from `phosphate-roster-2026.json`: 17 work days of
 * which 5 are boundary halves, and 12 rest days. `5 × 6 h + 12 × 12 h = 174 h`.
 */
const WORK_DAYS = 17
const REST_DAYS = 12
const RANGE_SECONDS = 626_400

/** The 28 generated January days: `174 h − 6 h = 168 h`, the February 1st half removed. */
const JANUARY_SECONDS = 604_800

/** The single generated February day — a boundary Sunday, and nothing else of the month. */
const FEBRUARY_SECONDS = 21_600

/** A1 and B1 hold the same seconds on the five Sundays and differ on the other 24 days. */
const CREWS_DIFFER_ON = 24

// ------------------------------------------------------------------- the world

type World = {
  org: OrgFixture
  shifts: ShiftTypesFixture
  cycles: CycleFixture
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  const cycles = await seedCycleFixture({ siteId: org.siteId, shifts })
  return { org, shifts, cycles }
}

/** The request R-2's dialog posts. Written once so «the same body» is literally the same body. */
function request(overrides: Partial<GenerateInput> = {}): GenerateInput {
  return {
    from: FROM,
    to: TO,
    period_kind: 'date_range',
    crew_offsets: [0],
    pattern_codes: ['A1'],
    ...overrides,
  }
}

// No `Idempotency-Key` header anywhere in this file, deliberately. CONVENTIONS §4's replay
// cache would answer the second call out of `idempotency_key` without the generator running
// at all, and the property under test is that the GENERATOR is idempotent — the one R-2
// depends on when the two calls are minutes and a page reload apart and carry different keys.

/**
 * A run that WRITES a plan. `b3-phosphate-403-day-plan.spec.ts` leaves the 200-vs-201
 * choice to this file and this is half the answer: an action endpoint that did create
 * `roster_pattern` rows may say either, and nothing in the PRD, `spec.md` §4 or
 * CONVENTIONS §4 picks between them, so neither is pinned here.
 */
async function generate(agent: Agent, cycleId: string, body: GenerateInput): Promise<GenerateSummary> {
  const response = await agent.post(`/api/cycles/${cycleId}/generate`).send(body)
  expect([200, 201], response.text).toContain(response.status)
  return response.body as GenerateSummary
}

/**
 * A run that finds everything already there — and the other half of the answer.
 *
 * `201 Created` is a claim that something was created. The whole of the gate row is that
 * this call creates nothing: same pattern, same 29 rows, no audit entry. So the replay is
 * pinned to `200`, not because a document names the number but because the alternative is
 * the same lie `unchanged: false` would tell R-2's dialog, told one layer lower where the
 * offline outbox and the browser cache can both read it.
 */
async function regenerate(agent: Agent, cycleId: string, body: GenerateInput): Promise<GenerateSummary> {
  const response = await agent.post(`/api/cycles/${cycleId}/generate`).send(body)
  expect(
    response.status,
    'a second generation created nothing and must not answer 201 Created',
  ).toBe(200)
  return response.body as GenerateSummary
}

// ------------------------------------------------------------------ the readings

type DayRow = {
  date: string
  day_kind: string
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: string | null
}

/** Every cell of a pattern, in date order — the thing the gate row says must not move. */
async function patternDays(rosterPatternId: string): Promise<DayRow[]> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT date::text AS date, day_kind, seconds, shift_type_id, boundary_split, boundary_role
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [rosterPatternId],
  )
  return rows
}

/**
 * The transaction that last wrote each row. `xmin` moves on every UPDATE — including an
 * UPDATE that writes the same values back — and on a delete-and-reinsert, and does not
 * move when a row is merely read or left alone by `ON CONFLICT DO NOTHING`. It is the
 * difference between «compared» and «replaced», which no comparison of the values can see.
 */
async function patternDayVersions(rosterPatternId: string): Promise<Record<string, string>> {
  const { rows } = await ownerPool().query<{ date: string; version: string }>(
    `SELECT date::text AS date, xmin::text AS version
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [rosterPatternId],
  )
  return Object.fromEntries(rows.map((row) => [row.date, row.version]))
}

type PatternRow = {
  id: string
  code: string
  generator_version: number | null
  crew_offset: number | null
  period_start: string
  period_end: string
  created_at: string
}

/** Every pattern this cycle has produced, oldest generator first. */
async function generatedPatterns(cycleId: string): Promise<PatternRow[]> {
  const { rows } = await ownerPool().query<PatternRow>(
    `SELECT id, code, generator_version, crew_offset,
            period_start::text AS period_start, period_end::text AS period_end,
            created_at::text AS created_at
       FROM roster_pattern
      WHERE generated_from_cycle_id = $1
      ORDER BY generator_version, code`,
    [cycleId],
  )
  return rows
}

async function countRows(table: 'audit_event' | 'pattern_day' | 'roster_pattern'): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table}`,
  )
  return Number(rows[0]?.count ?? '0')
}

/** `2026-01-04` … `2026-02-01`, inclusive, as the generator walks it. */
function datesFrom(from: string, to: string): string[] {
  const last = Date.parse(`${to}T00:00:00Z`)
  const dates: string[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= last; at += 86_400_000) {
    dates.push(new Date(at).toISOString().slice(0, 10))
  }
  return dates
}

/**
 * What the workbook says that pattern held on those dates. The golden numbers of this
 * file come from here and from nowhere else (CONVENTIONS §5) — the JSON is committed at a
 * checksum `b3-phosphate-403-day-plan.spec.ts` asserts, and the workbook it was extracted
 * from is a customer file that is not in the repository.
 */
function corpusSeconds(code: string, dates: readonly string[]): number[] {
  return dates.map((date) => {
    const seconds = phosphateSecondsOn(code, date)
    if (seconds === undefined) throw new Error(`${date} is outside the corpus range`)
    return seconds
  })
}

// ----------------------------------------------------------------------- cases

describe('phase-2 gate · POST /cycles/{id}/generate', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST, not per file: `api/test/setup.ts` truncates in a `beforeEach`, so a world
    // built once would be gone before the first `it` ran.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  describe('the same cycle, range and version twice', () => {
    it('leaves the same pattern_day rows and no second pattern behind', async () => {
      const cycle = world.cycles.fixedMorningId
      const first = await generate(agent, cycle, request())
      const patternId = first.patterns[0]!.roster_pattern_id
      const before = await patternDays(patternId)

      // The premise: there is something to be idempotent about. A generator that produced
      // nothing would satisfy every «unchanged» assertion below for free.
      expect(before, 'the range is 29 days and every one of them is a pattern_day row').toHaveLength(
        RANGE_DAYS,
      )
      expect(
        before.map((day) => day.date),
        'day one is the anchor Sunday and the last day is the fourth Sunday after it',
      ).toEqual(datesFrom(FROM, TO))

      const second = await regenerate(agent, cycle, request())

      expect(
        second.patterns[0]?.roster_pattern_id,
        'the second run answers with the pattern that already exists, not a twin of it',
      ).toBe(patternId)
      expect(
        await patternDays(patternId),
        'same count, same seconds, same boundary_split, same boundary_role — every cell',
      ).toEqual(before)
      expect(
        await countRows('roster_pattern'),
        'one generation, one pattern — a second row here is M ≡ MHD4 made by machine',
      ).toBe(1)
      expect(
        await countRows('pattern_day'),
        'and 29 day rows in the whole database, not 58',
      ).toBe(RANGE_DAYS)
    })

    it('compares the rows rather than replacing them — no row is rewritten', async () => {
      const cycle = world.cycles.fixedMorningId
      const first = await generate(agent, cycle, request())
      const patternId = first.patterns[0]!.roster_pattern_id
      const before = await patternDayVersions(patternId)
      const { rows: patternBefore } = await ownerPool().query<{ created_at: string }>(
        'SELECT created_at::text AS created_at FROM roster_pattern WHERE id = $1',
        [patternId],
      )

      await regenerate(agent, cycle, request())

      expect(
        await patternDayVersions(patternId),
        'spec §2.1: the pattern rows are COMPARED, not replaced — a row rewritten with its ' +
          'own values is still a rewrite, and everything downstream of it is entitled to ' +
          'believe the plan changed today',
      ).toEqual(before)
      const { rows: patternAfter } = await ownerPool().query<{ created_at: string }>(
        'SELECT created_at::text AS created_at FROM roster_pattern WHERE id = $1',
        [patternId],
      )
      expect(
        patternAfter[0]?.created_at,
        'the pattern was not deleted and re-created either',
      ).toBe(patternBefore[0]?.created_at)

      // The detector, fed a real violation. Everything above reads `xmin` and concludes
      // nothing moved; if `xmin` never moved for any reason, it would conclude that
      // forever. So: rewrite ONE row with its own value and watch the reading change,
      // while its neighbour's stays put.
      const rewritten = BOUNDARY_SUNDAYS[0]
      const untouched = BOUNDARY_SUNDAYS[1]
      await ownerPool().query(
        'UPDATE pattern_day SET seconds = seconds WHERE roster_pattern_id = $1 AND date = $2::date',
        [patternId, rewritten],
      )
      const afterRewrite = await patternDayVersions(patternId)
      expect(
        afterRewrite[rewritten],
        'an UPDATE writing the same seconds back MUST read as a new row version, or the ' +
          'assertion above is satisfied by a constant',
      ).not.toBe(before[rewritten])
      expect(
        afterRewrite[untouched],
        'and only the row that was written moves — the reading is per row',
      ).toBe(before[untouched])
    })

    it('adds nothing to audit_event on the second run, having added something on the first', async () => {
      const cycle = world.cycles.fixedMorningId
      const beforeFirst = await countRows('audit_event')

      await generate(agent, cycle, request())
      const afterFirst = await countRows('audit_event')

      // The floor. «No churn» is a claim about a counter that moves, and a spine that
      // audited nothing would satisfy the equality below on every run forever
      // (spec §7: every mutation here is audited).
      expect(
        afterFirst,
        'generating a plan is a mutation and is audited — otherwise «no churn» means nothing',
      ).toBeGreaterThan(beforeFirst)

      await regenerate(agent, cycle, request())

      expect(
        await countRows('audit_event'),
        'the second run changed nothing, so it has nothing to record — an audit row here ' +
          'is a report of an edit that did not happen',
      ).toBe(afterFirst)
    })
  })

  describe('what R-2 is told before its dialog closes', () => {
    it('reports unchanged: false on the first run and true on the second', async () => {
      const cycle = world.cycles.fixedMorningId

      const first = await generate(agent, cycle, request())
      expect(
        first.unchanged,
        'the first run created 29 day rows that did not exist — that is a change',
      ).toBe(false)

      const second = await regenerate(agent, cycle, request())
      expect(
        second.unchanged,
        'a screen that cannot tell «generated» from «already there» tells a planner he ' +
          'changed something he did not',
      ).toBe(true)
    })

    it('reports the same per-month المطلوب both times', async () => {
      const cycle = world.cycles.fixedMorningId

      const first = await generate(agent, cycle, request())
      const summary = first.patterns[0]!

      expect(first.cycle_id, 'the summary names the cycle it was generated from').toBe(cycle)
      expect(
        Number.isInteger(first.generator_version) && first.generator_version >= 1,
        'a generated pattern that cannot say which generator made it cannot be regenerated ' +
          'or compared (PD-61)',
      ).toBe(true)
      expect(summary.code).toBe('A1')
      expect(summary.crew_offset).toBe(0)
      expect(summary.work_days, '17 work days, five of them halves').toBe(WORK_DAYS)
      expect(summary.rest_days, 'two six-day rest blocks').toBe(REST_DAYS)
      expect(
        summary.boundary_split_days,
        'five handover Sundays in four weeks — R-4 draws each as a half-cell',
      ).toBe(BOUNDARY_SUNDAYS.length)
      expect(summary.total_seconds, '5 × 6 h + 12 × 12 h = 174 h').toBe(RANGE_SECONDS)

      // No holiday calendar in this world, so المطلوب and `roster_hours` coincide here.
      // They part company only where a public holiday lands on a work day (PRD-INV-22), and
      // `projection-ph-difference.spec.ts` owns that difference.
      expect(
        summary.months,
        'the per-month المطلوب the dialog shows: 168 h of January, and the 6 h of the ' +
          'February Sunday the range reaches into',
      ).toEqual([
        { period: '2026-01', required_seconds: JANUARY_SECONDS, roster_seconds: JANUARY_SECONDS },
        { period: '2026-02', required_seconds: FEBRUARY_SECONDS, roster_seconds: FEBRUARY_SECONDS },
      ])

      const second = await regenerate(agent, cycle, request())
      expect(
        second.patterns[0]?.months,
        'the same numbers on the re-run — the dialog is the same dialog',
      ).toEqual(summary.months)
      expect(second.patterns[0]?.total_seconds).toBe(RANGE_SECONDS)
      expect(second.generator_version).toBe(first.generator_version)
    })
  })

  describe('a bumped generator_version', () => {
    it('produces a new pattern row and leaves the old one’s days byte for byte', async () => {
      const cycle = world.cycles.fixedMorningId
      const first = await generate(agent, cycle, request())
      const version = first.generator_version
      const oldId = first.patterns[0]!.roster_pattern_id
      const oldDays = await patternDays(oldId)
      const oldVersions = await patternDayVersions(oldId)
      const [oldBefore] = await generatedPatterns(cycle)
      expect(version, 'the version has to be bumpable downwards to stage this').toBeGreaterThanOrEqual(1)

      // The bump, staged from the database end because the request has no field for it:
      // the plan already stored was made by the previous generator. See the header.
      await ownerPool().query('UPDATE roster_pattern SET generator_version = $2 WHERE id = $1', [
        oldId,
        version - 1,
      ])

      const bumped = await generate(agent, cycle, request())

      expect(
        bumped.unchanged,
        'a new plan under a new generator is a change, whatever it happens to contain',
      ).toBe(false)
      expect(bumped.generator_version, 'the current generator stamps its own version').toBe(version)
      const newId = bumped.patterns[0]!.roster_pattern_id
      expect(
        newId,
        'the regeneration is a NEW pattern row — the old plan is what a computed month was ' +
          'computed against and it does not get edited afterwards',
      ).not.toBe(oldId)

      const patterns = await generatedPatterns(cycle)
      expect(patterns.map((row) => row.id).toSorted(), 'both patterns exist afterwards').toEqual(
        [oldId, newId].toSorted(),
      )
      const oldAfter = patterns.find((row) => row.id === oldId)
      expect(
        oldAfter?.generator_version,
        'the superseded row still says which generator made it',
      ).toBe(version - 1)
      expect(oldAfter?.created_at, 'and it is the same row, not a rebuilt one').toBe(
        oldBefore?.created_at,
      )
      expect(oldAfter?.code, 'with its identity untouched (BR-14)').toBe(oldBefore?.code)
      expect(oldAfter?.period_start).toBe(oldBefore?.period_start)
      expect(oldAfter?.period_end).toBe(oldBefore?.period_end)
      expect(patterns.find((row) => row.id === newId)?.generator_version).toBe(version)

      expect(await patternDays(oldId), 'the old plan’s days, cell for cell').toEqual(oldDays)
      expect(
        await patternDayVersions(oldId),
        'and not one of them rewritten — «never mutates the old one» is about the rows, not ' +
          'about the values happening to match',
      ).toEqual(oldVersions)
      expect(await patternDays(newId), 'the new plan holds its own 29 days').toHaveLength(RANGE_DAYS)
      expect(
        await countRows('pattern_day'),
        'two plans of 29 days each — nothing was reused and nothing was taken away',
      ).toBe(RANGE_DAYS * 2)
    })
  })

  describe('a different range takes nothing away', () => {
    it('generates the next window without disturbing the first', async () => {
      const cycle = world.cycles.fixedMorningId
      const first = await generate(agent, cycle, request())
      const januaryId = first.patterns[0]!.roster_pattern_id
      const januaryDays = await patternDays(januaryId)
      const januaryVersions = await patternDayVersions(januaryId)

      // The ordinary flow: A1 for January, then A1 for the window after it. BR-14 makes
      // these two patterns, not one pattern edited twice — «A1 in July» and «A1 in
      // October» are different rows with different المطلوب.
      const next = await generate(
        agent,
        cycle,
        request({ from: NEXT_FROM, to: NEXT_TO, pattern_codes: ['A1'] }),
      )
      const nextId = next.patterns[0]!.roster_pattern_id
      expect(nextId, 'a second window is a second pattern').not.toBe(januaryId)

      expect(await patternDays(januaryId), 'January is exactly where it was left').toEqual(
        januaryDays,
      )
      expect(await patternDayVersions(januaryId), 'and untouched, not rewritten').toEqual(
        januaryVersions,
      )
      expect(await patternDays(nextId), '2026-02-08 … 2026-03-01 is 22 days').toHaveLength(NEXT_DAYS)
      expect(await countRows('pattern_day')).toBe(RANGE_DAYS + NEXT_DAYS)
    })

    it('generates a narrower window inside the first and deletes nothing outside it', async () => {
      const cycle = world.cycles.fixedMorningId
      const first = await generate(agent, cycle, request())
      const wideId = first.patterns[0]!.roster_pattern_id
      const wideDays = await patternDays(wideId)
      const wideVersions = await patternDayVersions(wideId)

      // The dangerous shape: a range strictly inside one already generated. A generator
      // that regenerated «by date» would rewrite 11–25 January and clear 4–10 January and
      // 26 January – 1 February as no longer belonging to the plan.
      const mid = await generate(
        agent,
        cycle,
        request({ from: MID_FROM, to: MID_TO, pattern_codes: ['A1-MID'] }),
      )
      const midId = mid.patterns[0]!.roster_pattern_id

      expect(await patternDays(wideId), 'all 29 days, inside the narrow window and out').toEqual(
        wideDays,
      )
      expect(
        await patternDayVersions(wideId),
        'and none of the eleven overlapping days rewritten',
      ).toEqual(wideVersions)
      expect(
        wideDays.filter((day) => day.date < MID_FROM || day.date > MID_TO).map((day) => day.date),
        'the days the narrow window does not cover are still the plan’s',
      ).toEqual([...datesFrom(FROM, '2026-01-10'), ...datesFrom('2026-01-26', TO)])
      expect(await patternDays(midId), '2026-01-11 … 2026-01-25 is 15 days').toHaveLength(MID_DAYS)
      expect(await countRows('pattern_day')).toBe(RANGE_DAYS + MID_DAYS)
    })

    it('could not delete a pattern day if it tried — INV-10', async () => {
      const cycle = world.cycles.fixedMorningId
      await generate(agent, cycle, request())
      expect(await countRows('pattern_day'), 'there is something to try to delete').toBe(RANGE_DAYS)

      // The invariant is asserted by attempting the violation as the role the API actually
      // runs as, not by observing that the rows survived. A generator that «tidied up» its
      // own range would need this grant, and asking for it is the change this refuses.
      const pool = appRolePool()
      try {
        const { rows } = await pool.query<{ days: boolean; patterns: boolean }>(
          `SELECT has_table_privilege(current_user, 'pattern_day', 'DELETE') AS days,
                  has_table_privilege(current_user, 'roster_pattern', 'DELETE') AS patterns`,
        )
        expect(rows[0]?.days, 'no DELETE grant on pattern_day').toBe(false)
        expect(rows[0]?.patterns, 'no DELETE grant on roster_pattern').toBe(false)

        await expect(
          pool.query('DELETE FROM pattern_day'),
          'a generated day is a fact about a month somebody was paid for',
        ).rejects.toMatchObject({ code: '42501' })
        await expect(
          pool.query('DELETE FROM roster_pattern'),
          'and the pattern that holds them is archived, never removed',
        ).rejects.toMatchObject({ code: '42501' })
      } finally {
        await pool.end()
      }

      expect(await countRows('pattern_day'), 'nothing went anywhere').toBe(RANGE_DAYS)
    })
  })

  describe('two crews of one cycle — the floor under «idempotent»', () => {
    it('gives crew offsets 0 and 7 the two different vectors the corpus holds', async () => {
      // Everything above is satisfied by a generator that emits one fixed vector for every
      // input: it is perfectly stable, perfectly duplicate-free, and wrong. So this case
      // pins BOTH crews to the workbook. A failure HERE is a generator defect, not an
      // idempotence defect — `b3-phosphate-403-day-plan.spec.ts` owns the full 403 days at
      // all eight offsets, and this is the 29-day corner of it that this file needs.
      const cycle = world.cycles.fixedMorningId
      const dates = datesFrom(FROM, TO)

      // The premise of every corpus number in this file. `seedCycleFixture` anchors on
      // `PHOSPHATE_ANCHOR` and the range opens there, so the two vectors below are the
      // corpus's own phase (PD-58). Move the anchor and the workbook still holds A1's
      // Sundays while the generator no longer does — silently, and in every case here.
      expect(PHOSPHATE_ANCHOR, 'the range opens on the cycle’s own anchor').toBe(FROM)

      const summary = await generate(
        agent,
        cycle,
        request({ crew_offsets: [0, 7], pattern_codes: ['A1', 'B1'] }),
      )
      expect(summary.patterns, 'one pattern per crew offset').toHaveLength(2)

      const a = summary.patterns.find((pattern) => pattern.crew_offset === 0)!
      const b = summary.patterns.find((pattern) => pattern.crew_offset === 7)!
      const aDays = await patternDays(a.roster_pattern_id)
      const bDays = await patternDays(b.roster_pattern_id)

      expect(
        aDays.map((day) => day.seconds),
        'the fixed-morning cycle at offset 0 is A1, and the workbook says what A1 held',
      ).toEqual(corpusSeconds('A1', dates))
      expect(
        bDays.map((day) => day.seconds),
        'the SAME cycle at offset 7 is B1 — «مرآة», one table read half a rotation apart',
      ).toEqual(corpusSeconds('B1', dates))

      // The trap this floor exists to close: the two crews hold the SAME total. A test
      // comparing generated plans by their totals would pass on a generator that gave both
      // crews A1's calendar and sent the B crew to work on its rest days.
      expect(a.total_seconds, 'A1 over this range is 174 h').toBe(RANGE_SECONDS)
      expect(b.total_seconds, 'and so is B1 — the totals cannot tell them apart').toBe(
        RANGE_SECONDS,
      )

      const agree = aDays
        .filter((day, index) => day.seconds === bDays[index]?.seconds)
        .map((day) => day.date)
      expect(
        agree,
        'the only days the two crews hold the same hours are the handover Sundays',
      ).toEqual([...BOUNDARY_SUNDAYS])
      expect(dates.length - agree.length, 'and they differ on the other 24').toBe(CREWS_DIFFER_ON)

      for (const date of BOUNDARY_SUNDAYS) {
        const arriving = aDays.find((day) => day.date === date)
        const leaving = bDays.find((day) => day.date === date)
        expect(arriving?.seconds, `${date} is half a shift for the A crew`).toBe(SIX_HOURS)
        expect(leaving?.seconds, `${date} is half a shift for the B crew`).toBe(SIX_HOURS)
        expect(arriving?.boundary_split, `${date} is generated as a split, not typed as one`).toBe(
          true,
        )
        expect(leaving?.boundary_split).toBe(true)
        expect(
          arriving?.boundary_role,
          `on ${date} one crew arrives and the other leaves — if both carried the same role ` +
            'nobody covered 06:00–12:00',
        ).not.toBe(leaving?.boundary_role)
      }

      // …and the day rows that are NOT boundary days carry no role at all, which is what
      // `pattern_day_split_has_a_role` says and what R-4 reads to draw a half-cell.
      expect(
        aDays.filter((day) => day.boundary_role !== null).map((day) => day.date),
        'exactly the five Sundays carry a boundary role',
      ).toEqual([...BOUNDARY_SUNDAYS])
      expect(
        aDays.filter((day) => day.boundary_split).length,
        'and boundary_split marks the same five',
      ).toBe(BOUNDARY_SUNDAYS.length)
      expect(
        aDays.filter((day) => day.day_kind === 'rest').map((day) => day.seconds),
        'a rest day demands nothing (pattern_day_rest_is_empty)',
      ).toEqual(Array.from({ length: REST_DAYS }, () => 0))
    })
  })
})
