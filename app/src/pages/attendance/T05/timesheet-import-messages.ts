/** Arabic explanations for row refusal codes shown after a timesheet import is confirmed. */
export function timesheetImportResultReason(code: string | null): string {
  switch (code) {
    case null: return '—'
    case 'period_proposed': return 'الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً'
    case 'period_closed': return 'الشهر مغلق ولا يمكن تعديل الدوام فيه'
    default: return code
  }
}
