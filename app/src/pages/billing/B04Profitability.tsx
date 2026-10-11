import { useEffect, useMemo, useState } from 'react'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { Building2, CalendarRange, RefreshCw, TrendingUp } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  PROFITABILITY_SCOPE_KIND_LABEL_AR,
  PROFITABILITY_SCOPE_KINDS,
  type CoverageCommitmentSnapshotRow,
  type DepartmentRow,
  type ProfitabilityScopeKind,
  type ProfitabilitySnapshotRow,
  type SiteRow,
} from '@tajwal/contracts'
import type { ApiError } from '../../api/client'
import {
  useAllCommercialContracts,
  useAllDepartments,
  useClients,
  useSites,
  useWorkPackages,
} from '../../api/org'
import {
  useComputeProfitability,
  useCoverageCommitment,
  useProfitability,
  type ProfitabilityDecompositionRow,
  type ProfitabilityReadResponse,
} from '../../api/profitability'
import { useMe } from '../../api/auth'
import { currentPeriod, shiftPeriod } from '../../lib/business-date'
import { Button } from '../../ui/Button'
import { Callout, Card, KpiCard } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { MonthPicker } from '../../ui/MonthPicker'
import { Num } from '../../ui/Num'
import { Control, ControlSelect, Page } from '../../ui/Page'
import { Tabs } from '../../ui/Tabs'
import type { ScreenDef } from '../../nav/screens'
import { TESTIDS } from '../../testids'

type ScopeOption = { id: string; label: string; hint?: string }

const COST_COLORS = {
  revenue: '#2563eb',
  labour_cost: '#f97316',
  non_labour_cost: '#a855f7',
  margin: '#059669',
}

function metricLabel(key: string): string {
  if (key === 'revenue') return 'الإيراد'
  if (key === 'labour_cost') return 'كلفة العمالة'
  if (key === 'non_labour_cost') return 'الكلفة غير العمالية'
  return 'الهامش'
}

function ChartTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-slate-200 rounded shadow-lg px-2.5 py-1.5 text-[11px]">
      <div className="font-bold text-slate-700 mb-1">{label}</div>
      {payload.map((item: any) => (
        <div key={item.dataKey} className="flex items-center gap-2 justify-between">
          <span className="flex items-center gap-1 text-slate-500">
            <span className="w-2 h-2 rounded-sm inline-block" style={{ background: item.color }} />
            {metricLabel(item.dataKey)}
          </span>
          <Num
            value={typeof item.payload?.[item.dataKey] === 'string'
              ? item.payload[item.dataKey]
              : String(item.payload?.[item.dataKey] ?? item.value)}
            kind="money"
          />
        </div>
      ))}
    </div>
  )
}

const SNAPSHOT_COLS: Col<ProfitabilitySnapshotRow>[] = [
  { key: 'period', header: 'الفترة', render: (row) => row.period },
  { key: 'revenue', header: 'الإيراد', numeric: true, render: (row) => <Num value={row.revenue} kind="money" /> },
  { key: 'labour', header: 'كلفة العمالة', numeric: true, render: (row) => <Num value={row.labour_cost} kind="money" /> },
  { key: 'non-labour', header: 'الكلفة غير العمالية', numeric: true, render: (row) => <Num value={row.non_labour_cost} kind="money" /> },
  { key: 'margin', header: 'الهامش', numeric: true, render: (row) => <Num value={row.margin} kind="money" bold /> },
]

const DECOMPOSITION_COLS: Col<ProfitabilityDecompositionRow>[] = [
  { key: 'period', header: 'الفترة', render: (row) => row.period },
  { key: 'amount', header: 'القيمة', numeric: true, render: (row) => <Num value={row.amount} kind="money" /> },
  { key: 'count', header: 'السجلات', numeric: true, render: (row) => <Num value={row.row_count} kind="int" /> },
]

function CoverageDepartment({
  row,
  names,
}: {
  row: CoverageCommitmentSnapshotRow
  names: Map<string, DepartmentRow>
}) {
  return <span>{names.get(row.department_id)?.name_ar ?? 'قسم غير متاح'}</span>
}

function hoursFromSeconds(seconds: number | null): string | null {
  if (seconds === null) return null
  const value = BigInt(seconds)
  const negative = value < 0n
  const absolute = negative ? -value : value
  const whole = absolute / 3600n
  const fraction = ((absolute % 3600n) * 10000n) / 3600n
  return `${negative ? '-' : ''}${whole.toString()}.${fraction.toString().padStart(4, '0')}`
}

function ScopeOptionSelect({
  label,
  testId,
  value,
  onChange,
  options,
  emptyLabel,
}: {
  label: string
  testId?: string
  value: string
  onChange: (value: string) => void
  options: ScopeOption[]
  emptyLabel: string
}) {
  return (
    <Control label={label}>
      <ControlSelect data-testid={testId} value={value} onChange={(event) => onChange(event.target.value)}>
        {!value && <option value="">{emptyLabel}</option>}
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}{option.hint ? ` · ${option.hint}` : ''}</option>)}
      </ControlSelect>
    </Control>
  )
}

function useSelectFirst(value: string, onChange: (value: string) => void, firstId: string | undefined) {
  useEffect(() => {
    if (!value && firstId) onChange(firstId)
  }, [firstId, onChange, value])
}

function ContractScopePicker({
  value,
  onChange,
  asOf,
}: {
  value: string
  onChange: (value: string) => void
  asOf: string
}) {
  const contracts = useAllCommercialContracts({ as_of: asOf, page: 1, limit: 500 })
  const clients = useClients({ page: 1, limit: 500 })
  const clientNames = new Map((clients.data?.rows ?? []).map((row) => [row.id, row.name_ar]))
  const firstId = contracts.data?.rows[0]?.id
  useSelectFirst(value, onChange, firstId)
  const contractRows = contracts.data?.rows ?? []
  const options = contractRows.map((row) => ({
    id: row.id,
    label: commercialContractLabel(row, clientNames.get(row.client_id) ?? 'عقد تجاري', contractRows),
  }))
  return (
    <ScopeOptionSelect
      label="العقد"
      value={value}
      onChange={onChange}
      options={options}
      emptyLabel={contracts.isPending ? 'جارٍ تحميل العقود…' : 'لا توجد عقود متاحة'}
    />
  )
}

function ClientScopePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const clients = useClients({ page: 1, limit: 500 })
  const firstId = clients.data?.rows[0]?.id
  useSelectFirst(value, onChange, firstId)
  const options = (clients.data?.rows ?? []).map((row) => ({ id: row.id, label: row.name_ar }))
  return <ScopeOptionSelect label="العميل" value={value} onChange={onChange} options={options} emptyLabel="لا توجد جهات متاحة" />
}

function WorkPackageScopePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const packages = useWorkPackages({ page: 1, limit: 500 })
  const firstId = packages.data?.rows[0]?.id
  useSelectFirst(value, onChange, firstId)
  const options = (packages.data?.rows ?? []).map((row) => ({ id: row.id, label: row.name }))
  return <ScopeOptionSelect label="حزمة العمل" value={value} onChange={onChange} options={options} emptyLabel="لا توجد حزم متاحة" />
}

function SiteScopePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const sites = useSites({ page: 1, limit: 500 })
  const clients = useClients({ page: 1, limit: 500 })
  const firstId = sites.data?.rows[0]?.id
  useSelectFirst(value, onChange, firstId)
  const clientNameById = useMemo(
    () => new Map((clients.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const)),
    [clients.data],
  )
  const options = (sites.data?.rows ?? []).map((row: SiteRow) => ({
    id: row.id, label: row.name_ar, hint: clientNameById.get(row.client_id),
  }))
  return <ScopeOptionSelect label="الموقع" testId={TESTIDS.b4.siteScope} value={value} onChange={onChange} options={options} emptyLabel="لا توجد مواقع متاحة" />
}

function DepartmentScopePicker({
  value,
  onChange,
  asOf,
}: {
  value: string
  onChange: (value: string) => void
  asOf: string
}) {
  const departments = useAllDepartments({ asOf, page: 1, limit: 500 })
  const firstId = departments.data?.rows[0]?.id
  useSelectFirst(value, onChange, firstId)
  const options = (departments.data?.rows ?? []).map((row) => ({ id: row.id, label: row.name_ar }))
  return <ScopeOptionSelect label="القسم" value={value} onChange={onChange} options={options} emptyLabel="لا توجد أقسام متاحة" />
}

function ScopeRefPicker({
  kind,
  value,
  onChange,
  asOf,
}: {
  kind: ProfitabilityScopeKind
  value: string
  onChange: (value: string) => void
  asOf: string
}) {
  if (kind === 'commercial_contract') return <ContractScopePicker value={value} onChange={onChange} asOf={asOf} />
  if (kind === 'work_package') return <WorkPackageScopePicker value={value} onChange={onChange} />
  if (kind === 'client') return <ClientScopePicker value={value} onChange={onChange} />
  if (kind === 'site') return <SiteScopePicker value={value} onChange={onChange} />
  return <DepartmentScopePicker value={value} onChange={onChange} asOf={asOf} />
}

function ProfitabilityDrillCard({
  title,
  rows,
}: {
  title: string
  rows: ProfitabilityDecompositionRow[]
}) {
  const rowCount = rows.reduce((count, row) => count + row.row_count, 0)
  return (
    <Card title={title} dense footer={<RowCount n={rowCount} label="سجل مصدر" />}>
      <DataTable
        cols={DECOMPOSITION_COLS}
        rows={rows}
        rowKey={(row) => `${row.scope_ref}-${row.period}`}
        dense
      />
    </Card>
  )
}

function CoveragePanel({ contract, from, to }: { contract: string; from: string; to: string }) {
  const coverage = useCoverageCommitment(contract, from, to)
  const departments = useAllDepartments({ includeClosed: true, page: 1, limit: 500 })
  const departmentNames = useMemo(
    () => new Map((departments.data?.rows ?? []).map((row) => [row.id, row])),
    [departments.data?.rows],
  )
  if (coverage.rangeTooLarge) {
    return (
      <Callout tone="amber" title="التزام التغطية">
        اختر مدى لا يتجاوز 12 شهرًا لعرض بيانات التغطية.
      </Callout>
    )
  }
  const totalRowCount = coverage.data?.total_row_count ?? 0
  const rows = coverage.data?.rows ?? []
  const coverageCommitmentCols: Col<CoverageCommitmentSnapshotRow>[] = [
    { key: 'department', header: 'القسم', render: (row) => <CoverageDepartment row={row} names={departmentNames} /> },
    { key: 'period', header: 'الفترة', render: (row) => row.period },
    {
      key: 'declared',
      header: 'الساعات المعلنة',
      numeric: true,
      render: (row) => {
        const hours = hoursFromSeconds(row.declared_seconds)
        return hours === null ? 'غير محدد' : <Num value={hours} kind="hours" suffix=" س" />
      },
    },
    { key: 'delivered', header: 'الساعات المنفذة', numeric: true, render: (row) => <Num value={hoursFromSeconds(row.delivered_seconds)!} kind="hours" suffix=" س" /> },
    {
      key: 'coverage',
      header: 'نسبة التغطية',
      numeric: true,
      render: (row) => row.coverage_pct === null ? 'غير محدد' : <Num value={row.coverage_pct} suffix="٪" />,
    },
  ]
  const coverageImpactCols: Col<CoverageCommitmentSnapshotRow>[] = [
    { key: 'department', header: 'القسم', render: (row) => <CoverageDepartment row={row} names={departmentNames} /> },
    { key: 'period', header: 'الفترة', render: (row) => row.period },
    {
      key: 'gap-hours',
      header: 'ساعات الفجوة',
      numeric: true,
      render: (row) => {
        const hours = hoursFromSeconds(row.gap_seconds)
        return hours === null ? 'غير محدد' : <Num value={hours} kind="hours" suffix=" س" />
      },
    },
    { key: 'gap-value', header: 'قيمة الفجوة', numeric: true, render: (row) => row.gap_value === null ? 'غير محدد' : <Num value={row.gap_value} kind="money" /> },
    { key: 'ot-margin', header: 'هامش تغطية الإضافي', numeric: true, render: (row) => row.ot_cover_margin === null ? 'غير محدد' : <Num value={row.ot_cover_margin} kind="money" /> },
  ]

  return (
    <>
      {coverage.truncated && (
        <Callout tone="amber" title="بيانات التغطية غير مكتملة">
          تجاوزت بيانات شهر واحد على الأقل حد العرض؛ ضيّق المدى لعرض كل السجلات.
        </Callout>
      )}
      {coverage.isPending && <Callout title="التزام التغطية">جارٍ تحميل بيانات التغطية…</Callout>}
      {coverage.error && <Callout tone="red" title="تعذّر تحميل بيانات التغطية">{coverage.error.messageAr || 'حاول مرة أخرى لاحقًا.'}</Callout>}
      <Card title="هل غطّوا اللي مطلوب في الروستر؟" icon={<Building2 className="w-3.5 h-3.5" />} footer={<RowCount n={totalRowCount} label="سجل" />}>
        {!coverage.error && !coverage.rangeTooLarge && <DataTable cols={coverageCommitmentCols} rows={rows} rowKey={(row, index) => `${row.id}-${index}`} dense />}
      </Card>
      <Card title="أثر الفجوة على الأرباح" icon={<TrendingUp className="w-3.5 h-3.5" />} footer={<RowCount n={totalRowCount} label="سجل" />}>
        {!coverage.error && !coverage.rangeTooLarge && <DataTable cols={coverageImpactCols} rows={rows} rowKey={(row, index) => `${row.id}-${index}`} dense />}
      </Card>
    </>
  )
}

function ProfitabilityPanel({
  data,
  isPending,
  error,
  to,
}: {
  data: ProfitabilityReadResponse | undefined
  isPending: boolean
  error: ApiError | null
  to: string
}) {
  if (isPending) return <Callout title="الربحية">جارٍ تحميل بيانات الربحية…</Callout>
  if (error) return <Callout tone="red" title="تعذّر تحميل بيانات الربحية">{error.messageAr || 'حاول مرة أخرى لاحقًا.'}</Callout>

  const rows = data?.rows ?? []
  const latest = rows.find((row) => row.period === to)
  const lines = data?.lines

  return (
    <>
      <div className="shrink-0 grid grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard label="الإيراد" value={latest ? <Num value={latest.revenue} kind="money" /> : '—'} tone="blue" icon={<TrendingUp className="w-4 h-4" />} context={`الفترة ${to}`} />
        <KpiCard label="كلفة العمالة" value={latest ? <Num value={latest.labour_cost} kind="money" /> : '—'} tone="orange" context={`الفترة ${to}`} />
        <KpiCard label="الكلفة غير العمالية" value={latest ? <Num value={latest.non_labour_cost} kind="money" /> : '—'} tone="purple" context={`الفترة ${to}`} />
        <KpiCard
          label="الهامش"
          value={latest ? <Num value={latest.margin} kind="money" bold /> : '—'}
          tone={latest?.margin.startsWith('-') ? 'red' : 'emerald'}
          icon={<TrendingUp className="w-4 h-4" />}
          context={`الفترة ${to}`}
        />
      </div>

      <div className="shrink-0 grid grid-cols-1 xl:grid-cols-2 gap-3">
        <Card title="الإيراد وتكاليفه حسب الفترة" icon={<CalendarRange className="w-3.5 h-3.5" />} bodyClass="p-2">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
              <CartesianGrid vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="period" tick={{ fontSize: 9, fill: '#94a3b8' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
              <YAxis tick={{ fontSize: 9, fill: '#94a3b8', fontFamily: 'monospace' }} axisLine={false} tickLine={false} width={54} tickFormatter={(value) => String(value)} />
              <Tooltip content={<ChartTip />} cursor={{ fill: '#f1f5f9' }} />
              <Legend wrapperStyle={{ fontSize: 10 }} formatter={(value) => metricLabel(String(value))} />
              <Bar dataKey="revenue" fill={COST_COLORS.revenue} radius={[3, 3, 0, 0]} />
              <Bar dataKey="labour_cost" fill={COST_COLORS.labour_cost} radius={[3, 3, 0, 0]} />
              <Bar dataKey="non_labour_cost" fill={COST_COLORS.non_labour_cost} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>

        <Card title="اتجاه الهامش عبر الفترات" icon={<TrendingUp className="w-3.5 h-3.5" />} bodyClass="p-2">
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="period" tick={{ fontSize: 9, fill: '#94a3b8' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
              <YAxis tick={{ fontSize: 9, fill: '#94a3b8', fontFamily: 'monospace' }} axisLine={false} tickLine={false} width={54} tickFormatter={(value) => String(value)} />
              <Tooltip content={<ChartTip />} cursor={{ stroke: '#cbd5e1' }} />
              <Line type="monotone" dataKey="margin" stroke={COST_COLORS.margin} strokeWidth={2} dot={{ r: 3, fill: COST_COLORS.margin }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <Card title="تفصيل الربحية حسب الفترة" dense footer={<RowCount n={rows.length} label="فترة" />}>
        <DataTable cols={SNAPSHOT_COLS} rows={rows} rowKey={(row) => row.id} dense />
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <ProfitabilityDrillCard title="فجوة الشهر الخاص" rows={lines?.special_month_gap ?? []} />
        <ProfitabilityDrillCard title="فروقات الروستر" rows={lines?.roster_variance ?? []} />
        <ProfitabilityDrillCard title="فجوة التغطية" rows={lines?.coverage_gap ?? []} />
        <ProfitabilityDrillCard title="الكلفة غير المفوترة" rows={lines?.unbilled_cost ?? []} />
      </div>
    </>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const current = currentPeriod()
  const [from, setFrom] = useState(() => shiftPeriod(current, -11))
  const [to, setTo] = useState(current)
  const [scopeKind, setScopeKind] = useState<ProfitabilityScopeKind>('commercial_contract')
  const [scopeRef, setScopeRef] = useState('')
  const [activeTab, setActiveTab] = useState('profitability')
  const profitability = useProfitability({ scope_kind: scopeKind, scope_ref: scopeRef, from, to })
  const compute = useComputeProfitability()
  const me = useMe()
  const canCompute = me.data?.permissions.includes('billing.profitability.compute') ?? false

  const rangeIsValid = from <= to
  const handleFromChange = (value: string) => {
    setFrom(value)
    if (value > to) setTo(value)
    compute.reset()
  }
  const handleToChange = (value: string) => {
    setTo(value)
    if (value < from) setFrom(value)
    compute.reset()
  }
  const handleScopeKindChange = (kind: ProfitabilityScopeKind) => {
    setScopeKind(kind)
    setScopeRef('')
    compute.reset()
  }
  const handleScopeRefChange = (ref: string) => {
    setScopeRef(ref)
    compute.reset()
  }

  return (
    <Page
      screen={screen}
      icon={<TrendingUp className="w-4 h-4" />}
      actions={(
        <div className="flex items-center gap-2">
          {canCompute && (
            <>
              {compute.isSuccess && !compute.isPending && (
                <span role="status" className="text-[11px] text-emerald-700 font-semibold">
                  أُعيد احتساب <Num value={compute.data.snapshot_ids.length} kind="int" /> فترة
                </span>
              )}
              {compute.error && <span role="alert" className="text-[11px] text-red-600">{compute.error.messageAr || 'تعذّرت إعادة المحاولة.'}</span>}
              <Button
                variant="primary"
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                disabled={!scopeRef || !rangeIsValid || compute.isPending}
                onClick={() => compute.mutate({ scope_kind: scopeKind, scope_ref: scopeRef, from, to })}
              >
                {compute.isPending ? 'جارٍ إعادة الاحتساب…' : 'إعادة الاحتساب'}
              </Button>
            </>
          )}
        </div>
      )}
      toolbar={(
        <>
          <Control label="نوع النطاق">
            <ControlSelect value={scopeKind} onChange={(event) => handleScopeKindChange(event.target.value as ProfitabilityScopeKind)}>
              {PROFITABILITY_SCOPE_KINDS.map((kind) => (
                <option key={kind} value={kind}>{PROFITABILITY_SCOPE_KIND_LABEL_AR[kind]}</option>
              ))}
            </ControlSelect>
          </Control>
          <ScopeRefPicker kind={scopeKind} value={scopeRef} onChange={handleScopeRefChange} asOf={`${to}-01`} />
          <Control label="من شهر"><MonthPicker value={from} onChange={handleFromChange} /></Control>
          <Control label="إلى شهر"><MonthPicker value={to} onChange={handleToChange} /></Control>
        </>
      )}
    >
      <Tabs
        tabs={[
          { id: 'profitability', label: 'الربحية' },
          { id: 'coverage', label: 'التزام التغطية' },
        ]}
        active={activeTab}
        onChange={setActiveTab}
      />
      {activeTab === 'profitability' ? (
        <ProfitabilityPanel
          data={profitability.data}
          isPending={profitability.isPending}
          error={profitability.error}
          to={to}
        />
      ) : scopeKind === 'commercial_contract' && scopeRef ? (
        <CoveragePanel contract={scopeRef} from={from} to={to} />
      ) : (
        <Callout title="التزام التغطية">
          اختر عقدًا تجاريًا لعرض التزام التغطية حسب القسم.
        </Callout>
      )}
    </Page>
  )
}
