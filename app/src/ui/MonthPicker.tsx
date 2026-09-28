import { ChevronLeft, ChevronRight } from 'lucide-react'
import { MONTHS_AR } from '../lib/format'
import { currentPeriod, periodParts, shiftPeriod } from '../lib/business-date'
import { childTestId } from '../testids'

const iconButton =
  'p-0.5 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-200 disabled:opacity-40 disabled:pointer-events-none focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-400'

const pad2 = (n: number) => String(n).padStart(2, '0')

/**
 * A year as a stepper — ‹ 2026 › — rather than a list, so the control is the same size
 * however many years the data spans. RTL: the right-hand arrow goes back in time.
 */
export function YearStepper({ value, onChange, disabled, 'data-testid': testId, previousTestId, nextTestId }: { value: number; onChange: (year: number) => void; disabled?: boolean; 'data-testid'?: string; previousTestId?: string; nextTestId?: string }) {
  const previousId = previousTestId ?? (testId ? childTestId(testId, 'previous') : undefined)
  const nextId = nextTestId ?? (testId ? childTestId(testId, 'next') : undefined)
  return (
    <span data-testid={testId} className="flex items-center gap-0.5">
      <button data-testid={previousId} type="button" className={iconButton} aria-label="السنة السابقة" title="السنة السابقة" disabled={disabled} onClick={() => onChange(value - 1)}>
        <ChevronRight className="w-3 h-3" />
      </button>
      <span className="num text-xs font-bold text-slate-800 min-w-[2.25rem] text-center" aria-label="السنة">{value}</span>
      <button data-testid={nextId} type="button" className={iconButton} aria-label="السنة التالية" title="السنة التالية" disabled={disabled} onClick={() => onChange(value + 1)}>
        <ChevronLeft className="w-3 h-3" />
      </button>
    </span>
  )
}

/**
 * Toolbar month picker for a `yyyy-MM` period, meant to sit inside a `<Control>`.
 *
 * Nothing about it is fixed at build time: the month list is the twelve months of the
 * shown year, the year is a `<YearStepper>`, the outer arrows step one month and roll the
 * year over, and «الشهر الحالي» jumps back to the business clock's month (Asia/Amman).
 * The month `<select>`'s option VALUES are the full `yyyy-MM` strings the API takes.
 *
 * With `emptyLabel`, `''` is a legal value (e.g. «كل الفترات») and the select offers it;
 * stepping from the empty state starts at the current month.
 */
export function MonthPicker({
  value, onChange, emptyLabel, disabled, 'data-testid': testId, testIds,
}: {
  value: string
  onChange: (period: string) => void
  emptyLabel?: string
  disabled?: boolean
  'data-testid'?: string
  testIds?: { previous?: string; month?: string; yearPrevious?: string; yearNext?: string; next?: string; current?: string }
}) {
  const now = currentPeriod()
  const anchor = value || now
  const { year } = periodParts(anchor)
  const childId = (child: string) => {
    const override = child === 'year-previous' ? testIds?.yearPrevious : child === 'year-next' ? testIds?.yearNext : testIds?.[child as keyof typeof testIds]
    return override ?? (testId ? childTestId(testId, child) : undefined)
  }

  return (
    <div data-testid={testId} className="flex items-center gap-1" data-month-picker="">
      <button data-testid={childId('previous')} type="button" className={iconButton} aria-label="الشهر السابق" title="الشهر السابق" disabled={disabled} onClick={() => onChange(shiftPeriod(anchor, -1))}>
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
      <select
        data-testid={childId('month')}
        aria-label="الشهر"
        className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {MONTHS_AR.map((m, i) => <option key={m} data-row-key={`${year}-${pad2(i + 1)}`} value={`${year}-${pad2(i + 1)}`}>{m}</option>)}
      </select>
      <span className="border-r border-slate-300 pr-1 mr-0.5">
        <YearStepper data-testid={childId('year')} value={year} disabled={disabled} previousTestId={childId('year-previous')} nextTestId={childId('year-next')} onChange={(y) => onChange(`${y}-${pad2(periodParts(anchor).month)}`)} />
      </span>
      <button data-testid={childId('next')} type="button" className={iconButton} aria-label="الشهر التالي" title="الشهر التالي" disabled={disabled} onClick={() => onChange(shiftPeriod(anchor, 1))}>
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>
      {value !== now && !disabled && (
        <button
          data-testid={childId('current')}
          type="button"
          className="text-[10px] font-semibold text-blue-600 hover:text-blue-800 hover:underline whitespace-nowrap"
          onClick={() => onChange(now)}
        >
          الشهر الحالي
        </button>
      )}
    </div>
  )
}
