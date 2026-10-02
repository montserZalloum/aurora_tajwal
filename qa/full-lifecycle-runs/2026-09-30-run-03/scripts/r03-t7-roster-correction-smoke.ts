import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-7 runner refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const listed = await t7.listQueueByKind(page, { kind: 'roster_mismatch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
  let selected: { id: string; period: string; alias: string | null } | undefined
  for (const row of listed.rows.filter(item => item.status === 'open')) {
    const detail = await t7.openItem(page, { id: row.id }, { config })
    const period = String((detail.subject_ref as Record<string, unknown> | undefined)?.period ?? '')
    const alias = `${detail.subject ?? ''} ${detail.person_name_ar ?? ''}`.match(/QA-E0[1-4]/)?.[0] ?? null
    if (period === '2026-07') { selected = { id: detail.id, period, alias }; break }
  }
  if (!selected) throw new Error('No open July roster-mismatch item was available for the shared-action smoke.')
  const result = await t7.resolveItem(page, { resolution: 'corrected' }, { config, evidence: 'shot', evidenceKey: 'C-T7-roster-mismatch-corrected-smoke' })
  const sql = `SELECT json_build_object('status',status,'resolution_kind',resolution_kind) FROM review_queue_item WHERE id='${selected.id}'`
  const readback = JSON.parse(readonlyQuery(sql, { name: 'c-t7-roster-mismatch-corrected-smoke', config }).result.trim())
  const output = { database: config.expectedDb, actor: 'QA-R03-OT-AUTH', period: selected.period, alias: selected.alias, actionStatus: result.status, readback }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t7-corrected-smoke.json', `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
