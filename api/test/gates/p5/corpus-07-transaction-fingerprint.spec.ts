import { afterAll, describe, expect, it } from 'vitest'
import {
  bucketCounts,
  configureProfile,
  loadInputs,
  loadUnit,
  reportUnit,
  seedCorpusEntity,
  type CorpusEntity,
} from '../../corpus/harness.js'
import { diffClassification } from '../../corpus/hours-diff.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12 for **07/transaction-fingerprint**
 * (July 2026).
 *
 * **THIS UNIT HAS NO MONEY AND NO HOURS.** Its sheet is a machine-punch roster: the
 * expected side (`D01`…`D31` = `1`/`0`) is the presence of a check-in on each day, and
 * `profile.column_map` maps every day to `{line_type: null}`. So this spec does NOT run
 * a payslip diff: `loadInputs` seeds the persons/contracts and the phase-4
 * classification, and `diffClassification` (`api/test/corpus/hours-diff.ts`) compares
 * `Dnn` against the classification's own per-day row existence — the machine rule «any
 * check-in that day». The result is the harness's `DiffResult`, so
 * `bucketCounts`/`reportUnit` read it unchanged.
 *
 * **RED AT THE END OF T26**; the report under `api/test/corpus/out/` is the deliverable.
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
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)

    const diff = await diffClassification(unit, inputs.months)
    const reportPath = reportUnit(unit, diff)

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
