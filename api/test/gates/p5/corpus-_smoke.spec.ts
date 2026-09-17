import { existsSync } from 'node:fs'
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

/**
 * The hand-written `_smoke` fixture, kept running as the harness's own control: it proves
 * the harness still loads → seeds → configures → runs → collects → diffs → reports end to
 * end (spec §6.2's «a fixture that passes Python and fails TypeScript is impossible»).
 *
 * **IT ASSERTS `d = 0`, LIKE EVERY UNIT (PD-403 ruling 5).** `_smoke/expected.json` was
 * regenerated at full precision from the engine's own arithmetic, documented in
 * `api/test/corpus/units/_smoke/README.md`:
 *
 *   · احمد   AM = 600 × (200 + 40 × 25/26) ÷ 248 = 576.923076923076923076…;
 *            BQ = trunc(AM − 45, 2) = 531.92  (the settlement's 2-dp).
 *   · حسام   AM = 600.0000; BQ = 555.00.
 *   · عوني   AM = (160 ÷ 8) × 1.25 = 25.0000; BQ = trunc(25 − 0.09375, 2) = 24.90.
 *
 * PD-147: ONE `it()`.
 */
describe('p5 gate · corpus _smoke (control)', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    await entity?.cleanup()
  })

  it('runs the _smoke fixture end to end with bucket (d) empty', async () => {
    const unit = loadUnit('_smoke')
    expect(unit.available, 'the hand-written fixture loads').toBe(true)
    const expectedCells = Object.keys(unit.expected.cells).length

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)
    const run = await runUnit(unit, inputs)
    const exceptions = await loadExceptions(unit, entity, run, inputs)
    const diff = diffUnit(unit, run)
    const reportPath = reportUnit(unit, diff, { run, exceptions, inputs })

    expect(run.lines.length, 'every expected cell yields a collected line').toBe(expectedCells)
    expect(existsSync(reportPath), `report written: ${reportPath}`).toBe(true)
    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 120_000)
})
