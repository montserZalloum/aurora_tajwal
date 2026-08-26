import { useState, useMemo } from 'react'
import { Scale, Plus, TrendingUp, TrendingDown } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SETTLEMENTS, type Settlement } from '../../data/payroll'
import { EMPLOYEES } from '../../data/employees'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

type Category = Settlement['category']
const CATEGORIES: Category[] = ['فرق ساعات', 'فرق سعر', 'خصم إداري', 'مكافأة', 'تصحيح شهر سابق', 'نقل داخلي']
const CAT_TONE: Record<Category, Tone> = {
  'فرق ساعات': 'blue', 'فرق سعر': 'purple', 'خصم إداري': 'red', 'مكافأة': 'emerald', 'تصحيح شهر سابق': 'amber', 'نقل داخلي': 'cyan',
}
const STATUS_TONE: Record<Settlement['status'], Tone> = { 'مسوّدة': 'slate', 'معتمدة': 'blue', 'مرحّلة': 'emerald' }
const PERIODS = ['تموز 2026', 'آب 2026']

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [rows, setRows] = useState<Settlement[]>(SETTLEMENTS)
  const [catFilter, setCatFilter] = useState<Category | 'الكل'>('الكل')
  const [periodFilter, setPeriodFilter] = useState<string>('الكل')
  const [statusFilter, setStatusFilter] = useState<Settlement['status'] | 'الكل'>('الكل')
  const [openNew, setOpenNew] = useState(false)
  const [toast, setToast] = useState('')

  // New-settlement modal state
  const [nEmp, setNEmp] = useState(EMPLOYEES[10].jobNo)
  const [nCat, setNCat] = useState<Category>('مكافأة')
  const [nAmount, setNAmount] = useState(50)
  const [nSign, setNSign] = useState<'+' | '-'>('+')
  const [nPeriod, setNPeriod] = useState('آب 2026')
  const [nReason, setNReason] = useState('')
  const [nExtra, setNExtra] = useState('')

  const filtered = rows.filter((r) =>
    (catFilter === 'الكل' || r.category === catFilter) &&
    (periodFilter === 'الكل' || r.targetPeriod === periodFilter) &&
    (statusFilter === 'الكل' || r.status === statusFilter))

  const { pos, neg, net } = useMemo(() => {
    const pos = filtered.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0)
    const neg = filtered.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0)
    return { pos, neg, net: pos + neg }
  }, [filtered])

  const advance = (id: string) => setRows((rs) => rs.map((r) => r.id === id
    ? { ...r, status: r.status === 'مسوّدة' ? 'معتمدة' : 'مرحّلة' }
    : r))

  const submitNew = () => {
    const emp = EMPLOYEES.find((e) => e.jobNo === nEmp)!
    const id = `STL-2026-${String(900 + rows.length)}`
    setRows((rs) => [{
      id, jobNo: emp.jobNo, name: emp.name, category: nCat,
      amount: +(nSign === '-' ? -Math.abs(nAmount) : Math.abs(nAmount)).toFixed(3),
      targetPeriod: nPeriod, reason: [nReason, nExtra].filter(Boolean).join(' — '),
      by: 'أحمد الرياحي', at: '2026-08-26', status: 'مسوّدة',
    }, ...rs])
    setToast('تم إنشاء التسوية كمسوّدة')
    setOpenNew(false)
    setNReason(''); setNExtra('')
    setTimeout(() => setToast(''), 2500)
  }

  const cols: Col<Settlement>[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo}</Code></div> },
    { key: 'cat', header: 'الفئة', render: (r) => <Badge tone={CAT_TONE[r.category]}>{r.category}</Badge> },
    { key: 'amount', header: 'المبلغ ±', numeric: true, render: (r) => <Num value={r.amount} kind="money" bold />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.amount, 0)} kind="money" tone="total" bold /> },
    { key: 'period', header: 'الفترة المستهدفة', render: (r) => <Code>{r.targetPeriod}</Code> },
    { key: 'reason', header: 'السبب', className: 'max-w-[220px] truncate', render: (r) => <span title={r.reason}>{r.reason}</span> },
    { key: 'by', header: 'بواسطة', render: (r) => r.by },
    { key: 'at', header: 'متى', render: (r) => <Code className="text-slate-500">{fmtDate(r.at)}</Code> },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge> },
    {
      key: 'act', header: 'إجراء', align: 'center', render: (r) => r.status !== 'مرحّلة'
        ? <Button variant="secondary" onClick={() => advance(r.id)}>{r.status === 'مسوّدة' ? 'اعتماد' : 'ترحيل'}</Button>
        : <span className="text-[10px] text-slate-400">—</span>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Scale className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفئة"><ControlSelect value={catFilter} onChange={(e) => setCatFilter(e.target.value as Category | 'الكل')}>
            <option value="الكل">الكل</option>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </ControlSelect></Control>
          <Control label="الفترة"><ControlSelect value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value)}>
            <option value="الكل">الكل</option>{PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
          </ControlSelect></Control>
          <Control label="الحالة"><ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as Settlement['status'] | 'الكل')}>
            <option value="الكل">الكل</option><option>مسوّدة</option><option>معتمدة</option><option>مرحّلة</option>
          </ControlSelect></Control>
          {toast && <Badge tone="emerald" dot>{toast}</Badge>}
        </>
      }
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setOpenNew(true)}>تسوية جديدة</Button>}
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="صف بعد الفلترة" value={<Num value={filtered.length} kind="int" />} tone="slate" />
        <KpiCard label="إجمالي موجب" value={<Num value={pos} kind="money" tone="good" />} icon={<TrendingUp className="w-4 h-4" />} tone="emerald" />
        <KpiCard label="إجمالي سالب" value={<Num value={neg} kind="money" tone="bad" />} icon={<TrendingDown className="w-4 h-4" />} tone="red" />
        <KpiCard label="الأثر الصافي" value={<Num value={net} kind="money" tone="total" />} tone="blue" />
      </div>

      <Card className="shrink-0"
        title="التسويات والفروقات المصنَّفة"
        icon={<Scale className="w-3.5 h-3.5" />}
        refId="DS-58"
        dense
        footer={<RowCount n={filtered.length} label="تسوية" />}
      >
        <p className="text-[11px] text-slate-500 px-3 pt-2">كل فرق في هذا النظام مصنَّف بفئة ثابتة ومبلغ موقَّع (± ) — لا أرقام حرة. الفئة تحدِّد الحقول المطلوبة عند الإنشاء.</p>
        <DataTable cols={cols} rows={filtered} rowKey={(r) => r.id} footer countLabel="تسوية" />
      </Card>

      <Modal open={openNew} onClose={() => setOpenNew(false)} title="تسوية جديدة" icon={<Scale className="w-4 h-4" />} refId="FR-PAY-8"
        footer={<><Button onClick={() => setOpenNew(false)}>إلغاء</Button><Button variant="primary" onClick={submitNew} disabled={!nReason}>حفظ كمسوّدة</Button></>}>
        <Field label="الموظف">
          <Select value={nEmp} onChange={(e) => setNEmp(e.target.value)}>
            {EMPLOYEES.slice(0, 40).map((e) => <option key={e.jobNo} value={e.jobNo}>{e.name} — {e.jobNo}</option>)}
          </Select>
        </Field>
        <Field label="الفئة">
          <Select value={nCat} onChange={(e) => setNCat(e.target.value as Category)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="الإشارة">
            <Select value={nSign} onChange={(e) => setNSign(e.target.value as '+' | '-')}>
              <option value="+">إضافة (+)</option><option value="-">خصم (−)</option>
            </Select>
          </Field>
          <Field label="المبلغ" className="col-span-2">
            <Input numeric type="number" min={0} step={0.001} value={nAmount} onChange={(e) => setNAmount(Number(e.target.value))} />
          </Field>
        </div>
        <div className="text-[11px] text-slate-500">المعاينة: <Num value={nSign === '-' ? -Math.abs(nAmount) : Math.abs(nAmount)} kind="money" bold /></div>
        <Field label="الفترة المستهدفة">
          <Select value={nPeriod} onChange={(e) => setNPeriod(e.target.value)}>{PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}</Select>
        </Field>
        <Field label="السبب" required><Textarea value={nReason} onChange={(e) => setNReason(e.target.value)} placeholder="سبب التسوية…" /></Field>

        {nCat === 'خصم إداري' && <Field label="مرجع وثيقة قرار اللجنة" required hint="خصم إداري يتطلب وثيقة مرفقة"><Input value={nExtra} onChange={(e) => setNExtra(e.target.value)} placeholder="رقم القرار / الوثيقة" /></Field>}
        {nCat === 'فرق سعر' && <Field label="مرجع ملحق العقد" required hint="تعديل السعر بأثر رجعي يتطلب ملحقاً موثَّقاً"><Input value={nExtra} onChange={(e) => setNExtra(e.target.value)} placeholder="رقم الملحق" /></Field>}
        {nCat === 'مكافأة' && <Field label="المعتمِد / المبرِّر" required><Input value={nExtra} onChange={(e) => setNExtra(e.target.value)} placeholder="اسم المعتمِد وسبب المكافأة" /></Field>}
        {nCat === 'نقل داخلي' && <Field label="القسم المستهدف" required hint="«على راتبه» — توجيه المبلغ إلى القسم الجديد لا تصفير السعر (BR-18)"><Input value={nExtra} onChange={(e) => setNExtra(e.target.value)} placeholder="القسم المستقبِل" /></Field>}
        {nCat === 'تصحيح شهر سابق' && <Field label="الفترة الأصلية المرجعية" required><Input value={nExtra} onChange={(e) => setNExtra(e.target.value)} placeholder="مثال: حزيران 2026" /></Field>}
        {nCat === 'فرق ساعات' && <Field label="ملاحظة فارق الساعات" required><Input value={nExtra} onChange={(e) => setNExtra(e.target.value)} placeholder="عدد الساعات وسبب عدم الترحيل" /></Field>}
      </Modal>
    </Page>
  )
}
