import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type PutRecordSegmentsInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { assertAttendanceDayNotClientFinal } from '../../../kernel/approval/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import { type ScopeContext } from '../../../kernel/iam/index.js'
import { authorizeWorkflowEdit, workflowEditAuditBlock } from '../workflow-edit-authority.js'
import { withAttendanceSheetChangeBatch } from '../records/sheet-change-hooks.js'
import { attendanceRecordWriteHooks } from '../records/write-hooks.js'
import { createPayableService } from '../records/payable.service.js'
import { recomputeReattributionShell } from '../records/reattribution-shell.js'
import { effectiveSegmentPredicateForDay } from './effective-segments.js'
import { effectiveSegmentsOverlappingInterval } from './conflict-resolution.service.js'
import { entryDateForSegment } from './entry-date.js'
import { composeSegmentInput, type ComposedSegment } from './segment-compose.js'

/**
 * `PUT /attendance/{id}/segments` (WS-D) — the ONE act that changes WHICH SEGMENTS a day holds,
 * for a day that already has a record.
 *
 * **THE CREATE ARM CANNOT DO THIS, AND THAT IS WHY IT EXISTS.** `POST /attendance/manual`
 * opens a day, and the one-record-per-contract-day key (`0301:99`) means a second call on the
 * same day is a 409 pointing at `PUT /attendance/{id}`. Before WS-D that `PUT` could only carry
 * a `to_seconds` number, so «this day is really a split shift» had nowhere to go: a supervisor
 * with a device afternoon and a missing morning had to fold the two into one figure by hand,
 * losing the fact that there were two shifts in it.
 *
 * **IT REPLACES, IT NEVER DELETES.** The typed segments standing are SUPERSEDED (R2), not
 * removed, so the evidence a supervisor typed once and then corrected stays readable forever —
 * a number that vanishes on a second edit is a number nobody can defend three months later.
 *
 * **DEVICE SEGMENTS ARE NOT ITS SUBJECT.** R7/PD-256 amended: superseding device evidence is a
 * T-6 act and only a T-6 act. So a device segment is refused here with the same
 * `DeviceSegmentExists` 409 the create arm raises, naming T-6 as the move — this endpoint never
 * quietly reinterprets a badge punch as something a person typed.
 *
 * **WHAT IT DOES ENABLE IS A MIXED-ORIGIN DAY.** A device afternoon standing untouched beside a
 * typed morning is the legitimate «the device failed for two hours» case, and this is the act
 * that makes it expressible without a second record.
 */
export type PutRecordSegmentsResult = {
  record: {
    id: string
    entry_date: string
    device_seconds: number
    payable_seconds: number
    version: number
  }
  /** The segments this write put standing, and the typed ones it superseded. */
  segments: { added: string[]; superseded: string[] }
}

type RecordRow = {
  person_id: string
  employment_contract_id: string
  entry_date: string
  version: number
  department_id: string | null
}

type DaySegmentRow = {
  id: string
  in_at: Date
  out_at: Date | null
  origin: string
  duration_seconds: number | null
}

export async function putRecordSegments(
  recordId: string,
  input: PutRecordSegmentsInput,
  writeCtx: WriteContext,
  legalEntityId: string,
  /**
   * PD-654: the request's scopes. The writer asks «may this principal make this edit, and under
   * whose authority?» ITSELF rather than trusting a caller, for two reasons.
   *
   * First, the route guard above this is COARSE on purpose — `@RequirePermission('attendance
   * .adjustment.create', 'workflow.approval.act')` admits either code, because a returned station
   * holder holds the act permission and a supervisor holds the attendance one, and refusing either
   * would refuse both. What that guard cannot do is the second half: `workflow.approval.act` is
   * not a licence to edit EVERY day, it is a licence to act on the sheets in front of you, and
   * `mayEditViaWorkflow` is what narrows it to the contract-days this principal actually holds a
   * returned instance for. Main got that narrowing from `GridService.adjust`'s `authorizeManualEdit`;
   * WS-D1 dropped the call and left only the coarse guard, so any holder of the act permission
   * could rewrite any day's segments.
   *
   * Second, a check that lives in a CALLER is a check the next caller forgets: this function is
   * reached from the paste apply and from the timesheet import as well as from the route, and the
   * route was never the only door. Authorization belongs to the act, not to the way in.
   */
  scope: ScopeContext,
  options: { deferWriteHooks?: boolean } = {},
): Promise<PutRecordSegmentsResult> {
  return inTransaction((tx) =>
    withAttendanceSheetChangeBatch(
      tx,
      { legalEntityId, actorId: writeCtx.actorId, source: 'user', reasonCodeId: input.reason_code_id },
      async () => {
        const { rows } = await tx.query<RecordRow>(
          `SELECT person_id, employment_contract_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
                  version, department_id
             FROM attendance_record
            WHERE id = $1 AND legal_entity_id = $2`,
          [recordId, legalEntityId],
        )
        const before = rows[0]
        if (!before) throw new Error(`attendance_record ${recordId} does not exist`)
        if (before.department_id !== null) await assertAttendanceDayNotClientFinal(tx, {
          legalEntityId,
          departmentId: before.department_id,
          date: before.entry_date,
        })

        // PD-654, asked BEFORE anything is written and refused with main's own 403. See `scope`.
        const grant = await authorizeWorkflowEdit({
          tx,
          principal: scope.principal,
          permissionCode: 'attendance.adjustment.create',
          legalEntityId,
          contractId: before.employment_contract_id,
          entryDate: before.entry_date,
          actorId: writeCtx.actorId,
          realm: writeCtx.realm,
        })

        // §2.15, and NOT OPTIONAL. The record now carries a SEGMENT SET, so two supervisors
        // editing the same day is the ordinary collision, not an exotic one — and the loser must
        // be told rather than silently overwriting the winner's split shift.
        if (before.version !== input.expected_version) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.AttendanceRecordVersionConflict,
            status: 409,
            messageAr: `تغيّر السجل إلى نسخة ${before.version} بينما كان الطلب على أساس ${input.expected_version}`,
            messageEn:
              `attendance_record ${recordId} is at version ${before.version}, expected ${input.expected_version}`,
            details: {
              attendance_record_id: recordId,
              expected_version: input.expected_version,
              current_version: before.version,
            },
          })
        }

        if (before.department_id !== null) {
          await assertNoFrozenPeriod(tx, {
            departmentIds: [before.department_id],
            from: before.entry_date,
            to: before.entry_date,
          })
        }

        // Every effective segment on the day, both origins. The DEVICE ones are here to be
        // refused against, not superseded (R7); the TYPED ones are the subject.
        const { rows: daySegments } = await tx.query<DaySegmentRow>(
          `SELECT id, in_at, out_at, origin, duration_seconds
             FROM punch_pair
            WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
              AND ${effectiveSegmentPredicateForDay('punch_pair')}
            ORDER BY in_at`,
          [before.person_id, before.employment_contract_id, before.entry_date],
        )

        // Compose first, so a request that is refused names the SEGMENT rather than the day.
        const composed: ComposedSegment[] = []
        for (let i = 0; i < input.segments.length; i += 1) {
          const segment = input.segments[i]!
          const c = composeSegmentInput(before.entry_date, segment)
          const grouping = await entryDateForSegment({ inAt: c.inAt, personId: before.person_id })
          if (grouping.entryDate && grouping.entryDate !== before.entry_date) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed,
              status: 422,
              messageAr: `القطعة ${i + 1} تنتمي إلى تاريخ ${grouping.entryDate} لا إلى ${before.entry_date}`,
              messageEn:
                `segment ${i} composes to ${grouping.entryDate}, not the record's entry_date ` +
                `${before.entry_date} — a record's segments all belong to its own day`,
              details: {
                segment_index: i,
                segment,
                segment_entry_date: grouping.entryDate,
                entry_date: before.entry_date,
                grouping_basis: grouping.basis,
              },
            })
          }
          composed.push(c)
        }

        // R7/PD-256: a device segment is NOT a correction target here. Touching one is refused
        // with the 409 that names T-6, which is the ONE act that may supersede device evidence.
        // Checked per segment so the refusal can say WHICH one, and it runs before the
        // evidence arithmetic below so the more specific refusal wins.
        const deviceSegments = daySegments.filter((row) => row.origin === 'device' || row.origin === 'device_repaired')
        for (let i = 0; i < composed.length; i += 1) {
          const c = composed[i]!
          const clash = deviceSegments.find(
            (row) => row.out_at !== null && Date.parse(c.inAt) < row.out_at.getTime() && row.in_at.getTime() < Date.parse(c.outAt),
          )
          if (!clash) continue
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DeviceSegmentExists,
            status: 409,
            messageAr: 'يوجد حضور من الجهاز لهذا الوقت — استخدم T-6',
            messageEn:
              `segment ${i} of the request covers ${c.inAt} → ${c.outAt}, which overlaps device ` +
              `evidence (punch_pair ${clash.id}, ${clash.origin}). Superseding device evidence is a ` +
              `T-6 act — use POST /punches/pairs/${clash.id}/replace.`,
            details: {
              attendance_record_id: recordId,
              segment_index: i,
              punch_pair_id: clash.id,
              other_segment_origin: clash.origin,
              requested_interval: { in_at: c.inAt, out_at: c.outAt },
              other_interval: { in_at: clash.in_at.toISOString(), out_at: clash.out_at?.toISOString() ?? null },
            },
          })
        }

        // R8: typed hours may not be LENGTHENED past what the evidence covers. A day whose
        // device segment is the whole of its evidence cannot be turned into a longer day by
        // typing — the extra hours are a discretion (BR-16, with its ceiling and its note), not
        // a correction. Measured against the device seconds standing, which is the base a
        // raise is judged on at every origin.
        const deviceSeconds = deviceSegments.reduce(
          (sum, row) => sum + (row.duration_seconds ?? 0),
          0,
        )
        const requestedSeconds = composed.reduce((sum, c) => sum + c.deviceSeconds, 0)
        if (deviceSegments.length > 0 && requestedSeconds > deviceSeconds) {
          const excess = requestedSeconds - deviceSeconds
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.SegmentExceedsEvidence,
            status: 422,
            messageAr: 'لا يمكن تمديد الدوام بعد أوقات البصمة — الزيادة تُسجَّل كتعديل تقديري',
            messageEn:
              `the requested typed segments total ${requestedSeconds}s, above the ${deviceSeconds}s ` +
              `of device evidence standing on ${before.entry_date}. Lengthening past the evidence is ` +
              `an adjustment, not a correction — post a discretion, which carries the BR-16 ceiling and a note.`,
            details: {
              attendance_record_id: recordId,
              evidence_seconds: { seconds: deviceSeconds },
              requested_seconds: { seconds: requestedSeconds },
              excess_seconds: { seconds: excess },
            },
          })
        }

        // Supersede the TYPED set only, then write the replacement. The old rows stay as
        // evidence with `superseded_by_pair_id` pointing here (R2).
        //
        // **THE ORDER IS THE POINT, AND THE DATABASE ENFORCES IT.** `1150` rebinds
        // `punch_pair_one_manual_per_person_start` to `(person_id, entry_date, in_at) WHERE …
        // AND superseded_by_pair_id IS NULL`, precisely so a correction of a typed segment may
        // reuse its start instant. That only works if the old row is RETIRED first: a new
        // 08:00 segment inserted while the old 08:00 segment is still standing is a second
        // claim on the same start, and the index refuses it as a 23505 before this endpoint can
        // say anything. The replacement ids are therefore generated UP FRONT, the old set is
        // superseded to the first of them, and only then are the rows written.
        const superseded = daySegments
          .filter((row) => row.origin === 'supervisor_typed' || row.origin === 'roster_suggestion_accepted')
          .map((row) => row.id)
        // R1/R7 admission is person-wide, not scoped to this record's contract-day. Paste and
        // timesheet also validate before they arrive here, but PUT is a direct writer too: ask
        // the same interval reader here so cross-contract and adjacent-date collisions become
        // the house 409 instead of the exclusion constraint's 23P01 at transaction commit.
        for (let i = 0; i < composed.length; i += 1) {
          const segment = composed[i]!
          const overlaps = await effectiveSegmentsOverlappingInterval(
            tx,
            before.person_id,
            new Date(segment.inAt),
            new Date(segment.outAt),
            superseded,
          )
          if (overlaps.length > 0) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.AttendanceOverlap,
              status: 409,
              messageAr: 'وقت الدوام يتداخل مع سجل آخر لهذا الموظف',
              messageEn:
                `segment ${i + 1} overlaps effective segment ${overlaps[0]!.id} of this person. ` +
                'Effective attendance intervals cannot overlap across contracts or entry dates (R1/R7).',
              details: {
                attendance_record_id: recordId,
                segment_index: i,
                overlaps: overlaps.map((row) => row.id),
                requested_interval: { in_at: segment.inAt, out_at: segment.outAt },
              },
            })
          }
        }
        // R5's `suggested_in_at`/`suggested_out_at` for the replacement: the ACCEPTED row being
        // retired is what the screen showed, so its instants are what «accepted» referred to. A
        // typed (not accepted) row is not a proposal, and editing one records no suggestion.
        const supersededAccepted = daySegments.find((row) => row.origin === 'roster_suggestion_accepted') ?? null
        const added: string[] = []
        for (let i = 0; i < composed.length; i += 1) added.push(ulid())
        const firstAdded = added[0] ?? null

        // …which is a THREE-STEP DANCE, because two constraints pull in opposite directions and
        // neither is deferrable:
        //   · `punch_pair_one_manual_per_person_start` covers only `superseded_by_pair_id IS NULL`
        //     rows, so a new 08:00 segment cannot be inserted while the old 08:00 segment still
        //     stands — the old one must be retired FIRST.
        //   · `punch_pair_superseded_by_pair_id_fkey` requires the replacement row to EXIST
        //     before the old row may point at it — the new one must land FIRST.
        // The self-reference is what satisfies both inside one statement ordering: the old row
        // points at ITSELF (a row that trivially exists, so the FK holds) purely to free its
        // start instant from the partial index, the replacements are written, and the old rows
        // are then re-pointed at the real successor. The intermediate state is never visible —
        // it lives entirely inside this transaction, and any failure rolls the whole thing back
        // rather than committing a segment that supersedes itself.
        if (superseded.length > 0) {
          await tx.query(
            `UPDATE punch_pair
                SET superseded_by_pair_id = id, version = version + 1
              WHERE id = ANY($1::text[])`,
            [superseded],
          )
        }

        for (const [index, c] of composed.entries()) {
          const pairId = added[index]!
          await tx.query(
            `INSERT INTO punch_pair
               (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
                origin, confidence, person_id, employment_contract_id, created_by,
                accepted_by, accepted_at, suggested_in_at, suggested_out_at)
             VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::date, $6, 'manual', 'supervisor_typed',
                     'manual', $7, $8, $9, $10, now(), $11, $12)`,
            [
              pairId,
              legalEntityId,
              c.inAt,
              c.outAt,
              before.entry_date,
              c.deviceSeconds,
              before.person_id,
              before.employment_contract_id,
              writeCtx.actorId,
              // PD-673 R5 / WS-F: A `supervisor_typed` SEGMENT IS AN ACCEPTANCE ACT, and 1150's
              // `punch_pair_acceptance_is_recorded` trigger refuses one without `accepted_by` AND
              // `accepted_at` from the cut-over date onward. This insert used to write both as
              // NULL, which passed only because the cut-over gate is dormant until lane F1 sets
              // the date — the exact shape the trigger exists to forbid.
              //
              // `created_by` and `accepted_by` are the same actor, which is the point: a person
              // asserting a shift is the one who accepted it, and `conflict-resolution.service.ts`
              // binds both from one id for the same reason.
              writeCtx.actorId,
              // R5 also keeps the instants that were SHOWN, so a later reader can see what the
              // supervisor agreed to. They come from the ACCEPTED row being replaced, because
              // that is what the screen showed; with nothing accepted on the day there was no
              // proposal, and the typed pair is its own evidence.
              supersededAccepted?.in_at ?? null,
              supersededAccepted?.out_at ?? null,
            ],
          )
        }

        // The self-references become REAL links now that the replacements exist. This is the
        // step that makes the chain auditable: a superseded row names the segment that
        // replaced it, rather than leaving a hole where a correction used to be.
        if (superseded.length > 0 && firstAdded !== null) {
          await tx.query(
            `UPDATE punch_pair
                SET superseded_by_pair_id = $2
              WHERE id = ANY($1::text[])`,
            [superseded, firstAdded],
          )
        }

        // The record is the rollup of every effective segment, typed and device alike.
        const { rows: rollup } = await tx.query<{ total: number }>(
          `SELECT COALESCE(SUM(duration_seconds), 0)::int AS total
             FROM punch_pair
            WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
              AND ${effectiveSegmentPredicateForDay('punch_pair')}`,
          [before.person_id, before.employment_contract_id, before.entry_date],
        )
        const totalSeconds = rollup[0]?.total ?? 0
        const { rows: updated } = await tx.query<{ version: number }>(
          `UPDATE attendance_record
              SET device_seconds = $2,
                  punch_pair_id = COALESCE(punch_pair_id, $3), version = version + 1
            WHERE id = $1
        RETURNING version`,
          [recordId, totalSeconds, firstAdded],
        )
        await recomputeReattributionShell(tx, recordId)

        const after = await createPayableService().payable(recordId)
        if (!options.deferWriteHooks) {
          await attendanceRecordWriteHooks.run({
            tx,
            legalEntityId,
            attendanceRecordIds: [recordId],
            ctx: writeCtx,
            reasonCodeId: input.reason_code_id,
            workflowEdit: grant,
          })
        }
        const { rows: afterRows } = await tx.query<{ device_seconds: number; payable_seconds: number }>(
          'SELECT device_seconds, payable_seconds FROM attendance_record WHERE id = $1',
          [recordId],
        )
        const afterRecord = afterRows[0]!

        await createAuditWriter().write({
          actorId: writeCtx.actorId,
          actorRole: writeCtx.actorRole,
          realm: writeCtx.realm,
          legalEntityId,
          entityType: 'attendance_record',
          entityId: recordId,
          action: 'update',
          before: { version: before.version },
          after: {
            version: updated[0]?.version ?? before.version + 1,
            segments: added,
            superseded_segments: superseded,
            device_seconds: afterRecord.device_seconds,
            payable_seconds: after.payable_seconds.seconds,
            // PD-654: the returning station that authorised this, when there was one. This row is
            // the only place that fact survives.
            ...workflowEditAuditBlock(grant),
          },
          reason: writeCtx.reason ?? input.note ?? 'record segments replaced',
          reasonCodeId: input.reason_code_id,
          ip: writeCtx.ip ?? null,
          station: writeCtx.station ?? null,
          requestId: writeCtx.requestId,
        })

        return {
          record: {
            id: recordId,
            entry_date: before.entry_date,
            device_seconds: afterRecord.device_seconds,
            payable_seconds: afterRecord.payable_seconds,
            version: updated[0]?.version ?? before.version + 1,
          },
          segments: { added, superseded },
        }
      },
    ),
  )
}
