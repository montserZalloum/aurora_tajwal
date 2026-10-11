import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import * as a8 from './a8.js'
import * as a9 from './a9.js'
import * as a10 from './a10.js'
import * as a11 from './a11.js'
import * as a21 from './a21.js'
import * as r1 from './r1.js'
import * as r2 from './r2.js'
import * as r3 from './r3.js'
import * as r5 from './r5.js'
import * as t2 from './t2.js'

const onlyAt = process.argv.indexOf('--only')
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined
const config = loadConfig()
// Any clone of the QP-1 attendance QA DB carries the seeded aliases below; the base guard
// (loadConfig / assertGuardedDatabase) still refuses every non-`tajwal_qa_*` database.
if (!/^tajwal_qa_\w*att\w*$/.test(config.expectedDb ?? '')) {
  throw new HarnessError('CONFIGURATION', 'Admin/roster smoke needs a clone of the QP-1 attendance QA DB (tajwal_qa_*att*).')
}
const health = await fetch(`${config.appUrl}/api/health`)
if (!health.ok) throw new HarnessError('CONFIGURATION', 'QA app proxy health check failed.')
const apiHealth = await fetch(`${config.apiUrl}/api/health`)
if (!apiHealth.ok) throw new HarnessError('CONFIGURATION', 'The configured QA API is unhealthy.')

const selectSql = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const ruleSetId = selectSql("SELECT id FROM rule_set ORDER BY (status='draft') DESC, created_at DESC LIMIT 1", 'smoke-admin-rule-set')
const pattern = selectSql("SELECT id || '|' || to_char(period_start, 'YYYY-MM') FROM roster_pattern WHERE retired_at IS NULL ORDER BY period_start DESC LIMIT 1", 'smoke-admin-pattern')
const [patternId, patternPeriod] = pattern.split('|')
const site = selectSql("SELECT name_ar FROM site WHERE archived_at IS NULL ORDER BY name_ar LIMIT 1", 'smoke-admin-site')
const department = selectSql("SELECT name_ar FROM department ORDER BY name_ar LIMIT 1", 'smoke-admin-department')

const browser = await launchBrowser(config)
const contexts = new Map<string, Awaited<ReturnType<typeof createContext>>>()
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(userId: string) {
  let page = pages.get(userId)
  if (!page) {
    const context = await createContext(browser, { config, userId })
    contexts.set(userId, context)
    page = await loginAs(context, userId, config)
    pages.set(userId, page)
  }
  return page
}

const cases: Record<string, () => Promise<void>> = {
  a8: async () => {
    const rows = await a8.listHolidays(await pageFor('U-152'), { year: 2026 }, { config })
    if (!Array.isArray(rows.rows)) throw new Error('A-8 holiday list is not structured')
  },
  a9: async () => {
    const rows = await a9.readRuleSets(await pageFor('U-104'), {}, { config })
    if (!rows.length) throw new Error('A-9 has no rule sets in the seeded QA clone')
  },
  a10: async () => {
    if (!ruleSetId) throw new HarnessError('CONFIGURATION', 'A-10 smoke needs one seeded rule set')
    const result = await a10.readRuleEditor(await pageFor('U-104'), { ruleSetId }, { config })
    if (!result.kind) throw new Error('A-10 rule editor did not expose a rule kind')
  },
  a11: async () => {
    const rows = await a11.readProfiles(await pageFor('U-104'), { config })
    if (!rows.length) throw new Error('A-11 has no site profiles in the seeded QA clone')
  },
  a21: async () => {
    const rows = await a21.listReasonCodes(await pageFor('U-152'), {}, { config })
    if (!rows.length) throw new Error('A-21 has no reason codes in the seeded QA clone')
  },
  r1: async () => {
    const rows = await r1.listShiftTypes(await pageFor('U-133'), { config })
    if (!rows.length) throw new Error('R-1 has no shift types in the seeded QA clone')
  },
  r2: async () => {
    const rows = await r2.listCycles(await pageFor('U-133'), { config })
    if (!rows.length) throw new Error('R-2 has no cycles in the seeded QA clone')
  },
  r3: async () => {
    if (!patternId || !patternPeriod) throw new HarnessError('CONFIGURATION', 'R-3 smoke needs one seeded roster pattern')
    const result = await r3.readPatternDays(await pageFor('U-133'), { pattern: patternId, period: patternPeriod }, { config })
    if (!Array.isArray(result.days)) throw new Error('R-3 pattern days are not structured')
  },
  'r3-write': async () => {
    const scope = selectSql("SELECT s.name_ar || '|' || st.name_ar FROM site s JOIN shift_type st ON (st.site_id=s.id OR st.site_id IS NULL) WHERE s.archived_at IS NULL AND st.retired_at IS NULL ORDER BY s.name_ar LIMIT 1", 'smoke-r3-shift')
    const [siteName, shiftName] = scope.split('|')
    if (!siteName || !shiftName) throw new HarnessError('CONFIGURATION', 'R-3 write smoke needs a site and live shift')
    const code = `QA${Date.now()}`
    const page = await pageFor('U-133')
    const created = await r3.createPattern(page, { period: '2026-10', site: siteName, code, name: 'نمط فحص', from: '2026-10-01', to: '2026-10-31' }, { config })
    if (created.status !== 201 && created.status !== 200) throw new Error('R-3 create failed')
    const edited = await r3.editPattern(page, { period: '2026-10', site: siteName, pattern: code, name: 'نمط فحص محدّث' }, { config })
    if (edited.status !== 200) throw new Error('R-3 header edit failed')
    const day = await r3.editPatternDay(page, { period: '2026-10', site: siteName, pattern: code, date: '2026-10-01', shift: shiftName }, { config })
    if (day.status !== 200) throw new Error('R-3 day edit failed')
  },
  r5: async () => {
    const rows = await r5.readAssignments(await pageFor('U-133'), { config })
    if (!rows.length) throw new Error('R-5 has no assignments in the seeded QA clone')
  },
  t2: async () => {
    const page = await pageFor('U-152')
    const scope = { date: '2026-09-29', site, department }
    const result = await t2.readDailySheet(page, scope, { config })
    if (!result.date || !Array.isArray(result.rows)) throw new Error('T-2 daily sheet read is not structured')
    const readiness = await t2.readDailySheetReadiness(page, scope, { config })
    if (readiness.date !== scope.date || readiness.ready !== (readiness.blockers.length === 0)) {
      throw new Error('T-2 readiness response is inconsistent')
    }
    if (!readiness.ready) {
      await t2.assertDailySheetSignRefused(page, { ...scope, expectedKind: readiness.blockers[0]!.kind }, { config })
    }
  },
}

try {
  const tokens = only ? [only] : Object.keys(cases)
  for (const token of tokens) {
    const run = cases[token]
    if (!run) throw new HarnessError('CONFIGURATION', `Unknown admin/roster smoke token ${token}.`)
    const started = Date.now()
    await run()
    process.stdout.write(`PASS ${token} ${Date.now() - started}ms\n`)
  }
  process.stdout.write(`SUMMARY ${tokens.length}/${tokens.length} PASS\n`)
} finally {
  for (const context of contexts.values()) await closeContext(context)
  await browser.close()
}
