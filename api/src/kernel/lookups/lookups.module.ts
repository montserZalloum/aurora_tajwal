import { Module } from '@nestjs/common'
import { JobTitleController } from './job-title.controller.js'
import { LookupsController } from './lookups.controller.js'

/**
 * kernel/lookups — the A-6 catalogue (nationalities, contract types, banks,
 * allowance types, settlement categories, non-labor kinds) and A-5's job titles,
 * grades and effective-dated default rates. P1-T04 owns what is inside.
 *
 * It is a module of its own, registered by the orchestrator in `app.module.ts`
 * before the lanes start, for the reason `IdentityModule` is: `app.module.ts` is
 * the one file every phase-1 lane would otherwise edit, and three lanes editing
 * one file in one working tree is how a wave loses work. The orchestrator wires
 * the module once; each lane owns only its own module's `controllers` array.
 */
@Module({ controllers: [LookupsController, JobTitleController] })
export class LookupsModule {}
