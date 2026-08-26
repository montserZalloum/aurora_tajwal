import { useMemo, useState } from 'react'
import {
  ReceiptText, Printer, Search, ShieldCheck, Wallet, AlertTriangle, Building2,
  X, Users,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { RowCount } from '../../ui/DataTable'
import { Button } from '../../ui/Button'
import { Tabs, type TabDef } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { buildPayslip, type Payslip, type PayslipLine } from '../../data/payroll'
import { EMPLOYEES, FEATURED, employeeByJobNo } from '../../data/employees'
import { siteById, SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

const step = (layer: TraceStep['layer'], label: string, detail?: string, value?: number, ruleRef?: string): TraceStep =>
  ({ layer, label, detail, value, ruleRef })

// ── Screen-specific fake data (per HARD RULES — module-level, deterministic) ──

const HELD_JOB_NO = '80381' // إبراهيم ناصر العموش — held example already carries a multi-contract identity too

/** FEATURED has two concurrent contracts. `buildPayslip` only ever resolves contracts[0]
 * (the primary), which is correct — person-level deductions post to exactly one slip
 * (§3.2.6). The sibling slip for the SECOND contract does not exist in the shared data
 * layer, so it is built here, screen-locally, with its own trace and zero person-level
 * deductions — the visible proof of "which contract carries them". */
function buildSecondarySlip(): Payslip {
  const e = FEATURED
  const c = e.contracts[1]
  const site = siteById(c.siteId)
  const dailyRate = c.rate // 'يوم' rate unit
  const workedDays = 19
  const restDays = 1
  const lines: PayslipLine[] = [
    {
      code: 'HC-BASIC', label: 'الأجر الأساسي (يوميات)', kind: 'استحقاق', amount: +(workedDays * dailyRate).toFixed(3), hourClass: 'أساسي',
      trace: [
        step('مدخل', 'أيام عمل مسجّلة على العقد الثاني', `${workedDays} يوم من شبكة دوام ${site.name} — آب 2026`, workedDays, 'BR-1'),
        step('استهداف', `العقد ${c.id} · نوع الدوام = يوميات`, 'الطبقة 1 — الاستهداف على العقد لا على الشخص', undefined, '§4.2'),
        step('قالب', 'سعر اليوم × أيام العمل', `سعر اليوم المسجَّل على العقد الثاني`, dailyRate, 'BR-2'),
        step('ناتج', 'الأجر الأساسي — العقد الثاني', undefined, +(workedDays * dailyRate).toFixed(3)),
      ],
    },
    {
      code: 'HC-REST', label: 'استحقاق يوم الراحة (1.5×)', kind: 'استحقاق', amount: +(restDays * dailyRate * 1.5).toFixed(3), hourClass: 'يوم راحة',
      trace: [
        step('مدخل', 'يوم عمل وقع داخل الراحة الأسبوعية', undefined, restDays, 'BR-6'),
        step('قالب', 'سعر اليوم × 1.5', undefined, 1.5, 'BR-6'),
        step('ناتج', 'استحقاق الراحة — العقد الثاني', undefined, +(restDays * dailyRate * 1.5).toFixed(3)),
      ],
    },
    {
      code: 'AL-01', label: 'بدل مواصلات', kind: 'استحقاق', amount: 25.000,
      trace: [
        step('استهداف', `الموقع = ${site.name} — بدل مستقل عن العقد الأول`, undefined, undefined, '§4.1'),
        step('ناتج', 'قيمة ثابتة شهرية لهذا العقد', undefined, 25),
      ],
    },
  ]
  const gross = +lines.reduce((a, l) => a + l.amount, 0).toFixed(3)
  return {
    id: `PS-2026-08-${e.jobNo}-2`, jobNo: e.jobNo, name: e.name, siteId: c.siteId, department: c.department,
    contractId: c.id, period: 'آب 2026', version: 2, status: 'معتمدة',
    lines, gross, deductions: 0, net: gross, ssEmployee: 0, ssEmployer: 0,
    advanceRemaining: 0, held: false,
    employedDays: 12, rosterHours: 96, completionRatio: 1,
  }
}

/** A negative-net example — BR-9e halts disbursement rather than computing a negative
 * payment. Built locally: a real employee identity (ماهر مروان الدروبي — ATR — شفتات)
 * with a heavy one-off administrative clawback that exceeds his gross this period. */
function buildNegativeDemo(): Payslip {
  const jobNo = '80099'
  const name = 'ماهر مروان الدروبي'
  const lines: PayslipLine[] = [
    {
      code: 'HC-BASIC', label: 'الأجر الأساسي', kind: 'استحقاق', hours: 40, rate: 2.400, amount: 96.000, hourClass: 'أساسي',
      trace: [
        step('مدخل', 'ساعات مصنّفة أساسية', 'توقف جزئي بالموقع — شهر جزئي', 40, 'BR-1'),
        step('قالب', 'أجر الساعة × الساعات الأساسية', undefined, 2.4, 'BR-2'),
        step('ناتج', 'الأجر الأساسي', undefined, 96.000),
      ],
    },
    { code: 'AL-01', label: 'بدل مواصلات', kind: 'استحقاق', amount: 25.000, trace: [step('ناتج', 'قيمة ثابتة شهرية', undefined, 25)] },
    {
      code: 'DD-01', label: 'الضمان الاجتماعي — حصة العامل', kind: 'استقطاع', amount: 9.075,
      trace: [
        step('مدخل', 'أيام التغطية المجمّعة عبر الكشوف', '≥ 15 يوماً يوجب الاشتراك', 18, 'BR-9b'),
        step('قالب', 'الوعاء × 7.50%', 'الوعاء = 121.000 د.أ', 9.075, 'BR-9'),
        step('ناتج', 'حصة العامل', undefined, 9.075),
      ],
    },
    {
      code: 'DD-02', label: 'قسط سلفة', kind: 'استقطاع', amount: 16.500,
      trace: [step('مدخل', 'خطة سلفة نشطة', 'الرصيد قبل الاستقطاع 340.000 د.أ', 340, 'FR-PAY-10'), step('ناتج', 'قسط هذا الشهر', undefined, 16.5)],
    },
    {
      code: 'DD-04', label: 'خصم إداري — استرداد سلفة طارئة', kind: 'استقطاع', amount: 200.000,
      trace: [
        step('مدخل', 'قرار لجنة الانضباط رقم 14/2026', 'استرداد دفعة واحدة بموجب وثيقة موقّعة', 200, 'RC-08'),
        step('أولوية', 'خصم إداري يُطبَّق كاملاً هذا الشهر — لا يُجدوَل', undefined, undefined, '§4.2'),
        step('ناتج', 'قيمة الخصم', undefined, 200.000),
      ],
    },
  ]
  const gross = 121.000
  const deductions = 225.575
  const net = +(gross - deductions).toFixed(3)
  return {
    id: 'PS-2026-08-80099', jobNo, name, siteId: 'ATR', department: 'التشغيل', contractId: 'CNT-80099-1',
    period: 'آب 2026', version: 2, status: 'محجوبة', blockReason: 'صافي سالب — محجوب هيكلياً (BR-9e): الاستقطاعات المستحقة تتجاوز استحقاقات الشهر. يُحوَّل إلى قرار مسبَّب (ترحيل / تحمُّل الشركة / تعليق موثَّق) ولا يُحتسب رقم سالب أبداً.',
    lines, gross, deductions, net, ssEmployee: 9.075, ssEmployer: 17.243, advanceRemaining: 323.500, held: false,
    employedDays: 6, rosterHours: 48, completionRatio: 0.2308,
  }
}

const SECONDARY_SLIP = buildSecondarySlip()
const NEGATIVE_DEMO = buildNegativeDemo()

const EARN_GROUPS: { label: string; codes: string[] }[] = [
  { label: 'الأجر الأساسي', codes: ['HC-BASIC'] },
  { label: 'استحقاق الراحة الأسبوعية', codes: ['REST-ENT'] },
  { label: 'العمل في يوم الراحة', codes: ['HC-REST'] },
  { label: 'بدل العطلة الرسمية', codes: ['HC-PH'] },
  { label: 'العمل الإضافي بأنواعه', codes: ['HC-OT1', 'HC-OT2'] },
  { label: 'البدلات', codes: ['AL-01', 'AL-02', 'AL-03', 'AL-04', 'AL-05'] },
]

type Mode = 'search' | 'multi' | 'held' | 'negative'
type ContractTab = 'c1' | 'c2' | 'combined'

function LineRow({ line }: { line: PayslipLine }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 border-b border-slate-100 last:border-0">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-slate-700 truncate">{line.label}</div>
        {(line.hours !== undefined || line.rate !== undefined) && (
          <div className="text-[10px] text-slate-400 mt-0.5">
            {line.hours !== undefined && <>عدد: <Num value={line.hours} kind="hours" className="mx-0.5" /></>}
            {line.rate !== undefined && <> · السعر: <Num value={line.rate} kind="money" className="mx-0.5" /></>}
          </div>
        )}
      </div>
      <WhyThisNumber value={line.amount} kind="money" steps={line.trace} className="shrink-0" />
    </div>
  )
}

function EarningsCard({ payslip }: { payslip: Payslip }) {
  const earn = payslip.lines.filter((l) => l.kind === 'استحقاق')
  const grouped = EARN_GROUPS.map((g) => ({ ...g, lines: earn.filter((l) => g.codes.includes(l.code)) }))
  const leftover = earn.filter((l) => !EARN_GROUPS.some((g) => g.codes.includes(l.code)))
  return (
    <Card title="بنود الاستحقاق" icon={<ReceiptText className="w-3.5 h-3.5" />} refId="FR-PAY-7" dense
      footer={<div className="flex items-center justify-between"><RowCount n={earn.length} label="بند استحقاق" /><span className="font-bold text-slate-700">إجمالي الاستحقاقات <Num value={payslip.gross} kind="money" tone="total" className="mr-1" /></span></div>}>
      {grouped.map((g) => (
        <div key={g.label}>
          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100 first:border-t-0">{g.label}</div>
          {g.lines.length === 0
            ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا يوجد بند لهذا الشهر</div>
            : g.lines.map((l, i) => <LineRow key={`${l.code}-${i}`} line={l} />)}
        </div>
      ))}
      {leftover.length > 0 && (
        <div>
          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">بنود أخرى</div>
          {leftover.map((l, i) => <LineRow key={`lo-${l.code}-${i}`} line={l} />)}
        </div>
      )}
    </Card>
  )
}

/** G1 — the employer share is a displayed slip line (`ss_employer_display`, §3.2.6),
 * so it carries its own trace like every other line, drawn from this slip's own basis. */
function employerShareTrace(payslip: Payslip): TraceStep[] {
  const basis = payslip.ssEmployee > 0
    ? +(payslip.ssEmployee / SS_EMPLOYEE_RATE).toFixed(3)
    : +(payslip.ssEmployer / SS_EMPLOYER_RATE).toFixed(3)
  return [
    step('مدخل', 'وعاء الاشتراك المسجَّل بالضمان', `نفس الوعاء الذي احتُسبت عليه حصة العامل — اشتراك واحد للشخص مهما تعدّدت العقود`, basis, 'BR-9c'),
    step('قالب', `الوعاء × ${(SS_EMPLOYER_RATE * 100).toFixed(2)}%`, 'نسبة صاحب العمل النظامية', payslip.ssEmployer, 'BR-9'),
    step('ناتج', 'حصة صاحب العمل — التزام على الشركة', 'تُعرض على القسيمة ولا تُخصم من صافي الموظف (line_type = ss_employer_display)', payslip.ssEmployer, 'PRD-INV-20'),
  ]
}

function DeductionsCard({ payslip }: { payslip: Payslip }) {
  const ded = payslip.lines.filter((l) => l.kind === 'استقطاع')
  const ss = ded.find((l) => l.code === 'DD-01')
  const advance = ded.find((l) => l.code === 'DD-02')
  const other = ded.filter((l) => l.code !== 'DD-01' && l.code !== 'DD-02')
  return (
    <Card title="بنود الاستقطاع" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="BR-9" dense
      footer={<div className="flex items-center justify-between"><RowCount n={ded.length} label="بند استقطاع" /><span className="font-bold text-slate-700">إجمالي الاستقطاعات <Num value={payslip.deductions} kind="money" tone="bad" className="mr-1" /></span></div>}>
      <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">الضمان الاجتماعي — كلتا الحصّتين</div>
      <div className="px-3 py-2 space-y-1.5 border-b border-slate-100">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-700">حصة العامل <Badge tone="red" className="mr-1">تُخصم</Badge></span>
          {ss ? <WhyThisNumber value={ss.amount} kind="money" steps={ss.trace} /> : <Num value={0} kind="money" tone="muted" />}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-600">حصة صاحب العمل <Badge tone="slate" className="mr-1">معلوماتي — لا تُخصم من الصافي</Badge></span>
          {payslip.ssEmployer > 0
            ? <WhyThisNumber value={payslip.ssEmployer} kind="money" steps={employerShareTrace(payslip)} />
            : <Num value={0} kind="money" tone="muted" />}
        </div>
        <p className="text-[10px] text-slate-400 leading-snug">تُعرض الحصتان معاً لأن حصة صاحب العمل التزام مسجَّل على الشركة، لكن يُستقطع من الموظف نصيبه فقط (7.50%) — BR-9.</p>
      </div>
      {advance && (
        <>
          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">قسط السلفة</div>
          <LineRow line={advance} />
        </>
      )}
      <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">الخصومات الأخرى</div>
      {other.length === 0
        ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا توجد خصومات أخرى هذا الشهر</div>
        : other.map((l, i) => <LineRow key={`ot-${l.code}-${i}`} line={l} />)}
    </Card>
  )
}

/** The net is a computed line like any other — G1 requires a trace on it too. */
function netTrace(payslip: Payslip): TraceStep[] {
  const earn = payslip.lines.filter((l) => l.kind === 'استحقاق')
  const ded = payslip.lines.filter((l) => l.kind === 'استقطاع')
  const steps: TraceStep[] = [
    step('مدخل', 'إجمالي بنود الاستحقاق', `${earn.length} بنداً — أساسي وراحة وعطل وإضافي وبدلات`, payslip.gross, 'FR-PAY-7'),
    step('مدخل', 'إجمالي بنود الاستقطاع', `${ded.length} بنداً — الاستقطاعات الشخصية تُحمَّل على عقد واحد فقط`, -payslip.deductions, '§3.2.6'),
    step('قالب', 'الصافي = الاستحقاقات − الاستقطاعات', 'حصة صاحب العمل معروضة ولا تدخل هذه المعادلة', payslip.net, 'BR-9'),
  ]
  if (payslip.net < 0) {
    steps.push(step('تجاوز', 'صافٍ سالب — يُحجب ولا يُحتسب', 'لا يُصرف رقم سالب؛ يُفتح قرار مسبَّب (ترحيل / تحمُّل الشركة / تعليق موثَّق)', payslip.net, 'BR-9e'))
  }
  steps.push(step('ناتج', 'الصافي قبل القطع', 'القطع TRUNC(net, 2) يُطبَّق مرة واحدة على مستوى التسوية المجمَّعة — شاشة P-12، لا هنا', payslip.net, 'PRD-INV-6'))
  return steps
}

function NetCard({ payslip }: { payslip: Payslip }) {
  const employee = employeeByJobNo(payslip.jobNo)
  const advanceInstalment = payslip.lines.find((l) => l.code === 'DD-02')?.amount ?? 0
  return (
    <Card title="الصافي وباقي السلف" icon={<Wallet className="w-3.5 h-3.5" />} refId="§4.5 · G1" dense bodyClass="p-3 space-y-2.5">
      <div className={`rounded border p-2.5 flex items-center justify-between ${payslip.net < 0 ? 'bg-red-50 border-red-300' : 'bg-blue-50 border-blue-200'}`}>
        <span className="text-xs font-bold text-slate-700">الصافي المستحق</span>
        <WhyThisNumber value={payslip.net} kind="money" steps={netTrace(payslip)} className="text-lg" />
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500">إجمالي الاستحقاقات</span>
        <Num value={payslip.gross} kind="money" />
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500">إجمالي الاستقطاعات</span>
        <Num value={-payslip.deductions} kind="money" tone="bad" />
      </div>
      <div className="h-px bg-slate-200" />
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500">باقي رصيد السلفة بعد هذا القسط</span>
        <WhyThisNumber value={payslip.advanceRemaining} kind="money" title="لماذا هذا الرقم؟ — باقي السلف" steps={[
          step('مدخل', 'رصيد السلفة قبل هذا الكشف', 'من دفتر الأستاذ المركزي للسلف — رصيد واحد للشخص مهما تعدّدت العقود', +(payslip.advanceRemaining + advanceInstalment).toFixed(3), 'FR-PAY-10'),
          step('قالب', 'ناقص قسط هذا الشهر المقتطع فعلياً', 'الأقساط المجدولة مستقبلاً لا تُخصم من الرصيد — كانت هي «الرصيد المتبقي» الوهمي بملف التضامن', -advanceInstalment, 'BR-12'),
          step('ناتج', 'الرصيد المتبقي القابل للاسترداد', undefined, payslip.advanceRemaining),
        ]} />
      </div>
      {employee && (
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-500">قناة الصرف</span>
          <Badge tone={employee.held ? 'red' : 'blue'}>{employee.channel}</Badge>
        </div>
      )}
    </Card>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [mode, setMode] = useState<Mode>('multi')
  const [searchTerm, setSearchTerm] = useState('')
  const [searchJobNo, setSearchJobNo] = useState(EMPLOYEES[10].jobNo)
  const [contractTab, setContractTab] = useState<ContractTab>('combined')
  const [printOpen, setPrintOpen] = useState(false)

  const matches = useMemo(() => {
    const q = searchTerm.trim()
    if (!q) return []
    return EMPLOYEES.filter((e) => e.jobNo.includes(q) || e.name.includes(q)).slice(0, 8)
  }, [searchTerm])

  const negative = mode === 'negative'
  const jobNo = mode === 'held' ? HELD_JOB_NO : mode === 'multi' ? FEATURED.jobNo : searchJobNo
  const primary = negative ? NEGATIVE_DEMO : buildPayslip(jobNo)
  const employee = employeeByJobNo(primary.jobNo)
  const isMultiDemo = mode === 'multi'
  const secondary = isMultiDemo ? SECONDARY_SLIP : null

  const combined: Payslip | null = secondary ? {
    ...primary, id: `${primary.id}+${secondary.id}`, department: 'مجمّع — كل العقود',
    lines: [...primary.lines, ...secondary.lines],
    gross: +(primary.gross + secondary.gross).toFixed(3),
    deductions: +(primary.deductions + secondary.deductions).toFixed(3),
    net: +(primary.net + secondary.net).toFixed(3),
  } : null

  const shown = isMultiDemo ? (contractTab === 'c1' ? primary : contractTab === 'c2' ? secondary! : combined!) : primary

  const contractTabs: TabDef[] = [
    { id: 'c1', label: 'العقد الأول — الرئيسي', badge: <Badge tone="blue" className="mr-1">يحمل الاستقطاعات الشخصية</Badge> },
    { id: 'c2', label: 'العقد الثاني', badge: <Badge tone="slate" className="mr-1">{siteById(FEATURED.contracts[1].siteId).name}</Badge> },
    { id: 'combined', label: 'الملخص المجمّع للشخص', icon: <Users className="w-3.5 h-3.5" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ReceiptText className="w-4 h-4" />}
      toolbar={
        <>
          <div className="relative">
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded px-2 py-1">
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <input
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setMode('search') }}
                onFocus={() => setMode('search')}
                placeholder="بحث بالرقم الوظيفي أو الاسم — F3"
                className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 w-56"
              />
              {searchTerm && <button onClick={() => setSearchTerm('')}><X className="w-3 h-3 text-slate-400" /></button>}
            </div>
            {mode === 'search' && matches.length > 0 && (
              <div className="absolute z-30 top-full mt-1 w-72 bg-white border border-slate-300 rounded shadow-xl divide-y divide-slate-100">
                {matches.map((m) => (
                  <button key={m.jobNo} onClick={() => { setSearchJobNo(m.jobNo); setSearchTerm(''); }}
                    className="w-full text-right px-2.5 py-1.5 text-xs hover:bg-blue-50 flex items-center justify-between">
                    <span>{m.name}</span>
                    <Code className="text-[10px] text-slate-400">{m.jobNo}</Code>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="h-4 w-px bg-slate-200" />
          <span className="text-[10px] text-slate-400 font-semibold">أمثلة حالات:</span>
          <Button variant={mode === 'multi' ? 'primary' : 'secondary'} onClick={() => { setMode('multi'); setContractTab('combined') }}>عقود متزامنة</Button>
          <Button variant={mode === 'held' ? 'primary' : 'secondary'} onClick={() => setMode('held')}>موقف للصرف</Button>
          <Button variant={mode === 'negative' ? 'danger' : 'secondary'} onClick={() => setMode('negative')}>صافٍ سالب</Button>
        </>
      }
      actions={<Button variant="secondary" icon={<Printer className="w-3.5 h-3.5" />} onClick={() => setPrintOpen(true)}>معاينة الطباعة</Button>}
    >
      <Card className="shrink-0" bodyClass="p-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0">
              {shown.name.slice(0, 1)}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-800">{shown.name}</span>
                <Code className="text-[11px] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">{shown.jobNo}</Code>
                <Badge tone="slate">{shown.status}</Badge>
                {employee?.attendanceType && <Badge tone="blue">{employee.attendanceType}</Badge>}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                <Building2 className="w-3 h-3" />
                {siteById(shown.siteId).name} — {shown.department}
                {employee && <> · {employee.jobTitle} (درجة {employee.grade})</>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-4 text-[11px]">
            <div><div className="micro">الفترة</div><div className="font-bold text-slate-700">{shown.period}</div></div>
            <div><div className="micro">الإصدار</div><Code className="font-bold text-slate-700">v{shown.version}</Code></div>
            {employee && <div><div className="micro">قناة الصرف</div><Badge tone={employee.held ? 'red' : 'emerald'}>{employee.channel}</Badge></div>}
            {employee && <div><div className="micro">البنك / IBAN</div><Code className="text-[10px] text-slate-600">{employee.bank}</Code></div>}
          </div>
        </div>
      </Card>

      {shown.status === 'محجوبة' && shown.blockReason && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="القسيمة محجوبة — لن تُصرف بهذا الوضع">
          {shown.blockReason}
        </Callout>
      )}

      {isMultiDemo && (
        <Callout tone="blue" icon={<Users className="w-3.5 h-3.5" />} title="شخص بعقدين متزامنين — تجميع على مستوى الشخص (§3.2.6)">
          {FEATURED.name} يحمل عقدَين نشطَين في آنٍ واحد: <Code>{FEATURED.contracts[0].id}</Code> في {siteById(FEATURED.contracts[0].siteId).name}، و<Code>{FEATURED.contracts[1].id}</Code> في {siteById(FEATURED.contracts[1].siteId).name}.
          «السلب» الواحد (FR-PAY-7) هو تجميع شخصي لقسائم إخوة؛ الضمان الاجتماعي وقسط السلفة يُحمَّلان على العقد الأول فقط (عقده الرئيسي) — لا يتكرران على العقد الثاني.
        </Callout>
      )}

      {isMultiDemo && (
        <Tabs tabs={contractTabs} active={contractTab} onChange={(id) => setContractTab(id as ContractTab)} />
      )}

      {isMultiDemo && contractTab === 'combined' && combined && (
        <Card title="حساب التجميع الشخصي" icon={<Users className="w-3.5 h-3.5" />} refId="§3.2.6" dense bodyClass="p-0">
          <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-100 text-center">
            {[
              { label: 'العقد الأول', p: primary, carries: true },
              { label: 'العقد الثاني', p: secondary!, carries: false },
            ].map((row) => (
              <div key={row.label} className="p-2.5">
                <div className="micro">{row.label}</div>
                <Code className="block text-[9px] text-slate-400">{row.p.contractId}</Code>
                <Num value={row.p.gross} kind="money" className="block text-sm font-bold mt-1" />
                <div className="text-[10px] text-slate-400 mt-0.5">استحقاق</div>
                <Num value={-row.p.deductions} kind="money" tone={row.p.deductions > 0 ? 'bad' : 'muted'} className="block text-xs mt-1" />
                <div className="mt-1">
                  <Badge tone={row.carries ? 'blue' : 'slate'}>
                    {row.carries ? 'يحمل الاستقطاعات الشخصية' : 'لا يحمل استقطاعات شخصية'}
                  </Badge>
                </div>
              </div>
            ))}
            <div className="p-2.5 bg-blue-50">
              <div className="micro">المجموع الشخصي</div>
              <Num value={combined.gross} kind="money" className="block text-sm font-bold mt-1" />
              <div className="text-[10px] text-slate-400 mt-0.5">استحقاق</div>
              <div className="flex justify-center mt-1">
                <WhyThisNumber value={combined.net} kind="money" title="لماذا هذا الرقم؟ — التجميع الشخصي" steps={[
                  step('مدخل', `العقد الأول — ${siteById(primary.siteId).name}`, `صافي القسيمة ${primary.id}`, primary.net, '§3.2.6'),
                  step('مدخل', `العقد الثاني — ${siteById(secondary!.siteId).name}`, `صافي القسيمة ${secondary!.id}`, secondary!.net, '§3.2.6'),
                  step('أولوية', 'الاستقطاعات الشخصية على عقد واحد فقط', `الضمان وقسط السلفة على ${primary.contractId} (العقد الرئيسي) — لو حُمِّلا على العقدين لخُصما مرتين`, -primary.deductions, 'PRD-INV-20'),
                  step('ناتج', 'الصافي المجمّع للشخص', 'PRD-INV-12 يُقيَّم على هذا المجموع لا على قسيمة واحدة', combined.net, 'FR-PAY-7'),
                ]} />
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">الصافي المجمّع</div>
            </div>
          </div>
        </Card>
      )}

      <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 space-y-3">
          <EarningsCard payslip={shown} />
          <DeductionsCard payslip={shown} />
        </div>
        <div className="space-y-3">
          <NetCard payslip={shown} />
          {employee && (
            <Card title="بطاقة الموظف" icon={<Users className="w-3.5 h-3.5" />} dense bodyClass="p-3 space-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-slate-500">الجنسية</span><span>{employee.nationality}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">تاريخ التعيين</span><Code>{employee.hireDate}</Code></div>
              <div className="flex justify-between"><span className="text-slate-500">مسجَّل بالضمان</span><Badge tone={employee.ssEnrolled ? 'emerald' : 'red'}>{employee.ssEnrolled ? 'مشترك' : 'غير مشترك'}</Badge></div>
              <div className="flex justify-between"><span className="text-slate-500">أجر التأمين المسجَّل</span><Num value={employee.insuranceWage} kind="money" /></div>
              <div className="flex justify-between"><span className="text-slate-500">رصيد الأمانات</span><Num value={employee.suspenseBalance} kind="money" tone={employee.suspenseBalance > 0 ? 'bad' : 'plain'} /></div>
            </Card>
          )}
        </div>
      </div>

      <Modal open={printOpen} onClose={() => setPrintOpen(false)} title="معاينة طباعة قسيمة الراتب" icon={<Printer className="w-4 h-4" />} width="max-w-xl" refId="نسخة معاينة">
        <div className="border-2 border-slate-300 rounded bg-white p-4 shadow-inner">
          <div className="text-center border-b-2 border-slate-800 pb-2 mb-3">
            <div className="text-sm font-bold text-slate-800">شركة تجوال لإدارة الموارد البشرية</div>
            <div className="text-[11px] text-slate-500">قسيمة راتب — {shown.period}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] mb-3">
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الاسم</span><span className="font-bold">{shown.name}</span></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الرقم الوظيفي</span><Code>{shown.jobNo}</Code></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الموقع</span><span>{siteById(shown.siteId).name}</span></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">القسم</span><span>{shown.department}</span></div>
          </div>
          <table className="w-full text-[11px] mb-2">
            <thead><tr className="border-b border-slate-400"><th className="text-right py-1">البند</th><th className="text-left py-1">المبلغ (د.أ)</th></tr></thead>
            <tbody>
              {shown.lines.map((l, i) => (
                <tr key={`pr-${l.code}-${i}`} className="border-b border-slate-100">
                  <td className="py-1">{l.label}</td>
                  <td className="py-1 text-left"><Num value={l.kind === 'استقطاع' ? -l.amount : l.amount} kind="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center bg-slate-100 rounded px-2.5 py-2 mt-2">
            <span className="text-xs font-bold">الصافي المستحق</span>
            <Num value={shown.net} kind="money" tone={shown.net < 0 ? 'bad' : 'total'} bold className="text-base" />
          </div>
          <p className="text-[9px] text-slate-400 text-center mt-3">نسخة معاينة داخلية — ليست مستنداً مالياً رسمياً وليست موقّعة</p>
        </div>
      </Modal>
    </Page>
  )
}
