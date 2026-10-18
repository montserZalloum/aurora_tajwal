import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PAYMENT_CHANNEL_LABEL_AR,
  PAYMENT_CHANNELS,
  holdPaymentInstructionSchema,
  validateChannelData,
  type PaymentFileRow,
  type PaymentInstructionRow,
  type SuspenseBalanceRow,
} from '@tajwal/contracts'
import P10Disbursement from '../../src/pages/payroll/P10Disbursement'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { currentPeriod, shiftPeriod } from '../../src/lib/business-date'
import { TESTIDS } from '../../src/testids'

/**
 * P-10 «الصرف وتعليمات الدفع» against the real API (phase-5 spec §6.5 «P-10»;
 * gate.md §3 item 8, second half).
 *
 * The §6.5 line: *"channel tabs from instructions; per-channel required-field
 * validation from the contracts' schemas; held list with suspense; hold/release with
 * the same-actor error surfaced; payment file generate/export/transmit/recall."*
 * gate.md §3 item 8: *"hold the instruction (reason) → it appears in the held list with
 * a suspense balance; generate the علاونة payment file → the held worker is absent and
 * the file states its row count; try to release as the holder → the same-actor error;
 * release as another user."*
 *
 * Payloads, from the contracts:
 *   - `paymentInstructionRowSchema` (`rows.ts:573-591`), `suspenseBalanceRowSchema`
 *     (`rows.ts:614-627`), `heldPaymentsResponseSchema` (`payments.ts:75-84`)
 *   - `holdPaymentInstructionSchema` `{reason_code_id}` (`payments.ts:44`)
 *   - `putPaymentChannelDataSchema` (`payments.ts:51-66`) — `validateChannelData`
 *     (channels.ts:91) is the SAME predicate the server runs; a wallet with a NAME in
 *     the `phone` field fails `walletChannelDataSchema` (`channels.ts:43-46`, `07\\d{8}`)
 *     and the instruction stays `incomplete` (PD-365: present-but-invalid is incomplete)
 *   - `paymentFileRowSchema` (`rows.ts:594-611`) + `createPaymentFileResponseSchema`
 *     `{id, instruction_count, total}` (`payments.ts:29-34`); `recallPaymentFileSchema`
 *     `{reason_code_id}` (`payments.ts:40`)
 *   - the 409 `SameActor` envelope is `sameActorSchema`'s `{period_id, actor_id}` shape
 *     (`periods.ts:90-93`) surfaced through the error envelope (spec §2.16, INV-14)
 *   - the five channels are ASCII on the wire (`PAYMENT_CHANNELS`, `enums.ts:235`), the
 *     Arabic labels are `PAYMENT_CHANNEL_LABEL_AR` (PD-357).
 *
 * Approved UI (PD-6): `P10Disbursement.tsx` reads `PAYSLIPS`/`EMPLOYEES` from
 * `src/data`, computes every channel total with `netPayable()` arithmetic in the page,
 * and its tabs are the Arabic `DISBURSEMENT_CHANNELS`. Nothing reaches the network —
 * every case is red.
 *
 * PIN-NEEDED: spec §4 names no read for the instruction LIST (`disbursement.controller.ts`
 * registers only `GET /payments/held`); the channel tabs therefore cannot be filled from
 * a server read today. This file serves `GET /api/payments?scope=` in the `{rows,
 * total_row_count}` envelope (PD-94) and flags the route as owed.
 *
 * msw is not installed (PD-164): `vi.stubGlobal('fetch', …)` + `serve(method, path, reply)`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P10 = screenDef('P-10')

const INSTRUCTION_ID = '01PAYINSTR000000000000001'
const HELD_ID = '01PAYINSTR000000000000002'
const SETTLEMENT_ID = '01SETTLE0000000000000001'
const FILE_ID = '01PAYFILE0000000000000001'
const FILE_TOTAL = '25.01'
const SUSPENSE_AMOUNT = '568.33'

function instruction(over: Partial<PaymentInstructionRow> = {}): PaymentInstructionRow {
  return {
    id: INSTRUCTION_ID,
    legal_entity_id: 'TAJWAL',
    settlement_id: SETTLEMENT_ID,
    person_id: '01PERSON0000000000000042',
    channel: 'wallet',
    status: 'normal',
    amount: FILE_TOTAL,
    channel_data: { provider: 'orange_money', phone: '0790000000' },
    held_by: null,
    held_at: null,
    held_reason_code_id: null,
    released_by: null,
    released_at: null,
    suspense_balance_id: null,
    payment_file_id: null,
    ...over,
  }
}

function suspense(over: Partial<SuspenseBalanceRow> = {}): SuspenseBalanceRow {
  return {
    id: '01SUSPENSE00000000000001',
    legal_entity_id: 'TAJWAL',
    person_id: '01PERSON0000000000000042',
    amount: SUSPENSE_AMOUNT,
    opened_at: '2026-08-26T10:00:00+03:00',
    reason: 'حجز موقف',
    source: 'hold',
    source_ref: HELD_ID,
    cleared_at: null,
    cleared_by: null,
    cleared_to_ref: null,
    ...over,
  }
}

function file(over: Partial<PaymentFileRow> = {}): PaymentFileRow {
  return {
    id: FILE_ID,
    legal_entity_id: 'TAJWAL',
    channel: 'wallet',
    scope_ref: '2026-08',
    generated_at: '2026-08-26T11:00:00+03:00',
    generated_by: 'USER-1',
    storage_key: 'payment-files/wallet-2026-08.csv',
    instruction_count: 3,
    total: FILE_TOTAL,
    status: 'generated',
    recalled_at: null,
    recalled_by: null,
    recall_reason_code_id: null,
    transmitted_at: null,
    sha256: 'a'.repeat(64),
    voided_at: null,
    voided_by: null,
    void_reason_code_id: null,
    ...over,
  }
}

/** zod's field errors as the validation pipe emits them (PD-178's 422 shape). */
const WALLET_422 = {
  code: 'ValidationFailed',
  message_ar: 'حقول المحفظة غير صالحة — المزوّد والهاتف مطلوبان',
  message_en: 'channel_data is incomplete for wallet: missing provider, phone',
  details: {
    fields: [{ path: 'channel_data.phone', message: 'a Jordanian mobile number as 07xxxxxxxx' }],
  },
  trace_id: '01TRACE0000000000000000101',
}

/** INV-14: the holder cannot release his own hold — 409 SameActor, envelope verbatim. */
const SAME_ACTOR = {
  code: 'SameActor',
  message_ar: 'لا يمكن أن يرفع الحجز نفس الفاعل الذي طبّقه — فصل الصلاحيات (INV-14)',
  message_en: 'release requires a different actor from the one who held',
  details: { period_id: SETTLEMENT_ID, actor_id: 'USER-1' },
  trace_id: '01TRACE0000000000000000102',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body?: unknown; bytes?: string; headers?: Record<string, string> }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let savedNames: string[] = []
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
      // A FILE route (the payment-file download) answers bytes and a Content-Disposition;
      // a row route answers the JSON envelope. `bytes` is what tells the two apart.
      if (route.reply.bytes !== undefined) {
        return Promise.resolve(
          new Response(route.reply.bytes, {
            status: route.reply.status ?? 200,
            headers: { 'content-type': 'text/csv', ...route.reply.headers },
          }),
        )
      }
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
          message_en: `p10.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)

  // jsdom implements neither half of the object-URL API, so the lines `saveFile` needs to
  // hand a blob to the browser are supplied here. What is asserted is the `download`
  // attribute — the name the operator's file is saved under, the one part of a download a
  // test can see.
  savedNames = []
  URL.createObjectURL = () => 'blob:p10-spec'
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    savedNames.push(this.download)
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function scopeFromUrl(url: string): string | null {
  return new URL(url, 'http://test').searchParams.get('scope')
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

function serveBase() {
  serve('GET', /^\/api\/payments\/scopes(\?.*)?$/, { body: { scopes: ['2026-08'] } })
  serve('GET', /^\/api\/payments(\?.*)?$/, {
    // The default `instruction()` is normal and unfiled — eligible for `generate()`
    // (E2E-R02-015: the "تصدير ملف الدفع" control is disabled at `eligible_count === 0`).
    body: { rows: [instruction()], total_row_count: 1, totals: { eligible_count: 1 } },
  })
  serve('GET', /^\/api\/payments\/held(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: {
      rows: [{ id: 'RC-HOLD', domain: 'payroll', code: 'RC-HOLD', name_ar: 'سبب حجز', name_en: null, requires_note: false, requires_approval: false, created_at: '2026-01-01T00:00:00Z', retired_at: null }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/banks(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P10.path]}>
        <P10Disbursement screen={P10} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await waitFor(
    () => {
      if (callsTo('GET', /^\/api\/payments(\?.*)?$/).length > 0) return
    },
    { timeout: 600 },
  ).catch(() => undefined)
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

function panel(): HTMLElement {
  return (document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null) ?? document.body
}

describe('P-10 channel tabs come from the served instructions (spec §6.5 P-10)', () => {
  it('builds the tabs from PAYMENT_CHANNELS and renders the served row', async () => {
    expect(P10.permission, 'P-10 registry permission drifted').toBe('disbursement.instruction.read')
    serveBase()
    mount()
    await settle()

    if (callsTo('GET', /^\/api\/payments(\?.*)?$/).length === 0) {
      throw new Error(
        'no instruction list was read — P-10 computes its channels from the local `PAYSLIPS`/`EMPLOYEES` arrays',
      )
    }
    // The channel is ASCII on the wire and Arabic on screen (PD-357).
    const labels = Array.from(document.querySelectorAll('button, [role="tab"]')).map((el) => el.textContent ?? '')
    expect(labels.some((l) => l.includes(PAYMENT_CHANNEL_LABEL_AR.wallet)), 'the served wallet channel has no tab').toBe(true)
    expect(PAYMENT_CHANNELS, 'PAYMENT_CHANNELS moved').toContain('wallet')
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p10.workflowGate).textContent).toContain('لا يصبح الإقفال جاهزاً حتى تغطي الملفات الحالية كل تعليمات التسوية الموجبة'))
  })

  it('uses end-user payroll wording when file generation is refused for stale allowance data', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, {
      status: 409,
      body: {
        code: 'ValidationFailed',
        message_ar: 'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.',
        message_en: 'recurring allowances changed after this payroll calculation',
        details: { reason: 'payroll_run_stale_allowance', run_id: '01RUNSTALE00000000000001' },
        trace_id: '01TRACE0000000000000103',
      },
    })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف/)) throw new Error('P-10 exposes no payment-file control')
    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p10.staleFile))
    expect(notice.textContent).toContain('تشغيل الرواتب')
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })

  it('explains that generation needs a fresh frozen payment sequence after a freeze-time input change', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, {
      status: 409,
      body: {
        code: 'ValidationFailed',
        message_ar: 'تغيّرت بيانات الرواتب بعد تجميد النسخة. افتح شاشة «الصرف وتعليمات الدفع»: أعد احتساب نسخة دفع جديدة وجمّدها قبل المتابعة.',
        message_en: 'recompute and freeze a new payment sequence',
        details: { reason: 'payroll_run_input_changed_after_freeze', run_id: '01RUNSTALE00000000000001' },
        trace_id: '01TRACE0000000000000182',
      },
    })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف/)) throw new Error('P-10 exposes no payment-file control')
    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p10.outdatedFrozenRefusal))
    expect(notice.textContent).toContain('نسخة دفع جديدة')
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/payroll/run')
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })

  it('explains that a transmitted difference must be acknowledged before generating another file', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, {
      status: 409,
      body: {
        code: 'ValidationFailed',
        message_ar: 'هناك فرق تحويل سابق بانتظار الإقرار. يبقى التحويل السابق كما أُرسل؛ أقرّ الفرق ثم سجّله كبند فروقات لاحق قبل متابعة الصرف وتعليمات الدفع.',
        message_en: 'a transmitted payroll difference still needs acknowledgement',
        details: { reason: 'payroll_transmitted_difference_acknowledgement_required', transmitted_difference_id: '01DIFFERENCE0000000000001' },
        trace_id: '01TRACE0000000000000184',
      },
    })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف/)) throw new Error('P-10 exposes no payment-file control')
    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p10.transmittedDifferenceRefusal))
    expect(notice.textContent).toContain('التحويل السابق كما أُرسل')
    expect(notice.textContent).toContain('فروقات')
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })

  it('explains that a transmitted difference blocks sending an already-generated file', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [instruction({ payment_file_id: FILE_ID, payment_file_status: 'generated', amount: FILE_TOTAL, settlement_net_payable: FILE_TOTAL })],
        total_row_count: 1,
        totals: { eligible_count: 0 },
      },
    })
    serve('POST', new RegExp(`^/api/payments/files/${FILE_ID}/transmit$`), {
      status: 409,
      body: {
        code: 'ValidationFailed',
        message_ar: 'هناك فرق تحويل سابق بانتظار الإقرار. يبقى التحويل السابق كما أُرسل؛ أقرّ الفرق ثم سجّله كبند فروقات لاحق قبل متابعة الصرف وتعليمات الدفع.',
        message_en: 'a transmitted payroll difference still needs acknowledgement',
        details: { reason: 'payroll_transmitted_difference_acknowledgement_required', transmitted_difference_id: '01DIFFERENCE0000000000001' },
        trace_id: '01TRACE0000000000000185',
      },
    })
    mount()
    await settle()

    const walletTab = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes(PAYMENT_CHANNEL_LABEL_AR.wallet))
    expect(walletTab).toBeTruthy()
    fireEvent.click(walletTab!)
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p10.transmitFile)).toBeTruthy())
    fireEvent.click(screen.getByTestId(TESTIDS.p10.transmitFile))
    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p10.transmittedDifferenceTransmitRefusal))
    expect(notice.textContent).toContain('يبقى التحويل السابق كما أُرسل')
    expect(notice.textContent).toContain('فروقات')
  })

  it('explains that an existing generated file cannot be transmitted after its frozen run becomes outdated', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [instruction({ payment_file_id: FILE_ID, payment_file_status: 'generated', amount: FILE_TOTAL, settlement_net_payable: FILE_TOTAL })],
        total_row_count: 1,
        totals: { eligible_count: 0 },
      },
    })
    serve('POST', new RegExp(`^/api/payments/files/${FILE_ID}/transmit$`), {
      status: 409,
      body: {
        code: 'ValidationFailed',
        message_ar: 'تغيّرت بيانات الرواتب بعد تجميد النسخة. افتح شاشة «الصرف وتعليمات الدفع»: أعد احتساب نسخة دفع جديدة وجمّدها قبل المتابعة.',
        message_en: 'recompute and freeze a new payment sequence',
        details: { reason: 'payroll_run_input_changed_after_freeze', run_id: '01RUNSTALE00000000000001' },
        trace_id: '01TRACE0000000000000183',
      },
    })
    mount()
    await settle()

    const walletTab = Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(PAYMENT_CHANNEL_LABEL_AR.wallet),
    )
    expect(walletTab, 'P-10 exposes the served wallet channel tab').toBeTruthy()
    fireEvent.click(walletTab!)
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p10.transmitFile)).toBeTruthy())
    fireEvent.click(screen.getByTestId(TESTIDS.p10.transmitFile))
    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p10.outdatedFrozenTransmitRefusal))
    expect(notice.textContent).toContain('أعد احتساب نسخة دفع جديدة')
    expect(notice.textContent).toContain('ألغِ ملف الصرف المُنشأ بسبب موثّق')
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })

  it('points the clerk back to P-12 when the month has no settlement instructions yet', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: { rows: [], total_row_count: 0, totals: { eligible_count: 0 } },
    })
    mount()
    await settle()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p10.workflowGate).textContent).toContain('ارجع إلى التسوية واعتمدها من نسخة دفع مجمّدة'))
    expect(screen.getByTestId(TESTIDS.p10.workflowGate).textContent).toContain('ستظهر تعليمات الصرف هنا بعد اعتماد التسوية')
  })

  it('offers server periods and sends the selected May 2026 scope to both instruction reads', async () => {
    const scopes = Array.from(new Set([shiftPeriod(currentPeriod(), 1), '2026-08', '2026-05']))
      .sort((left, right) => right.localeCompare(left))
    serveBase()
    serve('GET', /^\/api\/payments\/scopes(\?.*)?$/, {
      body: { scopes },
    })
    mount()

    const picker = document.querySelector('select') as HTMLSelectElement | null
    if (!picker) throw new Error('P-10 exposes no scope picker')
    await waitFor(() => {
      expect(Array.from(picker.options).map((option) => option.value)).toEqual(scopes)
    })
    expect(picker.value).toBe(scopes[0])
    await waitFor(() => {
      expect(callsTo('GET', /^\/api\/payments(\?.*)?$/).some((call) => scopeFromUrl(call.url) === scopes[0])).toBe(true)
      expect(callsTo('GET', /^\/api\/payments\/held(\?.*)?$/).some((call) => scopeFromUrl(call.url) === scopes[0])).toBe(true)
    })

    fireEvent.change(picker, { target: { value: '2026-05' } })
    await waitFor(() => {
      expect(callsTo('GET', /^\/api\/payments(\?.*)?$/).some((call) => scopeFromUrl(call.url) === '2026-05')).toBe(true)
      expect(callsTo('GET', /^\/api\/payments\/held(\?.*)?$/).some((call) => scopeFromUrl(call.url) === '2026-05')).toBe(true)
    })
  })

  it('uses the current business month when no instructions have a period yet', async () => {
    serveBase()
    serve('GET', /^\/api\/payments\/scopes(\?.*)?$/, { body: { scopes: [] } })
    mount()

    const picker = document.querySelector('select') as HTMLSelectElement | null
    if (!picker) throw new Error('P-10 exposes no scope picker')
    await waitFor(() => {
      expect(callsTo('GET', /^\/api\/payments\/scopes(\?.*)?$/).length).toBeGreaterThan(0)
      expect(Array.from(picker.options).map((option) => option.value)).toEqual([currentPeriod()])
    })
    expect(picker.value).toBe(currentPeriod())
  })
})

describe('P-10 per-channel validation is the contracts\' own (spec §6.5 P-10; gate §3.8)', () => {
  it('refuses a NAME in a wallet phone field before any call, and shows the route 422 details verbatim', async () => {
    serveBase()
    serve('PUT', /^\/api\/payments\/[^/]+\/channel-data$/, { status: 422, body: WALLET_422 })
    mount()
    await settle()

    if (!clickIf(/بيانات القناة|إكمال البيانات|تعديل البيانات|wallet|محفظة/)) {
      throw new Error('P-10 exposes no channel-data editor on a wallet instruction')
    }
    const phone = within(panel()).queryAllByRole('textbox')[0]
    if (!phone) throw new Error('the wallet editor exposes no phone field')
    // I4's exact misuse: a beneficiary NAME typed into the phone column.
    fireEvent.change(phone, { target: { value: 'محمد أحمد' } })

    // The CONTRACT schema is the predicate the client may run first (same `walletChannelDataSchema`).
    expect(
      validateChannelData('wallet', { provider: 'orange_money', phone: 'محمد أحمد' }).ok,
      'the contracts\' own wallet schema accepted a name in the phone field',
    ).toBe(false)
    if (!clickIf(/حفظ|تأكيد|تطبيق/)) throw new Error('the wallet editor offers no save control')
    await new Promise((r) => setTimeout(r, 30))
    expect(
      callsTo('PUT', /\/channel-data$/).length,
      'an invalid wallet phone reached the wire — the contracts\' schema is the pre-call validation gate',
    ).toBe(0)

    // And when a 422 does come back, `details.fields` is rendered verbatim.
    const validPhone = within(panel()).queryAllByRole('textbox')[0]
    fireEvent.change(validPhone, { target: { value: '0790000000' } })
    if (!clickIf(/حفظ|تأكيد|تطبيق/)) throw new Error('the wallet editor offers no save control')
    await waitFor(() => {
      if (callsTo('PUT', /\/channel-data$/).length === 0) {
        throw new Error('a valid wallet phone never reached PUT /payments/{id}/channel-data')
      }
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(WALLET_422.message_ar).length,
        'the 422 envelope message_ar was swallowed',
      ).toBeGreaterThan(0),
    )
    expect(
      document.body.textContent ?? '',
      'the 422 details.fields path is not mapped to its Arabic field label',
    ).toContain('الهاتف')
    expect(document.body.textContent).not.toContain('channel_data.phone')
  })
})

describe('P-10 the held list, hold and release (gate §3.8)', () => {
  it('shows the zero-net hold refusal in Arabic (BD-B12, PD-591)', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: { rows: [instruction({ amount: '0.00' })], total_row_count: 1, totals: { eligible_count: 0 } },
    })
    serve('POST', /^\/api\/payments\/[^/]+\/hold$/, {
      status: 409,
      body: {
        code: 'ZeroAmountInstruction',
        message_ar: 'لا يمكن حجز تعليمة دفع بصافي صفري؛ لا يوجد مبلغ يُرحَّل إلى الأمانات',
        message_en: 'zero net cannot be held',
        details: {},
        trace_id: 'T-P10-ZERO-HOLD',
      },
    })
    mount()
    await settle()
    if (!clickIf(/حجز|إيقاف|موقف/)) throw new Error('P-10 exposes no hold control')
    fireEvent.change(screen.getByDisplayValue('— اختر سببًا —'), { target: { value: 'RC-HOLD' } })
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الحجز/ }))
    await waitFor(() => expect(callsTo('POST', /\/hold$/)).toHaveLength(1))
    expect(holdPaymentInstructionSchema.safeParse(bodyOf(callsTo('POST', /\/hold$/)[0])).success).toBe(true)
    expect(await screen.findByText(/لا يمكن حجز تعليمة دفع بصافي صفري/)).toBeTruthy()
  })

  it('reads GET /payments/held and shows the suspense balance with its row count', async () => {
    serveBase()
    serve('GET', /^\/api\/payments\/held(\?.*)?$/, {
      body: {
        rows: [{ instruction: instruction({ id: HELD_ID, status: 'موقف', held_by: 'USER-1', held_at: '2026-08-26T09:00:00+03:00' }), suspense_balance: suspense() }],
        total_row_count: 1,
      },
    })
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/payments\/held(\?.*)?$/).length === 0) {
        throw new Error(
          'the held list reads no server payload — `HELD_ROWS` is computed in the page from `PAYSLIPS.filter(p => p.held)`',
        )
      }
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the served suspense balance 568.33 is absent').toContain('568.33'),
    )
    expect(document.body.textContent ?? '', 'the served instruction amount is absent').toContain(FILE_TOTAL)
  })

  it('holds with POST /payments/{id}/hold, requiring a reason_code_id', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/[^/]+\/hold$/, { body: instruction({ status: 'موقف', held_by: 'USER-1' }) })
    mount()
    await settle()

    if (!clickIf(/حجز|إيقاف|موقف/)) throw new Error('P-10 exposes no hold control')
    // P5-FIX-17: the reason list is the payroll domain's, and the confirm is DISABLED until
    // a reason is chosen — a hold without a reason never leaves the browser.
    expect(
      calls.some((call) => call.method === 'GET' && /\/api\/reason-codes\?.*domain=payroll/.test(call.url)),
      'the hold reasons are read from domain=payroll (the seeded RC-P01)',
    ).toBe(true)
    const confirm = screen.getByRole('button', { name: /تأكيد الحجز/ })
    expect((confirm as HTMLButtonElement).disabled, 'no reason chosen ⇒ the confirm is disabled').toBe(true)
    fireEvent.change(screen.getByDisplayValue('— اختر سببًا —'), { target: { value: 'RC-HOLD' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
    if (!clickIf(/تأكيد|حفظ|حجز/)) throw new Error('the hold form offers no confirm control')
    await waitFor(() => {
      if (callsTo('POST', /\/hold$/).length === 0) {
        throw new Error('the hold never reached POST /payments/{id}/hold')
      }
    })
    const body = bodyOf(callsTo('POST', /\/hold$/)[0])
    expect(typeof body.reason_code_id, 'the hold body carries no reason_code_id').toBe('string')
    expect(Object.keys(body), 'the hold body is not `holdPaymentInstructionSchema`').toEqual(['reason_code_id'])
  })

  it('surfaces the 409 SameActor envelope verbatim on release by the holder', async () => {
    serveBase()
    serve('GET', /^\/api\/payments\/held(\?.*)?$/, {
      body: {
        rows: [{ instruction: instruction({ id: HELD_ID, status: 'موقف', held_by: 'USER-1' }), suspense_balance: suspense() }],
        total_row_count: 1,
      },
    })
    serve('POST', /^\/api\/payments\/[^/]+\/release$/, { status: 409, body: SAME_ACTOR })
    mount()
    await settle()

    if (!clickIf(/رفع الحجز|إطلاق|release/)) throw new Error('P-10 exposes no release control')
    await waitFor(() => {
      if (callsTo('POST', /\/release$/).length === 0) throw new Error('the release never reached POST /payments/{id}/release')
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(SAME_ACTOR.message_ar).length,
        'the 409 SameActor message_ar was swallowed — INV-14 says the holder cannot self-release',
      ).toBeGreaterThan(0),
    )
  })
})

describe('P-10 the payment file generate → export → transmit → recall (spec §6.5 P-10)', () => {
  it('generates, exports, transmits and recalls, each as its own call, with the served count and total', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, { body: { id: FILE_ID, instruction_count: 3, total: FILE_TOTAL } })
    serve('GET', /^\/api\/payments\/files\/[^/]+\/export$/, { body: { storageKey: 'payment-files/wallet-2026-08.csv', sha256: 'b'.repeat(64) } })
    serve('POST', /^\/api\/payments\/files\/[^/]+\/transmit$/, { body: { file: file({ status: 'transmitted', transmitted_at: '2026-08-26T12:00:00+03:00' }) } })
    serve('POST', /^\/api\/payments\/files\/[^/]+\/recall$/, { body: { file: file({ status: 'recalled', recalled_at: '2026-08-26T13:00:00+03:00' }) } })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف|ملف الدفع/)) throw new Error('P-10 exposes no payment-file control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/payments\/files$/).length === 0) {
        throw new Error('the file was never generated with POST /payments/files')
      }
    })
    const [generate] = callsTo('POST', /^\/api\/payments\/files$/)
    const generateBody = bodyOf(generate)
    expect(typeof generateBody.scope, 'the file names no scope').toBe('string')
    expect(PAYMENT_CHANNELS, 'the file channel is not a PAYMENT_CHANNELS member').toContain(generateBody.channel as string)

    // The served instruction_count and total are rendered (INV-9).
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the served file instruction_count/total are absent').toMatch(/25\.01/),
    )

    if (!clickIf(/تصدير|تنزيل/)) throw new Error('P-10 exposes no export control')
    await waitFor(() => {
      if (callsTo('GET', /\/export$/).length === 0) throw new Error('export never read GET /payments/files/{id}/export')
    })
    if (!clickIf(/إرسال|ترحيل|transmit/)) throw new Error('P-10 exposes no transmit control')
    await waitFor(() => {
      if (callsTo('POST', /\/transmit$/).length === 0) throw new Error('transmit never POSTed /payments/files/{id}/transmit')
    })
    const recallButton = Array.from(document.querySelectorAll('button')).find((button) => /استدعاء|recall/.test(button.textContent ?? ''))
    if (!recallButton) throw new Error('P-10 exposes no recall control')
    expect((recallButton as HTMLButtonElement).disabled, 'recall is enabled without an explicit reason code').toBe(true)
    const recallSelect = Array.from(document.querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.value === 'RC-HOLD'),
    )
    if (!recallSelect) throw new Error('P-10 exposes no recall reason-code select')
    fireEvent.change(recallSelect, { target: { value: 'RC-HOLD' } })
    expect((recallButton as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(recallButton)
    await waitFor(() => {
      if (callsTo('POST', /\/recall$/).length === 0) throw new Error('recall never POSTed /payments/files/{id}/recall')
    })
    const recallBody = bodyOf(callsTo('POST', /\/recall$/)[0])
    expect(typeof recallBody.reason_code_id, 'the recall body carries no reason_code_id').toBe('string')
  })
})

describe('P-10 «تصدير (تنزيل)» hands the operator the generated file', () => {
  it('requests the file bytes and triggers a download under the served name', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, { body: { id: FILE_ID, instruction_count: 3, total: FILE_TOTAL } })
    serve('GET', /^\/api\/payments\/files\/[^/]+\/export$/, {
      bytes: `bank_id,iban,account_name,amount\n"B","JO94","WORKER","${FILE_TOTAL}"\n`,
      headers: { 'content-disposition': `attachment; filename="payment-file-${FILE_ID}.csv"` },
    })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف|ملف الدفع/)) throw new Error('P-10 exposes no payment-file control')
    await waitFor(() => expect(callsTo('POST', /^\/api\/payments\/files$/).length).toBe(1))

    const download = document.querySelector('[data-testid="p10-download"]')
    if (!download) throw new Error('the download control carries no data-testid="p10-download"')
    fireEvent.click(download)

    await waitFor(() => expect(callsTo('GET', /\/export$/).length).toBe(1))
    await waitFor(() =>
      expect(savedNames, 'no download reached the browser').toContain(`payment-file-${FILE_ID}.csv`),
    )
    await waitFor(() => expect(screen.getByText(/تم تنزيل ملف الدفع/)).toBeTruthy())
  })

  it('shows an Arabic failure state — not «مستند مرفوع» — when the download is refused', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, { body: { id: FILE_ID, instruction_count: 3, total: FILE_TOTAL } })
    serve('GET', /^\/api\/payments\/files\/[^/]+\/export$/, {
      status: 409,
      body: {
        code: 'PaymentFileUnavailable',
        message_ar: 'ملف الدفع غير متاح — الكائن المخزَّن مفقود ولا يمكن تنزيله',
        message_en: 'the stored object is missing',
        details: { file_id: FILE_ID, reason: 'missing' },
      },
    })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف|ملف الدفع/)) throw new Error('P-10 exposes no payment-file control')
    await waitFor(() => expect(callsTo('POST', /^\/api\/payments\/files$/).length).toBe(1))
    fireEvent.click(document.querySelector('[data-testid="p10-download"]')!)

    await waitFor(() => expect(screen.getByText(/تعذّر تنزيل ملف الدفع/)).toBeTruthy())
    expect(document.body.textContent, 'the refusal message_ar was swallowed').toContain('الكائن المخزَّن مفقود')
    expect(document.body.textContent, '«مستند مرفوع» still stands in for a real download').not.toContain('مستند مرفوع')
  })
})

describe('P-10 a filed instruction is locked until its file is voided (E2E-R02-011)', () => {
  it('disables the channel-data editor and offers void when the instruction is in a generated file', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [instruction({ payment_file_id: FILE_ID, payment_file_status: 'generated' })],
        total_row_count: 1,
        totals: {},
      },
    })
    mount()
    await settle()

    if (!clickIf(/بيانات القناة/)) throw new Error('P-10 exposes no channel-data editor')
    const phone = within(panel()).queryAllByRole('textbox')[0] as HTMLInputElement | undefined
    expect(phone, 'the wallet editor exposes no phone field').toBeTruthy()
    expect(phone?.disabled, 'a filed instruction\u2019s channel-data editor is still editable').toBe(true)
    expect(document.body.textContent, 'the lock reason is not on screen').toContain('ضمن ملف دفع مُولَّد')
    const voidButton = within(panel())
      .getAllByRole('button')
      .find((button) => /إلغاء ملف الدفع/.test(button.textContent ?? ''))
    expect(voidButton, 'a locked instruction offers no way to void its file').toBeTruthy()
  })

  it('voids a generated file with a reason from the file actions row', async () => {
    serveBase()
    serve('POST', /^\/api\/payments\/files$/, { body: { id: FILE_ID, instruction_count: 1, total: FILE_TOTAL } })
    serve('POST', /^\/api\/payments\/files\/[^/]+\/void$/, {
      body: { file: file({ status: 'voided', voided_at: '2026-08-26T14:00:00+03:00', void_reason_code_id: 'RC-HOLD' }) },
    })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف|ملف الدفع/)) throw new Error('P-10 exposes no payment-file control')
    await waitFor(() => expect(callsTo('POST', /^\/api\/payments\/files$/).length).toBe(1))

    const voidButton = document.querySelector('[data-testid="p10-void-file"]')
    if (!voidButton) throw new Error('the void control carries no data-testid="p10-void-file"')
    fireEvent.click(voidButton)

    const confirm = screen.getByRole('button', { name: /تأكيد الإلغاء/ }) as HTMLButtonElement
    expect(confirm.disabled, 'void is confirmable without a reason').toBe(true)
    fireEvent.change(screen.getByDisplayValue('— اختر سببًا —'), { target: { value: 'RC-HOLD' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() => expect(callsTo('POST', /\/void$/).length).toBe(1))
    expect(bodyOf(callsTo('POST', /\/void$/)[0]).reason_code_id).toBe('RC-HOLD')
  })

  it('shows the recall path — not a void — for an instruction in a transmitted file', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [instruction({ payment_file_id: FILE_ID, payment_file_status: 'transmitted' })],
        total_row_count: 1,
        totals: {},
      },
    })
    mount()
    await settle()

    if (!clickIf(/بيانات القناة/)) throw new Error('P-10 exposes no channel-data editor')
    const phone = within(panel()).queryAllByRole('textbox')[0] as HTMLInputElement | undefined
    expect(phone?.disabled, 'a transmitted-file instruction is editable').toBe(true)
    expect(document.body.textContent, 'the transmitted file is not named').toContain('ضمن ملف دفع أُرسل')
    expect(document.body.textContent, 'the recall path is not offered').toContain('استدعاء الملف')
    const voidButton = within(panel())
      .getAllByRole('button')
      .find((button) => /إلغاء ملف الدفع/.test(button.textContent ?? ''))
    expect(voidButton, 'a transmitted file must be recalled, not voided, so no void control belongs here').toBeUndefined()
  })
})

describe('P-10 never offers an empty payment file (E2E-R02-015)', () => {
  it('disables «تصدير ملف الدفع» and explains why when nothing is eligible for the scope/channel', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [instruction({ payment_file_id: FILE_ID, payment_file_status: 'generated' })],
        total_row_count: 1,
        totals: { eligible_count: 0 },
      },
    })
    mount()
    await settle()

    function findButton(): HTMLButtonElement | undefined {
      return Array.from(document.querySelectorAll('button')).find((b) =>
        /تصدير ملف الدفع/.test(b.textContent ?? ''),
      ) as HTMLButtonElement | undefined
    }
    expect(findButton(), 'P-10 exposes no payment-file control').toBeTruthy()
    // `settle()` only confirms the fetch fired, not that React Query has processed the
    // resolved `eligible_count` into a render — wait for the CONFIRMED disabled state
    // rather than racing it (the same reason `eligibleCount` is never coalesced to 0).
    await waitFor(() => expect(findButton()?.disabled, 'nothing eligible ⇒ the control must not be clickable').toBe(true))
    expect(document.body.textContent, 'the disabled control names why').toContain('لا تعليمات مؤهلة')

    fireEvent.click(findButton()!)
    expect(callsTo('POST', /^\/api\/payments\/files$/), 'a disabled control fires no request').toHaveLength(0)
  })
})

describe('P-10 surfaces a payment file that no longer matches its latest calculation (E2E-R02-014)', () => {
  it('shows the stale-file callout and disables «إرسال» when a filed row’s amount no longer equals its settlement’s', async () => {
    const staleId = '01PAYINSTR000000000000009'
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [
          // A row from an EARLIER generated file, superseded by a newer completed run's
          // refresh (E2E-R02-014): its frozen `amount` no longer equals its settlement's.
          instruction({
            id: staleId,
            payment_file_id: '01PAYFILE0000000000000002',
            payment_file_status: 'generated',
            amount: '500.00',
            settlement_net_payable: '540.00',
          }),
          // A second, unfiled instruction — eligible, so the generate control is enabled
          // and the clerk can drive `generated` (session) state through the real button.
          instruction({ settlement_net_payable: FILE_TOTAL }),
        ],
        total_row_count: 2,
        totals: { eligible_count: 1 },
      },
    })
    serve('POST', /^\/api\/payments\/files$/, { body: { id: FILE_ID, instruction_count: 1, total: FILE_TOTAL } })
    mount()
    await settle()

    if (!clickIf(/تصدير ملف الدفع|توليد ملف|ملف الدفع/)) throw new Error('P-10 exposes no payment-file control')
    await waitFor(() => expect(callsTo('POST', /^\/api\/payments\/files$/).length).toBe(1))

    expect(document.body.textContent, 'the stale-file explanation is not shown').toContain(
      'ملف الدفع لا يطابق آخر احتساب',
    )
    const transmitButton = document.querySelector('[data-testid="p10-transmit-file"]') as HTMLButtonElement | null
    expect(transmitButton, 'the transmit control is missing').toBeTruthy()
    expect(transmitButton?.disabled, 'a stale file must not be sendable from the UI either').toBe(true)
  })
})

describe('P-10 keeps a stale generated file visible after a reload (E2E-R02-017)', () => {
  it('shows the stale callout and the file actions from the rows alone, with no generate click in this session', async () => {
    serveBase()
    serve('GET', /^\/api\/payments(\?.*)?$/, {
      body: {
        rows: [
          instruction({
            payment_file_id: FILE_ID,
            payment_file_status: 'generated',
            amount: '500.00',
            settlement_net_payable: '540.00',
          }),
        ],
        total_row_count: 1,
        totals: { eligible_count: 0 },
      },
    })
    mount()
    await settle()

    await waitFor(() =>
      expect(document.body.textContent, 'the stale-file explanation vanished on reload').toContain(
        'ملف الدفع لا يطابق آخر احتساب',
      ),
    )
    expect(document.querySelector('[data-testid="p10-transmit-file"]'), 'the file actions vanished on reload').toBeTruthy()
    const voidButton = document.querySelector('[data-testid="p10-void-file"]') as HTMLButtonElement | null
    expect(voidButton, 'the void control vanished on reload').toBeTruthy()
    expect(
      (document.querySelector('[data-testid="p10-transmit-file"]') as HTMLButtonElement).disabled,
    ).toBe(true)
  })
})
