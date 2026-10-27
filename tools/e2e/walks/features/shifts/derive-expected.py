"""Independent source oracle. Run with a venv containing openpyxl and PyYAML.

No application modules, queries or captured results are inputs to this derivation.
"""
from pathlib import Path
from collections import Counter
import json
import hashlib
import openpyxl
import yaml

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
BOOK = 'docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx'
COHORT = 'docs/self-learning/cohorts/phosphate-2026-07/COHORT.md'
INVENTORY = 'docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
REFERENCE = 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json'
workbook = openpyxl.load_workbook(ROOT / BOOK, data_only=True)
roster, salary = workbook['Roster'], workbook['SALARY']
inventory = yaml.safe_load((ROOT / INVENTORY).read_text())
reference = json.loads((ROOT / REFERENCE).read_text())
people_by_row = {p['row']: p for p in inventory['employees']}
reference_by_row = {int(float(p['salary_row']['value'])): p for p in reference['employees']}
july = [c.column for c in roster[2] if getattr(c.value, 'year', None) == 2026 and c.value.month == 7]
assert len(july) == 31
counts = Counter(salary.cell(r, 5).value for r in range(27, 67))
# Roster defines crew calendars; SALARY!E associates every source person with one.
# Keep the previously taught employee first, then include EVERY other source member.
selected = {}
for code, first_row in [('B1', 44), ('B2', 65), ('B3', 51), ('B4', 47)]:
    members = [r for r in range(27, 67) if salary.cell(r, 5).value == code]
    assert first_row in members
    selected[code] = [first_row] + [r for r in members if r != first_row]
    assert len(selected[code]) == counts[code]

def source(sheet, cell):
    return f'{BOOK}#{sheet}!{cell}'

def value(v, src):
    return {'value': v, 'source': src}

shifts = [
    {'key': 'day', 'name': 'صباحي 12 ساعة', 'start': '06:00', 'end': '18:00', 'hours': 12},
    {'key': 'night', 'name': 'مسائي 12 ساعة', 'start': '18:00', 'end': '06:00', 'hours': 12},
    {'key': 'entry', 'name': 'نصف مسائي', 'start': '12:00', 'end': '18:00', 'hours': 6},
    {'key': 'exit', 'name': 'نصف صباحي', 'start': '06:00', 'end': '12:00', 'hours': 6},
]
for shift in shifts:
    shift['source'] = f'{COHORT}#Patterns — derived windows (Q-03), not explicit client clock times'
    shift['overnight'] = shift['key'] == 'night'

crews = []
for code, rows in selected.items():
    r = next(r for r in range(4, 12) if roster.cell(r, 2).value == code)
    hours = [int(roster.cell(r, c).value or 0) for c in july]
    assert sum(hours) == 204
    days = []
    for i, (c, h) in enumerate(zip(july, hours)):
        # Orientation comes from the COHORT's written dated blocks, independently of
        # cycle expansion. The Roster sheet contains hours, not clock windows.
        d = i + 1
        night = code == 'B2' or (code == 'B3' and (d <= 4 or d >= 26)) or (code == 'B4' and 12 <= d <= 18)
        key = 'rest' if not h else 'night' if night else 'day' if h == 12 else 'entry' if d in [12, 26] else 'exit'
        window = next((s for s in shifts if s['key'] == key), None)
        days.append({'date': f'2026-07-{d:02d}', 'hours': h, 'kind': key,
                     'window': None if window is None else [window['start'], window['end']],
                     'source': source('Roster', f'{openpyxl.utils.get_column_letter(c)}{r}'),
                     'window_source': f'{COHORT}#Patterns — {code} dated blocks and derived handover windows'})
    chosen = []
    for row in rows:
        p = people_by_row[row]
        assert salary.cell(row, 5).value == code
        assert salary.cell(row, 2).value == reference_by_row[row]['name']['value'] == p['name']
        chosen.append({'row': row, 'name': salary.cell(row, 2).value,
                       'sequence': value(salary.cell(row, 1).value, source('SALARY', f'A{row}')),
                       'badge': value(str(p['fingerprint']['export_employee_id']), f'{INVENTORY}#employees[row={row}].fingerprint.export_employee_id (Transaction export header)'),
                       'salary': value(f'{salary.cell(row, 3).value:.4f}', source('SALARY', f'C{row}')),
                       'job': value(salary.cell(row, 46).value, source('SALARY', f'AT{row}')),
                       'source': source('SALARY', f'B{row},E{row}'),
                       'required_hours': value(sum(hours), source('Roster', f'GB{r}:HF{r}')),
                       'work_days': value(sum(h > 0 for h in hours), source('Roster', f'GB{r}:HF{r}'))})
    crews.append({'code': code, 'name': roster.cell(r, 1).value, 'roster_row': r,
                  'required_hours': value(sum(hours), source('Roster', f'GB{r}:HF{r}')),
                  'work_days': value(sum(h > 0 for h in hours), source('Roster', f'GB{r}:HF{r}')),
                  'days': days, 'people': chosen,
                  'declaration': {
                      'heads': value(counts[code], source('SALARY', f'E27:E66 — COUNTIF({code}); Roster contains no headcount')),
                      'duty': value('12*1', f'{COHORT}#Patterns — full-shift duration; labelled daily-coverage demonstration, not a supplied client declaration'),
                      'source_calendar_hours': value(counts[code] * sum(hours), source('Roster', f'GB{r}:HF{r}') + ' × SALARY crew headcount; employee roster, not the coverage commitment'),
                      'screen_hours': value(counts[code] * 12 * 31, 'docs/requirements.md:334 BR-24 — heads × daily coverage hours × calendar days; illustrative 12*1 commitment, not a supplied client declaration'),
                      'rostered_heads': value(len(rows), f'Every {code} member in SALARY!E27:E66: rows {rows}'),
                      'rostered_hours': value(len(rows) * sum(hours), source('Roster', f'GB{r}:HF{r}') + f' × all {len(rows)} source crew members'),
                      'head_gap': value(counts[code] - len(rows), f'SALARY!E27:E66 {code} headcount minus all source crew members'),
                  }})

heads = sum(c['declaration']['heads']['value'] for c in crews)
rostered = sum(len(c['people']) for c in crews)
assert rostered == heads
expected = {'month': '2026-07', 'workbook': BOOK, 'workbook_sha256': hashlib.sha256((ROOT / BOOK).read_bytes()).hexdigest(),
            'organisation': {'client': value(salary['BW44'].value, source('SALARY', 'BW27:BW66')),
                             'site': value(salary['AS44'].value, source('SALARY', 'AS27:AS66 — source location column')),
                             'department': value(salary['AS44'].value, source('SALARY', 'AS27:AS66 — same source label retained'))},
            'shifts': shifts, 'crews': crews,
            'other_crews': [{'code': code, 'heads': counts[code], 'source': source('SALARY', 'E27:E66')} for code in ['A1', 'A3', 'A4']],
            'variance': {'declared_heads': heads, 'employed_heads': rostered, 'head_gap': heads - rostered,
                         'declared_seconds': heads * 12 * 31 * 3600,
                         'roster_seconds': sum(c['declaration']['rostered_hours']['value'] for c in crews) * 3600,
                         'seconds_gap': (heads * 12 * 31 - sum(c['declaration']['rostered_hours']['value'] for c in crews)) * 3600,
                         'source': 'All B1/B2/B3/B4 source members; SALARY!E27:E66 counts, Roster!GB8:HF11, docs/requirements.md:334 BR-24 daily coverage commitment'},
            'scope': 'Setup only. All 14 people in the four B crews. No attendance or payroll. A crews excluded: UI has no second-crew offset control.'}
(HERE / 'expected.json').write_text(json.dumps(expected, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'crews': [(c['code'], c['required_hours']['value'], c['work_days']['value'], len(c['people']), c['declaration']['heads']['value']) for c in crews], 'variance': expected['variance']}, ensure_ascii=False))
