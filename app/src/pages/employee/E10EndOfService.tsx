import { useState } from 'react'
import {
  DoorOpen, UserCog, CalendarClock, Wallet, Layers, CalendarOff, ShieldOff,
  CheckCircle2, Scale,
} from 'lucide-react'
import { cn } from '../../lib/utils'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Select, ReadOnly, Stat } from '../../ui/Field'
import { Num, Code } from '../../ui/Num'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { fmtDate } from '../../lib/format'
import { EMPLOYEES, employeeByJobNo, siteById } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/* ── page-local fake data (FR-PAY-4 / FR-MIG-2 — end of service) ─────────── */

const TERMINATION_REASONS = ['استقالة', 'إنهاء عقد — انتهاء المدة', 'إنهاء من قِبل صاحب العمل', 'تقاعد', 'فصل تأديبي', 'وفاة'] as const

/** Default to a tenured employee who still carries an advance — demonstrates both a real accrual and the blocked state. */
const DEFAULT_EMP = [...EMPLOYEES]
  .filter((e) => e.advanceBalance > 0 && e.status === 'نشط')
  .sort((a, b) => a.hireDate.localeCompare(b.hireDate))[0] ?? EMPLOYEES[0]

function diffYMD(fromIso: string, toIso: string) {
  const a = new Date(fromIso + 'T00:00:00')
  const b = new Date(toIso + 'T00:00:00')
  let years = b.getFullYear() - a.getFullYear()
  let months = b.getMonth() - a.getMonth()
  let days = b.getDate() - a.getDate()
  if (days < 0) {
    months -= 1
    days += new Date(b.getFullYear(), b.getMonth(), 0).getDate()
  }
  if (months < 0) {
    years -= 1
    months += 12
  }
  years = Math.max(0, years)
  const totalYears = years + months / 12 + days / 365
  return { years, months, days, totalYears }
}

function eosTiers(totalYears: number, monthlyWage: number) {
  const y1 = Math.min(totalYears, 5)
  const y2 = Math.max(totalYears - 5, 0)
  const tier1 = +(y1 * 0.5 * monthlyWage).toFixed(3)
  const tier2 = +(y2 * 1 * monthlyWage).toFixed(3)
  return { y1, y2, tier1, tier2, total: +(tier1 + tier2).toFixed(3) }
}

type TierRow = { key: string; label: string; rule: string; years: number; amount: number; applied: boolean }
type LedgerRow = { key: string; label: string; amount: number; sign: 1 | -1 }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [jobNo, setJobNo] = useState(DEFAULT_EMP.jobNo)
  const [terminationDate, setTerminationDate] = useState('2026-08-26')
  const [reason, setReason] = useState<(typeof TERMINATION_REASONS)[number]>(TERMINATION_REASONS[0])
  const [approved, setApproved] = useState(false)

  const employee = employeeByJobNo(jobNo) ?? EMPLOYEES[0]
  const site = siteById(employee.siteId)

  function pickEmployee(v: string) { setJobNo(v); setApproved(false) }
  function pickDate(v: string) { setTerminationDate(v); setApproved(false) }
  function pickReason(v: (typeof TERMINATION_REASONS)[number]) { setReason(v); setApproved(false) }

  const svc = diffYMD(employee.hireDate, terminationDate)
  const tiers = eosTiers(svc.totalYears, employee.monthlyWage)
  const leaveEncashment = +(employee.leaveBalance * employee.dailyRate).toFixed(3)
  const grossBeforeAdvance = +(tiers.total + leaveEncashment).toFixed(3)
  const advanceRecovery = +Math.min(employee.advanceBalance, grossBeforeAdvance).toFixed(3)
  const advanceRemaining = +(employee.advanceBalance - advanceRecovery).toFixed(3)
  const finalSettlement = +(grossBeforeAdvance - advanceRecovery).toFixed(3)
  const blocked = advanceRemaining > 0.001

  const tierRows: TierRow[] = [
    { key: 't1', label: 'السنوات الأولى الخمس', rule: 'نصف شهر لكل سنة خدمة', years: tiers.y1, amount: tiers.tier1, applied: tiers.y1 > 0 },
    { key: 't2', label: 'ما بعد السنة الخامسة', rule: 'شهر كامل لكل سنة خدمة', years: tiers.y2, amount: tiers.tier2, applied: tiers.y2 > 0 },
  ]
  const tierCols: Col<TierRow>[] = [
    { key: 'label', header: 'التدرج', render: (r) => <span className="font-bold text-slate-800">{r.label}</span> },
    { key: 'rule', header: 'القالب المطبَّق', render: (r) => r.rule },
    { key: 'years', header: 'سنوات الخدمة المحسوبة', numeric: true, render: (r) => <Num value={r.years} kind="num" dp={2} suffix=" سنة" /> },
    { key: 'amount', header: 'المبلغ', numeric: true, sub: 'د.أ', total: (rs) => <Num value={rs.reduce((s, r) => s + r.amount, 0)} kind="money" tone="total" />, render: (r) => <Num value={r.amount} kind="money" bold={r.applied} tone={r.applied ? 'auto' : 'muted'} /> },
  ]

  const ledgerRows: LedgerRow[] = [
    { key: 'tier1', label: 'مكافأة الشريحة الأولى — نصف شهر عن كل سنة حتى السنة الخامسة', amount: tiers.tier1, sign: 1 },
    ...(tiers.tier2 > 0 ? [{ key: 'tier2', label: 'مكافأة الشريحة الثانية — شهر كامل عن كل سنة بعد السنة الخامسة', amount: tiers.tier2, sign: 1 as const }] : []),
    { key: 'leave', label: 'بدل رصيد الإجازة غير المستخدمة', amount: leaveEncashment, sign: 1 },
    ...(advanceRecovery > 0 ? [{ key: 'advance', label: 'استرداد رصيد سلفة قائم (FR-PAY-10)', amount: advanceRecovery, sign: -1 as const }] : []),
  ]
  const ledgerCols: Col<LedgerRow>[] = [
    { key: 'label', header: 'بند التسوية', render: (r) => <span className={cn('font-semibold', r.sign < 0 ? 'text-red-600' : 'text-slate-700')}>{r.label}</span> },
    {
      key: 'amount', header: 'المبلغ', numeric: true, sub: 'د.أ',
      total: () => <Num value={finalSettlement} kind="money" tone="total" bold />,
      render: (r) => <Num value={r.amount * r.sign} kind="money" tone={r.sign < 0 ? 'bad' : 'plain'} bold={r.sign < 0} />,
    },
  ]

  const traceSteps: TraceStep[] = [
    { layer: 'مدخل', label: `مدة الخدمة من ${fmtDate(employee.hireDate)} إلى ${fmtDate(terminationDate)}`, detail: `${svc.years} سنة، ${svc.months} شهر، ${svc.days} يوم — FR-MIG-2 يشترط تاريخ التعيين`, value: +svc.totalYears.toFixed(2), unit: 'سنة', ruleRef: 'FR-MIG-2' },
    { layer: 'قالب', label: 'الشريحة الأولى — نصف شهر لكل سنة من الخمس الأولى', detail: `${tiers.y1.toFixed(2)} سنة × نصف الأجر الشهري`, value: tiers.tier1, ruleRef: 'FR-PAY-4' },
    ...(tiers.y2 > 0 ? [{ layer: 'قالب' as const, label: 'الشريحة الثانية — شهر كامل لكل سنة بعد الخامسة', detail: `${tiers.y2.toFixed(2)} سنة × الأجر الشهري كاملاً`, value: tiers.tier2, ruleRef: 'FR-PAY-4' }] : []),
    { layer: 'ناتج', label: 'إجمالي مكافأة نهاية الخدمة المستحقة', value: tiers.total },
    { layer: 'قالب', label: 'بدل رصيد الإجازة غير المستخدمة', detail: `${employee.leaveBalance.toFixed(1)} يوم × أجر اليوم ${employee.dailyRate.toFixed(3)} د.أ`, value: leaveEncashment },
    ...(advanceRecovery > 0 ? [{ layer: 'تجاوز' as const, label: 'استرداد رصيد سلفة قائم', detail: `الرصيد قبل الاسترداد ${employee.advanceBalance.toFixed(3)} د.أ`, value: -advanceRecovery, ruleRef: 'FR-PAY-10' }] : []),
    { layer: 'ناتج', label: 'صافي التسوية النهائية', value: finalSettlement },
  ]

  return (
    <Page
      screen={screen}
      icon={<DoorOpen className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموظف">
            <Select value={jobNo} onChange={(e) => pickEmployee(e.target.value)} className="w-64 text-xs border-0 bg-transparent focus:ring-0">
              {EMPLOYEES.map((e) => <option key={e.jobNo} value={e.jobNo}>{e.name} — {siteById(e.siteId).name} — {e.jobNo}</option>)}
            </Select>
          </Control>
          <Control label="تاريخ الإنهاء">
            <input type="date" value={terminationDate} onChange={(e) => pickDate(e.target.value)} className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none" />
          </Control>
          <Control label="سبب الإنهاء">
            <Select value={reason} onChange={(e) => pickReason(e.target.value as (typeof TERMINATION_REASONS)[number])} className="w-52 text-xs border-0 bg-transparent focus:ring-0">
              {TERMINATION_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </Control>
          {blocked && <Badge tone="red" dot>التسوية محجوبة</Badge>}
        </>
      }
    >
      {reason === 'فصل تأديبي' && (
        <Callout tone="amber" title="سبب الإنهاء يستوجب مراجعة قانونية">
          الفصل التأديبي قد يُسقط بعض بنود الاستحقاق وفق سياسة الشركة الداخلية ومشورة قانونية مسبقة (DD-6) — القيم المعروضة أدناه افتراضية بالكامل ولا تعكس أي إسقاط تلقائي.
        </Callout>
      )}

      <Card className="shrink-0" title="بيانات الموظف" icon={<UserCog className="w-3.5 h-3.5" />}>
        <div className="grid grid-cols-6 gap-3">
          <Stat label="الاسم" value={employee.name} />
          <Stat label="الرقم الوظيفي" value={<Code>{employee.jobNo}</Code>} />
          <Stat label="الموقع" value={site.name} />
          <Stat label="المسمى الوظيفي" value={`${employee.jobTitle} — ${employee.grade}`} />
          <Stat label="نوع الدوام" value={employee.attendanceType} />
          <Stat label="الحالة" value={<Badge tone={employee.status === 'نشط' ? 'emerald' : 'amber'} dot>{employee.status}</Badge>} />
        </div>
      </Card>

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <Card title="احتساب مدة الخدمة" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="FR-MIG-2">
          <ReadOnly
            label="مدة الخدمة المحسوبة (من تاريخ التعيين إلى تاريخ الإنهاء)"
            value={
              <span className="text-sm font-bold text-slate-800">
                <Num value={svc.years} kind="int" /> سنة، <Num value={svc.months} kind="int" /> شهر، <Num value={svc.days} kind="int" /> يوم
              </span>
            }
          />
          <p className="text-[11px] text-slate-500 mt-2">من <Code>{fmtDate(employee.hireDate)}</Code> إلى <Code>{fmtDate(terminationDate)}</Code>. هذا الحقل محسوب ولا يُدخل يدوياً (DS-33) — بدون تاريخ التعيين المرحَّل، تعيد الشاشة صفراً بصمت (FR-MIG-2).</p>
        </Card>
        <Card title="آخر أجر مسجَّل" icon={<Wallet className="w-3.5 h-3.5" />}>
          <ReadOnly label="آخر أجر شهري مسجَّل على العقد" value={<Num value={employee.monthlyWage} kind="money" bold className="text-sm" />} />
          <p className="text-[11px] text-slate-500 mt-2">مشتق من العقد الأساسي — أجر يومي <Num value={employee.dailyRate} kind="money" /> د.أ × <Num value={26} kind="int" /> يوماً معيارياً.</p>
        </Card>
      </div>

      <Card className="shrink-0"
        title="قالب مكافأة نهاية الخدمة المطبَّق" icon={<Layers className="w-3.5 h-3.5" />} refId="FR-PAY-4" bodyClass="p-0"
        footer={<span className="text-[10px] text-slate-500">قالب افتراضي قابل للتهيئة، بانتظار تأكيد قانوني حول ما ينجو من المكافأة للمشتركين بالضمان الاجتماعي (DD-6) — لا يُبنى منه احتساب نهائي دون هذا التأكيد.</span>}
      >
        <DataTable
          cols={tierCols} rows={tierRows} rowKey={(r) => r.key}
          rowTone={(r) => (r.applied ? 'info' : 'muted')}
          footer countLabel="شريحة"
        />
      </Card>

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <Card title="بدل رصيد الإجازة غير المستخدمة" icon={<CalendarOff className="w-3.5 h-3.5" />}>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="رصيد الإجازة" value={<Num value={employee.leaveBalance} kind="num" dp={1} suffix=" يوم" />} />
            <Stat label="أجر اليوم" value={<Num value={employee.dailyRate} kind="money" />} />
            <Stat label="قيمة البدل" value={<Num value={leaveEncashment} kind="money" bold tone="total" />} />
          </div>
        </Card>
        <Card title="استرداد رصيد السلفة القائمة" icon={<ShieldOff className="w-3.5 h-3.5" />} refId="FR-PAY-10">
          <div className="grid grid-cols-3 gap-3">
            <Stat label="الرصيد القائم قبل التسوية" value={<Num value={employee.advanceBalance} kind="money" tone={employee.advanceBalance > 0 ? 'bad' : 'plain'} />} />
            <Stat label="المسترَد من التسوية" value={<Num value={advanceRecovery} kind="money" />} />
            <Stat label="المتبقي بعد الاسترداد" value={<Num value={advanceRemaining} kind="money" tone={advanceRemaining > 0 ? 'bad' : 'good'} bold />} />
          </div>
        </Card>
      </div>

      <Card title="التسوية النهائية" icon={<Scale className="w-3.5 h-3.5" />} refId="FR-PAY-4 · FR-MIG-2" className={cn('shrink-0', blocked && !approved && 'ring-1 ring-red-300')} bodyClass="p-0">
        <DataTable cols={ledgerCols} rows={ledgerRows} rowKey={(r) => r.key} footer countLabel="بند تسوية" />
        <div className="flex items-center justify-between flex-wrap gap-3 p-3 border-t border-slate-100">
          <div>
            <div className="micro mb-1">صافي التسوية المستحقة عند الإنهاء</div>
            <WhyThisNumber value={finalSettlement} kind="money" steps={traceSteps} />
          </div>
          {!approved ? (
            <Button variant="primary" icon={<CheckCircle2 className="w-4 h-4" />} onClick={() => setApproved(true)} disabled={blocked}>
              اعتماد التسوية والصرف
            </Button>
          ) : (
            <Badge tone="emerald" dot>معتمدة — بانتظار الصرف الفعلي</Badge>
          )}
        </div>

        {(blocked && !approved) || approved ? (
          <div className="px-3 pb-3">
            {blocked && !approved && (
              <Callout tone="red" icon={<ShieldOff className="w-3.5 h-3.5" />} title="محجوبة — رصيد سلفة قائم">
                يتبقى <Num value={advanceRemaining} kind="money" bold tone="bad" /> د.أ من رصيد السلفة بعد استرداد كامل مبلغ التسوية. لا يُحتسب صافٍ سالب هيكلياً (قياساً على BR-9e — «صافٍ سالب يُحجَب، لا يُحتسب»)؛ يجب تحصيل المتبقي نقداً أو توثيق قرار تنازل قبل اعتماد التسوية.
              </Callout>
            )}
            {approved && (
              <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />} title="تم الاعتماد">
                اعتُمدت تسوية نهاية الخدمة لـ<strong>{employee.name}</strong> بصافٍ قدره <Num value={finalSettlement} kind="money" bold /> د.أ — سبب الإنهاء: {reason}.
              </Callout>
            )}
          </div>
        ) : null}
      </Card>
    </Page>
  )
}
