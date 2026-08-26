#!/usr/bin/env python3
# Targeted primary-source checks for the questions adjudication.
import openpyxl, sys

BASE = "/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/"

def col_of_day(d):  # SALARY F=day1
    return 6 + d - 1

def cv(ws, r, c):
    v = ws.cell(row=r, column=c).value
    return v

print("=" * 90)
print("CHECK A - GAS May: day cells 22..31 for all 17 real rows + roster template GAS1/GAS2/PH")
print("=" * 90)
wb = openpyxl.load_workbook(BASE + "GAS_Salary_5_2026.xlsx", data_only=True)
ws = wb["SALARY"]
# roster template hidden rows 4-26: find rows whose col B/E hold GAS1/GAS2/M/K
print("--- roster template rows 4-26 (code col A/B/E guesses), days 22-31 ---")
for r in range(4, 27):
    label = [cv(ws, r, c) for c in (1, 2, 3, 4, 5)]
    days = [cv(ws, r, col_of_day(d)) for d in range(22, 32)]
    if any(x is not None for x in days) or any(x for x in label):
        print(r, label, "d22-31:", days)
print("--- employee rows 28-44: name, type, days 22-31, Over-ph total (AO?) ---")
for r in range(28, 45):
    name = cv(ws, r, 2)
    typ = cv(ws, r, 5)
    days = [cv(ws, r, col_of_day(d)) for d in range(22, 32)]
    print(r, name, "|", typ, "| d22-31:", days)

print()
print("=" * 90)
print("CHECK B - Cementra main May: live sick case (BG~28.06) day cells + Friday slots")
print("=" * 90)
wb2 = openpyxl.load_workbook(BASE + "Cementra Salary_5_2026.xlsx", data_only=True)
ws2 = wb2["SALARY"]
# find header row 27 labels to locate BG (sick pay)
target = None
for r in range(28, 89):
    bg = cv(ws2, r, 59)  # BG = col 59
    if isinstance(bg, (int, float)) and 27 < bg < 30:
        target = r
        print("row", r, cv(ws2, r, 2), "BG(59)=", bg)
if target is None:
    # scan wider
    for r in range(28, 89):
        for c in range(55, 65):
            v = cv(ws2, r, c)
            if isinstance(v, (int, float)) and abs(v - 28.06) < 0.05:
                print("found 28.06-ish at", r, c, cv(ws2, r, 2), v)
                target = r
if target:
    name = cv(ws2, target, 2)
    typ = cv(ws2, target, 5)
    days = [(d, cv(ws2, target, col_of_day(d))) for d in range(1, 32)]
    absent = [d for d, v in days if v in (None, 0)]
    print("name:", name, "type:", typ)
    print("day cells:", days)
    print("absent/blank days:", absent)
    # Friday sheet row for this name
    wf = wb2["Friday"]
    for r in range(1, wf.max_row + 1):
        n = cv(wf, r, 2)
        if n == name:
            row_vals = [(openpyxl.utils.get_column_letter(c), cv(wf, r, c)) for c in range(38, 50)]
            print("Friday row", r, ":", row_vals)
    # also print Friday header row values 26/27 for cols 38-50
    for hr in (26, 27):
        print("Friday hdr", hr, [(openpyxl.utils.get_column_letter(c), cv(wf, hr, c)) for c in range(38, 50)])
    # compare with a full-attendance colleague same type
    for r in range(28, 89):
        if cv(ws2, r, 5) == typ and r != target:
            dd = [cv(ws2, r, col_of_day(d)) for d in range(1, 32)]
            cnt = sum(1 for v in dd if isinstance(v, (int, float)) and v > 0)
            if cnt >= 20:
                n2 = cv(ws2, r, 2)
                for rr in range(1, wf.max_row + 1):
                    if cv(wf, rr, 2) == n2:
                        print("colleague", n2, "Friday:", [(openpyxl.utils.get_column_letter(c), cv(wf, rr, c)) for c in range(40, 48)])
                        break
                break

print()
print("=" * 90)
print("CHECK C - Maint May: sick rows (BG>0) day cells + manual Friday slots")
print("=" * 90)
wb3 = openpyxl.load_workbook(BASE + "Maint_Salary_5_2026.xlsx", data_only=True)
ws3 = wb3["SALARY"]
wf3 = wb3["Friday"]
# locate sick-pay col: header row 27
hdr = {c: cv(ws3, 27, c) for c in range(50, 70)}
print("SALARY hdr cols 50-70:", {openpyxl.utils.get_column_letter(c): v for c, v in hdr.items() if v})
for r in range(28, 71):
    for c in range(55, 66):
        v = cv(ws3, r, c)
        h = cv(ws3, 27, c)
        if isinstance(v, (int, float)) and v > 0 and h and "مرض" in str(h):
            name = cv(ws3, r, 2)
            typ = cv(ws3, r, 5)
            days = [(d, cv(ws3, r, col_of_day(d))) for d in range(1, 32)]
            absent = [d for d, vv in days if vv in (None, 0)]
            print("SICK row", r, name, typ, "col", openpyxl.utils.get_column_letter(c), "=", round(v, 2), "absent days:", absent)
            for rr in range(1, wf3.max_row + 1):
                if cv(wf3, rr, 2) == name:
                    print("   Friday slots:", [(openpyxl.utils.get_column_letter(cc), cv(wf3, rr, cc)) for cc in range(40, 49)])
                    break
            break

print()
print("=" * 90)
print("CHECK D - Golden May: Sabreen absence week vs Friday slots")
print("=" * 90)
wb4 = openpyxl.load_workbook(BASE + "Golden Salry_5_2026.xlsx", data_only=True)
ws4 = wb4["SALARY"]
for r in range(27, 41):
    name = cv(ws4, r, 2)
    if name and "صابرين" in str(name):
        days = [(d, cv(ws4, r, col_of_day(d))) for d in range(1, 32)]
        absent = [d for d, v in days if v in (None, 0)]
        print("row", r, name, "absent/blank days:", absent)
        wf4 = wb4["Friday"]
        for rr in range(1, wf4.max_row + 1):
            if cv(wf4, rr, 2) == name:
                print("Friday row", rr, ":", [(openpyxl.utils.get_column_letter(cc), cv(wf4, rr, cc)) for cc in range(38, 50)])
                break
        break
