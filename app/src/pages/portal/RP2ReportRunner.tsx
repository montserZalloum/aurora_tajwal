import { useMemo, useState } from 'react'
import {
  Download, PlayCircle, CalendarClock, FileSpreadsheet, FileText, History, Bell, Plus,
  Users as UsersIcon, X, Search, AlertTriangle, PauseCircle, RefreshCw,
} from 'lucide-react'
import type { ReportRunRow, ReportScheduleRequest, ReportScheduleRow, ReportTemplateRow, SemanticFieldResponseRow } from '@tajwal/contracts'
import { Page } from '../../ui/Page'
import { Card, Callout, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import { cn } from '../../lib/utils'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { useFlash } from '../../lib/use-flash'
import { TESTIDS } from '../../testids'
import {
  arabicEnumValue,
  reportExportUrl,
  reportingErrorMessage,
  reportRunErrorLabel,
  useCreateReportSchedule,
  useEnqueueReportRun,
  usePauseReportSchedule,
  useReportRun,
  useReportRunRows,
  useReportRuns,
  useReportSchedules,
  useReportScheduleRecipients,
  useReportTemplates,
  useResumeReportSchedule,
  useSemanticFields,
} from '../../api/reporting'
import type { ScreenDef } from '../../nav/screens'

/**
 * RP-2 — report runner & exports (spec §2.3, §5, gate §3.2–3.4).
 *
 * The catalog is the server's published/fixed templates; a run is enqueued with
 * `POST /report-runs` and its progress is POLLED from `GET /report-runs/{id}`
 * (A-15: progress is polled, never pushed — PD-292/PD-469). Rows, totals and the row
 * count always come from the server's page, so paging cannot change an aggregate
 * (INV-9). Exports are API links (the stored object streams from the API), and a
 * failed export is shown from `export_errors` without un-succeeding the run (W2-10).
 */

const PAGE_SIZE = 50

const REVIEW_STATE: Record<ReportTemplateRow['review_state'], { label: string; tone: Tone }> = {
  reviewed: { label: 'مراجَع', tone: 'emerald' },
  unreviewed: { label: 'غير مراجَع', tone: 'amber' },
  awaiting_customer_layout: { label: 'بانتظار تخطيط العميل', tone: 'slate' },
}

const RUN_STATUS: Record<ReportRunRow['status'], { label: string; tone: Tone }> = {
  queued: { label: 'في الانتظار', tone: 'slate' },
  running: { label: 'قيد التشغيل', tone: 'blue' },
  succeeded: { label: 'نجح', tone: 'emerald' },
  partial: { label: 'نجاح جزئي', tone: 'amber' },
  failed: { label: 'فشل', tone: 'red' },
}

const TRIGGER: Record<ReportRunRow['trigger'], string> = { manual: 'يدوي', scheduled: 'مجدول', preview: 'معاينة' }

const CADENCE: Record<ReportScheduleRow['cadence'], string> = {
  daily: 'يومي',
  weekly: 'أسبوعي',
  monthly_on_close: 'شهري — عند الإغلاق',
  monthly_on_day: 'شهري — يوم محدد',
}

const NUMERIC_TYPES = new Set<SemanticFieldResponseRow['data_type']>(['int', 'hours', 'money', 'decimal', 'ratio'])
const DECIMAL_STRING = /^-?\d+(\.\d+)?$/

/** The `Num` kind a semantic type maps to; `int` counts stay integers, not money. */
function numKind(type?: SemanticFieldResponseRow['data_type']): 'int' | 'num' | 'hours' | 'money' {
  if (type === 'money') return 'money'
  if (type === 'hours') return 'hours'
  if (type === 'int') return 'int'
  return 'num'
}

function currentMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** A cell typed by its semantic field; a value with no field metadata still renders
 *  numbers as numbers so no money string is ever shown as plain text (W3-2/item 10). */
function RunCell({ value, field }: { value: unknown; field?: SemanticFieldResponseRow }) {
  if (value === null || value === undefined || value === '') return <span className="text-slate-400">—</span>
  const type = field?.data_type
  if (type === 'bool' || typeof value === 'boolean') return <Badge tone={value ? 'emerald' : 'slate'}>{value ? 'نعم' : 'لا'}</Badge>
  if (type === 'enum') return <span>{arabicEnumValue(field?.enum_source, value)}</span>
  if (type === 'date') return <span>{fmtDate(String(value))}</span>
  if (type === 'instant') return <span>{fmtDateTime(String(value))}</span>
  if (type && NUMERIC_TYPES.has(type)) {
    return typeof value === 'number'
      ? <Num value={value} kind={numKind(type)} />
      : <Num value={String(value)} kind={numKind(type)} />
  }
  if (typeof value === 'number') return <Num value={value} />
  if (typeof value === 'string' && DECIMAL_STRING.test(value.trim())) return <Num value={value.trim()} />
  return <span>{String(value)}</span>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [mainTab, setMainTab] = useState<'run' | 'schedules'>('run')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [period, setPeriod] = useState<string>(() => currentMonth())
  const [runId, setRunId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [schedOpen, setSchedOpen] = useState(false)
  const { message: flash, flash: notify } = useFlash()

  const templatesQuery = useReportTemplates({ status: 'published' })
  const templates = useMemo(() => templatesQuery.data?.rows ?? [], [templatesQuery.data])
  const selected = templates.find((template) => template.id === selectedId) ?? null
  const fieldsQuery = useSemanticFields(selected?.root)
  const fieldByKey = useMemo(
    () => new Map((fieldsQuery.data?.rows ?? []).map((field) => [field.key, field])),
    [fieldsQuery.data],
  )
  const templateName = (templateId: string): string =>
    templates.find((template) => template.id === templateId)?.name_ar ?? 'نسخة سابقة من القالب'

  const enqueue = useEnqueueReportRun()
  const run = useReportRun(runId)
  const rowsReady = run.data?.status === 'succeeded' || run.data?.status === 'partial'
  const rowsQuery = useReportRunRows(runId, page, PAGE_SIZE, rowsReady)
  const historyQuery = useReportRuns({ size: 20 })
  const schedulesQuery = useReportSchedules()
  const schedules = schedulesQuery.data?.rows ?? []

  const filteredCatalog = templates.filter((template) => !search.trim() || template.name_ar.includes(search.trim()))

  const runNow = () => {
    if (!selected) return
    setPage(1)
    enqueue.mutate(
      { template_id: selected.id, params: { period }, exports: ['xlsx', 'pdf'] },
      { onSuccess: (result) => { setRunId(result.run_id); notify('تم إرسال التشغيل — تابع التقدّم أدناه') } },
    )
  }

  const openHistoryRun = (historyRun: ReportRunRow) => {
    setMainTab('run')
    setSelectedId(historyRun.template_id)
    setPage(1)
    setRunId(historyRun.id)
  }

  const columnKeys = useMemo(() => {
    if (selected && selected.definition.columns.length) return selected.definition.columns.filter((key) => !key.startsWith('_'))
    const first = (rowsQuery.data?.rows ?? [])[0]
    return first ? Object.keys(first).filter((key) => !key.startsWith('_')) : []
  }, [selected, rowsQuery.data])

  const rowCols: Col<Record<string, unknown>>[] = columnKeys.map((key) => {
    const field = fieldByKey.get(key)
    return {
      key,
      header: field?.label_ar ?? key,
      numeric: !!field && NUMERIC_TYPES.has(field.data_type),
      render: (row) => <RunCell value={row[key]} field={field} />,
      total: rowsQuery.data?.totals[key]
        ? () => <Num value={rowsQuery.data!.totals[key]!.value} kind={numKind(field?.data_type)} tone="total" />
        : undefined,
    }
  })

  const history = historyQuery.data?.rows ?? []
  const totalRowCount = rowsQuery.data?.total_row_count ?? 0
  const canNext = page * PAGE_SIZE < totalRowCount
  const runErrorMessage = run.data ? reportRunErrorLabel(run.data.error) : null
  const enqueueError = enqueue.error ? reportingErrorMessage(enqueue.error) : null

  return (
    <Page
      screen={screen}
      icon={<Download className="w-4 h-4" />}
      actions={mainTab === 'schedules' ? <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setSchedOpen(true)} data-testid={TESTIDS.rp2.newSchedule}>جدولة جديدة</Button> : undefined}
      toolbar={<>{flash && <Badge tone="emerald">{flash}</Badge>}</>}
    >
      <Tabs
        tabs={[
          { id: 'run', label: 'التشغيل والتصدير', icon: <PlayCircle className="w-3.5 h-3.5" /> },
          { id: 'schedules', label: 'الجدولة', icon: <CalendarClock className="w-3.5 h-3.5" />, badge: <Badge tone="blue">{schedules.filter((schedule) => schedule.active).length}</Badge> },
        ]}
        active={mainTab}
        onChange={(id) => setMainTab(id as typeof mainTab)}
        className="shrink-0 -mx-3 px-3"
        data-testid={TESTIDS.rp2.tabs}
      />

      {mainTab === 'run' && (
        <>
          <div className="flex-1 flex gap-3 min-h-0">
            <div className="w-[300px] shrink-0 flex flex-col gap-2 min-h-0">
              <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded px-2 py-1.5 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="بحث في التقارير…" className="text-xs flex-1 outline-none" aria-label="بحث في التقارير" />
              </div>
              <Card title="كتالوج التقارير" bodyClass="p-0 flex-1 min-h-0" className="flex-1 min-h-0 flex flex-col" footer={<RowCount n={templatesQuery.data?.total_row_count ?? filteredCatalog.length} label="تقرير" />}>
                <div className="overflow-y-auto h-full divide-y divide-slate-100">
                  {filteredCatalog.map((template) => {
                    const review = REVIEW_STATE[template.review_state]
                    return (
                      <button
                        key={template.id}
                        onClick={() => { setSelectedId(template.id); setRunId(null); setPage(1) }}
                        className={cn('w-full text-right px-2.5 py-2 hover:bg-slate-50 transition', selectedId === template.id && 'bg-blue-50')}
                        data-testid={TESTIDS.rp2.catalog(template.id)}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] font-bold text-slate-800 truncate">{template.name_ar}</span>
                          <Badge tone={review.tone} className="shrink-0" data-testid={TESTIDS.rp2.review(template.id)}>{review.label}</Badge>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{template.kind === 'fixed' ? 'تقرير جاهز' : 'قالب مُصمَّم'} · إصدار <span className="num">{template.version}</span></div>
                      </button>
                    )
                  })}
                  {!templatesQuery.isPending && filteredCatalog.length === 0 && <div className="p-3 text-[11px] text-slate-400 text-center">لا تقارير منشورة بعد</div>}
                </div>
              </Card>
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-2 min-h-0">
              <Card title={selected?.name_ar ?? 'اختر تقريراً'} icon={<PlayCircle className="w-3.5 h-3.5" />} className="shrink-0">
                <div className="flex items-end flex-wrap gap-2">
                  <Field label="الفترة" className="w-40">
                    <Input type="month" value={period} onChange={(event) => setPeriod(event.target.value)} numeric data-testid={TESTIDS.rp2.period} />
                  </Field>
                  <Button variant="primary" icon={<PlayCircle className="w-3.5 h-3.5" />} onClick={runNow} disabled={!selected || enqueue.isPending} data-testid={TESTIDS.rp2.run}>تشغيل</Button>
                  {run.data?.status === 'succeeded' && (
                    <>
                      {run.data.export_keys?.xlsx && !run.data.export_errors.xlsx
                        ? <a href={reportExportUrl(run.data.id, 'xlsx')} data-testid={TESTIDS.rp2.exportXlsx} className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"><FileSpreadsheet className="w-3.5 h-3.5" />تصدير Excel</a>
                        : run.data.export_errors.xlsx
                          ? <Badge tone="red" data-testid={TESTIDS.rp2.exportErrorXlsx}><AlertTriangle className="w-3 h-3" />تعذّر تصدير Excel</Badge>
                          : null}
                      {run.data.export_keys?.pdf && !run.data.export_errors.pdf
                        ? <a href={reportExportUrl(run.data.id, 'pdf')} data-testid={TESTIDS.rp2.exportPdf} className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"><FileText className="w-3.5 h-3.5" />تصدير PDF</a>
                        : run.data.export_errors.pdf
                          ? <Badge tone="red" data-testid={TESTIDS.rp2.exportErrorPdf}><AlertTriangle className="w-3 h-3" />تعذّر تصدير PDF</Badge>
                          : null}
                    </>
                  )}
                </div>
                {enqueueError && <div className="mt-2 text-[11px] text-red-600" data-testid={TESTIDS.rp2.error}>{enqueueError}</div>}
                {run.data && (
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    <Badge tone={RUN_STATUS[run.data.status].tone}>{RUN_STATUS[run.data.status].label}</Badge>
                    {run.data.row_count !== null && <span className="text-[10px] text-slate-500">الصفوف: <span className="num">{run.data.row_count}</span></span>}
                    {runErrorMessage && <Badge tone="red">{runErrorMessage}</Badge>}
                  </div>
                )}
                {(run.data?.status === 'queued' || run.data?.status === 'running') && (
                  <div className="mt-2" data-testid={TESTIDS.rp2.progress}>
                    <div className="h-1.5 w-full bg-slate-200 rounded overflow-hidden">
                      <div className={cn('h-full bg-blue-500', run.data.status === 'queued' ? 'w-1/4' : 'w-2/3 animate-pulse')} />
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1">جارٍ تنفيذ التقرير…</div>
                  </div>
                )}
              </Card>

              <Card title="نتائج التشغيل" icon={<Download className="w-3.5 h-3.5" />} className="flex-1 min-h-[120px] flex flex-col" bodyClass="p-0 flex-1 min-h-0 overflow-hidden">
                {!runId && (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-1.5 py-10">
                    <PlayCircle className="w-6 h-6" />
                    <span className="text-xs font-bold text-slate-500">لم يُشغَّل تقرير بعد</span>
                    <span className="text-[11px]">اختر تقريراً واضغط «تشغيل»</span>
                  </div>
                )}
                {runId && !rowsReady && run.data?.status !== 'failed' && (
                  <div className="p-4 text-[11px] text-slate-400">جارٍ تحضير الصفوف…</div>
                )}
                {run.data?.status === 'failed' && (
                  <div className="p-4 text-[11px] text-red-600">تعذّر التشغيل: {runErrorMessage}</div>
                )}
                {rowsReady && (
                  <div className="h-full overflow-y-auto">
                    <DataTable
                      cols={rowCols}
                      rows={rowsQuery.data?.rows ?? []}
                      rowKey={(row, index) => String(row.id ?? index)}
                      footer
                      totals={rowsQuery.data?.totals}
                      totalRowCount={rowsQuery.data?.total_row_count}
                      countLabel="صف"
                      data-testid={TESTIDS.rp2.rows}
                    />
                    <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-t border-slate-200 bg-slate-50">
                      <span className="text-[10px] text-slate-500" data-testid={TESTIDS.rp2.rowCount}>
                        صفحة <span className="num">{rowsQuery.data?.page ?? page}</span> — الإجماليات وعدد الصفوف من الخادم (<span className="num">{totalRowCount}</span>) ولا تتغيّر بين الصفحات
                      </span>
                      <div className="flex items-center gap-1">
                        <Button variant="secondary" className="!text-[10px] !px-2 !py-1" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} data-testid={TESTIDS.rp2.previous}>السابق</Button>
                        <Button variant="secondary" className="!text-[10px] !px-2 !py-1" disabled={!canNext} onClick={() => setPage((value) => value + 1)} data-testid={TESTIDS.rp2.next}>التالي</Button>
                      </div>
                    </div>
                  </div>
                )}
              </Card>
            </div>
          </div>

          <Card title="سجل التشغيلات" icon={<History className="w-3.5 h-3.5" />} bodyClass="p-0" footer={<RowCount n={historyQuery.data?.total_row_count ?? history.length} label="تشغيل" />} className="shrink-0">
            <div className="max-h-52 overflow-y-auto">
              <DataTable
                stickyHead
                cols={[
                  {
                    key: 'template', header: 'التقرير', render: (row) => (
                      <button
                        type="button"
                        aria-label={`فتح نتائج التقرير ${templateName(row.template_id)}`}
                        onClick={(event) => { event.stopPropagation(); openHistoryRun(row) }}
                        className="text-right font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 rounded-sm"
                      >
                        {templateName(row.template_id)}
                      </button>
                    ),
                  },
                  { key: 'runAt', header: 'وقت التشغيل', numeric: true, render: (row) => fmtDateTime(row.finished_at ?? row.started_at ?? row.queued_at) },
                  { key: 'trigger', header: 'الطريقة', align: 'center', render: (row) => <Badge tone={row.trigger === 'scheduled' ? 'cyan' : 'slate'}>{TRIGGER[row.trigger]}</Badge> },
                  { key: 'rows', header: 'عدد الصفوف', numeric: true, render: (row) => (row.row_count === null ? '—' : <Num value={row.row_count} kind="int" />) },
                  { key: 'status', header: 'الحالة', align: 'center', render: (row) => <Badge tone={RUN_STATUS[row.status].tone}>{RUN_STATUS[row.status].label}</Badge> },
                ] as Col<ReportRunRow>[]}
                rows={history}
                rowKey={(row) => row.id}
                rowTestId={TESTIDS.rp2.historyRow}
                onRowClick={openHistoryRun}
                selectedKey={runId ?? undefined}
                data-testid={TESTIDS.rp2.history}
              />
            </div>
          </Card>
        </>
      )}

      {mainTab === 'schedules' && (
        <>
          <Callout tone="blue" icon={<Bell className="w-3.5 h-3.5" />} title="لا اعتماد على البريد الإلكتروني" data-testid={TESTIDS.rp2.noEmail}>
            التشغيلات المجدولة تصل المستلمين عبر إشعار داخل النظام فقط.
          </Callout>
          <div className="grid grid-cols-4 gap-2 shrink-0">
            <KpiCard label="جدولات فعّالة" value={<Num value={schedules.filter((schedule) => schedule.active).length} kind="int" />} icon={<CalendarClock className="w-4 h-4" />} tone="blue" context={`من أصل ${schedules.length}`} />
            <KpiCard label="التشغيل القادم" value={<span className="num">{(() => {
              const next = schedules.filter((schedule) => schedule.active).map((schedule) => schedule.next_run_at).sort()[0]
              return next ? fmtDateTime(next) : '—'
            })()}</span>} icon={<CalendarClock className="w-4 h-4" />} tone="slate" />
            <KpiCard label="موقوفة" value={<Num value={schedules.filter((schedule) => !schedule.active).length} kind="int" />} icon={<PauseCircle className="w-4 h-4" />} tone="amber" />
            <KpiCard label="إجمالي المستلمين" value={<Num value={new Set(schedules.flatMap((schedule) => schedule.recipients)).size} kind="int" />} icon={<UsersIcon className="w-4 h-4" />} tone="purple" />
          </div>
          <Card title="الجدولات المتكررة" icon={<CalendarClock className="w-3.5 h-3.5" />} bodyClass="p-0" className="flex-1 min-h-0 flex flex-col" footer={<RowCount n={schedulesQuery.data?.total_row_count ?? schedules.length} label="جدولة" />}>
            <div className="overflow-y-auto flex-1">
              <DataTable
                stickyHead
                cols={[
                  { key: 'template', header: 'التقرير', render: (schedule) => templateName(schedule.template_id) },
                  { key: 'cadence', header: 'التكرار', render: (schedule) => <span>{CADENCE[schedule.cadence]} — <span className="num">{schedule.anchor_time}</span></span> },
                  { key: 'recipients', header: 'المستلمون', render: (schedule) => <span className="num">{schedule.recipients.length}</span> },
                  { key: 'next', header: 'التشغيل القادم', numeric: true, render: (schedule) => fmtDateTime(schedule.next_run_at) },
                  { key: 'active', header: 'مفعَّلة', align: 'center', render: (schedule) => <ScheduleToggle schedule={schedule} /> },
                ] as Col<ReportScheduleRow>[]}
                rows={schedules}
                rowKey={(schedule) => schedule.id}
                data-testid={TESTIDS.rp2.schedules}
              />
            </div>
          </Card>
        </>
      )}

      {schedOpen && (
        <NewScheduleModal
          onClose={() => setSchedOpen(false)}
          templates={templates}
          onCreated={(name) => notify(`تمت جدولة «${name}»`)}
        />
      )}
    </Page>
  )
}

function ScheduleToggle({ schedule }: { schedule: ReportScheduleRow }) {
  const pause = usePauseReportSchedule()
  const resume = useResumeReportSchedule()
  const pending = pause.isPending || resume.isPending
  return (
    <button
      onClick={() => (schedule.active ? pause.mutate(schedule.id) : resume.mutate(schedule.id))}
      disabled={pending}
      className={cn('text-[10px] font-bold rounded border px-2 py-0.5', schedule.active ? 'border-amber-300 text-amber-700 bg-amber-50' : 'border-emerald-300 text-emerald-700 bg-emerald-50')}
      aria-label={schedule.active ? 'إيقاف الجدولة' : 'تفعيل الجدولة'}
    >
      {schedule.active ? <><PauseCircle className="w-3 h-3 inline" /> إيقاف</> : <><RefreshCw className="w-3 h-3 inline" /> تفعيل</>}
    </button>
  )
}

function NewScheduleModal({ onClose, templates, onCreated }: {
  onClose: () => void
  templates: ReportTemplateRow[]
  onCreated: (name: string) => void
}) {
  const [templateId, setTemplateId] = useState('')
  const [cadence, setCadence] = useState<ReportScheduleRequest['cadence']>('daily')
  const [anchorTime, setAnchorTime] = useState('07:00')
  const [anchorDay, setAnchorDay] = useState(1)
  const [recipients, setRecipients] = useState<string[]>([])
  const create = useCreateReportSchedule()
  const recipientsQuery = useReportScheduleRecipients(templateId || null)
  const recipientOptions = recipientsQuery.data?.items ?? []

  const submit = () => {
    if (!templateId || recipients.length === 0) return
    create.mutate(
      {
        template_id: templateId,
        cadence,
        anchor_time: anchorTime,
        anchor_day: cadence === 'monthly_on_day' ? anchorDay : undefined,
        params: {},
        recipients,
      },
      { onSuccess: () => { onCreated(templates.find((template) => template.id === templateId)?.name_ar ?? ''); onClose(); setRecipients([]) } },
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="جدولة تشغيل متكرر"
      icon={<CalendarClock className="w-4 h-4" />}
      data-testid="dialog-new-schedule"
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button data-testid="rp2-schedule-create" variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={submit} disabled={!templateId || recipients.length === 0 || create.isPending}>إنشاء الجدولة</Button></>}
    >
      <Field label="التقرير" required>
        <Select data-testid="rp2-schedule-template" value={templateId} onChange={(event) => { setTemplateId(event.target.value); setRecipients([]) }}>
          <option value="">اختر التقرير</option>
          {templates.map((template) => <option key={template.id} value={template.id}>{template.name_ar}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="التكرار" required>
          <Select data-testid="rp2-schedule-cadence" value={cadence} onChange={(event) => setCadence(event.target.value as ReportScheduleRequest['cadence'])}>
            <option value="daily">يومي</option>
            <option value="weekly">أسبوعي</option>
            <option value="monthly_on_close">شهري — عند الإغلاق</option>
            <option value="monthly_on_day">شهري — يوم محدد</option>
          </Select>
        </Field>
        <Field label="التوقيت" hint="بصيغة 24 ساعة، مثال 07:00">
          <Input data-testid="rp2-schedule-time" type="time" value={anchorTime} onChange={(event) => setAnchorTime(event.target.value)} numeric />
        </Field>
      </div>
      {cadence === 'monthly_on_day' && (
        <Field label="يوم الشهر" hint="من 1 إلى 28">
          <Input data-testid="rp2-schedule-day" type="number" min={1} max={28} value={anchorDay} onChange={(event) => setAnchorDay(Number(event.target.value))} numeric />
        </Field>
      )}
      <Field label="المستلمون (إشعار داخل النظام)" required>
        <div className="grid grid-cols-2 gap-1 max-h-40 overflow-y-auto border border-slate-200 rounded p-2">
          {recipientOptions.map((user) => (
            <Checkbox
              key={user.user_account_id}
              data-testid={`rp2-schedule-recipient-${user.user_account_id}`}
              checked={recipients.includes(user.user_account_id)}
              onChange={() => setRecipients((previous) => (previous.includes(user.user_account_id) ? previous.filter((value) => value !== user.user_account_id) : [...previous, user.user_account_id]))}
              label={<span className="text-[11px]">{user.display_name_ar}</span>}
            />
          ))}
          {templateId && recipientOptions.length === 0 && !recipientsQuery.isLoading && <div className="text-[10px] text-slate-400 col-span-2">لا مستخدمون متاحون</div>}
          {!templateId && <div className="text-[10px] text-slate-400 col-span-2">اختر التقرير لعرض المستلمين</div>}
        </div>
      </Field>
      {!recipients.length && <div className="text-[10px] text-red-500 flex items-center gap-1"><X className="w-3 h-3" />اختر مستلماً واحداً على الأقل</div>}
      {create.error && <div className="text-[10px] text-red-600">{reportingErrorMessage(create.error)}</div>}
    </Modal>
  )
}
