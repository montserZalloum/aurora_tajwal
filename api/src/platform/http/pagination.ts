import type pg from 'pg'
import type { PageQuery } from '@tajwal/contracts'

/**
 * The list-response shape CONVENTIONS §4 fixes for every list endpoint
 * (`INV-9`): `{ rows, total_row_count, totals }`, where `total_row_count` and
 * `totals` are computed by the SERVER over the whole filtered set, never the
 * page. Case L2 hid 42,368.42 JOD behind a `SUBTOTAL` over a filtered range —
 * this type is the shape that makes that mistake impossible to return.
 */
export type ListResponse<Row = unknown, Totals = Record<string, unknown>> = {
  rows: Row[]
  total_row_count: number
  totals: Totals
}

export type PageWindow = {
  page: number
  limit: number
  offset: number
}

export function pageOf(query: PageQuery): PageWindow {
  return {
    page: query.page,
    limit: query.limit,
    offset: (query.page - 1) * query.limit,
  }
}

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

export type PagedListOptions<Row, Totals = Record<string, unknown>> = {
  select: string
  from: string
  where?: string
  values?: readonly unknown[]
  /**
   * Columns of `filtered`, each written as `<column> [ASC|DESC]`; the final entry
   * must be a unique, deterministic key (normally `id`). Expressions are not
   * supported because the outer ORDER BY re-qualifies each entry as `page.<key>`.
   */
  orderBy: string[]
  /** Alias → SQL expression over `filtered`; aliases are rendered as `expr AS alias`. */
  aggregates?: Record<string, string>
  mapRow?: (raw: Record<string, unknown>) => Row
  mapTotals?: (raw: Record<string, unknown>) => Totals
  page: PageWindow
}

const PAGE_ROW_MARKER = '__paged_list_row_present'
const TOTAL_ROW_COUNT = '__paged_list_total_row_count'

function orderClause(orderBy: string[]): string {
  if (orderBy.length === 0) {
    throw new Error('pagedList requires a unique final order key')
  }

  return orderBy.map((entry) => {
    const parts = entry.trim().split(/\s+/)
    const [column, direction] = parts
    if (
      parts.length > 2
      || !column
      || !/^[A-Za-z_][a-zA-Z0-9_]*$/.test(column)
      || (direction !== undefined && !/^(?:ASC|DESC)$/i.test(direction))
    ) {
      throw new Error('pagedList orderBy entries must be `<column> [ASC|DESC]`')
    }
    return `page.${column}${direction ? ` ${direction.toUpperCase()}` : ''}`
  }).join(', ')
}

function defaultRow<Row>(raw: Record<string, unknown>, aggregateColumns: string[]): Row {
  const row = { ...raw }
  delete row[PAGE_ROW_MARKER]
  delete row[TOTAL_ROW_COUNT]
  for (const column of aggregateColumns) delete row[column]
  return row as Row
}

/**
 * Run a pageable list and its full-set aggregates in one PostgreSQL snapshot.
 *
 * Rows are deliberately selected as native columns: `to_jsonb`/`json_agg` would
 * turn PostgreSQL `numeric` money into JSON numbers, breaking CONVENTIONS §6 at
 * the exact boundary where the project promises decimal strings. The `LEFT JOIN
 * page ON true` is equally deliberate: when the requested page is empty it still
 * returns the aggregate row, so the caller receives the real count and totals
 * instead of learning that the filtered set is empty from the absence of a row.
 * Aggregate expressions arrive as an alias → expression record, so this helper never
 * parses caller SQL to recover aliases. JSONB aggregates remain valid in the record;
 * callers must keep any money values inside them as `to_char(..., 'FM…0.0000')`
 * strings, as the work-package `by_client` aggregate does.
 * Transport columns use a private namespace, stripped only from page rows; public
 * aliases are restored separately for mapTotals. Selecting a reserved transport
 * column is rejected, so no duplicate PostgreSQL field can silently overwrite a row.
 */
export async function pagedList<Row, Totals = Record<string, unknown>>(
  client: Queryable,
  options: PagedListOptions<Row, Totals>,
): Promise<ListResponse<Row, Totals>> {
  const { select, from, values = [], where, orderBy, aggregates, page } = options
  const order = orderClause(orderBy)
  const aggregateAliases = Object.keys(aggregates ?? {})
  const transportColumns = aggregateAliases.map((_, index) => `__paged_list_aggregate_${index}`)
  const aggregateEntries = Object.entries(aggregates ?? {}).map(([alias, expression], index) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(alias)) {
      throw new Error(`pagedList aggregate alias must match /^[a-z_][a-z0-9_]*$/: ${alias}`)
    }
    return `${expression} AS ${transportColumns[index]}`
  })
  const whereClause = where
    ? /^\s*where\b/i.test(where) ? where : `WHERE ${where}`
    : ''
  const aggregateSelect = aggregateEntries.length > 0 ? `, ${aggregateEntries.join(', ')}` : ''
  const limitParam = values.length + 1
  const offsetParam = values.length + 2
  const aggregateColumns = transportColumns.map((column) => `, aggregate.${column}`).join('')

  const sql = `
    WITH filtered AS MATERIALIZED (
      SELECT ${select}
      FROM ${from}
      ${whereClause}
    ),
    aggregate AS (
      SELECT count(*)::int AS ${TOTAL_ROW_COUNT}${aggregateSelect}
      FROM filtered
    ),
    page AS (
      SELECT filtered.*, TRUE AS ${PAGE_ROW_MARKER}
      FROM filtered
      ORDER BY ${order.replace(/\bpage\./g, '')}
      LIMIT $${limitParam}
      OFFSET $${offsetParam}
    )
    SELECT page.*, aggregate.${TOTAL_ROW_COUNT}${aggregateColumns}
    FROM aggregate
    LEFT JOIN page ON true
    ORDER BY ${order}
  `

  const result = await client.query<Record<string, unknown>>(sql, [...values, page.limit, page.offset])
  for (const column of [PAGE_ROW_MARKER, TOTAL_ROW_COUNT, ...transportColumns]) {
    if (result.fields.filter(field => field.name === column).length !== 1) {
      throw new Error(`pagedList select collides with reserved transport column: ${column}`)
    }
  }
  const aggregateRow = result.rows[0] ?? {}
  const totalsRow: Record<string, unknown> = {
    total_row_count: aggregateRow[TOTAL_ROW_COUNT],
    ...Object.fromEntries(aggregateAliases.map((alias, index) => [alias, aggregateRow[transportColumns[index]!]])),
  }
  const rows = result.rows
    .filter((raw) => raw[PAGE_ROW_MARKER] === true)
    .map((raw) => {
      const clean = defaultRow<Row>(raw, transportColumns)
      return options.mapRow ? options.mapRow(clean as Record<string, unknown>) : clean
    })
  const totals = options.mapTotals
    ? options.mapTotals(totalsRow)
    : Object.fromEntries(aggregateAliases.map((alias) => [alias, totalsRow[alias]])) as Totals

  return {
    rows,
    total_row_count: Number(aggregateRow[TOTAL_ROW_COUNT] ?? 0),
    totals,
  }
}

/** A single-string query param, tolerant of the `?a=1&a=2` array form. */
export function stringParam(query: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = query?.[key]
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === 'string' && raw !== '' ? raw : undefined
}
