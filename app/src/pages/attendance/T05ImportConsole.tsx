import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Import, UploadCloud, RotateCcw, Download, CheckCircle2, AlertTriangle, PackageSearch, Wrench, Copy, ChevronDown, FileSpreadsheet,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Input, Select } from '../../ui/Field'
import { Tabs, type TabDef } from '../../ui/Tabs'
import { Pager } from '../../ui/Pager'
import type { ScreenDef } from '../../nav/screens'
import { SCREEN_BY_ID } from '../../nav/screens'
import {
  useCleaningReport,
  useImports,
  useInvalidateImports,
  useRerunImport,
  type CleaningReportResponse,
  type CleaningRuleGroup,
  type ImportBatchClassificationSummary,
  type ImportBatchRow,
  type ImportSourceKind,
  type ImportStatus,
  type ImportWarning,
  type QuarantinedPunch,
  type ResolutionStatus,
} from '../../api/imports'
import type { ImportPreviewRow } from '../../api/import-templates'
import { useConfirmImportPreview, useCreateImportPreview, useImportTemplates } from '../../api/import-templates'
import { useDevices } from '../../api/devices'
import { useSites } from '../../api/org'
import { useMe } from '../../api/auth'
import { usePersonNames } from '../../api/name-resolvers'
import { ApiError } from '../../api/client'
import { fmtDateTime } from '../../lib/format'
import { useFlash } from '../../lib/use-flash'
import { usePage } from '../../api/query-plumbing'
import { saveFile } from '../../lib/save-file'
import { TESTIDS } from '../../testids'
import { Name } from '../../ui/Name'
import { importWarningMessage } from './T05/import-warning-messages'
import T05TimesheetImport from './T05/TimesheetImport'

/**
 * T-5 — وحدة استيراد البصمة (spec.md §2.2, §2.3, §5; screens.md:103). WIRED (P3-T16):
 * the batch list is `GET /api/imports`, the report is `GET /api/imports/{id}/cleaning-report`,
 * an upload is a multipart `POST /api/imports`, a rerun is `POST /api/imports/{id}/rerun` —
 * every one against `packages/contracts/src/attendance/punch.ts`'s real types.
 *
 * `GET /imports`, `GET /imports/{id}` and `POST /imports/{id}/rerun` landed in P3-T32
 * (PD-316…PD-318); an `ApiError` still renders as a callout, never a crash — the 409
 * `ImportBatchNotRerunnable` a superseded or in-flight batch answers travels that path.
 *
 * PD-292 (the owner's ruling, 7 Sep 2026): progress is POLLED, never SSE. After an accepted
 * upload the console selects the new batch and lets `useCleaningReport(id, { poll: true })`
 * (`refetchInterval` 2s) run until `status` lands on a terminal value, at which point the
 * batch list is invalidated so its own row catches up. No `EventSource` anywhere in this file.
 */

const TERMINAL_STATUSES: ReadonlySet<ImportStatus> = new Set([
  'completed',
  'completed_with_warnings',
  'failed',
  'superseded',
])

const STATUS_TONE: Record<ImportStatus, Tone> = {
  received: 'slate',
  parsing: 'blue',
  cleaning: 'blue',
  completed: 'emerald',
  completed_with_warnings: 'amber',
  failed: 'red',
  superseded: 'purple',
}
const STATUS_LABEL: Record<ImportStatus, string> = {
  received: 'مستلمة',
  parsing: 'قيد التحليل',
  cleaning: 'قيد التنظيف',
  completed: 'مكتملة',
  completed_with_warnings: 'مكتملة بتحذيرات',
  failed: 'فشلت',
  superseded: 'مُستبدلة',
}
/** Progress line while the poll is still running (PD-292). */
const STATUS_PROGRESS_LABEL: Partial<Record<ImportStatus, string>> = {
  received: 'بانتظار بدء المعالجة…',
  parsing: 'جارٍ التحليل…',
  cleaning: 'جارٍ التنظيف…',
}

const SOURCE_KIND_LABEL: Record<ImportSourceKind, string> = {
  biotime_export: 'تصدير BioTime',
  biotime_pull: 'سحب BioTime',
  filo_xls: 'ملف FILO (xls)',
  csv_upload: 'رفع CSV',
  manual: 'يدوي',
}
const RESOLUTION_STATUS_LABEL: Record<ResolutionStatus, string> = {
  unresolved: 'غير محسوم',
  resolved: 'محسوم',
  quarantined: 'محجوز',
  foreign_candidate: 'مرشّح خارجي',
}

const CLEANING_RULE_LABEL: Record<CleaningRuleGroup['rule'], string> = {
  same_state_duplicate: 'تكرار بنفس الحالة',
  noise_pair: 'زوج ضوضاء',
  orphan: 'يتيمة',
  over_20h_span: 'امتداد يتجاوز 20 ساعة',
  roster_aware_pair: 'اقتران مدرك للروستر',
  punch_state_breach: 'خرق تسلسل الحالة',
  filo_night_repair: 'إصلاح ليلي (FILO)',
  manual_pair: 'اقتران يدوي',
  manual_completion: 'إكمال بصمة مفقودة',
}
const CLEANING_ACTION_LABEL: Record<CleaningRuleGroup['action'], string> = {
  collapsed: 'طُويت',
  discarded: 'أُسقطت',
  queued: 'أُدرجت بالطابور',
  flagged: 'وُسمت',
  paired: 'اقتُرنت',
  monitored: 'رُوقبت',
}

const TABS: TabDef[] = [
  { id: 'quarantine', label: 'الصفوف المحجوزة' },
  { id: 'repaired', label: 'الصفوف المُصلحة' },
  { id: 'dup', label: 'التكرارات المطوية' },
]

function foreignDepartment(evidence: Record<string, unknown> | null): string | null {
  if (!evidence) return null
  const dept = evidence.department
  return typeof dept === 'string' ? dept : null
}

function batchLabel(batch: ImportBatchRow): string {
  return batch.label ?? batch.source_file_name ?? `دفعة استيراد · ${fmtDateTime(batch.imported_at)}`
}

function spreadsheetCell(value: string | number): string {
  const text = String(value)
  // Excel treats operator-prefixed text as a formula; source filenames and rule values are
  // supplied by uploads/rules, so force those cells to remain text in the downloaded CSV.
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function cleaningReportSpreadsheet(batch: ImportBatchRow, report: CleaningReportResponse): Blob {
  const totals = report.totals
  const rows: Array<Array<string | number>> = [
    ['تقرير التنظيف'],
    ['الملف المصدر', batch.source_file_name ?? 'غير متوفر'],
    ['وقت الاستيراد', fmtDateTime(batch.imported_at)],
    ['حالة الاستيراد', STATUS_LABEL[report.status]],
    ['تكرارات مطوية', totals.duplicates_collapsed],
    ['أزواج ضوضاء مستبعدة', totals.noise_pairs_discarded],
    ['بصمات موجودة مسبقاً', totals.punch_events_already_present],
    ['أزواج مكوَّنة', totals.pairs_created],
    ['بصمات غير مقترنة (طابور)', totals.unpaired_punches_queued],
    ['خروج يتيم (طابور)', totals.orphan_outs_queued],
    ['بصمات محجوزة', totals.punches_quarantined],
    ['شفتات ليلية أُعيد اقترانها (FILO)', totals.filo_night_repairs],
    [],
    ['القاعدة', 'الإجراء', 'قيمة المعلمة', 'عدد البصمات', 'وقت الإجراء', 'رقم الصف المصدر'],
  ]
  for (const group of report.rows) {
    for (const action of group.actions) {
      const sourceRow = action.detail.source_row_no
      rows.push([
        CLEANING_RULE_LABEL[action.rule],
        CLEANING_ACTION_LABEL[action.action],
        action.parameter_value ?? '',
        action.punch_event_ids.length,
        fmtDateTime(action.at),
        typeof sourceRow === 'number' || typeof sourceRow === 'string' ? sourceRow : '',
      ])
    }
  }
  const csv = `\uFEFF${rows.map((row) => row.map(spreadsheetCell).join(',')).join('\r\n')}\r\n`
  return new Blob([csv], { type: 'text/csv;charset=utf-8' })
}

const CLASSIFICATION_STATUS_LABEL: Record<ImportBatchClassificationSummary['status'], string> = {
  none: 'لم يُطلب بعد',
  pending: 'بانتظار الدور',
  running: 'جارٍ',
  complete: 'مكتمل',
  failed: 'فشل',
}

function classificationStatusLine(batch: ImportBatchRow): string {
  const summary = batch.classification
  const status = summary?.status ?? 'none'
  const error = status === 'failed' ? summary?.first_error : null
  return `التصنيف: ${CLASSIFICATION_STATUS_LABEL[status]}${error ? ` — ${error}` : ''}`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const invalidateImports = useInvalidateImports()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const me = useMe()
  const e4Screen = SCREEN_BY_ID['E-4']
  const canReadTemplates = me.data?.permissions.includes('attendance.import_template.read') === true
  const canInspectPunches = me.data?.permissions.includes('attendance.punch.manage') === true

  const [selectedId, setSelectedId] = useState<string | null>(() => search.get('batch'))
  // The batch list starts collapsed so the cleaning report gets the room.
  const [batchesOpen, setBatchesOpen] = useState(false)
  const [tab, setTab] = useState('quarantine')
  const [mode, setMode] = useState<'device' | 'timesheet'>('device')
  const { message: toast, flash: showToast } = useFlash(2800)

  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadTemplateId, setUploadTemplateId] = useState('')
  const [uploadDeviceId, setUploadDeviceId] = useState('')
  const [uploadSiteId, setUploadSiteId] = useState('')
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [duplicateBatch, setDuplicateBatch] = useState<ImportBatchRow | null>(null)
  const [preview, setPreview] = useState<ImportPreviewRow | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [rerunOpen, setRerunOpen] = useState(false)
  const [rerunReason, setRerunReason] = useState('')
  const [rerunError, setRerunError] = useState<string | null>(null)

  // ── the batch list ────────────────────────────────────────────────────────
  const { page, limit, setPage } = usePage()
  const importsQuery = useImports({ page, limit })
  const batches = importsQuery.data?.rows ?? []
  const totals = importsQuery.data?.totals ?? null
  const selected = batches.find((b) => b.id === selectedId) ?? null

  // ── the selected batch's cleaning report — PD-292's poll ────────────────────
  const reportQuery = useCleaningReport(selectedId ?? undefined, { poll: !!selectedId })
  const report = reportQuery.data ?? null
  const importWarnings: readonly ImportWarning[] = report?.warnings ?? selected?.warnings ?? []
  const proposedPeriodWarnings = importWarnings.filter((warning) => warning.code === 'proposed_period_skipped')
  const proposedWarningPersonIds = useMemo(
    () => [...new Set(proposedPeriodWarnings.flatMap((warning) =>
      typeof warning.detail.person_id === 'string' ? [warning.detail.person_id] : [],
    ))],
    [proposedPeriodWarnings],
  )
  const proposedWarningPeople = usePersonNames(proposedWarningPersonIds)
  const reportDownloadReady = !!selected && !!report && report.import_batch_id === selected.id &&
    (report.status === 'completed' || report.status === 'completed_with_warnings')
  const downloadReport = () => {
    if (!reportDownloadReady || !selected || !report) return
    // The polled, scoped server report supplies both the displayed totals and every action.
    const sourceName = selected.source_file_name?.replace(/\.[^.]+$/, '') ?? 'دفعة-استيراد'
    const safeName = sourceName.replace(/[\\/:*?"<>|]/g, '-').trim() || 'دفعة-استيراد'
    saveFile(cleaningReportSpreadsheet(selected, report), `تقرير-التنظيف-${safeName}.csv`)
  }
  const activeQuarantine = report?.quarantined ?? []
  // The tabs/tiles render immediately once a batch is selected — the report's own
  // catalogue read races the same click `selectBatch` only waits on the REQUEST for,
  // so a supervisor tapping a tab must not lose it behind a loading gate while it settles.
  const reportTotals = report?.totals ?? {
    parsed_rows: 0, physical_rows: 0, rows_rejected: 0, punch_events_inserted: 0,
    punch_events_already_present: 0, kept: 0, duplicates_collapsed: 0, noise_punches_discarded: 0,
    noise_pairs_discarded: 0, pairs_created: 0, unpaired_punches_queued: 0, orphan_outs_queued: 0,
    over_20h_spans_flagged: 0, punch_state_breaches_monitored: 0, filo_night_repairs: 0,
    punches_quarantined: 0, foreign_candidates: 0, department_string_mismatches: 0, parse_warnings: 0,
  }
  const reportRows = report?.rows ?? []

  // Once the poll lands on a terminal status, the batch's own row (accepted/rejected
  // counts, status badge) is stale in the list until it is asked for again.
  const lastInvalidatedStatus = useRef<string | null>(null)
  useEffect(() => {
    const status = report?.status
    const key = selectedId ? `${selectedId}:${status ?? ''}` : null
    if (status && TERMINAL_STATUSES.has(status) && key !== lastInvalidatedStatus.current) {
      lastInvalidatedStatus.current = key
      invalidateImports()
    }
  }, [report?.status, selectedId, invalidateImports])

  // ── the toolbar catalogues the upload dialogue reads ────────────────────────
  const devicesQuery = useDevices()
  const devices = devicesQuery.data?.rows ?? []
  const deviceNameBySerial = new Map(devices.map((device) => [device.serial, device.name]))
  const sitesQuery = useSites()
  const sites = sitesQuery.data?.rows ?? []
  const templatesQuery = useImportTemplates()
  const activeTemplates = useMemo(
    () => (templatesQuery.data?.rows ?? []).filter((template) => template.status === 'active'),
    [templatesQuery.data?.rows],
  )
  const selectedTemplate = activeTemplates.find((template) => template.id === uploadTemplateId) ?? activeTemplates[0] ?? null
  const selectedVersion = selectedTemplate?.current_version ?? null
  const hasDeviceMapping = selectedVersion?.reader_mode === 'biotime_csv' || selectedVersion?.mappings.some((mapping) => mapping.target_field === 'device_serial') || false
  const needsDevice = selectedVersion !== null && (
    selectedVersion.reader_mode === 'biotime' ||
    selectedVersion.reader_mode === 'filo' ||
    !hasDeviceMapping
  )
  const effectiveDeviceId = uploadDeviceId || (needsDevice ? devices[0]?.id || '' : '')
  const effectiveSiteId = uploadSiteId || (!needsDevice ? sites[0]?.id || '' : '')
  // ScreenGate and Sidebar both fail open while `/auth/me` is still unknown; keep the
  // cross-screen action aligned with that same check, but hide it as soon as the server
  // has answered that E-4 is not available to this operator.
  const canOpenE4 =
    me.data === undefined ||
    me.data.permissions.includes(e4Screen.permission) ||
    (e4Screen.alsoPermission !== undefined && me.data.permissions.includes(e4Screen.alsoPermission))

  // ── the writes ────────────────────────────────────────────────────────────
  const previewMutation = useCreateImportPreview()
  const confirmMutation = useConfirmImportPreview()
  const rerunMutation = useRerunImport()

  function openUploadModal() {
    setUploadOpen(true)
    setUploadFile(null)
    setUploadTemplateId(activeTemplates[0]?.id ?? '')
    setUploadDeviceId('')
    setUploadSiteId('')
    setUploadError(null)
    setDuplicateBatch(null)
    setPreview(null)
    setPreviewError(null)
  }

  function onFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    setUploadFile(e.target.files?.[0] ?? null)
  }

  /** PD-291's rule, applied to the preview: no request is sent until the authority catalogue
   *  and the selected template have landed. A generic template may use a selected device or
   *  a site; when both exist, the device is the authority and the site is omitted. */
  const catalogueReady = !!selectedTemplate && (needsDevice ? !!effectiveDeviceId : !!effectiveDeviceId || !!effectiveSiteId)
  const catalogueHint = catalogueReady
    ? null
    : !selectedTemplate
      ? templatesQuery.isError ? 'تعذّر تحميل قوالب الاستيراد' : 'جارٍ تحميل القوالب…'
      : (needsDevice ? devicesQuery : sitesQuery).isError
        ? 'تعذّر تحميل دليل ' + (needsDevice ? 'الأجهزة' : 'المواقع')
        : 'جارٍ تحميل الدليل…'

  function submitUpload() {
    if (previewMutation.isPending || !catalogueReady || !selectedTemplate) return
    if (!uploadFile) { setUploadError('اختر ملفاً أولاً'); return }
    setUploadError(null)
    setDuplicateBatch(null)
    previewMutation.mutate({
      file: uploadFile,
      template_id: selectedTemplate.id,
      ...(effectiveDeviceId ? { device_id: effectiveDeviceId } : {}),
      ...(!effectiveDeviceId && effectiveSiteId ? { site_id: effectiveSiteId } : {}),
    }, {
      onSuccess: (result) => {
        setUploadOpen(false)
        setPreview(result)
        setPreviewError(null)
      },
      onError: (err) => setUploadError(err.messageAr || err.messageEn || 'تعذّرت معاينة الملف'),
    })
  }

  function cancelPreview() {
    setPreview(null)
    setPreviewError(null)
    setUploadFile(null)
  }

  function confirmPreview() {
    if (!preview || !preview.summary.can_confirm || confirmMutation.isPending) return
    setPreviewError(null)
    confirmMutation.mutate(preview.id, {
      onSuccess: (result) => {
        setPreview(null)
        setUploadFile(null)
        setSelectedId(result.batch.id)
        setTab('quarantine')
        if (result.result === 'duplicate') {
          setDuplicateBatch(result.batch)
          showToast('الملف مكرّر — تم اختيار الدفعة الموجودة مسبقاً')
        } else {
          setDuplicateBatch(null)
          showToast(`تم تأكيد ${result.batch.source_file_name ?? 'الملف'} — جارٍ التحليل والتنظيف`)
        }
      },
      onError: (err) => setPreviewError(err.messageAr || err.messageEn || 'تعذّر بدء الاستيراد'),
    })
  }

  function openRerun() {
    setRerunOpen(true)
    setRerunReason('')
    setRerunError(null)
  }

  function submitRerun() {
    if (!selected || rerunMutation.isPending) return
    const reason = rerunReason.trim()
    if (!reason) { setRerunError('أدخل سبب إعادة التشغيل'); return }
    rerunMutation.mutate(
      { id: selected.id, body: { reason, reparse: false } },
      {
        onSuccess: (result) => {
          setRerunOpen(false)
          setRerunReason('')
          setRerunError(null)
          setSelectedId(result.batch.id)
          showToast(`تمت إعادة تشغيل ${batchLabel(result.batch)}`)
        },
        onError: (err) => setRerunError(err.messageAr || err.messageEn || 'تعذّر إعادة التشغيل'),
      },
    )
  }

  const batchCols: Col<ImportBatchRow>[] = [
    { key: 'id', header: 'الدفعة', sticky: true, render: (b) => <span className="font-bold text-blue-700">{batchLabel(b)}</span> },
    { key: 'source', header: 'ملف المصدر', render: (b) => b.source_file_name ? <Code className="text-[10px] break-all">{b.source_file_name}</Code> : <span className="text-slate-300">—</span> },
    { key: 'kind', header: 'نوع المصدر', render: (b) => <Badge tone="slate">{SOURCE_KIND_LABEL[b.source_kind]}</Badge> },
    { key: 'status', header: 'الحالة', render: (b) => <Badge tone={STATUS_TONE[b.status]}>{STATUS_LABEL[b.status]}</Badge> },
    { key: 'classification', header: 'التصنيف', render: (b) => <span className="text-[10px] text-slate-600">{classificationStatusLine(b)}</span> },
    { key: 'at', header: 'عند', render: (b) => <Code className="text-[10px]">{fmtDateTime(b.imported_at)}</Code> },
    { key: 'rows', header: 'المقروءة', numeric: true, render: (b) => <Num value={b.row_count} kind="int" /> },
    { key: 'inserted', header: 'المدرجة', numeric: true, render: (b) => <Num value={b.inserted_count} kind="int" tone="good" /> },
    { key: 'quarantined', header: 'المحجوزة', numeric: true, render: (b) => <Num value={b.quarantined_count} kind="int" tone={b.quarantined_count ? 'bad' : 'muted'} /> },
    { key: 'warnings', header: 'تحذيرات', numeric: true, render: (b) => <Num value={b.warnings.length} kind="int" tone={b.warnings.length ? 'bad' : 'muted'} /> },
  ]

  const qCols: Col<QuarantinedPunch>[] = [
    { key: 'badge', header: 'البطاقة', render: (q) => <Code>{q.punch.raw_badge}</Code> },
    {
      key: 'device', header: 'الجهاز', render: (q) => (
        <span className="flex items-center gap-1.5">
          <Name byId={deviceNameBySerial} id={q.punch.device_serial} isPending={devicesQuery.isPending} />
          <Code className="text-[9px] text-slate-400">{q.punch.device_serial}</Code>
        </span>
      ),
    },
    { key: 'ts', header: 'الطابع الزمني', render: (q) => <Code className="text-[10px]">{fmtDateTime(q.punch.punched_at)}</Code> },
    { key: 'status', header: 'الحالة', render: (q) => <Badge tone="red">{RESOLUTION_STATUS_LABEL[q.punch.resolution_status]}</Badge> },
    { key: 'dept', header: 'القسم (دليل خارجي)', render: (q) => { const d = foreignDepartment(q.punch.foreign_evidence); return d ? <span className="text-[10px] text-slate-600">{d}</span> : <span className="text-slate-300">—</span> } },
    { key: 'candidates', header: 'المرشّحون', numeric: true, render: (q) => <Num value={q.candidate_person_ids.length} kind="int" /> },
    {
      key: 'review',
      header: 'عنصر المراجعة',
      render: (q) => q.review_item_id ? (
        <a
          href={'/attendance/review-queues?item=' + encodeURIComponent(q.review_item_id)}
          className="text-[10px] text-blue-700 font-bold hover:underline"
        >
          {q.review_item_subject ?? '—'}
        </a>
      ) : <span className="text-slate-300">—</span>,
    },
    {
      key: 'map',
      header: 'ربط البطاقة',
      render: (q) => q.punch.resolution_reason === 'unknown_badge' && canOpenE4 ? (
        <Link
          to={`/employee/id-mapping?${new URLSearchParams({
            badge: q.punch.raw_badge,
            device: q.punch.device_serial,
            returnTo: selectedId
              ? `/attendance/import?batch=${encodeURIComponent(selectedId)}`
              : '/attendance/import',
          }).toString()}`}
          className="text-[10px] text-blue-700 font-bold hover:underline whitespace-nowrap"
        >
          ربط البطاقة بموظف
        </Link>
      ) : <span className="text-slate-300">—</span>,
    },
  ]

  const rCols: Col<CleaningRuleGroup>[] = [
    { key: 'rule', header: 'القاعدة', render: (g) => <Badge tone="blue">{CLEANING_RULE_LABEL[g.rule]}</Badge> },
    { key: 'action', header: 'الإجراء', render: (g) => <span className="text-[11px] text-slate-700">{CLEANING_ACTION_LABEL[g.action]}</span> },
    { key: 'count', header: 'عدد الإجراءات', numeric: true, render: (g) => <Num value={g.action_count} kind="int" /> },
    { key: 'punches', header: 'عدد البصمات', numeric: true, render: (g) => <Num value={g.punch_count} kind="int" /> },
    { key: 'params', header: 'القيم', render: (g) => <span className="text-[10px] text-slate-500">{g.parameter_values.join('، ') || '—'}</span> },
  ]

  const listError: ApiError | null = importsQuery.isError ? importsQuery.error : null
  const reportError: ApiError | null = selectedId && reportQuery.isError ? reportQuery.error : null
  const progressLabel = report ? STATUS_PROGRESS_LABEL[report.status] : null
  const canManageTimesheet = me.data?.permissions.includes('attendance.attendance_record.manage') === true
  const modeSwitcher = <div className="flex items-center gap-1" data-testid="t5-import-modes" role="tablist" aria-label="نوع الاستيراد">
    <button
      type="button"
      role="tab"
      aria-selected={mode === 'device'}
      data-testid="t5-device-import-mode"
      onClick={() => setMode('device')}
      className={`rounded px-3 py-1.5 text-xs font-semibold ${mode === 'device' ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-100'}`}
    >استيراد البصمة</button>
    {canManageTimesheet && <button
      type="button"
      role="tab"
      aria-selected={mode === 'timesheet'}
      data-testid="t5-timesheet-mode"
      onClick={() => setMode('timesheet')}
      className={`rounded px-3 py-1.5 text-xs font-semibold ${mode === 'timesheet' ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-100'}`}
    >كشف دوام يدوي</button>}
  </div>

  if (mode === 'timesheet') {
    return (
      <Page
        screen={screen}
        icon={<Import className="w-4 h-4" />}
        toolbar={modeSwitcher}
      >
        <T05TimesheetImport />
      </Page>
    )
  }

  return (
    <Page
      screen={screen}
      icon={<Import className="w-4 h-4" />}
      toolbar={modeSwitcher}
      actions={<div className="flex items-center gap-2">
        {canReadTemplates && <Button variant="secondary" onClick={() => navigate('/attendance/import-templates')}>إدارة قوالب الاستيراد</Button>}
        {canInspectPunches && <Button variant="secondary" onClick={() => navigate('/attendance/punch-inspector')}>فاحص البصمات</Button>}
        <Button data-testid="t5-import-upload" variant="primary" icon={<UploadCloud className="w-3.5 h-3.5" />} onClick={openUploadModal}>رفع ملف</Button>
      </div>}
    >
      {toast && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{toast}</Callout>}

      {duplicateBatch && (
        <Callout tone="amber" icon={<Copy className="w-3.5 h-3.5" />} title="الملف مكرّر">
          الملف مكرّر — تم اختيار الدفعة الموجودة مسبقاً: {batchLabel(duplicateBatch)}.
        </Callout>
      )}

      {listError && (
        <Callout tone="red" title="تعذّر تحميل دفعات الاستيراد" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
          {listError.messageAr || listError.messageEn || 'تعذّر الاتصال بالخادم'}
          {listError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {listError.traceId}</span>}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <KpiCard label="دفعات الاستيراد" value={<Num value={importsQuery.data?.total_row_count ?? 0} kind="int" />} icon={<Import className="w-4 h-4" />} tone="blue" />
        <KpiCard label="إجمالي الصفوف المقروءة" value={<Num value={totals?.parsed_rows ?? 0} kind="int" />} icon={<PackageSearch className="w-4 h-4" />} tone="slate" />
        <KpiCard label="محجوزة إجمالاً" value={<Num value={totals?.quarantined_punches ?? 0} kind="int" tone={totals?.quarantined_punches ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" />
        <KpiCard label="دفعات بتحذيرات" value={<Num value={totals?.batches_with_warnings ?? 0} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone="amber" />
        <KpiCard label="دفعات فاشلة/مُستبدلة" value={<Num value={(totals?.failed_batches ?? 0) + (totals?.superseded_batches ?? 0)} kind="int" />} icon={<RotateCcw className="w-4 h-4" />} tone="purple" />
      </div>

      <Card
        className="shrink-0" icon={<Import className="w-3.5 h-3.5" />} refId="FR-ATT-2 / FR-ATT-3" dense
        title={
          <button type="button" aria-expanded={batchesOpen} onClick={() => setBatchesOpen((o) => !o)} className="flex items-center gap-1 hover:text-blue-700">
            دفعات الاستيراد
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${batchesOpen ? 'rotate-180' : ''}`} />
          </button>
        }
        footer={batchesOpen && importsQuery.data && (
          <div className="flex items-center justify-between gap-3">
            <RowCount n={importsQuery.data.total_row_count} label="دفعة" />
            <Pager page={page} limit={limit} totalRowCount={importsQuery.data.total_row_count} onPage={setPage} />
          </div>
        )}
      >
        {batchesOpen && <DataTable
          cols={batchCols} rows={batches as ImportBatchRow[]} rowKey={(b) => b.id} selectedKey={selected?.id}
          onRowClick={(b) => setSelectedId(b.id)}
          rowTone={(b) => b.status === 'failed' ? 'danger' : b.status === 'completed_with_warnings' ? 'warn' : undefined}
          totals={totals ?? undefined}
          totalRowCount={importsQuery.data?.total_row_count}
          footer countLabel="دفعة"
        />}
      </Card>

      <Card
        title={selected ? <span>تقرير التنظيف — <span className="text-blue-700">{batchLabel(selected)}</span></span> : 'تقرير التنظيف'}
        icon={<Wrench className="w-3.5 h-3.5" />}
        refId="§5.3.3"
        className="min-h-[75vh] flex-1"
        bodyClass="min-h-0 flex flex-col gap-3"
        actions={selected ? (
          <>
            <Button data-testid={TESTIDS.t5.downloadReport} variant="secondary" icon={<Download className="w-3 h-3" />} disabled={!reportDownloadReady} onClick={downloadReport}>تنزيل تقرير التنظيف</Button>
            <Button variant="secondary" icon={<RotateCcw className="w-3 h-3" />} onClick={openRerun}>إعادة تشغيل الدفعة</Button>
          </>
        ) : undefined}
      >
        {selected && <p className="text-[11px] text-slate-600">{classificationStatusLine(selected)}</p>}
        {proposedPeriodWarnings.length > 0 && (
          <Callout tone="amber" title="تعذّر احتساب سجلات من شهر مقترح للإقفال">
            <ul className="list-disc pr-5 space-y-0.5">
              {proposedPeriodWarnings.map((warning, index) => (
                <li key={`${warning.code}-${typeof warning.detail.person_id === 'string' ? warning.detail.person_id : ''}-${index}`}>
                  {importWarningMessage(warning)}
                  {typeof warning.detail.person_id === 'string' && proposedWarningPeople.byId.get(warning.detail.person_id)
                    ? ` — الموظف: ${proposedWarningPeople.byId.get(warning.detail.person_id)}`
                    : ''}
                </li>
              ))}
            </ul>
          </Callout>
        )}
        {!selected ? (
          <p className="text-[11px] text-slate-400 text-center py-6">
            اختر دفعة من{' '}
            {batchesOpen ? '«دفعات الاستيراد» أعلاه' : <button type="button" className="text-blue-600 hover:underline" onClick={() => setBatchesOpen(true)}>«دفعات الاستيراد»</button>}
            {' '}لعرض تقرير التنظيف
          </p>
        ) : reportError && !report ? (
          <Callout tone="red" title="تعذّر تحميل تقرير التنظيف" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {reportError.messageAr || reportError.messageEn || 'تعذّر الاتصال بالخادم'}
            {reportError.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {reportError.traceId}</span>}
          </Callout>
        ) : (
          <>
            {!report && (
              <p className="text-[11px] text-slate-400">جارٍ تحميل تقرير التنظيف…</p>
            )}
            {progressLabel && (
              <Callout tone="blue" icon={<PackageSearch className="w-3.5 h-3.5" />}>{progressLabel}</Callout>
            )}
            <div className="grid grid-cols-4 gap-2">
              <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">تكرارات مطوية</div><Num value={reportTotals.duplicates_collapsed} kind="int" bold className="text-base" tone="muted" /></div>
              <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">أزواج ضوضاء مستبعدة</div><Num value={reportTotals.noise_pairs_discarded} kind="int" bold className="text-base" tone="muted" /></div>
              <div className="border border-slate-200 rounded p-2 bg-slate-50"><div className="micro">بصمات موجودة مسبقاً</div><Num value={reportTotals.punch_events_already_present} kind="int" bold className="text-base" /></div>
              <div className="border border-emerald-200 rounded p-2 bg-emerald-50"><div className="micro">أزواج مكوَّنة</div><Num value={reportTotals.pairs_created} kind="int" bold className="text-base" tone="total" /></div>
              <div className="border border-amber-200 rounded p-2 bg-amber-50"><div className="micro">بصمات غير مقترنة (طابور)</div><Num value={reportTotals.unpaired_punches_queued} kind="int" bold className="text-base" /></div>
              <div className="border border-amber-200 rounded p-2 bg-amber-50"><div className="micro">خروج يتيم (طابور)</div><Num value={reportTotals.orphan_outs_queued} kind="int" bold className="text-base" /></div>
              <div className="border border-red-200 rounded p-2 bg-red-50"><div className="micro">بصمات محجوزة</div><Num value={reportTotals.punches_quarantined} kind="int" bold className="text-base" tone={reportTotals.punches_quarantined ? 'bad' : 'good'} /></div>
              <div className="border border-indigo-200 rounded p-2 bg-indigo-50"><div className="micro">شفتات ليلية أُعيد اقترانها (FILO)</div><Num value={reportTotals.filo_night_repairs} kind="int" bold className="text-base" tone="total" /></div>
            </div>

            <Tabs tabs={TABS.map((t) => ({ ...t, badge: <Badge tone="slate" className="mr-1">{t.id === 'quarantine' ? activeQuarantine.length : t.id === 'repaired' ? reportRows.length : reportTotals.duplicates_collapsed}</Badge> }))} active={tab} onChange={setTab} />

            {tab === 'quarantine' && (
              activeQuarantine.length === 0 ? (
                <p className="text-[11px] text-slate-400 text-center py-6">لا صفوف محجوزة على هذه الدفعة</p>
              ) : (
                <DataTable cols={qCols} rows={activeQuarantine as QuarantinedPunch[]} rowKey={(q) => q.punch.id} stickyHead={false} footer countLabel="صف محجوز" />
              )
            )}
            {tab === 'repaired' && (
              reportRows.length === 0
                ? <p className="text-[11px] text-slate-400 text-center py-6">لا صفوف أُصلح فيها اتجاه البصمة في هذه الدفعة</p>
                : <DataTable cols={rCols} rows={reportRows as CleaningRuleGroup[]} rowKey={(g) => g.rule} stickyHead={false} footer countLabel="قاعدة" />
            )}
            {tab === 'dup' && (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-500">التكرارات بنفس الحالة داخل نافذة المطابقة تُطوى آلياً — البصمة الأحدث تتحرك ولا تُحذف (§2.5).</p>
                <RowCount n={reportTotals.duplicates_collapsed} label="تكرار طُوي إجمالاً" />
              </div>
            )}
          </>
        )}
      </Card>

      <Modal
        open={uploadOpen} onClose={() => setUploadOpen(false)} title="رفع ملف بصمة جديد" icon={<UploadCloud className="w-4 h-4" />} refId="FR-ATT-2"
        footer={<><Button variant="secondary" onClick={() => setUploadOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitUpload} disabled={previewMutation.isPending || !uploadFile || !catalogueReady} title={catalogueHint ?? undefined}>{previewMutation.isPending ? 'جارٍ إعداد المعاينة…' : catalogueHint ? `معاينة — ${catalogueHint}` : 'معاينة'}</Button></>}
      >
        <Field label="القالب" required hint="قوالب النظام تظهر أولاً، والقالب المختار يحدد بنية الملف وقواعد الجهاز/الموقع.">
          <Select value={selectedTemplate?.id ?? ''} onChange={(event) => { setUploadTemplateId(event.target.value); setUploadDeviceId(''); setUploadSiteId(''); setUploadError(null) }} disabled={templatesQuery.isPending || activeTemplates.length === 0}>
            {activeTemplates.map((template) => <option key={template.id} value={template.id}>{template.name} — {template.is_system ? 'نظامي' : 'مخصص'} · {template.current_version.file_type.toUpperCase()}</option>)}
          </Select>
        </Field>
        <Field label="الملف" required>
          <input type="file" onChange={onFileInputChange} className="fld" />
        </Field>
        {needsDevice ? (
          <Field label="الجهاز المصدر" required>
            <Select value={effectiveDeviceId} onChange={(e) => setUploadDeviceId(e.target.value)}>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name} — {d.serial}</option>)}
            </Select>
          </Field>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="الجهاز (اختياري — له الأولوية)" hint="اختر جهازاً إذا كان الملف يحدد الرقم التسلسلي؛ وإلا اختر موقعاً.">
              <Select value={uploadDeviceId} onChange={(e) => setUploadDeviceId(e.target.value)}>
                <option value="">بدون جهاز محدد</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name} — {d.serial}</option>)}
              </Select>
            </Field>
            <Field label="الموقع (بديل الجهاز)" required={!uploadDeviceId}>
              <Select value={effectiveSiteId} onChange={(e) => setUploadSiteId(e.target.value)} disabled={!!uploadDeviceId}>
                <option value="">اختر موقعاً</option>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
              </Select>
            </Field>
          </div>
        )}
        <Callout tone="blue" icon={<PackageSearch className="w-3.5 h-3.5" />}>ستُقرأ المعاينة كاملة دون إنشاء أي بصمات أو دفعة. بعد مراجعة الصفوف اضغط «تأكيد وبدء الاستيراد».</Callout>
        {uploadError && (
          <Callout tone="red" title="تعذّرت معاينة الملف" icon={<AlertTriangle className="w-3.5 h-3.5" />}>{uploadError}</Callout>
        )}
      </Modal>

      <Modal
        open={preview !== null}
        onClose={cancelPreview}
        title="معاينة استيراد البصمة"
        icon={<PackageSearch className="w-4 h-4" />}
        width="max-w-6xl"
        footer={<><Button variant="secondary" onClick={cancelPreview}>إلغاء</Button><Button variant="success" onClick={confirmPreview} disabled={!preview?.summary.can_confirm || confirmMutation.isPending}>{confirmMutation.isPending ? 'جارٍ بدء الاستيراد…' : 'تأكيد وبدء الاستيراد'}</Button></>}
      >
        {preview && <>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
            <KpiCard label="الصفوف" value={preview.summary.rows} tone="slate" />
            <KpiCard label="صالحة" value={preview.summary.valid} tone="emerald" />
            <KpiCard label="غير صالحة" value={preview.summary.invalid} tone="red" />
            <KpiCard label="حقول مطلوبة مفقودة" value={preview.summary.missing_required_fields} tone="amber" />
            <KpiCard label="أعمدة غير مربوطة" value={preview.summary.unknown_or_unmapped_columns} tone="purple" />
            <KpiCard label="أخطاء القراءة" value={preview.summary.parse_errors} tone="red" />
          </div>
          {preview.duplicate_of_batch_id && <Callout tone="amber" icon={<Copy className="w-3.5 h-3.5" />} title="تنبيه تكرار">يتطابق هذا الملف مع دفعة موجودة: <Code>{preview.duplicate_of_batch_id}</Code>. سيظهر الرد الحالي كتكرار دون إنشاء دفعة ثانية.</Callout>}
          {previewError && <Callout tone="red" title="تعذّر تأكيد المعاينة" icon={<AlertTriangle className="w-3.5 h-3.5" />}>{previewError}</Callout>}
          {!preview.summary.can_confirm && <Callout tone="amber" title="لا يمكن التأكيد بعد">صحّح أخطاء الصفوف أو أعد رفع الملف بعد اختيار قالب يطابق بنيته.</Callout>}
          {preview.summary.errors.length > 0 && <Callout tone="red" title="ملخص أخطاء الملف"><ul className="list-disc pr-5 space-y-0.5">{preview.summary.errors.map((error, index) => <li key={`${error.code}-${index}`}>{error.message_ar}{error.source_row_no ? ` — الصف ${error.source_row_no}` : ''}</li>)}</ul></Callout>}

          <Card title="الأعمدة والربط" icon={<FileSpreadsheet className="w-3.5 h-3.5" />} dense>
            <div className="flex flex-wrap gap-2">{preview.columns.map((column) => <Badge key={column.source_column} tone={column.unmapped ? 'amber' : 'blue'}>{column.source_column} ← {column.mapped_target_label_ar ?? 'غير مستخدم'}</Badge>)}</div>
          </Card>

          <Card title="أول 10 صفوف" icon={<FileSpreadsheet className="w-3.5 h-3.5" />} dense>
            <div className="overflow-auto"><table className="w-full border-collapse text-[10px]"><thead><tr className="bg-slate-50 border-b border-slate-200"><th className="p-2 text-right">الصف</th><th className="p-2 text-right">البطاقة</th><th className="p-2 text-right">التاريخ والوقت</th><th className="p-2 text-right">الحالة</th><th className="p-2 text-right">الجهاز/الموقع</th><th className="p-2 text-right">الأخطاء</th></tr></thead><tbody>{preview.preview_rows.map((row) => <tr key={row.source_row_no} className="border-b border-slate-100"><td className="p-2 num">{row.source_row_no}</td><td className="p-2 num">{row.mapped.raw_badge ?? '—'}</td><td className="p-2 num">{row.mapped.punched_at_local ?? '—'}</td><td className="p-2">{row.mapped.punch_state ?? '—'}</td><td className="p-2 num">{row.mapped.device_serial ?? row.mapped.site_id ?? '—'}</td><td className="p-2 text-red-700">{row.errors.length ? row.errors.map((error) => <div key={error.code + (error.source_column ?? '')}>{error.message_ar}{error.source_row_no ? ` — الصف ${error.source_row_no}` : ''}</div>) : <span className="text-emerald-700">سليم</span>}</td></tr>)}</tbody></table></div>
          </Card>
        </>}
      </Modal>

      <Modal
        open={rerunOpen} onClose={() => setRerunOpen(false)} title="إعادة تشغيل الدفعة" icon={<RotateCcw className="w-4 h-4" />} width="max-w-md"
        footer={<><Button variant="secondary" onClick={() => setRerunOpen(false)}>إلغاء</Button><Button variant="primary" onClick={submitRerun} disabled={rerunMutation.isPending}>{rerunMutation.isPending ? 'جارٍ الإرسال…' : 'تأكيد إعادة التشغيل'}</Button></>}
      >
        <Field label="سبب إعادة التشغيل" required>
          <Input value={rerunReason} onChange={(e) => setRerunReason(e.target.value)} placeholder="مثال: تصحيح خطأ في قاعدة الاقتران بعد إصلاح الجهاز" />
        </Field>
        {rerunError && (
          <Callout tone="red" title="تعذّر إعادة التشغيل" icon={<AlertTriangle className="w-3.5 h-3.5" />}>{rerunError}</Callout>
        )}
      </Modal>
    </Page>
  )
}
