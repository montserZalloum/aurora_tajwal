import { ulid } from 'ulid'
import { Hours, type DeviceAlertDetail } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { lastSuccessesFor, resolveAppliedRules, silenceFor } from './health.js'

/**
 * §2.16's silent-alert half — P3-T31 (PD-332). ONE exported free function, no scheduler
 * (PD-278) and no HTTP route: `device-silence-reconcile.spec.ts` calls it exactly as
 * `queue-sla-escalation.spec.ts` calls `escalateOverdueQueueItems`, inside `withTransaction`.
 *
 * `asOf` IS A PARAMETER AND NEVER `now()` — `queues/escalation.job.ts`'s own reasoning: a job
 * that read the clock could only be tested by moving the clock.
 *
 * ONE device read, ONE last-success read (`health.ts`'s `lastSuccessesFor` — the same reader
 * `health()` now uses, so the two can never disagree about which pull was the last success),
 * ONE rule resolution, and TWO set-based writes: every ACTIVE `connection = 'pull'` device OF
 * EVERY ENTITY (deliberately unscoped — the rule per device resolves against ITS OWN entity
 * through `resolveAppliedRules`'s own join, `r.legal_entity_id = d.legal_entity_id`, so a
 * device with no rule in its entity is left alone even when a same-named rule exists
 * elsewhere) is sorted in JS into "breaching" and "not breaching", then:
 *
 *   - BREACHING (`never_succeeded`/`succeeded` whose `silent_for` exceeds the rule's
 *     `silent_hours`, strictly) devices are inserted in one `INSERT … SELECT … FROM unnest`,
 *     each with its own `detail`/`notified_role_id`, `ON CONFLICT (device_id, kind) WHERE
 *     cleared_at IS NULL DO NOTHING` — so a device that already carries an open `silent`
 *     alert is skipped without a per-row round trip to check first.
 *   - NOT breaching — including `awaiting_credentials`, which NEVER raises `silent` no
 *     matter how long it has been quiet (PD-154, one condition one alert) — devices are
 *     cleared in one `UPDATE … WHERE device_id = ANY(...)`, the machine's own clearing
 *     (`cleared_by NULL`); a device with no open alert simply matches no row.
 *
 * A device with NO enabled rule at all is skipped outright: neither raised nor cleared,
 * because «no rule watches this device» is not a fact this job may act on either way.
 */
export async function reconcileDeviceSilence(
  tx: Tx,
  asOf: string,
): Promise<{ raised: number; cleared: number }> {
  const asOfDate = new Date(asOf)

  const { rows: deviceRows } = await tx.query<{ id: string; has_credentials: boolean; enrolled_at: Date }>(
    `SELECT id, has_credentials, enrolled_at FROM device WHERE connection = 'pull' AND retired_at IS NULL`,
  )
  if (deviceRows.length === 0) return { raised: 0, cleared: 0 }

  const deviceIds = deviceRows.map((device) => device.id)
  const [rulesByDevice, lastSuccesses] = await Promise.all([
    resolveAppliedRules(tx, deviceIds),
    lastSuccessesFor(tx, deviceIds),
  ])

  const toRaise: { deviceId: string; detail: DeviceAlertDetail; roleId: string | null }[] = []
  const toClear: string[] = []

  for (const device of deviceRows) {
    const rule = rulesByDevice.get(device.id)
    if (!rule) continue

    const lastSuccess = lastSuccesses.get(device.id) ?? null
    const silence = silenceFor(
      { connection: 'pull', has_credentials: device.has_credentials, enrolled_at: device.enrolled_at },
      lastSuccess,
      asOfDate,
    )
    const threshold = Hours.fromDecimalHours(String(rule.silent_hours)).seconds

    // PD-154: `awaiting_credentials` never breaches, whatever its own `silent_for` reads —
    // only the two states that measure a real gap since a genuine success may. Each branch
    // below keeps TypeScript's own narrowing of `silence` (a stored boolean would lose it),
    // which is what lets `silent_for`/`last_success_at` be read without a cast.
    let detail: DeviceAlertDetail | null = null
    if (silence.state === 'succeeded' && silence.silent_for.seconds > threshold) {
      detail = {
        kind: 'silent',
        silent_hours: rule.silent_hours,
        silent_for: silence.silent_for,
        last_success_at: silence.last_success_at,
      }
    } else if (silence.state === 'never_succeeded' && silence.silent_for.seconds > threshold) {
      detail = {
        kind: 'silent',
        silent_hours: rule.silent_hours,
        silent_for: silence.silent_for,
        last_success_at: null,
      }
    }

    if (detail) {
      toRaise.push({ deviceId: device.id, detail, roleId: rule.escalates_to_role_id })
    } else {
      toClear.push(device.id)
    }
  }

  let raised = 0
  if (toRaise.length > 0) {
    const result = await tx.query(
      `INSERT INTO device_alert (id, device_id, kind, detail, raised_at, notified_role_id)
       SELECT u.id, u.device_id, 'silent', u.detail, $5::timestamptz, u.notified_role_id
         FROM unnest($1::text[], $2::text[], $3::jsonb[], $4::text[])
              AS u(id, device_id, detail, notified_role_id)
       ON CONFLICT (device_id, kind) WHERE cleared_at IS NULL DO NOTHING`,
      [
        toRaise.map(() => ulid()),
        toRaise.map((r) => r.deviceId),
        toRaise.map((r) => JSON.stringify(r.detail)),
        toRaise.map((r) => r.roleId),
        asOf,
      ],
    )
    raised = result.rowCount ?? 0
  }

  let cleared = 0
  if (toClear.length > 0) {
    const result = await tx.query(
      `UPDATE device_alert SET cleared_at = $2::timestamptz, cleared_by = NULL
        WHERE kind = 'silent' AND cleared_at IS NULL AND device_id = ANY($1::text[])`,
      [toClear, asOf],
    )
    cleared = result.rowCount ?? 0
  }

  return { raised, cleared }
}
