import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  MergeCandidateRow,
  MergeCandidateStatus,
  MergeMatchSignal,
  MergePreviewResult,
  PersonRow,
} from '@tajwal/contracts'
import E05DuplicateMerge from '../../src/pages/employee/E05DuplicateMerge'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { DUPLICATE_CANDIDATES } from '@tajwal/seed-data'

/**
 * E-5 «دمج السجلات المكرّرة» against the real API (spec §5, `FR-EMP-5`).
 *
 * Automates gate.md §3 check 5 in full — *"open the pending pair from the A6 fixture;
 * the comparison shows national id equal; preview lists identifiers/contracts to move;
 * execute with a reason → `moved` counts; the merged job number now redirects"* — plus
 * the three rules that make this screen the most dangerous one in the module:
 *
 *   **The preview is mandatory and its hash goes into the execute.** `merge.service.ts`
 *   RECOMPUTES the hash at execute time and compares; no hash, a hash the server never
 *   issued, and a hash whose population has moved all fail the same test and all return
 *   409 `PreviewStale`. So the screen may not execute from a picture it drew itself.
 *
 *   **`matched_on` never contains a name (INV-8).** Eleven pairs in the A6 corpus were
 *   merged by somebody reading names off a screen, and A5 is two men behind one identical
 *   `name_ar`. The scanner scores on ids only and `merge_candidate_matched_on_is_evidence`
 *   (migration 0103) refuses `name` at the schema. This screen's job is to show the name
 *   difference as ANNOTATION and the id as EVIDENCE — never the other way round.
 *
 *   **A merge is sensitive (PD-44, §5.8).** `reason_code_id` is mandatory
 *   (`person_merge.reason_code_id` is NOT NULL, and a free-text reason cannot be counted
 *   across two hundred merges), the note is mandatory by spec §5, and the API answers 422
 *   `ReasonRequired` without the code. A screen that lets the operator reach the refusal
 *   has walked him through an irreversible decision the system was never going to accept.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * the module-level `DUPLICATE_CANDIDATES` constant and derives what "would move" with
 * `monthsSince(hireDate) * 22`, so every assertion below fails — that is the point.
 *
 * Written red for P1-T17; made green by P1-T17 (`app/src/api/identity.ts` +
 * `E05DuplicateMerge.tsx`).
 *
 * Three deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is not
 *   installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the five p0
 *   page specs already share a working fetch-stub pattern. One convention beats two.
 *
 *   Nothing here imports `app/src/api/identity.ts`. That module does not exist yet — the
 *   wiring lane creates it — and importing it would break `pnpm typecheck`, which is part
 *   of the gate. A spec that cannot compile is not a red test, it is a broken build. This
 *   file imports the PAGE and stubs the network under it.
 *
 *   Every mocked payload is the shape the server really sends, copied from the landed code
 *   rather than invented: the queue from `MergeCandidateController.list` (a
 *   `{rows, total_row_count, totals}` envelope of `MergeCandidateRow`), both files from
 *   `PersonController`'s `PersonRow` (with PD-26's `'•••'` and `_masked`), the preview from
 *   `MergePreviewResult`, the execute from `MergeResult` (`api/src/kernel/identity/index.ts`),
 *   and the two 409 envelopes verbatim from `merge.service.ts`. A spec that invents a field
 *   shape sends the wiring lane to write a client for an API that does not exist.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E5 = screenDef('E-5')

// ── the fixture: A6's genuine pending pair ──────────────────────────────────
//
// gate.md §3.5 says «the pending pair from the A6 fixture», and PD-42 records what that
// turned out to be. The four spelling variants the 456-row shutdown sheet carried never
// become merge candidates: `person_national_id_live` makes a national id unique across
// live persons and the batch commit deliberately creates nobody for them, so each of those
// four ids is held by exactly one person and no PAIR exists to propose. They queue on E-8,
// keyed on the id. The pair that genuinely exists — and that
// `a06-shutdown-ghost-rows.spec.ts` seeds and asserts — is one man recorded twice, once
// live and once archived, under two spellings of his name, sharing a national id, a birth
// date and a phone. That is the pair below, values copied from that spec.
//
// Score 0.9000 = national_id (0.60) + birth_date_phone (0.30), which clears
// `MERGE_CANDIDATE_THRESHOLD` ('0.70') and is why it is `pending` rather than `weak`.

const LIVE = '01PERSON000000000000000811'
const ARCHIVED = '01PERSON000000000000000812'
const CANDIDATE = '01MERGECANDIDATE0000000001'
const MERGE_ID = '01PERSONMERGE00000000000001'

/**
 * Job numbers outside the prototype's own 80000–81678 range (`makeEmployees()`), so a row
 * this file looks for can never be satisfied by a leftover fake-data row that happens to
 * carry the same digits.
 */
const LIVE_JOB_NO = '90811'
const ARCHIVED_JOB_NO = '90812'

const LIVE_NAME = 'محمد عبدالله ٣'
/** The OTHER spelling, exactly as the corpus has it. It is evidence of nothing. */
const ARCHIVED_NAME = 'محمد العبد الله ٣'

const SHARED_NATIONAL_ID = '9781234560'
const SHARED_BIRTH_DATE = '1988-04-17'
const SHARED_PHONE = '0790000811'

const RC_DUPLICATE = '01REASONCODE00000000MERGE1'
const RC_PASSPORT = '01REASONCODE00000000MERGE2'

/**
 * `GET /api/reason-codes` — `ReasonCodeController.list`'s row, verbatim.
 *
 * The seeded catalogue (`api/db/seed/catalog.ts`) has five domains today —
 * `attendance_correction`, `settlement`, `deduction`, `closure`, `billing` — and no merge
 * domain, so phase 1's seed owes these two rows; that is a note for the wiring lane, not a
 * licence to send a free-text reason instead. The stub answers `/reason-codes` with or
 * without a `?domain=` filter, so the lane may scope the request however it likes.
 */
const MERGE_REASON_CODES = [
  {
    id: RC_DUPLICATE,
    domain: 'identity_merge',
    code: 'RC-11',
    name_ar: 'سجلان لنفس الشخص — تأكيد بالرقم الوطني',
    name_en: 'one man recorded twice, confirmed on the national id',
    requires_note: true,
    requires_approval: false,
    created_at: '2026-01-01T00:00:00.000Z',
    retired_at: null,
  },
  {
    id: RC_PASSPORT,
    domain: 'identity_merge',
    code: 'RC-12',
    name_ar: 'سجلان لنفس الشخص — تأكيد برقم الجواز',
    name_en: 'one man recorded twice, confirmed on the passport number',
    requires_note: true,
    requires_approval: false,
    created_at: '2026-01-01T00:00:00.000Z',
    retired_at: null,
  },
]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: T[], totalRowCount = rows.length) => ({
  rows,
  total_row_count: totalRowCount,
  totals: {},
})

function candidate(over: Partial<MergeCandidateRow> & { id: string }): MergeCandidateRow {
  return {
    person_a_id: LIVE,
    person_b_id: ARCHIVED,
    // A decimal STRING, like every numeric on this wire (`mapCandidateRow`: NUMERIC comes
    // back as a string and stays one). `Number()` on the way to a percentage is how a
    // 0.7050 becomes 70.49999999999999.
    score: '0.9000',
    // Sorted, because the repository builds it with `array_agg(DISTINCT s.signal ORDER BY
    // s.signal)`. Four values are admissible and `name` is not one of them (INV-8).
    matched_on: ['birth_date_phone', 'national_id'] as MergeMatchSignal[],
    status: 'pending' as MergeCandidateStatus,
    detected_at: '2026-08-14T06:11:00.000Z',
    reviewed_by: null,
    reviewed_at: null,
    merge_id: null,
    ...over,
  }
}

const PENDING_PAIR = candidate({ id: CANDIDATE })

/**
 * `GET /api/persons/{id}` — `PersonRow`. Both maskable keys carry real values here; the
 * PD-26 cases below re-serve them as `'•••'` and as absent.
 */
function personRow(
  over: Partial<PersonRow> & { id: string; master_job_number: string; name_ar: string },
): PersonRow {
  return {
    legal_entity_id: 'TAJWAL',
    name_en: null,
    national_id: SHARED_NATIONAL_ID,
    passport_no: null,
    nationality_id: 'NAT-JO',
    hire_date: '2026-03-01',
    birth_date: SHARED_BIRTH_DATE,
    gender: 'male',
    status: 'active',
    ss_registered_wage: '450.0000',
    ss_enrolled: true,
    ss_enrolled_from: null,
    ss_number: null,
    fingerprint_exempt: false,
    primary_contract_id: null,
    phone: SHARED_PHONE,
    notes: null,
    merged_into_person_id: null,
    merged: false,
    archived_at: null,
    created_at: '2026-03-01T07:00:00.000Z',
    ...over,
  }
}

const livePerson = personRow({
  id: LIVE,
  master_job_number: LIVE_JOB_NO,
  name_ar: LIVE_NAME,
  hire_date: '2026-03-01',
  status: 'active',
})

/**
 * The same man, archived — which is precisely why the pair is representable at all:
 * `person_national_id_live` indexes only non-archived rows, so two live records could
 * never both hold `9781234560`.
 */
const archivedPerson = personRow({
  id: ARCHIVED,
  master_job_number: ARCHIVED_JOB_NO,
  name_ar: ARCHIVED_NAME,
  hire_date: '2026-05-12',
  status: 'archived',
  archived_at: '2026-05-20T09:00:00.000Z',
})

/** Drop a key entirely — PD-26's hidden field, which is NOT the same as a null one. */
function hiding(row: PersonRow, keys: string[]): PersonRow {
  const copy = { ...row } as Record<string, unknown>
  for (const key of keys) delete copy[key]
  return copy as PersonRow
}

/**
 * `POST /api/persons/merge/preview` — `MergePreviewResult`.
 *
 * Nine movers, because `computePreview()` maps EVERY registered mover and sorts them by
 * entity, including the ones with nothing to move: «zero rows» and «this table was not
 * looked at» are different answers, and a merge screen that only lists the non-empty ones
 * cannot tell the operator which is which. Counts are the survivor-is-the-live-man case.
 */
const PREVIEW_HASH = 'b7d4e0a5c9134f6a8e2b71d05c3f9a4e6d8c02b15f7a39e4c6081d2b5a3f7e9c1'
/** The hash of the OTHER survivor choice — a different preview of a different merge. */
const FLIPPED_HASH = '2a9f61c8043b7d5e9f0a1c2b3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f607'

const PREVIEW: MergePreviewResult = {
  a: LIVE,
  b: ARCHIVED,
  survivor: LIVE,
  movers: [
    { entity: 'badge_sightings', count: 2, sample: ['01SIGHTING0000000000000001', '01SIGHTING0000000000000002'] },
    { entity: 'contracts', count: 2, sample: ['01CONTRACT0000000000000001', '01CONTRACT0000000000000002'] },
    { entity: 'disbursement_profiles', count: 1, sample: ['01DISBURSE0000000000000001'] },
    { entity: 'documents', count: 3, sample: ['01DOCUMENT0000000000000001'] },
    { entity: 'identifiers', count: 4, sample: ['01IDENTIFIER00000000000001', '01IDENTIFIER00000000000002'] },
    { entity: 'mobilization_rows', count: 0, sample: [] },
    { entity: 'onboarding_drafts', count: 0, sample: [] },
    { entity: 'tag_memberships', count: 1, sample: ['01TAGMEMBER000000000000001'] },
    { entity: 'user_accounts', count: 0, sample: [] },
  ],
  // The honest half (spec §2.3). Text copied from `movers.ts`'s `identifierConflicts`.
  conflicts: [
    {
      entity: 'identifiers',
      reason:
        'the survivor already holds this (kind, value, scope) over the same period; the ' +
        'merged row is closed at the merge date, never dropped',
      sample: ['01IDENTIFIER00000000000002'],
    },
  ],
  preview_hash: PREVIEW_HASH,
}

/**
 * `MergeResult` — `api/src/kernel/identity/index.ts`. Not in `@tajwal/contracts`, so it is
 * spelled out here rather than imported: `app/` may not import from `api/`.
 *
 * `moved` is the JSONB written by the same transaction that moved the rows, which is why
 * it — and not the preview, and not anything the screen worked out for itself — is what
 * the operator is shown afterwards.
 */
type MergeResultBody = {
  id: string
  survivor: PersonRow
  merged: PersonRow
  moved: Record<string, number>
}

const MERGE_RESULT: MergeResultBody = {
  id: MERGE_ID,
  survivor: livePerson,
  merged: {
    ...archivedPerson,
    status: 'archived',
    merged_into_person_id: LIVE,
    archived_at: '2026-08-14T08:30:00.000Z',
  },
  moved: {
    badge_sightings: 2,
    contracts: 2,
    disbursement_profiles: 1,
    documents: 3,
    identifiers: 4,
    mobilization_rows: 0,
    onboarding_drafts: 0,
    tag_memberships: 1,
    user_accounts: 0,
  },
}

/** `merge.service.ts`'s `previewStale()`, envelope and Arabic message verbatim. */
const PREVIEW_STALE = {
  code: 'PreviewStale',
  message_ar: 'المعاينة غير مطابقة — أعد المعاينة قبل تنفيذ الدمج',
  message_en:
    'the preview no longer describes these two files — re-preview and look again before ' +
    'merging; nothing was moved',
  details: { a: LIVE, b: ARCHIVED, survivor: LIVE, preview_hash: FLIPPED_HASH },
  trace_id: '01TRACE0000000000000000001',
}

/**
 * `merge.service.ts`'s `mergeConflict()` (P1-FIX-15, PD-55). Raised when repointing rows at
 * the survivor collides with an exclusion constraint written about ONE person — both men
 * holding a contract at the same (site, department, title) over overlapping dates is the
 * standing example. The transaction is rolled back: nothing is half-merged.
 */
const MERGE_CONFLICT = {
  code: 'MergeConflict',
  message_ar:
    'لا يمكن دمج الملفّين: الرجلان يحملان صفّاً لا يمكن أن يوجد مرّتين لشخص واحد — ' +
    'أغلق أحدهما أوّلاً ثم أعد الدمج',
  message_en:
    'these two files cannot be merged: both men hold a row that cannot exist twice for one ' +
    'person (employment_contract_no_overlap). Close one of them first, then merge',
  details: {
    survivor: LIVE,
    merged: ARCHIVED,
    constraint: 'employment_contract_no_overlap',
    conflict: 'Key (person_id, site_id, department_id, job_title_id)=(…) conflicts with existing key',
  },
  trace_id: '01TRACE0000000000000000002',
}

/** `POST /api/persons/merge-candidates/scan` — `MergeScanReport`. */
const SCAN_REPORT = {
  scanned: 1106,
  created: 1,
  updated: 4,
  rows: [PENDING_PAIR],
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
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
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } =
        typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed once, and
      // a real `fetch` hands back a fresh object per call (`app/test/api-client.spec.ts`).
      // Two components reading the same query must not make the second look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather than
    // thrown, so the failure shows up as an unhandled route in the message instead of
    // being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `e05.spec.tsx has no route for ${method} ${url}`,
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

/**
 * The seeded starting state: one pending pair in a queue of 37, both files readable, the
 * reason catalogue loaded, and a preview that answers for the live-man-survives choice.
 *
 * The queue path is `/api/identity/merge-candidates` and NOT `/api/persons/merge-candidates`
 * — PD-51, and it is not cosmetic: `PersonController.@Get(':id')` is registered before
 * `MergeModule`, so Express would match `persons/merge-candidates` as a person lookup and
 * answer 404. A route that exists and can never be reached is worse than one nobody wrote.
 */
function serveSeededState() {
  serve('GET', /^\/api\/identity\/merge-candidates(\?|$)/, () => {
    const url = lastUrl(/^\/api\/identity\/merge-candidates/)
    const filtered = /status=pending/.test(url ?? '')
    return { body: listOf([PENDING_PAIR], filtered ? 12 : 37) }
  })
  servePeople({ [LIVE]: livePerson, [ARCHIVED]: archivedPerson })
  serve('GET', /^\/api\/reason-codes(\?|$)/, { body: listOf(MERGE_REASON_CODES) })
  serve('POST', /^\/api\/persons\/merge\/preview$/, { body: PREVIEW })
}

/**
 * `GET /api/persons/{id}` for the ids this test knows, and a synthesised row for any other
 * — a queue of five pairs names ten people, and a 501 for one of them would look like a
 * screen bug rather than a gap in the fixture.
 */
function servePeople(known: Record<string, PersonRow>) {
  serve('GET', /^\/api\/persons\/([A-Za-z0-9]+)(\?|$)/, (match) => {
    const id = match[1] ?? ''
    const found = known[id]
    if (found) return { body: found }
    return {
      body: personRow({
        id,
        master_job_number: `9${id.slice(-4)}`,
        name_ar: 'شخص من الطابور',
      }),
    }
  })
}

function lastUrl(pattern: RegExp): string | undefined {
  return calls.filter((call) => pattern.test(call.url)).at(-1)?.url
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E5.path]}>
        <E05DuplicateMerge screen={E5} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf<T>(call: { init: RequestInit } | undefined): T {
  return JSON.parse(String(call?.init?.body ?? '{}')) as T
}

type ExecuteBody = {
  a?: string
  b?: string
  survivor?: string
  reason_code_id?: string
  note?: string | null
  preview_hash?: string
}

/** Matches an element whose whole text is exactly `want` — for numerics, where a substring
 *  match would happily find «90» inside a job number. */
const exactText = (want: string) => (_content: string, element: Element | null) =>
  (element?.textContent ?? '').trim() === want

/**
 * The queue row carrying a job number. Rows are located by the number and not by the name
 * because the name is the one thing on this screen that is never evidence (INV-8) — and
 * because two spellings of one man are exactly what the row shows.
 */
function queueRow(jobNumber: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidateRow) => (candidateRow.textContent ?? '').includes(jobNumber))
  if (!row) {
    throw new Error(
      `E-5 shows no queue row carrying ${jobNumber} — the queue is still reading the ` +
        'module-level DUPLICATE_CANDIDATES rather than GET /api/identity/merge-candidates',
    )
  }
  return row
}

/**
 * Open the pending pair and wait for the preview it must trigger. Selecting a row is how
 * the approved layout fills the lower cards; the helper keeps that mechanic out of the
 * tests so they read as statements about behaviour.
 */
async function openPendingPair() {
  const row = await waitFor(() => queueRow(LIVE_JOB_NO))
  fireEvent.click(row)
  await waitFor(() =>
    expect(
      callsTo('POST', /\/api\/persons\/merge\/preview$/).length,
      'opening a pair sent no POST /api/persons/merge/preview — the "معاينة ما سينتقل" ' +
        'card is still counting rows it worked out from a hire date',
    ).toBeGreaterThan(0),
  )
}

/** Switch the surviving record. The approved control is a `Segmented` labelled with the two
 *  person names and their job numbers, so the accessible name starts with the name. */
function chooseSurvivor(personName: string) {
  const [control] = screen.queryAllByRole('button', { name: new RegExp(personName) })
  if (control) fireEvent.click(control)
}

/**
 * Pick a reason CODE — the closed vocabulary, not the free text beside it. A `<select>` is
 * what the approved density suggests; a list of buttons would do as well, so the helper
 * tries both and the tests assert what reaches the server.
 */
function chooseReasonCode(code: { id: string; name_ar: string }) {
  const select = screen
    .queryAllByRole('combobox')
    .find((element) =>
      Array.from((element as HTMLSelectElement).options ?? []).some(
        (option) => option.value === code.id,
      ),
    )
  if (select) {
    fireEvent.change(select, { target: { value: code.id } })
    return
  }
  const [button] = screen.queryAllByRole('button', { name: new RegExp(code.name_ar) })
  if (button) fireEvent.click(button)
}

/** The free-text note — the approved layout's «سبب الدمج» textarea, the first textbox. */
function writeNote(text: string) {
  const [note] = screen.queryAllByRole('textbox')
  if (note) fireEvent.change(note, { target: { value: text } })
}

/** The «نهائي ولا يمكن التراجع عنه» acknowledgement the approved layout already carries. */
function acknowledgeIrreversible() {
  for (const box of screen.queryAllByRole('checkbox')) {
    if (!(box as HTMLInputElement).checked) fireEvent.click(box)
  }
}

function executeControl(): HTMLButtonElement | undefined {
  const [button] = screen.queryAllByRole('button', { name: /تنفيذ الدمج|تم الدمج/ })
  return button as HTMLButtonElement | undefined
}

function pressExecute() {
  const button = executeControl()
  if (button) fireEvent.click(button)
}

/** Fill everything a sensitive merge needs and fire it. */
function executeMerge(note = 'مطابقة يدوية: نفس الرقم الوطني وتاريخ الميلاد والهاتف') {
  chooseReasonCode(MERGE_REASON_CODES[0]!)
  writeNote(note)
  acknowledgeIrreversible()
  pressExecute()
}

// ── the queue (GET /api/identity/merge-candidates) ──────────────────────────

describe('the queue comes from GET /api/identity/merge-candidates', () => {
  it('asks the identity path, never persons/merge-candidates', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/identity\/merge-candidates/).length,
        'E-5 never asked for GET /api/identity/merge-candidates — it is still reading ' +
          'the module-level DUPLICATE_CANDIDATES',
      ).toBeGreaterThan(0),
    )

    // PD-51, and the reason it is asserted rather than left to the implementer's memory:
    // `PersonController` declares `@Get(':id')` and `app.module.ts` imports `IdentityModule`
    // before `MergeModule`, so Express matches `/persons/merge-candidates` as a person
    // lookup and answers 404 «person merge-candidates does not exist». A client written
    // against the path in the old spec table gets an empty queue and a 404 in the console,
    // which reads as «no duplicates» — the most expensive wrong answer this screen can give.
    expect(
      callsTo('GET', /^\/api\/persons\/merge-candidates/),
      'the queue is being read from the path Express gives to GET /persons/:id',
    ).toHaveLength(0)
  })

  it('renders the pending pair with both files, read one by one', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => queueRow(LIVE_JOB_NO))

    // `MergeCandidateRow` carries ids and nothing else — no names, no job numbers (the
    // repository SELECTs `person_a_id, person_b_id` and stops). So a queue that shows two
    // men has read two person files, and both reads are audited (spec §2.7). There is no
    // batch person endpoint to do it in one call.
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/persons/${LIVE}`)).length,
        'the first file was never read; the row cannot be showing his name',
      ).toBeGreaterThan(0),
    )
    expect(callsTo('GET', new RegExp(`^/api/persons/${ARCHIVED}`)).length).toBeGreaterThan(0)

    expect(row.textContent).toContain(ARCHIVED_JOB_NO)
    expect(within(row).getByText(LIVE_NAME)).toBeTruthy()
    expect(within(row).getByText(ARCHIVED_NAME)).toBeTruthy()

    // DS-11 / DS-51: a job number is a Latin code inside an Arabic page and renders
    // monospace + LTR-isolated, which is what `.num` carries.
    const number = within(row).queryAllByText(exactText(LIVE_JOB_NO)).at(-1)
    expect(number?.closest('.num'), 'the job number is not rendering through <Code>').toBeTruthy()
  })

  it('states the row count the server computed, not the number of rows on the page', async () => {
    serveSeededState()
    mount()
    await waitFor(() => queueRow(LIVE_JOB_NO))

    // INV-9. The server says 37 pairs are in this queue within the caller's scope and hands
    // over one of them; `MergeCandidateController.list` computes the count over the whole
    // filtered set precisely so the footer can say so. A queue whose footer counts the page
    // is how a duplicate waits behind «1–50 of 50» — and this queue's rows are men who are
    // being paid twice.
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(
      text,
      'the queue states a count that is not the server\'s total_row_count',
    ).toMatch(/(محسوب عن|الإجمالي عن) 37/)
  })

  it('filters at the server, and the count follows the filter', async () => {
    serveSeededState()
    mount()
    await waitFor(() => queueRow(LIVE_JOB_NO))

    const [pending] = screen.getAllByRole('button', { name: /بانتظار المراجعة/ })
    if (pending) fireEvent.click(pending)

    // A queue that filters the page it already holds can only ever show a subset of one
    // page, and its `total_row_count` then describes a different set from the rows under
    // it. The status belongs in the query string — `MergeCandidateController.list` reads
    // `status` and counts within it.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/identity\/merge-candidates\?.*status=pending/).length,
        'the status filter never reached the server; it is slicing the loaded page',
      ).toBeGreaterThan(0),
    )
    await waitFor(() => {
      const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
      expect(text, 'the count did not follow the filter').toMatch(/(محسوب عن|الإجمالي عن) 12/)
    })
  })

  it('renders every candidate status in Arabic and never leaks the raw enum', async () => {
    // All five of `MERGE_CANDIDATE_STATUSES` reach this list. `dismissed` and `merged` are
    // terminal and stay in the queue by INV-10 — a dismissed pair is a decision somebody
    // owns and deleting the row deletes the decision — so the screen must have a word for
    // each of them. `weak` and `pending` are the scorer's own vocabulary and mean nothing
    // to the HR officer being asked to decide.
    const wide = [
      candidate({ id: `${CANDIDATE}A`, status: 'pending' }),
      candidate({ id: `${CANDIDATE}B`, status: 'weak', score: '0.6000', matched_on: ['national_id'] }),
      candidate({ id: `${CANDIDATE}C`, status: 'confirmed' }),
      candidate({ id: `${CANDIDATE}D`, status: 'dismissed', reviewed_by: '01USER0000000000000000001', reviewed_at: '2026-08-15T09:00:00.000Z' }),
      candidate({ id: `${CANDIDATE}E`, status: 'merged', merge_id: MERGE_ID }),
    ]
    serveSeededState()
    serve('GET', /^\/api\/identity\/merge-candidates(\?|$)/, { body: listOf(wide, 37) })
    mount()

    await waitFor(() => queueRow(LIVE_JOB_NO))

    // Read out of the queue's OWN rows, not out of the page. The preview's `conflicts`
    // carry the server's English sentence — «…the merged row is closed at the merge date…»
    // — and rendering it verbatim is the right thing to do, so a page-wide search for
    // «merged» would have been an assertion about that sentence rather than about the
    // status column this case is named after.
    const rowText = screen.getAllByRole('row').map((row) => row.textContent ?? '').join(' | ')
    for (const status of ['pending', 'weak', 'confirmed', 'dismissed', 'merged']) {
      expect(
        rowText,
        `«${status}» is being shown to the user instead of its Arabic label`,
      ).not.toContain(status)
    }
    expect(rowText, 'the queue has no word for a pending pair').toContain('بانتظار المراجعة')
    expect(rowText, 'the queue has no word for a pair that has already been merged').toContain(
      'مدموج',
    )
  })

  it('has none of the prototype\'s eleven pairs left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => queueRow(LIVE_JOB_NO))

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback rather
    // than commenting it out, and a merge queue is the sharpest case for it: a stale row
    // that survives a failed request proposes merging two men who may already have been
    // merged, or who were never candidates at all. The eleven `DUPLICATE_CANDIDATES` pairs
    // are read from the seed package here so this assertion cannot drift from them.
    const ghosts = DUPLICATE_CANDIDATES.slice(0, 3)
    for (const ghost of ghosts) {
      expect(
        screen.queryAllByText(ghost.a.jobNo),
        `the prototype pair ${ghost.id} is still on screen — the screen is reading DUPLICATE_CANDIDATES`,
      ).toHaveLength(0)
    }
    expect(screen.getAllByRole('row').length, 'the server sent one pair').toBeLessThan(
      DUPLICATE_CANDIDATES.length,
    )
  })
})

// ── the evidence is an id, never a name (INV-8) ─────────────────────────────

describe('the evidence is an id, never a name', () => {
  it('shows the server\'s matched_on as the reason the pair was proposed', async () => {
    serveSeededState()
    mount()
    const row = await waitFor(() => queueRow(LIVE_JOB_NO))

    // `matched_on` is the whole justification, and the four admissible values are id
    // signals: `merge_candidate_matched_on_is_evidence` (0103) CHECKs the array against
    // exactly {national_id, passport_no, birth_date_phone, identifier_value}, so `name`
    // cannot be written down even by a service that wanted to. What the screen owes is the
    // Arabic reading of that array — «الرقم الوطني» is what an HR officer weighs, not
    // `national_id`.
    expect(
      within(row).queryAllByText(/الرقم الوطني/).length,
      'the row does not name the id the two files share; the operator is being asked to ' +
        'decide from two names and a percentage',
    ).toBeGreaterThan(0)
    expect(within(row).queryAllByText(/national_id|birth_date_phone/)).toHaveLength(0)

    // A6's eleven pairs were merged by somebody reading names off a screen. Nothing in the
    // row may offer a name as a reason — no similarity score, no «الاسم» among the criteria
    // — because the moment one appears beside the id signals it becomes evidence in the
    // reader's head whether or not it entered the score.
    expect(
      within(row).queryAllByText(/تشابه|الاسم/),
      'a name is being offered as match evidence (INV-8, case A6)',
    ).toHaveLength(0)
  })

  it('shows the national id equal on both files, and the two spellings as annotation', async () => {
    serveSeededState()
    mount()
    await openPendingPair()

    // gate.md §3.5's first clause: «the comparison shows national id equal». The value is
    // the one the API sent for each man, rendered twice — once per column — so the reader
    // sees the equality as data rather than as a badge somebody computed.
    await waitFor(() =>
      expect(
        screen.queryAllByText(SHARED_NATIONAL_ID).length,
        'the comparison is not showing the national id from GET /api/persons/{id}',
      ).toBeGreaterThanOrEqual(2),
    )

    // And the names — both of them, differing — are present as ANNOTATION. The difference
    // is the thing a human is being asked to explain, not the thing being merged on: this
    // is A6's «محمد عبدالله ٣» / «محمد العبد الله ٣», one man, two spellings, one id.
    expect(screen.queryAllByText(LIVE_NAME).length).toBeGreaterThan(0)
    expect(screen.queryAllByText(ARCHIVED_NAME).length).toBeGreaterThan(0)

    // One of the two files is archived and that is WHY the pair can exist —
    // `person_national_id_live` would have refused two live rows with this id. A comparison
    // that hides it invites merging the live man into the dead file.
    expect(
      screen.queryAllByText(/مؤرشف|مغلق|منتهٍ/).length,
      'the comparison does not say that one of the two files is archived',
    ).toBeGreaterThan(0)
  })

  it('renders the score as the decimal string the server sent, monospace and LTR', async () => {
    serveSeededState()
    mount()
    const row = await waitFor(() => queueRow(LIVE_JOB_NO))

    // `score` is `NUMERIC` and crosses the wire as a STRING ("0.9000") — the platform's
    // type-parser override keeps it one, and `mapCandidateRow` passes it through. 0.90 is
    // national_id (0.60) + birth_date_phone (0.30) and the threshold is 0.70, so the exact
    // digits are the difference between «a human is interrupted» and «listed quietly». The
    // screen may render it as 0.9000 or as 90 %, but it may not render `NaN`, which is what
    // `"0.9000" * 100` produces the moment somebody forgets the value is text.
    const rendered = within(row)
      .queryAllByText((_content, element) => {
        const text = (element?.textContent ?? '').trim()
        return text === '0.9000' || text === '90%' || text === '%90' || text === '90 %'
      })
      .slice(-1)
    expect(
      rendered.length,
      'the match score on screen is neither the server\'s 0.9000 nor its percentage',
    ).toBeGreaterThan(0)
    expect(row.textContent, 'the score was arithmetic on a string').not.toContain('NaN')
    // DS-11 / DS-51 again: numbers stay monospace and LTR-isolated inside the Arabic page.
    expect(rendered[0]?.closest('.num'), 'the score is not rendering through .num').toBeTruthy()
  })
})

// ── masked and hidden fields (PD-26) ────────────────────────────────────────

describe('a sensitive field arrives already decided', () => {
  it('renders a masked national id as the exact string the API sent, with no way to reveal it', async () => {
    // Field visibility is projection filtering server-side (spec §7 and §2.5): a
    // `site_supervisor` gets `'•••'` and the sibling `_masked` marker. The value is simply
    // not in the payload, so the only thing the screen can do wrong is to dress it up.
    const maskedLive: PersonRow = {
      ...livePerson,
      national_id: '•••',
      birth_date: '•••',
      _masked: { national_id: true, birth_date: true },
    }
    const maskedArchived: PersonRow = {
      ...archivedPerson,
      national_id: '•••',
      birth_date: '•••',
      _masked: { national_id: true, birth_date: true },
    }
    serveSeededState()
    servePeople({ [LIVE]: maskedLive, [ARCHIVED]: maskedArchived })
    mount()
    await openPendingPair()

    await waitFor(() =>
      expect(
        screen.queryAllByText('•••').length,
        'the masked value is not being rendered verbatim — the screen is substituting its own placeholder',
      ).toBeGreaterThanOrEqual(2),
    )
    expect(
      screen.queryAllByText(SHARED_NATIONAL_ID),
      'a value the server refused to send is on screen',
    ).toHaveLength(0)
    // Nothing may offer to un-mask: there is no second endpoint to ask, so a «إظهار» control
    // could only ever lie or 403, and either teaches the operator that the mask is a formality.
    expect(
      screen.queryAllByRole('button', { name: /إظهار|كشف|عرض الرقم/ }),
      'the page offers to reveal a field the API masked',
    ).toHaveLength(0)

    // And the pair is still decidable: the EVIDENCE is `matched_on`, which the server
    // computed against values this caller may not see. Masking hides the value, not the
    // verdict — otherwise a supervisor's screen silently loses the only non-name reason.
    expect(within(queueRow(LIVE_JOB_NO)).queryAllByText(/الرقم الوطني/).length).toBeGreaterThan(0)
  })

  it('says nothing at all about a hidden field', async () => {
    // PD-26's other half: a HIDDEN field's key is absent entirely, so nobody can tell
    // «hidden from you» from «never recorded» — deliberately, because the distinction is
    // itself information about the person. An external client rep gets this shape. What the
    // screen owes is the same treatment it gives an empty value, and never the JavaScript
    // words for a key that is not there.
    serveSeededState()
    servePeople({
      [LIVE]: hiding(livePerson, ['national_id', 'birth_date', 'ss_registered_wage']),
      [ARCHIVED]: hiding(archivedPerson, ['national_id', 'birth_date', 'ss_registered_wage']),
    })
    mount()
    await openPendingPair()

    await waitFor(() =>
      expect(
        screen.queryAllByText(LIVE_NAME).length,
        'the comparison never rendered; the hidden keys took the card down with them',
      ).toBeGreaterThan(0),
    )
    const text = document.body.textContent ?? ''
    expect(text, 'an absent key is being rendered as its JavaScript value').not.toMatch(
      /undefined|null|\[object Object\]|NaN/,
    )
    expect(
      screen.queryAllByText('•••'),
      'a hidden field is being shown as a masked one — that tells the reader it exists',
    ).toHaveLength(0)
  })
})

// ── the preview is mandatory (gate.md §3.5) ─────────────────────────────────

describe('the preview', () => {
  it('is requested for the pair and the survivor the screen is showing', async () => {
    serveSeededState()
    mount()
    await openPendingPair()

    const [preview] = callsTo('POST', /\/api\/persons\/merge\/preview$/)
    const body = bodyOf<{ a?: string; b?: string; survivor?: string }>(preview)
    expect([body.a, body.b].toSorted(), 'the preview names two people who are not this pair').toEqual(
      [LIVE, ARCHIVED].toSorted(),
    )
    // `mergePreviewSchema.superRefine` refuses a survivor outside the pair, and the merged
    // row's `merged_into_person_id` has to point at one of the two. Whichever side the
    // screen defaults to, it must be one of them and it must be the one on screen.
    expect(
      body.survivor === LIVE || body.survivor === ARCHIVED,
      'the survivor sent to the preview is neither of the two men',
    ).toBe(true)
  })

  it('lists what would move, per entity, from the server\'s counts', async () => {
    serveSeededState()
    mount()
    await openPendingPair()

    // gate.md §3.5: «preview lists identifiers/contracts to move». Four identifiers and two
    // contracts, counted by the movers themselves against the database.
    await waitFor(() =>
      expect(
        screen.queryAllByText(exactText('4')).length,
        'the preview card is not showing the identifier count the server computed',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText(/معرّفات|هويات|identifiers/).length,
      'the identifiers mover is not named; a count with no entity beside it is not a preview',
    ).toBeGreaterThan(0)
    expect(screen.queryAllByText(/عقود|contracts/).length).toBeGreaterThan(0)

    // The prototype filled the same card with `monthsSince(hireDate)` months of payslips
    // and `× 22` attendance days. No endpoint in this phase sends either — `punch_event`
    // and `payslip` are phase 3 and 5 — so those tiles were a guess about a man's history
    // on the screen whose entire promise is «بلا فقدان ساعة واحدة». A number nobody
    // computed is worse here than no number at all.
    expect(
      screen.queryAllByText(/أيام دوام/),
      'the preview still shows attendance days derived from a hire date',
    ).toHaveLength(0)
    expect(screen.queryAllByText(/قسائم رواتب/)).toHaveLength(0)
  })

  it('shows the conflicts the preview reported, before the button is pressed', async () => {
    serveSeededState()
    mount()
    await openPendingPair()

    // `conflicts` is the honest half of `MergePreviewResult`: rows that cannot simply be
    // repointed. Two live identifiers on the same (kind, value, scope) are resolved by
    // CLOSING the merged man's at the merge date — never dropping it, because a dropped
    // identifier is a punch that stops resolving. The operator is entitled to read that
    // before he commits to it, not afterwards in an audit log.
    //
    // The server's `reason` is an English sentence — `movers.ts` writes it — and it is the
    // only text the API supplies for a conflict, so rendering it verbatim is the safe path;
    // an Arabic phrasing of the same closure passes just as well. What may not happen is
    // that the section is dropped because the wording was awkward.
    await waitFor(() => {
      const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
      expect(
        text.includes(PREVIEW.conflicts[0]!.reason) || /يُغلق|يغلق|إغلاق|تعارض/.test(text),
        'the preview\'s conflicts are not on screen; the operator will meet them as a 409 ' +
          'on the irreversible step instead',
      ).toBe(true)
    })
  })

  it('is asked for again when the surviving record changes', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge\/preview$/, (_match, init) => {
      const body = JSON.parse(String(init.body ?? '{}')) as { survivor?: string }
      return body.survivor === ARCHIVED
        ? { body: { ...PREVIEW, survivor: ARCHIVED, preview_hash: FLIPPED_HASH } }
        : { body: PREVIEW }
    })
    mount()
    await openPendingPair()

    chooseSurvivor(ARCHIVED_NAME)

    // What moves depends entirely on which file survives — the counts are computed
    // `(merged → survivor)`, and the hash is derived from the pair AND the survivor
    // (`computePreview`'s fingerprint). Reusing the first preview after flipping the switch
    // is exactly the «picture of a third file» the hash exists to refuse, and the operator
    // would meet it as an unexplained 409 at the last possible moment.
    await waitFor(() => {
      const posts = callsTo('POST', /\/api\/persons\/merge\/preview$/)
      const flipped = posts.filter(
        (call) => bodyOf<{ survivor?: string }>(call).survivor === ARCHIVED,
      )
      expect(
        flipped.length,
        'changing the surviving record did not re-preview — the screen is about to execute ' +
          'against a hash for the other direction',
      ).toBeGreaterThan(0)
    })
  })
})

// ── execute: sensitive, hash-bound, irreversible ────────────────────────────

describe('execute', () => {
  it('refuses until a reason code and a note are both given, and sends nothing', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge$/, { body: MERGE_RESULT })
    mount()
    await openPendingPair()

    // PD-44 and spec §5: a merge needs a reason CODE (countable, `person_merge.reason_code_id`
    // is NOT NULL, and the API answers 422 `ReasonRequired` without it) and a note (spec §5's
    // «execute needs reason code + note»). The guardrail lives on the server and holds
    // regardless — but a button that looks live and produces a refusal has walked the
    // operator through an irreversible decision the system was never going to accept.
    acknowledgeIrreversible()
    pressExecute()
    expect(
      callsTo('POST', /\/api\/persons\/merge$/),
      'a merge was submitted with neither a reason code nor a note',
    ).toHaveLength(0)

    // The note alone is not a reason: free text cannot be counted, reported on, or compared
    // across two hundred merges, which is why the vocabulary is closed (`reason_code`).
    writeNote('نفس الشخص')
    pressExecute()
    expect(
      callsTo('POST', /\/api\/persons\/merge$/),
      'a merge was submitted with free text and no reason code',
    ).toHaveLength(0)

    // And the code alone is not the story: `requires_note` is true on this code, and «why
    // was this man\'s file merged in August 2026?» is not answered by «RC-11».
    chooseReasonCode(MERGE_REASON_CODES[0]!)
    writeNote('')
    pressExecute()
    expect(
      callsTo('POST', /\/api\/persons\/merge$/),
      'a merge was submitted with a code and a blank note',
    ).toHaveLength(0)

    writeNote('أ')
    await waitFor(() =>
      expect(executeControl()?.disabled, 'the execute button is live with a note shorter than the contract floor').toBe(true),
    )

    // DS-59 / §4.4: the refusal is readable before it is met, not after.
    const button = executeControl()
    expect(button, 'E-5 has no execute control at all').toBeTruthy()
    expect(button?.disabled, 'the execute button is live with no reason on the form').toBe(true)
  })

  it('carries the hash the preview returned, the reason, and an Idempotency-Key', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge$/, { body: MERGE_RESULT })
    mount()
    await openPendingPair()
    executeMerge()

    const [merge] = await waitFor(() => {
      const posts = callsTo('POST', /\/api\/persons\/merge$/)
      if (posts.length === 0) throw new Error('the execute control sent nothing')
      return posts
    })
    const body = bodyOf<ExecuteBody>(merge)

    // THE RECEIPT (spec §2.3, `merge.service.ts`). The hash is recomputed server-side and
    // compared; it is the client's statement that the screen the operator approved is the
    // merge the server is about to perform. Nobody merges two files having seen a picture
    // of a third.
    expect(
      body.preview_hash,
      'the merge went out without the preview hash — the server will answer 409 and the ' +
        'operator will read it as a system fault',
    ).toBe(PREVIEW_HASH)
    expect([body.a, body.b].toSorted()).toEqual([LIVE, ARCHIVED].toSorted())
    expect(body.survivor === LIVE || body.survivor === ARCHIVED).toBe(true)
    expect(body.reason_code_id, 'the reason is not a code from the closed vocabulary').toBe(
      RC_DUPLICATE,
    )
    expect((body.note ?? '').trim().length, 'the note is blank').toBeGreaterThan(0)

    // CONVENTIONS §4: a double-click on a slow connection must not produce two merges to
    // reconcile — and this one cannot be undone.
    expect(headerOf(merge?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('sends the hash of the preview it is actually showing, not the first one it got', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge\/preview$/, (_match, init) => {
      const body = JSON.parse(String(init.body ?? '{}')) as { survivor?: string }
      return body.survivor === ARCHIVED
        ? { body: { ...PREVIEW, survivor: ARCHIVED, preview_hash: FLIPPED_HASH } }
        : { body: PREVIEW }
    })
    serve('POST', /^\/api\/persons\/merge$/, { body: MERGE_RESULT })
    mount()
    await openPendingPair()

    chooseSurvivor(ARCHIVED_NAME)
    await waitFor(() =>
      expect(
        callsTo('POST', /\/api\/persons\/merge\/preview$/).length,
        'the survivor switch never re-previewed',
      ).toBeGreaterThan(1),
    )
    executeMerge()

    const [merge] = await waitFor(() => {
      const posts = callsTo('POST', /\/api\/persons\/merge$/)
      if (posts.length === 0) throw new Error('the execute control sent nothing')
      return posts
    })
    const body = bodyOf<ExecuteBody>(merge)
    // A screen that caches the first hash executes the merge the operator looked at a
    // minute ago against the pair he is looking at now. The server catches it — that is
    // what the recomputation is for — but only as a 409 with no way back to the state that
    // produced it, and the honest fix is to send the hash of what is on screen.
    expect(
      body.preview_hash,
      'the execute carried a stale preview hash after the survivor changed',
    ).toBe(FLIPPED_HASH)
    expect(body.survivor).toBe(ARCHIVED)
  })

  it('renders the 409 PreviewStale as the API worded it, and claims nothing happened', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge$/, { status: 409, body: PREVIEW_STALE })
    mount()
    await openPendingPair()
    executeMerge()

    await waitFor(() =>
      expect(
        screen.getAllByText(PREVIEW_STALE.message_ar).length,
        'the 409 came back and the operator was not told what it said — a generic «حدث خطأ» ' +
          'over a stale preview is how somebody presses the button again',
      ).toBeGreaterThan(0),
    )

    // Nothing moved: `merge.service.ts` throws before the transaction opens. So the screen
    // must not show the merge as done, and must not lose the pair the operator was working
    // on — the way back to re-previewing it is the whole remedy.
    expect(
      screen.queryAllByText(/تم دمج|تم الدمج/),
      'the screen reported a merge the server refused',
    ).toHaveLength(0)
    expect(queueRow(LIVE_JOB_NO)).toBeTruthy()
  })

  it('renders a MergeConflict 409 as a refusal the operator can act on', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge$/, { status: 409, body: MERGE_CONFLICT })
    mount()
    await openPendingPair()
    executeMerge()

    // PD-55 / P1-FIX-15. Repointing every row at the survivor can collide with an exclusion
    // constraint written about ONE person — both men holding a contract at the same (site,
    // department, title) over overlapping dates. The database is right to refuse: the
    // collision is a real question a merge cannot answer. Before this existed the operator
    // got a 500 on the most dangerous write in the module.
    await waitFor(() =>
      expect(
        screen.getAllByText(MERGE_CONFLICT.message_ar).length,
        'the MergeConflict came back and the operator was shown a generic error',
      ).toBeGreaterThan(0),
    )

    // The Arabic message ends with the instruction — «أغلق أحدهما أوّلاً ثم أعد الدمج» —
    // and `details.constraint` names the row that stopped it. Both are what turns a refusal
    // into a next step, which is what makes it worth showing at all.
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(
      text,
      'the constraint that refused the merge is not named anywhere the operator can see it',
    ).toContain('employment_contract_no_overlap')
    expect(queueRow(LIVE_JOB_NO), 'the pair was dropped from the queue by a failed merge').toBeTruthy()
  })

  it('shows the moved counts the server wrote, and which job number survives', async () => {
    serveSeededState()
    let merged = false
    serve('GET', /^\/api\/identity\/merge-candidates(\?|$)/, () => ({
      body: listOf(
        [merged ? candidate({ id: CANDIDATE, status: 'merged', merge_id: MERGE_ID }) : PENDING_PAIR],
        37,
      ),
    }))
    serve('POST', /^\/api\/persons\/merge$/, () => {
      merged = true
      return { body: MERGE_RESULT }
    })
    mount()
    await openPendingPair()
    executeMerge()

    // gate.md §3.5's last two clauses. `moved` is the JSONB the merge transaction wrote in
    // the same commit that moved the rows, which is why the record cannot disagree with
    // them — and why it, rather than the preview, is what the operator is shown afterwards.
    await waitFor(() =>
      expect(
        screen.queryAllByText(/تم دمج|تم الدمج|اكتمل الدمج/).length,
        'the merge succeeded and the screen said nothing',
      ).toBeGreaterThan(0),
    )

    // Per entity, and not a single «تم الدمج». `moved` is a map — four identifiers, two
    // contracts, three documents — because the question a week later is never «did it
    // work» but «where did his badge go», and the answer is a count against a table name.
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(
      screen.queryAllByText(exactText('4')).length,
      'the identifier count the merge transaction wrote is not on screen',
    ).toBeGreaterThan(0)
    expect(
      screen.queryAllByText(/معرّفات|هويات|identifiers/).length,
      'the moved counts are not keyed by the entity they moved',
    ).toBeGreaterThan(0)

    // «the merged job number now redirects»: the survivor is the number that remains and
    // the merged one stays traceable through `merged_into_person_id` — E-1's «مدموج» badge
    // is the other end of the same fact. Both numbers must be named, and which is which.
    expect(text).toContain(MERGE_RESULT.survivor.master_job_number!)
    expect(text).toContain(MERGE_RESULT.merged.master_job_number!)
    expect(text, 'the operator is not told which number survives').toMatch(/الباقي|يبقى|إعادة توجيه/)

    // The queue is the source of truth, so the mutation invalidates it rather than editing a
    // local copy — otherwise the row on screen and the row on the server drift the moment
    // anybody else works the same queue.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/identity\/merge-candidates/).length,
        'the queue was never re-read after the merge',
      ).toBeGreaterThan(1),
    )
  })

  it('is a closed record once the pair has been merged (DS-59)', async () => {
    serveSeededState()
    serve('GET', /^\/api\/identity\/merge-candidates(\?|$)/, {
      body: listOf([candidate({ id: CANDIDATE, status: 'merged', merge_id: MERGE_ID })], 37),
    })
    mount()
    await openPendingPair()

    // A merge is irreversible and `merged` is terminal — the candidate carries the
    // `merge_id` that closed it. DS-59: a closed record shows disabled controls and a
    // «مقفل» treatment, never an error message on the attempt.
    const button = executeControl()
    expect(button, 'E-5 has no execute control at all').toBeTruthy()
    expect(
      button?.disabled,
      'a pair that has already been merged can be merged again from the UI',
    ).toBe(true)

    executeMerge()
    expect(callsTo('POST', /\/api\/persons\/merge$/), 'a second merge was submitted').toHaveLength(0)
  })
})

// ── scan and dismiss ────────────────────────────────────────────────────────

describe('scan and dismiss', () => {
  it('scans on demand only, and reports what the scan did', async () => {
    serveSeededState()
    serve('POST', /^\/api\/persons\/merge-candidates\/scan$/, { body: SCAN_REPORT })
    mount()
    await waitFor(() => queueRow(LIVE_JOB_NO))

    // A scan WRITES candidate rows — which is why the controller guards it with
    // `identity.merge.preview` and not `.read` — so it cannot be something a page load
    // does on the operator's behalf.
    expect(
      callsTo('POST', /\/api\/persons\/merge-candidates\/scan$/),
      'the screen ran a scan just by being opened; a scan is a write',
    ).toHaveLength(0)

    const [control] = screen.queryAllByRole('button', { name: /فحص|إعادة الفحص|بحث عن مكررات/ })
    if (control) fireEvent.click(control)

    const [scan] = await waitFor(() => {
      const posts = callsTo('POST', /\/api\/persons\/merge-candidates\/scan$/)
      if (posts.length === 0) throw new Error('E-5 offers no way to run a scan')
      return posts
    })
    expect(headerOf(scan?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // `MergeScanReport` reports what the scan DID — `scanned`, `created`, `updated` — for
    // one reason: an empty queue then reads as «لا يوجد تطابق» rather than as a job that
    // never ran. A6 is 456 rows against 452 real men; the difference between «looked at
    // 1,106 people and found nothing» and «did not look» is the whole case.
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text, 'the scan report\'s population count is not on screen').toMatch(/1,?106/)
  })

  it('dismisses a pair with a reason, and refuses without one', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/persons/merge-candidates/${CANDIDATE}/dismiss$`), {
      body: candidate({
        id: CANDIDATE,
        status: 'dismissed',
        reviewed_by: '01USER0000000000000000001',
        reviewed_at: '2026-08-16T10:00:00.000Z',
      }),
    })
    mount()
    await openPendingPair()

    const [dismiss] = screen.queryAllByRole('button', { name: /ليسا نفس الشخص|استبعاد|رفض/ })
    expect(dismiss, 'E-5 offers no way to say «ليسا نفس الشخص»').toBeTruthy()
    if (dismiss) fireEvent.click(dismiss)

    // `dismissCandidateSchema` requires 3–1000 characters: «ليسا نفس الشخص» is a decision
    // somebody has to own, the row is kept rather than deleted (INV-10), and a blank reason
    // in the review trail is the same hole as a blank merge reason.
    expect(
      callsTo('POST', /\/dismiss$/),
      'a dismissal went out with no reason; the server will answer 422',
    ).toHaveLength(0)

    writeNote('رقمان وطنيان مختلفان — الاسم وحده تشابه (INV-8)')
    if (dismiss) fireEvent.click(dismiss)

    const [sent] = await waitFor(() => {
      const posts = callsTo('POST', /\/dismiss$/)
      if (posts.length === 0) throw new Error('the dismissal sent nothing')
      return posts
    })
    expect(sent?.url).toBe(`/api/persons/merge-candidates/${CANDIDATE}/dismiss`)
    expect(
      (bodyOf<{ reason?: string }>(sent).reason ?? '').trim().length,
      'the dismissal carries no reason',
    ).toBeGreaterThanOrEqual(3)
    expect(headerOf(sent?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })
})
