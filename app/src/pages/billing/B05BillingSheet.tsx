import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, ExternalLink, Rows3 } from 'lucide-react'
import {
  BILLING_CLASSIFICATION_SOURCE_LABEL_AR,
  HOUR_CLASS_LABEL_AR,
  type BillingSheetSourceResponse,
  type HourClass,
} from '@tajwal/contracts'
import { useBillingLines } from '../../api/billing-lines'
import { useBillingSheetSource } from '../../api/billing-sheet'
import { useAllCommercialContracts, useClients, type CommercialContractRow } from '../../api/org'
import { usePersonFiles } from '../../api/identity'
import { useDailySheets } from '../../api/sheets'
import { businessToday, currentPeriod, periodParts } from '../../lib/business-date'
import { Badge } from '../../ui/Badge'
import { Callout, Card } from '../../ui/Card'
import { DataTable, RowCount } from '../../ui/DataTable'
import { Control, ControlSelect, Page } from '../../ui/Page'
import { Num } from '../../ui/Num'
import { MonthPicker } from '../../ui/MonthPicker'
import type { ScreenDef } from '../../nav/screens'

const PAGE_LIMIT = 500
const SHEET_CLASSES = ['regular', 'overtime', 'overtime_holiday'] as const satisfies readonly HourClass[]

type GridRow = {
  key: string
  personId: string
  hourClass: HourClass
  cells: Record<string, string | null>
}

type BandRow = { id: string; band: string; range: string; hours: string }

function periodRange(period: string): { from: string; to: string } {
  const { year, month } = periodParts(period)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { from: `${period}-01`, to: `${period}-${String(lastDay).padStart(2, '0')}` }
}

function SourceCard({ source }: { source: BillingSheetSourceResponse }) {
  const { parameters } = source
  const bands: BandRow[] = [
    ...parameters.checkout_bands.map((item, index) => ({
      id: `checkout-${index}`,
      band: 'شرائح وقت الانصراف',
      range: `حتى ${item.at}`,
      hours: item.ot_hours,
    })),
    ...parameters.night_bands.map((item, index) => ({
      id: `night-${index}`,
      band: 'الشرائح الليلية',
      range: `${item.from} – ${item.to}`,
      hours: item.ot_hours,
    })),
  ]
  const overrideColumns = [
    { key: 'date', header: 'التاريخ', render: (row: (typeof parameters.date_overrides)[number]) => row.date },
    {
      key: 'class',
      header: 'التصنيف',
      render: (row: (typeof parameters.date_overrides)[number]) => HOUR_CLASS_LABEL_AR[row.hour_class],
    },
  ]

  return (
    <Card
      title="مصدر التصنيف ومعاملاته"
      icon={<Rows3 className="w-4 h-4" />}
      actions={
        source.rule_id && source.rule_set_id ? (
          <Link
            className="text-[10px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
            to={`/admin/rule-editor?set=${encodeURIComponent(source.rule_set_id)}&rule=${encodeURIComponent(source.rule_id)}`}
          >
            فتح القاعدة في محرّر القواعد <ExternalLink className="w-3 h-3" />
          </Link>
        ) : null
      }
    >
      <div className="flex items-center gap-2 flex-wrap">
        <Badge tone="blue">{BILLING_CLASSIFICATION_SOURCE_LABEL_AR[source.kind_source]}</Badge>
        {parameters.standard_day_hours !== null && (
          <span className="text-[11px] text-slate-600">ساعات اليوم المعياري: <Num value={parameters.standard_day_hours} kind="hours" suffix=" س" /></span>
        )}
        {parameters.regular_hours !== null && (
          <span className="text-[11px] text-slate-600">الساعات الأساسية: <Num value={parameters.regular_hours} kind="hours" suffix=" س" /></span>
        )}
        <span className="text-[11px] text-slate-600">وحدة الساعة الجزئية: <Num value={parameters.partial_hour_unit} kind="hours" /></span>
      </div>
      {bands.length > 0 && (
        <DataTable
          dense
          className="mt-2"
          rows={bands}
          rowKey={(row) => row.id}
          cols={[
            { key: 'band', header: 'نوع الشريحة', render: (row) => row.band },
            { key: 'range', header: 'المدى', render: (row) => row.range },
            { key: 'hours', header: 'ساعات إضافية', numeric: true, render: (row) => <Num value={row.hours} kind="hours" suffix=" س" /> },
          ]}
          empty="لا توجد شرائح محددة"
        />
      )}
      {parameters.date_overrides.length > 0 && (
        <DataTable
          dense
          className="mt-2"
          rows={parameters.date_overrides}
          rowKey={(row) => row.date}
          cols={overrideColumns}
        />
      )}
      {parameters.weekday_as_holiday.length > 0 && (
        <p className="text-[10px] text-slate-500 mt-2">
          أيام الأسبوع المحتسبة كعطلة: {parameters.weekday_as_holiday.map((day, index) => (
            <span key={`${day}-${index}`} className="inline-flex items-center gap-1 ml-1">
              {index > 0 ? '،' : ''}<Num value={day} kind="int" />
            </span>
          ))}
        </p>
      )}
    </Card>
  )
}

function BillingSheetData({ contract, clientName, period }: {
  contract: CommercialContractRow
  clientName: string
  period: string
}) {
  const range = periodRange(period)
  const sourceQuery = useBillingSheetSource({ contract: contract.id, period })
  const linesQuery = useBillingLines({
    contract: contract.id,
    period,
    page: 1,
    limit: PAGE_LIMIT,
  })
  const sheetsQuery = useDailySheets({
    client: contract.client_id,
    fromDate: range.from,
    toDate: range.to,
    page: 1,
    limit: PAGE_LIMIT,
  })
  const lines = useMemo(() => linesQuery.data?.rows ?? [], [linesQuery.data?.rows])
  const personIds = useMemo(
    () => [...new Set(lines.flatMap((line) => (line.person_id ? [line.person_id] : [])))],
    [lines],
  )
  const personQueries = usePersonFiles(personIds)
  const personNameById = useMemo(
    () => new Map(personQueries.flatMap((query) => query.data ? [[query.data.id, query.data.name_ar] as const] : [])),
    [personQueries],
  )
  const dayColumns = useMemo(() => {
    const { year, month } = periodParts(period)
    const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return Array.from({ length: dayCount }, (_, index) => `${period}-${String(index + 1).padStart(2, '0')}`)
  }, [period])
  const gridRows = useMemo(() => {
    const perPerson = new Map<string, Map<HourClass, Map<string, string | null>>>()
    for (const line of lines) {
      if (!line.person_id || !line.entry_date || !SHEET_CLASSES.includes(line.hour_class as (typeof SHEET_CLASSES)[number])) continue
      const hourClass = line.hour_class as (typeof SHEET_CLASSES)[number]
      let perClass = perPerson.get(line.person_id)
      if (!perClass) {
        perClass = new Map()
        perPerson.set(line.person_id, perClass)
      }
      let cells = perClass.get(hourClass)
      if (!cells) {
        cells = new Map()
        perClass.set(hourClass, cells)
      }
      if (!cells.has(line.entry_date)) cells.set(line.entry_date, line.quantity)
    }

    return [...perPerson.entries()].flatMap(([personId, perClass]) =>
      SHEET_CLASSES.map((hourClass) => {
        const cells = Object.fromEntries(dayColumns.map((day) => [day, perClass.get(hourClass)?.get(day) ?? null]))
        return { key: `${personId}:${hourClass}`, personId, hourClass, cells }
      }),
    )
  }, [dayColumns, lines])
  const computedSeconds = useMemo(
    () => lines.reduce((total, line) => total + (line.quantity_seconds ?? 0), 0),
    [lines],
  )
  const actualValue = sheetsQuery.data?.totals?.actual?.seconds
  const differenceSeconds = actualValue === undefined ? undefined : actualValue - computedSeconds
  const byStatus = sheetsQuery.data?.totals?.by_status
  const signedCount = byStatus
    ? byStatus.supervisor_signed + byStatus.client_signed + byStatus.locked
    : 0
  const columns = useMemo(() => [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      width: '10rem',
      render: (row: GridRow) => <span className="font-semibold">{personNameById.get(row.personId) ?? 'موظف'}</span>,
    },
    {
      key: 'class',
      header: 'فئة الساعات',
      width: '8rem',
      render: (row: GridRow) => HOUR_CLASS_LABEL_AR[row.hourClass],
    },
    ...dayColumns.map((day) => ({
      key: day,
      header: day.slice(-2),
      align: 'center' as const,
      width: '3rem',
      render: (row: GridRow) => {
        const quantity = row.cells[day]
        return quantity === null ? null : <Num value={quantity} kind="hours" />
      },
    })),
  ], [dayColumns, personNameById])

  const computedHasAllLines = (linesQuery.data?.total_row_count ?? 0) <= lines.length

  return (
    <>
      {sourceQuery.data && <SourceCard source={sourceQuery.data} />}
      {sourceQuery.isError && (
        <Callout tone="amber" title="تعذّر تحميل مصدر التصنيف">
          {sourceQuery.error.messageAr || 'بقية كشف الفوترة متاحة.'}
        </Callout>
      )}
      <Card
        title={`كشف الفوترة — ${contract.code}`}
        icon={<Rows3 className="w-4 h-4" />}
        footer={<RowCount n={linesQuery.data?.total_row_count ?? 0} label="بند فوترة" />}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span className="text-[11px] text-slate-600">العميل: <strong>{clientName || '—'}</strong></span>
          <Badge tone="slate">{period}</Badge>
          {linesQuery.isError && <span className="text-[10px] text-red-700">تعذّر تحميل بنود الفوترة</span>}
        </div>
        {!computedHasAllLines && (
          <Callout tone="amber" title="تتجاوز البنود المعروضة حد الصفحة">
            لا يظهر الفرق إلا عند اكتمال قراءة البنود.
          </Callout>
        )}
        <DataTable
          rows={gridRows}
          cols={columns}
          rowKey={(row) => row.key}
          empty={linesQuery.isPending ? 'جارٍ تحميل البنود…' : 'لا توجد ساعات مصنّفة لهذه الفترة'}
          dense
        />
      </Card>
      <Card title="تجميع الكشوف اليومية الموقّعة" icon={<CalendarDays className="w-4 h-4" />}>
        <div className="flex items-center gap-4 flex-wrap">
          <span className="text-[11px] text-slate-600">
            الكشوف الموقّعة: {byStatus ? <Num value={signedCount} kind="int" bold /> : '—'}
          </span>
          <span className="text-[11px] text-slate-600">
            الوقت الفعلي في كامل النطاق: {actualValue === undefined ? '—' : <Num value={actualValue} kind="int" suffix=" ثانية" />}
          </span>
          <span className="text-[11px] text-slate-500">{range.from} — {range.to} · {clientName || '—'}</span>
          <RowCount n={sheetsQuery.data?.total_row_count ?? 0} label="كشف يومي" />
        </div>
        {sheetsQuery.isError && <p className="text-[10px] text-red-700 mt-2">تعذّر تحميل الكشوف اليومية</p>}
        {computedHasAllLines && differenceSeconds !== undefined && differenceSeconds !== 0 && (
          <div className="mt-2 border-t border-slate-200 pt-2 text-[11px] font-semibold text-amber-800">
            الفرق بين المجموع الموقّع والمحسوب: <Num value={differenceSeconds} kind="int" suffix=" ثانية" />
          </div>
        )}
      </Card>
    </>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod())
  const [contractId, setContractId] = useState<string>()
  const contractsQuery = useAllCommercialContracts({ as_of: `${period}-01`, page: 1, limit: PAGE_LIMIT })
  const clientsQuery = useClients({ page: 1, limit: PAGE_LIMIT })
  const contracts = useMemo(() => contractsQuery.data?.rows ?? [], [contractsQuery.data?.rows])
  const contractById = useMemo(() => new Map(contracts.map((contract) => [contract.id, contract])), [contracts])
  const selectedContractId = contractById.has(contractId ?? '') ? contractId : contracts[0]?.id
  const selectedContract = selectedContractId ? contractById.get(selectedContractId) : undefined
  const clientNameById = useMemo(
    () => new Map((clientsQuery.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const)),
    [clientsQuery.data],
  )
  const selectedClientName = selectedContract
    ? clientNameById.get(selectedContract.client_id) ?? selectedContract.client_id
    : ''

  return (
    <Page
      screen={screen}
      title="كشف الفوترة حسب مصدر التصنيف"
      subtitle="ثلاث فئات ساعات لكل موظف، مع تجميع الكشوف اليومية الموقّعة"
      icon={<Rows3 className="w-4 h-4" />}
      toolbar={(
        <>
          <Control label="العقد">
            <ControlSelect
              aria-label="العقد التجاري"
              value={selectedContractId ?? ''}
              onChange={(event) => setContractId(event.target.value || undefined)}
            >
              {contracts.map((contract) => (
                <option key={contract.id} value={contract.id}>
                  {contract.code} — {clientNameById.get(contract.client_id) ?? contract.client_id}
                </option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="الفترة"><MonthPicker value={period} onChange={setPeriod} /></Control>
          <span className="text-[10px] text-slate-500">اليوم: {businessToday()}</span>
        </>
      )}
    >
      {contractsQuery.isError && (
        <Callout tone="red" title="تعذّر تحميل العقود">
          {contractsQuery.error.messageAr || 'تحقّق من صلاحية قراءة العقود.'}
        </Callout>
      )}
      {contractsQuery.data && contracts.length === 0 && (
        <Callout tone="slate" title="لا توجد عقود سارية في هذه الفترة" />
      )}
      {selectedContract && (
        <BillingSheetData
          contract={selectedContract}
          clientName={selectedClientName}
          period={period}
        />
      )}
    </Page>
  )
}
