#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""`07/transaction-fingerprint` — the July-2026 machine punch export (P5-T25).

Workbook: `Transaction_July_2026.xlsx`, sheet `20260804` (the export date): 37
employee blocks, 1,560 punches, ZERO formulas. This is not a payroll sheet: it is
the external evidence source that proves (or fails to prove) attendance days
written by hand in the Phosphate and Tadamon `الدوام` grids (spec §6.5 —
"input-truth labels only"). The audit reads it with `verification-scripts/07/
transaction-fingerprint/`: 1,050/1,054 Phosphate attendance cells match the
fingerprint (99.6 %), 58/93 for Tadamon — the two units are not in the same
evidence class.

Because the file has no formula cells, rule 2's `expected` cannot come from a
cached computation. This module carries, as `expected`, the attendance-day
classification the report pins from the punches ("حاضر في اليوم = بصم دخولاً فيه،
سواء اقترن بخروج أم لا"), 37 employees × 31 days = 1,147 cells, keyed
`{person}:D{day}`. The punches themselves are `inputs`.

Extraction rules obeyed (spec §6.3):
  * RULE 1 — `inputs` are the raw export lines (`data_only=False`, no formula
    anywhere); the structural lines are classified and dropped with reasons.
  * RULE 3 — names are mapped once by hand; the two headers with no Arabic name
    are matched by Latin transliteration only, with a note.
  * RULE 4 — no money value at all; the fingerprint proves PRESENCE, never hours
    (audit §[3]: 148/1560 punches sit outside any valid shift), so no seconds
    value is fabricated for this unit.
"""

from __future__ import annotations

import datetime
import hashlib
import re
from pathlib import Path
from typing import Any

import openpyxl

from fixture_contract import UnitExtract, as_text

SCRIPT_VERSION = "P5-T25:07/transaction-fingerprint:full"

UNIT = "07/transaction-fingerprint"
UNIT_SLUG = "transaction-fingerprint"
PERIOD = "2026-07"
INPUT_TRUTH_LABEL = "machine-backed 99.6 %"

SHEET = "20260804"
COLS = [
    "Date",
    "Time",
    "Punch State",
    "Mask",
    "Temperature",
    "Work Code",
    "Work Code Alias",
    "Serial Number",
    "Device Name",
    "Data Sources",
]
NCOL = len(COLS)
MONTH, NDAYS = 7, 31
MAX_SPAN = 20.0  # the oldest pending Check In giving a plausible shift (audit rule)

COLS_EXACT = COLS
RANGE_RE = re.compile(
    r"From\s+(\d{4}-\d{2}-\d{2}) 00:00:00\s+To\s+(\d{4}-\d{2}-\d{2}) 23:59:59"
)
EMP_RE = re.compile(
    r"^(?:Employee:\s*)+(?P<head>.*?)\s*Position:\s*\[?(?P<pos>[^\]]*)\]?\s*"
    r"Department:\s*(?P<dep>.*?)\[(?P<depid>\d+)\]\s*$"
)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

# Day columns D01..D31 → the attendance-day classification (spec §6.5: no payroll).
COLUMN_MAP: dict[str, Any] = {
    f"D{day:02d}": {
        "line_type": None,
        "reason": "attendance-day classification pinned from the machine punches (evidence source, not a money line)",
    }
    for day in range(1, NDAYS + 1)
}

ACCEPTED_DIFFERENCES: list[dict[str, Any]] = [
    {
        "reason": "the fingerprint proves PRESENCE, never hours (audit §[3]): 148/1560 punches are outside a valid shift, and no rounding/truncation/an-hours-cap rule reproduces a الدوام cell; no seconds value is sourced here",
    },
    {
        "reason": "audit §[4]: 39 attendance-day differences against the Phosphate (4) and Tadamon (35) الدوام grids; this unit is their evidence source, not their payroll",
    },
    {
        "reason": "audit §[6]: the export range reaches 2026-08-01, so 40 punches close July-31 night shifts and are attributed to the start day",
    },
]


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_formula(value: Any) -> bool:
    return isinstance(value, str) and value.startswith("=")


def _normalise(name: str) -> str:
    return re.sub(r"\s+", " ", name).strip()


def _person_key(row: int, name: str) -> str:
    return f"{UNIT_SLUG}:{row}:{_normalise(name)}"


def _arabic_part(value: str) -> str:
    """The Arabic name tokens only (the header mixes Latin, Arabic and `,,Male`)."""
    return " ".join(
        token for token in re.findall(r"[\u0621-\u064a]+", str(value)) if len(token) >= 2
    )


def _latin_part(value: str) -> str:
    tokens = re.findall(r"[A-Za-z]+", str(value))
    return " ".join(tokens).strip()


def _build_shifts(punches: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Pair Check In/Check Out exactly as the audit does: at each Check Out pick the
    OLDEST pending Check In giving a plausible span (≤ MAX_SPAN); attribute the
    shift to its start day. Unpaired punches are returned, never dropped silently.
    """
    ordered = sorted(punches, key=lambda punch: punch["_dt"])
    pending: list[dict[str, Any]] = []
    shifts: list[dict[str, Any]] = []
    stray: list[dict[str, Any]] = []
    orphan_out: list[dict[str, Any]] = []
    for punch in ordered:
        if punch["punch_state"] == "Check In":
            pending.append(punch)
            continue
        if not pending:
            orphan_out.append(punch)
            continue
        plausible = [
            candidate
            for candidate in pending
            if 0 < (punch["_dt"] - candidate["_dt"]).total_seconds() / 3600.0 <= MAX_SPAN
        ]
        start = plausible[0] if plausible else pending[-1]
        shifts.append(
            {
                "in": start,
                "out": punch,
                "hours": (punch["_dt"] - start["_dt"]).total_seconds() / 3600.0,
            }
        )
        stray.extend(candidate for candidate in pending if candidate is not start)
        pending = []
    return {"shifts": shifts, "orphan_in": pending, "orphan_out": orphan_out, "stray_in": stray}


def _present_days(pairs: dict[str, list[dict[str, Any]]]) -> set[int]:
    """The report §[4] presence rule: a day is present if a Check In falls in it —
    a shift that started there, an orphan Check In, or a stray Check In."""
    days = {
        shift["in"]["_dt"].day
        for shift in pairs["shifts"]
        if shift["in"]["_dt"].month == MONTH
    }
    days |= {
        punch["_dt"].day
        for punch in pairs["orphan_in"] + pairs["stray_in"]
        if punch["_dt"].month == MONTH
    }
    return days


def _parse(formula_ws: Any, dropped: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Classify every line (audit §[1]): title, range, employee header, column
    header, punch, blank. Anything else is a dropped anomaly, never swallowed."""
    blocks: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    for row in range(1, formula_ws.max_row + 1):
        values = [formula_ws.cell(row=row, column=col).value for col in range(1, NCOL + 1)]
        first = values[0]
        if row == 1:
            if first != "Transaction":
                dropped.append({"cell": "A1", "reason": "unexpected_title", "file_value": as_text(first)})
            continue
        if row == 2:
            if not isinstance(first, str) or not RANGE_RE.match(first):
                dropped.append({"row": row, "reason": "unexpected_range_line", "file_value": as_text(first)})
            continue
        if isinstance(first, str) and first.lstrip().startswith("Employee:"):
            match = EMP_RE.match(first.strip())
            if not match:
                dropped.append({"row": row, "reason": "employee_header_unparsed", "file_value": first})
                continue
            head = match.group("head")
            idm = re.search(r"\[(\d+)\]\s*$", head)
            if not idm:
                dropped.append({"row": row, "reason": "employee_header_without_id", "file_value": first})
                continue
            name = re.sub(r"\[\d+\]\s*$", "", head).strip().rstrip(",")
            name = name.replace(",,", " ").strip()
            arabic = _arabic_part(name)
            latin = _latin_part(name)
            display = arabic or latin
            current = {
                "person_key": display,
                "employee_no": int(idm.group(1)),
                "source_row": row,
                "arabic_name": arabic or None,
                "latin_name": latin or None,
                "department": match.group("dep").strip(),
                "position": match.group("pos").strip(),
                "punches": [],
            }
            blocks.append(current)
            if any(value is not None for value in values[1:]):
                dropped.append({"row": row, "reason": "employee_header_extra_data", "file_value": as_text(values[1])})
            continue
        if values == COLS_EXACT:
            continue
        if all(value is None for value in values):
            dropped.append({"row": row, "reason": "blank_separator_row", "file_value": None})
            continue
        if isinstance(first, str) and DATE_RE.match(first):
            if current is None:
                dropped.append({"row": row, "reason": "punch_outside_any_employee", "file_value": first})
                continue
            if not (isinstance(values[1], str) and TIME_RE.match(values[1])):
                dropped.append({"row": row, "reason": "invalid_time", "file_value": as_text(values[1])})
                continue
            day = datetime.date.fromisoformat(first)
            hour, minute = (int(part) for part in values[1].split(":"))
            current["punches"].append(
                {
                    "row": row,
                    "date": first,
                    "time": values[1],
                    "punch_state": values[2],
                    "mask": values[3],
                    "temperature": values[4],
                    "work_code": values[5],
                    "work_code_alias": values[6],
                    "serial_number": values[7],
                    "device": values[8],
                    "data_source": values[9],
                    "_dt": datetime.datetime(day.year, day.month, day.day, hour, minute),
                }
            )
            continue
        dropped.append({"row": row, "reason": "unclassified_line", "file_value": as_text(first)})
    return blocks


def _employees(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    employees: list[dict[str, Any]] = []
    for block in blocks:
        punches = [
            {
                "row": punch["row"],
                "date": punch["date"],
                "time": punch["time"],
                "punch_state": punch["punch_state"],
                "device": punch["device"],
                "serial_number": punch["serial_number"],
            }
            for punch in sorted(block["punches"], key=lambda item: item["_dt"])
        ]
        employees.append(
            {
                "person_key": block["person_key"],
                "employee_no": block["employee_no"],
                "source_row": block["source_row"],
                "arabic_name": block["arabic_name"],
                "latin_name": block["latin_name"],
                "department": block["department"],
                "position": block["position"],
                "punches": punches,
            }
        )
    return employees


def _person_map(blocks: list[dict[str, Any]]) -> dict[str, Any]:
    person_map: dict[str, Any] = {}
    for block in blocks:
        display = block["person_key"]
        key = _person_key(block["source_row"], display)
        if block["arabic_name"]:
            person_map[display] = key
            if block["latin_name"] and block["latin_name"] != display:
                person_map[block["latin_name"]] = key
        else:
            person_map[display] = {
                "person_key": key,
                "note": "header has no Arabic name; matched by Latin transliteration only (audit §[6.2])",
            }
    return person_map


def _expected(blocks: list[dict[str, Any]]) -> dict[str, str]:
    cells: dict[str, str] = {}
    for block in blocks:
        pairs = _build_shifts(block["punches"])
        present = _present_days(pairs)
        for day in range(1, NDAYS + 1):
            cells[f"{block['person_key']}:D{day:02d}"] = "1" if day in present else "0"
    return cells


def _templates() -> dict[str, Any]:
    return {
        "input_truth": {
            "code": "machine_punch_source",
            "parameters": {
                "label": INPUT_TRUTH_LABEL,
                "devices": "Restaurant (BRMC225360022), Karaj (BRMC220860113)",
                "expected_cells": "attendance-day presence only; hours are not derivable",
            },
        },
        "presence_classification": {
            "code": "any_check_in_that_day",
            "parameters": {"shift_starts": "706", "orphan_in": "12", "stray_in": "80"},
        },
    }


def extract(workbook_path: Path) -> UnitExtract:
    value_wb = openpyxl.load_workbook(workbook_path, data_only=True)
    formula_wb = openpyxl.load_workbook(workbook_path, data_only=False)
    try:
        formula_ws = formula_wb[SHEET]
        if formula_ws.max_column != NCOL:
            raise AssertionError(
                f"export has {formula_ws.max_column} columns, expected {NCOL}"
            )
        dropped: list[dict[str, Any]] = []
        blocks = _parse(formula_ws, dropped)
        employees = _employees(blocks)
        person_map = _person_map(blocks)
        expected = _expected(blocks)
        for block in blocks:
            if not block["punches"]:
                dropped.append(
                    {"row": block["source_row"], "reason": "employee_block_without_punch", "file_value": block["person_key"]}
                )

        profile: dict[str, Any] = {
            "unit": UNIT,
            "period": PERIOD,
            "legal_entity_code": f"CORPUS-{UNIT}",
            "ot_authorization_gate_from": "2026-08-01",
            "templates": _templates(),
            "column_map": COLUMN_MAP,
            "person_map": person_map,
            "accepted_differences": ACCEPTED_DIFFERENCES,
            "input_truth_label": INPUT_TRUTH_LABEL,
        }

        return UnitExtract(
            unit=UNIT,
            inputs={
                "roster_patterns": [],
                "employees": employees,
                # Flat punch list (the same rows as the nested ones, for a direct read):
                "punches": [
                    punch
                    for employee in employees
                    for punch in employee["punches"]
                ],
                "leave_ledgers": [],
                "advances": [],
                "ss_pots": [],
                "channels": [],
                "cycle": None,
                "holidays": [],
            },
            expected={"cells": expected},
            exceptions={"exceptions": []},
            profile=profile,
            dropped=dropped,
            sha256_of_workbook=_sha256(workbook_path),
            script_version=SCRIPT_VERSION,
            not_implemented=[],
        )
    finally:
        value_wb.close()
        formula_wb.close()
