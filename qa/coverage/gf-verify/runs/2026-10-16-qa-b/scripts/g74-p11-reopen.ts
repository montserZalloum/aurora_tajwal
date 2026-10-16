import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_g74closed') throw new Error('G-74 reopen requires its seeded closed-period clone.')
const targetRaw = readonlyQuery(
  `SELECT json_build_object('month',ap.year_month,'department',d.name_ar,'status',ap.status)::text
     FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE ap.status='closed' ORDER BY ap.year_month,ap.department_id LIMIT 1`,
  { name: 'g74-p11-closed-period-before', config },
).result.trim()
if (!targetRaw) throw new Error('G-74 clone contains no closed P-11 period.')
const target = JSON.parse(targetRaw) as { month?: string; department?: string; status?: string }
if (!target.month || !target.department || target.status !== 'closed') throw new Error('G-74 P-11 closed-period fixture is incomplete.')
const reasonRaw = readonlyQuery(
  `SELECT json_build_object('name',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)::text
     FROM reason_code WHERE domain='close' AND lower(btrim(name_ar))=lower(btrim('إعادة فتح شهر مقفل')) AND retired_at IS NULL
    ORDER BY created_at DESC,id LIMIT 1`,
  { name: 'g74-p11-reopen-reason-before', config },
).result.trim()
if (!reasonRaw) throw new Error('G-74 QA seed did not make the P-11 close-domain reopen reason available.')
const reason = JSON.parse(reasonRaw) as { name?: string; requiresNote?: boolean; requiresApproval?: boolean }
if (reason.name !== 'إعادة فتح شهر مقفل' || reason.requiresNote !== true || reason.requiresApproval !== true) {
  throw new Error('G-74 seeded reopen reason does not preserve its note and approval requirements.')
}

const login = 'U-140'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: login })
try {
  const page = await loginAs(context, login, config)
  const reopened = await p11.reopen(page, {
    month: target.month,
    scope: target.department,
    reason: reason.name,
    note: 'GF lane B seed-to-reopen UI verification',
  }, { config, evidence: 'full', evidenceKey: 'g74-p11-reopen' })
  const result = reopened.json as { status?: string; period?: { status?: string }; reason?: { name_ar?: string } }
  const afterRaw = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'month',ap.year_month,'status',ap.status,
      'reasonName',rc.name_ar,'requiresNote',rc.requires_note,'requiresApproval',rc.requires_approval,
      'reopenedBy',ua.login,'reopenedCount',ap.reopened_count)::text
       FROM accounting_period ap
       JOIN reason_code rc ON rc.id=ap.reopen_reason_code_id
       LEFT JOIN user_account ua ON ua.id=ap.reopened_by
      WHERE ap.year_month='${target.month.replaceAll("'", "''")}' AND ap.status='reopened'
        AND rc.domain='close' AND ua.login='${login}'
      ORDER BY ap.department_id LIMIT 1`,
    { name: 'g74-p11-reopen-after-readback', config },
  ).result.trim()
  if (!afterRaw) throw new Error(`G-74 P-11 reopen did not read back under the authorized payroll actor; status=${reopened.status}.`)
  const after = JSON.parse(afterRaw) as { database: string; month: string; status: string; reasonName: string; requiresNote: boolean; requiresApproval: boolean; reopenedBy: string; reopenedCount: number }
  if (after.status !== 'reopened' || after.reasonName !== reason.name || !after.requiresNote || !after.requiresApproval
    || after.reopenedBy !== login || after.reopenedCount < 1 || (result.status && result.status !== 'reopened')) {
    throw new Error(`G-74 P-11 UI result and SQL readback disagree: ${JSON.stringify({ httpStatus: reopened.status, result, after })}`)
  }
  const safe = { database: config.expectedDb, actor: login, month: after.month, initialStatus: target.status,
    httpStatus: reopened.status, finalStatus: after.status, reason: after.reasonName,
    reasonRequiresNote: after.requiresNote, reasonRequiresApproval: after.requiresApproval,
    reopenedCount: after.reopenedCount }
  writeFileSync(path.join(config.runDir, 'data/g74-p11-reopen.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS g74-p11-reopen ${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
