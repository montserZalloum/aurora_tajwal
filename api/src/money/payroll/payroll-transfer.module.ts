import { Module } from '@nestjs/common'
import { PayrollTransferController } from './payroll-transfer.controller.js'

/**
 * P5-T14 — the internal-transfer HTTP surface (`money/payroll`).
 *
 * Routes (spec §4): `POST /internal-transfers/preview`, `POST /internal-transfers`,
 * `POST /internal-transfers/{id}/apply`, `POST /internal-transfers/{id}/void`.
 *
 * Factories it imports from `./index.js`: `createInternalTransferService`,
 * `createDuplicateDetector` (the INV-4 detective half; no route of its own — it is
 * reached from the run / operations side).
 */
@Module({ controllers: [PayrollTransferController] })
export class PayrollTransferModule {}
