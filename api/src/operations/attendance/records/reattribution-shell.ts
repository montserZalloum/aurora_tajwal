import type { Tx } from '../../../platform/db/tx.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { recheckDiscretionsAgainstBase, resolveDiscretionCeiling } from './discretion-ceiling.js'

/**
 * R10's retained history row is a shell exactly while its contract-day has no effective
 * segment. Every writer that changes the effective set calls this one rule after its segment
 * mutations, so a day can move back from shell to attended without rewriting history. A
 * false→true attendance revival also rechecks retained discretions under R8 before commit.
 * Versioning belongs to the writer's record update; this derived flag is deliberately not a
 * second version bump.
 */
export async function recomputeReattributionShell(tx: Tx, recordId: string): Promise<boolean> {
  const { rows: beforeRows } = await tx.query<{
    voided_by_reattribution: boolean
    entry_date: string
  }>(
    `SELECT voided_by_reattribution, entry_date::text AS entry_date
       FROM attendance_record
      WHERE id = $1
      FOR UPDATE`,
    [recordId],
  )
  const before = beforeRows[0]
  if (!before) throw new Error(`recomputeReattributionShell: no attendance_record ${recordId}`)

  const { rows } = await tx.query<{ voided_by_reattribution: boolean }>(
    `UPDATE attendance_record ar
        SET voided_by_reattribution = NOT EXISTS (
          SELECT 1
            FROM punch_pair p
           WHERE p.person_id = ar.person_id
             AND p.employment_contract_id = ar.employment_contract_id
             AND p.entry_date = ar.entry_date
             AND ${effectiveSegmentPredicateForDay('p')}
        )
      WHERE ar.id = $1
      RETURNING ar.voided_by_reattribution`,
    [recordId],
  )
  if (!rows[0]) throw new Error(`recomputeReattributionShell: no attendance_record ${recordId}`)
  const isShell = rows[0].voided_by_reattribution

  if (before.voided_by_reattribution && !isShell) {
    const { rows: totalRows } = await tx.query<{ seconds: number }>(
      `SELECT COALESCE(sum(duration_seconds), 0)::int AS seconds
         FROM punch_pair p
        WHERE p.person_id = (SELECT person_id FROM attendance_record WHERE id = $1)
          AND p.employment_contract_id = (SELECT employment_contract_id FROM attendance_record WHERE id = $1)
          AND p.entry_date = $2::date
          AND ${effectiveSegmentPredicateForDay('p')}`,
      [recordId, before.entry_date],
    )
    const newBaseSeconds = totalRows[0]?.seconds ?? 0
    const ceiling = await resolveDiscretionCeiling(tx, recordId, before.entry_date)
    if (ceiling !== null) {
      await recheckDiscretionsAgainstBase(tx, recordId, newBaseSeconds, ceiling, {
        queueItemId: null,
        act: 'shell revival',
      })
    }
  }

  return isShell
}
