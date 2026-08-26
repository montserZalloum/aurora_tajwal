import { useEffect, useState } from 'react'
import { IdCard, Plus, History, Users, Layers3, BadgeCheck, CheckCircle2, Search, Clock } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Checkbox } from '../../ui/Field'
import { Modal, Drawer } from '../../ui/Modal'
import { Tabs, Segmented } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { JOB_TITLES, GRADES, type JobTitle } from '../../data/core'
import { EMPLOYEES } from '../../data/employees'
import { fmtDate } from '../../lib/format'

/** Relative pay-scale multiplier per grade, used only to project the matrix view. */
const GRADE_MULT: Record<string, number> = { 'A+': 1.35, A: 1.15, B: 1.00, C: 0.85, D: 0.70 }

const rateAtGrade = (jt: JobTitle, grade: string, kind: 'cost' | 'sale') => {
  const base = kind === 'cost' ? jt.costRate : jt.saleRate
  const homeMult = GRADE_MULT[jt.grade] ?? 1
  const targetMult = GRADE_MULT[grade] ?? 1
  return +((base / homeMult) * targetMult).toFixed(3)
}

/** Headcount per title, derived from the shared employee roster. */
const HEADCOUNT: Record<string, number> = Object.fromEntries(
  JOB_TITLES.map((jt) => [jt.code, EMPLOYEES.filter((e) => e.jobCode === jt.code).length]),
)

type RateVersion = { from: string; to: string | null; cost: number; sale: number; note: string }

/** Effective-dated rate history per title — deterministic, screen-local fake data (FR-EMP-6). */
const RATE_HISTORY: Record<string, RateVersion[]> = Object.fromEntries(
  JOB_TITLES.map((jt, i) => {
    const step1 = `2024-0${1 + (i % 6)}-01`
    const step2 = `2025-0${3 + (i % 6)}-01`
    const g1 = 0.86 - (i % 3) * 0.02
    const g2 = 0.94 - (i % 3) * 0.01
    const rows: RateVersion[] = [
      { from: '2023-01-01', to: step1, cost: +(jt.costRate * g1).toFixed(3), sale: +(jt.saleRate * g1).toFixed(3), note: 'سعر تأسيسي عند اعتماد الدليل' },
      { from: step1, to: step2, cost: +(jt.costRate * g2).toFixed(3), sale: +(jt.saleRate * g2).toFixed(3), note: 'تعديل دوري معتمد من الإدارة' },
      { from: step2, to: null, cost: jt.costRate, sale: jt.saleRate, note: 'الساري حالياً' },
    ]
    return [jt.code, rows]
  }),
)

type NewTitleForm = { code: string; name: string; grade: string; isBillingTitle: boolean; costRate: string; saleRate: string; from: string }

const emptyForm = (): NewTitleForm => ({ code: '', name: '', grade: 'C', isBillingTitle: true, costRate: '', saleRate: '', from: '2026-08-26' })

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [titles, setTitles] = useState<JobTitle[]>(JOB_TITLES)
  const [tab, setTab] = useState<'table' | 'matrix'>('table')
  const [rateKind, setRateKind] = useState<'cost' | 'sale'>('sale')
  const [q, setQ] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState<NewTitleForm>(emptyForm())
  const [historyCode, setHistoryCode] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const filtered = titles.filter((t) => !q || t.name.includes(q) || t.code.includes(q))
  const billingCount = titles.filter((t) => t.isBillingTitle).length
  const avgSale = titles.reduce((s, t) => s + t.saleRate, 0) / titles.length
  const totalHeadcount = titles.reduce((s, t) => s + (HEADCOUNT[t.code] ?? 0), 0)
  const historyTitle = historyCode ? titles.find((t) => t.code === historyCode) : null

  const submitNew = () => {
    if (!form.name.trim() || !form.costRate || !form.saleRate) return
    const code = form.code.trim() || `JT-${String(titles.length + 1).padStart(2, '0')}`
    const nt: JobTitle = {
      code, name: form.name.trim(), grade: form.grade, isBillingTitle: form.isBillingTitle,
      costRate: +Number(form.costRate).toFixed(3), saleRate: +Number(form.saleRate).toFixed(3),
    }
    setTitles((prev) => [...prev, nt])
    setAddOpen(false)
    setForm(emptyForm())
    setToast(`تمت إضافة المسمى «${nt.name}» بنجاح`)
  }

  const tableCols: Col<JobTitle>[] = [
    { key: 'code', header: 'الرمز', render: (r) => <Code>{r.code}</Code>, width: '80px', sticky: true },
    { key: 'name', header: 'المسمى الوظيفي', render: (r) => <span className="font-bold text-slate-800">{r.name}</span> },
    { key: 'grade', header: 'الدرجة', align: 'center', render: (r) => <Badge tone="purple" mono>{r.grade}</Badge> },
    { key: 'billing', header: 'مسمى فوترة', align: 'center', render: (r) => r.isBillingTitle ? <Badge tone="emerald" dot>فوتري</Badge> : <Badge tone="slate">داخلي</Badge> },
    { key: 'cost', header: 'سعر التكلفة', sub: 'JOD / ساعة', numeric: true, render: (r) => <Num kind="money" value={r.costRate} />, total: (rows) => <span className="whitespace-nowrap"><span className="text-[9px] text-slate-500 font-semibold">متوسط </span><Num kind="money" tone="total" value={rows.reduce((s, x) => s + x.costRate, 0) / (rows.length || 1)} /></span> },
    { key: 'sale', header: 'سعر البيع', sub: 'JOD / ساعة', numeric: true, render: (r) => <Num kind="money" tone="good" value={r.saleRate} />, total: (rows) => <span className="whitespace-nowrap"><span className="text-[9px] text-slate-500 font-semibold">متوسط </span><Num kind="money" tone="total" value={rows.reduce((s, x) => s + x.saleRate, 0) / (rows.length || 1)} /></span> },
    { key: 'margin', header: 'هامش', sub: '%', numeric: true, render: (r) => <Num kind="num" dp={1} tone="good" value={((r.saleRate - r.costRate) / r.costRate) * 100} suffix="%" /> },
    { key: 'hc', header: 'عدد الموظفين', numeric: true, render: (r) => <Num kind="int" bold value={HEADCOUNT[r.code] ?? 0} />, total: (rows) => <Num kind="int" tone="total" value={rows.reduce((s, x) => s + (HEADCOUNT[x.code] ?? 0), 0)} /> },
    { key: 'hist', header: 'السجل', align: 'center', render: (r) => (
      <IconButton icon={<History className="w-3.5 h-3.5" />} onClick={(e) => { e.stopPropagation(); setHistoryCode(r.code) }} title="سجل الأسعار" />
    ) },
  ]

  const matrixCols: Col<JobTitle>[] = [
    { key: 'name', header: 'المسمى', render: (r) => (
      <div className="min-w-0">
        <div className="font-bold text-slate-800 truncate">{r.name}</div>
        <div className="text-[10px] text-slate-400"><Code>{r.code}</Code> — الدرجة الأصلية <Badge tone="purple" mono className="mr-1">{r.grade}</Badge></div>
      </div>
    ), width: '220px', sticky: true },
    ...GRADES.map((g): Col<JobTitle> => ({
      key: `g-${g}`, header: g, numeric: true, align: 'center',
      render: (r) => (
        <span className={r.grade === g ? 'inline-flex items-center gap-1 bg-blue-50 ring-1 ring-blue-300 rounded px-1.5 py-0.5' : ''}>
          <Num kind="money" value={rateAtGrade(r, g, rateKind)} tone={r.grade === g ? 'total' : 'auto'} bold={r.grade === g} />
        </span>
      ),
    })),
  ]

  return (
    <Page
      screen={screen}
      icon={<IdCard className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {toast && <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{toast}</span>}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setAddOpen(true)}>إضافة مسمى</Button>
        </div>
      }
      toolbar={<Tabs tabs={[
        { id: 'table', label: 'الجدول الرئيسي', icon: <IdCard className="w-3.5 h-3.5" /> },
        { id: 'matrix', label: 'مصفوفة الدرجات', icon: <Layers3 className="w-3.5 h-3.5" /> },
      ]} active={tab} onChange={(id) => setTab(id as 'table' | 'matrix')} className="border-b-0 px-0" />}
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="عدد المسميات الوظيفية" value={<Num kind="int" value={titles.length} />} icon={<IdCard className="w-4 h-4" />} tone="blue" context="مسمى معتمد في الدليل" />
        <KpiCard label="مسميات فوترية" value={<Num kind="int" value={billingCount} />} icon={<BadgeCheck className="w-4 h-4" />} tone="emerald" context={<span>من أصل <Num kind="int" value={titles.length} /> — تُستخدم في قوائم الأسعار A-4</span>} />
        <KpiCard label="متوسط سعر البيع" value={<Num kind="money" value={avgSale} />} icon={<Layers3 className="w-4 h-4" />} tone="purple" context="د.أ / ساعة عمل" />
        <KpiCard label="إجمالي الموظفين المرتبطين" value={<Num kind="int" value={totalHeadcount} />} icon={<Users className="w-4 h-4" />} tone="amber" context="عبر كل المسميات — من العينة الحية" />
      </div>

      {tab === 'table' && (
        <Card
          title="جدول المسميات والدرجات"
          icon={<IdCard className="w-3.5 h-3.5" />}
          refId="FR-EMP-6"
          actions={
            <Field className="w-56">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث بالاسم أو الرمز…" className="pr-7" />
              </div>
            </Field>
          }
          dense
          className="flex-1 min-h-0"
        >
          <DataTable
            cols={tableCols}
            rows={filtered}
            rowKey={(r) => r.code}
            footer
            countLabel="مسمى وظيفي"
            onRowClick={(r) => setHistoryCode(r.code)}
          />
        </Card>
      )}

      {tab === 'matrix' && (
        <>
          <Callout tone="blue" title="كيف تُقرأ المصفوفة" icon={<Layers3 className="w-3.5 h-3.5" />}>
            كل صف هو مسمى وظيفي، وكل عمود درجة (A+ حتى D). الخلية المظلَّلة هي الدرجة الفعلية المسندة لهذا المسمى اليوم؛ باقي الخلايا تُسقِط نفس المسمى على درجات أخرى بمعامل مصفوفة الرواتب — للاستخدام عند إعادة تصنيف موظف أو تسعير مسمى جديد.
          </Callout>
          <Card
            title="مصفوفة الدرجات — المسمى × الدرجة"
            icon={<Layers3 className="w-3.5 h-3.5" />}
            refId="FR-EMP-6"
            actions={<Segmented options={[{ value: 'sale', label: 'سعر البيع' }, { value: 'cost', label: 'سعر التكلفة' }]} value={rateKind} onChange={setRateKind} />}
            dense
          >
            <DataTable cols={matrixCols} rows={titles} rowKey={(r) => r.code} footer countLabel="مسمى وظيفي" />
          </Card>
        </>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="إضافة مسمى وظيفي" icon={<Plus className="w-4 h-4" />} refId="FR-EMP-6"
        footer={<>
          <Button variant="secondary" onClick={() => setAddOpen(false)}>إلغاء</Button>
          <Button variant="primary" onClick={submitNew}>حفظ المسمى</Button>
        </>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="رمز المسمى" hint="اتركه فارغاً للترقيم التلقائي">
            <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="JT-16" className="ltr text-left" />
          </Field>
          <Field label="اسم المسمى" required>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: فني تبريد وتكييف" />
          </Field>
          <Field label="الدرجة">
            <Select value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })}>
              {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
            </Select>
          </Field>
          <Field label="تاريخ السريان">
            <Input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} numeric />
          </Field>
          <Field label="سعر التكلفة (JOD/ساعة)" required>
            <Input numeric value={form.costRate} onChange={(e) => setForm({ ...form, costRate: e.target.value })} placeholder="0.000" />
          </Field>
          <Field label="سعر البيع (JOD/ساعة)" required>
            <Input numeric value={form.saleRate} onChange={(e) => setForm({ ...form, saleRate: e.target.value })} placeholder="0.000" />
          </Field>
          <Field label="مسمى فوترة" className="col-span-2">
            <Checkbox label="يظهر في قوائم الأسعار وفواتير العميل (A-4)" checked={form.isBillingTitle} onChange={(e) => setForm({ ...form, isBillingTitle: e.target.checked })} />
          </Field>
        </div>
      </Modal>

      <Drawer open={!!historyCode} onClose={() => setHistoryCode(null)} title={historyTitle ? `سجل أسعار — ${historyTitle.name}` : 'سجل الأسعار'} icon={<Clock className="w-4 h-4" />}
        footer={<Button variant="secondary" onClick={() => setHistoryCode(null)}>إغلاق</Button>}
      >
        {historyTitle && (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge tone="purple" mono>{historyTitle.grade}</Badge>
              <Badge tone={historyTitle.isBillingTitle ? 'emerald' : 'slate'}>{historyTitle.isBillingTitle ? 'مسمى فوتري' : 'مسمى داخلي'}</Badge>
              <RefTag>FR-EMP-6</RefTag>
              <span className="text-[11px] text-slate-500">— <Num kind="int" value={HEADCOUNT[historyTitle.code] ?? 0} /> موظف مرتبط حالياً</span>
            </div>
            <DataTable
              cols={[
                { key: 'from', header: 'من تاريخ', render: (v: RateVersion) => <Code>{fmtDate(v.from)}</Code> },
                { key: 'to', header: 'إلى تاريخ', render: (v: RateVersion) => v.to ? <Code>{fmtDate(v.to)}</Code> : <Badge tone="emerald">ساري</Badge> },
                { key: 'cost', header: 'التكلفة', numeric: true, render: (v: RateVersion) => <Num kind="money" value={v.cost} /> },
                { key: 'sale', header: 'البيع', numeric: true, render: (v: RateVersion) => <Num kind="money" tone="good" value={v.sale} /> },
                { key: 'note', header: 'ملاحظة', render: (v: RateVersion) => <span className="text-[11px] text-slate-600">{v.note}</span> },
              ]}
              rows={RATE_HISTORY[historyTitle.code] ?? []}
              rowKey={(_v, i) => `${historyTitle.code}-${i}`}
              rowTone={(v) => v.to === null ? 'ok' : undefined}
            />
            <RowCount n={(RATE_HISTORY[historyTitle.code] ?? []).length} label="نسخة سعر مؤرَّخة" />
          </>
        )}
      </Drawer>
    </Page>
  )
}
