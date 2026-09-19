import type { ExternalRepRow } from '@tajwal/contracts'

/**
 * The "0..7 days to due" rule, written once. `days_to_due` is the SERVER's whole-day
 * count in Asia/Amman (A18ExternalUsers.tsx's header explains why nothing recomputes
 * it); this only buckets what the server sent, in the order the reverify column already
 * checks it — a closed account is off the clock entirely, an invited one has no clock
 * yet, and only then do the numbers mean anything. A SUSPENDED rep is not 'closed'
 * (contract expiry leaves the clock healthy); a caller that means "active only" says so
 * itself, the way `dueSoonCount` does. Relies on the server's co-nullness: `mapRep`
 * (api/src/kernel/iam/external.service.ts) sets `days_to_due` null exactly when
 * `reverify_due_at` is — the Zod row schema does not encode that, this comment does.
 */
export function reverifyState(rep: ExternalRepRow): 'closed' | 'no-clock' | 'overdue' | 'soon' | 'ok' {
  if (rep.status === 'deactivated') return 'closed'
  if (rep.reverify_due_at === null || rep.days_to_due === null) return 'no-clock'
  if (rep.days_to_due < 0) return 'overdue'
  if (rep.days_to_due <= 7) return 'soon'
  return 'ok'
}
