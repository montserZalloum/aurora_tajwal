import { Hours } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createAlertsService } from '../../../src/operations/attendance/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md:57` — «two contracts 8 h + 9 h on one day → `over_16h_person_day`; 12 h + 13 h →
 * `over_24h_person_day` critical; no row-level alert fires on either 8 h row.»
 *
 * ## What this file is really guarding
 *
 * `spec.md:349-351` (§2.9, `FR-ATT-9`) computes both kinds on `Σ payable_seconds` **over all
 * contracts and statements of the person on `entry_date`** — never on the row —
 * `packages/contracts/src/attendance/record.ts:740-751`'s own words: «عتويل works 16-hour days
 * on one contract and never trips a row-level check; the man who appears on two Cementra
 * statements for the same Tuesday does, and only a sum across contracts can see him.» An 8 h
 * row and a 9 h row are each entirely ordinary — neither is anomalous; the SUM is. A system
 * that fired a row-level alert on either row would cry wolf on two innocent rows while the
 * real finding — one man on two payrolls for seventeen hours — has no home. So every `it()`
 * below asserts the POSITIVE (the alert exists, on the day, naming BOTH contributing records)
 * and the NEGATIVE (the same call raised no separate finding per row) as separate `expect`s,
 * never folding the two into one assertion that could pass by accident.
 *
 * **The two thresholds are different KINDS**, not one alert at two severities read from a
 * number: 8 h + 9 h = 17 h crosses `over_16h_person_day` and not `over_24h_person_day`; 12 h +
 * 13 h = 25 h crosses both. **The 16 h kind ALSO fires once the same day is over 24 h: the two
 * kinds are INDEPENDENT, not a ladder. Ruled by the orchestrator as PD-165 on the evidence this
 * file assembled** — the lane left it open, and was right to, because nothing it could read had
 * ruled it and inventing a suppression rule in a spec file is how a rule comes to exist that
 * nobody decided. The evidence below is what decided it. `spec.md:351` states the two
 * thresholds as TWO
 * INDEPENDENT predicates, semicolon-joined (`> 16 h` → `over_16h_person_day` (alert, never
 * block); `> 24 h` → `over_24h_person_day` (hard flag, `severity = critical`)) — both true at
 * 25 h, neither reading the other. `0302_review_queue.sql:133-135`'s
 * `review_queue_item_one_open_per_subject` index is keyed on `(kind, subject_key)`, never on
 * `subject_key` alone, and `queue.ts:187-188` gives BOTH person-day kinds the identical subject
 * `{person_id, entry_date}` — the schema was deliberately built so two DIFFERENT kinds on the
 * SAME day can both be open at once. Nothing in `gate.md`, `DECISIONS.md` PD-128..PD-164, PRD
 * §5.3.5 or the handoff rules multiplicity either way, and `c5-24h-loops.spec.ts:449-458`
 * (landed) never has to answer it — its three >24 h person-days (`DECISIONS.md:319`, PD-136)
 * each have exactly ONE contributing record, so it asserts `.find(over_24h_person_day)` and
 * stops, checking neither the array length nor the 16 h kind's presence or absence — it does
 * not have to, and PD-165 leaves it correct as written.
 *
 * **So test 2 below asserts BOTH kinds fire at 25 h**, each exactly once for the day. The third
 * strand of the ruling is the one the schema cannot show: the two carry different information
 * to different people. «Never block» tells the month it may close; `critical` tells a supervisor
 * to look today. Suppressing the first because the second fired would delete the fact that the
 * day also crossed sixteen hours — the threshold the CLIENT's own reality (عتويل's 16 h days,
 * `spec.md:351`) is measured against. A ladder would be defensible as a UI choice, one badge per
 * day showing the worst; that is a rendering decision for T-7, not a detector one. The detector
 * records both facts and the screen may show one.
 *
 * ## Golden numbers, and where they come from
 *
 * 8, 9, 12, 13, 16 and 24 are `gate.md:57`'s own hour counts, never invented and never the
 * corpus's (CONVENTIONS §5 governs corpus numbers; this file's are the GATE ROW's, converted
 * to seconds through `Hours.fromDecimalHours` rather than by hand — 8 h → 28,800 s, 9 h →
 * 32,400 s, sum 61,200 s (17 h); 12 h → 43,200 s, 13 h → 46,800 s, sum 90,000 s (25 h); 16 h →
 * 57,600 s, 24 h → 86,400 s. Durations are integer seconds everywhere else in this file too
 * (CONVENTIONS §3) — `Hours` exists only to get from the gate row's hours to those seconds.
 *
 * ## Binding rulings
 *
 * **PD-137/R-6 (`DECISIONS.md:325`), MANDATORY here — it names this file.**
 * `0301:289-297`'s AFTER INSERT/UPDATE statement trigger sets `out_of_roster` from
 * `rostering_day()` for every row a statement writes, and `record.ts:633-653`'s
 * `PayableOutOfRosterGate` — PD-137 (`DECISIONS.md:325`) cites this type at `record.ts:547-
 * 566`, which has since moved; the current location is reported here rather than the stale
 * one silently reused — withholds the WHOLE day's payable seconds for an unaccepted
 * out-of-roster record. A fixture with no roster cover therefore sums 0 + 0 and NO ALERT EVER
 * FIRES — the file would pass vacuously against an implementation with no detector at all.
 * `seedAttendanceRecordFixture` RETURNS `outOfRoster` precisely so a caller asserts it rather
 * than assumes it; both records below are asserted FALSE before one second of their sum is
 * trusted.
 *
 * **PD-152/R-40 (`DECISIONS.md:350`) — two boundaries.**
 *   · This file READS `blocks_close` and never re-proves `queue-sla-per-kind.spec.ts` (landed),
 *     which owns the per-kind table for all queue kinds
 *     (`queue-sla-per-kind.spec.ts:74-84`) and already shows neither person-day kind is in
 *     `QUEUE_KINDS_BLOCKING_CLOSE` (`queue_sla.ts`): neither person-day kind is one of the
 *     close blockers.
 *   · **"critical" is the alert's SEVERITY, never its effect on closing a month.**
 *     `record.ts:767-772` — moved from PD-152's own citation of `record.ts:666-671`, reported
 *     here rather than silently reused — defaults BOTH person-day kinds' `blocks_close` to
 *     `false`; asserting `true` for the 24 h flag contradicts the contract.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `c5-24h-loops.spec.ts:148-151` (landed) already states the split both ways: it owns the
 * CORPUS-backed `over_24h_person_day` instances (أيمن دويرج's three real >24 h days); this file
 * owns the SYNTHETIC 8 h+9 h / 12 h+13 h cases `gate.md:57` names, and reads `blocks_close` off
 * the same rule layer that file seeds, never re-deriving the per-kind table itself.
 * `attribution-chain.spec.ts:92-97` (landed) draws the other line: `spec.md:351`'s
 * `attribution_ambiguous` concurrency finding and `AlertsService.geographic()`
 * (`geographic-implausibility.spec.ts`, this wave, unwritten) are a DIFFERENT method on a
 * DIFFERENT question — same-instant overlap at two sites, never a day-sum. Nothing below calls
 * `.geographic()`, and no `over_20h_span` (a PER-PAIR kind, `spec.md:351`) is asserted or
 * constructed here — this file seeds no `punch_pair` at all. `roster-day-grain.spec.ts`
 * (landed) owns the walk `seedRosterCoverFixture` composes; this file only reads its
 * `outOfRoster` output as a precondition, never re-proving how it was computed.
 *
 * ## Where the red comes from
 *
 * `createAlertsService()` (`records.factories.ts:14-16`) throws
 * `owedBy('AlertsService', 'P3-T08')` (`not-implemented.ts:11-13`, «`${service}` is not
 * implemented yet — `${task}` owes it») the INSTANT it is called — before `.personDay()` is
 * ever reached. Every `expect` above that call in each `it()` below runs today, for real,
 * against real seeded rows, and is GREEN; every line after it documents the FUTURE correct
 * return value and is red only because of that one throw, never a `toThrow()` or a status
 * code (the trap that caught three of wave 1's four lanes and would invert the day P3-T08
 * ships). `AlertsService` has no HTTP surface in `spec.md` §4 — it is declared in the barrel
 * only because a named spec would fail to compile without it (`index.ts:90-96`) — so this file
 * makes no HTTP request and needs no `createTestApp()`; the `/api`-prefix rule (PD-159,
 * CONVENTIONS §4) accordingly does not arise here.
 *
 * ## The harness
 *
 * `api/test/setup.ts`'s `beforeEach` (verified current at `setup.ts:128-130`) truncates every
 * business table before EACH test (PD-147). `legal_entity` survives (`setup.ts:57`, PD-148),
 * but nothing here reads `ot_authorization_gate_from` or `sync_staleness_window_days`, so
 * `withAttendanceSettings` is not needed. Neither `it()` imports a heavy corpus (R-21's
 * one-`it()`-per-import exception names `c1`, `c3`, `no-silent-cleaning`, `pairing-rate`,
 * `c5`, `c6` — not this file), so each rebuilds its own small world. Each `it()` calls
 * `seedAttendanceRuleLayer()` (`p3/index.ts:332`) as its own first line — `resolveQueueSlaForFixture`'s
 * own comment (`p3/attendance-records.ts:938-940`) names `person-day-alerts` by name among the
 * specs that must do this before asserting a RESOLVED SLA, or the assertion is against the
 * template's bare defaults rather than against a rule anybody activated.
 */

const PERIOD = '2026-08'

type TwoContractWorld = {
  personId: string
  departmentId: string
  contractAId: string
  contractBId: string
}

/** FAL-3 (PD-196): `period` and `legal_entity_id`, off `review_queue_item` by id — the same
 *  plain read-back `attribution-chain.spec.ts`'s own `queueItemById` uses. */
async function queueItemPeriodAndEntity(
  id: string,
): Promise<{ period: string | null; legal_entity_id: string } | undefined> {
  const { rows } = await ownerPool().query<{ period: string | null; legal_entity_id: string }>(
    'SELECT period, legal_entity_id FROM review_queue_item WHERE id = $1',
    [id],
  )
  return rows[0]
}

/**
 * One person, two contracts, one roster covering both for `PERIOD` — the shared skeleton both
 * scenarios below build on. A plain function rather than a `beforeEach`: the two scenarios
 * need two different entry dates and record sizes, and nothing here is a heavy corpus import
 * (R-21 does not apply), so there is nothing a shared hook would save beyond a few lines.
 *
 * `hours: 8` is the ROSTER's nominal shift length — what makes the day a `work` day at all —
 * and is independent of the `deviceSeconds`/`payableSeconds` each scenario records; a roster
 * cover proves a day is worked, never how many hours were actually punched (`p2/index.ts:797`'s
 * own doc comment).
 *
 * The two contracts differ by JOB TITLE, same site and department — «two Cementra statements
 * for the same Tuesday» is exactly `employment_contract_no_same_post_overlap`'s (`0103:178-
 * 183`) own worked example: it excludes on `(person_id, site_id, department_id, job_title_id,
 * date range)`, and `LookupsFixture.jobTitleIds`' own doc comment (`p1/index.ts:446-448`) names
 * this precise case — «A2's عتويل holds two live contracts at ONE site ... so they must differ
 * by title». Same site, same department, different title is what makes two contracts legal at
 * all here.
 */
async function seedTwoContractWorld(): Promise<TwoContractWorld> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture()
  const contractA = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
  })
  await seedRosterCoverFixture({
    contractIds: [contractA.id, contractB.id],
    period: PERIOD,
    hours: 8,
  })
  return {
    personId: person.id,
    departmentId: org.openDepartmentId,
    contractAId: contractA.id,
    contractBId: contractB.id,
  }
}

describe('person-day-alerts.spec.ts — the alert belongs to the day, never to either row', () => {
  describe('§2.9 (FR-ATT-9): Σ payable_seconds across every contract, on the entry day, not the row', () => {
    it('8 h + 9 h on one day cross ONLY the 16 h line — one alert naming both records, no separate finding per row', async () => {
      await seedAttendanceRuleLayer()
      const world = await seedTwoContractWorld()
      const ENTRY_DATE = '2026-08-10'

      const eight = Hours.fromDecimalHours('8')
      const nine = Hours.fromDecimalHours('9')

      // ONE PERSON, TWO CONTRACTS, ONE DAY — so the two records are SEGMENTS OF A SEQUENCE,
      // not two independent windows, and they must not overlap.
      //
      // Post-cut-over this is no longer a detail the fixture can paper over. `1151`'s
      // `punch_pair_effective_segments_do_not_overlap` refuses two effective segments that
      // cover the same minutes of the same person's day, and both records here belong to ONE
      // person. Naming the lengths alone gave both the same derived window (the fixture ends
      // every day at 20:00), which is exactly an overlap. The windows are now stated: 04:00
      // then 12:00, contiguous, 8 h then 9 h — which is the `over_16h_person_day` case the
      // whole file exists to test, so the fix and the intent are the same thing.
      const recordA = await seedAttendanceRecordFixture({
        employmentContractId: world.contractAId,
        departmentId: world.departmentId,
        entryDate: ENTRY_DATE,
        segments: [
          { inAt: ammanInstant(ENTRY_DATE, '04:00'), outAt: ammanInstant(ENTRY_DATE, '12:00') },
        ],
        deviceSeconds: eight.seconds,
        payableSeconds: eight.seconds,
      })
      const recordB = await seedAttendanceRecordFixture({
        employmentContractId: world.contractBId,
        departmentId: world.departmentId,
        entryDate: ENTRY_DATE,
        segments: [
          { inAt: ammanInstant(ENTRY_DATE, '12:00'), outAt: ammanInstant(ENTRY_DATE, '21:00') },
        ],
        deviceSeconds: nine.seconds,
        payableSeconds: nine.seconds,
      })

      // PD-137/R-6 — the precondition this whole file exists to keep out of the way. Without
      // roster cover both records would land `out_of_roster = true` and their payable seconds
      // would be withheld to 0 (PayableOutOfRosterGate); a 0 + 0 sum raises no alert against an
      // implementation with no detector at all. Asserted FALSE on both records before the sum
      // below is trusted for one second.
      expect(recordA.outOfRoster, 'record A fell out of roster — the sum below would be vacuous').toBe(
        false,
      )
      expect(recordB.outOfRoster, 'record B fell out of roster — the sum below would be vacuous').toBe(
        false,
      )
      // Closing the loop on what the row actually holds, not just what the INSERT was handed
      // (`seedAttendanceRecordFixture` reads `payable_seconds` back off the row — doc comment
      // at `attendance-records.ts:124`, the read-back itself at `:498-500`).
      expect(recordA.payableSeconds).toBe(eight.seconds)
      expect(recordB.payableSeconds).toBe(nine.seconds)

      const total = Hours.sum([eight, nine])

      // WHERE THE RED COMES FROM (see the file header): createAlertsService() throws the
      // instant it is called. Everything above this line is real, seeded, and GREEN today;
      // everything below documents the FUTURE correct return value.
      const alertsService = createAlertsService()
      const alerts = await alertsService.personDay(world.personId, ENTRY_DATE, await defaultLegalEntityId())

      const alert = alerts.find((candidate) => candidate.kind === 'over_16h_person_day')
      expect(alert, 'no over_16h_person_day alert for a 17 h day').toBeDefined()
      if (!alert) throw new Error('unreachable — asserted defined above')

      // POSITIVE — the alert belongs to the DAY, and names both contributing records.
      expect(alert.person_id).toBe(world.personId)
      expect(alert.entry_date).toBe(ENTRY_DATE)
      expect(alert.total_seconds).toEqual(total.toJSON())
      expect(alert.threshold_seconds).toEqual(Hours.fromDecimalHours('16').toJSON())
      expect(alert.severity, '16 h is an alert, never the critical flag — PRD §5.3.5').not.toBe(
        'critical',
      )
      // PD-152: never re-proving queue-sla-per-kind.spec.ts's per-kind table, only reading
      // what it already establishes for this one kind.
      expect(alert.blocks_close).toBe(false)
      expect(alert.review_queue_item_id, 'a queue item was raised beside the flag').not.toBeNull()
      expect(
        alert.contributions.map((c) => c.attendance_record_id).toSorted(),
        'BOTH the 8 h and the 9 h row are named — neither is the whole story alone',
      ).toEqual([recordA.id, recordB.id].toSorted())

      // A current quantity must replace the classifier-era alias on the same open item.
      await ownerPool().query(`UPDATE review_queue_item SET evidence = evidence || '{"total_actual_seconds":900}'::jsonb WHERE id = $1`, [alert.review_queue_item_id])
      const repeated = await alertsService.personDay(world.personId, ENTRY_DATE, await defaultLegalEntityId())
      expect(repeated[0]!.review_queue_item_id).toBe(alert.review_queue_item_id)
      const stored = (await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [alert.review_queue_item_id])).rows[0].evidence
      expect(stored).toMatchObject({ total_payable_seconds: total.seconds, total_actual_seconds: total.seconds })

      // NEGATIVE — the two rows did NOT each raise their own finding: the call answers with
      // exactly the one day-level alert, and 17 h has not crossed the 24 h line.
      expect(
        alerts.some((candidate) => candidate.kind === 'over_24h_person_day'),
        '17 h is over 16, never over 24',
      ).toBe(false)
      expect(alerts, 'no alert per row — one alert for the day').toHaveLength(1)

      // FAL-3 (PD-196): every kind sets period from the entry date and legal_entity_id
      // explicitly — pairing.service.ts:274-275, 287-288, 302-303's own precedent. `period`
      // is the falsifier: 0302:36-37's column DEFAULT has no opinion about it. `legal_entity_id`
      // DEFAULTS to default_legal_entity_id() (0302:36-37), and this fixture runs in that same
      // entity, so a writer binding NOTHING would also pass this line — kept as a schema-shape
      // control only; a foreign-entity write (tenancy-probe.spec.ts) is what actually falsifies
      // an explicit bind.
      if (!alert.review_queue_item_id) throw new Error('unreachable — asserted non-null above')
      const item = await queueItemPeriodAndEntity(alert.review_queue_item_id)
      if (!item) throw new Error('personDay() must write the review_queue_item itself')
      expect(item.period, 'PD-196 — period = entry_date.slice(0, 7)').toBe(ENTRY_DATE.slice(0, 7))
      expect(
        item.legal_entity_id,
        'PD-196 — a schema-default control only (see the comment above); not a falsifier on its own',
      ).toBe(await defaultLegalEntityId())
    })

    it('12 h + 13 h cross the 24 h line too — the critical flag names both records and is not duplicated per row (whether a 16 h alert also co-exists is left open, see the header)', async () => {
      await seedAttendanceRuleLayer()
      const world = await seedTwoContractWorld()
      const ENTRY_DATE = '2026-08-17'

      const twelve = Hours.fromDecimalHours('12')
      const thirteen = Hours.fromDecimalHours('13')

      const recordA = await seedAttendanceRecordFixture({
        employmentContractId: world.contractAId,
        departmentId: world.departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: twelve.seconds,
        payableSeconds: twelve.seconds,
      })
      const recordB = await seedAttendanceRecordFixture({
        employmentContractId: world.contractBId,
        departmentId: world.departmentId,
        entryDate: ENTRY_DATE,
        deviceSeconds: thirteen.seconds,
        payableSeconds: thirteen.seconds,
      })

      expect(recordA.outOfRoster, 'record A fell out of roster — the sum below would be vacuous').toBe(
        false,
      )
      expect(recordB.outOfRoster, 'record B fell out of roster — the sum below would be vacuous').toBe(
        false,
      )
      // Closing the loop on what the row actually holds, not just what the INSERT was handed
      // (`seedAttendanceRecordFixture` reads `payable_seconds` back off the row — doc comment
      // at `attendance-records.ts:124`, the read-back itself at `:498-500`).
      expect(recordA.payableSeconds).toBe(twelve.seconds)
      expect(recordB.payableSeconds).toBe(thirteen.seconds)

      const total = Hours.sum([twelve, thirteen])

      const alertsService = createAlertsService()
      const alerts = await alertsService.personDay(world.personId, ENTRY_DATE, await defaultLegalEntityId())

      const alert = alerts.find((candidate) => candidate.kind === 'over_24h_person_day')
      expect(alert, 'no over_24h_person_day alert for a 25 h day').toBeDefined()
      if (!alert) throw new Error('unreachable — asserted defined above')

      // POSITIVE — the alert belongs to the DAY, and names both contributing records.
      expect(alert.person_id).toBe(world.personId)
      expect(alert.entry_date).toBe(ENTRY_DATE)
      expect(alert.total_seconds).toEqual(total.toJSON())
      expect(alert.threshold_seconds).toEqual(Hours.fromDecimalHours('24').toJSON())
      // "critical" per gate.md:57 and spec.md:351 (`severity = critical`), and record.ts:750
      // supplies the literal value; PRD §5.3.5 (PRD.md:1443) calls this a "hard flag" and never
      // uses the word "critical" itself, so the message names the sources that actually carry
      // the value rather than the one that only carries the concept.
      expect(alert.severity, 'gate.md:57, spec.md:351 and record.ts:750 name this "critical"').toBe(
        'critical',
      )
      // PD-152 — "critical" is a severity, never a closing effect; both person-day kinds
      // default `blocks_close` to false (record.ts:767-772).
      expect(alert.blocks_close, 'critical is a severity, not a closing effect (PD-152)').toBe(
        false,
      )
      expect(alert.review_queue_item_id, 'a queue item was raised beside the flag').not.toBeNull()
      expect(
        alert.contributions.map((c) => c.attendance_record_id).toSorted(),
        'BOTH the 12 h and the 13 h row are named — neither is the whole story alone',
      ).toEqual([recordA.id, recordB.id].toSorted())

      // The 24 h alert is not duplicated per contributing row — one alert for the day, not
      // one per record.
      expect(
        alerts.filter((candidate) => candidate.kind === 'over_24h_person_day'),
        'exactly one over_24h_person_day alert for the day, not one per contributing row',
      ).toHaveLength(1)

      // AND THE 16 h ALERT FIRES TOO — the two kinds are INDEPENDENT, not a ladder (PD-165).
      //
      // This lane left the question open and was right to: nothing it could read RULED it,
      // and inventing a suppression rule in a spec file is how a rule comes to exist that
      // nobody decided. It is ruled here, by the orchestrator, on three pieces of evidence
      // that all point one way:
      //
      //   1. `spec.md:351` states them as two predicates joined by a semicolon, with
      //      DIFFERENT consequences — «`> 16 h` → `over_16h_person_day` (alert, never
      //      block); `> 24 h` → `over_24h_person_day` (hard flag, `severity = critical`)».
      //      Neither sentence mentions the other.
      //   2. `0302:133-135`'s `review_queue_item_one_open_per_subject` is UNIQUE on
      //      `(kind, subject_key)` — not on `subject_key` alone. The schema was built so
      //      that two kinds CAN be open on one subject; a suppression rule would make that
      //      widening pointless for the one pair of kinds that shares a subject key.
      //   3. They carry different information to different people. «Never block» tells the
      //      month it may close; `critical` tells a supervisor to look today. Suppressing
      //      the first because the second fired would delete the fact that the day also
      //      crossed sixteen hours, which is the threshold the CLIENT's own reality
      //      (عتويل's 16 h days) is measured against.
      //
      // A ladder would be defensible as a UI choice — one badge per day, the worst one —
      // but that is a rendering decision for T-7, not a detector one. The detector records
      // both facts; the screen may show one.
      expect(
        alerts.filter((candidate) => candidate.kind === 'over_16h_person_day'),
        'the 16 h threshold is also crossed and is also recorded — the kinds are independent (PD-165)',
      ).toHaveLength(1)

      // FAL-3 (PD-196): every kind sets period from the entry date and legal_entity_id
      // explicitly — pairing.service.ts:274-275, 287-288, 302-303's own precedent. `period`
      // is the falsifier: 0302:36-37's column DEFAULT has no opinion about it. `legal_entity_id`
      // DEFAULTS to default_legal_entity_id() (0302:36-37), and this fixture runs in that same
      // entity, so a writer binding NOTHING would also pass this line — kept as a schema-shape
      // control only; a foreign-entity write (tenancy-probe.spec.ts) is what actually falsifies
      // an explicit bind.
      if (!alert.review_queue_item_id) throw new Error('unreachable — asserted non-null above')
      const item = await queueItemPeriodAndEntity(alert.review_queue_item_id)
      if (!item) throw new Error('personDay() must write the review_queue_item itself')
      expect(item.period, 'PD-196 — period = entry_date.slice(0, 7)').toBe(ENTRY_DATE.slice(0, 7))
      expect(
        item.legal_entity_id,
        'PD-196 — a schema-default control only (see the comment above); not a falsifier on its own',
      ).toBe(await defaultLegalEntityId())
    })
  })
})
