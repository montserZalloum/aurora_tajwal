import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 segmented A-17 authorization requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const ot = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorizations: Array<{ alias: string; entry_date?: string; date?: string; hours: string }>
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  stage1aSetupReadback: {
    organization: { legalEntity: { id: string }; site: { id: string; name: string }; department: { id: string; name: string } }
    accounts: Array<{ id: string; login: string; roles: Array<{ code: string }>; scopes: Array<{ kind: string; ref: string }> }>
  }
}
const sheets = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-shut0405-daily-sheet-readiness.json'), 'utf8')) as {
  database: string; unsignedDates: string[]; blockersByDate: Array<{ date: string; blockers: Array<{ alias: string; date: string; kind: string }> }>
}
const organization = world.stage1aSetupReadback.organization
const pm = world.stage1aSetupReadback.accounts.find(account => account.login === 'QA-SHUT0405-PM')
const requester = world.stage1aSetupReadback.accounts.find(account => account.login === 'QA-SHUT0405-SUPERVISOR')
const expectedHours = ot.overtime_authorizations.reduce((sum, row) => sum + Number(row.hours), 0)
const entryDate = (row: typeof ot.overtime_authorizations[number]) => row.entry_date ?? row.date ?? ''
const days = [...new Set(ot.overtime_authorizations.map(entryDate))].sort()
const expectedPairKeys = new Set(ot.overtime_authorizations.map(row => `${row.alias}/${entryDate(row)}`))
const blockerPairKeys = new Set(sheets.blockersByDate.flatMap(row => row.blockers.filter(blocker => blocker.kind === 'unauthorised_overtime')
  .map(blocker => `${blocker.alias}/${blocker.date}`)))
if (ot.overtime_authorizations.length !== 31 || expectedHours !== 136.5 || days.length !== 12
  || sheets.database !== config.expectedDb || sheets.unsignedDates.length !== 12
  || [...expectedPairKeys].some(key => !blockerPairKeys.has(key)) || [...blockerPairKeys].some(key => !expectedPairKeys.has(key))
  || !pm?.roles.some(role => role.code === 'project_manager')
  || !pm.scopes.some(scope => scope.kind === 'legal_entity' && scope.ref === organization.legalEntity.id)
  || requester?.status !== 'active') {
  throw new HarnessError('CONFIGURATION', 'A-17 segmentation is allowed only when exactly the 31 REF person-dates block the 12 unsigned sheets and scoped owners are valid.')
}
const toDateObject = (date: string) => new Date(`${date}T00:00:00Z`)
const addDay = (date: string) => { const next = toDateObject(date); next.setUTCDate(next.getUTCDate() + 1); return next.toISOString().slice(0, 10) }
const groups: Array<{ fromDate: string; toDate: string; items: typeof ot.overtime_authorizations }> = []
for (const date of days) {
  const current = groups.at(-1)
  if (current && addDay(current.toDate) === date) {
    current.toDate = date
    current.items.push(...ot.overtime_authorizations.filter(row => entryDate(row) === date))
  } else {
    groups.push({ fromDate: date, toDate: date, items: ot.overtime_authorizations.filter(row => entryDate(row) === date) })
  }
}
if (groups.length !== 4 || groups.reduce((sum, group) => sum + group.items.length, 0) !== 31
  || groups.some(group => !group.items.length)) {
  throw new HarnessError('CONFIGURATION', `Expected four contiguous open-date ranges covering the same 31 items; found ${groups.length}.`)
}
const ranges = groups.map(group => ({ fromDate: group.fromDate, toDate: group.toDate,
  items: group.items.length, hours: group.items.reduce((sum, row) => sum + Number(row.hours), 0) }))
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const datesSql = days.map(date => `DATE ${q(date)}`).join(',')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'finalClientDates',coalesce((SELECT json_agg(DISTINCT ds.sheet_date::text ORDER BY ds.sheet_date::text)
      FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id AND ai.legal_entity_id=ds.legal_entity_id AND ai.state='completed'
      JOIN approval_chain ac ON ac.id=ai.chain_id AND ac.legal_entity_id=ai.legal_entity_id
      WHERE ds.legal_entity_id=${q(organization.legalEntity.id)} AND ds.department_id=${q(organization.department.id)}
        AND ds.sheet_date=ANY(ARRAY[${datesSql}]::date[])
        AND EXISTS (SELECT 1 FROM approval_station s WHERE s.chain_id=ac.id AND s.station_kind='client_rep'
          AND s.sequence=(SELECT max(last_s.sequence) FROM approval_station last_s WHERE last_s.chain_id=ac.id))
        AND NOT EXISTS (SELECT 1 FROM approval_instance newer WHERE newer.daily_sheet_id=ds.id AND newer.legal_entity_id=ds.legal_entity_id
          AND newer.cycle>ai.cycle AND newer.state<>'superseded')),'[]'::json),
    'existingOverlaps',coalesce((SELECT json_agg(json_build_object('id',oa.id,'fromDate',oa.from_date::text,'toDate',oa.to_date::text,'status',oa.status))
      FROM overtime_authorization oa WHERE oa.legal_entity_id=${q(organization.legalEntity.id)} AND oa.scope_kind='department_period'
        AND oa.scope_ref=${q(organization.department.id)} AND oa.status='authorised'
        AND ${groups.map(group => `daterange(oa.from_date,oa.to_date,'[]') && daterange(DATE ${q(group.fromDate)},DATE ${q(group.toDate)},'[]')`).join(' OR ')}),'[]'::json))::text
`, { name: 'stage3-shut0405-a17-disjoint-period-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; finalClientDates: string[]; existingOverlaps: unknown[] }
if (before.database !== config.expectedDb || before.finalClientDates.length || before.existingOverlaps.length) {
  throw new HarnessError('DATABASE', `A-17 exact open-date ranges are not safe to create: ${JSON.stringify(before)}.`)
}

const reasonName = 'ساعات شت داون فوق 12'
const attachmentPath = path.join(runDir, 'data/stage2-shut0405-overtime-authorization-qa.pdf')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PM' })
const attempts: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-PM', config)
  for (const [index, group] of groups.entries()) {
    const hoursCeiling = group.items.reduce((sum, row) => sum + Number(row.hours), 0).toFixed(2)
    try {
      const response = await a17.createDepartmentPeriodAuthorization(page, {
        siteName: organization.site.name, departmentName: organization.department.name,
        fromDate: group.fromDate, toDate: group.toDate, hoursCeiling, reasonText: reasonName,
        requesterId: requester!.id,
        note: `CONVENTION OT-AUTH; segment ${index + 1}/${groups.length} covers ${group.items.length} REF person-dates (${hoursCeiling} h) only on unsigned dates; department-period total remains 136.5 h.`,
        attachmentPath,
      }, { config, evidence: 'shot', evidenceKey: `stage3-a17-shut0405-open-range-${index + 1}` })
      attempts.push({ ...ranges[index], hoursCeiling, response })
    } catch (error) {
      if (!(error instanceof ProductError)) throw error
      attempts.push({ ...ranges[index], hoursCeiling, refusal: error.message, status: error.status, payload: error.payload })
      await page.reload()
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'authorizations',coalesce((SELECT json_agg(json_build_object('id',oa.id,'scopeKind',oa.scope_kind,'scopeRef',oa.scope_ref,'departmentId',oa.department_id,
      'fromDate',oa.from_date::text,'toDate',oa.to_date::text,'hoursCeiling',oa.hours_ceiling::text,'consumedSeconds',oa.consumed_seconds,
      'status',oa.status,'reasonId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,'requester',requester.login,'authorizer',authorizer.login)
      ORDER BY oa.from_date) FROM overtime_authorization oa LEFT JOIN user_account requester ON requester.id=oa.requested_by
      LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by WHERE oa.scope_kind='department_period' AND oa.scope_ref=${q(organization.department.id)}
      AND (${groups.map(group => `(oa.from_date=DATE ${q(group.fromDate)} AND oa.to_date=DATE ${q(group.toDate)})`).join(' OR ')})),'[]'::json),
    'classification',coalesce((SELECT json_agg(json_build_object('alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'date',dc.entry_date::text,
      'actualSeconds',dc.actual_seconds,'overtimeSeconds',dc.overtime_seconds,'authorisedOvertimeSeconds',dc.authorised_overtime_seconds,
      'unauthorisedOvertimeSeconds',dc.unauthorised_overtime_seconds) ORDER BY dc.entry_date,p.master_job_number)
      FROM day_classification dc JOIN person p ON p.id=dc.person_id WHERE dc.legal_entity_id=${q(organization.legalEntity.id)}
        AND dc.entry_date=ANY(ARRAY[${datesSql}]::date[]) AND dc.overtime_seconds>0 AND p.name_ar ~ 'S[0-9]{3}$'),'[]'::json))::text
`, { name: 'stage3-shut0405-a17-disjoint-period-readback', config })
const readback = JSON.parse(readbackRaw.result.trim()) as { database: string; authorizations: Array<Record<string, any>>; classification: Array<Record<string, any>> }
const classifiedExpected = new Set(ot.overtime_authorizations.map(row => `${row.alias}/${entryDate(row)}`))
const classifiedActual = readback.classification.filter(row => Number(row.authorisedOvertimeSeconds) > 0).map(row => `${row.alias}/${row.date}`)
const validAuths = attempts.length === 4 && attempts.every(row => row.response && (row.response as Record<string, unknown>).status === 201)
  && readback.authorizations.length === 4 && readback.authorizations.every(row => row.status === 'authorised'
    && row.scopeKind === 'department_period' && row.scopeRef === organization.department.id && row.departmentId === organization.department.id
    && row.requester === 'QA-SHUT0405-SUPERVISOR' && row.authorizer === 'QA-SHUT0405-PM' && row.hasDocument === true)
  && ranges.every(range => readback.authorizations.some(row => row.fromDate === range.fromDate && row.toDate === range.toDate
    && Number(row.hoursCeiling) === Number(range.hours)))
  && readback.classification.length === 31 && classifiedActual.length === 31
  && [...classifiedExpected].every(key => classifiedActual.includes(key))
const report = { database: config.expectedDb, convention: 'CONVENTION OT-AUTH', actor: 'QA-SHUT0405-PM', requester: 'QA-SHUT0405-SUPERVISOR',
  originalFullWindowAttempt: '2026-04-13..2026-05-17 refused 409 daily_sheet_immutable because that scope intersects earlier client-final attendance.',
  segmentationRuling: 'Four disjoint department_period ranges cover only the 12 unsigned attendance dates; their combined scope covers the exact same 31 REF person-dates and 136.5 h, with no client-final dates and no overlapping active grants.',
  reason: reasonName, ranges, totalItems: ot.overtime_authorizations.length, totalHours: '136.5', attempts, readback,
  classifiedExpectedCount: classifiedExpected.size, classifiedAuthorizedCount: classifiedActual.length, valid: validAuths,
  sqlEvidence: [beforeRaw.path, readbackRaw.path] }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-a17-disjoint-period-authorizations.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, ranges, attempts: attempts.length, authorized: readback.authorizations.length,
  items: report.totalItems, hours: report.totalHours, classifiedAuthorized: classifiedActual.length, valid: validAuths }) + '\n')
if (before.database !== config.expectedDb || !validAuths) throw new HarnessError('DATABASE', 'SHUT0405 segmented A-17 authorization did not verify the exact required items.')
