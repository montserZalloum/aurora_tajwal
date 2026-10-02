type DailySheetLinkSubject = {
  id: string
  department_id: string
  sheet_date: string
}

/** Build the daily-sheet destination for the realm that will receive the notice. */
export function dailySheetApprovalNotificationLink(
  sheet: DailySheetLinkSubject,
  realm: 'staff' | 'external',
): string {
  if (realm === 'external') {
    return `/portal/client-daily?department_id=${encodeURIComponent(sheet.department_id)}&date=${encodeURIComponent(sheet.sheet_date)}`
  }
  return `/attendance/approval-inbox?sheet_id=${encodeURIComponent(sheet.id)}`
}
