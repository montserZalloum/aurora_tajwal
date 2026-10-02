import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationRow, NotificationsResponse } from '@tajwal/contracts'
import N01Notifications from '../../src/pages/portal/N01Notifications'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * N-1 «مركز الإشعارات» — RED against today's prototype (`N01Notifications.tsx`).
 *
 * Task P6-T13s. Sources:
 *   · spec.md §2.11: "each producer calls `notify(kind, entity, recipients | role
 *     WithinScope, payload)` ... pushes `{id, kind, title}` over SSE."
 *   · spec.md §4: `GET /notifications?unread=&kind=` · `POST /notifications/{id}/read`
 *     · `POST /notifications/read-all` | "list with `total_row_count`, `totals.unread_count`".
 *   · spec.md §5: "**N-1**: list with kind and read filters bound to
 *     `useNotifications`; mark read / read all; drawer deep-links to the entity; the
 *     status bar's bell shows `totals.unread_count` and animates on SSE arrival."
 *   · packages/contracts/src/workflow/notification.ts:18-62 — `notificationRowSchema`
 *     (`kind`, `title_ar`, `body_ar`, `entity_type`, `entity_id`, `link`, `read_at`);
 *     `notificationsQuerySchema {unread, kind, page, limit}`; `notificationsResponseSchema
 *     {rows, total_row_count, totals: { unread_count }}` — "the status bar's bell count — always
 *     over the WHOLE set, never the page (INV-9)".
 *   · packages/contracts/src/workflow/enums.ts:80-103 — `NOTIFICATION_KINDS`, the
 *     FOURTEEN real (English, ASCII) kind codes — NOT the prototype's seven Arabic
 *     `NOTIF_KINDS` strings (`N01Notifications.tsx:21-25`).
 *
 * PIN NEEDED (see report): spec §4 names no `GET /notifications/{id}` or a dedicated
 * per-row "mark read" endpoint distinct from the row click — `POST /notifications/
 * {id}/read` is the only per-row write, so this file treats "«تحديد كمقروء»" as
 * whatever control marks ONE row read (today: clicking the row itself, via `openItem`).
 *
 * Today's prototype builds `ALL_NOTIFICATIONS` from `buildNotifications()` (seed-data
 * fan-out, deterministic `seeded(90210)`) and mutates local `useState` — no `fetch`
 * leaves the browser.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const N1 = screenDef('N-1')

// ── the fixture ─────────────────────────────────────────────────────────────

const ROW_UNREAD_ID = '01NOTIF00000000000N01RW01'
const ROW_READ_ID = '01NOTIF00000000000N01RW02'
const ROW_ESCALATION_ID = '01NOTIF00000000000N01RW03'
const ROW_LINK = '/attendance/records/01AREC00000000000N01TGT1'

function notification(over: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: ROW_UNREAD_ID,
    legal_entity_id: 'TAJWAL',
    recipient_user_id: 'U-N01-SELF',
    kind: 'assignment',
    severity: 'info',
    title_ar: 'إسناد بند طابور اختباري',
    body_ar: 'تفصيل إشعار اختباري للإسناد',
    entity_type: 'review_queue_item',
    entity_id: '01QUEUE0000000000N01QI01',
    link: ROW_LINK,
    created_at: '2026-08-26T09:00:00Z',
    read_at: null,
    dedupe_key: 'n01-test-dedupe-1',
    source_ref: null,
    ...over,
  }
}

const ROW_UNREAD = notification()
const ROW_READ = notification({
  id: ROW_READ_ID,
  kind: 'rejection',
  title_ar: 'رفض اعتماد اختباري',
  read_at: '2026-08-25T10:00:00Z',
  dedupe_key: 'n01-test-dedupe-2',
})
const ROW_ESCALATION = notification({
  id: ROW_ESCALATION_ID,
  kind: 'escalation',
  title_ar: 'تصعيد اختباري',
  dedupe_key: 'n01-test-dedupe-3',
})

/** An in-app deep link — the API lane's `/employee/field-onboarding?draft=<id>` shape. */
const ROW_DEEP_LINK = notification({
  link: '/employee/field-onboarding?draft=D1',
  title_ar: 'مسودة بانتظار الاعتماد',
})
const ROW_APPROVAL_CHANGED = notification({
  kind: 'approval_changed',
  entity_type: 'daily_sheet',
  entity_id: '01SHEET00000000000N01TGT1',
  link: '/attendance/approval-inbox?sheet_id=01SHEET00000000000N01TGT1',
  title_ar: 'تغيّر كشف بعد إرساله',
})

const LIST_RESPONSE: NotificationsResponse = {
  rows: [ROW_UNREAD, ROW_READ, ROW_ESCALATION],
  total_row_count: 200, // NOT rows.length (3) — INV-9
  totals: { unread_count: 42 }, // NOT the unread rows.length (2) — INV-9's own words
}

// ── the fetch stub (house idiom) ──────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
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
  lastLocation = ''
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      return Promise.resolve(
        new Response(JSON.stringify(route.reply.body), {
          status: route.reply.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `n01.spec.tsx has no route for ${method} ${url}`,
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

function serveN1(list: NotificationsResponse = LIST_RESPONSE) {
  serve('GET', /^\/api\/notifications(\?.*)?$/, { body: list })
  serve('POST', new RegExp(`^/api/notifications/${ROW_UNREAD_ID}/read$`), { body: { ...ROW_UNREAD, read_at: '2026-08-26T09:05:00Z' } })
  serve('POST', /^\/api\/notifications\/read-all$/, { status: 200, body: { updated: 2 } })
}

/** The URL, observed from inside the router — the deep-link case's whole subject. */
let lastLocation = ''

function LocationProbe() {
  const location = useLocation()
  lastLocation = `${location.pathname}${location.search}`
  return null
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[N1.path]}>
        <LocationProbe />
        <N01Notifications screen={N1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function awaitListRead() {
  try {
    await waitFor(() => expect(callsTo('GET', /\/notifications(\?|$)/).length).toBeGreaterThan(0), { timeout: 1200 })
  } catch {
    // the case's own assertion is the red
  }
}

// ── the list read (spec §4, §5) ────────────────────────────────────────────────

describe('N-1 reads GET /api/notifications?unread=&kind=, not buildNotifications()', () => {
  it('renders the served rows and the server\'s total_row_count/unread_count, not rows.length', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/notifications(\?|$)/).length,
        'no GET /api/notifications — the page still renders buildNotifications() (seeded(90210))',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(screen.queryAllByText(ROW_UNREAD.title_ar).length, 'the served row title_ar is not shown').toBeGreaterThan(0),
    )
    // INV-9: unread_count/total_row_count are SERVER numbers, distinct from the 3 served rows.
    await waitFor(() =>
      expect(screen.queryAllByText('42').length, 'the served unread_count (42) is not shown — the badge is still items.filter(...).length').toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText('200').length,
      'the served total_row_count (200) is not shown — the count is still items.length',
    ).toBeGreaterThan(0)
  })

  it('never renders the prototype\'s demo notification ids (NTF-####)', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() =>
      expect(
        screen.queryAllByText(ROW_UNREAD.title_ar).length,
        'the served row never rendered — the page never called GET /api/notifications',
      ).toBeGreaterThan(0),
    )
    expect(
      document.body.textContent ?? '',
      'a demo notification id (NTF-####, buildNotifications()\'s own scheme) is still on screen',
    ).not.toMatch(/NTF-\d{4}/)
    expect(document.body.textContent ?? '').not.toContain('§4.11')
  })
})

// ── kind and read filters change the query string (spec §5) ─────────────────

describe('N-1 filters change the served query, not a local array filter', () => {
  it('the kind filter sends a real NOTIFICATION_KINDS code (e.g. "escalation"), not the demo Arabic string', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() => {
      const select = document.querySelector('select')
      if (!select) throw new Error('no kind-filter <select> rendered yet')
      fireEvent.change(select, { target: { value: 'escalation' } })
    })

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/notifications\?.*kind=escalation/).length,
          'no GET /api/notifications?kind=escalation — the kind filter is still a local NOTIF_KINDS Arabic-string filter',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
  })

  it('the read filter sends unread=true, not a local read-flag filter', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() => {
      const unreadOption = screen.queryAllByText('غير مقروء').find((el) => el.closest('button'))
      if (!unreadOption) throw new Error('no «غير مقروء» filter control rendered yet')
      fireEvent.click(unreadOption.closest('button') ?? unreadOption)
    })

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/notifications\?.*unread=true/).length,
          'no GET /api/notifications?unread=true — the read filter is still local (readFilter state)',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
  })
})

// ── mark one read / mark all read (spec §4, §5) ──────────────────────────────

describe('N-1 mark-read posts to the server, not local useState', () => {
  it('marking one notification read posts POST /api/notifications/{id}/read', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() => {
      const row = screen.queryAllByText(ROW_UNREAD.title_ar).find((el) => el.closest('button'))
      if (!row) throw new Error('no served row rendered yet for the served title_ar')
      fireEvent.click(row.closest('button') ?? row)
    })

    await waitFor(
      () =>
        expect(
          callsTo('POST', new RegExp(`/notifications/${ROW_UNREAD_ID}/read$`)).length,
          'no POST /api/notifications/{id}/read — opening/reading a row still only flips local useState (openItem)',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
  })

  it('«تحديد الكل كمقروء» posts POST /api/notifications/read-all and the badge re-reads', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() => {
      const markAll = screen.queryAllByRole('button').find((el) => /تحديد الكل كمقروء|قراءة الكل/.test(el.textContent ?? ''))
      if (!markAll) throw new Error('no «تحديد الكل كمقروء» control rendered yet')
      fireEvent.click(markAll)
    })

    await waitFor(
      () =>
        expect(
          callsTo('POST', /\/notifications\/read-all$/).length,
          'no POST /api/notifications/read-all — «تحديد الكل كمقروء» still mutates local useState only',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    await waitFor(() =>
      expect(
        callsTo('GET', /\/notifications(\?|$)/).length,
        'read-all must re-read the list so the badge count comes from the server again, without a reload',
      ).toBeGreaterThan(1),
    )
  })
})

// ── the drawer deep-links to the row's own `link` (spec §5) ──────────────────

describe('N-1 drawer deep-links to the served row\'s link field', () => {
  it('exposes the served link, not just a close button', async () => {
    serveN1()
    mount()
    await awaitListRead()

    await waitFor(() => {
      const row = screen.queryAllByText(ROW_UNREAD.title_ar).find((el) => el.closest('button'))
      if (!row) throw new Error('no served row rendered yet for the served title_ar')
      fireEvent.click(row.closest('button') ?? row)
    })

    await waitFor(() => {
      const link = document.querySelector(`a[href="${ROW_LINK}"], a[href="/api${ROW_LINK}"]`)
      const dataLink = document.querySelector(`[data-link="${ROW_LINK}"]`)
      expect(
        link || dataLink,
        `the drawer never exposes the served row's link ("${ROW_LINK}") — its footer button only closes (onClick={() => setSelected(null)})`,
      ).toBeTruthy()
    })
    expect(document.body.textContent).toContain('بند طابور المراجعة')
  })
})

// ── an in-app link must not leave the SPA (the `?draft=` deep link) ──────────

describe('N-1 navigates in-app links through the router', () => {
  it('routes an `/employee/field-onboarding?draft=` link to that exact location', async () => {
    // A plain `<a href>` on an internal path does a FULL document load and throws away
    // the SPA session (and the `?draft=` query with it). The centre has to hand an
    // in-app path to react-router; only an absolute/external URL stays a bare anchor.
    serveN1({ rows: [ROW_DEEP_LINK], total_row_count: 1, totals: { unread_count: 1 } })
    mount()
    await awaitListRead()

    await waitFor(() => {
      const row = screen.queryAllByText(ROW_DEEP_LINK.title_ar).find((el) => el.closest('button'))
      if (!row) throw new Error('no served row rendered yet for the deep-link notification')
      fireEvent.click(row.closest('button') ?? row)
    })

    await waitFor(() => {
      const link = document.querySelector(`[data-link="${ROW_DEEP_LINK.link}"]`)
      if (!link) throw new Error('the drawer never exposes the deep link')
      fireEvent.click(link)
    })

    await waitFor(() =>
      expect(
        lastLocation,
        'the in-app link did not navigate the router to the exact draft location',
      ).toBe(ROW_DEEP_LINK.link),
    )
  })

  it('routes approval_changed to the T-16 sheet named by the producer', async () => {
    serveN1({ rows: [ROW_APPROVAL_CHANGED], total_row_count: 1, totals: { unread_count: 1 } })
    mount()
    await awaitListRead()
    await waitFor(() => {
      const row = screen.queryAllByText(ROW_APPROVAL_CHANGED.title_ar).find((el) => el.closest('button'))
      if (!row) throw new Error('the changed-approval notification did not render')
      fireEvent.click(row.closest('button') ?? row)
    })
    const link = await screen.findByText('الانتقال إلى المرجع')
    fireEvent.click(link)
    await waitFor(() => expect(lastLocation).toBe(ROW_APPROVAL_CHANGED.link))
  })
})
