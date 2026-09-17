import { afterAll, describe, expect, it } from 'vitest'
import {
  bucketCounts,
  configureProfile,
  diffUnit,
  loadInputs,
  loadUnit,
  runUnit,
  seedCorpusEntity,
  type CorpusEntity,
  type CorpusUnit,
} from '../../corpus/harness.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12, and spec §6.4's procedure end to end:
 *
 *   > load → seed a corpus legal entity → configure profile → run → diff → bucket
 *
 * **THIS FILE'S NAME IS THE REAL UNIT'S (`corpus-05-maint`): T27 grows it into the
 * full 05/maint gate.** Today it runs the hand-written three-row `_smoke` fixture —
 * one monthly 8 h with one absence (the §4.5 golden: basic 576.9230, net 576.92), one
 * perfect-attendance monthly (600.0000) and one يوميات 8 h × 20 d at personal_hourly
 * 1.2500 (200.0000) — because the real maint extraction is T24's.
 *
 * **ONE `it()`** (PD-147: `truncateAll()` runs before every TEST, so a spec that seeds
 * once and asserts across several `it()`s loses its world between them).
 *
 * **RED TODAY, AT `runUnit`.** `loadUnit` → `seedCorpusEntity` → `loadInputs` →
 * `configureProfile` all complete; `runUnit` calls `createPayrollRunService()` which
 * throws `PayrollRunService is not implemented yet — P5-T05 owes it`. The assertions
 * are written against the future engine (bucket (d) empty), never as
 * `expect(throws)` — a smoke that asserted the absence of the engine would be green
 * forever.
 */

describe('p5 gate · corpus 05/maint (smoke)', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    // `legal_entity` survives truncateAll(); cleanup() is explicit (support/app.ts pattern).
    await entity?.cleanup()
  })

  it('runs the _smoke fixture end to end and finds bucket (d) empty', async () => {
    const unit: CorpusUnit = loadUnit('_smoke')
    expect(unit.available, 'the hand-written fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)

    // RED HERE: `createPayrollRunService()` throws
    // `PayrollRunService is not implemented yet — P5-T05 owes it`.
    const run = await runUnit(unit, inputs)
    const diff = diffUnit(unit, run)

    expect(bucketCounts(diff).d, 'a (d) item anywhere blocks the phase').toBe(0)
  })
})
