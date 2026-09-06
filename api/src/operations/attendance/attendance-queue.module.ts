import { Module } from '@nestjs/common'
import { QueueController } from './queues/queue.controller.js'

/**
 * P3-T09 — POST /review-queue/{id}/assign · /defer · /escalate · /resolve
 *
 * `GET /review-queue` and `GET /review-queue/{id}` are DELIBERATELY NOT REGISTERED
 * (PD-179): no api spec asserts either, and P3-T26 owes the falsifying gate spec first — see
 * `queue.controller.ts`'s own header.
 *
 * Registered empty by the orchestrator before the wave started, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1:
 * `app.module.ts` is the one file every lane would otherwise edit, and several lanes
 * editing one file in one working tree is how a wave loses work. This lane owns only this
 * module's own `controllers` array and the files it imports.
 */
@Module({ controllers: [QueueController] })
export class AttendanceQueueModule {}
