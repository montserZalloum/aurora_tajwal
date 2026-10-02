import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Hours,
  attendanceRecordDetailSchema,
  postAdjustmentSchema,
  type AttendanceRecordDetailResponse,
  type DepartmentRow,
  type GridCell,
  type GridColumnTotal,
  type GridContractRow,
  type GridPersonGroup,
  type GridResponse,
  type GridTotals,
  type SiteRow,
} from '@tajwal/contracts'
import T08Adjustments from '../../src/pages/attendance/T08Adjustments'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import type { ReasonCodeRow } from '../../src/api/identity'
import type { PostAdjustmentResult } from '../../src/api/attendance'
import type { MeResponse } from '../../src/api/auth'

/**
 * T-8 «إدخال التعديلات والتجاوزات» (`screens.ts:108`, permission
 * `attendance.adjustment.create`, path `/attendance/adjustments`).
 *
 * ## What T-8 IS after the R8 rewrite: the ADJUSTMENTS screen, two acts, one endpoint
 *
 * T-8 is no longer the hours «from → to» correction form. It performs exactly TWO acts over
 * `POST /attendance/{id}/adjustments`, validated by `postAdjustmentSchema`
 * (`record.ts:656-687`):
 *
 *   **discretion ↑**           a raise, inside BR-16's ceiling, with a reason code AND a note;
 *   **approved_reduction ↓**   a cut, with a reason code and the approving person.
 *
 * The hours-only `correction` kind is GONE from this screen: a correction of *what happened*
 * is a segment change and belongs to T-6 (R8). `PUT /attendance/{id}` (`useAdjust`) still
 * exists for T-1/T-2/T-3/T-16's cells and this file pins that **T-8 never calls it**.
 * `grace` is the rounding rule's own act, never a person's click, so the screen never sends
 * it either — it only LABELS a `grace` row the trace may already carry (`STEP_KIND_LABEL`).
 *
 * ## Every mutating body is checked by the CONTRACTS schema, and a bad one gets a real 422
 *
 * The fetch stub below runs `postAdjustmentSchema.safeParse` over every body the screen POSTs
 * and answers a genuine 422 when it does not parse, so a save the screen got wrong fails in
 * this file instead of being congratulated by a fake 200. The body assertions run the SAME
 * schema over the recorded request — never a hand-written key list, which drifts the moment
 * the endpoint does (`a03.spec.tsx:875` already does this for `updateWorkPackageSchema`).
 *
 * BR-16 lives in that schema's own `superRefine` (`record.ts:668-686`): `to_seconds.seconds`
 * between 0 and 86400, and a `discretion` REFUSES a null note («the code is a dropdown, the
 * note is the sentence somebody has to defend»). The screen enforces the second one without
 * inventing a rule of its own — the save button stays disabled and the note field says why —
 * so both halves are asserted below: the form refuses, and the stub would 422 it anyway.
 *
 * ## PD-145 / BD-A29 — the reason, the actor, and the persisted ledger
 *
 * `attendanceRecordDetailSchema` (`record.ts:217-241`) is the `GET /attendance/{id}`
 * contract, and it parses at the wire boundary (`useAttendanceRecordDetail`,
 * `attendance.ts:194-205`) before the screen renders a row. Its `adjustments[]` carries
 * `reason_code_ar` and `actor_name_ar` **denormalised onto every row** — which is exactly
 * PD-145's second honest assertion ("every adjustment carries a REASON … the reason is shown,
 * per row, with its actor"). The ledger is the record's FULL ordered trace in database order,
 * never a delta of only what this one write changed: the append-only test below carries TWO
 * steps so the earlier one must survive beside the new one.
 *
 * `attendance_adjustment` is documented "Append-only for the application role: an adjustment
 * that was wrong is corrected by ANOTHER adjustment, which is also the only thing that leaves
 * the first one visible" (`record.ts:186-189`) — PD-145's third honest assertion.
 *
 * ## CITATION DRIFT, reported rather than silently used (carried from the pre-R8 pass)
 *
 * R-25 cited `record.ts:239, :286, :596-597` as the ledger's evidence that the GET exists.
 * Re-opened at those exact line numbers again during this migration: `:236-237` sits inside
 * `attendanceRecordDetailSchema`'s own `adjustments[]` (so the GET DOES have a contract, at
 * `:217-241` today), `:285-286` sits inside a punch-pair doc comment, and `:594-600` sits
 * inside a DIFFERENT `to_seconds` `superRefine` — none of the three is where PD-145 said it
 * was. The claims PD-145 was making are real and are at their current locations, verified
 * here: `:186-189` (append-only), `:217-241` (the ledger GET), `:656-687` (the write this
 * screen performs). Reported in this task's findings, not fixed here — this file may not edit
 * `DECISIONS.md` or the handoff.
 *
 * ## What DOES have a contract, and is this file's whole honest territory
 *
 * `postAdjustmentSchema` fixes the write's `kind` enum to the two acts (`record.ts:658`),
 * `to_seconds` as a `{ seconds }` object bounded to one day, a non-nullable
 * `reason_code_id` (`record.ts:660`), and `expected_version` as `z.int().min(1)`
 * (`record.ts:666`) for §2.15's optimistic-concurrency check.
 * `grace-vs-discretion.spec.ts` (landed, `api/test/gates/p3/grace-vs-discretion.spec.ts`)
 * owns WHY the `grace`/discretion split exists and is not re-proved here.
 *
 * ## Record selection
 *
 * `expected_version` is not optional, and its own doc says every caller "already holds the
 * number" from `GridCell.version`. T-8 has no grid of its own: it reads the DEPARTMENT GRID
 * for the chosen month and takes `record_id` / `version` off the selected day cell (a day
 * with no record cannot be adjusted, and a null version REFUSES the commit rather than
 * defaulting it — PD-288). The body assertion below pins the version to that cell's own `2`.
 *
 * ## The fetch stub (PD-164 / A.6 — no msw, no shared support file)
 *
 * `vi.stubGlobal('fetch', …)`, built fresh per test, exactly as `a09.spec.tsx:27-29` and
 * `t06.spec.tsx:98-106` already do. `T08Adjustments.tsx` is imported directly.
 *
 * The stub reads the URL as `String(input)` and the method/body off `init` only, never off a
 * `Request` object (`a03.spec.tsx:282` does the same) — house convention across the landed
 * suite, not a gap of this file's own. Every path below starts `/api` (CONVENTIONS §4:72).
 *
 * **`PUT /api/attendance/{id}` IS DELIBERATELY UNSERVED.** A regression that put it back
 * would be recorded by `calls` (every request is recorded BEFORE it is answered, so even a
 * body the stub then refuses is visible) and would come back a 501 instead of quietly
 * succeeding — the negative assertions below therefore fail on the request, not on the shape
 * of a reply the stub invented.
 *
 * ## Wired-toolbar + grid fixtures (P3-T15 lane B — PD-286's pattern, fixture-only)
 *
 * T-8 has no grid of its own, but its "الموظف" picker and the `record_id`/`version` a save
 * needs both come from `useGrid` once wired. `mount()` therefore serves, before `render`:
 * `GET /api/sites` (one `SiteRow`), `GET /api/sites/{id}/departments` (one `DepartmentRow`,
 * auto-selected), `GET /api/attendance/grid` (one `GridContractRow` carrying
 * `CONTRACT_ID`/`PERSON_ID` with a real record on day 1: `record_id: RECORD_ID`,
 * `version: 2`, `hours: '8.0'`, every other day blank), `GET /api/reason-codes` (one row,
 * `id: 'RC-01'` — the value `fillAndSubmit()` sets on the reason `<select>`; a fixture
 * UI-catalogue id, opaque like any other, and NOT `REASON_CODE_ID`, which the ledger fixture
 * carries on its own `reason_code_id` — the two are different things). `GET /api/auth/me` is
 * served from `meResponse` too: the screen gates its whole form on
 * `attendance.adjustment.create` and reads a reduction's approver from the same session, so
 * without it there is no save button to press at all.
 *
 * `fillAndSubmit()` `await waitFor`s its first `<select>` read, because the employee list is
 * a network round trip away rather than a synchronous read.
 *
 * ## Label lookup: a deliberate divergence from `t06.spec.tsx`'s `selectNear`
 *
 * `t06`'s helper locates a `<Field>` by `screen.getByText(labelText)`. Doing that here for
 * "الموظف" or "اليوم" can throw *"Found multiple elements"* — the adjustments log's own
 * column headers are Arabic text too. This file's `labelEl` therefore searches `<label>`
 * elements only (`Field.tsx:19` is the one `Field` renders; `Checkbox`/`Toggle`,
 * `Field.tsx:47, 59`, also render one but neither is imported by `T08Adjustments.tsx`),
 * which a `<th>` never is — verified against `DataTable.tsx:85`.
 *
 * ## Rework (critic pass) — this file's migration off the retired endpoint
 *
 * This file used to pin `PUT /api/attendance/{id}` and `adjustRecordSchema` throughout. R8
 * retired that path for THIS screen (T-1/T-2/T-3/T-16 still use it), so every one of those
 * blocks was repointed rather than deleted: the intent that survives the new model is still
 * asserted — a save reaches the network, the body is one the endpoint's own schema accepts,
 * the version is the grid cell's, an Idempotency-Key rides along, the reason and the actor
 * come from the record-detail read, and the prior step survives beside the new one. What is
 * genuinely obsolete under the new model is the `!== 'grace'`-only kind check (it is now
 * "one of the two acts"), and that is stated in the test's own name rather than smuggled in.
 *
 * ## Boundaries — what this file does NOT assert
 *
 * No response shape for `GET /api/attendance/{id}` beyond the contracts schema the hook
 * itself parses with. No exact `to_seconds` value: it is the hours input converted through
 * the contracts' own `Hours.fromDecimalHours`, and asserting a number this file would have to
 * compute is exactly what CONVENTIONS §5 forbids ("a test that asserts a number the
 * implementer computed is not a test") — the schema's own 0..86400 bound is what is checked.
 * No `DiscretionCeilingExceededDetails` 422 handling or the 409 `SegmentConflictOpen` link:
 * both are wired from the server's `details` today (`T08Adjustments.tsx:140-158`) and how a
 * refusal is worded is a wiring choice, not a fact any contract fixes.
 */

// ── the screen under test ────────────────────────────────────────────────────

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T8 = screenDef('T-8')

// ── the fetch stub (PD-164 / A.6) ────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | (() => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

/** `GET /attendance/{id}` — the persisted ledger the log table reads. */
const ATTENDANCE_ID_PATH = /^\/api\/attendance\/[^/?]+$/
/** `GET /auth/me` — the session bootstrap. */
const AUTH_ME_PATH = /^\/api\/auth\/me(\?.*)?$/
/** PD-673 R8: the ONLY write this screen performs (`manual-entry.controller.ts:129`). */
const ADJUSTMENTS_PATH = /^\/api\/attendance\/[^/?]+\/adjustments$/

/** The session's own display name — also what the screen shows as a reduction's approver,
 *  because the server stamps the actor from the session (`T08Adjustments.tsx:197-199`). */
const SESSION_DISPLAY_NAME = 'عدّل الدوام'

/** A supervisor who may adjust (so the form's save button is rendered at all) and may open the
 *  punch inspector (so the 409 refusal link is offered). A test that needs a narrower session
 *  re-assigns `meResponse` and re-serves it — `serve` unshifts, so the later one wins. */
function defaultMe(): MeResponse {
  return {
    user: { id: 'USER-T8-ADJUSTER', login: 'adj@tajwal.jo', display_name: SESSION_DISPLAY_NAME },
    realm: 'staff',
    roles: ['site_supervisor'],
    permissions: ['attendance.adjustment.create', 'attendance.punch.manage'],
    scopes: [],
    field_visibility: {},
  }
}

let meResponse: MeResponse = defaultMe()

beforeEach(() => {
  // G-12: the screen opens on the business clock. Pin it inside the seeded August so the
  // fixtures below keep their opening day/month. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-18T09:00:00+03:00'))
  routes = []
  calls = []
  meResponse = defaultMe()
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    // Recorded BEFORE it is answered, so a request the stub then refuses is still visible to
    // the assertions — a negative assertion must not be able to pass because the call was
    // dropped rather than checked.
    calls.push({ method, url, init })
    // Every mutating body is checked by the CONTRACTS schema first, and the stub answers a real
    // 422 rather than a success the server would refuse (brief: the stub VALIDATES every
    // mutating body with the contracts Zod schema and answers 422 otherwise).
    if (method === 'POST' && ADJUSTMENTS_PATH.test(url)) {
      const body = JSON.parse(String(init.body ?? '{}')) as unknown
      const parsed = postAdjustmentSchema.safeParse(body)
      if (!parsed.success) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              code: 'ValidationFailed',
              message_ar: 'جسم التعديل غير صالح',
              message_en: `adjustments body is not postAdjustmentSchema: ${JSON.stringify(parsed.error.issues)}`,
            }),
            { status: 422, headers: { 'content-type': 'application/json' } },
          ),
        )
      }
    }

    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply() : route.reply
      // A response FACTORY, not a shared response — a body stream can be consumed once
      // (`app/test/api-client.spec.ts`).
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this file answers that request — returned as an envelope, not thrown, so
    // an unhandled route shows up in the failure message rather than a generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t08.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  // `GET /auth/me` — the permission gate AND the approver of a reduction (`defaultMe`).
  serve('GET', AUTH_ME_PATH, () => ({ body: meResponse }))
  // PD-673 R8: the ONLY write this screen performs, and deliberately the ONLY one served — no
  // `PUT /api/attendance/{id}` route exists in this file (see the header note), so putting the
  // retired call back shows up as a recorded request AND a 501, never as a green save.
  serve('POST', ADJUSTMENTS_PATH, () => ({ body: POST_ADJUSTMENT_RESULT }))
  // The ledger grows only once the POST has landed: before any save the record has no
  // documented step, after it the full persisted trace is there to re-read.
  serve('GET', ATTENDANCE_ID_PATH, () => ({ body: detailResponse(adjustmentPosts().length > 0) }))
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

/** Every `POST /attendance/{id}/adjustments` the screen has made so far — the new write. */
function adjustmentPosts() {
  return callsTo('POST', ADJUSTMENTS_PATH)
}

/** The retired `PUT /attendance/{id}` write, which this screen must never perform. */
function deprecatedAdjustPuts() {
  return callsTo('PUT', ATTENDANCE_ID_PATH)
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function mount() {
  // PD-286 (see the header note) — the wired toolbar's + grid's catalogue, served BEFORE
  // render: the site/department pickers read GET /api/sites and /api/sites/{id}/departments,
  // the "الموظف" picker and the record/version a save needs read GET /api/attendance/grid,
  // and "رمز السبب" reads GET /api/reason-codes. `serve` unshifts, so these land AHEAD of
  // `beforeEach`'s PUT stub — no overlap, different methods.
  serve('GET', /^\/api\/sites(?:\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(?:\?.*)?$/, {
    body: { rows: [DEPARTMENT_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/attendance\/grid(\?|$)/, { body: T8_GRID_RESPONSE })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_UI_ROW], total_row_count: 1, totals: {} } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T8.path]}>
        <T08Adjustments screen={T8} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** See the header's "Label lookup" note: `<label>` only, never `screen.getByText`. */
function labelEl(labelText: string): HTMLLabelElement {
  const label = Array.from(document.querySelectorAll('label')).find((el) =>
    (el.textContent ?? '').trim().startsWith(labelText),
  )
  if (!label) throw new Error(`no <label> starting with "${labelText}" is on the page`)
  return label as HTMLLabelElement
}

function selectNear(labelText: string): HTMLSelectElement {
  const field = labelEl(labelText).closest('div')
  const select = field?.querySelector('select')
  if (!select) throw new Error(`no <select> found near the "${labelText}" label`)
  return select as HTMLSelectElement
}

// ── the fixtures of the two contracts this screen reads and writes ───────────

const RECORD_ID = 'ATT-RECORD-T8-0001'
const ADJUSTMENT_ID = 'ATTADJ-T8-0001'
const PERSON_ID = 'PERSON-T8-0001'
const CONTRACT_ID = 'CT-T8-0001'
const ENTRY_DATE = '2026-08-05'
/** The hours the operator TYPES into the field, in the field's own decimal-hours units. Every
 *  expectation about them is derived through the CONTRACTS' `Hours.fromDecimalHours` (INV-5:
 *  never `Number()`/`parseFloat` on an hours value), never by arithmetic in this file. */
const RAISE_HOURS = '9'
/** A DATABASE reason-code id (`id` = `common.ts:109`), never the UI's short display code
 *  ('RC-01') — the two are different things: the REQUEST carries what the picker chose, and the
 *  ledger fixture carries what the server resolved it to. */
const REASON_CODE_ID = 'REASONCODE-ATTADJ-01'
/** Deliberately NOT a label the reason catalogue can produce — a match on this string can only
 *  have come from the mocked server response, never by coincidence from a `<option>` the screen
 *  renders out of `GET /api/reason-codes`. */
const REASON_CODE_AR = 'سبب معتمد من الخادم لهذا التعديل تحديدًا'
/** Likewise a name nothing else in this file (or the session fixture) can produce: only the
 *  mocked record-detail response carries it, so its presence proves a READ. */
const ACTOR_NAME_AR = 'سامر أبو غزالة'

/**
 * The PRIOR step of the same record's ledger — an adjustment this record already had BEFORE
 * this file's save, mocked so the append-only test below (§ "the log is append-only") can prove
 * the screen keeps rendering it once a NEW step is added. Distinct ids and distinct Arabic
 * strings from `REASON_CODE_AR`/`ACTOR_NAME_AR` above, so a screen that renders only "the
 * adjustment I just sent" — dropping this one — fails on a name unique to it, not on a
 * coincidental match with the new step's own text. (`reason_code_id` has no column here:
 * `attendanceRecordDetailSchema.adjustments[]` carries the denormalised `reason_code_ar` and
 * not the database id, `record.ts:226-237`.)
 */
const PRIOR_ADJUSTMENT_ID = 'ATTADJ-T8-PRIOR-0000'
const PRIOR_REASON_CODE_AR = 'سبب معتمد من الخادم لتعديل سابق على هذا السجل'
const PRIOR_ACTOR_NAME_AR = 'ياسمين الحوراني'

/**
 * What `fillAndSubmit()` types into the note field, and what the ledger fixture carries on the
 * row that produces — ONE source for both, so the request and the mocked answer cannot drift
 * apart.
 *
 * A `discretion` REFUSES a null note (BR-16, `postAdjustmentSchema`'s `superRefine`,
 * `record.ts:677-685`): «the code is a dropdown, the note is the sentence somebody has to
 * defend». This sentence is what makes a raise possible at all, which is why the refusal to
 * send one without it is asserted below.
 */
const NOTE_TEXT = 'موافقة شفوية موثّقة في محضر الاجتماع الصباحي.'

/**
 * The record's persisted ledger — the FULL ordered trace `GET /attendance/{id}` returns
 * (`attendanceRecordDetailSchema`, `record.ts:217-241`), never a delta of only the last write.
 *
 * The numbers tell one deliberate story, consistent with the grid fixture further down: the
 * device produced 8 h, an earlier `correction` (written on T-6, not here) lifted payable hours
 * to 8.5, and the raise this file performs lands them at 9. So `from_seconds` on the new row
 * is the RUNNING BASE the payable layer had reached (`record.ts:190-193`) rather than the
 * device's own seconds, and the form's pre-filled "hours now" is the 8.5 that correction left.
 */
const LEDGER_STEPS: AttendanceRecordDetailResponse['adjustments'] = [
  {
    attendance_adjustment_id: PRIOR_ADJUSTMENT_ID,
    ordinal: 1,
    kind: 'correction',
    from_seconds: { seconds: 28_800 },
    to_seconds: { seconds: 30_600 },
    reason_code_ar: PRIOR_REASON_CODE_AR,
    note: 'تصحيح موثّق قبل هذا الحفظ.',
    actor_name_ar: PRIOR_ACTOR_NAME_AR,
    at: '2026-08-20T07:15:00.000Z',
  },
  {
    attendance_adjustment_id: ADJUSTMENT_ID,
    ordinal: 2,
    kind: 'discretion',
    from_seconds: { seconds: 30_600 },
    to_seconds: { seconds: 32_400 },
    reason_code_ar: REASON_CODE_AR,
    note: NOTE_TEXT,
    actor_name_ar: ACTOR_NAME_AR,
    at: '2026-08-26T06:24:00.000Z',
  },
]

/**
 * The 200 of `POST /attendance/{id}/adjustments`, typed with the hook's REAL result type.
 *
 * `PostAdjustmentResult` is declared in `app/src/api/attendance.ts:374-387`, not in
 * `@tajwal/contracts`: the contracts package has a schema for this endpoint's REQUEST
 * (`postAdjustmentSchema`) and none for its response, which is why `usePostAdjustment` does
 * not `.parse` the reply either. Typing the fixture with that type keeps a shape this file
 * invented from passing as one the server sends (R-24).
 */
const POST_ADJUSTMENT_RESULT: PostAdjustmentResult = {
  adjustment: {
    id: ADJUSTMENT_ID,
    attendance_record_id: RECORD_ID,
    kind: 'discretion',
    from_seconds: 30_600,
    to_seconds: 32_400,
    reason_code_id: REASON_CODE_ID,
    note: NOTE_TEXT,
    at: '2026-08-26T06:24:00.000Z',
  },
  record: { id: RECORD_ID, device_seconds: 28_800, payable_seconds: 32_400 },
}

function detailResponse(withHistory: boolean) {
  return attendanceRecordDetailSchema.parse({
    record: {
      id: RECORD_ID,
      version: 2,
      entry_date: ENTRY_DATE,
      device_seconds: { seconds: 28_800 },
      payable_seconds: { seconds: 32_400 },
    },
    adjustments: withHistory ? LEDGER_STEPS : [],
    trace_id: '01TRACE0000000000000T08DET',
  })
}

// ── the wired toolbar's + grid's catalogue (P3-T15 — PD-286's pattern; see the header note) ──
// Shaped from `SiteRow`/`DepartmentRow` (packages/contracts/src/org.ts), `GridResponse`
// (packages/contracts/src/attendance/grid.ts) and `ReasonCodeRow` (src/api/identity.ts:
// 142-152) — `t02.spec.tsx`'s and `t03.spec.tsx`'s same fixture shapes.

const T8_LEGAL_ENTITY_ID = '01LEGALENTITY00000T08STUB1'
const T8_DEPARTMENT_ID = 'DEPT-T8-STUB1'
const T8_DAYS_IN_MONTH = 31

const SITE_ROW: SiteRow = {
  id: 'JPMC',
  legal_entity_id: T8_LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000T08STUB1',
  code: 'JPMC',
  name_ar: 'الفوسفات — الشيدية',
  name_en: null,
  geo_label: null,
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
  id: T8_DEPARTMENT_ID,
  legal_entity_id: T8_LEGAL_ENTITY_ID,
  site_id: 'JPMC',
  code: 'JPMC-T8',
  name_ar: 'قسم اختبار T-8',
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

/** `id: 'RC-01'` is the value `fillAndSubmit()` sets on the reason `<select>` — an opaque
 *  fixture UI-catalogue id, and NOT `REASON_CODE_ID` above (see the header note). */
const REASON_CODE_UI_ROW: ReasonCodeRow = {
  id: 'RC-01',
  domain: 'attendance_correction',
  code: 'RC-01',
  name_ar: 'خطأ إدخال — تصحيح',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2026-01-04T07:00:00.000Z',
  retired_at: null,
}

function t8TotalsOf(actual: string): GridTotals {
  // Six of seven are phase-4's and null until it lands (grid.ts:256-260) — never 0.
  return { actual, matloub: null, basic: null, ot_authorised: null, ot_unauthorised: null, rest: null, holiday: null }
}

/** Day 1 carries the real record `handleSubmit()` adjusts; every other day is blank
 *  (`record_id`/`version` null) — INV-7, and irrelevant to a form that defaults `day` to 1.
 *
 *  Its `hours` is `'8.5'` because that is the PAYABLE hours the prior ledger step left behind
 *  (`LEDGER_STEPS[0]` lifts the device's 8 h to 30_600 s), so the form's pre-filled "hours now"
 *  and the ledger's `from_seconds` tell the same story — and the operator's `RAISE_HOURS` is a
 *  raise above it rather than a re-typing of what is already there. */
function t8GridCell(day: number): GridCell {
  const date = `2026-08-${String(day).padStart(2, '0')}`
  if (day !== 1) {
    return {
      segments: [],
      segment_count: 0,
      has_open_evidence: false,
      contract_exempt: false,
      day, date, hours: null, kind: 'عمل', adjusted: false, corrected: false, source: null, crosses_midnight: false,
      locked: false, out_of_roster: false, out_of_roster_accepted_at: null, record_id: null, version: null,
      suggested_hours: null, times_unknown: false, midnight_split: null, note: null,
    }
  }
  return {
    segments: [],
    segment_count: 0,
    has_open_evidence: false,
    contract_exempt: false,
    day, date, hours: '8.5', kind: 'عمل', adjusted: false, corrected: false, source: 'آلي', crosses_midnight: false,
    locked: false, out_of_roster: false, out_of_roster_accepted_at: null, record_id: RECORD_ID, version: 2,
    suggested_hours: null, times_unknown: false, midnight_split: null, note: null,
  }
}

const T8_CONTRACT_ROW: GridContractRow = {
  employment_contract_id: CONTRACT_ID,
  site_id: 'JPMC',
  department_id: T8_DEPARTMENT_ID,
  department_name_ar: DEPARTMENT_ROW.name_ar,
  job_title_ar: 'مسمى اختبار T-8',
  attendance_type: 'شهري',
  pattern_code: null,
  cells: Array.from({ length: T8_DAYS_IN_MONTH }, (_, i) => t8GridCell(i + 1)),
  totals: t8TotalsOf('8.5'),
}

const T8_PERSON_GROUP: GridPersonGroup = {
  person_id: PERSON_ID,
  job_no: 'T8-01',
  name_ar: 'اسم اختبار T-8',
  site_id: 'JPMC',
  contract_count: 1,
  alerts: [],
  totals: t8TotalsOf('8.5'),
  rows: [T8_CONTRACT_ROW],
}

const T8_COLUMN_TOTALS: GridColumnTotal[] = Array.from({ length: T8_DAYS_IN_MONTH }, (_, i) => ({
  day: i + 1,
  date: `2026-08-${String(i + 1).padStart(2, '0')}`,
  hours: '0.0',
  headcount: 0,
  locked: false,
}))

const T8_GRID_RESPONSE: GridResponse = {
  department_id: T8_DEPARTMENT_ID,
  department_name_ar: DEPARTMENT_ROW.name_ar,
  period: '2026-08',
  classification_coverage: {
    status: 'complete', records: 1, classified: 1, missing: 0, stale: 0, halted: 0,
    in_flight: null, in_flight_error: null, last_run_at: null,
  },
  days_in_month: T8_DAYS_IN_MONTH,
  locked_days: [],
  groups: [T8_PERSON_GROUP],
  column_totals: T8_COLUMN_TOTALS,
  total_row_count: 1,
  total_person_count: 1,
  groups_with_alerts: 0,
  totals: t8TotalsOf('8.5'),
  generated_at: '2026-08-26T06:00:00.000Z',
  trace_id: '01TRACE0000000000000T08GR1',
}

/**
 * The two acts `postAdjustmentSchema.kind` admits (`record.ts:658`) and the only two the
 * screen offers (`T08Adjustments.tsx:91`). Named here so the assertions can say "one of the two
 * acts" instead of a bare `!== 'correction'`.
 */
const ACTS = ['discretion', 'approved_reduction'] as const
type Act = (typeof ACTS)[number]

/** The save button, by the screen's own testid rather than by its Arabic label — the label
 *  changes to «جارٍ الحفظ…» while the request is in flight. */
function saveButton(): HTMLButtonElement {
  return screen.getByTestId(TESTIDS.t8.save) as HTMLButtonElement
}

/**
 * Fills the form the way a supervisor does, then presses save.
 *
 * The employee list is a network round trip (GET /api/sites → /departments →
 * /attendance/grid), so the first `<select>` read waits for a real option. The day stays at its
 * default `1` — the one the grid fixture puts a record on. The act defaults to `discretion`
 * (the raise); the hours are TYPED rather than left at the pre-filled payable hours, so the
 * request is a real raise rather than a re-typing of what is already there; and the note
 * carries `NOTE_TEXT`, because BR-16 refuses a `discretion` without one.
 *
 * `note: null` deliberately leaves the note EMPTY — that is the refusal case, and it must be
 * reachable without pressing anything the form has already disabled.
 */
async function fillAndSubmit(options: { act?: Act; note?: string | null } = {}): Promise<void> {
  const { act = 'discretion', note = NOTE_TEXT } = options
  const employeeSelect = await waitFor(() => {
    const select = selectNear('الموظف')
    if (!Array.from(select.options).some((opt) => opt.value !== '')) {
      throw new Error('T-8 offers no selectable employee — the catalogue has not landed yet')
    }
    return select
  })
  const contractId = Array.from(employeeSelect.options).find((opt) => opt.value !== '')?.value
  if (!contractId) throw new Error('T-8 offers no selectable employee — the form cannot be filled')
  fireEvent.change(employeeSelect, { target: { value: contractId } })

  fireEvent.change(screen.getByTestId(TESTIDS.t8.kind), { target: { value: act } })
  fireEvent.change(selectNear('رمز السبب'), { target: { value: 'RC-01' } })
  fireEvent.change(screen.getByTestId(TESTIDS.t8.to), { target: { value: RAISE_HOURS } })
  if (note !== null) {
    fireEvent.change(screen.getByTestId(TESTIDS.t8.note), { target: { value: note } })
  }
  fireEvent.click(saveButton())
}

/** The body the screen POSTed, as the wire carries it. Every assertion below runs the
 *  endpoint's OWN schema over this, never a hand-written key list. */
function postBody(index = 0): Record<string, unknown> {
  const call = adjustmentPosts()[index]
  if (!call) throw new Error(`no POST /api/attendance/{id}/adjustments at index ${index} was recorded`)
  return JSON.parse(String(call.init.body ?? '{}')) as Record<string, unknown>
}

async function waitForAdjustmentPost(): Promise<void> {
  await waitFor(() =>
    expect(
      adjustmentPosts().length,
      'T-8 never sent POST /api/attendance/{id}/adjustments — the ONLY write this screen performs ' +
        '(PD-673 R8). The save button was pressed and no request left the browser.',
    ).toBeGreaterThan(0),
  )
}

// ── the save must reach POST /api/attendance/{id}/adjustments, shaped by postAdjustmentSchema ──

describe('T-8 saves through POST /api/attendance/{id}/adjustments — never only into local component state (record.ts:656-687, PD-673 R8)', () => {
  it('sends POST /api/attendance/{id}/adjustments for the record it selected in the grid', async () => {
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    const [post] = adjustmentPosts()
    // The exact URL and verb, not merely "something was sent" — this screen's whole write
    // surface is one endpoint, and the retired one is one path segment away.
    expect(post?.method, 'the adjustment was not sent as a POST').toBe('POST')
    expect(post?.url, 'the adjustment did not go to the adjustments endpoint').toBe(
      `/api/attendance/${RECORD_ID}/adjustments`,
    )
  })

  it('sends a body postAdjustmentSchema itself accepts — the two acts, to_seconds as {seconds}, a real reason_code_id, and the grid cell\'s own expected_version', async () => {
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    // Checked against the schema the API validates this request with (as `a03.spec.tsx:875`
    // already does for `updateWorkPackageSchema`), never against a hand-written key list — so
    // this assertion cannot drift away from the endpoint.
    const parsed = postAdjustmentSchema.safeParse(postBody())
    if (!parsed.success) {
      throw new Error(
        `the POST body is not a valid postAdjustmentSchema payload: ${JSON.stringify(parsed.error.issues)}`,
      )
    }
    const sent = parsed.data

    // The raise is a statement of INTENT the server checks against the numbers
    // (`record.ts:640-648`), so the kind on the wire is asserted, not merely "not grace".
    expect(sent.kind, 'the raise was not sent as a discretion').toBe('discretion')
    // `to_seconds` is the payable TARGET in `{ seconds }` units — never a delta, never a
    // float. The expectation is the CONTRACTS' own conversion of what was typed, not a number
    // computed in this file (INV-5).
    expect(sent.to_seconds, 'to_seconds is not the typed hours converted by the contracts').toEqual(
      Hours.fromDecimalHours(RAISE_HOURS).toJSON(),
    )
    // The reason the OPERATOR picked is what travels — the picker is the only source of it.
    expect(sent.reason_code_id, 'the request does not carry the chosen reason code').toBe('RC-01')
    // BR-16: the note is not decoration on a raise; the schema refuses the request without it.
    expect(sent.note, 'the discretion went out without the note BR-16 requires').toBe(NOTE_TEXT)
    expect(sent.override_id, 'override_id must be null — nothing on this screen attaches one').toBeNull()
    // §2.15 optimistic concurrency: the version comes from the selected grid cell, and this
    // file pins it to that cell's own `2` rather than accepting any integer.
    expect(Number.isInteger(sent.expected_version), 'expected_version is not an integer').toBe(true)
    expect(sent.expected_version, 'expected_version must be >= 1 (record.ts:666)').toBeGreaterThanOrEqual(1)
    expect(sent.expected_version, "expected_version must be the grid cell's own version (2)").toBe(2)
  })

  it('never sends the retired PUT /api/attendance/{id} — the adjustments POST is its ONLY mutation', async () => {
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    expect(
      deprecatedAdjustPuts().length,
      'T-8 sent PUT /api/attendance/{id} — R8 gave this screen POST /attendance/{id}/adjustments; ' +
        'the hours-correction write stays with T-6 and with T-1\'s grid cell',
    ).toBe(0)
    // Stronger than the one verb: EVERY mutation this session made is the new endpoint. A
    // second write introduced anywhere else in the save path fails here too.
    expect(
      calls.filter((call) => call.method !== 'GET').map((call) => `${call.method} ${call.url}`),
      'T-8 performed a mutation that is not POST /api/attendance/{id}/adjustments',
    ).toEqual([`POST /api/attendance/${RECORD_ID}/adjustments`])
  })

  it('offers exactly the two acts — there is no `correction` left to pick, because a correction of what happened is a segment change on T-6', async () => {
    mount()
    // Rendered unconditionally (unlike the segments panel), so it is readable right away — but
    // it is disabled until a contract is chosen, which says nothing about what it offers.
    const kindSelect = screen.getByTestId(TESTIDS.t8.kind) as HTMLSelectElement
    expect(
      Array.from(kindSelect.options).map((opt) => opt.value),
      'the act picker offers something other than the two acts postAdjustmentSchema admits',
    ).toEqual([...ACTS])
  })

  it('never sends kind: "correction" or kind: "grace" on either act — grace is the rounding rule\'s own row, correction belongs to T-6', async () => {
    mount()
    await fillAndSubmit({ act: 'approved_reduction', note: null })
    await waitForAdjustmentPost()

    const kind = postBody()['kind']
    expect(kind, 'T-8 sent kind: "grace" — a human adjustment can never be one').not.toBe('grace')
    expect(kind, 'T-8 sent kind: "correction" — that write moved to T-6 with the segments').not.toBe('correction')
    expect(
      ACTS.includes(kind as Act),
      `kind "${String(kind)}" is not one of the two acts postAdjustmentSchema admits (record.ts:658)`,
    ).toBe(true)
    // And the reduction is a cut, not a raise in disguise: the screen's act picker drove it.
    expect(kind, 'the chosen act never reached the wire').toBe('approved_reduction')
  })

  it('shows the approver of a reduction as the person saving it — the server stamps the actor, so it is read from the session and never asked', async () => {
    mount()
    await fillAndSubmit({ act: 'approved_reduction', note: null })
    await waitForAdjustmentPost()

    expect(screen.getByTestId(TESTIDS.t8.approver).textContent, 'the approver is not the session\'s own name').toBe(
      SESSION_DISPLAY_NAME,
    )
  })

  it('refuses to send a discretion with no note — BR-16: the reason code is a dropdown, the note is the sentence somebody defends', async () => {
    mount()
    // Fill everything a raise needs EXCEPT its note.
    const employeeSelect = await waitFor(() => {
      const select = selectNear('الموظف')
      if (!Array.from(select.options).some((opt) => opt.value !== '')) throw new Error('no employee yet')
      return select
    })
    fireEvent.change(employeeSelect, { target: { value: CONTRACT_ID } })
    fireEvent.change(selectNear('رمز السبب'), { target: { value: 'RC-01' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t8.to), { target: { value: RAISE_HOURS } })

    expect(saveButton().disabled, 'a discretion with no note can still be saved — BR-16 is the schema\'s rule, not an optional one').toBe(true)
    expect(
      screen.getByText('هذا التعديل يتطلب ملاحظة موثّقة قبل الحفظ.').textContent,
      'the form says nothing about why the save is blocked',
    ).toBeTruthy()

    // Clicking a disabled save must not reach the network at all — not even a request the
    // stub would then 422.
    fireEvent.click(saveButton())
    await waitFor(() => expect(saveButton().disabled, 'the button re-enabled itself with no note').toBe(true))
    expect(
      adjustmentPosts().length,
      'T-8 POSTed a discretion with no note — the form must refuse it before the network',
    ).toBe(0)
  })

  it('carries an Idempotency-Key header (CONVENTIONS §4:73) — a retried save on a bad connection must not double the adjustment', async () => {
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    const [post] = adjustmentPosts()
    expect(
      headerOf(post?.init ?? {}, 'Idempotency-Key'),
      'the adjustments POST carries no Idempotency-Key',
    ).toBeTruthy()
  })
})

/**
 * The stub's own rule, tested because every save above passes THROUGH it: a body
 * `postAdjustmentSchema` rejects gets a real 422, not the 200 a fake server would hand back.
 * Without this, a screen that skipped BR-16 (or sent a half-built body) would be congratulated
 * by the harness instead of failing.
 */
describe('the stub validates every mutating body with the contracts schema (PD-164 / A.6)', () => {
  it('answers 422 for a discretion with no note — the body BR-16 refuses', async () => {
    const response = await fetch(`/api/attendance/${RECORD_ID}/adjustments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'discretion',
        to_seconds: { seconds: 32_400 },
        reason_code_id: 'RC-01',
        note: null,
        override_id: null,
        expected_version: 2,
      }),
    })

    expect(response.status, 'the stub answered a success for a body postAdjustmentSchema refuses').toBe(422)
    const envelope = (await response.json()) as { code?: string }
    expect(envelope.code, 'the 422 does not carry a domain code').toBe('ValidationFailed')
  })

  it('answers 422 for to_seconds outside one day — the schema\'s own bound (record.ts:669-676)', async () => {
    const response = await fetch(`/api/attendance/${RECORD_ID}/adjustments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'approved_reduction',
        to_seconds: { seconds: 90_000 },
        reason_code_id: 'RC-01',
        note: null,
        override_id: null,
        expected_version: 2,
      }),
    })

    expect(response.status, 'a day cannot pay more than a day, but the stub said yes').toBe(422)
  })

  it('does NOT serve the retired PUT /api/attendance/{id} — so a regression cannot come back a green save', async () => {
    const response = await fetch(`/api/attendance/${RECORD_ID}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'correction' }),
    })

    expect(response.status, 'the retired hours-correction write is still answered as if it existed').toBe(501)
    const envelope = (await response.json()) as { code?: string }
    expect(envelope.code, 'the unserved route does not say why').toBe('NoRouteInSpec')
  })
})

// ── the reason and the actor: PD-145's second honest assertion ──────────────

describe('every adjustment names its reason and its actor — never a bare hours change with nobody attached to it (FR-ATT-11)', () => {
  it('renders the reason and actor from the record-detail read after a save', async () => {
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    // The ledger fixture carries these two labels, and the screen refetches the record detail
    // after a successful POST. No local reason/actor lookup can supply either name: they exist
    // only in the mocked READ, so their presence proves the row came from the server's trace
    // and not from something this screen typed.
    await waitFor(() =>
      expect(
        screen.queryAllByText(REASON_CODE_AR).length,
        'the reason the server named for the saved adjustment is not on screen anywhere',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText(ACTOR_NAME_AR).length,
      'the actor the server named for the saved adjustment is not on screen anywhere',
    ).toBeGreaterThan(0)
    // The confirmation is shown too — a save the operator cannot see acknowledged is a save
    // they will press twice.
    expect(
      screen.queryAllByTestId(TESTIDS.t8.confirmed).length,
      'the save was accepted but nothing on screen says so',
    ).toBeGreaterThan(0)
  })
})

// ── append-only in spirit: an earlier adjustment is superseded, never erased ──

describe('the log is append-only — an earlier documented adjustment stays visible after a new one is filed (record.ts:186-189, :217-241)', () => {
  it('BD-A29: reloads two persisted history steps from record detail before any write in this browser session', async () => {
    serve('GET', ATTENDANCE_ID_PATH, { body: detailResponse(true) })
    mount()
    const employeeSelect = await waitFor(() => {
      const select = selectNear('الموظف')
      if (!Array.from(select.options).some((option) => option.value === CONTRACT_ID)) {
        throw new Error('contract option has not loaded')
      }
      return select
    })
    fireEvent.change(employeeSelect, { target: { value: CONTRACT_ID } })

    await waitFor(() => expect(callsTo('GET', ATTENDANCE_ID_PATH)).toHaveLength(1))
    expect(adjustmentPosts(), 'T-8 wrote something before this session saved anything').toHaveLength(0)
    expect(await screen.findByText(PRIOR_REASON_CODE_AR)).toBeTruthy()
    expect(screen.getByText(REASON_CODE_AR)).toBeTruthy()
  })

  it('renders the prior persisted step alongside the new one after refetch', async () => {
    // The record-detail GET carries both steps once the POST has landed. The earlier
    // reason/actor pair must survive beside the newly written step.
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    await waitFor(() =>
      expect(
        screen.queryAllByText(PRIOR_REASON_CODE_AR).length,
        'an already-documented adjustment (from BEFORE this save) is missing from the log after a new one landed',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText(PRIOR_ACTOR_NAME_AR).length,
      "the earlier adjustment's own actor is missing from the log after a new save",
    ).toBeGreaterThan(0)
    // And the step just saved is STILL there too — this is not a test that only the
    // OLDEST step renders either; both must be on screen together.
    expect(
      screen.queryAllByText(REASON_CODE_AR).length,
      'the just-saved adjustment itself is missing once the prior one is also shown',
    ).toBeGreaterThan(0)
    // The refetch is a READ of the ledger, not a local prepend: the ledger grew from one
    // documented step to two because the server now returns both.
    await waitFor(() => expect(callsTo('GET', ATTENDANCE_ID_PATH).length).toBeGreaterThan(1))
  })
})

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    data,
  }
}

describe('G-12: the period opens on the business month or on the last one chosen — never a fixed آب 2026', () => {
  const gridPeriods = () =>
    callsTo('GET', /^\/api\/attendance\/grid(\?|$)/).map((call) => new URL(call.url, 'http://localhost').searchParams.get('period'))

  it('opens on the business month and asks the grid for it', async () => {
    vi.setSystemTime(new Date('2026-09-30T22:30:00Z')) // already 1 Oct in Amman
    vi.stubGlobal('localStorage', memoryStorage())
    mount()
    await waitFor(() => expect(gridPeriods()).toContain('2026-10'))
    expect((screen.getByLabelText('الشهر') as HTMLSelectElement).value).toBe('2026-10')
  })

  it('reopens on the last month chosen, and a new month is asked for and remembered', async () => {
    const storage = memoryStorage({ 'tajwal.t8.period': '2026-07' })
    vi.stubGlobal('localStorage', storage)
    mount()
    await waitFor(() => expect(gridPeriods()).toContain('2026-07'))
    fireEvent.click(screen.getByRole('button', { name: 'الشهر السابق' }))
    await waitFor(() => expect(gridPeriods()).toContain('2026-06'))
    expect(storage.data.get('tajwal.t8.period')).toBe('2026-06')
  })
})

// ── PD-673 R8's FIRST RULE: a day held by an open conflict takes no adjustment ──

describe('a 409 SegmentConflictOpen is explained in Arabic and routed to T-6 — never a raw code, never a loop back to T-8', () => {
  it('names the conflict, links the punch inspector, and shows no internal vocabulary', async () => {
    // The server's rule: no adjustment on a day whose conflict is still open
    // (`conflict-resolution.service.ts:1116`). It is a 409 with a CODE, and `message_ar` is
    // deliberately empty here so a screen that rendered the server's Arabic instead of
    // choosing its own by code would fall through to English.
    serve('POST', ADJUSTMENTS_PATH, () => ({
      status: 409,
      body: {
        code: 'SegmentConflictOpen',
        message_ar: '',
        message_en: 'attendance_record is held by an open segment_conflict (server english that must not render)',
        details: {
          attendance_record_id: RECORD_ID,
          conflict_item_id: 'RQ-CONFLICT-T8-0001',
          message_ar: '',
        },
      },
    }))
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    const error = await waitFor(() => screen.getByTestId(TESTIDS.t8.error))
    const text = error.textContent ?? ''
    // CHOSEN BY CODE, in end-user Arabic: the operator is told what is wrong and what to do.
    expect(text).toContain('يوجد تعارض بين الحضور المعتمد وبصمة الجهاز على هذا اليوم')
    expect(text).not.toContain('SegmentConflictOpen')
    expect(text).not.toContain('segment_conflict')
    expect(text).not.toContain('server english')

    // The link goes to T-6's conflict panel — the screen that can actually settle it — and
    // never back to T-8, which is the screen the operator is already on.
    const link = screen.getByTestId(TESTIDS.t8.conflictLink)
    expect(link.getAttribute('href')).toBe('/attendance/punch-inspector')
    expect(link.textContent).toContain('فاحص البصمات')
  })

  it('offers no conflict link to a caller who may not open the punch inspector', async () => {
    meResponse = { ...defaultMe(), permissions: ['attendance.adjustment.create'] }
    serve('GET', AUTH_ME_PATH, () => ({ body: meResponse }))
    serve('POST', ADJUSTMENTS_PATH, () => ({
      status: 409,
      body: { code: 'SegmentConflictOpen', message_ar: '', message_en: 'held by an open segment_conflict' },
    }))
    mount()
    await fillAndSubmit()
    await waitForAdjustmentPost()

    // The explanation still stands — hiding the reason from the person who hit it is not the
    // fix — but a link into a screen they cannot open is omitted rather than left to 403.
    await waitFor(() =>
      expect(screen.getByTestId(TESTIDS.t8.error).textContent).toContain('يوجد تعارض بين الحضور المعتمد وبصمة الجهاز'),
    )
    expect(screen.queryByTestId(TESTIDS.t8.conflictLink)).toBeNull()
  })
})
