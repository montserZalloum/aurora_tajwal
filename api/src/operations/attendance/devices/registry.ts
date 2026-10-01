import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CreateDeviceInput,
  type DeviceRow,
  type RetireDeviceInput,
  type UpdateDeviceInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { DEVICE_COLUMNS, mapDeviceRow, type DeviceDbRow } from './list.js'
import type { DeviceWriteContext } from './pull.js'

/**
 * `POST /devices`, `PUT /devices/{id}`, `POST /devices/{id}/retire` (PD-329). Every write is
 * ONE transaction with its own `audit_event`; `list.ts`'s `mapDeviceRow`/`DEVICE_COLUMNS` are
 * the one mapper — this file never re-derives `DeviceRow`'s eighteen keys on its own.
 */

/** True when `error` is a `23505` on EXACTLY the named constraint — `device_serial_key`
 *  (`device.serial` UNIQUE, 0304:34; verified in psql: `SELECT conname FROM pg_constraint
 *  WHERE conrelid = 'device'::regclass AND contype = 'u'`) — never a bare SQLSTATE check,
 *  which would misreport a primary-key collision on a minted ulid as a taken serial. */
function isDuplicateSerial(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === '23505' &&
    'constraint' in error &&
    (error as { constraint: unknown }).constraint === 'device_serial_key'
  )
}

/** The serial is the actionable discriminator, but the device name is the human subject.
 *  The serial remains in `details` for callers that need the exact sticker value. */
function serialExistsError(serial: string, deviceName: string | null): DomainError {
  const label = deviceName ?? 'المسجّل'
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DeviceSerialExists,
    status: 409,
    messageAr: `الجهاز «${label}» ذو الرقم التسلسلي «${serial}» مسجّل مسبقاً`,
    messageEn: `device "${label}" with serial ${serial} is already registered`,
    details: { serial },
  })
}

/** PD-329: INV-10 — a retired device's row is evidence; the remedy is «retired and
 *  re-enrolled» (device.ts:136-144), never an edit in place. */
function retiredError(deviceId: string, retiredAt: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DeviceRetired,
    status: 409,
    messageAr: 'الجهاز متقاعد ولا يمكن تعديله',
    messageEn: `device ${deviceId} was retired at ${retiredAt} and is read-only`,
    details: { device_id: deviceId, retired_at: retiredAt },
  })
}

/** PD-223's shape (`travel-matrix.service.ts`'s `assertSitesInEntity`, singular here): a
 *  site outside the caller's entity and a site that does not exist read alike — 404 through
 *  `notFoundOn404`, never a hint which of the two it was. */
async function assertSiteInEntity(tx: Tx, siteId: string, legalEntityId: string): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    'SELECT id FROM site WHERE id = $1 AND legal_entity_id = $2',
    [siteId, legalEntityId],
  )
  if (rows.length === 0) throw new Error(`site ${siteId} does not exist`)
}

/** The device module's by-id shape (`pull.ts`'s `loadPullableDevice`), scoped and locked —
 *  `FOR UPDATE OF d` so a concurrent write on the SAME device serialises, without locking the
 *  joined `site` row a sibling write may be touching. */
async function loadDeviceForUpdate(tx: Tx, id: string, legalEntityId: string): Promise<DeviceDbRow> {
  const { rows } = await tx.query<DeviceDbRow>(
    `SELECT ${DEVICE_COLUMNS} FROM device d JOIN site s ON s.id = d.site_id
      WHERE d.id = $1 AND d.legal_entity_id = $2
      FOR UPDATE OF d`,
    [id, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`device ${id} does not exist`)
  return row
}

async function reloadDevice(tx: Tx, id: string): Promise<DeviceRow> {
  const { rows } = await tx.query<DeviceDbRow>(
    `SELECT ${DEVICE_COLUMNS} FROM device d JOIN site s ON s.id = d.site_id WHERE d.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`device ${id}: expected row after write, found none`)
  return mapDeviceRow(row)
}

/**
 * Create — `legal_entity_id` the caller's own, `created_by` the actor, `enrolled_at`/
 * `created_at` the server's clock (0304:51,56 `DEFAULT now()`). Duplicate serial: a SELECT
 * before the INSERT answers the common case with no round trip lost to a failed statement,
 * and the INSERT's own `23505` on `device_serial_key` (never a bare SQLSTATE, which would
 * also fire on a primary-key collision) catches the race a concurrent create can still win.
 * The duplicate path rolls back to a savepoint before reading the winning device name; the
 * name is part of the operator-facing refusal, while the serial remains in its details.
 */
export async function createDevice(input: CreateDeviceInput, rawCtx: WriteContext): Promise<DeviceRow> {
  const ctx = rawCtx as DeviceWriteContext
  return inTransaction(async (tx) => {
    await assertSiteInEntity(tx, input.site_id, ctx.legalEntityId)

    const { rows: taken } = await tx.query<{ id: string; name: string }>('SELECT id, name FROM device WHERE serial = $1', [
      input.serial,
    ])
    if (taken.length > 0) throw serialExistsError(input.serial, taken[0]?.name ?? null)

    const id = ulid()
    await tx.query('SAVEPOINT device_serial_insert')
    try {
      await tx.query(
        `INSERT INTO device
           (id, legal_entity_id, serial, name, model, site_id, location, badge_source,
            connection, ip, poll_minutes, has_credentials, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          id,
          ctx.legalEntityId,
          input.serial,
          input.name,
          input.model,
          input.site_id,
          input.location,
          input.badge_source,
          input.connection,
          input.ip,
          input.poll_minutes,
          input.has_credentials,
          input.notes,
          ctx.actorId,
        ],
      )
      await tx.query('RELEASE SAVEPOINT device_serial_insert')
    } catch (error) {
      if (isDuplicateSerial(error)) {
        await tx.query('ROLLBACK TO SAVEPOINT device_serial_insert')
        const { rows: conflict } = await tx.query<{ name: string }>('SELECT name FROM device WHERE serial = $1', [
          input.serial,
        ])
        await tx.query('RELEASE SAVEPOINT device_serial_insert')
        throw serialExistsError(input.serial, conflict[0]?.name ?? null)
      }
      throw error
    }

    const after = await reloadDevice(tx, id)

    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: after.legal_entity_id,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'device',
      entityId: id,
      action: 'create',
      before: null,
      after,
      reason: ctx.reason ?? null,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    return after
  })
}

/**
 * Update — a full replacement of `deviceFields` minus the serial (`updateDeviceSchema` omits
 * it; `device.ts:136-149`). A RETIRED device is read-only (409 `DeviceRetired`); the body's
 * site must resolve in the caller's entity (404); nothing on `punch_event`/`attendance_record`
 * moves.
 */
export async function updateDevice(id: string, input: UpdateDeviceInput, rawCtx: WriteContext): Promise<DeviceRow> {
  const ctx = rawCtx as DeviceWriteContext
  return inTransaction(async (tx) => {
    const before = mapDeviceRow(await loadDeviceForUpdate(tx, id, ctx.legalEntityId))
    if (before.retired_at !== null) throw retiredError(id, before.retired_at)

    await assertSiteInEntity(tx, input.site_id, ctx.legalEntityId)

    await tx.query(
      `UPDATE device
          SET name = $3, model = $4, site_id = $5, location = $6, badge_source = $7,
              connection = $8, ip = $9, poll_minutes = $10, has_credentials = $11, notes = $12
        WHERE id = $1 AND legal_entity_id = $2`,
      [
        id,
        ctx.legalEntityId,
        input.name,
        input.model,
        input.site_id,
        input.location,
        input.badge_source,
        input.connection,
        input.ip,
        input.poll_minutes,
        input.has_credentials,
        input.notes,
      ],
    )

    const after = await reloadDevice(tx, id)

    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: after.legal_entity_id,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'device',
      entityId: id,
      action: 'update',
      before,
      after,
      reason: ctx.reason ?? null,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    return after
  })
}

/**
 * Retire — writes `retired_at` and nothing else (the serial stays live, INV-10); a second
 * retire is 409 `DeviceRetired`; a given `retired_at` before `enrolled_at` is 422 on that
 * field (`device.ts:165-168` — the DDL's own CHECK, `0304:59-60`, would otherwise 23514 →
 * 500), the service pre-empting it exactly as `import.service.ts:1506-1520` pre-empts its own
 * shape refusals. `reason` lands on the `audit_event` (`action 'archive'`).
 */
export async function retireDevice(id: string, input: RetireDeviceInput, rawCtx: WriteContext): Promise<DeviceRow> {
  const ctx = rawCtx as DeviceWriteContext
  return inTransaction(async (tx) => {
    const before = mapDeviceRow(await loadDeviceForUpdate(tx, id, ctx.legalEntityId))
    if (before.retired_at !== null) throw retiredError(id, before.retired_at)

    const retiredAt = input.retired_at ?? new Date().toISOString()
    // Compared in SQL, against the UNTRUNCATED column — `device.enrolled_at` carries
    // microsecond precision and `retiredAt` is a millisecond ISO string, so a JS `Date.parse`
    // comparison of the two can pass a value the DDL's own `>=` CHECK then refuses (23514 →
    // 500). `<` and never `<=`: `retired_at = enrolled_at` exactly is legal (device.ts:165-168
    // reads "before", and 0304:59-60's CHECK is `>=`).
    const { rows: earlyRows } = await tx.query<{ too_early: boolean }>(
      'SELECT $2::timestamptz < enrolled_at AS too_early FROM device WHERE id = $1',
      [id, retiredAt],
    )
    if (earlyRows[0]?.too_early) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'تاريخ التقاعد قبل تاريخ التسجيل',
        messageEn: `retired_at ${retiredAt} is before enrolled_at ${before.enrolled_at} (device_retired_after_enrolled, 0304:59-60)`,
        details: {
          fields: [
            {
              path: 'retired_at',
              code: 'before_enrolled',
              message_en: 'retired_at cannot be before the device was enrolled',
              message_ar: 'لا يمكن أن يكون تاريخ التقاعد قبل تاريخ التسجيل',
            },
          ],
        },
      })
    }

    await tx.query('UPDATE device SET retired_at = $3 WHERE id = $1 AND legal_entity_id = $2', [
      id,
      ctx.legalEntityId,
      retiredAt,
    ])

    const after = await reloadDevice(tx, id)

    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: after.legal_entity_id,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'device',
      entityId: id,
      action: 'archive',
      before,
      after,
      reason: input.reason,
      reasonCodeId: null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    return after
  })
}
