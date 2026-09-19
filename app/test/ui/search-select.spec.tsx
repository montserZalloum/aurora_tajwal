import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SearchSelect, type SearchSelectOption } from '../../src/ui/SearchSelect'
import { foldArabic } from '../../src/lib/fold-arabic'

/**
 * `SearchSelect` — the `<select>` you can type into (first used on A-13's «الدور
 * المضاف»). Client-side only: the options are on the page, nothing is fetched. What
 * the spec pins is the contract the page relies on — `''` for nothing chosen, the
 * chosen value emitted once, the Arabic fold that lets «رييس» find «رئيس» — and the
 * two ways an admin reaches an option: the mouse and ArrowDown/Enter.
 */

const ROLES: SearchSelectOption[] = [
  { value: 'r-hr', label: 'الموارد البشرية', hint: 'hr · داخلي', keywords: 'Human resources' },
  { value: 'r-head', label: 'رئيس القسم', hint: 'department_head · داخلي', keywords: 'Department head' },
  { value: 'r-rep', label: 'ممثل العميل', hint: 'external_client_rep · خارجي', keywords: 'Client representative' },
]

function Harness({ initial = '', onChange }: { initial?: string; onChange: (value: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <SearchSelect
      aria-label="الدور المضاف"
      value={value}
      onChange={(next) => { setValue(next); onChange(next) }}
      options={ROLES}
      emptyLabel="— بلا إضافة —"
    />
  )
}

afterEach(cleanup)

const combobox = () => screen.getByRole('combobox', { name: 'الدور المضاف' }) as HTMLInputElement
const options = () => screen.queryAllByRole('option').map((option) => option.textContent ?? '')

describe('SearchSelect', () => {
  it('shows the empty label closed and every option once focused', () => {
    render(<Harness onChange={vi.fn()} />)
    expect(combobox().placeholder).toBe('— بلا إضافة —')
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.focus(combobox())
    expect(options()).toHaveLength(3)
    expect(combobox().getAttribute('aria-expanded')).toBe('true')
  })

  it('filters on the label, the hint and the hidden keywords, folding Arabic spellings', () => {
    render(<Harness onChange={vi.fn()} />)
    fireEvent.focus(combobox())

    fireEvent.change(combobox(), { target: { value: 'رييس' } })
    expect(options(), 'the hamza fold did not find رئيس').toHaveLength(1)
    expect(options()[0]).toContain('رئيس القسم')

    fireEvent.change(combobox(), { target: { value: 'external_client' } })
    expect(options(), 'the code in the hint is not matched').toHaveLength(1)
    expect(options()[0]).toContain('ممثل العميل')

    fireEvent.change(combobox(), { target: { value: 'human' } })
    expect(options(), 'the English keyword is not matched').toHaveLength(1)

    fireEvent.change(combobox(), { target: { value: 'zzz' } })
    expect(options()).toHaveLength(0)
    expect(screen.getByText('لا نتائج مطابقة')).toBeTruthy()
  })

  it('emits the clicked value, closes, and shows the chosen label', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.focus(combobox())
    fireEvent.click(screen.getByRole('option', { name: /رئيس القسم/ }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('r-head')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(combobox().value).toBe('رئيس القسم')
  })

  it('walks the filtered list with ArrowDown and chooses with Enter', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.focus(combobox())
    fireEvent.change(combobox(), { target: { value: 'ال' } }) // every label but one
    fireEvent.keyDown(combobox(), { key: 'ArrowDown' })
    fireEvent.keyDown(combobox(), { key: 'Enter' })

    expect(onChange).toHaveBeenCalledTimes(1)
    const [chosen] = onChange.mock.calls[0] as [string]
    expect(ROLES.map((role) => role.value)).toContain(chosen)
    expect(chosen, 'ArrowDown from the first row must land on the second match').not.toBe('r-hr')
  })

  it('clears back to the empty string, the value the page treats as «no addition»', () => {
    const onChange = vi.fn()
    render(<Harness initial="r-rep" onChange={onChange} />)
    expect(combobox().value).toBe('ممثل العميل')

    fireEvent.click(screen.getByRole('button', { name: 'مسح الاختيار' }))
    expect(onChange).toHaveBeenCalledWith('')
    expect(combobox().value).toBe('')
    expect(combobox().placeholder).toBe('— بلا إضافة —')
  })

  it('Escape closes without changing the value; blur does the same', () => {
    const onChange = vi.fn()
    render(<Harness initial="r-hr" onChange={onChange} />)
    fireEvent.focus(combobox())
    fireEvent.change(combobox(), { target: { value: 'ممثل' } })
    fireEvent.keyDown(combobox(), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(combobox().value, 'a typed query leaked into the closed control').toBe('الموارد البشرية')

    fireEvent.focus(combobox())
    fireEvent.blur(combobox())
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('folds hamza, ta-marbuta, alef-maqsura and tashkeel', () => {
    expect(foldArabic('رَئِيسُ الإدارةِ')).toBe(foldArabic('رييس الاداره'))
    expect(foldArabic('مصطفى')).toBe(foldArabic('مصطفي'))
  })
})
