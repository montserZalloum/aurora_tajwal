#!/usr/bin/env python3
"""Build Cementra main's May 2026 workbook and written-rule payroll oracle.

All inputs come from the hand-reviewed reference JSON and written requirements.
This builder does not read application code, a database, or a system payroll result.
"""
from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REFERENCE = ROOT / "qa/coverage/2026-05/cementra/reference"
OUTPUT = Path(__file__).resolve().parent / "expected.json"
EMPLOYEES_PATH = REFERENCE / "employees.json"
CHECKS_PATH = REFERENCE / "self-check.json"
CENT = Decimal("0.01")
TOLERANCE = Decimal("0.000000001")
MONTHLY_TYPES = {"شهري"}
PH_DATES = {date(2026, 5, day) for day in range(25, 31)}
JOINER_START_DAYS = {
    "M06": 18, "M09": 11, "M11": 11, "M15": 18, "M19": 19,
    "M28": 18, "M36": 18, "M42": 10, "M51": 12,
}


def dec(value: Any) -> Decimal:
    if value in (None, ""):
        return Decimal(0)
    return Decimal(str(value))


def decimal_text(value: Decimal | None) -> str | None:
    if value is None:
        return None
    if value == 0:
        return "0"
    return format(value.normalize(), "f")


def cell(employee: dict[str, Any], column: str) -> dict[str, Any]:
    record = employee.get("salary_columns", {}).get(column)
    return record if isinstance(record, dict) else {"value": None, "source": None}


def cell_value(employee: dict[str, Any], column: str) -> Decimal:
    return dec(cell(employee, column).get("value"))


def source(employee: dict[str, Any], column: str) -> dict[str, Any] | None:
    record = cell(employee, column)
    return record.get("source") if isinstance(record.get("source"), dict) else None


def source_for(sheet: str, coordinate: str) -> dict[str, Any]:
    letters = "".join(character for character in coordinate if character.isalpha())
    digits = "".join(character for character in coordinate if character.isdigit())
    return {"sheet": sheet, "cell": coordinate, "row": int(digits), "column": letters}


def detail(amount: Decimal | None, status: str, sources: list[Any], basis: str,
           candidate_amount: Decimal | None = None,
           quantity_hours: Decimal | None = None,
           quantity_candidates: dict[str, Decimal | None] | None = None) -> dict[str, Any]:
    record: dict[str, Any] = {
        "amount": decimal_text(amount),
        "status": status,
        "sources": sources,
        "basis": basis,
    }
    if candidate_amount is not None:
        record["candidate_amount"] = decimal_text(candidate_amount)
    if quantity_hours is not None:
        record["quantity_hours"] = decimal_text(quantity_hours)
    if quantity_candidates:
        record["quantity_candidates"] = {
            key: decimal_text(value) for key, value in quantity_candidates.items()
        }
    return record


def class_hours(day: dict[str, Any], field: str) -> Decimal:
    record = day.get("classified_hours", {}).get(field, {})
    return dec(record.get("value"))


def source_list(*values: Any) -> list[Any]:
    result = []
    for value in values:
        if isinstance(value, list):
            result.extend(item for item in value if item)
        elif value:
            result.append(value)
    return result


def actual_hours(day: dict[str, Any]) -> Decimal:
    return dec(day["salary_grid_hours"].get("value"))


def roster_code(day: dict[str, Any]) -> Any:
    return day.get("roster_code", {}).get("value")


def roster_day_hours(day: dict[str, Any]) -> Decimal:
    if roster_code(day) == "PH":
        # The PH overlay covers 25–30 May, but the M pattern still keeps its
        # Friday rest day on May 29. The other five PH dates are 8-hour pattern
        # days; the source template's PH marker alone must not turn Friday into
        # a rostered workday for allowance/gap arithmetic.
        if date.fromisoformat(day["date"]).weekday() == 4:
            return Decimal(0)
        return Decimal(8)
    return dec(day.get("roster_hours", {}).get("value"))


def expected_day(employee: dict[str, Any], day: dict[str, Any]) -> dict[str, Any]:
    actual = actual_hours(day)
    code = roster_code(day)
    is_ph_pattern = code == "PH"
    if is_ph_pattern:
        written = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": Decimal(0),
                   "public_holiday": actual}
    else:
        roster = dec(day.get("roster_hours", {}).get("value"))
        if roster > 0:
            written = {"basic": min(actual, roster), "overtime": max(Decimal(0), actual - roster),
                       "rest_day": Decimal(0), "public_holiday": Decimal(0)}
        else:
            written = {"basic": Decimal(0), "overtime": Decimal(0), "rest_day": actual,
                       "public_holiday": Decimal(0)}
    workbook = {kind: class_hours(day, kind) for kind in ("basic", "overtime", "rest_day", "public_holiday")}
    workbook_sources = [day.get("classified_hours", {}).get(kind, {}).get("source")
                        for kind in ("basic", "overtime", "rest_day", "public_holiday")]
    workbook_sources = [item for item in workbook_sources if item]
    rule_sources = source_list(day.get("salary_grid_hours", {}).get("source"),
                               day.get("roster_code", {}).get("source"))
    date_value = date.fromisoformat(day["date"])
    result = {
        "date": day["date"],
        "actual_hours": decimal_text(actual),
        "workbook": {**{key: decimal_text(value) for key, value in workbook.items()},
                     "sources": workbook_sources},
        "system_by_written_rule": {**{key: decimal_text(value) for key, value in written.items()},
                                   "sources": rule_sources,
                                   "basis": "BR-1: roster PH classifies all actual hours as PH; an empty roster is rest-day work; otherwise basic=min(actual, roster) and OT is excess. Daily-wage K has no PH-marked days in the source pattern."},
        "roster_code": code,
        "roster_hours": decimal_text(roster_day_hours(day)),
        "off_pattern_work": bool(actual > 0 and not is_ph_pattern and dec(day.get("roster_hours", {}).get("value")) == 0),
        "is_public_holiday_date": date_value in PH_DATES,
    }
    mismatch = any(workbook[k] != written[k] for k in workbook)
    if mismatch:
        result["workbook"]["status"] = "source_inconsistency"
        result["system_by_written_rule"]["status"] = "derived"
    else:
        result["workbook"]["status"] = "reference"
        result["system_by_written_rule"]["status"] = "derived"
    return result


def contract_start_day(employee: dict[str, Any]) -> int:
    """Use the client-directed workbook start assumption for listed May joiners."""
    if employee.get("attendance_type", {}).get("value") in MONTHLY_TYPES:
        return JOINER_START_DAYS.get(employee["alias"], 1)
    return 1


def weekly_rest_hours(employee: dict[str, Any], days: list[dict[str, Any]],
                      employed_start_day: int) -> tuple[Decimal, list[dict[str, Any]]]:
    """BR-6a weighted Sat–Thu ratio, scoped to the assumed live contract period."""
    if employee.get("attendance_type", {}).get("value") not in MONTHLY_TYPES:
        return Decimal(0), []
    by_date = {date.fromisoformat(day["date"]): day for day in days}
    first, last = date(2026, 5, 1), date(2026, 5, 31)
    employed_start = date(2026, 5, employed_start_day)
    employed_days = (last - employed_start).days + 1
    roster_hours = sum((roster_day_hours(day) for day in days
                        if date.fromisoformat(day["date"]) >= employed_start), Decimal(0))
    nominal_gap = max(Decimal(0), Decimal(8 * employed_days) - roster_hours)
    week_start = first - timedelta(days=(first.weekday() - 5) % 7)
    worked_sum = Decimal(0)
    available_sum = Decimal(0)
    records: list[dict[str, Any]] = []
    first_partial_week_seen = False
    while week_start <= last:
        week_dates = [week_start + timedelta(days=offset) for offset in range(6)]
        in_month = [current for current in week_dates if first <= current <= last]
        available_dates = [current for current in in_month
                           if current >= employed_start and current in by_date
                           and roster_code(by_date[current]) != "PH"
                           and roster_day_hours(by_date[current]) > 0]
        if not available_dates:
            week_start += timedelta(days=7)
            continue
        worked_dates = [current for current in available_dates
                        if actual_hours(by_date[current]) > 0]
        is_first_partial_week = (employed_start_day > 1 and not first_partial_week_seen
                                 and week_start < employed_start)
        if is_first_partial_week:
            first_partial_week_seen = True
        if is_first_partial_week and worked_dates:
            # FR-FRI-5: the new hire's first partial week gets a full first-rest
            # allowance; it is not reduced by the 3-day weekly floor.
            qualified_worked = len(available_dates)
        else:
            qualified_worked = len(worked_dates) if len(worked_dates) >= 3 else 0
        worked_sum += Decimal(qualified_worked)
        available_sum += Decimal(len(available_dates))
        records.append({
            "sat_thu_window": [max(week_start, first).isoformat(), min(week_start + timedelta(days=5), last).isoformat()],
            "employed_start_date": employed_start.isoformat(),
            "available_roster_days": len(available_dates),
            "worked_qualifying_roster_days": len(worked_dates),
            "first_partial_week_full_under_FR_FRI_5": is_first_partial_week and bool(worked_dates),
            "worked_days_for_ratio_after_min_qualifying_3": qualified_worked,
            "available_sources": [by_date[current]["roster_code"]["source"] for current in available_dates],
            "worked_sources": [by_date[current]["salary_grid_hours"]["source"] for current in worked_dates],
        })
        week_start += timedelta(days=7)
    ratio = worked_sum / available_sum if available_sum else Decimal(0)
    entitled = min(nominal_gap, nominal_gap * ratio)
    return entitled, records


def holiday_allowance(employee: dict[str, Any], days: list[dict[str, Any]],
                      employed_start_day: int, rate: Decimal | None) -> tuple[Decimal, dict[str, Any]]:
    if employee.get("attendance_type", {}).get("value") not in MONTHLY_TYPES:
        return Decimal(0), {"eligible": False, "reason": "daily-wage pattern; not entitled under FR-FRI-7"}
    ph_days = [day for day in days if roster_code(day) == "PH"]
    ph_dates = [date.fromisoformat(day["date"]) for day in ph_days]
    if not ph_dates:
        return Decimal(0), {"eligible": False, "reason": "no PH-marked pattern days"}
    first_ph, last_ph = min(ph_dates), max(ph_dates)
    employed_start = date(2026, 5, employed_start_day)
    active_days = [day for day in days if date.fromisoformat(day["date"]) >= employed_start]
    attended_before = any(employed_start <= date.fromisoformat(day["date"]) < first_ph and actual_hours(day) > 0
                          for day in active_days)
    attended_after = any(date.fromisoformat(day["date"]) > last_ph and actual_hours(day) > 0
                         for day in active_days)
    attended_days_in_window = sum(1 for day in active_days if actual_hours(day) > 0)
    attended_ph_days = sum(1 for day in ph_days if date.fromisoformat(day["date"]) >= employed_start and actual_hours(day) > 0)
    eligible = attended_before and attended_after and attended_days_in_window >= 3
    hours = sum((roster_day_hours(day) for day in ph_days), Decimal(0)) if eligible else Decimal(0)
    ph_block_candidate_hours = (sum((roster_day_hours(day) for day in ph_days), Decimal(0))
                                if attended_before and attended_after and attended_ph_days >= 3 else Decimal(0))
    return hours, {
        "eligible": eligible,
        "attended_before": attended_before,
        "attended_after": attended_after,
        "assumed_contract_start_date": employed_start.isoformat(),
        "denial_cutoff": 3,
        "denial_cutoff_window": "contract employment days in May (inferred from E11 cell pattern)",
        "attended_days_in_window": attended_days_in_window,
        "attendance_window_source": {"sheet": "SALARY", "range": f"F{employee['salary_row']}:AJ{employee['salary_row']}", "row": employee["salary_row"]},
        "attended_PH_days": attended_ph_days,
        "cutoff": 3,
        "PH_pattern_days": [day["date"] for day in ph_days],
        "PH_pattern_hours": decimal_text(sum((roster_day_hours(day) for day in ph_days), Decimal(0))),
        "ph_block_cutoff_candidate_hours": decimal_text(ph_block_candidate_hours),
        "ph_block_cutoff_candidate_amount": decimal_text(ph_block_candidate_hours * rate) if rate is not None else None,
    }


def line_sources(employee: dict[str, Any], columns: list[str]) -> list[Any]:
    return source_list([source(employee, column) for column in columns])


def line_detail_pair(workbook_amount: Decimal | None, system_amount: Decimal | None,
                     workbook_sources: list[Any], system_sources: list[Any], basis: str,
                     unresolved: bool = False, workbook_status: str = "reference",
                     workbook_quantity_hours: Decimal | None = None,
                     system_quantity_hours: Decimal | None = None,
                     quantity_candidates: dict[str, Decimal | None] | None = None) -> dict[str, Any]:
    quantity_differs = (workbook_quantity_hours is not None and system_quantity_hours is not None
                        and abs(workbook_quantity_hours - system_quantity_hours) > TOLERANCE)
    if unresolved:
        system_status = "owner_ruling_needed"
    elif workbook_amount is None or system_amount is None:
        system_status = "owner_ruling_needed"
    elif abs(workbook_amount - system_amount) > TOLERANCE:
        system_status = "owner_ruling_needed"
    elif quantity_differs:
        system_status = "owner_ruling_needed"
    else:
        system_status = "derived"
    return {
        "workbook": detail(workbook_amount, workbook_status, workbook_sources,
                            "SALARY cached/formula/manual source amount; money columns retain source precision.",
                            quantity_hours=workbook_quantity_hours,
                            quantity_candidates=quantity_candidates),
        "system_by_written_rule": detail(system_amount, system_status, system_sources, basis,
                                         quantity_hours=system_quantity_hours,
                                         quantity_candidates=quantity_candidates),
    }


def first_last_positive_days(days: list[dict[str, Any]]) -> tuple[int | None, int | None]:
    positive = [day["day"] for day in days if actual_hours(day) > 0]
    return (min(positive), max(positive)) if positive else (None, None)


def make_employee(employee: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    alias = employee["alias"]
    row = employee["salary_row"]
    days = employee["days"]
    expected_days = [expected_day(employee, day) for day in days]
    attendance_type = employee.get("attendance_type", {}).get("value")
    pay_type = employee.get("pay_type")
    monthly = attendance_type in MONTHLY_TYPES
    employed_start_day = contract_start_day(employee)
    employed_start_date = date(2026, 5, employed_start_day)
    employed_days = (date(2026, 5, 31) - employed_start_date).days + 1
    salary = dec(employee.get("money_inputs", {}).get("C", {}).get("value"))
    rate = salary / Decimal(248) if monthly and salary else Decimal("1.125") if pay_type == "daily" else None
    # A salary row with no C or pattern (M61) has source amounts but no defensible rate.
    calc_allowed = rate is not None and employee.get("pattern_code", {}).get("value") in {"M", "K"}
    rate_amount = rate if calc_allowed else None
    classified = {
        kind: sum((dec(day["system_by_written_rule"][kind]) for day in expected_days), Decimal(0))
        for kind in ("basic", "overtime", "rest_day", "public_holiday")
    }
    workbook_classified = {
        kind: sum((class_hours(day, kind) for day in days), Decimal(0))
        for kind in ("basic", "overtime", "rest_day", "public_holiday")
    }
    basic_hours = classified["basic"]
    ot_hours = classified["overtime"]
    rest_work_hours = classified["rest_day"]
    ph_work_hours = classified["public_holiday"]
    paid_rest_hours, weekly_weeks = weekly_rest_hours(employee, days, employed_start_day) if calc_allowed else (Decimal(0), [])
    holiday_hours, holiday_eligibility = holiday_allowance(employee, days, employed_start_day, rate_amount) if calc_allowed else (Decimal(0), {"eligible": False, "reason": "pattern/pay rate missing"})
    monthly_rate = rate_amount if monthly and rate_amount is not None else Decimal(0)
    paid_rest_sources = [day["salary_grid_hours"]["source"] for day in days if actual_hours(day) > 0]
    roster_sources = [day["roster_code"]["source"] for day in days]
    rest_rule_sources = source_list(paid_rest_sources, roster_sources,
                                   ["docs/PRD.md §5.5.2", "tools/corpus/units/05-cementra-main.py weekly min_qualifying_days=3"])
    rule_hour_source = ["tools/corpus/units/05-cementra-main.py", "docs/requirements.md BR-1, BR-2, BR-6a, BR-8"]

    workbook_values = {column: cell_value(employee, column) for column in
                       ("AV", "AW", "AX", "AY", "AZ", "BA", "BB", "BC", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BK", "BL", "BM", "BN", "BO", "BP", "BQ", "BU", "AM", "AN", "AO", "AP", "AQ")}
    eid_lump_hours = dec(employee.get("friday_sheet", {}).get("eid_lump_hours", {}).get("value"))
    workbook_friday_row = row - 1
    monthly_friday_hours = dec(employee.get("friday_sheet", {}).get("weekly_ratio_total", {}).get("value"))
    wb_basic = workbook_values["AV"] if calc_allowed else None
    wb_rest = workbook_values["AY"] if calc_allowed else None
    wb_holiday_allowance = Decimal(0) if calc_allowed else None
    wb_rest_entitlement_hours = max(Decimal(0), monthly_friday_hours - eid_lump_hours) if monthly and calc_allowed else Decimal(0) if calc_allowed else None
    wb_holiday_allowance_hours = eid_lump_hours if monthly and calc_allowed else Decimal(0) if calc_allowed else None
    wb_overtime = workbook_values["AW"] if calc_allowed else None
    wb_holiday_work = workbook_values["AX"] if calc_allowed else None
    wb_allowances = workbook_values["BD"] if calc_allowed else None
    wb_salary_difference = workbook_values["BE"] if calc_allowed else None
    wb_sick = workbook_values["BG"] if calc_allowed else None
    wb_annual = workbook_values["BI"] if calc_allowed else None
    wb_advances = workbook_values["BL"] + workbook_values["BM"] if calc_allowed else None
    wb_other_deductions = workbook_values["BN"] if calc_allowed else None
    wb_ss = workbook_values["BK"] if calc_allowed else None
    wb_gross = workbook_values["BJ"] if calc_allowed else None
    wb_net = workbook_values["BP"] if calc_allowed else None
    wb_bank_net = workbook_values["BU"] if calc_allowed else None

    sys_basic = ((basic_hours + paid_rest_hours + holiday_hours) * rate_amount if monthly
                 else basic_hours * rate_amount) if calc_allowed else None
    sys_overtime = ot_hours * rate_amount * (Decimal("1.25") if monthly else Decimal(1)) if calc_allowed else None
    sys_rest = rest_work_hours * rate_amount * (Decimal("1.5") if monthly else Decimal(1)) if calc_allowed else None
    sys_holiday_work = ph_work_hours * rate_amount * Decimal("1.5") if calc_allowed else None
    sys_holiday_allowance = Decimal(0) if calc_allowed else None

    money_inputs = employee.get("money_inputs", {})
    general_allowance = dec(money_inputs.get("D", {}).get("value"))
    positive_basic_days = sum(1 for day in expected_days if dec(day["system_by_written_rule"]["basic"]) > 0)
    denominator = Decimal(21 if employee.get("pattern_code", {}).get("value") == "M" else 31)
    sys_general_allowance = (general_allowance * Decimal(positive_basic_days) / denominator).quantize(CENT, rounding=ROUND_HALF_UP) if calc_allowed and denominator else Decimal(0)
    sys_allowances = sys_general_allowance + dec(money_inputs.get("BB", {}).get("value")) + dec(money_inputs.get("BC", {}).get("value")) if calc_allowed else None

    sick_hours = dec(money_inputs.get("BF", {}).get("value"))
    annual_hours = dec(money_inputs.get("BH", {}).get("value"))
    sys_sick = sick_hours * (salary / Decimal(248)) / Decimal(3) if calc_allowed and monthly else Decimal(0) if calc_allowed else None
    sys_annual = annual_hours * (salary / Decimal(248)) / Decimal(3) if calc_allowed and monthly else Decimal(0) if calc_allowed else None
    current_advance = dec(money_inputs.get("BL", {}).get("value"))
    old_advance = dec(money_inputs.get("BM", {}).get("value"))
    sys_advances = current_advance + old_advance if calc_allowed else None
    sys_other_deductions = dec(money_inputs.get("BN", {}).get("value")) if calc_allowed else None

    attendance_days = sum(1 for day in days if actual_hours(day) > 0)
    if not calc_allowed:
        sys_ss = None
        ss_unresolved = True
    elif attendance_type == "يوميات":
        sys_ss = Decimal("21.75") if attendance_days >= 16 else Decimal(0)
        ss_unresolved = False
    elif monthly:
        # BR-9a covers monthly-salaried employees regardless of attendance days,
        # except in their first employment month (then >=16 days). With no hire
        # date or enrollment record, use the regular-month candidate and flag it.
        sys_ss = Decimal("21.75")
        ss_unresolved = True
    else:
        sys_ss = Decimal("21.75") if attendance_days >= 16 else Decimal(0)
        ss_unresolved = True

    sys_tax = Decimal(0) if calc_allowed else None
    sys_salary_difference = dec(money_inputs.get("BE", {}).get("value")) if calc_allowed else None
    system_gross = None
    system_deductions = None
    system_net = None
    system_bank_net = None
    if calc_allowed:
        system_gross = sum((sys_basic or Decimal(0), sys_overtime or Decimal(0), sys_rest or Decimal(0),
                            sys_holiday_work or Decimal(0), sys_holiday_allowance or Decimal(0),
                            sys_allowances or Decimal(0), sys_salary_difference or Decimal(0),
                            sys_sick or Decimal(0), sys_annual or Decimal(0)), Decimal(0))
        system_deductions = sum((sys_ss or Decimal(0), sys_advances or Decimal(0),
                                 sys_other_deductions or Decimal(0), sys_tax or Decimal(0)), Decimal(0))
        system_net = system_gross - system_deductions
        system_bank_net = system_net.quantize(CENT, rounding=ROUND_DOWN)

    line_specs = {
        "basic": (wb_basic, sys_basic, [source(employee, "AV"), source(employee, "AM"), source(employee, "AP")], rule_hour_source,
                  "One displayed basic line: monthly amount = C/248 × (rostered basic + BR-6a rest entitlement + BR-8 holiday-allowance hours); K daily-wage basic hours ×18/16. Workbook SALARY!AV uses C/248 × (AM+AP).", False),
        "overtime": (wb_overtime, sys_overtime, [source(employee, "AW"), source(employee, "AN")], rule_hour_source,
                     "Monthly OT = hours × C/248 ×1.25; Cementra main daily-wage OT = hours ×18/16 at the same rate as basic.", False),
        "rest_day_friday": (wb_rest, sys_rest, [source(employee, "AQ"), source(employee, "AY"), source_for("Friday", f"AU{workbook_friday_row}")], rest_rule_sources,
                            "This line is actual work on an M rest day only: monthly ×1.5, daily-wage plain rate. Paid-rest entitlement hours remain a separate zero-money quantity row and are folded into basic.", False),
        "rest_entitlement": (Decimal(0) if calc_allowed else None, Decimal(0) if calc_allowed else None,
                             [employee.get("friday_sheet", {}).get("weekly_ratio_total", {}).get("source"), source(employee, "AP")],
                             rest_rule_sources,
                             "Zero-money quantity component: workbook Friday-sheet slots excluding the AV Eid lump; written-rule quantity is BR-6a's employed-period weighted entitlement, folded into basic.", False),
        "holiday": (wb_holiday_work, sys_holiday_work, [source(employee, "AO"), source(employee, "AX")], rule_hour_source,
                    "Actual hours on PH-marked M pattern dates × C/248 ×1.5. K daily-wage dates remain ordinary roster/basic/OT hours at 18/16; K has no PH pattern marks and no PH premium.", False),
        "holiday_allowance": (wb_holiday_allowance, sys_holiday_allowance, [source(employee, "AV"), source(employee, "AP"), source_for("Friday", f"AV{workbook_friday_row}"), {"sheet": "SALARY", "range": f"F{row}:AJ{row}", "row": row}], rule_hour_source,
                              "Zero-money quantity component folded into basic. E11 cells support a cutoff over the whole May contract attendance window, not only PH-block dates; both candidates' amounts are retained per alias. Written rule uses the PH dates' own pattern hours (40h because Friday 29 is a rest day) when continuity holds and at least 3 attended days occur.", False),
        "allowances": (wb_allowances, sys_allowances, [source(employee, "D"), source(employee, "BA"), source(employee, "BB"), source(employee, "BC"), source(employee, "BD")], ["tools/corpus/units/05-cementra-main.py allowance_proration", "docs/requirements.md BR-11"],
                       "General allowance = D × positive-basic days ÷ M=21/K=31, to 2 dp ROUND_HALF_UP by convention; personal allowance BB and bonus BC remain unprorated.", False),
        "salary_difference": (wb_salary_difference, sys_salary_difference, [source(employee, "BE")], ["docs/requirements.md BR-16", "SALARY manual BE input"],
                              "Signed فروقات source input is retained as a gross adjustment; reason/provenance is a client input.", False),
        "sick_leave_pay": (wb_sick, sys_sick, [source(employee, "BF"), source(employee, "BG")], ["docs/requirements.md BR-10a, BR-10b", "tools/corpus/units/05-cementra-main.py"],
                           "Candidate assumes the SALARY sick hours are approved and applies the source ÷3 formula; approval, tier and leave balance need confirmation.", sick_hours > 0),
        "annual_leave_pay": (wb_annual, sys_annual, [source(employee, "BH"), source(employee, "BI")], ["docs/requirements.md BR-10a, BR-10b", "tools/corpus/units/05-cementra-main.py"],
                             "Approved annual leave hours use the written ÷3 formula; workbook hours are zero. Approval/balance remains a client input.", annual_hours > 0),
        "advance_recovery": (wb_advances, sys_advances, [source(employee, "BL"), source(employee, "BM"), source(employee, "BQ")] + [record.get("amount", {}).get("source") for record in employee.get("advance_records", [])],
                             ["docs/requirements.md BR-12", "SALARY BL/BM and سلف ledger"],
                             "Only posted current BL and old BM repayments reduce net; this candidate carries the workbook amounts. Schedule, grant date, ledger reference and outstanding balance need client confirmation.", bool(current_advance or old_advance) and not employee.get("advance_records") and bool(employee.get("advance_ledger_same_name_rows"))),
        "other_deductions": (wb_other_deductions, sys_other_deductions, [source(employee, "BN")], ["خصومات!A1:C1", "docs/requirements.md BR-3"],
                             "خصومات has a header only; workbook BN is zero.", False),
        "social_security": (wb_ss, sys_ss, [source(employee, "BK"), source(employee, "C")], ["tools/corpus/units/05-cementra-main.py SS ≥16 on 290", "docs/requirements.md BR-9a–BR-9d"],
                            "Written BR-9a: monthly-salaried regular months are covered regardless of days; first-month hire requires ≥16 days. Daily wage requires ≥16 distinct days. Candidate uses 290×7.5%; enrollment, registered wage, and hire month need confirmation. The workbook/corpus profile applies ≥16 to all types.", ss_unresolved),
        "income_tax": (Decimal(0) if calc_allowed else None, sys_tax, ["qa/coverage/GAPS.md G-28"], ["qa/coverage/GAPS.md G-28", "docs/phases/DECISIONS.md DD-5"],
                       "0 is the labelled G-28 convention until tax residency, brackets and taxable basis are supplied.", True),
    }
    payslip_lines: dict[str, Any] = {}
    owner_items: list[dict[str, Any]] = []
    quantity_specs = {
        "basic": (workbook_classified["basic"] if calc_allowed else None, basic_hours if calc_allowed else None),
        "overtime": (workbook_classified["overtime"] if calc_allowed else None, ot_hours if calc_allowed else None),
        "rest_day_friday": (workbook_classified["rest_day"] if calc_allowed else None, rest_work_hours if calc_allowed else None),
        "rest_entitlement": (wb_rest_entitlement_hours, paid_rest_hours if calc_allowed else None),
        "holiday": (workbook_classified["public_holiday"] if calc_allowed else None, ph_work_hours if calc_allowed else None),
        "holiday_allowance": (wb_holiday_allowance_hours, holiday_hours if calc_allowed else None),
    }
    for category, (workbook_amount, system_amount, wb_sources, system_sources, basis, unresolved) in line_specs.items():
        wb_sources = [item for item in wb_sources if item]
        if workbook_amount is None or system_amount is None:
            differs = True
        else:
            differs = abs(workbook_amount - system_amount) > TOLERANCE
        wb_quantity, system_quantity = quantity_specs.get(category, (None, None))
        quantity_differs = (wb_quantity is not None and system_quantity is not None
                            and abs(wb_quantity - system_quantity) > TOLERANCE)
        wb_status = "reference"
        payslip_lines[category] = line_detail_pair(workbook_amount, system_amount, wb_sources, system_sources, basis,
                                                   unresolved=unresolved or differs, workbook_status=wb_status,
                                                   workbook_quantity_hours=wb_quantity,
                                                   system_quantity_hours=system_quantity)
        if calc_allowed and (differs or quantity_differs or unresolved):
            owner_item = {"alias": alias, "category": category,
                          "workbook_amount": decimal_text(workbook_amount),
                          "system_by_written_rule_amount": decimal_text(system_amount),
                          "workbook_sources": wb_sources, "written_rule_sources": system_sources,
                          "question": basis}
            if wb_quantity is not None:
                owner_item["workbook_quantity_hours"] = decimal_text(wb_quantity)
                owner_item["system_by_written_rule_quantity_hours"] = decimal_text(system_quantity)
            if category == "holiday_allowance":
                ph_block_hours = dec(holiday_eligibility.get("ph_block_cutoff_candidate_hours"))
                owner_item.update({
                    "workbook_embedded_component_amount": decimal_text(eid_lump_hours * monthly_rate) if monthly else "0",
                    "system_by_written_rule_embedded_component_amount": decimal_text(holiday_hours * monthly_rate) if monthly else "0",
                    "may_attended_days_in_window": holiday_eligibility.get("attended_days_in_window"),
                    "attended_PH_days": holiday_eligibility.get("attended_PH_days"),
                    "attended_before_PH": holiday_eligibility.get("attended_before"),
                    "attended_after_PH": holiday_eligibility.get("attended_after"),
                    "contract_window_candidate_hours": decimal_text(holiday_hours),
                    "contract_window_candidate_amount": decimal_text(holiday_hours * monthly_rate) if monthly else "0",
                    "PH_block_window_candidate_hours": decimal_text(ph_block_hours),
                    "PH_block_window_candidate_amount": decimal_text(ph_block_hours * monthly_rate) if monthly else "0",
                })
            owner_items.append(owner_item)

    total_sources = [source(employee, column) for column in ("BJ", "BO", "BP", "BU")]
    system_total_sources = ["computed from payslip_lines above; no system output used"]
    payslip_lines["gross"] = line_detail_pair(wb_gross, system_gross, [source(employee, "BJ")], system_total_sources,
                                              "Gross is the exact sum of earnings; no intermediate rounding.", unresolved=not calc_allowed)
    payslip_lines["total_deductions"] = line_detail_pair(workbook_values["BO"] if calc_allowed else None, system_deductions,
                                                        [source(employee, "BO"), source(employee, "BK"), source(employee, "BL"), source(employee, "BM"), source(employee, "BN")],
                                                        system_total_sources, "Deductions sum SS, current/old advances, other deductions and tax.", unresolved=not calc_allowed)
    payslip_lines["net"] = line_detail_pair(wb_net, system_net, [source(employee, "BP")], system_total_sources,
                                            "Net = gross − deductions; no intermediate rounding.", unresolved=not calc_allowed)
    bank_net = {"workbook": detail(wb_bank_net, "reference", [source(employee, "BU"), source(employee, "BP")],
                                    "Bank payable is TRUNC(net,2) toward zero, under BR-13."),
                "system_by_written_rule": detail(system_bank_net, "derived", system_total_sources,
                                                 "TRUNC(exact net,2) toward zero, under BR-13.")}
    for category in ("gross", "total_deductions", "net"):
        pair = payslip_lines[category]
        wb_amount = dec(pair["workbook"].get("amount")) if pair["workbook"].get("amount") is not None else None
        sys_amount = dec(pair["system_by_written_rule"].get("amount")) if pair["system_by_written_rule"].get("amount") is not None else None
        if wb_amount is None or sys_amount is None or abs(wb_amount - sys_amount) > TOLERANCE:
            owner_items.append({"alias": alias, "category": category, "workbook_amount": decimal_text(wb_amount),
                                "system_by_written_rule_amount": decimal_text(sys_amount), "workbook_sources": pair["workbook"]["sources"],
                                "written_rule_sources": pair["system_by_written_rule"]["sources"],
                                "question": "Reconcile component-level source inputs and the current written rule; see line-level differences."})

    first_day, last_day = first_last_positive_days(days)
    employee_record = {
        "alias": alias,
        "name": employee["name"]["value"],
        "employee_number": employee["employee_number"]["value"],
        "salary_row": row,
        "pay_type": pay_type,
        "attendance_type": attendance_type,
        "pattern_code": employee.get("pattern_code", {}).get("value"),
        "hire_date": None,
        "employment_window_assumption": {
            "assumed_contract_start_date": employed_start_date.isoformat(),
            "employed_days_for_BR6a": employed_days if monthly else None,
            "basis": ("client-directed assumption: contract starts on the first workbook attendance day"
                      if alias in JOINER_START_DAYS else
                      "full May convention pending client-confirmed hire/termination dates"),
            "source": f"SALARY!F{row}:AJ{row}",
        },
        "first_positive_work_day": first_day,
        "last_positive_work_day": last_day,
        "attendance_days": attendance_days,
        "monthly_hourly_rate": decimal_text(rate_amount),
        "classification_hours": {key: decimal_text(value) for key, value in classified.items()},
        "weekly_rest_entitlement_hours": decimal_text(paid_rest_hours if calc_allowed else None),
        "weekly_rest_weeks": weekly_weeks,
        "holiday_allowance": holiday_eligibility,
        "holiday_allowance_hours": decimal_text(holiday_hours if calc_allowed else None),
        "expected_classification_by_day": expected_days,
        "payslip_lines": payslip_lines,
        "bank_net": bank_net,
    }
    return employee_record, owner_items


def allowance_candidates(employee: dict[str, Any], expected: dict[str, Any]) -> dict[str, Any]:
    money = employee.get("money_inputs", {})
    vals = {key: money.get(key, {}).get("value") for key in ("C", "D", "BB", "BC", "BE", "BF", "BH", "BK", "BL", "BM", "BN", "BQ")}
    sources = {key: money.get(key, {}).get("source", {}).get("cell") for key in vals}
    row = employee["salary_row"]
    by_row = {"current_advance_reference": None, "advance_ledger_rows": employee.get("advance_ledger_same_name_rows", [])}
    return {"alias": employee["alias"], "name": employee["name"]["value"], "salary_row": row,
            "pay_type": employee.get("pay_type"), "attendance_type": employee.get("attendance_type", {}).get("value"),
            "pattern": employee.get("pattern_code", {}).get("value"), "salary_inputs": vals,
            "input_cells": sources, "ss_enrollment": "not explicit in workbook; confirm", "ss_registered_wage_candidate": "290" if vals["C"] is not None else None,
            "advance_linkage": by_row}


def write_setup_inputs(reference: dict[str, Any], checks: dict[str, Any], expected_employees: list[dict[str, Any]]) -> None:
    employees = reference["employees"]
    positive = [(employee["alias"], employee["name"]["value"], expected["first_positive_work_day"], expected["last_positive_work_day"])
                for employee, expected in zip(employees, expected_employees)
                if expected["first_positive_work_day"] not in (None, 1) or expected["last_positive_work_day"] not in (None, 31)]
    advance_aliases = [employee["alias"] for employee, expected in zip(employees, expected_employees)
                       if dec(expected["payslip_lines"]["advance_recovery"]["workbook"]["amount"]) > 0]
    job_titles = sorted({employee["job_title"]["value"] for employee in employees if employee.get("job_title", {}).get("value")})
    departments = sorted({employee["department"]["value"] for employee in employees if employee.get("department", {}).get("value")})
    qualifying = [expected["alias"] for expected in expected_employees if expected["attendance_days"] >= 16]
    lines = [
        "# Cementra main — May 2026 setup inputs",
        "",
        "Source: `Cementra Salary_5_2026.xlsx`, `reference/employees.json`, hand-reviewed `tools/corpus/units/05-cementra-main.py`, and the written requirements/PRD. Values below are workbook inputs or explicit conventions; no API or database data was used.",
        "",
        "## Client and workplace",
        "",
        "- Client: `شركة سمنترا` / Cementra. This is the same client family/legal customer label used by Cementra Other July; the workbook does not provide a distinct registered legal name, so `legal_name` remains unconfirmed.",
        "- Site: not given in this workbook; client input required.",
        f"- Department: normalized setup value `الراجحي`; raw SALARY values: {', '.join('`'+x+'`' for x in departments) or 'none'}.",
        f"- Raw job titles from SALARY: {', '.join('`'+x+'`' for x in job_titles) or 'none'}. Keep the titles as provided until the client confirms any normalization.",
        "- Billing: no sale-rate, client invoice, billable flag or invoice evidence appears in this payroll workbook. Billing status is unknown; do not set a billing rate from payroll pay rates.",
        "- Payment channels: SALARY has a channel summary, but rows 91–93 have broken/literal counter formulas. Channel setup must use employee rows and customer confirmation, not the summary counters.",
        "",
        "## Rule setup by attendance type",
        "",
        "| Rule | Monthly (`شهري`) | Daily wage (`يوميات`) | Source / status |",
        "|---|---|---|---|",
        "| Pay model | Monthly salary / 248 hourly base (May: 8×31) | Fixed ratio 18/16 = 1.125 JOD/hour; SALARY C does not set the daily rate | corpus unit §6.5; SALARY AV/AW formulas |",
        "| Pattern | M: 21 ordinary work days ×8 = 168 required hours; PH 25–30 contributes 40 pattern hours because Fri 29 is a rest day | K: 31 work days ×8 = 248 required hours; no rest/PH pattern codes | SALARY E4:AJ5; M Friday cycle and PRD §5.5.3 |",
        "| Basic / OT | Basic through roster; OT excess ×1.25 on C/248 | Basic through roster; OT excess at same 1.125 JOD/h rate | BR-1, BR-2; corpus |",
        "| Weekly rest | BR-6a: `MAX(0, 8×employed_days − PH-inclusive roster_hours) × weighted Sat–Thu completion ratio`; min 3 basic-work days/week; FR-FRI-5 gives a worked first partial contract week full weight. Nine listed joiners use first workbook day as assumed start. | No paid weekly-rest entitlement; actual rest-day work at plain hourly rate | PRD §5.5.2 / phase-5 spec §2.5; corpus min_qualifying_days=3 |",
        "| Public-holiday work | M pattern marks May25–30 PH; actual PH work ×1.5 on C/248, stacked with holiday allowance | K pattern has no PH marks; daily-wage patterns are never marked PH under requirements §4.4 | SALARY templates; BR-1/BR-2; PH multiplier default 1.5 |",
        "| Holiday allowance | Sum of PH dates' own pattern hours (40h; Fri 29=0) at ×1 inside basic if attendance before, ≥1 day after, and ≥3 attended days in the May contract window. E11 cells support month-window threshold; the PRD leaves the window unspecified. | Not entitled | BR-8/BR-22; PRD §5.5.3 v1.1; E11 / SALARY and Friday cells |",
        "| General allowance | D × days with positive basic ÷ pattern days (M=21); 2 dp; personal BB and bonus BC unprorated | D × days with positive basic ÷ pattern days (K=31); 2 dp; personal BB and bonus BC unprorated | corpus unit; BR-11; rounding mode below is a convention |",
        "| Leave | Sick/annual approved hours × salary/248 ÷3 in this workbook; leave approval/tier/balance must be confirmed | No sick/annual entries in daily cases; if any, use hours×daily rate under BR-10b | SALARY BF:BI; BR-10a/b |",
        "| Social security | Written BR-9a: monthly-salaried coverage regardless of attendance days; first month requires ≥16 days. Candidate is 290×7.5%=21.75 for a regular month; hire month and enrollment are unknown. Corpus workbook profile uses ≥16 for all types. | Written BR-9a: daily/hourly/piece requires ≥16 distinct attended dates × registered wage 290 ×7.5%; corpus agrees for daily workers. | docs/requirements.md BR-9a–BR-9e; corpus unit; 290 and enrollment require confirmation |",
        "| Advances / deductions | Posted current BL + old BM reduce net; remaining BQ is informational; BN is zero because `خصومات` has headers only | Same | BR-12; SALARY/سلف/خصومات |",
        "| Tax | 0 only as G-28 convention until taxable basis and brackets supplied | Same | G-28 / DD-5 |",
        "",
        "## Per-person money inputs",
        "",
        "`C` monthly salary / SS wage candidate; `D` general allowance; `BA` workbook prorated/manual general allowance; `BB` personal allowance; `BC` bonus; `BE` signed فروقات; `BF/BH` sick/annual hours; `BK` SS; `BL/BM` current/old advance; `BN` other deduction; `BQ` remaining advance. Empty cells mean blank in SALARY. Each field carries the exact source cell from `employees.json`; row aliases follow SALARY order.",
        "",
        "| Alias | Person | Type / pattern | C / pay rate | D / BA / BB / BC | BE | SS enrollment / BK / wage | BL current / BM old / BQ balance | BN | BF sick / BH annual (h / nominal days) | Advance ledger refs | Money input source cells |",
        "|---|---|---|---|---|---:|---|---|---:|---|---|---|",
    ]
    for employee, expected in zip(employees, expected_employees):
        m = employee.get("money_inputs", {})
        val = lambda column: m.get(column, {}).get("value", employee.get("salary_columns", {}).get(column, {}).get("value"))
        salary_unit = "monthly JOD" if employee.get("pay_type") == "monthly" else "1.125 JOD/hour"
        if val("C") is None:
            c = "—; no salary/rate"
        elif employee.get("pay_type") == "daily":
            c = f"C={val('C')} (registered-wage candidate); pay=18/16 = {salary_unit}"
        else:
            c = f"{val('C')} ({salary_unit})"
        allowances = " / ".join("—" if val(col) is None else str(val(col)) for col in ("D", "BA", "BB", "BC"))
        be = "—" if val("BE") is None else str(val("BE"))
        bk = "—" if val("BK") is None else str(val("BK"))
        bk_record = employee.get("salary_columns", {}).get("BK", {})
        bk_status = "BK formula missing" if not bk_record.get("formula") else f"BK={bk}"
        ss_status = "not confirmed; no wage source" if val("C") is None else f"not confirmed; wage candidate 290; {bk_status}"
        advances = f"{val('BL') or '0'} / {val('BM') or '0'} / {val('BQ') or '0'}"
        deduct = "—" if val("BN") is None else str(val("BN"))
        sick_hours = dec(val("BF"))
        annual_hours = dec(val("BH"))
        leave = f"{decimal_text(sick_hours)} / {decimal_text(sick_hours / Decimal(8))}d; {decimal_text(annual_hours)} / {decimal_text(annual_hours / Decimal(8))}d"
        ledger_rows = employee.get("advance_ledger_same_name_rows", [])
        ledger_rows_text = ", ".join(str(row) for row in ledger_rows) if ledger_rows else "—"
        source_columns = ("C", "D", "BA", "BB", "BC", "BE", "BK", "BL", "BM", "BN", "BQ", "BF", "BH")
        source_cells = []
        for column in source_columns:
            record = m.get(column) or employee.get("salary_columns", {}).get(column, {})
            source = record.get("source", {})
            if source.get("cell"):
                source_cells.append(f"{column}={source['cell']}")
        if employee["alias"] == "M39":
            ledger_rows_text += "; fuzzy candidate row 184 (confirm identity)"
        lines.append(f"| {employee['alias']} | {employee['name']['value']} | {employee.get('attendance_type', {}).get('value')} / {employee.get('pattern_code', {}).get('value') or 'unassigned'} | {c} | {allowances} | {be} | {ss_status} | {advances} | {deduct} | {leave} | سلف row(s) {ledger_rows_text} | {', '.join(source_cells)} |")
    lines += [
        "",
        "Formula/output columns such as AV/AW/AX/AY/AZ/BD/BG/BI/BJ/BO/BP/BU are in `employees.json` with source cells, formula text and recomputed/cached values. The table above separates source inputs from those outputs.",
        "",
        "## Dates, advances and unresolved setup",
        "",
        f"- First/last positive workbook attendance is not day 1/31 for {len(positive)} row aliases: " + (", ".join(f"{a} ({name}: {first or 'no work'}–{last or 'no work'})" for a, name, first, last in positive) or "none") + ". This is observed attendance only, not a hire/termination date; collect actual dates for every person.",
        "- Explicit QA start assumptions used only for BR-6a/allowance continuity: M06=2026-05-18, M09=2026-05-11, M11=2026-05-11, M15=2026-05-18, M19=2026-05-19, M28=2026-05-18, M36=2026-05-18, M42=2026-05-10, M51=2026-05-12. They follow the first workbook attendance day per the lane instruction and are not confirmed hire dates; obtain actual dates before setup.",
        f"- Advance recovery is present for: {', '.join(advance_aliases) or 'none'}. All need a hire date before May for E-9; do not infer a start date from first punches. Three current BL cells diverge from VLOOKUP results (M09, M22, M32); the same-name ledger also has two exact uncollected entries totaling 140 JOD and one M39 reordered-name candidate for 50 JOD whose employee number differs. Confirm the mapping and installments.",
        f"- Candidate SS ≥16 aliases under the workbook/corpus threshold: {', '.join(qualifying) or 'none'}. Under written BR-9a, monthly-salaried regular months are covered regardless of days, and only first-month monthly hires require 16+ days; daily wage requires 16+ days. No hire dates or enrollment records are supplied. C=290 is the registered-wage candidate on rows 28–87; row 88 has no rate/wage.",
        "- M20 and M61 share a normalized name but have different SALARY employee numbers. M61 is row 88: blank C/E, no salary-grid hours, a manual BB=50, and outside totals 28–87. Do not create a second contract or device work code from this duplicate; obtain identity/contract dates from the client.",
        "- No person is proven to have two concurrent contracts or need a second device work code in this May source. M20/M61 is unresolved and non-overlapping evidence is absent.",
        "- Pattern M work/rest/PH dates, K full-month dates, and per-person off-pattern work are in `../punches/README.md`; punches are synthetic and use entry-day assignment.",
        "- Public holidays: the workbook M pattern marks 25–30 May. Jordan's 2026 calendar identifies 25 May as Independence Day and 26–30 May as Eid al-Adha; the CBJ calendar also lists Labour Day on 1 May, which this workbook does not mark PH. Confirm whether this client wants May 1 recognized for payroll. Sources: [Jordan Social Security Corporation holiday announcement](https://www.jsc.gov.jo/News/ar/12648), [Central Bank of Jordan 2026 bank holidays PDF](https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf).",
        "",
        "## Rounding and setup conventions",
        "",
        "- Hour inputs retain the workbook decimal values; synthetic punches convert exact decimal hours to minutes. The workbook contains only whole/quarter/third-hour values; no attendance rounding is inferred.",
        "- Payroll math uses exact Decimal arithmetic with no intermediate rounding. General allowance uses 2 dp with `ROUND_HALF_UP` as an explicit convention because the corpus specifies 2 dp but does not name the mode. Bank net uses `TRUNC(net,2)` toward zero (BR-13). Workbook formulas retain their cached precision.",
        "- No hire date is written as a client fact: the nine BR-6a start dates above are explicit R2 QA assumptions only. SS enrollment, tax bands, billing rate, site, leave approval, advance schedule, and M20/M61 identity remain unconfirmed.",
    ]
    (REFERENCE / "setup-inputs.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    reference = json.loads(EMPLOYEES_PATH.read_text(encoding="utf-8"))
    checks = json.loads(CHECKS_PATH.read_text(encoding="utf-8"))
    employees: list[dict[str, Any]] = []
    all_owner_items: list[dict[str, Any]] = []
    off_pattern: list[dict[str, Any]] = []
    for employee in reference["employees"]:
        expected, owner_items = make_employee(employee)
        employees.append(expected)
        all_owner_items.extend(owner_items)
        for day in expected["expected_classification_by_day"]:
            if day["off_pattern_work"]:
                off_pattern.append({"alias": expected["alias"], "date": day["date"], "hours": day["actual_hours"],
                                    "source": next((item for item in day["system_by_written_rule"]["sources"] if item.get("sheet") == "SALARY"), None)})

    identity_group = next((group for group in reference.get("reconciliation", {}).get("SALARY", {}).get("duplicate_name_groups", [])), None)
    owner_rulings: list[dict[str, Any]] = [
        {"id": "OR-01", "question": "Confirm the identity and contract history for M20/M61; row 88 cannot be priced from a missing salary and pattern.",
         "aliases": ["M20", "M61"], "sources": ["SALARY!A47:E47", "SALARY!A88:E88", "SALARY!F88:AJ88", "SALARY totals 28:87"]},
        {"id": "OR-02", "question": "Choose the configured weekly-rest model: the workbook uses its historical Friday-slot ladder plus Eid lump; the current written BR-6a uses the weighted employed-period gap model.",
         "aliases": [employee["alias"] for employee in employees if employee["attendance_type"] == "شهري" and employee["pattern_code"] == "M"],
         "sources": ["Friday!AN27:AV86", "SALARY!AP28:AP87", "docs/PRD.md §5.5.2", "docs/requirements.md BR-6a", "tools/corpus/units/05-cementra-main.py"]},
        {"id": "OR-03", "question": "Confirm SS enrollment/registered wage per person and first-month status. Written BR-9a covers monthly-salaried regular months regardless of days, first month at ≥16 days, and daily wage at ≥16 days; the workbook/corpus uses ≥16 for all types.",
         "aliases": [employee["alias"] for employee in employees],
         "sources": ["SALARY!C28:C88", "SALARY!BK28:BK88", "tools/corpus/units/05-cementra-main.py", "docs/requirements.md BR-9a–BR-9d"]},
        {"id": "OR-04", "question": "Confirm actual hire/termination dates for observed attendance boundaries; first/last attendance is not employment evidence.",
         "aliases": [employee["alias"] for employee in employees if employee["first_positive_work_day"] not in (None, 1) or employee["last_positive_work_day"] not in (None, 31)],
         "sources": ["SALARY!F28:AJ88", "docs/requirements.md BR-6a", "qa/coverage/GAPS.md G-51"]},
        {"id": "OR-05", "question": "Confirm each signed فروقات amount and its reason/provenance before treating the manual value as an approved adjustment.",
         "aliases": [employee["alias"] for employee in employees if employee["payslip_lines"]["salary_difference"]["workbook"]["amount"] not in (None, "0")],
         "sources": ["SALARY!BE28:BE87", "docs/requirements.md BR-16"]},
        {"id": "OR-06", "question": "Confirm M33's 72 manual sick hours, approval, leave tier and balance; Sick has no exact matching name.",
         "aliases": ["M33"], "sources": ["SALARY!BF60:BG60", "Sick!B2:C28", "docs/requirements.md BR-10a/BR-10b"]},
        {"id": "OR-07", "question": "Confirm current/old advance grants, installment dates, remaining principal and the reordered-name M39 ledger candidate.",
         "aliases": [employee["alias"] for employee in employees if employee["payslip_lines"]["advance_recovery"]["workbook"]["amount"] not in (None, "0")],
         "sources": ["SALARY!BY28:BY88", "SALARY!BL28:BM88", "SALARY!BQ28:BQ88", "سلف!A2:D207"]},
        {"id": "OR-08", "question": "Confirm income-tax setup and taxable basis; 0 is only the G-28 comparison convention.",
         "aliases": [employee["alias"] for employee in employees], "sources": ["qa/coverage/GAPS.md G-28", "docs/phases/DECISIONS.md DD-5"]},
        {"id": "OR-09", "question": "Confirm whether May 1 Labour Day applies to this client; the workbook's M roster does not mark it PH.",
         "aliases": [employee["alias"] for employee in employees], "sources": ["SALARY!F4:AJ4", "https://www.cbj.gov.jo/ebv4.0/root_storage/en/eb_list_page/banks_holidays_2026.pdf"]},
        {"id": "OR-10", "question": "Confirm D/BA allowance exceptions (M17 manual BA44=25, M59 BA86=25/21) and allowance rounding mode.",
         "aliases": ["M17", "M59"], "sources": ["SALARY!D44:BA44", "SALARY!D86:BA86", "tools/corpus/units/05-cementra-main.py", "docs/phases/DECISIONS.md DD-14"]},
    ]

    source_inconsistencies = [
        {"id": item.get("id"), "kind": item.get("kind"), "issue": item.get("issue"), "sources": item.get("sources")}
        for item in checks.get("source_inconsistencies", [])
    ]
    grouped_owner_items: dict[str, list[dict[str, Any]]] = {}
    for item in all_owner_items:
        if item.get("category") in {"holiday_allowance", "allowances", "advance_recovery", "social_security"}:
            grouped_owner_items.setdefault(item["category"], []).append(item)
    for category in ("holiday_allowance", "allowances", "advance_recovery", "social_security"):
        items = grouped_owner_items.get(category, [])
        if not items:
            continue
        grouped_sources: dict[str, Any] = {}
        for item in items:
            for candidate in item.get("workbook_sources", []) + item.get("written_rule_sources", []):
                grouped_sources.setdefault(json.dumps(candidate, ensure_ascii=False, sort_keys=True), candidate)
        owner_rulings.append({
            "id": f"OR-{len(owner_rulings)+1:02d}",
            "category": category,
            "question": items[0]["question"],
            "sources": list(grouped_sources.values()),
            "aliases": [item["alias"] for item in items],
            "per_alias": [{key: item[key] for key in (
                "alias", "workbook_amount", "system_by_written_rule_amount",
                "workbook_quantity_hours", "system_by_written_rule_quantity_hours",
                "workbook_embedded_component_amount", "system_by_written_rule_embedded_component_amount",
                "may_attended_days_in_window", "attended_PH_days", "attended_before_PH", "attended_after_PH",
                "contract_window_candidate_hours", "contract_window_candidate_amount",
                "PH_block_window_candidate_hours", "PH_block_window_candidate_amount",
                "workbook_sources", "written_rule_sources", "question") if key in item}
                for item in items],
        })
    expected = {
        "schema_version": 1,
        "client": "cementra-main",
        "period": "2026-05",
        "timezone": "Asia/Amman",
        "currency": "JOD",
        "source_workbook": "docs/files-sent-from-them/Cementra Salary_5_2026.xlsx",
        "contract_model": "person_aggregate; one SALARY row per alias; no concurrent second contract evidenced",
        "basis": [
            "Workbook amounts and daily classifications come only from the formula-audited reference/employees.json; sources retain workbook cell coordinates.",
            "Written classifications/pay derive from docs/requirements.md, docs/PRD.md and tools/corpus/units/05-cementra-main.py; no API, database, UI, or system output was read.",
            "M20/M61 remain separate SALARY row aliases. M61 has a workbook net but no defensible written-rule pay model/rate/pattern.",
            "The paid-rest oracle uses BR-6a weighted Sat–Thu completion with PH-inclusive pattern hours, min 3 qualifying roster days, contract-employed days, and FR-FRI-5's full first partial week. Nine listed monthly joiners use their first workbook day as an explicit assumed contract start; others use full-May pending dates.",
            "Monthly displayed basic is one folded money line (PD-364 / PRD §5.5.1): basic + BR-6a rest entitlement + BR-8 holiday-allowance hours at C/248. Component hours remain separate with amount 0. Workbook SALARY!AV is already the folded line.",
            "The Cementra May cells support denial_cutoff=3 over attended days in the May contract window, not the PH block: only M19 (one day) and M36 (two days) have no Friday!AV lump, while zero/one PH-attendance cases retain 48. Strict before/after continuity remains the written rule; M16 and M33 contradict it in the workbook.",
        ],
        "rounding": {
            "hour_calculation": "exact Decimal from workbook hours; no intermediate hour rounding",
            "money_calculation": "exact Decimal; no intermediate rounding except general allowance at 2 dp ROUND_HALF_UP as a labelled convention because the profile gives precision but not mode",
            "bank_net": "TRUNC(net,2) toward zero under BR-13",
            "workbook_formula_precision": "retain cached formula precision; formula recomputation tolerance 1e-9 only for cache comparison",
        },
        "conventions": [
            "No hire or termination date is inferred from first/last attendance; 31 employed days is the full-month candidate used only for BR-6a calculations pending dates.",
            "The social-security system candidate applies written BR-9a: monthly regular months are covered regardless of days, first month and daily wage require ≥16 dates; the Cementra-main workbook/corpus threshold is ≥16 for all types. Registration/enrollment and hire month are unconfirmed.",
            "Income tax is 0 only under the explicit G-28 workaround.",
            "No sale rate or invoice evidence is present; billing is not priced.",
        ],
        "owner_ruling_needed": owner_rulings,
        "source_inconsistencies": source_inconsistencies,
        "employees": employees,
    }
    OUTPUT.write_text(json.dumps(expected, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    write_setup_inputs(reference, checks, employees)
    print(f"Wrote {OUTPUT.relative_to(ROOT)}: {len(employees)} people, {sum(len(row['expected_classification_by_day']) for row in employees)} days, {len(owner_rulings)} owner rulings.")


if __name__ == "__main__":
    main()
