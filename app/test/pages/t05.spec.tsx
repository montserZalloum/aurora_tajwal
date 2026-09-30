import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AuthMeResponse,
  CleaningReportResponse,
  CleaningSummary,
  DeviceListResponse,
  DeviceRow,
  ImportBatchListResponse,
  ImportBatchClassificationSummary,
  ImportBatchRow,
  ImportPreviewRow,
  ImportTemplateListResponse,
  ImportTemplateRow,
  ImportResult,
  PunchEventRow,
  QuarantinedPunch,
  SiteRow,
  TimesheetImportHeader,
  TimesheetImportPreview,
  TimesheetImportResult,
} from '@tajwal/contracts'
import T05ImportConsole from '../../src/pages/attendance/T05ImportConsole'
import { TESTIDS } from '../../src/testids'
import { fmtDateTime } from '../../src/lib/format'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-5 «وحدة استيراد البصمة» (import console) wired to the real API (spec.md §2.2, §2.3, §5;
 * screens.md:103). Owner of the wiring: **P3-T16** (`tasks.md:96` — "Wire T-4, T-5, T-6 …
 * import progress via SSE; manual pairing with reason"). This file is what it makes green.
 *
 * ## What is red, and why it is the sanctioned kind
 *
 * `T05ImportConsole.tsx` is a LANDED prototype (CONVENTIONS §6:98, all 261 lines read end to
 * end before writing a line here). It reads `IMPORT_BATCHES`/`DEVICES` from
 * `app/src/data/attendance.ts:2` → `@tajwal/seed-data`, fabricates its "cleaning report"
 * locally in `buildReportFor` (`T05ImportConsole.tsx:43-80`) with a seeded PRNG, and
 * `submitUpload` (`:122-138`) invents row/accept/quarantine/duplicate COUNTS from
 * `batches.length` — it never reads a file. There is no `fetch`, no `EventSource`, and no
 * `<input type="file">` anywhere in the file (grepped, not assumed). Every assertion below is
 * written against the WIRED behaviour spec.md:466 names (`useImports`, "upload → job progress
 * via `/events`", "cleaning report tabs … from the report endpoint") — the request the
 * console must send and the payload it must render — so every one of them fails today for the
 * same root cause (the console never asks the server anything) and turns green the day
 * `useImports`/`useImportUpload` land, with no edit to this file. This is category (c) of the
 * brief's three sanctioned reds; the first `describe` block below confirms the component
 * still mounts and renders without throwing, which is what makes it category (c) rather than
 * a fixture failure.
 *
 * ## The three rules every screen spec in this phase follows (PD-164, `DECISIONS.md:372`)
 *
 * 1. **msw is in no `package.json`.** `gate.md:75`'s "against msw with OpenAPI examples" is
 *    corrected at `gate.md:125` — every screen spec builds its own `vi.stubGlobal('fetch', …)`
 *    in-file, as `a08.spec.tsx:72` / `r01.spec.tsx:112` state and 33 landed page specs (plus
 *    this wave's own `t01.spec.tsx`) already do. No `app/test/support/fetch.ts` is written.
 * 2. **The PAGE component is imported directly.** `app/src/api/attendance.ts` does not exist
 *    — P3-T16 creates it — and importing it would break `pnpm typecheck` (`a08.spec.tsx:77-79`).
 * 3. **The contract wins.** Every payload below is shaped from the real types in
 *    `packages/contracts/src/attendance/punch.ts` (`ImportBatchRow`, `CleaningSummary`,
 *    `ImportBatchListResponse`, `CleaningReportResponse`, `QuarantinedPunch`, `PunchEventRow`,
 *    `ImportResult` — imported `type`-only below, never hand-typed), never from `spec.md` §4's
 *    prose (ruling R-24 / PD-159, `DECISIONS.md:367`), and every path starts `/api`
 *    (CONVENTIONS §4:72). T03a WIDENED these types (PD-130 `DECISIONS.md:308`, PD-141
 *    `DECISIONS.md:329`): `physical_rows`, `inserted_count` and `legal_entity_id` are read
 *    off the imported types below, not invented — `punch.ts:239,686` (`physical_rows`),
 *    `:245` (`inserted_count`), `:431` (`legal_entity_id`). PD-141's own text
 *    (`DECISIONS.md:329`) warns "a T05 lane will read [a stale comment at `punch.ts:475-479`]
 *    as licence to skip CONVENTIONS §3's scope predicate" — RE-CHECKED while writing this file
 *    and the citation has moved: `punch.ts:475-479` today is `listPunchesQuerySchema`'s doc
 *    comment about `date` meaning the entry day, and grepping the whole file for the false
 *    claim PD-141 quotes ("carries neither … nor `legal_entity_id`") finds nothing — it looks
 *    already corrected, not merely moved, but reported here rather than assumed. Either way
 *    it is not relevant to this file: the scope predicate binds a repository QUERY, and this
 *    file mocks the HTTP boundary, not a query.
 *
 * ## THE NUMBERS: 48 in the file, 45 collapsed, 3 already present — never 49 (PD-128)
 *
 * `spec.md:268`'s own table already carries the correction: "48 in the file, of which 45 can
 * be collapsed (PD-128)". `gate.md:100` traces the stale **49** to a parser whose
 * section-header regex missed employee [13] (طه حسن المصري) and interleaved two people's
 * punch streams — two people's shifts, not one file's truth. `gate.md:110`
 * (`DECISIONS.md:306`, PD-128) closes the identity the fixture-writing lanes (c1) will assert
 * server-side: `0300`'s natural key on `(device_serial, raw_badge, punched_at, punch_state)`
 * refuses the second of exactly three byte-identical rows, so **45** is `duplicates_collapsed`
 * and those three are `punch_events_already_present` — reported, never folded into the
 * collapse count. `gate.md:156` (§3a, correcting the manual walk `gate.md:133`) is what this
 * file is for: "the report reads **45** collapsed while the file's own count is 48. The 13
 * noise pairs stand." So this file asserts **45**, not 48 and not 49, on the one place the
 * LANDED layout already has a number to correct — `T05ImportConsole.tsx:239`'s `RowCount`
 * under the existing "التكرارات المطوية" tab, which today reads `selected.duplicates` (a
 * locally fabricated count) and must read `CleaningSummary.duplicates_collapsed`
 * (`punch.ts:695`) instead. It does NOT invent a screen location for the other two corrected
 * numbers: `noise_pairs_discarded` (13, unchanged — `gate.md:156`'s "the 13 noise pairs
 * stand") and `punch_events_already_present` (3, PD-128) have no existing tile, tab or label
 * anywhere in the 261-line landed file, and inventing one here would brief P3-T16 with a UI
 * decision this file does not own. Both numbers are still carried, correctly, on this file's
 * `CleaningSummary` fixtures (`JULY_CLEANING_SUMMARY` below) so the payload this file feeds
 * the console is exactly what the server will send — only the RENDERING assertion is
 * deliberately narrower than the correction.
 *
 * ## Boundary against the specs that already own these mechanisms
 *
 * `c1-cleaning-parameters.spec.ts` (`api/test/cases/c/`, landed) owns the closed identity
 * `1560 = 1557 + 3` and the exact 45/13/148 counts against the real ingest path; this file
 * only checks the console RENDERS what that path reports, with a small, self-consistent,
 * clearly-labelled fixture rather than the corpus. `c2-noise-pair.spec.ts` and
 * `c4-filo-night-split.spec.ts` (landed) own the FILO re-pairing mechanism itself — this file
 * only checks the console shows the resulting `CleaningSummary.filo_night_repairs` count.
 * `import-biotime-idempotent.spec.ts` (landed, `gate.md:66`, corrected fourfold at
 * `gate.md:121` / PD-157 `DECISIONS.md:360`) owns the checksum-UNIQUE mechanism itself
 * (`0300:110-112`) and the other three idempotency paths (natural key, device-serial FK,
 * object store); this file owns only the OPERATOR'S EXPERIENCE of the checksum path — the
 * "same file twice" describe block below never asserts a natural key, a device serial or the
 * object store. `no-silent-cleaning.spec.ts` owns "no punch leaves `kept` without a
 * `cleaning_action` row" — not re-proven here. `c9-foreign-contractors.spec.ts` owns the exact
 * corpus count of FILO `foreign_candidate` badges; this file's one quarantined-punch fixture
 * is illustrative (a made-up `TEJ999`, in the badge family `spec.md:238` documents —
 * `TB###`/`TEJ###` — never a corpus row), used only to prove the quarantine tab renders the
 * SERVER's queue rather than the console's own random rows. `t07.spec.tsx` owns the
 * review-queue kind rail (PD-146); T-5's OWN quarantine tab (`screens.md:103`) is a batch's
 * unresolved punches, a different list from T-7's queue.
 *
 * ## The SSE fake — the first of its kind in this tree (grepped: no landed spec anywhere
 * under `app/test` stubs `EventSource`)
 *
 * RETRACTED by PD-292 (`DECISIONS.md:578`, 7 Sep 2026): the owner chose polling the
 * cleaning report over SSE for phase 3, so the paragraph below is history, not a live
 * requirement — `FakeEventSource` is kept only as the tripwire the rewritten "upload →
 * progress" `describe` block (below) asserts stays at zero instances.
 *
 * CONVENTIONS §4:82: "SSE (`/api/events`) for job progress (payroll runs, imports) and
 * notifications." `api/src/platform/sse.ts` already ships the TRANSPORT (`GET /api/events`,
 * a heartbeat, behind the session) — its own header says "the producers land with the jobs
 * they report on (phase 3+)" — but no `packages/contracts` schema exists yet for an import's
 * PROGRESS EVENT payload (grepped `progress`/`job_id`/`SseEvent` across the package; the only
 * hits are `ImportResult.job_id` itself). So, following PD-145's own precedent for a
 * not-yet-shaped surface (`GET /attendance/{id}`, `DECISIONS.md:338`) — name what is missing
 * rather than invent a shape a wiring lane must then guess at — this file asserts only the
 * MECHANISM `gate.md:133` and CONVENTIONS §4:82 both name: an `EventSource` opened against
 * `/api/events` for the job the accepted upload returned, never a poll and never a spinner
 * with nothing behind it. It does not assert a message schema. `FakeEventSource` below is a
 * plain, file-local class (no `app/test/support/*` file, per PD-164/A.6) stubbed onto
 * `globalThis.EventSource` the same way `fetch` is stubbed — a deliberate, documented choice
 * exactly like a09/a12/t01's fetch-stub note, made explicit here because there is no
 * precedent yet to point at.
 *
 * ## The trap this file does not fall into
 *
 * Every "must show the corrected number" assertion below checks that the number IS present
 * (a positive assertion) plus, where the OLD wrong number is a value this file never supplies
 * anywhere in its own fixtures (49 is nowhere in `JULY_CLEANING_SUMMARY`), that the stale one
 * is ABSENT. Where a correct future render could legitimately show a number this file also
 * uses for something else unrelated (`FILO_CLEANING_SUMMARY.pairs_created` is honestly **16**
 * — 15 night repairs + TEJ465's noise pair, `fixtures.spec.ts:198` — the same digits as "the
 * wrong repair count"), this file asserts only the correct 15 and does NOT assert 16's
 * absence, because 16 legitimately belongs to a DIFFERENT, correct field and such a test could
 * never go green under a correct implementation. Deleting the negative check rather than
 * keeping a plausible-looking but self-contradictory one is the point of this paragraph.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T5 = screenDef('T-5')

// ── identity: distinctly synthetic, never colliding with packages/seed-data's own
// IMP-2026-08xx batches (`packages/seed-data/src/attendance.ts:293-299`) ────────────

const JULY_BATCH_ID = '01IMPORT00000000000JULY01'
const JULY_JOB_ID = '01JOB000000000000000JULY1'
const JULY_CHECKSUM = 'sha256:transaction-july-2026-fixture'
// One of the two real Phosphate BRMC readers — `BRMC225360022`/`BRMC220860113`,
// PD-133 (DECISIONS.md:316) — an opaque device id stands in for the real serial here.
const JULY_DEVICE_ID = '01DEVICE0000000000PHOSAM1'

const FILO_BATCH_ID = '01IMPORT00000000000FILO01'
const FILO_DEVICE_ID = '01DEVICE0000000000ATARAT1' // the Attarat device/site (spec.md:238)
const BATCH_LABELS: Record<string, string> = {
  [JULY_BATCH_ID]: 'Transaction_July_2026.xlsx',
  [FILO_BATCH_ID]: 'FILO_20260815-101013.xls',
}

const IMPORTED_BY = '01USER000000000000000HR01'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// ── the payloads, shaped from punch.ts's real types (rule R-24 / PD-159) ────────────

/** Every field an `ImportBatchRow` needs, defaulted harmlessly (mirrors `t01.spec.tsx`'s
 *  `BASE_CELL` — a caller only states what makes ITS batch the batch it is). */
function importBatchRow(
  overrides: Partial<ImportBatchRow> & Pick<ImportBatchRow, 'id' | 'source_kind'>,
): ImportBatchRow {
  return {
    legal_entity_id: 'TAJWAL',
    source_file_key: null,
    source_file_name: null,
    template_version_id: null,
    device_id: null,
    site_id: null,
    imported_by: IMPORTED_BY,
    imported_at: '2026-08-01T06:10:00+03:00',
    window_start: null,
    window_end: null,
    row_count: 0,
    physical_rows: 0,
    inserted_count: 0,
    quarantined_count: 0,
    status: 'received',
    checksum: null,
    cleaning_report: {},
    warnings: [],
    error: null,
    job_id: null,
    superseded_by_batch_id: null,
    ...overrides,
  }
}

/**
 * The July BioTime batch — `Transaction_July_2026.xlsx` (spec.md §2.2), already landed
 * (`status: 'completed'`) so the "cleaning report" and "same file again" tests can select it
 * straight off the list, the way `a09.spec.tsx`'s `serveSeededState` seeds v1 already active.
 */
function julyBatch(overrides: Partial<ImportBatchRow> = {}): ImportBatchRow {
  return importBatchRow({
    id: JULY_BATCH_ID,
    source_kind: 'biotime_export',
    source_file_key: `imports/${JULY_BATCH_ID}/Transaction_July_2026.xlsx`, // spec.md:227, AD-3
    source_file_name: 'Transaction_July_2026.xlsx',
    device_id: JULY_DEVICE_ID,
    imported_at: '2026-08-01T06:10:00+03:00',
    window_start: '2026-07-01',
    window_end: '2026-08-01', // BOTH bounds inclusive (PD-161) — 2026-08-01 is IN the window
    row_count: 1560, // parsed_rows — punch.ts:222,670 ("1,560 on the July corpus"); PD-128
    physical_rows: 1708, // PD-130, punch.ts:239,686
    inserted_count: 1557, // PD-128 — "the database can hold 1,557"
    quarantined_count: 0,
    status: 'completed',
    checksum: JULY_CHECKSUM,
    cleaning_report: JULY_CLEANING_SUMMARY,
    ...overrides,
  })
}

/** The FILO batch — `FILO_20260815-101013.xls` off the Attarat device (spec.md §2.3). */
function filoBatch(overrides: Partial<ImportBatchRow> = {}): ImportBatchRow {
  return importBatchRow({
    id: FILO_BATCH_ID,
    source_kind: 'filo_xls',
    source_file_key: `imports/${FILO_BATCH_ID}/FILO_20260815-101013.xls`,
    source_file_name: 'FILO_20260815-101013.xls',
    device_id: FILO_DEVICE_ID,
    imported_at: '2026-08-15T10:10:13+03:00',
    window_start: '2026-08-01',
    window_end: '2026-08-15',
    row_count: 213, // FILO_AUG.counts.rows — fixtures.spec.ts:180-188
    physical_rows: 213, // FILO's flat sheet has no header-block gap like BioTime's; not asserted here
    inserted_count: 214, // 112 in-only + 100 out-only + 1 both-sided × 2 — punch.ts:661
    quarantined_count: 1,
    status: 'completed_with_warnings',
    checksum: 'sha256:filo-20260815-fixture',
    cleaning_report: FILO_CLEANING_SUMMARY,
    ...overrides,
  })
}

/**
 * The July batch's full `CleaningSummary` (`punch.ts:668-714`). Every field the type
 * requires is present so `JULY_REPORT.totals` below (a FULL `CleaningSummary`, unlike
 * `ImportBatchRow.cleaning_report`'s `Partial`) type-checks against the real contract.
 *
 * ASSERTED by this file (see the "THE NUMBERS" section above): `duplicates_collapsed` (45).
 * CARRIED for shape-completeness and cross-checked against a named source, but not asserted
 * on screen — the doc header above says why for each: `punch_events_already_present` (3) and
 * `noise_pairs_discarded` (13) have no existing screen location; the rest belong to other
 * landed or owed specs, named per field below.
 */
const JULY_CLEANING_SUMMARY: CleaningSummary = {
  parsed_rows: 1560, // PD-128
  physical_rows: 1708, // PD-130
  // 1560 = 1557 (inserted) + 3 (already present) + 0 — the closed identity PD-128 states
  // as "1560 = 1557 + 3"; L8 never drops a punch as unparseable (spec.md:230), so 0 here.
  rows_rejected: 0,
  punch_events_inserted: 1557, // PD-128
  punch_events_already_present: 3, // PD-128 — not asserted on screen; no existing tile carries it
  // 1557 = kept + 45 + 26, the identity punch.ts:653 states — kept = 1557 - 45 - 26.
  kept: 1486,
  duplicates_collapsed: 45, // ASSERTED — PD-128, replaces the stale 49
  noise_punches_discarded: 26, // 13 pairs × 2 punches (punch.ts:697) — not asserted on screen
  noise_pairs_discarded: 13, // gate.md:156 — "the 13 noise pairs stand"; not asserted on screen
  // c1-cleaning-parameters.spec.ts owns the exact residue under the real pairing rule;
  // these three are filler for shape-completeness only, not asserted by this file.
  pairs_created: 706, // PD-134's shift count under §2.6 (oldest-pending) — DECISIONS.md:317
  unpaired_punches_queued: 92, // 148 (gate.md:101) − 56 (orphan_outs_queued below) — not asserted
  orphan_outs_queued: 56, // PD-134 — "orphan_out = 56 ARE reachable under §2.6"
  over_20h_spans_flagged: 13, // PD-136, DECISIONS.md:319 (c5's number) — not asserted here
  punch_state_breaches_monitored: 14, // spec.md:273 — "1,318 correct vs 14 breaches"
  filo_night_repairs: 0, // this batch is BioTime, not FILO
  punches_quarantined: 0, // Phosphate's 37 ids resolve through device-site scope (PD-133)
  foreign_candidates: 0,
  department_string_mismatches: 0,
  parse_warnings: 0,
}

/**
 * The FILO batch's full `CleaningSummary`. ASSERTED: `filo_night_repairs` (15). All the
 * night/noise numbers below are cross-checked against `api/test/fixtures/corpus/
 * fixtures.spec.ts:191-206,229-234` (re-read while writing this file, current as of P3-T03a —
 * `sed -n` confirms `expect(night).toHaveLength(15)` at :194 and the TEJ465 60-second noise
 * pair at :229-234; the handoff's `fixtures.spec.ts:147,177-178` citations have moved and are
 * NOT used here).
 */
const FILO_CLEANING_SUMMARY: CleaningSummary = {
  parsed_rows: 213, // fixtures.spec.ts:180-188 — FILO_AUG.counts.rows
  physical_rows: 213, // not independently documented for FILO's flat sheet; not asserted
  rows_rejected: 0,
  punch_events_inserted: 214, // 112 in-only + 100 out-only + 1 both-sided × 2 — punch.ts:661
  punch_events_already_present: 0,
  // 214 = kept + 0 (no same-state duplicates in FILO) + 2 (TEJ465's noise pair, 2 punches).
  kept: 212,
  duplicates_collapsed: 0,
  noise_punches_discarded: 2, // TEJ465's pair, both punches — fixtures.spec.ts:229-234
  noise_pairs_discarded: 1, // TEJ465 (c2) — fixtures.spec.ts:195,199
  // 16 total pairs FORMED (fixtures.spec.ts:198) = 15 night repairs + TEJ465's noise pair.
  // Honestly 16 here on purpose — see the header's "trap this file does not fall into".
  pairs_created: 16,
  unpaired_punches_queued: 97, // FILO_AUG.unpaired_in — fixtures.spec.ts:200
  orphan_outs_queued: 85, // FILO_AUG.orphan_out — fixtures.spec.ts:201
  over_20h_spans_flagged: 0,
  punch_state_breaches_monitored: 0,
  filo_night_repairs: 15, // ASSERTED — fixtures.spec.ts:194; c4-filo-night-split.spec.ts owns the mechanism
  punches_quarantined: 1, // illustrative — c9-foreign-contractors.spec.ts owns the corpus count
  foreign_candidates: 1,
  department_string_mismatches: 0,
  parse_warnings: 0,
}

/**
 * One quarantined FILO punch — `QuarantinedPunch` (`punch.ts:629-639`), badge unresolved
 * under a client-department string spec.md:238 names verbatim. `TEJ999` is illustrative
 * (never a corpus row; `c9-foreign-contractors.spec.ts` owns the real corpus count) — it only
 * has to be a badge the console did NOT invent, to prove the tab reads the server's queue.
 */
const QUARANTINED_PUNCH: QuarantinedPunch = {
  punch: {
    id: '01PUNCH00000000000FOREIGN',
    punched_at: '2026-08-14T16:40:00+03:00',
    legal_entity_id: 'TAJWAL',
    import_batch_id: FILO_BATCH_ID,
    source_row_no: 42,
    device_serial: 'ATR-DEV-01',
    device_name: null,
    raw_badge: 'TEJ999',
    punch_state: 'check_in',
    work_code: null,
    work_code_alias: null,
    temperature: null,
    mask: null,
    data_source: 'filo',
    person_id: null,
    resolution_status: 'foreign_candidate',
    resolution_reason: 'unknown_badge',
    foreign_evidence: {
      department_code: '127',
      department: 'Contractors - Tejwal Housekeeping', // spec.md:238, verbatim
      name: 'X Y',
    },
    entry_date_provisional: '2026-08-14',
    cleaning_state: 'kept', // §2.5 — quarantine is a resolution state, not a cleaning move
    created_at: '2026-08-15T10:10:13+03:00',
  } satisfies PunchEventRow,
  review_item_id: '01REVIEWITEM0000000000001',
  review_item_subject: '2026-08 · Contractors - Tejwal Housekeeping',
  sighting_id: null,
  candidate_person_ids: [],
}

/** `GET /imports/{id}/cleaning-report` (spec.md:434) for the July batch. */
const JULY_REPORT: CleaningReportResponse = {
  import_batch_id: JULY_BATCH_ID,
  status: 'completed',
  // The rule-grouped drill-down (`CleaningRuleGroup[]`) is `no-silent-cleaning.spec.ts`'s and
  // the report's own itemised-view job, not one of this file's four required behaviours —
  // left empty rather than invented.
  rows: [],
  total_row_count: 0,
  action_total_row_count: 0,
  totals: JULY_CLEANING_SUMMARY,
  quarantined: [],
  quarantined_total_row_count: 0,
  warnings: [],
}

/** `GET /imports/{id}/cleaning-report` for the FILO batch. */
const FILO_REPORT: CleaningReportResponse = {
  import_batch_id: FILO_BATCH_ID,
  status: 'completed_with_warnings',
  rows: [],
  total_row_count: 0,
  action_total_row_count: 0,
  totals: FILO_CLEANING_SUMMARY,
  quarantined: [QUARANTINED_PUNCH],
  quarantined_total_row_count: 1,
  warnings: [],
}

/** `GET /imports?site=&status=` (spec.md:434). INV-9: `totals` over the FULL filtered set. */
function listOf(rows: readonly ImportBatchRow[], totalRows: readonly ImportBatchRow[] = rows): ImportBatchListResponse {
  return {
    rows,
    total_row_count: totalRows.length,
    totals: {
      parsed_rows: totalRows.reduce((sum, row) => sum + row.row_count, 0),
      quarantined_punches: totalRows.reduce((sum, row) => sum + row.quarantined_count, 0),
      batches_with_warnings: totalRows.filter((row) => row.warnings.length > 0).length,
      failed_batches: totalRows.filter((row) => row.status === 'failed').length,
      superseded_batches: totalRows.filter((row) => row.status === 'superseded').length,
    },
  }
}

// ── the fetch stub (PD-164 / A.6 — built in-file, no app/test/support/*) ────────────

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

/** Registers `GET /api/imports/{id}/cleaning-report` for every id in `byId` at once. */
function serveReports(byId: Record<string, CleaningReportResponse>) {
  serve('GET', /^\/api\/imports\/([^/?]+)\/cleaning-report/, (match) => {
    const report = byId[match[1] ?? '']
    if (!report) {
      return {
        status: 404,
        body: {
          code: 'ImportBatchNotFound',
          message_ar: 'دفعة الاستيراد غير موجودة',
          message_en: `t05.spec.tsx has no cleaning-report fixture for batch ${match[1]}`,
          trace_id: '01TRACE000000000000000T05',
        },
      }
    }
    return { body: report }
  })
}

let fetchMock: ReturnType<typeof vi.fn>

/**
 * The first SSE fake in this tree (see the header). Minimal on purpose: a URL to read, a
 * message channel a real hook could subscribe through either `onmessage` or
 * `addEventListener('message', …)`, and an `emit` a test can drive by hand.
 */
class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instances: FakeEventSource[] = []

  readyState = FakeEventSource.OPEN
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  private readonly listeners = new Map<string, Set<(ev: MessageEvent) => void>>()

  // A plain field assigned in the body, never `constructor(readonly url: string)`:
  // `erasableSyntaxOnly` is on in this workspace and a PARAMETER PROPERTY is one of the
  // constructs it forbids (TS1294), because it is syntax that has to be *executed* rather
  // than erased. The first draft of this file used one and `pnpm typecheck` caught it —
  // which app-side lanes cannot run themselves, since `tsc -b` writes shared build output.
  readonly url: string

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, fn: (ev: MessageEvent) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)?.add(fn)
  }

  removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
    this.listeners.get(type)?.delete(fn)
  }

  close() {
    this.readyState = FakeEventSource.CLOSED
  }
}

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
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response — a body stream can be consumed once
      // (`api-client.spec.ts`, and `a09.spec.tsx:317-320` states the same reason).
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t05.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)

  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** PD-286's upload-dialogue catalogue fixtures — see the header's "P3-T16 edit" note. */
const JULY_DEVICE_ROW: DeviceRow = {
  id: JULY_DEVICE_ID,
  legal_entity_id: 'TAJWAL',
  serial: 'PHOS-AM-01',
  name: 'Phosphate — Amman reader 1',
  model: null,
  site_id: '01SITE00000000000PHOSAM1',
  site_name_ar: 'موقع اختبار T-5',
  location: null,
  badge_source: 'device',
  connection: 'pull',
  ip: null,
  poll_minutes: 30,
  has_credentials: true,
  enrolled_at: '2020-01-01T00:00:00+03:00',
  retired_at: null,
  notes: null,
  created_by: null,
  created_at: '2020-01-01T00:00:00+03:00',
}
const T05_SITE_ROW: SiteRow = {
  id: '01SITE00000000000PHOSAM1',
  legal_entity_id: 'TAJWAL',
  client_id: '01CLIENT000000000000T05',
  code: 'T05-SITE',
  name_ar: 'موقع اختبار T-5',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: null,
  archived_at: null,
  created_by: null,
  created_at: '2020-01-01T00:00:00+03:00',
}

const T05_TEMPLATE: ImportTemplateRow = {
  id: '01TEMPLATE000000000000BIO1',
  legal_entity_id: 'TAJWAL',
  name: 'BioTime — نموذج T-5',
  is_system: true,
  status: 'active',
  created_by: null,
  created_at: '2026-08-01T00:00:00.000Z',
  updated_by: null,
  updated_at: '2026-08-01T00:00:00.000Z',
  archived_by: null,
  archived_at: null,
  current_version: {
    id: '01TEMPLATEVERSION000000BIO1',
    template_id: '01TEMPLATE000000000000BIO1',
    version_no: 1,
    reader_mode: 'biotime',
    source_kind: 'biotime_export',
    file_type: 'xlsx',
    delimiter: null,
    has_header: true,
    header_row: 1,
    sheet_name: 'Transaction',
    sheet_index: null,
    date_format: null,
    time_format: null,
    datetime_format: null,
    mappings: [],
    state_mapping: [],
    created_by: null,
    created_at: '2026-08-01T00:00:00.000Z',
  },
}

function previewRow(overrides: Partial<ImportPreviewRow> = {}): ImportPreviewRow {
  return {
    id: '01PREVIEW000000000000T051',
    legal_entity_id: 'TAJWAL',
    template_id: T05_TEMPLATE.id,
    template_version_id: T05_TEMPLATE.current_version.id,
    source_file_name: 'Transaction_July_2026.xlsx',
    source_file_key: 'import-previews/01PREVIEW000000000000T051',
    checksum: 'sha256:t05-preview',
    device_id: JULY_DEVICE_ID,
    site_id: T05_SITE_ROW.id,
    status: 'ready',
    expires_at: '2026-08-02T00:00:00.000Z',
    created_by: IMPORTED_BY,
    created_at: '2026-08-01T00:00:00.000Z',
    confirmed_batch_id: null,
    duplicate_of_batch_id: null,
    columns: [{ source_column: 'Badge', mapped_target: 'raw_badge', mapped_target_label_ar: 'معرّف البطاقة', sample_values: ['A-100'], unmapped: false }],
    preview_rows: [{
      source_row_no: 2,
      source: { Badge: 'A-100' },
      mapped: { raw_badge: 'A-100', punched_at_local: '2026-07-01 08:00', punch_state: 'check_in', device_serial: 'PHOS-AM-01', site_id: T05_SITE_ROW.id },
      valid: true,
      errors: [],
    }],
    summary: {
      rows: 1,
      valid: 1,
      invalid: 0,
      missing_required_fields: 0,
      unknown_or_unmapped_columns: 0,
      parse_errors: 0,
      warnings: [],
      errors: [],
      can_confirm: true,
    },
    ...overrides,
  }
}

function t05Me(permissions: string[]): AuthMeResponse {
  return {
    user: { id: IMPORTED_BY, login: 't05-operator', display_name: 'مشغل T-5' },
    realm: 'staff',
    roles: ['attendance_operator'],
    role_names_ar: ['مشغل الدوام'],
    permissions,
    scopes: [],
    field_visibility: {},
  }
}

function mount() {
  // PD-286: the upload dialogue's device/site pickers, served BEFORE render — `serve`
  // unshifts, so these land AHEAD of the routes a test registered before calling mount().
  serve('GET', /^\/api\/devices(\?|$)/, () => ({
    body: {
      rows: [JULY_DEVICE_ROW],
      total_row_count: 1,
      totals: { active: 1, retired: 0, without_credentials: 0, by_connection: { pull: 1, export_file: 0, client_device: 0, none: 0 } },
    } satisfies DeviceListResponse,
  }))
  serve('GET', /^\/api\/sites(\?|$)/, () => ({ body: { rows: [T05_SITE_ROW], total_row_count: 1, totals: {} } }))
  serve('GET', /^\/api\/import-templates(\?|$)/, () => ({
    body: { rows: [T05_TEMPLATE], total_row_count: 1 } satisfies ImportTemplateListResponse,
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T5.path]}>
        <T05ImportConsole screen={T5} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  // The batch list starts collapsed; every scenario here reads its rows.
  fireEvent.click(screen.getByRole('button', { name: /دفعات الاستيراد/, expanded: false }))
  return view
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/** Open the upload modal only if it is not already open — `uploadFile` re-opens it for a
 *  second upload in the "same file again" test, once `submitUpload` has closed it. */
function openUploadModalIfClosed() {
  if (screen.queryAllByRole('button', { name: /^معاينة/ }).length === 0) {
    fireEvent.click(screen.getByRole('button', { name: /رفع ملف/ }))
  }
}

/**
 * Hand the console a file however it asks for one — a real `<input type="file">` once T-5
 * grows one, the existing "بدء المعالجة" trigger otherwise (`e02.spec.tsx`'s `uploadDocument`
 * does the same for E-2's document upload) — so the assertions below are about the REQUEST
 * that leaves, not about the shape of the upload dialogue.
 */
/**
 * PD-291's rule applied to the preview (P3-T16, orchestrator): «معاينة» is DISABLED until
 * the device/site catalogue (served by `mount()`) has landed, so the helper waits for the enabled
 * button before tapping — a tap on a disabled button is not an upload.
 */
async function uploadFile(file: File) {
  openUploadModalIfClosed()
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')
  if (picker) {
    Object.defineProperty(picker, 'files', {
      configurable: true,
      value: { 0: file, length: 1, item: (i: number) => (i === 0 ? file : null) },
    })
    fireEvent.change(picker)
  }
  const start = await waitFor(() => {
    const [button] = screen.queryAllByRole('button', { name: /^معاينة/ }) as HTMLButtonElement[]
    if (!button) throw new Error('the upload modal offers no «معاينة» button')
    if (button.disabled) throw new Error('«معاينة» is still disabled — the device/site catalogue has not landed (PD-291)')
    return button
  })
  fireEvent.click(start)
}

/**
 * Locate a batch's row by its filename and click it to select it, then wait for the report request it
 * must send (spec.md:434, spec.md:466 — "cleaning report tabs … from the report endpoint").
 * Mirrors `a09.spec.tsx`'s `select(version, id)`.
 */
async function selectBatch(id: string) {
  const label = BATCH_LABELS[id]
  if (!label) throw new Error(`no human batch label is defined for ${id}`)
  const row = await waitFor(() => {
    const found = screen.getAllByRole('row').find((candidate) => (candidate.textContent ?? '').includes(label))
    if (!found) {
      throw new Error(`T-5 shows no batch row for ${label} — the batch list is not reading GET /api/imports`)
    }
    expect(screen.queryByText(id)).toBeNull()
    return found
  })
  fireEvent.click(row)
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/imports/${id}/cleaning-report`)).length,
      `selecting ${id} sent no GET /api/imports/${id}/cleaning-report — T-5 is still building ` +
        'its report locally (buildReportFor, T05ImportConsole.tsx:43-80) instead of reading the report endpoint',
    ).toBeGreaterThan(0),
  )
}

function openTab(name: RegExp) {
  const [tab] = screen.queryAllByRole('button', { name })
  if (tab) fireEvent.click(tab)
}

// ── text-matching helpers for sentences whose number is a NESTED <span class="num"> ─
//
// `@testing-library/dom`'s `getNodeText` (the function `queryAllByText`'s regex/string
// matcher reads) joins only an element's DIRECT text-node children — it does not descend
// into child elements. `RowCount` (`DataTable.tsx:176-182`) renders exactly that shape:
// `محسوب عن <span className="num …">{fmtInt(n)}</span> {label}` — so no single element's
// matched text ever contains the digits together with the surrounding label. Confirmed
// empirically while writing this file (jsdom + the real `@testing-library/dom` package,
// against that literal markup with n=45): `queryAllByText(/محسوب عن\s*45\s*تكرار طُوي/)`
// returns 0 hits on a screen that unambiguously states "محسوب عن 45 تكرار طُوي إجمالاً …".
// Any screen spec asserting a `<Num>`/`RowCount` sentence by text is exposed to the same
// trap; `elementsWithText` below is this file's fix, kept file-local per PD-164/A.6.

/**
 * The INNERMOST element(s) whose full `textContent` (descendants included) matches
 * `pattern` — i.e. an ancestor is dropped whenever one of its own descendants already
 * matched, so a positive/negative pair reports on the one element that actually renders
 * the sentence, not on every ancestor up to `<body>`. Use this instead of `queryAllByText`
 * for any assertion that spans a `<Num>`/`RowCount` sentence's nested number.
 */
function elementsWithText(pattern: RegExp): Element[] {
  const all = Array.from(document.body.querySelectorAll('*'))
  const hits = all.filter((el) => pattern.test(el.textContent ?? ''))
  return hits.filter((el) => !hits.some((other) => other !== el && el.contains(other)))
}

/**
 * `/مكرّ?ر/` alone already matches on today's UNWIRED prototype, before any upload: the
 * "dup" column header (`'المكرّرة'`, `T05ImportConsole.tsx:148`) and the duplicates KPI /
 * summary label (`'مكرّرات مطوية'`, rendered twice as the sole text child of its own
 * element — `T05ImportConsole.tsx:189,214`, via `Card.tsx:73`'s
 * `<div className="micro truncate">{label}</div>`) both contain the substring. Verified
 * empirically against that exact markup while writing this file: the naive regex returns
 * 3 hits with zero wiring done, so a bare `queryAllByText(/مكرّ?ر/).length === 0` guard can
 * never fire and the assertion built on it would pass for the wrong reason the moment the
 * batch list renders at all. Excluding those two exact, known standing strings means only
 * NEW text — a real duplicate notice a `result: 'duplicate'` response actually produced —
 * can satisfy the check.
 */
const STANDING_DUPLICATE_LABELS = new Set(['المكرّرة', 'مكرّرات مطوية'])
function duplicateNotice(): Element[] {
  return screen
    .queryAllByText(/مكرّ?ر/)
    .filter((el) => !STANDING_DUPLICATE_LABELS.has((el.textContent ?? '').trim()))
}

// ── the landed prototype mounts cleanly (criterion (c) of the brief) ────────────────

describe('the landed prototype (CONVENTIONS §6:98)', () => {
  it('imports and renders without throwing — the baseline every red below is measured against', () => {
    mount()
    // The screen's own title (`screens.ts:105`'s `titleAr`), rendered by `<Page>`. Proving
    // the component mounts is the whole point of this test; nothing below depends on it
    // being wired.
    expect(screen.getByText('وحدة استيراد البصمة')).toBeTruthy()
  })
})

describe('T-5 classification status per batch', () => {
  it('shows the latest request state per batch and the first current error in Arabic', async () => {
    const summary = (
      status: ImportBatchClassificationSummary['status'],
      first_error: string | null = null,
    ): ImportBatchClassificationSummary => ({
      status,
      counts: { pending: status === 'pending' ? 1 : 0, running: status === 'running' ? 1 : 0, complete: status === 'complete' ? 1 : 0, failed: status === 'failed' ? 1 : 0 },
      first_error,
    })
    const batches = [
      importBatchRow({ id: 'T05-NONE', source_kind: 'csv_upload', classification: summary('none') }),
      importBatchRow({ id: 'T05-PENDING', source_kind: 'csv_upload', classification: summary('pending') }),
      importBatchRow({ id: 'T05-RUNNING', source_kind: 'csv_upload', classification: summary('running') }),
      importBatchRow({ id: 'T05-COMPLETE', source_kind: 'csv_upload', classification: summary('complete') }),
      // The API summary has already discarded an older failed request for this scope.
      importBatchRow({ id: 'T05-RETRIED-COMPLETE', source_kind: 'csv_upload', classification: summary('complete') }),
      importBatchRow({
        id: 'T05-FAILED',
        source_kind: 'csv_upload',
        classification: summary('failed', 'لم تُعثر على قاعدة تصنيف نشطة'),
      }),
    ]
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf(batches) }))

    mount()

    expect(await screen.findByText('التصنيف: لم يُطلب بعد')).toBeTruthy()
    expect(screen.getByText('التصنيف: بانتظار الدور')).toBeTruthy()
    expect(screen.getByText('التصنيف: جارٍ')).toBeTruthy()
    expect(screen.getAllByText('التصنيف: مكتمل')).toHaveLength(2)
    expect(screen.getByText('التصنيف: فشل — لم تُعثر على قاعدة تصنيف نشطة')).toBeTruthy()
  })
})

// ── upload → progress by polling the cleaning report (PD-292) ──────────────────────
// gate.md §3 item 1 (`gate.md:133`); CONVENTIONS §4:82; spec.md:433,466 — SUPERSEDED for
// phase 3 by the owner's ruling PD-292 (`DECISIONS.md:578`, 7 Sep 2026): T-5 polls
// `GET /imports/{id}/cleaning-report` every 2s until `status` is terminal, never SSE. The
// SSE transport (`api/src/platform/sse.ts`) ships with no producer and no progress-event
// contract for an import (grepped: no `progress`/`job_id` schema anywhere in
// `packages/contracts`), so honouring the old assertion would have meant building a server
// route just to satisfy this file. `FakeEventSource` stays as the tripwire proving the
// polling rewrite below did not quietly grow one back.

describe('upload → progress by polling the cleaning report (PD-292 — the owner chose polling over SSE)', () => {
  it('previews multipart, confirms the preview, then polls the returned batch until its status is terminal', async () => {
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([]) }))
    serve('POST', /^\/api\/import-previews$/, () => ({ body: previewRow() }))
    serve('POST', /^\/api\/import-previews\/[^/?]+\/confirm$/, () => ({
      body: {
        result: 'accepted',
        batch: julyBatch({ status: 'received', cleaning_report: {} }),
        job_id: JULY_JOB_ID,
      } satisfies ImportResult,
    }))
    serveReports({ [JULY_BATCH_ID]: JULY_REPORT })

    mount()
    await uploadFile(new File(['fixture bytes'], 'Transaction_July_2026.xlsx', { type: XLSX_MIME }))

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/import-previews$/)
      if (requests.length === 0) {
        throw new Error(
          'the upload control sent no preview request — T05ImportConsole.tsx submitUpload is still bypassing the preview boundary',
        )
      }
      return requests
    })

    // Preview is multipart and carries the selected template plus the device authority; the
    // server stores the exact bytes and confirm never sends client-built rows.
    expect(
      post?.init.body instanceof FormData,
      'the file never left the browser — the request was not multipart',
    ).toBe(true)
    const body = post?.init.body as FormData
    expect(body.get('file'), 'no file part on the request').toBeInstanceOf(File)
    expect(body.get('template_id')).toBe(T05_TEMPLATE.id)
    expect(body.get('device_id'), 'no device named — the system BioTime template is device scoped').toBeTruthy()

    // CONVENTIONS §4:73 — every mutating endpoint accepts Idempotency-Key.
    expect(
      headerOf(post?.init ?? {}, 'Idempotency-Key'),
      'no Idempotency-Key — a double-click on a slow line would open two batches',
    ).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد وبدء الاستيراد' }))
    await waitFor(() => expect(callsTo('POST', /^\/api\/import-previews\/[^/?]+\/confirm$/).length).toBeGreaterThan(0))

    // PD-292: progress is POLLED, never SSE. The accepted batch's own cleaning report is
    // asked for at least once after confirm.
    await waitFor(() => {
      if (callsTo('GET', new RegExp(`^/api/imports/${JULY_BATCH_ID}/cleaning-report`)).length === 0) {
        throw new Error('the console never polled the cleaning report for the accepted batch (PD-292)')
      }
    })
    expect(FakeEventSource.instances, 'PD-292 — no EventSource may be opened').toHaveLength(0)
  })
})

// ── upload the same file again → «مكرّر», no new batch ──────────────────────────────
// gate.md §3 item 1 (`gate.md:133`); spec.md:227,433's checksum duplicate (§5.3.7)
// Boundary: import-biotime-idempotent.spec.ts (landed, gate.md:66,121; PD-157) owns the
// checksum-UNIQUE mechanism itself — this test owns only the operator's experience of it.

describe('upload the same file again (spec.md:227,433)', () => {
  it('shows the duplicate result and adds no second batch row', async () => {
    const existing = julyBatch()
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([existing]) }))
    serve('POST', /^\/api\/import-previews$/, () => ({ body: previewRow({ duplicate_of_batch_id: existing.id }) }))
    serve('POST', /^\/api\/import-previews\/[^/?]+\/confirm$/, () => ({
      // The stored preview is confirmed through the same import execution path; the response
      // is the existing batch with `result: duplicate`, never a second local row.
      body: { result: 'duplicate', batch: existing, job_id: null } satisfies ImportResult,
    }))

    mount()
    await waitFor(() => {
      if (screen.queryAllByText(BATCH_LABELS[existing.id]!).length === 0) {
        throw new Error(`the batch list does not show ${BATCH_LABELS[existing.id]} — GET /api/imports is not being read`)
      }
      expect(screen.queryByText(existing.id)).toBeNull()
    })
    const rowsBefore = screen.getAllByRole('row').length

    await uploadFile(new File(['identical bytes'], 'Transaction_July_2026.xlsx', { type: XLSX_MIME }))

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/import-previews$/).length === 0) {
        throw new Error('the re-upload sent no preview — T-5 never asked the server to inspect the second file')
      }
    })
    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد وبدء الاستيراد' }))
    await waitFor(() => expect(callsTo('POST', /^\/api\/import-previews\/[^/?]+\/confirm$/).length).toBeGreaterThan(0))

    // gate.md:133 — "upload it again → «مكرّر», no new batch." The shadda (ّ) between
    // the repeated ر is made OPTIONAL in the pattern: it is a distinct combining codepoint
    // (verified with `xxd` while writing this file — "مكرّر" is 5 codepoints, "مكرر" is 4),
    // the rest of this tree writes it consistently (`screens.ts:80`, `T05ImportConsole.tsx:
    // 189,214,239`), and a plain-string match here would go permanently red against a
    // correct implementation that keeps that convention — the self-contradiction the brief
    // warns against, not a real one, but the risk was real enough to verify byte-for-byte.
    //
    // `duplicateNotice()` (defined above) is required here rather than a bare
    // `queryAllByText(/مكرّ?ر/)`: two standing labels already contain that substring on the
    // UNWIRED prototype — the "dup" column header and the duplicates KPI/summary label — so
    // an un-excluded check would pass the instant the batch list renders, regardless of
    // whether the duplicate RESULT ever reached the operator.
    await waitFor(() => {
      if (duplicateNotice().length === 0) {
        throw new Error(
          '«مكرّر» never reached the operator as NEW text — only the standing column header ' +
            "('المكرّرة') and/or KPI label ('مكرّرات مطوية') are on screen, which are present " +
            'even before any upload; the duplicate result itself is not shown',
        )
      }
    })
    expect(
      screen.getAllByRole('row').length,
      'a batch row appeared after a duplicate upload — result: duplicate must add nothing local',
    ).toBe(rowsBefore)
  })
})

describe('T-5 template navigation and preview panel', () => {
  it('shows the template-management header action only with the template read permission', async () => {
    serve('GET', /^\/api\/auth\/me$/, () => ({ body: t05Me(['attendance.import.run', 'attendance.import_template.read']) }))
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([]) }))
    mount()
    expect(await screen.findByRole('button', { name: 'إدارة قوالب الاستيراد' })).toBeTruthy()
  })

  it('renders preview summary, mapping, row errors, and disables confirm when can_confirm is false', async () => {
    const invalid = previewRow({
      preview_rows: [{
        ...previewRow().preview_rows[0]!,
        valid: false,
        errors: [{ code: 'date_parse_error', message_ar: 'تعذر قراءة التاريخ في الصف 17', message_en: 'date parse failed', source_row_no: 17 }],
      }],
      summary: {
        rows: 1,
        valid: 0,
        invalid: 1,
        missing_required_fields: 0,
        unknown_or_unmapped_columns: 1,
        parse_errors: 1,
        warnings: [],
        errors: [{ code: 'date_parse_error', message_ar: 'تعذر قراءة التاريخ في الصف 17', message_en: 'date parse failed', source_row_no: 17 }],
        can_confirm: false,
      },
    })
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([]) }))
    serve('POST', /^\/api\/import-previews$/, () => ({ body: invalid }))
    mount()
    await uploadFile(new File(['bad'], 'Transaction_July_2026.xlsx', { type: XLSX_MIME }))
    await waitFor(() => expect(screen.getAllByText(/تعذر قراءة التاريخ في الصف 17/).length).toBeGreaterThan(0))
    expect(screen.getByText('أعمدة غير مربوطة')).toBeTruthy()
    expect(screen.getByText('Badge ← معرّف البطاقة')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'تأكيد وبدء الاستيراد' }) as HTMLButtonElement).disabled).toBe(true)
    expect(callsTo('POST', /^\/api\/import-previews\/[^/?]+\/confirm$/)).toHaveLength(0)
  })

  it('shows the server Arabic validation message at the preview boundary', async () => {
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([]) }))
    serve('POST', /^\/api\/import-previews$/, () => ({
      status: 422,
      body: { code: 'ImportTemplatePreviewInvalid', message_ar: 'الملف لا يطابق القالب المختار', message_en: 'the file does not match the selected template' },
    }))
    mount()
    await uploadFile(new File(['wrong'], 'Transaction_July_2026.xlsx', { type: XLSX_MIME }))
    expect(await screen.findByText('الملف لا يطابق القالب المختار')).toBeTruthy()
  })
})

// ── the cleaning report replaces the stale 49 with the corrected 45 ─────────────────
// PD-128 (DECISIONS.md:306); gate.md §3a item 1 (gate.md:156, correcting gate.md:133)

describe('the cleaning report (PD-128, gate.md:156)', () => {
  beforeEach(() => {
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([julyBatch(), filoBatch()]) }))
    serveReports({ [JULY_BATCH_ID]: JULY_REPORT, [FILO_BATCH_ID]: FILO_REPORT })
  })

  it('renders proposed-period warning names and gives every duplicate warning a unique key', async () => {
    const firstPersonId = '01PERSON0000000000T5WARN01'
    const secondPersonId = '01PERSON0000000000T5WARN02'
    serveReports({
      [JULY_BATCH_ID]: JULY_REPORT,
      [FILO_BATCH_ID]: {
        ...FILO_REPORT,
        warnings: [firstPersonId, secondPersonId].map((person_id) => ({
          code: 'proposed_period_skipped',
          message_ar: 'تعذر الاحتساب لأن الشهر مقترح للإقفال',
          message_en: 'proposed period skipped',
          source_row_no: null,
          detail: { person_id, entry_date: '2026-08-19' },
        })),
      },
    })
    serve('GET', new RegExp(`^/api/persons/${firstPersonId}$`), {
      body: { id: firstPersonId, name_ar: 'سارة العلي' },
    })
    serve('GET', new RegExp(`^/api/persons/${secondPersonId}$`), {
      body: { id: secondPersonId, name_ar: 'ليلى الحسن' },
    })
    const consoleError = vi.spyOn(console, 'error')

    mount()
    await selectBatch(FILO_BATCH_ID)
    await screen.findByText(/الموظف: سارة العلي/)
    await screen.findByText(/الموظف: ليلى الحسن/)

    expect(document.body.textContent).not.toContain(firstPersonId)
    expect(document.body.textContent).not.toContain(secondPersonId)
    expect(consoleError.mock.calls.flat().join(' ')).not.toMatch(/same key|duplicate key/i)
    consoleError.mockRestore()
  })

  it('downloads an Excel-readable Arabic cleaning-action spreadsheet for the completed batch (BD-B11)', async () => {
    const report: CleaningReportResponse = {
      ...JULY_REPORT,
      rows: [{
        rule: 'same_state_duplicate',
        action: 'collapsed',
        parameter_values: ['3 minutes'],
        action_count: 2,
        punch_count: 2,
        actions: [{
          id: 'T05-CLEAN-ACTION-1', import_batch_id: JULY_BATCH_ID,
          rule: 'same_state_duplicate', action: 'collapsed', parameter_value: '3 minutes',
          rule_id: null, punch_event_ids: ['T05-PUNCH-1'], detail: { source_row_no: 17 },
          at: '2026-08-01T06:10:00.000Z',
        }, {
          id: 'T05-CLEAN-ACTION-2', import_batch_id: JULY_BATCH_ID,
          rule: 'same_state_duplicate', action: 'collapsed', parameter_value: '3 minutes',
          rule_id: null, punch_event_ids: ['T05-PUNCH-2'], detail: { source_row_no: 18 },
          at: '2026-08-01T06:11:00.000Z',
        }],
      }],
      total_row_count: 1,
      action_total_row_count: 2,
    }
    serveReports({ [JULY_BATCH_ID]: report, [FILO_BATCH_ID]: FILO_REPORT })
    let downloaded: Blob | null = null
    const createObjectURL = vi.fn((blob: Blob) => { downloaded = blob; return 'blob:t05-cleaning-report' })
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL
      static revokeObjectURL = vi.fn()
    })
    let downloadedName = ''
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download
    })

    mount()
    await selectBatch(JULY_BATCH_ID)
    const download = await waitFor(() => {
      const button = screen.getByTestId(TESTIDS.t5.downloadReport) as HTMLButtonElement
      expect(button.disabled).toBe(false)
      return button
    })
    fireEvent.click(download)

    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    expect(downloaded).not.toBeNull()
    expect(createObjectURL.mock.calls[0]?.[0].type).toBe('text/csv;charset=utf-8')
    expect(downloadedName).toBe('تقرير-التنظيف-Transaction_July_2026.csv')
    const contents = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(downloaded!)
    })
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(downloaded!)
    })
    expect(Array.from(new Uint8Array(bytes).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    // The export quotes every CSV field. Parse the saved bytes, including escaped quotes,
    // so this checks spreadsheet cells instead of matching a string in a JSON dump.
    const rows = contents.replace(/^\uFEFF/, '').trim().split('\r\n').map((line) =>
      Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), (match) => match[1]!.replaceAll('""', '"')),
    )
    expect(rows).toContainEqual(['الملف المصدر', 'Transaction_July_2026.xlsx'])
    expect(rows).toContainEqual(['وقت الاستيراد', fmtDateTime('2026-08-01T06:10:00+03:00')])
    expect(rows).toContainEqual(['تكرارات مطوية', String(JULY_CLEANING_SUMMARY.duplicates_collapsed)])
    expect(rows).toContainEqual(['القاعدة', 'الإجراء', 'قيمة المعلمة', 'عدد البصمات', 'وقت الإجراء', 'رقم الصف المصدر'])
    expect(rows.filter((row) => row[0] === 'تكرار بنفس الحالة')).toEqual([
      ['تكرار بنفس الحالة', 'طُويت', '3 minutes', '1', fmtDateTime('2026-08-01T06:10:00.000Z'), '17'],
      ['تكرار بنفس الحالة', 'طُويت', '3 minutes', '1', fmtDateTime('2026-08-01T06:11:00.000Z'), '18'],
    ])
    expect(contents).not.toContain('same_state_duplicate')
    expect(contents).not.toContain('T05-CLEAN-ACTION-1')
  })

  it('states 45 folded duplicates on the existing "التكرارات المطوية" RowCount — never the stale 49', async () => {
    mount()
    await selectBatch(JULY_BATCH_ID)
    openTab(/التكرارات المطوية/)

    // `T05ImportConsole.tsx:239`'s `RowCount` already renders "محسوب عن {n} تكرار طُوي
    // إجمالاً …" (`DataTable.tsx:176-182`) — today `n = selected.duplicates`, a locally
    // fabricated count. Wired, `n` must be `CleaningSummary.duplicates_collapsed`
    // (`punch.ts:695`) = 45, not the file's 48 and not the stale, mis-parsed 49
    // (`gate.md:100`, PD-105).
    //
    // `elementsWithText` (defined above), not `screen.queryAllByText`: RowCount's number
    // sits inside a nested `<span class="num">`, so the regex form of `queryAllByText`
    // (which reads only an element's DIRECT text-node children) can never see "45" together
    // with the surrounding label — verified empirically while writing this file.
    await waitFor(() => {
      if (elementsWithText(/محسوب عن\s*45\s*تكرار طُوي/).length === 0) {
        throw new Error(
          'RowCount does not state 45 folded duplicates — CleaningSummary.duplicates_collapsed ' +
            'is not reaching the "التكرارات المطوية" tab',
        )
      }
    })
    expect(
      elementsWithText(/محسوب عن\s*49\s*تكرار طُوي/),
      'the stale, mis-parsed 49 (gate.md:100, PD-105) is on screen instead of the corrected 45',
    ).toHaveLength(0)
  })

  it('renders the quarantine tab from the server\'s queue, never buildReportFor\'s own random rows', async () => {
    mount()
    await selectBatch(FILO_BATCH_ID)
    openTab(/الصفوف المحجوزة/)

    // `T05ImportConsole.tsx:51-60`'s `buildReportFor` invents `بطاقة NNNN` rows from a seeded
    // PRNG today. Wired, the tab must show the SERVER's `quarantined` rows
    // (`CleaningReportResponse.quarantined`, `punch.ts:629-639`) — this badge (`TEJ999`) is
    // one this file made up, so its presence can only mean the server payload was read.
    await waitFor(() => {
      if (screen.queryAllByText(/TEJ999/).length === 0) {
        throw new Error(
          "the quarantine tab does not show the server's raw_badge (TEJ999) — it is still " +
            "rendering buildReportFor's own fabricated rows",
        )
      }
    })
    expect(screen.getByText('2026-08 · Contractors - Tejwal Housekeeping')).toBeTruthy()
    expect(
      document.querySelector('a[href="/attendance/review-queues?item=01REVIEWITEM0000000000001"]'),
    ).toBeTruthy()
  })

  it('offers the E-4 action only for unknown_badge and carries the badge, device and batch return path', async () => {
    const ambiguous = {
      ...QUARANTINED_PUNCH,
      punch: {
        ...QUARANTINED_PUNCH.punch,
        id: '01PUNCH00000000000AMBIGUOUS',
        raw_badge: 'TEJ998',
        resolution_reason: 'ambiguous_badge' as const,
      },
      review_item_id: '01REVIEWITEM0000000000002',
    } satisfies QuarantinedPunch
    const foreign = {
      ...QUARANTINED_PUNCH,
      punch: {
        ...QUARANTINED_PUNCH.punch,
        id: '01PUNCH00000000000FOREIGN2',
        raw_badge: 'TEJ997',
        resolution_reason: 'no_device' as const,
      },
      review_item_id: '01REVIEWITEM0000000000003',
    } satisfies QuarantinedPunch

    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([filoBatch()]) }))
    serveReports({
      [FILO_BATCH_ID]: {
        ...FILO_REPORT,
        quarantined: [QUARANTINED_PUNCH, ambiguous, foreign],
        quarantined_total_row_count: 3,
      },
    })
    mount()
    await selectBatch(FILO_BATCH_ID)
    openTab(/الصفوف المحجوزة/)

    const action = await waitFor(() => screen.getByRole('link', { name: 'ربط البطاقة بموظف' }))
    const destination = new URL(action.getAttribute('href') ?? '', 'http://tajwal.test')
    expect(destination.pathname).toBe('/employee/id-mapping')
    expect(destination.searchParams.get('badge')).toBe('TEJ999')
    expect(destination.searchParams.get('device')).toBe('ATR-DEV-01')
    expect(destination.searchParams.get('returnTo')).toBe(`/attendance/import?batch=${FILO_BATCH_ID}`)
    expect(screen.queryByRole('link', { name: 'ربط البطاقة بموظف' })?.closest('tr')?.textContent).toContain('TEJ999')
    expect(screen.queryAllByRole('link', { name: 'ربط البطاقة بموظف' })).toHaveLength(1)
    expect(screen.getByText('TEJ998')).toBeTruthy()
    expect(screen.getByText('TEJ997')).toBeTruthy()
  })

  it('hides the E-4 action when the current operator cannot open E-4', async () => {
    serve('GET', /^\/api\/auth\/me(?:\?|$)/, { body: { permissions: [] } })
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([filoBatch()]) }))
    serveReports({ [FILO_BATCH_ID]: FILO_REPORT })
    mount()
    await selectBatch(FILO_BATCH_ID)
    openTab(/الصفوف المحجوزة/)

    await waitFor(() => expect(screen.getByText('TEJ999')).toBeTruthy())
    expect(screen.queryByRole('link', { name: 'ربط البطاقة بموظف' })).toBeNull()
  })
})

describe('T-5 manual timesheet import (MA-5)', () => {
  it('uploads, maps, previews, confirms and renders stored row outcomes', async () => {
    const id = '01TIMESHEET000000000000001'
    serve('GET', /^\/api\/auth\/me(?:\?|$)/, () => ({
      body: t05Me(['attendance.attendance_record.manage', 'attendance.adjustment.create', 'audit.reason_code.read']),
    }))
    serve('GET', /^\/api\/reason-codes(?:\?|$)/, () => ({
      body: {
        rows: [{ id: 'RSNMA5DEFAULT000000000001', code: 'MA5_DEFAULT', name_ar: 'تصحيح الدوام', requires_note: false }],
        total_row_count: 1,
      },
    }))
    serve('POST', /^\/api\/attendance\/timesheet-imports$/, () => ({
      body: {
        id,
        file_name: 'كشف.csv',
        status: 'preview',
        headers: ['الرقم الوظيفي', 'التاريخ', 'دخول', 'خروج'],
        suggested_mapping: { 'الرقم الوظيفي': 'employee_number', التاريخ: 'date', دخول: 'in', خروج: 'out' },
        row_count: 2,
        expires_at: '2026-09-29T12:00:00.000Z',
      } satisfies TimesheetImportHeader,
    }))
    serve('PUT', new RegExp(`^/api/attendance/timesheet-imports/${id}/preview$`), () => ({
      body: {
        id,
        status: 'preview',
        counts: { rows: 2, create: 1, update: 1, unchanged: 0, reject: 0 },
        rows: [
          {
            row_no: 2, employee_number: '90001', employee_name: 'أحمد علي', entry_date: '2026-08-20',
            proposed: { in_at: '08:00', out_at: '16:00', seconds: 28_800 }, existing: null,
            verdict: 'create', error_codes: [], error_message_ar: null,
          },
          {
            row_no: 3, employee_number: '90002', employee_name: 'سالم حسن', entry_date: '2026-08-21',
            proposed: { in_at: null, out_at: null, seconds: 25_200 },
            existing: { id: '01ATTENDANCE0000000000001', source: 'يدوي', in_at: null, out_at: null, seconds: 18_000 },
            verdict: 'update', error_codes: [], error_message_ar: null,
          },
        ],
      } satisfies TimesheetImportPreview,
    }))
    serve('POST', new RegExp(`^/api/attendance/timesheet-imports/${id}/confirm$`), () => ({
      body: {
        id,
        status: 'confirmed',
        counts: { created: 1, updated: 1, unchanged: 0, rejected: 0, failed: 0 },
        rows: [
          { row_no: 2, outcome: 'created', code: null, attendance_record_id: '01ATTENDANCE0000000000002', entry_date: '2026-08-20' },
          { row_no: 3, outcome: 'updated', code: null, attendance_record_id: '01ATTENDANCE0000000000001', entry_date: '2026-08-21' },
        ],
      } satisfies TimesheetImportResult,
    }))

    mount()
    fireEvent.click(await screen.findByTestId('t5-timesheet-mode'))
    await screen.findByRole('option', { name: /تصحيح الدوام/ })
    const file = new File(['employee number,date,in,out\n90001,2026-08-20,08:00,16:00'], 'كشف.csv', { type: 'text/csv' })
    const fileInput = screen.getByTestId('t5-timesheet-file')
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: { 0: file, length: 1, item: (index: number) => (index === 0 ? file : null) },
    })
    fireEvent.change(fileInput)
    fireEvent.change(screen.getByTestId('t5-timesheet-reason'), { target: { value: 'RSNMA5DEFAULT000000000001' } })
    expect((screen.getByTestId('t5-timesheet-reason') as HTMLSelectElement).value).toBe('RSNMA5DEFAULT000000000001')
    fireEvent.click(screen.getByTestId('t5-timesheet-upload'))

    await waitFor(() => expect(callsTo('POST', /^\/api\/attendance\/timesheet-imports$/)).toHaveLength(1))
    await screen.findByText('ربط الأعمدة')
    expect((screen.getByTestId('t5-timesheet-map-employee_number') as HTMLSelectElement).value).toBe('الرقم الوظيفي')
    fireEvent.click(screen.getByTestId('t5-timesheet-preview'))
    expect(await screen.findByText('أحمد علي')).toBeTruthy()
    expect(screen.getByTestId('t5-timesheet-filter')).toBeTruthy()
    fireEvent.click(screen.getByTestId('t5-timesheet-confirm-open'))
    expect(screen.getByTestId('dialog-timesheet-confirm')).toBeTruthy()
    expect(screen.getByText(/المرفوضة لن تُكتب/)).toBeTruthy()
    fireEvent.click(screen.getByTestId('t5-timesheet-confirm'))
    expect(await screen.findByText('اكتمل الاستيراد')).toBeTruthy()
    expect(screen.getByTestId('t5-timesheet-results').textContent).toContain('تم الإنشاء')
    expect(screen.getByTestId('t5-timesheet-results').textContent).toContain('تم التحديث')
    expect(screen.getAllByRole('link', { name: 'فتح شهر الدوام' }).map((link) => link.getAttribute('href')))
      .toEqual(['/attendance/monthly-grid?month=2026-08', '/attendance/monthly-grid?month=2026-08'])
    expect(callsTo('POST', /^\/api\/attendance\/timesheet-imports$/)).toHaveLength(1)
    expect(callsTo('PUT', new RegExp(`/api/attendance/timesheet-imports/${id}/preview`))).toHaveLength(1)
    expect(callsTo('POST', new RegExp(`/api/attendance/timesheet-imports/${id}/confirm`))).toHaveLength(1)
  })
})

// ── FILO import shows the re-paired night shifts ────────────────────────────────────
// gate.md §3 item 2 (gate.md:134). Boundary: c4-filo-night-split.spec.ts (landed) owns the
// re-pairing mechanism itself; this file owns the operator-facing count only.

describe('FILO import shows the re-paired night shifts (gate.md:134)', () => {
  it('states 15 re-paired night shifts, sourced from CleaningSummary.filo_night_repairs', async () => {
    serve('GET', /^\/api\/imports(\?|$)/, () => ({ body: listOf([filoBatch()]) }))
    serveReports({ [FILO_BATCH_ID]: FILO_REPORT })

    mount()
    await selectBatch(FILO_BATCH_ID)

    // fixtures.spec.ts:194 (re-verified while writing this file, current as of P3-T03a):
    // `filoPairsBy('filo_night_repair')` has length 15 — the sixteenth of `FILO_AUG.pairs`
    // (fixtures.spec.ts:198) is TEJ465's `filo_row` noise pair (c2), never a repair, so this
    // file asserts 15 and does not assert 16's absence (16 = `pairs_created`, honestly, on
    // the same fixture — see the header's closing note).
    //
    // No existing tile carries `filo_night_repairs` by name (unlike `duplicates_collapsed`'s
    // RowCount, `T05ImportConsole.tsx:239`) — inventing one would brief P3-T16 with a UI
    // decision this file does not own, per the header's stated policy for `noise_pairs_
    // discarded`/`punch_events_already_present`. This is deliberately narrower than the
    // sibling 45 assertion above for that reason, but still requires the digit to render
    // through the design system's own number convention (CONVENTIONS §6 — "numbers through
    // <Num>/<Code>", both defined in `Num.tsx` and both setting `class="num"` — `Num.tsx:40`
    // and `Num.tsx:56` — same as `RowCount`, `DataTable.tsx:176-182`) rather than matching
    // any bare "15" text node in the document.
    await waitFor(() => {
      if (screen.queryAllByText('15', { selector: '.num' }).length === 0) {
        throw new Error(
          'no rendered number states 15 — CleaningSummary.filo_night_repairs (punch.ts:709) is not reaching the screen',
        )
      }
    })
  })
})

describe('T-5 import list pagination (§8)', () => {
  it('requests page=2 with the exact default limit and keeps totals over the full import set', async () => {
    const allBatches = Array.from({ length: 51 }, (_, index) =>
      julyBatch({
        id: `IMPORT-PAGE-${index + 1}`,
        source_file_key: `imports/IMPORT-PAGE-${index + 1}/page.xlsx`,
        source_file_name: `page-${index + 1}.xlsx`,
      }),
    )
    serve('GET', /^\/api\/imports(?:\?|$)/, () => {
      const request = new URL(String(calls.at(-1)?.url), 'http://localhost')
      const page = Number(request.searchParams.get('page') ?? '1')
      const limit = Number(request.searchParams.get('limit') ?? '50')
      return { body: listOf(allBatches.slice((page - 1) * limit, page * limit), allBatches) }
    })
    mount()

    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 1 من 2'))
    expect(
      callsTo('GET', /^\/api\/imports(?:\?|$)/).some((call) => new URL(call.url, 'http://localhost').search === '?page=1&limit=50'),
      'the import list did not use the exact default page window',
    ).toBe(true)
    expect(document.body.textContent ?? '').toContain('51')

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 2 من 2'))
    expect(
      callsTo('GET', /^\/api\/imports(?:\?|$)/).some((call) => new URL(call.url, 'http://localhost').search === '?page=2&limit=50'),
      'the import pager did not request page=2',
    ).toBe(true)
    // The batch is named by its source file (the names programme keeps batch ids off the table).
    await waitFor(() => expect(document.body.textContent ?? '').toContain('page-51.xlsx'))
  })
})
