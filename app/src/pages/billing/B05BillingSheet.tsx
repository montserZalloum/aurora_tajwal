import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, ExternalLink, Rows3 } from 'lucide-react'
import {
  BILLING_CLASSIFICATION_SOURCE_LABEL_AR,
  HOUR_CLASS_LABEL_AR,
  Hours,
  type BillingSheetCell,
  type BillingSheetSourceEntry,
  type HourClass,
} from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import { useBillingSheet, useBillingSheetSource } from '../../api/billing-sheet'
import { useAllCommercialContracts, useClients, type CommercialContractRow } from '../../api/org'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { useDailySheets } from '../../api/sheets'
import { businessToday, currentPeriod, periodParts } from '../../lib/business-date'
import { Badge } from '../../ui/Badge'
import { Callout, Card } from '../../ui/Card'
import { DataTable, RowCount } from '../../ui/DataTable'
import { Control, ControlSelect, Page } from '../../ui/Page'
import { Num } from '../../ui/Num'
import { MonthPicker } from '../../ui/MonthPicker'
import { Pager } from '../../ui/Pager'
import type { ScreenDef } from '../../nav/screens'

const PAGE_LIMIT = 25
const SHEET_CLASSES = ['regular', 'overtime', 'overtime_holiday'] as const satisfies readonly HourClass[]
const ARABIC_WEEKDAYS = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد']

type GridRow = {
  key: string
  personId: string
  personName: string
  hourClass: HourClass
  cells: Record<string, BillingSheetCell | undefined>
}

function periodRange(period: string): { from: string; to: string } {
  const { year, month } = periodParts(period)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { from: `${period}-01`, to: `${period}-${String(lastDay).padStart(2, '0')}` }
}

function hoursFromSeconds(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toString()
}

function SourceCard({ sources, canOpenRule }: {
  sources: BillingSheetSourceEntry[]
  canOpenRule: boolean
}) {
  return (
    <Card title="مصدر التصنيف ومعاملاته" icon={<Rows3 className="w-4 h-4" />}>
      {sources.length === 0 ? (
        <p className="text-xs text-slate-500">لم تُصنَّف أيام هذه الفترة بعد</p>
      ) : (
        <div className="space-y-4">
          {sources.map((source, index) => {
            const parameters = source.parameters
            const bands = parameters ? [
              ...parameters.checkout_bands.map((item, itemIndex) => ({
                id: `checkout-${itemIndex}`,
                band: 'شرائح وقت الانصراف',
                range: `حتى ${item.at}`,
                hours: item.ot_hours,
              })),
              ...parameters.night_bands.map((item, itemIndex) => ({
                id: `night-${itemIndex}`,
                band: 'الشرائح الليلية',
                range: `${item.from} – ${item.to}`,
                hours: item.ot_hours,
              })),
            ] : []
            return (
              <section key={`${source.rule_id ?? 'unknown'}:${source.rule_set_id}:${index}`} className="space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge tone="blue">{BILLING_CLASSIFICATION_SOURCE_LABEL_AR[source.kind_source]}</Badge>
                  <span className="text-[11px] text-slate-600">
                    الأيام التي صُنّفت بهذا المصدر: <Num value={source.day_count} kind="int" bold />
                  </span>
                  {canOpenRule && source.rule_id && (
                    <Link
                      className="text-[10px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                      to={`/admin/rule-editor?set=${encodeURIComponent(source.rule_set_id)}&rule=${encodeURIComponent(source.rule_id)}`}
                    >
                      فتح القاعدة في محرّر القواعد <ExternalLink className="w-3 h-3" />
                    </Link>
                  )}
                </div>
                {parameters && (
                  <div className="flex items-center gap-3 flex-wrap">
                    {parameters.standard_day_hours !== null && (
                      <span className="text-[11px] text-slate-600">ساعات اليوم المعياري: <Num value={parameters.standard_day_hours} kind="hours" suffix=" س" /></span>
                    )}
                    {parameters.regular_hours !== null && (
                      <span className="text-[11px] text-slate-600">الساعات الأساسية: <Num value={parameters.regular_hours} kind="hours" suffix=" س" /></span>
                    )}
                    <span className="text-[11px] text-slate-600">وحدة الساعة الجزئية: <Num value={parameters.partial_hour_unit} kind="hours" /></span>
                  </div>
                )}
                {bands.length > 0 && (
                  <DataTable
                    dense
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
                {parameters && parameters.date_overrides.length > 0 && (
                  <DataTable
                    dense
                    rows={parameters.date_overrides}
                    rowKey={(row) => row.date}
                    cols={[
                      { key: 'date', header: 'التاريخ', render: (row) => row.date },
                      { key: 'class', header: 'التصنيف', render: (row) => HOUR_CLASS_LABEL_AR[row.hour_class] },
                    ]}
                  />
                )}
                {parameters && parameters.weekday_as_holiday.length > 0 && (
                  <p className="text-[10px] text-slate-500">
                    أيام الأسبوع المحتسبة كعطلة: {parameters.weekday_as_holiday.map((day, dayIndex) => (
                      <span key={`${day}-${dayIndex}`} className="ml-1">
                        {dayIndex > 0 ? '، ' : ''}{ARABIC_WEEKDAYS[day - 1] ?? '—'}
                      </span>
                    ))}
                  </p>
                )}
              </section>
            )
          })}
        </div>
      )}
    </Card>
  )
}

function BillingSheetData({ contract, clientName, period }: {
  contract: CommercialContractRow
  clientName: string
  period: string
}) {
  const [page, setPage] = useState(1)
  const range = periodRange(period)
  const meQuery = useMe()
  const canOpenRule = meQuery.data?.permissions.includes('rules.rule.update') ?? false
  const sourceQuery = useBillingSheetSource({ contract: contract.id, period })
  const sheetQuery = useBillingSheet({ contract: contract.id, period, page, limit: PAGE_LIMIT })
  const sheetsQuery = useDailySheets({
    client: contract.client_id,
    fromDate: range.from,
    toDate: range.to,
    page: 1,
    limit: 100,
  })
  const people = sheetQuery.data?.rows ?? []
  const dayColumns = useMemo(() => {
    const { year, month } = periodParts(period)
    const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return Array.from({ length: dayCount }, (_, index) => `${period}-${String(index + 1).padStart(2, '0')}`)
  }, [period])
  const gridRows = useMemo(() => people.flatMap((person) => {
    const cells: Record<string, BillingSheetCell> = {}
    for (const cell of person.cells) cells[`${cell.hour_class}:${cell.entry_date}`] = cell
    return SHEET_CLASSES.map((hourClass) => {
      const classCells: Record<string, BillingSheetCell | undefined> = {}
      for (const day of dayColumns) classCells[day] = cells[`${hourClass}:${day}`]
      return {
        key: `${person.person_id}:${hourClass}`,
        personId: person.person_id,
        personName: person.person_name_ar ?? 'موظف',
        hourClass,
        cells: classCells,
      }
    })
  }), [dayColumns, people])
  const columns = useMemo(() => [
    {
      key: 'person',
      header: 'الموظف',
      sticky: true,
      width: '10rem',
      render: (row: GridRow) => <span className="font-semibold">{row.personName}</span>,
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
        const cell = row.cells[day]
        if (!cell) return null
        return (
          <span className="inline-flex items-center gap-1 justify-center">
            <Num value={hoursFromSeconds(cell.quantity_seconds)} kind="hours" />
            {cell.held && <Badge tone="amber">معلّق</Badge>}
          </span>
        )
      },
    })),
  ], [dayColumns])

  const dailyTotals = sheetsQuery.data?.totals
  const byStatus = dailyTotals?.by_status
  const signedCount = byStatus
    ? byStatus.supervisor_signed + byStatus.client_signed + byStatus.locked
    : undefined
  const actualSeconds = dailyTotals?.actual?.seconds
  const sheetTotals = sheetQuery.data?.totals
  const peopleCount = sheetQuery.data?.total_row_count ?? 0
  const hasSignedSheets = (sheetTotals?.signed_seconds ?? 0) > 0 || (signedCount ?? 0) > 0
  const noSignedSheets =
    sheetsQuery.data !== undefined &&
    sheetQuery.data !== undefined &&
    signedCount === 0 &&
    sheetTotals?.signed_seconds === 0

  return (
    <>
      {sourceQuery.data && <SourceCard sources={sourceQuery.data.rows} canOpenRule={canOpenRule} />}
      {sourceQuery.isError && (
        <Callout tone="amber" title="تعذّر تحميل مصدر التصنيف">
          {sourceQuery.error.messageAr || 'تعذّر قراءة بيانات التصنيف لهذه الفترة.'}
        </Callout>
      )}
      <Card
        title={`كشف الفوترة — ${commercialContractLabel(contract, clientName)}`}
        icon={<Rows3 className="w-4 h-4" />}
        footer={(
          <div className="flex items-center justify-between gap-3">
            <RowCount n={peopleCount} label="موظف" />
            <Pager page={page} limit={PAGE_LIMIT} totalRowCount={peopleCount} onPage={setPage} />
          </div>
        )}
      >
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span className="text-[11px] text-slate-600">العميل: <strong>{clientName || 'عميل غير متاح'}</strong></span>
          <Badge tone="slate">{period}</Badge>
          {sheetQuery.isError && <span className="text-[10px] text-red-700">تعذّر تحميل الكشف</span>}
        </div>
        <DataTable
          rows={gridRows}
          cols={columns}
          rowKey={(row) => row.key}
          totalRowCount={peopleCount}
          countLabel="موظف"
          empty={sheetQuery.isPending ? 'جارٍ تحميل الكشف…' : 'لا توجد ساعات مصنّفة لهذه الفترة'}
          dense
        />
      </Card>
      <Card title="تجميع الكشوف اليومية الموقّعة" icon={<CalendarDays className="w-4 h-4" />}>
        <div className="flex items-center gap-4 flex-wrap">
          <span className="text-[11px] text-slate-600">
            الكشوف الموقّعة: {signedCount === undefined ? '—' : <Num value={signedCount} kind="int" bold />}
          </span>
          <span className="text-[11px] text-slate-600">
            الوقت الفعلي في كامل النطاق: {actualSeconds === undefined ? '—' : <Num value={hoursFromSeconds(actualSeconds)} kind="hours" suffix=" ساعة" />}
          </span>
          <span className="text-[11px] text-slate-500">{range.from} — {range.to} · {clientName || 'عميل غير متاح'}</span>
          <RowCount n={sheetsQuery.data?.total_row_count ?? 0} label="كشف يومي" />
        </div>
        {sheetsQuery.isError && <p className="text-[10px] text-red-700 mt-2">تعذّر تحميل الكشوف اليومية</p>}
        {noSignedSheets && (
          <p className="mt-2 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
            لا توجد كشوف موقّعة لهذه الفترة بعد
          </p>
        )}
        {sheetTotals && hasSignedSheets && sheetTotals.difference_seconds !== 0 && (
          <div className="mt-2 border-t border-slate-200 pt-2 text-[11px] font-semibold text-amber-800">
            الفرق بين الوقت الموقّع والمحسوب: <Num value={hoursFromSeconds(sheetTotals.difference_seconds)} kind="hours" suffix=" ساعة" />
          </div>
        )}
      </Card>
    </>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod())
  const [contractId, setContractId] = useState<string>()
  const contractsQuery = useAllCommercialContracts({ as_of: `${period}-01`, page: 1, limit: 500 })
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const contracts = useMemo(() => contractsQuery.data?.rows ?? [], [contractsQuery.data?.rows])
  const contractById = useMemo(() => new Map(contracts.map((contract) => [contract.id, contract])), [contracts])
  const selectedContractId = contractById.has(contractId ?? '') ? contractId : contracts[0]?.id
  const selectedContract = selectedContractId ? contractById.get(selectedContractId) : undefined
  const clientNameById = useMemo(
    () => new Map((clientsQuery.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const)),
    [clientsQuery.data],
  )
  const selectedClientName = selectedContract
    ? clientNameById.get(selectedContract.client_id) ?? 'عميل غير متاح'
    : 'عميل غير متاح'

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
                  {commercialContractLabel(contract, clientNameById.get(contract.client_id) ?? 'عميل غير متاح', contracts)}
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
          key={`${selectedContract.id}:${period}`}
          contract={selectedContract}
          clientName={selectedClientName}
          period={period}
        />
      )}
    </Page>
  )
}
