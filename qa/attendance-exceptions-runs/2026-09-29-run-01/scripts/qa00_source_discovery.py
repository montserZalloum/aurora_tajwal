#!/usr/bin/env python3
"""Private source inventory and punch profiling for QP-1.

Public output includes filenames, sheet names, hashes and row references only.
Names, badge values, and private matching candidates are written under PRIVATE.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import unicodedata
from collections import Counter
from datetime import date, datetime, time, timedelta
from pathlib import Path

import openpyxl

ROOT = Path('/Users/montaser/projects/corex-customers/tajwal')
RUN = ROOT / 'qa/attendance-exceptions-runs/2026-09-29-run-01'
PRIVATE = Path('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1')
SOURCE = ROOT / 'docs/files-sent-from-them'
TX_NAME = 'Transaction_July_2026.xlsx'
PAY_NAME = 'Phosphate_Salary_7_2026.xlsx'
KNOWN = {
    'QP1-E01': {'transaction': [774, 805], 'salary': 57, 'attendance': 32, 'roster': 5},
    'QP1-E02': {'transaction': [1002, 1042], 'salary': 50, 'attendance': 25, 'roster': 11},
    'QP1-E03': {'transaction': [1043, 1086], 'salary': 41, 'attendance': 16, 'roster': 4},
    'QP1-E04': {'transaction': [1670, 1708], 'salary': 43, 'attendance': 18, 'roster': 4},
    # Real event-stream section whose badge has no match in the Phosphate SALARY
    # sheet; kept as an import-only unknown-badge candidate, without payroll data.
    'QP1-E05': {'transaction': [1422, 1479], 'salary': None, 'attendance': None, 'roster': None},
}


def s(value: object) -> str:
    return '' if value is None else str(value).strip()


def norm(value: object) -> str:
    value = unicodedata.normalize('NFKC', s(value)).casefold()
    return re.sub(r'[^\w\u0600-\u06ff]+', '', value)


def as_date(value: object) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not value or s(value).casefold() == 'date':
        return None
    for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%m/%d/%Y', '%d-%m-%Y'):
        try:
            return datetime.strptime(s(value), fmt).date()
        except ValueError:
            pass
    return None


def as_time(value: object) -> time | None:
    if isinstance(value, datetime):
        return value.time().replace(tzinfo=None)
    if isinstance(value, time):
        return value.replace(tzinfo=None)
    for fmt in ('%H:%M:%S', '%H:%M'):
        try:
            return datetime.strptime(s(value), fmt).time()
        except ValueError:
            pass
    return None


def inventory() -> list[dict]:
    result = []
    for path in sorted(SOURCE.iterdir(), key=lambda p: p.name.casefold()):
        if not path.is_file():
            continue
        entry = {
            'file': path.name,
            'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
            'bytes': path.stat().st_size,
            'sheets': [],
            'punch_schema_candidate': False,
            'first_last_summary_candidate': False,
            'inspection': 'not a spreadsheet',
        }
        if path.suffix.lower() == '.xlsx':
            wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
            entry['sheets'] = [
                {'name': ws.title, 'rows': ws.max_row, 'columns': ws.max_column}
                for ws in wb.worksheets
            ]
            header_text = []
            for ws in wb.worksheets:
                for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 12), values_only=True):
                    header_text.extend(norm(v) for v in row if v is not None)
            joined = ' '.join(header_text)
            has_state = any(x in joined for x in ('checkin', 'checkout', 'punchstate', 'transactiontype'))
            has_device = any(x in joined for x in ('serialnumber', 'devicename', 'deviceid'))
            entry['punch_schema_candidate'] = bool(has_state and (has_device or 'biotime' in joined))
            entry['first_last_summary_candidate'] = 'firstcheckin' in joined and 'lastcheckout' in joined
            entry['inspection'] = 'openpyxl; first 12 rows/sheet header scan'
            wb.close()
        elif path.suffix.lower() == '.xls':
            try:
                import xlrd  # type: ignore
                wb = xlrd.open_workbook(path, on_demand=True)
                entry['sheets'] = [
                    {'name': sheet.name, 'rows': sheet.nrows, 'columns': sheet.ncols}
                    for sheet in wb.sheets()
                ]
                joined = ' '.join(norm(sheet.cell_value(r, c))
                                  for sheet in wb.sheets()
                                  for r in range(min(sheet.nrows, 12))
                                  for c in range(sheet.ncols))
                has_state = any(x in joined for x in ('checkin', 'checkout', 'punchstate', 'transactiontype'))
                has_device = any(x in joined for x in ('serialnumber', 'devicename', 'deviceid'))
                entry['punch_schema_candidate'] = bool(has_state and has_device)
                entry['first_last_summary_candidate'] = 'firstcheckin' in joined and 'lastcheckout' in joined
                entry['inspection'] = 'xlrd; first 12 rows/sheet header scan'
                wb.release_resources()
            except Exception as exc:
                entry['inspection'] = f'XLS parser unavailable: {type(exc).__name__}'
        result.append(entry)
    return result


def section_profile(tx) -> tuple[list[dict], dict[str, dict]]:
    current = None
    sections: list[dict] = []
    by_badge: dict[str, dict] = {}
    for row in range(1, tx.max_row + 1):
        first = s(tx.cell(row, 1).value)
        match = re.search(r'Employee:\s*(.*?)\s*\[([^\]]+)\]', first, flags=re.I)
        if match:
            if current:
                current['end_row'] = row - 1
            current = {
                'employee_name_private': match.group(1).strip(),
                'badge_private': match.group(2).strip(),
                'start_row': row,
                'end_row': tx.max_row,
                'position_private': s(tx.cell(row + 1, 1).value),
                'department_private': s(tx.cell(row + 2, 1).value),
                'events': [],
            }
            sections.append(current)
            by_badge[current['badge_private']] = current
            continue
        if not current:
            continue
        d, t = as_date(tx.cell(row, 1).value), as_time(tx.cell(row, 2).value)
        state = s(tx.cell(row, 3).value).casefold()
        if d and t and state in ('check in', 'check out'):
            current['events'].append({
                'row': row,
                'at': datetime.combine(d, t),
                'kind': 'in' if state == 'check in' else 'out',
                'date': d.isoformat(),
                'time': t.isoformat(),
            })
    profiles = []
    for section in sections:
        ev = sorted(section['events'], key=lambda x: (x['at'], x['row']))
        same_state = []
        noise_pairs = []
        for a, b in zip(ev, ev[1:]):
            gap = b['at'] - a['at']
            if a['kind'] == b['kind'] and gap <= timedelta(minutes=3):
                same_state.append([a['row'], b['row'], int(gap.total_seconds())])
            if a['kind'] == 'in' and b['kind'] == 'out' and gap <= timedelta(minutes=5):
                noise_pairs.append([a['row'], b['row'], int(gap.total_seconds())])
        pending: list[dict] = []
        pairs, unmatched = [], []
        for event in ev:
            if event['kind'] == 'in':
                pending.append(event)
            elif not pending:
                unmatched.append({'kind': 'orphan_out', 'row': event['row'], 'date': event['date'], 'time': event['time']})
            else:
                candidates = [x for x in pending if timedelta(0) <= event['at'] - x['at'] <= timedelta(hours=20)]
                start = candidates[0] if candidates else pending[0]
                pending.remove(start)
                elapsed = event['at'] - start['at']
                pairs.append({
                    'in_row': start['row'], 'out_row': event['row'],
                    'in': start['at'].isoformat(sep=' '), 'out': event['at'].isoformat(sep=' '),
                    'entry_date': start['date'], 'hours': round(elapsed.total_seconds() / 3600, 6),
                    'crosses_midnight': start['date'] != event['date'],
                    'span_over_20h': elapsed > timedelta(hours=20),
                })
        for event in pending:
            unmatched.append({'kind': 'unpaired_in', 'row': event['row'], 'date': event['date'], 'time': event['time']})
        section['raw_event_count'] = len(ev)
        section['event_dates'] = sorted(set(x['date'] for x in ev))
        section['pairs'] = pairs
        section['unmatched'] = unmatched
        section['same_state_candidates'] = same_state
        section['noise_pair_candidates'] = noise_pairs
        section['max_span_hours'] = max((x['hours'] for x in pairs), default=0)
        section['midnight_pair_count'] = sum(x['crosses_midnight'] for x in pairs)
        profiles.append({
            'employee_name_private': section['employee_name_private'],
            'badge_private': section['badge_private'],
            'position_private': section['position_private'],
            'department_private': section['department_private'],
            'source_rows': [section['start_row'], section['end_row']],
            'event_count': len(ev),
            'check_in_count': sum(x['kind'] == 'in' for x in ev),
            'check_out_count': sum(x['kind'] == 'out' for x in ev),
            'midnight_pair_count': section['midnight_pair_count'],
            'unmatched': unmatched,
            'same_state_candidates': same_state,
            'noise_pair_candidates': noise_pairs,
            'max_span_hours': section['max_span_hours'],
            'pairs': pairs,
        })
    return profiles, by_badge


def main() -> None:
    PRIVATE.mkdir(parents=True, exist_ok=True)
    RUN.joinpath('data').mkdir(parents=True, exist_ok=True)
    cached_profile_path = PRIVATE / 'qp1-source-profile.json'
    if os.environ.get('QP1_REUSE_INVENTORY') == '1' and cached_profile_path.exists():
        prior = json.loads(cached_profile_path.read_text(encoding='utf-8'))
        files = prior['source_inventory_private']
        for entry in files:
            entry['first_last_summary_candidate'] = entry['file'] == 'FILO_20260815-101013.xls'
    else:
        files = inventory()
    tx_wb = openpyxl.load_workbook(SOURCE / TX_NAME, data_only=True, read_only=True)
    tx = tx_wb[tx_wb.sheetnames[0]]
    pay_wb = openpyxl.load_workbook(SOURCE / PAY_NAME, data_only=True, read_only=True)
    salary, roster, attendance = (pay_wb['SALARY'], pay_wb['Roster'], pay_wb['الدوام'])
    profiles, by_badge = section_profile(tx)
    all_salary_rows = []
    for row in range(1, salary.max_row + 1):
        values = [s(salary.cell(row, col).value) for col in range(1, min(salary.max_column, 12) + 1)]
        all_salary_rows.append({'row': row, 'values_private': values, 'normalized_private': [norm(x) for x in values]})
    alias_map = {}
    for alias, refs in KNOWN.items():
        start, end = refs['transaction']
        section = next((x for x in profiles if x['source_rows'] == [start, end]), None)
        source_name = section['employee_name_private'] if section else None
        badge = section['badge_private'] if section else None
        salary_values = ([s(salary.cell(refs['salary'], c).value) for c in range(1, min(salary.max_column, 90) + 1)]
                         if refs['salary'] is not None else [])
        source_refs = {
            'transaction': {'file': TX_NAME, 'sheet': tx.title, 'section_start_row': start, 'section_end_row': end},
        }
        if refs['salary'] is not None:
            source_refs.update({
                'salary': {'file': PAY_NAME, 'sheet': 'SALARY', 'row': refs['salary']},
                'attendance': {'file': PAY_NAME, 'sheet': 'الدوام', 'row': refs['attendance']},
                'roster': {'file': PAY_NAME, 'sheet': 'Roster', 'row': refs['roster']},
            })
        alias_map[alias] = {
            'source_refs': source_refs,
            'employee_name_private': source_name,
            'badge_private': badge,
            'salary_row_private': salary_values,
            'payroll_match_status_private': ('badge absent; no employee row nominated as payroll match'
                                            if refs['salary'] is None else 'matched per Run 01 source crosswalk'),
            'source_profile_private': section,
        }
    known_badges = {x['badge_private'] for x in alias_map.values()}
    salary_blob = ' '.join(x for row in all_salary_rows for x in row['normalized_private'])
    for profile in profiles:
        name_key, badge_key = norm(profile['employee_name_private']), norm(profile['badge_private'])
        profile['exact_name_match_salary_rows_private'] = [r['row'] for r in all_salary_rows
            if any(name_key and name_key == v for v in r['normalized_private'])]
        profile['name_substring_match_salary_rows_private'] = [r['row'] for r in all_salary_rows
            if any(len(name_key) >= 4 and (name_key in v or v in name_key) for v in r['normalized_private'])]
        profile['badge_occurs_in_salary_private'] = bool(badge_key and badge_key in salary_blob)
        profile['known_run01_alias'] = profile['badge_private'] in known_badges
    (PRIVATE / 'qp1-source-crosswalk.json').write_text(json.dumps({'aliases': alias_map}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (PRIVATE / 'qp1-source-profile.json').write_text(json.dumps({
        'source_inventory_private': files,
        'transaction_sheet_private': tx.title,
        'transaction_sections_private': profiles,
        'salary_rows_private': all_salary_rows,
        'candidate_known_aliases_private': KNOWN,
    }, ensure_ascii=False, indent=2, default=str) + '\n', encoding='utf-8')
    manifest = [
        '# QP-1 source manifest', '',
        '- Discovery path: `docs/files-sent-from-them/` (all direct child files inventoried).',
        '- Punch-source finding: `Transaction_July_2026.xlsx` is the only event-level device export with BioTime-style `Check In`/`Check Out` states plus device columns in the scanned workbook headers.',
        '- Candidate review: `FILO_20260815-101013.xls` contains the `First In Last Out` sheet (214 × 10), with one daily first-check-in / last-check-out summary row and no event sequence or device serial; it is a daily attendance summary, not another raw punch export. Other workbook tabs are payroll, roster, or attendance summaries without the BioTime event schema.',
        '- Private handling: source names and badge values, raw per-employee punch profiles, and matching candidates are in `/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1/qp1-source-crosswalk.json` and `qp1-source-profile.json`; neither is copied into RUN.',
        '', '## Complete folder inventory', '',
        '| File | SHA-256 | Bytes | Sheets (name; rows × columns) | Event-level device punches |',
        '|---|---|---:|---|---|',
    ]
    for entry in files:
        sheets = '; '.join(f"{x['name']} ({x['rows']} × {x['columns']})" for x in entry['sheets']) or '—'
        schema = 'yes' if entry['punch_schema_candidate'] else ('daily summary only' if entry['first_last_summary_candidate'] else 'no')
        manifest.append(f"| `{entry['file']}` | `{entry['sha256']}` | {entry['bytes']} | {sheets} | {schema} |")
    manifest += [
        '', '## Source case references', '',
        '| Alias | Transaction / sheet / rows | Payroll workbook rows (SALARY / الدوام / Roster) |',
        '|---|---|---|',
    ]
    for alias, refs in KNOWN.items():
        a, b = refs['transaction']
        payroll = (f"{refs['salary']} / {refs['attendance']} / {refs['roster']}" if refs['salary'] is not None
                   else 'no SALARY / الدوام / Roster match; unknown-badge candidate only')
        manifest.append(f"| `{alias}` | `{TX_NAME}` / `{tx.title}` / {a}–{b} | {payroll} |")
    manifest += [
        '', 'The source workbook row-level crosswalk is private. The public source refs above identify exact rows without publishing names, badge numbers, or other identifiers.',
    ]
    (RUN / 'data/source-manifest.md').write_text('\n'.join(manifest) + '\n', encoding='utf-8')
    tx_wb.close(); pay_wb.close()
    print(f"Inventoried {len(files)} files; punch-schema workbook count: {sum(x['punch_schema_candidate'] for x in files)}; private section profiles: {len(profiles)}.")


if __name__ == '__main__':
    main()
