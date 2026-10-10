import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import type { OpeningBalancePlanRow } from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Callout } from '../../../ui/Card'
import { KIND_AR, KIND_ORDER } from './vocab'

/**
 * The danger-styled confirm before `post()` (spec §5). The reason is required — the
 * post service's `requireReason` for the sensitive close — and both `counts` (the
 * server's `kind_counts`) and `mismatchCount` (the server's `mismatch_count`) come from
 * `GET …/reconciliation` (W3-13). This dialog derives no figure.
 */
export function PostConfirmDialog({
  open, counts, mismatchCount, reasonRequired, locked, busy, error, onClose, onConfirm,
}: {
  open: boolean
  counts: Record<OpeningBalancePlanRow['kind'], number>
  mismatchCount: number
  reasonRequired: boolean
  locked: boolean
  busy: boolean
  error: string | null
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  if (!open) return null
  return (
    <div role="dialog" aria-label="تأكيد الترحيل" data-testid="e9-post-confirm">
      <Modal
        open={open}
        onClose={onClose}
        title="تأكيد ترحيل الدفعة"
        icon={<ShieldAlert className="w-4 h-4" />}
        width="max-w-lg"
        data-testid="e9-post-modal"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button data-testid="e9-post-confirm-button" variant="danger" disabled={busy || locked || reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
              تأكيد الترحيل
            </Button>
          </>
        }
      >
        <Callout tone="amber" title="الترحيل نهائي">
          تُنشأ الأرصدة الحقيقية في المعاملات، وتُقفل الدفعة. لا تعديل بعدها — التصحيح مساره الفروقات.
        </Callout>
        {mismatchCount > 0 && (
          <Callout tone="red" title="بنود مطابقة بلا تفسير">
            {mismatchCount} بند مطابقة ما زال «فرقاً» بلا تفسير — الخادم يرفض الترحيل حتى تُفسَّر.
          </Callout>
        )}
        <ul className="space-y-1 text-xs">
          {KIND_ORDER.map((kind) => (
            <li key={kind} className="flex items-center justify-between border-b border-slate-100 pb-1">
              <span className="text-slate-700">{`${KIND_AR[kind]} ${counts[kind]}`}</span>
            </li>
          ))}
        </ul>
        <div>
          <label htmlFor="e9-post-reason" className="lbl">سبب الترحيل{reasonRequired ? ' (إلزامي)' : ''}</label>
          <textarea
            id="e9-post-reason"
            data-testid="e9-post-reason"
            className="fld resize-y min-h-[56px]"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {error && <Callout tone="red" title="رفض الخادم الترحيل">{error}</Callout>}
      </Modal>
    </div>
  )
}
