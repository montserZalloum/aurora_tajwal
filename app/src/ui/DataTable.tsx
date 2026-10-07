import { cn } from '../lib/utils'
import { fmtInt } from '../lib/format'
import type { TestIdProps } from '../testids'

/**
 * PRD §6.0(4): Arabic has no letter case, and letter-spacing breaks Arabic glyph
 * joining — `tracking-*` on Arabic renders as disconnected letterforms that read
 * as broken, not as emphasis. So a sub-label only gets the mono/tracked Latin
 * treatment when it actually contains no Arabic.
 */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F]/
export const isArabic = (v: unknown) => typeof v === 'string' && ARABIC.test(v)

export type Col<T> = {
  key: string
  /** Arabic header label. */
  header: React.ReactNode
  /** Sub-label under the header. Latin (code, unit) renders mono + tracked;
   *  Arabic renders in plain weight/colour instead — see §6.0(4) above. */
  sub?: string
  render: (row: T, index: number) => React.ReactNode
  /** Numeric columns get font-mono + LTR + right alignment inside RTL (DS-23). */
  numeric?: boolean
  align?: 'start' | 'center' | 'end'
  width?: string
  className?: string
  headClass?: string
  /** Rendered in the totals row when `footer` is enabled. */
  total?: (rows: T[], totals?: Record<string, unknown>) => React.ReactNode
  /** Column is pinned to the start edge (DS-56 frozen name column). */
  sticky?: boolean
}

type Props<T> = {
  cols: Col<T>[]
  rows: T[]
  rowKey: (row: T, index: number) => string | number
  /** DS-24 — semantic row tinting. */
  rowTone?: (row: T, index: number) => 'ok' | 'warn' | 'danger' | 'muted' | 'info' | undefined
  onRowClick?: (row: T, index: number) => void
  selectedKey?: string | number
  /** Show the totals row assembled from `col.total`. */
  footer?: boolean
  /** Server aggregate block for a paged list. */
  totals?: Record<string, unknown>
  /** Server total across every filtered row, not only the current page. */
  totalRowCount?: number
  /** PRD-INV-9 — every total states the row count it was computed over. */
  countLabel?: string
  empty?: React.ReactNode
  className?: string
  /** Wrap in a scroll viewport with a sticky header (DS-25). */
  stickyHead?: boolean
  dense?: boolean
  /** DS-54 — larger rows for tablet screens. */
  touch?: boolean
} & TestIdProps & {
  /** Repeated-row selector. Pair it with `rowKey`'s stable business key. */
  rowTestId?: string | ((row: T, index: number) => string)
  /** Optional selector for every data cell; each cell also exposes both keys. */
  cellTestId?: string | ((row: T, col: Col<T>, index: number) => string)
}

const TONE: Record<string, string> = {
  ok: 'bg-emerald-50/60',
  warn: 'bg-amber-50/60',
  danger: 'bg-red-50/60',
  info: 'bg-blue-50/50',
  muted: 'bg-slate-50 text-slate-400',
}

/**
 * The ERP table: DS-20…DS-25. Sticky header, hover rows, mono numerics,
 * totals row that always declares its row count.
 */
export function DataTable<T>({
  cols, rows, rowKey, rowTone, onRowClick, selectedKey, footer, countLabel = 'صف',
  totals, totalRowCount, empty = 'لا توجد بيانات', className, stickyHead = true, dense, touch,
  rowTestId, cellTestId, 'data-testid': testId,
}: Props<T>) {
  const pad = touch ? 'px-3 py-3' : dense ? 'px-2 py-1.5' : 'px-2.5 py-2'
  return (
    <div className={cn('w-full overflow-auto', className)}>
      <table data-testid={testId} className={cn('w-full border-collapse', touch ? 'text-sm' : 'text-xs')}>
        <thead className={cn(stickyHead && 'sticky top-0 z-20')}>
          <tr className="bg-slate-50 border-b border-slate-200">
            {cols.map((c) => (
              <th
                key={c.key}
                style={{ width: c.width }}
                className={cn(
                  'bg-slate-50 font-semibold text-slate-600 text-[10px] whitespace-nowrap border-b border-slate-200',
                  pad,
                  c.numeric || c.align === 'end' ? 'text-left' : c.align === 'center' ? 'text-center' : 'text-right',
                  c.sticky && 'sticky right-0 z-30 shadow-[-1px_0_0_0_#e2e8f0]',
                  c.headClass,
                )}
              >
                {c.header}
                {c.sub && (
                  isArabic(c.sub)
                    // a11y-tokens §1: slate-600 on the slate-50 head exceeds 4.5:1.
                    ? <span className="block text-[9px] text-slate-600 font-normal">{c.sub}</span>
                    : <span className="block num text-[9px] text-slate-600 font-normal tracking-wider">{c.sub}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={cols.length} className="text-center text-slate-400 py-8 text-xs">{empty}</td></tr>
          )}
          {rows.map((row, i) => {
            const tone = rowTone?.(row, i)
            const selected = selectedKey !== undefined && rowKey(row, i) === selectedKey
            const stableKey = String(rowKey(row, i))
            const testIdForRow = typeof rowTestId === 'function' ? rowTestId(row, i) : rowTestId
            const defaultCellTestId = typeof rowTestId === 'string' && rowTestId.endsWith('-row')
              ? `${rowTestId.slice(0, -4)}-cell`
              : undefined
            return (
              <tr
                key={rowKey(row, i)}
                data-testid={testIdForRow}
                data-row-key={stableKey}
                aria-selected={selectedKey !== undefined ? selected : undefined}
                onClick={onRowClick ? () => onRowClick(row, i) : undefined}
                className={cn(
                  'border-b border-slate-100 transition',
                  tone && TONE[tone],
                  selected ? 'bg-blue-50 ring-1 ring-inset ring-blue-300' : 'hover:bg-slate-50',
                  onRowClick && 'cursor-pointer',
                )}
              >
                {cols.map((c) => (
                  <td
                    key={c.key}
                    data-testid={typeof cellTestId === 'function' ? cellTestId(row, c, i) : cellTestId ?? defaultCellTestId}
                    data-row-key={stableKey}
                    data-col-key={c.key}
                    className={cn(
                      pad, 'align-middle',
                      c.numeric && 'num font-bold',
                      c.numeric || c.align === 'end' ? 'text-left' : c.align === 'center' ? 'text-center' : 'text-right',
                      c.sticky && cn('sticky right-0 z-10 shadow-[-1px_0_0_0_#e2e8f0]', selected ? 'bg-blue-50' : tone ? TONE[tone] : 'bg-white'),
                      c.className,
                    )}
                  >
                    {c.render(row, i)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
        {footer && (rows.length > 0 || totalRowCount !== undefined) && (() => {
          // PRD-INV-9: the row count must always appear. Put it in the first column
          // that has no total of its own; if every column totals, stack it under
          // the first column's total rather than dropping it.
          const free = cols.findIndex((c) => !c.total)
          const countAt = free === -1 ? 0 : free
          const stacked = free === -1
          const count = (
            <span className={cn('text-[10px] text-slate-600 font-semibold whitespace-nowrap', stacked && 'block mt-0.5')}>
              الإجمالي عن <span className="num font-bold text-slate-800">{fmtInt(totalRowCount ?? rows.length)}</span> {countLabel}
            </span>
          )
          return (
            <tfoot className="sticky bottom-0 z-20">
              <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold">
                {cols.map((c, ci) => (
                  <td
                    key={c.key}
                    className={cn(
                      pad, 'text-blue-700',
                      c.numeric && !(ci === countAt && stacked) && 'num',
                      c.numeric || c.align === 'end' ? 'text-left' : c.align === 'center' ? 'text-center' : 'text-right',
                      c.sticky && 'sticky right-0 z-10 bg-slate-100',
                    )}
                  >
                    {c.total ? (
                      ci === countAt && stacked
                        ? <><span className={cn(c.numeric && 'num')}>{c.total(rows, totals)}</span>{count}</>
                        : c.total(rows, totals)
                    ) : ci === countAt ? count : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          )
        })()}
      </table>
    </div>
  )
}

/** PRD-INV-9 — standalone row-count declaration for aggregates outside a table. */
export function RowCount({ n, label = 'صف', className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: { n: number; label?: string; className?: string } & TestIdProps) {
  return (
    <span data-testid={testId} data-row-key={rowKey} data-col-key={colKey} className={cn('text-[10px] text-slate-500', className)}>
      محسوب عن <span className="num font-bold text-slate-700">{fmtInt(n)}</span> {label}
    </span>
  )
}
