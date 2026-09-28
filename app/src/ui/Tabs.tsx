import { cn } from '../lib/utils'
import { optionTestId, type TestIdProps } from '../testids'

export type TabDef = { id: string; label: React.ReactNode; icon?: React.ReactNode; badge?: React.ReactNode; testId?: string; rowKey?: string }

/** Horizontal tab strip. */
export function Tabs({
  tabs, active, onChange, className, 'data-testid': testId,
}: { tabs: TabDef[]; active: string; onChange: (id: string) => void; className?: string } & TestIdProps) {
  return (
    <div data-testid={testId} className={cn('flex items-center gap-1 bg-white px-2 shrink-0 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_0_theme(colors.slate.200)]', className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          data-testid={t.testId ?? (testId ? optionTestId(testId, t.id) : undefined)}
          data-row-key={t.rowKey ?? t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            'flex items-center gap-1.5 px-3 py-2 text-xs whitespace-nowrap border-b-2 transition',
            active === t.id
              ? 'border-blue-600 text-blue-700 font-bold bg-blue-50/50'
              : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50 font-semibold',
          )}
        >
          {t.icon}{t.label}{t.badge}
        </button>
      ))}
    </div>
  )
}

/** Vertical sub-navigation rail (the dark in-page sidebar of the E-2 sample). */
export function SideTabs({
  tabs, active, onChange, title, footer, className,
  'data-testid': testId,
}: {
  tabs: TabDef[]
  active: string
  onChange: (id: string) => void
  title?: React.ReactNode
  footer?: React.ReactNode
  className?: string
} & TestIdProps) {
  return (
    <aside data-testid={testId} className={cn('w-52 bg-slate-900 text-slate-300 flex flex-col justify-between shrink-0 border-l border-slate-800 p-2 overflow-y-auto', className)}>
      <div className="space-y-1">
        {title && <div className="px-2 py-1 text-[10px] font-semibold text-slate-400">{title}</div>}
        {tabs.map((t) => (
          <button
            key={t.id}
            data-testid={t.testId ?? (testId ? optionTestId(testId, t.id) : undefined)}
            data-row-key={t.rowKey ?? t.id}
            onClick={() => onChange(t.id)}
            className={cn(
              'w-full text-right px-2.5 py-1.5 rounded flex items-center justify-between gap-2 text-xs transition',
              active === t.id ? 'bg-blue-600 text-white font-bold' : 'hover:bg-slate-800 text-slate-300',
            )}
          >
            <span className="flex items-center gap-2 min-w-0"><span className="shrink-0">{t.icon}</span><span className="truncate">{t.label}</span></span>
            {t.badge}
          </button>
        ))}
      </div>
      {footer && <div className="bg-slate-950 p-2 rounded border border-slate-800 text-[11px] mt-2">{footer}</div>}
    </aside>
  )
}

/** Segmented control for small mode switches. */
export function Segmented<T extends string>({
  options, value, onChange, className, touch, 'data-testid': testId,
}: {
  options: { value: T; label: React.ReactNode; icon?: React.ReactNode; testId?: string; rowKey?: string }[]
  value: T
  onChange: (v: T) => void
  className?: string
  touch?: boolean
} & TestIdProps) {
  return (
    <div data-testid={testId} className={cn('inline-flex flex-wrap items-center bg-slate-100 border border-slate-300 rounded p-0.5 gap-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          data-testid={o.testId ?? (testId ? optionTestId(testId, o.value) : undefined)}
          data-row-key={o.rowKey ?? o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex items-center gap-1 rounded transition whitespace-nowrap',
            touch ? 'px-4 min-h-[44px] text-sm' : 'px-2.5 py-1 text-[11px]',
            value === o.value ? 'bg-white text-blue-700 font-bold shadow-sm border border-slate-200' : 'text-slate-600 hover:text-slate-900 font-semibold',
          )}
        >
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  )
}
