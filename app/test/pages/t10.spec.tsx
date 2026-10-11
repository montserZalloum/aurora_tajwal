import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hours, manualEntrySchema, segmentInputsSchema, syncCommandSchema } from '@tajwal/contracts'
import type {
  SliceContract,
  SliceEmployee,
  SuggestedFillRow,
  SuggestedSegment,
  SyncReferenceSliceResponse,
} from '@tajwal/contracts'
import T10OfflineCapture from '../../src/pages/attendance/T10OfflineCapture'
import { ENDS_NEXT_DAY_AR, EXEMPT_AR } from '../../src/pages/attendance/segment-rows'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { applyReceipts, enqueueCommands, listOutbox } from '../../src/pwa/outbox'
import { setDeviceSite } from '../../src/pwa/device'
import { TESTIDS } from '../../src/testids'

/**
 * T-10 «الالتقاط دون اتصال» — the supervisor's working surface where «ما فيها بث»
 * (screens.ts:110; docs/screens.md:108; PRD.md:2142; gate.md:143; spec.md:355,397-405,471).
 *
 * ## What this file is really guarding, and why it is red
 *
 * `T10OfflineCapture.tsx` (238 lines, verified) is a LANDED PROTOTYPE, unwired, and `fetch`
 * is never called anywhere in it. Every row on screen comes from `buildBaseRows()`
 * (T10OfflineCapture.tsx:36-52), which reads `employeesByDept(SITE.id, dept)` straight from
 * `packages/seed-data` (CONVENTIONS §6's fallback) and invents a "suggestion" as
 * `attendanceType === 'شفتات' ? 12 : attendanceType === 'مقطوع' ? 10 : 8` — a rule that has
 * never read a roster day and cannot answer null. `TODAY` (`:20`) and `ROSTER_SYNCED_AT`
 * (`:21`, `'2026-08-26 06:10'`) are hard-coded module constants, not a fetched slice's own
 * `generated_at`. «محاكاة الاتصال — للعرض فقط» (`:136-139`) is a `useState` toggle a
 * supervisor can flip for a demo; it decides nothing about whether `fetch` would actually
 * succeed, because nothing on this screen ever calls it. Signing (`confirmSignOff`,
 * `:89-98`) pushes a hand-typed `OutboxSheet` onto local state; the two seeded outbox cards
 * (`SEED_OUTBOX`, `:56-59`) are fake devices' history, not this device's own receipts. Every
 * assertion below is written against the FUTURE wiring this screen owes (P3-T19,
 * `tasks.md:99`) — the cohort and suggestion the cached slice actually sent, the age that
 * slice actually carries, the real `SOURCE_FLAGS` vocabulary — so it fails today for the
 * prototype's own, explained reason and turns green untouched the day P3-T19 lands, without
 * this file asserting the prototype's current fetch-free behaviour as if that were the goal.
 *
 * ## The one network contract this file commits to, and the one it deliberately does not
 *
 * `spec.md:471` assigns the mechanics — service worker registration, the Dexie `cache` and
 * `outbox` stores, the replay loop, online/offline detection — to `app/src/pwa/`, and says
 * "T-10 renders from local stores." This file reads that as naming the PERSISTENCE layer
 * between a fetch and a render (P3-T19's to build), not as licence to invent an untestable,
 * undocumented data path: `GET /api/sync/reference-data` → `SyncReferenceSliceResponse`
 * (`sync.ts:179-199,334-381`) is the ONE contract in `packages/contracts` whose own doc
 * comments repeatedly and by name describe THIS screen — "the cohort T-10 lists" (`:202`),
 * "T-10 pre-loads the fill" (`:250`), "the capture screen has to know this" (`:231`), "the
 * suggested fill is rendered GREYED WITH ITS AGE" (`:316-318`) — so it is the shape this file
 * asserts the screen eventually renders, whatever the caching mechanism between the request
 * and the paint turns out to be. **What this file does NOT assert**: any `POST
 * /api/sync/outbox` call, any IndexedDB/Dexie read or write, any replay ordering or restart
 * survival. Those are `app/test/pwa/outbox-survives-restart.spec.ts` and
 * `.../degrade-not-refuse.spec.ts` — **named as P3-T19's own files at `tasks.md:99`** (which
 * also names `T10OfflineCapture.tsx` itself as P3-T19's to wire) **and in this task's own
 * boundary note, not part of this wave** — and re-proving them here would be
 * exactly the double-jeopardy CONVENTIONS' phase-2 §2a precedent warns against. Similarly,
 * `stale-reference-revalidation.spec.ts` and `offline-week.spec.ts` (both landed, `api/test/
 * gates/p3/`, verified present) own the SERVER'S re-validation of a stale capture on sync;
 * this file only asserts what the SCREEN shows and accepts before that sync ever happens.
 *
 * ## PD-140 / R-18 (`DECISIONS.md:328`) — no invented clock times, and why this file stops
 * short of a literal outbox payload
 *
 * PD-140 names `t10`'s `CaptureRow` directly as one of three write paths `manualEntrySchema`
 * had no shape for before T03a: an accepted suggestion carries `accepted_suggestion` +
 * `suggested_seconds` and NO `in_at`/`out_at` — the seeded مقترح row is `manualInAt: null,
 * punchPairId: null` — so a caller required to invent times would be making PD-12's
 * off-the-record rounding decision from the other side. Because this screen's capture is
 * QUEUED rather than sent (§2.15, `spec.md:400`: "outbox written first, synced first"), there
 * is no live request for this file to inspect the body of without reaching into the Dexie
 * outbox this file has just excluded above. So this file asserts the semantics PD-140 exists
 * to protect at the layer it CAN observe — the screen never fabricates a clock time, an
 * accepted suggestion is a confirmation and not something typed, and a degraded or edited
 * capture is honestly labelled `يدوي` — rather than asserting a payload shape it cannot see
 * a request for.
 *
 * **WHAT CHANGED UNDER PD-673 R1, AND WHY THIS NOTE IS NOW NARROWER THAN IT USED TO BE.**
 * R1 gave the capture a shape to inspect: the row is T-2's shared segment row, so the screen
 * records `HH:mm` PAIRS, and `buildCaptureCommands` queues exactly the body
 * `POST /attendance/manual` takes. The boundary above excluded the Dexie outbox on the grounds
 * that there was nothing to look at there; there now is, so this file DOES read it back — with
 * `listOutbox()` — in the three tests that sign a sheet off, and checks the queued body against
 * `manualEntrySchema` (the 422 oracle, reason rule included) and `syncCommandSchema`. The line
 * is unchanged where it matters: the REPLAY, the service worker, the restart survival and the
 * SERVER's re-validation of a stale capture are `outbox-survives-restart.spec.ts`,
 * `degrade-not-refuse.spec.ts` (which owns the BUILDER's own rules, driven without a screen),
 * `stale-reference-revalidation.spec.ts` and `offline-week.spec.ts` — not this file. What this
 * file adds is the SCREEN's mapping into that payload: which rows produce a command, which
 * clock pair it carries, and which flag the row is labelled with.
 *
 * ## «غياب» is gone, and this file says why rather than working around it
 *
 * The «إجراء سريع» column used to offer «غياب», which wrote a typed «0» — a recorded zero.
 * R1 refuses a zero-length segment (equal clocks with no `ends_next_day`), and there is no
 * honest segment row that spells one: the cell with no segments IS a rest day, not an absence.
 * Nothing replaced the button, so the test below asserts its ABSENCE and that «استعادة» — the
 * one quick act left — restores the roster's own pairs. It is asserted rather than deleted
 * because a «غياب» that quietly queues an unaccepted pair is the regression worth catching.
 *
 * ## Degrade, never refuse (PRD.md:2274-2276; sync.ts:306-332; gate.md:143)
 *
 * PRD.md:2276, verbatim: *"Capture always works. A stale client still records attendance;
 * the records carry `source_flag = يدوي` rather than `مقترح`, and the suggested fill is shown
 * greyed with its age rather than pre-applied."* `T10OfflineCapture.tsx` has no concept of a
 * reference slice at all today, so it can be neither fresh nor stale — every row is always
 * pre-filled with the same heuristic number regardless of age. This file asserts both halves
 * of the rule: a FRESH slice pre-loads its own suggestion (never the heuristic's), and a
 * STALE one shows its age and does NOT pre-apply the number it still carries.
 *
 * **A tension worth stating rather than silently picking a side of.** `spec.md:399,471` both
 * name T-11, not T-10, as the screen that "shows its age" / "reference age vs window" — read
 * narrowly, that could mean the age belongs to T-11's own KPI banner alone. But PRD.md:2276
 * and `sync.ts:316-318` both say the SUGGESTED FILL itself — a T-10 concept T-11 does not
 * render at all — "is rendered GREYED WITH ITS AGE", which can only be true if the age is
 * visible somewhere on THIS screen, beside the suggestion it is qualifying. The test below
 * asserts that narrower, T-10-owned claim (the age is visible on this screen, not that this
 * screen duplicates T-11's own global KPI banner) and does not assert anything about a
 * "reference age vs window" panel — that stays T-11's, whatever `t11.spec.tsx` (this wave)
 * ends up asserting it looks like.
 *
 * ## R-24 (`DECISIONS.md:367`, PD-159) — the contract wins, and every path starts `/api`
 *
 * `syncReferenceDataQuerySchema`, `SliceEmployee`, `SliceContract`, `SliceRosterDay` and
 * `SyncReferenceSliceResponse` (`sync.ts:191-381`) are the only shapes used below; nothing
 * here is invented from spec.md §4's prose or from `screens.md`'s summary. Every request this
 * file registers or asserts on is prefixed `/api` (CONVENTIONS §4; `platform/http/
 * bootstrap.ts:26`'s `app.setGlobalPrefix('api')` is what that prefix is, in production).
 *
 * ## msw / the fetch stub (PD-164, `DECISIONS.md:372`; T03a handoff §A.6)
 *
 * `msw` is in no `package.json`. `fetch` is stubbed with `vi.stubGlobal`, exactly as the
 * landed page specs do (`a09.spec.tsx`, `t02.spec.tsx`, `t09.spec.tsx`).
 * `T10OfflineCapture.tsx` is imported directly; `app/src/api/attendance.ts` does not exist —
 * importing it would break `pnpm typecheck` (handoff §A.6, §B.4).
 *
 * ## Golden numbers
 *
 * `صخر أبو نواس` / `ميساء الحوراني` and their job numbers (`OFC-501`/`OFC-502`) are OPAQUE
 * fixture identities for the mocked `GET /api/sync/reference-data` response — grepped
 * project-wide against `packages/seed-data/src/*.ts` and confirmed absent, so their
 * appearance on screen can only be explained by the mocked slice actually being read, never
 * by `employeesByDept()`'s real cohort (the same discipline `t09.spec.tsx` applies to its
 * supervisor's name). `SUGGESTED_HOURS` is derived from `SUGGESTED_SECONDS` through `Hours`
 * (never hand-typed decimal arithmetic on an hours value) and equals `'9.5'` — a value the
 * prototype's own heuristic (12 / 10 / 8, `:39`) can never produce, so its appearance is
 * attributable only to the mock. The stale scenario's age (`23` days) is chosen the same
 * way: large enough past the seven-day default window (`DEFAULT_STALENESS_WINDOW_DAYS`,
 * `sync.ts:77`) to be unambiguously stale, and small enough not to read as absurd, while
 * still never coinciding with any digit already on this screen (`(T-11)` appears three times
 * in the prototype's own copy, `:146,184,211` — `23` shares no substring with `11`).
 *
 * ## The boundary — what this file does not re-prove
 *
 * `t02.spec.tsx` (landed) owns T-2's own ONLINE suggested-fill-and-sign flow
 * (`POST /attendance/suggest`, `POST /daily-sheets/{id}/sign`) — this file's capture is
 * OFFLINE and queued, never a live request to either. `t09.spec.tsx` (this wave) owns the
 * SIGNED sheet's print view; this file never opens it. `stale-reference-revalidation.spec.ts`
 * / `offline-week.spec.ts` (landed) own the server's re-validation of a stale capture on
 * sync; this file stops at what the screen shows before that happens. `app/test/pwa/
 * outbox-survives-restart.spec.ts` / `.../degrade-not-refuse.spec.ts` (P3-T19's own files,
 * not yet written, `tasks.md:99` — corrected here from the stale self-citation
 * `tasks.md:47` carries as "(`tasks.md:19`)", off by a dropped digit; `tasks.md:19` is
 * P3-T00c, unrelated) own the service worker, the Dexie outbox and the replay loop — above.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T10 = screenDef('T-10')

// ── the screen's own defaults (T10OfflineCapture.tsx:19-21) ─────────────────────────────────

const SITE_ID = 'SITE-PROVISIONED-TABLET'
const TODAY = '2026-08-26' // T10OfflineCapture.tsx:20
/** The prototype's own hard-coded "cached slice" stamp (T10OfflineCapture.tsx:21,167) — a
 *  literal, never a fetched `generated_at`. Asserted ABSENT once a real slice is served. */
const ROSTER_SYNCED_AT_LITERAL = '2026-08-26 06:10'

// ── the fixture: two contracts on one cached slice (opaque — see "Golden numbers" above) ───

const EMP_A_NAME = 'صخر أبو نواس'
const EMP_B_NAME = 'ميساء الحوراني'
const DEPT_ID = 'DEPT-OFC-1'
const DEPT_NAME_AR = 'التعدين — شفت A' // SITE.departments[0] — T10OfflineCapture.tsx:19,62

const EMP_A_EMPLOYEE: SliceEmployee = {
  person_id: 'PERSON-OFC-501',
  name_ar: EMP_A_NAME,
  job_no: 'OFC-501',
  job_title_ar: 'فني سلامة عامة',
  // 'شفتات' is the heuristic's 12h branch (T10OfflineCapture.tsx:39) — chosen so a leaking
  // heuristic value is distinguishable from the slice's own SUGGESTED_HOURS below.
  attendance_type: 'شفتات',
}
const EMP_B_EMPLOYEE: SliceEmployee = {
  person_id: 'PERSON-OFC-502',
  name_ar: EMP_B_NAME,
  job_no: 'OFC-502',
  job_title_ar: 'مشرفة إنتاج',
  attendance_type: 'شفتات', // same heuristic branch — see EMP_B_REST_ROW's comment below
}

const EMP_A_CONTRACT: SliceContract = {
  employment_contract_id: 'CNT-OFC-501',
  person_id: EMP_A_EMPLOYEE.person_id,
  department_id: DEPT_ID,
  site_id: SITE_ID,
  department_name_ar: DEPT_NAME_AR,
  pattern_code: 'PTN-OFC-A',
}
const EMP_B_CONTRACT: SliceContract = {
  employment_contract_id: 'CNT-OFC-502',
  person_id: EMP_B_EMPLOYEE.person_id,
  department_id: DEPT_ID,
  site_id: SITE_ID,
  department_name_ar: DEPT_NAME_AR,
  pattern_code: 'PTN-OFC-B',
}

/** 34,200 s = 9.5 h, through `Hours` rather than hand-typed decimal arithmetic on an hours
 *  value. Exact (no rounding): `Hours.fromSeconds` accepts only whole seconds and
 *  `toDecimalHours()` divides by 3600 as a `Decimal`, so `.toFixed(1)` never truncates here. */
const SUGGESTED_SECONDS = 34_200
const SUGGESTED_HOURS = Hours.fromSeconds(SUGGESTED_SECONDS).toDecimalHours().toFixed(1)

/**
 * R11 / PD-673 R1: THE OFFLINE FIELD IS `suggested_segments`, and it carries INSTANTS composed
 * in Amman (PD-272) — `sync.ts:299-320` deliberately renamed it away from the online
 * `segments`, so a queued `payload.segments` can never be mistaken for what the slice SHOWED.
 * The two clocks a supervisor reads are the `ammanClockOf` slice of each, and 06:00 → 15:30 is
 * the very 34,200 s above: the online screen's «9.5» and this screen's two clocks are one day.
 */
const PROPOSED_IN = `${TODAY}T06:00:00+03:00`
const PROPOSED_OUT = `${TODAY}T15:30:00+03:00`
const PROPOSAL: SuggestedSegment = { in_at: PROPOSED_IN, out_at: PROPOSED_OUT, crosses_midnight: false }
const PROPOSAL_CLOCKS = { in_at: '06:00', out_at: '15:30' } as const
/** A SECOND proposed period — §16's split shift, so the fast path's own rule is provable. */
const SECOND_PERIOD: SuggestedSegment = {
  in_at: `${TODAY}T16:00:00+03:00`,
  out_at: `${TODAY}T20:00:00+03:00`,
  crosses_midnight: false,
}
const SECOND_PERIOD_CLOCKS = { in_at: '16:00', out_at: '20:00' } as const


/** A work day — sync.ts:248-250: "null IS AN ANSWER … T-10 pre-loads the fill." */
const EMP_A_WORK_ROW: SuggestedFillRow = {
  segments: null,
  reason: null,
  employment_contract_id: EMP_A_CONTRACT.employment_contract_id,
  person_id: EMP_A_EMPLOYEE.person_id,
  name_ar: EMP_A_NAME,
  suggested_seconds: { seconds: SUGGESTED_SECONDS },
  suggested_hours: SUGGESTED_HOURS,
  kind: 'عمل',
  pattern_code: EMP_A_CONTRACT.pattern_code,
  source: 'segment',
  record_id: null,
}
/** A rest day — §2.10: "no suggestion on a راحة or عطلة رسمية day." `attendance_type` is the
 *  SAME 'شفتات' branch as EMP_A's, so a heuristic that still ran (ignoring the slice) would
 *  suggest "12" here too; the slice says there is nothing to suggest at all. */
const EMP_B_REST_ROW: SuggestedFillRow = {
  segments: null,
  reason: null,
  employment_contract_id: EMP_B_CONTRACT.employment_contract_id,
  person_id: EMP_B_EMPLOYEE.person_id,
  name_ar: EMP_B_NAME,
  suggested_seconds: null,
  suggested_hours: null,
  kind: 'راحة',
  pattern_code: EMP_B_CONTRACT.pattern_code,
  source: 'segment',
  record_id: null,
}

type SliceScenario = { generatedAt: string; ageDays: number; ageSeconds: number; stale: boolean }

/** In town, synced this evening — comfortably inside the 7-day default window. */
const FRESH_SCENARIO: SliceScenario = {
  generatedAt: '2026-08-25T18:30:00+03:00',
  ageDays: 0,
  ageSeconds: 41_400, // 11.5h before SERVER_TIME below
  stale: false,
}
/** Three weeks with no signal — comfortably past the window (sync.ts:77's default is 7). */
const STALE_SCENARIO: SliceScenario = {
  generatedAt: '2026-08-03T06:00:00+03:00',
  ageDays: 23,
  ageSeconds: 1_987_200, // 23 * 86_400
  stale: true,
}
const SERVER_TIME = '2026-08-26T06:00:00+03:00'
const MANUAL_REASON_ID = 'RC-T10-MANUAL'

function buildSlice(
  scenario: SliceScenario,
  proposedSegments: readonly SuggestedSegment[] | null = [PROPOSAL],
  exemptContractIds: readonly string[] = [],
): SyncReferenceSliceResponse {
  const employees = [EMP_A_EMPLOYEE, EMP_B_EMPLOYEE]
  const contracts = [EMP_A_CONTRACT, EMP_B_CONTRACT]
  // R11: each contract-day now carries `suggested_segments` alongside `suggested_seconds`, so an
  // offline tablet can show WHAT the day is proposed to be rather than only how many hours that
  // adds up to. EMP_A's is the 06:00 → 15:30 pair worth exactly the 34,200 s above; EMP_B's is
  // `null`, which is the honest value for a راحة day — the field is required precisely so a
  // client cannot confuse «no suggestion» with «a suggestion the server forgot to send».
  // PD-673 R9 / §12.1: the slice carries the exempt verdict per contract-day, so T-10 greys
  // the row instead of offering it clocks. It is a FIELD, not something to infer from «no
  // proposal» — an exempt day the roster still proposes hours for is the case that catches it.
  const rosterDays = [
    {
      ...EMP_A_WORK_ROW,
      date: TODAY,
      version: null,
      suggested_segments: proposedSegments,
      contract_exempt: exemptContractIds.includes(EMP_A_CONTRACT.employment_contract_id),
    },
    {
      ...EMP_B_REST_ROW,
      date: TODAY,
      version: null,
      suggested_segments: null,
      contract_exempt: exemptContractIds.includes(EMP_B_CONTRACT.employment_contract_id),
    },
  ]
  return {
    reference_slice_id: 'SLICE-OFC-1',
    site_id: SITE_ID,
    department_id: null, // sync.ts:107-108 — null = the whole site's slice
    covers_from: TODAY,
    covers_to: TODAY,
    generated_at: scenario.generatedAt,
    roster_version_hash: 'RVH-OFC-1',
    server_time: SERVER_TIME,
    age: { seconds: scenario.ageSeconds },
    age_days: scenario.ageDays,
    staleness_window_days: 7, // sync.ts:77 DEFAULT_STALENESS_WINDOW_DAYS
    warning_at_days: 5, // sync.ts:85 DEFAULT_STALENESS_WARNING_DAYS
    stale: scenario.stale,
    employees,
    contracts,
    roster_days: rosterDays,
    reason_codes: [{
      id: MANUAL_REASON_ID,
      name_ar: 'تصحيح إداري',
      applies_to: ['attendance_correction'],
      requires_note: false,
    }],
    leave_days: [],
    counts: {
      employees: employees.length,
      contracts: contracts.length,
      roster_days: rosterDays.length,
      reason_codes: 1,
      leave_days: 0,
    },
  }
}

// ── the fetch stub (PD-164 / T03a handoff §A.6 — no msw, built here, matching a09/t02/t09) ──

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | (() => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string }> = []
let fetchMock: ReturnType<typeof vi.fn>

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

beforeEach(async () => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url })

    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply() : route.reply
      // A response FACTORY, not a shared Response object — a body stream can be consumed
      // once, and this screen may re-read the same route more than once.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t10.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  await setDeviceSite(SITE_ID)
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
      <MemoryRouter initialEntries={[T10.path]}>
        <T10OfflineCapture screen={T10} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** `GET /api/sync/reference-data?site=&department=&as_of=&covers_days=` (sync.ts:179-198).
 *  Query params beyond `site` are deliberately NOT asserted — `department` on this schema is
 *  typed `id` (sync.ts:194) while the prototype's own `dept` state is a bare Arabic name
 *  (`core.ts:31`), and this file does not referee that mismatch (cf. `t09.spec.tsx`'s "in a
 *  new tab" note declining to assert an unnamed mechanism). */
const REFERENCE_DATA_PATTERN = /^\/api\/sync\/reference-data(?:\?.*)?$/

function serveSlice(
  scenario: SliceScenario,
  proposedSegments?: readonly SuggestedSegment[] | null,
  exemptContractIds: readonly string[] = [],
) {
  serve('GET', REFERENCE_DATA_PATTERN, () => ({
    body:
      proposedSegments === undefined
        ? buildSlice(scenario, [PROPOSAL], exemptContractIds)
        : buildSlice(scenario, proposedSegments, exemptContractIds),
  }))
}

async function waitForSliceRequest() {
  return (
    await waitFor(() => {
      const found = callsTo('GET', REFERENCE_DATA_PATTERN)
      if (found.length === 0) {
        throw new Error(
          'T-10 never asked GET /api/sync/reference-data (sync.ts:191-198,334-381) — ' +
            'T10OfflineCapture.tsx still builds its rows from employeesByDept()/buildBaseRows() ' +
            'over packages/seed-data (T10OfflineCapture.tsx:13-14,36-52), which cannot answer ' +
            'a null suggestion, an age, or a stale flag',
        )
      }
      return found
    })
  )[0]!
}

/** Locate a row by the employee name it renders, the same technique `a09.spec.tsx` and
 *  `t09.spec.tsx` use — column layout is left to the wiring lane, never asserted here. */
function rowFor(nameAr: string): HTMLElement {
  const row = screen.getAllByRole('row').find((candidate) => (candidate.textContent ?? '').includes(nameAr))
  if (!row) {
    throw new Error(
      `no row renders "${nameAr}" — the cached slice's own cohort never reached the table ` +
        '(T10OfflineCapture.tsx still renders employeesByDept()\'s real employees instead)',
    )
  }
  return row
}

/** The KPI's own current value (ui/Card.tsx `KpiCard`: a label `<div>` beside a value
 *  `<div>`, both children of one wrapping `<div className="min-w-0">`). */
function outboxDepth(): number {
  const label = screen.getByText('كشوف بانتظار المزامنة')
  const valueEl = label.parentElement?.querySelector('.num')
  if (!valueEl) throw new Error('the outbox-depth KPI card renders no numeric value to read')
  return Number((valueEl.textContent ?? '').replace(/,/g, ''))
}

async function chooseManualReason(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'توقيع واعتماد كشف اليوم' }))
  const reason = await screen.findByTestId(TESTIDS.t10.manualReason)
  fireEvent.change(reason, { target: { value: MANUAL_REASON_ID } })
}

/** The shared multi-segment editor, as this screen's own dialog (PD-673 R1, study §16). */
function openSegmentSheet(row: HTMLElement) {
  fireEvent.click(within(row).getByTestId(TESTIDS.t10.segmentEdit))
  return screen.findByTestId(TESTIDS.t10.segmentSheet)
}

/** Type a supervisor's own pair through the shared editor — the row's only multi-period path. */
async function typePairInSheet(row: HTMLElement, inAt: string, outAt: string, index = 0) {
  const sheet = await openSegmentSheet(row)
  fireEvent.change(within(sheet).getAllByTestId(TESTIDS.t10.segmentIn)[index]!, { target: { value: inAt } })
  fireEvent.change(within(sheet).getAllByTestId(TESTIDS.t10.segmentOut)[index]!, { target: { value: outAt } })
  fireEvent.click(within(sheet).getByTestId(TESTIDS.dialog.confirm))
  return sheet
}

/** The row's IN/OUT clock inputs, read through this screen's OWN test ids. */
function clocksIn(row: HTMLElement): { inAt: string; outAt: string } {
  return {
    inAt: (within(row).getByTestId(TESTIDS.t10.segmentIn) as HTMLInputElement).value,
    outAt: (within(row).getByTestId(TESTIDS.t10.segmentOut) as HTMLInputElement).value,
  }
}

/** …or `null` when the row carries no pair at all — a blank or a stale day. */
function clocksInOrNull(row: HTMLElement): { inAt: string; outAt: string } | null {
  const inInput = within(row).queryByTestId(TESTIDS.t10.segmentIn)
  if (!inInput) return null
  return {
    inAt: (inInput as HTMLInputElement).value,
    outAt: (within(row).getByTestId(TESTIDS.t10.segmentOut) as HTMLInputElement).value,
  }
}

/** The queued `manual_entry` for one contract, out of this device's own outbox. */
async function queuedEntry(contractId: string) {
  const found = (await listOutbox()).find(
    (entry) => entry.command.kind === 'manual_entry' && entry.command.payload.contract_id === contractId,
  )
  return found?.command.kind === 'manual_entry' ? found.command : undefined
}

// ── 1. the cohort and its suggestion come from the cached slice, never the local heuristic ──

describe('an unprovisioned tablet has no site scope', () => {
  it('asks the operator to choose a site and sends no reference-data request', async () => {
    await setDeviceSite(null)
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitFor(() => expect(screen.getByText('اختر موقع هذا الجهاز')).toBeTruthy())
    const refresh = screen.getByRole('button', { name: 'تحديث الشريحة' }) as HTMLButtonElement
    expect(refresh.disabled, 'the slice refresh must stay disabled until this tablet has a site').toBe(true)
    fireEvent.click(refresh)
    expect(callsTo('GET', REFERENCE_DATA_PATTERN)).toHaveLength(0)
  })
})

describe('the cached slice (GET /api/sync/reference-data) supplies the cohort and the suggested fill — never employeesByDept()/buildBaseRows()\'s heuristic (spec.md:355,471; sync.ts:191-268)', () => {
  it('asks GET /api/sync/reference-data for the provisioned site\'s slice and renders the server cohort', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    const call = await waitForSliceRequest()
    expect(
      call.url,
      'the request does not name the site — GET /sync/reference-data?site=… is scoped per ' +
        'site (sync.ts:191-198), not a bare call',
    ).toContain(`site=${SITE_ID}`)

    await waitFor(() => rowFor(EMP_A_NAME))
  })

  it('pre-loads the suggested fill exactly as the slice sent it — the two CLOCKS, not a total the supervisor has to trust', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()

    const row = await waitFor(() => rowFor(EMP_A_NAME))
    // §2.10 / sync.ts:239-242: `SliceRosterDay` is the SAME `SuggestedFillRow` shape
    // `POST /attendance/suggest` answers online — "a 12-hour shift suggests 12, not 8" — so
    // this screen's own suggestion column must show the slice's number, not its heuristic.
    expect(
      row.textContent,
      `the suggested-fill cell for "${EMP_A_NAME}" never shows the slice's own ` +
        `suggested_hours ("${SUGGESTED_HOURS}") — the screen is still computing ` +
        "it from attendanceType alone",
    ).toContain(SUGGESTED_HOURS)

    // PD-673 R1: what the supervisor CONFIRMS is the pair, so that is what the row carries.
    // «pre-loaded» and not merely «available» — the two clocks are already on screen, so a
    // supervisor who agrees need only press Enter, never retype a day his tablet already knows.
    // The clocks are read through THIS screen's own `t10-segment-in`/`-out` ids, so a row
    // built from the online `segments` name instead of R11's `suggested_segments` fails here.
    expect(
      clocksIn(row),
      `the row for "${EMP_A_NAME}" does not carry the slice's own proposed CLOCKS ` +
        `(06:00 → 15:30) — T10OfflineCapture.tsx is not reading the renamed offline field ` +
        '`suggested_segments` (`sync.ts:299-320`), or is pre-filling something else',
    ).toEqual({ inAt: PROPOSAL_CLOCKS.in_at, outAt: PROPOSAL_CLOCKS.out_at })
    // The «المقترح» column still answers «how many hours is that?» with the server's own text.
    expect(
      screen.queryAllByDisplayValue(SUGGESTED_HOURS),
      'a DECIMAL-HOURS field is back on this screen — R1 sends segments, never a duration, and ' +
        'a supervisor must be able to say WHEN he was in',
    ).toHaveLength(0)
  })


  it('shows no suggested fill at all on a day the slice marks with none, rather than inventing the heuristic\'s number (§2.10)', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()

    const row = await waitFor(() => rowFor(EMP_B_NAME))
    // EMP_B's `attendance_type` is the SAME 'شفتات' branch as EMP_A's — a heuristic that
    // still ran regardless of the slice would suggest "12" here too. `suggested_seconds:
    // null` (sync.ts:248-250) "IS AN ANSWER, and it is the important one": a null quietly
    // read as 0 or as the pattern's nominal hours pre-loads an absence nobody decided.
    expect(
      row.textContent,
      `"${EMP_B_NAME}"'s row shows "12" as a suggestion on a day the slice says has none — ` +
        'T10OfflineCapture.tsx:39\'s heuristic ("شفتات" ? 12 : …) is still running instead of ' +
        'reading suggested_seconds: null',
    ).not.toMatch(/(?<!\d)12(?!\d)/)
  })

  it('does NOT guess «معفى من البصمة» out of a day with no proposal — the offline slice carries no exempt flag at all (R9, grid.ts:776-782)', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()

    // `contract_exempt` (PD-673 R9) is a `GridCell` field and is DELIBERATELY ABSENT from
    // `SliceRosterDay`, which is a `SuggestedFillRow`: adding it would change the shape every
    // stored `roster_version_hash` covers. So a row with no proposal is NOT an exempt row, and
    // `segment-rows.ts:143-146` says why inference would grey out exactly the wrong rows: an
    // exempt day may carry stray punches, and a legacy exempt contract still has payable
    // seconds. The screen therefore types this row like any other blank one.
    const row = await waitFor(() => rowFor(EMP_B_NAME))
    expect(
      within(row).queryByTestId(TESTIDS.t10.exemptRow),
      'the row renders «معفى من البصمة» although the offline slice carries no exempt flag — the ' +
        'exempt state is being INFERRED from a missing proposal, which greys out the wrong rows',
    ).toBeNull()
    expect(
      within(row).getByTestId(TESTIDS.t10.segmentEdit),
      'a rest day with no proposal is not editable on this screen — the supervisor cannot record ' +
        'the clocks he actually saw for a day the roster happened to leave empty',
    ).toBeTruthy()
  })
})

// ── 2. the slice's own age replaces the prototype's hard-coded stamp ────────────────────────

describe('the cached slice\'s own generated_at replaces the prototype\'s hard-coded «شريحة الروستر المخزَّنة» stamp (T10OfflineCapture.tsx:21,167)', () => {
  it('shows the slice\'s real generated_at, never the module-level ROSTER_SYNCED_AT literal', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()

    await waitFor(() => rowFor(EMP_A_NAME))
    expect(
      screen.queryAllByText(ROSTER_SYNCED_AT_LITERAL),
      `the hard-coded "${ROSTER_SYNCED_AT_LITERAL}" (T10OfflineCapture.tsx:21,167) is still on ` +
        'screen even though a real slice — with its own generated_at — was served',
    ).toHaveLength(0)
  })
})

// ── 3. degrade, never refuse — the age is visible and the stale suggestion is not applied ──

describe('a stale reference degrades rather than refuses (PRD.md:2274-2276; sync.ts:306-332; gate.md:143)', () => {
  it('shows the slice\'s age, visibly, once it is well past the staleness window', async () => {
    serveSlice(STALE_SCENARIO)
    mount()
    await waitForSliceRequest()
    await waitFor(() => rowFor(EMP_A_NAME))

    const bodyText = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    // `age_days` (sync.ts:349-353) is the number T-11's own badge and this screen's own
    // degrade notice both have to be built from — "the effective staleness_window_days:
    // configuration, not a client constant" reads the same way. 23 is chosen only because it
    // cannot appear here by coincidence (see "Golden numbers" above).
    expect(
      bodyText,
      'the slice\'s age (23 days, well past the 7-day default window) is not shown anywhere ' +
        'on screen — PRD.md:2274-2276\'s "degrade, never refuse" requires the age to be ' +
        'VISIBLE, not merely tracked',
    ).toMatch(/(?<![\d-])23(?!\d)/)
  })

  it('does not pre-apply the stale suggestion the way a fresh slice\'s is pre-applied', async () => {
    serveSlice(STALE_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    // PRD.md:2276, verbatim: "the suggested fill is shown greyed with its age rather than
    // pre-applied." The slice still carries the same 06:00 → 15:30 proposal for this day — the
    // difference from the fresh-slice test above is staleness alone, not the pair's presence.
    // The row's clocks are therefore BLANK, never the proposal's: the supervisor types what he
    // saw, and the pair that reaches the outbox is his own.
    expect(
      clocksInOrNull(row),
      'the clocks are pre-filled with the proposal even though the slice that answered it is 23 ' +
        'days stale — a stale proposal must be typed by the supervisor, never applied for him',
    ).toEqual({ inAt: '', outAt: '' })
    expect(
      screen.queryAllByDisplayValue(SUGGESTED_HOURS),
      'a decimal-hours value is on screen for a stale day — the totals path is not a proposal',
    ).toHaveLength(0)
  })

  it('never labels a captured row «معدّل» — SOURCE_FLAGS (enums.ts:150) is آلي/يدوي/مقترح/مرحّل, and an edited or degraded capture is يدوي', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()

    const row = await waitFor(() => rowFor(EMP_A_NAME))
    // The row's own editor is the only way to change its clocks: a supervisor's pair, typed
    // through the SAME shared sheet T-2 uses, so a split shift is typed the same way offline.
    await typePairInSheet(row, '08:00', '12:00')
    expect(
      clocksIn(row),
      'the shared sheet did not put the typed pair back on the row — the capture screen has no ' +
        'way to record WHEN the supervisor was in, only that he typed something',
    ).toEqual({ inAt: '08:00', outAt: '12:00' })

    // PRD.md:2276 / sync.ts:316-319: a manual entry's `source_flag` is `يدوي` — a real,
    // stored value (enums.ts:13-14: "the Arabic ones are not labels"), not the prototype's
    // invented `'معدّل'`. Stated rather than hidden; the absence half just below (no «معدّل»
    // anywhere) does not depend on that call at all.
    await waitFor(() => {
      if (within(row).queryAllByText('يدوي').length === 0) {
        throw new Error(
          'editing away from the suggestion never labels the row «يدوي» — ' +
            'the «الحالة» column is not reading the row\'s own drafts',
        )
      }
    })
    expect(
      screen.queryAllByText(/معدّل/),
      '«معدّل» is still on screen somewhere — it is not a SOURCE_FLAGS value at all (enums.ts:150)',
    ).toHaveLength(0)
  })

  it('a fixed-pay exempt contract-day renders «معفى من البصمة» with nothing to fill', async () => {
    // PD-673 R9 / §12.1, named for T-10 alongside T-1/T-2/T-3: an exempt contract-day is greyed
    // out and offered no clocks. The trap is that the ROSTER still proposes hours for him — the
    // roster rosters everybody — so «no proposal» is not the signal and the row must not look
    // like a normal working day that merely has nothing typed into it.
    serveSlice(FRESH_SCENARIO, [PROPOSAL], [EMP_A_CONTRACT.employment_contract_id])
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    expect(
      within(row).getByTestId(TESTIDS.t10.exemptRow),
      'the exempt contract-day never rendered «معفى من البصمة» — the row is offered to a ' +
        'supervisor whose contract needs no attendance at all',
    ).toBeTruthy()
    expect(
      within(row).getByTestId(TESTIDS.t10.exemptRow).textContent,
      'the row is not labelled in the supervisor\'s own words — R9\'s label is «معفى من البصمة», ' +
        'not an enum key and not a blank cell',
    ).toContain(EXEMPT_AR)
    expect(
      clocksInOrNull(row),
      'an exempt row still renders typable clocks — R9/§12.1 say there is nothing to fill, and ' +
        'a supervisor offered two empty boxes on a contract that needs no times will fill them',
    ).toBeNull()
  })

  it('Enter on either clock is the accept — no «حفظ» button, and the row becomes the supervisor\'s own', async () => {
    // ONE period, so the fast path is the whole story: the slice proposes `08:00 – 12:00`,
    // `SegmentCell` prefills it, and Enter on either clock records the row as that one pair.
    serveSlice(FRESH_SCENARIO, [PROPOSAL])
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    expect(clocksIn(row), 'the prefilled pair is not the proposal\'s own period').toEqual({
      inAt: PROPOSAL_CLOCKS.in_at,
      outAt: PROPOSAL_CLOCKS.out_at,
    })
    expect(
      within(row).getByText('مقترح'),
      'a row still holding the roster\'s own pair is not labelled «مقترح» before it is accepted',
    ).toBeTruthy()

    fireEvent.keyDown(within(row).getByTestId(TESTIDS.t10.segmentOut), { key: 'Enter' })

    expect(
      // Document-scoped, not row-scoped: the dialog renders in a portal, so a `within(row)`
      // query would pass no matter what Enter did.
      screen.queryByTestId(TESTIDS.t10.segmentSheet),
      'Enter opened the multi-segment dialog on a ONE-period day — the tablet has no «حفظ» on ' +
        'the cell, and a supervisor clearing 60 rows must never have to leave the one he is in',
    ).toBeNull()
    // D2: accepting the roster's OWN pair is a roster-suggestion acceptance, not a typed day, so
    // the row keeps «مقترح». It would read «يدوي» only if the supervisor had retyped a clock —
    // and asserting that here instead would credit a retyped hour the test never retypes.
    expect(
      within(row).getByText('مقترح'),
      'an accepted proposal the supervisor never retyped is no longer the roster\'s own — D2 ' +
        'hangs the origin on whether he changed a clock, and he changed nothing',
    ).toBeTruthy()

    // …and the rule is visible on the wire: a one-period fast path records the row's own pair.
    // No «سبب الإدخالات اليدوية» is asked for — the accepted pair IS the roster's own (D2), so
    // the sign-off dialog reports zero manual deviations.
    const before = outboxDepth()
    fireEvent.click(screen.getByRole('button', { name: 'توقيع واعتماد كشف اليوم' }))
    fireEvent.click(await screen.findByRole('button', { name: 'توقيع وإضافة للصادر' }))
    await waitFor(() => expect(outboxDepth()).toBeGreaterThan(before))
    const entry = await queuedEntry(EMP_A_CONTRACT.employment_contract_id)
    expect(entry?.payload.segments).toEqual([PROPOSAL_CLOCKS])
  })

  it('a SPLIT day never takes the fast path: Enter opens the sheet with BOTH periods and writes nothing', async () => {
    // §16/D7 — a two-period day, and the one row where the inline pair is not an editing
    // target. The fast path sends ONE segment and the server REPLACES the day's segment set,
    // so a split row that offered it would DROP the afternoon on the supervisor's next Enter:
    // two periods silently collapsed into one, on the tablet exactly as on the desk.
    serveSlice(FRESH_SCENARIO, [PROPOSAL, SECOND_PERIOD])
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    // The row shows BOTH periods as one read-only strip — not a two-clock form that could
    // only ever speak for the first one.
    const strip = within(row).getByTestId(TESTIDS.t10.segmentSplitOpen)
    expect(
      within(row).queryByTestId(TESTIDS.t10.segmentIn),
      'a split day still renders the inline IN clock — a two-clock form can only carry one ' +
        'period, so offering it on a two-period day is the collapse this guard prevents',
    ).toBeNull()
    expect(strip.textContent, 'the row does not show both of the roster\'s periods').toContain(
      PROPOSAL_CLOCKS.in_at,
    )
    expect(strip.textContent, 'the row does not show both of the roster\'s periods').toContain(
      SECOND_PERIOD_CLOCKS.in_at,
    )
    expect(strip.textContent).toContain(SECOND_PERIOD_CLOCKS.out_at)

    const outboxBefore = outboxDepth()
    fireEvent.keyDown(strip, { key: 'Enter' })

    // Enter OPENS the sheet…
    const sheet = await screen.findByTestId(TESTIDS.t10.segmentSheet)
    const clockIns = within(sheet).getAllByTestId(TESTIDS.t10.segmentIn)
    expect(
      clockIns.length,
      'the sheet opened without both periods — the split the roster proposed must arrive here ' +
        'in full, or saving it writes back a shorter day',
    ).toBe(2)
    expect((clockIns[0] as HTMLInputElement).value).toBe(PROPOSAL_CLOCKS.in_at)
    expect((clockIns[1] as HTMLInputElement).value).toBe(SECOND_PERIOD_CLOCKS.in_at)

    // …and nothing reached the outbox on the way. The row is still the roster's own until the
    // sheet is saved: an Enter that both opens a dialog and files a capture is two acts behind
    // one keystroke.
    expect(
      outboxDepth(),
      'opening the sheet queued a command before it was saved — a period set the supervisor ' +
        'has not confirmed yet must never leave the device',
    ).toBe(outboxBefore)

    // Saving the sheet is what records the day, and it records BOTH periods. The row is still
    // the roster's own proposal after the save (D2), so no «سبب الإدخالات اليدوية» is asked for
    // — a split the roster proposed is not a manual edit.
    fireEvent.click(within(sheet).getByTestId(TESTIDS.dialog.confirm))
    await waitFor(() => expect(screen.queryByTestId(TESTIDS.t10.segmentSheet)).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'توقيع واعتماد كشف اليوم' }))
    fireEvent.click(await screen.findByRole('button', { name: 'توقيع وإضافة للصادر' }))
    await waitFor(() => expect(outboxDepth()).toBeGreaterThan(outboxBefore))
    const entry = await queuedEntry(EMP_A_CONTRACT.employment_contract_id)
    expect(
      entry?.payload.segments,
      'the queue does not carry both periods — a split day that loses its second period is the ' +
        'silent data loss this test exists to prevent',
    ).toEqual([PROPOSAL_CLOCKS, SECOND_PERIOD_CLOCKS])
  })
})

// ── 4. the network can refuse outright, and the screen still works (PRD.md:2276) ───────────

describe('capture always works, even when the network is genuinely refusing (PRD.md:2276), never a demo switch standing in for it (T10OfflineCapture.tsx:136-139)', () => {
  it('keeps accepting an edit and queues the sign-off after every further request starts rejecting outright, once the slice has loaded', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    // Shidiya loses its signal mid-shift. Every further request now REFUSES — a rejected
    // fetch, not merely one the screen never made — which is the case the task brief
    // insists on over a simulated absence.
    fetchMock.mockImplementation(() =>
      Promise.reject(new TypeError('network unreachable — ما فيها بث')),
    )

    await typePairInSheet(row, '08:00', '12:00')
    await waitFor(() => {
      if (clocksInOrNull(row) === null) {
        throw new Error('the row did not accept the typed pair once the network was refusing')
      }
    })

    const before = outboxDepth()
    await chooseManualReason()
    fireEvent.click(screen.getByRole('button', { name: 'توقيع وإضافة للصادر' }))
    await waitFor(() => {
      expect(
        outboxDepth(),
        'signing off produced no locally-queued capture while the network was refusing — ' +
          '§2.15\'s outbox is meant to hold it regardless',
      ).toBeGreaterThan(before)
    })
    // DEGRADE, NOT REFUSE, all the way down: the row that got through is a SEGMENT pair, and
    // `accepted_suggestion` is false because the clocks are not the roster's proposal.
    const entry = await queuedEntry(EMP_A_CONTRACT.employment_contract_id)
    expect(entry?.payload.segments).toEqual([{ in_at: '08:00', out_at: '12:00' }])
    expect(entry?.payload.accepted_suggestion).toBe(false)
  })

  it('requires one sheet reason for typed rows and stores it on every queued manual_entry', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))
    await typePairInSheet(row, '08:00', '12:00')

    const before = outboxDepth()
    fireEvent.click(screen.getByRole('button', { name: 'توقيع واعتماد كشف اليوم' }))
    const submit = screen.getByRole('button', { name: 'توقيع وإضافة للصادر' })
    fireEvent.click(submit)
    expect(await screen.findByText(/اختر سبب إدخال الدوام/)).toBeTruthy()
    expect(outboxDepth(), 'a missing reason must not enter the outbox').toBe(before)

    fireEvent.change(await screen.findByTestId(TESTIDS.t10.manualReason), { target: { value: MANUAL_REASON_ID } })
    fireEvent.click(submit)
    await waitFor(() => expect(outboxDepth()).toBeGreaterThan(before))
    const entries = await listOutbox()
    const manual = entries.find((entry) => entry.command.kind === 'manual_entry')
    const sheetSign = entries.find((entry) => entry.command.kind === 'sheet_sign')
    expect(sheetSign?.command.kind === 'sheet_sign' ? sheetSign.command.payload.route : null).toEqual([])
    expect(manual?.command.kind).toBe('manual_entry')
    if (manual?.command.kind === 'manual_entry') {
      expect(manual.command.payload.reason_code_id).toBe(MANUAL_REASON_ID)
      // The pair the supervisor typed, not a total derived from it.
      expect(manual.command.payload.segments).toEqual([{ in_at: '08:00', out_at: '12:00' }])
    }
  })

  it('queues the SEGMENT payload, and the request bodies parse with the contracts (422 otherwise)', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    // THE WHOLE POINT OF THE LANE, seen from the SCREEN: a capture taken with no signal carries
    // WHEN, not HOW MANY. The outbox payload IS `POST /attendance/manual`'s body, so the replay
    // re-validates the same HH:mm pair a tablet keyboard produced rather than a number of hours
    // a supervisor was asked to trust.
    fireEvent.keyDown(within(row).getByTestId(TESTIDS.t10.segmentIn), { key: 'Enter' })
    const before = outboxDepth()
    fireEvent.click(screen.getByRole('button', { name: 'توقيع واعتماد كشف اليوم' }))
    fireEvent.click(screen.getByRole('button', { name: 'توقيع وإضافة للصادر' }))
    await waitFor(() => expect(outboxDepth()).toBeGreaterThan(before))

    const commands = (await listOutbox()).map((row) => row.command)
    const [entry] = commands.filter((c) => c.kind === 'manual_entry')
    expect(entry, 'signing a prefilled sheet queued no manual_entry').toBeTruthy()
    if (entry?.kind !== 'manual_entry') throw new Error('unreachable')
    expect(entry.payload).toMatchObject({
      contract_id: EMP_A_CONTRACT.employment_contract_id,
      entry_date: TODAY,
      segments: [PROPOSAL_CLOCKS],
      // Fresh slice, clocks untouched ⇒ this IS the roster's proposal, and D2 hangs the
      // segment's origin on the flag.
      accepted_suggestion: true,
      suggested_seconds: null,
    })
    expect(
      'seconds' in entry.payload,
      'the queued capture carries a DURATION — offline, a 06:00 → 15:30 day was recorded as ' +
        '«9.5» and re-validated as a number on replay (PD-673 R1)',
    ).toBe(false)

    // The 422 ORACLE. `manualEntrySchema` is the server's own body schema — reason rule
    // included — and `syncCommandSchema` is what the outbox row itself is stored as, so a
    // shape the server would refuse cannot sit in IndexedDB waiting for a replay.
    const asRequest = manualEntrySchema.safeParse(entry.payload)
    expect(
      asRequest.success,
      `the queued body would come back 422: ${JSON.stringify(asRequest.success ? null : asRequest.error.issues)}`,
    ).toBe(true)
    expect(segmentInputsSchema.safeParse(entry.payload.segments).success).toBe(true)
    for (const command of commands) {
      const parsed = syncCommandSchema.safeParse(command)
      expect(parsed.success, `a queued command does not parse: ${JSON.stringify(parsed.success ? null : parsed.error.issues)}`).toBe(true)
    }
  })

  it('a STALE sheet whose clocks happen to MATCH the stale proposal still queues the pair, and still claims nothing (sync.ts:317-319)', async () => {
    // The hardest half of «degrade, never refuse», seen from the screen: the supervisor types
    // exactly the pair the 23-day-old slice proposed. The capture must go out — refusing it
    // sends him back to paper — and it must go out as HIS record («يدوي»), because the roster
    // he was shown is no longer the server's. The server enforces the same rule from its side
    // («the client does not get to assert its own freshness», `record.ts:296-298`).
    serveSlice(STALE_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))
    await typePairInSheet(row, PROPOSAL_CLOCKS.in_at, PROPOSAL_CLOCKS.out_at)

    const before = outboxDepth()
    await chooseManualReason()
    fireEvent.click(screen.getByRole('button', { name: 'توقيع وإضافة للصادر' }))
    await waitFor(() => expect(outboxDepth()).toBeGreaterThan(before))

    const entry = await queuedEntry(EMP_A_CONTRACT.employment_contract_id)
    expect(entry?.payload.segments, 'a stale capture was refused or reshaped — the screen must degrade, not refuse').toEqual([PROPOSAL_CLOCKS])
    expect(
      entry?.payload.accepted_suggestion,
      'the client accepted its own 23-day-old proposal as the roster\'s — the record will read ' +
        '«مقترح» for a day the server never proposed in that form',
    ).toBe(false)
    expect(entry?.payload.suggested_seconds).toBeNull()
  })

  it('«غياب» is gone — a zero-length segment is exactly what R1 refuses, so nothing took its place', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_A_NAME))

    // The button wrote a typed «0» — a recorded zero. R1 refuses a zero-length segment (equal
    // clocks with no `ends_next_day`) and there is no honest segment row that spells «recorded
    // zero»: the cell has NO segments, which is a rest day, not an absence. Nothing replaced
    // it; «استعادة» is the only quick act left, and it restores the roster's own PAIRS.
    expect(
      within(row).queryByRole('button', { name: 'غياب' }),
      'the «غياب» button is back — it would queue a zero-length segment the server refuses, or ' +
        'worse, a duration where R1 says the record is a pair of clocks',
    ).toBeNull()
    await typePairInSheet(row, '08:00', '12:00')
    const restore = within(row).getByRole('button', { name: 'استعادة' })
    fireEvent.click(restore)
    expect(
      clocksIn(row),
      '«استعادة» did not put the roster\'s own pair back on the row — a supervisor who mistyped ' +
        'a clock has no one-act way back to the proposal',
    ).toEqual({ inAt: PROPOSAL_CLOCKS.in_at, outAt: PROPOSAL_CLOCKS.out_at })
  })

  it('the pencil opens the shared segment sheet: two ≥44 px clocks per period and «ينتهي في اليوم التالي»', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    await waitForSliceRequest()
    const row = await waitFor(() => rowFor(EMP_B_NAME))

    // T-2's dialog, T-10's ids: a split shift is typed the same way on a tablet with no signal
    // as on a desk, and the 24 h day has exactly one spelling (R1).
    const sheet = await openSegmentSheet(row)
    const clockIns = within(sheet).getAllByTestId(TESTIDS.t10.segmentIn)
    const clockOuts = within(sheet).getAllByTestId(TESTIDS.t10.segmentOut)
    expect(clockIns.length, 'the sheet opened with no clock pair to type into').toBeGreaterThanOrEqual(1)
    for (const clock of [...clockIns, ...clockOuts]) {
      expect(
        declaredTargetHeight(clock),
        'a sheet clock declares no ≥44px target — a supervisor is tapping this, not clicking it',
      ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }
    expect(
      within(sheet).getByText(ENDS_NEXT_DAY_AR),
      `the sheet never offers «${ENDS_NEXT_DAY_AR}» — R1 names equal clocks plus that flag as ` +
        'the ONLY spelling of a 24 h day, and without it a 24 h shift composes to zero',
    ).toBeTruthy()
    expect(within(sheet).getByTestId(TESTIDS.t10.segmentEndsNextDay)).toBeTruthy()
    // A split shift is addable from here, and the row is where the two periods live.
    fireEvent.click(within(sheet).getByTestId(TESTIDS.t10.segmentAdd))
    expect(
      within(sheet).getAllByTestId(TESTIDS.t10.segmentRow).length,
      '«إضافة فترة» did not add a second period — §16/D7: a split shift is n segments on ONE day',
    ).toBeGreaterThanOrEqual(2)
  })


  it('renders no «محاكاة الاتصال» switch standing in for the real connection state', () => {
    mount()
    // T10OfflineCapture.tsx:136-139: a `useState` toggle labelled "للعرض فقط" (display
    // only) that nothing else on the page reads from `fetch`. Once wired, offline is a real
    // network state — a failed request, `navigator.onLine` — never something a supervisor
    // flips for a demo.
    expect(
      screen.queryAllByText(/محاكاة الاتصال/),
      'the demo-only "محاكاة الاتصال — للعرض فقط" toggle (T10OfflineCapture.tsx:136-139) is ' +
        'still on screen',
    ).toHaveLength(0)
  })

  it('shows the server rejection receipt text for a refused offline sheet signature', async () => {
    const idempotencyKey = 'p5a-t10-sheet-sign-rejected'
    const rejectionText = 'لا توجد سلسلة اعتماد سارية لهذا العميل'
    await enqueueCommands([{
      idempotency_key: idempotencyKey,
      kind: 'sheet_sign',
      captured_at: '2026-08-26T08:00:00.000Z',
      reference_slice_id: '01SLICE000000000000P5AT10',
      department_id: '01DEPARTMENT00000000P5AT10',
      sheet_date: TODAY,
      payload: { signed_by: null, note: null, route: [] },
    }])
    await applyReceipts([{ idempotency_key: idempotencyKey, result: 'rejected', rejection_reason: rejectionText }], '2026-08-26T08:15:00.000Z')
    mount()

    const receipt = await screen.findByTestId(TESTIDS.t10.rejectionReceipt)
    expect(within(receipt).getByText(rejectionText)).toBeTruthy()
  })
})

// ── 5. touch targets — regression guard, not a gap (screens.md:24,108; PRD.md:2061; DS-54) ──

/** The declared height, read from the class list rather than computed layout — jsdom has no
 *  layout engine. Same helper shape as `t02.spec.tsx`'s, `r06.spec.tsx`'s and
 *  `e07.spec.tsx`'s `declaredTargetHeight`. */
function declaredTargetHeight(element: Element): number | null {
  const classes = element.getAttribute('class') ?? ''
  const arbitrary = /(?:^|\s)(?:min-)?h-\[(\d+)px\]/.exec(classes)
  if (arbitrary?.[1]) return Number(arbitrary[1])
  const scale = /(?:^|\s)(?:min-)?h-(\d+)(?:\s|$)/.exec(classes)
  if (scale?.[1]) return Number(scale[1]) * 4 // tailwind's 4px scale: h-11 is 44px
  return null
}
const TOUCH_MIN_PX = 44

describe('touch targets survive the wiring (screens.md:24,108; PRD.md:2061; DS-54) — a regression guard, not a gap', () => {
  it('keeps the sign-off action and every clock at ≥44px, against the slice\'s real rows', async () => {
    // Served and awaited (P3-T19): the wired screen's rows come from the cached slice, a
    // store read — measuring before it lands would measure the loading placeholder.
    serveSlice(FRESH_SCENARIO)
    const { container } = mount()
    await waitForSliceRequest()
    await waitFor(() => rowFor(EMP_A_NAME))

    // `Button touch` renders `min-h-[44px]` (ui/Button.tsx:29); the page passes `touch` on the
    // sign-off action already — this is largely true today and is asserted as the regression
    // guard it is, exactly as `t02.spec.tsx` does for T-2.
    const signOff = screen.getByRole('button', { name: 'توقيع واعتماد كشف اليوم' })
    expect(
      declaredTargetHeight(signOff),
      'the primary sign-off action declares no ≥44px target',
    ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)

    // The ROW's own clocks carry `min-h-[44px]` directly (`SegmentCell.tsx:158,172`) — the
    // shared T-2 touch row, which is the whole reason this screen stopped typing a number into
    // a 24 px box. A `type="number"` field here would mean the old decimal-hours screen is back.
    const clockInputs = Array.from(
      container.querySelectorAll(`input[data-testid="${TESTIDS.t10.segmentIn}"], input[data-testid="${TESTIDS.t10.segmentOut}"]`),
    )
    expect(
      clockInputs.length,
      'the sheet rendered no clock cells to check — the row is not the shared segment row',
    ).toBeGreaterThan(0)
    expect(
      container.querySelectorAll('input[type="number"]').length,
      'a decimal-hours field is back on T-10 — R1 sends segments, and a number box cannot say WHEN',
    ).toBe(0)
    for (const input of clockInputs) {
      expect(
        declaredTargetHeight(input),
        'a clock cell declares no ≥44px target — a supervisor is tapping this, not clicking it',
      ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }
  })
})

// ── P3-T37: the slice request names the tablet (PD-445; P3-T22 blocker 3) ──────────────
//
// `GET /sync/reference-data` learned `device_client_id` under PD-445: the server enrols the
// tablet on first contact and issues the slice TO it, which is what `POST /sync/outbox`'s
// `selectSliceGeneratedAt` (`issued_to = deviceId`) requires. A refresh that omits the id gets
// PD-306's unissued slice, and every capture against it replays as 404 — the gate's decisive red
// (STATUS.md, P3-T22 §3 item 11). The id is the PWA install id `pwa/device.ts` mints and keeps in
// the outbox database; `fake-indexeddb` (test/setup.ts) is what lets this file read it back.
describe('the slice request carries this tablet\'s device_client_id (P3-T37; PD-445; pwa/device.ts)', () => {
  it('GET /api/sync/reference-data?…&device_client_id=<the id in the outbox database> — the same id the replay signs with', async () => {
    serveSlice(FRESH_SCENARIO)
    mount()
    const call = await waitForSliceRequest()
    const { getDevice } = await import('../../src/pwa/device')
    const device = await getDevice()
    const url = new URL(call.url, 'http://localhost')
    expect(url.searchParams.get('device_client_id'), 'the tablet identifies itself so the slice is issued to it').toBe(device.device_client_id)
    expect(device.device_client_id.length, 'deviceClientId is min(8) (sync.ts:66)').toBeGreaterThanOrEqual(8)
  })
})
