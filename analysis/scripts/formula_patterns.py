#!/usr/bin/env python
"""Per-column formula pattern analysis.
Usage: formula_patterns.py <file> <sheet> <datarow1:datarow2> [c1:c2]
Normalizes A1 refs to relative R1C1-ish tokens, groups per column,
prints dominant pattern + all deviations (with row numbers and employee name col B).
"""
import sys, re
import openpyxl
from openpyxl.utils import get_column_letter, column_index_from_string

BASE = "/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/"

fn, sheet, rows = sys.argv[1], sys.argv[2], sys.argv[3]
r1, r2 = map(int, rows.split(":"))
c1, c2 = 1, 10**4
if len(sys.argv) > 4:
    c1, c2 = map(int, sys.argv[4].split(":"))

CELL = re.compile(r"(\$?)([A-Z]{1,3})(\$?)(\d+)")

def normalize(f, row, col):
    def rep(m):
        cabs, cl, rabs, rn = m.group(1) == "$", m.group(2), m.group(3) == "$", int(m.group(4))
        ci = column_index_from_string(cl)
        cpart = cl if cabs else f"C[{ci-col:+d}]"
        rpart = str(rn) if rabs else f"R[{rn-row:+d}]"
        return f"{{{cpart},{rpart}}}"
    return CELL.sub(rep, f)

wb = openpyxl.load_workbook(BASE + fn, data_only=False, read_only=True)
ws = wb[sheet]
names = {}
patterns = {}  # col -> {pattern: [rows]}
consts = {}   # col -> {row: literal}
for row in ws.iter_rows(min_row=r1, max_row=min(r2, ws.max_row), min_col=1, max_col=min(c2, ws.max_column)):
    for cell in row:
        if not hasattr(cell, "column"):
            continue
        if cell.column == 2 and isinstance(cell.value, str):
            names[cell.row] = cell.value
        if cell.column < c1:
            continue
        v = cell.value
        if v is None or v == "":
            continue
        if isinstance(v, str) and v.startswith("="):
            p = normalize(v, cell.row, cell.column)
            patterns.setdefault(cell.column, {}).setdefault(p, []).append(cell.row)
        else:
            consts.setdefault(cell.column, {})[cell.row] = v

for col in sorted(set(patterns) | set(consts)):
    L = get_column_letter(col)
    pats = sorted(patterns.get(col, {}).items(), key=lambda kv: -len(kv[1]))
    cv = consts.get(col, {})
    print(f"--- COL {L} ---")
    for i, (p, rws) in enumerate(pats):
        if i == 0:
            print(f"  DOMINANT ({len(rws)} rows): {p}")
        else:
            rl = ",".join(str(r) for r in rws[:12])
            nm = "; ".join(f"{r}:{names.get(r,'?')[:25]}" for r in rws[:4])
            print(f"  DEVIANT ({len(rws)} rows @ {rl}): {p}   [{nm}]")
    if cv:
        # summarize literals: if few distinct show them
        vals = {}
        for r, v in cv.items():
            vals.setdefault(v if not isinstance(v, float) else round(v, 4), []).append(r)
        if pats:  # column mostly formulas but some hardcoded -> overrides!
            for v, rws in sorted(vals.items(), key=lambda kv: str(kv[0]))[:20]:
                rl = ",".join(str(r) for r in rws[:10])
                nm = "; ".join(f"{r}:{names.get(r,'?')[:25]}" for r in rws[:3])
                print(f"  HARDCODED value={v!r} rows={rl} [{nm}]")
        else:
            distinct = sorted(vals.keys(), key=str)[:25]
            print(f"  LITERAL col, {len(cv)} cells, distinct({len(vals)}): {distinct}")
wb.close()
