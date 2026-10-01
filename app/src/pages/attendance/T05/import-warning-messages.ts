import type { ImportWarning } from '../../../api/imports'

const PROPOSED_PERIOD_FALLBACK = 'الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً'

/** Keep the proposed-period import refusal readable even if an older API omits its message. */
export function importWarningMessage(warning: Pick<ImportWarning, 'code' | 'message_ar'>): string {
  const message = warning.message_ar.trim()
  if (message) return message
  if (warning.code === 'proposed_period_skipped') return PROPOSED_PERIOD_FALLBACK
  return warning.code
}
