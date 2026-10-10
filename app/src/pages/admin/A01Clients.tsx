import { useMemo, useState } from 'react'
import {
  Briefcase, Plus, CalendarRange, CalendarDays, History, Percent,
  FileText, FilePlus, Search, Archive, ArchiveRestore, GitBranch, Pencil, AlertTriangle, Lock,
} from 'lucide-react'
import {
  commercialContractSuccessorSchema,
  createClientSchema,
  updateClientSchema,
  createCommercialContractSchema,
  updateCommercialContractSchema,
  CLIENT_STATUSES,
  SPECIAL_MONTH_BILLING_FACES,
  SPECIAL_MONTH_BILLING_FACE_LABEL_AR,
  BILLING_INVOICE_BASIS_LABEL_AR,
  COST_BASIS_LABEL_AR,
  HOUR_CLASS_LABEL_AR,
} from '@tajwal/contracts'
import type {
  ClientStatus, CommercialContractSuccessorInput, PriceListRow, PriceListStatus, SpecialMonthBillingFace,
} from '@tajwal/contracts'
import { Page, Control, ControlSelect, Timeline, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, RefTag } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Checkbox, Stat, ReadOnly } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SearchSelect, type SearchSelectOption } from '../../ui/SearchSelect'
import { fmtDate } from '../../lib/format'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { parseIntegerInput } from '../../lib/integer-input'
import { businessToday } from '../../lib/business-date'
import {
  useArchiveClient, useClients, useCommercialContracts, useCreateClient, useUpdateClient,
  useCreateCommercialContract, useCreateContractSuccessor, usePriceListsOfContracts, useSites,
  useUnarchiveClient, useUpdateCommercialContract,
} from '../../api/org'
import { useInvoiceTemplates } from '../../api/invoices'
import { usePage } from '../../api/query-plumbing'
import type { ApiError } from '../../api/client'
import type { ClientRow, CommercialContractRow } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'
import { TESTIDS } from '../../testids'

/**
 * A-1 «العملاء والعقود التجارية» (spec §4 · §5, gate.md §3 check 8).
 *
 * One idea holds the screen together: **a commercial contract's dated terms stay fixed
 * after it starts, while its optional number remains an editable label.** A renewal or an effective-dated change is a NEW ROW in the same `series_id`,
 * linked by `supersedes_commercial_contract_id`, and the version
 * card below is a walk down that chain — July's invoice has to stay explicable by the
 * contract version that was live in July. So a started row exposes only its number for
 * in-place editing; changes to dates and terms use «إصدار جديد للعقد».
 *
 * The chain has to START somewhere: a client whose contract list is empty gets «إنشاء
 * عقد» instead (`POST /commercial-contracts`, the first version under a new series —
 * `supersedes_commercial_contract_id` NULL, nothing to overlap with). It is offered only
 * while the chain is empty: once any version exists, a renewal is a successor and a
 * second series would be a separate contract, and this screen keys everything on the chain.
 * The create body IS the edit body (`updateCommercialContractSchema` is the create
 * schema) plus `client_id` and the optional `contract_number`, so the dialogues share one terms block.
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

const CORRECTION_LABEL_AR: Record<string, string> = {
  credit_note: 'إشعار دائن',
  next_period_adjustment: 'تسوية في الفترة التالية',
  client_choice: 'حسب اختيار العميل في كل حالة',
}

/** `price_list.status`, the words A-4 uses for the same three states. */
const PRICE_LIST_STATUS_LABEL_AR: Record<PriceListStatus, string> = {
  draft: 'مسودة',
  active: 'سارية',
  superseded: 'مستبدلة',
}

/** The chain, oldest first — `valid_from` ascending is the only order a timeline has. */
function chainOf(rows: readonly CommercialContractRow[]): CommercialContractRow[] {
  return [...rows].sort((a, b) => (a.valid_from < b.valid_from ? -1 : a.valid_from > b.valid_from ? 1 : 0))
}

function chainsOf(rows: readonly CommercialContractRow[]): CommercialContractRow[][] {
  const groups = new Map<string, CommercialContractRow[]>()
  for (const row of rows) groups.set(row.series_id, [...(groups.get(row.series_id) ?? []), row])
  return [...groups.values()].map(chainOf)
}

type ContractForm = {
  contractNumber: string
  validFrom: string
  validTo: string
  priceListId: string
  invoiceTemplateId: string
  face: SpecialMonthBillingFace
  billable: boolean
  reverifyDays: string
  correction: string
  status: ClientStatus
}

function formOf(row: CommercialContractRow): ContractForm {
  return {
    contractNumber: row.contract_number ?? '',
    validFrom: row.valid_from,
    validTo: row.valid_to ?? '',
    priceListId: row.price_list_id ?? '',
    invoiceTemplateId: row.invoice_template_id ?? '',
    face: row.special_month_billing_face,
    billable: row.billable_default,
    reverifyDays: String(row.external_reverify_days),
    correction: row.correction_policy ?? '',
    status: row.status,
  }
}

/**
 * A first contract starts from `createCommercialContractSchema`'s own `.default()`s, so
 * what the form shows before anybody touches it is what the server would write for a
 * body that named only `client_id`, `code` and `valid_from`. `validFrom` is the one
 * required field with no default — the date is the whole decision.
 */
const FIRST_CONTRACT_FORM: ContractForm = {
  contractNumber: '',
  validFrom: '',
  validTo: '',
  priceListId: '',
  invoiceTemplateId: '',
  face: 'value',
  billable: true,
  reverifyDays: '90',
  correction: '',
  status: 'active',
}

/**
 * The create schema's refusals, by the field they land on. The message is what the user
 * has to change, not what Zod said: «رقم العقد» is a code the exclusion constraint keys
 * on, and the two dates are half-open `[from, to)`.
 */
const FIRST_CONTRACT_FIELD_ERROR_AR: Record<string, string> = {
  code: 'رقم العقد مطلوب — حروف لاتينية وأرقام ونقطة وشرطة وشرطة سفلية، حتى 40 حرفاً',
  valid_from: 'تاريخ بدء السريان مطلوب بصيغة yyyy-MM-dd',
  valid_to: 'راجع تواريخ السريان — المدى نصف مفتوح [من، إلى)',
  external_reverify_days: 'إعادة التحقق تُكتب بالأيام، بين 1 و3650',
}

/**
 * What the price-list picker has to offer, computed ONCE per selected client and handed
 * to all three dialogues. The lists a contract may point at are the ones hanging under a
 * version of its OWN chain (`price_list.commercial_contract_id` → a version row, and
 * `commercial_contract.price_list_id` is an FK back to `price_list`, 0102): a first
 * contract therefore has none to choose from until it exists, and a successor chooses
 * among its predecessors' lists. No status is filtered out — the server accepts any
 * list of the estate on the pointer, and A-4 is where a list's status is managed; the
 * status is shown beside the code so the choice is an informed one.
 */
type PriceListChoices = {
  options: SearchSelectOption[]
  isPending: boolean
  error: ApiError | null
  truncated?: boolean
  /** Why the picker is inert — said instead of an empty list that looks like a fact. */
  unavailable?: string
}

function priceListOptionsOf(rows: readonly PriceListRow[], contractLabelOf: Map<string, string>): SearchSelectOption[] {
  return rows.map((list) => ({
    value: list.id,
    label: list.name_ar,
    hint: `${PRICE_LIST_STATUS_LABEL_AR[list.status]} · ${fmtDate(list.valid_from)} → ${list.valid_to ? fmtDate(list.valid_to) : 'مفتوحة'}` +
      (contractLabelOf.get(list.commercial_contract_id) ? ` · عقد ${contractLabelOf.get(list.commercial_contract_id)}` : ''),
    keywords: `${list.id} ${list.name_ar}`,
  }))
}

/**
 * The eight terms every contract dialogue edits — the end date, the two references, the
 * special-month face, the contracting status, the re-verification cadence and the two
 * flags. Edit, successor and first-contract each put their own start date ABOVE this
 * block (`valid_from`, `effective_from`, `valid_from`) because that is the field whose
 * meaning differs between them; the terms themselves do not.
 *
 * Two references, two different situations. The price list is a picker over the chain's
 * lists (`priceLists`), `''` meaning «غير مسندة» exactly as the `<select>` convention has
 * it, and a saved id the picker cannot find is kept on screen as itself rather than
 * shown as nothing — an edit that silently dropped a pointer would be a change nobody
 * made. Invoice templates are configuration and remain read-only here; the screen shows
 * the saved template name from the billing catalogue.
 */
function ContractTermsFields({
  form, setForm, priceLists, invoiceTemplateName,
}: {
  form: ContractForm
  setForm: (next: ContractForm) => void
  priceLists: PriceListChoices
  invoiceTemplateName?: string
}) {
  const priceListOptions = useMemo(() => {
    if (form.priceListId === '' || priceLists.options.some((option) => option.value === form.priceListId)) {
      return priceLists.options
    }
    return [
      {
        value: form.priceListId,
        label: 'قائمة أسعار محفوظة',
        hint: `معرّف القائمة: ${form.priceListId} · ليست ضمن قوائم هذه السلسلة`,
      },
      ...priceLists.options,
    ]
  }, [form.priceListId, priceLists.options])
  const priceListInert = priceLists.isPending || !!priceLists.unavailable
  return (
    <>
      <Field label="حتى تاريخ" hint="اتركها فارغة لعقد مفتوح">
        <Input data-testid={TESTIDS.a1.contractValidTo} type="date" numeric value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} />
      </Field>
      <Field
        label="قائمة الأسعار"
        hint={priceLists.unavailable ?? (priceLists.error ? undefined : 'قوائم هذه السلسلة من العقود — تُدار في شاشة قوائم الأسعار')}
        error={priceLists.error ? (priceLists.error.messageAr || priceLists.error.messageEn) : undefined}
      >
        <SearchSelect
          data-testid={TESTIDS.a1.contractPriceList}
          aria-label="قائمة الأسعار"
          value={form.priceListId}
          onChange={(value) => setForm({ ...form, priceListId: value })}
          options={priceListOptions}
          disabled={priceListInert}
          emptyLabel={priceLists.isPending ? 'جارٍ التحميل…' : priceLists.unavailable ? '— لا قوائم بعد —' : '— غير مسندة —'}
          noMatchLabel={priceLists.options.length === 0 ? 'لا توجد قوائم أسعار لهذا العقد بعد' : 'لا نتائج مطابقة'}
        />
        {priceLists.truncated && (
          <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — ضيّق البحث</span>
        )}
      </Field>
      <ReadOnly
        label="قالب الفاتورة"
        refId="B-2"
        value={form.invoiceTemplateId
          ? <span>{invoiceTemplateName ?? 'قالب فاتورة محفوظ'}</span>
          : <span className="text-slate-400">— غير مسند · قوالب الفواتير تُبنى في مرحلة الفوترة</span>}
      />
      <Field label="وجه الفوترة للأشهر الخاصة" refId="FR-ROS-5a(c)">
        <Select value={form.face} onChange={(e) => setForm({ ...form, face: e.target.value as SpecialMonthBillingFace })}>
          {SPECIAL_MONTH_BILLING_FACES.map((f) => <option key={f} value={f}>{SPECIAL_MONTH_BILLING_FACE_LABEL_AR[f]}</option>)}
        </Select>
      </Field>
      <Field label="حالة التعاقد">
        <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ClientStatus })}>
          {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
        </Select>
      </Field>
      <Field label="إعادة تحقق ممثلي العميل (يوم)">
        <Input type="number" numeric value={form.reverifyDays} onChange={(e) => setForm({ ...form, reverifyDays: e.target.value })} />
      </Field>
      <div className="flex flex-col justify-end gap-2">
        <Checkbox
          checked={form.billable}
          onChange={(e) => setForm({ ...form, billable: e.target.checked })}
          label="فوترة افتراضية للساعات"
        />
      </div>
      <Callout tone="slate" title="اعتماد العميل" className="col-span-2">
        مشاركة العميل تُحدد بمحطة «ممثل العميل» في سلسلة الاعتماد، وليس بخيار مستقل في العقد.
      </Callout>
    </>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const today = useMemo(() => businessToday(), [])

  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<ClientStatus | ''>('')
  /** PD-43: archived clients leave the default list; this is the opt-in that shows them. */
  const [includeArchived, setIncludeArchived] = useState(false)
  const [selectedId, setSelectedId] = useState<string>()
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>()
  const { page, limit, setPage, resetPage } = usePage()

  const clientsQuery = useClients({ page, limit, status, q: query, ...(includeArchived ? { includeArchived: true } : {}) })
  const clients = clientsQuery.data?.rows ?? []
  const selected = clients.find((c) => c.id === selectedId) ?? clients[0]

  const contractsQuery = useCommercialContracts(selected?.id, undefined, { page: 1, limit: 500 })
  const allContracts = chainOf(contractsQuery.data?.rows ?? [])
  const contractChains = chainsOf(allContracts)
  const liveContract = allContracts.find((c) => c.valid_from <= today && (c.valid_to === null || today < c.valid_to))
  const preferredSeriesId = selectedSeriesId && contractChains.some((versions) => versions[0]?.series_id === selectedSeriesId)
    ? selectedSeriesId
    : liveContract?.series_id ?? contractChains.at(-1)?.[0]?.series_id
  const chain = contractChains.find((versions) => versions[0]?.series_id === preferredSeriesId) ?? []
  const live = chain.find((c) => c.valid_from <= today && (c.valid_to === null || today < c.valid_to))
  const current = live ?? chain[chain.length - 1]
  const invoiceTemplates = useInvoiceTemplates(current?.id)
  const invoiceTemplateName = invoiceTemplates.data?.rows.find(
    (template) => template.id === current?.invoice_template_id,
  )?.name_ar
  const multiplierEntries = current?.billing_class_multipliers
    ? Object.entries(current.billing_class_multipliers)
    : undefined
  const started = current ? current.valid_from <= today : false
  /**
   * A first contract is offered only once the server has ANSWERED with an empty chain.
   * While the list is still loading `current` is undefined too, and a create button
   * shown then would invite a second contract for a client whose first is on its way.
   */
  const needsFirstContract = !!selected && contractsQuery.isSuccess && !contractsQuery.isFetching && allContracts.length === 0

  const sitesQuery = useSites(selected?.id, { page: 1, limit: 500 })

  // The chain's price lists, one read per version (see `PriceListChoices`).
  const chainIds = useMemo(() => chain.map((version) => version.id), [chain])
  const chainLists = usePriceListsOfContracts(chainIds)
  const priceLists: PriceListChoices = useMemo(() => {
    const contractLabelOf = new Map(chain.map((version) => [version.id, commercialContractLabel(version, selected?.name_ar ?? '')] as const))
    return {
      options: priceListOptionsOf(chainLists.rows, contractLabelOf),
      isPending: chainIds.length > 0 && chainLists.isPending,
      error: chainLists.error,
      truncated: chainLists.truncated,
    }
  }, [chain, chainIds.length, chainLists.rows, chainLists.isPending, chainLists.error, chainLists.truncated, selected?.name_ar])
  /** A first contract has no lists yet: they hang under a version row that does not exist. */
  const firstContractPriceLists: PriceListChoices = {
    options: [],
    isPending: false,
    error: null,
    truncated: false,
    unavailable: 'تُنشأ قوائم الأسعار من شاشة قوائم الأسعار بعد حفظ العقد، ثم تُسند إليه بالتعديل أو بإصدار جديد',
  }

  function priceListValue(id: string | null | undefined) {
    if (!id) return <span className="text-slate-400">— غير مسندة</span>
    const list = chainLists.rows.find((row) => row.id === id)
    return list
      ? <span>{list.name_ar} · {fmtDate(list.valid_from)} → {list.valid_to ? fmtDate(list.valid_to) : 'مفتوحة'}</span>
      : <span>قائمة أسعار محفوظة <Code>معرّف القائمة: {id}</Code></span>
  }

  const createClient = useCreateClient()
  const updateClient = useUpdateClient()
  const archiveClient = useArchiveClient()
  const unarchiveClient = useUnarchiveClient()
  const createContract = useCreateCommercialContract()
  const updateContract = useUpdateCommercialContract()
  const createSuccessor = useCreateContractSuccessor()

  // ── the dialogues ──────────────────────────────────────────────────────────
  const [newClientOpen, setNewClientOpen] = useState(false)
  const [nCode, setNCode] = useState('')
  const [nNameAr, setNNameAr] = useState('')
  const [nNameEn, setNNameEn] = useState('')
  const [nStatus, setNStatus] = useState<ClientStatus>('active')
  const [newClientError, setNewClientError] = useState<string>()

  const [clientEditOpen, setClientEditOpen] = useState(false)
  const [eCode, setECode] = useState('')
  const [eNameAr, setENameAr] = useState('')
  const [eNameEn, setENameEn] = useState('')
  const [clientEditError, setClientEditError] = useState<string>()

  /** One dialogue for both moves; which verb it carries is the selected row's `archived_at`. */
  const [archiveOpen, setArchiveOpen] = useState(false)
  const lifecycleVerb: 'archive' | 'unarchive' = selected?.archived_at ? 'unarchive' : 'archive'
  const lifecycle = lifecycleVerb === 'unarchive' ? unarchiveClient : archiveClient

  const [createOpen, setCreateOpen] = useState(false)
  const [createCode, setCreateCode] = useState('')
  const [createForm, setCreateForm] = useState<ContractForm>(FIRST_CONTRACT_FORM)
  const [createError, setCreateError] = useState<{ path: string; message: string }>()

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
    // A refusal from the last attempt must not greet the next form.
    createClient.reset()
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
    setNewClientError(undefined)
    createClient.mutate(parsed.data, {
      onSuccess: () => {
        setNewClientOpen(false)
      },
      onError: (err) => {
        // `client.code` is UNIQUE, archived clients included (0101:34): the server's 409
        // lands on the code field, where the user can change it (E2E-003).
        if (err.code === 'ClientCodeExists') setNewClientError(err.messageAr || err.messageEn)
      },
    })
  }

  /**
   * «تعديل بيانات العميل» — the code and the two names. `PUT /clients/{id}` is a FULL
   * replacement, so the fields this dialogue does not show (status, tags) go back exactly
   * as the row holds them. Every contract, site and invoice points at the client's id, so
   * a new code re-labels them and orphans nothing.
   */
  function openClientEdit() {
    if (!selected) return
    setECode(selected.code); setENameAr(selected.name_ar); setENameEn(selected.name_en ?? '')
    setClientEditError(undefined)
    updateClient.reset()
    setClientEditOpen(true)
  }

  function submitClientEdit() {
    if (!selected) return
    const parsed = updateClientSchema.safeParse({
      code: eCode.trim(),
      name_ar: eNameAr.trim(),
      name_en: eNameEn.trim() === '' ? null : eNameEn.trim(),
      tags: [...selected.tags],
      status: selected.status,
    })
    if (!parsed.success) {
      setClientEditError('راجع الرمز والاسم بالعربية — كلاهما مطلوب')
      return
    }
    setClientEditError(undefined)
    updateClient.mutate(
      { id: selected.id, body: parsed.data },
      {
        onSuccess: () => setClientEditOpen(false),
        onError: (err) => {
          if (err.code === 'ClientCodeExists') setClientEditError(err.messageAr || err.messageEn)
        },
      },
    )
  }

  function openCreate() {
    if (!needsFirstContract) return
    setCreateCode('')
    setCreateForm(FIRST_CONTRACT_FORM)
    setCreateError(undefined)
    createContract.reset()
    setCreateOpen(true)
  }

  /**
   * The first version is the WHOLE row, like the in-place edit and unlike the successor:
   * there is no predecessor to inherit from, so every term goes out explicitly and the
   * schema's defaults are what the form was opened with. `client_id` is the selected
   * client and never a field — a contract created under the wrong client is a contract
   * that cannot be moved (`update()` refuses a client change with 422).
   */
  function submitCreate() {
    if (!needsFirstContract || !selected) return
    const parsed = createCommercialContractSchema.safeParse({
      client_id: selected.id,
      contract_number: createCode.trim() || null,
      valid_from: createForm.validFrom,
      valid_to: createForm.validTo === '' ? null : createForm.validTo,
      price_list_id: createForm.priceListId === '' ? null : createForm.priceListId,
      invoice_template_id: createForm.invoiceTemplateId === '' ? null : createForm.invoiceTemplateId,
      special_month_billing_face: createForm.face,
      billable_default: createForm.billable,
      external_reverify_days: parseIntegerInput(createForm.reverifyDays),
      correction_policy: createForm.correction === '' ? null : createForm.correction,
      status: createForm.status,
    })
    if (!parsed.success) {
      const path = String(parsed.error.issues[0]?.path[0] ?? '')
      setCreateError({
        path,
        message: FIRST_CONTRACT_FIELD_ERROR_AR[path] ?? 'راجع بيانات العقد — أحد الحقول غير صالح',
      })
      return
    }
    setCreateError(undefined)
    createContract.mutate(parsed.data, { onSuccess: () => setCreateOpen(false) })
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
      contract_number: editForm.contractNumber.trim() || null,
      valid_from: editForm.validFrom,
      valid_to: editForm.validTo === '' ? null : editForm.validTo,
      price_list_id: editForm.priceListId === '' ? null : editForm.priceListId,
      invoice_template_id: editForm.invoiceTemplateId === '' ? null : editForm.invoiceTemplateId,
      special_month_billing_face: editForm.face,
      billable_default: editForm.billable,
      external_reverify_days: parseIntegerInput(editForm.reverifyDays),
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
    const nextContractNumber = successorForm.contractNumber.trim() || null
    if (nextContractNumber !== current.contract_number) changed.contract_number = nextContractNumber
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
    const nextDays = parseIntegerInput(successorForm.reverifyDays)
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
          ? 'الإصدار الجديد لا بدّ أن يغيّر بنداً واحداً على الأقل — وإلا فهو إصدار عن لا شيء'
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

  const contractError = createContract.error ?? updateContract.error ?? createSuccessor.error

  return (
    <Page
      screen={screen}
      icon={<Briefcase className="w-4 h-4" />}
      actions={
        <Button data-testid={TESTIDS.a1.addClient} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewClient}>عميل جديد</Button>
      }
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input
              data-testid={TESTIDS.a1.clientSearch}
              value={query} onChange={(e) => { setQuery(e.target.value); resetPage() }}
              placeholder="اسم العميل، رقم العقد…"
              className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-44"
            />
          </Control>
          <Control label="الحالة">
            <ControlSelect value={status} onChange={(e) => { setStatus(e.target.value as ClientStatus | ''); resetPage() }}>
              <option value="">الكل</option>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
            </ControlSelect>
          </Control>
          <Checkbox
            label="إظهار المؤرشفين"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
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
          footer={
            <div className="flex items-center justify-between gap-2">
              <RowCount n={clientsQuery.data?.total_row_count ?? 0} label="عميل" />
              <Pager
                page={page}
                limit={limit}
                totalRowCount={clientsQuery.data?.total_row_count ?? 0}
                onPage={setPage}
              />
            </div>
          }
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
              rowTestId={TESTIDS.a1.row}
              onRowClick={(c) => setSelectedId(c.id)} selectedKey={selected?.id}
              totals={clientsQuery.data?.totals}
              totalRowCount={clientsQuery.data?.total_row_count}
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
                {needsFirstContract && (
                  <Button
                    data-testid={TESTIDS.a1.createContract}
                    variant="primary" icon={<FilePlus className="w-3.5 h-3.5" />}
                    onClick={openCreate}
                  >
                    إنشاء عقد
                  </Button>
                )}
                <Button
                  variant="secondary" icon={<Pencil className="w-3.5 h-3.5" />}
                  disabled={!current} onClick={openEdit}
                >
                  تعديل العقد
                </Button>
                <Button
                  data-testid={TESTIDS.a1.createSuccessor}
                  variant="primary" icon={<GitBranch className="w-3.5 h-3.5" />}
                  disabled={!current} onClick={openSuccessor}
                >
                  إصدار جديد للعقد
                </Button>
                <Button
                  variant="secondary" icon={<Pencil className="w-3.5 h-3.5" />}
                  disabled={!selected} onClick={openClientEdit}
                >
                  تعديل بيانات العميل
                </Button>
                {lifecycleVerb === 'unarchive' ? (
                  <Button
                    variant="secondary" icon={<ArchiveRestore className="w-3.5 h-3.5" />}
                    disabled={!selected} onClick={() => setArchiveOpen(true)}
                  >
                    إلغاء الأرشفة
                  </Button>
                ) : (
                  <Button
                    variant="ghost" icon={<Archive className="w-3.5 h-3.5" />}
                    disabled={!selected} onClick={() => setArchiveOpen(true)}
                  >
                    أرشفة
                  </Button>
                )}
              </span>
            }
          >
            {contractChains.length > 1 && <Field label="العقد">
              <Select data-testid={TESTIDS.a1.contractSeries} value={preferredSeriesId ?? ''} onChange={(event) => setSelectedSeriesId(event.target.value)}>
                {contractChains.map((versions) => {
                  const latest = versions.at(-1)!
                  return <option key={latest.series_id} value={latest.series_id}>{commercialContractLabel(latest, selected?.name_ar ?? 'عقد تجاري', allContracts)}</option>
                })}
              </Select>
            </Field>}
            {current ? (
              <>
                {started && (
                  <Callout tone="slate" icon={<Lock className="w-3.5 h-3.5" />} title="بدأ سريان هذا الإصدار" right={<RefTag>PD-23</RefTag>} className="mb-3">
                    الشروط والتواريخ مقفلة بعد بدء السريان. يمكن تعديل رقم العقد، أما الشروط فتتغير بإصدار جديد حتى تبقى الفواتير السابقة مرتبطة بما سَرَى وقتها.
                  </Callout>
                )}
                <div className="grid grid-cols-4 gap-3">
                  <Stat label="رقم العقد" value={current.contract_number ? <Code>{current.contract_number}</Code> : <span className="text-slate-500">غير محدد</span>} />
                  <Stat label="ساري من" value={<Code>{fmtDate(current.valid_from)}</Code>} />
                  <Stat
                    label="ينتهي في"
                    value={current.valid_to ? <Code>{fmtDate(current.valid_to)}</Code> : <span className="text-emerald-600">مفتوح</span>}
                  />
                  <Stat label="عدد إصدارات العقد" value={<Num value={chain.length} kind="int" />} />
                  <Stat
                    label="قائمة الأسعار"
                    value={priceListValue(current.price_list_id)}
                  />
                  <Stat
                    label="قالب الفاتورة"
                    value={current.invoice_template_id
                      ? <span>{invoiceTemplateName ?? 'قالب فاتورة محفوظ'}</span>
                      : <span className="text-slate-400">— غير مسند</span>}
                  />
                  <Stat label="عدد المواقع" value={<Num value={sitesQuery.data?.total_row_count ?? 0} kind="int" />} />
                  <Stat label="إعادة تحقق ممثلي العميل (يوم)" value={<Num value={current.external_reverify_days} kind="int" />} />
                </div>
                <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-slate-100">
                  <ReadOnly
                    label="فوترة افتراضية للساعات"
                    refId="FR-BIL-4"
                    value={current.billable_default ? 'مفعّلة' : 'معطّلة'}
                  />
                  <ReadOnly
                    label="سياسة التصحيح"
                    value={current.correction_policy ? CORRECTION_LABEL_AR[current.correction_policy] ?? '—' : '— تُقرَّر بالقاعدة'}
                  />
                </div>
              </>
            ) : (
              <EmptyState
                title="لا يوجد عقد تجاري لهذا العميل"
                hint={contractsQuery.isPending ? 'جارٍ التحميل…' : 'أنشئ أول عقد بتاريخ سريان من زر «إنشاء عقد» لبدء الفوترة.'}
              />
            )}
          </Card>

          <Card title="سجل إصدارات العقد" icon={<History className="w-3.5 h-3.5" />} refId="§3.2.1" bodyClass="pt-2">
            {contractsQuery.isError ? (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل سلسلة الإصدارات">
                {contractsQuery.error.messageAr || contractsQuery.error.messageEn}
              </Callout>
            ) : allContracts.length === 0 ? (
              <EmptyState title="لا توجد إصدارات" hint={contractsQuery.isPending ? 'جارٍ التحميل…' : undefined} />
            ) : (
              <div className="space-y-3">
                {contractChains.map((versions) => (
                  <div key={versions[0]!.series_id}>
                    <div className="font-semibold text-xs mb-1">{commercialContractLabel(versions.at(-1)!, selected?.name_ar ?? 'عقد تجاري', allContracts)}</div>
                    <Timeline items={versions.map((version, idx) => ({
                      time: `${fmtDate(version.valid_from)} → ${version.valid_to ? fmtDate(version.valid_to) : 'ساري'}`,
                      title: <span>إصدار <span className="num">{idx + 1}</span></span>,
                      body: <span>{version.supersedes_commercial_contract_id ? 'يلي الإصدار السابق' : 'بداية مجموعة العقد'}{' · '}وجه الشهر الخاص: {SPECIAL_MONTH_BILLING_FACE_LABEL_AR[version.special_month_billing_face]}</span>,
                      tone: (version.id === current?.id ? 'blue' : 'slate') as 'blue' | 'slate',
                    }))} />
                  </div>
                ))}
              </div>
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
                ? <span>سياسة اعتراف محفوظة <Code>معرّف السياسة: {current.holiday_recognition_policy_id}</Code></span>
                : <span className="text-slate-400">— لم تُسند بعد</span>}
            />
            <Callout tone="slate" className="mt-2">
              سياسات العطل تُكتب في المرحلة الثانية (تقويم العطل A-8)، ولا يوجد في هذه المرحلة أي مصدر لحالة الاعتراف لكل عطلة لكل عميل. تُعرض هنا للاطلاع فقط حتى تُملأ.
            </Callout>
          </Card>

          <Card title="وجه الفوترة للأشهر الخاصة" icon={<Percent className="w-3.5 h-3.5" />} refId="FR-ROS-5a(c)">
            <ReadOnly
              label="وجه الفوترة في هذا الإصدار"
              value={current ? SPECIAL_MONTH_BILLING_FACE_LABEL_AR[current.special_month_billing_face] : '—'}
            />
            <Callout tone="slate" className="mt-2">
              الوجه بندٌ من بنود العقد: تغييره على عقد بدأ سريانه يكون بإصدار جديد للعقد لا بتبديله في مكانه. أما الأشهر الخاصة المرتبطة (رمضان، الصيانة السنوية) والفجوة بين وجه الرواتب ووجه الفوترة فتُحسب في المرحلة السابعة — FR-ROS-5a(d).
            </Callout>
          </Card>

          {current && (
            <Card title="معايير الفوترة" icon={<Percent className="w-3.5 h-3.5" />}>
              <div className="grid grid-cols-2 gap-3">
                <ReadOnly
                  label="بدل الراحة الأسبوعية"
                  value={current.bills_rest_pay === undefined ? 'غير محدد' : current.bills_rest_pay ? 'نعم' : 'لا'}
                />
                <ReadOnly
                  label="مضاعفات الفوترة"
                  value={multiplierEntries === undefined
                    ? 'غير محدد'
                    : multiplierEntries.length === 0
                      ? 'بلا مضاعفات — الأسعار كما في قائمة الأسعار'
                      : (
                        <span className="flex flex-wrap gap-x-3 gap-y-1">
                          {multiplierEntries.map(([hourClass, multiplier]) => (
                            <span key={hourClass}>
                              {HOUR_CLASS_LABEL_AR[hourClass as keyof typeof HOUR_CLASS_LABEL_AR] ?? 'فئة غير معروفة'}:
                              {' '}<Num value={multiplier} kind="num" />
                            </span>
                          ))}
                        </span>
                      )}
                />
                <ReadOnly
                  label="وجه الفوترة للأشهر الخاصة"
                  value={SPECIAL_MONTH_BILLING_FACE_LABEL_AR[current.special_month_billing_face]}
                />
                <ReadOnly
                  label="نسبة الضريبة"
                  value={current.tax_rate === undefined ? 'غير محدد' : <Num value={current.tax_rate} kind="num" />}
                />
                <ReadOnly
                  label="العملة"
                  value={current.currency === undefined ? 'غير محدد' : <Code>{current.currency}</Code>}
                />
                <ReadOnly
                  label="أساس التكلفة"
                  value={current.cost_basis === undefined ? 'غير محدد' : COST_BASIS_LABEL_AR[current.cost_basis]}
                />
                <ReadOnly
                  label="أساس الفاتورة"
                  value={current.billing_invoice_basis === undefined
                    ? 'غير محدد'
                    : BILLING_INVOICE_BASIS_LABEL_AR[current.billing_invoice_basis]}
                />
                <ReadOnly
                  label="حالة الشروط التجارية"
                  value={current.billing_terms_unconfirmed === undefined
                    ? 'غير محدد'
                    : <Badge tone={current.billing_terms_unconfirmed ? 'amber' : 'emerald'}>
                      {current.billing_terms_unconfirmed ? 'غير مؤكدة' : 'مؤكدة'}
                    </Badge>}
                />
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* ── new client ───────────────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a1.clientDialog}
        open={newClientOpen} onClose={() => setNewClientOpen(false)}
        title="عميل جديد" icon={<Plus className="w-4 h-4" />}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewClientOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a1.saveClient} variant="primary" onClick={submitNewClient} disabled={createClient.isPending}>حفظ العميل</Button>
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
            <Input data-testid={TESTIDS.a1.clientCode} value={nCode} onChange={(e) => setNCode(e.target.value)} />
          </Field>
          <Field label="الاسم بالعربية" required>
            <Input data-testid={TESTIDS.a1.clientNameAr} value={nNameAr} onChange={(e) => setNNameAr(e.target.value)} />
          </Field>
          <Field label="الاسم بالإنجليزية">
            <Input data-testid={TESTIDS.a1.clientNameEn} value={nNameEn} onChange={(e) => setNNameEn(e.target.value)} />
          </Field>
          <Field label="حالة التعاقد">
            <Select value={nStatus} onChange={(e) => setNStatus(e.target.value as ClientStatus)}>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL_AR[s]}</option>)}
            </Select>
          </Field>
        </div>
      </Modal>

      {/* ── edit the client's code and names ───────────────────────────── */}
      <Modal
        open={clientEditOpen} onClose={() => setClientEditOpen(false)}
        title={`تعديل بيانات العميل — ${selected?.name_ar ?? ''}`} icon={<Pencil className="w-4 h-4" />}
        refId={selected?.code}
        footer={
          <>
            <Button variant="ghost" onClick={() => setClientEditOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitClientEdit} disabled={updateClient.isPending}>حفظ التعديل</Button>
          </>
        }
      >
        {updateClient.isError && updateClient.error.code !== 'ClientCodeExists' && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ التعديل">
            {updateClient.error.messageAr || updateClient.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرمز" required error={clientEditError}>
            <Input value={eCode} onChange={(e) => setECode(e.target.value)} />
          </Field>
          <Field label="الاسم بالعربية" required>
            <Input value={eNameAr} onChange={(e) => setENameAr(e.target.value)} />
          </Field>
          <Field label="الاسم بالإنجليزية">
            <Input value={eNameEn} onChange={(e) => setENameEn(e.target.value)} />
          </Field>
        </div>
      </Modal>

      {/* ── archive / unarchive (INV-10: archived, never deleted — and the way back) ── */}
      <Modal
        open={archiveOpen} onClose={() => setArchiveOpen(false)}
        title={lifecycleVerb === 'unarchive'
          ? `إلغاء أرشفة العميل — ${selected?.name_ar ?? ''}`
          : `أرشفة العميل — ${selected?.name_ar ?? ''}`}
        icon={lifecycleVerb === 'unarchive' ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
        footer={
          <>
            <Button variant="ghost" onClick={() => setArchiveOpen(false)}>إلغاء</Button>
            <Button
              variant={lifecycleVerb === 'unarchive' ? 'primary' : 'danger'}
              disabled={!selected || lifecycle.isPending}
              onClick={() => {
                if (!selected) return
                lifecycle.mutate(selected.id, { onSuccess: () => setArchiveOpen(false) })
              }}
            >
              تأكيد
            </Button>
          </>
        }
      >
        {lifecycle.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title={lifecycleVerb === 'unarchive' ? 'تعذّر إلغاء الأرشفة' : 'تعذّرت الأرشفة'}>
            {lifecycle.error.messageAr || lifecycle.error.messageEn}
          </Callout>
        )}
        {lifecycleVerb === 'unarchive' ? (
          <p className="text-[11px] text-slate-600 leading-relaxed">
            تُزال علامة الأرشفة ويعود العميل إلى القوائم الافتراضية وإلى قوائم الاختيار في الشاشات الأخرى. سجلّه وعقوده ومواقعه لم تُمسّ أثناء الأرشفة، فلا شيء يُستعاد سواها؛ ويُسجَّل الإرجاع في سجل التدقيق مميَّزاً عن الأرشفة.
          </p>
        ) : (
          <p className="text-[11px] text-slate-600 leading-relaxed">
            لا يُحذف شيء في هذا النظام: تُضبط علامة الأرشفة ويبقى السجل، لأن كل عقد وموقع وفاتورة وحدث تدقيق أشار إلى هذا العميل يجب أن يظل قابلاً للحل — العميل المؤرشف ما زال هو الجواب على «من فُوتر في أيار؟». ويمكن إلغاء الأرشفة لاحقاً من هذه الشاشة بعد تفعيل «إظهار المؤرشفين».
          </p>
        )}
      </Modal>

      {/* ── first contract: the chain is empty (POST /commercial-contracts) ── */}
      <Modal
        data-testid={TESTIDS.a1.contractDialog}
        open={createOpen} onClose={() => setCreateOpen(false)}
        title={`إنشاء عقد — ${selected?.name_ar ?? ''}`} icon={<FilePlus className="w-4 h-4" />}
        refId={selected?.code} width="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a1.saveContract} variant="primary" onClick={submitCreate} disabled={createContract.isPending}>حفظ العقد</Button>
          </>
        }
      >
        {createContract.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء العقد" className="mb-3">
            {createContract.error.messageAr || createContract.error.messageEn}
          </Callout>
        )}
        <Callout tone="blue" title="الإصدار الأول للعقد" right={<RefTag>FR-BIL-4</RefTag>} className="mb-3">
          رقم العقد اختياري ويمكن تعديله لاحقاً. تبدأ الشروط والتواريخ من تاريخ السريان، وأي تغيير عليها بعد ذلك يكون بإصدار جديد يحافظ على سجل الفواتير السابقة.
        </Callout>
        <div className="grid grid-cols-2 gap-3">
          <Field label="رقم العقد (اختياري)">
            <Input data-testid={TESTIDS.a1.contractCode} value={createCode} onChange={(e) => setCreateCode(e.target.value)} placeholder="رقم العقد إن وجد" />
          </Field>
          <Field
            label="ساري من تاريخ"
            required
            error={createError?.path === 'valid_from' ? createError.message : undefined}
          >
            <Input data-testid={TESTIDS.a1.contractValidFrom} type="date" numeric value={createForm.validFrom} onChange={(e) => setCreateForm({ ...createForm, validFrom: e.target.value })} />
          </Field>
          {createError && createError.path !== 'valid_from' && (
            <div className="col-span-2 text-[11px] text-red-600">{createError.message}</div>
          )}
          <ContractTermsFields form={createForm} setForm={setCreateForm} priceLists={firstContractPriceLists} invoiceTemplateName={invoiceTemplateName} />
        </div>
      </Modal>

      {/* ── in-place edit, while valid_from is still in the future ────────── */}
      <Modal
        open={editOpen} onClose={() => setEditOpen(false)}
        title={`${started ? 'تعديل رقم العقد' : 'تعديل العقد'} — ${selected?.name_ar ?? ''}`} icon={<Pencil className="w-4 h-4" />}
        refId={current ? commercialContractLabel(current, selected?.name_ar ?? '') : undefined} width="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitEdit} disabled={updateContract.isPending}>حفظ</Button>
          </>
        }
      >
        {editForm && (
          <div className="grid grid-cols-2 gap-3">
            {started && updateContract.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ رقم العقد" className="col-span-2">
                {updateContract.error.messageAr || updateContract.error.messageEn}
              </Callout>
            )}
            <Field label="رقم العقد (اختياري)">
              <Input data-testid={TESTIDS.a1.contractCode} value={editForm.contractNumber} onChange={(e) => setEditForm({ ...editForm, contractNumber: e.target.value })} placeholder="رقم العقد إن وجد" />
            </Field>
            {!started && <>
              <Field
                label="ساري من تاريخ"
                required
                error={updateContract.isError ? (updateContract.error.messageAr || updateContract.error.messageEn) : editError}
              >
                <Input type="date" numeric value={editForm.validFrom} onChange={(e) => setEditForm({ ...editForm, validFrom: e.target.value })} />
              </Field>
              <ContractTermsFields form={editForm} setForm={setEditForm} priceLists={priceLists} invoiceTemplateName={invoiceTemplateName} />
            </>}
          </div>
        )}
      </Modal>

      {/* ── successor (gate.md §3.8) ──────────────────────────────────────── */}
      <Modal
        open={successorOpen} onClose={() => setSuccessorOpen(false)}
        data-testid={TESTIDS.a1.successorDialog}
        title={`إصدار جديد للعقد — ${selected?.name_ar ?? ''}`} icon={<GitBranch className="w-4 h-4" />}
        refId={current ? commercialContractLabel(current, selected?.name_ar ?? '') : undefined} width="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSuccessorOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a1.saveSuccessor} variant="primary" onClick={submitSuccessor} disabled={createSuccessor.isPending}>حفظ</Button>
          </>
        }
      >
        {successorForm && (
          <>
            <Callout tone="blue" title="الإصدار الجديد يُغلق الإصدار الحالي ويفتح التالي في اليوم نفسه" right={<RefTag>PD-23</RefTag>}>
              المدى نصف مفتوح: الإصدار السابق يُغلق في تاريخ السريان نفسه الذي يفتح فيه الإصدار الجديد، فلا يوجد يوم واحد يسري فيه إصداران ولا يوم لا يسري فيه أيّهما. رقم العقد اختياري ويمكن تعديله، بينما يبقى الإصدار ضمن مجموعة العقد نفسها.
            </Callout>
            <div className="grid grid-cols-2 gap-3">
              <Field label="رقم العقد (اختياري)">
                <Input data-testid={TESTIDS.a1.contractCode} value={successorForm.contractNumber} onChange={(e) => setSuccessorForm({ ...successorForm, contractNumber: e.target.value })} placeholder="رقم العقد إن وجد" />
              </Field>
              <Field
                label="ساري اعتباراً من"
                required
                error={createSuccessor.isError ? (createSuccessor.error.messageAr || createSuccessor.error.messageEn) : successorError}
              >
                <Input data-testid={TESTIDS.a1.successorEffectiveFrom} type="date" numeric value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
              </Field>
              <ContractTermsFields form={successorForm} setForm={setSuccessorForm} priceLists={priceLists} invoiceTemplateName={invoiceTemplateName} />
            </div>
          </>
        )}
      </Modal>

      {contractError && !createOpen && !editOpen && !successorOpen && (
        <Callout tone="red" icon={<FileText className="w-3.5 h-3.5" />} title="تعذّر حفظ التغيير على العقد" className="shrink-0">
          {contractError.messageAr || contractError.messageEn}
        </Callout>
      )}
    </Page>
  )
}
