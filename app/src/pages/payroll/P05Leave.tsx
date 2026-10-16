import { useState } from 'react'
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
import {
  useCreateLeaveRequest,
  useDecideLeaveRequest,
  useLeaveBalances,
  useLeaveRequests,
  useLeaveTypes,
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
import { TESTIDS } from '../../testids'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { LEAVE_BALANCE_SOURCE_LABEL_AR } from '@tajwal/contracts'

// ── display law for the wire's closed vocabularies (PD-6 keeps the approved page's own words) ──

const STATUS_LABEL: Record<LeaveRequestStatus, string> = {
  requested: 'بانتظار الموافقة',
  approved: 'معتمدة',
  rejected: 'مرفوضة',
  cancelled: 'ملغاة',
}

const STATUS_TONE: Record<LeaveRequestStatus, 'amber' | 'emerald' | 'red' | 'slate'> = {
  requested: 'amber',
  approved: 'emerald',
  rejected: 'red',
  cancelled: 'slate',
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

export default function Screen({ screen }: { screen: ScreenDef }) {
  const requestsPage = usePage('requests')
  const balancesPage = usePage('balances')
  const personsQuery = usePersons(OPTION_PAGE)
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

  const decide = useDecideLeaveRequest()
  const upload = useUploadLeaveDocument()
  const [openNew, setOpenNew] = useState(false)
  const [approveTarget, setApproveTarget] = useState<LeaveRequestRow | null>(null)
  const [conditionKind, setConditionKind] = useState('')
  const [note, setNote] = useState('')
  const [documentKey, setDocumentKey] = useState<string | null>(null)
  const [documentName, setDocumentName] = useState<string | null>(null)
  const [documentFile, setDocumentFile] = useState<File | null>(null)
  const [applied, setApplied] = useState<{ requestId: string; response: LeaveRequestApproveResponse } | null>(null)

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
              <div className="space-y-1">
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
