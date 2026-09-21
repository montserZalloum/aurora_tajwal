import type { OnboardingDraft } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * The onboarding-submitted hook point (E-7, spec §2.4 and §2.11).
 *
 * `submit()` runs this INSIDE its own transaction — after `submitDraft` and the
 * audit event — so the workflow module's consumer (the notification centre)
 * writes its `notification` rows on the SAME `tx`: the alert and the state change
 * that caused it commit or roll back together. A consumer that throws rolls the
 * submit back, which is `platform/hooks.ts`'s documented contract and is kept
 * deliberately: a submit nobody could be told about is a draft sitting in HR's
 * queue with the notification centre none the wiser.
 *
 * WHY A REGISTRY AND NOT AN IMPORT. CONVENTIONS §1 forbids `kernel/identity`
 * from importing `surfaces/workflow`; the allowed arrow is workflow → identity.
 * So identity owns the hook point and never learns that notifications exist,
 * and `surfaces/workflow/notifications/subscriptions.ts` registers the one
 * consumer at boot. Same shape as `deviceAlertHooks`
 * (`operations/attendance/devices/device-alert-hooks.ts`).
 */
export type OnboardingSubmittedEvent = {
  /** The submit transaction — the hook joins it, never opens one. */
  tx: Tx
  /** The draft AFTER `submitDraft`, mapped: it carries `submitted_at`, the person
   *  label snapshot (`person_name_ar`) and the site the work was recorded at. */
  draft: OnboardingDraft
  /** The account that pressed submit — the draft's own `submitted_by`. */
  actorUserAccountId: string
}

export const onboardingSubmittedHooks = createHookRegistry<OnboardingSubmittedEvent>(
  'onboarding_submitted',
)
