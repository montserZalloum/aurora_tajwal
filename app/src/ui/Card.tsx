import { cn } from '../lib/utils'
import { RefTag } from './Badge'
import type { TestIdProps } from '../testids'

/** The standard white surface: DS-40 shell for every grouped block on a page. */
export function Card({
  title, icon, refId, actions, children, className, bodyClass, dense, footer,
  'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  title?: React.ReactNode
  icon?: React.ReactNode
  /** Requirement / rule id shown on the far edge of the card header. */
  refId?: string
  actions?: React.ReactNode
  children?: React.ReactNode
  className?: string
  bodyClass?: string
  dense?: boolean
  footer?: React.ReactNode
} & TestIdProps) {
  return (
    /* No `min-h-0` here by default: it lets the card shrink below its own content
       in any flex column, and since the card is not a scroll container the content
       then paints past the white surface onto the workspace. A card that is meant
       to fill and scroll a region opts in with `className="flex-1 min-h-0"`. */
    <section data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('card flex flex-col', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 shrink-0">
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
            {icon && <span className="text-blue-600">{icon}</span>}
            {title}
          </span>
          <span className="flex items-center gap-2">
            {actions}
            {refId && <RefTag>{refId}</RefTag>}
          </span>
        </header>
      )}
      {/* The body is the card's only flexible region: it must be able to shrink
          below its content (`flex-1 min-h-0`) and lay its children out as flex
          items (`flex flex-col`), so a scrolling child — DataTable's viewport,
          an `overflow-auto` list — collapses and scrolls inside the card instead
          of painting past the white surface onto the workspace (DS-01/DS-25). */}
      <div className={cn(dense ? 'p-0' : 'p-3', 'flex-1 min-h-0 flex flex-col', bodyClass)}>{children}</div>
      {footer && <footer className="px-3 py-1.5 border-t border-slate-200 bg-slate-50 text-[11px] shrink-0">{footer}</footer>}
    </section>
  )
}

/** DS-40 — KPI tile: micro label, big number, coloured icon chip, context line. */
export function KpiCard({
  label, value, icon, tone = 'blue', context, className,
  'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  label: string
  value: React.ReactNode
  icon?: React.ReactNode
  tone?: 'blue' | 'emerald' | 'red' | 'amber' | 'purple' | 'slate' | 'orange' | 'cyan' | 'pink'
  context?: React.ReactNode
  className?: string
} & TestIdProps) {
  const chip = {
    blue: 'bg-blue-50 text-blue-600 border-blue-200',
    emerald: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    red: 'bg-red-50 text-red-600 border-red-200',
    amber: 'bg-amber-50 text-amber-600 border-amber-200',
    purple: 'bg-purple-50 text-purple-600 border-purple-200',
    slate: 'bg-slate-100 text-slate-600 border-slate-200',
    orange: 'bg-orange-50 text-orange-600 border-orange-200',
    cyan: 'bg-cyan-50 text-cyan-600 border-cyan-200',
    pink: 'bg-pink-50 text-pink-600 border-pink-200',
  }[tone]
  return (
    <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('card p-2.5 flex items-start justify-between gap-2', className)}>
      <div className="min-w-0">
        <div className="micro truncate">{label}</div>
        <div className="text-2xl font-bold leading-tight mt-0.5">{value}</div>
        {context && <div className="text-[10px] text-slate-500 mt-0.5 truncate">{context}</div>}
      </div>
      {icon && <span className={cn('shrink-0 w-8 h-8 rounded border flex items-center justify-center', chip)}>{icon}</span>}
    </div>
  )
}

/** Coloured advisory strip — the amber/blue explanation blocks used across the samples. */
export function Callout({
  tone = 'blue', title, icon, right, children, className,
  'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  tone?: 'blue' | 'amber' | 'red' | 'emerald' | 'slate' | 'purple'
  title?: React.ReactNode
  icon?: React.ReactNode
  right?: React.ReactNode
  children?: React.ReactNode
  className?: string
} & TestIdProps) {
  const t = {
    blue: 'bg-blue-50 border-blue-300 text-blue-900',
    amber: 'bg-amber-50 border-amber-300 text-amber-900',
    red: 'bg-red-50 border-red-300 text-red-900',
    emerald: 'bg-emerald-50 border-emerald-300 text-emerald-900',
    slate: 'bg-slate-50 border-slate-300 text-slate-800',
    purple: 'bg-purple-50 border-purple-300 text-purple-900',
  }[tone]
  return (
    <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('border rounded p-2.5 shadow-sm space-y-1', t, className)}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-2 font-bold text-xs">
          <span className="flex items-center gap-1.5">{icon}{title}</span>
          {right}
        </div>
      )}
      {children && <div className="text-[11px] leading-relaxed opacity-90">{children}</div>}
    </div>
  )
}
