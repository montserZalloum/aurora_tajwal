import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Plus, UserMinus } from 'lucide-react'
import { Modal } from './Modal'
import { Callout } from './Card'
import { Button } from './Button'
import { Field, Input, Textarea } from './Field'
import { todayIso } from '../lib/iso-date'
import { useAddTagMembership, useEndTagMembership } from '../api/tags'
import { TESTIDS } from '../testids'

/**
 * Granting or ending ONE dated tag membership (spec §2.7) — the modal A-16 and E-2 share,
 * so both write memberships through the same hooks, the same required reason (BR-16) and
 * the same close-the-interval-today rule (INV-10). The caller decides WHICH subject and
 * WHICH tag (A-16 types a reference under a chosen tag; E-2 picks a tag for a contract)
 * and renders those controls as `children`; everything the server is sent is built here.
 *
 * Mount it only while it is open: the reason and the start date start fresh each time.
 */
export type TagMembershipAction =
  | {
      mode: 'add'
      tagId: string | undefined
      /** `null` until the caller has both halves — the save stays disabled. */
      subject: { kind: string; ref: string } | null
      defaultFrom?: string
    }
  | { mode: 'end'; tagId: string | undefined; memberId: string | undefined }

export function TagMembershipModal({
  action, title, onClose, children,
  'data-testid': testId, validFromTestId, reasonTestId, cancelTestId = TESTIDS.dialog.cancel,
  saveTestId = TESTIDS.dialog.confirm, errorTestId,
}: {
  action: TagMembershipAction
  title: React.ReactNode
  onClose: () => void
  children?: React.ReactNode
  'data-testid'?: string
  validFromTestId?: string
  reasonTestId?: string
  cancelTestId?: string
  saveTestId?: string
  errorTestId?: string
}) {
  const addMembership = useAddTagMembership(action.tagId)
  const endMembership = useEndTagMembership(action.tagId)
  const [validFrom, setValidFrom] = useState(() => (action.mode === 'add' ? action.defaultFrom : undefined) ?? todayIso())
  const [reason, setReason] = useState('')

  const pending = addMembership.isPending || endMembership.isPending
  const disabled =
    !action.tagId || !reason.trim() || pending ||
    (action.mode === 'add' ? !action.subject?.ref.trim() || !validFrom : !action.memberId)

  function submit() {
    if (disabled) return
    if (action.mode === 'add' && action.subject) {
      addMembership.mutate(
        {
          subject_kind: action.subject.kind,
          subject_ref: action.subject.ref.trim(),
          valid_from: validFrom,
          reason: reason.trim(),
        },
        { onSuccess: onClose },
      )
    } else if (action.mode === 'end' && action.memberId) {
      endMembership.mutate(
        { memberId: action.memberId, valid_to: todayIso(), reason: reason.trim() },
        { onSuccess: onClose },
      )
    }
  }

  const error = addMembership.error ?? endMembership.error
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      icon={action.mode === 'end' ? <UserMinus className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
      refId="spec §2.7"
      data-testid={testId ?? TESTIDS.dialog.tagMembership}
      footer={
        <>
          <Button data-testid={cancelTestId} variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button data-testid={saveTestId} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submit} disabled={disabled}>
            حفظ العضوية
          </Button>
        </>
      }
    >
      {children}
      {action.mode === 'add' && (
        <Field label="من تاريخ" required>
          <Input data-testid={validFromTestId} aria-label="من تاريخ" type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
      )}
      <Field label="السبب" required hint="يُسجَّل مع محضر التدقيق (spec §2.7) — عضوية بلا سبب هو التعديل غير القابل للتتبع الذي تمنعه BR-16">
        <Textarea data-testid={reasonTestId} aria-label="السبب" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب إسناد أو إنهاء هذه العضوية…" />
      </Field>

      {error && (
        <Callout data-testid={errorTestId} tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الحفظ">
          {error.messageAr || error.messageEn}
        </Callout>
      )}
    </Modal>
  )
}
