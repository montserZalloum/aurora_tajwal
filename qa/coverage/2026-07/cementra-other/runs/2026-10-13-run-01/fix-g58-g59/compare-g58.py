"""G-58 before/after/workbook comparison (13 Oct 2026).

usage: python -I compare-g58.py <workbook.xlsx> <employees.json> <before.json> <after.json> <out.md>
Reads the workbook read-only (openpyxl, data_only). Exit 0 = every person's TRUNC(net, 2) after
the fix equals the workbook (with the labelled tax workaround added back), 1 otherwise.
"""
import json, sys
from collections import defaultdict
from decimal import Decimal, ROUND_DOWN
import openpyxl

wb_path, emp_path, before_path, after_path, out_path = sys.argv[1:6]
rows = list(openpyxl.load_workbook(wb_path, data_only=True, read_only=True)['SALARY'].iter_rows(values_only=True))
hdr = rows[1]
NET = hdr.index('صافي الراتب ')
emps = json.load(open(emp_path))['employees']
workbook = {}
for e in emps:
    workbook[e['alias']] = sum(Decimal(str(rows[r['salary_row'] - 1][NET] or 0)) for r in e['source_rows'])

def load(path, nested):
    data = json.load(open(path))
    slips = data['slips'] if nested else data
    return slips

before, after = load(before_path, False), load(after_path, True)
t2 = lambda d: d.quantize(Decimal('0.01'), rounding=ROUND_DOWN)

def person(slips):
    agg = defaultdict(lambda: {'net': Decimal(0), 'tax': Decimal(0), 'allow': Decimal(0)})
    for s in slips:
        a = agg[s['alias']]
        a['net'] += Decimal(s['net'])
        for l in s['lines']:
            if l['line_type'] == 'income_tax': a['tax'] += Decimal(l['amount'])
            if l['line_type'].startswith('allowance'): a['allow'] += Decimal(l['amount'])
    return agg

pb, pa = person(before), person(after)
# Line-level: every non-allowance line must be identical before/after.
def keyed(slips):
    out = {}
    for s in slips:
        for i, l in enumerate(s['lines']):
            out[(s['contract_id'], i, l['line_type'])] = l
    return out
kb, ka = keyed(before), keyed(after)
changed = [(k, kb.get(k, {}).get('amount'), ka.get(k, {}).get('amount')) for k in sorted(set(kb) | set(ka))
           if kb.get(k, {}).get('amount') != ka.get(k, {}).get('amount')]
# income_tax is person-level and its base includes the allowance lines (F-05 workaround): it follows them.
DERIVED = {'income_tax'}
non_allowance_changes = [c for c in changed if not c[0][2].startswith('allowance') and c[0][2] not in DERIVED]

lines = ['# G-58 — before / after / workbook', '',
         'System net = Σ payslip.net over the person\'s slips (38 slips: 19 logical contracts × Jul-1 predecessor + Jul-2 successor).',
         'Workbook net = Σ SALARY «صافي الراتب » over the person\'s rows. The workbook has no income tax; the run\'s tax line is the labelled',
         'Jordan-2026 workaround (F-05), so «comparable» = system net + workaround tax.', '',
         '| Person | Workbook | Before: net | Before: TRUNC(+tax,2) | After: net | After: TRUNC(+tax,2) | Allowances before → after | Verdict |',
         '|---|---:|---:|---:|---:|---:|---:|---|']
ok = True
for alias in sorted(workbook):
    b, a, w = pb[alias], pa[alias], workbook[alias]
    cb, ca = t2(b['net'] + b['tax']), t2(a['net'] + a['tax'])
    verdict = 'match' if ca == t2(w) else 'DIFF'
    if verdict != 'match': ok = False
    if cb != ca: verdict += ' (fixed by G-58)'
    lines.append(f"| {alias} | {t2(w)} | {b['net']} | {cb} | {a['net']} | {ca} | {b['allow']} → {a['allow']} | {verdict} |")
lines += ['', f'Lines whose stored amount changed: {len(changed)} — allowance lines, plus income_tax where its taxable base contains them; any other line changed: {len(non_allowance_changes)}.', '']
for (contract, idx, lt), old, new in changed:
    lines.append(f'- `{contract[-6:]}` #{idx + 1} {lt}: {old} → {new}')
open(out_path, 'w').write('\n'.join(lines) + '\n')
print('\n'.join(lines))
sys.exit(0 if ok and not non_allowance_changes else 1)
