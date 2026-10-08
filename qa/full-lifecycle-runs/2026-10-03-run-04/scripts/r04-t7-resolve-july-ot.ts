import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('R04 T-7 reviewer refuses a non-R04 database.')
const actor = 'U-112'
const inventory = JSON.parse(readFileSync(`${runDir}/data/t7-owner-queue-read.json`, 'utf8')) as {
  database: string
  rows: Array<{ id: string; kind: string; status: string; subject_ref?: Record<string, unknown>; evidence?: Record<string, unknown>; subject?: string }>
}
if (inventory.database !== config.expectedDb) throw new Error('T-7 inventory does not belong to the guarded R04 database.')
const candidates = inventory.rows.filter(row => row.kind === 'unauthorised_overtime' && row.status === 'open'
  && String(row.subject_ref?.entry_date ?? '').startsWith('2026-07-') && row.subject?.includes('QA-E0'))
if (candidates.length !== 43) throw new Error(`Expected 43 open July cohort blockers from T-7, got ${candidates.length}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
const reviewed: Array<Record<string, unknown>> = []
let stopped: Record<string, unknown> | null = null
let residualJulyCount: number | null = null
try {
  const page = await loginAs(context, actor, config)
  for (const candidate of candidates) {
    try {
      const fresh = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config })
      const row = fresh.rows.find(item => item.id === candidate.id && item.status === 'open')
      if (!row) {
        reviewed.push({ id: candidate.id, date: candidate.subject_ref?.entry_date, outcome: 'already-not-open-in-fresh-list' })
        continue
      }
      const detail = await t7.openItem(page, { id: candidate.id }, { config })
      const subject = detail.subject_ref as Record<string, unknown> | undefined
      const evidence = detail.evidence as Record<string, unknown> | undefined
      const date = String(subject?.entry_date ?? '')
      if (!date.startsWith('2026-07-') || evidence?.authorization_id !== null || evidence?.policy_note !== 'no_authorisation') {
        throw new Error(`Refusing unsupported resolution evidence: ${JSON.stringify({ id: candidate.id, date, evidence })}`)
      }
      const index = reviewed.filter(item => item.outcome === 'resolved-via-T7').length
      const result = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, {
        config,
        evidence: index === 0 || index === candidates.length - 1 ? 'shot' : 'none',
        evidenceKey: index === 0 ? 'R04-T7-first-July-OT-resolution' : index === candidates.length - 1 ? 'R04-T7-last-July-OT-resolution' : undefined,
      })
      if (result.status < 200 || result.status >= 300) throw new Error(`T-7 resolve returned HTTP ${result.status}.`)
      reviewed.push({ id: candidate.id, date, alias: candidate.subject?.match(/QA-E0\d/)?.[0] ?? null,
        resolution: 'accepted_unauthorised', status: result.status, outcome: 'resolved-via-T7' })
    } catch (error) {
      stopped = { id: candidate.id, date: candidate.subject_ref?.entry_date,
        error: error instanceof Error ? error.message : String(error) }
      break
    }
  }
  if (!stopped) {
    const residual = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config })
    residualJulyCount = residual.rows.filter(row => row.status === 'open' && String(row.subject_ref?.entry_date ?? '').startsWith('2026-07-')).length
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const result = { database: config.expectedDb, actor, ownerRole: 'department_head', resolutionRule: 'No authorization evidence exists; accepted_unauthorised preserves the unpaid unauthorized-OT rule.', candidateCount: candidates.length,
  resolvedCount: reviewed.filter(item => item.outcome === 'resolved-via-T7').length, residualJulyCount, stopped, reviewed }
writeFileSync(`${runDir}/data/t7-july-ot-resolutions.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: result.database, actor, ownerRole: result.ownerRole, candidateCount: result.candidateCount, resolvedCount: result.resolvedCount, residualJulyCount, stopped })}\n`)
if (stopped || result.resolvedCount !== candidates.length || residualJulyCount !== 0) process.exitCode = 2
