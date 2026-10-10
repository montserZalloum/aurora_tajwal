import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePatternNames, useUserNames } from '../../src/api/name-resolvers'

function UserProbe() {
  const lookup = useUserNames(['user-1'])
  return <output data-testid="user">{lookup.isPending ? 'pending' : lookup.byId.get('user-1') ?? 'missing'}</output>
}

function PatternProbe() {
  const lookup = usePatternNames(['pattern-1'])
  return <output data-testid="pattern">{lookup.isPending ? 'pending' : lookup.byId.get('pattern-1') ?? 'missing'}|{lookup.byId.has('pattern-code') ? 'alias' : 'no-alias'}</output>
}

function renderProbe(kind: 'user' | 'pattern') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const Probe = kind === 'user' ? UserProbe : PatternProbe
  return render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('name resolvers', () => {
  it('uses the users catalogue display_name keyed by account id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({
        rows: [{ id: 'user-1', display_name: 'سامي العموش' }],
        total_row_count: 1,
        totals: {},
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ))

    renderProbe('user')

    await waitFor(() => expect(screen.getByTestId('user').textContent).toContain('سامي العموش'))
  })

  it('uses the pattern id for its request and never adds a code alias', async () => {
    const fetchStub = vi.fn(async () =>
      new Response(JSON.stringify({
        id: 'pattern-1',
        code: 'pattern-code',
        name_ar: 'روستر الصباح',
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchStub)

    renderProbe('pattern')

    await waitFor(() => expect(screen.getByTestId('pattern').textContent).toContain('روستر الصباح'))
    expect(screen.getByTestId('pattern').textContent).toContain('no-alias')
    const requestUrl = (fetchStub.mock.calls as unknown as Array<[RequestInfo | URL]>)[0]?.[0]
    expect(String(requestUrl)).toContain('/patterns/pattern-1')
    const urls = fetchStub.mock.calls as unknown as Array<[RequestInfo | URL]>
    expect(urls.some(([url]) => String(url).includes('/patterns/pattern-code'))).toBe(false)
  })
})
