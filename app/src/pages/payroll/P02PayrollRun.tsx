import {
  Play, Loader2, ShieldAlert, Users, Wallet, Ban, ArrowLeft, CheckCircle2,
  CalendarClock, Clock3, AlertTriangle, Lock,
} from 'lucide-react'
import { TESTIDS } from '../../testids'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { PAYROLL_RUN_STATUS_LABEL_AR, PAYROLL_VERSION_KINDS, PAYSLIP_HALT_REASONS } from '@tajwal/contracts'
import { PAY_CYCLE_STATUS_LABEL_AR } from '@tajwal/contracts'
import type {
  ClassificationIncompleteDetails,
  CrossContractOverlapDetails,
  PayrollRunHalt,
  PayrollRunInputChangeEvent,
  PayCycleHalf,
  PayCycleRow,
  PayrollVersionKind,
  PayslipHaltReason,
  PayslipRow,
  PayslipStatus,
  StartPayrollRunInput,
} from '@tajwal/contracts'
import {
  usePayrollPeriods,
  usePayrollRun,
  usePayrollRunPayslips,
  usePayrollRuns,
  useFreezePayrollRun,
  useStartPayrollRun,
  PAYROLL_VERSION_KIND_AR,
  monthsBetween,
} from '../../api/payroll'
import { usePayCycleHalves, usePayCycles } from '../../api/cycles'
import { useDepartmentsOfSites, useSites } from '../../api/org'
import { fmtDate, fmtDateTime, MONTHS_AR } from '../../lib/format'
import { currentPeriod, periodParts, shiftPeriod } from '../../lib/business-date'
import {
  CLASSIFICATION_GAP_LABEL_AR,
  CLASSIFICATION_GAP_TONE_AR,
} from '../../lib/classification-gap-label'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { useMe } from '../../api/auth'
import { useReasonCodes } from '../../api/identity'
import { NegativeNetDecisionDialog } from './P04/NegativeNetDecision'

/**
 * P-2 «تشغيل الرواتب» — WIRED (P5-T19). The start is `POST /payroll/runs`
 * `{accounting_period_id, version_kind}` (spec §4, §5 P-2); progress and results are
 * read back by POLLING `GET /payroll/runs/{id}` (PD-292 — no `EventSource` anywhere in
 * `app/src`, and `p02.spec.tsx` asserts the poll), then `GET /payroll/runs/{id}/payslips`
 * (whose `total_row_count` the footer declares, INV-9).
 *
 * The prototype's `PAYSLIPS` / `CYCLE_MATRIX` / `EMPLOYEES` / `siteById` and its 900 ms
 * `setTimeout` are DELETED, not commented out (CONVENTIONS §6). The halted list is the
 * wire's `run.halts`, one row per `PAYSLIP_HALT_REASONS` member when the server sends
 * them, each with the T-7 link its `queue_item_id` points at; `KIND_LEGEND` covers the
 * fourteen closed halt reasons (the prototype's four-member `BlockKind` is gone). The
 * legend is a `Record<PayslipHaltReason, …>`, so a new reason in the contract is a
 * compile error, never a raw server value at a clerk.
 *
 * THE PERIOD (PD-400): the toolbar picks a department × month from the P-1 matrix
 * (`GET /payroll/periods`); a month that already has its `accounting_period` row is
 * started by `accounting_period_id`, a month with no row yet by `{department_id,
 * year_month}` — the first run creates the row, so P-1's «open with no row» and this
 * start agree.
 *
 * THE MONTH (R02-008): the old `payrollMonthsBack(3)` picker could not reach a month
 * older than the current three, so a late catch-up month's first run — the only thing
 * that creates its `accounting_period` — could never happen. The `p2-month` control now
 * reaches from the entity's earliest payroll-data month (served as `earliest_year_month`
 * on the matrix envelope; NOT the OT gate date, which sits at go-live after the
 * parallel-run months) to the current month. A `closed`/`proposed` month still shows, but
 * the start control is refused with an explanation; the server's 409 `PeriodClosed` is
 * unchanged.
 */

/** The five slip statuses (`PAYSLIP_STATUSES`) in Arabic — never the raw enum. */
const SLIP_STATUS_LABEL: Record<PayslipStatus, string> = {
  computed: 'محتسَبة',
  halted: 'محجوبة',
  approved: 'معتمدة',
  settled: 'مُسدَّدة',
  held: 'موقفة',
  suspended: 'معلّقة بقرار موثّق',
}

function inputChangeSourceLabel(event: PayrollRunInputChangeEvent): string {
  return event.source_kind === 'leave_correction' ? 'تصحيح إجازة معتمدة' : 'بدل في العقد'
}

function inputChangeOperationLabel(event: PayrollRunInputChangeEvent): string {
  const operation = event.operation.toLowerCase()
  if (event.source_kind === 'leave_correction') {
    if (operation === 'cancel') return 'إلغاء أيام'
    if (operation === 'replace') return 'استبدال'
    return 'تعديل'
  }
  if (['insert', 'create', 'created'].includes(operation)) return 'إنشاء'
  if (['update', 'amend', 'modified'].includes(operation)) return 'تعديل'
  if (['end', 'ended'].includes(operation)) return 'إنهاء'
  if (['delete', 'void', 'cancel', 'cancelled'].includes(operation)) return 'إلغاء'
  return 'تعديل'
}

function inputChangeEventLine(event: PayrollRunInputChangeEvent): string {
  const [year, month] = event.period_ref.split('-')
  const period = year && month ? `${month}/${year}` : event.period_ref
  const changed = `${fmtDate(event.changed_from)}${event.changed_to ? ` إلى ${fmtDate(event.changed_to)}` : ''}`
  const actor = event.actor_name?.trim() || (event.actor_id ? 'مستخدم غير معروف' : 'النظام')
  return `${inputChangeSourceLabel(event)} · ${inputChangeOperationLabel(event)} · ${period} · ${changed} · ${fmtDateTime(event.recorded_at)} · بواسطة ${actor}`
}

/**
 * The closed halt reasons (spec §2.1, §1.2) with the rule each enforces and why the
 * run halts instead of inventing a value. Keyed by `PayslipHaltReason`, so the contract
 * and this table must move together.
 */
const HALT_LEGEND: Record<PayslipHaltReason, { label: string; rule: string; meaning: string }> = {
  // PD-673 §15.4 — the only halt reason that is about ATTENDANCE rather than about
  // classification or payroll arithmetic, and the only one a supervisor resolves on T-6
  // instead of on the rules screen. It halts ONE slip, not the run.
  segment_conflict: {
    label: 'تعارض بين الحضور المعتمد وبصمة الجهاز',
    rule: 'PD-673 R7 · L-1',
    meaning:
      'وصلت بصمة جهاز تغطّي وقت حضور اعتمده المشرف. الكشف موقوف لهذا الموظف وحده حتى يُحسم التعارض في T-6؛ حضور اليوم المعتمد لم يتغيّر ولم تُزد الساعات.',
  },
  sick_leave_attendance_conflict: {
    label: 'حضور يتداخل مع إجازة معتمدة',
    rule: 'G-93 · PD-698',
    meaning:
      'لا يُحتسب الأساسي ولا أجر الإجازة لهذا الشخص حتى يُصحّح الحضور المسجّل.',
  },
  negative_net: {
    label: 'صافي سالب',
    rule: 'BR-9e · INV-12',
    meaning:
      'استقطاع مستحَق قانوناً يتجاوز مستحقات الشهر — تُحجب الكشوف وتُفتح دورة قرار (ترحيل / تحمّل صاحب العمل / إيقاف موثَّق)، ولا يُحتسَب بالسالب أبداً.',
  },
  continuity: {
    label: 'خرق استمرارية',
    rule: 'BR-21',
    meaning:
      'ساعات اليوم لا تُجمَع إلى إجمالي اليوم — رابط تصنيف مفقود بين البصمة والتوزيع؛ صار حاجباً صلباً بعد أن أخفى 1,185 د.أ عند JPMC.',
  },
  no_rule: {
    label: 'قاعدة مفقودة',
    rule: '§4.6',
    meaning: 'مسمى أو موقع أو نوع دوام بلا قالب احتساب نشِط — التشغيل لا يخترع قيمة صفرية بديلاً.',
  },
  ambiguous_rule: {
    label: 'قاعدة ملتبسة',
    rule: '§4.6',
    meaning:
      'أكثر من قاعدة تنطبق على الفئة نفسها بأولوية متساوية — يُحجب حتى يُحسم الاختيار، ويُعاد التشغيل بنسخة قواعد جديدة.',
  },
  tax_brackets_empty: {
    label: 'شرائح الضريبة مفقودة',
    rule: '§2.10 · FR-PAY-4',
    meaning:
      'لا مجموعة شرائح ضريبة فعّالة لهذه الفترة — لا يُدفع أي مبلغ بلا ضريبة افتراضاً، ويُحجب بند الضريبة حتى تُضاف الشرائح.',
  },
  roster_exceeds_nominal: {
    label: 'الروستر يتجاوز اليوم الاسمي',
    rule: '§2.5 · BR-6a',
    meaning:
      'ساعات الروستر أكبر من اليوم الاسمي × أيام التوظيف — نموذج «شهري» خاطئ لهذا العقد، ويُحجب بدل أن يُقدَّر.',
  },
  ss_reservation_pending: {
    label: 'حجز ضمان معلّق',
    rule: '§2.9 · INV-20',
    meaning:
      'الفترة المحاسبية للعقد الهدف لم تُشغَّل بعد، فخرج الاشتراك بحالة حجز لا كبند مُرحَّل — يُحجب حتى تُشغَّل الفترة الهدف.',
  },
  denominator_inversion: {
    label: 'انعكاس المقام',
    rule: 'INV-16',
    meaning:
      'مقام العلاوة أعلى من المقام الأساسي — انعكاس في المعاملات يُحجب عند التشغيل بدل أن يُنتج مبلغاً مضلِّلاً.',
  },
  ss_pot_missing: {
    label: 'وعاء ضمان مفقود',
    rule: 'BR-9d',
    meaning:
      'شخص مشمول بالضمان بلا وعاء مسجَّل أو بلا حدّ أجور فعّال للشهر — لا اشتراك بلا وعاء، ويُحجب حتى يكتمل الإعداد.',
  },
  override_unmatched: {
    label: 'تجاوز لم يعد ينطبق',
    rule: '§2.18 · INV-10',
    meaning: 'التجاوز المعتمد لا يجد سطر راتب مطابقاً في التشغيل الجديد — تُحجب كشوف الشخص حتى يُراجع القرار.',
  },
  negative_net_suspended: {
    label: 'تعليق موثّق',
    rule: 'قرار الصافي السالب',
    meaning: 'أُوقف صرف هذا الشهر بقرار موثّق؛ المبلغ باقٍ للمراجعة حتى تحويله إلى ترحيل أو تحمّله من الشركة.',
  },
  required_seconds_zero: {
    label: 'مقام المطلوب صفر لعقد الشفتات',
    rule: 'BR-3',
    meaning:
      'لا يعرّف BR-3 مبلغاً لعقد شهري لا يحتوي جزءه من الفترة على ثوانٍ مطلوبة. راجع أيام العقد والروستر، ثم اطلب قرار قاعدة الدفع قبل إعادة التشغيل.',
  },
  pay_model_error: {
    label: 'تعذّر احتساب نموذج أجر العقد',
    rule: 'نموذج الأجر · مراجعة مطلوبة',
    meaning:
      'تعذّر تقييم أجر هذا العقد؛ راجع بيانات العقد وقاعدة الأجر للشخص المذكور ومعرّف العقد أدناه، ثم صحّح السبب وأعد التشغيل.',
  },
}

const HALT_TONE: Record<PayslipHaltReason, 'red' | 'orange' | 'purple' | 'amber' | 'cyan'> = {
  // Red like `negative_net`: both are «money is on hold until a person decides», and both
  // block the close. `amber` would read as a warning that does not stop anything.
  segment_conflict: 'red',
  sick_leave_attendance_conflict: 'red',
  negative_net: 'red',
  continuity: 'orange',
  no_rule: 'purple',
  ambiguous_rule: 'purple',
  tax_brackets_empty: 'amber',
  roster_exceeds_nominal: 'cyan',
  ss_reservation_pending: 'amber',
  denominator_inversion: 'orange',
  ss_pot_missing: 'red',
  override_unmatched: 'amber',
  negative_net_suspended: 'purple',
  required_seconds_zero: 'red',
  pay_model_error: 'red',
}

/** PD-542: make the best-effort classification halt evidence readable in the refusal table. */
function classificationHaltLabel(halt: Record<string, unknown> | null): string | null {
  if (!halt) return null
  const message = halt['message_ar'] ?? halt['messageAr']
  if (typeof message === 'string' && message.trim() !== '') return message
  const code = halt['code']
  if (code === 'AmbiguousRuleResolution') return 'تعارض بين قواعد التصنيف'
  if (code === 'NoRuleResolves') return 'لا توجد قاعدة تصنيف منطبقة'
  if (code === 'NoActiveRuleSet') return 'لا توجد مجموعة قواعد تصنيف نشطة'
  return 'توقّف التصنيف'
}

/** PD-542: retain the exact monthly/cycle input refused by POST /payroll/runs for an override retry. */
type PayrollRunStartAttempt = {
  body: StartPayrollRunInput
  departmentId: string | null
  period: string | null
  cycleId: string | null
}

/** PD-421: the two monthly halves a cycle run prices, beside its progress (BR-19, §2.14). */
function cycleLabel(cycle: PayCycleRow): string {
  return `دورة ${fmtDate(cycle.period_start)}–${cycle.period_end ? fmtDate(cycle.period_end) : 'مفتوحة'} · ${PAY_CYCLE_STATUS_LABEL_AR[cycle.status]}`
}

const cycleHalfCols: Col<PayCycleHalf>[] = [
  { key: 'month', header: 'الشهر', render: (h) => <Code className="font-bold">{h.year_month}</Code> },
  {
    key: 'period',
    header: 'الفترة المحاسبية',
    render: (h) => <Code>{h.year_month}</Code>,
  },
  {
    key: 'slips',
    header: 'القسائم',
    render: (h) => <Num value={h.payslip_ids.length} kind="int" />,
  },
]

/** The envelope's row count, declared the way the table footer does (INV-9). */
function EnvelopeFooter({ n, label }: { n: number; label: string }) {
  return (
    <div className="px-2.5 py-1.5 bg-slate-100 border-t-2 border-slate-300 text-[10px] text-slate-600 font-semibold">
      الإجمالي عن <Num value={n} kind="int" bold /> {label}
    </div>
  )
}

/** R02-008: a `yyyy-MM` month rendered the way a payroll clerk reads it — «آب 2026». */
function monthLabel(period: string): string {
  const { year, month } = periodParts(period)
  return `${MONTHS_AR[month - 1]} ${year}`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  // R02-008: the month is now navigable from the entity's earliest payroll-data month to
  // the current month — the old `payrollMonthsBack(3)` window could not reach an older
  // month, so the first run that creates that month's accounting_period could never happen.
  const [selectedMonth, setSelectedMonth] = useState(() => currentPeriod())
  const [versionKind, setVersionKind] = useState<PayrollVersionKind>('audit')
  const [runId, setRunId] = useState<string | null>(null)
  const [runCycleId, setRunCycleId] = useState<string | null>(null)
  const [freezeOpen, setFreezeOpen] = useState(false)
  const [freezeReason, setFreezeReason] = useState('')
  const [startAttempt, setStartAttempt] = useState<PayrollRunStartAttempt | null>(null)
  const [classificationOverrideOpen, setClassificationOverrideOpen] = useState(false)
  const [classificationOverrideReasonCode, setClassificationOverrideReasonCode] = useState('')
  const [classificationOverrideNote, setClassificationOverrideNote] = useState('')
  const [negativeNetDecisionHalt, setNegativeNetDecisionHalt] = useState<PayrollRunHalt | null>(null)
  const runsPage = usePage('runs')
  const payslipsPage = usePage('payslips')

  const start = useStartPayrollRun()
  const freeze = useFreezePayrollRun()
  const meQuery = useMe()
  const reasonCodesQuery = useReasonCodes('payroll')
  const reasonCodes = reasonCodesQuery.data?.rows ?? []
  const canOpenAttendanceGrid = (meQuery.data?.permissions ?? []).includes('attendance.attendance_record.manage')
  const canOverrideClassification = (meQuery.data?.permissions ?? []).includes('payroll.run.override_classification')
  const selectedOverrideReason = reasonCodes.find((reason) => reason.id === classificationOverrideReasonCode)
  const classificationOverrideNoteTrimmed = classificationOverrideNote.trim()
  const classificationOverrideReady =
    (classificationOverrideReasonCode !== '' || classificationOverrideNoteTrimmed.length >= 3)
    && (!selectedOverrideReason?.requires_note || classificationOverrideNoteTrimmed.length >= 3)
  const periodsQuery = usePayrollPeriods({ from: selectedMonth, to: selectedMonth, ...OPTION_PAGE })
  const sitesQuery = useSites(undefined, OPTION_PAGE)
  // P5-FIX-11: the picker's cells span every site — read every site's catalogue.
  const departments = useDepartmentsOfSites((sitesQuery.data?.rows ?? []).map((s) => s.id))
  // A department name repeats across sites («الإنتاج» on three sites), so the label
  // carries the site too — the gate walk ran the wrong «الإنتاج» (FIX-11).
  const siteName = new Map((sitesQuery.data?.rows ?? []).map((s) => [s.id, s.name_ar]))
  const departmentName = new Map(
    [...departments.byId.values()].map((d) => [d.id, `${siteName.get(d.site_id) ?? '—'} / ${d.name_ar}`]),
  )
  const cells = periodsQuery.data?.rows ?? []
  // R02-008: the month control reaches from the entity's earliest payroll-data month to
  // the current month. That floor rides on the matrix envelope; without it (an older
  // server, or an entity with no data yet) today's window is current − 2 … current.
  const currentMonth = currentPeriod()
  const earliestServed = periodsQuery.data?.earliest_year_month ?? null
  const floorMonth =
    earliestServed && earliestServed <= currentMonth ? earliestServed : shiftPeriod(currentMonth, -2)
  const monthOptions = monthsBetween(floorMonth, currentMonth)
  // PD-421: the free-date cycles sit BESIDE the department × month cells in the same
  // picker; selecting one starts a cycle run instead of a monthly one.
  const cyclesQuery = usePayCycles(OPTION_PAGE)
  const cycles = cyclesQuery.data?.rows ?? []
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const selectedCycleId = selectedKey?.startsWith('cycle:') ? selectedKey.slice('cycle:'.length) : null
  const selectedCycle = selectedCycleId ? cycles.find((cycle) => cycle.id === selectedCycleId) ?? null : null
  const selectedCell = selectedCycle
    ? null
    : cells.find((cell) => `${cell.department_id}|${cell.year_month}` === selectedKey) ?? cells[0] ?? null
  // R02-008: a closed or proposed period still SHOWS, but a new run is refused (the
  // server's own PeriodClosed). The control says why instead of letting the operator
  // discover it on a 409 — viewing a closed month stays allowed.
  const blockedStatus =
    selectedCell && (selectedCell.status === 'closed' || selectedCell.status === 'proposed')
      ? selectedCell.status
      : null
  const runQuery = usePayrollRun(runId)
  const runsQuery = usePayrollRuns({ page: runsPage.page, limit: runsPage.limit })
  // PD-421: a cycle run's two monthly halves are shown beside its progress.
  const cycleHalvesQuery = usePayCycleHalves(runCycleId)
  const run = runQuery.data?.run
  const allowanceStale = !!run
    && (run.input_change_at !== null || run.allowance_stale_at !== null)
    && run.status !== 'frozen'
  const outdatedFrozenRun = !!run && run.status === 'frozen' && run.input_change_at !== null
  const freezeScopeQuery = usePayrollRuns(
    run?.pay_cycle_id
      ? { cycle: run.pay_cycle_id, page: 1, limit: 100 }
      : { period: run?.year_month ?? selectedMonth, page: 1, limit: 100 },
    { enabled: !!run && run.version_kind === 'payment' },
  )
  const latestPaymentRun = (freezeScopeQuery.data?.rows ?? [])
    .filter((candidate) =>
      candidate.version_kind === 'payment'
      && candidate.accounting_period_id === run?.accounting_period_id
      && candidate.pay_cycle_id === run?.pay_cycle_id
      && candidate.status !== 'failed',
    )
    .toSorted((left, right) => right.sequence - left.sequence)[0]
  const canFreezeRun = (meQuery.data?.permissions ?? []).includes('payroll.run.freeze')
  const selectedRunIsLatest = !freezeScopeQuery.truncated && latestPaymentRun?.id === run?.id
  const terminal = run !== undefined && ['completed', 'failed', 'halted', 'frozen'].includes(run.status)
  const payslipsQuery = usePayrollRunPayslips(terminal ? runId : null, false, { page: payslipsPage.page, limit: payslipsPage.limit })

  const halts = runQuery.data?.halts ?? []
  const staleDecisionNotices = runQuery.data?.notices ?? []
  const counts = runQuery.data?.counts
  const slips = payslipsQuery.data?.rows ?? []
  const totalRowCount = payslipsQuery.data?.total_row_count ?? 0
  const totals = payslipsQuery.data?.totals ?? { gross: '0.0000', deductions: '0.0000', net: '0.0000' }
  const runRows = runsQuery.data?.rows ?? []

  const progressPct =
    run && run.progress_total > 0
      ? Math.min(100, Math.round((run.progress_done / run.progress_total) * 100))
      : 0

  const submitStart = (attempt: PayrollRunStartAttempt, classificationOverride?: StartPayrollRunInput['classification_override']) => {
    setStartAttempt(attempt)
    setRunCycleId(null)
    start.mutate(
      classificationOverride ? { ...attempt.body, classification_override: classificationOverride } : attempt.body,
      { onSuccess: (reply) => { setRunId(reply.run_id); setRunCycleId(attempt.cycleId); setClassificationOverrideOpen(false) } },
    )
  }

  const submitFreeze = () => {
    const reason = freezeReason.trim()
    if (!run || reason.length < 3 || !canFreezeRun || !selectedRunIsLatest) return
    freeze.mutate(
      { id: run.id, body: { reason } },
      { onSuccess: () => { setFreezeOpen(false); setFreezeReason('') } },
    )
  }

  const startRun = () => {
    if (selectedCycle) {
      submitStart({
        body: { pay_cycle_id: selectedCycle.id, version_kind: versionKind },
        departmentId: null,
        period: null,
        cycleId: selectedCycle.id,
      })
      return
    }
    if (!selectedCell) return
    submitStart({
      body: selectedCell.accounting_period_id
        ? { accounting_period_id: selectedCell.accounting_period_id, version_kind: versionKind }
        : { department_id: selectedCell.department_id, year_month: selectedCell.year_month, version_kind: versionKind },
      departmentId: selectedCell.department_id,
      period: selectedCell.year_month,
      cycleId: null,
    })
  }

  const recomputeStaleRun = () => {
    if (!run || (run.input_change_at === null && run.allowance_stale_at === null) || start.isPending) return
    if (run.status === 'frozen' && !outdatedFrozenRun) return
    if (selectedCell && (selectedCell.status === 'proposed' || selectedCell.status === 'closed')) return
    const attempt: PayrollRunStartAttempt | null = run.pay_cycle_id
      ? {
          body: { pay_cycle_id: run.pay_cycle_id, version_kind: run.version_kind },
          departmentId: null,
          period: null,
          cycleId: run.pay_cycle_id,
        }
      : run.accounting_period_id
        ? {
            body: { accounting_period_id: run.accounting_period_id, version_kind: run.version_kind },
            departmentId: null,
            period: run.year_month ?? null,
            cycleId: null,
          }
        : null
    if (attempt) submitStart(attempt)
  }

  const classificationRefusal = start.error?.code === 'ClassificationIncomplete'
  const classificationDetails = classificationRefusal
    ? start.error?.details as ClassificationIncompleteDetails
    : null
  const classificationGapRows = classificationDetails?.gaps ?? []
  const overlapDetails = start.error?.code === 'CrossContractOverlapUnresolved'
    ? start.error.details as CrossContractOverlapDetails
    : null
  const overlapColumns: Col<CrossContractOverlapDetails['person_days'][number]>[] = [
    {
      key: 'person',
      header: 'الموظف',
      render: (day) => <div><div className="font-semibold">{day.person_name_ar ?? 'الموظف'}</div><Code>{day.job_no ?? 'رقم وظيفي غير متاح'}</Code></div>,
    },
    { key: 'date', header: 'التاريخ', render: (day) => <Code>{day.entry_date_label}</Code> },
    { key: 'contracts', header: 'العقود المتداخلة', render: (day) => <Code>{day.contract_labels_ar.join('، ') || 'عقد غير متاح'}</Code> },
  ]
  const classificationReadinessHref = startAttempt?.departmentId && startAttempt.period
    ? `/payroll/close?department=${encodeURIComponent(startAttempt.departmentId)}&period=${encodeURIComponent(startAttempt.period)}`
    : null

  const submitClassificationOverride = () => {
    if (!startAttempt || !classificationOverrideReady) return
    const override = {
      ...(classificationOverrideReasonCode ? { reason_code_id: classificationOverrideReasonCode } : {}),
      ...(classificationOverrideNoteTrimmed ? { note: classificationOverrideNoteTrimmed } : {}),
    }
    submitStart(startAttempt, override)
  }

  const slipCols: Col<PayslipRow>[] = [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      render: (p) => (
        <div>
          <div className="font-semibold text-slate-700">{p.person_name_ar ?? '—'}</div>
          {p.master_job_number && <Code className="text-[10px] text-slate-500">{p.master_job_number}</Code>}
          {(p.job_title_ar || p.site_name_ar || p.department_name_ar) && (
            <div className="text-[10px] text-slate-400">
              {[p.job_title_ar, p.site_name_ar, p.department_name_ar].filter(Boolean).join(' · ')}
            </div>
          )}
          {p.is_person_primary && <Badge tone="blue" className="mr-1">أساسي</Badge>}
        </div>
      ),
    },
    { key: 'contract', header: 'العقد', render: (p) => <span className="text-[10px] text-slate-500">{p.job_title_ar || p.department_name_ar || 'عقد العمل'}</span> },
    {
      key: 'gross',
      header: 'الإجمالي',
      numeric: true,
      total: (_rows, aggregate) => <Num value={String(aggregate?.gross ?? '0.0000')} kind="money" />,
      render: (p) => <Num value={p.gross} kind="money" />,
    },
    {
      key: 'deductions',
      header: 'الاستقطاعات',
      numeric: true,
      total: (_rows, aggregate) => <Num value={String(aggregate?.deductions ?? '0.0000')} kind="money" />,
      render: (p) => <Num value={p.deductions} kind="money" />,
    },
    {
      key: 'net',
      header: 'الصافي',
      numeric: true,
      total: (_rows, aggregate) => <Num value={String(aggregate?.net ?? '0.0000')} kind="money" tone="total" />,
      render: (p) => <Num value={p.net} kind="money" tone="total" bold />,
    },
    {
      key: 'status',
      header: 'الحالة',
      render: (p) => (
        <Badge tone={p.status === 'halted' ? 'red' : p.status === 'held' ? 'amber' : 'emerald'}>
          {SLIP_STATUS_LABEL[p.status]}
        </Badge>
      ),
    },
  ]

  const runCols: Col<(typeof runRows)[number]>[] = [
    { key: 'sequence', header: 'التسلسل', numeric: true, render: (r) => <Num value={r.sequence} kind="int" /> },
    { key: 'version', header: 'النسخة', render: (r) => <Badge tone="purple">{PAYROLL_VERSION_KIND_AR[r.version_kind]}</Badge> },
    { key: 'status', header: 'الحالة', render: (r) => (
      <div className="flex flex-col items-start gap-1">
        <Badge tone={r.status === 'completed' || r.status === 'frozen' ? 'emerald' : r.status === 'halted' || r.status === 'failed' ? 'red' : 'blue'}>{PAYROLL_RUN_STATUS_LABEL_AR[r.status]}</Badge>
        {r.status === 'frozen' && r.input_change_at != null && (
          <Badge data-testid={TESTIDS.p2.outdatedFrozenRow} tone="red">تغيّرت المدخلات بعد التجميد</Badge>
        )}
        {(r.input_change_at != null || r.allowance_stale_at != null) && r.status !== 'frozen' && (
          <Badge data-testid={TESTIDS.p2.allowanceStaleRow} tone="red">
            {r.input_change_kind === 'leave_correction' ? 'صُحّحت إجازة معتمدة' : 'تغيّرت البدلات'} — أعد احتساب الرواتب
          </Badge>
        )}
      </div>
    ) },
    { key: 'started', header: 'بدأ في', render: (r) => <Code>{r.started_at}</Code> },
  ]

  const haltCols: Col<(typeof halts)[number]>[] = [
    {
      key: 'reason',
      header: 'سبب الحجب',
      sticky: true,
      render: (h) => <Badge tone={HALT_TONE[h.reason]}>{HALT_LEGEND[h.reason].label}</Badge>,
    },
    { key: 'rule', header: 'القاعدة', render: (h) => <RefTag>{HALT_LEGEND[h.reason].rule}</RefTag> },
    {
      key: 'person',
      header: 'الشخص / العقد',
      render: (h) => (
        <div>
          <div className="font-semibold text-slate-700">{h.person_name_ar ?? '—'}</div>
          {h.master_job_number && <Code className="text-[10px] text-slate-500">{h.master_job_number}</Code>}
          {h.employment_contract_id && <Code className="block text-[10px] text-slate-500">{h.employment_contract_id}</Code>}
          {h.reason === 'negative_net' && h.summed_net && !runCycleId && (
            <Button
              data-testid={TESTIDS.p2.negativeNetDecision}
              className="mt-1"
              variant="primary"
              onClick={() => setNegativeNetDecisionHalt(h)}
            >
              سجّل القرار
            </Button>
          )}
          {(h.reason === 'sick_leave_attendance_conflict'
            || Boolean(h.conflict_dates?.length)
            || Boolean(h.conflict_item_ids?.length)) && (
            <div className="mt-1 max-w-[34rem] text-[10px] leading-relaxed text-red-700">
              <p data-testid={TESTIDS.p2.sickLeaveAttendanceConflict}>
                إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من{' '}{canOpenAttendanceGrid
                  ? <Link data-testid={TESTIDS.p2.sickLeaveAttendanceConflictT1} className="font-bold underline" to="/attendance/monthly-grid">شبكة الدوام الشهرية</Link>
                  : <span className="font-bold">شبكة الدوام الشهرية</span>}{' '}مع تسجيل السبب، ثم أعد تشغيل الرواتب. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).
              </p>
              <p data-testid={TESTIDS.p2.sickLeaveAttendanceConflictDetails} className="mt-1 font-semibold">
                {h.conflict_dates?.length
                  ? `الأيام المتعارضة: ${h.conflict_dates.join('، ')}. `
                  : 'افتح عناصر المراجعة لمعرفة الأيام المتعارضة. '}
                {h.conflict_leave_type_names_ar?.length
                  ? `الإجازة: ${h.conflict_leave_type_names_ar.map((name) => `«${name}»`).join('، ')}. `
                  : ''}
                المبلغ الموقوف لهذا الشخص صفر؛ لا يُحتسب الأساسي ولا أجر الإجازة.
              </p>
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'queue',
      header: 'طابور المراجعة',
      render: (h) => {
        const itemIds = h.conflict_item_ids?.length ? h.conflict_item_ids : h.queue_item_id ? [h.queue_item_id] : []
        return itemIds.length > 0 ? (
          <div className="flex flex-col items-start gap-1">
            {itemIds.map((id, index) => (
              <Link
                key={id}
                data-testid={TESTIDS.p2.queueItem}
                to={`/attendance/queues?item=${id}`}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline"
              >
                <ArrowLeft className="w-3 h-3" />
                {itemIds.length > 1 ? `فتح تعارض ${index + 1}` : 'فتح العنصر'}
              </Link>
            ))}
          </div>
        ) : (
          <span className="text-slate-400 text-[10px]">بلا عنصر طابور</span>
        )
      },
    },
  ]

  const classificationGapCols: Col<ClassificationIncompleteDetails['gaps'][number]>[] = [
    {
      key: 'person',
      header: 'الموظف / العقد',
      sticky: true,
      render: (gap) => (
        <div>
          <div className="font-semibold text-slate-700">{gap.person_name_ar ?? 'عقد العمل'}</div>
          <Code className="text-[10px] text-slate-500">{gap.job_no ?? gap.contract}</Code>
        </div>
      ),
    },
    { key: 'date', header: 'التاريخ', render: (gap) => <Code>{fmtDate(gap.date)}</Code> },
    {
      key: 'gap',
      header: 'التصنيف',
      // PD-673 R10: three kinds, not two — the shared map, because a two-way ternary labels an
      // unassessed DAY «قديم», which is a different problem entirely (see
      // `lib/classification-gap-label.ts`).
      render: (gap) => (
        <Badge tone={CLASSIFICATION_GAP_TONE_AR[gap.gap]}>{CLASSIFICATION_GAP_LABEL_AR[gap.gap]}</Badge>
      ),
    },
    {
      // The server's per-row instruction for an unassessed day: this person, this date, and the
      // two things that can be done about it. Shown rather than re-derived, so payroll and
      // billing cannot tell an operator two different things about the same day.
      key: 'action',
      header: 'المطلوب',
      render: (gap) =>
        gap.message_ar ? (
          <span className="text-[10px] text-amber-800">{gap.message_ar}</span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'halt',
      header: 'سبب التوقف',
      render: (gap) => {
        const label = classificationHaltLabel(gap.halt)
        const code = gap.halt?.['code']
        return label ? <span className="text-[10px] text-red-700">{label}{typeof code === 'string' && <> · <Code>{code}</Code></>}</span> : <span className="text-slate-400">—</span>
      },
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Play className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشهر">
            <ControlSelect
              data-testid={TESTIDS.p2.month}
              aria-label="الشهر"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value)
                setSelectedKey(null)
                runsPage.resetPage()
                payslipsPage.resetPage()
              }}
            >
              {monthOptions.map((month) => (
                <option key={month} value={month}>{monthLabel(month)}</option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="نوع الإصدار">
            <ControlSelect
              data-testid={TESTIDS.p2.versionKind}
              value={versionKind}
              onChange={(e) => setVersionKind(e.target.value as PayrollVersionKind)}
            >
              {PAYROLL_VERSION_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {PAYROLL_VERSION_KIND_AR[kind]}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="القسم × الشهر">
            <ControlSelect
              data-testid={TESTIDS.p2.period}
              value={selectedKey ?? (selectedCell ? `${selectedCell.department_id}|${selectedCell.year_month}` : '')}
              onChange={(e) => setSelectedKey(e.target.value)}
              aria-label="القسم × الشهر"
            >
              <option value="">— اختر —</option>
              {cells.map((cell) => (
                <option key={`${cell.department_id}|${cell.year_month}`} value={`${cell.department_id}|${cell.year_month}`}>
                  {departments.isPending ? '…' : departmentName.get(cell.department_id) ?? `غير معروف ${cell.department_id}`} · {cell.year_month}
                </option>
              ))}
              {cycles.length > 0 && (
                <optgroup label="دورات التواريخ الحرة">
                  {cycles.map((cycle) => (
                    <option key={cycle.id} value={`cycle:${cycle.id}`}>
                      {cycleLabel(cycle)}
                    </option>
                  ))}
                </optgroup>
              )}
            </ControlSelect>
          </Control>
          {selectedCell && (
            <Control label="الفترة">
              <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-700">
                <CalendarClock className="w-3.5 h-3.5 text-slate-400" />
                <Code className="text-slate-700">{selectedCell.year_month}</Code>
              </span>
            </Control>
          )}
        </>
      }
      actions={
        <>
          {run && <Badge data-testid={TESTIDS.p2.runStatus} tone={run.status === 'halted' ? 'red' : run.status === 'completed' ? 'emerald' : 'blue'} dot>{PAYROLL_RUN_STATUS_LABEL_AR[run.status]}</Badge>}
          <Button
            data-testid={TESTIDS.p2.startRun}
            variant="primary"
            icon={start.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            disabled={start.isPending || (!selectedCell && !selectedCycle) || blockedStatus !== null}
            title={blockedStatus ? 'لا يمكن بدء تشغيل جديد على شهر مقفل أو مقترح للإقفال' : undefined}
            onClick={startRun}
          >
            {start.isPending ? 'جارٍ الاحتساب…' : 'احتساب الرواتب'}
          </Button>
        </>
      }
    >
      {blockedStatus && (
        <Callout
          tone={blockedStatus === 'closed' ? 'emerald' : 'amber'}
          icon={<Ban className="w-3.5 h-3.5" />}
          title={blockedStatus === 'closed' ? 'الشهر مُقفل — العرض مسموح والاحتساب مرفوض' : 'الشهر مقترح للإقفال — بانتظار الاعتماد'}
        >
          <div data-testid={TESTIDS.p2.periodRefusal}>
            {blockedStatus === 'closed'
              ? 'هذا الشهر مقفل، ولا يمكن بدء تشغيل رواتب جديد عليه. يبقى الاطّلاع على الفترة ونتائجها متاحاً. للتصحيح بعد الإقفال استخدم بند فروقات (تسوية)، أو أعد فتح الفترة من شاشة إقفال الفترة إن كان الإقفال نفسه خطأ.'
              : 'هذا الشهر مقترح للإقفال وبانتظار اعتماد محطة ثانية، فلا يمكن بدء تشغيل جديد عليه حتى يُسحب المقترح أو يُعتمد. يبقى الاطّلاع على الفترة متاحاً.'}
          </div>
        </Callout>
      )}
      <Modal
        data-testid={TESTIDS.p2.overrideDialog}
        open={classificationOverrideOpen}
        onClose={() => setClassificationOverrideOpen(false)}
        title="احتساب رغم نقص التصنيف"
        icon={<ShieldAlert className="w-3.5 h-3.5" />}
        refId="PD-542 · §2.16"
        footer={(
          <>
            <Button data-testid={TESTIDS.p2.cancelOverride} variant="secondary" onClick={() => setClassificationOverrideOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p2.retry} variant="danger" disabled={!classificationOverrideReady || start.isPending} onClick={submitClassificationOverride}>
              تأكيد الاحتساب رغم النقص
            </Button>
          </>
        )}
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تجاوز استثنائي ومُسجَّل">
          سيُعاد إرسال تشغيل الرواتب مع تسجيل سبب التجاوز في سجل الرواتب.
        </Callout>
        <Field label="السبب" hint="اختر سبباً من القائمة قبل المتابعة.">
          <Select
            data-testid={TESTIDS.p2.overrideReason}
            aria-label="السبب"
            value={classificationOverrideReasonCode}
            onChange={(event) => setClassificationOverrideReasonCode(event.target.value)}
          >
            <option value="">— بلا رمز —</option>
            {reasonCodes.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
        <Field
          label="ملاحظة"
          hint={selectedOverrideReason?.requires_note ? 'هذا الرمز يتطلب ملاحظة توضيحية.' : 'مطلوبة إذا لم تختر رمز سبب.'}
        >
          <Textarea
            data-testid={TESTIDS.p2.overrideNote}
            aria-label="ملاحظة تجاوز نقص التصنيف"
            value={classificationOverrideNote}
            onChange={(event) => setClassificationOverrideNote(event.target.value)}
            placeholder="اكتب سبب الاحتساب رغم النقص"
          />
        </Field>
        {reasonCodesQuery.error && (
          <Callout tone="red" title="تعذّر تحميل الأسباب">{reasonCodesQuery.error.messageAr || reasonCodesQuery.error.messageEn}</Callout>
        )}
        {start.isError && !classificationRefusal && !overlapDetails && (
          <Callout tone="red" title="تعذّر الاحتساب رغم النقص">{start.error.messageAr || start.error.messageEn}</Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p2.freezeDialog}
        open={freezeOpen}
        onClose={() => { setFreezeOpen(false); setFreezeReason('') }}
        title="تجميد نسخة الدفع النهائية"
        icon={<Lock className="w-3.5 h-3.5" />}
        refId="PD-689 · §2.17"
        footer={(
          <>
            <Button data-testid={TESTIDS.p2.cancelFreeze} variant="secondary" onClick={() => { setFreezeOpen(false); setFreezeReason('') }}>إلغاء</Button>
            <Button data-testid={TESTIDS.p2.confirmFreeze} variant="primary" disabled={freezeReason.trim().length < 3 || freeze.isPending} onClick={submitFreeze}>
              تأكيد التجميد
            </Button>
          </>
        )}
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="سيُقفل هذا الإصدار للقراءة فقط">
          التجميد يختار نسخة الرواتب التي ستُسوّى. لا يُقفل الشهر؛ بعده تُعتمد التسويات في P-12، ثم تُجهّز ملفات الدفع في P-10، ثم يُقفل الشهر في P-11.
        </Callout>
        <Field label="سبب التجميد" hint="اكتب سبباً واضحاً، ثلاثة أحرف على الأقل.">
          <Textarea
            data-testid={TESTIDS.p2.freezeReason}
            aria-label="سبب تجميد نسخة الدفع"
            value={freezeReason}
            onChange={(event) => setFreezeReason(event.target.value)}
            placeholder="مثال: اعتماد النسخة النهائية بعد مراجعة الفروقات"
          />
        </Field>
        {freeze.isError && <Callout tone="red" title="تعذّر تجميد نسخة الدفع">{freeze.error.messageAr || freeze.error.messageEn}</Callout>}
      </Modal>

      {start.isError && !classificationOverrideOpen && (classificationRefusal ? (
        <Callout tone="red" title="تعذّر بدء التشغيل" icon={<Ban className="w-3.5 h-3.5" />}>
          <div data-testid={TESTIDS.p2.classificationRefusal} className="space-y-2">
            <div className="font-semibold">
              لا يمكن احتساب الرواتب: تصنيف أيام الدوام غير مكتمل (
              <Num value={classificationDetails?.total_gaps ?? classificationGapRows.length} kind="int" bold /> يوم).
            </div>
            {classificationGapRows.length > 0 && (
              <div className="max-h-52 overflow-auto rounded border border-red-200 bg-white">
                <DataTable rowTestId={TESTIDS.p2.row}
                  cols={classificationGapCols}
                  rows={classificationGapRows.slice(0, 200)}
                  rowKey={(gap) => `${gap.contract}-${gap.date}-${gap.gap}`}
                  countLabel="يوم ناقص أو قديم"
                />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {classificationReadinessHref && (
                <Link data-testid={TESTIDS.p2.readinessLink} to={classificationReadinessHref} className="text-[10px] font-bold text-blue-800 underline">
                  افتح جاهزية التصنيف
                </Link>
              )}
              {canOverrideClassification && (
                <Button
                  data-testid={TESTIDS.p2.overrideAgain}
                  variant="danger"
                  onClick={() => {
                    setClassificationOverrideReasonCode('')
                    setClassificationOverrideNote('')
                    setClassificationOverrideOpen(true)
                  }}
                >
                  احتساب رغم النقص
                </Button>
              )}
            </div>
          </div>
        </Callout>
      ) : overlapDetails ? (
        <Callout tone="red" title="لا يمكن بدء الرواتب حتى إصلاح تداخل الحضور">
          <div data-testid={TESTIDS.p2.overlapRefusal} className="space-y-2">
            <p>صحّح الفترة على أحد العقود من شاشة الدوام، ثم أعد تشغيل التصنيف. لا يمكن تجاوز هذا الحظر.</p>
            <DataTable
              cols={overlapColumns}
              rows={overlapDetails.person_days}
              rowKey={(day) => `${day.queue_item_id}-${day.entry_date}`}
              countLabel="يوم متداخل"
            />
            {overlapDetails.additional_blockers && overlapDetails.additional_blockers.length > 0 ? (
              <div className="rounded border border-amber-200 bg-amber-50 p-2 text-sm text-amber-950">
                <div className="font-semibold">بوابات أخرى تمنع تشغيل الرواتب</div>
                <ul className="mt-1 list-inside list-disc">
                  {overlapDetails.additional_blockers.map((blocker, index) => {
                    const labels: Record<string, string> = {
                      ApprovalChainIncomplete: 'اعتماد الكشوف غير مكتمل',
                      BillingApprovalBasisChanged: 'تغيّر أساس اعتماد السطر منذ تشغيل الفوترة',
                      HeldLines: 'سطور فوترة محتجزة',
                      OpenQueueItems: 'عناصر مراجعة مفتوحة',
                      BlockingItems: 'أيام بانتظار الاعتماد',
                    }
                    const count = blocker.details.count
                    return (
                      <li key={`${blocker.code}-${index}`}>
                        {labels[blocker.code] ?? blocker.code}
                        {typeof count === 'number' ? ` (${count})` : ''}
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        </Callout>
      ) : (
        <Callout tone="red" title="تعذّر بدء التشغيل" icon={<Ban className="w-3.5 h-3.5" />}>
          {start.error.messageAr || start.error.messageEn}
        </Callout>
      ))}
      {runQuery.isError && (
        <Callout data-testid={TESTIDS.p2.error} tone="red" title="تعذّرت قراءة حالة التشغيل" icon={<Ban className="w-3.5 h-3.5" />}>
          {runQuery.error.messageAr || runQuery.error.messageEn}
        </Callout>
      )}

      {allowanceStale && (
        <Callout data-testid={TESTIDS.p2.allowanceStale} tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="إعادة احتساب الرواتب مطلوبة">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span>{run?.input_change_kind === 'leave_correction' ? 'صُحّحت إجازة معتمدة بعد آخر احتساب. لا تعتمد على هذه النتائج قبل إعادة الاحتساب.' : 'تغيّرت بيانات البدلات بعد آخر احتساب. لا تعتمد على هذه النتائج قبل إعادة الاحتساب.'}</span>
            <Button data-testid={TESTIDS.p2.recomputeAllowance} variant="primary" disabled={start.isPending} onClick={recomputeStaleRun}>
              {start.isPending ? 'جارٍ الاحتساب…' : 'أعد احتساب الرواتب'}
            </Button>
          </div>
        </Callout>
      )}

      {outdatedFrozenRun && run && (
        <Callout data-testid={TESTIDS.p2.outdatedFrozen} tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="نسخة الدفع المجمّدة أصبحت قديمة">
          <div className="space-y-3">
            <p>تغيّرت بيانات الرواتب بعد تجميد هذه النسخة. لا تعدّل النسخة المجمّدة. أعد احتساب نسخة دفع جديدة ثم جمّدها قبل متابعة التسوية وملفات الصرف والإقفال. إذا وُجد ملف صرف مُنشأ للنسخة السابقة، ألغِه بسبب موثّق ثم أنشئ ملفاً جديداً.</p>
            {selectedCell?.status === 'proposed' && <p>اسحب اقتراح الإقفال أولاً من شاشة الإقفال، ثم أعد الاحتساب والتجميد.</p>}
            {selectedCell?.status === 'closed' ? (
              <p>الفترة مقفلة؛ اتبع مسار إعادة الفتح والفروقات المعتمد.</p>
            ) : (
              <Button data-testid={TESTIDS.p2.recomputeAllowance} variant="primary" disabled={start.isPending || selectedCell?.status === 'proposed'} onClick={recomputeStaleRun}>
                {start.isPending ? 'جارٍ الاحتساب…' : 'أعد احتساب نسخة دفع جديدة'}
              </Button>
            )}
            {run.input_change_events && run.input_change_events.length > 0 && (
              <div className="space-y-1" aria-label="سجل تغيّرات مدخلات الرواتب">
                <div className="font-semibold">التغيّرات المسجّلة على النسخة</div>
                {run.input_change_events.map((event) => (
                  <div key={event.id} data-testid={TESTIDS.p2.inputChangeEvent} className="rounded border border-red-200 bg-white/70 px-2 py-1 text-xs">
                    {inputChangeEventLine(event)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Callout>
      )}

      {!run && !start.isPending && (
        <Callout tone="blue" icon={<Play className="w-3.5 h-3.5" />} title="بانتظار التشغيل">
          اختر نوع الإصدار («تدقيق» عادةً) ثم اضغط «احتساب الرواتب» — التشغيل ينتج نسخة
          قابلة للتدقيق (§5.5.9) ويُقرأ تقدّمه بالاستقصاء حتى ينتهي.
        </Callout>
      )}

      {(start.isPending || (run && (run.status === 'queued' || run.status === 'running'))) && (
        <Callout
          tone="blue"
          icon={<Loader2 className="w-3.5 h-3.5 animate-spin" />}
          title={run ? `جارٍ الاحتساب — ${PAYROLL_RUN_STATUS_LABEL_AR[run.status]}` : 'جارٍ بدء التشغيل…'}
        >
          {run && (
            <>
              <div className="h-1.5 bg-blue-100 rounded overflow-hidden mt-1 mb-1">
                <div className="h-full bg-blue-600 transition-all" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="text-[11px]">
                <Num value={run.progress_done} kind="int" /> من <Num value={run.progress_total} kind="int" /> عقداً
              </span>
            </>
          )}
        </Callout>
      )}

      {run?.version_kind === 'payment' && (
        <Callout
          data-testid={TESTIDS.p2.freezeStatus}
          tone={run.status === 'frozen' ? 'emerald' : run.status === 'completed' ? 'blue' : 'amber'}
          icon={run.status === 'frozen' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          title={run.status === 'frozen' ? 'نسخة الدفع مجمّدة' : `حالة نسخة الدفع: ${PAYROLL_RUN_STATUS_LABEL_AR[run.status]}`}
        >
          {run.status === 'frozen'
            ? 'هذه النسخة ثابتة للتسوية. لتصحيحها، شغّل نسخة دفع جديدة؛ النسخة المجمّدة لا تتغير.'
            : run.allowance_stale_at !== null
              ? 'لا يمكن تجميد هذه النسخة حتى إعادة احتسابها.'
            : run.status === 'completed' && canFreezeRun && selectedRunIsLatest
              ? <Button data-testid={TESTIDS.p2.freeze} variant="success" icon={<Lock className="w-3.5 h-3.5" />} disabled={freeze.isPending} onClick={() => { setFreezeReason(''); freeze.reset(); setFreezeOpen(true) }}>تجميد نسخة الدفع</Button>
              : run.status === 'completed' && canFreezeRun && !selectedRunIsLatest
                ? 'يمكن تجميد أحدث نسخة دفع فقط. اختر أحدث تشغيل للفترة.'
                : run.status === 'completed' && !canFreezeRun
                  ? 'تجميد نسخة الدفع يحتاج صلاحية محاسب الرواتب.'
                  : 'تظهر خطوة التجميد بعد اكتمال نسخة الدفع.'}
          {freeze.isError && !freezeOpen && <div className="mt-1 text-red-700">{freeze.error.messageAr || freeze.error.messageEn}</div>}
        </Callout>
      )}

      <Card
        title="تشغيلات الرواتب"
        icon={<Play className="w-3.5 h-3.5" />}
        refId="§5.5.9"
        bodyClass="p-0"
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={runsQuery.data?.total_row_count ?? 0} label="تشغيل" />
            <Pager data-testid={TESTIDS.p2.runsPager} page={runsPage.page} limit={runsPage.limit} totalRowCount={runsQuery.data?.total_row_count ?? 0} onPage={runsPage.setPage} />
          </div>
        )}
      >
        <DataTable rowTestId={TESTIDS.p2.row}
          cols={runCols}
          rows={runRows}
          rowKey={(r) => r.id}
            onRowClick={(r) => { runsPage.resetPage(); payslipsPage.resetPage(); setRunId(r.id); setRunCycleId(r.pay_cycle_id) }}
          selectedKey={runId ?? undefined}
          totalRowCount={runsQuery.data?.total_row_count}
          empty={runsQuery.isPending ? 'جارٍ تحميل التشغيلات…' : 'لا توجد تشغيلات'}
        />
      </Card>

      {/* PD-421: a cycle run's two monthly halves, beside its progress. */}
      {runCycleId && cycleHalvesQuery.data && cycleHalvesQuery.data.rows.length > 0 && (
        <Card
          title="أنصاف دورة التواريخ الحرة"
          icon={<CalendarClock className="w-3.5 h-3.5" />}
          refId="BR-19 · §2.14"
          dense
          bodyClass="p-0"
          footer={<EnvelopeFooter n={cycleHalvesQuery.data.total_row_count} label="نصف" />}
        >
          <DataTable rowTestId={TESTIDS.p2.row} cols={cycleHalfCols} rows={cycleHalvesQuery.data.rows} rowKey={(h) => h.year_month} />
        </Card>
      )}

      {counts && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
          <KpiCard label="عقود مفحوصة" value={<Num value={counts.contracts} kind="int" />} tone="blue" icon={<Users className="w-4 h-4" />} />
          <KpiCard label="كشوف محتسَبة" value={<Num value={counts.slips} kind="int" />} tone="emerald" icon={<Wallet className="w-4 h-4" />} />
          <KpiCard label="بنود" value={<Num value={counts.lines} kind="int" />} tone="purple" icon={<Wallet className="w-4 h-4" />} />
          <KpiCard label="محجوب" value={<Num value={counts.halted} kind="int" tone={counts.halted ? 'bad' : 'plain'} />} tone="red" icon={<Ban className="w-4 h-4" />} context={<RowCount n={halts.length} label="حالة حجب" />} />
        </div>
      )}

      {terminal && (
        <Card title="نتائج التشغيل — لكل موظف" refId="§5.5.9 · INV-9" bodyClass="p-0">
          {payslipsQuery.isLoading ? (
            <div className="p-4 text-[11px] text-slate-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> جارٍ تحميل الكشوف…
            </div>
          ) : (
            <>
              <DataTable rowTestId={TESTIDS.p2.row} cols={slipCols} rows={slips} rowKey={(p) => p.id} rowTone={(p) => (p.status === 'halted' ? 'danger' : undefined)} footer totals={totals} totalRowCount={totalRowCount} />
              <div className="flex items-center justify-between gap-3">
                <EnvelopeFooter n={totalRowCount} label="كشف" />
                <Pager data-testid={TESTIDS.p2.payslipsPager} page={payslipsPage.page} limit={payslipsPage.limit} totalRowCount={totalRowCount} onPage={payslipsPage.setPage} />
              </div>
              {totals && (
                <div className="flex flex-wrap gap-4 px-3 py-1.5 text-[10px] text-slate-500">
                  <span>إجمالي الاستحقاقات <Num value={totals.gross} kind="money" tone="total" /></span>
                  <span>إجمالي الاستقطاعات <Num value={totals.deductions} kind="money" tone="total" /></span>
                  <span>إجمالي الصافي <Num value={totals.net} kind="money" tone="total" /></span>
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {terminal && halts.length > 0 && (
        <Card
          title="قائمة الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها"
          icon={<ShieldAlert className="w-3.5 h-3.5" />}
          refId="BR-9e · §4.6 · §2.10"
          bodyClass="p-0"
        >
          <DataTable rowTestId={TESTIDS.p2.row} cols={haltCols} rows={halts} rowKey={(h) => `${h.person_id}-${h.reason}-${h.employment_contract_id ?? h.payslip_id ?? ''}`} rowTone={() => 'danger'} />
          <EnvelopeFooter n={counts?.halted ?? halts.length} label="حالة حجب" />
        </Card>
      )}

      {terminal && staleDecisionNotices.map((notice) => (
        <Callout
          key={`${notice.person_id}-${notice.override_id}`}
          data-testid={TESTIDS.p2.negativeNetDecisionStale}
          tone="amber"
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
          title="القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>{notice.person_name_ar ?? 'الشخص'}</span>
            <span>المبلغ المعتمد <Num value={notice.approved_amount} kind="money" bold /></span>
            <span>الصافي الحالي <Num value={notice.current_net} kind="money" bold /></span>
          </div>
        </Callout>
      ))}

      {terminal && halts.length === 0 && (
        <div className="p-3 flex items-center gap-2 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
          <CheckCircle2 className="w-4 h-4" /> لا حالات محجوبة في هذا التشغيل.
        </div>
      )}

      {negativeNetDecisionHalt && selectedCell && (
        <NegativeNetDecisionDialog
          open
          onClose={() => setNegativeNetDecisionHalt(null)}
          personId={negativeNetDecisionHalt.person_id}
          periodRef={selectedCell.year_month}
          summedNet={negativeNetDecisionHalt.summed_net ?? '0.0000'}
          mode="p2"
        />
      )}

      {/* The legend is always on screen — it is the vocabulary, not a result. */}
      <Card title="دليل فئات الحجب — لماذا يُحجب لا يُقدَّر" bodyClass="p-0">
        <DataTable rowTestId={TESTIDS.p2.row}
          cols={[
            { key: 'kind', header: 'الفئة', render: (r) => <Badge tone={HALT_TONE[r.reason]}>{HALT_LEGEND[r.reason].label}</Badge> },
            { key: 'rule', header: 'القاعدة', render: (r) => <RefTag>{HALT_LEGEND[r.reason].rule}</RefTag> },
            { key: 'meaning', header: 'لماذا يُحجب لا يُقدَّر', width: '520px', render: (r) => <span className="text-[11px] text-slate-600 leading-relaxed">{HALT_LEGEND[r.reason].meaning}</span> },
          ]}
          rows={PAYSLIP_HALT_REASONS.map((reason) => ({ reason }))}
          rowKey={(r) => r.reason}
        />
      </Card>

      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 shrink-0">
        <Clock3 className="w-3 h-3" />
        يُقرأ تقدّم التشغيل بالاستقصاء من <Code className="text-slate-500">GET /payroll/runs/&#123;id&#125;</Code> حتى حالة نهائية (PD-292) — لا يوجد SSE في التطبيق.
      </div>
    </Page>
  )
}
