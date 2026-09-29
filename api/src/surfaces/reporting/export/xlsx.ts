import ExcelJS from 'exceljs'
import { Decimal } from 'decimal.js'
import {
  DomainError,
  ReportRunRow,
  ReportTemplateRow,
  SemanticFieldRow,
  ExportGenerationFailed,
  ExportRowsChanged,
  ExportTooLarge,
} from '@tajwal/contracts'
import { MASKED_VALUE, type ScopeContext } from '../../../kernel/iam/index.js'
import { businessDateStart, toBusinessDate, toBusinessDateTime } from '../../../platform/time.js'
import { openReportRunRowsExportReader, REPORT_EXPORT_PAGE_SIZE } from '../query-builder.service.js'
import { ROW_LIMIT } from '../run-drain.js'

const MONEY_FORMAT = '#,##0.0000'
const HOURS_FORMAT = '0.00'
const INSTANT_FORMAT = 'yyyy-mm-dd hh:mm:ss'
const AMMAN_TIME_LABEL = 'بتوقيت عمّان'
const EXCEL_MAX_COLUMNS = 16_384
const EXCEL_MAX_ROWS = 1_048_576
const FIXED_ZIP_TIME = 0
const FIXED_ZIP_DATE = 0x21
const ZIP_LOCAL_FILE_HEADER = 0x04034b50
const ZIP_CENTRAL_DIRECTORY_HEADER = 0x02014b50
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50

type PrecisionLossNote = {
  fieldLabel: string
  fieldKey: string
  count: number
  firstValues: string[]
}

function fieldsForSheet(
  template: ReportTemplateRow,
  fields: readonly SemanticFieldRow[],
  storedKeys: readonly string[],
  storedRowCount: number,
  totals: Record<string, { value: string; row_count: number }>,
  ctx: ScopeContext,
): SemanticFieldRow[] {
  const byKey = new Map(fields.map((field) => [field.key, field]))
  const projectedKeys = new Set(storedKeys)
  const totalKeys = Object.keys(totals)
  const declaredKeys = [
    ...template.definition.columns,
    ...template.definition.group_by,
    ...template.definition.totals,
    ...totalKeys,
  ]
  const orderedKeys = template.kind === 'fixed'
    ? [...fields.map((field) => field.key), ...declaredKeys]
    : [...declaredKeys, ...fields.map((field) => field.key)]
  const availableKeys = storedRowCount > 0
    ? new Set([...projectedKeys, ...totalKeys])
    : new Set(orderedKeys)
  const seen = new Set<string>()

  return orderedKeys.flatMap((key) => {
    if (seen.has(key) || !availableKeys.has(key)) return []
    seen.add(key)
    const field = byKey.get(key)
    if (!field) return []
    const visibility = field.visibility_entity && field.visibility_field
      ? ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
      : 'visible'
    return visibility === 'hidden' ? [] : [field]
  })
}

function businessDateCell(value: unknown): Date | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null
  const dateText = value instanceof Date
    ? toBusinessDate(value)
    : /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value
      : Number.isNaN(new Date(value).getTime())
        ? null
        : toBusinessDate(new Date(value))
  if (!dateText) return null
  const start = businessDateStart(dateText)
  const businessDate = toBusinessDate(new Date(start))
  return new Date(`${businessDate}T00:00:00.000Z`)
}

function instantCell(value: unknown): Date | null {
  if (!(value instanceof Date) && typeof value !== 'string') return null
  const instant = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(instant.getTime())) return null
  const ammanWallClock = toBusinessDateTime(instant)
  return new Date(`${ammanWallClock}Z`)
}

function numericFormat(type: SemanticFieldRow['data_type']): string | undefined {
  if (type === 'money') return MONEY_FORMAT
  if (type === 'hours') return HOURS_FORMAT
  if (type === 'int') return '0'
  return undefined
}

function recordPrecisionLoss(
  notes: Map<string, PrecisionLossNote>,
  field: SemanticFieldRow,
  value: string,
): void {
  const existing = notes.get(field.key)
  if (existing) {
    existing.count += 1
    if (existing.firstValues.length < 3) existing.firstValues.push(value)
    return
  }
  notes.set(field.key, { fieldLabel: field.label_ar, fieldKey: field.key, count: 1, firstValues: [value] })
}

function setSemanticValue(
  cell: ExcelJS.Cell,
  value: unknown,
  field: SemanticFieldRow,
  notes: Map<string, PrecisionLossNote>,
): void {
  if (value === null || value === undefined) {
    cell.value = null
    return
  }
  if (value === MASKED_VALUE) {
    cell.value = MASKED_VALUE
    return
  }
  if (typeof value === 'boolean') {
    cell.value = value
    return
  }

  if (field.data_type === 'date') {
    const date = businessDateCell(value)
    if (date) {
      cell.value = date
      cell.numFmt = 'yyyy-mm-dd'
      return
    }
  }
  if (field.data_type === 'instant') {
    const date = instantCell(value)
    if (date) {
      cell.value = date
      cell.numFmt = INSTANT_FORMAT
      return
    }
  }

  if (['int', 'money', 'hours', 'decimal', 'ratio'].includes(field.data_type)) {
    const wire = typeof value === 'string'
      ? value
      : typeof value === 'number'
        ? String(value)
        : null
    if (wire !== null) {
      const numericValue = Number(wire)
      if (field.data_type === 'hours') {
        if (Number.isFinite(numericValue)) {
          cell.value = numericValue
          cell.numFmt = HOURS_FORMAT
        } else {
          cell.value = wire
        }
        return
      }
      let precise = false
      try {
        precise = Number.isFinite(numericValue) && new Decimal(String(numericValue)).eq(wire)
      } catch {
        precise = false
      }
      if (precise) {
        cell.value = numericValue
        const format = numericFormat(field.data_type)
        if (format) cell.numFmt = format
      } else {
        cell.value = wire
        recordPrecisionLoss(notes, field, wire)
      }
      return
    }
  }

  cell.value = typeof value === 'object' ? JSON.stringify(value) ?? '' : String(value)
}

function jsonValue(value: unknown): string {
  return JSON.stringify(value) ?? 'null'
}

function reviewStateBadge(state: ReportTemplateRow['review_state']): string {
  const labels: Record<ReportTemplateRow['review_state'], string> = {
    reviewed: 'مراجَع',
    unreviewed: 'غير مراجع',
    awaiting_customer_layout: 'بانتظار قالب العميل',
  }
  return `${labels[state]} (${state})`
}

function normalizeZipTimestamps(bytes: ArrayLike<number>, runId: string): Buffer {
  const output = Buffer.from(bytes)
  const lowerBound = Math.max(0, output.length - 22 - 0xffff)
  let endRecord = -1

  for (let offset = output.length - 22; offset >= lowerBound; offset -= 1) {
    if (output.readUInt32LE(offset) !== ZIP_END_OF_CENTRAL_DIRECTORY) continue
    const commentLength = output.readUInt16LE(offset + 20)
    if (offset + 22 + commentLength === output.length) {
      endRecord = offset
      break
    }
  }
  if (endRecord < 0) throw new Error('ExcelJS produced an invalid XLSX ZIP archive')

  const diskNumber = output.readUInt16LE(endRecord + 4)
  const centralDisk = output.readUInt16LE(endRecord + 6)
  const entryCount = output.readUInt16LE(endRecord + 10)
  const centralSize = output.readUInt32LE(endRecord + 12)
  const centralOffset = output.readUInt32LE(endRecord + 16)
  if (
    diskNumber !== 0 || centralDisk !== 0 || entryCount === 0xffff
    || centralSize === 0xffffffff || centralOffset === 0xffffffff
  ) {
    throw new ExportTooLarge(runId)
  }

  let offset = centralOffset
  for (let index = 0; index < entryCount; index += 1) {
    if (output.readUInt32LE(offset) !== ZIP_CENTRAL_DIRECTORY_HEADER) {
      throw new Error('ExcelJS produced an invalid XLSX central directory')
    }
    const fileNameLength = output.readUInt16LE(offset + 28)
    const extraLength = output.readUInt16LE(offset + 30)
    const commentLength = output.readUInt16LE(offset + 32)
    const localHeaderOffset = output.readUInt32LE(offset + 42)
    if (localHeaderOffset === 0xffffffff || output.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_FILE_HEADER) {
      throw new Error('ExcelJS produced an unsupported XLSX local header')
    }

    output.writeUInt16LE(FIXED_ZIP_TIME, offset + 12)
    output.writeUInt16LE(FIXED_ZIP_DATE, offset + 14)
    output.writeUInt16LE(FIXED_ZIP_TIME, localHeaderOffset + 10)
    output.writeUInt16LE(FIXED_ZIP_DATE, localHeaderOffset + 12)
    offset += 46 + fileNameLength + extraLength + commentLength
  }

  if (offset !== centralOffset + centralSize) throw new Error('ExcelJS produced an incomplete XLSX central directory')
  return output
}

function sheetTitle(name: string): string {
  const cleaned = name.replace(/[\\/*?:\]]/g, ' ').replace(/\[/g, ' ').trim().slice(0, 31)
  return !cleaned || cleaned === 'معلومات' ? 'التقرير' : cleaned
}

export function createExcelJsXlsxExporter() {
  return {
    async export(run: ReportRunRow, ctx: ScopeContext): Promise<Uint8Array> {
      let reader: Awaited<ReturnType<typeof openReportRunRowsExportReader>> | null = null
      try {
        // This reader performs the same scope/root checks and row re-projection as `/rows`,
        // then keeps one read-only snapshot for every keyset page (W2-18).
        const source = await openReportRunRowsExportReader(run, ctx)
        reader = source
        if (
          source.storedRowCount > ROW_LIMIT
          || source.storedRowCount + 2 > EXCEL_MAX_ROWS
        ) throw new ExportTooLarge(run.id)

        const firstPage = await source.nextPage(REPORT_EXPORT_PAGE_SIZE)
        const columns = fieldsForSheet(
          source.template,
          source.fields,
          source.storedKeys,
          source.storedRowCount,
          source.totals,
          ctx,
        )
        if (columns.length + 2 > EXCEL_MAX_COLUMNS) throw new ExportTooLarge(run.id)
        const byKey = new Map(columns.map((field) => [field.key, field]))
        const precisionLossNotes = new Map<string, PrecisionLossNote>()
        const generatedAt = new Date()
        const stableArchiveTime = new Date(source.stableTimestamp)

        const workbook = new ExcelJS.Workbook()
        workbook.creator = 'Tajwal'
        workbook.lastModifiedBy = 'Tajwal'
        workbook.created = stableArchiveTime
        workbook.modified = stableArchiveTime
        workbook.title = reader.template.name_ar
        workbook.subject = reader.template.key

        const report = workbook.addWorksheet(sheetTitle(reader.template.name_ar), {
          views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
        })
        const columnLabel = (field: SemanticFieldRow) => field.data_type === 'instant'
          ? `${field.label_ar} (${AMMAN_TIME_LABEL})`
          : field.label_ar
        const header = report.addRow(columns.map(columnLabel))
        header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
        header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF174A5B' } }
        header.alignment = { horizontal: 'right', vertical: 'middle' }
        columns.forEach((field, index) => {
          report.getColumn(index + 1).width = Math.max(12, Math.min(36, Array.from(columnLabel(field)).length + 2))
        })
        report.getColumn(columns.length + 1).width = 18
        report.getColumn(columns.length + 2).width = 12

        let writtenRows = 0
        const appendPage = (rows: readonly Record<string, unknown>[]) => {
          for (const row of rows) {
            const excelRow = report.addRow([])
            columns.forEach((field, columnIndex) => {
              setSemanticValue(excelRow.getCell(columnIndex + 1), row[field.key], field, precisionLossNotes)
            })
            writtenRows += 1
          }
        }
        appendPage(firstPage)
        while (writtenRows < source.storedRowCount) {
          appendPage(await source.nextPage(REPORT_EXPORT_PAGE_SIZE))
        }
        if (writtenRows !== source.storedRowCount) throw new ExportRowsChanged(run.id)

        // The row snapshot is no longer needed once the final checked page is in the workbook.
        await source.close(true)
        reader = null

        const totalsRow = report.addRow([])
        for (const [key, total] of Object.entries(source.totals)) {
          const columnIndex = columns.findIndex((field) => field.key === key)
          const field = byKey.get(key)
          if (columnIndex < 0 || !field) continue
          setSemanticValue(totalsRow.getCell(columnIndex + 1), total.value, field, precisionLossNotes)
        }
        totalsRow.getCell(columns.length + 1).value = 'عدد الصفوف'
        totalsRow.getCell(columns.length + 2).value = source.sourceRowCount
        totalsRow.getCell(columns.length + 2).numFmt = '0'
        totalsRow.font = { bold: true }

        const info = workbook.addWorksheet('معلومات', { views: [{ rightToLeft: true }] })
        info.columns = [{ width: 32 }, { width: 88 }, { width: 48 }]
        info.addRow(['القالب', source.template.name_ar])
        info.addRow(['إصدار القالب', source.template.version])
        info.addRow(['معرّف التشغيل', run.id])
        info.addRow(['معرّف الجهة', source.runLegalEntityId])
        info.addRow(['الجهة', source.legalEntityNameAr])
        info.addRow(['طلب التشغيل', source.requestedByDisplayName])
        const generatedRow = info.addRow([`وقت التوليد (${AMMAN_TIME_LABEL})`, instantCell(generatedAt)])
        generatedRow.getCell(2).numFmt = INSTANT_FORMAT
        info.addRow(['المنطقة الزمنية للتواريخ والأوقات', 'Asia/Amman (بتوقيت عمّان)'])
        info.addRow(['المرشحات', jsonValue(source.template.definition.filters)])
        info.addRow(['المعاملات', jsonValue(source.params)])
        info.addRow(['عدد الصفوف المصدر', source.sourceRowCount])
        info.addRow(['عدد الصفوف المخزنة', source.storedRowCount])
        if (source.template.kind === 'fixed') {
          info.addRow(['حالة مراجعة القالب', reviewStateBadge(source.template.review_state)])
        }
        const grouped = source.template.definition.group_by.length > 0
        if (!grouped && source.storedRowCount === ROW_LIMIT && source.sourceRowCount > ROW_LIMIT) {
          info.addRow([
            'ملاحظة',
            `تجاوز المصدر ${ROW_LIMIT.toLocaleString('en-US')} صف؛ يعرض هذا الإصدار الصفوف المخزنة في التشغيل فقط، ولا يضم الصفوف الإضافية.`,
          ])
        }
        if (precisionLossNotes.size > 0) {
          info.addRow(['ملاحظات الدقة', 'precision_loss'])
          info.addRow(['الحقل', 'عدد القيم', 'أول القيم المتأثرة'])
          for (const note of precisionLossNotes.values()) {
            info.addRow([
              `${note.fieldLabel} (${note.fieldKey})`,
              note.count,
              note.firstValues.join('، '),
            ])
          }
        }
        info.eachRow((row) => {
          row.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true }
        })

        const bytes = await workbook.xlsx.writeBuffer()
        // ExcelJS's JSZip timestamps entries with wall-clock time; freeze both ZIP headers so
        // generated_at is the sole volatile cell for identical run data (R-13).
        const deterministicBytes = normalizeZipTimestamps(bytes as unknown as ArrayLike<number>, run.id)
        return deterministicBytes
      } catch (error) {
        if (reader) await reader.close(false).catch(() => {})
        if (error instanceof DomainError) throw error
        throw new ExportGenerationFailed(run.id)
      }
    },
  }
}
