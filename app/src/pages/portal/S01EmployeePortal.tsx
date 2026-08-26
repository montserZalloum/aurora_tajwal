import { useMemo, useState } from 'react'
import {
  Smartphone, UserSquare2, CalendarDays, ReceiptText, Wallet, CalendarPlus,
  Phone, ChevronRight, ChevronLeft, CheckCircle2, Send, ShieldCheck,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Select, Input, Stat, ReadOnly, Checkbox } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { WhyThisNumber } from '../../ui/Trace'
import {
  ADVANCES, EMPLOYEES, employeeByJobNo, buildGridRows, buildPayslip, siteById,
  LEAVE_TYPES, KIND_TINT, ATT_TYPE_TONE,
} from '../../data'
import { fmtDate, MONTHS_AR, daysInMonth, isoDay, dayOfWeekAr } from '../../lib/format'
import { seeded, cn } from '../../lib/utils'
import type { ScreenDef } from '../../nav/screens'

/** S-1 — بوابة الموظف. FR-EMP-12, §5.10 — own data only, read-only except leave/advance requests. */

// ── The logged-in worker for this prototype session — fixed, deterministic ──
const ADV0 = ADVANCES[7] ?? ADVANCES[0]
const ME = employeeByJobNo(ADV0.jobNo) ?? EMPLOYEES[0]
const CONTRACT = ME.contracts.find((c) => c.primary) ?? ME.contracts[0]
const SECOND_CONTRACT = ME.contracts.find((c) => !c.primary)
const SITE = siteById(ME.siteId)
const MY_ADVANCE = ADVANCES.find((a) => a.jobNo === ME.jobNo) ?? ADV0

const MONTH_OPTIONS = [{ year: 2026, month: 6 }, { year: 2026, month: 7 }, { year: 2026, month: 8 }]
const DEFAULT_MONTH_INDEX = 2

/** Balance per leave type — deterministic mock; LV-01 mirrors the employee's real annual balance. */
const LEAVE_BALANCES: Record<string, number> = Object.fromEntries(
  LEAVE_TYPES.map((t, i) => {
    if (t.code === 'LV-01') return [t.code, ME.leaveBalance]
    const rnd = seeded(Number(ME.jobNo) * 13 + i * 7 + 3)
    return [t.code, +(rnd() * t.annualDays * 0.55).toFixed(1)]
  }),
)

/** DS-54 — ≥44px form control on the worker's tablet. */
const TOUCH_FLD = 'min-h-[44px] text-sm'

const LEGEND: { kind: keyof typeof KIND_TINT; label: string }[] = [
  { kind: 'عمل', label: 'عمل' }, { kind: 'راحة', label: 'راحة/جمعة' }, { kind: 'عطلة رسمية', label: 'عطلة' },
  { kind: 'غياب', label: 'غياب' }, { kind: 'إجازة معتمدة', label: 'إجازة' }, { kind: 'خارج الروستر', label: 'استثناء' },
]

const TABS = [
  { id: 'id', label: 'بياناتي', icon: <UserSquare2 className="w-4 h-4" /> },
  { id: 'att', label: 'دوامي', icon: <CalendarDays className="w-4 h-4" /> },
  { id: 'slip', label: 'قسيمتي', icon: <ReceiptText className="w-4 h-4" /> },
  { id: 'advance', label: 'رصيد سلفتي', icon: <Wallet className="w-4 h-4" /> },
  { id: 'leave', label: 'طلب إجازة', icon: <CalendarPlus className="w-4 h-4" /> },
] as const
type TabId = (typeof TABS)[number]['id']

type LeaveRequest = { id: string; typeCode: string; from: string; to: string; days: number; note: string; status: 'قيد المراجعة' | 'معتمدة' | 'مرفوضة'; submittedAt: string }

const SEEDED_REQUESTS: LeaveRequest[] = [
  { id: 'LR-1001', typeCode: 'LV-01', from: '2026-06-14', to: '2026-06-16', days: 3, note: 'زيارة عائلية', status: 'معتمدة', submittedAt: '2026-06-01' },
  { id: 'LR-1002', typeCode: 'LV-02', from: '2026-07-22', to: '2026-07-22', days: 1, note: 'مراجعة طبية', status: 'معتمدة', submittedAt: '2026-07-20' },
]

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<TabId>('id')

  return (
    <Page screen={screen} icon={<Smartphone className="w-4 h-4" />}>
      <Card bodyClass="p-3 flex items-center justify-between gap-3 flex-wrap" className="shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-11 h-11 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center text-base shrink-0">
            {ME.name.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-800 truncate">{ME.name}</div>
            <div className="text-[11px] text-slate-500 truncate">
              <Code>{ME.jobNo}</Code> · {ME.jobTitle} · {SITE.name} — {ME.department}
            </div>
          </div>
        </div>
        <Badge tone={ATT_TYPE_TONE[ME.attendanceType]}>{ME.attendanceType}</Badge>
      </Card>

      <Segmented touch value={tab} onChange={(v) => setTab(v as TabId)} options={TABS.map((t) => ({ value: t.id, label: t.label, icon: t.icon }))} className="shrink-0 self-start" />

      {tab === 'id' && <IdentityTab />}
      {tab === 'att' && <AttendanceTab />}
      {tab === 'slip' && <SlipTab />}
      {tab === 'advance' && <AdvanceTab />}
      {tab === 'leave' && <LeaveTab />}
    </Page>
  )
}

// ── بياناتي ──────────────────────────────────────────────────────────────────
function IdentityTab() {
  return (
    <>
      <Card title="الهوية الشخصية" refId="FR-EMP-12">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Stat label="الاسم الكامل" value={ME.name} />
          <Stat label="الرقم الوظيفي الموحّد" value={<Code>{ME.jobNo}</Code>} />
          <Stat label="الرقم الوطني" value={ME.nationalId ? <Code>{ME.nationalId}</Code> : '—'} />
          <Stat label="الجنسية" value={ME.nationality} />
          <Stat label="تاريخ الميلاد" value={<span className="num">{fmtDate(ME.birthDate)}</span>} />
          <Stat label="تاريخ التعيين" value={<span className="num">{fmtDate(ME.hireDate)}</span>} />
        </div>
      </Card>

      <Card title="الموقع والعقد" refId="§5.10">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Stat label="الموقع" value={SITE.name} />
          <Stat label="القسم" value={ME.department} />
          <Stat label="المسمى الوظيفي" value={ME.jobTitle} />
          <Stat label="الدرجة" value={<Badge tone="slate">{ME.grade}</Badge>} />
          <Stat label="نوع الدوام" value={<Badge tone={ATT_TYPE_TONE[ME.attendanceType]}>{ME.attendanceType}</Badge>} />
          <Stat label="حالة الموظف" value={<Badge tone={ME.status === 'نشط' ? 'emerald' : 'amber'}>{ME.status}</Badge>} />
          <Stat label="رقم العقد" value={<Code>{CONTRACT.id}</Code>} />
          <Stat label="بداية العقد" value={<span className="num">{fmtDate(CONTRACT.from)}</span>} />
          <Stat label="مؤهل للعمل الإضافي" value={<Badge tone={CONTRACT.otEligible ? 'emerald' : 'slate'}>{CONTRACT.otEligible ? 'نعم' : 'لا'}</Badge>} />
        </div>
        {SECOND_CONTRACT && (
          <Callout tone="purple" className="mt-3" title="لديك عقد ثانٍ نشط متزامن">
            {SECOND_CONTRACT.department} — عقد <Code>{SECOND_CONTRACT.id}</Code>، دوام {SECOND_CONTRACT.attendanceType}
          </Callout>
        )}
      </Card>

      <Card title="التواصل والصرف" icon={<Phone className="w-3.5 h-3.5" />}>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Stat label="رقم الهاتف" value={<Code>{ME.phone}</Code>} />
          <Stat label="البنك" value={ME.bank} />
          <Stat label="آيبان" value={<Code>{ME.iban}</Code>} />
          <Stat label="قناة الصرف" value={ME.channel} />
        </div>
      </Card>
    </>
  )
}

// ── دوامي ────────────────────────────────────────────────────────────────────
function AttendanceTab() {
  const [idx, setIdx] = useState(DEFAULT_MONTH_INDEX)
  const { year, month } = MONTH_OPTIONS[idx]
  const dim = daysInMonth(year, month)
  const row = useMemo(
    () => buildGridRows(SITE.id, ME.department, year, month).find((r) => r.contractId === CONTRACT.id),
    [year, month],
  )

  // DS-54 — the month stepper is a ≥44px target: this is a worker's tablet, not a payroll desk.
  return (
    <Card
      title="دوامي هذا الشهر" icon={<CalendarDays className="w-3.5 h-3.5" />} refId="§5.10"
      actions={
        <div className="flex items-center gap-1.5">
          <IconButton touch icon={<ChevronRight className="w-4 h-4" />} title="الشهر السابق" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx <= 0} />
          <span className="text-sm font-bold whitespace-nowrap">{MONTHS_AR[month - 1]} <span className="num">{year}</span></span>
          <IconButton touch icon={<ChevronLeft className="w-4 h-4" />} title="الشهر التالي" onClick={() => setIdx((i) => Math.min(MONTH_OPTIONS.length - 1, i + 1))} disabled={idx >= MONTH_OPTIONS.length - 1} />
        </div>
      }
    >
      {!row ? (
        <p className="text-[11px] text-slate-500">لا يوجد عقد نشط لهذا الشهر.</p>
      ) : (
        <>
          <div dir="ltr" className="flex gap-1.5 overflow-x-auto pb-2">
            {Array.from({ length: dim }, (_, i) => row.days[i]).map((day) => (
              <div key={day.date} className={cn('shrink-0 w-14 rounded border border-slate-200 text-center py-1.5', KIND_TINT[day.kind] || 'bg-white')}>
                <div className="text-[9px] text-slate-400 font-semibold">{dayOfWeekAr(isoDay(year, month, day.day)).slice(0, 2)}</div>
                <div className="num text-sm font-bold text-slate-800">{day.day}</div>
                {day.hours === null
                  ? <div className="text-[10px] text-slate-300">—</div>
                  : <Num value={day.hours} kind="hours" dp={0} className={cn('text-[11px]', day.adjusted && 'text-blue-600 font-bold')} />}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-1 mb-3">
            {LEGEND.map((l) => (
              <span key={l.kind} className="flex items-center gap-1 text-[10px] text-slate-600">
                <span className={cn('w-2.5 h-2.5 rounded-sm border border-slate-300', KIND_TINT[l.kind] || 'bg-white')} /> {l.label}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <KpiCard label="إجمالي الساعات الفعلية" value={<Num value={row.actual} kind="hours" />} tone="blue" />
            <KpiCard label="المطلوب (المرجع)" value={<Num value={row.matloub} kind="hours" />} tone="slate" />
            <KpiCard label="إضافي (مصرَّح/غير مصرَّح)" value={<span><Num value={row.otAuthorised} kind="hours" tone="good" />{' / '}<Num value={row.otUnauthorised} kind="hours" tone={row.otUnauthorised > 0 ? 'bad' : 'auto'} /></span>} tone="amber" />
            <KpiCard label="راحة + عطلة رسمية" value={<Num value={row.rest + row.holiday} kind="hours" />} tone="purple" />
          </div>
        </>
      )}
    </Card>
  )
}

// ── قسيمتي ───────────────────────────────────────────────────────────────────
function SlipTab() {
  const slip = useMemo(() => buildPayslip(ME.jobNo), [])
  const earnings = slip.lines.filter((l) => l.kind === 'استحقاق')
  const deductions = slip.lines.filter((l) => l.kind === 'استقطاع')

  return (
    <Card title={`قسيمة راتب — ${slip.period}`} icon={<ReceiptText className="w-3.5 h-3.5" />} refId="FR-PAY-7"
      footer={
        <div className="flex items-center justify-between">
          <span className="text-[10px] text-slate-500">باقي السلفة بعد هذا القسط</span>
          <Num value={slip.advanceRemaining} kind="money" suffix=" د.أ" tone="total" />
        </div>
      }
    >
      {slip.blockReason && <Callout tone="red" title="القسيمة محجوبة">{slip.blockReason}</Callout>}
      <div className="space-y-1 mt-2">
        <div className="text-[10px] font-bold text-slate-500 mb-1">الاستحقاقات</div>
        {earnings.map((l) => (
          <div key={l.code} className="flex items-center justify-between text-xs border-b border-slate-100 py-1.5">
            <span className="text-slate-700">{l.label}{l.hours !== undefined && <span className="text-[10px] text-slate-400"> — <Num value={l.hours} kind="hours" className="text-[10px]" /> س</span>}</span>
            <WhyThisNumber value={l.amount} kind="money" steps={l.trace} />
          </div>
        ))}
      </div>
      <div className="space-y-1 mt-3">
        <div className="text-[10px] font-bold text-slate-500 mb-1">الاستقطاعات</div>
        {deductions.length === 0 && <p className="text-[11px] text-slate-400">لا استقطاعات هذا الشهر.</p>}
        {deductions.map((l) => (
          <div key={l.code} className="flex items-center justify-between text-xs border-b border-slate-100 py-1.5">
            <span className="text-slate-700">{l.label}</span>
            <WhyThisNumber value={-l.amount} kind="money" steps={l.trace} />
          </div>
        ))}
        <div className="flex items-center justify-between text-xs py-1.5">
          <span className="text-slate-500">الضمان الاجتماعي — حصة الشركة (لا تُخصم منك)</span>
          <Num value={slip.ssEmployer} kind="money" tone="muted" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2.5 mt-3 pt-3 border-t border-slate-200">
        <KpiCard label="إجمالي الاستحقاق" value={<Num value={slip.gross} kind="money" />} tone="blue" />
        <KpiCard label="إجمالي الاستقطاع" value={<Num value={slip.deductions} kind="money" tone="bad" />} tone="red" />
        <KpiCard label="الصافي" value={<Num value={slip.net} kind="money" tone="total" />} tone="emerald" />
      </div>
    </Card>
  )
}

// ── رصيد سلفتي ───────────────────────────────────────────────────────────────
function AdvanceTab() {
  const a = MY_ADVANCE
  const installmentAmount = a.installments ? +(a.approved / a.installments).toFixed(3) : 0
  const remainingInstallments = Math.max(0, a.installments - a.paidInstallments)
  const pct = a.installments ? Math.round((a.paidInstallments / a.installments) * 100) : 0

  return (
    <Card title="رصيد سلفتي" icon={<Wallet className="w-3.5 h-3.5" />} refId="FR-PAY-7">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 mb-3">
        <KpiCard label="الرصيد الحالي المتبقي" value={<Num value={ME.advanceBalance} kind="money" suffix=" د.أ" />} tone="amber" />
        <KpiCard label="المبلغ المعتمد أصلاً" value={<Num value={a.approved} kind="money" suffix=" د.أ" />} tone="blue" />
        <KpiCard label="قسط شهري ثابت" value={<Num value={installmentAmount} kind="money" suffix=" د.أ" />} tone="slate" />
      </div>

      <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
        <span>الأقساط المسدَّدة</span>
        <span className="num font-bold text-slate-700">{a.paidInstallments} / {a.installments}</span>
      </div>
      <div dir="ltr" className="h-3 bg-slate-100 rounded-full overflow-hidden border border-slate-200 mb-3">
        <div className="h-full bg-blue-600" style={{ width: `${pct}%` }} />
      </div>

      {a.note && <Callout tone="amber" className="mb-3">{a.note}</Callout>}

      <div className="text-[10px] font-bold text-slate-500 mb-1.5">جدول الأقساط</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {Array.from({ length: a.installments }, (_, i) => i + 1).map((n) => (
          <div key={n} className={cn('border rounded p-2 flex items-center justify-between', n <= a.paidInstallments ? 'bg-emerald-50/60 border-emerald-200' : 'bg-white border-slate-200')}>
            <span className="text-[11px] font-semibold text-slate-600">القسط {n}</span>
            <div className="flex items-center gap-1.5">
              <Num value={installmentAmount} kind="money" className="text-[11px]" />
              <Badge tone={n <= a.paidInstallments ? 'emerald' : 'slate'}>{n <= a.paidInstallments ? 'مسدَّد' : 'قادم'}</Badge>
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-slate-400 mt-2">متبقٍ <span className="num font-bold">{remainingInstallments}</span> قسطاً · طلب بتاريخ <span className="num">{fmtDate(a.requestedAt)}</span></p>
    </Card>
  )
}

// ── طلب إجازة ────────────────────────────────────────────────────────────────
function LeaveTab() {
  const [typeCode, setTypeCode] = useState(LEAVE_TYPES[0].code)
  const [from, setFrom] = useState('2026-09-05')
  const [to, setTo] = useState('2026-09-06')
  const [note, setNote] = useState('')
  const [docConfirmed, setDocConfirmed] = useState(false)
  const [requests, setRequests] = useState<LeaveRequest[]>(SEEDED_REQUESTS)
  const [justSubmitted, setJustSubmitted] = useState(false)

  const type = LEAVE_TYPES.find((t) => t.code === typeCode) ?? LEAVE_TYPES[0]
  const days = Math.max(0, Math.round((new Date(to + 'T00:00:00').getTime() - new Date(from + 'T00:00:00').getTime()) / 86400000) + 1)
  const usedPending = requests.filter((r) => r.typeCode === typeCode && r.status !== 'مرفوضة').reduce((s, r) => s + r.days, 0)
  const available = LEAVE_BALANCES[typeCode] - usedPending
  const exceeds = days > available
  const missingDoc = type.requiresDoc && !docConfirmed
  const canSubmit = days > 0 && !exceeds && !missingDoc

  function submit() {
    if (!canSubmit) return
    const req: LeaveRequest = {
      id: `LR-${1003 + requests.length}`, typeCode, from, to, days, note,
      status: 'قيد المراجعة', submittedAt: '2026-08-26',
    }
    setRequests((prev) => [req, ...prev])
    setNote(''); setDocConfirmed(false); setJustSubmitted(true)
  }

  return (
    <>
      <Card title="أرصدة الإجازات" refId="A-7">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {LEAVE_TYPES.map((t) => (
            <Stat key={t.code} label={t.name} value={<Num value={LEAVE_BALANCES[t.code]} kind="hours" dp={1} suffix=" يوم" />} />
          ))}
        </div>
      </Card>

      <Card title="طلب إجازة جديد" icon={<CalendarPlus className="w-3.5 h-3.5" />} refId="§5.10">
        {/* DS-54 — touch form: ≥44px controls and text-sm, same components as the ERP desks. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="نوع الإجازة" required>
            <Select className={TOUCH_FLD} value={typeCode} onChange={(e) => { setTypeCode(e.target.value); setJustSubmitted(false) }}>
              {LEAVE_TYPES.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </Select>
          </Field>
          <ReadOnly label="الرصيد المتاح لهذا النوع" value={<Num value={available} kind="hours" dp={1} suffix=" يوم" tone={available <= 0 ? 'bad' : 'good'} />} />
          <Field label="من تاريخ" required>
            <Input className={TOUCH_FLD} type="date" numeric value={from} onChange={(e) => { setFrom(e.target.value); setJustSubmitted(false) }} />
          </Field>
          <Field label="إلى تاريخ" required>
            <Input className={TOUCH_FLD} type="date" numeric value={to} onChange={(e) => { setTo(e.target.value); setJustSubmitted(false) }} />
          </Field>
        </div>

        <Field label="ملاحظة (اختياري)" className="mt-3">
          <Input className={TOUCH_FLD} value={note} onChange={(e) => setNote(e.target.value)} placeholder="سبب الإجازة…" />
        </Field>

        {type.requiresDoc && (
          <Checkbox className="mt-2 min-h-[44px] !text-sm" checked={docConfirmed} onChange={(e) => setDocConfirmed(e.target.checked)} label={`أرفقت المستند المطلوب لـ«${type.name}»`} />
        )}

        <div className="mt-3">
          {days <= 0 ? (
            <Callout tone="red">تاريخ النهاية يجب أن يكون بعد تاريخ البداية.</Callout>
          ) : exceeds ? (
            <Callout tone="red" title="الرصيد لا يكفي">
              الطلب <Num value={days} kind="int" /> يوم، والمتاح فقط <Num value={available} kind="hours" dp={1} /> يوم لهذا النوع.
            </Callout>
          ) : (
            <Callout tone="blue" title="فحص الرصيد الحي">
              سيُستهلك <Num value={days} kind="int" /> يوم، ويتبقى بعد الطلب <Num value={+(available - days).toFixed(1)} kind="hours" dp={1} /> يوم.
            </Callout>
          )}
        </div>

        {justSubmitted && (
          <Callout tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} className="mt-2">
            أُرسل طلبك ودخل طابور المراجعة — ستصلك حالة الاعتماد عبر الإشعارات.
          </Callout>
        )}

        <Button variant="primary" touch icon={<Send className="w-4 h-4" />} className="mt-3" disabled={!canSubmit} onClick={submit}>
          إرسال الطلب
        </Button>
      </Card>

      <Card title="طلباتي" icon={<ShieldCheck className="w-3.5 h-3.5" />}>
        <div className="space-y-1.5">
          {requests.map((r) => {
            const t = LEAVE_TYPES.find((x) => x.code === r.typeCode)!
            const tone: Tone = r.status === 'معتمدة' ? 'emerald' : r.status === 'مرفوضة' ? 'red' : 'amber'
            return (
              <div key={r.id} className="flex items-center justify-between gap-2 border-b border-slate-100 py-1.5 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-slate-800">{t.name}</div>
                  <div className="text-[10px] text-slate-500">
                    <span className="num">{fmtDate(r.from)}</span> → <span className="num">{fmtDate(r.to)}</span> · <Num value={r.days} kind="int" /> يوم
                  </div>
                </div>
                <Badge tone={tone}>{r.status}</Badge>
              </div>
            )
          })}
        </div>
      </Card>
    </>
  )
}
