import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildGridRows } from '@tajwal/seed-data'
import {
  Hours,
  PASTE_ROW_STATUS_LABELS,
  type DepartmentRow,
  type GridCell,
  type GridColumnTotal,
  type GridContractRow,
  type GridPersonGroup,
  type GridResponse,
  type GridTotals,
  type PasteApplyResult,
  type PasteDiffPreview,
  type PasteDiffRow,
  type SiteRow,
} from '@tajwal/contracts'
import T01MonthlyGrid from '../../src/pages/attendance/T01MonthlyGrid'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import type { ReasonCodeRow } from '../../src/api/identity'
import { TESTIDS } from '../../src/testids'

/**
 * T-1 «شبكة الدوام الشهرية» wired to the real API (spec §2.12, PRD §6.4.1). Owner of the
 * wiring: P3-T14 (`tasks.md`, wave 2) — the longest UI task in the phase. This file is
 * what it makes green.
 *
 * ## What is red, and why it is the sanctioned kind
 *
 * `T01MonthlyGrid.tsx` is a LANDED prototype (CONVENTIONS §6:98): until it is wired it
 * keeps reading `packages/seed-data` through `buildGridRows` (`../../src/data/attendance`
 * → `app/src/data/attendance.ts:1` → `@tajwal/seed-data`), and it makes **zero** network
 * calls today — there is no `fetch`, no `useQuery`, no `useEffect` anywhere in the file
 * (verified by reading it end to end before writing a line here). Every assertion below is
 * written against the WIRED behaviour — the request the component must send and the payload
 * it must render — so every one of them fails today for the same root cause (the component
 * never asks the server anything) and turns green the day `useGrid`/`useAdjust`/
 * `usePasteDiff` land, with no edit to this file. This is category (c) of the brief's three
 * sanctioned reds: an assertion against behaviour the landed component does not yet render,
 * with the component itself importing and mounting cleanly — confirmed by every test below
 * reaching real DOM output (a `<Page>` shell, a toolbar, an empty-but-real grid) rather than
 * throwing on import or on render.
 *
 * ## The three rules every screen spec in this phase follows (PD-164, `DECISIONS.md:372`)
 *
 * 1. **msw is in no `package.json`.** `gate.md:75`'s "against msw with OpenAPI examples" is
 *    corrected at `gate.md:125` — every screen spec builds its own `vi.stubGlobal('fetch', …)`
 *    in-file, exactly as `a08.spec.tsx:72` and `r01.spec.tsx:112` state (both lines re-read
 *    while writing this file; neither has moved) and as the 33 landed page specs already do.
 *    No `app/test/support/fetch.ts` is written.
 * 2. **The PAGE component is imported directly** (`T01MonthlyGrid.tsx`, 871 lines, read whole
 *    before writing a line here). `app/src/api/attendance.ts` does not exist — P3-T14 creates
 *    it — and importing it would break `pnpm typecheck`.
 * 3. Every payload below is shaped from the Zod types in `@tajwal/contracts`
 *    (`packages/contracts/src/attendance/grid.ts`), never from `spec.md` §4's prose table
 *    (ruling R-24, settled as **PD-159**, `DECISIONS.md:367`): `GridResponse` carries
 *    `groups`, never `rows` (`grid.ts:399`) — CONVENTIONS §4's one shaped, deliberate
 *    exception, because a row is a CONTRACT grouped under a PERSON (`grid.ts:299`,
 *    `spec.md:363`) — and every request path below starts `/api` (CONVENTIONS §4:72).
 *
 * ## R-14 / PD-143 (`DECISIONS.md:336`) — the two locks are not the same lock
 *
 * The CELL lock is a signed `daily_sheet` (migration `0305`) and **is** phase-3's; the
 * COLUMN lock (`GridResponse.locked_days`, `grid.ts:398`) has **no phase-3 source** — no
 * migration in this repo has a payroll-period or period-closure table. Every payload built
 * below sends `locked_days: []`; this file renders a column lock from NOTHING but an empty
 * array, and separately renders one contract-day's OWN cell lock (day 27, a record inside a
 * signed sheet) to prove the two are independent, per `grid.ts:172-179`'s own comment. No
 * assertion here claims a server computes `locked_days` — only that the client stops
 * overriding it with its own hard-coded rule (`T01MonthlyGrid.tsx:283`,
 * `columnLocked = day <= 10 && month === 8`, true for every August regardless of payload).
 *
 * ## PD-153 (`DECISIONS.md:351`) — `exceptions_only`'s scope statement, exact
 *
 * `gridQuerySchema.exceptions_only` (`grid.ts:93-99`) narrows the ROWS by five predicates.
 * Four are phase-3's: out-of-roster days and absences (columns already on `GridCell`),
 * adjustments (`GridCell.adjusted`), and the person-day alerts (`GridPersonGroup.alerts`,
 * §2.9) — the last of which is P3-T08's DETECTOR OUTPUT and cannot be produced by reading a
 * column. Exactly ONE has no phase-3 source: `ot_unauthorised` is phase 4's classification
 * split. `total_row_count` narrows with the filter (`grid.ts:401-406`); `totals` never does
 * (`grid.ts:97-98`: "Filtering narrows the ROWS; it never narrows the totals") — that half is
 * `inv-09-grid-totals.spec.ts`'s proof (landed wave 1) and is not re-proved here. This file's
 * one job on the point: confirm the checkbox asks the SERVER (`exceptions_only=true` on the
 * query) instead of continuing to filter the
 * already-fetched groups in the client's own `filteredGroups` memo
 * (`T01MonthlyGrid.tsx:309-316`).
 *
 * ## Boundary against the specs that have already landed
 *
 * `inv-07.spec.ts` owns the blank-vs-zero INVARIANT; this file owns the RENDERING of it on
 * this one screen. `inv-09-grid-totals.spec.ts` owns the filter-proof-totals invariant across
 * the whole department; this file only checks the client reads the server's numbers instead
 * of re-deriving them. `paste-diff-applies-nothing.spec.ts` (gate, P3-T11 per `tasks.md:86`)
 * proves the 456×31 paste at full scale; this file's paste fixture is a single row × 3 days —
 * enough to prove the DAY-AXIS wiring (a position-anchored POST, a server-rendered diff,
 * apply-only-on-confirm) — **not** the MULTI-ROW position matching a wider block exercises.
 * `pasteSchema`'s own comment calls `block[r][c]`'s "r rows below the anchor" "the whole
 * safety of position matching" (`grid.ts:441-447`, continuing to `:453`), and a one-row block
 * proves none of that half — it is `paste-diff-applies-nothing.spec.ts`'s job at 456 rows, not
 * this file's at 1. `suggested-fill-12h.spec.ts` owns the roster-walk suggestion; Ctrl+D is
 * therefore not exercised here (T01MonthlyGrid.tsx:421's `applySuggested` still invents a
 * nominal 8/12h locally rather than reading `GridCell.suggested_hours`, which is a real gap,
 * but re-proving the roster walk on top of it would duplicate that file's job). Enter/Tab/Esc
 * — the rest of gate.md:136's keyboard model — get their own `describe` below: F2, Tab and
 * Enter already move focus in pure local state (`handleCellKeyDown`, T01MonthlyGrid.tsx:
 * 443-454) and Esc already discards a draft without committing (`onEditorKeyDown`, :403-407),
 * so those assertions guard the AXIS CONVENTION against a wiring regression rather than
 * reporting something missing today. `t07`'s review-queue kind count (PD-146) and the twenty
 * queue kinds are that screen's concern, not this one's.
 *
 * ## Why a native `paste` event, not the toolbar's "محاكاة لصق من Excel" button
 *
 * That button (`T01MonthlyGrid.tsx:581`, wired to `openPasteSim`, `:476-519`) is an explicit
 * DEMO: it invents a diff with `seeded()` pseudo-randomness and never touches the network.
 * §2.12 and PRD §6.4.1:2164 both describe the real interaction as pasting a copied Excel
 * block — a native clipboard paste anchored at the focused cell — so that is what is fired
 * below (`fireEvent.paste`). There is no `onPaste` anywhere in the component today (grepped
 * before writing this file), so this is presently a no-op — the sanctioned kind of red.
 *
 * ## House style
 *
 * Follows `a09.spec.tsx` and `a12.spec.tsx` (read whole before writing a line here): a
 * `serve`/`calls`/`fetchMock` stub built in-file, payloads shaped from the real contracts, a
 * comment above every non-obvious assertion naming the file:line it comes from, and every day
 * cell paired with a NEIGHBOUR that must NOT show the same trait, so a test cannot pass by a
 * component that marks every cell alike.
 *
 * ## Wired-toolbar fixtures (P3-T14 — the only edits this file has accepted)
 *
 * (a) `mount()` also serves the catalogue the wired toolbar reads, before `render`:
 *    `GET /api/sites`, `GET /api/sites/{id}/departments` and `GET /api/reason-codes`.
 *    The toolbar's site and department pickers read `GET /api/sites` and
 *    `/sites/{id}/departments` once wired (R06Flip.tsx precedent); a department NAME
 *    cannot be sent where gridQuerySchema.department is an id, so the served
 *    `DepartmentRow` carries the id this file's grid assertions expect on the query.
 * (b) `chooseOption` is async and waits for the option to exist (the same 500 ms
 *    timeout style this file's other guards use), and every call site awaits it:
 *    the department list now arrives from the (stubbed) server, so options are no
 *    longer present at first render.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T1 = screenDef('T-1')

// ── identity: distinctly synthetic, never colliding with packages/seed-data's own
// generated population (verified below, not assumed) ────────────────────────────

const SITE_ID = 'JPMC'
/** A real JPMC department string (`packages/seed-data/src/core.ts:37`) — the toolbar's
 *  department `<select>` only offers real ones, so the fixture must use one too. */
const DEPARTMENT_NAME = 'الصيانة المركزية'
const PERIOD = '2026-08' // SEED_PERIOD (`core.ts:226`) — the default month is already August
const DEPARTMENT_ID = '01DEPARTMENT0000JPMCMAINT1'
const CONTRACT_ID = '01CONTRACT0000000T01STUB01'
const PERSON_ID = '01PERSON00000000T01STUB001'
const JOB_NO = 'T01-STUB-01'
const PERSON_NAME = 'اختبار الشبكة الشهرية'
const JOB_TITLE = 'فني اختبار T01'
const SITE_NAME = 'الفوسفات — الشيدية'
const CONTRACT_LABEL = `${JOB_TITLE} · ${SITE_NAME}`
/** The department-wide scale this payload declares — illustrative, like a09's 650-row dry
 *  run (`a09.spec.tsx:271`), not a corpus number CONVENTIONS §5 would forbid inventing. */
const TOTAL_ROW_COUNT = 447

// ── the wired toolbar's catalogue (P3-T14, edit (a) in the header) — shaped from
// `SiteRow`/`DepartmentRow` (packages/contracts/src/org.ts) and `ReasonCodeRow`
// (src/api/identity.ts:142-152) ─────────────────────────────────────────────────

const LEGAL_ENTITY_ID = '01LEGALENTITY00000T01STUB1'
const REASON_CODE_ID = '01REASONCODE000000T01STUB1'

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000T01STUB1',
  name_ar: 'الفوسفات — الشيدية',
  name_en: 'JPMC Shadeeh',
  geo_label: 'الشيدية — معان',
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'emerald',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const DEPARTMENT_ROW: DepartmentRow = {
  id: DEPARTMENT_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  site_id: SITE_ID,
  series_id: 'SERIES-MAINT-C',
  name_ar: DEPARTMENT_NAME,
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 1,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

/** `domain` is the slug «تعديل دوام» maps to (`api/db/seed/catalog.ts:38`). */
const REASON_CODE_ROW: ReasonCodeRow = {
  id: REASON_CODE_ID,
  domain: 'attendance_correction',
  system_key: null,
  name_ar: 'تصحيح قيد دوام',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2026-01-04T07:00:00.000Z',
  retired_at: null,
}

// ── the grid payload, shaped from grid.ts's real types (PD-159) ─────────────────

function dateOf(day: number): string {
  return `2026-08-${String(day).padStart(2, '0')}`
}

/** `GridTotals` (`grid.ts:266-297`): basic/OT/rest/holiday are phase 4's and stay `null`
 *  "until it lands — rendered as «—», never as 0" (`grid.ts:256`, `spec.md:365`). */
const PENDING_CLASSIFICATION = {
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
} satisfies Pick<GridTotals, 'basic' | 'ot_authorised' | 'ot_unauthorised' | 'rest' | 'holiday'>

/** `GridCell` (`grid.ts:119-239`), every field given a harmless default so each day's
 *  fixture below only states what makes that day the day it is. */
const BASE_CELL: Omit<GridCell, 'day' | 'date'> = {
  segments: [],
  segment_count: 0,
  has_open_evidence: false,
  contract_exempt: false,
  hours: null,
  kind: 'عمل',
  adjusted: false,
  corrected: false,
  source: null,
  crosses_midnight: false,
  locked: false,
  out_of_roster: false,
  out_of_roster_accepted_at: null,
  record_id: null,
  version: null,
  midnight_split: null,
  note: null,
}

function cell(day: number, overrides: Partial<GridCell> = {}): GridCell {
  return { ...BASE_CELL, day, date: dateOf(day), ...overrides }
}

/**
 * One contract's month, dense (`grid.ts:115-117` — "index 0 = day 1 … a sparse array would
 * silently shift a man's month by a day"), with the eight days this file's tests need:
 *
 *   5  — no record at all (INV-7's blank)
 *   6  — a recorded zero, `source آلي` (INV-7's "0.0", not the same fact as day 5)
 *   10 — an adjustment, `source يدوي` (the corner mark + dashed underline)
 *   11 — day 10's untouched neighbour (`source آلي`, not adjusted — the negative control)
 *   12 — a plain existing record (the F2-commit write-path target)
 *   20 — a night shift crossing midnight (BR-5's marker, once)
 *   21 — day 20's next day (must NOT repeat the shift — BR-5's negative control)
 *   25–27 — the paste target (25 changes, 26 matches, 27 sits behind a signed daily_sheet)
 */
const CELL_OVERRIDES: Record<number, Partial<GridCell>> = {
  6: { hours: '0.0', kind: 'غياب', source: 'آلي', record_id: 'RECORD-DAY-6', version: 1 },
  10: {
    hours: '9.5',
    kind: 'عمل',
    source: 'يدوي',
    adjusted: true,
    record_id: 'RECORD-DAY-10',
    version: 3,
    note: 'تعديل يدوي — تصحيح ساعة الدخول',
  },
  11: { hours: '8.0', kind: 'عمل', source: 'آلي', record_id: 'RECORD-DAY-11', version: 1 },
  12: { hours: '8.0', kind: 'عمل', source: 'آلي', record_id: 'RECORD-DAY-12', version: 4 },
  20: {
    hours: '12.0',
    kind: 'عمل',
    source: 'آلي',
    crosses_midnight: true,
    record_id: 'RECORD-DAY-20',
    version: 1,
  },
  25: { hours: '8.0', kind: 'عمل', source: 'آلي', record_id: 'RECORD-DAY-25', version: 1 },
  26: { hours: '8.0', kind: 'عمل', source: 'آلي', record_id: 'RECORD-DAY-26', version: 1 },
  27: {
    hours: '8.0',
    kind: 'عمل',
    source: 'آلي',
    locked: true,
    record_id: 'RECORD-DAY-27',
    version: 1,
    note: 'السجل ضمن كشف موقّع (0305) — يتطلب فتح الفترة قبل التعديل',
  },
}

const CELLS: readonly GridCell[] = Array.from({ length: 31 }, (_, i) => cell(i + 1, CELL_OVERRIDES[i + 1]))

function rowTotals(): GridTotals {
  return { actual: '61.5', matloub: '248.0', ...PENDING_CLASSIFICATION }
}

function departmentTotals(): GridTotals {
  return { actual: '12480.7', matloub: '13320.0', ...PENDING_CLASSIFICATION }
}

function buildRow(overrides: Partial<GridContractRow> = {}): GridContractRow {
  return {
    employment_contract_id: CONTRACT_ID,
    site_id: SITE_ID,
    department_id: DEPARTMENT_ID,
    department_name_ar: DEPARTMENT_NAME,
    job_title_ar: JOB_TITLE,
    attendance_type: 'شفتات',
    pattern_code: 'PAT-TEST-12H',
    pattern_name_ar: 'نمط اختبار 12 ساعة',
    cells: CELLS,
    totals: rowTotals(),
    ...overrides,
  }
}

function buildGroup(overrides: Partial<GridPersonGroup> = {}): GridPersonGroup {
  return {
    person_id: PERSON_ID,
    job_no: JOB_NO,
    name_ar: PERSON_NAME,
    site_id: SITE_ID,
    contract_count: 1,
    alerts: [],
    totals: rowTotals(),
    rows: [buildRow()],
    ...overrides,
  }
}

const COLUMN_TOTALS: readonly GridColumnTotal[] = Array.from({ length: 31 }, (_, i) => ({
  day: i + 1,
  date: dateOf(i + 1),
  hours: '612.5',
  headcount: 402,
  // Echoes locked_days (`grid.ts:377`), which this file always sends empty — PD-143.
  locked: false,
}))

/** `GridResponse` (`grid.ts:386-412`) — `GET /api/attendance/grid`. */
function buildGridResponse(overrides: Partial<GridResponse> = {}): GridResponse {
  return {
    department_id: DEPARTMENT_ID,
    department_name_ar: DEPARTMENT_NAME,
    period: PERIOD,
    classification_coverage: {
      status: 'complete', records: 1, classified: 1, missing: 0, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    days_in_month: 31,
    locked_days: [], // R-14/PD-143 — no phase-3 source; never non-empty in this file
    groups: [buildGroup()],
    column_totals: COLUMN_TOTALS,
    total_row_count: TOTAL_ROW_COUNT,
    total_person_count: TOTAL_ROW_COUNT,
    groups_with_alerts: 0,
    totals: departmentTotals(),
    generated_at: '2026-08-15T06:00:00.000Z',
    trace_id: '01TRACE0000000000T01STUB01',
    ...overrides,
  }
}

// ── the paste payloads (`grid.ts:429-587`), single row × 3 days — the wiring, not the
// 456×31 scale `paste-diff-applies-nothing.spec.ts` already owns ──────────────────

const DIFF_ID = '01DIFF00000000000T01STUB01'

function buildPasteDiff(): PasteDiffPreview {
  const rows: PasteDiffRow[] = [
    {
      employment_contract_id: CONTRACT_ID,
      person_name_ar: PERSON_NAME,
      job_no: JOB_NO,
      day: 25,
      date: dateOf(25),
      raw: '9',
      before: '8.0',
      after: '9.0',
      status: 'change',
      refusal_codes: [],
      note: 'قيمة مختلفة عن السجل الحالي في النظام — من استجابة الخادم',
      record_id: 'RECORD-DAY-25',
      parsed_in_at: null,
      parsed_out_at: null,
    },
    {
      employment_contract_id: CONTRACT_ID,
      person_name_ar: PERSON_NAME,
      job_no: JOB_NO,
      day: 26,
      date: dateOf(26),
      raw: '8',
      before: '8.0',
      after: '8.0',
      status: 'same',
      refusal_codes: [],
      note: null,
      record_id: 'RECORD-DAY-26',
      parsed_in_at: null,
      parsed_out_at: null,
    },
    {
      employment_contract_id: CONTRACT_ID,
      person_name_ar: PERSON_NAME,
      job_no: JOB_NO,
      day: 27,
      date: dateOf(27),
      raw: '7',
      before: '8.0',
      after: null,
      status: 'locked_conflict',
      refusal_codes: [],
      note: 'السجل ضمن كشف موقّع (0305) — يتطلب فتح الفترة قبل التطبيق',
      record_id: 'RECORD-DAY-27',
      parsed_in_at: null,
      parsed_out_at: null,
    },
  ]
  return {
    diff_id: DIFF_ID,
    reason_code_id: null,
    note: null,
    department_id: DEPARTMENT_ID,
    period: PERIOD,
    anchor: { employment_contract_id: CONTRACT_ID, day: 25 },
    rows,
    total_row_count: 3,
    out_of_range_cell_count: 0,
    totals: { same: 1, change: 1, locked_conflict: 1, invalid: 0 },
    expires_at: '2026-08-15T06:20:00.000Z',
    written: false,
  }
}

function buildApplyResult(): PasteApplyResult {
  return {
    diff_id: DIFF_ID,
    rows: [
      {
        employment_contract_id: CONTRACT_ID,
        day: 25,
        date: dateOf(25),
        record_id: 'RECORD-DAY-25',
        before: '8.0',
        after: '9.0',
        created: false,
      },
    ],
    total_row_count: 1,
    out_of_range_cell_count: 0,
    totals: { same: 1, change: 1, locked_conflict: 1, invalid: 0 },
    trace_id: '01TRACE0000000000T01STUB02',
  }
}

function echoPasteDiff(init: RequestInit, base = buildPasteDiff()): PasteDiffPreview {
  const request = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
  return {
    ...base,
    reason_code_id: typeof request.reason_code_id === 'string' ? request.reason_code_id : null,
    note: typeof request.note === 'string' ? request.note : null,
  }
}

async function choosePasteReasonAndRefresh(note?: string): Promise<void> {
  fireEvent.change(await screen.findByTestId(TESTIDS.t1.pasteReason), { target: { value: REASON_CODE_ID } })
  if (note !== undefined) fireEvent.change(screen.getByTestId(TESTIDS.t1.pasteNote), { target: { value: note } })
  fireEvent.click(screen.getByTestId(TESTIDS.t1.pastePreviewRules))
  await waitFor(() => expect(screen.queryByTestId(TESTIDS.t1.pastePreviewRules)).toBeNull(), { timeout: 500 })
}

// ── the fetch stub (PD-164) — built in-file, as a08.spec.tsx:72 / r01.spec.tsx:112 /
// a09.spec.tsx:286-344 do; no shared support file is written ────────────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to the seeded August so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A fresh Response per call (a09.spec.tsx:317-320) — a body stream is read once.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t01.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  // Edit (a) — the wired toolbar's catalogue, served BEFORE render: the site and
  // department pickers read GET /api/sites and /api/sites/{id}/departments once wired
  // (R06Flip.tsx precedent), and the F2/paste editors' reason pickers read
  // GET /api/reason-codes. `serve` unshifts, so these land AHEAD of the routes a test
  // registered before calling mount() — none of them overlaps a grid/paste/PUT path.
  serve('GET', /^\/api\/sites(?:\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(?:\?.*)?$/, {
    body: { rows: [DEPARTMENT_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T1.path]}>
        <T01MonthlyGrid screen={T1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit | null | undefined, name: string): string | undefined {
  return new Headers((init?.headers as HeadersInit | undefined) ?? {}).get(name) ?? undefined
}

/**
 * Pick an option out of one of the toolbar's `ControlSelect`s by its visible label — the
 * pattern `a03.spec.tsx:406-420` establishes, because none of `Control`'s labels are wired
 * to their `<select>` via `htmlFor`/`aria-labelledby` (`Page.tsx:62-78`), so `getByLabelText`
 * cannot find them.
 *
 * ASYNC since P3-T14 (edit (b) in the header): the department list arrives from the
 * (stubbed) server, so the option is no longer present at first render — wait for it
 * with the same 500 ms timeout style this file's other guards use.
 */
async function chooseOption(label: string) {
  const option = await waitFor(
    () => {
      const found = screen
        .getAllByRole('option')
        .find((candidate) => (candidate.textContent ?? '').trim() === label) as HTMLOptionElement | undefined
      if (!found) throw new Error(`no toolbar control offers «${label}»`)
      return found
    },
    { timeout: 500 },
  )
  const select = option.closest('select')
  if (!select) throw new Error(`«${label}» is not inside a select`)
  fireEvent.change(select, { target: { value: option.value } })
}

/**
 * The row for one contract, found by its own id rather than by position. `<Code>{row.
 * contractId}</Code>` (`T01MonthlyGrid.tsx:760`) sits inside the row's name column, which
 * has no `dir` of its own — the nearest ancestor carrying `dir="ltr"` is the row `<div>`
 * itself (`T01MonthlyGrid.tsx:729`), the mechanism the file's own top comment describes
 * (`T01MonthlyGrid.tsx:27-32`: "we wrap only this grid's scroll region … and rely on
 * physical DOM order"). The day-header row and the group-header row carry their own
 * `dir="ltr"` too, but neither is an ANCESTOR of a contract row's `<Code>`, so `.closest`
 * cannot cross into them.
 */
function contractRowEl(reference: string, label = CONTRACT_LABEL): HTMLElement {
  // `queryByText` first, THEN throw — `getByText` throws RTL's own generic "Unable to find
  // an element with the text" first and a full DOM dump, which is what every one of this
  // file's other ten tests used to read instead of the sentence below (a diagnostic gap a
  // critic caught: the custom message was dead code). This is the pattern the rest of the
  // file's `waitFor` guards already use (e.g. the department-fetch guard above).
  const name = screen.queryByText(label)
  if (!name) {
    throw new Error(`no element renders the contract name "${label}" — T-1 did not render this contract at all`)
  }
  const row = name.closest<HTMLElement>('[dir="ltr"]')
  if (!row) {
    throw new Error(
      `no LTR-wrapped row contains contract ${label} — T-1 did not render this contract at all`,
    )
  }
  expect(screen.queryByText(reference)).toBeNull()
  return row
}

/**
 * The day cells of one row, in day order. `cells` is dense and position-indexed
 * (`grid.ts:115-117`), and every `DayCellView` carries a `tabIndex` whether or not it is
 * locked (`T01MonthlyGrid.tsx:212`, `tabIndex={locked ? -1 : 0}`) — the row's totals block
 * and name column carry none — so this is a stable way to address "day N" without depending
 * on the exact wording of the cell's tooltip.
 */
function dayCellsOf(rowEl: HTMLElement): HTMLElement[] {
  return Array.from(rowEl.querySelectorAll<HTMLElement>('[tabindex]'))
}

function dayCellEl(rowEl: HTMLElement, day: number): HTMLElement {
  const cells = dayCellsOf(rowEl)
  const found = cells[day - 1]
  if (!found) {
    throw new Error(`row carries ${cells.length} day cells, none at index ${day - 1} (day ${day})`)
  }
  return found
}

// ── the grid: read from the server, not from packages/seed-data ─────────────────────

describe('the grid is read from GET /api/attendance/grid — never derived from packages/seed-data', () => {
  it('sends no request while «كل الأقسام» is selected, then asks for the chosen department and period and renders the server\'s row in place of one computed from buildGridRows', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()

    // grid.ts:79-83 — "ONE DEPARTMENT AT A TIME, deliberately … the prototype's «القسم =
    // الكل» option therefore has no server behind it". The default state must stay
    // unrequestable, not merely unrequested-so-far.
    expect(
      callsTo('GET', /^\/api\/attendance\/grid/),
      'a request fired before any department was chosen, for a selection the schema has no server behaviour for',
    ).toHaveLength(0)

    // What the UNWIRED prototype renders for this exact department/period, computed (not
    // hand-copied) so this list cannot go stale against packages/seed-data's own generator.
    // Verified once while writing this file: buildGridRows('JPMC','الصيانة المركزية',2026,8)
    // returns 4 rows / 4 distinct names, deterministically (`seeded()`, rand.ts:10-17, is a
    // fixed-seed xorshift — no clock, no external entropy).
    const seedNames = [...new Set(buildGridRows(SITE_ID, DEPARTMENT_NAME, 2026, 8).map((r) => r.name))]
    expect(seedNames.length, 'fixture assumption: buildGridRows has at least one row here').toBeGreaterThan(0)

    await chooseOption(DEPARTMENT_NAME)

    const [call] = await waitFor(
      () => {
        const gridCalls = callsTo('GET', /^\/api\/attendance\/grid/)
        if (gridCalls.length === 0) {
          throw new Error(
            'choosing a department sent no GET /api/attendance/grid — T-1 is still building its ' +
              'grid from buildGridRows() (T01MonthlyGrid.tsx:285) instead of asking the server',
          )
        }
        return gridCalls
      },
      { timeout: 500 },
    )

    const url = new URL(call.url, 'http://t01.test')
    // CONVENTIONS §4:72 — every path starts /api; gridQuerySchema (grid.ts:90-101).
    expect(url.pathname).toBe('/api/attendance/grid')
    expect(url.searchParams.get('period'), 'gridQuerySchema.period is the selected month').toBe(PERIOD)
    expect(url.searchParams.get('department'), 'gridQuerySchema.department is a required field').toBeTruthy()

    await waitFor(() => expect(screen.getAllByText(CONTRACT_LABEL).length).toBeGreaterThan(0), { timeout: 500 })
    expect(screen.getAllByText(CONTRACT_LABEL).length).toBeGreaterThan(0)
    expect(screen.queryByText(CONTRACT_ID)).toBeNull()

    // CONVENTIONS §6:98 — once wired, the seed-data fallback is DELETED, not commented out.
    for (const name of seedNames) {
      expect(
        screen.queryAllByText(name),
        `packages/seed-data's own "${name}" is still on screen once a department is chosen`,
      ).toHaveLength(0)
    }
  })
})

// ── INV-7 at the pixel level ──────────────────────────────────────────────────────

describe('INV-7 at the pixel level — a blank cell and a recorded zero are different facts (inv-07.spec.ts owns the invariant; this file owns the rendering)', () => {
  it('renders nothing for day 5 (no record) and the visible "0.0" for day 6 (a recorded zero)', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    const blank = dayCellEl(row, 5)
    const zero = dayCellEl(row, 6)
    // GridCell.hours (grid.ts:119-133): `null` is no record; a blank cell renders no text.
    expect(blank.textContent, 'day 5 has GridCell.hours === null — it must render no value text').toBe('')
    // A recorded zero renders its own string, grey per T01MonthlyGrid.tsx:233 — never blank.
    expect(zero.textContent, 'day 6 has GridCell.hours === "0.0" — it must render the string').toBe('0.0')
  })
})

// ── the manual-edit marks ─────────────────────────────────────────────────────────

describe('the manual-edit marks: a corner triangle and a dashed underline, only on the adjusted cell (DS-57, design-guidelines.md:101)', () => {
  it('draws both marks on day 10 (adjusted, source يدوي) and neither on day 11 (source آلي, not adjusted)', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    const adjusted = dayCellEl(row, 10)
    const plain = dayCellEl(row, 11)
    // T01MonthlyGrid.tsx:227-229 — the corner mark renders only `{cell.adjusted && …}`, an
    // absolutely-positioned triangle whose classes include `border-t-amber-600`.
    // SOURCE_UNDERLINE['يدوي'] (packages/seed-data/src/attendance.ts:144) is
    // 'border-b border-dashed border-blue-500'.
    expect(adjusted.className, 'day 10 (يدوي) must carry the dashed underline').toContain('border-dashed')
    expect(adjusted.querySelector('.border-t-amber-600'), 'day 10 needs the corner mark').toBeTruthy()
    expect(plain.className, 'day 11 (آلي, not adjusted) must not be dashed').not.toContain('border-dashed')
    expect(plain.querySelector('.border-t-amber-600'), 'day 11 was not adjusted — no corner mark').toBeFalsy()
  })
})

// ── totals: INV-9's count, and phase 4's columns rendered as «—», never 0 ───────────

describe('totals state their row count and hold phase 4\'s columns open, never silently 0 (INV-9, spec.md:365, grid.ts:256)', () => {
  it('states 447 in the footer, the department aggregate on the KPI, and «—» for basic/OT/rest/holiday', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    // RowCount (DataTable.tsx:176-181) renders "محسوب عن N عقد" — today N is
    // allFilteredRows.length (T01MonthlyGrid.tsx:776); it must become total_row_count.
    const bodyText = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(bodyText, 'the footer must state GridResponse.total_row_count (447)').toMatch(/محسوب عن\s*447\s*عقد/)

    // The «إجمالي الساعات الفعلية» KPI (T01MonthlyGrid.tsx:604-607) reads the client's own
    // totalActualAll memo (:337-340) today; it must read GridResponse.totals.actual (grid.ts:408).
    expect(
      screen.getAllByText('12480.7').length,
      'the KPI must show the server\'s department-wide totals.actual, not a client re-sum',
    ).toBeGreaterThan(0)

    // grid.ts:256 — "SIX OF THE SEVEN ARE NULLABLE, AND THE UI RENDERS «—», NEVER 0."
    // EXACTLY five of this row's seven totals columns (TOTALS_COLS, T01MonthlyGrid.tsx:72-80)
    // are null (basic/ot_authorised/ot_unauthorised/rest/holiday) — asserted as an equality,
    // not a floor, so a component that renders «—» for all SEVEN (the opposite of grid.ts:
    // 256's point — see below) cannot pass by over-shooting.
    expect(
      within(row).getAllByText('—').length,
      'phase-4 totals are null until it lands and must render «—», never a computed 0',
    ).toBe(5)
    // The row's own TWO non-null totals must render their real values, not just be silent
    // about the five that are «—» — rowTotals() above (actual '61.5', matloub '248.0').
    expect(within(row).getByText('61.5'), 'row totals.actual must render its own value').toBeTruthy()
    expect(within(row).getByText('248.0'), 'row totals.matloub must render its own value').toBeTruthy()
  })
})

// ── BR-5: a night shift renders once ────────────────────────────────────────────────

describe('a night shift crosses midnight and renders once, on its entry day (BR-5, PRD.md:2168)', () => {
  it('shows the crossing marker and the hours on day 20, and repeats neither on day 21', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    const entryDay = dayCellEl(row, 20)
    const nextDay = dayCellEl(row, 21)
    expect(entryDay.textContent, 'day 20 (the entry day) must show the shift\'s own hours').toContain('12.0')
    // MoonStar (T01MonthlyGrid.tsx:230) renders only `{cell.crossesMidnight && …}`.
    expect(entryDay.querySelector('svg'), 'day 20 needs the crescent crossing marker').toBeTruthy()
    expect(nextDay.textContent, 'BR-5 — one physical night is one cell; day 21 must not repeat it').not.toContain(
      '12.0',
    )
    expect(nextDay.querySelector('svg'), 'day 21 must carry no crossing marker of its own').toBeFalsy()
  })
})

// ── R-14 / PD-143: the two locks are independent ────────────────────────────────────

describe('the column lock has no phase-3 source (R-14/PD-143, DECISIONS.md:336) — locked_days stays empty, the cell lock does not', () => {
  it('keeps day 5 open (server locked_days is empty) yet locks day 27 (its record sits behind a signed daily_sheet)', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse({ locked_days: [] }) })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    const day5 = dayCellEl(row, 5)
    const day27 = dayCellEl(row, 27)
    // T01MonthlyGrid.tsx:283 — columnLocked(day) = day <= 10 && month === 8 marks day 5
    // locked in EVERY August regardless of the payload. The server's empty locked_days
    // must win, or every August ships a phantom column lock with no phase-3 source.
    expect(day5.getAttribute('tabindex'), 'day 5 must stay editable — locked_days is empty').toBe('0')
    // grid.ts:172-179 — a cell can be locked in an OPEN column (day 27 is not in 1-10).
    // GridCell.locked=true here comes from the record's own signed sheet, independent of
    // any column state.
    expect(day27.getAttribute('tabindex'), 'day 27\'s own cell lock must hold regardless of the column').toBe('-1')
  })
})

// ── PD-153: exceptions_only narrows server-side ─────────────────────────────────────

describe('exceptions_only narrows the rows server-side, not the client\'s own memo (PD-153, DECISIONS.md:351)', () => {
  it('re-asks the server with exceptions_only=true when «الاستثناءات فقط» is switched on', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    const before = callsTo('GET', /^\/api\/attendance\/grid/).length

    fireEvent.click(screen.getByRole('checkbox', { name: 'الاستثناءات فقط' }))

    await waitFor(
      () => {
        const found = callsTo('GET', /^\/api\/attendance\/grid/)
          .slice(before)
          .some((c) => new URL(c.url, 'http://t01.test').searchParams.get('exceptions_only') === 'true')
        if (!found) {
          throw new Error(
            'switching on «الاستثناءات فقط» sent no GET carrying exceptions_only=true — ' +
              'T01MonthlyGrid.tsx:309-316 still filters the already-fetched groups locally ' +
              '(filteredGroups) instead of asking gridQuerySchema.exceptions_only to narrow the rows',
          )
        }
      },
      { timeout: 500 },
    )
  })
})

// ── committing an edit writes through the server ────────────────────────────────────

describe('a committed edit writes through the server, never client state alone (spec §2.11; grid.ts:26-31 — "a write INVALIDATES AND REFETCHES")', () => {
  it('PUTs the segments to /api/attendance/{record_id}/segments carrying the version the cell held', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    let putBody: Record<string, unknown> | null = null
    let putInit: RequestInit | null = null
    serve('PUT', /^\/api\/attendance\/RECORD-DAY-12\/segments$/, (_match, init) => {
      putBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      putInit = init
      return { body: buildGridResponse() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, 12), { key: 'F2' })
    const rows = await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentIn), { timeout: 500 })
    expect(screen.getByTestId(TESTIDS.t1.editSource).textContent).toContain('آلي')
    // PD-673 R1: a TIME change is `PUT /attendance/{id}/segments`. The day already holds a
    // record, so the create endpoint is not the one — and the deprecated
    // `PUT /attendance/{id}` `to_seconds` arm is not called at all.
    fireEvent.change(rows[0]!, { target: { value: '09:00' } })
    fireEvent.change(screen.getAllByTestId(TESTIDS.t1.segmentOut)[0]!, { target: { value: '17:00' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editReason), { target: { value: REASON_CODE_ID } })
    fireEvent.keyDown(rows[0]!, { key: 'Enter' })

    await waitFor(
      () => {
        if (!putBody) {
          throw new Error(
            'committing the F2 editor made no PUT /api/attendance/{id}/segments — the edit only ' +
              'reached client state instead of the server',
          )
        }
      },
      { timeout: 500 },
    )
    // `putRecordSegmentsSchema.expected_version` is REQUIRED — the caller sends back the
    // version `GridCell.version` carried it in on.
    expect(putBody!.expected_version, "expected_version must equal the cell's own version").toBe(4)
    expect(headerOf(putInit, 'Idempotency-Key'), 'CONVENTIONS §4:73 — every mutating endpoint takes one').toBeTruthy()
    // THE SEGMENT ARM, and only the segment arm: `putRecordSegmentsSchema` is a
    // `strictObject`, so a body carrying `seconds` or a bare `in_at`/`out_at` is refused
    // outright rather than merely misread. The hours the supervisor sees are DERIVED from
    // these rows by the server; the client never sends a total.
    expect(putBody!.segments, 'a time change carries `segments`, never `seconds`').toEqual([
      { in_at: '09:00', out_at: '17:00' },
    ])
    expect(putBody!.seconds, 'putRecordSegmentsSchema is a strictObject — no `seconds` arm').toBeUndefined()
    expect(putBody!.to_seconds, 'putRecordSegmentsSchema is a strictObject — no `to_seconds` arm').toBeUndefined()
    expect(putBody!.kind, 'R8: the hour kinds live on the adjustments endpoint, not here').toBeUndefined()
    expect(typeof putBody!.reason_code_id, 'putRecordSegmentsSchema.reason_code_id is required').toBe('string')

    // grid.ts:26-31 — a write INVALIDATES AND REFETCHES, never patches a cell in place:
    // after the PUT succeeds the grid is re-asked (the first GET is the initial load).
    await waitFor(
      () => {
        expect(
          callsTo('GET', /^\/api\/attendance\/grid/).length,
          'a successful PUT must invalidate and refetch the grid (grid.ts:26-31)',
        ).toBeGreaterThanOrEqual(2)
      },
      { timeout: 500 },
    )
  })

  it('requires a reason for a blank-cell segment create and maps ContractNotEffective to Arabic', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    let createBody: Record<string, unknown> | null = null
    serve('POST', /^\/api\/attendance\/manual$/, (_match, init) => {
      createBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      return {
        status: 422,
        body: {
          code: 'ContractNotEffective',
          message_ar: 'تفصيل الخادم',
          message_en: 'contract window failed',
          details: {},
          trace_id: '01TRACE0000000000T01STUB03',
        },
      }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, 5), { key: 'F2' })
    // A blank day opens ONE blank row — the editor has to have something to type into.
    const inInputs = await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentIn), { timeout: 500 })
    expect(inInputs, 'a blank day opens exactly one period row, never an empty editor').toHaveLength(1)
    expect(screen.getByTestId(TESTIDS.t1.editSource).textContent).toBe('—')
    fireEvent.change(inInputs[0]!, { target: { value: '08:00' } })
    fireEvent.change(screen.getAllByTestId(TESTIDS.t1.segmentOut)[0]!, { target: { value: '16:00' } })
    fireEvent.keyDown(inInputs[0]!, { key: 'Enter' })
    expect(await screen.findByText('اختر سبب إدخال الدوام')).toBeTruthy()
    expect(createBody, 'no manual create is sent without a reason').toBeNull()

    fireEvent.change(screen.getByTestId(TESTIDS.t1.editReason), { target: { value: REASON_CODE_ID } })
    fireEvent.keyDown(inInputs[0]!, { key: 'Enter' })
    await waitFor(() => expect(createBody).not.toBeNull(), { timeout: 500 })
    expect(createBody!.reason_code_id).toBe(REASON_CODE_ID)
    // A NEW day is a SEGMENT create, not a seconds create — the deprecated totals arm is
    // the one thing this screen must never send again.
    expect(createBody!.segments).toEqual([{ in_at: '08:00', out_at: '16:00' }])
    expect(createBody!.seconds, 'a segment create never carries `seconds` (PD-673 R1)').toBeUndefined()
    expect(await screen.findByText('العقد غير ساري في هذا التاريخ أو معلّق')).toBeTruthy()
  })
})

// ── the keyboard model: gate.md:136's «Enter moves down, Tab along the day axis, Esc
// reverts» — the clause a rewrite most often loses ─────────────────────────────────

describe('the keyboard model — Tab walks the DAY axis, Enter walks the CONTRACT-ROW axis, Esc reverts (gate.md:136)', () => {
  it('lets native Tab leave the hours field for the next editor control without committing', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    let putCount = 0
    serve('PUT', /^\/api\/attendance\/RECORD-DAY-12$/, () => {
      putCount += 1
      return { body: buildGridResponse() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, 12), { key: 'F2' })
    const hours = await waitFor(() => screen.getByTestId(TESTIDS.t1.editHours), { timeout: 500 })

    // jsdom does not perform browser Tab focus movement. A non-cancelled key event is
    // the browser's precondition for moving to the next focusable editor control.
    expect(fireEvent.keyDown(hours, { key: 'Tab', cancelable: true })).toBe(true)
    expect(screen.getByTestId(TESTIDS.t1.editReason)).toBeTruthy()
    expect(putCount).toBe(0)
  })

  it('Tab from day 12 focuses day 13 (not day 11), and Enter from day 12 focuses day 12 of the NEXT contract row', async () => {
    // A SECOND row, distinct from the shared CONTRACT_ID/PERSON_ID fixture, exists only so
    // "down" (the row axis) is distinguishable from "right" (the day axis) at all — with one
    // row on screen the two directions would look identical. This is the same DOM shape the
    // rest of the file already exercises (`contractRowEl`'s doc comment, above): TODAY's
    // prototype already renders one `dir="ltr"` row per contract for however many
    // `buildGridRows` returns; only the DATA is unwired, not the markup.
    const SECOND_CONTRACT_ID = '01CONTRACT0000000T01STUB02'
    const SECOND_CONTRACT_LABEL = 'فني اختبار T01 — الصف الثاني · الفوسفات — الشيدية'
    const secondGroup = buildGroup({
      person_id: '01PERSON00000000T01STUB002',
      job_no: 'T01-STUB-02',
      name_ar: 'اختبار الشبكة الشهرية — الصف الثاني',
      rows: [buildRow({ employment_contract_id: SECOND_CONTRACT_ID, job_title_ar: 'فني اختبار T01 — الصف الثاني' })],
    })
    serve('GET', /^\/api\/attendance\/grid/, {
      body: buildGridResponse({
        groups: [buildGroup(), secondGroup],
        total_row_count: 2,
        total_person_count: 2,
      }),
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const firstRow = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    // handleCellKeyDown (T01MonthlyGrid.tsx:448) — "Tab walks the day axis (§6.4.1) — inside
    // the LTR grid region «right» is the next day." A Tab that instead lands on day 11 (the
    // RTL reading direction bleeding into the LTR day axis) is exactly the regression
    // gate.md:136 and this file's own house style (RTL/LTR are design law) exist to catch.
    fireEvent.keyDown(dayCellEl(firstRow, 12), { key: 'Tab' })
    expect(
      document.activeElement,
      'Tab from day 12 must focus day 13 (the DAY axis) — not day 11',
    ).toBe(dayCellEl(firstRow, 13))

    // handleCellKeyDown (:446) — a bare Enter on a (non-editing) cell moves focus DOWN, i.e.
    // the same day of the NEXT contract row — the other axis entirely from Tab's.
    fireEvent.keyDown(dayCellEl(firstRow, 12), { key: 'Enter' })
    const secondRow = await waitFor(() => contractRowEl(SECOND_CONTRACT_ID, SECOND_CONTRACT_LABEL), { timeout: 500 })
    expect(
      document.activeElement,
      'Enter from day 12 must focus day 12 of the NEXT contract row (the ROW axis) — not day 13',
    ).toBe(dayCellEl(secondRow, 12))
  })

  it('Esc reverts an in-progress edit: no PUT is sent and day 12 keeps its original 8.0, not the discarded 9', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    let putCount = 0
    serve('PUT', /^\/api\/attendance\/RECORD-DAY-12$/, () => {
      putCount += 1
      return { body: buildGridResponse() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, 12), { key: 'F2' })
    const hoursInput = await waitFor(() => screen.getByRole('spinbutton'), { timeout: 500 })
    fireEvent.change(hoursInput, { target: { value: '9' } })
    // onEditorKeyDown (T01MonthlyGrid.tsx:406) — Escape calls `closeEditor(false)`: no
    // `commitEditor()`, so the draft "9" is discarded rather than written to `overrides`.
    fireEvent.keyDown(hoursInput, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('spinbutton'), 'Esc must close the editor').toBeNull(), {
      timeout: 500,
    })
    expect(putCount, "Esc must never write — gate.md:136's «Esc reverts»").toBe(0)
    expect(
      dayCellEl(row, 12).textContent,
      "day 12's own fixture value is 8.0 (CELL_OVERRIDES, day 12) — Esc must restore it, never keep the discarded 9",
    ).toBe('8.0')
  })
})

// ── paste from Excel: matched by position, applies nothing until confirmed ─────────

describe('paste from Excel: matched by position, applies nothing until confirmed (spec §2.12:367, PRD.md:2164)', () => {
  it('posts the pasted block to POST /api/attendance/paste and renders the server\'s diff — not the client\'s own simulated one', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    let postedBody: Record<string, unknown> | null = null
    serve('POST', /^\/api\/attendance\/paste$/, (_match, init) => {
      postedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      return { body: buildPasteDiff() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.paste(dayCellEl(row, 25), { clipboardData: { getData: () => '9\t8\t7' } })

    await waitFor(
      () => {
        if (!postedBody) {
          throw new Error(
            'pasting into the grid made no POST /api/attendance/paste — T-1\'s only paste ' +
              'affordance today is the local «محاكاة لصق من Excel» demo button ' +
              '(T01MonthlyGrid.tsx:476-519, openPasteSim), which never reaches the network',
          )
        }
      },
      { timeout: 500 },
    )
    // pasteAnchorSchema (grid.ts:429-434) and pasteSchema (grid.ts:436-459).
    expect(postedBody!.anchor).toEqual({ employment_contract_id: CONTRACT_ID, day: 25 })
    expect((postedBody!.block as string[][] | undefined)?.[0]).toEqual(['9', '8', '7'])
    expect(postedBody!.period).toBe(PERIOD)

    // PASTE_ROW_STATUS_LABELS (enums.ts:426-431) — the real vocabulary, not a re-typed copy.
    await waitFor(
      () => expect(screen.getAllByText(PASTE_ROW_STATUS_LABELS.change).length).toBeGreaterThan(0),
      { timeout: 500 },
    )
    expect(screen.getAllByText(PASTE_ROW_STATUS_LABELS.same).length).toBeGreaterThan(0)
    expect(screen.getAllByText(PASTE_ROW_STATUS_LABELS.locked_conflict).length).toBeGreaterThan(0)
  })

  it('writes nothing before the diff is confirmed, and cancel leaves the grid exactly as it was', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    const diff = buildPasteDiff()
    let postedBody: Record<string, unknown> | null = null
    serve('POST', /^\/api\/attendance\/paste$/, (_match, init) => {
      postedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      return { body: diff }
    })
    let applyCount = 0
    serve('POST', /^\/api\/attendance\/paste\/[^/]+\/apply$/, () => {
      applyCount += 1
      return { body: buildApplyResult() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.paste(dayCellEl(row, 25), { clipboardData: { getData: () => '9\t8\t7' } })

    // The diff on screen must be the SERVER's, not the client's own local demo
    // («محاكاة لصق من Excel», `openPasteSim`, T01MonthlyGrid.tsx:476-519): that demo never
    // touches the network and GUARANTEES at least one 'تغيير' row on its own (:508-514), so
    // the label/applyCount assertions below, taken alone, cannot tell the two apart — a
    // `onPaste = openPasteSim` wiring would satisfy every one of them. The POST itself, and
    // day 27's own note naming the migration behind ITS lock, are what can: openPasteSim's
    // own locked-day note is always the generic «اليوم ضمن نطاق شهر مقفل» (T01MonthlyGrid.tsx:
    // 502) and never mentions a signed sheet or `0305`, so that exact sentence can only have
    // come from `buildPasteDiff()`'s server fixture (this file, day 27).
    await waitFor(
      () => {
        if (!postedBody) {
          throw new Error(
            'pasting into the grid made no POST /api/attendance/paste — everything below could ' +
              'otherwise pass against the client\'s own local paste simulation instead of the server',
          )
        }
      },
      { timeout: 500 },
    )
    expect(
      screen.getByText(diff.rows[2].note as string),
      'day 27\'s note is server-only text (0305) — openPasteSim cannot produce this sentence',
    ).toBeTruthy()
    await waitFor(
      () => expect(screen.getAllByText(PASTE_ROW_STATUS_LABELS.change).length).toBeGreaterThan(0),
      { timeout: 500 },
    )

    // PasteDiffPreview.written is `false` (grid.ts:532) — the preview call writes nothing.
    expect(applyCount, 'the first call must be a preview, not a write').toBe(0)

    fireEvent.click(screen.getByRole('button', { name: /^إلغاء/ }))
    expect(applyCount, 'cancel must not write either').toBe(0)
    expect(
      screen.queryAllByText(PASTE_ROW_STATUS_LABELS.change),
      'cancel must close the diff, not merely stop applying it',
    ).toHaveLength(0)
  })

  it('confirm applies only the change rows through POST /api/attendance/paste/{diff_id}/apply, with an Idempotency-Key and the previewed count', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    serve('POST', /^\/api\/attendance\/paste$/, (_match, init) => ({ body: echoPasteDiff(init) }))
    let applyBody: Record<string, unknown> | null = null
    let applyInit: RequestInit | null = null
    serve('POST', new RegExp(`^/api/attendance/paste/${DIFF_ID}/apply$`), (_match, init) => {
      applyBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      applyInit = init
      return { body: buildApplyResult() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.paste(dayCellEl(row, 25), { clipboardData: { getData: () => '9\t8\t7' } })
    await waitFor(
      () => expect(screen.getAllByText(PASTE_ROW_STATUS_LABELS.change).length).toBeGreaterThan(0),
      { timeout: 500 },
    )

    const applyButton = screen.getByTestId(TESTIDS.t1.pasteApply) as HTMLButtonElement
    expect(applyButton.disabled, 'a paste without a selected reason cannot be applied').toBe(true)
    await choosePasteReasonAndRefresh()

    fireEvent.click(screen.getByRole('button', { name: /^تطبيق/ }))

    await waitFor(
      () => {
        if (!applyBody) {
          throw new Error('confirming the diff made no POST to /api/attendance/paste/{diff_id}/apply')
        }
      },
      { timeout: 500 },
    )
    // applyPasteSchema (grid.ts:557-566): expected_change_count and reason_code_id are
    // both mandatory — "no bulk change without a preview" (CONVENTIONS §4:76).
    expect(applyBody!.expected_change_count, 'must equal the change rows the diff previewed (1)').toBe(1)
    expect(typeof applyBody!.reason_code_id, 'a reason code is mandatory on apply').toBe('string')
    expect(headerOf(applyInit, 'Idempotency-Key')).toBeTruthy()
  })
})

// ── P3-T38: the paste dialog carries the BR-16 note (gate §3 item 5; P3-T22 blocker 4) ──
//
// The P3-T22 gate run (13 Sep 2026) could not apply an above-device paste from the UI: the
// server refuses it BEFORE any write with 422 «need a note under BR-16, but input.note is
// null» (`paste.service.ts:552-577`, `applyPasteSchema.note`, grid.ts:575) while the dialog
// hardcoded `note: null` and had no field. The preview already TELLS the operator which rows
// are discretions — `paste.service.ts:158`'s row note, pinned here as a literal because the
// constant is not exported and the screen must not import the server's source anyway.
const DISCRETION_ROW_NOTE = 'يتجاوز ما سجّله الجهاز — يتطلّب تعليلًا ضمن سقف BR-16'

function buildDiscretionPasteDiff(): PasteDiffPreview {
  const diff = buildPasteDiff()
  const [change, ...rest] = diff.rows
  if (!change) throw new Error('buildPasteDiff has no change row')
  return { ...diff, rows: [{ ...change, note: DISCRETION_ROW_NOTE }, ...rest] }
}

describe('the paste dialog carries the BR-16 note (P3-T38; paste.service.ts:552-577, grid.ts:575)', () => {
  it('has a note field; the typed note is sent trimmed as `note`, and an untouched field sends null', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    serve('POST', /^\/api\/attendance\/paste$/, (_match, init) => ({ body: echoPasteDiff(init) }))
    const applyBodies: Array<Record<string, unknown>> = []
    serve('POST', new RegExp(`^/api/attendance/paste/${DIFF_ID}/apply$`), (_match, init) => {
      applyBodies.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>)
      return { body: buildApplyResult() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.paste(dayCellEl(row, 25), { clipboardData: { getData: () => '9\t8\t7' } })
    await waitFor(() => expect(screen.getAllByText(PASTE_ROW_STATUS_LABELS.change).length).toBeGreaterThan(0), { timeout: 500 })

    await choosePasteReasonAndRefresh('  اعتماد مدير المشروع للساعات الإضافية  ')
    fireEvent.click(screen.getByRole('button', { name: /^تطبيق/ }))
    await waitFor(() => expect(applyBodies).toHaveLength(1), { timeout: 500 })
    expect(applyBodies[0]!.note, 'the note travels trimmed, never padded').toBe('اعتماد مدير المشروع للساعات الإضافية')
    expect(applyBodies[0]!.reason_code_id).toBeTypeOf('string')
  })

  it('a 422 from apply (BR-16: a discretion with no note) keeps the dialog OPEN with the server\'s Arabic message, and the button is NOT dead — the operator types the note and applies again', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    serve('POST', /^\/api\/attendance\/paste$/, (_match, init) => ({ body: echoPasteDiff(init, buildDiscretionPasteDiff()) }))
    const applyBodies: Array<Record<string, unknown>> = []
    serve('POST', new RegExp(`^/api/attendance/paste/${DIFF_ID}/apply$`), (_match, init) => {
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      applyBodies.push(body)
      if (body.note === null) {
        return {
          status: 422,
          body: {
            code: 'ValidationFailed',
            message_ar: 'بعض الخلايا تتجاوز ما سجّله الجهاز وتحتاج تعليلًا ضمن سقف BR-16',
            message_en: `paste diff ${DIFF_ID}: 1 change row(s) exceed device_seconds and need a note under BR-16, but input.note is null`,
            details: { diff_id: DIFF_ID, rows: [{ employment_contract_id: CONTRACT_ID, date: dateOf(25) }] },
            trace_id: '01TRACE0000000000000000001',
          },
        }
      }
      return { body: buildApplyResult() }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.paste(dayCellEl(row, 25), { clipboardData: { getData: () => '9\t8\t7' } })
    await waitFor(() => expect(screen.getAllByText(DISCRETION_ROW_NOTE).length).toBeGreaterThan(0), { timeout: 500 })
    await choosePasteReasonAndRefresh()

    // First attempt with the field empty: the server refuses; the dialog stays.
    fireEvent.click(screen.getByRole('button', { name: /^تطبيق/ }))
    await waitFor(() => expect(applyBodies).toHaveLength(1), { timeout: 500 })
    expect(applyBodies[0]!.note).toBeNull()
    expect(await screen.findByText(/تحتاج تعليلًا ضمن سقف BR-16/)).toBeTruthy()
    expect(screen.getByRole('textbox', { name: /تعليل|ملاحظة/ }), 'the dialog is still open').toBeTruthy()
    const button = screen.getByRole('button', { name: /^تطبيق/ }) as HTMLButtonElement
    expect(button.disabled, 'a 422 is not the 409/404 «world moved» case — the diff is still live').toBe(false)

    // Second attempt with the note: applied.
    fireEvent.change(screen.getByTestId(TESTIDS.t1.pasteNote), { target: { value: 'اعتماد مدير المشروع' } })
    fireEvent.click(screen.getByTestId(TESTIDS.t1.pastePreviewRules))
    await waitFor(() => expect(screen.queryByTestId(TESTIDS.t1.pastePreviewRules)).toBeNull(), { timeout: 500 })
    fireEvent.click(button)
    await waitFor(() => expect(applyBodies).toHaveLength(2), { timeout: 500 })
    expect(applyBodies[1]!.note).toBe('اعتماد مدير المشروع')
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /تعليل|ملاحظة/ })).toBeNull(), { timeout: 500 })
  })
})

// ── PD-673 §14: the F2 SEGMENT editor, exempt days, and the R8 hour override ──

/**
 * The days this block needs, in terms the model can state. Day 14 is a SPLIT SHIFT (two
 * segments, both typed) — a split day is ORDINARY, not an exception. Day 15 is EXEMPT.
 * Day 16 carries a DEVICE segment, and R7 (amending PD-256/618/619) makes superseding device
 * evidence a T-6 act only, so the editor there is read-only.
 */
const DAY_SPLIT = 14
const DAY_EXEMPT = 15
const DAY_DEVICE = 16

/** An Amman WALL CLOCK as the ISO instant the read carries — Amman is UTC+3, never the test's zone. */
function amman(hour: number, minute = 0): string {
  return new Date(Date.UTC(2026, 7, 5, hour - 3, minute)).toISOString()
}

const SEGMENT_DAYS: Readonly<Record<number, Partial<GridCell>>> = {
  [DAY_SPLIT]: {
    hours: '8.0',
    kind: 'عمل',
    source: 'يدوي',
    record_id: 'RECORD-DAY-14',
    version: 2,
    segments: [
      { pair_id: 'PAIR-A', in_at: amman(8), out_at: amman(12), origin: 'supervisor_typed', crosses_midnight: false },
      { pair_id: 'PAIR-B', in_at: amman(14), out_at: amman(18), origin: 'supervisor_typed', crosses_midnight: false },
    ],
    segment_count: 2,
  },
  [DAY_EXEMPT]: {
    hours: null,
    kind: 'عمل',
    source: null,
    record_id: null,
    version: null,
    contract_exempt: true,
  },
  [DAY_DEVICE]: {
    hours: '9.0',
    kind: 'عمل',
    source: 'آلي',
    record_id: 'RECORD-DAY-16',
    version: 1,
    segments: [
      { pair_id: 'PAIR-C', in_at: amman(7), out_at: amman(16), origin: 'device', crosses_midnight: false },
    ],
    segment_count: 1,
  },
}

const SEGMENT_CELLS: readonly GridCell[] = Array.from({ length: 31 }, (_, i) => cell(i + 1, SEGMENT_DAYS[i + 1]))

function segmentGridResponse(): GridResponse {
  return buildGridResponse({ groups: [buildGroup({ rows: [buildRow({ cells: SEGMENT_CELLS })] })] })
}

describe('PD-673 §14 — the F2 segment editor: 1..n periods, a split day is ordinary', () => {
  it('a split day opens on BOTH its periods, prefilled with the clocks that are standing', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, DAY_SPLIT), { key: 'F2' })
    const rows = await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentRow), { timeout: 500 })
    expect(rows, 'a day holding two segments opens two rows, not one').toHaveLength(2)
    const ins = screen.getAllByTestId(TESTIDS.t1.segmentIn) as HTMLInputElement[]
    const outs = screen.getAllByTestId(TESTIDS.t1.segmentOut) as HTMLInputElement[]
    expect([ins[0]!.value, outs[0]!.value]).toEqual(['08:00', '12:00'])
    expect([ins[1]!.value, outs[1]!.value]).toEqual(['14:00', '18:00'])
    // The prefill is the day's EVIDENCE and the editor says who vouched for it (D2).
    expect(screen.getByTestId(TESTIDS.t1.segmentOrigin).textContent).toBe('يدوي، يدوي')
  })

  it('a day with no segments opens exactly ONE blank row — never an editor with nothing in it', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, 5), { key: 'F2' })
    const ins = await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentIn) as HTMLInputElement[], { timeout: 500 })
    expect(ins).toHaveLength(1)
    expect(ins[0]!.value, 'the single row starts blank — there is nothing to edit yet').toBe('')
  })

  it('adds a period, and removes it again — the last row is not removable', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, DAY_SPLIT), { key: 'F2' })
    await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentRow), { timeout: 500 })

    fireEvent.click(screen.getByTestId(TESTIDS.t1.segmentAdd))
    expect(screen.getAllByTestId(TESTIDS.t1.segmentRow)).toHaveLength(3)
    // The new row is BLANK, not a copy of the last: «+» means «a period I have not entered».
    const ins = screen.getAllByTestId(TESTIDS.t1.segmentIn) as HTMLInputElement[]
    expect(ins[2]!.value).toBe('')

    const removes = screen.getAllByTestId(TESTIDS.t1.segmentRemove)
    fireEvent.click(removes[2]!)
    expect(screen.getAllByTestId(TESTIDS.t1.segmentRow)).toHaveLength(2)
  })

  it('«ينتهي في اليوم التالي» rides the row it was ticked on, and only that row', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, DAY_SPLIT), { key: 'F2' })
    await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentRow), { timeout: 500 })

    const flags = screen.getAllByTestId(TESTIDS.t1.segmentNextDay) as HTMLInputElement[]
    expect(flags[0]!.checked, 'a day shift is not flagged, and no flag is pre-ticked').toBe(false)
    fireEvent.click(flags[0]!)
    const after = screen.getAllByTestId(TESTIDS.t1.segmentNextDay) as HTMLInputElement[]
    expect(after[0]!.checked).toBe(true)
    expect(after[1]!.checked, 'the flag is per period — the second one is untouched').toBe(false)
  })

  it('keeps device times read-only but permits an audited R8 zero-hour reduction in T-1', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    let adjustmentBody: Record<string, unknown> | null = null
    serve('POST', /^\/api\/attendance\/RECORD-DAY-16\/adjustments$/, (_match, init) => {
      adjustmentBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      return { body: {} }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, DAY_DEVICE), { key: 'F2' })
    const readOnly = await waitFor(() => screen.getByTestId(TESTIDS.t1.segmentReadOnly), { timeout: 500 })
    expect(readOnly.textContent).toContain('فاحص البصمات')
    expect(readOnly.textContent).toContain('شبكة الدوام الشهرية')
    expect(screen.queryByTestId(TESTIDS.t1.segmentIn), 'no period control on a device day').toBeNull()
    const hours = screen.getByTestId(TESTIDS.t1.editHours) as HTMLInputElement
    fireEvent.change(hours, { target: { value: '0' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editKind), { target: { value: 'approved_reduction' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editReason), { target: { value: REASON_CODE_ID } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editNote), { target: { value: 'تصحيح الساعات مع إبقاء البصمات محفوظة' } })
    fireEvent.keyDown(hours, { key: 'Enter' })

    await waitFor(() => expect(adjustmentBody).not.toBeNull(), { timeout: 500 })
    expect(adjustmentBody).toMatchObject({
      kind: 'approved_reduction',
      to_seconds: { seconds: 0 },
      expected_version: 1,
      reason_code_id: REASON_CODE_ID,
      note: 'تصحيح الساعات مع إبقاء البصمات محفوظة',
    })
    expect(adjustmentBody!.segments, 'a payable reduction leaves device segments as evidence').toBeUndefined()
  })

  it('a 409 DeviceSegmentExists is answered in Arabic and keeps the editor open', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    serve('PUT', /^\/api\/attendance\/RECORD-DAY-12\/segments$/, () => ({
      status: 409,
      body: {
        code: 'DeviceSegmentExists',
        message_ar: 'تفصيل الخادم',
        message_en: 'device segment exists',
        details: { attendance_record_id: 'RECORD-DAY-12' },
        trace_id: '01TRACE0000000000T01STUB09',
      },
    }))
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, 12), { key: 'F2' })
    const ins = await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentIn), { timeout: 500 })
    fireEvent.change(ins[0]!, { target: { value: '09:00' } })
    fireEvent.change(screen.getAllByTestId(TESTIDS.t1.segmentOut)[0]!, { target: { value: '17:00' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editReason), { target: { value: REASON_CODE_ID } })
    fireEvent.keyDown(ins[0]!, { key: 'Enter' })

    // The CODE chooses the wording; the server's English is never shown.
    const error = await waitFor(() => screen.getByTestId(TESTIDS.t1.editError), { timeout: 500 })
    expect(error.textContent).toBe('هذا اليوم فيه فترات سجّلها جهاز البصمة — تصحيحها يتم في شاشة البصمات')
    expect(error.textContent).not.toContain('device segment')
    expect(screen.getByTestId(TESTIDS.t1.editPopover), 'a refused write keeps the editor open').toBeTruthy()
  })

  it('an HOUR-only change posts to the adjustments endpoint and carries no segments (R8)', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
    let adjBody: Record<string, unknown> | null = null
    serve('POST', /^\/api\/attendance\/RECORD-DAY-12\/adjustments$/, (_match, init) => {
      adjBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      return { body: {} }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, 12), { key: 'F2' })
    await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentIn), { timeout: 500 })

    fireEvent.change(screen.getByTestId(TESTIDS.t1.editHours), { target: { value: '9' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editReason), { target: { value: REASON_CODE_ID } })
    fireEvent.keyDown(screen.getByTestId(TESTIDS.t1.editHours), { key: 'Enter' })

    await waitFor(() => {
      if (!adjBody) throw new Error('an hour-only change reached no adjustments endpoint')
    }, { timeout: 500 })
    expect(adjBody!.to_seconds, 'postAdjustmentSchema takes the payable target as { seconds }').toEqual({
      seconds: Hours.fromDecimalHours('9').seconds,
    })
    expect(adjBody!.expected_version, '§2.15 — the version is never optional on money').toBe(4)
    expect(adjBody!.kind, 'R8 sends only the two kinds it defines').toBe('discretion')
    // AN HOUR CHANGE IS NOT A TIME CHANGE: the periods were not touched, so the payload
    // must not claim a new time, and must not carry `segments`.
    expect(adjBody!.segments, 'an hour change is not a segment change').toBeUndefined()
    expect(adjBody!.in_at).toBeUndefined()
    expect(adjBody!.out_at).toBeUndefined()
  })

  it('touches no period at all when the periods are unchanged — the hour override alone is the act', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    let adjBody: Record<string, unknown> | null = null
    serve('POST', /^\/api\/attendance\/RECORD-DAY-14\/adjustments$/, (_match, init) => {
      adjBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
      return { body: {} }
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })
    fireEvent.keyDown(dayCellEl(row, DAY_SPLIT), { key: 'F2' })
    await waitFor(() => screen.getAllByTestId(TESTIDS.t1.segmentIn), { timeout: 500 })

    fireEvent.change(screen.getByTestId(TESTIDS.t1.editHours), { target: { value: '7' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t1.editReason), { target: { value: REASON_CODE_ID } })
    fireEvent.keyDown(screen.getByTestId(TESTIDS.t1.editHours), { key: 'Enter' })
    await waitFor(() => expect(adjBody).not.toBeNull(), { timeout: 500 })
    expect(adjBody!.to_seconds).toEqual({ seconds: Hours.fromDecimalHours('7').seconds })
  })
})

describe('PD-673 §14 — an exempt day has nothing to fill', () => {
  it('renders «معفى من البصمة» instead of hours, and says it in the tooltip too', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    const exempt = within(dayCellEl(row, DAY_EXEMPT)).getByTestId(TESTIDS.t1.cellExempt)
    expect(exempt.textContent).toBe('معفى من البصمة')
    // It is NOT a blank day: the grid must not claim there is no record where the system
    // deliberately made none.
    expect(dayCellEl(row, DAY_EXEMPT).getAttribute('title')).toContain('معفى من البصمة')
    expect(dayCellEl(row, DAY_EXEMPT).getAttribute('title')).not.toContain('بلا سجل')
  })

  it('Ctrl+D skips an exempt day and never writes to it', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    const posted: Record<string, unknown>[] = []
    serve('POST', /^\/api\/attendance\/manual$/, (_match, init) => {
      posted.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>)
      return { body: {} }
    })
    serve('POST', /^\/api\/attendance\/suggest/, {
      body: {
        department_id: DEPARTMENT_ID,
        date: cell(DAY_EXEMPT).date,
        rows: [
          {
            employment_contract_id: CONTRACT_ID,
            person_id: PERSON_ID,
            name_ar: PERSON_NAME,
            suggested_seconds: { seconds: 28800 },
            suggested_hours: '8.0',
            segments: [{ in_at: amman(8), out_at: amman(16), crosses_midnight: false }],
            reason: null,
            kind: 'عمل',
            pattern_code: null,
            source: 'segment',
            record_id: null,
          },
        ],
        total_row_count: 1,
        totals: { suggested_seconds: { seconds: 28800 }, with_suggestion: 1, without_suggestion: 0 },
      },
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, DAY_EXEMPT), { key: 'd', ctrlKey: true })
    await waitFor(() => {
      expect(screen.getByText(/عُبِّئت|لا يوجد اقتراح/), 'the fill reported what it did').toBeTruthy()
    }, { timeout: 500 })
    expect(posted, 'an exempt day is not fingerprinted — there is nothing to fill').toHaveLength(0)
  })
})

describe('PD-673 R5 — Ctrl+D accepts the roster’s SEGMENTS, not its hours', () => {
  it('posts the suggested segments with accepted_suggestion, and never `seconds`', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    const posted: Record<string, unknown>[] = []
    serve('POST', /^\/api\/attendance\/manual$/, (_match, init) => {
      posted.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>)
      return { body: {} }
    })
    serve('POST', /^\/api\/attendance\/suggest/, {
      body: {
        department_id: DEPARTMENT_ID,
        date: cell(5).date,
        rows: [
          {
            employment_contract_id: CONTRACT_ID,
            person_id: PERSON_ID,
            name_ar: PERSON_NAME,
            suggested_seconds: { seconds: 28800 },
            suggested_hours: '8.0',
            segments: [{ in_at: amman(8), out_at: amman(16), crosses_midnight: false }],
            reason: null,
            kind: 'عمل',
            pattern_code: null,
            source: 'segment',
            record_id: null,
          },
        ],
        total_row_count: 1,
        totals: { suggested_seconds: { seconds: 28800 }, with_suggestion: 1, without_suggestion: 0 },
      },
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, 5), { key: 'd', ctrlKey: true })
    await waitFor(() => expect(posted).toHaveLength(1), { timeout: 500 })
    expect(posted[0]!.segments, 'the fill writes the periods the suggestion named').toEqual([
      { in_at: '08:00', out_at: '16:00' },
    ])
    expect(posted[0]!.accepted_suggestion, '§2.10: accepting the suggestion is the payload').toBe(true)
    expect(posted[0]!.seconds, 'a fill that wrote seconds would record a day nobody ever saw').toBeUndefined()
  })

  it('a NULL suggestion says WHY in Arabic rather than a bare «لا يوجد اقتراح»', async () => {
    serve('GET', /^\/api\/attendance\/grid/, { body: segmentGridResponse() })
    serve('POST', /^\/api\/attendance\/suggest/, {
      body: {
        department_id: DEPARTMENT_ID,
        date: cell(5).date,
        rows: [
          {
            employment_contract_id: CONTRACT_ID,
            person_id: PERSON_ID,
            name_ar: PERSON_NAME,
            suggested_seconds: null,
                      segments: null,
            reason: 'rest_day',
            kind: 'راحة',
            pattern_code: null,
            source: 'segment',
            record_id: null,
          },
        ],
        total_row_count: 1,
        totals: { suggested_seconds: { seconds: 0 }, with_suggestion: 0, without_suggestion: 1 },
      },
    })
    mount()
    await chooseOption(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_ID), { timeout: 500 })

    fireEvent.keyDown(dayCellEl(row, 5), { key: 'd', ctrlKey: true })
    const toast = await waitFor(() => screen.getByText(/لا يوجد اقتراح/), { timeout: 500 })
    expect(toast.textContent).toBe('لا يوجد اقتراح — يوم راحة في الجدول')
    expect(toast.textContent, 'the closed-list key is never rendered').not.toContain('rest_day')
  })
})
