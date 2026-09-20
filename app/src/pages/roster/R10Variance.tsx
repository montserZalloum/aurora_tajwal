import { useMemo, useState } from 'react'
import { Diff, TrendingDown, TrendingUp, Scale, AlertTriangle, Info, ArrowUpDown, Lock } from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, type Col, RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Field'
import { useRosterVariance, type VarianceRow } from '../../api/rostering'
import { currentPeriod } from '../../lib/business-date'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * R-10 «فروقات الروستر» — wired to `GET /api/roster-variance` (spec §2.7, §4; BR-24).
 *
 * Heads and SECONDS, and nothing else — the response carries no `priced` field, and this
 * screen computes no price of its own from what it is showing (phase 7). The gap is
 * DECLARED MINUS employed (PD-91): a negative gap is a real answer, never rendered as a
 * magnitude. Every total and count below is the server's own `totals`/`total_row_count`
 * over the WHOLE filtered set — never a sum the browser reaches over the page it is
 * holding (INV-9).
 */

/** `fmtInt` restated so this file's expectations do not lean on the code it renders through. */
/** `fmtHours` restated the same way: one decimal place, grouped. */
const hoursOf = (seconds: number) => seconds / 3600

type VarianceTotals = {
  declared_heads: number
  employed_heads: number
  declared_seconds: number
  roster_seconds: number
  head_gap: number
  seconds_gap: number
}
function totalsOf(totals: Record<string, unknown> | undefined): VarianceTotals {
  const n = (k: string) => (typeof totals?.[k] === 'number' ? (totals[k] as number) : 0)
  return {
    declared_heads: n('declared_heads'),
    employed_heads: n('employed_heads'),
    declared_seconds: n('declared_seconds'),
    roster_seconds: n('roster_seconds'),
    head_gap: n('head_gap'),
    seconds_gap: n('seconds_gap'),
  }
}

type SortKey = 'department' | 'gapHours'

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod)
  const [department, setDepartment] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('department')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const { page, limit, setPage, resetPage } = usePage()

  const varianceQuery = useRosterVariance({ period, department: department || undefined, page, limit })
  const rows = varianceQuery.data?.rows ?? []
  const totals = totalsOf(varianceQuery.data?.totals)
  const totalRowCount = varianceQuery.data?.total_row_count ?? 0

  const departmentOptions = useMemo(() => {
    const byId = new Map<string, string>()
    for (const r of rows) byId.set(r.department_id, r.department_name_ar)
    return Array.from(byId.entries())
  }, [rows])

  const sorted = useMemo(() => {
    const list = [...rows]
    list.sort((a, b) => {
      const cmp =
        sortKey === 'department'
          ? a.department_name_ar.localeCompare(b.department_name_ar)
          : a.seconds_gap - b.seconds_gap
      return sortDir === 'desc' ? -cmp : cmp
    })
    return list
  }, [rows, sortKey, sortDir])

  const underCoverageHours = hoursOf(Math.max(0, totals.seconds_gap))
  const overCoverageHours = hoursOf(Math.max(0, -totals.seconds_gap))

  const cols: Col<VarianceRow>[] = [
    {
      key: 'dept', header: 'القسم', sticky: true,
      render: (r) => (
        <div className="min-w-0">
          <span className="font-semibold text-slate-700">{r.department_name_ar}</span>
          {r.unmapped_codes.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {r.unmapped_codes.map((code) => (
                <Badge key={code} tone="amber" dot>{code}</Badge>
              ))}
            </div>
          )}
        </div>
      ),
    },
    { key: 'declaredHeads', header: 'الرؤوس المعلنة', numeric: true, render: (r) => <Num value={r.declared_heads} kind="int" /> },
    { key: 'employedHeads', header: 'الرؤوس الموظَّفة', numeric: true, render: (r) => <Num value={r.employed_heads} kind="int" /> },
    {
      key: 'headGap', header: 'فارق الرؤوس', numeric: true,
      render: (r) => <Num value={r.head_gap} kind="int" tone={r.head_gap < 0 ? 'bad' : r.head_gap > 0 ? 'good' : 'plain'} bold />,
    },
    { key: 'declaredHours', header: 'الساعات المعلنة', numeric: true, render: (r) => <Num value={hoursOf(r.declared_seconds)} kind="hours" /> },
    { key: 'rosterHours', header: 'ساعات الروستر', numeric: true, render: (r) => <Num value={hoursOf(r.roster_seconds)} kind="hours" /> },
    {
      key: 'gapHours', header: 'فارق الساعات', sub: 'معلَن − فعلي', numeric: true,
      render: (r) => <Num value={hoursOf(r.seconds_gap)} kind="hours" tone={r.seconds_gap < 0 ? 'bad' : r.seconds_gap > 0 ? 'good' : 'plain'} bold />,
    },
    {
      key: 'priced',
      header: <span aria-disabled="true" className="inline-flex items-center gap-1 text-slate-400"><Lock className="w-2.5 h-2.5" />الأثر المسعّر</span>,
      numeric: true,
      headClass: 'opacity-70',
      render: () => <span className="text-slate-300">—</span>,
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Diff className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الفترة">
            <input
              type="month"
              value={period}
              onChange={(e) => { resetPage(); setPeriod(e.target.value) }}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 num"
            />
          </Control>
          <Control label="القسم">
            <Select value={department} onChange={(e) => { resetPage(); setDepartment(e.target.value) }} className="text-xs bg-transparent border-0 p-0">
              <option value="">كل الأقسام</option>
              {departmentOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select>
          </Control>
          <Control label="ترتيب حسب">
            <Select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className="text-xs bg-transparent border-0 p-0">
              <option value="department">القسم</option>
              <option value="gapHours">فارق الساعات</option>
            </Select>
          </Control>
          <Button variant="secondary" icon={<ArrowUpDown className="w-3.5 h-3.5" />} onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}>
            {sortDir === 'desc' ? 'تنازلي' : 'تصاعدي'}
          </Button>
        </>
      }
    >
      {!period ? (
        <Callout className="shrink-0" tone="slate" icon={<Info className="w-4 h-4" />} title="اختر فترة لعرض الفروقات">
          <Code>GET /roster-variance</Code> يتطلب فترة (yyyy-MM) — لا تُعرض فروقات بلا فترة محدَّدة.
        </Callout>
      ) : varianceQuery.isError ? (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل الفروقات — لا تُعرض أي بيانات بديلة">
          {varianceQuery.error.messageAr || varianceQuery.error.messageEn}
        </Callout>
      ) : rows.length === 0 && !varianceQuery.isPending ? (
        <Callout className="shrink-0" tone="slate" icon={<Info className="w-4 h-4" />} title="لا توجد فروقات لهذه الفترة">
          لا يوجد إعلان عميل ولا إسناد داخلي مسجَّل لأي قسم في هذه الفترة — سكون، لا صفر.
        </Callout>
      ) : (
        <>
          <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
            <KpiCard label="الرؤوس المعلنة" value={<Num value={totals.declared_heads} kind="int" />} icon={<Scale className="w-4 h-4" />} tone="blue" />
            <KpiCard label="الرؤوس الموظَّفة" value={<Num value={totals.employed_heads} kind="int" />} icon={<Scale className="w-4 h-4" />} tone="blue" />
            <KpiCard label="فارق الرؤوس الصافي" value={<Num value={totals.head_gap} kind="int" tone={totals.head_gap < 0 ? 'bad' : totals.head_gap > 0 ? 'good' : 'plain'} />} icon={<Scale className="w-4 h-4" />} tone={totals.head_gap < 0 ? 'red' : 'emerald'} />
            <KpiCard label="عدد الأقسام" value={<Num value={totalRowCount} kind="int" />} icon={<AlertTriangle className="w-4 h-4" />} tone="purple" context={department ? 'ضمن القسم المحدَّد' : 'عبر كل الأقسام لهذه الفترة'} />
          </div>

          <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
            <KpiCard label="إجمالي الساعات المعلنة" value={<Num value={hoursOf(totals.declared_seconds)} kind="hours" />} icon={<TrendingDown className="w-4 h-4" />} tone="slate" />
            <KpiCard label="إجمالي ساعات الروستر" value={<Num value={hoursOf(totals.roster_seconds)} kind="hours" />} icon={<TrendingUp className="w-4 h-4" />} tone="slate" />
            <KpiCard label="فارق الساعات الصافي" value={<Num value={hoursOf(totals.seconds_gap)} kind="hours" tone={totals.seconds_gap < 0 ? 'bad' : totals.seconds_gap > 0 ? 'good' : 'plain'} />} icon={<Scale className="w-4 h-4" />} tone={totals.seconds_gap < 0 ? 'red' : 'emerald'} context="معلَن − فعلي" />
            <KpiCard label="نقص/فائض التغطية" value={underCoverageHours > 0 ? <Num value={underCoverageHours} kind="hours" tone="bad" /> : <Num value={overCoverageHours} kind="hours" tone="good" />} icon={<AlertTriangle className="w-4 h-4" />} tone={underCoverageHours > 0 ? 'red' : 'amber'} context={underCoverageHours > 0 ? 'نقص' : 'فائض'} />
          </div>

          <Callout className="shrink-0" tone="slate" title="لماذا يهم الفارق عند تجديد كل عقد موقع" icon={<Info className="w-4 h-4" />} right={<RefTag>BR-24</RefTag>}>
            إعلان العميل والإسناد الداخلي كائنان مختلفان بقصد — التزام تغطية مقابل عقد توظيف — ويُتوقَّع أن يختلفا. الفارق أعلاه رؤوس وساعات فقط؛ التسعير — المرحلة السابعة — هو ما يحوّله إلى دينار.
          </Callout>

          <Card
            className="shrink-0" title={`تفصيل الأقسام${department ? ` — ${departmentOptions.find(([id]) => id === department)?.[1] ?? ''}` : ''}`} icon={<Diff className="w-4 h-4" />} refId="BR-24" dense
            footer={
              <div className="flex items-center justify-between gap-3">
                <RowCount n={totalRowCount} label="قسم" />
                <Pager page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
              </div>
            }
          >
            <DataTable
              cols={cols}
              rows={sorted}
              rowKey={(r) => r.department_id}
              totals={varianceQuery.data?.totals}
              totalRowCount={totalRowCount}
              footer
              empty={varianceQuery.isPending ? 'جارٍ التحميل…' : 'لا توجد بيانات'}
            />
            <div className="px-2 pt-2 pb-1 text-[10px] text-slate-400 flex items-center gap-1">
              <Lock className="w-3 h-3" />عمود «الأثر المسعّر» يُملأ في <b className="mx-0.5">المرحلة السابعة</b> — لا تُحسب هذه الشاشة أي سعر بنفسها.
            </div>
          </Card>
        </>
      )}
    </Page>
  )
}
