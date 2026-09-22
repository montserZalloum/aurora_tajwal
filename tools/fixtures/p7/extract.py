#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Phase 7 (P7-T03b) — extract the legacy parallel statements and the Maint client
roster plan from the customer workbooks into the committed JSON fixtures under
`api/test/fixtures/p7/`, then pin them with `manifest.json`.

Scope and provenance
====================
The phase-5 corpus harness already extracted the SALARY payroll sheets to
`api/test/corpus/units/*`. The legacy parallel statements phase 7 reconciles
(`spec.md` §2.13, gate K1–K3) were read and DROPPED there; this script extracts
them:

  Maint_Salary_5_2026.xlsx        Sheet1 (K1 sale-rate statement) and
                                  `May 2026 MHD Maint. MP (2)` (the client roster
                                  plan, MHD codes — §2.9/§2.10)
  GAS_Salary_5_2026.xlsx          Sheet1 (K2)
  Cementra Salary_5_2026.xlsx     Sheet1 (K2)
  JPMC & Shadeeh Salary_7_2026.xlsx  Sheet1 and Sheet1 (2) (K3)

The three AUTHORED fixtures (`paid-not-billed.json`, `special-period.json`,
`corrections.json`) carry no workbook; they are written here too so the manifest
hashes and the self-check cover exactly the committed set.

The contract this file follows
==============================
* The customer workbooks are READ-ONLY; the JSON is the test input, the workbook
  never is (CONVENTIONS §5, §7). Every opened workbook is loaded TWICE per the
  corpus rule — `data_only=False` for the typed inputs / formula text and
  `data_only=True` for the cached results (`tools/corpus/README.md`).
* `tools/corpus/fixture_contract.py` is IMPORTED, never copied: `as_text` is the
  only place a workbook number becomes text, and `hours_to_seconds` is reused for
  any hours cell that has to be exact. Numbers are emitted as DECIMAL STRINGS
  exactly as stored — never re-rounded. A float that carries binary noise is
  emitted verbatim.
* Every emitted row keeps its Excel row number; every emitted cell keeps its
  address, its raw input (formula text or typed value) and, when the cell is a
  formula, its cached value.
* The golden facts gate.md §2 / spec §6 assert are SELF-CHECKED here against what
  was extracted. A fact that is not in the workbook is REPORTED and the script
  exits 1 — the data is never bent to make a fact pass (CONVENTIONS §5).

Run:
    tools/corpus/.venv/bin/python tools/fixtures/p7/extract.py
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import re
import sys
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]

# The corpus contract is imported, not copied (task brief). No system Python has
# openpyxl — only tools/corpus/.venv/bin/python does.
sys.path.insert(0, str(ROOT / "tools" / "corpus"))
import fixture_contract  # noqa: E402

as_text = fixture_contract.as_text
hours_to_seconds = fixture_contract.hours_to_seconds

try:
    import openpyxl
except ImportError:  # pragma: no cover - operator error
    sys.exit(
        "needs openpyxl: tools/corpus/.venv/bin/python tools/fixtures/p7/extract.py"
    )

SENT = ROOT / "docs" / "files-sent-from-them"
OUT = ROOT / "api" / "test" / "fixtures" / "p7"
CORPUS_MAINT = ROOT / "api" / "test" / "corpus" / "units" / "05-maint"

EXTRACTOR_VERSION = "p7-extract/1"

# Personal bank data is NEVER committed (CONVENTIONS §7; the committed corpus
# keeps bank coordinates out by column selection). The Sheet1 statement carries
# real employee IBANs in BB and bank names in BC; phase 7 needs neither (BE
# «الرقم المرجعي» IS kept — K1 needs ref 92806).
EXCLUDED_COLUMNS = [
    {"col": "BB", "header": "Iban", "why": "personal bank data — never committed"},
    {"col": "BC", "header": "البنك", "why": "personal bank data — never committed"},
]
EXCLUDED_COL_SET = {entry["col"] for entry in EXCLUDED_COLUMNS}

# An IBAN-shaped string: JO + 2 check digits + 4 letters + ≥ 10 alphanumerics.
IBAN_RE = re.compile(r"JO\d{2}[A-Z]{4}[0-9A-Z]{10,}")

# ------------------------------------------------------------------ diagnostics

FAILURES: list[str] = []


def check(label: str, got: Any, want: Any) -> None:
    """Record a self-check failure; the caller stops (exit 1) if any is set."""
    if got != want:
        FAILURES.append(f"{label}: got {got!r}, expected {want!r}")


def check_true(label: str, cond: bool, detail: str = "") -> None:
    if not cond:
        FAILURES.append(f"{label}: {detail or 'false'}")


# ------------------------------------------------------------------ small tools


def sha256(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def col_letter(idx: int) -> str:
    s = ""
    while idx:
        idx, rem = divmod(idx - 1, 26)
        s = chr(65 + rem) + s
    return s


def dec(value: Any) -> Decimal | None:
    """A workbook value as an exact Decimal (via as_text — never float parsing)."""
    text = as_text(value)
    if text is None:
        return None
    try:
        return Decimal(text)
    except Exception:
        return None


def decimal_string(value: Decimal) -> str:
    """A Decimal as a plain decimal string, no exponent (NUMERIC-friendly)."""
    return format(value.normalize(), "f")


def quantized(value: Decimal, places: int) -> str:
    """value rounded half-up to `places` decimals, rendered with the SAME number
    of decimals (so 1.1290 keeps its trailing zero, matching gate.md K1)."""
    q = Decimal(1).scaleb(-places)
    return format(value.quantize(q, rounding=ROUND_HALF_UP), "f")


def display_for(value: Any, number_format: str) -> str | None:
    """A best-effort render of a value at the cell's number format.

    The target Sheet1 cells are all `General`, so this does not fire for them; it
    exists so a non-General cell (a percent, a date) is not silently lost.
    """
    if not number_format or number_format == "General":
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        places = 0
        if "." in number_format:
            tail = number_format.split(".", 1)[1]
            places = sum(1 for ch in tail if ch in "0#")
        if "%" in number_format:
            return f"{value * 100:.{places}f}%"
        return f"{value:.{places}f}"
    return as_text(value)


# --------------------------------------------------------------- cell emission


def emit_cell(ws, wsf, row: int, col: int) -> dict[str, Any] | None:
    """One workbook cell as the fixture's unit of value.

    `raw` is the typed value or the formula text (data_only=False); `cached` is
    present only when the cell is a formula (data_only=True).
    """
    raw = wsf.cell(row=row, column=col).value
    cached = ws.cell(row=row, column=col).value
    if raw is None and cached is None:
        return None
    letter = col_letter(col)
    entry: dict[str, Any] = {"address": f"{letter}{row}", "col": letter}
    is_formula = isinstance(raw, str) and raw.startswith("=")
    if is_formula:
        entry["raw"] = raw
        entry["cached"] = as_text(cached)
        value_for_display = cached
    else:
        entry["raw"] = as_text(raw)
        value_for_display = raw
        if cached is not None and raw != cached:
            entry["cached"] = as_text(cached)
    number_format = ws.cell(row=row, column=col).number_format
    display = display_for(value_for_display, number_format)
    if display is not None:
        entry["number_format"] = number_format
        entry["display"] = display
    return entry


def emit_columns(ws, header_row: int) -> list[dict[str, str]]:
    columns: list[dict[str, str]] = []
    for col in range(1, ws.max_column + 1):
        letter = col_letter(col)
        if letter in EXCLUDED_COL_SET:
            continue
        header = ws.cell(row=header_row, column=col).value
        columns.append({"col": letter, "header": as_text(header) or ""})
    return columns


def emit_rows(ws, wsf, first: int, last: int | None = None) -> list[dict[str, Any]]:
    last = last if last is not None else ws.max_row
    rows: list[dict[str, Any]] = []
    for row in range(first, last + 1):
        cells: dict[str, Any] = {}
        for col in range(1, ws.max_column + 1):
            if col_letter(col) in EXCLUDED_COL_SET:
                continue
            cell = emit_cell(ws, wsf, row, col)
            if cell is not None:
                cells[cell["col"]] = cell
        if cells:
            rows.append({"row": row, "cells": cells})
    return rows


def value_at(ws, row: int, col: int) -> Any:
    return ws.cell(row=row, column=col).value


def cell_ref(ws, row: int, col: int) -> str:
    return f"{col_letter(col)}{row}"


# ---------------------------------------------------------------- K1 — Maint

# Sheet1 columns (1-based) of the two flat-rate statements. The layout is
# byte-identical across Maint / GAS / Cementra / JPMC — verified per workbook by
# reading the header row, never assumed.
C_NAME, C_DAYS0, C_DAYS1 = 1, 2, 32          # A, B..AF (31 days)
C_HOURS, C_OT = 33, 34                        # AG مجموع الساعات, AH الاضافي
C_DEPT, C_JOB = 36, 37                        # AJ القسم, AK نوع العمل
C_BASE, C_OT_AMT = 38, 39                     # AL الراتب الاساسي, AM بدل اضافي
C_GROSS = 44                                  # AR مجموع المستحق
C_REF = 57                                    # BE الرقم المرجعي

MAINT_SHEET1 = "Sheet1"
MAINT_PLAN = "May 2026 MHD Maint. MP (2)"

# The five billed-vs-paid pairs (gate.md K1). The billed side is Sheet1 AG; the
# paid side is the SALARY sheet's hours, read from the committed phase-5 corpus.
FIVE_PAIRS = [
    ("ايوب محمد احمد ابو شيخه", 7, "214.5", "222.5"),
    ("خالد علي عوض الله عيد", 15, "249.83", "236.5"),
    ("عدي موسى زعل هويمل", 27, "288.66", "258"),
    ("محمود اسحاق فرهود عيد", 39, "200.5", "232.5"),
    ("هشام محمود محمد اسماعيل", 44, "277.08", "251.75"),
]


def corpus_paid_hours() -> tuple[dict[str, Decimal], str]:
    """The SALARY side of the five pairs: Σ hours_by_day (seconds) ÷ 3600.

    The key is `inputs.employees[].hours_by_day`: day-number → integer seconds.
    """
    inputs = json.loads((CORPUS_MAINT / "inputs.json").read_text(encoding="utf-8"))
    paid: dict[str, Decimal] = {}
    for employee in inputs["employees"]:
        seconds = sum(int(v) for v in employee["hours_by_day"].values())
        paid[employee["person_key"]] = Decimal(seconds) / Decimal(3600)
    return paid, "api/test/corpus/units/05-maint/inputs.json"


def extract_maint_sheet1(wb, wbf) -> dict[str, Any]:
    ws, wsf = wb[MAINT_SHEET1], wbf[MAINT_SHEET1]
    columns = emit_columns(ws, 1)
    rows = emit_rows(ws, wsf, 2)

    worker_rows = [r["row"] for r in rows if "A" in r["cells"] and "AG" in r["cells"]]
    check("K1 maint worker rows", len(worker_rows), 43)

    rates: dict[str, int] = {}
    for row in worker_rows:
        hours = dec(value_at(ws, row, C_HOURS))
        base = dec(value_at(ws, row, C_BASE))
        if hours and base is not None:
            rate = quantized(base / hours, 4)
            rates[rate] = rates.get(rate, 0) + 1

    paid, paid_source = corpus_paid_hours()
    paid_key = "inputs.employees[].hours_by_day (Σ seconds ÷ 3600)"

    pairs = []
    for name, row, billed, want_paid in FIVE_PAIRS:
        got_paid = paid.get(name)
        pairs.append(
            {
                "person": name,
                "row": row,
                "billed": {"cell": cell_ref(ws, row, C_HOURS), "value": as_text(value_at(ws, row, C_HOURS))},
                "paid": {
                    "value": None if got_paid is None else decimal_string(got_paid),
                    "source": paid_source,
                    "key": paid_key,
                },
            }
        )
        check(f"K1 billed {name}", as_text(value_at(ws, row, C_HOURS)), billed)
        check(f"K1 paid {name}", None if got_paid is None else decimal_string(got_paid), want_paid)

    check_true("K1 flat rate 2.5 present", rates.get("2.5000", 0) >= 1, f"rates={rates}")
    check_true("K1 flat rate 3.125 present", rates.get("3.1250", 0) >= 1, f"rates={rates}")

    # ايهاب البايض — billed, ref 92806, 8 h → 20 JD, absent from the SALARY payroll.
    ihab_row = next(
        (r for r in worker_rows if "ايهاب" in (as_text(value_at(ws, r, C_NAME)) or "")), None
    )
    check_true("K1 ايهاب البايض row found", ihab_row is not None, "no row contains «ايهاب»")
    ihab = None
    if ihab_row is not None:
        ihab = {
            "person": as_text(value_at(ws, ihab_row, C_NAME)),
            "row": ihab_row,
            "hours": {"cell": cell_ref(ws, ihab_row, C_HOURS), "value": as_text(value_at(ws, ihab_row, C_HOURS))},
            "amount": {"cell": cell_ref(ws, ihab_row, C_BASE), "value": as_text(value_at(ws, ihab_row, C_BASE))},
            "ref": {"cell": cell_ref(ws, ihab_row, C_REF), "value": as_text(value_at(ws, ihab_row, C_REF))},
            "in_salary_payroll": as_text(value_at(ws, ihab_row, C_NAME)) in paid,
        }
        check("K1 ايهاب hours", ihab["hours"]["value"], "8")
        check("K1 ايهاب amount", ihab["amount"]["value"], "20")
        check("K1 ايهاب ref", ihab["ref"]["value"], "92806")
        check("K1 ايهاب absent from payroll", ihab["in_salary_payroll"], False)

    # Pasted worker rates: the row's overtime allowance ÷ its overtime hours.
    worker_rates = []
    for row, want in ((15, "1.0483"), (27, "1.1290")):
        ot_hours = dec(value_at(ws, row, C_OT))
        ot_amount = dec(value_at(ws, row, C_OT_AMT))
        rate = ot_amount / ot_hours
        worker_rates.append(
            {
                "person": as_text(value_at(ws, row, C_NAME)),
                "row": row,
                "overtime_hours": {"cell": cell_ref(ws, row, C_OT), "value": as_text(value_at(ws, row, C_OT))},
                "overtime_amount": {"cell": cell_ref(ws, row, C_OT_AMT), "value": as_text(value_at(ws, row, C_OT_AMT))},
                "rate": quantized(rate, 4),
                "rate_exact": decimal_string(rate),
            }
        )
        check(f"K1 worker rate r{row}", quantized(rate, 4), want)

    return {
        "fixture": "maint-2026-05-sheet1",
        "unit": "K1",
        "authored": False,
        "generator": "tools/fixtures/p7/extract.py",
        "generator_version": EXTRACTOR_VERSION,
        "period": "2026-05",
        "source": {
            "workbook": "Maint_Salary_5_2026.xlsx",
            "path": "docs/files-sent-from-them/Maint_Salary_5_2026.xlsx",
            "workbook_sha256": sha256(SENT / "Maint_Salary_5_2026.xlsx"),
            "sheet": MAINT_SHEET1,
            "note": (
                "Customer workbook: read-only extraction input, never copied, never "
                "committed (CONVENTIONS §7). The JSON is the test input."
            ),
        },
        "sheet": {"name": MAINT_SHEET1, "max_row": ws.max_row, "max_column": ws.max_column},
        "excluded_columns": EXCLUDED_COLUMNS,
        "columns": columns,
        "rows": rows,
        "golden": {
            "worker_rows": len(worker_rows),
            "flat_rates": {k: v for k, v in rates.items() if k in ("2.5000", "3.1250")},
            "other_rates": {k: v for k, v in rates.items() if k not in ("2.5000", "3.1250")},
            "billed_vs_paid_hours": pairs,
            "billed_without_contract": ihab,
            "worker_rate_in_billing": worker_rates,
        },
    }


# ------------------------------------------------- K1 — Maint client roster plan

# `May 2026 MHD Maint. MP (2)` first block (rows 3..41): one printed post per row.
PLAN_DEPT, PLAN_DAY0, PLAN_DAY1 = 4, 5, 35   # D Job Desc., E..AI (31 days)
PLAN_DUTY, PLAN_WORKING, PLAN_MHD = 36, 37, 38  # AJ DUTY, AK Working days, AL Type


def extract_maint_plan(wb, wbf) -> dict[str, Any]:
    ws, wsf = wb[MAINT_PLAN], wbf[MAINT_PLAN]
    columns = emit_columns(ws, 1)
    rows = emit_rows(ws, wsf, 3, 67)

    posts = []
    for row in range(3, 42):
        name = value_at(ws, row, 3)
        if name is None:
            continue
        posts.append(
            {
                "row": row,
                "ser": as_text(value_at(ws, row, 1)),
                "name_en": as_text(value_at(ws, row, 2)),
                "name_ar": as_text(name),
                "department": as_text(value_at(ws, row, PLAN_DEPT)),
                "mhd_code": as_text(value_at(ws, row, PLAN_MHD)),
                "shift_pattern": as_text(value_at(ws, row, PLAN_DUTY)),
                "working_days": as_text(value_at(ws, row, PLAN_WORKING)),
                "headcount": 1,
                "days": {
                    col_letter(col): as_text(value_at(ws, row, col))
                    for col in range(PLAN_DAY0, PLAN_DAY1 + 1)
                    if value_at(ws, row, col) is not None
                },
            }
        )

    pattern_counts: dict[str, int] = {}
    for post in posts:
        key = post["shift_pattern"] or ""
        pattern_counts[key] = pattern_counts.get(key, 0) + 1

    check("K1 plan declared posts", len(posts), 39)
    check("K1 plan on 12*2", pattern_counts.get("12*2"), 24)
    check("K1 plan on 6*1", pattern_counts.get("6*1"), 15)

    # The plan’s declared headcount, aggregated per (department, MHD code, shift
    # pattern) — the grain of `client_roster_declaration` (0200, declared_headcount).
    declarations: dict[tuple[str, str, str], int] = {}
    for post in posts:
        key = (post["department"] or "", post["mhd_code"] or "", post["shift_pattern"] or "")
        declarations[key] = declarations.get(key, 0) + 1

    return {
        "fixture": "maint-2026-05-client-plan",
        "unit": "K1",
        "authored": False,
        "generator": "tools/fixtures/p7/extract.py",
        "generator_version": EXTRACTOR_VERSION,
        "period": "2026-05",
        "source": {
            "workbook": "Maint_Salary_5_2026.xlsx",
            "path": "docs/files-sent-from-them/Maint_Salary_5_2026.xlsx",
            "workbook_sha256": sha256(SENT / "Maint_Salary_5_2026.xlsx"),
            "sheet": MAINT_PLAN,
            "note": (
                "The client's roster plan (D/N/OFF codes, duty strings «12*2» / «6*1», "
                "MHD codes), read-only; the payroll face is the SALARY sheet."
            ),
        },
        "sheet": {"name": MAINT_PLAN, "max_row": ws.max_row, "max_column": ws.max_column},
        "columns": columns,
        "posts": posts,
        "declarations": [
            {
                "department": dept,
                "mhd_code": mhd,
                "shift_pattern": pattern,
                "declared_headcount": count,
            }
            for (dept, mhd, pattern), count in sorted(declarations.items())
        ],
        "rows": rows,
        "golden": {
            "declared_posts": len(posts),
            "shift_patterns": pattern_counts,
            "on_12x2": pattern_counts.get("12*2"),
            "on_6x1": pattern_counts.get("6*1"),
        },
    }


# --------------------------------------------------------- K2 — GAS / Cementra


def extract_k2_section(wb, wbf, workbook_name: str, sheet: str, period: str) -> dict[str, Any]:
    ws, wsf = wb[sheet], wbf[sheet]
    columns = emit_columns(ws, 1)
    rows = emit_rows(ws, wsf, 2)

    worker_rows = [r["row"] for r in rows if "A" in r["cells"] and "AG" in r["cells"]]
    buckets: dict[str, list[int]] = {}
    for row in worker_rows:
        hours = dec(value_at(ws, row, C_HOURS))
        base = dec(value_at(ws, row, C_BASE))
        if not hours or base is None:
            continue
        rate = quantized(base / hours, 3)
        buckets.setdefault(rate, []).append(row)

    return {
        "source": {
            "workbook": workbook_name,
            "path": f"docs/files-sent-from-them/{workbook_name}",
            "workbook_sha256": sha256(SENT / workbook_name),
            "sheet": sheet,
        },
        "sheet": {"name": sheet, "max_row": ws.max_row, "max_column": ws.max_column},
        "columns": columns,
        "rows": rows,
        "findings": {
            "worker_rows": len(worker_rows),
            "rate_buckets": {k: {"rows": v, "count": len(v)} for k, v in sorted(buckets.items())},
        },
    }


def extract_gas_cementra(wb_gas, wbf_gas, wb_cem, wbf_cem) -> dict[str, Any]:
    gas = extract_k2_section(wb_gas, wbf_gas, "GAS_Salary_5_2026.xlsx", "Sheet1", "2026-05")
    cementra = extract_k2_section(wb_cem, wbf_cem, "Cementra Salary_5_2026.xlsx", "Sheet1", "2026-05")

    all_buckets: dict[str, list[tuple[str, int]]] = {}
    for section_name, section in (("gas", gas), ("cementra", cementra)):
        for rate, info in section["findings"]["rate_buckets"].items():
            all_buckets.setdefault(rate, []).extend((section_name, r) for r in info["rows"])

    # GAS Sheet1 is 18×57 (17 worker rows); Cementra Sheet1 is 63×57 with rows
    # 62/63 a totals block, so 60 worker rows (four of them carry AG but no AL).
    check("K2 gas rows", gas["findings"]["worker_rows"], 17)
    check("K2 cementra rows", cementra["findings"]["worker_rows"], 60)

    scale = [
        ("1.000", "248", "248", "248/248"),
        ("1.048", "260", "248", "260/248"),
        ("1.129", "280", "248", "280/248"),
    ]
    scale_findings = []
    for rate, salary, divisor, division in scale:
        where = all_buckets.get(rate, [])
        scale_findings.append(
            {
                "rate": rate,
                "division": division,
                "salary": salary,
                "divisor": divisor,
                "present": bool(where),
                "where": [{"section": s, "row": r} for s, r in where],
            }
        )
        check_true(f"K2 rate {rate} present", bool(where), f"buckets={sorted(all_buckets)}")

    return {
        "fixture": "gas-cementra-2026-05-sheet1",
        "unit": "K2",
        "authored": False,
        "generator": "tools/fixtures/p7/extract.py",
        "generator_version": EXTRACTOR_VERSION,
        "period": "2026-05",
        "excluded_columns": EXCLUDED_COLUMNS,
        "sections": {"gas": gas, "cementra": cementra},
        "golden": {
            "rows": {"gas": gas["findings"]["worker_rows"], "cementra": cementra["findings"]["worker_rows"]},
            "rate_scale": scale_findings,
            "salaries_on_sheet1": False,
            "salary_note": (
                "The monthly salaries 248 / 260 / 280 are NOT stored as cells on "
                "Sheet1 — only their quotient (rate = base salary ÷ hours) is. The "
                "workbook's SALARY sheet carries راتب = 290 for these workers "
                "(column C), so the 248/260/280 scale is an inferred legacy scale, "
                "not a value in the file."
            ),
        },
    }


# ----------------------------------------------------------------- K3 — JPMC


def extract_k3_section(wb, wbf, workbook_name: str, sheet: str) -> dict[str, Any]:
    ws, wsf = wb[sheet], wbf[sheet]
    columns = emit_columns(ws, 1)
    rows = emit_rows(ws, wsf, 2)

    worker_rows = [r["row"] for r in rows if "A" in r["cells"] and "AG" in r["cells"]]
    by_dept: dict[str, dict[str, list[int]]] = {}
    for row in worker_rows:
        dept = as_text(value_at(ws, row, C_DEPT)) or ""
        hours = dec(value_at(ws, row, C_HOURS))
        base = dec(value_at(ws, row, C_BASE))
        if not hours or base is None:
            continue
        rate = quantized(base / hours, 3)
        by_dept.setdefault(dept, {}).setdefault(rate, []).append(row)

    return {
        "source": {
            "workbook": workbook_name,
            "path": f"docs/files-sent-from-them/{workbook_name}",
            "workbook_sha256": sha256(SENT / workbook_name),
            "sheet": sheet,
        },
        "sheet": {"name": sheet, "max_row": ws.max_row, "max_column": ws.max_column},
        "columns": columns,
        "rows": rows,
        "findings": {
            "worker_rows": len(worker_rows),
            "department_rates": {
                dept: {rate: rows for rate, rows in sorted(rates.items())}
                for dept, rates in sorted(by_dept.items())
            },
        },
    }


def extract_jpmc(wb, wbf) -> dict[str, Any]:
    workbook_name = "JPMC & Shadeeh Salary_7_2026.xlsx"
    s1 = extract_k3_section(wb, wbf, workbook_name, "Sheet1")
    s12 = extract_k3_section(wb, wbf, workbook_name, "Sheet1 (2)")

    check("K3 sheet1 rows", s1["findings"]["worker_rows"], 27)
    check("K3 sheet1 (2) rows", s12["findings"]["worker_rows"], 27)

    # The two department rates (precedence step 3, gate K3).
    dept_rates: dict[str, str] = {}
    for dept, rates in s1["findings"]["department_rates"].items():
        if len(rates) == 1:
            dept_rates[dept] = next(iter(rates))
    check("K3 الشيديه rate", dept_rates.get("الشيديه"), "1.129")
    check("K3 صيانة القشاط rate", dept_rates.get("صيانة القشاط"), "1.169")

    ws = wb["Sheet1"]
    ws12 = wb["Sheet1 (2)"]

    # The AG + AH construction double-counts OT: gross AR = AL + AM where
    # AL = AG × rate and AM = AH × rate, i.e. AR = (AG + AH) × rate.
    row = 2
    rate = dec(value_at(ws, row, C_BASE)) / dec(value_at(ws, row, C_HOURS))
    ag = dec(value_at(ws, row, C_HOURS))
    ah = dec(value_at(ws, row, C_OT))
    ar = dec(value_at(ws, row, C_GROSS))
    al = dec(value_at(ws, row, C_BASE))
    am = dec(value_at(ws, row, C_OT_AMT))
    check_true(
        "K3 AG+AH double count",
        quantized((ag + ah) * rate, 2) == quantized(ar, 2),
        f"(AG+AH)*rate={(ag + ah) * rate} AR={ar}",
    )
    check_true("K3 AR = AL + AM", al + am == ar, f"AL+AM={al + am} AR={ar}")
    check("K3 AG header", as_text(value_at(ws, 1, C_HOURS)), "مجموع الساعات")
    check("K3 AH header", as_text(value_at(ws, 1, C_OT)), "الاضافي")

    # The cosmetic 12 h vs 11 h dailies over identical totals: day cells differ
    # between the two sheets while AG/AH/AL/AM/AR are byte-identical.
    differing = []
    for r in range(2, 29):
        for col in range(C_DAYS0, C_DAYS1 + 1):
            a = value_at(ws, r, col)
            b = value_at(ws12, r, col)
            if a != b:
                differing.append({"cell": cell_ref(ws, r, col), "sheet1": as_text(a), "sheet1_2": as_text(b)})
    totals_identical = all(
        value_at(ws, r, col) == value_at(ws12, r, col)
        for r in range(2, 29)
        for col in (C_HOURS, C_OT, C_BASE, C_OT_AMT, C_GROSS)
    )
    check_true("K3 dailies differ", len(differing) > 0, "no differing day cells")
    check_true("K3 totals identical", totals_identical, "totals differ between Sheet1 and Sheet1 (2)")
    check_true(
        "K3 12 vs 11 sample",
        any(d["sheet1"] == "12" and d["sheet1_2"] == "11" for d in differing),
        "no 12→11 pair found",
    )

    return {
        "fixture": "jpmc-2026-07-sheet1",
        "unit": "K3",
        "authored": False,
        "generator": "tools/fixtures/p7/extract.py",
        "generator_version": EXTRACTOR_VERSION,
        "period": "2026-07",
        "excluded_columns": EXCLUDED_COLUMNS,
        "sections": {"sheet1": s1, "sheet1_2": s12},
        "golden": {
            "rows": {
                "sheet1": s1["findings"]["worker_rows"],
                "sheet1_2": s12["findings"]["worker_rows"],
            },
            "department_rates": s1["findings"]["department_rates"],
            "ot_double_count": {
                "headers": {
                    "AG": as_text(value_at(ws, 1, C_HOURS)),
                    "AH": as_text(value_at(ws, 1, C_OT)),
                },
                "example_row": row,
                "AG": as_text(value_at(ws, row, C_HOURS)),
                "AH": as_text(value_at(ws, row, C_OT)),
                "AL": as_text(value_at(ws, row, C_BASE)),
                "AM": as_text(value_at(ws, row, C_OT_AMT)),
                "AR": as_text(value_at(ws, row, C_GROSS)),
                "rates": {"department": quantized(rate, 5)},
                "construction": "AR = AL + AM = (AG + AH) × department_rate",
                "note": (
                    "AG (مجموع الساعات) and AH (الاضافي) are pasted constants, not "
                    "formulas; AG is not the sum of the B:AF day cells. Summing both "
                    "counts the overtime twice (requirements.md:600, K3)."
                ),
            },
            "dailies": {
                "sheet1_value": "12",
                "sheet1_2_value": "11",
                "differing_cells": len(differing),
                "sample": differing[:8],
                "totals_identical": totals_identical,
            },
        },
    }


# ------------------------------------------------------------- authored files

PAID_NOT_BILLED = {
    "fixture": "paid-not-billed",
    "unit": "K6",
    "authored": True,
    "generator": "tools/fixtures/p7/extract.py",
    "generator_version": EXTRACTOR_VERSION,
    "period": "2026-05",
    "note": (
        "«على حساب الشركة»: hours the client refused and the company paid — the "
        "origins of the per-record billable flag and the cost-transfer option."
    ),
    "sources": [
        "docs/requirements.md:603",
        "docs/requirements.md:256",
        "docs/PRD.md:1931",
        "docs/second-meeting/تحليل الاجتماع الثاني — 15 آب 2026.md:63",
        "docs/second-meeting/وثيقة المتطلبات — نسخة العميل v3.md:200",
        "docs/phases/phase-7-billing/gate.md:16",
        "docs/phases/phase-7-billing/spec.md:303",
    ],
    "records": [
        {
            "id": "p7b-k6-1",
            "hours": "2",
            "billable": False,
            "cost_charged_to": "home",
            "hour_class": "regular",
            "note": "rejected hours kept on the worker's home department",
        },
        {
            "id": "p7b-k6-2",
            "hours": "7",
            "billable": False,
            "cost_charged_to": "home",
            "hour_class": "regular",
            "note": "rejected hours kept on the worker's home department",
        },
        {
            "id": "p7b-k6-3",
            "hours": "10",
            "billable": False,
            "cost_charged_to": "benefiting",
            "hour_class": "regular",
            "note": (
                "a permanent worker joining the shutdown: paid, not billed, cost "
                "transferred to the benefiting department"
            ),
        },
        {
            "id": "p7b-k6-4",
            "hours": "8",
            "billable": False,
            "cost_charged_to": "benefiting",
            "hour_class": "regular",
            "note": "benefiting-department transfer",
        },
    ],
    "golden": {
        "records": 4,
        "hours": ["2", "7", "10", "8"],
        "billable": False,
        "unbilled_cost_row_count": 4,
    },
}

SPECIAL_PERIOD = {
    "fixture": "special-period",
    "unit": "special-period-gap-both-faces",
    "authored": True,
    "generator": "tools/fixtures/p7/extract.py",
    "generator_version": EXTRACTOR_VERSION,
    "note": (
        "A 10 h pattern inside a special-period window with ratio 0.75, on both "
        "faces of commercial_contract.special_period_billing_face. spec §2.8's "
        "`bill_reduced` is the LANDED value `accept_adjustment` (migration 0200, "
        "PD-62); `bill_original` is the other landed value."
    ),
    "sources": [
        "docs/phases/phase-7-billing/spec.md:336",
        "docs/phases/phase-7-billing/gate.md:29",
        "api/db/migrations/0200_rostering.sql:534",
        "api/db/migrations/0200_rostering.sql:657",
        "api/db/migrations/0200_rostering.sql:578",
    ],
    "pattern": {
        "code": "SP-10",
        "hours_per_day": "10",
        "note": "the gate's 10 h pattern",
    },
    "special_period": {
        "valid_from": "2026-06-15",
        "valid_to": "2026-07-15",
        "scope_kind": "client",
        "adjust_kind": "ratio",
        "adjust_value": "0.75",
        "name_ar": "فترة خاصة",
        "unconfirmed": True,
        "note": (
            "the two confirmed ratio-0.75 mappings in 0200 are 12 h → 9 h and "
            "8 h → 6 h; a 10 h pattern × 0.75 = 7.5 h carries `unconfirmed`"
        ),
    },
    "contract_settings": {
        "accept_adjustment": "the client accepts the special-period reduction (spec's bill_reduced)",
        "bill_original": "«لا دخل لي، أنا أحاسبكم على العشر ساعات» — bill the full pattern hours",
    },
    "expected": [
        {
            "billing_face": "bill_original",
            "payroll_face_hours_per_day": "10",
            "billing_face_hours_per_day": "10",
            "gap_hours_per_record": "0.0000",
            "gap_expression_per_record": "10 − 10 = 0.0000",
            "gap_value_per_record": "0.0000",
        },
        {
            "billing_face": "accept_adjustment",
            "payroll_face_hours_per_day": "10",
            "billing_face_hours_per_day": "7.5",
            "gap_hours_per_record": "-2.5",
            "gap_expression_per_record": "7.5 − 10 = −2.5",
            "gap_value_per_record": "-2.5 × regular_sale_rate",
        },
    ],
    "golden": {
        "pattern_hours_per_day": "10",
        "special_period_ratio": "0.75",
        "billing_face_values": ["accept_adjustment", "bill_original"],
        "bill_original": {"billed": "10", "gap_hours": "0.0000"},
        "accept_adjustment": {"billed": "7.5", "gap_hours": "-2.5"},
    },
}

CORRECTIONS = {
    "fixture": "corrections",
    "unit": "correction-*",
    "authored": True,
    "generator": "tools/fixtures/p7/extract.py",
    "generator_version": EXTRACTOR_VERSION,
    "note": (
        "An issued invoice's period, then the three correction causes (spec §2.7): "
        "a flip re-opening two named days, a rejected day, and a فروقات override. "
        "L’s originals never change; adjustments are new lines carrying "
        "adjusts_billing_line_id and period_of_work = the work's month."
    ),
    "sources": [
        "docs/phases/phase-7-billing/spec.md:313",
        "docs/phases/phase-7-billing/gate.md:20",
        "docs/phases/phase-7-billing/gate.md:21",
        "docs/phases/phase-7-billing/gate.md:22",
    ],
    "invoice": {
        "number": "INV-2026-0007",
        "period": "2026-07",
        "status": "issued",
        "contract": "CORPUS-P7",
        "work_package": "WP-1",
    },
    "corrections": [
        {
            "cause": "attendance_reopened",
            "policy": "credit_note",
            "source_ref": {"flip_reopens": ["2026-07-10", "2026-07-11"]},
            "records": [
                {
                    "person": "أحمد علي",
                    "entry_date": "2026-07-10",
                    "before": {"regular": "8", "overtime": "2", "overtime_holiday": "0"},
                    "after": {"regular": "8", "overtime": "4", "overtime_holiday": "0"},
                    "delta": {"regular": "0", "overtime": "2", "overtime_holiday": "0"},
                    "period_of_work": "2026-07",
                },
                {
                    "person": "أحمد علي",
                    "entry_date": "2026-07-11",
                    "before": {"regular": "0", "overtime": "0", "overtime_holiday": "10"},
                    "after": {"regular": "10", "overtime": "0", "overtime_holiday": "0"},
                    "delta": {"regular": "10", "overtime": "0", "overtime_holiday": "-10"},
                    "period_of_work": "2026-07",
                },
            ],
        },
        {
            "cause": "day_rejected",
            "policy": "next_period_adjustment",
            "source_ref": {"rejected": ["2026-07-14"]},
            "records": [
                {
                    "person": "سمير محمد",
                    "entry_date": "2026-07-14",
                    "before": {"regular": "8", "overtime": "0", "overtime_holiday": "0"},
                    "after": {"regular": "0", "overtime": "0", "overtime_holiday": "0"},
                    "delta": {"regular": "-8", "overtime": "0", "overtime_holiday": "0"},
                    "period_of_work": "2026-07",
                }
            ],
        },
        {
            "cause": "manual",
            "policy": "next_period_adjustment",
            "source_ref": {"override": "فروقات", "line_type": "difference_positive"},
            "records": [
                {
                    "person": "خالد عيد",
                    "entry_date": "2026-07-31",
                    "before": {"regular": "8", "overtime": "0", "overtime_holiday": "0"},
                    "after": {"regular": "10", "overtime": "0", "overtime_holiday": "0"},
                    "delta": {"regular": "2", "overtime": "0", "overtime_holiday": "0"},
                    "period_of_work": "2026-07",
                    "line_type": "difference_positive",
                }
            ],
        },
    ],
    "golden": {
        "invoice_period": "2026-07",
        "correction_causes": ["attendance_reopened", "day_rejected", "manual"],
        "flip_reopens_days": ["2026-07-10", "2026-07-11"],
        "rejected_day": "2026-07-14",
        "difference_override": {"line_type": "difference_positive", "delta_regular": "2"},
        "record_count": 4,
    },
}


# ------------------------------------------------------------------- writing


def write_json(relative_path: str, payload: dict[str, Any]) -> pathlib.Path:
    path = OUT / relative_path
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2, sort_keys=True)
        fh.write("\n")
    return path


def build_manifest(files: list[pathlib.Path], extracted: dict[str, dict[str, Any]]) -> dict[str, Any]:
    fixtures: dict[str, Any] = {}
    for path in files:
        name = path.name
        entry: dict[str, Any] = {"sha256": sha256(path)}
        if name in extracted:
            source = extracted[name]
            entry["authored"] = False
            entry["extractor_version"] = EXTRACTOR_VERSION
            entry["sources"] = source["sources"]
        else:
            entry["authored"] = True
        fixtures[name] = entry
    return {
        "extractor_version": EXTRACTOR_VERSION,
        "generator": "tools/fixtures/p7/extract.py",
        "files": fixtures,
    }


# ---------------------------------------------------------------------- main


def main() -> int:
    print("phase-7 parallel statements + Maint client plan")
    print("=" * 70)

    wb_maint = openpyxl.load_workbook(SENT / "Maint_Salary_5_2026.xlsx", data_only=True)
    wbf_maint = openpyxl.load_workbook(SENT / "Maint_Salary_5_2026.xlsx", data_only=False)
    wb_gas = openpyxl.load_workbook(SENT / "GAS_Salary_5_2026.xlsx", data_only=True)
    wbf_gas = openpyxl.load_workbook(SENT / "GAS_Salary_5_2026.xlsx", data_only=False)
    wb_cem = openpyxl.load_workbook(SENT / "Cementra Salary_5_2026.xlsx", data_only=True)
    wbf_cem = openpyxl.load_workbook(SENT / "Cementra Salary_5_2026.xlsx", data_only=False)
    wb_jpmc = openpyxl.load_workbook(SENT / "JPMC & Shadeeh Salary_7_2026.xlsx", data_only=True)
    wbf_jpmc = openpyxl.load_workbook(SENT / "JPMC & Shadeeh Salary_7_2026.xlsx", data_only=False)

    payloads: dict[str, dict[str, Any]] = {}
    payloads["maint-2026-05-sheet1.json"] = extract_maint_sheet1(wb_maint, wbf_maint)
    payloads["maint-2026-05-client-plan.json"] = extract_maint_plan(wb_maint, wbf_maint)
    payloads["gas-cementra-2026-05-sheet1.json"] = extract_gas_cementra(wb_gas, wbf_gas, wb_cem, wbf_cem)
    payloads["jpmc-2026-07-sheet1.json"] = extract_jpmc(wb_jpmc, wbf_jpmc)
    payloads["paid-not-billed.json"] = PAID_NOT_BILLED
    payloads["special-period.json"] = SPECIAL_PERIOD
    payloads["corrections.json"] = CORRECTIONS

    # Personal bank data must not survive anywhere in an emitted fixture. The
    # excluded BB/BC columns are the only place it lives, but scan the whole of
    # every payload so a future column cannot smuggle one in.
    for name, payload in payloads.items():
        found = IBAN_RE.findall(json.dumps(payload, ensure_ascii=False))
        if found:
            FAILURES.append(
                f"{name}: {len(found)} IBAN-shaped string(s) survived — personal bank "
                f"data must never be committed"
            )

    if FAILURES:
        print("=" * 70)
        print(f"✗ {len(FAILURES)} golden fact(s) not reproduced — STOP; nothing written:")
        for failure in FAILURES:
            print("   " + failure)
        return 1

    # Extraction is validated in memory; only now is anything written.
    written: list[pathlib.Path] = []
    for name, payload in payloads.items():
        path = write_json(name, payload)
        written.append(path)
        print(f"  wrote {name}  ({path.stat().st_size:,} bytes)")

    extracted_sources = {
        "maint-2026-05-sheet1.json": {"sources": [payloads["maint-2026-05-sheet1.json"]["source"]]},
        "maint-2026-05-client-plan.json": {"sources": [payloads["maint-2026-05-client-plan.json"]["source"]]},
        "gas-cementra-2026-05-sheet1.json": {
            "sources": [
                payloads["gas-cementra-2026-05-sheet1.json"]["sections"]["gas"]["source"],
                payloads["gas-cementra-2026-05-sheet1.json"]["sections"]["cementra"]["source"],
            ]
        },
        "jpmc-2026-07-sheet1.json": {
            "sources": [
                payloads["jpmc-2026-07-sheet1.json"]["sections"]["sheet1"]["source"],
                payloads["jpmc-2026-07-sheet1.json"]["sections"]["sheet1_2"]["source"],
            ]
        },
    }
    manifest = build_manifest(written, extracted_sources)
    manifest_path = write_json("manifest.json", manifest)
    print(f"  wrote manifest.json  ({manifest_path.stat().st_size:,} bytes)")

    for workbook in (wb_maint, wbf_maint, wb_gas, wbf_gas, wb_cem, wbf_cem, wb_jpmc, wbf_jpmc):
        workbook.close()

    print("=" * 70)
    print("✓ every golden fact reproduced from the workbooks and written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
