import { useState } from 'react'
import { Ban } from 'lucide-react'
import type { OpeningBalancePlanRow, VoidOpeningBalancePlanRequest } from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Callout } from '../../../ui/Card'
import { Select } from '../../../ui/Field'
import { KIND_AR } from './vocab'
import type { ReasonCodeRow } from '../../../api/identity'

/** Void a plan with a `migration` reason code by id and a required note (R-16). */
export function PlanVoidDialog({
  open, plan, reasonCodes, busy, error, onClose, onConfirm,
}: {
  open: boolean
  plan: OpeningBalancePlanRow | null
  reasonCodes: ReasonCodeRow[]
  busy: boolean
  error: string | null
  onClose: () => void
  onConfirm: (body: VoidOpeningBalancePlanRequest) => void
}) {
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  if (!open || !plan) return null
  return (
    <div role="dialog" aria-label="إبطال الخطة" data-testid="e9-plan-void">
      <Modal
        open={open}
        onClose={onClose}
        title="إبطال خطة افتتاحية"
        icon={<Ban className="w-4 h-4" />}
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button
              variant="danger"
              disabled={busy || reasonCodeId === '' || note.trim().length < 3}
              onClick={() => onConfirm({ reason_code_id: reasonCodeId, note: note.trim() })}
            >
              إبطال
            </Button>
          </>
        }
      >
        <div className="text-xs text-slate-700">{KIND_AR[plan.kind]}</div>
        <div>
          <label htmlFor="e9-plan-void-reason" className="lbl">رمز السبب</label>
          <Select id="e9-plan-void-reason" value={reasonCodeId} onChange={(event) => setReasonCodeId(event.target.value)}>
            <option value="">— اختر سبباً —</option>
            {reasonCodes.map((code) => <option key={code.id} value={code.id}>{code.name_ar}</option>)}
          </Select>
        </div>
        <div>
          <label htmlFor="e9-plan-void-note" className="lbl">ملاحظة</label>
          <textarea id="e9-plan-void-note" className="fld resize-y min-h-[60px]" value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
        {error && <Callout tone="red" title="تعذّر الإبطال">{error}</Callout>}
      </Modal>
    </div>
  )
}
