import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-7 reclassification runner refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const beforeRaw = readonlyQuery(
  `SELECT json_build_object('id',q.id,'status',q.status,'alias',substring(p.name_ar from '(QA-E0[1-4])'),'kind',q.kind,'period',q.period) FROM review_queue_item q JOIN person p ON p.id=q.person_id WHERE q.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1') AND q.kind='midnight_ph_choice' AND q.status='open' AND p.name_ar='موظف اختبار QA-E01' ORDER BY q.created_at DESC LIMIT 1`,
  { name: 'b-t7-midnight-after-reclassification-precheck', config },
).result.trim()
if (!beforeRaw) throw new Error('No open QA-E01 midnight choice exists after reclassification.')
const before = JSON.parse(beforeRaw) as { id: string; status: string; alias: string; kind: string; period: string }

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const list = await t7.listQueueByKind(page, { kind: 'midnight_ph_choice', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
  if (!list.rows.some(row => row.id === before.id && row.status === 'open')) throw new Error('T-7 UI did not show the open reclassification choice selected by read-only SQL.')
  await t7.openItem(page, { id: before.id }, { config })
  const decision = await t7.decideMidnightPh(page, { source: 'overtime_first', reasonCode: 'RC-13' }, {
    config, evidence: 'full', evidenceKey: 'B-T7-QA-E01-2026-07-10-midnight-ph-after-reclassification',
  })
  const afterRaw = readonlyQuery(
    `SELECT json_build_object('status',status,'resolution_kind',resolution_kind,'resolved',resolved_at IS NOT NULL,'actor_is_qa_ot_authoriser',resolved_by=(SELECT id FROM user_account WHERE login='QA-R03-OT-AUTH')) FROM review_queue_item WHERE id='${before.id}'`,
    { name: 'b-t7-midnight-after-reclassification-postcheck', config },
  ).result.trim()
  const result = { actor: 'QA-R03-OT-AUTH', alias: before.alias, boundaryDate: '2026-07-10', reclassificationTriggered: true, itemId: before.id, choice: 'overtime_first', reasonCode: 'RC-13', httpStatus: decision.status, sqlReadback: afterRaw ? JSON.parse(afterRaw) : null }
  writeFileSync(`${runDir}/data/t7-midnight-after-reclass-decision.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
