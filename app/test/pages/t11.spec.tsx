import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_STALENESS_WINDOW_DAYS,
  type ReviewQueueItemRow,
  type ReviewQueueListResponse,
  type SyncOutboxReceiptRow,
  type SyncStatusResponse,
} from '@tajwal/contracts'
import T11SyncStatus from '../../src/pages/attendance/T11SyncStatus'
import { setDeviceSite } from '../../src/pwa/device'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { fmtDateTime } from '../../src/lib/format'

/**
 * T-11 «حالة المزامنة والبيانات المرجعية» (`docs/screens.md:109`) — the SCREEN, not the
 * mechanism (`T11SyncStatus.tsx`, 248 lines, verified, LANDED PROTOTYPE). OWNER: **P3-T19**
 * (`tasks.md:99` — "PWA: T-10, T-11"; wave 2 of `tasks.md`'s IMPLEMENTATION plan, a
 * different numbering from this task's own P3-T03b "wave 11" of the SPEC-WRITING plan in
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1349-1357`, where this exact file is
 * listed). `tasks.md:99`'s own "tests to make green" column names only the two `pwa/*`
 * specs and `offline-week.spec.ts` — it predates T03a's per-screen assignment and does not
 * list this file; recorded as a minor staleness in the report, not fixed here.
 *
 * ## Why every failure below is red for the SANCTIONED reason
 *
 * `T11SyncStatus.tsx` calls `fetch` NOWHERE (`grep -n "fetch(" T11SyncStatus.tsx` finds
 * nothing). Every number on the page is one of: a module-level seed constant
 * (`REF_DATASETS_SEED`, `OUTBOX_SEED`, `SYNC_HISTORY`, `:28-51`), `buildConflicts()`'s
 * deterministic PRNG (`:60-74`), or `useState` that only ever moves on a click inside the
 * SAME browser session (`isOnline`, `lastSync`, `syncState`, `:77-83`). That is CONVENTIONS
 * §6's fallback working exactly as designed, and it is why every assertion below — written
 * against the FUTURE response `GET /api/sync/status` will answer — fails today for that one
 * reason and turns green, untouched, the day P3-T19 wires it. None of it is invented: every
 * shape below is `packages/contracts/src/attendance/sync.ts`'s own, and three of its doc
 * comments name THIS SCREEN, THIS FILE'S SUBJECT, explicitly (quoted below).
 *
 * ## Where the real numbers come from, and why (R-24 — the contract wins, PD-159)
 *
 * `docs/phases/phase-3-attendance/spec.md:471` (§5): *"T-11 shows outbox depth, reference
 * age vs window, last sync, conflicts (`useQueue({kind: 'sync_conflict'})`), one-tap
 * refresh."* Four numbers, three different sources:
 *
 *   **Outbox depth** is LOCAL BY DEFINITION (`sync.ts:665`'s own doc on `SyncStatusResponse`:
 *   *"outbox depth and the progress bar are local by definition"*) — it lives in the Dexie
 *   `outbox` store P3-T19 owns (`app/src/pwa/*`), never on any HTTP response. This file does
 *   not mock a Dexie store (out of scope — see the boundary below); where it touches outbox
 *   depth at all, it drives the PROTOTYPE'S OWN already-shipped local state machine, not a
 *   fetch.
 *
 *   **Reference age vs its window, and last successful sync** come from `GET
 *   /api/sync/status?device_client_id=` (`sync.ts:646`; `/api` prefix per CONVENTIONS §4 —
 *   every survey lane's endpoint list omitted it, PD-159, `DECISIONS.md:367`).
 *   `SyncStatusResponse` (`sync.ts:672-709`) is the type whose OWN doc comment
 *   (`sync.ts:661-671`) says so in so many words: *"the status response: receipts, last
 *   sync, and every number on T-11 that is the server's to answer. Of the screen's five
 *   KPIs, outbox depth and the progress bar are local by definition, «تعارضات بانتظار
 *   المراجعة» and the staleness window are the server's, and `last_synced_at` is both."*
 *   `sync.ts:634-635` distinguishes this from the OUTBOX REPLAY's own `synced_at`
 *   (`POST /sync/outbox`'s response) — that stamps the instant of a replay just made in THIS
 *   session; a STATUS SCREEN that loads on mount, independent of any sync just triggered,
 *   reads `SyncStatusResponse.last_synced_at` (`sync.ts:687-690`) instead.
 *
 *   **`تعارضات بانتظار المراجعة` (conflicts awaiting review) — R-24 CORRECTED, see below.**
 *   spec.md:471's prose names `useQueue({kind: 'sync_conflict'})`, i.e.
 *   `GET /api/review-queue?kind=sync_conflict`'s `rows.length` /
 *   `total_row_count` (`ReviewQueueListResponse`, `queue.ts:703-721`). But `sync.ts` itself —
 *   the CONTRACT, which R-24 makes the authority over spec.md §4's prose (PD-159,
 *   `DECISIONS.md:367`) — gives the SAME KPI a dedicated field on the OTHER response this
 *   file already serves: `SyncStatusResponse.totals.open_conflicts` (`sync.ts:679-685`,
 *   its own doc: *"`sync_conflict` items from this device still `open` — «تعارضات بانتظار
 *   المراجعة». A count of UNRESOLVED QUEUE ITEMS and not of receipts"*), and `sync.ts:661-671`
 *   names it among "every number on T-11 that is the server's to answer" without
 *   qualification. This file asserts against `totals.open_conflicts`, not the queue list, and
 *   the zero-conflicts test below DELIBERATELY serves a NON-EMPTY queue alongside
 *   `open_conflicts: 0` so the two candidate sources can no longer agree by coincidence —
 *   only a screen that reads the field R-24 names, never `rows.length`, can pass it. (An
 *   earlier draft of this file had `buildStatus()` hardcode `open_conflicts: 2` for every
 *   scenario including the zero-conflicts one, which then served an EMPTY queue and expected
 *   "0" — two mocked responses disagreeing about the same number, fixed here by making
 *   `openConflicts` a per-test override.)
 *
 *   `GET /api/review-queue?kind=sync_conflict` is still served on every test below (`kinds:
 *   []` satisfies `readonly ReviewQueueKindRailEntry[]` exactly per `queue.ts:677`'s RUNTIME,
 *   not TYPE, expectation of all twenty rail entries) — a wiring lane plausibly still needs
 *   it to populate the actual conflict CARDS (`buildSyncConflictItem`'s shape backs a card,
 *   not a count), but no assertion below reads the KPI off it.
 *
 * ## THE HARDCODE, straight from the contract that names it (the brief's central claim)
 *
 * `T11SyncStatus.tsx:19`: `const STALE_WINDOW_DAYS = 7`. `sync.ts:71-77`'s own doc comment on
 * `DEFAULT_STALENESS_WINDOW_DAYS` says exactly why that is wrong: *"§7.2's default: seven
 * days before a cached slice is called stale. Configurable per the PRD, and T-11 TODAY
 * HARD-CODES IT as `const STALE_WINDOW_DAYS = 7` in the screen — which means the customer
 * changing it changes nothing until somebody redeploys the app. Every response below
 * carries the effective value so the tablet READS it rather than knows it."* Every test
 * below that touches staleness uses a `staleness_window_days` DIFFERENT from both 7 (the
 * hardcode) and 5 (`DEFAULT_STALENESS_WARNING_DAYS`, `sync.ts:85`) precisely so a number
 * appearing on screen can only be explained by the mocked response being read, never by
 * either constant already in the tree (the opaque-fixture-value technique `t09.spec.tsx`'s
 * header names and `a09.spec.tsx`'s ids also use).
 *
 * ## Degrade, never refuse (`spec.md:402`, `gate.md:143`) — and the trap in asserting it
 *
 * `gate.md:143` (§3 item 11): *"force the reference age past 7 days → suggestions grey out
 * WITH THEIR AGE, capture still works ... T-11 shows ZERO outbox depth and the conflict (if
 * any) in the queue."* Three separate claims, three separate tests below:
 *
 *   1. **The age is a NUMBER, not a colour** — asserted against `SyncStatusResponse
 *      .latest_reference_slice.age_days`, an exact integer the current component cannot
 *      produce (it computes `rosterAge` from `REF_DATASETS_SEED`'s hardcoded dates,
 *      `T11SyncStatus.tsx:113`).
 *   2. **The threshold is the CONFIGURED window** — proved by the one scenario that
 *      DISTINGUISHES "reads the server" from "always shows the same hardcoded verdict
 *      regardless of input": a slice the server calls FRESH (`age_days` under a wide
 *      configured window) while the component's OWN unconditional internal arithmetic
 *      (`rosterAge = 10 > STALE_WINDOW_DAYS = 7`, every mount, unconditionally) would call
 *      it stale regardless of what any fetch answers. Today the warning renders anyway
 *      (the callout does not read fetch at all); once wired it must not.
 *   3. **Capture still works** — `T11SyncStatus.tsx:158`'s own stale-callout body already
 *      says "الالتقاط لا يتوقف" (capture does not stop). This is ALREADY-SHIPPED text,
 *      unconditionally rendered whenever `stale` is true by ANY definition, so this file's
 *      own rule applies — *"assertions that PASS are fine and expected wherever the
 *      behaviour ALREADY ships"* — and the test below is a guard against regression, not a
 *      red assertion; it is marked as such rather than disguised as something it is not.
 *
 * ## Zero is a real value (INV-7's principle, arriving on the sync screen — `gate.md:143`)
 *
 *   **Conflicts**: `GET /api/sync/status` answering `totals.open_conflicts: 0` (see R-24
 *   above) must render literally `"0"` on «تعارضات بانتظار المراجعة», not the seed's `4` (all
 *   four of `buildConflicts()`'s items start with `resolution: null`, `T11SyncStatus.tsx:60-
 *   74`, `:115`), not the queue's `rows.length`, and not a hidden panel.
 *
 *   **Outbox depth**: this one is NOT server data (see above) — proved instead against the
 *   PROTOTYPE'S OWN already-shipped local sync-completion flow (`T11SyncStatus.tsx:85-96`:
 *   toggling online, clicking «مزامنة الآن», and letting the five 220 ms progress ticks run
 *   to completion sets `outbox` to `[]`). This is a PASS today — `Num`'s `fmtInt(0)` already
 *   renders `"0"` (`app/src/lib/format.ts:31`), never blank — and is guarded here against
 *   regression, exactly like item 3 above.
 *
 * ## The one behavioural bug the contract itself flags on this exact screen
 *
 * `sync.ts:567-572` (inside `syncOutboxSchema`'s doc, "THE CONFLICT RULE, in full", `:543-572`): *"LAST-WRITER-
 * WINS IS PROHIBITED ON MONEY-BEARING DATA ... T-11's TWO LOCAL BUTTONS («اعتماد المحلي» /
 * «اعتماد الخادم») MUTATE LOCAL STATE ONLY and are a UI-LEVEL LAST-WRITER-WINS contradicting
 * the rule the same screen quotes; wiring T-11 means rendering the pair read-only and
 * routing the decision to `POST /review-queue/{id}/resolve`."* `T11SyncStatus.tsx:109-111`'s
 * `resolve()` is exactly that: a bare `setConflicts` with no network call at all
 * (`T11SyncStatus.tsx:222-223,231-232`). One test below clicks «اعتماد المحلي» and asserts a
 * `POST /api/review-queue/{id}/resolve` was sent — it does NOT assert the resolution is
 * correct, admissible, or that the server accepts it (that is
 * `api/test/gates/p3/sync-conflict-never-lww.spec.ts`'s and `queue-actions.spec.ts`'s
 * territory), only that the screen stops being the last-writer-wins the contract names.
 *
 * ## What this file does NOT assert — stated boundaries
 *
 *   **No Dexie, no service worker, no `navigator.onLine`.** `app/src/pwa/*` does not exist
 *   yet — it, the outbox and cache IndexedDB stores, and the replay loop are P3-T19's own,
 *   not-yet-written files (`tasks.md:99`: `T10OfflineCapture.tsx`, `T11SyncStatus.tsx`,
 *   `app/src/pwa/*`, tested by `app/test/pwa/outbox-survives-restart.spec.ts` and
 *   `degrade-not-refuse.spec.ts`, which likewise do not exist yet — verified, `app/test/`
 *   today holds only `api-client.spec.ts`, `auth-boundary.spec.tsx`,
 *   `r07-has-no-mutations.spec.ts`, `render.test.tsx` and `pages/`). This file owns the
 *   SCREEN that will report on that mechanism, never the mechanism itself.
 *
 *   **No re-proof of the server's conflict rule.** `sync-conflict-never-lww.spec.ts`
 *   (landed wave 7) already proves a central edit since a slice's `generated_at` queues a
 *   `sync_conflict` and applies nothing; this file never seeds that scenario server-side.
 *
 *   **No exact request shape.** `device_client_id` is the tablet's own local PWA-install id
 *   (`sync.ts:59-65`), generated and stored beside the outbox — out of this file's scope by
 *   the same boundary as Dexie above. No test below asserts on a query string's contents,
 *   only on the path.
 *
 *   **No commitment to "one-tap refresh"'s mechanism** (`spec.md:402`). No document names
 *   which request it fires (`GET /sync/reference-data` again, most plausibly, but nothing
 *   says so) — naming one here would be inventing a shape a wiring lane must then guess at
 *   (PD-145's own rule), so this file does not open the refresh affordance at all.
 *
 *   **R-9, R-25 and R-26** (the handoff's other three wave-11 rulings,
 *   `2026-09-04-p3-t03a-shared-surface.md:1349`) do not bind this file. R-9 is `manual` vs
 *   `manual_pair` on `t06`'s repair flow; R-26 is `t07`'s kind-rail count; R-25's
 *   `GET /api/daily-sheets*` routes are P3-T13's (`spec.md:453`, PD-145) — none of the three
 *   names T-11 or `sync.ts`.
 *
 * ## msw / the fetch stub (PD-164, `DECISIONS.md:372`; T03a handoff §A.6)
 *
 * `msw` is in no `package.json`. `fetch` is stubbed with `vi.stubGlobal`, matching
 * `a09.spec.tsx`, `a12.spec.tsx` and `t09.spec.tsx` (`app/test/` has no support directory —
 * verified). `T11SyncStatus.tsx` is imported directly; `app/src/api/attendance.ts` and
 * `sync.ts` (the future hooks module, `spec.md:461`) do not exist and are never imported —
 * doing so would break `pnpm typecheck` (T03a handoff §A.6, §B.4).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T11 = screenDef('T-11')

// ── the fetch stub (PD-164 / T03a handoff §A.6 — no msw, matching a09/a12/t07/t09) ─────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string }> = []
let fetchMock: ReturnType<typeof vi.fn>

/** Later registrations win — one test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

beforeEach(async () => {
  routes = []
  calls = []
  await setDeviceSite('SITE-T11-TEST')
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match) : route.reply
      // A response FACTORY, not a shared Response object — a body stream can be consumed
      // once (`app/test/api-client.spec.ts`), matching a09/t09's own fetch mocks.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this file answers that request — surfaced as an envelope in the failure
    // rather than thrown, exactly as a09.spec.tsx's / t09.spec.tsx's fallback does.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t11.spec.tsx has no route for ${method} ${url}`,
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

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T11.path]}>
        <T11SyncStatus screen={T11} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── request patterns this screen's future wiring is expected to hit ────────────────────────

const STATUS_PATTERN = /^\/api\/sync\/status(?:\?.*)?$/
const QUEUE_PATTERN = /^\/api\/review-queue(?:\?.*)?$/
const RESOLVE_PATTERN = /^\/api\/review-queue\/[^/?]+\/resolve$/

/**
 * `GET /api/sync/status` — every field `sync.ts:672-709` declares. Callers override just the
 * numbers a scenario cares about; everything else is a plausible, opaque default so the type
 * stays satisfied without every test re-typing the whole shape.
 */
function buildStatus(overrides: {
  ageDays: number
  stalenessWindowDays: number
  warningAtDays?: number
  lastSyncedAt: string | null
  /**
   * `totals.open_conflicts` (`sync.ts:679-685`) — R-24's answer for «تعارضات بانتظار
   * المراجعة» (see the header). Defaults to 2 so every test that does not care about this
   * number still sees a plausible, nonzero value; the zero-conflicts test overrides it to 0
   * — and, on purpose, serves a NON-EMPTY `GET /api/review-queue` response in the same
   * scenario, so the two sources can disagree and only the field this ruling names can
   * explain a rendered "0".
   */
  openConflicts?: number
}): SyncStatusResponse {
  return {
    device_client_id: 'PWA-TEST-DEVICE-01', // opaque — never asserted, see the boundary above
    rows: [],
    total_row_count: 0,
    totals: {
      applied: 6,
      duplicate: 0,
      conflict_queued: 2,
      rejected: 0,
      open_conflicts: overrides.openConflicts ?? 2,
    },
    last_synced_at: overrides.lastSyncedAt,
    server_time: '2026-08-30T12:05:00Z',
    latest_reference_slice: {
      reference_slice_id: 'SLICE-TEST-1',
      generated_at: '2026-08-01T07:00:00Z',
      roster_version_hash: 'HASH-TEST-1',
      covers_from: '2026-08-01',
      covers_to: '2026-08-07',
      age: { seconds: overrides.ageDays * 86_400 },
      age_days: overrides.ageDays,
      stale: overrides.ageDays > overrides.stalenessWindowDays,
    },
    staleness_window_days: overrides.stalenessWindowDays,
    warning_at_days: overrides.warningAtDays ?? Math.max(1, overrides.stalenessWindowDays - 3),
  }
}

function serveStatus(status: SyncStatusResponse) {
  serve('GET', STATUS_PATTERN, { body: status })
}

/**
 * One `sync_conflict` item, every field of `ReviewQueueItemRow` (`queue.ts:279-372`) filled.
 * `subject_ref`'s shape is fixed by kind (`SUBJECT_REF_KEYS.sync_conflict`, `queue.ts:197`:
 * `['idempotency_key']`); `evidence` is deliberately open (`QueueEvidence`, `queue.ts:231-241`:
 * *"BOTH versions for `sync_conflict`"*) so a plain object of local/server values satisfies
 * it without inventing a shape no document names.
 */
function buildSyncConflictItem(n: number): ReviewQueueItemRow {
  return {
    id: `RQI-TEST-SYNC-CONFLICT-${n}`,
    legal_entity_id: 'TAJWAL',
    kind: 'sync_conflict',
    severity: 'high',
    subject_ref: { idempotency_key: `IDEMP-TEST-${n}` },
    subject_key: `subject-key-test-${n}`,
    evidence: {
      offline: { value: 9, captured_at: '2026-08-25T18:40:00+03:00', actor: 'المشرف الميداني' },
      server: { value: 11, updated_at: '2026-08-26T10:00:00+03:00', actor: 'مهندس القسم' },
    },
    candidates: null,
    site_id: null,
    site_name_ar: null,
    department_id: null,
    department_name_ar: null,
    person_id: null,
    person_name_ar: null,
    job_no: null,
    import_batch_id: null,
    detected_at: '2026-08-26T10:00:05+03:00',
    aged_since: '2026-08-26T10:00:05+03:00',
    due_at: null,
    age: { seconds: 3_600 },
    overdue: false,
    escalates_to_role_id: null,
    escalates_to_role_name_ar: null,
    escalated_at: null,
    blocks_close: false,
    queue_sla_rule_id: null,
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
    created_at: '2026-08-26T10:00:05+03:00',
    updated_at: '2026-08-26T10:00:05+03:00',
  }
}

/**
 * `GET /api/review-queue?kind=sync_conflict` — `total_row_count` is always `rows.length`
 * (never a bare count divorced from the rows). Every test below serves this alongside
 * `buildStatus()`'s response; per R-24 (see the header) the KPI reads
 * `SyncStatusResponse.totals.open_conflicts`, never this response's `rows`/`total_row_count`
 * — the zero-conflicts test deliberately serves a NON-EMPTY list here (`TWO_CONFLICTS`)
 * together with `openConflicts: 0` on the status response, so the two sources disagree on
 * purpose. `kinds: []` is fine — see the header for why.
 */
function serveConflicts(rows: readonly ReviewQueueItemRow[]) {
  const body: ReviewQueueListResponse = {
    rows,
    total_row_count: rows.length,
    totals: { open: rows.length, overdue: 0, deferred: 0, escalated: 0, blocks_close: 0, unassigned: rows.length },
    kinds: [],
  }
  serve('GET', QUEUE_PATTERN, { body })
}

/** The default two-item conflict list used by every test that does not care about the
 *  conflicts payload's exact content, only that some plausible response exists. */
const TWO_CONFLICTS = [buildSyncConflictItem(1), buildSyncConflictItem(2)] as const

const REJECTED_RECEIPT: SyncOutboxReceiptRow = {
  idempotency_key: 'IDEMP-REJECTED-1',
  device_client_id: 'PWA-TEST-DEVICE-01',
  command_kind: 'manual_entry',
  received_at: '2026-08-30T11:00:00Z',
  applied_at: null,
  result: 'rejected',
  conflict_queue_item_id: null,
  attendance_record_id: null,
  daily_sheet_id: null,
  captured_at: '2026-08-30T10:59:00Z',
  reference_slice_id: 'SLICE-TEST-1',
  rejection_reason: 'ReasonRequired: اختر رمز سبب إدخال الدوام',
}

function serveResolve() {
  serve('POST', RESOLVE_PATTERN, (match) => ({
    body: { item: { id: match[0].split('/')[3] }, audit_event_id: 'AUDIT-TEST-1' },
  }))
}

/**
 * A distinctive instant, at NOON UTC so its LOCAL calendar date (`fmtDateTime` reads
 * `Date#getHours()`/`getDate()` in the RUNNER's zone, `lib/format.ts:34-46`) cannot drift
 * onto any date the prototype's own hardcoded seed constants use — every one of those tops
 * out at `2026-08-26` (`TODAY_TS`, `T11SyncStatus.tsx:17`) — for any zone from UTC-12 to
 * UTC+14, mirroring `t09.spec.tsx`'s own noon-UTC technique for the identical reason.
 */
const LAST_SYNCED_AT = '2026-08-30T12:00:00Z'

// ── the KPI grid — scoped so identically-worded labels elsewhere never collide ──────────────

/**
 * The four-tile KPI row (`T11SyncStatus.tsx:162`, `class="grid grid-cols-2 sm:grid-cols-4 …"`).
 *
 * CORRECTED: an earlier draft claimed `grid-cols-2` alone was unique to this row. It is not —
 * a critic found it on THREE elements: this row (`:162`), the reference-freshness card's own
 * inner grid (`:171`) and each conflict card's local/server split (`:221`, `grid grid-cols-2
 * divide-x …`). `document.querySelector` would silently pick whichever comes FIRST in
 * document order, which is this row only because nothing above it in the tree also carries
 * the token today — a wiring lane that moves the conflicts panel above the KPI row would
 * repoint every KPI assertion with no failure at the locator itself. `sm:grid-cols-4` IS
 * unique to `:162` (the other two `grid-cols-2` elements never widen past two columns), so
 * this anchors on that token instead. Scoping every KPI lookup to the row is what keeps
 * «تعارضات بانتظار المراجعة» (the KPI label, `:166`) from colliding with the identically-worded
 * `<Card title>` two sections below it (`:207`).
 */
function kpiGrid(): HTMLElement {
  const grid = Array.from(document.querySelectorAll('div')).find(
    (el) => el.classList.contains('grid') && el.classList.contains('sm:grid-cols-4'),
  )
  if (!grid) throw new Error('the four-KPI row (T11SyncStatus.tsx:162) is not on the page')
  return grid
}

/** `ui/Card.tsx`'s `KpiCard`: `<div class="min-w-0">` wraps label / value / optional context
 *  as its three children, in that order (verified against `Card.tsx:70-79`). */
function kpiGroup(label: string): HTMLElement {
  const labelEl = Array.from(kpiGrid().querySelectorAll('div')).find((el) => el.textContent === label)
  const group = labelEl?.parentElement
  if (!group) throw new Error(`no KpiCard labelled "${label}" found in the KPI row`)
  return group
}

function kpiValueText(label: string): string {
  return kpiGroup(label).children[1]?.textContent ?? ''
}

function kpiContextText(label: string): string {
  return kpiGroup(label).children[2]?.textContent ?? ''
}

/** The amber staleness `Callout` (`T11SyncStatus.tsx:156-160`) — located by its title's
 *  STATIC prefix, since the dynamic `rosterAge` suffix must not be hardcoded into the query
 *  (`Callout`'s own shape: title span, then a sibling body div — `ui/Card.tsx:101-109`). */
function staleCallout(): HTMLElement | null {
  const title = screen.queryByText(/شريحة الروستر المخزّنة قديمة/)
  return (title?.parentElement?.parentElement as HTMLElement | null) ?? null
}

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 1. the fetch itself
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('T-11 asks the server for its own status, never only packages/seed-data (CONVENTIONS §6)', () => {
  it('sends GET /api/sync/status — T11SyncStatus.tsx calls fetch nowhere today', async () => {
    serveStatus(buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    await waitFor(() => {
      if (callsTo('GET', STATUS_PATTERN).length === 0) {
        throw new Error(
          'T-11 never asked GET /api/sync/status (sync.ts:646,661-671) — T11SyncStatus.tsx ' +
            'still computes rosterAge/lastSync/openConflicts from module-level seed constants ' +
            'and local useState that only moves on a click in this same session (T11SyncStatus.tsx:17-19,60-83)',
        )
      }
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 2. the age is a number the server computed, and its threshold is the CONFIGURED window
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('the reference-slice age and its window come from GET /api/sync/status, not the seed\'s clock arithmetic', () => {
  it('renders the server\'s age_days on «عمر شريحة الروستر», not the seed-derived 10', async () => {
    serveStatus(buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    await waitFor(() => {
      expect(
        kpiValueText('عمر شريحة الروستر'),
        'the KPI shows the seed-derived rosterAge (daysBetween(TODAY_TS, REF_DATASETS_SEED' +
          '.employees.syncedAt), T11SyncStatus.tsx:17,29,113 = 10), not the server\'s 23',
      ).toContain('23')
    })
  })

  it('renders the server\'s staleness_window_days on the context line, not the hardcoded 7 (sync.ts:71-77)', async () => {
    // Canary: the exact number sync.ts:71-77's comment names as T11SyncStatus.tsx:19's own
    // hardcode. If this constant ever moves off 7, this line fails first and loudly, rather
    // than the assertion below silently comparing against a number this file no longer means.
    expect(DEFAULT_STALENESS_WINDOW_DAYS, 'sync.ts:77 moved off 7').toBe(7)

    serveStatus(buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    await waitFor(() => {
      expect(
        kpiContextText('عمر شريحة الروستر'),
        'the context line still reads T11SyncStatus.tsx:19\'s hardcoded STALE_WINDOW_DAYS ' +
          '(7), never the server\'s configured staleness_window_days (9) — the whole point ' +
          'of sync.ts:71-77 is that the customer changing this setting must change what the ' +
          'tablet shows without a redeploy',
      ).toContain('9')
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 3. degrade, never refuse (spec.md:402, gate.md:143)
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('degrade, never refuse — the staleness verdict is the configured window\'s, not a fixed 7 (spec.md:402)', () => {
  it('shows no staleness warning when the server calls the slice fresh, even though the seed\'s own clock arithmetic always calls it stale', async () => {
    // age_days=2 against a 30-day window is FRESH by any reasonable rule. The prototype's
    // OWN unconditional local arithmetic (rosterAge=10 > STALE_WINDOW_DAYS=7,
    // T11SyncStatus.tsx:113-114, computed the same on every mount regardless of any fetch)
    // would still call this stale — which is exactly the behaviour this test is red against.
    serveStatus(buildStatus({ ageDays: 2, stalenessWindowDays: 30, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    await waitFor(() => {
      expect(
        staleCallout(),
        'the amber staleness callout is showing even though the server reports a fresh ' +
          'slice (age_days=2, staleness_window_days=30) — T11SyncStatus.tsx:114\'s `stale` ' +
          'is computed from the seed\'s own clock arithmetic, never from a fetched response',
      ).toBeNull()
    })
  })

  it('keeps «الالتقاط لا يتوقف» on a genuinely stale slice — already shipped, guarded against regression', async () => {
    serveStatus(buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    // NOT a red assertion: T11SyncStatus.tsx:158 already renders this sentence
    // unconditionally whenever the seed's own `stale` is true (which it always is today —
    // see the test above), and PRD §7.2's "a refusal sends the supervisor back to paper" is
    // the whole reason this text exists. This test's job is to make sure wiring the age and
    // the window to the server (the two tests above) never quietly drops the one sentence
    // that says capture keeps working. Awaited (P3-T19): the wired screen's verdict is the
    // server's, which is a round trip — the prototype's was a module constant.
    const callout = await waitFor(() => {
      const found = staleCallout()
      expect(found, 'the stale callout is not on the page at all').not.toBeNull()
      return found
    })
    expect(
      callout?.textContent,
      'T11SyncStatus.tsx:158\'s "الالتقاط لا يتوقف" (capture does not stop) is missing from ' +
        'the stale callout — spec.md:402\'s "degrade, never refuse" has nothing else on this ' +
        'screen that says so',
    ).toContain('الالتقاط لا يتوقف')
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 4. «آخر مزامنة ناجحة» is the server's instant, not the seed's
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('«آخر مزامنة ناجحة» comes from GET /api/sync/status.last_synced_at (sync.ts:687-690), not the seed\'s 2026-08-25', () => {
  it('renders fmtDateTime(last_synced_at), the app\'s own formatter, not the seed string', async () => {
    serveStatus(buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    // Computed via the app's own formatter (lib/format.ts:41-46), never hand-typed — the
    // same reason t09.spec.tsx calls fmtDate rather than guessing a string that could drift
    // out of step with whichever formatter the wiring lane reaches for, or with the test
    // runner's own time zone (LAST_SYNCED_AT is fixed at noon UTC precisely so this stays
    // clear of every seed date in the file — see its own comment above).
    const expected = fmtDateTime(LAST_SYNCED_AT)
    await waitFor(() => {
      expect(
        kpiValueText('آخر مزامنة ناجحة'),
        `"${expected}" is not on «آخر مزامنة ناجحة» — T11SyncStatus.tsx:78,164 still renders ` +
          'the seed\'s hardcoded lastSync (\'2026-08-25 19:02\'), never a fetched last_synced_at',
      ).toContain(expected)
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 5. zero conflicts is a real count (INV-7's principle, gate.md:143)
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('conflicts awaiting review: zero is a real value, not a blank (gate.md:143)', () => {
  it('shows exactly "0" on «تعارضات بانتظار المراجعة» from GET /api/sync/status.totals.open_conflicts (sync.ts:679-685), even while the queue read (rows.length) would say 2', async () => {
    // R-24: the contract wins over spec.md:471's prose reading (`useQueue({kind:
    // 'sync_conflict'})`). `open_conflicts: 0` and a QUEUE response that still lists TWO
    // open items are served TOGETHER on purpose — see the header's own note on the defect
    // this replaced, where both mocked sources agreed by coincidence and proved nothing. A
    // wiring lane that reads `rows.length` off the queue instead of `totals.open_conflicts`
    // stays red here at "2" forever, never "0".
    serveStatus(
      buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT, openConflicts: 0 }),
    )
    serveConflicts(TWO_CONFLICTS)
    mount()

    await waitFor(() => {
      expect(
        kpiValueText('تعارضات بانتظار المراجعة'),
        'the KPI shows neither buildConflicts()\'s seed count (4, all unresolved — ' +
          'T11SyncStatus.tsx:60-74,115) nor the queue\'s rows.length (2) — it must read the ' +
          'status response\'s own totals.open_conflicts (0). A blank or hidden panel would ' +
          'fail this the same way an empty string would',
      ).toBe('0')
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 6. outbox depth: already-shipped zero-is-a-real-value, guarded against regression
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('outbox depth: zero renders as "0" once a completed sync drains it — already shipped, guarded (gate.md:143)', () => {
  it('shows "0" and the explicit empty-outbox message after the existing local sync animation completes', async () => {
    serveStatus(buildStatus({ ageDays: 1, stalenessWindowDays: 30, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    mount()

    // Not server data — see the header. This drives T11SyncStatus.tsx's OWN already-shipped
    // local state machine: toggle online, trigger the sync animation, let its five 220 ms
    // progress ticks (:85-96) run to completion, which is the ONLY place outbox becomes [].
    fireEvent.click(screen.getByRole('button', { name: 'متصل' }))
    fireEvent.click(screen.getByRole('button', { name: 'مزامنة الآن' }))

    await waitFor(
      () => {
        expect(
          kpiValueText('عمق الصادر'),
          'the outbox KPI never reached "0" after the sync animation ran to completion',
        ).toBe('0')
      },
      { timeout: 3000, interval: 50 },
    )

    // fmtInt(0) already renders "0" (app/src/lib/format.ts:31), never blank — INV-7's
    // "blank is not zero" already holds here. The DataTable's own empty state is the second,
    // independent proof: a hidden panel would leave this text absent too.
    expect(
      screen.queryByText(/لا عناصر معلَّقة/),
      'the outbox table does not show its explicit empty-state message once drained',
    ).not.toBeNull()
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 7. the conflict buttons stop being a UI-only last-writer-wins (sync.ts:567-572)
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('resolving a conflict routes through the server, never only local state (sync.ts:567-572)', () => {
  it('sends POST /api/review-queue/{id}/resolve when «اعتماد المحلي» is clicked, instead of only flipping local state', async () => {
    serveStatus(buildStatus({ ageDays: 23, stalenessWindowDays: 9, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts(TWO_CONFLICTS)
    serveResolve()
    mount()

    // Awaited (P3-T19): the cards are `GET /api/review-queue?kind=sync_conflict`'s rows, a
    // round trip — the prototype's came from a PRNG at module load.
    const localButton = await waitFor(() => {
      const button = screen.getAllByText('اعتماد المحلي')[0]?.closest('button')
      if (!button) throw new Error('no «اعتماد المحلي» button found on a conflict card')
      return button
    })
    fireEvent.click(localButton)

    await waitFor(() => {
      expect(
        callsTo('POST', RESOLVE_PATTERN).length,
        'clicking «اعتماد المحلي» sent no POST /api/review-queue/{id}/resolve — ' +
          'T11SyncStatus.tsx:109-111\'s resolve() only calls setConflicts locally, which ' +
          'sync.ts:567-572 names as "a UI-level last-writer-wins contradicting the rule the ' +
          'same screen quotes". This test does not assert the resolution is admissible or ' +
          'accepted — only that the screen stops deciding it unilaterally',
      ).toBeGreaterThan(0)
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 8. DS-54 touch targets — already shipped, guarded against regression
// ═══════════════════════════════════════════════════════════════════════════════════════════

describe('DS-54 — 44px touch targets on the primary action (docs/screens.md:24, T-11 is device: touch)', () => {
  it('keeps the primary sync button at the 44px touch minimum', () => {
    serveStatus(buildStatus({ ageDays: 1, stalenessWindowDays: 30, lastSyncedAt: LAST_SYNCED_AT }))
    serveConflicts([])
    mount()

    // jsdom performs no layout, so this is a class-name check (`ui/Button.tsx:29`'s
    // `touch ? 'min-h-[44px] …'`), not a measured pixel height — the same limitation
    // t07.spec.tsx works around by checking `.disabled` rather than computed geometry.
    const button = screen.getByRole('button', { name: 'مزامنة الآن' })
    expect(
      button.className,
      'the primary sync action lost its `touch` sizing (ui/Button.tsx:29) — below 44px on a ' +
        'device: touch screen (docs/screens.md:24)',
    ).toMatch(/min-h-\[44px\]/)
  })
})

// ── P3-T37: a tablet the server has never met (PD-445) ────────────────────────────────
//
// Before the first refresh the server holds no `sync_device_client` row for this install, so
// `GET /sync/status?device_client_id=` is a 404 (PD-327). Under PD-445 that is the ORDINARY
// first minute of a new tablet, not a fault: the screen must say so and point at the one action
// that enrols it — «تحديث البيانات المرجعية» — rather than «الجهاز غير معروف — تحقّق من معرّف
// الجهاز», which sends a supervisor looking for an id nobody can edit.
describe('a never-enrolled tablet (P3-T37; PD-445; PD-327)', () => {
  it('a 404 from GET /sync/status renders the enrol-by-refresh hint, not the «check the device id» text', async () => {
    await setDeviceSite(null)
    serve('GET', /^\/api\/sync\/status/, {
      status: 404,
      body: {
        code: 'NotFound',
        message_ar: 'الجهاز غير موجود',
        message_en: 'sync_device_client pwa-… does not exist',
        trace_id: '01TRACE0000000000000000002',
      },
    })
    serve('GET', /^\/api\/review-queue/, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('GET', /^\/api\/sites(?:\?.*)?$/, {
      body: {
        rows: [
          { id: 'SITE-ONE', client_id: 'CLIENT-ONE', name_ar: 'المستودع' },
          { id: 'SITE-TWO', client_id: 'CLIENT-TWO', name_ar: 'المستودع' },
        ],
        total_row_count: 2,
        totals: {},
      },
    })
    serve('GET', /^\/api\/clients(?:\?.*)?$/, {
      body: {
        rows: [
          { id: 'CLIENT-ONE', name_ar: 'شركة ألف' },
          { id: 'CLIENT-TWO', name_ar: 'شركة باء' },
        ],
        total_row_count: 2,
        totals: {},
      },
    })
    mount()
    expect(await screen.findByText(/لم يُسجَّل هذا الجهاز بعد|لم يسجَّل هذا الجهاز بعد/)).toBeTruthy()
    expect(screen.queryByText(/تحقّق من معرّف الجهاز/), 'the old hint asks for something nobody can edit').toBeNull()
    await waitFor(() => expect(callsTo('GET', /^\/api\/sites(?:\?.*)?$/)).toHaveLength(1))
    expect(callsTo('GET', QUEUE_PATTERN), 'an unprovisioned tablet must not request an unscoped review queue').toHaveLength(0)
    expect(await screen.findByText('— اختر موقع هذا الجهاز —')).toBeTruthy()
    expect(screen.getByRole('option', { name: 'المستودع · شركة ألف' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'المستودع · شركة باء' })).toBeTruthy()
    await waitFor(() => expect(callsTo('GET', QUEUE_PATTERN)).toHaveLength(0))
    expect(screen.getAllByRole('button', { name: 'تحديث البيانات المرجعية' }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true)
  })
})

describe('T-11 server-side status filters and list windows (§8)', () => {
  it('shows the persisted reason-required refusal on the rejected manual-entry receipt (MA-2)', async () => {
    const base = buildStatus({ ageDays: 1, stalenessWindowDays: 30, lastSyncedAt: LAST_SYNCED_AT })
    serveStatus({
      ...base,
      rows: [REJECTED_RECEIPT],
      total_row_count: 1,
      totals: { ...base.totals, rejected: 1 },
    })
    serveConflicts([])
    mount()

    await waitFor(() => expect(screen.getByText('ReasonRequired: اختر رمز سبب إدخال الدوام')).toBeTruthy())
    const statusCall = callsTo('GET', STATUS_PATTERN).find((call) => {
      const query = new URL(call.url, 'http://localhost').searchParams
      return query.get('page') === '1' && query.get('limit') === '500'
    })
    expect(statusCall, 'the status list did not use the option-source page window').toBeTruthy()
    expect(new URL(statusCall!.url, 'http://localhost').searchParams.get('result')).toBeNull()
  })
})
