import { Module } from '@nestjs/common'
import { QuotationController } from './quotations/controller.js'

@Module({ controllers: [QuotationController] })
export class BillingQuotationModule {}
