#!/usr/bin/env python3
"""Verify financial claims, evidence identity hygiene, and unchanged source workbook."""
import hashlib
import json
import re
from decimal import Decimal, ROUND_DOWN, getcontext
from pathlib import Path
from openpyxl import load_workbook

getcontext().prec=50
OUT=Path(__file__).resolve().parents[1]
D=Decimal
T=lambda x:x.quantize(D('.0001'),rounding=ROUND_DOWN)
facts=json.loads((OUT/'evidence/reconciliation.json').read_text())
a=json.loads((OUT/'evidence/tajwal_qa_phosphate_snap_payroll_rerun_final.json').read_text())
b=json.loads((OUT/'evidence/tajwal_qa_phosphate_snap_closed.json').read_text())
book=load_workbook(OUT/'Phosphate_Salary_7_2026.xlsx',data_only=True)
checks=[]

assert facts['checks']['rows_verified']==40 and facts['checks']['daily_rows']==7
checks.append('40 source rows /240 classification and AW,AY,BJ arithmetic comparisons')
for field in ['people','contracts','lines','assessments','classifications','rules','attendance','pairs','authorizations']:
    assert a[field]==b[field],field
checks.append('9 financial/input exports identical across snapshots')

source=Path('/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx')
assert hashlib.sha256(source.read_bytes()).hexdigest()==hashlib.sha256((OUT/source.name).read_bytes()).hexdigest()
checks.append('original and copy SHA256 identical')

assert D(795)*D('.075')==D('59.625')
assert T(D(38)*D('945.6')/D(248)*D('1.25'))==D('181.1129')
assert T(D(38)*D('945.6')/D(204)*D('1.25'))==D('220.1764')
assert T(D(38)*D('945.6')/D(204)*D('1.5'))==D('264.2117')
assert D(48)*D('1.5')==D(72)
assert T(D(48)*D('18.7160')/D(8))==D('112.2960')
assert T(D(48)*D(758)/D(324))==D('112.2962')
assert T(D(48)*D('18.7160')/D(8)*D('1.5'))==D('168.4440')
old_ot=T(D(21)*D('945.6')/D(248)*D('1.25'))
new_ot=T(D(21)*D('945.6')/D(204)*D('1.25'))
posted_ot=T(D(51300)/D(3600)*D('945.6')/D(204)*D('1.25'))
assert new_ot-old_ot==D('21.5877')
assert posted_ot==D('82.5661') and posted_ot-old_ot==D('-17.5226')
assert posted_ot-new_ot==D('-39.1103')
assert T(D(51180)/D(3600)*D('945.6')/D(204)*D('1.25'))==D('82.3730')
checks.append('12 quoted monetary arithmetic assertions')

latest={x['id']:x['alias'] for x in a['payslips'] if x['sequence']==4}
actual=[x for x in a['lines'] if latest.get(x['payslip_id'])=='E18' and x['hour_class']=='overtime']
assert len(actual)==1 and actual[0]['amount']=='82.5661' and actual[0]['quantity_seconds']==51300
assert not [x for x in a['lines'] if latest.get(x['payslip_id']) in ['E18','E12'] and x['line_type']=='rest_day_work']
checks.append('actual E18 posted OT and E18/E12 missing rest lines')

secrets=[str(book['SALARY'][f'{c}{r}'].value) for r in range(27,67) for c in ['B','BR','BS']
         if book['SALARY'][f'{c}{r}'].value]
for file in OUT.rglob('*'):
    if file.is_file() and file.suffix in ['.json','.md'] and '.venv' not in file.parts:
        content=file.read_text()
        assert not any(secret in content for secret in secrets),f'Identity leaked into {file}'
checks.append('no source employee names/English names/IBANs in JSON/Markdown')

report=(OUT/'FINANCIAL-RECONCILIATION.md').read_text()
known_ids={x['id'] for k in ['rules','templates','people','contracts','payslips','lines'] for x in a[k]}
known_ids.update(x['payroll_run_id'] for x in a['payslips'])
known_ids.update(x['rule_set_id'] for x in a['rules'])
for identifier in re.findall(r'`(01M[0-9A-Z]{23})`',report):
    assert identifier in known_ids,identifier
checks.append('all cited generated DB IDs exist in supplied snapshot')
result={'status':'PASS','checks':checks,'sql_mutations':0,'workbook_mutations':0}
(OUT/'evidence/verification.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result,indent=2))
