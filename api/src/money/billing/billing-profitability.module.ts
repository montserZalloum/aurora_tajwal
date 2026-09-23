import { Module } from '@nestjs/common'
import { BillingProfitabilityController } from './profitability/controller.js'

/** P7-T11 snapshot reads and the synchronous profitability compute/job seam. */
@Module({
  controllers: [BillingProfitabilityController],
})
export class BillingProfitabilityModule {}
