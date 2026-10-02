import type { ErrorEnvelope, PunchDayEventRow, PunchListResponse, PunchPairRow } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T32 — `GET /api/punches?person=&date=&include_cleaned=` (T-6's whole read; spec §4:450;
 * `punch.ts:482-515` — `listPunchesQuerySchema` and `PunchListResponse` are the contract,
 * «take the shape from the Zod schema, never from §4's prose», PD-159). The orchestrator's
 * falsifier, written FIRST (PD-179; `tasks.md`'s P3-T32 row: «the orchestrator writes the
 * falsifiers FIRST»). Rulings: PD-316 (the guard, the `include_cleaned` preprocessor) and
 * PD-319 (rows, pairs, totals, the unknown/foreign person).
 *
 * ## Where the red comes from
 *
 * `punches.controller.ts`'s header says in words that «`GET /` (a person's own day) … [is] NOT
 * registered here — no spec on this lane's list asserts [it]». `GET /punches/unresolved` IS
 * registered, so the bare path answers Nest's router-miss 404 in the real envelope
 * (`Cannot GET /api/punches?…`). Every assertion below states the FUTURE 200/403/422.
 *
 * ## What this file is really guarding
 *
 *   1. **BR-5 — the ENTRY day, never the punch's own local date** (`punch.ts:478-480`: «a 31-07
 *      17:44 → 01-08 06:00 shift answers on 31 July, and asking for 1 August must not return
 *      half of it»). The predicate is `person_id = $person AND entry_date_provisional = $date`
 *      — 0300's own index `punch_event_person_day (person_id, entry_date_provisional)`
 *      (`0300:195-196`). The 06:00 out-punch of 1 August carries `entry_date_provisional =
 *      2026-07-31` and MUST answer on 31 July and NOT on 1 August (case 3).
 *   2. **`include_cleaned` narrows the rows and never the totals** (PD-319; INV-9's shape). Off
 *      (the default) the rows are the kept punches; on, the evidence trail — the collapsed
 *      duplicate and the discarded noise pair stay visible with their `cleaning_state`
 *      (`punch.ts:486-491`'s own doc; t06.spec.tsx's «the cleaning story»). The totals are the
 *      SAME under both.
 *   3. **`pairs` travels with `rows`** (`punch.ts:496-501`: «which punches DID NOT become a
 *      pair … the one computation this system must never have two implementations of»):
 *      `unpaired` is the count of kept punches no pair names as `in_event_id`/`out_event_id`;
 *      `device_time.seconds` is Σ `duration_seconds` of the day's closed pairs, EXACT
 *      (`punch.ts:507-508`, FR-ATT-14). A PD-12 `manual` pair (no events, PD-135) is a pair of
 *      the day: in `pairs`, in `device_time`, and it changes `unpaired` by nothing (case 8).
 *   4. **A query-string boolean arrives as the STRING `'true'`** (PD-294, PD-316) — the client
 *      (`app/src/api/punches.ts:57`) sends `include_cleaned=true`, and the schema's bare
 *      `z.boolean()` must be preprocessed before the route registers.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A): `person` is a filter on a LIST, so a session in a
 *      second legal entity naming entity 1's person gets an EMPTY 200 with zero totals — never
 *      403, never 404, never a row (PD-319, PD-223's `mismatch` precedent). An unknown person is
 *      the same empty 200.
 *   6. **Permission**: `attendance.punch.manage` (PD-316; `matrix.ts:1265-1269` — «the punch
 *      inspector: raw punches for a person-day and the pairing decisions over them», the code
 *      `punches.controller.ts`'s two sibling routes already carry). Proved by a refusal from an
 *      account holding only `attendance.import.run` AND a success from one holding only the code.
 *
 * ## The day (t06.spec.tsx's header, ناجح's day, built here in `punch_event` rows)
 *
 * Person P, entry date D = 2026-07-31, one device: IN 17:44 (kept), IN 17:45
 * (`collapsed_duplicate` — inside the 3-minute window), OUT 06:00 on 1 August with
 * `entry_date_provisional = D` (kept; the shift's own out), IN 12:00 / OUT 12:03 (both
 * `discarded_noise` — inside the 5-minute window), and one extra kept IN at 20:00 that no pair
 * claims — so `unpaired` is 1, not 0, and an implementation that never computes it is red.
 * One `state_machine` pair over 17:44 → 06:00, `person_id = P`, `entry_date = D`. The 44 160 s
 * is typed by hand from the two wall-clock times (6 h 16 m + 6 h 00 m), exactly as t06's header
 * does — never a `Date` subtraction, never read back from the pair row.
 *
 * Exclusions, each there so one predicate can fail: P's own IN on 1 August (entry date 1 Aug —
 * the `date` predicate); another person Q's IN on D (the `person` predicate); a punch on P's
 * badge on D left UNRESOLVED with `person_id = NULL` (the index's partial condition — a
 * `person_id IS NULL` row is not P's, whatever its badge says; INV-8: evidence is not a
 * verdict, and a punch resolution has not assigned to P does not appear on P's day).
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     `strictObject` (`punch.ts:482`), `person: id`, `date: dateString` (the shared primitive
 *     that refuses `2026-13-45` since P3-T26's edge fix), `include_cleaned` a boolean.
 *   · Row order `punched_at, id`; pair order `in_at, id` — PD-319, `unresolvedPunches`'s own
 *     `ORDER BY pe.punched_at` (`punches.service.ts`).
 *   · `PunchEventRow`'s keys — `punch.ts:417-478`; `PunchPairRow`'s — `punch.ts:760-830`.
 *   · `crosses_midnight` on the pair is GENERATED (`0300:315-321`) — asserted `true` for the
 *     17:44 → 06:00 pair, read from the response, and the fixture cannot write it.
 *   · The seconds: 44 160 (t06.spec.tsx's header); the manual pair's 8 h = 28 800 s
 *     (08:00 → 16:00, typed).
 *
 * ## Boundary (PD-152)
 *
 * `GET /punches/unresolved` (`c9`, `l9`, `tenancy-probe`) and `POST /punches/pair` (`c6`,
 * `tenancy-probe`) are not re-proved here. What cleaning DOES to a punch is
 * `no-silent-cleaning`'s; this file only reads what it did.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

const DAY = '2026-07-31'
const NEXT_DAY = '2026-08-01'
const SERIAL = 'T32-PUNCH-DEV-01'
const BADGE_P = '3201'
const BADGE_Q = '3202'
/** 17:44 → 06:00 next day: 6 h 16 m + 6 h 00 m, typed by hand (t06.spec.tsx's header). */
const REAL_PAIR_SECONDS = 44_160
/** A PD-12 from-to entry 08:00 → 16:00: 8 h, typed by hand. */
const MANUAL_PAIR_SECONDS = 28_800

const IN_REAL = ammanInstant(DAY, '17:44')
const IN_DUPLICATE = ammanInstant(DAY, '17:45')
const OUT_REAL = ammanInstant(NEXT_DAY, '06:00')
const IN_NOISE = ammanInstant(DAY, '12:00')
const OUT_NOISE = ammanInstant(DAY, '12:03')
const IN_STRAY = ammanInstant(DAY, '20:00')
const IN_NEXT_DAY = ammanInstant(NEXT_DAY, '07:00')
const IN_Q = ammanInstant(DAY, '07:10')
const IN_UNRESOLVED = ammanInstant(DAY, '22:30')

const PUNCH_EVENT_KEYS: readonly (keyof PunchDayEventRow)[] = [
  'id',
  'punched_at',
  'legal_entity_id',
  'import_batch_id',
  'source_row_no',
  'device_serial',
  'device_name',
  'raw_badge',
  'punch_state',
  'work_code',
  'work_code_alias',
  'temperature',
  'mask',
  'data_source',
  'person_id',
  'resolution_status',
  'resolution_reason',
  'foreign_evidence',
  'entry_date_provisional',
  'cleaning_state',
  'created_at',
  'paired',
]

const PUNCH_PAIR_KEYS: readonly (keyof PunchPairRow)[] = [
  'id',
  'legal_entity_id',
  'in_event_id',
  'in_event_punched_at',
  'out_event_id',
  'out_event_punched_at',
  'in_at',
  'out_at',
  'entry_date',
  'duration_seconds',
  'crosses_midnight',
  'pairing_method',
  'confidence',
  'person_id',
  'employment_contract_id',
  'import_batch_id',
  'review_item_id',
  'reason_code_id',
  'reason_code',
  'reason_name_ar',
  'note',
  'created_by',
  'created_by_name_ar',
  'created_at',
  // PD-673 WS-E2: the pair's own version, so T-6's replace sends a real expected_version.
  'version',
]

const ZERO_TOTALS: PunchListResponse['totals'] = {
  kept: 0,
  collapsed_duplicate: 0,
  discarded_noise: 0,
  unpaired: 0,
  device_time: { seconds: 0 },
}

const DAY_TOTALS: PunchListResponse['totals'] = {
  kept: 3,
  collapsed_duplicate: 1,
  discarded_noise: 2,
  unpaired: 1,
  device_time: { seconds: REAL_PAIR_SECONDS },
}

type SeededDay = {
  personId: string
  otherPersonId: string
  batchId: string
  pair: PunchPairRow
  /** The db's own `punched_at` rendering, keyed by the instant this file seeded. */
  ids: Map<string, { id: string; punchedAt: string }>
}

/** The SUBJECT: punches with their cleaning states and one pair. Nothing derived. */
async function seedDay(): Promise<SeededDay> {
  const p = await seedPersonFixture({ n: 3201, nameAr: 'ناجح — فاحص البصمات' })
  const q = await seedPersonFixture({ n: 3202, nameAr: 'زميل في اليوم نفسه' })
  const batch = await seedImportBatchFixture({ sourceKind: 'biotime_export' })

  const resolved = (badge: string, personId: string | null) =>
    personId === null
      ? { rawBadge: badge, personId: null, resolutionStatus: 'unresolved' as const }
      : { rawBadge: badge, personId, resolutionStatus: 'resolved' as const, resolutionReason: 'matched_identifier' as const }

  const seeded = await seedPunchEventsFixture(batch.id, [
    { deviceSerial: SERIAL, punchedAt: IN_REAL, punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'kept', ...resolved(BADGE_P, p.id) },
    { deviceSerial: SERIAL, punchedAt: IN_DUPLICATE, punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'collapsed_duplicate', ...resolved(BADGE_P, p.id) },
    { deviceSerial: SERIAL, punchedAt: OUT_REAL, punchState: 'check_out', entryDateProvisional: DAY, cleaningState: 'kept', ...resolved(BADGE_P, p.id) },
    { deviceSerial: SERIAL, punchedAt: IN_NOISE, punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'discarded_noise', ...resolved(BADGE_P, p.id) },
    { deviceSerial: SERIAL, punchedAt: OUT_NOISE, punchState: 'check_out', entryDateProvisional: DAY, cleaningState: 'discarded_noise', ...resolved(BADGE_P, p.id) },
    { deviceSerial: SERIAL, punchedAt: IN_STRAY, punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'kept', ...resolved(BADGE_P, p.id) },
    // Exclusions.
    { deviceSerial: SERIAL, punchedAt: IN_NEXT_DAY, punchState: 'check_in', entryDateProvisional: NEXT_DAY, cleaningState: 'kept', ...resolved(BADGE_P, p.id) },
    { deviceSerial: SERIAL, punchedAt: IN_Q, punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'kept', ...resolved(BADGE_Q, q.id) },
    { deviceSerial: SERIAL, punchedAt: IN_UNRESOLVED, punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'kept', ...resolved(BADGE_P, null) },
  ])
  expect(seeded.inserted, 'the fixture must write all nine punches').toBe(9)

  const ids = new Map<string, { id: string; punchedAt: string }>()
  const instants = [IN_REAL, IN_DUPLICATE, OUT_REAL, IN_NOISE, OUT_NOISE, IN_STRAY, IN_NEXT_DAY, IN_Q, IN_UNRESOLVED]
  seeded.events.forEach((event, index) => ids.set(instants[index] as string, { id: event.id, punchedAt: event.punchedAt }))

  const inEvent = ids.get(IN_REAL)!
  const outEvent = ids.get(OUT_REAL)!
  const pair = await seedPunchPairFixture({
    inEventId: inEvent.id,
    inEventPunchedAt: inEvent.punchedAt,
    outEventId: outEvent.id,
    outEventPunchedAt: outEvent.punchedAt,
    inAt: IN_REAL,
    outAt: OUT_REAL,
    entryDate: DAY,
    personId: p.id,
    importBatchId: batch.id,
  })

  return { personId: p.id, otherPersonId: q.id, batchId: batch.id, pair, ids }
}

function url(params: Record<string, string>): string {
  const search = new URLSearchParams(params)
  return `/api/punches?${search.toString()}`
}

const dayUrl = (personId: string, extra: Record<string, string> = {}) => url({ person: personId, date: DAY, ...extra })

/** Instants compared as instants — AND pinned to the contract's own wire form: ISO-8601 with an
 *  offset or `Z` (`instantString`, `enums.ts:485-490`), so a `punched_at` this route emits can be
 *  posted straight back as `manualPairSchema.out_at` (PD-106). Review B: `timestamptz::text`
 *  under the pool's UTC session is `2026-07-31 14:44:00+00`, which that schema refuses. */
const sameInstant = (actual: string, expected: string) => {
  expect(actual, 'an instant on the wire is ISO-8601 with an offset (instantString)').toMatch(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/,
  )
  expect(Date.parse(actual)).toBe(Date.parse(expected))
}

describe('GET /api/punches?person=&date=&include_cleaned= — P3-T32 (PD-179; punch.ts:482-515; PD-316, PD-319)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the person-day (BR-5, INV-9, punch.ts:496-501)', () => {
    it('answers 200 with the KEPT punches in punched_at order, the one pair, and totals over the whole day', async () => {
      const day = await seedDay()
      const { agent } = await app.asStaff()
      const response = await agent.get(dayUrl(day.personId))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse

      expect(body.rows.map((row) => Date.parse(row.punched_at))).toEqual(
        [IN_REAL, IN_STRAY, OUT_REAL].map((instant) => Date.parse(instant)),
      )
      expect(body.total_row_count).toBe(3)
      expect(body.rows.map((row) => row.paired)).toEqual([true, false, true])
      for (const row of body.rows) {
        expect(Object.keys(row).toSorted()).toEqual([...PUNCH_EVENT_KEYS].toSorted())
        expect(row.person_id).toBe(day.personId)
        expect(row.entry_date_provisional).toBe(DAY)
        expect(row.cleaning_state).toBe('kept')
        expect(row.import_batch_id).toBe(day.batchId)
        expect(typeof row.legal_entity_id).toBe('string')
      }
      // The out-punch of 1 August is on 31 July's day — BR-5, and the whole point of the
      // `entry_date_provisional` predicate over the punch's own local date.
      const outRow = body.rows[2]!
      expect(outRow.punch_state).toBe('check_out')
      expect(outRow.punched_at.startsWith('2026-08-01') || Date.parse(outRow.punched_at) === Date.parse(OUT_REAL)).toBe(true)

      expect(body.pairs).toHaveLength(1)
      const pair = body.pairs[0]!
      expect(Object.keys(pair).toSorted()).toEqual([...PUNCH_PAIR_KEYS].toSorted())
      expect(pair.id).toBe(day.pair.id)
      expect(pair.in_event_id).toBe(day.ids.get(IN_REAL)!.id)
      expect(pair.out_event_id).toBe(day.ids.get(OUT_REAL)!.id)
      sameInstant(pair.in_at, IN_REAL)
      sameInstant(pair.out_at as string, OUT_REAL)
      expect(pair.entry_date).toBe(DAY)
      expect(pair.duration_seconds).toBe(REAL_PAIR_SECONDS)
      expect(pair.crosses_midnight, 'GENERATED by 0300:315-321 from the two instants').toBe(true)
      expect(pair.pairing_method).toBe('state_machine')
      expect(pair.person_id).toBe(day.personId)

      expect(body.totals).toEqual(DAY_TOTALS)
    })

    it('marks an OUT paired from the previous entry day even though that pair is not in this day list', async () => {
      const day = await seedDay()
      const seeded = await seedPunchEventsFixture(day.batchId, [
        { deviceSerial: SERIAL, rawBadge: BADGE_P, punchedAt: ammanInstant(DAY, '21:00'), punchState: 'check_in', entryDateProvisional: DAY, cleaningState: 'kept', personId: day.personId, resolutionStatus: 'resolved', resolutionReason: 'matched_identifier' },
        { deviceSerial: SERIAL, rawBadge: BADGE_P, punchedAt: ammanInstant(NEXT_DAY, '05:00'), punchState: 'check_out', entryDateProvisional: NEXT_DAY, cleaningState: 'kept', personId: day.personId, resolutionStatus: 'resolved', resolutionReason: 'matched_identifier' },
      ])
      const [overnightIn, overnightOut] = seeded.events
      if (!overnightIn || !overnightOut) throw new Error('cross-date pair fixture requires both events')
      const overnightPair = await seedPunchPairFixture({
        inEventId: overnightIn.id,
        inEventPunchedAt: overnightIn.punchedAt,
        outEventId: overnightOut.id,
        outEventPunchedAt: overnightOut.punchedAt,
        inAt: ammanInstant(DAY, '21:00'),
        outAt: ammanInstant(NEXT_DAY, '05:00'),
        entryDate: DAY,
        personId: day.personId,
        importBatchId: day.batchId,
      })

      const { agent } = await app.asStaff()
      const response = await agent.get(url({ person: day.personId, date: NEXT_DAY, include_cleaned: 'true' }))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse
      expect(body.pairs).toEqual([])
      expect(body.rows.find((row) => row.id === overnightOut.id)?.paired).toBe(true)
      expect(body.rows.find((row) => row.id === day.ids.get(IN_NEXT_DAY)!.id)?.paired).toBe(false)
      expect(body.totals.unpaired).toBe(1)

      // A from-to correction supersedes the device pair (0930) but its punches stay claimed:
      // punch_pair_one_per_in/out_event span superseded pairs, so re-offering them could only 422.
      const replacement = await seedPunchPairFixture({
        inAt: ammanInstant(DAY, '21:30'), outAt: ammanInstant(NEXT_DAY, '05:00'),
        entryDate: DAY, personId: day.personId, importBatchId: day.batchId,
      })
      await ownerPool().query('UPDATE punch_pair SET superseded_by_pair_id = $1 WHERE id = $2', [replacement.id, overnightPair.id])
      const afterSupersede = (await agent.get(url({ person: day.personId, date: NEXT_DAY, include_cleaned: 'true' }))).body as PunchListResponse
      expect(afterSupersede.rows.find((row) => row.id === overnightOut.id)?.paired).toBe(true)
      expect(afterSupersede.totals.unpaired).toBe(1)
    })

    it('`?include_cleaned=true` — the STRING (PD-294/PD-316) — shows all six punches with their cleaning_state, and the totals do not move (PD-319)', async () => {
      const day = await seedDay()
      const { agent } = await app.asStaff()
      const response = await agent.get(dayUrl(day.personId, { include_cleaned: 'true' }))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse

      expect(body.rows.map((row) => Date.parse(row.punched_at))).toEqual(
        [IN_NOISE, OUT_NOISE, IN_REAL, IN_DUPLICATE, IN_STRAY, OUT_REAL].map((instant) => Date.parse(instant)),
      )
      expect(body.rows.map((row) => row.cleaning_state)).toEqual([
        'discarded_noise',
        'discarded_noise',
        'kept',
        'collapsed_duplicate',
        'kept',
        'kept',
      ])
      expect(body.total_row_count).toBe(6)
      expect(body.pairs.map((pair) => pair.id)).toEqual([day.pair.id])
      expect(body.totals).toEqual(DAY_TOTALS)

      // `include_cleaned=false`, explicitly, is the default.
      const off = await agent.get(dayUrl(day.personId, { include_cleaned: 'false' }))
      assertSanity(off, [200])
      expect((off.body as PunchListResponse).rows).toHaveLength(3)
      expect((off.body as PunchListResponse).totals).toEqual(DAY_TOTALS)
    })

    it('`?date=2026-08-01` is P\'s NEXT day: the 07:00 in-punch alone — the 06:00 out of that morning belongs to 31 July (BR-5, punch.ts:478-480)', async () => {
      const day = await seedDay()
      const { agent } = await app.asStaff()
      const response = await agent.get(url({ person: day.personId, date: NEXT_DAY, include_cleaned: 'true' }))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse
      expect(body.rows.map((row) => Date.parse(row.punched_at))).toEqual([Date.parse(IN_NEXT_DAY)])
      expect(body.rows[0]!.entry_date_provisional).toBe(NEXT_DAY)
      expect(body.total_row_count).toBe(1)
      expect(body.pairs).toEqual([])
      // One kept in-punch, no pair: unpaired 1, device_time 0.
      expect(body.totals).toEqual({ ...ZERO_TOTALS, kept: 1, unpaired: 1 })
    })

    it('the other person\'s punch and the person_id-less punch on P\'s badge are not on P\'s day (0300:195-196\'s partial index; INV-8)', async () => {
      const day = await seedDay()
      const { agent } = await app.asStaff()
      const response = await agent.get(dayUrl(day.personId, { include_cleaned: 'true' }))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse
      const ids = new Set(body.rows.map((row) => row.id))
      expect(ids.has(day.ids.get(IN_Q)!.id), "Q's punch on the same day and device").toBe(false)
      expect(ids.has(day.ids.get(IN_UNRESOLVED)!.id), "P's badge, but person_id IS NULL").toBe(false)
      expect(body.rows.every((row) => row.person_id === day.personId)).toBe(true)

      // And Q's own day is Q's one punch — the person predicate is a predicate, not a default.
      const other = await agent.get(dayUrl(day.otherPersonId))
      assertSanity(other, [200])
      const otherBody = other.body as PunchListResponse
      expect(otherBody.rows.map((row) => row.id)).toEqual([day.ids.get(IN_Q)!.id])
      expect(otherBody.pairs).toEqual([])
      expect(otherBody.totals).toEqual({ ...ZERO_TOTALS, kept: 1, unpaired: 1 })
    })

    it('a PD-12 `manual` pair (no events, PD-135) on the same person-day is in `pairs` and `device_time`, and leaves `unpaired` alone', async () => {
      const day = await seedDay()
      const manual = await seedPunchPairFixture({
        inAt: ammanInstant(DAY, '08:00'),
        outAt: ammanInstant(DAY, '16:00'),
        entryDate: DAY,
        personId: day.personId,
        pairingMethod: 'manual',
        confidence: 'manual',
      })
      expect(manual.in_event_id).toBeNull()
      const { agent } = await app.asStaff()
      const response = await agent.get(dayUrl(day.personId))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse
      // Pair order: in_at, id — the 08:00 manual pair sorts before the 17:44 machine pair.
      expect(body.pairs.map((pair) => pair.id)).toEqual([manual.id, day.pair.id])
      expect(body.pairs[0]!.pairing_method).toBe('manual')
      expect(body.pairs[0]!.duration_seconds).toBe(MANUAL_PAIR_SECONDS)
      expect(body.rows).toHaveLength(3)
      expect(body.totals).toEqual({
        ...DAY_TOTALS,
        device_time: { seconds: REAL_PAIR_SECONDS + MANUAL_PAIR_SECONDS },
      })
    })

    it('an IN with no OUT is not a pair at all — it stays `unpaired` and waits in the queue, and Σ `device_time` is over COMPLETE pairs (PD-673 R1; punch.ts:507-508)', async () => {
      const day = await seedDay()
      const stray = day.ids.get(IN_STRAY)!
      // PD-673 R1 / WS-B: `punch_pair.out_at` and `duration_seconds` are NOT NULL, so the half
      // interval this case used to plant is no longer representable — and that IS the ruling, not
      // a lost witness. A lone IN is EVIDENCE waiting for a supervisor (R6), never a segment, so
      // the row it produces is the open `unpaired_punch` item `pairing.service.ts:389` raises.
      // That item is what `has_open_evidence` reports on a cell; THIS read never shows it.
      await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: stray.id },
        personId: day.personId,
        importBatchId: day.batchId,
        period: DAY.slice(0, 7),
      })
      const { agent } = await app.asStaff()
      const response = await agent.get(dayUrl(day.personId))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse
      // The queue is not `pairs`: the day's only pair is the complete 17:44 → 06:00 one, because
      // an incomplete interval cannot be stored as a second claim on the 20:00 punch.
      expect(body.pairs.map((pair) => pair.id)).toEqual([day.pair.id])
      // The evidence is worth no hours AND is not hidden: `unpaired` stays 1, and `device_time`
      // is the one complete pair's seconds and nothing else.
      expect(body.totals).toEqual(DAY_TOTALS)
    })
  })

  describe('refusals (strictObject, punch.ts:482; validation.pipe.ts:33)', () => {
    it('missing person, missing date, a non-boolean include_cleaned, a garbage date and an unknown key are 422 ValidationFailed', async () => {
      const day = await seedDay()
      const { agent } = await app.asStaff()
      const bad = [
        url({ date: DAY }),
        url({ person: day.personId }),
        dayUrl(day.personId, { include_cleaned: 'maybe' }),
        url({ person: day.personId, date: '2026-13-45' }),
        dayUrl(day.personId, { period: '2026-07' }),
      ]
      for (const target of bad) {
        const response = await agent.get(target)
        expect(response.status, `${target}: ${response.text}`).toBe(422)
        expect((response.body as ErrorEnvelope).code).toBe('ValidationFailed')
      }
    })

    it('an unknown person is an EMPTY 200 with zero totals — a filter on a list, never 404 (PD-319)', async () => {
      await seedDay()
      const { agent } = await app.asStaff()
      const response = await agent.get(url({ person: 'PRSN-T32-NOBODY', date: DAY }))
      assertSanity(response, [200])
      const body = response.body as PunchListResponse
      expect(body.rows).toEqual([])
      expect(body.pairs).toEqual([])
      expect(body.total_row_count).toBe(0)
      expect(body.totals).toEqual(ZERO_TOTALS)
    })
  })

  describe('tenancy and the guard', () => {
    it('a caller in a SECOND legal entity naming entity 1\'s person gets an EMPTY 200 with zero totals — never 403, never 404, never a row (ORCHESTRATION §2.5 A; PD-319)', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const day = await seedDay()

        // POSITIVE CONTROL FIRST: the owning entity sees the day.
        const own = await app.asStaff()
        const control = await own.agent.get(dayUrl(day.personId, { include_cleaned: 'true' }))
        assertSanity(control, [200])
        expect((control.body as PunchListResponse).rows).toHaveLength(6)
        expect((control.body as PunchListResponse).pairs).toHaveLength(1)

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.get(dayUrl(day.personId, { include_cleaned: 'true' }))
        expect(probe.status, probe.text).toBe(200)
        const body = probe.body as PunchListResponse
        expect(body.rows).toEqual([])
        expect(body.pairs, 'the pairs read is scoped too, not only the punches read').toEqual([])
        expect(body.total_row_count).toBe(0)
        expect(body.totals, 'the totals aggregate is scoped too').toEqual(ZERO_TOTALS)
      } finally {
        await second?.cleanup()
      }
    })

    it('behind attendance.punch.manage (PD-316; matrix.ts:1265-1269) — a session holding only attendance.import.run is 403, one holding only the code is 200', async () => {
      const day = await seedDay()
      const denied = await app.asStaffWith(['attendance.import.run'])
      const refused = await denied.agent.get(dayUrl(day.personId))
      expect(refused.status, refused.text).toBe(403)

      const allowed = await app.asStaffWith(['attendance.punch.manage'])
      const ok = await allowed.agent.get(dayUrl(day.personId))
      expect(ok.status, ok.text).toBe(200)
      expect((ok.body as PunchListResponse).rows).toHaveLength(3)
    })
  })

  it('sanity: the fixture writes the SUBJECT of these tests and none of their OUTCOMES (ORCHESTRATION §2.5 A, «reaches the writer»)', async () => {
    // `kept`/`collapsed_duplicate`/`discarded_noise` are counts the route derives from
    // `cleaning_state`; `unpaired`, `device_time` and `total_row_count` are read-time joins
    // and sums. None may be a stored column on either table.
    const { rows } = await ownerPool().query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_name IN ('punch_event', 'punch_pair')`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of ['kept', 'collapsed_duplicate', 'discarded_noise', 'unpaired', 'device_time', 'total_row_count']) {
      expect(columns.has(derived), `${derived} must be computed, never stored`).toBe(false)
    }
    // And the two the route reads ARE columns — the predicate is real.
    expect(columns.has('entry_date_provisional')).toBe(true)
    expect(columns.has('cleaning_state')).toBe(true)
  })
})
