import type { ReactNode } from 'react'
import { fmtDate, dayOfWeekAr } from '../lib/format'
import { Badge } from './Badge'
import { Button } from './Button'
import { Callout } from './Card'
import { Field, Input, Select, Textarea } from './Field'
import { Modal } from './Modal'

export type AttendanceAdjustmentReason = { id: string; name_ar: string; requires_note: boolean }

export function AttendanceAdjustmentDialog({
  testId,
  open,
  onClose,
  pending,
  title,
  icon,
  personName,
  subtitle,
  date,
  hours,
  onHoursChange,
  hoursTestId,
  kindId,
  onKindChange,
  kindTestId,
  kinds,
  reasonId,
  onReasonChange,
  reasons,
  reasonTestId,
  note,
  onNoteChange,
  noteTestId,
  error,
  onSave,
  saveTestId,
  saveLabel,
  canSave = true,
  touch = false,
}: {
  testId: string
  open: boolean
  onClose: () => void
  pending: boolean
  title: string
  icon: ReactNode
  personName: string
  subtitle?: string
  date?: string
  hours: string
  onHoursChange: (value: string) => void
  hoursTestId: string
  /**
   * PD-673 R8: WHICH KIND OF HOURS ACT, when the caller posts to
   * `POST /attendance/{id}/adjustments`. A `discretion` is a RAISE and an `approved_reduction`
   * is a cut, and the SERVER checks which one the numbers allow (record.ts:614-622) — so the
   * kind is a statement of intent, and the screen must ask for it rather than infer it from the
   * two figures. Omitted only by a caller that has no such choice to make.
   */
  kindId?: 'discretion' | 'approved_reduction'
  onKindChange?: (value: 'discretion' | 'approved_reduction') => void
  kindTestId?: string
  /** The options, already in the caller's own product words — this layer names no policy. */
  kinds?: ReadonlyArray<{ value: 'discretion' | 'approved_reduction'; label: string }>
  reasonId: string
  onReasonChange: (value: string) => void
  reasons: readonly AttendanceAdjustmentReason[]
  reasonTestId: string
  note: string
  onNoteChange: (value: string) => void
  noteTestId: string
  error?: string | null
  onSave: () => void
  saveTestId: string
  saveLabel: string
  canSave?: boolean
  touch?: boolean
}) {
  return (
    <Modal
      data-testid={testId}
      open={open}
      onClose={() => { if (!pending) onClose() }}
      icon={icon}
      title={title}
      width="max-w-lg"
      footer={(
        <>
          <Button data-testid="dialog-cancel" variant="secondary" touch={touch} onClick={onClose} disabled={pending}>إلغاء</Button>
          <Button data-testid={saveTestId} variant="primary" touch={touch} onClick={onSave} disabled={pending || !canSave}>
            {pending ? 'جارٍ الحفظ…' : saveLabel}
          </Button>
        </>
      )}
    >
      <div className="rounded border border-blue-200 bg-blue-50 p-2">
        <div className="font-bold text-blue-950">{personName}</div>
        {subtitle && <div className="text-xs text-blue-700">{subtitle}</div>}
        {date && <Badge tone="blue" mono>{dayOfWeekAr(date)} {fmtDate(date)}</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="الساعات المعتمدة الجديدة" required hint="لا يغيّر أوقات الدخول والخروج">
          <Input data-testid={hoursTestId} numeric type="number" step="0.25" value={hours} onChange={(event) => onHoursChange(event.target.value)} className="text-center" />
        </Field>
        <Field label="رمز سبب التعديل" required>
          <Select data-testid={reasonTestId} value={reasonId} onChange={(event) => onReasonChange(event.target.value)}>
            <option value="">اختر السبب</option>
            {reasons.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
      </div>
      {kinds && onKindChange && (
        /* R8: the kind is a DECISION, so it is asked for in words — never a boolean and never an
           enum key on screen. The labels are the caller's (T-1's shared `HOUR_ADJUSTMENT_KIND_AR`). */
        <Field label="نوع التعديل" hint="يتحقق الخادم أن الرقم إضافة أم خصم" required>
          <Select data-testid={kindTestId} value={kindId} onChange={(event) => onKindChange(event.target.value as 'discretion' | 'approved_reduction')}>
            {kinds.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
          </Select>
        </Field>
      )}
      <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)">
        <Textarea data-testid={noteTestId} rows={2} value={note} onChange={(event) => onNoteChange(event.target.value)} placeholder="اكتب سبب التعديل بالتفصيل..." />
      </Field>
      {error && <Callout tone="red" title="تعذّر حفظ التعديل">{error}</Callout>}
    </Modal>
  )
}
