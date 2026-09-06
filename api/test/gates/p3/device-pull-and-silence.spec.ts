import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { deviceId } from '../../../db/seed/p3/devices.js'
import { loadDeviceAlertRules, loadDevicePullsAndAlerts } from '../../../db/seed/p3/estate.js'
import { ensureCorpusDevicesFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:67` — a reader that has gone quiet, and how the system is supposed to say so.
 *
 * ## The row this file is NOT testing, and why
 *
 * `gate.md:67`, verbatim: «a pull with no credentials records `skipped_no_credentials` and
 * **raises a device alert after `silent_hours`**; a successful pull clears it». `gate.md:120`
 * (§2a) says the row is **false as written** and rewrites it rather than annotating it
 * (PD-154, `DECISIONS.md:357`; R-22, `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:1055`).
 * Two of its three clauses cannot be the file's subject:
 *
 *   - **"raises a device alert after `silent_hours`"** conflates two different conditions.
 *     `device.ts:291-296` states the rule in as many words: *"Raising `silent` on top of
 *     `no_credentials` would be two alerts for one condition, and the one that gets fixed is
 *     the one that names the fix."* `0304:173-174`'s `UNIQUE (device_id, kind) WHERE
 *     cleared_at IS NULL` PERMITS either kind to exist — the constraint does not decide this,
 *     the ruling does — so a test asserting "raises `silent`" would be asserting the ONE thing
 *     PD-154 says must stop being true. The corrected positive clause is below.
 *   - **"a successful pull clears it" is UNREACHABLE in this phase, full stop.**
 *     `api/db/seed/p3/devices.ts:105` writes the literal `false` for `has_credentials` on
 *     every seeded device, and `api/test/fixtures/p3/index.ts:164-166` hardcodes the identical
 *     literal inside `ensureDeviceFixture`'s `INSERT … ON CONFLICT (serial) DO NOTHING` — so no
 *     fixture in this repository can produce a credentialed device even on request. (PD-154's
 *     own citation for the second hardcode, `fixtures/p3/index.ts:69`, has MOVED: that line is
 *     now mid-paragraph prose about `punch_event`'s column grants; the `has_credentials` INSERT
 *     is at :164-166 in the tree this file was written against. Reported, not fixed — see this
 *     lane's own report.) `spec.md:229` lists `BioTimeApi` under `PunchSource`'s
 *     implementations as "credentials pending … alert raised, never a fake success" (this
 *     brief cited `spec.md:226`, which is one paragraph earlier — R-1's `person_identifier`
 *     scoping text, not this sentence; MOVED, reported rather than silently copied). Asserting
 *     a cleared alert would require calling a success path that is architecturally absent for
 *     the whole phase.
 *
 * **The corrected positive clause, which §2 never names:** `DeviceSilence.state ===
 * 'not_polled'` for `ATR-DEV-01` — the `client_device` that is never polled at all, whose
 * `silent_since` would grow from enrolment forever. `api/test/fixtures/p3/index.ts:230` (this
 * lane's own fixture!) already says so verbatim: *"`device-pull-and-silence` asserts
 * `DeviceSilence.state === 'not_polled'` for exactly this row (PD-154)."* This file asserts
 * that, by name, and nothing about a cleared `silent` alert.
 *
 * ## What THIS file asserts instead — three FUTURE-correct HTTP shapes, all 404 today
 *
 *   1. `POST /api/devices/{id}/pull` on an uncredentialed, polled device answers `status:
 *      'skipped_no_credentials'` with a non-null `error` and `punch_count: 0` — the "reports
 *      it honestly" half of `gate.md:158` (§3a item 10), which survives the correction intact:
 *      *"Every seeded device is uncredentialed … The honest report is the WHOLE of what item
 *      10 can demonstrate in this phase."*
 *   2. `GET /api/devices/health` reads `ATR-DEV-01` as `{ state: 'not_polled', connection:
 *      'client_device', last_success_at: null }` — PD-154's own positive clause, by name.
 *   3. `GET /api/devices/health` reads a polled, uncredentialed device (`GAS-DEV-01`, the
 *      device `gate.md:158` itself names — *"the GAS device is silent"*) as `{ state:
 *      'awaiting_credentials' }` with EXACTLY ONE open alert (`no_credentials`) — never a
 *      second `silent` alert for the identical condition. The seed's own CURRENT double-write
 *      is documented alongside it as a GREEN, already-true fact (`estate.ts:262-272`) — not
 *      weakened into red to manufacture a failure that does not exist, and not silently
 *      repeated as if it were correct.
 *
 * `clock_drift` (`0304:156-157`) is asserted NOWHERE below. It has no detector anywhere in
 * this phase — `device.ts:486-488` says so in its own doc comment — and a test iterating the
 * full `device_alert.kind` vocabulary and expecting each to be reachable would be red forever
 * for a reason no task owes. This file names the two kinds the estate actually produces
 * (`no_credentials`, `silent`) and stops there.
 *
 * ## Where the red comes from
 *
 * `api/src/operations/attendance/devices.factories.ts:6-8` — `createDeviceService()` is
 * `owedBy('DeviceService', 'P3-T12')`. It never runs on any request below, because
 * `AttendanceDeviceModule` (`attendance-device.module.ts:19-20`) is registered with
 * `controllers: []` (`app.module.ts:21,120`), so every `/api/devices/*` path 404s in the real
 * error envelope before any handler, guard or service exists — the sanctioned red, never a
 * `500` and never a `403` (the thirteen attendance permission codes, including
 * `attendance.device_health.read` and `attendance.device.manage`, are already in
 * `api/test/authz/matrix.ts:289-290,1297,1305` and `asStaff()` grants the full `PERMISSIONS`
 * list, so a permission failure cannot masquerade as either outcome — PD-164).
 *
 * ## R-24 — shapes come from the contract, never from spec §4's prose
 *
 * The request/response shapes below are `packages/contracts/src/attendance/device.ts`'s own
 * `triggerDevicePullSchema` (:240-244), `DevicePullRow` (:246-265), `deviceHealthQuerySchema`
 * (:316-321), `DeviceHealthRow`/`DeviceSilence` (:282-314, :324-376) and `DeviceAlertRow`
 * (:492-505) — never reconstructed from spec.md's prose. Every path starts `/api`
 * (`platform/http/bootstrap.ts:26`, `app.setGlobalPrefix('api')`).
 *
 * ## R-16 / PD-148 — does not apply here
 *
 * `withAttendanceSettings` governs `legal_entity.ot_authorization_gate_from` and
 * `.sync_staleness_window_days`. Nothing below reads or writes either column — device
 * silence and alert suppression are computed from `device`, `device_pull`, `device_alert` and
 * `device_alert_rule` alone (`estate.ts:130-307`), none of which hangs off those two settings.
 * Checked and stated, per this file's own brief, rather than left unaddressed.
 *
 * ## Boundary — what this file does NOT re-prove
 *
 * `seed-idempotent.spec.ts` (LANDED) owns the seeded estate's own SHAPE: that `device`,
 * `device_alert_rule`, `device_pull` and `device_alert` re-seed to identical rows with
 * identical ids and identical instants. (Its own header comment at :122 still says "ten
 * device rows" — PD-154 corrects this to **17** (`devices.ts:46-79`'s `everySerial()` is
 * deliberately wider than the ten named `DEVICES`); reported, not fixed, since that file is
 * not this lane's to edit.) This file never asserts a device COUNT anywhere, precisely so it
 * cannot collide with that ownership. `travel-matrix-symmetric.spec.ts` (this same wave, per
 * `docs/handoffs/…shared-surface.md:1312-1320` — not yet written as of this file) owns the
 * travel matrix; nothing below touches `travel_time_matrix` or `PUT /travel-matrix`.
 *
 * ## Why the heavier `describe` below uses exactly ONE `it()`
 *
 * `api/test/setup.ts`'s `beforeEach` truncates every business table before EACH test, not
 * each file (PD-147, ruling R-21). `seedThrough('p1')` plus the two `p3/estate.ts` loaders
 * below is not free — a full org and 240 persons, even though this file reads none of the
 * persons — so a second `it()` sharing that same seeded row would pay for the whole load a
 * second time for no additional coverage. Both halves of PD-154's ruling (today's documented
 * gap, tomorrow's corrected read) are asserted against the ONE seeded row, in one test, with
 * this paragraph as the header R-21 asks for.
 */

/**
 * `queue-actions.spec.ts`'s own helper, reproduced per-file by house convention (no shared
 * support file — R-21, and `app/test/pages/*`'s identical rule under PD-164 for the frontend
 * half). `allowed` names every status this request can legitimately answer with, TODAY (404)
 * or once P3-T12 lands. 403 and 500 are excluded unconditionally: `asStaff()` already grants
 * every attendance permission code, so a permission failure cannot masquerade as either
 * outcome, and an EMPTY `controllers: []` module cannot 500 (no handler exists to throw).
 */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject — the module is registered empty",
  ).not.toBe(500)
}

/** `DevicePullRow`'s shape (`device.ts:246-265`), typed loosely: today's response is a 404
 *  envelope carrying none of these fields, and a strict cast would throw before any `expect`
 *  in the test body ran. */
type DevicePullResponseBody = {
  id?: string
  device_id?: string
  status?: string
  punch_count?: number
  error?: string | null
}

/** `DeviceSilence`'s discriminated union (`device.ts:282-314`), flattened and loosened —
 *  every variant's fields folded into one optional bag, since the response is untyped JSON
 *  until the route exists. */
type DeviceSilenceBody = {
  state?: string
  connection?: string
  last_success_at?: string | null
  since?: string
  silent_for?: { seconds?: number }
}

/** `DeviceAlertRow`'s shape (`device.ts:492-505`), loosened the same way. */
type DeviceAlertBody = { kind?: string; cleared_at?: string | null }

/** `DeviceHealthRow` (`device.ts:324-376`) and `DeviceHealthResponse` (:378-390), loosened. */
type DeviceHealthResponseBody = {
  rows?: readonly {
    serial?: string
    connection?: string
    has_credentials?: boolean
    silence?: DeviceSilenceBody
    open_alerts?: readonly DeviceAlertBody[]
  }[]
  total_row_count?: number
}

describe('device-pull-and-silence — gate.md:67, rewritten by §2a and PD-154', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('a manual pull on an uncredentialed device reports it honestly (gate.md:158, §3a item 10)', () => {
    it("POST /api/devices/{id}/pull answers skipped_no_credentials, punch_count 0, and a non-null error — never a fake success (device.ts:253-262)", async () => {
      // Cheap and sanctioned for exactly this: `ensureCorpusDevicesFixture` is a p3/index.ts
      // helper whose own doc comment (:230-232) names this file as a caller. Karaj keeps the
      // helper's default `connection: 'pull'` and `has_credentials: false` — the precondition
      // PD-154's whole ruling is about (`ensureDeviceFixture`, `p3/index.ts:157-175`).
      const { karaj } = await ensureCorpusDevicesFixture()
      const { agent } = await app.asStaff()

      // `triggerDevicePullSchema` (device.ts:240-244) is `strictObject({ period })`, period
      // nullable-default-null — an empty body is the whole legal request.
      const response = await agent.post(`/api/devices/${karaj.id}/pull`).send({})
      assertSanity(response, [404, 201])
      // 201 — Nest's own default for a POST with no `@HttpCode()` on the route
      // (`platform/http/idempotency.interceptor.ts:33-34`), the same convention
      // `queue-actions.spec.ts` follows for its own four action POSTs; no PD pins a
      // different status for this endpoint.
      expect(response.status, `POST .../pull: got ${response.status}`).toBe(201)

      const body = response.body as DevicePullResponseBody
      expect(
        body.status,
        'PRD §11.3: credentials are pending for the whole estate — this is what "reports it honestly" means',
      ).toBe('skipped_no_credentials')
      expect(
        body.punch_count,
        '`device_pull_count_only_on_success` (device.ts:253-257): zero unless status is succeeded — a skip is never a fake success',
      ).toBe(0)
      expect(
        body.error,
        'non-null whenever status is failed or skipped_no_credentials (device.ts:261-262)',
      ).toEqual(expect.any(String))
    })

    it('FAL-4 (PD-219) — the pull writes a real device_pull row in the request transaction, and a second POST writes a second, DIFFERENT row (PD-157: no idempotency)', async () => {
      // S3 (review) — A DOCUMENTED LIMIT: the read-back below runs AFTER the HTTP response
      // returns, over a separate `ownerPool()` connection, so it cannot see WHICH transaction
      // the row committed in — an implementation that writes `device_pull` in its OWN,
      // separately-committed transaction (rather than the request's) would pass every
      // assertion here identically. Proving "in the request transaction" the way FAL-1 proves
      // same-transaction persistence (a deliberate rollback) is not available over HTTP: this
      // file has no hook to roll the request's own transaction back from outside it.
      const { karaj } = await ensureCorpusDevicesFixture()
      const { agent } = await app.asStaff()

      const first = await agent.post(`/api/devices/${karaj.id}/pull`).send({})
      assertSanity(first, [404, 201])
      expect(first.status, `POST .../pull (first): got ${first.status}`).toBe(201)
      const firstBody = first.body as DevicePullResponseBody
      expect(
        firstBody.id,
        "DevicePullRow.id — the response IS the persisted row's identity (PD-219)",
      ).toEqual(expect.any(String))
      const firstId = firstBody.id
      if (!firstId) throw new Error('unreachable — asserted a string above')

      const { rows: firstRows } = await ownerPool().query<{
        id: string
        device_id: string
        status: string
        error: string | null
        punch_count: number
        window_start: string | null
        window_end: string | null
        import_batch_id: string | null
      }>(
        `SELECT id, device_id, status, error, punch_count, window_start, window_end, import_batch_id
           FROM device_pull WHERE id = $1`,
        [firstId],
      )
      expect(firstRows, 'PD-219 — the pull writes a real row, not a literal returned in the response').toHaveLength(
        1,
      )
      const row = firstRows[0]
      expect(row?.device_id).toBe(karaj.id)
      expect(row?.status).toBe('skipped_no_credentials')
      expect(row?.error, 'device_pull_failed_has_reason (0304:111-112)').toEqual(expect.any(String))
      expect(row?.punch_count, 'device_pull_count_only_on_success (0304:117-118)').toBe(0)
      expect(
        row?.window_start,
        'PD-219 — the window is written even on a skip: "what did we ask for" is the first question',
      ).not.toBeNull()
      expect(row?.window_end).not.toBeNull()
      expect(row?.import_batch_id, 'a skipped pull claims no import batch').toBeNull()

      // A SECOND pull writes a SECOND row with a DIFFERENT id — PD-157: no idempotency, unlike
      // every other mutating endpoint (no Idempotency-Key on this route).
      const second = await agent.post(`/api/devices/${karaj.id}/pull`).send({})
      assertSanity(second, [404, 201])
      expect(second.status, `POST .../pull (second): got ${second.status}`).toBe(201)
      const secondBody = second.body as DevicePullResponseBody
      expect(
        secondBody.id,
        'PD-157 — a second POST is a second pull, not a replay of the first',
      ).not.toBe(firstId)
      const secondId = secondBody.id
      if (!secondId) throw new Error('unreachable — asserted a string above')

      const { rows: secondRows } = await ownerPool().query<{ id: string }>(
        'SELECT id FROM device_pull WHERE id = $1',
        [secondId],
      )
      expect(secondRows, 'a second, distinct device_pull row exists').toHaveLength(1)
    })
  })

  describe("ATR-DEV-01 — a client_device never polled, not_polled forever (PD-154)", () => {
    it("GET /api/devices/health reads ATR-DEV-01 as not_polled, connection carried, no silent_for at all (device.ts:303-314)", async () => {
      const { attarat } = await ensureCorpusDevicesFixture()
      const { agent } = await app.asStaff()

      const response = await agent.get('/api/devices/health')
      assertSanity(response, [404, 200])
      expect(response.status, `GET /api/devices/health: got ${response.status}`).toBe(200)

      const body = response.body as DeviceHealthResponseBody
      const row = body.rows?.find((r) => r.serial === attarat.serial)
      expect(row, `${attarat.serial} missing from /devices/health — is ensureCorpusDevicesFixture wired?`).toBeDefined()
      expect(row?.connection, 'the fixture registers Attarat as client_device, never pull').toBe('client_device')
      expect(
        row?.silence?.state,
        "the branch the seeded estate actually exercises — §2 never names it (PD-154)",
      ).toBe('not_polled')
      expect(
        row?.silence?.last_success_at,
        'no device_pull row exists for a serial nothing ever polls',
      ).toBeNull()
      expect(
        row?.silence && 'silent_for' in row.silence,
        '`not_polled` deliberately carries NO `silent_for` (device.ts:279-280) — a zero there would read as healthy',
      ).toBe(false)
    })
  })

  describe(
    'a polled, uncredentialed device — awaiting_credentials suppresses silent, one alert not two (PD-154, R-22)',
    () => {
      beforeEach(async () => {
        await seedThrough('p1')
        await loadDeviceAlertRules()
        await loadDevicePullsAndAlerts()
      })

      it(
        "TODAY the seed still raises BOTH kinds for one device (green, documented, estate.ts:262-272); " +
          'the FUTURE health read must suppress it to exactly one (red, device.ts:291-296)',
        async () => {
          // The precondition PD-154's ruling is about: GAS-DEV-01 is gate.md:158's own worked
          // example ("the GAS device is silent"), polled and uncredentialed like the rest of
          // the nine.
          const { rows: deviceRows } = await ownerPool().query<{
            connection: string
            has_credentials: boolean
          }>('SELECT connection, has_credentials FROM device WHERE id = $1', [deviceId('GAS-DEV-01')])
          expect(deviceRows[0], 'GAS-DEV-01 missing from device — is loadDevices() wired?').toBeDefined()
          expect(deviceRows[0]?.connection).toBe('pull')
          expect(
            deviceRows[0]?.has_credentials,
            'PRD §11.3, devices.ts:105: has_credentials is false for every seeded device',
          ).toBe(false)

          // TODAY the seed ALSO writes a second `silent` row for this same device
          // (estate.ts:262-272's two-alert loop) — a known, already-shipped gap PD-154
          // records rather than hides. It is deliberately NOT pinned as an `expect` here:
          // PD-154 obliges P3-T12 to remove exactly that second write
          // (DECISIONS.md:357 — "the honest fix is that the seed marks those devices
          // awaiting_credentials"), so an `expect(...).toEqual(['no_credentials', 'silent'])`
          // would go red the day P3-T12 does what the ruling requires of it — the same
          // self-contradiction (asserting today's absence AND tomorrow's presence in one
          // file) this file's own brief warns against. The only precondition this test
          // needs, and the only one guaranteed to survive that future seed fix, is that
          // `no_credentials` is open for GAS-DEV-01 today.
          const { rows: alertRows } = await ownerPool().query<{ kind: string }>(
            `SELECT kind FROM device_alert WHERE device_id = $1 AND cleared_at IS NULL ORDER BY kind`,
            [deviceId('GAS-DEV-01')],
          )
          expect(
            alertRows.map((r) => r.kind),
            'no_credentials must be open for GAS-DEV-01 today — the precondition the awaiting_credentials read below depends on',
          ).toContain('no_credentials')

          // RED: GET /api/devices/health 404s today. The FUTURE 200 asserted below is what
          // P3-T12 owes — ONE alert, not two, because awaiting_credentials suppresses silent.
          const { agent } = await app.asStaff()
          const response = await agent.get('/api/devices/health')
          assertSanity(response, [404, 200])
          expect(response.status, `GET /api/devices/health: got ${response.status}`).toBe(200)

          const body = response.body as DeviceHealthResponseBody
          const row = body.rows?.find((r) => r.serial === 'GAS-DEV-01')
          expect(row, 'GAS-DEV-01 missing from /devices/health').toBeDefined()
          expect(
            row?.silence?.state,
            'awaiting_credentials suppresses silent — one condition, one alert (device.ts:291-296, PD-154)',
          ).toBe('awaiting_credentials')

          const openKinds = (row?.open_alerts ?? []).map((a) => a.kind)
          expect(
            openKinds,
            "even on TODAY's seed — which may still write a second `silent` row alongside `no_credentials` (estate.ts:262-272, a known gap PD-154 records rather than hides) — the SERVICE's answer must never carry `silent` for an awaiting_credentials device",
          ).not.toContain('silent')
          expect(
            openKinds,
            "no_credentials is the one alert that survives — \"the one that gets fixed is the one that names the fix\" (device.ts:294-295)",
          ).toContain('no_credentials')
        },
      )
    },
  )
})
