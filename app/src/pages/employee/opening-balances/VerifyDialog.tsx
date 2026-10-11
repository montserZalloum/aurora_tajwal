import { useState } from 'react'
import { CircleCheckBig } from 'lucide-react'
import type { OpeningBalancePlanRow } from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Callout } from '../../../ui/Card'
import { usePerson } from '../../../api/identity'
import { KIND_AR } from './vocab'

/**
 * Four-eyes verify (A-5, R-14): the verify service calls `requireReason(ctx.reason, …)`
 * with the request's `note`, so the note is required and at least three characters —
 * the same floor the service enforces, refused here before the round trip.
 */
export function VerifyDialog({
  open, plan, busy, error, onClose, onConfirm,
}: {
  open: boolean
  plan: OpeningBalancePlanRow | null
  busy: boolean
  error: string | null
  onClose: () => void
  onConfirm: (note: string) => void
}) {
  const [note, setNote] = useState('')
  const person = usePerson(plan?.person_id ?? undefined)
  if (!open || !plan) return null
  return (
    <div role="dialog" aria-label="تحقق من الخطة" data-testid="e9-verify-dialog">
      <Modal
        open={open}
        onClose={onClose}
        title="تحقق من الخطة (أربع عيون)"
        icon={<CircleCheckBig className="w-4 h-4" />}
        width="max-w-md"
        data-testid="e9-verify-modal"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button data-testid="e9-verify-confirm" variant="primary" disabled={busy || note.trim().length < 3} onClick={() => onConfirm(note.trim())}>
              تحقق
            </Button>
          </>
        }
      >
        <div className="text-xs text-slate-700">
          {KIND_AR[plan.kind]}{person.data?.name_ar ? ` — ${person.data.name_ar}` : ''}{plan.source_ref ? ` — ${plan.source_ref}` : ''}
        </div>
        <Callout tone="slate" title="لا يمكن لمن أَدخل الخطة أن يتحقق منها">
          يوقّع التحقق مستخدم آخر، ويُحفظ نصّه في سجل التدقيق.
        </Callout>
        <div>
          <label htmlFor="e9-verify-note" className="lbl">ملاحظة التحقق (٣ أحرف على الأقل)</label>
          <textarea
            id="e9-verify-note"
            data-testid="e9-verify-note"
            className="fld resize-y min-h-[60px]"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        {error && <Callout tone="red" title="تعذّر التحقق">{error}</Callout>}
      </Modal>
    </div>
  )
}
