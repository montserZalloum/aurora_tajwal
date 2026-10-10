import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BILLING_INVOICE_BASIS_LABEL_AR,
  COST_BASIS_LABEL_AR,
  HOUR_CLASS_LABEL_AR,
  SPECIAL_MONTH_BILLING_FACE_LABEL_AR,
} from '@tajwal/contracts'
import type { ClientRow, CommercialContractRow } from '@tajwal/contracts'
import A01Clients from '../../src/pages/admin/A01Clients'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-1's read-only billing-parameters card (phase-7 spec.md:436-437; R-36, R-37).
 * These assertions pin the contract fields and label maps the billing run reads; an
 * absent optional key is an old fixture, while an empty multiplier map is meaningful.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A1 = screenDef('A-1')

const CLIENT: ClientRow = {
  id: '01JCLIENT0000000000000BILL1',
  legal_entity_id: 'TAJWAL',
  code: 'CL-BILL',
  name_ar: 'شركة تجريبية',
  name_en: 'Billing Fixture Co',
  tags: [],
  status: 'active',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

/** The landed commercial-contract row shape; billing fields remain optional on old rows. */
const CONTRACT_WITHOUT_BILLING_FIELDS: CommercialContractRow = {
  id: '01JCONTRACT00000000BILL001',
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT.id,
  series_id: 'SERIES-BILL-01',
  contract_number: 'CNT-BILL-01',
  valid_from: '2026-01-01',
  valid_to: null,
  price_list_id: null,
  invoice_template_id: null,
  holiday_recognition_policy_id: null,
  special_month_billing_face: 'value',
  billable_default: true,
  external_reverify_days: 90,
  supersedes_commercial_contract_id: null,
  quotation_id: null,
  correction_policy: null,
  status: 'active',
  created_by: 'seed',
  created_at: '2026-01-04T07:00:01.000Z',
}

const CONTRACT_WITH_BILLING_FIELDS: CommercialContractRow = {
  ...CONTRACT_WITHOUT_BILLING_FIELDS,
  bills_rest_pay: true,
  billing_class_multipliers: { overtime: '1.2500' },
  cost_basis: 'gross_plus_employer_ss',
  tax_rate: '0.1600',
  currency: 'JOD',
  billing_invoice_basis: 'signed_sheet',
  billing_terms_unconfirmed: true,
}

let contractRows: CommercialContractRow[]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const listOf = <T,>(rows: readonly T[]) => ({ rows, total_row_count: rows.length, totals: {} })

beforeEach(() => {
  contractRows = [CONTRACT_WITH_BILLING_FIELDS]
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://tajwal.test')
    if (url.pathname === '/api/clients') return json(listOf([CLIENT]))
    if (url.pathname === `/api/clients/${CLIENT.id}/commercial-contracts`) return json(listOf(contractRows))
    if (url.pathname === '/api/sites' || url.pathname === '/api/price-lists') return json(listOf([]))
    return json({ code: 'NotFound', message_ar: 'المورد غير موجود', message_en: 'not found' }, 404)
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mountA1() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A1.path]}>
        <A01Clients screen={A1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function billingCard(): Promise<HTMLElement> {
  await screen.findByText('معايير الفوترة')
  const card = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((candidate) =>
    candidate.querySelector('header')?.textContent?.includes('معايير الفوترة'),
  )
  if (!card) throw new Error('A-1 rendered the card title outside its card')
  return card
}

function fieldValue(root: HTMLElement, labelText: string): string {
  const label = Array.from(root.querySelectorAll<HTMLLabelElement>('label')).find(
    (candidate) => candidate.textContent?.trim() === labelText,
  )
  if (!label) throw new Error(`the billing card has no field labelled «${labelText}»`)
  const value = label.parentElement?.querySelector<HTMLElement>('.fld')
  if (!value) throw new Error(`the billing card field «${labelText}» has no read-only value`)
  return (value.textContent ?? '').trim()
}

describe('A-1 shows the contract billing parameters read-only', () => {
  it('shows every field with the contracts labels and no editable controls', async () => {
    mountA1()
    const card = await billingCard()

    expect(fieldValue(card, 'بدل الراحة الأسبوعية')).toBe('نعم')
    expect(fieldValue(card, 'مضاعفات الفوترة')).toContain(HOUR_CLASS_LABEL_AR.overtime)
    expect(fieldValue(card, 'مضاعفات الفوترة')).toContain('1.2500')
    expect(fieldValue(card, 'وجه الفوترة للأشهر الخاصة')).toBe(
      SPECIAL_MONTH_BILLING_FACE_LABEL_AR[CONTRACT_WITH_BILLING_FIELDS.special_month_billing_face],
    )
    expect(fieldValue(card, 'نسبة الضريبة')).toContain('0.1600')
    expect(fieldValue(card, 'العملة')).toBe('JOD')
    expect(fieldValue(card, 'أساس التكلفة')).toBe(COST_BASIS_LABEL_AR.gross_plus_employer_ss)
    expect(fieldValue(card, 'أساس الفاتورة')).toBe(BILLING_INVOICE_BASIS_LABEL_AR.signed_sheet)
    expect(within(card).getByText('غير مؤكدة')).toBeTruthy()
    expect(card.querySelectorAll('input, select, textarea, button')).toHaveLength(0)
  })

  it('says «غير محدد» for billing columns absent from an older typed row', async () => {
    contractRows = [CONTRACT_WITHOUT_BILLING_FIELDS]
    mountA1()
    const card = await billingCard()

    for (const label of [
      'بدل الراحة الأسبوعية',
      'مضاعفات الفوترة',
      'أساس التكلفة',
      'نسبة الضريبة',
      'العملة',
      'أساس الفاتورة',
      'حالة الشروط التجارية',
    ]) {
      await waitFor(() => expect(fieldValue(card, label)).toBe('غير محدد'))
    }
  })

  it('explains that an empty multiplier map leaves prices to the price list', async () => {
    contractRows = [{ ...CONTRACT_WITH_BILLING_FIELDS, billing_class_multipliers: {} }]
    mountA1()
    const card = await billingCard()

    expect(fieldValue(card, 'مضاعفات الفوترة')).toBe('بلا مضاعفات — الأسعار كما في قائمة الأسعار')
  })
})
