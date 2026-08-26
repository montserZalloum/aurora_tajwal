import { useState } from 'react'
import { CalendarPlus, Flag, Landmark, Wallet, Briefcase, Layers3 } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Segmented } from '../../ui/Tabs'
import { ReadOnly, Stat } from '../../ui/Field'
import { SITES } from '../../data/core'
import { WORK_PACKAGES, type WorkPackage } from '../../data/billing'
import { employeesBySite, type Employee } from '../../data/employees'
import { seeded } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'

const SHD = SITES.find((s) => s.id === 'SHD')!
const POPULATION = employeesBySite('SHD')
const PACKAGES = WORK_PACKAGES.filter((wp) => wp.clientId === SHD.client)

// ── Mobilisation advance batch — issued at cycle start, screen-local ──
type BatchRow = { jobNo: string; name: string; amount: number; voucherNo: string }
const ADVANCE_BATCH: BatchRow[] = POPULATION.slice(0, 18).map((e, i) => {
  const rnd = seeded(Number(e.jobNo) * 5 + 1)
  return { jobNo: e.jobNo, name: e.name, amount: Math.round((80 + rnd() * 220) / 10) * 10, voucherNo: `VCH-MOB-${300 + i}` }
})
const batchTotal = ADVANCE_BATCH.reduce((a, r) => a + r.amount, 0)

// ── Cycle span: the real 13 Apr – 17 May reference cycle ──
const CYCLE_START = '2026-04-13'
const CYCLE_END_FIXED = '2026-05-17'
const APR_DAYS = 18 // 13..30 Apr
const MAY_DAYS = 17 // 1..17 May
const TOTAL_DAYS = APR_DAYS + MAY_DAYS // 35

const MARKS: { dayIndex: number; date: string; label: string; tone: 'blue' | 'amber' | 'emerald' }[] = [
  { dayIndex: 0, date: '13 أبريل', label: 'بدء الدورة + دفعة سلف المباشرة', tone: 'blue' },
  { dayIndex: APR_DAYS - 1, date: '30 أبريل / 1 مايو', label: 'إقفال محاسبي لشهر أبريل — الدورة مستمرة', tone: 'amber' },
  { dayIndex: TOTAL_DAYS - 1, date: '17 مايو', label: 'نهاية الدورة — تسوية واحدة', tone: 'emerald' },
]

// ── Per-month-half settlement halves ──
const APR_NET = 62_180.256
const MAY_NET = 41_960.789
/** TRUNC(net,2) — cut, never rounded (PRD-INV-6), applied ONCE on the assembled
 *  settlement rather than on each monthly half. See P-12 for the full assembly. */
const trunc2 = (n: number) => Math.trunc(+(n * 100).toFixed(6)) / 100
const SUM_BEFORE_TRUNC = +(APR_NET + MAY_NET).toFixed(3)
const SETTLEMENT_NET = trunc2(SUM_BEFORE_TRUNC)
const TRUNC_REMAINDER = +(SUM_BEFORE_TRUNC - SETTLEMENT_NET).toFixed(3)

const popCols: Col<Employee>[] = [
  { key: 'jobNo', header: 'الرقم الوظيفي', render: (e) => <Code>{e.jobNo}</Code> },
  { key: 'name', header: 'الاسم', render: (e) => e.name },
  { key: 'dept', header: 'القسم', render: (e) => e.department },
  { key: 'title', header: 'المسمى', render: (e) => e.jobTitle },
  { key: 'mob', header: 'تاريخ المباشرة', render: (e) => <Code className="text-slate-500">{fmtDate(e.hireDate)}</Code> },
]

const pkgCols: Col<WorkPackage>[] = [
  { key: 'id', header: 'حزمة العمل', render: (w) => <Code>{w.id}</Code> },
  { key: 'contract', header: 'العقد', render: (w) => <Code className="text-slate-500">{w.contractNo}</Code> },
  { key: 'po', header: 'أمر الشراء', render: (w) => <Code>{w.poNumber}</Code> },
  { key: 'title', header: 'العنوان', render: (w) => w.title },
  { key: 'span', header: 'المدة', render: (w) => <span className="flex flex-col text-[10px]"><Code>{fmtDate(w.from)}</Code><Code className="text-slate-400">{fmtDate(w.to)}</Code></span> },
  { key: 'budget', header: 'الموازنة', numeric: true, render: (w) => <Num value={w.budget} kind="money" dp={0} /> },
  { key: 'consumed', header: 'المستهلك', numeric: true, render: (w) => <Num value={w.consumed} kind="money" dp={0} tone={w.consumed > w.budget * 0.85 ? 'bad' : 'plain'} /> },
  { key: 'status', header: 'الحالة', render: (w) => <Badge tone={w.status === 'نشطة' ? 'emerald' : w.status === 'معلّقة' ? 'amber' : 'slate'}>{w.status}</Badge> },
]

const batchCols: Col<BatchRow>[] = [
  { key: 'jobNo', header: 'الرقم الوظيفي', render: (r) => <Code>{r.jobNo}</Code> },
  { key: 'name', header: 'الاسم', render: (r) => r.name },
  { key: 'amount', header: 'مبلغ الدفعة', numeric: true, render: (r) => <Num value={r.amount} kind="money" />, total: (rs) => <Num value={rs.reduce((a, r) => a + r.amount, 0)} kind="money" tone="total" /> },
  { key: 'voucher', header: 'رقم السند', render: (r) => <Code>{r.voucherNo}</Code> },
  { key: 'date', header: 'تاريخ الصرف', render: () => <Code className="text-slate-500">{fmtDate(CYCLE_START)}</Code> },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [endMode, setEndMode] = useState<'بتاريخ محدد' | 'بانتهاء العمل'>('بتاريخ محدد')

  return (
    <Page screen={screen} icon={<CalendarPlus className="w-4 h-4" />}>
      <Card className="shrink-0" title="إعلان الدورة" icon={<Flag className="w-3.5 h-3.5" />} refId="FR-PAY-16" dense bodyClass="p-3">
        <div className="grid grid-cols-4 gap-3">
          <ReadOnly label="تاريخ البدء" value={<Code className="font-bold">{fmtDate(CYCLE_START)}</Code>} />
          <div>
            <label className="lbl">نمط الانتهاء</label>
            <Segmented value={endMode} onChange={setEndMode} options={[{ value: 'بتاريخ محدد', label: 'بتاريخ محدد' }, { value: 'بانتهاء العمل', label: 'بانتهاء العمل' }]} />
          </div>
          <ReadOnly label="تاريخ الانتهاء"
            value={endMode === 'بتاريخ محدد'
              ? <Code className="font-bold">{fmtDate(CYCLE_END_FIXED)}</Code>
              : <Badge tone="amber">مفتوحة — بانتظار قرار الإغلاق</Badge>} />
          <ReadOnly label="النموذج" value={<Badge tone="purple">{SHD.profile}</Badge>} />
        </div>
        {endMode === 'بانتهاء العمل' && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-1.5 mt-2">
            في نمط «بانتهاء العمل» لا تاريخ نهائي مسبق — تُغلَق الدورة بقرار صريح من صاحب الصلاحية، ويستمر الإقفال المحاسبي الشهري عادياً حتى ذلك القرار (BR-19).
          </p>
        )}
      </Card>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="الشريحة السكانية" value={<Num value={SHD.headcount} kind="int" />} icon={<Briefcase className="w-4 h-4" />} tone="red" context={SHD.geo} />
        <KpiCard label="حزم العمل" value={<Num value={PACKAGES.length} kind="int" />} icon={<Layers3 className="w-4 h-4" />} tone="purple" />
        <KpiCard label="دفعة سلف المباشرة" value={<Num value={batchTotal} kind="money" dp={0} />} icon={<Wallet className="w-4 h-4" />} tone="amber" context={<RowCount n={ADVANCE_BATCH.length} label="مستفيد" />} />
        <KpiCard label="صافي التسوية الواحدة" value={<Num value={SETTLEMENT_NET} kind="money" tone="total" />} icon={<Landmark className="w-4 h-4" />} tone="blue" />
      </div>

      <Card className="shrink-0" title="الشريحة السكانية — موقع الشت داون (SHD)" refId="§5.4.4" dense footer={<RowCount n={POPULATION.length} label="موظف" />}>
        <p className="text-[11px] text-slate-500 px-3 pt-2">الرقم المعلَن للحشد الموسمي <Num value={SHD.headcount} kind="int" bold /> عاملاً (بطاقة العدد أعلاه) — الجدول عيّنة من مجمّع الموظفين التجريبي وليس الشريحة كاملة.</p>
        <DataTable cols={popCols} rows={POPULATION} rowKey={(e) => e.jobNo} />
      </Card>

      <Card className="shrink-0" title="حزم العمل وأوامر الشراء" refId="FR-BIL-9" dense footer={<RowCount n={PACKAGES.length} label="حزمة" />}>
        <DataTable cols={pkgCols} rows={PACKAGES} rowKey={(w) => w.id} footer countLabel="حزمة" />
      </Card>

      <Card className="shrink-0" title="دفعة السلف عند المباشرة" icon={<Wallet className="w-3.5 h-3.5" />} refId="FR-PAY-10" dense footer={<RowCount n={ADVANCE_BATCH.length} label="مستفيد" />}>
        <DataTable cols={batchCols} rows={ADVANCE_BATCH} rowKey={(r) => r.jobNo} footer countLabel="مستفيد" />
      </Card>

      <Card className="shrink-0" title="أنصاف الشهر — امتداد الدورة عبر شهرين تقويميين" icon={<CalendarPlus className="w-3.5 h-3.5" />} refId="BR-19 · §5.5.8" dense bodyClass="p-3">
        <p className="text-[11px] text-slate-500 mb-3">محور الأيام من اليسار لليمين حسب التاريخ (بغض النظر عن اتجاه الصفحة). الإقفال المحاسبي دائماً شهري؛ الصرف وحده ينتظر نهاية الدورة.</p>
        <div dir="ltr" className="relative">
          <div className="flex w-full h-9 rounded overflow-hidden border border-slate-300">
            <div className="bg-blue-100 flex items-center justify-center gap-1 text-[10px] font-bold text-blue-700" style={{ width: `${(APR_DAYS / TOTAL_DAYS) * 100}%` }}>
              نصف أبريل — <Num value={APR_DAYS} kind="int" /> يوماً
            </div>
            <div className="bg-amber-100 flex items-center justify-center gap-1 text-[10px] font-bold text-amber-700" style={{ width: `${(MAY_DAYS / TOTAL_DAYS) * 100}%` }}>
              نصف مايو — <Num value={MAY_DAYS} kind="int" /> يوماً
            </div>
          </div>
          <div className="relative h-14 mt-1">
            {MARKS.map((m, i) => (
              <div key={i} className="absolute top-0 flex flex-col items-center" style={{ left: `${(m.dayIndex / (TOTAL_DAYS - 1)) * 100}%`, transform: 'translateX(-50%)' }}>
                <span className={`w-2 h-2 rounded-full ${m.tone === 'blue' ? 'bg-blue-500' : m.tone === 'amber' ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                <span className="num text-[9px] text-slate-500 mt-0.5 whitespace-nowrap">{m.date}</span>
                <span className="text-[9px] text-slate-600 font-semibold whitespace-nowrap max-w-[110px] text-center mt-0.5">{m.label}</span>
              </div>
            ))}
          </div>
        </div>
        <Callout tone="amber" title="لماذا هذا الامتداد مهم" className="mt-3">
          هذا الامتداد بالذات (<Code>{fmtDate(CYCLE_START)}</Code> – <Code>{fmtDate(CYCLE_END_FIXED)}</Code>، أي عبر شهرين تقويميين) هو ما كسر تجميع أيام الضمان الاجتماعي في ملف العميل — عدّاد الأيام يجب أن يكون عدّاً مميَّزاً للأيام عبر كل الكشوف والفترات في الشهر، لا مجموعاً بسيطاً (§5.5.6).
        </Callout>
      </Card>

      <Card className="shrink-0" title="التسوية الواحدة" icon={<Landmark className="w-3.5 h-3.5" />} refId="§5.5.8" dense bodyClass="p-3">
        <div className="grid grid-cols-5 gap-3">
          <Stat label="صافي نصف أبريل (غير مقطوع)" value={<Num value={APR_NET} kind="money" />} />
          <Stat label="صافي نصف مايو (غير مقطوع)" value={<Num value={MAY_NET} kind="money" />} />
          <Stat label="المجموع قبل القطع" value={<Num value={SUM_BEFORE_TRUNC} kind="money" bold />} />
          <Stat label="صافي التسوية بعد القطع الواحد" value={<Num value={SETTLEMENT_NET} kind="money" tone="total" bold />} />
          <Stat label="باقي القطع (لا يُصرف ولا يُقرَّب)" value={<Num value={TRUNC_REMAINDER} kind="money" tone="muted" bold />} />
        </div>
        <p className="text-[11px] text-slate-500 mt-3">
          القسيمتان الشهريتان — وأي عقود متزامنة لنفس الشخص — تُجمَّعان في كيان «تسوية» واحد يحمل صافي الدفع الوحيد؛ يُطبَّق القطع <Code className="font-bold">TRUNC(net, 2)</Code> مرة واحدة على مستوى التسوية، لا على كل نصف على حدة — ولذلك يبقى النصفان أعلاه بصافيهما الكامل بثلاث خانات، ويظهر الباقي <Num value={TRUNC_REMAINDER} kind="money" bold /> د.أ صراحةً بدل أن يُقرَّب. تفصيل تجميع القسائم على مستوى الشخص في شاشة <Badge tone="slate">P-12 — تجميع التسوية</Badge>.
        </p>
      </Card>
    </Page>
  )
}
