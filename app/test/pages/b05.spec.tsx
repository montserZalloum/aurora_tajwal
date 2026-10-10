import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Suspense } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-5 «كشف الفوترة حسب مصدر التصنيف» against the real API (phase-7 spec §5, screen B-5;
 * gate.md:38).
 *
 * spec §5 B-5: *"contract picker → the resolved `classification_source` and its parameters
 * (read-only card, deep link to A-10); the 3-row sheet per employee from `billing_classification`
 * for any client; the consolidation card reads phase 3's signed daily sheets (T-9) for the
 * period; the 0.6 h defect callout becomes a generic «الفرق بين المجموع الموقّع والمحسوب» row fed
 * by the signed-sheet totals, shown only when non-zero. No client name in code; the registry
 * summary changes accordingly."*
 *
 * THE PAGE FILE IS STILL `B05AmcoSheet.tsx`. P7-T04 (this lane) renamed the registry row
 * (id B-5, `billing.billing_sheet.read`, title «كشف الفوترة حسب مصدر التصنيف», path
 * `/billing/sheet`) but may not create or rename a page — the file rename to `B05BillingSheet.tsx`
 * is T16's. SEAM-GAP reported.
 *
 * RED TODAY for two reasons, both the right one: (a) the grep case — the page still names AMCO;
 * (b) the read case — `B05AmcoSheet.tsx` builds its sheet from `employeesBySite('AMCO')` +
 * `JOB_TITLES` seed-data and never fetches. T16 wires it.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B5 = screenDef('B-5')

/** Every `.tsx`/`.ts` file under `app/src/pages/billing`, recursively. Vitest runs with
 *  cwd = `app/`, so the path is taken from `process.cwd()` (the app's `src/`). */
const BILLING_DIR = join(process.cwd(), 'src', 'pages', 'billing')

/** Every `.tsx`/`.ts` file under `app/src/pages/billing`, recursively. */
function billingSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...billingSourceFiles(full))
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full)
  }
  return out
}

const CLIENT_ID = '01CLIENT00000000000B05'
const CONTRACT_ID = '01CONTRACT0000000B05'
const PERIOD = '2026-07'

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
          message_en: `b05.spec.tsx has no route for ${method} ${url}`,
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

function serveBase() {
  // The sheet's source read. spec §4 names no dedicated `billing_classification` route, so
  // the closest landed read is `GET /billing/lines` (which carries `classification_source`
  // per line) — SEAM-GAP reported; T16 lands whatever the screen needs.
  const line = {
    id: '01BILLINE000000000000000B5',
    legal_entity_id: 'TAJWAL',
    source_kind: 'attendance',
    attendance_record_id: '01ATT0000000000000000B51',
    billing_classification_id: '01BC00000000000000B50001',
    person_id: '01PERSON0000000000000B51',
    employment_contract_id: '01EC0000000000000000B51',
    entry_date: '2026-07-02',
    period_of_work: PERIOD,
    work_package_id: null,
    commercial_contract_id: CONTRACT_ID,
    department_id: null,
    billing_title_id: '01TITLE000000000000000001',
    grade_id: null,
    hour_class: 'regular',
    classification_source: 'roster_comparison',
    quantity_seconds: 576000,
    quantity: '160.0000',
    uom: 'hour',
    unit_rate: '2.50000000000000000000',
    rate_source: 'price_list',
    price_list_item_id: null,
    non_labor_usage_id: null,
    exact_amount: '400.00000000000000000000',
    amount: '400.0000',
    billable: true,
    cost_charged_to_department_id: null,
    billing_title_override_reason: null,
    hold_reason: null,
    invoice_id: null,
    adjusts_billing_line_id: null,
    credit_note_id: null,
    status: 'draft',
    trace_id: null,
    run_id: null,
    created_at: '2026-08-01T06:00:00+03:00',
  }
  serve('GET', /^\/api\/billing\/lines(\?.*)?$/, {
    body: {
      rows: [
        line,
        { ...line, id: '01BILLINE000000000000B52', hour_class: 'overtime', amount: '140.6250' },
        { ...line, id: '01BILLINE000000000000B53', hour_class: 'overtime_holiday', amount: '200.0000' },
      ],
      total_row_count: 3,
      totals: { by_hour_class: {}, by_cost_department: {}, revenue: '740.6250', unbilled: '0.0000' },
    },
  })
  // R-40: the grid and its totals come from the server aggregate, never from paging billing lines.
  serve('GET', /^\/api\/billing\/sheet(\?.*)?$/, {
    body: {
      rows: [
        {
          person_id: '01PERSON00000000000000B5',
          person_name_ar: 'موظف كشف تجريبي',
          cells: [
            { entry_date: '2026-07-01', hour_class: 'regular', quantity_seconds: 28800, held: false },
            { entry_date: '2026-07-01', hour_class: 'overtime', quantity_seconds: 7200, held: false },
            { entry_date: '2026-07-03', hour_class: 'overtime_holiday', quantity_seconds: 36000, held: false },
          ],
        },
      ],
      total_row_count: 1,
      totals: {
        by_hour_class: { regular: 28800, overtime: 7200, overtime_holiday: 36000 },
        computed_seconds: 72000,
        signed_seconds: 72000,
        difference_seconds: 0,
      },
    },
  })
  serve('GET', /^\/api\/daily-sheets(\?.*)?$/, {
    body: { rows: [], total_row_count: 0, totals: {} },
  })
  serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
    body: {
      rows: [
        {
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B05',
          contract_number: 'CC-B05',
          name_ar: 'عقد كشف الفوترة',
          valid_from: '2026-01-01',
          valid_to: null,
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/clients(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
}

function mount() {
  // The registry component, never a direct path import: P7-T16 renames the file
  // `B05AmcoSheet.tsx` → `B05BillingSheet.tsx` and updates `screens.ts`, and this spec must
  // survive that rename without an edit.
  const Page = B5.component
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[B5.path]}>
        <Suspense fallback={null}>
          <Page screen={B5} />
        </Suspense>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-5 carries no client name in code (spec §5 B-5, gate.md:38)', () => {
  it('finds no AMCO/آمكو anywhere under app/src/pages/billing', () => {
    const offenders = billingSourceFiles(BILLING_DIR)
      .map((file) => ({ file, source: readFileSync(file, 'utf8') }))
      .filter(({ source }) => /AMCO|آمكو/.test(source))
      .map(({ file }) => file.replace(`${process.cwd()}/`, ''))
    expect(
      offenders,
      'a client name is hard-coded in app/src/pages/billing — spec §5: «No client name in code». ' +
        'P7-T16 renames B05AmcoSheet.tsx to B05BillingSheet.tsx and makes the card generic.',
    ).toEqual([])
  })
})

describe('B-5’s sheet is generic: the classification-source read, three classes per employee (spec §5 B-5)', () => {
  it('reads the contract’s billing sheet aggregate and renders the three hour classes in Arabic', async () => {
    expect(B5.permission, 'B-5 registry permission drifted').toBe('billing.billing_sheet.read')
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/billing\/sheet(\?.*)?$/).length === 0) {
        throw new Error(
          'B-5 never requested a billing read — the page still builds its sheet from ' +
            '`employeesBySite(\'AMCO\')` seed-data; T16 owes the generic wiring',
        )
      }
    })
    await waitFor(() => {
      const text = document.body.textContent ?? ''
      expect(text, 'the regular class label is absent').toContain('أساسي')
      expect(text, 'the overtime class label is absent').toContain('إضافي')
      expect(text, 'the OT-holiday class label is absent').toContain('إضافي على عطلة')
    })
  })
})

describe('B-5’s consolidation card reads phase 3’s signed daily sheets (spec §5 B-5)', () => {
  it('requests GET /daily-sheets for the period', async () => {
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/daily-sheets(\?.*)?$/).length === 0) {
        throw new Error(
          'B-5 never requested GET /daily-sheets — the consolidation card still synthesises 31 ' +
            'daily sheets locally; T16 owes the phase-3 read',
        )
      }
    })
  })

  it('hides the computed difference when no daily sheets have been signed', async () => {
    serveBase()
    serve('GET', /^\/api\/billing\/sheet(\?.*)?$/, {
      body: {
        rows: [
          {
            person_id: '01PERSON00000000000000B5',
            person_name_ar: 'موظف كشف تجريبي',
            cells: [{ entry_date: '2026-07-01', hour_class: 'regular', quantity_seconds: 750600, held: false }],
          },
        ],
        total_row_count: 1,
        totals: {
          by_hour_class: { regular: 750600, overtime: 0, overtime_holiday: 0 },
          computed_seconds: 750600,
          signed_seconds: 0,
          difference_seconds: -750600,
        },
      },
    })
    serve('GET', /^\/api\/daily-sheets(\?.*)?$/, {
      body: {
        rows: [],
        total_row_count: 0,
        totals: {
          by_status: { draft: 0, supervisor_signed: 0, client_signed: 0, locked: 0 },
          headcount: 0,
          actual: { seconds: 0 },
          exception_count: 0,
        },
      },
    })
    mount()
    await settle()

    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the no-signed-sheets message is absent').toContain(
        'لا توجد كشوف موقّعة لهذه الفترة بعد',
      ),
    )
    expect(document.body.textContent ?? '').not.toContain('الفرق بين الوقت الموقّع والمحسوب')
  })
})
