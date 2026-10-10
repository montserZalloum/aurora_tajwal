import { useState } from 'react'
import { Scale } from 'lucide-react'
import type { ExplainControlTotalRequest, MigrationControlTotalRow } from '@tajwal/contracts'
import { Modal } from '../../../ui/Modal'
import { Button } from '../../../ui/Button'
import { Callout } from '../../../ui/Card'
import { Select } from '../../../ui/Field'
import { Code, Num } from '../../../ui/Num'
import { CONTROL_UNIT_AR } from './vocab'
import type { ReasonCodeRow } from '../../../api/identity'

/**
 * Explain a difference (R-9): the reason code is the `migration` domain's
 * `MIG-CONTROL-EXPLAINED` chosen by id, plus a note that is both the record and the
 * service's `requireReason`. The values are the server's and are never altered.
 *
 * The parent remounts this per control key, so the note never leaks between rows.
 */
export function ExplainDrawer({
  open, control, reasonCodes, busy, error, onClose, onSubmit,
}: {
  open: boolean
  control: MigrationControlTotalRow | null
  reasonCodes: ReasonCodeRow[]
  busy: boolean
  error: string | null
  onClose: () => void
  onSubmit: (key: string, body: ExplainControlTotalRequest) => void
}) {
  const explainCode = reasonCodes.find((reason) => reason.system_key === 'migration.control_explained')
  const [reasonCodeId, setReasonCodeId] = useState(explainCode?.id ?? '')
  const [note, setNote] = useState('')

  if (!open || !control) return null

  const unit = CONTROL_UNIT_AR[control.unit]

  return (
    <div role="dialog" aria-label="شرح الفارق" data-testid="e9-explain-dialog">
      <Modal
        open={open}
        onClose={onClose}
        title="شرح الفارق"
        icon={<Scale className="w-4 h-4" />}
        width="max-w-xl"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button
              data-testid="e9-explain-save"
              variant="primary"
              disabled={busy || note.trim().length < 3 || reasonCodeId === ''}
              onClick={() => onSubmit(control.key, { reason_code_id: reasonCodeId, note: note.trim() })}
            >
              حفظ التفسير
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-3 gap-3 text-xs">
          <div>
            <div className="micro">البند</div>
            <div className="font-bold text-slate-800">{control.label_ar}</div>
          </div>
          <div>
            <div className="micro">إجمالي النظام</div>
            <div className="font-bold">{control.system_value ? <Num value={control.system_value} /> : <span className="text-slate-300">—</span>}<span className="text-[10px] text-slate-500"> {unit}</span></div>
          </div>
          <div>
            <div className="micro">ضبط العميل</div>
            <div className="font-bold"><Num value={control.control_value} /><span className="text-[10px] text-slate-500"> {unit}</span></div>
          </div>
        </div>

        <Callout tone="slate" title="التفسير لا يغيّر الأرقام">
          يسجّل أن الفارق مقبول بسبب موثّق. يظل الفارق ظاهراً في تقرير المطابقة بوصفه فرقاً مُفسَّراً، لا مطابقة.
        </Callout>

        <div className="space-y-2">
          <div>
            <label htmlFor="e9-explain-reason" className="lbl">السبب</label>
            <Select
              id="e9-explain-reason"
              data-testid="e9-explain-reason"
              value={reasonCodeId}
              onChange={(event) => setReasonCodeId(event.target.value)}
            >
              <option value="">— اختر سبباً —</option>
              {explainCode && <option value={explainCode.id}>{explainCode.name_ar}</option>}
            </Select>
          </div>
          <div>
            <label htmlFor="e9-explain-note" className="lbl">ملاحظة</label>
            <textarea
              id="e9-explain-note"
              data-testid="e9-explain-note"
              className="fld resize-y min-h-[60px]"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </div>

        <div className="text-[10px] text-slate-500">
          الفارق المحفوظ: <Code>{control.difference ?? '—'}</Code>
        </div>

        {error && <Callout tone="red" title="تعذّر حفظ التفسير">{error}</Callout>}
      </Modal>
    </div>
  )
}
