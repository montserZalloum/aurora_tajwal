import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  QUEUE_KINDS as QUEUE_KINDS_CONTRACT,
  RESOLUTION_REF_FIELD,
  isPhase3QueueKind,
} from '@tajwal/contracts'
import type {
  ReviewQueueItemDetail,
  ReviewQueueItemRow,
  ReviewQueueKindRailEntry,
  ReviewQueueListResponse,
  ResolutionKind,
} from '@tajwal/contracts'
import T07ReviewQueues from '../../src/pages/attendance/T07ReviewQueues'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * Phase-4, `app/test/pages/t07-classification-kinds.spec.tsx` (P4-T11's red spec):
 * the two classification kinds render their own payloads in T-7.
 *
 *   > `MidnightPhChoice` (two columns — `overtime_first` / `basic_first` — with the five
 *   > buckets, the weighted-hours delta, the JOD delta when present, the default marked, a
 *   > reason code select and *decide*); `UnauthorisedOvertime` (hours, the cover searched,
 *   > `not_required`/gate-off note when applicable, link to A-17). Locked periods render DS-59.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** P4-T11's renderers do not exist yet, so the classification
 *   payload does not render. The file does NOT import the not-yet-existing `queue-payloads/*`
 *   module (ORCHESTRATION §2.5 A: never a missing module); it drives the WIRED screen and
 *   asserts the renderer contract below.
 * - **Reaches the writer.** The stub serves the contracts; the payload text is produced by the
 *   page from the item's `evidence`/`candidates`.
 * - **Golden not from the SUT.** The five bucket values are the PRD §5.4.3 crossing (A = 14 h,
 *   R = 12 h, 6 h in the PH → 8/0/0/6 vs 6/2/0/6), inlined from
 *   `api/test/fixtures/p4/ph-crossing-night.json`; the weighted delta is the fixture's own.
 * - **Negative control is reachable.** The two candidates DIFFER (8/0/0/6 vs 6/2/0/6), so a
 *   renderer drawing one column twice cannot pass both.
 * - **Renderer contract.** P4-T11 provides these testids: `midnight-ph-choice`,
 *   `midnight-ph-candidate-<key>`, `midnight-ph-weighted-delta`, `midnight-ph-default`,
 *   `midnight-ph-reason`, `midnight-ph-decide`, `midnight-ph-locked`; `unauthorised-overtime`,
 *   `unauthorised-overtime-a17-link`. The testids are the structural seam; the numbers below are
 *   the behaviour.
 * - **Pins sourced.** gate.md §2 (T-7 row), spec §5, DS-59, PD-349 (reverse delta 0).
 * - **msw absent** on purpose — the house convention is an in-file `vi.stubGlobal('fetch')`.
 */

const TESTID = {
  choice: 'midnight-ph-choice',
  candidate: (key: string) => `midnight-ph-candidate-${key}`,
  weightedDelta: 'midnight-ph-weighted-delta',
  defaultMarker: 'midnight-ph-default',
  reason: 'midnight-ph-reason',
  decide: 'midnight-ph-decide',
  locked: 'midnight-ph-locked',
  unauthorised: 'unauthorised-overtime',
  unauthorisedA17: 'unauthorised-overtime-a17-link',
} as const

const MIDNIGHT_ID = 'RQ-MIDNIGHT-1'
const LOCKED_ID = 'RQ-MIDNIGHT-LOCKED'
const UNAUTHORISED_ID = 'RQ-UNAUTH-1'
const REASON_CODE_ID = 'RC-MPHDEC'

/** PRD §5.4.3 forward crossing: A = 14 h, R = 12 h, 6 h inside the PH. */
const FORWARD = {
  first_pass: { actualSeconds: 14 * 3600, buckets: { basic: 12 * 3600, overtime: 2 * 3600, restDay: 0, holiday: 0, phAllowance: 0 } },
  computed_overtime_first: { basic: 8 * 3600, overtime: 0, restDay: 0, holiday: 6 * 3600, phAllowance: 0 },
  computed_basic_first: { basic: 6 * 3600, overtime: 2 * 3600, restDay: 0, holiday: 6 * 3600, phAllowance: 0 },
  weighted_hours_delta: { overtime_first: '1.5000', basic_first: '-1.5000' },
  default_source: 'overtime_first',
} as const

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T7 = screenDef('T-7')

function queueRow(
  overrides: Partial<ReviewQueueItemRow> & Pick<ReviewQueueItemRow, 'id' | 'kind' | 'overdue' | 'due_at'>,
): ReviewQueueItemRow {
  return {
    legal_entity_id: 'TAJWAL',
    severity: 'high',
    subject_ref: { attendance_record_id: `ATR-${overrides.id}` },
    subject_key: `KEY-${overrides.id}`,
    evidence: {},
    candidates: null,
    site_id: 'JPMC',
    site_name_ar: 'منجم الفوسفات',
    department_id: 'DEPT-0',
    department_name_ar: 'الإنتاج',
    person_id: 'PERSON-1021',
    person_name_ar: 'أحمد الرياحي',
    job_no: '1021',
    import_batch_id: null,
    detected_at: '2026-05-25T06:10:00+03:00',
    aged_since: '2026-05-25T06:10:00+03:00',
    age: { seconds: 90000 },
    escalates_to_role_id: 'ROLE-ENG',
    escalates_to_role_name_ar: 'مهندس القسم',
    escalated_at: null,
    blocks_close: false,
    queue_sla_rule_id: 'RULE-QSLA-1',
    status: 'open',
    assigned_to: null,
    assigned_to_name_ar: null,
    assigned_at: null,
    deferred_until: null,
    defer_reason_code_id: null,
    resolution_kind: null,
    resolution_ref: null,
    resolution_note: null,
    resolved_by: null,
    resolved_by_name_ar: null,
    resolved_at: null,
    reason_code_id: null,
    created_at: '2026-05-25T06:10:00+03:00',
    updated_at: '2026-05-25T06:10:00+03:00',
    ...overrides,
  } as ReviewQueueItemRow
}

function midnightRow(id: string, locked: boolean): ReviewQueueItemRow {
  return queueRow({
    id,
    kind: 'midnight_ph_choice',
    overdue: false,
    due_at: '2026-06-01T06:10:00+03:00',
    subject_ref: { attendance_record_id: `ATR-${id}` },
    evidence: { ...FORWARD, locked },
    candidates: [
      { key: 'overtime_first', label_ar: 'الأولوية للعمل الإضافي', hours: { seconds: 14 * 3600 }, amount: null },
      { key: 'basic_first', label_ar: 'الأولوية للأساسي', hours: { seconds: 14 * 3600 }, amount: null },
    ],
  })
}

function fixtureRows(): ReviewQueueItemRow[] {
  return [
    midnightRow(MIDNIGHT_ID, false),
    midnightRow(LOCKED_ID, true),
    queueRow({
      id: UNAUTHORISED_ID,
      kind: 'unauthorised_overtime',
      overdue: false,
      due_at: '2026-06-01T06:10:00+03:00',
      subject_ref: { employment_contract_id: 'EMPC-1', entry_date: '2026-05-14' },
      evidence: {
        overtime_seconds: 2 * 3600,
        unauthorised_seconds: 2 * 3600,
        policy: 'required',
        authorisation_id: null,
        cover_searched: 'department_period',
      },
      blocks_close: true,
    }),
  ]
}

let rows: ReviewQueueItemRow[] = []
let decideCalls: Array<{ url: string; body: Record<string, unknown> }> = []

function railEntry(kind: (typeof QUEUE_KINDS_CONTRACT)[number]): ReviewQueueKindRailEntry {
  return {
    kind,
    open_count: rows.filter((r) => r.kind === kind).length,
    overdue_count: 0,
    due_after_hours: 24,
    escalates_to_role_id: 'ROLE-ENG',
    escalates_to_role_name_ar: 'مهندس القسم',
    blocks_close: kind === 'unauthorised_overtime' || kind === 'negative_rest_gap',
    queue_sla_rule_id: 'RULE-QSLA-1',
    detector_shipped:
      isPhase3QueueKind(kind) || kind === 'midnight_ph_choice' || kind === 'unauthorised_overtime',
  }
}

function listResponse(url: string): ReviewQueueListResponse {
  const kind = new URL(url, 'http://localhost').searchParams.get('kind')
  const unresolved = rows.filter((r) => r.status !== 'resolved')
  const served = kind ? unresolved.filter((r) => r.kind === kind) : unresolved
  return {
    rows: served,
    total_row_count: served.length,
    totals: { open: unresolved.length, overdue: 0, deferred: 0, escalated: 0, blocks_close: 1, unassigned: unresolved.length },
    kinds: QUEUE_KINDS_CONTRACT.map(railEntry),
  }
}

function detailResponse(id: string): ReviewQueueItemDetail | undefined {
  const row = rows.find((r) => r.id === id)
  if (!row) return undefined
  const admissible: readonly ResolutionKind[] =
    row.kind === 'midnight_ph_choice'
      ? ['candidate_chosen']
      : ['authorisation_attached', 'accepted_unauthorised']
  return { ...row, admissible_resolutions: admissible, resolution_ref_field: RESOLUTION_REF_FIELD }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

beforeEach(() => {
  rows = fixtureRows()
  decideCalls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const method = (init.method ?? 'GET').toUpperCase()
      if (method === 'GET' && /^\/api\/review-queue(\?|$)/.test(url)) {
        return Promise.resolve(jsonResponse(listResponse(url)))
      }
      const detail = /^\/api\/review-queue\/([^/?]+)$/.exec(url)
      if (method === 'GET' && detail) {
        const body = detailResponse(detail[1])
        return Promise.resolve(body ? jsonResponse(body) : jsonResponse({ code: 'NotFound' }, 404))
      }
      // The decide route P4-T10 registers — captured so the decide test can assert the body.
      const decide = /^\/api\/classification\/midnight-ph\/([^/]+)\/decide$/.exec(url)
      if (method === 'POST' && decide) {
        decideCalls.push({ url, body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown> })
        return Promise.resolve(jsonResponse({ decision: { id: 'MPD-1' }, day_classification: {} }))
      }
      if (method === 'GET' && /^\/api\/(users|sites|reason-codes)(\?|$)/.test(url)) {
        const reasonRows =
          method === 'GET' && /^\/api\/reason-codes/.test(url)
            ? [{ id: REASON_CODE_ID, domain: 'attendance', code: 'MPHDEC', name_ar: 'سبب القرار', name_en: null, requires_note: false, requires_approval: false, created_at: '2026-01-04T07:00:00.000Z', retired_at: null }]
            : []
        return Promise.resolve(jsonResponse({ rows: reasonRows, total_row_count: reasonRows.length, totals: {} }))
      }
      return Promise.resolve(jsonResponse({ code: 'NoRouteInSpec', message_en: `${method} ${url}` }, 501))
    }),
  )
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
      <MemoryRouter initialEntries={[T7.path]}>
        <T07ReviewQueues screen={T7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function selectKind(label: string): Promise<void> {
  await waitFor(() => {
    const button = screen
      .getAllByRole('button')
      .find((candidate) => candidate.textContent?.includes(label)) as HTMLButtonElement | undefined
    if (!button) throw new Error(`no rail button for «${label}»`)
    if (button.disabled) throw new Error(`the rail entry «${label}» is still disabled`)
    fireEvent.click(button)
    const table = document.querySelectorAll('table')[0]
    const row = table?.querySelector('tbody tr')
    if (!row) throw new Error(`no list row for «${label}» yet`)
  })
}

/** Clicks a list row by its position in the kind-filtered list (the stub preserves order). */
async function selectRow(index: number): Promise<void> {
  await waitFor(() => {
    const listRows = Array.from(
      document.querySelectorAll('table')[0]?.querySelectorAll('tbody tr') ?? [],
    )
    const row = listRows[index]
    if (!row) throw new Error(`no list row at index ${index}`)
    fireEvent.click(row as HTMLElement)
  })
}

describe('P4 · T-7 renders the classification queue kinds', () => {
  it('renders both candidate columns with their five buckets and the weighted delta', async () => {
    mount()
    await selectKind('اختيار منتصف الليل / العطلة')
    await selectRow(0)

    // RED HERE: P4-T11's renderers do not exist, so none of this is in the tree.
    const choice = screen.getByTestId(TESTID.choice)
    const overtimeFirst = within(choice).getByTestId(TESTID.candidate('overtime_first'))
    const basicFirst = within(choice).getByTestId(TESTID.candidate('basic_first'))

    // The five buckets, in hours: 8/0/0/6 vs 6/2/0/6.
    for (const value of ['8', '0', '6']) expect(overtimeFirst.textContent).toContain(value)
    for (const value of ['6', '2', '0']) expect(basicFirst.textContent).toContain(value)

    // The weighted-hours delta and the default marker.
    expect(within(choice).getByTestId(TESTID.weightedDelta).textContent).toMatch(/1\.5/)
    expect(within(choice).getByTestId(TESTID.defaultMarker).textContent).toMatch(/overtime_first/)
  })

  it('posts a reason-bearing decide when the reviewer picks a candidate and decides', async () => {
    mount()
    await selectKind('اختيار منتصف الليل / العطلة')
    await selectRow(0)

    const choice = screen.getByTestId(TESTID.choice)
    fireEvent.click(within(choice).getByTestId(TESTID.candidate('basic_first')))
    const reason = within(choice).getByTestId(TESTID.reason) as HTMLSelectElement
    await waitFor(() => {
      if (!Array.from(reason.options).some((option) => option.value === REASON_CODE_ID)) {
        throw new Error('the reason select has not loaded its catalogue')
      }
    })
    fireEvent.change(reason, { target: { value: REASON_CODE_ID } })
    fireEvent.click(within(choice).getByTestId(TESTID.decide))

    await waitFor(() => {
      if (decideCalls.length === 0) throw new Error('no decide request was sent')
    })
    expect(decideCalls[0]?.body).toMatchObject({
      chosen_source: 'basic_first',
      reason_code_id: REASON_CODE_ID,
    })
  })

  it('renders a locked period as disabled with a «مقفل» treatment (DS-59)', async () => {
    mount()
    await selectKind('اختيار منتصف الليل / العطلة')
    await selectRow(1)

    const choice = screen.getByTestId(TESTID.choice)
    expect(within(choice).getByTestId(TESTID.locked)).toBeTruthy()
    expect((within(choice).getByTestId(TESTID.decide) as HTMLButtonElement).disabled).toBe(true)
  })

  it('renders the unauthorised_overtime item with its hours, cover and A-17 link', async () => {
    mount()
    await selectKind('عمل إضافي غير مفوَّض')
    await selectRow(0)

    const item = screen.getByTestId(TESTID.unauthorised)
    expect(item.textContent, 'the unauthorised hours').toMatch(/2/)
    expect(item.textContent, 'the policy/cover note').toMatch(/required|مطلوب|التفويض/)
    expect(screen.getByTestId(TESTID.unauthorisedA17)).toBeTruthy()
  })
})
