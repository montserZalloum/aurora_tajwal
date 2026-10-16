import type { GeographicCheckOutcome, ReviewQueueListResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAlertsService, resolveQueueSlaForEntity } from '../../../src/operations/attendance/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedSiteGeoFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture, seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T24d — STATION E ON THE PRODUCTION PATH (PD-334; tasks.md row P3-T24d; PD-336 (b)). The
 * orchestrator's falsifier, written FIRST (PD-179's rule).
 *
 * ## Where the red comes from
 *
 * `ingestion/import.service.ts`'s `attributeAndPay()` (`:761-777`) — the ONE station loop
 * `upload()` (`:1092-1095`) and `rerun()` (`:1691-1695`) share — runs station C
 * (`attribute()`) and station D (`payable()`) over every pair of the batch and STOPS. Nothing
 * on the import path calls `AlertsService.personDay()` or `.geographic()`
 * (`records/alerts.service.ts:153, :396`; STATUS.md:196-198 — «no production caller»), so after a
 * 201 the day-sum alert §2.9 promises (spec.md:366) and the geographic finding (spec.md:368) do
 * not exist. Every red below is «expected 1 item, found 0» — never a 404, never a fixture error:
 * the landed stations A–D run green first in every `it`, and the records they write are
 * asserted as a PREMISE before the item is asked for.
 *
 * ## What this file is really guarding
 *
 *   1. **The person-day alert is raised by the pipeline** (PD-334): a day whose Σ payable over
 *      TWO contracts of one man crosses 16 h — two badges, two sites, two devices, one file —
 *      ends the upload with exactly ONE open `over_16h_person_day` item for `{person_id,
 *      entry_date}` carrying PD-199's evidence (`total_payable_seconds`, `threshold_seconds`,
 *      `contributions[]` naming BOTH records), readable through the
 *      landed `GET /api/review-queue?kind=`. A byte-different second file touching the same
 *      day raises no second item (`raiseQueueItems`'s `ON CONFLICT (kind, subject_key) WHERE
 *      status <> 'resolved' DO NOTHING`, `review-queue-writer.ts:85`; PD-199's second-call
 *      rule). A 12 h day raises nothing.
 *   2. **`geographic()` returns a verdict and raises NOTHING** (verified: `alerts.service.ts`
 *      calls `raiseQueueItems` only from `personDay`), so PD-334 makes the PIPELINE raise the
 *      `geographic_implausibility` item the verdict owes: `subject_ref {punch_event_id}` = the
 *      LATER record's day-pair `in_event_id` (the punch that arrived too soon — the contract's
 *      own subject shape, `queue.ts:136-139, :196`), `evidence` = `GeographicSeparationEvidence`
 *      EXACTLY (`device.ts:718-731` — the CONTRACT's shape; the seed's
 *      `geographicImplausibility()` writes a different one and `geographic-implausibility.spec.ts:
 *      45-70` records that contradiction without refereeing it — this file pins the contract),
 *      `site_id` the later record's site, `period` the month. A plausible gap raises nothing;
 *      a rerun raises no second item.
 *   3. **Tenancy**: the item lands in the batch's entity and a second entity's session does not
 *      see it through the queue list (`review-queue-reads.spec.ts`'s own scope rule).
 *
 * ## The arithmetic, closed-form from the file's own times (CONVENTIONS §5)
 *
 *   · Over-16 h: badge A 06:00 → 15:00 (9 h = 32 400 s) + badge B 15:30 → 23:30 (8 h =
 *     28 800 s) = 17 h = 61 200 s > 57 600 (`OVER_16H_SECONDS`, spec.md:366; PD-165's threshold),
 *     and < 86 400 — never an `over_24h_person_day` beside it. `total_payable_seconds` is
 *     asserted EQUAL to the sum of the two records' own `payable_seconds` read back (the rounding
 *     rule the payable layer applies is station D's, not this file's), and > 57 600.
 *   · Under-16 h control: 06:00 → 12:00 + 13:00 → 19:00 = 12 h — no item.
 *   · Geographic: `evaluateConsecutivePair` (`alerts.service.ts:270-380`) measures
 *     `later.in_at − earlier.in_at` (`:342`: `observedSeconds = (laterRow.in_at − earlierRow.
 *     in_at) / 1000`, NOT the gap after the earlier out) against `minimum_minutes × 60`
 *     (`:343`) and answers `implausible` when `observed < required` (`:356`). Site-1 in 07:00,
 *     site-2 in 11:30 → observed 16 200 s; a matrix minimum of 300 min = 18 000 s → implausible,
 *     `shortfall 1 800`; a minimum of 240 min = 14 400 s → plausible (16 200 ≥ 14 400) — the
 *     control that separates «raised» from «raised for nothing».
 *
 * ## Attribution with TWO active contracts (why the work codes)
 *
 * `attribution.service.ts:186-190`: a pair whose in-punch carries a `work_code` attributes to
 * the ONE contract sharing it (`device_work_code`); with two active contracts and no work code
 * the `roster_window` step would see both 12 h windows admit both pairs and raise
 * `attribution_ambiguous` instead of a record. So each contract carries its own
 * `device_work_code` and each CSV row names it — the SUBJECT, never the outcome.
 *
 * ## Pins, sourced
 *
 *   · 201 on `POST /api/imports` — the landed `ingestion-pipeline-end-to-end.spec.ts`; 200 on
 *     `GET /api/review-queue` (PD-304, `review-queue-reads.spec.ts`); 200 on
 *     `POST /api/imports/{id}/rerun` (PD-318); 200 on `PUT /api/travel-matrix`
 *     (`travel-matrix-symmetric.spec.ts`).
 *   · `over_16h_person_day` subject `{person_id, entry_date}` (`queue.ts:100`); evidence keys
 *     PD-199; `severity 'normal'` (`alerts.service.ts:180`); `period = entry_date.slice(0, 7)`
 *     (PD-196; `person-day-alerts.spec.ts:293-300`).
 *   · `geographic_implausibility` subject `{punch_event_id}` (`queue.ts:139, :196`); evidence
 *     `GeographicSeparationEvidence` (`device.ts:718-731`): `person_id, entry_date, earlier, later,
 *     observed_separation, required_minimum, shortfall, matrix`; `GeographicEvidenceRecord`
 *     (`:693-711`): `attendance_record_id, employment_contract_id, site_id, site_name_ar, in_at,
 *     out_at, source_flag`.
 *   · PD-133: a `biotime_id` is SITE-scoped (`seedIdentifierFixture({scopeSiteId})`), so the two
 *     badges resolve at their own site's device. PD-137: both contracts are roster-covered on the
 *     day (an uncovered record pays 0 and the day-sum sees nothing).
 *   · The SLA rule layer (`seedAttendanceRuleLayer`, `person-day-alerts.spec.ts:214`) is the
 *     SUBJECT `raiseQueueItems` resolves a `queue_sla` from — seeded, never asserted.
 *
 * ## Unfalsified, recorded
 *
 *   · A station-E failure marking the batch `failed` (PD-334's «a throw is a station failure»)
 *     cannot be forced without editing source — stated, not asserted.
 *   · The «neither record has an in-event» fallback (two manual records — not the import
 *     path's case) is PD-334's own debt and is not built here.
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so every `it()` builds its own world and no session is minted in
 * `beforeAll`. The second entity is seeded once and `cleanup()`ed in `afterAll`
 * (`tenancy-probe.spec.ts:100-110`'s shape); nothing below moves a row into it.
 */

const PERIOD = '2026-08'
const DAY = '2026-08-12'
/** A second day in the same file — two DISTINCT person-days in ONE batch (review B's M3/M4). */
const DAY_2 = '2026-08-13'
const BADGE_A = '921'
const BADGE_B = '922'
const WORK_CODE_A = 'SEA'
const WORK_CODE_B = 'SEB'
const DEVICE_A = 'T24D-SE-DEV-A'
const DEVICE_B = 'T24D-SE-DEV-B'
/** spec.md:366 — «> 16 h»; `alerts.service.ts`'s own constant is 16 × 3 600. */
const OVER_16H_SECONDS = 16 * 3600
/** 06:00 → 15:00 on A, 15:30 → 23:30 on B. */
const OVER_16H_PUNCHES = {
  a: { in: '06:00', out: '15:00' },
  b: { in: '15:30', out: '23:30' },
} as const
const OVER_16H_DEVICE_SECONDS = 9 * 3600 + 8 * 3600
/** 06:00 → 12:00 on A, 13:00 → 19:00 on B — 12 h, no item. */
const UNDER_16H_PUNCHES = {
  a: { in: '06:00', out: '12:00' },
  b: { in: '13:00', out: '19:00' },
} as const
/** Site 1 in 07:00, site 2 in 11:30 — `later.in_at − earlier.in_at` = 4 h 30 min. */
const GEO_PUNCHES = {
  a: { in: '07:00', out: '11:00' },
  b: { in: '11:30', out: '15:00' },
} as const
const GEO_OBSERVED_SECONDS = (11 * 60 + 30 - 7 * 60) * 60
const IMPLAUSIBLE_MINIMUM_MINUTES = 300
const PLAUSIBLE_MINIMUM_MINUTES = 240
const GEO_SHORTFALL_SECONDS = IMPLAUSIBLE_MINIMUM_MINUTES * 60 - GEO_OBSERVED_SECONDS
/** Two real points ~150 km apart (Amman ↔ Aqaba-ish), so `site_missing_geo` never fires. */
const SITE_A_GEO = { lat: 31.95, lng: 35.93 }
const SITE_B_GEO = { lat: 29.53, lng: 35.0 }
/** The third site of the unsubjected case (review A) — far from both in space and, in the CSV, in time. */
const SITE_C_GEO = { lat: 32.55, lng: 35.85 }
const BADGE_C = '923'
const WORK_CODE_C = 'SEC'
const DEVICE_C = 'T24D-SE-DEV-C'
/** 105 minutes (in_at to in_at) between two MANUAL records under this minimum → implausible with no punch to subject. */
const UNSUBJECTED_MINIMUM_MINUTES = 120

type Punches = { a: { in: string; out: string }; b: { in: string; out: string } }

type ImportWarningRow = { code: string; message_ar: string; message_en: string; source_row_no: number | null; detail: Record<string, unknown> }

type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: {
    id?: string
    status?: string
    error?: string | null
    inserted_count?: number
    quarantined_count?: number
    warnings?: ImportWarningRow[]
  }
}

type RecordRow = {
  id: string
  employment_contract_id: string
  site_id: string
  payable_seconds: number
  device_seconds: number
  legal_entity_id: string
}

type QueueItemRow = {
  id: string
  legal_entity_id: string
  kind: string
  status: string
  severity: string
  subject_ref: Record<string, unknown>
  evidence: Record<string, unknown>
  site_id: string | null
  department_id: string | null
  person_id: string | null
  period: string | null
  detected_at: Date
  due_at: Date | null
  escalates_to_role_id: string | null
  blocks_close: boolean
  queue_sla_rule_id: string | null
  import_batch_id: string | null
}

type World = {
  orgA: OrgFixture
  orgB: OrgFixture
  personId: string
  contractA: string
  contractB: string
  deviceA: string
  deviceB: string
}

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, 'a station that 500s is a fixture or a pipeline defect, never the red this file names').not.toBe(500)
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(sql, params)
  return Number(rows[0]?.n ?? 0)
}

async function recordsOf(personId: string, entryDate: string): Promise<RecordRow[]> {
  const { rows } = await ownerPool().query<RecordRow>(
    `SELECT id, employment_contract_id, site_id, payable_seconds, device_seconds, legal_entity_id
       FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date
      ORDER BY employment_contract_id`,
    [personId, entryDate],
  )
  return rows
}

async function itemsOf(kind: string, personId: string): Promise<QueueItemRow[]> {
  const { rows } = await ownerPool().query<QueueItemRow>(
    `SELECT id, legal_entity_id, kind, status, severity, subject_ref, evidence, site_id, department_id,
            person_id, period, detected_at, due_at, escalates_to_role_id, blocks_close, queue_sla_rule_id,
            import_batch_id
       FROM review_queue_item WHERE kind = $1 AND person_id = $2 ORDER BY detected_at`,
    [kind, personId],
  )
  return rows
}

async function inEventOfDayPair(personId: string, contractId: string, entryDate: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ in_event_id: string | null }>(
    `SELECT in_event_id FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
      ORDER BY in_at LIMIT 1`,
    [personId, contractId, entryDate],
  )
  return rows[0]?.in_event_id ?? null
}

function csvFor(punches: Punches, extra: readonly { badge: string; time: string; state: 'Check In' | 'Check Out'; serial: string; work_code: string }[] = []) {
  return buildCsvUploadFixture([
    { biotime_id: BADGE_A, date: DAY, time: punches.a.in, punch_state: 'Check In', serial: DEVICE_A, work_code: WORK_CODE_A },
    { biotime_id: BADGE_A, date: DAY, time: punches.a.out, punch_state: 'Check Out', serial: DEVICE_A, work_code: WORK_CODE_A },
    { biotime_id: BADGE_B, date: DAY, time: punches.b.in, punch_state: 'Check In', serial: DEVICE_B, work_code: WORK_CODE_B },
    { biotime_id: BADGE_B, date: DAY, time: punches.b.out, punch_state: 'Check Out', serial: DEVICE_B, work_code: WORK_CODE_B },
    ...extra.map((row) => ({
      biotime_id: row.badge,
      date: DAY,
      time: row.time,
      punch_state: row.state,
      serial: row.serial,
      work_code: row.work_code,
    })),
  ])
}

type CsvRow = { badge: string; date?: string; time: string; state: 'Check In' | 'Check Out'; serial: string; work_code: string }

/** Any rows at all — a second day, a single badge, a second pair — the fixture's own shape. */
function csvRows(rows: readonly CsvRow[]) {
  return buildCsvUploadFixture(
    rows.map((row) => ({
      biotime_id: row.badge,
      date: row.date ?? DAY,
      time: row.time,
      punch_state: row.state,
      serial: row.serial,
      work_code: row.work_code,
    })),
  )
}

/** The in-punch a CSV row became — found by the ROW's own identity (serial, badge, instant),
 *  never by the day-pair query the implementation runs (review B: an oracle that reuses the
 *  code's own query cannot catch a wrong pair chosen). */
async function inPunchAt(serial: string, badge: string, date: string, time: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM punch_event
      WHERE device_serial = $1 AND raw_badge = $2 AND punched_at = $3::timestamptz AND punch_state = 'check_in'`,
    [serial, badge, `${date}T${time}:00+03:00`],
  )
  const id = rows[0]?.id
  if (!id) throw new Error(`inPunchAt: no check_in on ${serial}/${badge} at ${date} ${time}`)
  return id
}

async function roleIdOf(code: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ id: string }>('SELECT id FROM role WHERE code = $1', [code])
  return rows[0]?.id ?? null
}

async function postImport(agent: Agent, deviceId: string, file: ReturnType<typeof csvFor>) {
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  return { response, body: response.body as ImportPostBody }
}

/**
 * One man, two contracts at two sites (each with its own department, device, work code and a
 * site-scoped badge — PD-133), both roster-covered 12 h for the month (PD-137). `geo` gives both
 * sites coordinates so the geographic check can run at all (`site_missing_geo` otherwise).
 */
async function seedTwoSiteWorld(options: { geo?: boolean } = {}): Promise<World> {
  await seedAttendanceRuleLayer()
  const orgA = await seedOrgFixture({ n: 1 })
  const orgB = await seedOrgFixture({ n: 2 })
  if (options.geo) {
    await seedSiteGeoFixture({ code: orgA.siteCode, clientId: orgA.clientId, lat: SITE_A_GEO.lat, lng: SITE_A_GEO.lng })
    await seedSiteGeoFixture({ code: orgB.siteCode, clientId: orgB.clientId, lat: SITE_B_GEO.lat, lng: SITE_B_GEO.lng })
  }
  const worker = await seedPersonFixture({ n: 1, nameAr: 'عامل المحطة هاء' })
  const contractA = await seedContractFixture({
    n: 1,
    personId: worker.id,
    siteId: orgA.siteId,
    departmentId: orgA.openDepartmentId,
    deviceWorkCode: WORK_CODE_A,
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: worker.id,
    siteId: orgB.siteId,
    departmentId: orgB.openDepartmentId,
    deviceWorkCode: WORK_CODE_B,
  })
  await seedIdentifierFixture({ n: 1, personId: worker.id, kind: 'biotime_id', value: BADGE_A, scopeSiteId: orgA.siteId, scopeDeviceSerial: null })
  await seedIdentifierFixture({ n: 2, personId: worker.id, kind: 'biotime_id', value: BADGE_B, scopeSiteId: orgB.siteId, scopeDeviceSerial: null })
  await seedRosterCoverFixture({ contractIds: [contractA.id], period: PERIOD, hours: 12, siteId: orgA.siteId })
  await seedRosterCoverFixture({ contractIds: [contractB.id], period: PERIOD, hours: 12, siteId: orgB.siteId })
  const deviceA = await ensureDeviceFixture(DEVICE_A, { siteId: orgA.siteId })
  const deviceB = await ensureDeviceFixture(DEVICE_B, { siteId: orgB.siteId })
  return {
    orgA,
    orgB,
    personId: worker.id,
    contractA: contractA.id,
    contractB: contractB.id,
    deviceA: deviceA.id,
    deviceB: deviceB.id,
  }
}

/** The LANDED stations A–D, asserted as the PREMISE of every red below: two records, both paid. */
async function uploadAndAssertPremise(agent: Agent, world: World, punches: Punches, expectedDeviceSeconds: number) {
  const { response, body } = await postImport(agent, world.deviceA, csvFor(punches))
  assertSanity(response, [201])
  expect(response.status, response.text).toBe(201)
  expect(body.result).toBe('accepted')
  expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
  expect(body.batch?.quarantined_count, 'both badges resolve (PD-133, site-scoped)').toBe(0)
  const batchId = body.batch?.id
  if (!batchId) throw new Error('premise: the 201 body carries the batch id')

  const records = await recordsOf(world.personId, DAY)
  expect(
    records.map((row) => row.employment_contract_id).toSorted(),
    'premise — stations C/D landed: one record per contract (the work code chose each)',
  ).toEqual([world.contractA, world.contractB].toSorted())
  expect(records.reduce((sum, row) => sum + row.device_seconds, 0), 'premise — Σ device seconds is the file\'s own').toBe(expectedDeviceSeconds)
  for (const row of records) expect(row.payable_seconds, 'premise — station D paid the day (PD-137: covered)').toBeGreaterThan(0)
  return { batchId, records }
}

async function putMatrix(agent: Agent, siteA: string, siteB: string, minimumMinutes: number): Promise<void> {
  const response = await agent
    .put('/api/travel-matrix')
    .set('Idempotency-Key', `t24d-se-matrix-${siteA}-${siteB}-${minimumMinutes}`)
    .send({ pairs: [{ site_a: siteA, site_b: siteB, minimum_minutes: minimumMinutes }], preview: false })
  expect(response.status, response.text).toBe(200)
}

describe('station-e-on-import.spec.ts — P3-T24d: personDay() and geographic() run after station D on the import path (PD-334, PD-336 b)', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  describe('the premise (GREEN today — the landed stations and the verdict the pipeline must act on)', () => {
    it('after the upload two records exist, both paid; geographic() called BY HAND on that day answers implausible — the only thing missing is the production caller', async () => {
      const world = await seedTwoSiteWorld({ geo: true })
      const { agent } = await app.asStaff()
      await putMatrix(agent, world.orgA.siteId, world.orgB.siteId, IMPLAUSIBLE_MINIMUM_MINUTES)
      await uploadAndAssertPremise(agent, world, GEO_PUNCHES, 4 * 3600 + 3.5 * 3600)

      const outcome: GeographicCheckOutcome = await createAlertsService().geographic(world.personId, DAY, await defaultLegalEntityId())
      expect(outcome.verdict, 'the fixture reaches the verdict; alerts.service.ts:342-356').toBe('implausible')
      if (outcome.verdict !== 'implausible') return
      expect(outcome.observed_separation.seconds).toBe(GEO_OBSERVED_SECONDS)
      expect(outcome.shortfall.seconds).toBe(GEO_SHORTFALL_SECONDS)
      expect(outcome.later.site_id).toBe(world.orgB.siteId)
    })
  })

  describe('over_16h_person_day — raised by the pipeline, once (RED until T24d calls station E from attributeAndPay)', () => {
    it('a 17 h day over two contracts ends the upload with ONE open over_16h_person_day item carrying PD-199\'s evidence, readable through GET /api/review-queue; a byte-different second file raises no second item', async () => {
      const world = await seedTwoSiteWorld()
      const { agent } = await app.asStaff()
      const { records } = await uploadAndAssertPremise(agent, world, OVER_16H_PUNCHES, OVER_16H_DEVICE_SECONDS)
      const payableTotal = records.reduce((sum, row) => sum + row.payable_seconds, 0)
      expect(payableTotal, 'premise — the day the pipeline paid crosses 16 h').toBeGreaterThan(OVER_16H_SECONDS)

      // WHERE THE RED COMES FROM: attributeAndPay() stops at station D; nothing raised this.
      const items = await itemsOf('over_16h_person_day', world.personId)
      expect(items, 'PD-334: station E raises the day-sum alert on the import path').toHaveLength(1)
      const item = items[0]
      if (!item) return
      expect(item.status).toBe('open')
      expect(item.severity, 'alerts.service.ts:180 — over 16 h is normal, never critical').toBe('normal')
      expect(item.subject_ref, 'queue.ts:100').toEqual({ person_id: world.personId, entry_date: DAY })
      expect(item.period, 'PD-196').toBe(PERIOD)
      expect(item.legal_entity_id).toBe(await defaultLegalEntityId())
      // PD-199's keys plus the `total_actual_seconds` twin the classifier raiser has written
      // since P4-T08 (`person-day.ts` raisePersonDayAlert); 26e21cbd aligned this raiser so a
      // PD-722 evidence refresh never changes the key set.
      expect(Object.keys(item.evidence).toSorted(), 'PD-199\'s evidence keys').toEqual([
        'contributions',
        'threshold_seconds',
        'total_actual_seconds',
        'total_payable_seconds',
      ])
      expect(item.evidence.total_payable_seconds, 'Σ of the two records the pipeline paid').toBe(payableTotal)
      expect(item.evidence.total_actual_seconds, 'the twin carries the same total').toBe(payableTotal)
      expect(item.evidence.threshold_seconds).toBe(OVER_16H_SECONDS)
      const contributions = item.evidence.contributions as { attendance_record_id: string }[]
      expect(
        contributions.map((c) => c.attendance_record_id).toSorted(),
        'both records named — neither is the whole story alone',
      ).toEqual(records.map((row) => row.id).toSorted())
      expect(await itemsOf('over_24h_person_day', world.personId), '17 h is over 16, never over 24').toHaveLength(0)

      // The landed list sees it (PD-304's guard is asStaff()'s).
      const listed = await agent.get('/api/review-queue?kind=over_16h_person_day')
      expect(listed.status, listed.text).toBe(200)
      const body = listed.body as ReviewQueueListResponse
      expect(body.rows.map((row) => row.id)).toEqual([item.id])

      // A SECOND, byte-different file touching the same day (one extra IN on badge B, which
      // becomes an unpaired punch of its own) reruns stations A–E and must NOT raise a second
      // day-sum item — raiseQueueItems' partial unique on the open subject (PD-199).
      const secondFile = csvFor(OVER_16H_PUNCHES, [
        { badge: BADGE_B, time: '23:50', state: 'Check In', serial: DEVICE_B, work_code: WORK_CODE_B },
      ])
      const again = await postImport(agent, world.deviceA, secondFile)
      assertSanity(again.response, [201])
      expect(again.response.status, again.response.text).toBe(201)
      expect(again.body.result, 'a different file is not the checksum duplicate').toBe('accepted')
      expect(await itemsOf('over_16h_person_day', world.personId), 'one open item per subject — no duplicate').toHaveLength(1)
      expect((await itemsOf('over_16h_person_day', world.personId))[0]?.id, 'the SAME item stands').toBe(item.id)

      // Tenancy: the second entity's session cannot list it.
      const foreign = await app.asStaffOf(second.id)
      const hidden = await foreign.agent.get('/api/review-queue?kind=over_16h_person_day')
      expect(hidden.status, hidden.text).toBe(200)
      expect((hidden.body as ReviewQueueListResponse).rows, 'scoped by the caller (PD-304)').toHaveLength(0)
    })

    it('TWO person-days in one file (the same man, two 17 h days) → TWO items, one per day — station E walks EVERY distinct person-day the batch paid (review B: M3/M4)', async () => {
      const world = await seedTwoSiteWorld()
      const { agent } = await app.asStaff()
      const rows: CsvRow[] = []
      for (const date of [DAY, DAY_2]) {
        rows.push(
          { badge: BADGE_A, date, time: OVER_16H_PUNCHES.a.in, state: 'Check In', serial: DEVICE_A, work_code: WORK_CODE_A },
          { badge: BADGE_A, date, time: OVER_16H_PUNCHES.a.out, state: 'Check Out', serial: DEVICE_A, work_code: WORK_CODE_A },
          { badge: BADGE_B, date, time: OVER_16H_PUNCHES.b.in, state: 'Check In', serial: DEVICE_B, work_code: WORK_CODE_B },
          { badge: BADGE_B, date, time: OVER_16H_PUNCHES.b.out, state: 'Check Out', serial: DEVICE_B, work_code: WORK_CODE_B },
        )
      }
      const { response, body } = await postImport(agent, world.deviceA, csvRows(rows))
      assertSanity(response, [201])
      expect(response.status, response.text).toBe(201)
      expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
      expect((await recordsOf(world.personId, DAY)).length, 'premise — day one paid').toBe(2)
      expect((await recordsOf(world.personId, DAY_2)).length, 'premise — day two paid').toBe(2)

      const items = await itemsOf('over_16h_person_day', world.personId)
      expect(items.map((item) => item.subject_ref.entry_date).toSorted(), 'one item PER person-day — the second is not skipped').toEqual([DAY, DAY_2])
    })

    it('a 12 h day over the same two contracts raises nothing', async () => {
      const world = await seedTwoSiteWorld()
      const { agent } = await app.asStaff()
      await uploadAndAssertPremise(agent, world, UNDER_16H_PUNCHES, 12 * 3600)
      expect(await itemsOf('over_16h_person_day', world.personId)).toHaveLength(0)
      expect(await itemsOf('over_24h_person_day', world.personId)).toHaveLength(0)
    })
  })

  describe('geographic_implausibility — raised by the pipeline from the verdict geographic() returns (RED until T24d)', () => {
    it('two sites 4 h 30 min apart under a 300-minute minimum end the upload with ONE item: subject = the later record\'s in-punch, the contract\'s evidence shape, site = the later site; a rerun raises no second item', async () => {
      const world = await seedTwoSiteWorld({ geo: true })
      const { agent } = await app.asStaff()
      await putMatrix(agent, world.orgA.siteId, world.orgB.siteId, IMPLAUSIBLE_MINIMUM_MINUTES)
      const { batchId, records } = await uploadAndAssertPremise(agent, world, GEO_PUNCHES, 4 * 3600 + 3.5 * 3600)
      const laterInEvent = await inEventOfDayPair(world.personId, world.contractB, DAY)
      expect(laterInEvent, 'premise — the later record\'s day pair names its in-punch').toEqual(expect.any(String))

      // WHERE THE RED COMES FROM: geographic() raises nothing and nothing calls it here.
      const items = await itemsOf('geographic_implausibility', world.personId)
      expect(items, 'PD-334: the pipeline raises the item the verdict owes').toHaveLength(1)
      const item = items[0]
      if (!item) return
      expect(item.status).toBe('open')
      expect(item.subject_ref, 'queue.ts:136-139 — the ARRIVING punch of the impossible hop').toEqual({ punch_event_id: laterInEvent })
      expect(item.site_id, 'the later record\'s site').toBe(world.orgB.siteId)
      expect(item.period).toBe(PERIOD)
      expect(item.legal_entity_id).toBe(await defaultLegalEntityId())
      expect(item.severity, 'PD-334 — a finding, never an automatic reject; normal like the 16 h alert').toBe('normal')
      expect(item.department_id, 'the LATER record\'s department (PD-334)').toBe(world.orgB.openDepartmentId)
      // Review A: the item names the RUN that raised it — `resolveBatch`'s own items bind it, and
      // the queue screen filters by batch. RED today: the raise omits `importBatchId`.
      expect(item.import_batch_id, 'PD-334 (amended): the item is traceable to the batch that raised it').toBe(batchId)

      // The SLA resolved AT DETECTION (P3-FIX-05, `queue-item-sla-at-detection.spec.ts`'s own
      // oracle): the rule layer's `geographic_implausibility` rule sets all four columns.
      const resolved = await resolveQueueSlaForEntity('TAJWAL', 'geographic_implausibility')
      expect(resolved, 'premise — the seeded rule layer resolves a queue_sla for the kind').not.toBeNull()
      if (!resolved) return
      expect(item.queue_sla_rule_id, '0302:10-12 — the rule that set the SLA').toBe(resolved.ruleId)
      expect(item.due_at?.getTime(), 'due_at = detected_at + due_after_hours, from the row\'s own detected_at').toBe(
        item.detected_at.getTime() + resolved.sla.due_after_hours * 3600 * 1000,
      )
      expect(item.blocks_close).toBe(resolved.sla.blocks_close)
      expect(item.escalates_to_role_id, 'the rule\'s escalation role, resolved to its id').toBe(await roleIdOf(resolved.sla.escalates_to_role))

      // The CONTRACT's evidence shape (device.ts:718-731), never the seed's.
      expect(Object.keys(item.evidence).toSorted()).toEqual([
        'earlier',
        'entry_date',
        'later',
        'matrix',
        'observed_separation',
        'person_id',
        'required_minimum',
        'shortfall',
      ])
      expect(item.evidence.person_id).toBe(world.personId)
      expect(item.evidence.entry_date).toBe(DAY)
      expect(item.evidence.observed_separation).toEqual({ seconds: GEO_OBSERVED_SECONDS })
      expect(item.evidence.required_minimum).toEqual({ seconds: IMPLAUSIBLE_MINIMUM_MINUTES * 60 })
      expect(item.evidence.shortfall).toEqual({ seconds: GEO_SHORTFALL_SECONDS })
      const recordA = records.find((row) => row.employment_contract_id === world.contractA)
      const recordB = records.find((row) => row.employment_contract_id === world.contractB)
      const earlier = item.evidence.earlier as Record<string, unknown>
      const later = item.evidence.later as Record<string, unknown>
      expect(Object.keys(earlier).toSorted(), 'GeographicEvidenceRecord, device.ts:693-711').toEqual([
        'attendance_record_id',
        'employment_contract_id',
        'in_at',
        'out_at',
        'site_id',
        'site_name_ar',
        'source_flag',
      ])
      expect(earlier.attendance_record_id).toBe(recordA?.id)
      expect(earlier.site_id).toBe(world.orgA.siteId)
      expect(later.attendance_record_id).toBe(recordB?.id)
      expect(later.site_id).toBe(world.orgB.siteId)
      expect(later.source_flag, '0301:50-51 — an imported record').toBe('آلي')
      const matrix = item.evidence.matrix as Record<string, unknown>
      expect(matrix.minimum_minutes).toBe(IMPLAUSIBLE_MINIMUM_MINUTES)
      expect(matrix.source, 'written through PUT — edited, never computed').toBe('edited')

      const listed = await agent.get('/api/review-queue?kind=geographic_implausibility')
      expect(listed.status, listed.text).toBe(200)
      expect((listed.body as ReviewQueueListResponse).rows.map((row) => row.id)).toEqual([item.id])

      // A rerun re-enters attributeAndPay() (PD-318 step 5) and must not raise a second item.
      const rerun = await agent
        .post(`/api/imports/${batchId}/rerun`)
        .set('Idempotency-Key', `t24d-se-rerun-${batchId}`)
        .send({ reason: 'إعادة تشغيل للتحقق من عدم التكرار', reparse: false })
      assertSanity(rerun, [200])
      expect(rerun.status, rerun.text).toBe(200)
      const afterRerun = await itemsOf('geographic_implausibility', world.personId)
      expect(afterRerun, 'one open item per subject after the rerun').toHaveLength(1)
      expect(afterRerun[0]?.id, 'the SAME row — DO NOTHING, not a second raise').toBe(item.id)
      expect(afterRerun[0]?.import_batch_id, 'a rerun re-enters the loop but the open item keeps the batch that first raised it').toBe(batchId)
      expect(await itemsOf('over_16h_person_day', world.personId), '7.5 h is not a day-sum finding').toHaveLength(0)
    })

    it('the LATER record has TWO day pairs (a second IN/OUT on badge B): the subject is the EARLIEST in_at\'s in-punch — found by the CSV row\'s own identity, never by the code\'s query (review B: M10)', async () => {
      const world = await seedTwoSiteWorld({ geo: true })
      const { agent } = await app.asStaff()
      await putMatrix(agent, world.orgA.siteId, world.orgB.siteId, IMPLAUSIBLE_MINIMUM_MINUTES)
      const { response, body } = await postImport(
        agent,
        world.deviceA,
        csvRows([
          { badge: BADGE_A, time: '07:00', state: 'Check In', serial: DEVICE_A, work_code: WORK_CODE_A },
          { badge: BADGE_A, time: '11:00', state: 'Check Out', serial: DEVICE_A, work_code: WORK_CODE_A },
          { badge: BADGE_B, time: '11:30', state: 'Check In', serial: DEVICE_B, work_code: WORK_CODE_B },
          { badge: BADGE_B, time: '13:00', state: 'Check Out', serial: DEVICE_B, work_code: WORK_CODE_B },
          { badge: BADGE_B, time: '13:30', state: 'Check In', serial: DEVICE_B, work_code: WORK_CODE_B },
          { badge: BADGE_B, time: '15:00', state: 'Check Out', serial: DEVICE_B, work_code: WORK_CODE_B },
        ]),
      )
      assertSanity(response, [201])
      expect(response.status, response.text).toBe(201)
      expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
      const pairs = await count(
        'SELECT count(*)::text AS n FROM punch_pair WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date',
        [world.personId, world.contractB, DAY],
      )
      expect(pairs, 'premise — two pairs on the later contract\'s day').toBe(2)

      const items = await itemsOf('geographic_implausibility', world.personId)
      expect(items).toHaveLength(1)
      expect(items[0]?.subject_ref, 'the FIRST arrival at site B — the 11:30 in-punch, never the 13:30 one').toEqual({
        punch_event_id: await inPunchAt(DEVICE_B, BADGE_B, DAY, '11:30'),
      })
    })

    it('the LATER record is a MANUAL from-to entry with no day pair: the subject falls back to the EARLIER record\'s in-punch, and site_id stays the later site (PD-334\'s fallback; review B: M9)', async () => {
      const world = await seedTwoSiteWorld({ geo: true })
      const { agent } = await app.asStaff()
      await putMatrix(agent, world.orgA.siteId, world.orgB.siteId, IMPLAUSIBLE_MINIMUM_MINUTES)
      // The later record exists BEFORE the upload, typed by a supervisor (PD-12): 11:30 → 15:00
      // at site B, no punch pair anywhere behind it.
      const manual = await seedAttendanceRecordFixture({
        employmentContractId: world.contractB,
        departmentId: world.orgB.openDepartmentId,
        siteId: world.orgB.siteId,
        entryDate: DAY,
        deviceSeconds: 3.5 * 3600,
        payableSeconds: 3.5 * 3600,
        sourceFlag: 'يدوي',
        segments: [{ inAt: `${DAY}T11:30:00+03:00`, outAt: `${DAY}T15:00:00+03:00`, origin: 'supervisor_typed' }],
      })
      expect(manual.outOfRoster, 'premise — covered (PD-137)').toBe(false)
      // Only site A's punches arrive by file.
      const { response, body } = await postImport(
        agent,
        world.deviceA,
        csvRows([
          { badge: BADGE_A, time: '07:00', state: 'Check In', serial: DEVICE_A, work_code: WORK_CODE_A },
          { badge: BADGE_A, time: '11:00', state: 'Check Out', serial: DEVICE_A, work_code: WORK_CODE_A },
        ]),
      )
      assertSanity(response, [201])
      expect(response.status, response.text).toBe(201)
      expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
      const records = await recordsOf(world.personId, DAY)
      expect(records.map((row) => row.employment_contract_id).toSorted(), 'premise — the imported A record beside the manual B one').toEqual([world.contractA, world.contractB].toSorted())
      expect(await inEventOfDayPair(world.personId, world.contractB, DAY), 'premise — the later record has NO day pair').toBeNull()

      const items = await itemsOf('geographic_implausibility', world.personId)
      expect(items, 'the verdict is implausible (07:00 → 11:30 under 300 min) and the item is still raised').toHaveLength(1)
      expect(items[0]?.subject_ref, 'the fallback — the EARLIER record\'s in-punch').toEqual({
        punch_event_id: await inPunchAt(DEVICE_A, BADGE_A, DAY, '07:00'),
      })
      expect(items[0]?.site_id, 'site_id is still the LATER record\'s site').toBe(world.orgB.siteId)
      const laterSide = items[0]?.evidence?.later as { source_flag: string } | undefined
      expect(laterSide?.source_flag, 'the later record is the manual one').toBe('يدوي')
    })

    it('BOTH records of the implausible pair are MANUAL (no in-punch on either side) while the import pays a THIRD contract that day: no item can be subjected, so the batch ends completed_with_warnings carrying ONE geographic_implausibility_unsubjected warning naming the two records — never a silent drop (INV-18; PD-334 amended after review A)', async () => {
      const world = await seedTwoSiteWorld({ geo: true })
      const { agent } = await app.asStaff()
      await putMatrix(agent, world.orgA.siteId, world.orgB.siteId, UNSUBJECTED_MINIMUM_MINUTES)

      // A THIRD contract at a THIRD site, far from both in TIME (20:00 → 23:00 — 13 h after A's
      // 07:00, so no pair involving C can be the FIRST implausible one; `geographic()` reports
      // the first implausible CONSECUTIVE pair, `alerts.service.ts:396-440`). Its punches are the
      // only thing the file carries, so station E runs for this person-day because of C alone.
      const orgC = await seedOrgFixture({ n: 3 })
      await seedSiteGeoFixture({ code: orgC.siteCode, clientId: orgC.clientId, lat: SITE_C_GEO.lat, lng: SITE_C_GEO.lng })
      const contractC = await seedContractFixture({
        n: 3,
        personId: world.personId,
        siteId: orgC.siteId,
        departmentId: orgC.openDepartmentId,
        deviceWorkCode: WORK_CODE_C,
      })
      await seedIdentifierFixture({ n: 3, personId: world.personId, kind: 'biotime_id', value: BADGE_C, scopeSiteId: orgC.siteId, scopeDeviceSerial: null })
      await seedRosterCoverFixture({ contractIds: [contractC.id], period: PERIOD, hours: 12, siteId: orgC.siteId })
      const deviceC = await ensureDeviceFixture(DEVICE_C, { siteId: orgC.siteId })

      // The two MANUAL records: 07:00–08:30 at A, 08:45–15:00 at B — the check measures in_at to
      // in_at (`alerts.service.ts`'s own measure, the main case's 16 200 s), so 105 min under a
      // 120 min minimum → implausible, and NEITHER has a punch pair with an in-event behind it
      // (a manual pair carries `in_event_id NULL` by CHECK, `punch_pair_manual_has_no_events`).
      const manualA = await seedAttendanceRecordFixture({
        employmentContractId: world.contractA,
        departmentId: world.orgA.openDepartmentId,
        siteId: world.orgA.siteId,
        entryDate: DAY,
        deviceSeconds: 1.5 * 3600,
        payableSeconds: 1.5 * 3600,
        sourceFlag: 'يدوي',
        segments: [{ inAt: `${DAY}T07:00:00+03:00`, outAt: `${DAY}T08:30:00+03:00`, origin: 'supervisor_typed' }],
      })
      const manualB = await seedAttendanceRecordFixture({
        employmentContractId: world.contractB,
        departmentId: world.orgB.openDepartmentId,
        siteId: world.orgB.siteId,
        entryDate: DAY,
        deviceSeconds: 6.25 * 3600,
        payableSeconds: 6.25 * 3600,
        sourceFlag: 'يدوي',
        segments: [{ inAt: `${DAY}T08:45:00+03:00`, outAt: `${DAY}T15:00:00+03:00`, origin: 'supervisor_typed' }],
      })
      expect(manualA.outOfRoster, 'premise — covered (PD-137)').toBe(false)
      expect(manualB.outOfRoster, 'premise — covered (PD-137)').toBe(false)
      expect(await inEventOfDayPair(world.personId, world.contractA, DAY), 'premise — no in-event behind A').toBeNull()
      expect(await inEventOfDayPair(world.personId, world.contractB, DAY), 'premise — no in-event behind B').toBeNull()

      const { response, body } = await postImport(
        agent,
        deviceC.id,
        csvRows([
          { badge: BADGE_C, time: '20:00', state: 'Check In', serial: DEVICE_C, work_code: WORK_CODE_C },
          { badge: BADGE_C, time: '23:00', state: 'Check Out', serial: DEVICE_C, work_code: WORK_CODE_C },
        ]),
      )
      assertSanity(response, [201])
      expect(response.status, response.text).toBe(201)
      expect(body.result).toBe('accepted')
      const batchId = body.batch?.id
      if (!batchId) throw new Error('premise: the 201 body carries the batch id')
      const records = await recordsOf(world.personId, DAY)
      expect(records.map((row) => row.employment_contract_id).toSorted(), 'premise — three records: two manual, one imported').toEqual(
        [world.contractA, world.contractB, contractC.id].toSorted(),
      )
      // The premise the whole case rests on: the verdict IS implausible on (A, B) — by hand.
      const verdict = await createAlertsService().geographic(world.personId, DAY, await defaultLegalEntityId())
      expect(verdict.verdict, 'premise — geographic() by hand: the first implausible pair is the two manual records').toBe('implausible')
      if (verdict.verdict !== 'implausible') return
      expect(verdict.earlier.attendance_record_id).toBe(manualA.id)
      expect(verdict.later.attendance_record_id).toBe(manualB.id)

      // No item CAN be subjected (`queue.ts:139` — the subject is a punch_event_id, and there is
      // none), so nothing is raised …
      expect(await itemsOf('geographic_implausibility', world.personId), 'no in-punch on either side — nothing to subject').toHaveLength(0)
      // … and INV-18 forbids the silence: the batch says so. RED today: `completed`, no warning.
      expect(body.batch?.status, 'PD-334 (amended): an unsubjected finding is a batch WARNING').toBe('completed_with_warnings')
      const warnings = (body.batch?.warnings ?? []).filter((warning) => warning.code === 'geographic_implausibility_unsubjected')
      expect(warnings, 'exactly one warning for the one unsubjected verdict').toHaveLength(1)
      const warning = warnings[0]
      if (!warning) return
      expect(warning.source_row_no, 'not a row of the file — a finding over the day').toBeNull()
      expect(warning.message_ar.length).toBeGreaterThan(0)
      expect(warning.message_en.length).toBeGreaterThan(0)
      expect(warning.detail).toMatchObject({
        person_id: world.personId,
        entry_date: DAY,
        earlier_attendance_record_id: manualA.id,
        later_attendance_record_id: manualB.id,
        observed_separation: { seconds: 105 * 60 },
        required_minimum: { seconds: UNSUBJECTED_MINIMUM_MINUTES * 60 },
      })

      // The same on the batch READ (PD-285: the row after the last station is the truth).
      const read = await agent.get(`/api/imports/${batchId}`)
      expect(read.status, read.text).toBe(200)
      const readBody = read.body as { status?: string; warnings?: ImportWarningRow[] }
      expect(readBody.status).toBe('completed_with_warnings')
      expect((readBody.warnings ?? []).filter((warning) => warning.code === 'geographic_implausibility_unsubjected')).toHaveLength(1)
      // And the day-sum stayed under 16 h (1.5 + 6.25 + 3 = 10.75 h): station E's OTHER half raised nothing.
      expect(await itemsOf('over_16h_person_day', world.personId)).toHaveLength(0)
    })

    it('the same two records under a 240-minute minimum are plausible and raise nothing', async () => {
      const world = await seedTwoSiteWorld({ geo: true })
      const { agent } = await app.asStaff()
      await putMatrix(agent, world.orgA.siteId, world.orgB.siteId, PLAUSIBLE_MINIMUM_MINUTES)
      await uploadAndAssertPremise(agent, world, GEO_PUNCHES, 4 * 3600 + 3.5 * 3600)
      expect(GEO_OBSERVED_SECONDS, 'the control\'s own arithmetic').toBeGreaterThanOrEqual(PLAUSIBLE_MINIMUM_MINUTES * 60)
      expect(await itemsOf('geographic_implausibility', world.personId)).toHaveLength(0)
      expect(await count('SELECT count(*)::text AS n FROM review_queue_item WHERE person_id = $1', [world.personId]), 'no item of any kind for a plausible, under-16 h day').toBe(0)
    })
  })
})
