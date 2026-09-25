import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BillingCorrectionRow, CreditNoteRow, InvoiceRow } from '@tajwal/contracts'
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
 * (`api.ts:291`), `creditNotesListResponseSchema` (`api.ts:347`). The second approver is a CHECK
 * (`approved_by <> prepared_by`, spec §1.2) and a `422 SecondApproverRequired` from the API (gate
 * `credit-note-second-approver`). There is NO approver picker (R-38): `POST /credit-notes/{id}/approve`
 * is called BY the approver — approved_by is the actor — so the spec's «picker excludes the preparer» reads as
 * «the preparer cannot approve their own note; anyone else holding the code can».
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

/** Two DRAFT credit notes against INVOICE: one prepared by the session user (U-1), one by U-2. */
function creditNote(id: string, preparedBy: string): CreditNoteRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    invoice_id: INVOICE_ID,
    number: null,
    status: 'draft',
    purpose: 'correction',
    reason_code_id: '01REASON00000000000000B6',
    note: null,
    prepared_by: preparedBy,
    prepared_at: '2026-08-05T09:00:00+03:00',
    approved_by: null,
    approved_at: null,
    issued_at: null,
    issued_by: null,
    total: '-40.0000',
    tax: '-6.4000',
    currency: 'JOD',
    grand_total: '-46.400',
  }
}
const OWN_NOTE_ID = '01CREDITNOTE0000000OWNB6'
const OTHER_NOTE_ID = '01CREDITNOTE000000OTHRB6'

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
  serve('GET', /^\/api\/credit-notes(\?.*)?$/, {
    body: {
      rows: [creditNote(OWN_NOTE_ID, 'U-1'), creditNote(OTHER_NOTE_ID, 'U-2')],
      total_row_count: 2,
      totals: { by_status: { draft: 2 }, total: '-80.0000' },
    },
  })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'U-1', login: 'u-1', display_name: PREPARER_NAME },
      realm: 'staff',
      roles: ['project_manager'],
      role_names_ar: ['مدير المشروع'],
      permissions: ['billing.credit_note.manage', 'billing.credit_note.approve', 'billing.correction.read', 'billing.correction.choose'],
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

describe('B-6: the preparer cannot approve their own credit note (spec §1.2 CHECK, R-38)', () => {
  it('disables «اعتماد» on the session user’s own draft and approves another user’s draft', async () => {
    serveBase()
    serve('POST', new RegExp(`^/api/credit-notes/${OTHER_NOTE_ID}/approve$`), {
      body: { credit_note: { ...creditNote(OTHER_NOTE_ID, 'U-2'), status: 'approved', approved_by: 'U-1' }, lines: [] },
    })
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/credit-notes(\?.*)?$/).length === 0) {
        throw new Error('B-6 never requested GET /credit-notes — the notes still come from seed-data; T14 owes the read')
      }
    })
    const rowOf = (id: string) =>
      Array.from(document.querySelectorAll('tr')).find((tr) => tr.getAttribute('data-id') === id)
    await waitFor(() => {
      if (!rowOf(OWN_NOTE_ID) || !rowOf(OTHER_NOTE_ID)) {
        throw new Error('B-6 renders no <tr data-id> row per credit note (OWN and OTHER)')
      }
    })
    const approveIn = (id: string) =>
      Array.from(rowOf(id)?.querySelectorAll('button') ?? []).find((b) => /اعتماد/.test(b.textContent ?? '')) as
        | HTMLButtonElement
        | undefined

    const own = approveIn(OWN_NOTE_ID)
    expect(
      own === undefined || own.disabled,
      'the preparer is offered an enabled «اعتماد» on their own note — the CHECK would reject it at 422',
    ).toBe(true)
    expect(document.body.textContent ?? '', 'the reason the preparer cannot approve is not stated').toContain(
      'يعتمده مستخدم غير مُعِدّه',
    )

    const other = approveIn(OTHER_NOTE_ID)
    expect(other, 'a note prepared by someone else offers no «اعتماد»').toBeDefined()
    expect(other?.disabled, '«اعتماد» on another user’s note is disabled').toBe(false)
    fireEvent.click(other!)
    await settle()
    // A confirm step is allowed; click through it if the page has one.
    clickIf(/^\s*(تأكيد|اعتماد الإشعار|نعم)/)
    await waitFor(() => {
      if (callsTo('POST', new RegExp(`^/api/credit-notes/${OTHER_NOTE_ID}/approve$`)).length === 0) {
        throw new Error('approving another user’s note never POSTed /credit-notes/{id}/approve')
      }
    })
    expect(
      callsTo('POST', new RegExp(`^/api/credit-notes/${OWN_NOTE_ID}/approve$`)),
      'the page POSTed approve for the preparer’s own note',
    ).toHaveLength(0)
  })
})
