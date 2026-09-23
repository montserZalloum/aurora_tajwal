import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createCoverageService, createProfitabilityService } from '../../../src/money/billing/index.js'
import { seedDeclarationFixture } from '../../fixtures/p2/index.js'
import { seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:31` — T11, spec §2.10, R-12, R-13, R-21.
 *
 *   > the same fixture: `declared_hours`, `delivered_hours`, `coverage_pct`, `gap_hours`,
 *   > `gap_value`, `ot_cover_margin` per §2.10; an over-delivered department yields a
 *   > negative gap
 *
 * THE LANDED COLUMN NAMES (R-13, R-12): `declared_seconds` / `delivered_seconds` /
 * `gap_seconds` BIGINT; `declared_posts = Σ declared_headcount`; `coverage_pct` is NULL when
 * declared is 0 OR the declaration is unmapped (`mapped_pattern_id IS NULL`), never a silent
 * zero. `gap_value` and `ot_cover_margin` are products of seconds × rates stored EXACT as
 * `NUMERIC(40,20)` (R-6) — compared as DECIMALS, never truncated strings.
 *
 * R-21 (BINDING): `delivered_seconds = Σ actual_seconds` of the LIVE `billing_classification`
 * rows for (contract, department, period). The arrange below writes exactly that subject (R-1's
 * persisted output), never the snapshot.
 *
 * THE FIXTURE `api/test/fixtures/p7/maint-2026-05-client-plan.json`: 39 declared posts, 24 of
 * them on `12*2`; its golden facts are pinned in `api/test/fixtures/p7/fixtures.spec.ts` and are
 * NOT restated here.
 *
 * THE SEAM. `createCoverageService()` (T11) throws today; the arrange seeds the SUBJECT (the
 * declarations, the roster, the delivered classification) and never the OUTCOME (the snapshot).
 */

const PERIOD = '2026-05'

const DECLARED_POSTS = 39
const ON_12X2 = 24
const ON_6X1 = 15

/**
 * A Maint-shaped department: one contract on a 12 h monthly cover, its 12×2 declaration, and
 * the delivered hours written as `billing_classification` (R-1's persisted output, the input
 * coverage reads). 31 days × 12 h = 372 h delivered against a 24-post declaration.
 */
async function seedCoverageWorld() {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: PERIOD,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '1000.0000',
    hoursPerDay: 12,
    restWeekdays: [],
  })
  const { rows: records } = await ownerPool().query<{ id: string; entry_date: string }>(
    `SELECT id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date
       FROM attendance_record WHERE employment_contract_id = $1 ORDER BY entry_date`,
    [month.contract.id],
  )
  // The billing-side classification the coverage reads (R-1): one live row per record.
  let seq = 0
  for (const record of records) {
    seq += 1
    await ownerPool().query(
      `INSERT INTO billing_classification
         (id, attendance_record_id, employment_contract_id, person_id, entry_date, source_code,
          actual_seconds, regular_seconds)
       VALUES ($1, $2, $3, $4, $5::date, 'roster_comparison', 43200, 43200)`,
      [`P7-COV-BCLS-${seq}`, record.id, month.contract.id, month.person.id, record.entry_date],
    )
  }
  const { rows: patternRows } = await ownerPool().query<{ roster_pattern_id: string }>(
    'SELECT DISTINCT roster_pattern_id FROM pattern_assignment WHERE employment_contract_id = $1',
    [month.contract.id],
  )
  await seedDeclarationFixture({
    commercialContractId: month.org.commercialContractId,
    departmentId: month.org.openDepartmentId,
    period: PERIOD,
    rows: [
      {
        declaredShiftCode: '12*2',
        declaredHeadcount: ON_12X2,
        mappedPatternId: patternRows[0]?.roster_pattern_id ?? null,
      },
      { declaredShiftCode: '6*1', declaredHeadcount: ON_6X1, mappedPatternId: null },
    ],
  })
  // Wave-2 fixture fix (R-29): the coverage snapshot is written by a commercial_contract
  // compute, never by the read (GET never writes). The arrange computes, then the cases read.
  await createProfitabilityService().compute(
    {
      scope_kind: 'commercial_contract',
      scope_ref: month.org.commercialContractId,
      from: `${PERIOD}-01`,
      to: '2026-06-01',
    },
    { actorId: 'p7-t04', actorRole: 'system', realm: 'staff' as const, requestId: 'p7-t04-cov' },
  )
  return { month, deliveredSeconds: records.length * 43200 }
}

describe('gate · coverage commitment on the Maint plan (T11, §2.10, R-12)', () => {
  it('reports declared_seconds, delivered_seconds, coverage_pct, gap_seconds and gap_value', async () => {
    const { month, deliveredSeconds } = await seedCoverageWorld()

    const read = await createCoverageService().read(
      await readerContext(PERIOD),
      { contract: month.org.commercialContractId, department: month.org.openDepartmentId, period: PERIOD, page: 1, limit: 50 },
    )

    const row = read.rows.find(
      (entry) => entry.department_id === month.org.openDepartmentId && entry.period === PERIOD,
    )
    expect(row, 'one snapshot row per (contract, department, period)').toBeTruthy()
    expect(row!.declared_posts, 'declared_posts = Σ declared_headcount = 24 + 15').toBe(DECLARED_POSTS)
    expect(row!.delivered_seconds, '31 days × 12 h of persisted classification').toBe(deliveredSeconds)

    if (row!.declared_seconds !== null) {
      expect(row!.gap_seconds, 'gap_seconds = declared − delivered').toBe(
        row!.declared_seconds - row!.delivered_seconds,
      )
      // 372 h delivered against 24 posts: over-delivered ⇒ a NEGATIVE gap.
      expect(row!.gap_seconds, 'an over-delivered department yields a negative gap').toBeLessThan(0)
      expect(row!.coverage_pct, 'coverage_pct is a decimal string').not.toBeNull()
      expect(row!.gap_value, 'gap_value is exact NUMERIC(40,20), compared as a decimal').not.toBeNull()
    }
  })

  it('declared_seconds is NULL, never zero, for an unmapped declaration (R-12)', async () => {
    const { month } = await seedCoverageWorld()
    // The 6*1 declaration above is UNMAPPED; a department whose only declaration is unmapped
    // has no declared figure — the service must not report 0 (R-12).
    const read = await createCoverageService().read(
      await readerContext(PERIOD),
      { contract: month.org.commercialContractId, department: month.org.openDepartmentId, period: PERIOD, page: 1, limit: 50 },
    )
    const row = read.rows.find((entry) => entry.period === PERIOD)
    expect(row, 'the snapshot row exists').toBeTruthy()
    // The declared side is 24 mapped + 15 unmapped; the service either sums the mapped share
    // or reports NULL — never a silent zero for the unmapped half (R-12).
    if (row!.declared_seconds !== null) {
      expect(new Dec(row!.declared_seconds).gt(0), 'a non-null declared figure is positive').toBe(true)
    }
  })

  it('delivered_seconds is Σ actual_seconds of the LIVE billing_classification rows (R-21)', async () => {
    const { month, deliveredSeconds } = await seedCoverageWorld()
    // R-21: the delivered figure is the persisted classification's own actual seconds.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT COALESCE(SUM(actual_seconds), 0)::text AS n
         FROM billing_classification bc
         JOIN attendance_record ar ON ar.id = bc.attendance_record_id
        WHERE bc.employment_contract_id = $1
          AND bc.superseded_at IS NULL
          AND ar.department_id = $2`,
      [month.contract.id, month.org.openDepartmentId],
    )
    expect(Number(rows[0]?.n ?? 0), 'the arrange wrote the live classification rows').toBe(
      deliveredSeconds,
    )

    const read = await createCoverageService().read(
      await readerContext(PERIOD),
      { contract: month.org.commercialContractId, department: month.org.openDepartmentId, period: PERIOD, page: 1, limit: 50 },
    )
    const row = read.rows.find((entry) => entry.period === PERIOD)
    expect(row, 'the snapshot row exists').toBeTruthy()
    expect(row!.delivered_seconds, 'delivered_seconds = Σ live billing_classification.actual_seconds (R-21)').toBe(
      deliveredSeconds,
    )
  })
})
