import {
  DOMAIN_ERROR_CODES,
  DomainError,
  ONBOARDING_ACTION_LABEL_AR,
  ONBOARDING_ENTITY_LABEL_AR,
  ONBOARDING_STATUS_LABEL_AR,
  reasonText,
  SIGHTING_STATUS_LABEL_AR,
} from '@tajwal/contracts'

function actionLabelAr(action: string): string {
  return ONBOARDING_ACTION_LABEL_AR[action as keyof typeof ONBOARDING_ACTION_LABEL_AR] ?? 'هذا الإجراء'
}

function entityLabelAr(entity: string): string {
  return ONBOARDING_ENTITY_LABEL_AR[entity as keyof typeof ONBOARDING_ENTITY_LABEL_AR] ?? 'العنصر'
}

function statusLabelAr(status: string): string {
  return (
    ONBOARDING_STATUS_LABEL_AR[status as keyof typeof ONBOARDING_STATUS_LABEL_AR] ??
    SIGHTING_STATUS_LABEL_AR[status as keyof typeof SIGHTING_STATUS_LABEL_AR] ??
    'الحالة الحالية'
  )
}

/**
 * The two refusals this directory raises more than once, spelled once (PD-40).
 *
 * Every code below is a member of the closed `DOMAIN_ERROR_CODES` union. A module-local
 * string constant for a refusal is how one refusal comes to be spelled two ways, and how
 * a gate row that asserts on a code stops asserting anything.
 */

/** `reasonText`'s own floor, applied to the trimmed value. See `requireReason`. */
const REASON_MIN_LENGTH = reasonText.minLength ?? 3

/**
 * PD-44: a sensitive action refused for want of a reason is `ReasonRequired` (422), never
 * `ValidationFailed`. §5.8 lists onboarding rejection among them, and the reason is
 * mandatory in the sense §5.8 means it — the engineer on the far end has to know what to
 * photograph again.
 *
 * The floor is `reasonText`'s, applied AFTER trimming, because «mandatory» has to mean
 * more than a non-empty string or it becomes «تعديل»: a single space satisfies `min(3)`
 * once padded and tells the man on the site exactly as much as nothing does.
 */
export function requireReason(
  action: string,
  reason: string | null | undefined,
  details: Record<string, unknown>,
): string {
  const trimmed = (reason ?? '').trim()
  if (trimmed.length >= REASON_MIN_LENGTH) return trimmed
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ReasonRequired,
    status: 422,
    messageAr: `السبب مطلوب لهذا الإجراء: ${actionLabelAr(action)}`,
    messageEn: `${action} requires a reason of at least ${REASON_MIN_LENGTH} characters`,
    details: { ...details, action },
  })
}

/**
 * A call that is legal in itself and wrong for the state the row is in — approving a
 * draft nobody submitted, rejecting one already approved, editing a draft whose person is
 * now an employee.
 *
 * `ValidationFailed` (422) is used rather than a new code, and that is a compromise worth
 * naming: nothing in `DOMAIN_ERROR_CODES` means «not in that state», and inventing a
 * seventh code belongs to `packages/contracts`, which this task does not touch. The
 * envelope still carries the state in `details`, so the screen can say which transition
 * it was and from where. Recorded for the orchestrator rather than smuggled in.
 */
export function wrongState(args: {
  entity: string
  id: string
  action: string
  status: string
  expected: readonly string[]
}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr:
      `لا يمكن تنفيذ ${actionLabelAr(args.action)} على ${entityLabelAr(args.entity)} ` +
      `في الحالة ${statusLabelAr(args.status)}`,
    messageEn:
      `${args.entity} ${args.id} is ${args.status}; ${args.action} requires ` +
      `one of: ${args.expected.join(', ')}`,
    details: {
      entity: args.entity,
      id: args.id,
      action: args.action,
      status: args.status,
      expected: [...args.expected],
    },
  })
}
