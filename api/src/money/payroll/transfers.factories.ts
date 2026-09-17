import { createDuplicateDetector as createDetector } from './duplicates/detector.js'
import type { DuplicateDetector, InternalTransferService } from './index.js'
import { createInternalTransferService as createService } from './transfers/service.js'

/**
 * P5-T14 — internal transfers + the `INV-4` detector (spec §2.15, §2.20;
 * IR-8/BR-18; tasks.md T14).
 *
 * `apply()` marks the source line `payable = false` with `source_status = 'transferred'`
 * (visible, not deleted) and writes `transfer_in` on the target, both carrying `transfer_id`,
 * in ONE transaction. The detector is the DETECTIVE half of INV-4 and is stated as such.
 *
 * Routes `PayrollTransferModule` registers: `POST /internal-transfers/preview`,
 * `POST /internal-transfers`, `POST /internal-transfers/{id}/apply`, `…/void`.
 */

export function createInternalTransferService(): InternalTransferService {
  return createService()
}

export function createDuplicateDetector(): DuplicateDetector {
  return createDetector()
}
