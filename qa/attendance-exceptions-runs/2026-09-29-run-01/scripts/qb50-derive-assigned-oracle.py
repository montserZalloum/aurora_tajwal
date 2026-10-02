import json
from decimal import Decimal, ROUND_DOWN
from pathlib import Path

data=Path('/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/data')
source=json.loads((data/'oracle-qp1.json').read_text())
patterns=json.loads((data/'QB50-assigned-pattern-days.json').read_text())
by_alias={}
for alias in ('QP1-E02','QP1-E04'):
    assignment={row['date']:row for row in patterns if row['alias']==alias}
    original=source['july_by_alias'][alias]
    pay=original['payroll_after_planned_lane_b_actions']
    rows=[]
    totals={key:Decimal(0) for key in ('basic','overtime','rest','holiday','withheld','payable')}
    for date,day in original['days_after_planned_lane_b_actions'].items():
        pattern=assignment[date]
        hours=Decimal(day['payable_hours_after_action'])
        roster=Decimal(pattern['seconds'])/Decimal(3600)
        if pattern['day_kind']=='rest':
            # Neither alias has a positive out-of-roster acceptance in Lane B.
            basic=overtime=rest=holiday=Decimal(0)
            withheld=hours
        else:
            basic=min(hours,roster)
            overtime=max(Decimal(0),hours-roster)
            rest=holiday=withheld=Decimal(0)
        classified={'basic':basic,'overtime':overtime,'rest':rest,'holiday':holiday,'withheld':withheld,'payable':hours}
        for key,value in classified.items():totals[key]+=value
        rows.append({'date':date,'source_rows':day['source_punch_rows'],'device_seconds':day['device_seconds'],
                     'manual_seconds':day['manual_seconds'],'rounded_payable_hours':str(hours),
                     'assigned_pattern':pattern['pattern'],'roster_kind':pattern['day_kind'],
                     'roster_hours':str(roster),'classification_hours':{k:str(v) for k,v in classified.items() if k!='payable'}})
    hourly=Decimal(pay['salary_rate_jod'])/Decimal(pay['required_hours_denominator'])
    # Phase-5 spec §2.3 formula line: truncate exact money at four decimals.
    four=lambda x:str(x.quantize(Decimal('0.0001'),rounding=ROUND_DOWN))
    basic_jod=hourly*totals['basic']
    ss=Decimal(pay['ss_employee_jod'])
    by_alias[alias]={'method':'Source-derived rounded payable days from frozen oracle + actually assigned R-5 pattern_day rows; per-day basic=min(payable,roster), OT=max(payable-roster,0); no July holiday; unaccepted rest is withheld.',
                     'rules':['docs/requirements.md §4.4 BR-1/BR-5; docs/phases/phase-3-attendance/spec.md §§2.8,2.10',
                              'docs/phases/phase-4-classification/spec.md §§2.2–2.3; qa/modules/M5-classification/RULES.md §A',
                              'docs/phases/phase-5-payroll/spec.md §§2.3–2.6; active A-10 nearest-quarter, authorisation, multipliers'],
                     'salary_rate_jod':pay['salary_rate_jod'],'required_hours_denominator':pay['required_hours_denominator'],
                     'hourly_jod_exact':str(hourly),'days':rows,'totals_hours':{k:str(v) for k,v in totals.items()},
                     'lines_jod':{'basic':four(basic_jod),'unauthorised_overtime_premium':'0.0000','rest':'0.0000','holiday':'0.0000','allowances':'0.0000','ss_employee':four(ss),'net_before_tax':four(basic_jod-ss)}}
(data/'QB50-assigned-roster-oracle.json').write_text(json.dumps(by_alias,ensure_ascii=False,indent=2)+'\n')
for alias,value in by_alias.items():print(alias,value['totals_hours'],value['lines_jod'])
