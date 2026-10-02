"""Prepare minimal pseudonymised BioTime imports from already prepared QP-1 rows.

The spreadsheet artifact runtime is unavailable in this workspace; this copies the
existing XLSX ZIP package and changes only selected rows' dates and the report span.
"""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import json

ROOT = Path('/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01')
SOURCE = ROOT / 'data/imports/QP1-batch-1-july.xlsx'
DEST = ROOT / 'fix-retest-2/data'
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
ET.register_namespace('', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main')
with ZipFile(SOURCE) as z:
    sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    strings_xml = ET.fromstring(z.read('xl/sharedStrings.xml'))
    strings = [''.join(t.text or '' for t in si.iter(NS+'t')) for si in strings_xml]
    source_rows = {int(r.get('r')): r for r in sheet.find(NS+'sheetData')}
    package = {name:z.read(name) for name in z.namelist()}

def val(row_no, col):
    cell = next(c for c in source_rows[row_no] if re.match(r'^[A-Z]+', c.get('r','')).group() == col)
    v = cell.find(NS+'v')
    return strings[int(v.text)] if cell.get('t') == 's' and v is not None else v.text if v is not None else ''

assert 'QP1-E01' in val(63,'A') and val(64,'A') == 'Date'
checks = {86:('2026-07-08','17:57','Check In'), 85:('2026-07-09','06:31','Check Out'),
          84:('2026-07-09','17:32','Check In'), 83:('2026-07-10','06:30','Check Out')}
for row_no, expected in checks.items():
    assert tuple(val(row_no,col) for col in 'ABC') == expected, (row_no, expected)

def append_string(xml, value):
    idx = len(xml)
    si = ET.SubElement(xml, NS+'si')
    ET.SubElement(si, NS+'t').text = value
    return idx

specs = [
    ('A2-into-PH-rest.xlsx', [(85,'2026-06-17'),(86,'2026-06-16')], 'A2', [796,797]),
    ('B1-shape1-IN-only.xlsx', [(84,'2026-06-20')], 'B1 shape 1 IN', [795]),
    ('B1-shape1-OUT-only.xlsx', [(83,'2026-06-21')], 'B1 shape 1 OUT', [794]),
]
ledger = []
for filename, events, label, source_rows_original in specs:
    new_sheet = deepcopy(sheet)
    new_strings = deepcopy(strings_xml)
    target_data = new_sheet.find(NS+'sheetData')
    target_data.clear()
    selected = [(1,None),(2,None),(63,None),(64,None),*events]
    for new_index, (old_index, date) in enumerate(selected, start=1):
        row = deepcopy(source_rows[old_index])
        row.set('r', str(new_index))
        for cell in row:
            old_ref = cell.get('r','')
            column = re.match(r'^[A-Z]+',old_ref).group()
            cell.set('r',f'{column}{new_index}')
            if old_index == 2 and column == 'A':
                cell.find(NS+'v').text = str(append_string(new_strings,'From  2026-06-01 00:00:00  To  2026-07-01 00:00:00'))
            if date and column == 'A':
                cell.find(NS+'v').text = str(append_string(new_strings,date))
        target_data.append(row)
    dimension = new_sheet.find(NS+'dimension')
    if dimension is not None: dimension.set('ref',f'A1:J{len(selected)}')
    new_strings.set('count',str(len(new_strings)))
    new_strings.set('uniqueCount',str(len(new_strings)))
    output = DEST / filename
    with ZipFile(output,'w') as z:
        for name, content in package.items():
            if name == 'xl/worksheets/sheet1.xml': content = ET.tostring(new_sheet,encoding='utf-8',xml_declaration=True)
            if name == 'xl/sharedStrings.xml': content = ET.tostring(new_strings,encoding='utf-8',xml_declaration=True)
            z.writestr(name,content)
    with ZipFile(output) as z:
        verify_sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
        assert len(verify_sheet.find(NS+'sheetData')) == len(selected)
    ledger.append({'case':label,'file':filename,'source':'Transaction_July_2026.xlsx/20260804',
                   'source_rows':source_rows_original,'prepared_batch1_rows':[r for r,_ in events],
                   'changed':'date only','target_dates':[d for _,d in events],
                   'sha256':sha256(output.read_bytes()).hexdigest()})
(DEST/'derived-fixtures-ledger.json').write_text(json.dumps(ledger,indent=2)+'\n')
print(json.dumps(ledger))
