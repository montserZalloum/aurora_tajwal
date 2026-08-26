#!/usr/bin/env python
"""Inventory all sheets of the July payroll workbooks + Transaction file."""
import sys
import openpyxl

BASE = "/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/"
FILES = [
    "JPMC & Shadeeh Salary_7_2026.xlsx",
    "Phosphate_Salary_7_2026.xlsx",
    "Cementra Other Salary_7_2026.xlsx",
    "Tadamon_Salary 7 2026.xlsx",
    "AMCO Housekeeping 7-2026.xlsx",
    "Transaction_July_2026.xlsx",
]

for fn in FILES:
    print("=" * 100)
    print("FILE:", fn)
    wb = openpyxl.load_workbook(BASE + fn, data_only=True, read_only=True)
    for ws in wb.worksheets:
        print(f"  SHEET: {ws.title!r}  state={ws.sheet_state}  max_row={ws.max_row} max_col={ws.max_column}")
    wb.close()
