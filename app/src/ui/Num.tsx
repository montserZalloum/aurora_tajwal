import { cn } from '../lib/utils'
import { fmtHours, fmtMoney, fmtMoneyString, fmtNum, fmtInt } from '../lib/format'
import type { TestIdProps } from '../testids'

type Props = TestIdProps & {
  /**
   * A number for counts, hours and ratios; a STRING for an amount that came from
   * the API. CONVENTIONS §6 asks for two things at once — every number renders
   * through this component, and money stays the exact string the server sent — and
   * they are only compatible if this accepts both. A string is rendered at the
   * scale it arrived at and is never parsed (INV-5 does not stop at the network
   * boundary).
   */
  value: number | string
  kind?: 'int' | 'num' | 'hours' | 'money'
  dp?: number
  /** DS-24: negatives red-500, totals blue-600 */
  tone?: 'auto' | 'plain' | 'total' | 'good' | 'bad' | 'muted'
  bold?: boolean
  suffix?: string
  className?: string
}

/**
 * DS-11 / DS-51 — every number in the system renders through here:
 * monospace, tabular, LTR-isolated inside the RTL page, semantically coloured.
 */
export function Num({ value, kind = 'num', dp, tone = 'auto', bold, suffix, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: Props) {
  const text =
    typeof value === 'string' ? fmtMoneyString(value)
    : kind === 'int' ? fmtInt(value)
    : kind === 'hours' ? fmtHours(value)
    : kind === 'money' ? fmtMoney(value, dp ?? 3)
    : fmtNum(value, dp ?? 2)

  const negative = typeof value === 'string' ? value.trimStart().startsWith('-') : value < 0
  const resolved = tone === 'auto' ? (negative ? 'bad' : 'plain') : tone
  return (
    <span
      data-testid={testId}
      data-row-key={rowKey}
      data-col-key={colKey}
      className={cn(
        'num',
        bold && 'font-bold',
        resolved === 'bad' && 'text-red-500',
        resolved === 'good' && 'text-emerald-600',
        resolved === 'total' && 'text-blue-600 font-bold',
        resolved === 'muted' && 'text-slate-400',
        className,
      )}
    >
      {text}{suffix ? <span className="text-[0.85em] opacity-70">{suffix}</span> : null}
    </span>
  )
}

/** Latin/code strings (job numbers, IBANs, PO refs) — LTR + mono, DS-51. */
export function Code({ children, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { children: React.ReactNode; className?: string } & TestIdProps) {
  return <span data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('num font-medium', className)}>{children}</span>
}
