import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthBoundary } from '../src/api/AuthBoundary'
import { buildInvitationLink } from '../src/lib/invitation-link'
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

  it('opens the invitation link the modal built on the activation form, with no session', async () => {
    // The link «رابط الدعوة» copies is opened cold by someone who has no session yet.
    // The app is on `BrowserRouter`, so the link must be a real path + query string —
    // a hash-router-shaped `/admin/users#/accept-invitation?…` leaves `pathname` at
    // `/admin/users` and lands the invitee on the login screen instead.
    fetchMock.mockResolvedValue(json({ code: 'SessionInvalid', message_ar: '', message_en: '' }, 401))
    const link = buildInvitationLink('01USER0000000000000000002', 'tok'.repeat(16))
    const url = new URL(link)
    expect(url.pathname).toBe('/accept-invitation')
    expect(url.hash).toBe('')
    expect(url.searchParams.get('u')).toBe('01USER0000000000000000002')
    expect(url.searchParams.get('t')).toBe('tok'.repeat(16))

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`${url.pathname}${url.search}`]}>
          <AuthBoundary>
            <div>محتوى التطبيق</div>
          </AuthBoundary>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('form', { name: /تفعيل الحساب/ })).toBeTruthy()
    expect(screen.queryByRole('form', { name: /تسجيل الدخول/ })).toBeNull()
    expect(screen.queryByText('محتوى التطبيق')).toBeNull()
  })
})

// ── P3-T37: a cold OFFLINE start keeps the last confirmed session (PRD §7.2, spec §2.15) ──
//
// The P3-T22 gate run's §3 item 11: «a cold offline start lands on the login screen
// (`AuthBoundary`'s `GET /auth/me` cannot confirm offline)». A tablet in Shidiya that was
// restarted cannot reach the server, and the outbox it holds is «the only copy of the day's
// attendance» (tablet-provisioning.md §7) — showing a login form it cannot submit is the
// «refuse» that §7.2 forbids. The rule (PD-446): a NETWORK failure (`ApiError.status === 0`,
// client.ts:109-116) with a principal confirmed EARLIER on this device renders the app with that
// principal; a 401 — the server SAID no — still shows the login screen and forgets the cached
// principal; a network failure with nothing cached shows the login screen as today.
const CACHED_ME_STORAGE_KEY = 'tajwal:me'

/** Node ≥ 22 defines a `localStorage` global of its own (undefined without
 *  `--localstorage-file`), and vitest's jsdom environment does not overwrite a global that
 *  already exists — so `localStorage` is `undefined` here while `sessionStorage` is jsdom's.
 *  A minimal in-memory `Storage` stands in; `vi.unstubAllGlobals()` (the file's `afterEach`)
 *  removes it. The app code itself must tolerate a missing or throwing storage (private mode). */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key) },
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
  }
}

describe('a cold offline start (P3-T37; PD-446; PRD §7.2)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
  })

  it('a confirmed session is remembered on this device once /auth/me answers', async () => {
    fetchMock.mockResolvedValue(json(ME))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    await waitFor(() => expect(screen.getByText('محتوى التطبيق')).toBeTruthy())
    await waitFor(() => expect(localStorage.getItem(CACHED_ME_STORAGE_KEY)).toBeTruthy())
    expect((JSON.parse(localStorage.getItem(CACHED_ME_STORAGE_KEY) ?? '{}') as { user?: { login?: string } }).user?.login).toBe('accountant')
  })

  it('offline (fetch rejects) with a remembered principal → the application renders, not the login form', async () => {
    localStorage.setItem(CACHED_ME_STORAGE_KEY, JSON.stringify(ME))
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    await waitFor(() => expect(screen.getByText('محتوى التطبيق')).toBeTruthy())
    expect(screen.queryByRole('form', { name: /تسجيل الدخول/ })).toBeNull()
  })

  it('offline with NOTHING remembered → the login form, as before', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    expect(await screen.findByRole('form', { name: /تسجيل الدخول/ })).toBeTruthy()
    expect(screen.queryByText('محتوى التطبيق')).toBeNull()
  })

  it('a 401 — the server said no — shows the login form AND forgets the remembered principal', async () => {
    localStorage.setItem(CACHED_ME_STORAGE_KEY, JSON.stringify(ME))
    fetchMock.mockResolvedValue(json({ code: 'SessionInvalid', message_ar: '', message_en: '' }, 401))
    wrap(
      <AuthBoundary>
        <div>محتوى التطبيق</div>
      </AuthBoundary>,
    )
    expect(await screen.findByRole('form', { name: /تسجيل الدخول/ })).toBeTruthy()
    expect(screen.queryByText('محتوى التطبيق')).toBeNull()
    await waitFor(() => expect(localStorage.getItem(CACHED_ME_STORAGE_KEY)).toBeNull())
  })
})

describe('the screen registry carries a permission per screen', () => {
  it('gives all 87 screens a permission code', () => {
    // A screen with no permission is a screen the sidebar cannot filter, which means
    // it is shown to everyone.
    const missing = SCREENS.filter((s) => !s.permission)
    expect(
      missing.map((s) => s.id),
      'every screen needs a permission before the sidebar can hide anything',
    ).toEqual([])
    // 83 → 84 in the import-template lane: the registry gains T-15.
    // 84 → 85 in R2-008 (PD-570): the registry gains A-21 «رموز الأسباب».
    // 85 → 86 with the coverage exception: the registry gains R-12 «استثناء تغطية مؤقت».
    // 86 → 87 in approval-routing P5a: the registry gains T-16 «صندوق الاعتماد».
    expect(SCREENS).toHaveLength(87)
  })

  it('uses the module.entity.action shape the permission table enforces', () => {
    for (const s of SCREENS) {
      expect(s.permission, `${s.id} — ${s.titleAr}`).toMatch(/^[a-z_]+\.[a-z_]+\.[a-z_]+$/)
    }
  })
})
