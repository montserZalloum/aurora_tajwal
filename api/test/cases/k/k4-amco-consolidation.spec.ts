import { describe, expect, it } from 'vitest'
import type { Buckets, DayInput } from '@tajwal/contracts'
import {
  createClassificationRunner,
  createClassificationSourceRegistry,
} from '../../../src/operations/classification/index.js'
import {
  createBillingClassificationWriter,
  createInvoiceService,
  createSignedSheetParser,
} from '../../../src/money/billing/index.js'
import {
  AMCO_CHECKOUT_PARAMS,
  AMCO_GOLDEN,
  AMCO_PERSON_COUNT,
  amcoDayInput,
  loadAmcoCorpusCellTotals,
  loadAmcoDailySheets,
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
  type AmcoRow,
} from '../../fixtures/p7/engine-world.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:14`
 *
 *   > **K4**: from the 31 daily sheets' IN/OUT times through `checkout_threshold` (+ Friday
 *   > as holiday), `billing_classification` reproduces the xlsx **day by day** for 51
 *   > persons × 31 days × 3 rows; totals **OT 2,071 h**, **OT-Holiday 1,759 h**, all Friday
 *   > hours (3, 10, 17, 24, 31 July) in `overtime_holiday` with Regular and OT empty on those
 *   > days; the three "6.3" cells parse as **6.5** and the computed total is **12,485.5**,
 *   > not the signed **12,484.9**; the 0.6 h discrepancy is reported on the consolidation
 *   > card, and the invoice basis parameter (`unconfirmed`) selects which figure the preview
 *   > shows
 *
 * OWED BY: **P7-T06** (`createBillingClassificationWriter`, `createSignedSheetParser`) —
 * and the classification SOURCE is registered by the same lane.
 *
 * GOLDEN SOURCES (CONVENTIONS §5)
 *   · OT 2,071 / OT-Holiday 1,759 / computed 12,485.5 — the corpus unit's per-person cells
 *     (`api/test/corpus/units/07-amco-housekeeping/expected.json`: Σ`:OT`=2071, Σ`:OTH`=1759,
 *     Σ`:REG`=8655.5) and gate.md:14.
 *   · the signed 12,484.9 — `amco-2026-07-daily-sheets.json:signed_paper_total` and
 *     `manifest.json` («12485.5», «2071», «1759» cross-person totals).
 *   · the five Fridays — the paper's dates, ISO weekday 5.
 *
 * R-18 (orchestrator ruling, verified over all 1,265 worked rows of the daily-sheet fixture).
 * `checkout_threshold`'s `firstPass` is: a day in `weekday_as_holiday` → ALL actual seconds to
 * the holiday bucket; otherwise `basic := min(actual, regular_hours)` and
 * `overtime := actual − basic`. That reproduces the Excel EXACTLY (8,655.5 / 2,071 / 1,759).
 * THE BANDS ARE THE CONTRACT'S CROSS-CHECK, NOT THE QUANTITY: with the night bands applied the
 * band rule gives **2,072 h**, off by ONE row — day 4, worker #25, IN 09:00 OUT 19:00 (the
 * sheet prints 8.0 + 1.0, the band says 2). `regular_hours = 8` is the parameter (R-4).
 *
 * RED TODAY: `forKey('checkout_threshold')` throws `UnregisteredClassificationSourceError`
 * («… register … in phase 7» — the phase-4 registry's halt that NAMES the phase); the writer
 * half is `owedBy('BillingClassificationWriter', 'P7-T06')`.
 */

const HOUR = 3600

/** The three paper cells written «6.3»/«4.3» that mean 6:30/4:30 (Excel 6.5/4.5). */
function correctedWorking(row: AmcoRow, date: string): number {
  const defect = AMCO_GOLDEN.decimal_cells.find(
    (cell) => cell.date === date && cell.employee_no === row.employee_no,
  )
  const printed = defect ? defect.parsed : row.working
  return printed === null ? 0 : Math.round(Number(printed) * 3600)
}

function actualSecondsOf(row: AmcoRow, date: string): number {
  return correctedWorking(row, date) + (row.ot === null ? 0 : Math.round(Number(row.ot) * 3600))
}

describe('K4 · AMCO 2026-07 consolidation through checkout_threshold (gate.md:14)', () => {
  it('classifies 51 persons × 31 days to OT 2,071 h and OT-Holiday 1,759 h, all Friday hours in holiday', () => {
    // RED HERE: forKey('checkout_threshold') throws UnregisteredClassificationSourceError.
    const source = createClassificationSourceRegistry().forKey('checkout_threshold')
    const sheets = loadAmcoDailySheets()
    expect(sheets.days).toHaveLength(31)

    // The golden is the CORPUS unit's own cells (Excel), never a number the SUT computed.
    const corpus = loadAmcoCorpusCellTotals()
    expect(corpus.ot).toBe(AMCO_GOLDEN.ot_hours)
    expect(corpus.oth).toBe(AMCO_GOLDEN.overtime_holiday_hours)
    expect(corpus.reg).toBe(AMCO_GOLDEN.regular_hours)

    const persons = new Set<number>()
    const totals = { basic: 0, overtime: 0, holiday: 0 }
    for (const day of sheets.days) {
      for (const row of day.rows) {
        persons.add(row.employee_no)
        if (row.off) continue
        const input: DayInput = {
          ...amcoDayInput(row, day.date),
          actualSeconds: actualSecondsOf(row, day.date),
        }
        const buckets: Buckets = source.firstPass(input, AMCO_CHECKOUT_PARAMS)
        totals.basic += buckets.basic
        totals.overtime += buckets.overtime
        totals.holiday += buckets.holiday + buckets.restDay
        // the BR-1 continuity identity, per record
        expect(buckets.basic + buckets.overtime + buckets.restDay + buckets.holiday).toBe(
          input.actualSeconds,
        )
        if (AMCO_GOLDEN.fridays.includes(day.date as (typeof AMCO_GOLDEN.fridays)[number])) {
          expect(buckets.basic, `${day.date} Friday carries Regular 0`).toBe(0)
          expect(buckets.overtime, `${day.date} Friday carries OT 0`).toBe(0)
          expect(buckets.holiday, `${day.date} Friday puts ALL hours in OT-Holiday`).toBe(
            input.actualSeconds,
          )
        } else {
          // R-18: basic := min(actual, regular_hours); overtime := actual − basic. The bands
          // are NOT the quantity.
          const regularSeconds = Math.round(Number(AMCO_CHECKOUT_PARAMS.regular_hours) * HOUR)
          const basic = Math.min(input.actualSeconds, regularSeconds)
          expect(buckets.basic, `${day.date} #${row.employee_no} basic = min(actual, 8 h)`).toBe(basic)
          expect(buckets.overtime, `${day.date} #${row.employee_no} OT = actual − basic`).toBe(
            input.actualSeconds - basic,
          )
        }
      }
    }
    expect(persons.size).toBe(AMCO_PERSON_COUNT)
    expect(totals.overtime / HOUR).toBe(Number(AMCO_GOLDEN.ot_hours))
    expect(totals.holiday / HOUR).toBe(Number(AMCO_GOLDEN.overtime_holiday_hours))
    expect(totals.basic / HOUR).toBe(Number(AMCO_GOLDEN.regular_hours))
  })

  it('the three «6.3»/«4.3» cells parse as 6.5/4.5 and the computed total is 12,485.5', () => {
    // RED HERE: owedBy('SignedSheetParser', 'P7-T06').
    const parser = createSignedSheetParser()
    for (const cell of AMCO_GOLDEN.decimal_cells) {
      expect(parser.parseDuration(cell.parsed === '6.5' ? '6:30' : '4:30', {
        time_parsing: 'hh:mm',
        partial_hour_unit: '0.1',
      })).toBe(Number(cell.parsed) * HOUR)
    }
    // 12,484.9 + 2 × 0.2 (6.3→6.5) + 0.2 (4.3→4.5) = 12,485.5
    const signed = Number(AMCO_GOLDEN.signed_paper_total_hours)
    const computed = signed + Number(AMCO_GOLDEN.parse_defect_hours)
    expect(computed.toFixed(1)).toBe(AMCO_GOLDEN.computed_total_hours)
    expect(AMCO_GOLDEN.computed_total_hours).not.toBe(AMCO_GOLDEN.signed_paper_total_hours)
  })

  it('day 4, worker #25 pins R-18 (8.0 + 1.0 OT) — the band cross-check alone says 2', () => {
    // RED HERE: forKey('checkout_threshold') throws UnregisteredClassificationSourceError.
    const source = createClassificationSourceRegistry().forKey('checkout_threshold')
    const sheets = loadAmcoDailySheets()
    const day = sheets.days.find((candidate) => candidate.date === AMCO_GOLDEN.day4_worker25.date)
    const row = day?.rows.find(
      (candidate) => candidate.employee_no === AMCO_GOLDEN.day4_worker25.employee_no,
    )
    if (!day || !row) throw new Error('day 4 worker #25 is missing from the fixture')
    expect(row.in).toBe(AMCO_GOLDEN.day4_worker25.in)
    expect(row.out).toBe(AMCO_GOLDEN.day4_worker25.out)
    expect(row.working).toBe(AMCO_GOLDEN.day4_worker25.regular)
    expect(row.ot).toBe(AMCO_GOLDEN.day4_worker25.ot)

    const buckets = source.firstPass(amcoDayInput(row, day.date), AMCO_CHECKOUT_PARAMS)
    // R-18: regular 8 h, OT 1 h (9 h payable − min(9, 8)). The band cross-check alone says 2;
    // this is the ONE row the band rule misses, which is why the bands are a cross-check.
    expect(buckets.basic).toBe(Number(AMCO_GOLDEN.day4_worker25.regular) * HOUR)
    expect(buckets.overtime).toBe(Number(AMCO_GOLDEN.day4_worker25.ot) * HOUR)
    expect(buckets.overtime).not.toBe(Number(AMCO_GOLDEN.day4_worker25.band_only_ot) * HOUR)
  })

  it('phase 4’s real classification and the billing writer reproduce the xlsx day by day', async () => {
    // RED HERE: owedBy('BillingClassificationWriter', 'P7-T06').
    const writer = createBillingClassificationWriter()
    const subject = await seedEngineSubject({ n: 51 })
    const rules = await seedDraftRuleSet({})
    const seeded = await seedAttendanceDays({
      contract: subject.contract,
      days: [
        { date: '2026-07-02', payableSeconds: 11 * HOUR },
        { date: '2026-07-03', payableSeconds: 10 * HOUR },
        { date: '2026-07-06', payableSeconds: 10 * HOUR },
      ],
    })
    await seedDayClassificationRows(
      seeded.map((record, index) => ({
        id: `DC-P7T04A-AMCO-${index}`,
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 10 * HOUR,
        rosterDayKind: 'work' as const,
        // R-1: the day's buckets as phase 4 persisted them (regular 8, authorised OT 2).
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 2 * HOUR,
        restDaySeconds: 0,
        holidaySeconds: record.entryDate === '2026-07-03' ? 8 * HOUR : 0,
        authorisedOvertimeSeconds: record.entryDate === '2026-07-03' ? 0 : 2 * HOUR,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'checkout_threshold' as const,
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      })),
    )

    // Phase 4's REAL classification entry (the runner), over the AMCO contract. Today it
    // throws `UnregisteredClassificationSourceError` — the right red for K4's source half.
    const runner = createClassificationRunner()
    await runner.run(
      { scope: 'contract', ref: subject.contract.id, period: '2026-07' },
      writeCtx(),
    )

    const rows = await writer.writeFor(
      seeded.map((record) => record.id),
      writeCtx(),
    )
    expect(rows).toHaveLength(seeded.length)
    for (const row of rows) {
      expect(row.source_code).toBe('checkout_threshold')
      expect(
        row.regular_seconds + row.overtime_seconds + row.overtime_holiday_seconds + row.held_overtime_seconds,
      ).toBe(row.actual_seconds)
    }
    const friday = rows.find((row) => row.entry_date === '2026-07-03')
    expect(friday?.overtime_holiday_seconds).toBe(8 * HOUR)
    expect(friday?.regular_seconds).toBe(0)
    expect(friday?.overtime_seconds).toBe(0)
  })

  it('the invoice basis parameter selects which figure the preview shows', async () => {
    // RED HERE: owedBy('InvoiceService', 'P7-T07').
    const invoiceService = createInvoiceService()
    const subject = await seedEngineSubject({ n: 52 })
    await ownerPool().query(
      `UPDATE commercial_contract SET billing_invoice_basis = 'signed_sheet',
              billing_terms_unconfirmed = true WHERE id = $1`,
      [subject.org.commercialContractId],
    )
    const preview = await invoiceService.preview(
      { commercial_contract_id: subject.org.commercialContractId, period: '2026-07' },
      {
        principal: {
          userAccountId: 'p7-t04a',
          realm: 'staff',
          roles: ['commercial_owner'],
          permissions: [],
          legalEntityId: subject.org.legalEntityId,
        },
        scopes: [{ kind: 'legal_entity', ref: subject.org.legalEntityId }],
        asOf: '2026-07-31',
      },
    )
    // `signed_sheet` selects the paper's 12,484.9; `computed` the system's 12,485.5.
    expect(preview.grand_total).toBe(AMCO_GOLDEN.signed_paper_total_hours)
  })
})
