import {
  raiseQueueItems,
  resolveQueueSlaForEntity,
  type QueueItemSla,
} from '../../../operations/attendance/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { CycleWindowBreachDetector } from '../index.js'
import { cycleParticipantContracts } from './participant-contracts.js'

/**
 * P5-T17 — `CycleWindowBreachDetector` (spec §1.1, §2.14; FR-PAY-16, requirements.md:235).
 *
 *   > Attendance outside the declared window → `cycle_window_breach` queue item.
 *   > «Attendance recorded outside the declared window raises an alert instead of being
 *   > absorbed silently» (FR-PAY-16).
 *
 * WHAT IS OUTSIDE. Every `attendance_record` of a PARTICIPANT's contract whose `entry_date`
 * falls outside `[period_start, period_end]` is a breach (spec §1.1: «entry_date outside
 * `[period_start, period_end]` for a participant»). An OPEN cycle (`period_end IS NULL`) is
 * open FORWARD: only records BEFORE `period_start` breach it — a day after the declared
 * start is inside an unfinished window, by definition.
 *
 * ONE ITEM PER RECORD. The subject is `{pay_cycle_id, attendance_record_id}` (`queue.ts:169`;
 * `subjectRefKeysFor` is `['pay_cycle_id','attendance_record_id']`), so two out-of-window
 * records raise two items and the same record re-detected raises none — the partial UNIQUE
 * `(legal_entity_id, kind, subject_key) WHERE status <> 'resolved'` (0308) collapses the
 * replay in `raiseQueueItems`. The evidence is the dates: the record's own `entry_date` and
 * the window it fell outside.
 *
 * `cycle_window_breach` is registered in 0500:87 and is NOT a close blocker by default
 * (spec §3 lists the blocking kinds and this is not among them). When no `queue_sla` rule
 * resolves (an in-process probe) the honest all-null shape is written, never a guess.
 *
 * ## PD-673 R10: A DAY WITH NO RECORD CANNOT BREACH, AND THAT IS THE POINT
 * This detector asks «was attendance recorded outside the declared window?» — a question
 * about EVIDENCE, not about the person. After the cut-over the days that produce no record are
 * day states (R10): absent, leave, rest, holiday, exempt. None of them is late attendance, so
 * none of them is a breach, and the narrowing is correct rather than a gap in coverage.
 *
 * The case that would worry me is a device pair arriving late and never becoming a record. It
 * is already covered elsewhere and not by this detector: a file arriving after the window stays
 * UNATTRIBUTED (PD-565) and is parked as evidence, which is the correct outcome for a closed
 * period — the money question «is this day in this cycle?» is answered by the day gap in
 * `run/service.ts` instead, naming the day rather than a record. No change is made here.
 */

async function slaForEntity(tx: Tx, legalEntityId: string): Promise<QueueItemSla> {
  const nullShape: QueueItemSla = {
    dueAfterHours: null,
    escalatesToRoleId: null,
    blocksClose: false,
    queueSlaRuleId: null,
  }
  const { rows } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [legalEntityId],
  )
  const code = rows[0]?.code
  if (!code) return nullShape
  try {
    const resolved = await resolveQueueSlaForEntity(code, 'cycle_window_breach')
    if (!resolved) return nullShape
    let escalatesToRoleId: string | null = null
    const roleCode = resolved.sla.escalates_to_role
    if (roleCode) {
      const { rows: roles } = await tx.query<{ id: string }>(
        'SELECT id FROM role WHERE code = $1',
        [roleCode],
      )
      escalatesToRoleId = roles[0]?.id ?? null
    }
    return {
      dueAfterHours: resolved.sla.due_after_hours,
      escalatesToRoleId,
      blocksClose: resolved.sla.blocks_close,
      queueSlaRuleId: resolved.ruleId,
    }
  } catch {
    // No active rule layer (an in-process probe): the item is still the outcome.
    return nullShape
  }
}

const OPEN_ITEM_ID_SQL = `SELECT id FROM review_queue_item
   WHERE kind = 'cycle_window_breach' AND legal_entity_id = $1 AND status <> 'resolved'
     AND subject_ref = jsonb_build_object('pay_cycle_id', $2::text, 'attendance_record_id', $3::text)
   ORDER BY detected_at DESC LIMIT 1`

export type CycleWindow = {
  id: string
  legal_entity_id: string
  period_start: string
  period_end: string | null
}

export type CycleWindowBreach = { id: string; person_id: string; entry_date: string }

/**
 * The detector's READ, shared with the `cycle_window_breach` re-check
 * (`queue-rechecks/cycle-window-breach.ts`): the cycle's declared window and every record of a
 * participant's contract outside it. `null` when the cycle does not exist. Writes nothing.
 */
export async function readCycleWindowBreaches(
  tx: Pick<Tx, 'query'>,
  payCycleId: string,
): Promise<{ cycle: CycleWindow; breaches: CycleWindowBreach[] } | null> {
  const { rows: cycles } = await tx.query<CycleWindow>(
    `SELECT id, legal_entity_id,
            to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end
       FROM pay_cycle WHERE id = $1`,
    [payCycleId],
  )
  const cycle = cycles[0]
  if (!cycle) return null

  const participants = await cycleParticipantContracts(
    tx,
    payCycleId,
    cycle.legal_entity_id,
    cycle.period_end,
  )
  const { rows: breaches } = await tx.query<CycleWindowBreach>(
    `SELECT ar.id, ar.person_id, to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date
       FROM attendance_record ar
      WHERE ar.legal_entity_id = $1
        AND ar.employment_contract_id = ANY($2::text[])
        AND (ar.entry_date < $3::date
             OR ($4::date IS NOT NULL AND ar.entry_date > $4::date))
      ORDER BY ar.entry_date, ar.id`,
    [
      cycle.legal_entity_id,
      participants.map((contract) => contract.id),
      cycle.period_start,
      cycle.period_end,
    ],
  )
  return { cycle, breaches }
}

export function createCycleWindowBreachDetector(): CycleWindowBreachDetector {
  return {
    async detect(
      input: { payCycleId: string },
      _ctx: WriteContext,
    ): Promise<{ queueItemIds: string[] }> {
      return inTransaction(async (tx) => {
        const read = await readCycleWindowBreaches(tx, input.payCycleId)
        if (!read) throw new Error(`pay cycle ${input.payCycleId} does not exist`)
        const { cycle, breaches } = read
        if (breaches.length === 0) return { queueItemIds: [] }

        const sla = await slaForEntity(tx, cycle.legal_entity_id)
        await raiseQueueItems(
          tx,
          breaches.map((breach) => ({
            kind: 'cycle_window_breach' as const,
            subjectRef: { pay_cycle_id: input.payCycleId, attendance_record_id: breach.id },
            evidence: {
              entry_date: breach.entry_date,
              period_start: cycle.period_start,
              period_end: cycle.period_end,
            },
            personId: breach.person_id,
            period: breach.entry_date.slice(0, 7),
            legalEntityId: cycle.legal_entity_id,
            severity: 'normal' as const,
          })),
          (_kind) => sla,
        )

        const ids: string[] = []
        for (const breach of breaches) {
          const { rows } = await tx.query<{ id: string }>(OPEN_ITEM_ID_SQL, [
            cycle.legal_entity_id,
            input.payCycleId,
            breach.id,
          ])
          if (rows[0]) ids.push(rows[0].id)
        }
        return { queueItemIds: ids }
      })
    },
  }
}
