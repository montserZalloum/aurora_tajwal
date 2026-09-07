import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthBoundary } from '../src/api/AuthBoundary'
import { SCREENS } from '../src/nav/screens'

/**
 * The auth boundary and the permission-driven navigation (spec §5).
 *
 * The shell bootstraps from `GET /api/auth/me`, and everything downstream depends on
 * that one call: which screens appear in the sidebar, whose name is in the status
 * bar, whether a deep link opens or bounces to a login form.
 *
 * The rule that matters is the sidebar's. It shows only screens the user's
 * permissions allow, and it is NOT the security boundary — the API is. But a
 * supervisor who can see «تشغيل الرواتب» in the menu and gets a 403 on click has
 * been told something false about their own job, and will ask why. The menu is a
 * promise; this test is that the promise is kept.
 *
 * Written red in P0-T04; made green by P0-T11.
 */

const ME = {
  user: { id: '01USER0000000000000000001', login: 'accountant', display_name: 'محاسب الرواتب' },
  realm: 'staff' as const,
  roles: ['payroll_accountant'],
  permissions: ['rules.rule_set.read', 'audit.audit_event.read'],
  scopes: [{ kind: 'legal_entity', ref: 'TAJWAL' }],
  field_visibility: {},
}

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('the auth boundary', () => {
  it('renders the application once /auth/me answers', async () => {
    fetchMock.mockResolvedValue(json(ME))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    await waitFor(() => expect(screen.getByText('محتوى التطبيق')).toBeTruthy())
  })

  it('shows the login screen when /auth/me returns 401, not an error page', async () => {
    fetchMock.mockResolvedValue(json({ code: 'SessionInvalid', message_ar: '', message_en: '' }, 401))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    await waitFor(() => expect(screen.queryByText('محتوى التطبيق')).toBeNull())
    // An unauthenticated visitor is not an error condition; it is the ordinary
    // first second of every working day.
    expect(await screen.findByRole('form', { name: /تسجيل الدخول/ })).toBeTruthy()
  })

  it('does not flash the application before the session is known', async () => {
    let settle: (value: Response) => void = () => {}
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        settle = resolve
      }),
    )
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    // Rendering the shell first and hiding it a moment later leaks the navigation
    // taxonomy to someone who has not logged in.
    expect(screen.queryByText('محتوى التطبيق')).toBeNull()
    settle(json(ME))
    await waitFor(() => expect(screen.getByText('محتوى التطبيق')).toBeTruthy())
  })

  it('remembers the deep link and returns to it after login', async () => {
    fetchMock.mockResolvedValue(json({ code: 'SessionInvalid', message_ar: '', message_en: '' }, 401))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    await screen.findByRole('form', { name: /تسجيل الدخول/ })
    // gate.md §3.8: open a deep link, get the login screen, log in, land on the
    // deep link — not on the home page having lost where you were going.
    expect(sessionStorage.getItem('tajwal:after-login')).toBeTruthy()
  })
})

describe('the screen registry carries a permission per screen', () => {
  it('gives all 82 screens a permission code', () => {
    // A screen with no permission is a screen the sidebar cannot filter, which means
    // it is shown to everyone.
    const missing = SCREENS.filter((s) => !s.permission)
    expect(
      missing.map((s) => s.id),
      'every screen needs a permission before the sidebar can hide anything',
    ).toEqual([])
    expect(SCREENS).toHaveLength(82)
  })

  it('uses the module.entity.action shape the permission table enforces', () => {
    for (const s of SCREENS) {
      expect(s.permission, `${s.id} — ${s.titleAr}`).toMatch(/^[a-z_]+\.[a-z_]+\.[a-z_]+$/)
    }
  })
})
