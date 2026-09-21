import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeviceHealthResponse, DeviceHealthRow } from '@tajwal/contracts'
import T12DeviceHealth from '../../src/pages/attendance/T12DeviceHealth'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { fmtDateTime } from '../../src/lib/format'

/**
 * T-12 «صحة الأجهزة» (device health) — `T12DeviceHealth.tsx`, a LANDED prototype
 * (CONVENTIONS §6:98 — "until a screen is wired, it keeps reading `packages/seed-data`", read
 * in full, all 260 lines, before writing a line here). Owner of the wiring: **P3-T17**
 * (`tasks.md`, wave 2 — named in this task's own brief). This file (P3-T03b, wave 11) is what
 * T17 makes green; screens.ts:112's own summary is the column list this screen owes: «لكل
 * جهاز: آخر سحب ناجح، بصمات آخر 24 ساعة، الإخفاقات، تنبيهات الصمت».
 *
 * ## What is red, and why it is the sanctioned kind (category (c))
 *
 * `T12DeviceHealth.tsx` imports `DEVICES` from `../../data/attendance` → `@tajwal/seed-data`
 * (`T12DeviceHealth.tsx:12`) and reads it as a plain, static, ten-row array
 * (`attendance.ts:279-289`, `packages/seed-data/src/attendance.ts`). There is no `fetch`
 * anywhere in the file (grepped, not assumed) and no concept of `awaiting_credentials` /
 * `not_polled` at all — the local `Device.status` union is exactly three Arabic words,
 * `'سليم' | 'تحذير' | 'صامت'` (`attendance.ts:266-275`). Every assertion below is written
 * against the WIRED behaviour spec.md §2.16 and §5 name (`GET /devices/health`,
 * `useDeviceHealth`, `packages/contracts/src/attendance/device.ts`'s `DeviceHealthResponse`)
 * — so every one of them fails today for the same root cause (the screen never asks the
 * server anything, and its own vocabulary cannot express the states the contract carries) and
 * turns green the day `useDeviceHealth`/`T12DeviceHealth.tsx` are wired, with no edit to this
 * file. The first `describe` block confirms the component still mounts and renders without
 * throwing against its own local dataset — what makes this category (c) rather than a
 * fixture failure.
 *
 * ## PD-154 / R-22 — the ruling this file exists to enforce (this task's own naming)
 *
 * `device.ts:291-296` states the rule in the type itself: *"Raising `silent` on top of
 * `no_credentials` would be two alerts for one condition, and the one that gets fixed is the
 * one that names the fix."* `gate.md:120` (§2a, correcting `gate.md:67`) and `gate.md:158`
 * (§3a, correcting `gate.md:142`'s manual-walk item 10) both rewrite the same row for the same
 * reason: **every seeded device is uncredentialed, so a polled device reads
 * `awaiting_credentials`, never plain `silent`** — `silent` is unreachable in today's estate,
 * not merely undemonstrated. `DECISIONS.md:357` (PD-154) is the ruling; the seed's own
 * two-alert loop (`estate.ts:262-272`) is a **known, already-shipped gap** the ruling assigns
 * to **P3-T12** to fix, not a defect this file may pretend does not exist. This file does not
 * touch the seed or the detector — `api/test/gates/p3/device-pull-and-silence.spec.ts`
 * (landed, wave 7, read in full) already owns that HTTP-level assertion, positively, against
 * the real `GET /api/devices/health`. This file's only job is the SCREEN: once T-12 reads that
 * same response, it must not repaint the two conditions as one, and it must not repaint either
 * one as the prototype's third, unrelated word for "everything is fine".
 *
 * **The state the estate actually exercises is `not_polled`, which `gate.md` §2 never names**
 * (`gate.md:158`): `ATR-DEV-01` is a `client_device` that will never write a `device_pull` at
 * all, so its `silent_since` grows from enrolment forever — a THIRD condition, distinct from
 * both `silent` and `awaiting_credentials`, and one `gate.md`'s original item 10 does not even
 * mention. `device.ts:303-314`'s own comment says a `not_polled` device is "the one bucket T-12
 * does not raise an ALERT on" — that is a statement about `device_alert` rows, not license for
 * the SCREEN to show it as healthy, which is exactly the confusion PD-154 exists to prevent
 * (`device.ts:29-32`: "a silent device is indistinguishable from a site with no attendance …
 * Everything under «health» exists to make that difference visible"). This file's fixture
 * therefore carries all THREE conditions named across `gate.md:120`/`:158` and `device.ts`'s
 * own three non-`clock_drift` states — `awaiting_credentials`, `not_polled`, and a genuinely
 * `silent` device — and asserts the screen renders them three DIFFERENT ways, never two.
 *
 * `clock_drift` (`0304:156-157`, `device.ts:486-490`) is asserted NOWHERE below — it "has no
 * detector anywhere in this phase" (`device.ts:486-488`'s own words), and a file that expected
 * every declared `device_alert.kind` to be reachable would be red forever for a reason no task
 * owes (this task's own brief, and PD-154's own last sentence).
 *
 * ## Where the fixture's numbers come from, and where they deliberately do NOT
 *
 * `HEALTH_ROWS` below is **3 rows**, not 10 and not 17. 10 is `packages/seed-data`'s static
 * `DEVICES.length` — the prototype's OWN count, which this file is precisely testing the
 * screen must stop trusting once it is wired. 17 is the BACKEND estate's real count
 * (`api/db/seed/p3/devices.ts:46-79`'s `everySerial()` — independently recomputed while
 * writing this file, against `packages/seed-data/src/core.ts`'s real eight sites rather than
 * assumed: `CEM` and `JPMC` already carry both a `DEV-01` and a `DEV-02` in the static
 * `DEVICES` array; `GLD`, `GAS`, `TAD`, `AMCO` and `ATR` each carry only a `DEV-01` and gain a
 * `DEV-02`; `SHD`'s one device is named `SHD-DEV-03`, so it gains BOTH `DEV-01` and `DEV-02`.
 * That is 5 × 1 + 1 × 2 = **7** additions, `10 + 7 = 17`, confirming PD-154's own count and
 * `gate.md:158`'s "the estate holds 17 devices, not the ten `estate.ts:174` names"). This
 * task's own brief is explicit that neither belongs in a frontend unit spec: *"If the spec
 * counts devices, take the count from the stub it wrote, never from a doc comment."* This
 * file's own stub has 3 rows, so 3 is the number asserted — deliberately distinct from both 10
 * and 17, so a passing assertion cannot be mistaken for having copied either one.
 *
 * Two of the three rows reuse REAL serials already in the static prototype —
 * `GAS-DEV-01` (`attendance.ts:285` — `gate.md:142`'s own worked example, "the GAS device is
 * silent") and `ATR-DEV-01` (`attendance.ts:289`) — precisely so this file can show the SAME
 * device rendering two different, contradictory things: today, statically fabricated; once
 * wired, the server's own truth. The third, `HYP-DEV-SILENT-01`, exists in no seed, no corpus
 * and no fixture — it is illustrative only, the same way `t05.spec.tsx`'s `TEJ999` badge is "a
 * made-up [badge] … used only to prove" one thing and not a corpus row. Its purpose is narrow
 * and stated once: `silent` cannot be exercised by ANY device in this phase's real estate
 * (every seeded device is uncredentialed, PD-154), so the only way to prove the screen's
 * vocabulary can tell a genuinely `silent` device apart from an `awaiting_credentials` one is
 * to hand it a hypothetical row that is honestly labelled as one.
 *
 * ## R-24 — shapes from the contract, never from spec §4's prose; every path starts `/api`
 *
 * `HEALTH_ROWS`/`HEALTH_RESPONSE` are typed against the real `DeviceHealthRow` /
 * `DeviceHealthResponse` (`device.ts:324-390`) — TypeScript's own excess-property checking on
 * these object literals is what confirms each discriminated `DeviceSilence` variant carries
 * exactly the fields `device.ts:282-314` declares (in particular: `not_polled` carries NO
 * `silent_for` at all, `device.ts:279-280`). The one path this file's stub answers is
 * `GET /api/devices/health` (CONVENTIONS §4:72 — "Base path `/api`"; `device.ts:323`).
 *
 * ## PD-164 / A.6 — no msw, no shared support file, the PAGE is imported directly
 *
 * `gate.md:75`'s "against msw with OpenAPI examples" is corrected at `gate.md:125` /
 * `DECISIONS.md:372` (PD-164): msw is in no `app/package.json` devDependency, so this file
 * builds its own `vi.stubGlobal('fetch', …)`, as `t05.spec.tsx` and `t07.spec.tsx` (this same
 * wave) already do. No `app/test/support/fetch.ts` is written. `T12DeviceHealth.tsx` is
 * imported directly; `app/src/api/attendance.ts` (or `devices.ts`) does not exist yet and
 * importing it would break `pnpm typecheck`.
 *
 * ## What this file does NOT assert — stated boundaries
 *
 *   The SERVER-side detector or the seed's own two-alert loop — `device-pull-and-silence
 *   .spec.ts` (landed) owns both, positively, against the real HTTP layer; re-asserting either
 *   here would duplicate that file's ownership rather than testing the SCREEN.
 *
 *   `POST /api/devices/{id}/pull` triggered by a click. `spec.md:472` names a "manual pull
 *   button" as part of T-12's wiring, and none exists in the landed prototype today (grepped:
 *   no "سحب" — pull-rooted — button anywhere in `T12DeviceHealth.tsx`). Simulating a click on
 *   an unrelated EXISTING button (`notifyNow`'s "إعلام الآن") would assert a mapping this file
 *   cannot source and could never turn green under a correct implementation that puts the
 *   pull action behind its own, differently-purposed control. Item 10's "reports it honestly"
 *   half is instead asserted the way `device-pull-and-silence.spec.ts` proves it server-side —
 *   through the field the honesty actually lives in, `DeviceHealthRow.last_success`
 *   (`device.ts:335-341`) — rather than through a UI element this file would have to invent.
 *
 *   Exact new Arabic wording for `awaiting_credentials`/`not_polled`. No document names one,
 *   and PD-145's own precedent for a not-yet-shaped surface — "the spec names the missing
 *   endpoint in its own header rather than inventing a shape a wiring lane must then guess at"
 *   — is followed here by asserting DISTINCTNESS (a `Set` of rendered strings) rather than a
 *   specific literal, the same discipline `t07.spec.tsx`'s "not WHICH five" boundary states for
 *   its own kind rail.
 *
 *   The alert-rules editor, A-15's device CRUD, A-20's travel matrix and `GET
 *   /metrics/attendance` — none of `T12DeviceHealth.tsx`'s alert-rules panel is exercised
 *   below; it is local `useState`, not a fetch, and this task's own subject is §2.16 and §5's
 *   `useDeviceHealth`, not the rules editor's future `PUT /devices/alert-rules`.
 *
 * ## Citations verified against this tree while writing this file
 *
 * Every line reference above and below was opened in this working tree; none had moved.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T12 = screenDef('T-12')

// ── the fixture: three DeviceHealthRow shapes, none of them from the prototype's own
// ── ten-device array, typed against the real contract (R-24) ────────────────────────

const GAS_DEVICE_ID = '01DEVICE0000000000000GAS1'
const ATR_DEVICE_ID = '01DEVICE0000000000000ATR1'
const HYP_DEVICE_ID = '01DEVICE0000000000000HYP1'

/**
 * `GAS-DEV-01` — `gate.md:142`'s own worked example ("the GAS device is silent"), corrected by
 * PD-154 to `awaiting_credentials`: polled, uncredentialed, exactly ONE open alert
 * (`no_credentials`) — never a second `silent` row for the identical condition
 * (`device.ts:291-296`). `last_success: null` is `device.ts:335-341`'s "last successful pull"
 * — non-null iff `silence` carries a non-null `last_success_at`, and this device has never had
 * one (PRD §11.3; PD-154: "no fixture can make a credentialed device").
 */
const GAS_ROW: DeviceHealthRow = {
  device_id: GAS_DEVICE_ID,
  serial: 'GAS-DEV-01',
  name: 'Suprema BioLite',
  site_id: 'GAS',
  site_name_ar: 'مشروع الغاز', // packages/seed-data/src/core.ts:39
  connection: 'pull',
  has_credentials: false,
  retired_at: null,
  last_pull: {
    id: '01PULL000000000000000GA1',
    device_id: GAS_DEVICE_ID,
    started_at: '2026-08-26T09:00:00+03:00',
    finished_at: '2026-08-26T09:00:04+03:00',
    status: 'skipped_no_credentials',
    punch_count: 0,
    window_start: '2026-07-31',
    window_end: '2026-08-03',
    error: 'no BioTime credentials configured for this device (PRD §11.3)',
    import_batch_id: null,
  },
  last_success: null,
  silence: {
    state: 'awaiting_credentials',
    since: '2026-01-01T00:00:00+03:00', // devices.ts:87 — DEVICE_ENROLLED_AT
    last_success_at: null,
    silent_for: { seconds: 54 * 3600 },
  },
  punches_last_24h: 0,
  // skipped_no_credentials is NOT a failure (device.ts:350-354) — the static prototype's own
  // single `failures: 19` field (attendance.ts:285) conflates the two; the wired contract does
  // not, so this fixture keeps them apart rather than copying the conflated number across.
  consecutive_failures: 0,
  skipped_pulls_since_success: 12,
  applied_rule: { id: '01RULE00000000000GASALR1', site_id: null, silent_hours: 6 },
  breaches_silent_hours: true,
  open_alerts: [
    {
      id: '01ALERT0000000000000GAS1',
      device_id: GAS_DEVICE_ID,
      device_serial: 'GAS-DEV-01',
      device_name: 'Suprema BioLite',
      site_id: 'GAS',
      kind: 'no_credentials',
      detail: {
        kind: 'no_credentials',
        device_pull_id: '01PULL000000000000000GA1',
        since: '2026-01-01T00:00:00+03:00',
      },
      raised_at: '2026-01-01T06:00:00+03:00',
      cleared_at: null,
      notified_role_id: null,
    },
  ],
}

/**
 * `ATR-DEV-01` — PD-154's "the branch the seeded estate actually exercises, which §2 does not
 * name" (`gate.md:120`): a `client_device` that will never write a `device_pull`, so
 * `not_polled`, never `silent` and never `awaiting_credentials`. `device.ts:279-280`: "`not_
 * polled` deliberately carries NO `silent_for` … a zero there would be read as «healthy»" —
 * this row's `silence` literal has exactly the three fields `device.ts:310-314` declares for
 * that variant, no fourth. The serial is real (`attendance.ts:289`), where the STATIC
 * prototype today marks it `'سليم'` (healthy) — the exact misreading this file is red on.
 */
const ATR_ROW: DeviceHealthRow = {
  device_id: ATR_DEVICE_ID,
  serial: 'ATR-DEV-01',
  name: 'Suprema BioLite',
  site_id: 'ATR',
  site_name_ar: 'العطارات', // packages/seed-data/src/core.ts:42
  connection: 'client_device',
  has_credentials: false,
  retired_at: null,
  last_pull: null,
  last_success: null,
  silence: { state: 'not_polled', connection: 'client_device', last_success_at: null },
  punches_last_24h: 0,
  consecutive_failures: 0,
  skipped_pulls_since_success: 0,
  applied_rule: null,
  breaches_silent_hours: false, // "False for not_polled" — device.ts:369
  open_alerts: [],
}

/**
 * A hypothetical, illustrative device — no such row exists in the seeded estate today (every
 * seeded device is uncredentialed, PD-154), the same way `t05.spec.tsx`'s `TEJ999` badge is "a
 * made-up [badge] … used only to prove" one thing, never a corpus row. This one exists only to
 * prove the SCREEN's vocabulary can render a genuinely `silent` device — credentialed, once
 * succeeded, now overdue past its own alert rule (`device.ts:282-284`'s `succeeded` variant
 * plus `breaches_silent_hours: true`) — DISTINGUISHABLY from `awaiting_credentials`, so the two
 * conditions PD-154 refuses to conflate SERVER-side do not also collapse into one
 * indistinguishable SCREEN reading the day credentials finally arrive (PRD §11.3) and a device
 * that has genuinely gone dark needs to stand out from one that never had a password.
 */
const HYP_SILENT_ROW: DeviceHealthRow = {
  device_id: HYP_DEVICE_ID,
  serial: 'HYP-DEV-SILENT-01',
  name: 'Hypothetical credentialed reader',
  site_id: 'CEM',
  site_name_ar: 'سمنترا', // packages/seed-data/src/core.ts:36
  connection: 'pull',
  has_credentials: true,
  retired_at: null,
  last_pull: {
    id: '01PULL000000000000000HY1',
    device_id: HYP_DEVICE_ID,
    started_at: '2026-08-26T09:00:00+03:00',
    finished_at: null,
    status: 'failed',
    punch_count: 0,
    window_start: '2026-08-24',
    window_end: '2026-08-27',
    error: 'connection timed out',
    import_batch_id: null,
  },
  last_success: {
    id: '01PULL000000000000000HY0',
    device_id: HYP_DEVICE_ID,
    started_at: '2026-08-25T03:00:00+03:00',
    finished_at: '2026-08-25T03:00:05+03:00',
    status: 'succeeded',
    punch_count: 41,
    window_start: '2026-08-24',
    window_end: '2026-08-26',
    error: null,
    import_batch_id: '01IMPORT00000000000HYP01',
  },
  silence: {
    state: 'succeeded',
    last_success_at: '2026-08-25T03:00:05+03:00',
    silent_for: { seconds: 30 * 3600 },
  },
  punches_last_24h: 0,
  consecutive_failures: 5,
  skipped_pulls_since_success: 0,
  applied_rule: { id: '01RULE00000000000CEMALR1', site_id: 'CEM', silent_hours: 6 },
  breaches_silent_hours: true,
  open_alerts: [
    {
      id: '01ALERT0000000000000HYP1',
      device_id: HYP_DEVICE_ID,
      device_serial: 'HYP-DEV-SILENT-01',
      device_name: 'Hypothetical credentialed reader',
      site_id: 'CEM',
      kind: 'silent',
      detail: {
        kind: 'silent',
        silent_hours: 6,
        silent_for: { seconds: 30 * 3600 },
        last_success_at: '2026-08-25T03:00:05+03:00',
      },
      raised_at: '2026-08-26T09:00:00+03:00',
      cleared_at: null,
      notified_role_id: null,
    },
  ],
}

/** Deliberately 3, never 10 (the prototype's own count) and never 17 (the backend estate's
 *  real one) — see the header's "where the numbers come from" section. */
const HEALTH_ROWS: readonly DeviceHealthRow[] = [GAS_ROW, ATR_ROW, HYP_SILENT_ROW]

const HEALTH_TOTALS = {
  breaching: 2,
  breaching_count: 2,
  never_succeeded: 0,
  awaiting_credentials: 1,
  not_polled: 1,
  open_alerts: 2,
  punches_last_24h: 0,
  by_site: {
    GAS: { total: 1, breaching: 0 },
    CEM: { total: 2, breaching: 2 },
  },
}

const HEALTH_RESPONSE = {
  rows: HEALTH_ROWS,
  total_row_count: HEALTH_ROWS.length,
  totals: HEALTH_TOTALS,
} as unknown as DeviceHealthResponse

// ── the fetch stub (PD-164 / A.6 — no msw, built in-file) ────────────────────────────

let calls: Array<{ method: string; url: string }> = []
let servedHealthRows: readonly DeviceHealthRow[] = HEALTH_ROWS
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  calls = []
  servedHealthRows = HEALTH_ROWS
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url })

    if (method === 'GET' && /^\/api\/devices\/health(\?|$)/.test(url)) {
      // A fresh Response per call, never a shared one — a body stream can be consumed once
      // (a09.spec.tsx's fetch stub states the same reason).
      const request = new URL(url, 'http://localhost')
      const site = request.searchParams.get('site')
      const filteredRows = servedHealthRows.filter((row) => !site || row.site_id === site)
      const page = Number(request.searchParams.get('page') ?? '1')
      const limit = Number(request.searchParams.get('limit') ?? '50')
      const response = {
        ...HEALTH_RESPONSE,
        rows: filteredRows.slice((page - 1) * limit, page * limit),
        total_row_count: filteredRows.length,
        totals: HEALTH_TOTALS,
      }
      return Promise.resolve(
        new Response(JSON.stringify(response), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t12.spec.tsx has no route for ${method} ${url}`,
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
      <MemoryRouter initialEntries={[T12.path]}>
        <T12DeviceHealth screen={T12} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((c) => c.method === method && pattern.test(c.url))
}

/**
 * The main device table — `<Card title="حالة كل جهاز" …>` (`T12DeviceHealth.tsx:193-199`) —
 * which renders BEFORE the site-rollup `<Card>` (`:201-230`) in JSX/DOM order, so index 0 is
 * always the device list, never the rollup or (once wired) any second table. Mirrors
 * `t07.spec.tsx`'s identical "first `<table>` in DOM order" reasoning for the same class of
 * ambiguity.
 */
function mainTable(): HTMLElement {
  const table = document.querySelectorAll('table')[0]
  if (!table) throw new Error('no <table> rendered for the device list')
  return table as HTMLElement
}

/**
 * A device's own row, located by serial appearing anywhere in its text (mirrors
 * `a09.spec.tsx`'s `versionRow` and `t05.spec.tsx`'s `selectBatch`) — scoped to `mainTable()`
 * so a serial that ALSO appears in the top "silent devices" banner (a `<div>` list, not a
 * `<table>` — `T12DeviceHealth.tsx:164-183`) is never mistaken for two matches.
 */
function rowFor(serial: string): HTMLElement {
  const rows = within(mainTable()).getAllByRole('row')
  const found = rows.find((r) => (r.textContent ?? '').includes(serial))
  if (!found) {
    throw new Error(`no row in the main device table renders serial ${serial} — is GET /api/devices/health wired yet?`)
  }
  return found as HTMLElement
}

/** Column 0 is `status` (`T12DeviceHealth.tsx:120`); column 3 is `pull` — «آخر سحب ناجح»
 *  (`:123`). Both indices are read off the landed `cols` array (`:119-128`), not invented. */
function cellAt(row: HTMLElement, index: number): HTMLElement {
  const cell = row.querySelectorAll('td')[index]
  if (!cell) throw new Error(`row has no <td> at index ${index}`)
  return cell as HTMLElement
}

async function waitForHealthFetch() {
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/devices\/health(\?|$)/).length,
      'no GET /api/devices/health was ever sent — T12DeviceHealth.tsx still reads DEVICES ' +
        'from packages/seed-data (T12DeviceHealth.tsx:12) instead of the wired endpoint',
    ).toBeGreaterThan(0),
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// category (c)'s precondition: the prototype mounts cleanly, against its own data
// ═══════════════════════════════════════════════════════════════════════════

describe('the landed prototype mounts cleanly against its own local dataset', () => {
  it('renders the KPI row and the device table without throwing', () => {
    mount()
    expect(screen.getByText('إجمالي الأجهزة')).toBeTruthy()
    expect(screen.getByText('حالة كل جهاز')).toBeTruthy()
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// spec.md §5 / §2.16 — T-12 must read the server, not packages/seed-data forever
// ═══════════════════════════════════════════════════════════════════════════

describe('T-12 asks the server for device health on mount (spec.md §2.16, §5 — useDeviceHealth)', () => {
  it('sends GET /api/devices/health', async () => {
    mount()
    await waitForHealthFetch()
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// INV-9 / device.ts:378-390 — the fleet count is the response's own total_row_count
// ═══════════════════════════════════════════════════════════════════════════

describe('the fleet count comes from the endpoint\'s own total_row_count, never a hardcoded number', () => {
  it(`renders ${HEALTH_ROWS.length} — this fixture's own row count — not the prototype's static ten`, async () => {
    mount()
    await waitFor(() => {
      const value = screen.getByText('إجمالي الأجهزة').nextElementSibling
      expect(
        value?.textContent,
        `KPI reads "${value?.textContent}" — packages/seed-data's static DEVICES.length ` +
          `(10, attendance.ts:279-289), not this fixture's ${HEALTH_ROWS.length}-row response`,
      ).toBe(String(HEALTH_ROWS.length))
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// PD-154 / R-22 — three distinguishable states, never two alerts for one condition
// ═══════════════════════════════════════════════════════════════════════════

describe(
  'awaiting_credentials, not_polled and a genuinely silent device read as three ' +
    'distinguishable states (PD-154, R-22, gate.md §3a item 10)',
  () => {
    it('ATR-DEV-01 stops reading as سليم — a device never once polled is not healthy (device.ts:303-314)', async () => {
      mount()
      // Wrapping the real assertion in `waitFor`, rather than gating on a separate "did fetch
      // happen" check first, gives THIS failure its own on-topic message today (the row is
      // already on screen, straight off the static prototype) and still lets the same
      // condition settle asynchronously once GET /api/devices/health is truly wired.
      await waitFor(() => {
        const status = cellAt(rowFor('ATR-DEV-01'), 0).textContent
        expect(
          status,
          `ATR-DEV-01's status cell still reads "${status}" — packages/seed-data/src/` +
            "attendance.ts:289's static 'سليم', not the wired not_polled truth (gate.md:158)",
        ).not.toBe('سليم')
      })
    })

    it('renders GAS-DEV-01, ATR-DEV-01 and the hypothetical silent device as three DIFFERENT readings, never one', async () => {
      mount()
      await waitFor(() => {
        const gasStatus = cellAt(rowFor('GAS-DEV-01'), 0).textContent ?? ''
        const atrStatus = cellAt(rowFor('ATR-DEV-01'), 0).textContent ?? ''
        const hypStatus = cellAt(rowFor(HYP_SILENT_ROW.serial), 0).textContent ?? ''

        // A `Set`, not three literal strings — no document names the future Arabic wording for
        // `awaiting_credentials`/`not_polled` (see the header's boundary paragraph), so this
        // asserts the GUARANTEE PD-154 requires without inventing the text a wiring lane must
        // then guess at.
        const distinct = new Set([gasStatus, atrStatus, hypStatus])
        expect(
          distinct.size,
          `only ${distinct.size} distinct status reading(s) among awaiting_credentials ` +
            `("${gasStatus}"), not_polled ("${atrStatus}") and silent ("${hypStatus}") — PD-154's ` +
            'ruling is exactly that these three must never collapse into one',
        ).toBe(3)
      })
    })
  },
)

// ═══════════════════════════════════════════════════════════════════════════
// gate.md §3a item 10 — "reports it honestly": never a fabricated success
// ═══════════════════════════════════════════════════════════════════════════

describe(
  'a device that has never succeeded reports that honestly — never a fabricated success date ' +
    '(device.ts:335-341, gate.md §3a item 10)',
  () => {
    it('GAS-DEV-01\'s «آخر سحب ناجح» cell does not show the prototype\'s fabricated date', async () => {
      mount()
      await waitFor(() => {
        const pullCell = cellAt(rowFor('GAS-DEV-01'), 3).textContent
        // The static prototype's own fabricated `lastPull` for this exact serial
        // (attendance.ts:285), formatted the same way the landed column already does
        // (T12DeviceHealth.tsx:123's `fmtDateTime`) — computed, never retyped, so this
        // assertion cannot drift from the component's own formatting choice.
        const fabricated = fmtDateTime('2026-08-24 03:12')
        expect(
          pullCell,
          `renders "${pullCell}" — the prototype's fabricated lastPull, even though this ` +
            "fixture's last_success is null (GAS-DEV-01 has never had a successful pull, PRD §11.3)",
        ).not.toBe(fabricated)
      })
    })
  },
)

describe('T-12 device health pagination and server filters (§8)', () => {
  it('uses the exact page window and resets to page 1 for a site/status filter', async () => {
    servedHealthRows = Array.from({ length: 51 }, (_, index) => ({
      ...HEALTH_ROWS[0]!,
      device_id: `HEALTH-PAGE-${index + 1}`,
      serial: `HEALTH-PAGE-${index + 1}`,
    }))
    mount()

    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 1 من 2'))
    expect(
      callsTo('GET', /^\/api\/devices\/health/).some((call) => new URL(call.url, 'http://localhost').search === '?page=1&limit=50'),
      'the device-health list did not use the exact default page window',
    ).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 2 من 2'))
    expect(
      callsTo('GET', /^\/api\/devices\/health/).some((call) => new URL(call.url, 'http://localhost').search === '?page=2&limit=50'),
      'the device-health pager did not request page=2',
    ).toBe(true)

    const statusSelect = screen.getAllByRole('combobox')[1]!
    fireEvent.change(statusSelect, { target: { value: 'silent' } })
    await waitFor(() => {
      const filteredCall = callsTo('GET', /^\/api\/devices\/health/).find((call) => {
        const query = new URL(call.url, 'http://localhost').searchParams
        return query.get('status') === 'silent' && query.get('page') === '1' && query.get('limit') === '50'
      })
      expect(filteredCall, 'the status filter did not reach the server with page=1').toBeTruthy()
    })
  })
})
