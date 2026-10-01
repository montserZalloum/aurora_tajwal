import { Module, type OnModuleInit } from '@nestjs/common'
import { ApprovalController } from './approval.controller.js'
import { ClosePolicyController } from './close-policy.controller.js'
import { EscalationController } from './escalation.controller.js'
import { NotificationsController } from './notifications/notifications.controller.js'
import { registerNotificationSubscriptions } from './notifications/subscriptions.js'
import { registerCloseSubscriptions } from './subscriptions/close.js'
import { registerDisbursementRefreshSubscriptions } from './subscriptions/disbursement-refresh.js'
import { registerEditReopenSubscriptions } from './subscriptions/edits.js'
import {
  registerBillingRunClientApprovalSubscriptions,
  registerInvoiceClientApprovalSubscriptions,
} from './subscriptions/invoice-client-approval.js'
import { registerSignSubscriptions } from './subscriptions/sign.js'
import { registerAttendanceDayApprovalReader } from '../../kernel/approval/index.js'
import { readAttendanceDayApprovals } from './attendance-approval-predicate.js'

/**
 * P6-T02a registers this EMPTY, before wave 1 starts (ORCHESTRATION §2.3): an
 * empty module registers no controller and therefore no route, so every
 * phase-6 workflow path still answers 404 in the real error envelope — the
 * correct red for every `test/cases/m/m*.spec.ts` file that asserts against
 * HTTP, and what makes registering the module now safe (§2.5 A "red for the
 * right reason": a controller registered now with a throwing factory would
 * answer 500, not 404).
 *
 * Wave-1/2 lanes add their own controller here, each in its own commit:
 *   ApprovalController      P6-T03 `/approval-chains`, `/approvals/{station}/act`,
 *                            `/{subject_kind}/{subject_ref}/reject`, `/history`,
 *                            `/{station}/queue`
 *   BatchController          P6-T05 `/approvals/{station}/batch` — landed AS A ROUTE on
 *                            `ApprovalController` itself (`approval.controller.ts`'s own
 *                            `.batch` handler), not a separate class; this row is kept so
 *                            the task→route mapping stays complete.
 *   NotificationController   P6-T08 `/notifications`, SSE event on `/api/events`
 *   EscalationController     P6-T09 `/approvals/stats`, `/queue-slas` — LANDED, registered
 *                            below.
 *   ClosePolicyController    P6-T11 `/close-policies` — LANDED, registered below. The
 *                            phase-5 close hooks (propose/approve/reopen/override-blocker)
 *                            stay on `PayrollPeriodController` (money/payroll), extended in
 *                            place — this controller owns only the policy CRUD.
 *
 * Delegation CRUD (`/delegations`) stays on `IamPhase1Module` (landed phase 1,
 * PD-450) — nothing here duplicates it.
 *
 * P6-T08 (spec §2.11): `onModuleInit` registers the device-silent subscription on
 * `operations/attendance`'s `deviceAlertHooks` — name-keyed, so a second `AppModule`
 * construction (`createTestApp()` per spec file) REPLACES the consumer rather than
 * duplicating it (`notifications/subscriptions.ts`'s own header, PD-335's precedent).
 *
 * P6-T04 (FR-ROS-6, spec §2.2/§2.4): `onModuleInit` ADDITIVELY also registers the
 * reopen-on-edit subscriptions on `operations/attendance`'s `attendanceRecordWriteHooks`
 * and `operations/rostering`'s `flipHooks` (`subscriptions/edits.ts`) — same name-keyed
 * replace-on-reconstruct reasoning.
 *
 * P6-T11b (CONVENTIONS §1 — the arrow is `WFL → PAY`, never the reverse): `onModuleInit`
 * ADDITIVELY also registers the close-policy role check / `approval_action` / `close_
 * state_change` subscriber on `money/payroll`'s `closeHooks` (`subscriptions/close.ts`),
 * replacing what `periods.service.ts` used to import from this module directly. Same
 * name-keyed replace-on-reconstruct reasoning.
 *
 * P6-FIX-03 (requirements.md §6, spec §2.2): `onModuleInit` ADDITIVELY also registers the
 * daily-sheet SIGN subscriber on `sync`'s `dailySheetSignedHooks` (`subscriptions/
 * sign.ts`) — the arrow is `sync → nothing`, `WFL → sync`'s registry, never the reverse
 * (`sync` does not import `surfaces/workflow`). Same name-keyed replace-on-reconstruct
 * reasoning. The only attendance instance entry point is this daily-sheet sign hook.
 *
 * P7 wave 1 (FR-WFL-4, CONVENTIONS §1 — the arrow is `WFL → BIL`): `onModuleInit` ADDITIVELY
 * also registers the invoice issue's client-approval blocker on `money/billing`'s
 * `invoiceClientApprovalHooks` (`subscriptions/invoice-client-approval.ts`). Same name-keyed
 * replace-on-reconstruct reasoning.
 *
 * E2E-R02-014 (CONVENTIONS §1 — the arrow is `WFL → PAY`/`WFL → DIS`): `onModuleInit`
 * ADDITIVELY also registers the settlement-refresh subscriber on `money/payroll`'s
 * `runFinishedHooks` (`subscriptions/disbursement-refresh.ts`) — a newly frozen payment run
 * refreshes the month's settlements and their unfiled instructions. Same
 * name-keyed replace-on-reconstruct reasoning.
 */
@Module({
  controllers: [ApprovalController, NotificationsController, EscalationController, ClosePolicyController],
})
export class WorkflowModule implements OnModuleInit {
  onModuleInit(): void {
    registerAttendanceDayApprovalReader(readAttendanceDayApprovals)
    registerNotificationSubscriptions()
    registerEditReopenSubscriptions()
    registerCloseSubscriptions()
    registerInvoiceClientApprovalSubscriptions()
    registerBillingRunClientApprovalSubscriptions()
    registerSignSubscriptions()
    registerDisbursementRefreshSubscriptions()
  }
}
