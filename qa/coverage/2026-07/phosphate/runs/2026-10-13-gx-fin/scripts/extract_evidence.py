#!/usr/bin/env python3
"""Read workbook copy and two snapshots; emit alias-only evidence. Never writes DB/workbook."""
import hashlib
import json
import os
import re
import subprocess
import unicodedata
from pathlib import Path
from openpyxl import load_workbook

OUT = Path(__file__).resolve().parents[1]
BOOK = OUT / 'Phosphate_Salary_7_2026.xlsx'
ORIGINAL = Path('/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx')
f = load_workbook(BOOK, data_only=False)
v = load_workbook(BOOK, data_only=True)

def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKC', s or '') if not c.isspace())

names = {norm(v['SALARY'][f'B{r}'].value): f'E{r-26:02}' for r in range(27, 67)}

def cell(sheet, address):
    return {'formula_or_value': f[sheet][address].value, 'cached': v[sheet][address].value}

workbook = {'sha256': hashlib.sha256(BOOK.read_bytes()).hexdigest(),
            'original_sha256': hashlib.sha256(ORIGINAL.read_bytes()).hexdigest(),
            'sheets': f.sheetnames, 'calendar_days': cell('SALARY', 'A3'), 'employees': {}, 'roster': {}}
assert workbook['sha256'] == workbook['original_sha256']
for r in range(27,67):
    alias = f'E{r-26:02}'
    # Identity/bank fields are deliberately excluded.
    data = {'salary_row': r, 'cells': {c.coordinate: cell('SALARY', c.coordinate)
            for row in f['SALARY'].iter_rows(min_row=r,max_row=r,min_col=3,max_col=69) for c in row}}
    for sheet, rownum in [('الدوام',r-25),('Friday',r-1),('Annual',r-25),('Sick',r-25)]:
        data[sheet] = {c.coordinate: cell(sheet,c.coordinate) for c in f[sheet][rownum]
                       if c.column >= 4 and (isinstance(c.value,(int,float)) or c.data_type == 'f')
                       and not isinstance(v[sheet][c.coordinate].value,str)}
    workbook['employees'][alias] = data
for r in range(4,26):
    code = v['SALARY'][f'E{r}'].value
    if code:
        workbook['roster'][code] = {c.coordinate: cell('SALARY',c.coordinate)
            for row in f['SALARY'].iter_rows(min_row=r,max_row=r,min_col=6,max_col=37) for c in row}
(OUT/'evidence/workbook.json').write_text(json.dumps(workbook,ensure_ascii=False,indent=2,default=str)+'\n')

def select(db, sql):
    assert sql.lstrip().upper().startswith('SELECT ')
    env = dict(os.environ, PGOPTIONS='-c default_transaction_read_only=on')
    query = 'SELECT COALESCE(json_agg(t),\'[]\'::json) FROM ('+sql+') t'
    raw = subprocess.check_output(['psql',f'postgres://tajwal:tajwal@localhost:5433/{db}',
                                  '-X','-v','ON_ERROR_STOP=1','-At','-c',query],env=env,text=True)
    return json.loads(raw)

QUERIES = {
 'contracts': 'SELECT c.*, ct.code AS contract_type_code FROM employment_contract c LEFT JOIN contract_type ct ON ct.id=c.contract_type_id',
 'payslips': 'SELECT p.*, r.sequence, r.version_kind, r.status AS run_status, r.frozen, r.rule_snapshot_id, r.computed_at FROM payslip p JOIN payroll_run r ON r.id=p.payroll_run_id',
 'lines': 'SELECT id,payslip_id,line_type,hour_class,quantity_seconds,quantity::text,unit_rate::text,exact_amount::text,amount::text,rule_id,rule_set_id,rule_set_version,is_override,payable,source_status,sequence FROM payslip_line',
 'assessments': 'SELECT a.* FROM ss_assessment a',
 'classifications': 'SELECT d.* FROM day_classification d',
 'leaves': 'SELECT l.* FROM leave_request l',
 'projections': "SELECT p.* FROM rostering_projection p WHERE period='2026-07'",
 'attendance': "SELECT id,person_id,employment_contract_id,entry_date,device_seconds,payable_seconds,source_flag,out_of_roster,out_of_roster_accepted_at,voided_by_reattribution FROM attendance_record WHERE entry_date BETWEEN '2026-07-01' AND '2026-07-31'",
 'pairs': "SELECT id,person_id,employment_contract_id,entry_date,in_at,out_at,duration_seconds,origin,superseded_by_pair_id,accepted_at,held_by_item_id FROM punch_pair WHERE entry_date BETWEEN '2026-07-01' AND '2026-07-31'",
 'authorizations': 'SELECT id,scope_kind,scope_ref,from_date,to_date,hours_ceiling,consumed_seconds,status FROM overtime_authorization',
 'adjustments': "SELECT aa.id,ar.person_id,ar.entry_date,aa.attendance_record_id,aa.kind,aa.from_seconds,aa.to_seconds,aa.rule_id,aa.at FROM attendance_adjustment aa JOIN attendance_record ar ON ar.id=aa.attendance_record_id WHERE ar.entry_date BETWEEN '2026-07-01' AND '2026-07-31'",
 'settings': 'SELECT negative_net_policy FROM payroll_setting',
 'rounding_provenance': "SELECT id,scope_level,notes,parameters FROM rule WHERE kind='rounding'",
 'periods': 'SELECT id,year_month,status,snapshot_run_id,closed_at FROM accounting_period',
 'templates': 'SELECT id,kind,code,template_version,parameter_schema FROM rule_template',
 'rules': 'SELECT r.*, s.name AS rule_set_name, s.version, s.status AS rule_set_status, s.effective_from, s.effective_to FROM rule r JOIN rule_set s ON s.id=r.rule_set_id',
 'client_profiles': 'SELECT c.code AS client_code, s.id AS site_id, s.code AS site_code, sp.code AS profile_code, sp.rule_set_id FROM site s LEFT JOIN client c ON c.id=s.client_id LEFT JOIN site_profile sp ON sp.id=s.profile_id',
 'tables': "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name ~ 'day|snapshot|rule'",
}
for db in ['tajwal_qa_phosphate_snap_payroll_rerun_final','tajwal_qa_phosphate_snap_closed']:
    people = select(db,'SELECT id,name_ar,hire_date,status,ss_enrolled,ss_enrolled_from,ss_registered_wage,fingerprint_exempt FROM person')
    mapping = {p['id']: names.get(norm(p.pop('name_ar'))) for p in people}
    # Refuse to silently attribute an unmatched source name.
    assert all(mapping.values()), 'Unmatched snapshot identity; investigate locally before exporting.'
    for p in people:
        p['alias'] = mapping[p['id']]
    data = {'database':db,'people':people}
    for key,query in QUERIES.items():
        rows = select(db,query)
        for row in rows:
            if 'person_id' in row:
                row['alias'] = mapping.get(row['person_id'])
            if key in ['rules','contracts']:
                row.pop('notes',None)
        data[key] = rows
    (OUT/'evidence'/f'{db}.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print(db, 'aliases',len(people), 'payslips',len(data['payslips']), 'classifications',len(data['classifications']))
print('Workbook SHA256 verified:',workbook['sha256'])
