import { useState } from 'react'
import {
  ArrowRightLeft, Scale, CircleCheck, CircleX, Search, X, PlusCircle, Repeat,
  MoveRight, Ban, CalendarClock, AlertTriangle,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import { Modal, Drawer } from '../../ui/Modal'
import { Field, Input, Textarea } from '../../ui/Field'
import {
  Hours,
  PAYSLIP_LINE_SOURCE_STATUS_LABEL_AR,
  TRANSFER_KIND_LABEL_AR,
  TRANSFER_STATUS_LABEL_AR,
  type InternalTransferPreviewResponse,
  type InternalTransferRow,
  type TransferKind,
} from '@tajwal/contracts'
import { usePayslip } from '../../api/payroll'
import {
  useApplyInternalTransfer,
  useCreateInternalTransfer,
  useInternalTransfers,
  usePreviewInternalTransfer,
  useVoidInternalTransfer,
} from '../../api/transfers'
import { fmtDateTime } from '../../lib/format'
import { reasonGiven, REASON_MIN_LENGTH } from '../../lib/reason-text'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { PAYSLIP_LINE_TYPE_AR } from './P04/vocab'

/**
 * P-13 «التحويلات الداخلية» — wired to the phase-5 `/internal-transfers` surface
 * (spec §4/§5 P-13; IR-8, BR-18, PD-398). A «نقل»/«على راتبه» is an explicit MOVE:
 * `POST /internal-transfers/preview` shows BOTH slips' served deltas, `POST
 * /internal-transfers` drafts it, `…/apply` moves it, `…/void` reverses it with a
 * reason. The source keeps its `transferred` line at zero payable and the target
 * receives `transfer_in`. The approved layout is kept; only the data source and
 * actions changed (PD-6).
 */

type UiKind = 'نقل' | 'على راتبه'

const UI_TO_WIRE: Record<UiKind, TransferKind> = {
  'نقل': 'نقل_department_hours',
  'على راتبه': 'على_راتبه_cycle_to_monthly',
}
const KIND_TONE: Record<TransferKind, 'purple' | 'cyan'> = {
  نقل_department_hours: 'purple',
  على_راتبه_cycle_to_monthly: 'cyan',
}
const STATUS_TONE: Record<InternalTransferRow['status'], 'slate' | 'emerald' | 'red'> = {
  draft: 'slate',
  applied: 'emerald',
  void: 'red',
}

/** Decimal hours → whole seconds through the contracts' own exact parser (INV-5). */
function secondsFromHours(hours: string): number | undefined {
  if (!hours.trim()) return undefined
  try {
    return Hours.fromDecimalHours(hours).seconds
  } catch {
    return undefined
  }
}

/** Seconds → the displayed decimal hours, never `seconds / 3600` (INV-5). */
function hoursDisplay(seconds: number | null): string {
  if (seconds === null) return '—'
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()

  const [kindFilter, setKindFilter] = useState<'all' | UiKind>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const hasLocalFilter = kindFilter !== 'all' || search.trim() !== ''
  const listQuery = useInternalTransfers({
    page: hasLocalFilter ? 1 : page,
    limit: hasLocalFilter ? 500 : limit,
  })
  const rows = listQuery.data?.rows ?? []

  const [newOpen, setNewOpen] = useState(false)
  const [kind, setKind] = useState<UiKind>('نقل')
  const [srcPayslipId, setSrcPayslipId] = useState('')
  const [tgtPayslipId, setTgtPayslipId] = useState('')
  const [hours, setHours] = useState('8')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<InternalTransferPreviewResponse | null>(null)

  const [voidTarget, setVoidTarget] = useState<InternalTransferRow | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [applied, setApplied] = useState<InternalTransferRow | null>(null)

  const previewMutation = usePreviewInternalTransfer()
  const createMutation = useCreateInternalTransfer()
  const applyMutation = useApplyInternalTransfer()
  const voidMutation = useVoidInternalTransfer()

  const sourceSlip = usePayslip(applied?.source_payslip_id ?? null)
  const targetSlip = usePayslip(applied?.target_payslip_id ?? null)

  const needle = search.trim().toLocaleLowerCase()
  const filtered = rows.filter((row) => {
    const matchesKind = kindFilter === 'all' || row.kind === UI_TO_WIRE[kindFilter]
    if (!matchesKind || !needle) return matchesKind
    return [row.person_id, row.source_payslip_id, row.target_payslip_id, row.reason]
      .filter((value): value is string => value !== null)
      .some((value) => value.toLocaleLowerCase().includes(needle))
  })
  const totalRowCount = hasLocalFilter ? filtered.length : listQuery.data?.total_row_count ?? 0

  const selected = filtered.find((r) => r.id === selectedId) ?? null

  function formBody() {
    return {
      kind: UI_TO_WIRE[kind],
      from_ref: { payslip_id: srcPayslipId },
      to_ref: { payslip_id: tgtPayslipId },
      hours_seconds: secondsFromHours(hours),
      source_attendance_record_ids: [] as string[],
      reason: reason.trim(),
    }
  }

  function submitPreviewAndCreate() {
    const body = formBody()
    previewMutation.mutate(body, {
      onSuccess: (reply) => {
        setPreview(reply)
        createMutation.mutate(body, {
          onSuccess: (created) => {
            setApplied(null)
            setNewOpen(false)
            setSelectedId(created.transfer.id)
          },
        })
      },
    })
  }

  function submitVoid() {
    if (!voidTarget || !reasonGiven(voidReason)) return
    voidMutation.mutate(
      { id: voidTarget.id, body: { reason: voidReason.trim() } },
      {
        onSuccess: () => {
          setVoidTarget(null)
          setVoidReason('')
        },
      },
    )
  }

  const actionError = createMutation.error ?? applyMutation.error ?? voidMutation.error
  const bothDeltasBalanced = preview
    ? preview.source_delta.replace('-', '') === preview.target_delta.replace('-', '')
    : true

  const cols: Col<InternalTransferRow>[] = [
    {
      key: 'kind',
      header: 'النوع',
      render: (r) => (
        <Badge tone={KIND_TONE[r.kind]}>
          {r.kind === 'نقل_department_hours' ? <Repeat className="w-3 h-3" /> : <MoveRight className="w-3 h-3" />}
          {TRANSFER_KIND_LABEL_AR[r.kind]}
        </Badge>
      ),
    },
    {
      key: 'person',
      header: 'الشخص',
      sticky: true,
      render: (r) => (
        <button onClick={() => setSelectedId(r.id)} className="text-right hover:text-blue-700">
          <span className="block text-[11px] font-semibold text-slate-700">{r.person_name_ar ?? '—'}</span>
          {r.master_job_number && <Code className="text-[10px] text-slate-500">{r.master_job_number}</Code>}
        </button>
      ),
    },
    {
      key: 'source',
      header: 'المصدر',
      render: (r) => <span className="text-[10px]">{[r.source_payslip_person_name_ar, r.source_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة المصدر'}</span>,
    },
    {
      key: 'target',
      header: 'الهدف',
      render: (r) => <span className="text-[10px]">{[r.target_payslip_person_name_ar, r.target_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة الهدف'}</span>,
    },
    {
      key: 'hours',
      header: 'الساعات',
      numeric: true,
      render: (r) => <Num value={hoursDisplay(r.hours_seconds)} />
    },
    {
      key: 'amount',
      header: 'المبلغ',
      numeric: true,
      render: (r) => (r.amount ? <Num value={r.amount} kind="money" /> : <span className="text-slate-400">—</span>),
    },
    { key: 'by', header: 'من قرّر', render: (r) => <span className="text-[10px]">{r.decided_by_display_name ?? '—'}</span> },
    { key: 'date', header: 'التاريخ', render: (r) => <Code className="text-[10px]">{fmtDateTime(r.decided_at)}</Code> },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={STATUS_TONE[r.status]}>{TRANSFER_STATUS_LABEL_AR[r.status]}</Badge> },
    {
      key: 'actions',
      header: 'إجراءات',
      render: (r) => (
        // While a dialog is open its own controls are the only ones on offer, so a
        // second click cannot land on a row's action behind the overlay.
        <span className="flex items-center gap-1.5">
          {!newOpen && !voidTarget && r.status === 'draft' && (
            <Button
              variant="secondary"
              disabled={applyMutation.isPending}
              onClick={() => applyMutation.mutate(r.id, { onSuccess: (reply) => setApplied(reply.transfer) })}
            >
              تطبيق
            </Button>
          )}
          {!newOpen && !voidTarget && r.status !== 'void' && (
            <Button variant="ghost" onClick={() => { setVoidTarget(r); setVoidReason('') }}>إلغاء</Button>
          )}
        </span>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<ArrowRightLeft className="w-4 h-4" />}
      toolbar={
        <>
          <Control label={<Search className="w-3 h-3" />}>
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); resetPage() }}
              placeholder="بحث بالشخص أو القسيمة"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 w-40"
            />
            {search && <button onClick={() => setSearch('')}><X className="w-3 h-3 text-slate-400" /></button>}
          </Control>
          <Segmented
            value={kindFilter}
            onChange={(value) => { setKindFilter(value); resetPage() }}
            options={[{ value: 'all', label: 'الكل' }, { value: 'نقل', label: 'نقل' }, { value: 'على راتبه', label: 'على راتبه' }]}
          />
          <Control label={<CalendarClock className="w-3 h-3" />}>
            <ControlSelect value="all" onChange={() => undefined}>
              <option value="all">كل الفترات</option>
            </ControlSelect>
          </Control>
        </>
      }
      actions={
        !newOpen && (
          <Button variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} onClick={() => { setPreview(null); setNewOpen(true) }}>
            تحويل جديد
          </Button>
        )
      }
    >
      {actionError && (
        <Callout tone="red" className="shrink-0" title="تعذّر تنفيذ الحركة" icon={<AlertTriangle className="w-4 h-4" />}>
          {actionError.messageAr}
        </Callout>
      )}

      <Callout className="shrink-0" tone="amber" icon={<Ban className="w-4 h-4" />} title="لم تكن هذه حركات — كانت مسحاً" right={<RefTag>IR-8 · BR-18</RefTag>}>
        سابقاً، «نقل» و«على راتبه» كانا يُنفَّذان بمسح السعر اليومي يدوياً داخل نفس الصف — فيختفي الأثر ويصبح الرقم النهائي إجمالاً واحداً بلا مصدر.
        هنا كل حركة <b>حركة نقل صريحة</b>: المصدر يبقى ظاهراً بمقابل صفري («منقول»)، والهدف يستقبل بنداً مصنَّفاً، والاثنان مرتبطان — فلا يمكن لكاشف الازدواج (PRD-INV-4) أن يخلط حركة مشروعة بدفعة مزدوجة، ولا العكس.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="card p-2.5"><div className="micro">إجمالي الحركات</div><Num value={totalRowCount} kind="int" className="block text-2xl font-bold mt-0.5" /><RowCount n={totalRowCount} label="حركة بالسجل" className="block mt-0.5" /></div>
        <div className="card p-2.5"><div className="micro">نقل (بين أقسام)</div><Num value={listQuery.data?.totals?.by_kind?.['نقل_department_hours'] ?? 0} kind="int" className="block text-2xl font-bold mt-0.5 text-purple-600" /></div>
        <div className="card p-2.5"><div className="micro">على راتبه (دورة ← شهري)</div><Num value={listQuery.data?.totals?.by_kind?.['على_راتبه_cycle_to_monthly'] ?? 0} kind="int" className="block text-2xl font-bold mt-0.5 text-cyan-600" /></div>
        <div className="card p-2.5"><div className="micro">مطبّقة</div><Num value={listQuery.data?.totals?.by_status?.applied ?? 0} kind="int" className="block text-2xl font-bold mt-0.5 text-emerald-600" /></div>
      </div>

      <Card
        title="سجل التحويلات الداخلية"
        icon={<ArrowRightLeft className="w-3.5 h-3.5" />}
        refId="§3.2.6"
        dense
        bodyClass="p-0"
        className="flex-1 min-h-0"
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={totalRowCount} label="حركة" />
            <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </div>
        )}
      >
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(t) => t.id}
          selectedKey={selectedId ?? undefined}
          onRowClick={(t) => setSelectedId(t.id)}
          rowTone={(t) => (t.status === 'void' ? 'muted' : t.status === 'draft' ? 'warn' : undefined)}
          totals={listQuery.data?.totals}
          totalRowCount={totalRowCount}
        />
      </Card>

      {applied && (
        <Card title="أثر آخر حركة مطبّقة" icon={<MoveRight className="w-3.5 h-3.5" />} refId="§2.15 · PD-398" dense bodyClass="p-0">
          <div className="grid grid-cols-2 divide-x divide-slate-100">
            <div className="p-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold text-slate-700">المصدر — {[applied.source_payslip_person_name_ar, applied.source_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة المصدر'}</span>
                <Badge tone="red">{PAYSLIP_LINE_SOURCE_STATUS_LABEL_AR.transferred} · بمقابل صفري</Badge>
              </div>
              {(sourceSlip.data?.lines ?? []).map((line) => (
                <div key={line.id} className="flex items-center justify-between text-[11px] border-b border-slate-50 py-1">
                  <span className="flex items-center gap-1.5"><span>{PAYSLIP_LINE_TYPE_AR[line.line_type]}</span>{line.source_status && <Badge tone="slate">{PAYSLIP_LINE_SOURCE_STATUS_LABEL_AR[line.source_status]}</Badge>}</span>
                  <span className="flex items-center gap-1.5">
                    <Num value={line.amount} kind="money" />
                    <Badge tone={line.payable ? 'emerald' : 'red'}>{line.payable ? 'قابل للصرف' : 'غير قابل للصرف'}</Badge>
                  </span>
                </div>
              ))}
              {!sourceSlip.data && <span className="text-[11px] text-slate-400">تُقرأ قسيمة المصدر…</span>}
            </div>
            <div className="p-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold text-slate-700">الهدف — {[applied.target_payslip_person_name_ar, applied.target_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة الهدف'}</span>
                <Badge tone="emerald">يستقبل بنداً مصنَّفاً</Badge>
              </div>
              {(targetSlip.data?.lines ?? []).map((line) => (
                <div key={line.id} className="flex items-center justify-between text-[11px] border-b border-slate-50 py-1">
                  <span className="flex items-center gap-1.5"><span>{PAYSLIP_LINE_TYPE_AR[line.line_type]}</span></span>
                  <span className="flex items-center gap-1.5">
                    <Num value={line.amount} kind="money" />
                    <Badge tone={line.payable ? 'emerald' : 'red'}>{line.payable ? 'قابل للصرف' : 'غير قابل للصرف'}</Badge>
                  </span>
                </div>
              ))}
              {!targetSlip.data && <span className="text-[11px] text-slate-400">تُقرأ قسيمة الهدف…</span>}
            </div>
          </div>
        </Card>
      )}

      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="تحويل داخلي جديد"
        icon={<ArrowRightLeft className="w-4 h-4" />}
        refId="IR-8 · BR-18"
        width="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNewOpen(false)}>رجوع</Button>
            <Button variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} onClick={submitPreviewAndCreate}>
              معاينة وإنشاء الحركة
            </Button>
          </>
        }
      >
        <Field label="نوع الحركة" required>
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: 'نقل', label: 'نقل — ساعات بين أقسام' },
              { value: 'على راتبه', label: 'على راتبه — دورة إلى الراتب الشهري' },
            ]}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="قسيمة المصدر" required><Input numeric value={srcPayslipId} onChange={(e) => setSrcPayslipId(e.target.value)} placeholder="مرجع القسيمة" /></Field>
          <Field label="قسيمة الهدف" required><Input numeric value={tgtPayslipId} onChange={(e) => setTgtPayslipId(e.target.value)} placeholder="مرجع القسيمة" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="عدد الساعات" required hint="تنتقل كعدد ثوانٍ صحيح على السلك (INV-5)">
            <Input type="number" numeric min={0} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
          <Field label="السبب" required hint="حركة صريحة، لا مسح رقم — تُسجَّل بسبب موثَّق دائماً">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب الحركة…" />
          </Field>
        </div>

        {preview && (
          <div className="rounded border border-slate-200 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5"><Scale className="w-3.5 h-3.5" /> أثر الحركة على الطرفين (من الخادم)</span>
              {bothDeltasBalanced ? <CircleCheck className="w-4 h-4 text-emerald-600" /> : <CircleX className="w-4 h-4 text-red-600" />}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded border border-red-200 bg-red-50/60 p-2">
                <div className="micro">المصدر — الفرق</div>
                <Num value={preview.source_delta} kind="money" tone="bad" bold className="block text-sm mt-0.5" />
                {preview.source_lines.map((line, i) => (
                  <div key={i} className="flex items-center justify-between text-[10px] mt-1"><span>{PAYSLIP_LINE_TYPE_AR[line.line_type]}</span><span className="num">{hoursDisplay(line.hours_seconds)} س</span></div>
                ))}
              </div>
              <div className="rounded border border-emerald-200 bg-emerald-50/60 p-2">
                <div className="micro">الهدف — الفرق</div>
                <Num value={preview.target_delta} kind="money" tone="good" bold className="block text-sm mt-0.5" />
                {preview.target_lines.map((line, i) => (
                  <div key={i} className="flex items-center justify-between text-[10px] mt-1"><span>{PAYSLIP_LINE_TYPE_AR[line.line_type]}</span><span className="num">{hoursDisplay(line.hours_seconds)} س</span></div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        title="إلغاء الحركة"
        icon={<Ban className="w-4 h-4" />}
        refId="PD-398"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVoidTarget(null)}>رجوع</Button>
            <Button variant="danger" onClick={submitVoid} disabled={voidMutation.isPending || !reasonGiven(voidReason)}>
              تأكيد الإلغاء
            </Button>
          </>
        }
      >
        <p className="text-[11px] text-slate-500">إلغاء الحركة يعكس بندي الطرفين؛ لذلك يلزم سبب موثَّق — يُرسَل كـ <Code>{'{ reason }'}</Code> وحده.</p>
        <Field
          label="سبب الإلغاء"
          required
          hint={`ثلاثة أحرف على الأقل بعد المسح (${REASON_MIN_LENGTH}).`}
          error={voidReason.trim() !== '' && !reasonGiven(voidReason) ? 'السبب مطلوب — ثلاثة أحرف على الأقل بعد المسح.' : undefined}
        >
          <Textarea value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="سبب الإلغاء…" />
        </Field>
      </Modal>

      <Drawer open={!!selected} onClose={() => setSelectedId(null)} title={selected ? `${TRANSFER_KIND_LABEL_AR[selected.kind]} · ${selected.person_name_ar ?? 'الشخص المحدد'} · ${fmtDateTime(selected.decided_at)}` : ''} icon={<ArrowRightLeft className="w-4 h-4" />}>
        {selected && (
          <>
            <div className="flex items-center gap-2">
              <Badge tone={KIND_TONE[selected.kind]}>{TRANSFER_KIND_LABEL_AR[selected.kind]}</Badge>
              <Badge tone={STATUS_TONE[selected.status]}>{TRANSFER_STATUS_LABEL_AR[selected.status]}</Badge>
              <span className="text-[10px]">{selected.person_name_ar ?? 'الشخص المحدد'}</span>
            </div>
            <Card title="أثر الحركة على الطرفين" dense bodyClass="p-2.5">
              <div className="grid grid-cols-2 gap-2 items-center text-[11px]">
                <div className="rounded border border-red-200 bg-red-50/60 p-2">
                  <div className="micro mb-1">المصدر</div>
                  <span className="block">{[selected.source_payslip_person_name_ar, selected.source_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة المصدر'}</span>
                  <div className="mt-1 flex items-center justify-between"><span>الساعات</span><Num value={hoursDisplay(selected.hours_seconds)} /></div>
                </div>
                <div className="rounded border border-emerald-200 bg-emerald-50/60 p-2">
                  <div className="micro mb-1">الهدف</div>
                  <span className="block">{[selected.target_payslip_person_name_ar, selected.target_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة الهدف'}</span>
                  <div className="mt-1 flex items-center justify-between"><span>الساعات</span><Num value={hoursDisplay(selected.hours_seconds)} /></div>
                </div>
              </div>
            </Card>
            <Card title="القرار والسبب" dense bodyClass="p-2.5 space-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-slate-500">من قرّر</span><span>{selected.decided_by_display_name ?? '—'}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">التاريخ</span><Code>{fmtDateTime(selected.decided_at)}</Code></div>
              <p className="text-[11px] text-slate-600 pt-1 border-t border-slate-100">{selected.reason}</p>
              {selected.void_reason && <p className="text-[11px] text-red-700 pt-1 border-t border-slate-100">{selected.void_reason}</p>}
            </Card>
          </>
        )}
      </Drawer>

      {preview && !newOpen && (
        <Card title="معاينة آخر حركة" icon={<Scale className="w-3.5 h-3.5" />} dense bodyClass="p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded border border-red-200 bg-red-50/60 p-2"><div className="micro">المصدر</div><Num value={preview.source_delta} kind="money" tone="bad" bold /></div>
            <div className="rounded border border-emerald-200 bg-emerald-50/60 p-2"><div className="micro">الهدف</div><Num value={preview.target_delta} kind="money" tone="good" bold /></div>
          </div>
        </Card>
      )}
    </Page>
  )
}
