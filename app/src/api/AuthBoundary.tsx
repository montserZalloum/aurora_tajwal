import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMe } from './auth'
import Login from '../pages/Login'

/** Where the deep link a visitor was denied gets parked until they log in (gate.md §3.8). */
export const AFTER_LOGIN_STORAGE_KEY = 'tajwal:after-login'

function currentPath(pathname: string, search: string, hash: string): string {
  return `${pathname}${search}${hash}` || '/'
}

function rememberDeepLink(target: string) {
  try {
    sessionStorage.setItem(AFTER_LOGIN_STORAGE_KEY, target)
  } catch {
    // Private-mode storage caps can throw on write. Losing the return trip is
    // acceptable; failing to show the login screen at all is not, so this is
    // swallowed rather than surfaced.
  }
}

function takeRememberedDeepLink(): string {
  try {
    const stored = sessionStorage.getItem(AFTER_LOGIN_STORAGE_KEY)
    sessionStorage.removeItem(AFTER_LOGIN_STORAGE_KEY)
    return stored || '/'
  } catch {
    return '/'
  }
}

/**
 * Bootstraps the whole app from `GET /api/auth/me` (spec §5).
 *
 * Three states, and only three:
 *   - session unknown yet → render nothing (no flash of the shell/nav taxonomy
 *     to a visitor who has not logged in).
 *   - no valid session (401, or any other failure to confirm one) → render the
 *     login screen in place of the app, remembering the deep link that was
 *     denied.
 *   - session confirmed → render the app, and if a deep link was parked,
 *     return to it instead of the home screen.
 *
 * This is not the security boundary — the API is (spec §5's own words about the
 * sidebar apply here too) — it only decides what the browser shows before the
 * first real request goes out.
 */
export function AuthBoundary({ children }: { children: React.ReactNode }) {
  const { data, error, isPending } = useMe()
  const location = useLocation()
  const navigate = useNavigate()
  const wasShowingLogin = useRef(false)

  useEffect(() => {
    if (isPending) return
    if (error) {
      wasShowingLogin.current = true
      rememberDeepLink(currentPath(location.pathname, location.search, location.hash))
      return
    }
    if (wasShowingLogin.current) {
      wasShowingLogin.current = false
      navigate(takeRememberedDeepLink(), { replace: true })
    }
    // location deliberately excluded: this effect reacts to the *auth* state
    // transition (pending/error), not to ordinary navigation while logged in.
  }, [isPending, error, navigate])

  if (isPending) return null
  if (error) return <Login />
  if (!data) return null
  return <>{children}</>
}
