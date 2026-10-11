import { useState } from 'react'
import { AlertTriangle, Trash2, X } from 'lucide-react'
import { useEndApprovalChain, useRemoveApprovalChain } from '../../../api/approval-routing'
import { TESTIDS } from '../../../testids'
import { Callout } from '../../../ui/Card'
import { Button } from '../../../ui/Button'
import { Field, Input } from '../../../ui/Field'
import { Modal } from '../../../ui/Modal'
import type { ApprovalChainWithStations } from '@tajwal/contracts'
import { fmtDate } from '../../../lib/format'
import { fieldErrorsOf } from '../../../lib/api-errors'
import { inheritedChainNameAr } from '../../../lib/approval-chain-scope'
import type { ApiError } from '../../../api/client'

/** The scope a chain is set on, as the override text names it: «القسم «X»». */
function scopePhrase(chain: ApprovalChainWithStations): string {
  const level = chain.scope_kind === 'site' ? 'الموقع' : chain.scope_kind === 'department' ? 'القسم' : 'العميل'
  return `${level} «${chain.scope_name_ar}»`
}

/** Ends a site or department chain from a date (PD-720 §3). The confirm line says where the scope falls back. */
export function EndOverrideDialog({ chain, replaces, onClose, onDone }: {
  chain: ApprovalChainWithStations
  /** The less specific level the scope falls back to, or null when it falls back to nothing. */
  replaces: 'site' | 'client' | null
  onClose: () => void
  onDone: (chain: ApprovalChainWithStations) => void
}) {
  const [endDate, setEndDate] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const end = useEndApprovalChain()
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate > chain.valid_from
  const confirmText = replaces
    ? `من تاريخ ${fmtDate(endDate)} يعود ${scopePhrase(chain)} إلى ${inheritedChainNameAr(replaces)}`
    : `من تاريخ ${fmtDate(endDate)} يصبح ${scopePhrase(chain)} بلا سلسلة اعتماد سارية`

  function confirm() {
    if (!dateValid) return
    setError(null)
    end.mutate({ id: chain.id, body: { valid_to: endDate } }, {
      onSuccess: onDone,
      onError: setError,
    })
  }

  return (
    <Modal
      data-testid={TESTIDS.a14.dialogEnd}
      open
      onClose={() => { if (!end.isPending) onClose() }}
      title="إنهاء التخصيص"
      icon={<X className="w-4 h-4 text-amber-500" />}
      width="max-w-lg"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={end.isPending}>إلغاء</Button>
          <Button data-testid={TESTIDS.a14.endConfirm} variant="primary" disabled={!dateValid || end.isPending} onClick={confirm}>إنهاء التخصيص</Button>
        </>
      )}
    >
      <div className="space-y-3">
        <Field label="تاريخ الإنهاء" required>
          <Input data-testid={TESTIDS.a14.endDate} type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
          {fieldErrorsOf(error).filter((entry) => entry.path === 'valid_to').map((entry) => (
            <span key={entry.path} className="mt-1 block text-xs text-red-700">{entry.message_ar}</span>
          ))}
        </Field>
        {dateValid && <p data-testid={TESTIDS.a14.endText} className="rounded border border-amber-200 bg-amber-50 p-2 text-sm text-amber-950">{confirmText}</p>}
        {error && fieldErrorsOf(error).length === 0 && (
          <Callout tone="red" title="تعذّر إنهاء التخصيص" icon={<AlertTriangle className="w-4 h-4" />}>{error.messageAr || 'حاول مرة أخرى.'}</Callout>
        )}
      </div>
    </Modal>
  )
}

/**
 * Removes a site or department chain that no approval has used (PD-720 §3). A chain an approval
 * references is refused with `chain_in_use`; the screen then points at ending the override instead.
 */
export function RemoveOverrideDialog({ chain, onClose, onDone }: {
  chain: ApprovalChainWithStations
  onClose: () => void
  onDone: () => void
}) {
  const [error, setError] = useState<ApiError | null>(null)
  const remove = useRemoveApprovalChain()
  const inUse = fieldErrorsOf(error).some((entry) => entry.code === 'chain_in_use')

  function confirm() {
    setError(null)
    remove.mutate({ id: chain.id }, { onSuccess: onDone, onError: setError })
  }

  return (
    <Modal
      data-testid={TESTIDS.a14.dialogRemove}
      open
      onClose={() => { if (!remove.isPending) onClose() }}
      title="حذف السلسلة الخاصة"
      icon={<Trash2 className="w-4 h-4 text-red-500" />}
      width="max-w-lg"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={remove.isPending}>إلغاء</Button>
          {!inUse && <Button data-testid={TESTIDS.a14.removeConfirm} variant="danger" disabled={remove.isPending} onClick={confirm}>حذف السلسلة الخاصة</Button>}
        </>
      )}
    >
      <div className="space-y-3">
        <p className="text-sm">تُزال السلسلة الخاصة بـ{scopeCaption(chain)} فلا تُطبَّق بعد الآن، وتعود الأقسام المعنية إلى السلسلة الأعلى. لا يمكن التراجع عن الحذف.</p>
        {inUse && (
          <Callout tone="amber" title="لا يمكن حذف هذه السلسلة" data-testid={TESTIDS.a14.removeInUse}>
            لا يمكن حذف سلسلة استُخدمت في اعتماد كشوف — استخدم «إنهاء التخصيص»
          </Callout>
        )}
        {error && !inUse && <Callout tone="red" title="تعذّر حذف السلسلة" icon={<AlertTriangle className="w-4 h-4" />}>{error.messageAr || 'حاول مرة أخرى.'}</Callout>}
      </div>
    </Modal>
  )
}

function scopeCaption(chain: ApprovalChainWithStations): string {
  return chain.scope_kind === 'site' ? `الموقع «${chain.scope_name_ar}»` : `القسم «${chain.scope_name_ar}»`
}
