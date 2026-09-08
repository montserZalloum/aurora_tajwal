import { useEffect, useState } from 'react'

/**
 * Online/offline detection (spec §5 T-10/T-11: «online/offline detection»).
 *
 * `navigator.onLine` is a HINT, not evidence: it is true on a tablet joined to a Wi-Fi with
 * no route to the server. The screens therefore never REFUSE on it — T-10 captures
 * regardless (PRD §7.2) — and only use it to decide whether a replay is worth starting and
 * which callout to show. A rejected `fetch` (`ApiError.status === 0`) is the real signal, and
 * `replay.ts` treats it as one.
 */

export function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true
  return navigator.onLine !== false
}

export function useOnline(): boolean {
  const [online, setOnline] = useState<boolean>(() => isOnline())
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}
