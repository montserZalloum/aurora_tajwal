import { ulid } from 'ulid'
import type {
  DeviceAlertDetail,
  DevicePullRow,
  DevicePullStatus,
  TriggerDevicePullInput,
} from '@tajwal/contracts'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { toBusinessDate } from '../../../platform/time.js'
import { createBioTimeApiSource, NoCredentialsError } from '../ingestion/punch-source.js'

/**
 * `POST /api/devices/{id}/pull` (PD-219, PD-220, PD-157, PD-222).
 *
 * ONE decision, not two: every call writes a real `device_pull` row in the request
 * transaction and answers `201` (`devices.controller.ts`), whatever the row's `status` —
 * never a literal-returning handler, because `DevicePullRow` IS the persisted row's own
 * identity (device.ts:246-265). `BioTimeApi` (`ingestion/punch-source.ts:44-59`) is a
 * PERMANENT STUB that throws `NoCredentialsError` for every device this phase seeds
 * (`has_credentials = false` everywhere) — a skip is reported honestly, never as a fake
 * success, and NO idempotency applies to this route (PD-157): a second `POST` is a second
 * pull, with its own row and its own id.
 *
 * `status` here is therefore never `'succeeded'` — 0304's "a successful pull clears the
 * `silent` alert" is `silence.job.ts`'s alone to do this phase (PD-277/PD-332); this
 * function does not carry a dead branch for a status it cannot produce.
 */

/** `WriteContext` (`platform/db/repository.ts`) carries no legal entity at all — the same
 *  platform gap `queue-support.ts`'s `QueueWriteContext` and `travel-matrix.service.ts`'s
 *  `TravelMatrixWriteContext` both record. REQUIRED here, not optional — the same choice
 *  `manual-entry.service.ts`'s `ManualEntryWriteContext` makes: nothing in `api/test` calls
 *  `DeviceService.pull()` except through HTTP, and `devices.controller.ts` always supplies
 *  it, so a caller omitting the field is a bug worth a compile error rather than a device
 *  that silently 404s for every legal entity. Cast on `pull()`'s first line, never widened
 *  by a plain assignment (the field is required, not optional). */
export type DeviceWriteContext = WriteContext & { legalEntityId: string }

type PullableDevice = {
  id: string
  serial: string
  has_credentials: boolean
  enrolled_at: Date
}

/**
 * `device.legal_entity_id` is `NOT NULL DEFAULT default_legal_entity_id()` (0304:33), so
 * this is T12's one by-id route (PD-223): the lookup compares the caller's own
 * `legalEntityId` DIRECTLY — the same shape `travel-matrix.service.ts`'s
 * `assertSitesInEntity` uses for a `WriteContext` with no `.scopes` array to filter on — so
 * a foreign device answers exactly like a missing one, 404 through `notFoundOn404`, never
 * a 403 and never a hint which of the two it was.
 */
async function loadPullableDevice(
  tx: Tx,
  id: string,
  legalEntityId: string,
): Promise<PullableDevice> {
  const { rows } = await tx.query<PullableDevice>(
    `SELECT id, serial, has_credentials, enrolled_at FROM device
      WHERE id = $1 AND legal_entity_id = $2`,
    [id, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`device ${id} does not exist`)
  return row
}

/** A UTC calendar-day instant, re-expressed as Asia/Amman midnight through the same fixed
 *  `+03:00` offset `db/seed/p3/estate.ts`'s `ammanLiteral()` uses — Jordan has run UTC+3
 *  with no DST since October 2022, so this is a literal, never a tz-database lookup. */
function ammanMidnight(day: Date): string {
  const y = day.getUTCFullYear()
  const m = String(day.getUTCMonth() + 1).padStart(2, '0')
  const d = String(day.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}T00:00:00+03:00`
}

const ONE_DAY_MS = 24 * 3_600_000

/**
 * §2.2's window, `[first of month βˆ’ 1 day, first of next month + 2 days]`, over the
 * caller's period — computed and WRITTEN even on a skip, because "what did we ask for" is
 * the first question when a night is missing (PD-219, device.ts:232-240).
 */
function pullWindowFor(period: string): { start: string; end: string } {
  const [yearPart, monthPart] = period.split('-')
  const year = Number(yearPart)
  const month = Number(monthPart)
  const firstOfMonth = Date.UTC(year, month - 1, 1)
  const firstOfNextMonth = Date.UTC(year, month, 1)
  return {
    start: ammanMidnight(new Date(firstOfMonth - ONE_DAY_MS)),
    end: ammanMidnight(new Date(firstOfNextMonth + 2 * ONE_DAY_MS)),
  }
}

/** Null = the current period, in Asia/Amman (`triggerDevicePullSchema`'s own doc). */
function currentPeriod(now: Date): string {
  return toBusinessDate(now).slice(0, 7)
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

export function mapPullRow(row: DevicePullDbRow): DevicePullRow {
  return {
    id: row.id,
    device_id: row.device_id,
    started_at: row.started_at.toISOString(),
    finished_at: row.finished_at ? row.finished_at.toISOString() : null,
    status: row.status,
    punch_count: row.punch_count,
    window_start: row.window_start ? row.window_start.toISOString() : null,
    window_end: row.window_end ? row.window_end.toISOString() : null,
    error: row.error,
    import_batch_id: row.import_batch_id,
  }
}

/**
 * The rule resolved for this device — its site's own, else the entity-wide default
 * (`site_id IS NULL`) — the same `DISTINCT ON` resolution `health.ts`'s `applied_rule`
 * performs, scoped `r.legal_entity_id = d.legal_entity_id AND r.enabled = true`. Read here
 * so a runtime-raised alert's `notified_role_id` matches what a seeded one already carries
 * (`estate.ts`'s alert INSERT binds `$6` from `ROLE_ID(OPERATIONS_ROLE)`) rather than
 * leaving it NULL beside a filled one. NULL is the correct answer when no rule resolves —
 * "we do not have a rule for this device" is not a reason to invent an escalation target.
 */
async function resolveEscalationRoleId(
  tx: Tx,
  deviceId: string,
  legalEntityId: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ escalates_to_role_id: string | null }>(
    `SELECT r.escalates_to_role_id
       FROM device d
       JOIN device_alert_rule r
         ON r.legal_entity_id = d.legal_entity_id
        AND r.enabled = true
        AND (r.site_id = d.site_id OR r.site_id IS NULL)
      WHERE d.id = $1 AND d.legal_entity_id = $2
      ORDER BY (r.site_id IS NULL) ASC
      LIMIT 1`,
    [deviceId, legalEntityId],
  )
  return rows[0]?.escalates_to_role_id ?? null
}

/**
 * `device_alert` (`no_credentials`) — the write PD-220 rules and the first this
 * repository's `api/src` has ever made (`grep device_alert api/src` was zero hits before
 * this file). `device_alert_one_live_per_kind` (0304:173-174) is a PARTIAL UNIQUE INDEX, so
 * `ON CONFLICT (device_id, kind) WHERE cleared_at IS NULL DO NOTHING` is the only legal
 * inference of it — `ON CONFLICT ON CONSTRAINT` does not exist for a partial index. Every
 * seeded polled device already holds one of these, and PD-157 requires a second
 * `POST …/pull` to work, so a plain INSERT would be a 23505 on the very first call this
 * lane's own gate spec makes.
 */
async function raiseNoCredentialsAlert(
  tx: Tx,
  device: PullableDevice,
  pullId: string,
  legalEntityId: string,
): Promise<void> {
  const detail: DeviceAlertDetail = {
    kind: 'no_credentials',
    device_pull_id: pullId,
    since: device.enrolled_at.toISOString(),
  }
  const notifiedRoleId = await resolveEscalationRoleId(tx, device.id, legalEntityId)
  await tx.query(
    `INSERT INTO device_alert (id, device_id, kind, detail, raised_at, notified_role_id)
     VALUES ($1, $2, 'no_credentials', $3::jsonb, now(), $4)
     ON CONFLICT (device_id, kind) WHERE cleared_at IS NULL DO NOTHING`,
    [ulid(), device.id, JSON.stringify(detail), notifiedRoleId],
  )
}

export async function pull(
  id: string,
  input: TriggerDevicePullInput,
  rawCtx: WriteContext,
): Promise<DevicePullRow> {
  const writeCtx = rawCtx as DeviceWriteContext

  return inTransaction(async (tx) => {
    const device = await loadPullableDevice(tx, id, writeCtx.legalEntityId)
    const period = input.period ?? currentPeriod(new Date())
    const window = pullWindowFor(period)

    let status: DevicePullStatus
    let error: string
    try {
      await createBioTimeApiSource(device).listPunches({ from: window.start, to: window.end })
      // Unreachable this phase (spec.md §2.2/§229): BioTimeApi never resolves, credentialed
      // or not — the only other branch it can take (`ingestion/punch-source.ts:52-56`) also
      // throws. If it ever does resolve, that is NOT treated as a fake success: it is
      // recorded as a failed pull naming the gap, as loudly as any other failure.
      status = 'failed'
      error =
        `DeviceService.pull: BioTimeApi.listPunches resolved for device ${device.serial} — ` +
        'a real credentialed import path is not implemented this phase'
    } catch (err) {
      if (!(err instanceof Error)) throw err
      status = err instanceof NoCredentialsError ? 'skipped_no_credentials' : 'failed'
      error = err.message
    }

    const pullId = ulid()
    if (status === 'skipped_no_credentials') {
      await raiseNoCredentialsAlert(tx, device, pullId, writeCtx.legalEntityId)
    }

    const { rows } = await tx.query<DevicePullDbRow>(
      `INSERT INTO device_pull
         (id, device_id, started_at, finished_at, status, punch_count, window_start,
          window_end, error, import_batch_id)
       VALUES ($1, $2, now(), now(), $3, 0, $4, $5, $6, NULL)
       RETURNING id, device_id, started_at, finished_at, status, punch_count,
                 window_start, window_end, error, import_batch_id`,
      [pullId, device.id, status, window.start, window.end, error],
    )
    const row = rows[0]
    if (!row) throw new Error('device_pull: INSERT … RETURNING produced no row')

    return mapPullRow(row)
  })
}
