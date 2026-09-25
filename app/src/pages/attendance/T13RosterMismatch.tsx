import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Scale, Building2 } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Checkbox } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { Hours, type MismatchResponse, type MismatchRollupRow, type MismatchRow, type SecondsObject } from '@tajwal/contracts'
import { useMismatch } from '../../api/attendance'
import { useDepartments, useSites } from '../../api/org'
import { usePatternNames } from '../../api/name-resolvers'
import { MonthPicker } from '../../ui/MonthPicker'
import { currentPeriod } from '../../lib/business-date'
import { cn } from '../../lib/utils'
import { usePage } from '../../api/query-plumbing'

/**
 * T-13 — تعارض الروستر مع الدوام (the three-way comparison, §2.17, FR-ROS-8,
 * BR-24). WIRED (P3-T17): `GET /api/attendance/mismatch` (`useMismatch`,
 * `mismatchQuerySchema`, grid.ts:702-807). The prototype's local builders
 * (`buildShiftRows`/`buildMonthlyRows`/`withVerdict`, the per-day rows and the
 * client-side `Math.abs(delta) > tolerance` verdict) are deleted: one row per
 * CONTRACT-MONTH, the verdict is the server's `beyond_tolerance`, and the
 * totals are the payload's own — `mismatch_only` narrows the rows, never the
 * totals (grid.ts:698).
 */

/** Signed deviation through the contracts' own decimal walk — never a float (INV-5). */
function deviationDisplay(s: SecondsObject): string {
  const text = Hours.fromSeconds(s.seconds).toDecimalHours().toDecimalPlaces(1).toString()
  return s.seconds > 0 ? `+${text}` : text
}

/** A band in whole-hour display, through the contracts' own decimal walk (INV-5). */
function bandHoursText(s: SecondsObject): string {
  return Hours.fromSeconds(s.seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

/**
 * PD-546: with the slider untouched the screen sends NO `tolerance_seconds`, so each row is
 * judged against its contract's own `grace_policy` band — the same one the §2.13 detector
 * raises its review item against. The distinct bands on the page are summarised here; one
 * value when every row shares it (the usual case: no site or department override).
 */
function ruleBandsText(rows: readonly MismatchRow[]): string | null {
  const bands = [...new Set(rows.map((r) => r.tolerance.seconds))].sort((a, b) => a - b)
  if (bands.length === 0) return null
  return bands.map((seconds) => bandHoursText({ seconds })).join(' / ')
}

function Deviation({ value }: { value: SecondsObject }) {
  return <span className={cn('num font-bold', value.seconds < 0 ? 'text-red-500' : 'text-slate-700')}>{deviationDisplay(value)}</span>
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod)
  const [siteId, setSiteId] = useState<string | undefined>(undefined)
  const [departmentId, setDepartmentId] = useState<string | undefined>(undefined)
  /** The slider is HOURS on screen; it crosses the wire as integer `tolerance_seconds` via
   *  `Hours`. `null` = untouched: the rule's band per contract (PD-546), nothing sent. */
  const [toleranceHours, setToleranceHours] = useState<number | null>(null)
  const [mismatchOnly, setMismatchOnly] = useState(false)
  const { page, limit, setPage, resetPage } = usePage()

  const sitesQuery = useSites()
  const departmentsQuery = useDepartments(siteId)
  const mismatchQuery = useMismatch({
    period,
    site: siteId,
    department: departmentId,
    toleranceSeconds: toleranceHours === null ? undefined : Hours.fromDecimalHours(String(toleranceHours)).seconds,
    mismatchOnly,
    page,
    limit,
  })
  const data = mismatchQuery.data ?? null
  const ruleBands = data && !data.tolerance ? ruleBandsText(data.rows) : null
  /** Where the slider sits while untouched: the page's first rule band, else 24 h. */
  const ruleSliderSeed = data?.rows[0] ? Number(bandHoursText(data.rows[0].tolerance)) : 24

  const siteNameById = new Map((sitesQuery.data?.rows ?? []).map((s) => [s.id, s.name_ar]))
  const patternCodes = useMemo(
    () => [...new Set((data?.rows ?? []).flatMap((row) => row.pattern_code && !row.pattern_name_ar && !row.pattern_label_ar ? [row.pattern_code] : []))],
    [data],
  )
  const patternNames = usePatternNames(patternCodes)

  const cols: Col<MismatchRow>[] = [
    { key: 'person', header: 'الموظف', render: (r) => <div><div className="font-bold text-slate-800">{r.name_ar}</div><Code className="text-[10px] text-slate-400">{r.job_no}</Code></div> },
    { key: 'site', header: 'الموقع', render: (r) => siteNameById.get(r.site_id) ?? '—' },
    { key: 'department', header: 'القسم', render: (r) => r.department_name_ar ?? <span className="text-slate-300">—</span> },
    {
      key: 'pattern', header: 'النمط المُسنَد', render: (r) => (
        // The server ships `pattern_label_ar: null` today (comparison.service.ts's header
        // says why), so the label branch alone left the column a permanent dash: label
        // when present, else the code chip, else the dash.
        r.pattern_name_ar ?? r.pattern_label_ar ?? (r.pattern_code ? patternNames.byId.get(r.pattern_code) : null)
          ? <span className="flex items-center gap-1.5"><Badge tone="blue">{r.pattern_name_ar ?? r.pattern_label_ar ?? (r.pattern_code ? patternNames.byId.get(r.pattern_code) : null)}</Badge>{r.pattern_code && <Code className="text-[9px] text-slate-400">{r.pattern_code}</Code>}</span>
          : r.pattern_code
            ? <span className="flex items-center gap-1.5"><span className="text-[10px] text-slate-500">—</span><Code className="text-[9px] text-slate-400">{r.pattern_code}</Code></span>
            : <span className="text-slate-300">—</span>
      ),
    },
    { key: 'roster', header: 'الروستر (النمط)', numeric: true, render: (r) => <Num value={r.roster_hours} /> },
    { key: 'declared', header: 'الروستر المصرَّح', numeric: true, render: (r) => r.declared_hours === null ? <span className="text-[10px] text-slate-400">لم يُصرَّح</span> : <Num value={r.declared_hours} /> },
    { key: 'actual', header: 'الفعلي المرصود', numeric: true, render: (r) => <Num value={r.actual_hours} /> },
    { key: 'devRoster', header: 'الانحراف عن الروستر', numeric: true, render: (r) => <Deviation value={r.deviation_vs_roster} /> },
    { key: 'devDeclared', header: 'الانحراف عن المصرَّح', numeric: true, render: (r) => r.deviation_vs_declared === null ? <span className="text-slate-300">—</span> : <Deviation value={r.deviation_vs_declared} /> },
    {
      key: 'verdict', header: 'الحالة', render: (r) => (
        <span className="flex items-center gap-1.5 flex-wrap">
          <span title={`حد التسامح ± ${bandHoursText(r.tolerance)} س`}><Badge tone={r.beyond_tolerance ? 'red' : 'emerald'}>{r.beyond_tolerance ? 'تعارض' : 'متوافق'}</Badge></span>
          {r.rest_days_worked.length > 0 && (
            <span title={`عمل في أيام راحة النمط: ${r.rest_days_worked.join('، ')}`}><Badge tone="purple">عمل بيوم راحة</Badge></span>
          )}
        </span>
      ),
    },
    {
      key: 'queue', header: 'طابور المراجعة', render: (r) => r.review_queue_item_id
        ? <Link to="/attendance/queues" className="text-blue-600 hover:underline text-[11px] font-bold">فتح في الطابور</Link>
        : <span className="text-slate-300">—</span>,
    },
  ]

  const rollupCols: Col<MismatchRollupRow>[] = [
    { key: 'site', header: 'الموقع', render: (r) => r.site_name_ar },
    { key: 'rows', header: 'عدد الصفوف', numeric: true, render: (r) => <Num kind="int" value={r.row_count} /> },
    { key: 'roster', header: 'إجمالي الروستر', numeric: true, render: (r) => <Num value={r.roster_hours} /> },
    { key: 'declared', header: 'إجمالي المصرَّح', numeric: true, render: (r) => r.declared_hours === null ? <span className="text-[10px] text-slate-400">لم يُصرَّح</span> : <Num value={r.declared_hours} /> },
    { key: 'actual', header: 'إجمالي الفعلي', numeric: true, render: (r) => <Num value={r.actual_hours} /> },
    { key: 'devRoster', header: 'الانحراف عن الروستر', numeric: true, render: (r) => <Deviation value={r.deviation_vs_roster} /> },
    { key: 'devDeclared', header: 'الانحراف عن المصرَّح', numeric: true, render: (r) => r.deviation_vs_declared === null ? <span className="text-slate-300">—</span> : <Deviation value={r.deviation_vs_declared} /> },
    { key: 'mismatch', header: 'تعارضات', numeric: true, render: (r) => <Num kind="int" value={r.mismatch_count} tone={r.mismatch_count ? 'bad' : 'muted'} /> },
  ]

  const kpiValue = (node: React.ReactNode) => (data ? node : <span className="text-slate-300">—</span>)

  const totalsFooter = (totals: MismatchResponse['totals']) => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <RowCount n={data?.total_row_count ?? 0} label="عقد" />
      <Pager page={page} limit={limit} totalRowCount={data?.total_row_count ?? 0} onPage={setPage} />
      <span>الروستر <Num value={totals.roster_hours} tone="total" /></span>
      <span>المصرَّح {totals.declared_hours === null ? <span className="text-slate-400">لم يُصرَّح</span> : <Num value={totals.declared_hours} tone="total" />}</span>
      <span>الفعلي <Num value={totals.actual_hours} tone="total" /></span>
      <span>الانحراف عن الروستر <Deviation value={totals.deviation_vs_roster} /></span>
      <span>الانحراف عن المصرَّح {totals.deviation_vs_declared === null ? <span className="text-slate-300">—</span> : <Deviation value={totals.deviation_vs_declared} />}</span>
      <span>تعارضات <Num kind="int" value={totals.mismatch_count} tone={totals.mismatch_count ? 'bad' : 'muted'} /></span>
    </div>
  )

  return (
    <Page
      screen={screen}
      icon={<AlertTriangle className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="الشهر">
            <MonthPicker value={period} onChange={(p) => { resetPage(); setPeriod(p) }} />
          </Control>
          <Control label="الموقع">
            <ControlSelect value={siteId ?? ''} onChange={(e) => { resetPage(); setSiteId(e.target.value || undefined); setDepartmentId(undefined) }}>
              <option value="">الكل</option>
              {(sitesQuery.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="القسم">
            <ControlSelect value={departmentId ?? ''} disabled={!siteId} onChange={(e) => { resetPage(); setDepartmentId(e.target.value || undefined) }}>
              <option value="">الكل</option>
              {(departmentsQuery.data?.rows ?? []).map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
            </ControlSelect>
          </Control>
          <Control label="حد التسامح">
            <input type="range" min={0} max={48} step={1} value={toleranceHours ?? ruleSliderSeed} aria-label="حد التسامح بالساعات" onChange={(e) => { resetPage(); setToleranceHours(Number(e.target.value)) }} className="w-24 accent-blue-600 cursor-pointer" />
            {toleranceHours === null
              ? <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">حسب القاعدة</span>
              : <>
                  <Num kind="hours" value={toleranceHours} bold className="w-10 text-center" />
                  <button type="button" className="text-[11px] text-blue-600 hover:underline whitespace-nowrap" onClick={() => { resetPage(); setToleranceHours(null) }}>العودة إلى القاعدة</button>
                </>}
          </Control>
          <Checkbox label="التعارضات فقط" checked={mismatchOnly} onChange={(e) => { resetPage(); setMismatchOnly(e.target.checked) }} />
        </>
      }
    >
      <div className="shrink-0 grid grid-cols-6 gap-3">
        <KpiCard
          label="تعارضات عند الحد الحالي" tone="red" icon={<AlertTriangle className="w-4 h-4" />}
          value={kpiValue(<Num kind="int" value={data?.totals.mismatch_count ?? 0} tone="bad" />)}
          context={data && (data.tolerance
            ? <>حد التسامح المطبَّق ± <Num value={bandHoursText(data.tolerance)} /> س</>
            : <>حسب قاعدة سياسة السماحية{ruleBands && <> ± <Num value={ruleBands} /> س</>}</>)}
        />
        <KpiCard label="ساعات الروستر" tone="blue" icon={<Scale className="w-4 h-4" />} value={kpiValue(<Num value={data?.totals.roster_hours ?? ''} />)} context="ما طالب به النمط" />
        <KpiCard
          label="الروستر المصرَّح" tone="cyan" icon={<Building2 className="w-4 h-4" />}
          value={data ? (data.totals.declared_hours === null ? <span className="text-sm text-slate-400">لم يُصرَّح</span> : <Num value={data.totals.declared_hours} />) : <span className="text-slate-300">—</span>}
          context="تغطية العميل المعلنة"
        />
        <KpiCard label="الفعلي المرصود" tone="purple" icon={<Scale className="w-4 h-4" />} value={kpiValue(<Num value={data?.totals.actual_hours ?? ''} />)} context="Σ المدفوع" />
        <KpiCard label="الانحراف عن الروستر" tone="amber" icon={<Scale className="w-4 h-4" />} value={kpiValue(<Deviation value={data?.totals.deviation_vs_roster ?? { seconds: 0 }} />)} />
        <KpiCard
          label="الانحراف عن المصرَّح" tone="amber" icon={<Scale className="w-4 h-4" />}
          value={data ? (data.totals.deviation_vs_declared === null ? <span className="text-slate-300">—</span> : <Deviation value={data.totals.deviation_vs_declared} />) : <span className="text-slate-300">—</span>}
        />
      </div>

      <Callout className="shrink-0" tone="amber" title="حالة مرجعية — الفوسفات (JPMC)" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
        عمّال يعملون <Num kind="hours" value={12} bold /> ساعة في يوم يصنّفه النمط الداخلي «راحة» بينما يُصرّح روستر العميل بتغطية تلك المناوبة — كلا الجانبين صحيح، لأن روستر العميل التزام تغطية والنمط اتفاق توظيف منفصل (§5.2.5). هذه الصفوف تحمل شارة «عمل بيوم راحة» بصرف النظر عن حد التسامح.
      </Callout>
      <Callout className="shrink-0" tone="blue" title="حالة مرجعية — التضامن (Tadamon)">
        المثال المعياري (§7-11): روستر مصرَّح <Num kind="hours" value={260} /> ساعة مقابل <Num kind="hours" value={310} /> ساعة فعلية — فارق <Num kind="hours" value={50} tone="bad" bold /> ساعة.
      </Callout>

      <Card
        className="shrink-0" title="المقارنة الثلاثية — النمط × الروستر المصرَّح × الفعلي" icon={<Scale className="w-3.5 h-3.5" />} refId="§7-11 · FR-ROS-8" dense
        footer={data && totalsFooter(data.totals)}
      >
        {mismatchQuery.isPending ? (
          <div className="p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-9 bg-slate-100 rounded" />)}
          </div>
        ) : mismatchQuery.isError ? (
          <Callout tone="red" title="تعذّر تحميل المقارنة الثلاثية" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="m-3">
            {mismatchQuery.error.messageAr || mismatchQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {mismatchQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {mismatchQuery.error.traceId}</span>}
          </Callout>
        ) : data && data.rows.length === 0 ? (
          <EmptyState title="لا توجد صفوف مقارنة" hint="لا عقود مطابقة في هذا النطاق لهذا الشهر — ولا حتى مع إيقاف «التعارضات فقط» بالضرورة." />
        ) : data ? (
          <DataTable
            cols={cols} rows={[...data.rows]} rowKey={(r) => r.employment_contract_id}
            rowTone={(r) => r.beyond_tolerance ? 'danger' : r.rest_days_worked.length > 0 ? 'warn' : undefined}
            totals={data.totals}
            totalRowCount={data.total_row_count}
            footer
            countLabel="عقد"
          />
        ) : null}
      </Card>

      <Card className="shrink-0" title="ملخص حسب الموقع" icon={<Building2 className="w-3.5 h-3.5" />} refId="BR-24" dense footer={data && <RowCount n={data.rollup.length} label="موقع" />}>
        {mismatchQuery.isPending ? (
          <div className="p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-8 bg-slate-100 rounded" />)}
          </div>
        ) : data ? (
          <DataTable cols={rollupCols} rows={[...data.rollup]} rowKey={(r) => r.site_id} stickyHead={false} />
        ) : (
          <p className="text-[11px] text-slate-400 text-center py-4">لا ملخّص — تعذّر تحميل البيانات.</p>
        )}
      </Card>
    </Page>
  )
}
