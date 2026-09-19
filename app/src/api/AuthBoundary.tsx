import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from './client'
import { ME_QUERY_KEY, clearCachedMe, readCachedMe, useMe } from './auth'
import Login from '../pages/Login'
import AcceptInvitation from '../pages/AcceptInvitation'
import { ACCEPT_INVITATION_PATH } from '../lib/invitation-link'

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
 * Five states, checked in this order:
 *   - the URL is an invitation link (`ACCEPT_INVITATION_PATH`) → render
 *     `AcceptInvitation`, whatever the session says. `POST /users/{id}/accept-invitation`
 *     is `@Public()`: the visitor has no session yet, by definition, and this is not a
 *     denied deep link (nothing is remembered for after login — an invitation is
 *     one-time and unrelated to whatever an already-known user was trying to reach).
 *   - session unknown yet → render nothing (no flash of the shell/nav taxonomy
 *     to a visitor who has not logged in).
 *   - no valid session (401/403, or any other failure to confirm one) → render
 *     the login screen in place of the app, remembering the deep link that was
 *     denied.
 *   - session confirmed → render the app, and if a deep link was parked,
 *     return to it instead of the home screen.
 *   - PD-446: a NETWORK failure (`ApiError.status === 0` — the request never
 *     reached the server) while a principal from an earlier successful
 *     `/auth/me` is remembered on this device (`auth.ts`'s `readCachedMe`) →
 *     seed it into the `['auth','me']` query cache and render the app, same as
 *     a confirmed session. A cold OFFLINE start on a tablet that was restarted
 *     in Shidiya must not land on a login form it cannot submit (PRD §7.2
 *     «degrade, never refuse»). A 401/403 — the server SAID no — still shows
 *     the login screen and forgets the remembered principal.
 *
 * This is not the security boundary — the API is (spec §5's own words about the
 * sidebar apply here too; PD-446 repeats it) — it only decides what the browser
 * shows before the first real request goes out. The offline branch above
 * renders a principal the server confirmed EARLIER; every request the app then
 * makes is still refused by the server if the session has actually expired —
 * the outbox replay is what would be refused, not this screen.
 */
export function AuthBoundary({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const { data, error, isPending } = useMe()
  const location = useLocation()
  const navigate = useNavigate()
  const wasShowingLogin = useRef(false)

  const isNetworkFailure = error instanceof ApiError && error.status === 0
  const cachedPrincipal = isNetworkFailure ? readCachedMe() : null
  // A visitor with no session yet, by definition — `POST /users/{id}/accept-invitation`
  // is `@Public()`. Not a "deep link denied" (nothing here is remembered for after
  // login: an invitation link is one-time and unrelated to whatever page a returning,
  // already-known user was trying to reach).
  const isAcceptInvitation = location.pathname === ACCEPT_INVITATION_PATH

  useEffect(() => {
    if (isAcceptInvitation) return
    if (isPending) return
    if (isNetworkFailure) {
      const cached = readCachedMe()
      if (cached) {
        // PD-446: seed the cache so every OTHER `useMe()` consumer in the tree
        // (sidebar, status bar, …) sees the same remembered principal.
        queryClient.setQueryData(ME_QUERY_KEY, cached)
        if (wasShowingLogin.current) {
          wasShowingLogin.current = false
          navigate(takeRememberedDeepLink(), { replace: true })
        }
        return
      }
    }
    if (error) {
      if (error.isUnauthenticated || error.status === 403) {
        // The server said no — a remembered principal from a different session
        // would be a false «offline but still logged in» on the next network drop.
        clearCachedMe()
      }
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
  }, [isPending, error, navigate, isNetworkFailure, queryClient])

  if (isAcceptInvitation) return <AcceptInvitation />
  if (isPending) return null
  if (error) {
    if (isNetworkFailure && cachedPrincipal) return <>{children}</>
    return <Login />
  }
  if (!data) return null
  return <>{children}</>
}
