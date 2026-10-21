import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import {
  ReceiptText, Printer, ShieldCheck, Wallet, AlertTriangle, Building2, Users, Pencil, History, Lock,
} from 'lucide-react'
import { PAYROLL_RUN_STATUS_LABEL_AR } from '@tajwal/contracts'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { RowCount } from '../../ui/DataTable'
import { Button } from '../../ui/Button'
import { Tabs, type TabDef } from '../../ui/Tabs'
import { Modal } from '../../ui/Modal'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { MonthPicker } from '../../ui/MonthPicker'
import { useRememberedPeriod } from '../../lib/remembered-choice'
import { usePersons } from '../../api/identity'
import { useLeaveTypes } from '../../api/leave'
import {
  PAYROLL_VERSION_KIND_AR,
  useAssembledPayslip,
  usePayslip,
  usePayslipTrace,
  type AssembledPayslipVersion,
  type PayslipLineWire,
  type PayslipRow,
} from '../../api/payroll'
import { payrollTraceToDisplaySteps } from '../../api/traces'
import { OPTION_PAGE } from '../../api/query-plumbing'
import type { ScreenDef } from '../../nav/screens'
import { OverrideModal, OverrideStrip } from './P04/Overrides'
import { NegativeNetDecisionPanel } from './P04/NegativeNetDecision'
import {
  groupSlipLines,
  PAYSLIP_HALT_REASON_AR,
  PAYSLIP_LINE_TYPE_AR,
  PAYSLIP_STATUS_AR,
} from './P04/vocab'

/**
 * P-4 «قسيمة الراتب (السلب)» — WIRED (P5-T20). Reads the ASSEMBLED السلب from
 * `GET /persons/{id}/payslip?period=` (`useAssembledPayslip`, T19's
 * `./payroll.ts`), each slip's lines from `GET /payslips/{id}` and its trace from
 * `GET /payslips/{id}/trace`. The override feature (§2.18 · BR-16 · PD-425) lives
 * in `./P04/Overrides.tsx`.
 *
 * The approved page's demo modes are DELETED, not hidden (CONVENTIONS §6): the
 * held/negative/primary-sibling fixtures and the whole `src/data` slip-builder
 * layer are gone. The held/negative state now comes from the served slip's own
 * `status` / `halt_reason` through the CLOSED `PAYSLIP_HALT_REASONS` vocabulary;
 * every amount is the server's string at its own scale, rendered through `<Num>`
 * / the shared `<WhyThisNumber>` (INV-5) — the page never parses or re-prices
 * money.
 *
 * The trace steps are mapped to the shared `TraceStep` layers by
 * `payrollTraceToDisplaySteps` (`./traces.ts`); `formula` draws as أولوية and
 * `rounding` as ناتج (gate §3.3).
 */

/**
 * `WhyThisNumber.value` is typed `number`, but its `<Num>` renders an amount
 * STRING at the server's own scale (INV-5). The wire string is handed through
 * unchanged — this is a render projection, never arithmetic.
 */
const wireAmount = (amount: string): number => amount as unknown as number

function LineRow({
  line, steps, onOverride, displayOnly, locked, leaveTypeNames,
}: {
  line: PayslipLineWire
  steps: TraceStep[]
  onOverride: (line: PayslipLineWire) => void
  displayOnly?: boolean
  /** DS-59: a settled slip is closed — its lines are read-only, never an error on attempted edit. */
  locked?: boolean
  /** PD-433: `leave_pay`'s leave type, id → `name_ar`, from `GET /leave-types` (§4/A-7). */
  leaveTypeNames: Map<string, string>
}) {
  const hourTwin = line.quantity_twin && 'seconds' in line.quantity_twin ? line.quantity_twin : null
  // PD-433: only a `leave_pay` line carries a leave type (0519); while the leave-types
  // query hasn't resolved yet, or the id has no served match, the label renders alone —
  // never a placeholder that could be mistaken for a type.
  const leaveTypeName =
    line.line_type === 'leave_pay' && line.leave_type_id
      ? leaveTypeNames.get(line.leave_type_id)
      : undefined
  return (
    <div data-testid={TESTIDS.p4.row} data-row-key={line.id} className="border-b border-slate-100 last:border-0">
      <div className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-700 truncate flex items-center gap-1.5">
            {PAYSLIP_LINE_TYPE_AR[line.line_type]}
            {leaveTypeName && <span className="font-normal text-slate-500">— {leaveTypeName}</span>}
            {displayOnly && <Badge tone="slate">معلوماتي — لا تُخصم من الصافي</Badge>}
            {line.is_override && <Badge tone="amber">تجاوز</Badge>}
            {line.unpaid_days !== '0.00' && (
              <span data-testid={TESTIDS.p4.unpaidDays}>
                <Badge tone="red">{line.unpaid_days} يوم مرضي غير مدفوع · 0٪</Badge>
              </span>
            )}
          </div>
          {line.description_ar && <div className="text-[10px] text-red-700 mt-0.5">{line.description_ar}</div>}
          {(hourTwin || line.unit_rate) && (
            <div className="text-[10px] text-slate-400 mt-0.5">
              {hourTwin && (
                <>
                  عدد: <Num value={hourTwin.seconds} kind="int" className="mx-0.5" /> ثانية
                  {' · '}
                  <Num value={hourTwin.hours} className="mx-0.5" /> ساعة
                </>
              )}
              {line.unit_rate && <> · السعر: <Num value={line.unit_rate} className="mx-0.5" /></>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <WhyThisNumber value={wireAmount(line.amount)} kind="money" steps={steps} />
          <Button
            data-testid={TESTIDS.p4.override}
            variant="ghost"
            icon={<Pencil className="w-3 h-3" />}
            onClick={() => onOverride(line)}
            title={locked
              ? 'القسيمة مقفلة — لا تعديل'
              : line.line_type === 'advance_repayment'
                ? 'قسط السلفة يُسترد كاملاً أو يُرحّل إلى الشهر التالي'
                : 'تعديل يدوي / تجاوز على البند'}
            disabled={locked || line.line_type === 'advance_repayment'}
          >
            تجاوز
          </Button>
        </div>
      </div>
      <OverrideStrip line={line} locked={locked} />
    </div>
  )
}

/** E2E-016: a settled slip, or one whose run is frozen / period closed (`locked`, from the
 *  server) — a frozen close snapshot's slips stay `computed`, so status alone never locks. */
function isSlipLocked(slip: PayslipRow): boolean {
  return slip.status === 'settled' || slip.locked === true
}

function SlipCards({
  slip, lines, stepsByLine, onOverride, leaveTypeNames, readOnly = false,
}: {
  slip: PayslipRow
  /** E2E-010: an earlier run version is history — its lines take no override. */
  readOnly?: boolean
  lines: PayslipLineWire[]
  stepsByLine: Map<string, TraceStep[]>
  onOverride: (line: PayslipLineWire) => void
  /** PD-433: `leave_type_id` → `name_ar`, forwarded to every `LineRow`. */
  leaveTypeNames: Map<string, string>
}) {
  const { earn, ssEmployee, ssEmployer, advances, otherDeductions } = groupSlipLines(lines)
  const stepFor = (line: PayslipLineWire) => stepsByLine.get(line.id) ?? []
  const locked = readOnly || isSlipLocked(slip)

  return (
    <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
      <div className="lg:col-span-2 space-y-3">
        <Card
          title="بنود الاستحقاق" icon={<ReceiptText className="w-3.5 h-3.5" />} refId="FR-PAY-7" dense
          footer={
            <div className="flex items-center justify-between">
              <RowCount n={earn.length} label="بند استحقاق" />
              <span className="font-bold text-slate-700">
                إجمالي الاستحقاقات <Num value={slip.gross} kind="money" tone="total" className="mr-1" />
              </span>
            </div>
          }
        >
          {earn.length === 0
            ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا يوجد بند استحقاق لهذا الشهر</div>
            : earn.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
        </Card>

        <Card
          title="بنود الاستقطاع" icon={<ShieldCheck className="w-3.5 h-3.5" />} refId="BR-9" dense
          footer={
            <div className="flex items-center justify-between">
              <RowCount n={lines.length - earn.length} label="بند استقطاع" />
              <span className="font-bold text-slate-700">
                إجمالي الاستقطاعات <Num value={slip.deductions} kind="money" tone="bad" className="mr-1" />
              </span>
            </div>
          }
        >
          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-slate-100">
            الضمان الاجتماعي — كلتا الحصّتين
          </div>
          {ssEmployee.length === 0 && ssEmployer.length === 0 && (
            <div className="px-3 py-1.5 text-[10px] text-slate-400">لا يوجد بند ضمان اجتماعي لهذا الشهر</div>
          )}
          {ssEmployee.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
          {ssEmployer.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} displayOnly locked={locked} leaveTypeNames={leaveTypeNames} />)}
          <div className="px-3 py-2 border-b border-slate-100">
            <p className="text-[10px] text-slate-400 leading-snug">
              تُعرض الحصتان معاً لأن حصة صاحب العمل التزام مسجَّل على الشركة ولا تُخصم من صافي الموظف
              (line_type = ss_employer_display) — BR-9.
            </p>
          </div>

          {advances.length > 0 && (
            <>
              <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">
                قسط السلفة
              </div>
              {advances.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
            </>
          )}

          <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-t border-slate-100">
            الخصومات الأخرى
          </div>
          {otherDeductions.length === 0
            ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا توجد خصومات أخرى هذا الشهر</div>
            : otherDeductions.map((l) => <LineRow key={l.id} line={l} steps={stepFor(l)} onOverride={onOverride} locked={locked} leaveTypeNames={leaveTypeNames} />)}
        </Card>
      </div>

      <div className="space-y-3">
        <Card title="الصافي وباقي السلف" icon={<Wallet className="w-3.5 h-3.5" />} refId="G1" dense bodyClass="p-3 space-y-2.5">
          <div className="rounded border p-2.5 flex items-center justify-between bg-blue-50 border-blue-200">
            <span className="text-xs font-bold text-slate-700">الصافي المستحق</span>
            <Num value={slip.net} kind="money" tone="total" bold className="text-lg" />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">إجمالي الاستحقاقات</span>
            <Num value={slip.gross} kind="money" />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">إجمالي الاستقطاعات</span>
            <Num value={slip.deductions} kind="money" tone="bad" />
          </div>
          <div className="h-px bg-slate-200" />
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">حصة صاحب العمل (عرضية)</span>
            {ssEmployer[0]
              ? <Num value={ssEmployer[0].amount} kind="money" tone="muted" />
              : <Num value={0} kind="money" tone="muted" />}
          </div>
        </Card>
      </div>
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams, setSearchParams] = useSearchParams()
  /** G-12: the last month chosen here, else the business month — never a fixed seed month. */
  const [period, setPeriod] = useRememberedPeriod('tajwal.p4.period')
  const [personId, setPersonId] = useState<string | null>(() => searchParams.get('person_id'))
  const [picked, setPicked] = useState<PersonRef | null>(null)
  const [tab, setTab] = useState<string | null>(null)
  /** E2E-010: null ⇒ the current run version; otherwise an earlier one from `versions`. */
  const [runId, setRunId] = useState<string | null>(null)
  const [overrideLine, setOverrideLine] = useState<PayslipLineWire | null>(null)
  const [printOpen, setPrintOpen] = useState(false)

  useEffect(() => {
    const personFromLink = searchParams.get('person_id')
    const periodFromLink = searchParams.get('period')
    if (personFromLink) setPersonId(personFromLink)
    if (periodFromLink && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodFromLink)) setPeriod(periodFromLink)
  }, [searchParams, setPeriod])

  const personsQuery = usePersons(OPTION_PAGE)
  const persons = personsQuery.data?.rows ?? []
  const selectedPersonId = personId ?? persons[0]?.id ?? null
  const person = persons.find((p) => p.id === selectedPersonId) ?? null
  const assembledQuery = useAssembledPayslip(selectedPersonId, period, runId)
  const assembled = assembledQuery.data
  // PD-423: a person reached by server search, or the T-7 deep link, may not be in the
  // first catalogue page. The assembled response supplies the selected clerk-facing name.
  const servedPerson = assembled?.slips[0]
  const selectedRef: PersonRef | null = picked
    ?? (person ? { id: person.id, name_ar: person.name_ar, master_job_number: person.master_job_number } : null)
    ?? (servedPerson ? { id: servedPerson.person_id, name_ar: servedPerson.person_name_ar ?? '', master_job_number: servedPerson.master_job_number ?? '' } : null)
  const versions = assembled?.versions ?? []
  const shownVersion = versions.find((v) => v.run_id === assembled?.run_id) ?? null
  const viewingHistory = shownVersion !== null && !shownVersion.is_current
  const currentVersion = versions.find((v) => v.is_current) ?? null
  const chooseVersion = (next: string) => {
    setRunId(next === currentVersion?.run_id ? null : next)
    setTab(null)
  }
  const slips = assembled?.slips ?? []
  const staleDecision = slips.find((candidate) => candidate.negative_net_decision_stale)?.negative_net_decision_stale
  const staleDecisionNotice = staleDecision && assembled
    ? { ...staleDecision, current_net: assembled.summed_net }
    : null
  const primarySlipId = assembled?.primary_payslip_id ?? slips[0]?.id ?? null
  const activeId = tab ?? primarySlipId
  const assembledView = activeId === 'assembled'
  const slipId = assembledView ? primarySlipId : activeId
  const slip = slips.find((s) => s.id === slipId) ?? null
  const contractDisplay = (candidate: PayslipRow) =>
    [candidate.job_title_ar, candidate.site_name_ar, candidate.department_name_ar].filter(Boolean).join(' · ') ||
    person?.attendance_types.join(' · ') ||
    'عقد العمل'

  const payslipQuery = usePayslip(slipId)
  const traceQuery = usePayslipTrace(slipId)
  const lines = assembledView
    ? (assembled?.person_level_lines ?? [])
    : (payslipQuery.data?.lines ?? [])

  const stepsByLine = useMemo(() => {
    const map = new Map<string, TraceStep[]>()
    for (const entry of traceQuery.data?.lines ?? []) {
      map.set(entry.line_id, payrollTraceToDisplaySteps(entry.steps))
    }
    return map
  }, [traceQuery.data])

  // PD-433: a `leave_pay` line carries its leave type; `LineRow` cannot call the hook
  // itself (it renders many times per slip), so the read happens once here and the
  // id → name_ar map is handed down. Unresolved yet ⇒ an empty map ⇒ the label alone.
  const leaveTypesQuery = useLeaveTypes(OPTION_PAGE)
  const leaveTypeNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of leaveTypesQuery.data?.rows ?? []) map.set(row.id, row.name_ar)
    return map
  }, [leaveTypesQuery.data])

  const tabs: TabDef[] = [
    ...slips.map((s) => ({
      id: s.id,
      // A payslip carries the employment context, so the tab stays useful when one
      // person has more than one concurrent contract without exposing the opaque id.
      label: (
        <span className="flex items-center gap-1.5">
          <span>{contractDisplay(s)}</span>
          {s.master_job_number && <Code className="text-[10px] text-slate-500">{s.master_job_number}</Code>}
        </span>
      ),
      badge: s.is_person_primary ? <Badge tone="blue">رئيسي</Badge> : undefined,
    })),
    { id: 'assembled', label: 'السلب المجمّع للشخص', icon: <Users className="w-3.5 h-3.5" /> },
  ]

  const haltLabel = slip && slip.status === 'halted' && slip.halt_reason
    ? slip.halt_reason === 'sick_leave_attendance_conflict'
      ? PAYSLIP_HALT_REASON_AR[slip.halt_reason].replace(
          'الإجازة المدفوعة',
          `الإجازة ${slip.conflict_leave_type_names_ar?.map((name) => `«${name}»`).join('، ') || 'المدفوعة'}`,
        )
      : PAYSLIP_HALT_REASON_AR[slip.halt_reason]
    : null

  if (personsQuery.isError) {
    return (
      <Page screen={screen} icon={<ReceiptText className="w-4 h-4" />}>
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل السجل">
          {personsQuery.error.messageAr || personsQuery.error.messageEn}
        </Callout>
      </Page>
    )
  }

  if (!selectedPersonId) {
    return (
      <Page screen={screen} icon={<ReceiptText className="w-4 h-4" />}>
        <EmptyState data-testid={TESTIDS.p4.noPersons} icon={<Users className="w-5 h-5" />} title="لا يوجد أشخاص" hint="لم يُعدّ الخادم أي شخص بعد." />
      </Page>
    )
  }

  return (
    <Page
      screen={screen}
      icon={<ReceiptText className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشخص">
            <PersonPicker
              data-testid={TESTIDS.p4.personSearch}
              inputTestId={TESTIDS.p4.personSearchInput}
              optionTestId={TESTIDS.p4.personSearchOption}
              value={selectedPersonId}
              selected={selectedRef}
              onChange={(next) => {
                setPicked(next)
                setPersonId(next?.id ?? null)
                setTab(null)
                setRunId(null)
                const params = new URLSearchParams(searchParams)
                if (next) params.set('person_id', next.id)
                else params.delete('person_id')
                params.set('period', period)
                setSearchParams(params, { replace: true })
              }}
              className="w-72"
            />
          </Control>
          <Control label="الفترة">
            <MonthPicker data-testid={TESTIDS.p4.period} value={period} onChange={(p) => {
              setPeriod(p)
              setTab(null)
              setRunId(null)
              const params = new URLSearchParams(searchParams)
              params.set('period', p)
              setSearchParams(params, { replace: true })
            }} />
          </Control>
          {versions.length > 1 && (
            <Control label="الإصدار">
              <ControlSelect
                data-testid={TESTIDS.p4.version}
                aria-label="إصدار تشغيل الرواتب"
                value={assembled?.run_id ?? ''}
                onChange={(event) => chooseVersion(event.target.value)}
              >
                {versions.map((v) => (
                  <option key={v.run_id} value={v.run_id}>{versionLabel(v)}</option>
                ))}
              </ControlSelect>
            </Control>
          )}
        </>
      }
      actions={
        <Button data-testid={TESTIDS.p4.print} variant="secondary" icon={<Printer className="w-3.5 h-3.5" />} onClick={() => setPrintOpen(true)} disabled={!slip}>
          معاينة الطباعة
        </Button>
      }
    >
      {assemblyBanner(assembledQuery)}

      {viewingHistory && shownVersion && (
        <Callout
          tone="amber"
          icon={<History className="w-3.5 h-3.5" />}
          title={`إصدار سابق — ${PAYROLL_VERSION_KIND_AR[shownVersion.version_kind]} (التشغيل ${shownVersion.sequence})`}
        >
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span>هذه القسيمة من تشغيل سابق لهذا الشهر، للاطلاع فقط ولا تُعدَّل بنودها. المعتمد هو الإصدار الحالي.</span>
            <Button data-testid={TESTIDS.p4.currentVersion} variant="secondary" onClick={() => chooseVersion(currentVersion?.run_id ?? '')}>عرض الإصدار الحالي</Button>
          </div>
        </Callout>
      )}

      {shownVersion && shownVersion.allowance_stale_at !== null && shownVersion.run_status !== 'frozen' && (
        <Callout data-testid={TESTIDS.p4.allowanceStale} tone="red" title="هذه القسيمة احتُسبت قبل تغيير البدلات">
          قيم هذه النسخة محفوظة كما اعتُمدت وقتها. أعد احتساب الرواتب في <Link className="font-semibold underline" to="/payroll/run">تشغيل الرواتب</Link> قبل الاعتماد على الأرقام الحالية.
        </Callout>
      )}

      {assembled && slip && (
        <Card className="shrink-0" bodyClass="p-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0">
                {selectedRef?.name_ar.slice(0, 1)}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-800">{selectedRef?.name_ar}</span>
                  <Code className="text-[11px] bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">
                    {selectedRef?.master_job_number}
                  </Code>
                  <Badge data-testid={TESTIDS.p4.status} tone={slip.status === 'halted' ? 'red' : 'slate'}>{PAYSLIP_STATUS_AR[slip.status]}</Badge>
                  {isSlipLocked(slip) && <Badge tone="slate">مقفل</Badge>}
                  {slip.is_person_primary && <Badge tone="blue">رئيسي</Badge>}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                  <Building2 className="w-3 h-3" />
                  {person?.sites.join(' · ')}
                  {person && person.attendance_types.length > 0 && <> · {person.attendance_types.join(' · ')}</>}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-4 text-[11px]">
              <div><div className="micro">الفترة</div><Code className="font-bold text-slate-700">{slip.period_ref}</Code></div>
              <div><div className="micro">العقد</div><span className="text-[10px] text-slate-600">{contractDisplay(slip)}</span></div>
              <div><div className="micro">صافي الشخص (المُجمَّع)</div><Num value={assembled.summed_net} kind="money" /></div>
            </div>
          </div>
        </Card>
      )}

      {haltLabel && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title={`القسيمة محجوبة — ${haltLabel}`}>
          حالة القسيمة وصلت من الخادم؛ لا يُصرف أي مبلغ في هذه الحالة قبل معالجة سبب الحجب.
        </Callout>
      )}

      {assembled && selectedPersonId && (
        <NegativeNetDecisionPanel
          personId={selectedPersonId}
          periodRef={period}
          summedNet={assembled.summed_net}
          suspendedSlip={slips.some((candidate) => candidate.status === 'suspended')}
          staleDecision={staleDecisionNotice}
          locked={viewingHistory || (slips.some(isSlipLocked) && !slips.some((candidate) => candidate.status === 'suspended'))}
        />
      )}

      {slip && slip.status !== 'settled' && slip.locked === true && (
        <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="القسيمة مقفلة — لا تعديل">
          الشهر مقفل وتشغيل الرواتب مجمَّد؛ أي تصحيح على هذه القسيمة يتم عبر فروقات في فترة لاحقة.
        </Callout>
      )}

      {slips.length > 1 && (
        <Callout tone="blue" icon={<Users className="w-3.5 h-3.5" />} title="شخص بعقدين متزامنين — تجميع على مستوى الشخص (§3.2.6)">
          «السلب» الواحد (FR-PAY-7) هو تجميع شخصي لقسائم إخوة؛ تُحمَّل الاستقطاعات الشخصية على العقد الرئيسي فقط ولا تتكرر على العقود الأخرى.
        </Callout>
      )}

      {tabs.length > 0 && <Tabs data-testid={TESTIDS.p4.tabs} tabs={tabs.map((tab) => ({ ...tab, testId: TESTIDS.p4.tab }))} active={activeId ?? ''} onChange={setTab} />}

      {assembledView ? (
        <Card title="حساب التجميع الشخصي" icon={<Users className="w-3.5 h-3.5" />} refId="§3.2.6" dense bodyClass="p-0">
          <div className="grid grid-cols-2 md:grid-cols-3 divide-x divide-x-reverse divide-slate-100 text-center">
            {slips.map((s) => (
              <div key={s.id} data-testid={TESTIDS.p4.row} data-row-key={s.id} className="p-2.5">
                <div className="micro">{s.is_person_primary ? 'العقد الرئيسي' : 'عقد شقيق'}</div>
                <span className="block text-[9px] text-slate-400">{contractDisplay(s)}</span>
                <Num value={s.gross} kind="money" className="block text-sm font-bold mt-1" />
                <div className="text-[10px] text-slate-400 mt-0.5">استحقاق</div>
                <Num value={s.net} kind="money" className="block text-xs mt-1" />
                <div className="mt-1">
                  <Badge tone={s.is_person_primary ? 'blue' : 'slate'}>
                    {s.is_person_primary ? 'يحمل الاستقطاعات الشخصية' : 'لا يحمل استقطاعات شخصية'}
                  </Badge>
                </div>
              </div>
            ))}
            <div className="p-2.5 bg-blue-50">
              <div className="micro">المجموع الشخصي</div>
              <Num value={assembled?.summed_net ?? '0'} kind="money" className="block text-sm font-bold mt-1" />
              <div className="text-[10px] text-slate-400 mt-0.5">الصافي المجمّع</div>
            </div>
          </div>
          <div className="border-t border-slate-100">
            <div className="px-3 py-1 bg-slate-50 text-[10px] font-bold text-slate-500 border-b border-slate-100">
              بنود على مستوى الشخص (الضمان والاستقطاعات الشخصية)
            </div>
            {lines.length === 0
              ? <div className="px-3 py-1.5 text-[10px] text-slate-400">لا توجد بنود شخصية لهذه الفترة</div>
              : lines.map((l) => (
                <LineRow key={l.id} line={l} steps={stepsByLine.get(l.id) ?? []} onOverride={setOverrideLine} locked={viewingHistory || assembled?.status === 'settled' || slips.some(isSlipLocked)} leaveTypeNames={leaveTypeNames} />
              ))}
          </div>
        </Card>
      ) : payslipQuery.isError ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل القسيمة">
          {payslipQuery.error.messageAr || payslipQuery.error.messageEn}
        </Callout>
      ) : payslipQuery.isLoading ? (
        <EmptyState icon={<ReceiptText className="w-5 h-5" />} title="جارٍ تحميل القسيمة…" />
      ) : slip ? (
        <div data-testid="p4-detail-ready" data-period={period} data-slip-id={slip.id} className="shrink-0">
          <SlipCards slip={slip} lines={lines} stepsByLine={stepsByLine} onOverride={setOverrideLine} leaveTypeNames={leaveTypeNames} readOnly={viewingHistory} />
        </div>
      ) : (
        <EmptyState icon={<ReceiptText className="w-5 h-5" />} title="لا توجد قسيمة لهذا الشخص في هذه الفترة" />
      )}

      {overrideLine && <OverrideModal line={overrideLine} onClose={() => setOverrideLine(null)} />}

      <Modal data-testid={TESTIDS.p4.printDialog} open={printOpen} onClose={() => setPrintOpen(false)} title="معاينة طباعة قسيمة الراتب" icon={<Printer className="w-4 h-4" />} width="max-w-xl" refId="نسخة معاينة">
        <div className="border-2 border-slate-300 rounded bg-white p-4 shadow-inner">
          <div className="text-center border-b-2 border-slate-800 pb-2 mb-3">
            <div className="text-sm font-bold text-slate-800">شركة تجوال لإدارة الموارد البشرية</div>
            <div className="text-[11px] text-slate-500">قسيمة راتب — {slip?.period_ref}</div>
            {viewingHistory && shownVersion && (
              <div className="text-[11px] font-bold text-amber-700 mt-1">إصدار سابق — {versionLabel(shownVersion)}</div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] mb-3">
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الاسم</span><span className="font-bold">{selectedRef?.name_ar}</span></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الرقم الوظيفي</span><Code>{selectedRef?.master_job_number}</Code></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">الفترة</span><Code>{slip?.period_ref}</Code></div>
            <div className="flex justify-between border-b border-dotted border-slate-300 py-0.5"><span className="text-slate-500">العقد</span><span>{slip ? contractDisplay(slip) : '—'}</span></div>
          </div>
          <table className="w-full text-[11px] mb-2">
            <thead><tr className="border-b border-slate-400"><th className="text-right py-1">البند</th><th className="text-left py-1">المبلغ (د.أ)</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={`pr-${l.id}`} className="border-b border-slate-100">
                  <td className="py-1">
                    {PAYSLIP_LINE_TYPE_AR[l.line_type]}
                    {l.description_ar && <div className="text-[9px] text-slate-500">{l.description_ar}</div>}
                  </td>
                  <td className="py-1 text-left"><Num value={l.amount} kind="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center bg-slate-100 rounded px-2.5 py-2 mt-2">
            <span className="text-xs font-bold">الصافي المستحق</span>
            <Num value={slip?.net ?? '0'} kind="money" tone="total" bold className="text-base" />
          </div>
          <p className="text-[9px] text-slate-400 text-center mt-3">نسخة معاينة داخلية — ليست مستنداً مالياً رسمياً وليست موقّعة</p>
        </div>
      </Modal>
    </Page>
  )
}

/**
 * E2E-010 — one run version in the «الإصدار» picker: kind, run number, run state, the
 * person's net in that version, and which one is current.
 */
function versionLabel(v: AssembledPayslipVersion): string {
  const parts = [
    PAYROLL_VERSION_KIND_AR[v.version_kind],
    `التشغيل ${v.sequence}`,
    PAYROLL_RUN_STATUS_LABEL_AR[v.run_status],
    `الصافي ${v.net}`,
  ]
  if (v.halted) parts.push('فيه قسيمة محجوبة')
  if (v.allowance_stale_at !== null && v.run_status !== 'frozen') parts.push('تغيّرت البدلات')
  return `${parts.join(' · ')}${v.is_current ? ' (الحالي)' : ''}`
}

/** The loading / error / empty strip above the assembled view. */
function assemblyBanner(
  query: ReturnType<typeof useAssembledPayslip>,
): React.ReactNode {
  if (query.isError) {
    return (
      <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل السلب المجمّع">
        {/* PD-191: a 404 is «does not exist», shown as the server phrased it — never a permission message. */}
        {query.error.messageAr || query.error.messageEn}
      </Callout>
    )
  }
  if (query.isLoading) {
    return <Callout tone="slate" title="جارٍ تحميل السلب المجمّع…">يُقرأ تجميع العقود والقسائم من الخادم.</Callout>
  }
  return null
}
