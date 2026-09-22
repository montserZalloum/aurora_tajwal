import { owedBy } from './not-implemented.js'
import type { LinePricer, RateResolver } from './index.js'

/**
 * P7-T05 — the sale-rate precedence chain (spec §2.2) and the classification-to-line
 * mapper (spec §2.3).
 *
 * Until the lane lands, both factories THROW and name the task that owes them — a factory
 * that returned a plausible empty object would let a caller answer for a service nobody
 * has written (`not-implemented.ts`).
 */

export function createRateResolver(): RateResolver {
  return owedBy('RateResolver', 'P7-T05')
}

export function createLinePricer(): LinePricer {
  return owedBy('LinePricer', 'P7-T05')
}
