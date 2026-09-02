import { Module } from '@nestjs/common'
import { MobilizationController } from './mobilization.controller.js'

/** kernel/identity, bulk mobilization (E-8, كشف المباشرات). P1-T10b owns the controllers inside. */
@Module({ controllers: [MobilizationController] })
export class MobilizationModule {}
