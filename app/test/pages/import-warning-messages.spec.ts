import { describe, expect, it } from 'vitest'
import { importWarningMessage } from '../../src/pages/attendance/T05/import-warning-messages'

describe('import warning messages', () => {
  it('shows the distinct proposed-period reason and retains its server detail', () => {
    expect(importWarningMessage({
      code: 'proposed_period_skipped',
      message_ar: 'قيد بتاريخ 2026-09-10 يقع في الشهر 2026-09 المقترح للإقفال — لم يُنشأ له سجل حضور ولم يُحتسب راتبه',
    })).toContain('الشهر 2026-09 المقترح للإقفال')
  })

  it('has an actionable fallback when the server omits the warning text', () => {
    expect(importWarningMessage({ code: 'proposed_period_skipped', message_ar: '' }))
      .toBe('الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً')
  })
})
