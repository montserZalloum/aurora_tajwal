import { Module } from '@nestjs/common'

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
 *   BatchController          P6-T05 `/approvals/{station}/batch`
 *   NotificationController   P6-T08 `/notifications`, SSE event on `/api/events`
 *   EscalationController     P6-T09 `/approvals/stats`, `/queue-slas`
 *   ClosePolicyController    P6-T11 `/close-policies`, the phase-5 close hooks
 *
 * Delegation CRUD (`/delegations`) stays on `IamPhase1Module` (landed phase 1,
 * PD-450) — nothing here duplicates it.
 */
@Module({})
export class WorkflowModule {}
