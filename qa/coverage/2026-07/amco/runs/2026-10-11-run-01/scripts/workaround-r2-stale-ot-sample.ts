import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('The labelled T-7 workaround requires guarded AMCO r2.')
const sample = JSON.parse(readonlyQuery(`
  SELECT json_build_object('id',q.id,'department_code',d.code,'person_id',q.person_id,
    'entry_date',q.subject_ref->>'entry_date','attendance_record_id',q.evidence->>'attendance_record_id',
    'subject_contract_id',q.subject_ref->>'employment_contract_id','current_contract_id',ar.employment_contract_id,
    'unauthorised_seconds',q.evidence->>'unauthorised_seconds')
  FROM review_queue_item q JOIN department d ON d.id=q.department_id
  JOIN attendance_record ar ON ar.id=q.evidence->>'attendance_record_id'
  WHERE q.kind='unauthorised_overtime' AND q.status='open' AND q.period='2026-07'
    AND q.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND d.code='AMCO-D-EXP'
    AND q.subject_ref->>'entry_date'='2026-07-02'
    AND ar.employment_contract_id IS DISTINCT FROM q.subject_ref->>'employment_contract_id'
  ORDER BY q.id LIMIT 1
`, { name: 'amco-r2-stale-overtime-sheet-blocker-sample', config }).result.trim()) as Record<string, string>
if (!sample?.id) throw new Error('Could not select a stale 2026-07-02 Expact overtime blocker.')
const authorisationId = readonlyQuery(`
  SELECT id FROM overtime_authorization WHERE scope_kind='department_period'
    AND department_id=(SELECT id FROM department WHERE code='${sample.department_code}')
    AND status='authorised' AND from_date=DATE '2026-07-01' AND to_date=DATE '2026-07-31'
  ORDER BY created_at DESC LIMIT 1
`, { name: 'amco-r2-stale-overtime-sheet-blocker-authorization', config }).result.trim()
if (!authorisationId) throw new Error(`No authorised department-period A-17 item covers ${sample.department_code}.`)

const requestBody = { resolution_kind: 'authorisation_attached', resolution_ref: { overtime_authorization_id: authorisationId } }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let response: { status: number; json: unknown }
try {
  const page = await loginAs(context, 'U-140', config)
  response = await page.evaluate(async ({ id, body }) => {
    const result = await fetch(`/api/review-queue/${encodeURIComponent(id)}/resolve`, {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const text = await result.text()
    let json: unknown = null
    try { json = text ? JSON.parse(text) : null } catch { json = { response_text: text.slice(0, 1000) } }
    return { status: result.status, json }
  }, { id: sample.id, body: requestBody })
} finally {
  await closeContext(context)
  await browser.close()
}
const readback = JSON.parse(readonlyQuery(`
  SELECT json_build_object('id',q.id,'status',q.status,'resolution_kind',q.resolution_kind,
    'resolution_ref',q.resolution_ref,'resolved_by',ua.login)
  FROM review_queue_item q LEFT JOIN user_account ua ON ua.id=q.resolved_by WHERE q.id='${sample.id}'
`, { name: 'amco-r2-stale-overtime-sheet-blocker-readback', config }).result.trim()) as Record<string, unknown>
if (response!.status < 200 || response!.status >= 300 || readback.status !== 'resolved'
  || readback.resolution_kind !== 'authorisation_attached' || readback.resolved_by !== 'U-140') {
  throw new Error(`Same-role T-7 workaround sample failed: ${JSON.stringify({ response, readback })}`)
}
const output = {
  database: config.expectedDb,
  label: 'WORKAROUND — direct same-role API resolution after the owning A-17 authorization; UI exposes only the A-17 route and leaves stale predecessor-contract queue items open',
  actor: 'U-140/project_manager',
  endpoint: `/api/review-queue/${sample.id}/resolve`,
  request: requestBody,
  response,
  sample,
  readback,
  scope: 'one stale item for 2026-07-02 Expact Housekeeping; not a payroll or billing compute workaround',
}
const out = path.join(config.runDir, 'data/workaround-r2-stale-ot-sample.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ label: output.label, queueId: sample.id, status: response!.status, resolvedBy: readback.resolved_by })}\n`)
