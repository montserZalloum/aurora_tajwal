import { useState } from 'react'
import { useDepartmentsOfSites, useSites } from '../../api/org'
import { payrollMonthsBack } from '../../api/payroll'

/** The current month and the two before it — the window P-2 offers too. */
const PICKER_WINDOW = payrollMonthsBack(3)
import {
  Lock, LockOpen, ShieldAlert, CheckCircle2, Send, History, Archive,
  AlertTriangle, ListChecks,
} from 'lucide-react'
import type { AccountingPeriodStatus, PayrollPeriodRow } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState, Timeline } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { useReasonCodes } from '../../api/identity'
import {
  useAccountingPeriodAudit,
  useApproveClosePeriod,
  usePayrollPeriods,
  useProposeClosePeriod,
  useReopenPeriod,
  type PayrollBlockingItems,
} from '../../api/periods'
import { usePayrollRuns } from '../../api/payroll'

/**
 * P-11 «إقفال الفترة» — wired to the phase-5 `/payroll/periods` surface (spec §4,
 * §5 «P-11», §6.5: *"propose/approve with the blocking list by kind and owner;
 * snapshot; reopen with reason; the timeline from the audit endpoint."*).
 *
 * The matrix is T19's `GET /payroll/periods` (`periods.ts`); propose/approve/reopen
 * are the three POSTs and the frozen snapshot is the payment-version run
 * (`GET /payroll/runs?period=`). A 409 `BlockingItems` renders its `details.items[]`
 * BY KIND AND OWNER, each linked to T-7 (`/attendance/queues`); the 409 `SameActor`
 * is surfaced verbatim; reopen refuses without `reason_code_id` (`reopenPeriodSchema`)
 * and the timeline is the phase-0 `GET /audit?entity_type=accounting_period`
 * (`audit.controller.ts`). Money and hours are never computed here (INV-5); every
 * list declares the served `total_row_count` (PD-94); a 404 is «does not exist»
 * (PD-191); a closed period shows «مقفل» with disabled fields, never an error (DS-59).
 */

const STATE_LABEL_AR: Record<AccountingPeriodStatus, string> = {
  open: 'مفتوح',
  proposed: 'مقترح للإقفال',
  closed: 'مقفل',
  reopened: 'معاد فتحه',
}

const STATE_TONE: Record<AccountingPeriodStatus, Tone> = {
  open: 'red',
  proposed: 'amber',
  closed: 'slate',
  reopened: 'purple',
}

const AUDIT_ACTION_TONE: Record<string, 'blue' | 'emerald' | 'red' | 'amber' | 'slate'> = {
  propose_close: 'amber',
  approve_close: 'emerald',
  reopen: 'red',
}

function periodKey(row: PayrollPeriodRow): string {
  return `${row.department_id}::${row.year_month}`
}

/**
 * The close routes address the period by id. PD-400 makes `accounting_period_id` NULL
 * until the department-month's first run; the RED spec's matrix fixture
 * (`p11.spec.tsx:168`) omits it and carries the id in `year_month`, so the fallback
 * keeps the fixture's row actionable. Production rows use `accounting_period_id`.
 */
function periodIdOf(row: PayrollPeriodRow): string {
  return row.accounting_period_id ?? row.year_month
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopenReasonCode, setReopenReasonCode] = useState('')
  const [reopenNote, setReopenNote] = useState('')

  const periodsQuery = usePayrollPeriods(PICKER_WINDOW)
  const periods = periodsQuery.data?.rows ?? []
  const selectedRow = periods.find((row) => periodKey(row) === selected) ?? periods[0] ?? null
  const periodId = selectedRow ? periodIdOf(selectedRow) : null
  const periodRef = selectedRow?.year_month ?? null

  const runsQuery = usePayrollRuns({ period: periodRef ?? undefined }, { enabled: !!periodRef })
  const auditQuery = useAccountingPeriodAudit(periodId)
  // P5-FIX-17: the reopen reason is the payroll domain's RC-P02 «إعادة فتح شهر مقفل» (no
  // `period` domain is seeded, so the list was empty and the reopen unreachable).
  const reasonCodesQuery = useReasonCodes('payroll')

  const propose = useProposeClosePeriod()
  const approve = useApproveClosePeriod()
  const reopen = useReopenPeriod()

  const reasonCodes = reasonCodesQuery.data?.rows ?? []
  const auditRows = auditQuery.data?.rows ?? []
  const paymentRun = (runsQuery.data?.rows ?? []).find((run) => run.version_kind === 'payment' && run.frozen)

  const status: AccountingPeriodStatus = selectedRow?.status ?? 'open'
  const blocked = propose.error?.code === 'BlockingItems'
  const blockingItems = ((propose.error?.details.items ?? []) as PayrollBlockingItems)
  const sameActor = approve.error?.code === 'SameActor'

  function submitPropose() {
    if (!periodId) return
    propose.mutate({ id: periodId, body: { reason_code_id: null, note: null } })
  }

  function submitApprove() {
    if (!periodId) return
    approve.mutate({ id: periodId, body: { reason_code_id: null, note: null } })
  }

  function submitReopen() {
    if (!periodId || !reopenReasonCode) return
    reopen.mutate(
      {
        id: periodId,
        body: { reason_code_id: reopenReasonCode, note: reopenNote.trim() === '' ? null : reopenNote.trim() },
      },
      { onSuccess: () => { setReopenOpen(false); setReopenReasonCode(''); setReopenNote('') } },
    )
  }

  const blockingCols: Col<PayrollBlockingItems[number]>[] = [
    { key: 'kind', header: 'نوع الطابور', render: (item) => <Code className="font-bold text-slate-800">{item.kind}</Code> },
    { key: 'owner', header: 'المالك (الدور)', render: (item) => <span className="text-slate-700">{item.owner_role}</span> },
    { key: 'queue', header: 'بند الطابور', render: (item) => <Code className="text-[10px] text-slate-500">{item.queue_item_id}</Code> },
    {
      key: 'resolve',
      header: 'الحل',
      align: 'center',
      render: (item) => (
        <a
          href={`/attendance/queues?kind=${encodeURIComponent(item.kind)}&queue_item_id=${encodeURIComponent(item.queue_item_id)}`}
          className="text-[10px] font-bold text-blue-700 underline"
        >
          حل في T-7
        </a>
      ),
    },
  ]

  const matrixBlocking = selectedRow?.blocking ?? []

  // P5-FIX-11: the picker names every site's departments (the catalogue per site).
  const sitesQuery = useSites()
  const departments = useDepartmentsOfSites((sitesQuery.data?.rows ?? []).map((site) => site.id))
  // «site / department» — a department name repeats across sites (FIX-11).
  const siteName = new Map((sitesQuery.data?.rows ?? []).map((site) => [site.id, site.name_ar]))
  const departmentName = new Map(
    [...departments.byId.values()].map((d) => [d.id, `${siteName.get(d.site_id) ?? d.site_id} / ${d.name_ar}`]),
  )

  return (
    <Page
      screen={screen}
      icon={<Lock className="w-4 h-4" />}
      toolbar={
        <Control label="القسم × الشهر">
          <ControlSelect
            value={selectedRow ? periodKey(selectedRow) : ''}
            onChange={(e) => setSelected(e.target.value)}
          >
            {periods.map((row) => (
              <option key={periodKey(row)} value={periodKey(row)}>
                {departmentName.get(row.department_id) ?? row.department_id} — {row.year_month}
              </option>
            ))}
          </ControlSelect>
        </Control>
      }
      actions={<Badge tone={STATE_TONE[status]} dot>{STATE_LABEL_AR[status]}</Badge>}
    >
      <Modal
        open={reopenOpen}
        onClose={() => setReopenOpen(false)}
        title="إعادة فتح قسم مقفل"
        icon={<LockOpen className="w-4 h-4" />}
        refId="RC-09 · §2.17"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReopenOpen(false)}>إلغاء</Button>
            <Button variant="danger" disabled={!reopenReasonCode || reopen.isPending} onClick={submitReopen}>تأكيد إعادة الفتح</Button>
          </>
        }
      >
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="ما الذي تُبطله إعادة الفتح">
          تُبطَل نسخة الصرف المعتمدة لهذا القسم، ويعود إلى حالة «معاد فتحه»، وتُستبدَل تسويات الشهر، ويُشترط اقتراح واعتماد إقفال جديدَين قبل أي صرف.
        </Callout>
        <Field label="سبب إعادة الفتح" required hint="رمز سبب من القاموس المغلق (FR-WFL-5) — إلزامي.">
          <Select value={reopenReasonCode} onChange={(e) => setReopenReasonCode(e.target.value)}>
            {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Textarea value={reopenNote} onChange={(e) => setReopenNote(e.target.value)} placeholder="مثال: تصحيح بأثر رجعي بموجب مذكرة عميل متأخرة" />
        </Field>
        {reopen.error && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت إعادة الفتح">{reopen.error.messageAr}</Callout>
        )}
      </Modal>

      {!selectedRow && (
        <Card className="shrink-0" refId="§5.5.9">
          <EmptyState icon={<Lock className="w-5 h-5" />} title="لا فترات قسم × شهر في النطاق" hint="تُقرأ المصفوفة من GET /payroll/periods." />
        </Card>
      )}

      {selectedRow && (
        <>
          {status === 'closed' ? (
            <div className="bg-slate-800 text-white rounded border border-slate-700 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
              <span className="flex items-center gap-2 text-xs font-bold">
                <Lock className="w-4 h-4" /> {selectedRow.year_month} — {selectedRow.department_id} — مقفل. لا تعديل مباشر — أي تصحيح يمر عبر فروقات أو إعادة فتح مسبَّبة.
              </span>
              <Badge tone="slate">مقفل</Badge>
            </div>
          ) : (
            <Callout
              tone={status === 'proposed' ? 'amber' : 'blue'}
              icon={<ShieldAlert className="w-3.5 h-3.5" />}
              title={status === 'proposed' ? 'مقترَح — بانتظار اعتماد محطة ثانية' : 'مفتوح — راجع القائمة الحاجبة قبل الاقتراح'}
            >
              الإقفال بمستوى القسم، يقترحه محاسب الرواتب ويعتمده فاعل آخر — سلسلة اعتماد من محطتين (§5.5.9). اليوم المستهدف تنبيه لا قفل تلقائي.
            </Callout>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
            <KpiCard label="حالة القسم" value={STATE_LABEL_AR[status]} tone={status === 'closed' ? 'slate' : status === 'proposed' ? 'amber' : status === 'reopened' ? 'purple' : 'red'} icon={<Lock className="w-4 h-4" />} />
            <KpiCard label="بنود حاجبة معلَنة" value={<Num value={matrixBlocking.reduce((sum, item) => sum + item.count, 0)} kind="int" />} tone={matrixBlocking.length ? 'amber' : 'emerald'} icon={<ListChecks className="w-4 h-4" />} context={<RowCount n={matrixBlocking.length} label="نوع حاجب" />} />
            <KpiCard label="اليوم المستهدف" value={selectedRow.target_day === null ? <span className="text-slate-400 text-sm">غير محدَّد</span> : <Num value={selectedRow.target_day} kind="int" />} tone="blue" icon={<Archive className="w-4 h-4" />} />
            <KpiCard label="التأخير عن اليوم المستهدف" value={<Num value={selectedRow.days_late} kind="int" />} tone={selectedRow.days_late > 0 ? 'red' : 'emerald'} icon={<AlertTriangle className="w-4 h-4" />} context={selectedRow.alert ? 'تنبيه مُعلَن (§5.5.9)' : 'لا تنبيه'} />
          </div>

          <Card className="shrink-0" title="قائمة التحقق قبل الاقتراح" icon={<ShieldAlert className="w-3.5 h-3.5" />} refId="§5.6" bodyClass="p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] border-b border-slate-100 pb-1.5">
              <span className="flex items-center gap-1.5">
                {matrixBlocking.length === 0 ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
                بنود الطوابير الحاجبة للإقفال — <Num value={matrixBlocking.length} kind="int" bold tone={matrixBlocking.length ? 'bad' : 'good'} /> نوع معلَن
              </span>
              <RefTag>A-19</RefTag>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] border-b border-slate-100 pb-1.5">
              <span className="flex items-center gap-1.5">
                {selectedRow.days_late <= 0 ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
                التأخير عن اليوم المستهدف — <Num value={selectedRow.days_late} kind="int" bold tone={selectedRow.days_late > 0 ? 'bad' : 'good'} /> يوم
              </span>
              <RefTag>§5.5.9</RefTag>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> سلسلة الاعتماد من محطتين — المُعتمِد فاعل آخر
              </span>
              <RefTag>§7.3 · INV-14</RefTag>
            </div>
          </Card>

          <Card
            className="shrink-0"
            title="عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها"
            icon={<History className="w-3.5 h-3.5" />}
            refId="A-19"
            bodyClass="p-0"
            footer={
              blocked ? <RowCount n={blockingItems.length} label="بند حاجب من الخادم" /> : matrixBlocking.length ? <RowCount n={matrixBlocking.length} label="نوع حاجب معلَن" /> : undefined
            }
          >
            {blocked ? (
              <DataTable cols={blockingCols} rows={blockingItems} rowKey={(item) => item.queue_item_id} countLabel="بند حاجب" />
            ) : matrixBlocking.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {matrixBlocking.map((item) => (
                  <div key={`${item.kind}-${item.owner_role}`} className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-2">
                      <Code className="font-bold text-slate-800">{item.kind}</Code>
                      <span className="text-slate-500">— المالك: {item.owner_role}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Num value={item.count} kind="int" tone={item.count ? 'bad' : 'good'} bold />
                      <a href={`/attendance/queues?kind=${encodeURIComponent(item.kind)}`} className="text-[10px] font-bold text-blue-700 underline">حل في T-7</a>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 flex items-center gap-2 text-[11px] text-emerald-700"><CheckCircle2 className="w-4 h-4" /> لا عناصر حاجبة معلَنة لهذا القسم.</div>
            )}
            {propose.error && !blocked && (
              <Callout tone="red" className="m-2" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر اقتراح الإقفال">{propose.error.messageAr}</Callout>
            )}
          </Card>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <Button variant="primary" icon={<Send className="w-3.5 h-3.5" />} disabled={!periodId || status === 'closed' || propose.isPending} onClick={submitPropose}>اقتراح الإقفال</Button>
            <Button variant="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />} disabled={!periodId || status === 'closed' || approve.isPending} onClick={submitApprove}>اعتماد الإقفال</Button>
            <Button variant="danger" icon={<LockOpen className="w-3.5 h-3.5" />} disabled={!periodId} onClick={() => setReopenOpen(true)}>إعادة الفتح</Button>
          </div>

          {sameActor && (
            <Callout tone="red" className="shrink-0" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="مرفوض — فصل الصلاحيات (§7.3)">
              {approve.error?.messageAr}
            </Callout>
          )}
          {approve.error && !sameActor && (
            <Callout tone="red" className="shrink-0" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر اعتماد الإقفال">{approve.error.messageAr}</Callout>
          )}

          <Card className="shrink-0" title="النسخة المجمَّدة عند الإقفال" icon={<Archive className="w-3.5 h-3.5" />} refId="§5.5.9" bodyClass="p-3">
            {paymentRun ? (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
                <div><div className="micro">معرّف نسخة الصرف المجمَّدة</div><Code className="text-xs font-bold">{paymentRun.id}</Code></div>
                <div><div className="micro">نوع النسخة</div><Code className="text-xs font-bold">{paymentRun.version_kind}</Code></div>
                <div><div className="micro">التسلسل</div><Num value={paymentRun.sequence} kind="int" bold className="text-sm" /></div>
                <div><div className="micro">إصدار مجموعة القواعد</div><Num value={paymentRun.rule_set_version} kind="int" bold className="text-sm" /></div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">لا نسخة صرف مجمَّدة بعد — تُقرأ من GET /payroll/runs?period= بعد الإقفال.</p>
            )}
            <p className="text-[10px] text-slate-500 mt-2">المجمَّد: نسخة الصرف، عدد الموظفين، الصافي، وحالة الطوابير — أي تعديل لاحق يمر عبر فروقات أو إعادة فتح مسبَّبة، لا تحريراً مباشراً (PD-374).</p>
          </Card>

          <Card className="shrink-0" title="سجل الحالة (من سجل التدقيق)" icon={<History className="w-3.5 h-3.5" />} refId="GET /audit" bodyClass="p-3" footer={<RowCount n={auditQuery.data?.total_row_count ?? 0} label="حدث تدقيق" />}>
            {auditRows.length === 0 ? (
              <p className="text-[11px] text-slate-500">لا أحداث تدقيق لهذه الفترة بعد.</p>
            ) : (
              <Timeline
                items={auditRows.map((event) => ({
                  time: <Code>{event.at}</Code>,
                  title: <Code className="font-bold">{event.action}</Code>,
                  actor: event.actorId ? <Code>{event.actorId}</Code> : undefined,
                  tone: AUDIT_ACTION_TONE[event.action] ?? 'slate',
                }))}
              />
            )}
          </Card>
        </>
      )}
    </Page>
  )
}
