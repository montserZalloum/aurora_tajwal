import { Module } from '@nestjs/common'
import { registerBillingQueueRechecks } from './queue-rechecks/index.js'
import { BillingRunController } from './run/controller.js'

@Module({ controllers: [BillingRunController] })
export class BillingRunModule {
  constructor() {
    registerBillingQueueRechecks()
  }
}

