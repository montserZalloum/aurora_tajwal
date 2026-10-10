import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceLineRow, InvoiceRow, InvoiceTemplateRow } from '@tajwal/contracts'
import B02InvoiceBuilder from '../../src/pages/billing/B02InvoiceBuilder'
import { currentPeriod } from '../../src/lib/business-date'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-2 «بنّاء الفواتير» against the real API (phase-7 spec §5, screen B-2).
 *
 * gate.md:38 owns this file. The spec §5 B-2 line, verbatim: *"contract / package / period →
 * `POST /invoices/preview` on «احتساب»; the aggregated table with `source_line_count` per row;
 * template preview from `invoice_template.layout`; «إصدار» → confirm modal listing `blockers`
 * (held lines, open queue items, client approval) → `POST /invoices/{id}/issue`; the red locked
 * callout when the period's invoice is issued (`PRD-INV-19`) with a link to B-6."*
 *
 * Payloads, from the contracts: `invoicePreviewResponseSchema` (`api.ts:232`), `invoiceRowSchema`
 * (`rows.ts:169`), `invoiceLineRowSchema` (`rows.ts:203`), `invoiceBlockerSchema` (`api.ts:220`).
 * `grand_total` is the 3-dp document figure; every money figure is a decimal STRING (INV-5).
 *
 * RED TODAY FOR THE RIGHT REASON: `B02InvoiceBuilder.tsx` reads `BILLING_LINES`/`INVOICES`/
 * `NON_LABOR` from `@tajwal/seed-data` and `issue()` only sets a local `issuedNote` — no fetch.
 * T14 wires it.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B2 = screenDef('B-2')

const CLIENT_ID = '01CLIENT00000000000B02'
const CONTRACT_ID = '01CONTRACT0000000B02'
const PERIOD = '2026-07'
const INVOICE_ID = '01INVOICE00000000000B02'
const LINKED_TEMPLATE_ID = '01TEMPLATE00000000000B02'
const SUCCESSOR_TEMPLATE_ID = '01TEMPLATE00000000001B02'
const TEMPLATE_SERIES_ID = '01TEMPLATESERIES0000B02'
const TEMPLATE_PERIOD = currentPeriod()
const TEMPLATE_PERIOD_START = `${TEMPLATE_PERIOD}-01`

const TEMPLATE_V1: InvoiceTemplateRow = {
  id: LINKED_TEMPLATE_ID,
  legal_entity_id: 'TAJWAL',
  series_id: TEMPLATE_SERIES_ID,
  name_ar: 'قالب العقد',
  commercial_contract_id: CONTRACT_ID,
  layout: { sections: [], columns: [], grouping: 'by_title_and_class', header_fields: [], footer_text: 'قديم', language: 'ar', number_format: '#,##0.000' },
  valid_from: '2026-01-01',
  valid_to: TEMPLATE_PERIOD_START,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00Z',
}

const TEMPLATE_V2: InvoiceTemplateRow = {
  ...TEMPLATE_V1,
  id: SUCCESSOR_TEMPLATE_ID,
  name_ar: 'قالب العقد المحدث',
  valid_from: TEMPLATE_PERIOD_START,
  valid_to: null,
  layout: { ...TEMPLATE_V1.layout, footer_text: 'جديد' },
}

const PREVIEW = {
  lines: [
    {
      billing_title_id: '01TITLE000000000000000001',
      grade_id: null,
      hour_class: 'regular' as const,
      non_labor_item_id: null,
      description_ar: 'مسمى فوترة تجريبي — 12 بند مصدر',
      quantity_seconds: 576000,
      quantity: '160.0000',
      uom: 'hour' as const,
      unit_rate: '2.50000000000000000000',
      amount: '400.0000',
      period_of_work: PERIOD,
      source_line_count: 12,
    },
  ],
  subtotals: { labor: '400.0000', non_labor: '0.0000', adjustments: '0.0000' },
  tax: '64.0000',
  grand_total: '464.000',
  line_row_count: 1,
  blockers: [] as Array<{ kind: 'held_lines'; message_ar: string; count?: number }>,
}

const INVOICE: InvoiceRow = {
  id: INVOICE_ID,
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT_ID,
  commercial_contract_id: CONTRACT_ID,
  work_package_id: null,
  period: PERIOD,
  template_id: null,
  status: 'draft',
  number: null,
  issued_at: null,
  issued_by: null,
  subtotal_labor: '400.0000',
  subtotal_non_labor: '0.0000',
  subtotal_adjustments: '0.0000',
  total: '400.0000',
  tax_rate: '0.1600',
  tax: '64.0000',
  currency: 'JOD',
  grand_total: '464.000',
  superseded_by_invoice_id: null,
  supersedes_invoice_id: null,
  issued_snapshot: null,
  line_row_count: 1,
  created_by: 'U-1',
  created_at: '2026-08-01T06:00:00+03:00',
  cancelled_by: null,
  cancelled_at: null,
  cancel_reason_code_id: null,
}

const INVOICE_LINE: InvoiceLineRow = {
  id: '01INVLINE0000000000000001',
  legal_entity_id: 'TAJWAL',
  invoice_id: INVOICE_ID,
  sort_order: 1,
  billing_title_id: '01TITLE000000000000000001',
  grade_id: null,
  hour_class: 'regular',
  non_labor_item_id: null,
  service_ref: null,
  description_ar: 'مسمى فوترة تجريبي',
  quantity_seconds: 576000,
  quantity: '160.0000',
  uom: 'hour',
  unit_rate: '2.50000000000000000000',
  amount: '400.0000',
  period_of_work: PERIOD,
  source_line_count: 12,
  voided_at: null,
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
          message_en: `b02.spec.tsx has no route for ${method} ${url}`,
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

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

function clickIf(regex: RegExp): boolean {
  const button = Array.from(document.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

function serveBase() {
  serve('GET', /^\/api\/clients(\?.*)?$/, {
    body: {
      rows: [
        {
          id: CLIENT_ID,
          legal_entity_id: 'TAJWAL',
          code: 'CL-01',
          name_ar: 'عميل بنّاء الفواتير',
          name_en: null,
          tags: [],
          status: 'active',
          archived_at: null,
          created_by: 'seed',
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
    body: {
      rows: [
        {
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B02',
          contract_number: 'CC-B02',
          name_ar: 'عقد بنّاء الفواتير',
          invoice_template_id: LINKED_TEMPLATE_ID,
          valid_from: '2026-01-01',
          valid_to: null,
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/work-packages(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/invoice-templates(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/invoices(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('POST', /^\/api\/invoices$/, { body: { invoice: INVOICE, lines: [INVOICE_LINE] } })
  // Issue is gated on billing.invoice.issue (payroll_accountant manages but cannot issue).
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
      realm: 'staff',
      roles: ['project_manager'],
      role_names_ar: ['مدير المشروع'],
      permissions: ['billing.invoice.manage', 'billing.invoice.issue', 'billing.invoice.supersede'],
      scopes: [],
      field_visibility: {},
    },
  })
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[B2.path]}>
        <B02InvoiceBuilder screen={B2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Waits for the control to exist AND be enabled (the page disables it until its defaults
 *  — contract, package, template — have settled), then clicks it. */
async function clickWhenEnabled(regex: RegExp, missing: string): Promise<void> {
  await waitFor(() => {
    const button = Array.from(document.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
    if (!button || button.disabled) throw new Error(missing)
  })
  if (!clickIf(regex)) throw new Error(missing)
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-2 previews with POST /invoices/preview and states each row’s source_line_count (spec §5 B-2)', () => {
  it('POSTs the contract/period and renders source_line_count 12 (never a name)', async () => {
    expect(B2.permission, 'B-2 registry permission drifted').toBe('billing.invoice.manage')
    serveBase()
    serve('POST', /^\/api\/invoices\/preview$/, { body: PREVIEW })
    mount()
    await settle()

    await clickWhenEnabled(/احتساب/, 'B-2 offers no enabled «احتساب» control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/invoices\/preview$/).length === 0) {
        throw new Error(
          'B-2 never POSTed /invoices/preview — «احتساب» still recalculates from `BILLING_LINES` ' +
            'seed-data; T14 owes the wiring',
        )
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/invoices\/preview$/)[0])
    expect(Object.keys(body).sort()).toEqual(
      expect.arrayContaining(['commercial_contract_id', 'period']),
    )
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the source_line_count is not shown').toContain('12'),
    )
    // FR-BIL-1: no person name reaches the aggregated preview.
    expect(document.body.textContent ?? '').not.toContain('BILLINE')
  })
})

describe('B-2 selects template series without converting the contract pointer to an explicit version', () => {
  it('defaults to the linked series, shows one period version and sends no template_id', async () => {
    serveBase()
    serve('GET', /^\/api\/invoice-templates(\?.*)?$/, {
      body: { rows: [TEMPLATE_V1, TEMPLATE_V2], total_row_count: 2, totals: {} },
    })
    serve('POST', /^\/api\/invoices\/preview$/, { body: PREVIEW })
    mount()
    await settle()

    // The template list loads after the page shell: wait for the picker instead of reading it once.
    const picker = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('select')).find((select) =>
        Array.from(select.options).some((option) => option.textContent === 'القالب المرتبط بالعقد'))
      expect(found, 'B-2 did not render its template picker').toBeDefined()
      return found
    })
    expect(Array.from((picker as HTMLSelectElement).options).map((option) => option.textContent)).toEqual([
      'القالب المرتبط بالعقد',
      `قالب العقد المحدث · ${TEMPLATE_PERIOD_START}`,
    ])
    expect(document.body.textContent).toContain('قالب العقد المحدث')
    await clickWhenEnabled(/احتساب/, 'B-2 offers no enabled «احتساب» control')
    await waitFor(() => expect(callsTo('POST', /^\/api\/invoices\/preview$/)).toHaveLength(1))
    expect(bodyOf(callsTo('POST', /^\/api\/invoices\/preview$/)[0])).not.toHaveProperty('template_id')
  })
})

describe('B-2 lists the preview’s blockers before issuing (spec §5 B-2, spec §2.6)', () => {
  it('renders the blocker message_ar when the preview reports held lines', async () => {
    serveBase()
    serve('POST', /^\/api\/invoices\/preview$/, {
      body: {
        ...PREVIEW,
        blockers: [{ kind: 'held_lines', message_ar: 'بنود محتجزة تمنع الإصدار', count: 2 }],
      },
    })
    mount()
    await settle()

    await clickWhenEnabled(/احتساب/, 'B-2 offers no enabled «احتساب» control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/invoices\/preview$/).length === 0) {
        throw new Error('B-2 never POSTed /invoices/preview — no blockers can be listed')
      }
    })
    await waitFor(() =>
      expect(
        document.body.textContent ?? '',
        'the held-lines blocker message is not shown',
      ).toContain('بنود محتجزة تمنع الإصدار'),
    )
  })
})

describe('B-2 issues through the confirm modal with POST /invoices/{id}/issue (spec §5 B-2)', () => {
  it('creates the draft, then issues it, and shows the assigned number', async () => {
    serveBase()
    serve('POST', /^\/api\/invoices\/preview$/, { body: PREVIEW })
    serve('POST', /^\/api\/invoices\/[^/]+\/issue$/, {
      body: {
        invoice: { ...INVOICE, status: 'issued', number: 'INV-2026-0007', issued_at: '2026-08-02T09:00:00+03:00' },
        lines: [INVOICE_LINE],
      },
    })
    mount()
    await settle()

    await clickWhenEnabled(/احتساب/, 'B-2 offers no enabled «احتساب» control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/invoices\/preview$/).length === 0) {
        throw new Error('B-2 never POSTed /invoices/preview before issuing')
      }
    })
    if (!clickIf(/إصدار الفاتورة|إصدار/)) throw new Error('B-2 offers no «إصدار» control')
    if (!clickIf(/تأكيد الإصدار|تأكيد/)) throw new Error('the issue confirm offers no confirm control')

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/invoices\/[^/]+\/issue$/).length === 0) {
        throw new Error(
          'issue never reached POST /invoices/{id}/issue — the page’s `issue()` only sets a local ' +
            'issuedNote; T14 owes the mutation',
        )
      }
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the issued number is not shown').toContain(
        'INV-2026-0007',
      ),
    )
  })
})

describe('B-2 shows the PRD-INV-19 locked callout with a B-6 link when the period is issued (spec §5 B-2)', () => {
  it('finds the issued invoice for the selected period and links to /billing/credit-notes', async () => {
    serveBase()
    serve('GET', /^\/api\/invoices(\?.*)?$/, {
      body: {
        rows: [{ ...INVOICE, status: 'issued', number: 'INV-2026-0006' }],
        total_row_count: 1,
        totals: { total: '400.0000', tax: '64.0000', grand_total: '464.000' },
      },
    })
    serve('POST', /^\/api\/invoices\/preview$/, { body: PREVIEW })
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/invoices(\?.*)?$/).length === 0) {
        throw new Error('B-2 never reads GET /invoices — the locked callout cannot come from seed-data')
      }
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the PRD-INV-19 locked callout is absent').toContain(
        'PRD-INV-19',
      ),
    )
    const links = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '')
    expect(
      links.some((href) => href.includes('/billing/credit-notes')),
      `the locked callout does not link to B-6; hrefs: ${links.join(', ')}`,
    ).toBe(true)
  })
})
