import { useMemo, useState } from 'react'
import { TESTIDS } from '../../testids'
import { Boxes, Pencil, Plus, ReceiptText } from 'lucide-react'
import { useMe } from '../../api/auth'
import { useLookup } from '../../api/lookups'
import { useAllCommercialContracts, useClients, useWorkPackages } from '../../api/org'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import {
  useCreateNonLaborItem,
  useNonLaborItems,
  useNonLaborUsage,
  useRecordNonLaborUsage,
  useUpdateNonLaborItem,
} from '../../api/non-labor'
import type { NonLaborItemRow, NonLaborItemWrite } from '../../api/non-labor'
import { businessToday, currentPeriod, shiftBusinessDate } from '../../lib/business-date'
import { Badge } from '../../ui/Badge'
import { Callout, Card, KpiCard } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { MonthPicker } from '../../ui/MonthPicker'
import { Num } from '../../ui/Num'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Button } from '../../ui/Button'
import type { ScreenDef } from '../../nav/screens'

type ItemForm = {
  kind_id: string
  description_ar: string
  description_en: string
  uom: string
  unit_rate: string
  cost_rate: string
  valid_from: string
  valid_to: string
}

type UsageForm = {
  series_id: string
  work_package_id: string
  used_on: string
  quantity: string
  note: string
  evidence_key: string
}

const EMPTY_NON_LABOR_ITEMS: NonLaborItemRow[] = []

function emptyItemForm(): ItemForm {
  return {
    kind_id: '',
    description_ar: '',
    description_en: '',
    uom: '',
    unit_rate: '',
    cost_rate: '',
    valid_from: businessToday(),
    valid_to: '',
  }
}

function writeBody(contractId: string, form: ItemForm): NonLaborItemWrite {
  return {
    commercial_contract_id: contractId,
    kind_id: form.kind_id,
    description_ar: form.description_ar.trim(),
    description_en: form.description_en.trim() || null,
    uom: form.uom.trim(),
    unit_rate: form.unit_rate,
    cost_rate: form.cost_rate.trim() || null,
    valid_from: form.valid_from,
    valid_to: form.valid_to || null,
  }
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod())
  const [contractChoice, setContractChoice] = useState<string | null>(null)
  const [selectedItemChoice, setSelectedItemChoice] = useState<string | null>(null)
  const [itemModalOpen, setItemModalOpen] = useState(false)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [itemForm, setItemForm] = useState<ItemForm>(emptyItemForm)
  const [usageModalOpen, setUsageModalOpen] = useState(false)
  const [usageForm, setUsageForm] = useState<UsageForm>({
    series_id: '',
    work_package_id: '',
    used_on: businessToday(),
    quantity: '',
    note: '',
    evidence_key: '',
  })

  const asOf = period ? `${period}-01` : businessToday()
  const contractsQuery = useAllCommercialContracts({ as_of: asOf, page: 1, limit: 50 })
  const contracts = contractsQuery.data?.rows ?? []
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clientNames = new Map((clientsQuery.data?.rows ?? []).map((row) => [row.id, row.name_ar]))
  const selectedContractId = contractChoice === null ? contracts[0]?.id ?? '' : contractChoice
  const controlContractId = contractChoice === null ? contracts[0]?.id ?? '' : contractChoice

  const itemsQuery = useNonLaborItems(selectedContractId || undefined)
  const usageItemsQuery = useNonLaborItems(selectedContractId || undefined, undefined, usageForm.used_on)
  const items = itemsQuery.data?.rows ?? EMPTY_NON_LABOR_ITEMS
  const selectedItemId = selectedItemChoice ?? items[0]?.id ?? ''
  const selectedItem = items.find((item) => item.id === selectedItemId)
  const usageQuery = useNonLaborUsage({ period: period || undefined })
  const kindsQuery = useLookup('non-labor-kinds')
  const workPackagesQuery = useWorkPackages({ contract: selectedContractId || undefined })
  const meQuery = useMe()
  const canManage = meQuery.data?.permissions.includes('billing.non_labor_item.manage') ?? false

  const kindLabelById = useMemo(
    () => new Map((kindsQuery.data?.rows ?? []).map((kind) => [kind.id, kind.name_ar])),
    [kindsQuery.data],
  )
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const packageById = useMemo(
    () => new Map((workPackagesQuery.data?.rows ?? []).map((item) => [item.id, item])),
    [workPackagesQuery.data],
  )

  const createItemMutation = useCreateNonLaborItem()
  const updateItemMutation = useUpdateNonLaborItem()
  const recordUsageMutation = useRecordNonLaborUsage()

  const openNewItem = () => {
    setEditingItemId(null)
    setItemForm(emptyItemForm())
    setItemModalOpen(true)
  }

  const openEditItem = (item: NonLaborItemRow) => {
    const today = businessToday()
    setEditingItemId(item.id)
    setItemForm({
      kind_id: item.kind_id,
      description_ar: item.description_ar,
      description_en: item.description_en ?? '',
      uom: item.uom,
      unit_rate: item.unit_rate,
      cost_rate: item.cost_rate ?? '',
      valid_from: item.valid_from > today ? item.valid_from : shiftBusinessDate(today, 1),
      valid_to: item.valid_to ?? '',
    })
    setItemModalOpen(true)
  }

  const closeItemModal = () => {
    setItemModalOpen(false)
    setEditingItemId(null)
  }

  const saveItem = () => {
    if (!selectedContractId) return
    const body = {
      ...writeBody(selectedContractId, itemForm),
      ...(editingItemId ? { series_id: items.find((item) => item.id === editingItemId)?.series_id } : {}),
    }
    const callbacks = { onSuccess: ({ item }: { item: NonLaborItemRow }) => {
      setSelectedItemChoice(item.id)
      closeItemModal()
    } }
    if (editingItemId) updateItemMutation.mutate({ id: editingItemId, body }, callbacks)
    else createItemMutation.mutate(body, callbacks)
  }

  const openRecordUsage = () => {
    setUsageForm({
      series_id: selectedItem?.series_id ?? '',
      work_package_id: '',
      used_on: businessToday(),
      quantity: '',
      note: '',
      evidence_key: '',
    })
    setUsageModalOpen(true)
  }

  const validUsageItems = usageItemsQuery.data?.rows ?? EMPTY_NON_LABOR_ITEMS
  const selectedUsageSeriesId = validUsageItems.some((item) => item.series_id === usageForm.series_id)
    ? usageForm.series_id
    : ''
  const usageItem = validUsageItems.find((item) => item.series_id === selectedUsageSeriesId)

  const saveUsage = () => {
    if (!usageItem || !usageForm.work_package_id || !usageForm.used_on || !usageForm.quantity) return
    recordUsageMutation.mutate(
      {
        series_id: usageItem.series_id,
        work_package_id: usageForm.work_package_id,
        used_on: usageForm.used_on,
        quantity: usageForm.quantity,
        note: usageForm.note.trim() || null,
        evidence_key: usageForm.evidence_key.trim() || null,
      },
      { onSuccess: () => setUsageModalOpen(false) },
    )
  }

  const itemColumns: Col<NonLaborItemRow>[] = [
    { key: 'description', header: 'البند', render: (item) => item.description_ar },
    { key: 'kind', header: 'الفئة', render: (item) => <Badge tone="slate">{kindLabelById.get(item.kind_id) ?? 'غير محدد'}</Badge> },
    { key: 'uom', header: 'الوحدة', render: (item) => item.uom },
    { key: 'rate', header: 'سعر الوحدة', numeric: true, render: (item) => <Num value={item.unit_rate} kind="money" /> },
    { key: 'cost', header: 'سعر الكلفة', numeric: true, render: (item) => item.cost_rate === null ? '—' : <Num value={item.cost_rate} kind="money" /> },
    { key: 'valid_from', header: 'ساري من', render: (item) => item.valid_from },
    { key: 'valid_to', header: 'ساري حتى', render: (item) => item.valid_to ?? 'مفتوح' },
    {
      key: 'edit',
      header: '',
      align: 'center',
      width: '32px',
      render: (item) => canManage && item.retired_at === null ? (
        <Button
          variant="ghost"
          aria-label={`تعديل ${item.description_ar}`}
          icon={<Pencil className="w-3.5 h-3.5" />}
          onClick={(event) => {
            event.stopPropagation()
            openEditItem(item)
          }}
        />
      ) : null,
    },
  ]

  const usageRows = usageQuery.data?.rows ?? []
  const usageColumns: Col<(typeof usageRows)[number]>[] = [
    {
      key: 'item',
      header: 'البند',
      render: (usage) => itemById.get(usage.non_labor_item_id)?.description_ar ?? '—',
    },
    {
      key: 'package',
      header: 'حزمة العمل',
      render: (usage) => {
        const workPackage = packageById.get(usage.work_package_id)
        return workPackage ? <span>{workPackage.name}</span> : '—'
      },
    },
    { key: 'used_on', header: 'تاريخ الاستخدام', render: (usage) => usage.used_on },
    { key: 'quantity', header: 'الكمية', numeric: true, render: (usage) => <Num value={usage.quantity} kind="num" /> },
    { key: 'unit_rate', header: 'سعر الوحدة', numeric: true, render: (usage) => <Num value={usage.unit_rate} kind="money" /> },
    { key: 'status', header: 'الحالة', render: (usage) => usage.voided_at === null ? <Badge tone="emerald">مسجل</Badge> : <Badge tone="slate">ملغى</Badge> },
  ]

  const itemMutationError = createItemMutation.error ?? updateItemMutation.error

  return (
    <Page
      screen={screen}
      icon={<Boxes className="w-4 h-4" />}
      actions={canManage && selectedContractId ? (
        <Button data-testid={TESTIDS.b3.addItem} variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewItem}>بند جديد</Button>
      ) : undefined}
      toolbar={(
        <>
          <Control label="العقد">
            <ControlSelect data-testid={TESTIDS.b3.contract} value={controlContractId} onChange={(event) => setContractChoice(event.target.value)}>
              <option value="">اختر عقداً</option>
              {contracts.map((contract) => <option key={contract.id} value={contract.id}>{commercialContractLabel(contract, clientNames.get(contract.client_id) ?? 'عقد تجاري', contracts)}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الفترة"><MonthPicker value={period} onChange={setPeriod} /></Control>
        </>
      )}
    >
      {itemsQuery.error && <Callout tone="red" title="تعذّر تحميل كتالوج البنود">{itemsQuery.error.messageAr || 'حاول تحديث الصفحة.'}</Callout>}
      {usageQuery.error && <Callout tone="red" title="تعذّر تحميل الاستخدام">{usageQuery.error.messageAr || 'حاول تحديث الصفحة.'}</Callout>}
      {kindsQuery.error && <Callout tone="red" title="تعذّر تحميل فئات البنود">{kindsQuery.error.messageAr || 'حاول تحديث الصفحة.'}</Callout>}
      {itemMutationError && <Callout tone="red" title="تعذّر حفظ البند">{itemMutationError.messageAr || 'راجع الحقول وحاول مرة أخرى.'}</Callout>}

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <KpiCard
          label="البنود الفعالة"
          value={itemsQuery.data ? <Num value={itemsQuery.data.totals.active_count} kind="int" /> : '—'}
          tone="blue"
        />
        <KpiCard
          label="إجمالي الاستخدام في الفترة"
          value={usageQuery.data ? <Num value={usageQuery.data.totals.total_amount} kind="money" /> : '—'}
          tone="emerald"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 min-h-0 flex-1">
        <Card title="كتالوج البنود غير العمالية" icon={<Boxes className="w-3.5 h-3.5" />} refId="FR-BIL-2" dense className="min-h-0">
          <DataTable
            cols={itemColumns}
            rows={items}
            rowKey={(item) => item.id}
            rowTestId={TESTIDS.b3.itemRow}
            onRowClick={(item) => setSelectedItemChoice(item.id)}
            selectedKey={selectedItemId}
            footer
            totalRowCount={itemsQuery.data?.total_row_count}
            countLabel="بند"
            empty={selectedContractId ? 'لا توجد بنود لهذا العقد' : 'اختر عقداً لعرض البنود'}
          />
        </Card>

        <Card
          title="استخدام البنود في الفترة"
          icon={<ReceiptText className="w-3.5 h-3.5" />}
          dense
          className="min-h-0"
          actions={canManage && selectedItem ? (
            <Button
              data-testid={TESTIDS.b3.recordUsage}
              variant="secondary"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={openRecordUsage}
            >
              تسجيل استخدام
            </Button>
          ) : undefined}
        >
          <DataTable
            cols={usageColumns}
            rows={usageRows}
            rowKey={(usage) => usage.id}
            footer
            totalRowCount={usageQuery.data?.total_row_count}
            countLabel="استخدام"
            empty="لا يوجد استخدام مسجل في هذه الفترة"
          />
        </Card>
      </div>

      <Modal
        data-testid={TESTIDS.b3.itemDialog}
        open={itemModalOpen}
        onClose={closeItemModal}
        title={editingItemId ? 'تعديل بند' : 'إضافة بند'}
        icon={editingItemId ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
        refId="FR-BIL-2"
        footer={(
          <>
            <Button onClick={closeItemModal}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.b3.saveItem}
              variant="primary"
              disabled={!itemForm.kind_id || !itemForm.description_ar.trim() || !itemForm.unit_rate || !itemForm.valid_from || createItemMutation.isPending || updateItemMutation.isPending}
              onClick={saveItem}
            >
              {createItemMutation.isPending || updateItemMutation.isPending ? 'جارٍ الحفظ…' : 'حفظ'}
            </Button>
          </>
        )}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="الفئة" required>
            <Select data-testid={TESTIDS.b3.kind} value={itemForm.kind_id} onChange={(event) => setItemForm({ ...itemForm, kind_id: event.target.value })} required>
              <option value="">اختر فئة</option>
              {(kindsQuery.data?.rows ?? []).map((kind) => <option key={kind.id} value={kind.id}>{kind.name_ar}</option>)}
            </Select>
          </Field>
          <Field label="الوصف بالعربية" required className="col-span-2"><Input data-testid={TESTIDS.b3.descriptionAr} value={itemForm.description_ar} onChange={(event) => setItemForm({ ...itemForm, description_ar: event.target.value })} required /></Field>
          <Field label="الوصف بلغة أخرى"><Input data-testid={TESTIDS.b3.descriptionEn} value={itemForm.description_en} onChange={(event) => setItemForm({ ...itemForm, description_en: event.target.value })} /></Field>
          <Field label="الوحدة" required><Input data-testid={TESTIDS.b3.uom} value={itemForm.uom} onChange={(event) => setItemForm({ ...itemForm, uom: event.target.value })} required /></Field>
          <Field label="سعر الوحدة" required><Input data-testid={TESTIDS.b3.unitRate} inputMode="decimal" numeric value={itemForm.unit_rate} onChange={(event) => setItemForm({ ...itemForm, unit_rate: event.target.value })} required /></Field>
          <Field label="سعر الكلفة"><Input data-testid={TESTIDS.b3.costRate} inputMode="decimal" numeric value={itemForm.cost_rate} onChange={(event) => setItemForm({ ...itemForm, cost_rate: event.target.value })} /></Field>
          <Field label="ساري من" required>
            <Input data-testid={TESTIDS.b3.validFrom} type="date" value={itemForm.valid_from} onChange={(event) => setItemForm({ ...itemForm, valid_from: event.target.value })} required />
          </Field>
          <Field label="ساري حتى"><Input data-testid={TESTIDS.b3.validTo} type="date" value={itemForm.valid_to} onChange={(event) => setItemForm({ ...itemForm, valid_to: event.target.value })} /></Field>
        </div>
        {editingItemId && <p className="text-[10px] text-slate-500">إذا بدأ سريان البند، يحفظ التعديل بتاريخ جديد ليبقى السعر السابق محفوظاً.</p>}
        {itemMutationError && <Callout tone="red">{itemMutationError.messageAr || 'راجع الحقول وحاول مرة أخرى.'}</Callout>}
      </Modal>

      <Modal
        data-testid={TESTIDS.b3.usageDialog}
        open={usageModalOpen}
        onClose={() => setUsageModalOpen(false)}
        title="تسجيل استخدام"
        icon={<ReceiptText className="w-4 h-4" />}
        refId="FR-BIL-2"
        footer={(
          <>
            <Button onClick={() => setUsageModalOpen(false)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.b3.saveUsage}
              variant="primary"
              disabled={!usageItem || !usageForm.work_package_id || !usageForm.used_on || !usageForm.quantity || recordUsageMutation.isPending}
              onClick={saveUsage}
            >
              {recordUsageMutation.isPending ? 'جارٍ الحفظ…' : 'تسجيل'}
            </Button>
          </>
        )}
      >
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="البند" required className="col-span-2">
            <Select
              data-testid={TESTIDS.b3.usageSeries}
              value={selectedUsageSeriesId}
              onChange={(event) => setUsageForm({ ...usageForm, series_id: event.target.value })}
              required
            >
              <option value="">اختر بنداً</option>
              {validUsageItems.map((item) => <option key={item.series_id} value={item.series_id}>{item.description_ar} · {kindLabelById.get(item.kind_id) ?? 'غير محدد'}</option>)}
            </Select>
          </Field>
          <Field label="حزمة العمل" required className="col-span-2">
            <Select
              data-testid={TESTIDS.b3.workPackage}
              value={usageForm.work_package_id}
              onChange={(event) => setUsageForm({ ...usageForm, work_package_id: event.target.value })}
              required
            >
              <option value="">اختر حزمة عمل</option>
              {(workPackagesQuery.data?.rows ?? []).map((workPackage) => (
                <option key={workPackage.id} value={workPackage.id}>{workPackage.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="تاريخ الاستخدام" required><Input data-testid={TESTIDS.b3.usedOn} type="date" value={usageForm.used_on} onChange={(event) => setUsageForm({ ...usageForm, used_on: event.target.value })} required /></Field>
          <Field label="الكمية" required><Input data-testid={TESTIDS.b3.quantity} inputMode="decimal" numeric value={usageForm.quantity} onChange={(event) => setUsageForm({ ...usageForm, quantity: event.target.value })} required /></Field>
          <Field label="سعر الوحدة المعتمد">
            <span data-testid={TESTIDS.b3.usageRate}>{usageItem ? <Num value={usageItem.unit_rate} kind="money" /> : 'لا يوجد سعر ساري لهذا التاريخ'}</span>
          </Field>
          <Field label="مفتاح الإثبات (اختياري)"><Input value={usageForm.evidence_key} onChange={(event) => setUsageForm({ ...usageForm, evidence_key: event.target.value })} /></Field>
          <Field label="ملاحظة (اختياري)" className="col-span-2"><Textarea value={usageForm.note} onChange={(event) => setUsageForm({ ...usageForm, note: event.target.value })} /></Field>
        </div>
        {recordUsageMutation.error && <Callout tone="red">{recordUsageMutation.error.messageAr || 'تعذّر تسجيل الاستخدام.'}</Callout>}
      </Modal>
    </Page>
  )
}
