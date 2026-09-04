#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Extract the phase-3 corpus fixtures from the customer workbooks.

The workbooks in `docs/files-sent-from-them/` are customer files and are NEVER
committed (CONVENTIONS.md §7). This script and the JSON it produces are. CI has
no openpyxl and no xlrd: **the JSON is the test input, the workbook never is.**

    python3 -m venv .venv && .venv/bin/pip install openpyxl xlrd
    .venv/bin/python api/test/fixtures/corpus/extract.py

Produces, beside this file:

  transaction-july.json       every punch row of `Transaction_July_2026.xlsx`
                              with its section-header employee, department and
                              device serial — plus the pathology counts spec §6
                              names, three of them CORRECTED here against the
                              audited fingerprint unit (798/762, 48, 13, 148,
                              263, 9 — see TX_EXPECTED). Case group C and
                              `gates/p3/pairing-rate` read this.
  phosphate-july-cells.json   the `الدوام` grid of `Phosphate_Salary_7_2026.xlsx`
                              (40 rows × 31 days) and the fingerprint→row mapping
                              `verification-scripts/07/transaction-fingerprint/`
                              derived from names. The pairing-rate gate measures
                              against the ATTENDANCE-DAY cells, never the hours:
                              the fingerprint proves presence, not duration.
  tadamon-site-vs-salary.json the same grid for `Tadamon_Salary 7 2026.xlsx`
                              (36 rows), its `SITE` day templates, and the three
                              «يوجد بصمه» employees — C8's mixed-source case, and
                              the evidence that the other 33 rows are a TEMPLATE,
                              not a record.

`filo-aug.json` is NOT produced here. It is the output of the FILO verification
unit, which owns the night re-pairing rule and its report:

    .venv/bin/python verification-scripts/08-filo/filo_20260815.py \
        --json api/test/fixtures/corpus/filo-aug.json

Every number this script writes under `expected` is READ OUT OF THE WORKBOOK
here and asserted against the value documented in `analysis/excel-07-analysis.md`
and `docs/phases/phase-3-attendance/gate.md` §2. A mismatch is an error, not a
new golden number: the implementation never gets to move one of these.
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import hashlib
import json
import pathlib
import re
import sys

try:
    import openpyxl
except ImportError:  # pragma: no cover - operator error
    sys.exit("needs openpyxl:  python3 -m venv .venv && .venv/bin/pip install openpyxl")

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[3]
SENT = ROOT / "docs" / "files-sent-from-them"

# ───────────────────────────────────────── BioTime export (analysis §7.1)
TX_SHEET = "20260804"
TX_COLS = ["Date", "Time", "Punch State", "Mask", "Temperature", "Work Code",
           "Work Code Alias", "Serial Number", "Device Name", "Data Sources"]
EMP_RE = re.compile(
    r"^(?:Employee:\s*)+(?P<name>.*?)\s*Position:\s*\[?(?P<position>[^\]]*)\]?\s*"
    r"Department:\s*(?P<dept>.*?)\[(?P<dept_id>\d+)\]\s*$")
ID_RE = re.compile(r"\[(\d+)\]\s*$")

# The pathology counts, CORRECTED against the audited verification unit.
#
# `analysis/excel-07-analysis.md` §7.2 — and, from it, `gate.md` §2's C1/C3 rows
# and this phase's README — carry 49 / 172 / 260. Those three come from
# `analysis/scripts/biotime_analysis.py`, whose section-header regex requires
# `Position: [`, and ONE header in the file writes `Position: Position[1]`:
#
#   row 140: Employee: Taha Hassan Al Massriy طه حسن المصري,,Male [13]
#            Position: Position[1] Department: قسم الميكانيك[1]
#
# On that row the match fails, `cur` keeps the PREVIOUS employee, and [13]'s 43
# punches are appended to [12]'s stream. Two people's shifts interleaved produce
# extra same-state adjacencies and extra broken pairs — which is the whole of the
# 49-vs-48 and 172-vs-148 gaps, and it moves the midnight count as well.
#
# 148 is not merely "the other script's number": it is 12 orphan-in + 56
# orphan-out + 80 stray-in, the decomposition `verification-scripts/07/
# transaction-fingerprint/` pins as EXPECTED_PAIRING and its report states as
# «9.5% من بصمات الشهر خارج أي مناوبة سليمة». Reading this workbook with a
# regex that matches all 37 headers reproduces that unit's four numbers exactly,
# and its 706 shifts and 32 over-16-hour spans besides. Recorded as PD-105.
#
# `rows` is the sheet's PHYSICAL height and `punches` is what parses; the gap
# between them is 148, and so — infuriatingly — is `unpaired_naive`. They are
# unrelated numbers and an author who lands on the wrong one finds it corroborated
# by the other. `header_rows` and `blank_rows` were computed here from the first
# commit and thrown away; emitting them gives 1,708 a written derivation and the
# closing identity below refuses to let the two 148s be confused again (PD-130):
#
#   1708 = 1 title + 1 «From … To …» window line + 37 section headers
#        + 37 column headers + 72 blanks + 1560 punches
TX_EXPECTED = {
    "rows": 1708, "header_rows": 37, "blank_rows": 72,
    "blocks": 37, "punches": 1560,
    "check_in": 798, "check_out": 762,
    "window_start": "2026-07-01", "window_end": "2026-08-01",
    # the cleaning-parameter pathologies, at the PRD's default parameters
    "duplicates_within_3min": 48,     # C1 · same-state ≤ 3 min   (was 49)
    "noise_pairs_within_5min": 13,    # C1/C2 · in→out ≤ 5 min
    "unpaired_naive": 148,            # C1 · naive residue        (was 172)
    "midnight_crossings": 263,        # C3 · naive pairing        (was 260)
    "month_crossings": 9,             # C3 · July → August
}
# The same file under the pairing rule this phase actually ships (spec §2.6:
# the OLDEST pending check-in that yields a span ≤ 20 h, not simply the last).
# Both are recorded because the midnight count is a function of the RULE, and a
# test that asserts one number without naming its rule is asserting nothing.
TX_EXPECTED_OLDEST_PLAUSIBLE = {
    "shifts": 706, "orphan_in": 12, "orphan_out": 56, "stray_in": 80,
    "midnight_crossings": 265, "month_crossings": 9, "spans_over_16h": 32,
}
TX_DEVICES = {"BRMC220860113": "Karaj", "BRMC225360022": "Restaurant"}

# ─────────────────────────────────── the `الدوام` grid, both salary workbooks
DOWAM_SHEET = "الدوام"
DOWAM_DAYS = 31
DOWAM_FIRST_DAY_COL = 4          # D
DOWAM_ORIGINAL_COL = 35          # AI

# The fingerprint→salary-row mapping, DERIVED FROM NAMES by
# `verification-scripts/07/transaction-fingerprint/Transaction_July_2026.py`
# and pinned there. Copied — not re-derived — because that unit is the thing
# that proved it, and a second derivation here would be a second opinion, not
# a check.
FINGERPRINT_ROWS = {
    8: ("tadamon", 26), 9: ("phosphate", 17), 10: ("phosphate", 37),
    11: ("phosphate", 5), 12: ("phosphate", 35), 13: ("phosphate", 12),
    14: ("phosphate", 26), 16: ("phosphate", 14), 17: ("phosphate", 3),
    19: ("phosphate", 25), 24: ("phosphate", 21), 25: ("phosphate", 7),
    26: ("phosphate", 34), 28: ("phosphate", 9), 29: ("phosphate", 28),
    31: ("phosphate", 33), 32: ("phosphate", 4), 34: ("phosphate", 23),
    35: ("phosphate", 38), 36: ("phosphate", 31), 37: ("phosphate", 20),
    39: ("phosphate", 32), 43: ("phosphate", 2), 44: ("phosphate", 19),
    45: ("phosphate", 11), 46: ("phosphate", 24), 48: ("phosphate", 15),
    49: ("phosphate", 6), 50: ("phosphate", 30), 54: ("phosphate", 36),
    55: ("phosphate", 18), 57: ("phosphate", 39), 58: ("phosphate", 1),
    61: ("phosphate", 29), 64: ("phosphate", 10), 65: ("tadamon", 10),
    68: ("tadamon", 12),
}

# The four presence differences on Phosphate. `presence_differences()` COMPUTES
# them from the two arrays this script writes and checks them against this list;
# the list itself is never written. `pairing-rate.spec.ts` asserts the rate they
# produce — 4 in 1,054 cells (34 ids × 31 days), 99.62 %.
#
# THE PREVIOUS VALUE WAS WRONG IN TWO PLACES AND THE TWO ERRORS CANCELLED. It was
# a verbatim copy of `EXPECTED_PRESENCE`'s phosphate half from
# `verification-scripts/07/transaction-fingerprint/Transaction_July_2026.py` and
# had never been run against the arrays it sits next to:
#
#   (19, 15, "D") is FALSE. The sheet says 12 hours and the device HAS day 15 —
#                 a lone 18:11 check-out (row 338) with no check-in before it.
#   (25, 26, "B") was MISSING. The sheet says 0 and the device HAS day 26 — the
#                 second of two check-outs at 07:35 and 07:36 (rows 415, 416).
#
# Both are the same divergence, in opposite directions. `presence_by_biotime_day`
# below credits an ORPHAN CHECK-OUT to its own day — a punch is presence — while
# the verification unit builds `present` from shift entry days, orphan-ins and
# stray-ins and drops orphan-outs entirely. Neither definition is a defect; they
# answer different questions. This fixture ships the arrays, so the fixture's own
# arrays are what its `presence_differences` has to describe (PD-129).
#
# The count stayed 4 through both errors, which is exactly how this survived
# `fixtures.spec.ts`'s `toHaveLength(4)`. That assertion is now a `toEqual`.
#
# The unit's other 35 entries (ids 8, 65 and 68, the Tadamon half) were filtered
# out at the write site and never reached any JSON. They are not reproduced here:
# they belong to a grid that is a template rather than a record — see the tadamon
# note at the bottom of this file — and `verification-scripts/07` remains their
# home and the thing that audits them.
PHOSPHATE_PRESENCE_DIFFS = [
    # (biotime_id, day, kind)  kind: "D" = the sheet says worked, no punch
    #                                "B" = a punch exists, the sheet says zero
    (24, 30, "B"), (25, 26, "B"), (32, 27, "D"), (35, 26, "D"),
]
PHOSPHATE_UNCOVERED_ROWS = [8, 13, 16, 22, 27, 40]   # no fingerprint at all
TADAMON_COVERED_ROWS = [10, 12, 26]                  # the three «يوجد بصمه»

MAX_PAIR_SPAN_HOURS = 20     # spec §2.5's pairing window, and §2.6's cap

problems: list[str] = []


def fail(msg: str) -> None:
    problems.append(msg)


def sha256(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def check(label: str, got, want) -> None:
    if got != want:
        fail(f"{label}: got {got!r}, the corpus documents {want!r}")


# ══════════════════════════════════════════════ transaction-july.json
def read_transaction(path: pathlib.Path) -> dict:
    """Every punch row, with the employee its section header names.

    The export has no employee column: an employee is a SECTION HEADER in
    column A and every row below it until the next header belongs to that
    person. A parser that binds by column position alone reads 1,560 punches
    belonging to nobody — which is exactly the shape L1 exists to refuse.
    """
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    if wb.sheetnames != [TX_SHEET]:
        fail(f"transaction sheets {wb.sheetnames}, expected ['{TX_SHEET}']")
    ws = wb[TX_SHEET]

    employees: dict[str, dict] = {}
    punches: list[dict] = []
    window: dict[str, str] = {}
    header_rows = 0
    blank_rows = 0
    current: str | None = None

    for r, row in enumerate(ws.iter_rows(values_only=True), start=1):
        cells = list(row) + [None] * (len(TX_COLS) - len(row))
        a = cells[0]
        if r == 1:
            check("transaction title row", str(a).strip(), "Transaction")
            continue
        if isinstance(a, str) and a.startswith("From "):
            m = re.match(r"From\s+(\d{4}-\d{2}-\d{2}) 00:00:00\s+To\s+"
                         r"(\d{4}-\d{2}-\d{2}) 23:59:59", a.strip())
            if not m:
                fail(f"row {r}: window line not in the documented shape: {a!r}")
            else:
                window = {"start": m.group(1), "end": m.group(2)}
            continue
        if isinstance(a, str) and a.startswith("Employee:"):
            m = EMP_RE.match(a.strip())
            idm = ID_RE.search(m.group("name")) if m else None
            if not m or not idm:
                fail(f"row {r}: employee header not in the documented shape: {a!r}")
                continue
            biotime_id = idm.group(1)
            current = biotime_id
            employees[biotime_id] = {
                "biotime_id": biotime_id,
                "name": ID_RE.sub("", m.group("name")).strip().rstrip(",").strip(),
                "position": m.group("position").strip(),
                "department": m.group("dept").strip(),
                "department_id": m.group("dept_id"),
                "header_row": r,
            }
            continue
        if a is None and all(c is None for c in cells):
            blank_rows += 1
            continue
        if isinstance(a, str) and a.strip() == "Date":
            header_rows += 1
            got = [str(c).strip() if c is not None else "" for c in cells[:len(TX_COLS)]]
            if got != TX_COLS:
                fail(f"row {r}: column header {got}")
            continue

        date = a.date().isoformat() if isinstance(a, dt.datetime) else str(a).strip()
        time = cells[1]
        if isinstance(time, dt.time):
            time = f"{time.hour:02d}:{time.minute:02d}"
        elif isinstance(time, dt.datetime):
            time = f"{time.hour:02d}:{time.minute:02d}"
        else:
            time = str(time).strip()
        if current is None:
            fail(f"row {r}: a punch before any employee header")
        punches.append({
            "row": r,
            "biotime_id": current,
            "date": date,
            "time": time,
            "punch_state": str(cells[2]).strip(),
            "mask": None if cells[3] is None else str(cells[3]).strip(),
            "temperature": None if cells[4] is None else str(cells[4]).strip(),
            "work_code": None if cells[5] is None else str(cells[5]).strip(),
            "work_code_alias": None if cells[6] is None else str(cells[6]).strip(),
            "serial": str(cells[7]).strip(),
            "device": str(cells[8]).strip(),
            "data_source": None if cells[9] is None else str(cells[9]).strip(),
        })
    max_row = ws.max_row
    wb.close()

    check("transaction rows", max_row, TX_EXPECTED["rows"])
    check("employee blocks", len(employees), TX_EXPECTED["blocks"])
    check("punch rows", len(punches), TX_EXPECTED["punches"])
    check("column-header rows", header_rows, TX_EXPECTED["header_rows"])
    check("blank spacer rows", blank_rows, TX_EXPECTED["blank_rows"])
    # Every physical row is one of six things, and nothing is left over. This is
    # the identity that makes `rows` a derivation instead of an assertion — and
    # the only thing standing between a reader and the OTHER 148 (PD-130).
    check("physical rows accounted for",
          2 + len(employees) + header_rows + blank_rows + len(punches), max_row)
    check("window start", window.get("start"), TX_EXPECTED["window_start"])
    check("window end", window.get("end"), TX_EXPECTED["window_end"])
    states = collections.Counter(p["punch_state"] for p in punches)
    check("Check In count", states["Check In"], TX_EXPECTED["check_in"])
    check("Check Out count", states["Check Out"], TX_EXPECTED["check_out"])
    devices = {p["serial"]: p["device"] for p in punches}
    check("devices", devices, TX_DEVICES)
    for p in punches:
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", p["date"]):
            fail(f"row {p['row']}: date {p['date']!r}")
        if not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", p["time"]):
            fail(f"row {p['row']}: time {p['time']!r}")
    return {
        "employees": employees, "punches": punches, "window": window,
        "devices": devices, "header_rows": header_rows, "blank_rows": blank_rows,
        "max_row": max_row,
    }


def scan_pathologies(punches: list[dict]) -> dict:
    """The six counts §2.5's table documents, computed from the raw punches.

    This is the ARITHMETIC the TypeScript cleaning engine must reproduce, run
    here on the workbook so the fixture carries the answer rather than the
    implementation asserting its own. The naive state machine is deliberate:
    172 unpaired is what pairing WITHOUT the roster produces, and it is the
    denominator the roster-aware pairer has to beat.
    """
    by_emp: dict[str, list[dict]] = collections.defaultdict(list)
    for p in punches:
        p["_at"] = dt.datetime.fromisoformat(f"{p['date']}T{p['time']}:00")
        by_emp[p["biotime_id"]].append(p)

    dup = noise = unpaired = midnight = month_cross = 0
    for eid, ps in by_emp.items():
        ps.sort(key=lambda x: x["_at"])
        prev = None
        pending = None
        for p in ps:
            if prev is not None:
                gap = (p["_at"] - prev["_at"]).total_seconds()
                if gap <= 3 * 60 and p["punch_state"] == prev["punch_state"]:
                    dup += 1
                if (prev["punch_state"] == "Check In"
                        and p["punch_state"] == "Check Out" and 0 <= gap <= 5 * 60):
                    noise += 1
            if p["punch_state"] == "Check In":
                if pending is not None:
                    unpaired += 1
                pending = p
            else:
                if pending is None:
                    unpaired += 1
                else:
                    if pending["_at"].date() != p["_at"].date():
                        midnight += 1
                        if p["_at"].month != pending["_at"].month:
                            month_cross += 1
                    pending = None
            prev = p
        if pending is not None:
            unpaired += 1

    got = {"duplicates_within_3min": dup, "noise_pairs_within_5min": noise,
           "unpaired_naive": unpaired, "midnight_crossings": midnight,
           "month_crossings": month_cross}
    for k, v in got.items():
        check(k, v, TX_EXPECTED[k])
    for p in punches:
        p.pop("_at", None)
    return got


def scan_oldest_plausible(punches: list[dict]) -> dict:
    """The same file under spec §2.6's rule, and the reason it is a second scan.

    §2.6 closes a check-out against the OLDEST pending check-in that yields a
    span within the pairing window, not simply the last one. The two rules
    disagree on this corpus — 263 midnight crossings against 265, and a
    different split of the same 148 stray events — because a forgotten check-out
    leaves an in-punch pending across a day boundary, and which in-punch the
    next check-out consumes decides which DAY the shift lands on. That is BR-5
    money, so both numbers are recorded and every test names its rule.

    These seven values are exactly what `verification-scripts/07/
    transaction-fingerprint/` pins (EXPECTED_PAIRING, EXPECTED_LONG_SHIFTS),
    reproduced here from an independent parse of the same workbook.
    """
    by_emp: dict[str, list[dict]] = collections.defaultdict(list)
    for p in punches:
        by_emp[p["biotime_id"]].append(
            {**p, "_at": dt.datetime.fromisoformat(f"{p['date']}T{p['time']}:00")})

    shifts = orphan_out = stray_in = orphan_in = 0
    midnight = month_cross = over_16h = 0
    for eid, ps in by_emp.items():
        ps.sort(key=lambda x: x["_at"])
        pending: list[dict] = []
        for p in ps:
            if p["punch_state"] == "Check In":
                pending.append(p)
                continue
            if not pending:
                orphan_out += 1
                continue
            ok = [q for q in pending
                  if 0 < (p["_at"] - q["_at"]).total_seconds() / 3600 <= MAX_PAIR_SPAN_HOURS]
            start = ok[0] if ok else pending[-1]
            shifts += 1
            span = (p["_at"] - start["_at"]).total_seconds() / 3600
            if span > 16:
                over_16h += 1
            if start["_at"].date() != p["_at"].date():
                midnight += 1
                if start["_at"].month != p["_at"].month:
                    month_cross += 1
            stray_in += sum(1 for q in pending if q is not start)
            pending = []
        orphan_in += len(pending)

    got = {"shifts": shifts, "orphan_in": orphan_in, "orphan_out": orphan_out,
           "stray_in": stray_in, "midnight_crossings": midnight,
           "month_crossings": month_cross, "spans_over_16h": over_16h}
    for k, v in got.items():
        check(f"oldest-plausible {k}", v, TX_EXPECTED_OLDEST_PLAUSIBLE[k])
    if got["orphan_in"] + got["orphan_out"] + got["stray_in"] != TX_EXPECTED["unpaired_naive"]:
        fail("the two pairing rules disagree on the TOTAL number of events left "
             "outside a shift; they must not")
    return got


def presence_by_biotime_day(punches: list[dict]) -> dict[str, set[int]]:
    """Which July days each fingerprint id has ANY punch on, by ENTRY day.

    Presence, not hours — criterion 6 of `verification-scripts/07/README.md`:
    the fingerprint settles attendance days and nothing else, and a comparison
    on hours would be comparing a quantity the evidence does not carry. A punch
    is credited to the entry day of its shift, so a 06:00 check-out on the 5th
    that closes a 17:44 check-in on the 4th is the FOURTH's presence.
    """
    days: dict[str, set[int]] = collections.defaultdict(set)
    by_emp: dict[str, list[dict]] = collections.defaultdict(list)
    for p in punches:
        by_emp[p["biotime_id"]].append(
            {**p, "_at": dt.datetime.fromisoformat(f"{p['date']}T{p['time']}:00")})
    for eid, ps in by_emp.items():
        ps.sort(key=lambda x: x["_at"])
        pending: list[dt.datetime] = []
        for p in ps:
            at = p["_at"]
            if p["punch_state"] == "Check In":
                pending.append(at)
                if at.month == 7:
                    days[eid].add(at.day)
                continue
            if not pending:
                if at.month == 7:
                    days[eid].add(at.day)
                continue
            ok = [q for q in pending
                  if 0 < (at - q).total_seconds() / 3600 <= MAX_PAIR_SPAN_HOURS]
            start = ok[0] if ok else pending[-1]
            if start.month == 7:
                days[eid].add(start.day)
            pending = []
    return {k: sorted(v) for k, v in days.items()}


# ══════════════════════════════════════════ the `الدوام` grid of a workbook
def read_dowam(path: pathlib.Path) -> list[dict]:
    """Employee rows only.

    Both workbooks run the sheet to row 61 and pad with TEMPLATE rows that are
    numbered in column A and carry a numeric ZERO — not a blank — in the name
    column. That padding is what makes the workbooks' own integrity check
    `SUM(channel counters) = COUNT(A…)` false in every month. A row counts as
    an employee only when its name is non-numeric text.
    """
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb[DOWAM_SHEET]
    header = [ws.cell(row=1, column=c).value for c in range(1, DOWAM_ORIGINAL_COL + 1)]
    if header[:3] != ["الرقم", "الاسم", "WORK"]:
        fail(f"{path.name}: الدوام header {header[:3]}")
    if header[DOWAM_FIRST_DAY_COL - 1:DOWAM_FIRST_DAY_COL + DOWAM_DAYS - 1] != list(range(1, 32)):
        fail(f"{path.name}: الدوام day columns are not 1..31")
    rows = []
    for r in range(2, ws.max_row + 1):
        name = ws.cell(row=r, column=2).value
        if not isinstance(name, str) or not name.strip():
            continue
        idx = ws.cell(row=r, column=1).value
        rows.append({
            "index": int(idx),
            "row": r,
            "name": name.strip(),
            "work_code": ws.cell(row=r, column=3).value,
            "days": [ws.cell(row=r, column=DOWAM_FIRST_DAY_COL + d).value
                     for d in range(DOWAM_DAYS)],
            "original": ws.cell(row=r, column=DOWAM_ORIGINAL_COL).value,
        })
    wb.close()
    return rows


def worked_days(row: dict) -> list[int]:
    """The days the sheet claims were worked: a non-zero numeric cell.

    A blank and a `0` are the SAME claim here — «no hours» — which is the
    convention this system refuses to inherit (INV-7: no row = no record, and a
    recorded zero is a row). The fixture keeps both the raw cell and this
    derived set so `c8` can assert the distinction the workbook cannot make.
    """
    out = []
    for i, v in enumerate(row["days"], start=1):
        if isinstance(v, (int, float)) and v:
            out.append(i)
    return out


def presence_differences(presence: dict[str, list[int]], rows: list[dict],
                         id_to_row: dict[str, int]) -> list[dict]:
    """The `الدوام` grid against the fingerprint, cell by cell — COMPUTED.

    The two inputs are the two arrays this script writes into the fixtures a few
    lines below: `presence_by_biotime_day` and the grid's own `days`. Nothing is
    copied from anywhere, so the number a spec reads and the derivation that
    produced it cannot come apart — which is what happened to the constant this
    replaced (PD-129, and the long note on PHOSPHATE_PRESENCE_DIFFS).

    The join is through `row["index"]` — the workbook's OWN row number, which is
    what `biotime_id_to_row` holds — and never through array position. The rows
    are not stored in index order and the two orders differ.

    «Worked» is `worked_days()`, this file's single definition of «a non-zero
    numeric cell». A blank and a `0` make the same claim in these workbooks and
    the fixture keeps both, but for the presence comparison they are one thing.
    """
    by_index = {r["index"]: r for r in rows}
    out: list[dict] = []
    for bid in sorted(id_to_row, key=int):
        row = by_index.get(id_to_row[bid])
        if row is None:
            fail(f"presence: id {bid} maps to row {id_to_row[bid]}, not an employee row")
            continue
        device = set(presence.get(bid, []))
        sheet = set(worked_days(row))
        for day in sorted(sheet - device):
            out.append({"biotime_id": int(bid), "day": day, "kind": "D"})
        for day in sorted(device - sheet):
            out.append({"biotime_id": int(bid), "day": day, "kind": "B"})
    out.sort(key=lambda d: (d["biotime_id"], d["day"]))
    check("phosphate presence differences",
          [(d["biotime_id"], d["day"], d["kind"]) for d in out],
          PHOSPHATE_PRESENCE_DIFFS)
    # The denominator `pairing-rate.spec.ts` divides by, derived rather than
    # asserted: every mapped id contributes every day of the month.
    check("phosphate presence cells", len(id_to_row) * DOWAM_DAYS, 1054)
    return out


# ══════════════════════════════════════════════════════════════ writers
def write(path: pathlib.Path, payload: dict) -> None:
    with path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1, sort_keys=False)
        f.write("\n")
    print(f"  wrote {path.relative_to(ROOT)}  ({path.stat().st_size:,} bytes)")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sent", type=pathlib.Path, default=SENT)
    args = ap.parse_args()
    sent: pathlib.Path = args.sent

    tx_path = sent / "Transaction_July_2026.xlsx"
    ph_path = sent / "Phosphate_Salary_7_2026.xlsx"
    td_path = sent / "Tadamon_Salary 7 2026.xlsx"
    for p in (tx_path, ph_path, td_path):
        if not p.exists():
            sys.exit(f"missing customer workbook: {p}")

    print("phase-3 corpus fixtures")
    print("=" * 70)

    # ── transaction-july.json
    tx = read_transaction(tx_path)
    counts = scan_pathologies(tx["punches"])
    oldest = scan_oldest_plausible(tx["punches"])
    presence = presence_by_biotime_day(tx["punches"])
    write(HERE / "transaction-july.json", {
        "source": tx_path.name,
        "sha256": sha256(tx_path),
        "sheet": TX_SHEET,
        "generated_by": "api/test/fixtures/corpus/extract.py",
        "window": tx["window"],
        "devices": tx["devices"],
        "employees": [tx["employees"][k] for k in
                      sorted(tx["employees"], key=lambda k: int(k))],
        "punches": tx["punches"],
        "expected": {**{k: TX_EXPECTED[k] for k in
                        ("rows", "header_rows", "blank_rows", "blocks",
                         "punches", "check_in", "check_out")},
                     **counts,
                     "oldest_plausible": oldest},
        "presence_by_biotime_day": presence,
    })

    # ── phosphate-july-cells.json
    ph_rows = read_dowam(ph_path)
    ph_map = {str(b): row for b, (sheet, row) in FINGERPRINT_ROWS.items()
              if sheet == "phosphate"}
    check("phosphate الدوام employee rows", len(ph_rows), 40)
    check("phosphate rows carrying a fingerprint", len(ph_map), 34)
    known = {r["index"] for r in ph_rows}
    for b, idx in ph_map.items():
        if idx not in known:
            fail(f"phosphate mapping points at row {idx}, which is not an employee row")
    write(HERE / "phosphate-july-cells.json", {
        "source": ph_path.name,
        "sha256": sha256(ph_path),
        "sheet": DOWAM_SHEET,
        "generated_by": "api/test/fixtures/corpus/extract.py",
        "period": "2026-07",
        "rows": [{**r, "worked_days": worked_days(r)} for r in ph_rows],
        "biotime_id_to_row": ph_map,
        "rows_without_fingerprint": PHOSPHATE_UNCOVERED_ROWS,
        "presence_differences": presence_differences(presence, ph_rows, ph_map),
        "note": (
            "Attendance DAYS only. The fingerprint settles presence, never hours: "
            "one day in this sheet is rounded to the half hour and the next to the "
            "hour, and no single rule connects the two."),
    })

    # ── tadamon-site-vs-salary.json
    td_rows = read_dowam(td_path)
    check("tadamon الدوام employee rows", len(td_rows), 36)
    # The grid's own evidence that it is a template: how many DISTINCT day
    # sequences 36 employees produce, and how many rows the commonest one holds.
    signatures = collections.Counter(tuple(r["days"]) for r in td_rows)
    td_map = {str(b): row for b, (sheet, row) in FINGERPRINT_ROWS.items()
              if sheet == "tadamon"}
    check("tadamon rows carrying a fingerprint", sorted(int(v) for v in td_map.values()),
          TADAMON_COVERED_ROWS)

    wb = openpyxl.load_workbook(td_path, data_only=True)
    site = wb["SITE"]
    site_marked = []
    for r in range(1, site.max_row + 1):
        v = site.cell(row=r, column=2).value
        if isinstance(v, str) and "بصم" in v:
            site_marked.append({"row": r, "name": v.strip()})
    # SITE holds TWO blocks under one sheet: rows 4..n are the day TEMPLATES
    # (one per «Type»), then a second header row repeats «الرقم» and the
    # employee table starts. Reading them as one list is how 3 templates become
    # 38 — and it is the same row-position-not-key binding that put 112 shifted
    # references in this workbook (README §«أعطال تتكرر»).
    second_header = next((r for r in range(3, site.max_row + 1)
                          if site.cell(row=r, column=1).value == "الرقم"), None)
    if second_header is None:
        fail("tadamon SITE: no second header row — the sheet's shape moved")
        second_header = site.max_row + 1
    site_types, site_employees = [], []
    for r in range(4, second_header):
        code = site.cell(row=r, column=5).value
        if isinstance(code, str) and code.strip():
            site_types.append({
                "row": r, "type": code.strip(),
                "days": [site.cell(row=r, column=6 + d).value for d in range(DOWAM_DAYS)],
            })
    for r in range(second_header + 1, site.max_row + 1):
        name = site.cell(row=r, column=2).value
        if not isinstance(name, str) or not name.strip():
            continue
        site_employees.append({
            "row": r,
            "index": site.cell(row=r, column=1).value,
            "name": name.strip(),
            "salary": site.cell(row=r, column=3).value,
            "job_title": site.cell(row=r, column=4).value,
            "type": site.cell(row=r, column=5).value,
            "days": [site.cell(row=r, column=6 + d).value for d in range(DOWAM_DAYS)],
        })
    wb.close()
    check("tadamon SITE day templates", [t["type"] for t in site_types], ["T", "TT", "A"])
    check("tadamon «يوجد بصمه» markers", len(site_marked), 3)

    write(HERE / "tadamon-site-vs-salary.json", {
        "source": td_path.name,
        "sha256": sha256(td_path),
        "generated_by": "api/test/fixtures/corpus/extract.py",
        "period": "2026-07",
        "rows": [{**r, "worked_days": worked_days(r)} for r in td_rows],
        "biotime_id_to_row": td_map,
        "site_day_templates": site_types,
        "site_employees": site_employees,
        "site_fingerprint_markers": site_marked,
        "distinct_day_signatures": len(signatures),
        "most_repeated_signature_rows": max(signatures.values()),
        "note": (
            "C8. Three of 36 rows have machine evidence, through PHOSPHATE's devices "
            "(FR-ATT-13: sources are per employee, not per site). The other 33 have "
            "none, and the grid they sit in is generated from the four SITE day "
            "templates — a template, not a record. A punch-backed record wins over "
            "it; a row with no punches produces NO attendance_record at all (INV-7)."),
    })

    print("=" * 70)
    if problems:
        print(f"✗ {len(problems)} corpus disagreement(s):")
        for p in problems:
            print("   " + p)
        return 1
    print("✓ every documented count reproduced from the workbooks")
    print("  filo-aug.json is produced by verification-scripts/08-filo/filo_20260815.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
