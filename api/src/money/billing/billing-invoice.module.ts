import { Module } from '@nestjs/common'
import { InvoiceController } from './invoices/controller.js'

@Module({ controllers: [InvoiceController] })
export class BillingInvoiceModule {}
