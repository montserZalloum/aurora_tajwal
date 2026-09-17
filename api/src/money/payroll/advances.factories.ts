import type {
  AdvanceReconciliationService,
  AdvanceRecoveryService,
  AdvanceService,
} from './index.js'
import { createAdvanceService as createService } from './advances/service.js'
import { createAdvanceReconciliationService as createReconciliation } from './advances/reconciliation.js'
import { createAdvanceRecoveryService as createRecovery } from './advances/recovery.service.js'

/**
 * P5-T11 — the advances lane's factories (spec §1.5, §2.12; BR-12/INV-17/INV-20).
 *
 * `INV-17` is at the schema: `person_id NOT NULL`, `voucher_no` non-empty at any status
 * and required from `disbursed` (0507's `advance_voucher_not_blank` /
 * `advance_voucher_has_key`), plus the partial unique `advance_voucher_unique` for a
 * duplicate voucher inside one entity. Balance = approved − Σ POSTED instalments, never
 * the future-scheduled mirage (H6). A write-off needs a reason code and a SECOND
 * approver (`advance_recovery_write_off_*`, 0507) and posts through the phase-0
 * override trigger.
 *
 * `createAdvanceRecoveryService` also exposes `detect` (the run's post-person-pass
 * sweep), which is not on the `AdvanceRecoveryService` interface because no spec drives
 * it through the barrel yet.
 */

export function createAdvanceService(): AdvanceService {
  return createService()
}

export function createAdvanceReconciliationService(): AdvanceReconciliationService {
  return createReconciliation()
}

export function createAdvanceRecoveryService(): AdvanceRecoveryService {
  return createRecovery()
}
