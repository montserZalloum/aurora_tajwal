#!/usr/bin/env python3
"""Generate simple BioTime-format punches from a coverage reference workbook."""
from __future__ import annotations

import argparse
import calendar
import hashlib
import json
import re
import subprocess
import sys
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook


ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from amco_reader import build_employees, find_layout  # noqa: E402


BIOTIME_COLUMNS = [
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
ALIAS_BADGE_RE = re.compile(r"^(A\d{2,})$")


def json_write(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def hour_decimal(value: str) -> Decimal:
    return Decimal(value)


def parse_hhmm(value: str) -> time:
    parsed = datetime.strptime(value, "%H:%M")
    return parsed.time()


def root_relative(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(path.resolve())


def git_revision() -> str:
    result = subprocess.run(
        ["rtk", "git", "rev-parse", "HEAD"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def alias_badge(alias: str) -> str:
    if not ALIAS_BADGE_RE.fullmatch(alias):
        raise ValueError(f"Unsupported alias for synthetic badge: {alias!r}")
    return f"AMCO-{alias}"


def employee_clock_plan(employee: dict[str, Any], config: dict[str, Any]) -> dict[str, str]:
    alias = employee["alias"]
    shift_code = config.get("employee_shift_codes", {}).get(alias, config["default_shift_code"])
    start = config["synthetic_start_times"].get(shift_code)
    if not start:
        raise ValueError(f"No synthetic start time for shift code {shift_code!r} ({alias})")
    parse_hhmm(start)
    return {"shift_code": shift_code, "start": start}


def punch_pair(
    employee: dict[str, Any],
    day_record: dict[str, Any],
    config: dict[str, Any],
) -> list[dict[str, str]]:
    total = sum((hour_decimal(day_record[key]["hours"]) for key in ("regular", "ot", "ot_holiday")), Decimal(0))
    if total <= 0:
        return []
    minutes = total * Decimal(60)
    if minutes != minutes.to_integral_value():
        raise ValueError(f"{employee['alias']} {day_record['date']} has sub-minute hours {total}")
    plan = employee_clock_plan(employee, config)
    day = date.fromisoformat(day_record["date"])
    start_time = parse_hhmm(plan["start"])
    start = datetime.combine(day, start_time)
    end = start + timedelta(minutes=int(minutes))
    badge = alias_badge(employee["alias"])
    base = {
        "mask": "N/A",
        "temperature": "N/A",
        "work_code": "",
        "work_code_alias": "",
        "serial_number": config["device_serial"],
        "device_name": config["device_name"],
        "data_sources": config["data_source"],
        "alias": employee["alias"],
        "badge": badge,
        "entry_date": day.isoformat(),
        "shift_code": plan["shift_code"],
    }
    return [
        base | {
            "date": start.date().isoformat(),
            "time": start.strftime("%H:%M"),
            "punch_state": "Check In",
        },
        base | {
            "date": end.date().isoformat(),
            "time": end.strftime("%H:%M"),
            "punch_state": "Check Out",
        },
    ]


def build_events(employees: list[dict[str, Any]], config: dict[str, Any]) -> list[dict[str, str]]:
    events = []
    for employee in employees:
        for day_record in employee["days"]:
            events.extend(punch_pair(employee, day_record, config))
    return sorted(
        events,
        key=lambda event: (
            event["alias"],
            event["entry_date"],
            0 if event["punch_state"] == "Check In" else 1,
            event["date"],
            event["time"],
        ),
    )


def section_header(alias: str, badge: str, config: dict[str, Any]) -> str:
    return (
        f"Employee: {alias} [{badge}]  Position: [] "
        f"Department: {config['department']}[{config['department_id']}]"
    )


def write_biotime_workbook(path: Path, employees: list[dict[str, Any]], events: list[dict[str, str]], config: dict[str, Any], month: str) -> dict[str, Any]:
    year, month_number = (int(part) for part in month.split("-"))
    next_month_first = date(year + (month_number == 12), (month_number % 12) + 1, 1)
    in_scope = {employee["alias"] for employee in employees}
    scoped_events = [event for event in events if event["alias"] in in_scope]
    events_by_alias: dict[str, list[dict[str, str]]] = {alias: [] for alias in in_scope}
    for event in scoped_events:
        events_by_alias[event["alias"]].append(event)

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "AMCO Synthetic"
    worksheet.append(["Transaction"])
    worksheet.append([f"From {year:04d}-{month_number:02d}-01 00:00:00 To {next_month_first.isoformat()} 23:59:59"])
    worksheet.freeze_panes = "A4"
    for employee in employees:
        alias = employee["alias"]
        badge = alias_badge(alias)
        worksheet.append([section_header(alias, badge, config)])
        worksheet.append(BIOTIME_COLUMNS)
        for event in events_by_alias[alias]:
            worksheet.append([
                event["date"],
                event["time"],
                event["punch_state"],
                event["mask"],
                event["temperature"],
                event["work_code"],
                event["work_code_alias"],
                event["serial_number"],
                event["device_name"],
                event["data_sources"],
            ])
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    workbook.close()
    return {"sheet": "AMCO Synthetic", "physical_rows": worksheet.max_row, "event_count": len(scoped_events)}


def read_biotime_workbook(path: Path) -> tuple[dict[str, list[dict[str, str]]], dict[str, str]]:
    workbook = load_workbook(path, data_only=True, read_only=True)
    worksheet = workbook[workbook.sheetnames[0]]
    events_by_alias: dict[str, list[dict[str, str]]] = {}
    badge_by_alias: dict[str, str] = {}
    current_alias = None
    expect_header = False
    pending_in: dict[str, str] | None = None
    for row_number, values in enumerate(worksheet.iter_rows(values_only=True), 1):
        cells = list(values)
        if not cells or all(value is None for value in cells):
            continue
        first = cells[0]
        if isinstance(first, str) and first.startswith("Employee:"):
            match = re.search(r"^Employee:\s+(A\d{2,})\s+\[([^\]]+)\]", first)
            if not match:
                raise AssertionError(f"Generated employee header malformed on row {row_number}: {first}")
            current_alias, badge = match.group(1), match.group(2)
            if pending_in is not None:
                raise AssertionError(f"Generated file has an unmatched Check In before {current_alias}")
            if badge != alias_badge(current_alias):
                raise AssertionError(f"Generated badge mismatch for {current_alias}: {badge}")
            events_by_alias.setdefault(current_alias, [])
            badge_by_alias[current_alias] = badge
            expect_header = True
            continue
        if expect_header:
            if cells[:len(BIOTIME_COLUMNS)] != BIOTIME_COLUMNS:
                raise AssertionError(f"Generated BioTime columns malformed on row {row_number}: {cells}")
            expect_header = False
            continue
        if current_alias is None:
            if row_number <= 2:
                continue
            raise AssertionError(f"Generated punch row appears outside an employee section at row {row_number}")
        if len(cells) != len(BIOTIME_COLUMNS):
            raise AssertionError(f"Generated punch row {row_number} has {len(cells)} columns")
        event = {
            "date": str(cells[0]),
            "time": str(cells[1]),
            "punch_state": str(cells[2]),
            "serial_number": str(cells[7]),
        }
        if event["punch_state"] == "Check In":
            if pending_in is not None:
                raise AssertionError(f"Generated file has consecutive Check In rows for {current_alias}")
            pending_in = event
            event["entry_date"] = event["date"]
        elif event["punch_state"] == "Check Out":
            if pending_in is None:
                raise AssertionError(f"Generated file has an unmatched Check Out for {current_alias}")
            event["entry_date"] = pending_in["date"]
            pending_in = None
        else:
            raise AssertionError(f"Generated file has an invalid state: {event['punch_state']!r}")
        events_by_alias[current_alias].append(event)
    if pending_in is not None:
        raise AssertionError("Generated file ends with an unmatched Check In")
    workbook.close()
    return events_by_alias, badge_by_alias


def self_test_file(path: Path, employees: list[dict[str, Any]], config: dict[str, Any]) -> dict[str, Any]:
    events_by_alias, badge_by_alias = read_biotime_workbook(path)
    employee_by_alias = {employee["alias"]: employee for employee in employees}
    if set(events_by_alias) != set(employee_by_alias):
        raise AssertionError(f"Employee set mismatch: {sorted(events_by_alias)} vs {sorted(employee_by_alias)}")
    checked_days = 0
    nonzero_days = 0
    zero_days = 0
    span_mismatches = []
    for alias, employee in employee_by_alias.items():
        if badge_by_alias.get(alias) != alias_badge(alias):
            raise AssertionError(f"Badge mapping not stable for {alias}")
        for day_record in employee["days"]:
            checked_days += 1
            expected = sum((hour_decimal(day_record[key]["hours"]) for key in ("regular", "ot", "ot_holiday")), Decimal(0))
            day_events = [
                event for event in events_by_alias[alias]
                if event["entry_date"] == day_record["date"]
            ]
            check_ins = [event for event in day_events if event["punch_state"] == "Check In"]
            check_outs = [event for event in day_events if event["punch_state"] == "Check Out"]
            if expected == 0:
                zero_days += 1
                if day_events:
                    span_mismatches.append({"alias": alias, "date": day_record["date"], "expected_hours": "0", "reason": "zero_hours_day_has_punches"})
                continue
            nonzero_days += 1
            if len(check_ins) != 1 or len(check_outs) != 1:
                span_mismatches.append({
                    "alias": alias,
                    "date": day_record["date"],
                    "expected_hours": format(expected.normalize(), "f"),
                    "reason": f"expected one In and one Out; found {len(check_ins)} In and {len(check_outs)} Out",
                })
                continue
            start = datetime.fromisoformat(f"{check_ins[0]['date']}T{check_ins[0]['time']}:00")
            end = datetime.fromisoformat(f"{check_outs[0]['date']}T{check_outs[0]['time']}:00")
            actual_hours = Decimal(int((end - start).total_seconds())) / Decimal(3600)
            if actual_hours != expected:
                span_mismatches.append({
                    "alias": alias,
                    "date": day_record["date"],
                    "expected_hours": format(expected.normalize(), "f"),
                    "punch_span_hours": format(actual_hours.normalize(), "f"),
                    "reason": "punch span does not equal workbook hours",
                })
    result = {
        "file": path.name,
        "employees_checked": len(employees),
        "employee_days_checked": checked_days,
        "nonzero_days_with_pair": nonzero_days,
        "zero_days_without_punches": zero_days,
        "span_mismatches": span_mismatches,
        "passed": not span_mismatches and len(badge_by_alias) == len(employees),
    }
    if not result["passed"]:
        raise AssertionError(f"Synthetic punch self-test failed for {path.name}: {span_mismatches[:5]}")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", required=True, type=Path, help="AMCO monthly hours workbook")
    parser.add_argument("--sheet", required=True, help="Source worksheet name")
    parser.add_argument("--month", required=True, help="Period in YYYY-MM format")
    parser.add_argument("--config", type=Path, default=ROOT / "qa/coverage/tools/punch-configs/amco.json")
    parser.add_argument("--output-dir", type=Path, help="Output folder; defaults to qa/coverage/<month>/amco/punches")
    args = parser.parse_args()
    if not re.fullmatch(r"\d{4}-\d{2}", args.month):
        parser.error("--month must be YYYY-MM")

    config = json.loads(args.config.read_text(encoding="utf-8"))
    formula_wb = load_workbook(args.workbook, data_only=False)
    values_wb = load_workbook(args.workbook, data_only=True)
    try:
        ws_formula = formula_wb[args.sheet]
        ws_values = values_wb[args.sheet]
        layout = find_layout(ws_formula, args.month)
        employees = build_employees(ws_formula, ws_values, args.month, layout)
    finally:
        formula_wb.close()
        values_wb.close()

    output_dir = args.output_dir or ROOT / "qa" / "coverage" / args.month / "amco" / "punches"
    all_events = build_events(employees, config)
    full_path = output_dir / f"AMCO-{args.month}-SYNTHETIC.xlsx"
    full_info = write_biotime_workbook(full_path, employees, all_events, config, args.month)
    full_check = self_test_file(full_path, employees, config)

    two_aliases = config.get("two_person_aliases", [])
    two_people = [employee for employee in employees if employee["alias"] in two_aliases]
    if len(two_people) != 2:
        raise ValueError(f"two_person_aliases must select exactly two workbook aliases; got {two_aliases!r}")
    two_events = [event for event in all_events if event["alias"] in two_aliases]
    two_path = output_dir / f"AMCO-{args.month}-SYNTHETIC-2p.xlsx"
    two_info = write_biotime_workbook(two_path, two_people, two_events, config, args.month)
    two_check = self_test_file(two_path, two_people, config)

    alias_to_badge = {employee["alias"]: alias_badge(employee["alias"]) for employee in employees}
    shift_code_by_alias = {
        employee["alias"]: employee_clock_plan(employee, config)["shift_code"]
        for employee in employees
    }
    start_table = {
        code: {
            "start": start,
            "basis": "Synthetic start selected so IN + recorded hours reaches the AMCO checkout band without an invented break.",
        }
        for code, start in config["synthetic_start_times"].items()
    }
    manifest = {
        "client": config.get("client", "amco"),
        "period": args.month,
        "business_timezone": config.get("business_timezone", "Asia/Amman"),
        "source_workbook": root_relative(args.workbook),
        "source_sheet": args.sheet,
        "source_employee_count": len(employees),
        "source_person_day_count": len(employees) * layout["days_in_month"],
        "start_table": start_table,
        "shift_code_by_alias": shift_code_by_alias,
        "alias_to_synthetic_badge": alias_to_badge,
        "synthetic_badge_rule": "AMCO-Axx is derived from alias Axx; no real badge is copied.",
        "bio_time_layout": {
            "title_row": "Transaction",
        "date_window": f"{args.month}-01 through the first day of the next month 23:59:59, matching the declared window convention",
            "employee_header": "Employee: <alias> [<synthetic badge>] Position: [] Department: AMCO Housekeeping[1]",
            "columns": BIOTIME_COLUMNS,
            "punch_states": ["Check In", "Check Out"],
        },
        "generator_git_revision": git_revision(),
        "generator_source_sha256": sha256(Path(__file__).resolve()),
        "generator_worktree_dirty_at_generation": True,
        "outputs": {
            full_path.name: {"sheet": full_info["sheet"], "physical_rows": full_info["physical_rows"], "event_count": full_info["event_count"], "self_test": full_check},
            two_path.name: {"sheet": two_info["sheet"], "physical_rows": two_info["physical_rows"], "event_count": two_info["event_count"], "self_test": two_check},
        },
    }
    json_write(output_dir / "manifest.json", manifest)
    print(
        f"OK: {len(employees)} people; {full_info['event_count']} synthetic punches; "
        f"full self-test {full_check['employee_days_checked']} person-days; "
        f"2-person self-test {two_check['employee_days_checked']} person-days"
    )


if __name__ == "__main__":
    main()
