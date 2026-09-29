import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RP4AuditExplorer from '../../src/pages/portal/RP4AuditExplorer'
import { SCREENS } from '../../src/nav/screens'

/**
 * RP-4 «مستكشف سجل التدقيق» (R2-002, rules-engine QA run 02).
 *
 * Two defects, one file (same code, adjacent lines):
 *
 *   1. The «قاعدة» (rule) entity picker was a hardcoded 6-row `RULES` demo list
 *      (`RULE-OT1`, `RULE-PH`, …) — none of which is a real `rule_set.id` (real ids
 *      are ULIDs), so `GET /api/audit?entity_type=rule_set&entity_id=RULE-OT1` always
 *      queried a rule set that cannot exist. The same "demo data instead of the live
 *      DB" root cause RE-003 was filed and fixed for on A-10's targeting pickers.
 *
 *   2. `ACTION_LABELS` mapped only the pre-existing verbs — `fork`/`archive` (real,
 *      SQL-confirmed actions) and `run`/`acknowledge`/`retire`/`rebase` (migration
 *      0720's four new verbs, RE-006) all fell through to the generic «تعديل»,
 *      indistinguishable on screen from an ordinary field edit.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, mirroring `a09.spec.tsx`'s established
 * pattern (msw is not installed; one convention beats two).
 */

const RP4 = SCREENS.find((s) => s.id === 'RP-4')!

// A real rule_set row — a ULID id, never a `RULE-*` demo code.
const REAL_RULE_SET = {
  id: '01M3G0T7NFSR04YDJW1V5WF8GN',
  legal_entity_id: 'TAJWAL',
  name: 'مجموعة قواعد النظام',
  kind: 'system' as const,
  status: 'active' as const,
  version: 3,
  version_hash: 'h-v3-aa11',
  effective_from: '2026-01-01',
  effective_to: null,
  forked_from_id: null,
  superseded_by: null,
  created_by: 'seed',
  activated_by: '01USER0000000000000PM01',
}

// A-22: every kind, rule_set included, is found through the entity instance search.
const ruleSetEntitiesBody = {
  rows: [{ type: 'rule_set', id: REAL_RULE_SET.id, label_ar: REAL_RULE_SET.name }],
  total_row_count: 1,
}

function auditRow(overrides: Partial<{ id: string; at: string; action: string; actor_id: string | null }>) {
  return {
    id: overrides.id ?? '01AUDIT00000000000000001',
    at: overrides.at ?? '2026-09-27T10:00:00.000Z',
    actor_id: overrides.actor_id ?? '01USER0000000000000PM01',
    actor_role: 'hr',
    realm: 'staff',
    entity_type: 'rule_set',
    entity_type_label_ar: 'قاعدة',
    entity_id: REAL_RULE_SET.id,
    action: overrides.action ?? 'create',
    before: null,
    after: null,
    reason: null,
    reason_code_id: null,
  }
}

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | (() => Reply) }
let routes: Route[] = []
let calls: Array<{ method: string; url: string }> = []

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

beforeEach(() => {
  routes = []
  calls = []
  const fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url })
    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply() : route.reply
      return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({ code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ معرّف', message_en: `no route for ${method} ${url}` }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  serve('GET', /^\/api\/audit\/entities(\?|$)/, { body: ruleSetEntitiesBody })
  serve('GET', /^\/api\/audit\/actors$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/audit(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[RP4.path]}>
        <RP4AuditExplorer screen={RP4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function switchToRuleEntity() {
  mount()
  fireEvent.click(screen.getByRole('button', { name: /قاعدة/ }))
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/audit\/entities\?/).some((call) => call.url.includes('type=rule_set')),
      'switching to «قاعدة» never asked GET /api/audit/entities?type=rule_set — the picker is not using the A-22 instance search',
    ).toBe(true),
  )
}

describe('R2-002 · the «قاعدة» picker reads the live rule_set list, not a demo array', () => {
  it('shows the real rule set by its own name, not a RULE-* demo code', async () => {
    await switchToRuleEntity()
    expect(await waitFor(() => screen.getByText(REAL_RULE_SET.name))).toBeTruthy()
    // None of the six hardcoded demo names ever renders.
    expect(screen.queryByText(/قاعدة الإضافي العادي/)).toBeNull()
    expect(screen.queryByText('RULE-OT1')).toBeNull()
  })

  it('queries GET /api/audit with the real rule_set id (a ULID), never a RULE-* code', async () => {
    await switchToRuleEntity()
    await waitFor(() => screen.getByText(REAL_RULE_SET.name))
    fireEvent.click(screen.getByText(REAL_RULE_SET.name))

    await waitFor(() => {
      const audits = callsTo('GET', /^\/api\/audit\?/)
      if (audits.length === 0) throw new Error('selecting the rule set sent no GET /api/audit')
      const last = audits[audits.length - 1]!
      expect(last.url).toContain(`entity_id=${REAL_RULE_SET.id}`)
      expect(last.url).not.toContain('RULE-')
    })
  })
})

describe('R2-002 · ACTION_LABELS names every real verb, not a generic «تعديل»', () => {
  const CASES: Array<[string, string]> = [
    ['fork', 'تفريع'],
    ['archive', 'أرشفة'],
    ['run', 'تشغيل فحص'],
    ['acknowledge', 'إقرار'],
    ['retire', 'سحب'],
    ['rebase', 'إعادة بناء'],
  ]

  it.each(CASES)('renders action %s as «%s», not «تعديل»', async (action, labelAr) => {
    serve('GET', /^\/api\/audit(\?|$)/, { body: { rows: [auditRow({ action })], total_row_count: 1, totals: {} } })
    await switchToRuleEntity()
    await waitFor(() => screen.getByText(REAL_RULE_SET.name))
    fireEvent.click(screen.getByText(REAL_RULE_SET.name))

    expect(await waitFor(() => screen.getByRole('button', { name: new RegExp(labelAr) }))).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'تعديل' })).toBeNull()
  })
})
