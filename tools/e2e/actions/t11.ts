import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function inspectUnprovisionedSyncStatus(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  const requests: string[] = []
  const capture = (request: import('playwright-core').Request) => {
    const path = new URL(request.url()).pathname
    if (path === '/api/review-queue' || path === '/api/sync/reference-data') requests.push(path)
  }
  page.on('request', capture)
  try {
    return await onScreen(page, 'T-11', 'inspectUnprovisionedSyncStatus', opts, async () => {
      const picker = page.getByTestId('t11-site-picker')
        .or(page.getByLabel('موقع هذا الجهاز').locator('xpath=..').getByRole('combobox')).first()
      await picker.waitFor({ state: 'visible' })
      await page.waitForFunction(() => {
        const select = document.querySelector<HTMLSelectElement>('[data-testid="t11-site-picker"]')
        return select !== null && !select.disabled
      })
      const optionLabels = (await picker.locator('option').allTextContents()).map((label) => label.trim())
      await page.waitForTimeout(300)
      return {
        placeholderVisible: optionLabels.includes('— اختر موقع هذا الجهاز —'),
        optionLabels,
        gatedRequests: [...requests],
      }
    })
  } finally {
    page.off('request', capture)
  }
}

/** Reads the site picker labels to verify that same-named sites retain their client context. */
export async function inspectSitePicker(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-11', 'inspectSitePicker', opts, async () => {
    const picker = page.getByTestId('t11-site-picker')
      .or(page.getByLabel('موقع هذا الجهاز').locator('xpath=..').getByRole('combobox')).first()
    await picker.waitFor({ state: 'visible' })
    await page.waitForFunction(() => {
      const select = document.querySelector<HTMLSelectElement>('[data-testid="t11-site-picker"]')
      return select !== null && !select.disabled
    })
    return (await picker.locator('option').allTextContents()).map((label) => label.trim()).filter(Boolean)
  })
}
