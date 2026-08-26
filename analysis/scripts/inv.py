#!/usr/bin/env python
"""Inventory: sheets, dims, hidden state, merged cells, hidden rows/cols."""
import openpyxl, sys, os

BASE = "/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them"
FILES = [
    "GAS_Salary_5_2026.xlsx",
    "Cementra Salary_5_2026.xlsx",
    "Cementra Other Salary_5_2026.xlsx",
    "Golden Salry_5_2026.xlsx",
    "Maint_Salary_5_2026.xlsx",
    "Shutdown Salray 4_5 2026.xlsx",
]

for f in FILES:
    p = os.path.join(BASE, f)
    wb = openpyxl.load_workbook(p, data_only=True)
    print(f"\n{'='*90}\nFILE: {f}")
    for ws in wb.worksheets:
        hidden_cols = [c for c, d in ws.column_dimensions.items() if d.hidden]
        hidden_rows = [r for r, d in ws.row_dimensions.items() if d.hidden]
        print(f"  SHEET: {ws.title!r} state={ws.sheet_state} dims={ws.dimensions} "
              f"max_row={ws.max_row} max_col={ws.max_column}")
        if ws.merged_cells.ranges:
            mr = [str(r) for r in ws.merged_cells.ranges]
            print(f"    merged({len(mr)}): {mr[:15]}{' ...' if len(mr)>15 else ''}")
        if hidden_cols:
            print(f"    HIDDEN COLS: {hidden_cols}")
        if hidden_rows:
            print(f"    HIDDEN ROWS ({len(hidden_rows)}): {hidden_rows[:40]}{' ...' if len(hidden_rows)>40 else ''}")
    wb.close()
