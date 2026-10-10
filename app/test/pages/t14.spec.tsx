import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DepartmentRow,
  PersonListRow,
  RosterVsActualDay,
  RosterVsActualResponse,
  RosterVsActualRow,
  SiteRow,
} from '@tajwal/contracts'
import T14RosterVsActual from '../../src/pages/attendance/T14RosterVsActual'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-14 «الروستر مقابل الفعلي» — roster vs actual at two levels
 * (`T14RosterVsActual.tsx`, created WIRED by **P3-T17**, the same task that lands
 * the `screens.ts` row this file's `screenDef('T-14')` proves exists).
 *
 * ## PD-144 (`DECISIONS.md:337`) — why this spec could not be written earlier
 *
 * T03b was asked for a compiling red spec against a screen that did not exist: every
 * landed page spec imports its component directly, and importing a not-yet-created
 * `T14RosterVsActual.tsx` breaks `pnpm typecheck`, which is part of the gate — «there
 * is no way to write a compiling red spec». PD-144 therefore recorded this file
 * against P3-T17, which owns the component, the registry row and the T-7 title. It is
 * written here, against the real component, green by construction — and every
 * assertion below still carries its own negative control (PD-137 style: each check is
 * paired with the neighbour that must NOT show the same trait, so none of them can
 * pass against a screen that renders everything alike).
 *
 * ## What is asserted (and what is deliberately not)
 *
 * The endpoint `GET /api/attendance/roster-vs-actual` is P3-T30's and does not exist
 * in `api/` yet — this file stubs it, typed against `RosterVsActualResponse`
 * (`grid.ts:893-921`), exactly as `t13.spec.tsx` stubs `GET /api/attendance/mismatch`.
 * Nothing below asserts the server; everything asserts the SCREEN against the
 * contract: the exactly-one-of-`department`/`person` rule
 * (`rosterVsActualQuerySchema`'s superRefine, grid.ts:829-839), INV-7's empty
 * no-record cell, the flagged-deviation tint, the payload's own totals (INV-9), and
 * the page's ONE `dir="ltr"` day axis (PRD §6.0(3)).
 *
 * PD-164 / A.6: no msw, no shared support file — the fetch stub is built in-file.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T14 = screenDef('T-14')

// ── identity fixtures (synthetic, colliding with nothing in packages/seed-data) ──

const SITE_ID = 'T14S'
const DEPT_ID = '01DEPARTMENT000000T14STUB1'
const PERSON_ID = '01PERSON00000000T14STUB01'
const CONTRACT_A = '01ECONTRACT0000000T14ROWA1'
const CONTRACT_B = '01ECONTRACT0000000T14ROWB1'
const JOB_A = '70001'
const JOB_B = '70002'
const NAME_A = 'خالد الرواشدة'
const NAME_B = 'سالم العزايزة'
const PERIOD = '2026-08'

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: '01LEGALENTITY0000T14STUB1',
  client_id: '01CLIENT000000000T14STUB1',
  code: SITE_ID,
  name_ar: 'موقع الاختبار T14',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: null,
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const DEPARTMENT_ROW: DepartmentRow = {
  id: DEPT_ID,
  legal_entity_id: '01LEGALENTITY0000T14STUB1',
  site_id: SITE_ID,
  series_id: 'SERIES-T14-D',
  name_ar: 'قسم الاختبار T14',
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 2,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const PERSON_ROW: PersonListRow = {
  id: PERSON_ID,
  master_job_number: JOB_A,
  name_ar: NAME_A,
  status: 'active',
  sites: [SITE_ID],
  attendance_types: ['شهري'],
  tags: [],
  merged: false,
}

// ── the roster-vs-actual fixture, typed against the real contract ─────────────

const FRIDAYS = new Set([7, 14, 21, 28]) // آب 2026 — plausible rest days

function dateOf(day: number): string {
  return `${PERIOD}-${String(day).padStart(2, '0')}`
}

function daysFor(row: 'A' | 'B'): readonly RosterVsActualDay[] {
  return Array.from({ length: 31 }, (_, i) => {
    const day = i + 1
    if (FRIDAYS.has(day)) {
      return { day, date: dateOf(day), roster_hours: '0.0', actual_hours: null, deviation: null, kind: 'جمعة' as const, deviation_flagged: false }
    }
    if (row === 'A' && day === 2) {
      // The one flagged deviation in the fixture: roster said 8.0, 6.5 was recorded.
      return { day, date: dateOf(day), roster_hours: '8.0', actual_hours: '6.5', deviation: { seconds: -5400 }, kind: 'عمل' as const, deviation_flagged: true }
    }
    if (row === 'B' && day === 4) {
      // A POSITIVE deviation, under the band: the deviation row must print «+1.0» through
      // Hours.fromSeconds — never the raw «3600» and never a float walk («1» or «1.00»).
      return { day, date: dateOf(day), roster_hours: '8.0', actual_hours: '9.0', deviation: { seconds: 3600 }, kind: 'عمل' as const, deviation_flagged: false }
    }
    if (row === 'A' && day === 3) {
      // INV-7: the roster said zero (a rest day) and NOTHING was recorded — null, not "0.0".
      return { day, date: dateOf(day), roster_hours: '0.0', actual_hours: null, deviation: null, kind: 'راحة' as const, deviation_flagged: false }
    }
    return { day, date: dateOf(day), roster_hours: '8.0', actual_hours: '8.0', deviation: { seconds: 0 }, kind: 'عمل' as const, deviation_flagged: false }
  })
}

const ROW_A: RosterVsActualRow = {
  employment_contract_id: CONTRACT_A,
  person_id: PERSON_ID,
  job_no: JOB_A,
  name_ar: NAME_A,
  site_id: SITE_ID,
  department_id: DEPT_ID,
  department_name_ar: DEPARTMENT_ROW.name_ar,
  attendance_type: 'شهري',
  pattern_code: 'T14-MONTHLY',
  days: daysFor('A'),
  totals: { roster_hours: '208.0', actual_hours: '206.5', deviation: { seconds: -5400 }, flagged_days: 1 },
}

const ROW_B: RosterVsActualRow = {
  employment_contract_id: CONTRACT_B,
  person_id: '01PERSON00000000T14STUB02',
  job_no: JOB_B,
  name_ar: NAME_B,
  site_id: SITE_ID,
  department_id: DEPT_ID,
  department_name_ar: DEPARTMENT_ROW.name_ar,
  attendance_type: 'شهري',
  pattern_code: 'T14-MONTHLY',
  days: daysFor('B'),
  totals: { roster_hours: '208.0', actual_hours: '208.0', deviation: { seconds: 0 }, flagged_days: 0 },
}

/** The naive sum of the rows' own flagged_days (1 + 0) — what the KPI must NOT show. */
const NAIVE_FLAGGED_SUM = 1

/** The naive re-sum of the two rows' totals.roster_hours (208.0 + 208.0) — what the KPI must NOT show. */
const NAIVE_ROSTER_SUM = '416.0'
/** The naive per-day re-sum of the two rows' day-2 roster cells (8.0 + 8.0) — what the footer must NOT show. */
const NAIVE_DAY2_ROSTER_SUM = '16.0'

const COLUMN_TOTALS: RosterVsActualResponse['column_totals'] = Array.from({ length: 31 }, (_, i) => {
  const day = i + 1
  if (FRIDAYS.has(day)) {
    return { day, date: dateOf(day), roster_hours: '0.0', actual_hours: '0.0', deviation: { seconds: 0 }, headcount: 0 }
  }
  if (day === 2) {
    // DELIBERATELY «17.5», not the rows' 8.0 + 8.0: a footer that re-adds the day's cells shows
    // 16.0 here; only the payload's own column_totals shows the 17.5 this fixture put on the wire (INV-9).
    return { day, date: dateOf(day), roster_hours: '17.5', actual_hours: '14.5', deviation: { seconds: -5400 }, headcount: 2 }
  }
  if (day === 3) {
    return { day, date: dateOf(day), roster_hours: '8.0', actual_hours: '8.0', deviation: { seconds: 0 }, headcount: 1 }
  }
  return { day, date: dateOf(day), roster_hours: '16.0', actual_hours: '16.0', deviation: { seconds: 0 }, headcount: 2 }
})

function responseFor(rows: readonly RosterVsActualRow[], level: 'department' | 'person'): RosterVsActualResponse {
  return {
    level,
    department_id: level === 'department' ? DEPT_ID : null,
    person_id: level === 'person' ? PERSON_ID : null,
    period: PERIOD,
    days_in_month: 31,
    tolerance: { seconds: 1800 },
    rows,
    total_row_count: 2,
    totals: {
      // DELIBERATELY «500.0» / «497.5», not the rows' 208.0 + 208.0: the hours KPIs must read the
      // payload, and a client re-sum of the rows is exactly what INV-5/INV-9 forbid.
      roster_hours: '500.0',
      actual_hours: '497.5',
      deviation: { seconds: -5400 },
      // DELIBERATELY 3, never the naive sum of the rows' flagged_days (1): a screen that
      // re-sums the rows it was given shows 1 here, and only reading the payload's own
      // `totals.flagged_days` (INV-9) shows the 3 this fixture put on the wire.
      flagged_days: 3,
    },
    column_totals: COLUMN_TOTALS,
    trace_id: '01TRACE00000000000RVA001',
  }
}

// ── the fetch stub (PD-164 / A.6 — no msw, built in-file) ────────────────────

type Recorded = { method: string; path: string; query: URLSearchParams }

let calls: Recorded[] = []

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to the seeded August so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
      }
      calls.push(recorded)

      if (recorded.method === 'GET' && recorded.path === '/api/sites') {
        return Promise.resolve(json({ rows: [SITE_ROW], total_row_count: 1, totals: {} }))
      }
      if (recorded.method === 'GET' && recorded.path === `/api/sites/${SITE_ID}/departments`) {
        return Promise.resolve(json({ rows: [DEPARTMENT_ROW], total_row_count: 1, totals: {} }))
      }
      if (recorded.method === 'GET' && recorded.path === '/api/persons') {
        return Promise.resolve(json({ rows: [PERSON_ROW], total_row_count: 1, totals: {} }))
      }
      if (recorded.method === 'GET' && recorded.path === '/api/attendance/roster-vs-actual') {
        // A fresh Response per call, never a shared one — a body stream can be consumed once.
        // «الانحرافات فقط» narrows the ROWS to the flagged contract; `totals` and
        // `total_row_count` are the full scope's and MUST NOT narrow with it (INV-9).
        const person = recorded.query.get('person')
        if (recorded.query.get('deviations_only') === 'true') {
          return Promise.resolve(json(responseFor([ROW_A], person ? 'person' : 'department')))
        }
        return Promise.resolve(json(responseFor([ROW_A, ROW_B], person ? 'person' : 'department')))
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `t14.spec.tsx has no route for ${recorded.method} ${url.pathname}${url.search}`,
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T14.path]}>
        <T14RosterVsActual screen={T14} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, path: string) {
  return calls.filter((c) => c.method === method && c.path === path)
}

/** Every element whose `title` matches — the day cells are found by their «يوم N» titles. */
function cellsByTitle(re: RegExp): HTMLElement[] {
  return Array.from(document.querySelectorAll('[title]')).filter(
    (el): el is HTMLElement => el instanceof HTMLElement && re.test(el.title),
  )
}

/** The select under the «الموقع» / «القسم» / «الموظف» toolbar chips, in DOM order. */
function comboboxAt(index: number): HTMLElement {
  // The «الشهر» chip's MonthPicker is a combobox too; it is not one of the three.
  const found = screen.getAllByRole('combobox').filter((el) => !el.closest('[data-month-picker]'))[index]
  if (!found) throw new Error(`no combobox at index ${index}`)
  return found
}

async function pickDepartment() {
  // PD-286 — the option arrives from the (stubbed) server, so it must be awaited
  // before the change event; a controlled <select> resets to '' otherwise.
  await waitFor(() => expect(comboboxAt(0).querySelectorAll('option').length).toBeGreaterThan(1))
  fireEvent.change(comboboxAt(0), { target: { value: SITE_ID } })
  await waitFor(() => expect(comboboxAt(1).querySelectorAll('option').length).toBeGreaterThan(1))
  fireEvent.change(comboboxAt(1), { target: { value: DEPT_ID } })
  await waitFor(() => expect(callsTo('GET', '/api/attendance/roster-vs-actual').length).toBeGreaterThan(0))
  // …and the response has actually rendered — the request being recorded is not the grid being on screen.
  await waitFor(() => expect(document.querySelector('[dir="ltr"]')).toBeTruthy())
}

// ═══════════════════════════════════════════════════════════════════════════
// (a) rosterVsActualQuerySchema's superRefine — exactly one of department / person
// ═══════════════════════════════════════════════════════════════════════════

describe('(a) exactly one of department / person is ever sent (grid.ts:829-839)', () => {
  it('sends department=… with NO person key at the department level, then person=… with NO department key at the employee level', async () => {
    mount()
    await pickDepartment()

    const [deptCall] = callsTo('GET', '/api/attendance/roster-vs-actual')
    expect(deptCall?.query.get('department')).toBe(DEPT_ID)
    expect(deptCall?.query.get('period')).toBe(PERIOD)
    expect(deptCall?.query.has('person'), 'the department-level request must not carry a person key').toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'مستوى الموظف' }))
    await waitFor(() => expect(comboboxAt(0).querySelectorAll('option').length).toBeGreaterThan(1))
    fireEvent.change(comboboxAt(0), { target: { value: PERSON_ID } })

    await waitFor(() => expect(callsTo('GET', '/api/attendance/roster-vs-actual').length).toBeGreaterThanOrEqual(2))
    const personCall = callsTo('GET', '/api/attendance/roster-vs-actual').at(-1)
    expect(personCall?.query.get('person')).toBe(PERSON_ID)
    expect(personCall?.query.has('department'), 'the employee-level request must not carry a department key').toBe(false)
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (b) no request before a scope is chosen
// ═══════════════════════════════════════════════════════════════════════════

describe('(b) no roster-vs-actual request leaves before a department or person is chosen', () => {
  it('stays silent even after the sites catalogue has landed', async () => {
    mount()
    await waitFor(() => expect(callsTo('GET', '/api/sites').length).toBeGreaterThan(0))
    expect(
      callsTo('GET', '/api/attendance/roster-vs-actual').length,
      'a request was sent with neither department nor person — the superRefine would refuse it',
    ).toBe(0)
    // The people catalogue belongs to the employee level only — nothing asks for it here.
    expect(callsTo('GET', '/api/persons').length, 'department mode requested GET /api/persons').toBe(0)
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (c) one contract block, two facing rows; INV-7's empty no-record cell
// ═══════════════════════════════════════════════════════════════════════════

describe('(c) ROW_A is ONE contract block with facing «الروستر»/«الفعلي» rows (INV-7)', () => {
  it('renders the day-2 pair (8.0 roster vs 6.5 actual) and the day-3 pair (0.0 roster vs EMPTY actual)', async () => {
    mount()
    await pickDepartment()

    // Exactly one block for the contract: its job_no renders exactly once on the page…
    expect(screen.getAllByText(JOB_A).length, 'the contract block must render exactly once').toBe(1)
    // …and it holds BOTH facing lines, one each.
    expect(cellsByTitle(new RegExp(`^يوم 1 — الروستر — ${NAME_A}`)).length).toBe(1)
    expect(cellsByTitle(new RegExp(`^يوم 1 — الفعلي — ${NAME_A}`)).length).toBe(1)

    const [roster2] = cellsByTitle(new RegExp(`^يوم 2 — الروستر — ${NAME_A}`))
    const [actual2] = cellsByTitle(new RegExp(`^يوم 2 — الفعلي — ${NAME_A}`))
    expect(roster2?.textContent).toBe('8.0')
    expect(actual2?.textContent).toBe('6.5')

    const [roster3] = cellsByTitle(new RegExp(`^يوم 3 — الروستر — ${NAME_A}`))
    const [actual3] = cellsByTitle(new RegExp(`^يوم 3 — الفعلي — ${NAME_A}`))
    // INV-7 — the two MUST differ: the roster said "0.0"; nothing was recorded, so the
    // actual cell is EMPTY (never «0.0», never «—»).
    expect(roster3?.textContent).toBe('0.0')
    expect(actual3?.textContent).toBe('')
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (d) the flagged deviation cell looks different from its unflagged neighbour
// ═══════════════════════════════════════════════════════════════════════════

describe('(d) the flagged day-2 actual cell is visually distinct from the unflagged day-1 cell', () => {
  it('carries a different, non-empty className', async () => {
    mount()
    await pickDepartment()

    const [actual1] = cellsByTitle(new RegExp(`^يوم 1 — الفعلي — ${NAME_A}`))
    const [actual2] = cellsByTitle(new RegExp(`^يوم 2 — الفعلي — ${NAME_A}`))
    expect(actual1?.className ?? '', 'day-1 cell has no className to compare').not.toBe('')
    expect(actual2?.className ?? '', 'day-2 cell has no className to compare').not.toBe('')
    expect(
      actual2?.className,
      'the flagged cell and its unflagged neighbour share one className — deviation_flagged changes nothing on screen',
    ).not.toBe(actual1?.className)
    expect(actual2?.title).toContain('انحراف')
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (e) the day axis is the page's ONE dir="ltr" element
// ═══════════════════════════════════════════════════════════════════════════

describe('(e) exactly one element on the page has dir="ltr" — the day axis (PRD §6.0(3))', () => {
  it('contains the day-31 header', async () => {
    mount()
    await pickDepartment()

    const ltr = document.querySelectorAll('[dir="ltr"]')
    expect(ltr.length, `expected exactly one dir="ltr" element, found ${ltr.length}`).toBe(1)
    expect(ltr[0]?.textContent).toContain('31')
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (f) the «أيام منحرفة» KPI reads totals.flagged_days, never a re-sum of the rows
// ═══════════════════════════════════════════════════════════════════════════

describe('(f) the «أيام منحرفة» KPI is the payload\'s totals.flagged_days (INV-9)', () => {
  it('shows 3 — not the naive sum of the rows\' own flagged_days (1)', async () => {
    mount()
    await pickDepartment()

    await waitFor(() => {
      const value = screen.getByText('أيام منحرفة').nextElementSibling
      expect(value?.textContent).toBe('3')
    })
    const value = screen.getByText('أيام منحرفة').nextElementSibling
    expect(
      value?.textContent,
      'the KPI re-summed the rows it was given — totals.flagged_days is the payload\'s own figure, not a client re-sum',
    ).not.toBe(String(NAIVE_FLAGGED_SUM))
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (g) «الانحرافات فقط» narrows the rows the server returns, never the totals
// ═══════════════════════════════════════════════════════════════════════════

describe('(g) «الانحرافات فقط» is a real query parameter that narrows rows without narrowing totals', () => {
  it('sends a SECOND request with deviations_only=true, drops ROW_B from the grid, and keeps total_row_count at 2', async () => {
    mount()
    await pickDepartment()

    // Negative control: ROW_B is on the grid BEFORE the box is checked.
    const grid = () => document.querySelector('[dir="ltr"]')
    await waitFor(() => expect(grid()?.textContent ?? '').toContain(JOB_B))

    fireEvent.click(screen.getByLabelText('الانحرافات فقط'))

    await waitFor(() => expect(callsTo('GET', '/api/attendance/roster-vs-actual').length).toBeGreaterThanOrEqual(2))
    const second = callsTo('GET', '/api/attendance/roster-vs-actual').at(-1)
    expect(second?.query.get('deviations_only'), 'checking the box sent no request with deviations_only=true').toBe('true')

    await waitFor(() => expect(grid()?.textContent ?? '').not.toContain(JOB_B))
    expect(grid()?.textContent ?? '').toContain(JOB_A)

    // The RowCount still states the full scope's total_row_count (2), never the visible 1.
    const bodyText = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(bodyText).toContain('محسوب عن 2 عقد')
    expect(bodyText).not.toContain('محسوب عن 1 عقد')
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (i) the hours totals are the payload's, never a re-sum of the rows (INV-5, INV-9)
// ═══════════════════════════════════════════════════════════════════════════

describe('(i) the hours KPIs and the footer read the payload\'s totals / column_totals, never a re-sum', () => {
  it('shows «ساعات الروستر» 500.0 (not 416.0) and the day-2 footer roster 17.5 (not 16.0)', async () => {
    mount()
    await pickDepartment()

    await waitFor(() => {
      const value = screen.getByText('ساعات الروستر').nextElementSibling
      expect(value?.textContent).toBe('500.0')
    })
    expect(screen.getByText('ساعات الروستر').nextElementSibling?.textContent).not.toBe(NAIVE_ROSTER_SUM)

    // The day axis holds the footer lines; 17.5 exists nowhere in the rows, only in column_totals.
    const gridText = document.querySelector('[dir="ltr"]')?.textContent ?? ''
    // 17.5 is derivable from NOTHING on the rows (every day-2 cell is 8.0, whose sum is
    // NAIVE_DAY2_ROSTER_SUM); its presence proves the footer reads column_totals.
    expect(gridText, `the footer shows ${NAIVE_DAY2_ROSTER_SUM}-style re-sums, not column_totals[1].roster_hours`).toContain('17.5')
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (j) the deviation row prints signed decimal hours through Hours.fromSeconds (INV-5)
// ═══════════════════════════════════════════════════════════════════════════

describe('(j) the «الانحراف» row renders {seconds} as signed decimal hours, never the raw seconds or a float', () => {
  it('reads «-1.5» for ROW_A day 2 and «+1.0» for ROW_B day 4', async () => {
    mount()
    await pickDepartment()

    const [devA2] = cellsByTitle(new RegExp(`^يوم 2 — الانحراف — ${NAME_A}`))
    const [devB4] = cellsByTitle(new RegExp(`^يوم 4 — الانحراف — ${NAME_B}`))
    expect(devA2?.textContent).toBe('-1.5')
    expect(devB4?.textContent).toBe('+1.0')
    // Negative controls: the raw seconds and an unrounded float walk are both wrong.
    expect(document.body.textContent ?? '').not.toContain('-5400')
    expect(document.body.textContent ?? '').not.toContain('1.5000')
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (k) the employee level renders the same facing rows (gate.md §3 item 12)
// ═══════════════════════════════════════════════════════════════════════════

describe('(k) the employee level shows two facing rows per contract', () => {
  it('renders ROW_A\'s «الروستر» and «الفعلي» lines once each after picking the person', async () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'مستوى الموظف' }))
    await waitFor(() => expect(comboboxAt(0).querySelectorAll('option').length).toBeGreaterThan(1))
    fireEvent.change(comboboxAt(0), { target: { value: PERSON_ID } })
    await waitFor(() => expect(document.querySelector('[dir="ltr"]')).toBeTruthy())

    await waitFor(() => {
      expect(cellsByTitle(new RegExp(`^يوم 1 — الروستر — ${NAME_A}`)).length).toBe(1)
      expect(cellsByTitle(new RegExp(`^يوم 1 — الفعلي — ${NAME_A}`)).length).toBe(1)
    })
    expect(screen.getAllByText(JOB_A).length).toBe(1)
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// (h) the registry row exists and the Page renders its titleAr (PD-144)
// ═══════════════════════════════════════════════════════════════════════════

describe('(h) the T-14 registry row exists and drives the Page header (PD-144)', () => {
  it('renders the row\'s titleAr', () => {
    mount()
    expect(screen.getByText(T14.titleAr)).toBeTruthy()
  })
})
