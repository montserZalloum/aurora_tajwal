import type { SyncCommandInput, SyncOutboxInput, SyncOutboxReplayResponse, SyncResult } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedAttendanceRecordFixture,
  seedReferenceSliceFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:69` — «a central edit after the slice → the command is queued as `sync_conflict`,
 * not applied». Last-writer-wins is how offline systems lose data quietly, and §2.15 forbids
 * it BY NAME on money-bearing hours (`spec.md:401`).
 *
 * ## What this file is really guarding, and the trap that makes it worth a whole file (PD-156, R-43)
 *
 * `attendance_record_touch()` (`0301:308-336`) bumps `version` on an UPDATE to EXACTLY SEVEN
 * columns — `device_seconds, entry_date, employment_contract_id, manual_in_at, manual_out_at,
 * source_flag, status` (the `IF` at `0301:320-326`) — and `0301:315` says so in words:
 * *"`payable_seconds` is deliberately NOT in this list."* Twenty-six of the table's
 * thirty-three columns do not bump it, and two of those twenty-six are the columns an author
 * reaches for FIRST:
 *
 *   · **`payable_seconds`, because it is the money.** The one online payload that carries
 *     `expected_version` — `adjustRecordSchema` — writes `attendance_adjustment` (a DIFFERENT
 *     table) and lets the payable layer move `payable_seconds` afterwards, which is the
 *     column `0301:315` excludes BY NAME. A fixture whose "central edit" is a correction to
 *     `payable_seconds` never bumps `version`, `expected_version` still matches, the conflict
 *     never fires, and the test is GREEN while proving nothing — a false green no reviewer
 *     can see in the diff, because the assertions read correctly.
 *   · **`out_of_roster_accepted_by` / `_at`.** A supervisor ACCEPTING an out-of-roster record
 *     is the identical false green on a second path — see the second `it()` below.
 *
 * So this file's fixture MUST make its central edit one of the seven, BY NAME, and — R-43's
 * own instruction — it must assert the version actually moved BEFORE it asserts the conflict,
 * or the case is untestable from its own output. `PUT /attendance/{id}` does not exist yet
 * (P3-T11's), and even once it lands its OWN write is the `payable_seconds` trap above, not a
 * central edit by this migration's own rule — so there is no service, today or once P3-T11
 * ships, that this file could call to construct its precondition. The first `it()` below
 * constructs it with a raw `UPDATE` instead, standing in for a real central action (an HR
 * correction, a supervisor's own sign-off) that has no service to drive it. This is not a
 * fixture write: no helper in `api/test/fixtures/p3/*` owns an UPDATE on `attendance_record`
 * at all (`seedAttendanceRecordFixture`, §A.2.10, is INSERT-only, `ON CONFLICT DO NOTHING`),
 * so there is nothing here to route around.
 *
 * **PD-109 (`DECISIONS.md:265`) describes a guard the migration does not have, and a fixture
 * trusting it would be wrong in a way this file's central edit does not depend on either way.**
 * PD-109 says the trigger is `AFTER UPDATE OF (employment_contract_id, entry_date)`; `0301`
 * explains why that could not ship (`0301:227-233`: Postgres refuses a column list on a
 * trigger carrying a transition table) and creates two BARE triggers instead, guarded by a
 * transaction-local flag (`0301:289-297`). So **every** UPDATE statement re-fires the roster
 * walk, not only one touching `employment_contract_id`/`entry_date` — harmless here (nothing
 * below asserts `out_of_roster`), but named because a fixture built on PD-109's description
 * would believe a `status`-only UPDATE cannot re-enter it, and it can.
 *
 * ## Where the seven-column pin comes from, and why it is GREEN today
 *
 * `attendance_record_touch()` already ships in `0301` — it is not this phase's red surface.
 * The first `describe` below pins it directly, with no HTTP and no fixture write, because
 * asserting which columns bump it is the only way to make the second `describe`'s "the
 * version actually moved" line checkable rather than asserted on faith. GREEN today, and
 * expected to stay green — a regression here would silently break every other sync spec's
 * conflict detection too.
 *
 * ## R-24 / PD-159 — shapes come from the Zod schema, never from spec §4's prose; `/api` always
 *
 * `POST /sync/outbox`'s `adjustment` command is `{idempotency_key, kind: 'adjustment',
 * captured_at, reference_slice_id, attendance_record_id, payload}` where `payload` is
 * `adjustRecordSchema` UNCHANGED (`sync.ts:481-509`) — `expected_version` lives inside
 * `payload`, not as a second envelope field, so there is exactly one place to relax it
 * (`sync.ts:496-501`). The reply is a `SyncOutboxReplayResponse` OBJECT
 * (`sync.ts:622-641` — PD-159/R-24 cite `:623-642`, which has moved by one line since T03a's
 * own doc-comment edits to this file; reported here as `sync-replay-idempotent.spec.ts`
 * already reported it once), never spec §4's bare array. Every path starts `/api`
 * (`bootstrap.ts:26`).
 *
 * ## HELPERS (P3-T03a) — no fixture is written here
 *
 * `seedContractFixture` (p1), `seedRosterCoverFixture` (p2, mandatory — PD-137: without
 * cover the record lands `out_of_roster = true` and its `payable_seconds` is withheld to 0,
 * which would make "the record is unchanged after the conflict" compare 0 to 0 for the wrong
 * reason), `seedAttendanceRecordFixture` (p3/attendance-records.ts, §A.2.10),
 * `ensureSyncDeviceClientFixture` / `seedReferenceSliceFixture` (p3/sync.ts, §A.2.17–§A.2.18),
 * `seedReasonCode` (p0) for the one reason code `adjustRecordSchema.reason_code_id` requires,
 * `ammanInstant` (corpus) for every instant this file composes.
 *
 * ## PD-148 — `withAttendanceSettings`, and why only ONE of the three `it()`s below needs it
 *
 * PD-148 (`DECISIONS.md:346`) names this file on `withAttendanceSettings`'s mandatory-caller
 * list: `legal_entity` survives truncation (`setup.ts:52`) and a landed
 * `seed-idempotent.spec.ts` run in the same vitest process leaves `ot_authorization_gate_from`
 * and `sync_staleness_window_days` at whatever `seedAll()` last wrote. Neither setting is read
 * by the seven-column pin below — no overtime authorisation, no staleness comparison, no HTTP
 * call — so those two `it()`s do not wrap it; wrapping them would assert a compliance this
 * file cannot demonstrate. The HTTP scenario DOES wrap itself, pinning
 * `syncStalenessWindowDays` to the documented default (7) so a leaked tiny window from an
 * earlier file cannot make this file's freshly-generated slice read as stale and route through
 * a different code path than the one this file is about; `otAuthorizationGateFrom` is pinned
 * `null` because nothing here creates an overtime authorisation.
 *
 * ## The HTTP status this file commits to (a REST-shape choice, sourced, not a golden number)
 *
 * `sync-replay-idempotent.spec.ts` (this wave) establishes the convention from the nearest
 * LANDED precedent, `rostering/cycle.controller.ts:66-84`: *"`201` when the call created or
 * changed something, `200` when it found the plan already there."* The FIRST reply to a
 * genuinely new idempotency key that raises a conflict creates a NEW `sync_outbox_receipt` row
 * AND a NEW `review_queue_item` — it has created something, exactly as a fresh `applied` reply
 * has — so this file asserts `201` there and `200` on the resend that follows (which creates
 * nothing: the STORED response is echoed). If P3-T13 answers differently, that is a real,
 * informative failure about an unstated convention, not a fixture error.
 *
 * ## Golden numbers
 *
 * None taken from the corpus (CONVENTIONS §5 governs numbers taken FROM something external;
 * there is no corpus dependency here). `28,800` / `27,000` seconds are TEST INPUTS this file
 * chose, deliberately different from each other so "the record is unchanged" is a comparison
 * and not a coincidence. The version SEQUENCE (`1, 2, 3, …`) is arithmetic on a counter this
 * file's own UPDATEs drive, not a number read off anything.
 *
 * ## Boundary — what this file does not re-prove
 *
 * `sync-replay-idempotent.spec.ts` owns applies-once and per-command dedupe generally — its
 * own header states the reverse boundary: no command there carries `expected_version` or
 * targets an existing record, leaving the version check and the conflict path entirely to
 * this file. `stale-reference-revalidation.spec.ts` owns `stale_reference` / re-validation
 * against an aged slice — nothing below is aged (the slice covers `JULY` and is generated
 * moments before the central edit) and nothing here asserts a `stale_reference` value.
 * `offline-week.spec.ts` owns the seven-day script and the two-tablet case. RESOLVING a
 * `sync_conflict` (`server_version_kept` / `offline_version_applied`, PD-116) is asserted by
 * NO SPEC IN THIS REPOSITORY — this line named `queue-actions.spec.ts` as its owner until
 * sub-wave B's preparation pass checked, and that file resolves only an `unpaired_punch`.
 * What the act DOES is ruled by PD-184, not by a test: it is a ticket-only decision, and the
 * device resends under a NEW `idempotency_key`. This file only asserts that raising the item
 * is right, never that resolving it is. `QueueEvidence`
 * (`queue.ts:241`) is deliberately open per kind — no Zod shape names its fields — so this
 * file does not invent one for `evidence`'s contents; it asserts non-triviality only, which
 * `sync.ts:560-565`'s "holds BOTH versions" promises without naming keys.
 *
 * ## Every line reference above, verified against this tree on 2026-09-05
 *
 * All current except the one already-reported PD-159/R-24 drift (`sync.ts:623-642` →
 * `:622-641`) and one more found here: PD-140 (`DECISIONS.md:328`) cites `record.ts:313-353`
 * for `adjustRecordSchema`; it is now at `record.ts:410-450` (the `strictObject` itself) /
 * `:410-508` (including the `superRefine` and its inferred type) — T03a's own widening of
 * `manualEntrySchema` (R-18) pushed it down by roughly a hundred lines. `0301:308-336`,
 * `:320-326`, `:315`, `:289-297`, `:227-233` and `DECISIONS.md:265`/`:346`/`:359` (PD-109,
 * PD-148, PD-156) all matched exactly, unusually — PD-156 is the one ruling in this brief
 * whose own line citations needed no correction at all.
 */

/** `sync-replay-idempotent.spec.ts`'s own helper, replicated per R-21 (every gate file stays
 *  standalone). `allowed` names every status this request can legitimately answer with,
 *  TODAY (404) or once P3-T13 lands. 403 and 500 are excluded unconditionally: `asStaff()`
 *  grants the full `PERMISSIONS` list — whichever of the thirteen attendance codes (PD-164)
 *  this route ends up requiring — so a permission failure cannot masquerade as either, and an
 *  EMPTY `controllers: []` module cannot 500. */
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

/** `seedContractFixture`'s `departmentId` is nullable in the return type even though
 *  `seedOrgFixture` always writes one (attendance-records.ts:341-349's own guarantee-4 note
 *  makes the same narrowing). A null here is a fixture error, never a red test. */
function requireDepartmentId(contract: { departmentId: string | null }): string {
  if (contract.departmentId === null) {
    throw new Error(
      'sync-conflict-never-lww fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  return contract.departmentId
}

async function readVersion(id: string): Promise<number> {
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1',
    [id],
  )
  const version = rows[0]?.version
  if (version === undefined) {
    throw new Error(`sync-conflict-never-lww: no attendance_record ${id} to read version from`)
  }
  return version
}

type RecordSnapshot = {
  version: number
  payable_seconds: number
  device_seconds: number
}

/** A READ-BACK, not a fixture write (R-6, `attendance-records.ts`'s own doc block) — the
 *  outbox reply never carries the record's own fields (`SyncOutboxResult` has only
 *  `record_id`), so the before/after image can only come from here. */
async function readRecordSnapshot(id: string): Promise<RecordSnapshot | undefined> {
  const { rows } = await ownerPool().query<RecordSnapshot>(
    'SELECT version, payable_seconds, device_seconds FROM attendance_record WHERE id = $1',
    [id],
  )
  return rows[0]
}

/** PD-137 mandatory: without roster cover the record lands `out_of_roster = true` and its
 *  `payable_seconds` is withheld to 0 by `PayableOutOfRosterGate`, which would make "the
 *  record is unchanged after the conflict" compare 0 to 0 for a reason unrelated to this
 *  file's subject. Replicated per R-21 — this file stays standalone. */
async function seedCoveredContract(
  period: string,
  hours: 8 | 12,
): Promise<{ contractId: string; departmentId: string; siteId: string }> {
  const contract = await seedContractFixture()
  const departmentId = requireDepartmentId(contract)
  await seedRosterCoverFixture({ contractIds: [contract.id], period, hours })
  return { contractId: contract.id, departmentId, siteId: contract.siteId }
}

describe(
  "attendance_record_touch() — pinning PD-156/R-43's seven-column list directly, with no " +
    'HTTP and no fixture write (GREEN today: the trigger already ships in 0301)',
  () => {
    it(
        'bumps version by exactly one on an UPDATE to each of device_seconds, entry_date, ' +
        'employment_contract_id, manual_in_at, manual_out_at and source_flag — and ' +
        'INSERT itself starts at 1 (0301:91)',
      async () => {
        const contract1 = await seedContractFixture({ n: 1 })
        const departmentId1 = requireDepartmentId(contract1)
        // A SECOND contract, only so the employment_contract_id step below has somewhere
        // valid to point at. It is deliberately NOT roster-covered and deliberately NOT the
        // same person's — this test exercises the TRIGGER directly, over a raw UPDATE no
        // service will ever issue, so the row it produces at the last step is a synthetic
        // state built to pin the mechanism, not a claim about a realistic business record.
        const contract2 = await seedContractFixture({ n: 2 })

        const entryDate = dateOf(JULY, 10)
        const record = await seedAttendanceRecordFixture({
          employmentContractId: contract1.id,
          departmentId: departmentId1,
          entryDate,
          deviceSeconds: 28_800,
          payableSeconds: 0,
          sourceFlag: 'آلي',
        })
        expect(record.version, 'INSERT starts at 1 (0301:91)').toBe(1)

        let expectedVersion = 1
        /** One UPDATE, one column-set under test, one version check. `attendance_record`
         *  has no UPDATE helper (§A.2.10 is INSERT-only) — this is the mechanism itself,
         *  not seed data a helper owns. */
        async function bumpAndCheck(
          label: string,
          sql: string,
          params: readonly unknown[],
          before?: readonly [string, readonly unknown[]],
        ): Promise<void> {
          if (before) await ownerPool().query(before[0], before[1] as unknown[])
          await ownerPool().query(sql, params as unknown[])
          expectedVersion += 1
          expect(await readVersion(record.id), `${label} must bump version to ${expectedVersion}`).toBe(
            expectedVersion,
          )
        }

        await bumpAndCheck(
          'device_seconds',
          'UPDATE attendance_record SET device_seconds = $2 WHERE id = $1',
          [record.id, 30_000],
        )
        await bumpAndCheck(
          'source_flag',
          "UPDATE attendance_record SET source_flag = 'يدوي' WHERE id = $1",
          [record.id],
        )
        // manual_in_at and manual_out_at travel TOGETHER (attendance_record_manual_pair,
        // 0301:101-103) — both NULL to both non-NULL in one statement is the only legal move
        // from where this row started. This combined move alone would leave manual_in_at's
        // membership in the six source columns UNPINNED: deleting its clause from attendance_record_touch()
        // would still bump version here, because manual_out_at's own clause fires on the same
        // statement. The solo manual_out_at step right after it, and the solo manual_in_at step
        // further below, are what make each column's membership independently checkable.
        await bumpAndCheck(
          'manual_in_at + manual_out_at (together, from NULL)',
          'UPDATE attendance_record SET manual_in_at = $2::timestamptz, ' +
            'manual_out_at = $3::timestamptz WHERE id = $1',
          [record.id, ammanInstant(entryDate, '08:00'), ammanInstant(entryDate, '16:00')],
        )
        await bumpAndCheck(
          'manual_out_at (alone, already paired)',
          'UPDATE attendance_record SET manual_out_at = $2::timestamptz WHERE id = $1',
          [record.id, ammanInstant(entryDate, '17:00')],
        )
        // manual_in_at ALONE, from the paired state the two steps above leave behind (in
        // 08:00 / out 17:00). Legal under attendance_record_manual_pair (0301:101-103):
        // 17:00 still > 09:00. Without this step, deleting `NEW.manual_in_at IS DISTINCT
        // FROM OLD.manual_in_at` from attendance_record_touch() would leave every assertion
        // above unchanged and the closing count below still correct by accident — this is
        // the step that actually pins manual_in_at, not the combined move two steps up.
        await bumpAndCheck(
          'manual_in_at (alone, already paired)',
          'UPDATE attendance_record SET manual_in_at = $2::timestamptz WHERE id = $1',
          [record.id, ammanInstant(entryDate, '09:00')],
        )
        await bumpAndCheck(
          'entry_date',
          'UPDATE attendance_record SET entry_date = $2::date WHERE id = $1',
          [record.id, dateOf(JULY, 11)],
          // PD-673 R1: the day's SEGMENT follows the day. `attendance_record_has_effective_segment`
          // is a constraint trigger, so it fires on this UPDATE as well as on the INSERT — a
          // record moved onto a day with no segment behind it is refused. The segment is
          // re-dated first, in its own statement, so `attendance_record_touch` still sees
          // exactly one attendance_record change and the version moves by one.
          [
            `UPDATE punch_pair SET entry_date = $2::date
              WHERE person_id = (SELECT person_id FROM attendance_record WHERE id = $1)
                AND entry_date = $3::date AND superseded_by_pair_id IS NULL`,
            [record.id, dateOf(JULY, 11), dateOf(JULY, 10)],
          ],
        )
        await bumpAndCheck(
          'employment_contract_id',
          'UPDATE attendance_record SET employment_contract_id = $2 WHERE id = $1',
          [record.id, contract2.id],
          // PD-673 R1 again, the other half of the same rule: the segment belongs to the day OF
          // this person ON this contract, so re-pointing the record at another contract would
          // leave the segment behind and `attendance_record_has_effective_segment` would refuse
          // the UPDATE. The segment travels with the record, as it must.
          [
            `UPDATE punch_pair SET employment_contract_id = $2
              WHERE person_id = (SELECT person_id FROM attendance_record WHERE id = $1)
                AND superseded_by_pair_id IS NULL`,
            [record.id, contract2.id],
          ],
        )

        // SEVEN statements for SIX source columns, on purpose: device_seconds and source_flag,
        // the combined manual_in_at + manual_out_at move, manual_out_at alone, manual_in_at
        // alone, entry_date and employment_contract_id — manual_in_at and manual_out_at each
        // get their own solo step so neither column's membership rides on the other's clause
        // in attendance_record_touch(). Workflow status moved to daily_sheet/approval_instance
        // and is no longer an attendance_record source column.
        expect(expectedVersion, 'all six source columns exercised, each independently checkable').toBe(8)
      },
    )

    it(
      'does NOT bump version when payable_seconds moves through the payable layer — the ' +
        '"obvious" central edit (PD-156) that structurally is not one',
      async () => {
        const contract = await seedContractFixture()
        const departmentId = requireDepartmentId(contract)
        const entryDate = dateOf(JULY, 12)
        const record = await seedAttendanceRecordFixture({
          employmentContractId: contract.id,
          departmentId,
          entryDate,
          deviceSeconds: 28_800,
          payableSeconds: 0,
        })
        expect(record.version).toBe(1)

        // The ONLY way `payable_seconds` is allowed to move at all
        // (`attendance_payable_only_by_layer`, `0301:353-379`) — the same one client /
        // BEGIN / transaction-local GUC / COMMIT pattern `seedAttendanceRecordFixture`'s own
        // doc comment names as "Guarantee 1" (`attendance-records.ts:208-221`). This is not
        // a fixture write — no helper exposes an UPDATE path for this table at all.
        const client = await ownerPool().connect()
        try {
          await client.query('BEGIN')
          await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
          await client.query('UPDATE attendance_record SET payable_seconds = $2 WHERE id = $1', [
            record.id,
            27_000,
          ])
          await client.query('COMMIT')
        } finally {
          client.release()
        }

        const after = await readRecordSnapshot(record.id)
        expect(
          after?.payable_seconds,
          'the UPDATE above must actually have moved the number, or the version check below proves nothing',
        ).toBe(27_000)
        expect(
          after?.version,
          '0301:315 — "payable_seconds is deliberately NOT in this list": moving it must not touch version',
        ).toBe(1)
      },
    )

    it(
      'does NOT bump version when a supervisor accepts an out-of-roster record — the second ' +
        'false-green path PD-156 names, on `out_of_roster_accepted_by`/`_at`',
      async () => {
        const contract = await seedContractFixture()
        const departmentId = requireDepartmentId(contract)
        const entryDate = dateOf(JULY, 13)
        // Deliberately NO seedRosterCoverFixture call: this contract has no roster anywhere
        // in July, so 0301's statement trigger lands the record out_of_roster = true by
        // construction — the precondition seedAttendanceRecordFixture's own doc comment
        // requires for acceptOutOfRoster (attendance-records.ts:449-459).
        const record = await seedAttendanceRecordFixture({
          employmentContractId: contract.id,
          departmentId,
          entryDate,
          deviceSeconds: 28_800,
          payableSeconds: 0,
          acceptOutOfRoster: true,
        })
        expect(record.outOfRoster, 'the acceptance option requires an out-of-roster record').toBe(true)
        expect(record.outOfRosterAccepted).toBe(true)
        expect(
          record.version,
          'attendance-records.ts:460-465 — the acceptance UPDATE re-enters the BEFORE trigger ' +
            'but touches neither of the seven columns, so version stays exactly where INSERT left it',
        ).toBe(1)
      },
    )
  },
)

describe(
  'POST /api/sync/outbox — a central edit to one of the seven columns after the slice was ' +
    "cut queues a sync_conflict and applies nothing (RED until P3-T13 registers SyncModule's " +
    'controller)',
  () => {
    let app: TestApp

    beforeAll(async () => {
      app = await createTestApp()
    })

    afterAll(async () => {
      await app?.close()
    })

    it(
      "a stale expected_version never applies: the office's own edit stands, the tablet's " +
        'correction is queued as sync_conflict, and a resend raises no second item',
      async () => {
        await withAttendanceSettings(
          { otAuthorizationGateFrom: null, syncStalenessWindowDays: 7 },
          async () => {
            const contract = await seedCoveredContract(JULY, 8)
            const entryDate = dateOf(JULY, 15)

            // PD-673 R7: the command below is a from-to, and R7 refuses a from-to over DEVICE
            // evidence with 409 «استخدم T-6» — which would land before the `expected_version`
            // check this case is about (`sync.service.ts` decides the version first for every
            // payload shape, so the subject needs a day that does not trip the R7 gate first).
            // A TYPED day is what a from-to may supersede, which is the route that carries the
            // never-LWW subject.
            const { agent, userAccountId } = await app.asStaff()
            const record = await seedAttendanceRecordFixture({
              employmentContractId: contract.contractId,
              departmentId: contract.departmentId,
              entryDate,
              deviceSeconds: 28_800,
              payableSeconds: 28_800,
              sourceFlag: 'يدوي',
              segments: [
                {
                  inAt: ammanInstant(entryDate, '08:00'),
                  outAt: ammanInstant(entryDate, '16:00'),
                  origin: 'supervisor_typed',
                  acceptedBy: userAccountId,
                },
              ],
            })
            expect(record.version, 'INSERT starts at 1 (0301:91)').toBe(1)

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

            // A central source-field edit is deliberately distinct from the tablet's
            // payable correction. The status display projection was retired by PD-657;
            // source_flag remains an input and still advances the optimistic version.
            await ownerPool().query(
              "UPDATE attendance_record SET source_flag = 'مصلح' WHERE id = $1",
              [record.id],
            )
            const versionAfterCentralEdit = await readVersion(record.id)
            // ASSERTED BEFORE THE CONFLICT (R-43's own instruction) — otherwise the case is
            // untestable from its own output: a fixture that picked a column outside the
            // seven would reach the same "was it applied" question with no way to tell
            // whether the conflict fired for the right reason or did not fire at all.
            expect(
              versionAfterCentralEdit,
              'a central source-field edit must bump version by one (0301:320-326)',
            ).toBe(2)

            // THE TABLET'S COMMAND — captured BEFORE the central edit, carrying the STALE
            // version (1) it last saw. PD-673 R8 moved this command off the retired
            // `to_seconds`/`correction` pair and onto the from-to re-time arm, which is the
            // one adjustment a tablet can still queue: a queued re-time is applied through
            // `applyOfflineAdjustment` exactly as before, and — this is the part that matters
            // here — `sync.service.ts` runs the `expected_version` check BEFORE it refuses
            // either retired arm, so a STALE version is still answered `conflict_queued` and
            // never `rejected`. The times differ from the seeded 28,800 deliberately
            // (CONVENTIONS §5's "test input, not a golden number") so "not applied" is a
            // comparison, never a coincidence.
            const reasonCodeId = await seedReasonCode({
              domain: 'attendance_correction',
              code: 'SYNC_CONFLICT_CORRECTION',
            })
            const command: SyncCommandInput = {
              idempotency_key: 'p3-sync-conflict-never-lww-central-edit-key-1',
              kind: 'adjustment',
              captured_at: ammanInstant(entryDate, '19:00'),
              reference_slice_id: slice.id,
              attendance_record_id: record.id,
              payload: {
                kind: 'repair',
                in_at: '08:00',
                out_at: '15:30',
                reason_code_id: reasonCodeId,
                note: null,
                override_id: null,
                expected_version: 1,
              },
            }
            const requestBody: SyncOutboxInput = { device_client_id: device.id, commands: [command] }


            // ---- FIRST REPLY: a genuinely new key, raising a conflict. ----
            const response = await agent.post('/api/sync/outbox').send(requestBody)
            assertSanity(response, [404, 201])
            expect(
              response.status,
              'a first-time reply that raises a conflict creates a NEW receipt AND a NEW ' +
                "review_queue_item — this file's own convention (see header) treats that as " +
                `"created something", same as a fresh apply — got ${response.status}`,
            ).toBe(201)

            const rawBody: unknown = response.body
            expect(
              Array.isArray(rawBody),
              "PD-159/R-24: the reply is a SyncOutboxReplayResponse OBJECT, never spec.md §4's " +
                'bare array',
            ).toBe(false)
            const body = response.body as SyncOutboxReplayResponse
            expect(body.rows, 'one command sent, one receipt back').toHaveLength(1)
            const [row] = body.rows
            expect(row, 'a batch of one command must answer with exactly one row').toBeDefined()
            if (!row) return
            expect(row.idempotency_key).toBe(command.idempotency_key)
            expect(
              row.result,
              'sync.ts:554-558 — ON CONFLICT THE COMMAND IS NOT APPLIED',
            ).toBe('conflict_queued')
            expect(
              row.record_id,
              'sync.ts:598-600 — record_id is present only on `applied`',
            ).toBeUndefined()
            expect(
              typeof row.conflict_item_id,
              'sync_outbox_receipt_conflict_has_item (0305:192-193) — a conflict MUST name its item',
            ).toBe('string')
            const conflictItemId = row.conflict_item_id
            if (typeof conflictItemId !== 'string') return
            const expectedTotals: Record<SyncResult, number> = {
              applied: 0,
              duplicate: 0,
              conflict_queued: 1,
              rejected: 0,
            }
            expect(
              body.totals,
              'a fifth SyncResult added to enums.ts would be a compile error here (sync.ts:627-632)',
            ).toEqual(expectedTotals)

            // ---- "NOT APPLIED", HALF 1 — the record is byte-for-byte what the central edit
            // left it: never the tablet's 08:00 → 15:30 (27,000 s), never a THIRD version. ----
            const afterReply = await readRecordSnapshot(record.id)
            expect(
              afterReply,
              'row.record_id does not name this record, so the receipt named nothing that exists',
            ).toBeDefined()
            if (!afterReply) return
            expect(
              afterReply.payable_seconds,
              'in the spirit of sync_outbox_receipt_conflict_applied_nothing (0305:198-199), which ' +
                "constrains the RECEIPT row, not this column — a conflict applies nothing",
            ).toBe(28_800)
            expect(
              afterReply.version,
              'a conflict does not touch the record at all — still exactly the central edit\'s version, never a third',
            ).toBe(2)
            // Approval no longer projects onto attendance_record; the day-level approval
            // predicate is covered by the workflow/payroll/billing gate specs.

            const { rows: adjustmentRows } = await ownerPool().query<{ n: string }>(
              'SELECT count(*)::text AS n FROM attendance_adjustment WHERE attendance_record_id = $1',
              [record.id],
            )
            expect(
              adjustmentRows[0]?.n,
              'an adjustment that never applied writes no attendance_adjustment row — the from-to ' +
                "arm's fold row (PD-619) is written by the same call that would have moved the times",
            ).toBe('0')

            // ---- "NOT APPLIED", HALF 2 — the sync_conflict item is real, keyed by the
            // idempotency key, and holds something (evidence's shape is deliberately open —
            // see the Boundary note above; this file does not invent one). ----
            const { rows: queueRows } = await ownerPool().query<{
              kind: string
              subject_ref: Record<string, unknown>
              evidence: Record<string, unknown>
            }>('SELECT kind, subject_ref, evidence FROM review_queue_item WHERE id = $1', [
              conflictItemId,
            ])
            const queueItem = queueRows[0]
            expect(
              queueItem,
              'row.conflict_item_id named a review_queue_item that does not exist',
            ).toBeDefined()
            if (!queueItem) return
            expect(queueItem.kind, '0302:49 — the sync kind this phase detects').toBe('sync_conflict')
            expect(
              queueItem.subject_ref,
              'queue.ts:144,197 — sync_conflict is keyed by the idempotency key, not the record',
            ).toEqual({ idempotency_key: command.idempotency_key })
            expect(
              queueItem.evidence,
              "0302:63 defaults evidence to '{}' — sync.ts:560-565 promises a real conflict " +
                'holds BOTH versions, so it must not be the empty default',
            ).not.toEqual({})
            expect(
              queueItem.evidence.entry_date,
              "PD-324/P3-T33: the daily-sheet card cannot recover a sync conflict's exact day " +
                'from its idempotency-key subject, so the writer persists the record day as evidence',
            ).toBe(entryDate)

            // ---- A RESEND of the identical command: ONE item, never two (sync.ts:560-565's
            // "a tablet replaying ten times over a bad connection raises ONE item", PD-113). ----
            const secondResponse = await agent.post('/api/sync/outbox').send(requestBody)
            assertSanity(secondResponse, [404, 200])
            expect(
              secondResponse.status,
              `a resend of an already-receipted key finds the plan already there — got ${secondResponse.status}`,
            ).toBe(200)
            const secondBody = secondResponse.body as SyncOutboxReplayResponse
            expect(secondBody.rows).toHaveLength(1)
            const [secondRow] = secondBody.rows
            expect(secondRow, 'a batch of one command must answer with exactly one row').toBeDefined()
            if (!secondRow) return
            expect(
              secondRow.result,
              'sync.ts:589-593 — duplicate means a receipt already exists; never a SECOND conflict',
            ).toBe('duplicate')
            expect(secondRow.conflict_item_id, 'the SAME item, never a new one').toBe(conflictItemId)

            const { rows: itemCountRows } = await ownerPool().query<{ n: string }>(
              `SELECT count(*)::text AS n
                 FROM review_queue_item
                WHERE kind = 'sync_conflict' AND subject_ref ->> 'idempotency_key' = $1`,
              [command.idempotency_key],
            )
            expect(
              itemCountRows[0]?.n,
              'one open item per subject (PD-113), never one per resend',
            ).toBe('1')

            const finalSnapshot = await readRecordSnapshot(record.id)
            expect(
              finalSnapshot,
              'the resend must not have touched the record either',
            ).toEqual(afterReply)
          },
        )
      },
    )
  },
)
