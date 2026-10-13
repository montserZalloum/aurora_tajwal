import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { p7 } from './index.js'

/** Read-only smoke for P-7's row-level read-only badge and action availability. */
export async function runP7AdjustmentActionStateSmoke() {
  const config = loadConfig()
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-7 adjustment-state smoke.`)
    return value
  }
  const dbPrefix = required('TAJWAL_E2E_P7_READ_DB_PREFIX')
  if (!config.expectedDb?.startsWith(dbPrefix) || !/^tajwal_qa_[a-z0-9_]+$/.test(config.expectedDb)) {
    throw new HarnessError('CONFIGURATION', 'P-7 read-state smoke database does not match its QA prefix guard.')
  }
  const alias = required('TAJWAL_E2E_P7_READ_ALIAS')
  const targetPeriod = required('TAJWAL_E2E_P7_READ_PERIOD')
  const actor = required('TAJWAL_E2E_P7_READ_ACTOR')
  const categoryLabel = required('TAJWAL_E2E_P7_READ_CATEGORY')
  const expectedReadonlyText = required('TAJWAL_E2E_P7_READ_EXPECTED_READONLY')
  const expectedMatchedRows = process.env.TAJWAL_E2E_P7_READ_EXPECTED_ROWS?.trim()
    ? Number(process.env.TAJWAL_E2E_P7_READ_EXPECTED_ROWS)
    : null
  if (!/^E\d{2}$/.test(alias)) throw new HarnessError('CONFIGURATION', 'P-7 read-state alias must use a safe cohort alias.')
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(targetPeriod)) throw new HarnessError('CONFIGURATION', 'P-7 read-state period must be YYYY-MM.')
  if (!['true', 'false'].includes(expectedReadonlyText)) throw new HarnessError('CONFIGURATION', 'P-7 expected read-only flag must be true or false.')
  if (expectedMatchedRows !== null && (!Number.isSafeInteger(expectedMatchedRows) || expectedMatchedRows < 1)) {
    throw new HarnessError('CONFIGURATION', 'P-7 expected rows must be a positive integer when supplied.')
  }
  const expectedReadonly = expectedReadonlyText === 'true'

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const result = await p7.readAdjustmentActionState(page, {
      personSearch: alias,
      categoryLabel,
      targetPeriod,
    }, { config, evidence: 'shot', evidenceKey: 'p7-adjustment-action-state' })
    assert.ok(result.matchingRows > 0, 'P-7 must render at least one row for the configured person/category/period business key.')
    if (expectedMatchedRows !== null) assert.equal(result.matchingRows, expectedMatchedRows, 'P-7 row count must match the configured fixture expectation.')
    assert.equal(result.fetchErrorVisible, false, 'P-7 must not display a list-fetch error.')
    assert.ok(result.rows.every((row) => row.alias === alias), 'P-7 matching rows must map only to the configured cohort alias.')
    if (expectedReadonly) {
      assert.ok(result.rows.every((row) => row.readOnlyBadgeVisible), 'Every closed-period adjustment row must display the read-only badge.')
      for (const row of result.rows) {
        for (const control of Object.values(row.controls)) {
          assert.equal(control.count, 0, 'Closed-period adjustment rows must render no edit, approve, or cancel controls.')
          assert.equal(control.visible, 0, 'Closed-period adjustment rows must expose no visible write controls.')
          assert.equal(control.enabled, 0, 'Closed-period adjustment rows must expose no enabled write controls.')
        }
      }
    } else {
      assert.ok(result.rows.every((row) => !row.readOnlyBadgeVisible), 'Open-period fixture rows must not display the read-only badge.')
    }
    const output = {
      database: config.expectedDb,
      actorRole: 'authorized-hr-role',
      alias,
      categoryLabel,
      targetPeriod,
      expectedReadonly,
      ...result,
      screenshot: 'screenshots/p7-adjustment-action-state.png',
      interpretation: 'Read-only gate capture; no P-7 mutation was attempted by this smoke.',
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/p7-adjustment-action-state.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p7-adjustment-action-state ${JSON.stringify({ matchingRows: result.matchingRows, readOnlyRows: result.rows.filter((row) => row.readOnlyBadgeVisible).length, fetchErrorVisible: result.fetchErrorVisible })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-p7-adjustment-action-state.ts')) await runP7AdjustmentActionStateSmoke()
