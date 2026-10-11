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
} from '../../api/settlements'
import type { SettlementCategoryRow } from '@tajwal/contracts'
import { currentPeriod } from '../../lib/business-date'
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
  // The periods endpoint defaults to the current month. P-7 permits retroactive
  // target periods, so use its served data floor to load the full payroll window.
  const periodsProbeQuery = usePayrollPeriods()
  const earliestPayrollMonth = periodsProbeQuery.data?.earliest_year_month
  const periodsQuery = usePayrollPeriods(
    earliestPayrollMonth && earliestPayrollMonth < currentPeriod()
      ? { from: earliestPayrollMonth, to: currentPeriod() }
      : {},
  )
  const create = useCreateSettlementComponent()
  const update = useUpdateSettlementComponent()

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

  const effectivePerson = fPerson || persons[0]?.id || ''
  const effectiveCategory = fCategory || categories[0]?.id || ''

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
      categoryId: r.settlement_category_id,
      amount: r.amount,
      period: r.period_ref,
      reason: null,
      lineType: r.line_type,
      payable: r.payable,
      local: false,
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
  }

  function submitNew() {
    if (!effectivePerson || !effectiveCategory || !fReason.trim()) return
    const body = {
      payslip_id: payslipId,
      settlement_category_id: effectiveCategory,
      amount: toMoney4(fAmount, fSign === '-' ? -1 : 1),
      target_period: fPeriod,
      reason: fReason.trim(),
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
            ? { ...r, categoryId: fCategory, amount: toMoney4(fAmount, fSign === '-' ? -1 : 1), period: fPeriod, reason: fReason.trim(), local: true }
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
    { key: 'type', header: 'النوع', render: (r) => <Badge tone="slate">{PAYSLIP_LINE_TYPE_AR[r.lineType as keyof typeof PAYSLIP_LINE_TYPE_AR]}</Badge> },
    {
      key: 'status',
      header: 'الحالة',
      render: (r) => (r.payable === null
        ? <Badge tone="amber">مسوّدة</Badge>
        : r.payable
          ? <Badge tone="emerald">قابل للصرف</Badge>
          : <Badge tone="slate">غير قابل للصرف</Badge>),
    },
    { key: 'reason', header: 'السبب', className: 'max-w-[220px] truncate', render: (r) => <span title={r.reason ?? ''}>{r.reason ?? '—'}</span> },
    {
      key: 'act',
      header: 'إجراء',
      align: 'center',
      render: (r) => (
        <Button variant="secondary" icon={<Pencil className="w-3 h-3" />} onClick={() => startEdit(r)}>تعديل</Button>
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
              value={personFilter === 'all' ? null : personFilter}
              onChange={(next) => { setPersonFilter(next?.id ?? 'all'); resetPage() }}
            />
          </Control>
          <Control label="الفترة">
            <ControlSelect value={periodFilter} onChange={(e) => { setPeriodFilter(e.target.value); resetPage() }}>
              <option value="all">الكل</option>
              {periodOptions.map((p) => <option key={p} value={p}>{p}</option>)}
            </ControlSelect>
          </Control>
          {toast && <Badge tone="emerald" dot>{toast}</Badge>}
        </>
      }
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => { create.reset(); resetForm(); setOpenNew(true) }}>تسوية جديدة</Button>}
    >
      {componentsQuery.isError && (
        <Callout tone="red" className="shrink-0" title="تعذّر جلب التسويات">{messageOf(componentsQuery.error)}</Callout>
      )}

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="صفوف التسويات" value={<Num value={total} kind="int" />} tone="slate" context="الإجمالي المحسوب للخادم" />
        <KpiCard label="بنود موجبة" value={<Num value={positives} kind="int" tone="good" />} icon={<TrendingUp className="w-4 h-4" />} tone="emerald" context="فروقات لصالح العامل (±)" />
        <KpiCard label="بنود سالبة" value={<Num value={negatives} kind="int" tone="bad" />} icon={<TrendingDown className="w-4 h-4" />} tone="red" context="فروقات خصم (±)" />
        <KpiCard label="فئات المخالصة" value={<Num value={categoriesQuery.data?.total_row_count ?? 0} kind="int" />} tone="blue" context="A-6 · settlement-categories" />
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
        <p className="text-[11px] text-slate-500 px-3 pt-2">كل فرق في هذا النظام مصنَّف بفئة من مرجعية A-6 ومبلغ موقَّع (± ) — لا أرقام حرة ولا فئات نصية. المعروض من نوع بند تسوية فقط.</p>
        <DataTable cols={cols} rows={visible} rowKey={(r) => r.id} totals={componentsQuery.data?.totals} totalRowCount={total} />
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
            <Button data-testid="p7-create-submit" variant="primary" onClick={submitNew} disabled={create.isPending || !effectivePerson || !effectiveCategory || !fReason.trim()}>
              حفظ كمسوّدة
            </Button>
          </>
        }
      >
        <Field label="الموظف">
          <PersonPicker value={effectivePerson || null} onChange={(next) => setFPerson(next?.id ?? '')} />
        </Field>
        <Field label="الفئة">
          <Select data-testid="p7-category" value={effectiveCategory} onChange={(e) => setFCategory(e.target.value)}>
            {categories.length === 0 && <option value="">— لا فئات —</option>}
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name_ar}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="الإشارة">
            <div data-testid="p7-sign">
              <Segmented
                value={fSign}
                onChange={setFSign}
                options={[{ value: '+', label: 'إضافة (+)' }, { value: '-', label: 'خصم (−)' }]}
              />
            </div>
          </Field>
          <Field label="المبلغ" className="col-span-2" hint="يُرسل كنص عشري موقَّع من أربع خانات (INV-5)">
            <Input data-testid="p7-amount" numeric type="number" min={0} step={0.0001} value={fAmount} onChange={(e) => setFAmount(e.target.value)} />
          </Field>
        </div>
        <Field label="الفترة المستهدفة">
          <Select data-testid="p7-target-period" value={fPeriod} onChange={(e) => setFPeriod(e.target.value)}>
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
          <Textarea data-testid="p7-reason" value={fReason} onChange={(e) => setFReason(e.target.value)} placeholder="سبب التسوية…" />
        </Field>
        {create.isError && (
          <Callout tone="red" title="تعذّر إنشاء التسوية">{messageOf(create.error)}</Callout>
        )}
      </Modal>

      <Modal
        open={!!editTarget}
        onClose={() => setEditTarget(null)}
        title="تعديل بند تسوية"
        icon={<Pencil className="w-4 h-4" />}
        refId="FR-PAY-8"
        footer={
          <>
            <Button onClick={() => setEditTarget(null)}>إلغاء</Button>
            <Button variant="primary" onClick={submitEdit} disabled={update.isPending || !fCategory || !fReason.trim()}>حفظ</Button>
          </>
        }
      >
        {editTarget && (
          <>
            <ReadOnly label="الموظف" value={personName.get(editTarget.personId) ?? '—'} />
            <Field label="الفئة">
              <Select value={fCategory} onChange={(e) => setFCategory(e.target.value)}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name_ar}</option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="الإشارة">
                <Segmented
                  value={fSign}
                  onChange={setFSign}
                  options={[{ value: '+', label: 'إضافة (+)' }, { value: '-', label: 'خصم (−)' }]}
                />
              </Field>
              <Field label="المبلغ" className="col-span-2">
                <Input numeric type="number" min={0} step={0.0001} value={fAmount} onChange={(e) => setFAmount(e.target.value)} />
              </Field>
            </div>
            <Field label="الفترة المستهدفة">
              <Select value={fPeriod} onChange={(e) => setFPeriod(e.target.value)}>
                {periodOptions.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </Field>
            <Field label="السبب" required>
              <Textarea value={fReason} onChange={(e) => setFReason(e.target.value)} placeholder="سبب التسوية…" />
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
