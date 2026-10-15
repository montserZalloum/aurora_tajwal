import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  CleaningState,
  ManualPairResult,
  PairConfidence,
  PairingMethod,
  PersonListRow,
  PunchDayEventRow,
  PunchListResponse,
  PunchPairRow,
  PunchState,
  UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import {
  replacePunchPairSchema,
  resolveSegmentConflictSchema,
  type ReviewQueueItemRow,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import type { ReasonCodeRow } from '../../src/api/identity'
import T06PunchInspector from '../../src/pages/attendance/T06PunchInspector'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-6 «فاحص البصمات» (`docs/screens.md:104`: "Raw punches for a person/day, pairing
 * decisions, exact seconds, the repair applied and by whom") — prototype-only today
 * (`T06PunchInspector.tsx`, LANDED, owned by **P3-T16** — `tasks.md:96`: "Wire T-4,
 * T-5, T-6 … import progress via SSE; manual pairing with reason"). This task
 * (P3-T03b, wave 10) writes the file; T16 makes it green.
 *
 * ## The case this file exists to prove — gate.md §3 item 3, the phase's signature pair
 *
 * `gate.md:135` (manual walkthrough, verbatim): *"T-6: open ناجح 2026-07-31; the LTR
 * 24 h timeline shows in 17:44 → out 06:00 next day, exact seconds, one pair on 31
 * July."* Every clause is load-bearing and each has a server-side proof already
 * landed that this file does NOT re-run:
 *
 *   **LTR inside an RTL page** is `app/AGENTS.md:28-29`'s design law ("the day axis
 *   stays LTR … day 1 is leftmost and ascends rightwards"), not a preference.
 *
 *   **ONE PAIR, on 31 July** is `BR-5` (`requirements.md:295`, `PRD.md:458`): "all
 *   hours of a midnight-crossing shift → first-entry date, across month ends." The
 *   worked example is ناجح himself — `requirements.md:497`'s C3 row and
 *   `punch.ts:476-477`'s own doc comment on `listPunchesQuerySchema` state it in the
 *   same words: *"a 31-07 17:44 → 01-08 06:00 shift answers on 31 July, and asking
 *   for 1 August must not return half of it."* `punch.ts:784` names ناجح a second
 *   time, inside `PunchPairRow.crosses_midnight`'s own doc comment. The SERVER proof
 *   that this is exactly one `punch_pair` row, with `entry_date = '2026-07-31'` and
 *   `duration_seconds = 44160`, is `api/test/cases/c/c3-midnight-month-crossing.spec.ts`
 *   (landed wave 2, `:261-263`) — this file owns the RENDERING, which is where a
 *   night shift most often gets split back into two (a naive per-calendar-day
 *   grouping of the raw punches would show a dangling in-punch on 31 July and a
 *   dangling out-punch on 1 August, exactly the bug `BR-5` exists to forbid).
 *
 *   **EXACT SECONDS.** `NAJEH_MONTH_CROSSING` (`api/test/fixtures/corpus/index.ts:
 *   459-465`, VERIFIED at that line range) is `{ biotime_id: '10', in: { date:
 *   '2026-07-31', time: '17:44' }, out: { date: '2026-08-01', time: '06:00' },
 *   entry_date: '2026-07-31', duration_seconds: 44_160 }`. That module is API-side
 *   (`api/test/fixtures/corpus`) and a screen spec may not import it (brief), so the
 *   numbers below are typed in BY HAND from that citation, never computed here — the
 *   17:44→06:00 gap is 6h16m + 6h00m = 44,160s, and nothing in this file performs
 *   that addition; it is quoted, the same way `c3`'s own fixture quotes it rather
 *   than deriving it from a `Date` subtraction.
 *
 * ## The cleaning story — spec.md §2.5, surfaced where a human reads it
 *
 * `no-silent-cleaning.spec.ts` (landed wave 2, `gates/p3/no-silent-cleaning.spec.ts:
 * 28-37`) is the SERVER invariant: no `punch_event` leaves `kept` without a
 * `cleaning_action` row naming the rule, and — the fact this file's fixture leans
 * on — `punch_event.cleaning_state`'s three-value CHECK (`enums.ts:87-88`) means
 * only TWO of the eight `CLEANING_RULES` ever move a punch OUT of `kept`
 * (`same_state_duplicate` → `collapsed_duplicate`, `noise_pair` → `discarded_noise`,
 * `enums.ts:91-101`), so `cleaning_state` alone already names which rule touched a
 * punch — no second lookup is needed for "why". `spec.md`'s whole point (§2.5,
 * `:275`) is that cleaning is never silent; an inspector that shows only the two
 * punches that survived has gone silent again at the very last step. This file
 * builds ONE day with all five of ناجح's punches — the two that form the real pair,
 * one same-state duplicate (17:46, two minutes after the real 17:44 check-in, inside
 * the 3-minute window) and one noise pair (12:03 → 12:04:30, inside the 5-minute
 * window) — and asserts the three discarded/collapsed ones stay VISIBLE, distinctly
 * marked from a kept punch and from EACH OTHER (two different reasons), and never
 * shown as the server's raw English enum value (`collapsed_duplicate`,
 * `discarded_noise`, `same_state_duplicate`, `noise_pair` — mirroring
 * `a09.spec.tsx`'s "never leaks the raw enum" test for rule-set status words).
 * `include_cleaned=true` (`punch.ts:479-487`'s own doc: "off by default … a
 * supervisor checking a man's day should not have to know which of six identical
 * 06:01 rows the engine kept. On, they are the evidence trail.") is asserted as the
 * query T-6 must send, because T-6 IS that supervisor's screen.
 *
 * ## Manual pairing — PD-135, and the distinction the brief names explicitly
 *
 * `manual_pair` (`enums.ts:129-138`) is the value a `POST /api/punches/pair`
 * (`punch.ts:850-869`'s `manualPairSchema`) writes when a supervisor joins TWO
 * EXISTING punch events by hand (`in_event_id` + `out_event_id`, both real ids).
 * `manual` is a DIFFERENT thing — PD-12/PD-108's typed from-to ENTRY with no punches
 * behind it at all (`POST /api/attendance/manual`). This file's manual-pairing test
 * uses two schema-valid unpaired punches (not ناجح's — PD-135 is a general
 * mechanism, not a corpus fact, so tying it to the corpus fixture would claim a
 * precision the mechanism does not need) and asserts the request goes to
 * `/api/punches/pair` with both event ids present and `out_at` absent — the
 * `manualPairSchema.superRefine` (`punch.ts:860-868`) shape for "two real events",
 * never `/api/attendance/manual`.
 *
 * ## The fetch stub (PD-164 / A.6 — no msw, no shared support file)
 *
 * `vi.stubGlobal('fetch', …)`, built fresh per test, exactly as the landed page
 * specs already do (`a09.spec.tsx:27-29`, `t03.spec.tsx:80-86` — re-verified at
 * this range; t03 is a sibling wave-10 file still being edited concurrently by
 * its own lane while this file was written, and had already moved once, from
 * `:64-68`, by the time this citation was checked). The component is
 * imported directly; `app/src/api/attendance.ts` does not exist and is never
 * imported (it would break `pnpm typecheck` — `a08.spec.tsx:77-79`).
 *
 * Every stub payload is typed against the REAL contracts (`@tajwal/contracts`),
 * never against `spec.md` §4's prose (R-24 / PD-159, `DECISIONS.md:367`) — and this
 * endpoint is one more instance of the prose's own omission: `spec.md:435` writes
 * `GET /punches?person=&date=` and `POST /punches/pair` with no `/api` prefix, the
 * same slip PD-159 already names across the mismatch/travel-matrix/sync-outbox rows.
 * Every path below starts `/api` (CONVENTIONS §4, `bootstrap.ts:26`'s
 * `app.setGlobalPrefix('api')`).
 *
 * ## Money / Hours — one deliberate omission, and why
 *
 * `duration_seconds` and `totals.device_time` are asserted as the exact integers the
 * contract carries (44,160 for ناجح's pair) — never recomputed. What this file does
 * NOT assert is a formatted "hours" string for the day-span KPI the prototype
 * already shows ("امتداد اليوم"): `Hours` (`money.ts:215-311`) has no display
 * method — `toDecimalHours()` returns an exact `Decimal`, and turning that into the
 * "12.3"-style string `Num kind="hours"` needs (`Num.tsx:29`'s `fmtHours`, a plain
 * `.toFixed(1)` on a JS number) is a display-rounding choice the app layer makes,
 * not something `packages/contracts` fixes — and reproducing it here would mean
 * doing the very JS-number rounding this brief forbids, or inventing a convention
 * P3-T16 has not chosen yet. Asserting it would risk asserting a number this file
 * computed rather than one the corpus or the contract states (CONVENTIONS §5).
 *
 * ## Timezone — inherited from the host, not pinned (REWORK, non-blocking note)
 *
 * `app/vitest.config.ts` sets no `TZ` and there is no setup file, so jsdom's clock
 * reads the HOST's zone. Every `toContain('17:44')` / `toContain('06:00')` in this
 * file therefore depends on that host rendering ناجح's `+03:00` instants as local
 * 17:44/06:00 — true here and on any Asia/Amman runner, but a UTC runner would see
 * a component that formats `punched_at` in the wall-clock zone (CONVENTIONS §3 says
 * it should: Asia/Amman, always, regardless of the runner) render 14:44/03:00
 * instead, and every clock-time assertion here would fail for a reason that is NOT
 * missing UI behaviour. This is a note for whichever CI config the wiring lane
 * (P3-T16) runs under, not a defect this file can fix by itself — pinning `TZ`
 * belongs in `vitest.config.ts` or a setup file, and this file may not write one
 * (PD-164 / A.6: "no shared support file").
 *
 * ## Boundaries — what this file does NOT re-prove or invent
 *
 * `crosses_midnight: true` is set on `NAJEH_PAIR` because it is what
 * `PunchPairRow.crosses_midnight` (`punch.ts:773-790`, re-verified at this range)
 * and the corpus fact both require for structural accuracy — but no assertion
 * below reads it. `spec.md` and `gate.md`
 * fix WHERE the shift's hours land (31 July, one pair, BR-5 — asserted above) and
 * exactly how many SECONDS it lasted (44160 — asserted above); neither fixes what
 * a "the 06:00 punch is really the next calendar day" marker looks like on
 * screen, and no contract, corpus fact or landed sibling spec does either. Adding
 * one here would mean inventing a rendering convention P3-T16 has not chosen, the
 * same over-reach this section's audit-log paragraph below already declines — so
 * the "out 06:00 NEXT DAY" half of gate.md §3 item 3 stays proven only
 * server-side, by `c3-midnight-month-crossing.spec.ts:263`'s own
 * `expect(najehPairs[0]?.crosses_midnight).toBe(true)` (re-verified at that line),
 * until a screen convention for showing it exists to test against.
 *
 * The pairing ALGORITHM (`spec.md` §2.6, PD-134's oldest-pending rewrite) and its
 * exact counts belong to `c3-midnight-month-crossing.spec.ts` and the other
 * case-C files; this file only renders one pair the server already decided on.
 * `spec.md:467`'s "repair history from the audit endpoint" is NOT asserted here —
 * no audit-log HTTP contract exists anywhere in `packages/contracts` for this
 * screen (no route in `spec.md` §4's table, no `AuditEventRow` type), and inventing
 * one would be exactly the "a shape a wiring lane must then guess at" PD-145 warns
 * against; this file's manual-pairing test instead asserts the repair reaches the
 * server through `POST /api/punches/pair`'s own response, which needs no second
 * endpoint. Import progress over SSE (`spec.md:466`, T-5's territory) is not this
 * screen's job and is not touched. Identity resolution and the employee search box
 * are not exercised — the corpus fixes ناجح's `biotime_id` (10), not an internal
 * `person` id, and the query's `person` param is asserted only to be PRESENT
 * (`punch.ts:480`), never to equal a value this file would have to invent.
 *
 * ## P3-T16 edit — the toolbar catalogue fixtures (PD-286, `DECISIONS.md:572`)
 *
 * `mount()` now serves `GET /persons` (one `PersonListRow`, `id: NAJEH_PERSON_ID`,
 * `master_job_number: '10'`, `name_ar: 'ناجح'` — the «الموظف» select's own source, first
 * row pre-selected) and `GET /reason-codes` (one `ReasonCodeRow`, `id: 'RC-01'`, domain
 * `attendance_correction` — the id is an OPAQUE STRING this file invented for the fixture,
 * not a corpus fact; the manual-pairing tests below already document «سبب التعديل»
 * resolving to it as the picker's first, pre-selected row). No assertion below moved —
 * every test still gates on the wired `GET /api/punches` request, exactly as before; the
 * two new routes exist only so that request can fire at all once T-6 also reads the
 * server-backed «الموظف» و«سبب التعديل» pickers instead of `packages/seed-data`. No test
 * in this file drives the «الموظف» select itself (see the Boundaries section above), so no
 * async `chooseOption`-style helper is needed here — `waitForPunchesRequest` already waits
 * long enough for both catalogue reads to land before any select/click that would need one.
 */

// ── the screen under test ────────────────────────────────────────────────────

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T6 = screenDef('T-6')

// ── the fetch stub (PD-164 / A.6) ────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
/** The call being answered, so a route can VALIDATE the body it was sent (PD-673: the new
 *  acts are checked against the contracts schema, and a deprecated arm must 422). */
type Call = { method: string; url: string; init: RequestInit }
type Route = { method: string; path: RegExp; reply: Reply | ((call: Call) => Reply) }

let routes: Route[] = []
let calls: Call[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  // G-12: the screen opens on today (Asia/Amman). Pin today inside the seeded August so the
  // fixtures below that rely on the opening day stay on 2026-08-18. Only `Date` is faked.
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
      // A response FACTORY, not a shared response — a body stream can be consumed
      // once (`app/test/api-client.spec.ts`).
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this file answers that request — returned as an envelope, not
    // thrown, so an unhandled route shows up in the failure message.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t06.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  serve('GET', /^\/api\/punches\/unresolved(\?|$)/, () => ({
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
    } satisfies UnresolvedPunchListResponse,
  }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

const PUNCHES_PATH = /^\/api\/punches(\?|$)/
const UNRESOLVED_PATH = /^\/api\/punches\/unresolved(\?|$)/
const PAIR_PATH = /^\/api\/punches\/pair$/

function punchesRequestsFor(date: string) {
  return callsTo('GET', PUNCHES_PATH).filter(
    (call) => new URL(call.url, 'http://localhost').searchParams.get('date') === date,
  )
}

/**
 * Every assertion below is gated on the wired GET actually happening — exactly like
 * `t03.spec.tsx:296-304`'s `waitForGridRequest`. Today it never does (the component
 * reads `packages/seed-data` via `buildPunches(jobNo, date)`, `T06PunchInspector.tsx:
 * 114`, and never calls `fetch`), so this is where every test in this file is red:
 * at the network boundary, before its own more specific claim is even reached.
 */
async function waitForPunchesRequest(date: string): Promise<void> {
  await waitFor(() =>
    expect(
      punchesRequestsFor(date).length,
      `T-6 never asked for GET /api/punches?date=${date} — it is still building the ` +
        'timeline from packages/seed-data (buildPunches(jobNo, date), T06PunchInspector.tsx:114)',
    ).toBeGreaterThan(0),
  )
}

function mount(entry = T6.path) {
  // PD-286: the wired toolbar's catalogue, served BEFORE render — `serve` unshifts, so
  // these land AHEAD of the routes a test registered before calling mount().
  serve('GET', /^\/api\/persons(\?|$)/, { body: { rows: [NAJEH_PERSON_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <T06PunchInspector screen={T6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The date field is a native `<input type="date">` (T06PunchInspector.tsx:192-194) — one on the page. */
function dateInput(): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>('input[type="date"]')
  if (!el) throw new Error('no date input on the page')
  return el
}

/**
 * A `<Select>` located by its `<Field label=…>` text (`Field` gives the `<label>` no
 * `htmlFor`, so `getByLabelText` cannot find it — `Field.tsx:14-25`). Scoped to the
 * label's own wrapping `<div>` so "بصمة الدخول" cannot resolve the "بصمة الخروج"
 * select sitting in a sibling `Field` two lines below it.
 */
/**
 * ASYNC (P3-T16 edit — the header's own note: "make that helper await it"): the manual-
 * pairing selects' own OPTIONS come from `GET /api/punches` (in/out candidates) or
 * `GET /api/reason-codes`, and `waitForPunchesRequest` only waits for the REQUEST to have
 * been SENT, never for its response to have rendered — a `fireEvent.change` against a real
 * value before the matching `<option>` exists sets the underlying `<select>` back to '' per
 * the HTML spec ("if none of the option elements have that value, set value to the empty
 * string"), which is indistinguishable from an operator who chose nothing. Waiting for at
 * least one REAL (non-placeholder) option closes that race for every caller of this helper.
 */
async function selectNear(labelText: string): Promise<HTMLSelectElement> {
  return waitFor(() => {
    const label = screen.getByText(labelText)
    const field = label.closest('div')
    const select = field?.querySelector('select')
    if (!select) throw new Error(`no <select> found near the "${labelText}" label`)
    if (select.querySelectorAll('option[value]:not([value=""])').length === 0) {
      throw new Error(`the <select> near "${labelText}" has no real option yet — its catalogue is still loading`)
    }
    return select as HTMLSelectElement
  })
}

function punchRowFor(marker: string): HTMLElement {
  const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => (r.textContent ?? '').includes(marker))
  if (!row) {
    throw new Error(`no punch row mentions "${marker}" — the cleaning story went silent again`)
  }
  return row as HTMLElement
}

// ── the fixture: every column of `PunchEventRow` (punch.ts:414-465), defaulted ──

const TEST_DEVICE_SERIAL = 'TEST-DEVICE-01'

function punch(
  id: string,
  punchedAt: string,
  punchState: PunchState,
  cleaningState: CleaningState,
  entryDateProvisional: string,
  personId: string,
): PunchDayEventRow {
  return {
    id,
    punched_at: punchedAt,
    legal_entity_id: 'TAJWAL',
    import_batch_id: 'BATCH-TEST-1',
    source_row_no: null,
    device_serial: TEST_DEVICE_SERIAL,
    device_name: null,
    raw_badge: 'BADGE-TEST',
    punch_state: punchState,
    work_code: null,
    work_code_alias: null,
    temperature: null,
    mask: null,
    data_source: null,
    person_id: personId,
    resolution_status: 'resolved',
    resolution_reason: null,
    foreign_evidence: null,
    entry_date_provisional: entryDateProvisional,
    cleaning_state: cleaningState,
    created_at: punchedAt,
    paired: false,
  }
}

// ── ناجح's day: gate.md §3 item 3 / c3's own fixture, typed by hand (see header) ──

const NAJEH_PERSON_ID = 'TEST-PERSON-NAJEH'

/** PD-286's toolbar-catalogue fixtures — see the header's "P3-T16 edit" note. */
const NAJEH_PERSON_ROW: PersonListRow = {
  id: NAJEH_PERSON_ID,
  master_job_number: '10',
  name_ar: 'ناجح',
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
  name_ar: 'سبب اختبار T-6',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2020-01-01T00:00:00+03:00',
  retired_at: null,
}

const NAJEH_DATE = '2026-07-31'
const NAJEH_IN_ID = 'EVT-NAJEH-IN'
const NAJEH_OUT_ID = 'EVT-NAJEH-OUT'
const NAJEH_DUP_ID = 'EVT-NAJEH-DUP'
const NAJEH_NOISE_IN_ID = 'EVT-NAJEH-NOISE-IN'
const NAJEH_NOISE_OUT_ID = 'EVT-NAJEH-NOISE-OUT'

const NAJEH_IN_AT = '2026-07-31T17:44:00+03:00'
const NAJEH_OUT_AT = '2026-08-01T06:00:00+03:00' // NAJEH_MONTH_CROSSING.out (corpus/index.ts:462)
const NAJEH_DUP_AT = '2026-07-31T17:46:00+03:00' // 2 min after the real check-in — inside the 3-min same-state window (spec.md:268)
const NAJEH_NOISE_IN_AT = '2026-07-31T12:03:00+03:00'
const NAJEH_NOISE_OUT_AT = '2026-07-31T12:04:30+03:00' // 90s later — inside the 5-min noise window (spec.md:269)

/** corpus/index.ts:459-465, `NAJEH_MONTH_CROSSING.duration_seconds` — quoted, not computed (see header). */
const NAJEH_DURATION_SECONDS = 44_160

const NAJEH_ROWS: PunchDayEventRow[] = [
  punch(NAJEH_NOISE_IN_ID, NAJEH_NOISE_IN_AT, 'check_in', 'discarded_noise', NAJEH_DATE, NAJEH_PERSON_ID),
  punch(NAJEH_NOISE_OUT_ID, NAJEH_NOISE_OUT_AT, 'check_out', 'discarded_noise', NAJEH_DATE, NAJEH_PERSON_ID),
  punch(NAJEH_IN_ID, NAJEH_IN_AT, 'check_in', 'kept', NAJEH_DATE, NAJEH_PERSON_ID),
  punch(NAJEH_DUP_ID, NAJEH_DUP_AT, 'check_in', 'collapsed_duplicate', NAJEH_DATE, NAJEH_PERSON_ID),
  // BR-5: entry_date_provisional stays 31 July even though punched_at falls on 1 August.
  punch(NAJEH_OUT_ID, NAJEH_OUT_AT, 'check_out', 'kept', NAJEH_DATE, NAJEH_PERSON_ID),
]

const NAJEH_PAIR: PunchPairRow = {
  id: 'PAIR-NAJEH-0731',
  legal_entity_id: 'TAJWAL',
  in_event_id: NAJEH_IN_ID,
  in_event_punched_at: NAJEH_IN_AT,
  out_event_id: NAJEH_OUT_ID,
  out_event_punched_at: NAJEH_OUT_AT,
  in_at: NAJEH_IN_AT,
  out_at: NAJEH_OUT_AT,
  entry_date: NAJEH_DATE,
  duration_seconds: NAJEH_DURATION_SECONDS,
  // PD-673 §14: the concurrency token `POST /punches/pairs/{id}/replace` demands. A screen
  // cannot invent one, so the read carries it. Deliberately NOT 1: a fixture whose version
  // happens to be 1 would let a hardcoded `expected_version: 1` pass this file's assertion,
  // so the red proof for that assertion would be a lie.
  version: 7,
  crosses_midnight: true,
  pairing_method: 'state_machine' as PairingMethod,
  // PD-673 R1: the WHO VOUCHES column, beside `pairing_method`'s HOW.
  origin: 'device' as const,
  confidence: 'machine' as PairConfidence,
  person_id: NAJEH_PERSON_ID,
  employment_contract_id: 'CT-NAJEH-1',
  import_batch_id: 'BATCH-TEST-1',
  review_item_id: null,
  reason_code_id: null,
  reason_code: null,
  reason_name_ar: null,
  note: null,
  created_by: null,
  created_by_name_ar: null,
  created_at: NAJEH_OUT_AT,
}

function najehResponse(): PunchListResponse {
  return {
    rows: NAJEH_ROWS,
    total_row_count: NAJEH_ROWS.length,
    totals: {
      kept: 2,
      collapsed_duplicate: 1,
      discarded_noise: 2,
      unpaired: 0,
      // punch.ts:507-508: "Σ of the day's closed pairs, EXACT" — the ONE pair's own
      // duration, never a first-punch-to-last-punch span over all five rows (which
      // would run from the 12:03 noise-in to the 06:00 out-punch, ~18h).
      device_time: { seconds: NAJEH_DURATION_SECONDS },
    },
    pairs: [NAJEH_PAIR],
    // PD-673 R9: ناجح is an ordinary attendance-based day, so his day's exempt verdict is
    // present and `false`. The field is never omitted — an absent row and a `false` row are
    // different claims, and only the server may make either.
    contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
  }
}

// ── grain: the correct endpoint, the correct params ──────────────────────────

describe('T-6 asks GET /api/punches for the selected person and day (spec.md §5, punch.ts:467-489)', () => {
  it('asks for the day chosen on the toolbar, not the prototype\'s fixed 2026-08-18 default', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)

    const [call] = punchesRequestsFor(NAJEH_DATE)
    const url = new URL(call!.url, 'http://localhost')
    expect(url.pathname, 'GET /punches must carry the /api prefix (CONVENTIONS §4, R-24/PD-159)').toBe(
      '/api/punches',
    )
    // `person` is required (punch.ts:480) — asserted present, never equal to an
    // invented value: the corpus fixes ناجح's biotime_id, not this app's internal
    // person id (see header's boundaries section).
    expect(url.searchParams.has('person'), 'the punches request carries no person= at all').toBe(true)
  })

  it('requests include_cleaned=true — T-6 is exactly the screen the flag\'s default was written against', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)

    // punch.ts:482-486: "a supervisor checking a man's day should not have to know
    // which of six identical 06:01 rows the engine kept. On, they are the evidence
    // trail." A punch inspector that leaves this at its false default cannot ever
    // show the collapsed/discarded punches at all — the cleaning-story tests below
    // would be unwritable against it.
    const [call] = punchesRequestsFor(NAJEH_DATE)
    const url = new URL(call!.url, 'http://localhost')
    expect(
      url.searchParams.get('include_cleaned'),
      'T-6 requested the day without include_cleaned=true and would only ever see the kept punches',
    ).toBe('true')
  })
})

// ── gate.md §3 item 3: one pair, on 31 July, LTR, from the server's own instants ──

describe('ناجح 2026-07-31 renders as ONE pair, LTR, from the server\'s pair — never re-derived (BR-5)', () => {
  it('shows exactly one pairing decision, carrying both 17:44 and 06:00, never two half-shifts', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)

    // T06PunchInspector.tsx:250-263 renders one "لماذا هذا الاقتران؟" trace toggle
    // per SYSTEM pair. The stub carries `rows` for all FIVE of the day's punches
    // (two real + one duplicate + a noise pair) but `pairs` for exactly ONE — a
    // component still re-deriving pairs locally from `rows` (buildPairs) rather
    // than rendering `response.pairs` verbatim would produce more than one trace
    // toggle here, which is exactly the "split back into two" risk this file exists
    // to catch.
    const toggles = await waitFor(() => {
      const found = screen.getAllByRole('button', { name: /لماذا هذا الاقتران؟/ })
      if (found.length === 0) throw new Error('no pairing decision rendered at all')
      return found
    })
    expect(toggles, 'ناجح\'s night shift rendered as more than one pair — BR-5 says one').toHaveLength(1)

    // The toggle's own bordered container (the div two levels above it,
    // T06PunchInspector.tsx:250-251) is the whole pairing-decision block; both the
    // in and the out time must be inside the SAME one.
    const block = toggles[0]!.parentElement?.parentElement
    if (!block) throw new Error('the pairing toggle has no enclosing block')
    expect(block.textContent, 'the pair block does not show the 17:44 check-in').toContain('17:44')
    expect(block.textContent, 'the pair block does not show the 06:00 check-out').toContain('06:00')

    // app/AGENTS.md:28-29 — the day axis (and this timeline) stays LTR inside the
    // RTL page; a night shift is exactly the case that gets mirrored into the
    // morning if this is ever dropped while wiring the timeline to server data.
    // Scoped to the LTR container itself, not `document.body` — an unscoped query
    // only proves an LTR element exists SOMEWHERE on the page, not that the
    // timeline carrying ناجح's night shift is the one that is LTR. (A pixel-level
    // "17:44 sits left of 06:00" check would say more still, but would pin down
    // marker markup the wiring lane has not written yet — REWORK per the rework
    // brief's non-blocking note; this is the "at minimum" floor it names.)
    const timelines = document.querySelectorAll('[dir="ltr"]')
    expect(
      timelines,
      'expected exactly one LTR container on the page (the 24-hour timeline) — found none or more than one',
    ).toHaveLength(1)
    const timeline = timelines[0]!
    expect(timeline.textContent, 'the LTR timeline container does not carry the 17:44 check-in').toContain('17:44')
    expect(timeline.textContent, 'the LTR timeline container does not carry the 06:00 check-out').toContain('06:00')
  })

  it('states the exact duration the server computed (44,160s) — never a value the screen re-derives', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)

    const toggles = await waitFor(() => {
      const found = screen.getAllByRole('button', { name: /لماذا هذا الاقتران؟/ })
      if (found.length === 0) throw new Error('no pairing decision rendered at all')
      return found
    })
    const block = toggles[0]!.parentElement?.parentElement
    if (!block) throw new Error('the pairing toggle has no enclosing block')

    // punch.ts:766-768: duration_seconds is "NOT generated — the writer supplies
    // it" and "a service that rounds on the way in is rejected" (re-verified at
    // this range — REWORK: the file previously cited :772, which is only the bare
    // `duration_seconds: number | null` field declaration with no quoted text on
    // it; the quote itself sits three lines above). `Hours` (money.ts:215-311) has
    // no display method of its own (see this file's own "Money / Hours" section
    // above) and no thousands-formatted "hours" string is fixed by any contract or
    // corpus fact — so the exact SECONDS integer is the ONLY value this file may
    // demand, and it must be demanded UNCONDITIONALLY, not as one arm of an "or"
    // whose other arm (the 17:44/06:00 clock times) the previous test already
    // guarantees on its own. REWORK: the prior version of this test read
    // `/44160|44,160/.test(bodyText) || (bodyText.includes('17:44') &&
    // bodyText.includes('06:00'))` against `document.body` — a tautology, since
    // the second arm can never be false once the previous test passes, so 44160
    // was never actually required anywhere, and P3-T16 rendering only the
    // re-derived `pr.spanHours` (T06PunchInspector.tsx:259, "12.3"-style hours,
    // untouched by wiring the GET) would satisfy it while leaving the corpus's
    // exact-seconds fact unguarded. Fixed: one unconditional match, scoped to the
    // pairing-decision block (not `document.body`) so a 44160 printed elsewhere on
    // the page cannot satisfy it either; the character class allows a thousands
    // separator (plain comma or the Arabic one, ٬) but not a rounded/re-derived
    // number in its place.
    expect(
      block.textContent,
      'the pairing decision does not state the exact 44160-second duration anywhere in its own block',
    ).toMatch(/44[,٬]?160/)
  })
})

// ── the cleaning story stays visible after wiring (spec.md §2.5) ─────────────

describe('the cleaning story: kept, collapsed and discarded punches all stay visible and distinctly named', () => {
  async function renderNajehDay() {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)
    await waitFor(() => screen.getAllByRole('button', { name: /لماذا هذا الاقتران؟/ }))
  }

  it('renders all five punches of the day, not only the two that survived cleaning', async () => {
    await renderNajehDay()

    // DataTable's footer (`DataTable.tsx:141-144`) states "الإجمالي عن N بصمة" for
    // whatever `rows` it was given — INV-9's row-count discipline applied to the
    // punches themselves. If the screen filtered to `cleaning_state === 'kept'`
    // before handing rows to the table, this would read 2, not 5.
    const bodyText = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(
      bodyText,
      'the raw-punches footer does not state 5 — a collapsed or discarded punch was dropped before rendering',
    ).toMatch(/الإجمالي عن\s*5\s*بصمة/)

    // Each of the three non-kept punches' own exact time is on screen somewhere —
    // "visible", the first half of the brief's "VISIBLE and NAMED".
    expect(bodyText, 'the collapsed-duplicate punch (17:46) is not shown').toContain('17:46')
    expect(bodyText, 'the discarded noise-pair in-punch (12:03) is not shown').toContain('12:03')
    expect(bodyText, 'the discarded noise-pair out-punch (12:04) is not shown').toContain('12:04')
  })

  it('marks the collapsed and discarded punches differently from a kept one, and from each other', async () => {
    await renderNajehDay()

    // "NAMED": no-silent-cleaning.spec.ts:28-37 establishes that cleaning_state
    // alone already identifies the rule (only two of eight rules ever move a punch
    // out of `kept`), so a same-state duplicate and a noise-pair discard are two
    // DIFFERENT reasons and must not look identical to each other, nor to a plain
    // kept punch — mirroring a12.spec.tsx's "tints the two differently (DS-24)"
    // test for the same underlying DataTable row-tone mechanism
    // (T06PunchInspector.tsx:245 already uses `rowTone` keyed on the punch's state).
    const kept = punchRowFor('17:44')
    const collapsed = punchRowFor('17:46')
    const noiseIn = punchRowFor('12:03')
    const noiseOut = punchRowFor('12:04')

    expect(
      collapsed.className,
      'a collapsed-duplicate punch renders identically to a plain kept one',
    ).not.toBe(kept.className)
    expect(
      noiseIn.className,
      'a discarded-noise punch renders identically to a plain kept one',
    ).not.toBe(kept.className)
    expect(
      collapsed.className,
      'a same-state duplicate and a noise-pair discard are two different reasons and must not render the same way',
    ).not.toBe(noiseIn.className)
    // The two halves of ONE noise pair share ONE reason and should be marked alike.
    expect(noiseIn.className, 'the two punches of the same noise pair are marked inconsistently').toBe(
      noiseOut.className,
    )
  })

  it('never shows the server\'s raw English cleaning vocabulary verbatim', async () => {
    await renderNajehDay()

    // Mirrors a09.spec.tsx:488-517's "never leaks the raw enum" test: `enums.ts`'s
    // stored values here (`collapsed_duplicate`, `discarded_noise`,
    // `same_state_duplicate`, `noise_pair`) are English snake_case, unlike
    // `SOURCE_FLAGS`/`DAY_KINDS` (`enums.ts:13-17`), which ARE Arabic and are meant
    // to render as-is — these are not, and a supervisor's screen showing them
    // untranslated would be the raw-enum leak in a new place.
    const bodyText = document.body.textContent ?? ''
    for (const raw of ['collapsed_duplicate', 'discarded_noise', 'same_state_duplicate', 'noise_pair']) {
      expect(bodyText, `"${raw}" is shown to the user instead of an Arabic label`).not.toContain(raw)
    }
  })
})

// ── manual pairing needs a reason and writes manual_pair, never manual (PD-135) ──

describe('manual pairing of two existing punches writes manual_pair with a reason (PD-135)', () => {
  const UNPAIRED_DATE = '2026-08-18' // the pinned business today — the screen's opening day (G-12)
  const UNPAIRED_PERSON_ID = 'TEST-PERSON-UNPAIRED'
  const UNPAIRED_IN_ID = 'EVT-UNPAIRED-IN'
  const UNPAIRED_OUT_ID = 'EVT-UNPAIRED-OUT'
  const UNPAIRED_IN_AT = '2026-08-18T08:02:00+03:00'
  const UNPAIRED_OUT_AT = '2026-08-18T20:15:00+03:00'

  const UNPAIRED_IN = punch(UNPAIRED_IN_ID, UNPAIRED_IN_AT, 'check_in', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID)
  const UNPAIRED_OUT = punch(UNPAIRED_OUT_ID, UNPAIRED_OUT_AT, 'check_out', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID)

  function unpairedResponse(): PunchListResponse {
    return {
      rows: [UNPAIRED_IN, UNPAIRED_OUT],
      total_row_count: 2,
      totals: { kept: 2, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 2, device_time: { seconds: 0 } },
      pairs: [],
      // PD-673 R9: ناجح is an ordinary attendance-based day. The exempt note must be ABSENT
      // here, so the field is present and `false` rather than omitted — a missing field is an
      // absence, and this file asserts the note's absence as a fact (INV-7).
      contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
    }
  }

  const MANUAL_PAIR_RESULT: ManualPairResult = {
    pair: {
      id: 'PAIR-MANUAL-1',
      legal_entity_id: 'TAJWAL',
      in_event_id: UNPAIRED_IN_ID,
      in_event_punched_at: UNPAIRED_IN_AT,
      out_event_id: UNPAIRED_OUT_ID,
      out_event_punched_at: UNPAIRED_OUT_AT,
      in_at: UNPAIRED_IN_AT,
      out_at: UNPAIRED_OUT_AT,
      entry_date: UNPAIRED_DATE,
      duration_seconds: 43_980, // 08:02 → 20:15, quoted as a literal, not computed here
      version: 1,
      crosses_midnight: false,
      pairing_method: 'manual_pair' as PairingMethod,
      // T-6 joined two real punches the state machine could not: a REPAIR (R6), not a typed one.
      origin: 'device_repaired' as const,
      confidence: 'manual' as PairConfidence,
      person_id: UNPAIRED_PERSON_ID,
      employment_contract_id: null,
      import_batch_id: null,
      review_item_id: null,
      reason_code_id: 'RC-01',
      reason_code: 'RC-01',
      reason_name_ar: 'سبب اختبار T-6',
      note: null,
      created_by: 'TEST-SUPERVISOR',
      created_by_name_ar: 'مشرف الاختبار',
      created_at: '2026-08-18T20:16:00+03:00',
    },
    cleaning_action: {
      id: 'CA-MANUAL-1',
      import_batch_id: 'BATCH-TEST-1',
      rule: 'manual_pair',
      action: 'paired',
      parameter_value: null,
      rule_id: null,
      punch_event_ids: [UNPAIRED_IN_ID, UNPAIRED_OUT_ID],
      detail: {},
      actor_id: 'TEST-SUPERVISOR',
      at: '2026-08-18T20:16:00+03:00',
    },
    attribution: { outcome: 'attributed', record_id: 'REC-MANUAL-1' },
    record: { id: 'REC-MANUAL-1', source_flag: 'مصلح', device_seconds: 43_980, payable_seconds: 43_980 },
    resolved_review_item_ids: [],
  }

  it('posts {in_event_id, out_event_id, reason_code_id} to POST /api/punches/pair with an Idempotency-Key', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: unpairedResponse() }))
    serve('POST', PAIR_PATH, () => ({ body: MANUAL_PAIR_RESULT }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    fireEvent.change(await selectNear('بصمة الدخول'), { target: { value: UNPAIRED_IN_ID } })
    fireEvent.change(await selectNear('بصمة الخروج'), { target: { value: UNPAIRED_OUT_ID } })
    fireEvent.change(screen.getByTestId('t6-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', PAIR_PATH)
      if (posts.length === 0) {
        throw new Error(
          'no POST /api/punches/pair was sent — submitManualPair() still only calls setManualPairs() locally (T06PunchInspector.tsx:162-170)',
        )
      }
      return posts
    })

    expect(headerOf(post!.init, 'Idempotency-Key'), 'the manual-pair request carries no Idempotency-Key').toBeTruthy()
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.in_event_id, 'the in-punch chosen in the select did not reach the request body').toBe(UNPAIRED_IN_ID)
    expect(body.out_event_id, 'the out-punch chosen in the select did not reach the request body').toBe(
      UNPAIRED_OUT_ID,
    )
    expect(typeof body.reason_code_id, 'reason_code_id is not optional (punch.ts:857)').toBe('string')
    expect((body.reason_code_id as string).length, 'the id schema is z.string().min(1) (common.ts:72)').toBeGreaterThan(
      0,
    )
  })

  it('offers an unpaired next-day OUT for a real overnight repair while keeping the inspector on the IN day', async () => {
    const overnightIn = punch('EVT-NIGHT-IN', '2026-08-18T17:40:00+03:00', 'check_in', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID)
    const nextDate = '2026-08-19'
    const overnightOut = punch('EVT-NIGHT-OUT', '2026-08-19T06:36:00+03:00', 'check_out', 'kept', nextDate, UNPAIRED_PERSON_ID)
    serve('GET', PUNCHES_PATH, () => ({ body: {
      rows: new URL(calls.at(-1)!.url, 'http://localhost').searchParams.get('date') === nextDate ? [overnightOut] : [overnightIn],
      total_row_count: 1,
      totals: { kept: 1, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 1, device_time: { seconds: 0 } },
      pairs: [],
      contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
    } satisfies PunchListResponse }))
    serve('POST', PAIR_PATH, () => ({ body: MANUAL_PAIR_RESULT }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)
    await waitForPunchesRequest(nextDate)
    fireEvent.change(await selectNear('بصمة الدخول'), { target: { value: overnightIn.id } })
    fireEvent.change(await selectNear('بصمة الخروج'), { target: { value: overnightOut.id } })
    fireEvent.change(screen.getByTestId('t6-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-submit'))
    const [post] = await waitFor(() => {
      const calls = callsTo('POST', PAIR_PATH)
      if (!calls.length) throw new Error('overnight pair was not posted')
      return calls
    })
    expect(JSON.parse(String(post!.init.body))).toMatchObject({ in_event_id: overnightIn.id, out_event_id: overnightOut.id })
    expect((document.querySelector('input[type="date"]') as HTMLInputElement).value).toBe(UNPAIRED_DATE)
  })

  it('does not offer a next-day OUT already paired to an IN from the previous entry day', async () => {
    const outDate = '2026-08-19'
    const pairedOut = {
      ...punch('EVT-PAIRED-OVERNIGHT-OUT', '2026-08-19T06:36:00+03:00', 'check_out', 'kept', outDate, UNPAIRED_PERSON_ID),
      paired: true,
    }
    serve('GET', PUNCHES_PATH, () => ({ body: {
      rows: new URL(calls.at(-1)!.url, 'http://localhost').searchParams.get('date') === outDate ? [pairedOut] : [],
      total_row_count: new URL(calls.at(-1)!.url, 'http://localhost').searchParams.get('date') === outDate ? 1 : 0,
      totals: { kept: 1, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0, device_time: { seconds: 0 } },
      pairs: [],
      contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
    } satisfies PunchListResponse }))
    mount()
    fireEvent.change(dateInput(), { target: { value: outDate } })
    await waitForPunchesRequest(outDate)
    await screen.findByTitle(/06:36/)
    expect(realOptionValues(screen.getByTestId('t6-out-punch') as HTMLSelectElement), 'the OUT is already in an effective pair whose entry date is the previous day').toEqual([])
  })

  it('writes manual_pair, not manual — out_at stays absent because both punches are real events', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: unpairedResponse() }))
    serve('POST', PAIR_PATH, () => ({ body: MANUAL_PAIR_RESULT }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    fireEvent.change(await selectNear('بصمة الدخول'), { target: { value: UNPAIRED_IN_ID } })
    fireEvent.change(await selectNear('بصمة الخروج'), { target: { value: UNPAIRED_OUT_ID } })
    fireEvent.change(screen.getByTestId('t6-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', PAIR_PATH)
      if (posts.length === 0) throw new Error('no POST /api/punches/pair was sent')
      return posts
    })
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>

    // manualPairSchema's superRefine (punch.ts:860-868) refuses out_event_id and
    // out_at together — two REAL events means out_at must be absent, which is what
    // keeps this the manual_pair path (PD-135) rather than a typed from-to entry.
    expect(
      body.out_at ?? null,
      'out_at is present alongside out_event_id — this must stay the two-real-events path, not a typed check-out',
    ).toBeNull()
    // PD-135's own distinction: a supervisor joining two existing events is a
    // different act, and a different endpoint, from PD-12's typed from-to entry.
    expect(
      callsTo('POST', /\/api\/attendance\/manual$/),
      'the manual pairing form posted to /attendance/manual — that is PD-12\'s typed entry (manual), not PD-135\'s manual_pair',
    ).toHaveLength(0)
  })

  it('offers three explicit actions and sends the typed OUT as a clock — the server composes the instant', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: unpairedResponse() }))
    serve('POST', PAIR_PATH, () => ({ body: MANUAL_PAIR_RESULT }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    expect(screen.getByTestId('screen-t6')).toBeTruthy()
    expect(screen.getByTestId('t6-pair-existing').textContent).toContain('اقتران بصمتين موجودتين')
    expect(screen.getByTestId('t6-complete-out').textContent).toContain('إكمال الخروج المفقود')
    expect(screen.getByTestId('t6-complete-in').textContent).toContain('إكمال الدخول المفقود')

    fireEvent.click(screen.getByTestId('t6-complete-out'))
    fireEvent.change(await selectNear('بصمة الدخول'), { target: { value: UNPAIRED_IN_ID } })
    fireEvent.change(screen.getByTestId('t6-typed-time'), { target: { value: '06:00' } })
    fireEvent.change(screen.getByTestId('t6-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', PAIR_PATH)
      if (posts.length === 0) throw new Error('no POST /api/punches/pair was sent for typed OUT')
      return posts
    })
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.in_event_id).toBe(UNPAIRED_IN_ID)
    // PD-673 WS-D §20: the browser sends the CLOCK. Building the ISO itself is the thing
    // this change removed — a tablet's timezone knowledge is what is under suspicion when a
    // punch time is disputed, and the server owns the instant (PD-272's one composer).
    expect(body.out_at).toBe('06:00')
    expect(String(body.out_at)).not.toContain('T')
    // An out that reads EARLIER than the in already means the next day by the ordering
    // rule, so no day flag rides along: 06:00 after an 08:02 in is a real overnight shift.
    // The flag is reserved for the equal-clocks 24 h completion R1 spells out.
    expect(body.ends_next_day).toBeUndefined()
    expect(body.out_event_id).toBeUndefined()
    expect(screen.getByTestId('t6-typed-time').getAttribute('type')).toBe('time')
    await waitFor(() => expect(document.body.textContent).toContain('تم إنشاء سجل الدوام لهذا اليوم أو تحديثه'))
  })

  it('sends a 24-hour completion as equal clocks plus the ends_next_day flag, never an ISO', async () => {
    // An OUT equal to the IN clock is the R-12 coverage completion: the ordering rule would
    // compose a zero-length segment, so the flag is the ONLY way to say «ends tomorrow».
    const equalIn = punch(
      'EVT-EQUAL-IN', '2026-08-18T08:02:00+03:00', 'check_in', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID,
    )
    serve('GET', PUNCHES_PATH, () => ({
      body: {
        rows: [equalIn], total_row_count: 1,
        totals: { kept: 1, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 1, device_time: { seconds: 0 } },
        pairs: [],
      },
    }))
    serve('POST', PAIR_PATH, () => ({ body: MANUAL_PAIR_RESULT }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    fireEvent.click(screen.getByTestId('t6-complete-out'))
    fireEvent.change(await selectNear('بصمة الدخول'), { target: { value: equalIn.id } })
    fireEvent.change(screen.getByTestId('t6-typed-time'), { target: { value: '08:02' } })
    fireEvent.click(screen.getByTestId('t6-typed-ends-next-day').querySelector('input')!)
    fireEvent.change(screen.getByTestId('t6-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', PAIR_PATH)
      if (posts.length === 0) throw new Error('no POST /api/punches/pair was sent for the 24h completion')
      return posts
    })
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.out_at).toBe('08:02')
    expect(body.ends_next_day).toBe(true)
  })

  it('types a missing IN on the day before a next-day OUT and links ambiguous attribution to T-7', async () => {
    const nextDayOut = punch(
      'EVT-NEXT-DAY-OUT', '2026-08-19T06:00:00+03:00', 'check_out', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID,
    )
    const onlyOutResponse: PunchListResponse = {
      rows: [nextDayOut], total_row_count: 1,
      totals: { kept: 1, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 1, device_time: { seconds: 0 } },
      pairs: [],
      contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
    }
    serve('GET', PUNCHES_PATH, () => ({ body: onlyOutResponse }))
    serve('POST', PAIR_PATH, () => ({
      body: { ...MANUAL_PAIR_RESULT, attribution: { outcome: 'ambiguous', record_id: null }, record: null },
    }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    fireEvent.click(screen.getByTestId('t6-complete-in'))
    fireEvent.change(await selectNear('بصمة الخروج'), { target: { value: nextDayOut.id } })
    fireEvent.change(screen.getByTestId('t6-typed-time'), { target: { value: '22:00' } })
    fireEvent.change(screen.getByTestId('t6-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', PAIR_PATH)
      if (posts.length === 0) throw new Error('no POST /api/punches/pair was sent for typed IN')
      return posts
    })
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.out_event_id).toBe(nextDayOut.id)
    // The clock, not an instant: the real OUT carries the day, so the server composes the
    // IN against it and the browser never has to know which day «22:00» fell on.
    expect(body.in_at).toBe('22:00')
    expect(String(body.in_at)).not.toContain('T')
    expect(body.in_event_id).toBeUndefined()
    await waitFor(() => expect(screen.getByTestId('t6-ambiguous-queue-link')).toBeTruthy())
    expect(document.body.textContent).toContain('إسناد الدوام غير واضح')
  })

  it('requires a reason before sending the repair', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: unpairedResponse() }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)
    expect(screen.getByTestId('t6-note')).toBeTruthy()
    fireEvent.change(await selectNear('بصمة الدخول'), { target: { value: UNPAIRED_IN_ID } })
    fireEvent.change(await selectNear('بصمة الخروج'), { target: { value: UNPAIRED_OUT_ID } })
    fireEvent.click(screen.getByTestId('t6-submit'))
    expect(callsTo('POST', PAIR_PATH)).toHaveLength(0)
    expect(document.body.textContent).toContain('اختر السبب')
  })

  it('renders device versus typed sides, repair method, actor, reason, and the pair row key', async () => {
    const repair: PunchPairRow = {
      ...MANUAL_PAIR_RESULT.pair,
      id: 'PAIR-TYPED-OUT-TEST',
      out_event_id: null,
      out_event_punched_at: null,
      pairing_method: 'manual_completion',
      origin: 'device_repaired' as const,
      reason_name_ar: 'تصحيح دوام معتمد',
      created_by_name_ar: 'مشرف الاختبار',
      note: 'ملاحظة موثقة للاختبار',
    }
    serve('GET', PUNCHES_PATH, () => ({ body: { ...unpairedResponse(), pairs: [repair] } }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    const row = await screen.findByTestId('t6-pair-row')
    expect(row.getAttribute('data-row-key')).toBe(repair.id)
    // ONE vocabulary for an origin (R1). The typed side used to be this screen's own second
    // word — «مُدخل يدويًا» — while the conflict panel on the SAME screen and `lib/segment-origin.ts`
    // both spelled the same `supervisor_typed` «يدوي». The pair's own `origin` is
    // `device_repaired` (above), so the label beside each side is read off the field that says
    // whether a DEVICE event backs it: the IN came from a device punch, the typed OUT has no
    // event behind it and is therefore the supervisor's.
    expect(row.textContent).toContain('من الجهاز')
    expect(row.textContent).toContain('يدوي')
    expect(row.textContent, 'one word for one origin — «مُدخل يدويًا» is gone from this screen').not.toContain('مُدخل يدويًا')
    expect(row.textContent).toContain('إكمال بصمة مفقودة')
    expect(row.textContent).toContain('مُصلَح من بصمة')
    expect(row.textContent).toContain('مشرف الاختبار')
    expect(row.textContent).toContain('تصحيح دوام معتمد')
    fireEvent.click(within(row).getByRole('button', { name: /لماذا هذا الاقتران/ }))
    expect(row.textContent).toContain('ملاحظة موثقة للاختبار')
  })

  // A day holding BOTH a pair the server already made and two punches it left unpaired: only
  // the unpaired two are candidates. The paired ones stay on the raw table and the timeline.
  const PAIRED_IN_ID = 'EVT-PAIRED-IN'
  const PAIRED_OUT_ID = 'EVT-PAIRED-OUT'
  const PAIRED_IN_AT = '2026-08-18T06:55:00+03:00'
  const PAIRED_OUT_AT = '2026-08-18T07:40:00+03:00'
  const PAIRED_IN = { ...punch(PAIRED_IN_ID, PAIRED_IN_AT, 'check_in', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID), paired: true }
  const PAIRED_OUT = { ...punch(PAIRED_OUT_ID, PAIRED_OUT_AT, 'check_out', 'kept', UNPAIRED_DATE, UNPAIRED_PERSON_ID), paired: true }
  const EXISTING_PAIR: PunchPairRow = {
    ...NAJEH_PAIR,
    id: 'PAIR-EXISTING-0818',
    in_event_id: PAIRED_IN_ID,
    in_event_punched_at: PAIRED_IN_AT,
    out_event_id: PAIRED_OUT_ID,
    out_event_punched_at: PAIRED_OUT_AT,
    in_at: PAIRED_IN_AT,
    out_at: PAIRED_OUT_AT,
    entry_date: UNPAIRED_DATE,
    duration_seconds: 2_700, // 06:55 → 07:40, typed
    crosses_midnight: false,
    person_id: UNPAIRED_PERSON_ID,
  }

  function realOptionValues(select: HTMLSelectElement): string[] {
    return Array.from(select.querySelectorAll('option')).map((o) => o.value).filter((v) => v !== '')
  }

  it('offers only the punches no pair has used — a paired in/out is never a candidate again', async () => {
    serve('GET', PUNCHES_PATH, () => ({
      body: {
        rows: [PAIRED_IN, PAIRED_OUT, UNPAIRED_IN, UNPAIRED_OUT],
        total_row_count: 4,
        totals: { kept: 4, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 2, device_time: { seconds: 2_700 } },
        pairs: [EXISTING_PAIR],
        contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
      } satisfies PunchListResponse,
    }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)

    expect(realOptionValues(await selectNear('بصمة الدخول')), 'the paired 06:55 in-punch is offered again').toEqual([UNPAIRED_IN_ID])
    expect(realOptionValues(await selectNear('بصمة الخروج')), 'the paired 07:40 out-punch is offered again').toEqual([UNPAIRED_OUT_ID])
  })

  it('a day whose every punch is already paired offers nothing to pair', async () => {
    serve('GET', PUNCHES_PATH, () => ({
      body: {
        rows: [PAIRED_IN, PAIRED_OUT],
        total_row_count: 2,
        totals: { kept: 2, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0, device_time: { seconds: 2_700 } },
        pairs: [EXISTING_PAIR],
        contracts_exempt: [{ contract_id: 'CT-NAJEH-1', exempt: false }],
      } satisfies PunchListResponse,
    }))
    mount()
    await waitForPunchesRequest(UNPAIRED_DATE)
    // The day has answered once its pair is on screen.
    await screen.findByText('لماذا هذا الاقتران؟')

    for (const label of ['بصمة الدخول', 'بصمة الخروج']) {
      const select = screen.getByText(label).closest('div')?.querySelector('select')
      expect(select, `no <select> near "${label}"`).toBeTruthy()
      expect(realOptionValues(select!), `"${label}" offers a punch that is already paired`).toEqual([])
    }
  })
})

describe('T-6 unresolved work list pagination (§8)', () => {
  it('sends the exact page window, keeps the bounded day table separate, and resets on date change', async () => {
    const unresolvedRows = Array.from({ length: 51 }, (_, index) => ({
      ...NAJEH_ROWS[0]!,
      id: `UNRESOLVED-${index + 1}`,
      device_serial: `UNRESOLVED-${index + 1}`,
      raw_badge: `BADGE-${index + 1}`,
    }))
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serve('GET', UNRESOLVED_PATH, () => {
      const request = new URL(String(calls.at(-1)?.url), 'http://localhost')
      const page = Number(request.searchParams.get('page') ?? '1')
      return {
        body: {
          rows: unresolvedRows.slice((page - 1) * 50, page * 50),
          total_row_count: unresolvedRows.length,
          totals: {
            quarantined: unresolvedRows.length,
            foreign_candidate: 0,
            distinct_badges: unresolvedRows.length,
            distinct_devices: unresolvedRows.length,
            earliest_punched_at: unresolvedRows[0]!.punched_at,
            latest_punched_at: unresolvedRows.at(-1)!.punched_at,
          },
        } satisfies UnresolvedPunchListResponse,
      }
    })
    mount()

    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 1 من 2'))
    expect(
      callsTo('GET', UNRESOLVED_PATH).some((call) => new URL(call.url, 'http://localhost').search === '?period=2026-08&page=1&limit=50'),
      'the unresolved list did not use the exact default page window',
    ).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 2 من 2'))
    expect(
      callsTo('GET', UNRESOLVED_PATH).some((call) => new URL(call.url, 'http://localhost').search === '?period=2026-08&page=2&limit=50'),
      'the next-page action did not reach page=2',
    ).toBe(true)
    expect(document.body.textContent ?? '').toContain('UNRESOLVED-51')

    fireEvent.change(dateInput(), { target: { value: '2026-07-31' } })
    await waitFor(() =>
      expect(
        callsTo('GET', UNRESOLVED_PATH).some((call) => new URL(call.url, 'http://localhost').search === '?period=2026-07&page=1&limit=50'),
      ).toBe(true),
    )
  })
})

describe('G-12: the day opens on today or on the last day inspected — never a fixed seed day', () => {
  function memoryStorage(seed: Record<string, string> = {}) {
    const data = new Map(Object.entries(seed))
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value) },
      removeItem: (key: string) => { data.delete(key) },
      data,
    }
  }

  it('opens on the business today (Asia/Amman), not on the browser host\'s UTC day', async () => {
    // 23:30 UTC on 17 Sep is already 18 Sep in Amman.
    vi.setSystemTime(new Date('2026-09-17T23:30:00Z'))
    vi.stubGlobal('localStorage', memoryStorage())
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    expect(dateInput().value).toBe('2026-09-18')
    await waitForPunchesRequest('2026-09-18')
  })

  it('reopens on the last day chosen, and remembers a new choice', async () => {
    const storage = memoryStorage({ 'tajwal.t6.date': '2026-08-02' })
    vi.stubGlobal('localStorage', storage)
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    expect(dateInput().value).toBe('2026-08-02')
    await waitForPunchesRequest('2026-08-02')

    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    expect(storage.data.get('tajwal.t6.date')).toBe(NAJEH_DATE)
  })

  it('ignores a malformed stored day and opens on today', () => {
    vi.stubGlobal('localStorage', memoryStorage({ 'tajwal.t6.date': 'garbage' }))
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount()
    expect(dateInput().value).toBe('2026-08-18')
  })
})

describe('T-6 hands the inspected person and month to T-4 «شهر الموظف»', () => {
  function LocationProbe() {
    const location = useLocation()
    return <div data-testid="location">{location.pathname + location.search}</div>
  }

  function mountWithProbe() {
    serve('GET', /^\/api\/persons(\?|$)/, { body: { rows: [NAJEH_PERSON_ROW], total_row_count: 1, totals: {} } })
    serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[T6.path]}>
          <T06PunchInspector screen={T6} />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('opens /attendance/employee-month with ?person=<id>&period=<the inspected day\'s month>', async () => {
    serve('GET', ME_PATH, { body: { permissions: ['attendance.punch.manage', 'attendance.attendance_record.read'] } })
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mountWithProbe()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })

    const button = await screen.findByRole('button', { name: /شهر الموظف/ })
    fireEvent.click(button)

    const url = new URL(screen.getByTestId('location').textContent ?? '', 'http://t06.test')
    expect(url.pathname).toBe('/attendance/employee-month')
    expect(url.searchParams.get('person')).toBe(NAJEH_PERSON_ID)
    expect(url.searchParams.get('period')).toBe(NAJEH_DATE.slice(0, 7))
  })

  it('offers no handoff to a user who cannot read T-4 — never a link into a 403', async () => {
    serve('GET', ME_PATH, { body: { permissions: ['attendance.punch.manage'] } })
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mountWithProbe()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)
    await waitFor(() => expect(callsTo('GET', ME_PATH).length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: /شهر الموظف/ })).toBeNull()
  })
})

/* ══════════════════════════════════════════════════════════════════════════
 * PD-673 §15.2 / §15.3 — the conflict panel, and §14's pair replacement.
 *
 * The two new acts in this file, and the one payload change the old tests
 * above had to accept: the browser no longer builds an ISO instant.
 *
 * The stub VALIDATES every mutating body with the contracts' own Zod schema
 * and answers 422 when the body does not parse. A screen that sent a deprecated
 * arm (`out_at` as an instant), a `seconds` body, or a resolution with
 * someone else's `segments` would therefore fail on the wire rather than in a
 * comment — which is the only way a "the spec validates bodies" claim is real.
 * ══════════════════════════════════════════════════════════════════════════ */

const CONFLICT_ITEM_ID = 'RQ-CONFLICT-0001'
const HELD_PAIR_ID = 'PAIR-HELD-0001'
const APPROVED_PAIR_ID = 'PAIR-APPROVED-0001'

/** The session route. Declared at module scope so both conflict blocks share it. */
const ME_PATH = /^\/api\/auth\/me(?:\?|$)/

/** The arrival path's own evidence shape (`segment-arrival.ts:288-309`), quoted. */
const CONFLICT_EVIDENCE = {
  conflict_with: 'effective_segment',
  held_pair: {
    punch_pair_id: HELD_PAIR_ID,
    in_at: '2026-07-31T17:44:00.000Z',
    out_at: '2026-07-31T21:00:00.000Z',
    origin: 'device',
    entry_date: NAJEH_DATE,
    employment_contract_id: 'CT-NAJEH-1',
  },
  existing_segment: {
    punch_pair_id: APPROVED_PAIR_ID,
    in_at: '2026-07-31T17:30:00.000Z',
    out_at: '2026-07-31T20:00:00.000Z',
    origin: 'supervisor_typed',
    entry_date: NAJEH_DATE,
    employment_contract_id: 'CT-NAJEH-1',
    duration_seconds: 9_000,
  },
  overlap_seconds: 9_000,
  // The device span is 3h16m = 11_760s against the approved 9_000s.
  hour_difference_seconds: 2_760,
}

const CONFLICT_ROW: ReviewQueueItemRow = {
  id: CONFLICT_ITEM_ID,
  legal_entity_id: 'TAJWAL',
  kind: 'segment_conflict',
  severity: 'critical',
  subject_ref: { punch_pair_id: HELD_PAIR_ID, person_id: NAJEH_PERSON_ID, entry_date: NAJEH_DATE },
  subject: 'ناجح — 2026-07-31',
  subject_key: 'digest-not-a-real-md5',
  evidence: CONFLICT_EVIDENCE,
  candidates: null,
  site_id: null,
  site_name_ar: null,
  department_id: 'DEPT-PHOS',
  department_name_ar: 'الفوسفات',
  person_id: NAJEH_PERSON_ID,
  person_name_ar: 'ناجح',
  job_no: '10',
  import_batch_id: null,
  detected_at: '2026-08-01T00:00:00.000Z',
  aged_since: '2026-08-01T00:00:00.000Z',
  due_at: null,
  age: { seconds: 0 },
  overdue: false,
  escalates_to_role_id: null,
  escalates_to_role_name_ar: null,
  escalated_at: null,
  blocks_close: true,
  queue_sla_rule_id: null,
  status: 'open',
  assigned_to: null,
  assigned_to_name_ar: null,
  assigned_at: null,
  deferred_until: null,
  defer_reason_code_id: null,
  defer_note: null,
  resolution_kind: null,
} as unknown as ReviewQueueItemRow

const CONFLICT_LIST: ReviewQueueListResponse = {
  rows: [CONFLICT_ROW],
  total_row_count: 1,
  totals: { open: 1, overdue: 0, deferred: 0, escalated: 0, blocks_close: 1, unassigned: 1 },
  kinds: [],
}

/** A session that may settle a conflict: the same permission the repair uses. */
const ME_PUNCH_MANAGER = {
  user: { id: '01USER0000000000000SP01', login: 'sp@tajwal.jo', display_name: 'مشرف الموقع' },
  realm: 'staff',
  roles: ['site_manager'],
  permissions: ['attendance.punch.manage', 'attendance.attendance_record.read'],
  scopes: [],
  field_visibility: {},
}

/**
 * A route that VALIDATES its body with the contracts schema and answers 422 when it does
 * not parse — the same discipline `wired-routes-exist.spec.ts` enforces on the server,
 * applied to the client so a deprecated arm cannot pass unnoticed.
 */
function serveValidated(
  method: string,
  path: RegExp,
  schema: { safeParse: (value: unknown) => { success: boolean; error?: unknown } },
  reply: (body: unknown) => unknown,
) {
  serve(method, path, (call: { method: string; url: string; init: RequestInit }) => {
    const parsed = JSON.parse(String(call?.init.body ?? '{}'))
    const result = schema.safeParse(parsed)
    if (!result.success) {
      return {
        status: 422,
        body: {
          code: 'ValidationFailed',
          message_ar: 'صيغة الطلب غير صحيحة',
          message_en: 'the request body did not match the contract',
        },
      }
    }
    return { body: reply(parsed) }
  })
}

const RESOLVE_PATH = /^\/api\/punches\/conflicts\/[^/]+\/resolve$/
const REPLACE_PATH = /^\/api\/punches\/pairs\/[^/]+\/replace$/

const RESOLVE_OK = {
  resolution: 'adopt_device' as const,
  queue_item_id: CONFLICT_ITEM_ID,
  segment: { punch_pair_id: HELD_PAIR_ID, in_at: '2026-07-31T17:44:00.000Z', out_at: '2026-07-31T21:00:00.000Z', origin: 'device' as const },
  superseded_pair_id: APPROVED_PAIR_ID,
  record: { id: 'AR-1', source_flag: 'device' as const, device_seconds: 11_760, payable_seconds: 11_760 },
  hour_delta_seconds: 2_760,
  rechecked: true,
}

function mountConflict() {
  serve('GET', /^\/api\/review-queue(\?|$)/, { body: CONFLICT_LIST })
  serve('GET', ME_PATH, { body: ME_PUNCH_MANAGER })
  mount()
}

function conflictPanel() {
  return screen.getByTestId('t6-conflict-panel')
}

describe('PD-673 §15.2 — the conflict panel shows both segments, the delta and the approval state', () => {
  it('renders the device segment FIRST, pre-selects «اعتماد بصمة الجهاز», and never names the enum keys', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mountConflict()
    await waitFor(() => expect(screen.getByTestId('t6-conflict-panel')).toBeTruthy())

    const panel = conflictPanel()
    // Device first: §15.2 puts the arriving fingerprint on the left of the pair, and the
    // pre-selection is the DEVICE because the panel must not imply the approved hours win.
    // Compared in the DOM, not by text index: the panel's own TITLE already names both
    // sides, so an indexOf comparison would measure the heading rather than the order.
    const device = screen.getByTestId('t6-conflict-device-segment')
    const approved = screen.getByTestId('t6-conflict-approved-segment')
    expect(device.compareDocumentPosition(approved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(device.textContent).toContain('20:44')
    expect(approved.textContent).toContain('20:30')
    expect(device.textContent).toContain('من الجهاز')
    expect(approved.textContent).toContain('يدوي')

    // Pre-selected, and the R1 reason field is offered for every act.
    expect(screen.getByTestId('t6-conflict-choice-adopt_device').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('t6-conflict-choice-keep_approved').getAttribute('aria-pressed')).toBe('false')

    // The hour delta and the approval state are stated, not left in the payload.
    expect(screen.getByTestId('t6-conflict-hour-delta').textContent).toContain('فرق الساعات')
    expect(screen.getByTestId('t6-conflict-approval-state').textContent).toContain('يدوي')

    // No internal vocabulary on screen.
    expect(panel.textContent).not.toMatch(/segment_conflict|adopt_device|keep_approved|effective_segment|supervisor_typed|PD-673|§15/)
  })

  it('posts adopt_device as the discriminated union member the contract accepts', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serveValidated('POST', RESOLVE_PATH, resolveSegmentConflictSchema, () => RESOLVE_OK)
    mountConflict()
    await waitFor(() => expect(screen.getByTestId('t6-conflict-panel')).toBeTruthy())

    fireEvent.change(screen.getByTestId('t6-conflict-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-conflict-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', RESOLVE_PATH)
      if (posts.length === 0) throw new Error('no POST /punches/conflicts/…/resolve was sent')
      return posts
    })
    expect(post!.url).toContain(`/api/punches/conflicts/${CONFLICT_ITEM_ID}/resolve`)
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.resolution).toBe('adopt_device')
    expect(body.reason_code_id).toBe('RC-01')
    // The union: `segments` belongs to `edited` and to nothing else.
    expect(body.segments).toBeUndefined()
    // §15.2 promised the reviewer the hour delta, so the toast STATES it — a resolution that
    // moved the day and said only «تم» leaves the supervisor guessing. Asserted on the toast's
    // OWN wording, not on «أكثر بـ», which the panel's hour-delta badge also contains.
    await waitFor(() => expect(document.body.textContent).toContain('تم حسم التعارض — صار اليوم'))
  })

  it('posts edited as HH:mm segments — never an ISO the browser composed', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serveValidated('POST', RESOLVE_PATH, resolveSegmentConflictSchema, () => ({ ...RESOLVE_OK, resolution: 'edited' }))
    mountConflict()
    await waitFor(() => expect(screen.getByTestId('t6-conflict-panel')).toBeTruthy())

    fireEvent.click(screen.getByTestId('t6-conflict-choice-edited'))
    fireEvent.change(screen.getByTestId('t6-conflict-edited-in'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByTestId('t6-conflict-edited-out'), { target: { value: '22:00' } })
    fireEvent.change(screen.getByTestId('t6-conflict-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-conflict-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', RESOLVE_PATH)
      if (posts.length === 0) throw new Error('no resolve POST was sent for the edited choice')
      return posts
    })
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.resolution).toBe('edited')
    expect(body.segments).toEqual([{ in_at: '18:00', out_at: '22:00' }])
    expect(String((body.segments as { in_at: string }[])[0]!.in_at)).not.toContain('T')
  })

  it('refuses to send without a reason, on every choice', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mountConflict()
    await waitFor(() => expect(screen.getByTestId('t6-conflict-panel')).toBeTruthy())

    fireEvent.click(screen.getByTestId('t6-conflict-submit'))
    expect(screen.getByTestId('t6-conflict-error').textContent).toContain('اختر سبب الحسم')
    expect(callsTo('POST', RESOLVE_PATH)).toHaveLength(0)
  })

  it('explains a refusal by ERROR CODE in Arabic, never by messageEn', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serve('POST', RESOLVE_PATH, () => ({
      status: 422,
      body: {
        code: 'DiscretionCeilingExceededOnResolution',
        message_ar: '',
        message_en: 'discretion ceiling exceeded on resolution (server english that must not render)',
      },
    }))
    mountConflict()
    await waitFor(() => expect(screen.getByTestId('t6-conflict-panel')).toBeTruthy())

    fireEvent.change(screen.getByTestId('t6-conflict-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-conflict-submit'))

    const text = await waitFor(() => {
      const el = screen.getByTestId('t6-conflict-error')
      expect(el.textContent).toContain('الحد المسموح للزيادة بالحكم')
      return el.textContent!
    })
    expect(text).not.toContain('DiscretionCeilingExceeded')
    expect(text).not.toContain('discretion ceiling')
  })
})

describe('PD-673 §14 — «استبدال الزوج» supersedes a wrong AUTOMATIC pair from T-6', () => {
  it('posts clocks, a reason, a note and the pair\'s OWN version', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serve('GET', /^\/api\/review-queue(\?|$)/, { body: CONFLICT_LIST })
    serveValidated('POST', REPLACE_PATH, replacePunchPairSchema, () => ({
      replaced: { punch_pair_id: NAJEH_PAIR.id, in_at: NAJEH_IN_AT, out_at: NAJEH_OUT_AT, origin: 'device' as const },
      replacement: { punch_pair_id: 'PAIR-NEW', in_at: NAJEH_IN_AT, out_at: NAJEH_OUT_AT, origin: 'device_repaired' as const },
      record: { id: 'AR-1', source_flag: 'device' as const, device_seconds: 44_160, payable_seconds: 44_160 },
    }))
    mountConflict()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)

    fireEvent.click(await waitFor(() => screen.getByTestId(`t6-replace-for-${NAJEH_PAIR.id}`)))
    fireEvent.change(screen.getByTestId('t6-replace-in'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByTestId('t6-replace-out'), { target: { value: '20:00' } })
    fireEvent.change(screen.getByTestId('t6-replace-reason'), { target: { value: 'RC-01' } })
    fireEvent.change(screen.getByTestId('t6-replace-note'), { target: { value: 'الاقتران الآلي جمع بُرغمتَين لا تخصّان الوردية' } })
    fireEvent.click(screen.getByTestId('t6-replace-submit'))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', REPLACE_PATH)
      if (posts.length === 0) throw new Error('no POST /punches/pairs/…/replace was sent')
      return posts
    })
    expect(post!.url).toContain(`/api/punches/pairs/${NAJEH_PAIR.id}/replace`)
    const body = JSON.parse(String(post!.init.body ?? '{}')) as Record<string, unknown>
    expect(body.segments).toEqual([{ in_at: '18:00', out_at: '20:00' }])
    expect(body.reason_code_id).toBe('RC-01')
    expect(body.note).toBe('الاقتران الآلي جمع بُرغمتَين لا تخصّان الوردية')
    // §2.15: the pair's OWN version, never a client constant.
    expect(body.expected_version).toBe(NAJEH_PAIR.version)
  })

  it('demands a note when the replacement keeps no real punch', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serve('GET', /^\/api\/review-queue(\?|$)/, { body: CONFLICT_LIST })
    mountConflict()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)

    fireEvent.click(await waitFor(() => screen.getByTestId(`t6-replace-for-${NAJEH_PAIR.id}`)))
    fireEvent.change(screen.getByTestId('t6-replace-reason'), { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId('t6-replace-submit'))

    expect(screen.getByTestId('t6-replace-error').textContent).toContain('اكتب ملاحظة تشرح سبب الاستبدال')
    expect(callsTo('POST', REPLACE_PATH)).toHaveLength(0)
  })

  it('offers neither the replacement nor the conflict acts to a caller who may not settle punches', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    serve('GET', /^\/api\/review-queue(\?|$)/, { body: CONFLICT_LIST })
    serve('GET', ME_PATH, { body: { ...ME_PUNCH_MANAGER, permissions: [] } })
    mount()
    fireEvent.change(dateInput(), { target: { value: NAJEH_DATE } })
    await waitForPunchesRequest(NAJEH_DATE)
    await waitFor(() => expect(screen.getByTestId('t6-conflict-panel')).toBeTruthy())

    expect(screen.queryByTestId(`t6-replace-for-${NAJEH_PAIR.id}`)).toBeNull()
    expect(screen.queryByTestId('t6-conflict-submit')).toBeNull()
    // The panel still READS — hiding a conflict from the person who must escalate it is not
    // the fix; the absence of the ACT is.
    expect(screen.getByTestId('t6-conflict-panel').textContent).toContain('لا تملك صلاحية حسم التعارضات')
  })
})


describe('G-16 person/day handoff', () => {
  it('requests the linked person and day instead of the first catalogue person or remembered day', async () => {
    serve('GET', PUNCHES_PATH, () => ({ body: najehResponse() }))
    mount(`${T6.path}?person_id=LINKED-PERSON&date=2026-09-18`)
    await waitFor(() => expect(callsTo('GET', PUNCHES_PATH).some((call) => {
      const url = new URL(call.url, 'http://localhost')
      return url.searchParams.get('person') === 'LINKED-PERSON' && url.searchParams.get('date') === '2026-09-18'
    })).toBe(true))
    expect(dateInput().value).toBe('2026-09-18')
    expect((screen.getByTestId('t6-person') as HTMLSelectElement).value).toBe('LINKED-PERSON')
  })
})
