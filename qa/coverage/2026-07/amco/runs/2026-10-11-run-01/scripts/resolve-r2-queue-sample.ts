import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('T-7 sample requires guarded AMCO r2.')
const selected = JSON.parse(readonlyQuery(`
  SELECT json_build_object('id',q.id,'department_code',d.code,'person_id',q.person_id,
    'entry_date',q.subject_ref->>'entry_date','attendance_record_id',q.evidence->>'attendance_record_id',
    'subject_contract_id',q.subject_ref->>'employment_contract_id',
    'current_contract_id',ar.employment_contract_id)
  FROM review_queue_item q
  JOIN department d ON d.id=q.department_id
  LEFT JOIN attendance_record ar ON ar.id=q.evidence->>'attendance_record_id'
  WHERE q.kind='unauthorised_overtime' AND q.status='open'
    AND q.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
    AND ar.employment_contract_id IS DISTINCT FROM q.subject_ref->>'employment_contract_id'
  ORDER BY q.detected_at,q.id LIMIT 1
`, { name: 'amco-r2-stale-overtime-sample', config }).result.trim()) as Record<string, string>
if (!selected?.id) throw new Error('No stale AMCO overtime sample is available.')
const authorisationId = readonlyQuery(`
  SELECT id FROM overtime_authorization
   WHERE scope_kind='department_period' AND department_id=(SELECT id FROM department WHERE code='${selected.department_code}')
     AND status='authorised' AND from_date=DATE '2026-07-01' AND to_date=DATE '2026-07-31'
   ORDER BY created_at DESC LIMIT 1
`, { name: 'amco-r2-stale-overtime-authorisation', config }).result.trim()
if (!authorisationId) throw new Error(`No authorised department-period A-17 item covers ${selected.department_code}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let detail: Awaited<ReturnType<typeof t7.openDeepLinkedItem>>
let resolution: Awaited<ReturnType<typeof t7.attachAuthorisation>>
try {
  const page = await loginAs(context, 'U-140', config)
  detail = await t7.openDeepLinkedItem(page, { id: selected.id }, { config, evidence: 'shot', evidenceKey: 'r2-t7-stale-overtime-sample-before' })
  if (!(detail.admissible_resolutions ?? []).includes('authorisation_attached')) {
    throw new Error(`Stale overtime sample does not permit normal authorisation attachment: ${JSON.stringify(detail.admissible_resolutions)}`)
  }
  resolution = await t7.attachAuthorisation(page, { authorisationId }, { config, evidence: 'shot', evidenceKey: 'r2-t7-stale-overtime-sample-after' })
  if (resolution.status < 200 || resolution.status >= 300) throw new Error(`T-7 authorisation attachment returned HTTP ${resolution.status}.`)
} finally {
  await closeContext(context)
  await browser.close()
}
const readback = JSON.parse(readonlyQuery(`
  SELECT json_build_object('id',q.id,'status',q.status,'resolution_kind',q.resolution_kind,
    'resolution_ref',q.resolution_ref,'resolved_by',ua.login)
  FROM review_queue_item q LEFT JOIN user_account ua ON ua.id=q.resolved_by WHERE q.id='${selected.id}'
`, { name: 'amco-r2-stale-overtime-sample-readback', config }).result.trim()) as Record<string, unknown>
if (readback.status !== 'resolved' || readback.resolution_kind !== 'authorisation_attached' || readback.resolved_by !== 'U-140') {
  throw new Error(`T-7 sample SQL read-back failed: ${JSON.stringify(readback)}`)
}
const output = { database: config.expectedDb, actor: 'U-140/project_manager', selected, authorisationId,
  detail: { admissible_resolutions: detail!.admissible_resolutions, evidence: detail!.evidence },
  response: { status: resolution!.status, json: resolution!.json }, readback }
const out = path.join(config.runDir, 'data/r2-t7-stale-overtime-sample.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ action: 't7.attachAuthorisation', queueId: selected.id, status: readback.status, actor: readback.resolved_by })}\n`)
