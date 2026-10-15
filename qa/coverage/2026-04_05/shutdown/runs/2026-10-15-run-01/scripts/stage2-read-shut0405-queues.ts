import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type SourceEntry = { alias: string; date: string; entry_date?: string; hours: string; [key: string]: unknown }
type World = {
  stage1aSetupReadback: { device: { siteId: string; siteName: string } }
  people: Array<{ personId: string; alias: string }>
}
type QueueRow = Record<string, any>

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 T-7 queue read requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as World
const fullImport = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-import-full.json'), 'utf8')) as {
  database: string; valid: boolean; batchReadback: { rowCount: number; uniqueDeviceEvents: number; activePairs: number }
}
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorization_list: SourceEntry[]
  person_day_limit_alerts: Array<SourceEntry & { fr_att_9_status: string; over_24h_hard_flag: boolean }>
  expected_shortfall_absence_items: Array<SourceEntry & { shortfall_hours: string; scheduled_hours: string; actual_hours: string }>
  rest_day_work_acceptances: SourceEntry[]
  public_holiday_work_acceptances: SourceEntry[]
}
const expectedSource = {
  fullEvents: 1280,
  overtime: 31,
  shortfalls: 15,
  personDayAlerts: 4,
  restDayAcceptances: 0,
  publicHolidayAcceptances: 0,
}
if (fullImport.database !== config.expectedDb || !fullImport.valid || fullImport.batchReadback.rowCount !== expectedSource.fullEvents
  || fullImport.batchReadback.uniqueDeviceEvents !== expectedSource.fullEvents || fullImport.batchReadback.activePairs !== 640
  || source.overtime_authorization_list.length !== expectedSource.overtime
  || source.expected_shortfall_absence_items.length !== expectedSource.shortfalls
  || source.person_day_limit_alerts.length !== expectedSource.personDayAlerts
  || source.rest_day_work_acceptances.length !== expectedSource.restDayAcceptances
  || source.public_holiday_work_acceptances.length !== expectedSource.publicHolidayAcceptances) {
  throw new HarnessError('CONFIGURATION', `SHUT0405 queue read is not at the verified full-import checkpoint: ${JSON.stringify({
    fullImportValid: fullImport.valid, sourceCounts: { overtime: source.overtime_authorization_list.length,
      shortfalls: source.expected_shortfall_absence_items.length, personDayAlerts: source.person_day_limit_alerts.length },
  })}.`)
}

const site = world.stage1aSetupReadback.device
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
const details: Array<{ id: string; kind: string; detail: QueueRow; controls: string[] }> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-SUPERVISOR', config)
  overview = await t7.readQueueOverview(page, { siteId: site.siteId, siteName: site.siteName }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t7-shut0405-queue-overview',
  })
  const visibleKinds = new Set(overview.uiKinds.map(row => row.kind))
  const openKinds = overview.kinds.filter(row => Number(row.open_count ?? 0) > 0).map(row => row.kind)
  for (const kind of openKinds) {
    if (!visibleKinds.has(kind)) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 reports open ${kind}, but the queue UI has no visible kind filter.`)
    lists[kind] = await t7.listQueueByKind(page, { kind, siteId: site.siteId, siteName: site.siteName }, { config })
  }
  const uiRows = Object.values(lists).flatMap(value => value.rows)
  const uniqueRows = [...new Map(uiRows.map(row => [row.id, row])).values()]
  for (const row of uniqueRows) {
    const detail = await t7.openDeepLinkedItem(page, { id: row.id }, { config }) as QueueRow
    const controls = await t7.readResolutionControls(page, {}, { config })
    details.push({ id: row.id, kind: row.kind, detail, controls })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'items',COALESCE((SELECT json_agg(json_build_object(
      'id',qi.id,'kind',qi.kind,'severity',qi.severity,'status',qi.status,'period',qi.period,'subjectRef',qi.subject_ref,
      'evidence',qi.evidence,'candidates',qi.candidates,'personId',qi.person_id,'siteId',qi.site_id,'departmentId',qi.department_id,
      'resolutionKind',qi.resolution_kind,'resolutionNote',qi.resolution_note,'resolutionRef',qi.resolution_ref,'createdAt',qi.created_at
    ) ORDER BY qi.period,qi.kind,qi.subject_ref->>'entry_date',qi.id) FROM review_queue_item qi
      WHERE qi.site_id=${quote(site.siteId)} AND qi.status='open'),'[]'::json)
  )::text
`, { name: 'stage2-shut0405-t7-queue-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; items: QueueRow[] }
if (readback.database !== config.expectedDb) throw new HarnessError('DATABASE', `Queue readback connected to ${readback.database}.`)

const people = new Map(world.people.map(person => [person.personId, person.alias]))
const detailById = new Map(details.map(row => [row.id, row]))
const shortfallKeys = new Map(source.expected_shortfall_absence_items.map(row => [`${row.alias}:${row.date}`, row]))
const overtimeKeys = new Map(source.overtime_authorization_list.map(row => [`${row.alias}:${row.entry_date ?? row.date}`, row]))
const alertKeys = new Map(source.person_day_limit_alerts.map(row => [`${row.alias}:${row.entry_date ?? row.date}`, row]))
const items: QueueRow[] = readback.items.map((item): QueueRow => {
  const personId = String(item.personId ?? item.subjectRef?.person_id ?? item.evidence?.person_id ?? '')
  const alias = people.get(personId) ?? null
  const entryDate = String(item.subjectRef?.entry_date ?? item.subjectRef?.date ?? item.evidence?.entry_date ?? item.evidence?.date ?? item.period ?? '')
  const key = alias ? `${alias}:${entryDate}` : ''
  const uiDetail = detailById.get(String(item.id))
  const detail = uiDetail?.detail ?? {}
  const evidence = (detail.evidence ?? item.evidence ?? {}) as QueueRow
  const ruleText = String(evidence.rule_text ?? evidence.rule ?? evidence.reason ?? evidence.message ?? evidence.detail
    ?? detail.rule_text ?? detail.resolution_note ?? item.resolutionNote ?? '') || null
  const shortfall = shortfallKeys.get(key)
  const overtime = overtimeKeys.get(key)
  const alert = alertKeys.get(key)
  let classification = 'source_inconsistency'
  let classificationReason = 'No exact REF person-date match; retained open with item detail and rule text.'
  let route: string | null = null
  if (shortfall) {
    classification = 'our_input'
    classificationReason = `Exact REF daily-wage zero-day shortfall (${shortfall.scheduled_hours} scheduled, ${shortfall.actual_hours} actual, ${shortfall.shortfall_hours} shortfall hours); use only the item-specific daily-worker resolution shown in T-7.`
    route = 'T-7 item-specific daily-worker resolution'
  } else if (overtime && item.kind === 'unauthorised_overtime') {
    classification = alert?.alias === 'S325' && alert.over_24h_hard_flag ? 'uncertain-synthetic' : 'our_input'
    classificationReason = classification === 'uncertain-synthetic'
      ? `Exact REF >12-hour date is an instructed A-17 input; the separate 29.5-hour FR-ATT-9 hold (K-105) remains and must not be forced. UI rule: ${ruleText ?? 'FR-ATT-6 authorization required'}`
      : 'Exact REF person-date above 12 hours; authorize through A-17 under CONVENTION OT-AUTH.'
    route = 'A-17'
  } else if (alert?.alias === 'S325' && alert.over_24h_hard_flag) {
    classification = 'uncertain-synthetic'
    classificationReason = `REF synthetic 29.5-hour person-day is held under FR-ATT-9; preserve the hold and do not force it. Rule text: ${ruleText ?? 'not returned by the detail API'}`
  } else if (alert) {
    classification = 'our_input'
    classificationReason = `Exact REF synthetic person-day limit alert (${alert.hours} hours); preserve the displayed alert.`
  } else if (item.kind === 'roster_mismatch' && alias
    && (source.expected_shortfall_absence_items.some(row => row.alias === alias)
      || source.overtime_authorization_list.some(row => row.alias === alias))) {
    classification = 'our_input'
    classificationReason = 'Monthly roster/attendance aggregate matches REF daily shortfall or above-roster attendance inputs; the queue has no person-date shortfall detail, so the aggregate stays open.'
  } else if (['segment_conflict', 'cross_contract_overlap', 'attribution_ambiguous'].includes(String(item.kind))) {
    classification = ruleText ? 'product' : 'uncertain-synthetic'
    classificationReason = ruleText
      ? `Unmatched T-7 import-attribution item; inspect the displayed rule before any action: ${ruleText}`
      : 'Unmatched synthetic import-attribution item has no readable rule text; no decision made.'
    route = 'T-7 item detail / lesson 8'
  } else if (['rest_day_work', 'public_holiday_work', 'holiday_work'].includes(String(item.kind))) {
    classification = 'source_inconsistency'
    classificationReason = 'REF expects no rest-day or public-holiday work acceptances in this shutdown window; retained open with item text.'
  }
  return {
    ...item,
    alias,
    entryDate,
    ruleText,
    classification,
    classificationReason,
    route,
    uiDetailRead: uiDetail ? { renderedText: detail.renderedText ?? null, detailKind: detail.kind ?? null,
      subjectRef: detail.subject_ref ?? detail.subjectRef ?? null, evidence: detail.evidence ?? null, controls: uiDetail.controls } : null,
  }
})
const expectedKeys = (rows: SourceEntry[]) => new Set(rows.map(row => `${row.alias}:${row.entry_date ?? row.date}`))
const actualByClass = (classification: string) => items.filter(item => item.classification === classification)
const expectedShortfallKeys = expectedKeys(source.expected_shortfall_absence_items)
const expectedOtKeys = expectedKeys(source.overtime_authorization_list)
const expectedAlertKeys = expectedKeys(source.person_day_limit_alerts)
const matchingFor = (keys: Set<string>) => items.filter(item => keys.has(`${item.alias}:${item.entryDate}`))
const byKind = Object.fromEntries([...new Set(items.map(item => String(item.kind)))].sort()
  .map(kind => [kind, items.filter(item => item.kind === kind)]))
const uiRows = Object.values(lists).flatMap(value => value.rows)
const uiByKind = Object.fromEntries(Object.entries(lists).map(([kind, value]) => [kind, { count: value.rows.length, rows: value.rows }]))
const uniqueUiItems = new Set(uiRows.map(row => row.id)).size
const shortfallItems = matchingFor(expectedShortfallKeys)
const otItems = items.filter(item => item.kind === 'unauthorised_overtime' && expectedOtKeys.has(`${item.alias}:${item.entryDate}`))
const alertSpanItems = items.filter(item => item.kind === 'over_20h_span' && expectedAlertKeys.has(`${item.alias}:${item.entryDate}`))
const alertOtItems = items.filter(item => item.kind === 'unauthorised_overtime' && expectedAlertKeys.has(`${item.alias}:${item.entryDate}`))
const aggregateShortfallMismatches = items.filter(item => item.kind === 'roster_mismatch'
  && source.expected_shortfall_absence_items.some(row => row.alias === item.alias))
const report = {
  database: config.expectedDb,
  actor: 'QA-SHUT0405-SUPERVISOR / scoped site supervisor / T-7 reviewer',
  site: site.siteName,
  readAt: new Date().toISOString(),
  queueReadCheckpoint: 'one site-filtered T-7 overview, one list per open kind, one T-7 detail/control read per open item, one read-only SQL snapshot; no item acknowledged',
  overview: { totals: overview!.totals, totalRowCount: overview!.total_row_count, kinds: overview!.kinds, uiKinds: overview!.uiKinds },
  uiListsByKind: uiByKind,
  uiItemCount: uniqueUiItems,
  databaseItemCount: items.length,
  uiMatchesDatabaseCount: uniqueUiItems === items.length,
  queueCountsByKind: Object.fromEntries(Object.entries(byKind).map(([kind, rows]) => [kind, rows.length])),
  expectedQueueItems: {
    shortfalls: { expected: source.expected_shortfall_absence_items.length, matched: shortfallItems.length,
      itemLevelQueueRows: shortfallItems.map(row => ({ id: row.id, alias: row.alias, date: row.entryDate, kind: row.kind, classification: row.classification, controls: row.uiDetailRead?.controls })),
      status: shortfallItems.length === source.expected_shortfall_absence_items.length ? 'all person-date items surfaced' : 'item-level T-7 shortfall items absent; see aggregate monthly rows',
      aggregateMonthlyRows: aggregateShortfallMismatches.map(row => ({ id: row.id, alias: row.alias, period: row.entryDate, kind: row.kind, controls: row.uiDetailRead?.controls })) },
    overtime: { expectedPersonDates: source.overtime_authorization_list.length, queueMatches: otItems.length,
      queueRows: otItems.map(row => ({ id: row.id, alias: row.alias, date: row.entryDate, kind: row.kind, classification: row.classification })) },
    personDayAlerts: { expectedSourceDates: source.person_day_limit_alerts.length, over20HourItems: alertSpanItems.length,
      overtimeQueueOverlap: alertOtItems.length,
      rows: alertSpanItems.map(row => ({ id: row.id, alias: row.alias, date: row.entryDate, kind: row.kind, classification: row.classification, ruleText: row.ruleText })) },
  },
  items,
  classifications: {
    ourInput: actualByClass('our_input').length,
    sourceInconsistency: actualByClass('source_inconsistency').length,
    product: actualByClass('product').length,
    uncertainSynthetic: actualByClass('uncertain-synthetic').length,
  },
  restDayAndHolidayExpectation: { restDayAcceptances: source.rest_day_work_acceptances.length,
    publicHolidayAcceptances: source.public_holiday_work_acceptances.length },
  actionsTaken: 'No queue item acknowledged or resolved during the read pass; daily-wage shortfall controls are recorded per item for the next item-specific action pass.',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-queue-read.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`
const csv = ['id,alias,date,kind,status,classification,classification_reason,route,rule_text',
  ...items.map(row => [row.id, row.alias, row.entryDate, row.kind, row.status, row.classification, row.classificationReason, row.route, row.ruleText]
    .map(csvCell).join(','))].join('\n') + '\n'
writeFileSync(path.join(runDir, 'data/stage2-shut0405-queue-classifications.csv'), csv, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, uiItemCount: uniqueUiItems, databaseItemCount: items.length,
  queueCountsByKind: report.queueCountsByKind, expectedShortfalls: shortfallItems.length, expectedOtQueueMatches: otItems.length,
  expectedAlerts: alertSpanItems.map(row => ({ alias: row.alias, date: row.entryDate, kind: row.kind, classification: row.classification })),
  classifications: report.classifications, uiMatchesDatabaseCount: report.uiMatchesDatabaseCount, sqlEvidence: raw.path })}\n`)
if (!report.uiMatchesDatabaseCount) throw new HarnessError('DATABASE', `T-7 UI and read-only queue counts differ: ${JSON.stringify({ ui: uniqueUiItems, database: items.length, byKind: report.queueCountsByKind })}.`)
