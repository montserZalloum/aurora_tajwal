import { afterAll, describe, expect, it } from 'vitest'
import { presenceDifferences, PHOSPHATE_FINGERPRINT_IDS } from '../../fixtures/corpus/index.js'
import {
  bucketCounts,
  configureProfile,
  loadUnit,
  reportUnit,
  seedCorpusEntity,
  type CorpusEntity,
} from '../../corpus/harness.js'
import { diffClassification } from '../../corpus/hours-diff.js'
import { phosphatePairGuard, seedFingerprintUnit } from '../../corpus/punches.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12 for **07/transaction-fingerprint**
 * (July 2026).
 *
 * **THIS UNIT HAS NO MONEY AND NO HOURS.** Its sheet is a machine-punch roster: the
 * expected side (`D01`…`D31` = `1`/`0`) is the presence of a check-in on each day, and
 * `profile.column_map` maps every day to `{line_type: null}`. So this spec does NOT run
 * a payslip diff and does NOT go through `loadInputs`' grid seeding: the unit's
 * `inputs.employees[]` carry no `hours_by_day`, so `loadInputs` would seed no attendance
 * and `diffClassification` would read a `day_classification` table nothing wrote.
 *
 * Instead the unit is seeded through the phase-3 corpus path (`seedFingerprintUnit`,
 * `api/test/corpus/punches.ts`; PD-409): the 37 BioTime identities, the 1,560 committed
 * punches, cleaning → `oldest_plausible` pairing → attribution → payable, then the REAL
 * phase-4 scoped run. `diffClassification` reads the machine rule «any check-in that
 * day» as a DISJUNCTION — a `day_classification` row with `actual_seconds > 0` (the
 * paired-shift half) OR an attributed check-in punch (the orphan-in half the pairing
 * state machine cannot form a pair for) — and the unit's expected grid is exactly the
 * file's check-in set. The second arm subsumes the first (a paired day always has its
 * check-in), so what this diff proves is the IMPORT side of the truth: every check-in
 * resolved to the right person on the right Amman date (spec §6.5: «input-truth labels
 * only»); the pairing and classification are asserted by the guards, not by the cells.
 * The result is the harness's `DiffResult`, so `bucketCounts`/`reportUnit` read it
 * unchanged.
 *
 * PD-409 ruling 3: the corpus counts are asserted as GUARDS before the diff — 1,560
 * parsed and 1,557 inserted (1560 = 1557 + 3 natural-key rejections, PD-128), the 45
 * writable duplicate collapses, live pairing ≥ PRD §9's 99 % bar, and PD-129's own
 * 1,054-cell 99.62 % corpus constant — so a wrong seeding is caught before it reports
 * (and before it can look like a classification defect).
 *
 * ONE `it()` — PD-147 truncates between tests.
 */
describe('p5 gate · corpus 07/transaction-fingerprint', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    await entity?.cleanup()
  })

  it('classifies the punch presence and finds bucket (d) empty', async () => {
    const unit = loadUnit('07/transaction-fingerprint')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const seeding = await seedFingerprintUnit(unit, entity)
    await configureProfile(unit, entity)

    // ---- PD-409 ruling 3: the corpus guards, read off the seeded rows ----
    const { rows: batches } = await ownerPool().query<{ row_count: number; inserted_count: number }>(
      'SELECT row_count, inserted_count FROM import_batch WHERE id = $1',
      [seeding.batchId],
    )
    const batch = batches[0]
    expect(batch?.row_count, 'row_count = parsed rows, 1,560 on this corpus (PD-128)').toBe(1560)
    expect(batch?.inserted_count, '1,557 new natural keys — the other 3 are byte-identical').toBe(1557)
    expect(
      seeding.inserted + seeding.alreadyPresent,
      'the closed identity: 1560 = 1557 + 3 (TRANSACTION_JULY_NATURAL_KEY_COLLISIONS)',
    ).toBe(1560)
    expect(
      seeding.duplicatesCollapsed,
      '45 writable same-state collapses — 48 file duplicates less the 3 natural-key rejections (PD-128)',
    ).toBe(45)

    // The classification actually ran: the phase-4 run is what makes the first arm of
    // the presence predicate available (a seeding that skipped it would leave the
    // punch-only reading untested).
    const { rows: dayRows } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM day_classification',
    )
    expect(Number(dayRows[0]?.n), 'the phase-4 run wrote day_classification rows').toBeGreaterThan(0)

    const pairing = await phosphatePairGuard(seeding.batchId)
    expect(pairing.total, 'the Phosphate population × July days: 34 × 31 (PD-129/PD-131)').toBe(1054)
    // PD-129's 99.6 % is the VERIFICATION UNIT's number (the corpus's own 4
    // `presenceDifferences()`, below). The live engine's rate is the state-machine
    // pairing this phase ships, so — exactly as `gates/p3/pairing-rate.spec.ts` does —
    // the guard asserts PRD §9's ≥ 99 % bar and the observed rate is recorded (PD-177).
    expect(
      pairing.matched / pairing.total,
      `pairing matched ${pairing.matched}/${pairing.total}: ${pairing.detail.join('; ')}`,
    ).toBeGreaterThanOrEqual(0.99)
    seeding.notes.push(
      `pairing cells matched ${pairing.matched}/${pairing.total} on the live state machine ` +
        `(PD-129's corpus constant is 1050/1054); unpaired: ${pairing.detail.join('; ') || 'none'}`,
    )

    // PD-129's corpus constant: the verification unit's four differences over the
    // 1,054-cell Phosphate denominator = 99.62 % ("99.6 % observed").
    const corpusDifferences = presenceDifferences()
    const corpusCells = PHOSPHATE_FINGERPRINT_IDS.length * 31
    expect(corpusDifferences).toHaveLength(4)
    expect((corpusCells - corpusDifferences.length) / corpusCells).toBeCloseTo(0.9962, 3)

    // ---- the diff and the report ----
    const diff = await diffClassification(unit, seeding.people)
    const reportPath = reportUnit(unit, diff, {
      inputs: { leaveLedgers: [], unknownChannels: [], seedNotes: seeding.notes },
    })

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
