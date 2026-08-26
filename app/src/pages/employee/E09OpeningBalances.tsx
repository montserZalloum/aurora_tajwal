import { useState } from 'react'
import {
  Scale, Wallet, Vault, ShieldAlert, CalendarClock, ShieldCheck, FileWarning,
  CheckCircle2, TriangleAlert, Download, ArrowLeftRight, Search,
} from 'lucide-react'
import { seeded } from '../../lib/utils'
import { Page, Control } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Num, Code } from '../../ui/Num'
import { fmtDate } from '../../lib/format'
import { EMPLOYEES, ADVANCES, SETTLEMENTS, DUPLICATE_CANDIDATES, siteById, type Employee, type Advance } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data (§5.11 — migration & opening balances) ─────────── */

/** A representative cross-site sample used across the leave / insurance cards. */
const OB_SAMPLE: Employee[] = EMPLOYEES.filter((_, i) => i % 15 === 2).slice(0, 16)

/** Deterministic per-employee split of the aggregate leave balance into type + anchor. */
function leaveSplit(e: Employee) {
  const rnd = seeded(Number(e.jobNo) + 4021)
  const annual = +(e.leaveBalance * (0.55 + rnd() * 0.3)).toFixed(1)
  const sick = +(Math.max(0, 14 - rnd() * 14)).toFixed(1)
  const anchor = e.hireDate.slice(5) // MM-DD, repeats every contract year
  return { annual, sick, anchor }
}

/** Advances withheld against no voucher yet — «سلم لم توزع». */
type UnvoucheredRow = Advance & { gap: number }
const unvoucheredOf = (list: Advance[]): UnvoucheredRow[] =>
  list
    .map((a) => ({ ...a, gap: +(a.withheld - a.vouchered).toFixed(3) }))
    .filter((a) => a.gap > 0.5 || a.voucherNo === null)

const SUSPENSE_EMPLOYEES = EMPLOYEES.filter((e) => e.held && e.suspenseBalance > 0)

/** Anything mid-flight at the cutover instant — silently completes as nothing if not carried forward. */
const OPEN_TRANSFERS = SETTLEMENTS.filter((s) => s.category === 'نقل داخلي' && s.status !== 'مرحّلة')
const OPEN_REVIEWS = DUPLICATE_CANDIDATES.filter((d) => d.status === 'بانتظار المراجعة')

type ReconRow = {
  key: string
  label: string
  unit: 'money' | 'days'
  system: number
  control: number
  note: string
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [asOfDate, setAsOfDate] = useState('2026-08-01')
  const [selectedRecon, setSelectedRecon] = useState<string | null>(null)
  const [exportFlash, setExportFlash] = useState<string | null>(null)
  const [advanceFilter, setAdvanceFilter] = useState<'all' | 'open'>('all')

  // §5.11 — an opening balance is only «opening» up to the as-of date: plans opened
  // after it belong to the live system, not to the migration snapshot.
  const asOfAdvances = ADVANCES.filter((a) => a.requestedAt <= asOfDate)
  const unvouchered = unvoucheredOf(asOfAdvances)
  const excludedPlans = ADVANCES.length - asOfAdvances.length

  const totalWithheld = +asOfAdvances.reduce((s, a) => s + a.withheld, 0).toFixed(3)
  const totalUnvouchered = +unvouchered.reduce((s, a) => s + a.gap, 0).toFixed(3)
  const totalSuspense = +SUSPENSE_EMPLOYEES.reduce((s, e) => s + e.suspenseBalance, 0).toFixed(3)
  const totalAnnualLeaveSample = +OB_SAMPLE.reduce((s, e) => s + leaveSplit(e).annual, 0).toFixed(1)
  const totalInsuranceSample = +OB_SAMPLE.reduce((s, e) => s + e.insuranceWage, 0).toFixed(3)

  const RECON_ROWS: ReconRow[] = [
    { key: 'advances', label: 'خطط السلف — محتجز تراكمي', unit: 'money', system: totalWithheld, control: +(totalWithheld - 42.750).toFixed(3), note: 'الفارق ناتج عن خطة سلفة أُدخلت بعد إغلاق الجولة الأولى من الترحيل اليدوي ولم تُدرج بعد في ضبط العميل.' },
    { key: 'unvouchered', label: 'المحتجز غير المسند («سلم لم توزع»)', unit: 'money', system: totalUnvouchered, control: totalUnvouchered, note: 'لا فروقات — الرقمان مطابقان لكشف أمين الصندوق.' },
    { key: 'suspense', label: 'أمانات الموظفين الموقوفين', unit: 'money', system: totalSuspense, control: totalSuspense, note: 'لا فروقات — كل موظف «موقف» تم التحقق منه فردياً قبل الترحيل.' },
    { key: 'leave', label: 'رصيد الإجازة السنوية (عينة الأساس)', unit: 'days', system: totalAnnualLeaveSample, control: +(totalAnnualLeaveSample + 3.5).toFixed(1), note: 'العميل يحسب الرصيد من تاريخ التعيين مباشرة؛ فريق الترحيل استخدم بداية السنة التعاقدية الحالية — فارق منهجي وليس خطأ إدخال.' },
    { key: 'insurance', label: 'أجر التأمين المسجَّل شهرياً (عينة الأساس)', unit: 'money', system: totalInsuranceSample, control: +(totalInsuranceSample - 15.000).toFixed(3), note: 'موظف واحد ضمن العينة أُدخل بأجر تأمين قديم قبل آخر تعديل — يتطلب تصويب فردي.' },
  ]
  const tolerance = { money: 0.5, days: 0.5 }
  const reconWithStatus = RECON_ROWS.map((r) => {
    const diff = +(r.system - r.control).toFixed(3)
    const pass = Math.abs(diff) <= tolerance[r.unit]
    return { ...r, diff, pass }
  })
  const failCount = reconWithStatus.filter((r) => !r.pass).length

  const advancePlanRows = advanceFilter === 'open' ? asOfAdvances.filter((a) => a.paidInstallments < a.installments) : asOfAdvances

  const planCols: Col<Advance>[] = [
    { key: 'name', header: 'الموظف', sticky: true, render: (a) => <div><div className="font-bold text-slate-800">{a.name}</div><div className="text-[10px] text-slate-400">{siteById(a.siteId).name} · <Code>{a.jobNo}</Code></div></div> },
    { key: 'approved', header: 'المبلغ المعتمد', numeric: true, sub: 'د.أ', total: (rs) => <Num value={rs.reduce((s, a) => s + a.approved, 0)} kind="money" tone="total" />, render: (a) => <Num value={a.approved} kind="money" /> },
    { key: 'inst', header: 'الأقساط الكلية', numeric: true, align: 'center', render: (a) => <Num value={a.installments} kind="int" /> },
    { key: 'posted', header: 'أقساط مرحّلة', numeric: true, align: 'center', render: (a) => <Num value={a.paidInstallments} kind="int" tone="good" /> },
    { key: 'unposted', header: 'أقساط غير مرحّلة', numeric: true, align: 'center', render: (a) => <Num value={a.installments - a.paidInstallments} kind="int" tone={a.installments - a.paidInstallments > 0 ? 'bad' : 'muted'} /> },
    { key: 'withheld', header: 'المحتجز حتى الآن', numeric: true, sub: 'د.أ', total: (rs) => <Num value={rs.reduce((s, a) => s + a.withheld, 0)} kind="money" tone="total" />, render: (a) => <Num value={a.withheld} kind="money" /> },
    { key: 'vouchered', header: 'المسند بسند صرف', numeric: true, sub: 'د.أ', render: (a) => <Num value={a.vouchered} kind="money" /> },
    { key: 'voucher', header: 'رقم السند', render: (a) => a.voucherNo ? <Code>{a.voucherNo}</Code> : <Badge tone="red">بلا سند</Badge> },
    { key: 'status', header: 'الحالة', align: 'center', render: (a) => <Badge tone={a.status === 'مكتملة' ? 'emerald' : a.status === 'مرفوضة' ? 'red' : 'amber'} dot>{a.status}</Badge> },
  ]

  const unvoucheredCols: Col<UnvoucheredRow>[] = [
    { key: 'name', header: 'الموظف', sticky: true, render: (a) => <div><div className="font-bold text-slate-800">{a.name}</div><div className="text-[10px] text-slate-400">{siteById(a.siteId).name}</div></div> },
    { key: 'withheld', header: 'المحتجز', numeric: true, sub: 'د.أ', render: (a) => <Num value={a.withheld} kind="money" /> },
    { key: 'vouchered', header: 'المسند', numeric: true, sub: 'د.أ', render: (a) => <Num value={a.vouchered} kind="money" /> },
    { key: 'gap', header: 'الفجوة غير المسندة', numeric: true, sub: 'د.أ', total: (rs) => <Num value={rs.reduce((s, a) => s + a.gap, 0)} kind="money" tone="bad" />, render: (a) => <Num value={a.gap} kind="money" tone="bad" bold /> },
    { key: 'voucher', header: 'رقم السند', render: (a) => a.voucherNo ? <Code>{a.voucherNo}</Code> : <Badge tone="red">بلا سند</Badge> },
    { key: 'note', header: 'ملاحظة', render: (a) => <span className="text-[11px] text-slate-500">{a.note ?? 'سلم لم يوزَّع بعد'}</span> },
  ]

  const suspenseCols: Col<Employee>[] = [
    { key: 'name', header: 'الموظف', sticky: true, render: (e) => <div><div className="font-bold text-slate-800">{e.name}</div><div className="text-[10px] text-slate-400"><Code>{e.jobNo}</Code> · {siteById(e.siteId).name}</div></div> },
    { key: 'balance', header: 'رصيد الأمانة', numeric: true, sub: 'د.أ', total: (rs) => <Num value={rs.reduce((s, e) => s + e.suspenseBalance, 0)} kind="money" tone="bad" />, render: (e) => <Num value={e.suspenseBalance} kind="money" tone="bad" bold /> },
    { key: 'channel', header: 'قناة الصرف المسجَّلة', render: (e) => e.channel },
    { key: 'note', header: 'ملاحظة', render: () => <span className="text-[11px] text-slate-500">يُحتجز الصافي في حساب أمانات — لا يُصرف حتى إلغاء الإيقاف</span> },
  ]

  const leaveCols: Col<Employee>[] = [
    { key: 'name', header: 'الموظف', sticky: true, render: (e) => <div><div className="font-bold text-slate-800">{e.name}</div><div className="text-[10px] text-slate-400">{siteById(e.siteId).name}</div></div> },
    { key: 'hire', header: 'تاريخ التعيين', numeric: true, render: (e) => <Code>{fmtDate(e.hireDate)}</Code> },
    { key: 'anchor', header: 'مرساة السنة التعاقدية', numeric: true, render: (e) => <Code className="text-blue-700">{leaveSplit(e).anchor.split('-').reverse().join('/')}</Code> },
    { key: 'annual', header: 'رصيد سنوية', numeric: true, sub: 'يوم', total: (rs) => <Num value={rs.reduce((s, e) => s + leaveSplit(e).annual, 0)} kind="num" dp={1} tone="total" />, render: (e) => <Num value={leaveSplit(e).annual} kind="num" dp={1} /> },
    { key: 'sick', header: 'رصيد مرضية', numeric: true, sub: 'يوم', render: (e) => <Num value={leaveSplit(e).sick} kind="num" dp={1} /> },
  ]

  const insuranceCols: Col<Employee>[] = [
    { key: 'name', header: 'الموظف', sticky: true, render: (e) => <div><div className="font-bold text-slate-800">{e.name}</div><div className="text-[10px] text-slate-400">{siteById(e.siteId).name}</div></div> },
    { key: 'hire', header: 'تاريخ التعيين', numeric: true, render: (e) => <Code>{fmtDate(e.hireDate)}</Code> },
    { key: 'enrolled', header: 'مشترك بالضمان', align: 'center', render: (e) => <Badge tone={e.ssEnrolled ? 'emerald' : 'slate'} dot>{e.ssEnrolled ? 'مشترك' : 'غير مشترك'}</Badge> },
    { key: 'insWage', header: 'أجر التأمين المسجَّل', numeric: true, sub: 'د.أ', render: (e) => e.insuranceWage ? <Num value={e.insuranceWage} kind="money" /> : <span className="text-slate-300">—</span> },
    { key: 'actual', header: 'الأجر الشهري الفعلي', numeric: true, sub: 'د.أ', render: (e) => <Num value={e.monthlyWage} kind="money" /> },
    {
      key: 'variance', header: 'الفارق', numeric: true, sub: 'د.أ',
      render: (e) => {
        const diff = +(e.insuranceWage - e.monthlyWage).toFixed(3)
        return e.ssEnrolled ? <Num value={diff} kind="money" tone={Math.abs(diff) > e.monthlyWage * 0.15 ? 'bad' : 'plain'} /> : <span className="text-slate-300">—</span>
      },
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Scale className="w-4 h-4" />}
      actions={
        <Button
          variant="secondary" icon={<Download className="w-3.5 h-3.5" />}
          onClick={() => { setExportFlash('تم إعداد تقرير المطابقة — جاهز للتنزيل.'); window.setTimeout(() => setExportFlash(null), 3000) }}
        >
          تصدير تقرير المطابقة
        </Button>
      }
      toolbar={
        <>
          <Control label="تاريخ الأساس (as-of)">
            <input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none" />
          </Control>
          <span className="text-[10px] text-slate-400">
            جميع الأرصدة أدناه كما أُدخلت يدوياً حتى <Code>{fmtDate(asOfDate)}</Code> — لا استيراد آلي (FR-MIG-1)
          </span>
          {excludedPlans > 0 && (
            <Badge tone="amber">
              <Num value={excludedPlans} kind="int" /> خطة سلفة بعد تاريخ الأساس — خارج اللقطة
            </Badge>
          )}
          {exportFlash && <Callout tone="emerald" className="py-1 px-2 mr-auto"><span className="text-[11px] font-semibold">{exportFlash}</span></Callout>}
        </>
      }
    >
      <Callout className="shrink-0" tone="slate" icon={<FileWarning className="w-3.5 h-3.5" />} title="ترحيل يدوي — لا استيراد آلي للتاريخ (§5.11)">
        «سيتم ترحيل البيانات القديمة يدوياً — ما لم يتم تطبيقه لا يعنيني؛ المهم أن يكون النظام مرناً» — قرار العميل بتاريخ 16 آب. لذلك فإن استيراد التاريخ المحاسبي السابق آلياً <strong>خارج النطاق قصداً</strong> (FR-MIG-1 / FR-MIG-2)، والتقارير الممتدة عبر لحظة الترحيل (الربحية، سنة مقابل سنة، الأقدمية) تعمل ابتداءً من تاريخ الانطلاق فقط. الحد الأدنى الإلزامي للترحيل هو تاريخ التعيين لكل موظف — بدونه تعيد نهاية الخدمة (E-10) صفراً بصمت.
      </Callout>

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <KpiCard label="محتجز خطط السلف" value={<Num value={totalWithheld} kind="money" bold />} icon={<Wallet className="w-4 h-4" />} tone="blue" context={<>عبر <Num value={asOfAdvances.length} kind="int" /> خطة حتى تاريخ الأساس</>} />
        <KpiCard label="محتجز غير مسند" value={<Num value={totalUnvouchered} kind="money" bold />} icon={<ShieldAlert className="w-4 h-4" />} tone="amber" context="«سلم لم توزع»" />
        <KpiCard label="أمانات الموقوفين" value={<Num value={totalSuspense} kind="money" bold />} icon={<Vault className="w-4 h-4" />} tone="red" context={<><Num value={SUSPENSE_EMPLOYEES.length} kind="int" /> موظف محتجَز الصافي</>} />
        <KpiCard label="رصيد إجازة (عينة الأساس)" value={<Num value={totalAnnualLeaveSample} kind="num" dp={1} bold />} icon={<CalendarClock className="w-4 h-4" />} tone="purple" context={<>عبر <Num value={OB_SAMPLE.length} kind="int" /> موظفاً</>} />
        <KpiCard label="بنود مطابقة فاشلة" value={<Num value={failCount} kind="int" tone={failCount > 0 ? 'bad' : 'good'} bold />} icon={<TriangleAlert className="w-4 h-4" />} tone={failCount > 0 ? 'red' : 'emerald'} context={<>من <Num value={RECON_ROWS.length} kind="int" /> بنود</>} />
      </div>

      <Card className="shrink-0"
        title="خطط السلف الافتتاحية — على مستوى الخطة لا الرقم الواحد" icon={<Wallet className="w-3.5 h-3.5" />} refId="FR-MIG-1"
        actions={
          <div className="flex items-center gap-1 bg-slate-100 border border-slate-300 rounded p-0.5">
            <button onClick={() => setAdvanceFilter('all')} className={`px-2 py-1 rounded text-[11px] font-bold ${advanceFilter === 'all' ? 'bg-white shadow-sm text-blue-700' : 'text-slate-500'}`}>الكل</button>
            <button onClick={() => setAdvanceFilter('open')} className={`px-2 py-1 rounded text-[11px] font-bold ${advanceFilter === 'open' ? 'bg-white shadow-sm text-blue-700' : 'text-slate-500'}`}>غير مكتملة فقط</button>
          </div>
        }
        bodyClass="p-0"
        footer={<span className="text-[10px] text-slate-500">قاعدة النظام: الرصيد المتبقي يستثني الأقساط المستقبلية غير المرحّلة — التباس «<Num value={2650} kind="money" dp={0} /> د.أ متبقية» في التضامن نشأ من قراءتها كأقساط مستقبلية (BR-12).</span>}
      >
        <DataTable cols={planCols} rows={advancePlanRows} rowKey={(a) => a.id} footer countLabel="خطة سلفة" />
      </Card>

      <Card className="shrink-0"
        title="المحتجز غير المسنَد — «سلم لم توزع»" icon={<ShieldAlert className="w-3.5 h-3.5" />} refId="FR-MIG-1" bodyClass="p-0"
        footer={<span className="text-[10px] text-slate-500">نمط مطابق للحالة الموثقة في حشد الشت داون (نحو <Num value={6470} kind="money" dp={0} /> د.أ تاريخياً) — مبلغ محتجَز بلا سند صرف ليس سلفة ولا معدوماً؛ يُفتح كرصيد أمانات بسببه الخاص.</span>}
      >
        {unvouchered.length === 0
          ? <div className="p-3"><RowCount n={0} label="فجوة غير مسندة" /></div>
          : <DataTable cols={unvoucheredCols} rows={unvouchered} rowKey={(a) => a.id} footer countLabel="فجوة غير مسندة" />}
      </Card>

      <Card className="shrink-0" title="أمانات الموظفين الموقوفين عن الصرف" icon={<Vault className="w-3.5 h-3.5" />} refId="FR-PAY-17(b)" bodyClass="p-0">
        <DataTable cols={suspenseCols} rows={SUSPENSE_EMPLOYEES} rowKey={(e) => e.jobNo} footer countLabel="موظف موقوف" />
      </Card>

      <Card className="shrink-0"
        title="أرصدة الإجازات حسب النوع — بمرساة السنة التعاقدية" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="§5.5.4" bodyClass="p-0"
        footer={<span className="text-[10px] text-slate-500">المرساة = يوم/شهر التعيين ذاته يتكرر كل سنة تعاقدية؛ بدونها لا يمكن للرصيد أن يشيخ أو ينتهي أو يُدرَّج بشكل صحيح.</span>}
      >
        <DataTable cols={leaveCols} rows={OB_SAMPLE} rowKey={(e) => e.jobNo} footer countLabel="موظف" />
      </Card>

      <Card className="shrink-0" title="أجر التأمين المسجَّل وتاريخ التعيين" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="FR-MIG-2" bodyClass="p-0">
        <DataTable cols={insuranceCols} rows={OB_SAMPLE} rowKey={(e) => e.jobNo} footer countLabel="موظف" />
        <p className="text-[10px] text-slate-500 px-3 py-2 border-t border-slate-100">تاريخ الاشتراك الفعلي (إن اختلف عن تاريخ التعيين) يُدخل إضافياً إن تقرر أن الخدمة قبل الاشتراك تؤثر على مكافأة نهاية الخدمة — قرار معلَّق على تأكيد قانوني (DD-6، انظر E-10).</p>
      </Card>

      <Card className="shrink-0"
        title="بنود قيد الحركة عند لحظة الترحيل (in-flight)" icon={<ArrowLeftRight className="w-3.5 h-3.5" />} refId="§5.11"
        footer={<span className="text-[10px] text-slate-500">أي بند لم يُغلق قبل لحظة الترحيل يجب ترحيله بصراحة كحالة قائمة — وإلا اكتمل صمتاً كأنه لم يكن (§5.11، البند السادس من الحد الأدنى للترحيل).</span>}
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex items-center gap-1.5 mb-1.5">
              <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-[11px] font-bold text-slate-700">عمليات نقل داخلي مفتوحة («على راتبه»)</span>
            </div>
            {OPEN_TRANSFERS.length === 0
              ? <p className="text-[11px] text-slate-400">لا توجد عمليات نقل مفتوحة عند تاريخ الأساس.</p>
              : (
                <ul className="space-y-1">
                  {OPEN_TRANSFERS.map((s) => (
                    <li key={s.id} className="flex items-center justify-between text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                      <span className="font-semibold text-slate-700">{s.name} <span className="text-slate-400 font-normal">— {s.reason}</span></span>
                      <span className="flex items-center gap-2">
                        <Num value={s.amount} kind="money" />
                        <Badge tone="amber" dot>{s.status}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            <RowCount n={OPEN_TRANSFERS.length} label="عملية نقل مفتوحة" className="block mt-1.5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 mb-1.5">
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-[11px] font-bold text-slate-700">طلبات مراجعة دمج مفتوحة</span>
            </div>
            {OPEN_REVIEWS.length === 0
              ? <p className="text-[11px] text-slate-400">لا توجد طلبات دمج معلَّقة.</p>
              : (
                <ul className="space-y-1">
                  {OPEN_REVIEWS.map((d) => (
                    <li key={d.id} className="flex items-center justify-between text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                      <span className="font-semibold text-slate-700">{d.a.name} <span className="text-slate-400 font-normal">↔ {d.b.name}</span></span>
                      <span className="flex items-center gap-2">
                        <Code className="text-slate-400">{(d.score * 100).toFixed(0)}%</Code>
                        <Badge tone="amber" dot>{d.status}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            <RowCount n={OPEN_REVIEWS.length} label="طلب دمج معلَّق" className="block mt-1.5" />
          </div>
        </div>
      </Card>

      <Card className="shrink-0"
        title="المطابقة — إجمالي النظام مقابل ضبط العميل" icon={<Scale className="w-3.5 h-3.5" />} refId="FR-MIG-1" bodyClass="p-0"
        footer={<span className="text-[10px] text-slate-500">انقر على أي بند لعرض تفسير الفارق. تسامح المطابقة: ±<Num value={tolerance.money} kind="money" /> د.أ للمبالغ، ±<Num value={tolerance.days} kind="num" dp={1} /> يوم للأرصدة اليومية.</span>}
      >
        <DataTable
          cols={[
            { key: 'label', header: 'البند', sticky: true, render: (r: typeof reconWithStatus[number]) => <span className="font-bold text-slate-800">{r.label}</span> },
            { key: 'system', header: 'إجمالي النظام', numeric: true, render: (r) => r.unit === 'money' ? <Num value={r.system} kind="money" /> : <Num value={r.system} kind="num" dp={1} suffix=" يوم" /> },
            { key: 'control', header: 'إجمالي ضبط العميل', numeric: true, render: (r) => r.unit === 'money' ? <Num value={r.control} kind="money" /> : <Num value={r.control} kind="num" dp={1} suffix=" يوم" /> },
            { key: 'diff', header: 'الفرق', numeric: true, render: (r) => r.unit === 'money' ? <Num value={r.diff} kind="money" tone={r.pass ? 'good' : 'bad'} bold /> : <Num value={r.diff} kind="num" dp={1} tone={r.pass ? 'good' : 'bad'} bold suffix=" يوم" /> },
            { key: 'status', header: 'الحالة', align: 'center', render: (r) => <Badge tone={r.pass ? 'emerald' : 'red'} dot>{r.pass ? 'مطابق' : 'تحقّق مطلوب'}</Badge> },
          ] as Col<typeof reconWithStatus[number]>[]}
          rows={reconWithStatus}
          rowKey={(r) => r.key}
          onRowClick={(r) => setSelectedRecon((k) => (k === r.key ? null : r.key))}
          selectedKey={selectedRecon ?? undefined}
          footer countLabel="بند مطابقة"
        />
        {selectedRecon && (
          <div className="px-3 py-2.5 border-t border-slate-200 bg-blue-50/40">
            {(() => {
              const r = reconWithStatus.find((x) => x.key === selectedRecon)!
              return (
                <p className="text-[11px] text-slate-700 flex items-start gap-1.5">
                  {r.pass ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" /> : <TriangleAlert className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />}
                  <span><strong>{r.label}:</strong> {r.note}</span>
                </p>
              )
            })()}
          </div>
        )}
      </Card>

      <div className="shrink-0 flex items-center gap-2 text-[10px] text-slate-400">
        <RefTag>FR-MIG-1</RefTag><RefTag>FR-MIG-2</RefTag><RefTag>§5.11</RefTag>
        <span>مطابقة هذه الشاشة هي الضمانة الوحيدة ضد خطأ الإدخال اليدوي عبر <Num value={650} kind="int" />+ موظفاً — لا يوجد فحص آخر.</span>
      </div>
    </Page>
  )
}
