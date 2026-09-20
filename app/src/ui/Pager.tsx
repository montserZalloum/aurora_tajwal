import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fmtInt } from '../lib/format'
import { Button } from './Button'

export type PagerProps = {
  page: number
  limit: number
  totalRowCount: number
  onPage: (page: number) => void
}

/**
 * The list pager keeps the row window and the server's count in one small, RTL-aware
 * control. A list with no second page has no navigation affordance to show; the row
 * count beside it still remains useful context for the screen.
 */
export function Pager({ page, limit, totalRowCount, onPage }: PagerProps) {
  if (totalRowCount <= limit) return null

  const totalPages = Math.max(1, Math.ceil(totalRowCount / limit))
  const first = (page - 1) * limit + 1
  const last = Math.min(page * limit, totalRowCount)
  const stalePage = page > totalPages

  return (
    <nav className="flex items-center gap-2" dir="rtl" aria-label="التنقل بين الصفحات">
      <Button
        variant="secondary"
        touch
        icon={<ChevronRight className="w-4 h-4" />}
        aria-label="الصفحة السابقة"
        title="الصفحة السابقة"
        disabled={page <= 1}
        onClick={() => onPage(Math.max(1, page - 1))}
      >السابق</Button>
      <span className="text-xs text-slate-600 whitespace-nowrap text-center min-w-[9rem]">
        <span className="block font-semibold">صفحة <span className="num">{fmtInt(page)}</span> من <span className="num">{fmtInt(totalPages)}</span></span>
        <span className="block text-[10px] text-slate-500">
          {stalePage
            ? <>عرض <span className="num">{fmtInt(0)}</span> من أصل <span className="num">{fmtInt(totalRowCount)}</span></>
            : <>عرض <span className="num">{fmtInt(first)}–{fmtInt(last)}</span> من أصل <span className="num">{fmtInt(totalRowCount)}</span></>}
        </span>
      </span>
      <Button
        variant="secondary"
        touch
        icon={<ChevronLeft className="w-4 h-4" />}
        aria-label="الصفحة التالية"
        title="الصفحة التالية"
        disabled={page >= totalPages}
        onClick={() => onPage(Math.min(totalPages, page + 1))}
      >التالي</Button>
    </nav>
  )
}
