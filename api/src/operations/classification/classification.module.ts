import { Module } from '@nestjs/common'
import { attendanceRecordWriteHooks } from '../attendance/index.js'
import { ClassificationController } from './classification.controller.js'
import { createClassificationTriggerDispatcher } from './index.js'
import { NoActiveRuleSetError, isLockedPeriodError, isSubjectHalt } from './runner.js'

/**
 * P4-T10 — the classification HTTP surface (`operations/classification`).
 *
 * A lane-owned Nest module, the phase-3 pattern: the orchestrator registers this module
 * in `AppModule` once, and the lane owns everything inside it. No providers: the
 * controller builds its services per request (see the controller's own header).
 *
 * P4-FIX-12a — AT BOOT, ONCE PER PROCESS, this module registers the attendance write
 * subscription. `operations/attendance` runs `attendanceRecordWriteHooks` inside each of its
 * write transactions; the consumer here dispatches one `attendance_change` trigger per
 * record through `createClassificationTriggerDispatcher()`, which joins the caller's
 * transaction — so the write and its classification commit together (spec §2.9). The
 * direction is classification → attendance (the allowed one): nothing under
 * `operations/attendance` imports this module.
 *
 * `AttendanceGridModule`'s registration of the out-of-roster drain is the precedent
 * (PD-335): the registry is keyed by consumer name, so the second `AppModule` construction
 * `createTestApp()` performs per spec file REPLACES this consumer rather than duplicating it.
 */
@Module({
  controllers: [ClassificationController],
})
export class ClassificationModule {
  constructor() {
    attendanceRecordWriteHooks.register('classification', async (event) => {
      const dispatcher = createClassificationTriggerDispatcher()
      // The writer's own legal entity travels on the event and is bound onto the ctx the
      // runner reads it from: an offline replay's `WriteContext` carries no entity, and
      // resolving the default entity would make the runner fail to find the row it was just
      // handed (P4-FIX-12a).
      const ctx = { ...event.ctx, legalEntityId: event.legalEntityId }
      for (const attendanceRecordId of event.attendanceRecordIds) {
        try {
          await dispatcher.dispatch({ kind: 'attendance_change', attendanceRecordId }, ctx)
        } catch (error) {
          // The three «classification never refuses the write» rules (spec §2.9,
          // P4-FIX-12a). The runner has already persisted the reason on the run row:
          //   · no effective active rule set — a run cannot exist without a `rule_set_id`;
          //   · a subject halt             — `classification_run.halts` carries both rule ids;
          //   · a locked contract-day      — `classification_run.locked_skipped` carries it.
          // Any OTHER error is a genuine defect and must fail the write.
          if (
            error instanceof NoActiveRuleSetError ||
            isSubjectHalt(error) ||
            isLockedPeriodError(error)
          ) {
            continue
          }
          throw error
        }
      }
    })
  }
}
