import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Loader2 } from 'lucide-react'
import { cn } from '../lib/utils'
import type { TestIdProps } from '../testids'

/** Decorative spinner; provide a visible loading label in the containing control. */
export function LoadingSpinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden="true" className={cn('h-5 w-5 animate-spin', className)} />
}

/** Blocks pointer and keyboard interaction across the app while an operation is pending. */
export function LoadingOverlay({ open, label = 'جارٍ التحميل…', 'data-testid': testId }: {
  open: boolean
  label?: string
} & TestIdProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) return
    // The browser's modal top layer makes the rest of the document inert,
    // traps focus and restores it when the operation finishes.
    dialog.showModal()
    return () => dialog.close()
  }, [open])

  if (!open) return null

  return createPortal(
    <dialog
      ref={dialogRef}
      data-testid={testId}
      aria-label={label}
      tabIndex={-1}
      onCancel={(event) => event.preventDefault()}
      className="m-auto rounded border border-slate-300 bg-white p-5 text-slate-800 shadow-2xl backdrop:bg-slate-900/40"
    >
      <div role="status" className="flex items-center gap-2 text-xs font-bold">
        <LoadingSpinner className="text-blue-600" />
        {label}
      </div>
    </dialog>,
    document.body,
  )
}
