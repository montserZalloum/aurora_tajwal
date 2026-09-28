import type { Locator, Page } from 'playwright-core'
import { HarnessError } from './errors.js'

/**
 * Temporary convention-based generator. When lane E1 lands app/src/testids.ts,
 * switch this implementation to import its TESTIDS constants.
 */
export function screenToken(screenId: string): string {
  const token = screenId.toLowerCase().replaceAll('-', '')
  if (!/^[a-z][a-z0-9]*$/.test(token)) {
    throw new HarnessError('CONFIGURATION', `Invalid ScreenDef id: ${screenId}`)
  }
  return token
}

export function tid(screenId: string, element: string): string {
  const normalized = element.trim().toLowerCase()
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) {
    throw new HarnessError('CONFIGURATION', 'Test id element must be meaningful kebab-case.')
  }
  return `${screenToken(screenId)}-${normalized}`
}

function cssString(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

export function row(page: Page, screenId: string, key: string): Locator {
  const testId = tid(screenId, 'row')
  return page.locator(`[data-testid=${cssString(testId)}][data-row-key=${cssString(key)}]`)
}

export function cell(page: Page, screenId: string, rowKey: string, colKey: string): Locator {
  const testId = tid(screenId, 'cell')
  return page.locator(
    `[data-testid=${cssString(testId)}][data-row-key=${cssString(rowKey)}][data-col-key=${cssString(colKey)}]`,
  )
}

export function dialog(page: Page, name: string): Locator {
  const normalized = name.trim().toLowerCase()
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) {
    throw new HarnessError('CONFIGURATION', 'Dialog name must be meaningful kebab-case.')
  }
  return page.getByTestId(`dialog-${normalized}`)
}
