import { useMemo, useState } from 'react'
import {
  ShieldCheck, ShieldAlert, AlertTriangle, Search, X, CheckCircle2, Users,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import { Drawer } from '../../ui/Modal'
import { Field, Select, Textarea } from '../../ui/Field'
import { WhyThisNumber, ScopeChain, type TraceStep } from '../../ui/Trace'
import { SS_ASSESSMENTS, type SsAssessment } from '../../data/payroll'
import { employeeByJobNo } from '../../data/employees'
import { SITES, siteById, SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE, SS_MIN_DAYS } from '../../data/core'
import { seeded, pick } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-specific fake data: per-statement day breakdown behind each aggregate ──

type StatementDay = { label: string; days: number }

const CONTEXTS = ['كشف الموقع الرئيسي', 'كشف الشت داون', 'كشف عقد ثانٍ متزامن', 'كشف نقل داخلي', 'كشف فرق شهر سابق']

function buildStatements(a: SsAssessment): StatementDay[] {
  const rnd = seeded(Number(a.jobNo) * 13 + 77)
  const site = siteById(a.siteId)
  let count: number
  if (a.daysAcrossStatements >= 28) count = 3
  else if (a.daysAcrossStatements >= 15) count = rnd() < 0.6 ? 2 : 1
  else count = rnd() < 0.35 ? 2 : 1

  if (count === 1) return [{ label: `${site.name} — ${CONTEXTS[0]}`, days: a.daysAcrossStatements }]

  const base = Math.floor(a.daysAcrossStatements / count)
  const rem = a.daysAcrossStatements - base * count
  const parts = Array.from({ length: count }, (_, i) => base + (i < rem ? 1 : 0))
  // deterministic jitter so splits aren't perfectly even (moves at most 2 days between two parts)
  if (count === 2 && rnd() < 0.7 && parts[0] > 1 && parts[1] > 1) {
    const move = Math.min(2, parts[0] - 1)
    parts[0] -= move; parts[1] += move
  }
  const otherSites = SITES.filter((s) => s.id !== a.siteId)
  return parts.map((days, i) => ({
    label: i === 0 ? `${site.name} — ${CONTEXTS[0]}` : `${pick(rnd, otherSites).name} — ${pick(rnd, CONTEXTS.slice(1))}`,
    days,
  }))
}

const OVERRIDE_REASONS = [
  { code: 'SS-OV-1', label: 'تسجيل بأثر رجعي — تأكّد التجاوز' },
  { code: 'SS-OV-2', label: 'تثبيت عدم الاشتراك مؤقتاً — بانتظار وثيقة' },
  { code: 'SS-OV-3', label: 'تصحيح الوعاء يدوياً — فرق أجر تأميني مسجَّل' },
  { code: 'SS-OV-4', label: 'استثناء بقرار الموارد البشرية' },
]

type Row = SsAssessment & {
  perStatement: StatementDay[]
  crossesThreshold: boolean
  crossesOnlyInAggregate: boolean
  enrolled: boolean
  gapPct: number
  exposure: number
}

type LocalOverride = { enrolled: boolean; reasonCode: string; note: string }

function buildTrace(r: Row): TraceStep[] {
  const steps: TraceStep[] = r.perStatement.map((s) =>
    ({ layer: 'مدخل', label: s.label, detail: 'أيام حضور مميّزة (COUNT DISTINCT entry_date)', value: s.days, ruleRef: 'BR-9b' }))
  steps.push({ layer: 'قالب', label: 'تجميع عبر كل كشف وموقع ودورة بنفس الشهر التقويمي', detail: 'الإجمالي = SUM أيام كل كشف، بلا ازدواج لنفس اليوم', value: r.daysAcrossStatements, ruleRef: 'BR-9b' })
  steps.push({ layer: r.crossesThreshold ? 'ناتج' : 'استهداف', label: r.crossesThreshold ? `يتجاوز الحد الأدنى (${SS_MIN_DAYS} يوماً) ⇒ يوجب الاشتراك` : `دون الحد الأدنى (${SS_MIN_DAYS} يوماً)`, value: r.daysAcrossStatements })
  return steps
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'warning' | 'aggOnly' | 'overridden'>('all')
  const [search, setSearch] = useState('')
  const [selectedJobNo, setSelectedJobNo] = useState<string | null>(null)
  const [overrides, setOverrides] = useState<Record<string, LocalOverride>>({})
  const [form, setForm] = useState<{ enrolled: boolean; reasonCode: string; note: string }>({ enrolled: true, reasonCode: OVERRIDE_REASONS[0].code, note: '' })
  const [savedFlash, setSavedFlash] = useState(false)

  const rows: Row[] = useMemo(() => SS_ASSESSMENTS.map((a) => {
    const statements = buildStatements(a)
    const crossesThreshold = a.daysAcrossStatements >= SS_MIN_DAYS
    const crossesOnlyInAggregate = statements.length > 1 && statements.every((s) => s.days < SS_MIN_DAYS) && crossesThreshold
    const e = employeeByJobNo(a.jobNo)
    const localOv = overrides[a.jobNo]
    const enrolled = localOv ? localOv.enrolled : (e?.ssEnrolled ?? false)
    const gapPct = a.actualWage > 0 ? +(((a.actualWage - a.coverageBasis) / a.actualWage) * 100).toFixed(1) : 0
    const exposure = !enrolled && crossesThreshold
      ? +(a.actualWage * (SS_EMPLOYEE_RATE + SS_EMPLOYER_RATE)).toFixed(3)
      : a.coverageBasis < a.actualWage * 0.8
        ? +((a.actualWage - a.coverageBasis) * (SS_EMPLOYEE_RATE + SS_EMPLOYER_RATE)).toFixed(3)
        : 0
    return { ...a, perStatement: statements, crossesThreshold, crossesOnlyInAggregate, enrolled, gapPct, exposure, overridden: a.overridden || !!localOv }
  }), [overrides])

  const filtered = rows.filter((r) => {
    if (siteFilter !== 'all' && r.siteId !== siteFilter) return false
    if (statusFilter === 'warning' && !r.warning) return false
    if (statusFilter === 'aggOnly' && !r.crossesOnlyInAggregate) return false
    if (statusFilter === 'overridden' && !r.overridden) return false
    if (search.trim() && !r.name.includes(search) && !r.jobNo.includes(search)) return false
    return true
  })

  // PRD-INV-9 — the KPI band totals the filtered cohort the table shows, not the
  // whole population, and declares the row count it was computed over.
  const kpi = useMemo(() => ({
    assessed: filtered.length,
    warnings: filtered.filter((r) => r.warning).length,
    aggOnly: filtered.filter((r) => r.crossesOnlyInAggregate).length,
    unenrolledCrossing: filtered.filter((r) => !r.enrolled && r.crossesThreshold).length,
    overridden: filtered.filter((r) => r.overridden).length,
    exposure: +filtered.reduce((s, r) => s + r.exposure, 0).toFixed(3),
    empShare: +filtered.reduce((s, r) => s + r.employeeShare, 0).toFixed(3),
    emplrShare: +filtered.reduce((s, r) => s + r.employerShare, 0).toFixed(3),
  }), [filtered])

  const selected = rows.find((r) => r.jobNo === selectedJobNo) ?? null
  const shdSite = siteById('SHD')

  const bySite = useMemo(() => SITES.map((s) => {
    const siteRows = rows.filter((r) => r.siteId === s.id)
    return {
      site: s,
      assessed: siteRows.length,
      warnings: siteRows.filter((r) => r.warning).length,
      unenrolledCrossing: siteRows.filter((r) => !r.enrolled && r.crossesThreshold).length,
      exposure: +siteRows.reduce((s2, r) => s2 + r.exposure, 0).toFixed(3),
    }
  }).filter((x) => x.assessed > 0).sort((a, b) => b.exposure - a.exposure), [rows])

  const cols: Col<Row>[] = [
    {
      key: 'name', header: 'الموظف', sticky: true, render: (r) => (
        <button onClick={() => { setSelectedJobNo(r.jobNo); setForm({ enrolled: r.enrolled, reasonCode: OVERRIDE_REASONS[0].code, note: '' }) }} className="text-right hover:text-blue-700">
          <div className="font-bold text-slate-800">{r.name}</div>
          <Code className="text-[10px] text-slate-400">{r.jobNo}</Code>
        </button>
      ),
    },
    { key: 'site', header: 'الموقع', render: (r) => <Badge tone={siteById(r.siteId).tone}>{siteById(r.siteId).name}</Badge> },
    {
      key: 'perStatement', header: 'الأيام حسب الكشف', width: '140px', render: (r) => (
        <div className="flex flex-wrap gap-1">
          {r.perStatement.map((s, i) => (
            <span key={i} title={s.label} className={`num text-[10px] font-bold rounded px-1.5 py-0.5 border ${s.days < SS_MIN_DAYS ? 'bg-slate-50 text-slate-500 border-slate-200' : 'bg-blue-50 text-blue-700 border-blue-200'}`}>{s.days}</span>
          ))}
        </div>
      ),
    },
    {
      key: 'total', header: 'الإجمالي المجمّع', sub: '§4.5', numeric: true, total: (rs) => <Num value={rs.reduce((s, r) => s + r.daysAcrossStatements, 0)} kind="int" tone="total" />,
      render: (r) => <WhyThisNumber value={r.daysAcrossStatements} kind="num" steps={buildTrace(r)} />,
    },
    {
      key: 'crosses', header: <>تجاوز <Num value={SS_MIN_DAYS} kind="int" /> يوماً</>, align: 'center', render: (r) => (
        r.crossesThreshold
          ? <Badge tone={r.crossesOnlyInAggregate ? 'amber' : 'emerald'}>{r.crossesOnlyInAggregate ? 'تجاوز بالتجميع فقط' : 'يتجاوز'}</Badge>
          : <Badge tone="slate">ضمن الحد</Badge>
      ),
    },
    { key: 'enrolled', header: 'حالة الاشتراك', align: 'center', render: (r) => <Badge tone={r.enrolled ? 'emerald' : 'red'}>{r.enrolled ? 'مشترك' : 'غير مشترك'}</Badge> },
    { key: 'basis', header: 'أساس التغطية', numeric: true, total: (rs) => <Num value={rs.reduce((s, r) => s + r.coverageBasis, 0)} kind="money" tone="total" />, render: (r) => <Num value={r.coverageBasis} kind="money" /> },
    { key: 'actual', header: 'الأجر الفعلي', numeric: true, render: (r) => <Num value={r.actualWage} kind="money" /> },
    { key: 'gap', header: 'الفارق', numeric: true, render: (r) => <Num value={r.gapPct} kind="num" dp={1} suffix="%" tone={r.gapPct > 20 ? 'bad' : 'plain'} /> },
    { key: 'emp', header: 'حصة العامل', numeric: true, total: (rs) => <Num value={rs.reduce((s, r) => s + r.employeeShare, 0)} kind="money" tone="total" />, render: (r) => <Num value={r.employeeShare} kind="money" /> },
    { key: 'emplr', header: 'حصة صاحب العمل', numeric: true, total: (rs) => <Num value={rs.reduce((s, r) => s + r.employerShare, 0)} kind="money" tone="total" />, render: (r) => <Num value={r.employerShare} kind="money" tone="muted" /> },
    {
      key: 'warn', header: 'تنبيه', render: (r) => r.warning
        ? <span className="flex items-center gap-1 text-[10px] text-red-700 font-semibold"><AlertTriangle className="w-3 h-3 shrink-0" />{r.warning}</span>
        : <span className="text-slate-300">—</span>,
    },
    { key: 'ov', header: 'تجاوز يدوي', align: 'center', render: (r) => r.overridden ? <Badge tone="purple">متجاوز</Badge> : <span className="text-slate-300">—</span> },
  ]

  function submitOverride() {
    if (!selected) return
    setOverrides((o) => ({ ...o, [selected.jobNo]: { enrolled: form.enrolled, reasonCode: form.reasonCode, note: form.note } }))
    setSavedFlash(true)
    setTimeout(() => setSavedFlash(false), 1800)
  }

  return (
    <Page
      screen={screen}
      icon={<ShieldCheck className="w-4 h-4" />}
      toolbar={
        <>
          <Control label={<Search className="w-3 h-3" />}>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو الرقم الوظيفي"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 w-44" />
            {search && <button onClick={() => setSearch('')}><X className="w-3 h-3 text-slate-400" /></button>}
          </Control>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="all">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Segmented
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'warning', label: 'تنبيهات فقط' },
              { value: 'aggOnly', label: 'تجاوز بالتجميع فقط' },
              { value: 'overridden', label: 'متجاوَز' },
            ]}
          />
        </>
      }
    >
      <Callout className="shrink-0" tone="amber" icon={<ShieldAlert className="w-4 h-4" />} title={`الأيام تُجمَّع عبر الكشوف قبل أي حكم (BR-9b)`}
        right={<RefTag>BR-9b</RefTag>}>
        عامل بـ <Num value={9} kind="int" /> أيام على كشف و<Num value={8} kind="int" /> أيام على كشف آخر بنفس الشهر التقويمي = <Num value={17} kind="int" bold /> يوماً مجمَّعاً — يتجاوز حد الاشتراك (<Num value={SS_MIN_DAYS} kind="int" /> يوماً) رغم أن كل كشف منفرد دونه.
        هذا التجميع لم يكن يحدث بملفات الإكسل السابقة: <b><Num value={shdSite.headcount} kind="int" bold /> عامل حشد موسمي بلا اشتراك ضمان اجتماعي إطلاقاً</b> في موقع {shdSite.name}.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        <KpiCard label="عمّال مقيَّمون" value={<Num value={kpi.assessed} kind="int" />} icon={<Users className="w-4 h-4" />} tone="blue" context={<>من <Num value={rows.length} kind="int" bold /> حالة</>} />
        <KpiCard label="تنبيهات" value={<Num value={kpi.warnings} kind="int" tone="bad" />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context={<RowCount n={kpi.assessed} label="حالة معروضة" />} />
        <KpiCard label="تجاوز بالتجميع فقط" value={<Num value={kpi.aggOnly} kind="int" />} icon={<ShieldAlert className="w-4 h-4" />} tone="amber" context="BR-9b" />
        <KpiCard label="غير مشترك رغم التجاوز" value={<Num value={kpi.unenrolledCrossing} kind="int" tone="bad" />} icon={<X className="w-4 h-4" />} tone="red" context={<RowCount n={kpi.assessed} label="حالة معروضة" />} />
        <KpiCard label="تجاوزات يدوية" value={<Num value={kpi.overridden} kind="int" />} icon={<CheckCircle2 className="w-4 h-4" />} tone="purple" />
        <KpiCard label="إجمالي حصة العامل" value={<Num value={kpi.empShare} kind="money" />} icon={<ShieldCheck className="w-4 h-4" />} tone="blue" context={<RowCount n={kpi.assessed} label="حالة معروضة" />} />
        <KpiCard label="التعرض المالي التقديري" value={<Num value={kpi.exposure} kind="money" tone="bad" />} icon={<AlertTriangle className="w-4 h-4" />} tone="orange" context={<RowCount n={kpi.assessed} label="حالة معروضة" />} />
      </div>

      <Card className="shrink-0" title="التعرض حسب الموقع" icon={<ShieldAlert className="w-3.5 h-3.5" />} dense bodyClass="p-0">
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 divide-x divide-x-reverse divide-slate-100">
          {bySite.map((b) => (
            <button key={b.site.id} onClick={() => setSiteFilter(b.site.id)}
              className={`p-2.5 text-right hover:bg-slate-50 transition ${siteFilter === b.site.id ? 'bg-blue-50/60' : ''}`}>
              <div className="flex items-center gap-1.5">
                <Badge tone={b.site.tone} dot>{b.site.name}</Badge>
              </div>
              <div className="grid grid-cols-3 gap-1 mt-1.5 text-center">
                <div><div className="text-[9px] text-slate-400">مقيَّم</div><Num value={b.assessed} kind="int" className="block text-xs font-bold" /></div>
                <div><div className="text-[9px] text-slate-400">تنبيه</div><Num value={b.warnings} kind="int" tone={b.warnings ? 'bad' : 'muted'} className="block text-xs font-bold" /></div>
                <div><div className="text-[9px] text-slate-400">غير مشترك</div><Num value={b.unenrolledCrossing} kind="int" tone={b.unenrolledCrossing ? 'bad' : 'muted'} className="block text-xs font-bold" /></div>
              </div>
              <Num value={b.exposure} kind="money" tone={b.exposure ? 'bad' : 'muted'} className="block text-[11px] font-bold mt-1" />
            </button>
          ))}
        </div>
      </Card>

      <Card title="تقدير الضمان الاجتماعي — تجميع الأيام عبر الكشوف" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="BR-9b · §5.5.6" dense bodyClass="p-0" className="flex-1 min-h-0"
        footer={<RowCount n={filtered.length} label="حالة مقيَّمة" />}>
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(r) => r.jobNo}
          selectedKey={selectedJobNo ?? undefined}
          onRowClick={(r) => { setSelectedJobNo(r.jobNo); setForm({ enrolled: r.enrolled, reasonCode: OVERRIDE_REASONS[0].code, note: '' }) }}
          rowTone={(r) => !r.enrolled && r.crossesThreshold ? 'danger' : r.warning ? 'warn' : r.overridden ? 'info' : undefined}
          footer
          countLabel="حالة"
        />
      </Card>

      <Drawer open={!!selected} onClose={() => setSelectedJobNo(null)} title={selected ? `${selected.name} — ${selected.jobNo}` : ''} icon={<ShieldCheck className="w-4 h-4" />}>
        {selected && (
          <>
            <Card title="سلسلة الاستهداف" dense bodyClass="p-2.5">
              <ScopeChain chain={[siteById(selected.siteId).name, 'نوع الدوام', selected.enrolled ? 'مشترك' : 'غير مشترك']} />
            </Card>
            <Card title="الأيام حسب كل كشف" dense bodyClass="p-0">
              <ol className="divide-y divide-slate-100">
                {selected.perStatement.map((s, i) => (
                  <li key={i} className="px-3 py-1.5 flex items-center justify-between text-xs">
                    <span className="text-slate-600">{s.label}</span>
                    <Num value={s.days} kind="int" bold />
                  </li>
                ))}
                <li className="px-3 py-1.5 flex items-center justify-between text-xs bg-slate-50 font-bold">
                  <span>الإجمالي المجمّع (BR-9b)</span>
                  <Num value={selected.daysAcrossStatements} kind="int" tone="total" />
                </li>
              </ol>
            </Card>
            <Card title="الوعاء والحصص" dense bodyClass="p-2.5 space-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-slate-500">أساس التغطية</span><Num value={selected.coverageBasis} kind="money" /></div>
              <div className="flex justify-between"><span className="text-slate-500">الأجر الفعلي</span><Num value={selected.actualWage} kind="money" /></div>
              <div className="flex justify-between"><span className="text-slate-500">حصة العامل (7.50%)</span><Num value={selected.employeeShare} kind="money" /></div>
              <div className="flex justify-between"><span className="text-slate-500">حصة صاحب العمل (14.25%)</span><Num value={selected.employerShare} kind="money" tone="muted" /></div>
              {selected.warning && <p className="text-[11px] text-red-600 font-semibold pt-1 border-t border-slate-100">{selected.warning}</p>}
            </Card>
            <Card title="تجاوز القرار (بسبب موثَّق)" icon={<CheckCircle2 className="w-3.5 h-3.5" />} refId="FR-PAY-1" dense bodyClass="p-2.5 space-y-2">
              <Field label="القرار">
                <Select value={form.enrolled ? '1' : '0'} onChange={(e) => setForm((f) => ({ ...f, enrolled: e.target.value === '1' }))}>
                  <option value="1">تثبيت الاشتراك (مشترك)</option>
                  <option value="0">تثبيت عدم الاشتراك (غير مشترك)</option>
                </Select>
              </Field>
              <Field label="سبب التجاوز" required>
                <Select value={form.reasonCode} onChange={(e) => setForm((f) => ({ ...f, reasonCode: e.target.value }))}>
                  {OVERRIDE_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                </Select>
              </Field>
              <Field label="ملاحظة">
                <Textarea value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="تفاصيل إضافية…" />
              </Field>
              <div className="flex items-center gap-2 pt-1">
                <Button variant="primary" onClick={submitOverride}>حفظ التجاوز</Button>
                {savedFlash && <span className="text-emerald-600 text-[11px] font-semibold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> تم الحفظ</span>}
              </div>
            </Card>
          </>
        )}
      </Drawer>
    </Page>
  )
}
