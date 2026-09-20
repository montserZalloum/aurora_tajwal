import { useMemo, useState } from 'react'
import { TrendingUp, Timer, CalendarClock, Shuffle, Building2 } from 'lucide-react'
import { BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LineChart, Line } from 'recharts'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { PROFITABILITY, type Profitability, CLIENTS, SITES, SPECIAL_MONTHS, ROSTER_VARIANCE } from '@tajwal/seed-data'
import { useWorkPackageNames } from '../../api/name-resolvers'
import type { ScreenDef } from '../../nav/screens'

const PERIODS = ['حزيران 2026', 'تموز 2026', 'آب 2026']
const sitesOf = (clientId: string) => SITES.filter((s) => s.client === clientId).map((s) => s.id)
const clientName = (id: string) => CLIENTS.find((c) => c.id === id)?.nameEn ?? 'عميل غير معروف'

const COLOR_REVENUE = '#2563eb'
const COLOR_COST = '#f97316'
const COLOR_MARGIN = '#059669'

function ChartTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-slate-200 rounded shadow-lg px-2.5 py-1.5 text-[11px]">
      <div className="font-bold text-slate-700 mb-1">{label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center gap-2 justify-between">
          <span className="flex items-center gap-1 text-slate-500"><span className="w-2 h-2 rounded-sm inline-block" style={{ background: p.color }} />{p.dataKey === 'revenue' ? 'الإيراد' : p.dataKey === 'cost' ? 'الكلفة' : 'الهامش'}</span>
          <span className="num font-bold text-slate-800">{Number(p.value).toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
        </div>
      ))}
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState('آب 2026')
  const [client, setClient] = useState('الكل')

  const tableRows = client === 'الكل' ? PROFITABILITY.filter((r) => r.period === period) : PROFITABILITY.filter((r) => r.clientId === client)
  const packageIds = useMemo(() => [...new Set(tableRows.map((r) => r.packageId))], [tableRows])
  const workPackageNames = useWorkPackageNames(packageIds)

  const totals = useMemo(() => tableRows.reduce((a, r) => ({
    revenue: a.revenue + r.revenue, cost: a.cost + r.cost, margin: a.margin + r.margin,
    specialGap: a.specialGap + r.specialMonthGap, rosterVar: a.rosterVar + r.rosterVariance,
  }), { revenue: 0, cost: 0, margin: 0, specialGap: 0, rosterVar: 0 }), [tableRows])
  const avgMarginPct = totals.revenue ? (totals.margin / totals.revenue) * 100 : 0

  const barData = PROFITABILITY.filter((r) => r.period === period).map((r) => ({ clientId: r.clientId, name: clientName(r.clientId), revenue: r.revenue, cost: r.cost }))
  const trendData = PERIODS.map((p) => {
    const rows = client === 'الكل' ? PROFITABILITY.filter((r) => r.period === p) : PROFITABILITY.filter((r) => r.period === p && r.clientId === client)
    return { period: p, margin: +rows.reduce((s, r) => s + r.margin, 0).toFixed(0) }
  })

  const drillSpecial = client === 'الكل' ? [] : SPECIAL_MONTHS.filter((sm) => sitesOf(client).includes(sm.siteId))
  const drillRoster = client === 'الكل' ? [] : ROSTER_VARIANCE.filter((rv) => sitesOf(client).includes(rv.siteId))

  const cols: Col<Profitability>[] = [
    { key: 'client', header: 'العميل', sticky: true, render: (r) => <span className="font-bold text-slate-800">{CLIENTS.find((c) => c.id === r.clientId)?.name}</span> },
    { key: 'pkg', header: 'الحزمة', render: (r) => <span>{workPackageNames.byId.get(r.packageId) ?? (workPackageNames.isPending ? 'جارٍ تحميل الحزمة…' : 'حزمة عمل')}</span> },
    { key: 'period', header: 'الفترة', render: (r) => r.period },
    { key: 'head', header: 'نفس العمال', numeric: true, render: (r) => <Num value={r.headcount} kind="int" /> },
    { key: 'revenue', header: 'الإيراد', numeric: true, render: (r) => <Num value={r.revenue} kind="money" />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.revenue, 0)} kind="money" tone="total" /> },
    { key: 'cost', header: 'الكلفة', numeric: true, render: (r) => <Num value={r.cost} kind="money" />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.cost, 0)} kind="money" tone="total" /> },
    { key: 'margin', header: 'الهامش', numeric: true, render: (r) => <Num value={r.margin} kind="money" bold />, total: (rows) => <Num value={rows.reduce((s, r) => s + r.margin, 0)} kind="money" tone="total" bold /> },
    { key: 'marginPct', header: 'الهامش٪', numeric: true, render: (r) => <Num value={r.marginPct} dp={1} suffix="٪" /> },
    { key: 'special', header: 'فجوة الشهر الخاص', sub: '§5.7.4', numeric: true, render: (r) => <Num value={r.specialMonthGap} kind="money" /> },
    { key: 'roster', header: 'فروقات الروستر', sub: 'BR-24', numeric: true, render: (r) => <Num value={r.rosterVariance} kind="money" /> },
    { key: 'reconciled', header: 'الهامش المُعدَّل', numeric: true, render: (r) => { const v = r.margin - r.specialMonthGap - r.rosterVariance; return <Num value={v} kind="money" tone={v < 0 ? 'bad' : 'good'} bold /> } },
  ]

  const rosterCols: Col<(typeof ROSTER_VARIANCE)[number]>[] = [
    { key: 'dept', header: 'القسم', render: (r) => r.department },
    { key: 'heads', header: 'رؤوس معلَنة / موظَّفة', numeric: true, render: (r) => <span><Num value={r.declaredHeads} kind="int" />/<Num value={r.employedHeads} kind="int" /></span> },
    { key: 'hours', header: 'ساعات معلَنة / فعلية', numeric: true, render: (r) => <span><Num value={r.declaredHours} kind="int" />/<Num value={r.actualHours} kind="int" /></span> },
    { key: 'gap', header: 'الفجوة (ساعة)', numeric: true, render: (r) => <Num value={r.gapHours} kind="int" /> },
    { key: 'priced', header: 'الفجوة مسعَّرة', numeric: true, render: (r) => <Num value={r.pricedGap} kind="money" bold /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<TrendingUp className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفترة"><ControlSelect value={period} onChange={(e) => setPeriod(e.target.value)} disabled={client !== 'الكل'}>{PERIODS.map((p) => <option key={p}>{p}</option>)}</ControlSelect></Control>
          <Control label="العميل — تفصيل"><ControlSelect value={client} onChange={(e) => setClient(e.target.value)}><option>الكل</option>{CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</ControlSelect></Control>
        </>
      }
    >
      <Callout className="shrink-0" tone="emerald" icon={<Timer className="w-3.5 h-3.5" />} title="من أسبوع عمل يدوي إلى أقل من 60 ثانية" right={<RefTag>FR-BIL-7 · §5.7.4</RefTag>}>
        هذا العرض يستبدل التجميع اليدوي الذي كان يُجرى عند كل تجديد عقد (نحو أسبوع عمل محاسبي) بمطابقة فورية بين الإيراد وكلفة نفس العمال، شاملة فجوة الشهر الخاص وفروقات الروستر كخطي تسوية صريحين — لا احتساب مخفي.
      </Callout>

      <div className="shrink-0 grid grid-cols-5 gap-3">
        <KpiCard label="الإيراد" value={<Num value={totals.revenue} kind="money" />} tone="blue" icon={<TrendingUp className="w-4 h-4" />} context={<RowCount n={tableRows.length} label="سطر" />} />
        <KpiCard label="الكلفة" value={<Num value={totals.cost} kind="money" />} tone="orange" context={<RowCount n={tableRows.length} label="سطر" />} />
        <KpiCard label="الهامش" value={<Num value={totals.margin} kind="money" tone={totals.margin < 0 ? 'bad' : 'good'} />} tone={totals.margin < 0 ? 'red' : 'emerald'} context={<span><Num value={avgMarginPct} dp={1} />٪ · <RowCount n={tableRows.length} label="سطر" /></span>} />
        <KpiCard label="فجوة الشهر الخاص" value={<Num value={totals.specialGap} kind="money" />} tone="purple" icon={<CalendarClock className="w-4 h-4" />} context={<RowCount n={tableRows.length} label="سطر" />} />
        <KpiCard label="فروقات الروستر" value={<Num value={totals.rosterVar} kind="money" />} tone="cyan" icon={<Shuffle className="w-4 h-4" />} context={<RowCount n={tableRows.length} label="سطر" />} />
      </div>

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <Card title="الإيراد مقابل الكلفة لكل عميل" icon={<Building2 className="w-3.5 h-3.5" />} refId="FR-BIL-7" bodyClass="p-2">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={barData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
              <CartesianGrid vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 9, fill: '#94a3b8' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
              <YAxis tick={{ fontSize: 9, fill: '#94a3b8', fontFamily: 'monospace' }} axisLine={false} tickLine={false} width={44} tickFormatter={(v) => Number(v).toLocaleString('en-US')} />
              <Tooltip content={<ChartTip />} cursor={{ fill: '#f1f5f9' }} />
              <Legend wrapperStyle={{ fontSize: 10 }} formatter={(v) => (v === 'revenue' ? 'الإيراد' : 'الكلفة')} />
              <Bar dataKey="revenue" radius={[3, 3, 0, 0]}>
                {barData.map((d) => <Cell key={d.clientId} fill={COLOR_REVENUE} opacity={client === 'الكل' || client === d.clientId ? 1 : 0.3} />)}
              </Bar>
              <Bar dataKey="cost" radius={[3, 3, 0, 0]}>
                {barData.map((d) => <Cell key={d.clientId} fill={COLOR_COST} opacity={client === 'الكل' || client === d.clientId ? 1 : 0.3} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>

        <Card title="اتجاه الهامش عبر الفترات الثلاث" icon={<TrendingUp className="w-3.5 h-3.5" />} refId="§5.7.4" bodyClass="p-2">
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="period" tick={{ fontSize: 9, fill: '#94a3b8' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
              <YAxis tick={{ fontSize: 9, fill: '#94a3b8', fontFamily: 'monospace' }} axisLine={false} tickLine={false} width={44} tickFormatter={(v) => Number(v).toLocaleString('en-US')} />
              <Tooltip content={<ChartTip />} cursor={{ stroke: '#cbd5e1' }} />
              <Line type="monotone" dataKey="margin" stroke={COLOR_MARGIN} strokeWidth={2} dot={{ r: 3, fill: COLOR_MARGIN }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <Card className="shrink-0"
        title={client === 'الكل' ? `الربحية — ${period}` : `الربحية — ${CLIENTS.find((c) => c.id === client)?.name} عبر الفترات`}
        icon={<TrendingUp className="w-3.5 h-3.5" />} refId="FR-BIL-7" dense footer={<RowCount n={tableRows.length} label="سطر" />}
      >
        <DataTable cols={cols} rows={tableRows} rowKey={(r) => `${r.clientId}-${r.period}`} footer countLabel="سطر" />
      </Card>

      {client !== 'الكل' && (
        <div className="grid grid-cols-2 gap-3">
          <Card title="فجوة الشهر الخاص — تفصيل" icon={<CalendarClock className="w-3.5 h-3.5" />} refId="FR-ROS-5a(d)" dense bodyClass="p-3 space-y-2">
            {drillSpecial.length === 0 ? <p className="text-[11px] text-slate-400">لا شهور خاصة مسجَّلة لمواقع هذا العميل.</p> : drillSpecial.map((sm) => (
              <div key={sm.id} className="border border-slate-200 rounded p-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">{sm.month} — {SITES.find((s) => s.id === sm.siteId)?.name}</span>
                  <Badge tone={sm.mode === 'قيمة' ? 'blue' : 'purple'}>{sm.mode}</Badge>
                </div>
                <div className="flex items-center gap-3 mt-1 text-slate-500">
                  <span>وجه الرواتب: <Num value={sm.payrollFace} kind="int" /></span>
                  <span>وجه الفوترة: <Num value={sm.billingFace} kind="int" /></span>
                  <span className="text-red-500 font-bold">الفجوة: <Num value={sm.billingFace - sm.payrollFace} kind="int" tone="bad" /></span>
                </div>
                <p className="text-slate-400 mt-1">{sm.note}</p>
              </div>
            ))}
          </Card>
          <Card title="فروقات الروستر — تفصيل حسب القسم" icon={<Shuffle className="w-3.5 h-3.5" />} refId="BR-24" dense footer={<RowCount n={drillRoster.length} label="قسم" />}>
            <DataTable cols={rosterCols} rows={drillRoster} rowKey={(r) => `${r.siteId}-${r.department}`} dense />
          </Card>
        </div>
      )}
    </Page>
  )
}
