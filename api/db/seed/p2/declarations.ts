/**
 * The Maint-style D/N/OFF + \"12*2\" declaration for one Cementra department — 24 declared on 12×2 against 39 employed.
 *
 * NOT IMPLEMENTED — P2-T11-2 owes it (spec §6).
 *
 * It is a no-op that SAYS SO on stderr rather than a throw, because `seedAll()` is what
 * `gates/p0/seed-idempotent.spec.ts` and `gates/p1/seed-idempotent.spec.ts` call: a throw
 * here would turn two finished phases red for a task that has not started. The honest red
 * is in `gates/p2/seed-idempotent.spec.ts`, whose floor names every one of the twelve
 * tables the rostering seed left empty — a better failure than a throw, because it lists
 * all of them instead of stopping at the first.
 */
export async function loadDeclarations(): Promise<void> {
  console.warn('[seed] loadDeclarations — not implemented yet (P2-T11-2 owes it, spec §6)')
}
