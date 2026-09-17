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
  type CorpusUnit,
} from '../../corpus/harness.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12, and spec §6.4's procedure end to end,
 * for the real 05/maint fixture: load → seed → configure → run → exceptions → diff →
 * bucket → report (PD-401).
 *
 * **EXPECTED RED at P5-T26** (the burn-down is T27): the point of this wave is that the
 * spec REACHES the diff and writes `api/test/corpus/out/<unit>-<runId>.md`; bucket (d)
 * is what T27 drives to zero. ONE `it()` (PD-147: `truncateAll()` runs before every test).
 */
describe('p5 gate · corpus 05/maint', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    // The default entity survives truncateAll(); cleanup() restores the gate setting.
    await entity?.cleanup()
  })

  it('runs 05/maint end to end and writes its reconciliation report', async () => {
    const unit: CorpusUnit = loadUnit('05/maint')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)
    const run = await runUnit(unit, inputs)
    const exceptions = await loadExceptions(unit, entity, run, inputs)
    const diff = diffUnit(unit, run)
    const reportPath = reportUnit(unit, diff, { run, exceptions, inputs })

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
