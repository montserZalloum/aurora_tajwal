import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO A-17 authorizations require the guarded working DB and API/app ports 3560/4733.')
}

const runDir = config.runDir
const siteName = 'AMCO H.K. Housekeeping'
const fromDate = '2026-07-01'
const toDate = '2026-07-31'
const attachmentPath = path.resolve(config.worktree, 'docs/files-sent-from-them/AMCO Housekeeping 7-2026.pdf')
const authorizerLogin = 'U-112'
const requesterLogin = 'U-121'
const reasonCode = 'AMCO-JULY-OT-CLIENT'
const reasonText = 'موافقة العميل على العمل الإضافي'
const departments = [
  { code: 'AMCO-D-EXP', name: 'Expact Housekeeping', ceiling: '3261.00' },
  { code: 'AMCO-D-HK', name: 'Housekeeping', ceiling: '497.00' },
  { code: 'AMCO-D-SV', name: 'SV', ceiling: '72.00' },
]

const existingReason = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id', id, 'code', code, 'name_ar', name_ar)
    ORDER BY code), '[]'::json)
  FROM reason_code WHERE domain='overtime_authorization' AND retired_at IS NULL
`, { name: 'amco-a17-active-reason-codes', config }).result.trim()) as Array<Record<string, unknown>>
const amcoReason = existingReason.find((row) => row.code === reasonCode)

const requesterId = readonlyQuery(
  `SELECT id FROM user_account WHERE login='${requesterLogin}' AND status='active' ORDER BY id LIMIT 1`,
  { name: 'amco-a17-requester-id', config },
).result.trim()
if (!requesterId) throw new Error(`A-17 requester ${requesterLogin} is not an active staff account.`)

const browser = await launchBrowser(config)
const created: Array<Record<string, unknown>> = []
try {
  if (!amcoReason) {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const result = await a21.addReasonCode(adminPage, {
        domain: 'overtime_authorization',
        code: reasonCode,
        nameAr: reasonText,
        nameEn: 'AMCO July 2026 client-countersigned overtime',
        requiresNote: true,
      }, { config, evidence: 'shot', evidenceKey: 'stage2-amco-a21-overtime-reason' })
      if (result.status < 200 || result.status >= 300) throw new Error(`A-21 reason creation returned HTTP ${result.status}.`)
    } finally {
      await closeContext(admin)
    }
  } else if (amcoReason.name_ar !== reasonText) {
    throw new Error(`Existing ${reasonCode} label differs from the documented AMCO reason: ${String(amcoReason.name_ar)}`)
  }
  const reasonReadback = JSON.parse(readonlyQuery(`
    SELECT json_build_object('id', id, 'code', code, 'name_ar', name_ar)
    FROM reason_code WHERE domain='overtime_authorization' AND code='${reasonCode}' AND retired_at IS NULL
    LIMIT 1
  `, { name: 'amco-a17-reason-code-readback', config }).result.trim()) as Record<string, unknown>
  if (reasonReadback.code !== reasonCode || reasonReadback.name_ar !== reasonText) throw new Error('A-21 reason code read-back differs from its UI input.')

  const authorizer = await createContext(browser, { config, userId: authorizerLogin })
  try {
    const page = await loginAs(authorizer, authorizerLogin, config)
    for (const department of departments) {
      const existingRaw = readonlyQuery(`
        SELECT json_build_object(
          'id', oa.id, 'department_code', d.code, 'status', oa.status,
          'from_date', oa.from_date::text, 'to_date', oa.to_date::text,
          'hours_ceiling', oa.hours_ceiling::text, 'has_document', oa.document_key IS NOT NULL,
          'requested_by', requester.login, 'authorised_by', authoriser.login,
          'reason_code', rc.code, 'reason_text', rc.name_ar
        )
        FROM overtime_authorization oa
        JOIN department d ON d.id=oa.department_id
        LEFT JOIN reason_code rc ON rc.id=oa.reason_code_id
        LEFT JOIN user_account requester ON requester.id=oa.requested_by
        LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
        WHERE d.code='${department.code}' AND oa.status='authorised'
          AND oa.from_date=DATE '${fromDate}' AND oa.to_date=DATE '${toDate}'
        ORDER BY oa.authorised_at DESC LIMIT 1
      `, { name: `amco-a17-${department.code}-existing-readback`, config }).result.trim()
      const existing = existingRaw ? JSON.parse(existingRaw) as Record<string, unknown> : null
      if (existing) {
        if (Number(existing.hours_ceiling) < Number(department.ceiling) || existing.has_document !== true) {
          throw new Error(`Existing A-17 authorization for ${department.code} does not cover the required signed-source amount: ${JSON.stringify(existing)}`)
        }
        created.push({ ...existing, result: 'existing-covered' })
        continue
      }
      const result = await a17.createDepartmentPeriodAuthorization(page, {
        siteName,
        departmentName: department.name,
        departmentCode: department.code,
        fromDate,
        toDate,
        hoursCeiling: department.ceiling,
        reasonText,
        requesterId,
        note: `AMCO July 2026 client-countersigned workbook OT and Friday hours — ${department.code}`,
        attachmentPath,
      }, {
        config,
        evidence: created.length === 0 ? 'shot' : 'none',
        ...(created.length === 0 ? { evidenceKey: 'stage2-amco-a17-period-authorizations' } : {}),
      })
      if (result.status < 200 || result.status >= 300 || !result.id) {
        throw new Error(`A-17 authorization for ${department.code} returned HTTP ${result.status}.`)
      }
      const readbackRaw = readonlyQuery(`
      SELECT json_build_object(
        'id', oa.id, 'department_code', d.code, 'status', oa.status,
        'from_date', oa.from_date::text, 'to_date', oa.to_date::text,
        'hours_ceiling', oa.hours_ceiling::text, 'has_document', oa.document_key IS NOT NULL,
        'requested_by', requester.login, 'authorised_by', authoriser.login,
        'reason_code', rc.code, 'reason_text', rc.name_ar
      )
      FROM overtime_authorization oa
      JOIN department d ON d.id=oa.department_id
      JOIN reason_code rc ON rc.id=oa.reason_code_id
      LEFT JOIN user_account requester ON requester.id=oa.requested_by
      LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
      WHERE oa.id='${result.id}'
      `, { name: `amco-a17-${department.code}-readback`, config }).result.trim()
      const readback = JSON.parse(readbackRaw) as Record<string, unknown>
      if (readback.status !== 'authorised' || readback.department_code !== department.code
        || readback.from_date !== fromDate || readback.to_date !== toDate
        || Number(readback.hours_ceiling) < Number(department.ceiling)
        || readback.has_document !== true || readback.requested_by !== requesterLogin
        || readback.authorised_by !== authorizerLogin || readback.reason_code !== reasonCode) {
        throw new Error(`A-17 read-back mismatch for ${department.code}: ${JSON.stringify(readback)}`)
      }
      created.push({ ...readback, result: 'created-through-a17-ui' })
    }
  } finally {
    await closeContext(authorizer)
  }
} finally {
  await browser.close()
}

const finalRows = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id', oa.id, 'department_code', d.code, 'status', oa.status,
    'from_date', oa.from_date::text, 'to_date', oa.to_date::text,
    'hours_ceiling', oa.hours_ceiling::text, 'has_document', oa.document_key IS NOT NULL,
    'requested_by', requester.login, 'authorised_by', authoriser.login,
    'reason_code', rc.code
  ) ORDER BY d.code), '[]'::json)
  FROM overtime_authorization oa
  JOIN department d ON d.id=oa.department_id
  LEFT JOIN reason_code rc ON rc.id=oa.reason_code_id
  LEFT JOIN user_account requester ON requester.id=oa.requested_by
  LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
  WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
    AND oa.status='authorised' AND oa.from_date=DATE '2026-07-01' AND oa.to_date=DATE '2026-07-31'
`, { name: 'amco-a17-period-authorizations-final-readback', config }).result.trim()) as Array<Record<string, unknown>>
const queueCounts = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_object_agg(kind, count), '{}'::json)
  FROM (SELECT kind, count(*)::int AS count FROM review_queue_item
    WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND status='open'
    GROUP BY kind) q
`, { name: 'amco-a17-post-authorization-open-queue-counts', config }).result.trim()) as Record<string, number>
if (finalRows.length !== 3) throw new Error(`Expected three authorised AMCO department-period records, found ${finalRows.length}.`)

const output = {
  database: config.expectedDb,
  action: 'a17.createDepartmentPeriodAuthorization',
  authorizer: authorizerLogin,
  requester: requesterLogin,
  reasonCode,
  period: { from: fromDate, to: toDate },
  conventionBasis: 'Workbook OT plus Friday OT Holiday by department; signed AMCO workbook PDF attached.',
  requestedCeilings: departments,
  runActions: created,
  readback: finalRows,
  openQueueCountsAfterAuthorization: queueCounts,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/overtime-authorizations.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ readback: finalRows, openQueueCountsAfterAuthorization: queueCounts })}\n`)
