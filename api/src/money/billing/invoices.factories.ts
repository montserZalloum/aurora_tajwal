import { owedBy } from './not-implemented.js'
import type { InvoiceService, InvoiceTemplateService, NonLaborService } from './index.js'
import { PgNonLaborService } from './non-labor/non-labor.service.js'
import { PgInvoiceTemplateService } from './templates/invoice-template.service.js'

/**
 * P7-T07 — invoices, invoice templates and non-labor items/usage (spec §1.2, §2.6, §2.11,
 * FR-BIL-2).
 *
 * Routes `BillingInvoiceModule` registers: `POST /invoices/preview`, `POST /invoices`,
 * `POST /invoices/{id}/regenerate`, `POST /invoices/{id}/issue`, `POST /invoices/{id}/cancel`,
 * `POST /invoices/{id}/supersede`, `GET /invoices`, `GET /invoices/{id}`,
 * `GET /invoices/{id}/preview.html`, `POST /invoices/{id}/credit-notes`, the credit-note
 * transitions, `GET/POST/PUT /invoice-templates`, and `GET/POST/PUT /non-labor-items` +
 * `/non-labor-usage`.
 *
 * Until the lane lands, each factory THROWS and names the task that owes it.
 */

export function createInvoiceService(): InvoiceService {
  return owedBy('InvoiceService', 'P7-T07')
}

export function createInvoiceTemplateService(): InvoiceTemplateService {
  return new PgInvoiceTemplateService()
}

export function createNonLaborService(): NonLaborService {
  return new PgNonLaborService()
}
