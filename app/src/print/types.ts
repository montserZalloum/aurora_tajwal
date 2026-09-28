export type PrintColumn = {
  key: string
  label_ar: string
  data_type: 'text' | 'enum' | 'bool' | 'date' | 'instant' | 'int' | 'hours' | 'money' | 'decimal' | 'ratio'
}

export type PrintRow = Record<string, unknown>

export type PrintPayload = {
  kind: 'generic' | 'payslip_statement' | 'reconciliation' | 'calendar'
  info: {
    id: string
    template_key: string
    template_name_ar: string
    template_version: number
    generated_at: string
    period_ref: string | null
  }
  columns: PrintColumn[]
  rows: PrintRow[]
  totals: Record<string, { value: string; row_count: number }>
  total_row_count: number
  layout: {
    title_ar: string | null
    orientation: 'portrait' | 'landscape' | null
    columns: string[]
    totals: string[]
  } | null
}
