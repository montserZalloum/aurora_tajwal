import { Module } from '@nestjs/common'
import { ClassificationController } from './classification.controller.js'

/**
 * P4-T10 — the classification HTTP surface (`operations/classification`).
 *
 * A lane-owned Nest module, the phase-3 pattern: the orchestrator registers this module
 * in `AppModule` once, and the lane owns everything inside it. No providers: the
 * controller builds its services per request (see the controller's own header).
 */
@Module({
  controllers: [ClassificationController],
})
export class ClassificationModule {}
