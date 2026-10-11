import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoverageCommitmentSnapshotRow, ProfitabilitySnapshotRow } from '@tajwal/contracts'
import B04Profitability from '../../src/pages/billing/B04Profitability'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-4 «الربحية» against the real API (phase-7 spec §5, screen B-4; README §6's RP-5 tab).
 *
 * gate.md:38 owns this file. The spec §5 B-4 line, verbatim: *"KPIs and both charts from
 * `/profitability`; the drill cards read `lines.special_month_gap` and `lines.roster_variance`
 * (row counts in footers); **new tab «التزام التغطية»** rendering `/coverage-commitment` with the
 * two questions as two KPI groups; «إعادة الاحتساب» → `POST /profitability/compute` with SSE
 * progress."*
 *
 * Payloads, from the contracts: `profitabilityReadResponseSchema` (`api.ts:583`),
 * `profitabilitySnapshotRowSchema` (`rows.ts:387`), `coverageReadResponseSchema` (`api.ts:624`),
 * `coverageCommitmentSnapshotRowSchema` (`rows.ts:413`), `profitabilityComputeResponseSchema`
 * (`api.ts:603`). The two questions are spec §2.10: «هل غطّوا اللي مطلوب في الروستر أو لا» then
 * «أثر الفجوة على الأرباح».
 *
 * RED TODAY: `B04Profitability.tsx` reads `PROFITABILITY`/`SPECIAL_MONTHS`/`ROSTER_VARIANCE` from
 * `@tajwal/seed-data` and has no coverage tab. T15 wires it.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B4 = screenDef('B-4')

const CONTRACT_ID = '01CONTRACT0000000B04'
const CLIENT_ID = '01CLIENT00000000000B04'
const DEPT_ID = '01DEPT0000000000000B04'
const PERIOD = '2026-07'

const SNAPSHOT: ProfitabilitySnapshotRow = {
  id: '01PROFSNAP00000000000B04',
  legal_entity_id: 'TAJWAL',
  scope_kind: 'commercial_contract',
  scope_ref: CONTRACT_ID,
  period: PERIOD,
  revenue: '12900.0000',
  labour_cost: '8123.0000',
  non_labour_cost: '451.2500',
  special_month_gap: '-127.5000',
  roster_variance: '88.1250',
  margin: '4325.7500',
  coverage_gap: '42.0000',
  unbilled_cost: '310.5000',
  corrections_applied: '-55.2500',
  cost_basis: 'gross_plus_employer_ss',
  row_counts: { lines: 456, payslip_lines: 912, records: 456 },
  invoice_ids: [],
  credit_note_ids: [],
  payroll_run_ids: [],
  computed_at: '2026-08-05T06:00:00+03:00',
  trace_id: '01TRACE000000000000000B04',
}

const COVERAGE: CoverageCommitmentSnapshotRow = {
  id: '01COVSNAP000000000000B04',
  legal_entity_id: 'TAJWAL',
  commercial_contract_id: CONTRACT_ID,
  department_id: DEPT_ID,
  period: PERIOD,
  declared_posts: 39,
  declared_seconds: 316800,
  employed_heads: 24,
  employed_roster_seconds: 216000,
  delivered_seconds: 158400,
  ot_covered_seconds: 86400,
  coverage_pct: '50.0000',
  gap_seconds: 158400,
  gap_value: '175.0000',
  ot_cover_margin: '64.7500',
  declaration_ids: [],
  trace_id: '01TRACE000000000000000B04C',
  computed_at: '2026-08-05T06:00:00+03:00',
}

const PROFITABILITY_RESPONSE = {
  rows: [SNAPSHOT],
  lines: {
    special_month_gap: [
      { scope_ref: CONTRACT_ID, period: PERIOD, amount: '-127.5000', row_count: 3, trace_id: null },
    ],
    roster_variance: [
      { scope_ref: CONTRACT_ID, period: PERIOD, amount: '88.1250', row_count: 2, trace_id: null },
    ],
    coverage_gap: [],
    unbilled_cost: [
      { scope_ref: CONTRACT_ID, period: PERIOD, amount: '310.5000', row_count: 4, trace_id: null },
    ],
  },
  row_counts: { revenue: 1, payroll_lines: 1, non_labor_usage: 1, special_month_gap: 3, roster_variance: 2, coverage_gap: 0, unbilled_cost: 4 },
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
          message_en: `b04.spec.tsx has no route for ${method} ${url}`,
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
  serve('GET', /^\/api\/profitability(\?.*)?$/, { body: PROFITABILITY_RESPONSE })
  serve('GET', /^\/api\/coverage-commitment(\?.*)?$/, {
    body: { rows: [COVERAGE], total_row_count: 1, totals: { by_department: { [DEPT_ID]: 1 } } },
  })
  serve('GET', /^\/api\/clients(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
    body: {
      rows: [
        {
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B04',
          contract_number: 'CC-B04',
          name_ar: 'عقد الربحية',
          valid_from: '2026-01-01',
          valid_to: null,
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/work-packages(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  // Recompute is gated on billing.profitability.compute (internal_auditor reads but cannot compute).
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
      realm: 'staff',
      roles: ['project_manager'],
      role_names_ar: ['مدير المشروع'],
      permissions: ['billing.profitability.read', 'billing.profitability.compute', 'billing.coverage.read'],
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
      <MemoryRouter initialEntries={[B4.path]}>
        <B04Profitability screen={B4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-4 reads GET /profitability with a scope and renders the decomposition (spec §5 B-4)', () => {
  it('requests the snapshot with scope_kind/scope_ref/from/to and shows revenue 12900.0000', async () => {
    expect(B4.permission, 'B-4 registry permission drifted').toBe('billing.profitability.read')
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/profitability(\?.*)?$/).length === 0) {
        throw new Error(
          'B-4 never requested GET /profitability — the page still reads `PROFITABILITY` from ' +
            '`@tajwal/seed-data`; T15 owes the wiring',
        )
      }
    })
    const url = new URL(callsTo('GET', /^\/api\/profitability(\?.*)?$/)[0]!.url, 'http://b04.test')
    expect(url.searchParams.get('scope_kind'), 'the read names no scope_kind').toBeTruthy()
    expect(url.searchParams.get('from'), 'the read names no from period').toBeTruthy()
    expect(url.searchParams.get('to'), 'the read names no to period').toBeTruthy()
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the revenue figure never renders').toMatch(/12[.,]900/),
    )
  })

  it('distinguishes same-named site options by client name', async () => {
    serveBase()
    serve('GET', /^\/api\/sites(?:\?.*)?$/, {
      body: {
        rows: [
          { id: 'SITE-ONE', client_id: 'CLIENT-ONE', name_ar: 'المستودع' },
          { id: 'SITE-TWO', client_id: 'CLIENT-TWO', name_ar: 'المستودع' },
        ],
        total_row_count: 2,
        totals: {},
      },
    })
    serve('GET', /^\/api\/clients(?:\?.*)?$/, {
      body: {
        rows: [
          { id: 'CLIENT-ONE', name_ar: 'شركة ألف' },
          { id: 'CLIENT-TWO', name_ar: 'شركة باء' },
        ],
        total_row_count: 2,
        totals: {},
      },
    })
    mount()

    fireEvent.change(screen.getAllByRole('combobox')[0]!, { target: { value: 'site' } })
    expect(await screen.findByRole('option', { name: 'المستودع · شركة ألف' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'المستودع · شركة باء' })).toBeTruthy()
  })
})

describe('B-4’s coverage tab answers the two questions from /coverage-commitment (spec §5 B-4, §2.10)', () => {
  it('opens the «التزام التغطية» tab and reads /coverage-commitment', async () => {
    serveBase()
    mount()
    await settle()

    if (!clickIf(/التزام التغطية/)) {
      throw new Error('B-4 offers no «التزام التغطية» tab — T15 owes the coverage tab')
    }
    await waitFor(() => {
      if (callsTo('GET', /^\/api\/coverage-commitment(\?.*)?$/).length === 0) {
        throw new Error('the coverage tab never requested GET /coverage-commitment')
      }
    })
    const text = document.body.textContent ?? ''
    expect(text, 'the first coverage question is absent').toContain('هل غطّوا اللي مطلوب في الروستر')
    expect(text, 'the second coverage question is absent').toContain('أثر الفجوة على الأرباح')
  })
})

describe('B-4 recomputes with POST /profitability/compute (spec §5 B-4)', () => {
  it('POSTs the scope when «إعادة الاحتساب» is used', async () => {
    serveBase()
    serve('POST', /^\/api\/profitability\/compute$/, {
      body: { job_id: '01JOB0000000000000000B04', snapshot_ids: ['01PROFSNAP00000000000B04'] },
    })
    mount()
    await settle()

    if (!clickIf(/إعادة الاحتساب|إعادة احتساب|احتساب/)) {
      throw new Error('B-4 offers no «إعادة الاحتساب» control')
    }
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/profitability\/compute$/).length === 0) {
        throw new Error(
          'recompute never reached POST /profitability/compute — T15 owes the mutation',
        )
      }
    })
    const body = JSON.parse(
      String(callsTo('POST', /^\/api\/profitability\/compute$/)[0]!.init.body ?? '{}'),
    ) as Record<string, unknown>
    expect(body.scope_kind, 'the compute body names no scope_kind').toBeTruthy()
    expect(body.scope_ref, 'the compute body names no scope_ref').toBeTruthy()
  })
})
