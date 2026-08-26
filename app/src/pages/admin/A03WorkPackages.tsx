import { useState } from 'react'
import { PackageOpen, Search, Wallet, TrendingDown, ClipboardList, RefreshCcw, AlertTriangle } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Stat, ReadOnly } from '../../ui/Field'
import { Drawer } from '../../ui/Modal'
import { fmtDate } from '../../lib/format'
import { cn } from '../../lib/utils'
import { WORK_PACKAGES, CLIENTS, clientById, type WorkPackage } from '../../data'
import type { ScreenDef } from '../../nav/screens'

const STATUS_OPTIONS = ['الكل', 'نشطة', 'مكتملة', 'معلّقة'] as const
type StatusFilter = (typeof STATUS_OPTIONS)[number]

const STATUS_TONE: Record<WorkPackage['status'], 'emerald' | 'blue' | 'amber'> = {
  'نشطة': 'emerald', 'مكتملة': 'blue', 'معلّقة': 'amber',
}

type ClientSummary = { clientId: string; clientName: string; count: number; budget: number; consumed: number }

function consumptionTone(pct: number): 'emerald' | 'amber' | 'red' {
  if (pct >= 100) return 'red'
  if (pct >= 85) return 'amber'
  return 'emerald'
}

function ProgressBar({ budget, consumed }: { budget: number; consumed: number }) {
  const pct = budget > 0 ? (consumed / budget) * 100 : 0
  const clamped = Math.min(100, pct)
  const tone = consumptionTone(pct)
  const bar = { emerald: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500' }[tone]
  return (
    <div className="min-w-[120px]">
      <div className="h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
        <div className={cn('h-full rounded-full', bar)} style={{ width: `${clamped}%` }} />
      </div>
      <div className="flex items-center justify-between mt-0.5">
        <span className={cn('num text-[10px] font-bold', tone === 'red' ? 'text-red-600' : tone === 'amber' ? 'text-amber-600' : 'text-emerald-600')}>
          {pct.toFixed(0)}٪
        </span>
        {pct >= 100 && <AlertTriangle className="w-3 h-3 text-red-500" />}
      </div>
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [query, setQuery] = useState('')
  const [clientFilter, setClientFilter] = useState('الكل')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('الكل')
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [statusOverride, setStatusOverride] = useState<Record<string, WorkPackage['status']>>({})
  const [flash, setFlash] = useState<string | null>(null)

  function showFlash(msg: string) {
    setFlash(msg)
    window.setTimeout(() => setFlash(null), 2800)
  }

  function effStatus(wp: WorkPackage) { return statusOverride[wp.id] ?? wp.status }

  const filtered = WORK_PACKAGES.filter((wp) => {
    const q = query.trim()
    const matchesQ = !q || wp.title.includes(q) || wp.poNumber.includes(q) || wp.id.includes(q) || wp.contractNo.includes(q)
    const matchesClient = clientFilter === 'الكل' || wp.clientId === clientFilter
    const matchesStatus = statusFilter === 'الكل' || effStatus(wp) === statusFilter
    return matchesQ && matchesClient && matchesStatus
  })

  const totalBudget = filtered.reduce((s, wp) => s + wp.budget, 0)
  const totalConsumed = filtered.reduce((s, wp) => s + wp.consumed, 0)
  const totalRemaining = totalBudget - totalConsumed
  const overBudgetCount = filtered.filter((wp) => wp.consumed > wp.budget).length

  const drawerPkg = WORK_PACKAGES.find((wp) => wp.id === drawerId) ?? null

  const clientSummary: ClientSummary[] = CLIENTS
    .map((c) => {
      const pkgs = filtered.filter((wp) => wp.clientId === c.id)
      return {
        clientId: c.id, clientName: c.name, count: pkgs.length,
        budget: pkgs.reduce((s, wp) => s + wp.budget, 0),
        consumed: pkgs.reduce((s, wp) => s + wp.consumed, 0),
      }
    })
    .filter((r) => r.count > 0)
    .sort((a, b) => b.budget - a.budget)

  function cycleStatus(wp: WorkPackage) {
    const order: WorkPackage['status'][] = ['نشطة', 'معلّقة', 'مكتملة']
    const cur = effStatus(wp)
    const next = order[(order.indexOf(cur) + 1) % order.length]
    setStatusOverride((prev) => ({ ...prev, [wp.id]: next }))
    showFlash(`تم تحديث حالة «${wp.title}» إلى «${next}»`)
  }

  const cols: Col<WorkPackage>[] = [
    {
      key: 'title', header: 'حزمة العمل', sticky: true,
      render: (wp) => (
        <div className="min-w-0">
          <div className="font-bold text-slate-800 truncate">{wp.title}</div>
          <div className="text-[10px] text-slate-400 num">{wp.id}</div>
        </div>
      ),
    },
    { key: 'client', header: 'العميل', render: (wp) => <span className="text-[11px]">{clientById(wp.clientId).name}</span> },
    { key: 'contract', header: 'العقد', render: (wp) => <Code>{wp.contractNo}</Code> },
    { key: 'po', header: 'أمر الشراء', render: (wp) => <Code className="font-bold">{wp.poNumber}</Code> },
    { key: 'period', header: 'الفترة', render: (wp) => <span className="num text-[11px]">{fmtDate(wp.from)} → {fmtDate(wp.to)}</span> },
    {
      key: 'budget', header: 'الميزانية', numeric: true, render: (wp) => <Num value={wp.budget} kind="money" dp={0} />,
      total: (rows) => <Num value={rows.reduce((s, r) => s + r.budget, 0)} kind="money" dp={0} tone="total" />,
    },
    {
      key: 'consumed', header: 'المستهلك', numeric: true, render: (wp) => <Num value={wp.consumed} kind="money" dp={0} tone={wp.consumed > wp.budget ? 'bad' : 'auto'} />,
      total: (rows) => <Num value={rows.reduce((s, r) => s + r.consumed, 0)} kind="money" dp={0} tone="total" />,
    },
    { key: 'progress', header: 'الاستهلاك', width: '140px', render: (wp) => <ProgressBar budget={wp.budget} consumed={wp.consumed} /> },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (wp) => <Badge tone={STATUS_TONE[effStatus(wp)]} dot>{effStatus(wp)}</Badge>,
    },
  ]

  const clientCols: Col<ClientSummary>[] = [
    {
      key: 'client', header: 'العميل', sticky: true,
      render: (r) => (
        <span className="flex items-center gap-1.5">
          <span className="font-bold text-slate-800">{r.clientName}</span>
          <Badge tone="slate"><Num value={r.count} kind="int" /> حزمة</Badge>
        </span>
      ),
    },
    {
      key: 'budget', header: 'الميزانية', numeric: true, render: (r) => <Num value={r.budget} kind="money" dp={0} />,
      total: (rows) => <Num value={rows.reduce((s, r) => s + r.budget, 0)} kind="money" dp={0} tone="total" />,
    },
    {
      key: 'consumed', header: 'المستهلك', numeric: true, render: (r) => <Num value={r.consumed} kind="money" dp={0} tone={r.consumed > r.budget ? 'bad' : 'auto'} />,
      total: (rows) => <Num value={rows.reduce((s, r) => s + r.consumed, 0)} kind="money" dp={0} tone="total" />,
    },
    {
      key: 'remaining', header: 'المتبقي', numeric: true, render: (r) => <Num value={r.budget - r.consumed} kind="money" dp={0} tone={r.budget - r.consumed < 0 ? 'bad' : 'good'} />,
      total: (rows) => <Num value={rows.reduce((s, r) => s + (r.budget - r.consumed), 0)} kind="money" dp={0} tone="total" />,
    },
    { key: 'progress', header: 'الاستهلاك', width: '140px', render: (r) => <ProgressBar budget={r.budget} consumed={r.consumed} /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<PackageOpen className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="بحث">
            <Search className="w-3 h-3 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="اسم الحزمة، رقم أمر الشراء…" className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none w-48" />
          </Control>
          <Control label="العميل">
            <ControlSelect value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
              <option value="الكل">كل العملاء</option>
              {CLIENTS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الحالة">
            <ControlSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
              {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
            </ControlSelect>
          </Control>
          <span className="text-[10px] text-slate-400 mr-auto"><Num value={filtered.length} kind="int" /> / <Num value={WORK_PACKAGES.length} kind="int" /> حزمة</span>
          {flash && <Callout tone="emerald" className="py-1 px-2"><span className="text-[11px] font-semibold">{flash}</span></Callout>}
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-4 gap-3">
        <KpiCard label="إجمالي الميزانية" value={<Num value={totalBudget} kind="money" dp={0} />} icon={<Wallet className="w-4 h-4" />} tone="blue" context={<span><Num value={filtered.length} kind="int" /> حزمة</span>} />
        <KpiCard label="المستهلك" value={<Num value={totalConsumed} kind="money" dp={0} />} icon={<TrendingDown className="w-4 h-4" />} tone="amber" context={totalBudget > 0 ? <span><Num value={(totalConsumed / totalBudget) * 100} kind="num" dp={1} suffix="٪" /> من الميزانية</span> : '—'} />
        <KpiCard label="المتبقي" value={<Num value={totalRemaining} kind="money" dp={0} tone={totalRemaining < 0 ? 'bad' : 'auto'} />} icon={<ClipboardList className="w-4 h-4" />} tone={totalRemaining < 0 ? 'red' : 'emerald'} context="ميزانية − مستهلك" />
        <KpiCard label="حزم تجاوزت الميزانية" value={<Num value={overBudgetCount} kind="int" tone={overBudgetCount > 0 ? 'bad' : 'auto'} />} icon={<AlertTriangle className="w-4 h-4" />} tone={overBudgetCount > 0 ? 'red' : 'slate'} context="FR-BIL-9" />
      </div>

      <Card
        className="shrink-0"
        title="توزيع الميزانية حسب العميل" icon={<ClipboardList className="w-3.5 h-3.5" />} bodyClass="p-0"
        footer={<span className="text-[10px] text-slate-500">انقر على عميل لتصفية الجدول أدناه — <Num value={clientSummary.length} kind="int" bold /> عميل ضمن نطاق البحث الحالي</span>}
      >
        {clientSummary.length === 0
          ? <EmptyState title="لا توجد حزم مطابقة للمرشّحات الحالية" />
          : <DataTable cols={clientCols} rows={clientSummary} rowKey={(r) => r.clientId} onRowClick={(r) => setClientFilter(r.clientId)} selectedKey={clientFilter === 'الكل' ? undefined : clientFilter} footer countLabel="عميل" dense />}
      </Card>

      <Card title="حزم العمل وأوامر الشراء" icon={<PackageOpen className="w-3.5 h-3.5" />} refId="FR-BIL-9" bodyClass="p-0" className="shrink-0">
        {filtered.length === 0
          ? <EmptyState title="لا توجد حزم مطابقة" hint="جرّب تعديل البحث أو المرشّحات." />
          : <DataTable cols={cols} rows={filtered} rowKey={(wp) => wp.id} onRowClick={(wp) => setDrawerId(wp.id)} selectedKey={drawerId ?? undefined} footer countLabel="حزمة" />}
      </Card>

      <Drawer open={!!drawerPkg} onClose={() => setDrawerId(null)} title={drawerPkg ? drawerPkg.title : ''} icon={<PackageOpen className="w-4 h-4" />}>
        {drawerPkg && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <ReadOnly label="رقم الحزمة" value={<Code>{drawerPkg.id}</Code>} />
              <ReadOnly label="العميل" value={clientById(drawerPkg.clientId).name} />
              <ReadOnly label="رقم العقد" value={<Code>{drawerPkg.contractNo}</Code>} />
              <ReadOnly label="أمر الشراء" value={<Code>{drawerPkg.poNumber}</Code>} refId="FR-BIL-9" />
              <ReadOnly label="من تاريخ" value={<Code>{fmtDate(drawerPkg.from)}</Code>} />
              <ReadOnly label="إلى تاريخ" value={<Code>{fmtDate(drawerPkg.to)}</Code>} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="الميزانية" value={<Num value={drawerPkg.budget} kind="money" dp={0} bold />} />
              <Stat label="المستهلك" value={<Num value={drawerPkg.consumed} kind="money" dp={0} bold tone={drawerPkg.consumed > drawerPkg.budget ? 'bad' : 'plain'} />} />
              <Stat label="المتبقي" value={<Num value={drawerPkg.budget - drawerPkg.consumed} kind="money" dp={0} bold tone={drawerPkg.budget - drawerPkg.consumed < 0 ? 'bad' : 'good'} />} />
            </div>
            <ProgressBar budget={drawerPkg.budget} consumed={drawerPkg.consumed} />
            {drawerPkg.consumed > drawerPkg.budget && (
              <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تجاوز الميزانية">
                استهلاك الحزمة تجاوز الميزانية المرصودة بمقدار <Num value={drawerPkg.consumed - drawerPkg.budget} kind="money" dp={0} tone="bad" bold />.
              </Callout>
            )}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-[11px] text-slate-500 flex items-center gap-1.5">الحالة الحالية <Badge tone={STATUS_TONE[effStatus(drawerPkg)]} dot>{effStatus(drawerPkg)}</Badge></span>
              <Button variant="primary" icon={<RefreshCcw className="w-3.5 h-3.5" />} onClick={() => cycleStatus(drawerPkg)}>تحديث الحالة</Button>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  )
}
