import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a21 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('A-21 setup refuses a non-R03 database.')
const reason = { domain: 'overtime_authorization', code: 'QA-OT-R03-01', nameAr: 'تفويض إضافي تجريبي', nameEn: 'QA documented overtime' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  await a21.listReasonCodes(page, { domain: reason.domain }, { config })
  const exists = Number(readonlyQuery(`SELECT count(*) FROM reason_code WHERE domain='${reason.domain}' AND code='${reason.code}' AND retired_at IS NULL`, { name: 'a21-r03-reason-precheck', config }).result.trim())
  let responseStatus = 'already-present'
  if (!exists) {
    const created = await a21.addReasonCode(page, { ...reason, requiresNote: true, requiresApproval: true }, { config, evidence: 'shot', evidenceKey: 'B-a21-r03-ot-reason' })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-21 reason creation returned ${created.status}`)
    responseStatus = String(created.status)
  }
  const rows = await a21.listReasonCodes(page, { domain: reason.domain }, { config })
  const stored = readonlyQuery(
    `SELECT json_build_object('domain',domain,'code',code,'name_ar',name_ar,'name_en',name_en,'requires_note',requires_note,'requires_approval',requires_approval,'retired',retired_at IS NOT NULL)::text FROM reason_code WHERE domain='${reason.domain}' AND code='${reason.code}'`,
    { name: 'a21-r03-reason-readback', config },
  ).result.trim()
  const record = JSON.parse(stored) as Record<string, unknown>
  const uiVisible = rows.some(row => Object.values(row).some(value => value.includes(reason.code)))
  if (!uiVisible || record.name_ar !== reason.nameAr || record.name_en !== reason.nameEn || record.requires_note !== true || record.requires_approval !== true || record.retired !== false) {
    throw new Error('A-21 UI or read-only SQL read-back did not match the derived QA reason values')
  }
  await writeFile('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/a21-ot-reason.json', `${JSON.stringify({ classification: 'DERIVED / QA only', ownerRuleStatus: 'PD-570/PD-571 leave customer-approved overtime reasons unprovided; no default is seeded', screen: 'A-21', actor: 'U-152 (screen permission is super-admin only)', reason, requiresNote: true, requiresApproval: true, responseStatus, uiVisible, sqlReadback: record }, null, 2)}\n`)
  process.stdout.write('A21 READY QA-OT-R03-01 DERIVED requires_note=true requires_approval=true\n')
} finally {
  await closeContext(context)
  await browser.close()
}
