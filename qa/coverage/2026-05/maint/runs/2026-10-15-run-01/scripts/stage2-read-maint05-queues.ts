import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type SourceEntry = { alias: string; date: string; hours: string; expected_classification?: string; source?: string; pay_classification?: string; overlaps_ph_work_acceptance?: boolean }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 T-7 queue read requires the guarded working DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string; nameAr: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string; effectiveTo: string | null }>
}
const full = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-import-full.json'), 'utf8')) as { database: string; valid: boolean }
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorizations: SourceEntry[]; overtime_authorization_totals: { items: number; hours: string }
  rest_day_work_acceptances: SourceEntry[]; rest_day_work_acceptance_totals: { items: number; hours: string }
  public_holiday_work_acceptances: SourceEntry[]; public_holiday_work_acceptance_totals: { items: number; hours: string }
  roster_shortfalls_by_person: Array<{ alias: string; scheduled_non_ph_days: number; shortfall_days: number; raw_shortfall_hours: string; uncovered_absence_hours_after_synthetic_leave: string }>
  leave_sick_person_dates_to_enter: Array<{ alias: string; type: string; date: string; hours: string }>
}
if (full.database !== config.expectedDb || !full.valid) throw new HarnessError('CONFIGURATION', 'Queue checkpoint requires the verified full T-5 import.')
if (source.overtime_authorizations.length !== 494 || source.overtime_authorization_totals.items !== 494 || source.overtime_authorization_totals.hours !== '1444'
  || source.rest_day_work_acceptances.length !== 24 || source.rest_day_work_acceptance_totals.items !== 24 || source.rest_day_work_acceptance_totals.hours !== '242'
  || source.public_holiday_work_acceptances.length !== 133 || source.public_holiday_work_acceptance_totals.items !== 133 || source.public_holiday_work_acceptance_totals.hours !== '1215.5') {
  throw new HarnessError('CONFIGURATION', 'MAINT05 T-7 queue inputs differ from the accepted REF sidecar totals.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-SUPERVISOR' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'QA-MAINT05-SUPERVISOR', config)
  overview = await t7.readQueueOverview(page, { siteName: world.scope.site.nameAr }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t7-maint05-queue-overview',
  })
  const visibleKinds = new Set(overview.uiKinds.map(row => row.kind))
  const openKinds = overview.kinds.filter(row => Number(row.open_count ?? 0) > 0).map(row => row.kind)
  for (const kind of openKinds) {
    if (!visibleKinds.has(kind)) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 reports open ${kind}, but the queue UI has no visible kind filter.`)
    lists[kind] = await t7.listQueueByKind(page, { kind, siteName: world.scope.site.nameAr }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const siteId = world.scope.site.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'items',COALESCE((SELECT json_agg(json_build_object(
      'id',qi.id,'kind',qi.kind,'severity',qi.severity,'status',qi.status,'period',qi.period,'subjectRef',qi.subject_ref,
      'evidence',qi.evidence,'candidates',qi.candidates,'personId',qi.person_id,'personName',p.name_ar,
      'jobNumber',p.master_job_number,'siteId',qi.site_id,'departmentId',qi.department_id,
      'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,'resolutionRef',qi.resolution_ref,'createdAt',qi.created_at
    ) ORDER BY qi.period,qi.kind,qi.subject_ref->>'entry_date',qi.id) FROM review_queue_item qi LEFT JOIN person p ON p.id=qi.person_id
      WHERE qi.site_id='${siteId}' AND qi.status='open'),'[]'::json),
    'leaveRequests',COALESCE((SELECT json_agg(json_build_object('personId',lr.person_id,'leaveType',lt.name_ar,
      'fromDate',lr.from_date::text,'toDate',lr.to_date::text,'days',lr.days::text,'status',lr.status,
      'countsTowardRest',lr.counts_toward_rest_week,'approvedBy',ua.login) ORDER BY p.master_job_number,lr.from_date)
      FROM leave_request lr JOIN person p ON p.id=lr.person_id JOIN leave_type lt ON lt.id=lr.leave_type_id
        LEFT JOIN user_account ua ON ua.id=lr.approved_by
      WHERE p.id IN (${world.persons.map(person => q(person.id)).join(',')})
        AND lr.from_date>=DATE '2026-05-01' AND lr.from_date<DATE '2026-06-01'),'[]'::json)
  )::text
`, { name: 'stage2-maint05-t7-queue-and-leave-coverage-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; items: Array<Record<string, any>>; leaveRequests: Array<Record<string, any>> }
if (readback.database !== config.expectedDb) throw new HarnessError('DATABASE', `Queue readback connected to ${readback.database}.`)
const personById = new Map(world.persons.map(row => [row.id, row]))
const contractById = new Map(world.contracts.map(row => [row.id, row]))
const planKey = (alias: string, date: string) => `${alias}:${date}`
const otPlan = new Map(source.overtime_authorizations.map(row => [planKey(row.alias, row.date), row]))
const restPlan = new Map(source.rest_day_work_acceptances.map(row => [planKey(row.alias, row.date), row]))
const phPlan = new Map(source.public_holiday_work_acceptances.map(row => [planKey(row.alias, row.date), row]))
const shortfallByAlias = new Map(source.roster_shortfalls_by_person.map(row => [row.alias, row]))
const sickApproval = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-sick-approvals.json'), 'utf8')) as {
  before: Array<{ alias: string; from: string; to: string; status: string }>; approvedCount: number; pendingCount: number; totalCount: number
}
const expectedSick = sickApproval.before.map(row => ({ alias: row.alias, from: row.from, to: row.to }))
const actualSick = readback.leaveRequests.filter(row => row.leaveType === 'إجازة مرضية').map(row => {
  const alias = personById.get(String(row.personId))?.alias ?? null
  return { alias, from: row.fromDate, to: row.toDate, status: row.status, approvedBy: row.approvedBy }
})
const expectedSickKeys = new Set(expectedSick.map(row => `${row.alias}:${row.from}:${row.to}`))
const actualSickKeys = new Set(actualSick.map(row => `${row.alias}:${row.from}:${row.to}`))
const sickRequestMismatches = [...expectedSickKeys].filter(key => !actualSickKeys.has(key)).concat([...actualSickKeys].filter(key => !expectedSickKeys.has(key)))
const sickUnapproved = actualSick.filter(row => row.status !== 'approved' || row.approvedBy !== 'QA-MAINT05-HR')
const phDates = new Set(['2026-05-25','2026-05-26','2026-05-27','2026-05-28','2026-05-29','2026-05-30'])
const items = readback.items.map(item => {
  const personId = String(item.personId ?? item.subjectRef?.person_id ?? '')
  const person = personById.get(personId)
  const evidence = item.evidence && typeof item.evidence === 'object' ? item.evidence as Record<string, unknown> : {}
  const contractId = String(item.subjectRef?.employment_contract_id ?? item.subjectRef?.contract_id
    ?? evidence.employment_contract_id ?? evidence.contract_id ?? '')
  const contract = contractById.get(contractId)
  const date = String(item.subjectRef?.entry_date ?? item.subjectRef?.date ?? evidence.entry_date ?? evidence.date ?? item.period ?? '')
  const alias = person?.alias ?? null
  const key = alias ? planKey(alias, date) : ''
  const ruleText = String(evidence.rule_text ?? evidence.rule ?? evidence.reason ?? evidence.message ?? evidence.detail ?? item.resolutionNote ?? '') || null
  let classification = 'source_inconsistency'
  let reason = 'No exact REF person-date or expected-noise match; retained open with the item rule text.'
  let existingGap: string | null = null
  let route: string | null = null
  if (item.kind === 'unauthorised_overtime' && otPlan.has(key)) {
    classification = 'our_input'; reason = 'Exact REF person-date overtime excess; authorize through A-17 under CONVENTION OT-AUTH.'; route = 'A-17'
  } else if (item.kind === 'rest_day_work' && restPlan.has(key)) {
    classification = 'our_input'; reason = 'Exact REF off-pattern work acceptance; accept through T-2.'; route = 'T-2'
  } else if (['public_holiday_work','holiday_work'].includes(String(item.kind)) && phPlan.has(key) && phDates.has(date)) {
    classification = 'our_input'; reason = 'Exact REF work on a May 25–30 scheduled PH date; accept through T-2.'; route = 'T-2'
  } else if (item.kind === 'roster_mismatch' && alias && date > '2026-05' && contract?.effectiveTo === null) {
    classification = 'our_input'; reason = 'Expected post-May mismatch from an open-ended contract; lesson 24; retain without acknowledgement.'; existingGap = 'lesson 24'
  } else if (item.kind === 'roster_mismatch' && alias && date === '2026-05') {
    const shortfall = shortfallByAlias.get(alias)
    classification = 'our_input'
    reason = shortfall
      ? `May aggregate mismatch includes REF roster/attendance/leave inputs: ${shortfall.shortfall_days} shortfall days, ${shortfall.raw_shortfall_hours} raw shortfall hours, ${shortfall.uncovered_absence_hours_after_synthetic_leave} uncovered hours after synthetic sick leave; retain open.`
      : 'May aggregate roster summary; compare attendance against the REF pattern/PH/approved leave inputs and retain open.'
  } else if (['over_16h_person_day','over_20h_span','over_24h_person_day'].includes(String(item.kind))) {
    classification = 'our_input'; reason = item.kind === 'over_20h_span'
      ? 'REF synthetic source contains a 24-hour continuous span for this alias/date; preserve the T-5 span and its BR-5 entry date.'
      : 'Synthetic person-day aggregate hours trigger the displayed limit; preserve item and rule text.'
  } else if (['segment_conflict','cross_contract_overlap','attribution_ambiguous'].includes(String(item.kind))) {
    classification = 'product'; reason = `Import attribution queue row; inspect its rule text through the named T-7 detail path before any decision: ${ruleText ?? 'no rule text returned'}`; route = 'T-7 item detail / lesson 8'
  } else if (item.kind === 'unauthorised_overtime' || item.kind === 'rest_day_work' || ['public_holiday_work','holiday_work'].includes(String(item.kind))) {
    classification = 'source_inconsistency'; reason = 'Queue item has no exact sidecar match for its alias/date/class; retain open and preserve rule text.'
  }
  return { ...item, alias, contractId: contractId || null, contractAttendanceType: contract?.attendanceType ?? null,
    entryDate: date, ruleText, classification, classificationReason: reason, existingGap, route }
})
const expectedSickCoveredKeys = new Set(expectedSick.map(row => `${row.alias}:${row.from}`))
const sickQueueItems = items.filter(item => item.alias && expectedSickCoveredKeys.has(`${item.alias}:${item.entryDate}`))
const uncoveredShortfallHours = source.roster_shortfalls_by_person.reduce((sum,row) => sum + Number(row.uncovered_absence_hours_after_synthetic_leave),0)
const byKind = Object.fromEntries([...new Set(items.map(item => String(item.kind)))].sort().map(kind => [kind,items.filter(item => item.kind === kind)]))
const queueCounts = Object.fromEntries(Object.entries(byKind).map(([kind,rows]) => [kind,rows.length]))
const uiByKind = Object.fromEntries(Object.entries(lists).map(([kind,value]) => [kind,{ count:value.rows.length, rows:value.rows }]))
const uiItemCount = Object.values(lists).reduce((sum,value) => sum + value.rows.length,0)
const leaveMismatches = sickRequestMismatches
const leaveQueueItems = sickQueueItems.filter(item => /absence|shortfall/i.test(String(item.kind)) || /absen|غياب/i.test(String(item.ruleText ?? '')))
const mayRosterSummaries = items.filter(item => item.kind === 'roster_mismatch' && item.entryDate === '2026-05')
const unresolvedItemClasses = items.filter(item => ['source_inconsistency','product'].includes(String(item.classification)))
const queuedOtKeys = new Set(items.filter(item => item.kind === 'unauthorised_overtime').map(item => planKey(String(item.alias), String(item.entryDate)))
const unrenderedOtPlans = source.overtime_authorizations.filter(row => !queuedOtKeys.has(planKey(row.alias, row.date)))
const queueOtHours = items.filter(item => item.kind === 'unauthorised_overtime')
  .reduce((sum,item) => sum + Number(item.evidence?.unauthorised_seconds ?? 0) / 3600,0)
const phClassifiedUnrenderedOt = unrenderedOtPlans.filter(row => row.pay_classification === 'public_holiday_work' && row.overlaps_ph_work_acceptance === true)
const report = {
  database: config.expectedDb, actor: 'QA-MAINT05-SUPERVISOR / scoped site supervisor', site: world.scope.site.nameAr,
  readAt: new Date().toISOString(), queueReadCheckpoint: 'one T-7 overview, one list per open kind, one SQL readback; no queue item acknowledged',
  overview: { totals: overview.totals, totalRowCount: overview.total_row_count, kinds: overview.kinds, uiKinds: overview.uiKinds },
  uiListsByKind: uiByKind, uiItemCount, databaseItemCount: items.length, uiMatchesDatabaseCount: uiItemCount === items.length,
  queueCounts, items,
  leaveCoverage: { expectedSickRequestCount: expectedSick.length, approvedSickRequestCount: actualSick.filter(row => row.status === 'approved').length,
    approvedByOwningHrCount: actualSick.filter(row => row.status === 'approved' && row.approvedBy === 'QA-MAINT05-HR').length,
    leaveRequests: actualSick, exactDateSetMatches: sickRequestMismatches.length === 0, unapproved: sickUnapproved,
    queueItemsOnSickDates: sickQueueItems, absenceLikeQueueItemsOnSickDates: leaveQueueItems, mismatches: sickRequestMismatches },
  expectedQueueNoise: { sourceShortfallPersonCount: source.roster_shortfalls_by_person.length,
    uncoveredShortfallHoursAfterSyntheticSick: uncoveredShortfallHours, byAlias: source.roster_shortfalls_by_person,
    mayAggregateSummaryRows: mayRosterSummaries.map(row => ({ alias:row.alias, entryDate:row.entryDate, evidence:row.evidence, classification:row.classification, ruleText:row.ruleText })),
    futureOpenEndedRosterRows: items.filter(item => item.kind === 'roster_mismatch' && item.entryDate > '2026-05').length },
  expectedActionInputs: { overtimeAuthorizations: { count: source.overtime_authorizations.length, hours: source.overtime_authorization_totals.hours },
    overtimeQueueRelation: { visibleUnauthorizedOvertimeRows: queuedOtKeys.size, visibleUnauthorizedOvertimeHours: queueOtHours,
      sidecarRowsNotEmittedAsOT: unrenderedOtPlans.length, sidecarHoursNotEmittedAsOT: unrenderedOtPlans.reduce((sum,row) => sum + Number(row.hours),0),
      allNotEmittedRowsArePHClassified: phClassifiedUnrenderedOt.length === unrenderedOtPlans.length,
      phRows: phClassifiedUnrenderedOt.length, phHours: phClassifiedUnrenderedOt.reduce((sum,row) => sum + Number(row.hours),0) },
    restDayWorkAcceptances: { count: source.rest_day_work_acceptances.length, hours: source.rest_day_work_acceptance_totals.hours },
    publicHolidayWorkAcceptances: { count: source.public_holiday_work_acceptances.length, hours: source.public_holiday_work_acceptance_totals.hours } },
  unresolvedItemClasses, actionsTaken: 'No item was acknowledged; exact OT proceeds through A-17, exact rest/PH work proceeds through T-2, all other rows remain open.',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-maint05-queue-read.json'), `${JSON.stringify(report,null,2)}\n`, { mode: 0o600 })
const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"','""')}"`
const csv = ['id,alias,date,kind,status,classification,classification_reason,existing_gap,route,rule_text', ...items.map(row => [row.id,row.alias,row.entryDate,row.kind,row.status,row.classification,row.classificationReason,row.existingGap,row.route,row.ruleText].map(csvCell).join(','))].join('\n') + '\n'
writeFileSync(path.join(runDir, 'data/stage2-maint05-queue-classifications.csv'), csv, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiItemCount, databaseItemCount: items.length, queueCounts,
  approvedSickRequests: actualSick.filter(row => row.status === 'approved').length, sickMismatches: leaveMismatches, absenceLikeQueueItemsOnSickDates: leaveQueueItems.length,
  sourceInconsistencies: items.filter(item => item.classification === 'source_inconsistency').length,
  productQueueItems: items.filter(item => item.classification === 'product').length, sqlEvidence: raw.path })}\n`)
if (leaveMismatches.length || sickUnapproved.length || leaveQueueItems.length) {
  throw new HarnessError('DATABASE', `MAINT05 leave coverage or expected shortfall summary needs review: ${JSON.stringify({ leaveMismatches, sickUnapproved, leaveQueueItems })}.`)
}
