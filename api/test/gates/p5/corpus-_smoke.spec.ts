import { existsSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import {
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
 * IT DOES NOT ASSERT bucket (d) = 0, and this is deliberate. `_smoke`'s `expected.json`
 * carries DISPLAY precision (`"576.9230"`, `"576.92"`) — the §4.5 golden as it is shown in
 * the workbook — while PD-401 item 4 (and spec §6.4) compare `payslip_line.exact_amount`
 * at `1e-9`. The twelve extracted units carry full precision (`"455.64435483870966"`), so
 * exact_amount is the right currency there; `_smoke` predates that decision. Asserting
 * `d = 0` here would force the harness to truncate the real units back to display precision
 * — bending the harness to make a control green, which PD-401 forbids. The control's job is
 * to reach the diff with every cell; the twelve units' reports carry the real numbers.
 *
 * PD-147: ONE `it()`.
 */
describe('p5 gate · corpus _smoke (control)', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    await entity?.cleanup()
  })

  it('runs the _smoke fixture end to end, collecting every expected cell', async () => {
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
  }, 120_000)
})
