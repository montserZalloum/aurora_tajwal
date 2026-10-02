import { ulid } from 'ulid'
import type { Tx } from '../../../platform/db/tx.js'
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
  recordId: string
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
  await tx.query('UPDATE punch_pair SET employment_contract_id = $1 WHERE id = $2', [
    input.employmentContractId,
    pairId,
  ])

  const { rows: sumRows } = await tx.query<{ total: string }>(
    `SELECT COALESCE(SUM(duration_seconds), 0)::text AS total
       FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND duration_seconds IS NOT NULL AND superseded_by_pair_id IS NULL`,
    [input.personId, input.employmentContractId, input.entryDate],
  )
  const deviceSeconds = Number(sumRows[0]?.total ?? '0')

  const { rows: repairRows } = await tx.query<{ has_manual_repair: boolean }>(
    `SELECT COALESCE(bool_or(pairing_method IN ('manual_pair', 'manual_completion')), false) AS has_manual_repair
       FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND superseded_by_pair_id IS NULL`,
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
       SET device_seconds = EXCLUDED.device_seconds,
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
             WHERE pp.person_id = $1 AND pp.employment_contract_id = $2
               AND pp.entry_date = $3::date AND pp.duration_seconds IS NOT NULL
               AND pp.superseded_by_pair_id IS NULL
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
