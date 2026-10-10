import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NonLaborItemRow, NonLaborUsageRow } from '@tajwal/contracts'
import B03NonLabor from '../../src/pages/billing/B03NonLabor'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-3 «كتالوج البنود غير العمالية» against the real API (phase-7 spec §5, screen B-3).
 *
 * gate.md:38 owns this file. The spec §5 B-3 line: *"catalog per contract with the lookup
 * kinds; usage this period from `/non-labor-usage`; price overrides are dated rows, not
 * edits."* `kind_id` is the A-6 lookup `non_labor_kind`, never an enum (spec §1.1, FR-BIL-2).
 *
 * Payloads, from the contracts: `nonLaborItemsListResponseSchema` (`api.ts:404`),
 * `nonLaborItemRowSchema` (`rows.ts:294`), `nonLaborUsageListResponseSchema` (`api.ts:435`),
 * `nonLaborUsageRowSchema` (`rows.ts:314`). Lookup values come from `GET /lookups/{kind}`
 * (`app/src/api/lookups.ts:212`).
 *
 * RED TODAY: `B03NonLabor.tsx` reads `NON_LABOR`/`INVOICES` from `@tajwal/seed-data` and its
 * `save()` only writes local state. T13 wires it.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B3 = screenDef('B-3')

const CLIENT_ID = '01CLIENT00000000000B03'
const CONTRACT_ID = '01CONTRACT0000000B03'
const PACKAGE_ID = '01PACKAGE0000000000B03'
const ITEM_ID = '01NLITEM0000000000000B03'
const USAGE_ID = '01NLUSAGE000000000000B03'
const PERIOD = '2026-07'

const ITEM: NonLaborItemRow = {
  id: ITEM_ID,
  legal_entity_id: 'TAJWAL',
  commercial_contract_id: CONTRACT_ID,
  series_id: '01NLISERIES000000000B03',
  kind_id: '01LOOKUP0000000000SCAF',
  description_ar: 'منصات معدنية — إيجار شهري',
  description_en: 'Scaffolding',
  uom: 'يوم',
  unit_rate: '12.5000',
  cost_rate: '9.7500',
  valid_from: '2026-01-01',
  valid_to: null,
  retired_at: null,
  created_by: 'U-1',
  created_at: '2026-01-01T00:00:00Z',
}

const OUT_OF_DATE_ITEM: NonLaborItemRow = {
  ...ITEM,
  id: '01NLITEM0000000000000OLD',
  series_id: '01NLISERIES000000000OLD',
  description_ar: 'بند انتهى قبل تاريخ الاستخدام',
  unit_rate: '99.0000',
  valid_from: '2025-01-01',
  valid_to: '2025-12-31',
  retired_at: '2025-12-31T00:00:00Z',
}

const USAGE: NonLaborUsageRow = {
  id: USAGE_ID,
  legal_entity_id: 'TAJWAL',
  non_labor_item_id: ITEM_ID,
  work_package_id: PACKAGE_ID,
  commercial_contract_id: CONTRACT_ID,
  period: PERIOD,
  used_on: '2026-07-15',
  quantity: '14.0000',
  unit_rate: '12.5000',
  note: null,
  evidence_key: null,
  recorded_by: 'U-1',
  recorded_at: '2026-07-15T10:00:00+03:00',
  billing_line_id: null,
  voided_at: null,
  void_reason_code_id: null,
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
          message_en: `b03.spec.tsx has no route for ${method} ${url}`,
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

function serveBase(catalogueItems: NonLaborItemRow[] = [ITEM]) {
  serve('GET', /^\/api\/non-labor-items(\?.*)?$/, {
    body: { rows: catalogueItems, total_row_count: catalogueItems.length, totals: { active_count: catalogueItems.length } },
  })
  serve('GET', /^\/api\/non-labor-usage(\?.*)?$/, {
    body: { rows: [USAGE], total_row_count: 1, totals: { total_amount: '175.0000' } },
  })
  // The A-6 lookup slug is `non-labor-kinds` (packages/contracts/src/lookups.ts:272).
  serve('GET', /^\/api\/lookups\/non-labor-kinds(\?.*)?$/, {
    body: {
      rows: [
        {
          id: '01LOOKUP0000000000SCAF',
          kind: 'non_labor_kind',
          code: 'scaffolding',
          name_ar: 'سقالات',
          name_en: 'Scaffolding',
          sort_order: 5,
          archived_at: null,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/clients(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
    body: {
      rows: [
        {
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B03',
          contract_number: 'CC-B03',
          name_ar: 'عقد البنود غير العمالية',
          valid_from: '2026-01-01',
          valid_to: null,
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[B3.path]}>
        <B03NonLabor screen={B3} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-3 reads the contract’s catalog with its lookup kinds (spec §5 B-3, FR-BIL-2)', () => {
  it('GETs /non-labor-items?contract= and renders the item with its A-6 kind label', async () => {
    expect(B3.permission, 'B-3 registry permission drifted').toBe('billing.non_labor_item.manage')
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/non-labor-items(\?.*)?$/).length === 0) {
        throw new Error(
          'B-3 never requested GET /non-labor-items — the page still reads `NON_LABOR` from ' +
            '`@tajwal/seed-data`; T13 owes the wiring',
        )
      }
    })
    const url = new URL(callsTo('GET', /^\/api\/non-labor-items(\?.*)?$/)[0]!.url, 'http://b03.test')
    expect(url.searchParams.get('contract'), 'the catalog read names no contract').toBeTruthy()
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the item description never renders').toContain(
        'منصات معدنية — إيجار شهري',
      ),
    )
    // The A-6 lookup value's Arabic name, not its code — and not a word the description already carries.
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the kind lookup label never renders').toContain('سقالات'),
    )
    expect(document.body.textContent ?? '', 'the kind code leaked to the screen').not.toContain('scaffolding')
    expect(document.body.textContent ?? '', 'the removed item number remains visible').not.toContain('الرمز')
  })
})

describe('B-3 reads this period’s usage from /non-labor-usage (spec §5 B-3)', () => {
  it('GETs /non-labor-usage and renders the usage quantity and amount', async () => {
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/non-labor-usage(\?.*)?$/).length === 0) {
        throw new Error(
          'B-3 never requested GET /non-labor-usage — usage is still the module-local `USAGE` map; ' +
            'T13 owes the read',
        )
      }
    })
    await waitFor(() => {
      const text = document.body.textContent ?? ''
      // 14 × 12.50 = 175.0000 (INV-5: decimal strings through the wire).
      expect(text, 'the usage amount never renders').toMatch(/175[.,]0000|175\.00/)
    })
  })
})

describe('B-3 resolves usage choices and rates for the selected usage date', () => {
  it('requests the dated catalogue and shows only an in-force series with its rate', async () => {
    serveBase([ITEM, OUT_OF_DATE_ITEM])
    serve('GET', /^\/api\/non-labor-items\?.*as_of=/, {
      body: { rows: [ITEM], total_row_count: 1, totals: { active_count: 1 } },
    })
    serve('GET', /^\/api\/auth\/me$/, {
      body: {
        user: { id: 'U-1', login: 'u-1', display_name: 'محاسب' },
        realm: 'staff', roles: ['billing_accountant'], role_names_ar: ['محاسب فوترة'],
        permissions: ['billing.non_labor_item.manage'], scopes: [], field_visibility: {},
      },
    })
    mount()
    await settle()

    const openUsage = Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('تسجيل استخدام'))
    expect(openUsage, 'B-3 did not offer usage entry for the selected item').toBeDefined()
    fireEvent.click(openUsage!)
    await waitFor(() => {
      expect(callsTo('GET', /^\/api\/non-labor-items\?.*as_of=/).length).toBeGreaterThan(0)
    })
    const datedRequest = callsTo('GET', /^\/api\/non-labor-items\?.*as_of=/)[0]
    expect(new URL(datedRequest!.url, 'http://b03.test').searchParams.get('as_of')).toBeTruthy()
    const itemPicker = Array.from(document.querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.textContent === 'اختر بنداً'))
    expect(itemPicker, 'usage form did not render the dated series choices').toBeDefined()
    expect(Array.from(itemPicker!.options).map((option) => option.textContent)).toEqual([
      'اختر بنداً',
      'منصات معدنية — إيجار شهري · سقالات',
    ])
    expect(document.body.textContent).toContain('12.5000')
    expect(document.body.textContent).not.toContain('يُحدد حسب تاريخ الاستخدام')
  })
})
