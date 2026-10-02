import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('Rtd T-7 reviewer refuses a non-open retest database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const inventory = JSON.parse(readFileSync(`${runDir}/data/RTD-open-inventory.json`, 'utf8')) as {
  rows: Array<{ id: string; kind: string; alias: string; queue_date: string | null; status: string }>
}
const protectedIds = new Set(['01M3V206F7YYB6GX0KFZTPYNSW', '01M3V2074NJ499RAK4WXJE35MJ'])
const candidates = inventory.rows.filter((row) => row.kind === 'unauthorised_overtime' && row.status === 'open' && !protectedIds.has(row.id))
const site = { siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }
const actor = 'QA-R03-OT-REQ' // department_head owns the close-blocking unauthorized-OT queue
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const reviewed: Array<Record<string, unknown>> = []
let stopped: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, actor, config)
  for (const candidate of candidates) {
    try {
      const fresh = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', ...site }, { config })
      const row = fresh.rows.find((item) => item.id === candidate.id && item.status === 'open')
      if (!row) { reviewed.push({ id: candidate.id, alias: candidate.alias, date: candidate.queue_date, outcome: 'already-not-open-in-fresh-list' }); continue }
      const detail = await t7.openItem(page, { id: candidate.id }, { config })
      const ref = detail.subject_ref as Record<string, unknown> | undefined
      const evidence = detail.evidence as Record<string, unknown> | undefined
      const date = String(ref?.entry_date ?? ref?.date ?? evidence?.date ?? '')
      if (!date.startsWith('2026-07-')) { reviewed.push({ id: candidate.id, alias: candidate.alias, date, outcome: 'skipped-outside-july' }); continue }
      const result = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, {
        config,
        evidence: reviewed.length === 0 ? 'shot' : 'none',
        evidenceKey: reviewed.length === 0 ? 'RTD-T7-first-other-ot-resolution' : undefined,
      })
      if (result.status < 200 || result.status >= 300) throw new Error(`T-7 resolve returned ${result.status}`)
      reviewed.push({ id: candidate.id, alias: candidate.alias, date, kind: candidate.kind, resolution: 'accepted_unauthorised', outcome: 'resolved-via-UI-action', status: result.status })
    } catch (error) {
      if (error instanceof ProductError) stopped = { id: candidate.id, kind: candidate.kind, alias: candidate.alias, status: error.status, kindCode: error.kind, message: error.message, payload: error.payload }
      else stopped = { id: candidate.id, kind: candidate.kind, alias: candidate.alias, error: error instanceof Error ? error.message : String(error) }
      break
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const ids = [...candidates.map((row) => row.id), ...protectedIds]
const idList = ids.map((id) => `'${id}'`).join(',')
const readback = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status) ORDER BY kind,id),'[]'::json)
  FROM review_queue_item WHERE id IN (${idList})
`, { name: 'rtd-other-ot-and-protected-t7-readback', config }).result.trim()) as Array<Record<string, unknown>>
const result = {
  database: config.expectedDb,
  actor,
  ownerRole: 'department_head',
  resolutionRule: 'No source authorization document exists; accepted_unauthorised preserves the source-backed unpaid OT rule.',
  candidateCount: candidates.length,
  reviewedCount: reviewed.filter((item) => item.outcome === 'resolved-via-UI-action').length,
  reviewed,
  stopped,
  readOnlySqlReadback: readback,
  protectedQueueRowsStillOpen: readback.filter((item) => protectedIds.has(String(item.id)) && item.status === 'open'),
}
writeFileSync(`${runDir}/data/RTD-other-ot-review.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ ...result, reviewed: undefined }, null, 2)}\n`)
if (stopped) process.exitCode = 2
