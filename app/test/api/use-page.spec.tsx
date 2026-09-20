import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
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
})
