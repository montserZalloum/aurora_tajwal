import { describe, expect, it } from 'vitest'
import { ApiError } from '../../src/api/client'
import { rosterWriteErrorMessage } from '../../src/pages/roster/roster-write-messages'

describe('roster write refusal messages', () => {
  it('preserves the server month for PeriodProposed', () => {
    const messageAr = 'الفترة المحاسبية 2026-08 مقترحة للإقفال — اسحب اقتراح الإقفال أولاً ثم أعد المحاولة'
    const error = new ApiError({ status: 409, code: 'PeriodProposed', messageAr, messageEn: 'proposed' })
    expect(rosterWriteErrorMessage(error, 'fallback')).toBe(messageAr)
  })

  it('uses the generic message only when the server Arabic message is absent', () => {
    const error = new ApiError({ status: 409, code: 'PeriodProposed', messageAr: '', messageEn: 'proposed' })
    expect(rosterWriteErrorMessage(error, 'fallback')).toBe('الفترة مقترحة للإقفال — اسحب اقتراح الإقفال أولاً')
  })
})
