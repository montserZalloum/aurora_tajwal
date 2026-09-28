import { useState } from 'react'
import { TESTIDS } from '../../testids'
import {
  ShieldCheck, ShieldAlert, AlertTriangle, Users, CheckCircle2, HelpCircle, Sliders, X,
} from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { MonthPicker } from '../../ui/MonthPicker'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Textarea, Input, ReadOnly } from '../../ui/Field'
import { Modal, Drawer } from '../../ui/Modal'
import { ScopeChain } from '../../ui/Trace'
import { useSites } from '../../api/org'
import { useLookup } from '../../api/lookups'
import { messageOf } from '../../lib/api-errors'
import { useTrace } from '../../api/rules'
import {
  useAcknowledgeSsWarning,
  useOverrideSsAssessment,
  usePutSsWageBound,
  useSsAssessments,
  useSsWageBounds,
} from '../../api/ss'
import type { SsAssessmentRow, SsCoverageBasis, SsPotWarning } from '../../api/ss'
import { SS_COVERAGE_BASES, SS_POT_WARNINGS, SS_COVERAGE_BASIS_LABEL_AR, TRACE_LAYER_BY_KIND } from '@tajwal/contracts'
import { currentPeriod } from '../../lib/business-date'
import { fmtDate } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'

/** A decimal string → the 4-dp money string the contracts require (string surgery only, INV-5). */
function toMoney4(value: string): string {
  const raw = value.replace(/[,\s]/g, '')
  const negative = raw.startsWith('-')
  const unsigned = raw.replace(/^[+-]/, '')
  const [wholeRaw, fracRaw = ''] = unsigned.split('.')
  const whole = (wholeRaw ?? '').replace(/\D/g, '') || '0'
  const frac = `${fracRaw.replace(/\D/g, '')}0000`.slice(0, 4)
  return `${negative ? '-' : ''}${whole}.${frac}`
}

/** The closed pot-warning vocabulary (exhaustive). */
const WARNING_LABEL: Record<SsPotWarning, string> = {
  none: 'لا تنبيه',
  pot_below_actual: 'الوعاء أدنى من الأجر الفعلي',
  pot_above_actual: 'الوعاء أعلى من الأجر الفعلي',
  pot_above_ceiling: 'الوعاء يتجاوز السقف',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(() => currentPeriod())
  const [site, setSite] = useState('')
  const [warning, setWarning] = useState<'' | SsPotWarning>('')
  const { page, limit, setPage, resetPage } = usePage()

  const assessmentsQuery = useSsAssessments({ period, site: site || undefined, warning: warning || undefined, page, limit })
  const sitesQuery = useSites(undefined, OPTION_PAGE)
  // PD-571: SS reasons are A-6's «أسباب الضمان الاجتماعي» list (archived rows excluded).
  const reasonCodesQuery = useLookup('ss-reasons')

  const acknowledge = useAcknowledgeSsWarning()
  const override = useOverrideSsAssessment()

  const [ackTarget, setAckTarget] = useState<SsAssessmentRow | null>(null)
  const [ackReason, setAckReason] = useState('')
  const [ackNote, setAckNote] = useState('')

  const [overrideTarget, setOverrideTarget] = useState<SsAssessmentRow | null>(null)
  const [ovPot, setOvPot] = useState('')
  const [ovBasis, setOvBasis] = useState<SsCoverageBasis>('monthly_salaried')
  const [ovReason, setOvReason] = useState('')
  const [ovNote, setOvNote] = useState('')

  const [traceTarget, setTraceTarget] = useState<SsAssessmentRow | null>(null)
  const traceQuery = useTrace(traceTarget?.trace_id ?? undefined)

  const [boundsOpen, setBoundsOpen] = useState(false)

  const dialogOpen = !!(ackTarget || overrideTarget || traceTarget || boundsOpen)

  const rows = assessmentsQuery.data?.rows ?? []
  const total = assessmentsQuery.data?.total_row_count ?? 0
  const reasonCodes = reasonCodesQuery.data?.rows ?? []
  // Without a placeholder a one-reason list could never fire onChange; without this note an
  // empty one reads as a broken form. The list is edited in A-6, not here.
  const noReasons = reasonCodesQuery.isSuccess && reasonCodes.length === 0 ? (
    <Callout tone="amber" title="لا توجد أسباب ضمان اجتماعي بعد">
      أضِفها من «القوائم المرجعية» (A-6) ← «أسباب الضمان الاجتماعي».
    </Callout>
  ) : reasonCodesQuery.isError ? (
    <Callout tone="red" title="تعذّر تحميل أسباب الضمان الاجتماعي">{messageOf(reasonCodesQuery.error)}</Callout>
  ) : null
  const sites = sitesQuery.data?.rows ?? []

  const kpi = {
    assessed: assessmentsQuery.data?.totals?.assessed_count ?? 0,
    warnings: assessmentsQuery.data?.totals?.warning_count ?? 0,
    covered: assessmentsQuery.data?.totals?.covered_count ?? 0,
    unenrolled: assessmentsQuery.data?.totals?.unenrolled_count ?? 0,
    overridden: assessmentsQuery.data?.totals?.overridden_count ?? 0,
  }

  function openAck(row: SsAssessmentRow) {
    acknowledge.reset()
    setAckTarget(row)
    setAckReason('')
    setAckNote('')
  }

  function submitAck() {
    if (!ackTarget || !ackReason) return
    acknowledge.mutate(
      { personId: ackTarget.person_id, month: ackTarget.year_month, body: { reason_code_id: ackReason, note: ackNote.trim() || null } },
      { onSuccess: () => setAckTarget(null) },
    )
  }

  function openOverride(row: SsAssessmentRow) {
    override.reset()
    setOverrideTarget(row)
    setOvPot(row.pot ?? '')
    setOvBasis(row.coverage_basis)
    setOvReason('')
    setOvNote('')
  }

  function submitOverride() {
    if (!overrideTarget || !ovReason) return
    override.mutate(
      {
        personId: overrideTarget.person_id,
        month: overrideTarget.year_month,
        body: {
          pot: toMoney4(ovPot),
          coverage_basis: ovBasis,
          reason_code_id: ovReason,
          note: ovNote.trim() || null,
        },
      },
      { onSuccess: () => setOverrideTarget(null) },
    )
  }

  const trace = traceQuery.data
  const scopeChain = trace
    ? trace.steps.filter((s) => s.kind === 'parameter').map((s) => s.from)
    : []

  const cols: Col<SsAssessmentRow>[] = [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      render: (r) => (
        <div>
          <div className="font-bold text-slate-800">{r.person_name_ar}</div>
          <Code className="text-[10px] text-slate-400">{r.master_job_number ?? '—'}</Code>
        </div>
      ),
    },
    { key: 'types', header: 'نوع الدوام', render: (r) => <span className="flex flex-wrap gap-1">{r.employment_types.map((t, i) => <Badge key={i} tone="slate">{t}</Badge>)}</span> },
    { key: 'days', header: 'الأيام المجمّعة', sub: '§2.9 · BR-9b', numeric: true, render: (r) => <Num value={r.aggregated_days} kind="int" bold /> },
    {
      key: 'statements',
      header: 'الكشوف المساهمة',
      render: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.contributing_statement_ids.length === 0 && <span className="text-slate-300">—</span>}
          {(r.contributing_statement_labels ?? []).map((label, i) => <span key={i} className="text-[10px] text-slate-500">{label}</span>)}
          {(!r.contributing_statement_labels || r.contributing_statement_labels.length === 0) && r.contributing_statement_ids.length > 0 && (
            <span className="text-[10px] text-slate-500"><Num value={r.contributing_statement_count ?? r.contributing_statement_ids.length} kind="int" /> كشف مساهم</span>
          )}
        </span>
      ),
    },
    {
      key: 'covered',
      header: 'التغطية',
      align: 'center',
      render: (r) => (r.covered ? <Badge tone="emerald">مشترك</Badge> : <Badge tone="red">غير مشترك</Badge>),
    },
    {
      key: 'basis',
      header: 'أساس التغطية',
      render: (r) => (
        <span className="flex flex-col items-start gap-0.5">
          <Badge tone="blue">{SS_COVERAGE_BASIS_LABEL_AR[r.coverage_basis]}</Badge>
        </span>
      ),
    },
    { key: 'pot', header: 'الوعاء', numeric: true, render: (r) => (r.pot ? <Num value={r.pot} kind="money" /> : <span className="text-slate-300">—</span>) },
    { key: 'emp', header: 'حصة العامل', numeric: true, render: (r) => (r.employee_share ? <Num value={r.employee_share} kind="money" /> : <span className="text-slate-300">—</span>) },
    { key: 'emplr', header: 'حصة صاحب العمل', numeric: true, render: (r) => (r.employer_share ? <Num value={r.employer_share} kind="money" tone="muted" /> : <span className="text-slate-300">—</span>) },
    {
      key: 'posting',
      header: 'قسيمة الترحيل',
      render: (r) => (r.posting_payslip_id
        ? <span className="text-[10px]">{[r.posting_payslip_person_name_ar, r.posting_payslip_master_job_number, r.posting_payslip_period_ref].filter(Boolean).join(' · ') || 'قسيمة ترحيل'}</span>
        : <Badge tone="amber">محجوز</Badge>),
    },
    {
      key: 'warning',
      header: 'تنبيه الوعاء',
      render: (r) => (r.pot_warning === 'none'
        ? <Badge tone="slate">{WARNING_LABEL[r.pot_warning]}</Badge>
        : <span className="flex items-center gap-1 text-[10px] text-red-700 font-semibold"><AlertTriangle className="w-3 h-3 shrink-0" /><Badge tone="red">{WARNING_LABEL[r.pot_warning]}</Badge></span>),
    },
    {
      key: 'act',
      header: 'إجراء',
      align: 'center',
      render: (r) => {
        if (dialogOpen) return <span className="text-[10px] text-slate-400">—</span>
        return (
          <span className="flex items-center gap-1 justify-center flex-wrap">
            {r.pot_warning !== 'none' && (
              <Button data-testid={TESTIDS.p8.acknowledge} onClick={() => openAck(r)} variant="danger">إقرار التنبيه</Button>
            )}
            <Button data-testid={TESTIDS.p8.override} variant="secondary" onClick={() => openOverride(r)}>تجاوز</Button>
            {r.trace_id && (
              <Button data-testid={TESTIDS.p8.trace} variant="ghost" icon={<HelpCircle className="w-3 h-3" />} onClick={() => setTraceTarget(r)}>لماذا هذا الرقم؟</Button>
            )}
          </span>
        )
      },
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<ShieldCheck className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفترة">
            <MonthPicker data-testid={TESTIDS.p8.period} value={period} onChange={(p) => { setPeriod(p); resetPage() }} />
          </Control>
          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.p8.site} value={site} onChange={(e) => { setSite(e.target.value); resetPage() }}>
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="التنبيه">
            <ControlSelect data-testid={TESTIDS.p8.warning} value={warning} onChange={(e) => { setWarning(e.target.value as '' | SsPotWarning); resetPage() }}>
              <option value="">الكل</option>
              {SS_POT_WARNINGS.map((w) => <option key={w} value={w}>{WARNING_LABEL[w]}</option>)}
            </ControlSelect>
          </Control>
          <Button data-testid={TESTIDS.p8.bounds} variant="ghost" icon={<Sliders className="w-3.5 h-3.5" />} onClick={() => setBoundsOpen(true)}>حدود الأجر</Button>
        </>
      }
    >
      <Callout
        className="shrink-0"
        tone="amber"
        icon={<ShieldAlert className="w-4 h-4" />}
        title="الأيام تُجمَّع عبر الكشوف قبل أي حكم (BR-9b)"
        right={<RefTag>BR-9b</RefTag>}
      >
        الأيام المجمّعة هي عدد أيام الحضور الفريدة عبر كل كشف وموقع ودورة بنفس الشهر التقويمي؛ وعند تجاوز حد الاشتراك يجب أن يُسجَّل الاشتراك أو يُبرَّر التجاوز بسبب موثَّق.
      </Callout>

      {assessmentsQuery.isError && (
        <Callout tone="red" className="shrink-0" title="تعذّر جلب التقديرات">{messageOf(assessmentsQuery.error)}</Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <KpiCard label="عمّال مقيَّمون" value={<Num value={kpi.assessed} kind="int" />} icon={<Users className="w-4 h-4" />} tone="blue" context={<RowCount n={total} label="حالة" />} />
        <KpiCard label="تنبيهات الوعاء" value={<Num value={kpi.warnings} kind="int" tone="bad" />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" context={<RowCount n={total} label="حالة" />} />
        <KpiCard label="مشتركون" value={<Num value={kpi.covered} kind="int" tone="good" />} icon={<ShieldCheck className="w-4 h-4" />} tone="emerald" context={<RowCount n={total} label="حالة" />} />
        <KpiCard label="غير مشتركين" value={<Num value={kpi.unenrolled} kind="int" tone="bad" />} icon={<X className="w-4 h-4" />} tone="red" context={<RowCount n={total} label="حالة" />} />
        <KpiCard label="تجاوزات يدوية" value={<Num value={kpi.overridden} kind="int" />} icon={<CheckCircle2 className="w-4 h-4" />} tone="purple" context="حالة التغطية" />
        <KpiCard label="أساس التغطية (المجموعة المغلقة)" value={<Num value={SS_COVERAGE_BASES.length} kind="int" />} icon={<ShieldAlert className="w-4 h-4" />} tone="amber" context="مفردات التغطية" />
      </div>

      <Card
        className="flex-1 min-h-0"
        title="تقدير الضمان الاجتماعي — تجميع الأيام عبر الكشوف"
        icon={<ShieldCheck className="w-3.5 h-3.5" />}
        refId="BR-9b · §2.9"
        dense
        bodyClass="p-0"
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={total} label="حالة مقيَّمة" />
            <Pager data-testid={TESTIDS.p8.pager} page={page} limit={limit} totalRowCount={total} onPage={setPage} />
          </div>
        )}
      >
        <DataTable rowTestId={TESTIDS.p8.row}
          cols={cols}
          rows={rows}
          rowKey={(r) => `${r.person_id}-${r.year_month}`}
          rowTone={(r) => (!r.covered ? 'danger' : r.pot_warning !== 'none' ? 'warn' : r.override_id ? 'info' : undefined)}
          totals={assessmentsQuery.data?.totals}
          totalRowCount={total}
          empty="لا تقديرات لهذه الفترة"
        />
      </Card>

      {/* The acknowledgement drawer — a warning is closed only with a reason. */}
      <Drawer
        data-testid={TESTIDS.p8.ackDrawer}
        open={!!ackTarget}
        onClose={() => setAckTarget(null)}
        title="إقرار تنبيه الوعاء"
        icon={<AlertTriangle className="w-4 h-4" />}
        width="w-[460px]"
      >
        {ackTarget && (
          <>
            <Callout tone="amber" title={WARNING_LABEL[ackTarget.pot_warning]}>
              {WARNING_LABEL[ackTarget.pot_warning]} — الوعاء <Num value={ackTarget.pot ?? '—'} kind="money" /> مقابل حصص مستحقة على الأجر الفعلي. الإقرار يتطلب سبباً موثَّقاً (§5.5.6).
            </Callout>
            <Field label="سبب الإقرار" required hint="لا يمكن إقرار تنبيه بلا سبب">
              <Select data-testid={TESTIDS.p8.ackReason} value={ackReason} onChange={(e) => setAckReason(e.target.value)} aria-label="سبب الإقرار">
                <option value="">— اختر سبباً —</option>
                {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
              </Select>
            </Field>
            {noReasons}
            <Field label="ملاحظة">
              <Textarea data-testid={TESTIDS.p8.ackNote} value={ackNote} onChange={(e) => setAckNote(e.target.value)} placeholder="تفاصيل الإقرار…" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button data-testid={TESTIDS.p8.closeDrawer} onClick={() => setAckTarget(null)}>إلغاء</Button>
              <Button data-testid={TESTIDS.p8.confirmAck} variant="danger" onClick={submitAck} disabled={!ackReason || acknowledge.isPending}>تأكيد الإقرار</Button>
            </div>
            {acknowledge.isError && <Callout tone="red" title="تعذّر الإقرار">{messageOf(acknowledge.error)}</Callout>}
          </>
        )}
      </Drawer>

      {/* The override drawer — pot, coverage basis and a reason. */}
      <Drawer
        data-testid={TESTIDS.p8.overrideDrawer}
        open={!!overrideTarget}
        onClose={() => setOverrideTarget(null)}
        title="تجاوز قرار التغطية"
        icon={<Sliders className="w-4 h-4" />}
        width="w-[480px]"
      >
        {overrideTarget && (
          <>
            <Field label="الوعاء" hint="يُرسل كنص عشري من أربع خانات (INV-5)">
              <Input data-testid={TESTIDS.p8.overridePot} numeric type="number" min={0} step={0.0001} value={ovPot} onChange={(e) => setOvPot(e.target.value)} />
            </Field>
            <Field label="سبب التجاوز" required>
              <Select data-testid={TESTIDS.p8.reason} value={ovReason} onChange={(e) => setOvReason(e.target.value)} aria-label="سبب التجاوز">
                <option value="">— اختر سبباً —</option>
                {reasonCodes.map((rc) => <option key={rc.id} value={rc.id}>{rc.name_ar}</option>)}
              </Select>
            </Field>
            {noReasons}
            <Field label="أساس التغطية">
              <Select data-testid={TESTIDS.p8.overrideBasis} value={ovBasis} onChange={(e) => setOvBasis(e.target.value as SsCoverageBasis)}>
                {SS_COVERAGE_BASES.map((b) => <option key={b} value={b}>{SS_COVERAGE_BASIS_LABEL_AR[b]}</option>)}
              </Select>
            </Field>
            <Field label="ملاحظة">
              <Textarea data-testid={TESTIDS.p8.note} value={ovNote} onChange={(e) => setOvNote(e.target.value)} placeholder="تفاصيل التجاوز…" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button data-testid={TESTIDS.p8.closeDrawer} onClick={() => setOverrideTarget(null)}>إلغاء</Button>
              <Button data-testid={TESTIDS.p8.saveOverride} variant="primary" onClick={submitOverride} disabled={!ovReason || override.isPending}>حفظ التجاوز</Button>
            </div>
            {override.isError && <Callout tone="red" title="تعذّر التجاوز">{messageOf(override.error)}</Callout>}
          </>
        )}
      </Drawer>

      {/* "Why this number?" — the served resolution trace, rendered as the SS scope chain. */}
      <Modal
        data-testid={TESTIDS.p8.traceDialog}
        open={!!traceTarget}
        onClose={() => setTraceTarget(null)}
        title="لماذا هذا الرقم؟"
        icon={<HelpCircle className="w-4 h-4" />}
        refId="§4.5 · G1"
        footer={<Button data-testid={TESTIDS.p8.traceClose} onClick={() => setTraceTarget(null)}>إغلاق</Button>}
      >
        {traceQuery.isLoading && <p className="text-xs text-slate-500">جارٍ جلب سلسلة الاستهداف…</p>}
        {traceQuery.isError && <Callout tone="red" title="تعذّر جلب السلسلة">{messageOf(traceQuery.error)}</Callout>}
        {trace && (
          <>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-slate-600">سلسلة الاستهداف</span>
              {scopeChain.length > 0 && <ScopeChain chain={scopeChain} />}
            </div>
            <ol className="divide-y divide-slate-100 border border-slate-200 rounded">
              {trace.steps.map((s, i) => (
                <li key={i} className="px-2.5 py-1.5 flex items-start gap-2 text-xs">
                  <Badge tone="slate">{TRACE_LAYER_BY_KIND[s.kind]}</Badge>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-800">{s.label}</span>
                    <span className="block text-[10px] text-slate-500">{s.expr ?? s.from}</span>
                  </span>
                  {s.ruleId && <Code className="text-[10px] text-slate-400 shrink-0">{s.ruleId}</Code>}
                </li>
              ))}
            </ol>
          </>
        )}
      </Modal>

      {/* Wage bounds: the effective-dated statutory ceiling/floor (admin, sensitive). */}
      <Modal
        data-testid={TESTIDS.p8.boundsDialog}
        open={boundsOpen}
        onClose={() => setBoundsOpen(false)}
        title="حدود الأجر للضمان الاجتماعي"
        icon={<Sliders className="w-4 h-4" />}
        refId="§2.9"
        footer={<Button data-testid={TESTIDS.p8.boundsClose} onClick={() => setBoundsOpen(false)}>إغلاق</Button>}
      >
        {boundsOpen && <WageBoundsPanel />}
      </Modal>
    </Page>
  )
}

/**
 * Mounted only while the bounds modal is open, so the read (and its write) never
 * fires on a bare page load. `PUT /ss-wage-bounds` is admin and sensitive.
 */
function WageBoundsPanel() {
  const boundsQuery = useSsWageBounds()
  const put = usePutSsWageBound()
  const rows = boundsQuery.data?.rows ?? []
  const latest = rows[0]
  const [ceiling, setCeiling] = useState('')
  const [floor, setFloor] = useState('')
  const [employeeRate, setEmployeeRate] = useState('')
  const [employerRate, setEmployerRate] = useState('')
  const [validFrom, setValidFrom] = useState('')

  function submit() {
    if (!validFrom || !ceiling) return
    put.mutate({
      valid_from: validFrom,
      valid_to: null,
      ceiling: toMoney4(ceiling),
      floor: floor ? toMoney4(floor) : null,
      employee_rate: employeeRate || '0',
      employer_rate: employerRate || '0',
      source: 'P-8 manual',
      confirmed: false,
    })
  }

  return (
    <>
      {latest && (
        <div className="grid grid-cols-3 gap-2">
          <ReadOnly label="الحد الأعلى الساري" value={<Num value={latest.ceiling} kind="money" />} />
          <ReadOnly label="الحد الأدنى" value={latest.floor ? <Num value={latest.floor} kind="money" /> : '—'} />
          <ReadOnly label="ساري من" value={<Code>{fmtDate(latest.valid_from)}</Code>} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="ساري من" required><Input data-testid={TESTIDS.p8.boundFrom} type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} /></Field>
        <Field label="الحد الأعلى" required><Input data-testid={TESTIDS.p8.boundCeiling} numeric type="number" min={0} step={0.0001} value={ceiling} onChange={(e) => setCeiling(e.target.value)} /></Field>
        <Field label="الحد الأدنى"><Input data-testid={TESTIDS.p8.boundFloor} numeric type="number" min={0} step={0.0001} value={floor} onChange={(e) => setFloor(e.target.value)} /></Field>
        <Field label="نسبة العامل"><Input data-testid={TESTIDS.p8.boundEmployeeRate} numeric value={employeeRate} onChange={(e) => setEmployeeRate(e.target.value)} placeholder="0.075000" /></Field>
        <Field label="نسبة صاحب العمل"><Input data-testid={TESTIDS.p8.boundEmployerRate} numeric value={employerRate} onChange={(e) => setEmployerRate(e.target.value)} placeholder="0.142500" /></Field>
      </div>
      <div className="flex justify-end">
        <Button data-testid={TESTIDS.p8.saveBounds} variant="primary" onClick={submit} disabled={put.isPending || !validFrom || !ceiling}>حفظ الحدود</Button>
      </div>
      {put.isError && <Callout tone="red" title="تعذّر حفظ الحدود">{messageOf(put.error)}</Callout>}
    </>
  )
}
