import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Absence policy (attendance-policy review, 24 Sep 2026) — how an unattended rostered work
 * day is classified. It measures; it never moves money (an unattended day already pays
 * nothing through the hours, and rest proration already reads worked days).
 *
 * WHAT IS NOT A PARAMETER, deliberately: which days can be absences at all. A rest day, a
 * public holiday, an approved leave day, a day outside the employment contract, a day with
 * no roster, a fingerprint-exempt worker's day and a day not yet over are NEVER absences —
 * that is the domain, not a site's preference. And a zero-hour record is never attendance
 * (requirements G4: «zero must never decide money»; the −59.62 case), so a rostered work
 * day carrying only zero hours is judged exactly like a day with no record.
 *
 * `incomplete_day` — a work day with no attendance but an UNRESOLVED review condition that
 * may yet produce some (an unpaired punch, an orphan check-out, a punch-state breach, an
 * ambiguous attribution):
 *   - `pending` (the default) — held as «معلّق» until the review workflow resolves it;
 *   - `absent` — counted as an absence now.
 */
export const INCOMPLETE_DAY_TREATMENTS = ['pending', 'absent'] as const
export type IncompleteDayTreatment = (typeof INCOMPLETE_DAY_TREATMENTS)[number]

export const absencePolicyParameters = z.strictObject({
  enabled: templateEnabled,
  incomplete_day: z.enum(INCOMPLETE_DAY_TREATMENTS).default('pending'),
})
export type AbsencePolicyParameters = z.infer<typeof absencePolicyParameters>
