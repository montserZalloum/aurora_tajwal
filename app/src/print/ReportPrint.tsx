import { DataTable, type Col } from '../ui/DataTable'
import { Code, Num } from '../ui/Num'
import { fmtDateTime } from '../lib/format'
import { PrintShell } from './components'
import type { PrintColumn, PrintPayload, PrintRow } from './types'

/** column key → raw value → Arabic label, for reports whose enum values have no server label. */
export type PrintEnumLabels = Record<string, Record<string, string>>

function PrintCell({ column, row, labels }: { column: PrintColumn; row: PrintRow; labels?: PrintEnumLabels }) {
  const value = row[column.key]
  if (value === null || value === undefined || value === '') return <span className="text-slate-400">—</span>
  const label = typeof value === 'string' ? labels?.[column.key]?.[value] : undefined
  if (label) return <span dir="auto">{label}</span>
  if (typeof value === 'boolean' || column.data_type === 'bool') {
    return <span>{value === true ? 'نعم' : value === false ? 'لا' : String(value)}</span>
  }
  if (column.data_type === 'instant') return <span dir="auto">{fmtDateTime(String(value))}</span>
  if (['money', 'hours', 'int', 'decimal', 'ratio'].includes(column.data_type)) {
    const kind = column.data_type === 'money' ? 'money'
      : column.data_type === 'hours' ? 'hours'
        : column.data_type === 'int' ? 'int' : 'num'
    return <Num value={typeof value === 'number' ? String(value) : String(value)} kind={kind} />
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (/(^id$|_id$|job_no|job_number|trace_id|period_ref)/.test(column.key)) return <Code>{text}</Code>
  return <span dir="auto">{text}</span>
}

function columnsFor(payload: PrintPayload, labels?: PrintEnumLabels): Col<PrintRow>[] {
  return payload.columns.map((column) => {
    const total = payload.totals[column.key]
    const numeric = ['money', 'hours', 'int', 'decimal', 'ratio'].includes(column.data_type)
    return {
      key: column.key,
      header: column.label_ar,
      numeric,
      render: (row) => <PrintCell column={column} row={row} labels={labels} />,
      total: total ? () => <Num value={total.value} kind={column.data_type === 'money' ? 'money' : column.data_type === 'hours' ? 'hours' : 'num'} tone="total" /> : undefined,
    }
  })
}

/** Arabic counted-noun for «صف»: 1 صف · 2 صفان · 3–10 صفوف · 11+ صفاً. */
function rowCountLabel(count: number): string {
  if (count === 1) return 'صف'
  if (count === 2) return 'صفان'
  if (count >= 3 && count <= 10) return 'صفوف'
  return 'صفاً'
}

export function ReportPrint({ payload, labels }: { payload: PrintPayload; labels?: PrintEnumLabels }) {
  const columns = columnsFor(payload, labels)
  return (
    <PrintShell payload={payload}>
      <DataTable
        cols={columns}
        rows={payload.rows}
        rowKey={(row, index) => `${String(row.id ?? row.payslip_id ?? row.person_id ?? 'row')}-${index}`}
        footer
        totalRowCount={payload.total_row_count}
        countLabel={rowCountLabel(payload.total_row_count)}
        stickyHead={false}
        dense
        className="print-table"
        empty="لا توجد صفوف ضمن نطاق التقرير"
      />
    </PrintShell>
  )
}
