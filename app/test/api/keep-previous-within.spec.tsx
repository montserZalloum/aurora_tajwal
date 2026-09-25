import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { keepPreviousWithin } from '../../src/api/query-plumbing'

/**
 * `keepPreviousWithin` keeps the previous rows while ANOTHER PAGE of the same parent
 * loads, and drops them when the parent changes — A-4 showed the previous client's
 * price matrix under a client with no price list, because a disabled query keeps a
 * `keepPreviousData` placeholder for good.
 */

type Args = { parent: string | undefined; page: number }

/** A fetch that never settles unless the test says so: every placeholder is observable. */
function pending() {
  const resolvers = new Map<string, (rows: string[]) => void>()
  const fetchRows = (key: string) => new Promise<string[]>((resolve) => resolvers.set(key, resolve))
  const settle = (key: string, rows: string[]) => resolvers.get(key)?.(rows)
  return { fetchRows, settle }
}

function mountRows(fetchRows: (key: string) => Promise<string[]>, initial: Args) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(
    ({ parent, page }: Args) =>
      useQuery({
        queryKey: ['rows', parent, page],
        queryFn: () => fetchRows(`${parent}:${page}`),
        enabled: !!parent,
        ...keepPreviousWithin(parent),
      }),
    { wrapper, initialProps: initial },
  )
}

describe('keepPreviousWithin', () => {
  it('keeps the previous page on screen while the next page of the SAME parent loads', async () => {
    const { fetchRows, settle } = pending()
    const { result, rerender } = mountRows(fetchRows, { parent: 'A', page: 1 })
    settle('A:1', ['a1'])
    await waitFor(() => expect(result.current.data).toEqual(['a1']))

    rerender({ parent: 'A', page: 2 })
    expect(result.current.data).toEqual(['a1'])
    expect(result.current.isPlaceholderData).toBe(true)

    settle('A:2', ['a2'])
    await waitFor(() => expect(result.current.data).toEqual(['a2']))
  })

  it('shows nothing of the previous parent while the next parent loads', async () => {
    const { fetchRows, settle } = pending()
    const { result, rerender } = mountRows(fetchRows, { parent: 'A', page: 1 })
    settle('A:1', ['a1'])
    await waitFor(() => expect(result.current.data).toEqual(['a1']))

    rerender({ parent: 'B', page: 1 })
    expect(result.current.data, 'parent B is showing parent A\'s rows').toBeUndefined()

    settle('B:1', ['b1'])
    await waitFor(() => expect(result.current.data).toEqual(['b1']))
  })

  it('shows nothing for good when the next parent is disabled', async () => {
    const { fetchRows, settle } = pending()
    const { result, rerender } = mountRows(fetchRows, { parent: 'A', page: 1 })
    settle('A:1', ['a1'])
    await waitFor(() => expect(result.current.data).toEqual(['a1']))

    rerender({ parent: undefined, page: 1 })
    expect(result.current.data, 'a disabled query kept the previous parent\'s rows').toBeUndefined()
    rerender({ parent: undefined, page: 1 })
    expect(result.current.data).toBeUndefined()
  })

  it('does not bring the old page back when returning to a parent after visiting another', async () => {
    const { fetchRows, settle } = pending()
    const { result, rerender } = mountRows(fetchRows, { parent: 'A', page: 1 })
    settle('A:1', ['a1'])
    await waitFor(() => expect(result.current.data).toEqual(['a1']))
    rerender({ parent: 'B', page: 1 })
    settle('B:1', ['b1'])
    await waitFor(() => expect(result.current.data).toEqual(['b1']))

    // A:2 was never fetched; its placeholder must not be B's rows.
    rerender({ parent: 'A', page: 2 })
    expect(result.current.data).toBeUndefined()
  })
})
