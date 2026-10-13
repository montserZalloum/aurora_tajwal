import { useEffect, useMemo, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  UserSquare2, FileText, ShieldCheck, CreditCard, Fingerprint, Paperclip,
  Save, CheckCircle2, AlertTriangle, UserCheck, Building2, Tag, Upload, GitMerge,
  Download, FilePlus2, Plus, X,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Field, Input, Select, Textarea, Checkbox, ReadOnly } from '../../ui/Field'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { SideTabs, type TabDef } from '../../ui/Tabs'
import { Num, Code } from '../../ui/Num'
import { fmtDate } from '../../lib/format'
import { DOCUMENT_KINDS, SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE, upsertDisbursementProfileSchema, type DocumentKind } from '@tajwal/contracts'
import {
  DISBURSEMENT_CHANNEL_AR, DOCUMENT_KIND_AR, IDENTIFIER_KIND_AR, PAY_RATE_KIND_AR,
  PERSON_STATUS_AR, isMasked,
  useContracts, useDisbursement, useDocumentDownload, useDocuments, useIdentifiers, usePerson,
  useSiteCatalogue, useUpdatePerson, useUploadDocument, useUpsertDisbursement,
  type EmploymentContractRow, type PersonDocument, type PersonIdentifierRow,
  type PersonStatus,
} from '../../api/identity'
import { useMe } from '../../api/auth'
import { fieldErrorsOf, messageOf, type FieldError } from '../../lib/api-errors'
import { exemptRefusalAr } from '../../lib/exempt-conflicts'
import { todayIso } from '../../lib/iso-date'
import { saveFile } from '../../lib/save-file'
import { PersonTags } from './E02/PersonTags'
import { useTagMembers, useTags, type TagRow } from '../../api/tags'
import { TagMembershipModal } from '../../ui/TagMembershipModal'
import { SCREENS, type ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { useLookup } from '../../api/lookups'
import {
  CHANNELS, EMPTY_DISBURSEMENT, REASONED_FIELD_AR, asPercent, editableValue, makePersonForm,
  reasonedChanges, toDisbursementBody, toPersonBody,
  type DisbursementForm, type PersonForm,
} from './E02/logic'

/**
 * E-2 «ملف الموظف» — wired to `GET /api/persons/{id}` and the four reads that hang off
 * it (spec §5).
 *
 * The rule this screen exists to keep is PD-26, and it has two halves that look alike
 * and are not:
 *
 *   A MASKED field arrives as the literal `'•••'` with its key named in `_masked`. It is
 *   rendered exactly as it arrived and never re-encoded — `***`, «محجوب» and an empty
 *   cell are three dialects of one fact, and a reader who learns to read one of them
 *   cannot read the API's. It is also never put in an editable control: `<Input
 *   value="•••">` looks like the field it replaced, and saving the form writes three
 *   bullets over the man's subscription wage.
 *
 *   A HIDDEN field's key is ABSENT and named nowhere, `_masked` included — because
 *   «•••» would confirm the value exists, which is the fact the setting is withholding.
 *   So the section renders the label and nothing beside it, and never the JavaScript
 *   word for a key that is not there.
 *
 * Two more, briefly. Tags belong to the CONTRACT (PD-10, PD-33): عتويل holds two
 * postings and «وردية ليلية» is true of one of them, so a header chip that unions both
 * sets tells the rules engine the day posting is a night shift too. And the sections are
 * TABS OVER ONE FILE, not five files: every read of person-identifying data is an
 * `audit_event` the gate counts (§2.7, §7.3), so the man is read once when the file is
 * opened and not again when somebody glances at the documents.
 */

const E3_PATH = SCREENS.find((entry) => entry.id === 'E-3')?.path ?? '/employee/contracts'

const STATUS_TONE: Record<PersonStatus, Tone> = {
  draft: 'slate', probation: 'amber', active: 'emerald', suspended: 'red', archived: 'slate',
}

const DISBURSEMENT_FIELD_AR: Record<string, string> = {
  channel: 'قناة الصرف', bank_id: 'البنك', iban: 'رقم الآيبان',
  account_name_en: 'اسم المستفيد كما لدى البنك', exchange_house_id: 'شركة الصرافة',
  wallet_provider: 'مزود المحفظة الإلكترونية', wallet_phone: 'رقم هاتف المحفظة',
  valid_from: 'تاريخ سريان قناة الصرف',
}

const DISBURSEMENT_FIELD_REMEDY_AR: Record<string, string> = {
  bank_id: 'اختر بنكاً صالحاً من القائمة',
  iban: 'أدخل رقم آيبان صالحاً',
}

/**
 * How a sensitive field renders. Three states and three renders, because they are three
 * different facts: a value, a value withheld, and a key that never arrived.
 */
function SensitiveField({
  label, value, hint, children,
}: {
  label: string
  value: string | null | undefined
  hint?: React.ReactNode
  /** Rendered instead when the caller may actually see and edit the value. */
  children?: (current: string) => React.ReactNode
}) {
  if (value === undefined) {
    // Hidden. The label stays — the form has a shape — and nothing is claimed about
    // whether the man has a value on file.
    return <ReadOnly label={label} value={null} />
  }
  if (isMasked(value)) {
    return <ReadOnly label={label} value={<Code>{value}</Code>} />
  }
  if (!children) return <ReadOnly label={label} value={value ? <Code>{value}</Code> : null} />
  return <Field label={label} hint={hint}>{children(value ?? '')}</Field>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const params = useParams()
  const [search] = useSearchParams()
  const personId = params.id ?? search.get('id') ?? search.get('person') ?? undefined
  const nav = useNavigate()

  const asOf = useMemo(() => todayIso(), [])
  const contractsPage = usePage('contracts')
  const identifiersPage = usePage('identifiers')
  const documentsPage = usePage('documents')

  const person = usePerson(personId)
  const contracts = useContracts(personId, asOf, contractsPage)
  const identifiers = useIdentifiers(personId, identifiersPage)
  const disbursement = useDisbursement(personId)
  const documents = useDocuments(personId, documentsPage)
  const sites = useSiteCatalogue()
  const tags = useTags()

  const updatePerson = useUpdatePerson(personId)
  const saveDisbursement = useUpsertDisbursement(personId)
  const [channelValidation, setChannelValidation] = useState<{ personId?: string; paths: string[] }>({ paths: [] })
  const channelFieldErrors: FieldError[] = channelValidation.personId === personId && channelValidation.paths.length > 0
    ? channelValidation.paths.map((path) => ({ path }))
    : fieldErrorsOf(saveDisbursement.error)
  const uploadDocument = useUploadDocument(personId)
  const downloadDocument = useDocumentDownload()

  // `identity.contract.read` is E-3's own route permission (`nav/screens.ts`), narrower
  // than what opens THIS screen — a role that can read a man's file may still lack it
  // (external_client_rep, employee_self_service, `matrix.ts`). A link into E-3 that
  // always 403s is not a link, so it is gated the same way A-2 gates «موقع جديد».
  const meQuery = useMe()
  const canManageContracts = meQuery.data?.permissions.includes('identity.contract.read') ?? false
  // `identity.document.read` opens the tab; uploading is a separate grant the matrix
  // withholds from `internal_auditor` and from every external role. A control that always
  // 403s is not a control, and the same rule gates «موقع جديد» in A-2 and E-3 above.
  const canUploadDocuments = meQuery.data?.permissions.includes('identity.document.upload') ?? false
  // Granting and ending a contract's tag is A-16's grant, not this screen's; ending one
  // also reads the membership behind the badge, so it needs both.
  const canAddTags = meQuery.data?.permissions.includes('tags.tag_membership.create') ?? false
  const canEndTags = canAddTags && (meQuery.data?.permissions.includes('tags.tag_membership.read') ?? false)

  const [activeTab, setActiveTab] = useState('basic')
  const [saved, setSaved] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  /**
   * The form is the server's answer PLUS what this operator has typed over it, derived
   * every render rather than copied into state by an effect. Copying would need the
   * effect to fire on every refetch, and a refetch that lands mid-edit would silently
   * throw away what somebody was in the middle of writing into a man's file.
   */
  const [edits, setEdits] = useState<{ personId?: string; person: Partial<PersonForm>; channel: Partial<DisbursementForm> }>(
    { person: {}, channel: {} },
  )
  const personEdits = edits.personId === personId ? edits.person : {}
  const channelEdits = edits.personId === personId ? edits.channel : {}

  const base = person.data ? makePersonForm(person.data) : null
  const form: PersonForm | null = base ? { ...base, ...personEdits } : null
  // QA-165 / BR-16: an edit that changes what the man is paid carries its reason.
  const [changeReason, setChangeReason] = useState('')
  const changedReasoned = base && form ? reasonedChanges(base, form) : []
  const reasonMissing = changedReasoned.length > 0 && changeReason.trim().length < 3

  const baseProfile: DisbursementForm = useMemo(() => {
    const row = disbursement.data
    if (!row) return { ...EMPTY_DISBURSEMENT, valid_from: asOf }
    return {
      channel: row.channel,
      bank_id: row.bank_id,
      iban: editableValue(row.iban) ?? '',
      account_name_en: row.account_name_en ?? '',
      exchange_house_id: row.exchange_house_id,
      wallet_provider: row.wallet_provider ?? '',
      wallet_phone: editableValue(row.wallet_phone) ?? '',
      valid_from: asOf,
    }
  }, [disbursement.data, asOf])
  const profile: DisbursementForm = { ...baseProfile, ...channelEdits }

  /**
   * The two reference lists this tab picks from (§7-7, 0611). Unpaged on purpose: a
   * picker reads the catalogue, not a page of it, and `useLookup` without `page` asks
   * for `OPTION_PAGE` and reports `truncated` if even that was not the whole of it.
   *
   * Archived rows are excluded by default (PD-43) — a bank nobody may be paid through is
   * precisely what must stop being offered. That leaves one state the select cannot show
   * on its own: a profile still POINTING at an archived row. The list does not contain
   * it, so the control reads empty while the file plainly has a bank on it, and
   * `assertReferenceable` would refuse the id anyway. `referenceRetired` below is that
   * state, said out loud, rather than a blank the operator has to guess at.
   */
  const banks = useLookup('banks')
  /** «الجنسية» picks from A-6 (FR-EMP-6); same archived-row caveat as the bank below. */
  const nationalities = useLookup('nationalities')
  const nationalityRetired = Boolean(
    nationalities.data &&
      form?.nationality_id &&
      !nationalities.data.rows.some((row) => row.id === form.nationality_id),
  )
  const exchangeHouses = useLookup('exchange-houses')
  const selectedBank = useMemo(
    () => (banks.data?.rows ?? []).find((bank) => bank.id === profile.bank_id),
    [banks.data, profile.bank_id],
  )
  const bankRetired = Boolean(banks.data && profile.bank_id && !selectedBank)
  const houseRetired = Boolean(
    exchangeHouses.data &&
      profile.exchange_house_id &&
      !exchangeHouses.data.rows.some((house) => house.id === profile.exchange_house_id),
  )
  /**
   * The BIC the save will actually store: the catalogue's, for the bank chosen right now
   * — not the one on the loaded profile, which belongs to whichever bank was chosen last
   * time. Falling back to the saved row keeps the field honest while the list is still
   * loading, and `null` is a real answer for a bank paid by IBAN alone.
   */
  const derivedSwift = selectedBank
    ? (selectedBank.swift ?? null)
    : (profile.bank_id === disbursement.data?.bank_id ? (disbursement.data?.swift ?? null) : null)

  const set = <K extends keyof PersonForm>(key: K, value: PersonForm[K]) =>
    setEdits({ personId, person: { ...personEdits, [key]: value }, channel: channelEdits })

  const setChannelField = <K extends keyof DisbursementForm>(key: K, value: DisbursementForm[K]) => {
    setChannelValidation({ paths: [] })
    saveDisbursement.reset()
    setEdits({ personId, person: personEdits, channel: { ...channelEdits, [key]: value } })
  }

  const siteNames = useMemo(() => {
    const byId = new Map<string, string>()
    for (const site of sites.data?.rows ?? []) byId.set(site.id, site.name_ar)
    return byId
  }, [sites.data])
  const tagNames = useMemo(
    () => new Map((tags.data?.rows ?? []).map((tag) => [tag.id, tag.name_ar])),
    [tags.data],
  )
  const tagsById = useMemo(
    () => new Map((tags.data?.rows ?? []).map((tag) => [tag.id, tag])),
    [tags.data],
  )

  /**
   * A contract's tags, granted and ended from its own row through A-16's modal and hooks
   * (`ui/TagMembershipModal`). The row carries tag CODES, not membership ids, so ending
   * one first asks `GET /tags/{id}/members` for this contract's live membership.
   */
  const [tagAction, setTagAction] = useState<
    { mode: 'add'; contract: EmploymentContractRow } | { mode: 'end'; contract: EmploymentContractRow; tag: TagRow } | null
  >(null)
  const [addTagId, setAddTagId] = useState('')
  const endLookup = useTagMembers(
    tagAction?.mode === 'end' ? tagAction.tag.id : undefined,
    asOf,
    undefined,
    tagAction?.contract.id,
  )
  const endMemberId = endLookup.data?.rows[0]?.id
  const contractTagOptions = (contract: EmploymentContractRow) =>
    (tags.data?.rows ?? []).filter(
      (tag) => tag.applies_to.includes('contract') && !tag.retired_at && !contract.tags.includes(tag.id),
    )
  function openAddTag(contract: EmploymentContractRow) {
    setAddTagId('')
    setTagAction({ mode: 'add', contract })
  }

  /**
   * The one primary action, saving whichever section is open. The masked fields are
   * never in `form`, so no body that leaves this page can carry the sentinel — the
   * guarantee is about the REQUEST, not about the widget.
   */
  function handleSave() {
    setSaved(false)
    if (activeTab === 'disbursement') {
      if (!profile.channel) return
      const body = toDisbursementBody(profile, todayIso())
      // Use the server's schema so required fields and IBAN validation stay aligned.
      const parsed = upsertDisbursementProfileSchema.safeParse(body)
      saveDisbursement.reset()
      if (!parsed.success) {
        setChannelValidation({ personId, paths: [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))] })
        return
      }
      setChannelValidation({ paths: [] })
      saveDisbursement.mutate(
        parsed.data,
        {
          onSuccess: () => {
            setEdits({ personId, person: personEdits, channel: {} })
            setSaved(true)
          },
        },
      )
      return
    }
    if (!form || reasonMissing) return
    updatePerson.mutate(toPersonBody(form, changedReasoned.length > 0 ? changeReason : undefined), {
      onSuccess: () => {
        setEdits({ personId, person: {}, channel: channelEdits })
        setChangeReason('')
        setSaved(true)
      },
    })
  }

  // DS-55's Ctrl+S. The listener is bound once and reads the CURRENT handler through a
  // ref: re-binding it on every keystroke would tear down and re-add a window listener
  // per character typed into the form it saves.
  const saveRef = useRef(handleSave)
  useEffect(() => {
    saveRef.current = handleSave
  })
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /**
   * What the operator is filing, before it is filed. The kind starts EMPTY on purpose: it
   * used to be hard-coded to `other`, so a year of passports, birth certificates and
   * safety cards all arrived in the same drawer and the column that was supposed to tell
   * them apart said «أخرى» four hundred times. An empty select that refuses to submit
   * asks the question once; a default answers it wrongly and never asks.
   */
  const [documentDraft, setDocumentDraft] = useState<{
    title: string
    kind: DocumentKind | ''
    expires_on: string
  }>({ title: '', kind: '', expires_on: '' })
  const [documentFile, setDocumentFile] = useState<File | null>(null)

  function setDocumentField<K extends keyof typeof documentDraft>(
    key: K,
    value: (typeof documentDraft)[K],
  ) {
    setDocumentDraft((current) => ({ ...current, [key]: value }))
  }

  function onFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null
    setDocumentFile(file)
    // The file name is a starting point for the title and never the title itself: it is
    // offered in an editable field, so what gets stored is still something a human
    // agreed to. An operator who has already typed a name keeps it.
    if (file && !documentDraft.title) setDocumentField('title', file.name.replace(/\.[^.]+$/, ''))
  }

  const canSubmitDocument = !!documentFile && documentDraft.kind !== '' && !uploadDocument.isPending

  function submitDocument() {
    if (!documentFile || documentDraft.kind === '') return
    uploadDocument.mutate(
      {
        file: documentFile,
        kind: documentDraft.kind,
        title: documentDraft.title.trim() || null,
        expires_on: documentDraft.expires_on || null,
      },
      {
        onSuccess: () => {
          setDocumentDraft({ title: '', kind: '', expires_on: '' })
          setDocumentFile(null)
          if (fileRef.current) fileRef.current.value = ''
        },
      },
    )
  }

  /**
   * The bytes, then the browser's «save as». The name comes from the RESPONSE's
   * `Content-Disposition` — the server decides between the title somebody typed and the
   * file name the browser sent at upload — and the fallback here is only for a proxy that
   * stripped the header.
   */
  function downloadRow(row: PersonDocument) {
    downloadDocument.mutate(row.id, {
      onSuccess: (file) => saveFile(file.blob, file.fileName ?? row.title ?? row.id),
    })
  }

  const contractRows = contracts.data?.rows ?? []
  const identifierRows = identifiers.data?.rows ?? []
  const documentRows = documents.data?.rows ?? []

  function changeTab(tab: string) {
    contractsPage.resetPage()
    identifiersPage.resetPage()
    documentsPage.resetPage()
    setActiveTab(tab)
  }

  const loaded = person.data

  /**
   * PD-673 R9 / §12.0b — the write-time half of the exempt predicate, PREDICTED so the
   * operator is warned before the save rather than only after the refusal.
   *
   * This is the same one clause the server judges (`pay_rate_kind = 'monthly'`, and only
   * that clause: the resolved policy is dated and rule-resolved, so a file screen cannot
   * know it — which is exactly why the policy half lives in the data-quality list and in
   * the A-9/A-10 rule warning instead). Reading it off the contracts this screen ALREADY
   * loads keeps the warning and the refusal in agreement about WHICH contracts are the
   * problem, instead of two answers derived from two reads.
   *
   * ONLY the flag being switched ON is predicted, matching the guard
   * (`fingerprint-exempt-write-guard.ts` returns early unless the write turns it on): a
   * person already flagged and already in conflict must still be able to edit every other
   * field, so a standing warning on an unchanged flag would forbid work the server allows.
   */
  const nonMonthlyContracts = useMemo(
    () =>
      form?.fingerprint_exempt === true && loaded?.fingerprint_exempt === false
        ? (contracts.data?.rows ?? []).filter((c) => c.pay_rate_kind !== 'monthly')
        : [],
    // `contracts.data` rather than the `contractRows` shorthand: that is a fresh `[]` on
    // every render the query is empty, so a dependency on it would defeat the memo.
    [form?.fingerprint_exempt, loaded?.fingerprint_exempt, contracts.data],
  )
  const contractLabel = (contract: EmploymentContractRow) => [
    contract.person_name_ar ?? loaded?.name_ar,
    contract.job_title_ar,
    contract.site_name_ar ?? siteNames.get(contract.site_id),
    contract.department_name_ar,
    fmtDate(contract.effective_from),
  ].filter(Boolean).join(' · ') || 'عقد عمل'

  const contractCols: Col<EmploymentContractRow>[] = [
    {
      key: 'id', header: 'العقد', width: '170px',
      render: (c) => (
        <span className="flex items-center gap-1.5">
          <span className="font-bold text-slate-700">{contractLabel(c)}</span>
          {c.is_primary && <Badge tone="blue">أساسي</Badge>}
        </span>
      ),
    },
    { key: 'att', header: 'نوع الدوام', align: 'center', render: (c) => <Badge tone="purple">{c.attendance_type}</Badge> },
    {
      key: 'range', header: 'فترة السريان', align: 'center',
      render: (c) => (
        <span className="text-[11px]">
          <Code>{fmtDate(c.effective_from)}</Code>{' '}
          {c.effective_to ? <Code>{fmtDate(c.effective_to)}</Code> : <span className="text-emerald-600 font-semibold">مستمر</span>}
        </span>
      ),
    },
    {
      key: 'rate', header: 'ريت أجر الموظف', align: 'end',
      render: (c) => (
        <div>
          {c.pay_rate === undefined
            ? <span className="text-slate-300">—</span>
            : <Num value={c.pay_rate} bold />}
          <div className="text-[10px] text-slate-400">لكل {PAY_RATE_KIND_AR[c.pay_rate_kind] ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'bill', header: 'ريت الفوترة', align: 'end',
      render: (c) => (
        c.billing_rate === undefined || c.billing_rate === null
          ? <span className="text-slate-300">—</span>
          : <Num value={c.billing_rate} tone="good" bold />
      ),
    },
    {
      key: 'tags', header: 'تاغات العقد',
      render: (c) => (
        <span className="flex flex-wrap items-center gap-1">
          {c.tags.length === 0 && <span className="text-slate-300">—</span>}
          {c.tags.map((t) => {
    const tag = tagsById.get(t)
            return (
              <Badge key={t} tone="slate">
                <span>{tagNames.get(t) ?? '—'}</span>
                {canEndTags && tag && (
                  <button
                    data-testid={TESTIDS.e2.endTag}
                    type="button"
                    aria-label={`إنهاء التاغ ${tag.name_ar}`}
                    title="إنهاء"
                    onClick={() => setTagAction({ mode: 'end', contract: c, tag })}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </Badge>
            )
          })}
          {canAddTags && (
            <Button data-testid={TESTIDS.e2.addTag} variant="ghost" icon={<Plus className="w-3 h-3" />} onClick={() => openAddTag(c)}>تاغ</Button>
          )}
        </span>
      ),
    },
  ]

  const identifierCols: Col<PersonIdentifierRow>[] = [
    {
      key: 'kind', header: 'نوع المعرّف', width: '30%',
      render: (r) => <span className="font-semibold text-slate-700">{IDENTIFIER_KIND_AR[r.kind] ?? '—'}</span>,
    },
    { key: 'value', header: 'القيمة', render: (r) => <Code className="font-bold">{r.value}</Code> },
    {
      key: 'scope', header: 'النطاق',
      render: (r) => {
        if (r.scope_device_serial) return <Code>{r.scope_device_serial}</Code>
        if (r.scope_site_id) {
          const name = siteNames.get(r.scope_site_id)
          return name ? <Badge tone="blue">{name}</Badge> : <span className="text-slate-300">—</span>
        }
        return <span className="text-slate-400 text-[10px]">على مستوى الشركة</span>
      },
    },
    {
      key: 'validity', header: 'فترة الصلاحية', align: 'center',
      render: (r) => (
        <span className="text-[11px]">
          <Code>{fmtDate(r.valid_from)}</Code>{' '}
          {r.valid_to ? <Code>{fmtDate(r.valid_to)}</Code> : <span className="text-emerald-600 font-semibold">مستمر</span>}
        </span>
      ),
    },
  ]

  const documentCols: Col<PersonDocument>[] = [
    {
      key: 'title', header: 'اسم الوثيقة',
      // Null on every row filed before the column existed (migration 0612). A dash, not a
      // second printing of the kind that is already in the next column.
      render: (d) => (d.title ? <span className="font-bold text-slate-800">{d.title}</span> : <span className="text-slate-300">—</span>),
    },
    { key: 'kind', header: 'نوع الوثيقة', render: (d) => <span className="font-semibold text-slate-700">{DOCUMENT_KIND_AR[d.kind] ?? '—'}</span> },
    { key: 'at', header: 'تاريخ الرفع', render: (d) => <Code>{fmtDate(d.uploaded_at)}</Code> },
    {
      key: 'expires', header: 'تنتهي في',
      render: (d) => (d.expires_on ? <Code>{fmtDate(d.expires_on)}</Code> : <span className="text-slate-300">—</span>),
    },
    {
      key: 'status', header: 'التوثيق', align: 'center',
      render: (d) => (d.verified_at ? <Badge tone="emerald">موثَّقة</Badge> : <Badge tone="amber">بانتظار التوثيق</Badge>),
    },
    {
      key: 'file', header: 'الملف', align: 'center', width: '110px',
      // The row has listed an ObjectStore key since P1-T10a and served nobody the bytes
      // behind it: the file said a passport scan was on record and there was no way to
      // look at it. `identity.document.read` — the permission that returned this row — is
      // the same one the download needs, so a row that is visible is a row that opens.
      render: (d) => (
        <Button
          data-testid={TESTIDS.e2.downloadDocument}
          variant="ghost"
          icon={<Download className="w-3 h-3" />}
          aria-label={`تنزيل ${d.title ?? DOCUMENT_KIND_AR[d.kind] ?? 'الوثيقة'}`}
          disabled={downloadDocument.isPending && downloadDocument.variables === d.id}
          onClick={() => downloadRow(d)}
        >
          تنزيل
        </Button>
      ),
    },
  ]

  const tabs: TabDef[] = [
    { id: 'basic', label: 'البيانات الأساسية', icon: <FileText className="w-3.5 h-3.5" />, testId: TESTIDS.e2.sectionTab },
    { id: 'compliance', label: 'الضمان والامتثال', icon: <ShieldCheck className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">BR-9</RefTag>, testId: TESTIDS.e2.sectionTab },
    { id: 'disbursement', label: 'قنوات الصرف والمالية', icon: <CreditCard className="w-3.5 h-3.5" />, testId: TESTIDS.e2.sectionTab },
    { id: 'identifiers', label: 'معرّفات الأجهزة والبصمة', icon: <Fingerprint className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">{identifiers.data?.totals?.live_count ?? 0}</RefTag>, testId: TESTIDS.e2.sectionTab },
    { id: 'documents', label: 'الوثائق والتاغات', icon: <Paperclip className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">{documents.data?.total_row_count ?? 0}</RefTag>, testId: TESTIDS.e2.sectionTab },
  ]

  const titleNode = (
    <span className="flex items-center gap-2 flex-wrap">
      <span>{screen.titleAr}</span>
      {loaded?.master_job_number && <Badge tone="blue" mono>Master ID: {loaded.master_job_number}</Badge>}
      {loaded?.merged && <Badge tone="purple"><GitMerge className="w-3 h-3" /> مدموج</Badge>}
    </span>
  )

  return (
    <Page
      screen={screen}
      icon={<UserSquare2 className="w-4 h-4" />}
      title={titleNode}
      subtitle="الهوية، الضمان والامتثال، قنوات الصرف المعتمدة، سلاسل المعرّفات والوثائق"
      actions={
        <>
          {saved && <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> تم الحفظ بنجاح</span>}
          <Button
            data-testid={TESTIDS.e2.save}
            variant="primary"
            icon={<Save className="w-3.5 h-3.5" />}
            shortcut="Ctrl+S"
            onClick={handleSave}
            disabled={!loaded || updatePerson.isPending || saveDisbursement.isPending || (activeTab !== 'disbursement' && reasonMissing)}
          >
            حفظ
          </Button>
        </>
      }
      flush
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <SideTabs
          data-testid={TESTIDS.e2.tabs}
          tabs={tabs}
          active={activeTab}
          onChange={changeTab}
          title="ملف الموظف"
          footer={
            <div className="text-slate-400 text-[10px] leading-relaxed">
              كل فتح لهذا الملف يُسجَّل كقراءة في محضر التدقيق (§2.7).
            </div>
          }
        />

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {person.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُفتح الملف — لا تُعرض أي بيانات بديلة">
              {messageOf(person.error)}
            </Callout>
          )}
          {person.isPending && !person.isError && (
            <Callout tone="slate" title="جارٍ التحميل…">يُقرأ ملف الموظف من الخادم.</Callout>
          )}
          {updatePerson.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الحفظ" data-testid={TESTIDS.e2.error}>
              {/*
                PD-673 R9 / §12.0b: the exempt refusal names the contracts that make it
                impossible and states the two-step remedy, which the server's own one-line
                Arabic does not. Chosen BY ERROR CODE, never by `messageEn` — and falling
                back to the server's Arabic for every other code, so this callout stays
                the one place a save refusal is rendered.
              */}
              {exemptRefusalAr(updatePerson.error) ?? messageOf(updatePerson.error)}
            </Callout>
          )}
          {changedReasoned.length > 0 && activeTab !== 'disbursement' && (
            <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="تعديل يؤثر على الرواتب — اذكر السبب">
              <p className="mb-2">
                غيّرت: {changedReasoned.map((field) => REASONED_FIELD_AR[field]).join('، ')}. يُحفظ السبب في سجل التدقيق.
              </p>
              <Field label="سبب التعديل" required>
                <Textarea data-testid={TESTIDS.e2.changeReason} value={changeReason} onChange={(e) => setChangeReason(e.target.value)} rows={2} />
              </Field>
            </Callout>
          )}
          {activeTab === 'disbursement' && (saveDisbursement.isError || channelFieldErrors.length > 0) && (
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title={saveDisbursement.isError ? 'رفض الخادم تعديل قناة الصرف' : 'راجع بيانات قناة الصرف'}>
              {saveDisbursement.isError && messageOf(saveDisbursement.error)}
              {channelFieldErrors.map((entry, index) => {
                const field = typeof entry.path === 'string' ? entry.path.split('.').at(-1) ?? '' : ''
                return <div key={`${entry.path}:${index}`}>
                  {DISBURSEMENT_FIELD_AR[field] ?? 'بيانات قناة الصرف'} — {entry.message_ar || DISBURSEMENT_FIELD_REMEDY_AR[field] || 'الحقل مطلوب أو غير صالح'}
                </div>
              })}
            </Callout>
          )}

          {loaded && form && (
            <>
              {/* Quick context summary card */}
              <div className="card p-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded bg-slate-100 border border-slate-300 flex items-center justify-center text-slate-600 font-bold text-sm">
                    {form.name_ar ? form.name_ar.charAt(0) : '؟'}
                  </div>
                  <div>
                    <div className="font-bold text-slate-800 text-sm">{form.name_ar}</div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-2">
                      {loaded.master_job_number
                        ? <Code>{loaded.master_job_number}</Code>
                        : <Badge tone="amber">بلا رقم وظيفي بعد</Badge>}
                      <span>•</span>
                      <span>عُيّن في <Code>{fmtDate(loaded.hire_date)}</Code></span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-semibold text-slate-500">حالة الحساب:</span>
                  <Select
                    data-testid={TESTIDS.e2.status}
                    value={form.status}
                    aria-label="حالة الحساب"
                    onChange={(e) => set('status', e.target.value as PersonStatus)}
                    className="w-auto"
                  >
                    {(Object.keys(PERSON_STATUS_AR) as PersonStatus[]).map((s) => (
                      <option key={s} value={s}>{PERSON_STATUS_AR[s]}</option>
                    ))}
                  </Select>
                  <Badge tone={STATUS_TONE[loaded.status]}>{PERSON_STATUS_AR[loaded.status]}</Badge>
                </div>
              </div>

              {activeTab === 'basic' && (
                <>
                  <Card title="البيانات الشخصية والرقم الموحد" icon={<UserCheck className="w-3.5 h-3.5" />} refId="FR-EMP-1 / FR-EMP-13">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <ReadOnly
                        label="الرقم الوظيفي الموحد (Master ID)"
                        refId="§2.2"
                        value={loaded.master_job_number ? <Code className="font-bold">{loaded.master_job_number}</Code> : <span className="text-slate-400">يُسند عند اعتماد الإدخال</span>}
                      />
                      <Field label="الاسم الكامل (بالعربية)" required>
                        <Input data-testid={TESTIDS.e2.basicNameAr} value={form.name_ar} onChange={(e) => set('name_ar', e.target.value)} />
                      </Field>
                      <Field label="الاسم الكامل (بالإنجليزية)">
                        <Input data-testid={TESTIDS.e2.basicNameEn} value={form.name_en} onChange={(e) => set('name_en', e.target.value)} dir="ltr" className="text-left" />
                      </Field>

                      <SensitiveField label="الرقم الوطني" value={loaded.national_id}>
                        {(current) => (
                          <Input data-testid={TESTIDS.e2.nationalId} numeric  value={form.national_id ?? current} onChange={(e) => set('national_id', e.target.value)} />
                        )}
                      </SensitiveField>

                      <SensitiveField label="رقم الجواز / الإقامة" value={loaded.passport_no}>
                        {(current) => (
                          <Input data-testid={TESTIDS.e2.passportNo} value={form.passport_no ?? current} onChange={(e) => set('passport_no', e.target.value)} dir="ltr" className="text-left" />
                        )}
                      </SensitiveField>

                      <SensitiveField label="تاريخ الميلاد" value={loaded.birth_date}>
                        {(current) => (
                          <Input data-testid={TESTIDS.e2.birthDate} type="date" numeric value={form.birth_date ?? current} onChange={(e) => set('birth_date', e.target.value)} />
                        )}
                      </SensitiveField>

                      <div className="bg-amber-50/70 p-1.5 rounded border border-amber-200">
                        <label className="text-[10px] font-bold text-amber-900 mb-1 flex items-center justify-between">
                          <span>تاريخ التعيين (Hire Date) <span className="text-red-500">*</span></span>
                          <span className="num text-[9px] text-amber-700 font-bold">FR-MIG-2 NOT NULL</span>
                        </label>
                        <Input data-testid={TESTIDS.e2.hireDate} type="date" numeric value={form.hire_date} onChange={(e) => set('hire_date', e.target.value)} className="bg-white border-amber-300" />
                        <span className="text-[9px] text-amber-700 block mt-0.5">إلزامي لاحتساب مكافأة نهاية الخدمة — يُصحَّح ولا يُفرَّغ</span>
                      </div>

                      <Field label="الجنس">
                        <Select data-testid={TESTIDS.e2.gender} value={form.gender} onChange={(e) => set('gender', e.target.value)}>
                          <option value="male">ذكر</option>
                          <option value="female">أنثى</option>
                        </Select>
                      </Field>

                      <Field label="الجنسية" hint="من القائمة المرجعية (A-6)">
                        <Select data-testid={TESTIDS.e2.nationality} value={form.nationality_id} onChange={(e) => set('nationality_id', e.target.value)}>
                          <option value="">— غير مسجّلة —</option>
                          {nationalities.data?.rows.map((row) => (
                            <option key={row.id} value={row.id}>{row.name_ar}</option>
                          ))}
                        </Select>
                        {nationalityRetired && (
                          <span className="mt-1 block text-[10px] text-amber-700">الجنسية المسجّلة مؤرشفة في A-6 — اختر جنسية فعّالة</span>
                        )}
                      </Field>

                      <Field label="الهاتف">
                        <Input data-testid={TESTIDS.e2.phone} numeric value={form.phone} onChange={(e) => set('phone', e.target.value)} />
                      </Field>
                    </div>
                  </Card>

                  <Card
                    title="العقود السارية لهذا الموظف"
                    icon={<Building2 className="w-3.5 h-3.5" />}
                    refId="FR-EMP-2 / PD-33"
                    bodyClass="p-0"
                    actions={
                      canManageContracts && personId ? (
                        <Button
                          data-testid={TESTIDS.e2.manageContracts}
                          variant="secondary"
                          icon={<GitMerge className="w-3 h-3" />}
                          onClick={() => nav(`${E3_PATH}?person=${personId}`)}
                        >
                          إدارة العقود
                        </Button>
                      ) : undefined
                    }
                    footer={
                      <span className="flex items-center justify-between gap-2">
                        <RowCount n={contracts.data?.total_row_count ?? 0} label="عقد" />
                        <Pager data-testid={TESTIDS.e2.contractsPager} page={contractsPage.page} limit={contractsPage.limit} totalRowCount={contracts.data?.total_row_count ?? 0} onPage={contractsPage.setPage} />
                        <span className="text-[10px] text-slate-500">التاغات لكل عقد على حدة — لا على الشخص (PD-10)</span>
                      </span>
                    }
                  >
                    <DataTable rowTestId={TESTIDS.e2.row}
                      cols={contractCols}
                      rows={contractRows}
                      rowKey={(c) => c.id}
                      rowTone={(c) => (c.is_primary ? 'info' : undefined)}
                      totals={contracts.data?.totals}
                      totalRowCount={contracts.data?.total_row_count}
                      empty={contracts.isPending ? 'جارٍ التحميل…' : 'لا يوجد عقد ساري في هذا التاريخ'}
                    />
                  </Card>
                </>
              )}

              {activeTab === 'compliance' && (
                <>
                  <Card
                    title="بيانات الضمان الاجتماعي (Social Security — BR-9)"
                    icon={<ShieldCheck className="w-3.5 h-3.5" />}
                    refId="BR-9"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded">
                        <Checkbox
                          data-testid={TESTIDS.e2.ssEnrolled}
                          checked={form.ss_enrolled}
                          onChange={(e) => set('ss_enrolled', e.target.checked)}
                          label={<span className="text-xs font-bold text-slate-700">خاضع للضمان الاجتماعي</span>}
                        />
                      </div>
                      <Field label="رقم الضمان الاجتماعي">
                        <Input data-testid={TESTIDS.e2.ssNumber} value={form.ss_number} onChange={(e) => set('ss_number', e.target.value)} dir="ltr" className="text-left" />
                      </Field>
                      <SensitiveField
                        label="راتب الاشتراك المعتمد (JOD)"
                        value={loaded.ss_registered_wage}
                        hint="قد يختلف عن الراتب الفعلي بالاتجاهين (BR-9d)"
                      >
                        {(current) => (
                          <Input
                            data-testid={TESTIDS.e2.ssWage}
                            numeric
                            inputMode="decimal"
                            value={form.ss_registered_wage ?? current}
                            onChange={(e) => set('ss_registered_wage', e.target.value)}
                          />
                        )}
                      </SensitiveField>
                      <Field label="تاريخ الاشتراك في الضمان" hint="تبدأ منه فترة الخدمة المشمولة بالضمان في مكافأة نهاية الخدمة">
                        <Input
                          data-testid={TESTIDS.e2.ssFrom}
                          type="date"
                          numeric
                          value={form.ss_enrolled_from}
                          onChange={(e) => set('ss_enrolled_from', e.target.value)}
                        />
                      </Field>
                    </div>
                    {form.ss_enrolled && form.ss_registered_wage !== undefined && !form.ss_registered_wage.trim() && (
                      <Callout tone="amber" icon={<AlertTriangle className="w-4 h-4" />} title="راتب الاشتراك غير مسجّل" className="mt-3">
                        الموظف خاضع للضمان ولا يوجد له راتب اشتراك معتمد، فيتوقف احتساب راتبه في مسيّر الرواتب
                        ولا يمكن إقفال الشهر حتى يُسجَّل.
                      </Callout>
                    )}
                    <p className="text-[10px] text-slate-500 mt-2">
                      يُقتطع <Num value={asPercent(SS_EMPLOYEE_RATE)} kind="num" dp={2} suffix="%" bold /> من الموظف
                      و<Num value={asPercent(SS_EMPLOYER_RATE)} kind="num" dp={2} suffix="%" bold /> من الشركة من راتب
                      الاشتراك المعتمد. راتب الاشتراك حقل حسّاس يظهر ويُحرَّر فقط لمن يملك صلاحية رؤيته (PD-26).
                    </p>
                  </Card>

                  <Card title="فئة الإعفاء من البصمة" icon={<Fingerprint className="w-3.5 h-3.5 text-purple-600" />} refId="FR-EMP-11">
                    <div className="p-2.5 bg-purple-50/60 border border-purple-200 rounded space-y-2">
                      <Checkbox
                        data-testid={TESTIDS.e2.fingerprintExempt}
                        checked={form.fingerprint_exempt}
                        onChange={(e) => set('fingerprint_exempt', e.target.checked)}
                        label={<span className="font-bold text-purple-900">اعتماد هذا الموظف ضمن فئة «معفى من البصمة»</span>}
                      />
                      <p className="text-[11px] text-purple-900/90 leading-relaxed">
                        راتب شهري ثابت، <strong>بدون احتساب عمل إضافي</strong>، <strong>بدون استحقاق بدل راحة أسبوعية</strong>،
                        وتُعتبر أي ساعات مقترحة للتوثيق والفوترة فقط.
                      </p>
                      {/*
                        PD-673 R9 / §12.0b. The precondition the old copy never stated: the
                        exemption is a statement about PAY, so it needs a monthly fixed
                        contract underneath it. Stated here because the box is the control
                        that sets it, and a refusal discovered only after pressing «حفظ»
                        teaches the operator nothing about which of their contracts to fix.
                      */}
                      <p className="text-[11px] text-purple-900/80 leading-relaxed" data-testid={TESTIDS.e2.exemptRequirement}>
                        لا يُعتمد هذا التصنيف إلا لمن يعمل بأجر شهري ثابت. من يعمل بأجر يومي أو بالساعة يُحسب أجره من
                        ساعات حضوره، فلا ينطبق عليه الإعفاء من البصمة.
                      </p>
                      {nonMonthlyContracts.length > 0 && (
                        <Callout
                          tone="amber"
                          icon={<AlertTriangle className="w-4 h-4" />}
                          title="لن يُحفظ التغيير — التصنيف لا ينطبق على هذا الموظف"
                          data-testid={TESTIDS.e2.exemptWarning}
                        >
                          <p>
                            لدى الموظف عقد{' '}
                            <strong>
                              {nonMonthlyContracts
                                .map((c) => PAY_RATE_KIND_AR[c.pay_rate_kind] ?? 'بأجر غير شهري')
                                .filter((label, index, all) => all.indexOf(label) === index)
                                .join('، ')}
                            </strong>
                            ، والإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا.
                          </p>
                          <p className="mt-1">
                            إن كان الموظف يعمل بأجر غير شهري فعلًا: امسح هذه العلامة وأبقِه على الحضور بالبصمة.
                            وإن كان يجب أن يكون معفى: عدّل أجره في صفحة عقوده أولًا، ثم عد إلى هنا.
                          </p>
                        </Callout>
                      )}
                    </div>
                  </Card>
                </>
              )}

              {activeTab === 'disbursement' && (
                <Card title="قناة الصرف المعتمدة" icon={<CreditCard className="w-3.5 h-3.5" />} refId="FR-EMP-9">
                  {disbursement.data === null && (
                    <Callout tone="slate" title="لا توجد قناة صرف مسجَّلة لهذا الموظف بعد">
                      رجل حُشد هذا الصباح لا يملك قناة صرف — وهذه حالة حقيقية لملف حقيقي، لا خطأ. اختر
                      القناة وتاريخ سريانها؛ يُنشئ الحفظ صفّاً جديداً ويُغلق سابقه في التاريخ نفسه.
                    </Callout>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <Field label="قناة الصرف المعتمدة" required>
                      <Select data-testid={TESTIDS.e2.channel} value={profile.channel} onChange={(e) => setChannelField('channel', e.target.value)} className="font-bold">
                        <option value="">— اختر قناة —</option>
                        {CHANNELS.map((c) => <option key={c} value={c}>{DISBURSEMENT_CHANNEL_AR[c]}</option>)}
                      </Select>
                    </Field>
                    <Field label="تاريخ سريان القناة" required hint="يُغلق الصفّ السابق في هذا التاريخ نفسه — بلا يوم مشترك وبلا فجوة">
                      <Input data-testid={TESTIDS.e2.channelFrom} type="date" numeric value={profile.valid_from} onChange={(e) => setChannelField('valid_from', e.target.value)} />
                    </Field>
                  </div>

                  {profile.channel === 'bank' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded">
                      <Field
                        label="البنك"
                        required
                        hint="من القائمة المرجعية — لا يُقبل اسم بنك مكتوباً بنص حر"
                      >
                        <Select
                          data-testid={TESTIDS.e2.bank}
                          value={profile.bank_id ?? ''}
                          onChange={(e) => setChannelField('bank_id', e.target.value || null)}
                          className="font-bold"
                        >
                          <option value="">— اختر البنك —</option>
                          {banks.data?.rows.map((bank) => (
                            <option key={bank.id} value={bank.id}>{bank.name_ar}</option>
                          ))}
                        </Select>
                        {banks.truncated && (
                          <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — راجع دليل البنوك</span>
                        )}
                        {banks.error && (
                          <span className="mt-1 block text-[10px] text-red-700">تعذّر تحميل دليل البنوك — لا تحفظ تحويلاً بنكياً قبل ظهور القائمة</span>
                        )}
                        {bankRetired && (
                          <span className="mt-1 block text-[10px] text-amber-700">
                            البنك المسجَّل على هذا الملف أُرشف ولم يعد يُطرح للاختيار — الصرف السابق يبقى صالحاً، وأي حفظ جديد يحتاج بنكاً من القائمة.
                          </span>
                        )}
                      </Field>

                      {/*
                        Derived, never typed (0611). The BIC the server will store is the
                        one on the chosen bank's catalogue row; an input here could only
                        offer to disagree with it, and L8's NBSP-polluted SWIFT codes are
                        what that offer looks like once it has been taken.
                      */}
                      <ReadOnly
                        label="رمز السويفت (SWIFT/BIC)"
                        value={
                          derivedSwift
                            ? <Code>{derivedSwift}</Code>
                            : profile.bank_id
                              ? <span className="text-[11px] text-slate-500">لا يحمل هذا البنك رمز سويفت — يُصرف بالآيبان وحده</span>
                              : null
                        }
                      />

                      <SensitiveField label="رقم الآيبان (IBAN)" value={disbursement.data ? disbursement.data.iban : ''}>
                        {() => (
                          <Input data-testid={TESTIDS.e2.iban} numeric value={profile.iban} onChange={(e) => setChannelField('iban', e.target.value)} dir="ltr" className="text-left" />
                        )}
                      </SensitiveField>
                      <Field label="اسم المستفيد كما لدى البنك">
                        <Input data-testid={TESTIDS.e2.accountName} value={profile.account_name_en} onChange={(e) => setChannelField('account_name_en', e.target.value)} dir="ltr" className="text-left" />
                      </Field>
                    </div>
                  )}

                  {profile.channel === 'wallet' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2.5 bg-blue-50/50 border border-blue-200 rounded">
                      <Field label="مزود المحفظة الإلكترونية">
                        <Input data-testid={TESTIDS.e2.walletProvider} value={profile.wallet_provider} onChange={(e) => setChannelField('wallet_provider', e.target.value)} />
                      </Field>
                      <SensitiveField label="رقم هاتف المحفظة" value={disbursement.data ? disbursement.data.wallet_phone : ''}>
                        {() => (
                          <Input data-testid={TESTIDS.e2.walletPhone} numeric value={profile.wallet_phone} onChange={(e) => setChannelField('wallet_phone', e.target.value)} />
                        )}
                      </SensitiveField>
                    </div>
                  )}

                  {profile.channel === 'exchange_house' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2.5 bg-blue-50/50 border border-blue-200 rounded">
                      <Field
                        label="شركة الصرافة"
                        required
                        hint="من القائمة المرجعية (A-6) — الاسم يُحفظ مع السجل كما هو وقت الحفظ"
                      >
                        <Select
                          data-testid={TESTIDS.e2.exchangeHouse}
                          value={profile.exchange_house_id ?? ''}
                          onChange={(e) => setChannelField('exchange_house_id', e.target.value || null)}
                          className="font-bold"
                        >
                          <option value="">— اختر شركة الصرافة —</option>
                          {exchangeHouses.data?.rows.map((house) => (
                            <option key={house.id} value={house.id}>{house.name_ar}</option>
                          ))}
                        </Select>
                        {exchangeHouses.truncated && (
                          <span className="mt-1 block text-[10px] text-amber-700">القائمة مقتطعة — راجع دليل شركات الصرافة في A-6</span>
                        )}
                        {exchangeHouses.error && (
                          <span className="mt-1 block text-[10px] text-red-700">تعذّر تحميل دليل شركات الصرافة — لا تحفظ حوالة قبل ظهور القائمة</span>
                        )}
                        {houseRetired && (
                          <span className="mt-1 block text-[10px] text-amber-700">
                            شركة الصرافة المسجَّلة{disbursement.data?.exchange_house ? ` «${disbursement.data.exchange_house}»` : ''} أُرشفت ولم تعد تُطرح للاختيار — الصرف السابق يبقى صالحاً، وأي حفظ جديد يحتاج شركة من القائمة.
                          </span>
                        )}
                      </Field>

                      {/*
                        A row written before 0611 names its house in prose and carries no
                        id. It keeps paying and it keeps resolving; what it cannot do is
                        stay that way through the next save, and showing the operator the
                        string on file is how they know which row to pick.
                      */}
                      {disbursement.data?.exchange_house && !disbursement.data.exchange_house_id && (
                        <ReadOnly
                          label="المسجَّل حالياً (نص حر)"
                          value={<span className="text-[11px] text-amber-800">{disbursement.data.exchange_house} — اختر ما يقابلها من القائمة</span>}
                        />
                      )}
                    </div>
                  )}

                  <p className="text-[10px] text-slate-500">
                    البنك وشركة الصرافة قائمتان مرجعيتان تُحرَّران من شاشة المراجع (A-6). رمز السويفت واسم شركة
                    الصرافة يُشتقّان من الصفّ المختار عند الحفظ ولا يُكتبان هنا — فما يُخزَّن على ملف الموظف نسخة
                    من الدليل لا من النموذج.
                  </p>
                </Card>
              )}

              {activeTab === 'identifiers' && (
                <Card
                  title="سلاسل الربط ومعرّفات الأجهزة"
                  icon={<Fingerprint className="w-3.5 h-3.5" />}
                  refId="FR-EMP-1"
                  bodyClass="p-0"
                  footer={
                    <span className="flex items-center justify-between gap-2">
                      <RowCount n={identifiers.data?.total_row_count ?? 0} label="معرّف" />
                      <Pager data-testid={TESTIDS.e2.identifiersPager} page={identifiersPage.page} limit={identifiersPage.limit} totalRowCount={identifiers.data?.total_row_count ?? 0} onPage={identifiersPage.setPage} />
                      <span className="text-[10px] text-slate-500">صفّ لكل سلسلة لكل فترة — يُحرَّر مداها من شاشة E-4</span>
                    </span>
                  }
                >
                  <DataTable rowTestId={TESTIDS.e2.row}
                    cols={identifierCols}
                    rows={identifierRows}
                      rowKey={(r) => r.id}
                      totals={identifiers.data?.totals}
                      totalRowCount={identifiers.data?.total_row_count}
                    empty={identifiers.isPending ? 'جارٍ التحميل…' : 'لا توجد معرّفات مسجَّلة لهذا الموظف'}
                  />
                </Card>
              )}

              {activeTab === 'documents' && (
                <>
                  {canUploadDocuments && (
                    <Card title="إضافة وثيقة" icon={<FilePlus2 className="w-3.5 h-3.5" />} refId="FR-EMP-8 / §7">
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                        <Field label="اسم الوثيقة" hint="اختياري — يُقترح من اسم الملف ويمكن تعديله">
                          <Input
                            data-testid={TESTIDS.e2.documentTitle}
                            aria-label="اسم الوثيقة"
                            value={documentDraft.title}
                            maxLength={200}
                            onChange={(e) => setDocumentField('title', e.target.value)}
                          />
                        </Field>
                        <Field label="نوع الوثيقة" required>
                          <Select
                            data-testid={TESTIDS.e2.documentKind}
                            aria-label="نوع الوثيقة"
                            value={documentDraft.kind}
                            onChange={(e) => setDocumentField('kind', e.target.value as DocumentKind | '')}
                          >
                            <option value="">— اختر النوع —</option>
                            {DOCUMENT_KINDS.map((kind) => (
                              <option key={kind} value={kind}>{DOCUMENT_KIND_AR[kind] ?? kind}</option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="تنتهي في" hint="للهوية والشهادات التي لها تاريخ انتهاء">
                          <Input
                            data-testid={TESTIDS.e2.documentExpires}
                            type="date"
                            aria-label="تاريخ انتهاء الوثيقة"
                            value={documentDraft.expires_on}
                            onChange={(e) => setDocumentField('expires_on', e.target.value)}
                          />
                        </Field>
                        <Field label="الملف" required hint="صورة أو PDF، بحد أقصى ١٠ ميغابايت">
                          <input
                            data-testid={TESTIDS.e2.documentFile}
                            ref={fileRef}
                            type="file"
                            aria-label="ملف الوثيقة"
                            accept="image/*,application/pdf"
                            className="fld cursor-pointer py-1 file:ms-2 file:text-[10px]"
                            onChange={onFilePicked}
                          />
                        </Field>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2">
                        <span className="text-[10px] text-slate-500">
                          {documentFile
                            ? `الملف المختار: ${documentFile.name}`
                            : 'لم يُختَر ملف بعد'}
                        </span>
                        <Button
                          data-testid={TESTIDS.e2.uploadDocument}
                          variant="primary"
                          icon={<Upload className="w-3 h-3" />}
                          disabled={!canSubmitDocument}
                          onClick={submitDocument}
                        >
                          رفع الوثيقة
                        </Button>
                      </div>
                    </Card>
                  )}

                  <Card
                    title="الوثائق المرفقة"
                    icon={<Paperclip className="w-3.5 h-3.5" />}
                    refId="FR-EMP-8"
                    bodyClass="p-0"
                    footer={(
                      <span className="flex items-center justify-between gap-2">
                        <RowCount n={documents.data?.total_row_count ?? 0} label="وثيقة" />
                        <Pager data-testid={TESTIDS.e2.documentsPager} page={documentsPage.page} limit={documentsPage.limit} totalRowCount={documents.data?.total_row_count ?? 0} onPage={documentsPage.setPage} />
                      </span>
                    )}
                  >
                    <DataTable rowTestId={TESTIDS.e2.row}
                      cols={documentCols}
                      rows={documentRows}
                      rowKey={(d) => d.id}
                      totals={documents.data?.totals}
                      totalRowCount={documents.data?.total_row_count}
                      empty={documents.isPending ? 'جارٍ التحميل…' : 'لا توجد وثائق مرفوعة لهذا الموظف'}
                    />
                  </Card>

                  {uploadDocument.isError && (
                    <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُرفع الوثيقة">
                      {messageOf(uploadDocument.error)}
                    </Callout>
                  )}

                  {downloadDocument.isError && (
                    <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تنزيل الوثيقة">
                      {messageOf(downloadDocument.error)}
                    </Callout>
                  )}

                  <PersonTags
                    key={loaded.id}
                    personId={loaded.id}
                    asOf={asOf}
                    canRead={meQuery.data?.permissions.includes('tags.tag_membership.read') ?? false}
                    canWrite={canAddTags}
                  />
                  <Card title="تاغات العقود" icon={<Tag className="w-3.5 h-3.5" />} refId="PD-10 / §4.1">
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      أضف التاغات أو أنهِ إسنادها من صفّ العقد المطلوب. التاغات تخص <strong>العقد</strong>،
                      فقد تكون «وردية ليلية» على أحد عقود الموظف فقط. يُحفظ تاريخ السريان والسبب مع كل تغيير.
                    </p>
                    {contracts.isError ? (
                      <Callout tone="red" title="تعذّر تحميل عقود الموظف" className="mt-2">
                        {messageOf(contracts.error)}
                      </Callout>
                    ) : (
                      <div className="mt-2">
                        <DataTable
                          cols={contractCols.filter((col) => ['id', 'range', 'tags'].includes(col.key))}
                          rows={contractRows}
                          rowKey={(c) => c.id}
                          totalRowCount={contracts.data?.total_row_count}
                          empty={contracts.isPending ? 'جارٍ التحميل…' : 'لا يوجد عقد ساري لإسناد التاغات إليه'}
                        />
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <RowCount n={contracts.data?.total_row_count ?? 0} label="عقد" />
                          <Pager page={contractsPage.page} limit={contractsPage.limit} totalRowCount={contracts.data?.total_row_count ?? 0} onPage={contractsPage.setPage} />
                        </div>
                      </div>
                    )}
                    {tags.isError && (
                      <Callout tone="red" title="تعذّر تحميل دليل التاغات" className="mt-2">
                        {messageOf(tags.error)}
                      </Callout>
                    )}
                    {tags.truncated && (
                      <p className="mt-2 text-[11px] text-amber-700">قائمة التاغات مقتطعة — راجع دليل التاغات للاطلاع على القائمة الكاملة.</p>
                    )}
                    <div className="mt-2">
                      <Field label="ملاحظات إدارية">
                        <Textarea data-testid={TESTIDS.e2.adminNotes} rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
                      </Field>
                    </div>
                  </Card>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {tagAction && (
        <TagMembershipModal
          action={tagAction.mode === 'add'
            ? { mode: 'add', tagId: addTagId || undefined, subject: addTagId ? { kind: 'contract', ref: tagAction.contract.id } : null, defaultFrom: asOf }
            : { mode: 'end', tagId: tagAction.tag.id, memberId: endMemberId }}
          title={tagAction.mode === 'add'
            ? `إضافة تاغ — ${contractLabel(tagAction.contract)}`
            : `إنهاء التاغ «${tagAction.tag.name_ar}» — ${contractLabel(tagAction.contract)}`}
          onClose={() => setTagAction(null)}
        >
          {tagAction.mode === 'add' ? (
            <Field label="التاغ" required hint="التاغات التي تنطبق على العقود فقط (A-16)">
              <Select data-testid={TESTIDS.e2.tagSelect} aria-label="التاغ" value={addTagId} onChange={(e) => setAddTagId(e.target.value)}>
                <option value="">— اختر التاغ —</option>
                {contractTagOptions(tagAction.contract).map((tag) => (
                  <option key={tag.id} value={tag.id}>{tag.name_ar}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <p className="text-[11px] text-slate-600">
              {endLookup.isPending
                ? 'جارٍ تحميل العضوية…'
                : endMemberId
                  ? 'تنتهي العضوية اليوم، ويبقى سجلّها للأشهر السابقة.'
                  : 'لا عضوية سارية اليوم لهذا التاغ على هذا العقد.'}
            </p>
          )}
        </TagMembershipModal>
      )}
    </Page>
  )
}
