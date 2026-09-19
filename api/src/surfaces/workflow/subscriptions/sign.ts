import { dailySheetSignedHooks, type DailySheetSignedEvent } from '../../sync/index.js'
import { createApprovalService } from '../index.js'

/**
 * P6-FIX-03 — the daily-sheet SIGN producer (requirements.md §6, spec §2.2). Registers
 * on `sync`'s OWN `dailySheetSignedHooks` (`surfaces/sync/sign-hooks.ts`) — CONVENTIONS
 * §1's arrow the same direction `subscriptions/edits.ts` and `subscriptions/close.ts`
 * already run it: the OWNER of the fact (sync, "a sheet was signed") exposes the
 * registry, and workflow subscribes, never the reverse (`sync` does not import
 * `surfaces/workflow`).
 *
 * One call: `ApprovalService.submit` on the sheet's own records, inside the signer's
 * transaction (`event.tx`) — the SAME entry point `POST /approvals/submit`
 * (`approval.controller.ts`) calls for the creator's own submission (spec §2.2's two
 * producers). `submit` no longer throws for a department with no configured chain
 * (P6-FIX-03 — `approval.service.ts`'s own doc comment): those records simply stay
 * `captured`, reported in `submit`'s own `skipped` array, which this subscriber
 * discards — the sign response carries no additive field for it (`DailySheetRow`'s
 * fifteen keys are unchanged, PD-326) and nothing here needs to act on it.
 */
async function onDailySheetSigned(event: DailySheetSignedEvent): Promise<void> {
  if (event.attendanceRecordIds.length === 0) return
  await createApprovalService().submit([...event.attendanceRecordIds], event.actor, event.tx)
}

export function registerSignSubscriptions(): void {
  dailySheetSignedHooks.register('workflow_submit_on_sign', onDailySheetSigned)
}
