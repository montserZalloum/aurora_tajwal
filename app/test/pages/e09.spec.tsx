/**
 * E-9 contract test: docs/phases/phase-8-reporting-migration/spec.md §5 and gate.md:28,38;
 * P8-RULINGS.md R-6/R-9/A-6/A-7/A-10/A-15. PD-164, P8-T16. Golden batch values are
 * synthetic. The page currently imports @tajwal/seed-data instead of reading these API
 * contracts, so the fetch-flow cases are red until the P8-T16 wiring lands.
 */
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authMeResponseSchema,
  migrationControlTotalRowSchema,
  openingBalanceBatchRowSchema,
  openingBalanceBatchesResponseSchema,
  openingBalanceBatchDetailResponseSchema,
  openingBalancePasteRequestSchema,
  openingBalancePasteDiffResponseSchema,
  applyOpeningBalancePasteResponseSchema,
  explainControlTotalResponseSchema,
  postOpeningBalanceBatchResponseSchema,
  openingBalancePlanRowSchema,
  overrideListResponseSchema,
  payrollOverrideRowSchema,
} from '@tajwal/contracts'
import E09OpeningBalances from '../../src/pages/employee/E09OpeningBalances'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

const BATCH_ID = 'SYNTHETIC-P8-E09-BATCH'
const PERSON_ID = 'SYNTHETIC-P8-E09-PERSON'
const ENTERER_ID = 'SYNTHETIC-P8-E09-ENTERER'
const PLAN_KINDS = [
  'advance_plan', 'withheld_unvouchered', 'suspense', 'leave_balance',
  'ss_registered_wage', 'hire_date', 'in_flight_transfer', 'open_review_item',
] as const
const CONTROL_KEYS = [
  'advances_total', 'advances_outstanding_total', 'advances_withheld_total',
  'withheld_unvouchered_total', 'suspense_held_total', 'leave_liability_days:ANNUAL',
  'ss_registered_wage_total', 'hire_date_verified_count', 'persons_in_batch_count',
  'in_flight_transfer_count', 'open_review_item_count',
] as const
const KIND_LABELS: Record<(typeof PLAN_KINDS)[number], string> = {
  advance_plan: 'خطط السلف',
  withheld_unvouchered: 'سلم لم توزع',
  suspense: 'الأمانات',
  leave_balance: 'أرصدة الإجازات',
  ss_registered_wage: 'أجر الضمان المسجّل',
  hire_date: 'تاريخ التعيين',
  in_flight_transfer: 'التحويلات قيد الحركة',
  open_review_item: 'بنود المراجعة المفتوحة',
}
const CONTROL_LABELS: Record<(typeof CONTROL_KEYS)[number], string> = {
  advances_total: 'إجمالي السلف الافتتاحية',
  advances_outstanding_total: 'رصيد السلف المتبقي',
  advances_withheld_total: 'الأقساط المرحّلة قبل القطع',
  withheld_unvouchered_total: 'سلم لم توزع',
  suspense_held_total: 'الأمانات الموقوفة',
  'leave_liability_days:ANNUAL': 'أيام الإجازة السنوية',
  ss_registered_wage_total: 'أجر الضمان المسجّل',
  hire_date_verified_count: 'تواريخ التعيين المثبتة',
  persons_in_batch_count: 'الأشخاص في الدفعة',
  in_flight_transfer_count: 'التحويلات قيد الحركة',
  open_review_item_count: 'بنود المراجعة المفتوحة',
}

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E9 = screenDef('E-9')
const when = '2026-09-01T00:00:00.000Z'

/** Every row stub is parsed by the contract that the app and API share. */
function contractPayloads() {
  const batch = openingBalanceBatchRowSchema.parse({
    id: BATCH_ID,
    legal_entity_id: 'SYNTHETIC-LEGAL-ENTITY',
    as_of_date: '2026-09-01',
    label_ar: 'دفعة ترحيل اصطناعية — E-9',
    status: 'entering',
    opened_by: ENTERER_ID,
    opened_at: when,
    closed_by: null,
    closed_at: null,
    customer_control_sheet_key: 'synthetic/e09/control-totals.xlsx',
    control_source: 'customer',
    notes: 'Synthetic E-9 page test; no client data.',
  })
  const plans = PLAN_KINDS.map((kind, index) => openingBalancePlanRowSchema.parse({
    id: `SYNTHETIC-P8-E09-PLAN-${index + 1}`,
    batch_id: BATCH_ID,
    legal_entity_id: batch.legal_entity_id,
    person_id: PERSON_ID,
    employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT',
    kind,
    status: kind === 'hire_date' || kind === 'withheld_unvouchered' ? 'entered' : 'verified',
    amount: kind === 'advance_plan' ? '1000.0000' : kind === 'suspense' ? '568.33' : null,
    days: kind === 'leave_balance' ? '6.00' : null,
    leave_type_id: kind === 'leave_balance' ? 'SYNTHETIC-ANNUAL' : null,
    contract_year_anchor: kind === 'leave_balance' ? '2026-01-01' : null,
    expires_on: null,
    voucher_no: kind === 'advance_plan' ? 'SYN-E09-1000' : null,
    voucher_date: kind === 'advance_plan' ? '2026-08-01' : null,
    disbursed_channel: kind === 'advance_plan' ? 'bank' : null,
    installments_total: kind === 'advance_plan' ? 3 : null,
    installments_posted: kind === 'advance_plan' ? 1 : null,
    hold_reason_code_id: kind === 'suspense' ? 'SYNTHETIC-MIG-HOLD' : null,
    held_since: kind === 'suspense' ? '2026-08-01' : null,
    ss_enrolled: kind === 'ss_registered_wage' ? true : null,
    ss_number: kind === 'ss_registered_wage' ? 'SYN-SS-E09' : null,
    ss_enrolled_from: kind === 'ss_registered_wage' ? '2022-01-01' : null,
    hire_date: kind === 'hire_date' ? '2019-03-01' : null,
    transfer_from_ref: null,
    transfer_to_ref: null,
    transfer_kind: null,
    transfer_seconds: null,
    review_kind: null,
    review_subject_ref: null,
    source_ref: `SYNTHETIC/E09/${kind}/A${index + 2}`,
    note: 'Synthetic E-9 contract fixture.',
    entered_by: kind === 'withheld_unvouchered' ? 'SYNTHETIC-P8-E09-OTHER-ENTERER' : ENTERER_ID,
    entered_at: when,
    verified_by: kind === 'hire_date' || kind === 'withheld_unvouchered' ? null : 'SYNTHETIC-P8-E09-VERIFIER',
    verified_at: kind === 'hire_date' || kind === 'withheld_unvouchered' ? null : when,
    posted_at: null,
    posted_ref: null,
    void_reason_code_id: null,
    voided_by: null,
    voided_at: null,
    superseded_by_plan_id: null,
  }))
  const controlRows = CONTROL_KEYS.map((key, index) => migrationControlTotalRowSchema.parse({
    id: `SYNTHETIC-P8-E09-CONTROL-${index + 1}`,
    batch_id: BATCH_ID,
    legal_entity_id: batch.legal_entity_id,
    key,
    label_ar: CONTROL_LABELS[key],
    unit: key.startsWith('leave_liability_days:') ? 'days' : key.endsWith('_count') ? 'count' : 'money',
    control_value: key === 'advances_outstanding_total' ? '666.6667' : '0.0000',
    supplied_by: 'Synthetic E-9 workbook',
    supplied_at: when,
    source_document_key: `synthetic/e09/control-totals/${key}.xlsx`,
    system_value: key === 'advances_outstanding_total' ? '656.6667' : '0.0000',
    live_value: null,
    difference: key === 'advances_outstanding_total' ? '-10.0000' : '0.0000',
    computed_at: when,
    status: key === 'advances_outstanding_total' ? 'mismatch' : 'match',
    explained_by: null,
    explanation_reason_code_id: null,
    explanation_note: null,
    explained_at: null,
  }))
  const pasteDiff = openingBalancePasteDiffResponseSchema.parse({
    diff_id: 'SYNTHETIC-P8-E09-DIFF',
    mapping: {
      A: { field: 'job_number', unit: 'identifier' },
      B: { field: 'amount', unit: 'JOD' },
      C: { field: 'voucher_no', unit: 'text' },
    },
    rows: [
      { row_number: 2, person: { person_id: PERSON_ID, master_job_number: 'SYN-82001' }, values: { amount: { value: '1000.0000', unit: 'JOD' }, voucher_no: { value: 'SYN-E09-1000', unit: 'text' } }, warnings: [], errors: [] },
      { row_number: 3, person: { person_id: PERSON_ID, master_job_number: 'SYN-82002' }, values: { amount: { value: '200.0000', unit: 'JOD' } }, warnings: ['Name differs from person resolved by job number.'], errors: ['G3: malformed voucher date 19-4--2026.'] },
    ],
    computed_totals: { amount: { value: '1200.0000', unit: 'JOD' } },
    unattributed_totals: {},
    sheet_totals_ignored: [{
      row_number: 4,
      label_columns: ['A'],
      raw_text: 'إجمالي الورقة',
      totals: { amount: { value: '1150.0000', unit: 'JOD' } },
      errors: [],
    }],
  })
  const overrides = overrideListResponseSchema.parse({
    rows: [
      {
        id: 'SYNTHETIC-P8-E09-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'MIG-UNEXPLAINED' } },
        status: 'applied',
        proposed_by: ENTERER_ID,
        approved_by: 'SYNTHETIC-P8-E09-VERIFIER',
        proposed_by_display_name: 'مدخل اصطناعي',
        approved_by_display_name: 'مراجع اصطناعي',
        applied_value: '45.0000',
        money_effect: '5.0000',
      },
      {
        id: 'SYNTHETIC-P8-E09-EXPLAINED-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'MIG-CONTROL-EXPLAINED' } },
        status: 'applied',
        proposed_by: ENTERER_ID,
        approved_by: 'SYNTHETIC-P8-E09-VERIFIER',
        proposed_by_display_name: 'مدخل اصطناعي',
        approved_by_display_name: 'مراجع اصطناعي',
        applied_value: '40.0000',
        money_effect: null,
      },
      {
        id: 'SYNTHETIC-P8-E09-PROPOSED-OVERRIDE',
        subject_ref: { person_id: PERSON_ID, employment_contract_id: 'SYNTHETIC-P8-E09-CONTRACT', migration: { kind: 'MIG-PERSONAL-RATE' } },
        status: 'proposed',
        proposed_by: ENTERER_ID,
        approved_by: null,
        proposed_by_display_name: 'مدخل اصطناعي',
        applied_value: '46.0000',
        money_effect: '6.0000',
      },
    ],
    total_row_count: 3,
    totals: {},
  })
  return {
    batch,
    batches: openingBalanceBatchesResponseSchema.parse({ rows: [batch], total_row_count: 1 }),
    plans,
    controls: controlRows,
    pasteDiff,
    overrides,
  }
}

function installFetchStub() {
  const payload = contractPayloads()
  let status = payload.batch.status
  const requests: Array<{ path: string; method: string; body: unknown }> = []
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method?.toUpperCase() ?? 'GET'
    const path = url.pathname
    const sentBody = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown
    requests.push({ path, method, body: sentBody })
    let body: unknown = { rows: [], total_row_count: 0 }
    if (path.endsWith('/auth/me') && method === 'GET') body = authMeResponseSchema.parse({
      user: { id: ENTERER_ID, login: 'synthetic-enterer', display_name: 'مدخل اصطناعي' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: [
        'payroll.opening_balance.manage', 'payroll.opening_balance.verify',
        'payroll.opening_balance.explain', 'payroll.opening_balance.post',
        'payroll.opening_balance.internal_close', 'audit.override.migrate',
      ],
      scopes: [{ kind: 'legal_entity', ref: 'SYNTHETIC-LEGAL-ENTITY' }],
      field_visibility: {},
    })
    else if (path.endsWith('/opening-balances/batches') && method === 'GET') body = payload.batches
    else if (path.endsWith(`/opening-balances/batches/${BATCH_ID}`) && method === 'GET') body = openingBalanceBatchDetailResponseSchema.parse({
      batch: openingBalanceBatchRowSchema.parse({ ...payload.batch, status }),
      plans: payload.plans,
      control_totals: payload.controls,
    })
    else if (path.includes('/plans') && method === 'GET') body = payload.plans
    else if (path.includes('/control-totals') && method === 'GET') body = payload.controls
    else if (path.endsWith('/paste') && method === 'POST') {
      openingBalancePasteRequestSchema.parse(sentBody)
      body = openingBalancePasteDiffResponseSchema.parse(payload.pasteDiff)
    }
    else if (path.endsWith('/apply') && method === 'POST') body = applyOpeningBalancePasteResponseSchema.parse({ applied_plan_count: 1, skipped: [] })
    else if (path.endsWith('/verify') && method === 'POST') {
      const planId = path.split('/').at(-2)
      const target = payload.plans.find((plan) => plan.id === planId) ?? payload.plans[0]
      if (!target) throw new Error('synthetic E-9 verify response row is missing')
      body = openingBalancePlanRowSchema.parse({ ...target, status: 'verified', verified_by: 'SYNTHETIC-P8-E09-VERIFIER', verified_at: when })
    }
    else if (path.endsWith('/control-totals') && method === 'PUT') body = payload.controls.map((row) => migrationControlTotalRowSchema.parse(row))
    else if (path.endsWith('/reconcile') && method === 'POST') body = payload.controls.map((row) => migrationControlTotalRowSchema.parse(row))
    else if (path.endsWith('/explain') && method === 'POST') body = explainControlTotalResponseSchema.parse({ ...payload.controls[1], status: 'explained', explained_by: ENTERER_ID, explanation_reason_code_id: 'SYNTHETIC-MIG-CONTROL-EXPLAINED', explanation_note: 'Synthetic explanation.', explained_at: when })
    else if (path.endsWith('/post') && method === 'POST') {
      status = 'posted'
      body = postOpeningBalanceBatchResponseSchema.parse({ batch_id: BATCH_ID, posted_plan_count: PLAN_KINDS.length })
    }
    else if (path.includes('/overrides') && method === 'GET') body = payload.overrides
    else if (path.includes('/overrides/') && path.endsWith('/void') && method === 'POST') {
      body = payrollOverrideRowSchema.parse({ ...payload.overrides.rows[0], status: 'void' })
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchStub)
  return { fetchStub, requests }
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E9.path]}>
        <E09OpeningBalances screen={E9} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('E-9 opening balances (P8-T16)', () => {
  it('loads the batch header, all eight per-kind cards, and the exact control-total set', async () => {
    const { fetchStub } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches')), 'P8-T16 must fetch the opening-balance batch from the API').toBe(true))
    expect(screen.getByText('دفعة ترحيل اصطناعية — E-9')).toBeInTheDocument()
    for (const label of Object.values(KIND_LABELS)) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    const accessibleRows = screen.getAllByRole('row')
    for (const label of Object.values(CONTROL_LABELS)) {
      expect(accessibleRows.some((row) => row.textContent?.includes(label))).toBe(true)
    }
    expect(screen.getByText('-10.0000')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/±\s*0\.5/)
    const hireDateRow = screen.getAllByRole('row').find((row) => row.textContent?.includes('تاريخ التعيين') && row.querySelector('button'))
    expect(hireDateRow).toBeDefined()
    expect(within(hireDateRow as HTMLElement).getByRole('button', { name: /تحقق|verify/i })).toBeDisabled()
    const otherEntererRow = screen.getAllByRole('row').find((row) => row.textContent?.includes('سلم لم توزع') && row.querySelector('button'))
    expect(otherEntererRow).toBeDefined()
    expect(within(otherEntererRow as HTMLElement).getByRole('button', { name: /تحقق|verify/i })).toBeEnabled()
    expect(document.body.textContent).not.toContain('hire_date')
    expect(document.body.textContent).not.toContain('advances_outstanding_total')
    for (const key of [...PLAN_KINDS, ...CONTROL_KEYS]) expect(document.body.textContent).not.toContain(key)
    const exportLinks = screen.getAllByRole('link', { name: /pdf|excel|تصدير|تحميل/i })
    expect(exportLinks.some((link) => (link as HTMLAnchorElement).href.includes('reconciliation'))).toBe(true)
  })

  it('pastes, maps, diffs, applies, enforces four eyes, reconciles at zero tolerance, explains, posts and locks', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/opening-balances/batches')), 'P8-T16 must fetch the opening-balance batch before paste').toBe(true))
    fireEvent.click(screen.getByRole('button', { name: /لصق|paste/i }))
    const mapping = await screen.findByRole('dialog')
    expect(within(mapping).getByText(/job number|رقم الوظيفة/i)).toBeInTheDocument()
    expect(within(mapping).getByText(/JOD|دينار/i)).toBeInTheDocument()
    fireEvent.click(within(mapping).getByRole('button', { name: /معاينة|عرض الفروقات|diff/i }))
    expect(await screen.findByText(/G3.*19-4--2026/)).toBeInTheDocument()
    expect(screen.getByText(/name differs|الاسم.*تحذير/i)).toBeInTheDocument()
    const diffDialog = screen.getByRole('dialog')
    const errorRow = within(diffDialog).getByText(/G3.*19-4--2026/).closest('tr')
    const warningRow = within(diffDialog).getByText(/name differs|الاسم.*تحذير/i).closest('tr')
    expect(errorRow?.className).toMatch(/red/)
    expect(warningRow?.className).toMatch(/amber/)
    const valueRow = within(diffDialog).getByText(/1000\.0000/).closest('tr')
    expect(valueRow).not.toBeNull()
    expect(within(valueRow as HTMLElement).getByText(/JOD|دينار/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /تحقق|verify/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /تطبيق|apply/i }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/apply'))).toBe(true))
    expect(screen.getByText(/1200\.0000/)).toBeInTheDocument()
    expect(screen.getByText(/1150\.0000/)).toBeInTheDocument()
    expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/paste'))).toBe(true)
    expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/apply'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /مطابقة|reconcile/i }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/reconcile'))).toBe(true))
    expect(screen.getByText(/10\.0000/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/±\s*0?\.5/)
    fireEvent.click(screen.getByRole('row', { name: /رصيد السلف المتبقي/ }))
    expect(await screen.findByRole('dialog', { name: /شرح|explain/i })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/سبب|reason/i), { target: { value: 'SYNTHETIC-MIG-CONTROL-EXPLAINED' } })
    fireEvent.change(screen.getByLabelText(/ملاحظة|note/i), { target: { value: 'Synthetic control-sheet explanation.' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ التفسير|explain/i }))
    fireEvent.click(screen.getByRole('button', { name: /ترحيل الدفعة|post/i }))
    const confirm = await screen.findByRole('dialog', { name: /تأكيد الترحيل|confirm post/i })
    for (const label of Object.values(KIND_LABELS)) {
      expect(within(confirm).getByText(new RegExp(`${label}[^\d]*1|1[^\d]*${label}`))).toBeInTheDocument()
    }
    fireEvent.click(within(confirm).getByRole('button', { name: /تأكيد|post/i }))
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).endsWith('/post'))).toBe(true))
    expect(screen.getByText(/مقفل|locked/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /لصق|paste/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /ترحيل الدفعة|post/i })).toBeDisabled()
    for (const edit of screen.getAllByRole('button', { name: /تعديل|edit/i })) expect(edit).toBeDisabled()
    expect(requests.some((request) => request.path.endsWith('/explain') && request.method === 'POST')).toBe(true)
    expect(requests.some((request) => request.path.endsWith('/post') && request.method === 'POST')).toBe(true)
  })

  it('shows the migrated overrides panel and the MIG-UNEXPLAINED chase-list row', async () => {
    const { fetchStub, requests } = installFetchStub()
    renderPage()
    await waitFor(() => expect(fetchStub.mock.calls.some(([url]) => String(url).includes('/overrides')), 'P8-T16 must fetch the migrated overrides for the A-10 panel').toBe(true))
    fireEvent.click(screen.getByRole('button', { name: /تجاوزات مرحّلة/ }))
    const unexplainedRow = await screen.findByRole('row', { name: /MIG-UNEXPLAINED/ })
    expect(unexplainedRow).toBeInTheDocument()
    const proposedRow = screen.getByRole('row', { name: /MIG-PERSONAL-RATE/ })
    expect(within(proposedRow).getByRole('button', { name: /اعتماد|approve/i })).toBeDisabled()
    expect(screen.getByRole('row', { name: /MIG-CONTROL-EXPLAINED/ })).toBeInTheDocument()
    fireEvent.click(within(unexplainedRow).getByRole('button', { name: /إبطال|void/i }))
    const voidDialog = await screen.findByRole('dialog', { name: /إبطال|void/i })
    fireEvent.change(within(voidDialog).getByLabelText(/رمز السبب|reason code/i), { target: { value: 'SYNTHETIC-MIG-CONTROL-EXPLAINED' } })
    fireEvent.change(within(voidDialog).getByLabelText(/ملاحظة|note/i), { target: { value: 'Synthetic replacement reason differs from the new standing reason.' } })
    fireEvent.click(within(voidDialog).getByRole('button', { name: /حفظ|إبطال|void/i }))
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.path.endsWith('/void'))).toBe(true))
    expect(requests.find((request) => request.method === 'POST' && request.path.endsWith('/void'))?.body).toMatchObject({ reason_code_id: 'SYNTHETIC-MIG-CONTROL-EXPLAINED' })
    expect(screen.getByRole('button', { name: /ترحيل صف|migrate one row/i })).toBeInTheDocument()
  })

  it('uses API-owned rows instead of seed data', async () => {
    const source = await readFile(resolve(process.cwd(), 'src/pages/employee/E09OpeningBalances.tsx'), 'utf8')
    expect(source.includes('@tajwal/seed-data'), 'E09 still reads @tajwal/seed-data').toBe(false)
  })

  it('does not compute totals in the browser', async () => {
    const source = await readFile(resolve(process.cwd(), 'src/pages/employee/E09OpeningBalances.tsx'), 'utf8')
    expect(source.match(/\.reduce\s*\(/g), 'E09 still calculates totals in the browser').toBeNull()
  })
})
