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
    // PD-673 R1/R7 — the day already holds DEVICE evidence, and superseding a device pair is
    // a T-6 act only. The message says where to go rather than only what went wrong,
    // because «the day has a device segment» is not an action the supervisor can take here.
    case 'DeviceSegmentExists': return 'هذا اليوم فيه فترات سجّلها جهاز البصمة — تصحيحها يتم في شاشة البصمات'
    // R8's first rule: an open conflict holds the day's evidence, and the hours an
    // adjustment adds are computed on a base that conflict is ABOUT to change.
    case 'SegmentConflictOpen': return 'هناك تعارض غير محسوم على هذا اليوم بين الحضور المعتمد وبصمة الجهاز — حسمه من شاشة البصمات أولاً'
    // R1's evidence rule: a typed segment may not claim more than the machine recorded.
    case 'SegmentExceedsEvidence': return 'الساعات المدخلة تتجاوز ما سجّلته البصمة لهذا اليوم'
    case 'FingerprintExemptRequiresFixedPay': return 'الإعفاء من البصمة متاح فقط لعقد بالأجر الثابت'
    // The BR-16 ceiling. The server's own Arabic message names the ceiling AND the rule that
    // produced it (`DiscretionCeilingExceededDetails`), which is the operator's next question
    // («says who») — so it is passed through rather than replaced by a vaguer line of ours.
    case 'DiscretionCeilingExceededOnResolution': return error.messageAr || 'تجاوزت الساعات الإضافية الحدّ المسموح'
    default: return error.messageAr || error.messageEn || fallback
  }
}
