import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type SourceEntry = { alias: string; date: string; hours?: string; authorisation_hours?: string; uncovered_absence_hours?: string; leave_covered?: boolean }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 T-7 queue read requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string; nameAr: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string; effectiveTo: string | null }>
}
const full = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-import-full.json'), 'utf8')) as { database: string; valid: boolean }
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorisations: SourceEntry[]; overtime_total_hours: string
  rest_day_work_acceptances: SourceEntry[]; rest_day_work_total_hours: string
  public_holiday_work_acceptances: SourceEntry[]; public_holiday_work_total_hours: string
  g64_k_ph_overlay_hours_total: string
  g64_k_ph_calendar_overlay_dates: Array<{ alias: string; date: string; hours: string; cash_basis: string }>
  rostered_shortfalls_by_alias: Record<string, { raw_days: number; uncovered_days: number; raw_hours: string; uncovered_hours: string }>
  rostered_shortfall_dates: Array<SourceEntry & { leave_hours: string; leave_covered: boolean; uncovered_absence_hours: string }>
  leave_sick_person_dates_to_enter: Array<{ alias: string; leave_type: string; date: string; hours: string }>
}
if (full.database !== config.expectedDb || !full.valid) throw new HarnessError('CONFIGURATION', 'Queue checkpoint requires the verified full T-5 import.')
if (source.overtime_authorisations.length !== 130 || source.overtime_total_hours !== '613.17'
  || source.rest_day_work_acceptances.length !== 16 || source.rest_day_work_total_hours !== '165.0'
  || source.public_holiday_work_acceptances.length !== 22 || source.public_holiday_work_total_hours !== '285.0'
  || source.g64_k_ph_calendar_overlay_dates.length !== 12 || source.g64_k_ph_overlay_hours_total !== '153') {
  throw new HarnessError('CONFIGURATION', 'GOLD05 queue input totals differ from the accepted REF sidecar.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-SUPERVISOR' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'QA-GOLD05-SUPERVISOR', config)
  overview = await t7.readQueueOverview(page, { siteName: world.scope.site.nameAr }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t7-gold05-queue-overview',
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
`, { name: 'stage2-gold05-t7-queue-and-leave-coverage-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; items: Array<Record<string, any>>; leaveRequests: Array<Record<string, any>> }
if (readback.database !== config.expectedDb) throw new HarnessError('DATABASE', `Queue readback connected to ${readback.database}.`)
const personById = new Map(world.persons.map(row => [row.id, row]))
const contractById = new Map(world.contracts.map(row => [row.id, row]))
const planKey = (alias: string, date: string) => `${alias}:${date}`
const otPlan = new Map(source.overtime_authorisations.map(row => [planKey(row.alias, row.date), row]))
const restPlan = new Map(source.rest_day_work_acceptances.map(row => [planKey(row.alias, row.date), row]))
const phPlan = new Map(source.public_holiday_work_acceptances.map(row => [planKey(row.alias, row.date), row]))
const kPhPlan = new Map(source.g64_k_ph_calendar_overlay_dates.map(row => [planKey(row.alias, row.date), row]))
const shortfallPlan = new Map(source.rostered_shortfall_dates.map(row => [planKey(row.alias, row.date), row]))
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
  let classification = 'source_inconsistency; no exact REF source match; retain and do not acknowledge'
  let existingGap: string | null = null
  let route: string | null = null
  if (item.kind === 'unauthorised_overtime') {
    if (otPlan.has(key)) { classification = 'our_input; exact REF person-date OT excess; handled through A-17 under CONVENTION OT-AUTH'; route = 'A-17' }
  } else if (item.kind === 'rest_day_work') {
    if (restPlan.has(key)) { classification = 'our_input; exact REF off-pattern work; accept through T-2'; route = 'T-2' }
  } else if (item.kind === 'public_holiday_work' || item.kind === 'holiday_work') {
    if (phPlan.has(key)) { classification = 'our_input; exact REF Shifts/Monthly PH work date; accept through T-2'; route = 'T-2' }
    else if (kPhPlan.has(key) && phDates.has(date)) {
      classification = 'product; G-64 instance — legal-entity A-8 PH overlay reaches daily-wage K work; accept individually through T-2'
      existingGap = 'G-64'; route = 'T-2'
    }
  } else if (item.kind === 'roster_mismatch') {
    if (date === '2026-05' && alias && source.rostered_shortfalls_by_alias[alias]) {
      const shortfall = source.rostered_shortfalls_by_alias[alias]!
      if (shortfall.uncovered_days > 0) {
        classification = `our_input; source supplies ${shortfall.uncovered_days} uncovered rostered shortfall person-dates (${shortfall.uncovered_hours}h) for ${alias}; no absence reason is present; retain without acknowledgement`
      } else if (alias === 'D01') {
        classification = 'our_input; May roster total includes 40 h on M public-holiday dates and the 8 h approved annual request; attendance-only comparison is expected; retain without acknowledgement'
      } else if (alias === 'D05') {
        classification = 'our_input; 96 h across S1 May 25–30 is PH work outside the 160 h non-PH required basis; retain without acknowledgement'
      } else if (alias === 'D08' || alias === 'D09') {
        classification = 'our_input; source includes above-nominal and rest-day work, so the month-total attendance value exceeds the roster sum; retain without acknowledgement'
      } else if (alias === 'D10') {
        classification = 'our_input; May summary compares attendance with the PH-inclusive roster while four approved leave dates total 32 h; retain without acknowledgement'
      } else {
        classification = 'our_input; May aggregate roster comparison includes source attendance/leave/calendar differences; retain without acknowledgement'
      }
    } else if (alias && contract?.effectiveTo === null && date > '2026-05') {
      classification = 'our_input; post-May roster summary from an open-ended contract; lesson 24; retain without acknowledgement'
      existingGap = 'lesson 24'
    } else if (shortfallPlan.has(key)) {
      const row = shortfallPlan.get(key)!
      classification = row.leave_covered ? 'our_input; paid leave covers the rostered hours; not an absence' : 'our_input; source has no absence reason; retain without acknowledgement'
    }
  } else if (['over_16h_person_day','over_24h_person_day'].includes(String(item.kind))) {
    classification = 'our_input; synthetic aggregate hours trigger this person-day limit row; retain with rule text'
  } else if (['segment_conflict','cross_contract_overlap','attribution_ambiguous'].includes(String(item.kind))) {
    classification = 'product candidate; import attribution needs the detail route named by this item; inspect before acknowledgement'
    route = 'T-7 item detail / lesson 8'
  }
  return { ...item, alias, contractId: contractId || null, contractAttendanceType: contract?.attendanceType ?? null,
    entryDate: date, ruleText, classification, existingGap, route }
})
const leaveAliasById = new Map(world.persons.map(person => [person.id, person.alias]))
const leaveDays = readback.leaveRequests.flatMap(row => {
  const alias = leaveAliasById.get(String(row.personId)) ?? null
  if (!alias || row.status !== 'approved') return []
  const start = new Date(`${row.fromDate}T00:00:00Z`)
  const end = new Date(`${row.toDate}T00:00:00Z`)
  const days: Array<Record<string, unknown>> = []
  for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    days.push({ alias, date: date.toISOString().slice(0, 10), leaveType: row.leaveType, countsTowardRest: row.countsTowardRest, approvedBy: row.approvedBy })
  }
  return days
})
const expectedLeaveDays = source.leave_sick_person_dates_to_enter.map(row => ({ alias: row.alias, date: row.date, leaveType: row.leave_type === 'annual' ? 'إجازة سنوية' : 'إجازة مرضية' }))
const expectedLeaveKeys = new Set(expectedLeaveDays.map(row => planKey(row.alias, row.date)))
const actualLeaveKeys = new Set(leaveDays.map(row => planKey(String(row.alias), String(row.date))))
const leaveMismatches = [...expectedLeaveKeys].filter(key => !actualLeaveKeys.has(key)).concat([...actualLeaveKeys].filter(key => !expectedLeaveKeys.has(key)))
const leaveQueueItems = items.filter(item => item.kind === 'roster_mismatch' && expectedLeaveKeys.has(planKey(String(item.alias ?? ''), String(item.entryDate ?? ''))))
const uiByKind = Object.fromEntries(Object.entries(lists).map(([kind,value]) => [kind,{ count:value.rows.length, rows:value.rows }]))
const uiItemCount = Object.values(lists).reduce((sum,value) => sum + value.rows.length,0)
const byKind = Object.fromEntries([...new Set(items.map(item => String(item.kind)))].sort().map(kind => [kind,items.filter(item => item.kind === kind)]))
const queueCounts = Object.fromEntries(Object.entries(byKind).map(([kind,rows]) => [kind,rows.length]))
const summaryMismatches = ['D06','D13','D14'].filter((alias,index) => {
  const expected = [6,16,21][index]
  return Number(source.rostered_shortfalls_by_alias[alias]?.uncovered_days ?? -1) !== expected
})
const mayRosterSummaries = items.filter(item => item.kind === 'roster_mismatch' && item.entryDate === '2026-05')
const report = {
  database: config.expectedDb, actor: 'QA-GOLD05-SUPERVISOR / scoped site supervisor', site: world.scope.site.nameAr,
  readAt: new Date().toISOString(), queueReadCheckpoint: 'one T-7 overview, one list per open kind, one aggregate SQL readback; no queue item acknowledged',
  overview: { totals: overview.totals, totalRowCount: overview.total_row_count, kinds: overview.kinds, uiKinds: overview.uiKinds },
  uiListsByKind: uiByKind, uiItemCount, databaseItemCount: items.length, queueCounts, items,
  leaveCoverage: { expectedDays: expectedLeaveDays.length, approvedDays: leaveDays.length, leaveDays, leaveRequests: readback.leaveRequests,
    exactDateSetMatches: leaveMismatches.length === 0, rosterMismatchItemsOnCoveredDates: leaveQueueItems, mismatches: leaveMismatches },
  expectedQueueNoise: { uncoveredShortfallDates: Object.values(source.rostered_shortfalls_by_alias).reduce((sum,row) => sum + row.uncovered_days,0), byAlias: source.rostered_shortfalls_by_alias,
    mayAggregateSummaryRows: mayRosterSummaries.map(row => ({ alias:row.alias, entryDate:row.entryDate, evidence:row.evidence, classification:row.classification })),
    futureOpenEndedRosterRows: items.filter(item => item.kind === 'roster_mismatch' && item.entryDate > '2026-05').length },
  summaryMismatches, unresolvedItemClasses: items.filter(item => String(item.classification).startsWith('source_inconsistency')
    || String(item.classification).startsWith('product candidate')),
  actionsTaken: 'No item was acknowledged; exact OT proceeds through A-17, planned rest/PH items proceed through T-2, and all other rows remain open.',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-queue-read.json'), `${JSON.stringify(report,null,2)}\n`, { mode: 0o600 })
const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"','""')}"`
const csv = ['id,alias,date,kind,status,classification,existing_gap,route,rule_text', ...items.map(row => [row.id,row.alias,row.entryDate,row.kind,row.status,row.classification,row.existingGap,row.route,row.ruleText].map(csvCell).join(','))].join('\n') + '\n'
writeFileSync(path.join(runDir, 'data/stage2-gold05-queue-classifications.csv'), csv, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiItemCount, databaseItemCount: items.length, queueCounts,
  leaveCoveredDays: leaveDays.length, leaveMismatches, rosterMismatchItemsOnCoveredDates: leaveQueueItems.length,
  sourceInconsistencies: items.filter(item => String(item.classification).startsWith('source_inconsistency')).length,
  productCandidates: items.filter(item => String(item.classification).startsWith('product candidate')).length, sqlEvidence: raw.path })}\n`)
if (leaveMismatches.length || leaveQueueItems.length || summaryMismatches.length) {
  throw new HarnessError('DATABASE', `GOLD05 leave coverage or expected shortfall summary needs review: ${JSON.stringify({ leaveMismatches, leaveQueueItems, summaryMismatches })}.`)
}
