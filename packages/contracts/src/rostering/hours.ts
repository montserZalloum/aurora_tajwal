import { Hours } from '../money.js'

/**
 * `RequiredHours` and `RosterHours` — PRD-INV-22, the defect v1.0 shipped.
 *
 * The PRD used ONE WORD for two quantities:
 *
 *   **المطلوب** (`RequiredHours`) — what the roster demands OF THE EMPLOYEE. A public
 *   holiday demands nothing, so a PH day leaves it, and `ph_adjacent_absence_reduction`
 *   (FR-ROS-4, case E10: 168 → 160 around the Eid block) is subtracted from it so a man
 *   who was absent beside a holiday does not look short. Consumed by attendance
 *   completion, the `shifts` pay model, absence and `all_or_prorate`.
 *
 *   **`RosterHours`** — what the PATTERN demanded, PH-inclusive at the day's own hours
 *   and WITHOUT the absence concession, because that concession is a fact about
 *   attendance and not about the roster. Consumed by BR-6a's rest proration (PRD §5.5.2)
 *   and by nothing else.
 *
 * For Cementra's `M` in May 2026 the two differ by forty hours — five PH days at eight —
 * and every one of those hours is either owed or not owed depending on which word the
 * reader had in mind. The corpus is unambiguous that المطلوب is 168 and equally
 * unambiguous that the pattern would have demanded 208.
 *
 * So they are distinct TYPES, not two names for `Hours`. Assigning one to the other is a
 * compile error, and `lint:money`'s `hours-brand-cast` rule refuses the only way around a
 * compile error — a type assertion — outside the two mint functions below. The brands are
 * erased at runtime: both are `Hours` and both serialise as `{ seconds }`.
 */

declare const requiredHoursBrand: unique symbol
declare const rosterHoursBrand: unique symbol

/** المطلوب. Public holidays EXCLUDED; the PH-adjacent absence reduction applied. */
export type RequiredHours = Hours & { readonly [requiredHoursBrand]: 'RequiredHours' }

/** What the pattern demanded. Public holidays INCLUDED; no absence concession. */
export type RosterHours = Hours & { readonly [rosterHoursBrand]: 'RosterHours' }

/**
 * The only two places a brand is minted, and the only two files `lint:money` exempts
 * from `hours-brand-cast`.
 *
 * They take a bare `Hours` — the result of a walk — and NAME it. That naming is the
 * whole control: a walk that skipped public holidays may be called `asRequiredHours`,
 * one that counted them may be called `asRosterHours`, and nothing downstream can swap
 * them by accident because nothing downstream can produce either without saying which
 * walk it did.
 */
export function asRequiredHours(hours: Hours): RequiredHours {
  return hours as RequiredHours
}

export function asRosterHours(hours: Hours): RosterHours {
  return hours as RosterHours
}

/** Back to a bare duration, for formatting and for `<Num kind="hours">`. */
export function unbrand(hours: RequiredHours | RosterHours): Hours {
  return hours
}
