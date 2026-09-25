import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Grace, discretion, and the cleaning engine's own windows (phase-3 spec §2.5, §2.8, §3).
 *
 * WIDENED IN PHASE 3, and this was the largest gap the contracts found. Phase 0
 * shipped `{enabled, grace_minutes, daily_cap_minutes}`. Spec §3 names seven
 * parameters this rule kind must carry, and **`discretion_ceiling_hours` was one of
 * them** — so the 422 that §4's `PUT /attendance/{id}` row demands («1 h 30 above
 * the 1.0 h ceiling → 422 unless attached to an approved override») had nothing to
 * resolve a ceiling FROM. A refusal with no threshold behind it is not a control.
 *
 * `grace_minutes` → `lateness_grace_minutes`, deliberately renamed rather than kept
 * as an alias. The old name reads as «minutes of grace» and the value is specifically
 * about ARRIVING LATE (§2.8: «when `in_at ≤ shift_window_start + lateness_grace_minutes`,
 * the day carries no lateness flag»), which is a different thing from a tolerance on
 * the day's total. Two names for one number is how the second one gets used.
 *
 * `daily_cap_minutes` is DROPPED, and its absence is a finding rather than a
 * simplification: nothing in the PRD, in requirements §9.1 or in the phase-3 spec
 * describes a daily cap on grace, and grace ADDS NO HOURS at all (§2.8 — it is
 * written as an adjustment with `from = to`, and 0301 CHECKs that). A cap on a
 * quantity that is always zero is a parameter that can only ever mislead.
 *
 * WHY THE CLEANING WINDOWS LIVE HERE and not in a kind of their own: §3's table puts
 * them here, and they are the same kind of thing — site-local tolerances a supervisor
 * argues about. `duplicate_window_minutes` and `noise_pair_minutes` are the two the
 * corpus measures (48 same-state duplicates ≤ 3 min, 13 noise pairs ≤ 5 min in July);
 * `max_span_hours` and `pairing_window_hours` are §2.6's cap and window.
 */
export const gracePolicyParameters = z.strictObject({
  enabled: templateEnabled,
  /** §2.8. Late by this much or less: no lateness flag, no deduction, and NO added hours. */
  lateness_grace_minutes: z.int().min(0).max(240).default(15),
  /**
   * BR-16's ceiling, in hours as a decimal STRING (INV-5: never a JS number).
   * A discretionary adjustment above it is refused unless it hangs off an approved
   * `override`. `"0"` means every discretion needs an override; there is no value
   * meaning «unlimited», because an unlimited discretion is what this parameter exists
   * to stop.
   */
  discretion_ceiling_hours: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "1.0000"')
    .default('1.0000'),
  /**
   * Whether a first-day-back allowance may be granted at this scope (§2.8).
   *
   * A BOOLEAN, not the reason code's id, and the change is deliberate. Spec §3 names this
   * parameter `first_day_back_allowance_reason_code`, which would put a foreign key to a
   * catalogue row inside a rule's parameters — a coupling the rules engine has nowhere else,
   * and one that cannot carry a value: a nullable id defaults to `null`, and phase 0's
   * completeness gate counts a null as UNFILLED, deliberately («a rule set is never partially
   * specified»). Rather than widen that control to fit one parameter, the rule carries the
   * POLICY and the reason code is found by its own well-known code in `reason_code`, which is
   * where every other reason code in this system is found. PD-121.
   */
  first_day_back_allowance_enabled: z.boolean().default(false),
  /** §2.5: two punches of the SAME state within this window collapse. 48 in the corpus. */
  duplicate_window_minutes: z.int().min(0).max(120).default(3),
  /** §2.5: an in→out pair shorter than this is noise, not a shift. 13 in the corpus. */
  noise_pair_minutes: z.int().min(0).max(120).default(5),
  /** §2.5: a pair longer than this is flagged `over_20h_span`. Never auto-closed. */
  max_span_hours: z.int().min(1).max(48).default(20),
  /** §2.6: how far back the pairer will look for an open check-in. */
  pairing_window_hours: z.int().min(1).max(48).default(20),
  /**
   * §2.13/§2.17 (PD-544): how far a FINISHED contract-month's actual hours may sit from its
   * roster hours, or from its share of the client-declared hours, before the detector raises
   * a `roster_mismatch` item. Whole hours per contract-month, strict `>` (PD-311). T-13
   * applies the same resolved value to each row when its slider is not moved.
   *
   * It lives here for the reason the cleaning windows do: it is a site-local tolerance a
   * supervisor argues about, and this kind already resolves per contract through the system
   * rule set, the site profiles (A-11) and any department rule (A-10), most specific first.
   *
   * 24 h, not PD-311's 4 h: on the August reference data a 4 h band flagged 252 of 739
   * contracts (the typical contract sits 16 h under its roster), a queue nobody clears.
   * Three standard shifts is the owner's number to confirm, not a sourced one.
   */
  roster_mismatch_tolerance_hours: z.int().min(0).max(744).default(24),
})
export type GracePolicyParameters = z.infer<typeof gracePolicyParameters>
