import { cn } from '../lib/utils'
import type { TestIdProps } from '../testids'

export type Tone =
  | 'slate' | 'blue' | 'emerald' | 'red' | 'amber' | 'purple' | 'orange' | 'cyan' | 'pink'

const TONES: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-700 border-slate-300',
  blue: 'bg-blue-100 text-blue-700 border-blue-300',
  emerald: 'bg-emerald-100 text-emerald-700 border-emerald-300',
  red: 'bg-red-100 text-red-700 border-red-300',
  amber: 'bg-amber-100 text-amber-800 border-amber-300',
  purple: 'bg-purple-100 text-purple-700 border-purple-300',
  orange: 'bg-orange-100 text-orange-700 border-orange-300',
  cyan: 'bg-cyan-100 text-cyan-700 border-cyan-300',
  pink: 'bg-pink-100 text-pink-700 border-pink-300',
}

/** DS-41. `mono` for Latin codes; Arabic labels skip uppercase/tracking (PRD §6.0-4). */
export function Badge({
  children, tone = 'slate', mono, className, dot,
  'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey,
}: {
  children: React.ReactNode
  tone?: Tone
  mono?: boolean
  dot?: boolean
  className?: string
} & TestIdProps) {
  return (
    <span data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn(
      'inline-flex items-center gap-1 border rounded-full px-2 py-0.5 text-[9px] font-bold whitespace-nowrap',
      TONES[tone], mono && 'num', className,
    )}>
      {dot && <span className={cn('w-1.5 h-1.5 rounded-full', {
        slate: 'bg-slate-500', blue: 'bg-blue-500', emerald: 'bg-emerald-500', red: 'bg-red-500',
        amber: 'bg-amber-500', purple: 'bg-purple-500', orange: 'bg-orange-500', cyan: 'bg-cyan-500',
        pink: 'bg-pink-500',
      }[tone])} />}
      {children}
    </span>
  )
}

/** Square-cornered variant used for rule/requirement IDs (FR-EMP-1, BR-9b …). */
export function RefTag({ children, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { children: React.ReactNode; className?: string } & TestIdProps) {
  return (
    // a11y-tokens §1: slate-400 on slate-50 was 2.45:1; this text needs 4.5:1.
    <span data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('num text-[9px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded px-1 py-0.5', className)}>
      {children}
    </span>
  )
}

/** DS-42 — live status dot. */
export function StatusDot({ tone = 'emerald', pulse, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { tone?: Tone; pulse?: boolean } & TestIdProps) {
  const bg = {
    slate: 'bg-slate-400', blue: 'bg-blue-500', emerald: 'bg-emerald-500', red: 'bg-red-500',
    amber: 'bg-amber-500', purple: 'bg-purple-500', orange: 'bg-orange-500', cyan: 'bg-cyan-500',
    pink: 'bg-pink-500',
  }[tone]
  return <span data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('inline-block w-2 h-2 rounded-full shrink-0', bg, pulse && 'animate-pulse')} />
}
