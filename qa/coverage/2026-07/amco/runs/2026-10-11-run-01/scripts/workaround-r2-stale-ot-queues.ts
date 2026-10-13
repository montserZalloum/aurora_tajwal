import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type QueueTarget = { id: string; department_code: string; entry_date: string; attendance_record_id: string; current_contract_id: string; subject_contract_id: string }
type DepartmentAuth = { department_code: string; id: string }
type Outcome = QueueTarget & { authorisation_id: string; status: number; response: unknown }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('The labelled T-7 workaround requires guarded AMCO r2.')
const targets = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',q.id,'department_code',d.code,
    'entry_date',q.subject_ref->>'entry_date','attendance_record_id',q.evidence->>'attendance_record_id',
    'subject_contract_id',q.subject_ref->>'employment_contract_id','current_contract_id',ar.employment_contract_id)
    ORDER BY q.detected_at,q.id),'[]'::json)
  FROM review_queue_item q JOIN department d ON d.id=q.department_id
  JOIN attendance_record ar ON ar.id=q.evidence->>'attendance_record_id'
  WHERE q.kind='unauthorised_overtime' AND q.status='open' AND q.period='2026-07'
    AND q.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
    AND ar.employment_contract_id IS DISTINCT FROM q.subject_ref->>'employment_contract_id'
`, { name: 'amco-r2-stale-overtime-remaining-targets', config }).result.trim()) as QueueTarget[]
const auths = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('department_code',d.code,'id',oa.id) ORDER BY d.code),'[]'::json)
  FROM overtime_authorization oa JOIN department d ON d.id=oa.department_id
  WHERE oa.scope_kind='department_period' AND oa.status='authorised'
    AND oa.from_date=DATE '2026-07-01' AND oa.to_date=DATE '2026-07-31'
    AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-r2-stale-overtime-department-authorizations', config }).result.trim()) as DepartmentAuth[]
const authByDepartment = new Map(auths.map(row => [row.department_code, row.id]))
if (targets.length !== 941) throw new Error(`Expected 941 stale overtime items remaining after the sample, found ${targets.length}.`)
if (authByDepartment.size !== 3) throw new Error('Expected three authorised department-period A-17 grants for this workaround.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Outcome[] = []
let apiCallCount = 0
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [index, target] of targets.entries()) {
    const authorisationId = authByDepartment.get(target.department_code)
    if (!authorisationId) throw new Error(`No A-17 department-period authorisation covers ${target.department_code}.`)
    const body = { resolution_kind: 'authorisation_attached', resolution_ref: { overtime_authorization_id: authorisationId } }
    const result = await page.evaluate(async ({ id, body }) => {
      const response = await fetch(`/api/review-queue/${encodeURIComponent(id)}/resolve`, {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const text = await response.text()
      let json: unknown = null
      try { json = text ? JSON.parse(text) : null } catch { json = { response_text: text.slice(0, 1000) } }
      return { status: response.status, json }
    }, { id: target.id, body })
    apiCallCount += 1
    if (result.status < 200 || result.status >= 300) {
      const partial = { database: config.expectedDb, actor: 'U-140/project_manager', status: 'stopped-on-refusal', apiCallCount, failed: { ...target, authorisation_id: authorisationId, ...result }, completed: outcomes }
      const out = path.join(config.runDir, 'data/workaround-r2-stale-ot-queues.json')
      mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
      writeFileSync(out, `${JSON.stringify(partial, null, 2)}\n`, { mode: 0o600 })
      throw new Error(`T-7 same-role workaround received HTTP ${result.status} on ${target.id}; stopped without continuing.`)
    }
    outcomes.push({ ...target, authorisation_id: authorisationId, ...result })
    if (outcomes.length % 100 === 0) process.stdout.write(`AMCO stale queue WORKAROUND ${outcomes.length}/${targets.length}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const ids = targets.map(row => `'${row.id.replaceAll("'", "''")}'`).join(',')
const readback = JSON.parse(readonlyQuery(`
  SELECT json_build_object('target_count',count(*)::int,
    'resolved',count(*) FILTER (WHERE q.status='resolved')::int,
    'attached',count(*) FILTER (WHERE q.resolution_kind='authorisation_attached')::int,
    'resolved_by_u140',count(*) FILTER (WHERE ua.login='U-140')::int,
    'remaining_open',count(*) FILTER (WHERE q.status='open')::int,
    'remaining_by_kind',(SELECT COALESCE(json_object_agg(kind,n),'{}'::json) FROM (
      SELECT kind,count(*)::int n FROM review_queue_item WHERE site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND status='open' GROUP BY kind
    ) remaining)
  )::text
  FROM review_queue_item q LEFT JOIN user_account ua ON ua.id=q.resolved_by WHERE q.id IN (${ids})
`, { name: 'amco-r2-stale-overtime-workaround-final-readback', config }).result.trim()) as Record<string, unknown>
if (Number(readback.target_count) !== targets.length || Number(readback.resolved) !== targets.length
  || Number(readback.attached) !== targets.length || Number(readback.resolved_by_u140) !== targets.length
  || Number(readback.remaining_open) !== 0) {
  throw new Error(`T-7 same-role workaround SQL read-back failed: ${JSON.stringify(readback)}`)
}
const output = {
  database: config.expectedDb,
  status: 'completed',
  class: 'WORKAROUND',
  actor: 'U-140/project_manager',
  trigger: 'Sheet readiness was blocked by stale predecessor-contract unauthorised_overtime items after A-17 departmental authorisations had already reclassified and cleared all current-contract items.',
  uiEvidence: 'T-7 displays the A-17 route only; its direct authorisation_attached control is not rendered. The shared t7.attachAuthorisation action therefore reports SELECTOR_NOT_FOUND.',
  request: { method: 'POST', endpoint: '/api/review-queue/{id}/resolve', body: { resolution_kind: 'authorisation_attached', resolution_ref: { overtime_authorization_id: '<department_period_authorization_id>' } } },
  responsePattern: 'HTTP 201; response JSON retained per queue item below.',
  operationCount: apiCallCount,
  responseCount: outcomes.length,
  countsByDepartment: Object.fromEntries([...new Set(targets.map(row => row.department_code))].sort().map(code => [code, targets.filter(row => row.department_code === code).length])),
  readback,
  outcomes,
}
const out = path.join(config.runDir, 'data/workaround-r2-stale-ot-queues.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ status: output.status, class: output.class, operationCount: output.operationCount, responseCount: output.responseCount, readback })}\n`)
