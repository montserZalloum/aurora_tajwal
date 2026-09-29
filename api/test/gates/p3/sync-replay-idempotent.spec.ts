import { SYNC_RESULTS } from '@tajwal/contracts'
import type {
  SyncCommandInput,
  SyncOutboxInput,
  SyncOutboxReplayResponse,
  SyncResult,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ensureSyncDeviceClientFixture, seedReferenceSliceFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:69` — «replaying a command twice applies once … every capture accounted for in
 * receipts — zero lost, zero silently overwritten».
 *
 * ## What this file is really guarding
 *
 * A supervisor's tablet holds a week of captures and comes back online. If the connection
 * drops mid-reply, or the app is killed and reopened, the SAME outbox is sent again — not
 * a copy of it, the same array, same keys, same bytes. CONVENTIONS §4:73: *"Every mutating
 * endpoint accepts `Idempotency-Key` … Offline replay (`POST /api/sync/outbox`) depends on
 * this."* `idempotency.interceptor.ts:20-22` says the same thing from the platform side, by
 * name: *"Phase 3's offline replay (`POST /api/sync/outbox`) rests on this entirely: a field
 * supervisor's phone re-sending a week of captures on a bad link must not double the
 * week."* This file is the one place that claim is actually exercised for the
 * sync surface, per command, and it asserts exactly THREE things (nothing else is this
 * file's job — see Boundary):
 *
 *   1. the second reply of an already-applied command WRITES NOTHING — a before/after
 *      image of the affected `attendance_record` row and its `sync_outbox_receipt` row,
 *      not merely a 200;
 *   2. the second reply RETURNS THE STORED response (the same `record_id`, `result:
 *      'duplicate'`), never a fresh write and never an error — a replay that 409s has been
 *      made to fail, not made idempotent;
 *   3. every command in a batch gets a receipt naming ITS OWN key — CONVENTIONS §4:76's
 *      named defect, *"a bulk endpoint that only says 'ok'"*, applied to a replay.
 *
 * ## The case that actually proves PER-COMMAND dedupe, not merely per-request dedupe
 *
 * The first two `it()`s below are necessary but, on their own, insufficient. A server that
 * hashed the WHOLE request (`{device_client_id, commands[]}`) and stored one response
 * keyed by that hash would pass both of them: a byte-for-byte resend of one command looks
 * identical to a byte-for-byte resend of a whole request, and a batch that is entirely
 * fresh never exercises the dedupe path at all. `idempotency.interceptor.ts:20-22` names
 * the platform mechanism this file must NOT be secretly leaning on — `sync_outbox_receipt`
 * keys on `idempotency_key`, one row PER COMMAND (`0305:171`), never per HTTP call. The
 * only request shape that can tell the two apart is a MIXED batch sent as ONE array: some
 * keys already applied, one key the server has never seen. The third `it()` below is that
 * case — it sends two commands, then resends those same two PLUS a third in a single
 * request, and asserts the reply names the first two `duplicate` (their ORIGINAL
 * `record_id`, unchanged) and the third `applied` (a NEW `record_id`), with
 * `attendance_record` holding exactly three rows for the contract afterward, never five. A
 * per-request hash can only ever answer "this whole array is fresh" or "this whole array
 * is a repeat" — it cannot produce that reply, which is what makes the assertion a real
 * discriminator rather than a second way of restating the first two tests.
 *
 * ## Why this is NOT the platform's generic `Idempotency-Key` header
 *
 * `idempotency.interceptor.ts:191-192`: *"The header is ACCEPTED, not mandated … a caller
 * that sends none gets ordinary, non-deduplicated behaviour."* That header is a PER-REQUEST
 * mechanism (one key per HTTP call, stored in the `idempotency_key` table `0008` created).
 * The outbox's own mechanism is PER-COMMAND and lives in its own table instead:
 * `sync_outbox_receipt.idempotency_key` is the PRIMARY KEY (`0305:171`), one row per key,
 * addressed by an array element the tablet chose, not by a transport header the client may
 * or may not set. Neither request below sends `Idempotency-Key` — doing so would exercise a
 * DIFFERENT, already-proven mechanism (`api/test/gates/p0/idempotency.spec.ts`) and would
 * not be this file's subject.
 *
 * ## R-24 / PD-159 — the shape comes from the schema, never from spec §4's prose
 *
 * `spec.md:455`'s prose reads `POST /sync/outbox … → [{idempotency_key, result, …}]` — a
 * bare array. **That is stale.** The Zod-adjacent type is an OBJECT:
 * `SyncOutboxReplayResponse` (`packages/contracts/src/attendance/sync.ts:622-641` —
 * PD-159/R-24 cite `:623-642`; T03a's own doc-comment addition above the type pushed it
 * down by one line since the ruling was written, and this is reported here rather than
 * silently reused) carrying `{ device_client_id, rows, total_row_count, totals, synced_at,
 * trace_id }`. Every path starts `/api` (`bootstrap.ts:26`).
 *
 * ## HELPERS (P3-T03a, `api/test/fixtures/p3/sync.ts`) — no fixture is written here
 *
 * `ensureSyncDeviceClientFixture` (`sync.ts:305-398`) — the tablet a receipt and a slice
 * are addressed to; deliberately NOT `ensureDeviceFixture` (`sync_device_client` is a
 * different table from the biometric `device`, `0305:99-104`). `seedReferenceSliceFixture`
 * (`sync.ts:486-618`) — what the tablet was given and when; its own doc comment says this
 * file (named by its own filename) is one of the two callers that need TWO distinct
 * tablets, though the case below needs only one — the two-tablet case belongs to
 * `offline-week.spec.ts`. Neither `withAttendanceSettings` nor `setAttendanceSettings`
 * binds this file: PD-148's own mandatory-caller list (`DECISIONS.md:346` — `inv-21`,
 * `gate-from-date`, `per-department-policy`, `authorisation-document-required`,
 * `stale-reference-revalidation`, `offline-week`, `sync-conflict-never-lww`) does not name
 * it, and correctly so — nothing below reads `ot_authorization_gate_from` or
 * `sync_staleness_window_days`.
 *
 * ## Where the red comes from
 *
 * `api/src/surfaces/sync/sync.module.ts:24` registers `SyncModule` with `controllers: []`
 * (`app.module.ts:121`) — *"An empty module registers NO controller and therefore no
 * route, so every phase-3 path still answers 404 in the real error envelope"*
 * (`sync.module.ts:13-16`). So `POST /api/sync/outbox` 404s today, for every reply below,
 * across all three `it()`s. Every assertion is written against the FUTURE 200/201 and the
 * real receipts P3-T13 will answer with — never against today's 404 — so each `it()` fails
 * today on the FIRST hard status assertion it reaches and turns green the day the
 * controller lands, with no edit.
 *
 * ## The HTTP status this file commits to, and why (not a golden number — CONVENTIONS §5
 * governs numbers taken FROM something; this is a REST-shape choice, sourced)
 *
 * Nothing in `spec.md` §4 or `sync.ts` names a status for this route. The nearest LANDED
 * precedent in this exact codebase is `rostering/cycle.controller.ts:66-84`: *"`201` when
 * the call created or changed something, `200` when it found the plan already there"*
 * (`generate-idempotent.spec.ts:198`: *"`201 Created` is a claim that something was
 * created … this call created nothing"*). A fresh apply creates an `attendance_record`, so
 * this file asserts `201`; a pure duplicate reply creates nothing, so it asserts `200`. If
 * P3-T13 answers differently, that is a real, informative failure for a human to look at —
 * not a fixture error and not evidence this file guessed wrong about behaviour, only about
 * an unstated convention.
 *
 * ## Golden numbers
 *
 * None taken from the corpus — this file's numbers are TEST INPUTS the file itself chose,
 * the same distinction `manual-from-to.spec.ts`'s own header draws for its picks. The one
 * duration (18:00 → 06:00) is computed from the two composed instants, never retyped, the
 * same idiom `resolution-entry-date.spec.ts:206-210` and `manual-from-to.spec.ts:186-190`
 * already use.
 *
 * ## Boundary — what this file does not re-prove
 *
 * `sync-conflict-never-lww.spec.ts` (this wave) owns the version check and the conflict
 * path (`payload.expected_version`, PD-156/R-43's seven-column "central edit" list) — no
 * command below carries `expected_version` or targets an EXISTING record, because a
 * `manual_entry` CREATE has no version to conflict over; that is what keeps this file's
 * subject (applies-once) uncoupled from that file's (conflict detection).
 * `stale-reference-revalidation.spec.ts` owns `stale_reference` / re-validation against a
 * stale slice — the slice below is freshly generated and this file never asserts a
 * particular `stale_reference` value, only that it does not CHANGE between the two
 * replies. `offline-week.spec.ts` owns the seven-day end-to-end script and the two-tablet
 * case. `manual-from-to.spec.ts` owns the synthesised `punch_pair`'s own shape (PD-108) —
 * this file reads `punch_pair_id` only to confirm the SAME id survives the duplicate
 * reply, never its fields. `queue-sla-per-kind.spec.ts` is not touched — nothing here
 * creates a `sync_conflict` queue item.
 *
 * ## Every line reference above, verified against this tree on 2026-09-05
 *
 * All current except the one PD-159/R-24 drift reported above (`sync.ts:623-642` →
 * `:622-641`).
 */

/** `import-biotime-idempotent.spec.ts:162-168`'s own helper, replicated per-file (R-21:
 *  every gate file stays standalone). `allowed` names every status this request can
 *  legitimately answer with, TODAY (404) or once P3-T13 lands. 403 and 500 are excluded
 *  unconditionally: `asStaff()` already grants the full `PERMISSIONS` list — all thirteen
 *  attendance codes (PD-164) — so a permission failure cannot masquerade as either
 *  outcome, and an EMPTY `controllers: []` module (B.4's governing principle) cannot 500. */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(
    403,
  )
  expect(
    response.status,
    "a controller that exists but throws is not this file's subject (B.4)",
  ).not.toBe(500)
}

/** Computed from the two instants THIS FILE chose — never retyped (CONVENTIONS §5). Same
 *  idiom as `resolution-entry-date.spec.ts:206-210` and `manual-from-to.spec.ts:186-190`. */
function expectedDurationSeconds(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

/** `manual-from-to.spec.ts`'s own `seedCoveredContract`, replicated (R-21/PD-147: no
 *  shared support file). This file is NOT on PD-137's eight-file mandatory-caller list
 *  (`DECISIONS.md:325`) and nothing below ever asserts `payable_seconds` — but the
 *  MECHANISM PD-137 documents is not scoped to those eight files: `0301:289-297`'s
 *  statement trigger sets `out_of_roster = true` on ANY record a roster does not cover,
 *  and `PayableOutOfRosterGate` (`record.ts:633-652` — PD-137/`DECISIONS.md:325` cites
 *  `:547-566`; that has moved, and the current location is used here) would withhold it.
 *  Roster cover is seeded here defensively, only so that gate cannot turn this file's red
 *  into a FIXTURE error; it is not claimed as a PD-137 obligation. */
async function seedCoveredContract(
  period: string,
  hours: 8 | 12,
): Promise<{ contractId: string; departmentId: string; siteId: string }> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      'sync-replay-idempotent fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours })
  return { contractId: contract.id, departmentId: contract.departmentId, siteId: contract.siteId }
}

type AttendanceRecordSnapshot = Record<string, unknown>

/** A READ-BACK, not a fixture write (R-6, `attendance-records.ts`'s own doc block). The
 *  outbox response never carries the record's own fields (`SyncOutboxResult` has only
 *  `record_id` — `sync.ts:595-612`), so the before/after image can only come from here. */
async function readAttendanceRecord(recordId: string): Promise<AttendanceRecordSnapshot | undefined> {
  const { rows } = await ownerPool().query<AttendanceRecordSnapshot>(
    'SELECT * FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return rows[0]
}

async function readOutboxReceipt(idempotencyKey: string): Promise<AttendanceRecordSnapshot | undefined> {
  const { rows } = await ownerPool().query<AttendanceRecordSnapshot>(
    'SELECT * FROM sync_outbox_receipt WHERE idempotency_key = $1',
    [idempotencyKey],
  )
  return rows[0]
}

describe('sync-replay-idempotent.spec.ts — gate.md:69; CONVENTIONS §4:73,76; PD-159/R-24', () => {
  let reasonCodeId: string

  beforeEach(async () => {
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'SYNCREPLAY' })
  })

  describe(
    'POST /api/sync/outbox — replaying ONE command applies it once ' +
      "(RED until P3-T13 registers SyncModule's controller)",
    () => {
      let app: TestApp

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      it(
        "a tablet resending its outbox after a dropped connection gets back the SAME record — " +
          'not a fresh one, not an error — and the row is byte-for-byte unchanged',
        async () => {
          const contract = await seedCoveredContract(JULY, 12)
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
          })

          // A twelve-hour shift crossing midnight — "a man's day", the phrase gate.md:69's
          // own header uses, and the roster cover above is seeded at 12h precisely so this
          // is not `out_of_roster` (PD-137).
          const entryDate = dateOf(JULY, 12)
          const outDate = dateOf(JULY, 13)
          const inAt = ammanInstant(entryDate, '18:00')
          const outAt = ammanInstant(outDate, '06:00')
          const expectedSeconds = expectedDurationSeconds(inAt, outAt)

          const command: SyncCommandInput = {
            idempotency_key: 'p3-sync-replay-idempotent-single-manual-entry-key-1',
            kind: 'manual_entry',
            captured_at: ammanInstant(outDate, '07:00'),
            reference_slice_id: slice.id,
            payload: {
              contract_id: contract.contractId,
              entry_date: entryDate,
              in_at: '18:00',
              out_at: '06:00',
              accepted_suggestion: false,
              suggested_seconds: null,
              reason_code_id: reasonCodeId,
              note: null,
            },
          }
          const requestBody: SyncOutboxInput = { device_client_id: device.id, commands: [command] }

          const agent: Agent = (await app.asStaff()).agent

          // ---- FIRST REPLY: a fresh capture, genuinely new. ----
          const firstResponse = await agent.post('/api/sync/outbox').send(requestBody)
          assertSanity(firstResponse, [404, 201])
          expect(
            firstResponse.status,
            `POST /api/sync/outbox (first reply, fresh apply): got ${firstResponse.status}`,
          ).toBe(201)

          const firstBodyRaw: unknown = firstResponse.body
          expect(
            Array.isArray(firstBodyRaw),
            'PD-159/R-24: the response is a SyncOutboxReplayResponse OBJECT, not the bare ' +
              'array spec.md §4\'s prose still shows',
          ).toBe(false)
          const firstBody = firstResponse.body as SyncOutboxReplayResponse
          expect(
            Object.keys(firstBody).toSorted(),
            'sync.ts:622-641 — exactly these six fields, nothing more',
          ).toEqual(['device_client_id', 'rows', 'synced_at', 'total_row_count', 'totals', 'trace_id'])
          expect(firstBody.device_client_id).toBe(device.id)
          expect(
            firstBody.rows,
            'CONVENTIONS §4:76 — a bulk endpoint that answers with one aggregate "ok" is the ' +
              'defect this counts against; one command sent, one receipt back',
          ).toHaveLength(1)
          expect(firstBody.total_row_count).toBe(1)
          expect(typeof firstBody.trace_id, 'CONVENTIONS §4:74 — every money-producing response carries one').toBe(
            'string',
          )
          expect(firstBody.trace_id).toBeTruthy()

          const [firstRow] = firstBody.rows
          expect(firstRow, 'a batch of one command must answer with exactly one row').toBeDefined()
          if (!firstRow) return
          expect(firstRow.idempotency_key).toBe(command.idempotency_key)
          expect(firstRow.result).toBe('applied')
          expect(
            typeof firstRow.record_id,
            'an applied manual_entry names the attendance_record it wrote (sync.ts:598-600)',
          ).toBe('string')
          const expectedFirstTotals: Record<SyncResult, number> = {
            applied: 1,
            duplicate: 0,
            conflict_queued: 0,
            rejected: 0,
          }
          expect(firstBody.totals).toEqual(expectedFirstTotals)

          const recordId = firstRow.record_id
          if (typeof recordId !== 'string') return

          // The BEFORE image — read back, never taken from the HTTP response, which does
          // not carry the record's own fields.
          const before = await readAttendanceRecord(recordId)
          expect(before, 'the receipt named a record that does not exist').toBeDefined()
          if (!before) return
          expect(
            before['device_seconds'],
            'record.ts:119 — exact device seconds of the one pair this write made; never rounded',
          ).toBe(expectedSeconds)
          expect(before['version'], '0301:91 — INSERT starts at 1; nothing has touched this row yet').toBe(
            1,
          )
          expect(typeof before['punch_pair_id'], 'PD-108: from-to synthesises a real punch_pair').toBe(
            'string',
          )

          const receiptBefore = await readOutboxReceipt(command.idempotency_key)
          expect(receiptBefore, '0305:170-207 — one row per idempotency key').toBeDefined()
          if (!receiptBefore) return
          expect(receiptBefore['attendance_record_id']).toBe(recordId)
          expect(
            receiptBefore['applied_at'],
            'sync_outbox_receipt_applied_has_time, 0305:190-191',
          ).not.toBeNull()

          // ---- SECOND REPLY: the SAME device, the SAME command, byte for byte — a tablet
          // resending after a dropped connection, never a fresh capture. ----
          const secondResponse = await agent.post('/api/sync/outbox').send(requestBody)
          assertSanity(secondResponse, [404, 200])
          expect(
            secondResponse.status,
            'a replay that 409s has not been made idempotent, it has been made to fail — ' +
              `got ${secondResponse.status}`,
          ).toBe(200)

          const secondBody = secondResponse.body as SyncOutboxReplayResponse
          expect(secondBody.rows).toHaveLength(1)
          const [secondRow] = secondBody.rows
          expect(secondRow, 'a batch of one command must answer with exactly one row').toBeDefined()
          if (!secondRow) return
          expect(secondRow.idempotency_key).toBe(command.idempotency_key)
          expect(
            secondRow.result,
            'sync.ts:589-593 — duplicate means a first receipt already exists and this ' +
              'attempt wrote nothing',
          ).toBe('duplicate')
          expect(
            secondRow.record_id,
            'PROPERTY 2 — the STORED response names the SAME record, not a fresh one',
          ).toBe(recordId)
          // PROPERTY 2, WHOLE-OBJECT: the stored reply is `firstRow` with only `result`
          // flipped — nothing else may move. The three narrower checks above would not
          // catch a replay that grew a spurious `conflict_item_id` or `rejection_reason`
          // the first reply never set; this one would.
          expect(secondRow).toEqual({ ...firstRow, result: 'duplicate' })
          const expectedSecondTotals: Record<SyncResult, number> = {
            applied: 0,
            duplicate: 1,
            conflict_queued: 0,
            rejected: 0,
          }
          expect(secondBody.totals).toEqual(expectedSecondTotals)

          // ---- PROPERTY 1 — the second reply writes NOTHING. The whole row, not one column. ----
          const after = await readAttendanceRecord(recordId)
          expect(
            after,
            "a tablet replaying its outbox twice must not double-count a man's day — the " +
              'row must still be here at all',
          ).toEqual(before)

          const { rows: countRows } = await ownerPool().query<{ n: string }>(
            'SELECT count(*)::text AS n FROM attendance_record ' +
              'WHERE employment_contract_id = $1 AND entry_date = $2::date',
            [contract.contractId, entryDate],
          )
          expect(
            countRows[0]?.n,
            'one record, never two, for one (contract, day) — the double-count this file exists to refuse',
          ).toBe('1')

          const receiptAfter = await readOutboxReceipt(command.idempotency_key)
          expect(
            receiptAfter,
            'sync_outbox_receipt.idempotency_key is the PRIMARY KEY (0305:171) — a second row ' +
              'for one key is refused at the schema level; this reads that back rather than ' +
              'trusting the constraint alone',
          ).toEqual(receiptBefore)
        },
      )
    },
  )

  describe(
    'POST /api/sync/outbox — a batch answers with one receipt PER COMMAND ' +
      "(RED until P3-T13 registers SyncModule's controller)",
    () => {
      let app: TestApp

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      it(
        'three fresh captures in one batch come back as three named receipts and three ' +
          'distinct records — never one merged write and never one aggregate "ok"',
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
          })

          const entryDates = [dateOf(JULY, 5), dateOf(JULY, 6), dateOf(JULY, 7)]
          const commands: SyncCommandInput[] = entryDates.map(
            (entryDate, index): SyncCommandInput => ({
              idempotency_key: `p3-sync-replay-idempotent-batch-key-${index + 1}`,
              kind: 'manual_entry',
              captured_at: ammanInstant(entryDate, '17:00'),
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
            }),
          )
          const requestBody: SyncOutboxInput = { device_client_id: device.id, commands }

          const agent: Agent = (await app.asStaff()).agent
          const response = await agent.post('/api/sync/outbox').send(requestBody)
          assertSanity(response, [404, 201])
          expect(
            response.status,
            `POST /api/sync/outbox (batch of three, all fresh): got ${response.status}`,
          ).toBe(201)

          const responseBody = response.body as SyncOutboxReplayResponse
          expect(
            responseBody.rows,
            'CONVENTIONS §4:76 — a batch that returns one aggregate "ok" is the named defect; ' +
              'three commands sent, three receipts back',
          ).toHaveLength(3)
          expect(
            responseBody.rows.map((row) => row.idempotency_key),
            'PROPERTY 3 — every command gets a receipt naming ITS OWN key, in the order sent ' +
              '(sync.ts:537-541: "COMMANDS APPLY IN ORDER, and the order is the array\'s")',
          ).toEqual(commands.map((c) => c.idempotency_key))

          for (const [index, row] of responseBody.rows.entries()) {
            const key = commands[index]?.idempotency_key
            expect(row.result, `${String(key)} did not apply`).toBe('applied')
            expect(typeof row.record_id, `${String(key)} named no record`).toBe('string')
          }

          const recordIds = responseBody.rows.map((row) => row.record_id)
          expect(
            new Set(recordIds).size,
            'three captures write three distinct records — never merged into one',
          ).toBe(3)
          expect(responseBody.total_row_count, 'INV-9 — the count is over the whole batch sent').toBe(3)

          const expectedTotals: Record<SyncResult, number> = Object.fromEntries(
            SYNC_RESULTS.map((result) => [result, result === 'applied' ? 3 : 0]),
          ) as Record<SyncResult, number>
          expect(
            responseBody.totals,
            'a fifth result added to enums.ts would be a compile error here (sync.ts:627-632); ' +
              'this checks every one of the four keys is present, not only the non-zero one',
          ).toEqual(expectedTotals)

          const { rows: receiptCountRows } = await ownerPool().query<{ n: string }>(
            'SELECT count(*)::text AS n FROM sync_outbox_receipt WHERE idempotency_key = ANY($1::text[])',
            [commands.map((c) => c.idempotency_key)],
          )
          expect(
            receiptCountRows[0]?.n,
            'three commands, three stored receipts — never one row for a batch',
          ).toBe('3')
        },
      )
    },
  )

  describe(
    'POST /api/sync/outbox — a batch resent with one NEW command mixed into two ' +
      "ALREADY-APPLIED ones applies only the new one, per key, inside the same request " +
      "(RED until P3-T13 registers SyncModule's controller)",
    () => {
      let app: TestApp

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      it(
        'THE DISCRIMINATOR: a store keyed on the whole request cannot pass this — only one ' +
          'keyed per command can. Two already-applied keys and one fresh key, resent ' +
          'TOGETHER in one array, must come back as two duplicates naming their ORIGINAL ' +
          'records and one fresh apply naming a NEW record, never one aggregate outcome',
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
          })

          // Three distinct dates so three distinct manual_entry commands cannot collide on
          // (contract, entry_date) — the same 8h day-shift shape test 2 already uses.
          const entryDateA = dateOf(JULY, 20)
          const entryDateB = dateOf(JULY, 21)
          const entryDateC = dateOf(JULY, 22)

          const commandA: SyncCommandInput = {
            idempotency_key: 'p3-sync-replay-idempotent-partial-key-1',
            kind: 'manual_entry',
            captured_at: ammanInstant(entryDateA, '17:00'),
            reference_slice_id: slice.id,
            payload: {
              contract_id: contract.contractId,
              entry_date: entryDateA,
              in_at: '08:00',
              out_at: '16:00',
              accepted_suggestion: false,
              suggested_seconds: null,
              reason_code_id: reasonCodeId,
              note: null,
            },
          }
          const commandB: SyncCommandInput = {
            idempotency_key: 'p3-sync-replay-idempotent-partial-key-2',
            kind: 'manual_entry',
            captured_at: ammanInstant(entryDateB, '17:00'),
            reference_slice_id: slice.id,
            payload: {
              contract_id: contract.contractId,
              entry_date: entryDateB,
              in_at: '08:00',
              out_at: '16:00',
              accepted_suggestion: false,
              suggested_seconds: null,
              reason_code_id: reasonCodeId,
              note: null,
            },
          }
          const commandC: SyncCommandInput = {
            idempotency_key: 'p3-sync-replay-idempotent-partial-key-3',
            kind: 'manual_entry',
            captured_at: ammanInstant(entryDateC, '17:00'),
            reference_slice_id: slice.id,
            payload: {
              contract_id: contract.contractId,
              entry_date: entryDateC,
              in_at: '08:00',
              out_at: '16:00',
              accepted_suggestion: false,
              suggested_seconds: null,
              reason_code_id: reasonCodeId,
              note: null,
            },
          }

          const agent: Agent = (await app.asStaff()).agent

          // ---- SETUP SEND: two of the three commands land — the tablet's connection drops
          // before it gets an acknowledgement for the third. This is not itself the
          // property under test (test 2 already covers "a fresh batch gets N receipts");
          // it only exists to put A and B into a state the second send can be resent against.
          const setupRequestBody: SyncOutboxInput = {
            device_client_id: device.id,
            commands: [commandA, commandB],
          }
          const setupResponse = await agent.post('/api/sync/outbox').send(setupRequestBody)
          assertSanity(setupResponse, [404, 201])
          expect(
            setupResponse.status,
            `POST /api/sync/outbox (setup send, A+B fresh): got ${setupResponse.status}`,
          ).toBe(201)
          const setupBody = setupResponse.body as SyncOutboxReplayResponse
          expect(setupBody.rows, 'the setup send carries exactly the two commands sent').toHaveLength(2)
          const [setupRowA, setupRowB] = setupBody.rows
          expect(setupRowA, 'row 0 (command A) must exist').toBeDefined()
          expect(setupRowB, 'row 1 (command B) must exist').toBeDefined()
          if (!setupRowA || !setupRowB) return
          expect(typeof setupRowA.record_id, 'command A applied and must name a record').toBe('string')
          expect(typeof setupRowB.record_id, 'command B applied and must name a record').toBe('string')
          const recordIdA = setupRowA.record_id
          const recordIdB = setupRowB.record_id
          if (typeof recordIdA !== 'string' || typeof recordIdB !== 'string') return

          // ---- THE CASE UNDER TEST: the SAME two commands the tablet already sent, PLUS
          // the third it never got an acknowledgement for — all three resent TOGETHER, in
          // one array. This is the exact shape of a half-acknowledged batch retried whole,
          // and it is the only shape that can tell a per-COMMAND store apart from a
          // per-REQUEST one: this exact three-element array has never been sent before, so
          // a request-level hash has nothing stored for it and would treat all three as new.
          const mixedRequestBody: SyncOutboxInput = {
            device_client_id: device.id,
            commands: [commandA, commandB, commandC],
          }
          const mixedResponse = await agent.post('/api/sync/outbox').send(mixedRequestBody)
          assertSanity(mixedResponse, [404, 201])
          expect(
            mixedResponse.status,
            "command C is genuinely new and creates a row, so by this file's own " +
              '201-when-created / 200-when-not convention this reply is 201, exactly as the ' +
              `all-fresh case above — got ${mixedResponse.status}`,
          ).toBe(201)

          const mixedBody = mixedResponse.body as SyncOutboxReplayResponse
          expect(
            mixedBody.rows,
            'three commands sent, three receipts back — PROPERTY 3 (a partial replay stays ' +
              'legible) holds even when the same array also carries fresh work',
          ).toHaveLength(3)
          const [rowA, rowB, rowC] = mixedBody.rows
          expect(rowA, 'row 0 (command A) must exist').toBeDefined()
          expect(rowB, 'row 1 (command B) must exist').toBeDefined()
          expect(rowC, 'row 2 (command C) must exist').toBeDefined()
          if (!rowA || !rowB || !rowC) return

          // THE DISCRIMINATOR ITSELF. A per-request store has never seen this three-element
          // array and would answer as if all three were fresh (three `applied`, three NEW
          // record ids) — the exact mistake this test exists to catch.
          expect(rowA.idempotency_key).toBe(commandA.idempotency_key)
          expect(
            rowA.result,
            'command A was already applied by the setup send; a per-command store ' +
              'recognises its key regardless of what else rides along in this second array',
          ).toBe('duplicate')
          expect(rowA.record_id, 'the STORED record, not a fresh one made for this array').toBe(
            recordIdA,
          )

          expect(rowB.idempotency_key).toBe(commandB.idempotency_key)
          expect(rowB.result, 'the same discriminator, on the second already-applied key').toBe(
            'duplicate',
          )
          expect(rowB.record_id).toBe(recordIdB)

          expect(rowC.idempotency_key).toBe(commandC.idempotency_key)
          expect(rowC.result, 'command C has never been sent before this request — it applies').toBe(
            'applied',
          )
          expect(typeof rowC.record_id, 'a fresh apply names a fresh record').toBe('string')
          const recordIdC = rowC.record_id
          expect(recordIdC, "a NEW record — never A's").not.toBe(recordIdA)
          expect(recordIdC, "a NEW record — never B's").not.toBe(recordIdB)

          const expectedMixedTotals: Record<SyncResult, number> = {
            applied: 1,
            duplicate: 2,
            conflict_queued: 0,
            rejected: 0,
          }
          expect(
            mixedBody.totals,
            'one fresh, two duplicates — a per-request store could only ever answer ' +
              '{applied:3,...} (never seen this array) or {duplicate:3,...} (seen it before ' +
              'byte-for-byte) here, never this split',
          ).toEqual(expectedMixedTotals)

          // THE DB-SIDE HALF OF THE SAME DISCRIMINATOR: three rows for the contract, never
          // five. A per-request store that treated the mixed send as entirely fresh would
          // INSERT three MORE attendance_record rows on top of the two the setup send made.
          const { rows: countRows } = await ownerPool().query<{ n: string }>(
            'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1',
            [contract.contractId],
          )
          expect(
            countRows[0]?.n,
            'two from the setup send plus one genuinely new from the mixed send — never five',
          ).toBe('3')

          const { rows: receiptCountRows } = await ownerPool().query<{ n: string }>(
            'SELECT count(*)::text AS n FROM sync_outbox_receipt WHERE idempotency_key = ANY($1::text[])',
            [[commandA.idempotency_key, commandB.idempotency_key, commandC.idempotency_key]],
          )
          expect(
            receiptCountRows[0]?.n,
            "three keys, three stored receipts — the mixed send's duplicate replies for A " +
              'and B wrote no new row (0305:171\'s PRIMARY KEY, read back rather than trusted alone)',
          ).toBe('3')
        },
      )
    },
  )

  it('refuses a new command from a retired tablet while reconciling its existing receipt', async () => {
    const app = await createTestApp()
    try {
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
      })
      const entryDate = dateOf(JULY, 24)
      const command: SyncCommandInput = {
        idempotency_key: 'p3-sync-retired-existing',
        kind: 'manual_entry',
        captured_at: ammanInstant(entryDate, '17:00'),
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
      const agent = (await app.asStaff()).agent
      const first = await agent.post('/api/sync/outbox').send({ device_client_id: device.id, commands: [command] })
      expect(first.status, first.text).toBe(201)
      const recordId = (first.body as SyncOutboxReplayResponse).rows[0]?.record_id
      expect(recordId).toBeTruthy()
      const before = await readAttendanceRecord(recordId!)

      await ownerPool().query('UPDATE sync_device_client SET retired_at = now() WHERE id = $1', [device.id])
      const fresh = { ...command, idempotency_key: 'p3-sync-retired-new' }
      const replay = await agent.post('/api/sync/outbox').send({ device_client_id: device.id, commands: [command, fresh] })
      expect(replay.status, replay.text).toBe(201)
      const rows = (replay.body as SyncOutboxReplayResponse).rows
      expect(rows[0]?.result).toBe('duplicate')
      expect(rows[0]?.record_id).toBe(recordId)
      expect(rows[1]?.result).toBe('rejected')
      expect(rows[1]?.rejection_reason).toContain('DeviceRetired')
      expect((await readOutboxReceipt(fresh.idempotency_key))?.['result']).toBe('rejected')
      expect(await readAttendanceRecord(recordId!)).toEqual(before)
      const { rows: countRows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1',
        [contract.contractId],
      )
      expect(countRows[0]?.n).toBe('1')
    } finally {
      await app.close()
    }
  })
})
