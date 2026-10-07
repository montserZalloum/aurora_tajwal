import { createHash } from 'node:crypto'
import type { Tx } from '../../platform/db/tx.js'
import { effectiveSegmentPredicateForDay } from '../../operations/attendance/segments/effective-segments.js'

/**
 * The one workflow-owned definition of approved sheet content (F-10/F-11).
 * Phases 2 and 4 use `loadDailySheetSnapshot` and `buildSheetFingerprint`
 * instead of implementing their own approval predicate or change detector.
 *
 * ## FINGERPRINT VERSIONS (PD-673 §15.4, study §14 and §23.1)
 *
 * `buildSheetFingerprint` is **v2** and is written `v2:<hex>`. The version lives IN the stored
 * string rather than beside it, so no migration and no backfill of the existing
 * `approval_instance.submitted_fingerprint` / `approved_fingerprint` values is needed — a
 * stored value with no prefix simply IS a v1 approval, the only other kind that has existed.
 *
 * **The v1 comparator is read-only and frozen, byte for byte.** Stored approval fingerprints
 * are plain TEXT with no schema version constraint, so an unprefixed v1 value can still exist.
 * Its former manual-time inputs are reconstructed from effective manual punch pairs, and its
 * former `times_unknown` input is the post-cut-over constant `false`.
 * Nothing may be added to `canonicalRow`. That is the whole mechanism by which
 * «existing approvals must not all invalidate at deploy» holds rather than being hoped for: a
 * sheet approved before the deploy is compared in the version it was approved in, so the
 * arrival of v2 does not re-open every approved sheet in the client. Stored approvals compare
 * in their stored version; new approvals write v2.
 *
 * Migration 1157 changed where the manual-time inputs come from while retaining fingerprint
 * version 2. A completed approval whose saved snapshot has the pre-1157 scalar keys is therefore
 * compared through `matchesRetiredManualClockSnapshot`: its saved rows must reproduce the exact
 * approved hash, and every remaining fingerprint field (including payable and classification)
 * must still match. The old scalar endpoints are ignored only when they were redundant with the
 * effective first/last segment times; a changed or unverifiable snapshot still reads as changed.
 *
 * **v2 adds the open `segment_conflict` item ids of each record's day.** §15.4 requires an open
 * conflict to re-open an approved sheet, and a held segment changes NOTHING the v1 material can
 * see — the record's seconds, origin, first IN, classification and payable are all deliberately
 * unchanged (R7: «the record's effective segments and payable are unchanged»). So «a critical
 * conflict is sitting on this day» is new information and has to be hashed for the fingerprint
 * to be able to say so.
 *
 * The one asymmetry is deliberate: a v1 hash provably CANNOT express a conflict, so
 * `sheetFingerprintsMatch` treats «this v1 approval has an open conflict on it» as a mismatch. A
 * pre-deploy approval on a quiet day stays approved; a pre-deploy approval on a day that later
 * collects a conflict re-opens.
 */
export type SheetSnapshotRow = {
  attendance_record_id: string
  person_id: string
  person_name_ar: string
  employment_contract_id: string
  payable_seconds: number
  actual_seconds: number | null
  v1_manual_in_at: string | Date | null
  v1_manual_out_at: string | Date | null
  first_in_at: string | Date | null
  last_out_at: string | Date | null
  v1_times_unknown: boolean
  out_of_roster: boolean
  out_of_roster_accepted_by: string | null
  out_of_roster_accepted_at: string | Date | null
  day_kind: string | null
  classification_source: string | null
  roster_seconds: number | null
  ph_allowance_seconds: number | null
  standard_day_applied: boolean | null
  qualifies_as_worked_day: boolean | null
  basic_seconds: number | null
  overtime_seconds: number | null
  rest_day_seconds: number | null
  holiday_seconds: number | null
  authorised_overtime_seconds: number | null
  unauthorised_overtime_seconds: number | null
  midnight_split_applied: boolean | null
  midnight_split_source: string | null
  source_flag: string
  /** v2 ONLY. Open `segment_conflict` items naming a segment of this record's day. */
  open_segment_conflict_ids?: readonly string[]
}

/** The approval snapshot shape written before migration 1157 retired scalar manual clocks. */
export type LegacySheetSnapshotRow = Omit<
  SheetSnapshotRow,
  'v1_manual_in_at' | 'v1_manual_out_at' | 'v1_times_unknown'
> & {
  manual_in_at: string | Date | null
  manual_out_at: string | Date | null
  times_unknown: boolean
}

export type PersistedSheetSnapshotRow = SheetSnapshotRow | LegacySheetSnapshotRow

export type ApprovedSheetFingerprintSnapshot = {
  fingerprint: string
  rows: readonly PersistedSheetSnapshotRow[]
}

function instant(value: string | Date | null): string | null {
  if (value === null) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`invalid timestamp in sheet snapshot: ${String(value)}`)
  return date.toISOString()
}

function canonicalRow(row: SheetSnapshotRow): readonly unknown[] {
  return [
    row.attendance_record_id,
    row.employment_contract_id,
    row.payable_seconds,
    row.actual_seconds,
    instant(row.v1_manual_in_at),
    instant(row.v1_manual_out_at),
    instant(row.first_in_at),
    instant(row.last_out_at),
    row.v1_times_unknown,
    row.out_of_roster,
    row.out_of_roster_accepted_by,
    instant(row.out_of_roster_accepted_at),
    row.day_kind,
    row.classification_source,
    row.roster_seconds,
    row.ph_allowance_seconds,
    row.standard_day_applied,
    row.qualifies_as_worked_day,
    row.basic_seconds,
    row.overtime_seconds,
    row.rest_day_seconds,
    row.holiday_seconds,
    row.authorised_overtime_seconds,
    row.unauthorised_overtime_seconds,
    row.midnight_split_applied,
    row.midnight_split_source,
    row.source_flag,
  ]
}

/** The position of `times_unknown` in the frozen v1 material, so the v2 row stays one edit. */
const TIMES_UNKNOWN_INDEX = 8

/**
 * v2's row, and the ONLY difference from `canonicalRow` above: `times_unknown` is GONE.
 *
 * PD-673 R10 — after the cut-over an approved TOTAL with no clocks behind it does not exist,
 * so the compatibility value is `false` on every current row by the time v2 is computed.
 * Hashing a column that is constant is not harmless, it is misleading: a future `true` could
 * only mean a pre-cut-over shape had leaked into a post-cut-over sheet, and a fingerprint that
 * carried the column would treat that leak as ordinary content and stay approved. The field
 * stays on the internal snapshot only as the v1 comparator input; it is not read from a database
 * column or exposed on workflow contracts.
 *
 * `first_in_at` / `last_out_at` STAY: `loadDailySheetSnapshot` computes them from effective
 * segments (`effectiveSegmentPredicateForDay`), so they are segment-backed post-cut-over and
 * still carry information.
 */
function canonicalRowV2(row: SheetSnapshotRow): readonly unknown[] {
  return canonicalRow(row).filter((_value, index) => index !== TIMES_UNKNOWN_INDEX)
}

/** The version `buildSheetFingerprint` writes, and the only one new approvals carry. */
export const SHEET_FINGERPRINT_VERSION = 2

/** `v<N>:<64 hex>`. A stored value that does not match is a v1 approval. */
const VERSIONED_FINGERPRINT = /^(v\d+):([0-9a-f]{64})$/

function orderedRows(rows: readonly SheetSnapshotRow[]): readonly SheetSnapshotRow[] {
  const compareId = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0
  return [...rows].sort((a, b) =>
    compareId(a.employment_contract_id, b.employment_contract_id) ||
    compareId(a.attendance_record_id, b.attendance_record_id),
  )
}

/**
 * THE v1 HASH, FROZEN. This is the pre-WS-C encoding, character for character, and it is the
 * only thing a stored `approved_fingerprint` without a version prefix is compared against.
 * Adding a field here would invalidate every approval the client has ever made at the moment
 * this branch deploys, so `canonicalRow` is closed to v2 by construction.
 */
export function buildSheetFingerprintV1(rows: readonly SheetSnapshotRow[]): string {
  return createHash('sha256')
    .update(JSON.stringify(orderedRows(rows).map(canonicalRow)))
    .digest('hex')
}

/** v2: the v1 material minus `times_unknown`, plus each record's open `segment_conflict` ids. */
export function buildSheetFingerprint(rows: readonly SheetSnapshotRow[]): string {
  const material = JSON.stringify([
    SHEET_FINGERPRINT_VERSION,
    orderedRows(rows).map((row) => [...canonicalRowV2(row), [...(row.open_segment_conflict_ids ?? [])]]),
  ])
  return `v${SHEET_FINGERPRINT_VERSION}:${createHash('sha256').update(material).digest('hex')}`
}

/** Which version a STORED fingerprint was written by. An unprefixed value is v1. */
export function sheetFingerprintVersion(stored: string): number {
  const match = VERSIONED_FINGERPRINT.exec(stored)
  return match?.[1] ? Number(match[1].slice(1)) : 1
}

function isLegacySnapshotRow(row: PersistedSheetSnapshotRow): row is LegacySheetSnapshotRow {
  return Object.prototype.hasOwnProperty.call(row, 'manual_in_at') &&
    Object.prototype.hasOwnProperty.call(row, 'manual_out_at') &&
    Object.prototype.hasOwnProperty.call(row, 'times_unknown') &&
    !Object.prototype.hasOwnProperty.call(row, 'v1_manual_in_at')
}

/** Convert a persisted approval row to the current in-memory shape without changing its values. */
export function normalizePersistedSheetSnapshotRows(
  rows: readonly PersistedSheetSnapshotRow[],
): SheetSnapshotRow[] {
  return rows.map((row) => {
    if (!isLegacySnapshotRow(row)) return row
    const { manual_in_at, manual_out_at, times_unknown, ...currentFields } = row
    return {
      ...currentFields,
      v1_manual_in_at: manual_in_at,
      v1_manual_out_at: manual_out_at,
      v1_times_unknown: times_unknown,
    }
  })
}

function redundantManualClocks(row: SheetSnapshotRow): boolean {
  return (row.v1_manual_in_at === null || instant(row.v1_manual_in_at) === instant(row.first_in_at)) &&
    (row.v1_manual_out_at === null || instant(row.v1_manual_out_at) === instant(row.last_out_at))
}

function legacySemanticMaterial(rows: readonly SheetSnapshotRow[], version: number): string {
  return JSON.stringify(orderedRows(rows).map((row) => {
    const canonical = version === 1 ? canonicalRow(row) : canonicalRowV2(row)
    const withoutRetiredManualClocks = canonical.filter((_value, index) => index !== 4 && index !== 5)
    return version === 1
      ? withoutRetiredManualClocks
      : [...withoutRetiredManualClocks, [...(row.open_segment_conflict_ids ?? [])]]
  }))
}

/**
 * A v1/v2 approval can predate 1157's change from scalar manual clocks to effective segments.
 * Only the committed snapshot tied to the exact approved fingerprint can authorize this
 * compatibility path. Its historical hash is recomputed, then all non-representational sheet
 * content is compared; the retired manual values must have been redundant with effective clocks.
 */
function matchesRetiredManualClockSnapshot(
  stored: string,
  currentRows: readonly SheetSnapshotRow[],
  approvalSnapshot: ApprovedSheetFingerprintSnapshot,
): boolean {
  if (approvalSnapshot.fingerprint !== stored || approvalSnapshot.rows.length === 0) return false
  if (!approvalSnapshot.rows.every(isLegacySnapshotRow)) return false

  const version = sheetFingerprintVersion(stored)
  if (version !== 1 && version !== 2) return false
  if (approvalSnapshot.rows.some((row) => row.times_unknown)) return false
  if (currentRows.some((row) => row.v1_times_unknown)) return false

  const savedRows = normalizePersistedSheetSnapshotRows(approvalSnapshot.rows)
  if (version === 1 && [...savedRows, ...currentRows].some((row) => (row.open_segment_conflict_ids ?? []).length > 0)) {
    return false
  }
  if (![...savedRows, ...currentRows].every(redundantManualClocks)) return false

  const recomputedSavedFingerprint = version === 1
    ? buildSheetFingerprintV1(savedRows)
    : buildSheetFingerprint(savedRows)
  if (recomputedSavedFingerprint !== stored) return false

  return legacySemanticMaterial(savedRows, version) === legacySemanticMaterial(currentRows, version)
}

/**
 * The one stored-vs-current comparison, and the only place the version matters.
 *
 * A stored value is compared in ITS OWN version, never in the current one, which is what
 * keeps a pre-deploy approval valid. A version this build does not know is never «equal» —
 * claiming equality with an encoding you cannot compute is how a silent re-open (or worse, a
 * silent pass) would happen after a downgrade.
 *
 * The v1 arm additionally refuses equality when the sheet carries an open conflict. v1
 * cannot hash one, so a v1 approval of a day that has since collected a critical
 * `segment_conflict` must read as changed — that is §15.4's «an open conflict is in
 * fingerprint v2, so an approved sheet re-opens», satisfied without invalidating the quiet
 * sheets around it.
 */
export function sheetFingerprintsMatch(
  stored: string | null | undefined,
  rows: readonly SheetSnapshotRow[],
  approvalSnapshot?: ApprovedSheetFingerprintSnapshot | null,
): boolean {
  if (!stored) return false
  const match = VERSIONED_FINGERPRINT.exec(stored)
  const version = match?.[1]
  const digest = match?.[2]
  if (version !== undefined && digest !== undefined) {
    if (Number(version.slice(1)) !== SHEET_FINGERPRINT_VERSION) return false
    if (digest === buildSheetFingerprint(rows).slice(stored.indexOf(':') + 1)) return true
    return approvalSnapshot !== undefined && approvalSnapshot !== null
      ? matchesRetiredManualClockSnapshot(stored, rows, approvalSnapshot)
      : false
  }
  const hasOpenConflict = orderedRows(rows).some((row) => (row.open_segment_conflict_ids ?? []).length > 0)
  if (!hasOpenConflict && buildSheetFingerprintV1(rows) === stored) return true
  return approvalSnapshot !== undefined && approvalSnapshot !== null
    ? matchesRetiredManualClockSnapshot(stored, rows, approvalSnapshot)
    : false
}

export async function loadDailySheetSnapshot(
  tx: Pick<Tx, 'query'>,
  dailySheetId: string,
): Promise<{ rows: SheetSnapshotRow[]; fingerprint: string }> {
  const { rows } = await tx.query<SheetSnapshotRow>(
    `SELECT ar.id AS attendance_record_id,
            ar.person_id,
            person.name_ar AS person_name_ar,
            ar.employment_contract_id,
            ar.payable_seconds,
            dc.actual_seconds,
            punches.v1_manual_in_at,
            punches.v1_manual_out_at,
            punches.first_in_at,
            punches.last_out_at,
            false AS v1_times_unknown,
            ar.out_of_roster,
            ar.out_of_roster_accepted_by,
            ar.out_of_roster_accepted_at,
            dc.roster_day_kind AS day_kind,
            dc.classification_source,
            dc.roster_seconds,
            dc.ph_allowance_seconds,
            dc.standard_day_applied,
            dc.qualifies_as_worked_day,
            dc.basic_seconds,
            dc.overtime_seconds,
            dc.rest_day_seconds,
            dc.holiday_seconds,
            dc.authorised_overtime_seconds,
            dc.unauthorised_overtime_seconds,
            dc.midnight_split_applied,
            dc.midnight_split_source,
            ar.source_flag,
            conflicts.ids AS open_segment_conflict_ids
       FROM daily_sheet ds
      JOIN attendance_record ar
         ON ar.legal_entity_id = ds.legal_entity_id
        AND ar.department_id = ds.department_id
        AND ar.entry_date = ds.sheet_date
        AND NOT ar.voided_by_reattribution
       JOIN person ON person.id = ar.person_id
       LEFT JOIN LATERAL (
         SELECT MIN(pp.in_at) AS first_in_at, MAX(pp.out_at) AS last_out_at,
                MIN(pp.in_at) FILTER (WHERE pp.pairing_method = 'manual') AS v1_manual_in_at,
                MAX(pp.out_at) FILTER (WHERE pp.pairing_method = 'manual') AS v1_manual_out_at
           FROM punch_pair pp
          WHERE pp.person_id = ar.person_id
            AND pp.employment_contract_id = ar.employment_contract_id
            AND pp.entry_date = ar.entry_date
            AND ${effectiveSegmentPredicateForDay('pp')}
       ) punches ON true
       LEFT JOIN LATERAL (
         SELECT COALESCE(array_agg(q.id ORDER BY q.id), ARRAY[]::text[]) AS ids
           FROM review_queue_item q
          WHERE q.kind = 'segment_conflict'
            AND q.status <> 'resolved'
            AND q.person_id = ar.person_id
            AND q.subject_ref ->> 'entry_date' = ar.entry_date::text
       ) conflicts ON true
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ds.id = $1
      ORDER BY ar.employment_contract_id, ar.id`,
    [dailySheetId],
  )
  const snapshotRows = rows.map((row) => ({
    ...row,
    v1_manual_in_at: instant(row.v1_manual_in_at),
    v1_manual_out_at: instant(row.v1_manual_out_at),
    first_in_at: instant(row.first_in_at),
    last_out_at: instant(row.last_out_at),
    out_of_roster_accepted_at: instant(row.out_of_roster_accepted_at),
  }))
  return { rows: snapshotRows, fingerprint: buildSheetFingerprint(snapshotRows) }
}

/**
 * Load the worker-day rows for a paged set of sheets with one query.
 *
 * THE SINGULAR AND PLURAL LOADERS MUST RETURN THE SAME FINGERPRINT for the same sheet. They are
 * two spellings of one fact: the singular is what a single-sheet read uses, the plural is what the
 * approval PREDICATE compares a stored `approved_fingerprint` against. When they disagree the
 * comparison is a coin toss dressed as a verdict — and it fails the whole department, because one
 * unreadable row makes every row in the sheet read as `changed_after_approval`.
 *
 * They DID disagree, for fingerprint v2: this one was written for v1 and never gained the
 * `open_segment_conflict_ids` material the other had, so a sheet holding an open conflict hashed
 * two different ways and a payment run refused to start over a day whose approval was perfectly
 * current. Every new `SheetSnapshotRow` field has to land in BOTH queries. `fingerprint-loaders.spec.ts`
 * pins the two together so the next field cannot land in one and not the other.
 */
export async function loadDailySheetSnapshots(
  tx: Pick<Tx, 'query'>,
  dailySheetIds: readonly string[],
): Promise<Map<string, { rows: SheetSnapshotRow[]; fingerprint: string }>> {
  const result = new Map<string, { rows: SheetSnapshotRow[]; fingerprint: string }>()
  if (dailySheetIds.length === 0) return result

  const { rows } = await tx.query<SheetSnapshotRow & { daily_sheet_id: string }>(
    `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id,
            ar.person_id, person.name_ar AS person_name_ar,
            ar.employment_contract_id, ar.payable_seconds, dc.actual_seconds,
            punches.v1_manual_in_at, punches.v1_manual_out_at,
            punches.first_in_at, punches.last_out_at,
            false AS v1_times_unknown, ar.out_of_roster,
            ar.out_of_roster_accepted_by, ar.out_of_roster_accepted_at,
            dc.roster_day_kind AS day_kind, dc.classification_source,
            dc.roster_seconds, dc.ph_allowance_seconds, dc.standard_day_applied,
            dc.qualifies_as_worked_day, dc.basic_seconds, dc.overtime_seconds,
            dc.rest_day_seconds, dc.holiday_seconds,
            dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds,
            dc.midnight_split_applied, dc.midnight_split_source, ar.source_flag,
            conflicts.ids AS open_segment_conflict_ids
       FROM daily_sheet ds
       JOIN attendance_record ar
         ON ar.legal_entity_id = ds.legal_entity_id
        AND ar.department_id = ds.department_id
        AND ar.entry_date = ds.sheet_date
        AND NOT ar.voided_by_reattribution
       JOIN person ON person.id = ar.person_id
       LEFT JOIN LATERAL (
         SELECT MIN(pp.in_at) AS first_in_at, MAX(pp.out_at) AS last_out_at,
                MIN(pp.in_at) FILTER (WHERE pp.pairing_method = 'manual') AS v1_manual_in_at,
                MAX(pp.out_at) FILTER (WHERE pp.pairing_method = 'manual') AS v1_manual_out_at
           FROM punch_pair pp
          WHERE pp.person_id = ar.person_id
            AND pp.employment_contract_id = ar.employment_contract_id
            AND pp.entry_date = ar.entry_date
            AND ${effectiveSegmentPredicateForDay('pp')}
       ) punches ON true
       LEFT JOIN LATERAL (
         SELECT COALESCE(array_agg(q.id ORDER BY q.id), ARRAY[]::text[]) AS ids
           FROM review_queue_item q
          WHERE q.kind = 'segment_conflict'
            AND q.status <> 'resolved'
            AND q.person_id = ar.person_id
            AND q.subject_ref ->> 'entry_date' = ar.entry_date::text
       ) conflicts ON true
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ds.id = ANY($1::text[])
      ORDER BY ds.id, ar.employment_contract_id, ar.id`,
    [dailySheetIds],
  )

  const grouped = new Map<string, SheetSnapshotRow[]>()
  for (const row of rows) {
    const snapshotRow: SheetSnapshotRow = {
      ...row,
      v1_manual_in_at: instant(row.v1_manual_in_at),
      v1_manual_out_at: instant(row.v1_manual_out_at),
      first_in_at: instant(row.first_in_at),
      last_out_at: instant(row.last_out_at),
      out_of_roster_accepted_at: instant(row.out_of_roster_accepted_at),
    }
    const list = grouped.get(row.daily_sheet_id) ?? []
    list.push(snapshotRow)
    grouped.set(row.daily_sheet_id, list)
  }
  for (const dailySheetId of dailySheetIds) {
    const snapshotRows = grouped.get(dailySheetId) ?? []
    result.set(dailySheetId, {
      rows: snapshotRows,
      fingerprint: buildSheetFingerprint(snapshotRows),
    })
  }
  return result
}

/**
 * Load only the persisted approval snapshots whose recorded fingerprint is the instance's
 * approved value. The snapshot is the integrity witness for the narrowly scoped 1157 legacy
 * comparison; a newer or unrelated snapshot cannot authorize a completed approval.
 */
export async function loadApprovedSheetFingerprintSnapshots(
  tx: Pick<Tx, 'query'>,
  approvals: readonly { instanceId: string; fingerprint: string | null }[],
): Promise<Map<string, ApprovedSheetFingerprintSnapshot>> {
  const result = new Map<string, ApprovedSheetFingerprintSnapshot>()
  const distinct = new Map<string, string>()
  for (const approval of approvals) {
    if (approval.fingerprint !== null) distinct.set(approval.instanceId, approval.fingerprint)
  }
  if (distinct.size === 0) return result

  const { rows } = await tx.query<{
    instance_id: string
    fingerprint: string
    rows: PersistedSheetSnapshotRow[] | string
  }>(
    `WITH approved(instance_id, fingerprint) AS (
       SELECT * FROM unnest($1::text[], $2::text[])
     )
     SELECT DISTINCT ON (snapshot.instance_id)
            snapshot.instance_id, snapshot.fingerprint, snapshot.rows
       FROM approved
       JOIN approval_sheet_snapshot snapshot
         ON snapshot.instance_id = approved.instance_id
        AND snapshot.fingerprint = approved.fingerprint
      ORDER BY snapshot.instance_id, snapshot.captured_at DESC, snapshot.action_id DESC`,
    [[...distinct.keys()], [...distinct.values()]],
  )

  for (const row of rows) {
    const parsed = typeof row.rows === 'string' ? JSON.parse(row.rows) as unknown : row.rows
    if (!Array.isArray(parsed)) continue
    result.set(row.instance_id, {
      fingerprint: row.fingerprint,
      rows: parsed as PersistedSheetSnapshotRow[],
    })
  }
  return result
}
