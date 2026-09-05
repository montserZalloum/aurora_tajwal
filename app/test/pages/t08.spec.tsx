import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADJUSTMENT_KINDS, adjustRecordSchema, type AttendanceWriteResult } from '@tajwal/contracts'
import T08Adjustments from '../../src/pages/attendance/T08Adjustments'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-8 «إدخال التعديلات والتجاوزات» (`screens.ts:108`, permission
 * `attendance.adjustment.create`, path `/attendance/adjustments`) — prototype-only today
 * (`T08Adjustments.tsx`, LANDED, owned by **P3-T15**, `tasks.md:95`, wave 2: "Wire T-2,
 * T-3, T-8, T-9 … `t02,t03,t08,t09.spec.tsx`"). This task (P3-T03b, wave 11) writes the
 * file; T15 makes it green. `screens.md:106`'s row: "From → to, reason code, note,
 * ceiling check, actor".
 *
 * ## R-25 / PD-145 — the ruling that shapes everything below, and why this file is narrow
 *
 * `GET /api/attendance/{id}` — the record's own read, which `spec.md:469` (§5's T-8 row)
 * says T-8's "recent adjustments" hang off — **appears nowhere in `packages/contracts`**.
 * `spec.md:446` (§4's table) adds the row under PD-145 and says so in its own remark
 * column: "the shape is still open … no query schema, no response type, no history
 * type … so `t08` names the missing endpoint in its own header rather than inventing a
 * shape a wiring lane must then guess at." `DECISIONS.md:338` (PD-145) rules the same
 * thing, and the handoff's own R-25 (`docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:
 * 1083-1088`) recommends exactly this. **So, per that ruling, stated once here: `GET
 * /api/attendance/{id}` has no contract. This file does not call it, does not mock a
 * response for it, and asserts nothing about its shape** — the way `queue.ts:670-676`
 * (`useQueueKinds`, re-verified at this range — the handoff's own `queue.ts:663-665`
 * has itself drifted by seven lines since it was written) already names its own missing
 * endpoint rather than inventing one.
 *
 * **CITATION DRIFT, reported rather than silently used.** R-25 cites `record.ts:239,
 * :286, :596-597` as the ledger's wrong evidence that a GET exists (PD-145 says those
 * point at a different HTTP verb). Re-opened at those exact line numbers today: `:239`
 * and `:286` sit inside `manualEntrySchema`'s own doc comment (`POST /attendance/manual`,
 * a THIRD endpoint, not the two PD-145 names), and `:596-597` sits inside
 * `PayableAdjustmentStep`'s doc comment — none of the three says what either PD-145 or
 * the ledger claims any more. T03a's corpus regeneration moved this file. The claims PD-
 * 145 was actually making are real and are at their CURRENT locations, verified here:
 * `record.ts:383-409` is `adjustRecordSchema`'s own doc comment ("`PUT /attendance/{id}`
 * — the adjustment path"); `record.ts:534` opens `POST /attendance/{id}/accept-out-of-
 * roster`'s doc comment; `record.ts:696-705` is the shared doc comment naming what all
 * three of `POST /attendance/manual`, `PUT /attendance/{id}` and
 * `POST /attendance/{id}/accept-out-of-roster` return. Reported in this task's findings,
 * not fixed here — this file may not edit `DECISIONS.md` or the handoff.
 *
 * ## What DOES have a contract, and is this file's whole honest territory
 *
 * `attendance_adjustment` is a real table (`0301`) and `adjustRecordSchema` (`record.ts:
 * 410-507`, doc at `:383-409`) is fully typed for `PUT /attendance/{id}` — the ADJUSTMENT
 * T-8's form produces, its `kind` (`record.ts:397-400` excludes `'grace'` explicitly;
 * `enums.ts:169-176` is where `ADJUSTMENT_KINDS` itself lives), its `reason_code_id`
 * (`record.ts:427`, never optional — every one of the three kinds this schema admits
 * carries a reason by CHECK), and `expected_version` (`record.ts:435-449`) for §2.15's
 * optimistic-concurrency check. And `AttendanceWriteResult` (`record.ts:696-711`) — what
 * `PUT /attendance/{id}` itself RETURNS, not the missing GET — is *also* fully typed:
 * `payable.adjustments` (`record.ts:679`, of `PayableAdjustmentStep`, `record.ts:610-628`)
 * carries `reason_code_ar` and `actor_name_ar` **denormalised onto every step "so the
 * trace renders without a lookup round-trip per row"** (`record.ts:620`) — which is
 * exactly PD-145's second honest assertion ("every adjustment carries a REASON … the
 * reason is shown, per row, with its actor"), sourced from the WRITE response the
 * contract already types, never from the history endpoint that does not exist.
 *
 * `attendance_adjustment` is documented "Append-only for the application role: an
 * adjustment that was wrong is corrected by ANOTHER adjustment, which is also the only
 * thing that leaves the first one visible" (`record.ts:180-183`) — PD-145's third honest
 * assertion. `payable.adjustments` (`record.ts:679`) is already typed as the FULL ordered
 * trace for the record — "Step 3, in `at` order" (doc at `record.ts:610-628`), never a
 * delta of only what this one write changed — so the property is tested below by mocking
 * TWO steps on the one PUT response and asserting a wired screen renders both: an earlier
 * step it did not just write, and the one it did. That is the one append-only fact a
 * CONTRACT can prove without the missing GET. The prototype's own mechanism (a local
 * `setState` prepend, `T08Adjustments.tsx:177-181`) is deliberately NOT what is tested —
 * CONVENTIONS §6 (`CONVENTIONS.md:95`, the "Wiring a screen" bullet) requires exactly that fallback deleted once
 * P3-T15 wires this screen, so pinning it here would go red the day he does his job.
 *
 * `kind` excludes `'grace'` by construction (`record.ts:397-398`, `enums.ts:169-173`
 * FR-ATT-14: "grace is AUTOMATIC, rule-based and adds no hours … discretion is a human
 * act"). PD-145's fourth honest assertion, tested below on the request this screen sends.
 * `grace-vs-discretion.spec.ts` (landed, `api/test/gates/p3/grace-vs-discretion.spec.ts`,
 * 719 lines, already imports `adjustRecordSchema`) owns WHY the split exists and is not
 * re-proved here.
 *
 * ## A gap this file REPORTS and does not paper over
 *
 * `expected_version` is not optional (`record.ts:449`, `z.int().min(1)`), and its own doc
 * says every caller "already holds the number" from `GridCell.version` (T-1's grid) or
 * `AttendanceRecordExistsDetails` (a 409 on `POST /attendance/manual`). T-8 is neither: it
 * is a standalone entry screen with no grid underneath it and no record-exists 409 to
 * read one off, and the record's own `id` is equally absent — the prototype's `Adjustment`
 * / `FormState` types (`T08Adjustments.tsx:38-55, 100-109`) carry `contractId` and `day`,
 * never an `attendance_record.id` or a `version`. So P3-T15 needs a source for both that
 * neither this file nor any landed contract names — plausibly the very `GET
 * /api/attendance/{id}` this ruling declines to invent. Reported, not solved: the tests
 * below therefore check that `expected_version` is *a positive integer*, never a specific
 * value, and never assume how the wiring lane will obtain the target id.
 *
 * ## The fetch stub (PD-164 / A.6 — no msw, no shared support file)
 *
 * `vi.stubGlobal('fetch', …)`, built fresh per test, exactly as `a09.spec.tsx:27-29` and
 * `t06.spec.tsx:98-106` already do. `T08Adjustments.tsx` is imported directly; `app/src/
 * api/attendance.ts` does not exist and is never imported (`a08.spec.tsx:77-79`).
 *
 * The mocked `PUT` response is typed as the real `AttendanceWriteResult` — the shape the
 * server will actually send back — never a shape this file invented (R-24). Every path
 * below starts `/api` (CONVENTIONS §4:72). The stub reads the URL as `String(input)` and
 * the method/body off `init` only, never off a `Request` object (`a03.spec.tsx:282` does
 * the same) — house convention across the landed suite, not a gap of this file's own.
 *
 * ## Label lookup: a deliberate divergence from `t06.spec.tsx`'s `selectNear`
 *
 * `t06`'s helper locates a `<Field>` by `screen.getByText(labelText)`. Doing that here for
 * "الموظف" or "اليوم" throws *"Found multiple elements"*: `DataTable`'s own column headers
 * for the adjustments log (`T08Adjustments.tsx:190, 193`) render the identical Arabic
 * words "الموظف" / "اليوم" as `<th>` text. This file's `labelEl` therefore searches
 * `<label>` elements only (`Field.tsx:17` is the only place a `<label>` tag is rendered on
 * this screen — `Checkbox`/`Toggle`, `Field.tsx:45, 56`, also render one but neither is
 * imported by `T08Adjustments.tsx`), which a `<th>` never is — verified against
 * `DataTable.tsx:88`.
 *
 * ## Rework (critic pass) — two tests deleted or refit, because both pinned TODAY
 *
 * The first pass had two green tests, both green for the same wrong reason: they pinned
 * what the UNWIRED prototype does today rather than what the wired screen must still do
 * tomorrow, so both would flip to red the day P3-T15 does his job — the exact inverse of
 * a tests-red spec. (1) A `describe` asserting the mount sends ZERO fetch calls, full
 * stop. It cannot fail today — nothing in this prototype calls `fetch` at all — and a
 * correctly wired T-8 MUST fetch on mount: `buildGridRows(SITE.id, form.department)`
 * (`T08Adjustments.tsx:133`) and the seeded log (`SEED_ADJUSTMENTS`, `:117`) are exactly
 * the two `packages/seed-data` reads CONVENTIONS §6 (`CONVENTIONS.md:95`, "Wiring a
 * screen") orders replaced with `app/src/api/<module>.ts` hooks, and `spec.md:469` has
 * T-8's own history read from a `GET`. Deleted rather than narrowed: the only
 * narrowing that survives wiring — "an incomplete form sends no PUT" — only proves the
 * `<button disabled>` never fires a click, a fact `canSubmit`'s own boolean definition
 * (`T08Adjustments.tsx:140`) already guarantees statically and a network stub adds
 * nothing to. (2) The append-only test read the DOM SYNCHRONOUSLY right after
 * `fireEvent.click`, with no `await waitFor` — so it could only ever be proving
 * `useState`'s own prepend (`T08Adjustments.tsx:177-181`), the exact local-mutation
 * fallback CONVENTIONS §6 orders **deleted**, not pinned. Refit below, behind
 * `await waitForAdjustmentPut()`, to check the one append-only fact the WRITE contract
 * itself makes (`payable.adjustments` as the full ordered trace, `record.ts:610-628,
 * :679`) rather than the prototype's local array.
 *
 * ## Boundaries — what this file does NOT assert
 *
 * No assertion that mounting alone sends zero network calls (see "Rework" above — a
 * correct wiring must fetch on mount, so that assertion can only ever be true before
 * wiring and false after). No response shape for `GET /api/attendance/{id}` (above). No
 * specific `AdjustmentKind`
 * among `'discretion' | 'correction' | 'repair'` — that is P3-T15's mapping to make; only
 * `!== 'grace'` is asserted, which is the one fact every correct mapping must share. No
 * `DiscretionCeilingExceededDetails` 422 handling — BR-16's ceiling UI is this form's own
 * `WARN_CEILING`/`BLOCK_CEILING` today (`T08Adjustments.tsx:22-24, 57-59`) and how a 422
 * from the real ceiling check should be shown is a wiring choice, not a fact any contract
 * fixes. No exact `to_seconds` value — the form's own hours arithmetic is prototype-local
 * display state, and asserting a number this file would have to compute from it is
 * exactly what CONVENTIONS §5 forbids ("a test that asserts a number the implementer
 * computed is not a test"); only the wire SHAPE (`{ seconds: <integer> }`) is checked.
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

const ATTENDANCE_ID_PATH = /^\/api\/attendance\/[^/?]+$/

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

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
  // Registered globally and harmlessly: it is never reached unless something actually
  // calls PUT /api/attendance/{id}, which today nothing does (that is this file's red).
  serve('PUT', ATTENDANCE_ID_PATH, () => ({ body: ADJUST_RESULT }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function mount() {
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

// ── the mocked write response — the REAL shape (record.ts:696-711), not a guess ──

const RECORD_ID = 'ATT-RECORD-T8-0001'
const ADJUSTMENT_ID = 'ATTADJ-T8-0001'
const PERSON_ID = 'PERSON-T8-0001'
const CONTRACT_ID = 'CT-T8-0001'
const DEPARTMENT_ID = 'DEPT-T8-0001'
const ENTRY_DATE = '2026-08-05'
/** A DATABASE reason-code id (`record.ts:427`, `id` = `common.ts:72`), never the UI's
 *  short display code ('RC-01' etc., `packages/seed-data/src/core.ts:124-130`) — the two
 *  are different things and P3-T15 still has to map one to the other. */
const REASON_CODE_ID = 'REASONCODE-ATTADJ-01'
/** Deliberately NOT any of `REASON_CODES`' real labels (`packages/seed-data/src/core.ts:
 *  124-132`, e.g. RC-03's "موافقة شفوية من مهندس القسم") — a match on this string can only
 *  have come from the mocked server response, never by coincidence from a real reason
 *  label the prototype's own `<option>` text happens to also carry (`T08Adjustments.tsx:
 *  293`). */
const REASON_CODE_AR = 'سبب معتمد من الخادم لهذا التعديل تحديدًا'
/** Deliberately not one of `T08Adjustments.tsx`'s own seeded actor names (`ACTOR.name` =
 *  'سامي العبادي' — `USERS.find(u => u.role === 'مشرف موقع')`, `core.ts:198` — or
 *  'م. خلدون المجالي', 'ريم الشوابكة') — a match on this name can only have come from the
 *  mocked server response, never from the module-level prototype fixture. */
const ACTOR_NAME_AR = 'سامر أبو غزالة'

/**
 * The PRIOR step of the same record's payable trace — an adjustment this record already
 * had BEFORE this test's save, mocked so the append-only test below (§ "the log is
 * append-only") can prove a wired screen keeps rendering it once a NEW step is added.
 * Distinct ids and distinct Arabic strings from `REASON_CODE_AR`/`ACTOR_NAME_AR` above, so
 * a screen that renders only "the adjustment I just sent" — dropping this one — fails on
 * a name unique to it, not on a coincidental match with the new step's own text.
 */
const PRIOR_ADJUSTMENT_ID = 'ATTADJ-T8-PRIOR-0000'
const PRIOR_REASON_CODE_ID = 'REASONCODE-ATTADJ-00'
const PRIOR_REASON_CODE_AR = 'سبب معتمد من الخادم لتعديل سابق على هذا السجل'
const PRIOR_ACTOR_NAME_AR = 'ياسمين الحوراني'

const ADJUST_RESULT: AttendanceWriteResult = {
  record: {
    id: RECORD_ID,
    legal_entity_id: 'TAJWAL',
    person_id: PERSON_ID,
    employment_contract_id: CONTRACT_ID,
    site_id: 'JPMC',
    department_id: DEPARTMENT_ID,
    work_package_id: null,
    entry_date: ENTRY_DATE,
    device_seconds: { seconds: 28_800 },
    payable_seconds: { seconds: 32_400 },
    source_flag: 'يدوي',
    billable: true,
    cost_charged_to_department_id: null,
    out_of_roster: false,
    out_of_roster_accepted_by: null,
    out_of_roster_accepted_at: null,
    suggested_seconds: null,
    punch_pair_id: null,
    manual_in_at: null,
    manual_out_at: null,
    times_unknown: false,
    captured_at: '2026-08-26T06:24:00.000Z',
    synced_at: null,
    captured_offline: false,
    reference_slice_id: null,
    stale_reference: false,
    status: 'captured',
    current_station_id: null,
    version: 2,
    trace_id: 'TRACE-T8-0001',
    created_by: 'fixture',
    created_at: '2026-08-05T09:00:00.000Z',
    updated_at: '2026-08-26T06:24:00.000Z',
  },
  adjustment: {
    id: ADJUSTMENT_ID,
    attendance_record_id: RECORD_ID,
    kind: 'discretion',
    // Matches the NEW step's own from/to below (30_600 → 32_400) — this is the row THIS
    // PUT created, not the PRIOR step that already existed on the record.
    from_seconds: { seconds: 30_600 },
    to_seconds: { seconds: 32_400 },
    reason_code_id: REASON_CODE_ID,
    note: 'موافقة شفوية موثّقة في محضر الاجتماع الصباحي.',
    override_id: null,
    rule_id: null,
    trace_id: 'TRACE-T8-0001',
    actor_id: 'ACTOR-T8-0001',
    approved_by: null,
    at: '2026-08-26T06:24:00.000Z',
  },
  payable: {
    attendance_record_id: RECORD_ID,
    person_id: PERSON_ID,
    employment_contract_id: CONTRACT_ID,
    entry_date: ENTRY_DATE,
    device_seconds: { seconds: 28_800 },
    rounding: {
      rule_id: null,
      rule_set_version_id: null,
      granularity: 'nearest_quarter',
      applied_at: 'per_day',
      applied: false,
      from: { seconds: 28_800 },
      to: { seconds: 28_800 },
      delta: { seconds: 0 },
    },
    // TWO steps, in `at` order (record.ts:679's own doc: "Step 3, in `at` order") — the
    // record's FULL trace, not a delta of only this write. The append-only test below
    // relies on the PRIOR step being present alongside the NEW one in this SAME mocked
    // response — a wired screen that renders "the adjustment I just sent" instead of the
    // whole array would drop it.
    adjustments: [
      {
        attendance_adjustment_id: PRIOR_ADJUSTMENT_ID,
        ordinal: 1,
        kind: 'correction',
        from_seconds: { seconds: 28_800 },
        to_seconds: { seconds: 30_600 },
        delta: { seconds: 1_800 },
        running_seconds: { seconds: 30_600 },
        reason_code_id: PRIOR_REASON_CODE_ID,
        reason_code_ar: PRIOR_REASON_CODE_AR,
        note: 'تصحيح موثّق قبل هذا الحفظ.',
        rule_id: null,
        override_id: null,
        actor_id: 'ACTOR-T8-PRIOR-0000',
        actor_name_ar: PRIOR_ACTOR_NAME_AR,
        approved_by: null,
        at: '2026-08-20T07:15:00.000Z',
        ceiling: { seconds: 57_600 },
        above_ceiling: false,
      },
      {
        attendance_adjustment_id: ADJUSTMENT_ID,
        ordinal: 2,
        kind: 'discretion',
        from_seconds: { seconds: 30_600 },
        to_seconds: { seconds: 32_400 },
        delta: { seconds: 1_800 },
        running_seconds: { seconds: 32_400 },
        reason_code_id: REASON_CODE_ID,
        reason_code_ar: REASON_CODE_AR,
        note: 'موافقة شفوية موثّقة في محضر الاجتماع الصباحي.',
        rule_id: null,
        override_id: null,
        actor_id: 'ACTOR-T8-0001',
        actor_name_ar: ACTOR_NAME_AR,
        approved_by: null,
        at: '2026-08-26T06:24:00.000Z',
        ceiling: { seconds: 57_600 },
        above_ceiling: false,
      },
    ],
    out_of_roster_gate: {
      out_of_roster: false,
      accepted_by: null,
      accepted_at: null,
      withheld_seconds: { seconds: 0 },
    },
    payable_seconds: { seconds: 32_400 },
    rule_set_version_id: null,
    provisional: false,
    computed_at: '2026-08-26T06:24:00.000Z',
    trace_id: 'TRACE-T8-0001',
  },
  trace_id: 'TRACE-T8-0001',
}

/**
 * Picks the first employee the "الموظف" `<select>` offers, chooses reason `RC-01`
 * ("خطأ إدخال — تصحيح", `packages/seed-data/src/core.ts:124`, `requiresDoc: false` — the
 * same reason `t06.spec.tsx:704-706` defaults to, chosen here so the doc-attachment
 * branch never gates the button), and presses save. Day is left at its default (`1`,
 * set by `onEmployeeChange`, `T08Adjustments.tsx:150-154`) and "to" is left equal to
 * "from" (delta 0) — neither is asserted anywhere below, so inventing a different value
 * would only be decoration.
 */
function fillAndSubmit(): void {
  const employeeSelect = selectNear('الموظف')
  const contractId = Array.from(employeeSelect.options).find((opt) => opt.value !== '')?.value
  if (!contractId) throw new Error('T-8 offers no selectable employee — the form cannot be filled')
  fireEvent.change(employeeSelect, { target: { value: contractId } })

  fireEvent.change(selectNear('رمز السبب'), { target: { value: 'RC-01' } })

  fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل المسبَّب' }))
}

async function waitForAdjustmentPut(): Promise<void> {
  await waitFor(() =>
    expect(
      callsTo('PUT', ATTENDANCE_ID_PATH).length,
      'T-8 never sent PUT /api/attendance/{id} — handleSubmit() (T08Adjustments.tsx:166-184) ' +
        'still only calls setAdjustments() and never touches the network',
    ).toBeGreaterThan(0),
  )
}

// ── the save action must reach PUT /api/attendance/{id}, shaped by adjustRecordSchema ──

describe('T-8 saves through PUT /api/attendance/{id} — never only into local component state (record.ts:383-507, spec.md §2.11)', () => {
  it('sends PUT /api/attendance/{id} when "حفظ التعديل المسبَّب" is pressed', async () => {
    mount()
    fillAndSubmit()
    await waitForAdjustmentPut()
  })

  it('sends a body adjustRecordSchema itself accepts — to_seconds as {seconds}, a real reason_code_id, and an integer expected_version', async () => {
    mount()
    fillAndSubmit()
    await waitForAdjustmentPut()

    // Checked against the schema the API validates the request with (as
    // `a03.spec.tsx:875` already does for `updateWorkPackageSchema`), never against a
    // hand-written key list — so this assertion cannot drift away from the endpoint.
    const [put] = callsTo('PUT', ATTENDANCE_ID_PATH)
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>
    const parsed = adjustRecordSchema.safeParse(body)
    expect(
      parsed.success,
      `the PUT body is not a valid adjustRecordSchema payload: ${JSON.stringify(parsed.error?.issues ?? [])}`,
    ).toBe(true)

    // `expected_version` (record.ts:435-449) is mandatory and must be a POSITIVE
    // INTEGER — never a specific value, per the header's "gap this file reports" note:
    // nothing in this prototype or any landed contract tells T-8 which record's version
    // to send, so only the SHAPE the schema demands is checked here.
    expect(Number.isInteger(body['expected_version']), 'expected_version is not an integer').toBe(true)
    expect(body['expected_version'] as number, 'expected_version must be >= 1 (record.ts:449)').toBeGreaterThanOrEqual(
      1,
    )
  })

  it('never sends kind: "grace" — grace is the rounding rule\'s own act, never a human\'s (record.ts:397-400, enums.ts:169-176)', async () => {
    mount()
    fillAndSubmit()
    await waitForAdjustmentPut()

    const [put] = callsTo('PUT', ATTENDANCE_ID_PATH)
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>
    // `adjustRecordSchema.kind` is `adjustmentKind.exclude(['grace'])` — a body carrying
    // 'grace' fails `adjustRecordSchema.safeParse` on its own (asserted above), but this
    // is PD-145's fourth honest assertion NAMED on its own, with a message that says WHY
    // rather than only that the schema disagreed.
    expect(body['kind'], 'T-8 sent kind: "grace" — a human adjustment can never be one').not.toBe('grace')
    expect(
      ADJUSTMENT_KINDS.includes(body['kind'] as (typeof ADJUSTMENT_KINDS)[number]),
      `kind "${String(body['kind'])}" is not one of ADJUSTMENT_KINDS at all (enums.ts:175)`,
    ).toBe(true)
  })

  it('carries an Idempotency-Key header (CONVENTIONS §4:73) — a retried save on a bad connection must not double the adjustment', async () => {
    mount()
    fillAndSubmit()
    await waitForAdjustmentPut()

    const [put] = callsTo('PUT', ATTENDANCE_ID_PATH)
    expect(
      headerOf(put?.init ?? {}, 'Idempotency-Key'),
      'the adjustment PUT carries no Idempotency-Key',
    ).toBeTruthy()
  })
})

// ── the reason and the actor: PD-145's second honest assertion ──────────────

describe('every adjustment names its reason and its actor — never a bare hours change with nobody attached to it (FR-ATT-11)', () => {
  it("renders the reason and the actor the server named for the adjustment just saved, from payable.adjustments (record.ts:610-628, :679) — never from the missing GET history", async () => {
    mount()
    fillAndSubmit()
    await waitForAdjustmentPut()

    // `ADJUST_RESULT.payable.adjustments[1]` (the NEW step — `[0]` is the PRIOR step the
    // append-only test below uses) is the only place these two constants are assigned as
    // response data — `reason_code_ar` and `actor_name_ar` are denormalised onto the
    // WRITE response precisely so a screen never has to look them up, let alone invent
    // a second endpoint to fetch them from (record.ts:620, quoted in the header).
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
  })
})

// ── append-only in spirit: an earlier adjustment is superseded, never erased ──

describe('the log is append-only — an earlier documented adjustment stays visible after a new one is filed (record.ts:180-183, :610-628, :679)', () => {
  it('renders the PRIOR step of payable.adjustments alongside the just-saved NEW one — never only the latest (record.ts:180-183)', async () => {
    // `payable.adjustments` (record.ts:679, doc at :610-628) is typed as the FULL ordered
    // trace for the record, not a delta of only what this write changed — the mocked
    // response above (`ADJUST_RESULT.payable.adjustments`) carries TWO steps for exactly
    // this reason: `PRIOR_*` (an adjustment the record already had) and the NEW one this
    // save produces (`REASON_CODE_AR` / `ACTOR_NAME_AR`, asserted in the previous
    // `describe`). A wired screen that renders this array is append-only for free; one
    // that renders only "the adjustment I just sent" would show the new step and
    // silently drop the prior one — the one failure mode this test exists to catch. This
    // is checked behind `waitForAdjustmentPut()`, not read synchronously off local state:
    // the prototype's own `setAdjustments` prepend (`T08Adjustments.tsx:177-181`) is the
    // fallback CONVENTIONS §6 (`CONVENTIONS.md:95`) orders deleted once wired, so pinning
    // it would go red the day P3-T15 does his job (see the header's "Rework" note).
    mount()
    fillAndSubmit()
    await waitForAdjustmentPut()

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
  })
})
