#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Extract the phase-4 group-D corpus grids from the customer workbooks.

The workbooks in `docs/files-sent-from-them/` are customer files: READ-ONLY
inputs here, never copied, never committed (CONVENTIONS.md §7). This script and
the JSON it produces are committed. CI has no openpyxl: **the JSON is the test
input, the workbook never is.**

    python3 -m venv .venv && .venv/bin/pip install openpyxl
    .venv/bin/python tools/corpus/extract-grid.py

Writes `api/test/fixtures/corpus/<unit>/grid.json` for the five group-D units
(`docs/phases/phase-4-classification/spec.md` §6):

  07-jpmc-shadeeh     D1, D3, D4 — July 2026, incl. the seven monthly rows whose
                      AN (overtime) link was deleted: 385.5 computed OT hours
                      the file never paid (analysis/verification-analysis.md §2)
  05-cementra-other   D2 — النجار's 496 h month and عتويل's two 248 h contracts
  07-phosphate        D5, D7 — July 2026, طه حسن / عبد العظيم rest-day deals
  05-gas              D6 parameters — the 156/144-vs-248 denominator split
  05-cementra-main    the mother statement — 2,586 يوميات OT hours (volume)

SHAPE (spec.md §6). Per employee row:
`{person, contract, attendance_type, pattern, days: [{date, roster_kind,
roster_hours, actual_hours}]}` — plus the file's OWN bucket columns as the
expected values: per day under `expected`, per row under `expected_totals`
(from the الدوام engine blocks) and `salary_row` (the SALARY money-block cells,
with each bucket cell classified as `formula` / `constant` / `blank`, because a
blank AN is the deleted-link evidence and a constant AN is a hand-typed one).

GOLDEN VALUES COME FROM THE WORKBOOK, NOT FROM CLASSIFICATION LOGIC. Nothing
below recomputes a bucket; every bucket cell is read from the file. The
documented control totals (385.5, 2,586, 496, …) are ASSERTED here against the
cells read, and a mismatch stops the extraction with a non-zero exit — it is a
contradiction to report, never a number to normalize (CONVENTIONS §5).

BLANK VS ZERO IS PRESERVED (INV-7). `actual_hours` is read from the SALARY
day cells F:AJ, which are pasted constants: `null` = a blank cell, `0` = a
written zero. The الدوام raw block is NOT used for this — it is an INDEX pull
that renders a blank source cell as 0 and would erase the distinction (the
distinction that decides مجدي's negative net at Phosphate, excel-07 §3.4).
`roster_hours` likewise keeps `null` (blank / the «PH» text cell) apart from a
written `0` (a rest day).
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import pathlib
import sys

try:
    import openpyxl
except ImportError:  # pragma: no cover - operator error
    sys.exit("needs openpyxl:  python3 -m venv .venv && .venv/bin/pip install openpyxl")

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SENT = ROOT / "docs" / "files-sent-from-them"
OUT = ROOT / "api" / "test" / "fixtures" / "corpus"

DAYS = 31

# ── SALARY sheet columns (1-based). Identical in all five workbooks — verified
# against each header row at extraction time, not assumed. ──────────────────
S_NAME, S_RATE, S_ALLOW, S_TYPE = 2, 3, 4, 5
S_FIRST_DAY = 6                      # F .. AJ = 6..36
S_TOTAL, S_REQUIRED = 37, 38         # AK, AL
S_BASIC, S_OT, S_PH, S_REST = 39, 40, 41, 43   # AM, AN, AO, AQ
S_CONTINUITY = 44                    # AR
S_DEPT, S_JOB, S_ATTYPE = 45, 46, 47  # AS, AT, AU

# ── الدوام sheet blocks (1-based). Byte-identical layout in all five files:
# raw D:AH + AI «Original», Basic AK:BO → BP, Over_1 BR:CV → CW,
# Over_2 CY:EC → ED, Over-ph EF:FJ → FK, Roster FM:GQ → GR. ────────────────
D_FIRST_DAY = 4                      # D .. AH
D_ORIGINAL = 35                      # AI
D_BASIC_FIRST, D_BASIC_TOT = 37, 68      # AK:BO → BP
D_OT_FIRST, D_OT_TOT = 70, 101           # BR:CV → CW
D_REST_FIRST, D_REST_TOT = 103, 134      # CY:EC → ED
D_PH_FIRST, D_PH_TOT = 136, 167          # EF:FJ → FK
D_ROSTER_FIRST, D_ROSTER_TOT = 169, 200  # FM:GQ → GR

# The workbook's own Arabic bucket labels are swapped relative to their sources
# in different files (excel-07 §11.4): SALARY AO is labeled «إضافي 1.5 العيد»
# in four files and «ساعات الاجازة الرسمية» in Phosphate, but ALWAYS reads the
# Over-ph block, and AQ always reads Over_2. The fixture keys therefore name
# the ENGINE block, never the header text: overtime = Over_1, rest_day =
# Over_2, holiday = Over-ph (analysis/excel-05-analysis.md §0.1, CONFIRMED 5×).
LABEL_WARNING = (
    "SALARY AO/AQ header labels are crossed relative to their hour sources and "
    "differ across files; the fixture keys follow the engine blocks (Over_1 = "
    "overtime, Over_2 = rest_day, Over-ph = holiday), never the header text."
)

problems: list[str] = []


def fail(msg: str) -> None:
    problems.append(msg)


def check(label: str, got, want) -> None:
    if got != want:
        fail(f"{label}: got {got!r}, documented {want!r}")


def check_close(label: str, got: float, want: float, eps: float = 1e-9) -> None:
    if abs(got - want) > eps:
        fail(f"{label}: got {got!r}, documented {want!r}")


def sha256(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def num(v):
    """A plain number, or None. Anything else is a contradiction to report."""
    if v is None or isinstance(v, (int, float)):
        return v
    return None


def cell_kind(ws_formula, row: int, col: int) -> str:
    """formula | constant | blank — how the SALARY money cell got its value.

    This classification is the evidence D3 stands on: a BLANK AN is the deleted
    overtime link (the 385.5 h), a CONSTANT AN is a hand-typed number (قصي's
    27), and the difference is invisible in a data_only read.
    """
    v = ws_formula.cell(row=row, column=col).value
    if v is None:
        return "blank"
    if isinstance(v, str) and v.startswith("="):
        return "formula"
    return "constant"


def extract_unit(key: str, cfg: dict) -> dict:
    path = SENT / cfg["file"]
    if not path.exists():
        sys.exit(f"missing customer workbook: {path}")
    wb = openpyxl.load_workbook(path, data_only=True)
    wbf = openpyxl.load_workbook(path, data_only=False)
    sal, sal_f = wb["SALARY"], wbf["SALARY"]
    dw = wb["الدوام"]

    # ── header contract: the layout this extractor was written against ──
    hdr = [sal.cell(row=2, column=c).value for c in range(1, 48)]
    header_notes: list[str] = []
    for col, want in [(1, "الرقم"), (2, "الاسم"), (5, "Type"), (37, "مجموع الساعات"),
                      (38, "المطلوب"), (44, "الاستمرار"), (47, "نوع الدوام")]:
        got = hdr[col - 1]
        if col == 1 and got == "p":
            # Phosphate's serial column is headed «p», not «الرقم» — the workbook's
            # own label, recorded verbatim instead of normalized away. The column is
            # still the serial column: every row's serial is asserted per unit below.
            header_notes.append("SALARY!A2 header is «p», not «الرقم» (Phosphate workbook label)")
            continue
        if got != want:
            fail(f"{key}: SALARY col {col} header {got!r}, expected {want!r}")
    dates = [sal.cell(row=2, column=S_FIRST_DAY + d).value for d in range(DAYS)]
    if not all(isinstance(v, dt.datetime) for v in dates):
        fail(f"{key}: SALARY day headers are not dates: {dates[:3]}…")
    iso_dates = [v.date().isoformat() for v in dates]
    check(f"{key} first day", iso_dates[0], f"{cfg['period']}-01")
    check(f"{key} last day", iso_dates[-1], f"{cfg['period']}-{DAYS}")
    for d in range(1, DAYS):
        if (dates[d] - dates[d - 1]).days != 1:
            fail(f"{key}: SALARY day headers are not contiguous at day {d + 1}")

    dwhdr = [dw.cell(row=1, column=c).value for c in range(1, D_ROSTER_TOT + 1)]
    for col, want in [(1, "الرقم"), (2, "الاسم"), (3, "WORK"), (D_ORIGINAL, "Original"),
                      (D_BASIC_TOT, "Basic"), (D_OT_TOT, "Over_1"),
                      (D_REST_TOT, "Over_2"), (D_PH_TOT, "Over-ph"),
                      (D_ROSTER_TOT, "Roster")]:
        if dwhdr[col - 1] != want:
            fail(f"{key}: الدوام col {col} header {dwhdr[col - 1]!r}, expected {want!r}")
    if dwhdr[D_FIRST_DAY - 1:D_FIRST_DAY + DAYS - 1] != list(range(1, DAYS + 1)):
        fail(f"{key}: الدوام raw day columns are not 1..{DAYS}")

    # ── the roster helper table (hidden rows 4..26 of SALARY) ──
    patterns: dict[str, dict] = {}
    for r in range(4, 27):
        code = sal.cell(row=r, column=2).value
        if not isinstance(code, str) or not code.strip() or code.strip() == "الاسم":
            continue
        code = code.strip()
        template = [sal.cell(row=r, column=S_FIRST_DAY + d).value for d in range(DAYS)]
        for d, v in enumerate(template):
            if v is not None and not isinstance(v, (int, float)) and str(v).strip() != "PH":
                fail(f"{key}: pattern {code} day {d + 1} cell {v!r} is neither hours, PH nor blank")
        patterns[code] = {
            "helper_row": r,
            "scheduled_days": num(sal.cell(row=r, column=3).value),
            "required_hours": num(sal.cell(row=r, column=37).value),
            "template_days": [
                "PH" if isinstance(v, str) and v.strip() == "PH"
                else (None if v is None else v)
                for v in template
            ],
        }
    if not patterns:
        fail(f"{key}: no roster helper rows found")

    # ── employee rows: a numeric serial and a real name ──
    emp_rows: list[int] = []
    for r in range(27, sal.max_row + 1):
        name = sal.cell(row=r, column=S_NAME).value
        serial = sal.cell(row=r, column=1).value
        if (isinstance(name, str) and name.strip() and name.strip() != "الاسم"
                and isinstance(serial, (int, float))):
            emp_rows.append(r)
    check(f"{key} employee rows", len(emp_rows), cfg["rows"])

    # الدوام rows in the same order — verified by name, never assumed.
    dw_rows: list[int] = []
    for r in range(2, dw.max_row + 1):
        name = dw.cell(row=r, column=2).value
        if isinstance(name, str) and name.strip():
            dw_rows.append(r)
    check(f"{key} الدوام rows", len(dw_rows), cfg["rows"])

    rows: list[dict] = []
    for i, (rs, rd) in enumerate(zip(emp_rows, dw_rows)):
        name = sal.cell(row=rs, column=S_NAME).value.strip()
        dname = dw.cell(row=rd, column=2).value.strip()
        if name != dname:
            fail(f"{key}: SALARY row {rs} «{name}» ≠ الدوام row {rd} «{dname}»")
        pattern = sal.cell(row=rs, column=S_TYPE).value
        pattern = pattern.strip() if isinstance(pattern, str) and pattern.strip() else None
        if pattern is not None and pattern not in patterns:
            fail(f"{key}: row {rs} pattern {pattern!r} has no helper row")

        days: list[dict] = []
        for d in range(DAYS):
            actual = sal.cell(row=rs, column=S_FIRST_DAY + d).value
            if actual is not None and not isinstance(actual, (int, float)):
                fail(f"{key}: {name} day {d + 1} actual {actual!r} is not hours/blank")
            roster = dw.cell(row=rd, column=D_ROSTER_FIRST + d).value
            if isinstance(roster, str) and roster.strip() == "PH":
                kind, hours = "public_holiday", None
            elif roster is None:
                kind, hours = "rest", None
            elif isinstance(roster, (int, float)) and roster > 0:
                kind, hours = "work", roster
            elif isinstance(roster, (int, float)):
                kind, hours = "rest", roster      # a written 0, kept distinct from blank
            else:
                fail(f"{key}: {name} day {d + 1} roster cell {roster!r}")
                kind, hours = "rest", None
            buckets = {
                "basic": dw.cell(row=rd, column=D_BASIC_FIRST + d).value,
                "overtime": dw.cell(row=rd, column=D_OT_FIRST + d).value,
                "rest_day": dw.cell(row=rd, column=D_REST_FIRST + d).value,
                "holiday": dw.cell(row=rd, column=D_PH_FIRST + d).value,
            }
            for b, v in buckets.items():
                if not isinstance(v, (int, float)):
                    fail(f"{key}: {name} day {d + 1} {b} cell {v!r} — a cached value "
                         "is missing; open and re-save the workbook, do not patch the JSON")
            days.append({
                "date": iso_dates[d],
                "roster_kind": kind,
                "roster_hours": hours,
                "actual_hours": actual,   # null = blank, 0 = written zero (INV-7)
                "expected": buckets,
            })

        totals = {
            "actual": num(dw.cell(row=rd, column=D_ORIGINAL).value),
            "required": num(dw.cell(row=rd, column=D_ROSTER_TOT).value),
            "basic": num(dw.cell(row=rd, column=D_BASIC_TOT).value),
            "overtime": num(dw.cell(row=rd, column=D_OT_TOT).value),
            "rest_day": num(dw.cell(row=rd, column=D_REST_TOT).value),
            "holiday": num(dw.cell(row=rd, column=D_PH_TOT).value),
        }
        # The engine's own continuity, derived from its own cells: every block
        # total must equal its 31 day cells, and the four blocks must sum to the
        # day. A break here is a corrupt extraction, not a business fact.
        for b in ("basic", "overtime", "rest_day", "holiday"):
            check_close(f"{key} {name} {b} block total",
                        sum(day["expected"][b] for day in days), totals[b])
        check_close(f"{key} {name} engine continuity",
                    totals["basic"] + totals["overtime"] + totals["rest_day"] + totals["holiday"],
                    totals["actual"])

        dept = sal.cell(row=rs, column=S_DEPT).value
        job = sal.cell(row=rs, column=S_JOB).value
        rows.append({
            "row": rs,
            "engine_row": rd,
            "serial": int(sal.cell(row=rs, column=1).value),
            "person": name,
            "department": dept.strip() if isinstance(dept, str) else None,
            "job": job.strip() if isinstance(job, str) else None,
            "contract": " / ".join(p for p in (
                dept.strip() if isinstance(dept, str) else None,
                job.strip() if isinstance(job, str) and job.strip() != "0" else None,
            ) if p) or None,
            "attendance_type": (lambda v: v.strip() if isinstance(v, str) else None)(
                sal.cell(row=rs, column=S_ATTYPE).value),
            "pattern": pattern,
            "rate": num(sal.cell(row=rs, column=S_RATE).value),
            "allowance": num(sal.cell(row=rs, column=S_ALLOW).value),
            "days": days,
            "expected_totals": totals,
            "salary_row": {
                "total_actual": num(sal.cell(row=rs, column=S_TOTAL).value),
                "required": num(sal.cell(row=rs, column=S_REQUIRED).value),
                "basic": num(sal.cell(row=rs, column=S_BASIC).value),
                "overtime": num(sal.cell(row=rs, column=S_OT).value),
                "holiday": num(sal.cell(row=rs, column=S_PH).value),
                "rest_day": num(sal.cell(row=rs, column=S_REST).value),
                "continuity_flag": sal.cell(row=rs, column=S_CONTINUITY).value,
                "cell_kinds": {
                    "basic": cell_kind(sal_f, rs, S_BASIC),
                    "overtime": cell_kind(sal_f, rs, S_OT),
                    "holiday": cell_kind(sal_f, rs, S_PH),
                    "rest_day": cell_kind(sal_f, rs, S_REST),
                },
            },
        })

    wb.close()
    wbf.close()
    return {
        "unit": key,
        "origin": "corpus",
        "generated_by": "tools/corpus/extract-grid.py",
        "period": cfg["period"],
        "source": {
            "workbook": cfg["file"],
            "workbook_sha256": sha256(path),
            "workbook_path": f"docs/files-sent-from-them/{cfg['file']}",
            "salary_sheet": "SALARY",
            "engine_sheet": "الدوام",
            "note": ("Customer workbook: read-only extraction input, never copied, "
                     "never committed (CONVENTIONS.md §7). The JSON is the test input."),
        },
        "provenance": {
            "salary_columns": {
                "serial": "A", "name": "B", "rate": "C", "allowance": "D", "pattern": "E",
                "days": "F:AJ (pasted constants; null = blank, 0 = written zero)",
                "total_actual": "AK", "required": "AL", "basic": "AM", "overtime": "AN",
                "holiday": "AO", "rest_day": "AQ", "continuity_flag": "AR",
                "department": "AS", "job": "AT", "attendance_type": "AU",
            },
            "engine_blocks": {
                "raw_days": "D:AH, total AI («Original») — an INDEX pull of SALARY, "
                            "so a blank reads as 0 here; actual_hours uses SALARY instead",
                "basic": "AK:BO, total BP",
                "overtime": "BR:CV, total CW",
                "rest_day": "CY:EC, total ED",
                "holiday": "EF:FJ, total FK",
                "roster": "FM:GQ, total GR — the roster the engine actually used "
                          "(«PH» text, a number, or a rest-day 0)",
            },
            "label_warning": LABEL_WARNING,
            "header_notes": header_notes,
            "bucket_meaning": ("overtime = Over_1 (daily excess over roster), rest_day = "
                               "Over_2 (work on a zero/blank roster day), holiday = Over-ph "
                               "(work on a «PH» roster day) — the one invariant across every "
                               "payroll file (verification-analysis §13)."),
        },
        "patterns": {code: patterns[code] for code in sorted(patterns)},
        "rows": rows,
    }


# ═══════════════════════ the documented controls (stop, don't normalize) ═══
def controls(key: str, grid: dict) -> None:
    """The verification-report totals, asserted against the extracted cells.

    Sources: analysis/verification-analysis.md (§2, §7, §8, §9) and
    analysis/excel-05-analysis.md / excel-07-analysis.md, as named per check.
    These numbers gate the phase-4 cases D1–D7; a mismatch here means the docs
    and the workbook disagree and the extraction stops for a human, per
    P4-T01's no-normalization rule.
    """
    rows = grid["rows"]
    by_name = {r["person"]: r for r in rows}

    def need(name: str) -> dict:
        if name not in by_name:
            fail(f"{key}: documented person «{name}» not found")
            return rows[0]
        return by_name[name]

    if key == "07-jpmc-shadeeh":
        # verification-analysis §2 / excel-07 §2.4: the deleted AN links.
        dropped = [r for r in rows
                   if r["attendance_type"] == "شهري"
                   and r["salary_row"]["cell_kinds"]["overtime"] == "blank"]
        check("jpmc deleted-AN monthly rows", sorted(r["row"] for r in dropped),
              [29, 34, 35, 36, 37, 47, 54])
        check_close("jpmc unpaid OT hours (the 385.5)",
                    sum(r["expected_totals"]["overtime"] for r in dropped), 385.5)
        check_close("jpmc total actual", sum(r["expected_totals"]["actual"] for r in rows), 7885.5)
        qusi = need("قصي جمال محمد الشوامره")   # excel-07 §2.4: hand-reclassified
        check("qusi hand-typed OT cell", qusi["salary_row"]["overtime"], 27)
        check("qusi hand-typed rest cell", qusi["salary_row"]["rest_day"], 0)
        check("qusi engine OT", qusi["expected_totals"]["overtime"], 6)
        check("qusi engine rest", qusi["expected_totals"]["rest_day"], 27)
        check("jpmc continuity-false rows",
              sorted(r["row"] for r in rows if r["salary_row"]["continuity_flag"] is False),
              [29, 34, 35, 36, 37, 47, 48, 54])
        g = need("احمد غنيمه السيد احمد")       # D4: the personal (20/11) deal
        check("ahmad ghneimeh pattern", g["pattern"], "K")
        check("ahmad ghneimeh type", g["attendance_type"], "يوميات")

    elif key == "05-cementra-other":
        # verification-analysis §7: KK-May = 31d/248h; النجار 496 h (D2).
        check("cementra-other all KK يوميات",
              {(r["pattern"], r["attendance_type"]) for r in rows}, {("KK", "يوميات")})
        najjar = need("محمد احمد محمد النجار")
        check("najjar total", najjar["expected_totals"]["actual"], 496)
        check("najjar basic", najjar["expected_totals"]["basic"], 248)
        check("najjar overtime", najjar["expected_totals"]["overtime"], 248)
        check("najjar 16 h every day",
              {d["actual_hours"] for d in najjar["days"]}, {16})
        atweel = [r for r in rows if r["person"].startswith("عتويل علي سالم")]
        check("atweel rows", [r["person"] for r in atweel],
              ["عتويل علي سالم", "عتويل علي سالم 1"])
        check("atweel contract totals",
              [r["expected_totals"]["actual"] for r in atweel], [248, 248])
        check("atweel zero OT per contract",
              [r["expected_totals"]["overtime"] for r in atweel], [0, 0])
        check_close("cementra-other total actual",
                    sum(r["expected_totals"]["actual"] for r in rows), 2314)
        check_close("cementra-other total OT (paid flat)",
                    sum(r["expected_totals"]["overtime"] for r in rows), 402)

    elif key == "07-phosphate":
        # verification-analysis §3: totals; the two person-scope rest deals (D5).
        check_close("phosphate total actual", sum(r["expected_totals"]["actual"] for r in rows), 7977.5)
        check_close("phosphate total basic", sum(r["expected_totals"]["basic"] for r in rows), 7261)
        check_close("phosphate total OT", sum(r["expected_totals"]["overtime"] for r in rows), 423)
        check_close("phosphate total rest", sum(r["expected_totals"]["rest_day"] for r in rows), 293.5)
        taha = need("طه حسن المصرى حسين")
        check("taha pattern", taha["pattern"], "T")
        check("taha rest hours", taha["expected_totals"]["rest_day"], 48)
        abdul = need("عبد العظيم محمد عبد العظيم علي")
        check("abdul all-blank days", {d["actual_hours"] for d in abdul["days"]}, {None})
        check("abdul zero totals", abdul["expected_totals"]["actual"], 0)
        majdi = need("مجدي محمد محمد السيد صبح")
        check("majdi all-ZERO days (excel-07 §3.4 zero-vs-blank)",
              {d["actual_hours"] for d in majdi["days"]}, {0})
        najeh = need("ناجح سليم عبدالله المعايطة")
        check("najeh personal pattern", najeh["pattern"], "KK")

    elif key == "05-gas":
        # verification-analysis §9: the denominator-split file (D6 parameters).
        check_close("gas total actual", sum(r["expected_totals"]["actual"] for r in rows), 1586.35)
        check_close("gas total basic", sum(r["expected_totals"]["basic"] for r in rows), 1229.13)
        check_close("gas total OT", sum(r["expected_totals"]["overtime"] for r in rows), 50.12)
        check_close("gas total PH", sum(r["expected_totals"]["holiday"] for r in rows), 223.65)
        check_close("gas total rest", sum(r["expected_totals"]["rest_day"] for r in rows), 83.45)
        for code, want in [("M", 200), ("K", 248), ("GAS1", 156), ("GAS2", 144)]:
            check(f"gas {code} required", grid["patterns"][code]["required_hours"], want)
        for code in ("GAS1", "GAS2"):
            ph_days = [d + 1 for d, v in enumerate(grid["patterns"][code]["template_days"])
                       if v == "PH"]
            check(f"gas {code} PH days", ph_days, [25, 26, 27, 28, 29, 30])

    elif key == "05-cementra-main":
        # verification-analysis §8: 2,586 يوميات OT hours paid with no multiplier.
        daily = [r for r in rows if r["attendance_type"] == "يوميات"]
        check("cementra-main يوميات rows", len(daily), 22)
        check_close("cementra-main يوميات OT", sum(r["expected_totals"]["overtime"] for r in daily), 2586)
        main_rows = [r for r in rows if r["row"] <= 87]   # the SUBTOTAL range 28:87
        check("cementra-main main rows", len(main_rows), 60)
        check_close("cementra-main actual (28:87)",
                    sum(r["expected_totals"]["actual"] for r in main_rows), 13350)
        check_close("cementra-main basic (28:87)",
                    sum(r["expected_totals"]["basic"] for r in main_rows), 8439)
        check_close("cementra-main OT (28:87)",
                    sum(r["expected_totals"]["overtime"] for r in main_rows), 4335)
        check_close("cementra-main PH (28:87)",
                    sum(r["expected_totals"]["holiday"] for r in main_rows), 472)
        check_close("cementra-main rest (28:87)",
                    sum(r["expected_totals"]["rest_day"] for r in main_rows), 104)
        # excel-05 §3.3: the live row outside every total, and its ghost engine row.
        ghost = rows[-1]
        check("cementra-main row 88 serial", ghost["serial"], 61)
        check("cementra-main row 88 has no pattern", ghost["pattern"], None)
        check("cementra-main row 88 blank days",
              {d["actual_hours"] for d in ghost["days"]}, {None})
        check("cementra-main row 88 salary total", ghost["salary_row"]["total_actual"], 0)
        check("cementra-main row 88 continuity flag", ghost["salary_row"]["continuity_flag"], False)
        m = grid["patterns"]["M"]
        check("cementra M PH days", [d + 1 for d, v in enumerate(m["template_days"]) if v == "PH"],
              [25, 26, 27, 28, 29, 30])
        check("cementra M required", m["required_hours"], 168)
        check("cementra K required", grid["patterns"]["K"]["required_hours"], 248)


UNITS = {
    "07-jpmc-shadeeh": {"file": "JPMC & Shadeeh Salary_7_2026.xlsx",
                        "period": "2026-07", "rows": 27},
    "05-cementra-other": {"file": "Cementra Other Salary_5_2026.xlsx",
                          "period": "2026-05", "rows": 12},
    "07-phosphate": {"file": "Phosphate_Salary_7_2026.xlsx",
                     "period": "2026-07", "rows": 40},
    "05-gas": {"file": "GAS_Salary_5_2026.xlsx",
               "period": "2026-05", "rows": 17},
    "05-cementra-main": {"file": "Cementra Salary_5_2026.xlsx",
                         "period": "2026-05", "rows": 61},
}


def write(path: pathlib.Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
        f.write("\n")
    try:
        shown = path.relative_to(ROOT)
    except ValueError:
        shown = path
    print(f"  wrote {shown}  ({path.stat().st_size:,} bytes)")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=pathlib.Path, default=OUT,
                    help="fixture output root (default: api/test/fixtures/corpus)")
    args = ap.parse_args(argv)

    print("phase-4 group-D corpus grids")
    print("=" * 70)

    # TWO PHASES, ATOMIC. Every payload is extracted and validated IN MEMORY
    # before anything is written: a source/header/control contradiction must
    # stop the run WITHOUT having overwritten one trusted committed fixture
    # (the stop-without-normalizing contract). `write()` is unreachable while
    # `problems` is non-empty.
    payloads: dict[str, dict] = {}
    for key in UNITS:                       # dict order is insertion order — fixed
        grid = extract_unit(key, UNITS[key])
        controls(key, grid)
        payloads[key] = grid

    if problems:
        print("=" * 70)
        print(f"✗ {len(problems)} contradiction(s) with the documented corpus — STOP; "
              "no output file was created or modified:")
        for p in problems:
            print("   " + p)
        return 1

    for key in UNITS:
        write(args.out / key / "grid.json", payloads[key])
    print("=" * 70)
    print("✓ every documented control reproduced from the workbooks")
    return 0


if __name__ == "__main__":
    sys.exit(main())
