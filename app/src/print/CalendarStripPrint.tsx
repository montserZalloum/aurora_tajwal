import { Num } from '../ui/Num'
import { cn } from '../lib/utils'
import { PrintShell } from './components'
import type { PrintPayload, PrintRow } from './types'

/**
 * The `roster_variance` calendar strip (T10b, W3-5). The stored row is department × month, carrying
 * payroll's roster seconds split into `dNN_rostered_hours`; this layout pivots those into a day axis
 * and prints each value exactly as it arrived — it computes no total, sum or derived figure.
 *
 * PRD §6.0(3) literally inside the RTL page: day 1 leftmost ascending rightwards (`dir="ltr"` on the
 * day block alone), department names to the right of the days, and the month totals block beyond them
 * at the far right. `PrintShell` supplies the run-info block and A-25's fixed clock and forces
 * landscape for this kind.
 */

type Department = {
  key: string
  name: string
  site: string
  declaredHeads: string
  employedHeads: string
  declaredHours: string
  rosteredHours: string
  varianceHours: string
  cells: Map<number, string>
}

const DAY_COLUMN = /^d(\d{2})_rostered_hours$/

function pivot(rows: readonly PrintRow[]): { days: number[]; departments: Department[] } {
  const daySet = new Set<number>()
  const departments: Department[] = []
  for (const row of rows) {
    const cells = new Map<number, string>()
    for (const [key, value] of Object.entries(row)) {
      const match = DAY_COLUMN.exec(key)
      if (!match) continue
      if (value === null || value === undefined || value === '') continue
      const day = Number(match[1])
      cells.set(day, String(value))
      daySet.add(day)
    }
    departments.push({
      key: String(row.department_id ?? ''),
      name: String(row.department_name_ar ?? ''),
      site: String(row.site_name_ar ?? ''),
      declaredHeads: String(row.declared_heads ?? ''),
      employedHeads: String(row.employed_heads ?? ''),
      declaredHours: String(row.declared_hours ?? ''),
      rosteredHours: String(row.rostered_hours ?? ''),
      varianceHours: String(row.variance_hours ?? ''),
      cells,
    })
  }
  return { days: [...daySet].toSorted((left, right) => left - right), departments }
}

function toneOf(value: string): string {
  const trimmed = value.trimStart()
  if (trimmed.startsWith('-')) return 'text-red-600'
  if (/^0(?:\.0+)?$/.test(trimmed)) return 'text-slate-300'
  return 'text-emerald-700'
}

const TOTALS_WIDTH = '11rem'
const NAME_WIDTH = '7rem'
const DAY_BLOCK_COLUMNS = (days: number) => `1.6rem repeat(${days}, minmax(0, 1fr))`

export function CalendarStripPrint({ payload }: { payload: PrintPayload }) {
  const { days, departments } = pivot(payload.rows)
  if (departments.length === 0 || days.length === 0) {
    return (
      <PrintShell payload={payload}>
        <p className="mt-6 text-center text-[11px] text-slate-400" dir="rtl">لا توجد ساعات روستر في هذه الفترة</p>
      </PrintShell>
    )
  }
  const columns = { gridTemplateColumns: DAY_BLOCK_COLUMNS(days.length) }
  return (
    <PrintShell payload={payload}>
      <section className="mt-2" data-testid="calendar-strip">
        <div className="mb-1 flex items-end justify-between">
          <h2 className="text-[11px] font-bold text-slate-700">ساعات الروستر اليومية لكل قسم</h2>
          <span className="text-[9px] text-slate-500">الأرقام في الأيام = ساعات الروستر في اليوم؛ وإجمالي الشهر على أقصى اليمين</span>
        </div>
        <div className="border border-slate-200">
          <div className="flex items-stretch border-b border-slate-300 bg-slate-100 text-[7px] font-bold text-slate-600" dir="rtl">
            <div className="shrink-0 border-l border-slate-300 px-1 py-0.5 text-center" style={{ width: TOTALS_WIDTH }}>إجمالي الشهر</div>
            <div className="shrink-0 border-l border-slate-300 px-1 py-0.5 text-center" style={{ width: NAME_WIDTH }}>القسم</div>
            <div className="min-w-0 flex-1" dir="ltr">
              <div className="grid" style={columns}>
                <div className="truncate px-0.5 text-center" dir="rtl">اليوم</div>
                {days.map((day) => <div key={day} className="num truncate text-center">{day}</div>)}
              </div>
            </div>
          </div>
          {departments.map((department) => (
            <div key={department.key} className="flex items-stretch border-b border-slate-200 last:border-b-0" dir="rtl">
              <div className="shrink-0 border-l border-slate-200 px-1 py-[1px] text-[6px] leading-tight" style={{ width: TOTALS_WIDTH }}>
                <div className="flex items-center justify-between gap-1"><span className="text-slate-500">معلن</span><Num className="min-w-0 truncate" value={department.declaredHours} kind="hours" /></div>
                <div className="flex items-center justify-between gap-1"><span className="text-slate-500">روستر</span><Num className="min-w-0 truncate" value={department.rosteredHours} kind="hours" /></div>
                <div className="flex items-center justify-between gap-1"><span className="text-slate-500">الفرق</span><Num className="min-w-0 truncate" value={department.varianceHours} kind="hours" tone="total" /></div>
                <div className="flex items-center justify-between gap-1"><span className="text-slate-500">أفراد معلن</span><Num className="min-w-0 truncate" value={department.declaredHeads} kind="int" /></div>
                <div className="flex items-center justify-between gap-1"><span className="text-slate-500">أفراد روستر</span><Num className="min-w-0 truncate" value={department.employedHeads} kind="int" /></div>
              </div>
              <div className="shrink-0 truncate border-l border-slate-200 px-1 py-[1px]" style={{ width: NAME_WIDTH }} dir="rtl">
                <div className="truncate text-[7px] font-semibold text-slate-700">{department.name}</div>
                {department.site && <div className="truncate text-[6px] text-slate-400">{department.site}</div>}
              </div>
              <div className="min-w-0 flex-1" dir="ltr">
                <div className="grid" style={columns}>
                  <div />
                  {days.map((day) => {
                    const value = department.cells.get(day)
                    return (
                      <div key={day} className="min-w-0 truncate border-l border-slate-100 px-0 text-center">
                        {value === undefined
                          ? <span className="text-[6px] text-slate-200">·</span>
                          : <span className={cn('num text-[6px] leading-none', toneOf(value))}>{value}</span>}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </PrintShell>
  )
}
