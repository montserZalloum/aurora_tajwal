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
 * 05/shutdown — see `corpus-05-maint.spec.ts` for the header. 456 employees and a
 * two-half free-date cycle; EXPECTED RED (bucket (d)) at P5-T26. The generous timeout is
 * for seeding/classifying/running 456 people and collecting 18k expected cells.
 */
describe('p5 gate · corpus 05/shutdown', () => {
  let entity: CorpusEntity | undefined
  afterAll(async () => {
    await entity?.cleanup()
  })

  it('runs 05/shutdown end to end and writes its reconciliation report', async () => {
    const unit = loadUnit('05/shutdown')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)
    const run = await runUnit(unit, inputs)
    const exceptions = await loadExceptions(unit, entity, run, inputs)
    const diff = diffUnit(unit, run)
    const reportPath = reportUnit(unit, diff, { run, exceptions, inputs })

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 3_600_000)
})
