import { Hours, type AdjustKind } from '@tajwal/contracts'

/**
 * `apply_special_period` (spec §2.4, FR-ROS-5a) — a PURE, free function.
 *
 * "Pure" in this file's sense: it is not a method on an injected `SpecialPeriodService`
 * (no Nest DI, no `this`), and given the same arguments it always answers the same
 * thing — no database, no clock, no ambient state. P2-T09's projection walk imports it
 * directly, which is the whole reason it lives in its own module instead of inside
 * `special-period.service.ts`: a Nest-injectable service is a needless dependency for a
 * function two lines of arithmetic long, and importing the SERVICE would drag its
 * repository, its controller's error mapping and its `WriteContext` plumbing in with it.
 *
 * WHAT IS DELIBERATELY NOT HERE. Finding "the window in force on `date` for (scope,
 * pattern)" needs a database — PD-83 is precisely the finding that this could once
 * return MORE than one row, which is why a `BEFORE INSERT OR UPDATE` trigger
 * (`special_period_at_most_one_per_day`, migration 0202) makes «at most one» true at
 * write time. So the WINDOW LOOKUP stays the caller's: `windowInForce()` below takes an
 * already-fetched candidate list (the caller's own scoped SQL decides which rows are
 * candidates at all — by site, by department, by legal entity) and does the pure part —
 * picking the one that covers `date` for this pattern, trusting the trigger's guarantee
 * that there is at most one. What IS pure and IS worth sharing is the part `gate.md`'s
 * corrections single out: the FACE PRECEDENCE (PD-62), which is arithmetic and a
 * fallback chain and nothing else, and is exactly the "two copies of this precedence is
 * one copy too many" the brief warns about.
 */

export type SpecialPeriodFace = 'payroll' | 'billing'

/** Whether a client's commercial contract accepts a window's adjustment on its invoice. */
export type ContractSpecialPeriodBillingFace = 'accept_adjustment' | 'bill_original'

/** The shape `windowInForce()` and `applySpecialPeriod()` need of a candidate row. */
export type SpecialPeriodWindow = {
  id: string
  name_ar: string
  valid_from: string
  valid_to: string
  /** `null` = every pattern in scope (the EXCLUDE's own COALESCE, migration 0200). */
  roster_pattern_id: string | null
  adjust_kind: AdjustKind
  adjust_value: string
  billing_adjust_kind: AdjustKind | null
  billing_adjust_value: string | null
}

/** The trace `BreakdownEntry.special_period` renders — the window AS RESOLVED for one face. */
export type SpecialPeriodTrace = {
  id: string
  name_ar: string
  adjust_kind: AdjustKind
  adjust_value: string
  face: SpecialPeriodFace
}

export type SpecialPeriodApplication = {
  /** What `date` contributes after the window (if any) is applied. */
  seconds: number
  /** `null` when no window covers the day, or the billing face fell through to `bill_original`. */
  special_period: SpecialPeriodTrace | null
}

/** `date < valid_to`, `date >= valid_from` — half-open, like every other window here (PD-64). */
export function windowCovers(window: Pick<SpecialPeriodWindow, 'valid_from' | 'valid_to'>, date: string): boolean {
  return date >= window.valid_from && date < window.valid_to
}

/**
 * The window in force on `date` for `rosterPatternId`, out of a caller-fetched candidate
 * list — pure filtering, no I/O.
 *
 * `windows` is expected to already be scoped to the right (scope_kind, scope_ref) by the
 * caller's SQL; this only resolves the PATTERN dimension (a `null` row applies to every
 * pattern in scope) and the DATE dimension. PD-83's trigger is what makes "at most one"
 * true; if more than one candidate still matches — the trigger failed, or the caller
 * fetched an unscoped list — the FIRST match wins rather than throwing, because a walk
 * computing a projection has no user to show a 409 to. That silent tie-break is exactly
 * the shape `special_period_at_most_one_per_day()` exists to make unreachable at write
 * time; this function trusts it rather than re-deriving it.
 */
export function windowInForce(
  windows: readonly SpecialPeriodWindow[],
  date: string,
  rosterPatternId: string | null,
): SpecialPeriodWindow | null {
  for (const window of windows) {
    if (!windowCovers(window, date)) continue
    if (window.roster_pattern_id !== null && window.roster_pattern_id !== rosterPatternId) continue
    return window
  }
  return null
}

/**
 * FR-ROS-5a(c), PD-62 — the two faces, and the order they resolve in:
 *
 *   payroll face  -> (w.adjust_kind, w.adjust_value), always — a client's billing
 *                    preference is never a term of anybody's employment.
 *   billing face  -> the row's OWN billing_* pair if it carries one (a negotiated
 *                    override for this one window); otherwise the CONTRACT's
 *                    `special_period_billing_face`: `bill_original` means NO
 *                    adjustment (the client is billed the unadjusted hours),
 *                    `accept_adjustment` means the payroll pair.
 *
 * Returns `null` when the day is unadjusted on the requested face — `bill_original`
 * with no row-level override — so the caller falls back to the pattern's own seconds.
 */
function resolveFace(
  window: SpecialPeriodWindow,
  face: SpecialPeriodFace,
  contractBillingFace: ContractSpecialPeriodBillingFace,
): { adjust_kind: AdjustKind; adjust_value: string } | null {
  if (face === 'payroll') {
    return { adjust_kind: window.adjust_kind, adjust_value: window.adjust_value }
  }
  // The row-level override WINS over the contract setting (gate.md §2, this file's own
  // test): a negotiated exception for one window must not be shadowed by the standing
  // arrangement it was negotiated to depart from.
  if (window.billing_adjust_kind !== null && window.billing_adjust_value !== null) {
    return { adjust_kind: window.billing_adjust_kind, adjust_value: window.billing_adjust_value }
  }
  if (contractBillingFace === 'bill_original') return null
  return { adjust_kind: window.adjust_kind, adjust_value: window.adjust_value }
}

/**
 * `apply_special_period(seconds, date, window, face, contractBillingFace)`.
 *
 * `seconds` is what the day would otherwise contribute (the pattern's own hours, or the
 * transition day's override — spec §2.4 reads the override FIRST and this function does
 * not care which the caller resolved). `window` is the row `windowInForce()` picked for
 * `date`, or `null` when none covers it. `Hours.scale()` is the only place a duration is
 * scaled (packages/contracts/src/money.ts) — it truncates toward zero — and
 * `explicit_hours` is a VALUE, not a factor, so it replaces `seconds` outright rather
 * than multiplying it.
 */
export function applySpecialPeriod(
  seconds: number,
  date: string,
  window: SpecialPeriodWindow | null,
  face: SpecialPeriodFace,
  contractBillingFace: ContractSpecialPeriodBillingFace = 'accept_adjustment',
): SpecialPeriodApplication {
  if (window === null || !windowCovers(window, date)) {
    return { seconds, special_period: null }
  }

  const resolved = resolveFace(window, face, contractBillingFace)
  if (resolved === null) {
    return { seconds, special_period: null }
  }

  const adjustedSeconds =
    resolved.adjust_kind === 'ratio'
      ? Hours.fromSeconds(seconds).scale(resolved.adjust_value).seconds
      : Hours.fromDecimalHours(resolved.adjust_value).seconds

  return {
    seconds: adjustedSeconds,
    special_period: {
      id: window.id,
      name_ar: window.name_ar,
      adjust_kind: resolved.adjust_kind,
      adjust_value: resolved.adjust_value,
      face,
    },
  }
}
