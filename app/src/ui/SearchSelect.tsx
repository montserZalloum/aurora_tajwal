import { useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { cn } from '../lib/utils'
import { foldArabic } from '../lib/fold-arabic'
import { childTestId, type TestIdProps } from '../testids'

/**
 * `SearchSelect` — a `<select>` you can type into.
 *
 * The native `<select>` is the right control for five options and the wrong one for
 * fifty: the admin knows the role is «رئيس القسم» and has to scroll for it. This is
 * the same shape as `PersonPicker` with the server taken out — the OPTIONS are already
 * on the page (`useRoles()` answers the whole list), so the search is a client-side
 * filter and nothing is fetched on a keystroke.
 *
 * The value is a controlled string, `''` meaning «nothing chosen» — exactly what the
 * `<select>` it replaces emitted, so the page's state and the payload it builds do not
 * change. The Arabic match folds hamza/ta-marbuta/alef-maqsura and drops tashkeel, so
 * «رييس» finds «رئيس» and «الاداره» finds «الإدارة» — a keyboard without ئ or إ is not a wall.
 *
 * Roles: the input is the `combobox` (the accessible name the caller passes lands on
 * it), the list a `listbox` of `option`s. A spec drives it like a person picker: focus,
 * type, click the option — or ArrowDown/Enter.
 */

export type SearchSelectOption = {
  value: string
  label: string
  /** A second line rendered muted — a code, a realm, a count. */
  hint?: string
  /** Extra text the filter matches on but never shows (a code, an English name). */
  keywords?: string
}

export function SearchSelect({
  value,
  onChange,
  options,
  placeholder = 'ابحث…',
  emptyLabel = '— لا شيء —',
  noMatchLabel = 'لا نتائج مطابقة',
  clearable = true,
  disabled,
  touch = false,
  className,
  'aria-label': ariaLabel,
  optionTestId,
  inputTestId,
  clearTestId,
  toggleTestId,
  ...rest
}: {
  /** The chosen option's value, or `''` for none. */
  value: string
  onChange: (value: string) => void
  options: SearchSelectOption[]
  placeholder?: string
  /** What the closed control shows when nothing is chosen. */
  emptyLabel?: string
  noMatchLabel?: string
  /** Offer the ✕ that resets to `''`. */
  clearable?: boolean
  disabled?: boolean
  /** Tablet-friendly input height for touch workflows. */
  touch?: boolean
  className?: string
  'aria-label'?: string
  optionTestId?: string
  inputTestId?: string
  clearTestId?: string
  toggleTestId?: string
} & TestIdProps) {
  const rootTestId = rest['data-testid']
  const resolvedInputTestId = inputTestId ?? (rootTestId ? childTestId(rootTestId, 'input') : undefined)
  const resolvedClearTestId = clearTestId ?? (rootTestId ? childTestId(rootTestId, 'clear') : undefined)
  const resolvedToggleTestId = toggleTestId ?? (rootTestId ? childTestId(rootTestId, 'toggle') : undefined)
  const resolvedOptionTestId = optionTestId ?? (rootTestId ? childTestId(rootTestId, 'option') : undefined)
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rawIndex, setActiveIndex] = useState(0)

  const selected = useMemo(() => options.find((option) => option.value === value) ?? null, [options, value])

  const matches = useMemo(() => {
    const needle = foldArabic(query)
    if (!needle) return options
    return options.filter((option) => foldArabic(`${option.label} ${option.hint ?? ''} ${option.keywords ?? ''}`).includes(needle))
  }, [options, query])

  // The highlighted row follows the list: a filter that shrank it must not leave the
  // cursor on a row that is no longer there. Clamped at read time, not in an effect.
  const activeIndex = Math.min(rawIndex, Math.max(matches.length - 1, 0))

  function openList() {
    if (disabled) return
    setQuery('')
    setActiveIndex(Math.max(matches.findIndex((option) => option.value === value), 0))
    setOpen(true)
  }

  function close() {
    setOpen(false)
    setQuery('')
  }

  function choose(option: SearchSelectOption) {
    onChange(option.value)
    close()
    inputRef.current?.blur()
  }

  function clear() {
    onChange('')
    close()
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter')) {
      event.preventDefault()
      openList()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      const option = matches[activeIndex]
      if (option) {
        event.preventDefault()
        choose(option)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Backspace' && !open && clearable && value) {
      clear()
    }
  }

  const activeOption = matches[activeIndex]

  return (
    <div data-testid={rest['data-testid']} data-row-key={rest['data-row-key']} data-col-key={rest['data-col-key']} className={cn('relative min-w-0', className)}>
      <div className={cn('fld flex items-center gap-1 p-0 pe-1', touch && 'min-h-[44px]', disabled && 'bg-slate-100 border-slate-200 cursor-not-allowed', !disabled && 'cursor-pointer')}>
        <input
          ref={inputRef}
          role="combobox"
          data-testid={resolvedInputTestId}
          data-value={value}
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && activeOption ? `${listId}-${activeIndex}` : undefined}
          disabled={disabled}
          value={open ? query : (selected?.label ?? '')}
          placeholder={open ? placeholder : emptyLabel}
          onFocus={openList}
          onClick={() => { if (!open) openList() }}
          onBlur={close}
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
            if (!open) setOpen(true)
          }}
          onKeyDown={onKeyDown}
          className={cn(
            'w-full min-w-0 bg-transparent border-0 p-1.5 focus:outline-none focus:ring-0 disabled:cursor-not-allowed',
            touch ? 'min-h-[44px] text-sm' : 'text-xs',
            selected ? 'text-slate-800' : 'placeholder:text-slate-400',
            !open && !selected && 'placeholder:text-slate-500',
          )}
        />
        {clearable && value && !disabled && (
          <button
            data-testid={resolvedClearTestId}
            type="button"
            aria-label="مسح الاختيار"
            title="مسح"
            tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={clear}
            className="shrink-0 text-slate-400 hover:text-red-600"
          >
            <X className="w-3 h-3" />
          </button>
        )}
        <ChevronDown
          data-testid={resolvedToggleTestId}
          className={cn('w-3.5 h-3.5 shrink-0 text-slate-400 transition', open && 'rotate-180')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => (open ? close() : inputRef.current?.focus())}
        />
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-0.5 w-full max-h-48 overflow-y-auto bg-white border border-slate-300 rounded shadow-lg"
        >
          {matches.length === 0 && (
            <li className="px-2 py-1 text-[10px] text-slate-400">{noMatchLabel}</li>
          )}
          {matches.map((option, index) => (
            <li
              key={option.value}
              data-testid={resolvedOptionTestId}
              data-row-key={option.value}
              id={`${listId}-${index}`}
              data-value={option.value}
              role="option"
              aria-selected={option.value === value}
              data-active={index === activeIndex || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
              onMouseEnter={() => setActiveIndex(index)}
              className={cn(
                'px-2 py-1 text-xs cursor-pointer border-b border-slate-100 last:border-0',
                index === activeIndex ? 'bg-blue-50 text-slate-900' : 'hover:bg-slate-50 text-slate-700',
                option.value === value && 'font-bold',
              )}
            >
              <span className="block truncate">{option.label}</span>
              {option.hint && <span className="block truncate text-[10px] text-slate-400">{option.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
