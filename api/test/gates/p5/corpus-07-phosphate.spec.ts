import { afterAll, describe, expect, it } from 'vitest'
import {
  bucketCounts,
  configureProfile,
  diffUnit,
  loadExceptions,
  loadInputs,
  loadUnit,
  reportUnit,
  runUnit,
  seedCorpusEntity,
  type CorpusEntity,
} from '../../corpus/harness.js'
import { withLegalCoverHours } from '../../corpus/cover-hours.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12 and spec §6.4's procedure end to end
 * for **07/phosphate** (July 2026, machine-backed 99.6 %): load → seed → configure →
 * run → overrides → diff → bucket → report.
 *
 * The unit's expected delta is row 6 (`computed_from_fixture`): the file's fixed leave
 * denominator ÷240 against the system's basic denominator (monthly ÷248, shifts
 * ÷المطلوب). **RED AT THE END OF T26**; the report under `api/test/corpus/out/` is the
 * deliverable. ONE `it()` — PD-147 truncates between tests.
 *
 * **FIXTURE DEFECT (reported, not patched):** this unit's `hours_per_day` is the
 * pattern's required MONTHLY hours (168…324), not a per-day shift length;
 * `withLegalCoverHours` corrects only the in-memory cover length (see
 * `api/test/corpus/cover-hours.ts`).
 */
describe('p5 gate · corpus 07/phosphate', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    await entity?.cleanup()
  })

  it('runs the fixture end to end and finds bucket (d) empty', async () => {
    const unit = loadUnit('07/phosphate')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(withLegalCoverHours(unit), entity)
    await configureProfile(unit, entity)

    const run = await runUnit(unit, inputs)
    const exceptions = await loadExceptions(unit, entity, run, inputs)
    const diff = diffUnit(unit, run)
    const reportPath = reportUnit(unit, diff, { run, exceptions, inputs })

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
