import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENTS, SITES } from '@tajwal/seed-data'
import { listDailySheetsQuerySchema } from '@tajwal/contracts'
import type {
  DailySheetListRow,
  DailySheetPrintRow,
  DailySheetPrintView,
  DailySheetRow,
  DailySheetSignature,
  ListDailySheetsResponse,
} from '@tajwal/contracts'
import T09SignedSheet from '../../src/pages/attendance/T09SignedSheet'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { fmtDate } from '../../src/lib/format'

/**
 * T-9 «الكشف اليومي الموقَّع، مطبوعاً» — the signed artefact, not the signing act
 * (gate.md:138; docs/screens.md:107; spec.md:470; PD-145, DECISIONS.md:338).
 *
 * ## What this file is really guarding, and why it is red
 *
 * `T09SignedSheet.tsx` (345 lines, verified) is a LANDED PROTOTYPE, unwired. Both
 * signature blocks it renders come from two `useState(false)` booleans
 * (`supSigned`/`clientSigned`, T09SignedSheet.tsx:121,125) that start false on every
 * mount and move only when THIS SAME BROWSER SESSION clicks «توقيع الآن» and types a
 * name into the in-page modal (`confirmSign()`, T09SignedSheet.tsx:157-161). The table
 * above them is `buildSheetRows()` (T09SignedSheet.tsx:64-84), read straight from
 * `packages/seed-data` (CONVENTIONS §6's fallback), and `fetch` is never called at all.
 *
 * P3-T15 (tasks.md:95 — "Wire T-2, T-3, T-8, T-9 (touch) + sign-off") owns the wiring:
 * a `GET /daily-sheets/{id}/print` view replacing both. Every assertion below is
 * written against that FUTURE response — `DailySheetPrintView` (sync.ts:899-931) — so
 * it fails today for the prototype's real reason (no fetch is ever sent; the two
 * blocks read local click state that starts unsigned) and turns green untouched the
 * day P3-T15 lands, without asserting the prototype's current fetch-free behaviour as
 * if that were the target.
 *
 * gate.md §3 item 6's own list ends on this screen's one clause: **"T-9 prints with
 * both signature blocks (client pending)."** That parenthetical is the whole subject.
 * `sync.ts:155-157`'s doc comment on `DailySheetRow` says exactly why the client
 * columns exist in phase 3 at all even though phase 6 is what fills them: **"T-9 has
 * to render the second signature block as PENDING rather than as absent, because a
 * printed sheet with one signature block reads as a sheet that needs one signature."**
 * `sync.ts:893-897` restates it on `DailySheetPrintView` itself: **"BOTH SIGNATURE
 * BLOCKS ARE ALWAYS PRESENT, and throughout phase 3 the client one always has
 * `signed_at: null`."** Three things follow, and this file asserts all three:
 *
 *   1. Both blocks render.
 *   2. The pending client block is VISIBLY pending — dashed, "بانتظار التوقيع" —
 *      never blank, never absent, never the same appearance as a signed block.
 *   3. The supervisor's block carries WHO signed and WHEN, from the server's own
 *      `DailySheetSignature` (sync.ts:877-883), not from local click state.
 *
 * A printed, physically-signed sheet is also complete without interaction — no
 * hover-only content, no collapsed section, no "show more" — because nobody can
 * click a piece of paper. This file's last test asserts every fetched row renders
 * with nothing clicked between mount and the assertion.
 *
 * ## A brief citation this file does NOT repeat: spec.md §2.11 is not about T-9
 *
 * The task brief that produced this file named "spec.md sections 2.11 and 5" for
 * T-9. §2.11 (spec.md:357-359) is "Manual from-to entry" — third meeting §2.1, the
 * from/to shape of `POST /attendance/manual` — and says nothing about a signed
 * sheet or its print view; it is a stale/wrong citation and is not used here. The
 * two real sources are **spec.md:470** (§5, quoted above) and the DDL sketch at
 * **spec.md:185-191** (§1.3), whose own comment reads "FR-ATT-7 (T-2, T-9). Client
 * signature lands in phase 6 (portal). The print view is generated per client
 * template; PDF rendering is phase 8." Recorded here per this brief's own
 * instruction to verify and report every line reference rather than carry a stale
 * one forward silently.
 *
 * ## R-24 — the contract wins over spec §4/§5's prose, and every path starts `/api`
 *
 * `DailySheetPrintView` (`sync.ts:899-931`) is the only shape used below: `sheet`
 * (`DailySheetRow`, `sync.ts:159-177`), `template: {id, name_ar} | null` (asserted
 * `null` throughout phase 3 — no `daily_sheet_template` table exists in any phase;
 * P3-T03a's handoff §B.4 says so and `sync.ts:901`'s own comment agrees), `client` /
 * `site` / `department` as `{id, name_ar}`, `rows: DailySheetPrintRow[]`
 * (`sync.ts:833-870`), `totals: GridTotals & {...}` and `signatures: {supervisor,
 * client}` (`DailySheetSignature`, `sync.ts:877-883`). None of it is invented here.
 * `DailySheetPrintRow`'s own comment (`sync.ts:829-831`) says the prototype's
 * browser-computed `basic`/`ot`/`holiday` columns are DELETED once this payload
 * arrives ("a printed number the client invented is a number somebody will be asked
 * to defend in front of the client") — which is why this file never asserts on
 * those columns' VALUES, only on the two rows' identifying text (see the boundary
 * below). Every request below targets `/api/daily-sheets...` (CONVENTIONS §4).
 *
 * ## What "in a new tab" (spec.md:470) does and does not commit this file to
 *
 * spec.md:470 says T-9 opens "in a new tab." No document names the mechanism —
 * `window.open` on this same registered route, a dedicated print-only route, or
 * something else — and PD-145's own rule is to name a missing shape rather than
 * invent one a wiring lane must then guess at. This file commits to neither: it
 * mounts the ONE component that exists at the ONE registered path (`/attendance/
 * signed-sheet`, screens.ts:109) and asserts only that IT, eventually, asks the
 * server for the print view and renders what comes back — never when relative to a
 * click, and never through which literal browser tab.
 *
 * ## msw / the fetch stub (PD-164, DECISIONS.md:372; T03a handoff §A.6)
 *
 * `msw` is in no `package.json`. `fetch` is stubbed with `vi.stubGlobal`, exactly as
 * the landed page specs already do (`a09.spec.tsx`, `a12.spec.tsx`, `t02.spec.tsx`).
 * `T09SignedSheet.tsx` is imported directly; `app/src/api/sheets.ts` is P3-T15's file
 * and does not exist yet — importing it would break `pnpm typecheck` (handoff §B.4).
 * The list route (`GET /api/daily-sheets`) is served defensively, in case the
 * wiring resolves an id through it before asking for `/print` — but nothing below
 * asserts on that call directly, because no document names whether T-9 goes through
 * it at all (see "in a new tab" above); only `/{id}/print` is named as this screen's
 * own (task brief; PD-145, DECISIONS.md:338).
 *
 * ## Golden numbers
 *
 * `CLIENTS`/`SITES` from `@tajwal/seed-data` supply the DEFAULT client/site/
 * department the prototype itself opens on (`CL-02` / JPMC / its first department —
 * T09SignedSheet.tsx:21-22,117-118) so the mocked response describes the same
 * (site, department, date) the screen actually shows without any control being
 * touched. Every OTHER value in the mocked `DailySheetPrintView` below — the sheet
 * id, the supervisor's name and signed instant, the two print rows' names and job
 * numbers — is an OPAQUE FIXTURE VALUE for the mocked response, the same convention
 * `a09.spec.tsx`'s `01RULESET...` ids and `t02.spec.tsx`'s `SUGGESTED_HOURS =
 * '10.75'` use: not a business number, chosen only so its appearance on screen can
 * be explained by nothing except this file's mock being read. The supervisor's name
 * (`أمل الزيود`) is additionally verified absent from `packages/seed-data` and from
 * `USERS`'s fallback (`م. خلدون المجالي`, T09SignedSheet.tsx:122) — the one name the
 * prototype could produce on its own for this default (site, department) pair,
 * since no seeded user has both `role: 'مشرف موقع'` and `site: 'الفوسفات — الشيدية'`
 * (`packages/seed-data/src/core.ts:196-203`) — so its appearance can only be
 * explained by the mocked fetch actually being read, never by the local fallback.
 *
 * ## The boundary — what this file does not re-prove
 *
 * `t02.spec.tsx` (landed, wave 10) owns the SIGNING ACT and the DS-59 lock it
 * produces — `POST /daily-sheets/{id}/sign`, the Idempotency-Key, and the "مقفل"
 * badge appearing only once the server confirms it. This file starts from a sheet
 * that is ALREADY signed by the supervisor with the client still pending — the
 * business state gate.md:138 names — and asserts only how the PRINT VIEW represents
 * that state; it never opens T-9's own sign modal and never asserts a POST. `t01`
 * owns the T-1 grid's own INV-7 blank-vs-zero rendering of a payable cell; this file
 * never asserts on `DailySheetPrintRow.hours`/`basic`/etc.'s VALUES, only that a
 * row's identifying text (`name_ar`, `job_no`) came from the server. Exactly which
 * columns the wired table shows is left open on purpose — see `sync.ts:829-831`
 * above — because the prototype's own `basic`/`ot`/`holiday` computation is deleted
 * by the same payload this file mocks, and asserting a specific replacement column
 * set would be inventing a shape nothing names. This file does not assert the exact
 * query T-9 sends to resolve a sheet id (no document names one — see "in a new tab"
 * above), and it never calls `window.print` or asserts on it (a browser API jsdom
 * does not implement meaningfully; DS-59/the lock itself belongs to `t02`).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T9 = screenDef('T-9')

// A generic guard whose narrowing lives in the RETURN TYPE (`T`, not `T | undefined`), so it
// survives into every function body below — unlike the equivalent `if (!x) throw` block this
// replaced, whose narrowing TypeScript forgets the moment `x` is read inside a function
// declared further down the file (TS18048, caught only by `tsc -b`, never by vitest's
// type-stripping transpile). A plain generic function is erasable, so `erasableSyntaxOnly`
// (app/tsconfig.app.json) does not object to it.
function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message)
  return value
}

// ── the default (client, site, department, date) the prototype itself opens on ─────────────
// T09SignedSheet.tsx:21 (DEFAULT_CLIENT_ID) and :24-26,117 (`siteForClient`: the site whose
// OWN `client` field matches the selected client id — never a hand-typed site id) and :118
// (dept = site.departments[0]) — computed here from the same seed-data module the component
// reads, via the SAME derivation the component itself uses, so a future change to
// CLIENTS/SITES cannot silently leave this file describing a (site, department) pair the
// screen no longer defaults to.
const JPMC_CLIENT = required(
  CLIENTS.find((c) => c.id === 'CL-02'),
  't09.spec.tsx expected CL-02 in packages/seed-data — T09SignedSheet.tsx:21\'s own default ' +
    'client id no longer resolves; this fixture needs a different client',
)
const JPMC_SITE = required(
  SITES.find((s) => s.client === JPMC_CLIENT.id),
  `t09.spec.tsx expected a site with client ${JPMC_CLIENT.id} in packages/seed-data — ` +
    'T09SignedSheet.tsx:24-26\'s own siteForClient(...) would fall back to SITES[0] instead; ' +
    'this fixture needs a different client/site',
)
const DEFAULT_DEPARTMENT = required(
  JPMC_SITE.departments[0],
  `${JPMC_SITE.id} (packages/seed-data) has no departments — T09SignedSheet.tsx:118 would crash too`,
)
const SHEET_DATE = '2026-08-18' // T09SignedSheet.tsx:22

// ── the fixture: a sheet already signed by the supervisor, client pending ──────────────────
// (opaque values for the mocked response — see "Golden numbers" above).

const SHEET_ID = 'DS-PRINT-TEST-1'
const SUPERVISOR_NAME_AR = 'أمل الزيود'
// NEVER asserted below (only reaches the mock body) — it happens to be byte-identical to the
// prototype's own hardcoded `supTitle` default (T09SignedSheet.tsx:123). Harmless today, but
// a future assertion against this constant would be reachable by two mechanisms at once and
// would need a different, seed-data-absent value the way SUPERVISOR_NAME_AR already is.
const SUPERVISOR_TITLE_AR = 'مشرف موقع — تجوال'
/** Three days after the sheet's own date, at NOON UTC — deliberately NOT equal to
 *  `SHEET_DATE`, so a rendering that merely echoes the sheet's date (T09SignedSheet.tsx:97's
 *  current behaviour, `fmtDate(date)` where `date` is the SHEET date, not a signature's own
 *  `signed_at`) is distinguishable from one that reads `DailySheetSignature.signed_at`. Noon
 *  UTC and a 3-day gap (not a same-day offset) make the local CALENDAR DATE that `fmtDate`
 *  reads (lib/format.ts:34-39 uses `Date#getDate()`, i.e. the RUNNER's local time zone) land
 *  on 2026-08-21 for every zone from UTC-12 to UTC+14 — so this guard cannot go vacuous by
 *  coincidentally re-agreeing with `SHEET_DATE` on a CI runner outside +03:00. */
const SUPERVISOR_SIGNED_AT = '2026-08-21T12:00:00Z'

const supervisorSignature: DailySheetSignature = {
  party: 'supervisor',
  signed_by: 'USER-TEST-SUPERVISOR-1',
  signed_by_name_ar: SUPERVISOR_NAME_AR,
  signed_by_title_ar: SUPERVISOR_TITLE_AR,
  signed_at: SUPERVISOR_SIGNED_AT,
}

/** sync.ts:893-897 — throughout phase 3 the client signature is ALWAYS pending; phase 6 is
 *  the portal that fills it. `signed_at === null` IS the pending state (sync.ts:872-876) —
 *  there is no third "pending" literal to check against. */
const clientSignaturePending: DailySheetSignature = {
  party: 'client',
  signed_by: null,
  signed_by_name_ar: null,
  signed_by_title_ar: null,
  signed_at: null,
}

/**
 * Four rows, opaque fixture identities (see "Golden numbers"). `basic`/`ot_authorised`/
 * `ot_unauthorised`/`rest`/`holiday` are phase 4's and null until it lands (sync.ts:817-818) —
 * this file never reads them (see the boundary above).
 *
 * ## ONE ROW PER PRINT SHAPE (PD-673 R1 / R9, §16, §20)
 *
 * The four rows are chosen so each printing branch has its own row and no branch can be
 * satisfied by another row's fixture:
 *
 *   · **PRN-01 — SPLIT DAY, TWO SEGMENTS, TWO ORIGINS.** `in_at`/`out_at` are the MIN/MAX
 *     pair (`06:00`/`18:00`) — deliberately WIDER than either segment, because that is
 *     precisely the defect: a screen still rendering the scalars prints «06:00 – 18:00»
 *     and invents four hours nobody worked. The two segments carry DIFFERENT origins
 *     (`device`, `supervisor_typed`), so a screen reading the day-level `source` (one flag
 *     for the whole row) cannot pass by accident.
 *   · **PRN-02 — AN OVERNIGHT SEGMENT + AN ADJUSTMENT.** `crosses_midnight` on the SEGMENT
 *     (the per-segment flag R1 added) and on the legacy row field, plus `adjusted: true` with
 *     a note — so «ينتهي في اليوم التالي» and the adjustment line are each reachable.
 *   · **PRN-03 — FIXED-PAY EXEMPT (R9).** No record, no segments, `contract_exempt: true`. The
 *     blank-cell defect: with no segments and no record, every other branch here prints «—».
 *   · **PRN-04 — LEGACY TOTALS-ONLY.** A record, `hours`, and NO clocks and NO segments —
 *     the only shape «بلا أوقات» describes (R4).
 *   · **PRN-05 — AN ABSENCE.** NO record, `hours: null`, `kind: 'غياب'`. This row exists for
 *     one reason: PRN-04 and PRN-05 are BOTH «a row with no segments and no clocks», and only
 *     the record's existence tells them apart. Without it, a screen that printed «بلا أوقات»
 *     for every empty cell would satisfy every other row in this file and still be wrong — an
 *     absent worker is not a legacy capture, and the two demand different actions from the
 *     signer (PD-325: «an empty pair with no explanation reads as data that went missing»).
 */
const PRINT_ROWS: readonly DailySheetPrintRow[] = [
  {
    employment_contract_id: 'CNT-PRINT-TEST-1',
    person_id: 'PERSON-PRINT-TEST-1',
    job_no: 'PRN-01',
    name_ar: 'رشا الحوامدة',
    job_title_ar: 'عامل تعدين',
    kind: 'عمل',
    hours: '8.0',
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    // MIN in / MAX out over BOTH segments — the pair that must NOT be what the paper prints.
    in_at: '06:00',
    out_at: '18:00',
    crosses_midnight: false,
    segments: [
      { in_at: '08:00', out_at: '12:00', origin: 'device', crosses_midnight: false },
      { in_at: '14:00', out_at: '18:00', origin: 'supervisor_typed', crosses_midnight: false },
    ],
    contract_exempt: false,
    source: 'آلي',
    adjusted: false,
    out_of_roster: false,
    stale_reference: false,
    note: null,
    record_id: 'REC-PRINT-TEST-1',
  },
  {
    employment_contract_id: 'CNT-PRINT-TEST-2',
    person_id: 'PERSON-PRINT-TEST-2',
    job_no: 'PRN-02',
    name_ar: 'هيثم الروسان',
    job_title_ar: 'مشغّل معدات',
    kind: 'عمل',
    hours: '12.0',
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    in_at: '18:01',
    out_at: '06:03',
    crosses_midnight: true,
    segments: [{ in_at: '18:01', out_at: '06:03', origin: 'device_repaired', crosses_midnight: true }],
    contract_exempt: false,
    source: 'مصلح',
    adjusted: true,
    out_of_roster: false,
    stale_reference: false,
    note: 'إصلاح بصمة المخرج',
    record_id: 'REC-PRINT-TEST-2',
  },
  {
    employment_contract_id: 'CNT-PRINT-TEST-3',
    person_id: 'PERSON-PRINT-TEST-3',
    job_no: 'PRN-03',
    name_ar: 'خالد الدباغ',
    job_title_ar: 'مسؤول مستودع',
    kind: 'عمل',
    hours: null,
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    in_at: null,
    out_at: null,
    crosses_midnight: false,
    // R9: an exempt contract needs no segments, so `[]` is CORRECT here, not missing data.
    segments: [],
    contract_exempt: true,
    source: null,
    adjusted: false,
    out_of_roster: false,
    stale_reference: false,
    note: null,
    record_id: null,
  },
  {
    employment_contract_id: 'CNT-PRINT-TEST-4',
    person_id: 'PERSON-PRINT-TEST-4',
    job_no: 'PRN-04',
    name_ar: 'سعاد النابلسي',
    job_title_ar: 'عاملة نظافة',
    kind: 'عمل',
    hours: '8.0',
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    in_at: null,
    out_at: null,
    crosses_midnight: false,
    segments: [],
    contract_exempt: false,
    source: 'آلي',
    adjusted: false,
    out_of_roster: false,
    stale_reference: false,
    note: null,
    record_id: 'REC-PRINT-TEST-4',
  },
  {
    employment_contract_id: 'CNT-PRINT-TEST-5',
    person_id: 'PERSON-PRINT-TEST-5',
    job_no: 'PRN-05',
    name_ar: 'أسامة حدّاد',
    job_title_ar: 'حارس أمن',
    kind: 'غياب',
    hours: null,
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    in_at: null,
    out_at: null,
    crosses_midnight: false,
    segments: [],
    contract_exempt: false,
    source: null,
    adjusted: false,
    out_of_roster: false,
    stale_reference: false,
    note: null,
    record_id: null,
  },
]

const PRINT_TOTALS: DailySheetPrintView['totals'] = {
  // 8.0 + 12.0 + 8.0 across the three rows that carry a record; PRN-03 (exempt) and nothing
  // else contributes. A DISPLAY STRING, never a float the app divides — CONVENTIONS §6.
  actual: '28.0',
  matloub: null,
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
  // THREE of the FIVE people present, and the difference is load-bearing rather than
  // convenient: PRN-03 is the fixed-pay exempt row and PRN-05 the absence, neither of which
  // carries a record, so the server's headcount walk (`daily-sheet.service.ts`: `record &&
  // payable_seconds !== 0`) counts neither. So «عدد العاملين الحاضرين» (3) and «عدد العقود»
  // (5) differ, and a screen that swapped the two — the mistake a fixture whose rows all
  // agree cannot catch — is caught here.
  headcount_present: 3,
  absent_count: 1, // PRN-05, on a work day with no record.
  exception_count: 1, // PRN-02's adjustment.
}

function buildSheetRow(id: string): DailySheetRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    site_id: JPMC_SITE.id,
    department_id: DEFAULT_DEPARTMENT,
    sheet_date: SHEET_DATE,
    template_id: null, // sync.ts:901,165-167; no daily_sheet_template table in any phase
    status: 'supervisor_signed',
    supervisor_signed_by: supervisorSignature.signed_by,
    supervisor_signed_at: supervisorSignature.signed_at,
    client_signed_by: null,
    client_signed_at: null,
    document_key: null,
    note: null,
    created_at: '2026-08-18T05:00:00+03:00',
    updated_at: SUPERVISOR_SIGNED_AT,
  }
}

/** Served defensively — see the msw/fetch-stub note above for why nothing asserts on it. */
function buildListResponse(id: string, count = 1): ListDailySheetsResponse {
  const rows: DailySheetListRow[] = Array.from({ length: count }, (_, index) => {
    const rowId = index === 0 ? id : `DS-PAGE-${index + 1}`
    return {
      ...buildSheetRow(rowId),
      department_name_ar: DEFAULT_DEPARTMENT,
      site_name_ar: JPMC_SITE.name,
      headcount: PRINT_ROWS.length,
      actual: { seconds: 72_000 }, // 20h — CONVENTIONS §3: durations are integer seconds
      exception_count: 0,
      open_queue_item_count: 0,
      signed_offline: false,
    }
  })
  return {
    rows,
    total_row_count: count,
    totals: {
      by_status: { open: 0, supervisor_signed: 1, client_signed: 0, locked: 0 },
      headcount: PRINT_ROWS.length,
      actual: { seconds: 72_000 },
      exception_count: 0,
    },
  }
}

function buildPrintView(id: string): DailySheetPrintView {
  return {
    sheet: buildSheetRow(id),
    template: null, // asserted null throughout phase 3 — see the R-24 note above
    client: { id: JPMC_CLIENT.id, name_ar: JPMC_CLIENT.name },
    site: { id: JPMC_SITE.id, name_ar: JPMC_SITE.name },
    department: { id: DEFAULT_DEPARTMENT, name_ar: DEFAULT_DEPARTMENT },
    rows: PRINT_ROWS,
    total_row_count: PRINT_ROWS.length,
    totals: PRINT_TOTALS,
    signatures: { supervisor: supervisorSignature, client: clientSignaturePending },
    generated_at: '2026-08-19T08:11:00+03:00',
  }
}

// ── the fetch stub (PD-164 / T03a handoff §A.6 — no msw, built here, matching a09/a12/t02) ──

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string }> = []
let fetchMock: ReturnType<typeof vi.fn>

/** Later registrations win, so one test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match) : route.reply
      // A response FACTORY, not a shared Response object — a body stream can be consumed
      // once (`app/test/api-client.spec.ts`), and the print route is meant to be readable
      // on every render, not only the first.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this test answers that request — surfaced as an envelope in the failure
    // message rather than thrown, exactly as a09.spec.tsx's/t02.spec.tsx's fallback does.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t09.spec.tsx has no route for ${method} ${url}`,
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
      <MemoryRouter initialEntries={[T9.path]}>
        <T09SignedSheet screen={T9} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** This screen's own endpoint (task brief; PD-145, DECISIONS.md:338) — see the "in a new
 *  tab" note above for why no exact query string is asserted. */
const PRINT_PATTERN = /^\/api\/daily-sheets\/([^/?]+)\/print(?:\?.*)?$/
const LIST_PATTERN = /^\/api\/daily-sheets(?:\?.*)?$/

/**
 * THE ONE MUTATING-REQUEST VALIDATOR (PD-164; house rule for every lane's page spec).
 *
 * T-9 ISSUES NO MUTATION — it is the signed artefact, not the signing act, so there is no
 * POST body to validate here (`t02.spec.tsx` owns that one). What it DOES send is a LIST
 * QUERY, and the schema for that is `listDailySheetsQuerySchema` (sync.ts) — including its
 * own `superRefine`, which is the part worth having: a query carrying BOTH `date` and
 * `from_date`/`to_date` is refused with 422 by the server, and a stub that answered it 200
 * would let a screen emit a request the real route rejects and still look green here.
 *
 * So the stub parses the query the way the controller does and answers the SAME 422 envelope
 * when it does not parse. Anything the screen sends that the contract forbids is a test
 * failure with the server's own wording, not a green run on a fiction.
 */
function serveListValidated(count = 1) {
  serve('GET', LIST_PATTERN, (match) => {
    const params = Object.fromEntries(new URL(match[0], 'http://localhost').searchParams)
    const parsed = listDailySheetsQuerySchema.safeParse(params)
    if (!parsed.success) {
      return {
        status: 422,
        body: {
          code: 'ValidationFailed',
          message_ar: 'طلب غير صالح',
          message_en: `t09.spec.tsx: the list query is not a valid ListDailySheetsQuery — ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')}`,
          details: { issues: parsed.error.issues },
          trace_id: 't09-spec-invalid-query',
        },
      }
    }
    return { body: buildListResponse(SHEET_ID, count) }
  })
}

function serveSignedSheet(count = 1) {
  serveListValidated(count)
  serve('GET', PRINT_PATTERN, (match) => ({ body: buildPrintView(match[1] ?? SHEET_ID) }))
}

async function waitForPrintRequest() {
  return (
    await waitFor(() => {
      const printCalls = callsTo('GET', PRINT_PATTERN)
      if (printCalls.length === 0) {
        throw new Error(
          'T-9 never asked GET /api/daily-sheets/{id}/print (spec.md:470; PD-145, ' +
            'DECISIONS.md:338) — T09SignedSheet.tsx still builds the sheet from ' +
            'buildSheetRows() over packages/seed-data (T09SignedSheet.tsx:64-84,143), and ' +
            'both signature blocks read local booleans that start false and move only on a ' +
            'click inside this same session (T09SignedSheet.tsx:121,125,157-161)',
        )
      }
      return printCalls
    })
  )[0]!
}

/** The wrapping styled block for a signature heading (T09SignedSheet.tsx:86-112's
 *  `SignatureBlock`: the heading `<div>` is the sole content of the styled outer `<div>`). */
function blockFor(heading: string): HTMLElement {
  const el = screen.getByText(heading).parentElement
  if (!el) throw new Error(`the "${heading}" heading has no wrapping signature block`)
  return el
}

// ── 1. the fetch itself (spec.md:470; PD-145) ───────────────────────────────────────────────

describe('T-9 fetches the printed sheet from the server, never recomputes it locally', () => {
  it('asks GET /api/daily-sheets/{id}/print for a DailySheetPrintView (sync.ts:899-931)', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintRequest()
  })
})

// ── 2. both signature blocks, from the server (gate.md:138; sync.ts:155-157,893-897) ───────

describe('T-9 prints both signature blocks from DailySheetPrintView.signatures, never from local click state', () => {
  it('shows the supervisor block already signed — who and when — from the server, before any click', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintRequest()

    // The name is an opaque fixture value verified absent from packages/seed-data and from
    // the prototype's own fallback (see "Golden numbers" above) — its only possible source
    // is the mocked response. `confirmSign()` (T09SignedSheet.tsx:157-161), the ONLY other
    // path that ever sets a signed name, has not been called by anything in this test.
    await waitFor(() => {
      if (screen.queryAllByText(SUPERVISOR_NAME_AR).length === 0) {
        throw new Error(
          `the supervisor block never shows the server's own signatory ("${SUPERVISOR_NAME_AR}") ` +
            '— T09SignedSheet.tsx renders supName/supTitle from local state that starts ' +
            'unsigned (T09SignedSheet.tsx:121-123) and is never read from a fetched print view',
        )
      }
    })

    const block = blockFor('تجوال — المشرف المسؤول')
    // T09SignedSheet.tsx:90 — signed vs unsigned is a real style switch, not only a text
    // difference: unsigned carries 'border-slate-300 border-dashed'; signed does not.
    expect(
      block.className,
      'the supervisor block still carries the UNSIGNED dashed style even though the ' +
        'server reports it signed',
    ).not.toMatch(/border-dashed/)
    expect(
      within(block).queryAllByText(SUPERVISOR_NAME_AR),
      'the supervisor name does not render inside the supervisor block itself',
    ).not.toHaveLength(0)

    // gate.md:138 — "both signature blocks": WHO signed is only half of it; WHEN matters as
    // much. `fmtDate` is the app's own formatter (lib/format.ts:34-39) — calling it here
    // computes the expected string rather than hand-typing a format that could drift, the
    // same discipline t02.spec.tsx applies to buildGridRows().
    const expectedDate = fmtDate(SUPERVISOR_SIGNED_AT)
    expect(
      within(block).queryAllByText(expectedDate),
      `the supervisor's signed date ("${expectedDate}", from DailySheetSignature.signed_at, ` +
        "sync.ts:877-883) never renders inside the supervisor block — SignatureBlock's date " +
        "line (T09SignedSheet.tsx:97) prints the SHEET's own date, never a signature's own " +
        '`signed_at`, until the fetched payload replaces it',
    ).not.toHaveLength(0)
  })

  it('shows the client block distinctly PENDING — not blank, not absent, not the same appearance as the signed block', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintRequest()

    // Read the print view AFTER the fetch has actually been consumed (the supervisor name
    // appearing is the proof, per the test above), so a coincidental "both start unsigned"
    // default is not mistaken for the server-driven state under test.
    await waitFor(() => {
      if (screen.queryAllByText(SUPERVISOR_NAME_AR).length === 0) {
        throw new Error('the print view has not rendered yet — see the previous test for why')
      }
    })

    const block = blockFor('العميل — المفوَّض بالاعتماد')
    // sync.ts:893-897 — "renders PENDING — the dashed rule, «بانتظار التوقيع»" — not blank,
    // not absent, and not styled like the (now-signed) supervisor block above.
    expect(
      block.className,
      'the client block does not read as pending (no dashed border) even though ' +
        'DailySheetSignature.signed_at is null for it',
    ).toMatch(/border-dashed/)
    expect(
      within(block).queryAllByText('بانتظار التوقيع'),
      'the client block is blank rather than visibly marked pending',
    ).not.toHaveLength(0)
    // And it must carry NO signed-at line at all — the one thing that WOULD make it
    // indistinguishable from a signed block if it leaked in by accident.
    expect(
      within(block).queryAllByText(/تاريخ التوقيع/),
      'the pending client block carries a "تاريخ التوقيع" line — it must have none',
    ).toHaveLength(0)
  })
})

// ── 3. print completeness — every fetched row, no interaction (a printed page has no "show more") ──

describe('T-9 prints every fetched row at once, with nothing clicked between mount and the page', () => {
  it('prints the source legend with the repaired-punch source and every existing source', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintRequest()
    await waitFor(() => {
      if (screen.queryAllByText(SUPERVISOR_NAME_AR).length === 0) throw new Error('the print view has not rendered yet')
    })
    const body = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(body).toContain('آلي = تسجيل الجهاز')
    expect(body).toContain('مصلح = مُصلَح من بصمة')
    expect(body).toContain('يدوي = إدخال المشرف')
    expect(body).toContain('مقترح = تعبئة من المقترح')
    expect(body).toContain('مرحّل = من كشف سابق')
  })

  it('prints the headcount from totals.headcount_present, never the contract row count', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintRequest()
    await waitFor(() => {
      if (screen.queryAllByText(SUPERVISOR_NAME_AR).length === 0) throw new Error('the print view has not rendered yet')
    })
    const body = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(body, 'the headcount line must state totals.headcount_present (3), not total_row_count (5)').toMatch(
      /عدد العاملين الحاضرين:?\s*3\b/,
    )
    expect(body, 'the contract count must be stated separately as عدد العقود (5)').toMatch(/عدد العقود:?\s*5\b/)
  })

  it('renders every row of the fetched DailySheetPrintView', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintRequest()

    for (const row of PRINT_ROWS) {
      await waitFor(() => {
        if (screen.queryAllByText(row.name_ar).length === 0) {
          throw new Error(
            `row "${row.name_ar}" (job #${row.job_no}) from the fetched print view never ` +
              'renders — T09SignedSheet.tsx still builds its table from buildSheetRows() ' +
              "over packages/seed-data (T09SignedSheet.tsx:64-84,143), not from the server's " +
              'own `rows`',
          )
        }
      })
    }
  })
})

// ── 4. PD-673 R1/R9 — the printed TIMES are segments, and the three empty shapes are three words ──

/**
 * T-9's selectors, MIRRORED from the page's own local `const T9` (T09SignedSheet.tsx).
 *
 * `app/src/testids.ts` has no `t9` block and that file is not this slice's to edit, so the
 * page declares its own block — which means these VALUES ARE PINNED TWICE, and a rename on
 * either side turns these tests red rather than silently detached. `t02.spec.tsx` imports
 * `TESTIDS` instead and does not have that hazard; when T-9's block lands in `testids.ts`,
 * both copies should collapse into it. That is a deliberate, visible duplication and not an
 * oversight.
 */
const T9_IDS = {
  row: 't9-row',
  segment: 't9-segment',
  exempt: 't9-exempt',
  legacyNoTimes: 't9-legacy-no-times',
  absent: 't9-absent',
  adjustment: 't9-adjustment',
} as const

function rowOf(jobNo: string): HTMLElement {
  return screen.getByTestId(`${T9_IDS.row}-${jobNo}`)
}

function timesCellOf(jobNo: string): HTMLElement {
  return within(rowOf(jobNo)).getByTestId(`${T9_IDS.row}-${jobNo}-cell-times`)
}

/** Waits for the fetched print view to have painted, then returns nothing. */
async function waitForPrintView() {
  await waitForPrintRequest()
  await waitFor(() => {
    if (screen.queryAllByText(SUPERVISOR_NAME_AR).length === 0) throw new Error('the print view has not rendered yet')
  })
}

describe('PD-673 R1 — a split day prints EVERY segment on its own line, each with its origin', () => {
  it('prints both segments of the split day with their own clocks and their own origin words', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintView()

    const lines = within(timesCellOf('PRN-01')).getAllByTestId(T9_IDS.segment)
    expect(
      lines,
      'PRN-01 carries TWO effective segments (PD-673 R1) and a split day prints one line each — ' +
        'this screen still renders the single in_at/out_at pair, so the 14:00–18:00 interval ' +
        'never reaches the paper and the signer is asked to vouch for a continuous day',
    ).toHaveLength(2)

    // Each line is `HH:mm – HH:mm · <origin>`: both clocks of that segment and WHO vouched.
    expect(lines[0]!.textContent?.replace(/\s+/g, ' ')).toContain('08:00 – 12:00')
    expect(lines[0]!.textContent).toContain('من الجهاز') // origin `device`
    expect(lines[1]!.textContent?.replace(/\s+/g, ' ')).toContain('14:00 – 18:00')
    expect(lines[1]!.textContent).toContain('يدوي') // origin `supervisor_typed`

    // AND the invented pair must not appear anywhere on the sheet: `in_at`/`out_at` are the
    // MIN/MAX over both segments (06:00/18:00), so printing them states four worked hours
    // that nobody worked. This is the defect the whole slice exists for.
    expect(
      lines.map((line) => line.textContent ?? '').join(' '),
      'the MIN/MAX pair (06:00 – 18:00) is on the paper — that interval covers the split break',
    ).not.toContain('06:00 – 18:00')
  })

  it('labels the roster-suggestion origin in words, never by its enum key', async () => {
    // A fifth row, served only here, carrying the one origin the default fixture does not:
    // `roster_suggestion_accepted`. D2's own point (study §10) is that «مقترح» is NOT device
    // evidence, so the label has to say a supervisor accepted it.
    serve('GET', PRINT_PATTERN, (match) => ({
      body: {
        ...buildPrintView(match[1] ?? SHEET_ID),
        rows: [
          {
            ...PRINT_ROWS[0]!,
            segments: [
              { in_at: '07:00', out_at: '11:00', origin: 'roster_suggestion_accepted', crosses_midnight: false },
            ],
          },
        ],
        total_row_count: 1,
      },
    }))
    serveListValidated()
    mount()
    await waitForPrintView()

    const line = within(timesCellOf('PRN-01')).getByTestId(T9_IDS.segment)
    expect(line.textContent, 'the accepted-roster-suggestion origin is not named in Arabic').toContain(
      'مقترح من الروستر — اعتمده المشرف',
    )
    // The closed-list key must never reach the paper — nor the server's own English words.
    for (const internal of ['roster_suggestion_accepted', 'supervisor_typed', 'device_repaired']) {
      expect(
        document.body.textContent,
        `"${internal}" is internal vocabulary printed on a sheet a client signs`,
      ).not.toContain(internal)
    }
  })

  it('marks an overnight segment as ending the next day, in words', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintView()

    const line = within(timesCellOf('PRN-02')).getByTestId(T9_IDS.segment)
    expect(line.textContent?.replace(/\s+/g, ' ')).toContain('18:01 – 06:03')
    expect(
      line.textContent,
      'a segment that ends on the next calendar day (BR-5) prints six hours on the wrong day\'s ' +
        'paper with no mark, so the signer cannot tell it from an 18:01–06:03 shift that ended today',
    ).toContain('ينتهي في اليوم التالي')
  })

  it('prints the adjustment as its own labelled line, never folded into a clock', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintView()

    const adjustment = within(rowOf('PRN-02')).getByTestId(T9_IDS.adjustment)
    expect(adjustment.textContent, '§2.8\'s adjustment is not named as one on the paper').toContain('تسوية')
    expect(adjustment.textContent, 'the adjustment\'s own note never reaches the sheet').toContain(
      'إصلاح بصمة المخرج',
    )
    // It is NOT a segment: the row has exactly one segment and the adjustment is not it.
    expect(within(timesCellOf('PRN-02')).getAllByTestId(T9_IDS.segment)).toHaveLength(1)
    expect(
      within(timesCellOf('PRN-02')).queryAllByTestId(T9_IDS.adjustment),
      'the adjustment note renders inside the TIMES cell as though it were a segment',
    ).toHaveLength(0)
  })
})

describe('PD-673 R9 — a fixed-pay exempt contract prints «معفى من البصمة», never a blank cell', () => {
  it('names the exemption on the exempt row, which carries no record and no segments', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintView()

    const cell = timesCellOf('PRN-03')
    expect(
      within(cell).getByTestId(T9_IDS.exempt).textContent,
      'the fixed-pay exempt row prints no explanation — it has no record and no segments by ' +
        'definition (§12.0), so it renders as the same empty cell an absent worker gets, and a ' +
        'blank cell in a signed sheet is a claim that nobody checked (PD-325)',
    ).toBe('معفى من البصمة')
    // …and it must NOT be described as a legacy totals-only capture: that row HAS a record.
    expect(
      within(cell).queryAllByTestId(T9_IDS.legacyNoTimes),
      'the exempt row is described as «بلا أوقات» — it has no record at all, so it is not a legacy totals-only day',
    ).toHaveLength(0)
    expect(
      within(cell).queryAllByTestId(T9_IDS.absent),
      'the exempt row renders as a bare «—» (nothing to print) instead of naming its exemption',
    ).toHaveLength(0)
  })
})

describe('PD-673 R4 — «بلا أوقات» belongs to the legacy totals-only row and to nothing else', () => {
  it('says «بلا أوقات» only for the row that has a record and no clocks', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintView()

    expect(
      within(timesCellOf('PRN-04')).getByTestId(T9_IDS.legacyNoTimes).textContent,
      'a record carrying totals and no instants (R4\'s legacy shape) does not say so',
    ).toBe('بلا أوقات')

    // The word is a claim about a SPECIFIC shape. On a row that has segments it is a lie
    // (hours exist), on an exempt row it is a different lie (no record exists), and on an
    // ABSENCE it is the lie this assertion exists for: an absent worker is not a legacy
    // totals-only capture, and the day kind beside his name already says why.
    expect(
      within(timesCellOf('PRN-01')).queryAllByTestId(T9_IDS.legacyNoTimes),
      'a row with effective segments is labelled «بلا أوقات» — it has no times to print',
    ).toHaveLength(0)
    expect(
      within(timesCellOf('PRN-03')).queryAllByTestId(T9_IDS.legacyNoTimes),
      'the exempt row is labelled «بلا أوقات» — see the R9 test above',
    ).toHaveLength(0)
    expect(
      within(timesCellOf('PRN-05')).queryAllByTestId(T9_IDS.legacyNoTimes),
      'the ABSENCE (PRN-05, no record at all) is labelled «بلا أوقات» — there is no record to ' +
        'be totals-only, and «غياب» already says the day; a paper that says «بلا أوقات» here ' +
        'asks the signer to chase a record that was never made',
    ).toHaveLength(0)
    expect(
      within(timesCellOf('PRN-05')).getByTestId(T9_IDS.absent).textContent,
      'the absence row does not print the bare dash that says «nothing to print»',
    ).toBe('—')
  })

  it('keeps «بلا أوقات» off a row that has segments even when its legacy clocks are null', async () => {
    // The adversarial shape: a row the OLD scalar columns could not distinguish from a
    // totals-only capture, because `in_at`/`out_at` are null — but it carries segments. A
    // screen that branched on the scalars would print «بلا أوقات» over a worker who was in
    // and out all day.
    serve('GET', PRINT_PATTERN, (match) => ({
      body: {
        ...buildPrintView(match[1] ?? SHEET_ID),
        rows: [
          {
            ...PRINT_ROWS[0]!,
            in_at: null,
            out_at: null,
            segments: [{ in_at: '09:00', out_at: '13:00', origin: 'device', crosses_midnight: false }],
          },
        ],
        total_row_count: 1,
      },
    }))
    serveListValidated()
    mount()
    await waitForPrintView()

    const cell = timesCellOf('PRN-01')
    expect(within(cell).queryAllByTestId(T9_IDS.legacyNoTimes)).toHaveLength(0)
    expect(within(cell).getByTestId(T9_IDS.segment).textContent?.replace(/\s+/g, ' ')).toContain('09:00 – 13:00')
  })
})

describe('the sheet asks the server questions it can answer', () => {
  it('sends a list query the contracts schema accepts, and the stub rejects one it does not', async () => {
    serveSignedSheet()
    mount()
    await waitForPrintView()

    // ASSERT THE REQUEST, not only the response: the stub parses every list query with
    // `listDailySheetsQuerySchema` (see serveListValidated), so a 422 here means the screen
    // emitted a request the real route refuses — including the schema's own superRefine,
    // which refuses `date` together with `from_date`/`to_date`.
    const queries = callsTo('GET', LIST_PATTERN).map((call) => new URL(call.url, 'http://localhost').search)
    expect(queries.length, 'T-9 never asked for the day\'s sheets').toBeGreaterThan(0)
    for (const search of queries) {
      const parsed = listDailySheetsQuerySchema.safeParse(
        Object.fromEntries(new URLSearchParams(search)),
      )
      expect(
        parsed.success,
        `the screen sent a query the server would answer 422: ${search} — ${parsed.success ? '' : parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      ).toBe(true)
    }
    // The one query the screen is required to send: this screen's own day, as `date`.
    expect(
      queries.some((search) => new URLSearchParams(search).get('date') === SHEET_DATE),
      `no list query carried date=${SHEET_DATE} — the screen asks for a range or nothing: ${queries.join(', ')}`,
    ).toBe(true)
  })
})

describe('T-9 signed-sheet selector pagination (§8)', () => {  it('pages the selector list while leaving the selected sheet print rows bounded', async () => {
    serveSignedSheet(51)
    mount()

    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 1 من 2'))
    expect(
      callsTo('GET', LIST_PATTERN).some((call) => new URL(call.url, 'http://localhost').search === '?date=2026-08-18&page=1&limit=50'),
      'the signed-sheet selector did not use the exact default page window',
    ).toBe(true)
    await waitForPrintRequest()

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 2 من 2'))
    expect(
      callsTo('GET', LIST_PATTERN).some((call) => new URL(call.url, 'http://localhost').search === '?date=2026-08-18&page=2&limit=50'),
      'the signed-sheet selector pager did not request page=2',
    ).toBe(true)
  })
})
