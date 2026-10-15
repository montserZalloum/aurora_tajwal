import type { AttendanceType, PayRateKind } from '@tajwal/contracts'
import type pg from 'pg'
import type { Tx } from '../../../platform/db/tx.js'

/** A selected cycle contract or one of its effective-dated successors. */
export type CycleParticipantContract = {
  id: string
  person_id: string
  site_id: string | null
  department_id: string | null
  job_title_id: string | null
  grade_id: string | null
  contract_type_id: string | null
  attendance_type: AttendanceType
  pay_rate_kind: PayRateKind
  pay_rate: string
  effective_from: string
  effective_to: string | null
  overtime_eligible: boolean
  is_primary: boolean
  legal_entity_code: string
  client_id: string | null
  participation_personal_daily_rate: string | null
  participation_routing: string
  participation_depth: number
}

type Queryable = Pick<pg.Pool, 'query'>

/**
 * Resolve the contracts a free-date cycle owns from its explicitly selected roots.
 * Successors inherit the nearest selected ancestor's cycle routing and personal rate;
 * their own contract fields remain intact so each dated segment keeps its own rate and
 * department. An explicit participation row on a successor starts a nearer depth-0 chain.
 */
export async function cycleParticipantContracts(
  tx: Queryable | Pick<Tx, 'query'>,
  payCycleId: string,
  legalEntityId: string,
  periodEnd: string | null,
): Promise<CycleParticipantContract[]> {
  const { rows } = await tx.query<CycleParticipantContract>(
    `WITH RECURSIVE participant_chain AS (
       SELECT ec.id, ec.person_id, ec.legal_entity_id,
              pp.personal_daily_rate, pp.routing,
              pp.employment_contract_id AS participant_contract_id,
              0 AS depth, ARRAY[ec.id] AS path
         FROM pay_cycle_participation pp
         JOIN employment_contract ec
           ON ec.id = pp.employment_contract_id
          AND ec.legal_entity_id = pp.legal_entity_id
        WHERE pp.pay_cycle_id = $1
          AND pp.legal_entity_id = $2
       UNION ALL
       SELECT successor.id, successor.person_id, successor.legal_entity_id,
              participant_chain.personal_daily_rate, participant_chain.routing,
              participant_chain.participant_contract_id,
              participant_chain.depth + 1,
              participant_chain.path || successor.id
         FROM participant_chain
         JOIN employment_contract successor
           ON successor.supersedes_contract_id = participant_chain.id
          AND successor.person_id = participant_chain.person_id
          AND successor.legal_entity_id = participant_chain.legal_entity_id
          AND ($3::date IS NULL OR successor.effective_from <= $3::date)
        WHERE NOT successor.id = ANY(participant_chain.path)
     )
     SELECT DISTINCT ON (ec.id)
            ec.id, ec.person_id, ec.site_id, ec.department_id, ec.job_title_id, ec.grade_id,
            ec.contract_type_id, ec.attendance_type, ec.pay_rate_kind, ec.pay_rate::text AS pay_rate,
            to_char(ec.effective_from, 'YYYY-MM-DD') AS effective_from,
            CASE WHEN ec.effective_to IS NULL THEN NULL ELSE to_char(ec.effective_to, 'YYYY-MM-DD') END AS effective_to,
            ec.overtime_eligible, ec.is_primary,
            le.code AS legal_entity_code, s.client_id,
            participant_chain.personal_daily_rate::text AS participation_personal_daily_rate,
            participant_chain.routing AS participation_routing,
            participant_chain.depth AS participation_depth
       FROM employment_contract ec
       JOIN participant_chain ON participant_chain.id = ec.id
       JOIN legal_entity le ON le.id = ec.legal_entity_id
       LEFT JOIN site s ON s.id = ec.site_id
      WHERE ec.legal_entity_id = $2
      ORDER BY ec.id, participant_chain.depth, participant_chain.participant_contract_id`,
    [payCycleId, legalEntityId, periodEnd],
  )
  return rows
}
