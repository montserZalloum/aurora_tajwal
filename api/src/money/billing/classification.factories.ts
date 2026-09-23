import type { BillingClassificationWriter, CheckoutBandCrossCheck, SignedSheetParser } from './index.js'
import { checkoutBandCrossCheck } from './classification/band-cross-check.js'
import { buildBillingClassificationWriter } from './classification/writer.js'
import { signedSheetParser } from './classification/signed-sheet-parser.js'

/**
 * P7-T06 — `billing_classification`, written as a MAPPING of the persisted
 * `day_classification` row for every source (R-1).
 *
 * Until the lane lands, the factory THROWS and names the task that owes it.
 */

export function createBillingClassificationWriter(): BillingClassificationWriter {
  return buildBillingClassificationWriter()
}

export function createSignedSheetParser(): SignedSheetParser {
  return signedSheetParser
}

export function createCheckoutBandCrossCheck(): CheckoutBandCrossCheck {
  return checkoutBandCrossCheck
}
