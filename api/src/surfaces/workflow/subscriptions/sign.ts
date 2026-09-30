import { dailySheetSignedHooks, type DailySheetSignedEvent } from '../../sync/index.js'
import { createApprovalService } from '../index.js'

/**
 * Attendance sheet signature starts the pinned client chain in the same transaction
 * as the signature (PD-631, PD-632, PD-633, PD-637). Sync owns the sign hook and
 * workflow subscribes, so sync never imports the approval engine.
 */
async function onDailySheetSigned(event: DailySheetSignedEvent): Promise<void> {
  await createApprovalService().startDailySheet(
    event.dailySheetId,
    [...event.route],
    event.legalEntityId,
    event.actor,
    event.tx,
  )
}

export function registerSignSubscriptions(): void {
  dailySheetSignedHooks.register('workflow_submit_on_sign', onDailySheetSigned)
}
