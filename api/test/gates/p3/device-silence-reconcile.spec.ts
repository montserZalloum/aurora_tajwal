import type { DeviceAlertDetail, DeviceHealthResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLE_ID, seedRoles } from '../../../db/seed/access-control.js'
import { reconcileDeviceSilence } from '../../../src/operations/attendance/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T31 — §2.16's silent-alert half: `reconcileDeviceSilence(tx, asOf)` (PD-332), the job
 * PD-221 deferred and PD-277/PD-278 shaped (no scheduler, no HTTP route — a barrel symbol
 * `operations/attendance/index.ts` exports, exactly as `escalateOverdueQueueItems` is, and
 * called here exactly as `queue-sla-escalation.spec.ts` calls that one: inside
 * `withTransaction`). The orchestrator's falsifier, written FIRST (PD-179).
 *
 * ## Where the red comes from
 *
 * `devices/silence.job.ts` is the orchestrator's stub: it THROWS
 * `reconcileDeviceSilence is not implemented yet — P3-T31 owes it` (`not-implemented.ts`'s
 * `owedBy`). Every `it()` below that calls the job fails on that throw at its first call —
 * never on a missing export, never on a fixture error. Every assertion states the FUTURE
 * behaviour.
 *
 * ## What this file is really guarding (PD-332, one clause per fixture device)
 *
 *   1. **The comparison is `health.ts`'s, strictly.** BREACH ⇔ `silent_for.seconds >
 *      silent_hours × 3600` — the same `breaches_silent_hours` predicate (health.ts, PD-253/
 *      PD-280). D1 (7 h under a 6 h rule) breaches; D2 (5 h) does not; D3 (exactly 6 h) does
 *      NOT — the `>=` mutant dies on D3.
 *   2. **The rule resolves as `health.ts` resolves it** — the site's ENABLED rule over the
 *      entity default (`DISTINCT ON … ORDER BY (r.site_id IS NULL)`). D4 sits at site S2 whose
 *      own rule is 2 h: 3 h of silence breaches THAT rule and would not breach the default, so
 *      `silent_hours: 2` on its detail and S2's role on its row are the pins.
 *   3. **`never_succeeded` is measured from `enrolled_at`** (health.ts's `silenceFor`): D5 has
 *      no pull at all and was enrolled 10 h before `asOf` → raised with `last_success_at
 *      null` and `silent_for 36 000`.
 *   4. **PD-154: `awaiting_credentials` NEVER raises `silent`.** D6 is polled, uncredentialed,
 *      30 h silent, and already carries its `no_credentials` alert — after the job it carries
 *      exactly that one alert, untouched.
 *   5. **Non-pull and retired devices are never touched** (D7 `export_file`, D8 retired and
 *      dark for days).
 *   6. **The clearing is reachable.** «A successful pull clears it» (0304's table comment,
 *      gate.md:67) cannot be reached through `POST /devices/{id}/pull` this phase (PD-277: no
 *      credentialed source), so the job clears: D9 carries an OPEN `silent` alert and a
 *      `succeeded` pull 1 h before `asOf` → `cleared_at = asOf`, `cleared_by NULL` (the
 *      machine — 0304:162-165 keeps a human's dismissal distinguishable), `cleared_note NULL`.
 *   7. **Idempotent under the partial unique index** (`device_alert_one_live_per_kind`,
 *      0304:173-174): a second call at the same `asOf` raises and clears nothing; a call an
 *      hour later, after D1 gets a fresh success, clears D1's alert with `cleared_at` = that
 *      later instant.
 *   8. **`open_alerts` on `GET /devices/health` is the straight read** (PD-221 upheld): the
 *      raised `silent` alert appears on D1's row beside `breaches_silent_hours: true`, and D6
 *      shows one alert only.
 *   9. **Rules resolve per ENTITY** (`r.legal_entity_id = d.legal_entity_id`): a breaching
 *      device in the second legal entity with no rule there is left alone; with a rule there
 *      it is raised with THAT rule's role.
 *  10. **No rule → nothing** (D10: the only rule disabled).
 *
 * ## `asOf` is a literal
 *
 * `2026-08-20T12:00:00+03:00`, and every pull row sits at a fixed offset from it — never
 * `Date.now()` (`escalation.job.ts`'s own reasoning: a job that read the clock could only be
 * tested by moving the clock). The one read that DOES use the wall clock is the landed
 * `GET /devices/health` (guard 8), whose `breaches_silent_hours` measures from its own `now`;
 * every last success below is weeks in the past by then, so the pin holds on any day.
 *
 * ## Pins, sourced
 *
 *   · the return shape `{raised, cleared}` — PD-332; · `detail` shape — `device.ts:486-501`'s
 *     `silent` variant; · `raised_at = asOf`, `cleared_at = asOf`, `cleared_by NULL` — PD-332;
 *   · `notified_role_id` = the resolved rule's `escalates_to_role_id` — `pull.ts`'s
 *     `resolveEscalationRoleId` (PD-256 D11) applied to this kind; · strict `>` — health.ts
 *     (`silence.silent_for.seconds > Hours.fromDecimalHours(...).seconds`); · `has_credentials`
 *     flipped by a raw UPDATE on the SUBJECT rows — `ensureDeviceFixture` hardcodes `false`
 *     (PD-154's own note), and a credentialed device is exactly the state the raiser exists for.
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 */

const AS_OF = '2026-08-20T12:00:00+03:00'
const AS_OF_MS = Date.parse(AS_OF)
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** `asOf` shifted by whole hours (negative = before), as an ISO instant with the `Z` form. */
function shifted(hours: number): string {
  return new Date(AS_OF_MS + hours * HOUR_MS).toISOString()
}

const DEFAULT_SILENT_HOURS = 6
const S2_SILENT_HOURS = 2
const DEFAULT_ROLE = 'project_manager' as const
const S2_ROLE = 'site_manager' as const

const SITE_S2_ID = 'SITEF-T31C-S2'
const SITE_NORULE_ID = 'SITEF-T31C-N'
const CLIENT_ID = 'CLIF-T31C'

type AlertDbRow = {
  id: string
  device_id: string
  kind: string
  detail: Record<string, unknown>
  raised_at: Date
  cleared_at: Date | null
  cleared_by: string | null
  cleared_note: string | null
  notified_role_id: string | null
}

async function alertsOf(deviceId: string): Promise<AlertDbRow[]> {
  const { rows } = await ownerPool().query<AlertDbRow>(
    `SELECT id, device_id, kind, detail, raised_at, cleared_at, cleared_by, cleared_note, notified_role_id
       FROM device_alert WHERE device_id = $1 ORDER BY raised_at, id`,
    [deviceId],
  )
  return rows
}

async function openAlertsOf(deviceId: string): Promise<AlertDbRow[]> {
  return (await alertsOf(deviceId)).filter((row) => row.cleared_at === null)
}

async function countAlerts(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM device_alert')
  return Number(rows[0]?.n ?? '0')
}

async function insertSite(id: string, code: string, nameAr: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO client (id, code, name_ar, created_by) VALUES ($1, 'T31C', 'عميل T31C', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [CLIENT_ID],
  )
  await ownerPool().query(
    `INSERT INTO site (id, client_id, code, name_ar, created_by) VALUES ($1, $2, $3, $4, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [id, CLIENT_ID, code, nameAr],
  )
}

/** A rule row; `legalEntityId` null = the default entity (the column DEFAULT). */
async function insertRule(options: {
  id: string
  siteId: string | null
  silentHours: number
  roleId: string
  enabled?: boolean
  legalEntityId?: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO device_alert_rule (id, legal_entity_id, site_id, silent_hours, escalates_to_role_id, enabled)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET site_id = EXCLUDED.site_id, silent_hours = EXCLUDED.silent_hours,
       escalates_to_role_id = EXCLUDED.escalates_to_role_id, enabled = EXCLUDED.enabled,
       legal_entity_id = EXCLUDED.legal_entity_id`,
    [options.id, options.legalEntityId ?? null, options.siteId, options.silentHours, options.roleId, options.enabled ?? true],
  )
}

/** `device_pull` — `finished_at = started_at` unless a real duration is given (the D11 case);
 *  `error` NULL only on `succeeded` (`device_pull_failed_has_reason`, 0304:113-114). */
async function insertPull(
  id: string,
  deviceId: string,
  at: string,
  status: 'succeeded' | 'failed' | 'skipped_no_credentials',
  finishedAt: string = at,
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO device_pull (id, device_id, started_at, finished_at, status, punch_count, error)
     VALUES ($1, $2, $3::timestamptz, $6::timestamptz, $4, 0, $5)`,
    [id, deviceId, at, status, status === 'succeeded' ? null : `fixture ${status}`, finishedAt],
  )
}

async function insertAlert(options: {
  id: string
  deviceId: string
  kind: 'silent' | 'no_credentials'
  detail: DeviceAlertDetail
  raisedAt: string
  roleId: string | null
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO device_alert (id, device_id, kind, detail, raised_at, notified_role_id)
     VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, $6)`,
    [options.id, options.deviceId, options.kind, JSON.stringify(options.detail), options.raisedAt, options.roleId],
  )
}

async function setCredentialed(deviceIds: readonly string[]): Promise<void> {
  await ownerPool().query('UPDATE device SET has_credentials = true WHERE id = ANY($1::text[])', [[...deviceIds]])
}

type World = {
  roleId: string
  roleIdS2: string
  d1: string
  d2: string
  d3: string
  d4: string
  d5: string
  d6: string
  d7: string
  d8: string
  d9: string
  d1LastSuccessAt: string
  d6AlertId: string
  d9AlertId: string
}

/**
 * The main world (guards 1-8). Every polled device under test is CREDENTIALED by a raw
 * UPDATE on its own row; D6 alone stays `false`.
 */
async function seedWorld(): Promise<World> {
  await seedRoles()
  const roleId = ROLE_ID(DEFAULT_ROLE)
  const roleIdS2 = ROLE_ID(S2_ROLE)
  await insertSite(SITE_S2_ID, 'T31CS2', 'موقع T31C الثاني')
  await insertRule({ id: 'DARF-T31C-ENTITY', siteId: null, silentHours: DEFAULT_SILENT_HOURS, roleId })
  await insertRule({ id: 'DARF-T31C-S2', siteId: SITE_S2_ID, silentHours: S2_SILENT_HOURS, roleId: roleIdS2 })

  const d1 = (await ensureDeviceFixture('T31C-D01', { name: 'D1 breaching' })).id
  const d2 = (await ensureDeviceFixture('T31C-D02', { name: 'D2 fresh' })).id
  const d3 = (await ensureDeviceFixture('T31C-D03', { name: 'D3 boundary' })).id
  const d4 = (await ensureDeviceFixture('T31C-D04', { name: 'D4 site rule', siteId: SITE_S2_ID })).id
  const d5 = (await ensureDeviceFixture('T31C-D05', { name: 'D5 never succeeded' })).id
  const d6 = (await ensureDeviceFixture('T31C-D06', { name: 'D6 awaiting credentials' })).id
  const d7 = (await ensureDeviceFixture('T31C-D07', { name: 'D7 export file', connection: 'export_file' })).id
  const d8 = (await ensureDeviceFixture('T31C-D08', { name: 'D8 retired' })).id
  const d9 = (await ensureDeviceFixture('T31C-D09', { name: 'D9 clears' })).id
  await setCredentialed([d1, d2, d3, d4, d5, d7, d8, d9])

  // D7 (`export_file`): CREDENTIALED and enrolled 10 h before asOf with no pull — every input
  // of a `never_succeeded` breach except the connection. The `connection = 'pull'` predicate
  // is the ONLY thing that keeps it out (review B: with `enrolled_at = now()` the age clamped
  // to 0 and the predicate was unfalsified).
  await ownerPool().query('UPDATE device SET enrolled_at = $2::timestamptz WHERE id = $1', [d7, shifted(-10)])

  // D5: enrolled 10 h before asOf, never pulled. D8: enrolled 10 d before, retired 3 d before
  // (`device_retired_after_enrolled`, 0304:61-62), never pulled — dark for days and IGNORED.
  await ownerPool().query('UPDATE device SET enrolled_at = $2::timestamptz WHERE id = $1', [d5, shifted(-10)])
  // D6 enrolled 40 h before asOf: its `awaiting_credentials` silence is then a REAL 30 h+
  // (measured from the skip, not clamped to 0 by an `enrolled_at` of today), so only PD-154's
  // rule keeps `silent` off it — the kill pass found the never-raise protected by the clamp.
  await ownerPool().query('UPDATE device SET enrolled_at = $2::timestamptz WHERE id = $1', [d6, shifted(-40)])
  await ownerPool().query(
    'UPDATE device SET enrolled_at = $2::timestamptz, retired_at = $3::timestamptz WHERE id = $1',
    [d8, new Date(AS_OF_MS - 10 * DAY_MS).toISOString(), new Date(AS_OF_MS - 3 * DAY_MS).toISOString()],
  )

  const d1LastSuccessAt = shifted(-7)
  await insertPull('T31C-PULL-D1-OLD', d1, shifted(-30), 'failed')
  await insertPull('T31C-PULL-D1', d1, d1LastSuccessAt, 'succeeded')
  await insertPull('T31C-PULL-D2', d2, shifted(-5), 'succeeded')
  await insertPull('T31C-PULL-D3', d3, shifted(-DEFAULT_SILENT_HOURS), 'succeeded')
  await insertPull('T31C-PULL-D4', d4, shifted(-3), 'succeeded')
  await insertPull('T31C-PULL-D6', d6, shifted(-30), 'skipped_no_credentials')
  await insertPull('T31C-PULL-D9', d9, shifted(-1), 'succeeded')

  const d6AlertId = 'DALF-T31C-D6'
  await insertAlert({
    id: d6AlertId,
    deviceId: d6,
    kind: 'no_credentials',
    detail: { kind: 'no_credentials', device_pull_id: 'T31C-PULL-D6', since: shifted(-30) },
    raisedAt: shifted(-30),
    roleId,
  })
  const d9AlertId = 'DALF-T31C-D9'
  await insertAlert({
    id: d9AlertId,
    deviceId: d9,
    kind: 'silent',
    detail: { kind: 'silent', silent_hours: DEFAULT_SILENT_HOURS, silent_for: { seconds: 90_000 }, last_success_at: null },
    raisedAt: new Date(AS_OF_MS - DAY_MS).toISOString(),
    roleId,
  })

  return { roleId, roleIdS2, d1, d2, d3, d4, d5, d6, d7, d8, d9, d1LastSuccessAt, d6AlertId, d9AlertId }
}

function reconcile(asOf: string): Promise<{ raised: number; cleared: number }> {
  return withTransaction((tx) => reconcileDeviceSilence(tx, asOf))
}

function silentDetail(row: AlertDbRow | undefined): Extract<DeviceAlertDetail, { kind: 'silent' }> {
  const detail = row?.detail as DeviceAlertDetail | undefined
  if (!detail || detail.kind !== 'silent') throw new Error(`expected a silent detail, got ${JSON.stringify(detail)}`)
  return detail
}

describe('device-silence-reconcile.spec.ts — P3-T31: reconcileDeviceSilence(tx, asOf) (PD-332; PD-154, PD-221, PD-277, PD-278)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe('the raiser and the clearer, at a fixed asOf (RED on the owedBy throw until P3-T31 fills the job in)', () => {
    it('raises ONE silent alert per breaching credentialed polled device under ITS resolved rule (strict >, site rule over default, never_succeeded from enrolment), never for awaiting_credentials / non-pull / retired, and CLEARS an open silent alert on a device that succeeded since — {raised: 3, cleared: 1}', async () => {
      const w = await seedWorld()
      const alertsBefore = await countAlerts()
      expect(alertsBefore, 'precondition: D6 and D9 carry the only two alerts').toBe(2)

      const result = await reconcile(AS_OF)
      expect(result, 'D1, D4 and D5 raised; D9 cleared').toEqual({ raised: 3, cleared: 1 })
      expect(await countAlerts(), 'three new rows, nothing deleted (INV-10)').toBe(alertsBefore + 3)

      // D1 — 7 h > 6 h under the entity default.
      const d1Alerts = await openAlertsOf(w.d1)
      expect(d1Alerts.map((a) => a.kind)).toEqual(['silent'])
      const d1Alert = d1Alerts[0]
      expect(d1Alert?.raised_at.getTime(), 'raised_at = asOf, never now()').toBe(AS_OF_MS)
      expect(d1Alert?.notified_role_id, "the entity default rule's escalation role").toBe(w.roleId)
      expect(d1Alert?.cleared_at).toBeNull()
      expect(silentDetail(d1Alert), 'device.ts:486-490 — the card explains its own trigger').toEqual({
        kind: 'silent',
        silent_hours: DEFAULT_SILENT_HOURS,
        silent_for: { seconds: 7 * 3600 },
        last_success_at: new Date(w.d1LastSuccessAt).toISOString(),
      })

      // D2 (5 h) and D3 (exactly 6 h) — not breaching; the `>=` mutant dies on D3.
      expect(await openAlertsOf(w.d2), 'D2: 5 h under a 6 h rule').toHaveLength(0)
      expect(await openAlertsOf(w.d3), 'D3: exactly silent_hours is NOT a breach (strict >)').toHaveLength(0)

      // D4 — 3 h at site S2 whose own rule is 2 h: breaches THAT rule (and would not the default).
      const d4Alerts = await openAlertsOf(w.d4)
      expect(d4Alerts.map((a) => a.kind)).toEqual(['silent'])
      expect(silentDetail(d4Alerts[0]).silent_hours, "the SITE rule's threshold, not the default's").toBe(S2_SILENT_HOURS)
      expect(silentDetail(d4Alerts[0]).silent_for).toEqual({ seconds: 3 * 3600 })
      expect(d4Alerts[0]?.notified_role_id, "the SITE rule's role").toBe(w.roleIdS2)

      // D5 — never succeeded, enrolled 10 h ago.
      const d5Alerts = await openAlertsOf(w.d5)
      expect(d5Alerts.map((a) => a.kind)).toEqual(['silent'])
      expect(silentDetail(d5Alerts[0])).toEqual({
        kind: 'silent',
        silent_hours: DEFAULT_SILENT_HOURS,
        silent_for: { seconds: 10 * 3600 },
        last_success_at: null,
      })

      // D6 — awaiting credentials: PD-154, one condition one alert; its no_credentials row untouched.
      const d6Alerts = await alertsOf(w.d6)
      expect(d6Alerts.map((a) => [a.id, a.kind, a.cleared_at])).toEqual([[w.d6AlertId, 'no_credentials', null]])

      // D7 (export_file) and D8 (retired) — never touched.
      expect(await alertsOf(w.d7)).toHaveLength(0)
      expect(await alertsOf(w.d8)).toHaveLength(0)

      // D9 — the clearing: cleared_at = asOf, by the machine.
      const d9Alerts = await alertsOf(w.d9)
      expect(d9Alerts).toHaveLength(1)
      expect(d9Alerts[0]?.id).toBe(w.d9AlertId)
      expect(d9Alerts[0]?.cleared_at?.getTime(), 'cleared_at = asOf').toBe(AS_OF_MS)
      expect(d9Alerts[0]?.cleared_by, 'the machine cleared it — NULL (0304:162-165)').toBeNull()
      expect(d9Alerts[0]?.cleared_note).toBeNull()
      expect(await openAlertsOf(w.d9)).toHaveLength(0)

      // Idempotent: the same asOf again raises and clears nothing.
      expect(await reconcile(AS_OF)).toEqual({ raised: 0, cleared: 0 })
      expect(await countAlerts()).toBe(alertsBefore + 3)
      expect((await openAlertsOf(w.d1))[0]?.id, 'the SAME D1 row — DO NOTHING, not a second raise').toBe(d1Alert?.id)

      // An hour later, D1 has a fresh success half an hour after asOf → its alert is cleared
      // at THAT instant. D3 — exactly 6 h at asOf and therefore NOT breaching then — is 7 h
      // silent now and crosses the strict `>`: ONE new raise, and it is D3's (the first serial
      // run expected 0 here and the implementation was right). D4/D5 still breaching, one each.
      await insertPull('T31C-PULL-D1-NEW', w.d1, new Date(AS_OF_MS + HOUR_MS / 2).toISOString(), 'succeeded')
      const later = shifted(1)
      expect(await reconcile(later)).toEqual({ raised: 1, cleared: 1 })
      const d3Later = await openAlertsOf(w.d3)
      expect(d3Later, 'D3 breaches at asOf + 1 h (7 h > 6 h)').toHaveLength(1)
      expect(d3Later[0]?.raised_at?.getTime(), 'raised at the later asOf').toBe(Date.parse(later))
      const d1After = await alertsOf(w.d1)
      expect(d1After).toHaveLength(1)
      expect(d1After[0]?.cleared_at?.getTime(), 'cleared at the later asOf').toBe(Date.parse(later))
      expect(d1After[0]?.cleared_by).toBeNull()
      expect(await openAlertsOf(w.d4)).toHaveLength(1)
      expect(await openAlertsOf(w.d5)).toHaveLength(1)
      // The already-cleared D9 row is NOT re-stamped by the later run: `cleared_at` stays the
      // FIRST asOf (a clearing that rewrote `cleared_at` on every pass would move it here).
      const d9Later = await alertsOf(w.d9)
      expect(d9Later).toHaveLength(1)
      expect(d9Later[0]?.cleared_at?.getTime(), 'cleared once, at the first asOf — never re-stamped').toBe(AS_OF_MS)
    })

    it('ONE rule for «the last success», the job\'s and the health card\'s alike: the pull with the latest finished_at (0304:122-123\'s own index) — a device whose LATER-started pull finished EARLIER is measured from the earlier-started, later-finished one, raises nothing at 5 h 55 m, and health reports that same last_success_at', async () => {
      await seedWorld()
      const d11 = (await ensureDeviceFixture('T31C-D11', { name: 'D11 two successes' })).id
      await setCredentialed([d11])
      // Pull A: started asOf − 8 h, finished asOf − 5 h 55 m (a three-hour pull).
      // Pull B: started asOf − 7 h, finished asOf − 6 h 05 m (a 55-minute pull).
      // By started_at B is the latest; by finished_at A is. The silence a device has been in
      // is measured from when data last ARRIVED — A's finish — under the default 6 h rule
      // 5 h 55 m is NOT a breach. Review B proved the job and health() answered this device
      // differently (finished_at vs started_at); PD-332 says «exactly as health.ts» — one rule.
      const pullAFinished = new Date(AS_OF_MS - 5 * HOUR_MS - 55 * 60_000).toISOString()
      const pullBFinished = new Date(AS_OF_MS - 6 * HOUR_MS - 5 * 60_000).toISOString()
      await insertPull('T31C-PULL-D11-A', d11, shifted(-8), 'succeeded', pullAFinished)
      await insertPull('T31C-PULL-D11-B', d11, shifted(-7), 'succeeded', pullBFinished)

      expect(await reconcile(AS_OF)).toEqual({ raised: 3, cleared: 1 }) // the main world's three, D11 not among them
      expect(await alertsOf(d11), 'D11: 5 h 55 m since the latest FINISH is not a breach').toHaveLength(0)

      const { agent } = await app.asStaff()
      const health = await agent.get('/api/devices/health')
      expect(health.status, health.text).toBe(200)
      const row = (health.body as DeviceHealthResponse).rows.find((r) => r.device_id === d11)
      expect(row?.silence.state).toBe('succeeded')
      expect(row?.last_success?.id, 'health: the last success is the latest FINISHED pull, A — the same rule the job applies').toBe('T31C-PULL-D11-A')
      const lastSuccessAt = row?.silence.state === 'succeeded' ? row.silence.last_success_at : null
      expect(lastSuccessAt === null ? null : Date.parse(lastSuccessAt), 'health: silence.last_success_at = pull A\'s finished_at').toBe(Date.parse(pullAFinished))
      expect(row?.open_alerts).toEqual([])
    })

    it('GET /api/devices/health reads the raised alert straight off the table (PD-221): D1 shows [silent] with breaches_silent_hours true, D6 shows exactly [no_credentials], and totals.open_alerts moves by raised − cleared', async () => {
      const w = await seedWorld()
      const { agent } = await app.asStaff()

      const before = await agent.get('/api/devices/health')
      expect(before.status, before.text).toBe(200)
      const openBefore = (before.body as DeviceHealthResponse).totals.open_alerts

      const result = await reconcile(AS_OF)
      expect(result).toEqual({ raised: 3, cleared: 1 })

      const after = await agent.get('/api/devices/health')
      expect(after.status, after.text).toBe(200)
      const body = after.body as DeviceHealthResponse
      expect(body.totals.open_alerts, 'three raised, one cleared — the straight read moves by +2').toBe(openBefore + 2)

      const d1 = body.rows.find((row) => row.device_id === w.d1)
      expect(d1?.open_alerts.map((a) => a.kind)).toEqual(['silent'])
      expect(d1?.open_alerts[0]?.detail.kind).toBe('silent')
      expect(d1?.open_alerts[0]?.notified_role_id).toBe(w.roleId)
      // health measures from ITS OWN now (weeks after asOf): D1's last success is long past.
      expect(d1?.breaches_silent_hours).toBe(true)
      expect(d1?.silence.state).toBe('succeeded')

      const d6 = body.rows.find((row) => row.device_id === w.d6)
      expect(d6?.silence.state).toBe('awaiting_credentials')
      expect(d6?.open_alerts.map((a) => a.kind), 'one condition, one alert (PD-154)').toEqual(['no_credentials'])

      const d9 = body.rows.find((row) => row.device_id === w.d9)
      expect(d9?.open_alerts, 'the cleared alert is gone from the open read').toHaveLength(0)
    })

    it('a device to which NO enabled rule resolves is never raised (the default disabled; a site with no rule of its own)', async () => {
      await seedRoles()
      const roleId = ROLE_ID(DEFAULT_ROLE)
      await insertSite(SITE_NORULE_ID, 'T31CN', 'موقع T31C بلا قاعدة')
      await insertRule({ id: 'DARF-T31C-ENTITY', siteId: null, silentHours: DEFAULT_SILENT_HOURS, roleId, enabled: false })
      const d10 = (await ensureDeviceFixture('T31C-D10', { name: 'D10 no rule', siteId: SITE_NORULE_ID })).id
      await setCredentialed([d10])
      await insertPull('T31C-PULL-D10', d10, shifted(-20), 'succeeded')

      expect(await reconcile(AS_OF)).toEqual({ raised: 0, cleared: 0 })
      expect(await alertsOf(d10)).toHaveLength(0)

      // Enable the default and the same device raises under it — the rule was the only thing missing.
      await insertRule({ id: 'DARF-T31C-ENTITY', siteId: null, silentHours: DEFAULT_SILENT_HOURS, roleId, enabled: true })
      expect(await reconcile(AS_OF)).toEqual({ raised: 1, cleared: 0 })
      expect((await openAlertsOf(d10)).map((a) => a.kind)).toEqual(['silent'])
    })
  })

  describe('tenancy — rules resolve per legal entity (r.legal_entity_id = d.legal_entity_id)', () => {
    let second: SecondLegalEntity | undefined

    afterAll(async () => {
      await second?.cleanup()
    })

    it('a breaching device in the SECOND entity is left alone while entity 2 has no rule, and raised with entity 2\'s own rule and role once it has one — entity 1\'s default never reaches across', async () => {
      await seedRoles()
      const roleId1 = ROLE_ID(DEFAULT_ROLE)
      const roleId2 = ROLE_ID(S2_ROLE)
      second = await seedSecondLegalEntity()
      await insertRule({ id: 'DARF-T31C-ENTITY', siteId: null, silentHours: DEFAULT_SILENT_HOURS, roleId: roleId1 })

      const siteId = 'SITEF-T31C-E2'
      await insertSite(siteId, 'T31CE2', 'موقع الكيان الثاني')
      const e1 = (await ensureDeviceFixture('T31C-E2-01', { name: 'E1 foreign', siteId })).id
      await setCredentialed([e1])
      await insertPull('T31C-PULL-E1', e1, shifted(-20), 'succeeded')

      // The device AND its site move to entity 2 (the `asStaffOf` idiom); restored in `finally`
      // so `second.cleanup()` can drop the entity row (the T27 lesson).
      await ownerPool().query('UPDATE site SET legal_entity_id = $2 WHERE id = $1', [siteId, second.id])
      await ownerPool().query('UPDATE device SET legal_entity_id = $2 WHERE id = $1', [e1, second.id])
      try {
        expect(await reconcile(AS_OF), "entity 1's rule does not resolve for an entity-2 device").toEqual({
          raised: 0,
          cleared: 0,
        })
        expect(await alertsOf(e1)).toHaveLength(0)

        await insertRule({
          id: 'DARF-T31C-E2-DEFAULT',
          siteId: null,
          silentHours: DEFAULT_SILENT_HOURS,
          roleId: roleId2,
          legalEntityId: second.id,
        })
        expect(await reconcile(AS_OF)).toEqual({ raised: 1, cleared: 0 })
        const alerts = await openAlertsOf(e1)
        expect(alerts.map((a) => a.kind)).toEqual(['silent'])
        expect(alerts[0]?.notified_role_id, "entity 2's rule's role, not entity 1's").toBe(roleId2)
      } finally {
        await ownerPool().query('DELETE FROM device_alert_rule WHERE id = $1', ['DARF-T31C-E2-DEFAULT'])
        await ownerPool().query('UPDATE device SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [e1])
        await ownerPool().query('UPDATE site SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [siteId])
      }
    })
  })

  describe('sanity (green by design)', () => {
    it('the job is a real export and the table carries the columns the clearing writes — cleared_by and cleared_note (0304:160-166)', async () => {
      expect(typeof reconcileDeviceSilence).toBe('function')
      const { rows } = await ownerPool().query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'device_alert' AND column_name IN ('cleared_by', 'cleared_note', 'cleared_at')
          ORDER BY column_name`,
      )
      expect(rows.map((row) => row.column_name)).toEqual(['cleared_at', 'cleared_by', 'cleared_note'])
    })
  })
})
