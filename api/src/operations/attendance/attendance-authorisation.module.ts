import { Module } from '@nestjs/common'
import { OvertimeAuthorizationController } from './authorisation/overtime-authorization.controller.js'

/**
 * P3-T10 — POST /overtime-authorizations · GET /overtime-authorizations ·
 * GET /overtime-authorizations/policy-report (PD-145).
 *
 * `POST /overtime-authorizations/{id}/revoke` and `GET /overtime/unauthorised` are
 * DELIBERATELY NOT REGISTERED (PD-179): no spec in this wave asserts either, they are
 * P3-T26/P3-T28's own falsifiers to write first, and a route with no spec behind it is how a
 * control ends up present, green and dead (`attendance-import.module.ts`'s own ruling).
 *
 * Was registered EMPTY by the orchestrator before the wave started, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1: `app.module.ts`
 * is the one file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own `controllers`
 * array and the files it imports.
 */
@Module({ controllers: [OvertimeAuthorizationController] })
export class AttendanceAuthorisationModule {}
