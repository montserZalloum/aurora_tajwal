/**
 * `fixtures/inout/index.ts` — shared world-builders for the PD-673 gate witnesses
 * (`api/test/gates/inout/`).
 *
 * **Scope: tests only.** Nothing here changes a production path. The builders are thin
 * compositions of the existing p0–p3 fixture helpers, which already own the org, the
 * contract, the roster cover and the device. What these add is the ONE thing every
 * PD-673 witness needs and no existing builder offers: a person, a badge-scoped contract
 * and a roster-covered month on a **chosen** `period` and **chosen** `entryDate`, plus the
 * two production write paths under test — a device CSV import (`POST /api/imports`) and a
 * supervisor from-to (`POST /api/attendance/manual`).
 *
 * ## Why the import goes through HTTP
 * Study §17 calls cross-file night pairing «inferred rather than observed», and §15's
 * arrival matrix is about what an IMPORT does to a day that already carries an approved
 * segment. Both are statements about the real ingestion pipeline (per-batch claimed-punch
 * tracking, `pairing.service.ts:55-66`), not about a hand-written `punch_pair` row. So the
 * device side is the real importer; the typed side is the real endpoint. Where a witness
 * only needs a segment to EXIST (a 24 h shape, a split second segment), it uses the manual
 * endpoint too, because that is the only typed-write path that exists today.
 *
 * ## Amman, always
 * Punch instants are composed with `ammanInstant()` (`corpus/index.ts:269-272`, `+03:00`,
 * no DST) and never retyped, the idiom `manual-from-to.spec.ts:189-191` and
 * `attribution-chain.spec.ts` already use. `entry_date` is a plain `YYYY-MM-DD`.
 */

import type { Agent } from 'supertest'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../p1/index.js'
import { seedRosterCoverFixture } from '../p2/index.js'
import {
  buildCsvUploadFixture,
  ensureDeviceFixture,
  seedAttendanceRuleLayer,
} from '../p3/index.js'
import { ammanInstant } from '../corpus/index.js'

export { ammanInstant, seedAttendanceRuleLayer }

export const HOUR = 3600

/**
 * The device and badge the witnesses use. One serial, one badge — a witness is about the
 * SEGMENT, and two readers on one day would raise the device-vs-device de-duplication arm
 * of the §15 matrix instead of the arm under test.
 */
export const INOUT_DEVICE_SERIAL = 'WSA-WIT-DEV-01'
export const INOUT_BADGE = '9011'

export type InoutWorld = {
  personId: string
  contractId: string
  siteId: string
  departmentId: string
  deviceId: string
  badge: string
  period: string
}

/** `2026-07` → `2026-07-08`. Rejects a bad day rather than writing `2026-07-99`. */
export function dayOf(period: string, day: number): string {
  return `${period}-${String(day).padStart(2, '0')}`
}

/** `08:00` → `28_800`. The difference of two clocks this file itself chose. */
export function hoursBetween(inClock: string, outClock: string, crossesMidnight = false): number {
  const [inH, inM] = inClock.split(':').map(Number)
  const [outH, outM] = outClock.split(':').map(Number)
  const from = inH! * HOUR + inM! * 60
  const to = outH! * HOUR + outM! * 60 + (crossesMidnight ? 24 * HOUR : 0)
  return to - from
}

export type SeedInoutWorldOptions = {
  /** `yyyy-MM`. */
  period: string
  /** A person flagged `fingerprint_exempt`. Pairing ignores the flag today (§12.1). */
  fingerprintExempt?: boolean
  /** `شهري` (monthly) unless a witness needs the configuration-conflict arm (OD-6). */
  attendanceType?: 'شهري' | 'يوميات' | 'شفتات' | 'مقطوع'
  /** `0103_identity.sql:157` allows exactly `monthly`, `daily`, `hourly` — no `lump`. */
  payRateKind?: 'monthly' | 'daily' | 'hourly'
  /** Rostered cover hours per day. The default 12 h admits an 8 h and a 16 h day. */
  hours?: 8 | 12 | 16
  n?: number
}

/**
 * One person, one monthly contract in the open department, one badge scoped to the site
 * (PD-133), one pull device at the same site, and a roster cover over the whole month.
 *
 * The roster cover is what keeps a written record out of `out_of_roster` — PD-137's
 * statement trigger would otherwise land `out_of_roster = true` and
 * `PayableOutOfRosterGate` would withhold it, which would be a fixture failure wearing the
 * witness's clothes. `manual-from-to.spec.ts:199-212` states this precondition in full.
 */
export async function seedInoutWorld(options: SeedInoutWorldOptions): Promise<InoutWorld> {
  const { period } = options
  const n = options.n ?? 1
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({
    n,
    nameAr: 'مشغول تأشيرة الحضور',
    ...(options.fingerprintExempt === undefined
      ? {}
      : { fingerprintExempt: options.fingerprintExempt }),
  })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    ...(options.attendanceType ? { attendanceType: options.attendanceType } : {}),
    ...(options.payRateKind ? { payRateKind: options.payRateKind } : {}),
  })
  if (contract.departmentId === null) {
    throw new Error(
      'seedInoutWorld: seedContractFixture returned a NULL departmentId — seedOrgFixture ' +
        'always writes one, so this is a fixture error, not a red witness.',
    )
  }
  await seedIdentifierFixture({
    n,
    personId: person.id,
    kind: 'biotime_id',
    value: INOUT_BADGE,
    scopeSiteId: org.siteId,
    scopeDeviceSerial: null,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours: options.hours ?? 12 })
  const device = await ensureDeviceFixture(INOUT_DEVICE_SERIAL, { siteId: org.siteId })
  return {
    personId: person.id,
    contractId: contract.id,
    siteId: org.siteId,
    departmentId: contract.departmentId,
    deviceId: device.id,
    badge: INOUT_BADGE,
    period,
  }
}

export type CsvPunch = {
  /** `YYYY-MM-DD` — the punch's own date, so a night OUT lands on the NEXT day. */
  date: string
  /** `HH:mm`. */
  time: string
  state?: 'Check In' | 'Check Out'
  badge?: string
  serial?: string
}

export function inoutCsv(rows: readonly CsvPunch[]): ReturnType<typeof buildCsvUploadFixture> {
  return buildCsvUploadFixture(
    rows.map((row) => ({
      biotime_id: row.badge ?? INOUT_BADGE,
      date: row.date,
      time: row.time,
      punch_state: row.state ?? 'Check In',
      serial: row.serial ?? INOUT_DEVICE_SERIAL,
    })),
  )
}

/**
 * Posts one device file to the real importer. Returns the raw supertest response so a
 * witness can name the status it got in its failure message — a witness that only knows
 * «the import was not 201» has proved nothing.
 */
export async function postDeviceImport(
  agent: Agent,
  world: InoutWorld,
  rows: readonly CsvPunch[],
): Promise<{ status: number; text: string; body: Record<string, unknown> }> {
  const file = inoutCsv(rows)
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', world.deviceId)
    .attach('file', file.buffer, file.filename)
  return { status: response.status, text: response.text, body: response.body as Record<string, unknown> }
}

export type ManualPostResult = {
  status: number
  text: string
  body: {
    record?: {
      id?: string
      entry_date?: string
      source_flag?: string
      manual_in_at?: string | null
      manual_out_at?: string | null
      punch_pair_id?: string | null
      times_unknown?: boolean
      out_of_roster?: boolean
      device_seconds?: { seconds?: number } | number
      payable_seconds?: { seconds?: number } | number
    }
    adjustment?: unknown
    trace_id?: string
    error?: { code?: string; message?: string }
  }
}

export type PostManualSegmentOptions = {
  world: InoutWorld
  agent: Agent
  entryDate: string
  inClock: string
  outClock: string
  reasonCodeId: string
  /** `true` writes `accepted_suggestion`, the §15 arrival-matrix «accepted» row. */
  acceptedSuggestion?: boolean
  note?: string
}

/**
 * `POST /api/attendance/manual` with a from-to body — the ONLY typed write path that
 * exists today (`manual-entry.controller.ts:50-59`, registered at
 * `attendance-grid.module.ts:31`). Clocks are `HH:mm` strings and the server composes the
 * Amman instant (`packages/contracts/src/attendance/record.ts:316-417`); a spec never
 * hand-builds one.
 *
 * NOTE for anyone copying this: `manual-from-to.spec.ts`'s `assertSanity(response, [404,
 * 201])` belongs to the 404 era. The controller IS registered, so a 404 here means the
 * route moved — not that the witness is red for the reason it claims.
 */
export async function postManualSegment(
  options: PostManualSegmentOptions,
): Promise<ManualPostResult> {
  const response = await options.agent.post('/api/attendance/manual').send({
    contract_id: options.world.contractId,
    entry_date: options.entryDate,
    in_at: options.inClock,
    out_at: options.outClock,
    // The reason rides on BOTH arms. `manualEntrySchema` (record.ts:408-416) waives it when
    // `accepted_suggestion` is true, but the service's own `manual-write-rules.ts:104` refuses
    // a missing reason regardless — so sending null here would make every accepted-suggestion
    // witness die on a 422 that has nothing to do with the behaviour under test.
    reason_code_id: options.reasonCodeId,
    accepted_suggestion: options.acceptedSuggestion === true,
    note: options.note ?? null,
  })
  return { status: response.status, text: response.text, body: response.body as ManualPostResult['body'] }
}

/**
 * The «accepted» arm of §15's arrival matrix, which is a DIFFERENT write path from the from-to
 * one above and is not interchangeable with it.
 *
 * `manualEntry` re-walks the roster when `accepted_suggestion` is true and only keeps the
 * accepted origin when the client's number still matches what the server would suggest
 * (`manual-entry.service.ts:551-558`): BOTH `seconds` and `suggested_seconds` must equal
 * `currentSuggestion`, otherwise `staleReference` flips and the row is written as `يدوي`
 * regardless of what the client asserted. So accepting a suggestion is a TOTALS write — it
 * carries `seconds`, not `in_at`/`out_at`. Sending a from-to with `accepted_suggestion: true`
 * is a fixture error wearing the witness's clothes: it lands `يدوي` and the witness fails on
 * D2 instead of on the behaviour it claims to be about.
 *
 * `suggestedSecondsForRosterDay` asks the service what it would suggest, so the number sent is
 * the server's own rather than a guess — the freshness check is a real re-walk, not a
 * constant.
 */
export async function postAcceptedSuggestion(
  options: Omit<PostManualSegmentOptions, 'inClock' | 'outClock'> & { hours: number },
): Promise<ManualPostResult> {
  const seconds = options.hours * HOUR
  const response = await options.agent.post('/api/attendance/manual').send({
    contract_id: options.world.contractId,
    entry_date: options.entryDate,
    seconds: { seconds },
    suggested_seconds: { seconds },
    reason_code_id: options.reasonCodeId,
    accepted_suggestion: true,
    note: options.note ?? null,
  })
  return { status: response.status, text: response.text, body: response.body as ManualPostResult['body'] }
}

export type AttendanceRecordRow = {
  id: string
  entry_date: string
  device_seconds: number
  payable_seconds: number
  source_flag: string
  times_unknown: boolean
  out_of_roster: boolean
  manual_in_at: string | null
  manual_out_at: string | null
  punch_pair_id: string | null
}

export type SegmentRow = {
  id: string
  in_at: string
  out_at: string | null
  entry_date: string
  duration_seconds: number | null
  pairing_method: string
  origin: string
  employment_contract_id: string | null
  superseded_by_pair_id: string | null
  /** WS-C: non-null means this row is HELD evidence, not attendance (PD-673 R7). */
  held_by_item_id: string | null
}

/** The one `attendance_record` on a contract-day, or `undefined`. */
export async function readRecord(
  pool: { query: <T>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> },
  contractId: string,
  entryDate: string,
): Promise<AttendanceRecordRow | undefined> {
  const { rows } = await pool.query<AttendanceRecordRow>(
    `SELECT id, entry_date::text AS entry_date, device_seconds, payable_seconds, source_flag,
            times_unknown, out_of_roster, manual_in_at::text AS manual_in_at,
            manual_out_at::text AS manual_out_at, punch_pair_id
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, entryDate],
  )
  return rows[0]
}

/** EVERY pair on a contract-day, held and superseded included — the evidence view (R2). */
export async function readSegments(
  pool: { query: <T>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> },
  personId: string,
  contractId: string,
  entryDate: string,
): Promise<SegmentRow[]> {
  const { rows } = await pool.query<SegmentRow>(
    `SELECT id, in_at::text AS in_at, out_at::text AS out_at, entry_date::text AS entry_date,
            duration_seconds, pairing_method, origin, employment_contract_id,
            superseded_by_pair_id::text AS superseded_by_pair_id,
            held_by_item_id::text AS held_by_item_id
       FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND superseded_by_pair_id IS NULL
      ORDER BY in_at`,
    [personId, contractId, entryDate],
  )
  return rows
}

export type QueueItemRow = {
  id: string
  kind: string
  status: string
  person_id: string | null
  blocks_close: boolean
  subject_ref: Record<string, unknown>
}

/** Queue items of any kind for a person — the §10 `segment_conflict` witness reads this
 *  column's absence to prove a kind does not exist yet. */
export async function queueItemsForPerson(
  pool: { query: <T>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> },
  personId: string,
): Promise<QueueItemRow[]> {
  const { rows } = await pool.query<QueueItemRow>(
    `SELECT id, kind, status, person_id, blocks_close, subject_ref
       FROM review_queue_item WHERE person_id = $1 ORDER BY kind, id`,
    [personId],
  )
  return rows
}

/** `device_seconds` and `payable_seconds` as plain numbers, whichever wire shape the row
 *  came back in — the POST body nests them under `seconds`, the column is an integer. */
export function secondsOf(value: { seconds?: number } | number | undefined | null): number {
  if (value === undefined || value === null) return Number.NaN
  if (typeof value === 'number') return value
  return value.seconds ?? Number.NaN
}
