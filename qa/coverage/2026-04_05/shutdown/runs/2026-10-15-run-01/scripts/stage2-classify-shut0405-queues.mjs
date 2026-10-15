import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const runDir = path.resolve('qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01')
const reportPath = path.join(runDir, 'data/stage2-shut0405-queue-read.json')
const report = JSON.parse(readFileSync(reportPath, 'utf8'))
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8'))
const key = (alias, date) => `${alias}:${date}`
const shortfalls = new Map(source.expected_shortfall_absence_items.map(row => [key(row.alias, row.date), row]))
const overtime = new Map(source.overtime_authorization_list.map(row => [key(row.alias, row.entry_date ?? row.date), row]))
const alerts = new Map(source.person_day_limit_alerts.map(row => [key(row.alias, row.entry_date ?? row.date), row]))
const shortfallAliases = new Set(source.expected_shortfall_absence_items.map(row => row.alias))

report.items = report.items.map(item => {
  const itemKey = key(item.alias ?? '', item.entryDate ?? '')
  const shortfall = shortfalls.get(itemKey)
  const ot = overtime.get(itemKey)
  const alert = alerts.get(itemKey)
  if (shortfall) {
    item.classification = 'our_input'
    item.classificationReason = `Exact REF daily-wage zero-day shortfall (${shortfall.scheduled_hours} scheduled, ${shortfall.actual_hours} actual, ${shortfall.shortfall_hours} shortfall hours); use only the item-specific daily-worker resolution shown in T-7.`
    item.route = 'T-7 item-specific daily-worker resolution'
  } else if (ot && item.kind === 'unauthorised_overtime') {
    item.classification = alert?.alias === 'S325' && alert.over_24h_hard_flag ? 'uncertain-synthetic' : 'our_input'
    item.classificationReason = item.classification === 'uncertain-synthetic'
      ? `Exact REF >12-hour date is an instructed A-17 input; the separate 29.5-hour FR-ATT-9 hold (K-105) remains and must not be forced. UI detail: ${item.uiDetailRead?.renderedText ?? 'not available'}`
      : 'Exact REF person-date above 12 hours; authorize through A-17 under CONVENTION OT-AUTH.'
    item.route = 'A-17'
  } else if (alert?.alias === 'S325' && alert.over_24h_hard_flag) {
    item.classification = 'uncertain-synthetic'
    item.classificationReason = `REF synthetic 29.5-hour person-day remains an FR-ATT-9 hold (K-105); preserve the hold and do not force it. UI detail: ${item.uiDetailRead?.renderedText ?? 'not available'}`
    item.route = null
  } else if (alert) {
    item.classification = 'our_input'
    item.classificationReason = `Exact REF synthetic person-day limit alert (${alert.hours} hours); preserve the displayed alert. UI detail: ${item.uiDetailRead?.renderedText ?? 'not available'}`
    item.route = null
  } else if (item.kind === 'roster_mismatch' && shortfallAliases.has(item.alias)) {
    item.classification = 'our_input'
    item.classificationReason = 'Monthly roster/attendance aggregate matches REF daily zero-day shortfall inputs; T-7 does not expose a person-date shortfall item, so the aggregate stays open.'
    item.route = null
  } else if (item.kind === 'roster_mismatch' && overtime.has([...overtime.keys()].find(rowKey => rowKey.startsWith(`${item.alias}:`)))) {
    item.classification = 'our_input'
    item.classificationReason = 'Monthly roster/attendance aggregate matches REF above-roster attendance inputs; T-7 has only a period-level row, so it stays open.'
    item.route = null
  } else if (['rest_day_work', 'public_holiday_work', 'holiday_work'].includes(item.kind)) {
    item.classification = 'source_inconsistency'
    item.classificationReason = 'REF expects no rest-day or public-holiday work acceptances in this window; retained open with item text.'
    item.route = null
  } else {
    item.classification = 'source_inconsistency'
    item.classificationReason = 'No exact REF person-date or expected-noise match; retained open with item detail and rule text.'
    item.route = null
  }
  return item
})

const expectedShortfallKeys = new Set(source.expected_shortfall_absence_items.map(row => key(row.alias, row.date)))
const expectedOtKeys = new Set(source.overtime_authorization_list.map(row => key(row.alias, row.entry_date ?? row.date)))
const expectedAlertKeys = new Set(source.person_day_limit_alerts.map(row => key(row.alias, row.entry_date ?? row.date)))
const shortfallRows = report.items.filter(item => expectedShortfallKeys.has(key(item.alias ?? '', item.entryDate ?? '')))
const otRows = report.items.filter(item => item.kind === 'unauthorised_overtime' && expectedOtKeys.has(key(item.alias ?? '', item.entryDate ?? '')))
const spanRows = report.items.filter(item => item.kind === 'over_20h_span' && expectedAlertKeys.has(key(item.alias ?? '', item.entryDate ?? '')))
const alertOtRows = report.items.filter(item => item.kind === 'unauthorised_overtime' && expectedAlertKeys.has(key(item.alias ?? '', item.entryDate ?? '')))
const aggregateRows = report.items.filter(item => item.kind === 'roster_mismatch' && shortfallAliases.has(item.alias))
const kinds = [...new Set(report.items.map(item => item.kind))].sort()
report.expectedQueueItems = {
  shortfalls: {
    expected: source.expected_shortfall_absence_items.length,
    matchedPersonDateQueueItems: shortfallRows.length,
    status: shortfallRows.length === source.expected_shortfall_absence_items.length ? 'all person-date items surfaced' : 'item-level T-7 shortfall items absent; period aggregates only',
    aggregateMonthlyRows: aggregateRows.map(item => ({ id: item.id, alias: item.alias, period: item.entryDate, kind: item.kind, controls: item.uiDetailRead?.controls })),
  },
  overtime: { expectedPersonDates: source.overtime_authorization_list.length, matchedUnauthorizedOvertimeItems: otRows.length,
    queueRows: otRows.map(item => ({ id: item.id, alias: item.alias, date: item.entryDate, kind: item.kind, classification: item.classification })) },
  personDayAlerts: { expectedSourceDates: source.person_day_limit_alerts.length, separateOver20HourItems: spanRows.length,
    overlapWithOvertimeItems: alertOtRows.length,
    rows: spanRows.map(item => ({ id: item.id, alias: item.alias, date: item.entryDate, kind: item.kind, classification: item.classification })) },
}
report.queueCountsByKind = Object.fromEntries(kinds.map(kind => [kind, report.items.filter(item => item.kind === kind).length]))
report.classifications = {
  ourInput: report.items.filter(item => item.classification === 'our_input').length,
  sourceInconsistency: report.items.filter(item => item.classification === 'source_inconsistency').length,
  product: report.items.filter(item => item.classification === 'product').length,
  uncertainSynthetic: report.items.filter(item => item.classification === 'uncertain-synthetic').length,
}
report.actionsTaken = 'No queue item acknowledged or resolved during the read pass; exact person-date shortfalls were absent from T-7, so no day-level resolution was offered there. The monthly aggregate items remain open.'
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
const cell = value => `"${String(value ?? '').replaceAll('"', '""')}"`
const csv = ['id,alias,date,kind,status,classification,classification_reason,route,rule_text',
  ...report.items.map(item => [item.id, item.alias, item.entryDate, item.kind, item.status, item.classification,
    item.classificationReason, item.route, item.ruleText].map(cell).join(','))].join('\n') + '\n'
writeFileSync(path.join(runDir, 'data/stage2-shut0405-queue-classifications.csv'), csv, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ uiItemCount: report.uiItemCount, databaseItemCount: report.databaseItemCount,
  queueCountsByKind: report.queueCountsByKind, expectedShortfalls: source.expected_shortfall_absence_items.length,
  surfacedShortfalls: shortfallRows.length, expectedOt: source.overtime_authorization_list.length, matchedOt: otRows.length,
  spanItems: spanRows.map(item => ({ alias: item.alias, date: item.entryDate, classification: item.classification })),
  classifications: report.classifications })}\n`)
