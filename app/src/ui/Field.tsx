import { cn } from '../lib/utils'
import type { TestIdProps } from '../testids'

export function Field({
  label, required, hint, refId, children, className, error,
  'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  label?: React.ReactNode
  required?: boolean
  hint?: React.ReactNode
  refId?: string
  children: React.ReactNode
  className?: string
  error?: string
} & TestIdProps) {
  return (
    <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('min-w-0', className)}>
      {label && (
        <label className="lbl flex items-center justify-between gap-2">
          <span>{label}{required && <span className="text-red-500"> *</span>}</span>
          {refId && <span className="num text-[9px] text-slate-400 font-normal">{refId}</span>}
        </label>
      )}
      {children}
      {error && <span className="block text-[10px] text-red-600 mt-0.5">{error}</span>}
      {!error && hint && <span className="block text-[10px] text-slate-500 mt-0.5">{hint}</span>}
    </div>
  )
}

export function Input({ numeric, className, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { numeric?: boolean }) {
  return <input {...rest} className={cn('fld', numeric && 'fld-num font-bold', className)} />
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cn('fld cursor-pointer', className)}>{children}</select>
}

export function Textarea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cn('fld resize-y min-h-[52px]', className)} />
}

export function Checkbox({
  label, className, ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: React.ReactNode }) {
  return (
    <label className={cn('flex items-center gap-1.5 text-xs cursor-pointer select-none', className)}>
      <input type="checkbox" {...rest} className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-1 focus:ring-blue-500 cursor-pointer" />
      {label}
    </label>
  )
}

export function Toggle({
  checked, onChange, label, className,
  'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: { checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; className?: string } & TestIdProps) {
  return (
    <label className={cn('flex items-center gap-2 cursor-pointer select-none text-xs', className)}>
      <span
        onClick={() => onChange(!checked)}
        data-testid={testId}
        data-row-key={rowKey}
        data-col-key={colKey}
        className={cn('relative w-8 h-4 rounded-full transition shrink-0', checked ? 'bg-blue-600' : 'bg-slate-300')}
      >
        <span className={cn('absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all', checked ? 'right-0.5' : 'right-[18px]')} />
      </span>
      {label}
    </label>
  )
}

/** A read-only computed value presented as a field (DS-33). */
export function ReadOnly({ label, value, refId, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { label?: React.ReactNode; value: React.ReactNode; refId?: string; className?: string } & TestIdProps) {
  return (
    <Field label={label} refId={refId} className={className}>
      <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className="fld bg-slate-100 text-slate-600 border-slate-200 flex items-center min-h-[28px]">{value}</div>
    </Field>
  )
}

/** Label/value pair for dense definition blocks. */
export function Stat({ label, value, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { label: React.ReactNode; value: React.ReactNode; className?: string } & TestIdProps) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="micro truncate">{label}</div>
      <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className="text-xs font-bold text-slate-800 truncate">{value}</div>
    </div>
  )
}
