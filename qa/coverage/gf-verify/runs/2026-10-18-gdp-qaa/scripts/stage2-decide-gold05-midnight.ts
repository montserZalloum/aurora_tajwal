import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { saveShot } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 midnight decisions require the guarded DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
const details = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-midnight-item-details.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; alias: string; employeeNumber: string; day: string; detail: Record<string, any>;
    candidates: Array<{ source: string; text: string }>; reasonOptions: Array<{ value: string; text: string }> }>
}
const expectedAliases = new Set(['D06', 'D08', 'D09'])
if (details.items.length !== 3 || details.items.some(row => row.kind !== 'midnight_ph_choice' || row.day !== '2026-05-30'
  || !expectedAliases.has(row.alias))) {
  throw new HarnessError('CONFIGURATION', 'The BR-5a decision batch must contain the three May 30 readiness-linked items for D06/D08/D09.')
}
const reasonCode = 'تصحيح إداري'
for (const item of details.items) {
  const evidence = item.detail.evidence
  const overtime = evidence?.computedOvertimeFirst ?? evidence?.computed_overtime_first
  const basic = evidence?.computedBasicFirst ?? evidence?.computed_basic_first
  const weighted = evidence?.weightedHoursDelta ?? evidence?.weighted_hours_delta
  const defaultSource = evidence?.defaultSource ?? evidence?.default_source
  if (item.detail.status !== 'open' || defaultSource !== 'overtime_first' || !overtime || !basic
    || JSON.stringify(overtime) !== JSON.stringify(basic)
    || Number(weighted?.overtime_first) !== 0 || Number(weighted?.basic_first) !== 0
    || !item.reasonOptions.some(option => option.text.includes(reasonCode))) {
    throw new HarnessError('CONFIGURATION', `BR-5a item ${item.id} no longer has equivalent candidates with the displayed default/reason: ${JSON.stringify({
      id: item.id, status: item.detail.status, defaultSource, overtime, basic, weighted,
    })}.`)
  }
}
const ids = details.items.map(row => row.id)
const idList = ids.map(id => `'${id.replaceAll("'", "''")}'`).join(',')
const beforeRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('itemId',q.id,'status',q.status,'resolutionKind',q.resolution_kind,
    'resolvedBy',q.resolved_by,'resolvedAt',q.resolved_at,'decisionId',md.id,'chosenSource',md.chosen_source,
    'reasonCodeId',md.reason_code_id,'reasonCode',rc.name_ar,'decisionActor',actor.login)
    ORDER BY q.id),'[]'::json)::text
  FROM review_queue_item q LEFT JOIN midnight_ph_decision md ON md.review_item_id=q.id AND md.superseded_at IS NULL
    LEFT JOIN reason_code rc ON rc.id=md.reason_code_id LEFT JOIN user_account actor ON actor.id=md.decided_by
  WHERE q.id IN (${idList})
`, { name: 'stage2-gold05-midnight-before-decision', config })
const before = JSON.parse(beforeRaw.result.trim()) as Array<Record<string, any>>
if (before.length !== 3) throw new HarnessError('DATABASE', `Expected exact three BR-5a queue rows; got ${before.length}.`)
for (const row of before) {
  if (row.status === 'resolved') {
    if (row.resolutionKind !== 'candidate_chosen' || row.chosenSource !== 'overtime_first'
      || row.reasonCode !== reasonCode || row.decisionActor !== 'U-140') {
      throw new HarnessError('DATABASE', `Prior BR-5a choice differs from reviewed default/reason: ${JSON.stringify(row)}.`)
    }
  } else if (row.status !== 'open' || row.decisionId) {
    throw new HarnessError('DATABASE', `Unexpected BR-5a pre-decision state: ${JSON.stringify(row)}.`)
  }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const decided: Array<Record<string, unknown>> = []
const alreadyResolved = before.filter(row => row.status === 'resolved').map(row => ({ itemId: row.itemId, chosenSource: row.chosenSource,
  reasonCode: row.reasonCode, actor: row.decisionActor, decisionId: row.decisionId }))
try {
  const page = await loginAs(context, 'U-140', config)
  const pending = details.items.filter(item => !alreadyResolved.some(row => row.itemId === item.id))
  for (const [index, item] of pending.entries()) {
    const detail = await t7.openDeepLinkedItem(page, { id: item.id }, { config })
    if (detail.id !== item.id || detail.kind !== 'midnight_ph_choice' || detail.status !== 'open') {
      throw new HarnessError('DATABASE', `BR-5a item is not open at decision time: ${JSON.stringify({ id: item.id, status: detail.status, kind: detail.kind })}.`)
    }
    const result = await t7.decideMidnightPh(page, { source: 'overtime_first', reasonCode }, { config })
    if (index === 0 || index === pending.length - 1) await saveShot(page, item.alias, index === 0
      ? 'stage2-t7-gold05-midnight-first-decision' : 'stage2-t7-gold05-midnight-last-decision')
    if (result.status < 200 || result.status >= 300) {
      throw new ProductError('API_NON_2XX', `T-7 BR-5a decision failed for ${item.id}: HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    decided.push({ itemId: item.id, alias: item.alias, employeeNumber: item.employeeNumber, date: item.day,
      chosenSource: 'overtime_first', defaultSource: 'overtime_first', candidateResultsEqual: true,
      weightedHoursDelta: { overtime_first: 0, basic_first: 0 }, reasonCode, outcome: result.json,
      actor: 'U-140 / entity-scoped project manager' })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('itemId',q.id,'status',q.status,'resolutionKind',q.resolution_kind,
    'resolvedByLogin',resolver.login,'personId',p.id,'jobNumber',p.master_job_number,'date',ar.entry_date::text,
    'attendanceRecordId',ar.id,'actualSeconds',dc.actual_seconds,'basicSeconds',dc.basic_seconds,'overtimeSeconds',dc.overtime_seconds,
    'restDaySeconds',dc.rest_day_seconds,'holidaySeconds',dc.holiday_seconds,'midnightSplitApplied',dc.midnight_split_applied,
    'midnightSplitSource',dc.midnight_split_source,'midnightDecisionId',md.id,'chosenSource',md.chosen_source,
    'defaultSource',md.default_source,'reasonCode',rc.name_ar,'decisionActor',decider.login,'weightedHoursDelta',md.weighted_hours_delta)
    ORDER BY ar.entry_date,p.master_job_number),'[]'::json)::text
  FROM review_queue_item q JOIN attendance_record ar ON ar.id=q.subject_ref->>'attendance_record_id'
    JOIN person p ON p.id=ar.person_id LEFT JOIN user_account resolver ON resolver.id=q.resolved_by
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
    LEFT JOIN midnight_ph_decision md ON md.id=dc.midnight_decision_id AND md.superseded_at IS NULL
    LEFT JOIN reason_code rc ON rc.id=md.reason_code_id LEFT JOIN user_account decider ON decider.id=md.decided_by
  WHERE q.id IN (${idList})
`, { name: 'stage2-gold05-midnight-final-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as Array<Record<string, any>>
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const readback = after.map(row => ({ ...row, alias: aliasByJob.get(String(row.jobNumber)) ?? null }))
const mismatches = readback.filter(row => row.status !== 'resolved' || row.resolutionKind !== 'candidate_chosen'
  || row.resolvedByLogin !== 'U-140' || row.alias !== expectedAliases.values().next().value && !expectedAliases.has(row.alias)
  || row.date !== '2026-05-30' || row.chosenSource !== 'overtime_first' || row.defaultSource !== 'overtime_first'
  || row.reasonCode !== reasonCode || Number(row.actualSeconds) !== 57600 || Number(row.basicSeconds) !== 0
  || Number(row.overtimeSeconds) !== 0 || Number(row.restDaySeconds) !== 0 || Number(row.holidaySeconds) !== 57600
  || row.midnightSplitApplied !== true || row.midnightSplitSource !== 'overtime_first' || row.decisionActor !== 'U-140'
  || Number(row.weightedHoursDelta?.overtime_first) !== 0 || Number(row.weightedHoursDelta?.basic_first) !== 0)
if (after.length !== 3 || new Set(readback.map(row => row.alias)).size !== 3 || mismatches.length) {
  throw new HarnessError('DATABASE', `BR-5a decision readback mismatch: ${JSON.stringify(mismatches)}.`)
}
const report = { database: config.expectedDb,
  policy: 'BR-5a / PD-349: the item required an explicit per-occurrence selection. Both displayed candidates gave 16 h holiday, 0 h weighted-hours delta; U-140 confirmed the applied overtime_first default with the offered administrative correction reason.',
  reasonCode, actor: 'U-140 / entity-scoped project manager', expectedCount: 3, expectedAliases: [...expectedAliases],
  expectedDate: '2026-05-30', expectedSource: 'overtime_first', decidedCount: decided.length,
  alreadyResolvedCount: alreadyResolved.length, decided, alreadyResolved, readback,
  sourceInconsistency: 'Punch README says no work is split across midnight/PH, while the paired source records for D06/D08/D09 each run 2026-05-30 08:00 to 2026-05-31 00:00. Sidecar and rule expect all 16 h on May 30 as PH; candidate comparison is identical.',
  sqlEvidence: [beforeRaw.path, afterRaw.path], valid: after.length === 3 && !mismatches.length }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-midnight-decisions.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: 3, decidedCount: decided.length,
  alreadyResolvedCount: alreadyResolved.length, readback: readback.map(row => ({ alias: row.alias, date: row.date,
    actualHours: Number(row.actualSeconds) / 3600, basicHours: Number(row.basicSeconds) / 3600,
    holidayHours: Number(row.holidaySeconds) / 3600, source: row.chosenSource, reasonCode: row.reasonCode, actor: row.decisionActor })),
  mismatches: mismatches.length, valid: report.valid })}\n`)
