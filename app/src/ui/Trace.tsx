import { useState } from 'react'
import { HelpCircle, ChevronLeft } from 'lucide-react'
import { cn } from '../lib/utils'
import { Num } from './Num'
import type { TraceStep } from '@tajwal/contracts'
import type { TestIdProps } from '../testids'

/**
 * The step shape moved to `@tajwal/contracts` in P0-T01 so the API's
 * `resolution_trace.steps` and this renderer share one type (phase-0 spec §2.3).
 * Re-exported here: pages keep importing `TraceStep` from `../../ui/Trace`.
 */
export type { TraceStep, TraceStepLayer } from '@tajwal/contracts'

/** Billing traces carry decimal values as strings (spec §4, INV-5). */
export type TraceDisplayStep = Omit<TraceStep, 'value'> & { value?: number | string }

/**
 * G1 / PRD §4.5 — "لماذا هذا الرقم؟". Every payslip, billing and classification
 * amount can hang one of these off itself. Click the marker to unfold the
 * resolution trace that produced the number.
 */
export function WhyThisNumber({
  value, kind = 'money', steps, title = 'لماذا هذا الرقم؟', className, placement = 'below', align = 'left', onOpen,
  'data-testid': testId, detailsTestId, stepTestId, closeTestId,
}: {
  value: number | string | null
  kind?: 'money' | 'hours' | 'num'
  steps: TraceDisplayStep[]
  title?: string
  className?: string
  /** Load a wire trace when the reader opens the popover. */
  onOpen?: () => void
  /**
   * Where the popover opens. `below` (the default) hangs it under the trigger, which is right
   * for a figure in the flow of a page. A trigger inside a panel pinned to the viewport's
   * bottom-right corner — T-1's day detail (P4-FIX-08) — needs `above`: the phase-4 gate walk
   * (16 Sep 2026) found the twelve steps rendered 600 px below the fold and 270 px past the
   * right edge, present in the DOM and visible to nobody (P4-FIX-16).
   */
  placement?: 'below' | 'above'
  /**
   * Which edge of the trigger the popover's own edge lines up with. `left` (the default)
   * grows it rightward; a trigger near the workspace's right edge — R-7's monthly المطلوب,
   * beside the RTL sidebar — needs `right`, which grows it leftward into the page.
   * Only honoured with `placement="below"`; `above` already grows leftward.
   */
  align?: 'left' | 'right'
  detailsTestId?: string
  stepTestId?: string
  closeTestId?: string
} & TestIdProps) {
  const [open, setOpen] = useState(false)
  return (
    <span className={cn('relative inline-flex items-center gap-1', className)}>
      {value === null ? <span className="text-slate-400">—</span> : <Num value={value} kind={kind} bold />}
      <button
        data-testid={testId}
        onClick={() => {
          const nextOpen = !open
          setOpen(nextOpen)
          if (nextOpen) onOpen?.()
        }}
        title={title}
        className={cn('text-slate-300 hover:text-blue-600 transition', open && 'text-blue-600')}
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <>
          <span data-testid={closeTestId} className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            data-testid={detailsTestId}
            className={cn(
              'absolute z-50 w-[420px] bg-white border border-slate-400 rounded shadow-2xl text-right animate-zoomIn',
              placement === 'above' ? 'bottom-5 right-0' : align === 'right' ? 'top-5 right-0' : 'top-5 left-0',
            )}
          >
            <div className="bg-slate-800 text-white px-2.5 py-1.5 text-[11px] font-bold flex items-center justify-between rounded-t">
              <span>{title}</span>
              <span className="num text-[9px] text-slate-400">§4.5 · G1</span>
            </div>
            <ol className="divide-y divide-slate-100">
              {steps.map((s, i) => (
                <li key={i} data-testid={stepTestId} data-row-key={s.ruleRef} className="px-2.5 py-1.5 flex items-start gap-2 hover:bg-slate-50">
                  <span className={cn(
                    'text-[9px] font-bold rounded px-1.5 py-0.5 shrink-0 mt-0.5 border',
                    s.layer === 'تجاوز' ? 'bg-red-50 text-red-700 border-red-200'
                    : s.layer === 'ناتج' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-50 text-slate-600 border-slate-200',
                  )}>{s.layer}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] font-semibold text-slate-800">{s.label}</span>
                    {s.detail && <span className="block text-[10px] text-slate-500 leading-snug">{s.detail}</span>}
                  </span>
                  {s.value !== undefined && (
                    <span className="shrink-0 text-[11px]">
                      <Num value={s.value} kind={kind === 'money' ? 'money' : 'num'} dp={kind === 'money' ? 3 : 2} bold />
                      {s.unit && <span className="text-[9px] text-slate-400 mr-0.5">{s.unit}</span>}
                    </span>
                  )}
                  {/* `s.ruleRef` (a rule id / spec reference) is never drawn: it means nothing to the operator (owner, 27 Sep 2026). */}
                </li>
              ))}
            </ol>
            <div className="bg-slate-50 border-t border-slate-200 px-2.5 py-1.5 flex items-center justify-between rounded-b">
              <span className="text-[10px] font-bold text-slate-600">الناتج النهائي</span>
              {value === null ? <span className="text-slate-400">—</span> : <Num value={value} kind={kind} tone="total" />}
            </div>
          </div>
        </>
      )}
    </span>
  )
}

/** Compact inline breadcrumb of the scope chain that resolved a rule (§4.2). */
export function ScopeChain({ chain, 'data-testid': testId }: { chain: string[] } & TestIdProps) {
  return (
    <span data-testid={testId} className="inline-flex items-center gap-1 flex-wrap">
      {chain.map((c, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <ChevronLeft className="w-3 h-3 text-slate-300" />}
          <span className={cn('text-[10px] rounded px-1.5 py-0.5 border', i === chain.length - 1 ? 'bg-blue-50 text-blue-700 border-blue-200 font-bold' : 'bg-slate-50 text-slate-500 border-slate-200')}>{c}</span>
        </span>
      ))}
    </span>
  )
}
