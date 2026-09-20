import { useState } from 'react'
import { FileMinus2, Plus, ShieldAlert, ShieldCheck, GitCompareArrows, ListChecks } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select, Input, ReadOnly } from '../../ui/Field'
import { BILLING_LINES, INVOICES, type BillingLine, CLIENTS, REASON_CODES, USERS, seeded } from '@tajwal/seed-data'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

const ELIGIBLE_INVOICES = INVOICES.filter((inv) => inv.status !== 'مسوّدة')
const BILLING_REASONS = REASON_CODES.filter((r) => r.applies === 'فوترة' || r.applies === 'تسوية')
const PREPARER = USERS.find((u) => u.id === 'U-140')!.name
const APPROVER_POOL = USERS.filter((u) => u.id !== 'U-140' && u.status === 'نشط')
const clientName = (id: string) => CLIENTS.find((c) => c.id === id)?.name ?? 'عميل غير معروف'
const reasonOf = (code: string) => REASON_CODES.find((r) => r.code === code)!
const invoiceOf = (id: string) => INVOICES.find((inv) => inv.id === id)
const invoiceSummary = (invoice: (typeof INVOICES)[number]) => `${clientName(invoice.clientId)} · ${invoice.period}`
const linesOfClient = (clientId: string) => BILLING_LINES.filter((r) => r.clientId === clientId)

type CNStatus = 'بانتظار الاعتماد الثاني' | 'معتمدة'
type CreditNote = { id: string; sourceInvoiceId: string; sourceLineId: string | null; clientId: string; amount: number; reasonCode: string; preparedBy: string; secondApprover: string; status: CNStatus; createdAt: string }

function seedCreditNotes(): CreditNote[] {
  return ELIGIBLE_INVOICES.filter((_, i) => i % 2 === 0).slice(0, 8).map((inv, i) => {
    const rnd = seeded(i * 29 + 11)
    const lines = linesOfClient(inv.clientId)
    const line = lines[Math.floor(rnd() * lines.length)]
    const reason = BILLING_REASONS[i % BILLING_REASONS.length]
    const approver = APPROVER_POOL[i % APPROVER_POOL.length]
    return {
      id: `CN-2026-${String(100 + i)}`, sourceInvoiceId: inv.id, sourceLineId: line?.id ?? null, clientId: inv.clientId,
      amount: -+(40 + rnd() * 520).toFixed(3), reasonCode: reason.code, preparedBy: PREPARER, secondApprover: approver.name,
      status: (i === 2 || i === 5 ? 'بانتظار الاعتماد الثاني' : 'معتمدة') as CNStatus, createdAt: `2026-08-${String(10 + i).padStart(2, '0')}`,
    }
  })
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [notes, setNotes] = useState<CreditNote[]>(seedCreditNotes)
  const [client, setClient] = useState('الكل')
  const [reason, setReason] = useState('الكل')
  const [status, setStatus] = useState('الكل')
  const [selected, setSelected] = useState<string | undefined>(notes[0]?.id)

  const [wizardOpen, setWizardOpen] = useState(false)
  const [wInvoiceId, setWInvoiceId] = useState('')
  const [wLineId, setWLineId] = useState('')
  const [wAmount, setWAmount] = useState(0)
  const [wReason, setWReason] = useState(BILLING_REASONS[0].code)
  const [wApprover, setWApprover] = useState('')

  const filtered = notes.filter((n) => (client === 'الكل' || n.clientId === client) && (reason === 'الكل' || n.reasonCode === reason) && (status === 'الكل' || n.status === status))
  const selectedNote = notes.find((n) => n.id === selected)
  // PRD-INV-9 — tiles follow the filters and declare the row count behind them.
  const filtersActive = client !== 'الكل' || reason !== 'الكل' || status !== 'الكل'
  const pendingCount = filtered.filter((n) => n.status === 'بانتظار الاعتماد الثاني').length
  const netAdjustment = filtered.reduce((s, n) => s + n.amount, 0)

  const wInvoice = invoiceOf(wInvoiceId)
  const wCandidateLines = wInvoice ? linesOfClient(wInvoice.clientId) : []
  const wLine = wCandidateLines.find((l) => l.id === wLineId)
  const canSubmit = !!wInvoice && !!wLine && wAmount !== 0 && !!wReason && !!wApprover

  const openWizard = () => { setWInvoiceId(''); setWLineId(''); setWAmount(0); setWReason(BILLING_REASONS[0].code); setWApprover(''); setWizardOpen(true) }
  const submitWizard = () => {
    if (!canSubmit || !wInvoice) return
    const id = `CN-2026-${String(100 + notes.length)}`
    setNotes((ns) => [{ id, sourceInvoiceId: wInvoice.id, sourceLineId: wLineId, clientId: wInvoice.clientId, amount: wAmount, reasonCode: wReason, preparedBy: PREPARER, secondApprover: wApprover, status: 'بانتظار الاعتماد الثاني', createdAt: '2026-08-26' }, ...ns])
    setSelected(id)
    setWizardOpen(false)
  }
  const approve = (id: string) => setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, status: 'معتمدة' } : n)))

  const cols: Col<CreditNote>[] = [
    { key: 'id', header: 'الإشعار الدائن', sticky: true, render: (n) => { const invoice = invoiceOf(n.sourceInvoiceId); return <span>{invoice ? invoiceSummary(invoice) : 'إشعار دائن'} <Code className="font-bold">{n.id}</Code></span> } },
    { key: 'inv', header: 'الفاتورة المصدر', render: (n) => { const invoice = invoiceOf(n.sourceInvoiceId); return invoice ? <span>{invoiceSummary(invoice)} <Code className="text-slate-500">{invoice.id}</Code></span> : 'فاتورة غير متاحة' } },
    { key: 'client', header: 'العميل', render: (n) => clientName(n.clientId) },
    { key: 'reason', header: 'رمز السبب', render: (n) => <Badge tone="purple">{reasonOf(n.reasonCode).code} — {reasonOf(n.reasonCode).label}</Badge> },
    { key: 'amount', header: 'مبلغ التعديل', numeric: true, render: (n) => <Num value={n.amount} kind="money" bold />, total: (rows) => <Num value={rows.reduce((s, n) => s + n.amount, 0)} kind="money" tone="total" bold /> },
    { key: 'approver', header: 'المعتمد الثاني', render: (n) => <span className="flex items-center gap-1"><ShieldCheck className="w-3 h-3 text-slate-400" />{n.secondApprover}</span> },
    { key: 'status', header: 'الحالة', render: (n) => <Badge tone={n.status === 'معتمدة' ? 'emerald' : 'amber'} dot>{n.status}</Badge> },
    { key: 'date', header: 'التاريخ', render: (n) => <Code className="text-slate-400">{fmtDate(n.createdAt)}</Code> },
    { key: 'act', header: '', align: 'center', render: (n) => n.status === 'بانتظار الاعتماد الثاني' && <Button variant="success" onClick={(e) => { e.stopPropagation(); approve(n.id) }} className="!px-2 !py-1">اعتماد</Button> },
  ]

  const lineCols: Col<BillingLine>[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <span>{r.name} <Code className="text-[10px] text-slate-400">{r.jobNo}</Code></span> },
    { key: 'title', header: 'المسمى', render: (r) => r.billingTitle },
    { key: 'hc', header: 'صنف الساعة', render: (r) => r.hourClass },
    { key: 'period', header: 'الفترة', render: (r) => r.period },
    { key: 'revenue', header: 'الإيراد الأصلي', numeric: true, render: (r) => <Num value={r.revenue} kind="money" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileMinus2 className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="العميل"><ControlSelect value={client} onChange={(e) => setClient(e.target.value)}><option>الكل</option>{CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</ControlSelect></Control>
          <Control label="رمز السبب"><ControlSelect value={reason} onChange={(e) => setReason(e.target.value)}><option>الكل</option>{BILLING_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</ControlSelect></Control>
          <Control label="الحالة"><ControlSelect value={status} onChange={(e) => setStatus(e.target.value)}><option>الكل</option><option>بانتظار الاعتماد الثاني</option><option>معتمدة</option></ControlSelect></Control>
        </>
      }
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openWizard}>إشعار دائن جديد</Button>}
    >
      <Callout className="shrink-0" tone="red" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="لا تعديل مباشر على فاتورة صادرة" right={<RefTag>PRD-INV-19 · §5.7.1a</RefTag>}>
        بمجرد صدور الفاتورة تصبح بنودها ثابتة نهائياً. أي تصحيح — خطأ إدخال، فرق شهر سابق، قرار عميل — يُبنى كسطر تعديل جديد على إشعار دائن مستقل، ولا يُعتمد إلا بموافقة شخص ثانٍ غير مُعِد القيد.
      </Callout>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard
          label="إشعارات دائنة" value={<Num value={filtered.length} kind="int" />} tone="purple"
          context={filtersActive ? <span>من أصل <Num value={notes.length} kind="int" bold className="text-[10px]" /> إشعاراً</span> : 'كل الإشعارات — بلا مرشّحات'}
        />
        <KpiCard label="بانتظار الاعتماد الثاني" value={<Num value={pendingCount} kind="int" tone={pendingCount ? 'bad' : 'plain'} />} tone="amber" context={<RowCount n={filtered.length} label="إشعار" />} />
        <KpiCard label="صافي قيمة التعديلات" value={<Num value={netAdjustment} kind="money" tone="bad" />} tone="red" context={<RowCount n={filtered.length} label="إشعار" />} />
        <KpiCard label="فواتير مؤهَّلة للتصحيح" value={<Num value={ELIGIBLE_INVOICES.length} kind="int" />} tone="blue" context="صادرة أو مسدَّدة فقط" />
      </div>

      <Card className="shrink-0" title="الإشعارات الدائنة" icon={<FileMinus2 className="w-3.5 h-3.5" />} refId="PRD-INV-19" dense footer={<RowCount n={filtered.length} label="إشعار" />}>
        <DataTable cols={cols} rows={filtered} rowKey={(n) => n.id} footer countLabel="إشعار" onRowClick={(n) => setSelected(n.id)} selectedKey={selected} />
      </Card>

      {selectedNote ? (
        <div className="grid grid-cols-3 gap-3">
          <Card title="الفاتورة الأصلية" icon={<FileMinus2 className="w-3.5 h-3.5" />} dense bodyClass="p-3 space-y-1.5">
            {(() => { const inv = invoiceOf(selectedNote.sourceInvoiceId)!; return (
              <>
                <ReadOnly label="الفاتورة" value={<span>{invoiceSummary(inv)} <Code className="font-bold">{inv.id}</Code></span>} />
                <ReadOnly label="العميل" value={clientName(inv.clientId)} />
                <ReadOnly label="الفترة" value={inv.period} />
                <ReadOnly label="الإجمالي الأصلي" value={<Num value={inv.total} kind="money" bold />} />
                <ReadOnly label="الحالة" value={<Badge tone="slate">{inv.status}</Badge>} />
              </>
            ) })()}
          </Card>
          <Card title="الإشعار الدائن" icon={<ListChecks className="w-3.5 h-3.5" />} dense bodyClass="p-3 space-y-1.5">
            <ReadOnly label="الإشعار الدائن" value={<span>{invoiceSummary(invoiceOf(selectedNote.sourceInvoiceId)!)} <Code className="font-bold">{selectedNote.id}</Code></span>} />
            <ReadOnly label="رمز السبب" value={reasonOf(selectedNote.reasonCode).label} />
            <ReadOnly label="مبلغ التعديل" value={<Num value={selectedNote.amount} kind="money" bold />} />
            <ReadOnly label="أعدَّه" value={selectedNote.preparedBy} />
            <ReadOnly label="اعتمده (معتمد ثانٍ)" value={selectedNote.secondApprover} />
            <ReadOnly label="الحالة" value={<Badge tone={selectedNote.status === 'معتمدة' ? 'emerald' : 'amber'}>{selectedNote.status}</Badge>} />
          </Card>
          <Card title="الوثيقة الناتجة — الصافي" icon={<GitCompareArrows className="w-3.5 h-3.5" />} dense bodyClass="p-3 space-y-1.5">
            {(() => { const inv = invoiceOf(selectedNote.sourceInvoiceId)!; const net = inv.total + selectedNote.amount; return (
              <>
                <ReadOnly label="الإجمالي الأصلي" value={<Num value={inv.total} kind="money" />} />
                <ReadOnly label="قيمة الإشعار الدائن" value={<Num value={selectedNote.amount} kind="money" />} />
                <ReadOnly label="الصافي المستحق" value={<Num value={net} kind="money" tone="total" bold />} />
                <Badge tone="purple">فاتورة معدَّلة — {invoiceSummary(inv)} <Code>{selectedNote.id}</Code></Badge>
              </>
            ) })()}
          </Card>
        </div>
      ) : (
        <EmptyState icon={<FileMinus2 className="w-5 h-5" />} title="اختر إشعاراً دائناً من الجدول لعرض المقارنة" />
      )}

      <Modal open={wizardOpen} onClose={() => setWizardOpen(false)} title="إشعار دائن جديد — يبدأ باختيار بند على فاتورة صادرة" icon={<Plus className="w-4 h-4" />} refId="PRD-INV-19" width="max-w-3xl"
        footer={<><Button onClick={() => setWizardOpen(false)}>إلغاء</Button><Button variant="primary" disabled={!canSubmit} onClick={submitWizard}>إنشاء الإشعار</Button></>}>
        <Field label="١ — الفاتورة الصادرة المصدر" required>
          <Select value={wInvoiceId} onChange={(e) => { setWInvoiceId(e.target.value); setWLineId('') }}>
            <option value="">اختر فاتورة…</option>
            {ELIGIBLE_INVOICES.map((inv) => <option key={inv.id} value={inv.id}>{invoiceSummary(inv)} — {inv.id} — {inv.status}</option>)}
          </Select>
        </Field>
        {wInvoice && (
          <Field label="٢ — السجل المصدر المُراد تصحيحه" required hint="اضغط على السطر لاختياره">
            <div className="max-h-40 overflow-y-auto border border-slate-200 rounded">
              <DataTable cols={lineCols} rows={wCandidateLines} rowKey={(r) => r.id} onRowClick={(r) => setWLineId(r.id)} selectedKey={wLineId} dense stickyHead={false} />
            </div>
          </Field>
        )}
        {wLine && (
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="٣ — مبلغ التعديل" required hint="سالب = تخفيض للعميل">
              <Input numeric type="number" step="0.001" value={wAmount} onChange={(e) => setWAmount(Number(e.target.value))} />
            </Field>
            <Field label="٤ — رمز السبب" required>
              <Select value={wReason} onChange={(e) => setWReason(e.target.value)}>{BILLING_REASONS.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.label}</option>)}</Select>
            </Field>
            <Field label="٥ — المعتمد الثاني" required hint="لا يجوز أن يكون مُعِد القيد نفسه">
              <Select value={wApprover} onChange={(e) => setWApprover(e.target.value)}>
                <option value="">اختر معتمداً…</option>
                {APPROVER_POOL.map((u) => <option key={u.id} value={u.name}>{u.name} — {u.role}</option>)}
              </Select>
            </Field>
          </div>
        )}
        <ReadOnly label="مُعِد القيد" value={PREPARER} />
      </Modal>
    </Page>
  )
}
