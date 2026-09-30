import { describe, expect, it } from 'vitest'
import { timesheetImportResultReason } from '../../src/pages/attendance/T05/timesheet-import-messages'

describe('timesheet import row refusal messages', () => {
  it('shows an actionable Arabic message for a proposed month', () => {
    expect(timesheetImportResultReason('period_proposed')).toBe('الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً')
  })

  it('keeps the closed-month wording and safely falls back for other row codes', () => {
    expect(timesheetImportResultReason('period_closed')).toBe('الشهر مغلق ولا يمكن تعديل الدوام فيه')
    expect(timesheetImportResultReason(null)).toBe('—')
    expect(timesheetImportResultReason('invalid_hours')).toBe('invalid_hours')
  })
})
