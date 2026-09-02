import { Module } from '@nestjs/common'
import { IdentifierController } from './identifier.controller.js'
import { PersonController } from './person.controller.js'

/**
 * The identity module's controllers (P1-T05: persons and the four identifier
 * chains). NOT yet imported by `api/src/app.module.ts` — two other lanes
 * (`kernel/org`, `kernel/lookups`) are landing in the same working tree and
 * `app.module.ts` is the one file all three would collide on, so the orchestrator
 * adds the single `imports: [IdentityModule]` (or an equivalent controllers-array
 * entry, matching how `AppModule` currently lists controllers directly) line once
 * this task lands.
 */
@Module({
  controllers: [PersonController, IdentifierController],
})
export class IdentityModule {}
