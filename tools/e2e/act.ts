import type { Locator, Page } from 'playwright-core'
import { loadConfig } from './config.js'
import { loginAs, actorForContext } from './auth.js'
import { HarnessError, ProductError, asHarnessError } from './errors.js'

export interface ApiActionOptions {
  page: Page
  method: string
  urlPattern: string | RegExp
  timeoutMs?: number
}

export interface ApiActionResult<T = unknown> {
  status: number
  json: T
  url: string
  method: string
}

export type SelectOptionValue = string | { label: string } | { value: string }

function timeoutMs(value?: number): number {
  return value ?? loadConfig().timeoutMs
}

async function requireVisible(locator: Locator, description: string, timeout: number): Promise<void> {
  try {
    const count = await locator.count()
    if (count === 0) throw new HarnessError('SELECTOR_NOT_FOUND', `${description} was not found.`)
    if (count > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `${description} matched multiple elements.`)
    await locator.waitFor({ state: 'visible', timeout })
  } catch (cause) {
    if (cause instanceof HarnessError) throw cause
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', `${description} was not visible.`)
  }
}

export async function fillField(locator: Locator, value: string | number): Promise<void> {
  const timeout = loadConfig().timeoutMs
  await requireVisible(locator, 'Field selector', timeout)
  try {
    await locator.fill(String(value), { timeout })
  } catch (cause) {
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', 'Could not fill the selected field.')
  }
}

export async function selectOption(locator: Locator, option: SelectOptionValue): Promise<void> {
  const timeout = loadConfig().timeoutMs
  await requireVisible(locator, 'Select control', timeout)
  try {
    await locator.selectOption(typeof option === 'string' ? option : option, { timeout })
  } catch (cause) {
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', 'Could not select the requested option.')
  }
}

function urlMatches(url: string, pattern: string | RegExp): boolean {
  if (typeof pattern === 'string') return url.includes(pattern)
  pattern.lastIndex = 0
  return pattern.test(url)
}

async function responseJson(response: Awaited<ReturnType<Page['waitForResponse']>>): Promise<unknown> {
  try {
    const text = await response.text()
    try {
      return JSON.parse(text) as unknown
    } catch {
      return { raw: text }
    }
  } catch {
    return null
  }
}

export async function clickAndWaitForApi<T = unknown>(
  locator: Locator,
  options: ApiActionOptions,
): Promise<ApiActionResult<T>> {
  const timeout = options.timeoutMs ?? loadConfig().timeoutMs
  const method = options.method.toUpperCase()
  await requireVisible(locator, 'Action control', timeout)
  const responsePromise = options.page.waitForResponse(
    (response) => response.request().method().toUpperCase() === method
      && urlMatches(response.url(), options.urlPattern),
    { timeout },
  )
  // Observe a timeout while the click is still pending; the original promise remains
  // awaitable below, but Node must not treat its early rejection as unhandled.
  void responsePromise.catch(() => undefined)
  try {
    await locator.click({ timeout })
  } catch (cause) {
    void responsePromise.catch(() => undefined)
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', 'Could not click the selected action control.')
  }

  let response: Awaited<ReturnType<Page['waitForResponse']>>
  try {
    response = await responsePromise
  } catch (cause) {
    throw asHarnessError(cause, 'TIMEOUT', `No ${method} API response matched the configured URL pattern.`)
  }
  const json = await responseJson(response) as T
  const result: ApiActionResult<T> = { status: response.status(), json, url: response.url(), method }

  if (response.status() === 401) {
    const actor = actorForContext(options.page.context())
    if (actor) {
      await loginAs(options.page.context(), actor)
      throw new HarnessError('AUTH_RECOVERED', 'The QA session expired. Reauthentication succeeded; retry this step.')
    }
  }
  if (response.status() < 200 || response.status() >= 300) {
    throw new ProductError('API_NON_2XX', `The ${method} request returned HTTP ${response.status()}.`, {
      status: response.status(),
      payload: json,
    })
  }
  if (await visibleError(options.page)) {
    throw new ProductError('VISIBLE_ERROR', 'The UI displayed an error callout after the API request.')
  }
  return result
}

export async function pressAndWaitForApi<T = unknown>(
  locator: Locator,
  key: string,
  options: ApiActionOptions,
): Promise<ApiActionResult<T>> {
  const timeout = options.timeoutMs ?? loadConfig().timeoutMs
  const method = options.method.toUpperCase()
  await requireVisible(locator, 'Keyboard action field', timeout)
  const responsePromise = options.page.waitForResponse(
    (response) => response.request().method().toUpperCase() === method
      && urlMatches(response.url(), options.urlPattern),
    { timeout },
  )
  void responsePromise.catch(() => undefined)
  try {
    await locator.press(key, { timeout })
  } catch (cause) {
    void responsePromise.catch(() => undefined)
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', 'Could not send the selected keyboard action.')
  }

  let response: Awaited<ReturnType<Page['waitForResponse']>>
  try {
    response = await responsePromise
  } catch (cause) {
    throw asHarnessError(cause, 'TIMEOUT', `No ${method} API response matched the configured URL pattern.`)
  }
  const json = await responseJson(response) as T
  const result: ApiActionResult<T> = { status: response.status(), json, url: response.url(), method }

  if (response.status() === 401) {
    const actor = actorForContext(options.page.context())
    if (actor) {
      await loginAs(options.page.context(), actor)
      throw new HarnessError('AUTH_RECOVERED', 'The QA session expired. Reauthentication succeeded; retry this step.')
    }
  }
  if (response.status() < 200 || response.status() >= 300) {
    throw new ProductError('API_NON_2XX', `The ${method} request returned HTTP ${response.status()}.`, {
      status: response.status(),
      payload: json,
    })
  }
  if (await visibleError(options.page)) {
    throw new ProductError('VISIBLE_ERROR', 'The UI displayed an error callout after the API request.')
  }
  return result
}

export async function visibleError(page: Page): Promise<string | undefined> {
  // Red text also marks valid business states (a rejected draft, halted slip,
  // or destructive button). Treat explicit alert/error regions as failures.
  const errors = page.locator('[role="alert"], [data-testid$="-error"]')
  const count = await errors.count()
  for (let index = 0; index < count; index += 1) {
    const item = errors.nth(index)
    if (await item.isVisible().catch(() => false)) {
      const message = (await item.innerText().catch(() => '')).trim()
      if (message) return message
    }
  }
  return undefined
}

export async function expectToast(
  page: Page,
  expected: string | RegExp,
  options: { timeoutMs?: number } = {},
): Promise<string> {
  const errorMessage = await visibleError(page)
  if (errorMessage) throw new ProductError('VISIBLE_ERROR', 'The UI displayed an error callout.')

  const toast = page.getByTestId('toast')
  const fallback = page.locator('[role="status"], [aria-live="polite"]').first()
  const candidate = (await toast.count()) > 0 ? toast : fallback
  await requireVisible(candidate, 'Toast region', timeoutMs(options.timeoutMs))
  let actual: string
  try {
    actual = (await candidate.innerText()).trim()
  } catch (cause) {
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', 'Could not read the visible toast region.')
  }
  if (expected instanceof RegExp) expected.lastIndex = 0
  const matches = typeof expected === 'string' ? actual.includes(expected) : expected.test(actual)
  if (!matches) throw new ProductError('UI_FEEDBACK_MISMATCH', 'The visible toast did not match the expected message.')
  return actual
}
