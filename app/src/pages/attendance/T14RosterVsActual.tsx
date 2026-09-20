import { useMemo, useState } from 'react'
import { GitCompare, AlertTriangle, Building2, UserCheck, Search } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Segmented } from '../../ui/Tabs'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Checkbox } from '../../ui/Field'
import { RowCount } from '../../ui/DataTable'
import type { ScreenDef } from '../../nav/screens'
import {
  Hours,
  type RosterVsActualDay,
  type RosterVsActualRow,
  type SecondsObject,
} from '@tajwal/contracts'
import { useRosterVsActual } from '../../api/attendance'
import { useDepartments, useSites } from '../../api/org'
import { usePersons } from '../../api/identity'
import { usePatternNames } from '../../api/name-resolvers'
import { SEED_PERIOD } from '@tajwal/seed-data'
import { cn } from '../../lib/utils'
import { dayOfWeekAr } from '../../lib/format'
import { KIND_TINT } from './cell-styles'

/**
 * T-14 — الروستر مقابل الفعلي (spec §2.17's second half). WIRED at creation
 * (P3-T17, PD-144 — the registry row and this component land in the same
 * commit): `GET /api/attendance/roster-vs-actual` (`useRosterVsActual`,
 * `rosterVsActualQuerySchema`, grid.ts:821-921). Exactly one of
 * `department` / `person` is ever sent — the schema's superRefine refuses both
 * and neither, and the hook is `enabled` only when exactly one id is named.
 *
 * A COMPARISON VIEW, NOT AN ENTRY GRID: two facing rows per contract — what the
 * roster said each day, what actually happened — plus a thin deviation row.
 * The day axis is the page's ONE `dir="ltr"` element (PRD §6.0(3)). Actual
 * hours render verbatim or EMPTY when null (INV-7 — a no-record is not a
 * recorded zero); every total comes from the payload's `totals` /
 * `column_totals`, never a re-sum (INV-9).
 */

const DAY_W = 30
const LABEL_W = 64
const TOTAL_W = 76
const NAME_W = 220

/** Signed deviation through the contracts' own decimal walk — never a float (INV-5). */
function deviationDisplay(s: SecondsObject): string {
  return s.seconds > 0 ? `+${hoursDisplay(s)}` : hoursDisplay(s)
}

/** One fixed decimal place on the contracts' Decimal (exact, not a float `toFixed`), so a
 *  whole-hour deviation reads «+1.0» beside the payload's own «8.0» strings. */
function hoursDisplay(s: SecondsObject): string {
  return Hours.fromSeconds(s.seconds).toDecimalHours().toDecimalPlaces(1).toFixed(1)
}

/** A malformed `hours` string must not throw at RENDER and blank the whole grid (T-1's rule). */
function isZeroHours(hours: string): boolean {
  try {
    return Hours.fromDecimalHours(hours).isZero()
  } catch {
    return false
  }
}

function DayCells({ row, line }: { row: RosterVsActualRow; line: 'roster' | 'actual' | 'deviation' }) {
  return (
    <>
      {row.days.map((day: RosterVsActualDay) => {
        if (line === 'roster') {
          return (
            <div
              key={day.day} style={{ width: DAY_W }} title={`يوم ${day.day} — الروستر — ${row.name_ar}`}
              className="shrink-0 h-8 flex items-center justify-center border-b border-l border-slate-100"
            >
              <span className={cn('num text-[10px]', isZeroHours(day.roster_hours) ? 'text-slate-400' : 'font-bold text-slate-800')}>{day.roster_hours}</span>
            </div>
          )
        }
        if (line === 'actual') {
          return (
            <div
              key={day.day} style={{ width: DAY_W }}
              title={`يوم ${day.day} — الفعلي — ${row.name_ar}${day.deviation_flagged ? ' — انحراف' : ''}`}
              className={cn(
                'shrink-0 h-8 flex items-center justify-center border-b border-l border-slate-100',
                KIND_TINT[day.kind],
                day.deviation_flagged && 'bg-red-100 ring-1 ring-inset ring-red-400',
              )}
            >
              {/* INV-7 — a no-record cell renders nothing at all; a recorded zero renders its own string. */}
              {day.actual_hours !== null && (
                <span className={cn('num text-[10px] font-bold', day.deviation_flagged ? 'text-red-700' : isZeroHours(day.actual_hours) ? 'text-slate-400' : 'text-slate-800')}>{day.actual_hours}</span>
              )}
            </div>
          )
        }
        return (
          <div
            key={day.day} style={{ width: DAY_W }} title={`يوم ${day.day} — الانحراف — ${row.name_ar}`}
            className="shrink-0 h-5 flex items-center justify-center border-l border-slate-100"
          >
            {day.deviation !== null && (
              <span className={cn('num text-[9px]', day.deviation.seconds < 0 ? 'text-red-500' : 'text-slate-500')}>{deviationDisplay(day.deviation)}</span>
            )}
          </div>
        )
      })}
    </>
  )
}

/** One contract block: the «الروستر» and «الفعلي» facing rows plus the thin «الانحراف» row. */
function ContractBlock({ row, period, patternNameByCode }: { row: RosterVsActualRow; period: string; patternNameByCode: ReadonlyMap<string, string> }) {
  const patternName = row.pattern_name_ar ?? (row.pattern_code ? patternNameByCode.get(row.pattern_code) : undefined)
  return (
    <div className="flex border-b-2 border-slate-300 bg-white">
      <div className="shrink-0 flex border-l border-slate-200">
        <div style={{ width: LABEL_W }} className="shrink-0 flex flex-col text-[9px] font-bold text-slate-500">
          <div className="h-8 flex items-center justify-center border-b border-slate-100">الروستر</div>
          <div className="h-8 flex items-center justify-center border-b border-slate-100">الفعلي</div>
          <div className="h-5 flex items-center justify-center text-slate-400">الانحراف</div>
        </div>
        <div style={{ width: TOTAL_W }} className="shrink-0 flex flex-col border-l border-slate-200 bg-slate-50">
          <div className="h-8 flex items-center justify-center border-b border-slate-100"><span className="num text-[10px] font-bold text-slate-700">{row.totals.roster_hours}</span></div>
          <div className="h-8 flex items-center justify-center border-b border-slate-100"><span className="num text-[10px] font-bold text-slate-700">{row.totals.actual_hours}</span></div>
          <div className="h-5 flex items-center justify-center"><span className={cn('num text-[9px] font-bold', row.totals.deviation.seconds < 0 ? 'text-red-500' : 'text-slate-600')}>{deviationDisplay(row.totals.deviation)}</span></div>
        </div>
      </div>
      <div className="flex flex-col min-w-0">
        <div className="flex"><DayCells row={row} line="roster" /></div>
        <div className="flex"><DayCells row={row} line="actual" /></div>
        <div className="flex"><DayCells row={row} line="deviation" /></div>
      </div>
      <div className="sticky right-0 z-10 shrink-0 bg-white border-r border-slate-200 px-2 py-1 flex flex-col justify-center gap-0.5 overflow-hidden" style={{ width: NAME_W }}>
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-bold text-slate-800 truncate">{row.name_ar}</span>
          <Code className="text-[10px] text-slate-500 shrink-0">{row.job_no}</Code>
        </div>
        <div className="text-[9px] text-slate-400 truncate">
          <span>{row.department_name_ar ?? '—'} · {period}</span>
          {row.pattern_code && <> · <span>{patternName ?? 'غير معروف'}</span> <Code>{row.pattern_code}</Code></>}
        </div>
        <div className="flex items-center gap-2 text-[9px] text-slate-500">
          <Badge tone="slate">{row.attendance_type}</Badge>
          <span>أيام منحرفة في العقد <Num value={row.totals.flagged_days} kind="int" tone={row.totals.flagged_days ? 'bad' : 'muted'} /></span>
        </div>
      </div>
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [level, setLevel] = useState<'department' | 'employee'>('department')
  const [period, setPeriod] = useState(`${SEED_PERIOD.year}-${String(SEED_PERIOD.month).padStart(2, '0')}`)
  const [siteId, setSiteId] = useState<string | undefined>(undefined)
  const [departmentId, setDepartmentId] = useState<string | undefined>(undefined)
  const [personSearch, setPersonSearch] = useState('')
  const [personId, setPersonId] = useState<string | undefined>(undefined)
  const [deviationsOnly, setDeviationsOnly] = useState(false)

  const sitesQuery = useSites()
  const departmentsQuery = useDepartments(siteId)
  const personsQuery = usePersons({ q: personSearch || undefined }, { enabled: level === 'employee' })

  // rosterVsActualQuerySchema's superRefine: EXACTLY ONE of department / person.
  const comparisonQuery = useRosterVsActual({
    period,
    department: level === 'department' ? departmentId : undefined,
    person: level === 'employee' ? personId : undefined,
    deviationsOnly,
  })
  const data = comparisonQuery.data ?? null
  const patternCodes = useMemo(
    () => Array.from(new Set((data?.rows ?? []).flatMap((row) => row.pattern_code && !row.pattern_name_ar ? [row.pattern_code] : []))),
    [data?.rows],
  )
  const patternNames = usePatternNames(patternCodes)

  const departmentName =
    (departmentsQuery.data?.rows ?? []).find((d) => d.id === departmentId)?.name_ar
    ?? data?.rows[0]?.department_name_ar
    ?? null
  const personName =
    (personsQuery.data?.rows ?? []).find((p) => p.id === personId)?.name_ar
    ?? data?.rows[0]?.name_ar
    ?? null

  const caption = data
    ? data.level === 'department'
      ? `مستوى القسم${departmentName ? ` — ${departmentName}` : ''}`
      : `مستوى الموظف${personName ? ` — ${personName}` : ''}`
    : null

  return (
    <Page
      screen={screen}
      icon={<GitCompare className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="المستوى">
            <Segmented
              value={level}
              onChange={setLevel}
              options={[
                { value: 'department' as const, label: 'مستوى القسم', icon: <Building2 className="w-3 h-3" /> },
                { value: 'employee' as const, label: 'مستوى الموظف', icon: <UserCheck className="w-3 h-3" /> },
              ]}
            />
          </Control>
          <Control label="الشهر">
            <input
              type="month"
              value={period}
              onChange={(e) => { if (e.target.value) setPeriod(e.target.value) }}
              className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0"
            />
          </Control>
          {level === 'department' ? (
            <>
              <Control label="الموقع">
                <ControlSelect value={siteId ?? ''} onChange={(e) => { setSiteId(e.target.value || undefined); setDepartmentId(undefined) }}>
                  <option value="">الكل</option>
                  {(sitesQuery.data?.rows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
                </ControlSelect>
              </Control>
              <Control label="القسم">
                <ControlSelect value={departmentId ?? ''} disabled={!siteId} onChange={(e) => setDepartmentId(e.target.value || undefined)}>
                  <option value="">اختر القسم</option>
                  {(departmentsQuery.data?.rows ?? []).map((d) => <option key={d.id} value={d.id}>{d.name_ar}</option>)}
                </ControlSelect>
              </Control>
            </>
          ) : (
            <>
              <Control label="بحث">
                <div className="flex items-center gap-1">
                  <Search className="w-3 h-3 text-slate-400" />
                  <input
                    value={personSearch}
                    onChange={(e) => setPersonSearch(e.target.value)}
                    className="text-xs bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 w-28"
                    placeholder="اسم أو رقم وظيفي"
                  />
                </div>
              </Control>
              <Control label="الموظف">
                <ControlSelect value={personId ?? ''} onChange={(e) => setPersonId(e.target.value || undefined)}>
                  <option value="">اختر الموظف</option>
                  {(personsQuery.data?.rows ?? []).map((p) => (
                    <option key={p.id} value={p.id}>{p.name_ar} — {p.master_job_number ?? '—'}</option>
                  ))}
                </ControlSelect>
              </Control>
            </>
          )}
          <Checkbox label="الانحرافات فقط" checked={deviationsOnly} onChange={(e) => setDeviationsOnly(e.target.checked)} />
        </>
      }
    >
      {data && (
        <div className="shrink-0 grid grid-cols-4 gap-3">
          <KpiCard label="أيام منحرفة" value={<Num value={data.totals.flagged_days} kind="int" tone={data.totals.flagged_days ? 'bad' : 'good'} />} icon={<AlertTriangle className="w-4 h-4" />} tone="red" />
          <KpiCard label="ساعات الروستر" value={<Num value={data.totals.roster_hours} />} icon={<GitCompare className="w-4 h-4" />} tone="blue" />
          <KpiCard label="الفعلي" value={<Num value={data.totals.actual_hours} />} icon={<GitCompare className="w-4 h-4" />} tone="purple" />
          <KpiCard
            label="الانحراف" tone="amber" icon={<GitCompare className="w-4 h-4" />}
            value={<span className={cn('num font-bold', data.totals.deviation.seconds < 0 ? 'text-red-500' : 'text-slate-700')}>{deviationDisplay(data.totals.deviation)}</span>}
          />
        </div>
      )}

      <Card
        title="المقارنة اليومية — الروستر × الفعلي" icon={<GitCompare className="w-3.5 h-3.5" />} refId="§2.17 · INV-7" dense
        className="flex-1 min-h-0 flex flex-col" bodyClass="flex-1 min-h-0 flex flex-col"
      >
        {(level === 'department' ? !departmentId : !personId) ? (
          <EmptyState
            icon={<GitCompare className="w-4 h-4" />}
            title="اختر قسماً أو موظفاً"
            hint="لا يُرسَل أي طلب قبل اختيار قسم (على مستوى القسم) أو موظف (على مستوى الموظف) — الخادم يقبل أحدهما فقط في كل طلب."
          />
        ) : comparisonQuery.isPending ? (
          <div className="p-2 space-y-1.5 animate-pulse">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-9 bg-slate-100 rounded" />)}
          </div>
        ) : comparisonQuery.isError ? (
          <Callout tone="red" title="تعذّر تحميل الروستر مقابل الفعلي" icon={<AlertTriangle className="w-3.5 h-3.5" />} className="m-3">
            {comparisonQuery.error.messageAr || comparisonQuery.error.messageEn || 'تعذّر الاتصال بالخادم'}
            {comparisonQuery.error.traceId && <span className="block num text-[10px] mt-1 opacity-70">trace: {comparisonQuery.error.traceId}</span>}
          </Callout>
        ) : data && data.rows.length === 0 ? (
          <EmptyState title="لا توجد عقود" hint="لا عقود مطابقة في هذا النطاق لهذا الشهر — ولا حتى مع إيقاف «الانحرافات فقط» بالضرورة." />
        ) : data ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="shrink-0 px-2 py-1 text-[11px] text-slate-500 flex items-center gap-3 flex-wrap">
              <span className="font-bold text-slate-700">{caption}</span>
              <span>الفترة <Code>{data.period}</Code></span>
              <span>حد التسامح المطبَّق ± <Num value={hoursDisplay(data.tolerance)} /> س</span>
            </div>
            {/* The page's ONE dir="ltr" element — the day axis (PRD §6.0(3)). */}
            <div dir="ltr" className="flex-1 min-h-0 overflow-auto">
              <div className="min-w-max">
                {/* day-axis header */}
                <div className="flex sticky top-0 z-30 bg-slate-50 border-b border-slate-200">
                  <div className="shrink-0 flex border-l border-slate-200 bg-slate-50">
                    <div style={{ width: LABEL_W }} className="flex items-center justify-center py-1 text-[9px] font-bold text-slate-500">اليوم</div>
                    <div style={{ width: TOTAL_W }} className="flex items-center justify-center py-1 text-[9px] font-bold text-slate-500 border-l border-slate-200">الإجمالي</div>
                  </div>
                  <div className="flex">
                    {data.column_totals.map((ct) => (
                      <div key={ct.day} style={{ width: DAY_W }} className="shrink-0 flex flex-col items-center justify-center py-1 border-l border-slate-200">
                        <span className="num font-bold text-slate-700 text-[10px]">{ct.day}</span>
                        <span className="text-[7px] text-slate-400">{dayOfWeekAr(ct.date)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="sticky right-0 z-20 shrink-0 bg-slate-50 border-r border-slate-200 flex items-center px-2" style={{ width: NAME_W }}>
                    <span className="text-[10px] font-bold text-slate-600">العقد — صفّان متقابلان لكل عقد</span>
                  </div>
                </div>

                {/* one block per contract */}
              {data.rows.map((row) => <ContractBlock key={row.employment_contract_id} row={row} period={period} patternNameByCode={patternNames.byId} />)}

                {/* footer — the payload's own column totals + grand totals (INV-9) */}
                <div className="flex border-t-2 border-slate-300 bg-slate-100">
                  <div className="shrink-0 flex border-l border-slate-200">
                    <div style={{ width: LABEL_W }} className="shrink-0 flex flex-col text-[9px] font-bold text-slate-500">
                      <div className="h-7 flex items-center justify-center border-b border-slate-200">الروستر</div>
                      <div className="h-7 flex items-center justify-center border-b border-slate-200">الفعلي</div>
                      <div className="h-6 flex items-center justify-center">الحضور</div>
                    </div>
                    <div style={{ width: TOTAL_W }} className="shrink-0 flex flex-col border-l border-slate-200">
                      <div className="h-7 flex items-center justify-center border-b border-slate-200"><span className="num text-[10px] font-bold text-blue-700">{data.totals.roster_hours}</span></div>
                      <div className="h-7 flex items-center justify-center border-b border-slate-200"><span className="num text-[10px] font-bold text-blue-700">{data.totals.actual_hours}</span></div>
                      <div className="h-6 flex items-center justify-center"><span className={cn('num text-[9px] font-bold', data.totals.deviation.seconds < 0 ? 'text-red-500' : 'text-blue-700')}>{deviationDisplay(data.totals.deviation)}</span></div>
                    </div>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex">
                      {data.column_totals.map((ct) => (
                        <div key={ct.day} style={{ width: DAY_W }} className="shrink-0 h-7 flex items-center justify-center border-b border-l border-slate-200">
                          <span className="num text-[10px] font-bold text-blue-700">{ct.roster_hours}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex">
                      {data.column_totals.map((ct) => (
                        <div key={ct.day} style={{ width: DAY_W }} className="shrink-0 h-7 flex items-center justify-center border-b border-l border-slate-200">
                          <span className="num text-[10px] font-bold text-blue-700">{ct.actual_hours}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex">
                      {data.column_totals.map((ct) => (
                        <div key={ct.day} style={{ width: DAY_W }} className="shrink-0 h-6 flex items-center justify-center border-l border-slate-200" title={`عدد الحاضرين يوم ${ct.day}`}>
                          <span className="text-[9px] text-slate-500">ح <Num value={ct.headcount} kind="int" /></span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="sticky right-0 z-20 shrink-0 bg-slate-100 border-r border-slate-300 px-2 flex flex-col justify-center gap-0.5 overflow-hidden" style={{ width: NAME_W }}>
                    <RowCount n={data.total_row_count} label="عقد" />
                    <span className="text-[8px] text-slate-400 leading-tight">الإجماليات من الخادم عبر كامل النطاق (INV-9)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </Card>
    </Page>
  )
}
