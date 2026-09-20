import { useMemo, useState } from 'react'
import { FileText, Calculator, Eye, Send, Plus, X, Lock, ReceiptText, ShieldAlert } from 'lucide-react'
import { Page, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Field, Select, Input } from '../../ui/Field'
import { BILLING_LINES, INVOICES, NON_LABOR, type NonLaborItem, CLIENTS } from '@tajwal/seed-data'
import { fmtDate } from '../../lib/format'
import { useWorkPackageNames } from '../../api/name-resolvers'
import type { ScreenDef } from '../../nav/screens'

const PERIODS = ['حزيران 2026', 'تموز 2026', 'آب 2026']
const CLIENT_TONE: Record<string, Tone> = { 'CL-01': 'blue', 'CL-02': 'emerald', 'CL-03': 'amber', 'CL-04': 'purple', 'CL-05': 'cyan', 'CL-06': 'orange', 'CL-07': 'pink' }

type Line = { id: string; kind: 'عمالة' | 'غير عمالة'; label: string; sub: string; qty: number; unit: string; rate: number; amount: number }

/** Deterministic "consumed this period" quantity for a catalog item — screen-local fake data. */
function usageQty(item: NonLaborItem, period: string) {
  const seedN = Number(item.code.replace('NL-', '')) * 31 + PERIODS.indexOf(period) * 11
  let s = (seedN >>> 0) || 1
  s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0
  const r = s / 4294967296
  return period === 'آب 2026' ? Math.round(r * 60) + 4 : Math.round(r * 30)
}

function laborLines(clientId: string, period: string, pkg: string): Line[] {
  const rows = BILLING_LINES.filter((r) => r.billable && r.clientId === clientId && r.period === period && (pkg === 'كل الحزم' || r.packageId === pkg))
  const map = new Map<string, { title: string; hc: string; hours: number; rate: number }>()
  for (const r of rows) {
    const key = `${r.billingTitle}|${r.hourClass}`
    const g = map.get(key) ?? { title: r.billingTitle, hc: r.hourClass, hours: 0, rate: r.saleRate }
    g.hours += r.hours
    map.set(key, g)
  }
  return [...map.entries()].map(([key, g]) => ({
    id: `L-${key}`, kind: 'عمالة' as const, label: g.title, sub: g.hc,
    qty: +g.hours.toFixed(1), unit: 'ساعة', rate: g.rate, amount: +(g.hours * g.rate).toFixed(3),
  })).sort((a, b) => b.amount - a.amount)
}

function nonLaborLines(clientId: string, period: string): Line[] {
  return NON_LABOR.filter((i) => i.clientId === clientId).map((item) => {
    const qty = usageQty(item, period)
    return { id: `NL-${item.code}`, kind: 'غير عمالة' as const, label: item.name, sub: `${item.kind} · ${item.unit}`, qty, unit: item.unit, rate: item.contractPrice, amount: +(qty * item.contractPrice).toFixed(3) }
  }).filter((l) => l.qty > 0)
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [clientId, setClientId] = useState(CLIENTS[0].id)
  const [period, setPeriod] = useState('آب 2026')
  const [pkg, setPkg] = useState('كل الحزم')
  const [lines, setLines] = useState<Line[]>(() => [...laborLines(CLIENTS[0].id, 'آب 2026', 'كل الحزم'), ...nonLaborLines(CLIENTS[0].id, 'آب 2026')])
  const [addCode, setAddCode] = useState('')
  const [addQty, setAddQty] = useState(1)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [issuedNote, setIssuedNote] = useState('')

  const client = CLIENTS.find((c) => c.id === clientId)!
  const tone = CLIENT_TONE[clientId] ?? 'blue'
  const existing = INVOICES.find((inv) => inv.clientId === clientId && inv.period === period)
  const locked = !!existing && existing.status !== 'مسوّدة'

  const packages = useMemo(() => ['كل الحزم', ...new Set(BILLING_LINES.filter((r) => r.clientId === clientId && r.period === period).map((r) => r.packageId))], [clientId, period])
  const packageIds = useMemo(() => packages.filter((value) => value !== 'كل الحزم'), [packages])
  const workPackageNames = useWorkPackageNames(packageIds)
  const packageLabel = (value: string) => value === 'كل الحزم'
    ? value
    : workPackageNames.byId.get(value) ?? (workPackageNames.isPending ? 'جارٍ تحميل الحزمة…' : 'حزمة عمل')
  const clientItems = NON_LABOR.filter((i) => i.clientId === clientId).filter((i) => !lines.some((l) => l.id === `NL-${i.code}`))

  const recalc = () => { setLines([...laborLines(clientId, period, pkg), ...nonLaborLines(clientId, period)]); setIssuedNote('') }
  const removeLine = (id: string) => setLines((ls) => ls.filter((l) => l.id !== id))
  const addLine = () => {
    const item = NON_LABOR.find((i) => i.code === addCode)
    if (!item) return
    setLines((ls) => [...ls, { id: `NL-${item.code}`, kind: 'غير عمالة', label: item.name, sub: `${item.kind} · ${item.unit} — مُضاف يدوياً`, qty: addQty, unit: item.unit, rate: item.contractPrice, amount: +(addQty * item.contractPrice).toFixed(3) }])
    setAddCode(''); setAddQty(1)
  }

  const laborTotal = lines.filter((l) => l.kind === 'عمالة').reduce((s, l) => s + l.amount, 0)
  const nonLaborTotal = lines.filter((l) => l.kind === 'غير عمالة').reduce((s, l) => s + l.amount, 0)
  const grandTotal = laborTotal + nonLaborTotal
  const excludedCount = BILLING_LINES.filter((r) => !r.billable && r.clientId === clientId && r.period === period && (pkg === 'كل الحزم' || r.packageId === pkg)).length

  const issue = () => {
    setIssuedNote(`INV-2026-DRAFT-${clientId.slice(-2)}${PERIODS.indexOf(period)}`)
    setConfirmOpen(false)
  }

  const cols: Col<Line>[] = [
    { key: 'kind', header: 'النوع', align: 'center', render: (l) => <Badge tone={l.kind === 'عمالة' ? 'blue' : 'purple'}>{l.kind}</Badge> },
    { key: 'label', header: 'البند', render: (l) => <div><div className="font-bold text-slate-800">{l.label}</div><span className="text-[10px] text-slate-400">{l.sub}</span></div> },
    { key: 'qty', header: 'الكمية', numeric: true, render: (l) => <span><Num value={l.qty} kind={l.kind === 'عمالة' ? 'hours' : 'num'} dp={l.kind === 'عمالة' ? undefined : 0} /> <span className="text-[9px] text-slate-400">{l.unit}</span></span> },
    { key: 'rate', header: 'السعر', numeric: true, render: (l) => <Num value={l.rate} kind="money" tone="muted" /> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (l) => <Num value={l.amount} kind="money" bold />, total: (rows) => <Num value={rows.reduce((s, l) => s + l.amount, 0)} kind="money" tone="total" bold /> },
    { key: 'rm', header: '', align: 'center', width: '32px', render: (l) => !locked && <button onClick={() => removeLine(l.id)} className="text-slate-300 hover:text-red-600"><X className="w-3.5 h-3.5" /></button> },
  ]

  return (
    <Page screen={screen} icon={<FileText className="w-4 h-4" />}>
      <div className="shrink-0 grid grid-cols-2 gap-3">
        {/* ── Left: builder ── */}
        <div className="space-y-3 min-w-0">
          <Card title="عناصر البناء" icon={<Calculator className="w-3.5 h-3.5" />} refId="FR-BIL-9" dense bodyClass="p-3 space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <Field label="العميل"><Select value={clientId} onChange={(e) => { setClientId(e.target.value); setPkg('كل الحزم'); setLines([]); setIssuedNote('') }}>{CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
              <Field label="الفترة"><Select value={period} onChange={(e) => { setPeriod(e.target.value); setPkg('كل الحزم'); setLines([]); setIssuedNote('') }}>{PERIODS.map((p) => <option key={p}>{p}</option>)}</Select></Field>
              <Field label="الحزمة" hint="FR-BIL-9"><Select value={pkg} onChange={(e) => { setPkg(e.target.value); setLines([]); setIssuedNote('') }}>{packages.map((p) => <option key={p} value={p}>{packageLabel(p)}</option>)}</Select></Field>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button variant="primary" icon={<Calculator className="w-3.5 h-3.5" />} onClick={recalc} disabled={locked}>احتساب</Button>
              <Button icon={<Eye className="w-3.5 h-3.5" />} onClick={() => setPreviewOpen(true)}>معاينة</Button>
              <Button variant="success" icon={<Send className="w-3.5 h-3.5" />} onClick={() => setConfirmOpen(true)} disabled={locked || lines.length === 0}>إصدار الفاتورة</Button>
              {locked && <Badge tone="red" dot>مقفل — {existing?.status}</Badge>}
              {issuedNote && <Badge tone="emerald" dot>صادرة — {client.name} · {period} <Code>{issuedNote}</Code></Badge>}
            </div>
            {excludedCount > 0 && <p className="text-[10px] text-amber-700">تنبيه: <Num value={excludedCount} kind="int" className="text-[10px]" /> بند غير قابل للفوترة استُبعد من هذا الاحتساب (كلفة على حساب الشركة) — انظر B-1.</p>}
          </Card>

          {locked ? (
            <Callout tone="red" icon={<Lock className="w-3.5 h-3.5" />} title="فاتورة هذه الفترة صادرة بالفعل" right={<RefTag>PRD-INV-19</RefTag>}>
              الفاتورة {client.name} · {period} <Code>{existing?.id}</Code> بحالة «{existing?.status}» — بنودها غير قابلة للتعديل. أي تصحيح لاحق يجب أن يمر عبر إشعار دائن (شاشة B-6)، وليس تعديلاً مباشراً على هذا السجل.
            </Callout>
          ) : (
            <Card
              title="بنود الفاتورة — مجمّعة بالمسمى الفوتري"
              icon={<ReceiptText className="w-3.5 h-3.5" />} refId="FR-BIL-1"
              dense footer={<RowCount n={lines.length} label="بند" />}
              bodyClass="p-0"
            >
              {lines.length === 0 ? (
                <EmptyState icon={<Calculator className="w-5 h-5" />} title="لم يُحتسب بعد لهذا الاختيار" hint="اضغط «احتساب» لجلب بنود العمالة المجمّعة والبنود غير العمالية لهذا العميل/الفترة/الحزمة — فترة آب ٢٠٢٦ هي الوحيدة التي تحمل ساعات مصنَّفة في هذه البيانات التجريبية" />
              ) : (
                <DataTable cols={cols} rows={lines} rowKey={(l) => l.id} footer countLabel="بند" dense />
              )}
              <div className="p-2.5 border-t border-slate-200 flex items-center gap-2 bg-slate-50">
                <Select value={addCode} onChange={(e) => setAddCode(e.target.value)} className="flex-1">
                  <option value="">+ إضافة بند غير عمالي من الكتالوج…</option>
                  {clientItems.map((i) => <option key={i.code} value={i.code}>{i.name} — {i.unit}</option>)}
                </Select>
                <Input numeric type="number" min={1} value={addQty} onChange={(e) => setAddQty(Math.max(1, Number(e.target.value)))} className="w-16" />
                <Button icon={<Plus className="w-3.5 h-3.5" />} onClick={addLine} disabled={!addCode}>إضافة</Button>
              </div>
            </Card>
          )}

          <div className="grid grid-cols-3 gap-2">
            <KpiCard label="بنود العمالة" value={<Num value={locked ? existing!.laborTotal : laborTotal} kind="money" />} tone="blue" />
            <KpiCard label="بنود غير عمالية" value={<Num value={locked ? existing!.nonLaborTotal : nonLaborTotal} kind="money" />} tone="purple" />
            <KpiCard label="الإجمالي" value={<Num value={locked ? existing!.total : grandTotal} kind="money" tone="total" />} tone="emerald" />
          </div>
        </div>

        {/* ── Right: live template preview ── */}
        <Card
          title="معاينة القالب — يتغيّر حسب العميل" icon={<Eye className="w-3.5 h-3.5" />} refId="FR-BIL-1"
          className="min-w-0" bodyClass="p-0"
        >
          <DocumentPreview clientName={client.name} template={client.invoiceTemplate} tone={tone} period={period} pkg={packageLabel(pkg)} lines={locked ? [] : lines} lineCount={locked ? existing!.lines : lines.length}
            laborTotal={locked ? existing!.laborTotal : laborTotal} nonLaborTotal={locked ? existing!.nonLaborTotal : nonLaborTotal} grandTotal={locked ? existing!.total : grandTotal}
            recognisesHolidays={client.recognisesHolidays} specialMonthFace={client.specialMonthFace} poNumber={existing?.poNumber} status={existing?.status ?? (issuedNote ? 'صادرة' : 'مسوّدة')} invoiceSummary={`${client.name} · ${period}`} invoiceNumber={existing?.id ?? (issuedNote || undefined)} dueAt={existing?.dueAt} />
        </Card>
      </div>

      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} title="معاينة كاملة للفاتورة" icon={<Eye className="w-4 h-4" />} width="max-w-3xl" footer={<Button onClick={() => setPreviewOpen(false)}>إغلاق</Button>}>
        <DocumentPreview clientName={client.name} template={client.invoiceTemplate} tone={tone} period={period} pkg={packageLabel(pkg)} lines={locked ? [] : lines} lineCount={locked ? existing!.lines : lines.length}
          laborTotal={locked ? existing!.laborTotal : laborTotal} nonLaborTotal={locked ? existing!.nonLaborTotal : nonLaborTotal} grandTotal={locked ? existing!.total : grandTotal}
          recognisesHolidays={client.recognisesHolidays} specialMonthFace={client.specialMonthFace} poNumber={existing?.poNumber} status={existing?.status ?? (issuedNote ? 'صادرة' : 'مسوّدة')} invoiceSummary={`${client.name} · ${period}`} invoiceNumber={existing?.id ?? (issuedNote || undefined)} dueAt={existing?.dueAt} bare />
      </Modal>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="تأكيد إصدار الفاتورة" icon={<ShieldAlert className="w-4 h-4" />} refId="PRD-INV-19"
        footer={<><Button onClick={() => setConfirmOpen(false)}>إلغاء</Button><Button variant="success" icon={<Send className="w-3.5 h-3.5" />} onClick={issue}>تأكيد الإصدار</Button></>}>
        <p className="text-xs text-slate-700">
          سيتم إصدار فاتورة لعميل <span className="font-bold">{client.name}</span> عن فترة <span className="font-bold">{period}</span> بإجمالي{' '}
          <Num value={grandTotal} kind="money" tone="total" bold />. بعد الإصدار تصبح بنود الفاتورة غير قابلة للتعديل مباشرة (<Code>PRD-INV-19</Code>) — أي تصحيح لاحق يتم عبر إشعار دائن.
        </p>
      </Modal>
    </Page>
  )
}

function DocumentPreview({
  clientName, template, tone, period, pkg, lines, lineCount, laborTotal, nonLaborTotal, grandTotal, recognisesHolidays, specialMonthFace, poNumber, status, invoiceSummary, invoiceNumber, dueAt, bare,
}: {
  clientName: string; template: string; tone: Tone; period: string; pkg: string; lines: Line[]; lineCount: number
  laborTotal: number; nonLaborTotal: number; grandTotal: number
  recognisesHolidays: boolean; specialMonthFace: string; poNumber?: string; status: string; invoiceSummary: string; invoiceNumber?: string; dueAt?: string; bare?: boolean
}) {
  const headerTone: Record<Tone, string> = {
    blue: 'bg-blue-600', emerald: 'bg-emerald-600', amber: 'bg-amber-600', purple: 'bg-purple-600',
    cyan: 'bg-cyan-600', orange: 'bg-orange-600', pink: 'bg-pink-600', slate: 'bg-slate-700', red: 'bg-red-600',
  }
  return (
    <div className={bare ? '' : 'h-full overflow-y-auto'}>
      <div className={`${headerTone[tone]} text-white px-4 py-3 flex items-center justify-between`}>
        <div>
          <div className="text-[10px] opacity-80">{template}</div>
          <div className="font-bold text-sm">{clientName}</div>
        </div>
        <Badge tone={status === 'مسوّدة' ? 'slate' : 'emerald'} className="!bg-white/15 !text-white !border-white/30">{status}</Badge>
      </div>
      <div className="p-3.5 space-y-3">
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div><span className="text-slate-400">الفاتورة</span><div className="font-bold">{invoiceSummary}{invoiceNumber && <Code className="mr-1">{invoiceNumber}</Code>}</div></div>
          <div><span className="text-slate-400">الفترة</span><div className="font-bold">{period}</div></div>
          <div><span className="text-slate-400">أمر الشراء</span><div className="font-bold"><Code>{poNumber ?? '—'}</Code></div></div>
          <div><span className="text-slate-400">الحزمة</span><div className="font-bold">{pkg}</div></div>
          {dueAt && <div><span className="text-slate-400">تاريخ الاستحقاق</span><div className="font-bold"><Code>{fmtDate(dueAt)}</Code></div></div>}
        </div>
        <div className="border-t border-slate-200 pt-2 flex flex-wrap gap-1.5">
          <Badge tone="slate">{recognisesHolidays ? 'يعترف بالعطل الرسمية' : 'لا يعترف بالعطل الرسمية'}</Badge>
          <Badge tone="slate">وجه الشهر الخاص: {specialMonthFace}</Badge>
        </div>
        {lines.length > 0 && (
          <table className="w-full text-[10px]">
            <thead><tr className="border-b border-slate-300 text-slate-500"><th className="text-right py-1">البند</th><th className="text-left py-1">الكمية</th><th className="text-left py-1">المبلغ</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="border-b border-slate-100">
                  <td className="py-1">{l.label}</td>
                  <td className="text-left"><Num value={l.qty} kind="num" dp={1} /></td>
                  <td className="text-left"><Num value={l.amount} kind="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="border-t border-slate-300 pt-2 space-y-1 text-[11px]">
          <div className="flex justify-between"><span className="text-slate-500">إجمالي العمالة</span><Num value={laborTotal} kind="money" /></div>
          <div className="flex justify-between"><span className="text-slate-500">إجمالي غير العمالة</span><Num value={nonLaborTotal} kind="money" /></div>
          <div className="flex justify-between text-sm font-bold pt-1 border-t border-slate-200"><span>الإجمالي المستحق</span><Num value={grandTotal} kind="money" tone="total" /></div>
          {/* PRD-INV-9 — the printed face declares the line count behind its total. */}
          <div className="flex justify-end pt-0.5"><RowCount n={lineCount} label="بند فوترة" /></div>
        </div>
      </div>
    </div>
  )
}
