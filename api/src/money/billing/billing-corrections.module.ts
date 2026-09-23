import { Module } from '@nestjs/common'
import { BillingCorrectionsController } from './corrections/controller.js'

@Module({ controllers: [BillingCorrectionsController] })
export class BillingCorrectionsModule {}
