import { HarnessError, ProductError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type ApprovalNotificationRealm = 'staff' | 'external'

export type ApprovalNotificationNavigation = {
  date: string
  department: string
  recipientRealm: ApprovalNotificationRealm
  expectedSheetId?: string
  expectedDepartmentId?: string
}

function plainDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[\u061c\u200e\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function includesDate(text: string, date: string): boolean {
  const [year, month, day] = date.split('-')
  if (!year || !month || !day) return false
  const m = Number(month)
  const d = Number(day)
  const normalized = plainDigits(text).replace(/[.\-]/g, '/')
  return [
    `${year}/${month}/${day}`,
    `${d}/${m}/${year}`,
    `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${year}`,
    `${m}/${d}/${year}`,
  ].some((candidate) => {
    const escaped = candidate.replaceAll('/', '\\/')
    return new RegExp(`(^|[^0-9])${escaped}($|[^0-9])`).test(normalized)
  })
}

/** Open an arrival notification from N-1 and follow its visible deep link in the recipient's realm. */
export async function followApprovalNotification(
  page: ActionPage,
  input: ApprovalNotificationNavigation,
  opts: ActionOptions = {},
): Promise<{
  notificationLink: string
  pathname: string
  search: string
  targetScreenVisible: boolean
  sheetIdFromUrl: string | null
  departmentIdFromUrl: string | null
  urlSheetMatches: boolean
  urlDepartmentMatches: boolean
  clientDateMatches: boolean
  visibleClientSheets: Array<{ sheetId: string; hasApprove: boolean; hasReject: boolean }>
  clientDateValue: string
}> {
  return onScreen(page, 'N-1', 'followApprovalNotification', opts, async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new HarnessError('CONFIGURATION', 'Notification date must be YYYY-MM-DD.')
    const rows = page.getByTestId('n1-notification-row')
    await page.waitForLoadState('networkidle')
    const rowTexts = await rows.evaluateAll((items) => items.map((item) => (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))
    const departmentMatches = rowTexts
      .map((text, index) => ({ text, index }))
      .filter(({ text }) => plainDigits(text).includes(plainDigits(input.department)))
    const dateAndDepartmentMatches = departmentMatches.filter(({ text }) => includesDate(text, input.date))
    const dateMatches = rowTexts
      .map((text, index) => ({ text, index }))
      .filter(({ text }) => includesDate(text, input.date))
    const candidates = dateAndDepartmentMatches.length
      ? dateAndDepartmentMatches
      : dateMatches.length === 1
        ? dateMatches
        : departmentMatches.length === 1
          ? departmentMatches
          : rowTexts.length === 1
            ? [{ text: rowTexts[0]!, index: 0 }]
            : []
    if (!candidates.length) {
      throw new HarnessError(
        'SELECTOR_NOT_FOUND',
        `Could not identify one N-1 arrival notification for ${input.department} on ${input.date} (rows=${rowTexts.length}, dateAndDepartment=${dateAndDepartmentMatches.length}, date=${dateMatches.length}, department=${departmentMatches.length}).`,
      )
    }

    let notificationLink = ''
    for (const candidate of candidates) {
      await rows.nth(candidate.index).click()
      await page.getByTestId('n1-notification-detail-body').waitFor({ state: 'visible' })
      const links = page.locator('[data-link]')
      const visibleLinks = await links.evaluateAll((items) => items.filter((item) => {
        const rect = item.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      }).map((item) => item.getAttribute('data-link') ?? ''))
      const candidateLink = visibleLinks.at(-1) ?? ''
      if (candidateLink.startsWith('/')) {
        const target = new URL(candidateLink, page.url())
        const matchesExpectedSheet = input.recipientRealm === 'staff'
          && target.pathname === '/attendance/approval-inbox'
          && (input.expectedSheetId ? target.searchParams.get('sheet_id') === input.expectedSheetId : Boolean(target.searchParams.get('sheet_id')))
        const matchesExpectedClientDay = input.recipientRealm === 'external'
          && target.pathname === '/portal/client-daily'
          && (input.expectedDepartmentId ? target.searchParams.get('department_id') === input.expectedDepartmentId : Boolean(target.searchParams.get('department_id')))
          && target.searchParams.get('date') === input.date
        if (matchesExpectedSheet || matchesExpectedClientDay) {
          notificationLink = candidateLink
          break
        }
      }
      const closeDrawer = page.getByTestId('dialog-cancel').last()
      if (await closeDrawer.isVisible().catch(() => false)) await closeDrawer.click()
      await page.getByTestId('n1-notification-detail-body').waitFor({ state: 'hidden' }).catch(() => undefined)
    }
    if (!notificationLink) throw new ProductError('UI_FEEDBACK_MISMATCH', 'No matching N-1 arrival notification exposed a link to the expected approval destination.')

    const previousUrl = page.url()
    await page.locator('[data-link]').last().click()
    await page.waitForFunction((previous) => window.location.href !== previous, previousUrl, { timeout: 10_000 }).catch(() => undefined)
    await page.waitForLoadState('networkidle').catch(() => undefined)

    const actualUrl = new URL(page.url())
    const screenId = input.recipientRealm === 'external' ? 'screen-c1' : 'screen-t16'
    const screenMarker = page.getByTestId(screenId)
    const realmAnchor = input.recipientRealm === 'external' ? page.getByTestId('c1-date') : page.getByTestId('t16-waiting')
    await realmAnchor.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined)
    if (input.recipientRealm === 'external') {
      const expectedSheet = input.expectedSheetId
        ? page.locator(`[data-testid="c1-sheet"][data-row-key="${input.expectedSheetId}"]`)
        : page.getByTestId('c1-sheet').first()
      await Promise.race([
        expectedSheet.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true),
        page.getByText('لا توجد كشوف في هذه الفترة.', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 }).then(() => false),
      ]).catch(() => undefined)
    }
    const targetScreenVisible = await screenMarker.isVisible().catch(() => false)
      || await realmAnchor.isVisible().catch(() => false)
    const visibleClientSheets = input.recipientRealm === 'external'
      ? await page.getByTestId('c1-sheet').evaluateAll((cards) => cards.map((card) => ({
        sheetId: card.getAttribute('data-row-key') ?? '',
        hasApprove: Boolean(card.querySelector('[data-testid="c1-approve-open"]')),
        hasReject: Boolean(card.querySelector('[data-testid="c1-reject-open"]')),
      }))).catch(() => [])
      : []
    const clientDateValue = input.recipientRealm === 'external'
      ? await page.getByTestId('c1-date').inputValue().catch(() => '')
      : ''
    const sheetIdFromUrl = actualUrl.searchParams.get('sheet_id')
    const departmentIdFromUrl = actualUrl.searchParams.get('department_id')
    return {
      notificationLink,
      pathname: actualUrl.pathname,
      search: actualUrl.search,
      targetScreenVisible,
      sheetIdFromUrl,
      departmentIdFromUrl,
      urlSheetMatches: input.recipientRealm === 'staff' && !!input.expectedSheetId && sheetIdFromUrl === input.expectedSheetId,
      urlDepartmentMatches: input.recipientRealm === 'external' && !!input.expectedDepartmentId && departmentIdFromUrl === input.expectedDepartmentId,
      clientDateMatches: input.recipientRealm === 'external' && clientDateValue === input.date,
      visibleClientSheets,
      clientDateValue,
    }
  })
}
