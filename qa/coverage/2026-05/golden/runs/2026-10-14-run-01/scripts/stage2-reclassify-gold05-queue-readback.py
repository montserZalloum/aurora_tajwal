#!/usr/bin/env python3
import csv
import json
from pathlib import Path

RUN = Path(__file__).resolve().parents[1]
REPORT_PATH = RUN / 'data/stage2-gold05-queue-read.json'
SOURCE_PATH = RUN.parents[1] / 'punches/ot-and-acceptances.json'
report = json.loads(REPORT_PATH.read_text(encoding='utf-8'))
source = json.loads(SOURCE_PATH.read_text(encoding='utf-8'))
if report.get('database') != 'tajwal_qa_gold05_202605' or report.get('databaseItemCount') != 130:
    raise SystemExit('GOLD05 offline queue reconciliation refused: saved one-time T-7 readback is missing or changed.')

def keyed(rows):
    return {(row['alias'], row['date']): row for row in rows}

ot = keyed(source['overtime_authorisations'])
rest = keyed(source['rest_day_work_acceptances'])
ph = keyed(source['public_holiday_work_acceptances'])
kph = keyed(source['g64_k_ph_calendar_overlay_dates'])
shortfall = source['rostered_shortfalls_by_alias']
contracts = {row['alias']: row for row in json.loads((RUN / 'system/world.json').read_text(encoding='utf-8'))['contracts']}
ph_dates = set(source['national_public_holiday_dates'])

for item in report['items']:
    alias, date, kind = item.get('alias'), str(item.get('entryDate') or ''), item.get('kind')
    key = (alias, date)
    evidence = item.get('evidence') or {}
    item['existingGap'] = None
    item['route'] = None
    if kind == 'unauthorised_overtime':
        if key in ot:
            item['classification'] = 'our_input; exact REF OT queue person-date; handled in A-17 OT-AUTH. PH-day excess remains PH work and is not paid twice.'
            item['route'] = 'A-17'
        else:
            item['classification'] = 'source_inconsistency; T-7 OT row has no matching REF authorization input; inspect rule text and leave open.'
    elif kind == 'roster_mismatch' and date == '2026-05':
        missing = shortfall.get(alias, {})
        if int(missing.get('uncovered_days', 0)) > 0:
            item['classification'] = f"our_input; {missing['uncovered_days']} uncovered rostered shortfall person-dates ({missing['uncovered_hours']} h) for {alias}; source gives no absence reason; retain open."
        elif alias == 'D01':
            item['classification'] = 'our_input; 40 h on five M PH work dates plus the approved 8 h Annual request explain the 48 h attendance-to-PH-inclusive-roster difference; retain open.'
        elif alias == 'D05':
            item['classification'] = 'our_input; six S1 PH dates contribute 96 h outside the 160 h non-PH required basis; retain open.'
        elif alias in ('D08', 'D09'):
            item['classification'] = 'our_input; source has above-nominal attendance and off-pattern work, so month-total attendance differs from the roster total; retain open.'
        elif alias == 'D10':
            item['classification'] = 'our_input; four approved leave dates total 32 h and the summary compares actual attendance to the PH-inclusive roster; no uncovered shortfall date is in the source; retain open.'
        else:
            item['classification'] = 'source_inconsistency; May aggregate roster summary has no matching leave, PH, OT/rest, or uncovered-shortfall explanation; retain open.'
    elif kind == 'roster_mismatch' and date > '2026-05':
        if contracts.get(alias, {}).get('effectiveTo') is None:
            item['classification'] = 'our_input; post-May roster summary from an open-ended contract (lesson 24); retain open.'
            item['existingGap'] = 'lesson 24'
        else:
            item['classification'] = 'source_inconsistency; future roster summary is not from an open-ended contract; retain open.'
    elif kind in ('rest_day_work',):
        if key in rest:
            item['classification'] = 'our_input; exact REF rest-day work; accept through T-2.'
            item['route'] = 'T-2'
        else:
            item['classification'] = 'source_inconsistency; rest-day work item has no matching REF date; inspect and retain.'
    elif kind in ('public_holiday_work', 'holiday_work'):
        if key in ph:
            item['classification'] = 'our_input; exact REF PH work row; accept through T-2.'
            item['route'] = 'T-2'
        elif key in kph and date in ph_dates:
            item['classification'] = 'product; G-64 instance — legal-entity A-8 PH overlay reaches daily-wage K work; record each K item and accept through T-2.'
            item['existingGap'] = 'G-64'
            item['route'] = 'T-2'
        else:
            item['classification'] = 'source_inconsistency; PH work item has no matching REF date or G-64 K overlay; inspect and retain.'
    elif kind in ('over_16h_person_day', 'over_24h_person_day'):
        item['classification'] = 'our_input; synthetic person-day aggregate crosses the displayed threshold; retain with evidence.'
    else:
        item['classification'] = 'source_inconsistency; no exact REF row matches this queue item; preserve its text and leave open.'
    if item.get('ruleText') is None:
        item['ruleText'] = evidence.get('rule_text') or evidence.get('rule') or evidence.get('reason') or evidence.get('message') or item.get('resolutionNote')
    if kind == 'unauthorised_overtime':
        item['ruleText'] = f"policy={evidence.get('policy')}; policy_note={evidence.get('policy_note')}; unauthorised_seconds={evidence.get('unauthorised_seconds')}"
    elif kind == 'roster_mismatch':
        item['ruleText'] = f"actual_seconds={evidence.get('actual_seconds')}; roster_seconds={evidence.get('roster_seconds')}; tolerance_seconds={evidence.get('tolerance_seconds')}; deviation_vs_roster={evidence.get('deviation_vs_roster')}"

items = report['items']
ot_queue_keys = {(item.get('alias'), str(item.get('entryDate'))) for item in items if item.get('kind') == 'unauthorised_overtime'}
ot_missing = [row for row in source['overtime_authorisations'] if (row['alias'], row['date']) not in ot_queue_keys]
ph_excess = [row for row in ot_missing if row.get('expected_classification') == 'public_holiday_work']
ph_excess_hours = sum(float(row['authorisation_hours']) for row in ph_excess)
k_ph_excess = [row for row in ot_missing if row.get('expected_classification') == 'overtime' and (row['alias'],row['date']) in kph]
k_ph_excess_hours = sum(float(row['authorisation_hours']) for row in k_ph_excess)
if len(items) != 130 or len(ot_queue_keys) != 109 or len(ot_missing) != 21 or len(ph_excess) != 15 or abs(ph_excess_hours - 63.0) > 1e-9 or len(k_ph_excess) != 6 or abs(k_ph_excess_hours - 9.0) > 1e-9:
    raise SystemExit(f'GOLD05 queue/OT class reconciliation mismatch: items={len(items)}, otQueue={len(ot_queue_keys)}, missingOT={len(ot_missing)}, mPhExcess={len(ph_excess)}/{ph_excess_hours}, kG64Excess={len(k_ph_excess)}/{k_ph_excess_hours}')

shortfall_dates = source['rostered_shortfall_dates']
uncovered = [row for row in shortfall_dates if float(row.get('uncovered_absence_hours', 0) or 0) > 0]
uncovered_by_alias = {}
for row in uncovered:
    uncovered_by_alias[row['alias']] = uncovered_by_alias.get(row['alias'], 0) + 1
expected_uncovered = {'D06': 6, 'D13': 16, 'D14': 21}
if len(uncovered) != 43 or uncovered_by_alias != expected_uncovered:
    raise SystemExit(f'GOLD05 uncovered-shortfall source totals changed: {uncovered_by_alias}')

report['items'] = items
report['queueCounts'] = {kind: sum(item.get('kind') == kind for item in items) for kind in sorted({item.get('kind') for item in items})}
report['byKind'] = {kind: [item for item in items if item.get('kind') == kind] for kind in report['queueCounts']}
report['expectedQueueNoise'] = {
    'uncoveredShortfallDates': len(uncovered), 'byAlias': expected_uncovered,
    'futureOpenEndedRosterRows': sum(item.get('kind') == 'roster_mismatch' and str(item.get('entryDate','')) > '2026-05' for item in items),
    'mayAggregateSummaryRows': [
        {'alias': item.get('alias'), 'entryDate': item.get('entryDate'), 'evidence': item.get('evidence'), 'classification': item.get('classification')}
        for item in items if item.get('kind') == 'roster_mismatch' and item.get('entryDate') == '2026-05'
    ],
}
report['otQueueVsA17Plan'] = {
    'openT7UnauthorizedOvertimeRows': len(ot_queue_keys), 'A17PlanRows': len(source['overtime_authorisations']),
    'A17PlanRowsNotRenderedAsUnauthorizedOvertime': len(ot_missing),
    'mMonthlyPhDateExcessRows': len(ph_excess), 'mMonthlyPhDateExcessHours': f'{ph_excess_hours:.2f}',
    'kG64OverlayExcessRows': len(k_ph_excess), 'kG64OverlayExcessHours': f'{k_ph_excess_hours:.2f}',
    'rule': '15 M PH-date excess rows (63 h) stay classified as PH and are not separately paid as OT; 6 K excess rows (9 h) sit on G-64 PH overlay dates. All 21 still require the exact A-17 authorization input.'
}
report['summaryMismatches'] = []
report['unresolvedItemClasses'] = [item for item in items if str(item.get('classification','')).startswith(('source_inconsistency','product candidate'))]
report['classificationReplay'] = 'Classes recalculated from the saved one-time T-7 UI/SQL readback and REF sidecar after a harness type mismatch; no T-7 or SQL reread and no queue decision issued.'
REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

with (RUN / 'data/stage2-gold05-queue-classifications.csv').open('w', encoding='utf-8', newline='') as stream:
    writer = csv.DictWriter(stream, fieldnames=['id','alias','entryDate','kind','status','classification','existingGap','route','ruleText'], extrasaction='ignore')
    writer.writeheader()
    writer.writerows(items)
print(json.dumps({'uiItemCount': report['uiItemCount'], 'databaseItemCount': report['databaseItemCount'], 'queueCounts': report['queueCounts'],
  'uncoveredShortfallDates': len(uncovered), 'futureOpenEndedRosterRows': report['expectedQueueNoise']['futureOpenEndedRosterRows'],
  'otQueueVsA17Plan': report['otQueueVsA17Plan'], 'unresolvedClassCount': len(report['unresolvedItemClasses'])}, ensure_ascii=False))
