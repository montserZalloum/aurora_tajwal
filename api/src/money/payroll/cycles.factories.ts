import type { CycleWindowBreachDetector, PayCycleService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T17 owes this file — free-date cycles: entity, participation, halves, advance batch,
 * window breach, close by decision (spec §1.1, §2.14; FR-PAY-16/BR-18/BR-19/BR-20;
 * tasks.md T17).
 *
 * A free-date cycle is first-class: its own population, pay model, advance batch and ONE
 * settlement. Attendance outside `[period_start, period_end]` raises
 * `review_queue(cycle_window_breach)` rather than being absorbed silently.
 *
 * Routes `PayCycleModule` will register: `POST /pay-cycles`, `PUT /pay-cycles/{id}`,
 * `POST /pay-cycles/{id}/participants`, `POST /pay-cycles/{id}/close-by-decision`,
 * `GET /pay-cycles/{id}/halves`.
 */

export function createPayCycleService(): PayCycleService {
  return owedBy('PayCycleService', 'P5-T17')
}

export function createCycleWindowBreachDetector(): CycleWindowBreachDetector {
  return owedBy('CycleWindowBreachDetector', 'P5-T17')
}
