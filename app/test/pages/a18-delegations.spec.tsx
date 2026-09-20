import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegationRow } from '@tajwal/contracts'
import A18ExternalUsers from '../../src/pages/admin/A18ExternalUsers'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P6-T12s (lane A) — A-18's DELEGATIONS TAB against the phase-6 workflow surface.
 * TESTS ONLY (brief P6-T12s.md). The REPS tab and the read-only `GET /delegations`
 * list are already wired and green (`a18.spec.tsx`, phase 1 / P1-T14) — this file is
 * RED only where phase 6 adds behaviour the delegations tab does not have today:
 * create, end-early (revoke) and a status that tells upcoming/active/ended apart.
 * `A18ExternalUsers.tsx`'s delegations tab today is READ-ONLY BY DESIGN (its own
 * header comment: "spec §8's deviation row… nothing consults it… the tab offers no
 * verb at all") — phase 6 is exactly what lifts that.
 *
 * PINS.
 *   `GET /delegations?scope=` — `delegationsQuerySchema` (`packages/contracts/src/
 *   users.ts:449-452`) is `z.strictObject({scope: id.optional()})`. NOTE: it has no
 *   `active` field — an `?active=` query param is NOT part of the landed contract
 *   despite the brief's `GET /api/delegations?scope=&active=` (reported below); this
 *   file asserts the READ contract as landed and derives active/upcoming/ended status
 *   CLIENT-SIDE from `from_date`/`to_date`/`revoked_at`, which the row already carries.
 *   `POST /delegations` — `createDelegationSchema` (`users.ts:399-428`):
 *     `{from_user_id, to_user_id, scope_ref, station_id, from_date, to_date, reason}`.
 *   `POST /delegations/{id}/revoke {reason}` — `revokeDelegationSchema` (`users.ts:436-
 *   439`), `DelegationController.revoke` (`delegation.controller.ts`) — NEVER a DELETE.
 *   `DelegationCrossesRealm` 422 — `errors.ts:427-428`.
 *   The delegator's own scopes: `GET /auth/me` → `MeResponse.scopes:
 *   Array<{kind,ref}>` (`api/src/kernel/iam/index.ts:188-195`, mirrored in
 *   `app/src/api/auth.ts`'s `useMe()`) — the self-service creation path
 *   (`iam.delegation.create_own`, `delegation.controller.ts`'s own comment: "a
 *   delegator covering their own absence needs no admin") makes the session's own
 *   `me.scopes` the natural source for "the delegator's own scopes", since `GET
 *   /users` (list) does not carry a per-row scope answer the picker could bind to
 *   for the CURRENT session without a second by-id read that does not exist
 *   (`user.controller.ts` has no `GET /users/{id}`).
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164) — mirrors `a18.spec.tsx`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A18 = screenDef('A-18')

const HR = '01USER0000000000000000HR1'
const FROM_USER = '01USER00000000000000SESS1'
const TO_USER = '01USER00000000000000PEER1'

// NOTE: none of the three reasons/display names below may contain the words this file's
// own status regex looks for (قادم/لم يبدأ/منتهٍ/منتهية/انتهت/ينتهي) — the CURRENT page
// renders `reason`/`from_display_name` verbatim, and an accidental hit there would pass
// the "distinct status" assertion for the wrong reason (a free-text echo, not a computed
// status). Caught by a first draft of this file actually doing that.
const DLG_ACTIVE: DelegationRow = {
  id: '01DLG0000000000000A18AC1', from_user_id: FROM_USER, from_display_name: 'فادي جاري',
  to_user_id: TO_USER, to_display_name: 'زميل التفويض', scope_ref: '01SITE00000000000A18SC1',
  station_id: null, from_date: '2026-09-01', to_date: '2026-09-30', reason: 'تغطية نوبة إضافية بسبب سفر المسؤول',
  created_by: HR, created_at: '2026-08-24T12:00:00.000Z', revoked_at: null, revoked_by: null, revoked_reason: null,
}
const DLG_UPCOMING: DelegationRow = {
  id: '01DLG0000000000000A18UP1', from_user_id: FROM_USER, from_display_name: 'فادي جاري',
  to_user_id: TO_USER, to_display_name: 'زميل التفويض', scope_ref: '01SITE00000000000A18SC1',
  station_id: null, from_date: '2030-01-01', to_date: '2030-01-10', reason: 'تغطية اجتماعات خارجية مجدولة',
  created_by: HR, created_at: '2026-08-24T12:00:00.000Z', revoked_at: null, revoked_by: null, revoked_reason: null,
}
const DLG_ENDED: DelegationRow = {
  id: '01DLG0000000000000A18EN1', from_user_id: FROM_USER, from_display_name: 'فادي جاري',
  to_user_id: TO_USER, to_display_name: 'زميل التفويض', scope_ref: '01SITE00000000000A18SC1',
  station_id: null, from_date: '2020-01-01', to_date: '2020-01-10', reason: 'تغطية عارضة لزيارة ميدانية سابقة',
  created_by: HR, created_at: '2019-12-24T12:00:00.000Z', revoked_at: null, revoked_by: null, revoked_reason: null,
}
const DELEGATIONS: DelegationRow[] = [DLG_ACTIVE, DLG_UPCOMING, DLG_ENDED]

const ME = {
  user: { id: FROM_USER, login: 'U-201', display_name: 'فادي جاري' },
  realm: 'staff',
  roles: ['site_supervisor'],
  permissions: ['iam.delegation.read', 'iam.delegation.create_own', 'iam.delegation.revoke'],
  scopes: [
    { kind: 'department', ref: '01DEPT0000000000A18OWN1' },
    { kind: 'site', ref: '01SITE00000000000A18OWN2' },
  ],
  field_visibility: {},
}
// Never served through me.scopes — must not appear as a scope-picker option.
const FOREIGN_SCOPE_REF = '01SITE00000000000A18FOREIGN'

const DELEGATION_CROSSES_REALM = {
  code: 'DelegationCrossesRealm',
  message_ar: 'لا يجوز تفويض بين حساب داخلي وحساب خارجي',
  message_en: 'a delegation may not cross realms',
  details: { field: 'to_user_id' },
  trace_id: '01TRACE00000000000000A18D',
}

// ── the fetch stub (PD-164, mirrors a18.spec.tsx) ────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply) }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let fetchMock: ReturnType<typeof vi.fn>

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a18-delegations.spec.tsx has no route for ${method} ${url}`,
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
  vi.useRealTimers()
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

function serveBase() {
  serve('GET', /^\/api\/users\/external(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/users(\?|$)/, { body: { rows: [{ id: TO_USER, login: 'U-202', display_name: 'زميل التفويض' }], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/clients(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/sites(\?|$)/, { body: { rows: [{ id: '01SITE00000000000A18OWN2', name_ar: 'موقع التفويض' }], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/departments(\?|$)/, { body: { rows: [{ id: '01DEPT0000000000A18OWN1', name_ar: 'قسم التفويض' }], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/work-packages(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/roles(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/delegations(\?|$)/, { body: { rows: DELEGATIONS, total_row_count: DELEGATIONS.length, totals: {} } })
  serve('GET', /^\/api\/auth\/me$/, { body: ME })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A18.path]}>
        <A18ExternalUsers screen={A18} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

function openDelegationsTab() {
  if (!clickIf(/التفويضات/)) throw new Error('A-18 offers no delegations tab')
}

function fieldByLabel(regex: RegExp): HTMLElement | null {
  return (
    (Array.from(document.querySelectorAll('[aria-label]')).find((el) =>
      regex.test(el.getAttribute('aria-label') ?? ''),
    ) as HTMLElement | undefined) ?? null
  )
}

function chooseSearchSelect(field: HTMLElement, label: RegExp) {
  fireEvent.focus(field)
  const option = screen.queryAllByRole('option').find((candidate) => label.test(candidate.textContent ?? ''))
  if (!option) throw new Error(`no SearchSelect option matched ${label}`)
  fireEvent.click(option)
}

// ── the read: status tells active/upcoming/ended apart (spec §4, §5) ────────

describe('A-18 delegations tab reads GET /api/delegations?scope= with the landed contract (no active= param)', () => {
  it('derives active/upcoming/ended from from_date/to_date/revoked_at — not a flat «مسجَّل» for every non-revoked row', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    serveBase()
    mount()
    await settle()
    openDelegationsTab()
    await settle()

    await waitFor(() => {
      const reads = callsTo('GET', /^\/api\/delegations(\?.*)?$/)
      if (reads.length === 0) throw new Error('A-18 never called GET /delegations')
      const url = new URL(reads[0].url, 'http://a18.test')
      expect(url.searchParams.has('active'), 'A-18 sent an active= filter delegationsQuerySchema does not accept').toBe(false)
    })

    const text = document.body.textContent ?? ''
    expect(
      /قادم|لم يبدأ|منتهٍ|منتهية|انتهت|ينتهي/.test(text),
      'no distinct upcoming/ended status renders — every non-revoked delegation still shows the same «مسجَّل» regardless of its dates',
    ).toBe(true)
    expect(text, "the removed INITIAL_DELEGATIONS fake constant's row still renders").not.toContain('U-114')
  })
})

// ── the create modal (spec §4, §5 — new in phase 6) ─────────────────────────

describe('A-18 the delegations tab gains a create-delegation control (spec §5 — phase 6 lifts the read-only tab)', () => {
  function openCreate(): void {
    if (!clickIf(/تفويض جديد|إنشاء تفويض|إضافة تفويض|تفويض ممثل/)) {
      throw new Error('A-18 delegations tab offers no create-delegation control — it is still read-only (its own callout: «بلا أي إجراء حتى المرحلة 6»)')
    }
  }

  it('posts POST /delegations with exactly createDelegationSchema\'s seven fields', async () => {
    serveBase()
    serve('POST', /^\/api\/delegations$/, { body: { ...DLG_ACTIVE, id: '01DLG0000000000000A18NEW' } })
    mount()
    await settle()
    openDelegationsTab()
    await settle()
    openCreate()
    await settle()

    const toField = fieldByLabel(/إلى \(المفوَّض إليه\)|المفوَّض إليه|إلى:/)
    const scopeField = fieldByLabel(/النطاق/)
    const fromDateField = fieldByLabel(/من تاريخ|من:/)
    const toDateField = fieldByLabel(/إلى تاريخ|حتى تاريخ/)
    const reasonField = fieldByLabel(/السبب/)
    if (!toField || !scopeField || !fromDateField || !toDateField || !reasonField) {
      throw new Error(
        `the create-delegation modal is missing a required field (to_user=${!!toField}, scope=${!!scopeField}, from_date=${!!fromDateField}, to_date=${!!toDateField}, reason=${!!reasonField})`,
      )
    }
    chooseSearchSelect(toField, /زميل التفويض/)
    chooseSearchSelect(scopeField, /قسم التفويض/)
    fireEvent.change(fromDateField, { target: { value: '2026-10-01' } })
    fireEvent.change(toDateField, { target: { value: '2026-10-05' } })
    fireEvent.change(reasonField, { target: { value: 'إجازة قصيرة لتغطية الموقع' } })
    if (!clickIf(/إرسال|حفظ|تأكيد/)) throw new Error('the create-delegation modal offers no submit control')

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/delegations$/).length === 0) throw new Error('the create-delegation form never reached POST /delegations')
    })
    const body = bodyOf(callsTo('POST', /^\/api\/delegations$/)[0])
    expect(Object.keys(body).sort(), 'the create body is not createDelegationSchema').toEqual(
      ['from_date', 'from_user_id', 'reason', 'scope_ref', 'station_id', 'to_date', 'to_user_id'],
    )
  })

  it('shows a 422 DelegationCrossesRealm verbatim on the field it names', async () => {
    serveBase()
    serve('POST', /^\/api\/delegations$/, { status: 422, body: DELEGATION_CROSSES_REALM })
    mount()
    await settle()
    openDelegationsTab()
    await settle()
    openCreate()
    await settle()

    const toField = fieldByLabel(/إلى \(المفوَّض إليه\)|المفوَّض إليه|إلى:/)
    const scopeField = fieldByLabel(/النطاق/)
    const fromDateField = fieldByLabel(/من تاريخ|من:/)
    const toDateField = fieldByLabel(/إلى تاريخ|حتى تاريخ/)
    const reasonField = fieldByLabel(/السبب/)
    if (!toField || !scopeField || !fromDateField || !toDateField || !reasonField) {
      throw new Error('the create-delegation modal is missing a required field')
    }
    chooseSearchSelect(toField, /زميل التفويض/)
    chooseSearchSelect(scopeField, /قسم التفويض/)
    fireEvent.change(fromDateField, { target: { value: '2026-10-01' } })
    fireEvent.change(toDateField, { target: { value: '2026-10-05' } })
    fireEvent.change(reasonField, { target: { value: 'محاولة تفويض عبر واقع مختلف' } })
    if (!clickIf(/إرسال|حفظ|تأكيد/)) throw new Error('the create-delegation modal offers no submit control')

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/delegations$/).length === 0) throw new Error('no POST reached the server')
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the 422 DelegationCrossesRealm message_ar was swallowed').toContain(DELEGATION_CROSSES_REALM.message_ar),
    )
  })

  it('offers only the delegator\'s own served scopes (from GET /auth/me), never an invented list', async () => {
    serveBase()
    mount()
    await settle()
    openDelegationsTab()
    await settle()
    openCreate()
    await settle()

    const scopeField = fieldByLabel(/النطاق/)
    if (!scopeField) throw new Error('the create-delegation modal offers no scope picker')
    fireEvent.focus(scopeField)
    const options = screen.queryAllByRole('option').map((option) => option.textContent ?? '')
    expect(options.some((text) => text.includes('قسم التفويض')), 'the department scope is not named in the picker').toBe(true)
    expect(options.some((text) => text.includes('موقع التفويض')), 'the site scope is not named in the picker').toBe(true)
    expect(options.some((text) => text.includes('قسم التفويض')), 'the served department is not offered by name').toBe(true)
    expect(options.some((text) => text.includes('موقع التفويض')), 'the served site is not offered by name').toBe(true)
    expect(options.some((text) => text.includes('01DEPT0000000000A18OWN1')), 'the department id leaked into the scope picker').toBe(false)
    expect(options.some((text) => text.includes('01SITE00000000000A18OWN2')), 'the site id leaked into the scope picker').toBe(false)
    expect(options.some((text) => text.includes(FOREIGN_SCOPE_REF)), 'the scope picker offers a scope the delegator was never served').toBe(false)
  })
})

// ── end early: revoke, never DELETE (spec §4) ────────────────────────────────

describe('A-18 «end early» posts POST /delegations/{id}/revoke {reason} — never a DELETE', () => {
  it('opens a reason prompt and posts the revoke route', async () => {
    serveBase()
    serve('POST', new RegExp(`^/api/delegations/${DLG_ACTIVE.id}/revoke$`), { body: { ...DLG_ACTIVE, revoked_at: '2026-09-19T00:00:00.000Z', revoked_by: HR, revoked_reason: 'انتهى العمل عليه مبكراً' } })
    mount()
    await settle()
    openDelegationsTab()
    await settle()

    if (!clickIf(/إنهاء مبكر|سحب التفويض|إنهاء التفويض|سحب/)) {
      throw new Error('A-18 delegations tab offers no «end early» / revoke control')
    }
    await settle()
    const reasonField = fieldByLabel(/سبب/)
    if (!reasonField) throw new Error('the revoke dialog offers no reason control')
    fireEvent.change(reasonField, { target: { value: 'انتهى العمل عليه مبكراً' } })
    if (!clickIf(/تأكيد|إنهاء|سحب/)) throw new Error('the revoke dialog offers no confirm control')

    await waitFor(() => {
      if (callsTo('POST', new RegExp(`^/api/delegations/${DLG_ACTIVE.id}/revoke$`)).length === 0) {
        throw new Error('«end early» never reached POST /delegations/{id}/revoke')
      }
    })
    expect(callsTo('DELETE', /\/api\/delegations\//).length, 'a delegation was DELETEd rather than revoked — revocation must be archival').toBe(0)
    const body = bodyOf(callsTo('POST', new RegExp(`^/api/delegations/${DLG_ACTIVE.id}/revoke$`))[0])
    expect(Object.keys(body), 'the revoke body is not revokeDelegationSchema {reason}').toEqual(['reason'])
  })
})
