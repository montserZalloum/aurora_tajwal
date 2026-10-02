import { useEffect, useState } from 'react'
import { Plus, Trash2, MoonStar } from 'lucide-react'
import type { SegmentInput } from '@tajwal/contracts'
import { segmentInputsSchema } from '@tajwal/contracts'
import { Button, IconButton } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { TESTIDS } from '../../testids'
import {
  ENDS_NEXT_DAY_AR,
  STARTS_NEXT_DAY_AR,
  emptyDraft,
  isDraftComplete,
  type SegmentDraft,
} from './segment-rows'

/**
 * PD-673 R1 / study §14, §16, §20 — THE SEGMENT SHEET, shared by T-2, T-3 and T-10.
 *
 * ONE dialog, THREE screens, because a split shift is typed the same way wherever it is
 * typed: two ≥44 px clocks per segment, «إضافة فترة» for the second half, and the explicit
 * «ينتهي في اليوم التالي» that is the ONLY spelling of a 24 h day (R1). A screen that drew
 * its own would eventually allow `06:00`/`06:00` with no flag, which composes to a silent
 * 86 400 s.
 *
 * IT VALIDATES WITH THE CONTRACT, NOT WITH ITS OWN RULES: `segmentInputsSchema.parse` is the
 * same schema the server runs, so the overlap refusal, the equal-clocks refusal and the two
 * midnight flags are checked once, in one place, and the Arabic a supervisor reads is chosen
 * from the failure rather than re-implemented per screen. The message is a refusal, not a
 * crash — an unparseable body leaves the sheet OPEN with what the user typed still in it.
 */
export function AttendanceSegmentSheet({
  open,
  onClose,
  onSave,
  pending,
  drafts: initialDrafts,
  testIds,
  title = 'أوقات الدوام',
  reasonAndNote,
}: {
  open: boolean
  onClose: () => void
  /** Called with the validated wire shape. The caller owns which endpoint it is. */
  onSave: (segments: SegmentInput[]) => void
  pending: boolean
  /** The segments to open on: the cell's own, or the roster's proposal. */
  drafts: readonly SegmentDraft[]
  /** Per-screen test ids, so T-2 and T-10 name their own controls. */
  testIds: {
    sheet: string
    row: string
    add: string
    remove: string
    endsNextDay: string
    startsNextDay: string
    in: (index: number) => string
    out: (index: number) => string
  }
  title?: string
  /** A change to a record's segments carries a reason BY CHECK (`putRecordSegmentsSchema`). */
  reasonAndNote?: React.ReactNode
}) {
  const [drafts, setDrafts] = useStateFrom(initialDrafts, open)
  const [error, setError] = useState<string | null>(null)

  if (!open) return null

  const set = (index: number, patch: Partial<SegmentDraft>) => {
    setDrafts((prev) => prev.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)))
  }

  const submit = () => {
    const complete = drafts.filter(isDraftComplete)
    if (complete.length === 0) {
      setError('اكتب وقت الدخول ووقت الخروج لكل فترة')
      return
    }
    const parsed = segmentInputsSchema.safeParse(
      complete.map((draft) => {
        const input: SegmentInput = { in_at: draft.in_at, out_at: draft.out_at }
        if (draft.ends_next_day) input.ends_next_day = true
        if (draft.starts_next_day) input.starts_next_day = true
        return input
      }),
    )
    if (!parsed.success) {
      // THE FIRST ISSUE, in the user's own words. The schema's English text names the rule for
      // a developer; the Arabic names the fix for the supervisor holding the tablet.
      setError(arForIssue(parsed.error.issues[0]?.message ?? ''))
      return
    }
    setError(null)
    onSave(parsed.data)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      data-testid={testIds.sheet}
      closeTestId={TESTIDS.dialog.cancel}
      footer={
        <>
          <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" touch onClick={onClose} disabled={pending}>
            إلغاء
          </Button>
          <Button data-testid={TESTIDS.dialog.confirm} variant="success" touch onClick={submit} disabled={pending}>
            حفظ
          </Button>
        </>
      }
    >
      <p className="text-[11px] text-slate-600">
        اكتب وقت الدخول ووقت الخروج لكل فترة. الوردية المقسّمة لها أكثر من فترة، والوردية التي
        تنتهي بعد منتصف الليل وضع لها «{ENDS_NEXT_DAY_AR}».
      </p>

      {drafts.map((draft, index) => (
        <div
          key={index}
          data-testid={testIds.row}
          data-row-key={String(index)}
          className="rounded border border-slate-200 p-2 space-y-2 bg-slate-50"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-700">فترة {index + 1}</span>
            {drafts.length > 1 && (
              <IconButton
                data-testid={testIds.remove}
                icon={<Trash2 className="w-3.5 h-3.5" />}
                touch
                title="حذف الفترة"
                onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== index))}
              />
            )}
          </div>
          <div className="flex items-end gap-2">
            <label className="flex-1 text-[10px] text-slate-600">
              <span className="block mb-1">الدخول</span>
              {/* A RAW input, not the `Input` field component: the DS-54 gate reads the element's
                  own class for an explicit `min-h-[44px]`, and `Input` layers the `fld` class in
                  front of it. `SegmentCell` renders its clocks the same way, so the two controls a
                  supervisor taps are declared identically. */}
              <input
                data-testid={testIds.in(index)}
                type="time"
                aria-label={`الدخول — الفترة ${index + 1}`}
                className="fld num w-full min-h-[44px] px-1.5 text-center font-bold"
                value={draft.in_at}
                onChange={(e) => set(index, { in_at: e.target.value })}
              />
            </label>
            <label className="flex-1 text-[10px] text-slate-600">
              <span className="block mb-1">الخروج</span>
              <input
                data-testid={testIds.out(index)}
                type="time"
                aria-label={`الخروج — الفترة ${index + 1}`}
                className="fld num w-full min-h-[44px] px-1.5 text-center font-bold"
                value={draft.out_at}
                onChange={(e) => set(index, { out_at: e.target.value })}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-700 min-h-[44px]">
              <input
                data-testid={testIds.endsNextDay}
                type="checkbox"
                className="w-4 h-4"
                checked={draft.ends_next_day}
                onChange={(e) => set(index, { ends_next_day: e.target.checked, starts_next_day: false })}
              />
              <MoonStar className="w-3.5 h-3.5 text-indigo-500" />
              {ENDS_NEXT_DAY_AR}
            </label>
            {/* §16, WS-D: only the SECOND half of a night shift needs this, and only when the
                out reads later than the in — otherwise the pair already crosses midnight. */}
            {!draft.ends_next_day && draft.out_at !== '' && draft.in_at !== '' && draft.out_at > draft.in_at && (
              <label className="flex items-center gap-1.5 text-[11px] text-slate-700 min-h-[44px]">
                <input
                  data-testid={testIds.startsNextDay}
                  type="checkbox"
                  className="w-4 h-4"
                  checked={draft.starts_next_day}
                  onChange={(e) => set(index, { starts_next_day: e.target.checked })}
                />
                {STARTS_NEXT_DAY_AR}
              </label>
            )}
          </div>
        </div>
      ))}

      <Button
        data-testid={testIds.add}
        variant="secondary"
        touch
        icon={<Plus className="w-4 h-4" />}
        onClick={() => setDrafts((prev) => [...prev, emptyDraft()])}
      >
        إضافة فترة
      </Button>

      {error !== null && (
        <p role="alert" className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
          {error}
        </p>
      )}
      {reasonAndNote}
    </Modal>
  )
}

/** The schema's refusals, said the way a supervisor can act on them. */
function arForIssue(message: string): string {
  if (message.includes('overlap')) return 'فترتان تتداخلان — راجع أوقات الدخول والخروج'
  if (message.includes('ends_next_day')) return 'لليوم الكامل اجعل الوقتين متساويين مع «ينتهي في اليوم التالي»'
  if (message.includes('starts_next_day')) return '«يبدأ في اليوم التالي» لبداية الوردية الثانية فقط'
  return 'راجع أوقات الدخول والخروج'
}

/** Re-seed the sheet's local state when it OPENS on different segments, never while it is open —
 *  a supervisor typing into a sheet that resets under the cursor loses the half he wrote. */
function useStateFrom(initial: readonly SegmentDraft[], open: boolean) {
  const [state, setState] = useState<SegmentDraft[]>(() => initial.map((draft) => ({ ...draft })))
  useEffect(() => {
    if (open) setState(initial.map((draft) => ({ ...draft })))
    // `initial` is a fresh literal on every render of the caller, so it is deliberately NOT a
    // dependency: re-seeding on it would wipe a half-typed row on the keystroke that typed it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return [state, setState] as const
}
