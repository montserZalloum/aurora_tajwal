import type { ApiError } from '../../api/client'

/** Roster writes share the close-proposal refusal shown on pattern and holiday screens. */
export function rosterWriteErrorMessage(error: ApiError, fallback: string): string {
  if (error.code === 'PeriodProposed') {
    return error.messageAr || 'الفترة مقترحة للإقفال — اسحب اقتراح الإقفال أولاً'
  }
  return error.messageAr || error.messageEn || fallback
}
