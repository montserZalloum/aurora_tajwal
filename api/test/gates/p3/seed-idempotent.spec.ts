import { QUEUE_KINDS_BLOCKING_CLOSE, queueSlaParameters, resolveQueueSla } from '@tajwal/contracts'
import { EMPLOYEES } from '@tajwal/seed-data'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedAll } from '../../../db/seed/index.js'
import { employmentContractId } from '../../../db/seed/p1/keys.js'
import { ownerPool, truncateAll } from '../../setup.js'

/**
 * Phase-3 exit gate, `gate.md` §2 — «`pnpm db:seed` twice → identical counts AND identical
 * ids across every phase-3 table».
 *
 * This is the phase-3 SIBLING of `gates/p0`, `p1` and `p2`'s files of the same name, not a
 * copy: those own the reference load, the business load and the rosters, and each adds the
 * property its own phase made newly possible to get wrong. What phase 3 adds is **TIME**.
 *
 * Phases 0–2 seed reference data whose ids are derived and whose values are static. Phase 3
 * seeds a MONTH — punches with instants, pulls with a «silent since», batches with windows,
 * queue items with a `due_at` and an age. Every one of those is a place where `now()` is the
 * obvious thing to write and the wrong thing to write: a seed that reads the clock produces a
 * different database every day, so the demo drifts, `device_pull`'s silence story depends on
 * when somebody ran the loader, and a test comparing against a fixture passes in the morning
 * and fails after midnight. `p3/keys.ts`'s header states the rule; this file is what enforces
 * it, and case (2) below is the only one that can.
 *
 * Four properties:
 *
 *   1. re-seeding an already-seeded database leaves identical counts AND identical ids;
 *   2. seeding an EMPTY database twice produces identical ids **and identical timestamps** —
 *      the case that proves nothing here calls `ulid()` or reads the clock. (1) is satisfied
 *      forever by a loader that mints a random id and inserts it `ON CONFLICT DO NOTHING`:
 *      the second run's id is thrown away by the conflict and the row keeps whatever the
 *      first run happened to write. Only a from-scratch re-run can tell a derived
 *      `seedId(namespace, key)` from a `ulid()`, and a from-scratch re-run is what every
 *      developer does after `pnpm db:reset`, what CI does on every branch, and what the demo
 *      machine did the week before the customer saw it;
 *   3. every phase-3 table holds rows at all — a loader that inserted NOTHING is idempotent
 *      in the most useless possible way, and «a control present, green, and doing nothing» is
 *      the exact shape this repository keeps finding;
 *   4. the four rule kinds P3-T04 widened carry a value for every parameter in all five rule
 *      sets, and the `queue_sla` table says what PRD §4.3 says.
 */

/**
 * The tables the phase-3 seed is responsible for filling. Named here rather than derived
 * from the migrations, because «the seed populated every table it scanned» is satisfied by a
 * seed that populates nothing at all.
 *
 * Absent deliberately: `cleaning_action` and `attendance_adjustment` (both are consequences
 * of a service running, not reference data, and phase 3's services are wave 1's);
 * `sync_reference_slice` and `sync_outbox_receipt` (a slice is cut on request and a receipt is
 * a reply — seeding either would show a sync that never happened); `daily_sheet` (phase 3
 * writes it at sign-off, which is a human act).
 */
const PHASE_3_TABLES = [
  'device',
  'device_alert_rule',
  'device_pull',
  'device_alert',
  'travel_time_matrix',
  'sync_device_client',
  'import_batch',
  'punch_event',
  'punch_pair',
  'attendance_record',
  'review_queue_item',
  'overtime_authorization',
] as const

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of PHASE_3_TABLES) {
    // `count(*)` is int8 and reaches us as a STRING; `-1` for a missing read, so a broken
    // query can never coincide with a real count.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "${table}"`,
    )
    counts[table] = Number(rows[0]?.n ?? -1)
  }
  return counts
}

/**
 * A table's primary key, read from the catalog rather than listed here — so `punch_event`
 * (`id, punched_at`, because a partitioned table's PK must contain the partition key, PD-106)
 * and `travel_time_matrix` (`site_a_id, site_b_id`) are fingerprinted on their real identity
 * and not skipped for having no column called `id`.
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

/**
 * P5-T30a / PD-418: the phase-5 WALK layer (`p5/walk.ts`) drives the runtime — classification
 * and payroll runs, advances, settlements — whose ids and instants are the runtime's. This gate
 * is about the DERIVED seed, so it seeds with `walk: false`; the walk's own idempotency (a
 * second `pnpm db:seed` is a no-op) is `gates/p5/dev-seed-walk.spec.ts`'s.
 */
async function keyFingerprint(): Promise<Record<string, string[]>> {
  const fingerprint: Record<string, string[]> = {}
  for (const table of PHASE_3_TABLES) {
    const columns = await primaryKeyColumns(table)
    const projection = columns.map((column) => `"${column}"`).join(', ')
    const { rows } = await ownerPool().query<{ key: string }>(
      `SELECT concat_ws('|', ${projection}) AS key FROM "${table}" ORDER BY 1`,
    )
    fingerprint[table] = rows.map((row) => row.key)
  }
  return fingerprint
}

/**
 * The floor EVERY case in this file carries for itself, rather than trusting the case above it.
 *
 * Vitest runs cases independently, so «the first case would have failed» is not protection: a
 * seed that stopped writing turns one case red and leaves the rest green and meaningless. Two
 * shapes are refused here and both were found by review rather than by a failure:
 *
 *   - a size check over the key fingerprint is NOT a floor. `device` is seeded by PHASE 1
 *     (`p1/index.ts`), so ten device rows alone keep any «total keys > 0» test green while
 *     every table this file is actually about sits empty.
 *   - an empty table's instant fingerprint is the literal string `0:none` — `md5(string_agg())`
 *     over no rows is NULL and `count()` is 0 — and two `0:none`s compare EQUAL. The identity
 *     assertion this file exists for passes perfectly over eleven empty columns.
 */
function expectPopulated(
  counts: Record<string, number>,
  instants: Record<string, string>,
): void {
  expect(
    Object.entries(counts)
      .filter(([, n]) => n <= 0)
      .map(([table, n]) => `${table} = ${n}`),
    'a phase-3 table the seed never filled: idempotent and useless',
  ).toEqual([])
  expect(
    Object.entries(instants)
      .filter(([, value]) => value.startsWith('0:'))
      .map(([column]) => column),
    'a derived instant with no rows behind it — it fingerprints as the string «0:none», and ' +
      'two of those are equal, so the identity check below would pass over empty columns',
  ).toEqual([])
}

/**
 * The timestamps a person would SEE — the ones a clock-reading seed would move.
 *
 * Not `created_at`: every table defaults it to `now()` and that is right, because when a row
 * was written is a fact about the write. These are the columns whose values are part of the
 * DEMO — the window an import covered, when a device last answered, when an item was detected
 * and when it falls due — and every one of them must be derived from the seeded period.
 */
const DERIVED_INSTANTS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'import_batch', column: 'window_start' },
  { table: 'import_batch', column: 'window_end' },
  { table: 'device_pull', column: 'started_at' },
  { table: 'device_pull', column: 'finished_at' },
  { table: 'device_alert', column: 'raised_at' },
  { table: 'punch_event', column: 'punched_at' },
  { table: 'punch_pair', column: 'in_at' },
  { table: 'attendance_record', column: 'entry_date' },
  { table: 'review_queue_item', column: 'detected_at' },
  { table: 'review_queue_item', column: 'due_at' },
  { table: 'overtime_authorization', column: 'from_date' },
]

async function instantFingerprint(): Promise<Record<string, string>> {
  const fingerprint: Record<string, string> = {}
  for (const { table, column } of DERIVED_INSTANTS) {
    const { rows } = await ownerPool().query<{ digest: string | null; n: string }>(
      `SELECT md5(string_agg("${column}"::text, '|' ORDER BY "${column}")) AS digest,
              count("${column}")::text AS n
         FROM "${table}"`,
    )
    fingerprint[`${table}.${column}`] = `${rows[0]?.n ?? '?'}:${rows[0]?.digest ?? 'none'}`
  }
  return fingerprint
}

describe('P3 · the phase-3 seed is idempotent and derived, not generated', () => {
  let firstCounts: Record<string, number>
  let firstKeys: Record<string, string[]>
  let firstInstants: Record<string, string>

  /**
   * `beforeEach`, not `beforeAll`, and this is the trap `p2`'s sibling avoids by calling its
   * own `runSeed()` inside every case: `test/setup.ts` truncates every business table before
   * EACH case, so a `beforeAll` seed is present for the first test in the file and gone for the
   * eleven after it — which fails as «no seeded authorisations» rather than as «the harness
   * emptied the table», and sends the reader to the wrong file.
   */
  beforeEach(async () => {
    await seedAll({ walk: false })
    firstCounts = await rowCounts()
    firstKeys = await keyFingerprint()
    firstInstants = await instantFingerprint()
  }, 300_000)

  it('every phase-3 table holds rows — the seed is not vacuously idempotent', () => {
    expectPopulated(firstCounts, firstInstants)
  })

  it('re-seeding an already-seeded database changes no count and no id', async () => {
    expectPopulated(firstCounts, firstInstants)
    await seedAll({ walk: false })
    expect(await rowCounts()).toEqual(firstCounts)
    expect(await keyFingerprint()).toEqual(firstKeys)
  }, 300_000)

  it('seeding an EMPTY database again produces the same ids AND the same instants', async () => {
    // The case (1) cannot make: a `ulid()` inserted ON CONFLICT DO NOTHING survives a re-seed
    // untouched, and a `now()` in a seeded window is invisible until the demo is a day older.
    await truncateAll()
    await seedAll({ walk: false })
    const keys = await keyFingerprint()
    const instants = await instantFingerprint()

    // The floor is taken on the SECOND seed, the one under test — an empty re-seed would
    // otherwise satisfy both equalities below and this case would certify determinism over
    // nothing at all.
    expectPopulated(await rowCounts(), instants)

    expect(keys, 'an id moved between two from-scratch seeds — something calls ulid()').toEqual(
      firstKeys,
    )
    expect(
      instants,
      'a seeded instant moved between two from-scratch seeds — something reads the clock',
    ).toEqual(firstInstants)
  }, 300_000)

  it('the eight sites carry coordinates and the travel matrix is computed over all of them', async () => {
    // P3-T04 filled `site.geo_lat/geo_lng`, which had been NULL since 0101 — so «computed
    // defaults from site.geo» (gate §2) had nothing to compute from, and the geographic
    // detector's «a site without geo → not evaluated» branch was the only one the seeded
    // estate could ever reach, on all eight.
    const { rows: sites } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM site WHERE geo_lat IS NULL OR geo_lng IS NULL`,
    )
    expect(Number(sites[0]?.n), 'a seeded site with no coordinates').toBe(0)

    const { rows: matrix } = await ownerPool().query<{ n: string; unordered: string }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (WHERE site_a_id >= site_b_id)::text AS unordered
         FROM travel_time_matrix`,
    )
    // Eight sites, every unordered pair: C(8,2) = 28. Fewer means a pair a geographic check
    // silently cannot evaluate.
    expect(Number(matrix[0]?.n)).toBe(28)
    expect(Number(matrix[0]?.unordered), 'PD-114: the pair is ordered by the KEY').toBe(0)
  })

  it('two sites at the same place get a SMALL minimum, not a plausible-looking one', async () => {
    // Cementra and the shutdown surge are the same place (الرشادية — الطفيلة), as are Golden
    // Triangle and AMCO (العقبة). A matrix that gave those pairs an hour would raise
    // `geographic_implausibility` on every worker who walked between two of this company's
    // busiest sites — a detector that cries wolf on its largest population. The computed
    // floor gets this right for free, and that is worth asserting rather than assuming.
    const { rows } = await ownerPool().query<{ minutes: number }>(
      `SELECT travel_minimum_minutes(
                (SELECT id FROM site WHERE code = 'CEM'),
                (SELECT id FROM site WHERE code = 'SHD')) AS minutes`,
    )
    expect(rows[0]?.minutes).toBeLessThanOrEqual(15)
  })

  it('every rule of the four kinds P3-T04 widened carries a value for every parameter', async () => {
    // The same query `profiles-complete.spec.ts` runs, narrowed to this phase's kinds and
    // widened to every rule set — including the ACTIVE system set, which that file does not
    // cover because it only walks the four profiles.
    const { rows } = await ownerPool().query<{ rule_set: string; kind: string; parameter: string }>(
      `SELECT rs.name AS rule_set, r.kind, p.key AS parameter
         FROM rule r
         JOIN rule_set rs ON rs.id = r.rule_set_id
         JOIN rule_template t ON t.id = r.template_id
   CROSS JOIN LATERAL jsonb_each(t.parameter_schema -> 'properties') AS p(key, value)
        WHERE r.archived_at IS NULL
          AND r.kind IN ('rounding', 'grace_policy', 'ot_authorization', 'queue_sla')
          AND (NOT jsonb_exists(r.parameters, p.key) OR r.parameters -> p.key = 'null'::jsonb)
        ORDER BY 1, 2, 3`,
    )
    expect(rows.map((row) => `${row.rule_set}/${row.kind}.${row.parameter}`)).toEqual([])
  })

  it('every seeded queue_sla rule blocks the close on every declared blocking kind', async () => {
    const { rows } = await ownerPool().query<{ rule_set: string; parameters: Record<string, unknown> }>(
      `SELECT rs.name AS rule_set, r.parameters
         FROM rule r JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.kind = 'queue_sla' AND r.archived_at IS NULL
        ORDER BY rs.name`,
    )
    expect(rows.length, 'no seeded queue_sla rule').toBeGreaterThanOrEqual(5)
    for (const row of rows) {
      const parameters = queueSlaParameters.parse(row.parameters)
      for (const kind of QUEUE_KINDS_BLOCKING_CLOSE) {
        expect(resolveQueueSla(parameters, kind).blocks_close, `${row.rule_set}/${kind}`).toBe(true)
      }
      expect(resolveQueueSla(parameters, 'unpaired_punch').blocks_close).toBe(false)
    }
  })

  it('every EMPLOYEES primary contract the roster gives a work day gets a month', async () => {
    // The invariant that is actually the seed's to keep, and it needs both narrowings.
    //
    // POPULATION: `loadAttendanceMonth()` seeds the 263 `EMPLOYEES` contracts and deliberately
    // NOT the twelve case-study contracts `p1/witnesses.ts` writes (A1's four ID chains, A2's
    // swapping rates, A8's rate-change memo day) — each is built around specific facts a
    // random month of attendance would only muddy. They have rosters, so a test that asked
    // «every contract» would fail on the twelve on purpose.
    //
    // PRIMARY: a SECONDARY contract is seeded only on days its holder's PRIMARY roster does
    // not already call a work day, so that one person is never seeded working a full shift at
    // two sites on one date — a `geographic_implausibility` the generator would otherwise
    // manufacture against itself. A secondary whose primary works every day it does is
    // therefore legitimately empty, and asserting otherwise would pin the bug.
    //
    // What is left is exact, and asserted as equality rather than as a proportion: all 240.
    const expected = EMPLOYEES.flatMap((employee) =>
      employee.contracts.filter((contract) => contract.primary).map((contract) => contract.id),
    ).map((code) => employmentContractId(code))

    const { rows } = await ownerPool().query<{ with_work: string; with_records: string }>(
      `WITH w AS (
         SELECT DISTINCT employment_contract_id AS c
           FROM rostering_day($1::text[], DATE '2026-08-01', DATE '2026-08-31')
          WHERE day_kind = 'work'
       ), r AS (SELECT DISTINCT employment_contract_id AS c FROM attendance_record)
       SELECT (SELECT count(*)::text FROM w) AS with_work,
              (SELECT count(*)::text FROM w JOIN r USING (c)) AS with_records`,
      [expected],
    )
    const withWork = Number(rows[0]?.with_work)
    expect(withWork, 'the roster gives NO primary contract a work day in the demo month').toBeGreaterThan(
      200,
    )
    expect(
      Number(rows[0]?.with_records),
      'a primary contract with roster work days and no attendance at all',
    ).toBe(withWork)
  })

  it('the seeded month carries the post-R10 shape: a day state, and a real attended day', async () => {
    // PD-673 R10 (3 Oct 2026) RETIRES ONE OF THE TWO SHAPES THIS USED TO ASSERT. It said
    // «the month carries BOTH shapes INV-7 distinguishes: no row, and a recorded zero», and
    // the second shape was a `payable_seconds = 0` record. That record is the typed zero, and
    // a day with no hours is a DAY STATE — absence, leave, rest, holiday, exempt — expressed
    // by the roster and the calendar, never by a record that exists to say nothing. The old
    // «مقترح» arm in `p3/month.ts` was the other producer, and it is gone for the same reason.
    //
    // So the distinction is still asserted, because it is the distinction most likely to be
    // lost — but it is now asserted on the axis the model actually draws: a rostered work day
    // with NO record (a day state) and a rostered work day WITH a real segment-backed record
    // (attendance). A reader that conflates them still fails here, which is the point.
    const { rows } = await ownerPool().query<{ positives: string; timesUnknown: string }>(
      `SELECT count(*) FILTER (WHERE payable_seconds > 0)::text AS positives,
              count(*) FILTER (WHERE times_unknown)::text AS "timesUnknown"
         FROM attendance_record`,
    )
    expect(Number(rows[0]?.positives), 'the month has no attendance at all').toBeGreaterThan(0)
    // The retired STATE, asserted gone rather than merely unused.
    //
    // NOT `payable_seconds = 0`: a zero payable is NOT a typed zero. An out-of-roster record
    // and a day whose payable was raised down to nothing both carry segments and legitimately
    // pay zero, and this seed writes six of those. «No hours and no instants» is what R10
    // retires, and `times_unknown` is the flag for exactly that.
    expect(Number(rows[0]?.timesUnknown), 'a times_unknown day crept back into the seed').toBe(0)

    // And every record the seed writes is segment-backed: a rostered work day either has an
    // effective segment behind it or no record at all. Never an untimed one.
    const { rows: untimed } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM attendance_record ar
        WHERE NOT EXISTS (
          SELECT 1 FROM punch_pair pp
           WHERE pp.employment_contract_id = ar.employment_contract_id
             AND pp.entry_date = ar.entry_date
             AND pp.superseded_by_pair_id IS NULL
             AND pp.held_by_item_id IS NULL)`,
    )
    expect(Number(untimed[0]?.n), 'an attendance record with no effective segment behind it').toBe(0)
  })

  it('the month crosses midnight and a month boundary, and every crossing is on its ENTRY day', async () => {
    // BR-5. `crosses_midnight` is a GENERATED column, so this reads what the database derived
    // rather than what the loader claimed.
    const { rows } = await ownerPool().query<{ crossings: string; month_end: string }>(
      `SELECT count(*) FILTER (WHERE crosses_midnight)::text AS crossings,
              count(*) FILTER (WHERE crosses_midnight AND entry_date = DATE '2026-08-31')::text
                AS month_end
         FROM punch_pair`,
    )
    expect(Number(rows[0]?.crossings), 'a month with no night shift').toBeGreaterThan(0)
    expect(
      Number(rows[0]?.month_end),
      'no 31 Aug → 1 Sep crossing — the month-boundary case is left to chance',
    ).toBeGreaterThan(0)
  })

  it('every seeded review queue item carries the SLA its rule resolved, not a literal', async () => {
    // 0302 says it twice: `due_at`, `escalates_to_role_id` and `blocks_close` are resolved
    // from the `queue_sla` rule at detection. A seed that wrote 48 h as a number would leave
    // A-19 a screen that changes nothing — which is the exact complaint T-7's rail exists to
    // answer (`ReviewQueueKindRailEntry`'s header).
    const { rows } = await ownerPool().query<{ total: string; unresolved: string }>(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE queue_sla_rule_id IS NULL)::text AS unresolved
         FROM review_queue_item`,
    )
    // The floor before the refusal: an EMPTY queue satisfies «none is unresolved» and proves
    // nothing, which is the one shape this file is written to refuse.
    expect(Number(rows[0]?.total), 'no seeded queue items at all').toBeGreaterThan(0)
    expect(Number(rows[0]?.unresolved), 'a seeded queue item with no resolved SLA rule').toBe(0)
  })

  it('the overtime gate is ON for the month the demo has data in, not after it', async () => {
    // PD-125. `ot_authorization_gate_from` is set in step 1 of `seedPhase3()` and the
    // authorisations are seeded in step 9; with the gate after the seeded period, step 1
    // switches off what step 9 demonstrates — every `entry_date` in the database resolves
    // `not_required` with reason `pre_gate_date`, and FR-ATT-6 is inert exactly where somebody
    // would look for it. The invariant, rather than the date: the gate is on or before the
    // first day the demo has records for.
    const { rows } = await ownerPool().query<{ gate: string; first_entry: string }>(
      `SELECT (SELECT ot_authorization_gate_from::text FROM legal_entity WHERE is_default) AS gate,
              (SELECT min(entry_date)::text FROM attendance_record) AS first_entry`,
    )
    const gate = rows[0]?.gate
    const firstEntry = rows[0]?.first_entry
    expect(gate, 'no overtime gate date seeded — FR-ATT-6 has no effective date').toBeTruthy()
    expect(firstEntry).toBeTruthy()
    expect(
      gate! <= firstEntry!,
      `the gate (${gate}) is after the first seeded record (${firstEntry}): the control is off ` +
        'for every day the demo has data',
    ).toBe(true)
  })

  it('every seeded authorisation has its document — INV-21, in the data as well as the schema', async () => {
    const { rows } = await ownerPool().query<{ n: string; orphan: string }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (
                WHERE NOT EXISTS (SELECT 1 FROM stored_object s WHERE s.key = oa.document_key)
              )::text AS orphan
         FROM overtime_authorization oa`,
    )
    expect(Number(rows[0]?.n), 'no seeded authorisations').toBeGreaterThan(0)
    expect(Number(rows[0]?.orphan)).toBe(0)
  })
})
