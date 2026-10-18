import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  QUEUE_KINDS as QUEUE_KINDS_CONTRACT,
  PHASE_3_QUEUE_KINDS,
  RESOLUTION_REF_FIELD,
  admissibleResolutionKinds,
  assignQueueItemSchema,
  deferQueueItemSchema,
  escalateQueueItemSchema,
  isPhase3QueueKind,
  queueQuerySchema,
  resolveQueueItemSchema,
} from '@tajwal/contracts'
import type {
  ResolutionKind,
  ReviewQueueActionResult,
  ReviewQueueItemDetail,
  ReviewQueueItemRow,
  ReviewQueueKindRailEntry,
  ReviewQueueListResponse,
  SiteRow,
  UserRow,
} from '@tajwal/contracts'
import type { ReasonCodeRow } from '../../src/api/identity'
import T07ReviewQueues from '../../src/pages/attendance/T07ReviewQueues'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * T-7 «إجراءات تحت التحقق» — the review queues (`T07ReviewQueues.tsx`, WIRED by
 * **P3-T17**, `tasks.md` wave 2). This file is its spec: seven assertions whose text
 * has not changed since P3-T03b wrote them, now green against the wired screen.
 *
 * ## 7 Sep 2026 — P3-T17 wired the page; the component-spec design is superseded
 *
 * P3-T17 wired `T07ReviewQueues.tsx` to the real review-queue API: the list and the
 * kind rail arrive together on `GET /api/review-queue?…` (`ReviewQueueListResponse` —
 * the rail is the payload's `kinds` field in `QUEUE_KINDS` order, PD-146), the detail
 * is `GET /api/review-queue/{id}` (both GETs are P3-T26's routes — contracts final,
 * server pending, PD-179), and the four actions POST `{id}/assign|defer|escalate|
 * resolve` (real routes today, `ReviewQueueActionResult`). The pre-wiring design this
 * file carried — mount the component with NO fetch stub and drive its local
 * `useState` machine (`resolveItem`/`assignItem`/`confirmDefer`) — is superseded: the
 * page reads no `packages/seed-data` any more (its import is deleted, not commented
 * out, CONVENTIONS §6) and there is no local state machine left to drive.
 *
 * Per PD-164/A.6 (no msw, no shared support file) this file now serves the contracts
 * from its own `vi.stubGlobal('fetch', …)`, built fresh in `beforeEach` below over a
 * STATEFUL in-memory `rows: ReviewQueueItemRow[]` that resets per test — so a write is
 * visible on the next read: an assign reflects into the refetched row, a resolve drops
 * the row from the list, a defer changes `status` and nothing else (PD-155). The
 * catalogue reads the wired screen makes (`GET /api/users`, `GET /api/sites`, `GET
 * /api/reason-codes?domain=`) are served from the same stub, PD-286's pattern, and the
 * lookups that depend on them are awaited (the enabled «المكلَّف بالمراجعة» select, the
 * enabled «تأكيد التأجيل» button — PD-291). Every `describe`/`it` title and every
 * assertion's TEXT is exactly what the pre-wiring file carried; only the plumbing
 * around them became async.
 *
 * ## The subject PD-146 gives this file: twenty is the number
 *
 * Four counts exist for "how many review-queue kinds are there" (`DECISIONS.md
 * :339`, `gate.md:124`):
 *
 *   - `app/src/nav/screens.ts:107` renders «ستة عشر نوع طابور» — **16**.
 *   - `T07ReviewQueues.tsx:197` renders «عبر 17 نوع طابور مراجعة» — **17**.
 *   - `packages/contracts/src/attendance/enums.ts:198-219`'s `QUEUE_KINDS` — the
 *     API, the authority — declares **20**.
 *   - The component actually iterates `packages/seed-data/src/attendance.ts:
 *     195-213`'s 17-entry `QUEUE_KINDS` array (imported at `T07ReviewQueues.tsx
 *     :17-20`, rendered at `:216-242`), which must gain three entries to reach
 *     twenty and is read by six pages.
 *
 * PD-146's own instruction is narrow and explicit: **"`t07` asserts the
 * corrected rendered text and is red on it."** The first three describe-blocks
 * below are exactly that — the rail's own cardinality, the five kinds
 * `enums.ts:232-248`'s `PHASE_3_QUEUE_KINDS` (fifteen) leaves un-shipped, and
 * `T07ReviewQueues.tsx:197`'s own KPI string. `screens.ts:107`'s «ستة عشر» is
 * NOT touched here — PD-146 sends that one to carried-forward for the owner
 * ("the confirmed client answer... goes to carried-forward for the owner to
 * decide how and when to correct"), and it is a different string than the one
 * this file is obliged to correct.
 *
 * (P3-T17 postscript, 7 Sep 2026: the two `T07ReviewQueues.tsx` line citations above
 * and the "17-entry array" are the PRE-WIRING state the mandate was written against —
 * kept verbatim because the ruling is the file's charter. P3-T17 grew the seed array
 * to twenty and the KPI string now reads «عبر 20 نوع طابور مراجعة».)
 *
 * ## gate.md §3 item 7's four behaviours — against the wired screen, through the stub
 *
 * `gate.md`'s manual-walk item 7 (§3, corrected at §3a row 7) lists: "an overdue item
 * shows its due date and escalation role; assign, defer with reason, resolve." Each of
 * the four is now exercised through the WIRED data path: the row badges read the
 * payload's own `overdue`/`due_at` (never recomputed — PD-155), the escalation role
 * arrives with the detail and the rail's rule fields, and assign/defer/resolve POST to
 * the server with the screen reflecting the INVALIDATED refetch, never a patched
 * cache. What is still asserted relatively is the due window: the row badge reads
 * «متأخر» or «متبقٍ N س» (whole hours from `due_at` against the clock — a clock delta,
 * not money arithmetic), and no assertion pins an absolute `due_at` string.
 *
 * The defer test also carries forward the one ruling PD-146 keeps live for
 * `t07` from the old draft: **do NOT assert that deferring clears the overdue
 * mark.** `review_queue_item_overdue` (`0302:140-142`) indexes `status IN
 * ('open','deferred')`, a deferral never moves `due_at` (PD-155,
 * `DECISIONS.md:358` — "under [this ruling] the badge correctly keeps
 * showing"), and `api/test/gates/p3/queue-sla-escalation.spec.ts:236` (landed
 * wave 6) proves the same fact server-side. This file proves the SCREEN does
 * not quietly repaint it away — now against the stateful fixture below, whose
 * defer handler touches `status`, `deferred_until` and `defer_reason_code_id`
 * and leaves `due_at`/`overdue` exactly as they were, the server's PD-155
 * semantics in miniature.
 *
 * ## What this file does NOT assert — stated boundaries
 *
 *   Nothing here proves the api. The two GET routes are P3-T26's (PD-179), answered
 *   here by the stub from the final contracts; the four POSTs exist on the server
 *   today, but their server semantics (the 422 admissibility check's
 *   `InadmissibleResolutionDetails`, the audit rows, the scope filtering) are
 *   api-spec territory, not this file's.
 *
 *   `screens.ts:107`'s own «ستة عشر» summary string, even though mounting T-7
 *   with its real `ScreenDef` renders it via `Page`'s subtitle (`ui/Page.tsx
 *   :29-30, :43`). That string is shared nav-registry text already governed by
 *   `render.test.tsx:28-35` and `api/test/authz/screen-permissions.spec.ts:140`
 *   (PD-144), its exact corrected wording is not fixed by any contract, and
 *   PD-146 itself leaves "how and when to correct" the client-facing answer to
 *   the owner. This file's subject is `T07ReviewQueues.tsx`'s OWN numbers
 *   against the API's twenty.
 *
 *   Candidates/pricing (`midnight_ph_choice` is phase 4's), the foreign-candidate
 *   accept/return pair (now simply `accepted_foreign`/`returned` arriving through
 *   `admissible_resolutions` — the fixture's default kind never admits them), and
 *   T-13's roster-mismatch specifics.
 *
 *   Per-kind identity assertions beyond counts: the "five greyed" test checks a
 *   COUNT (`QUEUE_KINDS_CONTRACT.length` minus the phase-3 ones), never WHICH
 *   five — the rail's Arabic labels come from `QUEUE_KIND_AR` (app/src/api/queues.ts)
 *   and no doc fixes a per-kind correspondence this file could assert
 *   against.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T7 = screenDef('T-7')

// ── the fixture: every field of `ReviewQueueItemRow` (queue.ts:279-372), defaulted ──

const ROLE_ENG = 'ROLE-ENG'
/** The escalation role the rail and every fixture row carry — kept under the name
 *  `Q1.escalatesTo` so the pre-wiring assertion text (`…"${Q1.escalatesTo}"…`) still
 *  reads as written. */
const Q1 = { escalatesTo: 'مهندس القسم' } as const
const SLA_RULE_ID = 'RULE-QSLA-1'

function queueRow(
  overrides: Partial<ReviewQueueItemRow> & Pick<ReviewQueueItemRow, 'id' | 'kind' | 'overdue' | 'due_at'>,
): ReviewQueueItemRow {
  return {
    legal_entity_id: 'TAJWAL',
    severity: 'high',
    subject_ref: { punch_event_id: `EVT-${overrides.id}` },
    subject_key: `KEY-${overrides.id}`,
    evidence: { device_serial: 'JPMC-DEV-01', punched_at: '2026-08-18T06:03:00+03:00', note: 'دخول 06:03 بلا خروج مقابل' },
    candidates: null,
    site_id: 'JPMC',
    site_name_ar: 'منجم الفوسفات',
    department_id: 'DEPT-0',
    department_name_ar: 'الإنتاج',
    person_id: 'PERSON-1021',
    person_name_ar: 'أحمد الرياحي',
    job_no: '1021',
    import_batch_id: 'IMP-2026-0812',
    detected_at: '2026-08-18T06:10:00+03:00',
    aged_since: '2026-08-18T06:10:00+03:00',
    age: { seconds: 90000 },
    escalates_to_role_id: ROLE_ENG,
    escalates_to_role_name_ar: Q1.escalatesTo,
    escalated_at: null,
    blocks_close: false,
    queue_sla_rule_id: SLA_RULE_ID,
    status: 'open',
    assigned_to: null,
    assigned_to_name_ar: null,
    assigned_at: null,
    deferred_until: null,
    defer_reason_code_id: null,
    defer_note: null,
    resolution_kind: null,
    resolution_ref: null,
    resolution_note: null,
    resolved_by: null,
    resolved_by_name_ar: null,
    resolved_at: null,
    reason_code_id: null,
    created_at: '2026-08-18T06:10:00+03:00',
    updated_at: '2026-08-18T06:10:00+03:00',
    ...overrides,
  }
}

/** Four rows — THREE `unpaired_punch` (the rail's first entry, i.e. the default kind:
 *  one overdue — with a far-future `due_at`, see below — two not overdue) plus one
 *  `orphan_out` that the settled default-kind list never serves. `assigned_to` starts
 *  null on all four, so the assign test begins from «— غير مكلَّف —». Fresh objects per
 *  call, so one test's writes never leak into the next. */
function fixtureRows(): ReviewQueueItemRow[] {
  return [
    // `overdue: true` with a FUTURE `due_at` on purpose: the server's clock is the authority
    // (queue.ts:320-330), so a screen that recomputed `due_at < now()` would render this row
    // «متبقٍ» and fail — the mutant PD-155 exists to catch.
    queueRow({ id: 'RQ-UP-1', kind: 'unpaired_punch', overdue: true, due_at: '2099-01-01T06:10:00+02:00' }),
    queueRow({ id: 'RQ-UP-2', kind: 'unpaired_punch', overdue: false, due_at: '2099-01-01T06:10:00+02:00' }),
    queueRow({ id: 'RQ-UP-3', kind: 'unpaired_punch', overdue: false, due_at: '2099-01-01T06:10:00+02:00' }),
    queueRow({ id: 'RQ-ORPHAN-1', kind: 'orphan_out', overdue: false, due_at: '2099-01-01T06:10:00+02:00' }),
    queueRow({
      id: 'RQ-OVERLAP-1',
      kind: 'cross_contract_overlap',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { person_id: 'PERSON-1021', entry_date: '2026-08-18' },
      evidence: {
        summed_contract_seconds: 16 * 3600,
        interval_union_seconds: 12 * 3600,
        overlap_seconds: 4 * 3600,
        contributions: [],
      },
      blocks_close: true,
    }),
  ]
}

/** The assign select's catalogue — ids are the option VALUES, display names what the
 *  row's «المكلَّف» cell renders after the refetch. */
const USER_ROWS: UserRow[] = [
  { id: 'USER-A', realm: 'staff', login: 'layla', display_name: 'ليلى', status: 'active', legal_entity_id: 'TAJWAL', person_id: null, client_id: null, last_login_at: null, created_at: '2026-01-04T07:00:00.000Z', is_self: false, roles: [], scopes: [] },
  { id: 'USER-B', realm: 'staff', login: 'samer', display_name: 'سامر', status: 'active', legal_entity_id: 'TAJWAL', person_id: null, client_id: null, last_login_at: null, created_at: '2026-01-04T07:00:00.000Z', is_self: false, roles: [], scopes: [] },
]

const SITE_ROW: SiteRow = {
  id: 'JPMC',
  legal_entity_id: 'TAJWAL',
  client_id: 'CLIENT-1',
  name_ar: 'منجم الفوسفات',
  name_en: 'Phosphate Mine',
  geo_label: 'الحسا',
  geo_lat: '31.000000',
  geo_lng: '36.000000',
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'amber',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

/** The defer modal's reason catalogue — one row in «تعديل دوام»'s domain (PD-286). */
const REASON_CODE_ROW: ReasonCodeRow = {
  id: 'RC-01',
  domain: 'attendance_correction',
  system_key: null,
  name_ar: 'سبب اختبار T-7',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2026-01-04T07:00:00.000Z',
  retired_at: null,
}

// ── indexes into the list AS SERVED — the fixture's default-kind rows in array order ──
// The rail's first entry is `unpaired_punch` (the payload is in `QUEUE_KINDS` order),
// so the settled list carries exactly these three, in this order.

const INITIAL_ROWS = fixtureRows()
const DEFAULT_KIND_ROWS = INITIAL_ROWS.filter((r) => r.kind === 'unpaired_punch' && r.status !== 'resolved')

const OVERDUE_IDX = DEFAULT_KIND_ROWS.findIndex((r) => r.overdue)
const NOT_OVERDUE_IDX = DEFAULT_KIND_ROWS.findIndex((r) => !r.overdue)
if (OVERDUE_IDX === -1 || NOT_OVERDUE_IDX === -1) {
  throw new Error(
    't07.spec.tsx\'s fixture no longer yields both an overdue and a not-overdue unpaired_punch row — ' +
      'the two indexes every test below reads from have nothing to point at',
  )
}

// ── the stateful stub's response builders (all typed against the real contracts) ─────

let rows: ReviewQueueItemRow[] = []
let calls: Array<{ method: string; url: string }> = []
let detailOverrides = new Map<string, Partial<ReviewQueueItemDetail>>()
let postedBodies: Array<{ id: string; action: string; body: Record<string, unknown> }> = []

/**
 * The session the screen reads its cross-screen links from. It defaults to a caller who can
 * open BOTH T-1 and T-6, so every test that existed before the permission gate keeps the link
 * it was asserting; the gate itself overrides this per case.
 */
let meResponse: unknown = {
  user: { id: 'USER-QUEUE-SUPERVISOR', login: 'sup@tajwal.jo', display_name: 'مشرف الموقع' },
  realm: 'staff',
  roles: ['site_supervisor'],
  permissions: ['attendance.queue.manage', 'attendance.punch.manage', 'attendance.attendance_record.manage'],
  scopes: [],
  field_visibility: {},
}

const SHIPPED_NON_PHASE3_QUEUE_KINDS = new Set<string>([
  'midnight_ph_choice', 'unauthorised_overtime', 'classification_missing',
  'negative_net', 'tax_brackets_missing', 'cycle_window_breach', 'advance_reconciliation_gap',
  'advance_recovery', 'negative_rest_gap', 'cross_statement_duplicate',
  'cross_contract_overlap',
  'sick_leave_attendance_conflict',
  // PD-673 R8 — WS-A's arrival path INSERTS these rows with `severity: 'critical'` and
  // `blocks_close` (`api/src/operations/attendance/segments/segment-arrival.ts:388-400`),
  // so the detector ships and its rail button is NOT greyed.
  'segment_conflict',
])

function isDetectorShipped(kind: (typeof QUEUE_KINDS_CONTRACT)[number]): boolean {
  return isPhase3QueueKind(kind) || SHIPPED_NON_PHASE3_QUEUE_KINDS.has(kind)
}

function railEntry(kind: (typeof QUEUE_KINDS_CONTRACT)[number], unresolved: readonly ReviewQueueItemRow[]): ReviewQueueKindRailEntry {
  return {
    kind,
    open_count: unresolved.filter((r) => r.kind === kind).length,
    overdue_count: unresolved.filter((r) => r.kind === kind && r.overdue).length,
    due_after_hours: 24,
    escalates_to_role_id: ROLE_ENG,
    escalates_to_role_name_ar: Q1.escalatesTo,
    // queue.ts:50-56 — exactly two of the twenty kinds ever block an accounting close.
    blocks_close: kind === 'unauthorised_overtime' || kind === 'negative_rest_gap' || kind === 'cross_contract_overlap' || kind === 'segment_conflict' || kind === 'sick_leave_attendance_conflict',
    queue_sla_rule_id: SLA_RULE_ID,
    detector_shipped: isDetectorShipped(kind),
  }
}

/** `GET /api/review-queue?…` — rows are the UNRESOLVED fixture rows (a resolved row is
 *  off the queue), filtered by `?kind=`, `blocks_close=true`, and `overdue=true` when
 *  asked. `totals` are counts over the filtered set (never money), and `kinds` is the rail
 *  in `QUEUE_KINDS` order, unaffected by the table page — PD-146. */
function listResponse(url: string): ReviewQueueListResponse {
  const params = new URL(url, 'http://localhost').searchParams
  const kindParam = params.get('kind')
  const unresolved = rows.filter((r) => r.status !== 'resolved')
  let served = unresolved
  if (kindParam) served = served.filter((r) => r.kind === kindParam)
  if (params.get('blocks_close') === 'true') served = served.filter((r) => r.blocks_close)
  if (params.get('overdue') === 'true') served = served.filter((r) => r.overdue)
  const page = Number(params.get('page') ?? '1')
  const limit = Number(params.get('limit') ?? '50')
  return {
    rows: served.slice((page - 1) * limit, page * limit),
    total_row_count: served.length,
    totals: {
      open: served.length,
      overdue: served.filter((r) => r.overdue).length,
      deferred: served.filter((r) => r.status === 'deferred').length,
      escalated: served.filter((r) => r.status === 'escalated').length,
      blocks_close: served.filter((r) => r.blocks_close).length,
      unassigned: served.filter((r) => r.assigned_to === null).length,
    },
    kinds: QUEUE_KINDS_CONTRACT.map((kind) => railEntry(kind, unresolved)),
  }
}

/** `GET /api/review-queue/{id}` — the row plus PD-116's two fields. The fixture
 *  NARROWS `unpaired_punch` to `['discarded']` on purpose: the server may narrow
 *  `RESOLUTION_KINDS_BY_QUEUE_KIND` (`['paired','discarded']`) per item and the screen
 *  must never widen it back — and the narrowing is exactly what makes the single
 *  outright «حل» button (one admissible judgement, no ref to name) exist. */
/** The fixture narrows `unpaired_punch` to the one judgement resolution so the single «حل»
 *  exists (PD-116 lets the server narrow; the screen must not widen). The resolve stub checks
 *  the body against THIS list, so a page that posted `paired` — admissible for the kind in
 *  the contract's table but not advertised by this detail — is refused like the server would. */
function admissibleFor(row: ReviewQueueItemRow): readonly ResolutionKind[] {
  return row.kind === 'unpaired_punch' ? ['discarded'] : admissibleResolutionKinds(row.kind)
}

function detailResponse(id: string): ReviewQueueItemDetail | undefined {
  const row = rows.find((r) => r.id === id)
  if (!row) return undefined
  return {
    ...row,
    admissible_resolutions: admissibleFor(row),
    resolution_ref_field: RESOLUTION_REF_FIELD,
    ...detailOverrides.get(id),
  }
}

// ── the fetch stub (PD-164 / A.6 — no msw, built in-file, stateful per test) ─────────

function jsonResponse(body: unknown, status = 200): Response {
  // A fresh Response per call, never a shared one — a body stream can be consumed once.
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function notFound(messageEn: string): Response {
  return jsonResponse({ code: 'NotFound', message_ar: 'البند غير موجود', message_en: messageEn }, 404)
}

/**
 * Every body and every query this stub answers goes through the CONTRACTS schema first, and a
 * refusal is a real 422 (brief: «the spec's fetch stub VALIDATES every mutating body (and list
 * queries) with the contracts Zod schema and answers 422 otherwise»). A hand-rolled check would
 * accept a shape the server refuses, which is exactly the drift these specs exist to catch.
 */
function refusal(schema: { safeParse: (value: unknown) => { success: boolean; error?: unknown } }, value: unknown, what: string): Response | null {
  const parsed = schema.safeParse(value)
  if (parsed.success) return null
  const raw = parsed.error as { issues?: Array<{ path?: unknown[]; message?: string }> } | undefined
  const issues = (raw?.issues ?? [])
    .map((issue) => `${(issue.path ?? []).map(String).join('.')}: ${issue.message ?? ''}`)
    .join('; ')
  return jsonResponse(
    { code: 'ValidationFailed', message_ar: 'الجسم غير صالح', message_en: `${what} is not the contract's shape — ${issues || 'unknown issue'}` },
    422,
  )
}

/** `URLSearchParams` → the plain object `queueQuerySchema` parses (it is a strictObject). */
function listQueryOf(url: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of new URL(url, 'http://localhost').searchParams) out[key] = value
  return out
}

beforeEach(() => {
  rows = fixtureRows()
  calls = []
  detailOverrides = new Map()
  postedBodies = []
  meResponse = {
    user: { id: 'USER-QUEUE-SUPERVISOR', login: 'sup@tajwal.jo', display_name: 'مشرف الموقع' },
    realm: 'staff',
    roles: ['site_supervisor'],
    permissions: ['attendance.queue.manage', 'attendance.punch.manage', 'attendance.attendance_record.manage'],
    scopes: [],
    field_visibility: {},
  }
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const method = (init.method ?? 'GET').toUpperCase()
      calls.push({ method, url })

      // The two reads (P3-T26's routes; the contract shapes answered here are final).
      if (method === 'GET' && /^\/api\/review-queue(\?|$)/.test(url)) {
        const invalidQuery = refusal(queueQuerySchema, listQueryOf(url), `GET ${url.split('?')[1]}`)
        if (invalidQuery) return Promise.resolve(invalidQuery)
        return Promise.resolve(jsonResponse(listResponse(url)))
      }
      const detailMatch = /^\/api\/review-queue\/([^/?]+)$/.exec(url)
      if (method === 'GET' && detailMatch) {
        const detail = detailResponse(detailMatch[1])
        return Promise.resolve(detail ? jsonResponse(detail) : notFound(`no review-queue item ${detailMatch[1]}`))
      }

      // The four writes — real routes today, all answering `ReviewQueueActionResult`.
      const actionMatch = /^\/api\/review-queue\/([^/]+)\/(assign|defer|escalate|resolve)$/.exec(url)
      if (method === 'POST' && actionMatch) {
        const [, id, action] = actionMatch
        const row = rows.find((r) => r.id === id)
        if (!row) return Promise.resolve(notFound(`no review-queue item ${id}`))
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        postedBodies.push({ id, action, body })
        // The contracts decide what a body may be — this stub refuses (422) anything they refuse.
        const schemaFor = action === 'assign'
          ? assignQueueItemSchema
          : action === 'defer'
            ? deferQueueItemSchema
            : action === 'escalate'
              ? escalateQueueItemSchema
              : resolveQueueItemSchema
        const invalid = refusal(schemaFor, body, `${action} body`)
        if (invalid) return Promise.resolve(invalid)
        if (action === 'assign') {
          const assignee = String(body.assignee ?? '')
          row.assigned_to = assignee
          row.assigned_to_name_ar = USER_ROWS.find((u) => u.id === assignee)?.display_name ?? assignee
          row.assigned_at = '2026-09-07T12:00:00+03:00'
        } else if (action === 'defer') {
          // PD-155: `status`/`deferred_until`/`defer_reason_code_id` change; `due_at`
          // and `overdue` are deliberately UNTOUCHED — a deferral never moves the clock.
          row.status = 'deferred'
          row.deferred_until = typeof body.until === 'string' ? body.until : null
          row.defer_reason_code_id = typeof body.reason_code_id === 'string' ? body.reason_code_id : null
          row.defer_note = typeof body.note === 'string' ? body.note : null
        } else if (action === 'escalate') {
          row.status = 'escalated'
          row.escalated_at = '2026-09-07T12:00:00+03:00'
        } else {
          // resolve — PD-116: the kind must be one the detail advertised; anything else is the
          // server's 422 (`InadmissibleResolutionDetails`), and the row STAYS in the list.
          // (`resolveQueueItemSchema` has already refused a body whose `resolution_ref` does not
          // name this resolution's own key, so the ref check below is the per-ITEM admissibility.)
          const admissible = admissibleFor(row)
          if (!admissible.includes(body.resolution_kind as ResolutionKind)) {
            return Promise.resolve(jsonResponse({ code: 'InadmissibleResolution', message_ar: 'نوع الحل غير مقبول لهذا الطابور', message_en: `resolve body ${JSON.stringify(body)}`, details: { queue_item_id: id, kind: row.kind, resolution_kind: body.resolution_kind, admissible } }, 422))
          }
          // the next list answer omits the row (`status <> 'resolved'`).
          row.status = 'resolved'
          row.resolution_kind = typeof body.resolution_kind === 'string' ? (body.resolution_kind as ResolutionKind) : null
          row.resolution_ref = (body.resolution_ref ?? null) as ReviewQueueItemRow['resolution_ref']
          row.resolution_note = typeof body.note === 'string' ? body.note : null
          row.resolved_at = '2026-09-07T12:00:00+03:00'
        }
        row.updated_at = '2026-09-07T12:00:00+03:00'
        const result: ReviewQueueActionResult = { item: row, audit_event_id: 'AUD-1' }
        return Promise.resolve(jsonResponse(result))
      }

      // The catalogues the wired screen's pickers read (PD-286's pattern).
      if (method === 'GET' && /^\/api\/auth\/me(\?|$)/.test(url)) {
        return Promise.resolve(jsonResponse(meResponse))
      }
      if (method === 'GET' && /^\/api\/users(\?|$)/.test(url)) {
        return Promise.resolve(jsonResponse({ rows: USER_ROWS, total_row_count: USER_ROWS.length, totals: {} }))
      }
      if (method === 'GET' && /^\/api\/sites(\?|$)/.test(url)) {
        return Promise.resolve(jsonResponse({ rows: [SITE_ROW], total_row_count: 1, totals: {} }))
      }
      if (method === 'GET' && /^\/api\/reason-codes(\?|$)/.test(url)) {
        return Promise.resolve(jsonResponse({ rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} }))
      }

      // Nothing in this file answers that request — returned as an envelope, not
      // thrown, so an unhandled route shows up in the failure message (t12's shape).
      return Promise.resolve(
        jsonResponse(
          {
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `t07.spec.tsx has no route for ${method} ${url}`,
          },
          501,
        ),
      )
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount(initialEntry = T7.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <T07ReviewQueues screen={T7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * The list's first answer arrives UNFILTERED — nothing is selected before the rail
 * lands — and the rail's first entry then becomes the selected kind, refetching the
 * list filtered to it. Waiting for exactly the default-kind row count skips that one
 * transitional frame, so `rowAt`/`mainListRows` below only ever read the settled list.
 */
async function awaitList(): Promise<void> {
  await waitFor(() => {
    if (mainListRows().length !== DEFAULT_KIND_ROWS.length) {
      throw new Error('the review-queue list has not settled on the rail\'s first kind yet')
    }
  })
}

/**
 * The kind rail's own buttons, excluding the "يحجب إقفال الشهر" aggregate button
 * that precedes them (the aggregate is the `<aside>`'s FIRST button, then a divider)
 * — it is not one of the twenty kind entries, so it must not be counted as one. DOM
 * order is relied on rather than text content on purpose: the aggregate button's own
 * label is NOT queried anywhere in this file, precisely to avoid the
 * `getByText('يحجب إقفال الشهر')` double-match this file's previous draft hit (the
 * KPI card's label and the rail button both carry that exact string).
 */
function railKindButtons(): HTMLButtonElement[] {
  const aside = document.querySelector('aside')
  if (!aside) throw new Error('no <aside> kind rail found on the page')
  return Array.from(aside.querySelectorAll('button')).slice(1) as HTMLButtonElement[]
}

/**
 * The MAIN review-queue list's own `<table>` — the first one in DOM order. The centre
 * list's `<section>` renders before the detail `<section>`, and the wired detail pane
 * renders no table at all (the prototype's per-kind punches table is gone — the
 * item's `evidence` list replaced it), so index 0 is always the item list.
 */
function mainListRows(): HTMLElement[] {
  const table = document.querySelectorAll('table')[0]
  if (!table) throw new Error('no <table> rendered for the review-queue item list')
  return Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[]
}

function rowAt(index: number): HTMLElement {
  const row = mainListRows()[index]
  if (!row) throw new Error(`no item row at index ${index} in the review-queue list`)
  return row as HTMLElement
}

describe('the selected queue item is exposed semantically for automation and assistive technology', () => {
  it('marks the selected row and identifies the rendered detail panel', async () => {
    mount()
    await awaitList()

    const row = rowAt(0)
    const id = row.getAttribute('data-row-key')
    expect(id).toBeTruthy()
    const otherRow = rowAt(1)

    fireEvent.click(row)

    await waitFor(() => {
      expect(row.getAttribute('aria-selected')).toBe('true')
      expect(otherRow.getAttribute('aria-selected')).toBe('false')
      const detail = screen.getByTestId(TESTIDS.t7.detail)
      expect(detail.getAttribute('data-item-id')).toBe(id)
    })
  })
})

/**
 * ASYNC — mirrors `t06.spec.tsx:331-342`. `Field` gives its `<label>` no `htmlFor`
 * (`Field.tsx:17-20`), so `getByLabelText` cannot find the `<select>` beside it; and
 * the wired select's OPTIONS come from `GET /api/users`, with the select itself
 * DISABLED until that catalogue has landed (PD-291) — a `fireEvent.change` against a
 * real value before the matching `<option>` exists (or while the select is disabled)
 * is indistinguishable from an operator who chose nothing.
 */
async function selectNear(labelText: string): Promise<HTMLSelectElement> {
  return waitFor(() => {
    const label = screen.getByText(labelText)
    const field = label.closest('div')
    const select = field?.querySelector('select')
    if (!select) throw new Error(`no <select> found near the "${labelText}" label`)
    if (select.disabled) {
      throw new Error(`the <select> near "${labelText}" is still disabled — its catalogue has not loaded (PD-291)`)
    }
    if (select.querySelectorAll('option[value]:not([value=""])').length === 0) {
      throw new Error(`the <select> near "${labelText}" has no real option yet — its catalogue is still loading`)
    }
    return select as HTMLSelectElement
  })
}

// ═══════════════════════════════════════════════════════════════════════════
// PD-146's own subject: the corrected count
// ═══════════════════════════════════════════════════════════════════════════

describe('the kind rail draws one button per kind the CONTRACT declares — twenty, not the prototype\'s seventeen (PD-146)', () => {
  it('renders QUEUE_KINDS_CONTRACT.length rail buttons, not packages/seed-data\'s seventeen', async () => {
    mount()
    await awaitList()

    // Canary: the number this test is built on. If the enum itself moves off
    // twenty, this fails here first, loudly, rather than the count below
    // silently comparing 17 against some other wrong number.
    // Twenty through phase 4; phase 5 (P5-T02, spec §3) appended six payroll kinds; phase 7
    // (T04s, spec §2.2 step 5 / §2.7) appended the billing run's two; PD-542 adds the
    // department-month classification blocker; PD-661 adds the repair-only overlap blocker;
    // PD-673 R8 (WS-A) adds segment conflict; G-93 measures paid-leave conflicts.
    expect(QUEUE_KINDS_CONTRACT.length, 'enums.ts QUEUE_KINDS moved off thirty-two').toBe(32)

    expect(
      railKindButtons().length,
      `the rail renders ${railKindButtons().length} kind buttons — packages/seed-data/src/` +
        'attendance.ts:195-213\'s 17-entry array, not the contract\'s twenty (must gain three)',
    ).toBe(QUEUE_KINDS_CONTRACT.length)
  })
})

describe('only kinds without a shipped detector are greyed (gate.md §3a row 7)', () => {
  it('disables exactly as many rail buttons as there are non-phase-3 kinds, not zero', async () => {
    mount()
    await awaitList()

    const expectedDisabledCount = QUEUE_KINDS_CONTRACT.filter((k) => !isDetectorShipped(k)).length
    // Canary for the same reason as above — PHASE_3_QUEUE_KINDS is asserted to
    // stay fifteen (enums.ts:232-248) so "5" below is not a number this file invented.
    expect(PHASE_3_QUEUE_KINDS.length, 'enums.ts:232-248\'s PHASE_3_QUEUE_KINDS moved off fifteen').toBe(15)
    // Phase-5 payroll kinds with run/queue writers and the phase-3/4 detectors are shipped;
    // only roster_exceeds_nominal, ss_pot_divergence, and the two billing kinds lack one —
    // and PD-673's segment conflict does NOT join them (WS-A writes those rows).
    expect(expectedDisabledCount).toBe(4)

    // Not WHICH kinds — see the header boundary on why no per-kind mapping is
    // asserted. `detector_shipped: false` renders `disabled` (queue.ts:664-666:
    // "The rail draws them greyed"), and the stub computes `detector_shipped` from
    // the contract's own `isPhase3QueueKind`, so the buttons disabled here are
    // exactly the kinds whose detectors belong to later phases.
    const disabledCount = railKindButtons().filter((b) => b.disabled).length
    expect(
      disabledCount,
      `${disabledCount} of ${railKindButtons().length} rail buttons are disabled — the prototype ` +
        'never greys a kind out, so later-phase kinds read as "clear" instead of "not yet looked for"',
    ).toBe(expectedDisabledCount)
  })
})

describe('T-7 opens the linked negative-net item read-only on the person payslip', () => {
  it('honours ?item=, enables the shipped rail kind, and links to P-4 by person and period', async () => {
    const itemId = 'RQ-NEGATIVE-NET-1'
    const personId = 'PERSON-NEGATIVE-NET-1'
    const payslipId = 'PAYSLIP-NEGATIVE-NET-1'
    rows.push(queueRow({
      id: itemId,
      kind: 'negative_net',
      overdue: false,
      due_at: '2099-01-01T00:00:00Z',
      person_id: personId,
      person_name_ar: 'موظف صافي سالب',
      subject_ref: { person_id: personId, period: '2026-05' },
      evidence: { person_id: personId, period: '2026-05', payslip_id: payslipId },
      blocks_close: true,
    }))
    mount(`/attendance/queues?item=${itemId}`)

    await waitFor(() => expect(calls.some((call) => call.method === 'GET' && call.url === `/api/review-queue/${itemId}`)).toBe(true))
    const link = await screen.findByTestId(TESTIDS.t7.negativeNetPayslipLink)
    const kindButton = await waitFor(() => {
      const found = screen.getAllByTestId(TESTIDS.t7.kind).find((button) => button.getAttribute('data-row-key') === 'negative_net')
      if (!found) throw new Error('negative_net rail entry has not loaded yet')
      return found as HTMLButtonElement
    })
    expect(kindButton?.disabled, 'negative_net is raised by P-5 and its rail must be open').toBe(false)
    expect(link.getAttribute('href')).toBe(`/payroll/payslip?person_id=${personId}&period=2026-05`)
  })
})

describe('T-7 shows an over-20-hours item against its employee and attendance date', () => {
  it('uses the pair work date in the list row instead of the queue detection date', async () => {
    rows.push({
      ...queueRow({
        id: 'RQ-OVER-20H-DATE',
        kind: 'over_20h_span',
        overdue: false,
        due_at: '2099-01-01T00:00:00Z',
        person_id: 'PERSON-OVER-20H',
        person_name_ar: 'عامل امتداد',
        detected_at: '2026-08-18T06:10:00+03:00',
        subject_ref: { punch_pair_id: 'PAIR-OVER-20H-DATE' },
        evidence: { entry_date: '2026-08-05', duration_seconds: 23 * 3600 },
      }),
      // This server-projected label is added to the queue contract by the implementation.
      entry_date_label: '05/08/2026',
    } as ReviewQueueItemRow)
    mount()
    await awaitList()

    const longSpanKind = await waitFor(() => {
      const found = railKindButtons().find((button) => button.getAttribute('data-row-key') === 'over_20h_span')
      if (!found) throw new Error('over_20h_span rail entry has not loaded yet')
      return found
    })
    fireEvent.click(longSpanKind)
    await waitFor(() => {
      const row = mainListRows().find((candidate) => candidate.textContent?.includes('عامل امتداد'))
      if (!row) throw new Error('the long-span queue row has not loaded yet')
    })

    const row = mainListRows().find((candidate) => candidate.textContent?.includes('عامل امتداد'))
    expect(row?.textContent).toContain('05/08/2026')
    expect(row?.textContent).not.toContain('18/08/2026')
  })
})

describe('T-7 guides paid-leave attendance conflicts to the correct workflow without manual resolution', () => {
  it('shows the configured leave name, date and correction screens without manual resolution controls', async () => {
    const itemId = 'RQ-SICK-ATTENDANCE-1'
    const personId = 'PERSON-SICK-ATTENDANCE-1'
    const entryDate = '2026-05-12'
    rows.push(queueRow({
      id: itemId,
      kind: 'sick_leave_attendance_conflict',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      person_id: personId,
      person_name_ar: 'موظف تعارض الإجازة المدفوعة',
      entry_date_label: entryDate,
      subject_ref: { person_id: personId, entry_date: entryDate },
      evidence: {
        attendance_record_ids: ['ATT-PAID-1'],
        leave_request_ids: ['LEAVE-ANNUAL-1'],
        leave_type_names_ar: ['إجازة سنوية'],
        entry_date: entryDate,
        resolution_instruction_ar:
          'يوجد حضور مسجّل في 2026-05-12 خلال إجازة «إجازة سنوية». إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب؛ يعيد النظام قياس البند. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).',
      },
      blocks_close: true,
    }))
    mount(`/attendance/queues?item=${itemId}`)

    const guidance = await screen.findByTestId(TESTIDS.t7.sickLeaveAttendanceConflict)
    expect(guidance.textContent).toContain('2026-05-12')
    expect(guidance.textContent).toContain('إجازة سنوية')
    expect(guidance.textContent).toContain('خفّض ساعات الأجر')
    expect(guidance.textContent).toContain('تصحيح إجازة معتمدة')
    expect(guidance.textContent).toContain('موافقة مستخدم ثانٍ')
    expect(guidance.textContent).not.toContain('المسؤول المخوّل')
    expect(guidance.textContent).toContain('شبكة الدوام الشهرية')
    expect(screen.getByTestId(TESTIDS.t7.sickLeaveAttendanceConflictT1).getAttribute('href'))
      .toBe('/attendance/monthly-grid')
    expect(guidance.textContent).not.toMatch(/T-\d|P-\d/)
    expect(screen.queryByTestId(TESTIDS.t7.resolve)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t7.discardReason)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t7.defer)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t7.escalate)).toBeNull()
    expect(postedBodies).toEqual([])
  })
})

describe('T-7 renders a geographic alert keyed by a manual attendance record', () => {
  it('shows the attendance-record subject and its geographic evidence in the detail payload', async () => {
    const itemId = 'RQ-GEO-MANUAL-1'
    const recordId = 'ATR-MANUAL-GEO-1'
    rows.push(queueRow({
      id: itemId,
      kind: 'geographic_implausibility',
      overdue: false,
      due_at: '2099-01-01T00:00:00Z',
      subject_ref: { attendance_record_id: recordId } as ReviewQueueItemRow['subject_ref'],
      evidence: {
        person_id: 'PERSON-GEO-1',
        entry_date: '2026-08-20',
        later: { attendance_record_id: recordId, site_id: 'SITE-B', source_flag: 'يدوي' },
        shortfall: { seconds: 900 },
      },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    const subject = await screen.findByTestId(TESTIDS.t7.geographicRecordSubject)
    expect(subject.textContent).toContain(recordId)
    await waitFor(() => expect(document.body.textContent).toContain('يدوي'))
    expect(document.body.textContent).toContain(recordId)
  })
})

describe('T07ReviewQueues.tsx\'s own KPI count is corrected from seventeen to the contract\'s twenty (PD-146)', () => {
  it('no longer renders «عبر 17 نوع طابور مراجعة», and renders the corrected count in its place', async () => {
    mount()
    // The KPI strip is gated on the list answer (a pending or failed read renders no
    // zero KPIs — INV-7), so the corrected context line is awaited, not assumed — and
    // awaited on the SETTLED list: the first answer is unfiltered (nothing is selected
    // before the rail lands) and the strip briefly unmounts while the rail's first
    // kind's filtered refetch is in flight.
    await awaitList()
    await waitFor(() => screen.getByText(`عبر ${QUEUE_KINDS_CONTRACT.length} نوع طابور مراجعة`))

    // The exact string the pre-wiring KPI context line carried — this is the
    // "corrected rendered text" PD-146 obliges this file to be red on.
    expect(
      screen.queryByText('عبر 17 نوع طابور مراجعة'),
      'T07ReviewQueues.tsx:197 still quotes the stale seventeen',
    ).toBeNull()

    // Same template, the contract's own count substituted in — continuity with
    // the string that already exists, not an invented new one (the same
    // reasoning this file's header gives for reusing fmtDate rather than
    // inventing a date format).
    expect(
      screen.queryByText(`عبر ${QUEUE_KINDS_CONTRACT.length} نوع طابور مراجعة`),
      `"عبر ${QUEUE_KINDS_CONTRACT.length} نوع طابور مراجعة" is not on the page — the KPI context ` +
        'line at T07ReviewQueues.tsx:197 has not been corrected',
    ).toBeTruthy()
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// gate.md §3 item 7's four behaviours, through the wired screen and the stub
// ═══════════════════════════════════════════════════════════════════════════

describe('an overdue item is marked "متأخر" and names its kind\'s escalation role once opened (gate.md §3 item 7)', () => {
  it('shows the relative overdue window on the row, and the escalatesTo role in the detail pane', async () => {
    mount()
    await awaitList()

    // Anti-vacuity: a genuinely not-overdue item of the same kind must read
    // differently, or "shows it is overdue" would be proving nothing.
    expect(rowAt(NOT_OVERDUE_IDX).textContent, 'a not-overdue Q-UNPAIRED row already says "متأخر"').not.toContain(
      'متأخر',
    )
    expect(rowAt(NOT_OVERDUE_IDX).textContent, 'a not-overdue Q-UNPAIRED row does not say "متبقٍ" either').toContain(
      'متبقٍ',
    )
    expect(rowAt(OVERDUE_IDX).textContent, 'the overdue Q-UNPAIRED row does not read "متأخر"').toContain('متأخر')

    fireEvent.click(rowAt(OVERDUE_IDX))
    // The detail is a network round trip now (`GET /api/review-queue/{id}`) — the
    // role it names is awaited, not asserted in the same tick.
    await waitFor(() => {
      if (!(document.body.textContent ?? '').includes(Q1.escalatesTo)) {
        throw new Error('the detail pane has not rendered the item\'s escalation role yet')
      }
    })
    expect(
      document.body.textContent,
      `the escalation role "${Q1.escalatesTo}" is not shown once the overdue item is opened`,
    ).toContain(Q1.escalatesTo)
  })
})

describe('assign reflects the chosen name back into the item\'s own row (gate.md §3 item 7)', () => {
  it('changing the "المكلَّف بالمراجعة" select updates that row, not another one', async () => {
    mount()
    await awaitList()
    fireEvent.click(rowAt(OVERDUE_IDX))

    const select = await selectNear('المكلَّف بالمراجعة')
    const current = select.value
    // Option VALUES are user ids now (the wired select posts `assign {assignee}`) —
    // and the row's «المكلَّف» cell renders the assigned user's display NAME, so
    // `other` is the chosen option's label, exactly the name the assertion expects
    // to find on the row. The «— غير مكلَّف —» placeholder (value '') is skipped:
    // the contract has no un-assign (queue.ts:505-506).
    const otherOption = Array.from(select.options).find((o) => o.value !== current && o.value !== '')
    if (!otherOption) throw new Error('the assignment select offers only one option — nothing to reassign to')
    const other = otherOption.textContent ?? ''

    fireEvent.change(select, { target: { value: otherOption.value } })

    // The POST's success invalidates ['review-queue'] — the new assignee arrives with
    // the refetch, never from a patched cache, so its appearance is awaited.
    await waitFor(() => {
      if (!(rowAt(OVERDUE_IDX).textContent ?? '').includes(other)) {
        throw new Error('the refetched list has not rendered the new assignee yet')
      }
    })
    expect(
      rowAt(OVERDUE_IDX).textContent,
      `assigning to "${other}" did not update the item's own "المكلَّف" cell`,
    ).toContain(other)
  })
})

describe('a deferral records its reason and must NOT clear the overdue mark — the open defect PD-155 names, not a bug this screen fixes (R-26, carried-forward 34)', () => {
  it('keeps the deferred item reading "متأخر" after confirming the deferral', async () => {
    mount()
    await awaitList()
    // Baseline, before touching anything.
    expect(rowAt(OVERDUE_IDX).textContent).toContain('متأخر')

    fireEvent.click(rowAt(OVERDUE_IDX))
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: 'تأجيل مع سبب' })))
    fireEvent.change(screen.getByTestId(TESTIDS.t7.deferNote), { target: { value: 'مراجعة مستندات المصدر' } })
    // PD-291: «تأكيد التأجيل» stays DISABLED until the reason catalogue has loaded
    // and a reason is chosen — the helper waits for the ENABLED button, never taps a
    // dead one.
    const confirm = await waitFor(() => {
      const button = screen.getByRole('button', { name: 'تأكيد التأجيل' }) as HTMLButtonElement
      if (button.disabled) {
        throw new Error('«تأكيد التأجيل» is still disabled — the reason catalogue has not loaded (PD-291)')
      }
      return button
    })
    fireEvent.click(confirm)

    await waitFor(() => {
      expect(postedBodies.find((post) => post.action === 'defer')?.body).toMatchObject({ note: 'مراجعة مستندات المصدر' })
    })

    // The deferral itself is recorded — the detail's «مؤجَّل —» line, fed by the
    // refetched item — proof the defer action actually ran, not merely that nothing
    // changed.
    await waitFor(() => {
      if (!(document.body.textContent ?? '').includes('مؤجَّل')) {
        throw new Error('no "مؤجَّل" note has rendered yet')
      }
    })
    expect(document.body.textContent, 'no "مؤجَّل" note appeared — the defer action did not run').toContain('مؤجَّل')
    expect(document.body.textContent).toContain('ملاحظة التأجيل:')
    expect(document.body.textContent).toContain('مراجعة مستندات المصدر')

    expect(
      rowAt(OVERDUE_IDX).textContent,
      'deferring cleared the "متأخر" mark — PD-155 rules that a deferral never moves due_at, ' +
        'so the item stays overdue by review_queue_item_overdue\'s own predicate (0302:140-142)',
    ).toContain('متأخر')
  })
})

describe('resolve takes the item out of the open list (gate.md §3 item 7)', () => {
  it('clicking "حل" removes exactly the resolved row from the review-queue table', async () => {
    mount()
    await awaitList()
    const before = mainListRows().length

    fireEvent.click(rowAt(OVERDUE_IDX))
    // The fixture narrows `unpaired_punch` to `['discarded']` (see `detailResponse`),
    // so the detail renders the single outright «حل» button — awaited, because the
    // detail is a round trip.
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: 'حل' })))
    fireEvent.change(await waitFor(() => screen.getByTestId(TESTIDS.t7.discardReason)), {
      target: { value: 'سبب اختبار تجاهل البند بعد مراجعته' },
    })
    fireEvent.click(screen.getByTestId(TESTIDS.t7.confirmResolution))

    await waitFor(() => {
      if (mainListRows().length !== before - 1) {
        throw new Error('the resolved row has not left the open list yet')
      }
    })
    expect(
      mainListRows().length,
      'resolving the item did not remove exactly one row from the open list',
    ).toBe(before - 1)
  })

  it('requires and shows the trimmed reason for a discard in the item detail history', async () => {
    const itemId = DEFAULT_KIND_ROWS[OVERDUE_IDX]!.id
    const reason = 'تصرّف اختباري: لا يوجد مقابل في المصدر'
    mount()
    await awaitList()
    fireEvent.click(rowAt(OVERDUE_IDX))
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: 'حل' })))

    const reasonField = await waitFor(() => screen.getByLabelText('سبب تجاهل البند'))
    const confirm = screen.getByTestId(TESTIDS.t7.confirmResolution) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(reasonField, { target: { value: '  x  ' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(reasonField, { target: { value: `  ${reason}  ` } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() => {
      expect(postedBodies.find((post) => post.id === itemId && post.action === 'resolve')?.body).toMatchObject({
        resolution_kind: 'discarded',
        resolution_ref: null,
        note: reason,
      })
    })

    cleanup()
    mount(`/attendance/queues?item=${encodeURIComponent(itemId)}`)
    expect(await screen.findByText(reason)).toBeTruthy()
  })
})

describe('T-7 review queue pagination and server predicates (§8)', () => {
  it('uses page/limit, sends blocks_close and resets the page when a filter changes', async () => {
    rows = Array.from({ length: 51 }, (_, index) =>
      queueRow({
        id: `RQ-PAGE-${index + 1}`,
        kind: 'unpaired_punch',
        overdue: index === 50,
        due_at: '2099-01-01T06:10:00+02:00',
      }),
    )
    mount()

    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 1 من 2'))
    expect(
      calls.some((call) => call.method === 'GET' && call.url === '/api/review-queue?page=1&limit=50'),
      'the review queue did not use the exact default page window',
    ).toBe(true)
    await waitFor(() =>
      expect(calls.some((call) => call.method === 'GET' && call.url === '/api/review-queue?kind=unpaired_punch&page=1&limit=50')).toBe(true),
    )

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 2 من 2'))
    expect(
      calls.some((call) => call.method === 'GET' && call.url === '/api/review-queue?kind=unpaired_punch&page=2&limit=50'),
      'the review queue pager did not request page=2',
    ).toBe(true)

    fireEvent.click(screen.getByRole('checkbox', { name: 'متأخر فقط' }))
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === 'GET' && call.url === '/api/review-queue?kind=unpaired_punch&overdue=true&page=1&limit=50'),
      ).toBe(true),
    )

    // The aggregate rail is also a server predicate; it must not be implemented by
    // filtering the current page in the browser.
    fireEvent.click(screen.getByRole('button', { name: /يحجب إقفال الشهر/ }))
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === 'GET' && call.url === '/api/review-queue?overdue=true&blocks_close=true&page=1&limit=50'),
      ).toBe(true),
    )
  })
})

describe('an item of a closed month is read-only (E2E-014)', () => {
  it('disables resolve, defer and escalate and names the فروقات route when the server marks the month closed', async () => {
    const target = rows.find((r) => r.id === DEFAULT_KIND_ROWS[OVERDUE_IDX]!.id)!
    target.period_closed = true
    mount()
    await awaitList()

    fireEvent.click(rowAt(OVERDUE_IDX))
    await waitFor(() => expect(screen.getByText('الشهر مقفل — التصحيح عبر الفروقات')).toBeTruthy())
    expect((screen.getByRole('button', { name: 'حل' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'تأجيل مع سبب' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'تصعيد' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps an open month item decidable', async () => {
    mount()
    await awaitList()
    fireEvent.click(rowAt(OVERDUE_IDX))
    const resolve = await waitFor(() => screen.getByRole('button', { name: 'حل' }) as HTMLButtonElement)
    expect(resolve.disabled).toBe(false)
    expect(screen.queryByText('الشهر مقفل — التصحيح عبر الفروقات')).toBeNull()
  })
})

describe('cross-contract overlap explains the attendance repair and rechecks live intervals (PD-661)', () => {
  it('links T-1 and T-6, then posts the corrected recheck without an adjustment reference', async () => {
    const itemId = 'RQ-OVERLAP-1'
    mount()
    const kindButton = await waitFor(() => {
      const found = screen.getAllByTestId(TESTIDS.t7.kind)
        .find((button) => button.getAttribute('data-row-key') === 'cross_contract_overlap')
      if (!found) throw new Error('cross_contract_overlap rail button has not loaded')
      return found as HTMLButtonElement
    })
    fireEvent.click(kindButton)
    await waitFor(() => expect(mainListRows()).toHaveLength(1))
    fireEvent.click(rowAt(0))

    const callout = await screen.findByTestId(TESTIDS.t7.overlapRepair)
    // PD-673 R8: the repair routes are named in end-user Arabic — the hours «from → to»
    // wording is gone with T-8's hours form, so the callout names the two SCREENS instead.
    expect(callout.textContent).toContain('شبكة الدوام')
    expect(callout.textContent).not.toContain('من-إلى')
    expect(screen.getByTestId(TESTIDS.t7.overlapRepairT1).getAttribute('href')).toBe('/attendance/monthly-grid')
    expect(screen.getByTestId(TESTIDS.t7.overlapRepairT6).getAttribute('href')).toBe('/attendance/punch-inspector')
    const recheck = await screen.findByRole('button', { name: 'تحقق من التصحيح' })
    fireEvent.click(recheck)

    await waitFor(() => expect(postedBodies.some((post) => post.id === itemId && post.action === 'resolve')).toBe(true))
    expect(postedBodies.find((post) => post.id === itemId && post.action === 'resolve')?.body).toEqual({
      resolution_kind: 'corrected',
      resolution_ref: null,
    })
    expect(screen.queryByTestId(TESTIDS.t7.confirmResolution)).toBeNull()
  })
})

describe('phase-3 attribution resolutions repair attendance from a named contract', () => {
  it('shows candidate names and sends the selected id only in the repair request', async () => {
    const itemId = 'RQ-ATTRIBUTION-AMBIGUOUS-1'
    const firstContractId = 'RAW-CONTRACT-CANDIDATE-A'
    const secondContractId = 'RAW-CONTRACT-CANDIDATE-B'
    rows.push(queueRow({
      id: itemId,
      kind: 'attribution_ambiguous',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { person_id: 'PERSON-ATTR-1', entry_date: '2026-08-19' },
      evidence: {
        person_id: 'PERSON-ATTR-1',
        entry_date: '2026-08-19',
        candidate_contracts: [
          { contract_id: firstContractId, site_id: 'SITE-A', department: 'قسم التعبئة' },
          { contract_id: secondContractId, site_id: 'SITE-B', department: 'قسم الشافطة' },
        ],
      },
    }))
    detailOverrides.set(itemId, {
      contract_candidates: [
        { employment_contract_id: firstContractId, label_ar: 'عامل إنتاج — قسم التعبئة — منجم الفوسفات — من 01/01/2026' },
        { employment_contract_id: secondContractId, label_ar: 'مشغّل معدّات — قسم الشافطة — منجم الفوسفات — من 01/07/2026' },
      ],
    })
    mount(`/attendance/queues?item=${itemId}`)

    const candidateSelect = await screen.findByTestId(TESTIDS.t7.contractCandidate) as HTMLSelectElement
    expect(screen.getByText('إسناد العقد ينشئ الحضور')).toBeTruthy()
    expect(candidateSelect.textContent).toContain('عامل إنتاج — قسم التعبئة — منجم الفوسفات — من 01/01/2026')
    expect(candidateSelect.textContent).toContain('مشغّل معدّات — قسم الشافطة — منجم الفوسفات — من 01/07/2026')
    expect(document.body.textContent).not.toContain(firstContractId)
    expect(document.body.textContent).not.toContain(secondContractId)

    fireEvent.change(candidateSelect, { target: { value: '0' } })
    fireEvent.click(screen.getByTestId(TESTIDS.t7.assignedContractConfirm))

    await waitFor(() => expect(postedBodies.some((entry) => entry.id === itemId)).toBe(true))
    const request = postedBodies.find((entry) => entry.id === itemId)?.body
    expect(request).toEqual({
      resolution_kind: 'assigned_contract',
      resolution_ref: { employment_contract_id: firstContractId },
    })
  })

  it('explains when every attribution contract candidate is closed or amended', async () => {
    const itemId = 'RQ-ATTRIBUTION-EMPTY-CANDIDATES'
    const closedContractId = 'RAW-CONTRACT-CLOSED-CANDIDATE'
    rows.push(queueRow({
      id: itemId,
      kind: 'attribution_ambiguous',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      import_batch_id: 'BATCH-ATTRIBUTION-EMPTY',
      subject_ref: { person_id: 'PERSON-ATTR-EMPTY', entry_date: '2026-08-19' },
      evidence: { candidate_contract_ids: [closedContractId] },
    }))
    detailOverrides.set(itemId, { contract_candidates: [] })
    mount(`/attendance/queues?item=${itemId}`)

    expect(await screen.findByText(/لا يوجد عقد مرشّح سارٍ في تاريخ البصمة/)).toBeTruthy()
    expect((screen.getByRole('link', { name: 'E-3' }) as HTMLAnchorElement).getAttribute('href')).toBe('/employee/contracts')
    expect((screen.getByTestId(TESTIDS.t7.importBatchLink) as HTMLAnchorElement).getAttribute('href'))
      .toBe('/attendance/import?batch=BATCH-ATTRIBUTION-EMPTY')
    expect(document.body.textContent).not.toContain(closedContractId)
    expect((screen.getByTestId(TESTIDS.t7.contractCandidate) as HTMLSelectElement).disabled).toBe(true)
  })

  it('verifies attendance-day correction without asking for an adjustment id', async () => {
    const itemId = 'RQ-OVER-20H-CORRECTION'
    const attendanceRecordId = 'RAW-ATTENDANCE-RECORD-TO-CORRECT'
    rows.push(queueRow({
      id: itemId,
      kind: 'over_20h_span',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { attendance_record_id: attendanceRecordId },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    expect(await screen.findByText('صحّح حضور اليوم من فاحص البصمات')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'تحقق من التصحيح' }))
    await waitFor(() => expect(postedBodies.some((entry) => entry.id === itemId)).toBe(true))
    expect(postedBodies.find((entry) => entry.id === itemId)?.body).toEqual({
      resolution_kind: 'corrected',
      resolution_ref: null,
    })
    expect(document.body.textContent).not.toContain(attendanceRecordId)
    expect(screen.queryByTestId(TESTIDS.t7.resolutionRef)).toBeNull()
  })

  it('does not offer attendance correction for a punch-only geographic finding with person/day evidence', async () => {
    const itemId = 'RQ-GEO-PUNCH-ONLY-CORRECTION'
    rows.push(queueRow({
      id: itemId,
      kind: 'geographic_implausibility',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { punch_event_id: 'PUNCH-GEO-ONLY' },
      evidence: { person_id: 'PERSON-GEO-ONLY', entry_date: '2026-08-19' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    await screen.findByText('الإجراءات')
    expect(screen.queryByRole('button', { name: 'تحقق من التصحيح' })).toBeNull()
    expect(screen.queryByText('صحّح حضور اليوم من فاحص البصمات')).toBeNull()
  })

  it('offers acknowledgement only for advance recovery, which is fixed at its source', async () => {
    const itemId = 'RQ-ADVANCE-RECOVERY-ACK'
    rows.push(queueRow({
      id: itemId,
      kind: 'advance_recovery',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      person_id: 'PERSON-ADVANCE-RECOVERY',
      subject_ref: { person_id: 'PERSON-ADVANCE-RECOVERY', period: '2026-08' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    await screen.findByText('الإجراءات')
    expect(screen.queryByRole('button', { name: 'تحقق من التصحيح' })).toBeNull()
    expect(screen.queryByText('صحّح حضور اليوم من فاحص البصمات')).toBeNull()
    expect(screen.getByRole('button', { name: 'حل' })).toBeTruthy()
  })

  it('routes pairing to T-6 and suppresses a bare paired resolution button', async () => {
    mount('/attendance/queues?item=RQ-ORPHAN-1')

    const route = await screen.findByTestId(TESTIDS.t7.repairRoute) as HTMLAnchorElement
    expect(route.getAttribute('href')).toBe('/attendance/punch-inspector')
    expect(screen.queryByRole('button', { name: /اقتران/ })).toBeNull()
    expect(postedBodies).toHaveLength(0)
  })

  it('routes badge mapping to E-4 and suppresses a bare mapped_identifier resolution button', async () => {
    const itemId = 'RQ-UNKNOWN-BADGE-1'
    rows.push(queueRow({
      id: itemId,
      kind: 'unknown_badge',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { raw_badge: '88401', device_serial: 'W2-DEVICE', period: '2026-08' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    const route = await screen.findByTestId(TESTIDS.t7.identifierMappingLink) as HTMLAnchorElement
    expect(route.getAttribute('href')).toBe('/employee/id-mapping')
    expect(screen.queryByRole('button', { name: /مربوطة بمعرّف/ })).toBeNull()
    expect(postedBodies).toHaveLength(0)
  })

  it('routes ambiguous badge mapping through E-4 and then the batch replay screen', async () => {
    const itemId = 'RQ-AMBIGUOUS-BADGE-1'
    rows.push(queueRow({
      id: itemId,
      kind: 'ambiguous_badge',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { raw_badge: '88402', device_serial: 'W2-DEVICE', period: '2026-08' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    expect((await screen.findByTestId(TESTIDS.t7.repairRoute)).getAttribute('href')).toBe('/employee/id-mapping')
    expect((await screen.findByTestId(TESTIDS.t7.importBatchLink)).getAttribute('href')).toBe('/attendance/import')
    expect(postedBodies).toHaveLength(0)
  })

  it('routes overtime authorisation to A-17 and suppresses a bare attached resolution button', async () => {
    const itemId = 'RQ-UNAUTHORISED-OT-1'
    rows.push(queueRow({
      id: itemId,
      kind: 'unauthorised_overtime',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { employment_contract_id: 'CONTRACT-OT-1', entry_date: '2026-08-19' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    const route = await screen.findByTestId(TESTIDS.t7.repairRoute) as HTMLAnchorElement
    expect(route.getAttribute('href')).toBe('/admin/ot-authorisations')
    expect(screen.queryByRole('button', { name: /مرفق بها تفويض/ })).toBeNull()
    expect(postedBodies).toHaveLength(0)
  })

  it('checks period tax brackets directly instead of asking for an attendance-adjustment id', async () => {
    const itemId = 'RQ-TAX-BRACKETS-MISSING-1'
    rows.push(queueRow({
      id: itemId,
      kind: 'tax_brackets_missing',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { legal_entity_id: 'LE-TAX-1', period: '2026-08' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    expect(await screen.findByText('أضف شرائح الضريبة ثم تحقّق')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'تحقق من شرائح الضريبة' }))
    await waitFor(() => expect(postedBodies.some((entry) => entry.id === itemId)).toBe(true))
    expect(postedBodies.find((entry) => entry.id === itemId)?.body).toEqual({
      resolution_kind: 'corrected',
      resolution_ref: null,
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// PD-673 R8 / study §15.3 — the segment conflict, and the «corrected» route
// ═══════════════════════════════════════════════════════════════════════════

/** A conflict row exactly as WS-A's arrival path writes it: critical, close-blocking, and
 *  about a HELD `punch_pair` (`segment-arrival.ts:388-400`, enums.ts:353). */
function segmentConflictRow(overrides: Partial<ReviewQueueItemRow> & { id: string }): ReviewQueueItemRow {
  return queueRow({
    kind: 'segment_conflict',
    severity: 'critical',
    blocks_close: true,
    overdue: false,
    due_at: '2099-01-01T06:10:00+02:00',
    person_id: 'PERSON-SEGMENT-CONFLICT',
    person_name_ar: 'سعاد المنصوري',
    subject_ref: {
      punch_pair_id: 'PAIR-HELD-1',
      person_id: 'PERSON-SEGMENT-CONFLICT',
      entry_date: '2026-08-19',
    },
    evidence: {
      punch_pair_id: 'PAIR-HELD-1',
      person_id: 'PERSON-SEGMENT-CONFLICT',
      entry_date: '2026-08-19',
      attendance_record_id: 'ATR-SEGMENT-CONFLICT',
    },
    ...overrides,
  })
}

describe('a segment conflict is T-6\'s to settle, not a button here (PD-673 R8)', () => {
  it('names the conflict in end-user Arabic and links the conflict panel on T-6', async () => {
    const itemId = 'RQ-SEGMENT-CONFLICT-1'
    rows.push(segmentConflictRow({ id: itemId }))
    mount(`/attendance/queues?item=${itemId}`)

    const callout = await screen.findByTestId(TESTIDS.t7.segmentConflict)
    // The label is the contracts' own («تعارض بين الحضور المعتمد وبصمة الجهاز»,
    // enums.ts:353) — the same words T-6's panel shows, so the two screens cannot disagree.
    expect(callout.textContent).toContain('تعارض بين الحضور المعتمد وبصمة الجهاز')
    const railButton = screen.getAllByTestId(TESTIDS.t7.kind)
      .find((button) => button.getAttribute('data-row-key') === 'segment_conflict')
    expect(railButton?.textContent, 'the rail entry carries the same Arabic label').toContain('تعارض بين الحضور المعتمد وبصمة الجهاز')
    const route = screen.getByTestId(TESTIDS.t7.segmentConflictT6) as HTMLAnchorElement
    expect(route.getAttribute('href')).toBe('/attendance/punch-inspector')
    expect(postedBodies).toHaveLength(0)
  })

  it('offers none of the three conflict acts, because each would demand an internal pair id', async () => {
    const itemId = 'RQ-SEGMENT-CONFLICT-NO-REF'
    rows.push(segmentConflictRow({ id: itemId }))
    mount(`/attendance/queues?item=${itemId}`)

    await screen.findByTestId(TESTIDS.t7.segmentConflict)
    // `admissible_resolutions` IS `['adopt_device','keep_approved','edited']`
    // (enums.ts:550) — the detail advertises all three, and this screen must still post none:
    // each names a `punch_pair_id` (queue.ts:526-532), so a button here means an id input.
    expect(
      screen.queryByRole('button', { name: 'اعتماد بصمة الجهاز' }),
      'the conflict panel on T-6 owns «اعتماد بصمة الجهاز» — a button here asks for a pair id',
    ).toBeNull()
    expect(screen.queryByRole('button', { name: 'الإبقاء على الحضور المعتمد' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'تعديل المقطع' })).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t7.resolutionRef)).toBeNull()
    expect(postedBodies).toHaveLength(0)
  })

  it('hides the T-6 link from a caller who cannot open the punch inspector', async () => {
    meResponse = {
      user: { id: 'USER-QUEUE-ONLY', login: 'q@tajwal.jo', display_name: 'مراجع الطابور' },
      realm: 'staff',
      roles: ['auditor'],
      // T-7's own permission only: T-6 is `attendance.punch.manage` (`screens.ts:132`).
      permissions: ['attendance.queue.manage'],
      scopes: [],
      field_visibility: {},
    }
    const itemId = 'RQ-SEGMENT-CONFLICT-NO-PERM'
    rows.push(segmentConflictRow({ id: itemId }))
    mount(`/attendance/queues?item=${itemId}`)

    // The callout still explains the conflict — the ITEM is the reader's job either way —
    // but it offers no link into a screen this caller would be gated out of.
    expect(await screen.findByTestId(TESTIDS.t7.segmentConflict)).toBeTruthy()
    expect(screen.queryByTestId(TESTIDS.t7.segmentConflictT6)).toBeNull()
  })

  it('routes the «corrected» verification to the segment editor, never to the hours screen', async () => {
    const itemId = 'RQ-OVER-20H-SEGMENT-ROUTE'
    rows.push(queueRow({
      id: itemId,
      kind: 'over_20h_span',
      overdue: false,
      due_at: '2099-01-01T06:10:00+02:00',
      subject_ref: { attendance_record_id: 'ATR-OVER-20H-SEGMENT' },
    }))
    mount(`/attendance/queues?item=${itemId}`)

    const correction = await screen.findByTestId(TESTIDS.t7.segmentCorrectionT6) as HTMLAnchorElement
    expect(correction.getAttribute('href'), 'a segment-shaped correction is a segment change (R8)').toBe('/attendance/punch-inspector')
    // The hours screen is NOT where this is settled: T-8 is adjustments (raise / cut), and a
    // `corrected` resolution for these kinds asks for no adjustment row at all.
    expect(document.body.textContent).not.toContain('/attendance/adjustments')
    expect(screen.queryByText('شاشة إدخال التعديلات والتجاوزات')).toBeNull()
  })
})
