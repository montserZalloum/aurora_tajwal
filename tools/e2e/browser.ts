import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from 'playwright-core'
import { authStatePath } from './auth.js'
import { loadConfig, type E2EConfig } from './config.js'
import { HarnessError } from './errors.js'

const CONFIG_BY_CONTEXT = new WeakMap<BrowserContext, E2EConfig>()

function isExecutableFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile() && (process.platform === 'win32' || (accessSync(filePath, constants.X_OK), true))
  } catch {
    return false
  }
}

function candidatesForRevision(revisionDir: string): string[] {
  return [
    path.join(revisionDir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
    path.join(revisionDir, 'chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
    path.join(revisionDir, 'chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
    path.join(revisionDir, 'chrome-linux', 'chrome'),
    path.join(revisionDir, 'chrome-linux64', 'chrome'),
    path.join(revisionDir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    path.join(revisionDir, 'chrome-win', 'chrome.exe'),
    path.join(revisionDir, 'chrome-win64', 'chrome.exe'),
  ]
}

function findExecutableDepthFirst(root: string, maxDepth = 5): string | undefined {
  const executableNames = new Set(['chrome', 'chrome.exe', 'Google Chrome for Testing', 'chrome-headless-shell'])
  const queue: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }]
  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) continue
    try {
      const entries = readdirSync(current.directory, { withFileTypes: true })
      for (const entry of entries) {
        const target = path.join(current.directory, entry.name)
        if (entry.isFile() && executableNames.has(entry.name) && isExecutableFile(target)) return target
        if (entry.isDirectory() && current.depth < maxDepth) {
          queue.push({ directory: target, depth: current.depth + 1 })
        }
      }
    } catch {
      continue
    }
  }
  return undefined
}

export function discoverChromium(config: E2EConfig = loadConfig()): string {
  if (config.chromePath) {
    if (!isExecutableFile(config.chromePath)) {
      throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_CHROME does not point to an executable browser.')
    }
    return config.chromePath
  }

  const revisions: Array<{ revision: number; directory: string }> = []
  for (const cacheRoot of config.chromiumCacheDirs) {
    try {
      for (const entry of readdirSync(cacheRoot, { withFileTypes: true })) {
        const match = entry.name.match(/^chromium-(\d+)$/)
        if (entry.isDirectory() && match) {
          revisions.push({ revision: Number(match[1]), directory: path.join(cacheRoot, entry.name) })
        }
      }
    } catch {
      // A missing cache directory is normal on machines using the other platform's path.
    }
  }
  revisions.sort((a, b) => b.revision - a.revision)

  for (const item of revisions) {
    const match = candidatesForRevision(item.directory).find(isExecutableFile)
    if (match) return match
    const found = findExecutableDepthFirst(item.directory)
    if (found) return found
  }
  throw new HarnessError(
    'CONFIGURATION',
    'No cached chromium-* browser was found; set TAJWAL_E2E_CHROME to the Chrome for Testing executable.',
  )
}

export async function launchBrowser(config: E2EConfig = loadConfig()): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true, executablePath: discoverChromium(config) })
  } catch (cause) {
    if (cause instanceof HarnessError) throw cause
    throw new HarnessError('BROWSER', 'Could not launch the cached Chromium browser.', { cause })
  }
}

export async function createContext(
  browser: Browser,
  options: {
    config?: E2EConfig
    userId?: string
    context?: BrowserContextOptions
  } = {},
): Promise<BrowserContext> {
  const config = options.config ?? loadConfig()
  const userState = options.userId ? authStatePath(options.userId, config) : undefined
  const contextOptions: BrowserContextOptions = {
    locale: 'ar',
    timezoneId: 'Asia/Amman',
    viewport: { width: 1440, height: 900 },
    ...options.context,
  }
  if (userState && existsSync(userState)) contextOptions.storageState = userState

  let context: BrowserContext
  try {
    context = await browser.newContext(contextOptions)
    context.setDefaultTimeout(config.timeoutMs)
    context.setDefaultNavigationTimeout(config.timeoutMs)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false })
  } catch (cause) {
    throw new HarnessError('BROWSER', 'Could not create a traced Arabic/Amman browser context.', { cause })
  }
  CONFIG_BY_CONTEXT.set(context, config)
  return context
}

export function configForContext(context: BrowserContext): E2EConfig {
  return CONFIG_BY_CONTEXT.get(context) ?? loadConfig()
}

export async function pinClock(page: Page, isoDate: string): Promise<void> {
  const time = new Date(isoDate)
  if (Number.isNaN(time.getTime())) {
    throw new HarnessError('CONFIGURATION', 'pinClock requires a valid ISO date or timestamp.')
  }
  try {
    await page.clock.setFixedTime(time)
  } catch (cause) {
    throw new HarnessError('BROWSER', 'Could not pin the browser clock.', { cause })
  }
}

export async function closeContext(context: BrowserContext): Promise<void> {
  try {
    await context.tracing.stop()
  } catch (cause) {
    // Each completed step has already been persisted as its own sanitized trace chunk.
    // Some Playwright versions reject a second stop after the final chunk is closed.
    void cause
  }
  try {
    const config = configForContext(context)
    await mkdir(path.join(config.runDir, 'traces'), { recursive: true, mode: 0o700 })
    await context.close()
  } catch (cause) {
    throw new HarnessError('BROWSER', 'Could not close the browser context cleanly.', { cause })
  }
}
