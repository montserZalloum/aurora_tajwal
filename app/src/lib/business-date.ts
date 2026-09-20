/** The business timezone shared by the browser and the server. */
export const BUSINESS_TIMEZONE = 'Asia/Amman'

const BUSINESS_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const BUSINESS_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function partsOf(formatter: Intl.DateTimeFormat, at: Date): Record<string, string> {
  return Object.fromEntries(
    formatter.formatToParts(at)
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, value]),
  )
}

/** A UTC instant rendered as a business date in Asia/Amman. */
export function toBusinessDate(at: Date): string {
  const parts = partsOf(BUSINESS_DATE_FORMATTER, at)
  return `${parts.year}-${parts.month}-${parts.day}`
}

/** Today according to the business clock, never according to the browser host. */
export function businessToday(now: Date = new Date()): string {
  return toBusinessDate(now)
}

/** The current business month (`yyyy-MM`) in Asia/Amman. */
export function currentPeriod(now: Date = new Date()): string {
  return businessToday(now).slice(0, 7)
}

/** Parse a validated `yyyy-MM` period for callers that need its numeric parts. */
export function periodParts(yyyyMM: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(yyyyMM)
  const year = Number(match?.[1])
  const month = Number(match?.[2])
  if (!match || !Number.isInteger(year) || month < 1 || month > 12) {
    throw new RangeError(`Invalid business period: ${yyyyMM}`)
  }
  return { year, month }
}

/** Shift a `yyyy-MM` period without constructing a Date (including negative deltas). */
export function shiftPeriod(yyyyMM: string, delta: number): string {
  if (!Number.isInteger(delta)) throw new RangeError(`Period delta must be an integer: ${delta}`)
  const { year, month } = periodParts(yyyyMM)
  const index = year * 12 + (month - 1) + delta
  const nextYear = Math.floor(index / 12)
  const nextMonth = ((index % 12) + 12) % 12 + 1
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}`
}

/** Shift a business date using UTC date-only arithmetic, never host-local arithmetic. */
export function shiftBusinessDate(yyyyMMdd: string, delta: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMMdd) || !Number.isInteger(delta)) {
    throw new RangeError(`Invalid business date or delta: ${yyyyMMdd}, ${delta}`)
  }
  const at = new Date(`${yyyyMMdd}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + delta)
  return at.toISOString().slice(0, 10)
}

/** A business instant rendered for a `datetime-local` control. */
export function toBusinessDateTimeLocal(at: Date): string {
  const parts = partsOf(BUSINESS_DATETIME_FORMATTER, at)
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/** Tomorrow at the same business clock time, for `datetime-local` defaults. */
export function businessTomorrowDateTimeLocal(now: Date = new Date()): string {
  const local = toBusinessDateTimeLocal(now)
  return `${shiftBusinessDate(local.slice(0, 10), 1)}${local.slice(10)}`
}

/**
 * Interpret a `datetime-local` wall time in Asia/Amman and return its UTC instant.
 * The offset is discovered through Intl, so the browser timezone is never used or hard-coded.
 */
export function businessDateTimeLocalToInstant(local: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local)
  if (!match) return ''
  const [, year, month, day, hour, minute, second = '00'] = match
  const targetWallMs = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  let instant = new Date(targetWallMs)

  for (let i = 0; i < 4; i += 1) {
    const rendered = toBusinessDateTimeLocal(instant)
    const renderedWallMs = Date.UTC(
      Number(rendered.slice(0, 4)),
      Number(rendered.slice(5, 7)) - 1,
      Number(rendered.slice(8, 10)),
      Number(rendered.slice(11, 13)),
      Number(rendered.slice(14, 16)),
      0,
    )
    const correction = targetWallMs - renderedWallMs
    if (correction === 0) return instant.toISOString()
    instant = new Date(instant.getTime() + correction)
  }

  return instant.toISOString()
}
