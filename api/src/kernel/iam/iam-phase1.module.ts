import { Module } from '@nestjs/common'
import { DelegationController } from './delegation.controller.js'
import { RoleFieldVisibilityController, UsersAdminController } from './users-admin.controller.js'

/** kernel/iam, phase 1: user administration (A-13), the client-rep lifecycle (A-18) and
 * delegations. P1-T09 owns the controllers inside. See `kernel/lookups/lookups.module.ts`.
 *
 * `GET /users` is NOT here: it stays on `UserController`, registered on `AppModule`, which
 * `gates/p0/pagination-row-count.spec.ts` asserts the page window of. Two handlers for one
 * route is how two answers to "who are the users" come to exist, so this module adds only
 * the verbs phase 0 did not have — and P1-FIX-19 changed that one handler's BODY to
 * `UserAdminService.list` rather than adding a second. */
@Module({
  controllers: [UsersAdminController, RoleFieldVisibilityController, DelegationController],
})
export class IamPhase1Module {}
