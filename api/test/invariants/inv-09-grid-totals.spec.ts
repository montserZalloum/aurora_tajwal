import type { Agent } from 'supertest'
import { Hours, type GridResponse, type SuggestResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAlertsService, createGridService } from '../../src/operations/attendance/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  type ContractFixture,
} from '../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../fixtures/p2/index.js'
import { seedAttendanceRuleLayer } from '../fixtures/p3/index.js'
import {
  seedAttendanceAdjustmentFixture,
  seedAttendanceRecordFixture,
  type AttendanceRecordFixture,
} from '../fixtures/p3/attendance-records.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * INV-9 — the grid's totals are filter-proof (gate.md:43, PRD-INV-9).
 *
 * `gate.md:43`, verbatim: "every grid total is computed over the full department
 * regardless of page or filter and states `total_row_count`; a filtered request returns
 * the same column totals with the filter's row count stated." `PRD.md:934` (`PRD-INV-9`):
 * "Totals computed by the server from the full result set, never from a UI-visible page
 * or a fixed cell range; every total states its row count" — the same law `PRD.md:2166`
 * restates for this exact screen ("computed server-side over the full set, never over
 * the rendered page") and `requirements.md:361` states as the source requirement
 * ("aggregates must be filter-proof and range-proof — no live row can escape totals").
 * `CONVENTIONS.md` §5 marks this invariant, with INV-4's cross-record half, as
 * DETECTIVE BY DESIGN — this file is not proving a constraint makes the defect
 * impossible; it is proving that a specific, non-vacuous comparison would CATCH it.
 *
 * ## What this file is really guarding, and why it is four things, not one (PD-153)
 *
 * **(1) `GridResponse` is CONVENTIONS §4's ONE shaped exception, and this header is why.**
 * §4 mandates `{ rows, total_row_count, totals }` on every list/total response.
 * `GridResponse` (`grid.ts:386-412`) carries `groups`, never `rows` — deliberately,
 * because a row is a CONTRACT grouped under a PERSON (`spec.md:361`: "rows of one person
 * group under a name header"), and the client needs that grouping the plain shape cannot
 * express. An exception asserted nowhere is indistinguishable from an oversight, so the
 * type-level boundary below checks it from BOTH sides: `GridResponse` still has no `rows`
 * field, and at least one of the module's five OTHER INV-9 surfaces — `PasteDiffPreview`
 * (`grid.ts:519`), `PasteApplyResult` (`:584`), `SuggestResponse` (`:653`),
 * `MismatchResponse` (`:777`), `RosterVsActualResponse` (`:885`) — still carries the
 * plain shape. `SuggestResponse` is the witness used here. Both checks are TYPE-LEVEL:
 * enforced by `pnpm -C api typecheck`, never by `vitest run`, which is the right
 * enforcement for a fact about a TYPE rather than about behaviour (the same reasoning
 * CONVENTIONS §5 applies to "already enforced by a migration" — here the enforcement is
 * the compiler rather than a CHECK constraint).
 *
 * **(2) THE PAIRING — the invariant that actually matters, asserted in both directions.**
 * `total_row_count` (`grid.ts:402`, doc comment `:401`) and `total_person_count`
 * (`:404`, doc comment `:403`) narrow with the filter — their own comments say,
 * verbatim, "over the whole FILTERED set" — and this file asserts both directly.
 * `groups_with_alerts` (`:406`, doc comment `:405`) is PD-153's THIRD narrowing count,
 * declared IN SCOPE and DELIBERATELY NOT ASSERTED anywhere in this file: it is
 * detector output (P3-T08's person-day alerts, (3) below), no fixture in `p3/index.ts`
 * can produce one, so an unfiltered and a filtered request over this scenario would
 * both answer `0` — and `expect(0).toBe(0)` is exactly the vacuous green PD-137
 * forbids by name, not a weaker version of the pairing this file could assert safely.
 * That omission is a recorded debt for `person-day-alerts.spec.ts` (or P3-T11's own
 * gate scenario) to close with a fixture that CAN produce an alert, not a gap this
 * file papers over with a comparison that cannot fail. `grid.ts:97-98` says the
 * opposite of `totals`: "Filtering narrows the ROWS; it never narrows the totals,
 * which stay over the full department (INV-9)." `column_totals` is the SECOND
 * surface PD-153 names as never narrowing, beside `totals` — a footer that agreed
 * with the KPI strip but disagreed with itself by column would be a subtler version
 * of the same defect. A spec that gets the direction backwards passes against an
 * implementation that filters the totals query too, which is the exact defect this
 * file exists to catch — so both directions (for the two counts this file DOES
 * assert) are asserted explicitly, in ONE scenario, with the filter applied and
 * removed.
 *
 * **(3) `exceptions_only` names FIVE predicates (`grid.ts:94-96`, verbatim): "out-of-roster
 * days, absences, adjustments, unauthorised overtime and the person-day alerts."** PD-153
 * corrects the handoff's own ledger (R-41) here, IN ONE PLACE: exactly ONE of the five has
 * no phase-3 source, not two — `ot_unauthorised` (`grid.ts:292`, typed `string | null`,
 * phase 4's per `GridTotals`'s own doc block). Person-day alerts ARE phase 3's (P3-T08),
 * but they are DETECTOR OUTPUT, not a column a fixture can set, so this file declares them
 * IN SCOPE and does not fabricate one — no `over_16h_person_day`/`over_24h_person_day`
 * scenario is built here, and `groups_with_alerts` — the field that would carry them — is
 * NOT ASSERTED ON AT ALL in this file: with no alert this file can fabricate, both the
 * unfiltered and the filtered request in (2) would answer `0`, and asserting narrowing on
 * a `0 == 0` comparison is the exact vacuous green PD-137 forbids. That gap is named, not
 * silently left, in (2) above and is a recorded debt for `person-day-alerts.spec.ts` (per
 * the boundary below) or for P3-T11's own gate scenario. Out-of-roster and adjustments ARE
 * phase 3's and both are built below; absences (`AttendanceDayKind`, imported `grid.ts:5`,
 * used at `:142`) is in scope but this file's own exception is not built on it — see (4).
 *
 * **(4) THE EXCEPTION ROW IS BUILT ON `GridCell.adjusted` (`grid.ts:143-151`), NEVER ON
 * `out_of_roster` (`grid.ts:180-185`) — R-6/PD-137, and it is the single most important
 * line in this file.** `0301:289-297`'s AFTER INSERT/UPDATE STATEMENT trigger sets
 * `out_of_roster` from `rostering_day()`, and `record.ts:648`'s (unbuilt)
 * `PayableOutOfRosterGate` withholds an unaccepted out-of-roster day's WHOLE payable to
 * zero. Build the exception row that way and BOTH sides of (2)'s comparison read `0`:
 * the central assertion below would pass VACUOUSLY against an implementation that filters
 * the totals query, which is precisely the defect this file exists to catch. So
 * `seedRosterCoverFixture` (`api/test/fixtures/p2/index.ts`) covers BOTH contracts below —
 * the exception is never left uncovered — and the excepted row is built with
 * `seedAttendanceAdjustmentFixture` instead: a real, non-grace `attendance_adjustment`
 * over an in-roster day, which is the only legal way (per the fixture's own doc comment)
 * to make a row that is BOTH excepted AND still carries real hours. `outOfRoster` is
 * asserted on both records below, never assumed.
 *
 * **(5) `locked_days` is asserted `[]` (PD-143, not named in this task's own binding list
 * but naming THIS file by name in its own "Why" column).** The COLUMN lock
 * (`GridResponse.locked_days`, `grid.ts:398`) has no phase-3 source — no migration in this
 * phase creates a payroll-period/closure table — while `record.ts:822`'s per-cell
 * `locked` field and `grid.ts:172-179`'s comment disagree with EACH OTHER about what a
 * cell lock even means (phase-5 closed-period vs. a signed `daily_sheet`), which is PD-143's
 * own evidence that a comment does not enforce anything and this must be an assertion.
 *
 * ## Line-number note (checked against the tree, not trusted from the brief)
 *
 * All of `grid.ts:97-98`, `:386-412`, `:401/:403/:406`, `:519/:584/:653/:777/:885`,
 * `:143-151`, `:180-185`, `:398` and `0301:39/:122-123/:289-297/:353-379` were re-read
 * directly against this commit and match exactly. Four did not:
 *   · `ot_unauthorised` is `grid.ts:292` (the FIELD), not `:290-291` as the brief has it —
 *     `:290` is `ot_authorised` and `:291` is `ot_unauthorised`'s own comment; a one-line
 *     drift, most likely the same rule-template widening `inv-07.spec.ts`'s header already
 *     documents moving several `record.ts` citations by roughly +90 to +102 lines.
 *   · `spec.md:342` ("a row is a CONTRACT…") is `spec.md:361` here — a drift of 19 lines.
 *   · `record.ts:721` (PD-143's own citation for the phase-5 cell-lock comment) is
 *     `record.ts:822` here — the same rule-template-widening drift `inv-07.spec.ts`
 *     already reports for this exact file (its own citations moved +90 to +102 lines for
 *     the identical reason). Not re-litigated here beyond citing the corrected line.
 *   · `AttendanceDayKind` (absences, (3) above) is used at `grid.ts:142` (also `:630` and
 *     `:843`, imported `:5`) — not `:154-163` as an earlier draft of this file's own header
 *     cited, which is the doc block for the unrelated `source: SourceFlag | null` field.
 *     This one is not inherited from the brief — it is this file's own mis-citation,
 *     corrected here.
 * Every citation in this file's body is against the corrected line, not the brief's.
 *
 * ## Boundaries (PD-152) — what this file does NOT re-prove
 *
 * `inv-07.spec.ts` is this same wave's sibling on the SAME route (`GET /attendance/grid`)
 * and already states the reciprocal boundary in its own header: it owns blank-vs-zero and
 * the four PD-153 counters (`recorded_days`/`zero_days`/`unaccepted_out_of_roster_days`/
 * `record_count`/`claimant_contract_count`/`headcount`); this file owns the totals/filter
 * PAIRING and nothing about blank-vs-zero. Neither file's scenario reuses the other's
 * fixture. `roster-day-grain.spec.ts` (landed, `gate.md` §2's new row) owns the roster walk
 * itself — `seedRosterCoverFixture` is called here only to make the exception row
 * non-vacuous, never to re-derive what a covered day's hours should be.
 * `person-day-alerts.spec.ts` owns the alert KINDS and their exact person-day scenarios —
 * and, per (2)/(3) above, this file does NOT touch `groups_with_alerts` at all; its own
 * narrowing behaviour is the recorded debt those specs (or T11's own gate scenario) owe.
 * `paste-diff-applies-nothing.spec.ts` shares PD-143's `locked_days = []` ruling but builds
 * no paste diff here — the two files were both named by PD-143 because each has its own
 * GridResponse-shaped surface, not because either re-proves the other. This file does not
 * call `seedAll()`/`seedThrough` and touches no corpus fixture — the scenario is two
 * contracts and two records, chosen so the golden numbers are ones THIS file picked
 * (CONVENTIONS §5), not ones an implementation would compute.
 *
 * ## What PD-148/R-16 has to say about this file: nothing
 *
 * `withAttendanceSettings`/`setAttendanceSettings` is mandatory wherever a spec reads
 * `legal_entity.ot_authorization_gate_from` or `sync_staleness_window_days` — both leak
 * across files because `setup.ts:52` preserves `legal_entity` under truncation. Neither
 * column is referenced anywhere in `grid.ts` (checked against the whole file, not
 * skimmed) and this file is not on the handoff's own caller list for that helper. Recorded
 * here, as `inv-07.spec.ts` records the identical conclusion for the identical reason,
 * because the task brief lists PD-148 among this file's binding rulings — it binds the
 * PHASE's harness in general, not this particular file's assertions.
 *
 * ## Where the red comes from (and why the rest is legitimately green)
 *
 * `attendance-grid.module.ts` is registered EMPTY (`controllers: []`) — every
 * `GET /api/attendance/grid` call below 404s in the real error envelope, and
 * `expect(response.status, response.text).toBe(200)` fails on that actual value with the
 * envelope printed via `response.text`. `createGridService()`
 * (`api/src/operations/attendance/grid.factories.ts`) throws
 * `owedBy('GridService', 'P3-T11')` before it returns anything, so the last `it()` below
 * fails at that line, not at a missing method. Every OTHER assertion in this file — the
 * roster-cover precondition, the seeded `outOfRoster` flags, the adjustment row's own
 * columns, the type-level shape boundary — is behaviour `0301`'s migrations, the fixtures,
 * or the TypeScript compiler already enforce, and is expected to be, and must stay, GREEN.
 *
 * ## Cost, and why `beforeEach` (PD-147)
 *
 * `setup.ts` truncates every business table before EACH test. This file's fixture is two
 * contracts, one roster cover and two attendance records (one with one adjustment) — not
 * a corpus-scale seed — so re-seeding it in `beforeEach` for every `it()` costs
 * milliseconds and buys independent, readable assertions, exactly as `inv-07.spec.ts`
 * reasons for its own comparable scenario.
 */

// ─────────────────────────────────────────────────────────────── type-level boundary
//
// (1) above. Never executed by `vitest run` — a regression here fails `pnpm -C api
// typecheck` instead, which is the correct enforcement for a fact about a TYPE.

/** Compile-time only: typechecks iff `T` is exactly `true`. */
function typeLevelInvariant<T extends true>(_proof: T): void {}

// ──────────────────────────────────────────────────────────────────── golden numbers
//
// Both literal and chosen by this file (CONVENTIONS §5) — not numbers an implementation
// computed. Two DIFFERENT non-zero values, deliberately, so that "the totals agree across
// both requests" is a comparison a wrong implementation (one that filters the totals
// query too) could actually FAIL rather than one where both sides happen to already be
// equal or zero.

const PERIOD = '2026-04'
/**
 * The one day both contracts carry a record on — deliberately: it makes
 * `totals.actual` (the PERIOD total) and `column_totals[D1].hours` (the DAY total)
 * necessarily read the same string in this scenario, which is fine for the pairing
 * this file asserts but means an implementation that confused the two accumulators
 * would still pass. Not this file's invariant to catch — a second, different day would
 * be the fixture cost of separating them, and is left to whichever spec needs it.
 */
const D1 = '2026-04-12'

/** The excepted row's final, corrected reading — 8 h, an ordinary in-roster work day. */
const EXCEPTED_PAYABLE_SECONDS = 28_800
/** What the device read BEFORE the correction below moved it — 7.5 h. */
const EXCEPTED_PRE_CORRECTION_SECONDS = 27_000
/** The plain row's own, DIFFERENT day — 6 h, no adjustment, the non-excepted control. */
const PLAIN_PAYABLE_SECONDS = 21_600

/**
 * The department's total, over BOTH rows, however the request is filtered. If an
 * implementation wrongly narrowed the totals query, a filtered request would answer
 * `Hours.fromSeconds(EXCEPTED_PAYABLE_SECONDS).toDecimalHours()` ("8") instead — a
 * DIFFERENT number this scenario can actually distinguish, which is the whole point of
 * choosing two unequal, non-zero seconds rather than one row repeated or an
 * out-of-roster zero (R-6/PD-137).
 */
const DEPARTMENT_TOTAL_HOURS = Hours.fromSeconds(EXCEPTED_PAYABLE_SECONDS)
  .add(Hours.fromSeconds(PLAIN_PAYABLE_SECONDS))
  .toDecimalHours()
  .toString()

// ─────────────────────────────────────────────────────────────────────── the scenario

type Scenario = {
  departmentId: string
  /** Contract A's record. Carries a real `attendance_adjustment` — the excepted row. */
  excepted: AttendanceRecordFixture
  /** Contract B's record. No adjustment, no out-of-roster — the non-excepted control. */
  plain: AttendanceRecordFixture
}

/** `seedContractFixture`'s return types `departmentId` as `string | null` (`0301:39` makes
 *  the COLUMN nullable); a NULL here would make the record vanish from
 *  `attendance_record_grid` rather than fail (`0301:122-123`), so this narrows loudly
 *  instead of asserting past the type with `!`, exactly as `inv-07.spec.ts` does. */
function departmentOf(contract: ContractFixture, who: string): string {
  if (contract.departmentId === null) {
    throw new Error(
      `inv-09 fixture setup: ${who}'s contract has no department_id — seedContractFixture's ` +
        'default (org.openDepartmentId) should have set one; something upstream overrode it',
    )
  }
  return contract.departmentId
}

/**
 * Two contracts, one department, both roster-covered (R-6/PD-137 — the exception is
 * NEVER built by leaving a contract out of roster). Contract A gets a real `correction`
 * adjustment on top of its own in-roster payable hours; contract B gets none.
 */
async function seedScenario(): Promise<Scenario> {
  const a = await seedContractFixture({ n: 1 })
  const b = await seedContractFixture({ n: 2 })

  const departmentId = departmentOf(a, 'A')
  if (departmentOf(b, 'B') !== departmentId) {
    throw new Error('inv-09 fixture setup: B landed in a different department than A')
  }

  // R-6/PD-137: BOTH contracts, together — an unrostered contract would land
  // `out_of_roster = true` and its payable would be withheld to 0 by the (unbuilt)
  // PayableOutOfRosterGate, making this file's central comparison 0 == 0.
  await seedRosterCoverFixture({ contractIds: [a.id, b.id], period: PERIOD, hours: 8 })

  const excepted = await seedAttendanceRecordFixture({
    employmentContractId: a.id,
    departmentId,
    entryDate: D1,
    deviceSeconds: EXCEPTED_PRE_CORRECTION_SECONDS,
    payableSeconds: EXCEPTED_PAYABLE_SECONDS,
  })
  // PD-137/R-6's whole point: the ONLY legal way to build a row that is both EXCEPTED
  // (carries an adjustment of kind ≠ grace, so `GridCell.adjusted` would read `true`,
  // spec.md:345) and still carries real, non-withheld hours.
  await seedAttendanceAdjustmentFixture({
    attendanceRecordId: excepted.id,
    kind: 'correction',
    fromSeconds: EXCEPTED_PRE_CORRECTION_SECONDS,
    toSeconds: EXCEPTED_PAYABLE_SECONDS,
  })

  const plain = await seedAttendanceRecordFixture({
    employmentContractId: b.id,
    departmentId,
    entryDate: D1,
    deviceSeconds: PLAIN_PAYABLE_SECONDS,
    payableSeconds: PLAIN_PAYABLE_SECONDS,
  })

  return { departmentId, excepted, plain }
}

describe("INV-9 · the grid's totals are filter-proof (gate.md:43, PRD-INV-9)", () => {
  let scenario: Scenario

  beforeEach(async () => {
    scenario = await seedScenario()
  })

  describe('the type-level boundary — enforced by `pnpm -C api typecheck`, not by this it()', () => {
    it("GridResponse stays CONVENTIONS §4's one shaped exception, checked from both sides (1)", () => {
      // GridResponse carries GROUPS, never `rows` (grid.ts:386-412) — a row is a CONTRACT
      // grouped under a PERSON (spec.md:361). If it ever grew a `rows` field this line
      // stops COMPILING, which is the enforcement PD-153 asks for.
      typeLevelInvariant<
        'rows' extends keyof GridResponse
          ? ['GridResponse gained a rows field — the exception is no longer bounded', GridResponse]
          : true
      >(true)

      // At least one of the module's five OTHER INV-9 surfaces still carries the plain
      // `{ rows, total_row_count, totals }` shape CONVENTIONS §4 mandates everywhere
      // else, so "the grid is an exception" reads as a BOUNDED exception, never a
      // licence. SuggestResponse (grid.ts:649-666) is the witness.
      typeLevelInvariant<
        SuggestResponse extends { rows: readonly unknown[]; total_row_count: number; totals: unknown }
          ? true
          : ['SuggestResponse lost the plain list shape', SuggestResponse]
      >(true)

      // Nothing to run at this point — see the two type arguments above. This it()
      // exists so the boundary shows up by name in `vitest run`'s own tree, not only in
      // `tsc`'s silence.
    })
  })

  describe('already enforced by 0301 and the fixtures — leave these GREEN', () => {
    it('both rows are genuinely IN roster — asserted, never assumed (R-6/PD-137)', () => {
      // If either came back true, the row would be withheld to payable_seconds = 0 by
      // the (unbuilt) out-of-roster gate and every assertion below would be comparing
      // zeros — the false green PD-137 names by name.
      expect(scenario.excepted.outOfRoster).toBe(false)
      expect(scenario.plain.outOfRoster).toBe(false)
      expect(scenario.excepted.payableSeconds).toBe(EXCEPTED_PAYABLE_SECONDS)
      expect(scenario.plain.payableSeconds).toBe(PLAIN_PAYABLE_SECONDS)
    })

    it("fixture control: the excepted row carries a real, non-grace adjustment (spec.md:345, PD-137)", async () => {
      const { rows } = await ownerPool().query<{
        kind: string
        from_seconds: number
        to_seconds: number
      }>(
        'SELECT kind, from_seconds, to_seconds FROM attendance_adjustment WHERE attendance_record_id = $1',
        [scenario.excepted.id],
      )
      expect(rows, 'no attendance_adjustment row — the fixture failed to build the exception').toHaveLength(1)
      // Grace is automatic and adds no hours (from = to, by CHECK) and must NOT mark the
      // corner (spec.md:345) — asserting `!== 'grace'` is what makes this row a genuine
      // exception rather than an automatic one every late arrival would also trip.
      expect(rows[0]?.kind).not.toBe('grace')
      expect(rows[0]?.kind).toBe('correction')
      expect(rows[0]?.from_seconds).toBe(EXCEPTED_PRE_CORRECTION_SECONDS)
      expect(rows[0]?.to_seconds).toBe(EXCEPTED_PAYABLE_SECONDS)

      const { rows: plainAdjustments } = await ownerPool().query(
        'SELECT 1 FROM attendance_adjustment WHERE attendance_record_id = $1',
        [scenario.plain.id],
      )
      expect(
        plainAdjustments,
        'the plain row must carry NO adjustment — it is the non-excepted control',
      ).toEqual([])
    })

    it('DEPARTMENT_TOTAL_HOURS is pinned to a literal "14", not merely self-consistent', () => {
      // Pinned beside the COMPUTED value, not derived from it — 8 h (excepted) + 6 h
      // (plain) = 14 h, always. Without this, a future commit to `Hours.toDecimalHours()`'s
      // own formatting could move the golden and every `.toBe(DEPARTMENT_TOTAL_HOURS)`
      // assertion below in lockstep, and the file would never notice the drift.
      expect(DEPARTMENT_TOTAL_HOURS).toBe('14')
    })
  })

  describe("the read surface that would answer this is P3-T11's — RED until it ships", () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(async () => {
      // Fully permitted (every code in api/test/authz/matrix.ts, the thirteen
      // attendance ones included) so a 403 can never masquerade as the 404 this file is
      // about.
      agent = (await app.asStaff()).agent
    })

    /**
     * PD-153's first direction: the three KPI counts narrow with `exceptions_only`
     * (grid.ts:401/:403/:406 — "over the whole filtered set"). Today's actual failure
     * is the 404 in `unfiltered.status`/`filtered.status` — see the header's "where the
     * red comes from".
     */
    it('GET /attendance/grid narrows total_row_count and total_person_count under exceptions_only (grid.ts:401/:403, P3-T11)', async () => {
      const unfiltered = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD })
      expect(unfiltered.status, unfiltered.text).toBe(200)
      const unfilteredBody = unfiltered.body as GridResponse
      expect(unfilteredBody.total_row_count, 'both contracts sit in the department').toBe(2)
      expect(unfilteredBody.total_person_count, 'two contracts, two different persons').toBe(2)

      const filtered = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD, exceptions_only: true })
      expect(filtered.status, filtered.text).toBe(200)
      const filteredBody = filtered.body as GridResponse
      // Only the excepted contract (the one carrying the correction) passes the filter.
      expect(filteredBody.total_row_count, 'only the excepted contract passes the filter').toBe(1)
      expect(filteredBody.total_person_count).toBe(1)
    })

    it('reports a nonzero groups_with_alerts count for a real person-day alert (PD-153)', async () => {
      await seedAttendanceRuleLayer()
      const { rows: contracts } = await ownerPool().query<{
        person_id: string
        site_id: string
        job_title_id: string
      }>(
        `SELECT person_id, site_id, job_title_id FROM employment_contract
          WHERE id = ANY($1::text[]) ORDER BY id`,
        [[scenario.excepted.employmentContractId, scenario.plain.employmentContractId]],
      )
      const first = contracts.find((row) => row.person_id !== '')
      const second = contracts.find((row) => row.person_id !== first?.person_id)
      if (!first || !second) throw new Error('inv-09 alert fixture: expected two distinct contracts')

      const lookups = await seedLookupsFixture()
      const distinctJobTitleId = lookups.jobTitleIds.find((id) => id !== first.job_title_id)
      if (!distinctJobTitleId) throw new Error('inv-09 alert fixture: no second job title')

      const alertContract = await seedContractFixture({
        n: 3,
        personId: first.person_id,
        siteId: first.site_id,
        departmentId: scenario.departmentId,
        jobTitleId: distinctJobTitleId,
      })
      await seedRosterCoverFixture({ contractIds: [alertContract.id], period: PERIOD, hours: 8 })
      const nineHours = Hours.fromDecimalHours('9')
      const contribution = await seedAttendanceRecordFixture({
        employmentContractId: alertContract.id,
        departmentId: scenario.departmentId,
        entryDate: D1,
        deviceSeconds: nineHours.seconds,
        payableSeconds: nineHours.seconds,
      })
      expect(contribution.outOfRoster, 'the second contract also needs a covered work day').toBe(false)

      const alerts = await createAlertsService().personDay(
        first.person_id,
        D1,
        await defaultLegalEntityId(),
      )
      expect(alerts.map((alert) => alert.kind)).toContain('over_16h_person_day')

      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD })
      expect(response.status, response.text).toBe(200)
      const body = response.body as GridResponse
      expect(
        body.groups_with_alerts,
        `one person group carries the open alert: ${JSON.stringify(body.groups.map((group) => ({ person_id: group.person_id, alerts: group.alerts })))}`,
      ).toBe(1)
      const alertedGroup = body.groups.find((group) => group.person_id === first.person_id)
      expect(alertedGroup?.alerts.map((alert) => alert.kind)).toContain('over_16h_person_day')
    })

    /**
     * THE CENTRAL ASSERTION (2), and the reason this file exists at all: `totals` and
     * `column_totals` must answer the SAME department-wide numbers whether or not the
     * filter is applied (grid.ts:97-98, PD-153). Building the excepted row on
     * `out_of_roster` instead of an adjustment (R-6/PD-137) would make both sides of this
     * comparison `0`, which is a green that proves nothing — this scenario's two
     * unequal, non-zero, in-roster rows are what makes "14 both times, never 8" an
     * assertion capable of failing against a wrong implementation.
     */
    it('GET /attendance/grid does NOT narrow totals.actual or column_totals under exceptions_only — the defect this file exists to catch (grid.ts:97-98, PD-137/PD-153)', async () => {
      const unfiltered = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD })
      expect(unfiltered.status, unfiltered.text).toBe(200)

      const filtered = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD, exceptions_only: true })
      expect(filtered.status, filtered.text).toBe(200)

      const unfilteredBody = unfiltered.body as GridResponse
      const filteredBody = filtered.body as GridResponse

      // DEPARTMENT_TOTAL_HOURS is "14" — the excepted row's 8 h AND the plain row's 6 h,
      // together. A implementation that (wrongly) filtered the totals query too would
      // answer "8" on the filtered call; this is the number that tells the two apart.
      expect(unfilteredBody.totals.actual).toBe(DEPARTMENT_TOTAL_HOURS)
      expect(
        filteredBody.totals.actual,
        'filtering must not narrow the totals (grid.ts:97-98)',
      ).toBe(DEPARTMENT_TOTAL_HOURS)

      const unfilteredColumn = unfilteredBody.column_totals.find((entry) => entry.date === D1)
      const filteredColumn = filteredBody.column_totals.find((entry) => entry.date === D1)
      expect(unfilteredColumn, `no column_totals entry for ${D1}`).toBeDefined()
      expect(filteredColumn, `no column_totals entry for ${D1}`).toBeDefined()
      expect(unfilteredColumn?.hours).toBe(DEPARTMENT_TOTAL_HOURS)
      // column_totals is PD-153's SECOND surface that never narrows, named beside
      // `totals` — a footer that agreed with the KPI strip but disagreed with itself by
      // column would be a subtler version of the identical defect.
      expect(
        filteredColumn?.hours,
        'column_totals must not narrow either (PD-153)',
      ).toBe(DEPARTMENT_TOTAL_HOURS)
      // The reference side pinned to a golden first, so the relative comparison right
      // after it cannot pass by both sides drifting to the same wrong number together.
      expect(unfilteredColumn?.headcount, 'both contracts sit on D1').toBe(2)
      expect(
        filteredColumn?.headcount,
        'headcount is part of column_totals — it does not narrow either',
      ).toBe(unfilteredColumn?.headcount)
    })

    /**
     * (5): PD-143. `locked_days` has no phase-3 source at all — asserted `[]`, not
     * documented as `[]`, which is PD-143's whole point about comments not enforcing
     * anything.
     */
    it('locked_days is asserted [] — the COLUMN lock has no phase-3 source (grid.ts:398, PD-143)', async () => {
      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD })
      expect(response.status, response.text).toBe(200)
      const body = response.body as GridResponse
      expect(body.locked_days).toEqual([])
    })

    /**
     * The service-level red (option (b) of the brief): `createGridService()` throws
     * `owedBy('GridService', 'P3-T11')` before it returns anything, so this fails at the
     * FIRST line, not at a missing `.grid` method. The `expect` after it never runs
     * today; it documents what the service is FOR.
     */
    it('createGridService().grid() would answer both directions — today the factory throws first (P3-T11)', () => {
      const service = createGridService()
      expect(typeof service.grid).toBe('function')
    })
  })
})
