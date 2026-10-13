import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { e2 } from './index.js'

/** Read-only smoke for hire-date visibility and guidance in the owning employee-file screen. */
export async function runE2HireDateReadSmoke() {
  const config = loadConfig()
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the E-2 hire-date read smoke.`)
    return value
  }
  const dbPrefix = required('TAJWAL_E2_HIRE_DATE_DB_PREFIX')
  if (!config.expectedDb?.startsWith(dbPrefix) || !/^tajwal_qa_[a-z0-9_]+$/.test(config.expectedDb)) {
    throw new HarnessError('CONFIGURATION', 'E-2 hire-date smoke database does not match its QA prefix guard.')
  }
  const actor = required('TAJWAL_E2_HIRE_DATE_ACTOR')
  const aliases = required('TAJWAL_E2_HIRE_DATE_ALIASES').split(',').map((value) => value.trim())
  const expectedDates = JSON.parse(required('TAJWAL_E2_HIRE_DATE_EXPECTED_JSON')) as Record<string, string>
  if (!/^[A-Za-z0-9_-]+$/.test(actor)) throw new HarnessError('CONFIGURATION', 'E-2 actor must be a safe login identifier.')
  if (!aliases.length || aliases.some((alias) => !/^E\d{2}$/.test(alias)) || new Set(aliases).size !== aliases.length) {
    throw new HarnessError('CONFIGURATION', 'E-2 hire-date aliases must be unique cohort aliases such as E18.')
  }
  if (Object.keys(expectedDates).sort().join(',') !== [...aliases].sort().join(',')) {
    throw new HarnessError('CONFIGURATION', 'E-2 expected-date JSON keys must match the configured alias list exactly.')
  }
  if (Object.values(expectedDates).some((value) => !/^\d{4}-\d{2}-\d{2}$/.test(value))) {
    throw new HarnessError('CONFIGURATION', 'E-2 expected hire dates must use YYYY-MM-DD.')
  }

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const rows = []
    for (const alias of aliases) {
      const result = await e2.readHireDate(page, { person: alias }, { config })
      assert.equal(result.hireDate, expectedDates[alias], `E-2 stored hire date must match the configured fixture expectation for ${alias}.`)
      assert.equal(result.fieldVisible, true, `E-2 hire date must be visible for ${alias}.`)
      assert.equal(result.fieldLabelVisible, true, `E-2 hire-date label must be visible for ${alias}.`)
      assert.equal(result.genericGuidanceVisible, true, `E-2 generic hire-date guidance must be visible for ${alias}.`)
      rows.push({
        alias,
        hireDate: result.hireDate,
        fieldVisible: result.fieldVisible,
        fieldLabelVisible: result.fieldLabelVisible,
        genericGuidanceVisible: result.genericGuidanceVisible,
        qaProvenanceVisible: result.qaProvenanceVisible,
      })
    }
    const output = {
      database: config.expectedDb,
      actorRole: 'owning-hr-role',
      rows,
      interpretation: 'Read-only E-2 view; dates and generic mandatory-field guidance are visible, but the screen does not disclose the QA workaround provenance.',
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/e2-hire-date-read.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS e2-hire-date-read ${JSON.stringify({ aliases: rows.length, visibleDates: rows.every((row) => row.fieldVisible), provenanceVisible: rows.some((row) => row.qaProvenanceVisible) })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-e2-hire-date-read.ts')) await runE2HireDateReadSmoke()
