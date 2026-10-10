import { describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { shiftTypeId } from '../../../db/seed/p2/keys.js'
import { RAMADAN_FROM, RAMADAN_TO } from '../../fixtures/p2/index.js'
import { ownerPool, truncateAll } from '../../setup.js'

/**
 * Phase-2 exit gate, gate.md §2 — `api/test/gates/p2/seed-idempotent.spec.ts`,
 * "`pnpm db:seed` twice → identical counts; every `unconfirmed` tag present (holidays,
 * س7 windows)".
 *
 * Red until P2-T11 writes `api/db/seed/rostering.ts` AND WIRES IT INTO `seedAll()`
 * (`api/db/seed/index.ts`, after step 12 — every rostering table points at `site`,
 * `department`, `person`, `employment_contract` or `commercial_contract`, all of which
 * the phase-1 half loads). Today `seedAll()` stops at phase 1, so every floor below is
 * 0 and this file fails on «the rostering seed loaded nothing».
 *
 * It calls `seedAll()` and NOT the loader directly, on purpose twice over. The gate row
 * says `pnpm db:seed`, and `pnpm db:seed` is `tsx db/seed/index.ts` → `seedAll()`; a spec
 * that reached past it would prove the loader idempotent and leave `pnpm db:seed` free to
 * never call it. And `api/db/seed/rostering.ts` does not exist yet, so importing it would
 * make this file fail to COMPILE — phase 1's tests-red commit set the standard («every one
 * red, none of them red because it fails to compile») and a spec that cannot be typechecked
 * cannot be reviewed either.
 *
 * This is the phase-2 SIBLING of `gates/p0/seed-idempotent.spec.ts` and
 * `gates/p1/seed-idempotent.spec.ts`, not a copy. Those own the reference load and the
 * business load and their own reasoning about why identity matters. Everything here is
 * about the twelve rostering tables, and it adds what phase 2 has that the earlier phases
 * did not: a seed that writes through a SERVICE. Spec §6 requires the ~30 % second
 * segments to be created **through the flip service** so `flip_event` and
 * `transition_day_override` rows exist for R-11 to render — and a service is exactly the
 * caller most likely to mint a `ulid()` on the way past, which is why the id assertions
 * below cover `flip_event` and `transition_day_override` and not only the reference rows.
 *
 * Four properties, and the last two are the ones the gate row names:
 *
 *   1. re-seeding an already-seeded database leaves identical counts AND identical ids;
 *   2. seeding an EMPTY database twice produces identical ids;
 *   3. every one of the twelve tables holds rows at all;
 *   4. the `unconfirmed` tags are on the rows the corpus has not confirmed — the 2026
 *      holiday calendar end to end, and every س7 window outside 12 h → 9 h and 8 h → 6 h.
 *
 * (2) is not implied by (1) and it is the one that proves «nothing here calls `ulid()`».
 * A seed that generates a random id and inserts it `ON CONFLICT DO NOTHING` satisfies (1)
 * forever: the second run's random id is thrown away by the conflict and the row keeps
 * whatever the FIRST run happened to write. Only a from-scratch re-run can tell a derived
 * `seedId(namespace, key)` (`api/db/seed/ids.ts`) from a `ulid()` — and a from-scratch
 * re-run is what every developer does after `pnpm db:reset`, what CI does on every branch,
 * and what the demo machine did the week before the customer saw it. A rostering id is
 * quoted by more things than a rule id ever was: `pattern_assignment.roster_pattern_id`,
 * `transition_day_override.flip_event_id`, R-4's deep link into a yearly plan, R-11's flip
 * reference, and every `inputs_hash` a projection was computed under.
 *
 * (3) exists because a loader that inserted NOTHING satisfies (1) and (2) perfectly. It is
 * idempotent in the most useless possible way, and it is the exact shape this repo has
 * been bitten by: a control present, green, and doing nothing.
 *
 * (4) is the customer-facing half. «أنا ما حدّدت العطل بالسنة» (third meeting §9) — the
 * annual calendar has not been delivered, so the 2026 calendar and every day in it ship
 * flagged. س7: only 12 h → 9 h and 8 h → 6 h are confirmed by the corpus, both ratio 0.75,
 * and every window seeded for any other pattern length carries the flag, because a
 * plausible number nobody agreed to is how ×0.75 becomes a policy (0200's own comment on
 * `special_period_adjustment.unconfirmed`).
 *
 * What each of those rows MEANS is asserted elsewhere — the seeded plan against the corpus
 * fixture in `seed-phosphate-plan-matches-fixture.spec.ts`, the windows' arithmetic in
 * `special-period-window.spec.ts`, the recognition conventions in `cases/b/b7-*`. Here they
 * only keep the idempotency claim from being vacuously true of an empty database.
 */

/**
 * The twelve tables the rostering seed is responsible for filling (spec §6, migration
 * 0200). Named here rather than derived from the migration, because "the seed populated
 * every table it scanned" is satisfied by a seed that populates nothing at all.
 *
 * `rostering_projection` (0201) is deliberately absent: it is a cache of a pure function
 * and never a source (PRD-INV-2), so whether the seed warms it is not an idempotency
 * question and asserting a floor on it would make a cache look like reference data.
 */
const ROSTERING_TABLES = [
  'shift_type',
  'cycle_definition',
  'roster_pattern',
  'pattern_day',
  'pattern_assignment',
  'flip_event',
  'transition_day_override',
  'special_period_adjustment',
  'holiday_calendar',
  'holiday',
  'client_holiday_recognition',
  'client_roster_declaration',
] as const

/** The year whose calendar the customer has not delivered (third meeting §9). */
const UNCONFIRMED_CALENDAR_YEAR = 2026

/**
 * The two pattern lengths س7 confirms, in seconds. A pattern's length is the seconds it
 * demands of a full day — `max(seconds)` over its non-rest days, which is 12 h for
 * Phosphate A1 (whose Sundays are 6 h) and 8 h for Cementra's `M`.
 */
const TWELVE_HOUR_PATTERN_SECONDS = 12 * 3600
const EIGHT_HOUR_PATTERN_SECONDS = 8 * 3600

/** `NUMERIC(10,4)` comes back at its declared scale. Compared as a STRING, never a float. */
const CONFIRMED_RATIO = '0.7500'

/**
 * Spec §6: «~30 % get a second segment from 2026-06-16 (the prototype's `ASSIGNMENTS`
 * shape) created **through the flip service**». The date is the golden one; the ~30 % is
 * not a number this file asserts — «approximately a third» is not a quantity, and the
 * property that matters is that it is neither nobody nor everybody.
 */
const FLIP_SEGMENT_START = '2026-06-16'

/** Phosphate's two corrected shift types (spec §6, 0200's `shift_type` comment). */
const PHOSPHATE_MORNING = 'SH-D12'
const PHOSPHATE_EVENING = 'SH-N12'

/** One `pnpm db:seed`. */
async function runSeed(): Promise<void> {
  // Phase 2 only (P3-FIX-03): `seedAll()` now loads a full generated attendance month, and
  // this file reads no phase-3 table. `seedThrough` runs the same seed in the same order and
  // stops after the phase this gate is responsible for.
  await seedThrough('p2')
}

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of ROSTERING_TABLES) {
    // `count(*)` is int8 and comes back from pg as a STRING; `-1` for a missing row, so a
    // broken read can never coincide with a real count.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "${table}"`,
    )
    counts[table] = Number(rows[0]?.n ?? -1)
  }
  return counts
}

/**
 * A table's primary key, read from the catalog rather than listed here — so `pattern_day`
 * (`roster_pattern_id, date`) and `client_holiday_recognition`
 * (`commercial_contract_id, holiday_id`) are fingerprinted on their real identity and not
 * skipped for having no column called `id`.
 */
async function primaryKeyColumns(table: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ name: string }>(
    `SELECT a.attname AS name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary
      ORDER BY a.attnum`,
    [table],
  )
  if (rows.length === 0) throw new Error(`${table} has no primary key — nothing to fingerprint`)
  return rows.map((row) => row.name)
}

/** Every row's primary key, per table, ordered — the identity of the seeded roster. */
async function keyFingerprint(): Promise<Record<string, string[]>> {
  const fingerprint: Record<string, string[]> = {}
  for (const table of ROSTERING_TABLES) {
    const columns = await primaryKeyColumns(table)
    const projection = columns.map((column) => `"${column}"`).join(', ')
    const { rows } = await ownerPool().query<{ key: string }>(
      `SELECT concat_ws('|', ${projection}) AS key FROM "${table}" ORDER BY 1`,
    )
    fingerprint[table] = rows.map((row) => row.key)
  }
  return fingerprint
}

/** How many rows the fingerprint saw in total — the guard against a vacuous comparison. */
function fingerprintSize(fingerprint: Record<string, string[]>): number {
  return Object.values(fingerprint).reduce((total, keys) => total + keys.length, 0)
}

/** Which of the twelve the seed left empty. Named tables, so a red run says WHICH. */
function emptyTables(counts: Record<string, number>): string[] {
  return ROSTERING_TABLES.filter((table) => (counts[table] ?? 0) <= 0)
}

async function count(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(sql, [...values])
  return Number(rows[0]?.n ?? -1)
}

describe('phase-2 gate · pnpm db:seed is idempotent over the rostering tables', () => {
  it('seeds unconfirmed 26 May Arafah with explicit contract recognition', async () => {
    await runSeed()
    const { rows: days } = await ownerPool().query<{
      date: string
      name_ar: string
      confirmed_at: string | null
    }>(
      `SELECT date::text AS date, name_ar, confirmed_at::text AS confirmed_at
         FROM holiday WHERE date BETWEEN '2026-05-25' AND '2026-05-30' ORDER BY date`,
    )
    expect(days.map((day) => day.date)).toEqual([
      '2026-05-25', '2026-05-26', '2026-05-27',
      '2026-05-28', '2026-05-29', '2026-05-30',
    ])
    expect(days[1]?.name_ar).toBe('يوم عرفة')
    expect(days.every((day) => day.confirmed_at === null)).toBe(true)

    const { rows: recognition } = await ownerPool().query<{
      date: string
      commercial_contract_id: string
      recognised: boolean
      billing_treatment: string
    }>(
      `SELECT h.date::text AS date, r.commercial_contract_id, r.recognised, r.billing_treatment
         FROM client_holiday_recognition r JOIN holiday h ON h.id = r.holiday_id
        WHERE h.date IN ('2026-05-26', '2026-05-27') ORDER BY h.date, r.commercial_contract_id`,
    )
    const treatment = (date: string) => recognition.filter((row) => row.date === date).map(
      ({ commercial_contract_id, recognised, billing_treatment }) =>
        ({ commercial_contract_id, recognised, billing_treatment }),
    )
    expect(treatment('2026-05-27').length).toBeGreaterThan(0)
    expect(treatment('2026-05-26')).toEqual(treatment('2026-05-27'))
    expect(treatment('2026-05-26').some((row) => !row.recognised && row.billing_treatment === 'as_worked')).toBe(true)
  }, 120_000)

  it(
    'leaves identical row counts when it runs twice, and fills all twelve tables',
    async () => {
      await runSeed()
      const first = await rowCounts()
      await runSeed()
      const second = await rowCounts()

      expect(second, 'a second `pnpm db:seed` must add, delete and duplicate nothing').toEqual(
        first,
      )

      // The floor. Without it every sentence in this file is true of an empty database:
      // a loader that inserted nothing has identical counts, identical ids and no
      // unflagged window anywhere.
      expect(
        emptyTables(first),
        'spec §6 tables the rostering seed must fill and left empty',
      ).toEqual([])
    },
    120_000,
  )

  it(
    'reuses every rostering id rather than deleting and re-inserting the rows',
    async () => {
      // The property counts cannot see. A seed that truncates and reloads keeps its counts
      // exactly and still breaks the world: every `pattern_assignment.roster_pattern_id`,
      // every `transition_day_override.flip_event_id`, every R-4 deep link into a yearly
      // plan and every `inputs_hash` a projection was computed under is pointing at a row
      // that no longer exists — and nothing fails, it just resolves to nothing.
      await runSeed()
      const before = await keyFingerprint()
      await runSeed()
      const after = await keyFingerprint()

      expect(
        fingerprintSize(before),
        'the rostering seed must actually have loaded something',
      ).toBeGreaterThan(0)
      expect(after, 'a re-seed must reuse every id, not re-mint it').toEqual(before)
    },
    120_000,
  )

  it(
    'derives every id: seeding an EMPTY database twice produces the same ids',
    async () => {
      // The `ulid()` test, stated as a property rather than as a grep. A grep proves
      // nobody has typed the word yet; `Math.random()`, `crypto.randomUUID()`, `Date.now()`
      // and an id read back from a `RETURNING` clause all defeat a grep and all fail here.
      //
      // Phase 2 needs it more than phase 1 did. Spec §6 has the seed call the FLIP SERVICE
      // to open the ~30 % second segments, and the flip service mints ids for
      // `flip_event` and `transition_day_override` the way every write path in this estate
      // does. Making that reproducible is P2-T11's problem — a derived id handed to the
      // service, or a seed-side idempotency key it resolves — and this is where the seed
      // stops being reproducible if nobody solves it.
      //
      // `truncateAll()` empties every business table and preserves `legal_entity`, which
      // migration 0003 owns, so the second pass is a genuine `pnpm db:reset && db:seed`.
      await runSeed()
      const first = await keyFingerprint()

      await truncateAll()
      expect(fingerprintSize(await keyFingerprint()), 'truncation should empty them').toBe(0)

      await runSeed()
      const second = await keyFingerprint()

      expect(fingerprintSize(first), 'the rostering seed must load something').toBeGreaterThan(0)
      expect(second, 'a from-scratch re-seed must reproduce every id exactly').toEqual(first)
    },
    180_000,
  )
})

describe('phase-2 gate · the unconfirmed tags and what the rostering seed loads (spec §6)', () => {
  it(
    'flags the 2026 holiday calendar and every one of its days unconfirmed',
    async () => {
      // «أنا ما حدّدت العطل بالسنة» (third meeting §9). The customer has not delivered the
      // annual calendar, so `HOLIDAYS_2026` is seeded as a WORKING calendar and says so on
      // every row — 0200's comment: "flagged unconfirmed end to end". Both levels are
      // asserted because they fail apart: a flagged calendar full of unflagged days is a
      // screen where each individual holiday reads as settled, and a reader who opens one
      // day never sees the calendar header.
      await runSeed()

      const { rows: calendars } = await ownerPool().query<{
        year: number
        block_count: string
        confirmed_block_count: string
      }>(
        // PD-482: confirmation is per BLOCK now and the calendar's status is DERIVED, so the
        // seed's intent («no annual calendar has been delivered») is `confirmed_at IS NULL`
        // on every day. A 2026 calendar presented as settled is one nobody will ever ask the
        // customer about; this is the assertion that it is not.
        `SELECT c.year,
                count(DISTINCT COALESCE(h.block_id, h.id))::text AS block_count,
                count(DISTINCT CASE WHEN h.confirmed_at IS NOT NULL
                                    THEN COALESCE(h.block_id, h.id) END)::text
                  AS confirmed_block_count
           FROM holiday_calendar c
           LEFT JOIN holiday h ON h.calendar_id = c.id AND h.archived_at IS NULL
          GROUP BY c.year
          ORDER BY c.year`,
      )

      expect(
        calendars.map((row) => row.year),
        'spec §6 seeds the 2026 calendar from HOLIDAYS_2026',
      ).toContain(UNCONFIRMED_CALENDAR_YEAR)
      const seeded = calendars.find((row) => row.year === UNCONFIRMED_CALENDAR_YEAR)
      expect(Number(seeded?.block_count ?? '0'), 'the six Eid days are ONE block').toBeGreaterThan(0)
      expect(
        Number(seeded?.confirmed_block_count ?? '0'),
        'a 2026 calendar presented as settled is one nobody will ever ask the customer about',
      ).toBe(0)

      const holidays = await count(
        `SELECT count(*)::text AS n
           FROM holiday h JOIN holiday_calendar c ON c.id = h.calendar_id
          WHERE c.year = $1`,
        [UNCONFIRMED_CALENDAR_YEAR],
      )
      expect(holidays, 'an empty 2026 calendar flags nothing and blocks nothing').toBeGreaterThan(0)

      expect(
        await count(
          `SELECT count(*)::text AS n
             FROM holiday h JOIN holiday_calendar c ON c.id = h.calendar_id
            WHERE c.year = $1 AND h.confirmed_at IS NOT NULL`,
          [UNCONFIRMED_CALENDAR_YEAR],
        ),
        'every day of an undelivered calendar is unconfirmed, not just the calendar row',
      ).toBe(0)

      // FR-FRI-11's second level, from `HOLIDAYS_2026[].recognisedBy`. Without it B7's two
      // conventions on ONE calendar — Golden refusing the Eid block while Maint marks it —
      // have no seeded example, and A-8's toggle opens on nothing.
      expect(
        await count('SELECT count(*)::text AS n FROM client_holiday_recognition'),
        'spec §6 maps `recognisedBy` to per-contract recognition rows',
      ).toBeGreaterThan(0)
    },
    120_000,
  )

  it(
    'flags س7: the two confirmed mappings are not flagged and every other pattern length is',
    async () => {
      // 0200 on `special_period_adjustment.unconfirmed`: "Only two mappings are confirmed
      // by the corpus — 12 h → 9 h and 8 h → 6 h, both ratio 0.75. Every window seeded for
      // any other pattern length carries this flag."
      //
      // Asserted as a SPLIT BY PATTERN and not as «some row somewhere is flagged». A seed
      // that flagged every window would satisfy a bare existence check and would also mean
      // R-8 shows a warning beside the one number the customer did confirm — which trains
      // people to ignore the warning, which is the whole failure the flag exists to avoid.
      // A seed that flagged none would put the Shutdown site's 10-hour reduction into
      // payroll as settled policy.
      await runSeed()

      const { rows: windows } = await ownerPool().query<{
        id: string
        name_ar: string
        pattern_id: string | null
        pattern_code: string | null
        full_day_seconds: number | null
        adjust_kind: string
        adjust_value: string
        unconfirmed: boolean
        valid_from: string
        valid_to: string
      }>(
        `WITH pattern_length AS (
           SELECT roster_pattern_id, max(seconds) AS full_day_seconds
             FROM pattern_day
            WHERE day_kind <> 'rest'
            GROUP BY roster_pattern_id
         )
         SELECT s.id,
                s.name_ar,
                s.roster_pattern_id            AS pattern_id,
                p.code                         AS pattern_code,
                l.full_day_seconds,
                s.adjust_kind,
                s.adjust_value::text           AS adjust_value,
                s.unconfirmed,
                s.valid_from::text             AS valid_from,
                s.valid_to::text               AS valid_to
           FROM special_period_adjustment s
           LEFT JOIN roster_pattern p ON p.id = s.roster_pattern_id
           LEFT JOIN pattern_length l ON l.roster_pattern_id = s.roster_pattern_id
          WHERE s.archived_at IS NULL
          ORDER BY s.valid_from, p.code NULLS FIRST`,
      )

      expect(windows.length, 'spec §6 seeds Ramadan plus the prototype’s three SPECIAL_MONTHS')
        .toBeGreaterThan(0)

      // The classifier's own test. Every window that names a pattern must resolve to a
      // pattern length, or the split below silently buckets it as "some other length" and
      // this whole assertion becomes a statement about the join instead of about س7.
      expect(
        windows
          .filter((row) => row.pattern_id !== null && row.full_day_seconds === null)
          .map((row) => row.name_ar),
        'a window pointing at a pattern with no days cannot be classified by pattern length',
      ).toEqual([])

      const isConfirmedLength = (row: (typeof windows)[number]): boolean =>
        row.full_day_seconds === TWELVE_HOUR_PATTERN_SECONDS ||
        row.full_day_seconds === EIGHT_HOUR_PATTERN_SECONDS

      // The confirmed half, anchored on the window س7 is actually about: Ramadan 2026,
      // half-open [2026-02-18, 2026-03-20) so it covers 19 March (PD-64), ratio 0.75.
      const ramadan = windows.filter(
        (row) => row.valid_from === RAMADAN_FROM && row.valid_to === RAMADAN_TO,
      )
      const ramadanTwelve = ramadan.filter(
        (row) => row.full_day_seconds === TWELVE_HOUR_PATTERN_SECONDS,
      )
      const ramadanEight = ramadan.filter(
        (row) => row.full_day_seconds === EIGHT_HOUR_PATTERN_SECONDS,
      )

      expect(ramadanTwelve.length, 'spec §6: the Ramadan window on the 12-hour patterns — 12 → 9')
        .toBeGreaterThan(0)
      expect(ramadanEight.length, 'spec §6: the Ramadan window on the 8-hour patterns — 8 → 6')
        .toBeGreaterThan(0)

      for (const row of [...ramadanTwelve, ...ramadanEight]) {
        expect(
          { kind: row.adjust_kind, value: row.adjust_value },
          `${row.name_ar} on ${row.pattern_code}: the confirmed mapping is a RATIO of 0.75, ` +
            'never an explicit hours figure somebody rounded',
        ).toEqual({ kind: 'ratio', value: CONFIRMED_RATIO })
        expect(
          row.unconfirmed,
          `${row.name_ar} on ${row.pattern_code} is 12 h → 9 h / 8 h → 6 h, which the corpus ` +
            'DOES confirm — flagging it teaches R-8’s reader to ignore the flag',
        ).toBe(false)
      }

      // The unconfirmed half. Every window on a pattern of any other length, and every
      // window that names no pattern at all — «NULL = every pattern in scope» reaches the
      // lengths nobody confirmed as surely as naming one of them does.
      const otherLengths = windows.filter((row) => !isConfirmedLength(row))
      expect(
        otherLengths.length,
        'spec §6 re-expresses the prototype’s SPECIAL_MONTHS as windows, and the Shutdown ' +
          'site’s is a 10-hour pattern — so there IS something for the flag to be on',
      ).toBeGreaterThan(0)
      expect(
        otherLengths
          .filter((row) => !row.unconfirmed)
          .map((row) => `${row.name_ar} · ${row.pattern_code ?? 'كل الأنماط'}`),
        'س7: a window on a pattern length nobody confirmed, shipped unflagged — this is how ' +
          '×0.75 becomes a policy the customer never agreed to',
      ).toEqual([])
    },
    120_000,
  )

  it(
    'created the second segments through the flip service, so R-11 has transition days to render',
    async () => {
      // Spec §6: «every seed contract gets an open-ended segment from its hire date; ~30 %
      // get a second segment from 2026-06-16 created **through the flip service** so
      // `transition_day_override` rows and `flip_event`s exist for R-11».
      //
      // The words that matter are "through the flip service". A loader that INSERTed the
      // second segment directly produces a database that looks right on R-5 — two segments,
      // a boundary, no overlap — and in which the transition day does not exist: the walk
      // in spec §2.4 reads `transition_day_override` first and falls back to the covering
      // segment, so the outgoing half of every seeded flip silently vanishes from المطلوب
      // and R-11 opens on an empty table. That is the defect FR-ROS-6b exists to prevent
      // and the seed is the estate's largest producer of flips.
      await runSeed()

      const contractsWithSegments = await count(
        'SELECT count(DISTINCT employment_contract_id)::text AS n FROM pattern_assignment',
      )
      expect(
        contractsWithSegments,
        'spec §6: every seed contract gets an open-ended segment from its hire date',
      ).toBeGreaterThan(0)
      expect(
        await count('SELECT count(*)::text AS n FROM pattern_assignment WHERE valid_to IS NULL'),
        '«يضل ماشي عليه لحد ما أجي أغيّره» — an open-ended segment, not one closed at a guess',
      ).toBeGreaterThan(0)

      const flipped = await count(
        'SELECT count(DISTINCT employment_contract_id)::text AS n FROM pattern_assignment WHERE valid_from = $1',
        [FLIP_SEGMENT_START],
      )
      expect(flipped, `spec §6: some contracts gain a second segment from ${FLIP_SEGMENT_START}`)
        .toBeGreaterThan(0)
      expect(
        flipped,
        '«~30 %» is neither nobody nor everybody — a seed that flipped every contract leaves ' +
          'R-5’s timeline with no shape and no un-flipped control to compare against',
      ).toBeLessThan(contractsWithSegments)
      expect(
        await count(
          'SELECT count(*)::text AS n FROM pattern_assignment WHERE valid_from = $1 AND flip_event_id IS NULL',
          [FLIP_SEGMENT_START],
        ),
        'a second segment carrying no flip event was written by an INSERT, not by the flip ' +
          'service — and the transition day it owed nobody ever wrote',
      ).toBe(0)

      const { rows: overrides } = await ownerPool().query<{
        id: string
        contract_id: string
        date: string
        seconds: number
        outgoing_seconds: number
        incoming_seconds: number
        rule_applied: string
        flip_id: string | null
        effective_from: string | null
        opened_segments: string
      }>(
        `SELECT o.id,
                o.employment_contract_id AS contract_id,
                o.date::text             AS date,
                o.seconds,
                o.outgoing_seconds,
                o.incoming_seconds,
                o.rule_applied,
                f.id                     AS flip_id,
                f.effective_from::text   AS effective_from,
                (SELECT count(*)::text
                   FROM pattern_assignment a
                  WHERE a.employment_contract_id = o.employment_contract_id
                    AND a.flip_event_id = o.flip_event_id
                    AND a.valid_from = o.date) AS opened_segments
           FROM transition_day_override o
           LEFT JOIN flip_event f ON f.id = o.flip_event_id
          ORDER BY o.date, o.employment_contract_id`,
      )

      expect(overrides.length, 'R-11 needs seeded transition days to open on').toBeGreaterThan(0)
      expect(
        await count('SELECT count(*)::text AS n FROM flip_event'),
        'and each of them came from a recorded flip, with the preview the actor saw',
      ).toBeGreaterThan(0)

      for (const row of overrides) {
        expect(
          row.flip_id,
          `the override on ${row.date} points at no flip event — R-11 renders «A1 → A2, ` +
            'rule, flip id» and there is nothing to render',
        ).not.toBeNull()
        expect(
          row.outgoing_seconds + row.incoming_seconds,
          `the transition day on ${row.date} lost half of itself: the outgoing and incoming ` +
            'halves must sum to the day’s seconds (FR-ROS-6b)',
        ).toBe(row.seconds)
        expect(
          row.effective_from,
          `the override on ${row.date} is dated somewhere other than its flip’s effective ` +
            'day — the transition day IS the day the roster turned over (PD-69)',
        ).toBe(row.date)
        expect(
          Number(row.opened_segments),
          `no segment opens on ${row.date} carrying the same flip event — the override and ` +
            'the segment came from different writers',
        ).toBeGreaterThan(0)
      }

      // Anti-degenerate control. Every assertion above is satisfied by an override of
      // `0 + 12` — a whole transfer, which is what an EDGE handover produces and what the
      // prototype's broken `SH-D12` would have produced for every crew in the estate. At
      // least one seeded transition day has to be a real split, or R-11's «6 + 6» column
      // has nothing in it and `projection-reads-override-first.spec.ts` is arguing about a
      // case the seed never produces.
      expect(
        overrides.filter((row) => row.outgoing_seconds > 0 && row.incoming_seconds > 0).length,
        'not one seeded transition day is a genuine split — every one is a whole transfer, ' +
          'which is the shape the corrected handover was supposed to stop producing',
      ).toBeGreaterThan(0)
    },
    120_000,
  )

  it(
    'seeds Phosphate’s corrected shift types: the morning splits at 12:00, the evening transfers whole',
    async () => {
      // Spec §6: «corrected so Phosphate's morning is 06:00–18:00 @ 12:00 and evening
      // 18:00–06:00 @ 18:00 (the prototype's `SH-D12` carries `handover: '06:00'`, which
      // would never split — fix the seed, not the generator)».
      //
      // Read literally, `handover: '06:00'` on a window starting 06:00 says the morning
      // shift hands over at the moment it begins: the outgoing crew works nothing, the
      // incoming crew works twelve, and the boundary day never splits. The whole Phosphate
      // year would then generate without a single six-hour Sunday — A1's 58/58 would be
      // 0/58 and its monthly المطلوب would read 168·168·204·192·204·… instead of the
      // corpus's 168·168·198·192·198·…, every month plausible and every month wrong.
      // The generator is correct either way; the DATA is the defect, and this is the only
      // gate that looks at the data.
      await runSeed()

      const { rows } = await ownerPool().query<{
        id: string
        window_start: string
        window_end: string
        handover: string | null
        crosses_midnight: boolean
        nominal_seconds: number
        outgoing_seconds: number | null
      }>(
        `SELECT id,
                to_char(window_start, 'HH24:MI')    AS window_start,
                to_char(window_end, 'HH24:MI')      AS window_end,
                to_char(handover_moment, 'HH24:MI') AS handover,
                crosses_midnight,
                nominal_seconds,
                shift_offset_seconds(window_start, handover_moment) AS outgoing_seconds
           FROM shift_type
          WHERE id = ANY ($1) AND retired_at IS NULL
          ORDER BY id`,
        [[shiftTypeId(PHOSPHATE_MORNING, 'JPMC'), shiftTypeId(PHOSPHATE_EVENING, 'JPMC')]],
      )

      const morning = rows.filter((row) => row.id === shiftTypeId(PHOSPHATE_MORNING, 'JPMC'))
      const evening = rows.filter((row) => row.id === shiftTypeId(PHOSPHATE_EVENING, 'JPMC'))

      expect(morning.length, `spec §6 seeds ${PHOSPHATE_MORNING}, Phosphate's morning shift`)
        .toBeGreaterThan(0)
      expect(evening.length, `spec §6 seeds ${PHOSPHATE_EVENING}, Phosphate's evening shift`)
        .toBeGreaterThan(0)

      // The seed's stable IDs include the source site key. Check those exact rows: this is
      // Phosphate's pair, while another site's same seed key is an independent catalogue.
      for (const row of morning) {
        expect(
          {
            window_start: row.window_start,
            window_end: row.window_end,
            handover: row.handover,
            crosses_midnight: row.crosses_midnight,
            nominal_seconds: row.nominal_seconds,
          },
          `${PHOSPHATE_MORNING} must be 06:00–18:00 handed over at 12:00 — the prototype's ` +
            '06:00 puts the handover on the window’s own start and the day never splits',
        ).toEqual({
          window_start: '06:00',
          window_end: '18:00',
          handover: '12:00',
          crosses_midnight: false,
          nominal_seconds: 12 * 3600,
        })
        expect(
          row.outgoing_seconds,
          'the outgoing half of the boundary day: six hours, which is the 6 that R-4 renders ' +
            'as a half-cell and the 21,600 s المطلوب keeps',
        ).toBe(6 * 3600)
      }

      for (const row of evening) {
        expect(
          {
            window_start: row.window_start,
            window_end: row.window_end,
            handover: row.handover,
            crosses_midnight: row.crosses_midnight,
            nominal_seconds: row.nominal_seconds,
          },
          `${PHOSPHATE_EVENING} must be 18:00–06:00 handed over at 18:00 — on the edge, so ` +
            'the whole twelve hours transfer',
        ).toEqual({
          window_start: '18:00',
          window_end: '06:00',
          handover: '18:00',
          crosses_midnight: true,
          nominal_seconds: 12 * 3600,
        })
        expect(
          row.outgoing_seconds,
          'the evening shift hands over at its own start: nothing outgoing, the whole shift ' +
            'incoming — and that is why A2 and B2 hold 0 of the year’s 58 six-hour Sundays',
        ).toBe(0)
      }
    },
    120_000,
  )
})
