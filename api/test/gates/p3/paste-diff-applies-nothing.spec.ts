import type { Agent } from 'supertest'
import {
  Hours,
  type ApplyPasteInput,
  type GridResponse,
  type PasteApplyResult,
  type PasteDiffPreview,
  type PasteInput,
} from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPasteService } from '../../../src/operations/attendance/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, type ContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedDailySheetFixture,
  type AttendanceRecordFixture,
} from '../../fixtures/p3/attendance-records.js'
import { gracePolicyParameters, roundingParameters } from '@tajwal/contracts'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, target } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:60` — «a 456 × 31 paste returns a diff with `same / change / locked_conflict /
 * invalid` rows and **zero writes**; applying writes only the `change` rows, each with an
 * adjustment carrying the paste reason». CONVENTIONS §4:76-77 states the law this file is
 * the whole of: *"No bulk change without a preview: paste returns a diff … A bulk endpoint
 * that only says 'ok' is a defect"* beside *"Aggregates … state their row count (`INV-9`)"*.
 * `spec.md:361-368` (§2.12) and `spec.md:439` (§4's own paste row) restate the same shape;
 * PRD.md:2164 calls a paste *"the single fastest way to overwrite a month"* and PRD.md:2170
 * is where 456 × 31 = 14,136 comes from.
 *
 * ## What this file is really guarding
 *
 * A grid paste is 14,136 cells committed in one gesture — more person-days than the entire
 * shutdown roster reviews in a week. `grid.ts:418`, verbatim: *"the FIRST CALL WRITES
 * NOTHING"* (the brief that named this file quoted this as "IT WRITES NOTHING" in capitals;
 * that exact capitalised sentence belongs to `suggestQuerySchema`'s doc block at
 * `grid.ts:595`, a different endpoint — corrected here rather than propagated). Making that
 * sentence true, rather than aspirational, is this file's only job, and CONVENTIONS §4 says
 * how to prove it: not by reading the diff response and trusting its shape, but by taking a
 * BEFORE-image of every record the paste could touch, calling the endpoint, and re-reading
 * the SAME rows afterwards. `expect(response.status).toBe(200)` plus a plausible-looking
 * diff body proves nothing about writes — a service that both classified correctly AND
 * quietly wrote every row would pass that test and fail this phase's whole reason for
 * existing (CONVENTIONS §4's "a bulk endpoint that only says ok is a defect" cuts both ways:
 * a preview that DOES is the same defect wearing a diff instead of an "ok").
 *
 * ## The four row kinds
 *
 *   · **same** — the pasted value equals what is stored, compared through the VALUE TYPE,
 *     never as text. `api/test/gates/p1/price-list-preview-diff.spec.ts:15-38` is the
 *     landed precedent for this exact defect shape in this codebase (STATUS.md:212's
 *     Wave-1 review: *"the price-list diff compared money as text, reporting rate changes
 *     that never happened"* — a plain review finding, not a PD; the brief that named this
 *     file cited it as "PD-96", which is a different, unrelated ruling — the refresh-queue
 *     consumed-at decision, `DECISIONS.md:203` — corrected here). That file's own
 *     `SEEDED_SPELLED_SHORT` (`:55-63`) pastes `'2.5'` over a stored `'2.5000'`; this file's
 *     SAME row pastes `'8.50'` over a stored `'8.5'` for the identical reason: textually
 *     different, numerically identical once read through `Hours`.
 *   · **change** — the only kind APPLY may write. Every other kind must survive apply
 *     untouched.
 *   · **invalid** — a cell that cannot be a duration at all (here, a stray label a
 *     supervisor's paste dragged in from an adjacent column — not a number, not `HH:mm` –
 *     `HH:mm`).
 *   · **locked_conflict** — R-14/`DECISIONS.md:336` (PD-143) rules its source, and the
 *     ruling is two-sided: **the CELL lock is a signed `daily_sheet` (migration `0305`),
 *     and that IS a phase-3 source** (`seedDailySheetFixture`, `api/test/fixtures/p3/
 *     attendance-records.ts:1559`); **the COLUMN lock (`GridResponse.locked_days`,
 *     `grid.ts:398`) has no phase-3 source at all** and is asserted `[]`, never invented.
 *     This file's locked day is built with `seedDailySheetFixture`, never with a hand-rolled
 *     `daily_sheet` INSERT, and its pasted value (`'10'`) is deliberately a perfectly
 *     ordinary, valid number — `grid.ts:466-469`'s own precedence rule (`locked_conflict >
 *     invalid > change > same`) says a locked day is reported locked *"even when the pasted
 *     value is also nonsense"*, and a locked day with a VALID value is the sharper test of
 *     that precedence than one where locked and invalid could be confused for the same
 *     defect. `PD-143` names this file BY NAME as one of the two places the `locked_days =
 *     []` half is enforced (the other is `inv-09-grid-totals.spec.ts`, already landed,
 *     whose own boundary note at its header says the two files "were both named … because
 *     each has its own GridResponse-shaped surface, not because either re-proves the
 *     other"); this file's own `locked_days` check below calls `GET /attendance/grid`
 *     independently, on the SAME department/period, exactly as PD-143 asks and inv-09
 *     already does on its own scenario.
 *
 * PD-137/R-6 is a precondition, not a detail: `seedRosterCoverFixture` covers the whole
 * month for the one contract below. Without it, `0301:235-297`'s AFTER INSERT/UPDATE
 * STATEMENT trigger lands every date `out_of_roster = true`, `record.ts:648-653`'s
 * `PayableOutOfRosterGate` withholds the whole day, and «same» and «change» would both be
 * computed against a column of zeroes — the false green R-6's own text names. `outOfRoster`
 * is asserted on both seeded records below, never assumed.
 *
 * ## The contract wins over the prose (R-24, `DECISIONS.md` T03a ruling)
 *
 * Every request/response shape below is read from `grid.ts`'s Zod schemas and exported
 * types (`pasteSchema:436`, `PasteDiffRow:471`, `PasteDiffPreview:512`,
 * `applyPasteSchema:557`, `PasteApplyResult:571`), never from `spec.md` §4's prose table —
 * checked, and unlike R-24's three named slips (`mismatchQuerySchema`, `PUT
 * /travel-matrix`, `POST /sync/outbox`), the paste row at `spec.md:439` and `grid.ts`
 * agree on shape here; there is no fourth slip to correct. Both HTTP paths below carry the
 * `/api` prefix (`support/app.ts:125`, CONVENTIONS §4).
 *
 * ## Golden numbers (CONVENTIONS §5 — chosen by this file, not corpus, not implementation)
 *
 * Paste is a UI mechanism with no BioTime/FILO corpus behind it, so — exactly as
 * `queue-sla-per-kind.spec.ts` and `inv-09-grid-totals.spec.ts` do for their own non-corpus
 * scenarios — every number below is a literal this file picked. `SAME_SEEDED_HOURS` (`:200`)
 * and `CHANGE_BEFORE_HOURS` (`:210`) are safe to FORMAT through `Hours.fromSeconds` because
 * the seconds value being formatted is a literal this file already chose and SEEDED — the
 * same precedented shape as `inv-09-grid-totals.spec.ts:226-229`.
 *
 * `CHANGE_AFTER_SECONDS`/`CHANGE_AFTER_HOURS` are NOT that shape: they are what
 * `PasteService.apply` must WRITE after PARSING `CHANGE_PASTED_TEXT` (`'9'`), and the only
 * decimal-hours parser in this repo is `Hours.fromDecimalHours` (`money.ts:231-238`) — the
 * exact function `apply` will call on that exact input. Deriving the expectation by calling
 * that same function on that same input would route both sides of this file's central write
 * assertion through one function, making it blind to a bug IN that function (a `floor`
 * instead of a `round`, a `mul(3660)` typo) — precisely what CONVENTIONS §5 rules out:
 * *"golden numbers come from the corpus, never from the implementation … a test that asserts
 * a number the implementer computed is not a test."* So `CHANGE_AFTER_SECONDS` is the plain
 * literal `32_400` (9 h × 3600 s) and `CHANGE_AFTER_HOURS` is the plain literal `'9'`; that
 * `Hours.fromDecimalHours` agrees with those literals is pinned separately, as its own GREEN
 * guard assertion, in "already enforced by 0301/0305, the fixtures, and `Hours` itself"
 * below — a future parser regression then goes red THERE, distinctly from a real write-path
 * defect, instead of moving the goalposts along with the bug.
 *
 * `Hours.fromSeconds(30_600).toDecimalHours().toString()` is `"8.5"` and
 * `Hours.fromSeconds(28_800).toDecimalHours().toString()` is `"8"` — verified directly
 * against `decimal.js` (the library `Dec` wraps) before being written in as constants.
 *
 * ## Scale (why this file does not seed 14,136 cells)
 *
 * `gate.md`'s row states the 456 × 31 SCALE the FEATURE must meet; `perf/paste.perf.ts`
 * (wave 9, `gate.md` §4) is the file that measures it, under `< 3 s`, and asserts the
 * response shape first per PD-149. This is a RED correctness spec, not a budget spec, and
 * `setup.ts` truncates every business table before EACH test (PD-147) — a corpus-scale
 * fixture bought once in `beforeAll` would be gone before the first `it()`. One contract,
 * one roster-covered month and two pre-existing records exercise all four row kinds
 * honestly at a size cheap enough to re-seed in `beforeEach` for every case; R-21's
 * one-`it()`-per-import exception is for the six files reading the BioTime/FILO corpus
 * (`c1`, `c3`, `no-silent-cleaning`, `pairing-rate`, `c5`, `c6`) and does not apply here.
 *
 * ## Where the red comes from
 *
 * `AttendanceGridModule` (`api/src/operations/attendance/attendance-grid.module.ts`) is
 * registered `{ controllers: [] }` by the orchestrator — every `/api/attendance/*` call
 * below 404s in the real error envelope, which is why `expect(response.status,
 * response.text).toBe(200)` is written against the FUTURE 200, not a present-tense 404:
 * that assertion fails today for the sanctioned reason and turns green, unedited, the day
 * P3-T11c registers the controller. `createPasteService()`
 * (`api/src/operations/attendance/paste.factories.ts:6-7`) throws `owedBy('PasteService',
 * 'P3-T11c')` before returning anything, which is this file's second sanctioned red. Every
 * OTHER assertion below — the roster-cover precondition, the seeded `outOfRoster` flags,
 * the signed `daily_sheet`, the empty adjustment counts — is behaviour `0301`/`0305`'s
 * migrations and the fixtures already enforce, and is expected to be, and must stay, GREEN.
 *
 * ## Boundaries — what this file does NOT re-prove
 *
 * `roster-day-grain.spec.ts` (landed) owns the roster walk itself; `seedRosterCoverFixture`
 * is called here only so the SAME/CHANGE rows are non-vacuous, never to re-derive what a
 * covered day's hours should be. `inv-09-grid-totals.spec.ts` (landed) owns the
 * `exceptions_only` totals-filter pairing and asserts `locked_days = []` on its OWN
 * two-contract scenario; this file shares PD-143's ruling but builds no shared fixture with
 * it. `suggested-fill-12h.spec.ts` owns `POST /attendance/suggest` and Ctrl+D's المقترح —
 * paste's own from-to form (`spec.md:367`'s `"06:00-18:00"` cells) is likewise out of
 * scope here: every pasted cell below is a bare decimal-hours string, because the four row
 * KINDS gate.md's row is about do not need the from-to parser to be exercised honestly, and
 * a spec that reached for it anyway would be proving `parsed_in_at`/`parsed_out_at`, a
 * different field this file never touches. `manual-from-to.spec.ts` owns
 * `POST /attendance/manual`'s totals path (PD-140); this file's INVALID/LOCKED days are
 * left as genuinely blank records (no `attendance_record` at all — INV-7), never as a
 * numeric-cell-on-blank-day CREATE, which is a `change`-row concern this file's single
 * CHANGE case (an edit to an EXISTING record) does not need in order to prove the four-way
 * classification or the write boundary. `Idempotency-Key` replay (CONVENTIONS §4) is a
 * platform-level convention with its own gate and is not re-tested per endpoint here.
 *
 * ## Cost, and why `beforeEach` re-seeds for every case (PD-147)
 *
 * One contract, one `seedRosterCoverFixture` call, two `attendance_record` rows and one
 * `daily_sheet` row — not a corpus-scale fixture — so re-seeding it before every `it()`
 * costs milliseconds and buys assertions that do not depend on `it()` execution order,
 * exactly as `inv-09-grid-totals.spec.ts` reasons for its own comparable scenario.
 */

// ───────────────────────────────────────────────────────────────────── the scenario

const PERIOD = '2026-04'

/** Contiguous days — `block` is one row wide (one contract) and four columns wide. */
const D_SAME = 10
const D_CHANGE = 11
const D_INVALID = 12
const D_LOCKED = 13
const DATE_SAME = '2026-04-10'
const DATE_CHANGE = '2026-04-11'
const DATE_INVALID = '2026-04-12'
const DATE_LOCKED = '2026-04-13'

/** 8.5 h, stored — `Hours.fromSeconds(30_600).toDecimalHours().toString()` is `"8.5"`. */
const SAME_SEEDED_SECONDS = 30_600
const SAME_SEEDED_HOURS = Hours.fromSeconds(SAME_SEEDED_SECONDS).toDecimalHours().toString()
/**
 * The `price-list-preview-diff.spec.ts:55-63`-shaped defect, restated for hours: textually
 * `'8.50' !== '8.5'`, but `Hours.fromDecimalHours('8.50').seconds === 30_600` — the exact
 * value already stored. A text compare reports this as `change`; the value type does not.
 */
const SAME_PASTED_TEXT = '8.50'

/** 8 h, stored — the CHANGE row's "before". */
const CHANGE_BEFORE_SECONDS = 28_800
const CHANGE_BEFORE_HOURS = Hours.fromSeconds(CHANGE_BEFORE_SECONDS).toDecimalHours().toString()
const CHANGE_PASTED_TEXT = '9'
/**
 * The write `PasteService.apply` must produce after PARSING `CHANGE_PASTED_TEXT` — a plain
 * literal (9 h × 3600 s), never `Hours.fromDecimalHours(CHANGE_PASTED_TEXT)`: that is the same
 * parser `apply` itself will call on this same input, so deriving the expectation from it
 * would let a bug IN the parser travel silently into the write assertion below (see "Golden
 * numbers" above; CONVENTIONS §5). The parser is pinned separately, as a GUARD, in the green
 * describe below — a regression there fails the guard, not this constant.
 */
const CHANGE_AFTER_SECONDS = 32_400
const CHANGE_AFTER_HOURS = '9'

/** Not a number, not an `HH:mm`–`HH:mm` range — a stray label, the way a real paste drags one in. */
const INVALID_PASTED_TEXT = 'قيد المراجعة'

/**
 * A perfectly ORDINARY, valid duration — deliberately not garbage. `grid.ts:466-469`'s own
 * precedence rule is that a locked day is reported locked "even when the pasted value is
 * also nonsense"; pasting a VALID value here is the sharper test of that precedence, because
 * a garbage value on a locked day could pass for either `invalid` or `locked_conflict`.
 */
const LOCKED_PASTED_TEXT = '10'

const PASTE_REASON_NOTE = 'لصق من إكسل — مطابقة مع كشف المشرف الورقي'
let pasteReasonCodeId = ''

type Scenario = {
  contractId: string
  departmentId: string
  siteId: string
  same: AttendanceRecordFixture
  change: AttendanceRecordFixture
}

/** `seedContractFixture` types `departmentId` as `string | null` (`0301:39` makes the COLUMN
 *  nullable); narrowed loudly rather than asserted past with `!`, as `inv-09-grid-totals.spec.ts`
 *  does for the identical reason. */
function departmentOf(contract: ContractFixture): string {
  if (contract.departmentId === null) {
    throw new Error(
      'paste-diff-applies-nothing fixture setup: the contract has no department_id — ' +
        'seedContractFixture defaults to org.openDepartmentId, so something upstream overrode it',
    )
  }
  return contract.departmentId
}

async function seedScenario(): Promise<Scenario> {
  const contract = await seedContractFixture({ n: 1 })
  const departmentId = departmentOf(contract)

  // R-6/PD-137 — mandatory precondition. Without roster cover every date below lands
  // out_of_roster and PayableOutOfRosterGate withholds the whole day to zero.
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })

  const same = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId,
    entryDate: DATE_SAME,
    deviceSeconds: SAME_SEEDED_SECONDS,
    payableSeconds: SAME_SEEDED_SECONDS,
    // PD-673 R8: the day carries a REAL segment, so R8's base — the day's EFFECTIVE SEGMENT
    // SECONDS — is the seeded number. Without one the row is a legacy `times_unknown` totals
    // record whose base is 0, and every pasted number is a raise from zero.
    segmentSeconds: SAME_SEEDED_SECONDS,
  })
  const change = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId,
    entryDate: DATE_CHANGE,
    deviceSeconds: CHANGE_BEFORE_SECONDS,
    payableSeconds: CHANGE_BEFORE_SECONDS,
    segmentSeconds: CHANGE_BEFORE_SECONDS,
  })

  // R-14/PD-143 — the CELL lock is a signed daily_sheet, in phase 3. DATE_INVALID and
  // DATE_SAME/DATE_CHANGE carry none; only DATE_LOCKED does.
  await seedDailySheetFixture({
    departmentId,
    siteId: contract.siteId,
    sheetDate: DATE_LOCKED,
    status: 'supervisor_signed',
  })

  return { contractId: contract.id, departmentId, siteId: contract.siteId, same, change }
}

function pasteBody(scenario: Scenario): PasteInput {
  return {
    department: scenario.departmentId,
    period: PERIOD,
    anchor: { employment_contract_id: scenario.contractId, day: D_SAME },
    // Row-major, ONE row (one contract — see the scale note above): block[0][c] is the
    // cell `c` days to the right of the anchor, i.e. days D_SAME..D_SAME+3 (grid.ts:441-455).
    block: [[SAME_PASTED_TEXT, CHANGE_PASTED_TEXT, INVALID_PASTED_TEXT, LOCKED_PASTED_TEXT]],
    exceptions_only: false,
    reason_code_id: pasteReasonCodeId,
    note: PASTE_REASON_NOTE,
  }
}

// ───────────────────────────────────────────────────────────────────── DB read-backs

type RecordSnapshot = {
  payableSeconds: number
  deviceSeconds: number
  version: number
  updatedAt: string
}

/** Read off the table directly — never off a fixture's return value or the diff response. */
async function snapshotRecord(recordId: string): Promise<RecordSnapshot> {
  const { rows } = await ownerPool().query<{
    payable_seconds: number
    device_seconds: number
    version: number
    updated_at: string
  }>(
    `SELECT payable_seconds, device_seconds, version, updated_at::text AS updated_at
       FROM attendance_record WHERE id = $1`,
    [recordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`paste-diff-applies-nothing: no attendance_record ${recordId}`)
  return {
    payableSeconds: row.payable_seconds,
    deviceSeconds: row.device_seconds,
    version: row.version,
    updatedAt: row.updated_at,
  }
}

async function countRecordsOnDates(departmentId: string, dates: readonly string[]): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count FROM attendance_record
      WHERE department_id = $1 AND entry_date = ANY($2::date[])`,
    [departmentId, dates],
  )
  return Number(rows[0]?.count ?? '0')
}

async function countAdjustments(recordId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM attendance_adjustment WHERE attendance_record_id = $1',
    [recordId],
  )
  return Number(rows[0]?.count ?? '0')
}

// ─────────────────────────────────────────────────────────────────────── the file

describe('paste diff/apply · a preview that writes nothing is the whole control (gate.md:60)', () => {
  let scenario: Scenario

  beforeEach(async () => {
    pasteReasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PASTE' })
    // PD-270 (7 Sep 2026): the `change` row raises 28,800 → 32,400 s, ABOVE the device's own
    // seconds, so the apply writes it as a `discretion` and `GridService.adjust` resolves the
    // BR-16 ceiling from `grace_policy` first — a world with no rule layer answers
    // `409 NoRuleResolves` (errors.ts: «a gap, not a default»), which is the control working.
    // Found by the P3-T11c lane, which refused to weaken the kind rule to force a green.
    // The same legal-entity-level rounding + grace_policy world `grace-vs-discretion.spec.ts`
    // activates (its `activateGraceAndRounding`): the exact-seconds rounding default and
    // 1.0 h grace ceiling. The latter admits this file's 1 h discretion; 32,400 s also
    // stays unchanged under every supported explicit rounding step.
    await seedRuleTemplates()
    const ruleSet = await seedDraftRuleSet({
      rules: [
        {
          kind: 'rounding',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: 0,
          templateId: templateId('rounding'),
          parameters: roundingParameters.parse({}),
        },
        {
          kind: 'grace_policy',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: 0,
          templateId: templateId('grace_policy'),
          parameters: gracePolicyParameters.parse({}),
        },
      ],
    })
    await activateSeededRuleSet(ruleSet.id)
    scenario = await seedScenario()
  })

  describe('already enforced by 0301/0305, the fixtures, and Hours itself — leave these GREEN', () => {
    it('CHANGE_AFTER_SECONDS/HOURS are pinned against the real parser, not used as its source (CONVENTIONS §5)', () => {
      // This is the GUARD the comment above CHANGE_AFTER_SECONDS promises, not the write
      // assertion — the write assertion is `changeAfter.payableSeconds` in the RED describe
      // below, and it compares the table to the LITERAL, never to this call. This test instead
      // pins `Hours.fromDecimalHours` (money.ts:231-238), the parser `PasteService.apply` will
      // run on `CHANGE_PASTED_TEXT`, against that same literal — so a parser regression (a
      // `floor` instead of a `round`, a `mul(3660)` typo) goes red HERE, not silently inside a
      // write assertion that would have moved with the very bug it exists to catch.
      expect(
        Hours.fromDecimalHours(CHANGE_PASTED_TEXT).seconds,
        'the pasted cell must name exactly CHANGE_AFTER_SECONDS',
      ).toBe(CHANGE_AFTER_SECONDS)
      expect(
        Hours.fromDecimalHours(CHANGE_PASTED_TEXT).toDecimalHours().toString(),
        'the pasted cell must format to exactly CHANGE_AFTER_HOURS',
      ).toBe(CHANGE_AFTER_HOURS)
    })

    it('both seeded records are genuinely IN roster — asserted, never assumed (R-6/PD-137)', () => {
      // If either came back true, PayableOutOfRosterGate would withhold it to
      // payable_seconds = 0 and every SAME/CHANGE assertion below would compare zeroes.
      expect(scenario.same.outOfRoster).toBe(false)
      expect(scenario.change.outOfRoster).toBe(false)
      expect(scenario.same.payableSeconds).toBe(SAME_SEEDED_SECONDS)
      expect(scenario.change.payableSeconds).toBe(CHANGE_BEFORE_SECONDS)
    })

    it('the locked day carries a SIGNED daily_sheet; no other date in the department does (R-14/PD-143)', async () => {
      const { rows } = await ownerPool().query<{ sheet_date: string; status: string }>(
        'SELECT sheet_date::text AS sheet_date, status FROM daily_sheet WHERE department_id = $1',
        [scenario.departmentId],
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]?.sheet_date).toBe(DATE_LOCKED)
      expect(rows[0]?.status).toBe('supervisor_signed')
    })

    it('the invalid/locked dates start with no record (INV-7 blank), and neither seeded record starts with an adjustment', async () => {
      expect(await countRecordsOnDates(scenario.departmentId, [DATE_INVALID, DATE_LOCKED])).toBe(0)
      expect(await countAdjustments(scenario.same.id)).toBe(0)
      expect(await countAdjustments(scenario.change.id)).toBe(0)
    })
  })

  describe('the read-and-write surface is P3-T11\'s own — RED until it ships', () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(async () => {
      // Fully permitted (every code in api/test/authz/matrix.ts) so a 403 can never
      // masquerade as the 404 this file's assertions are actually about.
      agent = (await app.asStaff()).agent
    })

    it('POST /api/attendance/paste classifies same/change/invalid/locked_conflict through the VALUE TYPE, never as text, and states its own row count (INV-9)', async () => {
      const response = await agent.post('/api/attendance/paste').send(pasteBody(scenario))
      expect(response.status, response.text).toBe(200)
      const diff = response.body as PasteDiffPreview

      // grid.ts:508-509/532 — a preview always says so, in the response itself.
      expect(diff.written).toBe(false)
      expect(diff.department_id).toBe(scenario.departmentId)
      expect(diff.anchor).toEqual({ employment_contract_id: scenario.contractId, day: D_SAME })

      // INV-9: `rows` here is never paginated — it is every cell of the block — so
      // `total_row_count` (grid.ts:518, "cells in the block, not rows on this page") and
      // `rows.length` must agree, and both must be 4 (one row × four columns).
      expect(diff.rows).toHaveLength(4)
      expect(diff.total_row_count).toBe(4)
      // grid.ts:544 — Record<PasteRowStatus, number>, one count per verdict, all four keys.
      expect(diff.totals).toEqual({ same: 1, change: 1, locked_conflict: 1, invalid: 1 })

      const sameRow = diff.rows.find((row) => row.day === D_SAME)
      expect(sameRow, `no diff row for day ${D_SAME} (same)`).toBeDefined()
      if (!sameRow) return
      expect(sameRow.status).toBe('same')
      expect(sameRow.raw).toBe(SAME_PASTED_TEXT)
      expect(sameRow.before).toBe(SAME_SEEDED_HOURS)
      // grid.ts:482 — "null when nothing parsed (invalid) OR NOTHING WOULD CHANGE": a same
      // row changes nothing, so applying it sets nothing.
      expect(sameRow.after, 'same means nothing would change (grid.ts:482)').toBeNull()
      expect(sameRow.record_id).toBe(scenario.same.id)

      const changeRow = diff.rows.find((row) => row.day === D_CHANGE)
      expect(changeRow, `no diff row for day ${D_CHANGE} (change)`).toBeDefined()
      if (!changeRow) return
      expect(changeRow.status).toBe('change')
      expect(changeRow.before).toBe(CHANGE_BEFORE_HOURS)
      expect(changeRow.after).toBe(CHANGE_AFTER_HOURS)
      expect(changeRow.record_id).toBe(scenario.change.id)
      // grid.ts:485 — "Always set for a non-same row."
      expect(changeRow.note, 'every non-same row carries a note (grid.ts:485)').not.toBeNull()

      const invalidRow = diff.rows.find((row) => row.day === D_INVALID)
      expect(invalidRow, `no diff row for day ${D_INVALID} (invalid)`).toBeDefined()
      if (!invalidRow) return
      expect(invalidRow.status).toBe('invalid')
      expect(invalidRow.raw).toBe(INVALID_PASTED_TEXT)
      // grid.ts:480 — "null = the cell is blank today — INV-7" — no record on this date.
      expect(invalidRow.before, 'no record on this date (INV-7 blank)').toBeNull()
      expect(invalidRow.after, 'nothing parsed (grid.ts:482)').toBeNull()
      expect(invalidRow.record_id).toBeNull()
      expect(invalidRow.note).not.toBeNull()

      const lockedRow = diff.rows.find((row) => row.day === D_LOCKED)
      expect(lockedRow, `no diff row for day ${D_LOCKED} (locked_conflict)`).toBeDefined()
      if (!lockedRow) return
      // grid.ts:466-469's precedence: locked_conflict wins even though '10' is a perfectly
      // valid, ordinary duration — the point of this row (see the header).
      expect(lockedRow.status).toBe('locked_conflict')
      expect(lockedRow.raw).toBe(LOCKED_PASTED_TEXT)
      expect(lockedRow.before, 'no record on this date either (INV-7 blank)').toBeNull()
      expect(lockedRow.record_id).toBeNull()
      expect(lockedRow.note).not.toBeNull()
    })

    it('locked_days is asserted [] on THIS department/period too — the COLUMN lock has no phase-3 source here either (DECISIONS.md:336, PD-143)', async () => {
      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: scenario.departmentId, period: PERIOD })
      expect(response.status, response.text).toBe(200)
      const body = response.body as GridResponse
      expect(body.locked_days).toEqual([])
    })

    it('POST /api/attendance/paste writes NOTHING — measured against a before-image, not assumed ("the FIRST CALL WRITES NOTHING", grid.ts:418)', async () => {
      const beforeSame = await snapshotRecord(scenario.same.id)
      const beforeChange = await snapshotRecord(scenario.change.id)
      const blankBefore = await countRecordsOnDates(scenario.departmentId, [DATE_INVALID, DATE_LOCKED])
      expect(blankBefore).toBe(0)

      const response = await agent.post('/api/attendance/paste').send(pasteBody(scenario))
      expect(response.status, response.text).toBe(200)

      // THE CENTRAL ASSERTION. Not "the diff body looks right" — the underlying rows,
      // re-read from the table the preview is supposed to have left alone, field for field.
      expect(await snapshotRecord(scenario.same.id)).toEqual(beforeSame)
      expect(await snapshotRecord(scenario.change.id)).toEqual(beforeChange)
      expect(
        await countRecordsOnDates(scenario.departmentId, [DATE_INVALID, DATE_LOCKED]),
        'a preview must never CREATE a record either — a numeric cell on a blank day is a candidate, not a write',
      ).toBe(0)
      expect(await countAdjustments(scenario.same.id)).toBe(0)
      expect(await countAdjustments(scenario.change.id)).toBe(0)
    })

    it('POST /api/attendance/paste/{diff_id}/apply writes ONLY the change row, carries the paste reason on its adjustment, and leaves same/blank days untouched', async () => {
      const beforeSame = await snapshotRecord(scenario.same.id)
      const beforeChange = await snapshotRecord(scenario.change.id)

      const previewResponse = await agent.post('/api/attendance/paste').send(pasteBody(scenario))
      expect(previewResponse.status, previewResponse.text).toBe(200)
      const diff = previewResponse.body as PasteDiffPreview

      const reasonCodeId = pasteReasonCodeId
      const applyBody: ApplyPasteInput = {
        reason_code_id: reasonCodeId,
        note: PASTE_REASON_NOTE,
        expected_change_count: diff.totals.change,
      }
      // Guards the guard: this scenario has exactly one `change` row (D_CHANGE). If a
      // future implementation classified differently, this line — not a mismatched
      // `expected_change_count` 409 three lines down — is where that would surface.
      expect(applyBody.expected_change_count).toBe(1)

      const applyResponse = await agent
        .post(`/api/attendance/paste/${diff.diff_id}/apply`)
        .send(applyBody)
      expect(applyResponse.status, applyResponse.text).toBe(200)
      const applied = applyResponse.body as PasteApplyResult

      // grid.ts:573 — "Only the change rows — one entry each."
      expect(applied.rows).toHaveLength(1)
      expect(applied.total_row_count).toBe(applied.rows.length)
      // grid.ts:586 — "The same four counts as the preview." Pinned against the literal
      // too, not only against `diff.totals` — a service that miscounted BOTH calls the
      // same (wrong) way would satisfy a bare `toEqual(diff.totals)` alone.
      expect(applied.totals).toEqual({ same: 1, change: 1, locked_conflict: 1, invalid: 1 })
      expect(applied.totals).toEqual(diff.totals)

      const appliedRow = applied.rows[0]
      expect(appliedRow, 'apply answered zero rows for a diff with one change row').toBeDefined()
      if (!appliedRow) return
      expect(appliedRow.record_id).toBe(scenario.change.id)
      // The change day already had a record — grid.ts:582's "created: false … adjusted one".
      expect(appliedRow.created).toBe(false)
      expect(appliedRow.before).toBe(CHANGE_BEFORE_HOURS)
      expect(appliedRow.after).toBe(CHANGE_AFTER_HOURS)

      // The write, re-read off the table — never trusted from the response alone.
      const changeAfter = await snapshotRecord(scenario.change.id)
      expect(changeAfter.payableSeconds).toBe(CHANGE_AFTER_SECONDS)
      // device_seconds is court evidence (record.ts's own module header: "nothing … may
      // change it") — a paste correction moves what is PAYABLE, never what the machine said.
      expect(changeAfter.deviceSeconds).toBe(beforeChange.deviceSeconds)
      // 0301:308-336's attendance_record_touch(): payable_seconds is DELIBERATELY excluded
      // from the seven-column version-bump list ("a rounding rule activating … would bump
      // every version"), so an adjustment that only moves payable_seconds must NOT bump
      // version — only updated_at (set unconditionally, same lines) moves.
      expect(changeAfter.version, '0301:308-336 excludes payable_seconds from the version bump').toBe(
        beforeChange.version,
      )
      expect(changeAfter.updatedAt).not.toBe(beforeChange.updatedAt)

      // The untouched control: byte for byte, nothing moved.
      expect(await snapshotRecord(scenario.same.id)).toEqual(beforeSame)
      expect(await countRecordsOnDates(scenario.departmentId, [DATE_INVALID, DATE_LOCKED])).toBe(0)

      const { rows: changeAdjustments } = await ownerPool().query<{
        reason_code_id: string | null
        note: string | null
        from_seconds: number
        to_seconds: number
      }>(
        `SELECT reason_code_id, note, from_seconds, to_seconds
           FROM attendance_adjustment WHERE attendance_record_id = $1`,
        [scenario.change.id],
      )
      expect(changeAdjustments, 'the change row must carry exactly one adjustment').toHaveLength(1)
      expect(
        changeAdjustments[0]?.reason_code_id,
        'the paste reason travels onto the adjustment, not a fixed literal (spec.md:367)',
      ).toBe(reasonCodeId)
      expect(changeAdjustments[0]?.note).toBe(PASTE_REASON_NOTE)
      // 0301:170-171 (`from_seconds`/`to_seconds` NOT NULL) — the adjustment must record
      // the actual move, not just carry a reason beside an unrelated pair. An adjustment
      // with the right reason but the wrong from→to would otherwise still pass this test.
      expect(changeAdjustments[0]?.from_seconds).toBe(CHANGE_BEFORE_SECONDS)
      expect(changeAdjustments[0]?.to_seconds).toBe(CHANGE_AFTER_SECONDS)

      expect(
        await countAdjustments(scenario.same.id),
        'the untouched same row must carry NO adjustment',
      ).toBe(0)
    })
  })
})

describe('paste diff/apply · the service itself — RED until P3-T11 (owedBy)', () => {
  it('createPasteService().preview()/.apply() would both work — today the factory throws first', () => {
    const service = createPasteService()
    expect(typeof service.preview).toBe('function')
    expect(typeof service.apply).toBe('function')
  })
})
