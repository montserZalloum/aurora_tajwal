import { Module } from '@nestjs/common'
import { NonLaborController } from './non-labor/non-labor.controller.js'
import { InvoiceTemplateController } from './templates/invoice-template.controller.js'

/** P7-T07 catalog routes: invoice templates and non-labor items/usage. */
@Module({
  controllers: [InvoiceTemplateController, NonLaborController],
})
export class BillingCatalogModule {}
