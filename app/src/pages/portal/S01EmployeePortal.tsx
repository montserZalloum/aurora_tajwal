import { useEffect, useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Smartphone, UserSquare2, CalendarDays, ReceiptText, Wallet, CalendarPlus,
  Building2, AlertTriangle, CheckCircle2, Send, Plus,
} from 'lucide-react'
import { submitAdvanceRequestSchema, submitLeaveRequestSchema, ATTENDANCE_DAY_STATUS_AR } from '@tajwal/contracts'
import type { AdvanceStatus, AttendanceApprovalReason, AttendanceSegment, LeaveRequestStatus, PayslipLineType } from '@tajwal/contracts'
import { Page, EmptyState } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, Stat, ReadOnly } from '../../ui/Field'
import { Segmented } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import {
  useMe, useMyAttendance, useMyPayslip, useMyAdvances, useMyLeaveBalances,
  useSubmitLeaveRequest, useSubmitAdvanceRequest,
  type LeaveBalanceRow, type MeResponse, type MyAttendanceResponse,
  type SubmitAdvanceRequestInput, type SubmitLeaveRequestInput,
} from '../../api/employee'
import { usePayslipTrace } from '../../api/payroll'
import { useDepartmentNames, useLeaveTypeNames, useSiteNames } from '../../api/name-resolvers'
import { businessToday, currentPeriod, shiftPeriod, toBusinessDateTimeLocal } from '../../lib/business-date'
import { SEGMENT_ORIGIN_AR } from '../../lib/segment-origin'
import { payrollTraceToDisplaySteps } from '../../api/traces'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * S-1 — بوابة الموظف. WIRED (P6-T14). `FR-EMP-12`, spec §2.10/§5; PD-463 (the
 * screen's own permission is `workflow.employee.view`/`.request`, never
 * `portals.*` — this is the same SPA, no third device class).
 *
 * Every read is `useMe*` over `/portal/me/*` (`../../api/employee.ts`), scoped
 * server-side to the session's own `person_id` — nothing here reads `../../data`
 * or a local `ME` constant any more. The slip tab reuses P-4's own trace hook
 * (`usePayslipTrace`, `../../api/payroll.ts`) and display-step mapper
 * (`payrollTraceToDisplaySteps`, `../../api/traces.ts`) rather than duplicating
 * either — the assembled response IS phase 5's own shape (`AssembledPayslipResponse`).
 *
 * DS-54 (touch, ≥44px, `text-sm`): `Page`'s `contentClass="text-sm"`, `Segmented`/
 * `Button`/`DataTable` all carry `touch`. Every grid is MOBILE-FIRST
 * (`grid-cols-1 …`) so it collapses to one column at phone width without any JS
 * breakpoint watcher (spec §5, third meeting §2.3 — no horizontal grids).
 */

/** The month stepper the attendance and slip tabs share — a worker looks at LAST month's
 *  slip as often as this month's (the walk: the live month had no slip yet). */
function MonthStepper({ period, onChange }: { period: string; onChange: (p: string) => void }) {
  return (
    <div className="flex items-center gap-2 shrink-0">
      <button
        data-testid={TESTIDS.s1.previousMonth}
        type="button"
        className="min-h-[44px] min-w-[44px] px-3 rounded border border-slate-300 bg-white text-sm"
        onClick={() => onChange(shiftPeriod(period, -1))}
        title="الشهر السابق"
      >
        ‹
      </button>
      <span className="num text-sm font-bold text-slate-800">{period}</span>
      <button
        data-testid={TESTIDS.s1.nextMonth}
        type="button"
        className="min-h-[44px] min-w-[44px] px-3 rounded border border-slate-300 bg-white text-sm"
        onClick={() => onChange(shiftPeriod(period, 1))}
        title="الشهر التالي"
      >
        ›
      </button>
    </div>
  )
}

/** DS-54 — ≥44px form control on the worker's tablet. */
const TOUCH_FLD = 'min-h-[44px] text-sm'

/**
 * `WhyThisNumber.value` is typed `number`, but its `<Num>` renders an amount
 * STRING at the server's own scale (INV-5). The wire string is handed through
 * unchanged — a render projection, never arithmetic. Same idiom as
 * `P04Payslip.tsx`'s own `wireAmount` — copied, not imported (CONVENTIONS §1).
 */
const wireAmount = (amount: string): number => amount as unknown as number

/** Inclusive day count between two `yyyy-MM-dd` strings, never negative. */
function dayCount(from: string, to: string): number {
  if (!from || !to) return 0
  const a = Date.parse(`${from}T00:00:00`)
  const b = Date.parse(`${to}T00:00:00`)
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return Math.max(0, Math.round((b - a) / 86400000) + 1)
}

/** `payslip_line.line_type` (spec §1.2) — 22 values. Same labels as
 *  `PAYSLIP_LINE_TYPE_AR` in `pages/payroll/P04/vocab.ts` — copied, not imported. */
const LINE_TYPE_LABEL: Record<PayslipLineType, string> = {
  basic: 'الأجر الأساسي',
  rest_entitlement: 'استحقاق يوم الراحة',
  holiday_allowance: 'بدل العطلة الرسمية',
  overtime: 'العمل الإضافي',
  rest_day_work: 'العمل في يوم الراحة',
  holiday_work: 'العمل في العطلة',
  allowance_general: 'بدل عام',
  allowance_personal: 'بدل شخصي',
  allowance_purpose: 'بدل غايات',
  bonus: 'مكافأة',
  leave_pay: 'أجر إجازة',
  difference_positive: 'فرق موجب',
  difference_negative: 'فرق سالب',
  advance_repayment: 'قسط سلفة',
  penalty: 'غرامة',
  ss_employee: 'الضمان الاجتماعي — حصة العامل',
  ss_employer_display: 'الضمان الاجتماعي — حصة صاحب العمل',
  income_tax: 'ضريبة الدخل',
  eos_accrual: 'استحقاق نهاية الخدمة',
  settlement_component: 'بند تسوية',
  transfer_in: 'نقل وارد',
  transfer_out: 'نقل صادر',
  negative_net_carry: 'ترحيل صافٍ سالب',
  employer_absorbed: 'تتحمله الشركة',
  carried_negative_net: 'مُرحَّل من شهر سابق',
}

const LEAVE_STATUS_LABEL: Record<LeaveRequestStatus, string> = {
  requested: 'قيد المراجعة',
  approved: 'معتمدة',
  rejected: 'مرفوضة',
  cancelled: 'ملغاة',
}
/** Narrower than `Tone` — `Callout`'s own tone union has no `purple`/`orange`/`cyan`/`pink`. */
const LEAVE_STATUS_TONE: Record<LeaveRequestStatus, 'amber' | 'emerald' | 'red' | 'slate'> = {
  requested: 'amber', approved: 'emerald', rejected: 'red', cancelled: 'slate',
}

const ADVANCE_STATUS_LABEL: Record<AdvanceStatus, string> = {
  requested: 'قيد المراجعة',
  under_review: 'قيد الدراسة',
  approved: 'معتمدة',
  disbursed: 'مصروفة',
  completed: 'مكتملة',
  rejected: 'مرفوضة',
  cancelled: 'ملغاة',
}
const ADVANCE_STATUS_TONE: Record<AdvanceStatus, Tone> = {
  requested: 'amber', under_review: 'amber', approved: 'blue', disbursed: 'emerald',
  completed: 'slate', rejected: 'red', cancelled: 'slate',
}

const ATTENDANCE_APPROVAL_TONE: Record<AttendanceApprovalReason, Tone> = {
  unsigned: 'amber',
  no_sheet: 'amber',
  in_chain: 'amber',
  returned: 'red',
  no_chain: 'red',
  no_department: 'red',
  changed_after_approval: 'red',
  changed_since_run_start: 'red',
  approved: 'emerald',
}
const ATTENDANCE_APPROVAL_LABEL: Record<AttendanceApprovalReason, string> = {
  unsigned: 'غير موقّع',
  no_sheet: 'لا يوجد كشف يومي',
  in_chain: 'ضمن سلسلة الاعتماد',
  returned: 'مُعاد',
  no_chain: 'بلا سلسلة اعتماد سارية',
  no_department: 'سجل بلا قسم — لا كشف يومي له',
  changed_after_approval: 'تغيّر بعد الاعتماد',
  changed_since_run_start: 'تغيّر الكشف بعد احتساب الدفعة — أعِد احتساب دفعة جديدة',
  approved: 'مكتمل الاعتماد',
}

const TABS = [
  { id: 'id', label: 'بياناتي', icon: <UserSquare2 className="w-4 h-4" /> },
  { id: 'att', label: 'دوامي', icon: <CalendarDays className="w-4 h-4" /> },
  { id: 'slip', label: 'قسيمتي', icon: <ReceiptText className="w-4 h-4" /> },
  { id: 'advance', label: 'رصيد سلفتي', icon: <Wallet className="w-4 h-4" /> },
  { id: 'leave', label: 'طلب إجازة', icon: <CalendarPlus className="w-4 h-4" /> },
] as const
type TabId = (typeof TABS)[number]['id']

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<TabId>('id')
  const [period, setPeriod] = useState<string>(() => currentPeriod())
  const meQuery = useMe()
  const me = meQuery.data

  return (
    <Page screen={screen} icon={<Smartphone className="w-4 h-4" />} contentClass="text-sm">
      <Card bodyClass="p-3 flex items-center justify-between gap-3 flex-wrap" className="shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-11 h-11 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center text-base shrink-0">
            {me?.display_name.slice(0, 1) ?? '؟'}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-800 truncate">{me?.display_name ?? '—'}</div>
            <div className="text-[11px] text-slate-500 truncate">
              {me?.job_no ? <Code>{me.job_no}</Code> : '—'}
            </div>
          </div>
        </div>
      </Card>

      <Segmented
        data-testid={TESTIDS.s1.tabs}
        touch
        value={tab}
        onChange={(v) => setTab(v as TabId)}
        options={TABS.map((t) => ({
          value: t.id,
          label: t.label,
          icon: t.icon,
          testId: ({ id: TESTIDS.s1.identityTab, att: TESTIDS.s1.attendanceTab, slip: TESTIDS.s1.slipTab, advance: TESTIDS.s1.advanceTab, leave: TESTIDS.s1.leaveTab })[t.id],
        }))}
        className="shrink-0 self-start"
      />

      {meQuery.isError ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل بياناتك">
          {meQuery.error.messageAr || meQuery.error.messageEn}
        </Callout>
      ) : (
        <>
          {tab === 'id' && (me ? <IdentityTab me={me} /> : <EmptyState title="جارٍ تحميل بياناتك…" />)}
          {tab === 'att' && <AttendanceTab period={period} onPeriod={setPeriod} />}
          {tab === 'slip' && <SlipTab period={period} onPeriod={setPeriod} />}
          {tab === 'advance' && <AdvanceTab />}
          {tab === 'leave' && <LeaveTab contractId={me?.contracts[0]?.id ?? null} />}
        </>
      )}
    </Page>
  )
}

// ── بياناتي ──────────────────────────────────────────────────────────────────
function IdentityTab({ me }: { me: MeResponse }) {
  const siteNames = useSiteNames(me.contracts.map((contract) => contract.site_id))
  const departmentNames = useDepartmentNames(me.contracts.map((contract) => contract.department_id).filter((id): id is string => !!id))

  return (
    <>
      <Card title="الهوية الشخصية" refId="FR-EMP-12">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          <Stat label="الاسم الكامل" value={me.display_name} />
          <Stat label="الرقم الوظيفي الموحّد" value={me.job_no ? <Code>{me.job_no}</Code> : '—'} />
          <Stat label="عدد العقود النشطة" value={<Num value={me.contracts.length} kind="int" />} />
        </div>
      </Card>

      {me.contracts.length === 0 ? (
        <Callout tone="amber">لا يوجد عقد نشط على حسابك حالياً.</Callout>
      ) : (
        me.contracts.map((c) => (
          <Card key={c.id} title="العقد" icon={<Building2 className="w-3.5 h-3.5" />} refId="§5.10">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              <Stat
                label="العقد"
                value={[
                  me.display_name,
                  c.attendance_type,
                  siteNames.byId.get(c.site_id),
                  c.department_id ? departmentNames.byId.get(c.department_id) : undefined,
                  fmtDate(c.valid_from),
                ].filter(Boolean).join(' · ')}
              />
              <Stat label="نوع الدوام" value={<Badge tone="slate">{c.attendance_type}</Badge>} />
              <Stat label="الموقع" value={siteNames.byId.get(c.site_id) ?? '—'} />
              <Stat label="القسم" value={c.department_id ? (departmentNames.byId.get(c.department_id) ?? '—') : '—'} />
              <Stat label="بداية العقد" value={<span className="num">{fmtDate(c.valid_from)}</span>} />
              <Stat
                label="نهاية العقد"
                value={c.valid_to ? <span className="num">{fmtDate(c.valid_to)}</span> : <Badge tone="emerald">ساري</Badge>}
              />
            </div>
          </Card>
        ))
      )}
    </>
  )
}

// ── دوامي ────────────────────────────────────────────────────────────────────
type MyAttendanceRow = MyAttendanceResponse['rows'][number]

/** An arrival instant as the Asia/Amman wall clock `HH:MM` — never the browser's zone. */
function fmtClock(iso: string): string {
  return toBusinessDateTimeLocal(new Date(iso)).slice(11)
}

/**
 * PD-673 R1/D2 — the employee's OWN segment: its two Amman clocks and its ORIGIN in
 * words. The origin map is the shared one (`lib/segment-origin.ts`), so this screen and
 * T-1/T-4/T-6/T-8 and the client portal cannot disagree about the same word; the enum
 * key and the row's own `pair_id` are never rendered text — the id rides a `data-row-key`
 * (this file's convention for an opaque test handle).
 */
function MySegment({ segment }: { segment: AttendanceSegment }) {
  return (
    <div data-testid={TESTIDS.s1.rowSegment} data-row-key={segment.pair_id} className="flex flex-wrap items-center gap-x-2 text-[10px]">
      <span className="num font-bold text-slate-700">
        {fmtClock(segment.in_at)}<span className="px-0.5 text-slate-400">–</span>{fmtClock(segment.out_at)}
      </span>
      <span data-testid={TESTIDS.s1.rowSegmentOrigin} className="text-slate-500">{SEGMENT_ORIGIN_AR[segment.origin]}</span>
    </div>
  )
}

/**
 * R9/OD-6 — an `exempt` day carries NO hour requirement, so the hours cell renders «—»
 * (a dash, never a numeral) rather than a 0 the employee reads as a missed day. The DAY
 * STATE is the day-facts verdict the server resolved (`ATTENDANCE_DAY_STATUS_AR`), never
 * re-derived in the screen, and it is what makes an exempt day with evidence-only punches
 * read as a day that was judged — not a missing one.
 */
function AttendanceTab({ period, onPeriod }: { period: string; onPeriod: (p: string) => void }) {
  const attendanceQuery = useMyAttendance(period)

  if (attendanceQuery.isError) {
    return (
      <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل دوامك">
        {attendanceQuery.error.messageAr || attendanceQuery.error.messageEn}
      </Callout>
    )
  }

  const data = attendanceQuery.data
  const rows = data?.rows ?? []
  const totalHours = rows.reduce((s, r) => s + r.payable_seconds, 0) / 3600

  const cols: Col<MyAttendanceRow>[] = [
    { key: 'date', header: 'التاريخ', render: (r) => <span className="num">{fmtDate(r.entry_date)}</span> },
    {
      key: 'hours', header: 'الساعات المستحقة', numeric: true,
      render: (r) => r.day_status === 'exempt' ? <span className="text-slate-400">—</span> : <Num value={r.payable_seconds / 3600} kind="hours" />,
    },
    {
      // PD-673 R1/D2 — the hours above are a number; these are the fact. The origin on
      // each keeps an accepted roster suggestion visibly «accepted by a supervisor» in
      // the employee's own portal too.
      key: 'segments', header: 'فترات اليوم',
      render: (r) => r.segments.length
        ? (
          <div data-testid={TESTIDS.s1.rowSegments} className="space-y-0.5">
            {r.segments.map((segment) => <MySegment key={segment.pair_id} segment={segment} />)}
          </div>
        )
        : <span className="text-slate-400">—</span>,
    },
    {
      // PD-673 R9 — the day's state, in words: «معفى من البصمة» on an exempt day, and the
      // other verdicts in the day-facts vocabulary. Distinct from the approval reason below.
      key: 'day_status', header: 'حالة اليوم',
      render: (r) => <span data-testid={TESTIDS.s1.rowDayStatus}>{ATTENDANCE_DAY_STATUS_AR[r.day_status]}</span>,
    },
    {
      key: 'status', header: 'الحالة',
      render: (r) => <Badge tone={ATTENDANCE_APPROVAL_TONE[r.approval_reason]}>{ATTENDANCE_APPROVAL_LABEL[r.approval_reason]}</Badge>,
    },
  ]

  return (
    <Card
      title={`دوامي — ${period}`}
      actions={<MonthStepper period={period} onChange={onPeriod} />}
      icon={<CalendarDays className="w-3.5 h-3.5" />}
      refId="§5.10"
      bodyClass="p-0"
      footer={
        <div className="flex items-center justify-between">
          <RowCount n={data?.total_row_count ?? rows.length} label="يوم" />
          <span className="font-bold text-slate-700">
            إجمالي الساعات <Num value={totalHours} kind="hours" className="mr-1" />
          </span>
        </div>
      }
    >
      {!data ? (
        <EmptyState icon={<CalendarDays className="w-5 h-5" />} title="جارٍ التحميل…" />
      ) : rows.length === 0 ? (
        <EmptyState icon={<CalendarDays className="w-5 h-5" />} title="لا يوجد دوام مسجَّل لهذه الفترة" />
      ) : (
        <DataTable rowTestId={TESTIDS.s1.row} touch cols={cols} rows={rows} rowKey={(r) => r.attendance_record_id} />
      )}
    </Card>
  )
}

// ── قسيمتي ───────────────────────────────────────────────────────────────────
function SlipTab({ period, onPeriod }: { period: string; onPeriod: (p: string) => void }) {
  const payslipQuery = useMyPayslip(period)
  const assembled = payslipQuery.data
  const slips = assembled?.slips ?? []
  const primarySlipId = assembled?.primary_payslip_id ?? slips[0]?.id ?? null

  const traceQuery = usePayslipTrace(primarySlipId)
  const stepsByLine = useMemo(() => {
    const map = new Map<string, TraceStep[]>()
    for (const entry of traceQuery.data?.lines ?? []) {
      map.set(entry.line_id, payrollTraceToDisplaySteps(entry.steps))
    }
    return map
  }, [traceQuery.data])

  const stepper = (
    <div className="flex items-center justify-between gap-2 shrink-0">
      <span className="text-sm font-semibold text-slate-700">قسيمة راتب</span>
      <MonthStepper period={period} onChange={onPeriod} />
    </div>
  )
  if (payslipQuery.isError) {
    return (
      <>
        {stepper}
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل قسيمتك">
          {payslipQuery.error.messageAr || payslipQuery.error.messageEn}
        </Callout>
      </>
    )
  }
  if (!assembled) {
    return <>{stepper}<EmptyState icon={<ReceiptText className="w-5 h-5" />} title="جارٍ تحميل القسيمة…" /></>
  }
  if (slips.length === 0) {
    return <>{stepper}<EmptyState icon={<ReceiptText className="w-5 h-5" />} title="لا توجد قسيمة لهذه الفترة" /></>
  }

  const lines = assembled.person_level_lines

  return (
    <>
      {stepper}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
        {slips.map((s) => (
          <KpiCard
            key={s.id}
            label={s.is_person_primary ? 'الصافي — العقد الرئيسي' : 'الصافي — عقد شقيق'}
            value={<Num value={s.net} kind="money" tone="total" />}
            tone="blue"
          />
        ))}
        {slips.length > 1 && (
          <KpiCard label="الصافي المجمَّع" value={<Num value={assembled.summed_net} kind="money" tone="total" />} tone="emerald" />
        )}
      </div>

      <Card title={`قسيمة راتب — ${assembled.period}`} icon={<ReceiptText className="w-3.5 h-3.5" />} refId="FR-PAY-7">
        <div className="space-y-1">
          {slips.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 text-xs border-b border-slate-100 py-1.5">
              <span className="text-slate-500 flex items-center gap-1.5 min-w-0">
                {s.is_person_primary ? 'العقد الرئيسي' : 'عقد شقيق'} · {[s.person_name_ar ?? assembled.person_name_ar, s.job_title_ar, s.site_name_ar, s.department_name_ar, s.period_ref].filter(Boolean).join(' · ') || '—'}
              </span>
              <span className="flex items-center gap-3 shrink-0">
                <Num value={s.gross} kind="money" />
                <Num value={s.deductions} kind="money" tone="bad" />
                <Num value={s.net} kind="money" tone="total" bold />
              </span>
            </div>
          ))}
        </div>

        <div className="text-[10px] font-bold text-slate-500 mt-3 mb-1">
          بنود على مستوى الشخص — الضمان الاجتماعي وما شابه
        </div>
        {lines.length === 0 ? (
          <p className="text-[11px] text-slate-400">لا توجد بنود شخصية لهذه الفترة.</p>
        ) : (
          lines.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-2 text-xs border-b border-slate-100 py-1.5">
              <span className="text-slate-700 flex items-center gap-1.5 flex-wrap">
                {LINE_TYPE_LABEL[l.line_type]}
                {l.line_type === 'ss_employer_display' && (
                  <Badge tone="slate">معلوماتي — لا تُخصم من صافيك</Badge>
                )}
              </span>
              <WhyThisNumber value={wireAmount(l.amount)} kind="money" steps={stepsByLine.get(l.id) ?? []} />
            </div>
          ))
        )}
      </Card>
    </>
  )
}

// ── رصيد سلفتي ───────────────────────────────────────────────────────────────
function AdvanceTab() {
  const pageState = usePage('advances')
  const advancesQuery = useMyAdvances({ page: pageState.page, limit: pageState.limit })
  const submitAdvance = useSubmitAdvanceRequest()
  const [requesting, setRequesting] = useState(false)

  const data = advancesQuery.data
  const rows = data?.rows ?? []

  return (
    <>
      <Card
        title="سلفياتي"
        icon={<Wallet className="w-3.5 h-3.5" />}
        refId="FR-PAY-7"
        actions={
          <Button data-testid={TESTIDS.s1.requestAdvance} variant="primary" touch icon={<Plus className="w-4 h-4" />} onClick={() => setRequesting(true)}>
            طلب سلفة جديدة
          </Button>
        }
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={data?.total_row_count ?? 0} label="سلفة" />
            <Pager data-testid={TESTIDS.s1.pager} page={pageState.page} limit={pageState.limit} totalRowCount={data?.total_row_count ?? 0} onPage={pageState.setPage} />
          </div>
        )}
      >
        {submitAdvance.isSuccess && submitAdvance.data && (
          <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
            أُرسل طلب سلفتك — الحالة: {ADVANCE_STATUS_LABEL[submitAdvance.data.status]}
          </Callout>
        )}
        {advancesQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {advancesQuery.error.messageAr || advancesQuery.error.messageEn}
          </Callout>
        ) : !data ? (
          <EmptyState icon={<Wallet className="w-5 h-5" />} title="جارٍ التحميل…" />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Wallet className="w-5 h-5" />} title="لا توجد سلف مسجَّلة" hint="اضغط «طلب سلفة جديدة» لتقديم طلب." />
        ) : (
          <div className="divide-y divide-slate-100">
            {rows.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 py-2 text-xs flex-wrap">
                <div>
                  <div className="text-slate-500 text-[10px]">طُلبت <span className="num">{fmtDate(a.requested_at)}</span></div>
                  <Badge tone={ADVANCE_STATUS_TONE[a.status]}>{ADVANCE_STATUS_LABEL[a.status]}</Badge>
                </div>
                <div className="flex items-center gap-3">
                  <Stat label="المطلوب" value={<Num value={a.requested_amount} kind="money" />} />
                  <Stat label="المعتمد" value={a.approved_amount ? <Num value={a.approved_amount} kind="money" /> : '—'} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {requesting && (
        <AdvanceRequestModal
          submit={submitAdvance}
          onClose={() => setRequesting(false)}
        />
      )}
    </>
  )
}

function AdvanceRequestModal({
  submit, onClose,
}: {
  submit: ReturnType<typeof useSubmitAdvanceRequest>
  onClose: () => void
}) {
  // No explicit `useForm<T>()` generic: `submitAdvanceRequestSchema`'s three
  // `.nullable().default(null)` fields make zod's OWN input/output types diverge
  // (input: optional; output, `SubmitAdvanceRequestInput`: always present) —
  // `zodResolver`'s inferred type already reconciles the two; naming
  // `SubmitAdvanceRequestInput` here a second time just fights it.
  const {
    register, handleSubmit, formState: { errors },
  } = useForm({
    resolver: zodResolver(submitAdvanceRequestSchema),
    defaultValues: { requested_amount: '', pay_cycle_id: null, request_window_id: null, statement_ref: null },
  })

  const onSubmit = handleSubmit((values) => {
    submit.mutate(values as SubmitAdvanceRequestInput, { onSuccess: onClose })
  })

  return (
      <Modal
      data-testid={TESTIDS.s1.advanceDialog}
      open
      onClose={onClose}
      title="طلب سلفة جديدة"
      icon={<Wallet className="w-4 h-4" />}
      width="max-w-sm"
      refId="§2.10"
      footer={
        <>
          <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button data-testid={TESTIDS.s1.submitAdvance} variant="primary" touch onClick={onSubmit} disabled={submit.isPending}>
            إرسال طلب السلفة
          </Button>
        </>
      }
    >
      <Field label="المبلغ المطلوب (د.أ)" required error={errors.requested_amount && 'أدخل مبلغاً صحيحاً'}>
        <Input data-testid={TESTIDS.s1.advanceAmount} numeric className={TOUCH_FLD} {...register('requested_amount')} placeholder="مثال: 150" />
      </Field>
      {submit.isError && <p className="text-[11px] text-red-600">{submit.error.messageAr || submit.error.messageEn}</p>}
    </Modal>
  )
}

// ── طلب إجازة ────────────────────────────────────────────────────────────────
function LeaveTab({ contractId }: { contractId: string | null }) {
  const pageState = usePage('leave_balances')
  const balancesQuery = useMyLeaveBalances({ page: pageState.page, limit: pageState.limit })
  const submitLeave = useSubmitLeaveRequest()
  const data = balancesQuery.data
  const rows = data?.rows ?? []
  const leaveTypeIds = useMemo(() => Array.from(new Set((data?.rows ?? []).map((row) => row.leave_type_id))), [data])
  const leaveTypeNames = useLeaveTypeNames(leaveTypeIds)

  return (
    <>
      <Card title="أرصدة الإجازات" refId="A-7" footer={(
        <div className="flex items-center justify-between gap-3">
          <RowCount n={data?.total_row_count ?? 0} label="رصيد" />
          <Pager data-testid={TESTIDS.s1.pager} page={pageState.page} limit={pageState.limit} totalRowCount={data?.total_row_count ?? 0} onPage={pageState.setPage} />
        </div>
      )}>
        {balancesQuery.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {balancesQuery.error.messageAr || balancesQuery.error.messageEn}
          </Callout>
        ) : !data ? (
          <EmptyState icon={<CalendarPlus className="w-5 h-5" />} title="جارٍ التحميل…" />
        ) : rows.length === 0 ? (
          <EmptyState icon={<CalendarPlus className="w-5 h-5" />} title="لا توجد أرصدة إجازات مسجَّلة" />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
            {rows.map((b) => (
              <Stat
                key={b.id}
                data-testid={TESTIDS.s1.leaveBalance}
                label={<span className="text-[10px]">{leaveTypeNames.byId.get(b.leave_type_id) ?? '—'}</span>}
                value={(
                  <span className="inline-flex items-center gap-2">
                    <Num value={b.available} kind="hours" suffix=" يوم" tone={Number(b.available) <= 0 ? 'bad' : 'good'} />
                    {b.unpaid_days !== '0.00' && (
                      <span data-testid={TESTIDS.s1.leaveUnpaidDays} className="text-[10px] font-normal text-red-700">
                        {b.unpaid_days} يوم مرضي غير مدفوع · 0٪
                      </span>
                    )}
                  </span>
                )}
              />
            ))}
          </div>
        )}
      </Card>

      {submitLeave.isSuccess && submitLeave.data && (
        <Callout tone={LEAVE_STATUS_TONE[submitLeave.data.status]} icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
          أُرسل طلبك ودخل طابور المراجعة — الحالة: {LEAVE_STATUS_LABEL[submitLeave.data.status]}
        </Callout>
      )}

      {contractId && rows.length > 0 && (
        <LeaveRequestForm contractId={contractId} balances={rows} submit={submitLeave} leaveTypeNames={leaveTypeNames.byId} />
      )}
    </>
  )
}

function LeaveRequestForm({
  contractId, balances, submit, leaveTypeNames,
}: {
  contractId: string
  balances: LeaveBalanceRow[]
  submit: ReturnType<typeof useSubmitLeaveRequest>
  leaveTypeNames: ReadonlyMap<string, string>
}) {
  const today = useMemo(() => businessToday(), [])
  // Same reasoning as `AdvanceRequestModal` — no explicit `useForm<T>()` generic;
  // `submitLeaveRequestSchema`'s `document_key` field has the same input/output
  // divergence `zodResolver`'s own inference already reconciles.
  const {
    register, handleSubmit, watch, setValue, formState: { errors },
  } = useForm({
    resolver: zodResolver(submitLeaveRequestSchema),
    defaultValues: {
      employment_contract_id: contractId,
      leave_type_id: balances[0]?.leave_type_id ?? '',
      from_date: today,
      to_date: today,
      days: '1',
      document_key: null,
    },
  })

  const fromDate = watch('from_date')
  const toDate = watch('to_date')
  const leaveTypeId = watch('leave_type_id')
  const days = useMemo(() => dayCount(fromDate, toDate), [fromDate, toDate])
  useEffect(() => {
    setValue('days', String(days))
  }, [days, setValue])

  const balance = balances.find((b) => b.leave_type_id === leaveTypeId)
  const exceeds = balance ? days > Number(balance.available) : false

  const onSubmit = handleSubmit((values) => {
    submit.mutate(values as SubmitLeaveRequestInput)
  })

  return (
    <Card title="طلب إجازة جديد" icon={<CalendarPlus className="w-3.5 h-3.5" />} refId="§5.10">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="نوع الإجازة" required>
          <Select data-testid={TESTIDS.s1.leaveType} className={TOUCH_FLD} {...register('leave_type_id')}>
            {balances.map((b) => (
              <option key={b.leave_type_id} value={b.leave_type_id}>
                {leaveTypeNames.get(b.leave_type_id) ?? '—'} — متاح {b.available} يوم
              </option>
            ))}
          </Select>
        </Field>
        <ReadOnly
          label="الرصيد المتاح لهذا النوع"
          value={balance ? <Num value={balance.available} kind="hours" suffix=" يوم" tone={exceeds ? 'bad' : 'good'} /> : '—'}
        />
        <Field label="من تاريخ" required error={errors.from_date && 'تاريخ غير صالح'}>
          <Input data-testid={TESTIDS.s1.leaveStart} className={TOUCH_FLD} type="date" numeric {...register('from_date')} />
        </Field>
        <Field label="إلى تاريخ" required error={errors.to_date && 'يجب أن يكون بعد تاريخ البداية'}>
          <Input data-testid={TESTIDS.s1.leaveEnd} className={TOUCH_FLD} type="date" numeric {...register('to_date')} />
        </Field>
      </div>

      <div className="mt-3">
        {days <= 0 ? (
          <Callout tone="red">تاريخ النهاية يجب أن يكون بعد تاريخ البداية أو يساويه.</Callout>
        ) : exceeds ? (
          <Callout tone="red" title="الرصيد لا يكفي">
            الطلب <Num value={days} kind="int" /> يوم، والمتاح فقط <Num value={balance?.available ?? '0'} kind="hours" /> يوم لهذا النوع.
          </Callout>
        ) : (
          <Callout tone="blue" title="فحص الرصيد الحي">
            سيُستهلك <Num value={days} kind="int" /> يوم من رصيدك.
          </Callout>
        )}
      </div>

      {submit.isError && <p className="text-[11px] text-red-600 mt-2">{submit.error.messageAr || submit.error.messageEn}</p>}

      <Button
        data-testid={TESTIDS.s1.submitLeave}
        variant="primary" touch icon={<Send className="w-4 h-4" />} className="mt-3"
        disabled={submit.isPending || exceeds || days <= 0}
        onClick={onSubmit}
      >
        إرسال الطلب
      </Button>
    </Card>
  )
}
