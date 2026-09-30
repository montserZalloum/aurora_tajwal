import type { ApiError } from '../../api/client'

/** User-facing Arabic wording shared by the manual-entry surfaces. */
export function manualWriteErrorMessage(error: ApiError, fallback: string): string {
  if (error.status === 404) return 'هذا الموظف خارج نطاق صلاحياتك'
  switch (error.code) {
    case 'ContractNotEffective': return 'العقد غير ساري في هذا التاريخ أو معلّق'
    case 'AttendanceOverlap': return 'وقت الدوام يتداخل مع سجل آخر لهذا الموظف'
    case 'PersonDayOver24h': return 'إجمالي دوام الموظف في هذا اليوم يتجاوز 24 ساعة'
    case 'ReasonRequired': return 'اختر سبب إدخال الدوام'
    case 'PeriodClosed': return 'الفترة مقفلة، لا يمكن تعديل الدوام بعد إقفال الشهر'
    case 'PeriodProposed': return error.messageAr || 'الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً'
    case 'AttendanceRecordExists': return 'يوجد سجل حضور لهذا اليوم، افتح السجل لتعديله'
    default: return error.messageAr || error.messageEn || fallback
  }
}
