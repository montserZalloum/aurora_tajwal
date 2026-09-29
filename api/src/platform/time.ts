/**
 * Time. Three kinds of it, kept apart on purpose (PRD §3.4, CONVENTIONS §3).
 *
 *   validity time    — when a fact is true in the business world.
 *                      `valid_from` / `valid_to` (NULL = open-ended), or a
 *                      `daterange`. Overlaps are refused by
 *                      `EXCLUDE USING gist` (see `excludeOverlap`).
 *   decision time    — which rule set produced a number. Snapshotted on the
 *                      payroll run, never re-derived from "the rules today".
 *   transaction time — when the row was written. `timestamptz`, append-only.
 *
 * All business dates are computed in Asia/Amman. The database session timezone is
 * UTC and stays that way; conversion happens here and nowhere else. A `new Date()`
 * scattered through a service is how a night shift ends up on the wrong day, and a
 * day on the wrong side of a month boundary is a wrong payslip.
 */

export const BUSINESS_TIMEZONE = process.env.BUSINESS_TIMEZONE ?? 'Asia/Amman'

/** A business date as `yyyy-MM-dd`. Not a Date — a Date is an instant, this is a day. */
export type BusinessDate = string

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const businessDateTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** The business date an instant falls on, in Asia/Amman. */
export function toBusinessDate(at: Date): BusinessDate {
  return dayFormatter.format(at)
}

/** An instant represented as its Asia/Amman wall-clock date and time. */
export function toBusinessDateTime(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new TypeError('not a valid instant')
  const parts = new Map(businessDateTimeFormatter.formatToParts(at).map(({ type, value }) => [type, value]))
  return `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}T${parts.get('hour')}:${parts.get('minute')}:${parts.get('second')}`
}

/** Today's business date. The only place the clock is read for a date. */
export function today(now: Date = new Date()): BusinessDate {
  return toBusinessDate(now)
}

const BUSINESS_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A business date as a human reads it in a message — `DD/MM/YYYY`, the same shape the
 *  app's `fmtDate` and the SQL `to_char(…, 'DD/MM/YYYY')` in notification bodies produce. */
export function humanDate(value: BusinessDate): string {
  const [y, m, d] = value.split('-')
  return `${d}/${m}/${y}`
}

export function assertBusinessDate(value: string): BusinessDate {
  if (!BUSINESS_DATE.test(value)) {
    throw new TypeError(`not a business date (expected yyyy-MM-dd): ${value}`)
  }
  return value
}

/** The UTC instant at which an Amman business date begins, for half-open reads. */
export function businessDateStart(value: BusinessDate): string {
  assertBusinessDate(value)
  const day = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new TypeError(`not a real business date: ${value}`)
  }

  // Find the first instant whose formatted business date is this day. Searching the
  // timezone formatter avoids baking a UTC offset into the audit API.
  const span = 48 * 60 * 60 * 1000
  let low = day.getTime() - span
  let high = day.getTime() + span
  while (toBusinessDate(new Date(low)) >= value) low -= span
  while (toBusinessDate(new Date(high)) < value) high += span
  while (high - low > 1) {
    const middle = low + Math.floor((high - low) / 2)
    if (toBusinessDate(new Date(middle)) < value) low = middle
    else high = middle
  }
  return new Date(high).toISOString()
}

/** Next calendar business date; used to turn an inclusive date filter into `[from,to)`. */
export function nextBusinessDate(value: BusinessDate): BusinessDate {
  assertBusinessDate(value)
  const day = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new TypeError(`not a real business date: ${value}`)
  }
  day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}

/**
 * The as-of predicate for an effective-dated table, as a SQL fragment with two
 * positional placeholders' worth of the same date:
 *
 *   valid_from <= $1 AND (valid_to IS NULL OR $1 < valid_to)
 *
 * Half-open `[from, to)` throughout, matching the `daterange(..., '[)')` the
 * exclusion constraints use. A closed upper bound is how two "current" rows end up
 * valid on the same day.
 */
export function asOf(alias?: string): string {
  const q = alias ? `${alias}.` : ''
  return `${q}valid_from <= $1 AND (${q}valid_to IS NULL OR $1 < ${q}valid_to)`
}

/**
 * The DDL for "these rows may not overlap in time for the same key".
 *
 *   ALTER TABLE <table> ADD CONSTRAINT <table>_no_overlap
 *     EXCLUDE USING gist (<key> WITH =, daterange(valid_from, valid_to, '[)') WITH &&);
 *
 * `key` may be several columns. Needs btree_gist (migration 0001) for the equality
 * part of a non-geometric key.
 */
export function excludeOverlap(
  table: string,
  key: string | readonly string[],
  opts: { from?: string; to?: string; where?: string } = {},
): string {
  const keys = (typeof key === 'string' ? [key] : key).map((k) => `${k} WITH =`).join(', ')
  const from = opts.from ?? 'valid_from'
  const to = opts.to ?? 'valid_to'
  const where = opts.where ? ` WHERE (${opts.where})` : ''
  return (
    `ALTER TABLE ${table} ADD CONSTRAINT ${table}_no_overlap ` +
    `EXCLUDE USING gist (${keys}, daterange(${from}, ${to}, '[)') WITH &&)${where};`
  )
}
