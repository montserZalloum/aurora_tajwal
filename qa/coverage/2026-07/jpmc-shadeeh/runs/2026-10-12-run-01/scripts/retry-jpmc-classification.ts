import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t1 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC T-1 classification retry requires the guarded working DB and 3580/4753 stack.')
}
const runDir = config.runDir
const client = 'شركة مناجم الفوسفات الأردنية'
const targetSql = readonlyQuery(`
  SELECT COALESCE(json_agg(to_jsonb(target) ORDER BY target.site),'[]'::json)::text
    FROM (
      SELECT DISTINCT ON (s.name_ar)
        d.id AS "scopeRef", s.name_ar AS site, d.name_ar AS department,
        p.master_job_number AS "jobNumber", ar.entry_date::text AS date,
        ec.id AS "contractId"
      FROM site s JOIN department d ON d.site_id=s.id
      JOIN client c ON c.id=s.client_id
      JOIN employment_contract ec ON ec.department_id=d.id AND ec.site_id=s.id
      JOIN attendance_record ar ON ar.employment_contract_id=ec.id AND NOT ar.voided_by_reattribution
      JOIN person p ON p.id=ec.person_id
      WHERE c.name_ar='${client}' AND s.name_ar IN ('الأبيض','الشيدية')
        AND d.name_ar='Belt JPMC' AND ar.entry_date >= DATE '2026-07-01'
        AND ar.entry_date < DATE '2026-08-01'
      ORDER BY s.name_ar, ar.entry_date, p.master_job_number
    ) target
`, { name: 'stage1-jpmc-t1-classification-targets', config })
const targets = JSON.parse(targetSql.result.trim()) as Array<{ scopeRef: string; site: string; department: string; jobNumber: string; date: string; contractId: string }>
for (const site of ['الأبيض', 'الشيدية']) {
  if (!targets.some((target) => target.site === site)) throw new HarnessError('DATABASE', `JPMC T-1 has no July attendance target at ${site}.`)
}
const firstBySite = ['الأبيض', 'الشيدية'].map((site) => targets.find((target) => target.site === site)!)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [index, target] of firstBySite.entries()) {
    const opened = await t1.openPersonDay(page, {
      alias: target.jobNumber,
      date: target.date,
      siteName: target.site,
      departmentName: target.department,
      contractId: target.contractId,
    }, { config })
    if (!opened.recordId) throw new HarnessError('DATABASE', `JPMC T-1 target ${target.jobNumber} ${target.date} has no attendance record.`)
    const button = page.getByTestId('t1-classification-action').or(page.getByRole('button', { name: 'إعادة المحاولة يدوياً', exact: true })).first()
    const visible = await button.isVisible().catch(() => false)
    const enabled = visible ? !await button.isDisabled() : false
    if (!enabled) {
      if (index === 0) await page.screenshot({ path: path.join(runDir, 'screenshots/stage1-t1-jpmc-classification-not-offered.png'), fullPage: true })
      outcomes.push({ site: target.site, department: target.department, period: '2026-07', target: { jobNumber: target.jobNumber, date: target.date }, result: visible ? 'disabled' : 'not-offered', recordId: opened.recordId })
      continue
    }
    const retried = await t1.retryClassification(page, {
      scopeRef: target.scopeRef,
      period: '2026-07',
    }, { config, evidence: 'shot', evidenceKey: `stage1-t1-jpmc-classification-retry-${index === 0 ? 'jpmc' : 'shadeeh'}` })
    const requestId = String(retried.request.id)
    const readbackRaw = readonlyQuery(`
      SELECT json_build_object(
        'id',cr.id,'scopeKind',cr.scope_kind,'scopeRef',cr.scope_ref,
        'period',trim(cr.period::text),'status',cr.status,'sourceKind',cr.source_kind,
        'requestedBy',ua.login,'runId',cr.run_id,'lastErrorCode',cr.last_error_code
      )::text FROM classification_request cr
      LEFT JOIN user_account ua ON ua.id=cr.requested_by
      WHERE cr.id='${requestId.replace(/'/g, "''")}'
    `, { name: `stage1-jpmc-t1-classification-request-${index}`, config }).result.trim()
    const request = readbackRaw ? JSON.parse(readbackRaw) as Record<string, unknown> : null
    if (!request || request.scopeKind !== 'department' || request.scopeRef !== target.scopeRef || request.period !== '2026-07' || request.sourceKind !== 'manual') {
      throw new HarnessError('DATABASE', `JPMC T-1 retry SQL readback mismatch: ${JSON.stringify({ target, response: retried.request, request })}`)
    }
    outcomes.push({ site: target.site, department: target.department, period: '2026-07', target: { jobNumber: target.jobNumber, date: target.date }, result: 'requested', httpStatus: retried.status, request })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const report = { database: config.expectedDb, actor: 'U-140/project manager', outcomes, targetSqlEvidence: targetSql.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-t1-jpmc-classification-retry.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, outcomes })}\n`)
