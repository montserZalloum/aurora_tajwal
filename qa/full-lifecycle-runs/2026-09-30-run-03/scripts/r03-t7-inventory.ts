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
  const inventory = []
  const kindCodes = ['unpaired_punch', 'orphan_out', 'unauthorised_overtime', 'roster_mismatch', 'midnight_ph_choice']
  let siteId: string | null = null
  for (const kind of kindCodes) {
    const result = await t7.listQueueByKind(page, { kind, siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
    siteId = result.site
    const ids = result.rows.map(item => item.id).filter(id => /^[A-Za-z0-9]+$/.test(id))
    const inClause = ids.length ? `AND q.id IN (${ids.map(id => `'${id}'`).join(',')})` : 'AND false'
    const readbackSql = `SELECT COALESCE(json_agg(json_build_object('id',q.id,'kind',q.kind,'alias',substring(p.name_ar from '(QA-E0[1-4])'),'status',q.status,'date',COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',to_char(e.entry_date_provisional,'YYYY-MM-DD')),'source_row_no',e.source_row_no,'event_cleaning_state',e.cleaning_state,'event_paired',CASE WHEN e.id IS NULL THEN NULL ELSE EXISTS(SELECT 1 FROM punch_pair pp WHERE pp.in_event_id=e.id OR pp.out_event_id=e.id) END) ORDER BY q.created_at), '[]'::json)
FROM review_queue_item q LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id' LEFT JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
WHERE q.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1') AND q.kind='${kind}' AND q.status <> 'resolved' ${inClause}`
    const sqlRows = JSON.parse(readonlyQuery(readbackSql, { name: `b-t7-r03-${kind}-readback`, config }).result.trim())
    const itemDetails = []
    const openRows = result.rows.filter(item => item.status === 'open')
    const inspectRows = kind === 'roster_mismatch' ? openRows : openRows.slice(0, 1)
    for (const item of inspectRows) {
      const detail = await t7.openItem(page, { id: item.id }, { config })
      itemDetails.push({
        id: detail.id, kind: detail.kind, status: detail.status,
        alias: (detail.person_name_ar ?? '').match(/QA-E0[1-4]/)?.[0] ?? null,
        subject: detail.subject, subject_ref: detail.subject_ref,
        evidence: detail.evidence, candidates: detail.candidates,
        admissible_resolutions: detail.admissible_resolutions,
        resolution_buttons: await page.getByTestId('t7-resolve').allInnerTexts(),
      })
    }
    inventory.push({ kind, uiRows: result.rows.map(item => ({ id: item.id, status: item.status ?? null })), sqlRows, itemDetails })
  }
  const safe = { actor: 'QA-R03-OT-AUTH', siteCode: 'QA-PHX-R03-S1', siteId, kindCountsAreEntityWide: true, inventory }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t7-queue-inventory.json', `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  const summary = inventory.map(entry => ({
    kind: (entry as any).kind,
    open: (entry as any).uiRows?.filter((row: any) => row.status === 'open').length ?? 0,
    resolved: (entry as any).uiRows?.filter((row: any) => row.status === 'resolved').length ?? 0,
    inspectedResolutions: (entry as any).itemDetails?.map((detail: any) => detail.admissible_resolutions) ?? [],
    visibleResolutionButtons: (entry as any).itemDetails?.map((detail: any) => detail.resolution_buttons) ?? [],
  }))
  process.stdout.write(`${JSON.stringify({ database: config.expectedDb, summary }, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
