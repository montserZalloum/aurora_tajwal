import { useState } from 'react'
import { Diff, TrendingDown, TrendingUp, Scale, AlertTriangle, Info, ArrowUpDown } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Num } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { SITES, ROSTER_VARIANCE, type RosterVariance, siteById } from '../../data'
import type { ScreenDef } from '../../nav/screens'

/** Arabic secondary header line. `DataTable`'s own `sub` slot is `num` + `tracking-wider`,
 *  which is Latin-only per PRD §6.0(4) — Arabic sub-labels go through this instead. */
const arSub = (main: string, sub: string) => (
  <>{main}<span className="block text-[9px] text-slate-400 font-normal">{sub}</span></>
)

/** نسبة الفارق من الساعات المعلنة التي تتجاوزها تُعتبر تجاوزاً يستحق تمييزاً بصرياً. */
const THRESHOLD_PCT = 0.15

type SortKey = 'priced' | 'gapHours' | 'site' | 'department'

type SiteRoll = {
  siteId: string; departments: number
  declaredHeads: number; employedHeads: number
  declaredHours: number; actualHours: number
  gapHours: number; pricedGap: number
}

function rollupBySite(): SiteRoll[] {
  return SITES.map((s) => {
    const rows = ROSTER_VARIANCE.filter((r) => r.siteId === s.id)
    return {
      siteId: s.id,
      departments: rows.length,
      declaredHeads: rows.reduce((a, r) => a + r.declaredHeads, 0),
      employedHeads: rows.reduce((a, r) => a + r.employedHeads, 0),
      declaredHours: +rows.reduce((a, r) => a + r.declaredHours, 0).toFixed(1),
      actualHours: +rows.reduce((a, r) => a + r.actualHours, 0).toFixed(1),
      gapHours: +rows.reduce((a, r) => a + r.gapHours, 0).toFixed(1),
      pricedGap: +rows.reduce((a, r) => a + r.pricedGap, 0).toFixed(3),
    }
  }).filter((r) => r.departments > 0)
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState<string>('all')
  const [sortKey, setSortKey] = useState<SortKey>('priced')
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')

  const filtered = ROSTER_VARIANCE.filter((r) => siteFilter === 'all' || r.siteId === siteFilter)
  const sorted = [...filtered].sort((a, b) => {
    let cmp = 0
    if (sortKey === 'priced') cmp = a.pricedGap - b.pricedGap
    else if (sortKey === 'gapHours') cmp = a.gapHours - b.gapHours
    else if (sortKey === 'site') cmp = a.siteId.localeCompare(b.siteId)
    else cmp = a.department.localeCompare(b.department)
    return sortDir === 'desc' ? -cmp : cmp
  })

  const breach = (r: RosterVariance) => Math.abs(r.gapHours) / r.declaredHours > THRESHOLD_PCT

  const underCoverage = +ROSTER_VARIANCE.filter((r) => r.gapHours > 0).reduce((s, r) => s + r.gapHours, 0).toFixed(1)
  const overCoverage = +ROSTER_VARIANCE.filter((r) => r.gapHours < 0).reduce((s, r) => s - r.gapHours, 0).toFixed(1)
  const netPriced = +ROSTER_VARIANCE.reduce((s, r) => s + r.pricedGap, 0).toFixed(3)
  const breachCount = ROSTER_VARIANCE.filter(breach).length

  const siteRolls = rollupBySite().sort((a, b) => Math.abs(b.pricedGap) - Math.abs(a.pricedGap))
  const topGaps = [...ROSTER_VARIANCE].sort((a, b) => Math.abs(b.pricedGap) - Math.abs(a.pricedGap)).slice(0, 3)

  const siteCols: Col<SiteRoll>[] = [
    { key: 'site', header: 'الموقع', sticky: true, render: (r) => {
      const s = siteById(r.siteId)
      return <Badge tone={s.tone} dot>{s.name}</Badge>
    } },
    { key: 'departments', header: 'الأقسام', numeric: true, render: (r) => <Num value={r.departments} kind="int" /> },
    { key: 'declaredHeads', header: 'الرؤوس المعلنة', numeric: true, render: (r) => <Num value={r.declaredHeads} kind="int" />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.declaredHeads, 0)} kind="int" tone="total" /> },
    { key: 'employedHeads', header: 'الرؤوس الموظَّفة', numeric: true, render: (r) => <Num value={r.employedHeads} kind="int" />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.employedHeads, 0)} kind="int" tone="total" /> },
    { key: 'declaredHours', header: 'الساعات المعلنة', numeric: true, render: (r) => <Num value={r.declaredHours} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.declaredHours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'actualHours', header: 'الساعات الفعلية', numeric: true, render: (r) => <Num value={r.actualHours} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.actualHours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'gapHours', header: 'فارق الساعات', numeric: true, render: (r) => (
      <span className={r.gapHours > 0 ? 'text-red-500' : r.gapHours < 0 ? 'text-amber-600' : 'text-slate-400'}><Num value={r.gapHours} kind="hours" tone="plain" bold /></span>
    ), total: (rs) => <Num value={+rs.reduce((s, r) => s + r.gapHours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'priced', header: arSub('الأثر المسعّر', 'د.أ'), numeric: true, render: (r) => (
      <span className={r.pricedGap > 0 ? 'text-red-500' : r.pricedGap < 0 ? 'text-amber-600' : 'text-slate-400'}><Num value={r.pricedGap} kind="money" tone="plain" bold /></span>
    ), total: (rs) => <Num value={+rs.reduce((s, r) => s + r.pricedGap, 0).toFixed(3)} kind="money" tone="total" /> },
  ]

  const cols: Col<RosterVariance>[] = [
    { key: 'site', header: 'الموقع', sticky: true, render: (r) => {
      const s = siteById(r.siteId)
      return <Badge tone={s.tone} dot>{s.name}</Badge>
    } },
    { key: 'dept', header: 'القسم', render: (r) => <span className="font-semibold text-slate-700">{r.department}</span> },
    { key: 'declaredHeads', header: 'الرؤوس المعلنة', numeric: true, render: (r) => <Num value={r.declaredHeads} kind="int" />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.declaredHeads, 0)} kind="int" tone="total" /> },
    { key: 'employedHeads', header: 'الرؤوس الموظَّفة', numeric: true, render: (r) => <Num value={r.employedHeads} kind="int" />, total: (rs) => <Num value={rs.reduce((s, r) => s + r.employedHeads, 0)} kind="int" tone="total" /> },
    { key: 'headGap', header: 'فارق الرؤوس', numeric: true, render: (r) => {
      const g = r.declaredHeads - r.employedHeads
      return <span className={g > 0 ? 'text-red-500' : g < 0 ? 'text-amber-600' : 'text-slate-400'}><Num value={g} kind="int" tone="plain" bold /></span>
    }, total: (rs) => <Num value={rs.reduce((s, r) => s + (r.declaredHeads - r.employedHeads), 0)} kind="int" tone="total" /> },
    { key: 'declaredHours', header: 'الساعات المعلنة', numeric: true, render: (r) => <Num value={r.declaredHours} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.declaredHours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'actualHours', header: 'الساعات الفعلية', numeric: true, render: (r) => <Num value={r.actualHours} kind="hours" />, total: (rs) => <Num value={+rs.reduce((s, r) => s + r.actualHours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'gapHours', header: arSub('فارق الساعات', 'معلَن − فعلي'), numeric: true, render: (r) => (
      <span className={r.gapHours > 0 ? 'text-red-500' : r.gapHours < 0 ? 'text-amber-600' : 'text-slate-400'}><Num value={r.gapHours} kind="hours" tone="plain" bold /></span>
    ), total: (rs) => <Num value={+rs.reduce((s, r) => s + r.gapHours, 0).toFixed(1)} kind="hours" tone="total" /> },
    { key: 'priced', header: arSub('الأثر المسعّر', 'د.أ'), numeric: true, render: (r) => (
      <span className={r.pricedGap > 0 ? 'text-red-500' : r.pricedGap < 0 ? 'text-amber-600' : 'text-slate-400'}><Num value={r.pricedGap} kind="money" tone="plain" bold /></span>
    ), total: (rs) => <Num value={+rs.reduce((s, r) => s + r.pricedGap, 0).toFixed(3)} kind="money" tone="total" /> },
    { key: 'status', header: 'الحالة', render: (r) => breach(r)
      ? <Badge tone="red" dot><AlertTriangle className="w-2.5 h-2.5" />تجاوز الحد (<span className="num">{THRESHOLD_PCT * 100}%</span>)</Badge>
      : <Badge tone="slate">ضمن الحد</Badge> },
  ]

  return (
    <Page
      screen={screen}
      icon={<Diff className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الموقع">
            <ControlSelect value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="all">كل المواقع</option>
              {SITES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </ControlSelect>
          </Control>
          <Control label="ترتيب حسب">
            <ControlSelect value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
              <option value="priced">الأثر المسعّر</option>
              <option value="gapHours">فارق الساعات</option>
              <option value="site">الموقع</option>
              <option value="department">القسم</option>
            </ControlSelect>
          </Control>
          <Button variant="secondary" icon={<ArrowUpDown className="w-3.5 h-3.5" />} onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}>
            {sortDir === 'desc' ? 'تنازلي' : 'تصاعدي'}
          </Button>
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard label="إجمالي نقص التغطية" value={<Num value={underCoverage} kind="hours" />} icon={<TrendingDown className="w-4 h-4" />} tone="red" context="ساعات معلَنة تفوق الفعلي" />
        <KpiCard label="إجمالي فائض التغطية" value={<Num value={overCoverage} kind="hours" />} icon={<TrendingUp className="w-4 h-4" />} tone="amber" context="ساعات فعلية تفوق المعلَن" />
        <KpiCard label="صافي الأثر المسعّر" value={<Num value={netPriced} kind="money" tone={netPriced > 0 ? 'bad' : netPriced < 0 ? 'good' : 'plain'} />} icon={<Scale className="w-4 h-4" />} tone={netPriced > 0 ? 'red' : 'emerald'} context="د.أ عبر كل الأقسام" />
        <KpiCard label="أقسام تتجاوز حد الفارق" value={<Num value={breachCount} kind="int" tone={breachCount > 0 ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone={breachCount > 0 ? 'red' : 'emerald'} context={<span>من <Num value={ROSTER_VARIANCE.length} kind="int" /> قسماً</span>} />
      </div>

      <Callout className="shrink-0" tone="slate" title="لماذا يهم الفارق المسعّر عند تجديد العقد" icon={<Info className="w-4 h-4" />} right={<RefTag>BR-24</RefTag>}>
        كشف العميل والإسناد الداخلي كائنان مختلفان بقصد — التزام تغطية مقابل عقد توظيف — ويُتوقَّع أن يختلفا. لكن حين تُغطى مناصب 12 ساعة بعمالة 8 ساعات + إضافي (أو العكس)، الفارق المسعّر هنا هو المقياس الذي يوضّح أين يربح ذلك وأين يخسر. عند تجديد كل عقد موقع، هذا الرقم التراكمي هو ما يحدد إن كانت قائمة الأسعار الحالية ما زالت تعكس واقع التوظيف الفعلي.
        <div className="mt-2 flex flex-wrap gap-2">
          {topGaps.map((g) => {
            const s = siteById(g.siteId)
            return (
              <span key={`${g.siteId}-${g.department}`} className="inline-flex items-center gap-1.5 bg-white/70 border border-slate-300 rounded px-2 py-1 text-[11px]">
                <Badge tone={s.tone} dot>{s.name}</Badge>
                <span className="font-semibold">{g.department}</span>
                <Num value={g.pricedGap} kind="money" tone={g.pricedGap > 0 ? 'bad' : 'good'} bold suffix=" د.أ" />
              </span>
            )
          })}
        </div>
      </Callout>

      <Card className="shrink-0"
        title="الفروقات مجمَّعة حسب الموقع"
        icon={<Scale className="w-4 h-4" />}
        refId="BR-24"
        dense
        actions={siteFilter !== 'all' && <Button variant="ghost" onClick={() => setSiteFilter('all')}>إلغاء التصفية</Button>}
        footer={<RowCount n={siteRolls.length} label="موقع" />}
      >
        <DataTable
          cols={siteCols}
          rows={siteRolls}
          rowKey={(r) => r.siteId}
          onRowClick={(r) => setSiteFilter(r.siteId)}
          selectedKey={siteFilter === 'all' ? undefined : siteFilter}
          footer
          countLabel="موقع"
        />
      </Card>

      <Card className="shrink-0"
        title={`تفصيل الأقسام — ${siteFilter === 'all' ? 'كل المواقع' : siteById(siteFilter).name}`}
        icon={<Diff className="w-4 h-4" />}
        refId="BR-24"
        dense
        footer={<RowCount n={sorted.length} label="قسم" />}
      >
        <DataTable
          cols={cols}
          rows={sorted}
          rowKey={(r) => `${r.siteId}-${r.department}`}
          rowTone={(r) => breach(r) ? (r.gapHours > 0 ? 'danger' : 'warn') : undefined}
          footer
          countLabel="قسم"
        />
      </Card>
    </Page>
  )
}
