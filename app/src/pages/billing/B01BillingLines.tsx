import { useMemo, useState } from 'react'
import { ListOrdered, ArrowRightLeft, Layers, Building2 } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { WhyThisNumber, type TraceStep } from '../../ui/Trace'
import { BILLING_LINES, type BillingLine } from '../../data/billing'
import { CLIENTS, SITES, HOUR_CLASSES } from '../../data/core'
import type { ScreenDef } from '../../nav/screens'

const clientName = (id: string) => CLIENTS.find((c) => c.id === id)?.name ?? id
const siteName = (id: string) => SITES.find((s) => s.id === id)?.name ?? id
const hourClassTone = (label: string) => HOUR_CLASSES.find((h) => h.label === label)?.tone ?? 'slate'

/** §4.5 / G1 — the same input hours, resolved down two independent price paths. */
function traceFor(row: BillingLine): TraceStep[] {
  return [
    { layer: 'مدخل', label: 'ساعات معتمدة من الدوام المصنَّف', detail: `${row.name} — ${row.jobNo} — ${row.hourClass}`, value: row.hours, unit: 'س' },
    { layer: 'استهداف', label: 'المسمى الفوتري والدرجة', detail: `${row.billingTitle} — درجة ${row.grade}` },
    { layer: 'قالب', label: 'المسار الأول — سعر الكلفة (للعامل)', detail: 'من عقد التوظيف الشخصي', value: row.costRate, unit: 'د/س' },
    { layer: 'قالب', label: 'المسار الثاني — سعر البيع (للعميل)', detail: `من قائمة أسعار ${clientName(row.clientId)}`, value: row.saleRate, unit: 'د/س' },
    { layer: 'ناتج', label: row.billable ? 'الإيراد المفوتَر للعميل' : 'كلفة فقط — البند غير قابل للفوترة', detail: row.billable ? undefined : `محمَّلة على قسم ${row.costCentre}`, value: row.revenue },
  ]
}

type GroupRow = { key: string; label: string; hours: number; cost: number; revenue: number; count: number }
function groupBy(rows: BillingLine[], keyOf: (r: BillingLine) => string): GroupRow[] {
  const map = new Map<string, GroupRow>()
  for (const r of rows) {
    const key = keyOf(r)
    const g = map.get(key) ?? { key, label: key, hours: 0, cost: 0, revenue: 0, count: 0 }
    g.hours += r.hours; g.cost += r.cost; g.revenue += r.revenue; g.count += 1
    map.set(key, g)
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue)
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [client, setClient] = useState('الكل')
  const [site, setSite] = useState('الكل')
  const [hourClass, setHourClass] = useState('الكل')
  const [billable, setBillable] = useState('الكل')
  const [selected, setSelected] = useState<string | undefined>()

  const sitesForClient = client === 'الكل' ? SITES : SITES.filter((s) => s.client === client)

  const filtered = useMemo(() => BILLING_LINES.filter((r) =>
    (client === 'الكل' || r.clientId === client) &&
    (site === 'الكل' || r.siteId === site) &&
    (hourClass === 'الكل' || r.hourClass === hourClass) &&
    (billable === 'الكل' || (billable === 'نعم' ? r.billable : !r.billable)),
  ), [client, site, hourClass, billable])

  const totals = useMemo(() => filtered.reduce((a, r) => ({
    cost: a.cost + r.cost, revenue: a.revenue + r.revenue,
    nonBillableCost: a.nonBillableCost + (r.billable ? 0 : r.cost),
    nonBillableCount: a.nonBillableCount + (r.billable ? 0 : 1),
  }), { cost: 0, revenue: 0, nonBillableCost: 0, nonBillableCount: 0 }), [filtered])
  const margin = totals.revenue - totals.cost

  const byHourClass = useMemo(() => groupBy(filtered, (r) => r.hourClass), [filtered])
  const byDept = useMemo(() => groupBy(filtered, (r) => r.costCentre), [filtered])

  const cols: Col<BillingLine>[] = [
    { key: 'emp', header: 'الموظف', sticky: true, render: (r) => <div><div className="font-bold text-slate-800">{r.name}</div><Code className="text-[10px] text-slate-400">{r.jobNo} · {siteName(r.siteId)}</Code></div> },
    { key: 'title', header: 'المسمى الفوتري', render: (r) => r.billingTitle },
    { key: 'grade', header: 'الدرجة', align: 'center', render: (r) => <Badge tone="slate">{r.grade}</Badge> },
    { key: 'hc', header: 'صنف الساعة', render: (r) => <Badge tone={hourClassTone(r.hourClass)}>{r.hourClass}</Badge> },
    { key: 'hours', header: 'الساعات', numeric: true, render: (r) => <Num value={r.hours} kind="hours" />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.hours, 0)} kind="hours" tone="total" /> },
    { key: 'costRate', header: 'سعر الكلفة', sub: 'د/س', numeric: true, render: (r) => <Num value={r.costRate} kind="money" tone="muted" /> },
    { key: 'saleRate', header: 'سعر البيع', sub: 'د/س', numeric: true, render: (r) => <Num value={r.saleRate} kind="money" tone="good" /> },
    { key: 'cost', header: 'الكلفة', numeric: true, render: (r) => <Num value={r.cost} kind="money" />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.cost, 0)} kind="money" tone="total" /> },
    { key: 'revenue', header: 'الإيراد', numeric: true, render: (r) => <WhyThisNumber value={r.revenue} kind="money" steps={traceFor(r)} />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.revenue, 0)} kind="money" tone="total" /> },
    { key: 'margin', header: 'الهامش', numeric: true, render: (r) => <Num value={r.revenue - r.cost} kind="money" tone={r.revenue - r.cost < 0 ? 'bad' : 'good'} bold />, total: (rows) => { const m = rows.reduce((s, r) => s + (r.revenue - r.cost), 0); return <Num value={m} kind="money" tone={m < 0 ? 'bad' : 'total'} bold /> } },
    { key: 'billable', header: 'قابل للفوترة', align: 'center', render: (r) => r.billable ? <Badge tone="emerald" dot>نعم</Badge> : <Badge tone="red" dot>لا — كلفة فقط</Badge> },
    { key: 'costCentre', header: 'القسم المحمَّل بالكلفة', render: (r) => <span className="text-slate-600">{r.costCentre}</span> },
  ]

  const groupCols: Col<GroupRow>[] = [
    { key: 'label', header: 'الفئة', render: (g) => g.label },
    { key: 'count', header: 'بنود', numeric: true, align: 'center', render: (g) => <Num value={g.count} kind="int" /> },
    { key: 'hours', header: 'الساعات', numeric: true, render: (g) => <Num value={g.hours} kind="hours" /> },
    { key: 'cost', header: 'الكلفة', numeric: true, render: (g) => <Num value={g.cost} kind="money" /> },
    { key: 'revenue', header: 'الإيراد', numeric: true, render: (g) => <Num value={g.revenue} kind="money" /> },
    { key: 'margin', header: 'الهامش', numeric: true, render: (g) => <Num value={g.revenue - g.cost} kind="money" tone={g.revenue - g.cost < 0 ? 'bad' : 'good'} bold /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ListOrdered className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="العميل">
            <ControlSelect value={client} onChange={(e) => { setClient(e.target.value); setSite('الكل') }}>
              <option>الكل</option>
              {CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الموقع">
            <ControlSelect value={site} onChange={(e) => setSite(e.target.value)}>
              <option>الكل</option>
              {sitesForClient.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="صنف الساعة">
            <ControlSelect value={hourClass} onChange={(e) => setHourClass(e.target.value)}>
              <option>الكل</option>
              {HOUR_CLASSES.map((h) => <option key={h.code} value={h.label}>{h.label}</option>)}
            </ControlSelect>
          </Control>
          <Control label="قابل للفوترة">
            <ControlSelect value={billable} onChange={(e) => setBillable(e.target.value)}>
              <option>الكل</option>
              <option>نعم</option>
              <option>لا</option>
            </ControlSelect>
          </Control>
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" title="سجل واحد، سعران" icon={<ArrowRightLeft className="w-3.5 h-3.5" />} right={<RefTag>§5.7.1</RefTag>}>
        نفس ساعات الحضور المصنَّفة تُسعَّر مرتين من نفس السجل، بلا إعادة إدخال: مرة بسعر الكلفة الذي يُدفع للعامل (عمود «سعر الكلفة»)، ومرة بسعر البيع الذي يُفوتَر للعميل (عمود «سعر البيع») — على نفس السطر. البنود غير القابلة للفوترة تبقى ظاهرة بكلفتها فقط، لا تُخفى.
      </Callout>

      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="إجمالي الكلفة" value={<Num value={totals.cost} kind="money" />} tone="slate" context={<span>سعر العامل — <Num value={filtered.length} kind="int" bold /> بند</span>} />
        <KpiCard label="إجمالي الإيراد" value={<Num value={totals.revenue} kind="money" />} tone="blue" context={<span>سعر البيع — <RowCount n={filtered.length} label="بند" /></span>} />
        <KpiCard label="الهامش" value={<Num value={margin} kind="money" tone={margin < 0 ? 'bad' : 'good'} />} tone={margin < 0 ? 'red' : 'emerald'} context={totals.revenue ? <span><Num value={(margin / totals.revenue) * 100} dp={1} tone={margin < 0 ? 'bad' : 'good'} />٪ من الإيراد · <RowCount n={filtered.length} label="بند" /></span> : <RowCount n={filtered.length} label="بند" />} />
        <KpiCard label="كلفة غير قابلة للفوترة" value={<Num value={totals.nonBillableCost} kind="money" tone="bad" />} tone="red" context={<span>على حساب الشركة — <Num value={totals.nonBillableCount} kind="int" bold /> بند</span>} />
      </div>

      <Card className="shrink-0" title="بنود الفوترة" icon={<ListOrdered className="w-3.5 h-3.5" />} refId="FR-BIL-4" dense footer={<RowCount n={filtered.length} label="بند" />}>
        <DataTable
          cols={cols} rows={filtered} rowKey={(r) => r.id} footer countLabel="بند"
          onRowClick={(r) => setSelected(r.id)} selectedKey={selected}
          rowTone={(r) => (r.billable ? undefined : 'muted')}
        />
      </Card>

      <div className="grid grid-cols-2 gap-3 min-h-0">
        <Card title="ملخص حسب صنف الساعة" icon={<Layers className="w-3.5 h-3.5" />} dense footer={<RowCount n={byHourClass.length} label="صنف" />}>
          <DataTable cols={groupCols} rows={byHourClass} rowKey={(g) => g.key} dense />
        </Card>
        <Card title="ملخص الكلفة حسب القسم المحمَّل عليها" icon={<Building2 className="w-3.5 h-3.5" />} refId="FR-BIL-4" dense footer={<RowCount n={byDept.length} label="قسم" />}>
          <DataTable cols={groupCols} rows={byDept} rowKey={(g) => g.key} dense />
        </Card>
      </div>
    </Page>
  )
}
