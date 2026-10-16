import { appPool } from '../../../platform/db/pool.js'
import type { DeviceWorkCodeCorrectionEvent } from '../../../kernel/identity/device-work-code-correction-hooks.js'
import type { ContractDeviceWorkCodeReprocessOutcome } from '../../../kernel/identity/index.js'
import { createAttributionService } from '../records.factories.js'
import { enqueueClassificationRequests } from './classification-requests.js'
import { scheduleRosterMismatchDetectionAfterImport } from '../grid/roster-mismatch-trigger.js'

type CandidatePair = {
  id: string
  entry_date: string
  previous_department_id: string | null
}

const EMPTY_OUTCOME = (): ContractDeviceWorkCodeReprocessOutcome => ({
  candidates: 0,
  attributed: 0,
  attributed_by_step: {},
  protected: 0,
  pending: 0,
})

async function protectedPeriod(
  event: DeviceWorkCodeCorrectionEvent,
  pair: CandidatePair,
): Promise<boolean> {
  const departments = [...new Set([event.departmentId, pair.previous_department_id]
    .filter((value): value is string => value !== null))]
  const period = pair.entry_date.slice(0, 7)
  const { rows } = await appPool().query<{ protected: boolean }>(
    `SELECT
       EXISTS (
         SELECT 1 FROM accounting_period ap
          WHERE ap.department_id = ANY($1::text[])
            AND ap.year_month = $2
            AND ap.status IN ('proposed', 'closed')
       )
       OR EXISTS (
         SELECT 1
           FROM payslip p
           JOIN payroll_run pr ON pr.id = p.payroll_run_id
          WHERE p.legal_entity_id = $3 AND p.person_id = $4 AND p.period_ref = $2
            AND (pr.status = 'frozen' OR p.status = 'settled')
       )
       OR EXISTS (
         SELECT 1 FROM settlement s
          WHERE s.legal_entity_id = $3 AND s.person_id = $4 AND s.period_ref = $2
            AND s.status IN ('settled', 'superseded')
       ) AS protected`,
    [departments, period, event.legalEntityId, event.personId],
  )
  return rows[0]?.protected ?? false
}

/** Re-run only the person's imported pairs whose in-punch carries the old or corrected code. */
export async function reprocessDeviceWorkCodeCorrection(
  event: DeviceWorkCodeCorrectionEvent,
): Promise<ContractDeviceWorkCodeReprocessOutcome> {
  const result = EMPTY_OUTCOME()
  const codes = [...new Set([event.previousCode, event.newCode]
    .filter((value): value is string => value !== null && value !== ''))]
  const { rows: candidates } = await appPool().query<CandidatePair>(
    `SELECT pp.id, pp.entry_date::text AS entry_date, old_contract.department_id AS previous_department_id
       FROM punch_pair pp
       JOIN punch_event pe
         ON pe.id = pp.in_event_id AND pe.punched_at = pp.in_event_punched_at
       LEFT JOIN employment_contract old_contract ON old_contract.id = pp.employment_contract_id
      WHERE pp.legal_entity_id = $1
        AND pp.person_id = $2
        AND pp.entry_date >= $3::date
        AND ($4::date IS NULL OR pp.entry_date < $4::date)
        AND pp.employment_contract_id IS DISTINCT FROM $5
        AND pp.import_batch_id IS NOT NULL
        AND pe.work_code = ANY($6::text[])
      ORDER BY pp.entry_date, pp.id`,
    [
      event.legalEntityId,
      event.personId,
      event.effectiveFrom,
      event.effectiveTo,
      event.contractId,
      codes,
    ],
  )
  result.candidates = candidates.length
  if (candidates.length === 0) return result

  const recordIds = new Set<string>()
  const attribution = createAttributionService()
  for (const pair of candidates) {
    if (await protectedPeriod(event, pair)) {
      result.protected += 1
      continue
    }
    try {
      const outcome = await attribution.attribute(pair.id)
      if (outcome.outcome === 'attributed') {
        result.attributed += 1
        result.attributed_by_step[outcome.step] = (result.attributed_by_step[outcome.step] ?? 0) + 1
        recordIds.add(outcome.record_id)
        if (outcome.previous_record_id) recordIds.add(outcome.previous_record_id)
      } else if (
        outcome.outcome === 'period_closed' ||
        outcome.outcome === 'period_proposed' ||
        outcome.outcome === 'client_final'
      ) {
        result.protected += 1
      } else {
        result.pending += 1
      }
    } catch (error) {
      result.pending += 1
      // eslint-disable-next-line no-console
      console.error('device work-code correction could not reprocess a punch pair', {
        event: 'device_work_code_pair_reprocess_failed',
        contractId: event.contractId,
        punchPairId: pair.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const changedRecordIds = [...recordIds]
  if (changedRecordIds.length > 0) {
    try {
      await enqueueClassificationRequests(changedRecordIds, {
        sourceKind: 'manual',
        sourceRef: event.contractId,
        actorId: event.actorId,
        legalEntityId: event.legalEntityId,
      })
      scheduleRosterMismatchDetectionAfterImport(changedRecordIds, event.legalEntityId)
    } catch (error) {
      result.pending += 1
      // eslint-disable-next-line no-console
      console.error('device work-code correction could not enqueue classification', {
        event: 'device_work_code_classification_enqueue_failed',
        contractId: event.contractId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return result
}
