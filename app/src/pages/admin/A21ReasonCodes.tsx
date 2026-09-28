import { useState } from 'react'
import { TESTIDS } from '../../testids'
import { MessageSquareText, Plus, AlertTriangle, ShieldAlert, CheckCircle2 } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Select, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import { useFlash } from '../../lib/use-flash'
import { useMe } from '../../api/auth'
import { useCreateReasonCode, useReasonCodes, type ReasonCodeRow } from '../../api/identity'
import { usePage } from '../../api/query-plumbing'
import { reasonDomainLabel } from '../../lib/reason-domains'

/**
 * A-21 «رموز الأسباب» — R2-008 (rules-engine QA run 02, PD-570). `reason_code`
 * (migration 0004) has had `GET/POST /reason-codes` and the `audit.reason_code.read`/
 * `.create` permission pair since phase 0; no screen ever read or wrote them. A-17's
 * create dialog reads `useReasonCodes('overtime_authorization')`, a domain nothing
 * seeds (`packages/seed-data`'s five domains and phase 1/5/6's own loaders cover
 * everything EXCEPT it), so A-17 was permanently unusable until an owner-supplied
 * vocabulary exists and someone can enter it.
 *
 * PRD.md:1249/:2095 list reason codes among the lookups "managed from their own
 * screens" — configurable, not fixed. But `A06Lookups.tsx`'s own header comment
 * already documents, deliberately, that reason codes are NOT one of A-06's seven
 * lookup tabs ("ليست قوائم مرجعية ولها مصادرها الخاصة" — not a lookup, has its own
 * source). This screen IS that own source, standing alone rather than folded into
 * A-06, respecting that documented boundary.
 *
 * List + create only: the server has no edit/archive route for `reason_code` (only
 * `list()`/`create()` in `reason-code.controller.ts`), so this screen adds no write
 * beyond what the API already offers — an unwanted row is superseded by a new code,
 * the same way `A06Lookups.tsx`'s own `code` field is immutable once created.
 *
 * `domain` has no `CHECK` in migration 0004 (`db/seed/p5/reason-codes.ts`'s header
 * records the same finding) — it is deliberately open vocabulary, so the create
 * form offers every domain the product's own `useReasonCodes('<domain>')` call
 * sites and seed loaders actually use, plus «أخرى» for anything not yet listed here.
 *
 * PD-571 (owner decision, 27 Sep 2026): A-21 stays the dedicated editor for OT-authorisation
 * reasons, which may grow OT-specific fields. The `ss` and `advance` domains moved to A-6's
 * reference lists («أسباب الضمان الاجتماعي» / «أسباب السلف»), so they are not offered
 * here and the server refuses them on `POST /reason-codes`; their rows still show in the
 * unfiltered list, labelled with where they are edited.
 */

/** Every domain the codebase itself reads reason codes for, or seeds them into —
 *  enumerated from the code, not invented. Kept as one table so the day a new
 *  `useReasonCodes('<domain>')` call site lands, this list is the one place to add
 *  its Arabic label and citation. */
const KNOWN_DOMAINS: ReadonlyArray<{ value: string; label: string; source: string }> = [
  { value: 'attendance_correction', label: reasonDomainLabel('attendance_correction'), source: 'seed-data REASON_CODES RC-01…06 · T-1/T-2/T-3/T-6/T-7/T-8' },
  { value: 'settlement', label: reasonDomainLabel('settlement'), source: 'seed-data REASON_CODES RC-07' },
  { value: 'deduction', label: reasonDomainLabel('deduction'), source: 'seed-data REASON_CODES RC-08' },
  { value: 'closure', label: reasonDomainLabel('closure'), source: 'seed-data REASON_CODES RC-09 · p1 RC-C1…C5' },
  { value: 'billing', label: reasonDomainLabel('billing'), source: 'seed-data REASON_CODES RC-10 · B-2/B-6' },
  { value: 'identity_merge', label: reasonDomainLabel('identity_merge'), source: 'p1/reason-codes.ts RC-M1…M3 · E-5/E-3' },
  { value: 'payroll', label: reasonDomainLabel('payroll'), source: 'p5/reason-codes.ts RC-P01…P12 · P-2/P-4/P-10/P-11' },
  { value: 'workflow', label: reasonDomainLabel('workflow'), source: 'p6/reason-codes.ts RC-W1…W4 · C-1/C-2' },
  { value: 'close', label: reasonDomainLabel('close'), source: 'p6/reason-codes.ts RC-CL1…CL3 · P-11' },
  { value: 'overtime_authorization', label: reasonDomainLabel('overtime_authorization'), source: 'A-17 — لا رموز مزروعة بعد (R2-008)' },
]

/** PD-571: the reason domains A-6 edits. Labelled here, never offered. */
const LOOKUP_MANAGED_DOMAINS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'ss', label: reasonDomainLabel('ss') },
  { value: 'advance', label: reasonDomainLabel('advance') },
]
const CUSTOM_DOMAIN = '__custom__'

type FormState = {
  domain: string
  customDomain: string
  code: string
  name_ar: string
  name_en: string
  requires_note: boolean
  requires_approval: boolean
}

const emptyForm = (defaultDomain?: string): FormState => ({
  domain: defaultDomain ?? KNOWN_DOMAINS[0]!.value,
  customDomain: '',
  code: '',
  name_ar: '',
  name_en: '',
  requires_note: false,
  requires_approval: false,
})

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [domainFilter, setDomainFilter] = useState<string>('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const { page, limit, setPage, resetPage } = usePage()
  const { message: saved, flash } = useFlash()

  const meQuery = useMe()
  const canCreate = meQuery.data?.permissions?.includes('audit.reason_code.create') ?? false

  const listQuery = useReasonCodes(domainFilter || undefined, { page, limit })
  const rows = listQuery.data?.rows ?? []
  const create = useCreateReasonCode()

  const domainLabel = (value: string) => reasonDomainLabel(value)
  const customDomain = form.customDomain.trim()
  const customIsLookupManaged =
    form.domain === CUSTOM_DOMAIN && LOOKUP_MANAGED_DOMAINS.some((d) => d.value === customDomain)

  function openCreate() {
    setForm(emptyForm(domainFilter || undefined))
    setDialogOpen(true)
  }

  function submit() {
    const domain = form.domain === CUSTOM_DOMAIN ? form.customDomain.trim() : form.domain
    if (!domain || !form.code.trim() || !form.name_ar.trim() || customIsLookupManaged) return
    create.mutate(
      {
        domain,
        code: form.code.trim(),
        name_ar: form.name_ar.trim(),
        name_en: form.name_en.trim() || null,
        requires_note: form.requires_note,
        requires_approval: form.requires_approval,
      },
      {
        onSuccess: (row) => {
          setDialogOpen(false)
          flash(`تمت إضافة «${row.name_ar}» إلى نطاق ${domainLabel(row.domain)}`)
        },
      },
    )
  }

  const cols: Col<ReasonCodeRow>[] = [
    { key: 'domain', header: 'النطاق', width: '220px', render: (r) => <Badge tone="slate">{domainLabel(r.domain)}</Badge> },
    { key: 'code', header: 'الرمز', width: '120px', render: (r) => <Code>{r.code}</Code> },
    { key: 'name_ar', header: 'التسمية بالعربية', render: (r) => <span className="font-bold text-slate-800">{r.name_ar}</span> },
    {
      key: 'name_en', header: 'التسمية بالإنجليزية',
      render: (r) => r.name_en ? <Code className="text-slate-500">{r.name_en}</Code> : <span className="text-slate-300">—</span>,
    },
    {
      key: 'requires_note', header: 'يتطلب ملاحظة', align: 'center',
      render: (r) => <Badge tone={r.requires_note ? 'amber' : 'slate'}>{r.requires_note ? 'نعم' : 'لا'}</Badge>,
    },
    {
      key: 'requires_approval', header: 'يتطلب اعتماداً إضافياً', align: 'center',
      render: (r) => <Badge tone={r.requires_approval ? 'red' : 'slate'}>{r.requires_approval ? 'نعم' : 'لا'}</Badge>,
    },
  ]

  const listError = listQuery.error

  return (
    <Page
      screen={screen}
      icon={<MessageSquareText className="w-4 h-4" />}
      actions={saved ? (
        <span data-testid={TESTIDS.toast} className="text-emerald-600 text-xs font-semibold flex items-center gap-1">
          <CheckCircle2 className="w-4 h-4" />{saved}
        </span>
      ) : undefined}
    >
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <KpiCard
          label="نطاقات الأسباب المعروفة"
          value={<Num kind="int" value={KNOWN_DOMAINS.length} />}
          icon={<MessageSquareText className="w-4 h-4" />}
          tone="slate"
          context="عدّدت من مواقع استدعاء useReasonCodes في الكود، لا من تخيّل"
        />
        <KpiCard
          label="عناصر النطاق الحالي"
          value={listQuery.data ? <Num kind="int" value={listQuery.data.total_row_count} /> : '—'}
          icon={<MessageSquareText className="w-4 h-4" />}
          tone="blue"
          context={domainFilter ? domainLabel(domainFilter) : 'كل النطاقات'}
        />
      </div>

      {listError && (
        <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر قراءة الكتالوج">
          {listError.messageAr || listError.messageEn}
        </Callout>
      )}

      <Callout tone="amber" title="لا تعديل ولا أرشفة" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
        الخادم يوفّر القراءة والإضافة فقط لهذا الجدول؛ رمز أُدخل خطأً يُستبدَل برمز جديد بدلاً من تعديله (كما يفعل الرمز في «القوائم المرجعية» A-6).
      </Callout>

      <Callout tone="blue" title="أسباب الضمان الاجتماعي وأسباب السلف ليست هنا">
        تُدار هاتان القائمتان من «القوائم المرجعية» (A-6) — إضافةً وتعديلاً وأرشفة. هذه الشاشة مخصّصة لأسباب اعتماد العمل الإضافي وبقية رموز الأسباب.
      </Callout>

      <Card
        title="رموز الأسباب"
        icon={<MessageSquareText className="w-4 h-4" />}
        refId="0004 · PD-570"
        actions={
          <div className="flex items-center gap-3">
            <Select
              data-testid={TESTIDS.a21.domainFilter}
              value={domainFilter}
              onChange={(e) => { setDomainFilter(e.target.value); resetPage() }}
              aria-label="تصفية حسب النطاق"
            >
              <option value="">كل النطاقات</option>
              {KNOWN_DOMAINS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </Select>
            {canCreate && (
              <Button data-testid={TESTIDS.a21.addReason} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>إضافة رمز</Button>
            )}
          </div>
        }
        footer={
          listQuery.data && (
            <span className="flex items-center justify-between gap-3 flex-wrap">
              <RowCount n={listQuery.data.total_row_count} label="رمز سبب" />
              <Pager data-testid={TESTIDS.a21.pager} page={page} limit={limit} totalRowCount={listQuery.data.total_row_count} onPage={setPage} />
            </span>
          )
        }
      >
        <DataTable rowTestId={TESTIDS.a21.row}
          cols={cols}
          rows={rows}
          rowKey={(r) => `${r.domain}:${r.code}`}
          totalRowCount={listQuery.data?.total_row_count}
          empty={listQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد رموز أسباب في هذا النطاق بعد'}
        />
      </Card>

      <Modal
        data-testid={TESTIDS.a21.createDialog}
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="إضافة رمز سبب"
        icon={<Plus className="w-4 h-4" />}
        refId="0004 · PD-570"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setDialogOpen(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.a21.save} variant="primary" onClick={submit} disabled={create.isPending || customIsLookupManaged}>حفظ</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="النطاق" required>
            <Select data-testid={TESTIDS.a21.domain} value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })}>
              {KNOWN_DOMAINS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              <option value={CUSTOM_DOMAIN}>أخرى…</option>
            </Select>
          </Field>
          {form.domain === CUSTOM_DOMAIN && (
            <Field label="نطاق آخر" required hint="حروف وأرقام لاتينية وشرطة سفلية — يطابق ما تقرأه الشاشة بـ useReasonCodes('...')">
              <Input data-testid={TESTIDS.a21.customDomain} value={form.customDomain} onChange={(e) => setForm({ ...form, customDomain: e.target.value })} className="ltr text-left" />
              {customIsLookupManaged && (
                <span className="text-red-600 text-xs">هذا النطاق يُدار من «القوائم المرجعية» (A-6) — أضِف السبب من هناك.</span>
              )}
            </Field>
          )}
          <Field label="الرمز" required hint="حروف وأرقام لاتينية، فريد داخل النطاق">
            <Input data-testid={TESTIDS.a21.code} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="ltr text-left" />
          </Field>
          <Field label="التسمية بالعربية" required>
            <Input data-testid={TESTIDS.a21.nameAr} value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} />
          </Field>
          <Field label="التسمية بالإنجليزية">
            <Input data-testid={TESTIDS.a21.nameEn} value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} className="ltr text-left" />
          </Field>
          <Field label="يتطلب ملاحظة">
            <Checkbox data-testid={TESTIDS.a21.requiresNote} label="لا يكتمل الاستخدام دون ملاحظة" checked={form.requires_note} onChange={(e) => setForm({ ...form, requires_note: e.target.checked })} />
          </Field>
          <Field label="يتطلب اعتماداً إضافياً">
            <Checkbox data-testid={TESTIDS.a21.requiresApproval} label="فعل حسّاس — يحتاج معتمِداً ثانياً" checked={form.requires_approval} onChange={(e) => setForm({ ...form, requires_approval: e.target.checked })} />
          </Field>
        </div>

        {create.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الحفظ">
            {create.error.messageAr || create.error.messageEn}
          </Callout>
        )}
      </Modal>
    </Page>
  )
}
