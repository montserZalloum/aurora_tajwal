/**
 * \`HOLIDAYS_2026\` with per-client recognition, and the special-period windows — Ramadan plus the prototype's three \`SPECIAL_MONTHS\` re-expressed.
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
export async function loadCalendar(): Promise<void> {
  console.warn('[seed] loadCalendar — not implemented yet (P2-T11-2 owes it, spec §6)')
}

/**
 * The special-period WINDOWS (FR-ROS-5a, BR-17, PD-9) — the second half of this file, run
 * as its own step because a window names a `roster_pattern_id` and cannot be written
 * before `loadPatterns()` has created one.
 *
 * NOT IMPLEMENTED — P2-T11-2 owes it (spec §6). No-op with a warning, for the reason the
 * loader above gives.
 */
export async function loadSpecialPeriods(): Promise<void> {
  console.warn('[seed] loadSpecialPeriods — not implemented yet (P2-T11-2 owes it, spec §6)')
}
