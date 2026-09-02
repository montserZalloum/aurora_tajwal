import { Module } from '@nestjs/common'
import { ResolveController } from './resolve.controller.js'

/** kernel/identity, badge resolution and unresolved sightings (E-4, PRD §3.5).
 * P1-T07 owns the controllers inside. */
@Module({ controllers: [ResolveController] })
export class ResolveModule {}
