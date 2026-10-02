import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCheck, Inbox, MoonStar, Pencil, Plus, Send, Trash2, XCircle } from 'lucide-react'
import { Hours, putRecordSegmentsSchema } from '@tajwal/contracts'
import type { ApprovalInboxRow, DailySheetWorkerApprovalRow } from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import { useAdjust, usePutRecordSegments } from '../../api/attendance'
import {
  useApprovalAct,
  useApprovalBatch,
  useApprovalHistory,
  useApprovalInbox,
  useApprovalInboxFilterOptions,
  useAttendanceCorrectionReasons,
  useDailySheetApproval,
  useApprovalReject,
  useWorkflowReasonCodes,
} from '../../api/approval-routing'
import type { ApiError } from '../../api/client'
import { dayOfWeekAr, fmtDate, fmtDateTime } from '../../lib/format'
import { reasonGiven } from '../../lib/reason-text'
import { parseHoursDraft } from './hours-draft'
import { ApprovalPath } from '../../ui/ApprovalPath'
import { ApprovalChanges } from '../../ui/ApprovalChanges'
import { ApprovalRoutePicker, approvalRouteStatus } from '../../ui/ApprovalRoutePicker'
import { AttendanceAdjustmentDialog } from '../../ui/AttendanceAdjustmentDialog'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout, Card } from '../../ui/Card'
import { Control, Page } from '../../ui/Page'
import { DataTable, type Col } from '../../ui/DataTable'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Num } from '../../ui/Num'
import { SearchSelect } from '../../ui/SearchSelect'
import { Timeline } from '../../ui/Page'
import { TESTIDS, childTestId } from '../../testids'
import {
  ENDS_NEXT_DAY_AR,
  EXEMPT_AR,
  NO_TIMES_AR,
  SEGMENT_ORIGIN_AR,
  STARTS_NEXT_DAY_AR,
  ammanClockOf,
  draftOfSegment,
  emptyDraft,
  isDraftComplete,
  toSegmentInputs,
  type SegmentDraft,
} from './segment-rows'
import type { ScreenDef } from '../../nav/screens'

const LIMIT = 25
const HISTORY_LIMIT = 100
const ACTION_LABEL: Record<string, string> = { submit: 'أُعيد الإرسال', approve: 'اعتماد', reject: 'إرجاع' }

/**
 * THE HOURS ON THIS PAGE ARE THE SERVER'S, READ BACK — the screen never divides a day-sum into
 * hours (PD-673 R3, study §20). The conversion lives once, inside the contracts' exact-decimal
 * walk, and this page asks it for the same 1 dp the T-1 cell prints. A float division would
 * render identically at 1 dp for every value in a 48-hour day, so nothing the user sees changes;
 * what changes is that no screen here can re-derive a duration at all.
 */
function hoursText(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1).toFixed(1)
}

/**
 * The day's own words: one clock pair per period, and WHO vouched for each of them (D2).
 *
 * PD-673 R9: an EXEMPT contract-day carries no segments because none are required of it, so
 * without the verdict it prints the same «بلا أوقات» as a legacy totals-only capture and a
 * supervisor cannot tell «his pay is not measured by the clock» from «nobody timed him» —
 * on a sheet they are about to sign. The two words come from `segment-rows`, so this screen
 * never spells an enum key, and an exempt row that DOES carry real punches still shows them:
 * they are evidence (§12.1), and the hours beside them already carry the pay.
 */
function segmentsTextOf(row: DailySheetWorkerApprovalRow): string {
  if (row.segments.length === 0) return row.contract_exempt ? EXEMPT_AR : NO_TIMES_AR
  return row.segments
    .map((segment) => `${ammanClockOf(segment.in_at)} – ${ammanClockOf(segment.out_at)} · ${SEGMENT_ORIGIN_AR[segment.origin]}`)
    .join('   ·   ')
}

/** The two clocks of one period, named by position once the day is split. */
function pairTestIds(index: number, total: number): { inAt: string; outAt: string } {
  return total === 1
    ? { inAt: TESTIDS.t16.editSegmentIn, outAt: TESTIDS.t16.editSegmentOut }
    : { inAt: childTestId(TESTIDS.t16.segmentIn, String(index + 1)), outAt: childTestId(TESTIDS.t16.segmentOut, String(index + 1)) }
}

/** The contracts' refusals, in the words a supervisor can act on. */
function arForSegmentIssue(message: string): string {
  if (message.includes('overlap')) return 'فترتان تتداخلان — راجع أوقات الدخول والخروج'
  if (message.includes('ends_next_day')) return 'لليوم الكامل اجعل الوقتين متساويين مع «ينتهي في اليوم التالي»'
  if (message.includes('starts_next_day')) return '«يبدأ في اليوم التالي» لبداية الوردية الثانية فقط'
  if (message.includes('at least one segment')) return 'اكتب وقت الدخول ووقت الخروج لكل فترة'
  return 'راجع أوقات الدخول والخروج'
}

function arabicError(error: ApiError | null | undefined, fallback: string): string {
  return error?.messageAr || fallback
}

function waitText(since: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000))
  const number = new Intl.NumberFormat('ar-JO')
  if (minutes < 60) return `${number.format(minutes)} دقيقة`
  if (minutes < 1440) return `${number.format(Math.floor(minutes / 60))} ساعة`
  return `${number.format(Math.floor(minutes / 1440))} يوم`
}

function previousStationLabel(
  path: readonly { station_id: string; group_id: string; popped_at: string | null; ordinal: number }[],
  stations: readonly { station_id: string; role_name_ar: string }[],
  currentStationId: string | null,
): string {
  const live = [...path].filter((step) => step.popped_at === null).sort((a, b) => a.ordinal - b.ordinal)
  const currentIndex = live.map((step) => step.station_id).lastIndexOf(currentStationId ?? '')
  const current = live[currentIndex]
  if (!current) return 'المُعِدّ'
  const previousGroup = live.slice(0, currentIndex).at(-1)?.group_id
  const previous = previousGroup ? live.filter((step) => step.group_id === previousGroup) : []
  const labels = previous.map((step) => stations.find((station) => station.station_id === step.station_id)?.role_name_ar).filter((name): name is string => !!name)
  return labels.length ? labels.join(' + ') : 'المُعِدّ'
}

function isRequiredNote(reasons: readonly { id: string; requires_note: boolean }[], id: string): boolean {
  return reasons.find((reason) => reason.id === id)?.requires_note === true
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const me = useMe()
  const permissions = me.data?.permissions ?? []
  const canRead = permissions.includes('workflow.approval.read') && me.data?.realm === 'staff'
  const canAct = permissions.includes('workflow.approval.act')
  const canReject = permissions.includes('workflow.approval.reject')
  const canBatch = permissions.includes('workflow.approval.batch')

  const [clientId, setClientId] = useState('')
  const [siteId, setSiteId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [stationId, setStationId] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [historyPage, setHistoryPage] = useState(1)
  const [withReceipt, setWithReceipt] = useState(false)
  const [selectedSheetId, setSelectedSheetId] = useState(searchParams.get('sheet_id') ?? '')
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchReason, setBatchReason] = useState('')
  const [batchRoute, setBatchRoute] = useState<string[]>([])
  const [approveOpen, setApproveOpen] = useState(false)
  const [approvalRoute, setApprovalRoute] = useState<string[]>([])
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReasonId, setRejectReasonId] = useState('')
  const [rejectNote, setRejectNote] = useState('')
  const [editingWorker, setEditingWorker] = useState<DailySheetWorkerApprovalRow | null>(null)
  const [editHours, setEditHours] = useState('')
  const [editSegments, setEditSegments] = useState<SegmentDraft[]>([])
  const [editReasonId, setEditReasonId] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editError, setEditError] = useState('')

  const filtersQuery = useApprovalInboxFilterOptions(canRead)
  const filterOptions = filtersQuery.data
  const sites = useMemo(() => (filterOptions?.sites ?? []).filter((site) => !clientId || site.client_id === clientId), [filterOptions, clientId])
  const departments = useMemo(() => (filterOptions?.departments ?? []).filter((department) => !siteId || department.site_id === siteId), [filterOptions, siteId])
  const exactBatchScope = Boolean(departmentId && stationId && dateFrom && dateTo && dateFrom <= dateTo)
  const query = {
    ...(clientId ? { client_id: clientId } : {}),
    ...(siteId ? { site_id: siteId } : {}),
    ...(departmentId ? { department_id: departmentId } : {}),
    ...(dateFrom ? { date_from: dateFrom } : {}),
    ...(dateTo ? { date_to: dateTo } : {}),
    ...(stationId ? { station_id: stationId } : {}),
    ...(changedOnly ? { changed: true } : {}),
    ...(withReceipt && exactBatchScope ? { with_receipt: true } : {}),
    page,
    limit: LIMIT,
  }
  const inbox = useApprovalInbox(query, canRead)
  const rows = inbox.data?.rows ?? []
  const returnedRows = rows.filter((row) => row.state === 'returned')
  const waitingRows = rows.filter((row) => row.state !== 'returned')
  const detail = useDailySheetApproval(selectedSheetId || undefined, canRead)
  const detailData = detail.data
  const currentStation = detailData?.chain_stations.find((station) => station.station_id === detailData.current_station_id)
  const actionStation = detailData?.chain_stations.find((station) => station.station_id === detailData.action_station_id)
  const history = useApprovalHistory(selectedSheetId || undefined, historyPage, HISTORY_LIMIT, canRead)
  const batchRouteSheetId = batchOpen ? rows[0]?.daily_sheet_id : undefined
  const batchRouteDetail = useDailySheetApproval(batchRouteSheetId, batchOpen && !!batchRouteSheetId)
  const canRejectAtCurrentStation = Boolean(actionStation && actionStation.station_kind !== 'preparer')
  const reasons = useWorkflowReasonCodes('internal', canRead && canReject && canRejectAtCurrentStation)
  const correctionReasons = useAttendanceCorrectionReasons(canRead && !!detail.data?.can_edit_returned)

  const approve = useApprovalAct()
  const reject = useApprovalReject()
  const batch = useApprovalBatch()
  const adjust = useAdjust()
  const putSegments = usePutRecordSegments()

  useEffect(() => {
    const sheetId = searchParams.get('sheet_id') ?? ''
    setSelectedSheetId(sheetId)
    setHistoryPage(1)
  }, [searchParams])

  useEffect(() => {
    if (withReceipt && !inbox.isPlaceholderData && !inbox.isFetching && inbox.data?.view_receipt_id) setBatchOpen(true)
  }, [withReceipt, inbox.isPlaceholderData, inbox.isFetching, inbox.data?.view_receipt_id])

  const reasonRows = reasons.data?.rows ?? []
  const correctionReasonRows = correctionReasons.data?.rows ?? []
  /**
   * WHICH EDITOR, decided by the day and by nothing else (PD-673 R1). A row that carries
   * segments is corrected as SEGMENTS — a clock pair per period — because a correction of what
   * happened is a change of times, and a decimal-hours box cannot say WHICH time moved. A row
   * with no segments is a legacy totals-only capture (PD-126), which has real hours and no IN
   * to edit, so it keeps the hours box. Guessing either way would invent a claim.
   */
  const editingHasSegments = (editingWorker?.segments.length ?? 0) > 0
  const canSaveSegments = editReasonId !== '' && editSegments.some(isDraftComplete)
  const selectedRejectReason = reasonRows.find((reason) => reason.id === rejectReasonId)
  const noteRequired = selectedRejectReason?.requires_note === true
  const canConfirmReject = Boolean(detailData && actionStation && actionStation.station_kind !== 'preparer' && rejectReasonId && (!noteRequired || reasonGiven(rejectNote)))
  const activeSince = detailData?.current_station_since
  const activeSla = currentStation?.turnaround_sla_hours
  const isOverSla = Boolean(activeSince && activeSla && Date.now() - Date.parse(activeSince) > activeSla * 3_600_000)
  const approvableCount = inbox.data?.batch_expected_count ?? 0
  const dualNeedsSecond = Boolean(detailData?.dual_progress && detailData.dual_progress.received + 1 < detailData.dual_progress.required)
  const routeStatus = approvalRouteStatus(detailData?.chain_stations ?? [], detailData?.route_options ?? [], detailData?.action_station_id ?? null, approvalRoute)
  const canSubmitApproval = Boolean(detailData?.action_station_id && (dualNeedsSecond || routeStatus.complete))
  const batchRouteStatus = approvalRouteStatus(batchRouteDetail.data?.chain_stations ?? [], batchRouteDetail.data?.route_options ?? [], batchRouteDetail.data?.action_station_id ?? null, batchRoute)

  function openSheet(row: ApprovalInboxRow) {
    setSelectedSheetId(row.daily_sheet_id)
    setHistoryPage(1)
    const next = new URLSearchParams(searchParams)
    next.set('sheet_id', row.daily_sheet_id)
    setSearchParams(next)
    approve.reset()
    reject.reset()
  }

  function closeSheet() {
    setSelectedSheetId('')
    const next = new URLSearchParams(searchParams)
    next.delete('sheet_id')
    setSearchParams(next)
  }

  function setFilter(action: () => void) {
    action()
    setPage(1)
    setWithReceipt(false)
    setBatchOpen(false)
  }

  function beginBatch() {
    setBatchReason('')
    setBatchRoute([])
    batch.reset()
    setWithReceipt(true)
  }

  function confirmBatch() {
    if (!departmentId || !stationId || !dateFrom || !dateTo || !inbox.data?.view_receipt_id || !batchReason.trim() || !batchRouteSheetId) return
    batch.mutate({
      stationId,
      body: {
        scope: { department_id: departmentId, date_from: dateFrom, date_to: dateTo },
        filter: { exclude_flagged: true },
        expected_count: inbox.data.batch_expected_count!,
        reason: batchReason.trim(),
        route: batchRoute,
        view_receipt_id: inbox.data.view_receipt_id,
      },
    }, {
      onSuccess: () => {
        setBatchOpen(false)
        setWithReceipt(false)
      },
    })
  }

  function submitApproval(route: string[]) {
    if (!detailData?.action_station_id || !selectedSheetId || !canAct) return
    const completesDual = !detailData.dual_progress || detailData.dual_progress.received + 1 >= detailData.dual_progress.required
    approve.mutate({
      stationId: detailData.action_station_id,
      body: { subject_kind: 'daily_sheet', subject_ref: selectedSheetId, decision: 'approve', route, note: null },
    }, { onSuccess: () => {
      setApproveOpen(false)
      if (completesDual) closeSheet()
      else void detail.refetch()
    } })
  }

  function openApprove() {
    setApprovalRoute([])
    approve.reset()
    setApproveOpen(true)
  }

  function submitReject() {
    if (!detailData?.action_station_id || !selectedSheetId || !canReject || !canConfirmReject) return
    reject.mutate({
      sheetId: selectedSheetId,
      body: { station_id: detailData.action_station_id, reason_code_id: rejectReasonId, note: rejectNote.trim() || null },
    }, { onSuccess: () => { setRejectOpen(false); closeSheet() } })
  }

  function openWorkerEdit(row: DailySheetWorkerApprovalRow) {
    setEditingWorker(row)
    setEditSegments(row.segments.map(draftOfSegment))
    // The legacy box is prefilled with the server's own seconds read back as hours — never a
    // float division, and never blank, so saving an unchanged row is a no-op rather than a zero.
    setEditHours(row.segments.length > 0 ? '' : hoursText(row.payable_seconds))
    setEditReasonId('')
    setEditNote('')
    setEditError('')
  }

  function setEditSegment(index: number, patch: Partial<SegmentDraft>) {
    setEditSegments((previous) => previous.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)))
  }

  function saveEdit() {
    if (!editingWorker || !detailData?.can_edit_returned || !editReasonId) return
    const note = editNote.trim() || null
    if (isRequiredNote(correctionReasonRows, editReasonId) && !note) { setEditError('أضف ملاحظة لهذا السبب قبل الحفظ'); return }
    if (editingHasSegments) { saveSegmentEdit(note); return }
    const parsed = parseHoursDraft(editHours)
    if (!parsed.ok) { setEditError(parsed.error); return }
    setEditError('')
    adjust.mutate({
      id: editingWorker.attendance_record_id,
      body: { kind: 'correction', to_seconds: parsed.seconds, reason_code_id: editReasonId, note, override_id: null, expected_version: editingWorker.version },
    }, { onSuccess: () => { setEditingWorker(null); void detail.refetch() }, onError: (error) => setEditError(error.messageAr || 'تعذّر حفظ التعديل') })
  }

  /**
   * `PUT /attendance/{id}/segments` (PD-673 R1, study §14) — the ONLY write a segmented row
   * takes. No `seconds` body and no `to_seconds kind=correction`: a correction of what happened
   * is a change of times, and an hours total is the derived thing (R3). `expected_version` is
   * the RECORD's own version, which is the collision two supervisors editing one day are.
   *
   * THE BODY IS VALIDATED WITH THE CONTRACT FIRST, so an overlapping pair or a 24-hour day
   * spelled without its flag is refused here, in Arabic, with what the supervisor typed still
   * on screen — the server would answer the same thing, later, in a field-by-field envelope.
   */
  function saveSegmentEdit(note: string | null) {
    if (!editingWorker) return
    const parsed = putRecordSegmentsSchema.safeParse({
      // A half-typed pair is not a claim (PD-673 R1), so an added-then-abandoned row drops out
      // of the body instead of blocking the periods that ARE complete.
      segments: toSegmentInputs(editSegments.filter(isDraftComplete)),
      reason_code_id: editReasonId,
      note,
      expected_version: editingWorker.version,
    })
    if (!parsed.success) { setEditError(arForSegmentIssue(parsed.error.issues[0]?.message ?? '')); return }
    setEditError('')
    putSegments.mutate({
      id: editingWorker.attendance_record_id,
      body: parsed.data,
    }, {
      onSuccess: () => { setEditingWorker(null); void detail.refetch() },
      onError: (error) => setEditError(error.messageAr || 'تعذّر حفظ التعديل'),
    })
  }

  const inboxCols: Col<ApprovalInboxRow>[] = [
    { key: 'client', header: 'العميل', render: (row) => row.client_name_ar },
    { key: 'site', header: 'الموقع', render: (row) => row.site_name_ar },
    { key: 'department', header: 'القسم', render: (row) => row.department_name_ar },
    { key: 'date', header: 'التاريخ', render: (row) => fmtDate(row.sheet_date) },
    { key: 'workers', header: 'العمال / الساعات', render: (row) => <span><Num value={row.worker_count} kind="int" /> / <Num value={hoursText(row.payable_seconds)} /></span> },
    { key: 'submitted', header: 'مقدّم الكشف', render: (row) => row.submitted_by_name_ar },
    { key: 'station', header: 'المحطة الحالية', render: (row) => filterOptions?.stations.find((station) => station.id === row.current_station_id)?.name_ar ?? 'محطة اعتماد' },
    { key: 'waiting', header: 'بانتظار منذ', render: (row) => {
      const station = filterOptions?.stations.find((item) => item.id === row.current_station_id)
      const late = station?.turnaround_sla_hours !== null && station?.turnaround_sla_hours !== undefined && Date.now() - Date.parse(row.current_station_since) > station.turnaround_sla_hours * 3_600_000
      return <span className="inline-flex items-center gap-1"><Badge tone={late ? 'red' : 'amber'}>{waitText(row.current_station_since)}</Badge></span>
    } },
    { key: 'flags', header: 'العلامات', render: (row) => <span>{row.flagged_count > 0 ? <Badge tone="amber">استثناءات: <Num value={row.flagged_count} kind="int" /></Badge> : '—'}{row.has_changes && <Badge tone="amber" className="ms-1">تغيّر بعد إرساله إليك</Badge>}{row.latest_rejection && <span className="block text-[10px] text-red-700">أُعيد بسبب: {row.latest_rejection.reason_ar}</span>}</span> },
    { key: 'delegate', header: 'النيابة', render: (row) => row.acting_for_display_name ? `نيابةً عن ${row.acting_for_display_name}` : '—' },
    { key: 'open', header: 'الكشف', align: 'center', render: (row) => <Button data-testid={TESTIDS.t16.open} variant="secondary" onClick={(event) => { event.stopPropagation(); openSheet(row) }}>عرض الكشف</Button> },
  ]

  const workerCols: Col<DailySheetWorkerApprovalRow>[] = [
    { key: 'person', header: 'العامل', render: (row) => row.person_name_ar },
    { key: 'hours', header: 'الساعات', numeric: true, render: (row) => <Num value={hoursText(row.payable_seconds)} bold /> },
    // PD-673 R1: a first-in/last-out pair cannot express a split shift, and a sheet is signed by
    // a person reading it — «08:00–12:00 · 14:00–18:00» is the day; two clocks are not.
    { key: 'segments', header: 'أوقات الحضور', render: (row) => <span data-testid={childTestId(TESTIDS.t16.workerSegments, row.attendance_record_id)}>{segmentsTextOf(row)}</span> },
    { key: 'source', header: 'مصدر الساعات', render: (row) => row.source_flag === 'manual' ? 'إدخال يدوي' : row.source_flag === 'suggested' ? 'مقترح' : 'مسجّل' },
    { key: 'edit', header: 'التصحيح', align: 'center', render: (row) => detailData?.state === 'returned' && detailData.can_edit_returned && actionStation?.station_kind !== 'client_rep' ? <Button data-testid={TESTIDS.t16.editWorker} variant="secondary" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => openWorkerEdit(row)}>تعديل</Button> : 'قراءة فقط' },
  ]

  return (
    <Page screen={screen} icon={<Inbox className="h-4 w-4" />} contentClass="text-sm" toolbar={(
      <>
        <Control label="العميل"><SearchSelect data-testid={TESTIDS.t16.client} value={clientId} onChange={(value) => setFilter(() => { setClientId(value); setSiteId(''); setDepartmentId('') })} options={(filterOptions?.clients ?? []).map((row) => ({ value: row.id, label: row.name_ar }))} emptyLabel="كل العملاء" /></Control>
        <Control label="الموقع"><SearchSelect data-testid={TESTIDS.t16.site} value={siteId} onChange={(value) => setFilter(() => { setSiteId(value); setDepartmentId('') })} options={sites.map((row) => ({ value: row.id, label: row.name_ar }))} emptyLabel="كل المواقع" /></Control>
        <Control label="القسم"><SearchSelect data-testid={TESTIDS.t16.department} value={departmentId} onChange={(value) => setFilter(() => setDepartmentId(value))} options={departments.map((row) => ({ value: row.id, label: row.name_ar }))} emptyLabel="كل الأقسام" /></Control>
        <Control label="من"><Input data-testid={TESTIDS.t16.dateFrom} type="date" value={dateFrom} onChange={(event) => setFilter(() => setDateFrom(event.target.value))} /></Control>
        <Control label="إلى"><Input data-testid={TESTIDS.t16.dateTo} type="date" value={dateTo} onChange={(event) => setFilter(() => setDateTo(event.target.value))} /></Control>
        <Control label="المحطة"><SearchSelect data-testid={TESTIDS.t16.station} value={stationId} onChange={(value) => setFilter(() => setStationId(value))} options={(filterOptions?.stations ?? []).map((row) => ({ value: row.id, label: row.name_ar }))} emptyLabel="كل المحطات" /></Control>
        <Control label="التغييرات"><label className="flex min-h-11 items-center gap-2 text-sm"><input data-testid={TESTIDS.t16.changedOnly} type="checkbox" checked={changedOnly} onChange={(event) => setFilter(() => setChangedOnly(event.target.checked))} />تغيّرت بعد الإرسال</label></Control>
      </>
    )} actions={canBatch ? <Button data-testid={TESTIDS.t16.batch} variant="primary" icon={<CheckCheck className="h-4 w-4" />} disabled={!exactBatchScope || withReceipt} onClick={beginBatch}>{inbox.data?.batch_expected_count === null || inbox.data?.batch_expected_count === undefined ? 'اعتماد الكشوف المؤهلة' : <>اعتماد <Num value={approvableCount} kind="int" className="text-white" /> كشف</>}</Button> : null}>
      {me.isPending && <Callout tone="blue" title="جارٍ تحميل الصلاحيات">…</Callout>}
      {!canRead && !me.isPending && <Callout tone="red" title="لا يمكن فتح صندوق الاعتماد">ليست لديك صلاحية عرض صندوق الاعتماد.</Callout>}
      {filtersQuery.isError && <Callout tone="red" title="تعذّر تحميل المرشّحات">{arabicError(filtersQuery.error, 'تعذّر تحميل المرشّحات')}</Callout>}
      {inbox.isError && <Callout tone="red" title="تعذّر تحميل الكشوف">{arabicError(inbox.error, 'تعذّر تحميل الكشوف')}</Callout>}
      {canRead && (
        <>
          <section aria-labelledby="t16-returned-heading" className="space-y-2">
            <h2 id="t16-returned-heading" className="text-sm font-bold text-red-800">أُعيدت إليك</h2>
            <DataTable data-testid={TESTIDS.t16.returnedTable} rowTestId={TESTIDS.t16.row} cols={inboxCols} rows={returnedRows} rowKey={(row) => row.daily_sheet_id} empty="لا توجد كشوف معادة في هذه الصفحة" dense />
          </section>
          <section aria-labelledby="t16-waiting-heading" className="space-y-2">
            <h2 id="t16-waiting-heading" className="text-sm font-bold text-slate-800">بانتظار اعتمادك</h2>
            <DataTable data-testid={TESTIDS.t16.waitingTable} rowTestId={TESTIDS.t16.row} cols={inboxCols} rows={waitingRows} rowKey={(row) => row.daily_sheet_id} empty="لا توجد كشوف بانتظارك في هذه الصفحة" dense />
          </section>
          <div className="flex items-center justify-between rounded border border-slate-200 bg-white p-2">
            <span>الكشوف المطابقة: <Num value={inbox.data?.total_row_count ?? 0} kind="int" /></span>
            <div className="flex gap-2"><Button data-testid={TESTIDS.t16.previous} disabled={page <= 1 || inbox.isFetching} onClick={() => setPage((value) => value - 1)}>السابق</Button><span className="self-center">صفحة <Num value={page} kind="int" /></span><Button data-testid={TESTIDS.t16.next} disabled={inbox.isFetching || page * LIMIT >= (inbox.data?.total_row_count ?? 0)} onClick={() => setPage((value) => value + 1)}>التالي</Button></div>
          </div>
        </>
      )}

      <Modal data-testid={TESTIDS.t16.sheetDialog} open={!!selectedSheetId} onClose={closeSheet} title="كشف الحضور ومسار اعتماده" icon={<Inbox className="h-4 w-4 text-blue-300" />} width="max-w-6xl" footer={(
        <>
          {canReject && detailData && canRejectAtCurrentStation && <Button data-testid={TESTIDS.t16.rejectOpen} variant="danger" icon={<XCircle className="h-4 w-4" />} onClick={() => { setRejectReasonId(''); setRejectNote(''); reject.reset(); setRejectOpen(true) }}>إرجاع مع سبب</Button>}
          {detailData?.action_station_id && canAct && <Button data-testid={TESTIDS.t16.approveOpen} variant="primary" icon={<Send className="h-4 w-4" />} disabled={detail.isPending || approve.isPending} onClick={openApprove}>{detailData.state === 'returned' ? 'إعادة الإرسال' : routeStatus.startIsFinal ? 'اعتماد نهائي' : 'اعتماد'}</Button>}
          {detailData?.dual_progress && <Badge tone="amber">{new Intl.NumberFormat('ar-JO').format(detailData.dual_progress.received)} من {new Intl.NumberFormat('ar-JO').format(detailData.dual_progress.required)}</Badge>}
          {approve.error && <span className="text-xs text-red-700">{arabicError(approve.error, 'تعذّر اعتماد الكشف')}</span>}
        </>
      )}>
        {detail.isPending && <Callout tone="blue" title="جارٍ تحميل الكشف">…</Callout>}
        {detail.isError && <Callout tone="red" title="تعذّر تحميل الكشف">{arabicError(detail.error, 'تعذّر تحميل الكشف')}</Callout>}
        {detailData && (
          <div className="space-y-3">
            <Card title={`${detailData.client_name_ar} · ${detailData.site_name_ar} · ${detailData.department_name_ar}`} bodyClass="grid grid-cols-2 gap-2 md:grid-cols-4">
              <div><span className="text-slate-500">التاريخ</span><strong className="block">{fmtDate(detailData.sheet_date)}</strong></div>
              <div><span className="text-slate-500">مقدّم الكشف</span><strong className="block">{detailData.submitted_by_name_ar ?? '—'}</strong></div>
              <div><span className="text-slate-500">الدورة</span><strong className="block">{detailData.cycle === null ? 'قبل الإرسال' : new Intl.NumberFormat('ar-JO').format(detailData.cycle)}</strong></div>
              <div><span className="text-slate-500">العمال / الساعات</span><strong className="block"><Num value={detailData.worker_count} kind="int" /> / <Num value={hoursText(detailData.payable_seconds)} /></strong></div>
              <div className="md:col-span-4"><span className="text-slate-500">المحطة الحالية</span><strong className="block">{currentStation?.role_name_ar ?? 'لم يبدأ المسار'}{activeSince && <span className="me-2"><Badge tone={isOverSla ? 'red' : 'amber'}>بانتظار منذ {waitText(activeSince)}</Badge></span>}</strong></div>
            </Card>
            {detailData.latest_rejection && <Callout tone="red" title="سبب الإرجاع الأخير">{detailData.latest_rejection.reason_ar}{detailData.latest_rejection.note ? ` — ${detailData.latest_rejection.note}` : ''}</Callout>}
            <ApprovalChanges events={detailData.change_events} cycle={detailData.cycle} testId={TESTIDS.t16.changes} toggleTestId={TESTIDS.t16.changesToggle} />
            <ApprovalPath path={detailData.path} stations={detailData.chain_stations} currentStationId={detailData.current_station_id} currentStationSince={detailData.current_station_since} history={history.data?.rows ?? []} readOnly testId={TESTIDS.t16.approvalPath} />
            {detailData.dual_progress && <Callout tone="amber" title="الاعتماد المزدوج">{new Intl.NumberFormat('ar-JO').format(detailData.dual_progress.received)} من {new Intl.NumberFormat('ar-JO').format(detailData.dual_progress.required)} موافقتين</Callout>}
            <Card title="العاملون في الكشف" bodyClass="p-0"><DataTable rowTestId={TESTIDS.t16.workerRow} cols={workerCols} rows={detailData.workers} rowKey={(row) => row.attendance_record_id} dense empty="لا توجد صفوف حضور في هذا الكشف" /></Card>
            {history.isError && <Callout tone="red" title="تعذّر تحميل السجل">{arabicError(history.error, 'تعذّر تحميل السجل')}</Callout>}
            <Card title="سجل الاعتماد عبر الدورات"><Timeline data-testid={TESTIDS.t16.history} items={(history.data?.rows ?? []).map((row) => ({
              time: fmtDateTime(row.at),
              title: `${ACTION_LABEL[row.decision] ?? 'إجراء اعتماد'}${row.carried ? ' — اعتماد ممتد' : ''}`,
              actor: `${row.actor_display_name}${row.acting_for_display_name ? ` — نيابةً عن ${row.acting_for_display_name}` : ''}`,
              body: `${row.reason_ar ?? ''}${row.note ? ` — ${row.note}` : ''}`,
              tone: row.decision === 'reject' ? 'red' as const : row.decision === 'approve' ? 'emerald' as const : 'blue' as const,
              rowKey: row.id,
              testId: TESTIDS.t16.historyRow,
            }))} /></Card>
            {history.data && <div className="flex items-center justify-between rounded border border-slate-200 bg-white p-2">
              <span>الإجراءات المسجّلة: <Num value={history.data.total_row_count} kind="int" /></span>
              <div className="flex items-center gap-2">
                <Button data-testid={TESTIDS.t16.historyPrevious} disabled={historyPage <= 1 || history.isFetching} onClick={() => setHistoryPage((value) => value - 1)}>السابق</Button>
                <span>صفحة <Num value={historyPage} kind="int" /></span>
                <Button data-testid={TESTIDS.t16.historyNext} disabled={history.isFetching || historyPage * HISTORY_LIMIT >= history.data.total_row_count} onClick={() => setHistoryPage((value) => value + 1)}>التالي</Button>
              </div>
            </div>}
          </div>
        )}
      </Modal>

      <Modal data-testid={TESTIDS.t16.approveDialog} open={approveOpen} onClose={() => setApproveOpen(false)} title="اعتماد الكشف" icon={<Send className="h-4 w-4 text-blue-300" />} footer={(
        <><Button data-testid={TESTIDS.dialog.cancel} onClick={() => setApproveOpen(false)}>إلغاء</Button><Button data-testid={TESTIDS.dialog.confirm} variant="primary" disabled={!canSubmitApproval || approve.isPending} onClick={() => submitApproval(dualNeedsSecond ? [] : approvalRoute)}>{routeStatus.startIsFinal ? 'اعتماد نهائي' : 'تأكيد الاعتماد'}</Button></>
      )}>
        {detailData && (!detailData.dual_progress || detailData.dual_progress.received + 1 >= detailData.dual_progress.required) && <ApprovalRoutePicker stations={detailData.chain_stations} routeOptions={detailData.route_options} startStationId={detailData.action_station_id} value={approvalRoute} onChange={setApprovalRoute} testId={TESTIDS.t16.route} />}
        {detailData?.dual_progress && detailData.dual_progress.received + 1 < detailData.dual_progress.required && <p className="text-sm text-amber-800">سيُسجَّل اعتمادك للمحطة المزدوجة، وتبقى بانتظار الاعتماد الثاني.</p>}
        {detailData?.dual_progress && <p className="text-sm font-semibold text-amber-800">الاعتماد المزدوج: {new Intl.NumberFormat('ar-JO').format(detailData.dual_progress.received)} من {new Intl.NumberFormat('ar-JO').format(detailData.dual_progress.required)}</p>}
        {approve.error && <Callout tone="red" title="تعذّر اعتماد الكشف">{arabicError(approve.error, 'تعذّر اعتماد الكشف')}</Callout>}
      </Modal>

      <Modal data-testid={TESTIDS.t16.rejectDialog} open={rejectOpen} onClose={() => setRejectOpen(false)} title="إرجاع الكشف" icon={<XCircle className="h-4 w-4 text-red-300" />} footer={(
        <><Button data-testid={TESTIDS.dialog.cancel} onClick={() => setRejectOpen(false)}>إلغاء</Button><Button data-testid={TESTIDS.dialog.confirm} variant="danger" disabled={!canConfirmReject || reject.isPending} onClick={submitReject}>تأكيد الإرجاع</Button></>
      )}>
        <p className="rounded bg-red-50 p-2 text-sm font-semibold text-red-800">سيعود إلى: {detailData ? previousStationLabel(detailData.path, detailData.chain_stations, detailData.action_station_id) : 'المحطة السابقة'}</p>
        <Field label="سبب الإرجاع" required><Select data-testid={TESTIDS.t16.rejectReason} value={rejectReasonId} onChange={(event) => setRejectReasonId(event.target.value)}><option value="">اختر السبب</option>{reasonRows.map((reason) => <option key={reason.id} data-testid="t16-reject-reason-option" value={reason.id}>{reason.name_ar}</option>)}</Select></Field>
        {noteRequired && <Field label="الملاحظة" required><Textarea data-testid={TESTIDS.t16.rejectNote} value={rejectNote} onChange={(event) => setRejectNote(event.target.value)} /></Field>}
        {reasons.isError && <Callout tone="red" title="تعذّر تحميل أسباب الإرجاع">{arabicError(reasons.error, 'تعذّر تحميل أسباب الإرجاع')}</Callout>}
        {reject.error && <Callout tone="red" title="تعذّر إرجاع الكشف">{arabicError(reject.error, 'تعذّر إرجاع الكشف')}</Callout>}
      </Modal>

      <Modal data-testid={TESTIDS.t16.batchDialog} open={batchOpen} onClose={() => { setBatchOpen(false); setWithReceipt(false) }} title="اعتماد كشوف متعددة" icon={<CheckCheck className="h-4 w-4 text-blue-300" />} footer={(
        <><Button data-testid={TESTIDS.dialog.cancel} onClick={() => { setBatchOpen(false); setWithReceipt(false) }}>إلغاء</Button><Button data-testid={TESTIDS.dialog.confirm} variant="primary" disabled={!batchReason.trim() || !batchRouteSheetId || batchRouteDetail.isPending || batch.isPending || !inbox.data?.view_receipt_id || inbox.data.batch_expected_count === null || !batchRouteStatus.complete} onClick={confirmBatch}>اعتماد <Num value={approvableCount} kind="int" className="text-white" /> كشف</Button></>
      )}>
        <Callout tone="amber" title="الكشوف ذات الاستثناءات تبقى للمراجعة">سيُعتمد العدد الذي أعاده الخادم بعد استبعاد الكشوف المؤشّرة. يجب أن تصل الوجهة نفسها إلى كل كشف.</Callout>
        <p>العدد المؤهل للاعتماد: <strong><Num value={approvableCount} kind="int" /></strong></p>
        {batchRouteDetail.data && <ApprovalRoutePicker stations={batchRouteDetail.data.chain_stations} routeOptions={batchRouteDetail.data.route_options} startStationId={batchRouteDetail.data.action_station_id} value={batchRoute} onChange={setBatchRoute} testId={TESTIDS.t16.batchRoute} />}
        {batchRouteDetail.isError && <Callout tone="red" title="تعذّر تحميل الوجهات">{arabicError(batchRouteDetail.error, 'تعذّر تحميل الوجهات')}</Callout>}
        <Field label="سبب الاعتماد الجماعي" required><Textarea data-testid={TESTIDS.t16.batchReason} value={batchReason} onChange={(event) => setBatchReason(event.target.value)} /></Field>
        {withReceipt && !inbox.isFetching && !inbox.data?.view_receipt_id && <Callout tone="red" title="تعذّر تسجيل عرض الاستثناءات">أعد تحميل القائمة ثم حاول مرة أخرى.</Callout>}
        {batch.error && <Callout tone="red" title="تعذّر اعتماد الكشوف">{arabicError(batch.error, 'تعذّر اعتماد الكشوف')}</Callout>}
      </Modal>

      {/* PD-673 R1: the day that HAS segments is corrected as segments. Two ≥44 px clocks per
          period, «إضافة فترة» for the second half of a split shift, and the explicit
          «ينتهي في اليوم التالي» that is the only spelling of a 24-hour day. */}
      <Modal
        data-testid={TESTIDS.t16.editDialog}
        open={!!editingWorker && editingHasSegments}
        onClose={() => setEditingWorker(null)}
        title="تصحيح أوقات العامل"
        icon={<Pencil className="h-4 w-4 text-blue-300" />}
        width="max-w-lg"
        footer={(
          <>
            <Button data-testid={TESTIDS.dialog.cancel} onClick={() => setEditingWorker(null)} disabled={putSegments.isPending}>إلغاء</Button>
            <Button data-testid={TESTIDS.dialog.confirm} variant="primary" disabled={putSegments.isPending || !canSaveSegments} onClick={saveEdit}>
              {putSegments.isPending ? 'جارٍ الحفظ…' : 'حفظ التعديل'}
            </Button>
          </>
        )}
      >
        <div className="rounded border border-blue-200 bg-blue-50 p-2">
          <div className="font-bold text-blue-950">{editingWorker?.person_name_ar}</div>
          {detailData?.sheet_date && <Badge tone="blue" mono>{dayOfWeekAr(detailData.sheet_date)} {fmtDate(detailData.sheet_date)}</Badge>}
        </div>
        <p className="text-[11px] text-slate-600">اكتب وقت الدخول ووقت الخروج لكل فترة. الوردية المقسّمة لها أكثر من فترة.</p>
        <div className="space-y-2">
          {editSegments.map((draft, index) => {
            const ids = pairTestIds(index, editSegments.length)
            return (
              <div key={index} data-testid={childTestId(TESTIDS.t16.segmentRow, String(index + 1))} className="rounded border border-slate-200 bg-slate-50 p-2">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-700">فترة {index + 1}</span>
                  {editSegments.length > 1 && (
                    <Button data-testid={childTestId(TESTIDS.t16.segmentRemove, String(index + 1))} variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setEditSegments((previous) => previous.filter((_, i) => i !== index))}>حذف</Button>
                  )}
                </div>
                <div className="flex items-end gap-2">
                  <Field label="الدخول" className="flex-1">
                    <Input data-testid={ids.inAt} type="time" className="min-h-[44px] text-center" value={draft.in_at} onChange={(event) => setEditSegment(index, { in_at: event.target.value })} />
                  </Field>
                  <Field label="الخروج" className="flex-1">
                    <Input data-testid={ids.outAt} type="time" className="min-h-[44px] text-center" value={draft.out_at} onChange={(event) => setEditSegment(index, { out_at: event.target.value })} />
                  </Field>
                </div>
                <label className="mt-2 flex min-h-[44px] items-center gap-1.5 text-[11px] text-slate-700">
                  <input
                    data-testid={childTestId(TESTIDS.t16.segmentEndsNextDay, String(index + 1))}
                    type="checkbox"
                    className="h-4 w-4"
                    checked={draft.ends_next_day}
                    onChange={(event) => setEditSegment(index, { ends_next_day: event.target.checked, starts_next_day: false })}
                  />
                  <MoonStar className="h-3.5 w-3.5 text-indigo-500" />
                  {ENDS_NEXT_DAY_AR}
                </label>
                {/* §16: only the SECOND half of a night shift starts on the next day, and only
                    when its out reads later than its in — otherwise the pair already crosses. */}
                {!draft.ends_next_day && isDraftComplete(draft) && draft.out_at > draft.in_at && (
                  <label className="flex min-h-[44px] items-center gap-1.5 text-[11px] text-slate-700">
                    <input
                      data-testid={childTestId(TESTIDS.t16.segmentStartsNextDay, String(index + 1))}
                      type="checkbox"
                      className="h-4 w-4"
                      checked={draft.starts_next_day}
                      onChange={(event) => setEditSegment(index, { starts_next_day: event.target.checked })}
                    />
                    {STARTS_NEXT_DAY_AR}
                  </label>
                )}
              </div>
            )
          })}
        </div>
        <Button data-testid={TESTIDS.t16.segmentAdd} variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditSegments((previous) => [...previous, emptyDraft()])}>إضافة فترة</Button>
        <Field label="سبب التعديل" required>
          <Select data-testid={TESTIDS.t16.editReason} value={editReasonId} onChange={(event) => setEditReasonId(event.target.value)}>
            <option value="">اختر السبب</option>
            {correctionReasonRows.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة المشرف التفصيلية (سجل التدقيق)">
          <Textarea data-testid={TESTIDS.t16.editNote} rows={2} value={editNote} onChange={(event) => setEditNote(event.target.value)} />
        </Field>
        {(correctionReasons.isError ? arabicError(correctionReasons.error, 'تعذّر تحميل أسباب التعديل') : editError) !== '' && (
          <Callout tone="red" title="تعذّر حفظ التعديل">
            {correctionReasons.isError ? arabicError(correctionReasons.error, 'تعذّر تحميل أسباب التعديل') : editError}
          </Callout>
        )}
        {putSegments.error && <Callout tone="red" title="تعذّر حفظ التعديل">{arabicError(putSegments.error, 'تعذّر حفظ التعديل')}</Callout>}
      </Modal>

      {/* The legacy totals-only row (PD-126): real hours, no IN to edit, so the old numeric box
          is the honest editor and it stays. */}
      <AttendanceAdjustmentDialog
        testId={TESTIDS.t16.editDialog}
        open={!!editingWorker && !editingHasSegments}
        onClose={() => setEditingWorker(null)}
        pending={adjust.isPending}
        title="تعديل ساعات العامل"
        icon={<Pencil className="h-4 w-4 text-blue-300" />}
        personName={editingWorker?.person_name_ar ?? ''}
        date={detailData?.sheet_date}
        hours={editHours}
        onHoursChange={setEditHours}
        hoursTestId={TESTIDS.t16.editHours}
        reasonId={editReasonId}
        onReasonChange={setEditReasonId}
        reasons={correctionReasonRows}
        reasonTestId={TESTIDS.t16.editReason}
        note={editNote}
        onNoteChange={setEditNote}
        noteTestId={TESTIDS.t16.editNote}
        error={correctionReasons.isError ? arabicError(correctionReasons.error, 'تعذّر تحميل أسباب التعديل') : editError}
        onSave={saveEdit}
        saveTestId={TESTIDS.dialog.confirm}
        saveLabel="حفظ التعديل"
        canSave={!!editReasonId}
      />

    </Page>
  )
}
