import type { MeasuredQueueKind } from '@tajwal/contracts'
import { registerQueueRechecks, type QueueRecheck } from '../../../operations/attendance/index.js'
import { billingNoRateRecheck } from './billing-no-rate.js'

/**
 * The billing module's re-check per `measured` queue kind it owns (`QUEUE_KIND_LIFECYCLE`).
 * A new such kind does not compile until it has its entry here.
 */
const BILLING_QUEUE_RECHECKS = {
  billing_no_rate: billingNoRateRecheck,
} as const satisfies { readonly [K in MeasuredQueueKind<'billing'>]: QueueRecheck }

export function registerBillingQueueRechecks(): void {
  registerQueueRechecks('billing', BILLING_QUEUE_RECHECKS)
}
