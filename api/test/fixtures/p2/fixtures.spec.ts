import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import {
  MAY,
  MAY_PH_BLOCK,
  PHOSPHATE,
  PHOSPHATE_FIXTURE_SHA256,
  applyPublicHolidays,
  corpusMonth,
  phosphateFixtureSha256,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedCycleFixture,
  seedDeclarationFixture,
  seedFlipEventFixture,
  seedHolidayFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedSpecialPeriodFixture,
  seedTransitionDayOverrideFixture,
  weekdayMonth,
} from './index.js'

/**
 * The p2 fixture module's own test, and it lives here rather than in `gates/p2/` on
 * purpose: `gate.md` §2 enumerates that directory file by file, and a file sitting in it
 * that the gate does not name makes the enumeration wrong.
 *
 * Thirty phase-2 specs build their world through `fixtures/p2/index.ts`. If `corpusMonth`
 * or `applyPublicHolidays` were wrong, every one of them would be asserting confidently
 * about a world that is not the corpus's — and they would agree with each other while doing
 * it, which is the worst way for a suite to be wrong. So the two arithmetic helpers are
 * checked against three corpus rows whose totals are stated in `requirements.md` §10, and
 * the builders are made to construct one whole rostering world end to end.
 *
 * It is green today and must stay green: unlike the specs it serves, nothing here is
 * waiting on an implementation.
 */
describe('p2 fixtures', () => {
  it('loads the corpus fixture at its committed checksum', () => {
    expect(phosphateFixtureSha256()).toBe(PHOSPHATE_FIXTURE_SHA256)
    expect(PHOSPHATE.range.days).toBe(403)
    expect(PHOSPHATE.patterns.A1?.monthly_hours_2026).toEqual([
      168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174, 168,
    ])
  })

  it('builds Cementra M for May 2026 from the corpus shape', () => {
    const days = weekdayMonth(MAY, {
      hours: 8,
      restWeekdays: [5],
      publicHolidays: MAY_PH_BLOCK,
    })
    expect(requiredSecondsOf(days) / 3600, 'المطلوب excludes the PH days').toBe(168)
    expect(rosterSecondsOf(days) / 3600, 'roster_hours keeps them at their own hours').toBe(208)
    expect(
      days.find((d) => d.date === '2026-05-29')?.day_kind,
      'a rest Friday inside the block stays rest (PD-66)',
    ).toBe('rest')
  })

  it('builds GAS1 for May 2026 and lays the holiday block over it (PD-66)', () => {
    // GAS's 4-on/4-off, blocks {1}, {6–9}, {14–17}, {22–25}, {30–31}. The workbook stamps
    // PH across ALL SIX of 25–30 on this row, but 26–29 belong to GAS2's block and GAS1
    // would have rested them — so only 25 and 30 convert.
    const shape = corpusMonth(MAY, [
      12, null, null, null, null, 12, 12, 12, 12, null, null, null, null,
      12, 12, 12, 12, null, null, null, null, 12, 12, 12, 12,
      null, null, null, null, 12, 12,
    ])
    const days = applyPublicHolidays(shape, MAY_PH_BLOCK)
    expect(requiredSecondsOf(days) / 3600, 'GAS1 May = 13 × 12 h, the corpus AK6').toBe(156)
    expect(
      rosterSecondsOf(days) / 3600,
      'plus the two scheduled days the block took — 25 and 30 — and not the four it did not',
    ).toBe(180)
    expect(days.filter((d) => d.day_kind === 'public_holiday').map((d) => d.date)).toEqual([
      '2026-05-25',
      '2026-05-30',
    ])
  })

  it('seeds a whole rostering world', async () => {
    const org = await seedOrgFixture()
    const shifts = await seedShiftTypesFixture()
    const cycles = await seedCycleFixture({ siteId: org.siteId, shifts })
    const pattern = await seedPatternFixture({
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code: 'M',
      days: weekdayMonth(MAY, { hours: 8, restWeekdays: [5], shiftTypeId: shifts.officeId }),
    })
    const assignment = await seedAssignmentFixture({
      rosterPatternId: pattern.id,
      validFrom: '2026-05-01',
    })
    const holidays = await seedHolidayFixture({
      recognitions: [
        {
          commercialContractId: org.commercialContractId,
          recognised: true,
          billingTreatment: 'as_holiday',
        },
      ],
    })
    const window = await seedSpecialPeriodFixture({ scopeRef: org.siteId })
    const flip = await seedFlipEventFixture({
      effectiveFrom: '2026-05-14',
      scopeRef: assignment.employmentContractId,
      newPatternId: pattern.id,
    })
    const override = await seedTransitionDayOverrideFixture({
      employmentContractId: assignment.employmentContractId,
      date: '2026-05-14',
      seconds: 12 * 3600,
      outgoingSeconds: 6 * 3600,
      incomingSeconds: 6 * 3600,
      incomingPatternId: pattern.id,
      flipEventId: flip.id,
    })
    const declarations = await seedDeclarationFixture({
      commercialContractId: org.commercialContractId,
      departmentId: org.openDepartmentId,
      rows: [{ declaredShiftCode: 'D', dutyString: '12*2', declaredHeadcount: 24 }],
    })

    expect(cycles.fixedMorningId).toBeTruthy()
    expect(holidays.holidayIds).toHaveLength(6)
    expect(window.validFrom).toBe('2026-02-18')
    expect(override.id).toBeTruthy()
    expect(declarations.ids).toHaveLength(1)

    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM pattern_day WHERE roster_pattern_id = $1',
      [pattern.id],
    )
    expect(Number(rows[0]?.count ?? '0')).toBe(31)
  })

  it('refuses a transition-day override written outside a flip', async () => {
    const org = await seedOrgFixture()
    const pattern = await seedPatternFixture({ siteId: org.siteId, code: 'M2', days: [] })
    const assignment = await seedAssignmentFixture({ rosterPatternId: pattern.id })
    const flip = await seedFlipEventFixture({
      effectiveFrom: '2026-05-14',
      scopeRef: assignment.employmentContractId,
      newPatternId: pattern.id,
    })
    await expect(
      ownerPool().query(
        `INSERT INTO transition_day_override
           (id, employment_contract_id, date, seconds, day_kind, rule_applied,
            incoming_pattern_id, outgoing_seconds, incoming_seconds, flip_event_id)
         VALUES ('TDX', $1, '2026-05-14', 43200, 'work', 'split_at_handover', $2, 21600, 21600, $3)`,
        [assignment.employmentContractId, pattern.id, flip.id],
      ),
    ).rejects.toThrow(/written only by the flip confirm/)
  })
})
