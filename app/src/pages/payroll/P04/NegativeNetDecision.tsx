import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle2, Clock3, ShieldAlert } from 'lucide-react'
import type { PayrollOverrideRow, PayslipRow, ProposeOverrideInput } from '@tajwal/contracts'
import { proposeOverrideSchema } from '@tajwal/contracts'
import { useApplyOverride, useApproveOverride, useOverrideList, useOverridePreview, useProposeOverride } from '../../../api/overrides'
import { useReasonCodes } from '../../../api/identity'
import { TESTIDS } from '../../../testids'
import { Button } from '../../../ui/Button'
import { Callout, Card } from '../../../ui/Card'
import { Field, Input, Select, Textarea } from '../../../ui/Field'
import { Modal } from '../../../ui/Modal'
import { Num } from '../../../ui/Num'
import { VoidOverrideModal } from './Overrides'

type Decision = 'carry_forward' | 'employer_absorbs' | 'documented_suspension'
type ScreenKind = 'p2' | 'p4'

const DECISION_LABELS: Readonly<Record<Decision, string>> = {
  carry_forward: 'ترحيل إلى الشهر التالي',
  employer_absorbs: 'تتحمله الشركة',
  documented_suspension: 'تعليق موثّق',
}

function absAmount(value: string): string {
  return value.startsWith('-') ? value.slice(1) : value
}

export function NegativeNetDecisionDialog({
  open,
  onClose,
  personId,
  periodRef,
  summedNet,
  mode,
  suspendedAmount = null,
}: {
  open: boolean
  onClose: () => void
  personId: string
  periodRef: string
  summedNet: string
  mode: ScreenKind
  suspendedAmount?: string | null
}) {
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [decision, setDecision] = useState<Decision | ''>('')
  const [note, setNote] = useState('')
  const [schemaError, setSchemaError] = useState<string | null>(null)
  const reasonCodesQuery = useReasonCodes('payroll')
  const reasonCodes = reasonCodesQuery.data?.rows ?? []
  const isSuspended = suspendedAmount !== null
  const amount = isSuspended ? suspendedAmount : absAmount(summedNet)
  const choices = useMemo(() => reasonCodes.filter((row) => {
    if (row.retired_at !== null) return false
    if (!row.system_key?.startsWith('payroll.negative_net.')) return true
    const expected = decision === '' ? null : `payroll.negative_net.${decision}`
    return row.system_key === expected
  }), [decision, reasonCodes])
  const selectedReason = choices.find((row) => row.id === reasonCodeId)
  const subject = JSON.stringify({ person_id: personId, period_ref: periodRef })
  const preview = useOverridePreview(subject, amount, open)
  const propose = useProposeOverride()
  const ids = mode === 'p2'
    ? {
        dialog: TESTIDS.p2.negativeNetDecisionDialog,
        choice: TESTIDS.p2.negativeNetChoice,
        reason: TESTIDS.p2.negativeNetReason,
        note: TESTIDS.p2.negativeNetNote,
        effect: TESTIDS.p2.negativeNetEffect,
        submit: TESTIDS.p2.negativeNetPropose,
      }
    : {
        dialog: TESTIDS.p4.negativeNetDecisionDialog,
        choice: TESTIDS.p4.negativeNetChoice,
        reason: TESTIDS.p4.negativeNetReason,
        note: TESTIDS.p4.negativeNetNote,
        effect: TESTIDS.p4.negativeNetEffect,
        submit: TESTIDS.p4.negativeNetPropose,
      }

  useEffect(() => {
    if (!choices.some((row) => row.id === reasonCodeId)) setReasonCodeId(choices[0]?.id ?? '')
  }, [choices, reasonCodeId])

  const noteReady = note.trim().length >= 3
  const ready = decision !== '' && !!selectedReason && noteReady && !!preview.data && !propose.isPending

  function submit() {
    setSchemaError(null)
    const parsed = proposeOverrideSchema.safeParse({
      subject: { person_id: personId, period_ref: periodRef },
      applied_value: amount,
      reason_code_id: reasonCodeId,
      decision,
      note: note.trim(),
    })
    if (!parsed.success) {
      setSchemaError(parsed.error.issues[0]?.message ?? 'يرجى استكمال القرار والملاحظة')
      return
    }
    propose.mutate(parsed.data as ProposeOverrideInput, { onSuccess: onClose })
  }

  return (
    <Modal
      data-testid={ids.dialog}
      open={open}
      onClose={onClose}
      title={isSuspended ? 'تحويل التعليق الموثّق إلى قرار' : 'قرار الصافي السالب'}
      icon={<ShieldAlert className="w-4 h-4" />}
      width="max-w-lg"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>إغلاق</Button>
          <Button data-testid={ids.submit} variant="primary" onClick={submit} disabled={!ready}>
            اقتراح القرار
          </Button>
        </>
      )}
    >
      <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] space-y-1">
        <div className="flex items-center justify-between"><span className="text-slate-500">صافي الشخص</span><Num value={summedNet} kind="money" tone="bad" /></div>
        <div className="flex items-center justify-between"><span className="text-slate-500">المبلغ الذي يشمله القرار</span><Num value={amount} kind="money" bold /></div>
        {isSuspended && <p className="text-amber-800">يبقى هذا المبلغ مفتوحاً حتى اعتماد القرار وتطبيقه.</p>}
      </div>

      <Field label="القرار" required>
        <Select data-testid={ids.choice} value={decision} onChange={(event) => setDecision(event.target.value as Decision | '')}>
          <option value="">اختر القرار…</option>
          {(Object.keys(DECISION_LABELS) as Decision[]).filter((value) => !isSuspended || value !== 'documented_suspension')
            .map((value) => <option key={value} value={value}>{DECISION_LABELS[value]}</option>)}
        </Select>
      </Field>
      <Field label="السبب" required>
        <Select data-testid={ids.reason} value={reasonCodeId} onChange={(event) => setReasonCodeId(event.target.value)}>
          <option value="">اختر السبب…</option>
          {choices.map((row) => <option key={row.id} value={row.id}>{row.name_ar}</option>)}
        </Select>
      </Field>

      <div data-testid={ids.effect} className="rounded border border-slate-200 p-2.5 space-y-1.5">
        <div className="micro">الأثر المالي قبل الاعتماد</div>
        {preview.isFetching && <p className="text-[11px] text-slate-400">جارٍ حساب الأثر…</p>}
        {preview.isError && <p className="text-[11px] text-red-600">{preview.error.messageAr || preview.error.messageEn}</p>}
        {preview.data && (
          <>
            <div className="flex items-center justify-between text-xs"><span>الأثر على صافي الشخص</span><Num value={preview.data.money_effect.slip_net_delta} kind="money" bold /></div>
            <div className="flex items-center justify-between text-xs"><span>الأثر على صافي التسوية</span><Num value={preview.data.money_effect.settlement_net_payable_delta} kind="money" /></div>
          </>
        )}
      </div>

      <Field label="ملاحظة القرار" required hint="اكتب سبب القرار بما لا يقل عن ثلاثة أحرف.">
        <Textarea data-testid={ids.note} value={note} onChange={(event) => setNote(event.target.value)} placeholder="اكتب سبب القرار" />
      </Field>
      <Callout tone="blue" icon={<Clock3 className="w-3.5 h-3.5" />} title="يلزم اعتماد مستخدم آخر">
        سيُسجَّل اقتراح التجاوز الآن. بعد اعتماده وتطبيقه من شاشة القسيمة، أعد احتساب الإصدار لتطبيق القرار على القسائم الجديدة.
      </Callout>
      {reasonCodesQuery.isError && <p className="text-[11px] text-red-600">{reasonCodesQuery.error.messageAr || reasonCodesQuery.error.messageEn}</p>}
      {schemaError && <p className="text-[11px] text-red-600">{schemaError}</p>}
      {propose.isError && <p className="text-[11px] text-red-600">{propose.error.messageAr || propose.error.messageEn}</p>}
    </Modal>
  )
}

export function NegativeNetDecisionPanel({
  personId,
  periodRef,
  summedNet,
  suspendedSlip,
  staleDecision = null,
  locked = false,
}: {
  personId: string
  periodRef: string
  summedNet: string
  suspendedSlip: boolean
  staleDecision?: NonNullable<PayslipRow['negative_net_decision_stale']> | null
  locked?: boolean
}) {
  const isNegative = summedNet.startsWith('-') && summedNet !== '-0.0000'
  const subject = JSON.stringify({ person_id: personId, period_ref: periodRef })
  const overrides = useOverrideList(subject, {}, isNegative || suspendedSlip || staleDecision !== null)
  const rows = overrides.data?.rows ?? []
  const latestApplied = rows.find((row) => row.status === 'applied')
  const decisionOf = (row: PayrollOverrideRow) => row.subject_ref['negative_net_decision']
  const isSuspended = !staleDecision && latestApplied && decisionOf(latestApplied) === 'documented_suspension'
  const amount = isSuspended ? latestApplied.applied_value : isNegative ? absAmount(summedNet) : null
  const relevantRows = rows.filter((row) => ['carry_forward', 'employer_absorbs', 'documented_suspension'].includes(String(decisionOf(row))))
  const hasPendingDecision = relevantRows.some((row) => row.status === 'proposed' || row.status === 'approved')
  const [dialogOpen, setDialogOpen] = useState(false)
  const approve = useApproveOverride()
  const apply = useApplyOverride()
  const [applyReasons, setApplyReasons] = useState<Record<string, string>>({})
  const [voiding, setVoiding] = useState<PayrollOverrideRow | null>(null)
  const actionError = approve.error ?? apply.error

  if (!amount && !overrides.isLoading && !overrides.isError && !staleDecision) return null
  if (!amount && !suspendedSlip && !isNegative && !staleDecision) return null

  return (
    <Card
      data-testid={TESTIDS.p4.negativeNetDecision}
      title={isSuspended ? 'تعليق موثّق مفتوح' : 'قرار الصافي السالب'}
      icon={<ShieldAlert className="w-3.5 h-3.5" />}
      bodyClass="p-3"
    >
      {staleDecision && (
        <Callout
          data-testid={TESTIDS.p4.negativeNetDecisionStale}
          tone="amber"
          title="القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px]">
            <span>المبلغ المعتمد <Num value={staleDecision.approved_amount} kind="money" bold /></span>
            <span>الصافي الحالي <Num value={staleDecision.current_net} kind="money" bold /></span>
          </div>
        </Callout>
      )}
      {isSuspended && amount && (
        <Callout data-testid={TESTIDS.p4.negativeNetSuspended} tone="amber" title="مبلغ معلّق بقرار موثّق">
          <Num value={amount} kind="money" bold />؛ اختر «ترحيل» إلى شهر مفتوح أو «تتحمله الشركة» لإغلاق هذا البند.
        </Callout>
      )}
      {isNegative && <p className="text-[11px] text-slate-600">صافي الشخص السالب: <Num value={summedNet} kind="money" tone="bad" bold /></p>}

      {overrides.isLoading ? <p className="text-[10px] text-slate-400">جارٍ تحميل قرارات الصافي…</p> : null}
      {overrides.isError && <p className="text-[11px] text-red-600">{overrides.error.messageAr || overrides.error.messageEn}</p>}
      {relevantRows.map((row) => (
        <DecisionOverrideRow
          key={row.id}
          row={row}
          applyReason={applyReasons[row.id] ?? ''}
          onApplyReason={(value) => setApplyReasons((previous) => ({ ...previous, [row.id]: value }))}
          onApprove={() => approve.mutate({ id: row.id })}
          onApply={() => apply.mutate({ id: row.id, body: { reason: applyReasons[row.id]?.trim() ?? '' } })}
          onVoid={() => setVoiding(row)}
          actionPending={approve.isPending || apply.isPending}
          locked={locked}
        />
      ))}
      {amount && !locked && (
        <div className="flex items-center justify-between gap-2 flex-wrap border-t border-slate-100 pt-2">
          <span className="text-[10px] text-slate-500">المبلغ المفتوح <Num value={amount} kind="money" bold /></span>
          <Button variant="primary" data-testid={TESTIDS.p4.negativeNetDecisionButton} disabled={locked || overrides.isLoading || hasPendingDecision} onClick={() => setDialogOpen(true)}>
            {isSuspended ? 'تسجيل قرار لاحق' : 'سجّل القرار'} <ArrowLeft className="w-3 h-3" />
          </Button>
        </div>
      )}
      {actionError && <p className="text-[11px] text-red-600">{actionError.messageAr || actionError.messageEn}</p>}
      {amount && (
        <NegativeNetDecisionDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          personId={personId}
          periodRef={periodRef}
          summedNet={isSuspended ? `-${amount}` : summedNet}
          suspendedAmount={isSuspended ? amount : null}
          mode="p4"
        />
      )}
      {voiding && <VoidOverrideModal row={voiding} onClose={() => setVoiding(null)} />}
    </Card>
  )
}

function DecisionOverrideRow({
  row,
  applyReason,
  onApplyReason,
  onApprove,
  onApply,
  onVoid,
  actionPending,
  locked,
}: {
  row: PayrollOverrideRow
  applyReason: string
  onApplyReason: (value: string) => void
  onApprove: () => void
  onApply: () => void
  onVoid: () => void
  actionPending: boolean
  locked: boolean
}) {
  const decision = row.subject_ref['negative_net_decision'] as Decision | undefined
  const label = decision ? DECISION_LABELS[decision] : 'قرار صافي سالب'
  return (
    <div className="border-t border-slate-100 py-2 space-y-1" data-testid={TESTIDS.p4.negativeNetOverrideRow} data-row-key={row.id}>
      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
        <span className="font-semibold">{label}</span>
        <span className="flex items-center gap-2 text-slate-500">
          <span>{row.status === 'proposed' ? 'بانتظار الاعتماد' : row.status === 'approved' ? 'معتمد — بانتظار التطبيق' : row.status === 'applied' ? 'مطبّق' : 'منتهي'}</span>
          <Num value={row.applied_value} kind="money" bold />
          {row.money_effect && <span>الأثر <Num value={row.money_effect} kind="money" /></span>}
        </span>
      </div>
      {row.status === 'proposed' && (
        <div className="flex items-center gap-2 flex-wrap">
          <Button data-testid={TESTIDS.p4.negativeNetApprove} variant="secondary" disabled={actionPending || locked} onClick={onApprove}>
            اعتماد القرار من مستخدم آخر
          </Button>
          <Button data-testid={TESTIDS.p4.voidOverride} variant="ghost" disabled={actionPending || locked} onClick={onVoid}>
            إلغاء القرار
          </Button>
        </div>
      )}
      {row.status === 'approved' && (
        <div className="flex items-end gap-2 flex-wrap">
          <Field label="سبب التطبيق" required className="min-w-[200px]">
            <Input data-testid={TESTIDS.p4.negativeNetApplyReason} value={applyReason} onChange={(event) => onApplyReason(event.target.value)} placeholder="اكتب سبب التطبيق" />
          </Field>
          <Button data-testid={TESTIDS.p4.negativeNetApply} variant="primary" disabled={actionPending || locked || applyReason.trim() === ''} onClick={onApply}>
            تطبيق القرار
          </Button>
          <Button data-testid={TESTIDS.p4.voidOverride} variant="ghost" disabled={actionPending || locked} onClick={onVoid}>
            إلغاء القرار
          </Button>
        </div>
      )}
      {row.status === 'applied' && <span className="text-[10px] text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />يُطبَّق على الإصدار التالي بعد إعادة الاحتساب</span>}
    </div>
  )
}
