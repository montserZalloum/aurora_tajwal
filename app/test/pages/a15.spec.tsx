import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { retireDeviceSchema, type DeviceBadgeListResponse, type DeviceBadgeRow, type DeviceListResponse, type DeviceRow, type PersonListRow, type SiteRow, type UnresolvedBadgeSighting } from '@tajwal/contracts'
import A15Devices from '../../src/pages/admin/A15Devices'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-15 «أجهزة البصمة والتسجيل» (device registry) — `A15Devices.tsx`, a LANDED prototype
 * (CONVENTIONS §6:98 — "until a screen is wired, it keeps reading `packages/seed-data`", read
 * in full, all 226 lines, before writing a line here). Owner of the wiring: **P3-T18**
 * (`tasks.md:98` — "Wire A-15, A-17, A-20", depends on T10, T12). `docs/screens.md:55`'s A-15
 * row and `app/src/nav/screens.ts:68` (permission `attendance.device.manage`, path
 * `/admin/devices`) agree on what this screen is: the device registry, the serial → site
 * binding, and the badge-assignment source (`FR-ATT-10`).
 *
 * ## A-15 ADMINISTERS; T-12 REPORTS — the same rows, opposite views
 *
 * `t12.spec.tsx` (landed, wave 11) already covers device HEALTH in full — silence,
 * credentials, alerts — against `GET /devices/health`. Its own header says so explicitly
 * (`t12.spec.tsx:140-141`): *"The alert-rules editor, A-15's device CRUD, A-20's travel
 * matrix and `GET /metrics/attendance` — none of `T12DeviceHealth.tsx`'s alert-rules panel is
 * exercised below."* This file returns the courtesy: it does not re-derive `DeviceSilence`,
 * `silent_since` or any alert kind, and it asserts nothing about `GET /devices/health`. A-15's
 * own contract type, `DeviceRow` (`device.ts:184-207`), carries no health/status field at
 * all — no `سليم`/`تحذير`/`صامت`, no `silent_since` — which is why one of the tests below is
 * that A-15, once wired, cannot go on rendering the prototype's fabricated three-word health
 * verdict: that column belongs to a payload this screen's own endpoint does not return.
 *
 * ## What the landed prototype actually does (grepped, not assumed)
 *
 * `A15Devices.tsx:12` imports `DEVICES` from `../../data/attendance` → `@tajwal/seed-data`
 * (`packages/seed-data/src/attendance.ts:279-290`, ten static rows) and `:14` imports
 * `UNRESOLVED_BADGES` (`.../employees.ts:192-198`, five static rows) — both read once into
 * `useState` (`A15Devices.tsx:50,58`) and never touched again. There is no `fetch` anywhere
 * in the file. Every assertion below is written against the WIRED behaviour spec.md §5:474
 * and `packages/contracts/src/attendance/device.ts` describe — so each one fails today for
 * the same root cause (the screen never asks the server anything) and turns green the day
 * `useDevices`/`A15Devices.tsx` are wired, with no edit to this file. The first `describe`
 * block confirms the component still mounts and renders against its own local dataset —
 * what makes this category (c), never a fixture failure.
 *
 * ## The serial is the join, and it is load-bearing far past this screen
 *
 * `device.ts:20-27`, this package's own two-sentence summary of the whole file: *"the device
 * registry is what gives a punch its site … `serial` is the join and an unknown serial fails
 * the batch. That is why `serial` is not amendable [on `PUT`], and why retiring a device is a
 * status change and never a delete."* Migration `0304:84-91`'s
 * `punch_event_device_serial_fk` is the mechanism — its own `COMMENT ON CONSTRAINT` (verified
 * against the file) says *"the foreign key is what makes «loudly» unavoidable — a parser that
 * decided to import anyway would be refused by the database, in the same transaction, with
 * the serial named."* `api/test/gates/p3/import-biotime-idempotent.spec.ts:353` (landed wave
 * 2, PD-157) already proves that FK positively at the HTTP layer; this file does not re-prove
 * it — A-15's job is upstream of it: no device row here, no serial for that FK to check
 * against, so a row A-15 creates is what lets an import be accepted **at all**, and a row
 * this screen fails to validate is a batch that either loudly fails against the wrong serial
 * or accepts one it should not.
 *
 * ## PD-154 / PD-157 (`DECISIONS.md:357,360`) — every seeded device is uncredentialed, and
 * ## this screen cannot demonstrate a working pull
 *
 * `has_credentials` is literal `false` in both the seed (`api/db/seed/p3/devices.ts:105`,
 * cited by PD-157) and the standard test fixture (`api/test/fixtures/p3/index.ts:164`), and
 * `BioTimeApi` is a permanent stub that is "never a fake success". So no assertion below
 * claims a credentialed device successfully pulls anything — that is precisely the thing
 * PD-154/PD-157 say this phase does not have. What A-15 CAN do, being the ADMIN surface, is
 * report the credential state it was GIVEN honestly: `has_credentials: false` is a fact of
 * the registry row (`device.ts:117-124`), not a health verdict, and the prototype's `سليم`
 * (healthy) is a claim about POLLING history that `DeviceRow` carries no field for at all.
 * One fixture row below (`QA-DEV-02`) is deliberately `has_credentials: true` — a
 * HYPOTHETICAL, the same device `t12.spec.tsx:91-92` calls its own `HYP-DEV-SILENT-01`: no
 * seeded device is credentialed, so the only way to prove the SCREEN's rendering can tell the
 * two states apart is to hand it a row that is honestly labelled as the one the estate does
 * not have.
 *
 * ## Where this file's device count comes from, and where it deliberately does NOT
 * ## (this task's own brief, and `t12.spec.tsx:72-84`'s identical discipline)
 *
 * Three fixture rows. Not ten — `packages/seed-data`'s static `DEVICES.length`, the
 * prototype's own count and precisely what this file is testing the screen must stop
 * trusting. Not seventeen — the BACKEND estate's real count (`api/db/seed/p3/devices.ts:46-79`'s
 * `everySerial()`, deliberately WIDER than `DEVICES` per its own header at `:31-37`, which
 * PD-154 cites against `estate.ts:174`'s stale "all ten devices"). Neither belongs in a
 * frontend unit spec: this task's own brief is explicit that a spec which counts devices
 * "take[s] the count from the stub it wrote — never from a doc comment, and never from the
 * seed." Three is this file's own number, asserted below as the fixture's own
 * `totals.active + totals.retired`, so a passing assertion cannot be mistaken for having
 * copied either the seed-data ten or the backend seventeen.
 *
 * ## Retirement, never deletion (INV-10, `CONVENTIONS.md:61`)
 *
 * The app role has no `DELETE` grant on `device`; `device.ts:151-161`'s `retireDeviceSchema`
 * (`POST /devices/{id}/retire`) is "the only way a device leaves the registry" and its
 * `reason` is REQUIRED — retiring changes nothing structurally (the serial stays live and
 * still resolves punches correctly) and everything operationally, so the recorded reason is
 * the only thing that later tells somebody the silence after that date was expected. Note
 * for whoever briefs P3-T18 next: `spec.md`'s own API table (`spec.md:451`, the device row of
 * §4) names `GET/POST/PUT /devices*` but no retire route at all — the contract is the ONLY
 * place this endpoint is documented, one more instance of the class PD-159 already rules on
 * (take the shape from the Zod schema, never from §4's prose).
 *
 * ## R-24 / PD-159 (`DECISIONS.md:367`) — shapes from `device.ts`, never from spec §4's
 * ## prose; every path starts `/api`
 *
 * `createDeviceSchema` (`device.ts:129-132`), `retireDeviceSchema` (`device.ts:162-170`) and
 * `listDevicesQuerySchema` (`device.ts:172-182`) are `strictObject`s built on `deviceFields`
 * — snake_case (`site_id`, `poll_minutes`, `badge_source`, `has_credentials`), never the
 * prototype's own local state names (`siteId`, `poll`, `source`). A body carrying the wrong
 * key is not merely untested here — `strictObject` REFUSES it outright, which is why the
 * create test below checks for `site_id`'s presence and `siteId`'s absence directly rather
 * than trusting a shape it never saw.
 *
 * One gap this task reports rather than papers over: `createDeviceSchema.name`
 * (`device.ts:85-90`, `nameAr`, REQUIRED, distinct from the also-present `model`) has no
 * input anywhere in the landed create modal — only "الرقم التسلسلي" and "الموديل" exist
 * (`A15Devices.tsx:204-205`). P3-T18 will need to add one; this file does not invent a
 * selector for a field that does not exist, and the create test below asserts only the
 * fields the prototype already collects (`serial`, `site_id`) rather than the full body
 * shape, so it does not stand or fall on how that gap gets closed.
 *
 * ## Unresolved badges — phase 1's landed surface, not re-proven here
 *
 * spec.md:474 (§5): *"A-15: device CRUD; unresolved badges per device with 'assign to
 * person' → phase 1's identifier endpoint."* That endpoint already exists and is already
 * wired: `POST /api/identity/unresolved-badges/{id}/map`
 * (`api/src/kernel/identity/onboarding/unresolved-badge.controller.ts:34,57`,
 * `mapBadgeSightingSchema` at `onboarding.ts:607-611`), landed and proven end-to-end by
 * `e04.spec.tsx` (E-4, phase 1, already wired — "map 7741 on JPMC-DEV-02 to a person …").
 * This file does not re-prove the mapping mechanics (candidate lookup, the map/dismiss
 * lifecycle) — that is E-4's ownership. What is unique to A-15, and untested by e04.spec.tsx,
 * is only that its own panel reads the same server truth
 * (`unresolvedBadgeListQuerySchema`/`UnresolvedBadgeSighting`, `onboarding.ts:575-597`)
 * instead of the module-level `UNRESOLVED_BADGES` fixture — so that is the one thing tested
 * below.
 *
 * ## PD-164 / A.6 (`DECISIONS.md:372`) — no msw, no shared support file, the PAGE is
 * ## imported directly
 *
 * msw is in no `app/package.json` devDependency; this file builds its own
 * `vi.stubGlobal('fetch', …)`, as `a09.spec.tsx` and `t12.spec.tsx` (this same wave family)
 * already do. No `app/test/support/fetch.ts` is written. `A15Devices.tsx` is imported
 * directly; `app/src/api/devices.ts` does not exist yet (P3-T18 creates it) and importing it
 * would break `pnpm typecheck`.
 *
 * `Modal` sets no `role="dialog"` and `Field` associates no `htmlFor` with its control
 * (`src/ui/Modal.tsx`, `src/ui/Field.tsx`) — `openDialog`/`fieldControl` below fold together
 * the same three helpers `r08.spec.tsx:661-689` already wrote (`openDialog`, `fieldControl`,
 * `controlOf`/`labelsIn`) for exactly this gap, kept local rather than shared per this task's
 * "you may not write a fixture / shared support file" instruction.
 *
 * ## Citations verified against this tree while writing this file
 *
 * Every line reference above and below was opened in this working tree; none had moved. One
 * exception is worth recording rather than silently fixing: this task's own brief cites
 * "screens.md's A-15 row" with no path — the file is `docs/screens.md` (root `docs/`, not
 * `docs/phases/phase-3-attendance/`), found at `docs/screens.md:55`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A15 = screenDef('A-15')

// ── the fixture: three DeviceRow shapes, none of them the prototype's ten, typed against
// ── the real contract (R-24) — see the header for why 3, not 10 and not 17 ─────────────

const DEV_UNCRED_ID = '01DEVICE0000000000000QA1'
const DEV_CRED_ID = '01DEVICE0000000000000QA2'
const DEV_RETIRED_ID = '01DEVICE0000000000000QA3'

/**
 * `QA-DEV-01` — the estate's real shape: polled, uncredentialed (PD-154/PD-157). Its row
 * must be rendered honestly, never as the prototype's fabricated «سليم».
 */
const QA_UNCRED: DeviceRow = {
  id: DEV_UNCRED_ID,
  legal_entity_id: 'TAJWAL',
  serial: 'QA-DEV-01',
  name: 'جهاز البوابة — اختبار',
  model: 'ZKTeco iClock-880',
  site_id: 'CEM',
  site_name_ar: 'سمنترا', // packages/seed-data/src/core.ts:36
  location: 'البوابة الرئيسية',
  badge_source: 'device',
  connection: 'pull',
  ip: '10.12.9.50',
  poll_minutes: 15,
  has_credentials: false,
  enrolled_at: '2026-08-01T08:00:00+03:00',
  retired_at: null,
  notes: null,
  created_by: null,
  created_at: '2026-08-01T08:00:00+03:00',
}

/**
 * `QA-DEV-02` — a HYPOTHETICAL credentialed device (see header: PD-154 means no SEEDED
 * device is ever this). Its only purpose is to prove the screen can render the two states
 * differently, the same reasoning `t12.spec.tsx:76-84`'s `HYP-DEV-SILENT-01` states for the
 * silent/awaiting-credentials pair.
 */
const QA_CRED: DeviceRow = {
  id: DEV_CRED_ID,
  legal_entity_id: 'TAJWAL',
  serial: 'QA-DEV-02',
  name: 'جهاز الإدارة — اختبار',
  model: 'ZKTeco MB-460',
  site_id: 'JPMC',
  site_name_ar: 'الفوسفات — الشيدية', // packages/seed-data/src/core.ts:37
  location: 'مبنى الإدارة',
  badge_source: 'device',
  connection: 'pull',
  ip: '10.20.1.90',
  poll_minutes: 10,
  has_credentials: true,
  enrolled_at: '2026-06-01T08:00:00+03:00',
  retired_at: null,
  notes: null,
  created_by: '01USER0000000000000000QA',
  created_at: '2026-06-01T08:00:00+03:00',
}

/** A device retired last month — INV-10: still readable, still resolving punches. */
const QA_RETIRED: DeviceRow = {
  id: DEV_RETIRED_ID,
  legal_entity_id: 'TAJWAL',
  serial: 'QA-DEV-03R',
  name: 'جهاز مستبدل — اختبار',
  model: 'Suprema BioLite',
  site_id: 'CEM',
  site_name_ar: 'سمنترا',
  location: 'بوابة الصيانة',
  badge_source: 'device',
  connection: 'pull',
  ip: null,
  poll_minutes: 60,
  has_credentials: false,
  enrolled_at: '2024-01-01T08:00:00+03:00',
  retired_at: '2026-07-01T08:00:00+03:00',
  notes: 'استُبدل بجهاز أحدث',
  created_by: null,
  created_at: '2024-01-01T08:00:00+03:00',
}

/** Every fixture device this file owns — the denominator every count below is computed from. */
const ALL_ROWS: readonly DeviceRow[] = [QA_UNCRED, QA_CRED, QA_RETIRED]

/** `listDevicesQuerySchema.include_retired` defaults false (`device.ts:180`). */
const ACTIVE_ROWS: readonly DeviceRow[] = ALL_ROWS.filter((row) => row.retired_at === null)

/**
 * `GET /api/devices`'s totals span the WHOLE registry regardless of the `?site=` filter or
 * `include_retired` (INV-9, `device.ts:208-224`'s own comment: "a page-local count … would
 * fall as the operator paged forward"). Computed from `ALL_ROWS` — never hand-typed — so it
 * cannot drift from the fixture it describes; built once so every test that serves the list
 * keeps the same totals no matter which rows the site filter narrows to.
 */
const REGISTRY_TOTALS: DeviceListResponse['totals'] = {
  active: ACTIVE_ROWS.length,
  retired: ALL_ROWS.length - ACTIVE_ROWS.length,
  without_credentials: ACTIVE_ROWS.filter((row) => row.connection === 'pull' && !row.has_credentials).length,
  by_connection: {
    pull: ALL_ROWS.filter((row) => row.connection === 'pull').length,
    export_file: ALL_ROWS.filter((row) => row.connection === 'export_file').length,
    client_device: ALL_ROWS.filter((row) => row.connection === 'client_device').length,
    none: ALL_ROWS.filter((row) => row.connection === 'none').length,
  },
}

function devicesResponse(rows: readonly DeviceRow[]): DeviceListResponse {
  return { rows, total_row_count: rows.length, totals: REGISTRY_TOTALS }
}

/**
 * `UnresolvedBadgeSighting` (`onboarding.ts:575-589`) — phase 1's real shape, scoped to
 * QA_UNCRED's device. Distinct digits from `UNRESOLVED_BADGES` (`employees.ts:192-198`:
 * 7741, 7802, 9013, 4408, 6120) so the boundary test below cannot pass by accident.
 */
const QA_SIGHTING: UnresolvedBadgeSighting = {
  id: '01SIGHTING0000000000QA1',
  raw_badge: 'QA-BADGE-01',
  device_serial: 'QA-DEV-01',
  site_id: 'CEM',
  first_seen_at: '2026-08-03T05:58:00+03:00',
  last_seen_at: '2026-08-25T18:04:00+03:00',
  punch_count: 41,
  status: 'open',
  resolved_person_id: null,
  resolved_by: null,
  resolved_at: null,
}

/**
 * `GET /api/sites` — the catalogue A-15 builds BOTH of its site pickers from as of the
 * 22 Sep fix. It read `packages/seed-data`'s `SITES` before, whose ids ('CEM', 'JPMC')
 * are the prototype's own and not the ones `site.id` holds; every option it rendered
 * therefore filtered the registry to nothing and posted a `site_id` no FK would take.
 *
 * These two rows keep the fixture ids the device rows above already carry, so the
 * `?site=CEM` and `site_id: 'CEM'` assertions below still say exactly what they said —
 * only now the value they assert came off the wire instead of out of a frozen constant.
 * The ORDER matters to one test: the create dialog defaults to the first row the server
 * sent, which is why `QA_SITE_CEM` is first here.
 */
const QA_SITE_CEM: SiteRow = {
  id: 'CEM',
  legal_entity_id: 'TAJWAL',
  client_id: 'CL-01',
  code: 'CEM',
  name_ar: 'سمنترا',
  name_en: 'Cementra',
  geo_label: 'الرشادية — الطفيلة',
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'blue',
  archived_at: null,
  created_by: null,
  created_at: '2026-01-01T00:00:00+03:00',
}

const QA_SITE_JPMC: SiteRow = {
  ...QA_SITE_CEM,
  id: 'JPMC',
  client_id: 'CL-02',
  code: 'JPMC',
  name_ar: 'الفوسفات — الشيدية',
  name_en: 'JPMC Shadeeh',
  geo_label: 'الشيدية — معان',
  tone: 'emerald',
}

const QA_SITES: readonly SiteRow[] = [QA_SITE_CEM, QA_SITE_JPMC]

/**
 * `GET /api/devices/badges` — the enrolled badges A-15 shows in «البطاقات المسجّلة», counts
 * in «عدد البطاقات» and totals in the «بطاقات مسجّلة» KPI. All three read `EMPLOYEES`
 * (`packages/seed-data`) until 22 Sep, flattened and matched to devices by SERIAL.
 *
 * That seed match is why no test here caught it: the prototype's serials are
 * `CEM-DEV-01`-shaped and this file's fixtures are `QA-DEV-01`-shaped, so the panel was
 * simply always empty under the fixtures — while against the real registry, whose seed
 * reuses the prototype's serials, it showed plausible people with no relationship to the
 * row on screen. The KPI is the loud one: it rendered `ALL_BADGES.length`, a number in the
 * hundreds, whatever the registry held.
 *
 * FOUR rows on TWO serials, one of them ENDED — so «ساري» and a closed period are both
 * exercised, and so `totals` can be made to disagree with `rows.length` on purpose below.
 */
const BADGE_LIVE: DeviceBadgeRow = {
  id: '01BADGE00000000000000QA1',
  device_serial: 'QA-DEV-01',
  value: 'QA-CARD-11',
  kind: 'client_badge',
  person_id: '01PERSON00000000000000QA',
  person_name_ar: 'موظف الاختبار',
  master_job_number: 'QA-1001',
  job_title_ar: 'فني صيانة',
  valid_from: '2026-01-01',
  valid_to: null,
  source: 'fixture',
  created_at: '2026-01-01T08:00:00+03:00',
}

/** The handover: the SAME device, a period that CLOSED. `DeviceBadgeRow`'s own note — one
 *  row per chain per period, never one per person — is what this row exists to hold. */
const BADGE_ENDED: DeviceBadgeRow = {
  ...BADGE_LIVE,
  id: '01BADGE00000000000000QA2',
  value: 'QA-CARD-12',
  person_id: '01PERSON00000000000000QB',
  person_name_ar: 'موظف الاختبار الثاني',
  master_job_number: 'QA-1002',
  /** Null is a REAL state: a badge outliving the contract that justified it. */
  job_title_ar: null,
  valid_from: '2025-03-01',
  valid_to: '2026-02-28',
}

/** Two more on the OTHER serial — they never belong in the panel, and always in the totals. */
const BADGE_OTHER_A: DeviceBadgeRow = {
  ...BADGE_LIVE,
  id: '01BADGE00000000000000QA3',
  device_serial: 'QA-DEV-02',
  value: 'QA-CARD-21',
}
const BADGE_OTHER_B: DeviceBadgeRow = {
  ...BADGE_LIVE,
  id: '01BADGE00000000000000QA4',
  device_serial: 'QA-DEV-02',
  value: 'QA-CARD-22',
}

const ALL_BADGE_ROWS: readonly DeviceBadgeRow[] = [BADGE_LIVE, BADGE_ENDED, BADGE_OTHER_A, BADGE_OTHER_B]

/**
 * INV-9 again, and the whole point of this shape: `device` narrows `rows` and NOTHING else.
 * Computed from the fixtures — never hand-typed — so the totals cannot drift from the rows
 * they describe, and so a screen recounting `rows` client-side gets 2 where 4 is the answer.
 */
const BADGE_TOTALS: DeviceBadgeListResponse['totals'] = {
  live: ALL_BADGE_ROWS.filter((row) => row.valid_to === null).length,
  ended: ALL_BADGE_ROWS.filter((row) => row.valid_to !== null).length,
  by_device_serial: ALL_BADGE_ROWS.reduce<Record<string, number>>((acc, row) => {
    acc[row.device_serial] = (acc[row.device_serial] ?? 0) + 1
    return acc
  }, {}),
}

/**
 * `GET /api/persons` — the unresolved-badge panel's candidate list, which read
 * `employeesBySite` (`packages/seed-data`) until the same fix. One row is enough: no test
 * below asserts the select's contents, and serving the route is what keeps the panel from
 * sitting on a 501 while the tests that DO assert the panel's badge run beside it.
 * `sites` is every site the person holds a live contract at (`identity.ts:661`).
 */
const QA_PERSON: PersonListRow = {
  id: '01PERSON00000000000000QA',
  master_job_number: 'QA-1001',
  name_ar: 'موظف الاختبار',
  status: 'active',
  sites: ['CEM'],
  attendance_types: [],
  tags: [],
  merged: false,
}

// ── the fetch stub (PD-164 / A.6): every screen spec builds its own ─────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so one test can override a default without unstubbing. */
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
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match) : route.reply
      // A response FACTORY, not a shared response — a body stream can be consumed once
      // (`a09.spec.tsx`'s own note), and two readers of one query must not make the second
      // one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a15.spec.tsx has no route for ${method} ${url}`,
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
 * The seeded starting state: the registry (site-filterable, totals constant across the
 * filter — INV-9) and the unresolved-badge panel, both served from the real contracts.
 */
function serveSeededState() {
  serve('GET', /^\/api\/devices(?:\?(.*))?$/, (match) => {
    const site = new URLSearchParams(match[1] ?? '').get('site')
    const rows = site ? ACTIVE_ROWS.filter((row) => row.site_id === site) : ACTIVE_ROWS
    return { body: devicesResponse(rows) }
  })
  serve('GET', /^\/api\/identity\/unresolved-badges(?:\?.*)?$/, {
    body: { rows: [QA_SIGHTING], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/sites(?:\?.*)?$/, {
    body: { rows: QA_SITES, total_row_count: QA_SITES.length, totals: {} },
  })
  serve('GET', /^\/api\/persons(?:\?.*)?$/, {
    body: { rows: [QA_PERSON], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/devices\/badges(?:\?(.*))?$/, (match) => {
    const device = new URLSearchParams(match[1] ?? '').get('device')
    const rows = device ? ALL_BADGE_ROWS.filter((row) => row.device_serial === device) : ALL_BADGE_ROWS
    return { body: { rows, total_row_count: rows.length, totals: BADGE_TOTALS } }
  })
}

/** The toolbar's site options, once `GET /api/sites` has landed — the create dialog's own
 *  default is the first of them, so a test that opens the dialog must wait for this. */
async function awaitSiteCatalogue() {
  await waitFor(() =>
    expect(
      within(siteFilterSelect()).queryAllByRole('option').length,
      'the site filter never grew past «كل المواقع» — GET /api/sites did not land',
    ).toBeGreaterThan(1),
  )
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A15.path]}>
        <A15Devices screen={A15} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

/** Locate a device row by the serial cell it renders — throws with a diagnosis, not `undefined`. */
function deviceRow(serial: string): HTMLElement {
  const row = screen.getAllByRole('row').find((candidate) => (candidate.textContent ?? '').includes(serial))
  if (!row) {
    throw new Error(`A-15 shows no row for ${serial} — the registry is not reading GET /api/devices`)
  }
  return row
}

/**
 * `Modal` sets no `role="dialog"` (`src/ui/Modal.tsx`) — the overlay is what identifies it.
 * Verbatim from `r08.spec.tsx:661-670`, kept local per this task's no-shared-support rule.
 */
function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('no form is open — the action did not open one')
  return dialog
}

/** The input/select of the `<Field>` whose label matches (`r08.spec.tsx:674-689`). */
function fieldControl(label: RegExp, root: HTMLElement): HTMLElement {
  const labels = Array.from(root.querySelectorAll<HTMLElement>('label'))
  const found = labels.find((candidate) => label.test(candidate.textContent ?? ''))
  if (!found) throw new Error(`no field labelled ${label} in this form`)
  const inner = found.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  const control = found.parentElement?.querySelector<HTMLElement>('input, select, textarea')
  if (!control) throw new Error(`the field labelled ${label} has no control in it`)
  return control
}

/**
 * The toolbar's own site filter, scoped past the unresolved-badge panel's per-sighting
 * `<Select>` (`A15Devices.tsx:183`, inside `unresolved.map(...)`) — a bare
 * `getByRole('combobox')` is ambiguous the instant `serveSeededState`'s one sighting renders
 * its own candidate select beside this one, which is exactly what happens once P3-T18 wires
 * the panel. `الموقع:` (`A15Devices.tsx:128`) is the toolbar chip's own label and appears
 * nowhere else on screen, so scoping to its parent `<div>` reaches only the toolbar's
 * `<select>` (`:129`), never the panel's.
 */
function siteFilterSelect(): HTMLElement {
  const chip = screen.getByText('الموقع:').closest('div')
  if (!chip) throw new Error('the site-filter chip has no wrapping element')
  return within(chip).getByRole('combobox')
}

/**
 * The cell of `deviceRow(serial)` under the registry-table header whose text matches — the
 * only way to read «عدد البطاقات» without matching whatever else on the row happens to be
 * that number. Scoped to the registry's own `<table>` (the one carrying the serial), so the
 * badge panel's table beside it cannot answer for it.
 */
function deviceCell(serial: string, header: string): string {
  const row = deviceRow(serial)
  const table = row.closest('table')
  if (!table) throw new Error(`the row for ${serial} is not in a table`)
  const headers = Array.from(table.querySelectorAll('thead th'))
  const index = headers.findIndex((th) => (th.textContent ?? '').includes(header))
  if (index < 0) throw new Error(`the registry table has no «${header}» column`)
  const cell = row.querySelectorAll('td')[index]
  if (!cell) throw new Error(`the row for ${serial} has no cell under «${header}»`)
  return (cell.textContent ?? '').trim()
}

/** The badge dialog — opened by clicking a registry row, located by its own title, which
 *  names the selected device (24 Sep: a dialog, no longer a standing panel). */
function badgePanel(): HTMLElement {
  const title = screen.getByText(/^البطاقات المسجّلة على /)
  const dialog = title.closest('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('the enrolled-badge dialog has no overlay around its title')
  return dialog as HTMLElement
}

/** The value cell of the KPI card whose label matches — robust to whatever number lands there. */
function kpiValue(label: string): string {
  const labelNode = screen.getByText(label)
  const card = labelNode.closest('.card')
  if (!card) throw new Error(`no KPI card found for label "${label}"`)
  const value = card.querySelector('.text-2xl')
  if (!value) throw new Error(`KPI card "${label}" has no value node`)
  return (value.textContent ?? '').trim()
}

// ── the landed prototype mounts cleanly (category (c)'s own precondition) ───────────────

describe('the landed prototype mounts cleanly against its own local dataset', () => {
  it('renders the KPI row and the device registry table without throwing', () => {
    // No route served: this proves the component does not crash reaching for a network
    // response that never comes, which is what makes every later timeout below "the screen
    // does not ask yet" rather than "the screen throws" — the difference between a red
    // spec and a failed task this brief calls out by name.
    mount()
    expect(screen.getByText('سجل الأجهزة')).toBeTruthy()
    expect(screen.getByText('إجمالي الأجهزة')).toBeTruthy()
  })
})

// ── the registry is GET /api/devices, never packages/seed-data ──────────────────────────

describe('the registry comes from GET /api/devices, never packages/seed-data (CONVENTIONS §6:98)', () => {
  it('asks the server for the registry on mount', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/devices(\?|$)/).length,
        'A-15 never asked for GET /api/devices — it is still reading the module-level DEVICES',
      ).toBeGreaterThan(0),
    )
  })

  it("renders this file's own fixture devices, and none of the prototype's static ten", async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => deviceRow('QA-DEV-01'))
    expect(within(row).getByText(QA_UNCRED.name)).toBeTruthy()
    expect(row.textContent).toContain(QA_UNCRED.serial)

    // `CEM-DEV-01` is the first of `packages/seed-data/src/attendance.ts`'s ten static
    // devices (`:280`). CONVENTIONS §6 requires the fake-data fallback DELETED, not
    // commented out, on wiring — a screen that still shows it is reading DEVICES, not the
    // server this test served.
    expect(
      screen.queryAllByText('CEM-DEV-01'),
      'the prototype fixture is still being rendered — the registry is reading DEVICES',
    ).toHaveLength(0)
  })

  it('never claims an uncredentialed device is «سليم» — that is a health verdict this endpoint does not carry', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => deviceRow('QA-DEV-01'))
    // `DeviceRow` (`device.ts:184-207`) has no health/status field at all. «سليم» is the
    // prototype's own fabricated three-word vocabulary (`packages/seed-data/src/
    // attendance.ts:266-277`) built from fields (`punches24h`, `failures`, `silentHours`)
    // this contract does not return — rendering it for QA-DEV-01 (has_credentials: false,
    // never proven to have pulled anything, PD-154/PD-157) would imply an active, healthy
    // poll the registry has no evidence for.
    expect(
      within(row).queryAllByText('سليم'),
      'the row still shows the prototype\'s fabricated health verdict instead of the credential state the server actually sent',
    ).toHaveLength(0)
  })
})

// ── INV-9: totals span the whole registry, never a recount of the filtered page ────────

describe("INV-9: the registry totals are the server's totals, not a recount of the filtered page", () => {
  it('keeps «إجمالي الأجهزة» at the full registry while the site filter narrows the table to one', async () => {
    serveSeededState()
    mount()
    await waitFor(() => deviceRow('QA-DEV-01'))

    // Before the filter changes, the KPI already has to be reading `totals`
    // (active + retired = 3), not `rows.length` of the two ACTIVE rows the default
    // (`include_retired=false`) call returns.
    expect(kpiValue('إجمالي الأجهزة')).toBe('3')

    // `listDevicesQuerySchema.site` (`device.ts:173`) exists precisely so the toolbar's own
    // filter (never the unresolved-badge panel's per-sighting select, see `siteFilterSelect`
    // above) can scope the SERVER call, not merely a client array — `serveSeededState`
    // answers `?site=CEM` with one row and the SAME totals. The options are the SERVER's
    // now (`GET /api/sites`), and jsdom drops a `change` to a value the select has no
    // option for — so the catalogue has to have landed before the filter can be driven.
    await awaitSiteCatalogue()
    fireEvent.change(siteFilterSelect(), { target: { value: 'CEM' } })

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/devices\?.*site=CEM/).length,
        'changing the site filter sent no scoped GET /api/devices?site=CEM — the filter is still local to the client array',
      ).toBeGreaterThan(0),
    )
    await waitFor(() => expect(deviceRow('QA-DEV-01')).toBeTruthy())
    expect(
      screen.queryAllByText('QA-DEV-02'),
      "the JPMC device is still on screen after filtering to CEM — the filter narrowed nothing",
    ).toHaveLength(0)

    // INV-9's whole point: the total the KPI states must not have fallen to match the one
    // row now visible.
    expect(
      kpiValue('إجمالي الأجهزة'),
      'the total shrank with the filter — it is recounting the page instead of reading totals',
    ).toBe('3')
  })
})

// ── the serial is the join — creation sends it, and the site, under their real names ────

describe('the serial is the join (device.ts:20-27) — creating a device sends it under the contract\'s own names', () => {
  it('sends nothing while the serial is left blank', () => {
    serveSeededState()
    mount()

    fireEvent.click(screen.getByRole('button', { name: 'إضافة جهاز' }))
    const dialog = openDialog()
    fireEvent.change(fieldControl(/^الموديل/, dialog), { target: { value: 'ZKTeco iClock-880' } })
    fireEvent.change(fieldControl(/^الموضع الفعلي/, dialog), { target: { value: 'بوابة الاختبار' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ وربط بالموقع' }))

    // `code.min(1)` (common.ts:87) refuses an empty serial, and the landed guard
    // (`A15Devices.tsx:67`) already refuses it locally too — this stays true before and
    // after wiring, so it is included as a documented invariant, not the file's red.
    expect(callsTo('POST', /^\/api\/devices$/)).toHaveLength(0)
  })

  it('posts the typed serial and the selected site under site_id — never siteId — to POST /api/devices', async () => {
    serveSeededState()
    mount()

    // The dialog's site defaults to the first row `GET /api/sites` sent, so the catalogue
    // has to be in hand before it opens — the screen reads no frozen `SITES[0]` any more.
    await awaitSiteCatalogue()
    fireEvent.click(screen.getByRole('button', { name: 'إضافة جهاز' }))
    const dialog = openDialog()
    // That first option is CEM (`QA_SITES[0]`) and is left at its default — the point of
    // this test is the KEY the value travels under, not the value itself.
    fireEvent.change(fieldControl(/^الرقم التسلسلي/, dialog), { target: { value: 'QA-DEV-99' } })
    fireEvent.change(fieldControl(/^الموديل/, dialog), { target: { value: 'ZKTeco iClock-880' } })
    fireEvent.change(fieldControl(/^الموضع الفعلي/, dialog), { target: { value: 'بوابة الاختبار' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ وربط بالموقع' }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/devices$/)
      if (posts.length === 0) {
        throw new Error('saving the new-device form sent no POST /api/devices — the modal is still local state')
      }
      return posts
    })
    expect(post?.url).toBe('/api/devices')
    // The header is the CLIENT's own contract, not merely something the endpoint accepts:
    // `app/src/api/client.ts:100` sends one on every non-GET unconditionally, already pinned
    // by `app/test/api-client.spec.ts:70`. A double-tap on a tablet must not enrol the device
    // twice.
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    const body = JSON.parse(String(post?.init.body ?? '{}')) as Record<string, unknown>
    expect(body.serial, 'the typed serial did not reach the request').toBe('QA-DEV-99')
    // `deviceFields` (`device.ts:76-126`) is a `strictObject`: `site_id`, never the
    // prototype's own `siteId` state key, and a body carrying `siteId` instead would be
    // REFUSED outright by the real schema, not merely unasserted here.
    expect(body.site_id, 'the site did not reach the request under its contract name, site_id').toBe('CEM')
    expect('siteId' in body, "the request still carries the prototype's local siteId key").toBe(false)
  })
})

// ── retirement, never deletion (INV-10) ──────────────────────────────────────────────────

describe('retirement, never deletion (INV-10, CONVENTIONS.md:61)', () => {
  it('retires a device by posting a reason to POST /api/devices/{id}/retire, and never sends DELETE anywhere on this screen', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => deviceRow('QA-DEV-01'))
    fireEvent.click(row)

    // No retirement control exists in the landed prototype at all (grepped: no
    // "تقاعد"/"إخراج"/"أرشفة" button anywhere in `A15Devices.tsx`). The regex below is a
    // best-effort guess at the wiring lane's eventual copy, in the spirit of
    // `a09.spec.tsx`'s `openDryRun`/`confirmActivation` helpers — if nothing matches,
    // `control` stays undefined and the `waitFor` below is what carries this test's red.
    const [retireButton] = screen.queryAllByRole('button', { name: /(تقاعد|إخراج من الخدمة|أرشفة الجهاز|إيقاف الجهاز)/ })
    if (retireButton) {
      fireEvent.click(retireButton)
      // `Field` associates no `htmlFor` with its control (see header) — a
      // `queryAllByRole('textbox', {name: /سبب/})` could never resolve here even once a
      // retire modal exists, since the accessible name would never form. `fieldControl` is
      // this file's own working substitute for exactly this gap (it already reaches the
      // create modal's fields above); guarded in a try/catch because the retire modal's
      // markup is not yet known, and `retireButton` itself is always undefined today.
      try {
        const dialog = openDialog()
        const reasonField = fieldControl(/سبب/, dialog)
        fireEvent.change(reasonField, { target: { value: 'استُبدل الجهاز بموديل أحدث' } })
      } catch {
        // no dialog/field yet — the POST assertion below is what carries this test's red.
      }
    }
    const [confirmButton] = screen.queryAllByRole('button', { name: /^(تأكيد|تقاعد)/ })
    if (confirmButton) fireEvent.click(confirmButton)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/devices\/[^/]+\/retire$/)
      if (posts.length === 0) {
        throw new Error(
          'A-15 offers no way to retire QA-DEV-01 — no POST /api/devices/{id}/retire was ' +
            'sent. INV-10 gives the app role no DELETE grant, so retirement is the ONLY way ' +
            'a device leaves the registry, and this screen has to offer it.',
        )
      }
      return posts
    })
    expect(post?.url).toBe(`/api/devices/${DEV_UNCRED_ID}/retire`)

    const body = JSON.parse(String(post?.init.body ?? '{}'))
    // `retireDeviceSchema` (`device.ts:162-170`) needs only `reason` (required) and an
    // optional `retired_at` — small enough to validate against the REAL schema rather than
    // hand-picked field checks, so a wrong shape fails here and not three files downstream.
    expect(
      () => retireDeviceSchema.parse(body),
      'the retire request does not satisfy retireDeviceSchema',
    ).not.toThrow()
    // Same client contract as the create test above: `client.ts:100` sends this on every
    // non-GET, pinned by `api-client.spec.ts:70`.
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // INV-10, stated as a network fact rather than a comment: whatever affordance the
    // wiring lane builds, it must never reach for the delete this role does not have.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'this screen sent a DELETE — the app role has no DELETE grant on device (INV-10)',
    ).toHaveLength(0)
  })

  it('a retired device stays visible and selectable — never as if it had been deleted, because its punches remain evidence', async () => {
    // Retired devices are the server's decision about what a query returns, not this
    // screen's — the fact under test is what A-15 does with a retired row it WAS handed,
    // not how it asks for one, so the default route here serves the whole registry.
    serve('GET', /^\/api\/devices(?:\?(.*))?$/, { body: devicesResponse(ALL_ROWS) })
    serve('GET', /^\/api\/identity\/unresolved-badges(?:\?.*)?$/, {
      body: { rows: [], total_row_count: 0, totals: {} },
    })
    mount()

    const row = await waitFor(() => deviceRow('QA-DEV-03R'))
    fireEvent.click(row)

    // Selecting a retired device has to behave exactly like selecting a live one — its own
    // "registered badges" panel opens with ITS serial, never a blank archived stub and
    // never a row that silently vanished. `retired_at` (`device.ts:202`) is non-null —
    // INV-10's only end state — and the row is still exactly the row it always was.
    await waitFor(() =>
      expect(
        screen.getAllByText(/QA-DEV-03R/).length,
        "selecting the retired device did not open its own panel — it reads as gone, not retired",
      ).toBeGreaterThanOrEqual(2), // once in the table, once in the panel title
    )
  })
})

// ── enrolled badges: GET /api/devices/badges, not packages/seed-data's EMPLOYEES ────────

describe("the enrolled badges are GET /api/devices/badges, never packages/seed-data's EMPLOYEES (CONVENTIONS §6:98)", () => {
  it('reads only the badge TOTALS on load, and one paged page of a device\'s badges only once its row is clicked', async () => {
    serveSeededState()
    mount()
    await waitFor(() => deviceRow('QA-DEV-01'))

    // On load: the totals read — one row, no device — and nothing narrowed to a device yet.
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/devices\/badges\?.*limit=1(&|$)/).length, 'the page never read the badge totals').toBeGreaterThan(0),
    )
    expect(callsTo('GET', /^\/api\/devices\/badges\?.*device=/), 'a device\'s badges were fetched before any row was clicked').toHaveLength(0)
    expect(callsTo('GET', /^\/api\/devices\/badges\?.*limit=500/), 'the badges are still read as a 500-row option list').toHaveLength(0)

    fireEvent.click(deviceRow('QA-DEV-01'))
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/devices\/badges\?(?=.*device=QA-DEV-01)(?=.*page=1)(?=.*limit=50)/).length,
        'opening the dialog did not ask for page 1 of QA-DEV-01\'s badges at 50 a page',
      ).toBeGreaterThan(0),
    )
  })

  it('shows no badge dialog until a registry row is clicked', async () => {
    serveSeededState()
    mount()
    await waitFor(() => deviceRow('QA-DEV-01'))
    expect(screen.queryByText(/^البطاقات المسجّلة على /)).toBeNull()
    fireEvent.click(deviceRow('QA-DEV-01'))
    await waitFor(() => expect(within(badgePanel()).getByText(/QA-DEV-01/)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }))
    expect(screen.queryByText(/^البطاقات المسجّلة على /)).toBeNull()
  })

  it("shows the server's badge, its owner and its period — and follows the row the operator clicks", async () => {
    serveSeededState()
    mount()
    await waitFor(() => deviceRow('QA-DEV-01'))
    fireEvent.click(deviceRow('QA-DEV-01'))

    const panel = await waitFor(() => {
      const found = badgePanel()
      if (!within(found).queryByText(BADGE_LIVE.value)) throw new Error('the panel has not rendered the served badge yet')
      return found
    })
    expect(within(panel).getByText(BADGE_LIVE.person_name_ar), 'the badge is on screen without the man it belongs to').toBeTruthy()
    expect(within(panel).getByText('ساري'), 'the open-ended period does not read as «ساري»').toBeTruthy()
    // The closed period is the handover — the row that proves this is one row per chain per
    // PERIOD, and the one whose `job_title_ar` is null (no live contract at this site).
    expect(within(panel).getByText(BADGE_ENDED.person_name_ar)).toBeTruthy()
    expect(within(panel).getByText(/لا عقد ساري في هذا الموقع/), "a null job title is rendered as an absent contract, not as a blank").toBeTruthy()
    // The OTHER serial's badges are served by the same route and must never be in this panel.
    expect(
      within(panel).queryAllByText(BADGE_OTHER_A.value),
      "QA-DEV-02's badge is in QA-DEV-01's panel — the panel is filtering nothing",
    ).toHaveLength(0)

    // Clicking the other device re-asks for ITS badges: the panel is a server read, not a
    // client partition of one list it fetched once.
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }))
    fireEvent.click(deviceRow('QA-DEV-02'))
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/devices\/badges\?.*device=QA-DEV-02/).length,
        'selecting another device did not re-ask the server for its badges',
      ).toBeGreaterThan(0),
    )
    await waitFor(() => expect(within(badgePanel()).getByText(BADGE_OTHER_A.value)).toBeTruthy())
  })

  it('reads the column and the KPI from totals — never from the rows the panel happens to hold (INV-9)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => deviceRow('QA-DEV-01'))
    fireEvent.click(deviceRow('QA-DEV-01'))
    await waitFor(() => expect(within(badgePanel()).getByText(BADGE_LIVE.value)).toBeTruthy())

    // The panel holds TWO rows (QA-DEV-01's). The estate holds FOUR. A screen counting what
    // it fetched says 2 here; `totals.live + totals.ended` says 4, and 4 is the answer.
    expect(
      kpiValue('بطاقات مسجّلة'),
      'the KPI counted the panel instead of reading totals — or is still reading ALL_BADGES.length',
    ).toBe(String(BADGE_TOTALS.live + BADGE_TOTALS.ended))

    // And the per-row column is `by_device_serial`, which answers for a device whose badges
    // this page never fetched — QA-DEV-02's two, while QA-DEV-01 is the one selected.
    expect(deviceCell('QA-DEV-02', 'عدد البطاقات'), "the column cannot answer for an unselected device — it is not reading by_device_serial").toBe(
      String(BADGE_TOTALS.by_device_serial['QA-DEV-02']),
    )
    expect(deviceCell('QA-DEV-01', 'عدد البطاقات')).toBe(String(BADGE_TOTALS.by_device_serial['QA-DEV-01']))
  })
})

// ── unresolved badges: phase 1's landed endpoint, not seed-data ─────────────────────────

describe("unresolved badges are GET /api/identity/unresolved-badges (phase 1, landed) — the mapping mechanics are e04.spec.tsx's, not re-proven here", () => {
  it("asks the server for sightings and shows this file's own badge, never the prototype's fixed digits", async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/identity\/unresolved-badges(\?|$)/).length,
        'A-15 never asked for GET /api/identity/unresolved-badges — the panel is still reading the module-level UNRESOLVED_BADGES',
      ).toBeGreaterThan(0),
    )
    // The sightings live behind their own tab beside the registry — hidden until chosen.
    expect(screen.queryAllByText('QA-BADGE-01')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /بطاقات مجهولة تحتاج مالكاً/ }))
    await waitFor(() => expect(screen.getAllByText('QA-BADGE-01').length).toBeGreaterThan(0))
    expect(screen.queryByText('عدد البطاقات'), 'the registry table stays on screen beside the sightings').toBeNull()

    // `7741` is `UNRESOLVED_BADGES[0].badge` (`packages/seed-data/src/employees.ts:193`) —
    // its presence would mean the panel is still fixture-fed regardless of what this test
    // just waited for.
    expect(
      screen.queryAllByText('7741'),
      "the prototype's own unresolved-badge fixture is still on screen",
    ).toHaveLength(0)
  })
})
