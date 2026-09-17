import type {
  AdvanceReconciliationService,
  AdvanceRecoveryService,
  AdvanceService,
} from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T11 owes this file — advances, installments, reconciliation, recovery
 * (spec §1.5, §2.12; BR-12/INV-17; tasks.md T11).
 *
 * `INV-17` is at the schema: `voucher_no NOT NULL` + non-empty, `person_id NOT NULL`. A
 * write-off needs a reason code and a SECOND approver (`advance_recovery_write_off_*`).
 * Balance = approved − Σ POSTED installments, never future-scheduled ones (H6).
 *
 * Routes `PayrollAdvanceModule` will register: `POST /advance-windows`,
 * `POST /advances`, `POST /advances/{id}/review`, `…/approve`, `…/voucher`, `…/disburse`,
 * `GET /advances/reconciliation?cycle=`, `POST /advances/{id}/recovery`,
 * `…/recovery/stage`, `…/write-off`.
 */

export function createAdvanceService(): AdvanceService {
  return owedBy('AdvanceService', 'P5-T11')
}

export function createAdvanceReconciliationService(): AdvanceReconciliationService {
  return owedBy('AdvanceReconciliationService', 'P5-T11')
}

export function createAdvanceRecoveryService(): AdvanceRecoveryService {
  return owedBy('AdvanceRecoveryService', 'P5-T11')
}
