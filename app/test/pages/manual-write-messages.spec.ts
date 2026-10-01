import { describe, expect, it } from 'vitest'
import { ApiError } from '../../src/api/client'
import { manualWriteErrorMessage } from '../../src/pages/attendance/manual-write-messages'

const MESSAGES = {
  ContractNotEffective: 'العقد غير ساري في هذا التاريخ أو معلّق',
  AttendanceOverlap: 'وقت الدوام يتداخل مع سجل آخر لهذا الموظف',
  PersonDayOver24h: 'إجمالي دوام الموظف في هذا اليوم يتجاوز 24 ساعة',
  ReasonRequired: 'اختر سبب إدخال الدوام',
  PeriodClosed: 'الفترة مقفلة، لا يمكن تعديل الدوام بعد إقفال الشهر',
  PeriodProposed: 'server wording',
  AttendanceRecordExists: 'يوجد سجل حضور لهذا اليوم، افتح السجل لتعديله',
} as const

describe('manual attendance refusal messages', () => {
  it.each(Object.entries(MESSAGES))('maps %s to the Arabic operator message', (code, expected) => {
    const error = new ApiError({
      status: code === 'PeriodClosed' || code === 'PeriodProposed' || code === 'AttendanceRecordExists' || code === 'AttendanceOverlap' ? 409 : 422,
      code,
      messageAr: 'server wording',
      messageEn: 'server wording',
    })
    expect(manualWriteErrorMessage(error, 'fallback')).toBe(expected)
  })

  it('maps an out-of-scope 404 to the permission-safe Arabic message', () => {
    const error = new ApiError({ status: 404, code: 'OutOfScope', messageAr: 'العقد غير موجود', messageEn: 'missing' })
    expect(manualWriteErrorMessage(error, 'fallback')).toBe('هذا الموظف خارج نطاق صلاحياتك')
  })

  it('keeps the server month in PeriodProposed and falls back only when absent', () => {
    const messageAr = 'الفترة المحاسبية 2026-08 مقترحة للإقفال — اسحب اقتراح الإقفال أولاً ثم أعد المحاولة'
    const error = new ApiError({ status: 409, code: 'PeriodProposed', messageAr, messageEn: 'proposed' })
    expect(manualWriteErrorMessage(error, 'fallback')).toBe(messageAr)
    const withoutMessage = new ApiError({ status: 409, code: 'PeriodProposed', messageAr: '', messageEn: 'proposed' })
    expect(manualWriteErrorMessage(withoutMessage, 'fallback')).toBe('الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً')
  })
})
