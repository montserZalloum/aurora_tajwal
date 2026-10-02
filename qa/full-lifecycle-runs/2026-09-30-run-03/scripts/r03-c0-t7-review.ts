import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-7 reviewer refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const actor = 'QA-R03-OT-AUTH'
const site = { siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }

const browser = await launchBrowser(config)
const contextA = await createContext(browser, { config, userId: actor })
try {
  const pageA = await loginAs(contextA, actor, config)
  const reviewed: Array<Record<string, unknown>> = []
  const leftForAugustReview: Array<Record<string, unknown>> = []

  const listKind = async (page: typeof pageA, kind: string) => t7.listQueueByKind(page, { kind, ...site }, { config })
  const openFresh = async (page: typeof pageA, kind: string, id: string) => {
    const fresh = await listKind(page, kind)
    const row = fresh.rows.find(item => item.id === id && item.status === 'open')
    if (!row) return null
    return await t7.openItem(page, { id }, { config })
  }
  const aliasFor = (detail: Record<string, any>) => `${detail.person_name_ar ?? ''} ${detail.subject ?? ''}`.match(/QA-E0[1-4]/)?.[0] ?? null
  const dateFor = (detail: Record<string, any>) => String(detail.subject_ref?.entry_date ?? detail.subject_ref?.date ?? detail.evidence?.date ?? '')

  // No authorization document exists for the source OT cases. Keep Aug 1 for August.
  const unauthorized = await listKind(pageA, 'unauthorised_overtime')
  for (const row of unauthorized.rows.filter(item => item.status === 'open')) {
    const detail = await openFresh(pageA, 'unauthorised_overtime', row.id)
    if (!detail) continue
    const date = dateFor(detail)
    const record = { kind: 'unauthorised_overtime', alias: aliasFor(detail), date }
    if (date === '2026-08-01') { leftForAugustReview.push({ ...record, status: 'left_open_for_august' }); continue }
    const result = await t7.resolveItem(pageA, { resolution: 'accepted_unauthorised' }, { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`T-7 unauthorized OT resolution returned ${result.status} for ${JSON.stringify(record)}`)
    reviewed.push({ ...record, resolution: 'accepted_unauthorised', status: result.status })
  }

  // The customer source has no Jul 15 work for E02: discard the orphan OUT, leaving absence unpaid.
  const orphanQueue = await listKind(pageA, 'orphan_out')
  for (const row of orphanQueue.rows.filter(item => item.status === 'open')) {
    const detail = await openFresh(pageA, 'orphan_out', row.id)
    if (!detail) continue
    const record = { kind: 'orphan_out', alias: aliasFor(detail), date: dateFor(detail) }
    const result = await t7.resolveItem(pageA, { resolution: 'discarded' }, { config, evidence: 'shot', evidenceKey: 'C-T7-E02-orphan-out-discarded' })
    if (result.status < 200 || result.status >= 300) throw new Error(`T-7 orphan resolution returned ${result.status}`)
    reviewed.push({ ...record, resolution: 'discarded', status: result.status, sourceDecision: 'no source time supports repair; keep unpaid absence' })
  }

  // R-5 now matches every July source date. Acknowledge the stale July mismatch alerts;
  // corrected would require an attendance_adjustment_id, which a roster edit is not.
  const rosterQueue = await listKind(pageA, 'roster_mismatch')
  for (const row of rosterQueue.rows.filter(item => item.status === 'open')) {
    const detail = await openFresh(pageA, 'roster_mismatch', row.id)
    if (!detail) continue
    const period = String((detail.subject_ref as Record<string, unknown> | undefined)?.period ?? '')
    const record = { kind: 'roster_mismatch', alias: aliasFor(detail), period }
    if (period !== '2026-07') { leftForAugustReview.push({ ...record, status: 'left_open_for_august_source_review' }); continue }
    const result = await t7.resolveItem(pageA, { resolution: 'acknowledged' }, { config, evidence: 'shot', evidenceKey: 'C-T7-July-roster-mismatch-acknowledged' })
    if (result.status < 200 || result.status >= 300) throw new Error(`T-7 roster mismatch acknowledgement returned ${result.status}`)
    reviewed.push({ ...record, resolution: 'acknowledged_after_R5_source_match', status: result.status })
  }

  const output = {
    database: config.expectedDb,
    actor,
    reviewed,
    leftForAugustReview,
    intentionallyOpen: [{ kind: 'unpaired_punch', alias: 'QA-E04', date: '2026-07-22', reason: 'R03-002; no safe T-6 UI repair exists for the discarded-noise pair.' }],
  }
  writeFileSync(`${config.runDir}/data/c0-t7-review.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({
    database: output.database,
    reviewedCount: reviewed.length,
    reviewedByKind: reviewed.reduce((acc: Record<string, number>, item: any) => ({ ...acc, [item.kind]: (acc[item.kind] ?? 0) + 1 }), {}),
    leftForAugustReview,
    intentionallyOpen: output.intentionallyOpen,
  }, null, 2)}\n`)
} finally {
  await closeContext(contextA)
  await browser.close()
}
