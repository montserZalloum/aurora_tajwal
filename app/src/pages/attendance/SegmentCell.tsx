import { useState } from 'react'
import { MoonStar, Pencil, ExternalLink } from 'lucide-react'
import { Badge } from '../../ui/Badge'
import { IconButton } from '../../ui/Button'
import { cn } from '../../lib/utils'
import {
  SEGMENT_ORIGIN_AR,
  ammanClockOf,
  emptyDraft,
  isRowEditable,
  segmentRowModel,
  segmentSummaryAr,
  type SegmentDraft,
} from './segment-rows'
import type { AttendanceSegment, SuggestedSegment } from '@tajwal/contracts'

/**
 * PD-673 R1 / study §20 — THE TOUCH SEGMENT ROW, shared verbatim by T-2, T-3 and T-10.
 *
 * The lane's whole risk is touch UX, so the row is built for a tablet first and a mouse
 * second: the two clocks are 44 px tall, side by side, and the SECOND one is the accept
 * target. A supervisor filling 60 rows touches the OUT clock and moves on — Enter on either
 * clock is the same act, so the fast path never requires aiming at a small «حفظ» button.
 *
 * FIVE STATES, ONE CELL. A row is one of: exempt (greyed, no clocks), device (read-only +
 * T-6), mixed (read-only + T-6, because §15 resolves a half-device day on T-6), accepted
 * (a supervisor's own segments, editable), suggested (the roster's proposal, prefilled and
 * waiting for one Enter), blank, and legacy (a totals-only record — «بلا أوقات», hours still
 * real). The state is DECIDED in `segment-rows.ts`, not here, so the three screens cannot
 * disagree about which of the five they are looking at.
 */
export function SegmentCell({
  segments,
  suggestion,
  contractExempt,
  hasRecord,
  timesUnknown,
  hours,
  locked,
  pending,
  rowKey,
  testIds,
  onAccept,
  onEdit,
  deviceHref,
  inputRef,
  onFocus,
}: {
  segments: readonly AttendanceSegment[]
  suggestion: readonly SuggestedSegment[]
  contractExempt: boolean
  hasRecord: boolean
  timesUnknown: boolean
  /** The server's own hours string (1 dp). NEVER recomputed here — see `segment-rows.ts`. */
  hours: string | null
  locked: boolean
  pending: boolean
  rowKey: string
  testIds: {
    in: string
    out: string
    display: string
    edit: string
    exempt: string
    deviceLink: string
  }
  /** Enter/tap on a prefilled pair — `POST /attendance/manual` with `accepted_suggestion`. */
  onAccept: (draft: SegmentDraft) => void
  onEdit: () => void
  /** T-6, for the two states a supervisor cannot fix by typing. */
  deviceHref?: string
  /** DS-55: the page registers the IN clock so F2 still lands on the row's editable control —
   *  the same affordance the old numeric box had, now pointing at a clock. */
  inputRef?: (el: HTMLInputElement | null) => void
  onFocus?: () => void
}) {
  const model = segmentRowModel({ contractExempt, segments, suggestion, hasRecord, timesUnknown })
  const summary = segmentSummaryAr(model)
  const editable = isRowEditable(model) && !locked && !pending

  // The prefilled pair a single Enter accepts: the cell's own segments when it has them, the
  // roster's proposal when it does not. NEVER a device's — those two states are read-only.
  const draft: SegmentDraft | null =
    model.state === 'suggested' && model.suggestion[0]
      ? {
          in_at: ammanClockOf(model.suggestion[0].in_at),
          out_at: ammanClockOf(model.suggestion[0].out_at),
          ends_next_day: model.suggestion[0].crosses_midnight && ammanClockOf(model.suggestion[0].in_at) === ammanClockOf(model.suggestion[0].out_at),
          starts_next_day: false,
        }
      : model.state === 'accepted' && segments[0]
        ? {
            in_at: ammanClockOf(segments[0].in_at),
            out_at: ammanClockOf(segments[0].out_at),
            ends_next_day: segments[0].crosses_midnight && ammanClockOf(segments[0].in_at) === ammanClockOf(segments[0].out_at),
            starts_next_day: false,
          }
        : null

  /**
   * WHAT THE SUPERVISOR HAS TYPED. Local to the row and seeded from `draft`, so:
   *   · a BLANK day is typable — the clocks are empty inputs, not a dead «—», and a row that
   *     looks editable but swallows the keyboard is the worst failure a touch screen has;
   *   · a PREFILLED pair is one keystroke from being a retyped pair, and `onAccept` carries the
   *     typed clocks, so the page's `untouched` check (pair-for-pair against the proposal) drops
   *     `accepted_suggestion` and the record's origin becomes «يدوي» rather than the roster's.
   *
   * Re-seeded ONLY when the day's own pair changes, never on every render: a `useEffect` on
   * `draft` would wipe half a typed row on the keystroke that typed it.
   */
  const [typed, setTyped] = useState<SegmentDraft>(() => draft ?? emptyDraft())
  const [seenKey, setSeenKey] = useState<string | null>(null)
  const draftKey = draft === null ? null : `${draft.in_at}-${draft.out_at}-${draft.ends_next_day}`
  if (seenKey !== draftKey) {
    setSeenKey(draftKey)
    // A local const, not `draft` itself: TS will not narrow a `let`-bound union across the
    // state setter's closure, and the narrowing is the whole point of the guard.
    const reseed = draft
    if (reseed !== null) setTyped(reseed)
  }
  const current = draft === null ? typed : { ...typed, ...(seenKey === draftKey ? {} : draft) }

  return (
    <div
      data-row-key={rowKey}
      data-col-key="actual-segments"
      data-state={model.state}
      className={cn(
        'flex flex-col items-center gap-1',
        model.state === 'exempt' && 'opacity-60',
        locked && 'opacity-70',
      )}
    >
      {model.state === 'exempt' ? (
        <span data-testid={testIds.exempt} className="text-[11px] font-bold text-slate-600">
          معفى من البصمة
        </span>
      ) : (model.state === 'device' || model.state === 'mixed') ? (
        // R7: a device day is evidence. It is shown, it is never typed over, and the repair
        // happens on T-6 where the punch itself is visible.
        <div className="flex flex-col items-center gap-1">
          <span data-testid={testIds.display} className="num text-[11px] text-slate-700">
            {segments.map((segment, i) => (
              <span key={segment.pair_id} className="flex items-center gap-1">
                {i > 0 && <span className="text-slate-300">·</span>}
                {ammanClockOf(segment.in_at)} – {ammanClockOf(segment.out_at)}
                {segment.crosses_midnight && <MoonStar className="w-3 h-3 text-indigo-500" />}
                {/* §20: WHO vouches is the point of showing a segment at all (D2), so the
                    origin rides the row — «من الجهاز», «مصلح», «يدوي», «مقترح من الروستر —
                    اعتمده المشرف» — chosen by the enum value, never the raw key. */}
                <span className="text-[9px] text-slate-400">{SEGMENT_ORIGIN_AR[segment.origin]}</span>
              </span>
            ))}
          </span>
          {deviceHref && (
            <a
              data-testid={testIds.deviceLink}
              href={deviceHref}
              className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 underline"
            >
              <ExternalLink className="w-3 h-3" />
              راجع البصمة
            </a>
          )}
        </div>
      ) : draft !== null || model.state === 'blank' ? (
        <div className="flex items-center gap-1.5">
          <input
            data-testid={testIds.in}
            data-row-key={rowKey}
            type="time"
            aria-label="الدخول"
            ref={inputRef}
            onFocus={onFocus}
            disabled={!editable}
            value={current.in_at}
            onChange={(e) => setTyped({ ...current, in_at: e.target.value })}
            onKeyDown={(e) => {
              // ENTER ON EITHER CLOCK IS THE SAME ACT. The tablet keyboard has no «حفظ», and a
              // supervisor moving down a column of 60 rows should never have to leave the cell.
              if (e.key === 'Enter') { e.preventDefault(); if (editable) onAccept(current) }
            }}
            className="num w-[5.5rem] min-h-[44px] text-center text-sm font-bold border border-slate-300 rounded bg-white disabled:bg-slate-100 disabled:text-slate-400"
          />
          <span className="text-slate-400 text-xs">–</span>
          <input
            data-testid={testIds.out}
            data-row-key={rowKey}
            type="time"
            aria-label="الخروج"
            disabled={!editable}
            value={current.out_at}
            onChange={(e) => setTyped({ ...current, out_at: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); if (editable) onAccept(current) }
            }}
            className="num w-[5.5rem] min-h-[44px] text-center text-sm font-bold border border-slate-300 rounded bg-white disabled:bg-slate-100 disabled:text-slate-400"
          />
        </div>
      ) : (
        <span data-testid={testIds.display} className="text-[11px] text-slate-400">—</span>
      )}

      {editable && (
        <IconButton
          data-testid={testIds.edit}
          icon={<Pencil className="w-3.5 h-3.5" />}
          touch
          title="تعديل الأوقات"
          onClick={onEdit}
        />
      )}

      {summary !== null && (
        <span className="text-[10px] text-slate-500 text-center leading-tight">{summary}</span>
      )}
      {model.segments.length > 1 && (
        <Badge tone="purple">{model.segments.length} فترات</Badge>
      )}
      {hours !== null && (
        // The server's own hours string, rendered VERBATIM. NOT `<Num kind="hours">`: that
        // component formats a STRING as money (`fmtMoneyString`), and re-formatting the
        // server's 1-dp hours here is the second rounding rule CONVENTIONS §6 forbids. The
        // screen never divides seconds by 3600 — the number it shows is the number it was sent.
        <span className="num text-[10px] text-slate-500">{hours}</span>
      )}
    </div>
  )
}
