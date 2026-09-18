#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""The corpus fixture contract — the Python half of the validator.

`tools/corpus/extract.py` writes every unit's four JSON files through
`validate()`; `api/test/corpus/harness.ts`'s `loadUnit()` re-implements the SAME
contract in TypeScript, so a fixture that passes Python and fails TypeScript is
impossible (spec §6.2; the `_smoke` fixture is the proof).

The seven rules (spec §6.3, task P5-T04):

  (i)   MONEY IS TEXT — a value under a money key that is an int/float is a hard
        failure naming the path (README §9: «a float creeps in through Python»).
  (ii)  SECONDS ARE EXACT — a grid hours cell is an integer number of seconds; a
        workbook cell with more than 2 dp of hours never becomes a seconds value.
        `hours_to_seconds()` returns the drop reason `hours_precision`; the
        extractor records it under `dropped`. The validator asserts integers.
  (iii) KEYS ARE MAPPED — every `person_key` resolves through
        `profile.person_map`; an unmapped name is a failure (INV-8: the harness
        never joins on a name at run time; the map is hand-reviewed once).
  (iv)  `dropped` entries carry {cell|row, reason, file_value}.
  (v)   `exceptions` entries carry {cell, person_key, column, kind, file_value,
        rule_value, delta, source}; an optional `line_type` (from the 0504
        payslip vocabulary) wins over the column map for the override applied
        (PD-430 (3)); an optional `employees[].grid_source: "hand_cells"` marks a
        shutdown hand row whose day cells are the attendance input (PD-430 (4)).
  (vi)  `expected` cells are keyed `{person_key}:{column_code}` with a value text;
        the column resolves through `profile.column_map`.
  (vii) `profile` carries the nine keys spec §6.5 lists.

Nothing here reads a workbook or writes a file: it is pure validation over the
already-loaded JSON, so `test_fixture_contract.py` can drive it with literals.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any

# --------------------------------------------------------------------------- money

# Keys whose value is money/rate and must be a decimal STRING. The suffixes are
# rules, not a literal list, so `pay_rate`, `ss_employee_amount`, `net_payable`
# and `personal_daily_rate` are all caught without naming every spelling.
MONEY_KEYS_EXACT = frozenset(
    {
        "amount",
        "rate",
        "salary",
        "pot",
        "net",
        "gross",
        "allowance",
        "advance",
        "deduction",
        "personal_daily_rate",
        "net_payable",
        "exact",
    }
)
MONEY_KEY_SUFFIXES = ("_amount", "_rate", "_salary", "_allowance", "_pot", "_deduction", "_advance")
MONEY_KEY_PREFIXES = ("ss_",)

# An exact decimal string: no exponent, no whitespace, no float costume.
MONEY_RE = re.compile(r"^-?\d+(\.\d+)?$")


def is_money_key(key: str) -> bool:
    k = key.lower()
    if k in MONEY_KEYS_EXACT:
        return True
    if k.startswith(MONEY_KEY_PREFIXES):
        return True
    return k.endswith(MONEY_KEY_SUFFIXES)


# ------------------------------------------------------------------ conversions

def as_text(value: Any) -> str | None:
    """A workbook cell as exact text for a JSON string field; None passes through.

    Never uses float formatting: a float becomes `Decimal(str(value))` and is
    rendered without exponent notation, so `45.0` stays `45.0` and `1e2` never
    appears. This is the only place a workbook number becomes text.
    """
    if value is None:
        return None
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return format(Decimal(str(value)), "f")
    return str(value)


def hours_to_seconds(hours: Any) -> tuple[int | None, str | None]:
    """A workbook hours cell → (integer seconds, None) or (None, reason).

    Spec §6.3's layout note: grids carry ≤ 2 dp so seconds are exact; a cell with
    more is a LOAD ERROR and the cell is dropped with reason `hours_precision`
    (never rounded — the Python side never calls `round()`).
    """
    if hours is None:
        return (None, "empty")
    if isinstance(hours, bool) or not isinstance(hours, (int, float, Decimal)):
        return (None, "non_numeric")
    decimal = Decimal(str(hours))
    if decimal.as_tuple().exponent < -2:
        return (None, "hours_precision")
    return (int(decimal * 3600), None)


def difference_line_type(value: Any) -> str | None:
    """A فروقات cell's line_type by SIGN (PD-430 (3)).

    Positive → `difference_positive`, negative → `difference_negative`; a zero,
    blank or non-numeric value returns None (a zero cell is never emitted).
    """
    if value is None:
        return None
    try:
        decimal = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if decimal > 0:
        return "difference_positive"
    if decimal < 0:
        return "difference_negative"
    return None


# ------------------------------------------------------------------- dataclass

@dataclass
class UnitExtract:
    """What a unit module's `extract()` returns; what `validate()` checks.

    `inputs`, `expected`, `exceptions` and `profile` are the four committed JSON
    payloads; `dropped` and `sha256_of_workbook` and `script_version` go to
    `manifest.json`.
    """

    unit: str
    inputs: dict[str, Any]
    expected: dict[str, Any]
    exceptions: dict[str, Any]
    profile: dict[str, Any]
    dropped: list[dict[str, Any]] = field(default_factory=list)
    sha256_of_workbook: str = ""
    script_version: str = ""
    # Slices a partially-landed unit module (T24/T25) still owes. `extract.py`
    # reports them under `--dry-run` and refuses to write a fixture for them.
    not_implemented: list[str] = field(default_factory=list)


# ------------------------------------------------------------------- validator

PROFILE_KEYS = (
    "unit",
    "period",
    "legal_entity_code",
    "ot_authorization_gate_from",
    "templates",
    "column_map",
    "person_map",
    "accepted_differences",
    "input_truth_label",
)

EXCEPTION_KINDS = frozenset({"يدوية", "محذوفة", "خاصة", "manual_region"})
EXCEPTION_SOURCES = frozenset({"report", "declared_region"})

# PD-430 (3): an exception may name the payslip line type it is an override of.
# The vocabulary is 0504's `payslip_line.line_type`; when present it wins over the
# column map for the override the harness applies.
PAYSLIP_LINE_TYPES = frozenset(
    {
        "basic",
        "rest_entitlement",
        "holiday_allowance",
        "overtime",
        "rest_day_work",
        "holiday_work",
        "allowance_general",
        "allowance_personal",
        "allowance_purpose",
        "bonus",
        "leave_pay",
        "difference_positive",
        "difference_negative",
        "advance_repayment",
        "penalty",
        "ss_employee",
        "ss_employer_display",
        "income_tax",
        "eos_accrual",
        "settlement_component",
        "transfer_in",
        "transfer_out",
    }
)

# PD-430 (4): a shutdown hand row's hand-typed DAY cells are the attendance input.
GRID_SOURCES = frozenset({"hand_cells"})


def _check_money(node: Any, path: str, errors: list[str]) -> None:
    """Rule (i): every money key's value is a decimal string, recursively."""
    if isinstance(node, dict):
        for key, value in node.items():
            child = f"{path}.{key}" if path else str(key)
            if is_money_key(str(key)) and not isinstance(value, bool):
                if isinstance(value, (int, float)):
                    errors.append(
                        f"{child}: money must be a decimal STRING, got {type(value).__name__} "
                        f"{value!r} — a float creeps in through Python (README §9)"
                    )
                elif isinstance(value, str):
                    if not MONEY_RE.match(value):
                        errors.append(f"{child}: {value!r} is not an exact decimal string")
            _check_money(value, child, errors)
    elif isinstance(node, list):
        for index, value in enumerate(node):
            _check_money(value, f"{path}[{index}]", errors)


def _check_grids(node: Any, path: str, errors: list[str]) -> None:
    """Rule (ii): every `hours_by_day` value is an integer number of seconds."""
    if isinstance(node, dict):
        for key, value in node.items():
            child = f"{path}.{key}" if path else str(key)
            if key == "hours_by_day" and isinstance(value, dict):
                for day, seconds in value.items():
                    if isinstance(seconds, bool) or not isinstance(seconds, int):
                        errors.append(
                            f"{child}.{day}: grid hours must be integer seconds, got "
                            f"{type(seconds).__name__} {seconds!r}"
                        )
            else:
                _check_grids(value, child, errors)
    elif isinstance(node, list):
        for index, value in enumerate(node):
            _check_grids(value, f"{path}[{index}]", errors)


def _person_keys(inputs: dict[str, Any]) -> list[tuple[str, str]]:
    """Every (path, person_key) a row carries, wherever the row lives."""
    found: list[tuple[str, str]] = []
    employees = inputs.get("employees")
    if isinstance(employees, list):
        for index, employee in enumerate(employees):
            if isinstance(employee, dict) and isinstance(employee.get("person_key"), str):
                found.append((f"inputs.employees[{index}]", employee["person_key"]))
    for collection in ("leave_ledgers", "advances", "ss_pots"):
        rows = inputs.get(collection)
        if isinstance(rows, list):
            for index, row in enumerate(rows):
                if isinstance(row, dict) and isinstance(row.get("person_key"), str):
                    found.append((f"inputs.{collection}[{index}]", row["person_key"]))
    return found


def validate(extract: UnitExtract) -> list[str]:
    """Return every contract failure with its path; empty list = the fixture holds."""
    errors: list[str] = []
    profile = extract.profile

    # --- (vii) profile shape
    if not isinstance(profile, dict):
        return ["profile: must be an object"]
    for key in PROFILE_KEYS:
        if key not in profile:
            errors.append(f"profile.{key}: required by spec §6.5 and missing")
    if not isinstance(profile.get("templates"), dict) or not profile.get("templates"):
        errors.append("profile.templates: must be a non-empty object")
    if not isinstance(profile.get("column_map"), dict) or not profile.get("column_map"):
        errors.append("profile.column_map: must be a non-empty object")
    if not isinstance(profile.get("person_map"), dict) or not profile.get("person_map"):
        errors.append("profile.person_map: must be a non-empty object")
    if not isinstance(profile.get("accepted_differences"), list):
        errors.append("profile.accepted_differences: must be a list")
    legal_entity_code = profile.get("legal_entity_code")
    if not isinstance(legal_entity_code, str) or not legal_entity_code.startswith("CORPUS-"):
        errors.append("profile.legal_entity_code: must be 'CORPUS-<unit>' (spec §6.4)")
    if profile.get("ot_authorization_gate_from") != "2026-08-01":
        errors.append(
            "profile.ot_authorization_gate_from: must be '2026-08-01' — the corpus months run "
            "with the authorisation gate OFF (PD-13, PD-353)"
        )

    person_map = profile.get("person_map") if isinstance(profile.get("person_map"), dict) else {}
    column_map = profile.get("column_map") if isinstance(profile.get("column_map"), dict) else {}

    # --- (i) money is text, over the raw inputs and the exception ledger
    _check_money(extract.inputs, "inputs", errors)
    _check_money(extract.exceptions, "exceptions", errors)

    # --- (ii) seconds are exact
    _check_grids(extract.inputs, "inputs", errors)

    # --- (iii) every person_key resolves through person_map
    for path, person_key in _person_keys(extract.inputs):
        if person_key not in person_map:
            errors.append(
                f"{path}.person_key: {person_key!r} is not in profile.person_map — an unmapped "
                "name is a failure (INV-8; map it by hand, null for a ghost with a note)"
            )

    # --- (iii-b) `employees[].grid_source` is a closed set (PD-430 (4))
    employees = extract.inputs.get("employees")
    if isinstance(employees, list):
        for index, employee in enumerate(employees):
            if not isinstance(employee, dict) or "grid_source" not in employee:
                continue
            grid_source = employee["grid_source"]
            if grid_source not in GRID_SOURCES:
                errors.append(
                    f"inputs.employees[{index}].grid_source: {grid_source!r} is not one of "
                    f"{sorted(GRID_SOURCES)} (PD-430 (4))"
                )

    # --- (vi) expected cells: person:column, column in column_map
    cells = extract.expected.get("cells") if isinstance(extract.expected, dict) else None
    if not isinstance(cells, dict) or not cells:
        errors.append("expected.cells: must be a non-empty object")
    else:
        for cell_key, value in cells.items():
            if ":" not in cell_key:
                errors.append(f"expected.cells.{cell_key}: key must be '{{person_key}}:{{column}}'")
                continue
            person_key, column = cell_key.rsplit(":", 1)
            if person_key not in person_map:
                errors.append(
                    f"expected.cells.{cell_key}: person {person_key!r} is not in profile.person_map"
                )
            if column not in column_map:
                errors.append(
                    f"expected.cells.{cell_key}: column {column!r} is not in profile.column_map"
                )
            if not isinstance(value, str):
                errors.append(
                    f"expected.cells.{cell_key}: value must be a text string, got "
                    f"{type(value).__name__}"
                )

    # --- (v) exceptions entries
    exceptions = extract.exceptions.get("exceptions") if isinstance(extract.exceptions, dict) else None
    if not isinstance(exceptions, list):
        errors.append("exceptions.exceptions: must be a list (possibly empty)")
    else:
        for index, entry in enumerate(exceptions):
            path = f"exceptions.exceptions[{index}]"
            if not isinstance(entry, dict):
                errors.append(f"{path}: must be an object")
                continue
            for required in ("cell", "person_key", "column", "kind", "file_value", "source"):
                if required not in entry:
                    errors.append(f"{path}.{required}: required (spec §6.3 bucket (a))")
            kind = entry.get("kind")
            if kind not in EXCEPTION_KINDS:
                errors.append(
                    f"{path}.kind: {kind!r} is not one of {sorted(EXCEPTION_KINDS)}"
                )
            source = entry.get("source")
            if source not in EXCEPTION_SOURCES:
                errors.append(
                    f"{path}.source: {source!r} is not one of {sorted(EXCEPTION_SOURCES)}"
                )
            line_type = entry.get("line_type")
            if line_type is not None and (
                not isinstance(line_type, str) or line_type not in PAYSLIP_LINE_TYPES
            ):
                errors.append(
                    f"{path}.line_type: {line_type!r} is not a payslip line type "
                    "(PD-430 (3); 0504's vocabulary)"
                )
            person_key = entry.get("person_key")
            if isinstance(person_key, str) and person_key not in person_map:
                errors.append(f"{path}.person_key: {person_key!r} is not in profile.person_map")
            if entry.get("file_value") is not None and not isinstance(entry["file_value"], str):
                errors.append(
                    f"{path}.file_value: must be text (or null), got {type(entry['file_value']).__name__}"
                )
            for nullable in ("rule_value", "delta"):
                value = entry.get(nullable)
                if value is not None and not isinstance(value, str):
                    errors.append(
                        f"{path}.{nullable}: must be text (or null), got {type(value).__name__}"
                    )

    # --- (iv) dropped entries
    for index, entry in enumerate(extract.dropped):
        path = f"manifest.dropped[{index}]"
        if not isinstance(entry, dict):
            errors.append(f"{path}: must be an object")
            continue
        if not entry.get("cell") and entry.get("row") is None:
            errors.append(f"{path}: needs a `cell` or a `row`")
        if not isinstance(entry.get("reason"), str) or not entry.get("reason"):
            errors.append(f"{path}.reason: every dropped cell carries its reason")
        if "file_value" not in entry:
            errors.append(f"{path}.file_value: required")

    return errors
