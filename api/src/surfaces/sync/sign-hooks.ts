import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * P6-FIX-03 — sync's OWN registry for "the supervisor's signature is the sheet's
 * submission to the chain" (requirements.md §6: "the supervisor's signature of the
 * daily sheet IS the sheet's submission to the chain"; spec §2.2's `captured → submit
 * → in_chain @ first station`). This is ONE of the two production paths that puts a
 * record IN a chain — the other is the creator's own `POST /approvals/submit`
 * (`surfaces/workflow/subscriptions/sign.ts` is this registry's own subscriber;
 * `approval.controller.ts` is the other route).
 *
 * CONVENTIONS §1 — the arrow is `sync → nothing`, never `sync → workflow`: `sync`
 * must not import `surfaces/workflow` (a daily sheet is phase 3's own object;
 * `ApprovalService` is phase 6's). So `sync` exposes THIS registry — the identical
 * shape `operations/attendance`'s `attendanceRecordWriteHooks` (`records/
 * write-hooks.ts`, P4-FIX-12a) and `money/payroll`'s `closeHooks` (`close/
 * close-hooks.ts`, P6-T11b) already use for the same reason — and `workflow`
 * registers the one consumer that calls `ApprovalService.submit`, never the other way
 * around.
 *
 * Fired inside `daily-sheet.service.ts`'s `sign()`, in the SAME transaction,
 * immediately after the sheet's own UPDATE — so a subscriber's throw (a genuine
 * defect; `ApprovalService.submit` itself never throws for an ordinary business
 * reason any more — see that method's own doc comment, `index.ts`) rolls the whole
 * signature back exactly like any other failed write inside that transaction.
 * `attendanceRecordIds` is resolved by `sign()` itself (department + sheet_date,
 * `attendance_record`'s own two columns) — sync already reads that table directly
 * elsewhere in this file (`loadPrintRecords`), so there is no new cross-module reach
 * in doing it here too.
 */
export type DailySheetSignedEvent = {
  legalEntityId: string
  dailySheetId: string
  departmentId: string
  entryDate: string
  attendanceRecordIds: readonly string[]
  /** Selected destinations after the preparer origin. */
  route: readonly string[]
  /** The signer's own `WriteContext` — a consumer that calls `submit(ids, actor, tx)`
   *  hands this straight through; `submit` does nothing with it today (its own `_by`
   *  parameter name says so) but the shape is carried for whichever consumer needs it
   *  next. */
  actor: WriteContext
  /** The signer's own transaction — the hook joins it, never opens one. */
  tx: Tx
}

export const dailySheetSignedHooks = createHookRegistry<DailySheetSignedEvent, void>('daily_sheet_signed')
