import { Module } from '@nestjs/common'
import { FlipController } from './flip.controller.js'
import { startFlipPreviewCleanup } from './flip/preview-cleanup.js'

/**
 * P2-T10 — POST /flips?preview=true · POST /flips · GET /flips · GET /flips/{id}
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [FlipController] })
export class RosteringFlipModule {
  constructor() {
    startFlipPreviewCleanup()
  }
}
