/**
 * The list-response shape CONVENTIONS §4 fixes for every list endpoint
 * (`INV-9`): `{ rows, total_row_count, totals }`, where `total_row_count` and
 * `totals` are computed by the SERVER over the whole filtered set, never the
 * page. Case L2 hid 42,368.42 JOD behind a `SUBTOTAL` over a filtered range —
 * this type is the shape that makes that mistake impossible to return.
 */
export type ListResponse<T = unknown> = {
  rows: T[]
  total_row_count: number
  totals: Record<string, unknown>
}

export type PageQuery = { limit: number; offset: number }

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 500

function toNonNegativeInt(value: unknown, fallback: number): number {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed)) return Math.trunc(parsed)
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw)
  return fallback
}

/**
 * `limit` and `offset` are a display concern only — every caller still owes the
 * client the full-set count and full-set totals regardless of what these two
 * are set to (CONVENTIONS §4). Out-of-range input is clamped rather than
 * rejected: a page request is not a place to spend a 422.
 */
export function pageOf(query: Record<string, unknown> | undefined): PageQuery {
  const limit = Math.min(Math.max(toNonNegativeInt(query?.['limit'], DEFAULT_LIMIT), 1), MAX_LIMIT)
  const offset = Math.max(toNonNegativeInt(query?.['offset'], 0), 0)
  return { limit, offset }
}

/** A single-string query param, tolerant of the `?a=1&a=2` array form. */
export function stringParam(query: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = query?.[key]
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === 'string' && raw !== '' ? raw : undefined
}
