import type { CycleWindowBreachDetector, PayCycleService } from './index.js'
import { createPayCycleService as createService } from './cycles/service.js'
import { createCycleWindowBreachDetector as createDetector } from './cycles/window-breach.js'

/**
 * P5-T17 — free-date cycles: entity, participation, halves, advance batch, close by
 * decision, window breach (spec §1.1, §2.14; FR-PAY-16/BR-19/BR-20; tasks.md T17).
 *
 * A free-date cycle is first-class: its own population, pay model, advance batch and ONE
 * settlement. Attendance outside `[period_start, period_end]` raises
 * `review_queue(cycle_window_breach)` rather than being absorbed silently.
 *
 * Routes `PayCycleModule` registers: `POST /pay-cycles`, `PUT /pay-cycles/{id}`,
 * `POST /pay-cycles/{id}/participants`, `POST /pay-cycles/{id}/close-by-decision`,
 * `GET /pay-cycles` (PD-421), `GET /pay-cycles/{id}/halves`. The detector has no route
 * of its own.
 */

export function createPayCycleService(): PayCycleService {
  return createService()
}

export function createCycleWindowBreachDetector(): CycleWindowBreachDetector {
  return createDetector()
}
