#!/usr/bin/env python3
"""Extract alias-only source events and prepare the two QP-1 import workbooks.

This uses Python's standard library only. The employee↔badge map is read from
PRIVATE and never written to RUN; generated workbooks contain synthetic aliases,
synthetic badge values and the synthetic A-15 device only.
"""
from __future__ import annotations

import json
import posixpath
import re
import copy
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path('/Users/montaser/projects/corex-customers/tajwal')
RUN = ROOT / 'qa/attendance-exceptions-runs/2026-09-29-run-01'
PRIVATE = Path('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1')
SOURCE = ROOT / 'docs/files-sent-from-them'
TX = SOURCE / 'Transaction_July_2026.xlsx'
PAY = SOURCE / 'Phosphate_Salary_7_2026.xlsx'
NS = {'a': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
BADGES = {f'QP1-E{i:02d}': str(9100 + i) for i in range(1, 7)}
DEVICE_SERIAL = 'QP1-PHX-DEV-01'
DEVICE_NAME = 'QP1 BioTime Export Device'


def col_index(ref: str) -> int:
    letters = re.match(r'[A-Z]+', ref).group(0)
    value = 0
    for ch in letters:
        value = value * 26 + ord(ch) - 64
    return value


def col_name(index: int) -> str:
    out = ''
    while index:
        index, rem = divmod(index - 1, 26)
        out = chr(65 + rem) + out
    return out


class Xlsx:
    def __init__(self, path: Path):
        self.path = path
        self.zip = zipfile.ZipFile(path, 'r')
        self.namelist = set(self.zip.namelist())
        self.shared = []
        if 'xl/sharedStrings.xml' in self.namelist:
            self.sst_root = ET.fromstring(self.zip.read('xl/sharedStrings.xml'))
            self.shared = [self._rich_text(si) for si in self.sst_root.findall('a:si', NS)]
        else:
            self.sst_root = ET.Element('{%s}sst' % NS['a'])
        wb = ET.fromstring(self.zip.read('xl/workbook.xml'))
        rels_root = ET.fromstring(self.zip.read('xl/_rels/workbook.xml.rels'))
        rels = {x.attrib['Id']: x.attrib['Target'] for x in rels_root}
        self.sheets = {}
        for item in wb.find('a:sheets', NS):
            target = rels[item.attrib['{%s}id' % NS['r']]].lstrip('/')
            if not target.startswith('xl/'):
                target = posixpath.normpath(posixpath.join('xl', target))
            self.sheets[item.attrib['name']] = target
        self.roots = {name: ET.fromstring(self.zip.read(target)) for name, target in self.sheets.items()}

    @staticmethod
    def _rich_text(si: ET.Element) -> str:
        return ''.join(t.text or '' for t in si.findall('.//a:t', NS))

    def rows(self, sheet: str) -> dict[int, ET.Element]:
        root = self.roots[sheet]
        sheet_data = root.find('a:sheetData', NS)
        return {int(row.attrib['r']): row for row in sheet_data.findall('a:row', NS)}

    def cells(self, sheet: str) -> dict[int, dict[int, ET.Element]]:
        return {rn: {col_index(c.attrib['r']): c for c in row.findall('a:c', NS)}
                for rn, row in self.rows(sheet).items()}

    def value(self, cell: ET.Element | None):
        if cell is None:
            return None
        typ = cell.attrib.get('t')
        if typ == 'inlineStr':
            return self._rich_text(cell.find('a:is', NS))
        v = cell.find('a:v', NS)
        raw = None if v is None else v.text
        if typ == 's' and raw is not None:
            return self.shared[int(raw)]
        return raw

    def close(self):
        self.zip.close()


def excel_date(value) -> date | None:
    if value is None or value == '':
        return None
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            try:
                return datetime.strptime(value, '%d/%m/%Y').date()
            except ValueError:
                pass
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if 25000 <= number <= 80000:
        return (datetime(1899, 12, 30) + timedelta(days=number)).date()
    return None


def number(value) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def set_string(cell: ET.Element, value: str, new_shared: list[str], index: dict[str, int]):
    cell.attrib['t'] = 's'
    for child in list(cell):
        if child.tag in ('{%s}v' % NS['a'], '{%s}is' % NS['a']):
            cell.remove(child)
    if value not in index:
        index[value] = len(new_shared)
        new_shared.append(value)
    v = ET.Element('{%s}v' % NS['a'])
    v.text = str(index[value])
    cell.append(v)


def safe_core_xml(data: bytes) -> bytes:
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return data
    for node in root.iter():
        if node.tag.endswith(('creator', 'lastModifiedBy')):
            node.text = 'QP1 QA fixture'
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def write_filtered_xlsx(src: Xlsx, dest: Path, sections: dict[str, tuple[int, int]],
                        chosen_source_rows: set[int] | None = None,
                        dates: dict[int, str] | None = None,
                        period_text: str | None = None):
    """Create a compact workbook with only selected sections/event rows."""
    sheet_name = next(iter(src.sheets))
    root = ET.fromstring(src.zip.read(src.sheets[sheet_name]))
    sheet_data = root.find('a:sheetData', NS)
    all_rows = {int(row.attrib['r']): row for row in sheet_data.findall('a:row', NS)}
    selected: list[tuple[int, ET.Element, str | None]] = []
    # Keep the title and export window. Source row 4 is a table header for the
    # first, unselected employee; without that employee header it is interpreted
    # as a punch before any section and the BioTime preview refuses the file.
    keep_global = {1, 2}
    selected_aliases = set()
    if chosen_source_rows is not None:
        selected_aliases = {alias for alias, (start, end) in sections.items()
                            if any(start <= source_row <= end for source_row in chosen_source_rows)}
    for old_row, row in all_rows.items():
        if old_row in keep_global:
            selected.append((old_row, row, None))
            continue
        for alias, (start, end) in sections.items():
            if (start <= old_row <= end and
                    (chosen_source_rows is None or old_row in chosen_source_rows or
                     (alias in selected_aliases and old_row in (start, start + 1)))):
                selected.append((old_row, row, alias))
                break
    selected.sort(key=lambda x: x[0])
    new_shared: list[str] = []
    shared_index: dict[str, int] = {}
    rewritten_rows = []
    old_to_new = {}
    for new_row, (old_row, row, alias) in enumerate(selected, 1):
        old_to_new[old_row] = new_row
        cloned = ET.fromstring(ET.tostring(row))
        cloned.attrib['r'] = str(new_row)
        for cell in cloned.findall('a:c', NS):
            old_ref = cell.attrib['r']
            ci = col_index(old_ref)
            cell.attrib['r'] = f'{col_name(ci)}{new_row}'
            if cell.attrib.get('t') == 's':
                raw = cell.find('a:v', NS)
                value = src.shared[int(raw.text)] if raw is not None and raw.text else ''
            elif cell.attrib.get('t') == 'inlineStr':
                value = Xlsx._rich_text(cell.find('a:is', NS))
            else:
                value = None
            if alias and old_row == sections[alias][0] and ci == 1:
                value = f'Employee: موظف {alias} تجريبي [{BADGES[alias]}]  Position: [QA Worker] Department: QP1-PHX-D1[1]'
            if alias and old_row > sections[alias][0] + 1 and ci == 8:
                value = DEVICE_SERIAL
            if alias and old_row > sections[alias][0] + 1 and ci == 9:
                value = DEVICE_NAME
            if dates and old_row in dates and ci == 1:
                value = dates[old_row]
            if old_row == 2 and ci == 1 and period_text:
                value = period_text
            if value is not None:
                set_string(cell, str(value), new_shared, shared_index)
        rewritten_rows.append(cloned)
    for child in list(sheet_data):
        sheet_data.remove(child)
    for row in rewritten_rows:
        sheet_data.append(row)
    dimension = root.find('a:dimension', NS)
    if dimension is not None:
        dimension.attrib['ref'] = f'A1:J{len(rewritten_rows)}'
    new_sst = ET.Element('{%s}sst' % NS['a'], {'count': str(sum(1 for row in rewritten_rows for c in row.findall('a:c', NS) if c.attrib.get('t') == 's')),
                                               'uniqueCount': str(len(new_shared))})
    for value in new_shared:
        si = ET.SubElement(new_sst, '{%s}si' % NS['a'])
        text = ET.SubElement(si, '{%s}t' % NS['a'])
        if value != value.strip():
            text.attrib[XML_SPACE] = 'preserve'
        text.text = value
    output_sheet = ET.tostring(root, encoding='utf-8', xml_declaration=True)
    output_sst = ET.tostring(new_sst, encoding='utf-8', xml_declaration=True)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dest, 'w', zipfile.ZIP_DEFLATED) as out:
        for info in src.zip.infolist():
            if info.filename == src.sheets[sheet_name]:
                out.writestr(copy.copy(info), output_sheet)
            elif info.filename == 'xl/sharedStrings.xml':
                out.writestr(copy.copy(info), output_sst)
            elif info.filename == 'docProps/core.xml':
                out.writestr(copy.copy(info), safe_core_xml(src.zip.read(info.filename)))
            else:
                out.writestr(copy.copy(info), src.zip.read(info.filename))
        if 'xl/sharedStrings.xml' not in src.namelist:
            # This export has a shared string table; keep a safe fallback for variants.
            out.writestr('xl/sharedStrings.xml', output_sst)
    return {'sheet': sheet_name, 'rows_written': len(rewritten_rows), 'source_rows': sorted(old_to_new)}


def main():
    crosswalk = json.loads((PRIVATE / 'qp1-source-crosswalk.json').read_text(encoding='utf-8'))['aliases']
    sections = {alias: (item['source_refs']['transaction']['section_start_row'],
                        item['source_refs']['transaction']['section_end_row'])
                for alias, item in crosswalk.items()}
    tx = Xlsx(TX)
    sheet_name = next(iter(tx.sheets))
    tx_cells = tx.cells(sheet_name)
    events = []
    for alias, (start, end) in sections.items():
        for row_no in range(start + 1, end + 1):
            row = tx_cells.get(row_no, {})
            first, raw_time, state = (tx.value(row.get(c)) for c in (1, 2, 3))
            parsed_day = excel_date(first)
            if not parsed_day or not raw_time or not state:
                continue
            state_text = str(state).strip().casefold()
            if state_text not in ('check in', 'check out'):
                continue
            time_text = str(raw_time).strip()
            if re.fullmatch(r'\d+(?:\.\d+)?', time_text):
                seconds = int(round(float(time_text) * 86400))
                time_text = f'{seconds // 3600:02d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}'
            elif len(time_text) == 5:
                time_text += ':00'
            events.append({'alias': alias, 'source_row': row_no, 'date': parsed_day.isoformat(),
                           'time': time_text, 'state': 'IN' if state_text == 'check in' else 'OUT'})

    # Salary workbook: source-cited rows only. No names or real identifiers enter RUN.
    pay = Xlsx(PAY)
    roster_cells = pay.cells('Roster')
    salary_cells = pay.cells('SALARY')
    attendance_cells = pay.cells('الدوام')
    roster_dates = {}
    for col, cell in roster_cells.get(2, {}).items():
        day = excel_date(pay.value(cell))
        if day and day.year == 2026:
            roster_dates[col] = day
    salary_cols = {
        'customer_attendance_hours': 37, 'customer_required_hours': 38,
        'customer_basic_hours': 39, 'customer_ot_125_hours': 40,
        'customer_holiday_hours': 41, 'customer_rest_day_hours': 43,
        'customer_basic_jod': 48, 'customer_ot_125_jod': 49,
        'customer_holiday_allowance_jod': 50, 'customer_ot15_or_rest_jod': 51,
        'customer_overtime_total_jod': 52, 'customer_allowances_jod': 55,
        'customer_gross_jod': 61, 'customer_ss_employee_jod': 62,
        'customer_advances_jod': 63, 'customer_advance2_jod': 64,
        'customer_other_deductions_jod': 65, 'customer_total_deductions_jod': 66,
        'customer_net_jod': 67, 'customer_displayed_bank_jod': 69,
    }
    source = {'workbook': 'Transaction_July_2026.xlsx', 'sheet': sheet_name,
              'events': events, 'roster': {}, 'customer_attendance': {}, 'customer_salary_lines': {}}
    for alias, item in crosswalk.items():
        refs = item['source_refs']
        if 'roster' not in refs:
            continue
        rr = refs['roster']['row']; sr = refs['salary']['row']; ar = refs['attendance']['row']
        source['roster'][alias] = [{'date': day.isoformat(), 'hours': round(number(pay.value(roster_cells.get(rr, {}).get(col))), 4)}
                                   for col, day in sorted(roster_dates.items(), key=lambda x: x[1])
                                   if day.month in (6, 7)]
        source['customer_attendance'][alias] = {f'2026-07-{d:02d}': round(number(pay.value(attendance_cells.get(ar, {}).get(d + 3))), 4)
                                                for d in range(1, 32)}
        row = salary_cells.get(sr, {})
        source['customer_salary_lines'][alias] = {
            key: round(number(pay.value(row.get(col))), 4) for key, col in salary_cols.items()
        }
        source['customer_salary_lines'][alias]['source_salary_rate_jod'] = round(number(pay.value(row.get(3))), 2)
        source['customer_salary_lines'][alias]['source_attendance_type'] = str(pay.value(row.get(47)) or '')
        source['customer_salary_lines'][alias]['customer_advance_total_jod'] = round(
            source['customer_salary_lines'][alias].pop('customer_advances_jod') +
            source['customer_salary_lines'][alias].pop('customer_advance2_jod'), 4)
        source['customer_salary_lines'][alias]['salary_row'] = sr
    (RUN / 'data/qp1-source-events.json').write_text(json.dumps(source, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (RUN / 'data/qp1-source-events.json').chmod(0o600)

    imports = RUN / 'data/imports'
    imports.mkdir(parents=True, exist_ok=True)
    # Keep July events and an Aug 1 checkout only when a July 31 IN is within
    # the configured 20-hour source-pair window. Aug 1 starts and same-day
    # activity belong to the next month and are not part of Batch 1.
    july_rows = {e['source_row'] for e in events if e['date'].startswith('2026-07-')}
    by_alias = {}
    for event in events:
        by_alias.setdefault(event['alias'], []).append(event)
    for alias, alias_events in by_alias.items():
        july31_ins = [datetime.fromisoformat(f"{e['date']}T{e['time']}") for e in alias_events
                      if e['date'] == '2026-07-31' and e['state'] == 'IN']
        for event in alias_events:
            if event['date'] != '2026-08-01' or event['state'] != 'OUT':
                continue
            checkout = datetime.fromisoformat(f"{event['date']}T{event['time']}")
            if any(timedelta(0) <= checkout - start <= timedelta(hours=20) for start in july31_ins):
                july_rows.add(event['source_row'])
    july = write_filtered_xlsx(tx, imports / 'QP1-batch-1-july.xlsx', sections, chosen_source_rows=july_rows)

    # Rows re-dated to the confirmed real adjacent-month holiday and a minimal
    # >20-hour span. Clocks, state, synthetic badge, and device are unchanged.
    derived_source_rows = {798, 799, 1018, 1019, 1020, 1021, 354, 356}
    remap_sections = {'QP1-E01': sections['QP1-E01'], 'QP1-E02': sections['QP1-E02'],
                      'QP1-E06': sections['QP1-E06']}
    derived_dates = {
        798: '2026-06-18', 799: '2026-06-17',
        1018: '2026-06-18', 1019: '2026-06-17',
        1020: '2026-06-17', 1021: '2026-06-16',
        # One minimal date-only derivation: the chosen real IN/OUT clock pair is
        # moved to June 15–16, making a 36 h 34 min interval under the written
        # oldest-pending rule. The other nearby duplicate-state source rows are
        # intentionally omitted from this derived batch.
        354: '2026-06-16', 356: '2026-06-15',
    }
    june = write_filtered_xlsx(
        tx, imports / 'QP1-batch-2-derived-june.xlsx', remap_sections, derived_source_rows,
        dates=derived_dates, period_text='From  2026-06-01 00:00:00  To  2026-07-01 00:00:00')
    result = {
        'public_dataset': 'data/qp1-source-events.json',
        'batch1': {'file': 'data/imports/QP1-batch-1-july.xlsx', **july, 'aliases': list(sections),
                   'punch_source_rows': sorted(july_rows), 'synthetic_badges': BADGES,
                   'included_next_month_checkout_rows': sorted(july_rows - {e['source_row'] for e in events if e['date'].startswith('2026-07-')})},
        'batch2': {'file': 'data/imports/QP1-batch-2-derived-june.xlsx', **june,
                   'source_rows': sorted(derived_source_rows), 'holiday_date': '2026-06-17',
                   'only_punch_field_changed': 'date', 'source_metadata_window_updated': True},
        'derived_cases': [
            {'case_id': 'QP1-D-MIDNIGHT-PH-WORKDAY-TO-PH', 'alias': 'QP1-E02', 'rows': [1021, 1020], 'dates': ['2026-06-16', '2026-06-17']},
            {'case_id': 'QP1-D-MIDNIGHT-PH-PH-TO-WORKDAY', 'alias': 'QP1-E02', 'rows': [1019, 1018], 'dates': ['2026-06-17', '2026-06-18']},
            {'case_id': 'QP1-D-MIDNIGHT-PH-REST', 'alias': 'QP1-E01', 'rows': [799, 798], 'dates': ['2026-06-17', '2026-06-18']},
            {'case_id': 'QP1-D-OVER20H-DATE-ONLY', 'alias': 'QP1-E06', 'rows': [356, 354], 'dates': ['2026-06-15', '2026-06-16'],
             'only_changed_field': 'date', 'reason': 'strict source-derived pairing produced no natural >20 h pair; this date-only shift creates one from real source punches'},
        ],
        'privacy': 'No original employee names, badges, identifiers, or unmatched workbook sections written to RUN.'
    }
    (RUN / 'data/QA04-import-preparation.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (RUN / 'data/QA04-import-preparation.json').chmod(0o600)
    print(json.dumps({'event_count': len(events), 'batch1': {'rows': july['rows_written'], 'file': 'QP1-batch-1-july.xlsx'},
                      'batch2': {'rows': june['rows_written'], 'file': 'QP1-batch-2-derived-june.xlsx'},
                      'derived_rows': len(derived_source_rows), 'aliases': list(sections)}, indent=2))
    tx.close(); pay.close()


if __name__ == '__main__':
    main()
