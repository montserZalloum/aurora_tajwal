import {
  DEFAULT_STALENESS_WINDOW_DAYS,
  SYNC_RESULTS,
  type SourceFlag,
  type GridResponse,
  type SyncCommandInput,
  type SyncOutboxInput,
  type SyncOutboxReplayResponse,
  type SyncResult,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedAttendanceRecordFixture,
  seedReferenceSliceFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md:69` — «the seven-day script (restart on day 4, stale day 5 with degraded
 * suggestions and `source_flag = يدوي`, conflict on day 6) syncs with every capture
 * accounted for in receipts — zero lost, zero silently overwritten». PRD.md:2500 (§9's P3
 * exit gate, verbatim): «a week of offline capture **including a stale-reference day**
 * syncs losslessly». PRD.md §7.2 (2254-2280) is the policy this script exercises; spec.md
 * §2.15 (397-404) is its phase-3 shape.
 *
 * ## What this file is really guarding
 *
 * Not any one mechanism — `sync-replay-idempotent.spec.ts` (per-key dedupe),
 * `sync-conflict-never-lww.spec.ts` (the version check) and
 * `stale-reference-revalidation.spec.ts` (re-validation against the roster) each own one
 * of those in isolation, all three in this same wave. This file owns the SCRIPT: a whole
 * week's worth of captures, three named hazards sitting inside it, and ONE law that must
 * survive all three at once —
 *
 *     captures_in = applied + conflicted + rejected,  with no residue.
 *
 * Every capture is accounted for IN THE RECEIPTS, each with its own key
 * (`sync_outbox_receipt.idempotency_key` is the PRIMARY KEY, `0305:171`). A receipt summary
 * that does not close this identity is the defect the whole gate exists to catch — gate.md
 * §5 (173) requires exactly this summary (captured / applied / conflicts) recorded in
 * STATUS.md once the surface is real, which is a task for whoever lands P3-T13, not this
 * spec-writing lane.
 *
 * ## The seven days, and which command represents each one
 *
 * A single device (`awayTablet` below) captures all seven, in order. All seven are
 * MANUAL, FROM-TO commands (`in_at`/`out_at`, never `seconds`) except day 6, an
 * ADJUSTMENT to a record that already existed before the week began:
 *
 *   day 1-3   ordinary offline capture, accumulating in the outbox. Nothing named.
 *   day 4     the day AFTER the restart. `accepted_suggestion: true` against the FRESH
 *             slice — this is the day that proves acceptance maps to `source_flag =
 *             'مقترح'` when nothing is wrong, so day 5's degrade below has something to
 *             degrade FROM rather than being the only data point.
 *   day 5     `accepted_suggestion: true` against a SLICE GENERATED ~30 DAYS EARLIER —
 *             per record.ts:293-299's own rule, «UNLESS the reference the client was shown
 *             was stale, in which case the record is `'يدوي'` regardless». Asserted by
 *             CONTRAST against day 4, not in isolation: an ordinary from-to day is
 *             `'يدوي'` anyway (`manual-from-to.spec.ts`'s own landed row), so asserting
 *             `'يدوي'` on day 5 alone would prove nothing about staleness at all.
 *   day 6     the conflict. See below.
 *   day 7     capture continues, ordinary, then — per the gate's own words — «the whole
 *             week syncs». One request, below, carries all seven.
 *
 * ## Day 4 IS the restart, and there is no second HTTP request pretending to be one
 *
 * `app/test/pwa/outbox-survives-restart.spec.ts` (P3-T19) is the file that kills and
 * reopens the app and asserts the CLIENT's IndexedDB outbox is still there — that is what
 * «the outbox must survive it» means, and it is a browser-storage property this API-level
 * file has no way to exercise. What this file owns is the postcondition ON THE SERVER, and
 * the server sees no restart at all: an ordered array of commands, each with a distinct
 * key. The only server-visible consequence of «the outbox survived» is that day 1-3's
 * commands — captured BEFORE the crash — are exactly as present, exactly as intact, in the
 * SAME final array as day 4-7's, with no special channel and no second delivery. That is
 * what the single batch below demonstrates: it is not a weaker test for containing no
 * restart-flavoured HTTP call, it is the CORRECT one, because a two-request "pre-restart
 * sync then post-restart sync" would assert a CLIENT retry policy nowhere in spec.md or
 * PRD §7.2 — the PRD's own words are «then the whole week syncs», singular. Splitting the
 * batch to manufacture a restart-shaped request would be inventing behaviour, which
 * CONVENTIONS §5 forbids for numbers and this file extends to shapes.
 *
 * ## Day 6, the conflict, and the trap PD-156/R-43 names by name
 *
 * PD-156 (`DECISIONS.md:359`): a «central edit» is an UPDATE to one of SEVEN columns —
 * `device_seconds, entry_date, employment_contract_id, manual_in_at, manual_out_at,
 * source_flag, status` (`0301:320-326`, verified against this tree). `payable_seconds` is
 * named OUT, in words, at `0301:315` (verified: the exact sentence is on that line). R-43
 * spells out the trap this fixture must not walk into: `adjustRecordSchema`'s `to_seconds`
 * mode writes an `attendance_adjustment` ROW and lets the (separate) payable layer move
 * `payable_seconds` — a column the touch trigger never reads. A "central edit" built from
 * `to_seconds` would never bump `version` at all, and day 6's conflict would silently stop
 * firing while this file kept passing — the exact false green PD-156 names.
 *
 * So day 6's central edit is a FROM-TO correction (`in_at`/`out_at`), which writes
 * `manual_in_at`/`manual_out_at` directly — two of the seven — genuinely bumping `version`
 * 1 → 2. It is delivered through THIS SAME `POST /sync/outbox` endpoint, from a SECOND
 * device (`centralTablet`), rather than through `PUT /attendance/{id}` — a DIFFERENT,
 * equally-unbuilt module (`AttendanceGridModule`, P3-T11) this file has no reason to
 * depend on. Neither PD-156 nor R-43 names a channel for the central edit, only that a
 * real UPDATE on one of the seven columns must land before the away tablet's own reply
 * arrives; a second synced device satisfies that without requiring a second controller to
 * exist. `seedReferenceSliceFixture`'s own doc comment (`p3/sync.ts:259-260`) names this
 * file, by filename, as the one of two callers that genuinely needs TWO distinct tablets —
 * this is why.
 *
 * Sequence: `centralTablet` corrects the pre-existing day-6 record (`expected_version: 1`,
 * the record's true state) and it applies, bumping the record to `version: 2`. THEN
 * `awayTablet`'s own day-6 command — captured while it was still away, still holding
 * `expected_version: 1` because it never learned of the edit — arrives inside the week's
 * final batch and conflicts: current `version` is 2, not 1. Per sync.ts:554-558, the
 * command is NOT applied (`sync_outbox_receipt_conflict_applied_nothing`, `0305:198-199`);
 * a `sync_conflict` review-queue item holds it. `sync-conflict-never-lww.spec.ts` (this
 * wave) owns the byte-for-byte "both versions in evidence" proof; this file asserts only
 * that the conflict fires, applies nothing, and that the CENTRAL edit — not the away
 * tablet's own guess — is what survives on the record afterward. THAT survival check is
 * the second half of the header's law: zero SILENTLY OVERWRITTEN.
 *
 * ## R-24 / PD-159 — shapes from the schema, never from §4's prose
 *
 * `POST /sync/outbox`'s response is the OBJECT `SyncOutboxReplayResponse`
 * (`sync.ts:622-641` — PD-159 cites `:623-642`; T03a's own doc-comment addition above the
 * type has since pushed it down by one line, exactly as `sync-replay-idempotent.spec.ts`
 * already reports for this same drift), never spec.md:455's bare-array prose. Every path
 * starts `/api` (`bootstrap.ts:26`'s `setGlobalPrefix('api')`; CONVENTIONS.md:72) — and
 * PD-159's OWN citations for that rule are only HALF stale. `support/app.ts:125` is
 * `configureApp(nest)` — the exact call `createTestApp()` makes to install the chain
 * `bootstrap.ts:24-26` defines, `setGlobalPrefix('api')` its first statement — so that
 * citation is CORRECT and needs no correction here. `spec.md:408`, the other half, IS
 * stale: it is mid-§2.16 (the pg-boss device-pull cron), about devices, not paths. The
 * actual sentence is `spec.md:429` («All under `/api`»), verified against this tree; only
 * that one-line drift is reported to the orchestrator, not the `support/app.ts` half.
 *
 * ## PD-148 — mandatory here, and why the value is 7 as well as being explicit
 *
 * `offline-week` is on PD-148's own mandatory list (`DECISIONS.md:346`). `legal_entity`
 * survives truncation (`setup.ts:52`) and nothing restores a column
 * (`ensureReferenceData()`'s `ON CONFLICT DO NOTHING`, `setup.ts:76-89`), so
 * `sync_staleness_window_days` could be left at 7 by a prior file in the same vitest
 * process, or at whatever `seed-idempotent.spec.ts` last set it to — this file does not
 * trust either and pins it explicitly via `withAttendanceSettings`. The value pinned
 * happens to equal `DEFAULT_STALENESS_WINDOW_DAYS`, imported rather than retyped as a
 * literal `7`, so a future change to the schema's own default cannot silently desynchronise
 * from what this file asserts against. `ot_authorization_gate_from` is left untouched —
 * nothing below reads or resolves an overtime authorisation.
 *
 * ## Why ONE `it()` (PD-147/R-21)
 *
 * Truncation runs before EACH test (`setup.ts:123-126`, PD-147), never each file — so a
 * `beforeAll` seed here would vanish before a second `it()` ever ran. This is not merely
 * the reason a shared seed needs re-seeding: the SEVEN days are one continuous script whose
 * final assertion (the conservation identity) needs the CUMULATIVE state of all seven
 * commands together. Splitting into seven `it()`s would mean re-running the entire setup
 * and the entire batch seven times to check one-seventh of the outcome each time, which
 * measures nothing seven times over rather than the whole script once.
 *
 * ## Where the accepted-suggestion path avoids an open contract question
 *
 * PD-140 added `manualEntrySchema.seconds` (the totals path) FOR the case of an accepted
 * suggestion with no clock times, and its own doc comment (`record.ts:234-246`) reads as
 * gating that path's LEGALITY on the record being `times_unknown` — which day 4 and day 5
 * are not. Rather than assert a currently-undecided branch (is `seconds` legal outside a
 * `times_unknown` record when `accepted_suggestion` is true?), day 4 and day 5 both send
 * ordinary `in_at`/`out_at` — a shape this file already knows is legal for this contract —
 * WITH `accepted_suggestion: true` set alongside it. Nothing in `manualEntrySchema`'s
 * `superRefine` (`record.ts:317-366`, read in full) ties `accepted_suggestion` to which of
 * `seconds` or `in_at`/`out_at` was sent, and the rule this file tests — "the server maps
 * `accepted_suggestion` to `source_flag = 'مقترح'` UNLESS the reference was stale"
 * (`record.ts:293-299`, verbatim; `sync.ts` carries its own copy of the same rule at
 * `:316-321`) — is stated unconditionally on shape. This is reported as
 * a deliberate choice, not a hidden assumption: the totals-path legality question is real
 * and belongs to whichever file actually needs `times_unknown` (`t10`'s CaptureRow,
 * `suggested-fill-12h.spec.ts`), not to this one.
 *
 * ## Golden numbers
 *
 * None from the corpus. `captures_in = 7`, `applied = 6`, `conflicted = 1`, `rejected = 0`
 * are this file's OWN test inputs, not a corpus fact — the same distinction
 * `sync-replay-idempotent.spec.ts`'s header draws for its own numbers. Both durations
 * (08:00 → 16:00 for six of the seven days, matching the 8 h roster cover
 * `seedRosterCoverFixture` below seeds; 07:30 → 16:45 for day 3 alone, deliberately NOT
 * matching it — see the comment above `commandDay3`, which is what makes the
 * `device_seconds`-from-times-not-roster distinction checkable at all) are computed from
 * their own composed instants, never retyped — the same idiom `sync-replay-idempotent.spec.ts`
 * and `manual-from-to.spec.ts` already use.
 *
 * ## Where the red comes from
 *
 * `api/src/surfaces/sync/sync.module.ts:24` registers `SyncModule` with
 * `controllers: []` (`app.module.ts:121`, verified) — an empty module registers no
 * controller, so `POST /api/sync/outbox` 404s today, in the real error envelope, for every
 * request below. Every assertion is written against the FUTURE 200/201/receipt this file
 * expects P3-T13 to answer with, never against today's 404 — so the file fails today on
 * the first hard status assertion each request reaches, and turns green the day the
 * controller lands, with no edit. This file depends on no other module: `PUT
 * /attendance/{id}` (`AttendanceGridModule`, P3-T11) is never called (see the day-6 note
 * above for why).
 *
 * ## Boundary — what this file does not re-prove
 *
 * `sync-replay-idempotent.spec.ts` owns per-key dedupe (a resend applying nothing twice) —
 * nothing here resends a command. `sync-conflict-never-lww.spec.ts` owns the full
 * both-versions evidence shape on a `sync_conflict` item; this file confirms only that one
 * fired, applied nothing, and that the record afterward reflects the CENTRAL edit rather
 * than the away tablet's guess. `stale-reference-revalidation.spec.ts` owns re-validation
 * against the authoritative roster and `stale_reference_disagreement`; this file asserts
 * only the two RECORD-level facts gate.md:69 names for day 5 — `source_flag` and (by
 * contrast with day 4) that staleness is what moved it. Neither `payable_seconds` nor
 * `suggested_seconds` is asserted anywhere below — both are P3-T08/T11 territory this file
 * has no need to enter.
 *
 * ## Every line reference above, verified against this tree on 2026-09-05
 *
 * All current except the one drift reported above: PD-159's `sync.ts:623-642` (now
 * `:622-641`, already known). PD-159's OTHER citation for the `/api` prefix,
 * `support/app.ts:125`, is correct as written and needed no correction — only its
 * companion `spec.md:408` had moved off the prefix sentence (the real one is `:429`).
 */

/**
 * `import-biotime-idempotent.spec.ts:162-168`'s own helper, replicated per file (R-21: no
 * shared support file). `allowed` names every status a request can legitimately answer
 * with TODAY (404) or once P3-T13 lands. 403 and 500 are excluded unconditionally:
 * `asStaff()` already grants the full `PERMISSIONS` list, all thirteen attendance codes
 * included (PD-164), so a permission failure cannot masquerade as either outcome, and an
 * EMPTY `controllers: []` module cannot 500.
 */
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
 *  idiom as `sync-replay-idempotent.spec.ts` and `manual-from-to.spec.ts`. */
function expectedDurationSeconds(inAt: string, outAt: string): number {
  return (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
}

/** `sync-replay-idempotent.spec.ts`'s own `seedCoveredContract`, replicated (R-21/PD-147:
 *  no shared support file). Whole-month roster cover at 8 h (`restWeekdays` empty by
 *  default, `p2/index.ts:771-774`), so every one of the seven July dates below is a work
 *  day and none of the seven records lands `out_of_roster` (PD-137). */
async function seedCoveredContract(): Promise<{
  contractId: string
  departmentId: string
  siteId: string
}> {
  const contract = await seedContractFixture()
  if (contract.departmentId === null) {
    throw new Error(
      'offline-week fixture: seedContractFixture returned a NULL departmentId — ' +
        'seedOrgFixture always writes one, so this would be a fixture error, not a red test.',
    )
  }
  await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY, hours: 8 })
  return { contractId: contract.id, departmentId: contract.departmentId, siteId: contract.siteId }
}

/** `manualEntrySchema`-shaped `manual_entry` command, always from-to (never `seconds` — see
 *  the header's note on why). */
function manualEntryCommand(options: {
  key: string
  contractId: string
  entryDate: string
  capturedAt: string
  referenceSliceId: string
  inAt: string
  outAt: string
  acceptedSuggestion: boolean
  suggestedSeconds: number | null
  reasonCodeId?: string
}): SyncCommandInput {
  return {
    idempotency_key: options.key,
    kind: 'manual_entry',
    captured_at: options.capturedAt,
    reference_slice_id: options.referenceSliceId,
    payload: {
      contract_id: options.contractId,
      entry_date: options.entryDate,
      in_at: options.inAt,
      out_at: options.outAt,
      accepted_suggestion: options.acceptedSuggestion,
      suggested_seconds:
        options.suggestedSeconds === null ? null : { seconds: options.suggestedSeconds },
      reason_code_id: options.reasonCodeId ?? null,
      note: null,
    },
  }
}

/** `adjustRecordSchema`-shaped `adjustment` command, from-to (`in_at`/`out_at`) so it lands on
 *  `manual_in_at`/`manual_out_at` — two of PD-156's seven version-bumping columns. Never
 *  `to_seconds` (R-43's trap; see the header), and since PD-673 R8 never `kind: 'correction'`
 *  either: the sync route raises that command's OWN `rejected` receipt now, so a tablet holding
 *  one would be answered «refused» instead of the `conflict_queued` this file is about. `repair`
 *  is the kind the from-to arm persists (PD-619's neutral fold row). */
function correctionCommand(options: {
  key: string
  attendanceRecordId: string
  capturedAt: string
  referenceSliceId: string
  inAt: string
  outAt: string
  expectedVersion: number
  reasonCodeId: string
}): SyncCommandInput {
  return {
    idempotency_key: options.key,
    kind: 'adjustment',
    captured_at: options.capturedAt,
    reference_slice_id: options.referenceSliceId,
    attendance_record_id: options.attendanceRecordId,
    payload: {
      kind: 'repair',
      in_at: options.inAt,
      out_at: options.outAt,
      reason_code_id: options.reasonCodeId,
      note: null,
      override_id: null,
      expected_version: options.expectedVersion,
    },
  }
}

describe('offline-week.spec.ts — gate.md:69; PRD.md:2500 §7.2; PD-148/PD-156/PD-159/R-43', () => {
  describe(
    'POST /api/sync/outbox — a seven-day offline script syncs with every capture accounted ' +
      "for (RED until P3-T13 registers SyncModule's controller)",
    () => {
      let app: TestApp

      beforeAll(async () => {
        app = await createTestApp()
      })

      afterAll(async () => {
        await app?.close()
      })

      it(
        'restart on day 4, a stale reference on day 5, a central-edit conflict on day 6 — ' +
          'captures_in = applied + conflicted + rejected, with no residue, and the central ' +
          "edit is never silently overwritten by the away tablet's own guess",
        async () => {
          await withAttendanceSettings(
            { syncStalenessWindowDays: DEFAULT_STALENESS_WINDOW_DAYS },
            async () => {
              const contract = await seedCoveredContract()
              const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'CORRECTION' })

              // Two distinct tablets — `p3/sync.ts:259-260`'s own doc comment names this
              // file as needing exactly that. `awayTablet` is the field device that
              // captures the whole week; `centralTablet` is the one that lands the day-6
              // edit while `awayTablet` is out of contact (see the header).
              const awayTablet = await ensureSyncDeviceClientFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                label: 'الجهاز اللوحي — الميداني',
              })
              const centralTablet = await ensureSyncDeviceClientFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                label: 'الجهاز اللوحي — المركزي',
              })

              // ONE slice, cut the day before departure (5 July). Days 1-4 are captured
              // against it comfortably fresh (age 1-4 days under a 7-day window). Day 7's
              // capture is 7 days 9 hours after generation — AT the boundary, not safely
              // under it, on any instant comparison — but day 7 asserts neither
              // `source_flag` nor `stale_reference` below (see the per-day loop), so which
              // side of the line it falls on is immaterial to anything this file checks.
              // Day 5 uses a SEPARATE, deliberately ancient slice instead (see below) rather
              // than relying on THIS slice crossing the boundary exactly between day 4 and
              // day 5 — a margin, not a coin flip on `>` vs `>=`, for the one day (day 5)
              // whose `source_flag` this file actually asserts against staleness.
              const freshSlice = await seedReferenceSliceFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                issuedTo: awayTablet.id,
                generatedAt: ammanInstant(dateOf(JULY, 5), '08:00'),
                coversFrom: dateOf(JULY, 1),
                coversTo: dateOf(JULY, 31),
                employeeCount: 1,
              })
              // ~30 days old by the time day 5 is captured — comfortably past the 7-day
              // window under ANY reasonable boundary reading, unlike a slice one day past
              // a boundary would be.
              const staleSlice = await seedReferenceSliceFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                issuedTo: awayTablet.id,
                generatedAt: ammanInstant('2026-06-10', '08:00'),
                coversFrom: dateOf(JULY, 1),
                coversTo: dateOf(JULY, 31),
                employeeCount: 1,
              })
              // `centralTablet`'s own slice — a separate row because a slice is issued to
              // ONE device (`sync_reference_slice.issued_to`), never shared; its age plays
              // no part in anything asserted below.
              const centralSlice = await seedReferenceSliceFixture({
                siteId: contract.siteId,
                departmentId: contract.departmentId,
                issuedTo: centralTablet.id,
                generatedAt: ammanInstant(dateOf(JULY, 9), '09:00'),
                coversFrom: dateOf(JULY, 1),
                coversTo: dateOf(JULY, 31),
                employeeCount: 1,
              })

              // Day 6's record ALREADY EXISTS before the week's script starts, `version` 1
              // (INSERT starts at 1, PD-156). This is what `centralTablet` corrects and what
              // `awayTablet`'s own, never-applied day-6 command targets.
              //
              // IT IS A SUPERVISOR'S DAY, not a machine's — `origin: 'supervisor_typed'` — and
              // that is load-bearing rather than cosmetic. The whole subject of this file is
              // §2.15's «a fresh central edit must win, and the away tablet's stale guess must be
              // queued, never applied», and R7 now decides it first: an offline from-to may not
              // supersede DEVICE evidence (`manual-write-rules.ts`'s adjust-mode exemption covers
              // human origins only, so a device pair on the contract-day raises
              // `DeviceSegmentExists` «يوجد حضور من الجهاز لهذا الوقت — استخدم T-6» BEFORE
              // `expected_version` is ever read). Seeded as 'آلي', this day would be refused as a
              // T-6 act and the test would report `rejected` for a reason that has nothing to do
              // with freshness — the exact confusion this file's title rules out. On a TYPED day
              // the correction is admissible, so the run below reaches the version check and
              // proves what it means to prove.
              //
              // R7's own refusal is not uncovered by this: `p3/manual-write-rules.spec.ts`
              // (create and adjust) and `gates/inout/write-admissibility.spec.ts` both assert
              // `DeviceSegmentExists` and the exact Arabic string. This file keeps asserting the
              // never-LWW half, which nothing else does.
              const day6Date = dateOf(JULY, 11)
              const day6Record = await seedAttendanceRecordFixture({
                employmentContractId: contract.contractId,
                departmentId: contract.departmentId,
                entryDate: day6Date,
                deviceSeconds: 28_800,
                payableSeconds: 28_800,
                sourceFlag: 'يدوي',
                segments: [
                  {
                    inAt: ammanInstant(day6Date, '08:00'),
                    outAt: ammanInstant(day6Date, '16:00'),
                    origin: 'supervisor_typed',
                  },
                ],
              })
              expect(day6Record.version, 'INSERT starts at 1 (0301:91)').toBe(1)
              expect(
                day6Record.outOfRoster,
                'the whole month is covered at 8h — PD-137',
              ).toBe(false)

              const day1 = dateOf(JULY, 6)
              const day2 = dateOf(JULY, 7)
              const day3 = dateOf(JULY, 8)
              const day4 = dateOf(JULY, 9)
              const day5 = dateOf(JULY, 10)
              const day7 = dateOf(JULY, 12)

              const KEY_DAY1 = 'p3-offline-week-day1-manual-entry'
              const KEY_DAY2 = 'p3-offline-week-day2-manual-entry'
              const KEY_DAY3 = 'p3-offline-week-day3-manual-entry'
              const KEY_DAY4 = 'p3-offline-week-day4-manual-entry'
              const KEY_DAY5 = 'p3-offline-week-day5-manual-entry'
              const KEY_DAY6 = 'p3-offline-week-day6-correction-away'
              const KEY_DAY7 = 'p3-offline-week-day7-manual-entry'
              const KEY_CENTRAL = 'p3-offline-week-day6-correction-central'

              // ---- THE CENTRAL EDIT — sent and awaited FIRST, so its version bump is on
              // the record before the away tablet's own week-end batch ever reaches it. ----
              const centralInAt = '08:15'
              const centralOutAt = '16:20'
              const centralCommand = correctionCommand({
                key: KEY_CENTRAL,
                attendanceRecordId: day6Record.id,
                capturedAt: ammanInstant(dateOf(JULY, 9), '10:00'),
                referenceSliceId: centralSlice.id,
                inAt: centralInAt,
                outAt: centralOutAt,
                expectedVersion: 1,
                reasonCodeId,
              })
              const centralRequestBody: SyncOutboxInput = {
                device_client_id: centralTablet.id,
                commands: [centralCommand],
              }
              const centralAgent: Agent = (await app.asStaff()).agent
              const centralResponse = await centralAgent.post('/api/sync/outbox').send(centralRequestBody)
              assertSanity(centralResponse, [404, 201])
              expect(
                centralResponse.status,
                `central edit (fresh apply, creates nothing but changes the record): got ${centralResponse.status}`,
              ).toBe(201)
              const centralBody = centralResponse.body as SyncOutboxReplayResponse
              expect(centralBody.rows).toHaveLength(1)
              const [centralRow] = centralBody.rows
              expect(centralRow, 'the central edit must answer with exactly one row').toBeDefined()
              if (!centralRow) return
              expect(centralRow.result, 'the central edit is genuinely fresh — it applies').toBe('applied')
              expect(
                centralRow.record_id,
                "an applied adjustment names the record it moved (sync.ts:598-604)",
              ).toBe(day6Record.id)

              // PD-619: the from-to repair is visible in T-1 and history, while the
              // arithmetic was already changed by the corrected effective pair.
              const { rows: repairAdjustments } = await ownerPool().query<{
                kind: string; from_seconds: number; to_seconds: number; reason_code_id: string
              }>(
                'SELECT kind, from_seconds, to_seconds, reason_code_id FROM attendance_adjustment WHERE attendance_record_id = $1',
                [day6Record.id],
              )
              expect(repairAdjustments).toHaveLength(1)
              expect(repairAdjustments[0]).toMatchObject({ kind: 'repair', reason_code_id: reasonCodeId })
              const detailAfterRepair = await centralAgent.get(`/api/attendance/${day6Record.id}`)
              expect(detailAfterRepair.status, detailAfterRepair.text).toBe(200)
              expect(detailAfterRepair.body.adjustments).toHaveLength(1)
              expect(detailAfterRepair.body.adjustments[0]).toMatchObject({
                kind: 'repair', from_seconds: { seconds: repairAdjustments[0]?.from_seconds },
                to_seconds: { seconds: repairAdjustments[0]?.to_seconds },
              })
              const gridAfterRepair = await centralAgent.get('/api/attendance/grid')
                .query({ department: contract.departmentId, period: JULY })
              expect(gridAfterRepair.status, gridAfterRepair.text).toBe(200)
              const gridCell = (gridAfterRepair.body as GridResponse).groups.flatMap((group) => group.rows)
                .find((row) => row.employment_contract_id === contract.contractId)?.cells[10]
              expect(gridCell?.adjusted).toBe(true)
              const { rows: payableAfterRepair } = await ownerPool().query<{
                device_seconds: number; payable_seconds: number
              }>('SELECT device_seconds, payable_seconds FROM attendance_record WHERE id = $1', [day6Record.id])
              expect(payableAfterRepair[0]?.device_seconds).toBe(8 * 3600 + 5 * 60)
              expect(payableAfterRepair[0]?.payable_seconds).toBe(8 * 3600 + 5 * 60)

              // ---- THE WEEK'S OWN CAPTURE, all seven days, ONE ordered array — "then the
              // whole week syncs" (gate.md:69), no second delivery pretending to model the
              // day-4 restart (see the header). ----
              const inAt = '08:00'
              const outAt = '16:00'
              const eightHourSeconds = expectedDurationSeconds(
                ammanInstant(day1, inAt),
                ammanInstant(day1, outAt),
              )

              const commandDay1 = manualEntryCommand({
                key: KEY_DAY1,
                contractId: contract.contractId,
                entryDate: day1,
                capturedAt: ammanInstant(day1, '17:00'),
                referenceSliceId: freshSlice.id,
                inAt,
                outAt,
                acceptedSuggestion: false,
                suggestedSeconds: null,
                reasonCodeId,
              })
              const commandDay2 = manualEntryCommand({
                key: KEY_DAY2,
                contractId: contract.contractId,
                entryDate: day2,
                capturedAt: ammanInstant(day2, '17:00'),
                referenceSliceId: freshSlice.id,
                inAt,
                outAt,
                acceptedSuggestion: false,
                suggestedSeconds: null,
                reasonCodeId,
              })
              // Day 3 alone uses a DIFFERENT span (07:30-16:45, 9h15m) rather than the
              // shared 08:00-16:00 every other ordinary day below sends. `seedRosterCoverFixture`
              // above seeds the whole month at a flat 8h, so if a server derived
              // `device_seconds` from the ROSTER instead of from the command's own `in_at`/
              // `out_at`, day 1/2/4/5/7 (all 08:00-16:00, matching the roster exactly) could
              // not tell the two mechanisms apart — day 3's mismatched span is what forces
              // them to disagree, and the read-back assertion below checks it separately.
              const day3InAt = '07:30'
              const day3OutAt = '16:45'
              const day3DurationSeconds = expectedDurationSeconds(
                ammanInstant(day3, day3InAt),
                ammanInstant(day3, day3OutAt),
              )
              const commandDay3 = manualEntryCommand({
                key: KEY_DAY3,
                contractId: contract.contractId,
                entryDate: day3,
                capturedAt: ammanInstant(day3, '17:00'),
                referenceSliceId: freshSlice.id,
                inAt: day3InAt,
                outAt: day3OutAt,
                acceptedSuggestion: false,
                suggestedSeconds: null,
                reasonCodeId,
              })
              // Day 4 — the day after the restart, and the ordinary side of the day-5
              // contrast: `accepted_suggestion: true` against the STILL-FRESH slice.
              const commandDay4 = manualEntryCommand({
                key: KEY_DAY4,
                contractId: contract.contractId,
                entryDate: day4,
                capturedAt: ammanInstant(day4, '17:00'),
                referenceSliceId: freshSlice.id,
                inAt,
                outAt,
                acceptedSuggestion: true,
                suggestedSeconds: eightHourSeconds,
              })
              // Day 5 — the same acceptance, against the DELIBERATELY STALE slice.
              const commandDay5 = manualEntryCommand({
                key: KEY_DAY5,
                contractId: contract.contractId,
                entryDate: day5,
                capturedAt: ammanInstant(day5, '17:00'),
                referenceSliceId: staleSlice.id,
                inAt,
                outAt,
                acceptedSuggestion: true,
                suggestedSeconds: eightHourSeconds,
                reasonCodeId,
              })
              // Day 6 — the away tablet's OWN guess at the correction, captured while it
              // still believed `version: 1` (it never learned of the central edit).
              // Deliberately DIFFERENT clock times from the central edit's, so a diff
              // against the record afterward is unambiguous about which one survived.
              const commandDay6 = correctionCommand({
                key: KEY_DAY6,
                attendanceRecordId: day6Record.id,
                capturedAt: ammanInstant(day6Date, '18:00'),
                referenceSliceId: freshSlice.id,
                inAt: '08:00',
                outAt: '16:30',
                expectedVersion: 1,
                reasonCodeId,
              })
              const commandDay7 = manualEntryCommand({
                key: KEY_DAY7,
                contractId: contract.contractId,
                entryDate: day7,
                capturedAt: ammanInstant(day7, '17:00'),
                referenceSliceId: freshSlice.id,
                inAt,
                outAt,
                acceptedSuggestion: false,
                suggestedSeconds: null,
                reasonCodeId,
              })

              const weekKeys = [
                KEY_DAY1,
                KEY_DAY2,
                KEY_DAY3,
                KEY_DAY4,
                KEY_DAY5,
                KEY_DAY6,
                KEY_DAY7,
              ]
              const weekRequestBody: SyncOutboxInput = {
                device_client_id: awayTablet.id,
                commands: [
                  commandDay1,
                  commandDay2,
                  commandDay3,
                  commandDay4,
                  commandDay5,
                  commandDay6,
                  commandDay7,
                ],
              }

              const awayAgent: Agent = (await app.asStaff()).agent
              const weekResponse = await awayAgent.post('/api/sync/outbox').send(weekRequestBody)
              assertSanity(weekResponse, [404, 201])
              expect(
                weekResponse.status,
                `the week's own batch creates six records, so — by the 201-when-created / ` +
                  `200-when-not convention sync-replay-idempotent.spec.ts states — this is ` +
                  `201: got ${weekResponse.status}`,
              ).toBe(201)

              const weekBody = weekResponse.body as SyncOutboxReplayResponse
              expect(
                Array.isArray(weekBody),
                'PD-159/R-24 — a SyncOutboxReplayResponse OBJECT, never the bare array ' +
                  "spec.md:455's prose still shows",
              ).toBe(false)
              expect(
                Object.keys(weekBody).toSorted(),
                'sync.ts:622-641 — exactly these six fields',
              ).toEqual(['device_client_id', 'rows', 'synced_at', 'total_row_count', 'totals', 'trace_id'])
              expect(weekBody.device_client_id).toBe(awayTablet.id)
              expect(
                weekBody.rows,
                'CONVENTIONS §4:76 — a batch that answers with one aggregate "ok" is the ' +
                  'named defect; seven commands sent, seven receipts back',
              ).toHaveLength(7)
              expect(
                weekBody.rows.map((row) => row.idempotency_key),
                'sync.ts:537-541 — commands apply in order, and the order is the array\'s',
              ).toEqual(weekKeys)
              expect(weekBody.total_row_count, 'INV-9 — over the whole batch sent').toBe(7)
              expect(typeof weekBody.trace_id, 'CONVENTIONS §4:74').toBe('string')
              expect(weekBody.trace_id).toBeTruthy()

              // ---- THE CONSERVATION LAW, on the response's own totals — the header's
              // centre: captures_in = applied + conflicted + rejected, with no residue. ----
              const expectedTotals: Record<SyncResult, number> = {
                applied: 6,
                duplicate: 0,
                conflict_queued: 1,
                rejected: 0,
              }
              expect(
                weekBody.totals,
                'six ordinary/degraded captures apply, one (day 6) conflicts, none is ' +
                  'rejected — 6 + 1 + 0 = 7, the number of commands sent',
              ).toEqual(expectedTotals)
              expect(
                Object.values(expectedTotals).reduce((sum, n) => sum + n, 0),
                'the identity itself, not only the object it is built from',
              ).toBe(weekBody.total_row_count)
              // A fifth SyncResult added to enums.ts would be a compile error on
              // `expectedTotals` above; this additionally confirms all four SYNC_RESULTS
              // keys are present on the wire, not only the non-zero ones.
              expect(Object.keys(weekBody.totals).toSorted()).toEqual([...SYNC_RESULTS].toSorted())

              // ---- PER-DAY RECEIPTS: six applied naming their own record, day 6 alone
              // conflicted and naming none. ----
              const [rowDay1, rowDay2, rowDay3, rowDay4, rowDay5, rowDay6, rowDay7] = weekBody.rows
              for (const [label, row] of [
                ['day 1', rowDay1],
                ['day 2', rowDay2],
                ['day 3', rowDay3],
                ['day 4', rowDay4],
                ['day 5', rowDay5],
                ['day 7', rowDay7],
              ] as const) {
                expect(row, `${label}'s row must exist`).toBeDefined()
                if (!row) continue
                expect(row.result, `${label} did not apply`).toBe('applied')
                expect(typeof row.record_id, `${label} named no record`).toBe('string')
                expect(row.conflict_item_id, `${label} is not a conflict`).toBeUndefined()
              }
              expect(rowDay6, "day 6's row must exist").toBeDefined()
              if (!rowDay6) return
              expect(
                rowDay6.result,
                'the away tablet\'s own version (1) no longer matches the record\'s (2) — ' +
                  'PD-156/R-43\'s conflict, never a false green on payable_seconds',
              ).toBe('conflict_queued')
              expect(
                rowDay6.record_id,
                'sync_outbox_receipt_conflict_applied_nothing (0305:198-199) — a conflict ' +
                  'applies NOTHING, so it names no record on the wire',
              ).toBeUndefined()
              expect(
                typeof rowDay6.conflict_item_id,
                'a conflict names the review-queue item holding it',
              ).toBe('string')
              const conflictItemId = rowDay6.conflict_item_id
              if (typeof conflictItemId !== 'string') return

              const recordIds = [rowDay1, rowDay2, rowDay3, rowDay4, rowDay5, rowDay7].map(
                (row) => row?.record_id,
              )
              expect(
                new Set(recordIds).size,
                'six days, six distinct NEW records — never merged, never reused',
              ).toBe(6)

              // ---- DAY 4 vs DAY 5 — READ BACK, never taken from the reply (the outbox
              // response carries no record fields at all, `sync.ts:595-604`). The pair
              // that makes "stale, not merely manual" checkable. ----
              const { rows: sixNewRecords } = await ownerPool().query<{
                entry_date: string
                device_seconds: number
                source_flag: SourceFlag
                stale_reference: boolean
                captured_offline: boolean
                reference_slice_id: string | null
              }>(
                `SELECT entry_date::text AS entry_date, device_seconds, source_flag,
                        stale_reference, captured_offline, reference_slice_id
                   FROM attendance_record
                  WHERE employment_contract_id = $1
                    AND entry_date = ANY($2::date[])`,
                [contract.contractId, [day1, day2, day3, day4, day5, day7]],
              )
              expect(sixNewRecords, 'six new records, one per non-day-6 date').toHaveLength(6)
              const byDate = new Map(sixNewRecords.map((row) => [row.entry_date, row]))

              // Day 3 expects its OWN 9h15m span, never `eightHourSeconds` — see the
              // comment above `commandDay3` for why day 3 alone carries a different span.
              const expectedDeviceSecondsByDate = new Map([
                [day1, eightHourSeconds],
                [day2, eightHourSeconds],
                [day3, day3DurationSeconds],
                [day4, eightHourSeconds],
                [day5, eightHourSeconds],
                [day7, eightHourSeconds],
              ])

              for (const date of [day1, day2, day3, day4, day5, day7]) {
                const row = byDate.get(date)
                expect(row, `no attendance_record for ${date}`).toBeDefined()
                if (!row) continue
                expect(row.device_seconds, `${date}'s device_seconds`).toBe(
                  expectedDeviceSecondsByDate.get(date),
                )
                expect(
                  row.captured_offline,
                  `${date} was created through the offline sync path`,
                ).toBe(true)
              }

              const day4Row = byDate.get(day4)
              const day5Row = byDate.get(day5)
              expect(day4Row).toBeDefined()
              expect(day5Row).toBeDefined()
              if (!day4Row || !day5Row) return

              expect(
                day4Row.source_flag,
                "day 4 accepted the suggestion against a FRESH slice — record.ts:293-299 " +
                  "maps that to 'مقترح'",
              ).toBe('مقترح')
              expect(day4Row.stale_reference, 'day 4 is inside the staleness window').toBe(false)
              expect(day4Row.reference_slice_id).toBe(freshSlice.id)

              expect(
                day5Row.source_flag,
                'day 5 ALSO sent accepted_suggestion: true — the ONLY difference from ' +
                  "day 4 is the slice's age. Getting 'يدوي' here and 'مقترح' on day 4 is " +
                  'what proves the degrade is driven by staleness and not merely by the ' +
                  "from-to shape (an ordinary from-to day is 'يدوي' regardless, which is " +
                  'why days 1-3 and 7 are not asserted on this field at all)',
              ).toBe('يدوي')
              expect(
                day5Row.stale_reference,
                'the slice day 5 was captured against is ~30 days old, past the 7-day window',
              ).toBe(true)
              expect(day5Row.reference_slice_id).toBe(staleSlice.id)

              // ---- DAY 6 — the second half of the conservation law: zero SILENTLY
              // OVERWRITTEN. The record must carry the CENTRAL edit's times, never the
              // away tablet's own (rejected) guess. ----
              const { rows: day6Rows } = await ownerPool().query<{
                version: number
                in_at: Date
                out_at: Date
              }>(
                `SELECT ar.version, pp.in_at, pp.out_at
                   FROM attendance_record ar
                   JOIN punch_pair pp
                     ON pp.employment_contract_id = ar.employment_contract_id
                    AND pp.entry_date = ar.entry_date
                    AND pp.superseded_by_pair_id IS NULL
                    AND pp.held_by_item_id IS NULL
                    AND pp.out_at IS NOT NULL
                  WHERE ar.id = $1
                  ORDER BY pp.in_at`,
                [day6Record.id],
              )
              const day6After = day6Rows[0]
              expect(day6After, 'day 6 record must still exist').toBeDefined()
              if (!day6After) return
              expect(
                day6After.version,
                'the away tablet\'s conflicting command applied NOTHING — version stays at ' +
                  "the central edit's 2, it does not advance to 3",
              ).toBe(2)
              expect(
                day6After.in_at.getTime(),
                "the CENTRAL edit's in_at survives — not the away tablet's rejected 08:00",
              ).toBe(new Date(ammanInstant(day6Date, centralInAt)).getTime())
              expect(
                day6After.out_at.getTime(),
                "the CENTRAL edit's out_at survives — not the away tablet's rejected 16:30",
              ).toBe(new Date(ammanInstant(day6Date, centralOutAt)).getTime())

              const { rows: conflictItemRows } = await ownerPool().query<{
                kind: string
                status: string
                subject_ref: { idempotency_key?: string }
              }>('SELECT kind, status, subject_ref FROM review_queue_item WHERE id = $1', [
                conflictItemId,
              ])
              const conflictItem = conflictItemRows[0]
              expect(conflictItem, 'the conflict_item_id must name a real review_queue_item').toBeDefined()
              if (!conflictItem) return
              expect(conflictItem.kind, 'queue.ts:144 — sync_conflict\'s own kind').toBe('sync_conflict')
              expect(
                conflictItem.status,
                'a fresh conflict is open — nobody has resolved it (sync-conflict-never-lww ' +
                  'owns the resolution path)',
              ).toBe('open')
              expect(
                conflictItem.subject_ref.idempotency_key,
                'queue.ts:144 — sync_conflict is keyed by the COMMAND\'s own key, not the record',
              ).toBe(KEY_DAY6)

              // ---- attendance_record COUNT for this contract: six new + the one that was
              // already there = seven, never eight (the away tablet's conflict wrote no
              // eighth row) and never six (day 6's own pre-existing row is not lost). ----
              const { rows: countRows } = await ownerPool().query<{ n: string }>(
                'SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1',
                [contract.contractId],
              )
              expect(
                countRows[0]?.n,
                'six fresh creates plus the one pre-existing day-6 record — never eight, ' +
                  'never six',
              ).toBe('7')

              // ---- THE CONSERVATION LAW AGAIN, independently, over the STORED receipts —
              // not trusting the HTTP reply alone. `sync_outbox_receipt.result` for an
              // ALREADY-APPLIED command never reads back as 'duplicate' (0305's own table
              // comment: "returns its FIRST receipt with result = duplicate" describes the
              // REPLY, not the stored row — 'duplicate' is never a value this query can see). ----
              const { rows: receipts } = await ownerPool().query<{
                idempotency_key: string
                result: SyncResult
                applied_at: Date | null
                attendance_record_id: string | null
                conflict_queue_item_id: string | null
                rejection_reason: string | null
              }>(
                `SELECT idempotency_key, result, applied_at, attendance_record_id,
                        conflict_queue_item_id, rejection_reason
                   FROM sync_outbox_receipt
                  WHERE idempotency_key = ANY($1::text[])`,
                [weekKeys],
              )
              expect(
                receipts,
                'every one of the seven captures has EXACTLY one stored receipt, forever ' +
                  '(idempotency_key is the PRIMARY KEY, 0305:171) — nothing lost, nothing ' +
                  'duplicated into a second row',
              ).toHaveLength(7)

              const tally: Record<SyncResult, number> = {
                applied: 0,
                duplicate: 0,
                conflict_queued: 0,
                rejected: 0,
              }
              for (const receipt of receipts) tally[receipt.result] += 1
              expect(
                tally.duplicate,
                "a STORED receipt is never 'duplicate' — that is a REPLY descriptor for a " +
                  'later resend, and this file never resends anything (0305\'s own table ' +
                  'comment)',
              ).toBe(0)
              expect(tally, 'the ledger and the reply must agree').toEqual(expectedTotals)
              expect(
                tally.applied + tally.conflict_queued + tally.rejected,
                'THE LAW ITSELF: captures_in (7) = applied + conflicted + rejected, no residue',
              ).toBe(weekKeys.length)

              const day6Receipt = receipts.find((r) => r.idempotency_key === KEY_DAY6)
              expect(day6Receipt, "day 6's own receipt must exist").toBeDefined()
              if (!day6Receipt) return
              expect(day6Receipt.result).toBe('conflict_queued')
              expect(
                day6Receipt.applied_at,
                'sync_outbox_receipt_applied_has_time (0305:190-191) — a conflict has no ' +
                  'applied_at',
              ).toBeNull()
              expect(
                day6Receipt.attendance_record_id,
                'sync_outbox_receipt_conflict_applied_nothing (0305:198-199)',
              ).toBeNull()
              expect(day6Receipt.conflict_queue_item_id).toBe(conflictItemId)
            },
          )
        },
      )
    },
  )
})
