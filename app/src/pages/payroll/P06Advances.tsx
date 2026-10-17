import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  HandCoins, Plus, AlertTriangle, ScrollText, RotateCcw, FileText, CalendarClock, CalendarDays, Repeat,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, ReadOnly, Textarea } from '../../ui/Field'
import { PersonPicker } from '../../ui/PersonPicker'
import { SearchSelect } from '../../ui/SearchSelect'
import { Modal, Drawer } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { MonthPicker } from '../../ui/MonthPicker'
import { usePersons } from '../../api/identity'
import { useLookup } from '../../api/lookups'
import { useUsers } from '../../api/users'
import { messageOf } from '../../lib/api-errors'
import {
  useAdvances,
  useAdvanceInstallments,
  useAdvanceReconciliation,
  useRaiseAdvanceReconciliation,
  useAdvanceRecoveryStage,
  useApproveAdvance,
  useDisburseAdvance,
  useOpenAdvanceRecovery,
  useOpenAdvanceWindow,
  useRequestAdvance,
  useRescheduleAdvance,
  useReviewAdvance,
  useVoucherAdvance,
  useWriteOffAdvance,
  buildAdvanceSchedule,
} from '../../api/advances'
import type {
  AdvanceInstallmentRow,
  AdvanceListRow,
  AdvanceReconciliationRow,
  AdvanceRecoveryRow,
  AdvanceRecoveryStage,
  AdvanceRow,
  AdvanceScheduleRow,
  AdvanceStatus,
  CreateAdvanceWindowInput,
} from '../../api/advances'
import { ADVANCE_RECOVERY_STAGES } from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import { businessDateTimeLocalToInstant, currentPeriod } from '../../lib/business-date'
import { todayIso } from '../../lib/iso-date'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'

// ── the wire's closed vocabularies, in the page's approved words (PD-6) ──────

const STATUS_LABEL: Record<AdvanceStatus, string> = {
  requested: 'طلب',
  under_review: 'قيد المراجعة',
  approved: 'معتمدة',
  disbursed: 'مصروفة',
  completed: 'مكتملة',
  rejected: 'مرفوضة',
  cancelled: 'ملغاة',
}

const STATUS_TONE: Record<AdvanceStatus, 'slate' | 'amber' | 'blue' | 'cyan' | 'emerald' | 'red'> = {
  requested: 'slate',
  under_review: 'amber',
  approved: 'blue',
  disbursed: 'cyan',
  completed: 'emerald',
  rejected: 'red',
  cancelled: 'slate',
}

const STAGE_LABEL: Record<AdvanceRecoveryStage, string> = {
  detected: 'رُصد',
  contacted: 'تم التواصل',
  deduction_scheduled: 'جُدول الاقتطاع',
  escalated: 'صُعِّد',
  legal: 'إجراء قانوني',
  closed: 'مغلق',
}

/**
 * A decimal string → the 4-dp money string the contracts require, by STRING
 * surgery only (INV-5): no `Number()`, no `.toFixed()`. `('40', -1)` ⇒ `'-40.0000'`.
 */
function toMoney4(value: string, sign: 1 | -1 = 1): string {
  const raw = value.replace(/[,\s]/g, '')
  const negative = raw.startsWith('-') || sign === -1
  const unsigned = raw.replace(/^[+-]/, '')
  const [wholeRaw, fracRaw = ''] = unsigned.split('.')
  const whole = (wholeRaw ?? '').replace(/\D/g, '') || '0'
  const frac = `${fracRaw.replace(/\D/g, '')}0000`.slice(0, 4)
  return `${negative ? '-' : ''}${whole}.${frac}`
}

/** A business-timezone `datetime-local` value → the UTC instant the contracts require. */
function toInstant(local: string): string {
  return businessDateTimeLocalToInstant(local)
}

/**
 * E2E-R02-007 — the scheduling choice a form describes: a NUMBER of instalments, or a
 * FIXED per-instalment amount (the last instalment carries the remainder). Null when the
 * inputs cannot yield a legal plan — the preview and the submit both refuse then.
 */
type ScheduleChoice =
  | { instalment_mode: 'count'; instalment_count: number }
  | { instalment_mode: 'amount'; instalment_amount: string }

function scheduleChoiceOf(
  mode: 'count' | 'fixed',
  countInput: string,
  fixedInput: string,
): ScheduleChoice | null {
  try {
    if (mode === 'count') {
      const parsed = Number(countInput.trim())
      return Number.isInteger(parsed) && parsed >= 1
        ? { instalment_mode: 'count', instalment_count: parsed }
        : null
    }
    if (!fixedInput.trim()) return null
    return { instalment_mode: 'amount', instalment_amount: toMoney4(fixedInput) }
  } catch {
    return null
  }
}

/** PD-178: the messages a 422's `details.fields[]` carries, whichever key names them. */
function fieldMessages(details: Record<string, unknown> | undefined): { path: string; message: string }[] {
  const raw = details?.['fields']
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return []
    const e = entry as Record<string, unknown>
    const path = typeof e['path'] === 'string' ? e['path'] : ''
    const message =
      (typeof e['message_ar'] === 'string' && e['message_ar']) ||
      (typeof e['message'] === 'string' && e['message']) ||
      (typeof e['message_en'] === 'string' && e['message_en']) ||
      ''
    return message ? [{ path, message }] : []
  })
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()
  const [statusFilter, setStatusFilter] = useState<'all' | AdvanceStatus>('all')
  const [reconciliationPeriod, setReconciliationPeriod] = useState(currentPeriod())
  const advancesQuery = useAdvances({ status: statusFilter === 'all' ? undefined : statusFilter, page, limit })
  const reconciliationQuery = useAdvanceReconciliation(reconciliationPeriod)
  const raiseReconciliation = useRaiseAdvanceReconciliation(reconciliationPeriod)
  const personsQuery = usePersons(OPTION_PAGE)
  const usersQuery = useUsers()
  // PD-571: advance reasons are A-6's «أسباب السلف» list (archived rows excluded).
  const reasonCodesQuery = useLookup('advance-reasons')

  const persons = personsQuery.data?.rows ?? []
  const serverRows = advancesQuery.data?.rows ?? []
  // The strict advances list schema accepts cycle/person only; status remains a local
  // projection of the served row status.
  const rows = statusFilter === 'all'
    ? serverRows
    : serverRows.filter((advance) => advance.status === statusFilter)
  const total = statusFilter === 'all' ? advancesQuery.data?.total_row_count ?? 0 : rows.length
  const personName = new Map(persons.map((p) => [p.id, p.name_ar]))
  const users = usersQuery.data?.rows ?? []
  // E2E-R02-007: rescheduling changes deductions on an approved/disbursed advance, so
  // the action is gated on the advance-approval grant — the API is the boundary; this
  // stops the screen drawing a button that would 403.
  const meQuery = useMe()
  const canReschedule = meQuery.data?.permissions.includes('payroll.advance.approve') === true
  const canReconcile = meQuery.data?.permissions.includes('payroll.advance.recovery') === true

  const request = useRequestAdvance()
  const review = useReviewAdvance()
  const approve = useApproveAdvance()
  const voucher = useVoucherAdvance()
  const disburse = useDisburseAdvance()
  const reschedule = useRescheduleAdvance()
  const openRecovery = useOpenAdvanceRecovery()
  const recoveryStage = useAdvanceRecoveryStage()
  const writeOff = useWriteOffAdvance()
  const openWindow = useOpenAdvanceWindow()

  const [toast, setToast] = useState('')
  const [windowState, setWindowState] = useState<'open' | 'closed'>('open')

  const [newOpen, setNewOpen] = useState(false)
  const [newPerson, setNewPerson] = useState('')
  const [newAmount, setNewAmount] = useState('')
  // E2E-R02-007: the schedule plan the request captures — issue date, first deduction
  // month, and a count OR a fixed per-instalment amount that derives one.
  const [newIssueDate, setNewIssueDate] = useState('')
  const [newFirstDue, setNewFirstDue] = useState('')
  const [scheduleMode, setScheduleMode] = useState<'count' | 'fixed'>('count')
  const [newCount, setNewCount] = useState('1')
  const [newFixed, setNewFixed] = useState('')

  const [reviewTarget, setReviewTarget] = useState<AdvanceRow | null>(null)
  const [reviewAmount, setReviewAmount] = useState('')

  const [voucherTarget, setVoucherTarget] = useState<AdvanceRow | null>(null)
  const [voucherNo, setVoucherNo] = useState('')

  const [installmentsId, setInstallmentsId] = useState<string | null>(null)
  const installmentsQuery = useAdvanceInstallments(installmentsId)
  const scheduleAdvance = serverRows.find((row) => row.id === installmentsId) ?? null

  // E2E-R02-007: rescheduling lives inside the «الأقساط» modal.
  const [rescheduleOpen, setRescheduleOpen] = useState(false)
  const [rescheduleFirstDue, setRescheduleFirstDue] = useState('')
  const [rescheduleCount, setRescheduleCount] = useState('')
  const [rescheduleReason, setRescheduleReason] = useState('')
  const [rescheduleNote, setRescheduleNote] = useState('')

  const [recoveryTarget, setRecoveryTarget] = useState<{ advanceId: string; recovery: AdvanceRecoveryRow } | null>(null)
  const [stage, setStage] = useState<AdvanceRecoveryStage>('detected')
  const [stageNote, setStageNote] = useState('')
  const [nextDue, setNextDue] = useState('')
  const [writeOffReason, setWriteOffReason] = useState('')
  const [writeOffApprover, setWriteOffApprover] = useState('')

  const [windowOpen, setWindowOpen] = useState(false)
  const [windowScope, setWindowScope] = useState('all')
  const [windowOpens, setWindowOpens] = useState('')
  const [windowCloses, setWindowCloses] = useState('')

  const dialogOpen = !!(
    newOpen || reviewTarget || voucherTarget || installmentsId || recoveryTarget || windowOpen
  )

  const effectiveNewPerson = newPerson || persons[0]?.id || ''

  function flash(message: string) {
    setToast(message)
    setTimeout(() => setToast(''), 2500)
  }

  function openReview(row: AdvanceRow) {
    review.reset()
    setReviewTarget(row)
    setReviewAmount(row.requested_amount)
  }

  /** E2E-R02-007: open the request modal with a fresh plan (today, this month, 1 part). */
  function openNew() {
    request.reset()
    setNewIssueDate(todayIso())
    setNewFirstDue(currentPeriod())
    setScheduleMode('count')
    setNewCount('1')
    setNewFixed('')
    setNewOpen(true)
  }

  // The schedule shown BEFORE submit — the SAME pure build the API materialises at
  // disbursement (count mode splits equally; amount mode pays the fixed amount, last
  // takes the remainder). The choice is derived from the same inputs, all in the deps.
  const previewSchedule = useMemo<AdvanceScheduleRow[]>(() => {
    const choice = scheduleChoiceOf(scheduleMode, newCount, newFixed)
    if (!newAmount.trim() || !newFirstDue || choice === null) return []
    try {
      return buildAdvanceSchedule({
        amount: toMoney4(newAmount),
        first_due_period: newFirstDue,
        instalment_count: choice.instalment_mode === 'count' ? choice.instalment_count : null,
        instalment_amount: choice.instalment_mode === 'amount' ? choice.instalment_amount : null,
      })
    } catch {
      return []
    }
  }, [newAmount, newFirstDue, scheduleMode, newCount, newFixed])

  function submitNew() {
    if (!effectiveNewPerson || !newAmount.trim() || !newFirstDue) return
    const choice = scheduleChoiceOf(scheduleMode, newCount, newFixed)
    if (choice === null) return
    request.mutate(
      {
        person_id: effectiveNewPerson,
        requested_amount: toMoney4(newAmount),
        pay_cycle_id: null,
        request_window_id: null,
        statement_ref: null,
        issue_date: newIssueDate || null,
        first_due_period: newFirstDue,
        instalment_mode: choice.instalment_mode,
        instalment_count: choice.instalment_mode === 'count' ? choice.instalment_count : null,
        instalment_amount: choice.instalment_mode === 'amount' ? choice.instalment_amount : null,
      },
      {
        onSuccess: () => {
          setNewOpen(false)
          setNewAmount('')
          flash('تم تسجيل طلب السلفة')
        },
      },
    )
  }

  /** E2E-R02-007: open the reschedule form on the advance whose schedule is shown. */
  function openReschedule(row: AdvanceRow) {
    reschedule.reset()
    setInstallmentsId(row.id)
    setRescheduleFirstDue(row.first_due_period ?? currentPeriod())
    setRescheduleCount(row.instalment_count ? String(row.instalment_count) : '')
    setRescheduleReason('')
    setRescheduleNote('')
    setRescheduleOpen(true)
  }

  function submitReschedule() {
    if (!installmentsId || !rescheduleFirstDue) return
    // A fixed-amount plan keeps its fixed amount; the count is only meaningful for a
    // count plan (the service ignores it otherwise).
    const countMode = scheduleAdvance?.instalment_mode !== 'amount'
    const parsed = Number(rescheduleCount.trim())
    const count = countMode && Number.isInteger(parsed) && parsed >= 1 ? parsed : null
    reschedule.mutate(
      {
        id: installmentsId,
        body: {
          first_due_period: rescheduleFirstDue,
          instalment_count: count,
          reason_code_id: rescheduleReason || null,
          note: rescheduleNote.trim() || null,
        },
      },
      {
        onSuccess: () => {
          setRescheduleOpen(false)
          flash('تمت إعادة جدولة الأقساط')
        },
      },
    )
  }


  function submitReview() {
    if (!reviewTarget) return
    review.mutate(
      { id: reviewTarget.id, body: { approved_amount: toMoney4(reviewAmount), note: null } },
      { onSuccess: () => { setReviewTarget(null); flash('تمت مراجعة السلفة') } },
    )
  }

  function submitVoucher() {
    if (!voucherTarget || !voucherNo.trim()) return
    voucher.mutate(
      { id: voucherTarget.id, body: { voucher_no: voucherNo.trim(), statement_ref: null } },
      { onSuccess: () => { setVoucherTarget(null); setVoucherNo(''); flash('تم ربط السند') } },
    )
  }

  function disburseRow(row: AdvanceRow) {
    disburse.mutate(
      { id: row.id, body: { channel: 'bank' } },
      { onSuccess: () => flash('تم صرف السلفة') },
    )
  }

  function approveRow(row: AdvanceRow) {
    approve.mutate({ id: row.id, body: { note: null } }, { onSuccess: () => flash('تم اعتماد السلفة') })
  }

  function openRecoveryFor(row: AdvanceRow) {
    openRecovery.mutate(
      { id: row.id, body: { last_known_contact: null, note: null } },
      {
        onSuccess: (response) => {
          setRecoveryTarget({ advanceId: row.id, recovery: response.recovery })
          setStage(response.recovery.stage)
          setStageNote('')
          setNextDue('')
          setWriteOffReason('')
          setWriteOffApprover('')
        },
      },
    )
  }

  function submitStage() {
    if (!recoveryTarget) return
    recoveryStage.mutate(
      {
        id: recoveryTarget.advanceId,
        body: { stage, note: stageNote.trim() || null, next_action_due: nextDue || null },
      },
      { onSuccess: (response) => setRecoveryTarget({ advanceId: recoveryTarget.advanceId, recovery: response.recovery }) },
    )
  }

  function submitWriteOff() {
    if (!recoveryTarget || !writeOffReason || !writeOffApprover.trim()) return
    writeOff.mutate(
      {
        id: recoveryTarget.advanceId,
        body: {
          reason_code_id: writeOffReason,
          second_approver_id: writeOffApprover.trim(),
          note: null,
        },
      },
      { onSuccess: (response) => setRecoveryTarget({ advanceId: recoveryTarget.advanceId, recovery: response.recovery }) },
    )
  }

  function submitWindow() {
    const body: CreateAdvanceWindowInput = {
      scope_ref: windowScope.trim() || 'all',
      opens_at: toInstant(windowOpens),
      closes_at: toInstant(windowCloses),
    }
    if (!body.opens_at || !body.closes_at) return
    openWindow.mutate(body, {
      onSuccess: () => { setWindowOpen(false); setWindowState('open'); flash('فُتحت نافذة الطلب') },
    })
  }

  function rowActions(row: AdvanceRow) {
    if (dialogOpen) return <span className="text-[10px] text-slate-400">—</span>
    if (row.status === 'requested') {
      return <Button data-testid={TESTIDS.p6.review} variant="secondary" onClick={() => openReview(row)}>مراجعة</Button>
    }
    if (row.status === 'under_review') {
      return <Button data-testid={TESTIDS.p6.approve} variant="success" onClick={() => approveRow(row)} disabled={approve.isPending}>اعتماد</Button>
    }
    if (row.status === 'approved' && !row.voucher_no) {
      return <Button data-testid={TESTIDS.p6.voucher} variant="secondary" onClick={() => { voucher.reset(); setVoucherNo(''); setVoucherTarget(row) }}>سند الصرف</Button>
    }
    if (row.status === 'approved' && row.voucher_no) {
      return <Button data-testid={TESTIDS.p6.disburse} variant="secondary" onClick={() => disburseRow(row)} disabled={disburse.isPending}>صرف</Button>
    }
    if (row.status === 'disbursed' || row.status === 'completed') {
      return (
        <span className="flex items-center gap-1.5 justify-center">
          <Button data-testid={TESTIDS.p6.installments} variant="ghost" onClick={() => setInstallmentsId(row.id)}>الأقساط</Button>
          <Button data-testid={TESTIDS.p6.recovery} variant="ghost" onClick={() => openRecoveryFor(row)}>استرجاع</Button>
        </span>
      )
    }
    return <span className="text-[10px] text-slate-400">—</span>
  }

  const cols: Col<AdvanceListRow>[] = [
    {
      key: 'emp',
      header: 'الموظف',
      render: (r) => (
        <div>
          <div className="font-bold text-slate-800">{r.person_name_ar ?? personName.get(r.person_id) ?? '—'}</div>
          {r.master_job_number && <Code className="text-[10px] text-slate-400">{r.master_job_number}</Code>}
        </div>
      ),
    },
    { key: 'requested', header: 'المطلوب', numeric: true, render: (r) => <Num value={r.requested_amount} kind="money" /> },
    {
      key: 'approved',
      header: 'المعتمد',
      numeric: true,
      render: (r) => (r.approved_amount
        ? <Num value={r.approved_amount} kind="money" />
        : <span className="text-slate-300">—</span>),
    },
    { key: 'recovered', header: 'المسترد', numeric: true, render: (r) => <Num value={r.recovered_amount} kind="money" /> },
    { key: 'outstanding', header: 'المتبقي', numeric: true, render: (r) => <Num value={r.outstanding_amount} kind="money" bold /> },
    { key: 'voucher', header: 'رقم السند', render: (r) => (r.voucher_no ? <Code>{r.voucher_no}</Code> : <Badge tone="red">بدون سند</Badge>) },
    { key: 'status', header: 'الحالة', render: (r) => <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge> },
    { key: 'at', header: 'تاريخ الطلب', render: (r) => <Code className="text-slate-500">{fmtDate(r.requested_at)}</Code> },
    { key: 'act', header: 'إجراء', align: 'center', render: (r) => rowActions(r) },
  ]

  const unmatched = reconciliationQuery.data?.unmatched_rows ?? []
  const unmatchedCols: Col<AdvanceReconciliationRow>[] = [
    { key: 'person', header: 'الموظف', render: (r) => <span className="text-[10px]">{personName.get(r.person_id) ?? '—'}</span> },
    { key: 'voucher', header: 'رقم السند', render: (r) => (r.voucher_no ? <Code>{r.voucher_no}</Code> : <Badge tone="red">بلا رقم وظيفي</Badge>) },
    { key: 'vouchered', header: 'المسنَد لسند صرف', numeric: true, render: (r) => <Num value={r.vouchered} kind="money" /> },
    { key: 'withheld', header: 'المقتطع من الراتب', numeric: true, render: (r) => <Num value={r.withheld} kind="money" /> },
    { key: 'gap', header: 'الفجوة', numeric: true, render: (r) => <Num value={r.gap} kind="money" tone="bad" bold /> },
  ]

  const installmentCols: Col<AdvanceInstallmentRow>[] = [
    { key: 'seq', header: 'القسط', numeric: true, render: (r) => <Num value={r.sequence} kind="int" /> },
    { key: 'period', header: 'فترة الاستحقاق', render: (r) => <Code>{r.due_period}</Code> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (r) => <Num value={r.amount} kind="money" /> },
    {
      key: 'posted',
      header: 'الحالة',
      render: (r) => (r.migration_posted
        ? <Badge tone="emerald">مرحّل قبل التشغيل</Badge>
        : r.posted_payslip_line_id
          ? <Badge tone="emerald">مُرحّل</Badge>
          : <Badge tone="slate">غير مُرحّل</Badge>),
    },
    {
      key: 'recovery',
      header: 'مسار الاسترداد',
      render: (r) => {
        const events = r.recovery_events ?? []
        if (events.length === 0) return <span className="text-slate-400">—</span>
        const labels = {
          allocation: 'تخصيص',
          recovered: 'استرداد',
          released: 'تحرير',
          carried_forward: 'ترحيل',
        } as const
        return (
          <div className="space-y-1 min-w-48">
            {events.map((event, index) => (
              <div key={`${event.payroll_run_id}-${event.event_type}-${index}`} className="text-[10px] leading-snug">
                <span className="font-semibold">{labels[event.event_type]}</span>
                {' · '}
                <span>{event.pay_cycle_id ? 'نصف الدورة' : 'مسير شهري'} {event.period_ref}</span>
                {event.pay_cycle_id && <><span> · الدورة </span><Code>{event.pay_cycle_id}</Code></>}
                {event.run_sequence !== null && event.run_sequence !== undefined && <span> · الإصدار {event.run_sequence}</span>}
                {event.target_period_ref && <span> · إلى {event.target_period_ref}</span>}
                {' · '}
                <Num value={event.amount} kind="money" />
                {event.payslip_line_id && <><span> · سطر القسيمة </span><Code>{event.payslip_line_id}</Code></>}
              </div>
            ))}
          </div>
        )
      },
    },
  ]

  // E2E-R02-007: the proposed schedule, rendered before submit. The total cell renders the
  // exact string the request will carry — the split sums to it by construction.
  const scheduleCols: Col<AdvanceScheduleRow>[] = [
    { key: 'seq', header: 'القسط', numeric: true, render: (r) => <Num value={r.sequence} kind="int" /> },
    { key: 'period', header: 'شهر الاستقطاع', render: (r) => <Code>{r.due_period}</Code> },
    {
      key: 'amount',
      header: 'المبلغ',
      numeric: true,
      total: () => <Num data-testid={TESTIDS.p6.scheduleTotal} value={toMoney4(newAmount)} kind="money" tone="total" />,
      render: (r) => <Num value={r.amount} kind="money" />,
    },
  ]

  const reasonCodes = reasonCodesQuery.data?.rows ?? []

  return (
    <Page
      screen={screen}
      icon={<HandCoins className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="نافذة الطلب">
            <Segmented
              data-testid={TESTIDS.p6.windowState}
              value={windowState}
              onChange={setWindowState}
              options={[
                { value: 'open', label: 'مفتوحة', testId: TESTIDS.p6.windowOpen },
                { value: 'closed', label: 'مغلقة', testId: TESTIDS.p6.windowClosed },
              ]}
            />
          </Control>
          {!dialogOpen && (
            <Button data-testid={TESTIDS.p6.openWindow} variant="ghost" icon={<CalendarClock className="w-3.5 h-3.5" />} onClick={() => setWindowOpen(true)}>
              فتح نافذة
            </Button>
          )}
          <Control label="الحالة">
            <ControlSelect data-testid={TESTIDS.p6.statusFilter} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as 'all' | AdvanceStatus); resetPage() }}>
              <option value="all">الكل</option>
              {(Object.keys(STATUS_LABEL) as AdvanceStatus[]).map((s) => (
                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="فترة المطابقة">
            <MonthPicker
              data-testid={TESTIDS.p6.reconciliationPeriod}
              value={reconciliationPeriod}
              onChange={setReconciliationPeriod}
            />
          </Control>
          {toast && <Badge data-testid={TESTIDS.toast} tone="emerald" dot>{toast}</Badge>}
        </>
      }
      actions={!dialogOpen && (
        <Button data-testid={TESTIDS.p6.request} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} disabled={windowState === 'closed'} onClick={openNew}>
          طلب سلفة جديدة
        </Button>
      )}
    >
      {windowState === 'closed' && (
        <Callout tone="amber" className="shrink-0" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="نافذة الطلب مغلقة">
          لا يمكن تسجيل طلبات سلف جديدة حتى تُفتح نافذة — الطلبات القائمة تبقى قابلة للمراجعة والاعتماد.
        </Callout>
      )}

      {advancesQuery.isError && (
        <Callout tone="red" className="shrink-0" title="تعذّر جلب السلف">
          {messageOf(advancesQuery.error)}
        </Callout>
      )}

      <Card
        className="shrink-0"
        title="دورة حياة السلفة"
        icon={<HandCoins className="w-3.5 h-3.5" />}
        refId="FR-PAY-10"
        dense
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={total} label="سلفة" />
            <Pager data-testid={TESTIDS.p6.pager} page={page} limit={limit} totalRowCount={total} onPage={setPage} />
          </div>
        )}
      >
        <DataTable rowTestId={TESTIDS.p6.row} cols={cols} rows={rows} rowKey={(r) => r.id} totals={advancesQuery.data?.totals} totalRowCount={total} />
      </Card>

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="الرصيد القائم" value={<Num value={advancesQuery.data?.totals?.outstanding_total ?? '0.0000'} kind="money" />} tone="purple" context={<><Num value={advancesQuery.data?.totals?.by_status?.approved ?? 0} kind="int" /> معتمدة</>} />
        <KpiCard label="إجمالي المقتطع" value={<Num value={reconciliationQuery.data?.withheld_total ?? '—'} kind="money" />} tone="blue" context={<RowCount n={reconciliationQuery.data?.total_row_count ?? 0} label="حالة مطابقة" />} />
        <KpiCard label="إجمالي المسنَد لسندات" value={<Num value={reconciliationQuery.data?.vouchered_total ?? '—'} kind="money" />} tone="emerald" context={<RowCount n={reconciliationQuery.data?.total_row_count ?? 0} label="حالة مطابقة" />} />
        <KpiCard label="فجوة المطابقة" value={<Num value={reconciliationQuery.data?.gap ?? '—'} kind="money" tone="bad" />} tone="red" context={<><Num value={unmatched.length} kind="int" bold /> حالة غير متوازنة</>} />
      </div>

      <Card
        className="shrink-0"
        title="مطابقة دفتر الأستاذ — المقتطع مقابل السندات"
        icon={<ScrollText className="w-3.5 h-3.5" />}
        refId="FR-PAY-10"
        dense
        footer={<RowCount n={reconciliationQuery.data?.total_row_count ?? 0} label="حالة" />}
      >
        <p className="px-2 pt-2 text-[10px] text-slate-500">
          تُخصّص الدفعة المستحقة للدورة المؤهلة ذات تاريخ البدء الأسبق؛ وعند تساوي تاريخ البدء يُحسم الترتيب بمعرّف الدورة الثابت.
        </p>
        {reconciliationQuery.isError && (
          <div className="p-2">
            <Callout tone="red" title="تعذّر جلب المطابقة">{messageOf(reconciliationQuery.error)}</Callout>
          </div>
        )}
        {canReconcile && (
          <div className="flex items-center justify-end gap-2 p-2">
            {raiseReconciliation.isError && (
              <Callout tone="red" title="تعذّر تنفيذ المطابقة">{messageOf(raiseReconciliation.error)}</Callout>
            )}
            <Button
              data-testid={TESTIDS.p6.reconcileNow}
              variant="secondary"
              onClick={() => raiseReconciliation.mutate()}
              disabled={raiseReconciliation.isPending}
            >
              {raiseReconciliation.isPending ? 'جارٍ تنفيذ المطابقة…' : 'مطابقة الآن'}
            </Button>
          </div>
        )}
        {reconciliationQuery.data && (
          <Callout tone="amber" title="الحادثة المرجعية" className="m-2">
            سجّل ملف العميل مبلغ <Num value={reconciliationQuery.data.gap} kind="money" bold /> د.أ محتجزاً بلا سند صرف، موسوماً ذاتياً «سلم لم توزع» — الفجوة هي ما ردّه الخادم من طلب المطابقة، لا حسبة محلية.
          </Callout>
        )}
        <DataTable rowTestId={TESTIDS.p6.row} cols={unmatchedCols} rows={unmatched} rowKey={(r) => `${r.person_id}-${r.voucher_no ?? 'none'}`} footer countLabel="حالة" empty="لا توجد فجوات — كل الاقتطاعات مطابقة لسندات" />
      </Card>

      <Modal
        data-testid={TESTIDS.p6.requestDialog}
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="طلب سلفة جديدة"
        icon={<Plus className="w-4 h-4" />}
        refId="FR-PAY-10"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} onClick={() => setNewOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p6.submitRequest} variant="primary" onClick={submitNew} disabled={request.isPending || !effectiveNewPerson || !newAmount.trim()}>
              إرسال الطلب
            </Button>
          </>
        }
      >
        <Field label="الموظف">
          <PersonPicker data-testid={TESTIDS.p6.personSearch} inputTestId={TESTIDS.p6.personInput} optionTestId={TESTIDS.p6.personOption} value={effectiveNewPerson || null} onChange={(next) => setNewPerson(next?.id ?? '')} />
        </Field>
        <Field label="المبلغ المطلوب" hint="يُرسل كنص عشري من أربع خانات — لا حسبة في الصفحة (INV-5)">
          <Input data-testid={TESTIDS.p6.newAmount} numeric type="number" min={0} step={0.0001} value={newAmount} onChange={(e) => setNewAmount(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="تاريخ الإصدار" hint="اليوم الذي تُصرف فيه السلفة">
            <Input data-testid={TESTIDS.p6.issueDate} type="date" value={newIssueDate} onChange={(e) => setNewIssueDate(e.target.value)} />
          </Field>
          <Field label="أول شهر استقطاع" hint="لا يمكن الجدولة في شهر مقفل أو مقترح للإقفال">
            <MonthPicker data-testid={TESTIDS.p6.firstDuePeriod} value={newFirstDue} onChange={setNewFirstDue} />
          </Field>
        </div>
        <Field label="طريقة الجدولة">
          <Segmented
            data-testid={TESTIDS.p6.scheduleMode}
            value={scheduleMode}
            onChange={setScheduleMode}
            options={[
              { value: 'count', label: 'عدد الأقساط', testId: TESTIDS.p6.scheduleModeCount },
              { value: 'fixed', label: 'قيمة القسط', testId: TESTIDS.p6.scheduleModeFixed },
            ]}
          />
        </Field>
        {scheduleMode === 'count' ? (
          <Field label="عدد الأقساط" hint="قسط واحد = استقطاع كامل في الشهر الأول">
            <Input data-testid={TESTIDS.p6.instalmentCount} numeric type="number" min={1} step={1} value={newCount} onChange={(e) => setNewCount(e.target.value)} />
          </Field>
        ) : (
          <Field label="قيمة القسط" hint="يُحسب عدد الأقساط تلقائياً — آخر قسط يحمل الباقي">
            <Input data-testid={TESTIDS.p6.fixedInstalment} numeric type="number" min={0} step={0.0001} value={newFixed} onChange={(e) => setNewFixed(e.target.value)} />
          </Field>
        )}
        {previewSchedule.length > 0 ? (
          <Card title="جدول الأقساط المقترح" icon={<CalendarDays className="w-3.5 h-3.5" />} refId="BR-12" dense bodyClass="p-0">
            <DataTable
              data-testid={TESTIDS.p6.schedulePreview}
              rowTestId={TESTIDS.p6.scheduleRow}
              cols={scheduleCols}
              rows={previewSchedule}
              rowKey={(r) => String(r.sequence)}
              footer
              countLabel="قسط"
            />
          </Card>
        ) : (
          <p className="text-[11px] text-slate-500">
            أدخل المبلغ وأول شهر استقطاع لتظهر الأقساط المقترحة هنا.
          </p>
        )}
        {request.isError && <MutationError error={request.error} />}
      </Modal>

      <Modal
        data-testid={TESTIDS.p6.reviewDialog}
        open={!!reviewTarget}
        onClose={() => setReviewTarget(null)}
        title="مراجعة السلفة"
        icon={<HandCoins className="w-4 h-4" />}
        refId="FR-PAY-10"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} onClick={() => setReviewTarget(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p6.submitReview} variant="primary" onClick={submitReview} disabled={review.isPending}>حفظ المراجعة</Button>
          </>
        }
      >
        {reviewTarget && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <ReadOnly label="الموظف" value={reviewTarget.person_name_ar ?? personName.get(reviewTarget.person_id) ?? '—'} />
              <ReadOnly label="المبلغ المطلوب" value={<Num value={reviewTarget.requested_amount} kind="money" />} />
            </div>
            <Field label="المبلغ المعتمد (قابل للتخفيض فقط)" hint="10 يقبل المبلغ كما هو أو أقل — لا يزيد عن المطلوب">
              <Input data-testid={TESTIDS.p6.approvedAmount} numeric type="number" min={0} step={0.0001} value={reviewAmount} onChange={(e) => setReviewAmount(e.target.value)} />
            </Field>
            {review.isError && <MutationError error={review.error} />}
          </>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p6.voucherDialog}
        open={!!voucherTarget}
        onClose={() => setVoucherTarget(null)}
        title="قيد السند"
        icon={<FileText className="w-4 h-4" />}
        refId="INV-17"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} onClick={() => setVoucherTarget(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p6.saveVoucher} variant="primary" onClick={submitVoucher} disabled={voucher.isPending || !voucherNo.trim()}>حفظ السند</Button>
          </>
        }
      >
        {voucherTarget && (
          <>
            <Field label="رقم السند" required hint="INV-17 — لا يمكن صرف سلفة بلا رقم سند">
              <Input data-testid={TESTIDS.p6.voucherNo} value={voucherNo} onChange={(e) => setVoucherNo(e.target.value)} placeholder="VCH-…" />
            </Field>
            {voucher.isError && <MutationError error={voucher.error} />}
          </>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p6.installmentsDialog}
        open={!!installmentsId}
        onClose={() => { setInstallmentsId(null); setRescheduleOpen(false) }}
        title="أقساط السلفة"
        icon={<FileText className="w-4 h-4" />}
        refId="BR-12"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            {canReschedule && scheduleAdvance?.status === 'disbursed' && !rescheduleOpen ? (
              <Button
                data-testid={TESTIDS.p6.reschedule}
                variant="secondary"
                icon={<Repeat className="w-3.5 h-3.5" />}
                onClick={() => openReschedule(scheduleAdvance)}
              >
                إعادة جدولة
              </Button>
            ) : <span />}
            <Button data-testid={TESTIDS.dialog.confirm} onClick={() => { setInstallmentsId(null); setRescheduleOpen(false) }}>إغلاق</Button>
          </div>
        }
      >
        {installmentsQuery.isLoading && <EmptyState title="جارٍ جلب الأقساط…" />}
        {installmentsQuery.isError && <MutationError error={installmentsQuery.error} />}
        {installmentsQuery.data && (
          <DataTable rowTestId={TESTIDS.p6.row}
            cols={installmentCols}
            rows={installmentsQuery.data.rows}
            rowKey={(r) => String(r.sequence)}
            footer
            countLabel="قسط"
            empty="لا أقساط مجدولة لهذه السلفة"
          />
        )}

        {rescheduleOpen && (
          <Card title="إعادة جدولة الأقساط غير المسدَّدة" icon={<Repeat className="w-3.5 h-3.5" />} refId="BR-12" dense bodyClass="p-2.5 space-y-2">
            <p className="text-[11px] text-slate-500">
              تُعاد جدولة الأقساط غير المُرحّلة فقط، على أشهر مفتوحة. الأقساط المُرحّلة أو الواقعة في شهر مقفل أو مقترح للإقفال لا تتغير.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Field label="أول شهر استقطاع جديد" required>
                <MonthPicker data-testid={TESTIDS.p6.rescheduleFirstPeriod} value={rescheduleFirstDue} onChange={setRescheduleFirstDue} />
              </Field>
              {scheduleAdvance?.instalment_mode === 'amount' ? (
                <Field label="قيمة القسط" hint="تبقى ثابتة عند إعادة الجدولة — آخر قسط يحمل الباقي">
                  <ReadOnly value={<Num value={scheduleAdvance.instalment_amount ?? '0.0000'} kind="money" />} />
                </Field>
              ) : (
                <Field label="عدد الأقساط" hint="اتركه فارغاً للإبقاء على عدد الأقساط غير المسدَّدة">
                  <Input data-testid={TESTIDS.p6.rescheduleCount} numeric type="number" min={1} step={1} value={rescheduleCount} onChange={(e) => setRescheduleCount(e.target.value)} />
                </Field>
              )}
            </div>
            <Field label="سبب إعادة الجدولة" required>
              <Select data-testid={TESTIDS.p6.rescheduleReason} value={rescheduleReason} onChange={(e) => setRescheduleReason(e.target.value)}>
                <option value="">— اختر سبباً —</option>
                {reasonCodes.map((rc) => (
                  <option key={rc.id} value={rc.id}>{rc.name_ar}</option>
                ))}
              </Select>
            </Field>
            <Field label="ملاحظة">
              <Textarea data-testid={TESTIDS.p6.rescheduleNote} value={rescheduleNote} onChange={(e) => setRescheduleNote(e.target.value)} placeholder="تفاصيل إعادة الجدولة…" />
            </Field>
            <Button
              data-testid={TESTIDS.p6.submitReschedule}
              variant="primary"
              onClick={submitReschedule}
              disabled={reschedule.isPending || !rescheduleFirstDue || (!rescheduleReason && !rescheduleNote.trim())}
            >
              حفظ الجدول الجديد
            </Button>
            {reschedule.isError && <MutationError error={reschedule.error} />}
          </Card>
        )}
      </Modal>

      <Drawer
        data-testid={TESTIDS.p6.recoveryDialog}
        open={!!recoveryTarget}
        onClose={() => setRecoveryTarget(null)}
        title="استرجاع السلفة"
        icon={<RotateCcw className="w-4 h-4" />}
        width="w-[520px]"
      >
        {recoveryTarget && (
          <>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">المرحلة الحالية</span>
              <span className="text-slate-600">{STAGE_LABEL[recoveryTarget.recovery.stage]}</span>
            </div>
            <Card title="نقل المرحلة" dense bodyClass="p-2.5 space-y-2">
              <Field label="المرحلة">
                <Select data-testid={TESTIDS.p6.stage} value={stage} onChange={(e) => setStage(e.target.value as AdvanceRecoveryStage)}>
                  {ADVANCE_RECOVERY_STAGES.map((s) => (
                    <option key={s} value={s}>{STAGE_LABEL[s]}</option>
                  ))}
                </Select>
              </Field>
              <Field label="الإجراء التالي في">
                <Input data-testid={TESTIDS.p6.nextDue} type="date" value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
              </Field>
              <Field label="ملاحظة">
                <Textarea data-testid={TESTIDS.p6.stageNote} value={stageNote} onChange={(e) => setStageNote(e.target.value)} placeholder="تفاصيل الإجراء…" />
              </Field>
              <Button data-testid={TESTIDS.p6.saveStage} variant="primary" onClick={submitStage} disabled={recoveryStage.isPending}>حفظ</Button>
              {recoveryStage.isError && <MutationError error={recoveryStage.error} />}
            </Card>

            <Card title="شطب السلفة" icon={<AlertTriangle className="w-3.5 h-3.5" />} refId="§7.3" dense bodyClass="p-2.5 space-y-2">
              <p className="text-[11px] text-slate-500">الشطب يتطلب سبباً موثَّقاً ومعتمداً ثانياً — لا يُشطب مال بفاعل واحد.</p>
              <Field label="سبب الشطب" required>
                <Select data-testid={TESTIDS.p6.writeOffReason} value={writeOffReason} onChange={(e) => setWriteOffReason(e.target.value)}>
                  <option value="">— اختر سبباً —</option>
                  {reasonCodes.map((rc) => (
                    <option key={rc.id} value={rc.id}>{rc.name_ar}</option>
                  ))}
                </Select>
              </Field>
              {reasonCodesQuery.isSuccess && reasonCodes.length === 0 && (
                <Callout tone="amber" title="لا توجد أسباب سلف بعد">
                  أضِفها من «القوائم المرجعية» (A-6) ← «أسباب السلف».
                </Callout>
              )}
              <Field label="المعتمد الثاني" required>
                <SearchSelect
                  data-testid={TESTIDS.p6.writeOffApprover}
                  aria-label="المعتمد الثاني"
                  value={writeOffApprover}
                  onChange={setWriteOffApprover}
                  options={users.map((user) => ({ value: user.id, label: user.display_name }))}
                />
              </Field>
              <Button
                data-testid={TESTIDS.p6.submitWriteOff}
                variant="danger"
                onClick={submitWriteOff}
                disabled={writeOff.isPending || !writeOffReason || !writeOffApprover.trim()}
              >
                شطب السلفة
              </Button>
              {writeOff.isError && <MutationError error={writeOff.error} />}
            </Card>
          </>
        )}
      </Drawer>

      <Modal
        data-testid={TESTIDS.p6.windowDialog}
        open={windowOpen}
        onClose={() => setWindowOpen(false)}
        title="فتح نافذة طلب"
        icon={<CalendarClock className="w-4 h-4" />}
        refId="FR-PAY-10"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} onClick={() => setWindowOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p6.submitWindow} variant="primary" onClick={submitWindow} disabled={openWindow.isPending || !windowOpens || !windowCloses}>فتح النافذة</Button>
          </>
        }
      >
        <Field label="النطاق" hint="مرجع النطاق الذي تُفتح له النافذة">
          <Input data-testid={TESTIDS.p6.windowScope} value={windowScope} onChange={(e) => setWindowScope(e.target.value)} placeholder="all" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="تُفتح في">
            <Input data-testid={TESTIDS.p6.windowOpens} type="datetime-local" value={windowOpens} onChange={(e) => setWindowOpens(e.target.value)} />
          </Field>
          <Field label="تُغلق في">
            <Input data-testid={TESTIDS.p6.windowCloses} type="datetime-local" value={windowCloses} onChange={(e) => setWindowCloses(e.target.value)} />
          </Field>
        </div>
        {openWindow.isError && <MutationError error={openWindow.error} />}
      </Modal>
    </Page>
  )
}

/**
 * PD-178 — the 422's envelope `message_ar` rendered verbatim, with every
 * `details.fields[]` entry inline. The error is the server's; the page never
 * rewrites it.
 */
function MutationError({ error }: { error: { messageAr: string; messageEn: string; details: Record<string, unknown> } }) {
  const message = error.messageAr || error.messageEn
  const fields = fieldMessages(error.details)
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-1.5 text-[11px] text-red-700 bg-red-50 border border-red-300 rounded p-2">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span className="font-bold">{message}</span>
      </div>
      {fields.map((f, i) => (
        <div key={i} className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-1.5">
          {f.path && <Code className="text-[10px]">{f.path}</Code>} {f.message}
        </div>
      ))}
    </div>
  )
}
