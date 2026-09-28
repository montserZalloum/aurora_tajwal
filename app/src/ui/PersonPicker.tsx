import { useEffect, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { usePersons } from '../api/identity'
import { OPTION_PAGE } from '../api/query-plumbing'
import { cn } from '../lib/utils'
import { Code } from './Num'
import { childTestId, type TestIdProps } from '../testids'

/**
 * `PersonPicker` — the one person-search control (PD-423).
 *
 * `GET /persons` answers the FIRST page (50 of 718), so a `<select>` filled from
 * `usePersons()` cannot reach the seeded shutdown cohort or job 960000. This widget
 * searches the SERVER instead: the query reaches `/persons?q=…` (the server's own
 * three-clause match — job number by prefix, national id exactly, name by contains)
 * once it is at least two characters, and an empty query still shows the first page.
 *
 * A one-character query sends NOTHING (the unit spec pins that): the query is
 * `enabled` only on `''` or `≥2` characters, so a stray keystroke does not spray the
 * register endpoint with a useless read.
 *
 * The selection is a controlled id (`value`) plus the emitted `PersonRef`. The chip is
 * rendered from `selected` when the page knows it — which is what lets a person
 * OUTSIDE the first page stay on screen — and otherwise looked up in the current
 * matches.
 */

export type PersonRef = {
  id: string
  name_ar: string
  master_job_number: string | null
}

/** Debounced so a fast typist makes one read, not one per keystroke. */
const DEBOUNCE_MS = 200

export function PersonPicker({
  value,
  selected,
  onChange,
  placeholder = 'اسم أو رقم وظيفي…',
  className,
  optionTestId,
  inputTestId,
  clearTestId,
  errorTestId,
  'data-testid': testId,
  'data-row-key': rowKey,
  'data-col-key': colKey,
}: {
  /** The selected id, or null. */
  value: string | null
  /** The selected person as the page knows it; renders the chip even off the current page. */
  selected?: PersonRef | null
  /** Emits the chosen `{id, name_ar, master_job_number}`, or null when cleared. */
  onChange: (person: PersonRef | null) => void
  placeholder?: string
  className?: string
  optionTestId?: string
  inputTestId?: string
  clearTestId?: string
  errorTestId?: string
} & TestIdProps) {
  // Keep the primitive's original selectors for callers that have not adopted the
  // screen-scoped API yet; callers that pass a root id get stable scoped children.
  const resolvedTestId = testId ?? 'person-picker'
  const resolvedInputTestId = inputTestId ?? childTestId(resolvedTestId, 'input')
  const resolvedClearTestId = clearTestId ?? childTestId(resolvedTestId, 'clear')
  const resolvedOptionTestId = optionTestId ?? childTestId(resolvedTestId, 'option')
  const resolvedErrorTestId = errorTestId ?? childTestId(resolvedTestId, 'error')
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [showList, setShowList] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  const q = debounced
  const searching = q.length >= 2
  // `''` shows the first page (today's behaviour); one character asks the server nothing.
  const enabled = q.length === 0 || searching
  const personsQuery = usePersons(searching ? { ...OPTION_PAGE, q } : OPTION_PAGE, { enabled })
  const matches = useMemo(
    () => (enabled ? (personsQuery.data?.rows ?? []) : []),
    [enabled, personsQuery.data],
  )

  const chip = selected ?? (value ? (matches.find((row) => row.id === value) ?? null) : null)

  function choose(person: PersonRef) {
    onChange({ id: person.id, name_ar: person.name_ar, master_job_number: person.master_job_number })
    setQuery('')
    setDebounced('')
    setActiveIndex(0)
    setShowList(false)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      const person = matches[activeIndex]
      if (person) {
        event.preventDefault()
        choose(person)
      }
    } else if (event.key === 'Escape') {
      setShowList(false)
    }
  }

  const listVisible = showList && q.length !== 1 && matches.length > 0

  return (
    <div data-testid={resolvedTestId} data-row-key={rowKey} data-col-key={colKey} className={cn('relative min-w-0', className)}>
      {chip && (
        <div className="flex items-center gap-1.5 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 mb-1 text-[11px] text-slate-700">
          <span className="truncate">
            {chip.name_ar} — <Code>{chip.master_job_number ?? '—'}</Code>
          </span>
          <button
            data-testid={resolvedClearTestId}
            type="button"
            aria-label="إزالة الشخص المحدد"
            title="إزالة"
            onClick={() => onChange(null)}
            className="shrink-0 text-slate-400 hover:text-red-600"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      <div className="flex items-center gap-1 border-b border-slate-300 focus-within:border-blue-500">
        <Search className="w-3 h-3 text-slate-400 shrink-0" />
        <input
          data-testid={resolvedInputTestId}
          value={query}
          placeholder={placeholder}
          onFocus={() => setShowList(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
            setShowList(true)
          }}
          onKeyDown={onKeyDown}
          className="w-full min-w-0 bg-transparent border-0 focus:outline-none focus:ring-0 text-xs text-slate-800 py-0.5"
        />
        {personsQuery.isFetching && <span className="text-[10px] text-slate-400 shrink-0">…</span>}
      </div>

      {listVisible && (
        <ul
          role="listbox"
          className="absolute z-30 mt-0.5 w-full max-h-56 overflow-y-auto bg-white border border-slate-300 rounded shadow-lg"
        >
          {matches.map((person, index) => (
            <li
              key={person.id}
              role="option"
              aria-selected={index === activeIndex}
              data-testid={resolvedOptionTestId}
              data-row-key={person.master_job_number ?? person.id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(person)}
              onMouseEnter={() => setActiveIndex(index)}
              className={cn(
                'px-2 py-1 text-xs cursor-pointer border-b border-slate-100 last:border-0',
                index === activeIndex ? 'bg-blue-50 text-slate-900' : 'hover:bg-slate-50 text-slate-700',
              )}
            >
              {person.name_ar} — <Code>{person.master_job_number ?? '—'}</Code>
            </li>
          ))}
        </ul>
      )}

      {personsQuery.truncated && (
        <span className="block text-[10px] text-amber-700 mt-0.5">القائمة مقتطعة — ضيّق البحث</span>
      )}

      {personsQuery.isError && (
        <span data-testid={resolvedErrorTestId} className="block text-[10px] text-red-600 mt-0.5">
          {personsQuery.error.messageAr || personsQuery.error.messageEn}
        </span>
      )}
      {searching && !personsQuery.isFetching && matches.length === 0 && (
        <span className="block text-[10px] text-slate-400 mt-0.5">لا نتائج مطابقة</span>
      )}
    </div>
  )
}
