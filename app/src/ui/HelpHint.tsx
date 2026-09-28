import { useState } from 'react'
import { HelpCircle } from 'lucide-react'
import { TESTIDS } from '../testids'
import { Modal } from './Modal'

/**
 * Small reusable "?" trigger that opens a Modal explaining a concept in plain
 * language. Meant to sit beside a field/result label wherever a term needs a
 * non-technical explanation (start with R-1's "لحظة التسليم" / "ناتج يوم الحد").
 */
export function HelpHint({
  label, title, children, 'data-testid': testId, dialogTestId,
}: {
  /** Accessible name for the trigger, e.g. "شرح لحظة التسليم". */
  label: string
  title: React.ReactNode
  children: React.ReactNode
  'data-testid'?: string
  dialogTestId?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        aria-label={label}
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full border border-slate-300 text-slate-400 text-[10px] font-bold leading-none shrink-0 hover:bg-slate-100 hover:text-slate-700 hover:border-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 transition"
      >
        ?
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title} icon={<HelpCircle className="w-4 h-4" />} width="max-w-md" data-testid={dialogTestId ?? TESTIDS.dialog.helpHint}>
        <div className="text-xs text-slate-700 leading-relaxed space-y-2">{children}</div>
      </Modal>
    </>
  )
}
