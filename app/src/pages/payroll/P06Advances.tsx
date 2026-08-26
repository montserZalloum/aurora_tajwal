import { useState } from 'react'
import { HandCoins, Plus, AlertTriangle, ScrollText } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { ADVANCES, type Advance } from '../../data/payroll'
import { CURRENT_PERIOD } from '../../data/core'
import { EMPLOYEES } from '../../data/employees'
import { seeded } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

// ── Unmatched vouchers — vouchers issued with no resolvable employee key ──
// Screen-local reconstruction of the real defect: 16 of 206 vouchers carried
// no employee number and became permanently un-deductible (~780 JOD). FR-PAY-10.
type UnmatchedVoucher = { voucherNo: string; amount: number; issuedAt: string; employeeField: string; note: string }
const UNMATCHED_VOUCHERS: UnmatchedVoucher[] = Array.from({ length: 6 }).map((_, i) => {
  const rnd = seeded(7000 + i * 13)
  return {
    voucherNo: `VCH-${19900 + i * 3}`,
    amount: Math.round((60 + rnd() * 220) / 5) * 5,
    issuedAt: `2026-0${5 + (i % 3)}-${String(3 + i * 4).padStart(2, '0')}`,
    employeeField: i % 2 === 0 ? '—' : `#${900 + i}?`,
    note: i % 2 === 0 ? 'حقل الرقم الوظيفي فارغ عند الترحيل' : 'رقم لا يطابق أي رقم وظيفي فعلي',
  }
})
const unmatchedTotal = UNMATCHED_VOUCHERS.reduce((a, v) => a + v.amount, 0)

const nameOf = (jobNo: string) => EMPLOYEES.find((e) => e.jobNo === jobNo)?.name ?? '—'
const siteOf = (jobNo: string) => EMPLOYEES.find((e) => e.jobNo === jobNo)?.siteId ?? '—'

const STATUS_TONE: Record<Advance['status'], 'slate' | 'amber' | 'blue' | 'emerald' | 'cyan' | 'red'> = {
  'طلب': 'slate', 'قيد المراجعة': 'amber', 'معتمدة': 'blue', 'مصروفة': 'cyan', 'مكتملة': 'emerald', 'مرفوضة': 'red',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [rows, setRows] = useState<Advance[]>(ADVANCES)
  const [windowState, setWindowState] = useState<'مفتوحة' | 'مغلقة'>('مفتوحة')
  const [statusFilter, setStatusFilter] = useState('الكل')
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [reviewAmount, setReviewAmount] = useState(0)
  const [openNew, setOpenNew] = useState(false)
  const [nrEmp, setNrEmp] = useState(EMPLOYEES[3].jobNo)
  const [nrAmount, setNrAmount] = useState(200)
  const [toast, setToast] = useState('')

  const filtered = statusFilter === 'الكل' ? rows : rows.filter((r) => r.status === statusFilter)

  const openReview = (a: Advance) => { setReviewId(a.id); setReviewAmount(a.approved) }
  const current = rows.find((r) => r.id === reviewId) ?? null

  const approve = () => {
    if (!current) return
    setRows((rs) => rs.map((r) => r.id === current.id
      ? { ...r, approved: Math.min(reviewAmount, r.requested), status: 'معتمدة', voucherNo: r.voucherNo ?? `VCH-${20300 + rs.length}` }
      : r))
    setToast(`تم اعتماد السلفة ${current.id}`)
    setReviewId(null)
    setTimeout(() => setToast(''), 2500)
  }

  const submitNew = () => {
    const id = `ADV-2026-${String(900 + rows.length)}`
    setRows((rs) => [{
      id, jobNo: nrEmp, name: nameOf(nrEmp), siteId: siteOf(nrEmp),
      requested: nrAmount, approved: nrAmount, voucherNo: null,
      installments: 4, paidInstallments: 0, withheld: 0, vouchered: 0,
      status: 'طلب', requestedAt: '2026-08-26',
    }, ...rs])
    setToast('تم تسجيل طلب السلفة')
    setOpenNew(false)
    setTimeout(() => setToast(''), 2500)
  }

  // PRD-INV-9 — reconciliation totals follow the active status filter and declare
  // the row count they were computed over; the ledger↔voucher gap is derived live.
  const gapRows = filtered.filter((r) => r.withheld - r.vouchered > 0.001)
  const totalWithheld = filtered.reduce((a, r) => a + r.withheld, 0)
  const totalVouchered = filtered.reduce((a, r) => a + r.vouchered, 0)
  const totalGap = totalWithheld - totalVouchered

  const cols: Col<Advance>[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo} · {r.siteId}</Code></div> },
    { key: 'requested', header: 'المطلوب', numeric: true, render: (r) => <Num value={r.requested} kind="money" /> },
    {
      key: 'approved', header: 'المعتمد', numeric: true, render: (r) => (
        <span className="flex items-center gap-1 justify-end">
          <Num value={r.approved} kind="money" tone={r.approved < r.requested ? 'bad' : 'plain'} bold={r.approved < r.requested} />
          {r.approved < r.requested && <Badge tone="amber">خُفِّض</Badge>}
        </span>
      ),
    },
    { key: 'voucher', header: 'رقم السند', render: (r) => r.voucherNo ? <Code>{r.voucherNo}</Code> : <Badge tone="red">بدون سند</Badge> },
    {
      key: 'inst', header: 'الأقساط', render: (r) => (
        <span className="flex items-center gap-1.5">
          <Num value={r.paidInstallments} kind="int" /><span className="text-slate-300">من</span><Num value={r.installments} kind="int" />
          <Badge tone={r.paidInstallments > 0 ? 'emerald' : 'slate'}><Num value={r.paidInstallments} kind="int" /> مُرحّل</Badge>
          {r.installments - r.paidInstallments > 0 && <Badge tone="slate"><Num value={r.installments - r.paidInstallments} kind="int" /> غير مُرحّل</Badge>}
        </span>
      ),
    },
    { key: 'withheld', header: 'المقتطع', sub: 'فعلياً', numeric: true, render: (r) => <Num value={r.withheld} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.withheld, 0)} kind="money" tone="total" /> },
    {
      key: 'remaining', header: 'الرصيد المتبقي', sub: 'بلا أقساط مجدولة', numeric: true,
      render: (r) => <Num value={+Math.max(0, r.approved - r.withheld).toFixed(3)} kind="money" tone="bad" />,
      total: (rs) => <Num value={rs.reduce((a, r) => a + Math.max(0, r.approved - r.withheld), 0)} kind="money" tone="total" />,
    },
    { key: 'vouchered', header: 'المسنَد لسند', numeric: true, render: (r) => <Num value={r.vouchered} kind="money" tone={r.vouchered < r.withheld ? 'bad' : 'plain'} />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.vouchered, 0)} kind="money" tone="total" /> },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge> },
    { key: 'at', header: 'تاريخ الطلب', render: (r) => <Code className="text-slate-500">{fmtDate(r.requestedAt)}</Code> },
    {
      key: 'act', header: 'إجراء', align: 'center', render: (r) => (r.status === 'طلب' || r.status === 'قيد المراجعة')
        ? <Button variant="secondary" onClick={() => openReview(r)}>مراجعة</Button>
        : <span className="text-[10px] text-slate-400">—</span>,
    },
  ]

  const gapCols: Col<Advance>[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo}</Code></div> },
    { key: 'withheld', header: 'المقتطع من الراتب', numeric: true, render: (r) => <Num value={r.withheld} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.withheld, 0)} kind="money" tone="total" /> },
    { key: 'vouchered', header: 'المسنَد لسند صرف', numeric: true, render: (r) => <Num value={r.vouchered} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.vouchered, 0)} kind="money" tone="total" /> },
    { key: 'gap', header: 'الفجوة', numeric: true, render: (r) => <Num value={r.withheld - r.vouchered} kind="money" tone="bad" bold />, total: (rs) => <Num value={rs.reduce((a, r) => a + (r.withheld - r.vouchered), 0)} kind="money" tone="bad" bold /> },
    { key: 'note', header: 'الوسم', render: (r) => r.note ? <Badge tone="red">{r.note}</Badge> : <span className="text-slate-300">—</span> },
  ]

  const voucherCols: Col<UnmatchedVoucher>[] = [
    { key: 'v', header: 'رقم السند', render: (v) => <Code>{v.voucherNo}</Code> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (v) => <Num value={v.amount} kind="money" tone="bad" />, total: (vs) => <Num value={vs.reduce((a, v) => a + v.amount, 0)} kind="money" tone="bad" bold /> },
    { key: 'at', header: 'تاريخ الإصدار', render: (v) => <Code className="text-slate-500">{fmtDate(v.issuedAt)}</Code> },
    { key: 'field', header: 'حقل الرقم الوظيفي', render: (v) => <Code className="text-red-500">{v.employeeField}</Code> },
    { key: 'note', header: 'ملاحظة المطابقة', render: (v) => <span className="text-[11px] text-slate-600">{v.note}</span> },
    { key: 'flag', header: 'الحالة', align: 'center', render: () => <Badge tone="red">غير مطابق</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<HandCoins className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="نافذة الطلب">
            <Segmented value={windowState} onChange={setWindowState} options={[{ value: 'مفتوحة', label: 'مفتوحة لـ ' + CURRENT_PERIOD.label }, { value: 'مغلقة', label: 'مغلقة' }]} />
          </Control>
          <Control label="الحالة"><ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option>الكل</option><option>طلب</option><option>قيد المراجعة</option><option>معتمدة</option><option>مصروفة</option><option>مكتملة</option><option>مرفوضة</option>
          </ControlSelect></Control>
          {toast && <Badge tone="emerald" dot>{toast}</Badge>}
        </>
      }
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} disabled={windowState === 'مغلقة'} onClick={() => setOpenNew(true)}>طلب سلفة جديدة</Button>}
    >
      {windowState === 'مغلقة' && <Callout tone="amber" title="نافذة الطلب مغلقة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>لا يمكن تسجيل طلبات سلف جديدة لدورة {CURRENT_PERIOD.label} — الطلبات القائمة تبقى قابلة للمراجعة والاعتماد.</Callout>}

      <Card className="shrink-0" title="دورة حياة السلفة" icon={<HandCoins className="w-3.5 h-3.5" />} refId="FR-PAY-10" dense
        footer={<span className="flex items-center justify-between gap-2"><RowCount n={filtered.length} label="سلفة" /><span className="text-[10px] text-slate-500">«الرصيد المتبقي» = المعتمد − المقتطع فعلياً؛ الأقساط المجدولة مستقبلاً لا تُخصم منه (BR-12).</span></span>}>
        <DataTable cols={cols} rows={filtered} rowKey={(r) => r.id} footer countLabel="سلفة" />
      </Card>

      <div className="shrink-0 grid grid-cols-3 gap-3">
        <KpiCard label="إجمالي المقتطع" value={<Num value={totalWithheld} kind="money" />} tone="blue" context={<RowCount n={filtered.length} label="سلفة معروضة" />} />
        <KpiCard label="إجمالي المسنَد لسندات" value={<Num value={totalVouchered} kind="money" />} tone="emerald" context={<RowCount n={filtered.length} label="سلفة معروضة" />} />
        <KpiCard label="فجوة المطابقة" value={<Num value={totalGap} kind="money" tone="bad" />} tone="red" context={<><Num value={gapRows.length} kind="int" bold /> حالة غير متوازنة</>} />
      </div>

      <Card className="shrink-0"
        title="مطابقة دفتر الأستاذ — المقتطع مقابل السندات"
        icon={<ScrollText className="w-3.5 h-3.5" />}
        refId="FR-PAY-10"
        dense
        footer={<RowCount n={gapRows.length} label="حالة" />}
      >
        <Callout tone="amber" title="الحادثة المرجعية" className="mb-2">
          سجّل ملف العميل مبلغ <Num value={6470} kind="money" bold /> د.أ محتجزاً بلا سند صرف، موسوماً ذاتياً «سلم لم توزع» — الفجوة أدناه محسوبة من بيانات هذه الشاشة وتُحدَّث حيّة عند كل اعتماد.
        </Callout>
        <DataTable cols={gapCols} rows={gapRows} rowKey={(r) => r.id} footer countLabel="حالة" empty="لا توجد فجوات — كل الاقتطاعات مطابقة لسندات" />
      </Card>

      <Card className="shrink-0"
        title="التحقق من مفتاح السند — أرقام وظيفية مفقودة أو غير مطابقة"
        icon={<AlertTriangle className="w-3.5 h-3.5" />}
        refId="FR-PAY-10"
        dense
        footer={<RowCount n={UNMATCHED_VOUCHERS.length} label="سند" />}
      >
        <Callout tone="red" title="الأثر المالي" right={<Num value={unmatchedTotal} kind="money" tone="bad" bold />} className="mb-2">
          سندات صُرفت فعلياً لكن بلا رقم وظيفي صالح — لا يمكن خصمها من أي كشف، أي أنها غير قابلة للاسترداد إدارياً ما لم تُصحَّح المطابقة يدوياً. المرجع الواقعي: <Num value={16} kind="int" bold /> من <Num value={206} kind="int" bold /> سنداً بمبلغ <Num value={780} kind="money" bold /> د.أ.
        </Callout>
        <DataTable cols={voucherCols} rows={UNMATCHED_VOUCHERS} rowKey={(v) => v.voucherNo} footer countLabel="سند" />
      </Card>

      <Modal open={!!current} onClose={() => setReviewId(null)} title={`مراجعة السلفة — ${current?.id ?? ''}`} icon={<HandCoins className="w-4 h-4" />} refId="FR-PAY-10"
        footer={<><Button onClick={() => setReviewId(null)}>إلغاء</Button><Button variant="primary" onClick={approve}>اعتماد</Button></>}>
        {current && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <ReadOnly label="الموظف" value={current.name} />
              <ReadOnly label="المبلغ المطلوب" value={<Num value={current.requested} kind="money" />} />
            </div>
            <Field label="المبلغ المعتمد (قابل للتخفيض فقط)" hint="لا يمكن أن يتجاوز المبلغ المطلوب">
              <Input numeric type="number" max={current.requested} min={0} value={reviewAmount}
                onChange={(e) => setReviewAmount(Math.min(current.requested, Math.max(0, Number(e.target.value))))} />
            </Field>
            {reviewAmount < current.requested && <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-1.5">سيُخفَّض المبلغ من <Num value={current.requested} kind="money" bold /> إلى <Num value={reviewAmount} kind="money" bold /> د.أ.</p>}
            {!current.voucherNo && <p className="text-[10px] text-slate-500">لا يوجد سند مسبق — سيُنشَأ سند صرف جديد تلقائياً عند الاعتماد.</p>}
          </>
        )}
      </Modal>

      <Modal open={openNew} onClose={() => setOpenNew(false)} title="طلب سلفة جديدة" icon={<Plus className="w-4 h-4" />} refId="FR-PAY-10"
        footer={<><Button onClick={() => setOpenNew(false)}>إلغاء</Button><Button variant="primary" onClick={submitNew}>إرسال الطلب</Button></>}>
        <Field label="الموظف">
          <Select value={nrEmp} onChange={(e) => setNrEmp(e.target.value)}>
            {EMPLOYEES.slice(0, 40).map((e) => <option key={e.jobNo} value={e.jobNo}>{e.name} — {e.jobNo}</option>)}
          </Select>
        </Field>
        <Field label="المبلغ المطلوب">
          <Input numeric type="number" min={25} step={25} value={nrAmount} onChange={(e) => setNrAmount(Number(e.target.value))} />
        </Field>
      </Modal>
    </Page>
  )
}
