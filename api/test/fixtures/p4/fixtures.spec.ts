import { describe, expect, it } from 'vitest'
import {
  AUTHORISATION_CASES,
  AUTHORISATION_CASES_SHA256,
  AUTHORED_FIXTURES,
  CORPUS_GRIDS,
  GRID_CEMENTRA_MAIN,
  GRID_CEMENTRA_MAIN_SHA256,
  GRID_CEMENTRA_OTHER,
  GRID_CEMENTRA_OTHER_SHA256,
  GRID_GAS_SHA256,
  GRID_JPMC_SHADEEH,
  GRID_JPMC_SHADEEH_SHA256,
  GRID_PHOSPHATE,
  GRID_PHOSPHATE_SHA256,
  OVERLAPPING_TIMED_RECORDS,
  OVERLAPPING_TIMED_RECORDS_SHA256,
  PH_CROSSING_NIGHT,
  PH_CROSSING_NIGHT_SHA256,
  STANDARD_DAY_COHORT,
  STANDARD_DAY_COHORT_SHA256,
  TOTALS_ONLY_DAY,
  TOTALS_ONLY_DAY_SHA256,
  dayBucketSums,
  gridRowByName,
} from './index.js'

/**
 * The phase-4 fixtures' own test (P4-T01). It lives beside them rather than in
 * `gates/p4/` for the reason `fixtures/p2/fixtures.spec.ts` gives: the gate
 * enumerates that directory file by file, and an unnamed file makes the
 * enumeration wrong.
 *
 * What it proves, per the task's done-when: every JSON loads; the spec.md §6
 * shape and the provenance hold; and the workbook-derived controls RECONCILE —
 * JPMC's seven monthly rows total 385.5 h of engine overtime, Cementra main's
 * يوميات rows total 2,586 OT h, and Cementra-other's person/contract evidence
 * totals 496 h — each DERIVED from the stored row and cell data, never from a
 * metadata constant the extractor wrote down.
 *
 * **This file is green today and must stay green.** Nothing here waits on an
 * implementation; every corpus assertion is a statement about the customer
 * workbooks, settled by `tools/corpus/extract-grid.py` at extraction time.
 */

describe('p4 fixtures', () => {
  it('loads all ten at their committed checksums', () => {
    expect(GRID_JPMC_SHADEEH_SHA256).toBe('92c1fe9a949cffd8ba61de684743e10c202b51f0b7658e7870fca2714bbabd68')
    expect(GRID_CEMENTRA_OTHER_SHA256).toBe('43230e757b243986e916ebe09b2e24920fdd9730288142f8671b30dbae097b0f')
    expect(GRID_PHOSPHATE_SHA256).toBe('08d9c75da9f04a5ecd231dba5bf93269c584e4bc0be9269e89a7337b789dca12')
    expect(GRID_GAS_SHA256).toBe('d618956577c1a3bf7c8db2ec8e9b8dc5f43fbed3adf7349e7b0b3e95c761bc19')
    expect(GRID_CEMENTRA_MAIN_SHA256).toBe('9a75dcdee162317df214968dfac162200d3bf116f781a3d538cde7aa3aebb192')
    expect(PH_CROSSING_NIGHT_SHA256).toBe('abc34ceff63757171b88cd123bd78220e145dc84a3470ac743d88509db3cec67')
    expect(STANDARD_DAY_COHORT_SHA256).toBe('7f707a38b9033ccf76273abfd2aa2a555f34ca72af1a7a8c062556c8d0ff0baf')
    expect(AUTHORISATION_CASES_SHA256).toBe('59c44bcc0ebd2fddc4900af38f94d525763bb22c39d4b38ab081fc4b5067f02c')
    expect(TOTALS_ONLY_DAY_SHA256).toBe('b1eb7b6d090b21e71fe7c7006ae3d2d5e24d9517cfdf174188df68af629f5856')
    expect(OVERLAPPING_TIMED_RECORDS_SHA256).toBe('accce8ac842ff40363fc94575608e8ef1095a3eb35b7cd38d5c12242b12852a9')
  })

  describe('the five corpus grids', () => {
    it('carry the spec §6 shape with full provenance', () => {
      const expectedRows: Record<string, number> = {
        '07-jpmc-shadeeh': 27,
        '05-cementra-other': 12,
        '07-phosphate': 40,
        '05-gas': 17,
        '05-cementra-main': 61,
      }
      for (const grid of CORPUS_GRIDS) {
        expect(grid.origin, `${grid.unit} is corpus`).toBe('corpus')
        expect(grid.generated_by).toBe('tools/corpus/extract-grid.py')
        expect(grid.rows, `${grid.unit} row count`).toHaveLength(expectedRows[grid.unit] ?? -1)
        // Provenance: the workbook, its checksum, the two sheets, the columns.
        expect(grid.source.workbook.endsWith('.xlsx')).toBe(true)
        expect(grid.source.workbook_path).toBe(`docs/files-sent-from-them/${grid.source.workbook}`)
        expect(grid.source.workbook_sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(grid.source.salary_sheet).toBe('SALARY')
        expect(grid.source.engine_sheet).toBe('الدوام')
        expect(grid.provenance.salary_columns.overtime).toBe('AN')
        expect(grid.provenance.engine_blocks.roster).toContain('FM:GQ')
        expect(grid.provenance.label_warning).toContain('labels')
        for (const row of grid.rows) {
          expect(row.days, `${grid.unit} ${row.person} has the full month`).toHaveLength(31)
          expect(row.days[0]?.date).toBe(`${grid.period}-01`)
          expect(row.days[30]?.date).toBe(`${grid.period}-31`)
          for (const day of row.days) {
            expect(['work', 'rest', 'public_holiday']).toContain(day.roster_kind)
            expect(day.expected.basic).toEqual(expect.any(Number))
          }
        }
        // The dates are contiguous — the month's own days, in order.
        for (const row of grid.rows.slice(0, 1)) {
          for (let d = 1; d < 31; d += 1) {
            expect(row.days[d]?.date).toBe(`${grid.period}-${String(d + 1).padStart(2, '0')}`)
          }
        }
      }
    })

    it('keeps blank cells apart from written zeroes (INV-7 evidence)', () => {
      // Every grid contains at least one genuinely BLANK day cell.
      for (const grid of CORPUS_GRIDS) {
        const blanks = grid.rows.flatMap((r) => r.days).filter((d) => d.actual_hours === null)
        expect(blanks.length, `${grid.unit} has blank day cells`).toBeGreaterThan(0)
      }
      // And the one pair where the distinction decides money (excel-07 §3.4):
      // عبد العظيم's month is 31 BLANKS and pays nothing; مجدي's is 31 WRITTEN
      // ZEROS and the insurance formula counted them.
      const abdul = gridRowByName(GRID_PHOSPHATE, 'عبد العظيم محمد عبد العظيم علي')
      expect(new Set(abdul.days.map((d) => d.actual_hours))).toEqual(new Set([null]))
      expect(abdul.expected_totals.actual).toBe(0)
      const majdi = gridRowByName(GRID_PHOSPHATE, 'مجدي محمد محمد السيد صبح')
      expect(new Set(majdi.days.map((d) => d.actual_hours))).toEqual(new Set([0]))
      expect(majdi.expected_totals.actual).toBe(0)
    })

    it('reconciles every row: day cells sum to the block totals, blocks sum to the day', () => {
      // The workbook's own continuity, re-derived from the stored day cells —
      // the BR-1 identity the corpus confirms ten times (verification §13).
      for (const grid of CORPUS_GRIDS) {
        for (const row of grid.rows) {
          const sums = dayBucketSums(row)
          expect(sums.basic).toBeCloseTo(row.expected_totals.basic, 6)
          expect(sums.overtime).toBeCloseTo(row.expected_totals.overtime, 6)
          expect(sums.rest_day).toBeCloseTo(row.expected_totals.rest_day, 6)
          expect(sums.holiday).toBeCloseTo(row.expected_totals.holiday, 6)
          expect(
            row.expected_totals.basic
              + row.expected_totals.overtime
              + row.expected_totals.rest_day
              + row.expected_totals.holiday,
            `${grid.unit} ${row.person}: basic + overtime + rest + holiday = actual`,
          ).toBeCloseTo(row.expected_totals.actual, 6)
        }
      }
    })

    it('JPMC: the seven deleted-link monthly rows hold 385.5 h of engine overtime', () => {
      // D3. The selection criterion is itself stored cell data: شهري rows whose
      // SALARY AN cell is BLANK (the deleted link), per `cell_kinds`.
      const dropped = GRID_JPMC_SHADEEH.rows.filter(
        (r) => r.attendance_type === 'شهري' && r.salary_row.cell_kinds.overtime === 'blank',
      )
      expect(dropped.map((r) => r.row)).toEqual([29, 34, 35, 36, 37, 47, 54])
      // The salary sheet pays none of it…
      expect(dropped.every((r) => r.salary_row.overtime === null)).toBe(true)
      // …and the engine computed every hour of it. Derived BOTH ways from
      // stored data: per-day cells and the engine's own block totals.
      const fromDays = dropped.reduce((acc, r) => acc + dayBucketSums(r).overtime, 0)
      const fromTotals = dropped.reduce((acc, r) => acc + r.expected_totals.overtime, 0)
      expect(fromDays, 'Σ Over_1 day cells over the seven rows').toBe(385.5)
      expect(fromTotals, 'Σ Over_1 block totals over the seven rows').toBe(385.5)
      // The rest of the file pays its OT: شهري rows with a LIVE link plus the
      // one hand-typed constant make up the difference to the engine's 2,031.5.
      const allEngine = GRID_JPMC_SHADEEH.rows.reduce((acc, r) => acc + r.expected_totals.overtime, 0)
      const allSalary = GRID_JPMC_SHADEEH.rows.reduce((acc, r) => acc + (r.salary_row.overtime ?? 0), 0)
      expect(allEngine - allSalary, 'the drop is exactly the seven rows, net of قصي').toBe(385.5 - 27 + 6)
    })

    it('JPMC: قصي’s hand reclassification is stored as what it is — constants', () => {
      // D3's second half: 27 typed into AN and 0 into AQ over the engine's
      // computed 6 OT + 27 rest (excel-07 §2.4). No logic in this repo can
      // produce the file's hand-typed 27/0.
      const qusi = gridRowByName(GRID_JPMC_SHADEEH, 'قصي جمال محمد الشوامره')
      expect(qusi.salary_row.cell_kinds.overtime).toBe('constant')
      expect(qusi.salary_row.overtime).toBe(27)
      expect(qusi.salary_row.cell_kinds.rest_day).toBe('constant')
      expect(qusi.salary_row.rest_day).toBe(0)
      expect(qusi.expected_totals.overtime).toBe(6)
      expect(qusi.expected_totals.rest_day).toBe(27)
      expect(qusi.salary_row.continuity_flag).toBe(false)
      // AR is FALSE on exactly the seven deleted rows plus قصي.
      const flagged = GRID_JPMC_SHADEEH.rows.filter((r) => r.salary_row.continuity_flag === false)
      expect(flagged.map((r) => r.row)).toEqual([29, 34, 35, 36, 37, 47, 48, 54])
    })

    it('Cementra main: the يوميات rows carry 2,586 OT hours — the volume check', () => {
      const daily = GRID_CEMENTRA_MAIN.rows.filter((r) => r.attendance_type === 'يوميات')
      expect(daily).toHaveLength(22)
      const fromDays = daily.reduce((acc, r) => acc + dayBucketSums(r).overtime, 0)
      const fromTotals = daily.reduce((acc, r) => acc + r.expected_totals.overtime, 0)
      expect(fromDays, 'Σ Over_1 day cells over the 22 يوميات rows').toBe(2586)
      expect(fromTotals, 'Σ Over_1 block totals over the 22 يوميات rows').toBe(2586)
      // The ghost row stays visible: serial 61 outside every total, patternless,
      // its SALARY total zero and its continuity flag false (excel-05 §3.3).
      const ghost = GRID_CEMENTRA_MAIN.rows[GRID_CEMENTRA_MAIN.rows.length - 1]
      expect(ghost?.row).toBe(88)
      expect(ghost?.serial).toBe(61)
      expect(ghost?.pattern).toBeNull()
      expect(ghost?.salary_row.total_actual).toBe(0)
      expect(ghost?.salary_row.continuity_flag).toBe(false)
    })

    it('Cementra other: النجار’s 496 h and عتويل’s two 248 h contracts (D2 evidence)', () => {
      // 16 h × 31 days, derived from the SALARY day constants themselves.
      const najjar = gridRowByName(GRID_CEMENTRA_OTHER, 'محمد احمد محمد النجار')
      const actualFromCells = najjar.days.reduce((acc, d) => acc + (d.actual_hours ?? 0), 0)
      expect(actualFromCells).toBe(496)
      expect(new Set(najjar.days.map((d) => d.actual_hours))).toEqual(new Set([16]))
      // …of which the file's own engine split is 248 basic + 248 overtime…
      expect(najjar.expected_totals.basic).toBe(248)
      expect(najjar.expected_totals.overtime).toBe(248)
      expect(najjar.expected_totals.basic + najjar.expected_totals.overtime).toBe(496)
      // …and عتويل's two contracts sum to the same person-day evidence with
      // ZERO contract-OT on each — the gap the person-day layer exists to see.
      const atweel = GRID_CEMENTRA_OTHER.rows.filter((r) => r.person.startsWith('عتويل علي سالم'))
      expect(atweel.map((r) => r.person)).toEqual(['عتويل علي سالم', 'عتويل علي سالم 1'])
      expect(atweel.map((r) => r.expected_totals.actual)).toEqual([248, 248])
      expect(atweel.map((r) => r.expected_totals.overtime)).toEqual([0, 0])
      expect((atweel[0]?.expected_totals.actual ?? 0) + (atweel[1]?.expected_totals.actual ?? 0)).toBe(496)
      // Not the same person twice by accident: two distinct contracts (jobs).
      expect(atweel[0]?.contract).not.toBe(atweel[1]?.contract)
    })
  })

  describe('the five authored fixtures', () => {
    it('are all labeled authored, never corpus-derived', () => {
      for (const fixture of AUTHORED_FIXTURES) {
        expect(fixture.origin).toBe('authored')
        expect(fixture.authored_by).toBe('P4-T01')
        expect(fixture.why_authored.length).toBeGreaterThan(0)
        expect(fixture.expectation_source.length).toBeGreaterThan(0)
      }
    })

    it('the PH-crossing night pins both orientations: forward bucket order and the reverse physical-segment split', () => {
      expect(PH_CROSSING_NIGHT.default_bucket_source).toBe('overtime_first') // DD-17
      expect(PH_CROSSING_NIGHT.cases.map((c) => c.key)).toEqual(['next_day_is_ph', 'entry_day_is_ph'])

      const forward = PH_CROSSING_NIGHT.cases[0]
      // PRD §5.4.3: A = 14, R = 12, 6 h inside the PH ⇒ 8/0/6 and 6/2/6.
      expect(forward?.actual_hours).toBe(14)
      expect(forward?.roster_hours).toBe(12)
      expect(forward?.ph_seconds_inside).toBe(6 * 3600)
      expect(forward?.first_pass).toEqual({ basic_hours: 12, overtime_hours: 2, rest_day_hours: 0, holiday_hours: 0 })
      expect(forward?.expected.overtime_first).toEqual({ basic_hours: 8, overtime_hours: 0, rest_day_hours: 0, holiday_hours: 6 })
      expect(forward?.expected.basic_first).toEqual({ basic_hours: 6, overtime_hours: 2, rest_day_hours: 0, holiday_hours: 6 })

      // P4-Q1 / PD-349: the entry day IS the PH and the shift crosses OUT. The PH
      // pattern day was converted from a work day and carries R = 12, so the 8
      // post-midnight non-PH hours classify as ordinary work against it and both
      // bucket_source candidates coincide — the delta is zero, and the mandatory
      // choice item is still opened (spec.md §2.3).
      const reverse = PH_CROSSING_NIGHT.cases[1]
      expect(reverse?.entry_day_kind).toBe('public_holiday')
      expect(reverse?.roster_hours).toBe(12)
      expect(reverse?.ph_seconds_inside).toBe(6 * 3600)
      expect(reverse?.first_pass).toEqual({ basic_hours: 0, overtime_hours: 0, rest_day_hours: 0, holiday_hours: 14 })
      expect(reverse?.expected.overtime_first).toEqual({ basic_hours: 8, overtime_hours: 0, rest_day_hours: 0, holiday_hours: 6 })
      expect(reverse?.expected.basic_first).toEqual({ basic_hours: 8, overtime_hours: 0, rest_day_hours: 0, holiday_hours: 6 })
      expect(reverse?.expected.overtime_first).toEqual(reverse?.expected.basic_first)
      expect(reverse?.weighted_hours_delta_hours).toBe(0)

      // Continuity holds for every orientation and both candidates: the four
      // buckets sum to that day's actual hours (PRD-INV-1).
      for (const c of PH_CROSSING_NIGHT.cases) {
        for (const dist of Object.values(c.expected)) {
          expect(
            dist.basic_hours + dist.overtime_hours + dist.rest_day_hours + dist.holiday_hours,
            `${c.key}: buckets sum to A`,
          ).toBe(c.actual_hours)
        }
      }
    })

    it('the standard-day cohort is 40 authored rows of the documented day shape', () => {
      expect(STANDARD_DAY_COHORT.cohort.standard_day_hours).toBe(12)
      expect(STANDARD_DAY_COHORT.rows).toHaveLength(40)
      for (const row of STANDARD_DAY_COHORT.rows) {
        const dates = Object.keys(row.days)
        expect(dates).toHaveLength(27)
        expect(row.days['2026-08-01']).toBe(14) // the gate's 14 h day
        for (const date of dates.slice(1)) expect(row.days[date]).toBe(12)
      }
      // The documented expectations match the day shape the rows carry.
      expect(STANDARD_DAY_COHORT.expected.with_standard_day.per_person).toEqual({
        basic_hours: 324,
        overtime_hours: 2,
        rest_day_hours: 0,
        standard_day_applied: true,
      })
      expect(STANDARD_DAY_COHORT.expected.with_standard_day.cohort).toEqual({
        actual_hours: 40 * 326,
        basic_hours: 40 * 324,
        overtime_hours: 40 * 2,
      })
      expect(STANDARD_DAY_COHORT.expected.without_standard_day.per_person.rest_day_hours).toBe(326)
    })

    it('the authorisation cases honour the gate-from rule and the ceiling arithmetic', () => {
      expect(AUTHORISATION_CASES.gate_from).toBe('2026-06-01')
      const byKey = new Map(AUTHORISATION_CASES.cases.map((c) => [String(c.key), c]))
      expect([...byKey.keys()]).toEqual([
        'no_cover',
        'partial_cover_with_ceiling',
        'department_not_required',
        'before_gate',
        'after_gate_needs_cover',
      ])
      // The 10 h ceiling over three 4 h days ⇒ 4 / 4 / 2 in entry-date order.
      const ceiling = byKey.get('partial_cover_with_ceiling') as {
        cover: { ceiling_hours: number }
        expected: { authorised_hours: number[]; unauthorised_hours: number[] }
      }
      expect(ceiling.expected.authorised_hours).toEqual([4, 4, 2])
      expect(
        ceiling.expected.authorised_hours.reduce((a, b) => a + b, 0),
        'consumed ceiling equals the cover',
      ).toBe(ceiling.cover.ceiling_hours)
      for (let i = 0; i < 3; i += 1) {
        expect(
          (ceiling.expected.authorised_hours[i] ?? 0) + (ceiling.expected.unauthorised_hours[i] ?? 0),
          AUTHORISATION_CASES.invariant,
        ).toBe(4)
      }
      // The gate boundary: before ⇒ fully authorised with the policy note;
      // after ⇒ cover required (PD-13).
      const before = byKey.get('before_gate') as { record: { entry_date: string } }
      const after = byKey.get('after_gate_needs_cover') as { record: { entry_date: string } }
      expect(before.record.entry_date < AUTHORISATION_CASES.gate_from).toBe(true)
      expect(after.record.entry_date >= AUTHORISATION_CASES.gate_from).toBe(true)
    })

    it('the totals-only day degrades to day_sum_only, and the timed records overlap', () => {
      expect(TOTALS_ONLY_DAY.records.every((r) => r.punch_in === null && r.punch_out === null)).toBe(true)
      expect(TOTALS_ONLY_DAY.expected.person_day.concurrency_check_kind).toBe('day_sum_only')
      expect(TOTALS_ONLY_DAY.expected.person_day.total_actual_hours).toBe(16)
      expect(TOTALS_ONLY_DAY.expected.person_day.summed_contract_hours).toBe(16)
      expect(TOTALS_ONLY_DAY.expected.person_day.statutory_overtime_hours).toBe(8)
      expect(TOTALS_ONLY_DAY.expected.person_day.over_16h).toBe(false) // 16 is not > 16

      expect(OVERLAPPING_TIMED_RECORDS.overlap_case.expected.concurrency_check_kind).toBe('time_overlap')
      expect(OVERLAPPING_TIMED_RECORDS.overlap_case.expected.overlap_seconds).toBe(3600)
      expect(OVERLAPPING_TIMED_RECORDS.overlap_case.expected.queue_item).toBe('cross_contract_overlap')
      expect(OVERLAPPING_TIMED_RECORDS.overlap_case.expected.person_day_total_hours).toBe(15)
      expect(OVERLAPPING_TIMED_RECORDS.overlap_case.expected.summed_contract_hours).toBe(16)
      expect(OVERLAPPING_TIMED_RECORDS.non_overlapping_control.expected.overlap_seconds).toBe(0)
      expect(OVERLAPPING_TIMED_RECORDS.non_overlapping_control.expected.queue_item).toBeNull()
    })
  })
})
