#!/usr/bin/env python
"""Generic sheet dumper.
Usage: dump.py <file> <sheet> <mode:v|f> [r1:r2] [c1:c2]
Prints rows as: ROWNUM | colletter=value | ...  (skips empty cells)
"""
import sys
import openpyxl
from openpyxl.utils import get_column_letter

BASE = "/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/"

fn, sheet, mode = sys.argv[1], sys.argv[2], sys.argv[3]
r1, r2 = 1, 10**6
c1, c2 = 1, 10**4
if len(sys.argv) > 4 and sys.argv[4] != "-":
    r1, r2 = map(int, sys.argv[4].split(":"))
if len(sys.argv) > 5:
    c1, c2 = map(int, sys.argv[5].split(":"))

wb = openpyxl.load_workbook(BASE + fn, data_only=(mode == "v"), read_only=True)
ws = wb[sheet]
for row in ws.iter_rows(min_row=r1, max_row=min(r2, ws.max_row), min_col=c1, max_col=min(c2, ws.max_column)):
    parts = []
    rownum = None
    for cell in row:
        if hasattr(cell, "row"):
            rownum = cell.row
        v = cell.value
        if v is None or v == "":
            continue
        if isinstance(v, float) and v == int(v) and abs(v) < 1e15:
            v = int(v)
        s = str(v).replace("\n", "\\n").replace("\t", " ")
        if isinstance(cell.value, str) and len(s) > 300:
            s = s[:300] + "..."
        parts.append(f"{get_column_letter(cell.column)}={s}")
    if parts and rownum is not None:
        print(f"R{rownum}| " + " | ".join(parts))
wb.close()
