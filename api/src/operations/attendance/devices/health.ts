import {
  Hours,
  type DeviceAlertDetail,
  type DeviceAlertKind,
  type DeviceAlertRow,
  type DeviceConnection,
  type DeviceHealthQuery,
  type DeviceHealthResponse,
  type DeviceHealthRow,
  type DevicePullRow,
  type DevicePullStatus,
  type DeviceSilence,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pageOf } from '../../../platform/http/pagination.js'
import { mapPullRow } from './pull.js'
import { scopedByLegalEntity } from './devices-support.js'

/**
 * `GET /api/devices/health` (§2.16, PD-222). Scope-filtered, never by-id — no tenancy
 * probe is owed (`devices.controller.ts`'s own header). INV-9: `totals` spans every
 * device the caller's scope admits, regardless of `query.site`/`query.breaching_only` —
 * both filters narrow `rows` only, exactly as `grid.ts`'s totals/`total_row_count` split
 * does for the grid (PD-153).
 *
 * PD-154's suppression ("`awaiting_credentials` suppresses `silent` — one condition, one
 * alert") is a RAISE-time rule with no raiser in this wave (PD-221): `open_alerts` below
 * is the straight, unfiltered read `device.ts:373-374` declares — "uncleared alerts, at
 * most one per kind by unique index" — never filtered by `silence.state` here.
 */

type DeviceDbRow = {
  id: string
  serial: string
  name: string
  site_id: string
  site_name_ar: string
  connection: DeviceConnection
  has_credentials: boolean
  retired_at: Date | null
  enrolled_at: Date
}

type DevicePullDbRow = {
  id: string
  device_id: string
  started_at: Date
  finished_at: Date | null
  status: DevicePullStatus
  punch_count: number
  window_start: Date | null
  window_end: Date | null
  error: string | null
  import_batch_id: string | null
}

/** The rule `resolveAppliedRules` resolved for one device — `escalates_to_role_id` rides
 *  along for `silence.job.ts`'s `notified_role_id`; `health()` itself still only reads
 *  `id`/`site_id`/`silent_hours` off it, so this is a pure addition, not a behaviour change. */
export type AppliedDeviceAlertRule = {
  id: string
  site_id: string | null
  silent_hours: number
  escalates_to_role_id: string | null
}

type AlertDbRow = {
  id: string
  device_id: string
  device_serial: string
  device_name: string
  site_id: string
  kind: DeviceAlertKind
  detail: Record<string, unknown>
  raised_at: Date
  cleared_at: Date | null
  notified_role_id: string | null
}

function secondsSince(instant: string, now: Date): { seconds: number } {
  return { seconds: Math.max(0, Math.floor((now.getTime() - Date.parse(instant)) / 1000)) }
}

/** The three columns `silenceFor` reads — never the full `DeviceDbRow`, so a caller with no
 *  site join (`silence.job.ts`, scanning every entity) can build one without selecting a
 *  `site_name_ar` it has no use for. */
export type DeviceSilenceSubject = {
  connection: DeviceConnection
  has_credentials: boolean
  enrolled_at: Date
}

/**
 * The four `DeviceSilence` variants (device.ts:282-314), in the order that decides which
 * one applies: `connection` first (a device that is never polled has no credentials
 * question to ask), then `has_credentials` (PD-154 — this is what makes `silent`
 * unreachable while it is false), then whether any pull has ever succeeded.
 *
 * `now` is a parameter, never read from the clock in here — `health()` passes its own
 * request-time `new Date()`; `silence.job.ts` (P3-T31) passes `asOf` so the job stays
 * testable without moving the system clock.
 */
export function silenceFor(device: DeviceSilenceSubject, lastSuccess: DevicePullRow | null, now: Date): DeviceSilence {
  if (device.connection !== 'pull') {
    return {
      state: 'not_polled',
      connection: device.connection,
      last_success_at: lastSuccess?.finished_at ?? null,
    }
  }
  const enrolledAt = device.enrolled_at.toISOString()
  if (!device.has_credentials) {
    return {
      state: 'awaiting_credentials',
      since: enrolledAt,
      last_success_at: lastSuccess?.finished_at ?? null,
      silent_for: secondsSince(lastSuccess?.finished_at ?? enrolledAt, now),
    }
  }
  if (!lastSuccess) {
    return { state: 'never_succeeded', since: enrolledAt, silent_for: secondsSince(enrolledAt, now) }
  }
  // `device_pull_finished` (0304:111-112): a row that is not `running` has a non-null
  // `finished_at`, and `succeeded` is never `running` — so this is a real instant, not a
  // guess.
  const lastSuccessAt = lastSuccess.finished_at ?? lastSuccess.started_at
  return { state: 'succeeded', last_success_at: lastSuccessAt, silent_for: secondsSince(lastSuccessAt, now) }
}

type AppliedRuleDbRow = {
  device_id: string
  id: string
  site_id: string | null
  silent_hours: number
  escalates_to_role_id: string | null
}

/**
 * The site's own ENABLED rule over the entity-wide default (`site_id IS NULL`) — one query,
 * two callers (`health()` below and `silence.job.ts`, P3-T31): a device's applied rule must
 * never be computed two ways, or T-12's card and the raiser could disagree about which rule
 * fired. `r.legal_entity_id = d.legal_entity_id` resolves PER DEVICE, so a caller scanning
 * devices across every entity (the job) gets each one resolved against its OWN entity's
 * rules with no scope of its own to pass in.
 *
 * A device absent from the returned Map resolved no enabled rule at all.
 */
export async function resolveAppliedRules(
  tx: Tx,
  deviceIds: readonly string[],
): Promise<Map<string, AppliedDeviceAlertRule>> {
  if (deviceIds.length === 0) return new Map()
  const { rows } = await tx.query<AppliedRuleDbRow>(
    `SELECT DISTINCT ON (d.id) d.id AS device_id, r.id, r.site_id, r.silent_hours,
            r.escalates_to_role_id
       FROM device d
       JOIN device_alert_rule r
         ON r.legal_entity_id = d.legal_entity_id
        AND r.enabled = true
        AND (r.site_id = d.site_id OR r.site_id IS NULL)
      WHERE d.id = ANY($1::text[])
      ORDER BY d.id, (r.site_id IS NULL) ASC`,
    [deviceIds],
  )
  return new Map(
    rows.map((row) => [
      row.device_id,
      { id: row.id, site_id: row.site_id, silent_hours: row.silent_hours, escalates_to_role_id: row.escalates_to_role_id },
    ]),
  )
}

/**
 * The device's own most recent SUCCESSFUL pull — one reader, two callers (`health()` below
 * and `silence.job.ts`, P3-T31). Before this export the two computed it two different ways:
 * `health()` took the first `succeeded` row off a `started_at DESC` list (latest ATTEMPT that
 * happened to succeed), while the job took `ORDER BY finished_at DESC` (latest FINISH) —
 * two rules for one fact, and a re-tried pull that started before an earlier one finished
 * could make them disagree. `finished_at DESC` is the one the schema itself picks out
 * (`device_pull_last_success`, 0304:122-123, `(device_id, finished_at DESC) WHERE status =
 * 'succeeded'`); `id DESC` breaks a same-instant tie deterministically. `health()`'s
 * `last_pull` (whatever happened last, of any status) keeps its own `started_at DESC` list —
 * this reader only replaces the SUCCESS half.
 *
 * A device absent from the returned Map has never succeeded.
 */
export async function lastSuccessesFor(tx: Tx, deviceIds: readonly string[]): Promise<Map<string, DevicePullRow>> {
  if (deviceIds.length === 0) return new Map()
  const { rows } = await tx.query<DevicePullDbRow>(
    `SELECT DISTINCT ON (device_id) id, device_id, started_at, finished_at, status, punch_count,
            window_start, window_end, error, import_batch_id
       FROM device_pull
      WHERE status = 'succeeded' AND device_id = ANY($1::text[])
      ORDER BY device_id, finished_at DESC, id DESC`,
    [deviceIds],
  )
  return new Map(rows.map((row) => [row.device_id, mapPullRow(row)]))
}

function mapAlertRow(row: AlertDbRow): DeviceAlertRow {
  return {
    id: row.id,
    device_id: row.device_id,
    device_serial: row.device_serial,
    device_name: row.device_name,
    site_id: row.site_id,
    kind: row.kind,
    detail: row.detail as DeviceAlertDetail,
    raised_at: row.raised_at.toISOString(),
    cleared_at: row.cleared_at ? row.cleared_at.toISOString() : null,
    notified_role_id: row.notified_role_id,
  }
}

export async function health(ctx: ScopeContext, query: DeviceHealthQuery): Promise<DeviceHealthResponse> {
  // ONE transaction for every read below (V26): `appPool()` gave each of the five its own
  // connection, so a pull committing mid-read could yield `last_pull: null` on a device
  // that just pulled, and INV-9's `totals` would be computed off a skewed set. This is a
  // read-only snapshot, never a write — nothing here reaches `WriteContext`.
  return inTransaction(async (tx) => {
    const deviceQuery = scopedByLegalEntity(
      {
        text: `SELECT d.id, d.serial, d.name, d.site_id, s.name_ar AS site_name_ar,
                      d.connection, d.has_credentials, d.retired_at, d.enrolled_at
                 FROM device d
                 JOIN site s ON s.id = d.site_id`,
        values: [],
      },
      ctx,
      'd.legal_entity_id',
    )
    const { rows: deviceRows } = await tx.query<DeviceDbRow>(deviceQuery.text, deviceQuery.values)
    const deviceIds = deviceRows.map((device) => device.id)
    const serials = deviceRows.map((device) => device.serial)

    // Every query below filters on `device_id`/`device_serial` `= ANY($1)` over the ALREADY
    // SCOPED id list above, never re-scoped by legal entity itself — the same shape
    // `travel-matrix.service.ts`'s `existingMinutesFor` uses for an identical reason: no id
    // reaching these queries can belong to another entity, because the set was built from a
    // query that already proved that.
    const [{ rows: pullRows }, rulesByDevice, lastSuccesses, { rows: alertRows }, { rows: punchRows }] = await Promise.all([
      tx.query<DevicePullDbRow>(
        `SELECT id, device_id, started_at, finished_at, status, punch_count, window_start,
                window_end, error, import_batch_id
           FROM device_pull
          WHERE device_id = ANY($1::text[])
          ORDER BY device_id, started_at DESC`,
        [deviceIds],
      ),
      resolveAppliedRules(tx, deviceIds),
      lastSuccessesFor(tx, deviceIds),
      tx.query<AlertDbRow>(
        `SELECT a.id, a.device_id, d.serial AS device_serial, d.name AS device_name, d.site_id,
                a.kind, a.detail, a.raised_at, a.cleared_at, a.notified_role_id
           FROM device_alert a
           JOIN device d ON d.id = a.device_id
          WHERE a.device_id = ANY($1::text[]) AND a.cleared_at IS NULL
          ORDER BY a.device_id, a.raised_at DESC`,
        [deviceIds],
      ),
      tx.query<{ device_serial: string; count: number }>(
        `SELECT device_serial, COUNT(*)::int AS count
           FROM punch_event
          WHERE device_serial = ANY($1::text[]) AND punched_at >= $2
          GROUP BY device_serial`,
        [serials, new Date(Date.now() - 24 * 3_600_000).toISOString()],
      ),
    ])

    const pullsByDevice = new Map<string, DevicePullDbRow[]>()
    for (const row of pullRows) {
      const list = pullsByDevice.get(row.device_id) ?? []
      list.push(row)
      pullsByDevice.set(row.device_id, list)
    }
    const alertsByDevice = new Map<string, AlertDbRow[]>()
    for (const row of alertRows) {
      const list = alertsByDevice.get(row.device_id) ?? []
      list.push(row)
      alertsByDevice.set(row.device_id, list)
    }
    const punchesBySerial = new Map(punchRows.map((row) => [row.device_serial, row.count]))

    const now = new Date()
    const rows: DeviceHealthRow[] = []
    const totals = {
      breaching: 0,
      never_succeeded: 0,
      awaiting_credentials: 0,
      not_polled: 0,
      open_alerts: 0,
      punches_last_24h: 0,
      breaching_count: 0,
      by_site: {} as Record<string, { total: number; breaching: number }>,
    }

    for (const device of deviceRows) {
      const pulls = pullsByDevice.get(device.id) ?? []
      const lastPullDb = pulls[0] ?? null
      const lastPull = lastPullDb ? mapPullRow(lastPullDb) : null
      const lastSuccess = lastSuccesses.get(device.id) ?? null

      // `consecutive_failures` EXCLUDES `skipped_no_credentials` — 0304 calls it "a
      // first-class outcome, not an error dressed up" (device.ts:350-355) — so a skip is
      // skipped over, uncounted and non-breaking, while a `succeeded` row ends the streak.
      let consecutiveFailures = 0
      let skippedSinceSuccess = 0
      for (const p of pulls) {
        if (p.status === 'succeeded') break
        if (p.status === 'failed') consecutiveFailures += 1
        else if (p.status === 'skipped_no_credentials') skippedSinceSuccess += 1
      }

      const silence = silenceFor(device, lastSuccess, now)
      const rule = rulesByDevice.get(device.id) ?? null
      const appliedRule = rule ? { id: rule.id, site_id: rule.site_id, silent_hours: rule.silent_hours } : null
      // No JS arithmetic on hours (V18) — the same `Hours.fromDecimalHours(...).seconds`
      // call `manual-entry.service.ts` makes for its own ceiling.
      const breachesSilentHours =
        appliedRule !== null &&
        'silent_for' in silence &&
        silence.silent_for.seconds > Hours.fromDecimalHours(String(appliedRule.silent_hours)).seconds

      const openAlerts = (alertsByDevice.get(device.id) ?? []).map(mapAlertRow)
      const punchesLast24h = punchesBySerial.get(device.serial) ?? 0

      rows.push({
        device_id: device.id,
        serial: device.serial,
        name: device.name,
        site_id: device.site_id,
        site_name_ar: device.site_name_ar,
        connection: device.connection,
        has_credentials: device.has_credentials,
        retired_at: device.retired_at ? device.retired_at.toISOString() : null,
        last_pull: lastPull,
        last_success: lastSuccess,
        silence,
        punches_last_24h: punchesLast24h,
        consecutive_failures: consecutiveFailures,
        skipped_pulls_since_success: skippedSinceSuccess,
        applied_rule: appliedRule,
        breaches_silent_hours: breachesSilentHours,
        open_alerts: openAlerts,
      })

      if (breachesSilentHours) totals.breaching += 1
      if (breachesSilentHours) totals.breaching_count += 1
      if (silence.state === 'never_succeeded') totals.never_succeeded += 1
      if (silence.state === 'awaiting_credentials') totals.awaiting_credentials += 1
      if (silence.state === 'not_polled') totals.not_polled += 1
      totals.open_alerts += openAlerts.length
      totals.punches_last_24h += punchesLast24h
      const siteTotals = totals.by_site[device.site_id] ?? { total: 0, breaching: 0 }
      siteTotals.total += 1
      if (breachesSilentHours) siteTotals.breaching += 1
      totals.by_site[device.site_id] = siteTotals
    }

    const orderedRows = rows.toSorted(
      (a, b) =>
        a.site_name_ar.localeCompare(b.site_name_ar) ||
        a.site_id.localeCompare(b.site_id) ||
        a.name.localeCompare(b.name) ||
        a.device_id.localeCompare(b.device_id),
    )
    const filteredRows = orderedRows.filter((row) => {
      if (query.site && row.site_id !== query.site) return false
      if (query.breaching_only && !row.breaches_silent_hours) return false
      if (query.status !== undefined) {
        const matchesStatus =
          query.status === 'not_polled'
            ? row.silence.state === 'not_polled'
            : query.status === 'awaiting_credentials'
              ? row.silence.state === 'awaiting_credentials'
              : query.status === 'never_succeeded'
                ? row.silence.state === 'never_succeeded'
                : query.status === 'silent' || query.status === 'breaching'
                  ? row.breaches_silent_hours
                  : query.status === 'warning'
                    ? row.consecutive_failures > 0 && !row.breaches_silent_hours
                    : !row.breaches_silent_hours && row.consecutive_failures === 0
        if (!matchesStatus) return false
      }
      return true
    })
    const page = pageOf(query)

    return {
      rows: filteredRows.slice(page.offset, page.offset + page.limit),
      total_row_count: filteredRows.length,
      totals,
    }
  })
}
