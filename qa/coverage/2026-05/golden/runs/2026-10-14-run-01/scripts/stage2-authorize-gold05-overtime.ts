import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type SourceEntry = { alias: string; date: string; authorisation_hours: string; expected_classification: string; authorisation_reason: string; note?: string | null }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 A-17 authorization requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorisations: SourceEntry[]; overtime_total_hours: string
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; nameAr: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string }>
}
const queue = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-queue-read.json'), 'utf8')) as {
  database: string; items: Array<{ id: string; kind: string; period: string; alias: string | null; entryDate: string; evidence?: Record<string, unknown> }>
  otQueueVsA17Plan?: { openT7UnauthorizedOvertimeRows: number; A17PlanRows: number; A17PlanRowsNotRenderedAsUnauthorizedOvertime: number;
    mMonthlyPhDateExcessRows: number; mMonthlyPhDateExcessHours: string; kG64OverlayExcessRows: number; kG64OverlayExcessHours: string }
}
const full = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-import-full.json'), 'utf8')) as { database: string; valid: boolean }
if (full.database !== config.expectedDb || !full.valid || queue.database !== config.expectedDb) {
  throw new HarnessError('CONFIGURATION', 'OT-AUTH requires the verified full import and the single saved T-7 checkpoint.')
}
const personByAlias = new Map(world.persons.map(row => [row.alias, row]))
const contractByAlias = new Map(world.contracts.map(row => [row.alias, row]))
const plan = source.overtime_authorisations.map(row => {
  const person = personByAlias.get(row.alias)
  const contract = contractByAlias.get(row.alias)
  if (!person || !contract) {
    throw new HarnessError('CONFIGURATION', `OT-AUTH sidecar row does not resolve to a GOLD05 contract: ${row.alias}/${row.date}.`)
  }
  return { alias: row.alias, personId: person.id, personName: person.nameAr, jobNumber: person.jobNumber,
    contractId: contract.id, attendanceType: contract.attendanceType, date: row.date,
    hours: Number(row.authorisation_hours).toFixed(2), sourceHours: row.authorisation_hours, expectedClassification: row.expected_classification }
})
const totalCents = plan.reduce((sum, row) => sum + Math.round(Number(row.hours) * 100), 0)
const phDateExcess = plan.filter(row => row.expectedClassification === 'public_holiday_work')
const phDateExcessCents = phDateExcess.reduce((sum,row) => sum + Math.round(Number(row.hours) * 100),0)
if (plan.length !== 130 || totalCents !== 61317 || new Set(plan.map(row => `${row.personId}:${row.date}`)).size !== 130
  || source.overtime_total_hours !== '613.17' || phDateExcess.length !== 15 || phDateExcessCents !== 6300
  || queue.otQueueVsA17Plan?.openT7UnauthorizedOvertimeRows !== 109 || queue.otQueueVsA17Plan?.A17PlanRowsNotRenderedAsUnauthorizedOvertime !== 21) {
  throw new HarnessError('CONFIGURATION', `CONVENTION OT-AUTH requires the 130 exact sidecar rows / 613.17h including 63 PH-date excess hours: ${JSON.stringify({ rows:plan.length,hours:(totalCents/100).toFixed(2),phRows:phDateExcess.length,phHours:(phDateExcessCents/100).toFixed(2),queue:queue.otQueueVsA17Plan })}.`)
}

const reasonName = 'تفويض OT-AUTH — GOLD05 May 2026 QA'
const reasonEn = 'GOLD05 May 2026 synthetic OT authorization'
const authorizerLogin = 'U-140'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const reasonSql = reasonName.replaceAll("'", "''")
const reasonBeforeRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,'nameEn',name_en,
    'requiresNote',requires_note,'requiresApproval',requires_approval) ORDER BY created_at),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonSql}' AND retired_at IS NULL
`, { name: 'stage2-gold05-a21-existing-ot-auth-reason', config })
const reasonBefore = JSON.parse(reasonBeforeRaw.result.trim()) as Array<Record<string, any>>
if (reasonBefore.length > 1) throw new HarnessError('DATABASE', `Duplicate active GOLD05 OT-AUTH reasons: ${JSON.stringify(reasonBefore)}.`)

const attachmentPath = path.join(runDir, 'data/stage2-gold05-overtime-authorization-qa.pdf')
const browser = await launchBrowser(config)
let reasonListBefore: unknown = null
let reasonListAfter: unknown = null
let reasonCreated: Record<string, unknown> | null = null
let reason: Record<string, any>
const created: Array<Record<string, unknown>> = []
const skipped: Array<Record<string, unknown>> = []
try {
  if (!reasonBefore.length) {
    const adminContext = await createContext(browser, { config, userId: 'U-152' })
    try {
      const page = await loginAs(adminContext, 'U-152', config)
      reasonListBefore = await a21.listReasonCodes(page, { domain: 'overtime_authorization' }, { config, evidence: 'shot', evidenceKey: 'stage2-a21-gold05-ot-reason-list-empty' })
      const result = await a21.addReasonCode(page, { domain: 'overtime_authorization', nameAr: reasonName, nameEn: reasonEn, requiresNote: true },
        { config, evidence: 'shot', evidenceKey: 'stage2-a21-gold05-ot-auth-reason-created' })
      const body = result.json as any
      const row = body?.reason_code ?? body?.reasonCode ?? body?.item ?? body
      reasonCreated = { status: result.status, id: row?.id ?? null, nameAr: row?.name_ar ?? row?.nameAr ?? reasonName,
        domain: row?.domain ?? 'overtime_authorization' }
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-21 GOLD05 OT reason creation returned HTTP ${result.status}.`, { status: result.status })
    } finally { await closeContext(adminContext) }
  }
  const reasonAfterRaw = readonlyQuery(`
    SELECT json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'nameEn',rc.name_en,'requiresNote',rc.requires_note,
      'requiresApproval',rc.requires_approval,'createdByRaw',rc.created_by,'createdByLogin',creator.login)::text
    FROM reason_code rc LEFT JOIN user_account creator ON creator.id=rc.created_by
    WHERE rc.domain='overtime_authorization' AND rc.name_ar='${reasonSql}' AND rc.retired_at IS NULL ORDER BY rc.created_at DESC LIMIT 1
  `, { name: 'stage2-gold05-a21-ot-auth-reason-readback', config })
  if (!reasonAfterRaw.result.trim()) throw new HarnessError('DATABASE', 'A-21 GOLD05 OT-AUTH reason has no active readback.')
  reason = JSON.parse(reasonAfterRaw.result.trim()) as Record<string, any>
  if (reason.domain !== 'overtime_authorization' || reason.nameAr !== reasonName || reason.nameEn !== reasonEn || reason.requiresNote !== true) {
    throw new HarnessError('DATABASE', `GOLD05 OT-AUTH reason readback differs: ${JSON.stringify(reason)}.`)
  }
  const reasonListContext = await createContext(browser, { config, userId: 'U-152' })
  try {
    const page = await loginAs(reasonListContext, 'U-152', config)
    reasonListAfter = await a21.listReasonCodes(page, { domain: 'overtime_authorization' }, { config })
  } finally { await closeContext(reasonListContext) }

const requesterLogin = 'QA-GOLD05-SUPERVISOR'
  const requesterRaw = readonlyQuery(`SELECT id FROM user_account WHERE login=${q(requesterLogin)} AND status='active' LIMIT 1`,
    { name: 'stage2-gold05-a17-requester', config }).result.trim()
  const requesterId = requesterRaw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
  if (!requesterId) throw new HarnessError('DATABASE', `Scoped OT requester ${requesterLogin} is not active.`)
  const authorizerContext = await createContext(browser, { config, userId: authorizerLogin })
  try {
    const page = await loginAs(authorizerContext, authorizerLogin, config)
    for (const [index, row] of plan.entries()) {
      const priorRaw = readonlyQuery(`
        SELECT json_build_object('id',oa.id,'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id)
        FROM overtime_authorization oa WHERE oa.scope_kind='person_day' AND oa.scope_ref=${q(row.personId)}
          AND oa.from_date=DATE ${q(row.date)} AND oa.to_date=DATE ${q(row.date)}
        ORDER BY oa.created_at DESC LIMIT 1
      `, { name: `stage2-gold05-a17-existing-${row.alias}-${row.date}`, config }).result.trim()
      if (priorRaw) {
        const prior = JSON.parse(priorRaw) as Record<string, any>
        if (Number(prior.hours) !== Number(row.hours) || prior.status !== 'authorised' || prior.reasonCodeId !== reason.id) {
          throw new HarnessError('DATABASE', `Existing A-17 row conflicts with OT-AUTH for ${row.alias}/${row.date}: ${JSON.stringify(prior)}.`)
        }
        skipped.push({ ...row, ...prior, reason: 'matching retry-safe authorization already present' })
        continue
      }
      const result = await a17.createPersonDayAuthorization(page, {
        siteName: world.scope.site.nameAr, departmentName: world.scope.department.nameAr, personAlias: row.personName,
        date: row.date, hoursCeiling: row.hours, reasonText: reasonName, requesterId,
        note: `CONVENTION OT-AUTH; ${row.alias} ${row.date}; ${row.hours}h exact sidecar excess; synthetic QA fixture only.`,
        attachmentPath,
      }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'stage2-a17-gold05-first-ot-authorization' } : { config })
      if (result.status < 200 || result.status >= 300 || !result.id || result.scopeKind !== 'person_day'
        || Number(result.hoursCeiling) !== Number(row.hours) || result.fromDate !== row.date || result.toDate !== row.date) {
        throw new ProductError('API_NON_2XX', `A-17 exact OT-AUTH failed for ${row.alias}/${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
      }
      created.push({ ...row, ...result, requesterLogin, authorizerLogin })
    }
  } finally { await closeContext(authorizerContext) }
} finally { await browser.close() }

const reasonId = String(reason.id).replaceAll("'", "''")
const rowsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
    'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
    'requester',requester.login,'authorizer',authorizer.login,'requesterId',oa.requested_by,'authorizerId',oa.authorised_by,
    'createdAt',oa.created_at) ORDER BY oa.from_date,oa.scope_ref),'[]'::json)::text
  FROM overtime_authorization oa LEFT JOIN user_account requester ON requester.id=oa.requested_by
    LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by
  WHERE oa.reason_code_id=${q(reasonId)} AND oa.scope_kind='person_day'
    AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01'
`, { name: 'stage2-gold05-a17-final-ot-auth-readback', config })
const authorizations = JSON.parse(rowsRaw.result.trim()) as Array<Record<string, any>>
const aliasByPersonId = new Map(world.persons.map(person => [person.id, person.alias]))
const enriched = authorizations.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? null }))
const totalAuthorizedCents = enriched.reduce((sum, row) => sum + Math.round(Number(row.hours) * 100), 0)
const expectedByKey = new Map(plan.map(row => [`${row.personId}:${row.date}`, Math.round(Number(row.hours) * 100)]))
const mismatch = enriched.filter(row => expectedByKey.get(`${row.personId}:${row.date}`) !== Math.round(Number(row.hours) * 100))
const valid = created.length + skipped.length === 130 && enriched.length === 130 && totalAuthorizedCents === 61317 && mismatch.length === 0
  && enriched.every(row => row.status === 'authorised' && row.requester === 'QA-GOLD05-SUPERVISOR' && row.authorizer === authorizerLogin && row.hasDocument)
const report = { database: config.expectedDb, period: '2026-05', convention: 'OT-AUTH: exactly one A-17 person-day authorization for each of 130 sidecar rows, exact 613.17 hours total; includes 63.00 h PH-date excess classified as PH, not separate OT.',
  actor: 'QA-GOLD05-SUPERVISOR requester; U-140 entity-scoped project_manager authorizer; both scoped owning roles.',
  existingGap: 'G-75: department-head requester scope can block A-17; use U-140 project manager with legal-entity/site/department scope.',
  reasonSource: { actor: 'U-152 / A-21 reason-code administrator', before: reasonBefore, beforeUiList: reasonListBefore,
    created: reasonCreated, afterUiList: reasonListAfter, readback: reason, sqlEvidence: [reasonBeforeRaw.path] },
  attachment: 'data/stage2-gold05-overtime-authorization-qa.pdf', expectedCount: 130, expectedHours: '613.17',
  phDateExcess: { rows: phDateExcess.length, hours: (phDateExcessCents / 100).toFixed(2), classification: 'public_holiday_work; authorization is recorded, but the hours remain PH and are not also paid as OT' },
  createdDuringThisExecution: created.length, matchingExistingDuringRetry: skipped.length, verifiedDatabaseAuthorizationCount: enriched.length,
  plan, created, skipped, authorizations: enriched,
  actualQueueRows: queue.items.filter(item => item.kind === 'unauthorised_overtime').map(item => ({ id: item.id, alias: item.alias, date: item.entryDate,
    hours: Number(item.evidence?.unauthorised_seconds ?? 0) / 3600 })),
  totalAuthorized: (totalAuthorizedCents / 100).toFixed(2), valid, sqlEvidence: [rowsRaw.path] }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-overtime-authorizations.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: 130, createdCount: created.length, matchingExistingCount: skipped.length,
  expectedHours: '613.17', authorizationCount: enriched.length, phDateExcess: report.phDateExcess, totalAuthorized: report.totalAuthorized, valid })}\n`)
if (!valid) throw new HarnessError('DATABASE', `A-17 authorization readback does not equal 130 rows / 613.17h: ${JSON.stringify({ count: enriched.length, total: report.totalAuthorized, mismatch })}.`)
