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
    expect(inputs.seedNotes.some((note) => note.includes('skipped positively attended date(s) 2026-07-26')),
      'Annual row 39 records the skipped attended date in the seed notes').toBe(true)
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

    const annualLedgers = Array.isArray(unit.inputs.leave_ledgers)
      ? unit.inputs.leave_ledgers as Array<Record<string, unknown>>
      : []
    const annualPersonKey = String(annualLedgers.find(
      (ledger) => ledger['source_sheet'] === 'Annual' && ledger['source_row'] === 39,
    )?.['person_key'] ?? '')
    expect(annualPersonKey, 'Annual row 39 has a mapped employee').not.toBe('')
    const annualCells = diff.differences.filter(
      (difference) => difference.person_key === annualPersonKey && ['BG', 'BH'].includes(difference.column_code),
    )
    expect(annualCells
      .map(({ column_code, file, system, delta, bucket }) => [column_code, file, system, delta, bucket])
      .toSorted(([left], [right]) => String(left).localeCompare(String(right))),
    'documented Annual row 39 cells BG39 and BH39 are accepted with their file/system values')
      .toEqual([
        ['BG', '6', '0', '-6', 'c'],
        ['BH', '27.670000000000005', '0', '-27.670000000000005', 'c'],
      ])

    expect(bucketCounts(diff).d, `report: ${reportPath}`).toBe(0)
  }, 1_200_000)
})
