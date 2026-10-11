import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Scale, Wallet, Vault, CalendarClock, ShieldCheck, ArrowLeftRight, ListChecks,
  ClipboardPaste, Lock, Download, Plus, Pencil, CircleCheckBig, Ban, History,
} from 'lucide-react'
import type {
  ApplyOpeningBalancePasteResponse,
  MigrationControlTotalRow,
  OpeningBalancePasteDiffResponse,
  OpeningBalancePasteRequest,
  OpeningBalancePlanCreate,
  OpeningBalancePlanRow,
  OpeningBalanceRequiredControlKey,
} from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Code, Num } from '../../ui/Num'
import { Field, Input, Select } from '../../ui/Field'
import { fmtDate } from '../../lib/format'
import { todayIso } from '../../lib/iso-date'
import { useMe } from '../../api/auth'
import { usePerson, useReasonCodes, type ReasonCodeRow } from '../../api/identity'
import {
  OVERRIDE_PAGE_SIZE,
  useApplyOpeningPaste,
  useApproveOverrideMigration,
  useCreateOpeningPlan,
  useEnqueueReconciliationExport,
  useExplainControlTotal,
  useMigrateOverrideRow,
  useMigratedOverrides,
  useOpenOpeningBatch,
  useOpeningBalanceWorkbench,
  useOpeningReconciliation,
  usePasteOpeningDiff,
  usePostOpeningBatch,
  useReconcileOpeningBatch,
  useReportRun,
  useSupplyControlTotals,
  useUpdateOpeningPlan,
  useVerifyOpeningPlan,
  useVoidMigratedOverride,
  useVoidOpeningPlan,
  type OverrideListResponse,
  type PostOpeningBalanceBatchResponse,
} from '../../api/migration'
import type { ScreenDef } from '../../nav/screens'
import { PasteDialog } from './opening-balances/PasteDialog'
import { ExplainDrawer } from './opening-balances/ExplainDrawer'
import { PostConfirmDialog } from './opening-balances/PostConfirmDialog'
import { MigratedOverridesPanel } from './opening-balances/MigratedOverridesPanel'
import { PlanForm } from './opening-balances/PlanForm'
import { VerifyDialog } from './opening-balances/VerifyDialog'
import { PlanVoidDialog } from './opening-balances/PlanVoidDialog'
import { SupplyControlTotalsDialog } from './opening-balances/SupplyControlTotalsDialog'
import {
  BATCH_STATUS_AR, CONTROL_STATUS_AR, CONTROL_UNIT_AR, KIND_AR, KIND_ORDER,
  PASTE_FIELDS, PASTE_UNIT_AR, PLAN_STATUS_AR, isBatchLocked, migrationErrorAr, pasteFindingAr, planMeasure,
} from './opening-balances/vocab'

/**
 * E-9 «الأرصدة الافتتاحية» — the migration workbench (phase-8 spec §2.5, §2.6, §2.8, §4, §5).
 *
 * The screen shows the SERVER's facts only: the batch as-of date, the plans per kind,
 * the control totals with their zero-tolerance status, the stored paste diff and the
 * migrated-override panel. It never recomputes a total, a difference or a money figure
 * (gate §2's source grep); every value is the string the server sent, rendered
 * through `<Num>`.
 *
 * The refusal the operator hits most often — adding a balance for a person whose
 * department has closed — is answered in Arabic naming the فروقات path (R-8), never
 * with the raw envelope.
 */

/** A pre-load placeholder only — every rendered count is the server's `kind_counts` (W3-13). */
const ZERO_KIND_COUNTS: Record<OpeningBalancePlanRow['kind'], number> = {
  advance_plan: 0, withheld_unvouchered: 0, suspense: 0, leave_balance: 0,
  ss_registered_wage: 0, hire_date: 0, in_flight_transfer: 0, open_review_item: 0,
}

// Stable empty refs so a not-yet-loaded read does not hand a fresh array to a child effect
// on every render (the supply dialog re-initialises when the reconciliation read arrives).
const NO_CONTROLS: MigrationControlTotalRow[] = []
const NO_REQUIRED_KEYS: OpeningBalanceRequiredControlKey[] = []

/** A person as the server names them; a raw ULID is never printed (copy law). */
function PersonName({ personId, className }: { personId: string | null; className?: string }) {
  const person = usePerson(personId ?? undefined)
  if (!personId) return <span className="text-slate-300">—</span>
  return <span className={className ?? 'text-slate-700'}>{person.data?.name_ar ?? '…'}</span>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search, setSearch] = useSearchParams()
  const [panelOpen, setPanelOpen] = useState(search.get('panel') === 'migrated-overrides')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [lastDiff, setLastDiff] = useState<OpeningBalancePasteDiffResponse | null>(null)
  const [lastApply, setLastApply] = useState<ApplyOpeningBalancePasteResponse | null>(null)
  // Which batch was posted in THIS session — resets when another batch is selected (A-6).
  const [postedBatchId, setPostedBatchId] = useState<string | null>(null)
  const [explainKey, setExplainKey] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [formPlan, setFormPlan] = useState<OpeningBalancePlanRow | null>(null)
  const [postOpen, setPostOpen] = useState(false)
  const [supplyOpen, setSupplyOpen] = useState(false)
  const [verifyTarget, setVerifyTarget] = useState<OpeningBalancePlanRow | null>(null)
  const [voidTarget, setVoidTarget] = useState<OpeningBalancePlanRow | null>(null)
  const [openLabel, setOpenLabel] = useState('دفعة ترحيل الأرصدة الافتتاحية')
  // The as-of defaults to the FIRST day of the current month (never a hard-coded date).
  const [openAsOf, setOpenAsOf] = useState(`${todayIso().slice(0, 7)}-01`)
  const [openSource, setOpenSource] = useState<'customer' | 'internal'>('customer')
  const [postResult, setPostResult] = useState<PostOpeningBalanceBatchResponse | null>(null)
  const [exportRunId, setExportRunId] = useState<string | null>(null)
  const [overridesPage, setOverridesPage] = useState(1)

  const me = useMe()
  const workbench = useOpeningBalanceWorkbench(search.get('batch'))
  const detail = workbench.data?.detail ?? null
  const meId = me.data?.user.id ?? null
  const perms = me.data?.permissions ?? []
  const can = (permission: string) => perms.includes(permission)
  // The panel reads `GET /overrides?migrated=true`, whose route requires
  // `payroll.override.read` (payroll-override.controller.ts:48); without it the toggle is
  // hidden and the query never fires (item 5).
  const canReadOverrides = can('payroll.override.read')
  const overridesQuery = useMigratedOverrides(overridesPage, OVERRIDE_PAGE_SIZE, panelOpen && canReadOverrides)
  const reasonCodesQuery = useReasonCodes('migration')
  const reasonCodes: ReasonCodeRow[] = reasonCodesQuery.data?.rows ?? []

  const batch = detail?.batch
  const batchId = batch?.id
  const plans = detail?.plans ?? []
  const controls = detail?.control_totals ?? NO_CONTROLS
  // A conservative screen rule, stricter than the server: the post route accepts EITHER
  // permission (`opening-balance.controller.ts:207`), and the service only refuses at the
  // end when an INTERNAL-source batch's caller lacks `.internal_close`
  // (opening-balance.service.ts:1916-1920). This screen still shows the control only to a
  // holder of the permission that matches the batch's own control source: a customer-source
  // batch needs `.post`; an internal one `.internal_close`.
  const canPost = batch
    ? can(batch.control_source === 'customer' ? 'payroll.opening_balance.post' : 'payroll.opening_balance.internal_close')
    : false
  const locked = isBatchLocked(batch, postedBatchId === batchId)

  const controlsByKey = new Map(controls.map((row) => [row.key, row]))
  // Void plans are excluded from the table and the batch's plan count (A-6), but every count
  // the screen STATES is the server's own (W3-13) — nothing here is summed in the browser.
  const activePlans = plans.filter((plan) => plan.status !== 'void')

  const reconciliation = useOpeningReconciliation(batchId)
  const kindCounts = reconciliation.data?.kind_counts
  const planCount = reconciliation.data?.plan_count ?? 0
  const mismatchCount = reconciliation.data?.mismatch_count ?? 0
  const pendingVerificationCount = reconciliation.data?.pending_verification_count ?? 0
  const requiredKeys = reconciliation.data?.required_keys ?? NO_REQUIRED_KEYS
  // A paste field/unit is a server token; the operator reads its Arabic label (copy law).
  const pasteFieldAr = (field: string) => PASTE_FIELDS.find((entry) => entry.field === field)?.labelAr ?? field
  const pasteUnitAr = (unit: string) => PASTE_UNIT_AR[unit] ?? unit

  const openBatch = useOpenOpeningBatch()
  const createPlan = useCreateOpeningPlan(batchId ?? '')
  const updatePlan = useUpdateOpeningPlan(batchId ?? '')
  const verifyPlan = useVerifyOpeningPlan(batchId ?? '')
  const voidPlan = useVoidOpeningPlan(batchId ?? '')
  const pasteDiff = usePasteOpeningDiff(batchId ?? '')
  const applyPaste = useApplyOpeningPaste(batchId ?? '')
  const reconcile = useReconcileOpeningBatch(batchId ?? '')
  const explain = useExplainControlTotal(batchId ?? '')
  const post = usePostOpeningBatch(batchId ?? '')
  const supply = useSupplyControlTotals(batchId ?? '')
  const voidOverride = useVoidMigratedOverride()
  const migrateRow = useMigrateOverrideRow()
  const approveMigration = useApproveOverrideMigration()
  const enqueueExport = useEnqueueReconciliationExport()
  const exportRun = useReportRun(exportRunId)

  const confirmVerify = (note: string) => {
    if (!verifyTarget) return
    verifyPlan.mutate({ planId: verifyTarget.id, note }, { onSuccess: () => setVerifyTarget(null) })
  }

  const confirmVoidPlan = (body: { reason_code_id: string; note: string }) => {
    if (!voidTarget) return
    voidPlan.mutate({ planId: voidTarget.id, body }, { onSuccess: () => setVoidTarget(null) })
  }

  const onPlanSubmit = (body: OpeningBalancePlanCreate) => {
    if (formPlan) updatePlan.mutate({ planId: formPlan.id, body }, { onSuccess: () => { setFormOpen(false); setFormPlan(null) } })
    else createPlan.mutate(body, { onSuccess: () => { setFormOpen(false); setFormPlan(null) } })
  }

  const onPreview = async (request: OpeningBalancePasteRequest) => {
    const result = await pasteDiff.mutateAsync(request)
    setLastDiff(result)
    setLastApply(null)
    return result
  }

  const onApply = async (diffId: string) => {
    const result = await applyPaste.mutateAsync({ diffId })
    return result
  }

  const planCols: Col<OpeningBalancePlanRow>[] = [
    {
      key: 'kind', header: 'النوع', sticky: true,
      render: (plan) => (
          <span className="font-bold text-slate-800">
            {KIND_AR[plan.kind]}
          <span data-testid="e9-plan-source-ref" data-source-ref={plan.source_ref} className="sr-only" />
          </span>
      ),
    },
    {
      key: 'person', header: 'الموظف',
      render: (plan) => <PersonName personId={plan.person_id} />,
    },
    {
      key: 'measure', header: 'القيمة', numeric: true, align: 'end',
      render: (plan) => {
        const measure = planMeasure(plan)
        if (measure.value == null) return <span className="text-slate-300">—</span>
        return <span className="flex items-center gap-1 justify-end"><Num value={measure.value} /><span className="text-[10px] text-slate-400">{measure.unit}</span></span>
      },
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (plan) => <Badge tone={plan.status === 'verified' ? 'emerald' : plan.status === 'posted' ? 'blue' : plan.status === 'void' ? 'slate' : 'amber'} dot>{PLAN_STATUS_AR[plan.status]}</Badge>,
    },
    {
      key: 'entry', header: 'أُدخلت بواسطة',
      render: (plan) => (
        <span className="text-[11px] text-slate-500">
          {plan.entered_by_display_name ?? '—'}
          {plan.verified_by && <span className="block text-[10px] text-emerald-700">تحقق: {plan.verified_by_display_name ?? '—'}</span>}
        </span>
      ),
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center',
      render: (plan) => (
        <span className="flex items-center gap-1 justify-center">
          {can('payroll.opening_balance.manage') && (
            <Button
              variant="ghost"
              data-testid="e9-plan-edit"
              disabled={locked || plan.status === 'void' || plan.status === 'posted'}
              onClick={() => { setFormPlan(plan); setFormOpen(true) }}
            >
              <Pencil className="w-3.5 h-3.5" /> تعديل
            </Button>
          )}
          {can('payroll.opening_balance.verify') && plan.status === 'entered' && (
            <Button
              variant="secondary"
              data-testid="e9-plan-verify"
              disabled={locked || plan.entered_by === meId}
              title={plan.entered_by === meId ? 'لا يمكن لمن أَدخل الخطة أن يتحقق منها' : 'تحقق أربع عيون'}
              onClick={() => { setVerifyTarget(plan) }}
            >
              <CircleCheckBig className="w-3.5 h-3.5" /> تحقق
            </Button>
          )}
          {can('payroll.opening_balance.manage') && plan.status !== 'void' && plan.status !== 'posted' && (
            <Button
              variant="danger"
              disabled={locked}
              onClick={() => { setVoidTarget(plan) }}
            >
              <Ban className="w-3.5 h-3.5" /> إلغاء
            </Button>
          )}
        </span>
      ),
    },
  ]

  const controlCols: Col<(typeof controls)[number]>[] = [
    {
      key: 'label', header: 'البند', sticky: true,
      render: (row) => <span className="font-bold text-slate-800">{row.label_ar}</span>,
    },
    {
      key: 'system', header: 'إجمالي النظام', numeric: true, align: 'end',
      render: (row) => row.system_value ? <span className="flex items-center gap-1 justify-end"><Num value={row.system_value} /><span className="text-[10px] text-slate-400">{CONTROL_UNIT_AR[row.unit]}</span></span> : <span className="text-slate-300">—</span>,
    },
    {
      key: 'control', header: 'إجمالي ضبط العميل', numeric: true, align: 'end',
      render: (row) => <span className="flex items-center gap-1 justify-end"><Num value={row.control_value} /><span className="text-[10px] text-slate-400">{CONTROL_UNIT_AR[row.unit]}</span></span>,
    },
    {
      key: 'difference', header: 'الفرق', numeric: true, align: 'end',
      render: (row) => row.difference == null ? <span className="text-slate-300">—</span> : <Num value={row.difference} bold tone={row.status === 'match' ? 'good' : row.status === 'mismatch' ? 'bad' : 'plain'} />,
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (row) => <Badge tone={row.status === 'match' ? 'emerald' : row.status === 'mismatch' ? 'red' : row.status === 'explained' ? 'amber' : 'slate'} dot>{CONTROL_STATUS_AR[row.status]}</Badge>,
    },
  ]

  const overrideRows = (overridesQuery.data as OverrideListResponse | undefined)?.rows ?? []

  return (
    <Page
      screen={screen}
      icon={<Scale className="w-4 h-4" />}
      actions={
        <>
          {batch && locked && <Badge tone="slate" dot>مقفل — الدفعة مُرحَّلة</Badge>}
          {batch && can('reporting.report.run') && (
            <Button
              variant="secondary"
              data-testid="e9-export-report"
              icon={<Download className="w-3.5 h-3.5" />}
              disabled={enqueueExport.isPending || exportRun.data?.status === 'queued' || exportRun.data?.status === 'running'}
              onClick={() => enqueueExport.mutateAsync({ batchId: batchId ?? '' }).then((result) => setExportRunId(result.run_id)).catch(() => undefined)}
            >
              تصدير التقرير
            </Button>
          )}
          {exportRunId && exportRun.data?.status === 'succeeded' && (
            <>
              <a
                data-testid="e9-export-pdf"
                href={`/api/report-runs/${exportRunId}/export/pdf`}
                className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" /> تنزيل PDF
              </a>
              <a
                data-testid="e9-export-xlsx"
                href={`/api/report-runs/${exportRunId}/export/xlsx`}
                className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" /> تنزيل Excel
              </a>
            </>
          )}
        </>
      }
      toolbar={
        <>
          {workbench.data && workbench.data.batches.rows.length > 0 && (
            <Field label="الدفعة">
              <Select
                data-testid="e9-batch-select"
                aria-label="الدفعة"
                value={batchId ?? ''}
                onChange={(event) => {
                  const params = new URLSearchParams(search)
                  params.set('batch', event.target.value)
                  setSearch(params)
                  setPostedBatchId(null)
                  setExportRunId(null)
                }}
              >
                {workbench.data.batches.rows.map((entry) => (
                  <option key={entry.id} value={entry.id}>{`${entry.label_ar} — ${fmtDate(entry.as_of_date)}`}</option>
                ))}
              </Select>
            </Field>
          )}
          {can('payroll.opening_balance.manage') && (
            <>
              <Button data-testid="e9-open-paste" variant="secondary" icon={<ClipboardPaste className="w-3.5 h-3.5" />} disabled={!batchId || locked} onClick={() => setPasteOpen(true)}>
                لصق من Excel
              </Button>
              <Button data-testid="e9-open-plan" variant="secondary" icon={<Wallet className="w-3.5 h-3.5" />} disabled={!batchId || locked} onClick={() => { setFormPlan(null); setFormOpen(true) }}>
                <Plus className="w-3.5 h-3.5" /> إدخال خطة
              </Button>
              <Button data-testid="e9-open-controls" variant="secondary" icon={<Scale className="w-3.5 h-3.5" />} disabled={!batchId || locked} onClick={() => { setSupplyOpen(true) }}>
                أرقام الضبط
              </Button>
              <Button data-testid="e9-reconcile" variant="secondary" icon={<ListChecks className="w-3.5 h-3.5" />} disabled={!batchId || locked || reconcile.isPending} onClick={() => reconcile.mutate()}>
                مطابقة
              </Button>
            </>
          )}
          {batch && canPost && (
            <Button data-testid="e9-post-batch" variant="danger" icon={<Lock className="w-3.5 h-3.5" />} disabled={!batchId || locked || (reconciliation.isSuccess && planCount === 0)} onClick={() => { setPostOpen(true) }}>
              ترحيل الدفعة
            </Button>
          )}
          {/* The panel lists `GET /overrides?migrated=true` (`payroll.override.read`), and
              its actions need their own permissions; without the read permission the toggle
              is hidden and the query never fires (item 5). */}
          {canReadOverrides && (can('audit.override.migrate') || can('audit.override.approve') || can('payroll.override.apply')) && (
            <Button
              data-testid="e9-migrated-overrides"
              variant="ghost"
              icon={<History className="w-3.5 h-3.5" />}
              onClick={() => {
                const next = !panelOpen
                setPanelOpen(next)
                const params = new URLSearchParams(search)
                if (next) params.set('panel', 'migrated-overrides')
                else params.delete('panel')
                setSearch(params, { replace: true })
              }}
            >
              تجاوزات مرحّلة
            </Button>
          )}
          {batch && (
            <span className="mr-auto flex items-center gap-2 text-[11px] text-slate-500">
              <Badge tone={batch.status === 'posted' ? 'slate' : batch.status === 'reconciled' ? 'emerald' : 'amber'} dot>{BATCH_STATUS_AR[batch.status]}</Badge>
              <span>تاريخ الأساس <Code className="font-bold text-slate-800">{fmtDate(batch.as_of_date)}</Code></span>
              <span>{batch.control_source === 'customer' ? 'ضبط العميل' : 'ضبط داخلي'}</span>
            </span>
          )}
        </>
      }
    >
      {workbench.isError && <Callout className="shrink-0" tone="red" title="تعذّر تحميل دفعات الترحيل">{migrationErrorAr(workbench.error, controlsByKey, requiredKeys)}</Callout>}
      {reconciliation.isError && <Callout className="shrink-0" tone="red" title="تعذّر تحميل أرقام المطابقة">{migrationErrorAr(reconciliation.error, controlsByKey, requiredKeys)}</Callout>}
      {reconcile.isError && <Callout className="shrink-0" tone="red" title="تعذّرت المطابقة">{migrationErrorAr(reconcile.error, controlsByKey, requiredKeys)}</Callout>}
      {enqueueExport.isError && (
        <Callout className="shrink-0" tone="red" title="تعذّر إعداد ملف التصدير">{migrationErrorAr(enqueueExport.error, controlsByKey, requiredKeys)}</Callout>
      )}
      {exportRun.data && Object.keys(exportRun.data.export_errors).length > 0 && (
        <Callout className="shrink-0" tone="red" title="تعذّر إعداد ملف التصدير">
          تعذّرت تهيئة {Object.keys(exportRun.data.export_errors).map((format) => (format === 'pdf' ? 'ملف PDF' : 'ملف Excel')).join(' و ')} — أعد المحاولة.
        </Callout>
      )}

      {workbench.data && !batchId && (
        <Card className="shrink-0" title="فتح دفعة ترحيل" icon={<Scale className="w-3.5 h-3.5" />}>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <Field label="تاريخ الأساس">
              <Input data-testid="e9-open-as-of" type="date" value={openAsOf} onChange={(event) => setOpenAsOf(event.target.value)} />
            </Field>
            <Field label="اسم الدفعة">
              <Input data-testid="e9-open-label" value={openLabel} onChange={(event) => setOpenLabel(event.target.value)} />
            </Field>
            <Field label="مصدر الضبط">
              <Select data-testid="e9-open-source" value={openSource} onChange={(event) => setOpenSource(event.target.value as 'customer' | 'internal')}>
                <option value="customer">ضبط العميل</option>
                <option value="internal">ضبط داخلي</option>
              </Select>
            </Field>
            <Button
              data-testid="e9-create-batch"
              variant="primary"
              disabled={openBatch.isPending}
              onClick={() => openBatch.mutate(
                { as_of_date: openAsOf, label_ar: openLabel, control_source: openSource },
                { onSuccess: (row) => setSearch({ batch: row.id }) },
              )}
            >
              فتح الدفعة
            </Button>
          </div>
          {openBatch.isError && <Callout className="mt-2" tone="red" title="تعذّر فتح الدفعة">{migrationErrorAr(openBatch.error)}</Callout>}
        </Card>
      )}

      {batch && (
        <>
          <div className="shrink-0 flex flex-wrap items-center gap-3">
            <span className="text-sm font-bold text-slate-800">{batch.label_ar}</span>
            <span className="text-[11px] text-slate-500">
              لأي موظف بلا خطة <span className="font-bold">تاريخ تعيين</span> لا يمكن لنهاية الخدمة أن تُحسب — الحد الأدنى الإلزامي للترحيل.
            </span>
          </div>

          <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard label="خطط الدفعة" value={<Num value={planCount} kind="int" bold />} icon={<Wallet className="w-4 h-4" />} tone="blue" context="خطط غير ملغاة" />
            <KpiCard label="بنود بانتظار التحقق" value={<Num value={pendingVerificationCount} kind="int" tone={pendingVerificationCount > 0 ? 'bad' : 'good'} bold />} icon={<ShieldCheck className="w-4 h-4" />} tone="amber" context="التحقق بيد مستخدم آخر" />
            <KpiCard label="فروقات مطابقة" value={<Num value={mismatchCount} kind="int" tone={mismatchCount > 0 ? 'bad' : 'good'} bold />} icon={<Scale className="w-4 h-4" />} tone={mismatchCount > 0 ? 'red' : 'emerald'} context="تسامح صفر" />
            <KpiCard label="مصدر الضبط" value={<span className="text-sm">{batch.control_source === 'customer' ? 'ضبط العميل' : 'ضبط داخلي'}</span>} icon={<Vault className="w-4 h-4" />} tone="purple" context={batch.customer_control_sheet_key ? 'مستند ضبط العميل مربوط' : 'لا يوجد مستند ضبط مربوط'} />
          </div>

          <Card
            className="shrink-0"
            title="الخطط الافتتاحية — حسب النوع"
            icon={<Wallet className="w-3.5 h-3.5" />}
            bodyClass="p-0"
            footer={
              <span className="flex items-center justify-between gap-2">
                <RowCount n={activePlans.length} label="خطة" />
                <span className="text-[10px] text-slate-500">تحقّق من كل خطة قبل المطابقة أو الشرح — إعادة التحقق تُصفّر تفسيرات الفروقات.</span>
              </span>
            }
          >
            <DataTable
              cols={planCols}
              rows={activePlans}
              rowKey={(plan) => plan.id}
              rowTestId="e9-plan-row"
              empty={workbench.isPending ? 'جارٍ تحميل الخطط…' : 'لا توجد خطط في هذه الدفعة بعد.'}
            />
          </Card>

          <Card
            className="shrink-0"
            title="المطابقة — إجمالي النظام مقابل ضبط العميل"
            icon={<Scale className="w-3.5 h-3.5" />}
            bodyClass="p-0"
            footer={
              <span className="flex items-center justify-between gap-2">
                <RowCount n={controls.length} label="بند مطابقة" />
                <span className="text-[10px] text-slate-500">انقر أي بند لشرح الفارق. التسامح صفر — الفارق يُفسَّر ولا يُتجاوَز.</span>
              </span>
            }
          >
            <DataTable
              cols={controlCols}
              rows={controls}
              rowKey={(row) => row.key}
              rowTestId="e9-control-row"
              onRowClick={locked || !can('payroll.opening_balance.explain') ? undefined : (row) => { if (row.status === 'mismatch') setExplainKey(row.key) }}
              empty={workbench.isPending ? 'جارٍ تحميل بنود المطابقة…' : 'لم تُسجَّل أرقام ضبط لهذه الدفعة بعد.'}
            />
          </Card>

          {(lastDiff || lastApply) && (
            <Card
              className="shrink-0"
              title="آخر لصق — الفروقات المطبَّقة"
              icon={<ClipboardPaste className="w-3.5 h-3.5" />}
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="border border-slate-200 rounded p-2.5">
                  <div className="micro">إجمالي النظام عن الصفوف</div>
                  <div className="mt-1 flex flex-col gap-0.5">
                    {lastDiff && Object.entries(lastDiff.computed_totals).map(([field, entry]) => (
                      <span key={field} className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-500">{pasteFieldAr(field)}</span>
                        <Code className="font-bold">{entry.value}</Code>
                        <span className="text-[10px] text-slate-400">{pasteUnitAr(entry.unit)}</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="border border-amber-300 bg-amber-50 rounded p-2.5">
                  <div className="micro">إجماليات الورقة — مهملة</div>
                  <div className="mt-1 flex flex-col gap-0.5">
                    {lastDiff && lastDiff.sheet_totals_ignored.map((total) => (
                      <span key={total.row_number} className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-500">{total.raw_text}</span>
                        {Object.entries(total.totals).map(([field, entry]) => (
                          <span key={field} className="flex items-center gap-1">
                            <Code className="font-bold">{entry.value}</Code>
                            <span className="text-[10px] text-slate-400">{pasteUnitAr(entry.unit)}</span>
                          </span>
                        ))}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="border border-slate-200 rounded p-2.5">
                  <div className="micro">نتيجة التطبيق</div>
                  <div className="mt-1 flex flex-col gap-1">
                    {lastApply && <span>أُنشئت <Num value={lastApply.applied_plan_count} kind="int" bold /> خطة.</span>}
                    {lastApply && lastApply.skipped.length > 0 && (
                      <ul className="space-y-0.5">
                        {lastApply.skipped.map((row) => (
                          <li key={row.row_number} className="text-[10px] text-red-700">
                            صف <Code>{row.row_number}</Code> ({row.job_number ?? '—'}): {row.errors.map((message, index) => pasteFindingAr(row.error_codes?.[index], message)).join('؛ ')}
                          </li>
                        ))}
                      </ul>
                    )}
                    {lastApply && lastApply.skipped.length === 0 && <span className="text-[10px] text-slate-500">لم يُستبعد أي صف.</span>}
                  </div>
                </div>
              </div>
            </Card>
          )}

          <Card className="shrink-0" title="بنود قيد الحركة عند لحظة الترحيل" icon={<ArrowLeftRight className="w-3.5 h-3.5" />}>
            <p className="text-[11px] text-slate-600">
              أي بند لم يُغلق قبل تاريخ الأساس يُرحَّل صراحةً (تحويل داخلي، سلفة بأقساط، أمانة موقوفة، رصيد إجازة، أجر ضمان، تاريخ تعيين) —
              وإلا اكتمل صمتاً كأنه لم يكن. الأنواع الثمانية أعلاه هي القائمة الكاملة.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {KIND_ORDER.map((kind) => (
                <span key={kind} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600">
                  {KIND_AR[kind]} <span className="num font-bold text-slate-800">{kindCounts?.[kind] ?? 0}</span>
                </span>
              ))}
            </div>
          </Card>

          {postResult && (
            <Callout className="shrink-0" tone="emerald" title="تم ترحيل الدفعة">
              أُنشئت <Num value={postResult.posted_plan_count} kind="int" bold /> خطة حقيقية في معاملة واحدة. لا تعديل بعد الترحيل — التصحيح مساره الفروقات.
            </Callout>
          )}

          <Card className="shrink-0" title="مرمزات الدفعة" icon={<CalendarClock className="w-3.5 h-3.5" />}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div><div className="micro">تاريخ الأساس</div><Code className="font-bold">{fmtDate(batch.as_of_date)}</Code></div>
              <div><div className="micro">فُتحت بواسطة</div><span className="text-slate-700">{batch.opened_by_display_name ?? '—'}</span></div>
              <div><div className="micro">أُغلقت بواسطة</div>{batch.closed_by ? <span className="text-slate-700">{batch.closed_by_display_name ?? '—'}</span> : <span className="text-slate-300">—</span>}</div>
              <div><div className="micro">ملاحظات</div><span className="text-slate-600">{batch.notes ?? '—'}</span></div>
            </div>
          </Card>
        </>
      )}

      {panelOpen && (
        <MigratedOverridesPanel
          open={panelOpen}
          rows={overrideRows}
          loading={overridesQuery.isPending}
          totalRowCount={overridesQuery.data?.total_row_count ?? 0}
          page={overridesPage}
          meId={meId}
          reasonCodes={reasonCodes}
          canVoid={can('payroll.override.apply')}
          canApprove={can('audit.override.approve')}
          canMigrate={can('audit.override.migrate')}
          busy={voidOverride.isPending || approveMigration.isPending || migrateRow.isPending}
          error={
            overridesQuery.isError ? migrationErrorAr(overridesQuery.error)
            : voidOverride.isError ? migrationErrorAr(voidOverride.error)
            : migrateRow.isError ? migrationErrorAr(migrateRow.error)
            : approveMigration.isError ? migrationErrorAr(approveMigration.error)
            : null
          }
          onClose={() => setPanelOpen(false)}
          onPage={setOverridesPage}
          onApprove={(approveMigrationId, reason) => approveMigration.mutate({ migrationId: approveMigrationId, reason })}
          onVoid={(id, body) => voidOverride.mutate({ id, body })}
          onMigrateRow={(input) => migrateRow.mutate({
            reason: input.reason,
            rows: [{
              // identity is resolved from the job number, never from a raw person id (R-16).
              job_number: input.jobNumber,
              kind: input.kind.replace('MIG-', '').toLowerCase().replaceAll('-', '_') as 'personal_rate' | 'ss_pot' | 'hold' | 'exempt' | 'inflight' | 'unexplained',
              reason_code_id: reasonCodes.find((reason) => reason.system_key === `migration.${input.kind.replace('MIG-', '').toLowerCase().replaceAll('-', '_')}`)?.id ?? '',
              computed_value: input.computedValue,
              applied_value: input.appliedValue,
              // The register row's own reference as the operator entered it — never an id
              // invented by the screen (item 7; R-16 requires a non-empty source_ref).
              source_ref: input.sourceRef,
              note: input.note,
              ...(input.ruleKind ? { rule_kind: input.ruleKind as 'rest_day_multiplier' | 'ph_multiplier' | 'ot_rule' | 'holiday_allowance', parameters: input.parameters ?? {} } : {}),
              ...(input.followUp ? { follow_up: 'identity.contract.amend' as const } : {}),
            }],
          }, { onSuccess: () => { /* W3-9: approve reads the migration id from the row, not from a session variable */ } })}
        />
      )}

      {batch && (
        <div className="shrink-0 flex items-center gap-2 text-[10px] text-slate-400">
          <span>مطابقة هذه الشاشة هي الضمانة الوحيدة ضد خطأ الإدخال اليدوي — لا يوجد فحص آخر.</span>
        </div>
      )}

      <PasteDialog
        open={pasteOpen}
        batchId={batchId ?? ''}
        locked={locked}
        onClose={() => setPasteOpen(false)}
        onPreview={onPreview}
        onApply={onApply}
        onDone={(diff, result) => { setLastDiff(diff); setLastApply(result) }}
      />

      {explainKey !== null && (
        <ExplainDrawer
          key={explainKey}
          open
          control={controlsByKey.get(explainKey) ?? null}
          reasonCodes={reasonCodes}
          busy={explain.isPending}
          error={explain.isError ? migrationErrorAr(explain.error, controlsByKey) : null}
          onClose={() => setExplainKey(null)}
          onSubmit={(key, body) => explain.mutate({ key, body }, { onSuccess: () => setExplainKey(null) })}
        />
      )}

      <VerifyDialog
        open={verifyTarget !== null}
        plan={verifyTarget}
        busy={verifyPlan.isPending}
        error={verifyPlan.isError ? migrationErrorAr(verifyPlan.error, controlsByKey) : null}
        onClose={() => setVerifyTarget(null)}
        onConfirm={confirmVerify}
      />

      <PlanVoidDialog
        open={voidTarget !== null}
        plan={voidTarget}
        reasonCodes={reasonCodes}
        busy={voidPlan.isPending}
        error={voidPlan.isError ? migrationErrorAr(voidPlan.error, controlsByKey) : null}
        onClose={() => setVoidTarget(null)}
        onConfirm={confirmVoidPlan}
      />

      {supplyOpen && <SupplyControlTotalsDialog
        open
        requiredKeys={requiredKeys}
        controls={controls}
        busy={supply.isPending}
        error={supply.isError ? migrationErrorAr(supply.error, controlsByKey) : null}
        onClose={() => setSupplyOpen(false)}
        onSubmit={(rows) => supply.mutate(rows, { onSuccess: () => setSupplyOpen(false) })}
      />}

      {formOpen && <PlanForm
        key={formPlan?.id ?? 'new-plan'}
        open={formOpen}
        plan={formPlan}
        defaultsKind="advance_plan"
        busy={createPlan.isPending || updatePlan.isPending}
        error={
          createPlan.isError ? migrationErrorAr(createPlan.error, controlsByKey)
          : updatePlan.isError ? migrationErrorAr(updatePlan.error, controlsByKey)
          : null
        }
        onClose={() => { setFormOpen(false); setFormPlan(null) }}
        onSubmit={onPlanSubmit}
      />}

      <PostConfirmDialog
        open={postOpen}
        counts={kindCounts ?? ZERO_KIND_COUNTS}
        mismatchCount={mismatchCount}
        reasonRequired
        locked={locked}
        busy={post.isPending}
        error={post.isError ? migrationErrorAr(post.error, controlsByKey, requiredKeys) : null}
        onClose={() => setPostOpen(false)}
        onConfirm={(reason) => post.mutate({ reason }, {
          onSuccess: (result) => { setPostResult(result); setPostedBatchId(batchId ?? null); setPostOpen(false) },
        })}
      />
    </Page>
  )
}
