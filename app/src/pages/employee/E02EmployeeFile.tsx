import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import {
  UserSquare2, FileText, ShieldCheck, CreditCard, Fingerprint, Paperclip,
  Save, CheckCircle2, AlertTriangle, UserCheck, Building2, Tag, Upload, GitMerge,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Field, Input, Select, Textarea, Checkbox, ReadOnly } from '../../ui/Field'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { SideTabs, type TabDef } from '../../ui/Tabs'
import { Num, Code } from '../../ui/Num'
import { fmtDate } from '../../lib/format'
import { SS_EMPLOYEE_RATE, SS_EMPLOYER_RATE } from '@tajwal/contracts'
import {
  DISBURSEMENT_CHANNEL_AR, DOCUMENT_KIND_AR, IDENTIFIER_KIND_AR, PAY_RATE_KIND_AR,
  PERSON_STATUS_AR, isMasked,
  useContracts, useDisbursement, useDocuments, useIdentifiers, usePerson,
  useSiteCatalogue, useUpdatePerson, useUploadDocument, useUpsertDisbursement,
  type EmploymentContractRow, type PersonDocument, type PersonIdentifierRow, type PersonRow,
  type PersonStatus,
} from '../../api/identity'
import { messageOf } from '../../lib/api-errors'
import { todayIso } from '../../lib/iso-date'
import type { ScreenDef } from '../../nav/screens'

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

const STATUS_TONE: Record<PersonStatus, Tone> = {
  draft: 'slate', probation: 'amber', active: 'emerald', suspended: 'red', archived: 'slate',
}

const CHANNELS = ['bank', 'cash', 'exchange_house', 'wallet', 'cheque'] as const

/** A value the caller may edit: present, and not the projection's sentinel. */
function editableValue(value: string | null | undefined): string | undefined {
  if (value === undefined) return undefined
  if (isMasked(value)) return undefined
  return value ?? ''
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

type PersonForm = {
  name_ar: string
  name_en: string
  hire_date: string
  gender: string
  status: PersonStatus
  ss_enrolled: boolean
  ss_number: string
  fingerprint_exempt: boolean
  phone: string
  notes: string
  national_id?: string
  passport_no?: string
  birth_date?: string
}

function makePersonForm(person: PersonRow): PersonForm {
  return {
    name_ar: person.name_ar,
    name_en: person.name_en ?? '',
    hire_date: person.hire_date,
    gender: person.gender ?? 'male',
    status: person.status,
    ss_enrolled: person.ss_enrolled,
    ss_number: person.ss_number ?? '',
    fingerprint_exempt: person.fingerprint_exempt,
    phone: person.phone ?? '',
    notes: person.notes ?? '',
    national_id: editableValue(person.national_id),
    passport_no: editableValue(person.passport_no),
    birth_date: editableValue(person.birth_date),
  }
}

type DisbursementForm = {
  channel: string
  bank_id: string | null
  iban: string
  swift: string
  account_name_en: string
  exchange_house: string
  wallet_provider: string
  wallet_phone: string
  valid_from: string
}

const EMPTY_DISBURSEMENT: DisbursementForm = {
  channel: '', bank_id: null, iban: '', swift: '', account_name_en: '',
  exchange_house: '', wallet_provider: '', wallet_phone: '', valid_from: '',
}

/**
 * A statutory rate as the percentage a reader recognises: `"0.0750"` → `"7.50"`.
 *
 * By digits, not by arithmetic. The rates are exact decimal STRINGS in
 * `@tajwal/contracts` precisely so nothing multiplies them (INV-5), and `0.075 * 100`
 * is `7.500000000000001` in this language — a display bug here, and the shape of a real
 * one the day somebody reaches for the same expression next to a wage.
 */
function asPercent(rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.')
  // The point moves two places right; the digits do not move at all.
  const point = whole.length + 2
  const padded = `${whole}${fraction}`.padEnd(point + 2, '0')
  const head = padded.slice(0, point).replace(/^0+(?=\d)/, '')
  return `${head}.${padded.slice(point, point + 2)}`
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const params = useParams()
  const [search] = useSearchParams()
  const personId = params.id ?? search.get('id') ?? search.get('person') ?? undefined

  const asOf = useMemo(() => todayIso(), [])

  const person = usePerson(personId)
  const contracts = useContracts(personId, asOf)
  const identifiers = useIdentifiers(personId)
  const disbursement = useDisbursement(personId)
  const documents = useDocuments(personId)
  const sites = useSiteCatalogue()

  const updatePerson = useUpdatePerson(personId)
  const saveDisbursement = useUpsertDisbursement(personId)
  const uploadDocument = useUploadDocument(personId)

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

  const baseProfile: DisbursementForm = useMemo(() => {
    const row = disbursement.data
    if (!row) return { ...EMPTY_DISBURSEMENT, valid_from: asOf }
    return {
      channel: row.channel,
      bank_id: row.bank_id,
      iban: editableValue(row.iban) ?? '',
      swift: row.swift ?? '',
      account_name_en: row.account_name_en ?? '',
      exchange_house: row.exchange_house ?? '',
      wallet_provider: row.wallet_provider ?? '',
      wallet_phone: editableValue(row.wallet_phone) ?? '',
      valid_from: asOf,
    }
  }, [disbursement.data, asOf])
  const profile: DisbursementForm = { ...baseProfile, ...channelEdits }

  const set = <K extends keyof PersonForm>(key: K, value: PersonForm[K]) =>
    setEdits({ personId, person: { ...personEdits, [key]: value }, channel: channelEdits })

  const setChannelField = <K extends keyof DisbursementForm>(key: K, value: DisbursementForm[K]) =>
    setEdits({ personId, person: personEdits, channel: { ...channelEdits, [key]: value } })

  const siteNames = useMemo(() => {
    const byId = new Map<string, string>()
    for (const site of sites.data?.rows ?? []) byId.set(site.id, site.name_ar)
    return byId
  }, [sites.data])

  /**
   * The one primary action, saving whichever section is open. The masked fields are
   * never in `form`, so no body that leaves this page can carry the sentinel — the
   * guarantee is about the REQUEST, not about the widget.
   */
  function handleSave() {
    setSaved(false)
    if (activeTab === 'disbursement') {
      if (!profile.channel) return
      saveDisbursement.mutate(
        {
          channel: profile.channel as (typeof CHANNELS)[number],
          bank_id: profile.bank_id,
          iban: profile.iban || null,
          swift: profile.swift || null,
          account_name_en: profile.account_name_en || null,
          exchange_house: profile.exchange_house || null,
          wallet_provider: profile.wallet_provider || null,
          wallet_phone: profile.wallet_phone || null,
          valid_from: profile.valid_from || todayIso(),
        },
        {
          onSuccess: () => {
            setEdits({ personId, person: personEdits, channel: {} })
            setSaved(true)
          },
        },
      )
      return
    }
    if (!form) return
    const body: Record<string, unknown> = {
      name_ar: form.name_ar,
      name_en: form.name_en || null,
      hire_date: form.hire_date,
      gender: form.gender,
      status: form.status,
      ss_enrolled: form.ss_enrolled,
      ss_number: form.ss_number || null,
      fingerprint_exempt: form.fingerprint_exempt,
      phone: form.phone || null,
      notes: form.notes || null,
    }
    if (form.national_id !== undefined) body.national_id = form.national_id || null
    if (form.passport_no !== undefined) body.passport_no = form.passport_no || null
    if (form.birth_date !== undefined) body.birth_date = form.birth_date || null
    updatePerson.mutate(body, {
      onSuccess: () => {
        setEdits({ personId, person: {}, channel: channelEdits })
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

  function onFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    uploadDocument.mutate({ file, kind: 'other' })
  }

  const contractRows = contracts.data?.rows ?? []
  const identifierRows = identifiers.data ?? []
  const documentRows = documents.data ?? []

  const contractCols: Col<EmploymentContractRow>[] = [
    {
      key: 'id', header: 'رقم العقد', width: '170px',
      render: (c) => (
        <span className="flex items-center gap-1.5">
          <Code className="font-bold">{c.id}</Code>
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
          <div className="text-[10px] text-slate-400">لكل {PAY_RATE_KIND_AR[c.pay_rate_kind] ?? c.pay_rate_kind}</div>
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
          {c.tags.map((t) => <Badge key={t} tone="slate">{t}</Badge>)}
        </span>
      ),
    },
  ]

  const identifierCols: Col<PersonIdentifierRow>[] = [
    {
      key: 'kind', header: 'نوع المعرّف', width: '30%',
      render: (r) => <span className="font-semibold text-slate-700">{IDENTIFIER_KIND_AR[r.kind] ?? r.kind}</span>,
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
    { key: 'kind', header: 'نوع الوثيقة', render: (d) => <span className="font-semibold text-slate-700">{DOCUMENT_KIND_AR[d.kind] ?? d.kind}</span> },
    { key: 'at', header: 'تاريخ الرفع', render: (d) => <Code>{fmtDate(d.uploaded_at)}</Code> },
    {
      key: 'expires', header: 'تنتهي في',
      render: (d) => (d.expires_on ? <Code>{fmtDate(d.expires_on)}</Code> : <span className="text-slate-300">—</span>),
    },
    {
      key: 'status', header: 'التوثيق', align: 'center',
      render: (d) => (d.verified_at ? <Badge tone="emerald">موثَّقة</Badge> : <Badge tone="amber">بانتظار التوثيق</Badge>),
    },
  ]

  const tabs: TabDef[] = [
    { id: 'basic', label: 'البيانات الأساسية', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'compliance', label: 'الضمان والامتثال', icon: <ShieldCheck className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">BR-9</RefTag> },
    { id: 'disbursement', label: 'قنوات الصرف والمالية', icon: <CreditCard className="w-3.5 h-3.5" /> },
    { id: 'identifiers', label: 'معرّفات الأجهزة والبصمة', icon: <Fingerprint className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">{identifierRows.length}</RefTag> },
    { id: 'documents', label: 'الوثائق والتاغات', icon: <Paperclip className="w-3.5 h-3.5" />, badge: <RefTag className="bg-slate-800 text-slate-400 border-slate-700">{documentRows.length}</RefTag> },
  ]

  const loaded = person.data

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
            variant="primary"
            icon={<Save className="w-3.5 h-3.5" />}
            shortcut="Ctrl+S"
            onClick={handleSave}
            disabled={!loaded || updatePerson.isPending || saveDisbursement.isPending}
          >
            حفظ
          </Button>
        </>
      }
      flush
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <SideTabs
          tabs={tabs}
          active={activeTab}
          onChange={setActiveTab}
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
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الحفظ">
              {messageOf(updatePerson.error)}
            </Callout>
          )}
          {saveDisbursement.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم تعديل قناة الصرف">
              {messageOf(saveDisbursement.error)}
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
                        <Input value={form.name_ar} onChange={(e) => set('name_ar', e.target.value)} />
                      </Field>
                      <Field label="الاسم الكامل (بالإنجليزية)">
                        <Input value={form.name_en} onChange={(e) => set('name_en', e.target.value)} dir="ltr" className="text-left" />
                      </Field>

                      <SensitiveField label="الرقم الوطني" value={loaded.national_id}>
                        {(current) => (
                          <Input numeric maxLength={10} value={current} onChange={(e) => set('national_id', e.target.value)} />
                        )}
                      </SensitiveField>

                      <SensitiveField label="رقم الجواز / الإقامة" value={loaded.passport_no}>
                        {(current) => (
                          <Input value={current} onChange={(e) => set('passport_no', e.target.value)} dir="ltr" className="text-left" />
                        )}
                      </SensitiveField>

                      <SensitiveField label="تاريخ الميلاد" value={loaded.birth_date}>
                        {(current) => (
                          <Input type="date" numeric value={current} onChange={(e) => set('birth_date', e.target.value)} />
                        )}
                      </SensitiveField>

                      <div className="bg-amber-50/70 p-1.5 rounded border border-amber-200">
                        <label className="text-[10px] font-bold text-amber-900 mb-1 flex items-center justify-between">
                          <span>تاريخ التعيين (Hire Date) <span className="text-red-500">*</span></span>
                          <span className="num text-[9px] text-amber-700 font-bold">FR-MIG-2 NOT NULL</span>
                        </label>
                        <Input type="date" numeric value={form.hire_date} onChange={(e) => set('hire_date', e.target.value)} className="bg-white border-amber-300" />
                        <span className="text-[9px] text-amber-700 block mt-0.5">إلزامي لاحتساب مكافأة نهاية الخدمة — يُصحَّح ولا يُفرَّغ</span>
                      </div>

                      <Field label="الجنس">
                        <Select value={form.gender} onChange={(e) => set('gender', e.target.value)}>
                          <option value="male">ذكر</option>
                          <option value="female">أنثى</option>
                        </Select>
                      </Field>

                      <Field label="الهاتف">
                        <Input numeric value={form.phone} onChange={(e) => set('phone', e.target.value)} />
                      </Field>
                    </div>
                  </Card>

                  <Card
                    title="العقود السارية لهذا الموظف"
                    icon={<Building2 className="w-3.5 h-3.5" />}
                    refId="FR-EMP-2 / PD-33"
                    bodyClass="p-0"
                    footer={
                      <span className="flex items-center justify-between gap-2">
                        <RowCount n={contracts.data?.total_row_count ?? 0} label="عقد" />
                        <span className="text-[10px] text-slate-500">التاغات لكل عقد على حدة — لا على الشخص (PD-10)</span>
                      </span>
                    }
                  >
                    <DataTable
                      cols={contractCols}
                      rows={contractRows}
                      rowKey={(c) => c.id}
                      rowTone={(c) => (c.is_primary ? 'info' : undefined)}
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
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded">
                        <Checkbox
                          checked={form.ss_enrolled}
                          onChange={(e) => set('ss_enrolled', e.target.checked)}
                          label={<span className="text-xs font-bold text-slate-700">خاضع للضمان الاجتماعي</span>}
                        />
                      </div>
                      <Field label="رقم الضمان الاجتماعي">
                        <Input value={form.ss_number} onChange={(e) => set('ss_number', e.target.value)} dir="ltr" className="text-left" />
                      </Field>
                      <ReadOnly
                        label="راتب الاشتراك المعتمد (JOD)"
                        refId="§2.5"
                        value={
                          loaded.ss_registered_wage === undefined
                            ? null
                            : loaded.ss_registered_wage === null
                              ? <span className="text-slate-300">—</span>
                              : <Num value={loaded.ss_registered_wage} bold />
                        }
                      />
                    </div>
                    <p className="text-[10px] text-slate-500 mt-2">
                      يُقتطع <Num value={asPercent(SS_EMPLOYEE_RATE)} kind="num" dp={2} suffix="%" bold /> من الموظف
                      و<Num value={asPercent(SS_EMPLOYER_RATE)} kind="num" dp={2} suffix="%" bold /> من الشركة. راتب
                      الاشتراك حقل حسّاس يُقرأ كما أرسله الخادم ولا يُحرَّر من هذه الشاشة (PD-26).
                    </p>
                  </Card>

                  <Card title="فئة الإعفاء من البصمة" icon={<Fingerprint className="w-3.5 h-3.5 text-purple-600" />} refId="FR-EMP-11">
                    <div className="p-2.5 bg-purple-50/60 border border-purple-200 rounded space-y-2">
                      <Checkbox
                        checked={form.fingerprint_exempt}
                        onChange={(e) => set('fingerprint_exempt', e.target.checked)}
                        label={<span className="font-bold text-purple-900">اعتماد هذا الموظف ضمن فئة «معفى من البصمة»</span>}
                      />
                      <p className="text-[11px] text-purple-900/90 leading-relaxed">
                        راتب شهري ثابت، <strong>بدون احتساب عمل إضافي</strong>، <strong>بدون استحقاق بدل راحة أسبوعية</strong>،
                        وتُعتبر أي ساعات مقترحة للتوثيق والفوترة فقط.
                      </p>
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
                      <Select value={profile.channel} onChange={(e) => setChannelField('channel', e.target.value)} className="font-bold">
                        <option value="">— اختر قناة —</option>
                        {CHANNELS.map((c) => <option key={c} value={c}>{DISBURSEMENT_CHANNEL_AR[c]}</option>)}
                      </Select>
                    </Field>
                    <Field label="تاريخ سريان القناة" required hint="يُغلق الصفّ السابق في هذا التاريخ نفسه — بلا يوم مشترك وبلا فجوة">
                      <Input type="date" numeric value={profile.valid_from} onChange={(e) => setChannelField('valid_from', e.target.value)} />
                    </Field>
                  </div>

                  {profile.channel === 'bank' && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded">
                      <SensitiveField label="رقم الآيبان (IBAN)" value={disbursement.data ? disbursement.data.iban : ''}>
                        {() => (
                          <Input numeric value={profile.iban} onChange={(e) => setChannelField('iban', e.target.value)} dir="ltr" className="text-left" />
                        )}
                      </SensitiveField>
                      <Field label="رمز السويفت (SWIFT/BIC)">
                        <Input value={profile.swift} onChange={(e) => setChannelField('swift', e.target.value)} dir="ltr" className="text-left" />
                      </Field>
                      <Field label="اسم المستفيد كما لدى البنك">
                        <Input value={profile.account_name_en} onChange={(e) => setChannelField('account_name_en', e.target.value)} dir="ltr" className="text-left" />
                      </Field>
                    </div>
                  )}

                  {profile.channel === 'wallet' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2.5 bg-blue-50/50 border border-blue-200 rounded">
                      <Field label="مزود المحفظة الإلكترونية">
                        <Input value={profile.wallet_provider} onChange={(e) => setChannelField('wallet_provider', e.target.value)} />
                      </Field>
                      <SensitiveField label="رقم هاتف المحفظة" value={disbursement.data ? disbursement.data.wallet_phone : ''}>
                        {() => (
                          <Input numeric value={profile.wallet_phone} onChange={(e) => setChannelField('wallet_phone', e.target.value)} />
                        )}
                      </SensitiveField>
                    </div>
                  )}

                  {profile.channel === 'exchange_house' && (
                    <div className="p-2.5 bg-blue-50/50 border border-blue-200 rounded">
                      <Field label="شركة الصرافة" required>
                        <Input value={profile.exchange_house} onChange={(e) => setChannelField('exchange_house', e.target.value)} />
                      </Field>
                    </div>
                  )}

                  <p className="text-[10px] text-slate-500">
                    دليل البنوك يُقرأ من شاشة المراجع (A-6) في مهمة أخرى؛ يُحمل رمز البنك المسجَّل كما هو مع
                    كل حفظ حتى تُوصَل تلك الشاشة.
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
                      <RowCount n={identifierRows.length} label="معرّف" />
                      <span className="text-[10px] text-slate-500">صفّ لكل سلسلة لكل فترة — يُحرَّر مداها من شاشة E-4</span>
                    </span>
                  }
                >
                  <DataTable
                    cols={identifierCols}
                    rows={identifierRows}
                    rowKey={(r) => r.id}
                    empty={identifiers.isPending ? 'جارٍ التحميل…' : 'لا توجد معرّفات مسجَّلة لهذا الموظف'}
                  />
                </Card>
              )}

              {activeTab === 'documents' && (
                <>
                  <Card
                    title="الوثائق المرفقة"
                    icon={<Paperclip className="w-3.5 h-3.5" />}
                    refId="FR-EMP-8"
                    actions={
                      <>
                        <input
                          ref={fileRef}
                          type="file"
                          aria-label="ملف الوثيقة"
                          accept="image/*,application/pdf"
                          className="sr-only"
                          onChange={onFilePicked}
                        />
                        <Button
                          variant="secondary"
                          icon={<Upload className="w-3 h-3" />}
                          onClick={() => fileRef.current?.click()}
                          disabled={uploadDocument.isPending}
                        >
                          إضافة وثيقة
                        </Button>
                      </>
                    }
                    bodyClass="p-0"
                    footer={<RowCount n={documentRows.length} label="وثيقة" />}
                  >
                    <DataTable
                      cols={documentCols}
                      rows={documentRows}
                      rowKey={(d) => d.id}
                      empty={documents.isPending ? 'جارٍ التحميل…' : 'لا توجد وثائق مرفوعة لهذا الموظف'}
                    />
                  </Card>

                  {uploadDocument.isError && (
                    <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُرفع الوثيقة">
                      {messageOf(uploadDocument.error)}
                    </Callout>
                  )}

                  <Card title="التاغات الموجهة لقواعد الرواتب" icon={<Tag className="w-3.5 h-3.5" />} refId="PD-10 / §4.1">
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      التاغات تخص <strong>العقد</strong> لا الشخص (PD-10، الاجتماع الثالث §5.4): رجل يحمل عقدين
                      قد يكون «وردية ليلية» على أحدهما فقط، وقاعدة تسعّر العلاوة تستهدف العقد. تظهر تاغات كل
                      عقد على صفّه في قسم «البيانات الأساسية».
                    </p>
                    <div className="mt-2">
                      <Field label="ملاحظات إدارية">
                        <Textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
                      </Field>
                    </div>
                  </Card>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </Page>
  )
}
