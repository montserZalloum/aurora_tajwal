import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Pager } from '../../src/ui/Pager'

describe('Pager', () => {
  it('renders the page and row range in Arabic', () => {
    render(<Pager page={2} limit={50} totalRowCount={120} onPage={vi.fn()} />)

    expect(screen.getByText(/صفحة/).textContent).toBe('صفحة 2 من 3')
    expect(screen.getByText(/عرض/).textContent).toBe('عرض 51–100 من أصل 120')
  })

  it('disables previous and next at the respective edges', () => {
    const { rerender } = render(<Pager page={1} limit={50} totalRowCount={120} onPage={vi.fn()} />)
    expect((screen.getByRole('button', { name: /السابق/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /التالي/ }) as HTMLButtonElement).disabled).toBe(false)

    rerender(<Pager page={3} limit={50} totalRowCount={120} onPage={vi.fn()} />)
    expect((screen.getByRole('button', { name: /السابق/ }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: /التالي/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('is hidden when the full set fits in one page', () => {
    const { container } = render(<Pager page={1} limit={50} totalRowCount={50} onPage={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })

  it('moves to the next page', () => {
    const onPage = vi.fn()
    render(<Pager page={2} limit={50} totalRowCount={120} onPage={onPage} />)

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    expect(onPage).toHaveBeenCalledWith(3)
  })

  it('describes a stale deep-link page as empty while keeping previous enabled', () => {
    render(<Pager page={4} limit={50} totalRowCount={120} onPage={vi.fn()} />)

    expect(screen.getByText(/عرض/).textContent).toBe('عرض 0 من أصل 120')
    expect((screen.getByRole('button', { name: /السابق/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})
