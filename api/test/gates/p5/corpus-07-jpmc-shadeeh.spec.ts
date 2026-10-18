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
import { withLegalCoverHours } from '../../corpus/cover-hours.js'

/**
 * `gate.md` §2.3's `corpus-<unit>.spec.ts` × 12 and spec §6.4's procedure end to end
 * for **07/jpmc-shadeeh** (July 2026): load → seed → configure → run → overrides →
 * diff → bucket → report.
 *
 * The unit's expected delta is row 1: the seven monthly rows whose OT link was deleted
 * (system pays +385.5 h), an `asserted` row (bucket (b)). **RED AT THE END OF T26**:
 * the burn-down T27 empties bucket (d); the report under `api/test/corpus/out/` is the
 * deliverable this task leaves behind.
 *
 * **FIXTURE DEFECT (reported, not patched):** this unit's `hours_per_day` is the
 * pattern's required MONTHLY hours (176…248), not a per-day shift length;
 * `withLegalCoverHours` corrects only the in-memory cover length (see
 * `api/test/corpus/cover-hours.ts`). ONE `it()` — PD-147 truncates between tests.
 */
describe('p5 gate · corpus 07/jpmc-shadeeh', () => {
  let entity: CorpusEntity | undefined

  afterAll(async () => {
    await entity?.cleanup()
  })

  it('runs the fixture end to end and finds bucket (d) empty', async () => {
    const unit = loadUnit('07/jpmc-shadeeh')
    expect(unit.available, 'the extracted fixture loads').toBe(true)

    entity = await seedCorpusEntity(unit)
    const inputs = await loadInputs(withLegalCoverHours(unit), entity)
    expect(inputs.seedNotes.some((note) => note.includes('placed 64h of 72h')),
      'SALARY row 32 places its 64 attendance-free roster hours and notes the unplaced 8 h').toBe(true)
    await configureProfile(unit, entity)

    const run = await runUnit(unit, inputs)
    const exceptions = await loadExceptions(unit, entity, run, inputs)
    const diff = diffUnit(unit, run)
    const reportPath = reportUnit(unit, diff, { run, exceptions, inputs })

    const overlaps = await ownerPool().query<{ entry_date: string; leave_type: string }>(
      `SELECT ar.entry_date::text, lt.kind AS leave_type
         FROM leave_request lr
         JOIN leave_type lt ON lt.id = lr.leave_type_id
         JOIN attendance_record ar ON ar.legal_entity_id = lr.legal_entity_id
                                  AND ar.person_id = lr.person_id
                                  AND ar.entry_date BETWEEN lr.from_date AND lr.to_date
        WHERE lr.legal_entity_id = $1 AND lr.status = 'approved'
          AND ar.payable_seconds > 0 AND NOT ar.voided_by_reattribution
        ORDER BY ar.entry_date, lt.kind`,
      [entity.id],
    )
    expect(overlaps.rows, 'the corpus seed must not create paid leave on attended dates').toEqual([])

    const annualPersonKey = unit.inputs.employees.find((employee) => employee.source_row === 32)?.person_key
    expect(annualPersonKey, 'SALARY row 32 annual ledger has a mapped employee').toBeDefined()
    const annualCell = diff.differences.find(
      (difference) => difference.person_key === annualPersonKey && difference.column_code === 'BI',
    )
    const annualProfileAcceptance = unit.profile.accepted_differences.find((entry) => {
      if (typeof entry !== 'object' || entry === null) return false
      const candidate = entry as Record<string, unknown>
      return candidate['person_key'] === annualPersonKey && candidate['column'] === 'BI'
    }) as Record<string, unknown> | undefined
    expect(annualProfileAcceptance?.['reason']).toContain('QA-CQ-LEAVE-OVERLAP')
    expect(annualProfileAcceptance?.['reason']).toContain('JOD 112')
    expect(annualProfileAcceptance?.['reason']).toContain('JOD 14')
    expect(annualProfileAcceptance?.['reason']).toContain('JOD 126')
    expect(annualProfileAcceptance?.['reason']).toContain('JOD 97')
    expect(annualProfileAcceptance?.['reason']).toContain('hidden on main')
    expect(annualProfileAcceptance?.['rule']).toContain('OWNER-Q3')
    const annualException = exceptions.find((entry) => entry.exception.cell === 'BI32')
    expect(annualException, 'BI32 is the hand-entered special leave-pay exception').toMatchObject({
      outcome: 'accepted',
      overrideId: null,
      exception: { kind: 'خاصة', file_value: '29.00', rule_value: '28.06', delta: '0.94' },
    })
    expect(annualException?.message).toContain('not a whole number of seconds')
    expect(annualException?.message).toContain('59657.142857')
    expect(annualCell, 'file BI32 29 JOD, system 112 JOD, delta +83 JOD')
      .toMatchObject({ file: '29', system: '112.00000000000000000000', delta: '83', bucket: 'a' })

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
