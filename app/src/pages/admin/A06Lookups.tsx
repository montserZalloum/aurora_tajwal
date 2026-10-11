import { useState } from 'react'
import {
  List, Globe2, FileSignature, Landmark, Banknote, Wallet, Scale, Boxes, ShieldCheck, HandCoins,
  Plus, Pencil, Archive, ArchiveRestore, CheckCircle2, ShieldAlert, AlertTriangle, EyeOff,
} from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Checkbox, Textarea, Stat } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SideTabs } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { fmtDateTime } from '../../lib/format'
import { useFlash } from '../../lib/use-flash'
import { useArchiveLookup, useCreateLookup, useLookup, useUnarchiveLookup, useUpdateLookup } from '../../api/lookups'
import type {
  AllowanceTypeKind, LookupCreateInput, LookupKind, LookupRow,
} from '../../api/lookups'
import { usePage } from '../../api/query-plumbing'
import { TESTIDS } from '../../testids'

/**
 * A-6 «القوائم المرجعية» — wired to `kernel/lookups` (spec §4 and §5's A-6 bullet).
 *
 * Seven tables, seven URL segments, one controller and one editor: everything a screen
 * offers as a dropdown lives in a table with its own editor, because a bank name typed
 * twice two different ways is a payment file that bounces on a spelling (§7-7). The
 * seventh is «شركات الصرافة» (0611), which shipped as free text on the employee file
 * against the channel case I1 puts 346 of 456 shutdown rows on — and it cost a row in
 * `DOMAINS` and one line in `payloadFor`, which is the whole argument for one editor.
 *
 * Three rules shape everything below.
 *
 *   **INV-10 — archive replaces delete.** Nothing here deletes. `archive()` sets
 *   `archived_at` and KEEPS the row, so last quarter's payment file still resolves the
 *   bank it named; what the archive blocks is the NEXT reference.
 *
 *   **PD-43 — an archived row leaves the DEFAULT list and stays reachable.** The default
 *   list is the set of values a form may still OFFER, so «إظهار المؤرشفة» is opt-in and the
 *   screen never asks for archived rows unless it was told to.
 *
 *   **PD-47 — `allowance_type.kind` has a `deduction` member.** Five of the customer's ten
 *   rows are استقطاعات, phase 5 prices from this column, and a deduction labelled بدل is a
 *   line ADDED where it must be SUBTRACTED. The four kinds cross the wire in English and
 *   four Arabic words come back out; the raw enum is never shown to a payroll accountant.
 *
 * Two of the prototype's eight tabs are gone because they were never lookups: departments
 * are dated rows under a site (`GET /sites/{id}/departments`, spec §1.4) and reason codes
 * are phase 0's own paged endpoint with its own permission (A-21).
 *
 * Two reason vocabularies came BACK, by owner decision (PD-571, 27 Sep 2026): «أسباب
 * الضمان الاجتماعي» (P-8's pot-warning acknowledgement and coverage override) and «أسباب السلف» (P-6's
 * write-off) are plain code-and-name lists, so they are edited here like any other list —
 * archive, usage count, the lookup permissions. Their rows are still `reason_code` rows in
 * the `ss` / `advance` domains, because the ledger and audit columns that cite them point
 * at `reason_code`. OT-authorisation reasons stay on A-21, which may grow OT-specific fields.
 */

type DomainMeta = {
  kind: LookupKind
  label: string
  icon: React.ReactNode
  refId: string
  /** «الجنسية» · «البنك» … — the noun the name column and the form field are labelled with. */
  nameLabel: string
  countLabel: string
  hasNameEn: boolean
  note: string
}

const DOMAINS: DomainMeta[] = [
  {
    kind: 'nationalities', label: 'الجنسيات', icon: <Globe2 className="w-3.5 h-3.5" />,
    refId: 'FR-EMP-6', nameLabel: 'الجنسية', countLabel: 'جنسية', hasNameEn: true,
    note: 'قائمة مغلقة تُستخدم في نموذج تعريف الموظف (E-2) ولوحة الامتثال.',
  },
  {
    kind: 'contract-types', label: 'أنواع العقود', icon: <FileSignature className="w-3.5 h-3.5" />,
    refId: 'FR-EMP-6', nameLabel: 'نوع العقد', countLabel: 'نوع عقد', hasNameEn: true,
    note: 'طريقة احتساب الدوام حقل إلزامي على العقد نفسه ومن مجموعة مغلقة — ليست عنصراً في هذه القائمة ولا وسماً (PD-10).',
  },
  {
    kind: 'banks', label: 'البنوك', icon: <Landmark className="w-3.5 h-3.5" />,
    refId: '§7-7', nameLabel: 'البنك', countLabel: 'بنك', hasNameEn: true,
    note: 'قائمة مرجعية مغلقة — لا يُسمح بإدخال اسم بنك كنص حر عند تعريف قناة الصرف أو الآيبان.',
  },
  {
    kind: 'exchange-houses', label: 'شركات الصرافة', icon: <Banknote className="w-3.5 h-3.5" />,
    refId: '§7-7', nameLabel: 'شركة الصرافة', countLabel: 'شركة صرافة', hasNameEn: true,
    note: 'قائمة مرجعية مغلقة — تُختار من ملف الموظف (E-2) عند اعتماد قناة «حوالة عبر شركة صرافة»، ولا تُكتب بنص حر.',
  },
  {
    kind: 'allowance-types', label: 'أنواع البدلات والاستقطاعات', icon: <Wallet className="w-3.5 h-3.5" />,
    refId: 'FR-PAY-11', nameLabel: 'البند', countLabel: 'نوع بند', hasNameEn: false,
    note: 'كتالوج البنود فقط: لا يحمل الجدول أي قيمة مالية — التسعير يقع في قواعد الطبقة الثالثة (DD-14).',
  },
  {
    kind: 'settlement-categories', label: 'فئات التسويات', icon: <Scale className="w-3.5 h-3.5" />,
    refId: '§9.2', nameLabel: 'الفئة', countLabel: 'فئة تسوية', hasNameEn: false,
    note: 'تصنيف حركات التسوية اليدوية؛ الإشارة وحدها تقرر اتجاه السطر. المبالغ نفسها تُخزَّن مع كل تسوية على حدة.',
  },
  {
    kind: 'non-labor-kinds', label: 'أنواع البنود غير العمالية', icon: <Boxes className="w-3.5 h-3.5" />,
    refId: 'FR-BIL-9', nameLabel: 'نوع البند', countLabel: 'نوع بند', hasNameEn: false,
    note: 'مواد وعدد وآليات تُفوتر مستقلة عن ساعات العمل — تغذّي دليل البنود في A-3/A-4.',
  },
  {
    kind: 'ss-reasons', label: 'أسباب الضمان الاجتماعي', icon: <ShieldCheck className="w-3.5 h-3.5" />,
    refId: 'P-8', nameLabel: 'السبب', countLabel: 'سبب', hasNameEn: true,
    note: 'يُختار منها سبب إقرار تنبيه الوعاء وسبب تجاوز قرار التغطية في شاشة الضمان الاجتماعي (P-8). السبب المؤرشف لا يُطرح لقيد جديد، ويبقى ظاهراً على القيود السابقة.',
  },
  {
    kind: 'advance-reasons', label: 'أسباب السلف', icon: <HandCoins className="w-3.5 h-3.5" />,
    refId: 'P-6', nameLabel: 'السبب', countLabel: 'سبب', hasNameEn: true,
    note: 'يُختار منها سبب شطب رصيد السلفة في شاشة السلف (P-6). السبب المؤرشف لا يُطرح لشطب جديد، ويبقى ظاهراً على عمليات الشطب السابقة.',
  },
]

/** The four kinds cross the wire in English; these four Arabic words come back out (PD-47). */
const ALLOWANCE_KIND_LABEL_AR: Record<AllowanceTypeKind, string> = {
  allowance: 'بدل',
  reimbursement: 'استرداد',
  bonus: 'مكافأة',
  deduction: 'استقطاع',
}

const ALLOWANCE_KIND_TONE: Record<AllowanceTypeKind, Tone> = {
  allowance: 'emerald',
  reimbursement: 'cyan',
  bonus: 'purple',
  deduction: 'red',
}

const Dash = () => <span className="text-slate-300">—</span>

type FormState = {
  code: string
  name_ar: string
  name_en: string
  swift: string
  kind: AllowanceTypeKind
  taxable: boolean
  prorated: boolean
  sign: '1' | '-1'
}

const emptyForm = (): FormState => ({
  code: '', name_ar: '', name_en: '', swift: '',
  kind: 'allowance', taxable: false, prorated: true, sign: '1',
})

function formOf(row: LookupRow): FormState {
  return {
    code: row.code ?? '',
    name_ar: row.name_ar,
    name_en: row.name_en ?? '',
    swift: row.swift ?? '',
    kind: row.kind ?? 'allowance',
    taxable: row.taxable ?? false,
    prorated: row.prorated ?? true,
    sign: row.sign === -1 ? '-1' : '1',
  }
}

/**
 * The payload for one kind and nothing else. `allowance_type` has no `swift` column and
 * `bank` has no `taxable`; a field the API has no column for is dropped in silence, and an
 * operator who typed it watched it be accepted and never stored.
 */
function payloadFor(domain: DomainMeta, form: FormState): LookupCreateInput {
  const base = { name_ar: form.name_ar.trim() }
  switch (domain.kind) {
    case 'nationalities':
      return { ...base, code: form.code.trim(), name_en: form.name_en.trim() || null }
    case 'banks':
      return { ...base, name_en: form.name_en.trim() || null, swift: form.swift.trim() || null }
    case 'contract-types':
    case 'exchange-houses':
    case 'ss-reasons':
    case 'advance-reasons':
      return { ...base, name_en: form.name_en.trim() || null }
    case 'allowance-types':
      return { ...base, kind: form.kind, taxable: form.taxable, prorated: form.prorated }
    case 'settlement-categories':
      return { ...base, sign: form.sign === '-1' ? -1 : 1 }
    default:
      return base
  }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [activeKind, setActiveKind] = useState<LookupKind>('nationalities')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [dialog, setDialog] = useState<{ mode: 'create' | 'edit'; row?: LookupRow } | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  /** One dialogue, two directions: which row, and whether it is leaving the lists or coming back. */
  const [lifecycle, setLifecycle] = useState<{ verb: 'archive' | 'unarchive'; row: LookupRow } | null>(null)
  const [archiveReason, setArchiveReason] = useState('')
  const { message: saved, flash } = useFlash()
  const { page, limit, setPage, resetPage } = usePage()

  const domain = DOMAINS.find((d) => d.kind === activeKind) ?? DOMAINS[0]!

  const listQuery = useLookup(activeKind, { page, limit, includeArchived: includeArchived || undefined })
  const rows = listQuery.data?.rows ?? []

  const create = useCreateLookup(activeKind)
  const update = useUpdateLookup(activeKind)
  const archive = useArchiveLookup(activeKind)
  const unarchive = useUnarchiveLookup(activeKind)
  const lifecycleMutation = lifecycle?.verb === 'unarchive' ? unarchive : archive

  function openCreate() {
    setForm(emptyForm())
    setDialog({ mode: 'create' })
  }

  function openEdit(row: LookupRow) {
    setForm(formOf(row))
    setDialog({ mode: 'edit', row })
  }

  function submit() {
    const payload = payloadFor(domain, form)
    if (dialog?.mode === 'edit' && dialog.row) {
      // Nationality codes are external ISO identifiers and stay fixed on an existing row;
      // every other lookup is identified by its row id and displayed name.
      const { code: _omitted, ...input } = payload
      update.mutate(
        { id: dialog.row.id, input },
        { onSuccess: (row) => { setDialog(null); flash(`تم تعديل «${row.name_ar}»`) } },
      )
      return
    }
    create.mutate(payload, {
      onSuccess: (row) => { setDialog(null); flash(`تمت إضافة «${row.name_ar}» إلى ${domain.label}`) },
    })
  }

  function openLifecycle(verb: 'archive' | 'unarchive', row: LookupRow) {
    setArchiveReason('')
    setLifecycle({ verb, row })
  }

  function confirmLifecycle() {
    if (!lifecycle) return
    const { verb, row } = lifecycle
    lifecycleMutation.mutate(
      // A blank reason crosses the wire as null, never as an empty string the audit keeps.
      { id: row.id, reason: archiveReason.trim() || null },
      { onSuccess: (saved) => { setLifecycle(null); flash(verb === 'archive' ? `أُرشفت «${saved.name_ar}»` : `أُعيدت «${saved.name_ar}» من الأرشيف`) } },
    )
  }

  // ── columns ──────────────────────────────────────────────────────────────

  const cols: Col<LookupRow>[] = [
    ...(domain.kind === 'nationalities'
      ? [{ key: 'code', header: 'الرمز', width: '120px', sticky: true, render: (r: LookupRow) => <Code>{r.code}</Code> } as Col<LookupRow>]
      : []),
    {
      key: 'name', header: domain.nameLabel, render: (r) => (
        <span className="flex items-center gap-1.5 flex-wrap">
          <span className={r.archived_at ? 'font-bold text-slate-400' : 'font-bold text-slate-800'}>{r.name_ar}</span>
          {r.archived_at && <Badge tone="slate" dot>مؤرشف</Badge>}
        </span>
      ),
    },
    ...(domain.hasNameEn
      ? [{
          key: 'nameEn', header: 'التسمية بالإنجليزية',
          render: (r: LookupRow) => r.name_en ? <Code className="text-slate-500">{r.name_en}</Code> : <Dash />,
        } as Col<LookupRow>]
      : []),
    ...(domain.kind === 'banks'
      ? [{
          key: 'swift', header: 'رمز السويفت', sub: 'BIC',
          render: (r: LookupRow) => r.swift ? <Code>{r.swift}</Code> : <Dash />,
        } as Col<LookupRow>]
      : []),
    ...(domain.kind === 'allowance-types'
      ? [
          {
            key: 'kind', header: 'طبيعة البند', align: 'center',
            render: (r: LookupRow) => r.kind
              ? <Badge tone={ALLOWANCE_KIND_TONE[r.kind]} dot>{ALLOWANCE_KIND_LABEL_AR[r.kind]}</Badge>
              : <Dash />,
          } as Col<LookupRow>,
          {
            key: 'taxable', header: 'المعالجة الضريبية',
            render: (r: LookupRow) => r.taxable === undefined ? <Dash />
              : <Badge tone={r.taxable ? 'amber' : 'slate'}>{r.taxable ? 'خاضع للضريبة' : 'غير خاضع للضريبة'}</Badge>,
          } as Col<LookupRow>,
          {
            key: 'prorated', header: 'التناسب مع المدة',
            render: (r: LookupRow) => r.prorated === undefined ? <Dash />
              : <Badge tone={r.prorated ? 'blue' : 'slate'}>{r.prorated ? 'يتناسب مع المدة' : 'لا يتناسب'}</Badge>,
          } as Col<LookupRow>,
        ]
      : []),
    ...(domain.kind === 'settlement-categories'
      ? [{
          key: 'sign', header: 'اتجاه السطر', align: 'center',
          render: (r: LookupRow) => r.sign === undefined ? <Dash />
            : <Badge tone={r.sign === -1 ? 'red' : 'emerald'} dot>{r.sign === -1 ? 'يُخصم' : 'يُضاف'}</Badge>,
        } as Col<LookupRow>]
      : []),
    {
      key: 'usage', header: 'عدد مرات الاستخدام', sub: 'صفوف حيّة تشير إليه', numeric: true,
      render: (r) => <Num kind="int" bold value={r.usage_count} />,
    },
    {
      key: 'actions', header: '', align: 'center', width: '90px', render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <IconButton icon={<Pencil className="w-3.5 h-3.5" />} onClick={() => openEdit(r)} title="تعديل" />
          {r.archived_at ? (
            <IconButton icon={<ArchiveRestore className="w-3.5 h-3.5" />} onClick={() => openLifecycle('unarchive', r)} title="إلغاء الأرشفة" aria-label={`إلغاء أرشفة ${r.name_ar}`} />
          ) : (
            <IconButton icon={<Archive className="w-3.5 h-3.5" />} onClick={() => openLifecycle('archive', r)} title="أرشفة" aria-label={`أرشفة ${r.name_ar}`} />
          )}
        </div>
      ),
    },
  ]

  const listError = listQuery.error
  const archivedShown = listQuery.data?.totals.archived_count ?? 0
  const unreferenced = listQuery.data?.totals.unreferenced_count ?? 0

  return (
    <Page
      screen={screen}
      icon={<List className="w-4 h-4" />}
      actions={saved ? (
        <span className="text-emerald-600 text-xs font-semibold flex items-center gap-1">
          <CheckCircle2 className="w-4 h-4" />{saved}
        </span>
      ) : undefined}
      flush
      scroll={false}
    >
      <div className="flex-1 flex min-h-0 min-w-0">
        <SideTabs
          title="مجالات القوائم المرجعية"
          tabs={DOMAINS.map((d) => ({ id: d.kind, label: d.label, icon: d.icon }))}
          active={activeKind}
          onChange={(id) => { setActiveKind(id as LookupKind); resetPage() }}
          footer={
            <div className="space-y-1">
              <div className="text-slate-400 leading-relaxed">
                كل قائمة جدول مستقل بمحرِّره. الأقسام ليست قائمة مرجعية، وأسباب اعتماد العمل الإضافي وبقية الأسباب تُدار من قائمة «الأسباب».
              </div>
            </div>
          }
        />

        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto p-3 space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard
              label="مجالات القوائم المرجعية"
              value={<Num kind="int" value={DOMAINS.length} />}
              icon={<List className="w-4 h-4" />}
              tone="slate"
              context="كل مجال بجدوله وضوابطه"
            />
            <KpiCard
              label={`عناصر ${domain.label}`}
              value={listQuery.data ? <Num kind="int" value={listQuery.data.total_row_count} /> : '—'}
              icon={domain.icon}
              tone="blue"
              context={`${domain.countLabel} — حسب الخادم`}
            />
            <KpiCard
              label="عناصر مؤرشفة ظاهرة"
              value={listQuery.data ? <Num kind="int" value={archivedShown} /> : '—'}
              icon={<EyeOff className="w-4 h-4" />}
              tone="amber"
              context="لا تُطرح في نماذج الإدخال الجديدة"
            />
            <KpiCard
              label="قيم لا يشير إليها شيء"
              value={listQuery.data ? <Num kind="int" value={unreferenced} /> : '—'}
              icon={<Archive className="w-4 h-4" />}
              tone="purple"
              context="قابلة للأرشفة دون نقاش"
            />
          </div>

          {listError && (
            <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر قراءة هذه القائمة المرجعية">
              {listError.messageAr || listError.messageEn}
            </Callout>
          )}

          {domain.kind === 'banks' && (
            <Callout tone="amber" title="البنوك قائمة مرجعية مغلقة" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
              لا يُسمح بإدخال اسم بنك كنص حر عند تعريف قناة الصرف أو الآيبان لأي موظف — يجب الاختيار من هذه القائمة فقط، ورمز البنك الدولي مُتحقَّق منه في الخادم. ورمز السويفت المسجَّل هنا هو ما يُكتب على ملف الموظف عند اختيار البنك؛ لا يُدخله المستخدم في شاشة الموظف.
            </Callout>
          )}

          {domain.kind === 'exchange-houses' && (
            <Callout tone="amber" title="شركات الصرافة قائمة مرجعية مغلقة" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
              قناة «الحوالة عبر شركة صرافة» تُختار من هذه القائمة في ملف الموظف (E-2) ولا تُكتب بنص حر؛ ويُحفظ اسم الشركة كما هو وقت الحفظ مع سجل الصرف، فتبقى تعليمة دفع سابقة مفهومة حتى لو عُدِّل الاسم هنا لاحقاً.
            </Callout>
          )}

          <Card
            title={domain.label}
            icon={domain.icon}
            refId={domain.refId}
            actions={
              <div className="flex items-center gap-3">
                <Checkbox
                  label="إظهار المؤرشفة"
                  checked={includeArchived}
                  onChange={(e) => { setIncludeArchived(e.target.checked); resetPage() }}
                />
                <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>إضافة عنصر</Button>
              </div>
            }
            footer={
              <span className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-slate-500">{domain.note}</span>
                {listQuery.data && (
                  <span className="flex items-center gap-3">
                    <RowCount n={listQuery.data.total_row_count} label={domain.countLabel} />
                    <Pager
                      page={page}
                      limit={limit}
                      totalRowCount={listQuery.data.total_row_count}
                      onPage={setPage}
                    />
                  </span>
                )}
              </span>
            }
          >
            {listError ? (
              <Callout tone="slate" title="القائمة غير متاحة للاطّلاع">
                هذه ليست قائمة فارغة — الخادم رفض القراءة. لا تُضف قيمة جديدة قبل الاطّلاع على الموجود، فالتكرار هو ما وُجدت القائمة المرجعية لمنعه.
              </Callout>
            ) : (
              <DataTable
                cols={cols}
                rows={rows}
                rowKey={(r) => r.id}
                rowTone={(r) => r.archived_at ? 'muted' : undefined}
                totals={listQuery.data?.totals}
                totalRowCount={listQuery.data?.total_row_count}
                empty={listQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد عناصر في هذه القائمة'}
              />
            )}
          </Card>
        </div>
      </div>

      {/* ── add / edit one value ─────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.a6.lookupDialog}
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={`${dialog?.mode === 'edit' ? 'تعديل عنصر في' : 'إضافة عنصر إلى'} «${domain.label}»`}
        icon={dialog?.mode === 'edit' ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
        refId={domain.refId}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>إلغاء</Button>
            <Button variant="primary" onClick={submit} disabled={create.isPending || update.isPending}>حفظ</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          {domain.kind === 'nationalities' && <Field
            label="الرمز"
            required={dialog?.mode !== 'edit'}
            hint={dialog?.mode === 'edit' ? 'الرمز ثابت — يُصحَّح بأرشفة الصفّ وإنشاء بديله' : 'رمز الجنسية المعتمد دولياً'}
          >
            {dialog?.mode === 'edit'
              ? <Input data-testid={TESTIDS.a6.lookupCode} value={form.code} readOnly className="ltr text-left bg-slate-100 text-slate-500" />
              : <Input data-testid={TESTIDS.a6.lookupCode} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} className="ltr text-left" />}
          </Field>}

          <Field label={domain.nameLabel} required>
            <Input data-testid={TESTIDS.a6.lookupName} value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} />
          </Field>

          {domain.hasNameEn && (
            <Field label="التسمية بالإنجليزية">
              <Input data-testid={TESTIDS.a6.lookupNameEn} value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} className="ltr text-left" />
            </Field>
          )}

          {domain.kind === 'banks' && (
            <Field label="رمز السويفت" hint="ثمانية أو أحد عشر محرفاً — أو اتركه فارغاً لبنك يُصرف بالآيبان وحده">
              <Input data-testid="a6-lookup-swift" value={form.swift} onChange={(e) => setForm({ ...form, swift: e.target.value })} className="ltr text-left" />
            </Field>
          )}

          {domain.kind === 'allowance-types' && (
            <>
              <Field label="طبيعة البند" required>
                <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as AllowanceTypeKind })}>
                  <option value="allowance">بدل</option>
                  <option value="reimbursement">استرداد</option>
                  <option value="bonus">مكافأة</option>
                  <option value="deduction">استقطاع</option>
                </Select>
              </Field>
              <Field label="المعالجة الضريبية">
                <Checkbox
                  label="يدخل في وعاء ضريبة الدخل"
                  checked={form.taxable}
                  onChange={(e) => setForm({ ...form, taxable: e.target.checked })}
                />
              </Field>
              <Field label="التناسب مع المدة">
                <Checkbox
                  label="الشهر الجزئي يستحق جزءاً من القيمة"
                  checked={form.prorated}
                  onChange={(e) => setForm({ ...form, prorated: e.target.checked })}
                />
              </Field>
            </>
          )}

          {domain.kind === 'settlement-categories' && (
            <Field label="اتجاه السطر" required hint="إشارة موجبة تُضاف إلى المخالصة وسالبة تُخصم منها">
              <Select data-testid="a6-create-sign" value={form.sign} onChange={(e) => setForm({ ...form, sign: e.target.value === '-1' ? '-1' : '1' })}>
                <option value="1">يُضاف</option>
                <option value="-1">يُخصم</option>
              </Select>
            </Field>
          )}
        </div>

        {(create.isError || update.isError) && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الحفظ">
            {(create.error ?? update.error)?.messageAr || (create.error ?? update.error)?.messageEn}
          </Callout>
        )}
      </Modal>

      {/* ── archive / unarchive: the only way a value leaves a dropdown, and the way back (INV-10) ── */}
      <Modal
        open={lifecycle !== null}
        onClose={() => setLifecycle(null)}
        title={lifecycle?.verb === 'unarchive' ? 'إلغاء أرشفة قيمة من القائمة المرجعية' : 'أرشفة قيمة من القائمة المرجعية'}
        icon={lifecycle?.verb === 'unarchive' ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
        refId="INV-10 · PD-43"
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLifecycle(null)}>تراجع</Button>
            {lifecycle?.verb === 'unarchive' ? (
              <Button variant="primary" icon={<ArchiveRestore className="w-3.5 h-3.5" />} onClick={confirmLifecycle} disabled={lifecycleMutation.isPending}>
                تأكيد إلغاء الأرشفة
              </Button>
            ) : (
              <Button variant="danger" icon={<Archive className="w-3.5 h-3.5" />} onClick={confirmLifecycle} disabled={lifecycleMutation.isPending}>
                تأكيد الأرشفة
              </Button>
            )}
          </>
        }
      >
        {lifecycle?.verb === 'unarchive' ? (
          <Callout tone="blue" title="إلغاء الأرشفة يعيد القيمة إلى القوائم" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
            تعود القيمة إلى الظهور في نماذج الإدخال الجديدة كما كانت؛ لا يتغير شيء آخر في الصفّ، ويُسجَّل الإجراء في محضر التدقيق.
          </Callout>
        ) : (
          <Callout tone="amber" title="الأرشفة تُخرج القيمة من القوائم ولا تمسّ الصفّ" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
            الصفّ يبقى كما هو وكل إشارة سابقة إليه تظل صالحة؛ ما يتوقف هو طرحه في نماذج الإدخال الجديدة. يبقى ظاهراً هنا عبر «إظهار المؤرشفة» ويمكن إلغاء أرشفته لاحقاً.
          </Callout>
        )}

        {lifecycle && (
          <div className="grid grid-cols-3 gap-3">
            <Stat label="القيمة" value={lifecycle.row.name_ar} />
            {domain.kind === 'nationalities' && <Stat label="الرمز" value={<Code>{lifecycle.row.code}</Code>} />}
            <Stat
              label="صفوف حيّة تشير إليها"
              value={<Num kind="int" bold tone={lifecycle.row.usage_count > 0 ? 'bad' : 'plain'} value={lifecycle.row.usage_count} />}
            />
          </div>
        )}

        {lifecycle?.verb === 'archive' && lifecycle.row.usage_count > 0 && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="هذه القيمة مستخدمة الآن">
            الصفوف الحيّة التي تشير إليها تبقى صالحة بعد الأرشفة؛ ما يُمنع هو ربط صفّ جديد بها.
          </Callout>
        )}

        <Field label="السبب" hint="اختياري — يُسجَّل في محضر التدقيق متى أُدخل">
          <Textarea
            value={archiveReason}
            onChange={(e) => setArchiveReason(e.target.value)}
            placeholder={lifecycle?.verb === 'unarchive' ? 'مثال: عاد الفرع إلى العمل' : 'مثال: أُغلق الفرع ولم يعد يُصرف من خلاله'}
          />
        </Field>

        {lifecycle?.row.archived_at && (
          <div className="text-[11px] text-slate-500">
            أُرشفت في <Code>{fmtDateTime(lifecycle.row.archived_at)}</Code>
          </div>
        )}

        {lifecycleMutation.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title={lifecycle?.verb === 'unarchive' ? 'رفض الخادم إلغاء الأرشفة' : 'رفض الخادم الأرشفة'}>
            {lifecycleMutation.error.messageAr || lifecycleMutation.error.messageEn}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
