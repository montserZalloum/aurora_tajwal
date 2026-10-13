import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { classification } from './index.js'

export async function runClassificationRunSmoke(): Promise<void> {
  const config = loadConfig()
  const expectedDatabase = 'tajwal_qa_gx_b2'
  if (config.expectedDb !== expectedDatabase) {
    throw new HarnessError('CONFIGURATION', 'The classification-run smoke is scoped to its guarded GX-B2 database.')
  }

  const departmentName = process.env.TAJWAL_E2E_CLASSIFICATION_DEPARTMENT_NAME?.trim()
  if (!departmentName) {
    throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_CLASSIFICATION_DEPARTMENT_NAME to the exact visible department label.')
  }
  const departmentId = process.env.TAJWAL_E2E_CLASSIFICATION_DEPARTMENT_ID?.trim() || undefined
  const period = '2026-07'

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })

  try {
    const page = await loginAs(context, 'U-104', config)
    const result = await classification.runClassificationScope(
      page,
      { departmentName, departmentId, period },
      { config, evidence: 'none' },
    )

    const selectedRecords = result.recordCount + result.clientFinalSkipped
    const validCoverageState = result.coverageStale === 0
      ? result.coverageStatus === 'complete'
      : result.coverageStatus === 'stale' && result.coverageStale <= result.clientFinalSkipped
    if (
      !result.permissionVerified
      || result.scope !== 'department'
      || result.period !== period
      || result.runStatus !== 'complete'
      || selectedRecords === 0
      || result.coverageRecords === 0
      || result.coverageClassified !== result.coverageRecords
      || result.coverageMissing !== 0
      || result.coverageHalted !== 0
      || !validCoverageState
    ) {
      throw new Error(`Classification scope action did not return the expected safe aggregate state: ${JSON.stringify(result)}`)
    }

    const outputPath = path.join(config.runDir, 'data', 'action-smoke-classification-run.json')
    mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
    writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(
      `PASS classification-run department July 2026; processed=${result.recordCount}; clientFinalSkipped=${result.clientFinalSkipped}; coverageStale=${result.coverageStale}\n`,
    )
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
