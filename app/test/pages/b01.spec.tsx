import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BillingLineRow } from '@tajwal/contracts'
import { HOLD_REASON_LABEL_AR } from '@tajwal/contracts'
import B01BillingLines from '../../src/pages/billing/B01BillingLines'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-1 «بنود الفوترة» against the real API (phase-7 spec §5, screen B-1).
 *
 * gate.md:38 owns this file. The spec §5 B-1 line, verbatim: *"filters → `useBillingLines`; the
 * three cards keep their layout, their footers state `total_row_count`; the `WhyThisNumber`
 * popover reads the line's trace; the billable toggle calls `PUT …/billable` with a reason modal;
 * held lines show the `hold_reason` badge."*
 *
 * Payloads, from the contracts:
 *   - `GET /billing/lines` answers `billingLinesListResponseSchema` — `{rows, total_row_count,
 *     totals:{by_hour_class, by_cost_department, revenue, unbilled}}`
 *     (`packages/contracts/src/billing/api.ts:137`); rows are `billingLineRowSchema`
 *     (`rows.ts:83`), money as DECIMAL STRINGS, `status ∈ {draft, held, invoiced, void}`.
 *   - a held line carries `hold_reason` from `HOLD_REASONS` (`enums.ts:81`), rendered with the
 *     ONE Arabic label table `HOLD_REASON_LABEL_AR`; the raw code never reaches the UI.
 *
 * RED TODAY FOR THE RIGHT REASON: `B01BillingLines.tsx` reads `BILLING_LINES` from
 * `@tajwal/seed-data` and never touches the network, so every `fetch` assertion below fails. T13
 * wires it (app/src/api/billing.ts + the page).
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164; `p11.spec.tsx`, `a01.spec.tsx`).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B1 = screenDef('B-1')

const CLIENT_ID = '01CLIENT00000000000B01'
const CONTRACT_ID = '01CONTRACT0000000B01'
const NO_CHAIN_DEPARTMENT_ID = '01DEPARTMENT00000B01NC'
const NO_CHAIN_CLIENT_ID = '01CLIENT000000000B01NC'
const PERIOD = '2026-07'

function line(over: Partial<BillingLineRow>): BillingLineRow {
  return {
    id: '01BILLINE00000000000000001',
    legal_entity_id: 'TAJWAL',
    source_kind: 'attendance',
    attendance_record_id: '01ATT0000000000000000001',
    billing_classification_id: '01BC00000000000000000001',
    person_id: null,
    employment_contract_id: '01EC00000000000000000001',
    entry_date: '2026-07-02',
    period_of_work: PERIOD,
    work_package_id: null,
    commercial_contract_id: CONTRACT_ID,
    department_id: '01DEPT0000000000000000001',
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
    trace_id: '01TRACE000000000000000001',
    run_id: null,
    created_at: '2026-08-01T06:00:00+03:00',
    ...over,
  }
}

const REGULAR = line({ id: '01BILLINE00000000000000001' })
const HELD = line({
  id: '01BILLINE00000000000000002',
  hour_class: 'overtime',
  quantity: '45.0000',
  unit_rate: '3.12500000000000000000',
  amount: '140.6250',
  status: 'held',
  hold_reason: 'unauthorised_overtime',
  billable: false,
})

/** 7 on the server, 2 on this page — the footer must state the SERVER's `total_row_count`. */
const LINES_RESPONSE = {
  rows: [REGULAR, HELD],
  total_row_count: 7,
  totals: {
    by_hour_class: { regular: '400.0000', overtime: '140.6250' },
    by_cost_department: { '01DEPT0000000000000000001': '140.6250' },
    revenue: '540.6250',
    unbilled: '140.6250',
  },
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
          message_en: `b01.spec.tsx has no route for ${method} ${url}`,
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
  serve('GET', /^\/api\/billing\/lines(\?.*)?$/, { body: LINES_RESPONSE })
  serve('GET', /^\/api\/clients(\?.*)?$/, {
    body: {
      rows: [
        {
          id: CLIENT_ID,
          legal_entity_id: 'TAJWAL',
          code: 'CL-01',
          name_ar: 'عميل الفوترة التجريبي',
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
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
    body: { rows: [], total_row_count: 0, totals: {} },
  })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
      realm: 'staff',
      roles: ['project_manager'],
      role_names_ar: ['مدير المشروع'],
      permissions: ['billing.billing_line.read', 'billing.billing_line.set_billable'],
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
      <MemoryRouter initialEntries={[B1.path]}>
        <B01BillingLines screen={B1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-1 reads GET /billing/lines and its footer states the server total_row_count (spec §5 B-1)', () => {
  it('requests the line list and declares 7 (the server total), not the 2 rows returned', async () => {
    expect(B1.permission, 'B-1 registry permission drifted').toBe('billing.billing_line.read')
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/billing\/lines(\?.*)?$/).length === 0) {
        throw new Error(
          'B-1 never requested GET /billing/lines — `B01BillingLines.tsx` still reads `BILLING_LINES` ' +
            'from `@tajwal/seed-data`; T13 owes `app/src/api/billing.ts` and the wiring',
        )
      }
    })
    // PRD-INV-9 (CONVENTIONS §4): an aggregate declares its row count — the SERVER's.
    await waitFor(() =>
      expect(
        /الإجمالي عن\s*7\s*بند/.test(document.body.textContent ?? ''),
        'the footer does not state the server total_row_count (7)',
      ).toBe(true),
    )
  })
})

describe('B-1 shows a held line with its Arabic hold reason and never the raw code (spec §5 B-1)', () => {
  it('renders «إضافي غير مفوَّض» for hold_reason=unauthorised_overtime', async () => {
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/billing\/lines(\?.*)?$/).length === 0) {
        throw new Error('B-1 never requested GET /billing/lines — the held badge cannot come from seed-data')
      }
    })
    const text = document.body.textContent ?? ''
    expect(text, 'the held line shows no Arabic hold reason').toContain(
      HOLD_REASON_LABEL_AR.unauthorised_overtime,
    )
    expect(text, 'the raw hold_reason code leaked into the UI').not.toContain('unauthorised_overtime')
  })
})

describe('B-1 explains accepted unauthorised overtime at the regular rate (PD-679)', () => {
  it('shows the Arabic pricing explanation and hides the queue item id', async () => {
    serveBase()
    serve('GET', /^\/api\/billing\/lines\/01BILLINE00000000000000001$/, {
      body: {
        line: REGULAR,
        trace: [{
          kind: 'input',
          label: 'accepted_unauthorised overtime → regular rate',
          from: 'review_queue_item:RQI-INTERNAL-679',
          value: '7200',
          unit: 'seconds',
          expr: 'accepted_unauthorised overtime is billed at the regular rate; no premium applies',
        }],
      },
    })
    mount()
    await settle()
    fireEvent.click(screen.getAllByTitle('لماذا هذا الرقم؟')[0]!)

    await waitFor(() => {
      expect(callsTo('GET', /^\/api\/billing\/lines\/01BILLINE00000000000000001$/).length).toBe(1)
    })
    await waitFor(() => {
      const steps = screen.getAllByTestId(TESTIDS.b1.acceptedUnauthorisedTraceStep)
      expect(steps.some((step) =>
        step.textContent?.includes('عمل إضافي غير مفوَّض — يُفوتر بالسعر العادي'),
      )).toBe(true)
    })
    const text = document.body.textContent ?? ''
    expect(text).not.toContain('RQI-INTERNAL-679')
    expect(text).not.toContain('accepted_unauthorised')
  })
})

describe('B-1 explains a billing run refused for incomplete day classification (PD-543)', () => {
  it('shows the missing and stale counts and names each blocking day', async () => {
    serveBase()
    serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
      body: {
        rows: [{
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B01',
          contract_number: 'CC-B01',
          name_ar: 'عقد الفوترة التجريبي',
          valid_from: '2026-01-01',
          valid_to: null,
        }],
        total_row_count: 1,
        totals: {},
      },
    })
    serve('GET', /^\/api\/auth\/me$/, {
      body: {
        user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
        realm: 'staff',
        roles: ['project_manager'],
        role_names_ar: ['مدير المشروع'],
        permissions: ['billing.billing_line.read', 'billing.run.start'],
        scopes: [],
        field_visibility: {},
      },
    })
    serve('POST', /^\/api\/billing\/runs$/, {
      status: 409,
      body: {
        code: 'ClassificationIncomplete',
        message_ar: 'لا يمكن تشغيل الفوترة قبل اكتمال تصنيف سجلات الحضور',
        message_en: 'billing run refused because classification coverage is incomplete',
        details: {
          status: 'partial',
          records: 3,
          missing: 1,
          stale: 1,
          halted: 0,
          total_gaps: 2,
          gaps: [
            { contract: '01EC1', attendance_record_id: '01AR1', person_name_ar: 'سامر الخطيب', job_no: '81232', date: '2026-07-06', gap: 'missing', halt: null },
            { contract: '01EC1', attendance_record_id: '01AR2', person_name_ar: 'سامر الخطيب', job_no: '81232', date: '2026-07-07', gap: 'stale', halt: null },
          ],
        },
      },
    })
    mount()
    const start = await screen.findByRole('button', { name: /تشغيل الفوترة/ })
    await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(start)

    const refusal = await screen.findByTestId(TESTIDS.b1.billingClassificationRefusal)
    const text = refusal.textContent ?? ''
    expect(text).toMatch(/1\s*يوم بلا تصنيف/)
    expect(text).toMatch(/1\s*يوم تصنيفه قديم/)
    expect(text).toContain('سامر الخطيب')
    expect(text).toContain('ناقص')
    expect(text).toContain('قديم')
  })

  it('renders person-day names, job number, date and contracts for the overlap refusal', async () => {
    serveBase()
    serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
      body: {
        rows: [{
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B01',
          contract_number: 'CC-B01',
          name_ar: 'عقد الفوترة التجريبي',
          valid_from: '2026-01-01',
          valid_to: null,
        }],
        total_row_count: 1,
        totals: {},
      },
    })
    serve('GET', /^\/api\/auth\/me$/, {
      body: {
        user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
        realm: 'staff',
        roles: ['project_manager'],
        role_names_ar: ['مدير المشروع'],
        permissions: ['billing.billing_line.read', 'billing.run.start'],
        scopes: [],
        field_visibility: {},
      },
    })
    serve('POST', /^\/api\/billing\/runs$/, {
      status: 409,
      body: {
        code: 'CrossContractOverlapUnresolved',
        message_ar: 'لا يمكن تشغيل الفوترة حتى إصلاح تداخل العقود',
        message_en: 'cross-contract overlap remains unresolved',
        details: {
          operation: 'billing_run',
          person_days: [{
            queue_item_id: 'RQ-OVERLAP-BILL-1',
            person_id: 'PERSON-OVERLAP-1',
            person_name_ar: 'ليان الحسن',
            job_no: 'JOB-661',
            entry_date: '2026-07-14',
            entry_date_label: '14/07/2026',
            employment_contract_ids: ['CONTRACT-A', 'CONTRACT-B'],
            attendance_record_ids: ['RECORD-A', 'RECORD-B'],
            contract_labels_ar: ['موقع التعبئة — فني', 'موقع الشحن — مراقب'],
            overlap_seconds: 4 * 3600,
          }],
        },
      },
    })
    mount()
    const start = await screen.findByRole('button', { name: /تشغيل الفوترة/ })
    await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(start)

    const refusal = await screen.findByTestId(TESTIDS.b1.overlapRefusal)
    expect(refusal.textContent).toContain('ليان الحسن')
    expect(refusal.textContent).toContain('JOB-661')
    expect(refusal.textContent).toContain('14/07/2026')
    expect(refusal.textContent).toContain('موقع التعبئة — فني')
    expect(refusal.textContent).toContain('موقع الشحن — مراقب')
    expect(refusal.textContent).not.toContain('PERSON-OVERLAP-1')
    expect(refusal.textContent).not.toContain('CONTRACT-A')
    expect(refusal.textContent).not.toContain('CONTRACT-B')
    expect(refusal.textContent).not.toContain('RECORD-A')
  })
})

describe('B-1 reports approval exclusions from the parsed billing-run contract (PD-657)', () => {
  it('shows the red approval-incomplete count and Arabic per-reason labels', async () => {
    serveBase()
    serve('GET', /^\/api\/commercial-contracts(\?.*)?$/, {
      body: {
        rows: [{
          id: CONTRACT_ID,
          legal_entity_id: 'TAJWAL',
          client_id: CLIENT_ID,
          series_id: 'SERIES-B01',
          contract_number: 'CC-B01',
          name_ar: 'عقد الفوترة التجريبي',
          valid_from: '2026-01-01',
          valid_to: null,
        }],
        total_row_count: 1,
        totals: {},
      },
    })
    serve('GET', /^\/api\/auth\/me$/, {
      body: {
        user: { id: 'U-1', login: 'u-1', display_name: 'مدير المشروع' },
        realm: 'staff',
        roles: ['project_manager'],
        role_names_ar: ['مدير المشروع'],
        permissions: ['billing.billing_line.read', 'billing.run.start', 'workflow.approval_chain.read'],
        scopes: [],
        field_visibility: {},
      },
    })
    serve('POST', /^\/api\/billing\/runs$/, {
      body: { run_id: 'RUN-B01-APPROVAL', job_id: null },
    })
    serve('GET', /^\/api\/billing\/runs\/RUN-B01-APPROVAL$/, {
      body: {
        run_id: 'RUN-B01-APPROVAL',
        status: 'completed',
        period: PERIOD,
        scope: { commercial_contract_id: CONTRACT_ID },
        counts: {
          records: 9,
          lines_by_hour_class: { regular: 5 },
          held: 0,
          no_rate: 0,
          approval_incomplete: 2,
          approval_incomplete_by_reason: { unsigned: 1, no_chain: 1 },
          approval_no_chain_departments: [{
            department_id: NO_CHAIN_DEPARTMENT_ID,
            department_name_ar: 'قسم التعبئة',
            site_name_ar: 'موقع الشمال',
            client_id: NO_CHAIN_CLIENT_ID,
            day_count: 1,
          }],
        },
        job_id: null,
        trace_id: null,
      },
    })

    mount()
    const start = await screen.findByRole('button', { name: /تشغيل الفوترة/ })
    fireEvent.click(start)
    const incomplete = await screen.findByTestId(TESTIDS.b1.billingApprovalIncomplete)
    const text = incomplete.textContent ?? ''
    expect(text).toContain('اعتماد الكشوف اليومية غير مكتمل: 2')
    expect(text).toContain('كشف غير موقّع: 1')
    expect(text).toContain('بلا سلسلة اعتماد سارية: 1')
    expect(incomplete.parentElement?.parentElement?.className).toContain('border-red-300')
    // PD-720 §6: the department behind the no_chain count is named, with a link that opens its chain setup.
    const departments = await screen.findByTestId(TESTIDS.b1.approvalNoChainDepartments)
    expect(departments.textContent).toContain('قسم التعبئة (موقع الشمال): 1')
    const setup = screen.getByRole('link', { name: 'إعداد سلسلة الاعتماد' })
    expect(setup.getAttribute('href')).toBe(`/admin/approval-chains?client=${NO_CHAIN_CLIENT_ID}&department=${NO_CHAIN_DEPARTMENT_ID}`)
  })
})
