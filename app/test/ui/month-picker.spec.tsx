import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MonthPicker, YearStepper } from '../../src/ui/MonthPicker'

/**
 * The toolbar month picker: no year list to grow, nothing fixed at build time. The clock is
 * pinned (Date only) so «the current month» is a fact of the case, not of the day it runs.
 */

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-15T09:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function Harness({ initial, emptyLabel, onChange }: { initial: string; emptyLabel?: string; onChange?: (p: string) => void }) {
  const [value, setValue] = useState(initial)
  return <MonthPicker value={value} emptyLabel={emptyLabel} onChange={(p) => { setValue(p); onChange?.(p) }} />
}

const select = () => screen.getByRole('combobox', { name: 'الشهر' }) as HTMLSelectElement
const shownYear = () => screen.getByLabelText('السنة').textContent

describe('MonthPicker', () => {
  it('offers the twelve months of the shown year as yyyy-MM values', () => {
    render(<Harness initial="2031-04" />)
    expect(Array.from(select().options).map((o) => o.value)).toEqual(
      Array.from({ length: 12 }, (_, i) => `2031-${String(i + 1).padStart(2, '0')}`),
    )
    expect(select().value).toBe('2031-04')
    expect(shownYear()).toBe('2031')
  })

  it('steps months across the year boundary both ways', () => {
    const seen: string[] = []
    render(<Harness initial="2026-12" onChange={(p) => seen.push(p)} />)
    fireEvent.click(screen.getByRole('button', { name: 'الشهر التالي' }))
    expect(select().value).toBe('2027-01')
    expect(shownYear()).toBe('2027')
    fireEvent.click(screen.getByRole('button', { name: 'الشهر السابق' }))
    fireEvent.click(screen.getByRole('button', { name: 'الشهر السابق' }))
    expect(seen).toEqual(['2027-01', '2026-12', '2026-11'])
  })

  it('steps the year and keeps the month', () => {
    render(<Harness initial="2026-05" />)
    fireEvent.click(screen.getByRole('button', { name: 'السنة السابقة' }))
    expect(select().value).toBe('2025-05')
    fireEvent.click(screen.getByRole('button', { name: 'السنة التالية' }))
    fireEvent.click(screen.getByRole('button', { name: 'السنة التالية' }))
    expect(select().value).toBe('2027-05')
  })

  it('jumps back to the business clock’s month, and hides the shortcut when already there', () => {
    render(<Harness initial="2019-02" />)
    fireEvent.click(screen.getByRole('button', { name: 'الشهر الحالي' }))
    expect(select().value).toBe('2026-09')
    expect(screen.queryByRole('button', { name: 'الشهر الحالي' })).toBeNull()
  })

  it('with emptyLabel, offers and renders the empty value; stepping starts from now', () => {
    render(<Harness initial="" emptyLabel="كل الفترات" />)
    expect(select().value).toBe('')
    expect(select().options[0].textContent).toBe('كل الفترات')
    expect(shownYear()).toBe('2026')
    fireEvent.click(screen.getByRole('button', { name: 'الشهر التالي' }))
    expect(select().value).toBe('2026-10')
    fireEvent.change(select(), { target: { value: '' } })
    expect(select().value).toBe('')
  })
})

describe('YearStepper', () => {
  it('steps one year each way', () => {
    const onChange = vi.fn()
    render(<YearStepper value={2026} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'السنة التالية' }))
    fireEvent.click(screen.getByRole('button', { name: 'السنة السابقة' }))
    expect(onChange.mock.calls).toEqual([[2027], [2025]])
  })
})
