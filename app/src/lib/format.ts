/** All formatters emit Western digits, LTR — DS-51. */

export const fmtNum = (n: number, dp = 2) =>
  n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })

/** Hours: 1 decimal place, the T-1 cell convention. */
export const fmtHours = (n: number) => fmtNum(n, 1)

/** JOD amounts: 3 decimals is the customer's corpus convention (TRUNC to 3). */
export const fmtMoney = (n: number, dp = 3) => fmtNum(n, dp)

export const fmtInt = (n: number) => n.toLocaleString('en-US')

/** dd/MM/yyyy — the footer + report convention in the samples. */
export const fmtDate = (d: string | Date) => {
  const dt = typeof d === 'string' ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')) : d
  if (Number.isNaN(dt.getTime())) return String(d)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${p(dt.getDate())}/${p(dt.getMonth() + 1)}/${dt.getFullYear()}`
}

export const fmtDateTime = (d: string | Date) => {
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return String(d)
  const p = (v: number) => String(v).padStart(2, '0')
  return `${fmtDate(dt)} ${p(dt.getHours())}:${p(dt.getMinutes())}`
}

export const MONTHS_AR = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
]

export const DAYS_AR = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت']

/** Weekday letter for a yyyy-MM-dd date, used by every calendar strip. */
export const dayOfWeekAr = (iso: string) => DAYS_AR[new Date(iso + 'T00:00:00').getDay()]

/**
 * `daysInMonth` and `isoDay` moved to `packages/seed-data` in P0-T01 (PD-7) so the
 * dataset package does not depend on `app`. Re-exported here; the public API of
 * this module is unchanged.
 */
export { daysInMonth, isoDay } from '@tajwal/seed-data'
