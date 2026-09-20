import { toBusinessDate, toBusinessDateTimeLocal } from './business-date'

/** All formatters emit Western digits, LTR — DS-51. */

export const fmtNum = (n: number, dp = 2) =>
  n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })

/** Hours: 1 decimal place, the T-1 cell convention. */
export const fmtHours = (n: number) => fmtNum(n, 1)

/** JOD amounts: 3 decimals is the customer's corpus convention (TRUNC to 3). */
export const fmtMoney = (n: number, dp = 3) => fmtNum(n, dp)

/**
 * An amount the API sent, formatted WITHOUT ever becoming a number.
 *
 * The server sends exact decimal strings — "576.9230" — and INV-5 does not stop at
 * the network boundary: `Number("576.9230")` on the client is the same float hazard
 * as it is on the server, and it is worse here because nobody is looking. So the
 * grouping is done on the integer part as a STRING and the fraction is passed
 * through exactly as it arrived, at whatever scale the server declared.
 */
export const fmtMoneyString = (value: string) => {
  const negative = value.startsWith('-')
  const digits = negative ? value.slice(1) : value
  const dot = digits.indexOf('.')
  const whole = dot === -1 ? digits : digits.slice(0, dot)
  const fraction = dot === -1 ? '' : digits.slice(dot + 1)
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`
}

export const fmtInt = (n: number) => n.toLocaleString('en-US')

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const formatDateOnly = (value: string) => {
  const match = DATE_ONLY_RE.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  const maximumDay = daysInMonth[month - 1]
  if (maximumDay === undefined || day < 1 || day > maximumDay) return null

  return `${match[3]}/${match[2]}/${match[1]}`
}

const formatBusinessDate = (yyyyMMdd: string) => {
  const [year, month, day] = yyyyMMdd.split('-')
  return `${day}/${month}/${year}`
}

/** dd/MM/yyyy — the footer + report convention in the samples. */
export const fmtDate = (d: string | Date) => {
  // A date-only API value is a calendar label, so formatting it directly avoids turning it into an instant.
  if (typeof d === 'string') {
    const dateOnly = formatDateOnly(d)
    if (dateOnly !== null) return dateOnly
  }

  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return String(d)
  return formatBusinessDate(toBusinessDate(dt))
}

export const fmtDateTime = (d: string | Date) => {
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return String(d)
  const businessDateTime = toBusinessDateTimeLocal(dt)
  return `${formatBusinessDate(businessDateTime.slice(0, 10))} ${businessDateTime.slice(11)}`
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
