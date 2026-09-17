import { Module } from '@nestjs/common'
import { PayCycleController } from './pay-cycle.controller.js'

/**
 * P5-T17 — the free-date cycle HTTP surface (`money/payroll`).
 *
 * Routes (spec §4): `POST /pay-cycles`, `PUT /pay-cycles/{id}`,
 * `POST /pay-cycles/{id}/participants`, `POST /pay-cycles/{id}/close-by-decision`,
 * `GET /pay-cycles` (PD-421), `GET /pay-cycles/{id}/halves`.
 *
 * Factories it imports from `./index.js`: `createPayCycleService`,
 * `createCycleWindowBreachDetector` (no route of its own; it raises
 * `review_queue(cycle_window_breach)` and is reached from the run / operations side and
 * from the gate spec directly).
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({ controllers: [PayCycleController] })
export class PayCycleModule {}
