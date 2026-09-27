import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A21ReasonCodes from '../../src/pages/admin/A21ReasonCodes'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import type { ReasonCodeRow } from '../../src/api/identity'

/**
 * A-21 «رموز الأسباب» — R2-008 (rules-engine QA run 02, PD-570).
 *
 * `reason_code` (migration 0004) has had `GET/POST /reason-codes` and the
 * `audit.reason_code.read`/`.create` permission pair (`matrix.ts:808,814`) since
 * phase 0; no screen ever read or wrote them, so A-17's `overtime_authorization`
 * select was permanently empty with no way for anyone to fill it. This is that
 * screen's own file, the same `vi.stubGlobal('fetch', …)` convention every landed
 * page spec shares (`a06.spec.tsx`, `a17.spec.tsx`).
 *
 * What this file owns: the list renders the server's rows across every domain the
 * product actually reads with `useReasonCodes('<domain>')` (enumerated in
 * `A21ReasonCodes.tsx`'s own `KNOWN_DOMAINS`, including `overtime_authorization` —
 * the one this ticket exists because of), the domain filter/create select offers
 * that same enumeration, create posts the schema's exact shape, and the create
 * control itself is gated on `audit.reason_code.create` (super_admin only) — a
 * session with only `.read` sees the catalogue but never the button.
 */

const A21 = SCREENS.find((s) => s.id === 'A-21') as ScreenDef
if (!A21) throw new Error('A-21 is not registered in screens.ts — R2-008 (PD-570) never landed the route')

// ── fixtures ─────────────────────────────────────────────────────────────────

const ROWS: ReasonCodeRow[] = [
  {
    id: 'RC-ATT-01', domain: 'attendance_correction', code: 'RC-01', name_ar: 'خطأ إدخال — تصحيح',
    name_en: null, requires_note: false, requires_approval: false,
    created_at: '2026-01-01T00:00:00.000Z', retired_at: null,
  },
  {
    id: 'RC-PAY-12', domain: 'payroll', code: 'RC-P12', name_ar: 'احتساب الرواتب رغم نقص تصنيف أيام الدوام',
    name_en: null, requires_note: true, requires_approval: true,
    created_at: '2026-01-01T00:00:00.000Z', retired_at: null,
  },
]

const CREATED_OT_ROW: ReasonCodeRow = {
  id: 'RC-OT-NEW-01', domain: 'overtime_authorization', code: 'ot_peak_maintenance',
  name_ar: 'ذروة صيانة دورية', name_en: null, requires_note: false, requires_approval: false,
  created_at: '2026-09-27T00:00:00.000Z', retired_at: null,
}

/** `MeResponse` (`app/src/api/auth.ts`) — `matrix.ts:808,814`: read is broad,
 *  create is super_admin only. */
const ME_SUPER_ADMIN = {
  user: { id: '01USER0000000000000SA01', login: 'sa@tajwal.jo', display_name: 'مدير النظام' },
  realm: 'staff', roles: ['super_admin'],
  permissions: ['audit.reason_code.read', 'audit.reason_code.create'],
  scopes: [], field_visibility: {},
}
const ME_READ_ONLY = {
  ...ME_SUPER_ADMIN,
  user: { id: '01USER0000000000000HR003', login: 'hr3@tajwal.jo', display_name: 'الموارد البشرية' },
  roles: ['hr'],
  permissions: ['audit.reason_code.read'],
}

// ── the fetch stub (PD-164 / A.6 pattern, `a06.spec.tsx`/`a17.spec.tsx`) ─────

const listOf = (rows: readonly ReasonCodeRow[], totalRowCount = rows.length) => ({
  rows, total_row_count: totalRowCount, totals: {},
})

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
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
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({ code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ معرّف', message_en: `a21.spec.tsx has no route for ${method} ${url}` }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)

  serve('GET', /^\/api\/reason-codes(\?|$)/, (match) => {
    const domain = new URL(match.input, 'http://localhost').searchParams.get('domain')
    const rows = domain ? ROWS.filter((r) => r.domain === domain) : ROWS
    return { body: listOf(rows) }
  })
  serve('GET', /^\/api\/auth\/me(\?|$)/, { body: ME_SUPER_ADMIN })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A21.path]}>
        <A21ReasonCodes screen={A21} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function selectFor(labelStartsWith: string): HTMLSelectElement {
  const label = Array.from(document.querySelectorAll('label')).find((l) => (l.textContent ?? '').trim().startsWith(labelStartsWith))
  if (!label) throw new Error(`no <label> starting with "${labelStartsWith}" on screen`)
  const select = label.parentElement?.querySelector('select')
  if (!select) throw new Error(`the "${labelStartsWith}" field has no <select> beside its label`)
  return select as HTMLSelectElement
}

function inputFor(labelStartsWith: string): HTMLInputElement {
  const label = Array.from(document.querySelectorAll('label')).find((l) => (l.textContent ?? '').trim().startsWith(labelStartsWith))
  if (!label) throw new Error(`no <label> starting with "${labelStartsWith}" on screen`)
  const input = label.parentElement?.querySelector('input')
  if (!input) throw new Error(`the "${labelStartsWith}" field has no <input> beside its label`)
  return input as HTMLInputElement
}

// ── the list ─────────────────────────────────────────────────────────────────

describe('A-21 lists the reason-code catalogue the server actually holds', () => {
  it('renders every seeded row, across domains, with an Arabic domain label — not the raw slug', async () => {
    mount()
    await waitFor(() => expect(screen.getByText('احتساب الرواتب رغم نقص تصنيف أيام الدوام')).toBeTruthy())
    expect(screen.getByText('خطأ إدخال — تصحيح')).toBeTruthy()
    // The raw domain string never appears bare on the row — it always has an Arabic label.
    expect(screen.queryByText('attendance_correction')).toBeNull()
    expect(screen.queryByText('payroll')).toBeNull()
  })

  it('filtering by domain sends `?domain=` and narrows the list, and `overtime_authorization` is one of the offered filters', async () => {
    mount()
    await waitFor(() => expect(screen.getByText('خطأ إدخال — تصحيح')).toBeTruthy())

    const domainFilter = Array.from(document.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === 'overtime_authorization'),
    ) as HTMLSelectElement | undefined
    expect(domainFilter, 'no <select> anywhere on A-21 offers `overtime_authorization` as an option').toBeTruthy()

    fireEvent.change(domainFilter!, { target: { value: 'payroll' } })
    await waitFor(() => {
      const getCalls = callsTo('GET', /^\/api\/reason-codes/)
      const last = getCalls[getCalls.length - 1]
      if (!last) throw new Error('changing the domain filter sent no request')
      expect(new URL(last.url, 'http://localhost').searchParams.get('domain')).toBe('payroll')
    })
  })
})

// ── permission gating (matrix.ts:808,814) ───────────────────────────────────

describe('the create action is gated on audit.reason_code.create, not merely audit.reason_code.read', () => {
  it('super_admin (holds .create) sees «إضافة رمز»', async () => {
    mount()
    await waitFor(() => expect(screen.getByRole('button', { name: /إضافة رمز/ })).toBeTruthy())
  })

  it('a session with only audit.reason_code.read never sees the create button', async () => {
    serve('GET', /^\/api\/auth\/me(\?|$)/, { body: ME_READ_ONLY })
    mount()
    await waitFor(() => expect(screen.getByText('خطأ إدخال — تصحيح')).toBeTruthy())
    expect(
      screen.queryByRole('button', { name: /إضافة رمز/ }),
      'a read-only session (matrix.ts: audit.reason_code.create is super_admin-only) was offered the create control anyway',
    ).toBeNull()
  })
})

// ── create (POST /reason-codes) ─────────────────────────────────────────────

describe('creating a reason code posts createReasonCodeSchema\'s exact shape', () => {
  it('the domain <select> in the create dialog offers `overtime_authorization` — the whole point of R2-008', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /إضافة رمز/ }))
    const domainSelect = selectFor('النطاق')
    expect(
      Array.from(domainSelect.options).some((o) => o.value === 'overtime_authorization'),
      'the create form\'s own domain select does not offer `overtime_authorization` — A-17 would still have nowhere to seed it from',
    ).toBe(true)
  })

  it('posts {domain, code, name_ar, name_en, requires_note, requires_approval} for a known domain', async () => {
    let created = false
    serve('POST', /^\/api\/reason-codes$/, () => {
      created = true
      return { status: 201, body: CREATED_OT_ROW }
    })
    serve('GET', /^\/api\/reason-codes(\?|$)/, () => ({
      body: listOf(created ? [...ROWS, CREATED_OT_ROW] : ROWS),
    }))

    mount()
    fireEvent.click(await screen.findByRole('button', { name: /إضافة رمز/ }))
    fireEvent.change(selectFor('النطاق'), { target: { value: 'overtime_authorization' } })
    fireEvent.change(inputFor('الرمز'), { target: { value: 'ot_peak_maintenance' } })
    fireEvent.change(inputFor('التسمية بالعربية'), { target: { value: 'ذروة صيانة دورية' } })
    fireEvent.click(screen.getByRole('button', { name: /^حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/reason-codes$/)
      if (posts.length === 0) throw new Error('the create dialog sent nothing to POST /reason-codes')
      return posts
    })
    const body = bodyOf(post!.init)
    expect(body['domain']).toBe('overtime_authorization')
    expect(body['code']).toBe('ot_peak_maintenance')
    expect(body['name_ar']).toBe('ذروة صيانة دورية')
    expect(typeof body['requires_note']).toBe('boolean')
    expect(typeof body['requires_approval']).toBe('boolean')

    // The list is the source of truth (CONVENTIONS §6): the new row shows up because the
    // query was invalidated, not because the dialog spliced it in locally.
    await waitFor(() => expect(screen.getByText('ذروة صيانة دورية')).toBeTruthy())
  })

  it('«أخرى» reveals a free-text domain field, and THAT value is what gets posted', async () => {
    serve('POST', /^\/api\/reason-codes$/, () => ({ status: 201, body: { ...CREATED_OT_ROW, domain: 'site_visit', id: 'RC-SV-NEW' } }))

    mount()
    fireEvent.click(await screen.findByRole('button', { name: /إضافة رمز/ }))
    fireEvent.change(selectFor('النطاق'), { target: { value: '__custom__' } })
    const customInput = inputFor('نطاق آخر')
    fireEvent.change(customInput, { target: { value: 'site_visit' } })
    fireEvent.change(inputFor('الرمز'), { target: { value: 'RC-SV-99' } })
    fireEvent.change(inputFor('التسمية بالعربية'), { target: { value: 'إقرار جديد' } })
    fireEvent.click(screen.getByRole('button', { name: /^حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/reason-codes$/)
      if (posts.length === 0) throw new Error('the custom-domain create sent nothing')
      return posts
    })
    expect(bodyOf(post!.init)['domain']).toBe('site_visit')
  })

  it('PD-571: ss and advance are not offered, and typing either as «أخرى» blocks the save', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /إضافة رمز/ }))
    const values = Array.from(selectFor('النطاق').options).map((o) => o.value)
    expect(values).not.toContain('ss')
    expect(values).not.toContain('advance')
    expect(values, 'A-21 remains the OT-authorisation reason editor').toContain('overtime_authorization')

    fireEvent.change(selectFor('النطاق'), { target: { value: '__custom__' } })
    fireEvent.change(inputFor('نطاق آخر'), { target: { value: 'advance' } })
    fireEvent.change(inputFor('الرمز'), { target: { value: 'ADV-1' } })
    fireEvent.change(inputFor('التسمية بالعربية'), { target: { value: 'سبب' } })
    expect(screen.getByText(/يُدار من «القوائم المرجعية» \(A-6\)/)).toBeTruthy()
    const save = screen.getByRole('button', { name: /^حفظ/ }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(callsTo('POST', /^\/api\/reason-codes$/)).toHaveLength(0)
  })
})
