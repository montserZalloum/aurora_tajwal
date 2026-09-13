import { Module } from '@nestjs/common'
import {
  OvertimeAuthorizationController,
  OvertimeController,
} from './authorisation/overtime-authorization.controller.js'

/**
 * P3-T10 — POST /overtime-authorizations · GET /overtime-authorizations ·
 * GET /overtime-authorizations/policy-report (PD-145); P3-T28 (PD-343) added
 * POST /overtime-authorizations/{id}/revoke and GET /overtime/unauthorised once
 * `overtime-routes.spec.ts` existed to assert them (PD-179's falsifier-first rule).
 *
 * Was registered EMPTY by the orchestrator before the wave started, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1: `app.module.ts`
 * is the one file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own `controllers`
 * array and the files it imports.
 */
@Module({ controllers: [OvertimeAuthorizationController, OvertimeController] })
export class AttendanceAuthorisationModule {}
