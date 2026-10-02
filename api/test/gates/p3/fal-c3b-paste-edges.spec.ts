import {
  Hours,
  MANUAL_ENTRY_MAX_SECONDS,
  gracePolicyParameters,
  roundingParameters,
  type ApplyPasteInput,
  type GridResponse,
  type PasteApplyResult,
  type PasteDiffPreview,
  type PasteInput,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, seedReasonCode, target } from '../../fixtures/p0/index.js'
import { seedContractFixture, type ContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-FAL-C3b-07 and P3-FAL-C3b-08 — two of the twelve falsifiers the C3b review proved
 * nothing in the tree makes (`tasks.md` row P3-FAL-C3b; STATUS.md's sub-wave C record).
 * Orchestrator-owned under PD-191 (a red spec is the orchestrator's step, not a lane's).
 *
 * ## 07 — the discarded cells are COUNTED (PD-265)
 *
 * `grid.ts:528-535`: `total_row_count` = matched cells + `out_of_range_cell_count`, and the
 * toast reads «تم تجاهل M خلية خارج النطاق» off the second number. A 3 × 5 block anchored on
 * the FIRST rendered contract of a two-contract department, on day 29 of a 30-day month, is
 * 15 cells of which exactly 2 rows × 2 days = 4 land on a (contract, day) the grid renders;
 * the other 11 are below the last row or past the month's end. The paragraph that named this
 * falsifier says "anchored on the LAST contract" and "2 rows × 2 days = 4 match" in one
 * breath — those cannot both hold (anchored on the last row only ONE contract row matches),
 * and the arithmetic (15 / 11 / 4) is the pin, so the anchor is the row whose next row is
 * the last one. The rendered order is READ off `GET /attendance/grid` (PD-264 — the paste
 * matches by position over the grid's own build), never restated by this file.
 *
 * ## 08 — the blank cell, the `'0'` cell, and the 24 h boundary (PD-271, PD-272)
 *
 * `spec.md:381` (§2.12): «blank = no record, `0` = a recorded zero — INV-7». PD-271 makes
 * `''` `same` by an explicit branch before parsing (never `invalid` from an exception
 * handler, never a create) and keeps `'0'` a `change` that creates a recorded zero. PD-272
 * makes the ≤ 24 h bound ONE named constant (`MANUAL_ENTRY_MAX_SECONDS`, `record.ts:288`) —
 * `'24'` is exactly on it and must NOT be `invalid`; `'25'` is over it and must be `invalid`
 * with a note naming the bound. The `'24'`/`'25'` pair is what makes the constant
 * load-bearing: with `864_000` in its place every landed test stayed green.
 *
 * ## Golden numbers (CONVENTIONS §5)
 *
 * Every number here is a literal this file chose as INPUT (a 3 × 5 block, day 29, a 30-day
 * month, the four pasted strings) or a count that follows from those inputs by arithmetic a
 * reader can do on paper (15, 11, 4; 0 s; 86_400 s). `MANUAL_ENTRY_MAX_SECONDS` is imported
 * only to pin that `'24'` parses to exactly it — a guard, not the source of an expectation.
 *
 * ## The rule world
 *
 * The apply's create path writes through `GridService.manualEntry` → the payable layer,
 * which resolves rounding and grace (PD-250, PD-275: «a gap, not a default»). The same
 * legal-entity-level rounding + grace_policy pair `paste-diff-applies-nothing.spec.ts`
 * activates is activated here, so a create is refused for no reason this file is about.
 *
 * `api/test/setup.ts`'s `beforeEach` truncates every business table before EACH test
 * (PD-147), so each `it()` builds its own world.
 */

/** April 2026 — a 30-day month, so day 31 does not exist and days 30 → 33 of a five-wide
 *  block straddle the month's end. */
const PERIOD = '2026-04'
const DAYS_IN_PERIOD = 30
const ANCHOR_DAY_07 = 29
const BLOCK_ROWS_07 = 3
const BLOCK_COLS_07 = 5
const BLOCK_CELLS_07 = BLOCK_ROWS_07 * BLOCK_COLS_07
/** Two contracts × the two in-month days (29, 30). */
const MATCHED_CELLS_07 = 2 * 2
const OUT_OF_RANGE_07 = BLOCK_CELLS_07 - MATCHED_CELLS_07

const ANCHOR_DAY_08 = 5
const DATE_BLANK = '2026-04-05'
const DATE_ZERO = '2026-04-06'
const DATE_TWENTY_FOUR = '2026-04-07'
const DATE_TWENTY_FIVE = '2026-04-08'
const PASTED_BLANK = ''
const PASTED_ZERO = '0'
const PASTED_TWENTY_FOUR = '24'
const PASTED_TWENTY_FIVE = '25'
const TWENTY_FOUR_HOURS_SECONDS = 86_400

function departmentOf(contract: ContractFixture): string {
  if (contract.departmentId === null) {
    throw new Error('fal-c3b-paste-edges fixture: seedContractFixture returned a NULL departmentId')
  }
  return contract.departmentId
}

async function activateRoundingAndGrace(): Promise<void> {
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
}

/** The grid's OWN rendered order — every contract row, group by group (PD-264). */
function renderedContractOrder(grid: GridResponse): string[] {
  return grid.groups.flatMap((group) => group.rows.map((row) => row.employment_contract_id))
}

async function recordOn(contractId: string, date: string): Promise<{ id: string; payable_seconds: number; device_seconds: number } | null> {
  const { rows } = await ownerPool().query<{ id: string; payable_seconds: number; device_seconds: number }>(
    `SELECT id, payable_seconds, device_seconds FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, date],
  )
  if (rows.length > 1) throw new Error(`more than one attendance_record on (${contractId}, ${date})`)
  return rows[0] ?? null
}

describe('fal-c3b-paste-edges.spec.ts — P3-FAL-C3b-07 (PD-265) and -08 (PD-271, PD-272)', () => {
  let app: TestApp
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await activateRoundingAndGrace()
    agent = (await app.asStaff()).agent
  })

  it('07 — a 3×5 block on day 29 of a 30-day month over two contracts: total_row_count 15, out_of_range_cell_count 11, the four verdicts sum to 4 (PD-265)', async () => {
    const first = await seedContractFixture({ n: 1 })
    const departmentId = departmentOf(first)
    const second = await seedContractFixture({ n: 2, siteId: first.siteId, departmentId })
    await seedRosterCoverFixture({ contractIds: [first.id, second.id], period: PERIOD, hours: 8 })

    // The rendered order, read off the grid itself — the test does not restate it.
    const gridResponse = await agent.get('/api/attendance/grid').query({ department: departmentId, period: PERIOD })
    expect(gridResponse.status, gridResponse.text).toBe(200)
    const order = renderedContractOrder(gridResponse.body as GridResponse)
    expect(order.toSorted(), 'precondition: the grid renders exactly these two contracts').toEqual(
      [first.id, second.id].toSorted(),
    )
    const anchorContractId = order[0]
    if (anchorContractId === undefined) throw new Error('the grid rendered no rows')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3B07' })

    const block = Array.from({ length: BLOCK_ROWS_07 }, () => Array.from({ length: BLOCK_COLS_07 }, () => '9'))
    const body: PasteInput = {
      department: departmentId,
      period: PERIOD,
      anchor: { employment_contract_id: anchorContractId, day: ANCHOR_DAY_07 },
      block,
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    }
    const response = await agent.post('/api/attendance/paste').send(body)
    expect(response.status, response.text).toBe(200)
    const diff = response.body as PasteDiffPreview

    // grid.ts:528-529 — the block's cell count, matched + discarded.
    expect(diff.total_row_count, 'INV-9: every cell of the block is counted').toBe(BLOCK_CELLS_07)
    // grid.ts:533-535 / PD-265 — the discarded cells, NAMED.
    expect(diff.out_of_range_cell_count).toBe(OUT_OF_RANGE_07)
    expect(diff.rows).toHaveLength(MATCHED_CELLS_07)
    const verdictSum = diff.totals.same + diff.totals.change + diff.totals.locked_conflict + diff.totals.invalid
    expect(verdictSum, 'the four verdicts cover exactly the matched cells').toBe(MATCHED_CELLS_07)
    expect(diff.total_row_count).toBe(diff.rows.length + diff.out_of_range_cell_count)

    // Every matched row names a real contract and an in-month day — never day 31+ of April,
    // never a third contract.
    for (const row of diff.rows) {
      expect([first.id, second.id]).toContain(row.employment_contract_id)
      expect(row.day).toBeGreaterThanOrEqual(ANCHOR_DAY_07)
      expect(row.day).toBeLessThanOrEqual(DAYS_IN_PERIOD)
    }
  })

  it("08 — '' is same and creates nothing; a bare number on a blank day is refused «أدخل الدخول والخروج» (PD-673 R8, superseding INV-7's recorded zero); '25' is invalid naming the 24 h bound (PD-271, PD-272)", async () => {
    const contract = await seedContractFixture({ n: 1 })
    const departmentId = departmentOf(contract)
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })

    // GUARD (CONVENTIONS §5): the parser this file's '24' rides through agrees with the one
    // named constant — a regression in EITHER fails here, distinctly from the verdicts below.
    expect(Hours.fromDecimalHours(PASTED_TWENTY_FOUR).seconds).toBe(TWENTY_FOUR_HOURS_SECONDS)
    expect(MANUAL_ENTRY_MAX_SECONDS, 'record.ts:288 — a day cannot pay more than a day').toBe(TWENTY_FOUR_HOURS_SECONDS)

    // All four days start blank — INV-7: no row at all.
    for (const date of [DATE_BLANK, DATE_ZERO, DATE_TWENTY_FOUR, DATE_TWENTY_FIVE]) {
      expect(await recordOn(contract.id, date), `${date} must start with no record`).toBeNull()
    }

    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'FALC3B08' })

    const body: PasteInput = {
      department: departmentId,
      period: PERIOD,
      anchor: { employment_contract_id: contract.id, day: ANCHOR_DAY_08 },
      block: [[PASTED_BLANK, PASTED_ZERO, PASTED_TWENTY_FOUR, PASTED_TWENTY_FIVE]],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    }
    const previewResponse = await agent.post('/api/attendance/paste').send(body)
    expect(previewResponse.status, previewResponse.text).toBe(200)
    const diff = previewResponse.body as PasteDiffPreview
    expect(diff.rows).toHaveLength(4)
    expect(diff.out_of_range_cell_count).toBe(0)

    const byDate = new Map(diff.rows.map((row) => [row.date, row]))
    const blank = byDate.get(DATE_BLANK)
    const zero = byDate.get(DATE_ZERO)
    const twentyFour = byDate.get(DATE_TWENTY_FOUR)
    const twentyFive = byDate.get(DATE_TWENTY_FIVE)
    expect(blank && zero && twentyFour && twentyFive, 'one row per pasted cell').toBeTruthy()
    if (!blank || !zero || !twentyFour || !twentyFive) return

    // PD-271: a blank cell asserts NOTHING about the day.
    expect(blank.status, "'' is same — an explicit branch, never invalid from a parse failure").toBe('same')
    expect(blank.after).toBeNull()
    // PD-673 R8 SUPERSEDES INV-7's recorded zero ON A BLANK DAY: a bare number is never a
    // time, and a day with no record has no clocks to write. The recorded zero is still
    // reachable — on a day that HAS a record, where the number is an `approved_reduction`
    // (R8) — but it is no longer a way to CREATE a `times_unknown` row from the grid.
    expect(zero.status, "'0' on a blank day is refused — a number is not a time").toBe('invalid')
    expect(zero.note).toBe('أدخل الدخول والخروج — الرقم وحده لا يكفي ليوم بلا سجل')
    expect(zero.parsed_in_at).toBeNull()
    // The 24 h BOUND is unchanged and still guarded above; what changed is that a NUMERIC
    // cell can no longer be the way to reach it. On a blank day `'24'` is refused for the
    // same reason as `'0'`, and 24 h is expressed as the `+` segment form `06:00-06:00+`
    // (gates/inout/twenty-four-hour.spec.ts is the witness for the segment spelling).
    expect(twentyFour.status, "'24' on a blank day is refused like any bare number").toBe('invalid')
    expect(twentyFour.note).toBe('أدخل الدخول والخروج — الرقم وحده لا يكفي ليوم بلا سجل')
    // PD-272: 25 h is over the bound, and the note says which bound. This stays the
    // numeric-bound case, because the bound is checked before the blank-day rule.
    expect(twentyFive.status).toBe('invalid')
    expect(twentyFive.note ?? '', 'the invalid note names the 24 h bound').toMatch(/24/)
    expect(twentyFive.after).toBeNull()

    expect(diff.totals).toEqual({ same: 1, change: 0, locked_conflict: 0, invalid: 3 })

    // APPLY — there is nothing to write. Every non-blank cell in this block is either refused
    // (a bare number on a blank day) or over the bound ('25'), so the diff holds no `change`
    // row and the apply is a no-op that still answers 200. The assertion that matters is
    // the LAST one: PD-673 R8's whole point is that this block writes NOTHING at all, where
    // before it created two `times_unknown` records.
    const applyBody: ApplyPasteInput = {
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: diff.totals.change,
    }
    const applyResponse = await agent.post(`/api/attendance/paste/${diff.diff_id}/apply`).send(applyBody)
    expect(applyResponse.status, applyResponse.text).toBe(200)
    const applied = applyResponse.body as PasteApplyResult
    expect(applied.rows).toHaveLength(0)
    expect(applied.total_row_count).toBe(0)

    // Not one of the four days gains a row — '' stays blank, and a bare number that needed
    // clocks is refused rather than turned into a totals record.
    for (const date of [DATE_BLANK, DATE_ZERO, DATE_TWENTY_FOUR, DATE_TWENTY_FIVE]) {
      expect(await recordOn(contract.id, date), `${date} must carry no record after the apply`).toBeNull()
    }
  })
})
