#!/usr/bin/env python3
"""Phosphate July 2026 learning inventory — deterministic extractor.

Reads the real client files and writes
    docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml
so that later learning sessions never need to rescan the workbook.

Authority: every value is a cell of the source workbooks. The column map, the
fingerprint↔employee mapping and the shift-pairing rule are imported from the
VERIFIED scripts (verification-scripts/07/phosphate, .../transaction-fingerprint),
not re-invented. The run fails (exit 1) unless every row reproduces the verified
report's table [2] (hours, gross, deductions, net) and the fingerprint coverage the
verified script documents.

Run (openpyxl + pyyaml; see memory "verification scripts need a venv"):
    python docs/self-learning/tools/build_phosphate_inventory.py
Excluded on purpose: IBAN, SWIFT, national IDs, phone numbers.
"""
import collections
import datetime
import importlib.util
import os
import re
import sys

import openpyxl
import yaml

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SRC = os.path.join(ROOT, "docs", "files-sent-from-them")
WB = os.path.join(SRC, "Phosphate_Salary_7_2026.xlsx")
TX = os.path.join(SRC, "Transaction_July_2026.xlsx")
VS = os.path.join(ROOT, "verification-scripts", "07")
PH_SCRIPT = os.path.join(VS, "phosphate", "Phosphate_Salary_7_2026.py")
PH_REPORT = os.path.join(VS, "phosphate", "Phosphate_Salary_7_2026 — تقرير التحقق.txt")
TX_SCRIPT = os.path.join(VS, "transaction-fingerprint", "Transaction_July_2026.py")
OUT_DIR = os.path.join(ROOT, "docs", "self-learning", "cohorts", "phosphate-2026-07")
OUT = os.path.join(OUT_DIR, "inventory.yaml")
REL = lambda p: os.path.relpath(p, ROOT)


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


PH = load_module("ph_verified", PH_SCRIPT)
TXM = load_module("tx_verified", TX_SCRIPT)

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


def r4(x):
    return None if x is None else round(float(x), 4)


def col_letter(c):
    return openpyxl.utils.get_column_letter(c)


def norm(s):
    return TXM.norm_ar(str(s)) if s is not None else ""


# ───────────────────────────────────────────── verified report table [2]
def load_report_table():
    rows = {}
    txt = open(PH_REPORT, encoding="utf-8").read()
    sec = txt.split("[2]", 1)[1].split("[3]", 1)[0]
    for line in sec.splitlines():
        m = re.match(r"^\s*(\d{2})\s+(.+?)\s+(شفتات|يوميات|شهري)\s+(\S+)\s+([-\d.\s]+)$", line)
        if not m:
            continue
        nums = [float(x) for x in m.group(5).split()]
        # راتب ساعات أساسي إضافي راحة جمعة أيام مستحق استقطاع صافي
        rows[int(m.group(1))] = dict(zip(
            ["salary", "total", "basic", "ot", "rest", "fri", "days", "gross", "ded", "net"], nums),
            name=m.group(2).strip(), system=m.group(3), pattern=m.group(4))
    exc = collections.defaultdict(list)
    sec3 = txt.split("[3]", 1)[1].split("[4]", 1)[0]
    for line in sec3.splitlines():
        m = re.match(r"^\s*•\s*صف (\d+)\s+.+?\|\s*(.+)$", line)
        if m:
            exc[int(m.group(1))].append(m.group(2).strip())
        m = re.match(r"^\s*صف (\d+) — .+?: (.+)$", line)
        if m:
            exc[int(m.group(1))].append("مدخل يدوي: " + m.group(2).strip())
    return rows, exc


# ───────────────────────────────────────────── per-day sheets matched by name
def day_grid_by_name(ws, total_col=None, extra=()):
    """Sheets الدوام/Annual/Sick: A=index, B=name, day d at column 3+d."""
    out = {}
    for r in range(2, ws.max_row + 1):
        n = ws.cell(r, 2).value
        if not isinstance(n, str) or not n.strip():
            continue
        days = {}
        for d in range(1, 32):
            v = ws.cell(r, 3 + d).value
            if isinstance(v, (int, float)) and v:
                days[d] = v
        rec = {"sheet_row": r, "days": days}
        for label, c in extra:
            rec[label] = r4(ws.cell(r, c).value) if isinstance(ws.cell(r, c).value, (int, float)) else ws.cell(r, c).value
        out[norm(n)] = rec
    return out


def advances_by_name(ws):
    hdr = {c: ws.cell(1, c).value for c in range(1, ws.max_column + 1)}
    out = {}
    for r in range(2, ws.max_row + 1):
        n = ws.cell(r, 2).value
        if not isinstance(n, str) or not n.strip():
            continue
        granted, deducted = {}, {}
        for c in range(6, 20):            # F..S  ترحيل 2025 + سلف ممنوحة شهرياً + TOTAL
            v = ws.cell(r, c).value
            if isinstance(v, (int, float)) and v:
                granted[f"{col_letter(c)} {str(hdr[c]).strip()}"] = r4(v)
        for c in range(20, 33):           # T..AF  أقساط مستردة شهرياً + TOTAL
            v = ws.cell(r, c).value
            if isinstance(v, (int, float)) and v:
                deducted[f"{col_letter(c)} {str(hdr[c]).strip()}"] = r4(v)
        rem = ws.cell(r, 33).value
        if granted or deducted or (isinstance(rem, (int, float)) and rem):
            out[norm(n)] = {"sheet_row": r, "granted": granted, "recovered": deducted,
                            "remaining_AG": r4(rem) if isinstance(rem, (int, float)) else None}
    return out


def main():
    report, exceptions = load_report_table()
    check(len(report) == 40, f"report table rows {len(report)} != 40")

    wb = openpyxl.load_workbook(WB, data_only=True)
    ws = wb["SALARY"]
    hdr_row = 26

    columns = {}
    for c in range(1, PH.SAL_LAST_COL + 1):
        if c in (PH.C_IBAN, PH.C_SWIFT):
            continue
        h = ws.cell(hdr_row, c).value or ws.cell(2, c).value
        columns[col_letter(c)] = str(h).strip() if h is not None else None

    # pattern block rows 4..25: D = name, E = code, F..AJ = July hours, AL code, VLOOKUP col 33 = AK
    patterns = {}
    for r in range(4, 26):
        code = ws.cell(r, PH.C_TYPE).value
        if not code:
            continue
        hours = [ws.cell(r, c).value for c in range(6, 37)]
        work_days = sum(1 for h in hours if isinstance(h, (int, float)) and h > 0)
        patterns[str(code)] = {
            "name_in_sheet": ws.cell(r, PH.C_SHIFT).value,
            "source": f"SALARY!D{r}:AK{r}",
            "july_daily_hours": [h if isinstance(h, (int, float)) else None for h in hours],
            "work_days": work_days,
            "required_hours": r4(ws.cell(r, 37).value),
        }

    dowam = day_grid_by_name(wb["الدوام"])
    annual = day_grid_by_name(wb["Annual"], extra=(("total_AI", 35), ("balance_start_AJ", 36),
                                                   ("balance_end_AK", 37), ("paid_AL", 38)))
    sick = day_grid_by_name(wb["Sick"], extra=(("total_AI", 35), ("balance_start_AJ", 36),
                                               ("balance_end_AK", 37), ("paid_AL", 38)))
    adv = advances_by_name(wb["السلف"])
    cash_sheet = {norm(wb["نقدي"].cell(r, 2).value) for r in range(1, wb["نقدي"].max_row + 1)
                  if isinstance(wb["نقدي"].cell(r, 2).value, str)}

    # ── fingerprints via the verified module
    txws, grid = TXM.load_transaction(TX)
    blocks, _, _ = TXM.classify(txws, grid)
    dowam_rows = TXM.load_dowam(WB)          # idx → {"name", "row", ...}
    fp_by_name = {}
    for b in blocks:
        tgt = TXM.MAPPING.get(b["id"])
        if not tgt or tgt[0] != "phosphate":
            continue
        drow = dowam_rows[tgt[1]]
        shifts, orphan_in, orphan_out, stray = TXM.build_shifts(b)
        july = [s for s in shifts if s["in"]["dt"].month == 7]
        starts = collections.Counter()
        for s in july:
            h = s["in"]["dt"].hour
            starts["day" if 3 <= h < 12 else "night" if 15 <= h <= 23 else "other"] += 1
        n = sum(starts.values()) or 1
        orient = ("day" if starts["day"] / n >= 0.8 else
                  "night" if starts["night"] / n >= 0.8 else "rotating")
        per_day = collections.Counter(s["in"]["dt"].day for s in july)
        presence_diffs = sorted((d, k) for (eid, d, k) in TXM.EXPECTED_PRESENCE if eid == b["id"])
        fp_by_name[norm(drow["name"])] = {
            "present": True,
            "export_employee_id": b["id"],
            "export_header": b["raw"],
            "export_rows": f"{b['punches'][0]['row']}–{b['punches'][-1]['row']}" if b["punches"] else None,
            "devices": sorted({p["dev"] for p in b["punches"]}),
            "punch_count": len(b["punches"]),
            "shift_count_july": len(july),
            "days_with_shift_start": sorted({s["in"]["dt"].day for s in july}),
            "orientation": orient,
            "orientation_counts": dict(starts),
            "days_with_two_shift_starts": sorted(d for d, k in per_day.items() if k > 1),
            "midnight_crossings": sum(1 for s in july if s["out"]["dt"].date() > s["in"]["dt"].date()),
            "orphan_check_in": len(orphan_in), "orphan_check_out": len(orphan_out), "stray_check_in": len(stray),
            "long_shifts_over_16h": [
                f"{s['in']['dt']:%m-%d %H:%M}→{s['out']['dt']:%m-%d %H:%M} ({s['hours']:.2f}h)"
                for s in july if s["hours"] > TXM.MAX_PLAUSIBLE_SHIFT],
            "presence_diffs_vs_sheet": [
                {"day": d, "kind": "sheet hours, no punch" if k == "D" else "punch, sheet zero"}
                for d, k in presence_diffs],
            "shifts": [
                {"start_day": s["in"]["dt"].day, "in": f"{s['in']['dt']:%m-%d %H:%M}",
                 "out": f"{s['out']['dt']:%m-%d %H:%M}", "hours": round(s["hours"], 2)}
                for s in july],
            "provenance": f"{REL(TX)} sheet {txws.title}; pairing = verified build_shifts (oldest plausible check-in ≤ 20 h)",
        }

    employees = []
    for r in range(PH.EMP_FIRST_ROW, PH.EMP_LAST_ROW + 1):
        g = lambda c: ws.cell(r, c).value
        name = g(PH.C_NAME)
        key = norm(name)
        rep = report.get(r)
        check(rep is not None, f"row {r} missing from report")
        daily = [g(c) if g(c) is not None else None for c in range(6, 37)]
        pat = str(g(PH.C_TYPE))
        pay = {
            "basic_pay_AV": r4(g(PH.C_BASEPAY)), "overtime_pay_AW": r4(g(PH.C_OTPAY)),
            "public_holiday_pay_AX": r4(g(PH.C_PHPAY)), "rest_day_pay_AY": r4(g(PH.C_RESTPAY)),
            "premiums_sum_AZ": r4(g(PH.C_OTSUM)), "allowances_sheet_BA": r4(g(PH.C_ALLOWP)),
            "personal_allowances_BB": r4(g(PH.C_ALLOWPERS)), "allowances_sum_BC": r4(g(PH.C_ALLOWSUM)),
            "difference_BD": r4(g(PH.C_DIFF)),
            "sick_pay_BF": r4(g(PH.C_SICKPAY)), "annual_pay_BH": r4(g(PH.C_ANNPAY)),
            "gross_BI": r4(g(PH.C_GROSS)), "social_security_BJ": r4(g(PH.C_SSC)),
            "advance_recovery_BK": r4(g(PH.C_ADV)), "old_advance_BL": r4(g(PH.C_ADVOLD)),
            "other_deductions_BM": r4(g(PH.C_DED)), "total_deductions_BN": r4(g(PH.C_DEDSUM)),
            "net_BO": r4(g(PH.C_NET)), "advance_remaining_BP": r4(g(PH.C_ADVREM)),
            "bank_net_BQ": r4(g(PH.C_NETBANK)),
        }
        hours = {
            "total_AK": r4(g(PH.C_TOTAL)), "required_AL": r4(g(PH.C_REQ)), "basic_AM": r4(g(PH.C_BASIC)),
            "overtime_AN": r4(g(PH.C_OT)), "public_holiday_AO": r4(g(PH.C_EID)),
            "friday_ratio_AP": r4(g(PH.C_FRI)), "rest_day_AQ": r4(g(PH.C_REST)),
            "sick_BE": r4(g(PH.C_SICKH)), "annual_BG": r4(g(PH.C_ANNH)),
        }
        if rep:
            for k, rk in (("basic_AM", "basic"), ("overtime_AN", "ot"), ("rest_day_AQ", "rest"),
                          ("friday_ratio_AP", "fri")):
                check(abs((hours[k] or 0) - rep[rk]) < 0.005, f"row {r} {k} {hours[k]} != report {rep[rk]}")
            check(abs((hours["total_AK"] or 0) - rep["total"]) < 0.005, f"row {r} total hours")
            for k, rk in (("gross_BI", "gross"), ("total_deductions_BN", "ded")):
                check(abs((pay[k] or 0) - rep[rk]) < 0.006, f"row {r} {k} {pay[k]} != report {rep[rk]}")
            check(abs((pay["bank_net_BQ"] or 0) - rep["net"]) < 0.006 or abs((pay["net_BO"] or 0) - rep["net"]) < 0.006,
                  f"row {r} net {pay['net_BO']} != report {rep['net']}")
            check(rep["system"] == g(PH.C_DTYPE), f"row {r} system")
            check(rep["pattern"] == pat, f"row {r} pattern")

        bank = g(PH.C_BANK)
        channel = "cash" if (bank == "نقدي" or key in cash_sheet) else "bank"
        fp = fp_by_name.get(key) or {"present": False}
        an = annual.get(key, {})
        sk = sick.get(key, {})
        ad = adv.get(key)
        pdef = patterns.get(pat, {})
        nz = [x for x in daily if isinstance(x, (int, float)) and x > 0]
        flags = {
            "has_overtime": (hours["overtime_AN"] or 0) > 0,
            "has_rest_day_work": (hours["rest_day_AQ"] or 0) > 0,
            "has_friday_ratio": (hours["friday_ratio_AP"] or 0) > 0,
            "has_public_holiday": (hours["public_holiday_AO"] or 0) > 0,
            "has_sick": (hours["sick_BE"] or 0) > 0,
            "has_annual": (hours["annual_BG"] or 0) > 0,
            "annual_capped_by_balance": bool(an) and an.get("total_AI") not in (None, 0) and an.get("paid_AL") != an.get("total_AI"),
            "has_advance_recovery": (pay["advance_recovery_BK"] or 0) > 0,
            "advance_granted_july": bool(ad) and any(k.startswith("M ") for k in ad["granted"]),
            "has_personal_allowance": (pay["personal_allowances_BB"] or 0) > 0,
            "has_other_deduction": (pay["other_deductions_BM"] or 0) > 0,
            "ss_deducted": (pay["social_security_BJ"] or 0) > 0,
            "zero_hours": (hours["total_AK"] or 0) == 0,
            "negative_net": (pay["net_BO"] or 0) < 0,
            "under_required": (hours["basic_AM"] or 0) < (hours["required_AL"] or 0),
            "cash_channel": channel == "cash",
            "rotating_pattern": pat in ("A3", "A4", "B3", "B4"),
            "fixed_crew_pattern": pat in ("A1", "A2", "B1", "B2"),
            "non_crew_pattern": pat in ("M", "T", "MM", "KK", "F"),
            "twelve_hour_days": any(x >= 12 for x in nz),
            "half_shift_days": any(0 < x < 8 for x in nz),
            "night_shift_worker": fp.get("orientation") == "night",
            "rotating_day_night": fp.get("orientation") == "rotating",
            "double_shift_days": bool(fp.get("days_with_two_shift_starts")),
            "midnight_crossing": (fp.get("midnight_crossings") or 0) > 0,
            "fingerprint_missing": not fp["present"],
            "fingerprint_presence_diff": bool(fp.get("presence_diffs_vs_sheet")),
            "explicit_zero_cells": any(x == 0 for x in daily if x is not None),
            "sheet_cell_exception": bool(exceptions.get(r)),
            "special_formula_override": any("معادلة خاصة" in e for e in exceptions.get(r, [])),
        }
        employees.append({
            "row": r, "key": f"R{r}", "name": name, "seq_no_A": g(PH.C_NUM),
            "english_name": g(PH.C_ENGNAME) or None,
            "work_system_AU": g(PH.C_DTYPE), "system_BY": g(PH.C_SYS),
            "pattern_code_E": pat, "pattern_name_D": g(PH.C_SHIFT),
            "pattern_work_days": pdef.get("work_days"),
            "department_AS": g(PH.C_DEPT), "job_AT": g(PH.C_WORK),
            "company_BW": g(PH.C_COMPANY), "ref_no_BX": g(PH.C_REFNO),
            "salary_C": r4(g(PH.C_SALARY)),
            "daily_hours_F_AJ": daily,
            "attendance_days_BZ": g(PH.C_ATTDAYS),
            "hours": hours, "pay": pay,
            "channel": channel, "bank_name_BU": bank,
            "annual_leave": ({"sheet_row": an["sheet_row"], "days": an["days"], "total_AI": an.get("total_AI"),
                              "paid_AL": an.get("paid_AL"), "balance_start_AJ": an.get("balance_start_AJ"),
                              "balance_end_AK": an.get("balance_end_AK")} if an.get("days") else None),
            "sick_leave": ({"sheet_row": sk["sheet_row"], "days": sk["days"], "total_AI": sk.get("total_AI"),
                            "balance_start_AJ": sk.get("balance_start_AJ")} if sk.get("days") else None),
            "advances": ad,
            "dowam_sheet_row": dowam.get(key, {}).get("sheet_row"),
            "cell_exceptions": exceptions.get(r, []),
            "fingerprint": fp,
            "flags": sorted(k for k, v in flags.items() if v),
            "provenance": {
                "salary_row": f"{REL(WB)} SALARY!A{r}:BZ{r}",
                "verified_by": f"{REL(PH_SCRIPT)} (15,485 cells, exit 0) — report table [2] row {r}",
            },
        })

    # ── coverage checks against the verified fingerprint script
    missing = sorted(e["row"] for e in employees if not e["fingerprint"]["present"])
    check(len(fp_by_name) == 34, f"fingerprint-matched Phosphate employees {len(fp_by_name)} != 34")
    check(len(missing) == 6, f"rows without fingerprint {missing} (expected 6)")
    systems = collections.Counter(e["work_system_AU"] for e in employees)
    check(systems == {"شفتات": 32, "يوميات": 7, "شهري": 1}, f"systems {systems}")
    tot = lambda f: round(sum(f(e) or 0 for e in employees), 2)
    for label, f, exp in (("basic", lambda e: e["hours"]["basic_AM"], 7261.0),
                          ("ot", lambda e: e["hours"]["overtime_AN"], 423.0),
                          ("rest", lambda e: e["hours"]["rest_day_AQ"], 293.5),
                          ("gross", lambda e: e["pay"]["gross_BI"], 44912.09),
                          ("ded", lambda e: e["pay"]["total_deductions_BN"], 4496.01)):
        check(abs(tot(f) - exp) < 0.02, f"Σ {label} {tot(f)} != {exp}")

    flag_counts = collections.Counter(f for e in employees for f in e["flags"])
    doc = {
        "meta": {
            "cohort": "phosphate-2026-07",
            "generated_by": REL(__file__),
            "generated_at": datetime.datetime.now().isoformat(timespec="seconds"),
            "workbook": REL(WB), "transaction_file": REL(TX),
            "verified_scripts": [REL(PH_SCRIPT), REL(TX_SCRIPT)],
            "month": "2026-07", "days": 31,
            "checks": "every row matches verified report [2]; Σ basic/OT/rest/gross/deductions; 34 fingerprinted + 6 without (verified)",
            "excluded_fields": "IBAN, SWIFT (cols BR/BS) — sensitive, never needed for learning",
            "notes": [
                "daily_hours_F_AJ are SALARY's actual daily hours (AK = SUM(F:AJ)); null = empty cell, 0 = typed zero",
                "fingerprint orientation: shift start 03:00–11:59 = day, 15:00–23:59 = night; ≥80% of July shifts one kind → day/night, else rotating",
                "Annual/Sick/السلف are matched by normalised name (their index column has duplicates)",
                "Sick sheet balance columns AK/AL are shifted for SALARY rows 57–66 (verified report §5) — use day hours only",
            ],
        },
        "client": {
            "company_BW": ws.cell(27, PH.C_COMPANY).value,
            "department_AS": ws.cell(27, PH.C_DEPT).value,
            "source": f"{REL(WB)} SALARY!BW27:BW66 and AS27:AS66 (identical in all 40 rows)",
            "devices_in_fingerprint_export": TXM.EXP_DEVICES,
        },
        "columns": columns,
        "patterns": patterns,
        "flag_counts": dict(sorted(flag_counts.items(), key=lambda kv: -kv[1])),
        "employees": employees,
    }
    check(len({e["company_BW"] for e in employees}) == 1, "company differs between rows")
    check(len({e["department_AS"] for e in employees}) == 1, "department differs between rows")

    if failures:
        print("FAILED:\n  " + "\n  ".join(failures))
        sys.exit(1)
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write("# GENERATED by docs/self-learning/tools/build_phosphate_inventory.py — do not hand-edit.\n")
        yaml.safe_dump(doc, fh, allow_unicode=True, sort_keys=False, width=140)
    write_summary(doc)
    print(f"OK: {len(employees)} employees, {len(fp_by_name)} fingerprinted → {REL(OUT)}")
    for k, v in doc["flag_counts"].items():
        print(f"  {k:28s} {v}")


QUIET = {"ss_deducted", "sheet_cell_exception", "twelve_hour_days", "half_shift_days", "fixed_crew_pattern"}


def write_summary(doc):
    """One-screen index of the 40 employees; full detail stays in inventory.yaml."""
    f = lambda v: "" if v in (None, 0, 0.0) else (f"{v:g}" if isinstance(v, float) else str(v))
    lines = [
        "---", "generated_by: docs/self-learning/tools/build_phosphate_inventory.py", "source: \"[[inventory.yaml]]\"", "---", "",
        "# Phosphate July 2026 — 40-employee index (generated)", "",
        "Pick batches from here with [[CASES]]. Full values + provenance: `inventory.yaml` (key `R<row>`).",
        f"Flags omitted below because nearly everyone has them: {', '.join(sorted(QUIET))}.", "",
        "| row | name | system | pattern | salary | req | basic | OT | rest | sick | annual | BB allow | advance | BM ded | net | fp | orient | flags |",
        "|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---|",
    ]
    for e in doc["employees"]:
        h, p, fp = e["hours"], e["pay"], e["fingerprint"]
        lines.append("| " + " | ".join([
            str(e["row"]), e["name"], e["work_system_AU"], e["pattern_code_E"], f(e["salary_C"]), f(h["required_AL"]),
            f(h["basic_AM"]), f(h["overtime_AN"]), f(h["rest_day_AQ"]), f(h["sick_BE"]), f(h["annual_BG"]),
            f(p["personal_allowances_BB"]), f(p["advance_recovery_BK"]), f(p["other_deductions_BM"]),
            f"{p['net_BO']:.2f}", "Y" if fp["present"] else "—", fp.get("orientation", ""),
            ", ".join(x for x in e["flags"] if x not in QUIET)]) + " |")
    lines += ["", "## Flag counts", "", "| flag | employees |", "|---|---:|"]
    lines += [f"| {k} | {v} |" for k, v in doc["flag_counts"].items()]
    with open(os.path.join(OUT_DIR, "inventory-summary.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
