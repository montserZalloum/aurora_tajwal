import type { Agent } from 'supertest'
import { expect } from 'vitest'

export type PagingListBody = {
  rows: Array<Record<string, unknown>>
  total_row_count: number
  totals: Record<string, unknown>
}

export type ExpectPagedListOptions = {
  query?: Record<string, unknown>
  limit?: number
  /** A unique row key; it is also the identity used for disjoint/union assertions. */
  orderKey: string
  totalsKeys: readonly string[]
  /** Optional fixture-pinned values for every key in `totalsKeys`. */
  totalsValues?: Record<string, unknown>
}

function bodyOf(response: { status: number; text: string; body: unknown }): PagingListBody {
  expect(response.status, response.text).toBe(200)
  const body = response.body as PagingListBody
  expect(Array.isArray(body.rows), 'paged response must contain rows').toBe(true)
  expect(typeof body.total_row_count, 'paged response must contain a numeric count').toBe('number')
  expect(body.totals, 'paged response must contain totals').toBeTypeOf('object')
  return body
}

function keyOf(row: Record<string, unknown>, key: string): string {
  const value = key.split('.').reduce<unknown>((current, part) => (
    current !== null && typeof current === 'object'
      ? (current as Record<string, unknown>)[part]
      : undefined
  ), row)
  expect(value, `row is missing the deterministic order key ${key}`).not.toBeUndefined()
  return JSON.stringify(value)
}

function keysOf(body: PagingListBody, orderKey: string): string[] {
  return body.rows.map((row) => keyOf(row, orderKey))
}

function expectStableTotals(body: PagingListBody, baseline: PagingListBody, totalsKeys: readonly string[]) {
  expect(body.total_row_count, 'total_row_count changed between pages').toBe(baseline.total_row_count)
  for (const key of totalsKeys) {
    expect(body.totals, `totals is missing ${key}`).toHaveProperty(key)
    expect(body.totals[key], `${key} changed between pages`).toEqual(baseline.totals[key])
  }
}

/**
 * The contract §8 assertion shared by every paged API gate. It deliberately makes a
 * small page, walks every page to rebuild the ordered set, and then probes the parser's
 * invalid/beyond-end edges so an endpoint cannot pass by implementing only page one.
 */
export async function expectPagedList(
  agent: Agent,
  path: string,
  { query = {}, limit = 2, orderKey, totalsKeys, totalsValues }: ExpectPagedListOptions,
): Promise<{ first: PagingListBody; second: PagingListBody; all: PagingListBody }> {
  const first = bodyOf(await agent.get(path).query({ ...query, page: 1, limit }))
  const second = bodyOf(await agent.get(path).query({ ...query, page: 2, limit }))

  if (totalsValues !== undefined) {
    for (const key of totalsKeys) {
      expect(totalsValues, `the gate must pin a fixture value for totals.${key}`).toHaveProperty(key)
      expect(first.totals[key], `${path} totals.${key} did not match the fixture`).toEqual(totalsValues[key])
    }
  }

  expect(first.rows.length).toBeLessThanOrEqual(limit)
  expect(second.rows.length).toBeLessThanOrEqual(limit)
  expect(new Set(keysOf(first, orderKey)).size).toBe(first.rows.length)
  expect(new Set(keysOf(second, orderKey)).size).toBe(second.rows.length)
  expect(keysOf(first, orderKey).filter((key) => keysOf(second, orderKey).includes(key))).toEqual([])
  expectStableTotals(second, first, totalsKeys)

  const pageCount = Math.max(1, Math.ceil(first.total_row_count / limit))
  const pages: PagingListBody[] = [first, second]
  for (let page = 3; page <= pageCount; page += 1) {
    const current = bodyOf(await agent.get(path).query({ ...query, page, limit }))
    expectStableTotals(current, first, totalsKeys)
    pages.push(current)
  }

  const walkedKeys = pages.flatMap((page) => keysOf(page, orderKey))
  const full = bodyOf(await agent.get(path).query({ ...query, page: 1, limit: 500 }))
  expectStableTotals(full, first, totalsKeys)
  expect(walkedKeys, 'the page union must equal the ordered full set').toEqual(keysOf(full, orderKey))

  const repeated = bodyOf(await agent.get(path).query({ ...query, page: 1, limit }))
  expect(keysOf(repeated, orderKey), 'ordering must be deterministic').toEqual(keysOf(first, orderKey))

  for (const invalid of [
    { page: 0, limit },
    { page: 1.5, limit },
    { page: 1, limit: 501 },
    { page: 1, limit: 0 },
    { page: 1, limit: 'x' },
    { page: 1, limit, offset: 0 },
  ]) {
    const response = await agent.get(path).query({ ...query, ...invalid })
    expect(response.status, `invalid paging query was accepted: ${JSON.stringify(invalid)}`).toBe(422)
  }

  const beyond = bodyOf(await agent.get(path).query({ ...query, page: pageCount + 1, limit }))
  expect(beyond.rows).toEqual([])
  expectStableTotals(beyond, first, totalsKeys)

  return { first, second, all: full }
}
