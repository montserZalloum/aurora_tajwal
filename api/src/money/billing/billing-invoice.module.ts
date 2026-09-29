import { Module } from '@nestjs/common'
import { registerAuditEntityScope } from '../../kernel/audit/index.js'
import { InvoiceController } from './invoices/controller.js'
import { invoiceScopeColumns } from './invoices/service.js'

@Module({ controllers: [InvoiceController] })
export class BillingInvoiceModule {
  constructor() {
    registerAuditEntityScope('invoice', invoiceScopeColumns)
  }
}
