import { useMemo, useState } from 'react'
import {
  Briefcase, Plus, CalendarRange, CalendarDays, History, Percent,
  ShieldCheck, FileText, Search, Archive, GitBranch, Pencil, AlertTriangle, Lock,
} from 'lucide-react'
import {
  commercialContractSuccessorSchema,
  createClientSchema,
  updateCommercialContractSchema,
  CLIENT_STATUSES,
  SPECIAL_MONTH_BILLING_FACES,
} from '@tajwal/contracts'
import type {
  ClientStatus, CommercialContractSuccessorInput, SpecialMonthBillingFace,
} from '@tajwal/contracts'
import { Page, Control, ControlSelect, Timeline, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Checkbox, Stat, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import {
  useArchiveClient, useClients, useCommercialContracts, useCreateClient,
  useCreateContractSuccessor, useSites, useUpdateCommercialContract,
} from '../../api/org'
import type { ClientRow, CommercialContractRow } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'

/**
 * A-1 «العملاء والعقود التجارية» (spec §4 · §5, gate.md §3 check 8).
 *
 * One idea holds the screen together: **a commercial contract that has started is never
 * edited.** A renewal or an effective-dated change is a NEW ROW under the same
 * `(client_id, code)`, linked by `supersedes_commercial_contract_id`, and the version
 * card below is a walk down that chain — July's invoice has to stay explicable by the
 * contract version that was live in July. So an in-place `PUT` is offered only while
 * `valid_from` is still in the future; once it has passed the record is LOCKED (DS-59 —
 * read-only fields and a «مقفل» badge, never an error message after the click) and «عقد
 * خلف» is the way through.
 *
 * Two faces on this screen belong to later phases and are rendered `ReadOnly` with the
 * phase said out loud (§5): `holiday_recognition_policy_id` is written by phase 2
 * (BR-22, FR-FRI-11) and the special-month billing face is read against phase 7's linked
 * periods. A control that looks editable and silently does nothing is worse than an
 * absent one — an operations manager who has ticked «معترفة» for Cementra's Eid believes
 * the client is being billed for it.
 */

// ── vocabulary: the API's enums translated once, here ────────────────────────

const STATUS_LABEL_AR: Record<ClientStatus, string> = {
  active: 'نشط',
  renewing: 'قيد التجديد',
  ended: 'منتهٍ',
}

const STATUS_TONE: Record<ClientStatus, 'emerald' | 'amber' | 'slate'> = {
  active: 'emerald',
  renewing: 'amber',
  ended: 'slate',
}

/**
 * FR-ROS-5a(c). Deliberately NOT «قيمة ثابتة» / «نسبة مئوية»: those two were the labels
 * of a two-way switch this screen no longer offers, because the face is a term of a
 * contract that has started and changing it in place is a 409.
 */
const FACE_LABEL_AR: Record<SpecialMonthBillingFace, string> = {
  value: 'قيمة مقطوعة عن الشهر',
  ratio: 'نسبة من المطلوب',
}

const CORRECTION_LABEL_AR: Record<string, string> = {
  credit_note: 'إشعار دائن',
  next_period_adjustment: 'تسوية في الفترة التالية',
}

const pad = (n: number) => String(n).padStart(2, '0')
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** The chain, oldest first — `valid_from` ascending is the only order a timeline has. */
function chainOf(rows: readonly CommercialContractRow[]): CommercialContractRow[] {
  return [...rows].sort((a, b) => (a.valid_from < b.valid_from ? -1 : a.valid_from > b.valid_from ? 1 : 0))
}

type ContractForm = {
  validFrom: string
  validTo: string
  priceListId: string
  invoiceTemplateId: string
  face: SpecialMonthBillingFace
  billable: boolean
  approval: boolean
  reverifyDays: string
  correction: string
  status: ClientStatus
}

function formOf(row: CommercialContractRow): ContractForm {
  return {
    validFrom: row.valid_from,
    validTo: row.valid_to ?? '',
    priceListId: row.price_list_id ?? '',
    invoiceTemplateId: row.invoice_template_id ?? '',
    face: row.special_month_billing_face,
    billable: row.billable_default,
    approval: row.client_approval_enabled,
    reverifyDays: String(row.external_reverify_days),
    correction: row.correction_policy ?? '',
    status: row.status,
  }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const today = useMemo(() => isoOf(new Date()), [])

  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<ClientStatus | ''>('')
  const [selectedId, setSelectedId] = useState<string>()

  const clientsQuery = useClients({ status, q: query })
  const clients = clientsQuery.data?.rows ?? []
  const selected = clients.find((c) => c.id === selectedId) ?? clients[0]

  const contractsQuery = useCommercialContracts(selected?.id)
  const chain = chainOf(contractsQuery.data?.rows ?? [])
  const live = chain.find((c) => c.valid_from <= today && (c.valid_to === null || today < c.valid_to))
  const current = live ?? chain[chain.length - 1]
  const started = current ? current.valid_from <= today : false

  const sitesQuery = useSites(selected?.id)

  const createClient = useCreateClient()
  const archiveClient = useArchiveClient()
  const updateContract = useUpdateCommercialContract()
  const createSuccessor = useCreateContractSuccessor()

  // ── the three dialogues ────────────────────────────────────────────────────
  const [newClientOpen, setNewClientOpen] = useState(false)
  const [nCode, setNCode] = useState('')
  const [nNameAr, setNNameAr] = useState('')
  const [nNameEn, setNNameEn] = useState('')
  const [nStatus, setNStatus] = useState<ClientStatus>('active')
  const [newClientError, setNewClientError] = useState<string>()

  const [archiveOpen, setArchiveOpen] = useState(false)

  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState<ContractForm | null>(null)
  const [editError, setEditError] = useState<string>()

  const [successorOpen, setSuccessorOpen] = useState(false)
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [successorForm, setSuccessorForm] = useState<ContractForm | null>(null)
  const [successorError, setSuccessorError] = useState<string>()

  function openNewClient() {
    setNCode(''); setNNameAr(''); setNNameEn(''); setNStatus('active')
    setNewClientError(undefined)
    setNewClientOpen(true)
  }

  function submitNewClient() {
    const parsed = createClientSchema.safeParse({
      code: nCode,
      name_ar: nNameAr,
      name_en: nNameEn === '' ? null : nNameEn,
      tags: [],
      status: nStatus,
    })
    if (!parsed.success) {
      setNewClientError('راجع الرمز والاسم بالعربية — كلاهما مطلوب')
      return
    }
    createClient.mutate(parsed.data, {
      onSuccess: () => {
        setNewClientOpen(false)
      },
    })
  }

  function openEdit() {
    if (!current) return
    setEditForm(formOf(current))
    setEditError(undefined)
    setEditOpen(true)
  }

  function submitEdit() {
    if (!current || !editForm) return
    const parsed = updateCommercialContractSchema.safeParse({
      client_id: current.client_id,
      code: current.code,
      valid_from: editForm.validFrom,
      valid_to: editForm.validTo === '' ? null : editForm.validTo,
      price_list_id: editForm.priceListId === '' ? null : editForm.priceListId,
      invoice_template_id: editForm.invoiceTemplateId === '' ? null : editForm.invoiceTemplateId,
      special_month_billing_face: editForm.face,
      billable_default: editForm.billable,
      client_approval_enabled: editForm.approval,
      external_reverify_days: Number.parseInt(editForm.reverifyDays, 10),
      correction_policy: editForm.correction === '' ? null : editForm.correction,
      status: editForm.status,
    })
    if (!parsed.success) {
      setEditError('راجع تواريخ السريان — المدى نصف مفتوح [من، إلى)')
      return
    }
    setEditError(undefined)
    updateContract.mutate(
      { id: current.id, clientId: current.client_id, body: parsed.data },
      { onSuccess: () => setEditOpen(false) },
    )
  }

  function openSuccessor() {
    if (!current) return
    setSuccessorForm(formOf(current))
    setEffectiveFrom('')
    setSuccessorError(undefined)
    setSuccessorOpen(true)
  }

  /**
   * The successor payload is the CHANGED fields plus `effective_from` — never a copy of
   * the whole row. `commercialContractSuccessorSchema` refuses a body with no changed
   * field at all («a successor with no changed field is a version of nothing»), and that
   * refusal is worth catching here rather than after the round trip: an identical
   * successor closes a live row and opens a copy of it, so every downstream reference now
   * points at a version whose only difference is that somebody pressed save.
   */
  function submitSuccessor() {
    if (!current || !successorForm) return
    const changed: Partial<CommercialContractSuccessorInput> = {}
    const nextValidTo = successorForm.validTo === '' ? null : successorForm.validTo
    if (nextValidTo !== current.valid_to) changed.valid_to = nextValidTo
    const nextPriceList = successorForm.priceListId === '' ? null : successorForm.priceListId
    if (nextPriceList !== current.price_list_id) changed.price_list_id = nextPriceList
    const nextTemplate = successorForm.invoiceTemplateId === '' ? null : successorForm.invoiceTemplateId
    if (nextTemplate !== current.invoice_template_id) changed.invoice_template_id = nextTemplate
    if (successorForm.face !== current.special_month_billing_face) {
      changed.special_month_billing_face = successorForm.face
    }
    if (successorForm.billable !== current.billable_default) changed.billable_default = successorForm.billable
    if (successorForm.approval !== current.client_approval_enabled) {
      changed.client_approval_enabled = successorForm.approval
    }
    const nextDays = Number.parseInt(successorForm.reverifyDays, 10)
    if (Number.isFinite(nextDays) && nextDays !== current.external_reverify_days) {
      changed.external_reverify_days = nextDays
    }
    const nextCorrection = successorForm.correction === '' ? null : successorForm.correction
    if (nextCorrection !== current.correction_policy) {
      changed.correction_policy = nextCorrection as CommercialContractSuccessorInput['correction_policy']
    }
    if (successorForm.status !== current.status) changed.status = successorForm.status

    const parsed = commercialContractSuccessorSchema.safeParse({ effective_from: effectiveFrom, ...changed })
    if (!parsed.success) {
      setSuccessorError(
        Object.keys(changed).length === 0
          ? 'العقد الخلف لا بدّ أن يغيّر بنداً واحداً على الأقل — وإلا فهو إصدار عن لا شيء'
          : 'راجع تاريخ السريان — يُكتب بصيغة yyyy-MM-dd ويجب أن يسبق تاريخ الانتهاء',
      )
      return
    }
    setSuccessorError(undefined)
    createSuccessor.mutate(
      { id: current.id, clientId: current.client_id, body: parsed.data },
      { onSuccess: () => setSuccessorOpen(false) },
    )
  }

  // ── the client list ────────────────────────────────────────────────────────

  const clientCols: Col<ClientRow>[] = [
    {
      key: 'name', header: 'العميل', sticky: true,
      render: (c) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{c.name_ar}</div>
          {c.name_en && <div className="text-[10px] text-slate-400 num truncate">{c.name_en}</div>}
        </div>
      ),
    },
    { key: 'code', header: 'الرمز', render: (c) => <Code>{c.code}</Code> },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (c) => <Badge tone={STATUS_TONE[c.status]} dot>{STATUS_LABEL_AR[c.status]}</Badge>,
    },
    {
      key: 'archived', header: 'مؤرشف', align: 'center',
      render: (c) => c.archived_at ? <Badge tone="slate">مؤرشف</Badge> : <span className="text-slate-300">—</span>,
    },
  ]

  const contractError = updateContract.error ?? createSuccessor.error

  return (
    <Page
      screen={screen}
      icon={<Briefcase className="w-4 h-4" />}
      actions={
        <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewClient}>عميل جديد</Button>
      }
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input
              value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="اسم العميل، رقم العقد…"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-44"
            />
          </Control>
          <Control label="الحالة">
            <ControlSelect value={status} onChange={(e) => setStatus(e.target.value as ClientStatus | '')}>
              <option value="">الكل</option>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
            </ControlSelect>
          </Control>
          <span className="mr-auto" />
          {clientsQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      <div className="flex gap-3 flex-1 min-h-0 items-start">
        <Card
          title="العملاء والعقود"
          icon={<Briefcase className="w-3.5 h-3.5" />}
          refId="§3.2.1"
          className="w-[420px] shrink-0"
          bodyClass="p-0"
          footer={<RowCount n={clientsQuery.data?.total_row_count ?? 0} label="عميل" />}
        >
          {clientsQuery.isError ? (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل قائمة العملاء" className="m-3">
              {clientsQuery.error.messageAr || clientsQuery.error.messageEn}
            </Callout>
          ) : clients.length === 0 ? (
            <EmptyState
              title="لا يوجد عملاء"
              hint={clientsQuery.isPending ? 'جارٍ التحميل…' : 'لم يُسجَّل أي عميل مطابق في هذا الكيان القانوني بعد.'}
            />
          ) : (
            <DataTable
              cols={clientCols} rows={clients} rowKey={(c) => c.id}
              onRowClick={(c) => setSelectedId(c.id)} selectedKey={selected?.id}
            />
          )}
        </Card>

        <div className="flex-1 min-w-0 space-y-3">
          <Card
            title={`بيانات العقد — ${selected?.name_ar ?? '—'}`}
            icon={<CalendarRange className="w-3.5 h-3.5" />}
            refId="FR-BIL-4"
            actions={
              <span className="flex items-center gap-2">
                {selected && <Badge tone={STATUS_TONE[selected.status]} dot>{STATUS_LABEL_AR[selected.status]}</Badge>}
                {started && <Badge tone="slate"><Lock className="w-2.5 h-2.5" />مقفل</Badge>}
                <Button
                  variant="secondary" icon={<Pencil className="w-3.5 h-3.5" />}
                  disabled={!current || started} onClick={openEdit}
                >
                  تعديل العقد
                </Button>
                <Button
                  variant="primary" icon={<GitBranch className="w-3.5 h-3.5" />}
                  disabled={!current} onClick={openSuccessor}
                >
                  عقد خلف
                </Button>
                <Button
                  variant="ghost" icon={<Archive className="w-3.5 h-3.5" />}
                  disabled={!selected} onClick={() => setArchiveOpen(true)}
                >
                  أرشفة
                </Button>
              </span>
            }
          >
            {current ? (
              <>
                {started && (
                  <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="هذا الإصدار بدأ سريانه — للاطلاع فقط" right={<RefTag>PD-23</RefTag>} className="mb-3">
                    لا يُعدَّل عقد بدأ سريانه في مكانه؛ أي تغيير يُنشأ كعقد خلف بتاريخ سريان جديد، فتبقى فاتورة الشهر الماضي مفسَّرة بالإصدار الذي كان سارياً حينها.
                  </Callout>
                )}
                <div className="grid grid-cols-4 gap-3">
                  <Stat label="رقم العقد" value={<Code>{current.code}</Code>} />
                  <Stat label="ساري من" value={<Code>{fmtDate(current.valid_from)}</Code>} />
                  <Stat
                    label="ينتهي في"
                    value={current.valid_to ? <Code>{fmtDate(current.valid_to)}</Code> : <span className="text-emerald-600">مفتوح</span>}
                  />
                  <Stat label="عدد إصدارات العقد" value={<Num value={chain.length} kind="int" />} />
                  <Stat
                    label="قائمة الأسعار"
                    value={current.price_list_id ? <Code>{current.price_list_id}</Code> : <span className="text-slate-400">— غير مسندة</span>}
                  />
                  <Stat
                    label="قالب الفاتورة"
                    value={current.invoice_template_id ? <Code>{current.invoice_template_id}</Code> : <span className="text-slate-400">— غير مسند</span>}
                  />
                  <Stat label="عدد المواقع" value={<Num value={sitesQuery.data?.total_row_count ?? 0} kind="int" />} />
                  <Stat label="إعادة تحقق ممثلي العميل (يوم)" value={<Num value={current.external_reverify_days} kind="int" />} />
                </div>
                <div className="grid grid-cols-3 gap-3 mt-3 pt-3 border-t border-slate-100">
                  <ReadOnly
                    label="فوترة افتراضية للساعات"
                    refId="FR-BIL-4"
                    value={current.billable_default ? 'مفعّلة' : 'معطّلة'}
                  />
                  <ReadOnly
                    label="يتطلب اعتماد العميل على الكشوف"
                    value={
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck className="w-3 h-3 text-slate-400" />
                        {current.client_approval_enabled ? 'مطلوب' : 'غير مطلوب'}
                      </span>
                    }
                  />
                  <ReadOnly
                    label="سياسة التصحيح"
                    value={current.correction_policy ? CORRECTION_LABEL_AR[current.correction_policy] ?? current.correction_policy : '— تُقرَّر بالقاعدة'}
                  />
                </div>
              </>
            ) : (
              <EmptyState
                title="لا يوجد عقد تجاري لهذا العميل"
                hint={contractsQuery.isPending ? 'جارٍ التحميل…' : 'أنشئ عقداً بتاريخ سريان لبدء الفوترة.'}
              />
            )}
          </Card>

          <Card title="سجل إصدارات العقد" icon={<History className="w-3.5 h-3.5" />} refId="§3.2.1" bodyClass="pt-2">
            {contractsQuery.isError ? (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل سلسلة الإصدارات">
                {contractsQuery.error.messageAr || contractsQuery.error.messageEn}
              </Callout>
            ) : chain.length === 0 ? (
              <EmptyState title="لا توجد إصدارات" hint={contractsQuery.isPending ? 'جارٍ التحميل…' : undefined} />
            ) : (
              <Timeline
                items={chain.map((version, idx) => ({
                  time: `${fmtDate(version.valid_from)} → ${version.valid_to ? fmtDate(version.valid_to) : 'ساري'}`,
                  title: <span>إصدار <span className="num">{idx + 1}</span></span>,
                  body: (
                    <span>
                      {version.supersedes_commercial_contract_id ? 'خلف للإصدار السابق' : 'الإصدار الأول تحت هذا الرمز'}
                      {' · '}وجه الشهر الخاص: {FACE_LABEL_AR[version.special_month_billing_face]}
                      {' · '}اعتماد العميل: {version.client_approval_enabled ? 'مطلوب' : 'غير مطلوب'}
                    </span>
                  ),
                  tone: (version.id === current?.id ? 'blue' : 'slate') as 'blue' | 'slate',
                }))}
              />
            )}
          </Card>

          <Card
            title="الاعتراف بالعطل الرسمية لهذا العميل"
            icon={<CalendarDays className="w-3.5 h-3.5" />}
            refId="BR-22 · FR-FRI-11"
          >
            <ReadOnly
              label="سياسة الاعتراف بالعطل المرتبطة بالعقد"
              value={current?.holiday_recognition_policy_id
                ? <Code>{current.holiday_recognition_policy_id}</Code>
                : <span className="text-slate-400">— لم تُسند بعد</span>}
            />
            <Callout tone="slate" className="mt-2">
              سياسات العطل تُكتب في المرحلة الثانية (تقويم العطل A-8)، ولا يوجد في هذه المرحلة أي مصدر لحالة الاعتراف لكل عطلة لكل عميل. تُعرض هنا للاطلاع فقط حتى تُملأ.
            </Callout>
          </Card>

          <Card title="وجه الفوترة للأشهر الخاصة" icon={<Percent className="w-3.5 h-3.5" />} refId="FR-ROS-5a(c)">
            <ReadOnly
              label="وجه الفوترة في هذا الإصدار"
              value={current ? FACE_LABEL_AR[current.special_month_billing_face] : '—'}
            />
            <Callout tone="slate" className="mt-2">
              الوجه بندٌ من بنود العقد: تغييره على عقد بدأ سريانه يكون بعقد خلف لا بتبديله في مكانه. أما الأشهر الخاصة المرتبطة (رمضان، الصيانة السنوية) والفجوة بين وجه الرواتب ووجه الفوترة فتُحسب في المرحلة السابعة — FR-ROS-5a(d).
            </Callout>
          </Card>
        </div>
      </div>

      {/* ── new client ───────────────────────────────────────────────────── */}
      <Modal
        open={newClientOpen} onClose={() => setNewClientOpen(false)}
        title="عميل جديد" icon={<Plus className="w-4 h-4" />}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewClientOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitNewClient} disabled={createClient.isPending}>حفظ العميل</Button>
          </>
        }
      >
        {createClient.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء العميل">
            {createClient.error.messageAr || createClient.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرمز" required error={newClientError}>
            <Input value={nCode} onChange={(e) => setNCode(e.target.value)} />
          </Field>
          <Field label="الاسم بالعربية" required>
            <Input value={nNameAr} onChange={(e) => setNNameAr(e.target.value)} />
          </Field>
          <Field label="الاسم بالإنجليزية">
            <Input value={nNameEn} onChange={(e) => setNNameEn(e.target.value)} />
          </Field>
          <Field label="حالة التعاقد">
            <Select value={nStatus} onChange={(e) => setNStatus(e.target.value as ClientStatus)}>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
            </Select>
          </Field>
        </div>
      </Modal>

      {/* ── archive (INV-10: archived, never deleted) ─────────────────────── */}
      <Modal
        open={archiveOpen} onClose={() => setArchiveOpen(false)}
        title={`أرشفة العميل — ${selected?.name_ar ?? ''}`} icon={<Archive className="w-4 h-4" />}
        footer={
          <>
            <Button variant="ghost" onClick={() => setArchiveOpen(false)}>إلغاء</Button>
            <Button
              variant="danger"
              disabled={!selected || archiveClient.isPending}
              onClick={() => {
                if (!selected) return
                archiveClient.mutate(selected.id, { onSuccess: () => setArchiveOpen(false) })
              }}
            >
              تأكيد
            </Button>
          </>
        }
      >
        {archiveClient.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت الأرشفة">
            {archiveClient.error.messageAr || archiveClient.error.messageEn}
          </Callout>
        )}
        <p className="text-[11px] text-slate-600 leading-relaxed">
          لا يُحذف شيء في هذا النظام: تُضبط علامة الأرشفة ويبقى السجل، لأن كل عقد وموقع وفاتورة وحدث تدقيق أشار إلى هذا العميل يجب أن يظل قابلاً للحل — العميل المؤرشف ما زال هو الجواب على «من فُوتر في أيار؟».
        </p>
      </Modal>

      {/* ── in-place edit, while valid_from is still in the future ────────── */}
      <Modal
        open={editOpen} onClose={() => setEditOpen(false)}
        title={`تعديل العقد — ${current?.code ?? ''}`} icon={<Pencil className="w-4 h-4" />}
        refId={current?.id} width="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitEdit} disabled={updateContract.isPending}>حفظ</Button>
          </>
        }
      >
        {editForm && (
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="ساري من تاريخ"
              required
              error={updateContract.isError ? (updateContract.error.messageAr || updateContract.error.messageEn) : editError}
            >
              <Input type="date" numeric value={editForm.validFrom} onChange={(e) => setEditForm({ ...editForm, validFrom: e.target.value })} />
            </Field>
            <Field label="حتى تاريخ" hint="اتركها فارغة لعقد مفتوح">
              <Input type="date" numeric value={editForm.validTo} onChange={(e) => setEditForm({ ...editForm, validTo: e.target.value })} />
            </Field>
            <Field label="معرّف قائمة الأسعار">
              <Input value={editForm.priceListId} onChange={(e) => setEditForm({ ...editForm, priceListId: e.target.value })} />
            </Field>
            <Field label="معرّف قالب الفاتورة">
              <Input value={editForm.invoiceTemplateId} onChange={(e) => setEditForm({ ...editForm, invoiceTemplateId: e.target.value })} />
            </Field>
            <Field label="وجه الفوترة للأشهر الخاصة" refId="FR-ROS-5a(c)">
              <Select value={editForm.face} onChange={(e) => setEditForm({ ...editForm, face: e.target.value as SpecialMonthBillingFace })}>
                {SPECIAL_MONTH_BILLING_FACES.map((f) => <option key={f} value={f}>{FACE_LABEL_AR[f]}</option>)}
              </Select>
            </Field>
            <Field label="حالة التعاقد">
              <Select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as ClientStatus })}>
                {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
              </Select>
            </Field>
            <Field label="إعادة تحقق ممثلي العميل (يوم)">
              <Input type="number" numeric value={editForm.reverifyDays} onChange={(e) => setEditForm({ ...editForm, reverifyDays: e.target.value })} />
            </Field>
            <div className="flex flex-col justify-end gap-2">
              <Checkbox
                checked={editForm.billable}
                onChange={(e) => setEditForm({ ...editForm, billable: e.target.checked })}
                label="فوترة افتراضية للساعات"
              />
              <Checkbox
                checked={editForm.approval}
                onChange={(e) => setEditForm({ ...editForm, approval: e.target.checked })}
                label="يتطلب اعتماد العميل على الكشوف"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ── successor (gate.md §3.8) ──────────────────────────────────────── */}
      <Modal
        open={successorOpen} onClose={() => setSuccessorOpen(false)}
        title={`عقد خلف — ${current?.code ?? ''}`} icon={<GitBranch className="w-4 h-4" />}
        refId={current?.id} width="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSuccessorOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitSuccessor} disabled={createSuccessor.isPending}>حفظ</Button>
          </>
        }
      >
        {successorForm && (
          <>
            <Callout tone="blue" title="العقد الخلف يُغلق الإصدار الحالي ويفتح التالي في اليوم نفسه" right={<RefTag>PD-23</RefTag>}>
              المدى نصف مفتوح: الإصدار السابق يُغلق في تاريخ السريان نفسه الذي يفتح فيه الخلف، فلا يوجد يوم واحد يسري فيه إصداران ولا يوم لا يسري فيه أيّهما. الرمز والعميل لا يُعادان في الطلب — الخلف هو العقد نفسه تحت الرمز نفسه.
            </Callout>
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="ساري اعتباراً من"
                required
                error={createSuccessor.isError ? (createSuccessor.error.messageAr || createSuccessor.error.messageEn) : successorError}
              >
                <Input type="date" numeric value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
              </Field>
              <Field label="حتى تاريخ" hint="اتركها فارغة لعقد مفتوح">
                <Input type="date" numeric value={successorForm.validTo} onChange={(e) => setSuccessorForm({ ...successorForm, validTo: e.target.value })} />
              </Field>
              <Field label="معرّف قائمة الأسعار">
                <Input value={successorForm.priceListId} onChange={(e) => setSuccessorForm({ ...successorForm, priceListId: e.target.value })} />
              </Field>
              <Field label="معرّف قالب الفاتورة">
                <Input value={successorForm.invoiceTemplateId} onChange={(e) => setSuccessorForm({ ...successorForm, invoiceTemplateId: e.target.value })} />
              </Field>
              <Field label="وجه الفوترة للأشهر الخاصة" refId="FR-ROS-5a(c)">
                <Select value={successorForm.face} onChange={(e) => setSuccessorForm({ ...successorForm, face: e.target.value as SpecialMonthBillingFace })}>
                  {SPECIAL_MONTH_BILLING_FACES.map((f) => <option key={f} value={f}>{FACE_LABEL_AR[f]}</option>)}
                </Select>
              </Field>
              <Field label="حالة التعاقد">
                <Select value={successorForm.status} onChange={(e) => setSuccessorForm({ ...successorForm, status: e.target.value as ClientStatus })}>
                  {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
                </Select>
              </Field>
              <Field label="إعادة تحقق ممثلي العميل (يوم)">
                <Input type="number" numeric value={successorForm.reverifyDays} onChange={(e) => setSuccessorForm({ ...successorForm, reverifyDays: e.target.value })} />
              </Field>
              <div className="flex flex-col justify-end gap-2">
                <Checkbox
                  checked={successorForm.billable}
                  onChange={(e) => setSuccessorForm({ ...successorForm, billable: e.target.checked })}
                  label="فوترة افتراضية للساعات"
                />
                <Checkbox
                  checked={successorForm.approval}
                  onChange={(e) => setSuccessorForm({ ...successorForm, approval: e.target.checked })}
                  label="يتطلب اعتماد العميل على الكشوف"
                />
              </div>
            </div>
          </>
        )}
      </Modal>

      {contractError && !editOpen && !successorOpen && (
        <Callout tone="red" icon={<FileText className="w-3.5 h-3.5" />} title="تعذّر حفظ التغيير على العقد" className="shrink-0">
          {contractError.messageAr || contractError.messageEn}
        </Callout>
      )}
    </Page>
  )
}
