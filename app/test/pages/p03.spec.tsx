import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIFF_REASONS } from '@tajwal/contracts'
import type {
  PayrollRunDiffResponse,
  PayrollRunDiffRow,
  PayrollRunRow,
  PayrollRunsResponse,
} from '@tajwal/contracts'
import P03VersionDiff from '../../src/pages/payroll/P03VersionDiff'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P-3 «مقارنة الإصدارات» — the wired screen (`P03VersionDiff.tsx`).
 *
 * `spec.md` («5. Frontend wiring», the P-3 row — the brief's «§6.5»):
 *
 *   > **P-3**: version pair select → `/diff/{a}/{b}`; reason filter; per-employee expand
 *   > to lines; footer row counts.
 *
 * Route table (`spec.md` §4):
 *
 *   > `GET /payroll/runs/{a}/diff/{b}` → per person per line `{before, after, delta, reason}`
 *   > · `GET /payroll/runs?period=&cycle=` → runs
 *
 * PINS.
 *   · `PayrollRunDiffResponse {rows, total_row_count, totals{before,after,delta}}` —
 *     `packages/contracts/src/payroll/diff.ts:42-50`; `PayrollRunDiffRow` — `diff.ts:30-40`.
 *   · `DIFF_REASONS` is CLOSED: `rule_set_change` · `override` · `settlement_component` ·
 *     `reopened_day` · `transfer` · `input_change` — `enums.ts:290-298`, spec §2.17.
 *   · `reason_ref` names the evidence: an `override` row carries `override_id` —
 *     `diff.ts:22-27`.
 *   · `before`/`after`/`delta` are money STRINGS at the wire scale (INV-5,
 *     `rows.ts` moneyString) — the screen never re-prices; `fmtMoneyString` passes them
 *     through unchanged. The values below (`576.9230`, `600.0000`, `23.0770`) are the
 *     spec's own `576.9230` family (spec.md §2.5 / gate.md §2.3).
 *
 * The approved page (PD-6) today reads `PAYSLIPS` from `app/src/data` and reconstructs
 * three fake versions locally (`buildLineDiffs`). No request leaves the browser; every
 * assertion below fails on that state.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P3 = screenDef('P-3')

// ── the fixture ─────────────────────────────────────────────────────────────

const RUN_A = '01RUN00000000000000AUDIT1' // v1 audit
const RUN_B = '01RUN00000000000000POSTA1' // v2 post_audit
const RUN_C = '01RUN00000000000000PAYMNT' // v3 payment
const PERSON_1 = '01PERSON0000000000P03PERS1'
const PERSON_2 = '01PERSON0000000000P03PERS2'
const CONTRACT_1 = '01CONTRACT00000000P03CNT01'
const OVERRIDE_ID = '01OVERRIDE0000000P03OVR01'
const ATTENDANCE_ID = '01ATTENDANCE0000P03REOPEN'
const LEDGER = '2026-08-01T06:00:00+03:00'

function runRow(id: string, versionKind: PayrollRunRow['version_kind'], sequence: number): PayrollRunRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    accounting_period_id: '01PERIOD000000000P03202608',
    pay_cycle_id: null,
    version_kind: versionKind,
    sequence,
    status: 'completed',
    halt_reasons: [],
    progress_done: 20,
    progress_total: 20,
    resumed_from_run_id: null,
    job_id: null,
    rule_snapshot_id: '01RULESNAPSHOT0000P03VER01',
    rule_set_version: sequence,
    input_snapshot_id: null,
    allowance_stale_at: null,
    frozen: versionKind === 'payment',
    computed_at: LEDGER,
    computed_by: '01USER000000000000P03USER1',
    started_at: LEDGER,
    finished_at: LEDGER,
  }
}

const RUNS: PayrollRunsResponse = {
  rows: [runRow(RUN_C, 'payment', 3), runRow(RUN_B, 'post_audit', 2), runRow(RUN_A, 'audit', 1)],
  total_row_count: 3,
  totals: {},
}

function diffRow(
  over: Partial<PayrollRunDiffRow> & Pick<PayrollRunDiffRow, 'person_id' | 'line_type' | 'reason'>,
): PayrollRunDiffRow {
  return {
    employment_contract_id: CONTRACT_1,
    before: '576.9230',
    after: '600.0000',
    delta: '23.0770',
    reason_ref: {},
    ...over,
  }
}

/** One row per `DIFF_REASONS` member, so the filter can be proved to be the closed set. */
const DIFF: PayrollRunDiffResponse = {
  rows: [
    diffRow({ person_id: PERSON_1, line_type: 'basic', reason: 'rule_set_change', reason_ref: { rule_ids: ['01RULE000000000P03RULE1'] } }),
    diffRow({ person_id: PERSON_1, line_type: 'allowance_general', reason: 'override', delta: '-40.0000', after: '120.0000', before: '160.0000', reason_ref: { override_id: OVERRIDE_ID } }),
    diffRow({ person_id: PERSON_1, line_type: 'settlement_component', reason: 'settlement_component', reason_ref: {} }),
    diffRow({ person_id: PERSON_2, line_type: 'overtime', reason: 'reopened_day', delta: '12.5000', reason_ref: { attendance_record_ids: [ATTENDANCE_ID] } }),
    diffRow({ person_id: PERSON_2, line_type: 'transfer_in', reason: 'transfer', delta: '24.0000', reason_ref: { transfer_id: '01TRANSFER000000P03TRN01' } }),
    diffRow({ person_id: PERSON_2, line_type: 'income_tax', reason: 'input_change', delta: '3.5000', reason_ref: {} }),
  ],
  total_row_count: 6,
  totals: { before: '3552.5380', after: '3600.0000', delta: '47.4620' },
}

// ── the fetch stub (PD-164) ─────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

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
          message_en: `p03.spec.tsx has no route for ${method} ${url}`,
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

function serveP3(runs: PayrollRunsResponse = RUNS) {
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, { body: runs })
  serve('GET', /^\/api\/payroll\/runs\/[^/]+\/diff\/[^/]+$/, { body: DIFF })
}

function diffCalls() {
  return calls.filter((call) => call.method === 'GET' && /\/diff\//.test(call.url))
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P3.path]}>
        <P03VersionDiff screen={P3} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * The diff table: the one whose header names «السبب» (the rollup table's columns are
 * الموظف/بنود متغيّرة/الأسباب/الفرق — «الأسباب» is plural and lives in a header cell of
 * its own, but «السبب» is the singular reason COLUMN the line diff carries).
 */
function diffRows(): HTMLElement[] {
  const table = [...document.querySelectorAll('table')].find((t) =>
    /(^|\s)السبب(\s|$)/.test(t.querySelector('thead')?.textContent ?? ''),
  )
  if (!table) throw new Error('no diff <table> with a «السبب» column is on screen')
  return [...table.querySelectorAll('tbody tr')] as HTMLElement[]
}

/**
 * Best-effort prelude: on today's page no request leaves the browser, so each `it()`
 * below must fail on ITS OWN assertion (the pair, the reason filter, the override id).
 */
async function awaitDiff() {
  try {
    await waitFor(() => expect(diffCalls().length).toBeGreaterThan(0), { timeout: 1200 })
  } catch {
    // The case's own assertion is the red.
  }
}

// ── the pair pickers and the diff read (spec §5 P-3) ────────────────────────

it('labels a selected stale run as historical and links to recompute before relying on current figures', async () => {
  const runs: PayrollRunsResponse = {
    ...RUNS,
    rows: RUNS.rows.map((run) => run.id === RUN_B ? { ...run, allowance_stale_at: LEDGER } : run),
  }
  serveP3(runs)
  mount()
  const notice = await waitFor(() => screen.getByTestId('p3-allowance-stale'))
  expect(notice.textContent).toContain('هذه مقارنة تاريخية')
  expect(notice.textContent).not.toContain('P-2')
  expect(notice.querySelector('a')?.getAttribute('href')).toBe('/payroll/run')
})

describe('P-3 compares two served runs through /diff/{a}/{b}', () => {
  it('fetches the runs and offers two pickers fed by them', async () => {
    serveP3()
    mount()

    await waitFor(
      () =>
        expect(
          calls.some((call) => call.method === 'GET' && /^\/api\/payroll\/runs(\?|$)/.test(call.url)),
          'P-3 never read GET /api/payroll/runs — the pickers are the prototype PAIRS',
        ).toBe(true),
      { timeout: 3000 },
    )

    const ids = new Set([RUN_A, RUN_B, RUN_C])
    const runSelects = [...document.querySelectorAll('select')].filter((select) =>
      [...select.options].some((option) => ids.has(option.value)),
    )
    expect(
      runSelects.length,
      'the version pair is not two run pickers fed by the server',
    ).toBeGreaterThanOrEqual(2)
  })

  it('requests /api/payroll/runs/{a}/diff/{b} between two served run ids', async () => {
    serveP3()
    mount()
    await awaitDiff()

    await waitFor(() =>
      expect(
        diffCalls().length,
        'P-3 sent nothing to GET /api/payroll/runs/{a}/diff/{b} — the comparison is still `buildLineDiffs` over PAYSLIPS',
      ).toBeGreaterThan(0),
    )
    const url = new URL(diffCalls()[0].url, 'http://p3.test')
    const match = /^\/api\/payroll\/runs\/([^/]+)\/diff\/([^/]+)$/.exec(url.pathname)
    expect(match, `the diff was requested at an unexpected path: ${url.pathname}`).toBeTruthy()
    const [, a, b] = match!
    expect([RUN_A, RUN_B, RUN_C], 'the diff names a run the picker never offered').toContain(a)
    expect([RUN_A, RUN_B, RUN_C], 'the diff names a run the picker never offered').toContain(b)
    expect(a, 'the diff compares a run with itself').not.toBe(b)
  })
})

// ── the rows render the wire strings (INV-5) ────────────────────────────────

describe('P-3 renders before / after / delta exactly as the wire sent them', () => {
  it('draws 576.9230 / 600.0000 / 23.0770 as the served strings, and the row count', async () => {
    serveP3()
    mount()
    await awaitDiff()

    await waitFor(() =>
      expect(
        screen.getAllByText('576.9230').length,
        'the served `before` string is not on screen — the amounts are being re-derived',
      ).toBeGreaterThan(0),
    )
    expect(screen.getAllByText('600.0000').length).toBeGreaterThan(0)
    expect(screen.getAllByText('23.0770').length).toBeGreaterThan(0)

    // Every one of them through the numeric UI (DS-11 / DS-51).
    for (const value of ['576.9230', '600.0000', '23.0770']) {
      expect(
        screen
          .getAllByText(value)
          .every((element) => element.closest('.num') !== null),
        `${value} is rendered outside the .num numeric UI`,
      ).toBe(true)
    }

    // INV-9: the footer declares the server's `total_row_count`.
    await waitFor(() =>
      expect(
        document.body.textContent,
        'the diff footer does not state the server\'s total_row_count',
      ).toMatch(/الإجمالي عن\s*6/),
    )
  })
})

// ── the reason filter is the closed DIFF_REASONS set (spec §2.17) ───────────

describe('P-3 filters by the closed DIFF_REASONS vocabulary', () => {
  it('offers one option per DIFF_REASONS member and filters the rows to the chosen reason', async () => {
    serveP3()
    mount()
    await awaitDiff()

    const filter = await waitFor(
      () => {
        const found = [...document.querySelectorAll('select')].find((select) =>
          [...select.options].some((option) => option.value === 'override'),
        )
        if (!found) {
          throw new Error(
            'no reason filter offers the contract\'s DIFF_REASONS values — P-3 still filters on the prototype REASONS',
          )
        }
        return found as HTMLSelectElement
      },
      { timeout: 3000 },
    )
    for (const reason of DIFF_REASONS) {
      expect(
        [...filter.options].some((option) => option.value === reason),
        `the reason filter is missing the closed value «${reason}»`,
      ).toBe(true)
    }

    const before = diffRows().length
    fireEvent.change(filter, { target: { value: 'override' } })

    await waitFor(() =>
      expect(
        diffRows().length,
        'filtering by «override» did not narrow the diff to the single override row',
      ).toBe(1),
    )
    expect(diffRows().length).toBeLessThan(before)
  })
})

// ── the override row names its evidence (spec §2.17, diff.ts:22-27) ─────────

describe('P-3 shows an override row\'s reason_ref.override_id', () => {
  it('renders a human technical reference for the override row', async () => {
    serveP3()
    mount()
    await awaitDiff()

    await waitFor(() =>
      expect(screen.getAllByText('مرجع فني — تجاوز').length, 'the override row has no human technical reference').toBeGreaterThan(0),
    )
    expect(screen.queryByText(OVERRIDE_ID)).toBeNull()
  })
})
