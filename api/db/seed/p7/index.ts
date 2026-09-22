/**
 * Phase 7's seed (spec §6, R-14): the non-labor kinds and catalogue, one invoice template per seeded
 * client, the billing rules at their phase-7 template versions, an AMCO-shaped profile resolving
 * `checkout_threshold` + `by_checkout_time`, sample quotations, and the `unconfirmed` tags on the
 * commercial terms (DD-8, DD-10, DD-18, the SV rate).
 *
 * NOT WIRED into `seedThrough` yet: until P7-T17 lands, `seedPhase7` THROWS and names the task that
 * owes it, so a spec written in P7-T04 fails for that reason and `pnpm db:seed` is unaffected.
 */
export async function seedPhase7(): Promise<void> {
  throw new Error('seedPhase7 is not implemented yet — P7-T17 owes it')
}
