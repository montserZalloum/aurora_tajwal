import type { ClientWorkflowReasonsResponse } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'

export async function readClientWorkflowReasons(legalEntityId: string): Promise<ClientWorkflowReasonsResponse> {
  const { rows } = await appPool().query<ClientWorkflowReasonsResponse['rows'][number]>(
    `SELECT id, name_ar, requires_note FROM reason_code
      WHERE legal_entity_id = $1 AND domain = 'workflow' AND retired_at IS NULL
      ORDER BY name_ar, id`, [legalEntityId])
  return { rows }
}
