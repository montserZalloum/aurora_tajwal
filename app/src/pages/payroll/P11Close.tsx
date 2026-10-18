import { useCallback, useState } from 'react'
import { TESTIDS } from '../../testids'
import { Link, useSearchParams } from 'react-router-dom'
import { approvalChainsLinkFor } from '../../lib/approval-chain-scope'
import { useDepartmentsOfSites, useSites } from '../../api/org'
import { payrollMonthsBack } from '../../api/payroll'
import {
  Lock, LockOpen, ShieldAlert, CheckCircle2, Send, History, Archive,
  AlertTriangle, ListChecks, Undo2,
} from 'lucide-react'
import {
  AUDIT_ACTION_LABEL_AR,
  PAYROLL_RUN_STATUS_LABEL_AR,
  type AccountingPeriodStatus,
  type AuditAction,
  type PayrollPeriodRow,
  type PayslipHaltReason,
  type CloseBlockerKind,
  type UnapprovedDay,
  type ClassificationRequestStatus,
} from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState, Timeline } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { useReasonCodes } from '../../api/identity'
import { useAcknowledgeTransmittedDifference, usePayrollTransmittedDifferences } from '../../api/settlements'
import { useClassificationCoverage, useClassificationRequests } from '../../api/classification'
import {
  useAccountingPeriodAudit,
  useApproveClosePeriod,
  usePayrollPeriods,
  useProposeClosePeriod,
  useReopenPeriod,
  useWithdrawClosePeriod,
  type PayrollBlockingItems,
} from '../../api/periods'
import { usePayrollRuns, PAYROLL_VERSION_KIND_AR } from '../../api/payroll'
import { useRoles } from '../../api/users'
import { useClosePolicies, useCloseBlockers, useOverrideBlocker, useSessionMe } from '../../api/close'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { QUEUE_KIND_AR } from '../../api/queues'
import { Name } from '../../ui/Name'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { ClassificationCoverageCallout } from '../attendance/ClassificationCoverageCallout'
import { PAYSLIP_HALT_REASON_AR } from './P04/vocab'

/**
 * P-11 «إقفال الفترة» — wired to the phase-5 `/payroll/periods` surface (spec §4,
 * §5 «P-11», §6.5: *"propose/approve with the blocking list by kind and owner;
 * snapshot; reopen with reason; the timeline from the audit endpoint."*).
 *
 * The matrix is T19's `GET /payroll/periods` (`periods.ts`); propose/approve/reopen
 * are the three POSTs and the frozen snapshot is the payment-version run
 * (`GET /payroll/runs?period=`). A 409 `BlockingItems` renders its `details.items[]`
 * BY KIND AND OWNER, each linked to T-7 (`/attendance/queues`); the 409 `SameActor`
 * is surfaced verbatim; reopen refuses without `reason_code_id` (`reopenPeriodSchema`)
 * and the timeline is the phase-0 `GET /audit?entity_type=accounting_period`
 * (`audit.controller.ts`). Money and hours are never computed here (INV-5); every
 * list declares the served `total_row_count` (PD-94); a 404 is «does not exist»
 * (PD-191); a closed period shows «مقفل» with disabled fields, never an error (DS-59).
 *
 * P6-T15 adds phase-6's own pieces on top (spec §5 «P-1 / P-11»): propose/approve are
 * enabled by the SESSION's own role (`GET /auth/me` + `GET /roles`) against the
 * governing `close_policy`'s `proposer_role_id`/`approver_role_id`
 * (`app/src/api/close.ts`'s `useClosePolicies`) — a role match we cannot prove (no
 * policy for the department, or the policy/role/session reads have not settled yet)
 * never disables either button, so a department with no configured policy keeps the
 * matrix's own permission-only split (PD-471) and this screen degrades to its
 * pre-phase-6 behaviour rather than locking up. The «اليوم المستهدف» KPI reads the
 * POLICY's `target_day_of_month`, never the periods-matrix row's own `target_day`
 * (falls back to the matrix cell only while no policy is being served). A dedicated
 * `GET …/close-blockers` read (PD-458 — the SAME shape `propose-close`'s own 409
 * carries) lists the blocking items by kind/owner without needing a 409 first, each
 * with an «تجاوز» control that posts `POST …/override-blocker
 * {queue_item_id, reason_code_id, note}` — DS-59 disabled (+ «مقفل») without
 * `payroll.period.override_blocker` in the session's permissions (PD-460).
 */

const STATE_LABEL_AR: Record<AccountingPeriodStatus, string> = {
  open: 'مفتوح',
  proposed: 'مقترح للإقفال',
  closed: 'مقفل',
  reopened: 'معاد فتحه',
}

const STATE_TONE: Record<AccountingPeriodStatus, Tone> = {
  open: 'red',
  proposed: 'amber',
  closed: 'slate',
  reopened: 'purple',
}

const AUDIT_ACTION_TONE: Partial<Record<AuditAction, 'blue' | 'emerald' | 'red' | 'amber' | 'slate'>> = {
  update: 'blue',
  approve: 'emerald',
  archive: 'red',
}

/** PD-542: the request queue's wire states are always presented in Arabic on P-11. */
const CLASSIFICATION_REQUEST_LABEL_AR: Record<ClassificationRequestStatus, string> = {
  pending: 'بانتظار الدور',
  running: 'جارٍ التصنيف',
  complete: 'مكتمل',
  failed: 'فشل',
}

const CLASSIFICATION_REQUEST_TONE: Record<ClassificationRequestStatus, Tone> = {
  pending: 'amber',
  running: 'blue',
  complete: 'emerald',
  failed: 'red',
}

/** PD-542: halt JSON is best-effort evidence from the latest covering run. */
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

/**
 * E2E-008: a halted slip's blocker names the slip's OWN halt reason. Its `kind` is only the
 * queue kind the owner is resolved from (`ss_pot_missing` has none and falls back to
 * `negative_net`), so reading `kind` alone told the accountant «صافي سالب».
 */
function blockerLabel(item: { kind: CloseBlockerKind; halt_reason?: PayslipHaltReason | null }): string {
  if (item.halt_reason) return `قسيمة محجوبة — ${PAYSLIP_HALT_REASON_AR[item.halt_reason]}`
  return item.kind === 'unapproved_days' ? UNAPPROVED_DAYS_LABEL_AR : QUEUE_KIND_AR[item.kind]
}

/**
 * PD-656: department-days without a current completed approval.
 * The run still computes them; close, payment start and freeze wait for them. The
 * blocker is approved through the chain, never overridden, so it has no «تجاوز».
 */
const UNAPPROVED_DAYS_LABEL_AR = 'كشوف يومية بانتظار الاعتماد'
const UNAPPROVED_DAY_STATUS_AR: Record<string, string> = {
  unsigned: 'كشف غير موقّع',
  no_sheet: 'لم يُفتح الكشف',
  in_chain: 'بانتظار المحطة',
  returned: 'أُعيد إلى المحطة',
  no_chain: 'بلا سلسلة اعتماد سارية',
  no_department: 'سجل بلا قسم — لا كشف يومي له',
  changed_after_approval: 'تغيّر بعد اكتمال الاعتماد',
  changed_since_run_start: 'تغيّر الكشف بعد احتساب الدفعة — أعِد احتساب دفعة جديدة',
}

function approvalOwnerLabel(role: string | undefined, permission?: string): string | null {
  if (permission === 'workflow.approval_chain.update') return 'مسؤول سلاسل الاعتماد'
  if (!role) return null
  return role === 'super_admin' ? 'مدير النظام' : 'محاسب الرواتب'
}

function UnapprovedDaysList({
  count,
  days,
  reasonCounts,
  reasonOwners,
  reasonPermissions,
  canReadApprovalChains,
}: {
  count: number
  days: UnapprovedDay[]
  reasonCounts?: Record<string, number>
  reasonOwners?: Record<string, string>
  reasonPermissions?: Record<string, string>
  canReadApprovalChains: boolean
}) {
  return (
    <div id={TESTIDS.p11.unapprovedDays} data-testid={TESTIDS.p11.unapprovedDays} className="px-2.5 pb-2.5 text-[10px] text-slate-600">
      <div className="mb-1">
        <Num value={count} kind="int" bold tone="bad" /> كشف يومي لم يكتمل اعتماده — يُعتمد عبر السلسلة ثم يُعاد الاقتراح.
        {count > days.length && <span> (أول <Num value={days.length} kind="int" /> كشوف معروضة)</span>}
      </div>
      {reasonCounts && Object.entries(reasonCounts).length > 0 && (
        <div className="mb-1 flex flex-wrap gap-x-3 gap-y-0.5">
          {Object.entries(reasonCounts).map(([reason, reasonCount]) => (
            <span key={reason}>
              {UNAPPROVED_DAY_STATUS_AR[reason] ?? reason}: <Num value={reasonCount} kind="int" />
              {approvalOwnerLabel(reasonOwners?.[reason], reasonPermissions?.[reason]) && ` — المالك: ${approvalOwnerLabel(reasonOwners?.[reason], reasonPermissions?.[reason])}`}
            </span>
          ))}
        </div>
      )}
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-0.5">
        {days.map((day) => (
          <li
            key={day.attendance_record_id}
            data-testid={TESTIDS.p11.unapprovedDay}
            data-row-key={day.attendance_record_id}
            data-entry-date={day.entry_date}
            data-client-name-ar={day.client_name_ar ?? ''}
            data-department-name-ar={day.department_name_ar ?? ''}
            data-structural-reason={day.reason}
            className="rounded border border-slate-100 px-2 py-1"
          >
            <div className="flex flex-wrap items-center gap-2">
              {typeof day.worker_count === 'number' && <span className="font-bold text-slate-800"><Num value={day.worker_count} kind="int" /> عامل</span>}
              <span className="font-semibold text-slate-700">العميل: {day.client_name_ar ?? 'غير محدد'}</span>
              <span className="font-semibold text-slate-700">القسم: {day.department_name_ar ?? 'بلا قسم'}</span>
              <span>اليوم: {fmtDate(day.entry_date)}</span>
              <span className="text-slate-500">— {UNAPPROVED_DAY_STATUS_AR[day.reason] ?? day.reason}</span>
              {day.current_station_name_ar && (
                <span className="text-slate-500">
                  عند {day.current_station_name_ar}
                  {day.current_station_since && ` منذ ${fmtDateTime(day.current_station_since)}`}
                </span>
              )}
              {day.reason_owner_permission === 'workflow.approval_chain.update' && <span className="text-slate-500">المالك: مسؤول سلاسل الاعتماد</span>}
            </div>
            {day.reason === 'no_chain' && (
              <div className="mt-1 flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px]">
                <span>على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.</span>
                {canReadApprovalChains && (
                  <Link className="font-semibold text-blue-700 underline" to={approvalChainsLinkFor({ departmentId: day.department_id, clientId: day.client_id })}>
                    إعداد سلسلة الاعتماد
                  </Link>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The latest payment run status shown beside the period's queue readiness. */
function periodKey(row: PayrollPeriodRow): string {
  return `${row.department_id}::${row.year_month}`
}

/**
 * The close routes address the period by id. PD-400 makes `accounting_period_id` NULL
 * until the department-month's first run; the RED spec's matrix fixture
 * (`p11.spec.tsx:168`) omits it and carries the id in `year_month`, so the fallback
 * keeps the fixture's row actionable. Production rows use `accounting_period_id`.
 */
function periodIdOf(row: PayrollPeriodRow): string {
  return row.accounting_period_id ?? row.year_month
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams] = useSearchParams()
  // PD-542: like A-12's `?set=`, read the notification context without rewriting the URL.
  const linkedDepartment = searchParams.get('department')
  const linkedPeriod = searchParams.get('period')
  const linkedPeriodKey = linkedDepartment && linkedPeriod
    ? `${linkedDepartment}::${linkedPeriod}`
    : null
  const linkedPeriodIsValid = /^\d{4}-(0[1-9]|1[0-2])$/.test(linkedPeriod ?? '')
  const [pickerWindow] = useState(() =>
    linkedPeriodIsValid && linkedPeriod
      ? { from: linkedPeriod, to: linkedPeriod }
      : payrollMonthsBack(3),
  )
  const [selected, setSelected] = useState<string | null>(null)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopenReasonCode, setReopenReasonCode] = useState('')
  const [reopenNote, setReopenNote] = useState('')
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [withdrawNote, setWithdrawNote] = useState('')
  const [overrideTarget, setOverrideTarget] = useState<{ queue_item_id: string; kind: CloseBlockerKind; halt_reason?: PayslipHaltReason | null } | null>(null)
  const [overrideReasonCode, setOverrideReasonCode] = useState('')
  const [overrideNote, setOverrideNote] = useState('')
  const [acknowledgeTarget, setAcknowledgeTarget] = useState<{ id: string; personId: string; periodRef: string; delta: string } | null>(null)
  const [acknowledgeReasonCode, setAcknowledgeReasonCode] = useState('')
  const [acknowledgeNote, setAcknowledgeNote] = useState('')
  const periodsPage = usePage('periods')
  const auditPage = usePage('audit')

  const periodsQuery = usePayrollPeriods({ ...pickerWindow, page: periodsPage.page, limit: periodsPage.limit })
  const periods = periodsQuery.data?.rows ?? []
  const selectedRow = periods.find((row) => periodKey(row) === (selected ?? linkedPeriodKey)) ?? periods[0] ?? null
  const periodId = selectedRow ? periodIdOf(selectedRow) : null
  const periodRef = selectedRow?.year_month ?? null
  const departmentId = selectedRow?.department_id

  const classificationCoverageQuery = useClassificationCoverage(departmentId, periodRef ?? undefined)
  const classificationRequestsQuery = useClassificationRequests(
    { department: departmentId, period: periodRef ?? undefined },
    { enabled: !!departmentId && !!periodRef },
  )
  const refreshClassification = useCallback(
    () => Promise.all([classificationCoverageQuery.refetch(), classificationRequestsQuery.refetch()]),
    [classificationCoverageQuery.refetch, classificationRequestsQuery.refetch],
  )
  const classificationCoverage = classificationCoverageQuery.data?.coverage
  const classificationGaps = classificationCoverageQuery.data?.gaps ?? []
  const haltedClassificationGaps = classificationGaps.filter((gap) => gap.halt !== null)
  const haltSummary = [...new Set(haltedClassificationGaps.map((gap) => classificationHaltLabel(gap.halt)).filter((label): label is string => label !== null))]
  const latestClassificationRequests = [...(classificationRequestsQuery.data?.rows ?? [])]
    .toSorted((a, b) => Date.parse(b.requested_at) - Date.parse(a.requested_at))
    .slice(0, 5)
  const classificationReadForbidden = classificationCoverageQuery.error?.status === 403
    || classificationRequestsQuery.error?.status === 403

  const runsQuery = usePayrollRuns({ period: periodRef ?? undefined }, { enabled: !!periodRef })
  const auditQuery = useAccountingPeriodAudit(periodId, { page: auditPage.page, limit: auditPage.limit })
  // P5-FIX-17: the reopen reason is the payroll domain's RC-P02 «إعادة فتح شهر مقفل» (no
  // `period` domain is seeded, so the list was empty and the reopen unreachable).
  // P6-FIX-08: the close OVERRIDE reason is its own domain — `reason_code(domain = 'close')`
  // (spec §3) is seeded by `db/seed/p6/reason-codes.ts`; the PD-190 workaround that reused
  // this payroll read for the override modal is gone.
  const reopenReasonCodesQuery = useReasonCodes('payroll')
  const overrideReasonCodesQuery = useReasonCodes('close')

  // P6-T15 — the session's own role vs. the governing close_policy (spec §1.3, PD-455,
  // PD-471). `GET /roles` resolves the session's role CODES (`MeResponse.roles`, PD-29)
  // to the policy's role IDS — the same catalogue A-18 already reads.
  const meQuery = useSessionMe()
  const rolesQuery = useRoles()
  const policiesQuery = useClosePolicies(departmentId, { enabled: !!departmentId })
  const blockersQuery = useCloseBlockers(periodId, departmentId)
  const transmittedDifferencesQuery = usePayrollTransmittedDifferences()
  const acknowledgeDifference = useAcknowledgeTransmittedDifference()
  const overrideBlocker = useOverrideBlocker(periodId)

  const me = meQuery.data
  const roleIdByCode = new Map((rolesQuery.data?.rows ?? []).map((role) => [role.code, role.id] as const))
  const myRoleIds = new Set(
    (me?.roles ?? []).map((code) => roleIdByCode.get(code)).filter((id): id is string => !!id),
  )
  const policies = policiesQuery.data?.rows ?? []
  const policy =
    policies.find((p) => p.department_id === departmentId) ?? policies.find((p) => p.department_id === null) ?? null
  // A role match we cannot yet PROVE (session/roles/policy still loading or errored, or
  // no policy configured for the department) never disables either button — PD-471's
  // "a department with no configured close_policy row keeps the matrix's own split", and
  // the same fail-open reading for a read that has not settled (§5.5.9: an alert, never
  // a lock, extends to "we don't know yet" too).
  const roleKnown = meQuery.isSuccess && rolesQuery.isSuccess && policiesQuery.isSuccess && policy !== null
  const proposeDisabledByRole = roleKnown && policy !== null && !myRoleIds.has(policy.proposer_role_id)
  const approveDisabledByRole = roleKnown && policy !== null && !myRoleIds.has(policy.approver_role_id)
  const canOverride = (me?.permissions ?? []).includes('payroll.period.override_blocker')
  const canAcknowledgeDifference = (me?.permissions ?? []).includes('payroll.settlement.settle')
  const canReadApprovalChains = (me?.permissions ?? []).includes('workflow.approval_chain.read')

  const targetDay = policy?.target_day_of_month ?? selectedRow?.target_day ?? null
  const closeBlockerItems = blockersQuery.data?.items ?? []
  const closeWorkflow = blockersQuery.data?.workflow ?? null
  const currentDifferenceRunIds = new Set([
    ...(closeWorkflow?.latest_payment_run_id ? [closeWorkflow.latest_payment_run_id] : []),
    ...(closeWorkflow?.transmitted_difference_run_ids ?? []),
  ])
  const currentRunDifferences = (transmittedDifferencesQuery.data?.rows ?? []).filter((row) =>
    currentDifferenceRunIds.has(row.new_payroll_run_id)
      && row.period_ref === selectedRow?.year_month,
  )
  const openTransmittedDifferences = currentRunDifferences.filter((row) => row.status === 'open')
  const closePrerequisitesReady = closeWorkflow?.ready === true && closeBlockerItems.length === 0
  const approvalBlocker = closeBlockerItems.find((item) => item.kind === 'unapproved_days')
  const noChainDays = approvalBlocker?.days?.filter((day) => day.reason === 'no_chain') ?? []
  const noChainDayCount = approvalBlocker?.reason_counts?.no_chain ?? noChainDays.length
  const noChainSummaryDays = noChainDays.slice(0, 3)
  // PD-689…691: this is a frozen run version plus completed settlement/disbursement, not
  // a month-close side effect. The server rechecks this workflow before both close steps.
  const paymentRunStatus = closeWorkflow?.latest_payment_run_status ?? null
  const paymentRunReady = paymentRunStatus === 'frozen' && closeWorkflow?.state !== 'input_changed_after_freeze'
  const allowanceStale = closeWorkflow?.state === 'allowance_stale'

  const propose = useProposeClosePeriod()
  const approve = useApproveClosePeriod()
  const reopen = useReopenPeriod()
  const withdraw = useWithdrawClosePeriod()
  const withdrawNoteTrimmed = withdrawNote.trim()
  // The proposer withdraws or the approver sends it back — either close permission (E2E-009).
  const canWithdraw = (me?.permissions ?? []).some((code) =>
    code === 'payroll.period.propose_close' || code === 'payroll.period.approve_close')

  const reopenReasonCodes = reopenReasonCodesQuery.data?.rows ?? []
  const overrideReasonCodes = overrideReasonCodesQuery.data?.rows ?? []
  const acknowledgementReasonCodes = reopenReasonCodes
  const overrideNoteTrimmed = overrideNote.trim()
  const overrideReady = overrideReasonCode !== '' || overrideNoteTrimmed.length >= 3
  const auditRows = auditQuery.data?.rows ?? []
  const paymentRun = closeWorkflow?.latest_payment_run_id
    ? (runsQuery.data?.rows ?? []).find((run) => run.id === closeWorkflow.latest_payment_run_id) ?? null
    : null
  const paymentRunPeriod = paymentRun?.year_month
    ?? (paymentRun?.period_start
      ? `${fmtDate(paymentRun.period_start)}–${paymentRun.period_end ? fmtDate(paymentRun.period_end) : 'مفتوحة'}`
      : 'الفترة المحددة')

  const status: AccountingPeriodStatus = selectedRow?.status ?? 'open'
  const blocked = propose.error?.code === 'BlockingItems'
  const blockingItems = ((propose.error?.details.items ?? []) as PayrollBlockingItems)
  const sameActor = approve.error?.code === 'SameActor'

  function submitPropose() {
    if (!periodId) return
    propose.mutate({ id: periodId, body: { reason_code_id: null, note: null } })
  }

  function submitApprove() {
    if (!periodId) return
    approve.mutate({ id: periodId, body: { reason_code_id: null, note: null } })
  }

  function submitOverride() {
    if (!periodId || !overrideTarget || !overrideReady) return
    overrideBlocker.mutate(
      {
        queue_item_id: overrideTarget.queue_item_id,
        reason_code_id: overrideReasonCode || null,
        note: overrideNoteTrimmed === '' ? null : overrideNoteTrimmed,
      },
      { onSuccess: () => { setOverrideTarget(null); setOverrideReasonCode(''); setOverrideNote('') } },
    )
  }

  function submitWithdraw() {
    if (!periodId || withdrawNoteTrimmed.length < 3) return
    withdraw.mutate(
      { id: periodId, body: { reason_code_id: null, note: withdrawNoteTrimmed } },
      { onSuccess: () => { setWithdrawOpen(false); setWithdrawNote('') } },
    )
  }

  function submitReopen() {
    if (!periodId || !reopenReasonCode) return
    reopen.mutate(
      {
        id: periodId,
        body: { reason_code_id: reopenReasonCode, note: reopenNote.trim() === '' ? null : reopenNote.trim() },
      },
      { onSuccess: () => { setReopenOpen(false); setReopenReasonCode(''); setReopenNote('') } },
    )
  }

  function submitDifferenceAcknowledgement() {
    if (!acknowledgeTarget || !acknowledgeReasonCode || acknowledgeNote.trim().length < 3) return
    acknowledgeDifference.mutate(
      {
        id: acknowledgeTarget.id,
        body: { reason_code_id: acknowledgeReasonCode, note: acknowledgeNote.trim() },
      },
      {
        onSuccess: () => {
          setAcknowledgeTarget(null)
          setAcknowledgeReasonCode('')
          setAcknowledgeNote('')
        },
      },
    )
  }

  const classificationReadinessHref = departmentId && periodRef
    ? `/payroll/close?department=${encodeURIComponent(departmentId)}&period=${encodeURIComponent(periodRef)}`
    : '/payroll/close'
  const blockerHref = (kind: CloseBlockerKind) => kind === 'classification_missing'
    ? classificationReadinessHref
    : kind === 'unapproved_days'
      ? '/attendance/monthly-grid'
      : `/attendance/queues?kind=${encodeURIComponent(kind)}`
  const blockerLinkLabel = (kind: CloseBlockerKind) => kind === 'classification_missing'
    ? 'افتح جاهزية التصنيف'
    : kind === 'unapproved_days'
      ? 'افتح شبكة الدوام'
      : 'حل في T-7'

  const blockingCols: Col<PayrollBlockingItems[number]>[] = [
    { key: 'kind', header: 'نوع الطابور', render: (item) => <span className="font-bold text-slate-800">{blockerLabel(item)}</span> },
    { key: 'owner', header: 'المالك (الدور)', render: (item) => <span>{item.owner_role_name_ar ?? '—'}</span> },
    { key: 'queue', header: 'بند الطابور', render: (item) => <span className="text-[10px] text-slate-500">{item.subject ?? '—'}</span> },
    {
      key: 'resolve',
      header: 'الحل',
      align: 'center',
      render: (item) => item.halt_reason ? (
        <Link data-testid={TESTIDS.p11.blockerRunLink} to="/payroll/run" className="text-[10px] font-bold text-blue-700 underline">عالج السبب ثم أعد تشغيل الرواتب</Link>
      ) : (
        <a
          data-testid={TESTIDS.p11.blockerLink}
          href={item.kind === 'classification_missing' || item.kind === 'unapproved_days'
            ? blockerHref(item.kind)
            : `${blockerHref(item.kind)}&queue_item_id=${encodeURIComponent(item.queue_item_id)}`}
          className="text-[10px] font-bold text-blue-700 underline"
        >
          {blockerLinkLabel(item.kind)}
        </a>
      ),
    },
  ]

  const matrixBlocking = selectedRow?.blocking ?? []

  // P5-FIX-11: the picker names every site's departments (the catalogue per site).
  const sitesQuery = useSites(undefined, OPTION_PAGE)
  const departments = useDepartmentsOfSites((sitesQuery.data?.rows ?? []).map((site) => site.id))
  // «site / department» — a department name repeats across sites (FIX-11).
  const siteName = new Map((sitesQuery.data?.rows ?? []).map((site) => [site.id, site.name_ar]))
  const departmentName = new Map([...departments.byId.values()].map((d) => [d.id, d.name_ar]))
  const departmentLabel = (departmentId: string) => {
    const department = departments.byId.get(departmentId)
    return (
      <>
        <Name byId={departmentName} id={departmentId} isPending={departments.isPending} />
        {department?.site_id && (
          <> / <Name byId={siteName} id={department.site_id} isPending={sitesQuery.isPending} /></>
        )}
      </>
    )
  }

  const periodCols: Col<PayrollPeriodRow>[] = [
    { key: 'department', header: 'القسم', render: (row) => <span className="font-semibold">{departmentName.get(row.department_id) ?? row.department_id}</span> },
    { key: 'month', header: 'الشهر', render: (row) => <Code>{row.year_month}</Code> },
    { key: 'status', header: 'الحالة', render: (row) => <Badge tone={STATE_TONE[row.status]}>{STATE_LABEL_AR[row.status]}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Lock className="w-4 h-4" />}
      toolbar={
        <Control label="القسم × الشهر">
          <ControlSelect
            data-testid={TESTIDS.p11.period}
            value={selectedRow ? periodKey(selectedRow) : ''}
            onChange={(e) => { setSelected(e.target.value); periodsPage.resetPage(); auditPage.resetPage() }}
          >
            {periods.map((row) => (
              <option key={periodKey(row)} value={periodKey(row)}>
                {departmentLabel(row.department_id)} — {row.year_month}
              </option>
            ))}
          </ControlSelect>
        </Control>
      }
      actions={<Badge data-testid={TESTIDS.p11.status} tone={STATE_TONE[status]} dot>{STATE_LABEL_AR[status]}</Badge>}
    >
      <Modal
        data-testid={TESTIDS.p11.reopenDialog}
        open={reopenOpen}
        onClose={() => setReopenOpen(false)}
        title="إعادة فتح قسم مقفل"
        icon={<LockOpen className="w-4 h-4" />}
        refId="RC-09 · §2.17"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setReopenOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p11.confirmReopen} variant="danger" disabled={!reopenReasonCode || reopen.isPending} onClick={submitReopen}>تأكيد إعادة الفتح</Button>
          </>
        }
      >
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="ما الذي تُبطله إعادة الفتح">
          تُبطَل نسخة الصرف المعتمدة لهذا القسم، ويعود إلى حالة «معاد فتحه»، وتُستبدَل تسويات الشهر، ويُشترط اقتراح واعتماد إقفال جديدَين قبل أي صرف.
        </Callout>
        <Field label="سبب إعادة الفتح" required hint="رمز سبب من القاموس المغلق (FR-WFL-5) — إلزامي.">
          <Select data-testid={TESTIDS.p11.reopenReason} value={reopenReasonCode} onChange={(e) => setReopenReasonCode(e.target.value)}>
            {reopenReasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة (اختياري)">
          <Textarea data-testid={TESTIDS.p11.reopenNote} value={reopenNote} onChange={(e) => setReopenNote(e.target.value)} placeholder="مثال: تصحيح بأثر رجعي بموجب مذكرة عميل متأخرة" />
        </Field>
        {reopen.error && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت إعادة الفتح">{reopen.error.messageAr}</Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p11.acknowledgeDifferenceDialog}
        open={acknowledgeTarget !== null}
        onClose={() => setAcknowledgeTarget(null)}
        title="إقرار فرق تحويل سابق"
        icon={<AlertTriangle className="w-4 h-4" />}
        refId="PD-374 · G-19"
        footer={(
          <>
            <Button data-testid={TESTIDS.dialog.cancel} onClick={() => setAcknowledgeTarget(null)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.p11.acknowledgeDifferenceSubmit}
              variant="primary"
              disabled={!acknowledgeReasonCode || acknowledgeNote.trim().length < 3 || acknowledgeDifference.isPending}
              onClick={submitDifferenceAcknowledgement}
            >إقرار الفرق</Button>
          </>
        )}
      >
        <Callout tone="amber" title="التحويل السابق يبقى كما أُرسل">
          يظهر فرق {acknowledgeTarget?.delta ?? '—'} كفروقات معلّقة للمعالجة في فترة مفتوحة لاحقة. اختر سبباً واكتب ملاحظة للتدقيق.
        </Callout>
        <Field label="سبب الإقرار" required>
          <Select
            data-testid={TESTIDS.p11.acknowledgeDifferenceReason}
            value={acknowledgeReasonCode}
            onChange={(event) => setAcknowledgeReasonCode(event.target.value)}
          >
            {acknowledgementReasonCodes.map((reason) => (
              <option key={reason.id} value={reason.id}>{reason.name_ar}</option>
            ))}
          </Select>
        </Field>
        <Field label="ملاحظة الإقرار" required hint="تُحفظ مع سجل الفرق ويجب ألا تقل عن 3 أحرف.">
          <Textarea
            data-testid={TESTIDS.p11.acknowledgeDifferenceNote}
            value={acknowledgeNote}
            onChange={(event) => setAcknowledgeNote(event.target.value)}
            placeholder="سبب الإقرار وكيفية متابعة الفرق…"
          />
        </Field>
        {acknowledgeDifference.isError && (
          <Callout tone="red" title="تعذّر إقرار الفرق">{acknowledgeDifference.error.messageAr}</Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p11.withdrawDialog}
        open={withdrawOpen}
        onClose={() => setWithdrawOpen(false)}
        title="سحب اقتراح الإقفال"
        icon={<Undo2 className="w-4 h-4" />}
        refId="E2E-009"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setWithdrawOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p11.confirmWithdraw} variant="danger" disabled={withdrawNoteTrimmed.length < 3 || withdraw.isPending} onClick={submitWithdraw}>تأكيد السحب</Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="ما الذي يفعله السحب">
          يعود القسم إلى حالة «{STATE_LABEL_AR.open}» (أو «{STATE_LABEL_AR.reopened}» إن كان قد أعيد فتحه)، فيمكن تشغيل الرواتب من جديد ثم اقتراح الإقفال مرة أخرى.
        </Callout>
        <Field label="سبب السحب" required hint="إلزامي — يُحفظ في سجل التدقيق.">
          <Textarea data-testid={TESTIDS.p11.withdrawReason} value={withdrawNote} onChange={(e) => setWithdrawNote(e.target.value)} placeholder="مثال: إعادة تشغيل الرواتب بعد تسجيل أجر الضمان المسجَّل" />
        </Field>
        {withdraw.error && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر سحب الاقتراح">{withdraw.error.messageAr}</Callout>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.p11.overrideDialog}
        open={!!overrideTarget}
        onClose={() => setOverrideTarget(null)}
        title={overrideTarget ? `تجاوز بند حاجب — ${blockerLabel(overrideTarget)}` : 'تجاوز بند حاجب'}
        icon={<LockOpen className="w-4 h-4" />}
        refId="PD-460 · §2.6"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setOverrideTarget(null)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.p11.confirmOverride}
              variant="danger"
              disabled={overrideBlocker.isPending || !overrideReady}
              title={!overrideReady ? 'اختر سبباً أو اكتب ملاحظة لا تقل عن ثلاثة أحرف بعد المسح' : undefined}
              onClick={submitOverride}
            >
              تأكيد التجاوز
            </Button>
          </>
        }
      >
        <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تجاوز بند حاجب للإقفال">
          يُسجَّل التجاوز على الفترة ويُستبعَد هذا البند من قائمة الحجب — يشترط سبباً أو ملاحظة (BR-16، PD-460).
        </Callout>
        <Field label="سبب التجاوز" hint="من قاموس أسباب الرواتب — يشترط سبباً أو ملاحظة.">
          <Select data-testid={TESTIDS.p11.overrideReason} aria-label="سبب التجاوز" value={overrideReasonCode} onChange={(e) => setOverrideReasonCode(e.target.value)}>
            <option value="">— بلا سبب —</option>
            {overrideReasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة" hint="إلزامية إن لم يُختر سبب — ثلاثة أحرف على الأقل بعد المسح.">
          <Textarea data-testid={TESTIDS.p11.overrideNote} aria-label="ملاحظة التجاوز" value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} placeholder="وضّح سبب التجاوز" />
        </Field>
        {overrideBlocker.error && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر التجاوز">{overrideBlocker.error.messageAr}</Callout>
        )}
      </Modal>

      {noChainDayCount > 0 && (
        <Callout
          data-testid={TESTIDS.p11.noChainSummary}
          tone="amber"
          className="shrink-0"
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
          title="أيام محجوبة: بلا سلسلة اعتماد سارية"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div>
                <Num value={noChainDayCount} kind="int" bold /> {noChainDayCount === 1 ? 'يوم' : 'أيام'}
                {noChainSummaryDays.length > 0 && ' — '}
                {noChainSummaryDays.map((day, index) => (
                  <span key={day.attendance_record_id}>
                    {index > 0 && '، '}
                    {day.client_name_ar ?? 'عميل غير محدد'} / {day.department_name_ar ?? 'بلا قسم'}: {fmtDate(day.entry_date)}
                  </span>
                ))}
                {noChainDayCount > noChainSummaryDays.length && (
                  <span>، و<Num value={noChainDayCount - noChainSummaryDays.length} kind="int" /> أيام أخرى</span>
                )}
              </div>
              <div>على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.</div>
              {canReadApprovalChains && (
                <Link className="font-bold text-blue-700 underline" to="/admin/approval-chains">
                  إعداد سلسلة الاعتماد
                </Link>
              )}
            </div>
            <Button
              variant="secondary"
              onClick={() => document.getElementById(TESTIDS.p11.unapprovedDays)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              عرض التفاصيل
            </Button>
          </div>
        </Callout>
      )}

      {!selectedRow && (
        <Card className="shrink-0" refId="§5.5.9">
          <EmptyState icon={<Lock className="w-5 h-5" />} title="لا فترات قسم × شهر في النطاق" hint="تُقرأ المصفوفة من GET /payroll/periods." />
        </Card>
      )}

      <Card
        className="shrink-0"
        title="فترات الإقفال"
        icon={<Archive className="w-3.5 h-3.5" />}
        refId="§5.5.9"
        bodyClass="p-0"
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={periodsQuery.data?.total_row_count ?? 0} label="فترة" />
            <Pager data-testid={TESTIDS.p11.periodsPager} page={periodsPage.page} limit={periodsPage.limit} totalRowCount={periodsQuery.data?.total_row_count ?? 0} onPage={periodsPage.setPage} />
          </div>
        )}
      >
        <DataTable rowTestId={TESTIDS.p11.row}
          cols={periodCols}
          rows={periods}
          rowKey={(row) => periodKey(row)}
          onRowClick={(row) => setSelected(periodKey(row))}
          selectedKey={selected ?? undefined}
          totals={periodsQuery.data?.totals}
          totalRowCount={periodsQuery.data?.total_row_count}
          empty={periodsQuery.isPending ? 'جارٍ التحميل…' : 'لا فترات في النطاق'}
        />
      </Card>

      {selectedRow && (
        <>
          {status === 'closed' ? (
            <div className="bg-slate-800 text-white rounded border border-slate-700 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
              <span className="flex items-center gap-2 text-xs font-bold">
                <Lock className="w-4 h-4" /> {selectedRow.year_month} — {departmentLabel(selectedRow.department_id)} — مقفل. لا تعديل مباشر — أي تصحيح يمر عبر فروقات أو إعادة فتح مسبَّبة.
              </span>
              <Badge tone="slate">مقفل</Badge>
            </div>
          ) : (
            <Callout
              tone={status === 'proposed' ? 'amber' : 'blue'}
              icon={<ShieldAlert className="w-3.5 h-3.5" />}
              title={status === 'proposed' ? 'مقترَح — بانتظار اعتماد محطة ثانية' : 'مفتوح — راجع القائمة الحاجبة قبل الاقتراح'}
            >
              الإقفال بمستوى القسم، يقترحه محاسب الرواتب ويعتمده فاعل آخر — سلسلة اعتماد من محطتين (§5.5.9). اليوم المستهدف تنبيه لا قفل تلقائي.
            </Callout>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
            <KpiCard label="حالة القسم" value={STATE_LABEL_AR[status]} tone={status === 'closed' ? 'slate' : status === 'proposed' ? 'amber' : status === 'reopened' ? 'purple' : 'red'} icon={<Lock className="w-4 h-4" />} />
            <KpiCard label="بنود حاجبة معلَنة" value={<Num value={matrixBlocking.reduce((sum, item) => sum + item.count, 0)} kind="int" />} tone={matrixBlocking.length ? 'amber' : 'emerald'} icon={<ListChecks className="w-4 h-4" />} context={<RowCount n={matrixBlocking.length} label="نوع حاجب" />} />
            <KpiCard label="اليوم المستهدف" value={targetDay === null ? <span className="text-slate-400 text-sm">غير محدَّد</span> : <Num value={targetDay} kind="int" />} tone="blue" icon={<Archive className="w-4 h-4" />} context="تنبيه لا قفل — close_policy (§5.5.9)" />
            <KpiCard label="التأخير عن اليوم المستهدف" value={<Num value={selectedRow.days_late} kind="int" />} tone={selectedRow.days_late > 0 ? 'red' : 'emerald'} icon={<AlertTriangle className="w-4 h-4" />} context={selectedRow.alert ? 'تنبيه مُعلَن (§5.5.9)' : 'لا تنبيه'} />
          </div>

          <Card className="shrink-0" title="قائمة التحقق قبل الاقتراح" icon={<ShieldAlert className="w-3.5 h-3.5" />} refId="§5.6" bodyClass="p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] border-b border-slate-100 pb-1.5">
              {blockersQuery.isSuccess ? (
                // E2E-008: the gate's own list (`collectBlockers`) — halted slips included,
                // overridden items excluded — not the matrix's queue-item count.
                <span className="flex items-center gap-1.5">
                  {closeBlockerItems.length === 0 ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
                  البنود الحاجبة للإقفال — <Num value={closeBlockerItems.length} kind="int" bold tone={closeBlockerItems.length ? 'bad' : 'good'} /> بند
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  {matrixBlocking.length === 0 ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
                  بنود الطوابير الحاجبة للإقفال — <Num value={matrixBlocking.length} kind="int" bold tone={matrixBlocking.length ? 'bad' : 'good'} /> نوع معلَن
                </span>
              )}
              <RefTag>A-19</RefTag>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] border-b border-slate-100 pb-1.5" data-testid={TESTIDS.p11.paymentRunReadiness}>
              <span className="flex items-center gap-1.5">
                {paymentRunReady ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
                {paymentRunReady
                  ? 'أحدث نسخة دفع مجمّدة — التسوية والصرف يسبقان إقفال الشهر'
                  : closeWorkflow?.state === 'input_changed_after_freeze'
                    ? <>تغيّرت بيانات الرواتب بعد التجميد — {status === 'proposed' ? 'اسحب اقتراح الإقفال أولاً، ثم ' : ''}أعد احتساب نسخة دفع جديدة وجمّدها من <Link data-testid={TESTIDS.p11.allowanceStalePaymentReadiness} className="font-bold underline" to="/payroll/run">تشغيل الرواتب</Link></>
                    : allowanceStale
                      ? <>{closeWorkflow.input_change_kind === 'leave_correction' ? 'صُحّحت إجازة معتمدة' : 'تغيّرت بيانات البدلات'} بعد آخر احتساب — <Link data-testid={TESTIDS.p11.allowanceStalePaymentReadiness} className="font-bold underline" to="/payroll/run">أعد احتساب الرواتب</Link></>
                  : paymentRunStatus === null
                    ? 'لا توجد نسخة دفع لهذه الفترة — شغّل الرواتب ثم جمّد نسختها النهائية'
                    : `أحدث نسخة دفع غير مجمّدة (${PAYROLL_RUN_STATUS_LABEL_AR[paymentRunStatus]}) — جمّدها قبل اعتماد التسوية`}
              </span>
              <RefTag>§2.17</RefTag>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] border-b border-slate-100 pb-1.5">
              <span className="flex items-center gap-1.5">
                {selectedRow.days_late <= 0 ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
                التأخير عن اليوم المستهدف — <Num value={selectedRow.days_late} kind="int" bold tone={selectedRow.days_late > 0 ? 'bad' : 'good'} /> يوم
              </span>
              <RefTag>§5.5.9</RefTag>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> سلسلة الاعتماد من محطتين — المُعتمِد فاعل آخر
              </span>
              <RefTag>§7.3 · INV-14</RefTag>
            </div>
            <div className="mt-1.5 border-t border-slate-200 pt-2 space-y-2" data-testid={TESTIDS.p11.classificationReadiness}>
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-slate-800">
                <span>جاهزية التصنيف</span>
                <Code>{periodRef ?? '—'}</Code>
              </div>
              {classificationReadForbidden ? (
                <Callout tone="slate" title="تفاصيل التصنيف">
                  لا تملك صلاحية عرض تفاصيل التصنيف.
                </Callout>
              ) : classificationCoverageQuery.isPending ? (
                <div className="text-[11px] text-slate-500">جارٍ تحميل جاهزية التصنيف…</div>
              ) : classificationCoverageQuery.error ? (
                <Callout tone="red" title="تعذّرت قراءة جاهزية التصنيف">
                  {classificationCoverageQuery.error.messageAr || classificationCoverageQuery.error.messageEn}
                </Callout>
              ) : classificationCoverage ? (
                <div className="space-y-2">
                  <ClassificationCoverageCallout
                    testIds={{ rerun: TESTIDS.p11.classificationRerun, coverage: TESTIDS.p11.classificationCoverage, action: TESTIDS.p11.classificationAction }}
                    coverage={classificationCoverage}
                    period={periodRef ?? ''}
                    targets={departmentId ? [{ scope: 'department', ref: departmentId }] : []}
                    onRefresh={refreshClassification}
                  />
                  {classificationCoverage.status === 'complete' && (
                    <div className="flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-[11px] font-bold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" /> التصنيف محدَّث
                    </div>
                  )}
                  {classificationCoverage.status === 'empty' && (
                    <div className="text-[11px] text-slate-500">لا سجلات دوام في هذا الشهر لهذا القسم.</div>
                  )}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-600">
                    <span>سجلات <Num value={classificationCoverage.records} kind="int" /></span>
                    <span>مصنَّفة <Num value={classificationCoverage.classified} kind="int" tone="good" /></span>
                    <span>ناقصة <Num value={classificationCoverage.missing} kind="int" tone={classificationCoverage.missing ? 'bad' : 'muted'} /></span>
                    <span>قديمة <Num value={classificationCoverage.stale} kind="int" tone={classificationCoverage.stale ? 'bad' : 'muted'} /></span>
                    <span>متوقفة <Num value={classificationCoverage.halted} kind="int" tone={classificationCoverage.halted ? 'bad' : 'muted'} /></span>
                  </div>
                  {classificationCoverage.halted > 0 && (
                    <div className="text-[10px] text-slate-600">
                      أسباب التوقف: <Num value={classificationCoverage.halted} kind="int" /> يوم
                      {haltSummary.length > 0 ? ` — ${haltSummary.join('، ')}` : ' — تفاصيل السبب غير متاحة'}.
                    </div>
                  )}
                  <div className="text-[10px] text-slate-500">
                    آخر تشغيل: {classificationCoverage.last_run_at ? <Code>{fmtDateTime(classificationCoverage.last_run_at)}</Code> : 'لا يوجد'}
                  </div>
                  <div className="border-t border-slate-100 pt-1.5 space-y-1">
                    <div className="text-[10px] font-bold text-slate-700">أحدث طلبات التصنيف</div>
                    {classificationRequestsQuery.isPending ? (
                      <div className="text-[10px] text-slate-500">جارٍ تحميل الطلبات…</div>
                    ) : classificationRequestsQuery.error ? (
                      <div className="text-[10px] text-red-600">
                        {classificationRequestsQuery.error.messageAr || classificationRequestsQuery.error.messageEn}
                      </div>
                    ) : latestClassificationRequests.length === 0 ? (
                      <div className="text-[10px] text-slate-500">لا طلبات تصنيف لهذا القسم والشهر.</div>
                    ) : (
                      latestClassificationRequests.map((request) => (
                        <div key={request.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
                          <Badge tone={CLASSIFICATION_REQUEST_TONE[request.status]}>{CLASSIFICATION_REQUEST_LABEL_AR[request.status]}</Badge>
                          <Code>{fmtDateTime(request.finished_at ?? request.started_at ?? request.requested_at)}</Code>
                          {(request.last_error || request.last_error_code) && (
                            <span className="text-red-600">{request.last_error || request.last_error_code}</span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </Card>

          <Card
            className="shrink-0"
            title="عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها"
            icon={<History className="w-3.5 h-3.5" />}
            refId="A-19"
            bodyClass="p-0"
            footer={
              blocked ? <RowCount n={blockingItems.length} label="بند حاجب من الخادم" /> : matrixBlocking.length ? <RowCount n={matrixBlocking.length} label="نوع حاجب معلَن" /> : undefined
            }
          >
            {blocked ? (
              <DataTable rowTestId={TESTIDS.p11.row} cols={blockingCols} rows={blockingItems} rowKey={(item) => item.queue_item_id} countLabel="بند حاجب" />
            ) : matrixBlocking.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {matrixBlocking.map((item) => (
                  <div key={`${item.kind}-${item.owner_role}`} data-testid={TESTIDS.p11.row} data-row-key={`${item.kind}:${item.owner_role}`} className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-2">
                      <span className="font-bold text-slate-800">{QUEUE_KIND_AR[item.kind]}</span>
                      <span className="text-slate-500">— المالك: {item.owner_role_name_ar ?? '—'}</span>
                      <span className="text-slate-500">— {item.subject ?? '—'}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Num value={item.count} kind="int" tone={item.count ? 'bad' : 'good'} bold />
                      <a data-testid={TESTIDS.p11.blockerLink} href={blockerHref(item.kind)} className="text-[10px] font-bold text-blue-700 underline">{blockerLinkLabel(item.kind)}</a>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 flex items-center gap-2 text-[11px] text-emerald-700"><CheckCircle2 className="w-4 h-4" /> لا عناصر حاجبة معلَنة لهذا القسم.</div>
            )}
            {propose.error && !blocked && (
              <Callout data-testid={TESTIDS.p11.error} tone="red" className="m-2" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر اقتراح الإقفال">{propose.error.messageAr}</Callout>
            )}
          </Card>

          <Card
            className="shrink-0"
            title="عناصر الطابور الحاجبة — من القراءة المخصّصة (بلا حاجة إلى 409)"
            icon={<ListChecks className="w-3.5 h-3.5" />}
            refId="PD-458 · PD-460"
            bodyClass="p-0"
            footer={<RowCount n={closeBlockerItems.length} label="بند حاجب من GET /close-blockers" />}
          >
            {closeBlockerItems.length === 0 ? (
              <div className="p-4 flex items-center gap-2 text-[11px] text-emerald-700">
                <CheckCircle2 className="w-4 h-4" /> لا عناصر حاجبة من قراءة GET …/close-blockers.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {closeBlockerItems.map((item) => (
                  <div key={item.queue_item_id}>
                  <div className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-2">
                      <span className="font-bold text-slate-800">{blockerLabel(item)}</span>
                      <span className="text-slate-500">— المالك: {item.owner_role_name_ar ?? '—'}</span>
                      <span className="text-slate-500">— {item.subject ?? '—'}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {item.halt_reason && (
                        <Link data-testid={TESTIDS.p11.payrollRunLink} to="/payroll/run" className="text-[10px] font-bold text-blue-700 underline" title="التجاوز يُخرج البند من القائمة لكنه لا يُكمل نسخة الدفع المتوقفة">
                          عالج السبب ثم أعد تشغيل الرواتب
                        </Link>
                      )}
                      {item.kind === 'classification_missing' && (
                        <Link data-testid={TESTIDS.p11.classificationLink} to={classificationReadinessHref} className="text-[10px] font-bold text-blue-700 underline">
                          افتح جاهزية التصنيف
                        </Link>
                      )}
                      {item.kind === 'unapproved_days' ? (
                        <Link data-testid={TESTIDS.p11.blockerLink} to={blockerHref(item.kind)} className="text-[10px] font-bold text-blue-700 underline">
                          {blockerLinkLabel(item.kind)}
                        </Link>
                      ) : (
                        <>
                          {!canOverride && <Badge tone="slate" dot><Lock className="w-2.5 h-2.5" />مقفل</Badge>}
                          <Button
                            data-testid={TESTIDS.p11.override}
                            data-row-key={item.queue_item_id}
                            variant="secondary"
                            icon={<LockOpen className="w-3 h-3" />}
                            disabled={!canOverride}
                            onClick={() => setOverrideTarget({ queue_item_id: item.queue_item_id, kind: item.kind, halt_reason: item.halt_reason })}
                          >
                            تجاوز
                          </Button>
                        </>
                      )}
                    </span>
                  </div>
                  {item.kind === 'unapproved_days' && (
                    <UnapprovedDaysList
                      count={item.day_count ?? item.days?.length ?? 0}
                      days={item.days ?? []}
                      reasonCounts={item.reason_counts}
                      reasonOwners={item.reason_owners}
                      reasonPermissions={item.reason_permissions}
                      canReadApprovalChains={canReadApprovalChains}
                    />
                  )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <Button data-testid={TESTIDS.p11.propose} variant="primary" icon={<Send className="w-3.5 h-3.5" />} disabled={!periodId || status === 'closed' || !closePrerequisitesReady || propose.isPending || proposeDisabledByRole} onClick={submitPropose}>اقتراح الإقفال</Button>
            <Button data-testid={TESTIDS.p11.approve} variant="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />} disabled={!periodId || status === 'closed' || !closePrerequisitesReady || approve.isPending || approveDisabledByRole} onClick={submitApprove}>اعتماد الإقفال</Button>
            {status === 'proposed' && (
              <Button data-testid={TESTIDS.p11.withdraw} variant="secondary" icon={<Undo2 className="w-3.5 h-3.5" />} disabled={!periodId || !canWithdraw} onClick={() => setWithdrawOpen(true)}>سحب الاقتراح</Button>
            )}
            <Button data-testid={TESTIDS.p11.reopen} variant="danger" icon={<LockOpen className="w-3.5 h-3.5" />} disabled={!periodId} onClick={() => setReopenOpen(true)}>إعادة الفتح</Button>
          </div>

          <Callout
            data-testid={TESTIDS.p11.workflowGate}
            tone={closePrerequisitesReady ? 'emerald' : 'amber'}
            className="shrink-0"
            icon={closePrerequisitesReady ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
            title={closePrerequisitesReady ? 'اكتملت خطوات الصرف — يمكن إقفال الشهر' : 'الإقفال ينتظر اكتمال الصرف'}
          >
            {!closeWorkflow ? 'جارٍ قراءة الجاهزية أو تعذّر تحميلها؛ سيبقى الاقتراح والاعتماد معطّلين حتى تصل قراءة مؤكدة.' : closeWorkflow.state === 'allowance_stale' ? (
              <span data-testid={TESTIDS.p11.allowanceStale}>{closeWorkflow.input_change_kind === 'leave_correction' ? 'صُحّحت إجازة معتمدة بعد آخر احتساب.' : 'تغيّرت بيانات البدلات بعد آخر احتساب.'} أعد احتساب الرواتب في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> ثم أعد مراجعة جاهزية الإقفال.</span>
            ) : closeWorkflow.state === 'input_changed_after_freeze' ? (
              <>تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع. {status === 'proposed' ? 'اسحب اقتراح الإقفال أولاً، ثم ' : ''}أعد احتساب نسخة دفع جديدة وجمّدها من <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> قبل المتابعة.</>
            ) : closeWorkflow.state === 'transmitted_difference_pending' ? (
              <>التحويل السابق يبقى كما أُرسل. أقرّ فرق المبلغ مع السبب من شاشة إقفال الفترة، ثم عالجه كفروقات في فترة مفتوحة لاحقة.</>
            ) : closeWorkflow.state === 'missing_run' ? (
              <>ابدأ نسخة الدفع النهائية من <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> ثم جمّدها بسبب موثّق.</>
            ) : closeWorkflow.state === 'run_not_frozen' ? (
              <>جمّد أحدث نسخة دفع بسبب موثّق في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link>، ثم اعتمد التسويات في <Link className="font-semibold underline" to="/payroll/settlement-assembly">التسوية</Link>.</>
            ) : closeWorkflow.state === 'settlement_pending' ? (
              <><Num value={closeWorkflow.unsettled_slip_count} kind="int" /> قسيمة موجبة بانتظار التسوية. أكمل التسوية، ثم أنشئ ملفات الصرف في <Link className="font-semibold underline" to="/payroll/disbursement">ملفات الصرف</Link>.</>
            ) : closeWorkflow.state === 'disbursement_pending' ? (
              <><Num value={closeWorkflow.unready_instruction_count} kind="int" /> تعليمة لا يغطيها ملف صرف حالي. أكمل إنشاء الملفات في <Link className="font-semibold underline" to="/payroll/disbursement">ملفات الصرف</Link> قبل إقفال الشهر.</>
            ) : closeBlockerItems.length > 0 ? (
              <>الصرف جاهز، لكن بقيت <Num value={closeBlockerItems.length} kind="int" /> بنود حاجبة ظاهرة أدناه؛ عالجها أو استخدم مسار التجاوز المسبَّب قبل الإقفال.</>
            ) : 'الترتيب: تجميد نسخة الدفع ← التسوية ← ملفات الصرف ← إقفال الشهر.'}
          </Callout>

          {openTransmittedDifferences.length > 0 && (
            <Card className="shrink-0" title="فروقات تحويلات سابقة بانتظار الإقرار" icon={<AlertTriangle className="w-3.5 h-3.5" />} bodyClass="p-3">
              <div className="space-y-2">
                <p className="text-xs text-amber-900">يبقى التحويل السابق كما هو. أقرّ الفرق بسبب وملاحظة؛ ثم سجّله كبند فروقات في فترة مفتوحة لاحقة.</p>
                {openTransmittedDifferences.map((difference) => (
                  <div key={difference.id} data-testid={TESTIDS.p11.transmittedDifferenceRow} data-row-key={difference.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs">
                    <span>{difference.person_name_ar ?? 'عامل'} · {difference.period_ref} · السابق {difference.old_net} · الجديد {difference.new_net} · الفرق {difference.signed_delta}</span>
                    {canAcknowledgeDifference ? (
                      <Button
                        data-testid={TESTIDS.p11.acknowledgeDifference(difference.id)}
                        variant="secondary"
                        onClick={() => {
                          setAcknowledgeReasonCode('')
                          setAcknowledgeNote('')
                          acknowledgeDifference.reset()
                          setAcknowledgeTarget({ id: difference.id, personId: difference.person_id, periodRef: difference.period_ref, delta: difference.signed_delta })
                        }}
                      >إقرار الفرق</Button>
                    ) : <span>لا تملك صلاحية إقرار الفرق.</span>}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {sameActor && (
            <Callout tone="red" className="shrink-0" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="مرفوض — فصل الصلاحيات (§7.3)">
              {approve.error?.messageAr}
            </Callout>
          )}
          {approve.error && !sameActor && (
            <Callout tone="red" className="shrink-0" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر اعتماد الإقفال">{approve.error.messageAr}</Callout>
          )}

          <Card className="shrink-0" title="نسخة الدفع المحددة قبل الإقفال" icon={<Archive className="w-3.5 h-3.5" />} refId="PD-689 · §2.17" bodyClass="p-3">
            {paymentRun ? (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
                <div><div className="micro">نسخة الدفع المختارة</div><span className="text-xs font-bold">{paymentRunPeriod} · {PAYROLL_RUN_STATUS_LABEL_AR[paymentRun.status]}</span></div>
                <div><div className="micro">نوع النسخة</div><span className="text-xs font-bold">{PAYROLL_VERSION_KIND_AR[paymentRun.version_kind]}</span></div>
                <div><div className="micro">التسلسل</div><Num value={paymentRun.sequence} kind="int" bold className="text-sm" /></div>
                <div><div className="micro">إصدار مجموعة القواعد</div><Num value={paymentRun.rule_set_version} kind="int" bold className="text-sm" /></div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">{paymentRunStatus === 'frozen' ? 'النسخة مجمّدة قبل الإقفال؛ الشهر يبقى مفتوحاً حتى اكتمال التسوية وملفات الصرف.' : 'لا توجد نسخة دفع نهائية مجمّدة لهذه الفترة بعد.'}</p>
            )}
            <p className="text-[10px] text-slate-500 mt-2">التجميد يقفل نسخة الدفع المختارة قبل التسوية، ولا يقفل الشهر. التصحيح يبدأ بنسخة تشغيل جديدة مع بقاء النسخة المجمّدة كما هي؛ إقفال الشهر يأتي بعد التسوية وملفات الصرف (PD-689).</p>
          </Card>

          <Card className="shrink-0" title="سجل الحالة (من سجل التدقيق)" icon={<History className="w-3.5 h-3.5" />} refId="GET /audit" bodyClass="p-3" footer={(
            <div className="flex items-center justify-between gap-3">
              <RowCount n={auditQuery.data?.total_row_count ?? 0} label="حدث تدقيق" />
              <Pager data-testid={TESTIDS.p11.auditPager} page={auditPage.page} limit={auditPage.limit} totalRowCount={auditQuery.data?.total_row_count ?? 0} onPage={auditPage.setPage} />
            </div>
          )}>
            {auditRows.length === 0 ? (
              <p className="text-[11px] text-slate-500">لا أحداث تدقيق لهذه الفترة بعد.</p>
            ) : (
              <Timeline
                items={auditRows.map((event) => ({
                  time: <Code>{event.at ? fmtDateTime(event.at) : '—'}</Code>,
                  title: <span className="font-bold">{AUDIT_ACTION_LABEL_AR[event.action]}</span>,
                  actor: event.actorId ? <span>{event.actorDisplayName ?? '—'}</span> : undefined,
                  tone: AUDIT_ACTION_TONE[event.action] ?? 'slate',
                }))}
              />
            )}
          </Card>
        </>
      )}
    </Page>
  )
}
