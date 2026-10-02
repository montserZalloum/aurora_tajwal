import { subjectRefKeysFor } from '@tajwal/contracts'
import type {
  SubjectRefByQueueKind,
  SyncCommandInput,
  SyncOutboxInput,
  SyncOutboxReplayResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedReferenceSliceFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:69` — «a record captured against a stale slice is re-validated and disagreements
 * queued». PRD §7.2:2267-2278; spec.md §2.15:397-404.
 *
 * ## What this file is really guarding — a tablet working from last week's roster
 *
 * A supervisor's tablet downloaded a reference slice — the roster, the contracts, the shift
 * windows — and went offline for a week (Shidiya, «ما فيها بث», sync.ts:19). The roster
 * changed centrally while he was away. His captures are not WRONG, but they were made
 * against a world that has moved, and the system must not simply accept them, nor simply
 * reject them: it RE-VALIDATES against the CURRENT reference and QUEUES what disagrees for a
 * human (spec.md:402, PRD.md:2277). Three things make that a control rather than a comment:
 *
 *   1. staleness is a property of the RECORD, not only of the screen — `attendance_record.
 *      stale_reference` (0301:83) is a real column, and this file reads it back rather than
 *      trusting the HTTP status alone;
 *   2. re-validation runs against the CURRENT reference, not the slice the tablet used — the
 *      server has no stored copy of "the roster as the slice saw it" to fall back on
 *      (`seedReferenceSliceFixture`'s own doc, `p3/sync.ts:453-460`: the five collections a
 *      slice response carries are computed at read time or live in the object store; the row
 *      itself holds no roster payload), so the only way it can compare at all is to walk
 *      `suggest(contract, entry_date)` live and compare it to what the device says it once
 *      saw (`sync.ts:322-328`);
 *   3. a DISAGREEMENT is queued and an AGREEMENT is NOT — both, because a revalidator that
 *      queues everything is as useless as one that queues nothing, and only the negative
 *      case (test C) tells them apart.
 *
 * ## STALENESS IS CONFIGURED, NOT HARDCODED (PD-148, R-16 — handoff:1003-1007)
 *
 * `sync_staleness_window_days` (`0305:87-89`) is a `legal_entity` attendance setting, and
 * `legal_entity` SURVIVES truncation (`setup.ts:57`'s `PRESERVED` set) while
 * `ensureReferenceData()` only ever `ON CONFLICT (code) DO NOTHING`s it back
 * (`setup.ts:90-94`) — so it never restores a column. (`p3/sync.ts:24-27`'s own doc comment
 * cites `setup.ts:52` and `:76-89` for this same fact; both have DRIFTED by five lines since
 * that comment was written — reported in this task's findings, not fixed here.) PD-148
 * (`DECISIONS.md:346`) names this file by name as one of its seven mandatory callers. Every
 * `it()` below wraps its body in `withAttendanceSettings` (handoff §A.2.16, `p3/sync.ts:184-
 * 215`) — set, run, restore — and assumes nothing is already in place.
 *
 * It is more than a leak guard here: every test below sets the window to **10 days**,
 * deliberately NOT `sync.ts:77`'s `DEFAULT_STALENESS_WINDOW_DAYS = 7`. Test A's slice is 8
 * days old — fresh under the CONFIGURED 10-day window, but it would read STALE under a
 * hardcoded 7-day check. An implementation that read `sync.ts`'s constant instead of
 * `legal_entity.sync_staleness_window_days` passes every other file in this wave and fails
 * silently here, which is what "configured, not hardcoded" has to mean to be checkable
 * rather than asserted.
 *
 * ## PD-156 — why this file never touches `version` (read this beside `sync-conflict-never-
 * lww.spec.ts`, this same wave, so the two do not contradict each other)
 *
 * `attendance_record_touch()` (`0301:308-336`) bumps `version` for exactly seven columns —
 * `device_seconds, entry_date, employment_contract_id, manual_in_at, manual_out_at,
 * source_flag, status` (PD-156, `DECISIONS.md:359`) — and `stale_reference` is not one of
 * them. So a re-validation that sets it does NOT create a sync conflict, and every command
 * below is a fresh CREATE (a new `attendance_record` on a contract-day nothing has touched)
 * rather than an UPDATE against an `expected_version` — there is no version to conflict over
 * in the first place. `sync-conflict-never-lww.spec.ts` owns the version check; this file
 * owns staleness, and asserts `version` nowhere.
 *
 * ## R-24 / PD-159 — the shape comes from the schema, never from spec §4's prose
 *
 * `manualEntrySchema` (`record.ts:278-366`) is what `SYNC_COMMAND_PAYLOAD_SCHEMAS.manual_
 * entry` carries verbatim (`sync.ts:427-431`) — an offline capture is the same intention
 * arriving late, never a second declaration of it. `accepted_suggestion` (`record.ts:293-
 * 301`) and `suggested_seconds` (`record.ts:302-308`) are PD-140's fields: what the device
 * was SHOWN, so the server can "re-walk the roster and disagree out loud" — the two numbers
 * this file's disagreement/agreement pair exists to compare. `SyncOutboxReplayResponse`
 * (`sync.ts:622-641`) is the OBJECT the response actually is, never spec.md §4's bare array.
 * Every path starts `/api` (`bootstrap.ts:26`).
 *
 * ## HELPERS (P3-T03a) — no fixture is written here
 *
 * `ensureSyncDeviceClientFixture` (`p3/sync.ts:305-398`) and `seedReferenceSliceFixture`
 * (`p3/sync.ts:486-618`) — handoff §A.2.17/§A.2.18. `seedRosterCoverFixture` (`p2/index.ts:
 * 797`, PD-137) gives the contract a real work day so `suggest(contract, entry_date)` has an
 * actual roster to answer FROM — without it every record here is `out_of_roster` and the
 * "current reference" this file's whole subject is about would not exist to disagree with.
 * `withAttendanceSettings` (`p3/sync.ts:184-215`) — see above.
 *
 * ## WHERE THE RED COMES FROM
 *
 * `SyncModule` is registered with `controllers: []` (`sync.module.ts:24`; `app.module.ts:
 * 121`): *"An empty module registers NO controller and therefore no route, so every phase-3
 * path still answers 404 in the real error envelope"* (`sync.module.ts:13-16`). `POST /api/
 * sync/outbox` 404s today for all three `it()`s below. Every assertion is written against
 * the FUTURE 201 and the real record/queue state P3-T13 will answer with — never against
 * today's 404 — so each fails today on the first hard status assertion and turns green the
 * day the controller lands, with no edit. `attendance_record.stale_reference` (`0301:83`)
 * and `legal_entity.sync_staleness_window_days` (`0305:87-89`) already ship as columns; what
 * is RED is the BEHAVIOUR that reads and writes them through the sync surface, which is what
 * every assertion below actually exercises (there is no schema-only, always-green check in
 * this file — a column nobody can reach through this file's HTTP surface would prove nothing
 * about re-validation).
 *
 * ## The HTTP status this file commits to (not a golden number — a REST-shape choice, sourced)
 *
 * Nothing in `spec.md` §4 or `sync.ts` names a status for this route. The nearest landed
 * precedent, already adopted by this wave's `sync-replay-idempotent.spec.ts`, is `rostering/
 * cycle.controller.ts:66-84`: `201` when the call created or changed something, `200` when
 * it found the plan already there. Every command below creates a fresh `attendance_record`
 * (a new contract-day, never a resend), so every reply in this file asserts `201`.
 *
 * ## Golden numbers
 *
 * None from the corpus (CONVENTIONS §5 governs numbers taken FROM something; the corpus has
 * no offline-sync fixtures). Every number here is a TEST INPUT this file chose: the 10-day
 * window and the 8/15-day slice ages are picked to straddle `sync.ts:77`'s hardcoded default
 * (see above); `28800` (8 h) is `officeId`'s own `nominal_seconds` (`p2/index.ts:345`, `8 *
 * HOUR`) — the roster this file seeds and therefore the CURRENT truth `suggest()` must
 * answer; `43200` (12 h) is `dailyId`'s own `nominal_seconds` (`p2/index.ts:347`, `12 *
 * HOUR`) — a plausible PRIOR roster the tablet's cache could plausibly hold, chosen to be an
 * existing shift length rather than an arbitrary wrong number.
 *
 * ## Boundary — what this file does not re-prove
 *
 * `sync-replay-idempotent.spec.ts` (this wave) owns applies-once/per-command dedupe and the
 * full envelope shape (`Object.keys(body)`, `totals`) — this file reads only the fields its
 * own claim needs. `sync-conflict-never-lww.spec.ts` (this wave) owns `version` and the
 * conflict path (PD-156, above) — no command here carries `expected_version`. `offline-week.
 * spec.ts` (this wave) owns the seven-day script end-to-end, INCLUDING a stale day; this file
 * owns the staleness MECHANISM in isolation, with no restart and no second tablet.
 * `queue-sla-per-kind.spec.ts` and `queue-sla-escalation.spec.ts` own `due_at`,
 * `escalates_to_role_id` and `blocks_close` on a queue item — this file asserts `kind`,
 * `subject_ref`, `status` and that `evidence` is non-empty, and nothing SLA-shaped.
 * `suggested-fill-12h.spec.ts` owns the ONLINE accept-suggestion wrapper
 * (`POST /attendance/manual`, a desktop screen) — this file's `accepted_suggestion` payloads
 * travel through the OFFLINE `POST /sync/outbox` envelope only, a different HTTP surface
 * entirely, and it does not assert anything about `POST /attendance/suggest`.
 *
 * ## Every line reference above, verified against this tree on 2026-09-05
 *
 * All current. `sync.ts:622-641`'s `SyncOutboxReplayResponse` is the same location
 * `sync-replay-idempotent.spec.ts` cites in this same wave — re-verified here rather than
 * trusted, per the brief's own warning that T03a's corpus regeneration has already moved
 * numbers a prior wave copied stale.
 */

const HOUR_SECONDS = 3600
/** Deliberately NOT `sync.ts:77`'s `DEFAULT_STALENESS_WINDOW_DAYS` (7) — see the header. */
const CONFIGURED_WINDOW_DAYS = 10
/** < CONFIGURED_WINDOW_DAYS, and > the hardcoded default (7) — the discriminating age. */
const FRESH_AGE_DAYS = 8
/** > CONFIGURED_WINDOW_DAYS under either reading, so tests B and C are unambiguously stale. */
const STALE_AGE_DAYS = 15

/** Wall-clock arithmetic for TEST SETUP timing only — never a `Money`/`Hours` value. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
}

/** `sync-replay-idempotent.spec.ts`'s own helper, replicated per-file (R-21: every gate file
 *  stays standalone). `allowed` names every status this request can legitimately answer
 *  with, TODAY (404) or once P3-T13 lands. 403 and 500 are excluded unconditionally:
 *  `asStaff()` already grants the full `PERMISSIONS` list — all thirteen attendance codes
 *  (PD-164) — so a permission failure cannot masquerade as either outcome, and an EMPTY
 *  `controllers: []` module (handoff §B.4) cannot 500. */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(
    403,
  )
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (handoff §B.4)",
  ).not.toBe(500)
}

/** `sync-replay-idempotent.spec.ts`'s own `seedCoveredContract`, replicated (R-21/PD-147: no
 *  shared support file). PD-137 makes `seedRosterCoverFixture` mandatory wherever a
 *  `suggest()` walk has to answer something real; without it the contract is `out_of_roster`
 *  and there is no "current reference" for a disagreement to disagree with. */
async function seedCoveredContract(
  period: string,
  hours: 8 | 12,
): Promise<{ contractId: string; departmentId: string; siteId: string }> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      'stale-reference-revalidation fixture: seedContractFixture returned a NULL departmentId ' +
        '— seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours })
  return { contractId: contract.id, departmentId: contract.departmentId, siteId: contract.siteId }
}

type AttendanceRecordStaleSnapshot = {
  stale_reference: boolean
  source_flag: string
  reference_slice_id: string | null
  captured_offline: boolean
  synced_at: string | null
}

/** A READ-BACK, not a fixture write. The outbox response never carries the record's own
 *  fields (`SyncOutboxResult` has only `record_id` — `sync.ts:595-612`), so this is the only
 *  way to see whether `stale_reference` actually moved. */
async function readAttendanceRecordStaleFields(
  recordId: string,
): Promise<AttendanceRecordStaleSnapshot | undefined> {
  const { rows } = await ownerPool().query<AttendanceRecordStaleSnapshot>(
    `SELECT stale_reference, source_flag, reference_slice_id, captured_offline,
            synced_at::text AS synced_at
       FROM attendance_record
      WHERE id = $1`,
    [recordId],
  )
  return rows[0]
}

type StaleReferenceDisagreementRow = {
  subject_ref: Record<string, unknown>
  evidence: Record<string, unknown>
  status: string
}

/** Every `review_queue_item(kind = 'stale_reference_disagreement')` naming this record
 *  (`0302:38-54`, `queue.ts:147`). Queried by the JSONB key rather than by a join, because
 *  the subject IS the record — `SubjectRefByQueueKind.stale_reference_disagreement`
 *  (`queue.ts:145-147`). */
async function readStaleReferenceDisagreementItems(
  recordId: string,
): Promise<StaleReferenceDisagreementRow[]> {
  const { rows } = await ownerPool().query<StaleReferenceDisagreementRow>(
    `SELECT subject_ref, evidence, status
       FROM review_queue_item
      WHERE kind = 'stale_reference_disagreement'
        AND subject_ref ->> 'attendance_record_id' = $1`,
    [recordId],
  )
  return rows
}

describe('stale-reference-revalidation · gate.md:69; PRD §7.2; spec.md §2.15; PD-148/PD-156/PD-159', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeEach(async () => {
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'STALEMANUAL' })
  })

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  describe(
    'A · a slice INSIDE the configured window is not stale — the column moves, and the ' +
      'window is READ, not hardcoded',
    () => {
      it(
        'a plain manual from-to capture against an 8-day-old slice, window configured to ' +
          '10 days, answers stale_reference: false ' +
          "(RED until P3-T13 registers SyncModule's controller)",
        async () => {
          await withAttendanceSettings(
            { syncStalenessWindowDays: CONFIGURED_WINDOW_DAYS },
            async () => {
              const contract = await seedCoveredContract(JULY, 8)
              const device = await ensureSyncDeviceClientFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
              })
              const slice = await seedReferenceSliceFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                issuedTo: device.id,
                coversFrom: dateOf(JULY, 1),
                coversTo: dateOf(JULY, 31),
                generatedAt: daysAgo(FRESH_AGE_DAYS),
              })

              const entryDate = dateOf(JULY, 10)
              const command: SyncCommandInput = {
                idempotency_key: 'p3-stale-reference-revalidation-fresh-key-1',
                kind: 'manual_entry',
                captured_at: daysAgo(1),
                reference_slice_id: slice.id,
                payload: {
                  contract_id: contract.contractId,
                  entry_date: entryDate,
                  in_at: '08:00',
                  out_at: '16:00',
                  accepted_suggestion: false,
                  suggested_seconds: null,
                  reason_code_id: reasonCodeId,
                  note: null,
                },
              }
              const requestBody: SyncOutboxInput = { device_client_id: device.id, commands: [command] }

              const agent: Agent = (await app.asStaff()).agent
              const response = await agent.post('/api/sync/outbox').send(requestBody)
              assertSanity(response, [404, 201])
              expect(
                response.status,
                `POST /api/sync/outbox (${FRESH_AGE_DAYS}d-old slice under a ` +
                  `${CONFIGURED_WINDOW_DAYS}d window): got ${response.status}`,
              ).toBe(201)

              const body = response.body as SyncOutboxReplayResponse
              const [row] = body.rows
              expect(row, 'a batch of one command must answer with exactly one row').toBeDefined()
              if (!row) return
              expect(row.result).toBe('applied')
              expect(
                typeof row.record_id,
                'an applied manual_entry names the attendance_record it wrote (sync.ts:598-600)',
              ).toBe('string')
              const recordId = row.record_id
              if (typeof recordId !== 'string') return

              const record = await readAttendanceRecordStaleFields(recordId)
              expect(record, 'the receipt named a record that does not exist').toBeDefined()
              if (!record) return

              // ASSERTION 1, and the discriminator against a hardcoded window: 8 days old
              // under a CONFIGURED 10-day window is fresh. An implementation that read
              // sync.ts:77's DEFAULT_STALENESS_WINDOW_DAYS (7) instead of legal_entity.
              // sync_staleness_window_days would wrongly mark this stale.
              expect(
                record.stale_reference,
                '0301:83 — the column is real and it moved to false under the configured window',
              ).toBe(false)
              expect(
                record.reference_slice_id,
                'record.ts:161 — the record names the slice it was captured against',
              ).toBe(slice.id)
              expect(record.captured_offline, 'record.ts:160 — this command came through the outbox').toBe(
                true,
              )
              expect(
                record.synced_at,
                'record.ts:159 — a record this test just synced must carry a synced_at',
              ).not.toBeNull()
              // A plain from-to capture is 'يدوي' whether the slice is fresh or stale (see
              // test B/C) — which is exactly WHY `stale_reference` has to be its own column:
              // `source_flag` alone cannot tell this record apart from a stale one.
              expect(record.source_flag).toBe('يدوي')

              expect(
                await readStaleReferenceDisagreementItems(recordId),
                '"ON SYNC, stale captures are RE-VALIDATED" (sync.ts:323) — a fresh one is not, ' +
                  'so there is nothing here to queue',
              ).toHaveLength(0)
            },
          )
        },
      )
    },
  )

  describe(
    'B · a DISAGREEMENT on re-validation is queued — the server re-walks the roster, it ' +
      'does not trust the cached suggestion',
    () => {
      it(
        'a stale capture whose cached suggested_seconds (12h, dailyId) disagrees with the ' +
          'CURRENT 8h roster (officeId) answers stale_reference: true, source_flag يدوي ' +
          '(forced), and raises exactly one stale_reference_disagreement item ' +
          "(RED until P3-T13 registers SyncModule's controller)",
        async () => {
          await withAttendanceSettings(
            { syncStalenessWindowDays: CONFIGURED_WINDOW_DAYS },
            async () => {
              const contract = await seedCoveredContract(JULY, 8)
              const device = await ensureSyncDeviceClientFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
              })
              const slice = await seedReferenceSliceFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                issuedTo: device.id,
                coversFrom: dateOf(JULY, 1),
                coversTo: dateOf(JULY, 31),
                generatedAt: daysAgo(STALE_AGE_DAYS),
              })

              const entryDate = dateOf(JULY, 20)
              // What the tablet cached — a plausible PRIOR 12h roster (dailyId's own
              // nominal_seconds, p2/index.ts:347), not an arbitrary wrong number.
              const cachedSeconds = 12 * HOUR_SECONDS
              const command: SyncCommandInput = {
                idempotency_key: 'p3-stale-reference-revalidation-disagree-key-1',
                kind: 'manual_entry',
                captured_at: daysAgo(1),
                reference_slice_id: slice.id,
                payload: {
                  contract_id: contract.contractId,
                  entry_date: entryDate,
                  // R11: THIS USED TO BE `seconds: { seconds: cachedSeconds }` — «المقترح accepted
                  // unchanged», the totals path, because the seeded مقترح row carries no clock
                  // times. A total cannot say WHEN anybody was there, so R11 retires that arm: a
                  // queued `seconds` command is now PARKED as `sync_conflict` rather than applied.
                  // The clause under test here is PD-182's re-validation, not the acceptance, so
                  // the payload becomes the segment shape and `suggested_seconds` — the figure
                  // the re-validation actually compares — is carried forward unchanged.
                  segments: [{ in_at: '08:00', out_at: '16:00' }],
                  accepted_suggestion: false,
                  suggested_seconds: { seconds: cachedSeconds },
                  reason_code_id: reasonCodeId,
                  note: null,
                },
              }
              const requestBody: SyncOutboxInput = { device_client_id: device.id, commands: [command] }

              const agent: Agent = (await app.asStaff()).agent
              const response = await agent.post('/api/sync/outbox').send(requestBody)
              assertSanity(response, [404, 201])
              expect(
                response.status,
                `POST /api/sync/outbox (stale + disagreement): got ${response.status}`,
              ).toBe(201)

              const body = response.body as SyncOutboxReplayResponse
              const [row] = body.rows
              expect(row, 'a batch of one command must answer with exactly one row').toBeDefined()
              if (!row) return
              expect(
                row.result,
                'a staleness disagreement QUEUES a review item, it does not refuse the write ' +
                  '(spec.md:402) — refusing on a version mismatch is sync-conflict-never-lww\'s ' +
                  'own, different, path',
              ).toBe('applied')
              expect(typeof row.record_id).toBe('string')
              const recordId = row.record_id
              if (typeof recordId !== 'string') return

              const record = await readAttendanceRecordStaleFields(recordId)
              expect(record, 'the receipt named a record that does not exist').toBeDefined()
              if (!record) return
              expect(
                record.stale_reference,
                `sync.ts:316-321 — the slice was ${STALE_AGE_DAYS} days old under a ` +
                  `${CONFIGURED_WINDOW_DAYS}-day window, so it "carries stale_reference = ` +
                  'true" (sync.ts:318)',
              ).toBe(true)
              expect(
                record.source_flag,
                "record.ts:293-301 — accepted_suggestion cannot buy 'مقترح' from a stale slice; " +
                  'the client does not get to assert its own freshness',
              ).toBe('يدوي')

              const items = await readStaleReferenceDisagreementItems(recordId)
              expect(
                items,
                'ASSERTIONS 2 & 3 — re-validation ran a FRESH suggest() walk against the 8h ' +
                  'roster this test actually seeded and found it disagrees with the 12h the ' +
                  'device cached: exactly one item, never zero (trusting the cache) and never ' +
                  'two (raised twice)',
              ).toHaveLength(1)
              const [item] = items
              if (!item) return

              // The exact, CLOSED key set (queue.ts:77-84: "every key is REQUIRED... an
              // extra key is a different subject_key and a duplicate open item"), read off
              // the contract rather than hand-typed.
              expect(
                Object.keys(item.subject_ref).toSorted(),
                'queue.ts:198 — SUBJECT_REF_KEYS for this kind, verbatim',
              ).toEqual([...subjectRefKeysFor('stale_reference_disagreement')].toSorted())
              const expectedSubjectRef: SubjectRefByQueueKind['stale_reference_disagreement'] = {
                attendance_record_id: recordId,
              }
              expect(item.subject_ref, 'queue.ts:145-147').toEqual(expectedSubjectRef)
              expect(item.status, '0302:93 — a freshly detected item is open, never resolved').toBe(
                'open',
              )
              // `evidence` is deliberately OPEN per kind (queue.ts:225-241) — this file
              // asserts it is not empty, never which keys it carries; naming them would be
              // inventing a shape no schema declares.
              expect(
                Object.keys(item.evidence).length,
                'a disagreement item with nothing to show is not evidence',
              ).toBeGreaterThan(0)
            },
          )
        },
      )
    },
  )

  describe(
    'C · an AGREEMENT on re-validation is NOT queued — the negative control that makes B a ' +
      'control rather than a formality',
    () => {
      it(
        'a stale capture whose cached suggested_seconds (8h, officeId) MATCHES the CURRENT ' +
          '8h roster answers stale_reference: true, source_flag يدوي (forced), and raises ' +
          "NO stale_reference_disagreement item (RED until P3-T13 registers SyncModule's controller)",
        async () => {
          await withAttendanceSettings(
            { syncStalenessWindowDays: CONFIGURED_WINDOW_DAYS },
            async () => {
              const contract = await seedCoveredContract(JULY, 8)
              const device = await ensureSyncDeviceClientFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
              })
              const slice = await seedReferenceSliceFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                issuedTo: device.id,
                coversFrom: dateOf(JULY, 1),
                coversTo: dateOf(JULY, 31),
                generatedAt: daysAgo(STALE_AGE_DAYS),
              })

              const entryDate = dateOf(JULY, 21)
              // What the tablet cached — officeId's own 8h, the SAME roster this test seeds.
              // The roster never moved; the slice merely aged past the window.
              const agreeingSeconds = 8 * HOUR_SECONDS
              const command: SyncCommandInput = {
                idempotency_key: 'p3-stale-reference-revalidation-agree-key-1',
                kind: 'manual_entry',
                captured_at: daysAgo(1),
                reference_slice_id: slice.id,
                payload: {
                  contract_id: contract.contractId,
                  entry_date: entryDate,
                  // R11: the segment shape, for the same reason as the disagreeing case above —
                  // the totals arm is parked, not applied. This case's whole claim is that an
                  // AGREEING cached figure queues nothing, so `suggested_seconds` (the compared
                  // pair) is what must stay put while the payload's clocks change underneath it.
                  segments: [{ in_at: '08:00', out_at: '16:00' }],
                  accepted_suggestion: false,
                  suggested_seconds: { seconds: agreeingSeconds },
                  reason_code_id: reasonCodeId,
                  note: null,
                },
              }
              const requestBody: SyncOutboxInput = { device_client_id: device.id, commands: [command] }

              const agent: Agent = (await app.asStaff()).agent
              const response = await agent.post('/api/sync/outbox').send(requestBody)
              assertSanity(response, [404, 201])
              expect(
                response.status,
                `POST /api/sync/outbox (stale + agreement): got ${response.status}`,
              ).toBe(201)

              const body = response.body as SyncOutboxReplayResponse
              const [row] = body.rows
              expect(row, 'a batch of one command must answer with exactly one row').toBeDefined()
              if (!row) return
              expect(row.result).toBe('applied')
              expect(typeof row.record_id).toBe('string')
              const recordId = row.record_id
              if (typeof recordId !== 'string') return

              const record = await readAttendanceRecordStaleFields(recordId)
              expect(record, 'the receipt named a record that does not exist').toBeDefined()
              if (!record) return
              expect(
                record.stale_reference,
                'staleness is a property of the SLICE (still ' +
                  `${STALE_AGE_DAYS} days old), not of whether the capture turned out to agree`,
              ).toBe(true)
              expect(
                record.source_flag,
                'forced يدوي applies here exactly as in test B — agreement changes nothing ' +
                  'about the source flag',
              ).toBe('يدوي')

              // THE NEGATIVE CONTROL. Without this test, an implementation that queues a
              // stale_reference_disagreement item for EVERY stale capture — agreement or
              // not — would still pass test B, and every reader would believe re-validation
              // actually compares two numbers. It would not: it would be raising a review
              // item nobody can ever clear as anything but "no change needed", which is
              // worse than never raising one, because it teaches the human to stop reading
              // the queue.
              expect(
                await readStaleReferenceDisagreementItems(recordId),
                'ASSERTION 3, the negative half — the cached 8h agrees with the roster this ' +
                  'test seeded; a revalidator that queues everything is as useless as one ' +
                  'that queues nothing',
              ).toHaveLength(0)
            },
          )
        },
      )
    },
  )
})
