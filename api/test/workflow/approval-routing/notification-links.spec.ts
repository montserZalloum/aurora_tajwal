import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dailySheetApprovalNotificationLink } from '../../../src/surfaces/workflow/notification-links.js'

describe('daily-sheet approval notification routes', () => {
  it('uses the C-1 route registered in app/src/nav/screens.ts for external recipients', () => {
    const screenRegistry = readFileSync(
      fileURLToPath(new URL('../../../../app/src/nav/screens.ts', import.meta.url)),
      'utf8',
    )
    const registeredPaths = [...screenRegistry.matchAll(/path:\s*'([^']+)'/g)].map((match) => match[1])
    const link = dailySheetApprovalNotificationLink({
      id: 'SHEET-1',
      department_id: 'DEPT-1',
      sheet_date: '2026-09-01',
    }, 'external')
    const destination = new URL(link, 'https://tajwal.invalid')

    expect(destination.pathname).toBe('/portal/client-daily')
    expect(registeredPaths).toContain(destination.pathname)
    expect(destination.searchParams.get('department_id')).toBe('DEPT-1')
    expect(destination.searchParams.get('date')).toBe('2026-09-01')
  })

  it('uses the staff approval inbox and identifies the sheet', () => {
    expect(dailySheetApprovalNotificationLink({
      id: 'SHEET-1',
      department_id: 'DEPT-1',
      sheet_date: '2026-09-01',
    }, 'staff')).toBe('/attendance/approval-inbox?sheet_id=SHEET-1')
  })
})
