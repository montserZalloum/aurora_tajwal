import { afterAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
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

/** 05/cementra-main — see `corpus-05-maint.spec.ts` for the header. EXPECTED RED (bucket (d)) at P5-T26. */
describe('p5 gate · corpus 05/cementra-main', () => {
  let entity: CorpusEntity | undefined
  afterAll(async () => {
    await entity?.cleanup()
  })

  it('runs 05/cementra-main end to end and writes its reconciliation report', async () => {
    const unit = loadUnit('05/cementra-main')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(unit, entity)
    await configureProfile(unit, entity)
    const run = await runUnit(unit, inputs)
    const exceptions = await loadExceptions(unit, entity, run, inputs)
    const sickHoursCell = exceptions.find((entry) => entry.exception.cell === 'BF60')
    expect(sickHoursCell?.outcome, 'BF60 is a declared sick-hours input, not leave-pay money').toBe('accepted')
    const sickPerson = inputs.months[unit.inputs.employees[32]!.person_key]!.person.id
    const { rows: sickLines } = await ownerPool().query<{ seconds: string }>(
      `SELECT COALESCE(SUM(l.quantity_seconds), 0)::text AS seconds
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
         JOIN leave_type lt ON lt.id = l.leave_type_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2
          AND l.line_type = 'leave_pay' AND lt.kind = 'sick'`,
      [run.runId, sickPerson],
    )
    expect(sickLines[0]?.seconds, 'only the 48 h with attendance-free dates are seeded').toBe('172800')
    const diff = diffUnit(unit, run)
    const reportPath = reportUnit(unit, diff, { run, exceptions, inputs })

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
