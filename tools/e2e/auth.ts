import { chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Locator, Page } from 'playwright-core'
import { loadConfig, type E2EConfig } from './config.js'
import { HarnessError, ProductError, asHarnessError } from './errors.js'

const ACTOR_BY_CONTEXT = new WeakMap<BrowserContext, string>()

export function authStatePath(userId: string, config: E2EConfig = loadConfig()): string {
  return path.join(config.runDir, 'auth', `${safeUserId(userId)}.json`)
}

export function actorForContext(context: BrowserContext): string | undefined {
  return ACTOR_BY_CONTEXT.get(context)
}

function safeUserId(userId: string): string {
  const value = userId.trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) {
    throw new HarnessError('CONFIGURATION', 'User id contains unsupported characters.')
  }
  return value
}

async function waitForLoginOrApp(page: Page, timeoutMs: number): Promise<'login' | 'app'> {
  const login = page.locator('form input[type="password"]').first()
  const nav = page.locator('aside nav')
  const loginWait = login.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => 'login' as const)
  const navWait = nav.waitFor({ state: 'visible', timeout: timeoutMs }).then(() => 'app' as const)
  try {
    return await Promise.any([loginWait, navWait])
  } catch (cause) {
    throw asHarnessError(cause, 'TIMEOUT', 'Neither the login form nor the authenticated app shell became visible.')
  }
}

async function firstExisting(candidates: Locator[]): Promise<Locator> {
  for (const locator of candidates) {
    if ((await locator.count()) > 0) return locator.first()
  }
  throw new HarnessError('SELECTOR_NOT_FOUND', 'A required login control was not found.')
}

async function saveStorageState(context: BrowserContext, userId: string, config: E2EConfig): Promise<void> {
  const statePath = authStatePath(userId, config)
  try {
    mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 })
    await context.storageState({ path: statePath })
    chmodSync(statePath, 0o600)
  } catch (cause) {
    throw new HarnessError('IO', 'Could not save the per-user browser storage state.', { cause })
  }
}

export async function loginAs(
  context: BrowserContext,
  userId: string,
  config: E2EConfig = loadConfig(),
  realm: 'staff' | 'external' = 'staff',
): Promise<Page> {
  const accountId = safeUserId(userId)
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) {
    throw new HarnessError('CONFIGURATION', 'SEED_DEFAULT_PASSWORD is required; its value is never logged.')
  }

  const page = context.pages()[0] ?? await context.newPage()
  const previousUrl = page.url()
  const shouldRestoreUrl = previousUrl !== 'about:blank' && new URL(previousUrl).origin === new URL(config.appUrl).origin
  let state: 'login' | 'app'
  try {
    await page.goto(new URL('/login', `${config.appUrl}/`).toString(), {
      waitUntil: 'domcontentloaded',
      timeout: config.timeoutMs,
    })
    state = await waitForLoginOrApp(page, config.timeoutMs)
  } catch (cause) {
    throw asHarnessError(cause, 'NAVIGATION', 'Could not open the login or authenticated app screen.')
  }

  if (state === 'login') {
    const form = (await page.getByTestId('login-form').count()) > 0
      ? page.getByTestId('login-form')
      : (await page.getByRole('form', { name: /تسجيل الدخول|log in|login/i }).count()) > 0
        ? page.getByRole('form', { name: /تسجيل الدخول|log in|login/i })
        : page.locator('form').first()

    const realmSelect = form.locator('select').first()
    if ((await realmSelect.count()) > 0) {
      try {
        await realmSelect.selectOption(realm, { timeout: config.timeoutMs })
      } catch (cause) {
        throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', 'Could not select the staff login realm.')
      }
    }

    const userField = await firstExisting([
      page.getByTestId('login-user-id'),
      form.locator('input[autocomplete="username"]'),
      form.locator('input[name="login"]'),
    ])
    const passwordField = await firstExisting([
      page.getByTestId('login-password'),
      form.locator('input[type="password"]'),
    ])
    const submit = await firstExisting([
      page.getByTestId('login-submit'),
      form.getByRole('button', { name: /دخول|log in|sign in/i }),
    ])

    try {
      await userField.fill(accountId, { timeout: config.timeoutMs })
      await passwordField.fill(password, { timeout: config.timeoutMs })
      await submit.click({ timeout: config.timeoutMs })
      await page.locator('aside nav').waitFor({ state: 'visible', timeout: config.timeoutMs })
      state = 'app'
    } catch (cause) {
      const alert = page.locator('[role="alert"], [data-testid$="-error"], .text-red-700, .text-red-600').first()
      if ((await alert.count()) > 0 && await alert.isVisible().catch(() => false)) {
        throw new ProductError('VISIBLE_ERROR', 'The login screen displayed an error callout.')
      }
      throw asHarnessError(cause, 'TIMEOUT', 'The login form could not be completed or submitted.')
    }
  }

  if (shouldRestoreUrl && previousUrl !== page.url()) {
    try {
      await page.goto(previousUrl, { waitUntil: 'domcontentloaded', timeout: config.timeoutMs })
      await page.locator('aside nav').waitFor({ state: 'visible', timeout: config.timeoutMs })
    } catch (cause) {
      throw asHarnessError(cause, 'NAVIGATION', 'Reauthentication succeeded, but the previous screen could not be restored.')
    }
  }

  await saveStorageState(context, accountId, config)
  ACTOR_BY_CONTEXT.set(context, accountId)
  return page
}
