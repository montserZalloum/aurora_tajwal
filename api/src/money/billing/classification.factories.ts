import { owedBy } from './not-implemented.js'
import type { BillingClassificationWriter, CheckoutBandCrossCheck, SignedSheetParser } from './index.js'

/**
 * P7-T06 — `billing_classification`, written as a MAPPING of the persisted
 * `day_classification` row for every source (R-1).
 *
 * Until the lane lands, the factory THROWS and names the task that owes it.
 */

export function createBillingClassificationWriter(): BillingClassificationWriter {
  return owedBy('BillingClassificationWriter', 'P7-T06')
}

export function createSignedSheetParser(): SignedSheetParser {
  return owedBy('SignedSheetParser', 'P7-T06')
}

export function createCheckoutBandCrossCheck(): CheckoutBandCrossCheck {
  return owedBy('CheckoutBandCrossCheck', 'P7-T06')
}
