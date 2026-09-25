import { useCallback, useState } from 'react'
import { businessToday, currentPeriod } from './business-date'

/**
 * G-12: a screen's day or month opens on the last one this browser chose there, else on
 * the business clock's today / month (Asia/Amman) — never on a fixed seed value.
 * Storage is optional (private windows, jsdom under Node 24): every access is guarded,
 * and a missing or malformed stored value falls back to the clock.
 */
function readStored(key: string, pattern: RegExp): string | null {
  try {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(key)
    return stored && pattern.test(stored) ? stored : null
  } catch {
    return null
  }
}

function writeStored(key: string, value: string) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  } catch { /* storage blocked — the choice just isn't remembered */ }
}

function useRememberedChoice(key: string, pattern: RegExp, fallback: () => string) {
  const [value, setValue] = useState(() => readStored(key, pattern) ?? fallback())
  const set = useCallback(
    (next: string | ((prev: string) => string)) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next
        if (pattern.test(resolved)) writeStored(key, resolved)
        return resolved
      })
    },
    [key, pattern],
  )
  return [value, set] as const
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const ISO_MONTH = /^\d{4}-\d{2}$/

/** A `yyyy-MM-dd` day: the last one chosen under `key`, else the business today. */
export function useRememberedDay(key: string) {
  return useRememberedChoice(key, ISO_DAY, () => businessToday())
}

/** A `yyyy-MM` period: the last one chosen under `key`, else the business month. */
export function useRememberedPeriod(key: string) {
  return useRememberedChoice(key, ISO_MONTH, () => currentPeriod())
}
