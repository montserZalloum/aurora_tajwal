import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { startQueueRecheckSweep } from './queues/auto-close.js'
import { QueueController } from './queues/queue.controller.js'
import { registerAttendanceQueueRechecks } from './queues/rechecks/index.js'

/**
 * P3-T09 — POST /review-queue/{id}/assign · /defer · /escalate · /resolve
 * P3-T26 — GET /review-queue · GET /review-queue/{id}, landed behind the orchestrator's
 * falsifier `test/gates/p3/review-queue-reads.spec.ts` (PD-179's «spec FIRST» satisfied
 * rather than waived — see `queue.controller.ts`'s own header).
 *
 * Registered empty by the orchestrator before the wave started, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1:
 * `app.module.ts` is the one file every lane would otherwise edit, and several lanes
 * editing one file in one working tree is how a wave loses work. This lane owns only this
 * module's own `controllers` array and the files it imports.
 */
@Module({ controllers: [QueueController] })
export class AttendanceQueueModule implements OnApplicationBootstrap {
  /** The queue owns the auto-close sweep (`queues/auto-close.ts`); every owning module
   *  registers its own re-checks in its constructor, so the sweep starts only once the whole
   *  application is bootstrapped. */
  constructor() {
    registerAttendanceQueueRechecks()
  }

  onApplicationBootstrap(): void {
    startQueueRecheckSweep()
  }
}
