import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { reportDefinitionSchema, reportRunRowSchema } from '@tajwal/contracts'
import { createReportRunService, createReportTemplateService, createXlsxExporter } from '../../../src/surfaces/reporting/index.js'
import { userAccountId } from '../../../db/seed/p1/keys.js'
import { seedReportTemplates } from '../../../db/seed/p8/templates.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:13`; spec §§2.3/7 (192, bidi);
 * P8-RULINGS R-13/A-15 row 17. Assert Arabic labels, typed money/hours/dates, negative
 * `-142.74`, mixed «عمر السكري — 82308», mask, row-count footer, metadata, and the
 * `precision_loss` note required by P8-RULINGS R-13 (line 220), using the synthetic
 * precision probe `12345678901234.6789`. Owed by P8-T09 (custom template/run
 * setup also reaches P8-T04/T08).
 */

describe('P8 bidi Excel export', () => {
  it('writes RTL Arabic, precise typed values, the mask, footer count, and run metadata', async () => {
    const world = await seedReportingWorld()
    try {
      await seedUser({ id: userAccountId('U-152') })
      await seedReportTemplates()
      // national_id masked (the mask assertion) while the precision probe's ss_registered_wage stays
      // readable — the shared helper ties both to one toggle, which would mask the probe itself.
      const maskedCtx = reportingContext(world.actorId, world.org.legalEntityId, undefined, 'masked')
      const ctx = {
        ...maskedCtx,
        fieldVisibility: {
          ...maskedCtx.fieldVisibility,
          person: { ...maskedCtx.fieldVisibility?.person, ss_registered_wage: 'visible' as const },
          // payslip_statement's line amounts are bound to pay_rate (T11 / A-17): readable here.
          employment_contract: { ...maskedCtx.fieldVisibility?.employment_contract, pay_rate: 'visible' as const },
        },
      }
      const templates = createReportTemplateService()

      const personTemplate = await templates.create({
        name_ar: 'تقرير الهوية', root: 'person',
        definition: reportDefinitionSchema.parse({
          columns: ['name', 'national_id', 'hire_date', 'ss_registered_wage'],
          totals: ['ss_registered_wage'],
        }),
      }, ctx)
      await templates.publish(personTemplate.id, ctx)
      const attendanceTemplate = await templates.create({
        name_ar: 'تقرير الساعات', root: 'attendance_day',
        definition: reportDefinitionSchema.parse({
          columns: ['name', 'basic_hours', 'entry_date'], totals: ['basic_hours'],
        }),
      }, ctx)
      await templates.publish(attendanceTemplate.id, ctx)

      const runs = createReportRunService()
      const personRunId = (await runs.enqueue({ template_id: personTemplate.id, params: { period: '2026-08' }, exports: ['xlsx'] }, ctx)).run_id
      const attendanceRunId = (await runs.enqueue({ template_id: attendanceTemplate.id, params: {}, exports: ['xlsx'] }, ctx)).run_id
      const statementRunId = (await runs.enqueue({ key: 'payslip_statement', params: { period: '2026-08' }, exports: ['xlsx'] }, ctx)).run_id
      await runs.drainReportRuns()

      const personRun = reportRunRowSchema.parse(await runs.get(personRunId, ctx))
      const attendanceRun = reportRunRowSchema.parse(await runs.get(attendanceRunId, ctx))
      const statementRun = reportRunRowSchema.parse(await runs.get(statementRunId, ctx))
      const personWorkbook = new ExcelJS.Workbook()
      await personWorkbook.xlsx.load(Buffer.from(await createXlsxExporter().export(personRun, ctx)) as unknown as Parameters<typeof personWorkbook.xlsx.load>[0])
      const attendanceWorkbook = new ExcelJS.Workbook()
      await attendanceWorkbook.xlsx.load(Buffer.from(await createXlsxExporter().export(attendanceRun, ctx)) as unknown as Parameters<typeof attendanceWorkbook.xlsx.load>[0])
      const statementWorkbook = new ExcelJS.Workbook()
      await statementWorkbook.xlsx.load(Buffer.from(await createXlsxExporter().export(statementRun, ctx)) as unknown as Parameters<typeof statementWorkbook.xlsx.load>[0])

      const personSheet = personWorkbook.worksheets.find((sheet) => sheet.name !== 'معلومات')
      expect(personSheet).toBeDefined()
      expect(personSheet!.views[0]?.rightToLeft).toBe(true)
      const personHeaders: string[] = []
      personSheet!.getRow(1).eachCell((cell) => personHeaders.push(String(cell.value)))
      expect(personHeaders).toContain('الاسم')
      const personCells: ExcelJS.Cell[] = []
      const personDates: Date[] = []
      personSheet!.eachRow((row) => row.eachCell((cell) => {
        personCells.push(cell)
        if (cell.value instanceof Date) personDates.push(cell.value)
      }))
      expect(personCells.some((cell) => cell.value === '•••')).toBe(true)
      expect(personCells.map((cell) => String(cell.value ?? '')).join('\n')).not.toContain('8800000001')
      expect(personDates.some((value) => value.toISOString().startsWith('2026-08-14'))).toBe(true)
      const precisionCell = personCells.find((cell) => String(cell.value) === '12345678901234.6789')
      expect(typeof precisionCell?.value).toBe('string')
      const footerRow = personSheet!.getRow(personSheet!.rowCount)
      let rowCountLabelCell: ExcelJS.Cell | undefined
      footerRow.eachCell((cell) => {
        if (typeof cell.value === 'string' && cell.value.includes('عدد الصفوف')) rowCountLabelCell = cell
      })
      expect(rowCountLabelCell).toBeDefined()
      const labelColumn = Number(rowCountLabelCell?.col ?? 0)
      const adjacentCountCells = [
        ...(labelColumn > 1 ? [footerRow.getCell(labelColumn - 1)] : []),
        ...(labelColumn > 0 ? [footerRow.getCell(labelColumn + 1)] : []),
      ]
      expect(adjacentCountCells.some((cell) => Number(cell.value) === personRun.row_count)).toBe(true)
      const info = personWorkbook.getWorksheet('معلومات')
      expect(info).toBeDefined()
      const infoValues: string[] = []
      info!.eachRow((row) => row.eachCell((cell) => infoValues.push(String(cell.value))))
      expect(infoValues.join(' ')).toContain(personTemplate.name_ar)
      expect(infoValues.join(' ')).not.toContain(personTemplate.key)
      expect(infoValues.join(' ')).toContain(String(personTemplate.version))
      expect(infoValues.join(' ')).toContain(personRun.id)
      expect(infoValues.join(' ')).toContain(String(personRun.row_count))
      expect(infoValues.join(' ')).toContain('2026-08')
      expect(infoValues.join(' ')).toContain(world.org.legalEntityId)
      expect(infoValues.join(' ')).toContain('precision_loss')
      const statementInfo = statementWorkbook.getWorksheet('معلومات')
      expect(statementInfo).toBeDefined()
      const statementInfoValues: string[] = []
      statementInfo!.eachRow((row) => row.eachCell((cell) => statementInfoValues.push(String(cell.value))))
      expect(statementInfoValues.join(' ')).toContain('2026-08')
      expect(statementInfoValues.join(' ')).toContain(world.org.legalEntityId)

      const attendanceSheet = attendanceWorkbook.worksheets.find((sheet) => sheet.name !== 'معلومات')
      expect(attendanceSheet?.views[0]?.rightToLeft).toBe(true)
      const attendanceHeaders: string[] = []
      attendanceSheet!.getRow(1).eachCell((cell) => attendanceHeaders.push(String(cell.value)))
      expect(attendanceHeaders).toContain('ساعات أساسية')
      let hourCell: ExcelJS.Cell | undefined
      attendanceSheet!.getRow(2).eachCell((cell) => {
        if (typeof cell.value === 'number' && cell.value === 1) hourCell = cell
      })
      expect(typeof hourCell?.value).toBe('number')
      expect(hourCell?.numFmt).toBe('0.00')
      const attendanceTotals: string[] = []
      attendanceSheet!.getRow(attendanceSheet!.rowCount).eachCell((cell) => attendanceTotals.push(String(cell.value)))
      expect(attendanceTotals).toContain(String(attendanceRun.row_count))

      const statementSheet = statementWorkbook.worksheets.find((sheet) => sheet.name !== 'معلومات')
      expect(statementSheet?.views[0]?.rightToLeft).toBe(true)
      const statementCells: ExcelJS.Cell[] = []
      statementSheet!.eachRow((row) => row.eachCell((cell) => statementCells.push(cell)))
      expect(statementCells.some((cell) => cell.value === 'عمر السكري — 82308')).toBe(true)
      expect(statementCells.map((cell) => String(cell.value ?? '')).join('\n')).not.toContain('8800000001')
      const negative = statementCells.find((cell) => typeof cell.value === 'number' && Object.is(cell.value, -142.74))
      expect(typeof negative?.value).toBe('number')
      expect(negative?.numFmt).toBe('#,##0.0000')
      expect(statementCells.some((cell) => typeof cell.value === 'number' && cell.numFmt === '#,##0.0000')).toBe(true)
    } finally {
      await world.cleanup()
    }
  })
})
