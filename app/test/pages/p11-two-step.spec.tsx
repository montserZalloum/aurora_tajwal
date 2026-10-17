import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayrollRunRow } from '@tajwal/contracts'
import P11Close from '../../src/pages/payroll/P11Close'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P6-T12s (lane A) — P-11's TWO-STEP CLOSE pieces phase 6 adds on top of the landed
 * phase-5 screen. TESTS ONLY (brief P6-T12s.md). `p11.spec.tsx` already covers and
 * MUST STAY GREEN for: the 409 BlockingItems `details.items[]` surfaced by kind/owner
 * with a T-7 link, the 409 SameActor verbatim, reopen requiring a reason code, the
 * frozen snapshot run, and the audit timeline — none of that is repeated here.
 *
 * What THIS file is red on: `P11Close.tsx` today enables «اقتراح الإقفال» /
 * «اعتماد الإقفال» purely on `status`/`periodId` — it has NO session and NO
 * `close_policy` read, so both buttons stay enabled for every signed-in role; it
 * shows the blocking list only from a matrix row or a 409, never from a dedicated
 * read; it has no override-blocker control at all; and its «اليوم المستهدف» KPI
 * reads `selectedRow.target_day` from the PERIODS MATRIX, never the governing
 * `close_policy.target_day_of_month`.
 *
 * PINS.
 *   `GET /close-policies?department_id=` → `{rows: ClosePolicyRow[], total_row_count}` — `proposer_role_id`/
 *   `approver_role_id` (`packages/contracts/src/workflow/close-policy.ts:19-33`),
 *   `target_day_of_month` (falls back to `payroll_setting.close_target_day` — same
 *   file's own comment, a SERVICE fallback, not a schema default).
 *   `GET /auth/me` → `MeResponse.roles: string[]` (role CODES, PD-29) and
 *   `.permissions: string[]` — resolving a role CODE to the policy's
 *   `proposer_role_id`/`approver_role_id` (both role IDS) needs `GET /roles`
 *   (`roleRowSchema`, `users.ts:477-488`), the same catalogue A-18 already reads.
 *   `GET /payroll/periods/{id}/close-blockers` → `blockingItemsSchema` reused under
 *   `closeBlockersResponseSchema` (`close-policy.ts:66-69`; PD-458). REPORTED BELOW:
 *   no `@Get(':periodId/close-blockers')` route exists on
 *   `api/src/money/payroll/payroll-period.controller.ts` today — only
 *   `override-blocker` is registered there. This file still pins the FRONTEND call
 *   (a fetch stub does not need a real backend route) because it is what the brief
 *   and `escalation.job.ts:298-300`'s own comment ("the phase-5 route that will call
 *   this… T11's own file") both describe as landed; the missing controller route is a
 *   backend gap for the api lane, not a reason to omit the frontend pin.
 *   `POST /payroll/periods/{id}/override-blocker` — the controller's own local
 *   `overrideBlockerSchema` (`payroll-period.controller.ts:52-68`):
 *     `{queue_item_id, reason_code_id, note}`, gated on `payroll.period.override_blocker`.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164) — mirrors `p11.spec.tsx`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P11 = screenDef('P-11')

const PERIOD_ID = '01ACCTPERIOD0000000P11TS1'
const DEPARTMENT_ID = '01DEPARTMENT00000000P11TS1'
const SNAPSHOT_RUN_ID = '01RUN00000000000000P11TS1'
const CLOSE_POLICY_ID = '01CLPOLICY0000000000P11TS1'
const ROLE_PAYROLL_ID = '01ROLE00000000000PAYACCT1'
const ROLE_HR_ID = '01ROLE000000000000000HR01'
const BLOCKER_QUEUE_ITEM_ID = '01QI0000000000000P11TSBK1'
const OWNER_ROLE_CODE = 'department_engineer'
const OWNER_ROLE_NAME = 'مهندس القسم'

const CLOSE_POLICY = {
  id: CLOSE_POLICY_ID,
  legal_entity_id: 'TAJWAL',
  department_id: DEPARTMENT_ID,
  proposer_role_id: ROLE_PAYROLL_ID,
  approver_role_id: ROLE_HR_ID,
  // Deliberately DIFFERENT from the periods-matrix row's own `target_day` (5, below) —
  // proves the alert reads the POLICY, not the matrix cell.
  target_day_of_month: 3,
  alert_days_before: 3,
  working_hours_only: false,
  valid_from: '2026-01-01',
  valid_to: null,
}

const ROLES = {
  rows: [
    { id: ROLE_PAYROLL_ID, code: 'payroll_accountant', name_ar: 'محاسب رواتب اختبار P11', name_en: null, realm: 'staff', is_system: true, description: null, user_count: 1 },
    { id: ROLE_HR_ID, code: 'hr', name_ar: 'موارد بشرية اختبار P11', name_en: null, realm: 'staff', is_system: true, description: null, user_count: 1 },
    { id: '01ROLE000000000000000ENG1', code: OWNER_ROLE_CODE, name_ar: OWNER_ROLE_NAME, name_en: null, realm: 'staff', is_system: true, description: null, user_count: 1 },
  ],
  total_row_count: 2,
  totals: {},
}

function meFor(roleCode: string, extraPermissions: string[] = []): unknown {
  return {
    user: { id: `U-${roleCode}`, login: `U-${roleCode}`, display_name: `اختبار ${roleCode}` },
    realm: 'staff',
    roles: [roleCode],
    permissions: ['payroll.period.read', 'payroll.period.reopen', ...extraPermissions],
    scopes: [],
    field_visibility: {},
  }
}
const ME_PAYROLL = meFor('payroll_accountant', ['payroll.period.propose_close'])
const ME_HR = meFor('hr', ['payroll.period.approve_close'])
const ME_PAYROLL_WITH_OVERRIDE = meFor('payroll_accountant', ['payroll.period.propose_close', 'payroll.period.override_blocker'])

const CLOSE_BLOCKERS_RESPONSE = {
  items: [],
  workflow: {
    latest_payment_run_id: SNAPSHOT_RUN_ID,
    latest_payment_run_status: 'frozen',
    unsettled_slip_count: 0,
    unready_instruction_count: 0,
    state: 'ready',
    ready: true,
  },
}

const CLOSE_BLOCKER_RESPONSE = {
  items: [{
    kind: 'unauthorised_overtime',
    owner_role: OWNER_ROLE_CODE,
    owner_role_name_ar: OWNER_ROLE_NAME,
    queue_item_id: BLOCKER_QUEUE_ITEM_ID,
    subject: 'عمل إضافي غير مفوَّض — اختبار بند P11',
  }],
  workflow: {
    latest_payment_run_id: SNAPSHOT_RUN_ID,
    latest_payment_run_status: 'frozen',
    unsettled_slip_count: 0,
    unready_instruction_count: 0,
    state: 'ready',
    ready: false,
  },
}

const SNAPSHOT_RUN: PayrollRunRow = {
  id: SNAPSHOT_RUN_ID, legal_entity_id: 'TAJWAL', accounting_period_id: PERIOD_ID, pay_cycle_id: null,
  version_kind: 'payment', sequence: 1, status: 'frozen', halt_reasons: [], progress_done: 1, progress_total: 1,
  resumed_from_run_id: null, job_id: null, rule_snapshot_id: 'RS-1', rule_set_version: 1, input_snapshot_id: 'IS-1',
  frozen: true, allowance_stale_at: null, computed_at: '2026-09-01T06:00:00+03:00', computed_by: 'USER-1',
  started_at: '2026-09-01T05:00:00+03:00', finished_at: '2026-09-01T06:00:00+03:00',
}

// ── the fetch stub (PD-164, mirrors p11.spec.tsx) ────────────────────────────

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
          message_en: `p11-two-step.spec.tsx has no route for ${method} ${url}`,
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

/** Mirrors `p11.spec.tsx`'s own `serveBase()` so the landed cases' routes stay served. */
function serveLanded() {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
    body: {
      rows: [{
        department_id: DEPARTMENT_ID, year_month: PERIOD_ID, status: 'open',
        blocking: [{ kind: 'unauthorised_overtime', owner_role: OWNER_ROLE_CODE, count: 1 }],
        // Distinct from the policy's target_day_of_month (3) — proves the alert line
        // reads the POLICY, not this matrix cell.
        target_day: 5, days_late: 5, alert: true,
      }],
      total_row_count: 1,
    },
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: {
      rows: [{ id: 'RC-REOPEN', domain: 'payroll', code: 'RC-REOPEN', name_ar: 'سبب إعادة الفتح', name_en: null, requires_note: true, requires_approval: false, created_at: '2026-01-01T00:00:00Z', retired_at: null }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, { body: { rows: [SNAPSHOT_RUN], total_row_count: 1 } })
  serve('GET', /^\/api\/audit(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
}

/** The phase-6 additions this file pins. */
function serveP6(me: unknown, withBlocker = false) {
  serve('GET', /^\/api\/close-policies(\?.*)?$/, { body: { rows: [CLOSE_POLICY], total_row_count: 1 } })
  serve('GET', /^\/api\/roles(\?.*)?$/, { body: ROLES })
  serve('GET', /^\/api\/auth\/me$/, { body: me })
  serve('GET', /^\/api\/payroll\/periods\/[^/]+\/close-blockers$/, {
    body: withBlocker ? CLOSE_BLOCKER_RESPONSE : CLOSE_BLOCKERS_RESPONSE,
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P11.path]}>
        <P11Close screen={P11} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

function buttonLike(regex: RegExp): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? '')) as
    | HTMLButtonElement
    | undefined
}

function clickIf(regex: RegExp): boolean {
  const button = buttonLike(regex)
  if (!button) return false
  fireEvent.click(button as HTMLElement)
  return true
}

// ── propose/approve gated by the SESSION's role against close_policy ────────

describe('P-11 propose/approve are enabled by the SESSION\'s role against the served close_policy', () => {
  it('a payroll accountant sees «اقتراح الإقفال» enabled and «اعتماد الإقفال» disabled', async () => {
    serveLanded()
    serveP6(ME_PAYROLL)
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/close-policies(\?.*)?$/).length, 'P-11 never called GET /close-policies').toBeGreaterThan(0),
    )

    const propose = buttonLike(/اقتراح الإقفال/)
    const approve = buttonLike(/اعتماد الإقفال/)
    if (!propose || !approve) throw new Error('P-11 is missing the propose/approve controls')
    expect(propose.disabled, 'a payroll accountant (the policy\'s proposer_role_id) must see «اقتراح الإقفال» enabled').toBe(false)
    expect(approve.disabled, 'a payroll accountant is NOT the policy\'s approver_role_id — «اعتماد الإقفال» must be disabled').toBe(true)
  })

  it('HR sees the reverse: «اعتماد الإقفال» enabled, «اقتراح الإقفال» disabled', async () => {
    serveLanded()
    serveP6(ME_HR)
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/close-policies(\?.*)?$/).length, 'P-11 never called GET /close-policies').toBeGreaterThan(0),
    )

    const propose = buttonLike(/اقتراح الإقفال/)
    const approve = buttonLike(/اعتماد الإقفال/)
    if (!propose || !approve) throw new Error('P-11 is missing the propose/approve controls')
    expect(approve.disabled, 'HR (the policy\'s approver_role_id) must see «اعتماد الإقفال» enabled').toBe(false)
    expect(propose.disabled, 'HR is NOT the policy\'s proposer_role_id — «اقتراح الإقفال» must be disabled').toBe(true)
  })

  it('never disables propose purely because the target-day alert is raised (alert ≠ lock, §5.5.9)', async () => {
    // days_late=5, alert=true on the matrix row (serveLanded) — the payroll accountant
    // still holds propose_close, so the alert must not additionally disable it.
    serveLanded()
    serveP6(ME_PAYROLL)
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/close-policies(\?.*)?$/).length, 'P-11 never called GET /close-policies').toBeGreaterThan(0),
    )
    const propose = buttonLike(/اقتراح الإقفال/)
    if (!propose) throw new Error('P-11 is missing the propose control')
    expect(propose.disabled, 'the target-day alert must never lock propose — it is an alert line, not a lock').toBe(false)
  })
})

// ── the blockers list from a dedicated read, by kind + owner_role ───────────

describe('P-11 reads GET /api/payroll/periods/{id}/close-blockers (phase 6\'s addition, alongside the landed 409 path)', () => {
  it('calls the dedicated read and names the blocker by kind + owner_role without needing a 409', async () => {
    serveLanded()
    serveP6(ME_PAYROLL, true)
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/payroll\/periods\/[^/]+\/close-blockers$/).length === 0) {
        throw new Error('P-11 never calls GET /payroll/periods/{id}/close-blockers — the blocking list still only comes from the matrix row or a 409 on propose')
      }
    })
    const text = document.body.textContent ?? ''
    expect(text, 'the close-blockers read\'s kind label never renders').toContain('عمل إضافي غير مفوَّض')
    expect(text, 'the close-blockers read\'s owner role name never renders').toContain(OWNER_ROLE_NAME)
    expect(text).not.toContain('unauthorised_overtime')
  })
})

// ── the override-blocker control, DS-59 gated ────────────────────────────────

describe('P-11 an «override» control per blocker posts POST .../override-blocker, DS-59 disabled without the permission', () => {
  it('is DS-59 disabled (+ «مقفل») for a session without payroll.period.override_blocker', async () => {
    serveLanded()
    serveP6(ME_PAYROLL, true)
    mount()
    await settle()
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/payroll\/periods\/[^/]+\/close-blockers$/).length,
        'P-11 never called GET /payroll/periods/{id}/close-blockers',
      ).toBeGreaterThan(0),
    )

    const override = buttonLike(/تجاوز/)
    if (!override) throw new Error('P-11 offers no override control for a blocking item')
    expect(override.disabled, 'override must be DS-59 disabled without payroll.period.override_blocker').toBe(true)
    expect(document.body.textContent ?? '', 'the disabled override control shows no «مقفل»').toContain('مقفل')
  })

  it('posts {queue_item_id, reason_code_id, note} for a session that holds the permission', async () => {
    serveLanded()
    serveP6(ME_PAYROLL_WITH_OVERRIDE, true)
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/override-blocker$/, { body: { queue_item_id: BLOCKER_QUEUE_ITEM_ID, overridden: true } })
    mount()
    await settle()
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/payroll\/periods\/[^/]+\/close-blockers$/).length,
        'P-11 never called GET /payroll/periods/{id}/close-blockers',
      ).toBeGreaterThan(0),
    )

    const override = buttonLike(/تجاوز/)
    if (!override) throw new Error('P-11 offers no override control for a blocking item')
    if (override.disabled) throw new Error('override is disabled even though the session holds payroll.period.override_blocker')
    fireEvent.click(override)
    await settle()

    const reasonField = document.querySelector('select[aria-label="سبب التجاوز"]')
    if (reasonField) fireEvent.change(reasonField, { target: { value: 'RC-REOPEN' } })
    if (!clickIf(/تأكيد|حفظ|تجاوز/)) throw new Error('the override dialog offers no confirm control')

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/payroll\/periods\/[^/]+\/override-blocker$/).length === 0) {
        throw new Error('the override never reached POST /payroll/periods/{id}/override-blocker')
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/payroll\/periods\/[^/]+\/override-blocker$/)[0])
    expect(Object.keys(body).sort(), 'the override body is not {queue_item_id, reason_code_id, note}').toEqual(
      ['note', 'queue_item_id', 'reason_code_id'],
    )
    expect(body.queue_item_id, 'the override body names the wrong queue_item_id').toBe(BLOCKER_QUEUE_ITEM_ID)
  })

  it('keeps the override confirm disabled until it has a code or a three-character note', async () => {
    serveLanded()
    serveP6(ME_PAYROLL_WITH_OVERRIDE, true)
    mount()
    await settle()

    const override = buttonLike(/تجاوز/)
    if (!override) throw new Error('P-11 offers no override control for a blocking item')
    fireEvent.click(override)
    await settle()

    const confirm = screen.getByRole('button', { name: 'تأكيد التجاوز' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)

    const note = screen.getByLabelText('ملاحظة التجاوز')
    fireEvent.change(note, { target: { value: 'أ' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(note, { target: { value: 'بيان' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
  })

  // P6-FIX-08: the close OVERRIDE's reason vocabulary is `reason_code(domain = close)` (spec
  // §3), seeded by `db/seed/p6/reason-codes.ts` — the PD-190 workaround that reused the
  // reopen read (domain=payroll) is gone. The reopen read itself stays on payroll.
  it('reads the override reasons from domain=close (P6-FIX-08), and reopen stays on payroll', async () => {
    serveLanded()
    serveP6(ME_PAYROLL_WITH_OVERRIDE)
    mount()

    await waitFor(() => {
      expect(
        callsTo('GET', /\/api\/reason-codes\?.*domain=close/).length,
        'the override modal must read the close domain (P6-FIX-08)',
      ).toBeGreaterThan(0)
      expect(
        callsTo('GET', /\/api\/reason-codes\?.*domain=payroll/).length,
        'the reopen read stays on the payroll domain',
      ).toBeGreaterThan(0)
    })
  })
})

// ── the target-day alert reads the POLICY, never the matrix cell ────────────

describe('P-11 renders the close_policy\'s target day as an alert line («اليوم المستهدف: 3»), never a lock', () => {
  it('shows the policy\'s target_day_of_month (3), not the periods-matrix row\'s own target_day (5)', async () => {
    serveLanded()
    serveP6(ME_PAYROLL)
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/close-policies(\?.*)?$/).length, 'P-11 never called GET /close-policies').toBeGreaterThan(0),
    )

    expect(
      /اليوم المستهدف[^0-9]{0,12}3\b/.test(document.body.textContent ?? ''),
      'the close_policy\'s target_day_of_month (3) never renders as «اليوم المستهدف: 3» — the KPI still reads the periods-matrix row\'s own target_day (5)',
    ).toBe(true)
  })
})
