import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

type RefContractDay = { contract: string; salary_row: number; actual_hours: string | null; roster_hours: string | null }
type RefDay = { date: string; contracts: RefContractDay[] }
type RefEmployee = { alias: string; name: string; expected_classification_by_day: RefDay[] }
type Contract = { id: string; sourceContractId: string; effectiveFrom: string; contractKey: string; alias: string; salaryRow: number; contractRole: string; payRate: string }
type QueueItem = { id: string; kind: string; period: string; alias?: string | null; contractId?: string | null; entryDate?: string; evidence?: Record<string, unknown> }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'CEMO A-17 authorizations require the guarded gfvc July world on ports 3743/4943.')
}
const runDir = config.runDir
const sourceRunDir = path.resolve(runDir, '../../../2026-07/cementra-other/runs/2026-10-13-run-01')
const expected = JSON.parse(readFileSync(path.join(sourceRunDir, 'calc/expected.json'), 'utf8')) as { employees: RefEmployee[] }
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  persons: Array<{ id: string; alias: string; name: string; jobNumber: string }>
  contracts: Contract[]
}
const queueReadback = JSON.parse(readFileSync(path.join(runDir, 'data/gf-integrated-queue-details.json'), 'utf8')) as { items: QueueItem[] }
const peopleByAlias = new Map(world.persons.map(person => [person.alias, person]))
const contractByRow = new Map(world.contracts.map(contract => [`${contract.alias}:${contract.salaryRow}`, contract]))
const plan = expected.employees.flatMap(employee => employee.expected_classification_by_day.flatMap(day => day.contracts.flatMap(contractDay => {
  const actual = contractDay.actual_hours === null ? null : Number(contractDay.actual_hours)
  const roster = contractDay.roster_hours === null ? null : Number(contractDay.roster_hours)
  if (actual === null || roster === null || actual <= roster) return []
  const contract = contractByRow.get(`${employee.alias}:${contractDay.salary_row}`)
  const person = peopleByAlias.get(employee.alias)
  if (!contract || !person || contract.contractRole !== (contractDay.contract === 'P' ? 'primary' : 'second')) {
    throw new HarnessError('CONFIGURATION', `A-17 expected row does not resolve to the matching CEMO contract: ${employee.alias}/${contractDay.salary_row}/${contractDay.contract}.`)
  }
  const contractId = day.date < contract.effectiveFrom ? contract.sourceContractId : contract.id
  return [{ alias: employee.alias, personId: person.id, personName: person.name, jobNumber: person.jobNumber,
    contractId, contractKey: contract.contractKey, salaryRow: contractDay.salary_row,
    date: day.date, hours: (actual - roster).toFixed(2), sourceCell: `SALARY row ${contractDay.salary_row} ${day.date}` }]
})))
const totalHours = plan.reduce((sum, row) => sum + Number(row.hours), 0)
if (plan.length !== 53 || totalHours !== 420 || new Set(plan.map(row => `${row.personId}:${row.date}`)).size !== plan.length) {
  throw new HarnessError('CONFIGURATION', `CEMO OT-AUTH convention expected 53 unique person-days / 420h from contract excess; got ${plan.length} / ${totalHours}.`)
}
const queue = queueReadback.items.filter(item => item.kind === 'unauthorised_overtime' && item.period === '2026-07')
const byQueueKey = new Map(queue.map(item => [`${item.alias}:${item.contractId}:${item.entryDate}`, item]))
const unmatched = plan.filter(row => !byQueueKey.has(`${row.alias}:${row.contractId}:${row.date}`))
const wrongSeconds = plan.map(row => ({ row, item: byQueueKey.get(`${row.alias}:${row.contractId}:${row.date}`) }))
  .filter(({ row, item }) => !item || Number(item.evidence?.unauthorised_seconds) !== Number(row.hours) * 3600)
if (queue.length !== 53 || unmatched.length || wrongSeconds.length) {
  throw new HarnessError('CONFIGURATION', `A-17 plan must exactly match the 53 read-back July OT queue rows: ${JSON.stringify({ queueCount: queue.length, unmatched: unmatched.slice(0, 5), wrongSeconds: wrongSeconds.slice(0, 5) })}.`)
}
const attachmentPath = path.join(sourceRunDir, 'data/stage3-cemo-overtime-authorization-qa.pdf')
const fs = await import('node:fs')
if (!fs.existsSync(attachmentPath)) throw new HarnessError('CONFIGURATION', 'Generate the labelled CEMO synthetic A-17 PDF fixture before authorizing OT.')
const reasonName = 'تفويض العمل الإضافي وفق OT-AUTH — Cementra QA'
const reasonNameSql = reasonName.replaceAll("'", "''")
const existingReasonRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonNameSql}' AND retired_at IS NULL
`, { name: 'stage3-cemo-a21-existing-ot-reason', config }).result.trim()
const existingReasons = JSON.parse(existingReasonRaw) as Array<Record<string, unknown>>
if (existingReasons.length > 1) throw new HarnessError('DATABASE', `Duplicate active CEMO OT-AUTH reasons exist: ${JSON.stringify(existingReasons)}.`)

const browser = await launchBrowser(config)
let reasonReadback: Record<string, unknown>
const created: Array<Record<string, unknown>> = []
const skipped: Array<Record<string, unknown>> = []
const firstQueueReadback: Record<string, unknown>[] = []
const requesterLogin = 'U-121'
const authorizerLogin = 'U-112'
try {
  if (!existingReasons.length) {
    const adminContext = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(adminContext, 'U-152', config)
      const result = await a21.addReasonCode(adminPage, {
        domain: 'overtime_authorization', nameAr: reasonName,
        nameEn: 'Cementra Other July 2026 synthetic OT-AUTH', requiresNote: true,
      }, { config, evidence: 'shot', evidenceKey: 'stage3-a21-cemo-overtime-reason' })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-21 CEMO OT reason returned HTTP ${result.status}.`, { status: result.status })
    } finally { await closeContext(adminContext) }
  }
  const reasonRaw = readonlyQuery(`
    SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)::text
    FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonNameSql}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1
  `, { name: 'stage3-cemo-a21-ot-reason-readback', config }).result.trim()
  if (!reasonRaw) throw new HarnessError('DATABASE', 'A-21 reason creation returned no active CEMO OT-AUTH readback.')
  reasonReadback = JSON.parse(reasonRaw) as Record<string, unknown>
  if (reasonReadback.domain !== 'overtime_authorization' || reasonReadback.nameAr !== reasonName || reasonReadback.requiresNote !== true) {
    throw new HarnessError('DATABASE', `A-21 CEMO reason readback mismatch: ${JSON.stringify(reasonReadback)}.`)
  }
  const requesterRaw = readonlyQuery(`SELECT id FROM user_account WHERE login='${requesterLogin}' AND status='active' LIMIT 1`, { name: 'stage3-cemo-a17-requester', config }).result.trim()
  const requesterId = requesterRaw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
  if (!requesterId) throw new HarnessError('DATABASE', `Active CEMO A-17 requester ${requesterLogin} was not found.`)

  const authorizerContext = await createContext(browser, { config, userId: authorizerLogin })
  try {
    const page = await loginAs(authorizerContext, authorizerLogin, config)
    for (const [index, row] of plan.entries()) {
      const existingRaw = readonlyQuery(`
        SELECT json_build_object('id',oa.id,'scopeKind',oa.scope_kind,'scopeRef',oa.scope_ref,
          'date',oa.from_date::text,'toDate',oa.to_date::text,'hours',oa.hours_ceiling::text,
          'status',oa.status,'reasonCodeId',oa.reason_code_id)
        FROM overtime_authorization oa WHERE oa.scope_kind='person_day' AND oa.scope_ref='${row.personId}'
          AND oa.from_date=DATE '${row.date}' AND oa.to_date=DATE '${row.date}'
        ORDER BY oa.created_at DESC LIMIT 1
      `, { name: `stage3-cemo-a17-existing-${row.alias}-${row.date}`, config }).result.trim()
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as Record<string, unknown>
        if (Number(existing.hours) !== Number(row.hours) || existing.status !== 'authorised' || existing.reasonCodeId !== String(reasonReadback.id)) {
          throw new HarnessError('DATABASE', `Existing CEMO A-17 row conflicts with the exact OT-AUTH convention for ${row.alias} ${row.date}: ${JSON.stringify(existing)}.`)
        }
        skipped.push({ ...row, ...existing, reason: 'matching retry-safe authorization already present' })
        continue
      }
      const result = await a17.createPersonDayAuthorization(page, {
        siteName: 'سمنترا — الأقسام الأخرى', departmentName: 'الراجحي-اقسام',
        personAlias: row.personName, date: row.date, hoursCeiling: row.hours,
        reasonText: reasonName, requesterId,
        note: `CONVENTION OT-AUTH; ${row.alias} ${row.date}; ${row.hours}h; source SALARY row ${row.salaryRow}; synthetic QA fixture only.`,
        attachmentPath,
      }, index === 0
        ? { config, evidence: 'shot', evidenceKey: 'stage3-a17-cemo-first-ot-authorization' }
        : { config })
      if (result.status < 200 || result.status >= 300 || !result.id || result.scopeKind !== 'person_day'
        || Number(result.hoursCeiling) !== Number(row.hours) || result.fromDate !== row.date || result.toDate !== row.date) {
        throw new ProductError('API_NON_2XX', `A-17 CEMO OT authorization failed for ${row.alias} ${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
      }
      created.push({ ...row, ...result, requesterLogin, authorizerLogin })
      if (index === 0) {
        const checkRaw = readonlyQuery(`
          SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status,'resolutionKind',resolution_kind,
            'resolutionRef',resolution_ref,'evidence',evidence) ORDER BY id),'[]'::json)::text
          FROM review_queue_item WHERE kind='unauthorised_overtime' AND period='2026-07'
            AND person_id='${row.personId}' AND subject_ref->>'entry_date'='${row.date}'
        `, { name: 'stage3-cemo-a17-first-queue-check', config }).result.trim()
        firstQueueReadback.push(...JSON.parse(checkRaw) as Array<Record<string, unknown>>)
      }
    }
  } finally { await closeContext(authorizerContext) }
} finally { await browser.close() }

const reasonId = String(reasonReadback.id)
const authRowsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
    'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,
    'hasDocument',oa.document_key IS NOT NULL,'requester',requester.login,'authorizer',authorizer.login
  ) ORDER BY oa.from_date,oa.scope_ref),'[]'::json)::text
  FROM overtime_authorization oa
  LEFT JOIN user_account requester ON requester.id=oa.requested_by
  LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by
  WHERE oa.reason_code_id='${reasonId.replaceAll("'", "''")}' AND oa.scope_kind='person_day'
    AND oa.from_date>=DATE '2026-07-01' AND oa.from_date<=DATE '2026-07-31'
`, { name: 'stage3-cemo-a17-ot-final-readback', config }).result.trim()
const authRows = JSON.parse(authRowsRaw) as Array<Record<string, unknown> & { personId: string; date: string; hours: string }>
const expectedByScope = new Map(plan.map(row => [`${row.personId}:${row.date}`, row]))
const mismatches = authRows.filter(row => {
  const expect = expectedByScope.get(`${row.personId}:${row.date}`)
  return !expect || Number(row.hours) !== Number(expect.hours) || row.status !== 'authorised'
    || row.requester !== requesterLogin || row.authorizer !== authorizerLogin || row.hasDocument !== true
})
if (created.length + skipped.length !== 53 || authRows.length !== 53 || mismatches.length
  || authRows.reduce((sum, row) => sum + Number(row.hours), 0) !== 420) {
  throw new HarnessError('DATABASE', `CEMO A-17 final readback must be exactly 53 authorizations / 420h with U-121 request and U-112 authorizer: ${JSON.stringify({ created: created.length, skipped: skipped.length, rows: authRows.length, hours: authRows.reduce((sum, row) => sum + Number(row.hours), 0), mismatches: mismatches.slice(0, 5) })}.`)
}
const result = {
  database: config.expectedDb, period: '2026-07', convention: 'OT-AUTH exact workbook-derived contract excess; 1 person-day authorization for each positive contract-day excess.',
  actor: 'U-112 department head authorizer; U-121 site supervisor requester; both owning roles.',
  reason: reasonReadback, attachment: 'data/stage3-cemo-overtime-authorization-qa.pdf (synthetic QA fixture, not client evidence)',
  expectedCount: plan.length, expectedHours: totalHours, createdCount: created.length, skippedMatchingCount: skipped.length,
  plans: plan, created, skipped, firstQueueReadback, authorizationReadback: authRows,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/gf-integrated-overtime-authorizations.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: result.database, expectedCount: result.expectedCount, createdCount: result.createdCount, skippedMatchingCount: result.skippedMatchingCount, expectedHours: result.expectedHours, reason: result.reason })}\n`)
