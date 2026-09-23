import { Module } from '@nestjs/common'
import { BillingReconciliationController } from './reconciliation/controller.js'

@Module({ controllers: [BillingReconciliationController] })
export class BillingReconciliationModule {}
