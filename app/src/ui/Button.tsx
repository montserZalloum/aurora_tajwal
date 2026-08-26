import { cn } from '../lib/utils'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success'

const V: Record<Variant, string> = {
  primary: 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white border-transparent shadow-sm font-bold',
  success: 'bg-emerald-600 hover:bg-emerald-700 text-white border-transparent shadow-sm font-bold',
  danger: 'bg-red-600 hover:bg-red-700 text-white border-transparent shadow-sm font-bold',
  // DS-44
  secondary: 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300 font-bold',
  ghost: 'bg-transparent hover:bg-slate-100 text-slate-600 border-transparent font-semibold',
}

export function Button({
  variant = 'secondary', shortcut, icon, children, className, touch, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  shortcut?: string
  icon?: React.ReactNode
  /** DS-54 — ≥44px target for tablet/field screens. */
  touch?: boolean
}) {
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded border text-xs transition select-none',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        touch ? 'min-h-[44px] px-4 text-sm' : 'px-3 py-1.5',
        V[variant], className,
      )}
    >
      {icon}
      {children}
      {shortcut && <span className="num text-[9px] opacity-70">[{shortcut}]</span>}
    </button>
  )
}

/** Icon-only square button. */
export function IconButton({
  icon, className, touch, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: React.ReactNode; touch?: boolean }) {
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex items-center justify-center rounded border border-slate-300 bg-white text-slate-600',
        'hover:bg-slate-100 hover:text-slate-900 transition disabled:opacity-40',
        touch ? 'w-11 h-11' : 'w-7 h-7', className,
      )}
    >
      {icon}
    </button>
  )
}
