import { DataTable, type Col } from '../ui/DataTable'
import { Code, Num } from '../ui/Num'
import { fmtDateTime } from '../lib/format'
import { PAYSLIP_LINE_TYPE_AR } from '../pages/payroll/P04/vocab'
import { PrintShell } from './components'
import type { PrintColumn, PrintPayload, PrintRow } from './types'

type ContractGroup = { key: string; label: string; rows: PrintRow[] }
type PayslipGroup = { key: string; rows: PrintRow[] }

const LINE_TYPE_KEYS = new Set<string>(Object.keys(PAYSLIP_LINE_TYPE_AR))

function valueText(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null
}

/**
 * The projection carries the raw `payslip_line.line_type` as `line_label_ar`'s fallback when a
 * line has no salary component (0840 view: `COALESCE(sc.name_ar, pl.line_type)`). Screen law:
 * no enum key in UI text, so a known key renders its Arabic label; a component's own name passes through.
 */
function lineTypeLabel(column: PrintColumn, value: unknown): string | null {
  if (column.key !== 'line_type' && column.key !== 'line_label_ar') return null
  return typeof value === 'string' && LINE_TYPE_KEYS.has(value)
    ? PAYSLIP_LINE_TYPE_AR[value as keyof typeof PAYSLIP_LINE_TYPE_AR]
    : null
}

function groupsBy<T>(rows: PrintRow[], keyFor: (row: PrintRow, index: number) => string, labelFor?: (row: PrintRow) => string | null): T[] {
  const groups = new Map<string, { key: string; label: string; rows: PrintRow[] }>()
  rows.forEach((row, index) => {
    const key = keyFor(row, index)
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { key, label: labelFor?.(row) ?? key, rows: [row] })
  })
  return [...groups.values()] as T[]
}

function lineCell(column: PrintColumn, row: PrintRow) {
  const value = row[column.key]
  if (value === null || value === undefined || value === '') return <span className="text-slate-400">—</span>
  const label = lineTypeLabel(column, value)
  if (label) return <span dir="auto">{label}</span>
  if (column.data_type === 'instant') return <span dir="auto">{fmtDateTime(String(value))}</span>
  if (['money', 'hours', 'int', 'decimal', 'ratio'].includes(column.data_type)) {
    const kind = column.data_type === 'money' ? 'money'
      : column.data_type === 'hours' ? 'hours'
        : column.data_type === 'int' ? 'int' : 'num'
    return <Num value={String(value)} kind={kind} />
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return /job_number|job_no|period_ref|_id$/.test(column.key) ? <Code>{text}</Code> : <span dir="auto">{text}</span>
}

function lineColumns(payload: PrintPayload): Col<PrintRow>[] {
  return payload.columns.map((column) => ({
    key: column.key,
    header: column.label_ar,
    numeric: ['money', 'hours', 'int', 'decimal', 'ratio'].includes(column.data_type),
    render: (row) => lineCell(column, row),
  }))
}

function summaryValue(row: PrintRow, key: 'gross' | 'deductions' | 'net') {
  const value = valueText(row[key])
  if (value === null) return null
  const labels = { gross: 'الإجمالي', deductions: 'الاستقطاعات', net: 'الصافي' }
  return (
    // A statement amount is never clipped: the card shrinks/wraps rather than truncating a
    // money figure, so even the 14-digit precision sentinel fits a three-column summary.
    <div key={key} className="min-w-0 rounded border border-slate-200 px-2 py-1.5">
      <p className="text-[9px] text-slate-500">{labels[key]}</p>
      <Num value={value} kind="money" tone={key === 'net' ? 'total' : 'plain'} className="block break-all text-[11px] leading-snug" />
    </div>
  )
}

export function PayslipStatementPrint({ payload }: { payload: PrintPayload }) {
  const contracts = groupsBy<ContractGroup>(
    payload.rows,
    (row) => valueText(row.commercial_contract_id) ?? valueText(row.contract_id) ?? 'commercial-contract',
    (row) => valueText(row.commercial_contract_name_ar) ?? valueText(row.contract_name_ar) ?? 'العقد التجاري',
  )
  const slipColumns = lineColumns(payload)
  return (
    <PrintShell payload={payload}>
      {contracts.length === 0 ? <p className="py-8 text-center text-xs text-slate-500">لا توجد قسائم ضمن هذا العقد</p> : null}
      {contracts.map((contract) => {
        const slips = groupsBy<PayslipGroup>(
          contract.rows,
          (row, index) => valueText(row.payslip_id) ?? valueText(row.person_id) ?? `payslip-${index}`,
        )
        return (
          <section key={contract.key} className="mb-5 break-inside-avoid">
            <h2 className="mb-3 border-r-2 border-blue-600 pr-2 text-sm font-bold">{contract.label}</h2>
            {slips.map((slip) => {
              const first = slip.rows[0] ?? {}
              return (
                <article key={slip.key} className="mb-4 break-inside-avoid border border-slate-200 p-3">
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold">{valueText(first.person_name_ar) ?? 'كشف الراتب'}</h3>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {valueText(first.master_job_number) ? <Code>{valueText(first.master_job_number)}</Code> : null}
                        {valueText(first.period_ref) ? <span className="mr-2">الفترة <Code>{valueText(first.period_ref)}</Code></span> : null}
                      </p>
                    </div>
                    <div className="grid min-w-[300px] flex-1 grid-cols-3 gap-2">
                      {summaryValue(first, 'gross')}
                      {summaryValue(first, 'deductions')}
                      {summaryValue(first, 'net')}
                    </div>
                  </div>
                  <DataTable
                    cols={slipColumns}
                    rows={slip.rows}
                    rowKey={(row, index) => `${String(row.payslip_id ?? row.person_id ?? 'line')}-${index}`}
                    footer
                    totalRowCount={slip.rows.length}
                    countLabel="سطر راتب"
                    stickyHead={false}
                    dense
                    className="print-table"
                    empty="لا توجد بنود في القسيمة"
                  />
                </article>
              )
            })}
          </section>
        )
      })}
    </PrintShell>
  )
}
