import { useState } from 'react'
import { Boxes, Plus, Pencil, PackageSearch, Tags as TagsIcon, ReceiptText } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select, Input } from '../../ui/Field'
import { NON_LABOR, INVOICES, type NonLaborItem, CLIENTS, SEED_PERIOD, seeded } from '@tajwal/seed-data'
import type { ScreenDef } from '../../nav/screens'

const KIND_OPTIONS = ['مواد', 'عدد وأدوات', 'آليات', 'سقالات', 'حراريات'] as const
const KIND_TONE: Record<string, Tone> = { 'مواد': 'slate', 'عدد وأدوات': 'blue', 'آليات': 'purple', 'سقالات': 'amber', 'حراريات': 'red' }
const clientName = (id: string) => CLIENTS.find((c) => c.id === id)?.name ?? 'عميل غير معروف'

type Override = { clientId: string; price: number }
/** §5.7.3 — the same catalog item can be contracted at a different price per client. */
const OVERRIDES: Record<string, Override[]> = Object.fromEntries(NON_LABOR.map((item, idx): [string, Override[]] => {
  const others = CLIENTS.filter((c) => c.id !== item.clientId)
  const rnd = seeded(idx * 53 + 7)
  const picks = [others[idx % others.length], others[(idx + 2) % others.length]]
  const rows: Override[] = [{ clientId: item.clientId, price: item.contractPrice }, ...picks.map((c) => ({ clientId: c.id, price: +(item.contractPrice * (0.85 + rnd() * 0.3)).toFixed(3) }))]
  return [item.code, rows]
}))

type Usage = { invoiceId: string; period: string; qty: number; amount: number }
/** Which issued/draft invoices consumed this item, this period. */
const USAGE: Record<string, Usage[]> = Object.fromEntries(NON_LABOR.map((item, idx): [string, Usage[]] => {
  const rnd = seeded(idx * 17 + 3)
  const invs = INVOICES.filter((inv) => inv.clientId === item.clientId && inv.period === SEED_PERIOD.label)
  return [item.code, invs.map((inv) => { const qty = Math.round(rnd() * 40) + 5; return { invoiceId: inv.id, period: inv.period, qty, amount: +(qty * item.contractPrice).toFixed(3) } })]
}))

const invoiceSummary = (id: string, period: string) => {
  const invoice = INVOICES.find((inv) => inv.id === id)
  return invoice ? `${clientName(invoice.clientId)} · ${invoice.period}` : `فاتورة الفترة ${period}`
}

const emptyForm = (): NonLaborItem => ({ code: '', name: '', kind: 'مواد', unit: '', contractPrice: 0, clientId: CLIENTS[0].id, stock: 0 })

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [items, setItems] = useState<NonLaborItem[]>(NON_LABOR)
  const [kind, setKind] = useState('الكل')
  const [client, setClient] = useState('الكل')
  const [selected, setSelected] = useState(items[0]?.code)
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState<NonLaborItem>(emptyForm)
  const [editing, setEditing] = useState(false)

  const filtered = items.filter((i) => (kind === 'الكل' || i.kind === kind) && (client === 'الكل' || i.clientId === client))
  const selectedItem = items.find((i) => i.code === selected)
  // PRD-INV-9 — the tiles are computed over the *filtered* set and say so, so a
  // narrowed catalog can never leave a stale headline total standing.
  const filtersActive = kind !== 'الكل' || client !== 'الكل'
  const stockValue = filtered.reduce((s, i) => s + i.contractPrice * i.stock, 0)
  const lowStock = filtered.filter((i) => i.stock < 20)
  const kindsInView = new Set(filtered.map((i) => i.kind)).size

  const openAdd = () => { setForm(emptyForm()); setEditing(false); setModalOpen(true) }
  const openEdit = (item: NonLaborItem) => { setForm(item); setEditing(true); setModalOpen(true) }
  const save = () => {
    if (editing) setItems((its) => its.map((i) => (i.code === form.code ? form : i)))
    else {
      const code = `NL-${String(items.length + 1).padStart(3, '0')}`
      setItems((its) => [...its, { ...form, code }])
      setSelected(code)
    }
    setModalOpen(false)
  }

  const cols: Col<NonLaborItem>[] = [
    { key: 'code', header: 'الرمز', sticky: true, render: (i) => <Code className="font-bold">{i.code}</Code> },
    { key: 'name', header: 'الصنف', render: (i) => i.name },
    { key: 'kind', header: 'الفئة', render: (i) => <Badge tone={KIND_TONE[i.kind]}>{i.kind}</Badge> },
    { key: 'client', header: 'العميل', render: (i) => <span className="text-slate-600">{clientName(i.clientId)}</span> },
    { key: 'unit', header: 'الوحدة', render: (i) => <span className="text-[10px] text-slate-500">{i.unit}</span> },
    { key: 'price', header: 'سعر العقد', numeric: true, render: (i) => <Num value={i.contractPrice} kind="money" /> },
    { key: 'stock', header: 'المخزون', numeric: true, render: (i) => <Num value={i.stock} kind="int" tone={i.stock < 20 ? 'bad' : 'plain'} /> },
    { key: 'value', header: 'قيمة المخزون', numeric: true, render: (i) => <Num value={i.contractPrice * i.stock} kind="money" tone="total" /> },
    { key: 'edit', header: '', align: 'center', width: '32px', render: (i) => <button onClick={(e) => { e.stopPropagation(); openEdit(i) }} className="text-slate-300 hover:text-blue-600"><Pencil className="w-3.5 h-3.5" /></button> },
  ]

  const overrideCols: Col<Override>[] = [
    { key: 'client', header: 'العميل', render: (o) => <span className={o.clientId === selectedItem?.clientId ? 'font-bold text-slate-800' : 'text-slate-600'}>{clientName(o.clientId)}{o.clientId === selectedItem?.clientId && <Badge tone="blue" className="mr-1">العقد الأصلي</Badge>}</span> },
    { key: 'price', header: 'السعر المتعاقد عليه', numeric: true, render: (o) => <Num value={o.price} kind="money" tone={selectedItem && o.price !== selectedItem.contractPrice ? 'bad' : 'plain'} /> },
    { key: 'diff', header: 'الفرق عن السعر الأصلي', numeric: true, render: (o) => selectedItem ? <Num value={o.price - selectedItem.contractPrice} kind="money" /> : null },
  ]

  const usageCols: Col<Usage>[] = [
    { key: 'invoice', header: 'الفاتورة', render: (u) => <span>{invoiceSummary(u.invoiceId, u.period)}</span> },
    { key: 'period', header: 'الفترة', render: (u) => u.period },
    { key: 'qty', header: 'الكمية المستهلكة', numeric: true, render: (u) => <span><Num value={u.qty} kind="int" /> {selectedItem?.unit}</span> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (u) => <Num value={u.amount} kind="money" bold /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Boxes className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفئة"><ControlSelect value={kind} onChange={(e) => setKind(e.target.value)}><option>الكل</option>{KIND_OPTIONS.map((k) => <option key={k}>{k}</option>)}</ControlSelect></Control>
          <Control label="العميل"><ControlSelect value={client} onChange={(e) => setClient(e.target.value)}><option>الكل</option>{CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</ControlSelect></Control>
        </>
      }
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAdd}>بند جديد</Button>}
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard
          label="عدد البنود" value={<Num value={filtered.length} kind="int" />} tone="blue" icon={<Boxes className="w-4 h-4" />}
          context={filtersActive ? <span>من أصل <Num value={items.length} kind="int" bold className="text-[10px]" /> في الكتالوج</span> : 'كامل الكتالوج — بلا مرشّحات'}
        />
        <KpiCard label="قيمة المخزون" value={<Num value={stockValue} kind="money" />} tone="emerald" context={<RowCount n={filtered.length} label="بند" />} />
        <KpiCard label="بنود منخفضة المخزون" value={<Num value={lowStock.length} kind="int" tone={lowStock.length ? 'bad' : 'plain'} />} tone="red" context={<span>أقل من <Num value={20} kind="int" className="text-[10px]" /> وحدة · <RowCount n={filtered.length} label="بند" /></span>} />
        <KpiCard label="فئات الكتالوج" value={<Num value={kindsInView} kind="int" />} tone="purple" context={<span>من أصل <Num value={KIND_OPTIONS.length} kind="int" bold className="text-[10px]" /> فئة معرَّفة</span>} />
      </div>

      <div className="grid grid-cols-3 gap-3 min-h-0 flex-1">
        <Card
          title="كتالوج البنود غير العمالية" icon={<Boxes className="w-3.5 h-3.5" />} refId="FR-BIL-2" dense
          className="col-span-2" footer={<RowCount n={filtered.length} label="بند" />}
        >
          <DataTable cols={cols} rows={filtered} rowKey={(i) => i.code} footer countLabel="بند" onRowClick={(i) => setSelected(i.code)} selectedKey={selected} />
        </Card>

        <div className="space-y-3 min-w-0">
          {selectedItem ? (
            <>
              <Card title={`تسعير حسب العميل — ${selectedItem.name}`} icon={<TagsIcon className="w-3.5 h-3.5" />} dense footer={<RowCount n={(OVERRIDES[selectedItem.code] ?? []).length} label="عميل" />}>
                {(OVERRIDES[selectedItem.code] ?? []).length === 0 ? (
                  <EmptyState icon={<TagsIcon className="w-5 h-5" />} title="لا تسعير بديل مسجَّل لهذا البند بعد" hint="بند مُضاف حديثاً — سعر العقد الأصلي فقط متاح" />
                ) : (
                  <DataTable cols={overrideCols} rows={OVERRIDES[selectedItem.code]} rowKey={(o) => o.clientId} dense />
                )}
              </Card>
              <Card title="الاستهلاك هذا الشهر" icon={<ReceiptText className="w-3.5 h-3.5" />} dense footer={<RowCount n={USAGE[selectedItem.code]?.length ?? 0} label="فاتورة" />}>
                {(USAGE[selectedItem.code]?.length ?? 0) === 0 ? (
                  <EmptyState icon={<PackageSearch className="w-5 h-5" />} title="لا استهلاك مسجَّل هذه الفترة" />
                ) : (
                  <DataTable cols={usageCols} rows={USAGE[selectedItem.code]} rowKey={(u) => u.invoiceId} dense />
                )}
              </Card>
            </>
          ) : (
            <Card title="التفاصيل"><EmptyState icon={<PackageSearch className="w-5 h-5" />} title="اختر بنداً من الكتالوج" /></Card>
          )}
        </div>
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `تعديل — ${form.name}` : 'بند جديد'} icon={editing ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />} refId="FR-BIL-2"
        footer={<><Button onClick={() => setModalOpen(false)}>إلغاء</Button><Button variant="primary" onClick={save}>حفظ</Button></>}>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="الاسم" className="col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="الفئة"><Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as NonLaborItem['kind'] })}>{KIND_OPTIONS.map((k) => <option key={k}>{k}</option>)}</Select></Field>
          <Field label="الوحدة"><Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
          <Field label="العميل"><Select value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })}>{CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="سعر العقد" hint="د.أ"><Input numeric type="number" step="0.001" value={form.contractPrice} onChange={(e) => setForm({ ...form, contractPrice: Number(e.target.value) })} /></Field>
          <Field label="المخزون"><Input numeric type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })} /></Field>
        </div>
      </Modal>
    </Page>
  )
}
