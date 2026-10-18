import { useState } from 'react'
import { Scale, Plus, TrendingUp, TrendingDown, Pencil } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Select, Input, ReadOnly, Textarea } from '../../ui/Field'
import { PersonPicker } from '../../ui/PersonPicker'
import { Modal } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { usePersons } from '../../api/identity'
import { messageOf } from '../../lib/api-errors'
import { useLookup } from '../../api/lookups'
import { useAssembledPayslip, usePayrollPeriods } from '../../api/payroll'
import {
  useCreateSettlementComponent,
  useSettlementComponents,
  useUpdateSettlementComponent,
  useSettlementComponentDecision,
  usePayrollTransmittedDifferences,
} from '../../api/settlements'
import { TESTIDS } from '../../testids'
import type { SettlementCategoryRow } from '@tajwal/contracts'
import { currentPeriod, shiftPeriod } from '../../lib/business-date'
import type { ScreenDef } from '../../nav/screens'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { PAYSLIP_LINE_TYPE_AR } from './P04/vocab'

/**
 * A decimal string → the 4-dp money string the contracts require, by STRING
 * surgery only (INV-5): no `Number()`, no `.toFixed()`. The SIGN is meaningful —
 * `('40', -1)` ⇒ `'-40.0000'` (فروقات are ±).
 */
function toMoney4(value: string, sign: 1 | -1 = 1): string {
  const raw = value.replace(/[,\s]/g, '')
  const negative = raw.startsWith('-') || sign === -1
  const unsigned = raw.replace(/^[+-]/, '')
  const [wholeRaw, fracRaw = ''] = unsigned.split('.')
  const whole = (wholeRaw ?? '').replace(/\D/g, '') || '0'
  const frac = `${fracRaw.replace(/\D/g, '')}0000`.slice(0, 4)
  return `${negative ? '-' : ''}${whole}.${frac}`
}

/** The list row as the page renders it — the wire's `settlement_component` line. */
type ComponentView = {
  id: string
  personId: string
  categoryId: string | null
  amount: string
  period: string
  reason: string | null
  lineType: string
  /** `null` for a row this page just created (not yet read back from the wire). */
  payable: boolean | null
  local: boolean
  status: 'pending' | 'approved' | 'cancelled'
  readOnly: boolean
  differenceId: string | null
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()
  const personsQuery = usePersons(OPTION_PAGE)
  const categoriesQuery = useLookup('settlement-categories', OPTION_PAGE)
  const [personFilter, setPersonFilter] = useState('all')
  const [periodFilter, setPeriodFilter] = useState('all')
  const componentsQuery = useSettlementComponents({
    person: personFilter === 'all' ? undefined : personFilter,
    period: periodFilter === 'all' ? undefined : periodFilter,
    page,
    limit,
  })
  const carriedDifferencesQuery = usePayrollTransmittedDifferences()
  // The periods endpoint defaults to the current month. P-7 permits retroactive
  // target periods, so use its served data floor to load the full payroll window.
  const periodsProbeQuery = usePayrollPeriods()
  const earliestPayrollMonth = periodsProbeQuery.data?.earliest_year_month
  const periodsQuery = usePayrollPeriods(
    earliestPayrollMonth && earliestPayrollMonth < currentPeriod()
      ? { from: earliestPayrollMonth, to: shiftPeriod(currentPeriod(), 1) }
      : { from: currentPeriod(), to: shiftPeriod(currentPeriod(), 1) },
  )
  const create = useCreateSettlementComponent()
  const update = useUpdateSettlementComponent()
  const approve = useSettlementComponentDecision('approve')
  const cancel = useSettlementComponentDecision('cancel')
  const [decision, setDecision] = useState<{ row: ComponentView; action: 'approve' | 'cancel' } | null>(null)
  const [decisionReason, setDecisionReason] = useState('')

  const persons = personsQuery.data?.rows ?? []
  const categories = (categoriesQuery.data?.rows ?? []) as SettlementCategoryRow[]
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const personName = new Map(persons.map((p) => [p.id, p.name_ar]))

  const [openNew, setOpenNew] = useState(false)
  const [editTarget, setEditTarget] = useState<ComponentView | null>(null)
  const [createdRows, setCreatedRows] = useState<ComponentView[]>([])
  const [toast, setToast] = useState('')

  const [fPerson, setFPerson] = useState('')
  const [fCategory, setFCategory] = useState('')
  const [fSign, setFSign] = useState<'+' | '-'>('+')
  const [fAmount, setFAmount] = useState('')
  const [fPeriod, setFPeriod] = useState(() => currentPeriod())
  const [fReason, setFReason] = useState('')
  const [fDifferenceId, setFDifferenceId] = useState('')

  const effectivePerson = fPerson || persons[0]?.id || ''
  const effectiveCategory = fCategory || categories[0]?.id || ''
  const carriedDifferences = carriedDifferencesQuery.data?.rows ?? []
  const selectableDifferences = carriedDifferences.filter((row) =>
    row.status === 'acknowledged'
      && row.carry_status === 'acknowledged'
      && row.person_id === effectivePerson
      && row.period_ref < fPeriod,
  )

  // The component is written ON a payslip; the assembled السلب is the read that
  // names one. Fetched only while the create form is open (no stray read on mount).
  const assembledQuery = useAssembledPayslip(
    openNew ? effectivePerson || null : null,
    openNew ? fPeriod || null : null,
  )
  const payslipId = assembledQuery.data?.primary_payslip_id ?? assembledQuery.data?.slips[0]?.id ?? ''

  // The endpoint is already scoped to settlement-component lines; do not filter a
  // pageable response locally or the server totals would describe a different set.
  const wireRows: ComponentView[] = (componentsQuery.data?.rows ?? []).map((r) => ({
      id: r.id,
      personId: r.person_id,
      categoryId: r.adjustment_status === 'pending' ? r.adjustment_request?.settlement_category_id ?? r.settlement_category_id : r.settlement_category_id,
      amount: r.adjustment_status === 'pending' ? r.adjustment_request?.amount ?? r.amount : r.amount,
      period: r.period_ref,
      reason: r.adjustment_request?.reason ?? r.adjustment_reason ?? null,
      lineType: r.line_type,
      payable: r.payable,
      local: false,
      status: r.adjustment_status ?? 'approved',
      readOnly: r.read_only ?? false,
      differenceId: r.payroll_transmitted_difference_id ?? null,
    }))

  const byId = new Map<string, ComponentView>()
  for (const row of [...createdRows, ...wireRows]) byId.set(row.id, row)
  const visible = Array.from(byId.values())

  const periodOptions = Array.from(new Set([
    currentPeriod(),
    ...(periodsQuery.data?.rows ?? periodsProbeQuery.data?.rows ?? []).map((row) => row.year_month),
    ...visible.map((r) => r.period),
  ])).sort()
  const positives = componentsQuery.data?.totals?.positive_count ?? 0
  const negatives = componentsQuery.data?.totals?.negative_count ?? 0
  const total = componentsQuery.data?.total_row_count ?? 0

  function flash(message: string) {
    setToast(message)
    setTimeout(() => setToast(''), 2500)
  }

  function resetForm() {
    setFPerson('')
    setFCategory('')
    setFSign('+')
    setFAmount('')
    setFPeriod(currentPeriod())
    setFReason('')
    setFDifferenceId('')
  }

  function submitNew() {
    if (!effectivePerson || !effectiveCategory || !fReason.trim()) return
    const body = {
      payslip_id: payslipId,
      settlement_category_id: effectiveCategory,
      amount: toMoney4(fAmount, fSign === '-' ? -1 : 1),
      target_period: fPeriod,
      reason: fReason.trim(),
      ...(fDifferenceId ? { payroll_transmitted_difference_id: fDifferenceId } : {}),
    }
    create.mutate(body, {
      onSuccess: (reply) => {
        setCreatedRows((rows) => [{
          id: reply.id,
          personId: effectivePerson,
          categoryId: effectiveCategory,
          amount: body.amount,
          period: body.target_period,
          reason: body.reason,
          lineType: 'settlement_component',
          payable: null,
          local: true,
          status: 'pending',
          readOnly: false,
          differenceId: fDifferenceId || null,
        }, ...rows])
        setOpenNew(false)
        resetForm()
        flash('تم إنشاء التسوية كمسوّدة')
      },
    })
  }

  function startEdit(row: ComponentView) {
    update.reset()
    setEditTarget(row)
    setFCategory(row.categoryId ?? '')
    setFSign(row.amount.startsWith('-') ? '-' : '+')
    setFAmount(row.amount.replace(/^-/, ''))
    setFPeriod(row.period)
    setFReason(row.reason ?? '')
  }

  function submitEdit() {
    if (!editTarget || !fCategory || !fReason.trim()) return
    update.mutate(
      {
        id: editTarget.id,
        body: {
          settlement_category_id: fCategory,
          amount: toMoney4(fAmount, fSign === '-' ? -1 : 1),
          target_period: fPeriod,
          reason: fReason.trim(),
        },
      },
      {
        onSuccess: () => {
          setCreatedRows((rows) => rows.map((r) => (r.id === editTarget.id
            ? { ...r, categoryId: fCategory, amount: toMoney4(fAmount, fSign === '-' ? -1 : 1), period: fPeriod, reason: fReason.trim(), local: true, status: 'pending' }
            : r)))
          setEditTarget(null)
          resetForm()
          flash('تم تحديث التسوية')
        },
      },
    )
  }

  const cols: Col<ComponentView>[] = [
    {
      key: 'emp',
      header: 'الموظف',
      render: (r) => (
        <div>
          <div className="font-bold text-slate-800">{personName.get(r.personId) ?? '—'}</div>
        </div>
      ),
    },
    {
      key: 'cat',
      header: 'الفئة',
      render: (r) => <Badge tone={(categoryById.get(r.categoryId ?? '')?.sign ?? 1) < 0 ? 'red' : 'blue'}>{categoryById.get(r.categoryId ?? '')?.name_ar ?? '—'}</Badge>,
    },
    { key: 'amount', header: 'المبلغ ±', numeric: true, render: (r) => <Num value={r.amount} kind="money" bold /> },
    { key: 'period', header: 'الفترة المستهدفة', render: (r) => <Code>{r.period}</Code> },
    { key: 'carried', header: 'فرق مُرحّل', render: (r) => r.differenceId
      ? <Badge data-testid={TESTIDS.p7.linkedDifference} tone="blue">مرتبط بفرق تحويل سابق</Badge>
      : <span className="text-slate-400">—</span> },
    { key: 'type', header: 'النوع', render: (r) => <Badge tone="slate">{PAYSLIP_LINE_TYPE_AR[r.lineType as keyof typeof PAYSLIP_LINE_TYPE_AR]}</Badge> },
    {
      key: 'status',
      header: 'الحالة',
      render: (r) => <Badge tone={r.status === 'pending' ? 'amber' : r.status === 'approved' ? 'emerald' : 'slate'}>{r.status === 'pending' ? 'بانتظار الاعتماد' : r.status === 'approved' ? 'معتمد' : 'ملغى'}</Badge>,
    },
    { key: 'reason', header: 'السبب', className: 'max-w-[220px] truncate', render: (r) => <span title={r.reason ?? ''}>{r.reason ?? '—'}</span> },
    {
      key: 'act',
      header: 'إجراء',
      align: 'center',
      render: (r) => (
        <div className="flex gap-1">
          {r.readOnly && <Badge tone="slate">نسخة للقراءة فقط</Badge>}
          {!r.readOnly && r.status !== 'cancelled' && <Button data-testid={TESTIDS.p7.edit(r.id)} variant="secondary" icon={<Pencil className="w-3 h-3" />} onClick={() => startEdit(r)}>تعديل</Button>}
          {!r.readOnly && r.status === 'pending' && <Button data-testid={TESTIDS.p7.approve(r.id)} onClick={() => { approve.reset(); setDecisionReason(''); setDecision({ row: r, action: 'approve' }) }}>اعتماد</Button>}
          {!r.readOnly && r.status !== 'cancelled' && <Button data-testid={TESTIDS.p7.cancel(r.id)} onClick={() => { cancel.reset(); setDecisionReason(''); setDecision({ row: r, action: 'cancel' }) }}>إلغاء البند</Button>}
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Scale className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموظف">
            <PersonPicker
              data-testid={TESTIDS.p7.filterPerson}
              value={personFilter === 'all' ? null : personFilter}
              onChange={(next) => { setPersonFilter(next?.id ?? 'all'); resetPage() }}
            />
          </Control>
          <Control label="الفترة">
            <ControlSelect data-testid={TESTIDS.p7.periodFilter} value={periodFilter} onChange={(e) => { setPeriodFilter(e.target.value); resetPage() }}>
              <option value="all">الكل</option>
              {periodOptions.map((p) => <option key={p} value={p}>{p}</option>)}
            </ControlSelect>
          </Control>
          {toast && <Badge tone="emerald" dot>{toast}</Badge>}
        </>
      }
      actions={<Button data-testid={TESTIDS.p7.create} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => { create.reset(); resetForm(); setOpenNew(true) }}>تسوية جديدة</Button>}
    >
      {componentsQuery.isError && (
        <Callout tone="red" className="shrink-0" title="تعذّر جلب التسويات">{messageOf(componentsQuery.error)}</Callout>
      )}

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="صفوف التسويات" value={<Num value={total} kind="int" />} tone="slate" context="الإجمالي المحسوب للخادم" />
        <KpiCard label="بنود موجبة" value={<Num value={positives} kind="int" tone="good" />} icon={<TrendingUp className="w-4 h-4" />} tone="emerald" context="فروقات لصالح العامل (±)" />
        <KpiCard label="بنود سالبة" value={<Num value={negatives} kind="int" tone="bad" />} icon={<TrendingDown className="w-4 h-4" />} tone="red" context="فروقات خصم (±)" />
        <KpiCard label="فئات التعديلات المالية" value={<Num value={categoriesQuery.data?.total_row_count ?? 0} kind="int" />} tone="blue" context="الفئات المعتمدة في المرجعيات" />
      </div>

      <Card
        className="shrink-0"
        title="التسويات والفروقات المصنَّفة"
        icon={<Scale className="w-3.5 h-3.5" />}
        refId="DS-58"
        dense
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={total} label="تسوية" />
            <Pager page={page} limit={limit} totalRowCount={total} onPage={setPage} />
          </div>
        )}
      >
        <p className="text-[11px] text-slate-500 px-3 pt-2">تعديلات مالية لمرة واحدة على راتب الموظف: إضافة أو خصم بفئة ومبلغ وفترة وسبب. لا يؤثر الطلب في الراتب حتى يعتمده مستخدم آخر. تصحيح شهر مغلق يُسجَّل في فترة لاحقة مفتوحة.</p>
        {carriedDifferences.length > 0 && (
          <Callout tone="amber" className="mx-3 mt-2" title="فروقات تحويلات سابقة">
            <div className="space-y-1">
              {carriedDifferences.map((row) => (
                <div key={row.id} data-testid={TESTIDS.p7.transmittedDifference} data-row-key={row.id}>
                  {personName.get(row.person_id) ?? 'عامل'} · {row.period_ref} · {row.signed_delta} · {row.carry_status === 'open' ? 'بانتظار الإقرار' : row.carry_status === 'linked' ? 'مرتبط ببند فروقات لاحق' : row.carry_status === 'superseded' ? 'استُبدل بفرق أحدث' : 'مُقرّ، بانتظار الربط بفروقات'}
                </div>
              ))}
            </div>
          </Callout>
        )}
        <DataTable rowTestId={TESTIDS.p7.row} cols={cols} rows={visible} rowKey={(r) => r.id} totals={componentsQuery.data?.totals} totalRowCount={total} />
      </Card>

      <Modal
        open={openNew}
        onClose={() => setOpenNew(false)}
        title="تسوية جديدة"
        icon={<Scale className="w-4 h-4" />}
        refId="FR-PAY-8"
        footer={
          <>
            <Button onClick={() => setOpenNew(false)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p7.createSubmit} variant="primary" onClick={submitNew} disabled={create.isPending || !effectivePerson || !effectiveCategory || !fReason.trim()}>
              حفظ كمسوّدة
            </Button>
          </>
        }
      >
        <Field label="الموظف">
          <PersonPicker value={effectivePerson || null} onChange={(next) => setFPerson(next?.id ?? '')} />
        </Field>
        <Field label="فرق تحويل سابق — اختياري">
          <Select
            data-testid={TESTIDS.p7.transmittedDifferenceSelect}
            value={fDifferenceId}
            onChange={(event) => {
              const selected = selectableDifferences.find((row) => row.id === event.target.value)
              setFDifferenceId(event.target.value)
              if (selected) {
                setFPerson(selected.person_id)
                setFSign(selected.signed_delta.startsWith('-') ? '-' : '+')
                setFAmount(selected.signed_delta.replace(/^-/, ''))
              }
            }}
          >
            <option value="">بدون ربط فرق مُرحّل</option>
            {selectableDifferences.map((row) => (
              <option key={row.id} value={row.id}>{row.period_ref} · {row.signed_delta}</option>
            ))}
          </Select>
        </Field>
        <Field label="الفئة">
          <Select data-testid={TESTIDS.p7.category} value={effectiveCategory} onChange={(e) => setFCategory(e.target.value)}>
            {categories.length === 0 && <option value="">— لا فئات —</option>}
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name_ar}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="الإشارة">
            <div data-testid={TESTIDS.p7.sign}>
              <Segmented
                value={fSign}
                onChange={setFSign}
                options={[{ value: '+', label: 'إضافة (+)' }, { value: '-', label: 'خصم (−)' }]}
              />
            </div>
          </Field>
          <Field label="المبلغ" className="col-span-2" hint="المبلغ بالدينار حتى أربع خانات عشرية">
            <Input data-testid={TESTIDS.p7.amount} numeric type="number" min={0} step={0.0001} value={fAmount} onChange={(e) => setFAmount(e.target.value)} />
          </Field>
        </div>
        <Field label="الفترة المستهدفة">
          <Select data-testid={TESTIDS.p7.targetPeriod} value={fPeriod} onChange={(e) => setFPeriod(e.target.value)}>
            {periodOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
        </Field>
        <ReadOnly
          label="قسيمة الراتب"
          refId="FR-PAY-7"
          value={payslipId
            ? `${assembledQuery.data?.person_name_ar ?? personName.get(effectivePerson) ?? '—'} · ${assembledQuery.data?.period ?? fPeriod}`
            : <span className="text-[11px] text-amber-700">لا قسيمة مُجمَّعة لهذه الفترة — تُحلّ عند الإنشاء</span>}
        />
        <Field label="السبب" required>
          <Textarea data-testid={TESTIDS.p7.reason} value={fReason} onChange={(e) => setFReason(e.target.value)} placeholder="سبب التسوية…" />
        </Field>
        {create.isError && (
          <Callout tone="red" title="تعذّر إنشاء التسوية">{messageOf(create.error)}</Callout>
        )}
      </Modal>

      <Modal open={!!decision} onClose={() => setDecision(null)} title={decision?.action === 'approve' ? 'اعتماد التعديل المالي' : 'إلغاء التعديل المالي'} footer={<>
        <Button onClick={() => setDecision(null)}>رجوع</Button>
        <Button data-testid={TESTIDS.p7.decisionSubmit} variant="primary" disabled={decisionReason.trim().length < 3 || approve.isPending || cancel.isPending} onClick={() => {
          if (!decision) return
          const mutation = decision.action === 'approve' ? approve : cancel
          mutation.mutate({ id: decision.row.id, reason: decisionReason.trim() }, { onSuccess: () => {
            setCreatedRows(rows => rows.filter(row => row.id !== decision.row.id))
            setDecision(null)
            flash(decision.action === 'approve' ? 'تم اعتماد التعديل المالي' : 'تم إلغاء التعديل المالي')
          } })
        }}>{decision?.action === 'approve' ? 'اعتماد' : 'إلغاء البند'}</Button>
      </>}>
        <ReadOnly label="المبلغ" value={decision?.row.amount ?? '—'} />
        <ReadOnly label="سبب الطلب" value={decision?.row.reason ?? '—'} />
        <Field label="سبب القرار" required><Textarea data-testid={TESTIDS.p7.decisionReason} value={decisionReason} onChange={event => setDecisionReason(event.target.value)} /></Field>
        {(approve.isError || cancel.isError) && <Callout tone="red" title="تعذّر تنفيذ القرار">{messageOf(decision?.action === 'approve' ? approve.error : cancel.error)}</Callout>}
      </Modal>

      <Modal
        open={!!editTarget}
        data-testid={TESTIDS.p7.editDialog}
        onClose={() => setEditTarget(null)}
        title="تعديل بند تسوية"
        icon={<Pencil className="w-4 h-4" />}
        refId="FR-PAY-8"
        footer={
          <>
            <Button onClick={() => setEditTarget(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.p7.editSubmit} variant="primary" onClick={submitEdit} disabled={update.isPending || !fCategory || !fReason.trim()}>حفظ</Button>
          </>
        }
      >
        {editTarget && (
          <>
            <ReadOnly label="الموظف" value={personName.get(editTarget.personId) ?? '—'} />
            <Field label="الفئة">
              <Select data-testid={TESTIDS.p7.editCategory} value={fCategory} onChange={(e) => setFCategory(e.target.value)}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name_ar}</option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="الإشارة">
                <div data-testid={TESTIDS.p7.editSign}>
                  <Segmented
                    value={fSign}
                    onChange={setFSign}
                    options={[{ value: '+', label: 'إضافة (+)' }, { value: '-', label: 'خصم (−)' }]}
                  />
                </div>
              </Field>
              <Field label="المبلغ" className="col-span-2">
                <Input data-testid={TESTIDS.p7.editAmount} numeric type="number" min={0} step={0.0001} value={fAmount} onChange={(e) => setFAmount(e.target.value)} />
              </Field>
            </div>
            <Field label="الفترة المستهدفة">
              <Select data-testid={TESTIDS.p7.editTargetPeriod} value={fPeriod} onChange={(e) => setFPeriod(e.target.value)}>
                {periodOptions.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </Field>
            <Field label="السبب" required>
              <Textarea data-testid={TESTIDS.p7.editReason} value={fReason} onChange={(e) => setFReason(e.target.value)} placeholder="سبب التسوية…" />
            </Field>
            {update.isError && (
              <Callout tone="red" title="تعذّر تحديث التسوية">{messageOf(update.error)}</Callout>
            )}
          </>
        )}
      </Modal>
    </Page>
  )
}
