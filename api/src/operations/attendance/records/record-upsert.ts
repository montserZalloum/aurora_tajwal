import { ulid } from 'ulid'
import type { SegmentOrigin } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import {
  effectiveSegmentPredicate,
  effectiveSegmentPredicateForDay,
} from '../segments/effective-segments.js'
import {
  decideHeldOrEffective,
  lockPersonSegments,
} from '../segments/segment-arrival.js'
import { publishAttendanceSheetChange } from './sheet-change-hooks.js'

/**
 * INTERNAL — no barrel export, no `RecordService` interface (`tasks.md:83` names one that
 * does not exist in `operations/attendance/index.ts:343-400`). This is the right HALF of
 * `spec.md:328`'s upsert: given a contract already CHOSEN by `AttributionService`, write the
 * `punch_pair.employment_contract_id` and the `attendance_record` row it produces. It knows
 * nothing about steps 1-4 — that ordering is `attribution.service.ts`'s.
 */
export type RecordUpsertInput = {
  personId: string
  employmentContractId: string
  entryDate: string
  siteId: string
  departmentId: string | null
  /** The CONTRACT's own `legal_entity_id` — the record belongs to whichever entity owns the
   *  contract it is attributed to (CONVENTIONS §3: every scoped table carries one). */
  legalEntityId: string
  /** REQUIRED, not optional (S17): `attribution.service.ts` has no `WriteContext` to draw
   *  from at all, so a caller must say `null` on purpose rather than an optional field
   *  silently defaulting there and leaving `created_by` unexplained. */
  actorId: string | null
}

export type RecordUpsertResult = {
  /** `null` when the arrival was left UNATTRIBUTED evidence (WS-C3's exempt overlap) — see
   * `decideHeldOrEffective`. A caller that assumed a row exists would otherwise read `null`
   * as a write failure. */
  recordId: string | null
  deviceSeconds: number
  previousRecordId: string | null
}

/**
 * spec.md:328/342: binds `pairId` to `input.employmentContractId`, then upserts
 * `attendance_record` on `(person_id, employment_contract_id, entry_date)` with
 * `device_seconds` = the Σ of THAT KEY's `punch_pair.duration_seconds` — never the single
 * pair just attributed (PD-204's surviving half; `t08-falsifiers.spec.ts` FAL-6 pins the
 * sum recomputed fresh, not accumulated, on a THIRD re-attribution of an already-attributed
 * pair). `source_flag` becomes `مصلح` when any contributing pair is a manual T-6 repair;
 * otherwise an insert starts as `آلي`. Existing `يدوي`/`مقترح`/`مرحّل` sources are preserved.
 * `site_id`/`department_id` come from the contract and are
 * re-written on every call so a later call's contract answer is never left stale.
 * `payable_seconds` is inserted as the literal `0` (PD-13/PD-110's guard: an INSERT outside
 * the payable layer may only ever write zero there) and is NEVER touched by the `DO UPDATE`
 * branch, so a re-attribution never collides with `attendance_payable_only_by_layer()`.
 * `out_of_roster` is left off the column list entirely — `0301:289-297`'s AFTER INSERT/
 * UPDATE statement trigger sets it, never a service (PD-109).
 *
 * PD-619 resolves PD-204's deferred half: retain the previous key's row and recompute
 * its sum after the move, including zero when the moved pair was its last contributor.
 */
export async function upsertAttributedRecord(
  tx: Tx,
  pairId: string,
  input: RecordUpsertInput,
): Promise<RecordUpsertResult> {
  const { rows: priorRows } = await tx.query<{ employment_contract_id: string | null }>(
    'SELECT employment_contract_id FROM punch_pair WHERE id = $1 FOR UPDATE',
    [pairId],
  )
  if (!priorRows[0]) throw new Error(`upsertAttributedRecord: no punch_pair ${pairId}`)
  const previousContractId = priorRows[0].employment_contract_id
  const affectedContractIds = [...new Set([input.employmentContractId, previousContractId].filter(
    (contractId): contractId is string => contractId !== null,
  ))]

  // PD-673 R7 / §15: the held-or-effective decision is taken UNDER A PER-PERSON LOCK, and
  // BEFORE the contract is set on the arriving pair — the ordering the study names, and the
  // one that makes the `DEFERRABLE` exclusion constraint a property of the data rather than a
  // failure mode of the import. Pairing, a badge reprocess, a re-import and an identity
  // merge all reach this one point, which is what makes it the one point.
  await lockPersonSegments(tx, input.personId)
  const { rows: originRows } = await tx.query<{ origin: string }>(
    'SELECT origin FROM punch_pair WHERE id = $1',
    [pairId],
  )
  const decision = await decideHeldOrEffective(tx, {
    pairId,
    personId: input.personId,
    contractId: input.employmentContractId,
    entryDate: input.entryDate,
    origin: originRows[0]?.origin as SegmentOrigin,
    legalEntityId: input.legalEntityId,
    departmentId: input.departmentId,
    siteId: input.siteId,
  })

  // WS-C3 · THE EXEMPT OVERLAP — this function's third ending. The pair stays evidence with
  // no contract, so there is nothing to sum, no record to upsert and no item to open. The
  // UPDATE below MUST NOT run: setting `employment_contract_id` is precisely what puts the
  // pair inside 1151's exclusion predicate, and the arrival would die at COMMIT.
  //
  // Clearing an already-set contract is the rare half (a badge reprocess moving a pair ONTO
  // an exempt contract that now collides). It reuses PD-619's shell semantics verbatim: the
  // record the pair leaves behind is recomputed to its new Σ and flagged
  // `voided_by_reattribution`, which is exactly its state once its last segment moves away.
  if (decision.leaveUnattributed === true) {
    let previousRecordId: string | null = null
    if (previousContractId !== null) {
      await tx.query(
        'UPDATE punch_pair SET employment_contract_id = NULL WHERE id = $1 AND employment_contract_id = $2',
        [pairId, previousContractId],
      )
      const { rows: previousRows } = await tx.query<{ id: string }>(
        `UPDATE attendance_record ar
            SET device_seconds = (
              SELECT COALESCE(SUM(pp.duration_seconds), 0)
                FROM punch_pair pp
               WHERE pp.person_id = $1 AND pp.entry_date = $3::date
                 AND ${effectiveSegmentPredicate('pp', 2)}
                 AND ${effectiveSegmentPredicateForDay('pp')}
            ),
            voided_by_reattribution = true
          WHERE ar.person_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date
          RETURNING ar.id`,
        [input.personId, previousContractId, input.entryDate],
      )
      previousRecordId = previousRows[0]?.id ?? null
    }
    return { recordId: null, deviceSeconds: 0, previousRecordId }
  }

  const { rows: beforeRecords } = await tx.query<{
    id: string
    department_id: string | null
    entry_date: string
  }>(
    `SELECT id, department_id, entry_date::text AS entry_date
       FROM attendance_record
      WHERE legal_entity_id = $1 AND person_id = $2
        AND employment_contract_id = ANY($3::text[]) AND entry_date = $4::date
      ORDER BY id FOR UPDATE`,
    [input.legalEntityId, input.personId, affectedContractIds, input.entryDate],
  )
  // ONE UPDATE, both columns. A HELD segment is still an attributed one — the study is
  // explicit that it is «stored, never refused (evidence is never dropped)» — and the two
  // facts are inseparable, so they land together and the pair is never momentarily attributed
  // AND effective, which is exactly the state the exclusion constraint refuses.
  await tx.query(
    `UPDATE punch_pair
        SET employment_contract_id = $1,
            held_by_item_id = COALESCE($3::text, held_by_item_id)
      WHERE id = $2`,
    [input.employmentContractId, pairId, decision.conflictItemId],
  )

  const { rows: sumRows } = await tx.query<{ total: string; segments: string }>(
    // R3 VERBATIM: «`device_seconds` … is Σ **effective** segments — attributed,
    // `superseded_by_pair_id IS NULL`, `held_by_item_id IS NULL`», and §10 adds the
    // completeness clause. The predicate is the ONE in `segments/effective-segments.ts`, both
    // of its exported forms, so this Σ and every reader that shows hours cannot disagree
    // about which segments count — the §3 double count is gone because the held pair is
    // structurally outside the sum, not because this query special-cases one scenario.
    `SELECT COALESCE(SUM(pp.duration_seconds), 0)::text AS total, count(*)::text AS segments
       FROM punch_pair pp
      WHERE pp.person_id = $1 AND pp.entry_date = $3::date
        AND ${effectiveSegmentPredicate('pp', 2)}
        AND ${effectiveSegmentPredicateForDay('pp')}`,
    [input.personId, input.employmentContractId, input.entryDate],
  )
  const effectiveSeconds = Number(sumRows[0]?.total ?? '0')
  const effectiveSegments = Number(sumRows[0]?.segments ?? '0')
  // R4/§18.3's LEGACY DAY-SUM FALLBACK, and it is what keeps (b) honest. A pre-cut-over
  // record can hold an approved total with NO segment behind it — accepting a roster
  // suggestion is a totals write (`manual-entry.service.ts:551-558` re-walks the roster and
  // keeps «مقترح» only when the number still matches, which is a `seconds` body, not two
  // clocks). Recomputing that day as a Σ over segments and writing the result would answer
  // `0` and DESTROY the approved hours the moment any device pair arrived — the §15.2
  // failure («the accepted 12 h is lost») with a different mechanism. So a day with no
  // effective segment at all keeps the total its writer gave it, and the `ON CONFLICT` below
  // is what applies that. PD-619's re-attribution SHELL is not this case and does not want
  // it: that branch writes its own zero explicitly, and `voided_by_reattribution` keeps the
  // row from ever counting.
  const keepLegacyTotal = effectiveSegments === 0
  const deviceSeconds = effectiveSeconds

  const { rows: repairRows } = await tx.query<{ has_manual_repair: boolean }>(
    `SELECT COALESCE(bool_or(pp.pairing_method IN ('manual_pair', 'manual_completion')), false) AS has_manual_repair
       FROM punch_pair pp
      WHERE pp.person_id = $1 AND pp.entry_date = $3::date
        AND ${effectiveSegmentPredicate('pp', 2)}
        AND ${effectiveSegmentPredicateForDay('pp')}`,
    [input.personId, input.employmentContractId, input.entryDate],
  )
  const sourceFlag = repairRows[0]?.has_manual_repair ? 'مصلح' : 'آلي'

  const id = ulid()
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO attendance_record
       (id, legal_entity_id, person_id, employment_contract_id, site_id, department_id,
        entry_date, device_seconds, payable_seconds, source_flag, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, 0, $10, $9)
     ON CONFLICT (person_id, employment_contract_id, entry_date) DO UPDATE
       SET device_seconds = CASE
             WHEN $11::boolean THEN attendance_record.device_seconds
             ELSE EXCLUDED.device_seconds
           END,
           site_id         = EXCLUDED.site_id,
           department_id   = EXCLUDED.department_id,
           source_flag     = CASE
             WHEN attendance_record.source_flag IN ('يدوي', 'مقترح', 'مرحّل')
               THEN attendance_record.source_flag
             WHEN attendance_record.source_flag = 'مصلح' OR EXCLUDED.source_flag = 'مصلح'
               THEN 'مصلح'
             ELSE attendance_record.source_flag
           END
     RETURNING id`,
    [
      id,
      input.legalEntityId,
      input.personId,
      input.employmentContractId,
      input.siteId,
      input.departmentId,
      input.entryDate,
      deviceSeconds,
      input.actorId ?? null,
      sourceFlag,
      keepLegacyTotal,
    ],
  )
  const recordId = rows[0]?.id
  if (!recordId) {
    throw new Error('upsertAttributedRecord: INSERT ... RETURNING produced no row')
  }
  let previousRecordId: string | null = null
  if (previousContractId !== null && previousContractId !== input.employmentContractId) {
    const { rows: previousRows } = await tx.query<{ id: string }>(
      // `voided_by_reattribution` (PD-673 R10) IS THIS BRANCH'S PURPOSE. When a pair's
      // last segment moves to another contract, the record it leaves behind is a SHELL at
      // zero seconds — the person worked, the hours are on the other record, and this one
      // is not a zero-hour attendance record. The flag is what lets the
      // `attendance_record_has_effective_segment` trigger recognise it at commit instead
      // of refusing the re-attribution, and what stops it ever being counted as
      // attendance, presence or an SS day.
      //
      // It is set HERE AND NOWHERE ELSE in the codebase, which is why the column defaults
      // to false: no other writer had to change, and an unflagged record still has to earn
      // a segment.
      `UPDATE attendance_record ar
          SET device_seconds = (
            SELECT COALESCE(SUM(pp.duration_seconds), 0)
              FROM punch_pair pp
             WHERE pp.person_id = $1 AND pp.entry_date = $3::date
               AND ${effectiveSegmentPredicate('pp', 2)}
               AND ${effectiveSegmentPredicateForDay('pp')}
          ),
          voided_by_reattribution = true
        WHERE ar.person_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date
        RETURNING ar.id`,
      [input.personId, previousContractId, input.entryDate],
    )
    previousRecordId = previousRows[0]?.id ?? null
  }
  await publishAttendanceSheetChange({
    tx,
    legalEntityId: input.legalEntityId,
    attendanceRecordIds: [recordId, ...(previousRecordId ? [previousRecordId] : [])],
    sheetKeys: [
      ...beforeRecords.flatMap((row) => row.department_id === null
        ? []
        : [{ departmentId: row.department_id, sheetDate: row.entry_date }]),
      ...(input.departmentId === null ? [] : [{ departmentId: input.departmentId, sheetDate: input.entryDate }]),
    ],
    actorId: input.actorId,
    source: input.actorId === null ? 'job' : 'user',
  })
  return { recordId, deviceSeconds, previousRecordId }
}
