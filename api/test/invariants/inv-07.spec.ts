import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createGridService } from '../../src/operations/attendance/index.js'
import { seedContractFixture, type ContractFixture } from '../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  type AttendanceRecordFixture,
} from '../fixtures/p3/attendance-records.js'
import { tadamonSiteCell } from '../fixtures/corpus/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * INV-7 — «no record = no row; blank is not zero».
 *
 * ## PD-673 R10 — WHAT THIS FILE USED TO MEAN, AND WHAT IT MEANS NOW
 *
 * `gate.md:40` and `PRD.md:932` are quoted verbatim below, and both describe a world with a
 * **stored zero**: «a recorded zero is a row with `payable_seconds = 0`» and «`0` = a
 * recorded zero-hour day». That row existed — an hours-only `attendance_record` with
 * `device_seconds = 0`.
 *
 * **R10 retires it, and the reason is R1.** A row with no segment behind it is refused at
 * COMMIT by `attendance_record_has_effective_segment` once the WS-F cut-over date is set, so
 * the four row-reading predicates this file polices still exist and still work — but the
 * THIRD state they were told about can no longer be written. The three meanings of
 * `payable_seconds = 0` survive; the *zero-length* one becomes a **reduced day**: a day that
 * was worked, with real segments, whose payable an adjustment brought to zero.
 *
 * So the first half of INV-7 is now carried by the day STATE (absence, leave, rest, public
 * holiday, and R13's fixed-pay exempt contract) rather than by a numeric column, and this
 * file's job is unchanged: a day that was on the roster and produced no money is NOT the same
 * as a day with no record, and the grid must still render the two differently.
 *
 * Every `deviceSeconds: 0` below was a stored zero and is now a reduced day. That is a change
 * of the SPEC's business surface, not of its intent, and it is called out here because a
 * reader diffing this file against `gate.md` deserves to know why the two no longer match.
 *
 * `gate.md:40`, verbatim: "no record = no row; a recorded zero is a row with
 * `payable_seconds = 0`; the grid renders blank vs `0` distinctly; a count predicate over
 * `entry_date` existence ignores the numeric value." `PRD.md:932` (`PRD-INV-7`): "`NULL` = no
 * record; `0` = a recorded zero-hour day; count predicates read the record's existence and
 * its `day_kind`, never its numeric value." Read the whole of `gate.md` §2a before trusting
 * either sentence — this row is not among the nineteen it corrects, and it is not among the
 * five P3-T01 rows or the four P3-T04 rows before it either. It stands as written.
 *
 * ## What this file resolves, and why it is hard (PD-153, the corrected form of ledger R-41)
 *
 * `gate.md:40` names only ONE half of INV-7's fourth clause — "a count predicate … ignores
 * the numeric value." The schema actually carries FOUR such predicates, and they split into
 * two families that a careless reading collapses into one:
 *
 *   ROWS (a recorded zero COUNTS — the family `gate.md:40` names):
 *     · `PersonMonthTotals.recorded_days`      — `record.ts:853`, "days with a record at all"
 *     · `PersonDayTotal.record_count`          — `record.ts:900`
 *
 *   PRESENCE (a recorded zero does NOT count — the family `gate.md:40` never mentions):
 *     · `GridColumnTotal.headcount`            — `grid.ts:376`, whose own comment at
 *       `grid.ts:368-370` says outright: "a recorded zero IS NOT A HEAD, which is the second
 *       half of INV-7"
 *     · `PersonDayTotal.claimant_contract_count` — `record.ts:899`, "never counts a recorded
 *       zero"
 *
 * Below, every one of the four is exercised and LABELLED as one or the other. That is the
 * whole of what "this file resolves the ambiguity" means in practice: two SQL predicates,
 * `count(*)` and `count(*) FILTER (WHERE payable_seconds <> 0)`, run over the same rows and
 * shown to disagree on purpose.
 *
 * LINE-NUMBER NOTE (the brief asked for this to be checked, not trusted). The ledger and
 * PD-153/R-41 cite `record.ts:751` for `recorded_days`, `record.ts:797-799` for
 * `record_count`/`claimant_contract_count`, and `record.ts:547-566` for the out-of-roster
 * gate. As of this commit those are `record.ts:853`, `record.ts:899-900` and `record.ts:
 * 636-653` respectively — a drift of roughly +90 to +102 lines, almost certainly from the
 * rule-template widening (P3-T04) landing between when the ledger read the file and now. The
 * SQL migration citations below (`0301:32-120`, `0301:217-300`, `0301:340-384`) were checked
 * the same way and had NOT moved. Every citation in this file is against the tree as it
 * stands today, not as the ledger read it.
 *
 * ## `payable_seconds = 0` has three meanings, and this file's zero must be the first
 *
 * The seed already builds two of the three and LABELS both "the recorded zero" —
 * `api/db/seed/p3/month.ts:175` (`مقترح`: "the roster's own number, nothing captured yet …
 * a RECORDED zero") and `api/db/seed/p3/month.ts:811` (`آلي`, out-of-roster: "the 'recorded
 * zero' half of PRD-INV-7's pair"). Neither is the case this file is FOR:
 *
 *   1. A RECORDED zero — captured, on a roster-covered work day, nothing withheld. This is
 *      the deliberate subject of the four-counter assertions below (`recordedZero`, P2).
 *   2. An UNACCEPTED OUT-OF-ROSTER day — evidence captured (`device_seconds > 0`), but
 *      `record.ts:636-638`'s `PayableOutOfRosterGate` withholds it because nobody has
 *      accepted the day (`out_of_roster && accepted_by === null`). `payable_seconds = 0`
 *      here is a WITHHOLDING, not an absence of anything to withhold (`outOfRosterZero`, P3).
 *   3. A `مقترح` row — the roster's own suggestion, nothing captured at all
 *      (`device_seconds = 0` too), kept for the diff and the corner mark
 *      (`suggested`, P4).
 *
 * Building (1) without ruling out (2) is the trap RULING R-6/PD-137 exists for: a record
 * seeded with no roster cover lands `out_of_roster = true` from `0301:289-297`'s AFTER
 * INSERT STATEMENT trigger, and a correct payable layer then withholds the WHOLE day — so a
 * "recorded zero" built carelessly is actually case (2), and every assertion below would
 * pass vacuously against a payable layer that always zeroes an unrostered day.
 * `seedRosterCoverFixture` (`api/test/fixtures/p2/index.ts:797`) is therefore MANDATORY for
 * P1, P2 and P4 below — and `seedAttendanceRecordFixture` RETURNS `outOfRoster` precisely so
 * this file can ASSERT it rather than assume it (see every `.outOfRoster` check below).
 * P3's contract is the one deliberately left OUT of the roster-cover call: that omission,
 * not a helper, is what builds case (2).
 *
 * ## Boundaries (PD-152/R-40) — what this file does NOT re-prove
 *
 * `inv-09-grid-totals.spec.ts` is this same wave's file and owns the totals/filter pairing —
 * that `total_row_count` narrows with `exceptions_only` while `totals`/`column_totals` never
 * do (`grid.ts:97-98` vs `grid.ts:401-403`). This file owns exactly gate.md:40's two
 * sentences: blank-vs-zero, and the four counts. It does not build a filtered grid request,
 * does not touch `GridCell.adjusted`, and does not call `seedAll()` — nothing here overlaps
 * `seed-idempotent.spec.ts` either. `geographic-implausibility.spec.ts` is not this file's
 * concern (PD-137 explicitly keeps it off the roster-cover-mandatory list; it reads
 * `site_id`/`in_at` only, `device.ts:722-760`).
 *
 * ## SQLSTATE discipline (PD-151/R-30)
 *
 * `restrict_violation` is `23001`. `inv-15.spec.ts:22`'s `RESTRICT_VIOLATION = '2F004'` was
 * dead code — never compared to anything — and wrong besides (`2F004` is
 * `reading_sql_data_not_permitted`; `2F002` is `modifying_sql_data_not_permitted`; neither is
 * what `0301:353-379` raises). The live house precedent, cited rather than reinvented, is
 * `inv-02-no-write-path.spec.ts:224` and its use at `:390-405`. The refusal below is asserted
 * on the SQLSTATE and on a message substring — never loosened to a bare `rejects.toThrow()`,
 * which would pass on a fixture error too (a `23503` from a bad id, say) and prove nothing
 * about the trigger this test is actually for.
 *
 * ## What PD-148/R-16 has to say about this file: nothing
 *
 * `withAttendanceSettings`/`setAttendanceSettings` (`api/test/fixtures/p3/sync.ts`) is
 * mandatory wherever a spec reads `legal_entity.ot_authorization_gate_from` or
 * `sync_staleness_window_days` — both of which leak across files because `setup.ts:52`
 * preserves `legal_entity` under truncation. This file reads neither column and touches no
 * overtime-authorisation or sync behaviour, so it is not on the handoff's own caller list for
 * that helper (`inv-21, gate-from-date, per-department-policy,
 * authorisation-document-required, stale-reference-revalidation, offline-week,
 * sync-conflict-never-lww`) and does not use it. Recorded here because the task brief lists
 * PD-148 among this file's binding rulings; it binds the PHASE's harness in general, not this
 * particular file's assertions.
 *
 * ## Where the red comes from (and why the rest is legitimately green)
 *
 * The last three `it()`s below assert the response `GET /attendance/grid` and
 * `GET /attendance/person-month` OUGHT to give — real `200`s carrying
 * `GridColumnTotal.headcount`, `PersonDayTotal.record_count`/`claimant_contract_count`/
 * `payable_seconds`, and `PersonMonthTotals.recorded_days`/`zero_days`/
 * `unaccepted_out_of_roster_days`, all computed over this file's own scenario — because
 * that is the only way to "assert all four counters" AND the blank-vs-zero clause through
 * the actual typed surface, rather than through SQL this file wrote itself. The earlier
 * `describe`s' SQL queries establish that the fixture is shaped the way this file says it
 * is — fixture controls, labelled as such below — and they are green, but they cannot be
 * contradicted by any implementation of P3-T11; only the response-body assertions here can.
 * Today
 * `attendance-grid.module.ts` is registered EMPTY (`controllers: []`), so neither route is
 * served at all: the assertion `expect(response.status).toBe(200)` fails with the actual
 * status, `404`, and `response.text` on that failure prints the real error envelope — there
 * is no controller to have answered any other way. `createGridService()` throws
 * `owedBy('GridService', 'P3-T11')` before it even returns an object, which is why the third
 * `it()` fails at that very line: there is no service instance for `grid()`/`personMonth()`
 * to be methods of yet. Every OTHER assertion in this file is against behaviour `0301`'s
 * migrations already enforce — row existence, the NOT NULL on `payable_seconds`, the
 * payable guard, the out-of-roster statement trigger — and is expected to be, and must
 * stay, GREEN.
 *
 * ## Why the four-counter scenario is a hand-built fixture — and where `tadamonSiteCell` fits
 *
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md` §A.5.1 landed `tadamonSiteCell()`
 * for exactly this file and said so in its own title: "without it inv-07's blank half
 * cannot be written." No PD overturns A.5.1 — PD-153 is silent on it, and silence is not an
 * overturn — so it stays in scope, and an earlier draft of this file that declined to call
 * it at all was wrong to. What A.5.1 documents is why the FOUR-COUNTER scenario below is
 * still hand-built rather than read off the corpus: "the sheet with the zeros has no blanks,
 * and the sheet-view with the blanks has no zeros … the pair is genuinely cross-view" — no
 * one (person, contract, day) triple in the corpus carries the recorded zero, the blank day
 * AND the roster-cover precondition (R-6/PD-137) together, because the corpus's own zeros
 * and its own blanks live on different sheet-views of different people. A.5.1 never asked
 * for one triple, though: it asked the BLANK half's golden number to come from the site
 * sheet while the zero half comes from elsewhere, and the first `it()` below does exactly
 * that — `tadamonSiteCell(51, 1)` (a real SITE row, genuinely blank) beside
 * `tadamonSiteCell(32, 1)` (a real SITE row, a real number) as the corpus's own witness
 * that "no record" and "a recorded zero" are different facts, independent of anything this
 * file seeded. It sits beside, not instead of, the scenario: the scenario is what carries
 * that same distinction through the actual behaviour under test (D1 vs D2, asserted on the
 * live surface further down), which the corpus alone cannot do. Every number in the
 * scenario is still one this file chose and can point at — not one an implementation
 * computed (CONVENTIONS §5).
 *
 * ## Cost, and why `beforeEach` (not `beforeAll`) is correct here
 *
 * `setup.ts` truncates every business table before EACH test (PD-147) — a `beforeAll` seed
 * is gone by the second `it()`. This file's fixture is four contracts and four attendance
 * records, not a corpus-scale seed, so re-seeding it in a `beforeEach` for every `it()` below
 * costs milliseconds and buys independent, readable assertions. Nothing here calls
 * `seedThrough`/`seedAll()`.
 */

// ─────────────────────────────────────────────────────────────────────── golden numbers
//
// Both literal, chosen by this file, and verifiable by reading the fixture below — not
// numbers an implementation computed (CONVENTIONS §5).

const PERIOD = '2026-03'
/** The day carrying both the positive record and the two zero-but-different records. */
const D1 = '2026-03-10'
/** Touched by nobody, for any of the four contracts — the blank day. */
const D2 = '2026-03-11'
/** The `مقترح` row's day, kept off D1 so it cannot leak into the D1 department counts. */
const D3 = '2026-03-12'
/** An 8 h shift in seconds — matches `seedRosterCoverFixture({ hours: 8 })`'s own pattern. */
const EIGHT_HOURS_SECONDS = 28_800

/** Two schema probes below need a date untouched by the scenario, so their rows (if the
 *  refusal ever failed to fire) would not collide with anything the scenario asserts on. */
const NULL_PROBE_DATE = '2026-03-20'
const RESTRICT_PROBE_DATE = '2026-03-21'

/** `0301:46-47`, `0301:353-379` — see the SQLSTATE-discipline note above (PD-151/R-30). */
const NOT_NULL_VIOLATION = '23502'
const RESTRICT_VIOLATION = '23001'

type PgError = Error & { code?: string }

/** The SQL a `zero_days` counter would run: payable_seconds = 0, full stop. */
async function zeroDaysBasisFor(contractId: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND payable_seconds = 0',
    [contractId],
  )
  return rows[0]?.n
}

/** The SQL an `unaccepted_out_of_roster_days` counter would run: a DIFFERENT predicate —
 *  out_of_roster and no acceptance — that never reads the number at all. */
async function unacceptedBasisFor(contractId: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM attendance_record
      WHERE employment_contract_id = $1 AND out_of_roster AND out_of_roster_accepted_by IS NULL`,
    [contractId],
  )
  return rows[0]?.n
}

type Scenario = {
  p1: ContractFixture
  p2: ContractFixture
  p3: ContractFixture
  p4: ContractFixture
  departmentId: string
  /** P1 @ D1 — a positive, ordinary record. The contrast every other row is measured against. */
  positive: AttendanceRecordFixture
  /** P2 @ D1 — meaning (1): captured, roster-covered, payable_seconds = 0. This file's subject. */
  recordedZero: AttendanceRecordFixture
  /** P3 @ D1 — meaning (2): evidence captured, withheld by the (unbuilt) out-of-roster gate. */
  outOfRosterZero: AttendanceRecordFixture
  /** P4 @ D3 — meaning (3): the roster's own suggestion, nothing captured. */
  suggested: AttendanceRecordFixture
}

/** `0301:39` makes `department_id` nullable; `seedContractFixture`'s default never leaves it
 *  NULL, but the return TYPE still says `string | null` (it is the column's own type run
 *  through). This narrows loudly rather than asserting past the compiler with `!`. */
function requireDepartment(contract: ContractFixture, who: string): string {
  if (contract.departmentId === null) {
    throw new Error(
      `inv-07 fixture setup: ${who}'s contract has no department_id — seedContractFixture's ` +
        'default (org.openDepartmentId) should have set one; something upstream overrode it',
    )
  }
  return contract.departmentId
}

/**
 * Four contracts sharing one department, three of them roster-covered.
 *
 * P1, P2 and P4 go through `seedRosterCoverFixture` TOGETHER (R-6/PD-137) so that a
 * "recorded zero" is not accidentally the withheld kind. P3 is built from the SAME
 * `seedContractFixture` call shape but is deliberately never named in that roster-cover
 * call — `0301:289-297`'s statement trigger then finds no `work` day for it on any date and
 * sets `out_of_roster = true` on its own, which is exactly meaning (2) above and needs no
 * fixture of its own to produce.
 */
async function seedScenario(): Promise<Scenario> {
  const p1 = await seedContractFixture({ n: 1 })
  const p2 = await seedContractFixture({ n: 2 })
  const p3 = await seedContractFixture({ n: 3 })
  const p4 = await seedContractFixture({ n: 4 })

  const departmentId = requireDepartment(p1, 'P1')
  if (requireDepartment(p2, 'P2') !== departmentId) {
    throw new Error('inv-07 fixture setup: P2 landed in a different department than P1')
  }
  if (requireDepartment(p3, 'P3') !== departmentId) {
    throw new Error('inv-07 fixture setup: P3 landed in a different department than P1')
  }
  if (requireDepartment(p4, 'P4') !== departmentId) {
    throw new Error('inv-07 fixture setup: P4 landed in a different department than P1')
  }

  // R-6/PD-137. P3 is deliberately NOT in this list.
  await seedRosterCoverFixture({ contractIds: [p1.id, p2.id, p4.id], period: PERIOD, hours: 8 })

  const positive = await seedAttendanceRecordFixture({
    employmentContractId: p1.id,
    departmentId,
    entryDate: D1,
    deviceSeconds: EIGHT_HOURS_SECONDS,
    payableSeconds: EIGHT_HOURS_SECONDS,
  })

  // Meaning (1). Deliberately NOT out-of-roster (P2 is covered) and NOT مقترح
  // (source_flag defaults to 'آلي') — the two kinds month.ts already calls "the recorded
  // zero" that this file's zero must not be.
  //
  // PD-673 R10, restated: this row used to be `device_seconds = 0, payable_seconds = 0` — a
  // STORED ZERO. That is not a shape any writer can produce since the cut-over (R1 refuses a
  // record with no effective segment at COMMIT), and R10 retires it as a way to say anything.
  // A worked day whose pay was adjusted to nothing is a REDUCED DAY: real segments, payable
  // 0. The invariant under test is unchanged — a day that was on the roster and produced no
  // money is not the same as a day with no record — but it is now expressed in a shape the
  // product can hold, which is the whole of what R10 changed.
  const recordedZero = await seedAttendanceRecordFixture({
    employmentContractId: p2.id,
    departmentId,
    entryDate: D1,
    deviceSeconds: EIGHT_HOURS_SECONDS,
    payableSeconds: 0,
  })

  // Meaning (2). device_seconds is real evidence; payable_seconds = 0 stands in for what
  // record.ts:636-653's (unbuilt) gate would withhold, since P3-T08 has not shipped it yet.
  const outOfRosterZero = await seedAttendanceRecordFixture({
    employmentContractId: p3.id,
    departmentId,
    entryDate: D1,
    deviceSeconds: EIGHT_HOURS_SECONDS,
    payableSeconds: 0,
  })

  // Meaning (3). The roster's own number rides along in suggested_seconds and the day is a
  // REDUCED DAY like the one above — R10 again: a suggested day still needs a segment behind
  // it, so `device_seconds` is the length of the day and the payable is what was not paid.
  const suggested = await seedAttendanceRecordFixture({
    employmentContractId: p4.id,
    departmentId,
    entryDate: D3,
    deviceSeconds: EIGHT_HOURS_SECONDS,
    payableSeconds: 0,
    sourceFlag: 'مقترح',
    suggestedSeconds: EIGHT_HOURS_SECONDS,
  })

  return { p1, p2, p3, p4, departmentId, positive, recordedZero, outOfRosterZero, suggested }
}

describe('INV-7 · no record = no row; blank is not zero (gate.md:40, PRD-INV-7)', () => {
  let scenario: Scenario

  beforeEach(async () => {
    scenario = await seedScenario()
  })

  describe('already enforced by 0301 — leave these GREEN', () => {
    /**
     * A.5.1's own witness, independent of anything this file seeded. Row 51 is one of the
     * three fully-blank SITE rows (`site_fingerprint_markers`) — the sheet's real, existing
     * data for that employee simply never records a day-1 figure. Row 32 records a real
     * number for the same day. This cannot fail for any implementation, right or wrong — it
     * is a fact about the checked-in corpus JSON, not about P3-T11 — but it is what makes the
     * "blank ≠ zero" claim more than an assertion this file invented: the distinction exists
     * in real client data before this file ever builds its own scenario.
     */
    it('the corpus itself already distinguishes blank from zero (A.5.1, tadamonSiteCell)', () => {
      expect(tadamonSiteCell(51, 1), 'SITE row 51, day 1 — a genuinely blank cell on a real row').toBeNull()
      expect(tadamonSiteCell(32, 1), 'SITE row 32, day 1 — a real recorded number').toEqual(expect.any(Number))
    })

    /**
     * FIXTURE CONTROL, not the blank-vs-zero proof. This can only confirm that D2 was
     * seeded the way this file says it was — nothing in the tree materialises a row per
     * calendar day, so no implementation of P3-T11, right or wrong, can make it fail. The
     * BINDING "blank is not zero" assertion is on the live person-month surface further
     * down, where D2's `payable_seconds`/`record_count` come back null/0 for the SAME
     * contract (P2) whose D1 reads non-null/1.
     */
    it('fixture control: the blank day (D2) holds zero DB rows for every contract', async () => {
      const { rows, rowCount } = await ownerPool().query(
        `SELECT 1 FROM attendance_record WHERE employment_contract_id = ANY($1) AND entry_date = $2`,
        [[scenario.p1.id, scenario.p2.id, scenario.p3.id, scenario.p4.id], D2],
      )
      expect(rows, 'D2 was never seeded for any of the four contracts — it must hold no rows').toEqual([])
      expect(rowCount).toBe(0)
    })

    it('a recorded zero is a real row with payable_seconds = 0, not a sentinel', async () => {
      expect(scenario.recordedZero.payableSeconds).toBe(0)
      // R-6: asserted, never assumed. Roster cover was seeded for P2, so this must be false —
      // if it came back true, the row would be meaning (2) and this whole file would be
      // testing the wrong zero.
      expect(scenario.recordedZero.outOfRoster).toBe(false)

      const { rows } = await ownerPool().query<{ payable_seconds: number; out_of_roster: boolean }>(
        'SELECT payable_seconds, out_of_roster FROM attendance_record WHERE id = $1',
        [scenario.recordedZero.id],
      )
      expect(rows, 'the row must exist — a "recorded" zero that is not a row is a contradiction').toHaveLength(1)
      expect(rows[0]?.payable_seconds).toBe(0)
      expect(rows[0]?.out_of_roster).toBe(false)
    })

    it('the schema cannot express blank AS a row: payable_seconds has no NULL state (0301:46-47)', async () => {
      // A raw INSERT, deliberately: this probes a value seedAttendanceRecordFixture's own
      // type signature refuses to accept (`payableSeconds?: number`, never `| null`), so the
      // only way to attempt it is to go around the helper for this one CHECK.
      const attempt = ownerPool()
        .query(
          `INSERT INTO attendance_record
             (id, person_id, employment_contract_id, site_id, department_id, entry_date,
              payable_seconds, source_flag)
           VALUES ('inv07-null-probe', $1, $2, $3, $4, $5::date, NULL, 'آلي')`,
          [
            scenario.p1.personId,
            scenario.p1.id,
            scenario.p1.siteId,
            scenario.departmentId,
            NULL_PROBE_DATE,
          ],
        )
        .catch((error: unknown) => error as PgError)

      const failure = await attempt
      expect(
        failure,
        'a NULL payable_seconds must be refused — the row has no fourth representation of ' +
          '"blank" to fall back on, and the CHECK is NOT NULL, not merely a convention',
      ).toBeInstanceOf(Error)
      expect((failure as PgError).code).toBe(NOT_NULL_VIOLATION)
    })

    it('the payable guard still refuses a write from outside the layer — 23001, not 2F004 (PD-151)', async () => {
      const failure = await seedAttendanceRecordFixture({
        employmentContractId: scenario.p1.id,
        departmentId: scenario.departmentId,
        entryDate: RESTRICT_PROBE_DATE,
        deviceSeconds: EIGHT_HOURS_SECONDS,
        payableSeconds: EIGHT_HOURS_SECONDS,
        declarePayableLayer: false,
      }).catch((error: unknown) => error as PgError)

      expect(failure).toBeInstanceOf(Error)
      // Precedent cited, not reinvented: inv-02-no-write-path.spec.ts:224/390-405. Asserted
      // on the SQLSTATE and a message substring — never loosened to a bare
      // `rejects.toThrow()`, which a fixture error (a bad FK, say) would also satisfy.
      expect((failure as PgError).code).toBe(RESTRICT_VIOLATION)
      expect((failure as Error).message).toContain('written only by the payable layer')
    })
  })

  describe('the four counters, labelled (PD-153) — rows vs presence, over the same rows', () => {
    // FIXTURE CONTROLS. Every `it()` in this describe runs SQL this file wrote itself over
    // its own seeded rows — it can establish the row shape the surface assertions are
    // measured against, but it cannot be contradicted by any implementation of P3-T11: a
    // `recorded_days` computed with the PRESENCE predicate instead of the ROWS one would
    // still leave these queries green, because they never call the surface at all. The
    // BINDING assertions — the ones a right/wrong P3-T11 actually differs on — are
    // `recorded_days`/`zero_days`/`unaccepted_out_of_roster_days` and
    // `record_count`/`claimant_contract_count`/`headcount`, read off the real `GET`
    // responses in the last `describe` below.
    it('fixture control: rows behind PersonMonthTotals.recorded_days / PersonDayTotal.record_count — a zero counts', async () => {
      const rowsOn = async (contractId: string): Promise<string | undefined> =>
        (
          await ownerPool().query<{ n: string }>(
            'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2',
            [contractId, D1],
          )
        ).rows[0]?.n

      expect(await rowsOn(scenario.p1.id), 'P1 (positive) has a row on D1').toBe('1')
      expect(await rowsOn(scenario.p2.id), 'P2 (recorded zero) also has a row on D1 — record.ts:900 counts it too').toBe('1')
    })

    it('fixture control: rows behind GridColumnTotal.headcount / PersonDayTotal.claimant_contract_count — a zero does not count', async () => {
      const presentOn = async (contractId: string): Promise<string | undefined> =>
        (
          await ownerPool().query<{ n: string }>(
            `SELECT count(*)::text AS n FROM attendance_record
              WHERE employment_contract_id = $1 AND entry_date = $2 AND payable_seconds <> 0`,
            [contractId, D1],
          )
        ).rows[0]?.n

      expect(await presentOn(scenario.p1.id), 'P1 is present').toBe('1')
      expect(
        await presentOn(scenario.p2.id),
        'P2 recorded a zero — record.ts:899 says this never counts a recorded zero',
      ).toBe('0')
    })

    it('fixture control: the department-day column has three rows, one head (grid.ts:368-370)', async () => {
      const rows = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE department_id = $1 AND entry_date = $2',
        [scenario.departmentId, D1],
      )
      // P1 (positive), P2 (recorded zero) and P3 (out-of-roster zero) all have a row on D1.
      expect(rows.rows[0]?.n, 'three rows land in the department on D1').toBe('3')

      const headcount = await ownerPool().query<{ n: string }>(
        `SELECT count(DISTINCT person_id)::text AS n FROM attendance_record
          WHERE department_id = $1 AND entry_date = $2 AND payable_seconds <> 0`,
        [scenario.departmentId, D1],
      )
      // Two DIFFERENT kinds of zero (P2's recorded zero, P3's withheld zero) both fail to
      // add a head — "a recorded zero IS NOT A HEAD" is not special-cased to one cause.
      expect(headcount.rows[0]?.n, 'grid.ts:369 — only P1 is a head').toBe('1')
    })
  })

  describe('payable_seconds = 0 has three meanings, and this file built the first deliberately', () => {
    it('meaning (1): the recorded zero — captured, covered, nothing withheld', () => {
      // Deliberately restates the "already enforced" block's recordedZero checks so meanings
      // (1), (2) and (3) sit side by side and read as one comparable set; the DB read-back
      // that actually proves the row exists lives in the earlier describe.
      expect(scenario.recordedZero.payableSeconds).toBe(0)
      // R10: a reduced day has the LENGTH of the day, not a stored zero. The zero that still
      // exists is the payable one, and that is the one this file has always been about.
      expect(scenario.recordedZero.deviceSeconds).toBe(EIGHT_HOURS_SECONDS)
      expect(scenario.recordedZero.outOfRoster).toBe(false)
    })

    it('meaning (2): the unaccepted out-of-roster zero — evidence exists, withheld, not accepted', () => {
      // No roster cover was ever seeded for P3 — deliberately (see seedScenario's comment).
      expect(scenario.outOfRosterZero.outOfRoster, 'P3 has no roster cover at all').toBe(true)
      expect(scenario.outOfRosterZero.outOfRosterAccepted).toBe(false)
      expect(scenario.outOfRosterZero.payableSeconds).toBe(0)
      expect(
        scenario.outOfRosterZero.deviceSeconds,
        'the machine recorded real evidence — this zero is a WITHHOLDING, not an absence',
      ).toBe(EIGHT_HOURS_SECONDS)
    })

    it('meaning (3): the مقترح zero — the roster spoke, nothing was captured', async () => {
      expect(scenario.suggested.payableSeconds).toBe(0)
      // R10 again — the suggested day is a reduced day, so it carries its length; the number
      // that is zero is the payable, and the roster's own number rides in `suggestedSeconds`.
      expect(scenario.suggested.deviceSeconds).toBe(EIGHT_HOURS_SECONDS)
      // P4 WAS roster-covered — a مقترح row is not automatically out of roster.
      expect(scenario.suggested.outOfRoster).toBe(false)

      const { rows } = await ownerPool().query<{ source_flag: string; suggested_seconds: number | null }>(
        'SELECT source_flag, suggested_seconds FROM attendance_record WHERE id = $1',
        [scenario.suggested.id],
      )
      expect(rows[0]?.source_flag).toBe('مقترح')
      // A write/read-back, not a behavioural assertion — an idempotency control confirming
      // the fixture stored what it was given, not a claim about anything P3-T11 computes.
      expect(rows[0]?.suggested_seconds).toBe(EIGHT_HOURS_SECONDS)
    })

    it('fixture control: the zero_days / unaccepted_out_of_roster_days basis queries are separate and do not collapse', async () => {
      // FIXTURE CONTROL, as the helper names above say outright ("the SQL a counter WOULD
      // run"): this is Postgres checking this file's own predicates, not the surface. The
      // BINDING assertion is `body.totals.zero_days` / `.unaccepted_out_of_roster_days` in
      // the person-month test below.
      //
      // P2 (the deliberate recorded zero): the two numbers DISAGREE — zero_days sees it,
      // unaccepted_out_of_roster_days does not. A recorded zero is not an out-of-roster fact.
      expect(await zeroDaysBasisFor(scenario.p2.id)).toBe('1')
      expect(await unacceptedBasisFor(scenario.p2.id)).toBe('0')

      // P3 (the out-of-roster zero): here they AGREE on the same row. PD-153's "do not
      // collapse into each other" means the two counters are independent predicates over
      // possibly-overlapping sets — not that a row can never satisfy both.
      expect(await zeroDaysBasisFor(scenario.p3.id)).toBe('1')
      expect(await unacceptedBasisFor(scenario.p3.id)).toBe('1')
    })
  })

  describe('the read surfaces that would answer these are P3-T11\'s — RED until it ships', () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(async () => {
      // Fully permitted (every code in api/test/authz/matrix.ts, the thirteen attendance
      // ones included) so a 403 can never masquerade as the failure these tests are about.
      agent = (await app.asStaff()).agent
    })

    /**
     * The target behaviour, not a description of today's absence: once P3-T11 registers a
     * controller on `AttendanceGridModule`, this assertion is what should make the test
     * green with no rewrite. TODAY `attendance-grid.module.ts` is registered EMPTY
     * (`controllers: []`), so nothing routes here — `response.status` is `404` in the real
     * error envelope, `expect(...).toBe(200)` fails on that actual value, and
     * `response.text` on the failure prints the envelope so the reason is never in doubt.
     */
    it('GET /attendance/grid answers GridColumnTotal.headcount = 1 for D1 (grid.ts:369, P3-T11)', async () => {
      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD })

      expect(response.status, response.text).toBe(200)

      const body = response.body as { column_totals: ReadonlyArray<{ date: string; headcount: number }> }
      const column = body.column_totals.find((entry) => entry.date === D1)
      expect(column, `no column_totals entry for ${D1}`).toBeDefined()
      // Two DIFFERENT kinds of zero (P2's recorded zero, P3's out-of-roster zero) must both
      // fail to add a head — only P1 (the positive record) does.
      expect(column?.headcount).toBe(1)
    })

    /**
     * Same shape as the grid test above: the desired `200`, failing today as a `404`. This
     * is the ONE place in the file that proves the title clause itself — "blank is not
     * zero" — on the actual typed surface (D1 vs D2, `record.ts:895`/`:897`), beside the
     * PersonMonthTotals counters PD-153 names by name (`record.ts:853`/`:855`/`:858`). Every
     * SQL-basis `it()` earlier in the file is a fixture control for exactly these numbers.
     */
    it('GET /attendance/person-month answers blank-vs-zero and the four PD-153 counters for P2 (record.ts:853/855/858/895/897/899-900, P3-T11)', async () => {
      const response = await agent
        .get('/api/attendance/person-month')
        .query({ person: scenario.p2.personId, period: PERIOD })

      expect(response.status, response.text).toBe(200)

      const body = response.body as {
        totals: { recorded_days: number; zero_days: number; unaccepted_out_of_roster_days: number }
        rows: ReadonlyArray<{
          employment_contract_id: string
          cells: ReadonlyArray<{ date: string; payable_seconds: { seconds: number } | null; hours: string | null }>
        }>
        person_days: ReadonlyArray<{
          date: string
          payable_seconds: { seconds: number } | null
          record_count: number
          claimant_contract_count: number
        }>
      }

      // THE CONTRACT ROW'S OWN CELLS, not only the person_days summary (added 7 Sep 2026 by the
      // orchestrator after the §2.5 B kill pass: mutating the cell to render a blank day as
      // `{ seconds: 0 }` left this file GREEN, because nothing below read `rows[].cells`). The
      // same distinction, one level down: D1 is a recorded zero, D2 is no record at all.
      const cellsOf = body.rows.flatMap((row) => row.cells)
      const d1Cell = cellsOf.find((cell) => cell.date === D1)
      expect(d1Cell, `no cell for ${D1}`).toBeDefined()
      expect(d1Cell?.payable_seconds, 'D1 cell: a recorded zero is an object, never null').not.toBeNull()
      expect(d1Cell?.payable_seconds?.seconds).toBe(0)
      expect(d1Cell?.hours, 'D1 cell: a recorded zero renders as "0", never blank').toBe('0')
      const d2Cell = cellsOf.find((cell) => cell.date === D2)
      expect(d2Cell, `no cell for ${D2}`).toBeDefined()
      expect(d2Cell?.payable_seconds, 'D2 cell: no record renders as null, never as a recorded zero').toBeNull()
      expect(d2Cell?.hours, 'D2 cell: no record renders as null hours, never "0"').toBeNull()

      const d1 = body.person_days.find((entry) => entry.date === D1)
      expect(d1, `no person_days entry for ${D1}`).toBeDefined()
      // record.ts:900 — the row exists (a zero, but a row), so it counts.
      expect(d1?.record_count).toBe(1)
      // record.ts:899 — a recorded zero never counts as a claimant.
      expect(d1?.claimant_contract_count).toBe(0)
      // record.ts:895 — a recorded zero is still a SecondsObject, never null: the row exists.
      expect(d1?.payable_seconds, 'D1 is a row, so payable_seconds is an object, not null').not.toBeNull()
      expect(d1?.payable_seconds?.seconds).toBe(0)

      // THE TITLE CLAUSE ITSELF. D2 was never seeded for P2 — no row at all, on the SAME
      // contract whose D1 is a recorded zero above. `record.ts:895`/`:897` say `null` means
      // "no contract has a record that day"; a payload that mapped that to `{ seconds: 0 }`
      // would erase exactly the distinction gate.md:40 and this file's title exist to keep.
      const d2 = body.person_days.find((entry) => entry.date === D2)
      expect(d2, `no person_days entry for ${D2}`).toBeDefined()
      expect(d2?.payable_seconds, 'D2: no record renders as null, never as a recorded zero').toBeNull()
      expect(d2?.record_count, 'D2: zero rows, not one').toBe(0)

      // PD-153's four counters, the two that reach PersonMonthTotals rather than a per-day
      // cell. P2's month has exactly one row (D1, a recorded zero, not out-of-roster):
      // record.ts:853 — a recorded zero still counts as a day WITH a record.
      expect(body.totals.recorded_days).toBe(1)
      // record.ts:855 — reported separately from recorded_days, not derived by the reader.
      expect(body.totals.zero_days).toBe(1)
      // record.ts:858 — P2 was roster-covered (R-6/PD-137), so this must NOT collapse onto
      // zero_days: a recorded zero is not an unaccepted out-of-roster fact.
      expect(body.totals.unaccepted_out_of_roster_days).toBe(0)
    })

    /**
     * The service-level red (option (b) of the brief): `createGridService()` throws
     * `owedBy('GridService', 'P3-T11')` — `operations/attendance/index.ts` — before it
     * returns anything, so this fails at the FIRST line, not at a missing method. The two
     * `expect`s after it are never reached today; they document what the service is FOR.
     */
    it('createGridService().grid()/.personMonth() would answer the same two questions — today the factory throws first (P3-T11)', () => {
      const service = createGridService()
      expect(typeof service.grid).toBe('function')
      expect(typeof service.personMonth).toBe('function')
    })
  })
})
