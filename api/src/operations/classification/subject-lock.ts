import type { Tx } from '../../platform/db/tx.js'

/**
 * Classification aggregates sibling contracts and neighboring entry dates. A scope
 * lock cannot protect that shared person, and FOR UPDATE cannot lock an absent row
 * or find the replacement of a row superseded while it waited. Take these locks
 * before classification's day/queue writes; every batch visits people in ID order.
 */
export async function lockClassificationPeople(
  tx: Tx,
  legalEntityId: string,
  personIds: readonly string[],
): Promise<void> {
  if (personIds.length === 0) return
  await tx.query(
    `WITH people AS MATERIALIZED (
       SELECT DISTINCT person_id FROM unnest($2::text[]) AS p(person_id) ORDER BY person_id
     )
     SELECT pg_advisory_xact_lock(hashtextextended(
              jsonb_build_array('classification_person', $1::text, person_id)::text, 0))
       FROM people ORDER BY person_id`,
    [legalEntityId, personIds],
  )
}

/**
 * Attendance writes already own the row they just changed before their write hook runs.
 * They may classify synchronously only when the person lock is immediately available;
 * waiting here can deadlock with a classifier that owns this lock and is writing an FK
 * reference to that same attendance row. A false result leaves the durable request path
 * to classify the committed write after the current transaction releases its row lock.
 */
export async function tryLockClassificationPeople(
  tx: Tx,
  legalEntityId: string,
  personIds: readonly string[],
): Promise<boolean> {
  if (personIds.length === 0) return true
  const { rows } = await tx.query<{ person_id: string; acquired: boolean }>(
    `WITH people AS MATERIALIZED (
       SELECT DISTINCT person_id FROM unnest($2::text[]) AS p(person_id) ORDER BY person_id
     )
     SELECT person_id,
            pg_try_advisory_xact_lock(hashtextextended(
              jsonb_build_array('classification_person', $1::text, person_id)::text, 0)) AS acquired
       FROM people ORDER BY person_id`,
    [legalEntityId, personIds],
  )
  return rows.length === new Set(personIds).size && rows.every((row) => row.acquired)
}

/** A multi-department payroll claims its entire participant set before its first batch. */
export async function lockClassificationContracts(
  tx: Tx,
  legalEntityId: string,
  contractIds: readonly string[],
  departmentWindow?: { departmentId: string; from: string; to: string },
): Promise<void> {
  if (contractIds.length === 0) return
  await tx.query(
    `WITH people AS MATERIALIZED (
       SELECT DISTINCT person_id FROM employment_contract
        WHERE legal_entity_id = $1
          AND (id = ANY($2::text[]) OR ($3::text IS NOT NULL AND EXISTS (
            SELECT 1 FROM attendance_record ar
             WHERE ar.legal_entity_id = $1 AND ar.employment_contract_id = employment_contract.id
               AND ar.department_id = $3 AND ar.entry_date BETWEEN $4::date AND $5::date
          )))
        ORDER BY person_id
     )
     SELECT pg_advisory_xact_lock(hashtextextended(
              jsonb_build_array('classification_person', $1::text, person_id)::text, 0))
       FROM people ORDER BY person_id`,
    [legalEntityId, contractIds, departmentWindow?.departmentId ?? null,
      departmentWindow?.from ?? null, departmentWindow?.to ?? null],
  )
}
