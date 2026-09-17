import { Module } from '@nestjs/common'
import { DisbursementController } from './disbursement.controller.js'

/**
 * P5-T13 — the disbursement HTTP surface (`money/disbursement`).
 *
 * Routes registered (spec §4): `POST /settlements`, `GET /settlements/{id}`,
 * `POST /settlements/{id}/settle`, `POST /payments/files`,
 * `GET /payments/files/{id}/export`, `POST /payments/files/{id}/transmit`,
 * `POST /payments/files/{id}/recall`, `POST /payments/{id}/hold`,
 * `POST /payments/{id}/release`, `PUT /payments/{id}/channel-data`,
 * `GET /payments/held?scope=`.
 *
 * The factories it calls are from `./index.js`; `settle` owns INV-6's SECOND truncation site.
 */
@Module({ controllers: [DisbursementController] })
export class DisbursementModule {}
