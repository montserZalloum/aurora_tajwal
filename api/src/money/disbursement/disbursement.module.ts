import { Module } from '@nestjs/common'

/**
 * P5-T13 — the disbursement HTTP surface (`money/disbursement`).
 *
 * Routes this lane will register (spec §4): `POST /settlements`, `GET /settlements/{id}`,
 * `POST /settlements/{id}/settle`, `POST /payments/files`,
 * `GET /payments/files/{id}/export`, `POST /payments/files/{id}/transmit`,
 * `POST /payments/files/{id}/recall`, `POST /payments/{id}/hold`,
 * `POST /payments/{id}/release`, `PUT /payments/{id}/channel-data`,
 * `GET /payments/held?scope=`.
 *
 * Factories it imports from `./index.js`: `createSettlementService`,
 * `createPaymentInstructionService`, `createPaymentFileService`,
 * `createSuspenseBalanceService`. `settle` owns INV-6's SECOND truncation site.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class DisbursementModule {}
