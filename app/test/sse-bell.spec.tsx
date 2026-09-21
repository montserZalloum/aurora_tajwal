import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationsResponse } from '@tajwal/contracts'
import { StatusBar } from '../src/shell/StatusBar'

/**
 * The status-bar bell over SSE — RED against today's `StatusBar.tsx` (no bell exists
 * at all yet).
 *
 * Task P6-T13s. Sources:
 *   · DECISIONS.md PD-469: "The notification bell is the app's first and only
 *     `EventSource`, on `/api/events`; job progress stays polling (PD-292). The status
 *     bar's bell subscribes once for the whole shell, invalidates the notifications
 *     query on a `{type: 'notification'}` message and bumps the badge without a
 *     reload; a `heartbeat` does nothing. PD-292's 'no EventSource in app/src' was
 *     written for T-5's progress and stands for progress [only]."
 *   · DECISIONS.md PD-292 (for contrast, T-5's progress channel — NOT this one):
 *     `t05.spec.tsx`'s own `FakeEventSource` idiom is reused here (file-local class
 *     stubbed onto `globalThis.EventSource`).
 *   · spec.md §2.11: the router "pushes `{id, kind, title}` over SSE (`/api/events`) to
 *     connected recipients."
 *   · spec.md §5: "N-1: ... the status bar's bell shows `totals.unread_count` and animates on
 *     SSE arrival."
 *   · gate.md §3 items 9–10: "N-1 for the approver shows it live without a reload" /
 *     "a new escalation ... makes it rise without a reload."
 *   · packages/contracts/src/workflow/notification.ts:56-74 — `notificationsResponseSchema
 *     {rows, total_row_count, totals: { unread_count }}; `notificationSseEventSchema {type:
 *     'notification', id, kind, title_ar, created_at}`.
 *
 * PIN NEEDED / CONTRADICTION (see report): the BRIEF's own line names the pushed SSE
 * payload as `{type:'notification', id, kind, title_ar, recipient_user_id}` — but the
 * LANDED `notificationSseEventSchema` (`notification.ts:67-73`) carries `created_at`,
 * not `recipient_user_id`, and recipient scoping is the SSE CONNECTION's own (spec
 * §2.11: "pushes ... to connected recipients" — the connection is per-recipient, the
 * payload does not re-state who it is for). This file follows the LANDED contract
 * (PD-190) and flags the brief's line as the contradiction.
 *
 * `app/src/shell/StatusBar.tsx` today renders no bell, no `useNotifications`/`unread_
 * count` read, and opens no `EventSource` — every case below fails on ITS OWN
 * assertion, never on an import error.
 */

// ── the fixture ─────────────────────────────────────────────────────────────

const ME_RESPONSE = {
  user: { id: 'U-BELL-1', login: 'bell.tester', display_name: 'مختبر الجرس' },
  realm: 'staff',
  roles: ['payroll_accountant'],
  permissions: [],
  scopes: [],
  field_visibility: {},
}

function listResponse(unreadCount: number): NotificationsResponse {
  return { rows: [], total_row_count: unreadCount, totals: { unread_count: unreadCount } }
}

const PUSHED_NOTIFICATION = {
  type: 'notification' as const,
  id: '01NOTIF00000000000SSEBELL1',
  kind: 'escalation' as const,
  title_ar: 'تصعيد وصل عبر SSE',
  created_at: '2026-08-26T10:00:00Z',
}
const HEARTBEAT_MESSAGE = { type: 'heartbeat' as const }

// ── the fetch stub (house idiom; dynamic reply per call, t05.spec.tsx's shape) ──

type Reply = { status?: number; body: unknown } | ((callIndex: number) => { status?: number; body: unknown })
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}
function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const resolved = typeof route.reply === 'function' ? route.reply(calls.length) : route.reply
      return Promise.resolve(
        new Response(JSON.stringify(resolved.body), {
          status: resolved.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `sse-bell.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * `t05.spec.tsx:455-490`'s own idiom, plus an `emit` a test can drive by hand (that
 * file never needed one — PD-292 forbids EventSource for T-5's progress — so this is
 * the first consumer of the "an `emit` a test can drive by hand" comment it left).
 */
class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instances: FakeEventSource[] = []

  readyState = FakeEventSource.OPEN
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  closeCalls = 0
  private readonly listeners = new Map<string, Set<(ev: MessageEvent) => void>>()

  readonly url: string

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, fn: (ev: MessageEvent) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)?.add(fn)
  }

  removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
    this.listeners.get(type)?.delete(fn)
  }

  close() {
    this.readyState = FakeEventSource.CLOSED
    this.closeCalls++
  }

  /** Drives a message as the server would: the default (unnamed) channel carries the
   *  JSON envelope, `data.type` distinguishing `notification` from `heartbeat`
   *  (`notificationSseEventSchema`'s own `type` field — not a named SSE event). */
  emit(data: unknown) {
    const ev = { data: JSON.stringify(data) } as MessageEvent
    this.onmessage?.(ev)
    this.listeners.get('message')?.forEach((fn) => fn(ev))
  }
}

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
})

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  const utils = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
        <StatusBar />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...utils, client }
}

function serveBell(initialUnread = 5) {
  serve('GET', /^\/api\/auth\/me(\?.*)?$/, { body: ME_RESPONSE })
  serve('GET', /^\/api\/notifications\?.*unread=true/, { body: listResponse(initialUnread) })
}

async function awaitUnreadRead() {
  try {
    await waitFor(() => expect(callsTo('GET', /\/notifications\?.*unread=true/).length).toBeGreaterThan(0), {
      timeout: 1200,
    })
  } catch {
    // the case's own assertion is the red
  }
}

// ── the bell shows the served unread_count (spec §5) ──────────────────────────

describe('the status-bar bell reads the served unread_count', () => {
  it('calls GET /api/notifications?unread=true and shows the served count, not a hardcoded/absent badge', async () => {
    serveBell(7)
    mount()
    await awaitUnreadRead()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/notifications\?.*unread=true/).length,
        'no GET /api/notifications?unread=true — StatusBar.tsx renders no bell at all today',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(screen.queryAllByText('7').length, 'the served unread_count (7) is not shown on the bell').toBeGreaterThan(0),
    )
  })
})

// ── exactly one EventSource, on /api/events (PD-469) ──────────────────────────

describe('the bell opens exactly ONE EventSource on /api/events for the whole shell', () => {
  it('opens exactly one instance, at /api/events', async () => {
    serveBell()
    mount()
    await awaitUnreadRead()

    await waitFor(() =>
      expect(
        FakeEventSource.instances.length,
        'no EventSource was opened — the bell is the app\'s first and only EventSource (PD-469) and none exists yet',
      ).toBe(1),
    )
    expect(FakeEventSource.instances[0]?.url ?? '', 'the EventSource was not opened on /api/events').toMatch(/\/api\/events$/)
  })
})

// ── a pushed notification invalidates the query, no reload (PD-469, gate.md §3.10) ─

describe('a pushed {type:"notification"} message invalidates the notifications query', () => {
  it('a second GET fires and the badge rises, without window.location.reload', async () => {
    let unread = 5
    serve('GET', /^\/api\/auth\/me(\?.*)?$/, { body: ME_RESPONSE })
    serve('GET', /^\/api\/notifications\?.*unread=true/, () => ({ body: listResponse(unread) }))
    const reloadSpy = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadSpy },
    })

    mount()
    await awaitUnreadRead()

    const before = callsTo('GET', /\/notifications\?.*unread=true/).length
    unread = 9

    try {
      FakeEventSource.instances[0]?.emit(PUSHED_NOTIFICATION)
    } catch {
      // the assertion below is the red
    }

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/notifications\?.*unread=true/).length,
          'a pushed notification message did not trigger a re-read of the notifications query',
        ).toBeGreaterThan(before),
      { timeout: 1500 },
    )
    await waitFor(() =>
      expect(screen.queryAllByText('9').length, 'the badge did not rise to the new served unread_count (9) after the push').toBeGreaterThan(0),
    )
    expect(reloadSpy, 'the badge update must happen without a page reload').not.toHaveBeenCalled()
  })
})

// ── a heartbeat message does nothing (PD-469) ─────────────────────────────────

describe('a heartbeat message is inert', () => {
  it('does not trigger a re-read or change the badge', async () => {
    serveBell(3)
    mount()
    await awaitUnreadRead()

    // A precondition, not a duplicate of the first describe block: without an actually
    // open EventSource this case would pass VACUOUSLY (emit() on `undefined` is a
    // silent no-op) — asserting the bell and the source exist first is what makes
    // "heartbeat changes nothing" a meaningful red today, not an accidental green.
    const instance = await waitFor(() => {
      const found = FakeEventSource.instances[0]
      if (!found) throw new Error('no EventSource is open — there is nothing for a heartbeat to be inert AGAINST yet')
      return found
    })
    await waitFor(() =>
      expect(screen.queryAllByText('3').length, 'the served unread_count (3) is not shown before the heartbeat').toBeGreaterThan(0),
    )

    const before = callsTo('GET', /\/notifications\?.*unread=true/).length
    instance.emit(HEARTBEAT_MESSAGE)

    // Give any (incorrect) handler a tick to react, then assert nothing changed.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(
      callsTo('GET', /\/notifications\?.*unread=true/).length,
      'a heartbeat message triggered a re-read — PD-469 says it must do nothing',
    ).toBe(before)
  })
})

// ── unmount closes the source (PD-469 — no leaked connections) ───────────────

describe('unmounting the shell closes the EventSource', () => {
  it('calls close() on the open instance', async () => {
    serveBell()
    const { unmount } = mount()
    await awaitUnreadRead()

    const instance = await waitFor(() => {
      const found = FakeEventSource.instances[0]
      if (!found) throw new Error('no EventSource instance was opened to close')
      return found
    })

    unmount()

    expect(instance.closeCalls, 'unmounting StatusBar never closed its EventSource — a leaked SSE connection per navigation').toBeGreaterThan(0)
    expect(instance.readyState).toBe(FakeEventSource.CLOSED)
  })
})
