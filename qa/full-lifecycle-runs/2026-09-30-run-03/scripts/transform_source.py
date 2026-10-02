#!/usr/bin/env python3
"""Create a pseudonymized July Phosphate BioTime upload and source dataset.

Reads customer workbooks from docs/files-sent-from-them and writes only fictional
identities to this run. The real-name crosswalk is written under private-r03.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook, load_workbook

RUN = Path(__file__).resolve().parents[1]
PRIVATE = Path('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03')
SOURCE = Path('/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them')
TRANSACTION_FILE = SOURCE / 'Transaction_July_2026.xlsx'
SALARY_FILE = SOURCE / 'Phosphate_Salary_7_2026.xlsx'
PERIOD = '2026-07'
DEVICE_SERIAL = 'QA-PHX-R03-D1'
DEVICE_NAME = 'QA Phoenix BioTime Device R03'

COHORT = [
    {'alias': 'QA-E01', 'salary_row': 57, 'attendance_row': 32, 'pattern_code': 'A2', 'badge': 'R03-9301', 'fictional_name': 'موظف QA-E01 تجريبي', 'tx_header_row': 774},
    {'alias': 'QA-E02', 'salary_row': 50, 'attendance_row': 25, 'pattern_code': 'B4', 'badge': 'R03-9302', 'fictional_name': 'موظف QA-E02 تجريبي', 'tx_header_row': 1002},
    {'alias': 'QA-E03', 'salary_row': 41, 'attendance_row': 16, 'pattern_code': 'A1', 'badge': 'R03-9303', 'fictional_name': 'موظف QA-E03 تجريبي', 'tx_header_row': 1043},
    {'alias': 'QA-E04', 'salary_row': 43, 'attendance_row': 18, 'pattern_code': 'A1', 'badge': 'R03-9304', 'fictional_name': 'موظف QA-E04 تجريبي', 'tx_header_row': 1670},
]


def clean(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, time):
        return value.strftime('%H:%M:%S')
    if isinstance(value, Decimal):
        return str(value)
    return value


def text(value):
    if value is None:
        return ''
    if isinstance(value, datetime):
        return value.strftime('%Y-%m-%d')
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, time):
        return value.strftime('%H:%M:%S')
    if isinstance(value, float):
        return format(value, '.15g')
    return str(value)


def number(value):
    if value is None or value == '':
        return Decimal(0)
    return Decimal(str(value))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def section_end(ws, start: int) -> int:
    last_event = start + 1
    for row in range(start + 1, ws.max_row + 1):
        value = ws.cell(row, 1).value
        if isinstance(value, str) and value.startswith('Employee:'):
            return last_event
        if value not in (None, '') and ws.cell(row, 3).value in ('Check In', 'Check Out'):
            last_event = row
    return last_event


def transaction_badge(header: str) -> str:
    match = re.search(r'\[([^\]]+)\]\s*$', header)
    if not match:
        raise ValueError('selected source header has no bracketed badge')
    return match.group(1)


def main() -> None:
    (RUN / 'data/imports').mkdir(parents=True, exist_ok=True)
    (RUN / 'data').mkdir(exist_ok=True)
    (PRIVATE / 'raw').mkdir(parents=True, exist_ok=True)

    tx = load_workbook(TRANSACTION_FILE, data_only=True, read_only=True)
    salary = load_workbook(SALARY_FILE, data_only=True, read_only=True)
    tws = tx['20260804']
    sws = salary['SALARY']
    attendance = salary['الدوام']
    roster = salary['Roster']

    pattern_rows = {str(roster.cell(row, 2).value): row for row in range(4, roster.max_row + 1) if roster.cell(row, 2).value}
    tx_rows = []
    for item in COHORT:
        item['tx_end_row'] = section_end(tws, item['tx_header_row'])
        tx_rows.append(item['tx_header_row'])
    out = Workbook()
    ws = out.active
    ws.title = '20260804'
    ws['A1'] = tws['A1'].value
    ws['A2'] = tws['A2'].value
    write_row = 3
    employees = []
    private_aliases = {}
    source_refs = {}
    for item in COHORT:
        sr, ar = item['salary_row'], item['attendance_row']
        raw_tx_header = str(tws.cell(item['tx_header_row'], 1).value)
        original_badge = transaction_badge(raw_tx_header)
        # Private-only mapping: no original name or badge is copied to a run artifact.
        private_aliases[item['alias']] = {
            'salary_name': str(sws.cell(sr, 2).value),
            'transaction_header': raw_tx_header,
            'transaction_badge': original_badge,
            'salary_row': sr,
            'attendance_row': ar,
            'roster_row': pattern_rows[item['pattern_code']],
            'transaction_rows': [item['tx_header_row'], item['tx_end_row']],
        }

        tx_header = f"Employee: {item['fictional_name']} [{item['badge']}] Position: [QA Worker] Department: QA-PHX-R03-D1[QA-DEPT-01]"
        ws.cell(write_row, 1, tx_header)
        write_row += 1
        source_header_row = item['tx_header_row'] + 1
        headers = [tws.cell(source_header_row, c).value for c in range(1, 11)]
        for c, value in enumerate(headers, 1):
            ws.cell(write_row, c, value)
        write_row += 1

        punches = []
        for row in range(item['tx_header_row'] + 2, item['tx_end_row'] + 1):
            punch_date = tws.cell(row, 1).value
            state = tws.cell(row, 3).value
            if punch_date in (None, '') or str(punch_date).strip() == 'Date':
                continue
            values = [tws.cell(row, c).value for c in range(1, 11)]
            values[7] = DEVICE_SERIAL
            values[8] = DEVICE_NAME
            for c, value in enumerate(values, 1):
                ws.cell(write_row, c, value)
            punches.append({
                'source_row': row,
                'date': text(punch_date),
                'time': text(tws.cell(row, 2).value),
                'state': str(state),
                'mask': clean(tws.cell(row, 4).value),
                'temperature': clean(tws.cell(row, 5).value),
                'work_code': clean(tws.cell(row, 6).value),
                'work_code_alias': clean(tws.cell(row, 7).value),
                'device_serial': DEVICE_SERIAL,
                'device_name': DEVICE_NAME,
                'data_source': clean(tws.cell(row, 10).value),
            })
            write_row += 1
        write_row += 1

        roster_row = pattern_rows[item['pattern_code']]
        roster_hours = {}
        for col in range(3, roster.max_column + 1):
            day = roster.cell(2, col).value
            if isinstance(day, (datetime, date)) and day.year == 2026 and day.month == 7:
                key = day.date().isoformat() if isinstance(day, datetime) else day.isoformat()
                roster_hours[key] = number(roster.cell(roster_row, col).value)
        daily_source_hours = {f'2026-07-{day:02d}': number(attendance.cell(ar, day + 3).value) for day in range(1, 32)}

        source_hours = {
            'attendance_hours': number(sws.cell(sr, 37).value),       # AK
            'required_hours': number(sws.cell(sr, 38).value),         # AL
            'shift_hours': number(sws.cell(sr, 39).value),            # AM
            'overtime_1_25_hours': number(sws.cell(sr, 40).value),    # AN
            'public_holiday_leave_hours': number(sws.cell(sr, 41).value), # AO
            'holiday_allowance_hours': number(sws.cell(sr, 42).value), # AP
            'eid_1_5_hours': number(sws.cell(sr, 43).value),          # AQ
        }
        source_money = {
            'basic_pay': number(sws.cell(sr, 48).value),               # AV
            'overtime_1_25_pay': number(sws.cell(sr, 49).value),       # AW
            'public_holiday_leave_pay': number(sws.cell(sr, 50).value),# AX
            'eid_1_5_pay': number(sws.cell(sr, 51).value),             # AY
            'total_overtime_pay': number(sws.cell(sr, 52).value),      # AZ
            'allowances': number(sws.cell(sr, 53).value),              # BA
            'personal_allowances': number(sws.cell(sr, 54).value),     # BB
            'allowance_total': number(sws.cell(sr, 55).value),         # BC
            'salary_differences': number(sws.cell(sr, 56).value),      # BD
            'sick_leave_hours': number(sws.cell(sr, 57).value),        # BE
            'sick_leave_pay': number(sws.cell(sr, 58).value),          # BF
            'annual_leave_hours': number(sws.cell(sr, 59).value),      # BG
            'annual_leave_pay': number(sws.cell(sr, 60).value),        # BH
            'gross': number(sws.cell(sr, 61).value),                   # BI
            'ss_employee': number(sws.cell(sr, 62).value),             # BJ
            'current_advances': number(sws.cell(sr, 63).value),        # BK
            'old_advances': number(sws.cell(sr, 64).value),            # BL
            'deductions': number(sws.cell(sr, 65).value),               # BM
            'total_deductions': number(sws.cell(sr, 66).value),        # BN
            'net': number(sws.cell(sr, 67).value),                     # BO
            'remaining_advances': number(sws.cell(sr, 68).value),      # BP
        }
        employee = {
            'alias': item['alias'],
            'fictional_name': item['fictional_name'],
            'badge': item['badge'],
            'period': PERIOD,
            'attendance_type': 'shifts',
            'source_rate_jod': number(sws.cell(sr, 3).value),
            'source_job_title': str(sws.cell(sr, 4).value),
            'pattern_code': item['pattern_code'],
            'salary_row': sr,
            'attendance_row': ar,
            'roster_row': roster_row,
            'transaction_section_rows': [item['tx_header_row'], item['tx_end_row']],
            'roster_hours_by_date': {key: str(value) for key, value in roster_hours.items()},
            'source_daily_hours_by_date': {key: str(value) for key, value in daily_source_hours.items() if value != 0},
            'source_hours': {key: str(value) for key, value in source_hours.items()},
            'source_money_jod': {key: str(value) for key, value in source_money.items()},
            'punches': punches,
        }
        employees.append(employee)
        source_refs[item['alias']] = {
            'transaction': {'file': 'Transaction_July_2026.xlsx', 'sheet': '20260804', 'rows': [item['tx_header_row'], item['tx_end_row']]},
            'payroll': {'file': 'Phosphate_Salary_7_2026.xlsx', 'sheet': 'SALARY', 'row': sr},
            'daily_hours': {'file': 'Phosphate_Salary_7_2026.xlsx', 'sheet': 'الدوام', 'row': ar},
            'roster': {'file': 'Phosphate_Salary_7_2026.xlsx', 'sheet': 'Roster', 'row': roster_row, 'pattern_code': item['pattern_code']},
        }

    out.save(RUN / 'data/imports/QA-PHX-R03-2026-07-transactions.xlsx')
    # The CSV twin uses the same ten-column schema and raw, unquoted single-column headers.
    with (RUN / 'data/imports/QA-PHX-R03-2026-07-transactions.csv').open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.writer(f, lineterminator='\n')
        for row in ws.iter_rows():
            values = [text(cell.value) for cell in row]
            while values and values[-1] == '':
                values.pop()
            if len(values) == 1 and values[0].startswith('Employee:'):
                f.write(values[0] + '\n')
            else:
                writer.writerow(values)

    data = {
        'period': PERIOD,
        'timezone': 'Asia/Amman',
        'source_truth_notes': [
            'July source has no public-holiday dates for this cohort.',
            'The source workbook labels QA-E03 48.00 hours as Eid 1.5; the July calendar has no corresponding public holiday and its roster is zero on those dates. The oracle applies the written rest-day rule and records this as a source-label ambiguity.',
            'Source files do not state contract start dates, authorization documents, or tax brackets/exemptions.',
        ],
        'employees': employees,
    }
    (RUN / 'data/qa-source-data.json').write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str) + '\n', encoding='utf-8')

    private_map = {
        'private': True,
        'notice': 'Contains real employee names and source BioTime badges. Keep inside private-r03 only.',
        'aliases': private_aliases,
    }
    (PRIVATE / 'alias-map.json').write_text(json.dumps(private_map, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    source_manifest = {
        'period': PERIOD,
        'source_files': {
            'Transaction_July_2026.xlsx': {'path': 'docs/files-sent-from-them/Transaction_July_2026.xlsx', 'sha256': sha256(TRANSACTION_FILE), 'role': 'BioTime event source'},
            'Phosphate_Salary_7_2026.xlsx': {'path': 'docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx', 'sha256': sha256(SALARY_FILE), 'role': 'SALARY, daily hours, and 403-day roster source'},
        },
        'cohort': source_refs,
        'transformations': [
            'Kept source dates, times, punch states, masks, temperature, work codes, work-code aliases, and data-source values unchanged.',
            'Selected only the four employee sections cited below; preserved source event order and every selected raw event.',
            'Replaced each source identity header with its QA alias and fictional name, remapped the badge to R03-9301..R03-9304, and remapped device serial/name to QA-PHX-R03-D1 / QA Phoenix BioTime Device R03.',
            'Wrote a single-sheet OOXML workbook with the exact Transaction title/window/ten-column BioTime contract, plus a UTF-8 CSV fallback.',
            'The real-name/source-badge crosswalk is private-r03/alias-map.json and is not present in this run folder.',
        ],
        'punch_counts': {employee['alias']: len(employee['punches']) for employee in employees},
        'total_punches': sum(len(employee['punches']) for employee in employees),
    }
    (RUN / 'data/source-manifest.json').write_text(json.dumps(source_manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (PRIVATE / 'raw/selected-source-row-map.json').write_text(json.dumps({'source_refs': source_refs, 'source_punch_counts': source_manifest['punch_counts']}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    tx.close()
    salary.close()
    print(f"Created pseudonymized import workbook/CSV and source data for {len(employees)} aliases; {source_manifest['total_punches']} raw events; real-name crosswalk saved only under private-r03.")


if __name__ == '__main__':
    main()
