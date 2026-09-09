import type { Tx } from '../../../platform/db/tx.js'
import { owedBy } from '../not-implemented.js'

/**
 * §2.16's silent-alert half — P3-T31 (PD-332). The orchestrator's stub: it THROWS and names the
 * task that owes it (`not-implemented.ts`'s rule), so `device-silence-reconcile.spec.ts` is red
 * on the throw and never on a missing export. The lane replaces the body, not the signature.
 *
 * `asOf` IS A PARAMETER AND NEVER `now()` — `queues/escalation.job.ts`'s own reasoning: a job
 * that read the clock could only be tested by moving the clock.
 */
export async function reconcileDeviceSilence(
  tx: Tx,
  asOf: string,
): Promise<{ raised: number; cleared: number }> {
  return owedBy('reconcileDeviceSilence', 'P3-T31', { tx, asOf })
}
