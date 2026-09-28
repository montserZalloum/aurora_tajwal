import { X } from 'lucide-react'
import { cn } from '../lib/utils'
import { TESTIDS, type TestIdProps } from '../testids'

/** DS-43 — overlay, dark slate-800 header, white body, zoomIn. */
export function Modal({
  open, onClose, title, icon, children, footer, width = 'max-w-2xl', refId,
  closeTestId = TESTIDS.dialog.cancel, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  icon?: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
  width?: string
  refId?: string
  closeTestId?: string
} & TestIdProps) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 animate-fadeIn" onMouseDown={onClose}>
      <div
        data-testid={testId}
        data-row-key={rowKey}
        data-col-key={colKey}
        onMouseDown={(e) => e.stopPropagation()}
        className={cn('bg-white border border-slate-400 rounded shadow-2xl w-full flex flex-col max-h-[88vh] animate-zoomIn', width)}
      >
        <header className="bg-slate-800 text-white px-3 py-2 flex items-center justify-between gap-2 rounded-t shrink-0">
          <span className="flex items-center gap-2 text-xs font-bold">{icon}{title}</span>
          <span className="flex items-center gap-2">
            {refId && <span className="num text-[9px] bg-slate-700 border border-slate-600 rounded px-1.5 py-0.5 text-slate-300">{refId}</span>}
            <button data-testid={closeTestId} onClick={onClose} className="text-slate-400 hover:text-white transition"><X className="w-4 h-4" /></button>
          </span>
        </header>
        <div className="p-3 overflow-y-auto flex-1 min-h-0 space-y-3">{children}</div>
        {footer && <footer className="px-3 py-2 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0 rounded-b">{footer}</footer>}
      </div>
    </div>
  )
}

/** Right-edge drawer for inspectors that sit beside a list. */
export function Drawer({
  open, onClose, title, icon, children, footer, width = 'w-[440px]',
  closeTestId = TESTIDS.dialog.cancel, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  icon?: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
  width?: string
  closeTestId?: string
} & TestIdProps) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-start animate-fadeIn" onMouseDown={onClose}>
      <div data-testid={testId} data-row-key={rowKey} data-col-key={colKey} onMouseDown={(e) => e.stopPropagation()} className={cn('bg-white h-full flex flex-col shadow-2xl border-l border-slate-300 animate-fadeIn', width)}>
        <header className="bg-slate-800 text-white px-3 py-2 flex items-center justify-between shrink-0">
          <span className="flex items-center gap-2 text-xs font-bold">{icon}{title}</span>
          <button data-testid={closeTestId} onClick={onClose} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
        </header>
        <div className="p-3 overflow-y-auto flex-1 min-h-0 space-y-3">{children}</div>
        {footer && <footer className="px-3 py-2 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">{footer}</footer>}
      </div>
    </div>
  )
}
