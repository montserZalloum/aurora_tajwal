import { ulid } from 'ulid'
import { assertAttendanceDayNotClientFinal } from '../../../kernel/approval/index.js'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type AdjustRecordInput,
  type ManualEntryInput,
  type SegmentOrigin,
  type SourceFlag,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import { attendanceRecordWriteHooks } from '../records/write-hooks.js'
import { withAttendanceSheetChangeBatch, type WorkflowEditAudit } from '../records/sheet-change-hooks.js'
import { createPayableService } from '../records.factories.js'
import { segmentOrigin, originToSourceFlag } from '../segments/origin.js'
import { entryDateForSegment } from '../segments/entry-date.js'
import { composeSegmentInput, type ComposedSegment } from '../segments/segment-compose.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { recomputeReattributionShell } from '../records/reattribution-shell.js'

/**
 * P3-T13 owns this file, and it lives HERE rather than in `surfaces/sync` for one reason:
 * `attendance_record` is this module's table.
 *
 * THE PROBLEM THIS SEAM EXISTS TO PREVENT. `syncCommandSchema`'s `manual_entry` payload IS
 * `manualEntrySchema` and its `adjustment` payload IS `adjustRecordSchema` — the very
 * inputs `GridService.manualEntry` and `GridService.adjust` take online
 * (`packages/contracts/src/attendance/sync.ts`). So the offline replay and the online grid
 * write the same row from the same payload, and if the replay composed that row inside
 * `surfaces/sync`, this system would have TWO writers of money-bearing attendance hours —
 * «a second place for «a 12-hour shift suggests 12, not 8» to be lost», which is the
 * argument `sync.ts` itself makes one file away about the suggestion.
 *
 * WHY IT IS DECLARED NOW, BY THE ORCHESTRATOR, AND NOT LEFT TO WHICHEVER LANE ARRIVES.
 * P3-T13 is dispatched in sub-wave B and P3-T11 in sub-wave C, so the offline path is
 * written FIRST. `operations/rostering`'s `suggestedSeconds` is the precedent: phase 2 owed
 * phase 3 a day-grain read rather than letting phase 3 write «the fourth implementation of
 * the override-first precedence» (P3-T00b, PD-118). This is the same move one module over.
 *
 * WHAT P3-T13 MAY AND MAY NOT CHANGE. It MAY widen `OfflineCaptureContext` and refine the
 * return shapes — it is writing the only caller and the orchestrator is not — and it must
 * REPORT the final signature. It may NOT move the write into `surfaces/sync`, and it may
 * not duplicate the composition anywhere else. P3-T11's brief will say: build
 * `GridService.manualEntry` and `.adjust` ON these, not beside them.
 *
 * THE FINAL SIGNATURES, AS LANDED (reported per the brief's own instruction):
 *   `applyOfflineManualEntry` returns `{ recordId, punchPairId, personId, siteId,
 *   departmentId }` — WIDENED from `{ recordId, punchPairId }` because the caller
 *   (`surfaces/sync/sync.service.ts`) needs the person/site/department to raise a
 *   `stale_reference_disagreement` review-queue item through the shared seam
 *   (`raiseQueueItems`) without a second round trip to `employment_contract`.
 *   `applyOfflineAdjustment` originally returned only `{ recordId }` — it implements only
 *   the FROM-TO correction (`in_at`/`out_at`, PD-108's same from-to synthesis), updating the
 *   effective segment and `device_seconds` together.
 *
 *   REWORK, review round (PD-180 permits widening `OfflineCaptureContext` and requires
 *   reporting the final shape): it now ALSO carries `legalEntityId` — the device's OWN
 *   `legal_entity_id` (`sync_device_client.legal_entity_id`, 0305:108), resolved by the
 *   caller through the SAME `scopedByLegalEntity` read that already resolves everything
 *   else about the device. Every offline INSERT this file makes (`attendance_record`, both
 *   `punch_pair`s) now binds it explicitly instead of letting the column DEFAULT
 *   (`default_legal_entity_id()`) silently supply it — this file was the only writer in
 *   `api/src` still relying on that default — and the two reads keyed by a caller-supplied
 *   id (`employment_contract` in `applyOfflineManualEntry`, `attendance_record` in
 *   `applyOfflineAdjustment`) now filter on it too, closing the hole where a device in one
 *   legal entity could read or rewrite another entity's row by naming its id.
 *
 *   REWORK, review round — THE `to_seconds` COMMENT BELOW WAS FALSE AND IS CORRECTED (item
 *   7b): `sync-conflict-never-lww.spec.ts` DOES send an `adjustment` with `to_seconds`
 *   through the outbox. It never reaches the throw a few lines down because
 *   `sync.service.ts`'s `processAdjustment` now intercepts EVERY `to_seconds` adjustment
 *   before calling this function at all (item 1c's first enumerated deterministic
 *   refusal) — that fixture's central edit sends it down the version-conflict branch
 *   first, one fixture line away from this file's own throw either way. The throw below is
 *   KEPT, unchanged, as a defense-in-depth guard for a caller this function does not have
 *   yet: P3-T11's online `GridService.adjust`, briefed to build ON this function, may reach
 *   it directly without going through `sync.service.ts`'s pre-check at all, and the
 *   payable-layer restriction this throw protects (`attendance_payable_only_by_layer()`,
 *   0301) is a property of THIS FUNCTION, not of the sync surface calling it — moving the
 *   guard up and deleting it from here would leave a future direct caller unprotected.
 *
 * This shared writer returns ids and adjustment metadata; the online grid service owns
 * the `AttendanceWriteResult` projection. PD-619 gives from-to repairs a neutral
 * adjustment row. Its `from_seconds` and `to_seconds` are the post-repair running base
 * from the payable layer, so the history marker is present without a second payable delta.
 *
 * REWORK, review round (item 5) — `audit_event`. Neither function used to write one, despite
 * this file's OWN doc comment above (`captured_at`/`synced_at`: "the audit event records
 * both") and the contract's «the audit event records both [instants]» promising it exists.
 * Both now write ONE `audit_event` per applied command, INSIDE the same transaction
 * (`createAuditWriter().write()` joins the ambient one via `inTransaction`'s own
 * `AsyncLocalStorage`, so it commits atomically with the record and the receipt) —
 * `entityType: 'attendance_record'`, `action: 'create'` for the manual entry, `'update'`
 * for the adjustment WITH a real before-image, so the hours a correction replaced are
 * recoverable. Not written for a `sync_conflict` (nothing here applies) — the review-queue
 * item IS that record (0302's own `raiseQueueItems`, not this file's business).
 *
 * REWORK, P3-T11b (PD-180/PD-206/PD-207) — WIDENED AGAIN, the online caller this file's own
 * header invited. `OfflineCaptureContext` is now a DISCRIMINATED UNION on `channel` rather
 * than an optional `origin` flag (PD-206's own refutation of the flag shape: making
 * `deviceClientId`/`referenceSliceId`/`staleReference` optional would unenforce the one
 * guarantee the type exists to make — PD-181's staleness rule is computed from
 * `referenceSliceId`, which an online write has none of). `capturedAt`/`legalEntityId` stay
 * common to both arms — nothing about either was the reason a flag would have failed, so
 * neither needed widening — and `grid/manual-entry.service.ts` (P3-T11b, online) is now the
 * second caller beside `surfaces/sync/sync.service.ts` (offline), which gains the one word
 * `channel: 'offline'` in its own two context literals.
 *
 * Both functions below derive `captured_offline`/`reference_slice_id`/`stale_reference` from
 * `offline.channel` rather than from the individual fields directly — `channel === 'offline'`
 * is now the single source of truth for which of those three columns apply, matching PD-206's
 * own reasoning that the channel already lives in those columns and never in `pairing_method`.
 * Online writes `captured_offline = false`, `reference_slice_id = null`,
 * `stale_reference = false`, and bind the caller's own `capturedAt` to BOTH `captured_at` and
 * `synced_at` (PD-206: "online writes `captured_at = synced_at = now()`") — the online caller
 * sets `capturedAt` to its own request-time `now()`, so the two columns land on the same
 * instant without this file needing a second SQL shape for `synced_at`.
 *
 * `pairing_method` changes from `'offline'` to `'manual'` in both `punch_pair` INSERTs
 * (PD-206): `'manual'` is the value `0300:386-388` actually defines ("no events, in_at/out_at
 * typed by a supervisor"), which is equally true on both channels, and the channel is already
 * carried by the three columns above — never by `pairing_method`.
 *
 * The legacy sync-only `seconds` body never reaches this writer: sync parks it as a
 * `sync_conflict`. `accepted_suggestion` decides the segment origin and record `source_flag`.
 */
export type OfflineCaptureContext =
  | {
      channel: 'offline'
      /** `sync_device_client.id` — the tablet. It is also where `legal_entity_id` comes from
       *  (`0305:108`), which is the one NOT NULL a hand-rolled offline INSERT has no other
       *  source for. */
      deviceClientId: string
      /** `sync_device_client.legal_entity_id`, resolved by the caller (review round, item 2) —
       *  bound explicitly on every INSERT this file makes and used to scope every read keyed by
       *  a caller-supplied id, so a device in one legal entity cannot read or rewrite another
       *  entity's row by naming it. */
      legalEntityId: string
      /** The slice the device captured against. Names the instant its knowledge stopped, and is
       *  the only input staleness re-validation and conflict detection have. */
      referenceSliceId: string
      /** The command's own `captured_at` — when the supervisor typed it, not when the tablet
       *  found a network. Both instants land on the record (§1.2) and the audit event records
       *  both; `synced_at` is the server's own now and is NOT this value. */
      capturedAt: string
      /** `attendance_record.stale_reference`. Computed by the caller from
       *  `capturedAt - slice.generated_at` against `legal_entity.sync_staleness_window_days`,
       *  never from `now()` — a `now()` reading makes every offline record stale merely by
       *  sitting in a batch waiting for a connection, which is the condition the whole design
       *  exists to tolerate. */
      staleReference: boolean
      workflowEdit?: WorkflowEditAudit
    }
  | {
      channel: 'online'
      legalEntityId: string
      /** Origin shown to reviewers; the persistence channel remains online. */
      provenance?: 'grid' | 'paste' | 'timesheet_import'
      /** Optional upload row carried into the same attendance audit event. */
      importAudit?: { importId: string; rowNo: number }
      /** The caller's own request-time `now()` — bound to BOTH `captured_at` and `synced_at`
       *  (PD-206), since an online write has no tablet capture instant distinct from the
       *  server's own. */
      capturedAt: string
      workflowEdit?: WorkflowEditAudit
    }

export type OfflineManualEntryResult = {
  recordId: string
  punchPairId: string | null
  personId: string
  siteId: string
  departmentId: string | null
}

export type OfflineAdjustmentResult = {
  recordId: string
  adjustmentId: string
  adjustmentAt: Date
  adjustmentSeconds: number
}

/** §7.2's fixed offset. Jordan abolished the seasonal clock change in October 2022 and has
 *  run permanent UTC+3 since (the SAME reading `test/fixtures/corpus/index.ts`'s own
 *  `ammanInstant` and `db/seed/p3/month.ts`'s use), so composing a wall-clock instant needs
 *  no timezone-database read. THE ONE PLACE THIS FILE COMPOSES AN ASIA/AMMAN INSTANT — both
 *  functions below call it, never a second hand-rolled offset (CONVENTIONS §3). */
const AMMAN_OFFSET_HOURS = 3

function ammanInstant(date: string, time: string): string {
  return `${date}T${time}:00+0${AMMAN_OFFSET_HOURS}:00`
}

/** `yyyy-MM-dd` + one calendar day, via `Date.UTC`'s own month/day normalisation — never
 *  hand-rolled month-end arithmetic. Used only to find the OUT day of a shift that crosses
 *  midnight (`out_at` clock ≤ `in_at` clock). */
function addOneDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + 1))
  const yyyy = String(next.getUTCFullYear()).padStart(4, '0')
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(next.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/**
 * Composes a from-to entry's two instants and its EXACT device seconds (FR-ATT-14: never
 * rounded, and never a second hand-computed way — `punch_pair_duration_is_exact`, 0300,
 * computes the identical difference in SQL). `out_at`'s clock reading earlier than or equal
 * to `in_at`'s means the shift crossed midnight (18:00 → 06:00); the schema refuses
 * `in_at === out_at` upstream, so "earlier than or equal to" here only ever means "earlier".
 */
/** Exported for `grid/paste.service.ts` (PD-272): ONE midnight-crossing computation, not two. */
export function composeFromTo(
  entryDate: string,
  inTime: string,
  outTime: string,
): { inAt: string; outAt: string; deviceSeconds: number } {
  const inAt = ammanInstant(entryDate, inTime)
  const outDate = outTime <= inTime ? addOneDay(entryDate) : entryDate
  const outAt = ammanInstant(outDate, outTime)
  const deviceSeconds = Math.round((Date.parse(outAt) - Date.parse(inAt)) / 1000)
  return { inAt, outAt, deviceSeconds }
}

type ContractRow = {
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  workPackageId: string | null
}

/** Item 2: scoped to the device's OWN legal entity — a bare `WHERE id = $1` would let a
 *  device in one entity name another entity's contract and capture attendance against it. */
async function selectContract(tx: Tx, contractId: string, legalEntityId: string): Promise<ContractRow> {
  const { rows } = await tx.query<{
    id: string
    person_id: string
    site_id: string
    department_id: string | null
    work_package_id: string | null
  }>(
    `SELECT id, person_id, site_id, department_id, work_package_id
       FROM employment_contract WHERE id = $1 AND legal_entity_id = $2`,
    [contractId, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`applyOfflineManualEntry: employment_contract ${contractId} does not exist`)
  return {
    id: row.id,
    personId: row.person_id,
    siteId: row.site_id,
    departmentId: row.department_id,
    workPackageId: row.work_package_id,
  }
}

/**
 * RE-012/PD-565 + classification freshness (30 Sep 2026) — the offline replay arm refuses
 * attendance inputs in either frozen status before writing. The online arm keeps its own
 * contract-keyed call to the same shared helper because module boundaries forbid importing
 * the grid implementation here.
 */
async function assertPeriodOpenForDepartmentDay(
  tx: Tx,
  departmentId: string | null,
  entryDate: string,
): Promise<void> {
  if (departmentId === null) return
  await assertNoFrozenPeriod(tx, { departmentIds: [departmentId], from: entryDate, to: entryDate })
}

/** The same check, keyed by contract rather than department — `applyOfflineAdjustment`
 *  loads an EXISTING record and already has `employment_contract_id` on hand, not a
 *  department id, so it joins the one hop `money/payroll/close/lock.ts`'s own lock does. */
async function assertPeriodOpenForContractDay(tx: Tx, contractId: string, entryDate: string): Promise<void> {
  await assertNoFrozenPeriod(tx, { contractIds: [contractId], from: entryDate, to: entryDate })
}

/**
 * Applies a replayed `manual_entry`: composes the two Asia/Amman instants from the payload's
 * `entry_date` + times (an 18:00→06:00 entry rolls the out-instant to the next day),
 * synthesises the PD-108 `punch_pair` that a from-to entry owes, and writes the
 * `attendance_record` with `device_seconds` EXACT — never rounded, integer seconds only
 * (CONVENTIONS §2/§3), no JavaScript arithmetic on a `Money`/`Hours` value anywhere in this
 * path (there is none to have: durations are integer seconds until they reach an edge that
 * needs `Hours`, and this function never reaches one).
 *
 * `source_flag` IS NOT A CONSTANT ON THIS PATH (constraint 11). It is `'مقترح'` when the
 * payload accepted the suggestion against a FRESH slice, and `'يدوي'` otherwise — INCLUDING
 * every stale capture, whatever the payload says. The client does not get to assert its own
 * freshness.
 *
 * A NEW ROW'S PAYABLE_SECONDS IS INSERTED AS THE LITERAL `0` (PD-13/constraint 13):
 * `attendance_payable_only_by_layer()` (0301) raises `restrict_violation` on any INSERT
 * outside the payable layer with a non-zero value, and 0 is explicitly allowed by that
 * trigger's own comment. The insert relies on 0301's DEFAULT version 1; reviving a retained
 * shell updates that row and increments its version once.
 *
 * Writes the attendance-record `audit_event` in the SAME transaction as the record and its
 * `punch_pair`: `create` for a first capture and `update` when reviving a retained shell.
 */
export async function applyOfflineManualEntry(
  input: ManualEntryInput,
  offline: OfflineCaptureContext,
  ctx: WriteContext,
): Promise<OfflineManualEntryResult> {
  return inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    {
      legalEntityId: offline.legalEntityId,
      actorId: ctx.actorId,
      source: ctx.actorId ? 'user' : 'job',
      reasonCodeId: input.reason_code_id ?? null,
      workflowEdit: offline.workflowEdit ?? null,
    },
    async () => {
    const contract = await selectContract(tx, input.contract_id, offline.legalEntityId)
    // RE-012/PD-565: refused up front, before any write.
    await assertPeriodOpenForDepartmentDay(tx, contract.departmentId, input.entry_date)
    if (contract.departmentId) await assertAttendanceDayNotClientFinal(tx, {
      legalEntityId: offline.legalEntityId,
      departmentId: contract.departmentId,
      date: input.entry_date,
    })

    let punchPairId: string | null = null
    let deviceSeconds: number
    let segmentClocks: Array<{ in_at: string; out_at: string }> = []
    // PD-206: the channel lives in these three columns, never in `pairing_method`.
    const capturedOffline = offline.channel === 'offline'
    const referenceSliceId = offline.channel === 'offline' ? offline.referenceSliceId : null
    const staleReference = offline.channel === 'offline' ? offline.staleReference : false
    // PD-673 D2 / R1, WS-B: ONE answer to «did this supervisor type these clocks, or ACCEPT
    // what the roster proposed?», computed BEFORE the pair insert because the pair's
    // `origin` is written from it. It was previously computed further down, as part of the
    // record's `source_flag`; the two are the same question asked at two grains (a segment's
    // origin, a record's rollup), so they are derived from one value here instead of being
    // re-decided. A STALE reference cannot have accepted anything, which is why the
    // `!staleReference` half is not optional.
    const acceptedSuggestion = !staleReference && input.accepted_suggestion === true
    const { rows: shellRows } = await tx.query<{
      id: string
      device_seconds: number
      payable_seconds: number
      source_flag: SourceFlag
      punch_pair_id: string | null
      version: number
      captured_at: Date | string
      synced_at: Date | string | null
      captured_offline: boolean
      reference_slice_id: string | null
      stale_reference: boolean
    }>(
      `SELECT id, device_seconds, payable_seconds, source_flag, punch_pair_id, version,
              captured_at, synced_at, captured_offline, reference_slice_id, stale_reference
         FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date
          AND legal_entity_id = $3 AND voided_by_reattribution
        FOR UPDATE`,
      [contract.id, input.entry_date, offline.legalEntityId],
    )
    const shell = shellRows[0] ?? null

    if (input.segments !== undefined) {
      // WS-D §16 / D7: the SEGMENT arm. `n` segments on ONE contract-day = ONE record, and
      // each is its own `punch_pair` — which is what makes a split shift two rows of evidence
      // rather than one number a supervisor folded by hand.
      //
      // EVERY SEGMENT IS ASKED THE GROUPING QUESTION, and a disagreement is refused WITH THE
      // SEGMENT NAMED. A 24 h coverage capture and a night shift's second half both compose to
      // an IN that lands on the NEXT calendar date, and the roster window is what pulls them
      // back to the day that opened. A segment no window claims would land on its own IN date,
      // so a caller who typed a half that belongs to the NEXT day would silently get two
      // records — the exact split §13 forbids. Naming the index is what makes that a
      // correctable answer rather than a mystery.
      // THE SEGMENTS ARE WRITTEN IN THE ORDER THEY WERE TYPED, each one asking the grouping
      // question AFTER the one before it is on the stream. That order is load-bearing rather
      // than incidental: `entryDateForSegment` reads `currentTx()`, so rule 2 — «a check-in
      // close enough behind the previous segment's exit joins THAT segment's day» — sees the
      // `22:00 → 02:00` half already written when the `03:00⁺¹ → 06:00` half is asked. Compose
      // them all first and rule 2 would have nothing to join to, and the second half of every
      // night shift would land on its own IN date and be refused as belonging to the next day.
      //
      // The origin is DECIDED ONCE for the whole set (D2): a supervisor who accepted the
      // roster's proposal accepted it for the day, so a split shift accepted as a whole is
      // `roster_suggestion_accepted` on both halves, and a typed one is `supervisor_typed` on
      // both. What the roster PROPOSED rides on each row so the audit trail can compare the
      // accepted day against it after the fact (1150's acceptance columns).
      const pairIds: string[] = []
      const composedSegments: ComposedSegment[] = []
      for (let i = 0; i < input.segments.length; i += 1) {
        const segment = input.segments[i]!
        const composed = composeSegmentInput(input.entry_date, segment)
        const grouping = await entryDateForSegment({ inAt: composed.inAt, personId: contract.personId })
        if (grouping.entryDate && grouping.entryDate !== input.entry_date) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: `القطعة ${i + 1} تنتمي إلى تاريخ ${grouping.entryDate} لا إلى ${input.entry_date}`,
            messageEn:
              `segment ${i} composes to ${grouping.entryDate}, not the requested entry_date ` +
              `${input.entry_date} — every segment of one call belongs to the requested contract-day`,
            details: {
              segment_index: i,
              segment,
              segment_entry_date: grouping.entryDate,
              entry_date: input.entry_date,
              grouping_basis: grouping.basis,
            },
          })
        }
        composedSegments.push(composed)
        segmentClocks.push({ in_at: composed.inAt, out_at: composed.outAt })

        const pairId = ulid()
        pairIds.push(pairId)
        await tx.query(
          `INSERT INTO punch_pair
             (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
              origin, confidence, person_id, employment_contract_id, created_by,
              accepted_by, accepted_at, suggested_in_at, suggested_out_at)
           VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::date, $6, 'manual', $10,
                   'manual', $7, $8, $9, $9, now(), $11, $12)`,
          [
            pairId,
            offline.legalEntityId,
            composed.inAt,
            composed.outAt,
            input.entry_date,
            composed.deviceSeconds,
            contract.personId,
            contract.id,
            ctx.actorId,
            segmentOrigin('manual', acceptedSuggestion ? 'مقترح' : 'يدوي'),
            acceptedSuggestion ? composed.inAt : null,
            acceptedSuggestion ? composed.outAt : null,
          ],
        )
      }

      // The record is the ROLLUP (D7): the sum of its segments, never a separately-typed
      // total that could disagree with them. `punch_pair_id` points at the FIRST pair — the day
      // has many segments and that column can only name one.
      deviceSeconds = composedSegments.reduce((sum, s) => sum + s.deviceSeconds, 0)
      punchPairId = pairIds[0] ?? null
    } else if (input.in_at !== undefined && input.out_at !== undefined) {
      let composed = composeFromTo(input.entry_date, input.in_at, input.out_at)
      // §16 (item 8): the typed segment's DAY is the grouping rule's answer, not the day the
      // supervisor happened to open the dialog on. A `22:00` IN whose typed OUT is `06:00`
      // belongs to the roster day the window opened even when the dialog was opened for the
      // next day, and a segment typed after midnight inside that window JOINS the roster day
      // rather than opening a second one — which is what makes a T-6 completion of the same
      // night and this typed segment agree on `entry_date` instead of splitting one shift
      // across two records.
      //
      // RECOMPOSING IS LOAD-BEARING. `composeFromTo` reads `out_at` RELATIVE to the day, so a
      // `06:00` OUT is "next day" against 2026-08-02 and "same day" against 2026-08-01. When
      // the rule moves the segment back one day, the clocks are re-resolved against that day so
      // the supervisor's typed `22:00 → 06:00` keeps meaning the night they typed, instead of
      // silently collapsing into a 8-hour same-day shift.
      const grouping = await entryDateForSegment({ inAt: composed.inAt, personId: contract.personId })
      const segmentEntryDate = grouping.entryDate
      if (segmentEntryDate && segmentEntryDate !== input.entry_date) {
        composed = composeFromTo(segmentEntryDate, input.in_at, input.out_at)
      }
      segmentClocks = [{ in_at: composed.inAt, out_at: composed.outAt }]
      deviceSeconds = composed.deviceSeconds

      punchPairId = ulid()
      await tx.query(
        // D2 (item 6): the origin of this row is ALWAYS one of the two human origins —
        // `roster_suggestion_accepted` when the supervisor pressed «قبول», `supervisor_typed`
        // when they typed the clocks — so `accepted_by`/`accepted_at` are written
        // unconditionally, once WS-F arms 1150's `punch_pair_acceptance_is_recorded` for the
        // cut-over day. `suggested_in_at`/`suggested_out_at` carry WHAT THE ROSTER PROPOSED:
        // on an accepted suggestion they are the same clocks (acceptance requires the
        // submitted segment to EQUAL the server's fresh suggestion), and on a typed write they
        // stay NULL rather than claiming typed times were ever proposed.
        `INSERT INTO punch_pair
           (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
            origin, confidence, person_id, employment_contract_id, created_by,
            accepted_by, accepted_at, suggested_in_at, suggested_out_at)
         VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::date, $6, 'manual', $10,
                 'manual', $7, $8, $9, $9, now(), $11, $12)`,
        [
          punchPairId,
          offline.legalEntityId,
          composed.inAt,
          composed.outAt,
          input.entry_date,
          deviceSeconds,
          contract.personId,
          contract.id,
          ctx.actorId,
          segmentOrigin('manual', acceptedSuggestion ? 'مقترح' : 'يدوي'),
          acceptedSuggestion ? composed.inAt : null,
          acceptedSuggestion ? composed.outAt : null,
        ],
      )
    } else {
      // manualEntrySchema's superRefine guarantees exactly one of the two shapes.
      throw new Error(
        'applyOfflineManualEntry: manualEntrySchema guarantees segments xor in_at/out_at',
      )
    }

    const sourceFlag: SourceFlag = acceptedSuggestion ? 'مقترح' : 'يدوي'
    // D8: the online arm has no tablet capture instant distinct from the server's own — bind
    // the SAME value to both columns rather than letting `synced_at` read a second, separately
    // taken `now()` that could land a hair after `captured_at`. The offline arm keeps
    // `synced_at = now()` (`syncedAtOverride` null there, so `COALESCE` falls through).
    const syncedAtOverride = offline.channel === 'online' ? offline.capturedAt : null

    const { rows: reasonRows } = input.reason_code_id
      ? await tx.query<{ name_ar: string }>(
          'SELECT name_ar FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
          [input.reason_code_id, offline.legalEntityId],
        )
      : { rows: [] as { name_ar: string }[] }
    const auditReason = input.note?.trim() || reasonRows[0]?.name_ar || ctx.reason || null

    const recordId = shell?.id ?? ulid()
    if (shell) {
      // Manual POST and offline replay share this composer. Both revive the retained record
      // key, preserving the new segment origin (including an accepted roster suggestion).
      await tx.query(
        `UPDATE attendance_record
            SET site_id = $2, department_id = $3, work_package_id = $4,
                device_seconds = $5, source_flag = $6, punch_pair_id = $7,
                captured_at = $8::timestamptz,
                synced_at = COALESCE($9::timestamptz, now()),
                captured_offline = $10, reference_slice_id = $11, stale_reference = $12,
                version = version + 1
          WHERE id = $1 AND legal_entity_id = $13`,
        [
          shell.id, contract.siteId, contract.departmentId, contract.workPackageId,
          deviceSeconds, sourceFlag, punchPairId, offline.capturedAt, syncedAtOverride,
          capturedOffline, referenceSliceId, staleReference, offline.legalEntityId,
        ],
      )
    } else {
      await tx.query(
        `INSERT INTO attendance_record
           (id, legal_entity_id, person_id, employment_contract_id, site_id, department_id,
            work_package_id, entry_date, device_seconds, payable_seconds, source_flag,
            punch_pair_id, captured_at, synced_at, captured_offline, reference_slice_id,
            stale_reference, created_by)
         VALUES ($1, $2, $3, $4, $5, $6,
                 $7, $8::date, $9, 0, $10, $11,
                 $12::timestamptz, COALESCE($17::timestamptz, now()), $13, $14, $15,
                 $16)`,
        [
          recordId,
          offline.legalEntityId,
          contract.personId,
          contract.id,
          contract.siteId,
          contract.departmentId,
          contract.workPackageId,
          input.entry_date,
          deviceSeconds,
          sourceFlag,
          punchPairId,
          offline.capturedAt,
          capturedOffline,
          referenceSliceId,
          staleReference,
          ctx.actorId,
          syncedAtOverride,
        ],
      )
    }

    await recomputeReattributionShell(tx, recordId)

    // PD-110 allows a zero capture INSERT. Offline replay computes its payable amount before
    // the audit image; an online shell revival does the same so its update image includes the
    // adjustments that re-apply to returned attendance.
    const offlinePayable = offline.channel === 'offline' || shell
      ? await createPayableService().payable(recordId)
      : null

    // Item 5: one audit event, INSIDE this transaction, so it commits atomically with the
    // record and its punch_pair. Reviving a shell is an UPDATE of its retained contract-day
    // key; a first capture remains a CREATE.
    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: offline.legalEntityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'attendance_record',
      entityId: recordId,
      action: shell ? 'update' : 'create',
      before: shell ? {
        id: shell.id,
        device_seconds: shell.device_seconds,
        payable_seconds: shell.payable_seconds,
        source_flag: shell.source_flag,
        punch_pair_id: shell.punch_pair_id,
        captured_at: shell.captured_at,
        synced_at: shell.synced_at,
        captured_offline: shell.captured_offline,
        reference_slice_id: shell.reference_slice_id,
        stale_reference: shell.stale_reference,
        voided_by_reattribution: true,
        version: shell.version,
      } : null,
      after: {
        id: recordId,
        legal_entity_id: offline.legalEntityId,
        person_id: contract.personId,
        employment_contract_id: contract.id,
        site_id: contract.siteId,
        department_id: contract.departmentId,
        work_package_id: contract.workPackageId,
        entry_date: input.entry_date,
        device_seconds: deviceSeconds,
        payable_seconds: offlinePayable?.payable_seconds.seconds ?? 0,
        source_flag: sourceFlag,
        punch_pair_id: punchPairId,
        voided_by_reattribution: false,
        segments: segmentClocks,
        captured_at: offline.capturedAt,
        captured_offline: capturedOffline,
        reference_slice_id: referenceSliceId,
        stale_reference: staleReference,
        channel: offline.channel === 'offline' ? 'offline' : (offline.provenance ?? 'grid'),
        ...(offline.channel === 'online' && offline.importAudit
          ? { import_id: offline.importAudit.importId, row_no: offline.importAudit.rowNo }
          : {}),
        ...(offline.workflowEdit
          ? { workflow_edit: {
              instance_id: offline.workflowEdit.instanceId,
              cycle: offline.workflowEdit.cycle,
              ...(offline.workflowEdit.actingForUserId
                ? { acting_for_user_id: offline.workflowEdit.actingForUserId }
                : {}),
            } }
          : {}),
      },
      reason: auditReason,
      reasonCodeId: input.reason_code_id ?? null,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    // The online caller recomputes payable before its hook. Replay must do the same inside
    // this transaction or classification sees the zero allowed by PD-110 on INSERT.
    if (offline.channel === 'offline') {
      await attendanceRecordWriteHooks.run({
        tx,
        legalEntityId: offline.legalEntityId,
        attendanceRecordIds: [recordId],
        ctx,
      })
    }

    return {
      recordId,
      punchPairId,
      personId: contract.personId,
      siteId: contract.siteId,
      departmentId: contract.departmentId,
    }
    },
  ))
}
type AdjustmentBeforeRow = {
  entry_date: string
  person_id: string
  employment_contract_id: string
  device_seconds: number
  punch_pair_id: string | null
  /** NULL on a MANUAL pair (PD-108/PD-206 — no events behind it); non-null on a
   *  DEVICE-derived one. Decides whether a second from-to correction reuses the standing
   *  manual pair in place or leaves a device pair untouched and mints a new one (D5). */
  in_event_id: string | null
  version: number
}

/**
 * Applies a replayed `adjustment` to an existing record.
 *
 * THE VERSION CHECK IS NOT HERE. `payload.expected_version` versus the row's `version` is
 * the conflict rule, and a conflict means the command is NOT APPLIED at all — receipt
 * `conflict_queued`, `applied_at` and `attendance_record_id` null, and a `sync_conflict`
 * review-queue item holding both versions. That decision belongs to the replay, before this
 * is called; by the time it is called the command has already won.
 *
 * ONLY THE FROM-TO CORRECTION IS IMPLEMENTED (`in_at`/`out_at`) — PD-108's same synthesis a
 * `manual_entry` owes, landing on the effective segment and `device_seconds`, so a genuine
 * central correction still moves `version` by exactly one. The `to_seconds` shape (a bare payable target) THROWS: moving
 * `payable_seconds` past 0301's `attendance_payable_only_by_layer()` guard is the ONE thing
 * reserved for the payable layer (`operations/attendance/index.ts`'s own `PayableService`
 * doc). See this file's own header (item 7b) for the corrected claim about which spec sends
 * this shape and why the throw below is kept even though `sync.service.ts` now intercepts
 * it first on the actual sync path.
 *
 * Reads a REAL before-image (item 5's own requirement — the hours a correction replaces
 * must be recoverable) in the same read that also scopes the record to the device's legal
 * entity (item 2), then writes ONE `audit_event` (`action: 'update'`) after the UPDATE, in
 * the same transaction as the `punch_pair` and the record write.
 *
 * REWORK, P3-T11b review round (D5/D5b, PD-256). A SECOND from-to correction used to always
 * mint a new `punch_pair`, leaving the first one an ORPHAN no reader ever revisits
 * (`record-upsert.ts`/`payable.service.ts` both key off `attendance_record`'s current
 * `punch_pair_id`, never a history of them) and, when the standing pair was itself
 * MANUAL, raising `punch_pair_one_manual_per_person_start` (`0300:370-372`) — a 23505 on the
 * very correction meant to fix an earlier one. The standing pair's `in_event_id` decides:
 * NULL (a manual pair — PD-108/PD-206, no events behind it) is UPDATED in place
 * (`punch_pair` carries an unrestricted `GRANT ... UPDATE`, `0002:41,:47` — only `punch_event`
 * and `attendance_adjustment` have that revoked) so `attendance_record.punch_pair_id` keeps
 * pointing at the same row. A non-reuse update is only allowed when the day has no effective
 * device/device_repaired segment: R7 makes replacing that evidence a T-6 act, so this path
 * cannot mint a manual pair that supersedes it. The segment row is the sole source of interval
 * facts. No duplicate clock values are written to `attendance_record`.
 */
/**
 * D2's `accepted_by` is a FK to `user_account(id)` (migration 1150), so a job/queue actor —
 * an offline replay, a sweep, a badge reprocess, a seeded test actor — must never be written
 * into it verbatim: the insert dies on `punch_pair_accepted_by_fkey` (23503). `created_by` is
 * plain TEXT (`0300:338`) and keeps the raw actor, so the audit trail is unchanged.
 *
 * A missing `user_account` row is not converted into an accepting user. The active segment
 * trigger refuses typed segments without an authenticated accepting user.
 */
async function resolveAcceptingUser(tx: Tx, actorId: string | null | undefined): Promise<string | null> {
  if (!actorId) return null
  const { rows } = await tx.query<{ id: string }>('SELECT id FROM user_account WHERE id = $1', [actorId])
  return rows[0]?.id ?? null
}

export async function applyOfflineAdjustment(
  recordId: string,
  input: AdjustRecordInput,
  offline: OfflineCaptureContext,
  ctx: WriteContext,
): Promise<OfflineAdjustmentResult> {
  return inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    {
      legalEntityId: offline.legalEntityId,
      actorId: ctx.actorId,
      source: ctx.actorId ? 'user' : 'job',
      reasonCodeId: input.reason_code_id,
      workflowEdit: offline.workflowEdit ?? null,
    },
    async () => {
    // PD-673 R8 / WS-F: THE PAYABLE-TARGET ARM IS GONE. `adjustRecordSchema` no longer
    // carries `to_seconds`, so this function only ever re-times a day. The old guard that
    // refused `to_seconds` here is gone with it: an offline command that carried one is now
    // refused where it is PARSED (`adjustRecordSyncSchema` accepts it only so the sync route
    // can raise that command's own `rejected` receipt instead of failing the whole batch).
    if (input.in_at === undefined || input.out_at === undefined) {
      // adjustRecordSchema's superRefine guarantees in_at and out_at together.
      throw new Error(
        'applyOfflineAdjustment: adjustRecordSchema guarantees in_at and out_at',
      )
    }

    const { rows } = await tx.query<AdjustmentBeforeRow>(
      `SELECT ar.entry_date::text AS entry_date, ar.person_id, ar.employment_contract_id,
              ar.device_seconds, ar.punch_pair_id, ar.version, pp.in_event_id
         FROM attendance_record ar
         LEFT JOIN punch_pair pp ON pp.id = ar.punch_pair_id
        WHERE ar.id = $1 AND ar.legal_entity_id = $2`,
      [recordId, offline.legalEntityId],
    )
    const before = rows[0]
    if (!before) throw new Error(`applyOfflineAdjustment: attendance_record ${recordId} does not exist`)
    // RE-012/PD-565: refused up front, before any write.
    await assertPeriodOpenForContractDay(tx, before.employment_contract_id, before.entry_date)
    const { rows: departmentRows } = await tx.query<{ department_id: string | null }>(
      'SELECT department_id FROM employment_contract WHERE id = $1 AND legal_entity_id = $2',
      [before.employment_contract_id, offline.legalEntityId],
    )
    if (departmentRows[0]?.department_id) await assertAttendanceDayNotClientFinal(tx, {
      legalEntityId: offline.legalEntityId,
      departmentId: departmentRows[0].department_id!,
      date: before.entry_date,
    })

    const composed = composeFromTo(before.entry_date, input.in_at, input.out_at)
    const reuseExistingPair = before.punch_pair_id !== null && before.in_event_id === null
    if (!reuseExistingPair) {
      const { rows: deviceRows } = await tx.query<{
        id: string
        origin: SegmentOrigin
        record_id: string | null
      }>(
        `SELECT pp.id, pp.origin, ar.id AS record_id
           FROM punch_pair pp
           LEFT JOIN attendance_record ar
             ON ar.person_id = pp.person_id
            AND ar.employment_contract_id = pp.employment_contract_id
            AND ar.entry_date = pp.entry_date
            AND NOT ar.voided_by_reattribution
          WHERE pp.person_id = $1 AND pp.employment_contract_id = $2
            AND pp.entry_date = $3::date
            AND pp.origin IN ('device', 'device_repaired')
            AND ${effectiveSegmentPredicateForDay('pp')}
          ORDER BY pp.in_at, pp.id
          LIMIT 1`,
        [before.person_id, before.employment_contract_id, before.entry_date],
      )
      const device = deviceRows[0]
      if (device) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.DeviceSegmentExists,
          status: 409,
          messageAr: 'يوجد حضور من الجهاز لهذا اليوم — استخدم T-6',
          messageEn:
            `from-to adjustment cannot supersede effective device segment ${device.id}; ` +
            'R7 reserves that repair for T-6',
          details: {
            attendance_record_id: device.record_id,
            punch_pair_id: device.id,
            other_segment_origin: device.origin,
          },
        })
      }
    }
    const { rows: reasonRows } = await tx.query<{ name_ar: string }>(
      'SELECT name_ar FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
      [input.reason_code_id, offline.legalEntityId],
    )
    const auditReason = input.note?.trim() || reasonRows[0]?.name_ar || ctx.reason || null

    // D5: the standing pair is REUSED, in place, only when it is itself a MANUAL one
    // (`in_event_id IS NULL`) — a device pair is real punch evidence and is never mutated or
    // deleted (INV-10). Reusing avoids BOTH the orphan a second from-to correction used to
    // leave behind and `punch_pair_one_manual_per_person_start`'s 23505 (`0300:370-372`) when
    // the standing pair was already manual.
    // A machine replay has no `user_account`, and `accepted_by` is a FK to one.
    const acceptingUser = await resolveAcceptingUser(tx, ctx.actorId)
    let punchPairId: string
    if (reuseExistingPair && before.punch_pair_id !== null) {
      punchPairId = before.punch_pair_id
      await tx.query(
        // R5 / PD-673 (item 7): the deferral comment that used to sit here is now RESOLVED.
        // A from-to that lands on an ACCEPTED SUGGESTION is no longer a silent time change:
        // the segment becomes `supervisor_typed` (the supervisor asserted times that differ
        // from what the roster proposed) and `suggested_in_at`/`suggested_out_at` are PINNED to
        // what was accepted, BEFORE `in_at`/`out_at` move — that second pair is the only place
        // the difference stays readable, which is the whole reason it exists.
        //
        // `suggested_in_at`/`suggested_out_at` are pinned ONLY when the segment being edited
        // was an ACCEPTED SUGGESTION — that is the one case where the roster proposed something
        // and the supervisor is now asserting different clocks, and pinning is what keeps that
        // difference readable. A pair that was `supervisor_typed` all along had nothing
        // proposed, so the columns are set back to NULL rather than back-filling the pre-edit
        // clocks and inventing a proposal that never happened.
        `UPDATE punch_pair
            SET in_at = $2::timestamptz, out_at = $3::timestamptz, duration_seconds = $4,
                reason_code_id = $5, note = $6,
                origin = $8, accepted_by = $9, accepted_at = now(),
                version = version + 1,
                suggested_in_at = CASE WHEN punch_pair.origin = 'roster_suggestion_accepted'
                  THEN COALESCE(punch_pair.suggested_in_at, punch_pair.in_at) ELSE NULL END,
                suggested_out_at = CASE WHEN punch_pair.origin = 'roster_suggestion_accepted'
                  THEN COALESCE(punch_pair.suggested_out_at, punch_pair.out_at) ELSE NULL END
          WHERE id = $1 AND legal_entity_id = $7`,
        [
          punchPairId,
          composed.inAt,
          composed.outAt,
          composed.deviceSeconds,
          input.reason_code_id,
          input.note,
          offline.legalEntityId,
          segmentOrigin('manual', 'يدوي'),
          acceptingUser,
        ],
      )
      // The record's source badge is folded into the one final attendance_record UPDATE below.
      // A same-duration retime still explicitly bumps version there, including when source was
      // already يدوي and both rollup identifiers stay unchanged.
    } else {
      punchPairId = ulid()
      // PD-673 R1 / WS-B: a from-to correction is a supervisor TYPING two clocks, so its
      // origin is `supervisor_typed`. There is deliberately no accepted-suggestion arm here:
      // accepting a roster suggestion is a different act with a different endpoint
      // (`accepted_suggestion` on the create path above), and conflating the two is exactly
      // the D2 confusion the origin column exists to end — the WS-A witness records that a
      // from-to carrying `accepted_suggestion: true` lands `يدوي` today, and it still does.
      const origin = segmentOrigin('manual', 'يدوي')
      await tx.query(
        // D2 (item 6): a fresh from-to pair is `supervisor_typed`, so it carries the same
        // acceptance audit the reuse path does — `accepted_by` is the acting user, and
        // `suggested_in_at`/`suggested_out_at` stay NULL because nothing was ever proposed
        // here. This is what 1150's `punch_pair_acceptance_is_recorded` will demand from the
        // cut-over day on.
        `INSERT INTO punch_pair
           (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
            origin, confidence, person_id, employment_contract_id, reason_code_id, note, created_by,
            accepted_by, accepted_at)
         VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::date, $6, 'manual', $12,
                 'manual', $7, $8, $9, $10, $11, $13, now())`,
        [
          punchPairId,
          offline.legalEntityId,
          composed.inAt,
          composed.outAt,
          before.entry_date,
          composed.deviceSeconds,
          before.person_id,
          before.employment_contract_id,
          input.reason_code_id,
          input.note,
          ctx.actorId,
          origin,
          acceptingUser,
        ],
      )
      // A from-to correction replaces the effective day span. Keep its earlier pairs and
      // their immutable punch events as evidence, but remove them from payable day reads.
      // The record's punch_pair_id can be NULL for an imported device day, so key by day.
      //
      // `held_by_item_id IS NULL` IS LOAD-BEARING AND NEW. R7 makes superseding DEVICE
      // evidence a T-6 act only, and a held segment IS device evidence under review: a
      // from-to that superseded it would resolve the conflict by the back door — the ticket
      // would stay open forever pointing at a pair that is no longer effective, and the
      // reviewer would be asked to adjudicate something already undone. A HELD pair is also
      // invisible to every reader, so leaving it un-superseded changes no hour; it only keeps
      // «keep approved» honest, where the device segment «stays held and visible» (§15.3).
      await tx.query(
        `UPDATE punch_pair
            SET superseded_by_pair_id = $1, version = version + 1
          WHERE person_id = $2 AND employment_contract_id = $3 AND entry_date = $4::date
            AND id <> $1 AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL`,
        [punchPairId, before.person_id, before.employment_contract_id, before.entry_date],
      )
    }

    // The effective segment pointer and device total move in one attendance-record update;
    // interval clocks remain on punch_pair. The payable layer recomputes its derived column.
    await tx.query(
      `UPDATE attendance_record
          SET device_seconds = $2, punch_pair_id = $3, source_flag = $4,
              version = version + 1
        WHERE id = $1 AND legal_entity_id = $5`,
      [recordId, composed.deviceSeconds, punchPairId,
        originToSourceFlag([segmentOrigin('manual', 'يدوي')]), offline.legalEntityId],
    )
    await recomputeReattributionShell(tx, recordId)

    // PD-619: the pair/record already changed the payable base. This history row records
    // the human repair for T-1/T-8 with zero additional fold delta, so it cannot pay the
    // corrected interval twice. The audit below retains the before/after clock instants.
    const corrected = await createPayableService().payable(recordId)
    const runningSeconds = corrected.adjustments.at(-1)?.running_seconds.seconds ?? corrected.rounding.to.seconds
    const adjustmentId = ulid()
    const { rows: adjustmentRows } = await tx.query<{ at: Date }>(
      `INSERT INTO attendance_adjustment
         (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note,
          override_id, actor_id)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8)
       RETURNING at`,
      [adjustmentId, recordId, input.kind, runningSeconds, input.reason_code_id,
        input.note, input.override_id, ctx.actorId],
    )
    const adjustmentAt = adjustmentRows[0]?.at
    if (!adjustmentAt) throw new Error('applyOfflineAdjustment: inserted adjustment has no at')

    // Item 5: one audit event, INSIDE this transaction, with a REAL before-image — the
    // three columns this UPDATE actually moves, so the hours the correction replaced are
    // recoverable, plus the identity/version context that makes the row findable.
    await createAuditWriter().write({
      actorId: ctx.actorId,
      legalEntityId: offline.legalEntityId,
      actorRole: ctx.actorRole,
      realm: ctx.realm,
      entityType: 'attendance_record',
      entityId: recordId,
      action: 'update',
      before: {
        entry_date: before.entry_date,
        device_seconds: before.device_seconds,
        punch_pair_id: before.punch_pair_id,
        version: before.version,
      },
      after: {
        entry_date: before.entry_date,
        segment: { in_at: composed.inAt, out_at: composed.outAt },
        device_seconds: composed.deviceSeconds,
        punch_pair_id: punchPairId,
        version: before.version + 1,
        channel: offline.channel === 'offline' ? 'offline' : (offline.provenance ?? 'grid'),
        ...(offline.channel === 'online' && offline.importAudit
          ? { import_id: offline.importAudit.importId, row_no: offline.importAudit.rowNo }
          : {}),
        ...(offline.workflowEdit
          ? { workflow_edit: {
              instance_id: offline.workflowEdit.instanceId,
              cycle: offline.workflowEdit.cycle,
              ...(offline.workflowEdit.actingForUserId
                ? { acting_for_user_id: offline.workflowEdit.actingForUserId }
                : {}),
            } }
          : {}),
      },
      reason: auditReason,
      reasonCodeId: input.reason_code_id,
      ip: ctx.ip ?? null,
      station: ctx.station ?? null,
      requestId: ctx.requestId,
    })

    // A from-to correction changes device_seconds. Recompute payable before the hook,
    // exactly as the online PUT does, while the replay transaction is still ambient.
    if (offline.channel === 'offline') {
      await createPayableService().payable(recordId)
      await attendanceRecordWriteHooks.run({
        tx,
        legalEntityId: offline.legalEntityId,
        attendanceRecordIds: [recordId],
        ctx,
      })
    }

    return { recordId, adjustmentId, adjustmentAt, adjustmentSeconds: runningSeconds }
    },
  ))
}
