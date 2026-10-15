import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a21 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const reasonName = 'ساعات شت داون فوق 12'
const reasonNameEn = 'Shutdown hours above 12'
const actor = 'U-152'
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 A-21 reason setup requires the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-a21-${name}`, config }).result.trim()
const before = JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,'nameEn',name_en,
  'requiresNote',requires_note,'requiresApproval',requires_approval) ORDER BY created_at),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar=${quote(reasonName)} AND retired_at IS NULL`, 'before')) as Array<Record<string, unknown>>
if (before.length > 1) throw new HarnessError('DATABASE', `Duplicate active SHUT0405 overtime reasons: ${JSON.stringify(before)}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let beforeUi: unknown = null
let afterUi: unknown = null
let created = false
try {
  const admin = await loginAs(context, actor, config)
  if (!before.length) {
    beforeUi = await a21.listReasonCodes(admin, { domain: 'overtime_authorization' }, { config, evidence: 'shot', evidenceKey: 'stage1a-a21-shut0405-reasons-before' })
    const result = await a21.addReasonCode(admin, { domain: 'overtime_authorization', nameAr: reasonName, nameEn: reasonNameEn, requiresNote: true },
      { config, evidence: 'shot', evidenceKey: 'stage1a-a21-shut0405-ot-reason' })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-21 SHUT0405 OT reason returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    created = true
  }
  afterUi = await a21.listReasonCodes(admin, { domain: 'overtime_authorization' }, { config, evidence: 'shot', evidenceKey: 'stage1a-a21-shut0405-reasons-readback' })
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = query(`SELECT json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'nameEn',rc.name_en,
  'requiresNote',rc.requires_note,'requiresApproval',rc.requires_approval,'createdByLogin',creator.login,'retired',rc.retired_at IS NOT NULL)::text
  FROM reason_code rc LEFT JOIN user_account creator ON creator.id=rc.created_by
  WHERE rc.domain='overtime_authorization' AND rc.name_ar=${quote(reasonName)} AND rc.retired_at IS NULL ORDER BY rc.created_at DESC LIMIT 1`, 'readback')
if (!readbackRaw) throw new HarnessError('DATABASE', 'A-21 SHUT0405 OT reason was not persisted.')
const reason = JSON.parse(readbackRaw) as Record<string, unknown>
if (reason.domain !== 'overtime_authorization' || reason.nameAr !== reasonName || reason.nameEn !== reasonNameEn
  || reason.requiresNote !== true || reason.retired !== false) {
  throw new HarnessError('DATABASE', `A-21 SHUT0405 OT reason did not read back as configured: ${readbackRaw}`)
}
const output = { database, convention: 'CONVENTION OT-REASON', actor: `${actor} / admin reason-catalog role`, created, before, reason, beforeUi, afterUi,
  use: 'Available for the entity-scoped SHUT0405 project manager to select on A-17 in delta 1b.' }
const outputPath = path.join(config.runDir, 'data/stage1a-ot-reason.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 A-21 OT reason ${JSON.stringify({ created, domain: reason.domain, nameAr: reason.nameAr, requiresNote: reason.requiresNote, output: 'data/stage1a-ot-reason.json' })}\n`)
