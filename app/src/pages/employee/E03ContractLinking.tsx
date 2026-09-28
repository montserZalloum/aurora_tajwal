import { useCallback, useEffect, useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useSearchParams } from 'react-router-dom'
import {
  GitMerge, PlusCircle, Star, Ban, Edit3, ShieldCheck, DollarSign,
  CalendarRange, Info, AlertTriangle, CheckCircle2, Layers,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { YearStepper } from '../../ui/MonthPicker'
import { currentPeriod, periodParts } from '../../lib/business-date'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SearchSelect, type SearchSelectOption } from '../../ui/SearchSelect'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import { PAY_RATE_KINDS, type PayRateKind } from '@tajwal/contracts'
import {
  PAY_RATE_KIND_AR,
  useAmendContract, useCloseContract, useContracts, useCreateContract, usePerson,
  useReasonCodes, useSetPrimaryContract,
  type ContractAmendResult, type ContractWarning, type EmploymentContractRow,
} from '../../api/identity'
import { useAllDepartments, useSites } from '../../api/org'
import { useJobTitles } from '../../api/lookups'
import { useTags } from '../../api/tags'
import { fieldErrorFor, messageOf } from '../../lib/api-errors'
import { dayAfter, todayIso } from '../../lib/iso-date'
import type { ScreenDef } from '../../nav/screens'
import {
  LUMP_SUM_DEFAULT_RATE_KIND, monthRange, overlapIndicatorFor, overtimeAllowedFor,
  payRateKindFor, payRateKindIsLocked, toAmendChanges, toCreateBody, type AddForm,
} from './E03/logic'
import { usePage } from '../../api/query-plumbing'

/**
 * E-3 «ربط وإدارة العقود المتعددة» — the reference implementation for FR-EMP-2, wired
 * to `GET /persons/{id}/contracts?as_of=` and the three dated verbs (spec §5).
 *
 * Many concurrent contracts per person is the NORMAL case, and three things this screen
 * does must never be conflated:
 *
 *   **The 409 is a REFUSAL and renders INLINE ON THE DATES.** Only a same
 *   (site, department, title) overlap is refused, by `employment_contract_no_same_post_overlap`,
 *   and the dates are what is wrong — a form-wide «تعذّر الحفظ» leaves the reviewer to
 *   work out which of eleven inputs the server meant, and the answer is never the rate.
 *
 *   **`warnings[]` is an ADVISORY and does not block the save.** عتويل holds two
 *   contracts at one site with different titles (A2) and زيد a شهري and a يوميات at two
 *   departments (A3). A browser that refuses those has re-implemented a rule the schema
 *   deliberately does not have, and both cases become unsaveable through this screen.
 *
 *   **The amber strip and the row's «عقد متداخل» badge are ONE fact with two lifetimes.**
 *   The strip is the server's answer to THIS save and is gone on the next reload; the
 *   badge comes off `overlaps[]` on every row the read returns, so the man who opens the
 *   file a month later is told the same thing the man who saved it was. The badge is
 *   never computed from `warnings` and never latched in state — a state copy would
 *   survive exactly as long as the strip did and be wrong about every row the operator
 *   did not just write.
 *
 *   **An amendment is a CLOSE PLUS A SUCCESSOR** out of one transaction, and the two
 *   rows share ZERO days. `effective_from` is the FIRST DAY AT THE NEW VALUE, so the
 *   form derives it from the memo date as memo + 1 and SAYS SO: DD-9's shipped default
 *   pays the memo day at the old rate, and a derived date with no explanation is a
 *   number the operator will «correct» back to the memo day (A8).
 *
 * There is deliberately no `PUT /contracts/{id}`. A rate change is `amend`; a deviation
 * from a contract's rate is an `override` with a reason and an approver. The absence of
 * the verb is the refusal (A9, س59).
 */

const ATT_TYPES = ['شهري', 'شفتات', 'يوميات', 'مقطوع'] as const

const ATT_TONE: Record<string, 'blue' | 'purple' | 'amber' | 'emerald' | 'slate'> = {
  'شهري': 'blue', 'شفتات': 'purple', 'يوميات': 'amber', 'مقطوع': 'emerald',
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const ADD_DATE_ERROR_ID = 'e3-add-effective-from-error'
const ADD_DATE_TO_ERROR_ID = 'e3-add-effective-to-error'
const AMEND_DATE_ERROR_ID = 'e3-amend-effective-from-error'
const AMEND_REASON_ERROR_ID = 'e3-amend-reason-error'

const emptyAddForm = (): AddForm => ({
  site_id: '', department_id: '', job_title_id: '', attendance_type: 'يوميات',
  pay_rate: '', pay_rate_kind: LUMP_SUM_DEFAULT_RATE_KIND, effective_from: '', effective_to: '',
  overtime_eligible: true, is_primary: false,
})

type AmendForm = {
  contract: EmploymentContractRow
  memo_date: string
  effective_from: string
  pay_rate: string
  reason: string
}

type CloseForm = {
  contract: EmploymentContractRow
  effective_to: string
  reason_code_id: string
  note: string
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search] = useSearchParams()
  // The timeline's year opens on the business clock's year and steps freely either way.
  const [year, setYear] = useState(() => periodParts(currentPeriod()).year)
  const personId = search.get('person') ?? search.get('id') ?? undefined

  const [asOf, setAsOf] = useState(() => todayIso())
  const { page, limit, setPage, resetPage } = usePage()

  const person = usePerson(personId)
  const contracts = useContracts(personId, asOf, { page, limit })
  const reasonCodes = useReasonCodes()
  const sites = useSites()
  const departments = useAllDepartments({ asOf })
  const jobTitles = useJobTitles()
  const tags = useTags()

  const createContract = useCreateContract(personId)
  const amendContract = useAmendContract(personId)
  const closeContract = useCloseContract(personId)
  const setPrimary = useSetPrimaryContract(personId)

  const [addForm, setAddForm] = useState<AddForm | null>(null)
  const [amendForm, setAmendForm] = useState<AmendForm | null>(null)
  const [closeForm, setCloseForm] = useState<CloseForm | null>(null)
  const [reasonMissing, setReasonMissing] = useState(false)

  /** The server's own advisory, kept on screen after the modal closes — it names the
   *  OTHER contract, which is the reviewer's next question. */
  const [warnings, setWarnings] = useState<ContractWarning[]>([])
  const [amendResult, setAmendResult] = useState<ContractAmendResult | null>(null)

  const rows = contracts.data?.rows ?? []
  const totalRowCount = contracts.data?.total_row_count ?? 0
  const contractLabel = (contract: EmploymentContractRow | undefined) => contract
    ? [
        contract.person_name_ar ?? person.data?.name_ar,
        contract.job_title_ar,
        contract.site_name_ar,
        contract.department_name_ar,
        fmtDate(contract.effective_from),
      ].filter(Boolean).join(' · ') || 'عقد عمل'
    : 'عقد عمل'
  const siteOptions = useMemo<SearchSelectOption[]>(
    () => (sites.data?.rows ?? []).map((site) => ({ value: site.id, label: site.name_ar, hint: site.code })),
    [sites.data],
  )
  const departmentOptions = useMemo<SearchSelectOption[]>(
    () => (departments.data?.rows ?? [])
      .filter((department) => !addForm?.site_id || department.site_id === addForm.site_id)
      .map((department) => ({ value: department.id, label: department.name_ar, hint: department.code })),
    [addForm, departments.data],
  )
  const jobTitleOptions = useMemo<SearchSelectOption[]>(
    () => (jobTitles.data?.rows ?? []).map((jobTitle) => ({ value: jobTitle.id, label: jobTitle.name_ar, hint: jobTitle.code })),
    [jobTitles.data],
  )
  const tagNames = useMemo(
    () => new Map((tags.data?.rows ?? []).map((tag) => [tag.code, tag.name_ar])),
    [tags.data],
  )

  const openAdd = useCallback(() => {
    createContract.reset()
    setWarnings([])
    setAddForm(emptyAddForm())
  }, [createContract])

  // DS-55 — the key hints printed on the buttons are live, not decoration.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        openAdd()
      } else if (e.key === 'Escape') {
        setAddForm(null)
        setAmendForm(null)
        setCloseForm(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openAdd])

  function openAmend(contract: EmploymentContractRow) {
    amendContract.reset()
    setReasonMissing(false)
    setAmendResult(null)
    setAmendForm({
      contract,
      memo_date: '',
      effective_from: '',
      pay_rate: '',
      reason: '',
    })
  }

  function openClose(contract: EmploymentContractRow) {
    closeContract.reset()
    setCloseForm({ contract, effective_to: '', reason_code_id: '', note: '' })
  }

  function submitAdd() {
    if (!addForm) return
    createContract.mutate(
      toCreateBody(addForm),
      {
        onSuccess: (result) => {
          setWarnings(result.warnings ?? [])
          setAddForm(null)
        },
      },
    )
  }

  function submitAmend() {
    if (!amendForm) return
    // PD-44: the server answers `ReasonRequired` either way, but a form that ships the
    // request has walked the operator through a decision the system was never going to
    // accept — and this form is the only place the reason can still be typed without
    // starting over.
    if (!amendForm.reason.trim()) {
      setReasonMissing(true)
      return
    }
    setReasonMissing(false)
    amendContract.mutate(
      {
        contractId: amendForm.contract.id,
        effective_from: amendForm.effective_from,
        changes: toAmendChanges(amendForm),
        reason: amendForm.reason.trim(),
      },
      {
        onSuccess: (result) => {
          setAmendResult(result)
          setWarnings(result.warnings ?? [])
          setAmendForm(null)
        },
      },
    )
  }

  function submitClose() {
    if (!closeForm) return
    closeContract.mutate(
      {
        contractId: closeForm.contract.id,
        effective_to: closeForm.effective_to,
        reason_code_id: closeForm.reason_code_id,
        note: closeForm.note.trim() || null,
      },
      { onSuccess: () => setCloseForm(null) },
    )
  }

  const addOverlap = createContract.isError ? createContract.error : null
  const addDateInvalid = !!addOverlap
  // The unit the body will actually carry — derived for the three ruled types, the
  // operator's own choice for مقطوع. The label reads from the SAME function the request
  // builder uses, so «أجر لكل يوم» can never disagree with `pay_rate_kind`.
  const addRateKind = addForm
    ? payRateKindFor(addForm.attendance_type, addForm.pay_rate_kind)
    : LUMP_SUM_DEFAULT_RATE_KIND
  const overlappingContractId =
    typeof addOverlap?.details?.overlapping_contract_id === 'string'
      ? addOverlap.details.overlapping_contract_id
      : undefined

  const amendDateError = fieldErrorFor(amendContract.error, 'effective_from')

  const primaryContract = rows.find((c) => c.is_primary)
  const activeCount = contracts.data?.totals?.active_count ?? 0

  const contractCols: Col<EmploymentContractRow>[] = [
    {
      key: 'primary', header: 'الأساسي', align: 'center', width: '54px',
      render: (c) => (
        <button
          data-testid={TESTIDS.e3.primary}
          data-row-key={c.id}
          type="button"
          aria-pressed={c.is_primary}
          aria-label={c.is_primary ? 'العقد الأساسي الحالي' : 'تعيين هذا العقد كعقد أساسي'}
          onClick={() => setPrimary.mutate({ contractId: c.id })}
          className={cn('transition', c.is_primary ? 'text-amber-500' : 'text-slate-300 hover:text-amber-500')}
        >
          <Star className={cn('w-4 h-4', c.is_primary && 'fill-amber-400')} />
        </button>
      ),
    },
    {
      key: 'id', header: 'العقد', width: '180px',
      render: (c) => {
        // Derived from the row the SERVER just sent, not from `warnings` — which is why
        // it is still here after a reload, and why it is computed per render rather than
        // latched in state.
        const overlap = overlapIndicatorFor(c)
        return (
        <div>
          <div className="flex items-center gap-1.5">
            <span className={cn('font-bold', c.is_primary ? 'text-blue-700' : 'text-slate-700')}>{contractLabel(c)}</span>
            {c.status !== 'active' && <Badge tone="slate">{c.status === 'ended' ? 'منتهٍ' : 'معلّق'}</Badge>}
            {overlap && (
              <span title={overlap.detail} aria-label={`${overlap.label} — ${overlap.detail}`}>
                <Badge tone="amber">
                  <Layers className="w-2.5 h-2.5" />
                  <span>{overlap.label}</span>
                  {overlap.count > 1 && <Num value={overlap.count} kind="int" />}
                </Badge>
              </span>
            )}
          </div>
          {c.supersedes_contract_id && (
            <div className="text-[10px] text-slate-400">يلي {contractLabel(rows.find((candidate) => candidate.id === c.supersedes_contract_id))}</div>
          )}
        </div>
        )
      },
    },
    {
      key: 'att', header: 'نوع الدوام', align: 'center', width: '90px',
      render: (c) => <Badge tone={ATT_TONE[c.attendance_type] ?? 'slate'}>{c.attendance_type}</Badge>,
    },
    {
      key: 'rate', header: 'ريت أجر الموظف', sub: 'Pay Rate', align: 'end', width: '120px',
      render: (c) => (
        <div>
          {c.pay_rate === undefined
            ? <span className="text-slate-300">—</span>
            : <Num value={c.pay_rate} bold />}
          <div className="text-[10px] text-slate-400">أجر لكل {PAY_RATE_KIND_AR[c.pay_rate_kind] ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'bill', header: 'ريت الفوترة', sub: 'Billing', align: 'end', width: '120px',
      render: (c) => (
        c.billing_rate === undefined || c.billing_rate === null
          ? <span className="text-slate-300">—</span>
          : <Num value={c.billing_rate} tone="good" bold />
      ),
    },
    {
      key: 'range', header: 'فترة السريان', align: 'center', width: '140px',
      render: (c) => (
        <div>
          <Code className="font-bold text-slate-800">{fmtDate(c.effective_from)}</Code>
          <div className="text-[10px] text-slate-400">
            {c.effective_to ? <>إلى <Code>{fmtDate(c.effective_to)}</Code></> : 'مستمر — بلا نهاية'}
          </div>
        </div>
      ),
    },
    {
      key: 'ot', header: 'العمل الإضافي', align: 'center', width: '100px',
      render: (c) => <Badge tone={c.overtime_eligible ? 'emerald' : 'slate'}>{c.overtime_eligible ? 'مفعّل' : 'غير خاضع'}</Badge>,
    },
    {
      key: 'tags', header: 'تاغات العقد',
      render: (c) => (
        <span className="flex flex-wrap items-center gap-1">
          {c.tags.length === 0 && <span className="text-slate-300">—</span>}
          {c.tags.map((t) => (
            <Badge key={t} tone="slate">
              <span>{tagNames.get(t) ?? '—'}</span> <Code className="text-[9px] text-slate-400">{t}</Code>
            </Badge>
          ))}
        </span>
      ),
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '80px',
      render: (c) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton data-testid={TESTIDS.e3.amend} data-row-key={c.id} icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openAmend(c)} aria-label="تعديل العقد بتاريخ سريان" title="تعديل العقد بتاريخ سريان" />
          <IconButton data-testid={TESTIDS.e3.close} data-row-key={c.id} icon={<Ban className="w-3.5 h-3.5" />} onClick={() => openClose(c)} aria-label="إنهاء العقد بتاريخ" title="إنهاء العقد بتاريخ" disabled={c.status !== 'active'} />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<GitMerge className="w-4 h-4" />}
      actions={
        <Button data-testid={TESTIDS.e3.addContract} variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} shortcut="Ctrl+N" onClick={openAdd}>
          إضافة عقد جديد
        </Button>
      }
      toolbar={
        <>
          <Control label="كما في تاريخ">
            <input
              data-testid={TESTIDS.e3.asOf}
              type="date"
              value={asOf}
              onChange={(e) => { setAsOf(e.target.value); resetPage() }}
              className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0"
            />
          </Control>
          <div className="h-6 w-px bg-slate-200 mx-1" />
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-800 text-xs">{person.data?.name_ar ?? 'ملف الموظف'}</span>
            {person.data?.master_job_number && <Code className="text-slate-500">{person.data.master_job_number}</Code>}
            <Badge tone="emerald"><Num value={activeCount} kind="int" /> عقود سارية في هذا التاريخ</Badge>
          </div>
        </>
      }
    >
      {contracts.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُحمَّل العقود">
          {messageOf(contracts.error)}
        </Callout>
      )}

      {warnings.length > 0 && (
        <Callout
          className="shrink-0"
          tone="amber"
          icon={<AlertTriangle className="w-4 h-4" />}
          title="تنبيه من الخادم — حُفظ العقد"
          right={<RefTag>FR-EMP-2</RefTag>}
        >
          <div className="space-y-1">
            {warnings.map((w, i) => (
              <div key={`${w.contract_id}-${i}`} className="flex flex-wrap items-center gap-1.5">
                <span>{w.message_ar}</span>
                <span className="font-bold">{contractLabel(rows.find((candidate) => candidate.id === w.contract_id))}</span>
              </div>
            ))}
          </div>
        </Callout>
      )}

      {amendResult && (
        <Callout
          className="shrink-0"
          tone="emerald"
          icon={<CheckCircle2 className="w-4 h-4" />}
          title="اعتُمد التعديل — صفّان بتاريخين، بلا يوم مشترك"
          right={<RefTag>FR-EMP-6 / DD-9</RefTag>}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <div className="border border-emerald-200 rounded p-2 bg-white/60">
              <div className="micro">العقد المُغلق</div>
              <div className="font-bold">{contractLabel(amendResult.closed)}</div>
              <div className="text-[11px]">
                بالقيمة{' '}
                {amendResult.closed.pay_rate === undefined
                  ? <span className="text-slate-300">—</span>
                  : <Num value={amendResult.closed.pay_rate} bold />}{' '}
                حتى <Code>{amendResult.closed.effective_to ? fmtDate(amendResult.closed.effective_to) : '—'}</Code>
              </div>
            </div>
            <div className="border border-emerald-200 rounded p-2 bg-white/60">
              <div className="micro">العقد الجديد</div>
              <div className="font-bold">{contractLabel(amendResult.successor)}</div>
              <div className="text-[11px]">
                بالقيمة{' '}
                {amendResult.successor.pay_rate === undefined
                  ? <span className="text-slate-300">—</span>
                  : <Num value={amendResult.successor.pay_rate} bold />}{' '}
                من <Code>{fmtDate(amendResult.successor.effective_from)}</Code>
              </div>
            </div>
          </div>
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Callout tone="amber" icon={<GitMerge className="w-4 h-4" />} title="العقود المتزامنة هي الحالة الطبيعية" right={<RefTag>FR-EMP-2 / FR-EMP-16</RefTag>}>
          يُحتسب الأجر والفوترة لكل عقد على حدة. الخادم وحده يقرر ما يُرفض: تطابق (الموقع، القسم،
          المسمى) في فترة متداخلة يُرفض بـ 409 على حقول التاريخ، وما هو أوسع من ذلك يُحفظ ويعود مع
          تنبيه كهرماني يسمّي العقد الآخر.
        </Callout>
        <Callout tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="حتمية العقد الأساسي" right={<RefTag>PRD-INV-20 / BR-9c</RefTag>}>
          تُقتطع اشتراكات الضمان الاجتماعي وأقساط السلف من العقد الأساسي المحدد بنجمة
          ({contractLabel(primaryContract)}) حصراً، ويمنع النظام تكرار الخصم على أي عقد ثانوي.
        </Callout>
        <Callout tone="slate" icon={<DollarSign className="w-4 h-4" />} title="التسعير المزدوج" right={<RefTag>BR-15 / FR-BIL-1</RefTag>}>
          تُحسب الرواتب وفق ريت العامل الداخلي، وتصدر الفواتير وفق ريت الفوترة المعتمد لكل عقد —
          وكلاهما نصّ عشري كما أرسله الخادم، بلا أي تقريب في المتصفح (INV-5).
        </Callout>
      </div>

      <Card
        className="shrink-0"
        title="قائمة العقود المرتبطة بالموظف"
        icon={<GitMerge className="w-3.5 h-3.5" />}
        refId="PRD-INV-9"
        bodyClass="p-0"
        footer={
          <span className="flex items-center justify-between gap-2">
            <RowCount n={totalRowCount} label="عقد" />
            <span className="flex items-center gap-2">
              <Pager data-testid={TESTIDS.e3.pager} page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
              <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> العقد الأساسي المعتمد للاستقطاعات المركزية
              </span>
            </span>
          </span>
        }
      >
        <DataTable rowTestId={TESTIDS.e3.row}
          cols={contractCols}
          rows={rows}
          rowKey={(c) => c.id}
          rowTone={(c) => (c.status !== 'active' ? 'muted' : c.is_primary ? 'info' : undefined)}
          totals={contracts.data?.totals}
          totalRowCount={totalRowCount}
          className="max-h-[42vh]"
          empty={contracts.isPending ? 'جارٍ التحميل…' : 'لا يوجد أي عقد ساري في هذا التاريخ'}
        />
      </Card>

      <Card className="shrink-0" title="المخطط الزمني للعقود" icon={<CalendarRange className="w-3.5 h-3.5" />} refId="§6.2" actions={<YearStepper value={year} onChange={setYear} />}>
        <div className="space-y-2">
          {/* PRD §6.0(3): the month axis stays LTR — Jan leftmost, ascending rightwards. */}
          <div dir="ltr" className="grid grid-cols-12 gap-1 text-[10px] text-center font-semibold text-slate-500 pb-1 border-b border-slate-100">
            {MONTHS_SHORT.map((m, i) => (
              <div key={m} className="num">{m} {String(i + 1).padStart(2, '0')}</div>
            ))}
          </div>
          <div className="space-y-2 pt-1">
            {rows.length === 0 && (
              <div className="text-[11px] text-slate-400 text-center py-3">لا يوجد عقد لعرضه على المحور الزمني</div>
            )}
            {rows.map((c) => {
              const [s, e] = monthRange(c.effective_from, c.effective_to, year)
              return (
                <div key={c.id} className="flex items-center gap-2">
                  <div className="w-40 text-[10px] font-bold text-slate-600 truncate">{contractLabel(c)}</div>
                  <div dir="ltr" className="flex-1 grid grid-cols-12 gap-1 h-5 bg-slate-50 rounded p-0.5 border border-slate-200">
                    <div
                      dir="rtl"
                      className={cn(
                        'text-white text-[9px] rounded flex items-center justify-center font-bold px-2 truncate',
                        c.status !== 'active' ? 'bg-slate-400' : c.is_primary ? 'bg-blue-500/90' : 'bg-amber-500/90',
                      )}
                      style={{ gridColumn: `${s} / ${e + 1}` }}
                    >
                      {c.is_primary ? 'العقد الأساسي' : 'عقد ثانوي'} — {c.attendance_type}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="text-[10px] text-slate-500 bg-slate-50 p-1.5 rounded border border-slate-200 flex items-center gap-1.5 mt-2">
            <Info className="w-3 h-3 text-slate-400 shrink-0" />
            المدى نصف مفتوح <Code>[from, to)</Code>: العقد المُغلق في تاريخ ما لا يشترك ولو بيوم واحد
            مع الإصدار التالي له المفتوح في التاريخ نفسه.
          </div>
        </div>
      </Card>

      {/* ── add a contract ─────────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.addDialog}
        open={!!addForm}
        onClose={() => setAddForm(null)}
        title="إضافة عقد عمل تشغيلي جديد"
        icon={<PlusCircle className="w-4 h-4 text-blue-400" />}
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">التداخل يقرّره الخادم — لا يُرفض شيء في المتصفح.</span>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAddForm(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.submitAdd} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAdd} disabled={createContract.isPending}>
              تثبيت العقد
            </Button>
          </>
        }
      >
        {addForm && (
          <>
            {createContract.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم حفظ العقد">
                <div className="space-y-1">
                  <div>{messageOf(createContract.error)}</div>
                  {overlappingContractId && (
                    <div className="flex items-center gap-1.5">
                      <span>العقد المتداخل:</span>
                      <span className="font-bold">{contractLabel(rows.find((candidate) => candidate.id === overlappingContractId))}</span>
                    </div>
                  )}
                </div>
              </Callout>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="الموقع" required>
                <SearchSelect data-testid={TESTIDS.e3.site} value={addForm.site_id} onChange={(site_id) => setAddForm({ ...addForm, site_id, department_id: '' })} options={siteOptions} aria-label="الموقع" emptyLabel="اختر الموقع" />
              </Field>
              <Field label="القسم">
                <SearchSelect data-testid={TESTIDS.e3.department} value={addForm.department_id} onChange={(department_id) => setAddForm({ ...addForm, department_id })} options={departmentOptions} aria-label="القسم" emptyLabel="اختر القسم" />
              </Field>
              <Field label="المسمى الوظيفي" required>
                <SearchSelect data-testid={TESTIDS.e3.jobTitle} value={addForm.job_title_id} onChange={(job_title_id) => setAddForm({ ...addForm, job_title_id })} options={jobTitleOptions} aria-label="المسمى الوظيفي" emptyLabel="اختر المسمى" />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-blue-50/50 border border-blue-200 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-blue-900 block">طرف الموظف والراتب</span>
                <Field label="نوع الدوام" required>
                  <Select
                    data-testid={TESTIDS.e3.attendanceType}
                    value={addForm.attendance_type}
                    onChange={(e) => {
                      const attendance_type = e.target.value
                      // مقطوع is never eligible, and the server refuses the pair. Clearing
                      // it HERE means the box the operator ticked visibly unticks itself
                      // instead of the save coming back 422 about a box that still looks on.
                      setAddForm({
                        ...addForm,
                        attendance_type,
                        overtime_eligible:
                          addForm.overtime_eligible && overtimeAllowedFor(attendance_type),
                      })
                    }}
                  >
                    {ATT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </Select>
                </Field>
                <Field
                  label={`ريت أجر الموظف (JOD/${PAY_RATE_KIND_AR[addRateKind] ?? '—'})`}
                  required
                  hint="نصّ عشري كما يخزّنه العمود — لا يُحوَّل إلى رقم في المتصفح"
                >
                  <Input data-testid={TESTIDS.e3.payRate} numeric value={addForm.pay_rate} onChange={(e) => setAddForm({ ...addForm, pay_rate: e.target.value })} />
                </Field>
                {/* The three the client ruled denominate themselves and the label says so.
                    مقطوع he was never asked about, so the operator states it rather than
                    the form guessing — the guess is what put `monthly` in one file and
                    `ساعة` in another. */}
                {!payRateKindIsLocked(addForm.attendance_type) && (
                  <Field label="وحدة الأجر" required hint="«مقطوع» لم يُحسم بعد — حدّدها بنفسك">
                    <Select
                      data-testid={TESTIDS.e3.payRateKind}
                      value={addForm.pay_rate_kind}
                      aria-label="وحدة الأجر"
                      onChange={(e) => setAddForm({ ...addForm, pay_rate_kind: e.target.value as PayRateKind })}
                    >
                      {PAY_RATE_KINDS.map((k) => (
                        <option key={k} value={k}>{PAY_RATE_KIND_AR[k] ?? k}</option>
                      ))}
                    </Select>
                  </Field>
                )}
              </div>
              <div className="bg-purple-50/50 border border-purple-200 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-purple-900 block">أهلية العمل الإضافي</span>
                <Checkbox
                  data-testid={TESTIDS.e3.overtimeEligible}
                  label="مؤهل للعمل الإضافي"
                  checked={addForm.overtime_eligible}
                  disabled={!overtimeAllowedFor(addForm.attendance_type)}
                  onChange={(e) => setAddForm({ ...addForm, overtime_eligible: e.target.checked })}
                />
                {!overtimeAllowedFor(addForm.attendance_type) && (
                  <div className="text-[10px] text-purple-900">
                    «{addForm.attendance_type}» مبلغ متفق عليه عن العمل لا عن الساعات، فلا عمل إضافي عليه.
                  </div>
                )}
                <div className="text-[10px] text-slate-500 pt-2 border-t border-purple-200">
                  سعر البيع للعميل لا يُدخَل من هنا: هو في العقد التجاري وقائمة الأسعار (A-1، A-4)،
                  ويراه فريق العقود والمالية.
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="ساري من تاريخ" required>
                <Input
                  data-testid={TESTIDS.e3.effectiveFrom}
                  type="date"
                  numeric
                  value={addForm.effective_from}
                  onChange={(e) => setAddForm({ ...addForm, effective_from: e.target.value })}
                  aria-invalid={addDateInvalid ? 'true' : undefined}
                  aria-describedby={addDateInvalid ? ADD_DATE_ERROR_ID : undefined}
                  className={cn(addDateInvalid && 'border-red-400 bg-red-50/60')}
                />
                {addDateInvalid && (
                  <span id={ADD_DATE_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                    {messageOf(createContract.error)}
                    {overlappingContractId ? ` — ${contractLabel(rows.find((candidate) => candidate.id === overlappingContractId))}` : ''}
                  </span>
                )}
              </Field>
              <Field label="ساري إلى تاريخ (اختياري)">
                <Input
                  data-testid={TESTIDS.e3.effectiveTo}
                  type="date"
                  numeric
                  value={addForm.effective_to}
                  onChange={(e) => setAddForm({ ...addForm, effective_to: e.target.value })}
                  aria-invalid={addDateInvalid ? 'true' : undefined}
                  aria-describedby={addDateInvalid ? ADD_DATE_TO_ERROR_ID : undefined}
                  className={cn(addDateInvalid && 'border-red-400 bg-red-50/60')}
                />
                {addDateInvalid && (
                  <span id={ADD_DATE_TO_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                    الفترة هي ما رفضه الخادم — عدّل التواريخ أو القسم أو المسمى.
                  </span>
                )}
              </Field>
              <div className="flex items-center pt-4">
                <Checkbox
                  data-testid={TESTIDS.e3.isPrimary}
                  label={<span className="flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" /> تعيين كعقد أساسي</span>}
                  checked={addForm.is_primary}
                  onChange={(e) => setAddForm({ ...addForm, is_primary: e.target.checked })}
                />
              </div>
            </div>
          </>
        )}
      </Modal>

      {/* ── amend: close plus successor ────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.amendDialog}
        open={!!amendForm}
        onClose={() => setAmendForm(null)}
        title={amendForm ? `تعديل العقد: ${contractLabel(amendForm.contract)}` : 'تعديل العقد'}
        icon={<Edit3 className="w-4 h-4 text-blue-400" />}
        refId="FR-EMP-6 / DD-9"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAmendForm(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.submitAmend} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAmend} disabled={amendContract.isPending}>
              اعتماد التعديل
            </Button>
          </>
        }
      >
        {amendForm && (
          <>
            <Callout tone="blue" icon={<Info className="w-4 h-4" />} title="التعديل إغلاق وخلَف، لا تحرير في مكانه">
              يُدفع يوم المذكرة بالأجر القديم، فيبدأ سريان القيمة الجديدة في اليوم التالي للمذكرة
              (DD-9). يُغلق العقد الحالي في ذلك التاريخ ويُفتح خلَفه فيه، فلا يشتركان بيوم واحد.
            </Callout>

            {amendContract.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم التعديل">
                {messageOf(amendContract.error)}
              </Callout>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="تاريخ المذكرة" hint="التاريخ المكتوب على المذكرة — لا تاريخ السريان">
                <Input
                  data-testid={TESTIDS.e3.amendMemoDate}
                  type="date"
                  numeric
                  value={amendForm.memo_date}
                  onChange={(e) =>
                    setAmendForm({
                      ...amendForm,
                      memo_date: e.target.value,
                      effective_from: dayAfter(e.target.value),
                    })
                  }
                />
              </Field>
              <Field label="أول يوم بالقيمة الجديدة (تاريخ السريان)" required>
                <Input
                  data-testid={TESTIDS.e3.amendEffectiveFrom}
                  type="date"
                  numeric
                  value={amendForm.effective_from}
                  onChange={(e) => setAmendForm({ ...amendForm, effective_from: e.target.value })}
                  aria-invalid={amendDateError ? 'true' : undefined}
                  aria-describedby={amendDateError ? AMEND_DATE_ERROR_ID : undefined}
                  className={cn(amendDateError && 'border-red-400 bg-red-50/60')}
                />
                {amendDateError && (
                  <span id={AMEND_DATE_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                    {amendDateError.message_ar ?? amendDateError.message_en ?? ''}
                  </span>
                )}
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="ريت أجر الموظف الجديد" hint="اتركه فارغاً إذا لم يتغيّر">
                <Input data-testid={TESTIDS.e3.amendPayRate} numeric value={amendForm.pay_rate} onChange={(e) => setAmendForm({ ...amendForm, pay_rate: e.target.value })} />
              </Field>
              <Callout tone="slate" icon={<Info className="w-4 h-4" />} title="سعر البيع ليس من هنا">
                ريت الفوترة للعميل يُدار من العقد التجاري وقائمة الأسعار (A-1، A-4)، ولا يُعدَّل من ملف
                الموظف. التعديل هنا لا يمسّه.
              </Callout>
            </div>

            <Field label="السبب" required hint="التعديل إجراء حسّاس يُسجَّل في محضر التدقيق (spec §7)">
              <Textarea
                data-testid={TESTIDS.e3.amendReason}
                value={amendForm.reason}
                onChange={(e) => {
                  setAmendForm({ ...amendForm, reason: e.target.value })
                  if (e.target.value.trim()) setReasonMissing(false)
                }}
                aria-invalid={reasonMissing ? 'true' : undefined}
                aria-describedby={reasonMissing ? AMEND_REASON_ERROR_ID : undefined}
                className={cn(reasonMissing && 'border-red-400 bg-red-50/60')}
              />
              {reasonMissing && (
                <span id={AMEND_REASON_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                  السبب إلزامي — «لماذا تغيّر أجر هذا الرجل في نيسان؟» سؤال يُسأل بعد سنة.
                </span>
              )}
            </Field>
          </>
        )}
      </Modal>

      {/* ── close a contract ───────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.closeDialog}
        open={!!closeForm}
        onClose={() => setCloseForm(null)}
        title={closeForm ? `إنهاء العقد: ${contractLabel(closeForm.contract)}` : 'إنهاء العقد'}
        icon={<Ban className="w-4 h-4 text-red-400" />}
        refId="PD-39 / INV-10"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setCloseForm(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.confirmClose} variant="danger" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitClose} disabled={closeContract.isPending}>
              تأكيد الإنهاء
            </Button>
          </>
        }
      >
        {closeForm && (
          <>
            <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="الإنهاء صفّ بتاريخ، لا حذف">
              تاريخ الإغلاق هو <strong>أول يوم لا يكون فيه العقد سارياً</strong> (PD-39): «انتهى مع
              تموز» تعني <Code>2026-07-01</Code> لا <Code>2026-06-30</Code>. لا حذف نهائي في النظام
              (INV-10) — يبقى الصفّ بتاريخه.
            </Callout>

            {closeContract.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الإنهاء">
                {messageOf(closeContract.error)}
              </Callout>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="تاريخ الإغلاق (أول يوم غير ساري)" required>
                <Input data-testid={TESTIDS.e3.closeDate} type="date" numeric value={closeForm.effective_to} onChange={(e) => setCloseForm({ ...closeForm, effective_to: e.target.value })} />
              </Field>
              <Field label="السبب" required hint="رمز من دليل الأسباب — لا نصّ حر، حتى تبقى الأسباب قابلة للعدّ">
                <Select data-testid={TESTIDS.e3.closeReason} value={closeForm.reason_code_id} onChange={(e) => setCloseForm({ ...closeForm, reason_code_id: e.target.value })}>
                  <option value="">— اختر سبباً —</option>
                  {(reasonCodes.data?.rows ?? []).map((r) => (
                    <option key={r.id} value={r.id}>{r.name_ar} — {r.code}</option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field label="ملاحظة">
              <Textarea data-testid={TESTIDS.e3.closeNote} value={closeForm.note} onChange={(e) => setCloseForm({ ...closeForm, note: e.target.value })} />
            </Field>
          </>
        )}
      </Modal>
    </Page>
  )
}
