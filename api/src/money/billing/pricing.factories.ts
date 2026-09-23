import type { LinePricer, RateResolver } from './index.js'
import { createLinePricerImpl } from './pricing/line-pricer.js'
import { createRateResolverImpl } from './pricing/rate-resolver.js'

/** P7-T05 — the §2.2 rate chain and §2.3 classification-to-line mapper. */

export function createRateResolver(): RateResolver {
  return createRateResolverImpl()
}

export function createLinePricer(): LinePricer {
  return createLinePricerImpl(createRateResolverImpl())
}
