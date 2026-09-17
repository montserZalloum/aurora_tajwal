import { Module } from '@nestjs/common'

/**
 * P5-T14 — the internal-transfer HTTP surface (`money/payroll`).
 *
 * Routes this lane will register (spec §4): `POST /internal-transfers`,
 * `POST /internal-transfers/{id}/apply`, `POST /internal-transfers/{id}/void`.
 *
 * Factories it imports from `./index.js`: `createInternalTransferService`,
 * `createDuplicateDetector` (the INV-4 detective half; no route of its own).
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class PayrollTransferModule {}
