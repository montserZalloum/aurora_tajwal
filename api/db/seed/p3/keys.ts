import { seedId } from '../ids.js'

/**
 * The derivation rules every phase-3 loader shares — `p1/keys.ts` and `p2/keys.ts` two phases
 * on, and for the same reason their headers give: **the KEY is written once.** Two loaders
 * deriving «the August batch for CEM-DEV-01» from two different strings produce two batches
 * and no error anywhere; the failure surfaces as a punch that belongs to an import nobody can
 * find.
 *
 * Nothing in this directory may call `ulid()`, `crypto.randomUUID()`, `Math.random()` or
 * `Date.now()`. `gates/p3/seed-idempotent.spec.ts`'s from-scratch case exists to catch it:
 * a random id inserted `ON CONFLICT DO NOTHING` looks idempotent forever on a database that
 * already has the row, and only an empty-database re-run can tell the two apart.
 *
 * TIME IS DERIVED, NEVER READ. Every timestamp below is built from the seeded period
 * (`CURRENT_PERIOD`, آب 2026) in Asia/Amman, so `pnpm db:seed` produces the same database in
 * September as it does in March. `now()` in a seeded row would make the demo drift and would
 * make `device_pull`'s «silent since» story depend on the day somebody ran it.
 *
 * EVERY PHASE-3 LOADER KEEPS `ownerPool()`, AND THAT IS A DELIBERATE DIVERGENCE FROM
 * `owner-pool.ts`'s OWN HEADER, NOT AN OVERSIGHT. That file reserves the owner connection
 * for `rule_template` alone and says everything else goes through `appPool()`
 * (`platform/db/pool.ts`'s least-privileged `tajwal_app` role). Phase 3 cannot follow that
 * rule: `punch_event` carries a column-level UPDATE grant that narrows the app role to six
 * columns — `cleaning_state` and the five resolution columns (PD-107, 0300) — and
 * `attendance_record`'s payable columns sit behind their own guard (PD-110, 0301). A seed
 * writing historical rows as `tajwal_app` would be refused columns it has to backfill on
 * insert, not just on update. So every phase-3 loader writes through `ownerPool()` on
 * purpose, and this is that purpose written down where `owner-pool.ts`'s stated rule would
 * otherwise make it read as a mistake nobody caught.
 */

export const importBatchId = (code: string): string => seedId('import_batch', code)
export const devicePullId = (deviceSerial: string, startedAt: string): string =>
  seedId('device_pull', `${deviceSerial}@${startedAt}`)
export const deviceAlertRuleId = (scope: string): string => seedId('device_alert_rule', scope)
export const deviceAlertId = (deviceSerial: string, kind: string): string =>
  seedId('device_alert', `${deviceSerial}:${kind}`)

/** `punch_event`'s own natural key (0300) is FOUR columns — `(device_serial, raw_badge,
 *  punched_at, punch_state)` — not three. An out-punch and an in-punch on the same badge
 *  at the same minute share `device_serial|badge|punched_at`; without `punch_state` in
 *  the derivation they derive the SAME id, collide on `(id, punched_at)`, and the second
 *  row is silently swallowed by `insertPunchEvents`'s `ON CONFLICT DO NOTHING` — one of
 *  the pair never exists. */
export const punchEventId = (deviceSerial: string, badge: string, punchedAt: string, punchState: string): string =>
  seedId('punch_event', `${deviceSerial}|${badge}|${punchedAt}|${punchState}`)
export const punchPairId = (contractId: string, entryDate: string): string =>
  seedId('punch_pair', `${contractId}@${entryDate}`)
export const attendanceRecordId = (contractId: string, entryDate: string): string =>
  seedId('attendance_record', `${contractId}@${entryDate}`)
export const attendanceAdjustmentId = (recordId: string, seq: number): string =>
  seedId('attendance_adjustment', `${recordId}#${seq}`)

export const reviewQueueItemId = (kind: string, ordinal: number): string =>
  seedId('review_queue_item', `${kind}#${ordinal}`)

export const overtimeAuthorizationId = (code: string): string =>
  seedId('overtime_authorization', code)

/** Keyed on the (site, department) pair the tablet belongs to — NOT on `label`. A label
 *  is an editable Arabic display string (T-10's provisioning screen lets it be
 *  renamed); keying an id off editable text mints a SECOND tablet the day someone
 *  renames the first, and orphans every `sync_outbox_receipt` row that pointed at the
 *  old one. `siteCode`/`departmentCode` are the stable pair the row is actually about
 *  — `label` still lives in the `label` column, it just is not part of the identity. */
export const syncDeviceClientId = (siteCode: string, departmentCode: string): string =>
  seedId('sync_device_client', `${siteCode}:${departmentCode}`)

/**
 * `stored_object.key` is a PRIMARY KEY of type TEXT and it is a STORAGE PATH, not an opaque
 * id — the object store's own layout (`0008_platform.sql`). A seeded object therefore reads
 * as a path a person could go and look for, and carries the bucket it claims to live in.
 */
export const storedObjectKey = (bucket: string, name: string): string => `${bucket}/seed/${name}`

/** `SEED_ACTOR` for phase 3's rows, matching `p1/keys.ts`'s. */
export const SEED_ACTOR = 'seed'
