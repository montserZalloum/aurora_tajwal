import { useState } from 'react'
import {
  IdCard, Plus, Users, Layers3, BadgeCheck, CheckCircle2, Search, Clock, Pencil,
  AlertTriangle, CalendarClock, Archive, ArchiveRestore, ShieldAlert,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Checkbox, ReadOnly, Stat, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { todayIso } from '../../lib/iso-date'
import { useFlash } from '../../lib/use-flash'
import {
  useArchiveGrade, useArchiveJobTitle, useCreateGrade, useCreateJobTitle, useCreateTitleRate,
  useJobTitleGrades, useJobTitles, useTitleRates, useUnarchiveGrade, useUnarchiveJobTitle,
  useUpdateJobTitle,
} from '../../api/lookups'
import type { GradeRow, JobTitleGradeRateRow, JobTitleRow, PayRateKind } from '../../api/lookups'
import { usePage } from '../../api/query-plumbing'

/**
 * A-5 «المسميات الوظيفية والدرجات» — wired to `kernel/lookups` (spec §4's `job-titles`
 * row, §5's A-5 bullet, `FR-EMP-6`).
 *
 * The prototype projected the whole matrix from one base rate per title times a per-grade
 * constant. Three things were wrong with that and all three are visible here now:
 *
 *   A rate is a ROW, not a formula. `job_title_grade_rate` holds one per (title, grade,
 *   period) and «ممكن ميكانيكي يكون فيه أربعة ريتات» — four grades, four unrelated
 *   numbers. So the matrix's rows are the SELECTED TITLE'S OWN grades, not a global
 *   A+…D scale that exists nowhere in the schema.
 *
 *   A rate is EFFECTIVE-DATED, half-open `[valid_from, valid_to)`. The as-of control in
 *   the toolbar chooses which rates the matrix shows, and the filter is the server's.
 *
 *   These rates are DEFAULTS for prefilling a new contract, and nothing else. The
 *   contract's own `pay_rate` is what pays a man; the callout on the matrix says so,
 *   because an operator reading a grid of rates under a job title will otherwise argue
 *   with a payslip that came off a contract.
 *
 * Money is the STRING the server sent, from the database to the pixel (INV-5): `<Num>`
 * renders "48.0000" without ever parsing it, and the amount an operator types is posted
 * back as the string they typed it as.
 *
 * Archive replaces delete (INV-10), for titles and for grades alike, and it cuts both
 * ways: an archived row leaves the DEFAULT list (PD-43) and the new-contract form, stays
 * reachable here through «إظهار المؤرشفة», keeps every contract that already names it
 * resolving, and can be brought back. «تدريب التعبئة» is a job title and stays one (A7) —
 * which is exactly why nothing on this screen deletes.
 */

const RATE_KIND_LABEL_AR: Record<PayRateKind, string> = {
  monthly: 'شهري',
  daily: 'يومي',
  hourly: 'بالساعة',
}

const Dash = () => <span className="text-slate-300">—</span>

type TitleForm = { code: string; name_ar: string; name_en: string; is_billing_title: boolean }
type GradeForm = { code: string; name_ar: string }
type RateForm = {
  grade_id: string
  default_pay_rate_kind: PayRateKind
  valid_from: string
  default_pay_rate: string
  default_billing_rate: string
}

const emptyTitleForm = (): TitleForm => ({ code: '', name_ar: '', name_en: '', is_billing_title: true })
const emptyGradeForm = (): GradeForm => ({ code: '', name_ar: '' })

/** One dialogue for the four lifecycle moves: which row, and which way it is going. */
type Lifecycle =
  | { kind: 'title'; verb: 'archive' | 'unarchive'; row: JobTitleRow }
  | { kind: 'grade'; verb: 'archive' | 'unarchive'; row: GradeRow }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [tab, setTab] = useState<'table' | 'matrix'>('table')
  const [q, setQ] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const [asOf, setAsOf] = useState(todayIso)

  const [titleDialog, setTitleDialog] = useState<'create' | 'edit' | null>(null)
  const [titleForm, setTitleForm] = useState<TitleForm>(emptyTitleForm)
  const [gradeOpen, setGradeOpen] = useState(false)
  const [gradeForm, setGradeForm] = useState<GradeForm>(emptyGradeForm)
  const [rateOpen, setRateOpen] = useState(false)
  const [includeArchived, setIncludeArchived] = useState(false)
  const [lifecycle, setLifecycle] = useState<Lifecycle | null>(null)
  const [lifecycleReason, setLifecycleReason] = useState('')
  const [rateForm, setRateForm] = useState<RateForm>({
    grade_id: '', default_pay_rate_kind: 'daily', valid_from: '', default_pay_rate: '', default_billing_rate: '',
  })
  const { page, limit, setPage, resetPage } = usePage()
  const { message: saved, flash } = useFlash()

  const search = q.trim()
  const titlesQuery = useJobTitles({ page, limit, ...(search ? { q: search } : {}), ...(includeArchived ? { includeArchived: true } : {}) })
  const titles = titlesQuery.data?.rows ?? []
  const effectiveId = selectedId ?? titles[0]?.id
  const selected = titles.find((t) => t.id === effectiveId)

  const gradesQuery = useJobTitleGrades(effectiveId, { page: 1, limit: 500, ...(includeArchived ? { includeArchived: true } : {}) })
  const grades = gradesQuery.data?.rows ?? []

  /** The matrix: the rows LIVE on the chosen date, filtered by the server. */
  const matrixQuery = useTitleRates(asOf ? effectiveId : undefined, asOf, { page: 1, limit: 500 })
  const matrixRates = matrixQuery.data?.rows ?? []
  /** The history: every dated row for this title, so a change reads as two rows, not one. */
  const historyQuery = useTitleRates(effectiveId, undefined, { page: 1, limit: 500 })
  const history = historyQuery.data?.rows ?? []

  const createTitle = useCreateJobTitle()
  const updateTitle = useUpdateJobTitle()
  const createGrade = useCreateGrade(effectiveId)
  const createRate = useCreateTitleRate(effectiveId)
  const archiveTitle = useArchiveJobTitle()
  const unarchiveTitle = useUnarchiveJobTitle()
  const archiveGrade = useArchiveGrade(effectiveId)
  const unarchiveGrade = useUnarchiveGrade(effectiveId)

  const rateOf = (gradeId: string): JobTitleGradeRateRow | undefined =>
    matrixRates.find((r) => r.grade_id === gradeId)
  const gradeLabelOf = (gradeId: string) => {
    const grade = grades.find((g) => g.id === gradeId)
    if (!grade) return <span>—</span>
    return (
      <span className="flex items-center gap-1.5">
        <span>{grade.name_ar ?? '—'}</span>
        <Code className="text-slate-500">{grade.code}</Code>
      </span>
    )
  }

  function openCreateTitle() {
    setTitleForm(emptyTitleForm())
    setTitleDialog('create')
  }

  function openEditTitle() {
    if (!selected) return
    setTitleForm({
      code: selected.code,
      name_ar: selected.name_ar,
      name_en: selected.name_en ?? '',
      is_billing_title: selected.is_billing_title,
    })
    setTitleDialog('edit')
  }

  function submitTitle() {
    const payload = {
      name_ar: titleForm.name_ar.trim(),
      name_en: titleForm.name_en.trim() || null,
      is_billing_title: titleForm.is_billing_title,
    }
    if (titleDialog === 'edit') {
      if (!effectiveId) return
      // `code` is deliberately not in the payload — `updateJobTitleSchema` omits it.
      updateTitle.mutate(
        { id: effectiveId, input: payload },
        { onSuccess: (row) => { setTitleDialog(null); flash(`تم تعديل «${row.name_ar}»`) } },
      )
      return
    }
    createTitle.mutate(
      { code: titleForm.code.trim(), ...payload },
      { onSuccess: (row) => { setTitleDialog(null); flash(`تمت إضافة المسمى «${row.name_ar}»`) } },
    )
  }

  function openAddGrade() {
    setGradeForm(emptyGradeForm())
    setGradeOpen(true)
  }

  function submitGrade() {
    createGrade.mutate(
      {
        code: gradeForm.code.trim(),
        name_ar: gradeForm.name_ar.trim() || null,
        // Display order within the title; grades are not alphabetical.
        sort_order: grades.length + 1,
      },
      { onSuccess: () => { setGradeOpen(false); flash('تمت إضافة الدرجة') } },
    )
  }

  function openAddRate() {
    setRateForm({
      grade_id: grades[0]?.id ?? '',
      default_pay_rate_kind: 'daily',
      valid_from: asOf,
      default_pay_rate: '',
      default_billing_rate: '',
    })
    setRateOpen(true)
  }

  function submitRate() {
    createRate.mutate(
      {
        grade_id: rateForm.grade_id,
        valid_from: rateForm.valid_from,
        valid_to: null,
        default_pay_rate_kind: rateForm.default_pay_rate_kind,
        // The string the operator typed, unchanged — never Number()'d (INV-5).
        default_pay_rate: rateForm.default_pay_rate.trim(),
        default_billing_rate: rateForm.default_billing_rate.trim() || null,
      },
      { onSuccess: () => { setRateOpen(false); flash('سُجّل السعر الجديد كصفّ خَلَف') } },
    )
  }

  function openLifecycle(target: Lifecycle) {
    setLifecycleReason('')
    setLifecycle(target)
  }

  /** The mutation the open dialogue commits with — one of four, chosen by what it holds. */
  const lifecycleMutation = lifecycle === null
    ? null
    : lifecycle.kind === 'title'
      ? (lifecycle.verb === 'archive' ? archiveTitle : unarchiveTitle)
      : (lifecycle.verb === 'archive' ? archiveGrade : unarchiveGrade)

  function confirmLifecycle() {
    if (!lifecycle || !lifecycleMutation) return
    const { kind, verb, row } = lifecycle
    const name = kind === 'title' ? row.name_ar : (row.name_ar ?? row.code)
    lifecycleMutation.mutate(
      // A blank reason crosses the wire as null, never as an empty string the audit keeps.
      { id: row.id, reason: lifecycleReason.trim() || null },
      { onSuccess: () => { setLifecycle(null); flash(verb === 'archive' ? `أُرشف «${name}»` : `أُعيد «${name}» من الأرشيف`) } },
    )
  }

  // ── columns ──────────────────────────────────────────────────────────────

  const titleCols: Col<JobTitleRow>[] = [
    { key: 'code', header: 'الرمز', width: '110px', sticky: true, render: (r) => <Code>{r.code}</Code> },
    {
      key: 'name', header: 'المسمى الوظيفي', render: (r) => (
        <span className="flex items-center gap-1.5">
          <span className="font-bold text-slate-800">{r.name_ar}</span>
          {r.archived_at && <Badge tone="slate">مؤرشف</Badge>}
        </span>
      ),
    },
    { key: 'nameEn', header: 'التسمية بالإنجليزية', render: (r) => r.name_en ? <Code className="text-slate-500">{r.name_en}</Code> : <Dash /> },
    {
      key: 'billing', header: 'مسمى فوترة', align: 'center',
      render: (r) => r.is_billing_title ? <Badge tone="emerald" dot>فوتري</Badge> : <Badge tone="slate">داخلي</Badge>,
    },
    { key: 'grades', header: 'عدد الدرجات', numeric: true, render: (r) => <Num kind="int" value={r.grade_count} /> },
    { key: 'hc', header: 'عدد الموظفين', sub: 'عقود سارية', numeric: true, render: (r) => <Num kind="int" bold value={r.headcount} /> },
  ]

  const gradeCols: Col<GradeRow>[] = [
    { key: 'code', header: 'رمز الدرجة', width: '110px', sticky: true, render: (r) => <Code>{r.code}</Code> },
    {
      key: 'name', header: 'الدرجة', render: (r) => (
        <span className="flex items-center gap-1.5">
          <span className="font-bold text-slate-800">{r.name_ar ?? '—'}</span>
          {r.archived_at && <Badge tone="slate">مؤرشف</Badge>}
        </span>
      ),
    },
    { key: 'order', header: 'الترتيب', numeric: true, render: (r) => <Num kind="int" tone="muted" value={r.sort_order} /> },
    { key: 'hc', header: 'عدد الموظفين', sub: 'عقود سارية', numeric: true, render: (r) => <Num kind="int" bold value={r.headcount} /> },
    {
      key: 'actions', header: '', width: '44px', align: 'center',
      render: (r) => r.archived_at
        ? <IconButton icon={<ArchiveRestore className="w-3.5 h-3.5" />} title="إلغاء أرشفة الدرجة" aria-label={`إلغاء أرشفة الدرجة ${r.code}`} onClick={() => openLifecycle({ kind: 'grade', verb: 'unarchive', row: r })} />
        : <IconButton icon={<Archive className="w-3.5 h-3.5" />} title="أرشفة الدرجة" aria-label={`أرشفة الدرجة ${r.code}`} onClick={() => openLifecycle({ kind: 'grade', verb: 'archive', row: r })} />,
    },
  ]

  const historyCols: Col<JobTitleGradeRateRow>[] = [
    { key: 'grade', header: 'الدرجة', width: '110px', sticky: true, render: (r) => gradeLabelOf(r.grade_id) },
    { key: 'from', header: 'من تاريخ', render: (r) => <Code>{fmtDate(r.valid_from)}</Code> },
    {
      key: 'to', header: 'إلى تاريخ',
      render: (r) => r.valid_to ? <Code>{fmtDate(r.valid_to)}</Code> : <Badge tone="emerald" dot>ساري</Badge>,
    },
    { key: 'kind', header: 'نوع السعر', render: (r) => <Badge tone="purple">{RATE_KIND_LABEL_AR[r.default_pay_rate_kind]}</Badge> },
    { key: 'pay', header: 'سعر التكلفة الافتراضي', numeric: true, render: (r) => <Num kind="money" value={r.default_pay_rate} /> },
    { key: 'bill', header: 'سعر البيع الافتراضي', numeric: true, render: (r) => r.default_billing_rate ? <Num kind="money" tone="good" value={r.default_billing_rate} /> : <Dash /> },
  ]

  const matrixCols: Col<GradeRow>[] = [
    { key: 'code', header: 'رمز الدرجة', width: '110px', sticky: true, render: (r) => <Code>{r.code}</Code> },
    { key: 'name', header: 'الدرجة', render: (r) => <span className="font-bold text-slate-800">{r.name_ar ?? '—'}</span> },
    { key: 'hc', header: 'عدد الموظفين', numeric: true, render: (r) => <Num kind="int" tone="muted" value={r.headcount} /> },
    {
      key: 'pay', header: 'سعر التكلفة الافتراضي', sub: 'JOD', numeric: true,
      render: (r) => { const rate = rateOf(r.id); return rate ? <Num kind="money" bold value={rate.default_pay_rate} /> : <Dash /> },
    },
    {
      key: 'bill', header: 'سعر البيع الافتراضي', sub: 'JOD', numeric: true,
      render: (r) => { const rate = rateOf(r.id); return rate?.default_billing_rate ? <Num kind="money" tone="good" value={rate.default_billing_rate} /> : <Dash /> },
    },
    {
      key: 'kind', header: 'نوع السعر', align: 'center',
      render: (r) => { const rate = rateOf(r.id); return rate ? <Badge tone="purple">{RATE_KIND_LABEL_AR[rate.default_pay_rate_kind]}</Badge> : <Dash /> },
    },
  ]

  const listError = titlesQuery.error

  return (
    <Page
      screen={screen}
      icon={<IdCard className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {saved && (
            <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />{saved}
            </span>
          )}
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreateTitle}>إضافة مسمى</Button>
        </div>
      }
      toolbar={
        <>
          <Tabs
            tabs={[
              { id: 'table', label: 'الجدول الرئيسي', icon: <IdCard className="w-3.5 h-3.5" /> },
              { id: 'matrix', label: 'مصفوفة الدرجات والأسعار', icon: <Layers3 className="w-3.5 h-3.5" /> },
            ]}
            active={tab}
            onChange={(id) => setTab(id as 'table' | 'matrix')}
            className="border-b-0 px-0"
          />
          <Control label="الأسعار كما في تاريخ">
            <Input
              type="date"
              numeric
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              className="w-32"
            />
          </Control>
          <RefTag>FR-EMP-6</RefTag>
        </>
      }
    >
      {listError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل دليل المسميات">
          {listError.messageAr || listError.messageEn}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="عدد المسميات الوظيفية"
          value={titlesQuery.data ? <Num kind="int" value={titlesQuery.data.total_row_count} /> : '—'}
          icon={<IdCard className="w-4 h-4" />}
          tone="blue"
          context="حسب الخادم — لا حسب ما رُسم على الشاشة"
        />
        <KpiCard
          label="المسمى المختار"
          value={selected ? (
            <span className="flex items-center gap-1.5">
              <span>{selected.name_ar}</span>
              <Code>{selected.code}</Code>
            </span>
          ) : '—'}
          icon={<BadgeCheck className="w-4 h-4" />}
          tone="emerald"
          context={selected ? `${selected.name_ar} — ${selected.is_billing_title ? 'مسمى فوتري' : 'مسمى داخلي'}` : 'اختر مسمى من الجدول'}
        />
        <KpiCard
          label="موظفون على المسمى المختار"
          value={selected ? <Num kind="int" value={selected.headcount} /> : '—'}
          icon={<Users className="w-4 h-4" />}
          tone="amber"
          context="عقود سارية فقط — محسوبة في الخادم"
        />
        <KpiCard
          label="درجات المسمى المختار"
          value={selected ? <Num kind="int" value={selected.grade_count} /> : '—'}
          icon={<Layers3 className="w-4 h-4" />}
          tone="purple"
          context="لكل درجة سعر افتراضي مستقل"
        />
      </div>

      {tab === 'table' && (
        <>
          <Card
            title="جدول المسميات والدرجات"
            icon={<IdCard className="w-3.5 h-3.5" />}
            refId="FR-EMP-6"
            actions={
              <div className="flex items-center gap-3">
                <Checkbox
                  label="إظهار المؤرشفة"
                  checked={includeArchived}
                  onChange={(e) => { setIncludeArchived(e.target.checked); resetPage() }}
                />
                <Field className="w-56">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2" />
                    <Input value={q} onChange={(e) => { setQ(e.target.value); resetPage() }} placeholder="بحث بالاسم أو الرمز…" className="pr-7" />
                  </div>
                </Field>
              </div>
            }
            footer={
              titlesQuery.data
                ? (
                  <div className="flex items-center justify-between gap-2">
                    <RowCount n={titlesQuery.data.total_row_count} label="مسمى وظيفي في الدليل" />
                    <Pager
                      page={page}
                      limit={limit}
                      totalRowCount={titlesQuery.data.total_row_count}
                      onPage={setPage}
                    />
                  </div>
                )
                : <span className="text-slate-400">—</span>
            }
            dense
          >
            <DataTable
              cols={titleCols}
              rows={titles}
              rowKey={(r) => r.id}
              selectedKey={effectiveId}
              onRowClick={(r) => setSelectedId(r.id)}
              rowTone={(r) => r.archived_at ? 'muted' : undefined}
              totals={titlesQuery.data?.totals}
              totalRowCount={titlesQuery.data?.total_row_count}
              empty={titlesQuery.isPending ? 'جارٍ التحميل…' : listError ? 'تعذّر قراءة الدليل' : 'لا توجد مسميات وظيفية'}
            />
          </Card>

          <Card
            title={selected ? <>درجات المسمى <span className="underline font-bold text-red-500">({selected.name_ar})</span> <Code>{selected.code}</Code></> : 'درجات المسمى'}
            icon={<Layers3 className="w-3.5 h-3.5" />}
            refId="FR-EMP-6"
            actions={
              <div className="flex items-center gap-2">
                {selected?.archived_at ? (
                  <Button icon={<ArchiveRestore className="w-3.5 h-3.5" />} onClick={() => openLifecycle({ kind: 'title', verb: 'unarchive', row: selected })}>إلغاء أرشفة المسمى</Button>
                ) : (
                  <Button icon={<Archive className="w-3.5 h-3.5" />} disabled={!selected} onClick={() => selected && openLifecycle({ kind: 'title', verb: 'archive', row: selected })}>أرشفة المسمى</Button>
                )}
                <Button icon={<Pencil className="w-3.5 h-3.5" />} disabled={!selected} onClick={openEditTitle}>تعديل المسمى</Button>
                <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} disabled={!selected} onClick={openAddGrade}>إضافة درجة</Button>
              </div>
            }
            footer={
              gradesQuery.data
                ? <RowCount n={gradesQuery.data.total_row_count} label="درجة تحت هذا المسمى" />
                : <span className="text-slate-400">—</span>
            }
            dense
          >
            {gradesQuery.isError ? (
              <div className="p-3">
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل الدرجات">
                  {gradesQuery.error.messageAr || gradesQuery.error.messageEn}
                </Callout>
              </div>
            ) : (
              <DataTable
                cols={gradeCols}
                rows={grades}
                rowKey={(r) => r.id}
                rowTone={(r) => r.archived_at ? 'muted' : undefined}
                empty={!selected ? 'اختر مسمى وظيفياً لعرض درجاته' : gradesQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد درجات تحت هذا المسمى'}
              />
            )}
          </Card>

          <Card
            title="سجل الأسعار الافتراضية المؤرَّخ"
            icon={<Clock className="w-3.5 h-3.5" />}
            refId="FR-EMP-6"
            footer={
              historyQuery.data
                ? <RowCount n={historyQuery.data.total_row_count} label="صفّ سعر مؤرَّخ" />
                : <span className="text-slate-400">—</span>
            }
            dense
          >
            {historyQuery.isError ? (
              <div className="p-3">
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل سجل الأسعار">
                  {historyQuery.error.messageAr || historyQuery.error.messageEn}
                </Callout>
              </div>
            ) : (
              <DataTable
                cols={historyCols}
                rows={history}
                rowKey={(r) => r.id}
                rowTone={(r) => r.valid_to === null ? 'ok' : undefined}
                empty={!selected ? 'اختر مسمى وظيفياً لعرض سجل أسعاره' : historyQuery.isPending ? 'جارٍ التحميل…' : 'لم يُسجَّل سعر افتراضي لهذا المسمى بعد'}
              />
            )}
          </Card>
        </>
      )}

      {tab === 'matrix' && (
        <>
          <Callout
            className="shrink-0"
            tone="amber"
            title="هذه أسعار افتراضية للتعبئة المسبقة — وليست ما يُصرف"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            right={<RefTag>FR-EMP-6</RefTag>}
          >
            تُستخدم هذه الأسعار لتعبئة نموذج العقد الجديد فقط؛ السعر المعتمد للصرف هو سعر العقد نفسه، وقد يحمل نفس المسمى أربعة أسعار مختلفة. كل خانة هنا صفّ مؤرَّخ في الجدول، والتاريخ في الشريط العلوي هو الذي يختار أيّ صفّ يظهر.
          </Callout>

          <Card
            title={selected ? <>مصفوفة الدرجات — {selected.name_ar} <Code>{selected.code}</Code> كما في <Code>{fmtDate(asOf)}</Code></> : 'مصفوفة الدرجات'}
            icon={<Layers3 className="w-3.5 h-3.5" />}
            refId="FR-EMP-6"
            actions={
              <Button variant="primary" icon={<CalendarClock className="w-3.5 h-3.5" />} disabled={!selected} onClick={openAddRate}>
                إضافة سعر
              </Button>
            }
            footer={
              gradesQuery.data
                ? <RowCount n={gradesQuery.data.total_row_count} label="درجة في المصفوفة" />
                : <span className="text-slate-400">—</span>
            }
            dense
          >
            {matrixQuery.isError ? (
              <div className="p-3">
                <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل الأسعار">
                  {matrixQuery.error.messageAr || matrixQuery.error.messageEn}
                </Callout>
              </div>
            ) : (
              <DataTable
                cols={matrixCols}
                rows={grades}
                rowKey={(r) => r.id}
                empty={!selected ? 'اختر مسمى وظيفياً لعرض مصفوفته' : gradesQuery.isPending || matrixQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد درجات تحت هذا المسمى'}
              />
            )}
          </Card>
        </>
      )}

      {/* ── add / rename a title ─────────────────────────────────────────── */}
      <Modal
        open={titleDialog !== null}
        onClose={() => setTitleDialog(null)}
        title={titleDialog === 'edit' ? 'تعديل المسمى الوظيفي' : 'إضافة مسمى وظيفي'}
        icon={titleDialog === 'edit' ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
        refId="FR-EMP-6"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTitleDialog(null)}>إلغاء</Button>
            <Button
              variant="primary"
              onClick={submitTitle}
              disabled={createTitle.isPending || updateTitle.isPending}
            >
              حفظ المسمى
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          {titleDialog === 'edit' ? (
            <ReadOnly
              label="رمز المسمى"
              value={<Code>{titleForm.code}</Code>}
              className="col-span-1"
            />
          ) : (
            <Field label="رمز المسمى" required hint="حروف وأرقام لاتينية — الرمز ثابت ولا يُعدَّل لاحقاً">
              <Input value={titleForm.code} onChange={(e) => setTitleForm({ ...titleForm, code: e.target.value })} className="ltr text-left" />
            </Field>
          )}
          <Field label="الاسم بالعربية" required>
            <Input value={titleForm.name_ar} onChange={(e) => setTitleForm({ ...titleForm, name_ar: e.target.value })} placeholder="مثال: فني تبريد وتكييف" />
          </Field>
          <Field label="التسمية بالإنجليزية">
            <Input value={titleForm.name_en} onChange={(e) => setTitleForm({ ...titleForm, name_en: e.target.value })} className="ltr text-left" />
          </Field>
          <Field label="مسمى فوترة">
            <Checkbox
              label="يظهر في قوائم الأسعار وفواتير العميل (A-4)"
              checked={titleForm.is_billing_title}
              onChange={(e) => setTitleForm({ ...titleForm, is_billing_title: e.target.checked })}
            />
          </Field>
        </div>
        <Callout tone="slate" title="الدرجات والأسعار تُضاف بعد إنشاء المسمى">
          الدرجة صفّ تابع للمسمى، والسعر الافتراضي صفّ مؤرَّخ تحت زوج (المسمى، الدرجة) — لا يحمل جدول المسميات أياً منهما.
        </Callout>
        {(createTitle.isError || updateTitle.isError) && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الحفظ">
            {(createTitle.error ?? updateTitle.error)?.messageAr || (createTitle.error ?? updateTitle.error)?.messageEn}
          </Callout>
        )}
      </Modal>

      {/* ── add a grade under the selected title ─────────────────────────── */}
      <Modal
        open={gradeOpen}
        onClose={() => setGradeOpen(false)}
        title={selected ? <>إضافة درجة تحت {selected.name_ar}</> : 'إضافة درجة'}
        icon={<Layers3 className="w-4 h-4" />}
        refId="FR-EMP-6"
        footer={
          <>
            <Button variant="secondary" onClick={() => setGradeOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitGrade} disabled={createGrade.isPending}>حفظ الدرجة</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="رمز الدرجة" required hint="الدرجة تابعة لهذا المسمى وحده">
            <Input value={gradeForm.code} onChange={(e) => setGradeForm({ ...gradeForm, code: e.target.value })} className="ltr text-left" />
          </Field>
          <Field label="اسم الدرجة">
            <Input value={gradeForm.name_ar} onChange={(e) => setGradeForm({ ...gradeForm, name_ar: e.target.value })} />
          </Field>
        </div>
        {createGrade.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم إضافة الدرجة">
            {createGrade.error.messageAr || createGrade.error.messageEn}
          </Callout>
        )}
      </Modal>

      {/* ── a new default rate: a successor row, never an edit ───────────── */}
      <Modal
        open={rateOpen}
        onClose={() => setRateOpen(false)}
        title={selected ? <>إضافة سعر افتراضي — {selected.name_ar}</> : 'إضافة سعر افتراضي'}
        icon={<CalendarClock className="w-4 h-4" />}
        refId="FR-EMP-6"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRateOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitRate} disabled={createRate.isPending}>حفظ السعر</Button>
          </>
        }
      >
        <Callout tone="blue" title="السعر الجديد صفّ خَلَف، والسعر الحالي يُغلق في تاريخ السريان">
          المدى نصف مفتوح: السعر السابق يسري حتى اليوم السابق للتاريخ الجديد، والجديد يسري منه — بلا يوم مشترك. لا يُعدَّل صفّ سعر في مكانه.
        </Callout>
        <div className="grid grid-cols-2 gap-3">
          <Field label="الدرجة" required>
            <Select
              value={rateForm.grade_id}
              onChange={(e) => { if (e.target.value) setRateForm({ ...rateForm, grade_id: e.target.value }) }}
            >
              {grades.map((g) => (
                <option key={g.id} value={g.id}>{g.name_ar ?? '—'} — {g.code}</option>
              ))}
            </Select>
          </Field>
          <Field label="نوع السعر" required>
            <Select
              value={rateForm.default_pay_rate_kind}
              onChange={(e) => setRateForm({ ...rateForm, default_pay_rate_kind: e.target.value as PayRateKind })}
            >
              <option value="daily">يومي</option>
              <option value="monthly">شهري</option>
              <option value="hourly">بالساعة</option>
            </Select>
          </Field>
          <Field label="ساري من" required hint="يجب أن يبدأ بعد تاريخ بداية السعر الحالي">
            <Input type="date" numeric value={rateForm.valid_from} onChange={(e) => setRateForm({ ...rateForm, valid_from: e.target.value })} />
          </Field>
          <Field label="سعر التكلفة الافتراضي" required hint="يُرسل كنص كما كُتب — بمنازله العشرية">
            <Input numeric value={rateForm.default_pay_rate} onChange={(e) => setRateForm({ ...rateForm, default_pay_rate: e.target.value })} placeholder="0.0000" />
          </Field>
          <Field label="سعر البيع الافتراضي" hint="اتركه فارغاً لمسمى لا يُفوتر عليه">
            <Input numeric value={rateForm.default_billing_rate} onChange={(e) => setRateForm({ ...rateForm, default_billing_rate: e.target.value })} placeholder="0.0000" />
          </Field>
        </div>
        {rateForm.grade_id && (
          <div className="grid grid-cols-2 gap-3">
            <Stat label="السعر الحالي لهذه الدرجة" value={
              rateOf(rateForm.grade_id)
                ? <Num kind="money" value={rateOf(rateForm.grade_id)!.default_pay_rate} />
                : <span className="text-slate-400 text-xs">لا يوجد سعر افتراضي</span>
            } />
            <Stat label="الدرجة" value={gradeLabelOf(rateForm.grade_id)} />
          </div>
        )}
        {createRate.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم السعر الجديد">
            {createRate.error.messageAr || createRate.error.messageEn}
          </Callout>
        )}
      </Modal>

      {/* ── archive / unarchive: the only way a title or grade leaves the form, and the way back (INV-10) ── */}
      <Modal
        open={lifecycle !== null}
        onClose={() => setLifecycle(null)}
        title={
          lifecycle?.verb === 'unarchive'
            ? (lifecycle.kind === 'title' ? 'إلغاء أرشفة مسمى وظيفي' : 'إلغاء أرشفة درجة')
            : (lifecycle?.kind === 'grade' ? 'أرشفة درجة' : 'أرشفة مسمى وظيفي')
        }
        icon={lifecycle?.verb === 'unarchive' ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
        refId="INV-10 · PD-43"
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLifecycle(null)}>تراجع</Button>
            {lifecycle?.verb === 'unarchive' ? (
              <Button variant="primary" icon={<ArchiveRestore className="w-3.5 h-3.5" />} onClick={confirmLifecycle} disabled={lifecycleMutation?.isPending}>
                تأكيد إلغاء الأرشفة
              </Button>
            ) : (
              <Button variant="danger" icon={<Archive className="w-3.5 h-3.5" />} onClick={confirmLifecycle} disabled={lifecycleMutation?.isPending}>
                تأكيد الأرشفة
              </Button>
            )}
          </>
        }
      >
        {lifecycle?.verb === 'unarchive' ? (
          <Callout tone="blue" title="إلغاء الأرشفة يعيد الصفّ إلى القوائم" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
            يعود {lifecycle.kind === 'title' ? 'المسمى' : 'الدرجة'} إلى الظهور في نموذج العقد الجديد وقوائم الاختيار كما كان؛ لا يتغير شيء آخر في الصفّ، ويُسجَّل الإجراء في محضر التدقيق.
          </Callout>
        ) : (
          <Callout tone="amber" title="الأرشفة تُخرج الصفّ من القوائم ولا تمسّه" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
            الصفّ يبقى كما هو وكل عقد يشير إليه يظل صالحاً؛ ما يتوقف هو طرحه في نموذج العقد الجديد. يبقى ظاهراً هنا عبر «إظهار المؤرشفة» ويمكن إلغاء أرشفته لاحقاً.
          </Callout>
        )}

        {lifecycle && (
          <div className="grid grid-cols-3 gap-3">
            <Stat label={lifecycle.kind === 'title' ? 'المسمى' : 'الدرجة'} value={lifecycle.row.name_ar ?? '—'} />
            <Stat label="الرمز" value={<Code>{lifecycle.row.code}</Code>} />
            <Stat
              label="عقود سارية عليه"
              value={<Num kind="int" bold tone={lifecycle.row.headcount > 0 ? 'bad' : 'plain'} value={lifecycle.row.headcount} />}
            />
          </div>
        )}

        {lifecycle?.verb === 'archive' && lifecycle.row.headcount > 0 && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="عليه عقود سارية الآن">
            العقود السارية تبقى كما هي بعد الأرشفة ولا يتأثر صرفها؛ ما يُمنع هو فتح عقد جديد على {lifecycle.kind === 'title' ? 'هذا المسمى' : 'هذه الدرجة'}.
          </Callout>
        )}

        {lifecycle?.verb === 'archive' && lifecycle.kind === 'title' && lifecycle.row.grade_count > 0 && (
          <div className="text-[11px] text-slate-500">
            درجات المسمى ({lifecycle.row.grade_count}) لا تُؤرشف معه؛ تبقى صفوفاً حيّة تحت مسمى مؤرشف.
          </div>
        )}

        <Field label="السبب" hint="اختياري — يُسجَّل في محضر التدقيق متى أُدخل">
          <Textarea
            aria-label="السبب"
            value={lifecycleReason}
            onChange={(e) => setLifecycleReason(e.target.value)}
            placeholder={lifecycle?.verb === 'unarchive' ? 'مثال: عاد التعاقد على هذا المسمى' : 'مثال: لم يعد يُتعاقد على هذا المسمى'}
          />
        </Field>

        {lifecycle?.row.archived_at && (
          <div className="text-[11px] text-slate-500">
            أُرشف في <Code>{fmtDateTime(lifecycle.row.archived_at)}</Code>
          </div>
        )}

        {lifecycleMutation?.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title={lifecycle?.verb === 'unarchive' ? 'رفض الخادم إلغاء الأرشفة' : 'رفض الخادم الأرشفة'}>
            {lifecycleMutation.error.messageAr || lifecycleMutation.error.messageEn}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
