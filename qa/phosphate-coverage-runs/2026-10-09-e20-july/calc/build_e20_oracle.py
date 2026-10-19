#!/usr/bin/env python3
"""Build the independent E20 July 2026 Phosphate oracle from allowed source inputs."""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[4]
OUT = Path(__file__).resolve().parent
SALARY_PATH = ROOT / "docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx"
TRANSACTION_PATH = ROOT / "docs/files-sent-from-them/Transaction_July_2026.xlsx"
REFERENCE_PATH = ROOT / "docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json"
ALIAS_MAP_PATH = ROOT / "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/alias-map.json"
UI_COHORT_PATH = ROOT / "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/ui-cohort.json"
JULY_DAYS = 31
AUGUST_1 = "2026-08-01"
OT_GATE_FROM = "2026-08-01"
HOUR_SECONDS = 3600
OT_MULTIPLIER = Decimal("1.25")
SS_RATE = Decimal("0.075")
UI_ALIASES = ["E04", "E05", "E12", "E16", "E18", "E25", "E27", "E37", "E39", "E40"]


def read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def val(obj: Any) -> Any:
    return obj.get("value") if isinstance(obj, dict) and "value" in obj else obj


def dec(value: Any) -> Decimal:
    return Decimal("0") if value is None or value == "" else Decimal(str(value))


def dtext(value: Decimal, places: int = 4, rounding=ROUND_HALF_UP) -> str:
    q = Decimal(1).scaleb(-places)
    return format(value.quantize(q, rounding=rounding), f".{places}f")


def htext(seconds: int, places: int = 6) -> str:
    return dtext(Decimal(seconds) / Decimal(HOUR_SECONDS), places)


def trunc(value: Decimal, places: int = 4) -> Decimal:
    return value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_DOWN)


def numrow(obj: Any) -> int | None:
    try:
        return int(Decimal(str(val(obj))))
    except Exception:
        return None


def normalized_date(value: Any) -> str | None:
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if value is None:
        return None
    text = str(value).strip()
    if len(text) >= 10:
        return text[:10]
    return text


def to_datetime(date_value: Any, time_value: Any) -> datetime | None:
    day = normalized_date(date_value)
    if day is None or time_value is None:
        return None
    if isinstance(time_value, datetime) or hasattr(time_value, "strftime"):
        clock = time_value.strftime("%H:%M:%S")
    else:
        clock = str(time_value).strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(f"{day} {clock}", fmt)
        except ValueError:
            continue
    return None


def cell_source(formula_wb, value_wb, sheet: str, coordinate: str) -> dict[str, Any]:
    formula_value = formula_wb[sheet][coordinate].value
    cached_value = value_wb[sheet][coordinate].value
    formula = formula_value if isinstance(formula_value, str) and formula_value.startswith("=") else None
    literal = None if formula else formula_value
    if isinstance(literal, (int, float, Decimal)):
        literal = str(Decimal(str(literal)))
    if isinstance(cached_value, (int, float, Decimal)):
        cache_text = str(Decimal(str(cached_value)))
        display = dtext(Decimal(str(cached_value)), 4)
    elif cached_value is None:
        cache_text, display = None, None
    else:
        cache_text, display = str(cached_value), str(cached_value)
    return {
        "cell": f"{sheet}!{coordinate}",
        "formula": formula,
        "literal_value": literal,
        "cached_value": cache_text,
        "display_4dp": display,
    }


def alias_rows(alias_map: dict[str, Any]) -> dict[str, int]:
    return {
        str(row["alias"]): int(row["salary_row"])
        for row in alias_map.get("mapping", [])
        if row.get("alias") and row.get("salary_row") is not None
    }


def employees_by_row(reference: dict[str, Any]) -> dict[int, dict[str, Any]]:
    return {
        numrow(employee["salary_row"]): employee
        for employee in reference.get("employees", [])
        if numrow(employee.get("salary_row")) is not None
    }


def july_row_ids(employee: dict[str, Any]) -> set[int]:
    result: set[int] = set()
    evidence = employee.get("transaction_evidence", {})
    refs = evidence.get("raw_july_punch_rows", [])
    if not refs:
        refs = [
            punch for day in employee.get("daily_actual_hours", [])
            for punch in day.get("transaction_punch_rows", [])
        ]
    for item in refs:
        row = numrow(item)
        if row is not None:
            result.add(row)
    return result


def employee_block(ws, row_ids: set[int]) -> tuple[int | None, int | None]:
    if not row_ids:
        return None, None
    first = min(row_ids)
    header_rows = [
        r for r in range(1, first + 1)
        if isinstance(ws.cell(r, 1).value, str) and ws.cell(r, 1).value.strip().startswith("Employee:")
    ]
    if not header_rows:
        return None, None
    start = header_rows[-1]
    end = ws.max_row
    for r in range(first + 1, ws.max_row + 1):
        value = ws.cell(r, 1).value
        if isinstance(value, str) and value.strip().startswith("Employee:"):
            end = r - 1
            break
    return start, end


def read_event(ws, row: int) -> dict[str, Any] | None:
    dt = to_datetime(ws.cell(row, 1).value, ws.cell(row, 2).value)
    state_raw = ws.cell(row, 3).value
    if dt is None or state_raw is None:
        return None
    state_label = str(state_raw).strip()
    low = state_label.lower()
    state = "IN" if low in ("check in", "in", "checkin") else (
        "OUT" if low in ("check out", "out", "checkout") else state_label
    )
    return {
        "source_row": row,
        "date": dt.strftime("%Y-%m-%d"),
        "time": dt.strftime("%H:%M"),
        "timestamp": dt,
        "state": state,
        "device": str(ws.cell(row, 9).value).strip() if ws.cell(row, 9).value is not None else None,
        "data_source": str(ws.cell(row, 10).value).strip() if ws.cell(row, 10).value is not None else None,
    }


def alias_events(alias: str, employee: dict[str, Any], ws) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rows = july_row_ids(employee)
    selected = set(rows)
    aug1_rows: set[int] = set()
    block_start, block_end = employee_block(ws, rows)
    if block_start is not None and block_end is not None:
        for row in range(block_start + 1, block_end + 1):
            if normalized_date(ws.cell(row, 1).value) == AUGUST_1 and read_event(ws, row):
                aug1_rows.add(row)
    selected.update(aug1_rows)
    events = []
    for row in sorted(selected):
        event = read_event(ws, row)
        if event and (event["date"].startswith("2026-07-") or event["date"] == AUGUST_1):
            events.append(event)
    events.sort(key=lambda x: (x["timestamp"], x["source_row"]))
    return events, {
        "july_source_rows": len(rows),
        "august_1_boundary_rows": len(aug1_rows),
        "block_found": block_start is not None,
    }


def clean_and_pair(events: list[dict[str, Any]]) -> dict[str, Any]:
    kept: list[dict[str, Any]] = []
    collapsed: list[dict[str, Any]] = []
    for src in events:
        event = dict(src)
        duplicate_row = None
        for old in reversed(kept):
            if event["timestamp"] - old["timestamp"] > timedelta(minutes=3):
                break
            if event["state"] == old["state"]:
                duplicate_row = old["source_row"]
                break
        if duplicate_row is None:
            event["cleaning_action"] = "kept"
            event["duplicate_of_row"] = None
            kept.append(event)
        else:
            event["cleaning_action"] = "collapsed_duplicate"
            event["duplicate_of_row"] = duplicate_row
            collapsed.append(event)

    pending: list[dict[str, Any]] = []
    pairs: list[dict[str, Any]] = []
    residues: list[dict[str, Any]] = []
    for event in kept:
        if event["state"] == "IN":
            pending.append(event)
            continue
        if event["state"] != "OUT":
            residues.append({**event, "review_item": "unrecognized_punch_state"})
            continue
        if not pending:
            residues.append({**event, "review_item": "orphan_out"})
            continue
        plausible = [
            item for item in pending
            if timedelta(0) < event["timestamp"] - item["timestamp"] <= timedelta(hours=20)
        ]
        selected = plausible[0] if plausible else pending[0]
        duration = int((event["timestamp"] - selected["timestamp"]).total_seconds())
        pairs.append({
            "in_row": selected["source_row"],
            "out_row": event["source_row"],
            "entry_date": selected["date"],
            "in_time": selected["time"],
            "out_date": event["date"],
            "out_time": event["time"],
            "duration_seconds": duration,
            "duration_hours": htext(duration),
            "pair_flag": None if plausible else "over_20h_span",
        })
        for item in pending:
            if item["source_row"] != selected["source_row"]:
                residues.append({**item, "review_item": "unpaired_punch"})
        pending = []
    for item in pending:
        residues.append({**item, "review_item": "unpaired_punch"})
    return {
        "events": events,
        "kept_events": kept,
        "collapsed_events": collapsed,
        "pairs": pairs,
        "residues": residues,
    }


def pattern_day(reference: dict[str, Any], employee: dict[str, Any], index: int) -> tuple[Decimal, dict[str, Any]]:
    code = str(val(employee.get("pattern_code")))
    pattern = reference.get("patterns", {}).get(code, {})
    days = pattern.get("daily_required_hours", [])
    if index >= len(days):
        return Decimal("0"), {}
    entry = days[index]
    return dec(val(entry)), entry


def typed_day(value_wb, formula_wb, row: int, index: int) -> tuple[Decimal, Any, str, str | None]:
    coord = f"{get_column_letter(6 + index)}{row}"
    raw = value_wb["SALARY"][coord].value
    formula = formula_wb["SALARY"][coord].value
    return dec(raw), raw, coord, formula if isinstance(formula, str) and formula.startswith("=") else None


def leave_day(employee: dict[str, Any], index: int) -> tuple[Decimal, str | None]:
    daily = employee.get("annual_leave", {}).get("daily_hours", [])
    if index >= len(daily):
        return Decimal("0"), None
    item = daily[index]
    source = item.get("source", {})
    coord = f'{source.get("column")}{source.get("row")}' if source else None
    return dec(val(item)), coord


def build_days(reference, employee, row, formula_wb, value_wb, pairing):
    raw_by_date: dict[str, int] = defaultdict(int)
    pair_by_date: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for pair in pairing["pairs"]:
        if pair["entry_date"].startswith("2026-07-"):
            raw_by_date[pair["entry_date"]] += pair["duration_seconds"]
            pair_by_date[pair["entry_date"]].append(pair)
    residues_by_date: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in pairing["residues"]:
        if item["date"].startswith("2026-07-"):
            residues_by_date[item["date"]].append(item)
    clean_by_row = {x["source_row"]: x for x in pairing["kept_events"] + pairing["collapsed_events"]}
    residue_by_row = {x["source_row"]: x for x in pairing["residues"]}

    result = []
    for index in range(JULY_DAYS):
        day = index + 1
        date = f"2026-07-{day:02d}"
        roster, pentry = pattern_day(reference, employee, index)
        typed, typed_raw, typed_coord, typed_formula = typed_day(value_wb, formula_wb, row, index)
        leave, leave_coord = leave_day(employee, index)
        raw_seconds = raw_by_date.get(date, 0)
        roster_seconds = int(roster * Decimal(HOUR_SECONDS))
        if roster_seconds:
            basic = min(raw_seconds, roster_seconds)
            overtime = max(raw_seconds - roster_seconds, 0)
            rest = 0
            window = "06:00-18:00"
            window_note = (
                "6-hour boundary day; monthly pattern stores hours but not the 06:00-12:00 versus 12:00-18:00 half-window"
                if roster == Decimal("6") else "12-hour morning shift window"
            )
            shortfall = max(roster_seconds - basic, 0)
        else:
            basic, overtime, rest = 0, 0, raw_seconds
            window, window_note, shortfall = None, None, 0
        gate_off = date < OT_GATE_FROM
        auth_ot = overtime if gate_off else 0
        unauth_ot = overtime - auth_ot
        events = []
        for src in pairing["events"]:
            if src["date"] != date:
                continue
            cleaned = clean_by_row.get(src["source_row"], src)
            residue = residue_by_row.get(src["source_row"])
            if cleaned.get("cleaning_action") == "collapsed_duplicate":
                disposition = f'collapsed_duplicate_of_row_{cleaned["duplicate_of_row"]}'
            elif residue:
                disposition = residue["review_item"]
            else:
                disposition = "kept"
            events.append({
                "transaction_row": src["source_row"],
                "time": src["time"],
                "direction": src["state"],
                "device": src["device"],
                "data_source": src["data_source"],
                "disposition": disposition,
            })
        events.sort(key=lambda x: (x["time"], x["transaction_row"]))
        residues = residues_by_date.get(date, [])
        leave_seconds = int(leave * Decimal(HOUR_SECONDS))
        shortfall_after_leave = max(shortfall - min(leave_seconds, roster_seconds), 0)
        mismatch = typed * Decimal(HOUR_SECONDS) != Decimal(raw_seconds)
        quarter_seconds = ((raw_seconds + 450) // 900) * 900
        quarter_match = mismatch and typed * Decimal(HOUR_SECONDS) == Decimal(quarter_seconds)
        if not mismatch:
            classification, secondary = "matches_raw_or_zero", []
        elif residues:
            classification = "punch_anomaly"
            secondary = []
            if roster_seconds and raw_seconds > roster_seconds and typed == roster:
                secondary.append("roster_capped")
                if quarter_match:
                    secondary.append("rounding_candidate")
            elif typed != roster:
                secondary.append("rounding" if quarter_match else "manual_adjustment")
        elif roster_seconds and raw_seconds > roster_seconds and typed == roster:
            classification, secondary = "roster_capped", []
            if quarter_match:
                secondary.append("rounding_candidate")
        elif quarter_match:
            classification, secondary = "rounding", []
        else:
            classification, secondary = "manual_adjustment", []

        if residues:
            if roster_seconds and raw_seconds > roster_seconds and typed == roster:
                note = "Excel equals the roster cap although the valid pair is longer; the extra IN is queued and adds no time."
            else:
                uplift_minutes = (typed * Decimal(HOUR_SECONDS) - Decimal(raw_seconds)) / Decimal(60)
                note = f"The valid oldest-IN pair is {htext(raw_seconds)} h; Excel types {dtext(typed, 4)} h ({dtext(uplift_minutes, 2)} min more). The newer IN is queued and adds no time; the reason for the uplift is unknown."
        elif roster_seconds and raw_seconds == 0 and leave_seconds:
            note = "No attendance pair, no punch residue to queue, and no work hours are fabricated. Excel leave equals the entire roster day; approval is not shown. Absent approved leave, the finished workday is a readiness blocker."
        elif roster_seconds and raw_seconds == 0:
            note = "No attendance pair; no hours are fabricated; absent approved leave, a finished workday blocks readiness."
        elif roster_seconds == 0 and raw_seconds == 0:
            note = "Rest day; no punches."
        elif overtime:
            note = "Exact duration exceeds roster; July pre-gate OT is treated as authorized."
        elif shortfall:
            note = "Actual pair is shorter than roster; grace adds no time."
        else:
            note = "Paired and classified."
        if quarter_match:
            note += " The historical nearest-quarter half-up candidate reproduces the typed value; no active effective-dated rounding setting is evidenced, so current expected time remains exact."

        psource = pentry.get("source", {})
        result.append({
            "date": date,
            "roster": {
                "day_kind": "work" if roster_seconds else "rest",
                "pattern_code": str(val(employee.get("pattern_code"))),
                "pattern_name": str(val(employee.get("pattern_name"))),
                "required_hours": dtext(roster, 4),
                "pattern_source_cell": f'SALARY!{psource.get("column")}{psource.get("row")}' if psource else None,
                "window": window,
                "window_note": window_note,
            },
            "raw_punches": events,
            "excel_typed_hours": {
                "cell": f"SALARY!{typed_coord}",
                "value": None if typed_raw is None else dtext(typed, 4),
                "formula": typed_formula,
            },
            "excel_annual_leave_hours": {
                "cell": f"Annual!{leave_coord}" if leave_coord else None,
                "hours": dtext(leave, 4),
            },
            "pairs": pair_by_date.get(date, []),
            "raw_paired_seconds": raw_seconds,
            "raw_paired_hours": htext(raw_seconds),
            "expected_payable_seconds_exact": raw_seconds,
            "expected_payable_hours_exact": htext(raw_seconds),
            "expected_basic_seconds": basic,
            "expected_basic_hours": htext(basic),
            "expected_overtime_seconds": overtime,
            "expected_overtime_hours": htext(overtime),
            "overtime_gate": "off_historical_all_authorized" if gate_off else "gate_on",
            "authorized_overtime_seconds": auth_ot,
            "authorized_overtime_hours": htext(auth_ot),
            "unauthorized_overtime_seconds": unauth_ot,
            "unauthorized_overtime_hours": htext(unauth_ot),
            "unpaid_overtime_seconds": unauth_ot,
            "rest_day_work_seconds": rest,
            "roster_shortfall_seconds_before_leave": shortfall,
            "roster_shortfall_hours_before_leave": htext(shortfall),
            "roster_shortfall_seconds_after_recorded_leave": shortfall_after_leave,
            "roster_shortfall_hours_after_recorded_leave": htext(shortfall_after_leave),
            "unpaired_or_orphan_punches": [
                {"row": x["source_row"], "time": x["time"], "direction": x["state"], "review_item": x["review_item"]}
                for x in residues
            ],
            "excel_vs_raw": {
                "mismatch": mismatch,
                "classification": classification,
                "secondary_classifications": secondary,
                "nearest_quarter_half_up_candidate_match": quarter_match,
                "typed_minus_raw_hours": dtext(typed - Decimal(raw_seconds) / Decimal(HOUR_SECONDS), 6),
                "note": note,
            },
            "rules_applied": ["R1", "R2", "R3", "R4", "R5", "R6", "R7"],
        })
    return result


def typed_seconds_for_cohort(value_wb, salary_row: int, index: int) -> Decimal:
    coord = f"{get_column_letter(6 + index)}{salary_row}"
    return dec(value_wb["SALARY"][coord].value) * Decimal(HOUR_SECONDS)


def rounding_test(aliases, row_map, by_row, reference, value_wb, transaction_ws):
    detail = []
    for alias in aliases:
        row = row_map.get(alias)
        employee = by_row.get(row) if row is not None else None
        if employee is None:
            continue
        events, edge = alias_events(alias, employee, transaction_ws)
        pairing = clean_and_pair(events)
        raw_by_date: dict[str, int] = defaultdict(int)
        for pair in pairing["pairs"]:
            if pair["entry_date"].startswith("2026-07-"):
                raw_by_date[pair["entry_date"]] += pair["duration_seconds"]
        mismatch_dates, matches, with_pair = [], [], []
        for index in range(JULY_DAYS):
            day = index + 1
            date = f"2026-07-{day:02d}"
            raw = raw_by_date.get(date, 0)
            typed = typed_seconds_for_cohort(value_wb, row, index)
            if typed == Decimal(raw):
                continue
            mismatch_dates.append(date)
            if raw:
                with_pair.append(date)
            rounded = ((raw + 450) // 900) * 900
            if typed == Decimal(rounded):
                matches.append(date)
        detail.append({
            "alias": alias,
            "mismatch_dates": mismatch_dates,
            "mismatch_date_count": len(mismatch_dates),
            "mismatch_dates_with_paired_duration": len(with_pair),
            "nearest_quarter_half_up_match_dates": matches,
            "nearest_quarter_half_up_match_count": len(matches),
            "august_1_boundary_punches_used_for_july31": edge["august_1_boundary_rows"],
        })
    e20 = next((x for x in detail if x["alias"] == "E20"), None)
    other = [x for x in detail if x["alias"] != "E20"]
    total_mismatch = sum(x["mismatch_date_count"] for x in detail)
    total_matches = sum(x["nearest_quarter_half_up_match_count"] for x in detail)
    return {
        "candidate": "nearest quarter hour, symmetric half-up",
        "candidate_status": "historical OD-6 behavior; not the current default",
        "current_default": "exact punch-derived seconds",
        "comparison_scope": "E20 plus the ten aliases in ui-cohort.json; July 31 pairing includes August 1 events from that alias's source employee block",
        "e20": e20,
        "other_ui_aliases": other,
        "cohort_totals_including_e20": {
            "alias_count": len(detail),
            "mismatch_date_count": total_mismatch,
            "nearest_quarter_half_up_exact_matches": total_matches,
            "explanation_rate_percent": dtext(Decimal(100) * Decimal(total_matches) / Decimal(total_mismatch), 2) if total_mismatch else "0.00",
            "august_1_boundary_punches_used": sum(x["august_1_boundary_punches_used_for_july31"] for x in detail),
        },
        "other_ui_alias_totals": {
            "alias_count": len(other),
            "mismatch_date_count": sum(x["mismatch_date_count"] for x in other),
            "nearest_quarter_half_up_exact_matches": sum(x["nearest_quarter_half_up_match_count"] for x in other),
            "aliases_with_any_exact_match": sum(x["nearest_quarter_half_up_match_count"] > 0 for x in other),
        },
    }


def citations():
    return {
        "R1": {"rule": "A1 morning shift type is 06:00-18:00 with a 12:00 handover; 6-hour boundary days are generated.",
               "citations": [{"file": "docs/phases/phase-2-rostering/spec.md", "lines": "7-16, 182-216"}, {"file": "docs/PRD.md", "lines": "353-379"}]},
        "R2": {"rule": "Required hours are summed from work pattern days; rest contributes zero.",
               "citations": [{"file": "docs/phases/phase-2-rostering/spec.md", "lines": "262-288"}]},
        "R3": {"rule": "Same-state punches within 3 minutes collapse to the earlier kept event; residue remains in review.",
               "citations": [{"file": "docs/phases/phase-3-attendance/spec.md", "lines": "282-295"}]},
        "R4": {"rule": "Sort punches by timestamp; pair OUT to oldest pending IN within 20 h; queue displaced/unpaired events; date to IN in Asia/Amman.",
               "citations": [{"file": "docs/phases/phase-3-attendance/spec.md", "lines": "297-317, 346"}, {"file": "docs/requirements.md", "lines": "299-300"}]},
        "R5": {"rule": "Payable time is exact punch-derived seconds by default; grace adds no seconds; rounding only by explicit setting.",
               "citations": [{"file": "docs/phases/phase-3-attendance/spec.md", "lines": "366-380"}, {"file": "docs/requirements.md", "lines": "164-165"}, {"file": "docs/phases/DECISIONS.md", "lines": "965"}, {"file": "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/owner-rulings-2026-10-05.md", "lines": "3-9"}]},
        "R6": {"rule": "Workday basic=min(actual,roster), OT=max(actual-roster,0); classes reconcile to actual.",
               "citations": [{"file": "docs/requirements.md", "lines": "167-183"}]},
        "R7": {"rule": "OT gate starts 2026-08-01; July is pre-gate and all OT is authorized. Shifts OT multiplier is 1.25; premium denominator defaults to basic denominator.",
               "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "50, 288"}, {"file": "docs/phases/phase-3-attendance/spec.md", "lines": "426-432"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "361-368, 445-455"}, {"file": "docs/requirements.md", "lines": "178-183, 331"}]},
        "R8": {"rule": "Leave balance is in days; one day equals that date's roster hours; leave pay is a separate line of roster hours × basic hourly rate × configured tier percent. Phosphate's configured annual tier is not stated.",
               "citations": [{"file": "docs/requirements.md", "lines": "313-317"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "503-510"}, {"file": "docs/PRD.md", "lines": "1761-1784"}]},
        "R9": {"rule": "SS uses enrollment, registered wage and employment-type qualifying days; shifts are monthly except first month below 16 qualifying days; employee share 7.5%.",
               "citations": [{"file": "docs/requirements.md", "lines": "306-311"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "524-556"}, {"file": "docs/phases/DECISIONS.md", "lines": "17"}]},
        "R10": {"rule": "DD-5 leaves tax brackets/exemptions unconfirmed. An empty bracket set halts unless the profile explicitly sets applies=false; the payroll spec says corpus profiles use that unconfirmed exemption. The owner excluded tax from this comparison.",
                "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "15"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "558-560"}, {"file": "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/owner-rulings-2026-10-05.md", "lines": "9"}]},
        "R11": {"rule": "Advance recovery is voucher/ledger-backed; penalty is a distinct line; deviations need a reasoned logged override.",
                "citations": [{"file": "docs/phases/phase-5-payroll/spec.md", "lines": "106-110, 566-583"}, {"file": "docs/requirements.md", "lines": "234, 319, 323"}]},
        "R12": {"rule": "Payroll line amounts truncate at 4 decimals; bank payable truncates net at 2 decimals.",
                "citations": [{"file": "docs/phases/phase-5-payroll/spec.md", "lines": "73-75, 115-120"}, {"file": "docs/requirements.md", "lines": "230, 320"}]},
        "R13": {"rule": "Finished workday missing attendance and known person-linked pairing holds block attendance readiness.",
                "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "950-953"}]},
        "R14": {"rule": "The historical quarter-hour default is superseded; current default is exact time. Nearest-quarter is diagnostic only.",
                "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "965"}, {"file": "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/owner-rulings-2026-10-05.md", "lines": "3-9"}]},
    }


def component(name, excel, expected, formula, verdict, explanation, refs, conditional=False):
    return {
        "component": name, "excel": excel, "rules_expected_value": expected,
        "rules_expected_formula": formula, "verdict": verdict,
        "conditional": conditional, "explanation": explanation, "rule_refs": refs,
    }


def build_components(fw, vw, attendance_summary):
    salary = Decimal("780.1000")
    req = Decimal("168.0000")
    basic_seconds = Decimal(attendance_summary["basic_seconds"])
    auth_ot_seconds = Decimal(attendance_summary["authorized_overtime_seconds"])
    leave_hours = Decimal("18")
    basic_exact = basic_seconds * salary / (Decimal(HOUR_SECONDS) * req)
    basic_line = trunc(basic_exact)
    ot_exact = Decimal(auth_ot_seconds) * salary * OT_MULTIPLIER / (Decimal(HOUR_SECONDS) * req)
    ot_line = trunc(ot_exact)
    leave_exact = leave_hours * salary / req
    leave_line = trunc(leave_exact)
    leave_70_line = trunc(leave_exact * Decimal("0.70"))
    excel_leave_amount = dec(vw["SALARY"]["BH46"].value)
    gross = basic_line + ot_line + leave_line
    ss_if_salary_base_and_covered = trunc(salary * SS_RATE)
    net = gross - ss_if_salary_base_and_covered
    bank = net.quantize(Decimal("0.01"), rounding=ROUND_DOWN)

    def c(sheet, coord):
        return cell_source(fw, vw, sheet, coord)

    terms = []
    for col in range(37, 68):  # AK:BO, all 21 summand cells
        coord = f"{get_column_letter(col)}21"
        value = vw["الدوام"][coord].value
        if value is not None and dec(value) != 0:
            formula = fw["الدوام"][coord].value
            terms.append({
                "cell": f"الدوام!{coord}",
                "value": dtext(dec(value), 4),
                "formula": formula if isinstance(formula, str) and formula.startswith("=") else None,
            })

    items = [
        component("basic", [c("SALARY", "AV46"), c("SALARY", "AM46"), c("SALARY", "AL46")],
                  dtext(basic_line), f"truncate4({htext(basic_seconds)} × 780.1000 / 168)",
                  "excel_differs", "The shifts denominator remains 168 hours. Leave does not reduce this denominator or join worked basic hours: approved leave is a separate roster-hours × rate × tier line. Excel uses typed 143.5 hours; exact pair seconds capped at roster produce 141.416667 basic hours.",
                  ["R5", "R6", "R12"]),
        component("overtime", [c("SALARY", "AW46"), c("SALARY", "AN46"), c("الدوام", "CW21")],
                  dtext(ot_line), f"truncate4({htext(auth_ot_seconds)} × 780.1000 / 168 × 1.25)",
                  "excel_differs", "Exact excess is 34 minutes (0.566667 h). July is pre-gate and OT is authorized. Excel has zero OT hours and its shifts OT formula uses salary/248, while the written premium denominator defaults to 168.",
                  ["R6", "R7", "R12"]),
        component("annual_leave_pay", [c("SALARY", "BH46"), c("SALARY", "BG46"), c("Annual", "AL21")],
                  f"variable; at 100% = {dtext(leave_line)}; at 70% = {dtext(leave_70_line)}",
                  "truncate4(18 roster leave hours × 780.1000 / 168 × configured tier percentage)",
                  "rule_missing/ambiguous", "Written shifts basic hourly rate is 780.1000/168 = 4.64345238 JD/hour, not salary/240. At 100%, 18 h pays 83.5821; at 70%, it pays 58.5075, exactly the Excel amount. Excel's formula uses /240, but the Phosphate annual tier and approved request are absent, so the amount verdict is unresolved.",
                  ["R8", "R12"], True),
        component("sick_leave_pay", [c("SALARY", "BF46"), c("SALARY", "BE46"), c("Sick", "AI21")],
                  "0.0000", "0 sick hours × configured tier rate", "excel_matches_rules",
                  "No sick leave is recorded; Excel sick pay is zero.", ["R8"]),
        component("allowances", [c("SALARY", "BC46"), c("SALARY", "BA46"), c("SALARY", "BB46")],
                  "0.0000", "zero site/personal allowance inputs", "excel_matches_rules",
                  "The source allowance total is zero.", ["R11"]),
        component("social_security", [c("SALARY", "BJ46"), c("SALARY", "C46")],
                  f"conditional: {dtext(ss_if_salary_base_and_covered)} if covered and C46 is registered wage",
                  "conditional: truncate4(registered wage × 7.5%); if enrolled, not first month (or first month with ≥16 qualifying days), and registered wage=C46: 58.5075; first month with 14 qualifying attendance days: 0",
                  "rule_missing/ambiguous",
                  "Excel uses 7.5% of C46, but written rules use registered wage and enrollment. شفتات is treated as monthly-salaried: covered regardless of days except the first month, which requires 16 qualifying days. E20 has 14 paired attendance dates; hire date, enrollment and registered wage are absent, so the applicable branch cannot be selected. COUNT(F46:AI46)>=8 is not the written qualifier.",
                  ["R9", "R12"], True),
        component("income_tax", [],
                  "0.0000/no line if the corpus profile's unconfirmed applies=false governs; otherwise indeterminate and an empty bracket set halts",
                  "applies=false → no line; otherwise taxable base per effective definition and 2026 bracket schedule, or halt if brackets are empty",
                  "rule_missing/ambiguous",
                  "The workbook has no tax line. The written payroll spec says corpus profiles mark applies=false, but labels that profile value unconfirmed; DD-5 also leaves brackets/exemptions unconfirmed. Without E20's effective Phosphate profile and confirmed schedule, whether July gross is legally taxable is unresolved. The owner excludes tax from this comparison.",
                  ["R10"]),
        component("other_deduction_102", [c("SALARY", "BM46")],
                  "not determinable; 102.0000 is unsubstantiated",
                  "no rules-based amount until classified and supported; BR-16 requires a reasoned logged override",
                  "rule_missing/ambiguous",
                  "BM46 is literal 102, without label/formula. E20 reference has no advance grants/recoveries and a zero remaining balance. Penalty, loan, uniform or other recovery has no support in allowed evidence.",
                  ["R11"], True),
        component("gross", [c("SALARY", "BI46")], f"variable; at 100% annual tier = {dtext(gross)}",
                  "truncate4(basic exact payable × 780.1000/168) + truncate4(authorized OT × 780.1000/168 × 1.25) + truncate4(18 × 780.1000/168 × annual tier)",
                  "rule_missing/ambiguous",
                  "At a 100% annual tier, conditional gross is 743.5327. The tier is not supplied; a 70% tier would make the Excel leave amount match, so the final gross comparison needs that configuration.",
                  ["R6", "R7", "R8", "R12"], True),
        component("total_deductions", [c("SALARY", "BN46"), c("SALARY", "BJ46"), c("SALARY", "BK46"), c("SALARY", "BL46"), c("SALARY", "BM46")],
                  f"conditional; SS {dtext(ss_if_salary_base_and_covered)} only if covered and C46 is registered wage; advance 0; 102 and tax unresolved",
                  "conditional supported deductions: SS 58.5075 only; advance 0; omit undocumented 102; tax unresolved",
                  "rule_missing/ambiguous",
                  "Excel includes SS 58.5075 plus unlabelled 102. SS itself depends on missing employee attributes.",
                  ["R9", "R10", "R11", "R12"], True),
        component("net", [c("SALARY", "BO46")], f"conditional at 100% annual tier and SS assumptions: {dtext(net)}",
                  "conditional net = 743.5327 − SS 58.5075 = 685.0252; excludes tax and unsupported 102",
                  "rule_missing/ambiguous",
                  "Final net cannot be determined until leave tier, SS attributes, tax applicability and the 102 deduction are resolved.",
                  ["R9", "R10", "R11", "R12"], True),
        component("bank_rounding", [c("SALARY", "BQ46"), c("SALARY", "BO46")],
                  f"conditional at 100% annual tier and SS assumptions: TRUNC({dtext(net)},2) = {dtext(bank, 2)}",
                  "TRUNC(final net, 2); amount cannot be finalized while leave tier, SS, tax and 102 are unresolved",
                  "rule_missing/ambiguous",
                  "Excel's TRUNC(net,2) method is correct. The expected payout amount is conditional: under the 100% leave-tier scenario and SS assumption it is 685.02, but upstream unresolved items prevent a final amount.",
                  ["R12"], True),
    ]
    support = {
        "salary": "780.1000",
        "required_hours": "168.0000",
        "typed_hours_total": "143.5000",
        "expected_basic_seconds": int(basic_seconds),
        "expected_basic_hours": htext(int(basic_seconds)),
        "authorized_overtime_seconds": int(auth_ot_seconds),
        "authorized_overtime_hours": htext(int(auth_ot_seconds)),
        "annual_leave_hours": "18.0000",
        "shifts_basic_hourly_rate": dtext(salary / req, 8),
        "annual_leave_hours_outside_worked_basic_hours": True,
        "annual_leave_pay_at_100_percent": dtext(leave_line),
        "annual_leave_pay_at_70_percent": dtext(leave_70_line),
        "excel_annual_leave_amount_matches_70_percent_scenario": excel_leave_amount == leave_70_line,
        "basic_line_exact_before_truncation": dtext(basic_exact, 10),
        "basic_line_truncate4": dtext(basic_line),
        "overtime_line_exact_before_truncation": dtext(ot_exact, 10),
        "overtime_line_truncate4": dtext(ot_line),
        "gross_at_100_percent_leave_tier": dtext(gross),
        "ss_if_salary_is_registered_wage_and_covered": dtext(ss_if_salary_base_and_covered),
        "provisional_net_excluding_tax_and_unlabelled_102": dtext(net),
        "provisional_bank_trunc2": dtext(bank, 2),
        "conditional_assumptions": [
            "E20 is overtime eligible under the written default; no override appears in the workbook.",
            "Annual leave scenarios are conditional; Phosphate's effective annual tier is not in allowed evidence.",
            "E20 is SS enrolled, July qualifies, and registered wage equals SALARY!C46; these are not in the workbook.",
            "Tax is omitted only for this comparison under the owner ruling; this does not establish zero tax.",
            "Unlabelled SALARY!BM46 amount 102 is excluded until documented and classified.",
        ],
        "source_143_5_reconciliation": {
            "SALARY!AK46": {"formula": "=SUM(F46:AJ46)", "value": "143.5000"},
            "SALARY!AM46": {"formula": "=الدوام!BP21", "value": "143.5000"},
            "الدوام!BP21": {"formula": "=SUM(AK21:BO21)", "value": "143.5000"},
            "الدوام!BP21_nonzero_summands": terms,
        },
        "annual_leave_sources": {
            ref: c(sheet, coord)
            for ref, sheet, coord in [
                ("SALARY!BG46", "SALARY", "BG46"), ("Annual!AI21", "Annual", "AI21"),
                ("Annual!AL21", "Annual", "AL21"), ("Annual!H21", "Annual", "H21"),
                ("Annual!I21", "Annual", "I21"),
            ]
        },
    }
    return items, support


def source_formulas(fw, vw):
    locations = [
        ("SALARY", "C46"), ("SALARY", "E46"), ("SALARY", "AU46"),
        ("SALARY", "AK46"), ("SALARY", "AL46"), ("SALARY", "AM46"), ("SALARY", "AN46"),
        ("SALARY", "AV46"), ("SALARY", "AW46"), ("SALARY", "BC46"), ("SALARY", "BF46"),
        ("SALARY", "BG46"), ("SALARY", "BH46"), ("SALARY", "BI46"), ("SALARY", "BJ46"),
        ("SALARY", "BK46"), ("SALARY", "BL46"), ("SALARY", "BM46"), ("SALARY", "BN46"),
        ("SALARY", "BO46"), ("SALARY", "BQ46"), ("الدوام", "BP21"), ("الدوام", "CW21"),
        ("Annual", "AI21"), ("Annual", "AL21"), ("Sick", "AI21"), ("السلف", "AG22"),
    ]
    return {f"{s}!{coord}": cell_source(fw, vw, s, coord) for s, coord in locations}


def questions():
    return [
        {"question": "What is E20's approved July annual leave request and annual leave tier percentage?",
         "evidence_needed": "Dated request and approval status, balance in days, and effective Phosphate annual tier schedule. The written hourly rate is 780.1000/168 = 4.64345238; 18 h pays 83.5821 at 100%, while 70% yields the Excel 58.5075. Workbook records Jul 5 6 h and Jul 6 12 h but no approval/tier."},
        {"question": "Can a 6-hour annual leave day on Jul 5 coexist with worked attendance, and how is partial-day leave recorded?",
         "evidence_needed": "Phosphate leave policy plus an approved request showing whether Jul 5's 6 h is the whole 6-hour roster day or a partial interval. The written rule makes 6 h one full leave day on this roster date, but does not specify same-day work plus partial leave; worked time needs its own IN/OUT evidence."},
        {"question": "What explains the unpaired IN punches on Jul 10, Jul 12 and Jul 23, and the other typed-hour differences?",
         "evidence_needed": "Supervisor timecard correction or reasoned attendance override with intended pairing/hours, approver, date and reason. Confirm Jul 19 typed 6 h versus 12:39-17:51; Jul 12 typed 3 h versus the 05:35-08:13 pair plus an unpaired 05:40 IN; and whether the other typed values were manual corrections."},
        {"question": "Was an explicit rounding policy configured for Phosphate in July 2026?",
         "evidence_needed": "Approved site/department/profile setting with effective dates. Without it, PD-697 requires exact punch seconds."},
        {"question": "Is E20 SS enrolled, what registered wage applies, and was July the first employment month?",
         "evidence_needed": "Employee master hire date, enrollment flag and effective-dated registered wage."},
        {"question": "Does the Phosphate profile set income_tax.applies=false for E20's July 2026 period, and is July gross taxable under the confirmed 2026 base/brackets?",
         "evidence_needed": "Effective-dated Phosphate tax profile (applies flag and taxable_base_definition) plus the accountant's confirmed 2026 brackets/exemptions. DD-5 and the corpus exemption are marked unconfirmed; the owner ruling excludes tax only from this comparison."},
        {"question": "What is the 102 deduction in SALARY!BM46?",
         "evidence_needed": "Name the payslip category and provide its support: advance—approved disbursement voucher and posted installment; penalty—approved incident/penalty record with reason and amount; loan—signed agreement, repayment schedule and balance ledger; uniform—issue acknowledgment, signed recovery terms and balance; other adjustment—named category and reasoned, approved override."},
        {"question": "Does E20 have a contract override disabling overtime eligibility?",
         "evidence_needed": "Effective-dated contract flag and approval; written default is eligible but workbook has no flag."},
        {"question": "Which half-window applies to each 6-hour A1 boundary date?",
         "evidence_needed": "Dated approved roster/cycle assignment identifying 06:00-12:00 or 12:00-18:00 for Jul 5, 12, 19 and 26."},
    ]


def gaps():
    return [
        {"issue": "Exact 6-hour boundary sub-window is absent from the dated monthly hour pattern.",
         "status": "detail missing; 06:00-18:00 shift type is clear",
         "citations": [{"file": "docs/phases/phase-2-rostering/spec.md", "lines": "7-16, 182-216"}, {"file": "docs/PRD.md", "lines": "374-379"}]},
        {"issue": "Phosphate annual leave tier percentage is not in the allowed source evidence.",
         "status": "formula is clear; employee/site/month numeric percentage is not",
         "citations": [{"file": "docs/requirements.md", "lines": "313-317"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "503-510"}, {"file": "docs/PRD.md", "lines": "1761-1784"}]},
        {"issue": "Partial-day leave plus worked time on one roster date is not specified.",
         "status": "missing business rule; E20 has no punches on Jul 5",
         "citations": [{"file": "docs/requirements.md", "lines": "224-225, 313-317"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "192-198, 503-510"}]},
        {"issue": "SS cannot be finalized from this workbook.",
         "status": "hire date, enrollment and registered wage are missing",
         "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "15-17"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "524-556"}]},
        {"issue": "Income tax has no determinate numeric value in the permitted written corpus.",
         "status": "DD-5 brackets/exemptions and corpus-profile applies=false are both unconfirmed; E20's effective tax profile is not in the workbook",
         "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "15"}, {"file": "docs/phases/phase-5-payroll/spec.md", "lines": "558-560"}, {"file": "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/owner-rulings-2026-10-05.md", "lines": "9"}]},
        {"issue": "The 102 other deduction is an unexplained constant, not a written rule.",
         "status": "no supported amount/category until evidence is produced",
         "citations": [{"file": "docs/phases/phase-5-payroll/spec.md", "lines": "106-110, 566-583"}, {"file": "docs/requirements.md", "lines": "319, 323"}]},
        {"issue": "Historical nearest-quarter rounding was superseded by no rounding default.",
         "status": "superseded rather than contradictory on current main",
         "citations": [{"file": "docs/phases/DECISIONS.md", "lines": "965"}, {"file": "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/owner-rulings-2026-10-05.md", "lines": "3-9"}]},
    ]


def md_link(citation):
    file = citation["file"]
    lines = citation["lines"]
    first = lines.split(",")[0].strip().split("-")[0]
    return f'[{file}:{lines}](../../../../{file}#L{first})'


def make_markdown(data):
    refs = data["written_rule_citations"]
    summands = data["payroll_supporting_calculations"]["source_143_5_reconciliation"]["الدوام!BP21_nonzero_summands"]
    summand_text = ", ".join(f'{item["cell"]}={item["value"]}' for item in summands)
    lines = [
        "# E20 independent oracle — Phosphate, July 2026",
        "",
        "Independent calculation from source workbooks, the parsed raw-source reference, alias map, UI-cohort alias list, and written rules. This artifact uses no system, compare, data, report/findings, product-code, or database output. Only alias E20 identifies the subject.",
        "",
        "## Inputs and source reconciliation",
        "",
        "- E20 = SALARY row 46; contract شفتات; salary 780.1000; A1 morning fixed; required hours 168.0000.",
        "- Pattern: SALARY!D4 and F4:AJ4; 06:00-18:00 morning window, 12:00 handover. Six-hour dates are boundary days, but the dated sheet does not specify which 6-hour half-window applies. [R1] [R2]",
        "- SALARY!AK46 = SUM(F46:AJ46) = 143.5000 (F = Jul 1, AJ = Jul 31). SALARY!AM46 = الدوام!BP21; BP21 = SUM(AK21:BO21) = 143.5000. Nonzero الدوام summands: " + summand_text + ".",
        "- Raw source: Transaction_July_2026.xlsx, sheet 20260804, E20 rows 808-840 (33 July events). Device serials are omitted.",
        "- Annual row 21: H21 = 6.0000 on Jul 5; I21 = 12.0000 on Jul 6; total 18.0000 h. Rules store leave balance in days, with each day equal to that date's roster hours. [R8]",
        "",
        "## Written rules applied",
        "",
        "| Ref | Rule applied | Written source |",
        "|---|---|---|",
    ]
    for key, item in refs.items():
        sources = "; ".join(md_link(x) for x in item["citations"])
        lines.append(f'| {key} | {item["rule"]} | {sources} |')

    lines.extend([
        "",
        "## Part A — attendance, all July dates",
        "",
        "Events are sorted by timestamp. Same-state punches within 3 minutes collapse to the earlier event; OUT pairs to the oldest pending IN within 20 hours, and remaining INs are queued. Payable duration is exact integer seconds. Grace adds no time. No E20 pair crosses midnight. [R3] [R4] [R5]",
        "",
        "For شفتات, 168 remains the basic hourly-rate denominator. Actual attendance basic is min(exact pair time, roster); approved annual leave is separate pay using leave-day roster hours × salary/168 × tier. A 6 h leave entry on Jul 5 and a 12 h entry on Jul 6 each equal one full roster day. Same-day work plus partial leave is not specified. [R6] [R8]",
        "",
        "| Date | A1 roster | Raw punches (time, state, device, row) | Excel typed | Excel leave | Exact payable | Basic | OT authorized | Shortfall before leave | Queue / note |",
        "|---|---|---|---:|---:|---:|---:|---:|---:|---|",
    ])
    for day in data["attendance_by_date"]:
        roster = day["roster"]
        if roster["day_kind"] == "rest":
            roster_text = "rest"
        else:
            roster_text = f'work {roster["required_hours"]} h, {roster["window"]}'
            if roster["required_hours"] == "6.0000":
                roster_text += " (6 h boundary; half-window unspecified)"
        punches = day["raw_punches"]
        punch_text = "<br>".join(
            f'{p["time"]} {p["direction"]} / {p["device"]} [row {p["transaction_row"]}; {p["disposition"]}]'
            for p in punches
        ) if punches else "—"
        typed = day["excel_typed_hours"]["value"] or "blank"
        note = day["excel_vs_raw"]["note"]
        if day["unpaired_or_orphan_punches"]:
            residue = ", ".join(
                f'{p["direction"]} row {p["row"]} → {p["review_item"]}'
                for p in day["unpaired_or_orphan_punches"]
            )
            note += " Queue: " + residue + "."
        lines.append(
            f'| {day["date"]} | {roster_text} | {punch_text} | {typed} | '
            f'{day["excel_annual_leave_hours"]["hours"]} | {day["expected_payable_hours_exact"]} | '
            f'{day["expected_basic_hours"]} | {day["authorized_overtime_hours"]} | '
            f'{day["roster_shortfall_hours_before_leave"]} | {note} |'
        )

    s = data["attendance_summary"]
    lines.extend([
        "",
        f'**Totals:** {s["raw_punch_count"]} punches; {s["collapsed_duplicate_count"]} collapsed duplicates; '
        f'{s["paired_shift_count"]} pairs; {s["unpaired_in_count"]} unpaired INs; '
        f'{s["raw_paired_seconds"]} paired seconds = {s["raw_paired_hours"]} h; typed 143.5000 h '
        f'(typed minus raw = 1.516667 h); '
        f'basic {s["basic_hours"]} h; authorized OT {s["authorized_overtime_hours"]} h; '
        f'unauthorized/unpaid OT {s["unauthorized_overtime_hours"]} h; rest/holiday work 0; annual leave 18 h separate.',
        "",
        "**OT gate:** PD-125 sets the gate to 2026-08-01. July ends before the gate; the payroll spec treats all pre-gate OT as authorized. Thus the 34 minutes over roster are payable OT under the written July policy, not unauthorized OT. A contract override disabling overtime eligibility could change payment, but is not in the workbook. [R7]",
        "",
        "**Short days and missing attendance:** Jul 12, 19 and 26 are materially below the 6-hour roster; Jul 7-9, 20, 22, 24 and 25 are fractionally below 12 hours. Early/late punch time stays in the exact pair; basic is capped at roster and excess is OT. Lateness grace can prevent a lateness deduction but never adds hours. Jul 5/6 have no pair and recorded 6/12 h leave; no work hours are fabricated. A finished workday with unresolved missing attendance blocks readiness; the workbook does not prove leave approval. [R5] [R6] [R7] [R8] [R13]",
        "",
        "## Rounding hypothesis check",
        "",
    ])
    rt = data["rounding_test"]
    e20 = rt.get("e20") or {}
    others = rt["other_ui_alias_totals"]
    totals = rt["cohort_totals_including_e20"]
    matches = e20.get("nearest_quarter_half_up_match_dates", [])
    lines.append(
        f'Tested historical nearest-quarter-hour, half-up rounding against {e20.get("mismatch_date_count", 0)} E20 mismatch dates and the ten other UI-cohort aliases. It reproduces '
        f'{e20.get("nearest_quarter_half_up_match_count", 0)}/{e20.get("mismatch_date_count", 0)} E20 dates '
        f'({", ".join(matches) if matches else "none"}), and '
        f'{others["nearest_quarter_half_up_exact_matches"]}/{others["mismatch_date_count"]} mismatch dates among the other aliases '
        f'(at least one match for {others["aliases_with_any_exact_match"]}/10 aliases). Across E20 and the UI cohort it reproduces '
        f'{totals["nearest_quarter_half_up_exact_matches"]}/{totals["mismatch_date_count"]} mismatch dates. '
        'This is not an active rounding policy. The 5 Oct quarter-hour default was superseded by PD-697; absent an explicit effective-dated setting, current expected hours are exact seconds. [R14]'
    )
    lines.extend([
        "",
        "## Part B — payslip components",
        "",
        "Payroll line calculations use four-decimal truncation. Values below are conditional where shown; the available source does not settle the annual leave tier, SS profile, income tax, or the 102 deduction. [R12]",
        "",
        "| Component | Excel value / formula / cells | Rules-expected | Verdict |",
        "|---|---|---|---|",
    ])
    for item in data["payroll_components"]:
        if item["excel"]:
            excel = "<br>".join(
                f'{c["cell"]}={c["display_4dp"] if c["display_4dp"] is not None else c["literal_value"] if c["literal_value"] is not None else "blank"}'
                + (f' ({c["formula"]})' if c["formula"] else "")
                for c in item["excel"]
            )
        else:
            excel = "No tax field/line on the E20 salary row"
        expected = item["rules_expected_value"] or "No numeric value established"
        expected += " — " + item["rules_expected_formula"]
        lines.append(f'| {item["component"]} | {excel} | {expected} | {item["verdict"]}: {item["explanation"]} |')

    lines.extend([
        "",
        "**Conditional comparison scenario:** basic 141.416667 h → 656.6615; authorized OT 0.566667 h → 3.2891; annual leave at 100% → 83.5821; gross 743.5327; SS 58.5075 if enrolled, covered and C46 is the registered wage; tax omitted only for this comparison under the owner ruling; unsupported 102 excluded; net 685.0252; bank TRUNC(net,2) = 685.02. At a 70% annual tier the leave line would be 58.5075 and this conditional net would be 659.9506. Neither scenario is a final expected net.",
        "",
        "**Candidates for BM46's 102:** advance repayment (reference has no grants/recoveries and zero balance); penalty (a distinct payslip line but no incident/approval record); loan installment (no loan ledger or signed authorization); uniform recovery (no agreement or ledger); or another settlement/adjustment (needs a named category and reasoned override). None is supported by the allowed source evidence.",
        "",
        "## Part C — summaries and open questions",
        "",
        "### Date → classification",
        "",
        "| Date | Classification | Evidence and Excel implication |",
        "|---|---|---|",
    ])
    for day in data["attendance_by_date"]:
        if not day["excel_vs_raw"]["mismatch"]:
            continue
        category = day["excel_vs_raw"]["classification"]
        if day["excel_vs_raw"]["secondary_classifications"]:
            category += " + " + " + ".join(day["excel_vs_raw"]["secondary_classifications"])
        note = day["excel_vs_raw"]["note"]
        lines.append(f'| {day["date"]} | {category} | {note} |')
    lines.extend([
        "",
        "Classification: roster_capped means raw time exceeds roster but Excel equals roster; punch_anomaly marks a queued residual, with a secondary cap/manual classification where applicable; manual_adjustment means no candidate rule reproduces the value. `rounding` marks only an exact historical nearest-quarter candidate match, not an established active setting. The cross-alias check explains 16/200 mismatches (8%); PD-697 keeps current expected hours exact absent an explicit setting. [R3] [R5] [R6] [R14]",
        "",
        "### Component → Excel / rules-expected / verdict",
        "",
        "| Component | Excel | Rules-expected | Verdict |",
        "|---|---|---|---|",
    ])
    for item in data["payroll_components"]:
        excel = "; ".join(
            f'{c["cell"]} {c["display_4dp"] if c["display_4dp"] is not None else c["literal_value"] if c["literal_value"] is not None else "blank"}'
            for c in item["excel"]
        ) if item["excel"] else "no line"
        expected = item["rules_expected_value"] or "not determinable"
        lines.append(f'| {item["component"]} | {excel} | {expected} | {item["verdict"]} |')

    lines.extend(["", "### Owner/client questions", ""])
    for question in data["owner_client_questions"]:
        lines.append(f'- **{question["question"]}** Evidence needed: {question["evidence_needed"]}')
    lines.extend(["", "### Missing or ambiguous written rules", ""])
    for item in data["written_rule_gaps"]:
        source = "; ".join(md_link(c) for c in item["citations"])
        lines.append(f'- **{item["issue"]}** Status: {item["status"]}. Sources: {source}.')
    lines.append("")
    return "\n".join(lines)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    reference = read_json(REFERENCE_PATH)
    mapping = read_json(ALIAS_MAP_PATH)
    ui = read_json(UI_COHORT_PATH)
    row_map = alias_rows(mapping)
    by_row = employees_by_row(reference)
    row = row_map["E20"]
    employee = by_row[row]

    formula_wb = load_workbook(SALARY_PATH, data_only=False, read_only=True)
    value_wb = load_workbook(SALARY_PATH, data_only=True, read_only=True)
    # Cohort checks make repeated random cell lookups in each alias's employee
    # block. A normal worksheet keeps those lookups indexed; read_only mode
    # would replay the XML stream for each cell and make the independent check
    # needlessly slow.
    transaction_wb = load_workbook(TRANSACTION_PATH, data_only=True, read_only=False)
    transaction_ws = transaction_wb["20260804"]

    e20_events, edge = alias_events("E20", employee, transaction_ws)
    pairing = clean_and_pair(e20_events)
    days = build_days(reference, employee, row, formula_wb, value_wb, pairing)
    raw_seconds = sum(d["raw_paired_seconds"] for d in days)
    basic_seconds = sum(d["expected_basic_seconds"] for d in days)
    ot_seconds = sum(d["expected_overtime_seconds"] for d in days)
    auth_seconds = sum(d["authorized_overtime_seconds"] for d in days)
    unauth_seconds = sum(d["unauthorized_overtime_seconds"] for d in days)
    rest_seconds = sum(d["rest_day_work_seconds"] for d in days)
    summary = {
        "raw_punch_count": sum(x["date"].startswith("2026-07-") for x in e20_events),
        "collapsed_duplicate_count": sum(x["date"].startswith("2026-07-") for x in pairing["collapsed_events"]),
        "paired_shift_count": sum(x["entry_date"].startswith("2026-07-") for x in pairing["pairs"]),
        "unpaired_in_count": sum(x.get("review_item") == "unpaired_punch" for x in pairing["residues"]),
        "orphan_out_count": sum(x.get("review_item") == "orphan_out" for x in pairing["residues"]),
        "raw_paired_seconds": raw_seconds,
        "raw_paired_hours": htext(raw_seconds),
        "basic_seconds": basic_seconds,
        "basic_hours": htext(basic_seconds),
        "overtime_seconds": ot_seconds,
        "overtime_hours": htext(ot_seconds),
        "authorized_overtime_seconds": auth_seconds,
        "authorized_overtime_hours": htext(auth_seconds),
        "unauthorized_overtime_seconds": unauth_seconds,
        "unauthorized_overtime_hours": htext(unauth_seconds),
        "rest_day_work_seconds": rest_seconds,
        "holiday_work_seconds": 0,
        "annual_leave_hours": "18.0000",
        "excel_typed_hours": "143.5000",
        "continuity_check_seconds": basic_seconds + ot_seconds + rest_seconds,
        "continuity_check_passes": basic_seconds + ot_seconds + rest_seconds == raw_seconds,
        "transaction_august_1_boundary_punches_used": edge["august_1_boundary_rows"],
    }
    rounding_aliases = ["E20"] + UI_ALIASES
    round_data = rounding_test(rounding_aliases, row_map, by_row, reference, value_wb, transaction_ws)
    components, supporting = build_components(formula_wb, value_wb, summary)

    data = {
        "title": "Independent expected values for E20, Phosphate July 2026",
        "privacy": "Only alias E20 is the subject; no names, national IDs, phones, badge IDs or device serials are emitted.",
        "subject": {
            "alias": "E20", "salary_sheet_row": row, "contract_type": "شفتات",
            "salary": "780.1000", "pattern_code": "A1", "pattern_name": "صباحي ثابت (A)",
            "required_hours": "168.0000",
            "source_cells": ["SALARY!C46", "SALARY!AU46", "SALARY!E46", "SALARY!AL46"],
        },
        "sources": {
            "salary_workbook": "docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx",
            "transaction_workbook": "docs/files-sent-from-them/Transaction_July_2026.xlsx",
            "transaction_sheet": "20260804", "transaction_july_rows": "808-840",
            "parsed_reference": "docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json",
            "alias_map": "qa/phosphate-coverage-runs/2026-10-04-run-01/calc/alias-map.json",
            "rounding_test_aliases": UI_ALIASES,
        },
        "written_rule_citations": citations(),
        "source_formulas": source_formulas(formula_wb, value_wb),
        "attendance_summary": summary,
        "rounding_test": round_data,
        "attendance_by_date": days,
        "payroll_components": components,
        "payroll_supporting_calculations": supporting,
        "owner_client_questions": questions(),
        "written_rule_gaps": gaps(),
    }
    (OUT / "e20-oracle.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (OUT / "e20-oracle.md").write_text(make_markdown(data), encoding="utf-8")
    print(f"Wrote {OUT / 'e20-oracle.json'}")
    print(f"Wrote {OUT / 'e20-oracle.md'}")
    print(
        f"Summary: {summary['raw_punch_count']} punches, {summary['paired_shift_count']} pairs, "
        f"{summary['raw_paired_hours']} raw paired h, {summary['basic_hours']} basic h, "
        f"{summary['authorized_overtime_hours']} authorized OT h, "
        f"{summary['unauthorized_overtime_hours']} unauthorized OT h; nearest-quarter candidate "
        f"{round_data['cohort_totals_including_e20']['nearest_quarter_half_up_exact_matches']}/"
        f"{round_data['cohort_totals_including_e20']['mismatch_date_count']} cohort mismatches."
    )


if __name__ == "__main__":
    main()
