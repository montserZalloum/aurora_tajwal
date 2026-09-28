import { cn } from '../lib/utils'
import { Badge } from './Badge'
import type { ScreenDef } from '../nav/screens'
import { screenTestId } from '../testids'

/**
 * Every screen renders inside this. It supplies the sub-header toolbar
 * (icon chip · title · screen id · subtitle · actions) plus the scrolling
 * light workspace (DS-07). The page itself never scrolls — DS-01.
 */
export function Page({
  screen, title, subtitle, icon, actions, help, toolbar, children, className, contentClass, scroll = true, flush,
}: {
  /** Pass the registry entry so the id badge / device class stay in sync. */
  screen?: ScreenDef
  title?: React.ReactNode
  /** A `<ScreenHelp>` trigger, shown beside the title — kept apart from `actions`
   *  so it never competes with the screen's primary buttons. */
  help?: React.ReactNode
  subtitle?: React.ReactNode
  icon?: React.ReactNode
  actions?: React.ReactNode
  /** A second row under the header for filters and context selectors. */
  toolbar?: React.ReactNode
  children: React.ReactNode
  className?: string
  contentClass?: string
  /** Set false when the screen manages its own scrolling (grids). */
  scroll?: boolean
  /** Remove the workspace padding (full-bleed grids). */
  flush?: boolean
}) {
  const heading = title ?? screen?.titleAr
  const sub = subtitle ?? screen?.summary
  return (
    <div data-testid={screen ? screenTestId(screen.id) : undefined} className={cn('flex-1 flex flex-col min-w-0 min-h-0 bg-slate-100', className)}>
      <div className="bg-white border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-3 shrink-0 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          {icon && <div className="p-1.5 bg-blue-50 text-blue-600 rounded border border-blue-200 shrink-0">{icon}</div>}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm font-bold text-slate-800 truncate">{heading}</h1>
              {screen && <span className="num text-[10px] bg-blue-100 text-blue-700 font-bold px-1.5 py-0.5 rounded">{screen.id}</span>}
              {screen?.device === 'touch' && <Badge tone="purple">شاشة لمس — ميدانية</Badge>}
              {screen?.device === 'dual' && <Badge tone="cyan">مزدوجة — سطح مكتب/لمس</Badge>}
              {help}
            </div>
            {sub && <p className="text-[11px] text-slate-500 truncate">{sub}</p>}
          </div>
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
      </div>

      {toolbar && (
        <div className="bg-white border-b border-slate-200 px-4 py-2 flex flex-wrap items-center gap-2 shrink-0">
          {toolbar}
        </div>
      )}

      <main className={cn('flex-1 min-h-0 min-w-0 flex flex-col', scroll && 'overflow-y-auto', !flush && 'p-3 gap-3', contentClass)}>
        {children}
      </main>
    </div>
  )
}

/** Toolbar grouping: a labelled control cluster on a light chip. */
export function Control({ label, children, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { label?: React.ReactNode; children: React.ReactNode; className?: string; 'data-testid'?: string; 'data-row-key'?: string; 'data-col-key'?: string }) {
  return (
    <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded px-2 py-1', className)}>
      {label && <span className="text-[10px] text-slate-500 font-semibold whitespace-nowrap">{label}</span>}
      {children}
    </div>
  )
}

/** Bare select styled for the toolbar chip. */
export function ControlSelect({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={cn('text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 cursor-pointer', className)}>
      {children}
    </select>
  )
}

export function EmptyState({ icon, title, hint, action, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { icon?: React.ReactNode; title: React.ReactNode; hint?: React.ReactNode; action?: React.ReactNode; 'data-testid'?: string; 'data-row-key'?: string; 'data-col-key'?: string }) {
  return (
    <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-12 text-slate-400">
      {icon && <div className="w-10 h-10 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center">{icon}</div>}
      <div className="text-xs font-bold text-slate-600">{title}</div>
      {hint && <div className="text-[11px] max-w-sm">{hint}</div>}
      {action}
    </div>
  )
}

/** Vertical event timeline used by audit / version / approval screens. */
export function Timeline({ items, 'data-testid': testId }: { items: { time: React.ReactNode; title: React.ReactNode; actor?: React.ReactNode; body?: React.ReactNode; tone?: 'blue' | 'emerald' | 'red' | 'amber' | 'slate'; testId?: string; rowKey?: string }[]; 'data-testid'?: string }) {
  return (
    <ol data-testid={testId} className="relative border-r border-slate-200 pr-4 space-y-3 mr-1">
      {items.map((it, i) => (
        <li key={i} data-testid={it.testId} data-row-key={it.rowKey} className="relative">
          <span className={cn('absolute -right-[22px] top-1 w-2.5 h-2.5 rounded-full border-2 border-white', {
            blue: 'bg-blue-500', emerald: 'bg-emerald-500', red: 'bg-red-500', amber: 'bg-amber-500', slate: 'bg-slate-400',
          }[it.tone ?? 'slate'])} />
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-800">{it.title}</span>
            <span className="num text-[10px] text-slate-400">{it.time}</span>
            {it.actor && <span className="text-[10px] text-slate-500">— {it.actor}</span>}
          </div>
          {it.body && <div className="text-[11px] text-slate-600 mt-0.5">{it.body}</div>}
        </li>
      ))}
    </ol>
  )
}
