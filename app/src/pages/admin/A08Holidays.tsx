import { useMemo, useState } from 'react'
import { ulid } from 'ulid'
import { CalendarDays, AlertTriangle, CalendarRange, Plus, Archive, CalendarPlus, Layers } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Field, Input, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDate, dayOfWeekAr, DAYS_AR, MONTHS_AR, daysInMonth, isoDay } from '../../lib/format'
import { cn } from '../../lib/utils'
import {
  BILLING_TREATMENTS,
  useHolidayCalendars,
  useCreateHolidayCalendar,
  useHolidays,
  useCreateHoliday,
  useArchiveHoliday,
  useSetHolidayRecognition,
} from '../../api/rostering'
import type { BillingTreatment, HolidayRow } from '../../api/rostering'
import { useClients, useCommercialContractsOfClients } from '../../api/org'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { useSearchParams } from 'react-router-dom'
import { businessToday, shiftBusinessDate } from '../../lib/business-date'

/**
 * A-8 «تقويم العطل الرسمية» — wired to `app/src/api/rostering.ts` (P2-T12; phase-2 spec
 * §1.4, §2.6, §4, §5; BR-22, FR-FRI-11, case B7; gate.md §3.10).
 *
 * A holiday is DATA, one row per DAY — a six-day Eid block is six rows sharing a
 * `block_id`. The internal payroll effect is BINDING for every client; the per-client
 * BILLING recognition is a contract option and lives in this screen's matrix, keyed on
 * the CONTRACT (not the client — `client_holiday_recognition`'s key is
 * `(commercial_contract_id, holiday_id)`). A contract that never answered is a GAP,
 * reported through `warnings[]` and resolved through DD-8's shipped default — never
 * filled in silently. Removal is archival (INV-10): the row stays, marked «مؤرشفة».
 */

const TREATMENT_LABELS: Record<BillingTreatment, string> = {
  as_worked: 'تحتسب كيوم عمل',
  as_holiday: 'تحتسب كعطلة',
  not_billed: 'لا تفوتر',
}

/** Sunday-first weekday header of the year overview — indexed like `DAYS_AR` / `Date#getDay()`. */
const WEEKDAYS_SHORT = ['أحد', 'اثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت']

function addDays(iso: string, n: number): string {
  return shiftBusinessDate(iso, n)
}

type NewHolidayForm = { date: string; name: string; days: string }
const emptyHolidayForm: NewHolidayForm = { date: '', name: '', days: '1' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>(() => {
    const value = searchParams.get('archived')
    return value === 'archived' || value === 'all' ? value : 'active'
  })
  const { page, limit, setPage, resetPage } = usePage()

  const calendarsQuery = useHolidayCalendars()
  const calendars = calendarsQuery.data?.rows ?? []
  const yearOptions = useMemo(
    () => [...new Set(calendars.map((c) => c.year))].sort((a, b) => b - a),
    [calendars],
  )
  // Opens on the current BUSINESS year (Asia/Amman, Q-14) when the server has a calendar
  // for it, else on the newest calendar it has — never on a hard-coded year. A year the
  // user picks (or just created) wins over both.
  const [chosenYear, setYear] = useState<number | null>(null)
  const businessYear = Number(businessToday().slice(0, 4))
  const year = chosenYear ?? (yearOptions.includes(businessYear) ? businessYear : (yearOptions[0] ?? businessYear))
  const calendar = calendars.find((c) => c.year === year)
  const newYear = calendars.length ? Math.max(...calendars.map((c) => c.year)) + 1 : year + 1

  // The opening year is only known once the calendar list is in — asking before that would
  // fetch a year the server may not have and flash its empty state.
  const calendarsLoaded = calendarsQuery.data !== undefined
  const holidaysQuery = useHolidays({ year, page, limit }, { enabled: calendarsLoaded })
  const calendarProjectionQuery = useHolidays({ year, calendarId: '__calendar_projection__' }, { enabled: calendarsLoaded })
  const pageRows = holidaysQuery.data?.rows ?? []
  const projectionRows = calendarProjectionQuery.data?.rows ?? []
  const warnings = holidaysQuery.data?.warnings ?? []
  const liveRows = useMemo(() => projectionRows.filter((h) => h.archived_at === null), [projectionRows])
  // The strict holiday list schema has no archive filter. Keep the archive selector as
  // a UI projection while the paged read still owns `page`/`limit` on the wire.
  const rows = useMemo(
    () => pageRows.filter((holiday) => archiveFilter === 'all' || (archiveFilter === 'active' ? holiday.archived_at === null : holiday.archived_at !== null)),
    [archiveFilter, pageRows],
  )
  const filteredTotalRowCount = archiveFilter === 'all'
    ? holidaysQuery.data?.total_row_count ?? 0
    : projectionRows.filter((holiday) => archiveFilter === 'active' ? holiday.archived_at === null : holiday.archived_at !== null).length
  const holidayTotals = holidaysQuery.data?.totals as {
    active_count: number
    warning_pair_count: number
    affected_pattern_count: number
  } | undefined
  const warnedPairs = useMemo(
    () => new Set(warnings.map((w) => `${w.holiday_id}|${w.commercial_contract_id}`)),
    [warnings],
  )

  const clientsQuery = useClients({ page: 1, limit: 500 })
  const clients = clientsQuery.data?.rows ?? []
  const clientIds = useMemo(() => clients.map((c) => c.id), [clients])
  const { byId: contractsById } = useCommercialContractsOfClients(clientIds)
  const contracts = useMemo(() => [...contractsById.values()], [contractsById])
  const clientOfContract = (clientId: string) => clients.find((c) => c.id === clientId)

  const createCalendar = useCreateHolidayCalendar()
  const createHoliday = useCreateHoliday()
  const archiveHoliday = useArchiveHoliday()
  const setRecognition = useSetHolidayRecognition()

  const holidayByDate = useMemo(() => {
    const map = new Map<string, HolidayRow>()
    for (const h of liveRows) map.set(h.date, h)
    return map
  }, [liveRows])

  const totalDays = calendar?.holiday_count ?? 0

  const contractRates = contracts.map((contract) => {
    const client = clientOfContract(contract.client_id)
    const answered = liveRows.filter((h) =>
      h.recognitions.some((r) => r.commercial_contract_id === contract.id && r.recognised),
    ).length
    const pct = liveRows.length ? Math.round((answered / liveRows.length) * 100) : 0
    return { contract, client, answered, pct }
  })
  const activeCount = holidayTotals?.active_count ?? 0
  const warningPairCount = holidayTotals?.warning_pair_count ?? 0
  const affectedTotal = holidayTotals?.affected_pattern_count ?? 0

  // ── dialogs ──────────────────────────────────────────────────────────────
  const [newCalendarOpen, setNewCalendarOpen] = useState(false)
  const [newCalendarYear, setNewCalendarYear] = useState('')
  const [newCalendarUnconfirmed, setNewCalendarUnconfirmed] = useState(true)

  const [newHolidayOpen, setNewHolidayOpen] = useState(false)
  const [holidayForm, setHolidayForm] = useState<NewHolidayForm>(emptyHolidayForm)

  function openNewCalendar() {
    setNewCalendarYear(String(newYear))
    setNewCalendarUnconfirmed(true)
    setNewCalendarOpen(true)
  }

  function submitNewCalendar() {
    const parsedYear = Number.parseInt(newCalendarYear, 10)
    if (!Number.isFinite(parsedYear)) return
    createCalendar.mutate(
      { year: parsedYear, unconfirmed: newCalendarUnconfirmed },
      { onSuccess: (created) => { setYear(created.year); setNewCalendarOpen(false) } },
    )
  }

  function openNewHoliday() {
    setHolidayForm(emptyHolidayForm)
    setNewHolidayOpen(true)
  }

  async function submitNewHoliday() {
    if (!calendar || !holidayForm.date || !holidayForm.name.trim()) return
    const length = Math.max(1, Number.parseInt(holidayForm.days, 10) || 1)
    const blockId = length > 1 ? ulid() : null
    try {
      for (let i = 0; i < length; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await createHoliday.mutateAsync({
          calendar_id: calendar.id,
          date: addDays(holidayForm.date, i),
          name_ar: holidayForm.name.trim(),
          block_id: blockId,
          length_days: length,
          day_index: i + 1,
          unconfirmed: false,
        })
      }
      setNewHolidayOpen(false)
    } catch {
      // the failing mutation's own .error is rendered below the form
    }
  }

  function toggleRecognition(holiday: HolidayRow, contractId: string, entry: HolidayRow['recognitions'][number]) {
    setRecognition.mutate({
      id: holiday.id,
      body: {
        recognitions: [
          { commercial_contract_id: contractId, recognised: !entry.recognised, billing_treatment: entry.billing_treatment },
        ],
      },
    })
  }

  function changeTreatment(
    holiday: HolidayRow,
    contractId: string,
    entry: HolidayRow['recognitions'][number],
    treatment: BillingTreatment,
  ) {
    setRecognition.mutate({
      id: holiday.id,
      body: {
        recognitions: [{ commercial_contract_id: contractId, recognised: entry.recognised, billing_treatment: treatment }],
      },
    })
  }

  // ── columns ──────────────────────────────────────────────────────────────

  const listCols: Col<HolidayRow>[] = [
    { key: 'date', header: 'التاريخ', width: '96px', render: (h) => <span className="num font-bold">{fmtDate(h.date)}</span> },
    { key: 'dow', header: 'اليوم', width: '64px', render: (h) => dayOfWeekAr(h.date) },
    {
      key: 'name', header: 'الاسم',
      render: (h) => (
        <div>
          <div className="font-bold text-slate-800">{h.name_ar}</div>
          {h.block_id && (
            <div className="text-[10px] text-slate-400">
              اليوم <span className="num">{h.day_index}</span> من <span className="num">{h.length_days}</span> · {fmtDate(h.date)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'affected', header: 'أنماط متأثرة', numeric: true, width: '90px',
      render: (h) => <Num value={h.affected_pattern_count} kind="int" bold />,
    },
    {
      key: 'flags', header: 'الحالة', width: '150px',
      render: (h) => (
        <div className="flex flex-wrap gap-1">
          {h.unconfirmed && <Badge tone="amber">غير مؤكدة</Badge>}
          {h.archived_at && <Badge tone="slate">مؤرشفة</Badge>}
          {!h.unconfirmed && !h.archived_at && <span className="text-slate-300">—</span>}
        </div>
      ),
    },
    {
      key: 'act', header: '', width: '90px', align: 'center',
      render: (h) =>
        h.archived_at ? null : (
          <Button variant="ghost" icon={<Archive className="w-3 h-3" />} onClick={() => archiveHoliday.mutate(h.id)}>
            أرشفة
          </Button>
        ),
    },
  ]

  const matrixCols: Col<HolidayRow>[] = [
    {
      key: 'name', header: 'العطلة', sticky: true, width: '190px',
      render: (h) => (
        <div>
          <div className="font-bold text-slate-800">
            {h.name_ar}
          </div>
          <div className="text-[10px] text-slate-400 num">{fmtDate(h.date)}</div>
        </div>
      ),
    },
    ...contracts.map((contract): Col<HolidayRow> => {
      const client = clientOfContract(contract.client_id)
      return {
        key: contract.id,
        header: (
          <div className="flex flex-col items-center gap-0.5">
            <span className="font-bold text-slate-700">{client?.name_ar ?? 'عقد تجاري'}</span>
            <Code>{contract.code}</Code>
          </div>
        ),
        align: 'center',
        render: (h) => {
          const entry = h.recognitions.find((r) => r.commercial_contract_id === contract.id)
          if (entry) {
            return (
              <div className="flex flex-col items-center gap-1">
                <input
                  type="checkbox"
                  checked={entry.recognised}
                  onChange={() => toggleRecognition(h, contract.id, entry)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-1 focus:ring-blue-500 cursor-pointer"
                  title={`${client?.name_ar ?? '—'} — ${entry.recognised ? 'معترف' : 'غير معترف'}`}
                />
                <select
                  value={entry.billing_treatment}
                  onChange={(e) => changeTreatment(h, contract.id, entry, e.target.value as BillingTreatment)}
                  className="text-[9px] border border-slate-200 rounded px-0.5 py-0.5 bg-white cursor-pointer"
                >
                  {BILLING_TREATMENTS.map((t) => (
                    <option key={t} value={t}>{TREATMENT_LABELS[t]}</option>
                  ))}
                </select>
              </div>
            )
          }
          if (warnedPairs.has(`${h.id}|${contract.id}`)) {
            return <Badge tone="amber">غير محدد</Badge>
          }
          return <span className="text-slate-300">—</span>
        },
      }
    }),
  ]

  return (
    <Page
      screen={screen}
      icon={<CalendarDays className="w-4 h-4" />}
      scroll
      actions={
        <>
          <Button variant="secondary" icon={<CalendarPlus className="w-3.5 h-3.5" />} onClick={openNewCalendar}>
            تقويم سنة جديدة
          </Button>
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openNewHoliday} disabled={!calendar}>
            عطلة جديدة
          </Button>
        </>
      }
      toolbar={
        <>
          <Control label="السنة">
            <ControlSelect value={year} onChange={(e) => { setYear(Number(e.target.value)); resetPage() }}>
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </ControlSelect>
          </Control>
          <Control label="حالة الأرشفة">
            <ControlSelect
              value={archiveFilter}
              onChange={(e) => {
                const value = e.target.value as 'active' | 'archived' | 'all'
                setArchiveFilter(value)
                resetPage()
                setSearchParams((previous) => {
                  const next = new URLSearchParams(previous)
                  next.set('archived', value)
                  return next
                })
              }}
            >
              <option value="active">النشطة</option>
              <option value="archived">المؤرشفة</option>
              <option value="all">الكل</option>
            </ControlSelect>
          </Control>
          {calendar?.unconfirmed && <Badge tone="amber" dot>تقويم غير مؤكد</Badge>}
          {holidaysQuery.isFetching && <span className="text-[10px] text-slate-400">جارٍ التحميل…</span>}
        </>
      }
    >
      {holidaysQuery.isError ? (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر تحميل تقويم العطل">
          {holidaysQuery.error.messageAr || holidaysQuery.error.messageEn}
        </Callout>
      ) : rows.length === 0 ? (
        <Card className="flex-1 flex">
          <EmptyState
            icon={<CalendarRange className="w-5 h-5" />}
            title={<span>لا توجد بيانات عطل رسمية لعام <Num value={year} kind="int" /></span>}
            hint={holidaysQuery.isPending ? 'جارٍ التحميل…' : 'لم يُدخَل أي عطلة لهذه السنة بعد — أضف تقويماً أو عطلة من الأعلى.'}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3 shrink-0">
            <KpiCard label="أيام العطل الرسمية" value={<Num value={activeCount} kind="int" />} icon={<CalendarDays className="w-4 h-4" />} tone="blue" context={<span>سنة <Num value={year} kind="int" /></span>} />
            <KpiCard label="إجمالي أيام العطل" value={<Num value={totalDays} kind="int" />} icon={<CalendarRange className="w-4 h-4" />} tone="amber" context="محسوبة من الخادم، تستثني المؤرشف" />
            <KpiCard label="فجوات اعتراف غير محسومة" value={<Num value={warningPairCount} kind="int" tone={warningPairCount ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone={warningPairCount ? 'amber' : 'slate'} context={<span>تُحسم افتراضياً حسب <RefTag>DD-8</RefTag></span>} />
            <KpiCard label="إجمالي الأنماط المتأثرة" value={<Num value={affectedTotal} kind="int" />} icon={<Layers className="w-4 h-4" />} tone="purple" context="عبر أيام العطل الحيّة" />
          </div>

          <Card title="نظرة عامة — التقويم السنوي" refId="BR-22" dense bodyClass="p-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const dim = daysInMonth(year, m)
                return (
                  <div key={m} className="border border-slate-200 rounded p-2 bg-slate-50/40">
                    <div className="text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                      <span className="num text-[10px] font-bold text-slate-700 bg-slate-200 rounded px-1 leading-4">{String(m).padStart(2, '0')}</span>
                      <span>{MONTHS_AR[m - 1]}</span>
                    </div>
                    {/* PRD §6.0(3): day axis stays LTR — day 1 leftmost — even on this RTL page.
                        Seven columns, Sunday first (Jordan's week), so each month reads as a
                        calendar: a weekday header, then day 1 offset into its own weekday column. */}
                    <div dir="ltr" className="grid grid-cols-7 gap-1 w-full">
                      {WEEKDAYS_SHORT.map((label, i) => (
                        <div key={`w${i}`} title={DAYS_AR[i]} className={cn('h-4 flex items-center justify-center text-[9px] font-bold', i === 5 ? 'text-rose-500' : 'text-slate-500')}>
                          {label}
                        </div>
                      ))}
                      {Array.from({ length: new Date(isoDay(year, m, 1) + 'T00:00:00').getDay() }, (_, i) => (
                        <div key={`pad${i}`} className="h-6" />
                      ))}
                      {Array.from({ length: dim }, (_, i) => i + 1).map((d) => {
                        const date = isoDay(year, m, d)
                        const h = holidayByDate.get(date)
                        if (!h) {
                          return (
                            <div key={d} title={fmtDate(date)} className="h-6 flex items-center justify-center rounded text-[9px] num bg-white text-slate-400 border border-slate-100">
                              {d}
                            </div>
                          )
                        }
                        return (
                          <div
                            key={d}
                            tabIndex={0}
                            aria-label={`${h.name_ar} — ${fmtDate(date)}`}
                            data-testid={`ph-day-${date}`}
                            className="group relative h-6 flex items-center justify-center rounded text-[9px] num bg-amber-300 text-amber-900 font-bold ring-1 ring-amber-500 cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                          >
                            {d}
                            {/* Hover/focus tooltip — the native `title` is too slow and never shows on touch. */}
                            <div
                              role="tooltip"
                              dir="rtl"
                              className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100 transition-opacity absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-20 w-max max-w-[220px] rounded bg-slate-800 text-white text-[10px] leading-snug px-2 py-1.5 shadow-lg text-right"
                            >
                              <div className="font-bold text-[11px]">{h.name_ar}</div>
                              <div className="text-slate-300">
                                <span className="num">{fmtDate(date)}</span> · {dayOfWeekAr(date)}
                              </div>
                              {h.block_id && (
                                <div className="text-slate-300">
                                  اليوم <span className="num">{h.day_index}</span> من <span className="num">{h.length_days}</span>
                                </div>
                              )}
                              <div className="text-slate-300">
                                أنماط متأثرة: <span className="num">{h.affected_pattern_count}</span>
                              </div>
                              <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-slate-800" />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>

          <Card
            title="قائمة العطل الرسمية"
            refId="FR-FRI-11"
            dense
            footer={
              <div className="flex items-center justify-between gap-2">
              <RowCount n={filteredTotalRowCount} label="عطلة" />
                <Pager
                  page={page}
                  limit={limit}
                  totalRowCount={filteredTotalRowCount}
                  onPage={setPage}
                />
              </div>
            }
          >
            <DataTable
              cols={listCols}
              rows={rows}
              rowKey={(h) => h.id}
              totals={holidaysQuery.data?.totals}
              totalRowCount={filteredTotalRowCount}
              footer
              countLabel="عطلة"
            />
          </Card>

          {archiveHoliday.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّرت الأرشفة" className="shrink-0">
              {archiveHoliday.error.messageAr || archiveHoliday.error.messageEn}
            </Callout>
          )}

          <Card
            title="مصفوفة الاعتراف بالعطلة لكل عقد تجاري"
            refId="FR-FRI-11"
            dense
            footer={
              <div className="space-y-1 text-[11px] text-slate-500">
                <div>الأثر الداخلي في الرواتب <b>ملزم</b> لكل عميل بغض النظر عن هذا الجدول؛ هذا العمود هو <b>الفوترة</b> فقط.</div>
                <div>الخلية «غير محدد» تعني عدم وجود إجابة من العميل — تُحسم افتراضياً حسب <RefTag>DD-8</RefTag> بأن العطلة <b>معترف</b> بها حتى يُقرَّر غير ذلك تجارياً.</div>
                <RowCount n={activeCount} label="عطلة" />
              </div>
            }
          >
            <DataTable cols={matrixCols} rows={liveRows} rowKey={(h) => h.id} />
          </Card>

          {setRecognition.isError && (
            <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر حفظ الاعتراف" className="shrink-0">
              {setRecognition.error.messageAr || setRecognition.error.messageEn}
            </Callout>
          )}

          <Card title="نسبة الاعتراف الفعلية حسب العقد" refId="BR-22" dense bodyClass="p-3">
            <div className="grid grid-cols-3 md:grid-cols-7 gap-2">
              {contractRates.map(({ contract, client, answered, pct }) => (
                <div key={contract.id} className="border border-slate-200 rounded p-2 text-center bg-white">
                  <div className="text-[10px] font-bold text-slate-700 truncate">{client?.name_ar ?? 'عقد تجاري'}</div>
                  <div className="text-[9px] text-slate-400 truncate mb-1"><Code>{contract.code}</Code></div>
                  <Num value={pct} kind="int" suffix="%" bold className={cn('text-sm', pct === 100 ? 'text-emerald-600' : pct === 0 ? 'text-red-500' : 'text-slate-700')} />
                  <div className="text-[9px] text-slate-400 mt-0.5"><Num value={answered} kind="int" />/<Num value={liveRows.length} kind="int" tone="muted" /> عطلة</div>
                </div>
              ))}
            </div>
          </Card>

          <Callout
            tone="amber"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            title="قاعدة عدم الاحتساب المزدوج — الجمعة داخل بلوك عيد"
            right={<RefTag>BR-6a · FR-FRI-8</RefTag>}
          >
            حادثة الجولدن (أيار <span className="num">2026</span>): وقع يوم الجمعة <span className="num">29</span> داخل بلوك عيد الفطر، فصُرف <b>مرتين</b> — مرة ضمن بدل الأسبوع المقطوع
            (<Num value={48} kind="int" suffix=" ساعة" />) ومرة أخرى ضمن سلوت الوردية <Code>F5</Code> — بإجمالي <Num value={64} kind="int" suffix=" ساعة" bold className="text-amber-900" /> مُضاعَفة
            على <Num value={8} kind="int" suffix=" أشخاص" bold className="text-amber-900" /> (≈ <Num value={'142.740'} kind="money" bold className="text-amber-900" /> د.أ). الحل البنيوي: عندما تقع الجمعة داخل نطاق عطلة رسمية
            تُصرف عبر بدل العطلة فقط وتخرج من عدّاد أيام الأسبوع — فلا يمكن أن تُحتسب مرتين للموظف الشهري (BR-6a). هذا الضمان
            لا يغطي العمالة اليومية أو المقطوعة، حيث يبقى الضامن تفرّد السجل الواحد لكل صنف احتساب (PRD-INV-4).
          </Callout>
        </>
      )}

      {/* ── new calendar ─────────────────────────────────────────────────── */}
      <Modal
        open={newCalendarOpen}
        onClose={() => setNewCalendarOpen(false)}
        title="تقويم سنة جديدة"
        icon={<CalendarPlus className="w-4 h-4" />}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewCalendarOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitNewCalendar} disabled={createCalendar.isPending}>حفظ</Button>
          </>
        }
      >
        {createCalendar.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء التقويم">
            {createCalendar.error.messageAr || createCalendar.error.messageEn}
          </Callout>
        )}
        <Field label="السنة" required>
          <Input type="number" numeric value={newCalendarYear} onChange={(e) => setNewCalendarYear(e.target.value)} />
        </Field>
        <Checkbox
          checked={newCalendarUnconfirmed}
          onChange={(e) => setNewCalendarUnconfirmed(e.target.checked)}
          label="غير مؤكد — لم يحدّد العميل عطل هذه السنة بعد"
        />
      </Modal>

      {/* ── new holiday (block-of-N as N rows) ──────────────────────────────── */}
      <Modal
        open={newHolidayOpen}
        onClose={() => setNewHolidayOpen(false)}
        title="عطلة جديدة"
        icon={<Plus className="w-4 h-4" />}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewHolidayOpen(false)}>إلغاء</Button>
            <Button variant="primary" onClick={submitNewHoliday} disabled={createHoliday.isPending}>حفظ</Button>
          </>
        }
      >
        {createHoliday.isError && (
          <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر إنشاء العطلة">
            {createHoliday.error.messageAr || createHoliday.error.messageEn}
          </Callout>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="التاريخ" required>
            <Input type="date" numeric value={holidayForm.date} onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))} />
          </Field>
          <Field label="عدد الأيام" required hint="أكثر من يوم واحد ينشئ بلوكاً — سطر لكل يوم">
            <Input type="number" numeric min={1} value={holidayForm.days} onChange={(e) => setHolidayForm((f) => ({ ...f, days: e.target.value }))} />
          </Field>
          <Field label="الاسم" required className="col-span-2">
            <Input value={holidayForm.name} onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))} />
          </Field>
        </div>
      </Modal>
    </Page>
  )
}
