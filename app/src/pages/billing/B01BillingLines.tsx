import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import { approvalChainsLinkFor } from '../../lib/approval-chain-scope'
import { ListOrdered, Play } from 'lucide-react'
import {
  BILLING_CLASSIFICATION_SOURCE_LABEL_AR,
  BILLING_LINE_STATUSES,
  BILLING_LINE_STATUS_LABEL_AR,
  BILLING_RUN_STATUS_LABEL_AR,
  HOLD_REASON_LABEL_AR,
  HOUR_CLASSES,
  HOUR_CLASS_LABEL_AR,
  RATE_SOURCE_LABEL_AR,
  SOURCE_KIND_LABEL_AR,
  UOM_LABEL_AR,
  billingRunResponseSchema,
} from '@tajwal/contracts'
import type {
  AttendanceApprovalReason,
  BillingLineListRow,
  BillingLineRow,
  BillingLineStatus,
  BillingTraceStep,
  ClassificationIncompleteDetails,
  CrossContractOverlapDetails,
  HourClass,
} from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import {
  useBillingLine,
  useBillingLines,
  useBillingReasonCodes,
  useBillingRun,
  useSetBillingLineBillable,
  useStartBillingRun,
} from '../../api/billing-lines'
import { useAllCommercialContracts, useClients } from '../../api/org'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { usePage } from '../../api/query-plumbing'
import { businessToday, currentPeriod } from '../../lib/business-date'
import { fmtDate } from '../../lib/format'
import { Badge } from '../../ui/Badge'
import {
  CLASSIFICATION_GAP_LABEL_AR,
  CLASSIFICATION_GAP_TONE_AR,
} from '../../lib/classification-gap-label'
import { Callout, Card, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Field, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Code, Num } from '../../ui/Num'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { WhyThisNumber, type TraceDisplayStep } from '../../ui/Trace'
import { Button } from '../../ui/Button'
import { Pager } from '../../ui/Pager'
import type { ScreenDef } from '../../nav/screens'

function billingTraceSteps(line: BillingLineRow, trace: BillingTraceStep[]): TraceDisplayStep[] {
  const sourceSteps = trace.filter((step) => step.kind === 'input')
  const rateSteps = trace.filter((step) => step.kind === 'formula')
  const steps: TraceDisplayStep[] = []

  if (sourceSteps.length > 0 || trace.length === 0) {
    steps.push({
      layer: 'مدخل',
      label: 'مصدر البند',
      detail: `${SOURCE_KIND_LABEL_AR[line.source_kind]} · ${BILLING_CLASSIFICATION_SOURCE_LABEL_AR[line.classification_source]}`,
    })
    steps.push({
      layer: 'مدخل',
      label: 'الصنف والكمية المصنّفة',
      detail: HOUR_CLASS_LABEL_AR[line.hour_class],
      value: line.quantity ?? undefined,
      unit: line.quantity === null ? undefined : UOM_LABEL_AR[line.uom],
    })
  }

  if (trace.some((step) =>
    step.kind === 'input'
    && step.label === 'accepted_unauthorised overtime → regular rate'
    && step.from.startsWith('review_queue_item:'),
  )) {
    steps.push({
      layer: 'مدخل',
      label: 'معالجة الساعات الإضافية',
      detail: 'عمل إضافي غير مفوَّض — يُفوتر بالسعر العادي',
    })
  }

  if (rateSteps.length > 0 || line.rate_source !== null) {
    steps.push({
      layer: 'قالب',
      label: 'خطوة تحديد السعر',
      detail: line.rate_source === null ? 'لم يُحدَّد سعر' : RATE_SOURCE_LABEL_AR[line.rate_source],
      value: line.unit_rate ?? undefined,
      unit: line.unit_rate === null ? undefined : 'د.أ',
    })
  }

  if (line.hold_reason !== null) {
    steps.push({
      layer: 'تجاوز',
      label: 'سبب الاحتجاز',
      detail: HOLD_REASON_LABEL_AR[line.hold_reason],
    })
  }

  steps.push({
    layer: 'ناتج',
    label: 'المبلغ',
    value: line.amount ?? undefined,
    unit: line.amount === null ? undefined : 'د.أ',
  })
  return steps
}

const APPROVAL_REASON_LABEL_AR: Record<Exclude<AttendanceApprovalReason, 'approved'>, string> = {
  unsigned: 'كشف غير موقّع',
  no_sheet: 'لم يُفتح الكشف',
  in_chain: 'بانتظار المحطة',
  returned: 'أُعيد إلى المحطة',
  no_chain: 'بلا سلسلة اعتماد سارية',
  no_department: 'سجل بلا قسم — لا كشف يومي له',
  changed_after_approval: 'تغيّر بعد اكتمال الاعتماد',
  changed_since_run_start: 'تغيّر الكشف بعد احتساب الدفعة — أعِد احتساب دفعة جديدة',
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod())
  const [contractChoice, setContractChoice] = useState<string | null>(null)
  const [hourClass, setHourClass] = useState<HourClass | ''>('')
  const [status, setStatus] = useState<BillingLineStatus | ''>('')
  const [billable, setBillable] = useState<'all' | 'true' | 'false'>('all')
  const [traceLineId, setTraceLineId] = useState<string | null>(null)
  const [billableTarget, setBillableTarget] = useState<BillingLineRow | null>(null)
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  const [runId, setRunId] = useState<string | null>(null)
  const { page, limit, setPage, resetPage } = usePage('billing-lines')

  const asOf = period ? `${period}-01` : businessToday()
  const contractsQuery = useAllCommercialContracts({ as_of: asOf, page: 1, limit: 50 })
  const contracts = contractsQuery.data?.rows ?? []
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clientNames = new Map((clientsQuery.data?.rows ?? []).map((row) => [row.id, row.name_ar]))
  const selectedContractId = contractChoice === null ? contracts[0]?.id ?? '' : contractChoice
  const controlContractId = contractChoice === null ? contracts[0]?.id ?? '' : contractChoice

  // R-31: an unfiltered line read starts before the optional contract picker resolves.
  const linesQuery = useBillingLines({
    page,
    limit,
    contract: selectedContractId || undefined,
    period: period || undefined,
    hour_class: hourClass || undefined,
    status: status || undefined,
    billable: billable === 'all' ? undefined : billable === 'true',
  })
  const rows = linesQuery.data?.rows ?? []
  const totals = linesQuery.data?.totals
  const meQuery = useMe()
  const permissions = meQuery.data?.permissions ?? []
  const canSetBillable = permissions.includes('billing.billing_line.set_billable')
  const canStartRun = permissions.includes('billing.run.start')
  const canReadApprovalChains = permissions.includes('workflow.approval_chain.read')

  const traceQuery = useBillingLine(traceLineId)
  const setBillableMutation = useSetBillingLineBillable()
  const startRunMutation = useStartBillingRun()
  const runQuery = useBillingRun(runId)
  const reasonCodesQuery = useBillingReasonCodes(Boolean(billableTarget) && canSetBillable)
  const reasonCodes = reasonCodesQuery.data?.rows ?? []

  const classTotals = useMemo(
    () => HOUR_CLASSES.flatMap((value) => {
      const amount = totals?.by_hour_class[value]
      return amount === undefined ? [] : [{ value, label: HOUR_CLASS_LABEL_AR[value], amount }]
    }),
    [totals],
  )

  const lineColumns: Col<BillingLineListRow>[] = [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      render: (row) => row.person_name_ar ?? '—',
    },
    { key: 'day', header: 'اليوم', render: (row) => row.entry_date ?? '—' },
    {
      key: 'class',
      header: 'الصنف',
      render: (row) => <Badge tone="slate">{HOUR_CLASS_LABEL_AR[row.hour_class]}</Badge>,
    },
    {
      key: 'quantity',
      header: 'الكمية',
      numeric: true,
      render: (row) => row.quantity === null
        ? '—'
        : <span><Num value={row.quantity} kind="hours" /> <span className="text-slate-500">{UOM_LABEL_AR[row.uom]}</span></span>,
    },
    {
      key: 'rate',
      header: 'السعر',
      numeric: true,
      render: (row) => row.unit_rate === null ? '—' : <Num value={row.unit_rate} kind="money" />,
    },
    {
      key: 'amount',
      header: 'المبلغ',
      numeric: true,
      render: (row) => {
        const trace = traceQuery.data?.line.id === row.id ? traceQuery.data.trace : []
        const steps = traceQuery.isPending && traceLineId === row.id
          ? [{ layer: 'مدخل' as const, label: 'جارٍ تحميل التفاصيل' }]
          : billingTraceSteps(row, trace)
        return (
          <WhyThisNumber
            value={row.amount}
            kind="money"
            steps={steps}
            stepTestId={TESTIDS.b1.acceptedUnauthorisedTraceStep}
            onOpen={() => setTraceLineId(row.id)}
          />
        )
      },
    },
    {
      key: 'status',
      header: 'الحالة',
      render: (row) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={row.status === 'held' ? 'amber' : row.status === 'invoiced' ? 'emerald' : 'slate'}>
            {BILLING_LINE_STATUS_LABEL_AR[row.status]}
          </Badge>
          {row.hold_reason && <Badge tone="red">{HOLD_REASON_LABEL_AR[row.hold_reason]}</Badge>}
        </div>
      ),
    },
    {
      key: 'billable',
      header: 'قابل للفوترة',
      align: 'center',
      render: (row) => canSetBillable && row.status === 'draft' ? (
        <Button variant="ghost" onClick={() => {
          setBillableTarget(row)
          setReasonCodeId('')
          setNote('')
        }}>
          {row.billable ? 'نعم' : 'لا'}
        </Button>
      ) : <Badge tone={row.billable ? 'emerald' : 'slate'}>{row.billable ? 'نعم' : 'لا'}</Badge>,
    },
  ]

  const closeBillableModal = () => {
    setBillableTarget(null)
    setReasonCodeId('')
    setNote('')
  }

  const submitBillable = () => {
    if (!billableTarget || !reasonCodeId) return
    setBillableMutation.mutate(
      {
        lineId: billableTarget.id,
        body: {
          billable: !billableTarget.billable,
          reason_code_id: reasonCodeId,
          note: note.trim() || null,
        },
      },
      { onSuccess: closeBillableModal },
    )
  }

  const startRun = () => {
    if (!selectedContractId || !period) return
    startRunMutation.mutate(
      { scope: { commercial_contract_id: selectedContractId }, period },
      { onSuccess: (result) => setRunId(result.run_id) },
    )
  }

  // PD-543: a run over a missing or stale day classification is refused with the gaps.
  const startError = startRunMutation.error
  const classificationRefusal = startError?.code === 'ClassificationIncomplete'
    ? startError.details as ClassificationIncompleteDetails
    : null
  const overlapRefusal = startError?.code === 'CrossContractOverlapUnresolved'
    ? startError.details as CrossContractOverlapDetails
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
  const classificationGapCols: Col<ClassificationIncompleteDetails['gaps'][number]>[] = [
    {
      key: 'person',
      header: 'الموظف / العقد',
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
      // PD-673 R10: the billing refusal has NO override, so this row is the only instruction the
      // operator gets. It must therefore say what to do, which is why the server sends
      // `message_ar` and the screen shows it instead of inventing advice per row.
      key: 'action',
      header: 'المطلوب',
      render: (gap) =>
        gap.message_ar ? (
          <span className="text-[10px] text-amber-800">{gap.message_ar}</span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
  ]

  const run = runQuery.data ? billingRunResponseSchema.parse(runQuery.data) : null
  const runStatusLabel = run ? BILLING_RUN_STATUS_LABEL_AR[run.status] : null
  return (
    <Page
      screen={screen}
      icon={<ListOrdered className="w-4 h-4" />}
      actions={canStartRun ? (
        <Button
          data-testid="b1-run"
          variant="primary"
          icon={<Play className="w-3.5 h-3.5" />}
          disabled={!selectedContractId || !period || startRunMutation.isPending}
          onClick={startRun}
        >
          {startRunMutation.isPending ? 'جارٍ بدء الفوترة…' : 'تشغيل الفوترة'}
        </Button>
      ) : undefined}
      toolbar={(
        <>
          <Control label="العقد">
            <ControlSelect data-testid="b1-contract" value={controlContractId} onChange={(event) => { setContractChoice(event.target.value); resetPage() }}>
              <option value="">كل العقود</option>
              {contracts.map((contract) => <option key={contract.id} value={contract.id}>{commercialContractLabel(contract, clientNames.get(contract.client_id) ?? 'عقد تجاري', contracts)}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الفترة">
            <input
              data-testid="b1-period"
              aria-label="الفترة"
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0"
              type="month"
              value={period}
              onChange={(event) => { setPeriod(event.target.value); resetPage() }}
            />
          </Control>
          <Control label="صنف الساعات">
            <ControlSelect value={hourClass} onChange={(event) => { setHourClass(event.target.value as HourClass | ''); resetPage() }}>
              <option value="">كل الأصناف</option>
              {HOUR_CLASSES.map((value) => <option key={value} value={value}>{HOUR_CLASS_LABEL_AR[value]}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
            <ControlSelect value={status} onChange={(event) => { setStatus(event.target.value as BillingLineStatus | ''); resetPage() }}>
              <option value="">كل الحالات</option>
              {BILLING_LINE_STATUSES.map((value) => <option key={value} value={value}>{BILLING_LINE_STATUS_LABEL_AR[value]}</option>)}
            </ControlSelect>
          </Control>
          <Control label="قابل للفوترة">
            <ControlSelect value={billable} onChange={(event) => { setBillable(event.target.value as 'all' | 'true' | 'false'); resetPage() }}>
              <option value="all">الكل</option>
              <option value="true">نعم</option>
              <option value="false">لا</option>
            </ControlSelect>
          </Control>
        </>
      )}
    >
      {runStatusLabel && run && (
        <Callout data-testid="b1-run-status" tone={run.status === 'failed' || run.counts.approval_incomplete > 0 ? 'red' : 'blue'} title={runStatusLabel}>
          <div>
            سجلات: <Num value={run.counts.records} kind="int" /> · محتجزة: <Num value={run.counts.held} kind="int" /> · بلا سعر: <Num value={run.counts.no_rate} kind="int" />
          </div>
          {run.counts.approval_incomplete > 0 && (
            <div data-testid={TESTIDS.b1.billingApprovalIncomplete} className="mt-1 font-semibold">
              اعتماد الكشوف اليومية غير مكتمل: <Num value={run.counts.approval_incomplete} kind="int" />
              {' · '}
              {Object.entries(run.counts.approval_incomplete_by_reason)
                .filter(([, count]) => count > 0)
                .map(([reason, count]) => `${APPROVAL_REASON_LABEL_AR[reason as Exclude<AttendanceApprovalReason, 'approved'>]}: ${count}`)
                .join(' · ')}
            </div>
          )}
          {run.counts.approval_no_chain_departments.length > 0 && (
            <ul data-testid={TESTIDS.b1.approvalNoChainDepartments} className="mt-1 space-y-0.5 text-[11px]">
              {run.counts.approval_no_chain_departments.map((department) => (
                <li key={department.department_id} data-testid={TESTIDS.b1.approvalNoChainDepartment} className="flex flex-wrap items-center gap-2">
                  <span>{department.department_name_ar} ({department.site_name_ar}): <Num value={department.day_count} kind="int" /></span>
                  {canReadApprovalChains && (
                    <Link className="font-semibold text-blue-700 underline" to={approvalChainsLinkFor({ departmentId: department.department_id, clientId: department.client_id })}>
                      إعداد سلسلة الاعتماد
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Callout>
      )}
      {linesQuery.error && <Callout tone="red" title="تعذّر تحميل سطور الفوترة">{linesQuery.error.messageAr || 'حاول تحديث الصفحة.'}</Callout>}
      {traceLineId && traceQuery.error && <Callout tone="red" title="تعذّر تحميل تفاصيل المبلغ">{traceQuery.error.messageAr || 'حاول فتح التفاصيل مرة أخرى.'}</Callout>}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        {classTotals.map((entry) => (
          <KpiCard
            key={entry.value}
            label={entry.label}
            value={<Num value={entry.amount} kind="money" />}
            tone="blue"
          />
        ))}
        {totals && <KpiCard label="إجمالي الإيراد" value={<Num value={totals.revenue} kind="money" />} tone="emerald" />}
        {totals && <KpiCard label="غير مفوترة" value={<Num value={totals.unbilled} kind="money" />} tone="amber" />}
      </div>

      <Card
        title="سطور الفوترة"
        icon={<ListOrdered className="w-3.5 h-3.5" />}
        refId="FR-BIL-1"
        dense
        className="flex-1 min-h-0"
        footer={
          (linesQuery.data?.total_row_count ?? 0) > limit ? (
            <Pager
              page={page}
              limit={limit}
              totalRowCount={linesQuery.data?.total_row_count ?? 0}
              onPage={setPage}
            />
          ) : undefined
        }
      >
        <DataTable
          cols={lineColumns}
          rows={rows}
          rowKey={(row) => row.id}
          footer
          totalRowCount={linesQuery.data?.total_row_count}
          countLabel="بند"
        />
      </Card>

      {canStartRun && classificationRefusal && (
        <Callout tone="red" title="لا يمكن تشغيل الفوترة">
          <div data-testid={TESTIDS.b1.billingClassificationRefusal} className="space-y-2">
            <div className="font-semibold">
              تصنيف أيام الدوام غير مكتمل لهذا الشهر: <Num value={classificationRefusal.missing} kind="int" bold /> يوم بلا تصنيف
              و<Num value={classificationRefusal.stale} kind="int" bold /> يوم تصنيفه قديم. لا تُفوتَر أيام الشهر حتى يكتمل تصنيفها.
            </div>
            {classificationRefusal.gaps.length > 0 && (
              <div className="max-h-52 overflow-auto rounded border border-red-200 bg-white">
                <DataTable
                  cols={classificationGapCols}
                  rows={classificationRefusal.gaps}
                  rowKey={(gap) => gap.attendance_record_id ?? `${gap.contract}-${gap.date}`}
                  countLabel="يوم ناقص أو قديم"
                />
              </div>
            )}
          </div>
        </Callout>
      )}
      {canStartRun && overlapRefusal && (
        <Callout tone="red" title="لا يمكن تشغيل الفوترة حتى إصلاح تداخل الحضور">
          <div data-testid={TESTIDS.b1.overlapRefusal} className="space-y-2">
            <p>صحّح الفترة على أحد العقود من شاشة الدوام، ثم أعد تشغيل التصنيف. لا يمكن تجاوز هذا الحظر.</p>
            <DataTable
              cols={overlapColumns}
              rows={overlapRefusal.person_days}
              rowKey={(day) => `${day.queue_item_id}-${day.entry_date}`}
              countLabel="يوم متداخل"
            />
            {overlapRefusal.additional_blockers && overlapRefusal.additional_blockers.length > 0 ? (
              <div className="rounded border border-amber-200 bg-amber-50 p-2 text-sm text-amber-950">
                <div className="font-semibold">موانع أخرى في سجلات نطاق الفوترة</div>
                <ul className="mt-1 list-inside list-disc">
                  {overlapRefusal.additional_blockers.map((blocker, index) => {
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
      )}
      {canStartRun && startError && !classificationRefusal && !overlapRefusal && (
        <Callout tone="red" title="تعذّر بدء الفوترة">{startError.messageAr || 'حاول مرة أخرى.'}</Callout>
      )}
      {canStartRun && runQuery.error && <Callout tone="red" title="تعذّر متابعة التشغيل">{runQuery.error.messageAr || 'حاول تحديث الصفحة.'}</Callout>}

      <Modal
        open={billableTarget !== null}
        onClose={closeBillableModal}
        title={billableTarget?.billable ? 'إيقاف الفوترة عن السطر' : 'السماح بفوترة السطر'}
        icon={<ListOrdered className="w-4 h-4" />}
        refId="FR-BIL-4"
        footer={(
          <>
            <Button onClick={closeBillableModal}>إلغاء</Button>
            <Button
              variant="primary"
              disabled={!reasonCodeId || setBillableMutation.isPending}
              onClick={submitBillable}
            >
              {setBillableMutation.isPending ? 'جارٍ الحفظ…' : 'حفظ'}
            </Button>
          </>
        )}
      >
        <Field label="السبب" required error={reasonCodesQuery.error?.messageAr}>
          <Select value={reasonCodeId} onChange={(event) => setReasonCodeId(event.target.value)} required>
            <option value="">اختر سبباً</option>
            {reasonCodes.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة" hint="اختياري">
          <Textarea value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {setBillableMutation.error && <Callout tone="red">{setBillableMutation.error.messageAr || 'تعذّر حفظ التغيير.'}</Callout>}
      </Modal>
    </Page>
  )
}
