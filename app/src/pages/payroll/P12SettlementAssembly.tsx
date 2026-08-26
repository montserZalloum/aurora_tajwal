import { useMemo, useState } from 'react'
import {
  Combine, Layers, Split, Users, Landmark, Scale, CheckCircle2, Search, X,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Tabs'
import { Drawer } from '../../ui/Modal'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { buildPayslip } from '../../data/payroll'
import { employeeByJobNo } from '../../data/employees'
import { siteById } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

// ── Screen-specific fake data: the `settlement` aggregate (§3.2.6, §5.5.8) ──
// buildPayslip() gives per-contract slips; the assembly across free-date-cycle
// halves and concurrent-contract siblings, plus the single TRUNC, is built here.

type SlipRef = {
  id: string; label: string; period: string; siteId: string; department: string
  contractId: string; gross: number; deductions: number; net: number
}

type LevelAdjustment = { label: string; amount: number; note: string; ruleRef: string }

type AssemblyKind = 'شهري بسيط' | 'أنصاف دورة حرة' | 'عقود متزامنة'

type SettlementCase = {
  id: string; jobNo: string; name: string; assemblyKind: AssemblyKind; cycleLabel: string
  slips: SlipRef[]; levelAdjustments: LevelAdjustment[]; isReference?: boolean
}

const trunc2 = (n: number) => Math.trunc(+(n * 100).toFixed(6)) / 100

function simpleCase(jobNo: string): SettlementCase {
  const p = buildPayslip(jobNo)
  return {
    id: `STL-2026-${jobNo}`, jobNo, name: p.name, assemblyKind: 'شهري بسيط', cycleLabel: 'دورة شهرية عادية — آب 2026',
    slips: [{ id: p.id, label: 'القسيمة الشهرية الوحيدة', period: p.period, siteId: p.siteId, department: p.department, contractId: p.contractId, gross: p.gross, deductions: p.deductions, net: p.net }],
    levelAdjustments: [],
  }
}

function concurrentCase(jobNo: string, secondDept: string, secondSiteId: string, secondContractId: string, rate2: number, days2: number): SettlementCase {
  const p = buildPayslip(jobNo)
  const gross2 = +(days2 * rate2 + 25).toFixed(3)
  return {
    id: `STL-2026-${jobNo}`, jobNo, name: p.name, assemblyKind: 'عقود متزامنة', cycleLabel: 'عقدان متزامنان — نفس الشهر التقويمي',
    slips: [
      { id: p.id, label: 'العقد الأول — الرئيسي (يحمل الاستقطاعات الشخصية)', period: p.period, siteId: p.siteId, department: p.department, contractId: p.contractId, gross: p.gross, deductions: p.deductions, net: p.net },
      { id: `${p.id}-2`, label: 'العقد الثاني', period: p.period, siteId: secondSiteId, department: secondDept, contractId: secondContractId, gross: gross2, deductions: 0, net: gross2 },
    ],
    levelAdjustments: [],
  }
}

const SHD_CASE: SettlementCase = {
  id: 'STL-2026-SHD-80105', jobNo: '80105', name: 'رامي عوض أبو زيد',
  assemblyKind: 'أنصاف دورة حرة', cycleLabel: 'الشت داون (حشد موسمي) — دورة حرة 13/4 – 17/5/2026',
  isReference: true,
  slips: [
    { id: 'PS-2026-04H-80105', label: 'نصف نيسان (13–30 أبريل — 16 يوم عمل)', period: 'نيسان 2026', siteId: 'SHD', department: 'اللحام', contractId: 'CNT-80105-1', gross: 190.000, deductions: 0, net: 190.000 },
    { id: 'PS-2026-05H-80105', label: 'نصف أيار (1–17 مايو — 15 يوم عمل)', period: 'أيار 2026', siteId: 'SHD', department: 'اللحام', contractId: 'CNT-80105-1', gross: 175.077, deductions: 0, net: 175.077 },
  ],
  levelAdjustments: [
    {
      label: 'استقطاع ضمان اجتماعي محجوز', amount: 24.750,
      note: '31 يوماً مجمّعاً عبر النصفين (16 + 15) — يتجاوز حد الاشتراك (15 يوماً) رغم أن كل نصف منفرد دونه. لم يكن هذا مسجَّلاً بأي كشف إكسل سابق. يُحجز الاستقطاع ويُرحَّل عند تشغيل الفترة المحاسبية الأساسية.',
      ruleRef: 'BR-9b · §5.5.6',
    },
  ],
}

const CASES: SettlementCase[] = [
  SHD_CASE,
  concurrentCase('80017', 'المغاسل', 'AMCO', 'CNT-80017-2', 9.200, 19),
  concurrentCase('80835', 'المناولة', 'GLD', 'CNT-80835-2', 25.000, 9),
  concurrentCase('81061', 'المناولة', 'GLD', 'CNT-81061-2', 20.000, 9),
  simpleCase('80088'), simpleCase('80092'), simpleCase('80115'),
  simpleCase('80122'), simpleCase('80127'), simpleCase('80134'),
]

/** The 456-worker shutdown settlement, batch level — the reference figure §5.5.8 names. */
const SHUTDOWN_BATCH = { workers: 456, total: 165604.870, avgPerWorker: +(165604.870 / 456).toFixed(3) }

function buildTrace(c: SettlementCase, sumNet: number, netPayable: number): TraceStep[] {
  const steps: TraceStep[] = c.slips.map((s) => ({ layer: 'مدخل', label: s.label, detail: `${siteById(s.siteId).name} — ${s.department} — ${s.period}`, value: s.net, ruleRef: '§3.2.6' }))
  c.levelAdjustments.forEach((a) => steps.push({ layer: 'تجاوز', label: a.label, detail: a.note, value: -a.amount, ruleRef: a.ruleRef }))
  steps.push({ layer: 'قالب', label: 'جمع كل القسائم المكوّنة لهذا الشخص', detail: 'أنصاف الدورة الحرة وأخوة العقود المتزامنة معاً — كيان settlement واحد', value: sumNet })
  steps.push({ layer: 'ناتج', label: 'TRUNC(net, 2) — مرة واحدة، هنا فقط', detail: `الباقي بعد القطع = ${(sumNet - netPayable).toFixed(3)} د.أ — لا يُقرَّب أبداً`, value: netPayable, ruleRef: 'BR-13 · PRD-INV-6' })
  return steps
}

function AssemblyDetail({ c }: { c: SettlementCase }) {
  const slipSum = +c.slips.reduce((s, x) => s + x.net, 0).toFixed(3)
  const adjSum = +c.levelAdjustments.reduce((s, x) => s + x.amount, 0).toFixed(3)
  const sumNet = +(slipSum - adjSum).toFixed(3)
  const netPayable = trunc2(sumNet)
  const remainder = +(sumNet - netPayable).toFixed(3)
  const employee = employeeByJobNo(c.jobNo)

  return (
    <div className="space-y-3">
      <Card title="القسائم المكوِّنة (قبل القطع)" icon={<Layers className="w-3.5 h-3.5" />} refId="§5.5.8" dense bodyClass="p-0">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-slate-50 text-[10px] text-slate-500 border-b border-slate-200">
              <th className="text-right p-2">القسيمة</th><th className="text-right p-2">الموقع / القسم</th>
              <th className="text-left p-2">الاستحقاق</th><th className="text-left p-2">الاستقطاع</th><th className="text-left p-2">الصافي (غير مقطوع)</th>
            </tr>
          </thead>
          <tbody>
            {c.slips.map((s) => (
              <tr key={s.id} className="border-b border-slate-100">
                <td className="p-2"><div className="font-semibold text-slate-700">{s.label}</div><Code className="text-[9px] text-slate-400">{s.id} · {s.contractId}</Code></td>
                <td className="p-2 text-slate-500">{siteById(s.siteId).name} — {s.department}</td>
                <td className="p-2 num text-left"><Num value={s.gross} kind="money" /></td>
                <td className="p-2 num text-left"><Num value={-s.deductions} kind="money" tone={s.deductions ? 'bad' : 'muted'} /></td>
                <td className="p-2 num text-left"><Num value={s.net} kind="money" bold /></td>
              </tr>
            ))}
            {c.levelAdjustments.map((a, i) => (
              <tr key={i} className="border-b border-slate-100 bg-amber-50/50">
                <td className="p-2" colSpan={4}>
                  <div className="font-semibold text-amber-800 flex items-center gap-1"><RefTag>{a.ruleRef}</RefTag>{a.label}</div>
                  <div className="text-[10px] text-amber-700 leading-snug mt-0.5">{a.note}</div>
                </td>
                <td className="p-2 num text-left"><Num value={-a.amount} kind="money" tone="bad" bold /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold">
              <td className="p-2" colSpan={4}>مجموع الصافي — قبل القطع (كل قسيمة على حدة، بلا تقريب)</td>
              <td className="p-2 num text-left"><Num value={sumNet} kind="money" dp={3} className="text-blue-700" /></td>
            </tr>
          </tfoot>
        </table>
      </Card>

      <Card title="القطع الواحد — TRUNC(net, 2)" icon={<Scale className="w-3.5 h-3.5" />} refId="BR-13 · PRD-INV-6" dense bodyClass="p-3">
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="p-2 rounded bg-slate-50 border border-slate-200">
            <div className="micro">المجموع قبل القطع</div>
            <Num value={sumNet} kind="money" dp={3} className="block text-sm font-bold mt-1" />
          </div>
          <div className="p-2 rounded bg-blue-50 border border-blue-200">
            <div className="micro">تعليمة الصرف — بعد القطع</div>
            <WhyThisNumber value={netPayable} kind="money" steps={buildTrace(c, sumNet, netPayable)} className="justify-center mt-1" />
          </div>
          <div className="p-2 rounded bg-amber-50 border border-amber-200">
            <div className="micro">باقي القطع (لا يُصرف ولا يُقرَّب)</div>
            <Num value={remainder} kind="money" dp={3} tone="muted" className="block text-sm font-bold mt-1" />
          </div>
        </div>
        <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
          القطع يُطبَّق <b>مرة واحدة فقط</b>، هنا على المجموع المجمَّع — وليس على كل قسيمة على حدة (وإلا لتكرر القطع مرتين في حالة أنصاف الدورة الحرة). كل قسيمة أعلاه محفوظة بصافيها الكامل قبل القطع؛ الباقي <Num value={remainder} kind="money" dp={3} bold /> د.أ لا يُصرف ولا يُقرَّب — يبقى أثراً محاسبياً فقط.
        </p>
        <div className="mt-2 text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap border-t border-slate-100 pt-2">
          <RowCount n={c.slips.length} label="قسيمة مكوِّنة" />
          <span className="text-slate-300">·</span>
          <span>عدد مرات تطبيق TRUNC على هذه التسوية: <Num value={1} kind="int" bold /></span>
        </div>
      </Card>

      <Card title="تعليمة الصرف" icon={<Landmark className="w-3.5 h-3.5" />} refId="FR-PAY-17" dense bodyClass="p-3">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">القناة</span><Badge tone="blue">{employee?.channel ?? 'حوالة بنكية'}</Badge></div>
          <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">البنك</span><span>{employee?.bank ?? '—'}</span></div>
          <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">عدد القسائم المجمَّعة</span><Num value={c.slips.length} kind="int" /></div>
          <div className="flex justify-between border-b border-dotted border-slate-200 py-1"><span className="text-slate-500">المبلغ النهائي</span><Num value={netPayable} kind="money" tone="total" bold /></div>
        </div>
        <p className="text-[10px] text-slate-500 mt-2">تعليمة صرف واحدة لكل شخص — تُغلق كل القسائم أعلاه معاً، سواء كانت أنصاف دورة حرة أو أخوة عقود متزامنة (§5.5.8).</p>
      </Card>
    </div>
  )
}

function Body({ screen }: { screen: ScreenDef }) {
  const [kindFilter, setKindFilter] = useState<'all' | AssemblyKind>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(SHD_CASE.id)
  const [approvedIds, setApprovedIds] = useState<string[]>([])

  const rows = useMemo(() => CASES.map((c) => {
    const slipSum = +c.slips.reduce((s, x) => s + x.net, 0).toFixed(3)
    const adjSum = +c.levelAdjustments.reduce((s, x) => s + x.amount, 0).toFixed(3)
    const sumNet = +(slipSum - adjSum).toFixed(3)
    const netPayable = trunc2(sumNet)
    const remainder = +(sumNet - netPayable).toFixed(3)
    const gross = +c.slips.reduce((s, x) => s + x.gross, 0).toFixed(3)
    const deductions = +(c.slips.reduce((s, x) => s + x.deductions, 0) + adjSum).toFixed(3)
    return { ...c, gross, deductions, sumNet, netPayable, remainder }
  }), [])

  const filtered = rows.filter((r) => {
    if (kindFilter !== 'all' && r.assemblyKind !== kindFilter) return false
    if (search.trim() && !r.name.includes(search) && !r.jobNo.includes(search)) return false
    return true
  })

  const selected = rows.find((r) => r.id === selectedId) ?? null

  // PRD-INV-9 — the KPI band totals the SAME filtered set the table shows and declares
  // its row count; a total that survives a filter change unchanged is the defect.
  const kpi = useMemo(() => ({
    count: filtered.length,
    grossSum: +filtered.reduce((s, r) => s + r.gross, 0).toFixed(3),
    payableSum: +filtered.reduce((s, r) => s + r.netPayable, 0).toFixed(3),
    remainderSum: +filtered.reduce((s, r) => s + r.remainder, 0).toFixed(3),
    multiSlip: filtered.filter((r) => r.slips.length > 1).length,
  }), [filtered])

  const cols: Col<typeof rows[number]>[] = [
    {
      key: 'name', header: 'الشخص', sticky: true, render: (r) => (
        <button onClick={() => setSelectedId(r.id)} className="text-right hover:text-blue-700">
          <div className="font-bold text-slate-800 flex items-center gap-1">
            {r.name}
            {r.isReference && <Badge tone="red">الحالة المرجعية</Badge>}
            {approvedIds.includes(r.id) && <Badge tone="emerald" dot>معتمدة</Badge>}
          </div>
          <Code className="text-[10px] text-slate-400">{r.jobNo} · {r.id}</Code>
        </button>
      ),
    },
    { key: 'kind', header: 'نوع التجميع', render: (r) => <Badge tone={r.assemblyKind === 'شهري بسيط' ? 'slate' : r.assemblyKind === 'عقود متزامنة' ? 'purple' : 'amber'}>{r.assemblyKind}</Badge> },
    { key: 'cycle', header: 'الدورة', render: (r) => <span className="text-[11px] text-slate-500">{r.cycleLabel}</span> },
    { key: 'n', header: 'عدد القسائم', align: 'center', render: (r) => <Num value={r.slips.length} kind="int" /> },
    { key: 'gross', header: 'الاستحقاق', numeric: true, total: (rs) => <Num value={rs.reduce((s, r) => s + r.gross, 0)} kind="money" tone="total" />, render: (r) => <Num value={r.gross} kind="money" /> },
    { key: 'ded', header: 'الاستقطاع', numeric: true, total: (rs) => <Num value={rs.reduce((s, r) => s + r.deductions, 0)} kind="money" tone="total" />, render: (r) => <Num value={-r.deductions} kind="money" tone="bad" /> },
    { key: 'sumNet', header: 'الصافي قبل القطع', sub: 'دقة 3 خانات', numeric: true, render: (r) => <Num value={r.sumNet} kind="money" dp={3} /> },
    {
      key: 'payable', header: 'تعليمة الصرف — بعد TRUNC', sub: 'BR-13', numeric: true,
      total: (rs) => <Num value={rs.reduce((s, r) => s + r.netPayable, 0)} kind="money" tone="total" />,
      render: (r) => <WhyThisNumber value={r.netPayable} kind="money" steps={buildTrace(r, r.sumNet, r.netPayable)} />,
    },
    { key: 'rem', header: 'الباقي', numeric: true, render: (r) => <Num value={r.remainder} kind="money" dp={3} tone="muted" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Combine className="w-4 h-4" />}
      toolbar={
        <>
          <Control label={<Search className="w-3 h-3" />}>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو الرقم الوظيفي"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 w-44" />
            {search && <button onClick={() => setSearch('')}><X className="w-3 h-3 text-slate-400" /></button>}
          </Control>
          <Segmented
            value={kindFilter}
            onChange={setKindFilter}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'شهري بسيط', label: 'شهري بسيط' },
              { value: 'أنصاف دورة حرة', label: 'أنصاف دورة حرة' },
              { value: 'عقود متزامنة', label: 'عقود متزامنة' },
            ]}
          />
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<Split className="w-4 h-4" />} title="P-12 ≠ P-7" right={<RefTag>§5.5.8</RefTag>}>
        <b>P-7 «التسويات»</b> يدير بنود التسوية الفردية (فروقات، تصحيحات، مكافآت) على مستوى القسيمة الواحدة.
        <b> P-12 «تجميع التسوية»</b> يجمّع <i>كل</i> قسائم الشخص — أنصاف دورة التواريخ الحرة والعقود المتزامنة معاً — في كيان <Code>settlement</Code> واحد، بتعليمة صرف واحدة وقطع (TRUNC) واحد. الشاشتان مختلفتان بالتصميم، لا بالتسمية فقط.
      </Callout>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiCard label="تسويات معروضة" value={<Num value={kpi.count} kind="int" />} icon={<Users className="w-4 h-4" />} tone="blue" context={<>من <Num value={rows.length} kind="int" bold /> تسوية</>} />
        <KpiCard label="متعددة القسائم" value={<Num value={kpi.multiSlip} kind="int" />} icon={<Layers className="w-4 h-4" />} tone="purple" context="أنصاف حرة أو عقود متزامنة" />
        <KpiCard label="إجمالي تعليمات الصرف" value={<Num value={kpi.payableSum} kind="money" />} icon={<Landmark className="w-4 h-4" />} tone="emerald" context={<RowCount n={kpi.count} label="تسوية معروضة" />} />
        <KpiCard label="إجمالي باقي القطع" value={<Num value={kpi.remainderSum} kind="money" dp={3} />} icon={<Scale className="w-4 h-4" />} tone="amber" context={<RowCount n={kpi.count} label="تسوية معروضة" />} />
        <KpiCard label="مرجع الشت داون" value={<Num value={SHUTDOWN_BATCH.total} kind="money" />} icon={<Combine className="w-4 h-4" />} tone="red" context={<>عن <Num value={SHUTDOWN_BATCH.workers} kind="int" /> عامل — §5.5.8</>} />
      </div>

      <Card className="shrink-0" title={<>الحالة المرجعية — الشت داون (<Num value={SHUTDOWN_BATCH.workers} kind="int" /> عامل، إجمالي تسوية الحشد الموسمي)</>} icon={<Combine className="w-3.5 h-3.5" />} refId="§5.5.8" dense bodyClass="p-3">
        <p className="text-[11px] text-slate-500 mb-2">دورة حرة واحدة (<Code>13/04/2026</Code> – <Code>17/05/2026</Code>) لكل عمال الشت داون؛ كل نصف شهر يُغلق محاسبياً مع شهره، لكن الصرف والتسوية ينتظران نهاية الدورة، فتُجمَّع كل قسائم كل عامل — بمن فيهم رامي عوض أبو زيد أدناه، وهو مثال حي واحد من <Num value={SHUTDOWN_BATCH.workers} kind="int" bold /> عاملاً — في تسوية واحدة.</p>
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="p-2 rounded bg-slate-50 border border-slate-200"><div className="micro">عدد العمال</div><Num value={SHUTDOWN_BATCH.workers} kind="int" className="block text-lg font-bold mt-1" /></div>
          <div className="p-2 rounded bg-blue-50 border border-blue-200"><div className="micro">إجمالي التسوية (بعد القطع)</div><Num value={SHUTDOWN_BATCH.total} kind="money" tone="total" className="block text-lg font-bold mt-1" /></div>
          <div className="p-2 rounded bg-slate-50 border border-slate-200"><div className="micro">متوسط الصافي للعامل</div><Num value={SHUTDOWN_BATCH.avgPerWorker} kind="money" className="block text-lg font-bold mt-1" /></div>
        </div>
      </Card>

      <Card title="التسويات المجمَّعة" icon={<Layers className="w-3.5 h-3.5" />} refId="§3.2.6" dense bodyClass="p-0" className="flex-1 min-h-0"
        footer={<RowCount n={filtered.length} label="تسوية" />}>
        <DataTable
          cols={cols}
          rows={filtered}
          rowKey={(r) => r.id}
          selectedKey={selectedId ?? undefined}
          onRowClick={(r) => setSelectedId(r.id)}
          rowTone={(r) => r.isReference ? 'warn' : r.slips.length > 1 ? 'info' : undefined}
          footer
          countLabel="تسوية"
        />
      </Card>

      <Drawer open={!!selected} onClose={() => setSelectedId(null)} title={selected ? `تجميع تسوية — ${selected.name}` : ''} icon={<Combine className="w-4 h-4" />} width="w-[560px]">
        {selected && (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <Code className="text-[10px] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">{selected.jobNo}</Code>
              <Badge tone={selected.assemblyKind === 'شهري بسيط' ? 'slate' : selected.assemblyKind === 'عقود متزامنة' ? 'purple' : 'amber'}>{selected.assemblyKind}</Badge>
              <Badge tone={approvedIds.includes(selected.id) ? 'emerald' : 'slate'} dot>
                {approvedIds.includes(selected.id) ? 'تعليمة الصرف معتمدة' : 'بانتظار الاعتماد'}
              </Badge>
              <span className="text-[11px] text-slate-500">{selected.cycleLabel}</span>
            </div>
            <AssemblyDetail c={selected} />
            <div className="flex items-center gap-2">
              {approvedIds.includes(selected.id) ? (
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  اعتُمدت تعليمة صرف واحدة بمبلغ <Num value={selected.netPayable} kind="money" bold />
                </span>
              ) : (
                <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={() => setApprovedIds((ids) => [...ids, selected.id])}>
                  اعتماد تعليمة الصرف
                </Button>
              )}
              <Button variant="secondary" onClick={() => setSelectedId(null)}>إغلاق</Button>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  return <Body screen={screen} />
}
