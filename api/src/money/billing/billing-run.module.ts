import { Module } from '@nestjs/common'
import { BillingRunController } from './run/controller.js'

@Module({ controllers: [BillingRunController] })
export class BillingRunModule {}

