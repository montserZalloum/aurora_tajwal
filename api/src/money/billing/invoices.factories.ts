import { owedBy } from './not-implemented.js'
import type { InvoiceService, InvoiceTemplateService, NonLaborService } from './index.js'
import { createPgInvoiceService } from './invoices/service.js'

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
  return createPgInvoiceService()
}

export function createInvoiceTemplateService(): InvoiceTemplateService {
  return owedBy('InvoiceTemplateService', 'P7-T07')
}

export function createNonLaborService(): NonLaborService {
  return owedBy('NonLaborService', 'P7-T07')
}
