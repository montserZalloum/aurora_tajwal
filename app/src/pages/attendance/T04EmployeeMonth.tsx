import { useEffect, useMemo, useState } from 'react'
import { UserCheck, CalendarDays, Fingerprint, AlertTriangle, Users2, Search } from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Segmented } from '../../ui/Tabs'
import { Card, Callout } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Field, Stat } from '../../ui/Field'
import { Drawer } from '../../ui/Modal'
import type { ScreenDef } from '../../nav/screens'
import {
  buildGridRows, buildPunches, KIND_TINT, SOURCE_UNDERLINE, type GridRow,
} from '../../data/attendance'
import { siteById, ATT_TYPE_TONE, CURRENT_PERIOD, type AttendanceType, type Tone } from '../../data/core'
import { EMPLOYEES, employeeByJobNo, FEATURED } from '../../data/employees'
import { cn } from '../../lib/utils'
import { fmtHours, fmtDate, dayOfWeekAr, daysInMonth, isoDay, MONTHS_AR } from '../../lib/format'

/**
 * T-4 — شهر الموظف الواحد. One person, all their contracts, side by side —
 * §6.4.1's "a row is a contract" flipped around: here the person is fixed
 * and every contract gets its own calendar strip, plus a combined
 * person-level strip that surfaces the >16h/24h same-day conflict (§5.3.5)
 * a single contract row can never show on its own (§5.4.4).
 */

/**
 * T-4 is `device: 'dual'`. Same screen, two densities: below the breakpoint the
 * calendar strips re-measure to ≥44 px touch targets and a larger figure
 * (DS-54); above it, ERP density. `الكثافة` forces either on a desktop browser.
 */
type Metrics = { dayW: number; labelW: number; cellH: string; cellText: string }
const DESKTOP_METRICS: Metrics = { dayW: 34, labelW: 250, cellH: 'h-8', cellText: 'text-[10px]' }
const TOUCH_METRICS: Metrics = { dayW: 46, labelW: 210, cellH: 'h-11', cellText: 'text-sm' }
const TOUCH_BREAKPOINT = 900
const DENSITY_OPTIONS = [
  { value: 'auto' as const, label: 'تلقائي' },
  { value: 'desktop' as const, label: 'سطح مكتب' },
  { value: 'touch' as const, label: 'لمس' },
]

/** Breakpoint watcher — the dual collapse. Deterministic: no media API ⇒ desktop. */
function useNarrowViewport(maxWidth: number) {
  const query = `(max-width: ${maxWidth}px)`
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const onChange = () => setNarrow(mq.matches)
    onChange()
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [query])
  return narrow
}

const MONTH_OPTIONS = [6, 7, 8] as const

type RowTotals = { actual: number; matloub: number; basic: number; otA: number; otU: number; rest: number; holiday: number }
function rowTotals(row: GridRow): RowTotals {
  return {
    actual: row.actual, matloub: row.matloub, basic: row.basic,
    otA: row.otAuthorised, otU: row.otUnauthorised, rest: row.rest, holiday: row.holiday,
  }
}
function sumTotals(rows: GridRow[]): RowTotals {
  return rows.reduce<RowTotals>((acc, r) => ({
    actual: acc.actual + r.actual, matloub: acc.matloub + r.matloub, basic: acc.basic + r.basic,
    otA: acc.otA + r.otAuthorised, otU: acc.otU + r.otUnauthorised, rest: acc.rest + r.rest, holiday: acc.holiday + r.holiday,
  }), { actual: 0, matloub: 0, basic: 0, otA: 0, otU: 0, rest: 0, holiday: 0 })
}

function TotalsLine({ t }: { t: RowTotals }) {
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-slate-500">
      <span>فعلي <span className="num font-bold text-slate-700">{fmtHours(t.actual)}</span></span>
      <span>مطلوب <span className="num font-bold text-slate-700">{fmtHours(t.matloub)}</span></span>
      <span>أساسي <span className="num font-bold text-slate-700">{fmtHours(t.basic)}</span></span>
      <span>إض <span className={cn('num font-bold', t.otU > 0 ? 'text-amber-700' : 'text-slate-700')}>{fmtHours(t.otA)}/{fmtHours(t.otU)}</span></span>
      <span>راحة <span className="num font-bold text-slate-700">{fmtHours(t.rest)}</span></span>
      <span>عطلة <span className="num font-bold text-slate-700">{fmtHours(t.holiday)}</span></span>
    </div>
  )
}

const PUNCH_STATE_TONE: Record<string, Tone> = { 'مقترن': 'emerald', 'يتيم': 'red', 'مكرّر': 'amber', 'مُصلح': 'blue' }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const year = CURRENT_PERIOD.year
  const [jobNoInput, setJobNoInput] = useState(FEATURED.jobNo)
  const [month, setMonth] = useState<number>(CURRENT_PERIOD.month)
  const [drawerDay, setDrawerDay] = useState<number | null>(null)
  const [density, setDensity] = useState<'auto' | 'desktop' | 'touch'>('auto')

  const narrow = useNarrowViewport(TOUCH_BREAKPOINT)
  const isTouch = density === 'auto' ? narrow : density === 'touch'
  const m = isTouch ? TOUCH_METRICS : DESKTOP_METRICS

  const employee = employeeByJobNo(jobNoInput)
  const dim = useMemo(() => daysInMonth(year, month), [year, month])
  const daysArr = useMemo(() => Array.from({ length: dim }, (_, i) => i + 1), [dim])

  const rows = useMemo(() => {
    if (!employee) return []
    return buildGridRows(employee.siteId, null, year, month).filter((r) => r.jobNo === employee.jobNo)
  }, [employee, year, month])

  const multiContract = rows.length > 1
  const personTotals = useMemo(() => sumTotals(rows), [rows])

  const combinedDays = useMemo(() => {
    const out: { hours: number; claimants: number }[] = []
    for (let d = 1; d <= dim; d++) {
      let hours = 0, claimants = 0
      for (const r of rows) {
        const h = r.days[d - 1].hours
        if (h !== null) { hours += h; if (h > 0) claimants++ }
      }
      out.push({ hours: +hours.toFixed(1), claimants })
    }
    return out
  }, [rows, dim])

  const conflictDays16 = combinedDays.reduce<number[]>((acc, c, i) => { if (c.hours > 16 && c.hours <= 24) acc.push(i + 1); return acc }, [])
  const conflictDays24 = combinedDays.reduce<number[]>((acc, c, i) => { if (c.hours > 24) acc.push(i + 1); return acc }, [])

  const sortedEmployees = useMemo(() => [...EMPLOYEES].sort((a, b) => Number(a.jobNo) - Number(b.jobNo)), [])

  const drawerDate = drawerDay !== null ? isoDay(year, month, drawerDay) : null
  const punches = employee && drawerDate ? buildPunches(employee.jobNo, drawerDate) : []

  return (
    <Page
      screen={screen}
      icon={<UserCheck className="w-4 h-4" />}
      scroll
      toolbar={
        <>
          <Control label="رقم وظيفي">
            <div className="flex items-center gap-1">
              <Search className="w-3 h-3 text-slate-400" />
              <input
                value={jobNoInput}
                onChange={(e) => setJobNoInput(e.target.value.replace(/\D/g, ''))}
                className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0 w-20"
                placeholder="80000"
              />
            </div>
          </Control>
          <Control label="الموظف">
            <ControlSelect value={jobNoInput} onChange={(e) => setJobNoInput(e.target.value)}>
              {sortedEmployees.map((e) => (
                <option key={e.jobNo} value={e.jobNo}>{e.jobNo} — {e.name}{e.contracts.length > 1 ? ' (عقدان)' : ''}</option>
              ))}
            </ControlSelect>
          </Control>
          <Control label="الشهر">
            <ControlSelect value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTH_OPTIONS.map((mo) => <option key={mo} value={mo}>{MONTHS_AR[mo - 1]} {year}</option>)}
            </ControlSelect>
          </Control>
          <Control label="الكثافة">
            <Segmented touch={isTouch} value={density} onChange={setDensity} options={DENSITY_OPTIONS} />
          </Control>
        </>
      }
    >
      {!employee ? (
        <EmptyState
          icon={<Search className="w-5 h-5" />}
          title="لا يوجد موظف بهذا الرقم الوظيفي"
          hint="جرّب رقماً من قائمة «الموظف» في الأعلى — مثال 80000"
        />
      ) : (
        <>
          <Card title="بيانات الموظف" icon={<UserCheck className="w-3.5 h-3.5" />} refId="§5.4.4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 font-bold text-sm shrink-0">
                  {employee.name.slice(0, 1)}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-800">{employee.name}</span>
                    <Code className="text-[11px] text-slate-400">#{employee.jobNo}</Code>
                    {employee.tags.map((t) => <Badge key={t} tone="slate">{t}</Badge>)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{employee.jobTitle} · {siteById(employee.siteId).name} · {employee.department}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-4">
                <Stat label="عدد العقود هذا الشهر" value={<span className="num">{rows.length}</span>} />
                <Stat label="تاريخ التعيين" value={<span className="num">{fmtDate(employee.hireDate)}</span>} />
                <Stat label="رصيد الإجازات" value={<Num kind="hours" value={employee.leaveBalance} suffix=" يوم" />} />
                <Stat label="رصيد السلف" value={<Num kind="money" value={employee.advanceBalance} />} />
              </div>
            </div>
          </Card>

          {multiContract && (conflictDays16.length > 0 || conflictDays24.length > 0) && (
            <Callout
              tone={conflictDays24.length > 0 ? 'red' : 'amber'}
              title="تعارض ساعات بنفس اليوم عبر عقود متزامنة"
              icon={<AlertTriangle className="w-3.5 h-3.5" />}
              right={<RefBadge />}
            >
              هذا الشخص لديه {rows.length} عقود نشطة هذا الشهر.
              {conflictDays24.length > 0 && <> تجاوزت {conflictDays24.length} يوماً سقف 24 ساعة (أيام: <span className="num">{conflictDays24.join(', ')}</span>).</>}
              {' '}{conflictDays16.length > 0 && <>تجاوزت {conflictDays16.length} يوماً سقف 16 ساعة (أيام: <span className="num">{conflictDays16.join(', ')}</span>).</>}
              {' '}لا يظهر هذا التعارض على مستوى عقد واحد — فقط على الصف الشخصي المجمَّع (§5.3.5).
            </Callout>
          )}

          <Card
            title="الشرائط الشهرية — عقد بعقد + الإجمالي الشخصي"
            icon={<CalendarDays className="w-3.5 h-3.5" />}
            refId="§6.4.1 (T-4) · §5.4.4"
            dense
            className="flex-1 min-h-0 flex flex-col"
            bodyClass="flex-1 min-h-0 flex flex-col"
          >
            <div dir="ltr" className="flex-1 min-h-0 overflow-auto">
              {/* day header */}
              <div dir="ltr" className="flex w-full min-w-max sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <div className="flex flex-1 min-w-0">
                  {daysArr.map((day) => {
                    const date = isoDay(year, month, day)
                    return (
                      <div key={day} style={{ flex: `1 0 ${m.dayW}px` }} className="shrink-0 flex flex-col items-center justify-center py-1 border-l border-slate-200">
                        <span className={cn('num font-bold text-slate-700', isTouch ? 'text-xs' : 'text-[10px]')}>{day}</span>
                        <span className={cn('text-slate-400', isTouch ? 'text-[9px]' : 'text-[7px]')}>{dayOfWeekAr(date)}</span>
                      </div>
                    )
                  })}
                </div>
                <div className="sticky right-0 z-30 shrink-0 bg-slate-50 border-r border-slate-200 flex items-center px-2" style={{ width: m.labelW }}>
                  <span className="text-[10px] font-bold text-slate-600">العقد / الإجمالي</span>
                </div>
              </div>

              {/* per-contract strips */}
              {rows.map((row) => {
                const site = siteById(row.siteId)
                return (
                  <div key={row.contractId} dir="ltr" className="flex w-full min-w-max border-b border-slate-100">
                    <div className="flex flex-1 min-w-0">
                      {daysArr.map((day) => {
                        const cell = row.days[day - 1]
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => setDrawerDay(day)}
                            title={`${row.jobTitle} — يوم ${day}: ${cell.kind}${cell.hours === null ? ' (بلا سجل)' : ` — ${fmtHours(cell.hours)}س`}`}
                            style={{ flex: `1 0 ${m.dayW}px` }}
                            className={cn(
                              'relative shrink-0 flex items-center justify-center border-b border-l border-slate-100 outline-none cursor-pointer',
                              m.cellH, 'hover:ring-1 hover:ring-inset hover:ring-blue-300',
                              KIND_TINT[cell.kind], SOURCE_UNDERLINE[cell.source],
                            )}
                          >
                            {cell.adjusted && (
                              <span className="absolute top-0 right-0 w-0 h-0 border-t-[6px] border-l-[6px] border-t-amber-600 border-l-transparent" />
                            )}
                            {cell.hours !== null && (
                              <span className={cn('num font-bold', m.cellText, cell.hours === 0 ? 'text-slate-400' : 'text-slate-800')}>{fmtHours(cell.hours)}</span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    <div className="sticky right-0 z-10 shrink-0 bg-white border-r border-slate-200 px-2 py-1.5 flex flex-col justify-center gap-1 overflow-hidden" style={{ width: m.labelW }}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', SITE_DOT[site.tone])} title={site.name} />
                        <span className="text-[11px] font-bold text-slate-700 truncate">{row.jobTitle}</span>
                        <Badge tone={ATT_TYPE_TONE[row.attendanceType as AttendanceType]} className="shrink-0">{row.attendanceType}</Badge>
                      </div>
                      <div className="text-[9px] text-slate-400 truncate">{site.name} · {row.department} · <Code>{row.contractId}</Code></div>
                      <TotalsLine t={rowTotals(row)} />
                    </div>
                  </div>
                )
              })}

              {/* combined person-level strip */}
              <div dir="ltr" className="flex w-full min-w-max border-y-2 border-slate-300 bg-slate-50">
                <div className="flex flex-1 min-w-0">
                  {daysArr.map((day) => {
                    const c = combinedDays[day - 1]
                    const critical = c.hours > 24
                    const warn = !critical && c.hours > 16
                    const conflict = multiContract && c.claimants >= 2
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => setDrawerDay(day)}
                        title={`الإجمالي الشخصي — يوم ${day}: ${fmtHours(c.hours)}س${conflict ? ' — عقدان يطالبان بنفس اليوم' : ''}`}
                        style={{ flex: `1 0 ${m.dayW}px` }}
                        className={cn(
                          'relative shrink-0 flex items-center justify-center border-b border-l border-slate-200 outline-none cursor-pointer hover:ring-1 hover:ring-inset hover:ring-blue-400',
                          isTouch ? 'h-12' : 'h-9',
                          critical ? 'bg-red-100' : warn ? 'bg-amber-100' : conflict ? 'bg-blue-100' : 'bg-slate-100',
                        )}
                      >
                        {conflict && <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-purple-600" title="أكثر من عقد له سجل هذا اليوم" />}
                        <span className={cn('num font-bold', m.cellText, critical ? 'text-red-700' : warn ? 'text-amber-700' : 'text-slate-700')}>
                          {c.claimants > 0 ? fmtHours(c.hours) : ''}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <div className="sticky right-0 z-10 shrink-0 bg-slate-50 border-r border-slate-300 px-2 py-1.5 flex flex-col justify-center gap-1 overflow-hidden" style={{ width: m.labelW }}>
                  <div className="flex items-center gap-1.5">
                    <Users2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                    <span className="text-[11px] font-bold text-slate-800">الإجمالي الشخصي</span>
                    {(conflictDays16.length > 0 || conflictDays24.length > 0) && <Badge tone={conflictDays24.length > 0 ? 'red' : 'amber'} dot>تعارض</Badge>}
                  </div>
                  <div className="text-[9px] text-slate-400">كل العقود ({rows.length}) — §5.3.5</div>
                  <TotalsLine t={personTotals} />
                </div>
              </div>
            </div>
          </Card>
        </>
      )}

      <Drawer
        open={drawerDay !== null}
        onClose={() => setDrawerDay(null)}
        title={drawerDate ? `تفاصيل اليوم — ${fmtDate(drawerDate)} (${dayOfWeekAr(drawerDate)})` : ''}
        icon={<CalendarDays className="w-4 h-4" />}
      >
        {drawerDay !== null && employee && (
          <>
            <Card title="بصمات الجهاز" icon={<Fingerprint className="w-3.5 h-3.5" />} dense bodyClass="p-0" refId="T-6">
              {punches.length === 0 ? (
                <div className="py-6 text-center text-[11px] text-slate-400">لا توجد بصمات مسجَّلة هذا اليوم</div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {punches.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                      <span className="num font-bold text-slate-700">{p.ts.slice(11, 16)}</span>
                      <Badge tone={p.direction === 'دخول' ? 'emerald' : p.direction === 'خروج' ? 'slate' : 'amber'}>{p.direction}</Badge>
                      <span className="text-slate-400 text-[10px] num flex-1 truncate">{p.device}</span>
                      <Badge tone={PUNCH_STATE_TONE[p.state] ?? 'slate'}>{p.state}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="التصنيف والتعديل لكل عقد" dense bodyClass="p-2.5 space-y-2">
              {rows.map((r) => {
                const cell = r.days[drawerDay - 1]
                return (
                  <div key={r.contractId} className="border border-slate-200 rounded p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-slate-800">{r.jobTitle} <Code className="text-slate-400">{r.contractId}</Code></span>
                      <Badge tone={ATT_TYPE_TONE[r.attendanceType as AttendanceType]}>{r.attendanceType}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <Field label="التصنيف"><span className={cn('inline-block px-1.5 py-0.5 rounded text-[10px] font-bold', KIND_TINT[cell.kind] || 'bg-slate-100')}>{cell.kind}</span></Field>
                      <Field label="الساعات">{cell.hours === null ? <span className="text-[10px] text-slate-400">بلا سجل (blank)</span> : <Num kind="hours" value={cell.hours} bold />}</Field>
                      <Field label="المصدر"><span className={cn('text-[10px] font-semibold text-slate-700 px-1', SOURCE_UNDERLINE[cell.source])}>{cell.source}</span></Field>
                      {cell.locked && <Field label="الحالة"><Badge tone="slate">مقفل</Badge></Field>}
                    </div>
                    {cell.adjusted && (
                      <Callout tone="amber" title="تعديل يدوي مطبَّق">{cell.note ?? 'لا توجد ملاحظة مرفقة بهذا التعديل'}</Callout>
                    )}
                    {cell.crossesMidnight && (
                      <div className="text-[10px] text-indigo-700 flex items-center gap-1">وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة على يوم الدخول (BR-5)</div>
                    )}
                  </div>
                )
              })}
              {multiContract && (
                <div className="pt-1 text-[10px] text-slate-500 flex items-center justify-between border-t border-slate-100">
                  <span>مجموع اليوم عبر كل العقود</span>
                  <Num kind="hours" value={combinedDays[drawerDay - 1].hours} tone={combinedDays[drawerDay - 1].hours > 24 ? 'bad' : combinedDays[drawerDay - 1].hours > 16 ? 'total' : 'plain'} bold />
                </div>
              )}
            </Card>
          </>
        )}
      </Drawer>
    </Page>
  )
}

const SITE_DOT: Record<Tone, string> = {
  blue: 'bg-blue-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', purple: 'bg-purple-500',
  red: 'bg-red-500', cyan: 'bg-cyan-500', orange: 'bg-orange-500', slate: 'bg-slate-500', pink: 'bg-pink-500',
}

function RefBadge() {
  return <Badge tone="slate" mono>§5.3.5</Badge>
}
