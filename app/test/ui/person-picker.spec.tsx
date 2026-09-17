import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersonListRow } from '@tajwal/contracts'
import { PersonPicker, type PersonRef } from '../../src/ui/PersonPicker'

/**
 * P5-FIX-14 (PD-423) — `PersonPicker`, the one person-search control.
 *
 * `GET /persons` answers the FIRST page (50 of 718); the walk's seeded persons (job
 * 960000, the 456 shutdown workers) are outside it. The picker must reach the server's
 * own search (`/persons?q=…`, `identity.ts:303-316`) on a debounced ≥2-character query,
 * while an empty query still shows the first page and a one-character query sends
 * NOTHING.
 *
 * msw is not installed and stays uninstalled (PD-164): the stub is
 * `vi.stubGlobal('fetch', …)` with a `serve(method, path, reply)` table and a 501
 * `NoRouteInSpec` envelope for anything unserved — `e08.spec.tsx`'s pattern.
 */

const ALICE: PersonListRow = {
  id: '01PERSON000000000000PICK01',
  master_job_number: '80431',
  name_ar: 'سالم حسين المجالي',
  status: 'active',
  sites: ['SHD'],
  attendance_types: ['شهري'],
  tags: [],
  merged: false,
}

const BOB: PersonListRow = {
  id: '01PERSON000000000000PICK02',
  master_job_number: '960000',
  name_ar: 'عامل الإغلاق 960000',
  status: 'active',
  sites: ['SHD'],
  attendance_types: ['يوميات'],
  tags: [],
  merged: false,
}

type Reply = { status?: number; body: unknown | ((url: string) => unknown) }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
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
      if (route.method !== method || !route.path.test(url)) continue
      const body =
        typeof route.reply.body === 'function' ? route.reply.body(url) : route.reply.body
      return Promise.resolve(
        new Response(JSON.stringify(body), {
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
          message_en: `person-picker.spec.tsx has no route for ${method} ${url}`,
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

/** The register the server answers: the full set for an empty query, a filtered set for `q`. */
function servePersons() {
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: (url: string) => {
      const q = new URL(url, 'http://picker.test').searchParams.get('q')
      const rows = q && q.length >= 2 ? [BOB] : [ALICE, BOB]
      return { rows, total_row_count: rows.length, totals: {} }
    },
  })
}

function personCalls() {
  return calls.filter((call) => call.method === 'GET' && /^\/api\/persons/.test(call.url))
}

function queryCalls() {
  return personCalls().filter((call) => /[?&]q=/.test(call.url))
}

function mount(onChange: (person: PersonRef | null) => void = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  render(
    <QueryClientProvider client={client}>
      <PersonPicker value={null} onChange={onChange} />
    </QueryClientProvider>,
  )
  return onChange
}

describe('PersonPicker searches the server, not the first page', () => {
  it('sends a ≥2-character query to /api/persons?q= and emits the chosen person', async () => {
    servePersons()
    const onChange = mount()

    // The empty query shows the first page, as today.
    await waitFor(() => expect(personCalls().length).toBeGreaterThan(0))
    expect(queryCalls(), 'the initial empty query carried a q').toHaveLength(0)

    const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'الإغلاق' } })

    await waitFor(
      () => expect(queryCalls().length, 'no GET /api/persons?q= was sent').toBeGreaterThan(0),
      { timeout: 1500 },
    )
    const url = new URL(queryCalls()[0].url, 'http://picker.test')
    expect(url.searchParams.get('q')).toBe('الإغلاق')

    const option = await waitFor(
      () => within(screen.getByTestId('person-picker')).getByTestId('person-picker-option'),
      { timeout: 1500 },
    )
    expect(option.textContent).toContain(BOB.name_ar)
    fireEvent.click(option)
    expect(onChange).toHaveBeenCalledWith({
      id: BOB.id,
      name_ar: BOB.name_ar,
      master_job_number: BOB.master_job_number,
    })
  })

  it('sends nothing for a one-character query', async () => {
    servePersons()
    mount()
    await waitFor(() => expect(personCalls().length).toBeGreaterThan(0))
    const before = personCalls().length

    const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'ع' } })
    await new Promise((resolve) => setTimeout(resolve, 400))

    expect(queryCalls(), 'a one-character query reached the register').toHaveLength(0)
    expect(personCalls().length, 'a one-character query sent a request').toBe(before)
  })

  it('lists the first page on an empty focused query and clears the chip', async () => {
    servePersons()
    const onChange = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <PersonPicker value={ALICE.id} selected={ALICE} onChange={onChange} />
      </QueryClientProvider>,
    )

    // The selected person is a chip even when the row is not in the current matches.
    expect(screen.getAllByText(new RegExp(ALICE.name_ar)).length).toBeGreaterThan(0)

    const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
    fireEvent.focus(input)
    await waitFor(() =>
      expect(
        within(screen.getByTestId('person-picker')).getAllByTestId('person-picker-option').length,
      ).toBeGreaterThan(0),
    )

    fireEvent.click(screen.getByLabelText('إزالة الشخص المحدد'))
    expect(onChange).toHaveBeenCalledWith(null)
  })
})
