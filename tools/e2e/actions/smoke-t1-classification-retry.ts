import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t1 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { readonlyQuery } from '../sql.js'
import { HarnessError } from '../errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new HarnessError('CONFIGURATION', 'T-1 manual classification retry smoke requires the guarded AMCO DB and 3560/4733 stack.')
}

const target = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'scope_ref', d.id, 'department', d.name_ar, 'department_code', d.code,
    'site', s.name_ar, 'job_number', p.master_job_number,
    'date', g.entry_date::text, 'period', '2026-07'
  )::text
    FROM employment_contract ec
    JOIN department d ON d.id=ec.department_id
    JOIN site s ON s.id=ec.site_id
    JOIN person p ON p.id=ec.person_id
    CROSS JOIN LATERAL classification_coverage_gaps(
      ARRAY[ec.id], DATE '2026-07-01', DATE '2026-07-31'
    ) g
   WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') AND g.gap='stale'
   ORDER BY d.code, g.entry_date, p.master_job_number
   LIMIT 1
`, { name: 't1-classification-retry-smoke-target', config }).result.trim()) as {
  scope_ref: string
  department: string
  department_code: string
  site: string
  job_number: string
  date: string
  period: string
} | null
if (!target) throw new HarnessError('CONFIGURATION', 'T-1 smoke needs one visible stale classification in the AMCO July sample.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const opened = await t1.openPersonDay(page, {
    alias: target.job_number,
    date: target.date,
    siteName: target.site,
    departmentName: target.department,
  }, { config })
  if (!opened.recordId) throw new HarnessError('CONFIGURATION', 'T-1 smoke target has no attendance record.')
  const retried = await t1.retryClassification(page, {
    scopeRef: target.scope_ref,
    period: target.period,
  }, { config, evidence: 'shot', evidenceKey: 'amco-t1-classification-manual-retry-smoke' })
  const requestId = String(retried.request.id)
  if (!/^[A-Za-z0-9_-]{20,}$/.test(requestId)) throw new HarnessError('CONFIGURATION', 'T-1 retry did not return a request id.')
  const readback = JSON.parse(readonlyQuery(`
    SELECT json_build_object(
      'id', cr.id, 'scope_kind', cr.scope_kind, 'scope_ref', cr.scope_ref,
      'period', trim(cr.period::text), 'status', cr.status,
      'source_kind', cr.source_kind, 'requested_by', cr.requested_by,
      'run_id', cr.run_id, 'last_error_code', cr.last_error_code
    )::text
      FROM classification_request cr WHERE cr.id='${requestId}'
  `, { name: 't1-classification-retry-smoke-readback', config }).result.trim()) as Record<string, unknown> | null
  if (!readback || readback.id !== requestId || readback.scope_kind !== 'department'
    || readback.scope_ref !== target.scope_ref || readback.period !== target.period
    || readback.source_kind !== 'manual') {
    throw new Error(`T-1 manual classification request SQL readback mismatch: ${JSON.stringify({ target, request: retried.request, readback })}`)
  }
  const output = {
    database: config.expectedDb,
    actor: 'U-140',
    action: 't1.retryClassification',
    status: retried.status,
    target: { department_code: target.department_code, period: target.period, job_number: target.job_number, date: target.date },
    request: readback,
    smoke: 'PASS',
  }
  const outputPath = path.join(config.runDir, 'data', 'action-smoke-t1-classification-retry.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
