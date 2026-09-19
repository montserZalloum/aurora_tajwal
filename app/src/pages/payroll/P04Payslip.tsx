import { useMemo, useState } from 'react'
import {
  ReceiptText, Printer, ShieldCheck, Wallet, AlertTriangle, Building2, Users, Pencil, XCircle,
} from 'lucide-react'
import { Page, Control, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { RowCount } from '../../ui/DataTable'
import { Button } from '../../ui/Button'
import { Tabs, type TabDef } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { Field, Input, Textarea, Select } from '../../ui/Field'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { usePersons, useReasonCodes } from '../../api/identity'
import { fieldErrorsOf } from '../../lib/api-errors'
import { useLeaveTypes } from '../../api/leave'
import {
  useAssembledPayslip,
  usePayslip,
  usePayslipTrace,
  type PayslipLineWire,
  type PayslipRow,
} from '../../api/payroll'
import {
  useOverridePreview,
  useProposeOverride,
  useLineOverrides,
  useApproveOverride,
  useApplyOverride,
  useVoidOverride,
  type PayrollOverrideRow,
  type OverrideStatus,
} from '../../api/overrides'
import { payrollTraceToDisplaySteps } from '../../api/traces'
import { proposeOverrideSchema } from '@tajwal/contracts'
import type { PayslipHaltReason, PayslipLineType, PayslipStatus } from '@tajwal/contracts'
import type { ScreenDef } from '../../nav/screens'

/**
 * P-4 «قسيمة الراتب (السلب)» — WIRED (P5-T20). Reads the ASSEMBLED السلب from
 * `GET /persons/{id}/payslip?period=` (`useAssembledPayslip`, T19's
 * `./payroll.ts`), each slip's lines from `GET /payslips/{id}` and its trace from
 * `GET /payslips/{id}/trace`; the override entry asks
 * `GET /overrides/preview?subject=&applied_value=` for `money_effect` BEFORE any
 * approval and proposes with `POST /overrides` (`./overrides.ts`).
 *
 * The approved page's demo modes are DELETED, not hidden (CONVENTIONS §6): the
 * held/negative/primary-sibling fixtures and the whole `src/data` slip-builder
 * layer are gone. The held/negative state now comes from the served slip's own
 * `status` / `halt_reason` through the CLOSED `PAYSLIP_HALT_REASONS` vocabulary;
 * every amount is the server's string at its own scale, rendered through `<Num>`
 * / the shared `<WhyThisNumber>` (INV-5) — the page never parses or re-prices
 * money.
 *
 * The trace steps are mapped to the shared `TraceStep` layers by
 * `payrollTraceToDisplaySteps` (`./traces.ts`); `formula` draws as أولوية and
 * `rounding` as ناتج (gate §3.3).
 */

const DEFAULT_PERIOD = '2026-08'

/**
 * `WhyThisNumber.value` is typed `number`, but its `<Num>` renders an amount
 * STRING at the server's own scale (INV-5). The wire string is handed through
 * unchanged — this is a render projection, never arithmetic.
 */
const wireAmount = (amount: string): number => amount as unknown as number

/** `payslip.status` (spec §1.2) — a closed vocabulary, so a new member is a typecheck error. */
const STATUS_LABEL: Record<PayslipStatus, string> = {
  computed: 'محسوبة',
  halted: 'محجوبة',
  approved: 'معتمدة',
  settled: 'مُسوّاة',
  held: 'موقوفة للصرف',
}

/** `PAYSLIP_HALT_REASONS` (spec §2.1) — the operator-facing sentence per reason. */
const HALT_LABEL: Record<PayslipHaltReason, string> = {
  negative_net: 'صافي سالب — محجوب هيكلياً',
  continuity: 'خرق استمرارية التصنيف',
  no_rule: 'قاعدة احتساب مفقودة',
  ambiguous_rule: 'قاعدة احتساب ملتبسة',
  tax_brackets_empty: 'شرائح الضريبة مفقودة',
  roster_exceeds_nominal: 'الساعات تتجاوز الاسمي',
  ss_reservation_pending: 'حجز اشتراك الضمان معلَّق',
  denominator_inversion: 'انقلاب مقام القسط',
  ss_pot_missing: 'وعاء الضمان مفقود',
}

/** `override.status` (migration 0004) — a closed vocabulary, so a new member is a typecheck error. */
const OVERRIDE_STATUS_LABEL: Record<OverrideStatus, string> = {
  proposed: 'بانتظار الاعتماد',
  approved: 'معتمد — بانتظار التطبيق',
  applied: 'مُطبَّق',
  rejected: 'مرفوض',
  void: 'ملغى',
}

/** The strip's status pills (DS-41): pending amber, approved blue, applied amber, closed slate/red. */
const OVERRIDE_STATUS_TONE: Record<OverrideStatus, 'amber' | 'blue' | 'slate' | 'red'> = {
  proposed: 'amber',
  approved: 'blue',
  applied: 'amber',
  rejected: 'red',
  void: 'slate',
}

/** `payslip_line.line_type` (spec §1.2) — 22 values, the screen's own labels. */
const LINE_TYPE_LABEL: Record<PayslipLineType, string> = {
  basic: 'الأجر الأساسي',
  rest_entitlement: 'استحقاق يوم الراحة',
  holiday_allowance: 'بدل العطلة الرسمية',
  overtime: 'العمل الإضافي',
  rest_day_work: 'العمل في يوم الراحة',
  holiday_work: 'العمل في العطلة',
  allowance_general: 'بدل عام',
  allowance_personal: 'بدل شخصي',
  allowance_purpose: 'بدل غايات',
  bonus: 'مكافأة',
  leave_pay: 'أجر إجازة',
  difference_positive: 'فرق موجب',
  difference_negative: 'فرق سالب',
  advance_repayment: 'قسط سلفة',
  penalty: 'غرامة',
  ss_employee: 'الضمان الاجتماعي — حصة العامل',
  ss_employer_display: 'الضمان الاجتماعي — حصة صاحب العمل',
  income_tax: 'ضريبة الدخل',
  eos_accrual: 'استحقاق نهاية الخدمة',
  settlement_component: 'بند تسوية',
  transfer_in: 'نقل وارد',
  transfer_out: 'نقل صادر',
}

const EARNING_TYPES = new Set<PayslipLineType>([
  'basic', 'rest_entitlement', 'holiday_allowance', 'overtime', 'rest_day_work',
  'holiday_work', 'allowance_general', 'allowance_personal', 'allowance_purpose',
  'bonus', 'leave_pay', 'difference_positive', 'transfer_in',
])

const DEDUCTION_TYPES = new Set<PayslipLineType>([
  'difference_negative', 'advance_repayment', 'penalty', 'ss_employee',
  'income_tax', 'eos_accrual', 'transfer_out',
])

/**
 * The «التجاوزات» strip under a line (PD-425): each pending/applied override with its
 * status, proposer, applied value and money effect, and the action the status allows —
 * `proposed` → اعتماد / إلغاء, `approved` → تطبيق, `applied` → the amber «تجاوز» mark the
 * line already renders. The server's 409 `SameActor` (approve by the proposer) and
 * `PeriodClosed` (apply after close) envelopes are shown VERBATIM (`messageAr`), never
 * swallowed. Renders nothing for a line with no override.
 */
function OverrideStrip({ line, locked }: { line: PayslipLineWire; locked?: boolean }) {
  const overridesQuery = useLineOverrides(line.id)
  const approve = useApproveOverride()
  const apply = useApplyOverride()
  const [voiding, setVoiding] = useState<PayrollOverrideRow | null>(null)
  // BR-16: `apply` is a SENSITIVE action — the server refuses it `ReasonRequired` without
  // a reason, so the strip asks for one before the button enables (the walk found the
  // bare `{}` apply answered 422).
  const [applyReason, setApplyReason] = useState('')

  const rows = (overridesQuery.data?.rows ?? []).filter(
    (row) => row.status === 'proposed' || row.status === 'approved' || row.status === 'applied',
  )
  if (rows.length === 0) return null
  const actionError = approve.error ?? apply.error

  return (
    <div className="px-3 py-1.5 bg-amber-50/70 border-b border-amber-100">
      <div className="micro text-amber-700">التجاوزات — §2.18 · BR-16</div>
      {rows.map((row) => (
        <div key={row.id} className="flex items-center justify-between gap-2 py-0.5">
          <div className="flex items-center gap-1.5 text-[11px] min-w-0 flex-wrap">
            <Badge tone={OVERRIDE_STATUS_TONE[row.status]}>{OVERRIDE_STATUS_LABEL[row.status]}</Badge>
            <span className="text-slate-500">المقترح</span>
            <Code className="text-[10px] text-slate-600">{row.proposed_by}</Code>
            {row.approved_by && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-slate-500">المعتمد</span>
                <Code className="text-[10px] text-slate-600">{row.approved_by}</Code>
              </>
            )}
            <span className="text-slate-300">·</span>
            <span className="text-slate-500">القيمة المطبَّقة</span>
            <Num value={row.applied_value} kind="money" className="font-bold" />
            {row.money_effect && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-slate-500">الأثر</span>
                <Num value={row.money_effect} kind="money" tone={row.money_effect.startsWith('-') ? 'bad' : 'good'} />
              </>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {row.status === 'proposed' && (
              <>
                <Button
                  variant="secondary"
                  className="!text-[10px]"
                  disabled={approve.isPending || locked}
                  onClick={() => approve.mutate({ id: row.id })}
                >
                  اعتماد
                </Button>
                <Button
                  variant="ghost"
                  className="!text-red-600 !text-[10px]"
                  disabled={locked}
                  onClick={() => setVoiding(row)}
                >
                  إلغاء
                </Button>
              </>
            )}
            {row.status === 'approved' && (
              <>
                <input
                  aria-label="سبب التطبيق"
                  className="text-[10px] border border-slate-200 rounded px-1.5 py-0.5 w-40"
                  placeholder="سبب التطبيق (BR-16)…"
                  value={applyReason}
                  onChange={(e) => setApplyReason(e.target.value)}
                />
                <Button
                  variant="primary"
                  className="!text-[10px]"
                  disabled={apply.isPending || locked || applyReason.trim() === ''}
                  onClick={() => apply.mutate({ id: row.id, body: { reason: applyReason.trim() } })}
                >
                  تطبيق
                </Button>
              </>
            )}
          </div>
        </div>
      ))}
      {actionError && (
        <Callout tone="red" className="mt-1" icon={<AlertTriangle className="w-3 h-3" />} title="رُفض الإجراء — الحالة من الخادم">
          {actionError.messageAr || actionError.messageEn}
        </Callout>
      )}
      {voiding && <VoidOverrideModal row={voiding} onClose={() => setVoiding(null)} />}
    </div>
  )
}

/** «إلغاء» — void with a mandatory reason (the reversal the ledger records, BR-16). */
function VoidOverrideModal({ row, onClose }: { row: PayrollOverrideRow; onClose: () => void }) {
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  const reasonCodes = useReasonCodes('payroll')
  const voidOverride = useVoidOverride()

  function submit() {
    if (!reasonCodeId) return
    voidOverride.mutate(
      {
        id: row.id,
        body: { reason_code_id: reasonCodeId, note: note.trim() === '' ? null : note.trim() },
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="إلغاء تجاوز"
      icon={<XCircle className="w-4 h-4" />}
      width="max-w-md"
      refId="§2.18 · BR-16"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>رجوع</Button>
          <Button variant="danger" onClick={submit} disabled={!reasonCodeId || voidOverride.isPending}>
            تأكيد الإلغاء
          </Button>
        </>
      }
    >
      <p className="text-[11px] text-slate-500">
        الإلغاء كتابة عكسية في سجل الاستثناءات، ويلزمه رمز سبب (§2.18).
      </p>
      <Field label="سبب الإلغاء" required refId="reason_code_id">
        <Select value={reasonCodeId} onChange={(e) => setReasonCodeId(e.target.value)}>
          <option value="">اختر السبب…</option>
          {(reasonCodes.data?.rows ?? []).map((r) => (
            <option key={r.id} value={r.id}>{r.name_ar}</option>
          ))}
        </Select>
      </Field>
      {reasonCodes.isError && (
        <p className="text-[10px] text-red-600">{reasonCodes.error.messageAr || reasonCodes.error.messageEn}</p>
      )}
      <Field label="ملاحظة" refId="note">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختياري" />
      </Field>
      {voidOverride.error && (
        <p className="text-[11px] text-red-600">{voidOverride.error.messageAr || voidOverride.error.messageEn}</p>
      )}
    </Modal>
  )
}

function LineRow({
  line, steps, onOverride, displayOnly, locked, leaveTypeNames,
}: {
  line: PayslipLineWire
  steps: TraceStep[]
  onOverride: (line: PayslipLineWire) => void
  displayOnly?: boolean
  /** DS-59: a settled slip is closed — its lines are read-only, never an error on attempted edit. */
  locked?: boolean
  /** PD-433: `leave_pay`'s leave type, id → `name_ar`, from `GET /leave-types` (§4/A-7). */
  leaveTypeNames: Map<string, string>
}) {
  const hourTwin = line.quantity_twin && 'seconds' in line.quantity_twin ? line.quantity_twin : null
  // PD-433: only a `leave_pay` line carries a leave type (0519); while the leave-types
  // query hasn't resolved yet, or the id has no served match, the label renders alone —
  // never a placeholder that could be mistaken for a type.
  const leaveTypeName =
    line.line_type === 'leave_pay' && line.leave_type_id
      ? leaveTypeNames.get(line.leave_type_id)
      : undefined
  return (
    <div className="border-b border-slate-100 last:border-0">
      <div className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-700 truncate flex items-center gap-1.5">
            {LINE_TYPE_LABEL[line.line_type]}
            {leaveTypeName && <span className="font-normal text-slate-500">— {leaveTypeName}</span>}
            {displayOnly && <Badge tone="slate">معلوماتي — لا تُخصم من الصافي</Badge>}
            {line.is_override && <Badge tone="amber">تجاوز</Badge>}
          </div>
          {(hourTwin || line.unit_rate) && (
            <div className="text-[10px] text-slate-400 mt-0.5">
              {hourTwin && (
                <>
                  عدد: <Num value={hourTwin.seconds} kind="int" className="mx-0.5" /> ثانية
                  {' · '}
                  <Num value={hourTwin.hours} className="mx-0.5" /> ساعة
                </>
              )}
              {line.unit_rate && <> · السعر: <Num value={line.unit_rate} className="mx-0.5" /></>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <WhyThisNumber value={wireAmount(line.amount)} kind="money" steps={steps} />
          <Button
            variant="ghost"
            icon={<Pencil className="w-3 h-3" />}
            onClick={() => onOverride(line)}
            title={locked ? 'القسيمة مقفلة — لا تعديل' : 'تعديل يدوي / تجاوز على البند'}
            disabled={locked}
          >
            تجاوز
          </Button>
        </div>
      </div>
      <OverrideStrip line={line} locked={locked} />
    </div>
  )
}

function SlipCards({
  slip, lines, stepsByLine, onOverride, leaveTypeNames,
}: {
  slip: PayslipRow
  lines: PayslipLineWire[]
  stepsByLine: Map<string, TraceStep[]>
  onOverride: (line: PayslipLineWire) => void
  /** PD-433: `leave_type_id` → `name_ar`, forwarded to every `LineRow`. */
  leaveTypeNames: Map<string, string>
}) {
  const earn = lines.filter((l) => EARNING_TYPES.has(l.line_type))
  const ssEmployee = lines.filter((l) => l.line_type === 'ss_employee')
  const ssEmployer = lines.filter((l) => l.line_type === 'ss_employer_display')
  const advances = lines.filter((l) => l.line_type === 'advance_repayment')
  const otherDeductions = lines.filter(
    (l) => DEDUCTION_TYPES.has(l.line_type) && l.line_type !== 'ss_employee' && l.line_type !== 'advance_repayment',
  )
  const stepFor = (line: PayslipLineWire) => stepsByLine.get(line.id) ?? []
  const locked = slip.status === 'settled'

  return (
    <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
      <div className="lg:col-span-2 space-y-3">
        <Card
          title="بنود الاستحقاق" icon={<ReceiptText className="w-3.5 h-3.5" />} refId="FR-PAY-7" dense
          footer={
            <div className="flex items-center justify-between">
              <RowCount n={earn.length} label="بند استحقاق" />
              <span className="font-bold text-slate-700">
                إجمالي الاستحقاقات <Num value={slip.gross} kind="money" tone="total" className="mr-1" />
              </span>
            </div>
          }
        >
          {earn.length === 0
            ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا يوجد بند استحقاق لهذا الشهر</div>
            : earn.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
        </Card>

        <Card
          title="بنود الاستقطاع" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="BR-9" dense
          footer={
            <div className="flex items-center justify-between">
              <RowCount n={lines.length - earn.length} label="بند استقطاع" />
              <span className="font-bold text-slate-700">
                إجمالي الاستقطاعات <Num value={slip.deductions} kind="money" tone="bad" className="mr-1" />
              </span>
            </div>
          }
        >
          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-slate-100">
            الضمان الاجتماعي — كلتا الحصّتين
          </div>
          {ssEmployee.length === 0 && ssEmployer.length === 0 && (
            <div className="px-3 py-1.5 text-[10px] text-slate-400">لا يوجد بند ضمان اجتماعي لهذا الشهر</div>
          )}
          {ssEmployee.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
          {ssEmployer.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} displayOnly locked={locked} leaveTypeNames={leaveTypeNames} />)}
          <div className="px-3 py-2 border-b border-slate-100">
            <p className="text-[10px] text-slate-400 leading-snug">
              تُعرض الحصتان معاً لأن حصة صاحب العمل التزام مسجَّل على الشركة ولا تُخصم من صافي الموظف
              (line_type = ss_employer_display) — BR-9.
            </p>
          </div>

          {advances.length > 0 && (
            <>
              <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">
                قسط السلفة
              </div>
              {advances.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
            </>
          )}

          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">
            الخصومات الأخرى
          </div>
          {otherDeductions.length === 0
            ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا توجد خصومات أخرى هذا الشهر</div>
            : otherDeductions.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
        </Card>
      </div>

      <div className="space-y-3">
        <Card title="الصافي وباقي السلف" icon={<Wallet className="w-3.5 h-3.5" />} refId="G1" dense bodyClass="p-3 space-y-2.5">
          <div className="rounded border p-2.5 flex items-center justify-between bg-blue-50 border-blue-200">
            <span className="text-xs font-bold text-slate-700">الصافي المستحق</span>
            <Num value={slip.net} kind="money" tone="total" bold className="text-lg" />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">إجمالي الاستحقاقات</span>
            <Num value={slip.gross} kind="money" />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">إجمالي الاستقطاعات</span>
            <Num value={slip.deductions} kind="money" tone="bad" />
          </div>
          <div className="h-px bg-slate-200" />
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">حصة صاحب العمل (عرضية)</span>
            {ssEmployer[0]
              ? <Num value={ssEmployer[0].amount} kind="money" tone="muted" />
              : <Num value={0} kind="money" tone="muted" />}
          </div>
        </Card>
      </div>
    </div>
  )
}

function OverrideModal({ line, onClose }: { line: PayslipLineWire; onClose: () => void }) {
  const [appliedValue, setAppliedValue] = useState('')
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  const [schemaError, setSchemaError] = useState<string | null>(null)

  const subject = JSON.stringify({ payslip_line: line.id })
  const preview = useOverridePreview(subject, appliedValue)
  const reasonCodes = useReasonCodes()
  const propose = useProposeOverride()
  const serverFieldErrors = fieldErrorsOf(propose.error)

  function submit() {
    setSchemaError(null)
    const parsed = proposeOverrideSchema.safeParse({
      subject: { payslip_line: line.id },
      applied_value: appliedValue,
      reason_code_id: reasonCodeId,
      note: note.trim() === '' ? null : note.trim(),
    })
    if (!parsed.success) {
      setSchemaError(parsed.error.issues[0]?.message ?? 'يرجى إكمال الحقول المطلوبة')
      return
    }
    propose.mutate(parsed.data, { onSuccess: onClose })
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="تجاوز يدوي على بند القسيمة"
      icon={<Pencil className="w-4 h-4" />}
      width="max-w-lg"
      refId="§2.18 · BR-16"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={!appliedValue || !reasonCodeId || propose.isPending}
          >
            اقتراح التجاوز
          </Button>
        </>
      }
    >
      <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
        <div className="flex items-center justify-between">
          <span className="text-slate-500">البند</span>
          <span className="font-bold text-slate-700">{LINE_TYPE_LABEL[line.line_type]}</span>
        </div>
        <div className="flex items-center justify-between mt-1">
          <span className="text-slate-500">القيمة المحسوبة</span>
          <Num value={line.amount} kind="money" />
        </div>
      </div>

      <Field label="القيمة المطبَّقة" required refId="applied_value">
        <Input
          numeric
          value={appliedValue}
          onChange={(e) => setAppliedValue(e.target.value)}
          placeholder="مثال: 210"
        />
      </Field>

      <div className="rounded border border-slate-200 p-2.5 space-y-1.5">
        <div className="micro">أثر التعديل قبل الاعتماد — money_effect</div>
        {!appliedValue && <p className="text-[11px] text-slate-400">أدخل قيمة لعرض أثرها على المبلغ قبل الاعتماد.</p>}
        {appliedValue && preview.isFetching && <p className="text-[11px] text-slate-400">…جارٍ حساب الأثر</p>}
        {preview.isError && <p className="text-[11px] text-red-600">{preview.error.messageAr || preview.error.messageEn}</p>}
        {preview.data && (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">أثر السطر</span>
              <Num value={preview.data.money_effect.line_delta} kind="money" bold />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">أثر صافي القسيمة</span>
              <Num value={preview.data.money_effect.slip_net_delta} kind="money" />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">أثر صافي التسوية</span>
              <Num value={preview.data.money_effect.settlement_net_payable_delta} kind="money" />
            </div>
          </>
        )}
      </div>

      <Field label="سبب التجاوز" required refId="reason_code_id">
        <Select value={reasonCodeId} onChange={(e) => setReasonCodeId(e.target.value)}>
          <option value="">اختر السبب…</option>
          {(reasonCodes.data?.rows ?? []).map((r) => (
            <option key={r.id} value={r.id}>{r.name_ar}</option>
          ))}
        </Select>
      </Field>
      {reasonCodes.isError && (
        <p className="text-[10px] text-red-600">{reasonCodes.error.messageAr || reasonCodes.error.messageEn}</p>
      )}

      <Field label="ملاحظة" refId="note">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختياري" />
      </Field>

      {schemaError && <p className="text-[11px] text-red-600">{schemaError}</p>}
      {propose.isError && !serverFieldErrors.length && (
        <p className="text-[11px] text-red-600">{propose.error.messageAr || propose.error.messageEn}</p>
      )}
      {serverFieldErrors.length > 0 && (
        <ul className="text-[11px] text-red-600 space-y-0.5">
          {serverFieldErrors.map((f) => (
            <li key={f.path}>{f.message_ar ?? f.message_en ?? f.path}</li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [personId, setPersonId] = useState<string | null>(null)
  const [picked, setPicked] = useState<PersonRef | null>(null)
  const [tab, setTab] = useState<string | null>(null)
  const [overrideLine, setOverrideLine] = useState<PayslipLineWire | null>(null)
  const [printOpen, setPrintOpen] = useState(false)

  const personsQuery = usePersons()
  const persons = personsQuery.data?.rows ?? []
  const selectedPersonId = personId ?? persons[0]?.id ?? null
  const person = persons.find((p) => p.id === selectedPersonId) ?? null
  // PD-423: a person reached by server search is not in the first page, so the chip and
  // the header read the picked row rather than the fifty-row catalogue.
  const selectedRef: PersonRef | null =
    picked ?? (person ? { id: person.id, name_ar: person.name_ar, master_job_number: person.master_job_number } : null)

  const assembledQuery = useAssembledPayslip(selectedPersonId, DEFAULT_PERIOD)
  const assembled = assembledQuery.data
  const slips = assembled?.slips ?? []
  const primarySlipId = assembled?.primary_payslip_id ?? slips[0]?.id ?? null
  const activeId = tab ?? primarySlipId
  const assembledView = activeId === 'assembled'
  const slipId = assembledView ? primarySlipId : activeId
  const slip = slips.find((s) => s.id === slipId) ?? null

  const payslipQuery = usePayslip(slipId)
  const traceQuery = usePayslipTrace(slipId)
  const lines = assembledView
    ? (assembled?.person_level_lines ?? [])
    : (payslipQuery.data?.lines ?? [])

  const stepsByLine = useMemo(() => {
    const map = new Map<string, TraceStep[]>()
    for (const entry of traceQuery.data?.lines ?? []) {
      map.set(entry.line_id, payrollTraceToDisplaySteps(entry.steps))
    }
    return map
  }, [traceQuery.data])

  // PD-433: a `leave_pay` line carries its leave type; `LineRow` cannot call the hook
  // itself (it renders many times per slip), so the read happens once here and the
  // id → name_ar map is handed down. Unresolved yet ⇒ an empty map ⇒ the label alone.
  const leaveTypesQuery = useLeaveTypes()
  const leaveTypeNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of leaveTypesQuery.data?.rows ?? []) map.set(row.id, row.name_ar)
    return map
  }, [leaveTypesQuery.data])

  const tabs: TabDef[] = [
    ...slips.map((s) => ({
      id: s.id,
      // PD-423: `AssembledPayslipResponse.slips` carries the CONTRACT ID only (no
      // department/site name), so the tab names the contract's attendance type —
      // `person.attendance_types`, no new read — plus the id's last 6 characters,
      // instead of a 26-character digest at the payroll clerk.
      label: (
        <span className="flex items-center gap-1.5">
          <span>{person?.attendance_types.join(' · ') || '—'}</span>
          <Code className="text-[10px] text-slate-500">{s.employment_contract_id.slice(-6)}</Code>
        </span>
      ),
      badge: s.is_person_primary ? <Badge tone="blue">رئيسي</Badge> : undefined,
    })),
    { id: 'assembled', label: 'السلب المجمّع للشخص', icon: <Users className="w-3.5 h-3.5" /> },
  ]

  const haltLabel = slip && slip.status === 'halted' && slip.halt_reason ? HALT_LABEL[slip.halt_reason] : null

  if (personsQuery.isError) {
    return (
      <Page screen={screen} icon={<ReceiptText className="w-4 h-4" />}>
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل السجل">
          {personsQuery.error.messageAr || personsQuery.error.messageEn}
        </Callout>
      </Page>
    )
  }

  if (!selectedPersonId) {
    return (
      <Page screen={screen} icon={<ReceiptText className="w-4 h-4" />}>
        <EmptyState icon={<Users className="w-5 h-5" />} title="لا يوجد أشخاص" hint="لم يُعدّ الخادم أي شخص بعد." />
      </Page>
    )
  }

  return (
    <Page
      screen={screen}
      icon={<ReceiptText className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشخص">
            <PersonPicker
              value={selectedPersonId}
              selected={selectedRef}
              onChange={(next) => { setPicked(next); setPersonId(next?.id ?? null); setTab(null) }}
              className="w-72"
            />
          </Control>
          <Control label="الفترة">
            <Code className="text-xs font-bold text-slate-800">{DEFAULT_PERIOD}</Code>
          </Control>
        </>
      }
      actions={
        <Button variant="secondary" icon={<Printer className="w-3.5 h-3.5" />} onClick={() => setPrintOpen(true)} disabled={!slip}>
          معاينة الطباعة
        </Button>
      }
    >
      {assemblyBanner(assembledQuery)}

      {assembled && slip && (
        <Card className="shrink-0" bodyClass="p-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0">
                {selectedRef?.name_ar.slice(0, 1)}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-800">{selectedRef?.name_ar}</span>
                  <Code className="text-[11px] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">
                    {selectedRef?.master_job_number}
                  </Code>
                  <Badge tone={slip.status === 'halted' ? 'red' : 'slate'}>{STATUS_LABEL[slip.status]}</Badge>
                  {slip.status === 'settled' && <Badge tone="slate">مقفل</Badge>}
                  {slip.is_person_primary && <Badge tone="blue">رئيسي</Badge>}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                  <Building2 className="w-3 h-3" />
                  {person?.sites.join(' · ')}
                  {person && person.attendance_types.length > 0 && <> · {person.attendance_types.join(' · ')}</>}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-4 text-[11px]">
              <div><div className="micro">الفترة</div><Code className="font-bold text-slate-700">{slip.period_ref}</Code></div>
              <div><div className="micro">العقد</div><Code className="text-[10px] text-slate-600">{slip.employment_contract_id}</Code></div>
              <div><div className="micro">صافي الشخص (المُجمَّع)</div><Num value={assembled.summed_net} kind="money" /></div>
            </div>
          </div>
        </Card>
      )}

      {haltLabel && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title={`القسيمة محجوبة — ${haltLabel}`}>
          حالة القسيمة وصلت من الخادم؛ لا يُصرف أي مبلغ في هذه الحالة قبل معالجة سبب الحجب.
        </Callout>
      )}

      {slips.length > 1 && (
        <Callout tone="blue" icon={<Users className="w-3.5 h-3.5" />} title="شخص بعقدين متزامنين — تجميع على مستوى الشخص (§3.2.6)">
          «السلب» الواحد (FR-PAY-7) هو تجميع شخصي لقسائم إخوة؛ تُحمَّل الاستقطاعات الشخصية على العقد الرئيسي فقط ولا تتكرر على العقود الأخرى.
        </Callout>
      )}

      {tabs.length > 0 && <Tabs tabs={tabs} active={activeId ?? ''} onChange={setTab} />}

      {assembledView ? (
        <Card title="حساب التجميع الشخصي" icon={<Users className="w-3.5 h-3.5" />} refId="§3.2.6" dense bodyClass="p-0">
          <div className="grid grid-cols-2 md:grid-cols-3 divide-x divide-x-reverse divide-slate-100 text-center">
            {slips.map((s) => (
              <div key={s.id} className="p-2.5">
                <div className="micro">{s.is_person_primary ? 'العقد الرئيسي' : 'عقد شقيق'}</div>
                <Code className="block text-[9px] text-slate-400">{s.employment_contract_id}</Code>
                <Num value={s.gross} kind="money" className="block text-sm font-bold mt-1" />
                <div className="text-[10px] text-slate-400 mt-0.5">استحقاق</div>
                <Num value={s.net} kind="money" className="block text-xs mt-1" />
                <div className="mt-1">
                  <Badge tone={s.is_person_primary ? 'blue' : 'slate'}>
                    {s.is_person_primary ? 'يحمل الاستقطاعات الشخصية' : 'لا يحمل استقطاعات شخصية'}
                  </Badge>
                </div>
              </div>
            ))}
            <div className="p-2.5 bg-blue-50">
              <div className="micro">المجموع الشخصي</div>
              <Num value={assembled?.summed_net ?? '0'} kind="money" className="block text-sm font-bold mt-1" />
              <div className="text-[10px] text-slate-400 mt-0.5">الصافي المجمّع</div>
            </div>
          </div>
          <div className="border-t border-slate-100">
            <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-slate-100">
              بنود على مستوى الشخص (الضمان والاستقطاعات الشخصية)
            </div>
            {lines.length === 0
              ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا توجد بنود شخصية لهذه الفترة</div>
              : lines.map((l) => (
                <LineRow key={l.id} line={l} steps={stepsByLine.get(l.id) ?? []} onOverride={setOverrideLine} locked={assembled?.status === 'settled'} leaveTypeNames={leaveTypeNames} />
              ))}
          </div>
        </Card>
      ) : payslipQuery.isError ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل القسيمة">
          {payslipQuery.error.messageAr || payslipQuery.error.messageEn}
        </Callout>
      ) : payslipQuery.isLoading ? (
        <EmptyState icon={<ReceiptText className="w-5 h-5" />} title="جارٍ تحميل القسيمة…" />
      ) : slip ? (
        <SlipCards slip={slip} lines={lines} stepsByLine={stepsByLine} onOverride={setOverrideLine} leaveTypeNames={leaveTypeNames} />
      ) : (
        <EmptyState icon={<ReceiptText className="w-5 h-5" />} title="لا توجد قسيمة لهذا الشخص في هذه الفترة" />
      )}

      {overrideLine && <OverrideModal line={overrideLine} onClose={() => setOverrideLine(null)} />}

      <Modal open={printOpen} onClose={() => setPrintOpen(false)} title="معاينة طباعة قسيمة الراتب" icon={<Printer className="w-4 h-4" />} width="max-w-xl" refId="نسخة معاينة">
        <div className="border-2 border-slate-300 rounded bg-white p-4 shadow-inner">
          <div className="text-center border-b-2 border-slate-800 pb-2 mb-3">
            <div className="text-sm font-bold text-slate-800">شركة تجوال لإدارة الموارد البشرية</div>
            <div className="text-[11px] text-slate-500">قسيمة راتب — {slip?.period_ref}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] mb-3">
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الاسم</span><span className="font-bold">{selectedRef?.name_ar}</span></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الرقم الوظيفي</span><Code>{selectedRef?.master_job_number}</Code></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الفترة</span><Code>{slip?.period_ref}</Code></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">العقد</span><Code>{slip?.employment_contract_id}</Code></div>
          </div>
          <table className="w-full text-[11px] mb-2">
            <thead><tr className="border-b border-slate-400"><th className="text-right py-1">البند</th><th className="text-left py-1">المبلغ (د.أ)</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={`pr-${l.id}`} className="border-b border-slate-100">
                  <td className="py-1">{LINE_TYPE_LABEL[l.line_type]}</td>
                  <td className="py-1 text-left"><Num value={l.amount} kind="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center bg-slate-100 rounded px-2.5 py-2 mt-2">
            <span className="text-xs font-bold">الصافي المستحق</span>
            <Num value={slip?.net ?? '0'} kind="money" tone="total" bold className="text-base" />
          </div>
          <p className="text-[9px] text-slate-400 text-center mt-3">نسخة معاينة داخلية — ليست مستنداً مالياً رسمياً وليست موقّعة</p>
        </div>
      </Modal>
    </Page>
  )
}

/** The loading / error / empty strip above the assembled view. */
function assemblyBanner(
  query: ReturnType<typeof useAssembledPayslip>,
): React.ReactNode {
  if (query.isError) {
    return (
      <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل السلب المجمّع">
        {/* PD-191: a 404 is «does not exist», shown as the server phrased it — never a permission message. */}
        {query.error.messageAr || query.error.messageEn}
      </Callout>
    )
  }
  if (query.isLoading) {
    return <Callout tone="slate" title="جارٍ تحميل السلب المجمّع…">يُقرأ تجميع العقود والقسائم من الخادم.</Callout>
  }
  return null
}
