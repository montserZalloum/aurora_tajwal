"""Independent written-rule oracle, prepared before reading any new payslip.

Run-01 system_calculation is the classification schema; FR-ATT-3/PD-697
supersede its quarter-hour quantities. Use original clocks plus the explicitly
documented Run-01 reviewer decisions, never app code or observed money.
"""
from pathlib import Path
from decimal import Decimal, ROUND_DOWN, getcontext
from datetime import datetime, timedelta
import json
getcontext().prec = 50
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
RUN = 'qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
historical = json.loads((ROOT / RUN / 'calc/expected.json').read_text())
D = Decimal
tax_inputs = json.loads((HERE / 'tax-workaround.json').read_text())
four = lambda value: str(value.quantize(D('0.0001'), rounding=ROUND_DOWN))
for directory in sorted(HERE.glob('c[0-9][0-9]-*')):
    p = directory / 'input.json'
    x = json.loads(p.read_text())
    old = next(e for e in historical['employees'] if e['alias'] == x['alias'])
    events = []
    for punch in x['sourcePunches']:
        if any(punch['date'] == row['date'] and punch['time'] == row['time'] for row in x['discards']):
            continue
        events.append(dict(punch, instant=datetime.fromisoformat(punch['date']+'T'+punch['time'])))
    for repair in x['repairs']:
        if repair['kind'] == 'replace': continue
        dt = datetime.fromisoformat(repair['date']+'T'+repair['missingTime'])
        if repair['kind'] == 'complete-out' and repair['missingTime'] <= repair['existingTime']: dt += timedelta(days=1)
        events.append(dict(row=repair['source'],date=dt.date().isoformat(),time=repair['missingTime'],state='Check Out' if repair['kind']=='complete-out' else 'Check In',instant=dt))
    events.sort(key=lambda event: event['instant'])
    pending, previous, pairs, duplicates = [], {}, [], []
    for event in events:
        last = previous.get(event['state'])
        if last and (event['instant']-last['instant']).total_seconds() <= 180:
            duplicates.append(event['row']); continue
        previous[event['state']] = event
        if event['state'] == 'Check In': pending.append(event); continue
        eligible = [item for item in pending if 0 < (event['instant']-item['instant']).total_seconds() <= 72000]
        if not eligible: continue
        start = eligible[0]  # FR-ATT-3: oldest pending IN within 20 h
        pending.remove(start)
        seconds = int((event['instant']-start['instant']).total_seconds())
        if seconds < 300: continue
        replacement = next((row for row in x['repairs'] if row['kind']=='replace' and row['date']==start['date']), None)
        if replacement:
            begin = datetime.fromisoformat(start['date']+'T'+replacement['inTime'])
            end = datetime.fromisoformat(start['date']+'T'+replacement['outTime'])
            if end <= begin: end += timedelta(days=1)
            seconds = int((end-begin).total_seconds())
        pairs.append(dict(date=start['date'],in_row=start['row'],out_row=event['row'],seconds=seconds))
    daily = []
    for day, hours in enumerate(x['days'],1):
        date = f'2026-07-{day:02}'
        seconds = sum(pair['seconds'] for pair in pairs if pair['date']==date)
        daily.append(dict(date=date,device_seconds=seconds,required_seconds=hours*3600,basic_seconds=min(seconds,hours*3600)))
    required = D(sum(x['days']))
    basic_seconds = sum(row['basic_seconds'] for row in daily)
    hourly = D(x['salary']) / required
    # Run-02 complete 100% leave schedules replace the run-01 empty-tier defect.
    annual_seconds = sick_seconds = 0
    for leave in x['leaves']:
        covered = [row for row in daily if leave['from'] <= row['date'] <= leave['to']]
        # BR-10a: balance is DAYS; run-02 opening E25 ANNUAL=2.00 days.
        # Cap the four-day request at the first two roster days (24 h).
        if x['alias']=='E25' and leave['type']=='إجازة سنوية': covered=covered[:2]
        seconds = sum(row['required_seconds'] for row in covered)
        if leave['type'] == 'إجازة سنوية': annual_seconds += seconds
        else: sick_seconds += seconds
    basic = D(basic_seconds)/3600*hourly
    annual = D(annual_seconds)/3600*hourly
    sick = D(sick_seconds)/3600*hourly
    ss = D(x['salary'])*D('0.075')  # June-30 QA hire convention; enrolled registered wage.
    allowance = D(old['lines'][next(i for i,l in enumerate(old['lines']) if l['line_id']=='personal_allowance')]['system_by_written_rule']['value'])
    deduction = D(x['otherDeduction'])
    recovery = D('333.3333') if x['advance'] else D(0)
    # Golden 2026-10-14 oracle: annualise taxable EARNINGS before deductions,
    # subtract 9000, apply static bands, divide by 12. No app calculator imports.
    taxable_monthly = basic + annual + sick + allowance
    annual_taxable = max(taxable_monthly * 12 - D(tax_inputs['annual_exemption']), D(0))
    annual_tax = D(0)
    for band in tax_inputs['brackets']:
        lower = D(band['lower'])
        upper = D(band['upper']) if band['upper'] is not None else annual_taxable
        annual_tax += max(min(annual_taxable, upper) - lower, D(0)) * D(band['rate'])
    tax = D(four(annual_tax / 12))  # PD-20: tax line truncates to four places too.
    before_tax_net = sum((D(four(value)) for value in [basic,annual,sick,allowance]),D(0))-ss-deduction-recovery
    expected = dict(required_hours=four(required),basic_hours=four(D(basic_seconds)/3600),basic_seconds=str(basic_seconds),
                    basic_pay=four(basic),annual_leave_pay=four(annual),sick_leave_pay=four(sick),personal_allowance=four(allowance),
                    social_security=four(ss),income_tax=four(tax),other_deduction=four(deduction),advance_recovery=four(recovery),
                    net=four(before_tax_net-tax))
    provenance = {key:f'derive-expected.py: {key}; FR-ATT-3/14, FR-PAY-1/3/6, BR-9, PD-20/697; original clocks and documented reviewer inputs' for key in expected}
    provenance['personal_allowance'] = f'{RUN}/calc/expected.json#employees[alias={x["alias"]}].lines[line_id=personal_allowance].system_by_written_rule.value'
    provenance['income_tax'] = tax_inputs['oracle_source'] + '; tax-workaround.json (G-28 / TAX-JO2026 under R-INCOME-TAX); PD-20 line TRUNC4'
    note = 'E39 SI-033: conditional on reproducing BOTH run-01 UI-approved requests; source overlap is not adjudicated by this QA fixture.' if x['alias']=='E39' else 'Includes source annual leave at corrected 100% tier, personal allowance/advance when present, and E20 source deduction.'
    result = dict(alias=x['alias'],expected=expected,tax_workaround=dict(label=tax_inputs['label'],source=tax_inputs['source'],oracle_source=tax_inputs['oracle_source'],taxable_monthly_base=str(taxable_monthly),annual_exemption=tax_inputs['annual_exemption'],annual_taxable=str(annual_taxable),annual_tax=str(annual_tax),monthly_tax_untruncated=str(annual_tax/12),monthly_tax=four(tax),written_rule_net_before_tax=four(before_tax_net)),provenance=provenance,daily=daily,pairs=pairs,duplicate_source_rows=duplicates,
                  historical_system_calculation={k:v for k,v in old['system_calculation'].items() if isinstance(v,str)},
                  historical_written_lines={line['line_id']:line['system_by_written_rule'].get('value') for line in old['lines']},
                  workbook_comparison_only={line['line_id']:line['workbook'].get('value') for line in old['lines']},
                  source_inconsistency_ids=old['source_inconsistency_ids'],conditions=note)
    (directory/'expected.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    x['expected']=expected
    p.write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n')
    print(directory.name, expected)
