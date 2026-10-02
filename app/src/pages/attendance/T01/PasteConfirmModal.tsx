import { useState } from 'react'
import { ClipboardPaste, CheckCircle2, AlertTriangle } from 'lucide-react'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Field, Select, Textarea } from '../../../ui/Field'
import { Callout } from '../../../ui/Card'
import { DataTable, type Col } from '../../../ui/DataTable'
import { Badge, type Tone } from '../../../ui/Badge'
import { Code } from '../../../ui/Num'
import { PASTE_ROW_STATUS_LABELS, type PasteRowStatus } from '@tajwal/contracts'
import type { useApplyPaste, usePasteDiff, PasteDiffPreview, PasteDiffRow, PasteInput } from '../../../api/attendance'
import type { ReasonCodeRow } from '../../../api/identity'
import { cn } from '../../../lib/utils'
import { fmtDate, fmtDateTime } from '../../../lib/format'
import { TESTIDS } from '../../../testids'
import { manualWriteErrorMessage } from '../manual-write-messages'

/**
 * T-1's paste-confirm dialog (§2.12 / §6.4.1), extracted from `../T01MonthlyGrid.tsx`
 * unchanged: the preview→confirm→apply flow, BR-16's note trimming, and the 409/404
 * dead-diff handling all live here now. The component mounts ONLY while a preview
 * exists (the page keys it by `diff_id`), so its four states start fresh per diff —
 * no null-preview guard, no reset propagation back to the page. `onApplied(msg)`
 * replaces the old `setPastePreview(null); showToast(msg)`; `onClose` replaces
 * `closePaste()`.
 *
 * The `useApplyPaste()` MUTATION STAYS PAGE-OWNED and arrives as a prop: TanStack
 * Query drops mutate-level callbacks once the observer has no listeners
 * (`MutationObserver#notify`), so a hook owned here would lose its `onSuccess` if the
 * operator cancelled the dialog while the apply was in flight — the page's observer
 * outlives the dialog, and the «تم تطبيق N خلية…» toast still lands.
 */

/**
 * §2.8 / BR-16: the paste preview's own note on a discretionary row (`paste.service.ts:158`),
 * pinned here as a literal — the constant is not exported by the server and this screen must
 * not import the server's source. Used only to flag the confirm dialog's note field as
 * required when the diff needs one; the server stays the authority (P3-T22 blocker 4).
 */
const PASTE_DISCRETION_NOTE = 'يتجاوز ما سجّله الجهاز — يتطلّب تعليلًا ضمن سقف BR-16'

/** `applyPasteSchema.note` is `reasonText.nullable()` (grid.ts:575) — `reasonText =
 *  z.string().min(3).max(1000)` (common.ts:109). The textarea's ceiling mirrors the server's. */
const PASTE_NOTE_MAX_LENGTH = 1000

/** Paste verdict → badge tone (the labels themselves come from `PASTE_ROW_STATUS_LABELS`, never retyped). */
const DIFF_TONE: Record<PasteRowStatus, Tone> = { same: 'slate', change: 'blue', locked_conflict: 'red', invalid: 'amber' }

export function PasteConfirmModal({
  preview,
  pasteInput,
  previewPaste,
  reasonRows,
  reasonCodesError,
  applyPaste,
  onPreviewUpdated,
  onApplied,
  onClose,
}: {
  preview: PasteDiffPreview
  pasteInput: PasteInput | null
  previewPaste: ReturnType<typeof usePasteDiff>
  reasonRows: ReasonCodeRow[]
  reasonCodesError: string | null
  /** Page-owned (see the header) — an apply that lands after a cancel still toasts. */
  applyPaste: ReturnType<typeof useApplyPaste>
  onPreviewUpdated: (preview: PasteDiffPreview, input: PasteInput) => void
  /** Apply succeeded: the page closes the dialog and shows the toast. */
  onApplied: (toast: string) => void
  onClose: () => void
}) {
  const [pasteReason, setPasteReason] = useState(preview.reason_code_id ?? '')
  const [pasteError, setPasteError] = useState<string | null>(null)
  /** A 409/404 on apply means the diff is DEAD (stale or expired) — the apply button stays disabled. */
  const [pasteDead, setPasteDead] = useState(false)
  /** §2.8 / BR-16: the discretionary-change note — trimmed and sent as `null` when empty
   *  (grid.ts:575). A 422 refusal is NOT a dead diff (P3-T38): the operator types the note
   *  here and applies the same diff again. */
  const [pasteNote, setPasteNote] = useState(preview.note ?? '')

  function previewWithReason() {
    if (previewPaste.isPending || pasteDead || !pasteInput) return
    if (!pasteReason) { setPasteError('اختر سبب إدخال الدوام'); return }
    const note = pasteNote.trim() === '' ? null : pasteNote.trim()
    const nextInput: PasteInput = { ...pasteInput, reason_code_id: pasteReason, note }
    previewPaste.mutate(nextInput, {
      onSuccess: (nextPreview) => {
        setPasteError(null)
        onPreviewUpdated(nextPreview, nextInput)
      },
      onError: (err) => setPasteError(manualWriteErrorMessage(err, 'تعذّرت إعادة معاينة اللصق')),
    })
  }

  function confirmPaste() {
    if (applyPaste.isPending || pasteDead) return
    const reasonId = pasteReason
    if (!reasonId) { setPasteError('اختر سبب إدخال الدوام'); return }
    const note = pasteNote.trim() === '' ? null : pasteNote.trim()
    if (preview.reason_code_id !== reasonId || preview.note !== note) {
      setPasteError('حدّث المعاينة بعد تغيير السبب أو التعليل')
      return
    }
    applyPaste.mutate(
      {
        diffId: preview.diff_id,
        body: { expected_change_count: preview.totals.change, reason_code_id: reasonId, note },
      },
      {
        onSuccess: (result) => {
          const skipped = result.totals.same + result.totals.locked_conflict + result.totals.invalid
          onApplied(
            `تم تطبيق ${result.totals.change} خلية بعد التأكيد — تم تجاهل ${skipped} (مقفل/غير صالح/مطابق)` +
            (result.out_of_range_cell_count > 0 ? ` · تجاهل ${result.out_of_range_cell_count} خلية خارج النطاق` : ''),
          )
        },
        // 409 PreviewStale / 404: the message stays INSIDE the modal, and the dead diff
        // cannot be re-clicked — the world moved; cancel and paste again.
        onError: (err) => {
          setPasteError(manualWriteErrorMessage(err, 'تعذّر تطبيق اللصق'))
          if (err.status === 409 || err.status === 404) setPasteDead(true)
        },
      },
    )
  }

  // Identity FIRST: the diff is matched by position, and the user confirms against
  // identities, not against an ordering promise (grid.ts:462-465, :478-484).
  const diffCols: Col<PasteDiffRow>[] = [
    { key: 'name', header: 'الاسم', render: (r) => <span className="font-semibold text-slate-700">{r.person_name_ar}</span> },
    { key: 'jobNo', header: 'الرقم', render: (r) => (r.job_no === null ? <span className="text-slate-300">—</span> : <Code>{r.job_no}</Code>) },
    { key: 'day', header: 'اليوم', width: '46px', align: 'center', render: (r) => <span className="num font-bold">{r.day}</span> },
    { key: 'date', header: 'التاريخ', render: (r) => <span className="num text-[10px] text-slate-500">{fmtDate(r.date)}</span> },
    {
      key: 'before', header: 'الحالي', numeric: true,
      render: (r) => (r.before === null ? <span className="text-slate-300">فارغ</span> : <span className="num font-bold">{r.before}</span>),
    },
    {
      key: 'after', header: 'الملصق', numeric: true,
      render: (r) => (r.after === null ? <span className="text-slate-300">—</span> : <span className={cn('num font-bold', r.status === 'change' && 'text-blue-700')}>{r.after}</span>),
    },
    { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={DIFF_TONE[r.status]}>{PASTE_ROW_STATUS_LABELS[r.status]}</Badge> },
    { key: 'note', header: 'ملاحظة', render: (r) => <span className="text-[10px] text-slate-500">{r.refusal_codes.length > 0 ? `${r.refusal_codes.join('، ')} — ` : ''}{r.note}</span> },
  ]

  /** The diff is multi-contract — the dialog says how many, never one borrowed name. */
  const pasteContractCount = new Set(preview.rows.map((r) => r.employment_contract_id)).size
  const anchorRow = preview.rows.find((r) => r.employment_contract_id === preview.anchor.employment_contract_id)
  const anchorSummary = anchorRow
    ? [anchorRow.person_name_ar, anchorRow.job_no ? `#${anchorRow.job_no}` : null].filter(Boolean).join(' · ')
    : 'العقد المرجعي'
  /** §2.8: a hint only — the server is the authority and refuses (422) with no note on a
   *  discretionary row; the button is never blocked client-side on this (P3-T38). */
  const pasteNoteRequired = preview.rows.some((r) => r.note === PASTE_DISCRETION_NOTE)
  const selectedReason = reasonRows.find((row) => row.id === pasteReason)
  const selectedNoteRequired = selectedReason?.requires_note === true
  const previewMatchesDraft = preview.reason_code_id === pasteReason && preview.note === (pasteNote.trim() || null)

  return (
    <Modal
      open
      onClose={onClose}
      title="تأكيد اللصق من Excel — مطابقة بالموضع"
      icon={<ClipboardPaste className="w-4 h-4" />}
      refId="§6.4.1"
      width="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button
            data-testid={TESTIDS.t1.pasteApply}
            variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />}
            disabled={preview.totals.change === 0 || applyPaste.isPending || previewPaste.isPending || pasteDead || reasonCodesError !== null || !previewMatchesDraft || !pasteReason}
            onClick={confirmPaste}
          >
            تطبيق {preview.totals.change} خلية متغيّرة
          </Button>
        </>
      }
    >
      <Callout tone="amber" title="لا يوجد تطبيق تلقائي" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
        كل خلية من الكتلة الملصقة تُطابَق بالموضع (اليوم) مع القيمة الحالية وتُتحقق فردياً في الخادم قبل عرضها هنا؛ التأكيد يطبّق فقط صفوف «تغيير» — الخلايا المقفلة وغير الصالحة تُستبعد تلقائياً.
      </Callout>
      {/*
        HOW TO WRITE A SEGMENT CELL. The paste surface is the only place a supervisor learns
        the three spellings at once, and it is the one place they will look for them: a
        number on a day with no record is REFUSED rather than silently turned into hours,
        which surprises people who have pasted hours into spreadsheets for twenty years — so
        the refusal and the alternatives are stated here, before the first paste is refused,
        not discovered afterwards.
      */}
      <div data-testid={TESTIDS.t1.pasteHelp} className="text-[10px] text-slate-600 leading-relaxed space-y-0.5">
        <div>
          <span className="font-semibold">خلية فترة:</span>{' '}
          <span className="num">08:00-12:00</span> — و{' '}
          <span className="num">14:00-18:00</span> في الخلية نفسها تفصلها{' '}
          <span className="font-semibold num">;</span> (وردية مقسّمة).
        </div>
        <div>
          <span className="font-semibold">وردية 24 ساعة:</span> وقت واحد مكرّر مرتين{' '}
          <span className="num">08:00-08:00+</span> — <span className="num">+</span> تعني أن الوردية تنتهي في اليوم التالي.
        </div>
        <div>
          <span className="font-semibold">رقم على يوم بلا سجل:</span> لا يُقبل — اليوم لا ساعات قبل أن تُسجَّل فتراته. اكتب الفترات، أو استخدم زر{' '}
          <span className="font-semibold">تعديل الساعات فقط</span> على يوم له سجل.
        </div>
      </div>
      <div className="text-[11px] text-slate-600">
        يشمل <span className="num font-bold">{pasteContractCount}</span> عقداً — العقد المرجع: <span className="font-semibold text-slate-700">{anchorSummary}</span> · كتلة تبدأ من يوم{' '}
        <span className="num font-bold">{preview.anchor.day}</span> — <span className="num">{preview.total_row_count}</span> خلية
        {preview.out_of_range_cell_count > 0 && <> · <span className="num">{preview.out_of_range_cell_count}</span> خلية خارج النطاق</>}
        {' · '}صالح حتى <span className="num">{fmtDateTime(preview.expires_at)}</span>
      </div>
      {reasonCodesError !== null ? (
        <p className="text-[10px] text-red-600">{reasonCodesError}</p>
      ) : (
        <Field label="سبب إدخال الدوام" required>
          <Select data-testid={TESTIDS.t1.pasteReason} value={pasteReason} onChange={(e) => setPasteReason(e.target.value)}>
            <option value="">اختر السبب</option>
            {reasonRows.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar} — {rc.code}</option>)}
          </Select>
        </Field>
      )}
      <Field
        label="تعليل التغيير (BR-16) — إلزامي عندما تتجاوز الساعات ما سجّله الجهاز"
        required={pasteNoteRequired || selectedNoteRequired}
        hint={pasteNoteRequired ? 'صف واحد أو أكثر يتجاوز ما سجّله الجهاز — أضف تعليلاً' : selectedNoteRequired ? 'هذا السبب يتطلب تعليلاً' : undefined}
      >
        <Textarea
          rows={2}
          maxLength={PASTE_NOTE_MAX_LENGTH}
          aria-label="تعليل التغيير (BR-16)"
          data-testid={TESTIDS.t1.pasteNote}
          disabled={applyPaste.isPending || pasteDead}
          value={pasteNote}
          onChange={(e) => setPasteNote(e.target.value)}
          placeholder="تعليل يوضّح سبب تجاوز الساعات المسجَّلة على الجهاز"
        />
      </Field>
      {pasteError && <Callout tone="red">{pasteError}</Callout>}
      {!previewMatchesDraft && (
        <Button
          data-testid={TESTIDS.t1.pastePreviewRules}
          variant="secondary"
          disabled={!pasteReason || reasonCodesError !== null || previewPaste.isPending || pasteDead}
          onClick={previewWithReason}
        >
          {previewPaste.isPending ? 'جارٍ التحقق…' : 'تحديث المعاينة حسب السبب'}
        </Button>
      )}
      <DataTable<PasteDiffRow>
        cols={diffCols}
        rows={[...preview.rows]}
        rowKey={(r) => `${r.employment_contract_id}:${r.day}`}
        footer
        countLabel="خلية"
        rowTone={(r) => (r.status === 'locked_conflict' || r.status === 'invalid' ? 'danger' : r.status === 'change' ? 'warn' : undefined)}
      />
    </Modal>
  )
}
