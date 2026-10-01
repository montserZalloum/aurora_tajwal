import { useMemo, useState } from 'react'
import { Hours, type DailySheetChangeEvent } from '@tajwal/contracts'
import { fmtDateTime } from '../lib/format'
import { Badge } from './Badge'
import { Button } from './Button'

const INLINE_LIMIT = 5

function localHours(seconds: number): string {
  const decimal = Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1).toFixed(1)
  return decimal.replace(/[0-9.]/g, (digit) => digit === '.' ? '٫' : String.fromCharCode(digit.charCodeAt(0) + 0x0630))
}

function labelFor(event: DailySheetChangeEvent): string {
  if (event.event_type === 'returned_holder_edit') return 'عُدِّل بعد الإرجاع'
  if (event.event_type === 'change_reconciled') return 'تغيّر بعد اكتمال الاعتماد'
  if (event.event_type === 'approval_invalidated') return 'بلا سلسلة اعتماد'
  return 'تغيّر بعد إرساله إليك'
}

function rowLabel(row: DailySheetChangeEvent['rows'][number]): string {
  if (row.before === null && row.after) return `أُضيف: ${row.person_name_ar}`
  if (row.after === null && row.before) return `أُزيل: ${row.person_name_ar}`
  if (row.before && row.after && row.before.payable_seconds !== row.after.payable_seconds) {
    return `${row.person_name_ar}: ${localHours(row.before.payable_seconds)} ← ${localHours(row.after.payable_seconds)} ساعة`
  }
  return `تغيّرت بيانات ${row.person_name_ar}`
}

export function ApprovalChanges({
  events,
  cycle,
  testId,
  toggleTestId,
}: {
  events: readonly DailySheetChangeEvent[]
  cycle?: number | null
  testId: string
  toggleTestId: string
}) {
  const [expanded, setExpanded] = useState(false)
  const rows = useMemo(() => events.flatMap((event) => event.rows.map((row) => ({ event, row }))), [events])
  if (events.length === 0) return null
  const visibleRows = expanded ? rows : rows.slice(0, INLINE_LIMIT)
  const hasMore = rows.length > INLINE_LIMIT

  return (
    <section data-testid={testId} className="rounded border border-amber-200 bg-amber-50 p-3 text-sm" aria-label="تغييرات بيانات الكشف">
      <div className="space-y-2">
        {events.map((event, index) => (
          <div key={`${event.at}-${event.event_type}-${index}`} className="flex flex-wrap items-center gap-2">
            <Badge tone={event.event_type === 'approval_invalidated' ? 'red' : 'amber'}>{labelFor(event)}</Badge>
            {event.event_type === 'change_reconciled' && cycle != null && <span>الدورة <bdi>{new Intl.NumberFormat('ar-JO').format(cycle)}</bdi></span>}
            <span className="text-slate-700">{event.actor_display_name} · {fmtDateTime(event.at)}</span>
            {event.reason_ar && event.reason_ar !== labelFor(event) && (
              <span className="text-slate-600">السبب: {event.reason_ar}</span>
            )}
          </div>
        ))}
      </div>
      {rows.length > 0 && <ul className="mt-2 list-disc space-y-1 pe-5 text-slate-800">
        {visibleRows.map(({ event, row }, index) => (
          <li key={`${event.at}-${row.attendance_record_id}-${index}`}>{rowLabel(row)}</li>
        ))}
      </ul>}
      {hasMore && <Button data-testid={toggleTestId} className="mt-2 min-h-11" variant="secondary" onClick={() => setExpanded((value) => !value)}>
        {expanded ? 'عرض تغييرات أقل' : `عرض كل التغييرات (${new Intl.NumberFormat('ar-JO').format(rows.length)}) · تُعرض ${new Intl.NumberFormat('ar-JO').format(INLINE_LIMIT)} أولاً`}
      </Button>}
    </section>
  )
}
