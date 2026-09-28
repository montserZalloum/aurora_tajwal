import { readdirSync } from 'node:fs'
import path from 'node:path'
import {
  closeContext,
  createContext,
  gotoScreen,
  launchBrowser,
  loadConfig,
  loginAs,
  readonlyQuery,
  step,
  type E2EConfig,
  type ReadonlyQueryResult,
  type ScreenNavigation,
  HarnessError,
} from './index.js'

const RUN01 = {
  apiPort: 3100,
  appPort: 4273,
  expectedDb: 'tajwal_qa_e2e_r01',
} as const

async function installEvidenceMask(context: Awaited<ReturnType<typeof createContext>>): Promise<void> {
  await context.addInitScript((safeAlias: string) => {
    const mask = () => {
      const sidebars = Array.from(document.querySelectorAll('aside'))
      for (const sidebar of sidebars) {
        const footer = sidebar.lastElementChild
        const identity = footer?.querySelector('.font-bold.text-white.truncate')
        const currentName = identity?.textContent?.trim()
        const originalName = currentName && currentName !== safeAlias ? currentName : undefined
        if (identity && currentName !== safeAlias) identity.textContent = safeAlias
        if (originalName) {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
          let node = walker.nextNode()
          while (node) {
            if (node.nodeValue?.includes(originalName)) node.nodeValue = node.nodeValue.replaceAll(originalName, safeAlias)
            node = walker.nextNode()
          }
        }
      }
      for (const row of document.querySelectorAll('main tbody tr')) {
        for (const cell of row.children) {
          if (!cell.querySelector('button') && cell.textContent?.trim() !== '•••') cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option, main [role="option"]')) {
        if ((option.textContent || '').trim() && option.textContent?.trim() !== '•••') option.textContent = '•••'
      }
    }
    const start = () => {
      mask()
      new MutationObserver(mask).observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      })
    }
    if (document.documentElement) start()
    else document.addEventListener('DOMContentLoaded', start, { once: true })
  }, 'U-104')
}

function prepareRun01Environment(): void {
  const configuredApiPort = process.env.TAJWAL_E2E_API_PORT ?? process.env.QA_API_PORT
  const configuredAppPort = process.env.TAJWAL_E2E_APP_PORT ?? process.env.QA_APP_PORT
  const configuredDb = process.env.TAJWAL_E2E_EXPECTED_DB ?? process.env.QA_EXPECTED_DB
  const configuredRunDir = process.env.TAJWAL_E2E_RUN_DIR ?? process.env.QA_RUN_DIR
  if (configuredApiPort && Number(configuredApiPort) !== RUN01.apiPort) {
    throw new HarnessError('CONFIGURATION', 'Smoke is restricted to the Run 01 API port 3100.')
  }
  if (configuredAppPort && Number(configuredAppPort) !== RUN01.appPort) {
    throw new HarnessError('CONFIGURATION', 'Smoke is restricted to the Run 01 app port 4273.')
  }
  if (configuredDb && configuredDb !== RUN01.expectedDb) {
    throw new HarnessError('CONFIGURATION', 'Smoke is restricted to the Run 01 QA database.')
  }
  if (configuredRunDir && /(?:run[-_]0?2|r02)/i.test(configuredRunDir)) {
    throw new HarnessError('CONFIGURATION', 'Smoke evidence cannot be written into the Run 02 directory.')
  }
  process.env.TAJWAL_E2E_API_PORT = String(RUN01.apiPort)
  process.env.TAJWAL_E2E_APP_PORT = String(RUN01.appPort)
  process.env.TAJWAL_E2E_EXPECTED_DB = RUN01.expectedDb
  process.env.QA_EXPECTED_DB = RUN01.expectedDb
}

async function checkRun01Stack(config: E2EConfig): Promise<void> {
  try {
    const apiHealth = await fetch(`${config.apiUrl}/api/health`, { signal: AbortSignal.timeout(8_000) })
    if (!apiHealth.ok) throw new Error('API health status')
    const appHealth = await fetch(`${config.appUrl}/api/health`, { signal: AbortSignal.timeout(8_000) })
    if (!appHealth.ok || appHealth.headers.get('x-qa-upstream-port') !== String(RUN01.apiPort)) {
      throw new Error('App proxy health or upstream port')
    }
  } catch (cause) {
    throw new HarnessError(
      'CONFIGURATION',
      'Run 01 stack preflight failed; expected API 3100 and app/proxy 4273 routed to API 3100.',
      { cause },
    )
  }
}

async function main(): Promise<void> {
  prepareRun01Environment()
  const config = loadConfig()
  if (config.apiPort !== RUN01.apiPort || config.appPort !== RUN01.appPort || config.expectedDb !== RUN01.expectedDb) {
    throw new HarnessError('CONFIGURATION', 'Run 01 smoke configuration did not match its fixed QA stack.')
  }
  await checkRun01Stack(config)

  const browser = await launchBrowser(config)
  let context: Awaited<ReturnType<typeof createContext>> | undefined
  try {
    context = await createContext(browser, { config, userId: 'U-104' })
    await installEvidenceMask(context)
    const page = await context.newPage()
    await step(
      page,
      {
        name: 'Run 01 login U-104',
        actor: 'U-104',
        screen: 'Login',
        action: 'Log in with the seeded account',
        expected: 'The authenticated Tajwal shell is visible',
        observed: 'Authenticated shell visible; per-user storage state cached.',
      },
      () => loginAs(context!, 'U-104', config),
      config,
    )

    const screens = ['P-1', 'P-11', 'T-4'] as const
    const navigations: Array<{ screenId: string; url: string; usedLegacyFallback: boolean }> = []
    for (const screenId of screens) {
      const navigation = await step<ScreenNavigation>(
        page,
        {
          name: `Navigate ${screenId}`,
          actor: 'U-104',
          screen: screenId,
          action: `Open ScreenDef ${screenId}`,
          expected: `Screen ${screenId} root is visible`,
          observed: (result) => result
            ? `Loaded ${new URL(result.url).pathname}; ${result.usedLegacyFallback ? 'legacy main fallback used' : `${result.rootTestId} visible`}.`
            : 'Navigation returned no result.',
        },
        () => gotoScreen(page, screenId, {}, { config }),
        config,
      )
      navigations.push({ screenId, url: new URL(navigation.url).pathname, usedLegacyFallback: navigation.usedLegacyFallback })
    }

    const query = await step<ReadonlyQueryResult>(
      page,
      {
        name: 'Read guarded QA database name',
        actor: 'U-104',
        screen: 'Database',
        action: 'Run a read-only current_database query',
        expected: 'The guarded database is tajwal_qa_e2e_r01',
        observed: (result) => result ? `${result.database}; result saved under ${path.relative(config.runDir, result.path)}` : 'No query result.',
      },
      () => readonlyQuery('SELECT current_database() AS guarded_database', { name: 'run01-database-name', config }),
      config,
    )

    await closeContext(context)
    context = undefined
    const listFiles = (directory: string, extension: string): string[] => {
      try {
        return readdirSync(directory)
          .filter((file) => file.endsWith(extension))
          .sort()
          .map((file) => path.join(directory, file))
      } catch {
        return []
      }
    }
    const summary = {
      verdict: 'PASS',
      stack: { apiPort: config.apiPort, appPort: config.appPort, database: query.database },
      actor: 'U-104',
      navigations,
      readOnlyQuery: query.result,
      evidence: {
        runDir: config.runDir,
        journeyLog: path.join(config.runDir, 'journey-log.md'),
        sqlResult: query.path,
        screenshots: listFiles(path.join(config.runDir, 'screenshots'), '.png'),
        traces: listFiles(path.join(config.runDir, 'traces'), '.zip'),
      },
    }
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  } finally {
    if (context) {
      try {
        await closeContext(context)
      } catch {
        // The original smoke error remains the useful failure; the session close is best effort.
      }
    }
    await browser.close()
  }
}

void main().catch((error: unknown) => {
  if (error instanceof HarnessError) {
    process.stderr.write(`SMOKE ${error.kind}: ${error.message}\n`)
  } else {
    process.stderr.write('SMOKE failed with an unclassified error.\n')
  }
  process.exitCode = 1
})
