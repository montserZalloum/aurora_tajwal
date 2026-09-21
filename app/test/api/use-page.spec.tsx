import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation, useSearchParams } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { usePage } from '../../src/api/query-plumbing'

function Probe() {
  const { page, limit, setPage, resetPage } = usePage()
  const location = useLocation()
  return (
    <>
      <output data-testid="page">{page}</output>
      <output data-testid="limit">{limit}</output>
      <output data-testid="search">{location.search}</output>
      <button onClick={() => setPage(3)}>page 3</button>
      <button onClick={resetPage}>reset</button>
    </>
  )
}

function NamespaceProbe() {
  const { page, limit, setPage, resetPage } = usePage('documents')
  const location = useLocation()
  return (
    <>
      <output data-testid="namespace-page">{page}</output>
      <output data-testid="namespace-limit">{limit}</output>
      <output data-testid="namespace-search">{location.search}</output>
      <button onClick={() => setPage(3)}>namespace page 3</button>
      <button onClick={resetPage}>namespace reset</button>
    </>
  )
}

function FilterProbe() {
  const { page, limit, setPage, resetPage } = usePage()
  const [searchParams, setSearchParams] = useSearchParams()
  return (
    <>
      <output data-testid="filter-page">{page}</output>
      <output data-testid="filter-limit">{limit}</output>
      <output data-testid="filter-search">{searchParams.toString()}</output>
      <button onClick={() => setPage(2)}>page 2</button>
      <button
        onClick={() => {
          resetPage()
          setSearchParams((previous) => {
            const next = new URLSearchParams(previous)
            next.delete('page')
            next.set('status', 'open')
            return next
          })
        }}
      >filter</button>
    </>
  )
}

describe('usePage', () => {
  it('round-trips page and limit through the URL', async () => {
    render(
      <MemoryRouter initialEntries={['/packages?client=acme&page=2&limit=50']}>
        <Probe />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('page').textContent).toBe('2')
    expect(screen.getByTestId('limit').textContent).toBe('50')
    fireEvent.click(screen.getByRole('button', { name: 'page 3' }))

    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe('?client=acme&page=3&limit=50'))
  })

  it('uses defaults for invalid URL values', () => {
    render(
      <MemoryRouter initialEntries={['/packages?page=0.5&limit=x']}>
        <Probe />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('page').textContent).toBe('1')
    expect(screen.getByTestId('limit').textContent).toBe('50')
  })

  it('writes an exact page-2 URL and sends a filter back through page 1', async () => {
    render(
      <MemoryRouter initialEntries={['/packages?client=acme&page=1&limit=50']}>
        <FilterProbe />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'page 2' }))
    await waitFor(() => expect(screen.getByTestId('filter-search').textContent).toBe('client=acme&page=2&limit=50'))
    expect(screen.getByTestId('filter-page').textContent).toBe('2')

    fireEvent.click(screen.getByRole('button', { name: 'filter' }))
    await waitFor(() => expect(screen.getByTestId('filter-search').textContent).toBe('client=acme&limit=50&status=open'))
    expect(screen.getByTestId('filter-page').textContent).toBe('1')
  })

  it('resetPage removes only the page parameter', async () => {
    render(
      <MemoryRouter initialEntries={['/packages?client=acme&page=2&limit=50']}>
        <Probe />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'reset' }))
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe('?client=acme&limit=50'))
    expect(screen.getByTestId('search').textContent).not.toContain('page=')
  })

  it('uses a namespace without touching the sibling pager keys', async () => {
    render(
      <MemoryRouter initialEntries={['/packages?page=4&limit=10&documents_page=2&documents_limit=25&client=acme']}>
        <NamespaceProbe />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('namespace-page').textContent).toBe('2')
    expect(screen.getByTestId('namespace-limit').textContent).toBe('25')
    fireEvent.click(screen.getByRole('button', { name: 'namespace page 3' }))

    await waitFor(() => expect(screen.getByTestId('namespace-search').textContent).toBe('?page=4&limit=10&documents_page=3&documents_limit=25&client=acme'))

    fireEvent.click(screen.getByRole('button', { name: 'namespace reset' }))
    await waitFor(() => expect(screen.getByTestId('namespace-search').textContent).toBe('?page=4&limit=10&documents_limit=25&client=acme'))
  })
})
