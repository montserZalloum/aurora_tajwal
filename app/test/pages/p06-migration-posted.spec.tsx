/**
 * P-6 migration marker assertion: P8-RULINGS.md R-6; phase-5 gate.md §3 item 6.
 * P8-T05 posts the row with migration_posted=true and P-6 renders «مرحّل قبل التشغيل»
 * for that marker even though posted_payslip_line_id is null. Every API stub is parsed
 * by its @tajwal/contracts schema; data is synthetic.
 */
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import {
  advanceInstallmentsResponseSchema,
  advanceListResponseSchema,
  advanceReconciliationResponseSchema,
  authMeResponseSchema,
} from '@tajwal/contracts'
import P06Advances from '../../src/pages/payroll/P06Advances'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

const ADVANCE_ID = 'SYNTHETIC-P8-BR12-ADVANCE'
const P6 = SCREENS.find((entry): entry is ScreenDef => entry.id === 'P-6')
if (!P6) throw new Error('P-6 is missing from the screen registry')

const advanceRows = advanceListResponseSchema.parse({
  rows: [{
    id: ADVANCE_ID,
    legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY',
    person_id: 'SYNTHETIC-P8-BR12-PERSON',
    requested_amount: '1000.0000',
    approved_amount: '1000.0000',
    voucher_no: 'SYN-BR12-1000',
    pay_cycle_id: null,
    channel: 'bank',
    disbursed_at: '2026-08-01T00:00:00.000Z',
    status: 'disbursed',
    recovery_status: 'none',
    recovery_opened_at: null,
    requested_at: '2026-07-01T00:00:00.000Z',
    reviewed_by: 'SYNTHETIC-P8-ENTERER',
    approved_by: 'SYNTHETIC-P8-VERIFIER',
    statement_ref: null,
    request_window_id: null,
    created_at: '2026-07-01T00:00:00.000Z',
    // A pre-plan advance: main's E2E-R02-007 schedule fields are all null.
    issue_date: null,
    first_due_period: null,
    instalment_mode: null,
    instalment_count: null,
    instalment_amount: null,
    recovered_amount: '333.3333',
    outstanding_amount: '666.6667',
    person_name_ar: 'مستفيد اصطناعي لاختبار قسط مرحّل قبل التشغيل',
    master_job_number: 'SYN-BR12-001',
  }],
  total_row_count: 1,
  totals: { by_status: { disbursed: 1 }, outstanding_total: '666.6667' },
})
const installments = advanceInstallmentsResponseSchema.parse({
  advance_id: ADVANCE_ID,
  rows: [
    { advance_id: ADVANCE_ID, legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY', sequence: 1, due_period: '2026-08', amount: '333.3333', posted_payslip_line_id: null, migration_posted: true },
    { advance_id: ADVANCE_ID, legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY', sequence: 2, due_period: '2026-09', amount: '333.3333', posted_payslip_line_id: null, migration_posted: false },
    { advance_id: ADVANCE_ID, legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY', sequence: 3, due_period: '2026-10', amount: '333.3334', posted_payslip_line_id: null, migration_posted: false },
  ],
  total_row_count: 3,
  totals: {},
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('renders migration_posted as «مرحّل قبل التشغيل» on the P-6 installment row', async () => {
  const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname
    let body: unknown = { rows: [], total_row_count: 0, totals: {} }
    if (path.endsWith('/auth/me')) body = authMeResponseSchema.parse({
      user: { id: 'SYNTHETIC-P8-P6-READER', login: 'synthetic-p6-reader', display_name: 'قارئ اصطناعي' },
      realm: 'staff', roles: ['payroll_accountant'], permissions: ['payroll.advance.read'],
      scopes: [{ kind: 'legal_entity', ref: 'SYNTHETIC-LEGAL-ENTITY' }], field_visibility: {},
    })
    else if (path.endsWith('/advances/reconciliation')) body = advanceReconciliationResponseSchema.parse({
      pay_cycle_id: null, vouchered_total: '0.0000', withheld_total: '0.0000', gap: '0.0000', unmatched_rows: [], total_row_count: 0,
    })
    else if (path.endsWith('/advances')) body = advanceRows
    else if (path.endsWith(`/advances/${ADVANCE_ID}/installments`)) body = advanceInstallmentsResponseSchema.parse(installments)
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchStub)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P6.path]}>
        <P06Advances screen={P6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByText('مستفيد اصطناعي لاختبار قسط مرحّل قبل التشغيل')
  fireEvent.click(screen.getByRole('button', { name: 'الأقساط' }))
  await screen.findByText('أقساط السلفة')
  await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes(`/advances/${ADVANCE_ID}/installments`))).toBe(true))
  expect(screen.getByText('مرحّل قبل التشغيل')).toBeInTheDocument()
})
