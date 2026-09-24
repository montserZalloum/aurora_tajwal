import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A transient confirmation («تم الحفظ», «تم إسناد البند …»): the message and the timer that
 * clears it, nothing about how it is drawn — each page keeps its own toast/badge shape.
 * The timer is owned so that a second `flash()` restarts it instead of letting the first
 * one wipe the second message early, and an unmount cancels it instead of setting state
 * on a page that is gone — eight pages had exactly those two leaks with an inline
 * `setTimeout`. `clear()` is for the caller that hides the message on its own action.
 */
export function useFlash(ms = 2600) {
  const [message, setMessage] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setMessage(null)
  }, [])

  const flash = useCallback((nextMessage: string) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    setMessage(nextMessage)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setMessage(null)
    }, ms)
  }, [ms])

  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])

  return { message, flash, clear }
}
