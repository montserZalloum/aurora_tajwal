import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a21 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const reasonName = 'تشغيل/صيانة طارئة'
const reasonEn = 'Emergency operation or maintenance'
const actor = 'U-152'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 A-21 reason setup needs the guarded 3640/4813 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-a21-${name}`, config }).result.trim()
const reasonBefore = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,'nameEn',name_en,
  'requiresNote',requires_note,'requiresApproval',requires_approval) ORDER BY created_at),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar=${quote(reasonName)} AND retired_at IS NULL`, 'reason-before')) as Array<Record<string, unknown>>
if (reasonBefore.length > 1) throw new HarnessError('DATABASE', `Duplicate active MAINT05 OT reasons: ${JSON.stringify(reasonBefore)}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let beforeUi: unknown = null
let afterUi: unknown = null
let created = false
try {
  const page = await loginAs(context, actor, config)
  if (!reasonBefore.length) {
    beforeUi = await a21.listReasonCodes(page, { domain: 'overtime_authorization' }, { config, evidence: 'shot', evidenceKey: 'stage1-maint05-a21-reasons-before' })
    const result = await a21.addReasonCode(page, { domain: 'overtime_authorization', nameAr: reasonName, nameEn: reasonEn, requiresNote: true },
      { config, evidence: 'shot', evidenceKey: 'stage1-maint05-a21-ot-reason-created' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-21 Maint OT reason returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    created = true
  }
  afterUi = await a21.listReasonCodes(page, { domain: 'overtime_authorization' }, { config, evidence: 'shot', evidenceKey: 'stage1-maint05-a21-reasons-readback' })
} finally {
  await closeContext(context)
  await browser.close()
}

const after = JSON.parse(query(`SELECT json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'nameEn',rc.name_en,
  'requiresNote',rc.requires_note,'requiresApproval',rc.requires_approval,'createdByLogin',creator.login)::text
  FROM reason_code rc LEFT JOIN user_account creator ON creator.id=rc.created_by
  WHERE rc.domain='overtime_authorization' AND rc.name_ar=${quote(reasonName)} AND rc.retired_at IS NULL ORDER BY rc.created_at DESC LIMIT 1`, 'reason-after')) as Record<string, unknown>
if (after.domain !== 'overtime_authorization' || after.nameAr !== reasonName || after.nameEn !== reasonEn || after.requiresNote !== true) {
  throw new HarnessError('DATABASE', `A-21 Maint OT reason did not persist: ${JSON.stringify(after)}.`)
}
const output = { database, convention: 'CONVENTION OT-REASON', actor: `${actor} / A-21 admin reason-catalog role`, reason: after, created,
  beforeUi, afterUi, active: true, use: 'A-21 reason available for entity-scoped project-manager OT authorization in the next stage.' }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-ot-reason-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS MAINT05 A-21 OT reason ${JSON.stringify({ created, name: reasonName, domain: after.domain, active: true })}\n`)
