import { useEffect, useState } from 'react'
import { TESTIDS } from '../../testids'
import { CalendarOff, Check, X, Plus, FileWarning, FileCheck2, Upload, Download, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, ReadOnly } from '../../ui/Field'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import { Modal } from '../../ui/Modal'
import { useContracts, usePersons } from '../../api/identity'
import { useMe } from '../../api/auth'
import {
  useCreateLeaveRequest,
  useDecideLeaveRequest,
  useLeaveBalances,
  useLeaveRequests,
  useLeaveTypes,
  useAllLeaveCorrections,
  useLeaveCorrectionPreview,
  useLeaveCorrectionReasons,
  useProposeLeaveCorrection,
  useDecideLeaveCorrection,
  useUploadLeaveDocument,
} from '../../api/leave'
import type {
  LeaveBalanceRow,
  LeaveRequestApproveResponse,
  LeaveRequestRow,
  LeaveRequestStatus,
  LeaveTypeRow,
} from '../../api/leave'
import { fmtDate } from '../../lib/format'
import { todayIso } from '../../lib/iso-date'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { LEAVE_BALANCE_SOURCE_LABEL_AR } from '@tajwal/contracts'

// ── display law for the wire's closed vocabularies (PD-6 keeps the approved page's own words) ──

const STATUS_LABEL: Record<LeaveRequestStatus, string> = {
  requested: 'بانتظار الموافقة',
  approved: 'معتمدة',
  rejected: 'مرفوضة',
  cancelled: 'ملغاة',
  superseded: 'استبدلت بتصحيح معتمد',
}

const STATUS_TONE: Record<LeaveRequestStatus, 'amber' | 'emerald' | 'red' | 'slate'> = {
  requested: 'amber',
  approved: 'emerald',
  rejected: 'red',
  cancelled: 'slate',
  superseded: 'slate',
}

/** condition_kind is <extensible> on the wire; the approval STATES one of these. */
const CONDITIONS: { value: string; label: string }[] = [
  { value: '', label: 'بلا شرط (الشريحة غير المشروطة)' },
  { value: 'hospitalised', label: 'دخول مستشفى' },
  { value: 'medical_committee', label: 'قرار لجنة طبية' },
]

const FIELD_LABEL_AR: Record<string, string> = {
  person_id: 'الموظف',
  employment_contract_id: 'العقد',
  leave_type_id: 'نوع الإجازة',
  from_date: 'من',
  to_date: 'إلى',
  document_key: 'وثيقة مساندة',
  condition_kind: 'الشرط',
  note: 'الملاحظة',
}

function fieldLabel(path: string): string {
  const field = path.split('.').at(-1) ?? path
  return FIELD_LABEL_AR[field] ?? 'حقل النموذج'
}

function inclusiveDays(from: string, to: string): string {
  const fromMs = Date.parse(`${from}T00:00:00Z`)
  const toMs = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return '0'
  const days = Math.round((toMs - fromMs) / 86400000) + 1
  return String(Math.max(0, days))
}

/**
 * `tier_applied` is deliberately `z.array(z.unknown())` on the wire
 * (`leave.ts:169`); each element is read field-by-field and an element that is
 * not an object is dropped rather than guessed at.
 */
type AppliedDay = { day: number | null; pct: string | null; conditionKind: string | null; reasonAr: string | null }

function readApplied(entry: unknown): AppliedDay | null {
  if (typeof entry !== 'object' || entry === null) return null
  const e = entry as Record<string, unknown>
  const day =
    typeof e['day'] === 'number' ? e['day']
    : typeof e['day_index'] === 'number' ? e['day_index']
    : typeof e['day_counter'] === 'number' ? e['day_counter']
    : null
  const pct = typeof e['pct'] === 'string' ? e['pct'] : typeof e['pay_percentage'] === 'string' ? e['pay_percentage'] : null
  const conditionKind = typeof e['condition_kind'] === 'string' ? e['condition_kind'] : null
  const reasonAr = typeof e['reason_ar'] === 'string' ? e['reason_ar'] : null
  return { day, pct, conditionKind, reasonAr }
}

/** PD-178: a 422's `details.fields[]` messages render inline beside the field they name. */
function fieldMessages(details: Record<string, unknown> | undefined): { path: string; message_ar: string }[] {
  const raw = details?.['fields']
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return []
    const e = entry as Record<string, unknown>
    const path = typeof e['path'] === 'string' ? e['path'] : ''
    const message = typeof e['message_ar'] === 'string' ? e['message_ar'] : ''
    return message ? [{ path, message_ar: message }] : []
  })
}

// ── the new-request form: separate component so its reads mount only while open ─

function NewRequestForm({
  personId,
  types,
  onClose,
}: {
  personId: string | null
  types: LeaveTypeRow[]
  onClose: () => void
}) {
  const [typeId, setTypeId] = useState(types[0]?.id ?? '')
  const [from, setFrom] = useState(() => todayIso())
  const [to, setTo] = useState(() => todayIso())
  const [contractId, setContractId] = useState('')
  const [documentKey, setDocumentKey] = useState<string | null>(null)
  const [documentName, setDocumentName] = useState<string | null>(null)
  const [documentFile, setDocumentFile] = useState<File | null>(null)
  const contractsQuery = useContracts(personId ?? undefined, from, OPTION_PAGE)
  const contracts = contractsQuery.data?.rows ?? []
  const effectiveContractId = contractId || contracts[0]?.id || ''
  const create = useCreateLeaveRequest()
  const upload = useUploadLeaveDocument()

  function submit() {
    if (!personId || !typeId || !effectiveContractId) return
    create.mutate(
      {
        person_id: personId,
        employment_contract_id: effectiveContractId,
        leave_type_id: typeId,
        from_date: from,
        to_date: to,
        days: inclusiveDays(from, to),
        document_key: documentKey,
      },
      { onSuccess: () => onClose() },
    )
  }

  return (
    <>
      <Field label="نوع الإجازة">
        <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name_ar}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="من">
          <Input type="date" numeric value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="إلى">
          <Input type="date" numeric value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <Field label="العقد" hint={contractsQuery.isLoading ? 'جارٍ جلب عقود الشخص…' : undefined}>
        <Select value={effectiveContractId} onChange={(e) => setContractId(e.target.value)}>
          {contracts.length === 0 && <option value="">— لا عقد سارٍ في هذا التاريخ —</option>}
          {contracts.map((c) => (
            <option key={c.id} value={c.id}>
              {[c.job_title_ar, c.site_name_ar, c.department_name_ar].filter(Boolean).join(' · ') || 'عقد العمل'} · {fmtDate(c.effective_from)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <ReadOnly label="عدد الأيام المطلوبة" value={<Num value={inclusiveDays(from, to)} kind="int" bold />} />
        <ReadOnly label="التاريخ" value={<Code>{fmtDate(from)}</Code>} />
      </div>
      <Field label="وثيقة مساندة (اختياري)" hint="تُرفع إلى مخزن المستندات ويُحفظ مرجعها مع الطلب">
        <div className="flex items-center gap-2">
          <Input
            type="file"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file || !personId) return
              setDocumentFile(file)
              setDocumentName(file.name)
              upload.mutate({ personId, file }, { onSuccess: (doc) => setDocumentKey(doc.object_key) })
            }}
          />
          {upload.isPending && <Upload className="w-4 h-4 text-blue-500 animate-pulse" />}
        </div>
      </Field>
      {documentKey && (
        <div className="flex items-center gap-2 text-[10px] text-emerald-700">
          <span>مستند مرفوع{documentName ? ` — ${documentName}` : ''}</span>
          <Button
            variant="ghost"
            icon={<Download className="w-3 h-3" />}
            disabled={!documentFile}
            onClick={() => {
              if (!documentFile) return
              const url = URL.createObjectURL(documentFile)
              const link = window.document.createElement('a')
              link.href = url
              link.download = documentName ?? 'document'
              link.click()
              URL.revokeObjectURL(url)
            }}
          >
            تنزيل المستند
          </Button>
        </div>
      )}
      {upload.isError && (
        <p className="text-[11px] text-red-700 bg-red-50 border border-red-300 rounded p-1.5">
          {upload.error.messageAr || upload.error.messageEn}
        </p>
      )}
      {create.isError && (
        <Callout tone="red" title="تعذّر إنشاء الطلب">
          {create.error.messageAr || create.error.messageEn}
        </Callout>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={onClose}>
          إلغاء
        </Button>
        <Button variant="primary" onClick={submit} disabled={!effectiveContractId || create.isPending}>
          إرسال الطلب
        </Button>
      </div>
    </>
  )
}

type CorrectionRangeDraft = { from_date: string; to_date: string }

function retainedRangesAfterAttendance(from: string, to: string, attendedDates: readonly string[]): CorrectionRangeDraft[] {
  const attended = new Set(attendedDates)
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  const days: string[] = []
  for (let cursor = start; cursor <= end; cursor += 86_400_000) days.push(new Date(cursor).toISOString().slice(0, 10))
  const ranges: CorrectionRangeDraft[] = []
  for (const date of days) {
    if (attended.has(date)) continue
    const previous = ranges.at(-1)
    if (previous && Date.parse(`${previous.to_date}T00:00:00Z`) + 86_400_000 === Date.parse(`${date}T00:00:00Z`)) {
      previous.to_date = date
    } else {
      ranges.push({ from_date: date, to_date: date })
    }
  }
  return ranges
}

function LeaveCorrectionDialog({
  request,
  onClose,
}: {
  request: LeaveRequestRow | null
  onClose: () => void
}) {
  const [kind, setKind] = useState<'cancel' | 'replace'>('cancel')
  const [ranges, setRanges] = useState<CorrectionRangeDraft[]>([])
  const preview = useLeaveCorrectionPreview(request?.id, request ? {
    kind,
    ranges: kind === 'replace' ? ranges : [],
  } : undefined)
  const reasons = useLeaveCorrectionReasons()
  const propose = useProposeLeaveCorrection()
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    setKind('cancel')
    setRanges([])
    setReasonCodeId('')
    setNote('')
    propose.reset()
  }, [request?.id])

  useEffect(() => {
    if (request && preview.data) {
      setRanges(retainedRangesAfterAttendance(request.from_date, request.to_date, preview.data.attended_dates))
    }
  // A draft range change refreshes tier impact but must not reset the employee's edits.
  }, [request?.id, preview.data?.attended_dates.join('|')])

  useEffect(() => {
    if (!reasonCodeId && reasons.data?.rows[0]) setReasonCodeId(reasons.data.rows[0].id)
  }, [reasonCodeId, reasons.data])

  function submit() {
    if (!request || !reasonCodeId || note.trim().length < 3 || preview.isLoading) return
    propose.mutate(
      {
        leaveRequestId: request.id,
        body: {
          kind,
          ranges: kind === 'replace' ? ranges : [],
          reason_code_id: reasonCodeId,
          note: note.trim(),
        },
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Modal
      open={request !== null}
      onClose={onClose}
      title="تصحيح إجازة معتمدة"
      icon={<CalendarOff className="w-4 h-4" />}
      footer={(
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button
            data-testid={TESTIDS.p5.correctionSubmit}
            variant="primary"
            onClick={submit}
            disabled={!request || !reasonCodeId || note.trim().length < 3 || preview.isLoading || propose.isPending}
          >
            إرسال طلب التصحيح للمراجعة
          </Button>
        </div>
      )}
    >
      {request && (
        <div data-testid={TESTIDS.p5.correctionDialog} className="space-y-3">
          <p className="text-xs text-slate-600">
            {request.person_name_ar ?? 'الموظف'} — <Code>{fmtDate(request.from_date)} … {fmtDate(request.to_date)}</Code>
          </p>
          <div data-testid={TESTIDS.p5.correctionAttendance} className="rounded border border-amber-200 bg-amber-50 p-2 text-xs">
            <div className="font-semibold text-amber-900">أيام الحضور المسجّل</div>
            {preview.isLoading ? <p className="text-amber-800">جارٍ فحص الحضور والجدول…</p> : (
              <p className="text-amber-800">
                {preview.data?.attended_dates.length
                  ? preview.data.attended_dates.map(fmtDate).join('، ')
                  : 'لا توجد أيام حضور مثبتة ضمن هذه الإجازة'}
              </p>
            )}
            {preview.data?.non_working_dates.length ? (
              <p className="mt-1 text-slate-600">أيام غير عاملة: {preview.data.non_working_dates.map(fmtDate).join('، ')}</p>
            ) : null}
            {preview.data?.later_tier_impacts.map((impact) => (
              <p key={impact.request_id} className="mt-1 text-amber-900" data-testid={TESTIDS.p5.correctionTierWarning}>
                طلب لاحق {fmtDate(impact.from_date)}–{fmtDate(impact.to_date)}: تتغير أرقام أيام الشريحة من {impact.old_day_index_from}–{impact.old_day_index_to} إلى {impact.new_day_index_from}–{impact.new_day_index_to}.
                {impact.percentage_would_change ? ' قد تختلف نسبة الأجر وفق الشرائح الحالية.' : ' نسبة الأجر لا تتغير وفق الشرائح الحالية.'}
              </p>
            ))}
          </div>
          <Field label="طريقة التصحيح" required>
            <Select data-testid={TESTIDS.p5.correctionKind} value={kind} onChange={(event) => setKind(event.target.value as 'cancel' | 'replace')}>
              <option value="cancel">إلغاء الإجازة كاملة</option>
              <option value="replace">الإبقاء على فترات الإجازة التي لم يعمل فيها الموظف</option>
            </Select>
          </Field>
          {kind === 'replace' && (
            <div className="space-y-2 rounded border border-slate-200 p-2">
              <div className="text-[11px] text-slate-600">الفترات المحتفظ بها. الأيام المحذوفة يجب أن تكون أيام حضور مثبتة أو أياماً غير عاملة.</div>
              {ranges.map((range, index) => (
                <div key={index} data-testid={TESTIDS.p5.correctionRangeRow(index)} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                  <Field label="من">
                    <Input data-testid={TESTIDS.p5.correctionRangeFrom(index)} type="date" numeric value={range.from_date}
                      onChange={(event) => setRanges((current) => current.map((row, i) => i === index ? { ...row, from_date: event.target.value } : row))} />
                  </Field>
                  <Field label="إلى">
                    <Input data-testid={TESTIDS.p5.correctionRangeTo(index)} type="date" numeric value={range.to_date}
                      onChange={(event) => setRanges((current) => current.map((row, i) => i === index ? { ...row, to_date: event.target.value } : row))} />
                  </Field>
                  <Button variant="ghost" onClick={() => setRanges((current) => current.filter((_, i) => i !== index))} aria-label="حذف الفترة">حذف</Button>
                </div>
              ))}
              <Button data-testid={TESTIDS.p5.correctionAddRange} variant="secondary" onClick={() => setRanges((current) => [...current, { from_date: request.from_date, to_date: request.to_date }])}>
                إضافة فترة
              </Button>
            </div>
          )}
          <Field label="سبب التصحيح" required>
            <Select data-testid={TESTIDS.p5.correctionReason} value={reasonCodeId} onChange={(event) => setReasonCodeId(event.target.value)}>
              {reasons.data?.rows.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="ملاحظة توضح سبب التصحيح" required>
            <Input data-testid={TESTIDS.p5.correctionNote} value={note} onChange={(event) => setNote(event.target.value)} placeholder="مثال: عمل الموظف في اليوم المثبت بالحضور" />
          </Field>
          {(preview.isError || reasons.isError || propose.isError) && (
            <Callout tone="red" title="تعذّر إنشاء طلب التصحيح">
              {preview.error?.messageAr || reasons.error?.messageAr || propose.error?.messageAr || 'تحقق من سبب التصحيح والملاحظة.'}
            </Callout>
          )}
        </div>
      )}
    </Modal>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const requestsPage = usePage('requests')
  const balancesPage = usePage('balances')
  const personsQuery = usePersons(OPTION_PAGE)
  const meQuery = useMe()
  const persons = personsQuery.data?.rows ?? []
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null)
  const [picked, setPicked] = useState<PersonRef | null>(null)
  const personId = selectedPersonId ?? persons[0]?.id ?? null

  const [asOf, setAsOf] = useState(() => todayIso())
  const [statusFilter, setStatusFilter] = useState<'all' | LeaveRequestStatus>('all')

  const typesQuery = useLeaveTypes(OPTION_PAGE)
  const types = typesQuery.data?.rows ?? []
  const balancesQuery = useLeaveBalances(personId, asOf, balancesPage)
  const requestsQuery = useLeaveRequests(personId, asOf, {
    page: requestsPage.page,
    limit: requestsPage.limit,
    status: statusFilter === 'all' ? undefined : statusFilter,
  })
  const correctionsQuery = useAllLeaveCorrections(personId)

  const decide = useDecideLeaveRequest()
  const decideCorrection = useDecideLeaveCorrection()
  const upload = useUploadLeaveDocument()
  const [openNew, setOpenNew] = useState(false)
  const [approveTarget, setApproveTarget] = useState<LeaveRequestRow | null>(null)
  const [conditionKind, setConditionKind] = useState('')
  const [note, setNote] = useState('')
  const [documentKey, setDocumentKey] = useState<string | null>(null)
  const [documentName, setDocumentName] = useState<string | null>(null)
  const [documentFile, setDocumentFile] = useState<File | null>(null)
  const [applied, setApplied] = useState<{ requestId: string; response: LeaveRequestApproveResponse } | null>(null)
  const [correctionTarget, setCorrectionTarget] = useState<LeaveRequestRow | null>(null)
  const permissions = meQuery.data?.permissions ?? []
  const currentUserId = meQuery.data?.user.id ?? ''
  const canCorrect = permissions.includes('payroll.leave.correct')
  const canApproveCorrection = permissions.includes('payroll.leave.correct_approve')

  const personById = new Map(persons.map((p) => [p.id, p]))
  const typeById = new Map(types.map((t) => [t.id, t]))

  const serverRequestRows = requestsQuery.data?.rows ?? []
  // `status` is intentionally absent from the strict leave-request query schema;
  // preserve the screen filter as a local projection of the returned rows.
  const requestRows = statusFilter === 'all'
    ? serverRequestRows
    : serverRequestRows.filter((request) => request.status === statusFilter)
  const requestTotal = statusFilter === 'all'
    ? requestsQuery.data?.total_row_count ?? 0
    : requestRows.length

  const balanceRows = balancesQuery.data?.rows ?? []
  const balanceTotal = balancesQuery.data?.total_row_count ?? 0
  const correctionRows = correctionsQuery.data?.rows ?? []
  const pendingCorrections = correctionRows.filter((row) => row.status === 'proposed')
  const pendingOriginalIds = new Set(pendingCorrections.map((row) => row.original_leave_request_id))

  function openApprove(row: LeaveRequestRow) {
    decide.reset()
    upload.reset()
    setApproveTarget(row)
    setConditionKind('')
    setNote('')
    setDocumentKey(null)
    setDocumentName(null)
    setDocumentFile(null)
  }

  function confirmApprove() {
    if (!approveTarget) return
    const target = approveTarget
    decide.mutate(
      {
        id: target.id,
        decision: 'approve',
        body: { note: note.trim() || null, document_key: documentKey, condition_kind: conditionKind || null },
      },
      {
        onSuccess: (response) => {
          setApplied({ requestId: target.id, response })
          setApproveTarget(null)
        },
      },
    )
  }

  function reject(row: LeaveRequestRow) {
    decide.mutate({
      id: row.id,
      decision: 'reject',
      body: { note: null, document_key: null, condition_kind: null },
    })
  }

  const appliedDays = (applied?.response.tier_applied ?? []).map(readApplied).filter((d): d is AppliedDay => d !== null)

  const cols: Col<LeaveRequestRow>[] = [
    {
      key: 'emp',
      header: 'الموظف',
      render: (r) => {
        const person = personById.get(r.person_id)
        return (
          <div>
            <div className="font-bold text-slate-800">{r.person_name_ar ?? person?.name_ar ?? '—'}</div>
            {(r.master_job_number ?? person?.master_job_number) && (
              <Code className="text-[10px] text-slate-400">{r.master_job_number ?? person?.master_job_number}</Code>
            )}
            <div className="text-[10px] text-slate-400">
              {[r.job_title_ar, r.site_name_ar, r.department_name_ar].filter(Boolean).join(' · ') || '—'}
            </div>
          </div>
        )
      },
    },
    {
      key: 'type',
      header: 'نوع الإجازة',
      render: (r) => <Badge tone="blue">{typeById.get(r.leave_type_id)?.name_ar ?? '—'}</Badge>,
    },
    {
      key: 'range',
      header: 'من — إلى',
      render: (r) => (
        <span className="flex flex-col">
          <Code>{fmtDate(r.from_date)}</Code>
          <Code className="text-slate-400">{fmtDate(r.to_date)}</Code>
        </span>
      ),
    },
    {
      key: 'days',
      header: 'المطلوب / المعتمد',
      numeric: true,
      render: (r) => (
        <span className="flex items-center gap-1.5 justify-end">
          <Num value={r.days} />
          {r.capped_at_balance && <Badge tone="amber">مسقوف عند الرصيد</Badge>}
          {r.unpaid_days !== '0.00' && (
            <span data-testid={TESTIDS.p5.unpaidDays}>
              <Badge tone="red">{r.unpaid_days} يوم غير مدفوع · 0٪</Badge>
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'doc',
      header: 'الوثيقة',
      align: 'center',
      render: (r) =>
        r.document_key ? (
          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700">
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>{r.document_filename ?? 'مستند مرفوع'}</span>
            <Button variant="ghost" icon={<Download className="w-3 h-3" />} disabled>
              تنزيل
            </Button>
          </span>
        ) : (
          <FileWarning className="w-3.5 h-3.5 text-slate-300 inline" />
        ),
    },
    {
      key: 'status',
      header: 'الحالة',
      render: (r) => <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>,
    },
    {
      key: 'actions',
      header: 'إجراء',
      align: 'center',
      render: (r) =>
        r.status === 'requested' ? (
          <span className="flex items-center gap-1 justify-center">
            <Button variant="success" onClick={() => openApprove(r)} className="!px-2 !py-1">
              <Check className="w-3 h-3" />
              اعتماد
            </Button>
            <Button variant="danger" onClick={() => reject(r)} className="!px-2 !py-1" disabled={decide.isPending}>
              <X className="w-3 h-3" />
              رفض
            </Button>
          </span>
        ) : r.status === 'approved' && canCorrect ? (
          <Button
            data-testid={TESTIDS.p5.correctionOpen(r.id)}
            variant="secondary"
            onClick={() => setCorrectionTarget(r)}
            disabled={pendingOriginalIds.has(r.id)}
            className="!px-2 !py-1"
          >
            تصحيح إجازة معتمدة
          </Button>
        ) : (
          <span className="text-[10px] text-slate-400">{r.decided_at ? fmtDate(r.decided_at) : '—'}</span>
        ),
    },
  ]

  const balCols: Col<LeaveBalanceRow>[] = [
    {
      key: 'type',
      header: 'نوع الإجازة',
      sticky: true,
      render: (b) => <span className="font-bold text-slate-800">{typeById.get(b.leave_type_id)?.name_ar ?? '—'}</span>,
    },
    { key: 'asOf', header: 'كما في', render: (b) => <Code className="text-slate-500">{fmtDate(b.as_of)}</Code> },
    { key: 'anchor', header: 'مرسى السنة التعاقدية', render: (b) => <Code className="text-slate-500">{fmtDate(b.contract_year_anchor)}</Code> },
    { key: 'opening', header: 'رصيد افتتاحي', numeric: true, render: (b) => <Num value={b.opening_days} /> },
    { key: 'accrued', header: 'المستحق', numeric: true, render: (b) => <Num value={b.accrued} /> },
    { key: 'taken', header: 'المستخدم', numeric: true, render: (b) => <Num value={b.taken} tone={b.taken.startsWith('-') ? 'bad' : 'plain'} /> },
    { key: 'unpaid', header: 'أيام مرضية غير مدفوعة', numeric: true, render: (b) => <Num value={b.unpaid_days} tone={b.unpaid_days === '0.00' ? 'plain' : 'bad'} /> },
    { key: 'adjusted', header: 'تسوية', numeric: true, render: (b) => <Num value={b.adjusted} /> },
    {
      key: 'available',
      header: 'المتاح',
      numeric: true,
      render: (b) => <Num value={b.available} tone={b.available.trimStart().startsWith('-') ? 'bad' : 'total'} bold />,
    },
    { key: 'source', header: 'المصدر', render: (b) => <Badge tone="slate">{LEAVE_BALANCE_SOURCE_LABEL_AR[b.source]}</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarOff className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموظف">
            <PersonPicker
              value={personId}
              selected={picked}
      onChange={(next) => { setPicked(next); setSelectedPersonId(next?.id ?? null); requestsPage.resetPage(); balancesPage.resetPage() }}
            />
          </Control>
          <Control label="كما في">
            <input
              type="date"
              value={asOf}
              onChange={(e) => { setAsOf(e.target.value); requestsPage.resetPage(); balancesPage.resetPage() }}
              className="num text-xs bg-transparent border-0 focus:outline-none text-slate-800"
            />
          </Control>
          <Control label="الحالة">
            <ControlSelect value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as 'all' | LeaveRequestStatus); requestsPage.resetPage() }}>
              <option value="all">الكل</option>
              {(Object.keys(STATUS_LABEL) as LeaveRequestStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </ControlSelect>
          </Control>
        </>
      }
      actions={
        <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setOpenNew(true)} disabled={!personId}>
          طلب إجازة جديد
        </Button>
      }
    >
      {requestsQuery.isError && (
        <Callout tone="red" className="shrink-0" title="تعذّر جلب طلبات الإجازات">
          {requestsQuery.error.messageAr || requestsQuery.error.messageEn}
        </Callout>
      )}

      <Card
        className="shrink-0"
        title="طلبات الإجازات"
        icon={<CalendarOff className="w-3.5 h-3.5" />}
        refId="FR-PAY-15"
        dense
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={requestTotal} label="طلب" />
            <Pager page={requestsPage.page} limit={requestsPage.limit} totalRowCount={requestTotal} onPage={requestsPage.setPage} />
          </div>
        )}
      >
        <DataTable cols={cols} rows={requestRows} rowKey={(r) => r.id} totals={requestsQuery.data?.totals} totalRowCount={requestTotal} />
      </Card>

      {pendingCorrections.length > 0 && (
        <Card className="shrink-0" title="تصحيحات بانتظار الموافقة" icon={<AlertTriangle className="w-3.5 h-3.5" />} dense>
          {decideCorrection.isError && (
            <div className="p-2"><Callout tone="red" title="تعذّر البت في التصحيح">{decideCorrection.error.messageAr || decideCorrection.error.messageEn}</Callout></div>
          )}
          <div className="divide-y divide-slate-100">
            {pendingCorrections.map((correction) => {
              const original = serverRequestRows.find((row) => row.id === correction.original_leave_request_id)
              const isSameActor = correction.proposed_by === currentUserId
              return (
                <div key={correction.id} data-testid={TESTIDS.p5.pendingCorrectionRow} className="flex flex-wrap items-center justify-between gap-3 p-2 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800">
                      {original?.person_name_ar ?? personById.get(personId ?? '')?.name_ar ?? 'الموظف'} — {correction.reason_name_ar}
                    </div>
                    <div className="text-slate-500">
                      الإجازة الأصلية {original ? `${fmtDate(original.from_date)} … ${fmtDate(original.to_date)}` : ''}
                      {correction.kind === 'cancel' ? ' · إلغاء كامل' : ` · الفترات المحتفظ بها: ${correction.ranges.map((range) => `${fmtDate(range.from_date)}–${fmtDate(range.to_date)}`).join('، ')}`}
                    </div>
                    <div className="text-slate-600">{correction.note}</div>
                    {isSameActor && <div className="text-amber-800">يلزم مستخدم آخر للموافقة على هذا التصحيح.</div>}
                  </div>
                  <div className="flex gap-2">
                    {canApproveCorrection && (
                      <>
                      <Button data-testid={TESTIDS.p5.approveCorrection(correction.id)} variant="success" disabled={isSameActor || decideCorrection.isPending}
                        onClick={() => decideCorrection.mutate({ correctionId: correction.id, decision: 'approve', body: { decision_note: null } })}>
                        اعتماد التصحيح
                      </Button>
                      <Button data-testid={TESTIDS.p5.rejectCorrection(correction.id)} variant="danger" disabled={isSameActor || decideCorrection.isPending}
                        onClick={() => decideCorrection.mutate({ correctionId: correction.id, decision: 'reject', body: { decision_note: null } })}>
                        رفض التصحيح
                      </Button>
                      </>
                    )}
                    {canCorrect && correction.proposed_by === currentUserId && (
                      <Button data-testid={TESTIDS.p5.withdrawCorrection(correction.id)} variant="secondary" disabled={decideCorrection.isPending}
                        onClick={() => decideCorrection.mutate({ correctionId: correction.id, decision: 'withdraw', body: { decision_note: null } })}>
                        سحب الطلب
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {correctionRows.length > 0 && (
        <Card data-testid={TESTIDS.p5.correctionHistory} className="shrink-0" title="سجل تصحيحات الإجازات" icon={<FileCheck2 className="w-3.5 h-3.5" />} dense>
          <div className="divide-y divide-slate-100">
            {correctionRows.map((correction) => {
              const original = serverRequestRows.find((row) => row.id === correction.original_leave_request_id)
              const statusLabel = correction.status === 'proposed' ? 'بانتظار الموافقة'
                : correction.status === 'approved' ? 'تصحيح معتمد'
                  : correction.status === 'rejected' ? 'تصحيح مرفوض' : 'طلب مسحوب'
              return (
                <div key={correction.id} data-testid={TESTIDS.p5.correctionHistoryRow(correction.id)} className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2 p-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-800">{original ? `${fmtDate(original.from_date)} … ${fmtDate(original.to_date)}` : 'الإجازة الأصلية'} · {correction.reason_name_ar}</div>
                    <div className="text-slate-500">{correction.note}</div>
                    {correction.ranges.length > 0 && (
                      <div className="mt-1 text-slate-600">الإجازة المحتفظ بها: {correction.ranges.map((range) => `${fmtDate(range.from_date)}–${fmtDate(range.to_date)}`).join('، ')}</div>
                    )}
                    {correction.motivating_queue_items.length > 0 && (
                      <div className="mt-1 text-slate-600">عناصر مراجعة مرتبطة: {correction.motivating_queue_items.map((item) => fmtDate(item.date)).join('، ')}</div>
                    )}
                    {correction.later_tier_impacts.map((impact) => (
                      <div key={impact.request_id} className="mt-1 text-amber-900" data-testid={TESTIDS.p5.correctionTierWarning}>
                        طلب لاحق {fmtDate(impact.from_date)}–{fmtDate(impact.to_date)}: تتغير أرقام أيام الشريحة من {impact.old_day_index_from}–{impact.old_day_index_to} إلى {impact.new_day_index_from}–{impact.new_day_index_to}.
                        {impact.percentage_would_change ? ' قد تختلف نسبة الأجر وفق الشرائح الحالية.' : ' نسبة الأجر لا تتغير وفق الشرائح الحالية.'}
                      </div>
                    ))}
                  </div>
                  <Badge tone={correction.status === 'approved' ? 'emerald' : correction.status === 'proposed' ? 'amber' : 'slate'}>{statusLabel}</Badge>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="طلبات بانتظار الموافقة"
          value={<Num value={requestsQuery.data?.totals?.requested_count ?? 0} kind="int" />}
          tone="amber"
          context={<RowCount n={requestTotal} label="طلب معروض" />}
        />
        <KpiCard
          label="طلبات مسقوفة عند الرصيد"
          value={<Num value={requestsQuery.data?.totals?.capped_count ?? 0} kind="int" />}
          tone="red"
          context={<RowCount n={requestTotal} label="طلب معروض" />}
        />
        <KpiCard
          label="معتمدة"
          value={<Num value={requestsQuery.data?.totals?.approved_count ?? 0} kind="int" />}
          tone="emerald"
          context={<RowCount n={requestTotal} label="طلب معروض" />}
        />
        <KpiCard
          label="أنواع الإجازات المهيّأة"
          value={<Num value={typesQuery.data?.total_row_count ?? 0} kind="int" />}
          tone="blue"
          context="A-7 · FR-PAY-15"
        />
      </div>

      <Card
        className="shrink-0"
        title="الشريحة المطبَّقة يومياً"
        icon={<FileWarning className="w-3.5 h-3.5" />}
        refId="§2.7 · FR-PAY-15"
        dense
        bodyClass="p-3"
        footer={applied ? <RowCount n={appliedDays.length} label="يوم محسوب" /> : undefined}
      >
        <p className="text-[11px] text-slate-500 mb-2">
          الشريحة تُحلّ لكل يوم على حدة حسب الشرط الذي يصرّح به المعتمِد: يوم يقع خارج شرائح الشرط لا شريحة له — نسبة{' '}
          <span className="num">0</span> وسبب مذكور. الشرطان المتعارضان على نفس المدى (مثل <span className="num">15–28</span>) لا يُجمعان.
        </p>
        {appliedDays.length === 0 ? (
          <div className="text-[11px] text-slate-400 py-3 text-center">
            لم يُعتمد أي طلب في هذه الجلسة بعد — اعتمد طلباً ليظهر توزيع شرائحه يوماً بيوم.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[10px] text-slate-600 border-b border-slate-200">
                  <th className="p-2 text-right font-semibold">اليوم</th>
                  <th className="p-2 text-right font-semibold">النسبة</th>
                  <th className="p-2 text-right font-semibold">الشرط</th>
                  <th className="p-2 text-right font-semibold">السبب</th>
                </tr>
              </thead>
              <tbody>
                {appliedDays.map((d, i) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="p-2">
                      {d.day !== null ? <Num value={d.day} kind="int" /> : '—'}
                    </td>
                    <td className="p-2">
                      {d.pct !== null ? <Num value={d.pct} suffix="٪" tone={d.pct.startsWith('0') ? 'bad' : 'plain'} /> : '—'}
                    </td>
                    <td className="p-2">{d.conditionKind ? CONDITIONS.find((c) => c.value === d.conditionKind)?.label ?? '—' : '—'}</td>
                    <td className="p-2 text-[11px] text-slate-600">{d.reasonAr ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        className="shrink-0"
        title="الأرصدة لكل موظف حسب نوع الإجازة"
        icon={<CalendarOff className="w-3.5 h-3.5" />}
        refId="§5.5.4"
        dense
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={balanceTotal} label="رصيد" />
            <Pager page={balancesPage.page} limit={balancesPage.limit} totalRowCount={balanceTotal} onPage={balancesPage.setPage} />
          </div>
        )}
      >
        {balancesQuery.isError && (
          <div className="p-2">
            <Callout tone="red" title="تعذّر جلب الأرصدة">
              {balancesQuery.error.messageAr || balancesQuery.error.messageEn}
            </Callout>
          </div>
        )}
        <DataTable rowTestId={TESTIDS.p5.balanceRow} cols={balCols} rows={balanceRows} rowKey={(b) => b.id} totalRowCount={balanceTotal} totals={balancesQuery.data?.totals} />
      </Card>

      <Modal
        open={openNew}
        onClose={() => setOpenNew(false)}
        title="طلب إجازة جديد"
        icon={<Plus className="w-4 h-4" />}
        refId="FR-PAY-15"
        footer={null}
      >
        {personId && types.length > 0 ? (
          <NewRequestForm personId={personId} types={types} onClose={() => setOpenNew(false)} />
        ) : (
          <EmptyState title="لا يمكن إنشاء طلب" hint="اختر موظفاً وانتظر تحميل أنواع الإجازات." />
        )}
      </Modal>

      <LeaveCorrectionDialog request={correctionTarget} onClose={() => setCorrectionTarget(null)} />

      <Modal
        open={approveTarget !== null}
        onClose={() => setApproveTarget(null)}
        title="اعتماد طلب إجازة"
        icon={<CheckCircle2 className="w-4 h-4" />}
        refId="PD-372"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApproveTarget(null)}>
              إلغاء
            </Button>
            <Button variant="success" icon={<Check className="w-3.5 h-3.5" />} onClick={confirmApprove} disabled={decide.isPending}>
              اعتماد الطلب
            </Button>
          </>
        }
      >
        {approveTarget && (
          <>
            <div className="text-[11px] text-slate-600">
              {approveTarget.person_name_ar ?? personById.get(approveTarget.person_id)?.name_ar ?? '—'} —{' '}
              {typeById.get(approveTarget.leave_type_id)?.name_ar ?? '—'} —{' '}
              <Code>
                {fmtDate(approveTarget.from_date)} … {fmtDate(approveTarget.to_date)}
              </Code>{' '}
              (<Num value={approveTarget.days} /> يوم)
            </div>
            <Field label="الشرط الذي تدعمه الوثيقة" required>
              <Select value={conditionKind} onChange={(e) => setConditionKind(e.target.value)}>
                {CONDITIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="ملاحظة (اختياري)">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظة الاعتماد" />
            </Field>
            <Field label="وثيقة الشرط" hint="تقرير طبي أو إفادة — تُرفع إلى مخزن المستندات">
              <div className="flex items-center gap-2">
                <Input
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (!file || !approveTarget) return
                    setDocumentFile(file)
                    setDocumentName(file.name)
                    upload.mutate(
                      { personId: approveTarget.person_id, file },
                      { onSuccess: (doc) => setDocumentKey(doc.object_key) },
                    )
                  }}
                />
                {upload.isPending && <Upload className="w-4 h-4 text-blue-500 animate-pulse" />}
              </div>
            </Field>
            {documentKey && (
              <div className="flex items-center gap-2 text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded p-1.5">
                <span>مستند مرفوع{documentName ? ` — ${documentName}` : ''}</span>
                <Button
                  variant="ghost"
                  icon={<Download className="w-3 h-3" />}
                  disabled={!documentFile}
                  onClick={() => {
                    if (!documentFile) return
                    const url = URL.createObjectURL(documentFile)
                    const link = window.document.createElement('a')
                    link.href = url
                    link.download = documentName ?? 'document'
                    link.click()
                    URL.revokeObjectURL(url)
                  }}
                >
                  تنزيل المستند
                </Button>
              </div>
            )}
            {upload.isError && (
              <p className="text-[11px] text-red-700 bg-red-50 border border-red-300 rounded p-1.5">
                {upload.error.messageAr || upload.error.messageEn}
              </p>
            )}
            {decide.isError && (
              <div data-testid={TESTIDS.p5.approvalError} className="space-y-1">
                <div className="flex items-start gap-1.5 text-[11px] text-red-700 bg-red-50 border border-red-300 rounded p-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="font-bold">{decide.error.messageAr || decide.error.messageEn}</span>
                </div>
                {fieldMessages(decide.error.details).map((f, i) => (
                  <div key={i} className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-1.5">
                    {fieldLabel(f.path)}: {f.message_ar}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Modal>
    </Page>
  )
}
