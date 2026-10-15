#!/usr/bin/env python3
"""Generate simple BioTime-format punches from a coverage reference workbook."""
from __future__ import annotations

import argparse
import calendar
import copy
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook, load_workbook


ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(Path(__file__).resolve().parent))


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
ALIAS_BADGE_RE = re.compile(r"^[A-Z]\d{2,}$")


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


def normalize_xlsx_metadata(path: Path, config: dict[str, Any]) -> None:
    """Make generated workbook bytes stable when the config pins its timestamp."""
    timestamp = config.get("workbook_timestamp")
    if not timestamp:
        return
    utc_timestamp = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    utc_text = utc_timestamp.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")
    archive_time = utc_timestamp.astimezone(ZoneInfo(config.get("business_timezone", "UTC")))
    dos_date_time = (archive_time.year, archive_time.month, archive_time.day,
                     archive_time.hour, archive_time.minute, archive_time.second // 2 * 2)
    normalized_path = path.with_name(path.name + ".normalized")
    with ZipFile(path, "r") as source, ZipFile(normalized_path, "w", compression=ZIP_DEFLATED) as target:
        target.comment = source.comment
        for original in source.infolist():
            info = copy.copy(original)
            info.date_time = dos_date_time
            content = source.read(original.filename)
            if original.filename == "docProps/core.xml":
                for field in (b"created", b"modified"):
                    pattern = rb"(<dcterms:" + field + rb"[^>]*>)[^<]*(</dcterms:" + field + rb">)"
                    content, replacements = re.subn(pattern, rb"\g<1>" + utc_text.encode("ascii") + rb"\g<2>", content)
                    if replacements != 1:
                        raise ValueError(f"Expected one dcterms:{field.decode()} in {path}")
            target.writestr(info, content)
    os.replace(normalized_path, path)


def alias_badge(alias: str, config: dict[str, Any] | None = None) -> str:
    config = config or {}
    pattern = config.get("alias_regex", ALIAS_BADGE_RE.pattern)
    if not re.fullmatch(pattern, alias):
        raise ValueError(f"Unsupported alias for synthetic badge: {alias!r}")
    return f"{config.get('badge_prefix', 'AMCO-')}{alias}"


def employee_clock_plan(
    employee: dict[str, Any], config: dict[str, Any], day_record: dict[str, Any] | None = None
) -> dict[str, str]:
    alias = employee["alias"]
    pattern = employee.get("pattern_code")
    day_shift = None
    if day_record:
        day_shift = (config.get("shift_code_by_alias_date", {}).get(alias, {})
                     .get(day_record.get("date")))
    shift_code = (day_shift
                  or config.get("pattern_shift_codes", {}).get(pattern)
                  or config.get("employee_shift_codes", {}).get(alias)
                  or config["default_shift_code"])
    definition = config.get("shift_definitions", {}).get(shift_code, {})
    start = definition.get("start") or config.get("synthetic_start_times", {}).get(shift_code)
    if not start:
        raise ValueError(f"No synthetic start time for shift code {shift_code!r} ({alias})")
    parse_hhmm(start)
    return {"shift_code": shift_code, "start": start, "end": definition.get("end", ""),
            "break": definition.get("break", "00:00")}


def day_total_hours(day_record: dict[str, Any], config: dict[str, Any]) -> Decimal:
    hours_key = config.get("hours_key")
    if hours_key:
        value = day_record[hours_key]
        if isinstance(value, dict):
            value = value.get("hours", value.get("value"))
        return hour_decimal(str(value or "0"))
    return sum((hour_decimal(day_record[key]["hours"]) for key in ("regular", "ot", "ot_holiday")), Decimal(0))


def punch_pair(
    employee: dict[str, Any],
    day_record: dict[str, Any],
    config: dict[str, Any],
    contract: dict[str, Any] | None = None,
) -> list[dict[str, str]]:
    total = day_total_hours(day_record, config)
    if total <= 0:
        return []
    if config.get("seconds_precision"):
        seconds = total * Decimal(3600)
        if seconds != seconds.to_integral_value():
            raise ValueError(f"{employee['alias']} {day_record['date']} has sub-second hours {total}")
        duration = timedelta(seconds=int(seconds))
        time_format = "%H:%M:%S"
    else:
        minutes = total * Decimal(60)
        if minutes != minutes.to_integral_value():
            raise ValueError(f"{employee['alias']} {day_record['date']} has sub-minute hours {total}")
        duration = timedelta(minutes=int(minutes))
        time_format = "%H:%M"
    if contract:
        shift_code = contract["shift_code"]
        definition = config.get("shift_definitions", {}).get(shift_code, {})
        plan = {"shift_code": shift_code, "start": definition.get("start"),
                "end": definition.get("end", ""), "break": definition.get("break", "00:00")}
        if not plan["start"]:
            raise ValueError(f"No contract shift start for {shift_code!r} ({employee['alias']}:{contract['contract_code']})")
        parse_hhmm(plan["start"])
    else:
        plan = employee_clock_plan(employee, config, day_record)
    day = date.fromisoformat(day_record["date"])
    start_time = parse_hhmm(plan["start"])
    start = datetime.combine(day, start_time)
    end = start + duration
    badge = alias_badge(employee["alias"], config)
    base = {
        "mask": "N/A",
        "temperature": "N/A",
        "work_code": config.get("contract_work_codes", {}).get(contract["contract_code"], "") if contract else "",
        "work_code_alias": contract["contract_code"] if contract else "",
        "serial_number": config["device_serial"],
        "device_name": config["device_name"],
        "data_sources": config["data_source"],
        "alias": employee["alias"],
        "badge": badge,
        "entry_date": day.isoformat(),
        "shift_code": plan["shift_code"],
        "contract_code": contract["contract_code"] if contract else "",
    }
    return [
        base | {
            "date": start.date().isoformat(),
            "time": start.strftime(time_format),
            "punch_state": "Check In",
        },
        base | {
            "date": end.date().isoformat(),
            "time": end.strftime(time_format),
            "punch_state": "Check Out",
        },
    ]


def build_events(employees: list[dict[str, Any]], config: dict[str, Any]) -> list[dict[str, str]]:
    events = []
    for employee in employees:
        if config.get("reference_contract_mode"):
            for contract in employee.get("contracts", []):
                for day_record in contract["days"]:
                    events.extend(punch_pair(employee, day_record, config, contract))
        else:
            for day_record in employee["days"]:
                events.extend(punch_pair(employee, day_record, config))
    if config.get("reference_contract_mode"):
        sort_key = lambda event: (event["alias"], event["date"], event["time"],
                                  0 if event["punch_state"] == "Check Out" else 1)
    else:
        sort_key = lambda event: (event["alias"], event["entry_date"],
                                  0 if event["punch_state"] == "Check In" else 1,
                                  event["date"], event["time"])
    return sorted(events, key=sort_key)


def section_header(alias: str, badge: str, config: dict[str, Any]) -> str:
    return (
        f"Employee: {alias} [{badge}]  Position: [] "
        f"Department: {config['department']}[{config['department_id']}]"
    )


def write_biotime_workbook(path: Path, employees: list[dict[str, Any]], events: list[dict[str, str]], config: dict[str, Any], month: str) -> dict[str, Any]:
    year, month_number = (int(part) for part in month.split("-"))
    next_month_first = date(year + (month_number == 12), (month_number % 12) + 1, 1)
    window_start = config.get("period_start", f"{month}-01")
    window_end = config.get("period_end", next_month_first.isoformat())
    in_scope = {employee["alias"] for employee in employees}
    scoped_events = [event for event in events if event["alias"] in in_scope]
    events_by_alias: dict[str, list[dict[str, str]]] = {alias: [] for alias in in_scope}
    for event in scoped_events:
        events_by_alias[event["alias"]].append(event)

    workbook = Workbook()
    timestamp = config.get("workbook_timestamp")
    if timestamp:
        fixed_timestamp = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).replace(tzinfo=None)
        workbook.properties.created = fixed_timestamp
        workbook.properties.modified = fixed_timestamp
    worksheet = workbook.active
    worksheet.title = config.get("worksheet_title", "AMCO Synthetic")
    worksheet.append(["Transaction"])
    worksheet.append([f"From {window_start} 00:00:00 To {window_end} 23:59:59"])
    worksheet.freeze_panes = "A4"
    for employee in employees:
        alias = employee["alias"]
        badge = alias_badge(alias, config)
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
    normalize_xlsx_metadata(path, config)
    return {"sheet": worksheet.title, "physical_rows": worksheet.max_row, "event_count": len(scoped_events)}


def read_biotime_workbook(path: Path, config: dict[str, Any] | None = None) -> tuple[dict[str, list[dict[str, str]]], dict[str, str]]:
    config = config or {}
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
            alias_pattern = config.get("alias_regex", ALIAS_BADGE_RE.pattern).removeprefix("^").removesuffix("$")
            match = re.search(rf"^Employee:\s+({alias_pattern})\s+\[([^\]]+)\]", first)
            if not match:
                raise AssertionError(f"Generated employee header malformed on row {row_number}: {first}")
            current_alias, badge = match.group(1), match.group(2)
            if pending_in is not None:
                raise AssertionError(f"Generated file has an unmatched Check In before {current_alias}")
            if badge != alias_badge(current_alias, config):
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
        code_to_contract = {value: key for key, value in config.get("contract_work_codes", {}).items()}
        work_code = str(cells[5] or "")
        work_code_alias = str(cells[6] or "")
        contract_code = work_code_alias or code_to_contract.get(work_code, "")
        if config.get("reference_contract_mode"):
            expected_work_code = config.get("contract_work_codes", {}).get(contract_code)
            if not contract_code or expected_work_code != work_code:
                raise AssertionError(f"Generated contract Work Code malformed on row {row_number}: {work_code!r}/{work_code_alias!r}")
        event = {
            "date": str(cells[0]),
            "time": str(cells[1]),
            "punch_state": str(cells[2]),
            "serial_number": str(cells[7]),
            "work_code": work_code,
            "work_code_alias": work_code_alias,
            "contract_code": contract_code,
        }
        if event["punch_state"] == "Check In":
            if pending_in is not None:
                raise AssertionError(f"Generated file has consecutive Check In rows for {current_alias}")
            pending_in = event
            event["entry_date"] = event["date"]
        elif event["punch_state"] == "Check Out":
            if pending_in is None:
                raise AssertionError(f"Generated file has an unmatched Check Out for {current_alias}")
            if config.get("reference_contract_mode") and pending_in["contract_code"] != event["contract_code"]:
                raise AssertionError(f"Generated In/Out Work Codes differ for {current_alias}: {pending_in['contract_code']} vs {event['contract_code']}")
            event["entry_date"] = pending_in["date"]
            pending_in = None
        else:
            raise AssertionError(f"Generated file has an invalid state: {event['punch_state']!r}")
        events_by_alias[current_alias].append(event)
    if pending_in is not None:
        raise AssertionError("Generated file ends with an unmatched Check In")
    workbook.close()
    return events_by_alias, badge_by_alias


def event_datetime(event: dict[str, str]) -> datetime:
    """Parse either legacy HH:MM values or opt-in HH:MM:SS values."""
    clock = event["time"]
    if len(clock) == 5:
        clock += ":00"
    return datetime.fromisoformat(f"{event['date']}T{clock}")


def self_test_file(path: Path, employees: list[dict[str, Any]], config: dict[str, Any]) -> dict[str, Any]:
    events_by_alias, badge_by_alias = read_biotime_workbook(path, config)
    employee_by_alias = {employee["alias"]: employee for employee in employees}
    if set(events_by_alias) != set(employee_by_alias):
        raise AssertionError(f"Employee set mismatch: {sorted(events_by_alias)} vs {sorted(employee_by_alias)}")
    if config.get("reference_contract_mode"):
        checked_days = 0
        nonzero_days = 0
        zero_days = 0
        mismatch_rows = []
        intervals_by_alias: dict[str, list[tuple[datetime, datetime, str, str]]] = {}
        daily_hours: dict[tuple[str, str], Decimal] = {}
        for alias, employee in employee_by_alias.items():
            if badge_by_alias.get(alias) != alias_badge(alias, config):
                raise AssertionError(f"Badge mapping not stable for {alias}")
            for contract in employee.get("contracts", []):
                code = contract["contract_code"]
                shift = config["shift_definitions"][contract["shift_code"]]
                for day_record in contract["days"]:
                    checked_days += 1
                    expected = day_total_hours(day_record, config)
                    day_events = [event for event in events_by_alias[alias]
                                  if event["entry_date"] == day_record["date"] and event["contract_code"] == code]
                    check_ins = [event for event in day_events if event["punch_state"] == "Check In"]
                    check_outs = [event for event in day_events if event["punch_state"] == "Check Out"]
                    if expected == 0:
                        zero_days += 1
                        if day_events:
                            mismatch_rows.append({"alias": alias, "contract": code, "date": day_record["date"],
                                                  "reason": "zero_hours_day_has_punches"})
                        continue
                    nonzero_days += 1
                    if expected > Decimal(24):
                        mismatch_rows.append({"alias": alias, "contract": code, "date": day_record["date"],
                                              "hours": format(expected.normalize(), "f"), "reason": "contract_day_exceeds_24_hours"})
                    if len(check_ins) != 1 or len(check_outs) != 1:
                        mismatch_rows.append({"alias": alias, "contract": code, "date": day_record["date"],
                                              "reason": f"expected one In/Out; found {len(check_ins)}/{len(check_outs)}"})
                        continue
                    start = event_datetime(check_ins[0])
                    end = event_datetime(check_outs[0])
                    span = Decimal(int((end - start).total_seconds())) / Decimal(3600)
                    if span != expected:
                        mismatch_rows.append({"alias": alias, "contract": code, "date": day_record["date"],
                                              "hours": format(expected.normalize(), "f"),
                                              "punch_span_hours": format(span.normalize(), "f"),
                                              "reason": "punch span differs from contract grid"})
                    if check_ins[0]["time"] != shift["start"]:
                        mismatch_rows.append({"alias": alias, "contract": code, "date": day_record["date"],
                                              "expected_start": shift["start"], "actual_start": check_ins[0]["time"],
                                              "reason": "contract shift start mismatch"})
                    intervals_by_alias.setdefault(alias, []).append((start, end, code, day_record["date"]))
                    daily_hours[(alias, day_record["date"])] = daily_hours.get((alias, day_record["date"]), Decimal(0)) + expected
        overlaps = []
        for alias, intervals in intervals_by_alias.items():
            intervals.sort(key=lambda row: (row[0], row[1]))
            for previous, current in zip(intervals, intervals[1:]):
                if current[0] < previous[1]:
                    overlaps.append({"alias": alias, "previous_contract": previous[2],
                                     "previous_entry_date": previous[3], "current_contract": current[2],
                                     "current_entry_date": current[3],
                                     "overlap_seconds": int((previous[1] - current[0]).total_seconds())})
        over_24 = [{"alias": alias, "date": day, "hours": format(hours.normalize(), "f")}
                   for (alias, day), hours in sorted(daily_hours.items()) if hours > Decimal(24)]
        if overlaps:
            mismatch_rows.extend({"reason": "person_contract_segments_overlap", **row} for row in overlaps)
        if over_24:
            mismatch_rows.extend({"reason": "person_day_exceeds_24_hours", **row} for row in over_24)
        result = {
            "file": path.name,
            "employees_checked": len(employees),
            "employee_days_checked": checked_days,
            "contracts_checked": sum(len(employee.get("contracts", [])) for employee in employees),
            "person_days_checked": len(employees) * (len(employees[0]["days"]) if employees else 0),
            "contract_days_checked": checked_days,
            "nonzero_contract_days_with_pair": nonzero_days,
            "zero_contract_days_without_punches": zero_days,
            "overlapping_segments": overlaps,
            "person_days_over_24_hours": over_24,
            "span_mismatches": mismatch_rows,
            "passed": not mismatch_rows and len(badge_by_alias) == len(employees),
        }
        if not result["passed"]:
            raise AssertionError(f"Synthetic contract punch self-test failed for {path.name}: {mismatch_rows[:5]}")
        return result
    checked_days = 0
    nonzero_days = 0
    zero_days = 0
    span_mismatches = []
    for alias, employee in employee_by_alias.items():
        if badge_by_alias.get(alias) != alias_badge(alias, config):
            raise AssertionError(f"Badge mapping not stable for {alias}")
        for day_record in employee["days"]:
            checked_days += 1
            expected = day_total_hours(day_record, config)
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
            start = event_datetime(check_ins[0])
            end = event_datetime(check_outs[0])
            actual_hours = Decimal(int((end - start).total_seconds())) / Decimal(3600)
            if actual_hours != expected:
                span_mismatches.append({
                    "alias": alias,
                    "date": day_record["date"],
                    "expected_hours": format(expected.normalize(), "f"),
                    "punch_span_hours": format(actual_hours.normalize(), "f"),
                    "reason": "punch span does not equal workbook hours",
                })
            plan = employee_clock_plan(employee, config, day_record)
            actual_start = check_ins[0]["time"][:5] if len(check_ins[0]["time"]) == 8 else check_ins[0]["time"]
            actual_shift_codes = [code for code, definition in config.get("shift_definitions", {}).items()
                                  if definition.get("start") == actual_start]
            actual_shift_code = actual_shift_codes[0] if len(actual_shift_codes) == 1 else (
                plan["shift_code"] if plan["shift_code"] in actual_shift_codes else "ambiguous")
            shift_code_mismatch = bool(config.get("shift_code_by_alias_date")) and plan["shift_code"] not in actual_shift_codes
            if actual_start != plan["start"] or shift_code_mismatch:
                span_mismatches.append({
                    "alias": alias,
                    "date": day_record["date"],
                    "expected_shift_code": plan["shift_code"],
                    "expected_start": plan["start"],
                    "actual_shift_code": actual_shift_code,
                    "actual_start": check_ins[0]["time"],
                    "reason": "punch start or shift code differs from the date-specific roster plan",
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


def reference_employees(path: Path, config: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    reference = json.loads(path.read_text(encoding="utf-8"))
    hour_field = config.get("reference_hours_field", "hours")
    employees = []
    for source_employee in reference["employees"]:
        pattern = source_employee.get("pattern_code")
        if isinstance(pattern, dict):
            pattern = pattern.get("value")
        days = []
        for day in source_employee["days"]:
            hours_record = day.get(hour_field)
            if isinstance(hours_record, dict):
                hours = hours_record.get("value")
            else:
                hours = hours_record
            days.append({"date": day["date"], "hours": str(hours or "0"), "pattern_code": pattern})
        employee = {"alias": source_employee["alias"], "pattern_code": pattern, "days": days}
        if config.get("reference_contract_mode"):
            contracts = []
            for segment in source_employee["source_rows"]:
                code = segment["contract_code"]
                salary_row = int(segment["salary_row"])
                contract_days = []
                for source_day in source_employee["days"]:
                    part = next(part for part in source_day["row_segments"]
                                if int(part["salary_row"]) == salary_row)
                    hours = part["salary_grid_hours"]["value"]
                    contract_days.append({"date": source_day["date"], "hours": str(hours or "0"),
                                          "pattern_code": segment["pattern_code"]["value"]})
                contracts.append({"contract_code": code, "salary_row": salary_row,
                                  "shift_code": config["contract_shift_codes"][code], "days": contract_days})
            employee["contracts"] = contracts
        employees.append(employee)
    return employees, reference


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path, help="Source AMCO workbook; required without --reference-json")
    parser.add_argument("--reference-json", type=Path, help="Shared salary-family reference JSON with daily hours")
    parser.add_argument("--sheet", help="AMCO source worksheet name")
    parser.add_argument("--month", help="Period in YYYY-MM format; inferred from reference JSON when omitted")
    parser.add_argument("--period-label", help="Optional output label for a multi-month free-date period")
    parser.add_argument("--config", type=Path, default=ROOT / "qa/coverage/tools/punch-configs/amco.json")
    parser.add_argument("--output-dir", type=Path, help="Output folder; defaults to qa/coverage/<month>/<client>/punches")
    args = parser.parse_args()
    if bool(args.workbook) == bool(args.reference_json):
        parser.error("provide exactly one of --workbook or --reference-json")

    config = json.loads(args.config.read_text(encoding="utf-8"))
    source_reference = None
    if args.reference_json:
        employees, source_reference = reference_employees(args.reference_json, config)
        reference_period = source_reference["period"]
        inferred_month = reference_period.get("start", "")[:7] if isinstance(reference_period, dict) else reference_period
        month = args.month or inferred_month
        period_label = (args.period_label or config.get("period_label")
                        or (reference_period.get("label") if isinstance(reference_period, dict) else month))
        source_workbook = source_reference.get("source_workbook", root_relative(args.reference_json))
        source_sheet = config.get("source_sheet", "SALARY + الدوام")
        layout = {"days_in_month": len(employees[0]["days"]) if employees else 0}
    else:
        if not args.sheet or not args.month:
            parser.error("--workbook requires --sheet and --month")
        from amco_reader import build_employees, find_layout

        month = args.month
        period_label = args.period_label or config.get("period_label") or month
        formula_wb = load_workbook(args.workbook, data_only=False)
        values_wb = load_workbook(args.workbook, data_only=True)
        try:
            ws_formula = formula_wb[args.sheet]
            ws_values = values_wb[args.sheet]
            layout = find_layout(ws_formula, month)
            employees = build_employees(ws_formula, ws_values, month, layout)
        finally:
            formula_wb.close()
            values_wb.close()
        source_workbook = root_relative(args.workbook)
        source_sheet = args.sheet
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        parser.error("--month must be YYYY-MM")

    client = config.get("client", "amco")
    filename_prefix = config.get("filename_prefix", "AMCO")
    output_dir = args.output_dir or ROOT / "qa" / "coverage" / month / client / "punches"
    all_events = build_events(employees, config)
    full_path = output_dir / f"{filename_prefix}-{period_label}-SYNTHETIC.xlsx"
    full_info = write_biotime_workbook(full_path, employees, all_events, config, month)
    full_check = self_test_file(full_path, employees, config)

    two_aliases = config.get("two_person_aliases", [])
    two_people = [employee for employee in employees if employee["alias"] in two_aliases]
    if len(two_people) != 2:
        raise ValueError(f"two_person_aliases must select exactly two workbook aliases; got {two_aliases!r}")
    two_events = [event for event in all_events if event["alias"] in two_aliases]
    two_path = output_dir / f"{filename_prefix}-{period_label}-SYNTHETIC-2p.xlsx"
    two_info = write_biotime_workbook(two_path, two_people, two_events, config, month)
    two_check = self_test_file(two_path, two_people, config)

    alias_to_badge = {employee["alias"]: alias_badge(employee["alias"], config) for employee in employees}
    if config.get("reference_contract_mode"):
        shift_code_by_alias = {employee["alias"]: employee["contracts"][0]["shift_code"] for employee in employees}
        shift_code_by_alias_contract = {
            f"{employee['alias']}:{contract['contract_code']}": contract["shift_code"]
            for employee in employees for contract in employee["contracts"]
        }
        work_code_by_alias_contract = {
            f"{employee['alias']}:{contract['contract_code']}": config["contract_work_codes"][contract["contract_code"]]
            for employee in employees for contract in employee["contracts"]
        }
        contract_count = sum(len(employee["contracts"]) for employee in employees)
    else:
        shift_code_by_alias = {
            employee["alias"]: employee_clock_plan(employee, config)["shift_code"]
            for employee in employees
        }
        shift_code_by_alias_contract = {}
        work_code_by_alias_contract = {}
        contract_count = 0
    if config.get("shift_definitions"):
        start_table = config["shift_definitions"]
    else:
        start_table = {
            code: {
                "start": start,
                "basis": "Synthetic start selected so IN + recorded hours reaches the AMCO checkout band without an invented break.",
            }
            for code, start in config["synthetic_start_times"].items()
        }
    employee_header = (f"Employee: <alias> [<synthetic badge>] Position: [] Department: {config.get('department', 'AMCO Housekeeping')}[{config.get('department_id', '1')}]")
    manifest = {
        "client": client,
        "period": period_label,
        "business_timezone": config.get("business_timezone", "Asia/Amman"),
        "source_workbook": source_workbook,
        "source_reference_json": root_relative(args.reference_json) if args.reference_json else None,
        "source_sheet": source_sheet,
        "source_employee_count": len(employees),
        "source_person_day_count": len(employees) * layout["days_in_month"],
        "start_table": start_table,
        "pattern_shift_codes": config.get("pattern_shift_codes", {}),
        "shift_code_by_alias": shift_code_by_alias,
        "alias_to_synthetic_badge": alias_to_badge,
        "synthetic_badge_rule": f"{config.get('badge_prefix', 'AMCO-')}<alias> is generated from the coverage alias; no real badge is copied.",
        "bio_time_layout": {
            "title_row": "Transaction",
            "worksheet_title": config.get("worksheet_title", "AMCO Synthetic"),
            "date_window": (f"{config['period_start']} through {config['period_end']} 23:59:59"
                            if config.get("period_start") and config.get("period_end")
                            else f"{month}-01 through the first day of the next month 23:59:59, matching the declared window convention"),
            "employee_header": employee_header,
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
    if config.get("shift_code_by_alias_date"):
        manifest["shift_code_by_alias_date"] = config["shift_code_by_alias_date"]
    if config.get("reference_contract_mode"):
        manifest.update({
            "source_contract_count": contract_count,
            "source_contract_day_count": contract_count * layout["days_in_month"],
            "shift_code_by_alias_contract": shift_code_by_alias_contract,
            "work_code_by_alias_contract": work_code_by_alias_contract,
            "badge_scope": "one badge per person alias. FR-EMP-1 maps badge × device/site to the master person; the requirements do not map a badge to each contract.",
        })
    json_write(output_dir / "manifest.json", manifest)
    print(
        f"OK: {len(employees)} people; {full_info['event_count']} synthetic punches; "
        f"full self-test {full_check.get('contract_days_checked', full_check['employee_days_checked'])} "
        f"{'contract-days' if 'contract_days_checked' in full_check else 'person-days'}; "
        f"2-person self-test {two_check.get('contract_days_checked', two_check['employee_days_checked'])} "
        f"{'contract-days' if 'contract_days_checked' in two_check else 'person-days'}"
    )


if __name__ == "__main__":
    main()
