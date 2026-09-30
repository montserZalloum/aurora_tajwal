import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalChainWithStations, ApprovalStatsResponse, RoleRow } from '@tajwal/contracts'
import A14ApprovalChains from '../../src/pages/admin/A14ApprovalChains'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P6-T12s (lane A) — A-14 «سلاسل الاعتماد» against the phase-6 workflow surface.
 * TESTS ONLY (brief P6-T12s.md). RED against today's prototype: `A14ApprovalChains.tsx`
 * reads the module-level `CHAINS`/`INFLIGHT` constants (deterministic fake data built
 * from `../../data`'s `SITES`/`CLIENTS`) and every KPI, station and mode is computed
 * from them locally. No request leaves the browser today.
 *
 * PINS.
 *   Routes (spec.md §4 line ~261-262; `api/src/surfaces/workflow/approval.controller.ts`
 *   `list`/`fork`/`updateStation`, `escalation.controller.ts` `stats`):
 *     `GET /approval-chains?scope_kind=&scope_ref=` (unfiltered admitted, spec §4)
 *     `GET /approvals/stats?department_id=` — `{stations:[{station_id, station_kind,
 *       chain_id, in_flight, past_sla}], departments:[{department_id, sla_breaches,
 *       blocking_queue_items}]}` (`packages/contracts/src/workflow/chain.ts:169-193`)
 *     `PUT /approval-chains/{id}` FORKS — body is EXACTLY `{client_approval_enabled,
 *       valid_from}` (`chain.ts:104-116`), never a PATCH and never any other key.
 *     `PUT /approval-chains/{id}/stations/{sid}` — body is EXACTLY `{role_id,
 *       allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id}`
 *       (`chain.ts:122-138`).
 *   `ChainOverlap` 409 — `packages/contracts/src/errors.ts:453-461`, shown verbatim
 *   (`message_ar`, `app/src/api/client.ts`'s `ApiError.messageAr`).
 *   Dual/rotating mode literals «فرد / مزدوج / دوّار» are the prototype's own
 *   `ApproverMode` vocabulary (`A14ApprovalChains.tsx:22`) — pinned by the brief
 *   verbatim, computed from the served `allows_dual`/`rotating` booleans, never a
 *   server-sent `mode` string (no such field exists on `approvalStationRowSchema`).
 *   `approval_station.role_id` carries no display name on the wire
 *   (`chain.ts:29-46`) — a station's role name must resolve through `GET /roles`
 *   (`roleRowSchema`, `users.ts:477-488`), never through the prototype's local
 *   `SUPERVISOR_POOL`/`ENGINEER_POOL`/… approver-name pools.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164) — the `p11.spec.tsx` /
 * `a13.spec.tsx` convention.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A14 = screenDef('A-14')

const LEDGER = '2026-08-01T07:00:00+03:00'
const DEPT_ID = '01DEPT00000000000A14TEST1'
const CHAIN_ID = '01CHAIN0000000000A14CHAIN1'
const ROLE_SUP_ID = '01ROLE0000000000000SUP001'
const ROLE_ENG_ID = '01ROLE0000000000000ENG001'
const ROLE_REP_ID = '01ROLE0000000000000REP001'
const ROLE_SUP_NAME = 'مشرف امتحان A14'
const ROLE_ENG_NAME = 'مهندس امتحان A14'
const ROLE_REP_NAME = 'ممثل امتحان A14'

// The prototype's OWN fake approver-name pools (`A14ApprovalChains.tsx:35-47`) — none of
// these strings has any business appearing once the page reads `GET /approval-chains`.
const FAKE_APPROVER_NAMES = ['سامي العبادي', 'م. خلدون المجالي', 'أحمد الرياحي', 'رنا الحوامدة', 'وائل قطيشات']

const STATIONS: ApprovalChainWithStations['stations'] = [
  {
    id: 'ST-1', legal_entity_id: 'TAJWAL', chain_id: CHAIN_ID, sequence: 1, role_id: ROLE_SUP_ID,
    is_external: false, allows_dual: false, rotating: true, turnaround_sla_hours: 16,
    escalates_to_role_id: ROLE_ENG_ID, station_kind: 'preparer', required: true, holds_subject: true, gates: ['payroll', 'invoice'],
  },
  {
    id: 'ST-2', legal_entity_id: 'TAJWAL', chain_id: CHAIN_ID, sequence: 2, role_id: ROLE_ENG_ID,
    is_external: false, allows_dual: true, rotating: false, turnaround_sla_hours: 20,
    escalates_to_role_id: null, station_kind: 'custom', required: false, holds_subject: true, gates: ['payroll', 'invoice'],
  },
  {
    id: 'ST-3', legal_entity_id: 'TAJWAL', chain_id: CHAIN_ID, sequence: 3, role_id: ROLE_REP_ID,
    is_external: true, allows_dual: false, rotating: false, turnaround_sla_hours: 24,
    escalates_to_role_id: null, station_kind: 'client_rep', required: true, holds_subject: true, gates: ['payroll', 'invoice'],
  },
]

const CHAIN: ApprovalChainWithStations = {
  id: CHAIN_ID, legal_entity_id: 'TAJWAL', scope_kind: 'client', scope_ref: DEPT_ID,
  name_ar: 'سلسلة اختبار A14', client_approval_enabled: true, valid_from: '2026-01-01',
  valid_to: null, created_by: null, created_at: LEDGER, stations: STATIONS, warnings: [],
}

// Distinctly larger than the 3 fixture stations / 1 fixture chain — proves the KPI is
// the served aggregate, never `INFLIGHT.length` / a client-side count.
const STATS: ApprovalStatsResponse = {
  stations: [{ station_id: 'ST-1', station_kind: 'preparer', chain_id: CHAIN_ID, in_flight: 137, past_sla: 29 }],
  departments: [{ department_id: DEPT_ID, sla_breaches: 41, blocking_queue_items: 58 }],
}

const ROLES: { rows: RoleRow[]; total_row_count: number; totals: Record<string, unknown> } = {
  rows: [
    { id: ROLE_SUP_ID, code: 'site_supervisor', name_ar: ROLE_SUP_NAME, name_en: null, realm: 'staff', is_system: true, description: null, user_count: 2 },
    { id: ROLE_ENG_ID, code: 'department_engineer', name_ar: ROLE_ENG_NAME, name_en: null, realm: 'staff', is_system: true, description: null, user_count: 2 },
    { id: ROLE_REP_ID, code: 'external_client_rep', name_ar: ROLE_REP_NAME, name_en: null, realm: 'external', is_system: true, description: null, user_count: 1 },
  ],
  total_row_count: 3,
  totals: {},
}

const CHAIN_OVERLAP = {
  code: 'ValidationFailed',
  message_ar: 'فشل التحقق من صحة الطلب',
  message_en: 'the client already has an approval chain for part of this validity period',
  details: {
    fields: [{
      path: 'valid_from',
      code: 'overlap',
      message_ar: 'تتداخل فترة السريان مع سلسلة اعتماد قائمة لهذا العميل',
      message_en: 'the requested validity period overlaps an existing chain for this client',
    }],
    standing_chain_id: CHAIN_ID,
  },
  trace_id: '01TRACE00000000000000A14X',
}

// ── the fetch stub (PD-164, mirrors p11.spec.tsx / a13.spec.tsx) ────────────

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
          message_en: `a14.spec.tsx has no route for ${method} ${url}`,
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

function serveBase() {
  serve('GET', /^\/api\/approval-chains(\?.*)?$/, { body: { rows: [CHAIN], total_row_count: 1 } })
  serve('GET', /^\/api\/approvals\/stats(\?.*)?$/, { body: STATS })
  serve('GET', /^\/api\/roles(\?.*)?$/, { body: ROLES })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A14.path]}>
        <A14ApprovalChains screen={A14} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

// ── the read (spec §4, §5 «A-14») ───────────────────────────────────────────

describe('A-14 reads GET /api/approval-chains and renders the served stations in sequence order', () => {
  it('never renders the prototype\'s CHAINS/INFLIGHT fake approver names', async () => {
    serveBase()
    mount()
    await settle()
    await waitFor(() => {
      if (callsTo('GET', /^\/api\/approval-chains(\?.*)?$/).length === 0) {
        throw new Error('A-14 never called GET /approval-chains — it still reads the module-level CHAINS constant')
      }
    })
    for (const name of FAKE_APPROVER_NAMES) {
      expect(document.body.textContent ?? '', `the prototype's fake approver «${name}» still renders`).not.toContain(name)
    }
  })

  it('resolves each station\'s role_id through GET /roles (the wire carries no display name)', async () => {
    serveBase()
    mount()
    await settle()
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the served role name_ar for a station never renders').toContain(ROLE_SUP_NAME),
    )
  })

  it('derives the dual/rotating mode («فرد/مزدوج/دوّار») from the served booleans, not a fake mode field', async () => {
    serveBase()
    mount()
    await settle()
    const text = document.body.textContent ?? ''

    // Windowed around each SERVED role name (unique to this fixture, resolved through
    // GET /roles) rather than a bare `.toContain()` on the whole page: the prototype's
    // OWN fake CHAINS array already renders this same three-word vocabulary
    // ('فرد'|'مزدوج'|'دوّار' is literally `A14ApprovalChains.tsx`'s `ApproverMode` type),
    // so a page-wide `.toContain()` would pass today by coincidence — caught by running
    // this file before tying the check to a marker only the SERVED chain can produce.
    function windowNear(anchor: string, radius = 260): string {
      const i = text.indexOf(anchor)
      if (i < 0) return ''
      return text.slice(Math.max(0, i - radius), i + anchor.length + radius)
    }

    // Station 1 (role_id=ROLE_SUP_ID): rotating=true, allows_dual=false → دوّار.
    // Station 2 (role_id=ROLE_ENG_ID): allows_dual=true, rotating=false → مزدوج.
    // Station 3 (role_id=ROLE_REP_ID): neither → فرد.
    expect(windowNear(ROLE_SUP_NAME), 'the rotating station never shows «دوّار» near its own served role name').toContain('دوّار')
    expect(windowNear(ROLE_ENG_NAME), 'the dual station never shows «مزدوج» near its own served role name').toContain('مزدوج')
    expect(windowNear(ROLE_REP_NAME), 'the single station never shows «فرد» near its own served role name').toContain('فرد')
  })

  it('draws stations in the served `sequence` order, not the prototype\'s local array order', async () => {
    serveBase()
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/approval-chains(\?.*)?$/).length, 'A-14 never called GET /approval-chains').toBeGreaterThan(0),
    )
    const text = document.body.textContent ?? ''
    const iSup = text.indexOf(ROLE_SUP_NAME)
    const iEng = text.indexOf(ROLE_ENG_NAME)
    const iRep = text.indexOf(ROLE_REP_NAME)
    expect(iSup, 'sequence 1 station (role name) never rendered').toBeGreaterThanOrEqual(0)
    expect(iEng, 'sequence 2 station (role name) never rendered').toBeGreaterThanOrEqual(0)
    expect(iRep, 'sequence 3 station (role name) never rendered').toBeGreaterThanOrEqual(0)
    expect(iSup < iEng && iEng < iRep, 'stations are not drawn in served `sequence` order (1,2,3)').toBe(true)
  })
})

// ── the KPIs (spec §4, §5 — GET /approvals/stats) ───────────────────────────

describe('A-14 in-flight KPIs come from the served approvals/stats aggregate, never counted from rows', () => {
  it('shows the served in_flight/past_sla/sla_breaches numbers, not INFLIGHT.length or stations.length', async () => {
    serveBase()
    mount()
    await settle()
    await waitFor(() => {
      const reads = callsTo('GET', /^\/api\/approvals\/stats(\?.*)?$/)
      if (reads.length === 0) throw new Error('A-14 never called GET /approvals/stats — the KPI row still counts local INFLIGHT/CHAINS arrays')
      const url = new URL(reads[0].url, 'http://a14.test')
      expect(url.searchParams.has('department_id'), 'a client-scoped attendance chain has no department id to filter by').toBe(false)
    })
    const text = document.body.textContent ?? ''
    expect(text, 'the served in_flight (137) never renders').toContain('137')
    expect(text, 'the served sla_breaches/blocking_queue_items aggregate never renders').toMatch(/41|58/)
  })
})

// ── the client-approval toggle forks a DATED chain (spec §4, §5, tasks.md T12) ──

describe('A-14 toggling client approval explains and forks a dated chain — never an in-place PATCH', () => {
  function findToggle(): Element | null {
    const label = Array.from(document.querySelectorAll('label')).find((l) => /اعتماد العميل/.test(l.textContent ?? ''))
    if (!label) return null
    return label.querySelector('span') ?? label
  }

  it('explains the fork («سلسلة جديدة مؤرَّخة») and PUTs the dated chain with its stations — never PATCH', async () => {
    serveBase()
    serve('PUT', /^\/api\/approval-chains\/[^/]+$/, { body: { ...CHAIN, client_approval_enabled: false } })
    mount()
    await settle()

    const toggle = findToggle()
    if (!toggle) throw new Error('A-14 offers no client-approval toggle bound to the served chain')
    fireEvent.click(toggle)
    await settle()

    expect(
      document.body.textContent ?? '',
      'toggling client approval never explains that a DATED successor chain is forked (expected «سلسلة جديدة مؤرَّخة»)',
    ).toContain('سلسلة جديدة مؤرَّخة')

    // A confirm step may exist; try one, then require the PUT either way.
    clickIf(/تأكيد|حفظ|متابعة/)
    await waitFor(() => {
      if (callsTo('PUT', /^\/api\/approval-chains\/[^/]+$/).length === 0) {
        throw new Error('the client-approval toggle never reached PUT /approval-chains/{id} — it still writes local `clientApprovalOn` state')
      }
    })
    expect(callsTo('PATCH', /^\/api\/approval-chains\//).length, 'client approval must FORK via PUT, never PATCH in place').toBe(0)
    const body = bodyOf(callsTo('PUT', /^\/api\/approval-chains\/[^/]+$/)[0])
    expect(Object.keys(body).sort(), 'the fork body is not updateApprovalChainSchema with stations').toEqual(
      ['client_approval_enabled', 'stations', 'valid_from'],
    )
  })

  it('shows a field-level 422 validation message for an overlapping chain', async () => {
    serveBase()
    serve('PUT', /^\/api\/approval-chains\/[^/]+$/, { status: 422, body: CHAIN_OVERLAP })
    mount()
    await settle()

    const toggle = findToggle()
    if (!toggle) throw new Error('A-14 offers no client-approval toggle')
    fireEvent.click(toggle)
    await settle()
    clickIf(/تأكيد|حفظ|متابعة/)
    await waitFor(() => {
      if (callsTo('PUT', /^\/api\/approval-chains\/[^/]+$/).length === 0) throw new Error('no PUT reached the server')
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the 422 ValidationFailed message_ar was swallowed').toContain(CHAIN_OVERLAP.message_ar),
    )
  })
})

// ── editing a station (spec §4) ──────────────────────────────────────────────

describe('A-14 editing a station posts PUT /approval-chains/{id}/stations/{sid}', () => {
  it('sends exactly {role_id, allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id}', async () => {
    serveBase()
    serve('PUT', /^\/api\/approval-chains\/[^/]+\/stations\/[^/]+$/, { body: STATIONS[0] })
    mount()
    await settle()

    if (!clickIf(/تحرير السلسلة/)) throw new Error('A-14 offers no edit-mode control for the chain')
    await settle()

    const numberInputs = Array.from(document.querySelectorAll('input[type="number"]')) as HTMLInputElement[]
    if (numberInputs.length === 0) {
      throw new Error('edit mode exposes no turnaround_sla_hours input on a station card — station SLA editing does not exist yet')
    }
    fireEvent.change(numberInputs[0], { target: { value: '18' } })
    if (!clickIf(/حفظ التعديلات|حفظ/)) throw new Error('A-14 offers no save control after editing a station')

    await waitFor(() => {
      if (callsTo('PUT', /^\/api\/approval-chains\/[^/]+\/stations\/[^/]+$/).length === 0) {
        throw new Error('the station edit never reached PUT /approval-chains/{id}/stations/{sid} — edit mode only reorders/removes locally')
      }
    })
    const body = bodyOf(callsTo('PUT', /^\/api\/approval-chains\/[^/]+\/stations\/[^/]+$/)[0])
    expect(Object.keys(body).sort(), 'the station body is not updateStationSchema').toEqual(
      ['allows_dual', 'escalates_to_role_id', 'role_id', 'rotating', 'turnaround_sla_hours'],
    )
  })
})

// ── the source (CONVENTIONS §6 — fake-data fallback DELETED, not hidden) ────

describe('A-14 the CHAINS/INFLIGHT prototype constants are gone from the source', () => {
  it('no longer declares a module-level chains array or imports fake seed data for chains', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const source = readFileSync(resolve(here, '../../src/pages/admin/A14ApprovalChains.tsx'), 'utf8')
    expect(source, 'A14ApprovalChains.tsx still declares `const CHAINS`').not.toMatch(/const\s+CHAINS\s*:/)
    expect(source, 'A14ApprovalChains.tsx still declares `const INFLIGHT`').not.toMatch(/const\s+INFLIGHT\s*:/)
  })
})
