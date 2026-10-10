import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PunchDayEventRow, PunchListResponse, PunchPairRow } from '@tajwal/contracts'
import {
  contractsExemptSchema,
  listPunchesQuerySchema,
  type MeResponse,
  type PersonListRow,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import type { ReasonCodeRow } from '../../src/api/identity'
import T06PunchInspector from '../../src/pages/attendance/T06PunchInspector'
import { SCREENS } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * T-6's EXEMPT NOTE — PD-673 R9 / study §12.1 and §14 (OD-6).
 *
 * ## The defect this file exists to prove is gone
 *
 * §14's own T-6 row is «exempt punches viewable with no queue», and R9's rule is that an
 * exempt employee's punches are EVIDENCE ONLY: kept, shown, never priced, raising no
 * `unpaired_punch` and no `orphan_out`. Before this, the screen showed such a man his punches
 * and an empty day and said NOTHING — no attendance, no exception, no reason. The only reading
 * left to a site supervisor was «the system lost his day», which is a false alarm and costs an
 * investigation every time it happens.
 *
 * So the note must appear, must say «معفى من البصمة», and must say what that MEANS in plain
 * words — evidence only, nothing to settle — with no enum key, no domain shorthand, no
 * internal reference and no English.
 *
 * ## Where the answer comes from, and why not from the conflicts route
 *
 * `GET /api/punches` carries `contracts_exempt` (the per-contract, DATED verdict of the ONE
 * predicate, `isFixedPayExempt`). It rides this read rather than `GET /contracts/exempt-conflicts`
 * because that endpoint is the HR REMEDIATION report — a site-wide list of contracts whose
 * person is flagged exempt while the dated predicate FAILS — and because the permission of the
 * read T-6 already makes is `attendance.punch.manage`, which the matrix grants a site
 * supervisor. So: the note costs the supervisor no permission he did not already hold, and
 * fires no request he could not answer.
 *
 * `case 3` proves that last half from the outside: the note's whole answer arrives on ONE
 * request — the punches read T-6 was already making — so there is no second call that could
 * 403 on a supervisor.
 *
 * ## The stub's discipline (PD-164 / A.6 — no msw, no shared support file)
 *
 * `vi.stubGlobal('fetch', …)` built fresh per test. Every LIST query is VALIDATED with the
 * contracts' own `listPunchesQuerySchema` and answered 422 when it does not parse, so a screen
 * that quietly sent a different shape would get a 422 rather than a passing test. Every
 * response's exempt field is PARSED with `contractsExemptSchema` before it is served — this
 * file never normalises two shapes and never drops a failing row: a row that does not parse is
 * a spec failure, not something to filter away.
 */

type Reply = { status?: number; body: unknown }
type Call = { method: string; url: string; init: RequestInit }
type Route = { method: string; path: RegExp; reply: Reply | ((call: Call) => Reply) }

let routes: Route[] = []
let calls: Call[] = []
let fetchMock: ReturnType<typeof vi.fn>

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']): void {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp): Call[] {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

const PUNCHES_PATH = /^\/api\/punches(\?|$)/
const ME_PATH = /^\/api\/auth\/me(\?|$)/
/** Any OTHER exempt-bearing route. T-6 must not need one (see the header). */
const EXEMPT_ROUTE = /exempt/i

// ── the fixture day ─────────────────────────────────────────────────────────

const PERSON_ID = 'TEST-PERSON-WSE5'
const CONTRACT_MONTHLY = 'CT-WSE5-MONTHLY'
const CONTRACT_DAILY = 'CT-WSE5-DAILY'
const DATE = '2026-08-18'
const IN_ID = 'EVT-WSE5-IN'
const OUT_ID = 'EVT-WSE5-OUT'

const PERSON_ROW: PersonListRow = {
  id: PERSON_ID,
  master_job_number: '77',
  name_ar: 'موظف معفى من البصمة',
  status: 'active',
  sites: [],
  attendance_types: [],
  tags: [],
  merged: false,
}

const REASON_CODE_ROW: ReasonCodeRow = {
  id: 'RC-01',
  domain: 'attendance_correction',
  system_key: null,
  name_ar: 'سبب اختبار T-6 المعفى',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2020-01-01T00:00:00+03:00',
  retired_at: null,
}

function punch(id: string, punchedAt: string, state: 'check_in' | 'check_out'): PunchDayEventRow {
  return {
    id,
    punched_at: punchedAt,
    legal_entity_id: 'TAJWAL',
    import_batch_id: 'BATCH-WSE5',
    source_row_no: null,
    device_serial: 'WSE5-DEVICE-01',
    device_name: null,
    raw_badge: 'BADGE-WSE5',
    punch_state: state,
    work_code: null,
    work_code_alias: null,
    temperature: null,
    mask: null,
    data_source: null,
    person_id: PERSON_ID,
    resolution_status: 'resolved',
    resolution_reason: null,
    foreign_evidence: null,
    entry_date_provisional: DATE,
    cleaning_state: 'kept',
    created_at: punchedAt,
    paired: true,
  }
}

const ROWS: PunchDayEventRow[] = [
  punch(IN_ID, '2026-08-18T08:00:00+03:00', 'check_in'),
  punch(OUT_ID, '2026-08-18T16:00:00+03:00', 'check_out'),
]

/** A pair whose OUT side was TYPED — no device event behind it. */
const TYPED_OUT_PAIR: PunchPairRow = {
  id: 'PAIR-WSE5-1',
  legal_entity_id: 'TAJWAL',
  in_event_id: IN_ID,
  in_event_punched_at: '2026-08-18T08:00:00+03:00',
  out_event_id: null,
  out_event_punched_at: null,
  in_at: '2026-08-18T08:00:00+03:00',
  out_at: '2026-08-18T16:00:00+03:00',
  entry_date: DATE,
  duration_seconds: 28_800,
  version: 3,
  crosses_midnight: false,
  pairing_method: 'manual_completion',
  origin: 'device_repaired',
  confidence: 'manual',
  person_id: PERSON_ID,
  employment_contract_id: CONTRACT_MONTHLY,
  import_batch_id: 'BATCH-WSE5',
  review_item_id: null,
  reason_code_id: null,
  reason_code: null,
  reason_name_ar: null,
  note: null,
  created_by: null,
  created_by_name_ar: null,
  created_at: '2026-08-18T16:00:00+03:00',
}

/** A site supervisor's REAL session: the punch inspector's own permission, no HR code. */
const SUPERVISOR_ME = {
  user: { id: 'U-WSE5-SUP', login: 'wse5.supervisor', display_name: 'مشرف الموقع' },
  permissions: ['attendance.punch.manage'],
} as unknown as MeResponse

/**
 * The served day. `contracts_exempt` is PARSED with the contracts schema before it leaves this
 * stub — a fixture whose own rows do not satisfy `contractExemptRowSchema` must fail HERE,
 * loudly, rather than be quietly normalised into a shape the screen would accept.
 */
function dayResponse(contractsExempt: unknown, pairs: readonly PunchPairRow[] = []): PunchListResponse {
  const parsed = contractsExemptSchema.parse(contractsExempt)
  return {
    rows: ROWS,
    total_row_count: ROWS.length,
    totals: { kept: 2, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0, device_time: { seconds: 0 } },
    pairs,
    contracts_exempt: parsed,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-18T09:00:00+03:00'))
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const { status = 200, body } = typeof route.reply === 'function'
        ? route.reply({ method, url, init })
        : route.reply
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t06-exempt.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * Serves the day VALIDATING its query with `listPunchesQuerySchema`: the real route is
 * `@Query(zodBody(listPunchesQuerySchema))` (`punches.controller.ts:72-79`) and answers 422 on
 * a query that does not parse, so the stub must too — otherwise a screen could send whatever it
 * liked and still pass here.
 */
function serveDay(contractsExempt: unknown, pairs: readonly PunchPairRow[] = []): void {
  serve('GET', PUNCHES_PATH, (call) => {
    const url = new URL(call.url, 'http://localhost')
    const parsed = listPunchesQuerySchema.safeParse(Object.fromEntries(url.searchParams))
    if (!parsed.success) {
      return {
        status: 422,
        body: { code: 'ValidationFailed', message_ar: 'استعلام غير صالح', details: parsed.error.issues },
      }
    }
    return { body: dayResponse(contractsExempt, pairs) }
  })
}

function mount() {
  const T6 = SCREENS.find((entry) => entry.id === 'T-6')
  if (!T6) throw new Error('T-6 is missing from the screen registry')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T6.path]}>
        <T06PunchInspector screen={T6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Mount with the toolbar's catalogues and a supervisor's session already served. */
async function mountAsSupervisor(contractsExempt: unknown, pairs: readonly PunchPairRow[] = []) {
  serve('GET', ME_PATH, { body: SUPERVISOR_ME })
  serve('GET', /^\/api\/persons(\?|$)/, {
    body: { rows: [PERSON_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/punches\/unresolved(\?|$)/, {
    body: {
      rows: [],
      total_row_count: 0,
      totals: {
        quarantined: 0,
        foreign_candidate: 0,
        distinct_badges: 0,
        distinct_devices: 0,
        earliest_punched_at: null,
        latest_punched_at: null,
      },
    },
  })
  // The conflict read T-6 makes once it holds `attendance.punch.manage` (the `canSettleConflict`
  // gate). Served EMPTY on purpose: R9 says an exempt person's punches raise NO item, so a
  // fixture that answered with one would be asserting a different product.
  serve('GET', /^\/api\/review-queue(\?|$)/, {
    body: {
      rows: [],
      total_row_count: 0,
      totals: { open: 0, overdue: 0, deferred: 0, escalated: 0, blocks_close: 0, unassigned: 0 },
      kinds: [],
    } satisfies ReviewQueueListResponse,
  })
  serveDay(contractsExempt, pairs)
  mount()
  await waitFor(() =>
    expect(callsTo('GET', PUNCHES_PATH).length, 'T-6 never asked for the day it renders').toBeGreaterThan(0),
  )
}

function exemptNote(): HTMLElement | null {
  return screen.queryByTestId(TESTIDS.t6.exemptNote)
}

describe('T-6 says why an exempt day has no attendance (PD-673 R9, study §12.1 and §14)', () => {
  it('names the exemption in the shared phrase and its consequence in plain words', async () => {
    await mountAsSupervisor([{ contract_id: CONTRACT_MONTHLY, exempt: true }])

    const note = await screen.findByTestId(TESTIDS.t6.exemptNote)
    const text = note.textContent ?? ''

    // The ONE phrase §12.0/§14 give this state across T-1/T-2/T-3/T-9/T-10.
    expect(text, 'the exemption is named with the phrase every other screen uses').toContain('معفى من البصمة')
    // The CONSEQUENCE, in ordinary words, because the supervisor's next question is «so do I do
    // anything?» — and the honest answer is no.
    expect(text, 'the note must say the punches are kept as evidence').toContain('كدليل')
    expect(text, 'the note must say nothing is priced from them').toContain('لا يُحتسب منها شيء')
    expect(text, 'the note must say no queue item appears to settle').toContain('قائمة التحقق')
    expect(text, 'the note must say there is nothing to type in its place').toContain('لا حاجة إلى إدخال وقت بديل')
  })

  it('never shows an enum key, an internal reference, or English', async () => {
    await mountAsSupervisor([{ contract_id: CONTRACT_MONTHLY, exempt: true }])

    const text = (await screen.findByTestId(TESTIDS.t6.exemptNote)).textContent ?? ''
    // The brief forbids domain shorthand, enum keys and internal refs on an end-user note: a
    // supervisor has no way to act on `fixed_salary_no_premiums` or on «PD-673 R9».
    for (const forbidden of ['exempt', 'supervisor_typed', 'fixed_salary', 'pay_rate_kind', 'contract_id']) {
      expect(text, `the note leaks the raw token "${forbidden}"`).not.toContain(forbidden)
    }
    expect(text, 'the note cites an internal decision reference').not.toMatch(/PD-\d|R\d\b|§\d/)
    expect(text, 'the note carries Latin script').not.toMatch(/[A-Za-z]/)
  })

  it('shows NO note on an ordinary attendance-based day — the false alarm is the defect', async () => {
    await mountAsSupervisor([{ contract_id: CONTRACT_DAILY, exempt: false }])
    await waitFor(() => expect(callsTo('GET', PUNCHES_PATH).length).toBeGreaterThan(0))

    expect(
      exemptNote(),
      '«معفى من البصمة» on a day the man DOES need his punches is the worst thing this note could say',
    ).toBeNull()
  })

  it('shows NO note when the read carries no contract row at all — an absence is not an exemption', async () => {
    await mountAsSupervisor([])
    await waitFor(() => expect(callsTo('GET', PUNCHES_PATH).length).toBeGreaterThan(0))

    expect(
      exemptNote(),
      'INV-7 — a person with no live contract on this date answers nothing, and nothing is not «exempt»',
    ).toBeNull()
  })

  it('shows the note when ONE of a person\'s two contracts is exempt — OD-6 has no person-level answer', async () => {
    await mountAsSupervisor([
      { contract_id: CONTRACT_MONTHLY, exempt: true },
      { contract_id: CONTRACT_DAILY, exempt: false },
    ])

    // §12.0b: a man on a fixed-pay contract AND a `يوميات` one at once is exempt on one and not
    // on the other. The evidence on this screen belongs to both, so the note appears — and its
    // wording stays «evidence only», never «this day has hours».
    await screen.findByTestId(TESTIDS.t6.exemptNote)
  })

  it('answers on ONE request — no second read the supervisor might be refused', async () => {
    await mountAsSupervisor([{ contract_id: CONTRACT_MONTHLY, exempt: true }])
    await screen.findByTestId(TESTIDS.t6.exemptNote)

    expect(
      callsTo('GET', EXEMPT_ROUTE),
      'the note must ride the punches read T-6 already makes — a second exempt route would be ' +
        'a request a site supervisor could be refused for (PD-316: attendance.punch.manage is ' +
        'the code this screen runs on)',
    ).toEqual([])
  })

  it('names a typed side with the shared vocabulary, not this screen\'s own second word', async () => {
    await mountAsSupervisor([{ contract_id: CONTRACT_MONTHLY, exempt: true }], [TYPED_OUT_PAIR])

    const row = await screen.findByTestId('t6-pair-row')
    const text = row.textContent ?? ''
    expect(text, 'the device side keeps the shared word').toContain('من الجهاز')
    expect(
      text,
      'R1 — the typed side reads «يدوي», the word `lib/segment-origin.ts` gives every other screen',
    ).toContain('يدوي')
    expect(
      text,
      '«مُدخل يدويًا» was a second word for the same `supervisor_typed` origin, shown on the same ' +
        'screen as the conflict panel that says «يدوي»',
    ).not.toContain('مُدخل يدويًا')
  })

  it('adds no focusable element — the exempt day must not change the keyboard flow', async () => {
    await mountAsSupervisor([{ contract_id: CONTRACT_MONTHLY, exempt: true }])
    const note = await screen.findByTestId(TESTIDS.t6.exemptNote)

    // The note is a SENTENCE, not a control: a supervisor reading it must not land a new tab
    // stop between the day picker and the first indicator.
    expect(
      note.querySelectorAll('a, button, input, select, textarea, [tabindex]').length,
      'the exempt note introduces a keyboard stop the rest of the screen does not have',
    ).toBe(0)
  })
})
