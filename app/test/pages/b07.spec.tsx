import type { ComponentType } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuotationRow } from '@tajwal/contracts'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-7 «عروض الأسعار» against the real API (phase-7 spec §5, screen B-7; gate.md:38).
 *
 * spec §5 B-7, verbatim: *"new `B07Quotations.tsx`, registry row `{ id: 'B-7', path:
 * '/billing/quotations', phase: 'P7', permission: 'billing.quotation.view' }`): list, editor for
 * drafts (lines by kind; person picker for person lines), send / reject / supersede; **accept**
 * opens the preview modal with the rows to be created before the confirm."*
 *
 * Payloads: `quotationsListResponseSchema` (`api.ts:527`), `quotationRowSchema` (`rows.ts:337`),
 * `quotationAcceptPreviewResponseSchema` (`api.ts:551`), `quotationLineWriteSchema` (`api.ts:489`).
 *
 * SEAM-GAP (reported by T04). `app/src/pages/billing/B07Quotations.tsx` DOES NOT EXIST — P7-T16 owes
 * the page, and T04 may not write product code. The registry row was added by T04 (spec §5), so
 * `SCREENS` already carries B-7; this spec loads the page through `import.meta.glob` and, while the
 * file is absent, fails each case with the task that owes it rather than a module-resolution crash.
 * When T16 lands the file, the real assertions below run unchanged.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

const MODULES = import.meta.glob('../../src/pages/billing/B07Quotations.tsx') as Record<
  string,
  () => Promise<{ default: ComponentType<{ screen: ScreenDef }> }>
>

/** The page, or an `owedBy`-style throw naming T16 while the file is absent. */
async function loadB07(): Promise<ComponentType<{ screen: ScreenDef }>> {
  const key = Object.keys(MODULES)[0]
  if (key === undefined) {
    throw new Error(
      'app/src/pages/billing/B07Quotations.tsx does not exist yet — P7-T16 owes the B-7 page ' +
        '(T04, wave 0, may not write product code; SEAM-GAP reported).',
    )
  }
  const mod = await MODULES[key]!()
  return mod.default
}

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B7 = screenDef('B-7')

const CLIENT_ID = '01CLIENT00000000000B07'
const QUOTATION_ID = '01QUOTATION0000000000B07'
const TITLE = 'عرض سعر تجريبي — تقديم ماهر كفنيّ'

const QUOTATION: QuotationRow = {
  id: QUOTATION_ID,
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT_ID,
  number: 'QUO-2026-0003',
  status: 'draft',
  title_ar: TITLE,
  valid_from: '2026-07-01',
  valid_to: '2026-09-30',
  currency: 'JOD',
  tax_rate: '0.1600',
  prepared_by: 'U-1',
  prepared_at: '2026-07-01T09:00:00+03:00',
  approved_by: null,
  sent_at: null,
  accepted_at: null,
  accepted_by: null,
  accepted_by_contact: null,
  accepted_evidence_key: null,
  commercial_contract_id: null,
  supersedes_quotation_id: null,
  superseded_by_quotation_id: null,
  notes: null,
}

const ACCEPT_PREVIEW = {
  price_list_rows_to_create: [
    {
      price_list_id: '01PRICELIST0000000000B07',
      billing_title_id: '01TITLE000000000000000001',
      grade_id: null,
      person_id: null,
      hour_class: 'regular' as const,
      unit_rate: '2.50000000000000000000',
      action: 'create' as const,
    },
    {
      price_list_id: '01PRICELIST0000000000B07',
      billing_title_id: null,
      grade_id: null,
      person_id: '01PERSON00000000000B07',
      hour_class: 'regular' as const,
      unit_rate: '3.12500000000000000000',
      action: 'create' as const,
    },
  ],
  contract_action: 'amend_contract' as const,
}

// ── the fetch stub (PD-164) ─────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let fetchMock: ReturnType<typeof vi.fn>

function serve(method: string, path: RegExp, reply: Reply) {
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
          message_en: `b07.spec.tsx has no route for ${method} ${url}`,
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

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function clickIf(regex: RegExp): boolean {
  const button = Array.from(document.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

function serveBase() {
  serve('GET', /^\/api\/quotations(\?.*)?$/, {
    body: { rows: [QUOTATION], total_row_count: 1, totals: { by_status: { draft: 1 } } },
  })
  serve('GET', /^\/api\/clients(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/billing\/quotations(\?.*)?$/, {
    body: { rows: [QUOTATION], total_row_count: 1, totals: { by_status: { draft: 1 } } },
  })
  // Each action is gated on its route's code (quotations/controller.ts): accept needs billing.quotation.accept.
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
      realm: 'staff',
      roles: ['project_manager'],
      role_names_ar: ['مدير المشروع'],
      permissions: ['billing.quotation.view', 'billing.quotation.manage', 'billing.quotation.accept'],
      scopes: [],
      field_visibility: {},
    },
  })
}

async function mount() {
  const Page = await loadB07()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[B7.path]}>
        <Page screen={B7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-7 lists quotations from the API (spec §5 B-7)', () => {
  it('is filed P7 at /billing/quotations on billing.quotation.view and renders the served title', async () => {
    expect(B7.phase).toBe('P7')
    expect(B7.path).toBe('/billing/quotations')
    expect(B7.permission).toBe('billing.quotation.view')
    serveBase()
    await mount()
    await settle()

    await waitFor(() => {
      if (
        callsTo('GET', /^\/api\/quotations(\?.*)?$/).length === 0 &&
        callsTo('GET', /^\/api\/billing\/quotations(\?.*)?$/).length === 0
      ) {
        throw new Error(
          'B-7 never requested a quotations list — app/src/pages/billing/B07Quotations.tsx does not ' +
            'exist yet; P7-T16 owes the page and its `useQuotations()` read',
        )
      }
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the quotation title never renders').toContain(TITLE),
    )
  })
})

describe('B-7’s accept opens the price-basis preview before the confirm (spec §5 B-7, §2.11)', () => {
  it('requests the accept preview and lists every price-list row to be created', async () => {
    serveBase()
    serve('GET', /^\/api\/quotations\/[^/]+\/accept\/preview$/, { body: ACCEPT_PREVIEW })
    serve('POST', /^\/api\/quotations\/[^/]+\/accept\/preview$/, { body: ACCEPT_PREVIEW })
    // Accept is offered only on a SENT quotation — the server refuses accept on anything else
    // (quotations/service.ts:932; R-33). The list serves the same quotation as sent.
    serve('GET', /^\/api\/quotations(\?.*)?$/, {
      body: {
        rows: [{ ...QUOTATION, status: 'sent', sent_at: '2026-07-02T09:00:00+03:00' }],
        total_row_count: 1,
        totals: { by_status: { sent: 1 } },
      },
    })
    await mount()
    await settle()

    if (!clickIf(/قبول/)) {
      throw new Error(
        'B-7 offers no «قبول» control — app/src/pages/billing/B07Quotations.tsx does not exist ' +
          '(P7-T16 owes it)',
      )
    }
    await waitFor(() => {
      if (callsTo('GET', /\/accept\/preview$/).length + callsTo('POST', /\/accept\/preview$/).length === 0) {
        throw new Error('accept never requested /quotations/{id}/accept/preview; T16 owes it')
      }
    })
    const text = document.body.textContent ?? ''
    expect(text, 'the preview does not show the person-line rate 3.125').toMatch(/3[.,]125/)
  })
})
