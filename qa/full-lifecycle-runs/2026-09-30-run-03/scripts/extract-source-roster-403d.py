import json
import posixpath
import re
import zipfile
from datetime import date, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

root = Path('/Users/montaser/projects/corex-customers/tajwal')
run = root / 'qa/full-lifecycle-runs/2026-09-30-run-03'
workbook_path = root / 'docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx'
rows = {'QA-E01': 5, 'QA-E02': 11, 'QA-E03': 4, 'QA-E04': 4}
main_ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
office_rel_ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
package_rel_ns = 'http://schemas.openxmlformats.org/package/2006/relationships'
with zipfile.ZipFile(workbook_path) as archive:
    workbook_xml = ET.fromstring(archive.read('xl/workbook.xml'))
    relationships_xml = ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))
    rel_id = next(sheet.attrib[f'{{{office_rel_ns}}}id'] for sheet in workbook_xml.findall(f'.//{{{main_ns}}}sheet') if sheet.attrib.get('name') == 'Roster')
    target = next(rel.attrib['Target'] for rel in relationships_xml.findall(f'{{{package_rel_ns}}}Relationship') if rel.attrib.get('Id') == rel_id)
    sheet_path = target.lstrip('/') if target.startswith('/') else posixpath.normpath(posixpath.join('xl', target))
    sheet_xml = ET.fromstring(archive.read(sheet_path))
    try:
        strings_xml = ET.fromstring(archive.read('xl/sharedStrings.xml'))
        shared_strings = [''.join((text.text or '') for text in item.findall(f'.//{{{main_ns}}}t')) for item in strings_xml.findall(f'{{{main_ns}}}si')]
    except KeyError:
        shared_strings = []
    sheet_cells = {}
    for cell in sheet_xml.findall(f'.//{{{main_ns}}}sheetData/{{{main_ns}}}row/{{{main_ns}}}c'):
        reference = cell.attrib.get('r', '')
        match = re.fullmatch(r'([A-Z]+)([0-9]+)', reference)
        if not match:
            continue
        letters, row_number = match.groups()
        col_number = 0
        for letter in letters:
            col_number = col_number * 26 + ord(letter) - 64
        value_node = cell.find(f'{{{main_ns}}}v')
        value = None if value_node is None else value_node.text
        if cell.attrib.get('t') == 's' and value is not None:
            value = shared_strings[int(value)]
        elif cell.attrib.get('t') == 'inlineStr':
            value = ''.join((text.text or '') for text in cell.findall(f'.//{{{main_ns}}}t'))
        sheet_cells[(int(row_number), col_number)] = value

def as_date(value):
    if isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', value.strip()):
        return value.strip()
    if value is not None:
        try:
            return (date(1899, 12, 30) + timedelta(days=int(float(value)))).isoformat()
        except (ValueError, TypeError):
            pass
    return None

def hours(value):
    if value is None or value == '':
        return 0.0
    return float(str(value).strip().replace(',', '.'))

def runs(values):
    out = []
    for (day, value) in values:
        kind = 'rest' if value == 0 else f'{value:g}h'
        if out and out[-1]['kind'] == kind:
            out[-1]['to'] = day
            out[-1]['days'] += 1
        else:
            out.append({'from': day, 'to': day, 'days': 1, 'kind': kind})
    return out

def shortest_period(values, maximum=56):
    for period in range(1, min(maximum, len(values)) + 1):
        if all(values[i] == values[i % period] for i in range(len(values))):
            return period
    return None

employees = []
for alias, row in rows.items():
    dated = []
    for col in sorted(c for r, c in sheet_cells if r == 2 and c >= 3):
        day = as_date(sheet_cells.get((2, col)))
        if day:
            dated.append((day, hours(sheet_cells.get((row, col)))))
    values = [value for _, value in dated]
    period = shortest_period(values)
    employees.append({
        'alias': alias,
        'sheet': 'Roster',
        'sourceRow': row,
        'days': len(dated),
        'from': dated[0][0] if dated else None,
        'to': dated[-1][0] if dated else None,
        'shortestExactPeriodDays': period,
        'firstPeriodValues': values[:period] if period else None,
        'julyRuns': runs([(d, h) for d, h in dated if d.startswith('2026-07')]),
        'dayHours': [{'date': d, 'hours': h} for d, h in dated],
    })

out = {'sourceFile': 'Phosphate_Salary_7_2026.xlsx', 'sheet': 'Roster', 'readOnly': True, 'identitiesOmitted': True, 'employees': employees}
(run / 'data/c0-source-roster-403days.json').write_text(json.dumps(out, ensure_ascii=False, indent=2) + '\n')
print(json.dumps([{k: v for k, v in emp.items() if k != 'dayHours'} for emp in employees], ensure_ascii=False, indent=2))
