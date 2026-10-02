import json
from decimal import Decimal,ROUND_DOWN
from pathlib import Path

p=Path('/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/data')
oracle=json.loads((p/'oracle-qp1.json').read_text())
assigned=json.loads((p/'QB50-assigned-roster-oracle.json').read_text())
baseline=json.loads((p/'QB56-baseline-ui.json').read_text())['julySlips']
after={x['alias']:x['slip'] for x in json.loads((p/'QB30-P4-slips.json').read_text()) if x['month']=='2026-07'}
D=Decimal
money=lambda x:x.quantize(D('0.0001'),rounding=ROUND_DOWN)
def lines(slip):
    result={key:{'seconds':0,'jod':D(0)} for key in ('basic','ot_paid','ot_unpaid','rest','holiday','ss','tax')}
    for line in slip['lines']:
        typ=line['type'];seconds=int((line['quantity']or'0').replace(',',''));amount=D(line['amount'].replace(',',''))
        if 'الأجر الأساسي' in typ:key='basic'
        elif 'العمل الإضافي' in typ:key='ot_paid' if amount else 'ot_unpaid'
        elif 'يوم الراحة' in typ:key='rest'
        elif 'العطلة' in typ:key='holiday'
        elif 'حصة العامل' in typ:key='ss'
        elif 'ضريبة الدخل' in typ:key='tax'
        else:continue
        result[key]['seconds']+=seconds;result[key]['jod']+=amount
    return result
def serial(x):return {k:{'seconds':v['seconds'],'jod':str(v['jod'])} for k,v in x.items()}
result={}
for alias in ('QP1-E01','QP1-E02','QP1-E03','QP1-E04'):
    src=oracle['july_by_alias'][alias]['payroll_after_planned_lane_b_actions']
    rate=D(src['salary_rate_jod'])/D(src['required_hours_denominator'])
    if alias=='QP1-E02':
        after_basic=D(assigned[alias]['totals_hours']['basic']);before_basic=after_basic-D(12)
        expected={'basic_seconds':43200,'ot_seconds':0,'rest_seconds':0,'ot_paid_jod':D(0),'rest_jod':D(0),
                  'basic_jod':money(after_basic*rate)-money(before_basic*rate)}
    elif alias=='QP1-E01':
        expected={'basic_seconds':0,'ot_seconds':3600,'rest_seconds':0,'ot_paid_jod':D(0),'rest_jod':D(0),'basic_jod':D(0)}
    elif alias=='QP1-E03':
        expected={'basic_seconds':0,'ot_seconds':0,'rest_seconds':174600,
                  'ot_paid_jod':money(D('6.25')*rate*D('1.25')),
                  'rest_jod':money(D('48.5')*rate*D('1.50')),'basic_jod':D(0)}
    else:
        expected={'basic_seconds':0,'ot_seconds':0,'rest_seconds':0,'ot_paid_jod':D(0),'rest_jod':D(0),'basic_jod':D(0)}
    b=lines(baseline[alias]);a=lines(after[alias])
    observed={'basic_seconds':a['basic']['seconds']-b['basic']['seconds'],
              'ot_seconds':a['ot_paid']['seconds']+a['ot_unpaid']['seconds']-b['ot_paid']['seconds']-b['ot_unpaid']['seconds'],
              'rest_seconds':a['rest']['seconds']-b['rest']['seconds'],
              'basic_jod':a['basic']['jod']-b['basic']['jod'],
              'ot_paid_jod':a['ot_paid']['jod']-b['ot_paid']['jod'],
              'rest_jod':a['rest']['jod']-b['rest']['jod']}
    pass_=all(observed[k]==v for k,v in expected.items())
    result[alias]={'expected_delta':{k:str(v) if isinstance(v,D) else v for k,v in expected.items()},
                   'observed_delta':{k:str(v) if isinstance(v,D) else v for k,v in observed.items()},
                   'baseline_lines':serial(b),'after_lines':serial(a),
                   'baseline_net_display':baseline[alias]['net'],'after_net_display':after[alias]['net'],
                   'tax_delta_observed':str(a['tax']['jod']-b['tax']['jod']),
                   'verdict':'PASS' if pass_ else 'FAIL'}
(p/'QB56-baseline-vs-after.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print({k:v['verdict'] for k,v in result.items()})
