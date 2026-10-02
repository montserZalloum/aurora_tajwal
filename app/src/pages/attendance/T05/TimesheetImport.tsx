import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type {
  TimesheetImportField,
  TimesheetImportHeader,
  TimesheetImportPreview,
  TimesheetImportResult,
  TimesheetRowOutcome,
  TimesheetRowVerdict,
} from '@tajwal/contracts'
import { Badge, type Tone } from '../../../ui/Badge'
import { Button } from '../../../ui/Button'
import { Callout, KpiCard } from '../../../ui/Card'
import { Field, Input, Select, Textarea } from '../../../ui/Field'
import { Modal } from '../../../ui/Modal'
import { Num } from '../../../ui/Num'
import { useConfirmTimesheetImport, usePreviewTimesheetImport, useUploadTimesheetImport } from '../../../api/timesheet-imports'
import { useReasonCatalogue } from '../useReasonCatalogue'
import { timesheetImportResultReason } from './timesheet-import-messages'

/**
 * The mappable fields, R11. `الساعات` IS GONE: an hour total cannot say WHEN anybody was there,
 * so the import refuses it rather than storing a day whose times are a fiction. The two fields
 * that replace it are the two spellings of «this segment ends on the next day» — `out_date` is
 * the export shape, `ends_next_day` is R1's flag and the only way to state a full day.
 */
const FIELD_OPTIONS: Array<{ field: TimesheetImportField; label: string }> = [
  { field: 'employee_number', label: 'رقم الموظف' },
  { field: 'date', label: 'التاريخ' },
  { field: 'in', label: 'دخول' },
  { field: 'out', label: 'خروج' },
  { field: 'out_date', label: 'تاريخ الخروج' },
  { field: 'ends_next_day', label: 'ينتهي في اليوم التالي' },
  { field: 'reason_code', label: 'رمز السبب' },
  { field: 'note', label: 'ملاحظة' },
]

const VERDICT_LABEL: Record<TimesheetRowVerdict, string> = {
  create: 'إنشاء',
  update: 'تحديث',
  unchanged: 'كما هو',
  reject: 'مرفوض',
}
const VERDICT_TONE: Record<TimesheetRowVerdict, Tone> = {
  create: 'emerald',
  update: 'blue',
  unchanged: 'slate',
  reject: 'red',
}
const OUTCOME_LABEL: Record<TimesheetRowOutcome, string> = {
  created: 'تم الإنشاء',
  updated: 'تم التحديث',
  unchanged: 'لم يتغير',
  rejected: 'مرفوض',
  failed: 'تعذّر الحفظ',
}
const OUTCOME_TONE: Record<TimesheetRowOutcome, Tone> = {
  created: 'emerald',
  updated: 'blue',
  unchanged: 'slate',
  rejected: 'red',
  failed: 'amber',
}

function errorText(error: unknown): string {
  if (error && typeof error === 'object') {
    const value = error as { messageAr?: unknown; messageEn?: unknown }
    if (typeof value.messageAr === 'string' && value.messageAr) return value.messageAr
    if (typeof value.messageEn === 'string' && value.messageEn) return value.messageEn
  }
  return 'تعذّر إكمال الطلب'
}

function monthFromDate(value: string | null): string {
  return value?.slice(0, 7) ?? new Date().toISOString().slice(0, 7)
}

function hoursLabel(seconds: number | null): string {
  if (seconds === null) return '—'
  const hours = Math.floor(seconds / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  return `${hours}:${String(minutes).padStart(2, '0')}`
}

export default function T05TimesheetImport() {
  const { rows: reasons, error: reasonError } = useReasonCatalogue('attendance_correction')
  const upload = useUploadTimesheetImport()
  const previewMutation = usePreviewTimesheetImport()
  const confirmMutation = useConfirmTimesheetImport()
  const [file, setFile] = useState<File | null>(null)
  const [selectedReasonCodeId, setSelectedReasonCodeId] = useState('')
  const [defaultNote, setDefaultNote] = useState('')
  const [header, setHeader] = useState<TimesheetImportHeader | null>(null)
  const [mappingByField, setMappingByField] = useState<Partial<Record<TimesheetImportField, string>>>({})
  const [preview, setPreview] = useState<TimesheetImportPreview | null>(null)
  const [result, setResult] = useState<TimesheetImportResult | null>(null)
  const [filter, setFilter] = useState<'all' | TimesheetRowVerdict>('all')
  const [visibleCount, setVisibleCount] = useState(100)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reasonCodeId = selectedReasonCodeId || reasons[0]?.id || ''

  const mapping = useMemo(() => Object.fromEntries(
    Object.entries(mappingByField)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '')
      .map(([field, source]) => [source, field]),
  ) as Record<string, TimesheetImportField>, [mappingByField])

  // R11: clocks are required and there is no longer a totals alternative. The button stays
  // disabled until the file states BOTH, and the API refuses a mapping that does not with the
  // Arabic that names the fix («عمود الساعات لم يعد مقبولًا — أرسل وقت الدخول ووقت الخروج لكل صف»).
  const mappingValid = !!mappingByField.employee_number && !!mappingByField.date &&
    !!mappingByField.in && !!mappingByField.out
  const filteredRows = useMemo(() => (preview?.rows ?? []).filter((row) => filter === 'all' || row.verdict === filter), [filter, preview])
  const visibleRows = filteredRows.slice(0, visibleCount)

  function acceptUpload() {
    if (!file || !reasonCodeId || upload.isPending) return
    setError(null)
    upload.mutate({ file, default_reason_code_id: reasonCodeId, ...(defaultNote.trim() ? { default_note: defaultNote.trim() } : {}) }, {
      onSuccess: (uploaded) => {
        setHeader(uploaded)
        setMappingByField(Object.fromEntries(
          Object.entries(uploaded.suggested_mapping).map(([source, field]) => [field, source]),
        ))
        setPreview(null)
        setResult(null)
        setError(null)
      },
      onError: (cause) => setError(errorText(cause)),
    })
  }

  function requestPreview() {
    if (!header || !mappingValid || previewMutation.isPending) return
    setError(null)
    previewMutation.mutate({ id: header.id, mapping }, {
      onSuccess: (next) => {
        setPreview(next)
        setFilter('all')
        setVisibleCount(100)
        setError(null)
      },
      onError: (cause) => setError(errorText(cause)),
    })
  }

  function confirm() {
    if (!preview || !header || confirmMutation.isPending) return
    setError(null)
    confirmMutation.mutate(header.id, {
      onSuccess: (stored) => {
        setResult(stored)
        setConfirmOpen(false)
        setError(null)
      },
      onError: (cause) => setError(errorText(cause)),
    })
  }

  function reset() {
    setFile(null)
    setHeader(null)
    setMappingByField({})
    setPreview(null)
    setResult(null)
    setError(null)
    setVisibleCount(100)
  }

  return (
    <section className="flex flex-col gap-3 min-h-0" data-testid="t5-timesheet-panel">
      {error && <Callout tone="red" title="تعذّر إكمال الاستيراد">{error}</Callout>}
      {reasonError && <Callout tone="amber" title="تعذّر تحميل الأسباب">{reasonError}</Callout>}

      {!header && !result && <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)] gap-3">
        <div className="rounded border border-slate-200 bg-white p-3 space-y-3">
          <h2 className="text-sm font-bold text-slate-800">رفع كشف الدوام اليدوي</h2>
          <Field label="ملف CSV أو Excel" required hint="الحد الأعلى ٥٬٠٠٠ صف">
            <Input
              data-testid="t5-timesheet-file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </Field>
          <Field label="سبب الإدخال الافتراضي" required>
            <Select data-testid="t5-timesheet-reason" value={reasonCodeId} onChange={(event) => setSelectedReasonCodeId(event.target.value)}>
              <option value="">اختر السبب</option>
              {reasons.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar} · {reason.code}</option>)}
            </Select>
          </Field>
          <Field label="ملاحظة افتراضية" hint="تُستخدم إذا لم ترد ملاحظة في الصف">
            <Textarea data-testid="t5-timesheet-note" value={defaultNote} onChange={(event) => setDefaultNote(event.target.value)} maxLength={2000} />
          </Field>
          <div className="flex justify-start">
            <Button
              data-testid="t5-timesheet-upload"
              variant="primary"
              disabled={!file || !reasonCodeId || upload.isPending}
              onClick={acceptUpload}
            >{upload.isPending ? 'جارٍ قراءة الملف…' : 'رفع الملف ومتابعة الربط'}</Button>
          </div>
        </div>
        <Callout tone="blue" title="قبل التأكيد">
          راجع أسماء الموظفين والتواريخ والساعات بعد ربط الأعمدة. لا يُكتب أي سجل قبل التأكيد.
        </Callout>
      </div>}

      {header && !preview && !result && <div className="rounded border border-slate-200 bg-white p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-800">ربط الأعمدة</h2>
            <p className="text-[11px] text-slate-500">{header.file_name} · {header.row_count} صف</p>
          </div>
          <Button data-testid="t5-timesheet-reset-map" onClick={reset}>اختيار ملف آخر</Button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
          {FIELD_OPTIONS.map(({ field, label }) => (
            <Field key={field} label={label} required={field === 'employee_number' || field === 'date'}>
              <Select
                data-testid={`t5-timesheet-map-${field}`}
                value={mappingByField[field] ?? ''}
                onChange={(event) => setMappingByField((current) => ({ ...current, [field]: event.target.value || undefined }))}
              >
                <option value="">غير مربوط</option>
                {header.headers.map((column) => <option key={column} value={column}>{column}</option>)}
              </Select>
            </Field>
          ))}
        </div>
        <div className="flex justify-start">
          <Button data-testid="t5-timesheet-preview" variant="primary" disabled={!mappingValid || previewMutation.isPending} onClick={requestPreview}>
            {previewMutation.isPending ? 'جارٍ فحص الصفوف…' : 'معاينة الصفوف'}
          </Button>
        </div>
      </div>}

      {preview && !result && <>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2" data-testid="t5-timesheet-counts">
          <KpiCard label="الصفوف" value={<Num value={preview.counts.rows} kind="int" />} tone="slate" />
          <KpiCard label="إنشاء" value={<Num value={preview.counts.create} kind="int" />} tone="emerald" />
          <KpiCard label="تحديث" value={<Num value={preview.counts.update} kind="int" />} tone="blue" />
          <KpiCard label="كما هو" value={<Num value={preview.counts.unchanged} kind="int" />} tone="slate" />
          <KpiCard label="مرفوض" value={<Num value={preview.counts.reject} kind="int" />} tone="red" />
        </div>
        <div className="rounded border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">معاينة كشف الدوام</h2>
              <p className="text-[11px] text-slate-500">{header?.file_name}</p>
            </div>
            <Field label="تصفية حسب النتيجة">
              <Select data-testid="t5-timesheet-filter" value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter); setVisibleCount(100) }}>
                <option value="all">كل الصفوف</option>
                <option value="create">إنشاء</option>
                <option value="update">تحديث</option>
                <option value="unchanged">كما هو</option>
                <option value="reject">مرفوض</option>
              </Select>
            </Field>
          </div>
          <div className="overflow-auto max-h-[58vh] border border-slate-100 rounded">
            <table className="w-full border-collapse text-[11px] min-w-[960px]">
              <thead className="sticky top-0 bg-slate-50 text-slate-600"><tr>
                <th className="p-2 text-right">الموظف</th><th className="p-2 text-right">الرقم</th>
                <th className="p-2 text-right">التاريخ</th><th className="p-2 text-right">الدوام المقترح</th>
                <th className="p-2 text-right">السجل الحالي ومصدره</th><th className="p-2 text-right">النتيجة</th><th className="p-2 text-right">التوضيح</th>
              </tr></thead>
              <tbody>
                {visibleRows.map((row) => <tr key={row.row_no} data-testid={`t5-timesheet-row-${row.row_no}`} data-row-key={String(row.row_no)} className="border-t border-slate-100 align-top">
                  <td className="p-2 font-semibold">{row.employee_name ?? '—'}</td>
                  <td className="p-2 num" dir="ltr">{row.employee_number ?? '—'}</td>
                  <td className="p-2 num" dir="ltr">{row.entry_date ?? '—'}</td>
                  <td className="p-2 num" dir="ltr">{row.proposed.in_at && row.proposed.out_at ? `${row.proposed.in_at} – ${row.proposed.out_at}` : hoursLabel(row.proposed.seconds)}</td>
                  <td className="p-2">{row.existing ? <span><span className="num" dir="ltr">{row.existing.in_at && row.existing.out_at ? `${row.existing.in_at} – ${row.existing.out_at}` : hoursLabel(row.existing.seconds)}</span><span className="mr-1 text-slate-500">· {row.existing.source}</span></span> : '—'}</td>
                  <td className="p-2"><Badge tone={VERDICT_TONE[row.verdict]}>{VERDICT_LABEL[row.verdict]}</Badge></td>
                  <td className="p-2 text-red-700">{row.error_message_ar ?? '—'}</td>
                </tr>)}
                {visibleRows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">لا توجد صفوف بهذه النتيجة</td></tr>}
              </tbody>
            </table>
          </div>
          {filteredRows.length > visibleRows.length && <div className="text-center"><Button data-testid="t5-timesheet-more" onClick={() => setVisibleCount((count) => count + 100)}>عرض المزيد من الصفوف</Button></div>}
          <div className="flex flex-wrap justify-between gap-2">
            <Button data-testid="t5-timesheet-edit-mapping" onClick={() => setPreview(null)}>تعديل ربط الأعمدة</Button>
            <Button data-testid="t5-timesheet-confirm-open" variant="success" onClick={() => setConfirmOpen(true)}>تأكيد الصفوف الصالحة</Button>
          </div>
        </div>
      </>}

      {result && <div className="space-y-3" data-testid="t5-timesheet-results">
        <Callout tone="emerald" title="اكتمل الاستيراد">حُفظت النتائج لكل صف. الصفوف المرفوضة لم تُكتب.</Callout>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <KpiCard label="تم الإنشاء" value={<Num value={result.counts.created} kind="int" />} tone="emerald" />
          <KpiCard label="تم التحديث" value={<Num value={result.counts.updated} kind="int" />} tone="blue" />
          <KpiCard label="كما هو" value={<Num value={result.counts.unchanged} kind="int" />} tone="slate" />
          <KpiCard label="مرفوض" value={<Num value={result.counts.rejected} kind="int" />} tone="red" />
          <KpiCard label="تعذّر الحفظ" value={<Num value={result.counts.failed} kind="int" />} tone="amber" />
        </div>
        <div className="overflow-auto rounded border border-slate-200 bg-white">
          <table className="w-full border-collapse text-[11px] min-w-[620px]">
            <thead className="bg-slate-50"><tr><th className="p-2 text-right">الصف</th><th className="p-2 text-right">التاريخ</th><th className="p-2 text-right">النتيجة</th><th className="p-2 text-right">السبب</th><th className="p-2 text-right">الشهر</th></tr></thead>
            <tbody>{result.rows.map((row) => <tr key={row.row_no} data-testid={`t5-timesheet-result-row-${row.row_no}`} data-row-key={String(row.row_no)} className="border-t border-slate-100">
              <td className="p-2 num">{row.row_no}</td><td className="p-2 num" dir="ltr">{row.entry_date ?? '—'}</td>
              <td className="p-2"><Badge tone={OUTCOME_TONE[row.outcome]}>{OUTCOME_LABEL[row.outcome]}</Badge></td>
              <td className="p-2">{timesheetImportResultReason(row.code)}</td>
              <td className="p-2">{row.entry_date && <Link className="text-blue-700 hover:underline" to={`/attendance/monthly-grid?month=${monthFromDate(row.entry_date)}`}>فتح شهر الدوام</Link>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <div><Button data-testid="t5-timesheet-new" onClick={reset}>استيراد كشف آخر</Button></div>
      </div>}

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="تأكيد استيراد كشف الدوام"
        data-testid="dialog-timesheet-confirm"
        footer={<>
          <Button data-testid="t5-timesheet-confirm-cancel" onClick={() => setConfirmOpen(false)}>إلغاء</Button>
          <Button data-testid="t5-timesheet-confirm" variant="success" disabled={confirmMutation.isPending} onClick={confirm}>
            {confirmMutation.isPending ? 'جارٍ الحفظ…' : 'تأكيد الاستيراد'}
          </Button>
        </>}
      >
        <p>سيُنشأ {preview?.counts.create ?? 0} سجل ويُحدّث {preview?.counts.update ?? 0} سجل.</p>
        <p className="text-red-700">الصفوف المرفوضة لن تُكتب.</p>
        <p className="text-slate-500">لا يمكن إعادة تأكيد هذا الملف بعد اكتماله.</p>
      </Modal>
    </section>
  )
}
