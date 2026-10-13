import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarCheck2, CheckCircle2, History as HistoryIcon, Users, XCircle } from 'lucide-react'
import type { ApprovalActionHistoryRow, AttendanceSegment, ClientPortalSheet, ClientSheetRow } from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import { useWorkflowReasonCodes } from '../../api/approval-routing'
import { useAct, useBatchApprove, useClientDepartments, useClientSheet, useHistory, useReject } from '../../api/portal'
import type { ApiError } from '../../api/client'
import { ApprovalPath } from '../../ui/ApprovalPath'
import { ApprovalChanges } from '../../ui/ApprovalChanges'
import { ApprovalRoutePicker, approvalRouteStatus } from '../../ui/ApprovalRoutePicker'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout, Card, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Field, Select, Textarea } from '../../ui/Field'
import { IconButton } from '../../ui/Button'
import { Drawer, Modal } from '../../ui/Modal'
import { Num } from '../../ui/Num'
import { Control, Page } from '../../ui/Page'
import { Segmented } from '../../ui/Tabs'
import { fmtDate, fmtDateTime, MONTHS_AR, daysInMonth } from '../../lib/format'
import { businessToday, currentPeriod, periodParts, shiftPeriod, shiftBusinessDate, toBusinessDateTimeLocal } from '../../lib/business-date'
import { SEGMENT_ORIGIN_AR } from '../../lib/segment-origin'
import { reasonGiven } from '../../lib/reason-text'
import { TESTIDS } from '../../testids'
import type { ScreenDef } from '../../nav/screens'

type Kind = 'daily' | 'monthly'
const ACTION_AR: Record<string, string> = { submit: 'إعادة إرسال', approve: 'اعتماد', reject: 'إرجاع' }

function yesterday(): string { return shiftBusinessDate(businessToday(), -1) }
function rangeFor(period: string): { date_from: string; date_to: string } {
  const { year, month } = periodParts(period)
  return { date_from: `${period}-01`, date_to: `${period}-${String(daysInMonth(year, month)).padStart(2, '0')}` }
}

function returnTarget(sheet: ClientPortalSheet): string {
  const active = [...sheet.path].filter((step) => step.popped_at === null).sort((a, b) => a.ordinal - b.ordinal)
  const currentIndex = active.map((step) => step.station_id).lastIndexOf(sheet.action_station_id ?? sheet.current_station_id ?? '')
  const previousGroup = active.slice(0, currentIndex).at(-1)?.group_id
  const prior = previousGroup ? active.filter((step) => step.group_id === previousGroup) : []
  const names = prior.map((step) => sheet.chain_stations.find((station) => station.station_id === step.station_id)?.role_name_ar).filter((name): name is string => !!name)
  return names.length ? names.join(' + ') : 'المُعِدّ'
}

function errorArabic(error: ApiError | null | undefined, fallback: string): string {
  return error?.messageAr || fallback
}

/** An arrival instant as the Asia/Amman wall clock `HH:MM` — never the browser's zone. */
function fmtClock(iso: string): string {
  return toBusinessDateTimeLocal(new Date(iso)).slice(11)
}

/**
 * PD-673 R1/D2 — ONE segment: its two Amman clocks and its ORIGIN in words, beside the
 * hours it produced. The origin map is the shared one (`lib/segment-origin.ts`) so this
 * screen and T-1/T-4/T-6/T-8 cannot disagree about the same word; the enum key and the
 * row's own `pair_id` are never rendered text — the id rides a `data-row-key` (this
 * file's convention for an opaque test handle).
 */
function WorkerSegment({ segment, segmentTestId, originTestId }: {
  segment: AttendanceSegment
  segmentTestId: string
  originTestId: string
}) {
  return (
    <div data-testid={segmentTestId} data-row-key={segment.pair_id} className="flex flex-wrap items-center gap-x-2 text-[10px]">
      <span className="num font-bold text-slate-700">
        {fmtClock(segment.in_at)}<span className="px-0.5 text-slate-400">–</span>{fmtClock(segment.out_at)}
      </span>
      <span data-testid={originTestId} className="text-slate-500">{SEGMENT_ORIGIN_AR[segment.origin]}</span>
    </div>
  )
}

/** The three testids the segments column needs — the structural minimum, because `id` at
 *  the call site is C-1's or C-2's block and the two are not assignable to each other. */
type SegmentTestIds = { workerSegments: string; workerSegment: string; workerSegmentOrigin: string }

function workerColumns(id: SegmentTestIds): Col<ClientSheetRow>[] {
  const columns: Col<ClientSheetRow>[] = [
    { key: 'person', header: 'العامل', render: (row) => row.person_display_name },
    { key: 'date', header: 'التاريخ', render: (row) => fmtDate(row.entry_date) },
    { key: 'hours', header: 'الساعات', numeric: true, render: (row) => <Num value={row.payable_seconds / 3600} kind="hours" bold /> },
    // The hours alone are a claim; the segments beside them are the evidence, and the
    // ORIGIN on each keeps an accepted roster suggestion visibly «accepted by a supervisor».
    {
      key: 'segments',
      header: 'مصدر الساعات',
      render: (row) => row.segments.length
        ? (
          <div data-testid={id.workerSegments} className="space-y-0.5">
            {row.segments.map((segment) => (
              <WorkerSegment key={segment.pair_id} segment={segment} segmentTestId={id.workerSegment} originTestId={id.workerSegmentOrigin} />
            ))}
          </div>
        )
        : <span className="text-slate-400">—</span>,
    },
    { key: 'flags', header: 'العلامات', render: (row) => row.flags.length ? <div className="space-y-1">{row.flags.map((flag, index) => <Badge key={`${flag.flag}-${index}`} tone="amber">{flag.reason_ar}</Badge>)}</div> : <span className="text-emerald-800">لا استثناء</span> },
  ]
  return columns.map((column) => ({ ...column, className: `${column.className ?? ''} text-sm` }))
}

export function ClientApprovalPage({ screen, kind }: { screen: ScreenDef; kind: Kind }) {
  const id = kind === 'daily' ? TESTIDS.c1 : TESTIDS.c2
  const [searchParams, setSearchParams] = useSearchParams()
  const me = useMe()
  const permissions = me.data?.permissions ?? []
  const canView = permissions.includes('portals.client.view')
  const canAct = permissions.includes('portals.client.act')
  const canBatch = permissions.includes('portals.client.batch')
  const departmentsQuery = useClientDepartments(canView)
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])
  const [manualDepartment, setManualDepartment] = useState(() => searchParams.get('department_id') ?? '')
  const departmentId = manualDepartment || departments[0]?.id
  const department = departments.find((row) => row.id === departmentId)
  const [date, setDate] = useState(() => searchParams.get(kind === 'daily' ? 'date' : 'period') ?? (kind === 'daily' ? yesterday() : currentPeriod()))
  const [withReceipt, setWithReceipt] = useState(false)
  const sheetQuery = useClientSheet(kind, departmentId, date, canView, withReceipt)
  const data = sheetQuery.data
  const sheetRows = data?.rows ?? []
  const sheets = data?.sheets ?? []
  const reasonQuery = useWorkflowReasonCodes('client', canAct)
  const reasonRows = reasonQuery.data?.rows ?? []

  const act = useAct()
  const batchApprove = useBatchApprove()
  const reject = useReject()
  const [approveTarget, setApproveTarget] = useState<ClientPortalSheet | null>(null)
  const [rejectTarget, setRejectTarget] = useState<ClientPortalSheet | null>(null)
  const [historyTarget, setHistoryTarget] = useState<ClientPortalSheet | null>(null)
  const [historyPage, setHistoryPage] = useState(1)
  const [route, setRoute] = useState<string[]>([])
  const [rejectReasonId, setRejectReasonId] = useState('')
  const [rejectNote, setRejectNote] = useState('')
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchStationId, setBatchStationId] = useState('')
  const [batchReason, setBatchReason] = useState('')
  const history = useHistory('daily_sheet', historyTarget?.daily_sheet_id, { page: historyPage, limit: 100 }, canView)

  const activeSheets = sheets.filter((sheet) => sheet.at_client_station)
  const approvableCount = data?.batch_options.reduce((sum, option) => sum + option.expected_count, 0) ?? 0
  const selectedRejectReason = reasonRows.find((row) => row.id === rejectReasonId)
  const requiresNote = selectedRejectReason?.requires_note === true
  const canConfirmReject = Boolean(rejectTarget?.action_station_id && rejectReasonId && (!requiresNote || reasonGiven(rejectNote)) && !reject.isPending)

  const selectedBatchOption = data?.batch_options.find((option) => option.station_id === batchStationId)
    ?? data?.batch_options.find((option) => option.expected_count > 0)
    ?? null
  const batchSample = selectedBatchOption
    ? activeSheets.find((sheet) => sheet.action_station_id === selectedBatchOption.station_id)
    : undefined
  const approveRouteStatus = approvalRouteStatus(approveTarget?.chain_stations ?? [], approveTarget?.route_options ?? [], approveTarget?.action_station_id ?? null, route)
  const batchRouteStatus = approvalRouteStatus(batchSample?.chain_stations ?? [], batchSample?.route_options ?? [], selectedBatchOption?.station_id ?? null, route)
  const sheetColumns = useMemo(() => workerColumns(id), [id])

  function openApprove(sheet: ClientPortalSheet) {
    act.reset()
    setRoute([])
    setApproveTarget(sheet)
  }

  function confirmApprove() {
    if (!approveTarget?.action_station_id || !canAct) return
    const requiresSecond = Boolean(approveTarget.dual_progress && approveTarget.dual_progress.received + 1 < approveTarget.dual_progress.required)
    if (!requiresSecond && !approveRouteStatus.complete) return
    act.mutate({
      stationId: approveTarget.action_station_id,
      body: { subject_kind: 'daily_sheet', subject_ref: approveTarget.daily_sheet_id, decision: 'approve', route: requiresSecond ? [] : route, note: null },
    }, { onSuccess: () => setApproveTarget(null) })
  }

  function openReject(sheet: ClientPortalSheet) {
    reject.reset()
    setRejectReasonId('')
    setRejectNote('')
    setRejectTarget(sheet)
  }

  function confirmReject() {
    if (!rejectTarget?.action_station_id || !canConfirmReject || !canAct) return
    reject.mutate({
      subjectKind: 'daily_sheet',
      subjectRef: rejectTarget.daily_sheet_id,
      body: { station_id: rejectTarget.action_station_id, reason_code_id: rejectReasonId, note: rejectNote.trim() || null },
    }, { onSuccess: () => setRejectTarget(null) })
  }

  function beginBatch() {
    batchApprove.reset()
    setBatchReason('')
    setRoute([])
    setBatchStationId('')
    setWithReceipt(true)
    setBatchOpen(true)
  }

  function confirmBatch() {
    if (!departmentId || !selectedBatchOption || !batchReason.trim() || !selectedBatchOption.view_receipt_id || !canBatch || !batchRouteStatus.complete) return
    const scope = kind === 'daily' ? { date_from: date, date_to: date } : rangeFor(date)
    batchApprove.mutate({
      stationId: selectedBatchOption.station_id,
      body: {
        scope: { department_id: departmentId, ...scope },
        filter: { exclude_flagged: true },
        expected_count: selectedBatchOption.expected_count,
        reason: batchReason.trim(),
        route,
        view_receipt_id: selectedBatchOption.view_receipt_id,
      },
    }, { onSuccess: () => { setBatchOpen(false); setWithReceipt(false) } })
  }

  function moveDate(delta: -1 | 1) {
    setDate((value) => {
      const nextDate = kind === 'daily' ? shiftBusinessDate(value, delta) : shiftPeriod(value, delta)
      const next = new URLSearchParams(searchParams)
      next.set(kind === 'daily' ? 'date' : 'period', nextDate)
      if (departmentId) next.set('department_id', departmentId)
      setSearchParams(next)
      return nextDate
    })
    setWithReceipt(false)
  }

  function changeDepartment(value: string) {
    setManualDepartment(value)
    const next = new URLSearchParams(searchParams)
    next.set('department_id', value)
    next.set(kind === 'daily' ? 'date' : 'period', date)
    setSearchParams(next)
    setWithReceipt(false)
  }

  function changeDate(value: string) {
    setDate(value)
    const next = new URLSearchParams(searchParams)
    next.set('department_id', departmentId ?? '')
    next.set(kind === 'daily' ? 'date' : 'period', value)
    setSearchParams(next)
    setWithReceipt(false)
  }

  function openHistory(sheet: ClientPortalSheet) {
    setHistoryPage(1)
    setHistoryTarget(sheet)
  }

  const approvableStation = (sheet: ClientPortalSheet) => sheet.at_client_station && sheet.action_station_id !== null
  return (
    <Page screen={screen} icon={<CalendarCheck2 className="h-4 w-4" />} contentClass="text-sm" toolbar={(
      <>
        <Control label={kind === 'daily' ? 'اليوم' : 'الشهر'}>
          <div className="flex items-center gap-1">
            <IconButton touch icon={<span aria-hidden>›</span>} title="الفترة السابقة" onClick={() => moveDate(-1)} />
            {kind === 'daily' ? <input data-testid={id.date} className="num min-h-[44px] text-sm px-2" type="date" value={date} onChange={(event) => changeDate(event.target.value)} /> : <span data-testid={id.date} className="min-h-[44px] flex items-center px-2 text-sm font-bold">{MONTHS_AR[periodParts(date).month - 1]} {new Intl.NumberFormat('ar-JO').format(periodParts(date).year)}</span>}
            <IconButton touch icon={<span aria-hidden>‹</span>} title="الفترة التالية" onClick={() => moveDate(1)} />
          </div>
        </Control>
        <Control label="القسم">
          <Segmented touch data-testid={id.department} value={departmentId ?? ''} onChange={changeDepartment} options={departments.map((row) => ({ value: row.id, label: row.name_ar }))} />
        </Control>
      </>
    )} actions={canBatch && approvableCount > 0 ? <Button data-testid={id.batch} variant="primary" touch icon={<CheckCircle2 className="h-4 w-4" />} disabled={withReceipt} onClick={beginBatch}>اعتماد الكشوف غير المؤشّرة: <Num value={approvableCount} kind="int" className="text-white" /> · المؤشّرة: <Num value={data?.flagged_count ?? 0} kind="int" className="text-white" /></Button> : null}>
      {me.isPending && <Callout tone="blue" title="جارٍ تحميل الصلاحيات">…</Callout>}
      {!canView && !me.isPending && <Callout tone="red" title="لا يمكن فتح الكشف">ليست لديك صلاحية عرض كشف العميل.</Callout>}
      {departmentsQuery.isError && <Callout tone="red" title="تعذّر تحميل الأقسام">{errorArabic(departmentsQuery.error, 'تعذّر تحميل الأقسام')}</Callout>}
      {sheetQuery.isError && <Callout tone="red" title="تعذّر تحميل الكشف">{errorArabic(sheetQuery.error, 'تعذّر تحميل الكشف')}</Callout>}
      {canView && (
        <>
          <Callout className="shrink-0" tone="blue" title="نطاقك في بوابة العميل">الأقسام المعروضة هي نطاقك المصرّح به كما يحدّده الخادم.</Callout>
          {department && !department.client_approval_enabled && <Callout className="shrink-0" tone="amber" title="كشف للقراءة فقط">لا توجد محطة اعتماد للعميل على سلسلة هذا القسم.</Callout>}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <KpiCard label={kind === 'daily' ? 'صفوف اليوم' : 'صفوف الشهر'} value={<Num value={data?.total_row_count ?? 0} kind="int" />} tone="blue" />
            <KpiCard label="كشوف بانتظارك" value={<Num value={data?.pending_count ?? 0} kind="int" />} tone="emerald" />
            <KpiCard label="كشوف مؤشّرة" value={<Num value={data?.flagged_count ?? 0} kind="int" />} tone="amber" />
            <KpiCard label="قابلة للاعتماد" value={<Num value={approvableCount} kind="int" />} icon={<Users className="h-4 w-4" />} tone="slate" />
          </div>

          {sheets.length === 0 && !sheetQuery.isPending && !sheetQuery.isError && <Card title="الكشوف"><p className="p-4 text-sm text-slate-500">لا توجد كشوف في هذه الفترة.</p></Card>}
          {sheets.map((sheet) => {
            const workers = sheetRows.filter((row) => row.daily_sheet_id === sheet.daily_sheet_id)
            const station = sheet.chain_stations.find((entry) => entry.station_id === sheet.action_station_id)
            const clientStationLabel = station?.role_name_ar ?? 'محطة اعتماد العميل'
            const stationLabel = {
              unsigned: 'لم يصل بعد',
              no_chain: 'لا يوجد مسار اعتماد',
              at_station: sheet.at_client_station ? clientStationLabel : 'بانتظار محطة أخرى',
              returned: sheet.at_client_station ? `معاد إلى ${clientStationLabel}` : 'معاد إلى محطة سابقة',
              completed: 'مكتمل',
            }[sheet.state]
            return (
              <Card key={sheet.daily_sheet_id} data-testid={id.sheet} data-row-key={sheet.daily_sheet_id} title={<span className="flex items-center gap-2">كشف {fmtDate(sheet.sheet_date)} {sheet.state === 'completed' && <Badge tone="emerald">مكتمل</Badge>}{sheet.state === 'returned' && <Badge tone="red">معاد</Badge>}</span>} bodyClass="space-y-3" className="shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>العمال / الساعات: <strong><Num value={sheet.worker_count} kind="int" /> / <Num value={sheet.payable_seconds / 3600} kind="hours" /></strong></span>
                  <span className="font-semibold">المحطة: {stationLabel}</span>
                  {sheet.dual_progress && <Badge tone="amber">{new Intl.NumberFormat('ar-JO').format(sheet.dual_progress.received)} من {new Intl.NumberFormat('ar-JO').format(sheet.dual_progress.required)}</Badge>}
                </div>
                {sheet.latest_rejection && <Callout tone="red" title="سبب الإرجاع الأخير">{sheet.latest_rejection.reason_ar}{sheet.latest_rejection.note ? ` — ${sheet.latest_rejection.note}` : ''}</Callout>}
                <ApprovalChanges events={sheet.change_events} cycle={sheet.cycle} testId={id.changes} toggleTestId={id.changesToggle} />
                <ApprovalPath path={sheet.path} stations={sheet.chain_stations} currentStationId={sheet.current_station_id} currentStationSince={sheet.current_station_since} readOnly testId={id.path} />
                <div className="flex flex-wrap gap-2">
                  {canAct && approvableStation(sheet) && <Button data-testid={id.approveOpen} variant="primary" touch icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => openApprove(sheet)}>اعتماد الكشف</Button>}
                  {canAct && approvableStation(sheet) && station?.station_kind !== 'preparer' && <Button data-testid={id.rejectOpen} variant="danger" touch icon={<XCircle className="h-4 w-4" />} onClick={() => openReject(sheet)}>إرجاع مع سبب</Button>}
                  <Button data-testid={id.historyOpen} variant="secondary" touch icon={<HistoryIcon className="h-4 w-4" />} onClick={() => openHistory(sheet)}>سجل الاعتماد</Button>
                </div>
                <details>
                  <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold">صفوف العاملين — <Num value={sheet.worker_count} kind="int" /></summary>
                  <DataTable data-testid={id.workerTable} rowTestId={id.workerRow} cols={sheetColumns} rows={workers} rowKey={(row) => row.attendance_record_id} totalRowCount={sheet.worker_count} footer countLabel="عامل" touch empty="لا توجد صفوف للعاملين" />
                </details>
              </Card>
            )
          })}
        </>
      )}

      <Modal data-testid={id.approveDialog} open={!!approveTarget} onClose={() => setApproveTarget(null)} title="اعتماد الكشف" icon={<CheckCircle2 className="h-4 w-4" />} footer={(
        <><Button data-testid={TESTIDS.dialog.cancel} touch onClick={() => setApproveTarget(null)}>إلغاء</Button><Button data-testid={TESTIDS.dialog.confirm} touch variant="primary" disabled={!approveTarget || (!(approveTarget.dual_progress && approveTarget.dual_progress.received + 1 < approveTarget.dual_progress.required) && !approveRouteStatus.complete) || act.isPending} onClick={confirmApprove}>{approveRouteStatus.startIsFinal ? 'اعتماد نهائي' : 'تأكيد الاعتماد'}</Button></>
      )}>
        {approveTarget && <>
          <p className="text-sm">سيُعتمد كشف {fmtDate(approveTarget.sheet_date)}.</p>
          <ApprovalRoutePicker stations={approveTarget.chain_stations} routeOptions={approveTarget.route_options} startStationId={approveTarget.action_station_id} value={route} onChange={setRoute} testId={id.route} touch />
          {approveTarget.dual_progress && <Callout tone="amber" title="الاعتماد المزدوج">{new Intl.NumberFormat('ar-JO').format(approveTarget.dual_progress.received)} من {new Intl.NumberFormat('ar-JO').format(approveTarget.dual_progress.required)} موافقتين</Callout>}
        </>}
        {act.error && <Callout tone="red" title="تعذّر اعتماد الكشف">{errorArabic(act.error, 'تعذّر اعتماد الكشف')}</Callout>}
      </Modal>

      <Modal data-testid={id.rejectDialog} open={!!rejectTarget} onClose={() => setRejectTarget(null)} title="إرجاع الكشف" icon={<XCircle className="h-4 w-4" />} footer={(
        <><Button data-testid={TESTIDS.dialog.cancel} touch onClick={() => setRejectTarget(null)}>إلغاء</Button><Button data-testid={TESTIDS.dialog.confirm} touch variant="danger" disabled={!canConfirmReject || !canAct} onClick={confirmReject}>تأكيد الإرجاع</Button></>
      )}>
        {rejectTarget && <>
          <p className="rounded bg-red-50 p-3 text-sm font-semibold text-red-800">سيعود إلى: {returnTarget(rejectTarget)}</p>
          <Field label="سبب الإرجاع" required><Select data-testid={id.rejectReason} className="min-h-[44px] text-sm" value={rejectReasonId} onChange={(event) => setRejectReasonId(event.target.value)}><option value="">اختر السبب</option>{reasonRows.map((reason) => <option key={reason.id} data-testid={kind === 'daily' ? 'c1-reject-reason-option' : 'c2-reject-reason-option'} value={reason.id}>{reason.name_ar}</option>)}</Select></Field>
          <Field label="ملاحظة" required={requiresNote}><Textarea data-testid={id.rejectNote} value={rejectNote} onChange={(event) => setRejectNote(event.target.value)} rows={3} /></Field>
        </>}
        {reasonQuery.isError && <Callout tone="red" title="تعذّر تحميل أسباب الإرجاع">{errorArabic(reasonQuery.error, 'تعذّر تحميل أسباب الإرجاع')}</Callout>}
        {reject.error && <Callout tone="red" title="تعذّر إرجاع الكشف">{errorArabic(reject.error, 'تعذّر إرجاع الكشف')}</Callout>}
      </Modal>

      <Modal data-testid={id.batchDialog} open={batchOpen} onClose={() => { setBatchOpen(false); setWithReceipt(false) }} title="اعتماد كشوف متعددة" icon={<CheckCircle2 className="h-4 w-4" />} footer={(
        <><Button data-testid={TESTIDS.dialog.cancel} touch onClick={() => { setBatchOpen(false); setWithReceipt(false) }}>إلغاء</Button><Button data-testid={TESTIDS.dialog.confirm} touch variant="primary" disabled={!selectedBatchOption?.view_receipt_id || !batchReason.trim() || batchApprove.isPending || !batchRouteStatus.complete} onClick={confirmBatch}>اعتماد <Num value={selectedBatchOption?.expected_count ?? 0} kind="int" className="text-white" /> كشف</Button></>
      )}>
        <Callout tone="amber" title="الكشوف المؤشّرة تبقى للمراجعة">سيُعتمد العدد الذي حدّده الخادم بعد استبعاد الكشوف المؤشّرة.</Callout>
        <Field label="المحطة" required><Select data-testid={id.batchStation} className="min-h-[44px] text-sm" value={selectedBatchOption?.station_id ?? ''} onChange={(event) => { setBatchStationId(event.target.value); setRoute([]) }}>{(data?.batch_options ?? []).filter((option) => option.expected_count > 0).map((option) => <option key={option.station_id} value={option.station_id}>{batchSample?.chain_stations.find((station) => station.station_id === option.station_id)?.role_name_ar ?? 'محطة اعتماد'} — {new Intl.NumberFormat('ar-JO').format(option.expected_count)}</option>)}</Select></Field>
        {batchSample && <ApprovalRoutePicker stations={batchSample.chain_stations} routeOptions={batchSample.route_options} startStationId={selectedBatchOption?.station_id ?? null} value={route} onChange={setRoute} testId={id.batchRoute} touch />}
        <Field label="سبب الاعتماد الجماعي" required><Textarea data-testid={id.batchReason} value={batchReason} onChange={(event) => setBatchReason(event.target.value)} rows={3} /></Field>
        {withReceipt && sheetQuery.isPending && <p>جارٍ تثبيت عدد الكشوف والاستثناءات من الخادم…</p>}
        {batchApprove.error && <Callout tone="red" title="تعذّر اعتماد الكشوف">{errorArabic(batchApprove.error, 'تعذّر اعتماد الكشوف')}</Callout>}
      </Modal>

      <Drawer open={!!historyTarget} onClose={() => setHistoryTarget(null)} title={historyTarget ? `سجل كشف ${fmtDate(historyTarget.sheet_date)}` : 'سجل الاعتماد'} icon={<HistoryIcon className="h-4 w-4" />}>
        {history.isPending && <p className="text-sm text-slate-500">جارٍ تحميل السجل…</p>}
        {history.isError && <Callout tone="red" title="تعذّر تحميل السجل">{errorArabic(history.error, 'تعذّر تحميل السجل')}</Callout>}
        {history.data && <>
          <ol data-testid={id.history} className="space-y-3 border-r border-slate-200 pr-4">
            {history.data.rows.map((entry: ApprovalActionHistoryRow) => {
              const decision = ACTION_AR[entry.decision] ?? 'إجراء اعتماد'
              const reason = entry.reason_ar
              return <li key={entry.id} data-testid={id.historyRow} data-row-key={entry.id} className="text-sm">
                <strong>{decision}{entry.carried ? ' — اعتماد ممتد' : ''}</strong>
                <span className="me-2 text-xs text-slate-500">{fmtDateTime(entry.at)}</span>
                <p className="text-xs text-slate-600">{entry.actor_display_name}{entry.acting_for_display_name ? ` — نيابةً عن ${entry.acting_for_display_name}` : ''}</p>
                {(reason || entry.note) && <p className="text-xs text-slate-700">{reason}{reason && entry.note ? ' — ' : ''}{entry.note}</p>}
              </li>
            })}
          </ol>
          <div className="flex items-center justify-between">
            <span>الإجراءات: <Num value={history.data.total_row_count} kind="int" /></span>
            <div className="flex gap-2"><Button touch disabled={historyPage <= 1} onClick={() => setHistoryPage((value) => value - 1)}>السابق</Button><Button touch disabled={historyPage * 100 >= history.data.total_row_count} onClick={() => setHistoryPage((value) => value + 1)}>التالي</Button></div>
          </div>
        </>}
      </Drawer>
    </Page>
  )
}
