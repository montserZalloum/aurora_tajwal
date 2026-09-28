import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright-core'
import { loadConfig, type E2EConfig } from './config.js'
import { HarnessError, asHarnessError } from './errors.js'
import { screenToken } from './ids.js'

export type ScreenParams = Record<string, string | number | boolean | null | undefined>

export interface ScreenNavigation {
  screenId: string
  url: string
  rootTestId: string
  usedLegacyFallback: boolean
}

export function parseScreenRoutes(source: string): Map<string, string> {
  const routes = new Map<string, string>()
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^\s*\{\s*id:\s*['"]([^'"]+)['"][^\n]*?\bpath:\s*['"]([^'"]+)['"]/)
    if (match?.[1] && match[2]) routes.set(match[1], match[2])
  }
  return routes
}

export function loadScreenRoutes(config: E2EConfig = loadConfig()): Map<string, string> {
  const sourcePath = path.join(config.worktree, 'app', 'src', 'nav', 'screens.ts')
  let source: string
  try {
    source = readFileSync(sourcePath, 'utf8')
  } catch (cause) {
    throw new HarnessError('CONFIGURATION', `Could not read ScreenDef route source at ${sourcePath}.`, { cause })
  }
  const routes = parseScreenRoutes(source)
  if (routes.size === 0) {
    throw new HarnessError('CONFIGURATION', 'No ScreenDef id/path pairs were found in app/src/nav/screens.ts.')
  }
  return routes
}

function routeForScreen(template: string, params: ScreenParams): { pathname: string; search: URLSearchParams } {
  const remaining = new Map(Object.entries(params).filter((entry): entry is [string, string | number | boolean] => entry[1] !== null && entry[1] !== undefined))
  const pathname = template.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_match, name: string) => {
    const value = remaining.get(name)
    if (value === undefined) throw new HarnessError('CONFIGURATION', `Missing route parameter "${name}".`)
    remaining.delete(name)
    return encodeURIComponent(String(value))
  })
  const search = new URLSearchParams()
  for (const [key, value] of remaining) search.set(key, String(value))
  return { pathname, search }
}

export async function gotoScreen(
  page: Page,
  screenId: string,
  params: ScreenParams = {},
  options: { config?: E2EConfig; routes?: Map<string, string>; timeoutMs?: number; allowLegacyRoot?: boolean } = {},
): Promise<ScreenNavigation> {
  const config = options.config ?? loadConfig()
  const route = (options.routes ?? loadScreenRoutes(config)).get(screenId)
  if (!route) throw new HarnessError('CONFIGURATION', `ScreenDef id ${screenId} was not found in screens.ts.`)

  const { pathname, search } = routeForScreen(route, params)
  const url = new URL(pathname, `${config.appUrl}/`)
  url.search = search.toString()
  try {
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: options.timeoutMs ?? config.timeoutMs })
  } catch (cause) {
    throw asHarnessError(cause, 'NAVIGATION', `Could not navigate to screen ${screenId}.`)
  }

  const rootTestId = `screen-${screenToken(screenId)}`
  const root = page.getByTestId(rootTestId)
  const timeoutMs = options.timeoutMs ?? config.timeoutMs
  const rootWaitMs = options.allowLegacyRoot === false ? timeoutMs : Math.min(timeoutMs, 750)
  try {
    await root.waitFor({ state: 'visible', timeout: rootWaitMs })
    return { screenId, url: page.url(), rootTestId, usedLegacyFallback: false }
  } catch (cause) {
    if (options.allowLegacyRoot === false) {
      throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', `Screen root ${rootTestId} was not visible.`)
    }
  }

  // Temporary compatibility for stacks that predate lane E1's Page.tsx roots.
  // The stable screen-* test id remains the first and preferred wait target.
  try {
    await page.locator('main').waitFor({ state: 'visible', timeout: timeoutMs })
  } catch (cause) {
    throw asHarnessError(cause, 'SELECTOR_NOT_FOUND', `Screen ${screenId} and its legacy main root were not visible.`)
  }
  return { screenId, url: page.url(), rootTestId, usedLegacyFallback: true }
}
