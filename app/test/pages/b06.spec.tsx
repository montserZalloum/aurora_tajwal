import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BillingCorrectionRow, InvoiceRow } from '@tajwal/contracts'
import B06CreditNotes from '../../src/pages/billing/B06CreditNotes'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * B-6 «الإشعارات الدائنة وتعديل الفواتير» against the real API (phase-7 spec §5, screen B-6;
 * gate.md:38).
 *
 * spec §5 B-6: *"pending corrections list (cause, source, policy, target); the wizard starts from a
 * correction or from a line on an issued invoice; second approver picker excludes the preparer;
 * resulting-document card shows the credit note or the next-period invoice it landed on;
 * `client_choice` rows get the two buttons."*
 *
 * Payloads: `billingCorrectionsListResponseSchema` (`api.ts:356`), `billingCorrectionRowSchema`
 * (`rows.ts:270`), `billingCorrectionChooseRequestSchema` (`api.ts:363`), `invoicesListResponseSchema`
 * (`api.ts:291`). The second approver is a CHECK (`approved_by <> prepared_by`, spec §1.2) and a
 * `422 SecondApproverRequired` from the API (gate `credit-note-second-approver`).
 *
 * RED TODAY: `B06CreditNotes.tsx` seeds `seedCreditNotes()` and `approve()`/`submitWizard()` only
 * write local state. T14 wires it.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const B6 = screenDef('B-6')

const CONTRACT_ID = '01CONTRACT0000000B06'
const CLIENT_ID = '01CLIENT00000000000B06'
const INVOICE_ID = '01INVOICE00000000000B06'
const CORRECTION_ID = '01CORRECTION000000000B06'
const PREPARER_NAME = 'مُعِد الإشعار التجريبي'
const APPROVER_NAME = 'معتمد ثانٍ تجريبي'

const CORRECTION: BillingCorrectionRow = {
  id: CORRECTION_ID,
  legal_entity_id: 'TAJWAL',
  commercial_contract_id: CONTRACT_ID,
  work_package_id: null,
  period_of_work: '2026-07',
  original_billing_line_id: '01BILLINE000000000000000B6',
  adjusting_billing_line_id: null,
  basis_ref: 'attendance:01ATT0000000000000000B6',
  cause: 'attendance_reopened',
  source_ref: { attendance_record_id: '01ATT0000000000000000B6' },
  policy_applied: 'client_choice',
  target_credit_note_id: null,
  target_invoice_id: null,
  status: 'awaiting_choice',
  decided_by: null,
  decided_at: null,
  exception_ledger_entry_id: '01LEDGER000000000000000B6',
}

const INVOICE: InvoiceRow = {
  id: INVOICE_ID,
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT_ID,
  commercial_contract_id: CONTRACT_ID,
  work_package_id: null,
  period: '2026-07',
  template_id: null,
  status: 'issued',
  number: 'INV-2026-0009',
  issued_at: '2026-08-02T09:00:00+03:00',
  issued_by: 'U-1',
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
  client_approval_ref: null,
  line_row_count: 1,
  created_by: 'U-1',
  created_at: '2026-08-01T06:00:00+03:00',
  cancelled_by: null,
  cancelled_at: null,
  cancel_reason_code_id: null,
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
          message_en: `b06.spec.tsx has no route for ${method} ${url}`,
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
  serve('GET', /^\/api\/billing\/corrections(\?.*)?$/, {
    body: {
      rows: [CORRECTION],
      total_row_count: 1,
      totals: { by_status: { awaiting_choice: 1 } },
    },
  })
  serve('GET', /^\/api\/invoices(\?.*)?$/, {
    body: {
      rows: [INVOICE],
      total_row_count: 1,
      totals: { total: '400.0000', tax: '64.0000', grand_total: '464.000' },
    },
  })
  serve('GET', /^\/api\/users(\?.*)?$/, {
    body: {
      rows: [
        { id: 'U-1', login: 'u-1', display_name: PREPARER_NAME, status: 'نشط', realm: 'staff' },
        { id: 'U-2', login: 'u-2', display_name: APPROVER_NAME, status: 'نشط', realm: 'staff' },
      ],
      total_row_count: 2,
      totals: {},
    },
  })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'U-1', login: 'u-1', display_name: PREPARER_NAME },
      realm: 'staff',
      roles: ['project_manager'],
      role_names_ar: ['مدير المشروع'],
      permissions: ['billing.credit_note.manage', 'billing.correction.read'],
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
      <MemoryRouter initialEntries={[B6.path]}>
        <B06CreditNotes screen={B6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('B-6 lists pending corrections with cause and policy (spec §5 B-6, §2.7)', () => {
  it('GETs /billing/corrections and renders the Arabic cause, never the raw code', async () => {
    expect(B6.permission, 'B-6 registry permission drifted').toBe('billing.credit_note.manage')
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/billing\/corrections(\?.*)?$/).length === 0) {
        throw new Error(
          'B-6 never requested GET /billing/corrections — `seedCreditNotes()` still synthesises the ' +
            'list locally; T14 owes the read',
        )
      }
    })
    await waitFor(() => {
      const text = document.body.textContent ?? ''
      expect(text, 'the causa label «إعادة فتح الحضور» is absent').toContain('إعادة فتح الحضور')
    })
    expect(document.body.textContent ?? '', 'the raw cause code leaked').not.toContain(
      'attendance_reopened',
    )
  })
})

describe('B-6 gives a client_choice row the two routing buttons (spec §5 B-6, §2.7)', () => {
  it('POSTs /billing/corrections/{id}/choose with {policy} when a policy is chosen', async () => {
    serveBase()
    serve('POST', /^\/api\/billing\/corrections\/[^/]+\/choose$/, {
      body: { correction: { ...CORRECTION, policy_applied: 'credit_note', status: 'routed' } },
    })
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/billing\/corrections(\?.*)?$/).length === 0) {
        throw new Error('B-6 never read the corrections list, so no client_choice row can be routed')
      }
    })
    if (!clickIf(/إشعار دائن|تسوية الفترة التالية|اختيار/)) {
      throw new Error('a client_choice correction offers neither «إشعار دائن» nor «تسوية الفترة التالية»')
    }
    await waitFor(() => {
      if (callsTo('POST', /\/choose$/).length === 0) {
        throw new Error(
          'choosing a correction policy never reached POST /billing/corrections/{id}/choose — T14 owes it',
        )
      }
    })
    const body = bodyOf(callsTo('POST', /\/choose$/)[0])
    expect(['credit_note', 'next_period_adjustment'], 'the choose body carries no valid policy').toContain(
      body.policy,
    )
  })
})

describe('B-6’s second-approver picker excludes the preparer (spec §5 B-6, spec §1.2 CHECK)', () => {
  it('reads GET /users and omits the session’s own display name from the approver options', async () => {
    serveBase()
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/users(\?.*)?$/).length === 0) {
        throw new Error(
          'B-6 never requested GET /users — the approver pool still comes from `USERS` seed-data; ' +
            'T14 owes the read',
        )
      }
    })
    if (!clickIf(/إشعار دائن جديد/)) throw new Error('B-6 offers no «إشعار دائن جديد» control')
    // Select the issued invoice, then one of its lines, so the approver field renders.
    const selects = Array.from(document.querySelectorAll('select'))
    const invoiceSelect = selects.find((s) =>
      Array.from(s.options).some((o) => o.value === INVOICE_ID),
    ) as HTMLSelectElement | undefined
    if (invoiceSelect) fireEvent.change(invoiceSelect, { target: { value: INVOICE_ID } })
    await settle()
    const rowButtons = Array.from(document.querySelectorAll('tr[class]')).slice(0, 3)
    if (rowButtons[0]) fireEvent.click(rowButtons[0])
    await settle()

    const optionTexts = Array.from(document.querySelectorAll('select option')).map((o) => o.textContent ?? '')
    // The approved-newer surface must offer the second approver and exclude the preparer.
    expect(
      optionTexts.some((t) => t.includes(APPROVER_NAME)),
      `the second-approver pool never offers a non-preparer; options: ${optionTexts.join(' | ')}`,
    ).toBe(true)
    expect(
      optionTexts.some((t) => t.includes(PREPARER_NAME)),
      'the preparer appears in their own second-approver picker — the CHECK would reject it at 422',
    ).toBe(false)
  })
})
