import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gas05_202605' || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 queue detail read requires the guarded working DB and API/app ports 3620/4793.')
}
const runDir = config.runDir
const reportPath = path.join(runDir, 'data/stage2-gas05-queue-read.json')
const detailsPath = path.join(runDir, 'data/stage2-gas05-queue-details.json')
const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { database: string; items: Array<Record<string, any>> }
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  roster_shortfall_or_absence: { counts_by_person: Record<string, number> }
}
if (report.database !== config.expectedDb || report.items.length !== 37) {
  throw new HarnessError('CONFIGURATION', `Queue detail read requires the one saved 37-item T-7 checkpoint: ${JSON.stringify({ database: report.database, count: report.items.length })}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GAS05-SUPERVISOR' })
const details: Array<Record<string, unknown>> = (() => {
  try { return JSON.parse(readFileSync(detailsPath, 'utf8')) as Array<Record<string, unknown>> }
  catch { return [] }
})()
const seen = new Set(details.map(detail => String(detail.id)))
try {
  const page = await loginAs(context, 'QA-GAS05-SUPERVISOR', config)
  for (const item of report.items) {
    if (seen.has(String(item.id))) continue
    const detail = await t7.openDeepLinkedItem(page, { id: String(item.id) }, { config })
    details.push({ id: item.id, alias: item.alias ?? null, date: item.entryDate ?? item.period ?? null, kind: item.kind,
      renderedText: detail.renderedText ?? null, detailEvidence: detail.evidence ?? null, detailSubject: detail.subject ?? null,
      detailRuleText: detail.rule_text ?? detail.evidence?.rule_text ?? detail.evidence?.rule ?? detail.evidence?.reason ?? null })
    seen.add(String(item.id))
    writeFileSync(detailsPath, `${JSON.stringify(details, null, 2)}\n`, { mode: 0o600 })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
if (details.length !== report.items.length) throw new HarnessError('DATABASE', `T-7 detail readback count ${details.length} does not equal ${report.items.length} open queue rows.`)
const byId = new Map(details.map(detail => [String(detail.id), detail]))
for (const item of report.items) {
  const detail = byId.get(String(item.id))
  if (!detail) throw new HarnessError('DATABASE', `Missing T-7 detail readback for ${item.id}.`)
  item.renderedText = detail.renderedText
  item.detailEvidence = detail.detailEvidence
  item.detailRuleText = detail.detailRuleText
  if (!item.ruleText) item.ruleText = detail.detailRuleText ?? detail.renderedText ?? null
  const alias = String(item.alias ?? '')
  const date = String(item.entryDate ?? item.period ?? '')
  if (item.kind === 'roster_mismatch' && date === '2026-05') {
    item.shortfallPersonDates = source.roster_shortfall_or_absence.counts_by_person[alias] ?? null
    item.classification = `our_input; one monthly roster-mismatch summary per person reflects ${item.shortfallPersonDates ?? 'unmatched'} sidecar shortfall/absence person-dates; source supplies no absence reasons; retain without acknowledgement`
    item.existingGap = null
  }
}
report.detailsReadAt = new Date().toISOString()
report.detailsReadCount = details.length
report.detailCheckpoint = 'One T-7 detail read for each item in the already captured overview/list/SQL checkpoint; no queue resolution issued.'
report.items = report.items
report.byKind = Object.fromEntries([...new Set(report.items.map(item => String(item.kind)))].sort().map(kind => [kind, report.items.filter(item => item.kind === kind)]))
report.unclassified = report.items.filter(item => String(item.classification).startsWith('uncertain') || String(item.classification).startsWith('source_inconsistency'))
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, detailReadCount: details.length,
  unclassified: report.unclassified.length, byKind: Object.fromEntries(Object.entries(report.byKind).map(([kind, rows]) => [kind, (rows as unknown[]).length])) })}\n`)
