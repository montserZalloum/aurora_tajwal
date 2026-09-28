import type { Agent } from 'supertest'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import type {
  ManualPairInput,
  ManualPairResult,
  ResolveQueueItemInput,
  ReviewQueueActionResult,
  SecondsObject,
  SuggestQuery,
  SuggestResponse,
} from '@tajwal/contracts'
import { RESOLUTION_KINDS_BY_QUEUE_KIND } from '@tajwal/contracts'
import {
  createPairingService,
  createQueueService,
  createSuggestService,
} from '../../../src/operations/attendance/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { fixtureId, seedReasonCode } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRuleLayer,
  seedCorpusPunchesFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { TRANSACTION_JULY, ammanInstant, punchesOf } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case C6** — «علي ابو شوشة: In-no-Out credited 12 h on day 1, credited 0 on day 30 —
 * same state, opposite outcomes» (`docs/requirements.md:500`, Group C; echoed at `:376`'s
 * §8 error-handling row — «one-sided days once produced opposite outcomes for identical
 * states»). `gate.md:20`'s row, verbatim: «an in-with-no-out on day 1 and on day 30 both
 * produce an `unpaired_punch` item with the roster's suggested out-time; neither is
 * credited 12 h nor 0 h automatically». `gate.md` §2a carries no correction for this row —
 * checked against the current tree, not assumed.
 *
 * `spec.md:275` is the rule this file exists to pin down: «an in-with-no-out is **always**
 * an `unpaired_punch` item with the roster's expected out-time as the suggested repair, and
 * the supervisor's repair is a `manual` pair with a reason code». Neither half is optional
 * and neither is automatic — the defect was never that nobody built a repair path, it was
 * that two identical situations got two different UNREVIEWED answers.
 *
 * ## Which real evidence this file uses, and why it is not Ali Abu Shosheh's own three rows
 *
 * `spec.md:275` and `packages/contracts/src/attendance/punch.ts:807-810` both name Ali Abu
 * Shosheh (`biotime_id` 24) as the motivating defect, and PD-134 (`DECISIONS.md:317`) cites
 * three of HIS rows — 356, 384, 409 — as punches the OLD, single-slot pairing machine
 * silently drops. Tracing his real 62 July punches through §2.6's CORRECTED
 * oldest-pending-in-≤20h algorithm (`spec.md:280-297`) end to end, by hand, against
 * `punchesOf('24')`: none of those three rows survives to the end of his stream as pending
 * residue. Each has a later check-out within 20 h of a NEWER check-in of his — row 409
 * (2026-07-01) is displaced by his 2026-07-02 05:38 check-in before that day's 19:02
 * check-out arrives, for instance — so the corrected machine classifies all three as
 * `stray_in`, the DIFFERENT thing PD-134 warns not to conflate with `unpaired_punch`
 * residue. His three rows are real, and real orphan-ins besides (his month contributes to
 * the corpus's audited `TRANSACTION_JULY.expected.oldest_plausible.orphan_in = 12`, asserted
 * below) — they are simply not the ones that reach the end of a stream unpaired.
 *
 * Of the corpus's real twelve, ten land on 2026-08-01 — the file's own last date, where
 * nothing later ever arrives to plausibly close them — and the remaining two are single
 * instances belonging to two OTHER men, one of whom (`biotime_id` 50, «Mohammed Baery
 * محمد عمر البياري») is `c5-24h-loops.spec.ts`'s own named witness under PD-136
 * (`DECISIONS.md:319`) and is left to that file under PD-152's boundary below. No single
 * real person in this corpus has residue on two well-separated days, so this file is built
 * on the two that ARE genuinely different in every way that could matter and belong to
 * nobody else's brief: `biotime_id` 44 («Oday Al Shwabkh», row 937, 2026-07-25 17:10) and
 * `biotime_id` 19 («Fadi Sheabat», row 318, 2026-08-01 17:43) — a different person, a
 * different calendar month, a different row position in the file (937 vs 318 — the earlier
 * row is the LATER date), and a different time of day. Both are verified below, directly
 * against `punchesOf()`, to be the chronologically LAST punch either man has in the whole
 * real export — which is what makes each one unclosable under EITHER pairing rule without
 * this file needing to re-simulate the 20-hour window itself. The database columns keep
 * their fictional names regardless (`seedPersonFixture`'s house rule, `p3/index.ts:1148-
 * 1152`'s doc comment on `seedCorpusIdentitiesFixture`) — the real names above are this comment's,
 * never a seeded row's.
 *
 * ## The three things that must never happen, and where the roster's answer comes from
 *
 * `spec.md:355`'s `suggest(contract, date)` is the WRONG mechanism to reach for here — that
 * is §2.10's «المقترح», a full-day fill for a BLANK day with no evidence at all, and
 * `punch.ts:838`'s own warning is explicit: writing a repair as `'suggested'` "would put an
 * automated fill and a supervisor's deliberate act under one name, which is the C6 confusion
 * again." An in-with-no-out already has a punch: what the roster owes it is a SUGGESTED
 * OUT-TIME on the queue item, not a suggested full day. That time comes from phase 2's own
 * shift window (`shift_type.window_end`, `0200_rostering.sql:110`) for the `pattern_day`
 * covering that contract on that date — landed, real schema, queried directly below rather
 * than guessed at, because `review_queue_item.evidence` (`0302_review_queue.sql:63`) is
 * deliberately untyped per kind (`queue.ts:227-241`) and no packages/contracts field name
 * exists yet for "the suggested out-time" to assert against by name (R-24: the contract
 * wins over the prose, and here the contract has not been written yet either).
 *
 * PD-137 (`DECISIONS.md:325`) does not put this file on `seedRosterCoverFixture`'s mandatory
 * list — its eight are `c5`, `c7`, `c8`, `inv-07`, `inv-09-grid-totals`,
 * `grace-vs-discretion`, `person-day-alerts`, `out-of-roster` — but the paragraph above is
 * why this file needs the cover anyway: without it `pattern_day`/`shift_type` have no row to
 * answer the suggested-out-time query with, and the two witnesses' otherwise-identical
 * outcomes would differ for a reason that has nothing to do with pairing.
 *
 * ## Boundaries (PD-152, `DECISIONS.md:350`)
 *
 * `inv-18.spec.ts` owns `unknown_badge` / `ambiguous_badge` — the queue kinds for a PUNCH
 * NOBODY CAN NAME. This file's subject is `unpaired_punch`, a different kind, for a person
 * already resolved (both witnesses' punches are seeded pre-resolved, `resolutionStatus:
 * 'resolved'`, so identity resolution — P3-T07's OTHER factory, `ResolutionService` — is
 * never exercised here). `c5-24h-loops.spec.ts` owns `over_20h_span`, `over_24h_person_day`
 * and the person-day sums; this file does not re-derive them and does not use its witness.
 *
 * ## The harness (PD-147, `DECISIONS.md:345`)
 *
 * `c1`, `c3`, `no-silent-cleaning`, `pairing-rate`, `c5` and `c6` are named together as
 * files that must use ONE `it()` per expensive, multi-assertion setup, because
 * `setup.ts`'s `truncateAll()` runs in a `beforeEach` — before the FIRST `it()`, not before
 * the file — so a `beforeAll` seed is gone by the second test. The big `it()` below seeds
 * two real people, two months of roster cover and 56 real corpus punch rows once, and every
 * assertion about that world lives inside it.
 *
 * ## Where the red comes from
 *
 * `createPairingService()` throws `owedBy('PairingService', 'P3-T07')`
 * (`cleaning.factories.ts:14-16`) the instant it is called — before the batch is even read.
 * `createQueueService()` throws `owedBy('QueueService', 'P3-T09')` (`queues.factories.ts:12-
 * 14`). `createSuggestService()` throws `owedBy('SuggestService', 'P3-T11')`
 * (`grid.factories.ts:14-16`). `POST /api/punches/pair` 404s in the real error envelope:
 * `attendance-import.module.ts` registers `controllers: []` (P3-T05 owes the controller).
 * Every assertion below is written against the response each of those will give once its
 * task lands, never against today's throw or today's 404 — the four owed calls ARE this
 * file's sanctioned red, and nothing here asserts `.toThrow()` or `.toBe(404)` as the
 * behaviour under test.
 */

const WITNESS_A_BADGE = '44'
const WITNESS_A_ROW = 937
const WITNESS_A_DATE = '2026-07-25'
const WITNESS_A_TIME = '17:10'

const WITNESS_B_BADGE = '19'
const WITNESS_B_ROW = 318
const WITNESS_B_DATE = '2026-08-01'
const WITNESS_B_TIME = '17:43'

/** The `dailyId` shift that `COVER_SHIFT_BY_HOURS` (`p2/index.ts:701-705`) maps `hours: 12`
 *  to — `06:00`–`18:00`, `p2/index.ts:347` — chosen deliberately so the roster's own nominal
 *  length is literally the client's «12 h» from the case narrative, not merely a number
 *  this file invented to match it. */
const ROSTER_HOURS = 12
const ROSTER_WINDOW_END = '18:00:00'

let orgSeq = 3644

/** A fresh disambiguator per call, so the several `it()`s below — each starting from a
 *  truncated database (PD-147) — never collide on a fixture id a previous `it()` already
 *  used in the same file. */
function nextOrgN(): number {
  orgSeq += 1
  return orgSeq
}

/** One person and one contract, on the org's own site and open department, keyed on `n` so
 *  two witnesses in one `it()` never collide. The name is fixture-fictional throughout —
 *  never the corpus's real name — matching `seedCorpusIdentitiesFixture`'s own house rule
 *  (`p3/index.ts:1148-1152`), even though this file bypasses that helper (§2.4 resolution is
 *  out of scope here; both witnesses arrive pre-resolved). */
async function seedWitness(
  n: number,
  siteId: string,
  departmentId: string,
  jobTitleId: string,
  badge: string,
): Promise<{ personId: string; contractId: string }> {
  const person = await seedPersonFixture({ n, nameAr: `موظف نظام البصمة ${badge}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId,
    departmentId,
    jobTitleId,
    gradeId: null,
    isPrimary: true,
  })
  return { personId: person.id, contractId: contract.id }
}

/** Phase 2's own answer, read directly rather than guessed at (see the header's «where the
 *  roster's answer comes from»): the shift window covering this contract on this date, via
 *  `pattern_assignment` (`0200_rostering.sql:359-373`) → `pattern_day` (`:271-287`) →
 *  `shift_type` (`:102-131`). `null` when no segment covers the date — the same "no row"
 *  `rostering_day()` itself would report as `source = 'none'`. */
async function rosterWindowEndOf(
  contractId: string,
  date: string,
): Promise<{ windowEnd: string; crossesMidnight: boolean } | null> {
  const { rows } = await ownerPool().query<{ window_end: string; crosses_midnight: boolean }>(
    `SELECT st.window_end::text AS window_end, st.crosses_midnight
       FROM pattern_assignment pa
       JOIN pattern_day pd
         ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = $2::date
       JOIN shift_type st ON st.id = pd.shift_type_id
      WHERE pa.employment_contract_id = $1
        AND $2::date >= pa.valid_from
        AND ($2::date < pa.valid_to OR pa.valid_to IS NULL)`,
    [contractId, date],
  )
  const row = rows[0]
  return row ? { windowEnd: row.window_end, crossesMidnight: row.crosses_midnight } : null
}

type UnpairedPunchItemRow = {
  subject: string
  kind: string
  blocks_close: boolean
  escalates_to_role_id: string | null
  due_at: string | null
  detected_at: string
  evidence: Record<string, unknown>
}

/** The fields that must be IDENTICAL between the two witnesses' items — `due_after_hours`
 *  derived rather than the absolute `due_at`, because the two absolute due dates legitimately
 *  differ (one month apart) even though the RULE producing them (`queue_sla`, PD-122) is the
 *  same one for both. `kind` is deliberately NOT projected here: the SQL that produces
 *  `itemRows` already fixes it to `'unpaired_punch'` in its `WHERE` clause (below), so
 *  comparing it back to itself would be a tautology, not a check. */
function normalizeUnpairedPunchItem(row: UnpairedPunchItemRow) {
  return {
    blocks_close: row.blocks_close,
    escalates_to_role_id: row.escalates_to_role_id,
    due_after_hours: row.due_at
      ? Math.round((new Date(row.due_at).getTime() - new Date(row.detected_at).getTime()) / 3_600_000)
      : null,
  }
}

/** The one `punch_event` this file cares about, read back by its own natural key
 *  (`device_serial, raw_badge, punched_at, punch_state` — `0300:192-193`) rather than
 *  trusted from the seeder's own return value, which is keyed on natural key too but is
 *  worth re-deriving independently here since this id is what every later query keys on. */
async function punchEventIdOf(rawBadge: string, instant: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM punch_event WHERE raw_badge = $1 AND punched_at = $2::timestamptz`,
    [rawBadge, instant],
  )
  const id = rows[0]?.id
  if (!id) {
    throw new Error(`punchEventIdOf: no punch_event for badge ${rawBadge} at ${instant} — fixture bug`)
  }
  return id
}

describe('C6 — an in-with-no-out is always an unpaired_punch item, never credited 12 h nor 0 h, never dropped (requirements.md:500)', () => {
  describe('the corpus itself, before any service runs (CONVENTIONS §5 — verified facts, never literals this file invented)', () => {
    it('the corpus\'s own audited residue is 12 orphan-in punches (TRANSACTION_JULY.expected.oldest_plausible), the figure the header\'s hand trace checks against', () => {
      expect(TRANSACTION_JULY.expected.oldest_plausible.orphan_in).toBe(12)
    })

    it('each witness\'s in-punch is the LAST event, chronologically, in that man\'s entire real July stream — unclosable under either pairing rule by construction, not by this file\'s own guess about the 20-hour window', () => {
      const streamA = punchesOf(WITNESS_A_BADGE)
      const streamB = punchesOf(WITNESS_B_BADGE)
      expect(streamA.at(-1)).toMatchObject({ row: WITNESS_A_ROW, date: WITNESS_A_DATE, time: WITNESS_A_TIME, punch_state: 'Check In' })
      expect(streamB.at(-1)).toMatchObject({ row: WITNESS_B_ROW, date: WITNESS_B_DATE, time: WITNESS_B_TIME, punch_state: 'Check In' })
      // 29 + 27 — the big it() below's `seeded.inserted` check compares against
      // `rows.length` at runtime, which would pass even if both men's streams shrank by the
      // same amount; stating the corpus's own scale here as a fact makes THAT number, not
      // just its internal consistency, something this file actually pins.
      expect(streamA.length + streamB.length, 'badge 44\'s 29 rows + badge 19\'s 27 rows — TRANSACTION_JULY, not a runtime coincidence').toBe(56)
    })
  })

  describe('day 25 of July and day 1 of August — one it() for the whole world (PD-147/R-21)', () => {
    it('PairingService turns both into field-for-field IDENTICAL unpaired_punch items — never 12 h, never 0 h, never dropped (RED — P3-T07 owes PairingService)', async () => {
      const orgN = nextOrgN()
      const org = await seedOrgFixture({ n: orgN })
      const catalogue = await seedLookupsFixture({ commercialContractId: org.commercialContractId })

      const witnessA = await seedWitness(orgN, org.siteId, org.openDepartmentId, catalogue.jobTitleIds[0], WITNESS_A_BADGE)
      const witnessB = await seedWitness(orgN + 1, org.siteId, org.openDepartmentId, catalogue.jobTitleIds[0], WITNESS_B_BADGE)

      // The SAME 12 h roster policy for both contracts, across BOTH real months their target
      // dates fall in — `seedRosterCoverFixture` scopes a cover to exactly one calendar month,
      // half-open (`[period-01, next month-01)`, `p2/index.ts:746`), and witness B's date is
      // in August while witness A's is in July.
      await seedRosterCoverFixture({
        contractIds: [witnessA.contractId, witnessB.contractId],
        period: '2026-07',
        hours: ROSTER_HOURS,
        restWeekdays: [],
        siteId: org.siteId,
      })
      await seedRosterCoverFixture({
        contractIds: [witnessA.contractId, witnessB.contractId],
        period: '2026-08',
        hours: ROSTER_HOURS,
        restWeekdays: [],
        siteId: org.siteId,
      })

      // GREEN, TODAY: the roster's own answer is already real and already identical for both
      // dates — phase 2 shipped this. The «12 h» the client's own defect names is this
      // shift's nominal length (06:00–18:00, `p2/index.ts:347`), read here rather than
      // asserted as a bare literal.
      const windowA = await rosterWindowEndOf(witnessA.contractId, WITNESS_A_DATE)
      const windowB = await rosterWindowEndOf(witnessB.contractId, WITNESS_B_DATE)
      expect(windowA, 'no roster cover reached witness A\'s date — the fixture above, not this file\'s query, would be wrong').toEqual({
        windowEnd: ROSTER_WINDOW_END,
        crossesMidnight: false,
      })
      expect(windowB, 'the SAME shift, a different calendar month — the roster\'s policy does not care which').toEqual(windowA)

      // The real corpus rows — each witness's WHOLE real July stream (29 + 27 = 56 rows),
      // never an isolated single punch this file constructed to make the case easy.
      const rows = [...punchesOf(WITNESS_A_BADGE), ...punchesOf(WITNESS_B_BADGE)]
      const seeded = await seedCorpusPunchesFixture(rows, {
        siteId: org.siteId,
        // Pre-resolved (§2.4 is out of scope — see the header's boundary). Neither man's
        // badge collides with the other's, so this mapping is unambiguous by construction.
        personBy: (biotimeId) => (biotimeId === WITNESS_A_BADGE ? witnessA.personId : witnessB.personId),
      })
      expect(seeded.inserted, 'both men\'s streams are internally distinct — no natural-key collision expected here').toBe(rows.length)
      expect(seeded.alreadyPresent).toBe(0)

      const punchEventIdA = await punchEventIdOf(WITNESS_A_BADGE, ammanInstant(WITNESS_A_DATE, WITNESS_A_TIME))
      const punchEventIdB = await punchEventIdOf(WITNESS_B_BADGE, ammanInstant(WITNESS_B_DATE, WITNESS_B_TIME))

      // THE RED. `createPairingService()` throws `owedBy('PairingService', 'P3-T07')` before
      // the batch is even read (`cleaning.factories.ts:14-16`). Everything below is written
      // against the pairing run P3-T07 will perform over this exact world, never against
      // today's throw.
      const pairing = createPairingService()
      const summary = await pairing.pair(seeded.importBatchId, 'oldest_plausible')

      // ── Never reached today. The day P3-T07 lands, the assertions below are what this
      // file actually checks — not a status code, not a caught exception.

      // THE SERVICE'S OWN ANSWER, not thrown away. `PairingService` has exactly one method
      // (`index.ts:324-326`) and writing `attendance_record` belongs to a DIFFERENT service
      // (`AttributionService`, `records.factories.ts:6-8`, `owedBy(..., 'P3-T08')`) that this
      // `it()` never calls — so an empty `attendance_record` table below is true for every
      // possible `PairingService`, including one that silently closes the orphan. The
      // assertion that actually distinguishes "never 12 h" from "not yet attributed" is the
      // run's OWN count of what it queued, and whether it invented a `punch_pair` at all: a
      // pair closing either witness at the roster's 18:00 IS how 12 h gets credited, and
      // `punch_pair` is the one table a pairing run would have to write to do it.
      expect(
        summary.unpaired_punches_queued,
        'both witnesses\' in-with-no-out punches must be counted among this run\'s queued residue',
      ).toBeGreaterThanOrEqual(2)
      const { rows: inventedPairs } = await ownerPool().query(
        'SELECT id FROM punch_pair WHERE in_event_id IN ($1, $2)',
        [punchEventIdA, punchEventIdB],
      )
      expect(
        inventedPairs,
        'neither witness\'s in-punch may be closed into a punch_pair — that is the vector by which 12 h gets silently credited',
      ).toHaveLength(0)

      const { rows: itemRows } = await ownerPool().query<UnpairedPunchItemRow>(
        `SELECT subject_ref ->> 'punch_event_id' AS subject, kind, blocks_close,
                escalates_to_role_id, due_at::text AS due_at, detected_at::text AS detected_at,
                evidence
           FROM review_queue_item
          WHERE kind = 'unpaired_punch'
            AND subject_ref ->> 'punch_event_id' IN ($1, $2)`,
        [punchEventIdA, punchEventIdB],
      )
      const itemA = itemRows.find((row) => row.subject === punchEventIdA)
      const itemB = itemRows.find((row) => row.subject === punchEventIdB)
      expect(itemA, 'day A\'s in-with-no-out did not become an unpaired_punch item').toBeDefined()
      expect(itemB, 'day B\'s in-with-no-out did not become an unpaired_punch item').toBeDefined()

      // THE CORE OF C6 — asserted as an EQUALITY between the two outcomes, never as each side
      // checked against the same literal twice: a future implementation that computes both
      // wrong THE SAME WAY would still pass a same-literal test, and only this comparison
      // says the two may never diverge. `due_after_hours` is derived rather than compared as
      // an absolute `due_at`, because the two ABSOLUTE due dates legitimately differ (one
      // month apart) even though the RULE producing them (`queue_sla`, PD-122) is identical.
      expect(normalizeUnpairedPunchItem(itemA!)).toEqual(normalizeUnpairedPunchItem(itemB!))

      // «with the roster's suggested out-time» (`gate.md:20`) — the field name is not typed
      // in the contract yet (R-24, see the header), so this file cannot assert a guessed key
      // by name. What it CAN assert, without guessing a name, is the two things gate.md's row
      // actually claims: the two days' evidence must have the SAME SHAPE (a key present on
      // one day and silently missing on the other is exactly the divergence this file
      // exists to forbid), and both must actually carry the roster's own proven answer —
      // `ROSTER_WINDOW_END`, proved real and IDENTICAL for both dates above via
      // `rosterWindowEndOf` (not a bare '18:00' literal invented here).
      expect(
        Object.keys(itemA!.evidence).toSorted(),
        'the two days\' evidence must offer the SAME shape — this is the divergence the whole file exists to catch',
      ).toEqual(Object.keys(itemB!.evidence).toSorted())
      const rosterOutTimePrefix = ROSTER_WINDOW_END.slice(0, 5) // 'HH:MM', robust to whether
      // evidence stores a bare time or a full timestamptz string built from it
      expect(
        JSON.stringify(itemA!.evidence),
        `day A's evidence must carry the roster's own suggested out-time (${ROSTER_WINDOW_END})`,
      ).toContain(rosterOutTimePrefix)
      expect(
        JSON.stringify(itemB!.evidence),
        `day B's evidence must carry the roster's own suggested out-time (${ROSTER_WINDOW_END})`,
      ).toContain(rosterOutTimePrefix)

      // THE THREE THINGS THAT MUST NEVER HAPPEN — for BOTH days, each its own assertion.
      for (const [label, contractId, date] of [
        ['day A (2026-07-25)', witnessA.contractId, WITNESS_A_DATE],
        ['day B (2026-08-01)', witnessB.contractId, WITNESS_B_DATE],
      ] as const) {
        const { rows: recordRows } = await ownerPool().query(
          `SELECT payable_seconds FROM attendance_record
            WHERE employment_contract_id = $1 AND entry_date = $2::date`,
          [contractId, date],
        )
        // SECONDARY control, not the proof: an orphan punch is never attributed (§2.7
        // attributes PAIRS; `AttributionService` — the ONLY writer of `attendance_record`,
        // `records.factories.ts:6-8`, `owedBy(..., 'P3-T08')` — is never called in this
        // `it()`), so this table being empty is expected for every implementation of
        // `PairingService`, including a wrong one. The PRIMARY proof that neither 12 h nor 0 h
        // was silently applied is the `punch_pair`/`unpaired_punches_queued` check above,
        // which fails for a `PairingService` that closes the orphan even before
        // `AttributionService` exists to write the record.
        expect(
          recordRows,
          `${label}: attendance_record must stay absent — not a row worth the roster's 12 h and not a row worth 0 h (INV-7's blank ≠ 0)`,
        ).toHaveLength(0)
      }
      const { rows: stillA } = await ownerPool().query<{ cleaning_state: string }>(
        'SELECT cleaning_state FROM punch_event WHERE id = $1',
        [punchEventIdA],
      )
      const { rows: stillB } = await ownerPool().query<{ cleaning_state: string }>(
        'SELECT cleaning_state FROM punch_event WHERE id = $1',
        [punchEventIdB],
      )
      // Row COUNT alone cannot fail here: a discarded punch keeps its row too
      // (`CLEANING_STATES`, `enums.ts:87`; `enums.ts:269`'s own comment on `'discarded'` —
      // «the row survives with a cleaning_state»). The VALUE must stay `'kept'` — orphan
      // residue is QUEUED, never marked noise (`spec.md:270`) — or an implementation that
      // calls this stray noise would pass a row-count check while committing exactly the
      // drop this file exists to forbid.
      expect(stillA[0]?.cleaning_state, 'day A\'s punch must stay kept — queued, never marked noise (spec.md:270)').toBe('kept')
      expect(stillB[0]?.cleaning_state, 'day B\'s punch must stay kept — queued, never marked noise (spec.md:270)').toBe('kept')

      // `spec.md:275`: «a test asserts no punch leaves `kept` without one» — a claim about
      // `cleaning_action`, not about `punch_event.cleaning_state` alone. `action = 'queued'`
      // is the exact value `spec.md:270`'s own table names for the orphan-residue row.
      const { rows: actionsA } = await ownerPool().query<{ action: string }>(
        'SELECT action FROM cleaning_action WHERE $1 = ANY(punch_event_ids)',
        [punchEventIdA],
      )
      const { rows: actionsB } = await ownerPool().query<{ action: string }>(
        'SELECT action FROM cleaning_action WHERE $1 = ANY(punch_event_ids)',
        [punchEventIdB],
      )
      expect(
        actionsA.map((row) => row.action),
        'day A\'s punch must be itemised as queued — kept with no explaining row is silent (spec.md:275)',
      ).toContain('queued')
      expect(
        actionsB.map((row) => row.action),
        'day B\'s punch must be itemised as queued — kept with no explaining row is silent (spec.md:275)',
      ).toContain('queued')
    })
  })

  describe('the roster\'s answer is a SUGGESTION carried on the queue item, never an automatic fill (§2.10 boundary, spec.md:353-355, punch.ts:838)', () => {
    it('SuggestService still names the day UNFILLED after the punch lands — the 12 h roster answer is offered, never applied to the record (RED — P3-T11 owes SuggestService)', async () => {
      const orgN = nextOrgN()
      const org = await seedOrgFixture({ n: orgN })
      const catalogue = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const witness = await seedWitness(orgN, org.siteId, org.openDepartmentId, catalogue.jobTitleIds[0], WITNESS_A_BADGE)
      await seedRosterCoverFixture({
        contractIds: [witness.contractId],
        period: '2026-07',
        hours: ROSTER_HOURS,
        restWeekdays: [],
        siteId: org.siteId,
      })

      const target = punchesOf(WITNESS_A_BADGE).find((p) => p.row === WITNESS_A_ROW)
      if (!target) throw new Error('fixture bug: witness A\'s target row is missing from the corpus')
      await seedCorpusPunchesFixture([target], { siteId: org.siteId, personBy: () => witness.personId })

      const legalEntityId = await defaultLegalEntityId()
      const ctx: ScopeContext = {
        principal: {
          userAccountId: fixtureId('ACCTC6SG', 1),
          realm: 'staff',
          roles: ['hr_officer'],
          // The real code T03a landed for the grid/suggest surface (matrix.ts:282-294) —
          // unused by the throw below, but not invented either.
          permissions: ['attendance.attendance_record.read'],
          legalEntityId,
        },
        scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
        asOf: WITNESS_A_DATE,
      }
      const query: SuggestQuery = { department: org.openDepartmentId, date: WITNESS_A_DATE, contract: witness.contractId }

      // THE RED. `createSuggestService()` throws `owedBy('SuggestService', 'P3-T11')`
      // (`grid.factories.ts:14-16`).
      const suggest = createSuggestService()
      const response: SuggestResponse = await suggest.suggest(ctx, query)

      // Never reached today: the roster's own 12 h answer, present and unapplied.
      const row = response.rows.find((r) => r.employment_contract_id === witness.contractId)
      const twelveHours: SecondsObject = { seconds: ROSTER_HOURS * 3600 }
      expect(row?.suggested_seconds, 'a 12 h shift must suggest 12, not 8 (spec.md:355)').toEqual(twelveHours)
      expect(row?.kind).toBe('عمل')
      expect(row?.record_id, 'the punch landing must not silently create a record the fill would then skip (grid.ts:641)').toBeNull()

      // §2.10's own first sentence: «it writes nothing». Calling `suggest()` must not itself
      // create the record it is offering to fill.
      const { rows: recordRows } = await ownerPool().query(
        'SELECT 1 FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
        [witness.contractId, WITNESS_A_DATE],
      )
      expect(recordRows, 'suggest() must write nothing (grid.ts:595)').toHaveLength(0)
    })
  })

  describe('the supervisor\'s repair is a deliberate manual_pair with a reason code — never inferred (PD-135, punch.ts:806-838)', () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it('POST /api/punches/pair 404s today in the real error envelope; tomorrow it accepts a typed out_at with a mandatory reason_code_id and writes pairing_method = manual_pair (RED — P3-T05 owes the route)', async () => {
      const orgN = nextOrgN()
      const org = await seedOrgFixture({ n: orgN })
      const catalogue = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const witness = await seedWitness(orgN, org.siteId, org.openDepartmentId, catalogue.jobTitleIds[0], WITNESS_A_BADGE)
      await seedRosterCoverFixture({
        contractIds: [witness.contractId],
        period: '2026-07',
        hours: ROSTER_HOURS,
        restWeekdays: [],
        siteId: org.siteId,
      })
      const target = punchesOf(WITNESS_A_BADGE).find((p) => p.row === WITNESS_A_ROW)
      if (!target) throw new Error('fixture bug: witness A\'s target row is missing from the corpus')
      await seedCorpusPunchesFixture([target], { siteId: org.siteId, personBy: () => witness.personId })
      const inEventId = await punchEventIdOf(WITNESS_A_BADGE, ammanInstant(WITNESS_A_DATE, WITNESS_A_TIME))
      const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'C6_REPAIR' })
      // The open `unpaired_punch` ticket `PairingService` would have raised for this very
      // punch — seeded here under PD-166's second finding, because the LAST assertion of this
      // test (`resolved_review_item_id` is not null, «the unpaired_punch item this repair
      // closed») had nothing in the world to close: without this row a CORRECT endpoint
      // returns null and the test fails on its own last line the day the route ships. The
      // shape is byte-identical to the next `it()`'s at :637 — `SUBJECT_REF_KEYS.unpaired_punch`
      // is exactly `{punch_event_id}`, and an extra key is a different `subject_key`.
      const unpairedQueueItem = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: inEventId },
      })

      agent = (await app.asStaff()).agent

      // «the commoner case in the corpus (148 unpaired of 1,560) has no out punch at all, so
      // `out_at` closes the pair with a typed time instead» (punch.ts:815-817) — the roster's
      // own 18:00 window end, from the SAME `rosterWindowEndOf` this file already proved
      // real above, offered here as the supervisor's typed repair rather than invented.
      const body: ManualPairInput = {
        in_event_id: inEventId,
        out_at: ammanInstant(WITNESS_A_DATE, '18:00'),
        reason_code_id: reasonCodeId,
        note: null,
      }
      const response = await agent.post('/api/punches/pair').send(body)

      // Sanity: never a permission failure wearing 404's clothes (PD-164 — `asStaff()`
      // already grants every code in `matrix.ts`, `support/app.ts:9,153`).
      expect(response.status, 'not a permission failure wearing 404\'s clothes (PD-164)').not.toBe(403)
      // GUARDED ON `!== 200` (PD-166). This block asserts the ERROR envelope, so it holds only
      // while the answer IS an error. Unguarded — as it was until PD-166 — it fails on the
      // envelope line the day P3-T05 registers the route and answers `ManualPairResult`, which
      // is the inverting red the «only assertion pinning today's exact status» comment below
      // promises this file does not contain. The guard is `assertSanity`'s (`l9:212`).
      if (response.status !== 200) {
        const envelope = response.body as {
          code: string
          message_ar: string
          message_en: string
          details: Record<string, unknown>
          trace_id: string
        }
        expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
        expect(typeof envelope.code, 'the code is a string, never a bare HTTP number').toBe('string')
        expect(envelope.trace_id, 'a failure with no trace id cannot be looked up later').toBeTruthy()
      }

      // THE RED, PINNED. `attendance-import.module.ts` registers `controllers: []` — no
      // controller exists to answer this POST with anything but the framework's own 404 in
      // the envelope above. This is the only assertion pinning today's exact status, so it is
      // the only one expected to flip from red to green — never to a different red.
      expect(
        response.status,
        `C6 (gate.md:20) — got ${response.status} (${response.text}), red until P3-T05 registers POST /api/punches/pair`,
      ).toBe(200)

      // Never reached today.
      const result = response.body as ManualPairResult
      expect(result.pair.pairing_method, 'a typed OUT beside one device IN is manual_completion').toBe('manual_completion')
      expect(result.pair.reason_code_id, 'mandatory — §5.8, punch.ts:812').toBe(reasonCodeId)
      expect(result.cleaning_action.rule).toBe('manual_completion')
      expect(result.cleaning_action.action).toBe('paired')
      expect(result.resolved_review_item_ids, 'the unpaired_punch item this repair closed').toContain(unpairedQueueItem.id)
    })
  })

  describe('clearing the ticket is QueueService\'s job — never automatic, and never a rewrite of the evidence (PD-135, queue.ts:387,417-419)', () => {
    it('QueueService.resolve() is what would move an open unpaired_punch item to resolved once the repair lands, naming the pair it points at (RED — P3-T09 owes QueueService)', async () => {
      const orgN = nextOrgN()
      const org = await seedOrgFixture({ n: orgN })
      const catalogue = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const witness = await seedWitness(orgN, org.siteId, org.openDepartmentId, catalogue.jobTitleIds[0], WITNESS_A_BADGE)
      await seedRosterCoverFixture({
        contractIds: [witness.contractId],
        period: '2026-07',
        hours: ROSTER_HOURS,
        restWeekdays: [],
        siteId: org.siteId,
      })
      const target = punchesOf(WITNESS_A_BADGE).find((p) => p.row === WITNESS_A_ROW)
      if (!target) throw new Error('fixture bug: witness A\'s target row is missing from the corpus')
      await seedCorpusPunchesFixture([target], { siteId: org.siteId, personBy: () => witness.personId })
      const inEventId = await punchEventIdOf(WITNESS_A_BADGE, ammanInstant(WITNESS_A_DATE, WITNESS_A_TIME))

      await seedAttendanceRuleLayer()
      // The ticket exactly as PairingService would have raised it — left OPEN (the default):
      // «clearing» is the verb this test is about, and constructing an already-resolved row
      // would test the fixture's own literal rather than the action that is supposed to
      // produce it (inv-18.spec.ts:515-517's own comment makes the same point).
      const item = await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: inEventId },
      })
      // The pair the supervisor's repair (the previous `it()`) would have created — seeded
      // directly here because this file's subject is the CLEARING action, not the repair.
      const pair = await seedPunchPairFixture({
        inEventId,
        inEventPunchedAt: ammanInstant(WITNESS_A_DATE, WITNESS_A_TIME),
        inAt: ammanInstant(WITNESS_A_DATE, WITNESS_A_TIME),
        outAt: ammanInstant(WITNESS_A_DATE, '18:00'),
        entryDate: WITNESS_A_DATE,
        personId: witness.personId,
        employmentContractId: witness.contractId,
        pairingMethod: 'manual_completion',
      })

      expect(RESOLUTION_KINDS_BY_QUEUE_KIND.unpaired_punch, 'the two admissible resolutions for this kind (enums.ts:303)').toEqual(['paired', 'discarded'])

      const writeCtx: WriteContext = {
        actorId: fixtureId('USERC6QS', 1),
        actorRole: 'super_admin',
        realm: 'staff',
        requestId: fixtureId('REQC6QS', 1),
      }
      const input: ResolveQueueItemInput = {
        resolution_kind: 'paired',
        resolution_ref: { punch_pair_id: pair.id },
      }

      // THE RED. `createQueueService()` throws `owedBy('QueueService', 'P3-T09')` before
      // `.resolve()` is ever reached (`queues.factories.ts:12-14`).
      const queue = createQueueService()
      const result: ReviewQueueActionResult = await queue.resolve(item.id, input, writeCtx)

      // Never reached today — the ticket moves, the evidence (the punch itself) does not.
      expect(result.item.status).toBe('resolved')
      expect(result.item.resolution_kind).toBe('paired')
      const { rows: punchRows } = await ownerPool().query<{ cleaning_state: string }>(
        'SELECT cleaning_state FROM punch_event WHERE id = $1',
        [inEventId],
      )
      expect(punchRows[0]?.cleaning_state, 'resolving the ticket must not rewrite the punch (0300 grant, app-role UPDATE only)').toBe('kept')
    })
  })
})
