import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A19QueueSlas from '../../src/pages/admin/A19QueueSlas'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P6-T12s (lane A) — A-19 «مدد الطوابير والتصعيد» against the phase-6 workflow surface.
 * TESTS ONLY (brief P6-T12s.md). RED against today's prototype: `A19QueueSlas.tsx`
 * reads `QUEUE_KINDS`/`buildQueueItems` from `../../data` (`@tajwal/seed-data`) and
 * lets an operator edit `dueAfterHours`/`escalatesTo`/`blocksClose` INLINE with local
 * `useState` — no request leaves the browser and nothing is locked.
 *
 * PINS.
 *   `GET /queue-slas` → `{queue_kinds:[{kind, due_after_hours, escalates_to_role,
 *   blocks_close}], stations:[{station_id, chain_id, station_kind, turnaround_sla_hours,
 *   escalates_to_role_id}]}` — `packages/contracts/src/workflow/chain.ts:195-215`,
 *   served by `EscalationController.queueSlas` (`escalation.controller.ts:51-54`).
 *
 *   `PUT /approval-chains/{id}/stations/{sid}` — the SAME station-edit route A-14 posts
 *   to (`chain.ts:122-138`); a station SLA edit here is a real, live edit — unlike a
 *   queue-kind edit, which is NOT a route this screen may post to at all (spec §5:
 *   *"queue_sla edits go through a draft set — the screen links to A-9/A-10 for
 *   activation rather than mutating an active set, DS-59 on active rows"*).
 *
 *   `GET /review-queue?overdue=true` — the landed T-7 hook (`app/src/api/queues.ts`'s
 *   `useReviewQueue`, `queues.ts:129-158`); `overdue` is the ONLY boolean query param
 *   that serialises as the literal string `true` (`queues.ts:142`).
 *
 *   DS-59 (`app/AGENTS.md`): a locked row shows disabled fields + «مقفل», never an
 *   editable input.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A19 = screenDef('A-19')

const CHAIN_ID = '01CHAIN0000000000A19CHAIN1'
const STATION_ID = '01STATION000000000A19STAT1'
const ROLE_ESC_ID = '01ROLE0000000000000A19ESC1'
const ROLE_ESC_CODE = 'a19_test_escalation_role'
const ROLE_ESC_NAME = 'مسؤول اختبار A19 للتصعيد'

// `unpaired_punch` (Q-UNPAIRED) is 24h/مهندس القسم/blocksClose=true in the seed
// (`packages/seed-data/src/attendance.ts:196`); the served rule below disagrees with
// EVERY ONE of those three fields so the fixture can prove the page reads the SERVER's
// answer, not the seed's.
const QUEUE_KIND_ROW = {
  kind: 'unpaired_punch',
  due_after_hours: 91,
  escalates_to_role: ROLE_ESC_CODE,
  blocks_close: false,
}

// The served station row carries role_id/allows_dual/rotating beside the SLA columns
// (orchestrator: `queueSlaStationRowSchema` serves them so the five-field station PUT is
// the served row plus the edited hours, never a guess).
const STATION_ROW = {
  station_id: STATION_ID,
  chain_id: CHAIN_ID,
  station_kind: 'supervisor',
  role_id: 'ROLE-A19-SUP',
  allows_dual: false,
  rotating: true,
  turnaround_sla_hours: 61,
  escalates_to_role_id: ROLE_ESC_ID,
}

const FULL_QUEUE_SLAS = { queue_kinds: [QUEUE_KIND_ROW], stations: [STATION_ROW] }
const KIND_ONLY_QUEUE_SLAS = { queue_kinds: [QUEUE_KIND_ROW], stations: [] }
const STATION_ONLY_QUEUE_SLAS = { queue_kinds: [], stations: [STATION_ROW] }

const OVERDUE_ITEM = {
  id: 'RQ-A19-1', legal_entity_id: 'TAJWAL', kind: 'unauthorised_overtime', severity: 'high',
  subject_ref: { attendance_record_id: 'AR-A19-1' }, subject_key: 'md5-a19-1', evidence: {}, candidates: null,
  site_id: 'SITE-A19-1', site_name_ar: 'موقع اختبار A19', department_id: 'DEPT-A19-1', department_name_ar: 'قسم اختبار A19',
  person_id: 'PER-A19-1', person_name_ar: 'أقدم عنصر متأخر A19', job_no: 'JN-A19-9001', import_batch_id: null,
  detected_at: '2026-07-01T06:00:00+03:00', aged_since: '2026-07-01T06:00:00+03:00',
  due_at: '2026-07-02T06:00:00+03:00', age: { seconds: 5_000_000 }, overdue: true,
  escalates_to_role_id: null, escalates_to_role_name_ar: 'مسؤول اختبار A19', escalated_at: null,
  blocks_close: true, queue_sla_rule_id: 'RULE-A19-1',
  status: 'open', assigned_to: null, assigned_to_name_ar: null, assigned_at: null,
  deferred_until: null, defer_reason_code_id: null, defer_note: null,
  resolution_kind: null, resolution_ref: null, resolution_note: null, resolved_by: null,
  resolved_by_name_ar: null, resolved_at: null, reason_code_id: null,
  created_at: '2026-07-01T06:00:00+03:00', updated_at: '2026-07-01T06:00:00+03:00',
}

const REVIEW_QUEUE_RESPONSE = {
  rows: [OVERDUE_ITEM],
  total_row_count: 1,
  totals: { open: 1, overdue: 1, deferred: 0, escalated: 0, blocks_close: 1, unassigned: 1 },
  kinds: [],
}

// ── the fetch stub (PD-164) ──────────────────────────────────────────────────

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
          message_en: `a19.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  serve('GET', /^\/api\/roles(\?|$)/, {
    body: { rows: [{ id: ROLE_ESC_ID, code: ROLE_ESC_CODE, name_ar: ROLE_ESC_NAME }], total_row_count: 1, totals: {} },
  })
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

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A19.path]}>
        <A19QueueSlas screen={A19} />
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

// ── the queue-kind table (spec §4, §5) ───────────────────────────────────────

describe('A-19 the queue-kind table is bound to GET /api/queue-slas, never the QUEUE_KINDS seed', () => {
  it('renders the served due_after_hours/escalates_to_role, which disagree with the seed', async () => {
    serve('GET', /^\/api\/queue-slas(\?.*)?$/, { body: FULL_QUEUE_SLAS })
    serve('GET', /^\/api\/review-queue(\?.*)?$/, { body: REVIEW_QUEUE_RESPONSE })
    mount()
    await settle()
    await waitFor(() => {
      if (callsTo('GET', /^\/api\/queue-slas(\?.*)?$/).length === 0) {
        throw new Error('A-19 never called GET /queue-slas — the kind table still reads the QUEUE_KINDS seed constant')
      }
    })
    const text = document.body.textContent ?? ''
    expect(text, 'the served due_after_hours (91) never renders').toContain('91')
    expect(text, 'the served escalates_to_role never renders by its Arabic name').toContain(ROLE_ESC_NAME)
    expect(text, 'the role code leaked into the human surface').not.toContain(ROLE_ESC_CODE)
  })

  it('never imports QUEUE_KINDS/buildQueueItems from the seed layer', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const source = readFileSync(resolve(here, '../../src/pages/admin/A19QueueSlas.tsx'), 'utf8')
    expect(source, 'A19QueueSlas.tsx still imports QUEUE_KINDS').not.toMatch(/QUEUE_KINDS/)
    expect(source, 'A19QueueSlas.tsx still imports buildQueueItems').not.toMatch(/buildQueueItems/)
    expect(source, "A19QueueSlas.tsx still imports fake data from '../../data'").not.toMatch(/from\s+'\.\.\/\.\.\/data'/)
  })
})

// ── DS-59: an active queue-kind rule is LOCKED, never edited in place ────────

describe('A-19 an active queue-kind rule row is DS-59 locked — edits go through A-9/A-10, never a rule POST', () => {
  it('shows disabled fields + «مقفل» and a link to A-9/A-10, with NO number input on the kind row', async () => {
    serve('GET', /^\/api\/queue-slas(\?.*)?$/, { body: KIND_ONLY_QUEUE_SLAS })
    serve('GET', /^\/api\/review-queue(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: { open: 0, overdue: 0, deferred: 0, escalated: 0, blocks_close: 0, unassigned: 0 }, kinds: [] } })
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/queue-slas(\?.*)?$/).length, 'A-19 never called GET /queue-slas').toBeGreaterThan(0),
    )

    // Try the current prototype's own edit toggle, if it still exists — the row must
    // stay locked regardless.
    clickIf(/تحرير الإعدادات|تحرير/)
    await settle()

    expect(
      document.querySelectorAll('input[type="number"]').length,
      'a queue-kind row (no stations served) still exposes an editable numeric input — it must be DS-59 locked, not edited in place',
    ).toBe(0)
    expect(document.body.textContent ?? '', 'the locked queue-kind row shows no «مقفل» badge').toContain('مقفل')

    const links = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '')
    expect(
      links.some((href) => href.includes('/admin/rule-sets') || href.includes('/admin/rule-editor')),
      `A-19 offers no link to A-9/A-10 for a draft set (hrefs seen: ${links.join(', ') || 'none'})`,
    ).toBe(true)
  })
})

// ── the station SLA table posts a REAL edit ─────────────────────────────────

describe('A-19 a station SLA edit posts PUT /approval-chains/{id}/stations/{sid} — a live write, unlike the kind table', () => {
  it('changes turnaround_sla_hours and saves it to the station route', async () => {
    serve('GET', /^\/api\/queue-slas(\?.*)?$/, { body: STATION_ONLY_QUEUE_SLAS })
    serve('GET', /^\/api\/review-queue(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: { open: 0, overdue: 0, deferred: 0, escalated: 0, blocks_close: 0, unassigned: 0 }, kinds: [] } })
    serve('PUT', new RegExp(`^/api/approval-chains/${CHAIN_ID}/stations/${STATION_ID}$`), { body: STATION_ROW })
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/queue-slas(\?.*)?$/).length, 'A-19 never called GET /queue-slas').toBeGreaterThan(0),
    )

    if (!clickIf(/تحرير الإعدادات|تحرير/)) throw new Error('A-19 offers no edit control for the station SLA table')
    await settle()

    const numberInputs = Array.from(document.querySelectorAll('input[type="number"]')) as HTMLInputElement[]
    if (numberInputs.length === 0) throw new Error('A-19 exposes no editable turnaround_sla_hours input on the station row (queue_kinds served empty, so any input here is the station\'s)')
    fireEvent.change(numberInputs[0], { target: { value: '40' } })
    if (!clickIf(/حفظ الإعدادات|حفظ/)) throw new Error('A-19 offers no save control for the station SLA edit')

    await waitFor(() => {
      if (callsTo('PUT', new RegExp(`^/api/approval-chains/${CHAIN_ID}/stations/${STATION_ID}$`)).length === 0) {
        throw new Error('the station SLA edit never reached PUT /approval-chains/{id}/stations/{sid} — it still writes local `stations` useState')
      }
    })
    const body = bodyOf(callsTo('PUT', new RegExp(`^/api/approval-chains/${CHAIN_ID}/stations/${STATION_ID}$`))[0])
    expect(Object.keys(body).sort(), 'the station body is not updateStationSchema {role_id, allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id}').toEqual(
      ['allows_dual', 'escalates_to_role_id', 'role_id', 'rotating', 'turnaround_sla_hours'],
    )
    // The three non-SLA fields are the SERVED station's, echoed back unchanged.
    expect(body.role_id).toBe('ROLE-A19-SUP')
    expect(body.rotating).toBe(true)
    expect(body.allows_dual).toBe(false)
  })
})

// ── oldest overdue (spec §5, T-7's own route) ────────────────────────────────

describe('A-19 «oldest overdue» reads GET /api/review-queue?overdue=true (the landed T-7 route)', () => {
  it('calls the phase-3 queue read with overdue=true and shows the served row', async () => {
    serve('GET', /^\/api\/queue-slas(\?.*)?$/, { body: FULL_QUEUE_SLAS })
    serve('GET', /^\/api\/review-queue(\?.*)?$/, { body: REVIEW_QUEUE_RESPONSE })
    mount()
    await settle()
    await waitFor(() => {
      const reads = callsTo('GET', /^\/api\/review-queue(\?.*overdue=true.*)?$/)
      if (reads.length === 0) {
        throw new Error('A-19 never called GET /review-queue?overdue=true — «أقدم العناصر المتأخرة» still reads the local buildQueueItems() fake data')
      }
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the served oldest-overdue person name never renders').toContain(OVERDUE_ITEM.person_name_ar),
    )
  })
})
