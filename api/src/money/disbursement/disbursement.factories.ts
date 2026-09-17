import type {
  PaymentFileService,
  PaymentInstructionService,
  SettlementService,
  SuspenseBalanceService,
} from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T13 owes this file — settlements, payment instructions, channels, hold/release,
 * payment files, recall (spec §1.7, §2.16; INV-6/INV-13/INV-14; tasks.md T13).
 *
 * `assemble` gathers a person's slips across contracts AND across a free-date cycle's
 * monthly halves into ONE settlement; `settle` is INV-6's SECOND and LAST truncation site
 * (`net_payable = truncate(net, 2)`, written only under `tajwal.settle_write`).
 *
 * Routes `DisbursementModule` will register: `POST /settlements`, `GET /settlements/{id}`,
 * `POST /settlements/{id}/settle`, `POST /payments/files`,
 * `GET /payments/files/{id}/export`, `POST /payments/files/{id}/transmit`,
 * `POST /payments/files/{id}/recall`, `POST /payments/{id}/hold`,
 * `POST /payments/{id}/release`, `PUT /payments/{id}/channel-data`,
 * `GET /payments/held?scope=`.
 */

export function createSettlementService(): SettlementService {
  return owedBy('SettlementService', 'P5-T13')
}

export function createPaymentInstructionService(): PaymentInstructionService {
  return owedBy('PaymentInstructionService', 'P5-T13')
}

export function createPaymentFileService(): PaymentFileService {
  return owedBy('PaymentFileService', 'P5-T13')
}

export function createSuspenseBalanceService(): SuspenseBalanceService {
  return owedBy('SuspenseBalanceService', 'P5-T13')
}
