import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  GitMerge, PlusCircle, Star, Ban, Edit3, ShieldCheck, DollarSign,
  CalendarRange, Info, AlertTriangle, CheckCircle2,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import {
  PAY_RATE_KIND_AR,
  useAmendContract, useCloseContract, useContracts, useCreateContract, usePerson,
  useReasonCodes, useSetPrimaryContract,
  type ContractAmendResult, type ContractWarning, type EmploymentContractRow,
} from '../../api/identity'
import { fieldErrorFor, messageOf } from '../../lib/api-errors'
import { dayAfter, todayIso } from '../../lib/iso-date'
import type { ScreenDef } from '../../nav/screens'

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

/** `pay_rate_kind` follows the attendance type: a يوميات contract is priced per day. */
const RATE_KIND_OF: Record<string, 'monthly' | 'daily' | 'hourly'> = {
  'شهري': 'monthly', 'يوميات': 'daily', 'شفتات': 'hourly', 'مقطوع': 'monthly',
}

const YEAR = 2026
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Clip a contract's `[from, to)` to the 2026 month axis; open-ended runs to year end. */
function monthRange(from: string, to: string | null): [number, number] {
  const start = from.slice(0, 4) < String(YEAR) ? 1 : from.slice(0, 4) > String(YEAR) ? 12 : Number(from.slice(5, 7))
  let end = 12
  if (to) {
    end = to.slice(0, 4) < String(YEAR) ? 1 : to.slice(0, 4) > String(YEAR) ? 12 : Number(to.slice(5, 7))
  }
  return [Math.min(Math.max(start, 1), 12), Math.min(Math.max(end, 1), 12)]
}

const ADD_DATE_ERROR_ID = 'e3-add-effective-from-error'
const ADD_DATE_TO_ERROR_ID = 'e3-add-effective-to-error'
const AMEND_DATE_ERROR_ID = 'e3-amend-effective-from-error'
const AMEND_REASON_ERROR_ID = 'e3-amend-reason-error'

type AddForm = {
  site_id: string
  department_id: string
  job_title_id: string
  attendance_type: string
  pay_rate: string
  billing_rate: string
  effective_from: string
  effective_to: string
  overtime_eligible: boolean
  is_primary: boolean
}

const emptyAddForm = (): AddForm => ({
  site_id: '', department_id: '', job_title_id: '', attendance_type: 'يوميات',
  pay_rate: '', billing_rate: '', effective_from: '', effective_to: '',
  overtime_eligible: true, is_primary: false,
})

type AmendForm = {
  contract: EmploymentContractRow
  memo_date: string
  effective_from: string
  pay_rate: string
  billing_rate: string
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
  const personId = search.get('person') ?? search.get('id') ?? undefined

  const [asOf, setAsOf] = useState(() => todayIso())

  const person = usePerson(personId)
  const contracts = useContracts(personId, asOf)
  const reasonCodes = useReasonCodes()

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
      billing_rate: '',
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
      {
        site_id: addForm.site_id,
        department_id: addForm.department_id || null,
        work_package_id: null,
        job_title_id: addForm.job_title_id,
        grade_id: null,
        contract_type_id: null,
        attendance_type: addForm.attendance_type as 'شهري',
        effective_from: addForm.effective_from,
        effective_to: addForm.effective_to || null,
        pay_rate_kind: RATE_KIND_OF[addForm.attendance_type] ?? 'hourly',
        pay_rate: addForm.pay_rate,
        billing_title_id: null,
        billing_rate: addForm.billing_rate || null,
        overtime_eligible: addForm.overtime_eligible,
        is_primary: addForm.is_primary,
        pay_model_override_id: null,
        device_work_code: null,
      },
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
    const changes: Record<string, unknown> = {}
    if (amendForm.pay_rate.trim()) changes.pay_rate = amendForm.pay_rate.trim()
    if (amendForm.billing_rate.trim()) changes.billing_rate = amendForm.billing_rate.trim()
    amendContract.mutate(
      {
        contractId: amendForm.contract.id,
        effective_from: amendForm.effective_from,
        changes,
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
  const overlappingContractId =
    typeof addOverlap?.details?.overlapping_contract_id === 'string'
      ? addOverlap.details.overlapping_contract_id
      : undefined

  const amendDateError = fieldErrorFor(amendContract.error, 'effective_from')

  const primaryContract = rows.find((c) => c.is_primary)
  const activeCount = rows.filter((c) => c.status === 'active').length

  const contractCols: Col<EmploymentContractRow>[] = [
    {
      key: 'primary', header: 'الأساسي', align: 'center', width: '54px',
      render: (c) => (
        <button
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
      key: 'id', header: 'رقم العقد', width: '180px',
      render: (c) => (
        <div>
          <div className="flex items-center gap-1.5">
            <Code className={cn('font-bold', c.is_primary ? 'text-blue-700' : 'text-slate-700')}>{c.id}</Code>
            {c.status !== 'active' && <Badge tone="slate">{c.status === 'ended' ? 'منتهٍ' : 'معلّق'}</Badge>}
          </div>
          {c.supersedes_contract_id && (
            <div className="text-[10px] text-slate-400">خلف لـ <Code>{c.supersedes_contract_id}</Code></div>
          )}
        </div>
      ),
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
          <div className="text-[10px] text-slate-400">أجر لكل {PAY_RATE_KIND_AR[c.pay_rate_kind] ?? c.pay_rate_kind}</div>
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
          {c.tags.map((t) => <Badge key={t} tone="slate">{t}</Badge>)}
        </span>
      ),
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '80px',
      render: (c) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openAmend(c)} aria-label="تعديل العقد بتاريخ سريان" title="تعديل العقد بتاريخ سريان" />
          <IconButton icon={<Ban className="w-3.5 h-3.5" />} onClick={() => openClose(c)} aria-label="إنهاء العقد بتاريخ" title="إنهاء العقد بتاريخ" disabled={c.status !== 'active'} />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<GitMerge className="w-4 h-4" />}
      actions={
        <Button variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} shortcut="Ctrl+N" onClick={openAdd}>
          إضافة عقد جديد
        </Button>
      }
      toolbar={
        <>
          <Control label="كما في تاريخ">
            <input
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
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
                <Code className="font-bold">{w.contract_id}</Code>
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
              <div className="font-bold"><Code>{amendResult.closed.id}</Code></div>
              <div className="text-[11px]">
                بالقيمة{' '}
                {amendResult.closed.pay_rate === undefined
                  ? <span className="text-slate-300">—</span>
                  : <Num value={amendResult.closed.pay_rate} bold />}{' '}
                حتى <Code>{amendResult.closed.effective_to ? fmtDate(amendResult.closed.effective_to) : '—'}</Code>
              </div>
            </div>
            <div className="border border-emerald-200 rounded p-2 bg-white/60">
              <div className="micro">العقد الخلف</div>
              <div className="font-bold"><Code>{amendResult.successor.id}</Code></div>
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
          (<Code>{primaryContract?.id ?? '—'}</Code>) حصراً، ويمنع النظام تكرار الخصم على أي عقد ثانوي.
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
            <span className="text-[10px] text-slate-500 flex items-center gap-1">
              <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> العقد الأساسي المعتمد للاستقطاعات المركزية
            </span>
          </span>
        }
      >
        <DataTable
          cols={contractCols}
          rows={rows}
          rowKey={(c) => c.id}
          rowTone={(c) => (c.status !== 'active' ? 'muted' : c.is_primary ? 'info' : undefined)}
          className="max-h-[42vh]"
          empty={contracts.isPending ? 'جارٍ التحميل…' : 'لا يوجد أي عقد ساري في هذا التاريخ'}
        />
      </Card>

      <Card className="shrink-0" title={<>المخطط الزمني للعقود (<Code>{YEAR}</Code>)</>} icon={<CalendarRange className="w-3.5 h-3.5" />} refId="§6.2">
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
              const [s, e] = monthRange(c.effective_from, c.effective_to)
              return (
                <div key={c.id} className="flex items-center gap-2">
                  <div className="w-40 text-[10px] font-bold text-slate-600 truncate"><Code>{c.id}</Code></div>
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
            مع خلفه المفتوح في التاريخ نفسه.
          </div>
        </div>
      </Card>

      {/* ── add a contract ─────────────────────────────────────────────── */}
      <Modal
        open={!!addForm}
        onClose={() => setAddForm(null)}
        title="إضافة عقد عمل تشغيلي جديد"
        icon={<PlusCircle className="w-4 h-4 text-blue-400" />}
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">التداخل يقرّره الخادم — لا يُرفض شيء في المتصفح.</span>
            <Button variant="secondary" onClick={() => setAddForm(null)}>إلغاء</Button>
            <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAdd} disabled={createContract.isPending}>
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
                      <Code className="font-bold">{overlappingContractId}</Code>
                    </div>
                  )}
                </div>
              </Callout>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="الموقع (معرّف الموقع)" required hint="معرّف الموقع كما يرسله الخادم — يصل منتقي الدليل مع شاشة A-2">
                <Input value={addForm.site_id} onChange={(e) => setAddForm({ ...addForm, site_id: e.target.value })} dir="ltr" className="text-left" />
              </Field>
              <Field label="القسم (معرّف القسم)">
                <Input value={addForm.department_id} onChange={(e) => setAddForm({ ...addForm, department_id: e.target.value })} dir="ltr" className="text-left" />
              </Field>
              <Field label="المسمى الوظيفي (المعرّف)" required>
                <Input value={addForm.job_title_id} onChange={(e) => setAddForm({ ...addForm, job_title_id: e.target.value })} dir="ltr" className="text-left" />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-blue-50/50 border border-blue-200 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-blue-900 block">طرف الموظف والراتب</span>
                <Field label="نوع الدوام" required>
                  <Select value={addForm.attendance_type} onChange={(e) => setAddForm({ ...addForm, attendance_type: e.target.value })}>
                    {ATT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </Select>
                </Field>
                <Field
                  label={`ريت أجر الموظف (JOD/${PAY_RATE_KIND_AR[RATE_KIND_OF[addForm.attendance_type] ?? 'hourly']})`}
                  required
                  hint="نصّ عشري كما يخزّنه العمود — لا يُحوَّل إلى رقم في المتصفح"
                >
                  <Input numeric value={addForm.pay_rate} onChange={(e) => setAddForm({ ...addForm, pay_rate: e.target.value })} />
                </Field>
              </div>
              <div className="bg-purple-50/50 border border-purple-200 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-purple-900 block">طرف العميل والفوترة (BR-15)</span>
                <Field label="ريت الفوترة للعميل" required>
                  <Input numeric value={addForm.billing_rate} onChange={(e) => setAddForm({ ...addForm, billing_rate: e.target.value })} />
                </Field>
                <div className="pt-3">
                  <Checkbox
                    label="مؤهل للعمل الإضافي"
                    checked={addForm.overtime_eligible}
                    onChange={(e) => setAddForm({ ...addForm, overtime_eligible: e.target.checked })}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="ساري من تاريخ" required>
                <Input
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
                    {overlappingContractId ? ` — ${overlappingContractId}` : ''}
                  </span>
                )}
              </Field>
              <Field label="ساري إلى تاريخ (اختياري)">
                <Input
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
        open={!!amendForm}
        onClose={() => setAmendForm(null)}
        title={amendForm ? `تعديل العقد ${amendForm.contract.id}` : 'تعديل العقد'}
        icon={<Edit3 className="w-4 h-4 text-blue-400" />}
        refId="FR-EMP-6 / DD-9"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAmendForm(null)}>إلغاء</Button>
            <Button variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAmend} disabled={amendContract.isPending}>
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
                <Input numeric value={amendForm.pay_rate} onChange={(e) => setAmendForm({ ...amendForm, pay_rate: e.target.value })} />
              </Field>
              <Field label="ريت الفوترة الجديد" hint="اتركه فارغاً إذا لم يتغيّر">
                <Input numeric value={amendForm.billing_rate} onChange={(e) => setAmendForm({ ...amendForm, billing_rate: e.target.value })} />
              </Field>
            </div>

            <Field label="السبب" required hint="التعديل إجراء حسّاس يُسجَّل في محضر التدقيق (spec §7)">
              <Textarea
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
        open={!!closeForm}
        onClose={() => setCloseForm(null)}
        title={closeForm ? `إنهاء العقد ${closeForm.contract.id}` : 'إنهاء العقد'}
        icon={<Ban className="w-4 h-4 text-red-400" />}
        refId="PD-39 / INV-10"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloseForm(null)}>إلغاء</Button>
            <Button variant="danger" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitClose} disabled={closeContract.isPending}>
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
                <Input type="date" numeric value={closeForm.effective_to} onChange={(e) => setCloseForm({ ...closeForm, effective_to: e.target.value })} />
              </Field>
              <Field label="السبب" required hint="رمز من دليل الأسباب — لا نصّ حر، حتى تبقى الأسباب قابلة للعدّ">
                <Select value={closeForm.reason_code_id} onChange={(e) => setCloseForm({ ...closeForm, reason_code_id: e.target.value })}>
                  <option value="">— اختر سبباً —</option>
                  {(reasonCodes.data?.rows ?? []).map((r) => (
                    <option key={r.id} value={r.id}>{r.code} — {r.name_ar}</option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field label="ملاحظة">
              <Textarea value={closeForm.note} onChange={(e) => setCloseForm({ ...closeForm, note: e.target.value })} />
            </Field>
          </>
        )}
      </Modal>
    </Page>
  )
}
