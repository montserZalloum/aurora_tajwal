#!/usr/bin/env python3
"""Build the GAS May 2026 oracle from the reviewed workbook reference and written rules."""
from __future__ import annotations

import json
from decimal import Decimal, ROUND_DOWN
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[7]
REFERENCE = ROOT / "qa/coverage/2026-05/gas/reference/employees.json"
OUTPUT = Path(__file__).resolve().parent / "expected.json"
ACCEPTANCES_OUTPUT = ROOT / "qa/coverage/2026-05/gas/punches/ot-and-acceptances.json"
PERIOD = "2026-05"
CENT = Decimal("0.01")
ZERO = Decimal(0)
HOUR_TOLERANCE = Decimal("0.000001")
SS_ENROLLED = {"G01", "G03", "G04", "G07", "G08", "G09", "G10", "G15", "G16", "G17"}
SS_CLIENT_INPUT = {"G11", "G14"}
SS_REGISTERED_WAGE = Decimal("290")
ADVANCE_INSTALLMENTS = {
    "G01": Decimal("100"), "G04": Decimal("70"), "G07": Decimal("50"),
    "G08": Decimal("200"), "G09": Decimal("50"), "G15": Decimal("50"), "G17": Decimal("50"),
}
ADVANCE_CLIENT_INPUT = {"G05", "G06", "G11", "G12", "G14"}
ANNUAL_TAX_EXEMPTION = Decimal("9000")
JORDAN_2026_TAX_BRACKETS = [
    (Decimal("0"), Decimal("5000"), Decimal("0.05")),
    (Decimal("5000"), Decimal("10000"), Decimal("0.10")),
    (Decimal("10000"), Decimal("15000"), Decimal("0.15")),
    (Decimal("15000"), Decimal("20000"), Decimal("0.20")),
    (Decimal("20000"), Decimal("1000000"), Decimal("0.25")),
    (Decimal("1000000"), None, Decimal("0.30")),
]


def read_json(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        result = json.load(handle)
    if not isinstance(result, dict):
        raise ValueError(f"Expected a JSON object: {path}")
    return result


def dec(value: Any) -> Decimal:
    if value in (None, "") or isinstance(value, bool):
        return ZERO
    return Decimal(str(value))


def text(value: Decimal | None) -> str | None:
    return None if value is None else format(value, "f")


def record(employee: dict[str, Any], column: str) -> dict[str, Any] | None:
    value = employee.get("salary_columns", {}).get(column)
    return value if isinstance(value, dict) else None


def money(employee: dict[str, Any], column: str) -> Decimal:
    value = record(employee, column)
    return dec(value.get("value") if value else None)


def ref_string(source: Any) -> str | None:
    if not isinstance(source, dict):
        return None
    sheet, cell = source.get("sheet"), source.get("cell")
    return f"{sheet}!{cell}" if sheet and cell else None


def column_source(employee: dict[str, Any], column: str) -> list[str]:
    value = record(employee, column)
    reference = ref_string(value.get("source") if value else None)
    return [reference] if reference else []


def first_day_and_last(employee: dict[str, Any]) -> tuple[str | None, str | None]:
    worked = [day["date"] for day in employee["days"] if dec(day["salary_grid_hours"]["value"]) > 0]
    return (worked[0], worked[-1]) if worked else (None, None)


def classify(actual: Decimal, roster_code: Any, roster_hours: Decimal) -> tuple[str, dict[str, Decimal]]:
    classes = {"basic": ZERO, "overtime": ZERO, "rest_day_work": ZERO, "public_holiday_work": ZERO}
    code = str(roster_code).strip() if roster_code not in (None, "") else ""
    if code == "PH":
        classes["public_holiday_work"] = actual
        state = "public_holiday_unworked" if actual == 0 else "public_holiday_work"
    elif roster_hours > 0:
        classes["basic"] = min(actual, roster_hours)
        classes["overtime"] = max(actual - roster_hours, ZERO)
        state = "rostered_workday_no_attendance" if actual == 0 else (
            "basic_and_overtime" if classes["overtime"] > 0 else "basic_work"
        )
    elif actual > 0:
        classes["rest_day_work"] = actual
        state = "off_pattern_work"
    else:
        state = "rest_day"
    return state, classes


def hour_map(classes: dict[str, Decimal]) -> dict[str, str]:
    return {key: text(value) or "0" for key, value in classes.items()}


def line(amount: Decimal | None, status: str, sources: list[str], basis: str,
         quantity_hours: Decimal | None = None, **extra: Any) -> dict[str, Any]:
    result: dict[str, Any] = {
        "amount": text(amount),
        "status": status,
        "sources": sources,
        "basis": basis,
    }
    if quantity_hours is not None:
        result["quantity_hours"] = text(quantity_hours)
    result.update(extra)
    return result


def workbook_classes(day: dict[str, Any]) -> dict[str, Decimal]:
    source = day["classified_hours"]
    return {
        "basic": dec(source["basic"]["value"]),
        "overtime": dec(source["overtime"]["value"]),
        "rest_day_work": dec(source["rest_day"]["value"]),
        "public_holiday_work": dec(source["public_holiday"]["value"]),
    }


def day_source_list(day: dict[str, Any]) -> list[str]:
    sources = [
        ref_string(day["salary_grid_hours"]["source"]),
        ref_string(day["pattern_roster_code"]["source"]),
    ]
    sources.extend(ref_string(value["source"]) for value in day["classified_hours"].values())
    return [value for value in sources if value]


def advance_rows(employee: dict[str, Any]) -> list[dict[str, Any]]:
    rows = employee.get("advance_records", [])
    return [row for row in rows if isinstance(row, dict)]


def allowance_amount(employee: dict[str, Any], system_classes: list[dict[str, Any]]) -> Decimal:
    daily_allowance = money(employee, "D")
    if daily_allowance == 0:
        return ZERO
    positive_basic_days = sum(
        1 for day in system_classes
        if dec(day["system_by_written_rule"]["classes"]["basic"]) > 0
    )
    pattern_days = sum(
        1 for day in employee["days"]
        if dec(day["roster_hours"]["value"]) > 0 and day["pattern_roster_code"]["value"] != "PH"
    )
    return daily_allowance * Decimal(positive_basic_days) / Decimal(pattern_days or 1)


def annual_tax_from_monthly_base(monthly_base: Decimal) -> Decimal:
    """Apply the repo's Jordan-2026 annual ladder to one person's annualised monthly base."""
    taxable = max(monthly_base * Decimal(12) - ANNUAL_TAX_EXEMPTION, ZERO)
    tax = ZERO
    for lower, upper, rate in JORDAN_2026_TAX_BRACKETS:
        if taxable <= lower:
            break
        width = taxable - lower if upper is None else min(taxable, upper) - lower
        if width > 0:
            tax += width * rate
        if upper is None or taxable <= upper:
            break
    return tax / Decimal(12)


def line_source(employee: dict[str, Any], *columns: str) -> list[str]:
    result: list[str] = []
    for column in columns:
        result.extend(column_source(employee, column))
    return result


def build_employee(employee: dict[str, Any]) -> dict[str, Any]:
    alias = employee["alias"]
    attendance_type = employee["attendance_type"]["value"]
    is_shift = attendance_type == "شفتات"
    pattern = employee["pattern_code"]["value"]
    required = dec(employee["required_hours"]["value"])
    nominal_salary = money(employee, "C")
    hourly_shift_rate = nominal_salary / required if is_shift and required else ZERO
    worked_dates = [day for day in employee["days"] if dec(day["salary_grid_hours"]["value"]) > 0]
    attendance_days = len(worked_dates)
    first, last = first_day_and_last(employee)

    days: list[dict[str, Any]] = []
    system_class_totals = {"basic": ZERO, "overtime": ZERO, "rest_day_work": ZERO, "public_holiday_work": ZERO}
    for day in employee["days"]:
        actual = dec(day["salary_grid_hours"]["value"])
        roster_code = day["pattern_roster_code"]["value"]
        roster_hours = dec(day["roster_hours"]["value"])
        system_state, system_classes = classify(actual, roster_code, roster_hours)
        existing_classes = workbook_classes(day)
        if roster_code == "PH":
            workbook_state = "public_holiday_unworked" if actual == 0 else "public_holiday_work"
        elif actual == 0:
            workbook_state = "rostered_workday_no_attendance" if roster_hours > 0 else "rest_day"
        elif existing_classes["rest_day_work"] > 0:
            workbook_state = "off_pattern_work"
        elif existing_classes["overtime"] > 0:
            workbook_state = "basic_and_overtime"
        else:
            workbook_state = "basic_work"
        workbook_continuity = sum(existing_classes.values(), ZERO)
        system_continuity = sum(system_classes.values(), ZERO)
        for kind in system_class_totals:
            system_class_totals[kind] += system_classes[kind]
        source_cell = day["salary_grid_hours"]["source"].get("cell")
        off_pattern = actual > 0 and str(roster_code or "").strip() != "PH" and roster_hours == 0
        shortfall = max(roster_hours - actual, ZERO) if roster_hours > 0 and roster_code != "PH" else ZERO
        days.append({
            "date": day["date"],
            "actual_hours": text(actual),
            "source_cell": ref_string(day["salary_grid_hours"]["source"]),
            "roster": {
                "code": roster_code,
                "hours": text(roster_hours),
                "source_cell": ref_string(day["pattern_roster_code"]["source"]),
            },
            "workbook": {
                "state": workbook_state,
                "classes": hour_map(existing_classes),
                "continuity_hours": text(workbook_continuity),
                "continuity_delta_hours": text(workbook_continuity - actual),
                "continuity_within_0_000001h": abs(workbook_continuity - actual) <= HOUR_TOLERANCE,
                "sources": day_source_list(day),
            },
            "system_by_written_rule": {
                "state": system_state,
                "classes": hour_map(system_classes),
                "continuity_hours": text(system_continuity),
                "continuity_delta_hours": text(system_continuity - actual),
                "continuity_within_0_000001h": abs(system_continuity - actual) <= HOUR_TOLERANCE,
                "rostered_shortfall_hours": text(shortfall),
                "off_pattern_work": off_pattern,
                "basis": "BR-1: PH code takes priority; otherwise basic=min(actual, roster), OT=max(actual−roster,0), and actual work on a blank roster day is rest-day work.",
                "sources": [ref_string(day["salary_grid_hours"]["source"]), ref_string(day["pattern_roster_code"]["source"])],
            },
        })

    basic_hours = system_class_totals["basic"]
    overtime_hours = system_class_totals["overtime"]
    rest_hours = system_class_totals["rest_day_work"]
    ph_hours = system_class_totals["public_holiday_work"]
    if is_shift:
        system_basic = basic_hours * hourly_shift_rate
        system_ot = overtime_hours * hourly_shift_rate * Decimal("1.25")
        system_rest = rest_hours * hourly_shift_rate * Decimal("1.25")
        system_ph = ph_hours * hourly_shift_rate * Decimal("1.5")
        basic_basis = f"{text(basic_hours)} basic hours × C {text(nominal_salary)} JOD ÷ required {text(required)} h; monthly basic output is one folded line (lesson 26/PD-364)."
        ot_basis = f"{text(overtime_hours)} OT hours × C ÷ required × 1.25; BR-3/PD-383 uses the basic denominator."
        rest_basis = f"{text(rest_hours)} rest-day hours × C ÷ required × 1.25; PD-428."
        ph_basis = f"{text(ph_hours)} PH hours × C ÷ required × 1.5; BR-2."
        holiday_allowance_basis = "Zero: Shifts is the monthly pay unit but the Shifts attendance type is not entitled to unworked-PH allowance under the BR-2 matrix."
    else:
        system_basic = basic_hours / Decimal(8) * Decimal(14)
        system_ot = overtime_hours * Decimal(1)
        system_rest = rest_hours * Decimal(1)
        system_ph = ZERO
        basic_basis = f"{text(basic_hours)} basic hours ÷ 8 × site rate 14 JOD. C {text(nominal_salary)} is a workbook nominal base; it is not the daily basic formula."
        ot_basis = f"{text(overtime_hours)} hours × flat 1 JOD/hour; corpus daily-wage rule."
        rest_basis = f"{text(rest_hours)} hours × flat 1 JOD/hour; no K rest day occurs in this month."
        ph_basis = "Zero: K is never marked PH and daily-wage has no PH premium in the written matrix."
        holiday_allowance_basis = "Zero: daily-wage is not entitled to unworked-PH allowance under the BR-2 matrix."

    general_allowance = allowance_amount(employee, days)
    personal_allowance = money(employee, "BB")
    bonus = money(employee, "BC")
    system_allowances = general_allowance + personal_allowance + bonus
    salary_difference = money(employee, "BE")
    sick_observed_hours = sum((dec(row["hours"]["value"]) for row in employee.get("sick_records", []) if isinstance(row, dict)), ZERO)
    # The only observed Sick row (G14) has no dates; this convention enters no leave.
    sick_hours = ZERO
    annual_hours = dec(record(employee, "BH").get("value") if record(employee, "BH") else None)
    ledger = advance_rows(employee)
    ledger_total = sum((dec(row["amount"]["value"]) for row in ledger if isinstance(row.get("amount"), dict)), ZERO)
    ledger_has_amount = ledger_total > 0

    # CONVENTION SS-BK: apply the workbook's observed 21.75 roster to the named aliases.
    if is_shift and alias in SS_ENROLLED:
        system_ss = SS_REGISTERED_WAGE * Decimal("0.075")
        ss_status = "convention"
        ss_basis = "CONVENTION SS-BK: enrolled alias, registered wage 290 JOD × 7.5% = 21.75 JOD; hire date placeholder is 2026-01-01, so this is not a first month."
    elif is_shift and alias in SS_CLIENT_INPUT:
        system_ss = ZERO
        ss_status = "client_input"
        ss_basis = "CONVENTION SS-BK treats blank-BK G11/G14 as not enrolled (0 JOD); confirm enrollment with the client."
    else:
        system_ss = ZERO
        ss_status = "not_applicable" if attendance_days < 16 else "client_input"
        ss_basis = f"BR-9a daily-wage coverage requires 16 attended dates; observed {attendance_days}/16, so expected employee SS is 0 JOD."

    workbook_basic = money(employee, "AV")
    workbook_ot = money(employee, "AW")
    workbook_ph = money(employee, "AX")
    workbook_rest = money(employee, "AY")
    workbook_allowances = money(employee, "BD")
    workbook_sick = money(employee, "BG")
    workbook_annual = money(employee, "BI")
    workbook_gross = money(employee, "BJ")
    workbook_net = money(employee, "BP")
    workbook_bank_net = money(employee, "BU")
    workbook_current_advance = money(employee, "BL")
    workbook_old_advance = money(employee, "BM")
    workbook_ss = money(employee, "BK")
    workbook_other_deductions = money(employee, "BN")
    workbook_holiday_hours = money(employee, "AP")

    if alias in ADVANCE_INSTALLMENTS:
        system_current_advance = ADVANCE_INSTALLMENTS[alias]
        system_advance_status = "convention"
        advance_basis = "CONVENTION ADV-BL: the posted SALARY BL is the May instalment; current advance amount = instalment = BL."
    elif alias in ADVANCE_CLIENT_INPUT:
        system_current_advance = ZERO
        system_advance_status = "client_input"
        advance_basis = "CONVENTION ADV-BL: no May recovery without a posted BL; ledger-only rows or the no-key voucher need client confirmation."
    else:
        system_current_advance = ZERO
        system_advance_status = "not_applicable"
        advance_basis = "No positive ledger row or posted BL is mapped to this person; no current-period repayment is evidenced."
    system_old_advance = ZERO

    sick_system = ZERO
    sick_status = "client_input" if sick_observed_hours > 0 else "not_applicable"
    sick_basis = ("CONVENTION SICK-NONE: G14's 48 aggregate Sick hours have no dates, so nothing is entered; expected pay is 0 JOD on both sides. SI-009 records BF41's manual zero. Client must supply dated leave if any is to be entered."
                  if sick_observed_hours > 0 else "No dated, approved Sick hours are present; no leave is entered.")
    system_annual = ZERO
    other_deductions = ZERO
    system_gross = system_basic + system_ot + system_rest + system_ph + system_allowances + salary_difference + sick_system + system_annual
    tax = annual_tax_from_monthly_base(system_gross)
    system_net = system_gross - system_ss - system_current_advance - system_old_advance - other_deductions - tax
    bank_net = system_net.quantize(CENT, rounding=ROUND_DOWN)

    workbook_sources = {
        "basic": line_source(employee, "AV", "AM", "AP"),
        "overtime": line_source(employee, "AW", "AN"),
        "rest_day_work": line_source(employee, "AY", "AQ"),
        "public_holiday_work_pay": line_source(employee, "AX", "AO"),
        "holiday_allowance": line_source(employee, "AP"),
        "allowances": line_source(employee, "BA", "BB", "BC", "BD"),
        "sick_leave_pay": line_source(employee, "BF", "BG"),
        "annual_leave_pay": line_source(employee, "BH", "BI"),
        "salary_difference": line_source(employee, "BE"),
        "advance_repayment_current": line_source(employee, "BL"),
        "advance_repayment_old": line_source(employee, "BM"),
        "other_deductions": line_source(employee, "BN"),
        "social_security": line_source(employee, "BK"),
        "gross": line_source(employee, "BJ"),
        "net": line_source(employee, "BP"),
        "bank_net": line_source(employee, "BU"),
    }
    system_sources = {
        "basic": ["docs/requirements.md BR-1, BR-3, BR-4", "docs/phases/DECISIONS.md PD-364", "SALARY pattern and basic-class hours"],
        "overtime": ["docs/requirements.md BR-1, BR-2, BR-3, BR-21", "docs/phases/DECISIONS.md PD-383"],
        "rest_day_work": ["docs/requirements.md BR-1, BR-2, BR-3", "docs/phases/DECISIONS.md PD-383, PD-428"],
        "public_holiday_work_pay": ["docs/requirements.md BR-1, BR-2, BR-3", "docs/phases/DECISIONS.md PD-383", "SALARY pattern PH markers"],
        "holiday_allowance": ["docs/requirements.md §4.4 BR-2", "docs/PRD.md §5.4.2"],
        "allowances": ["docs/requirements.md BR-11", "SALARY!D28:D44", "SALARY pattern"],
        "sick_leave_pay": ["docs/requirements.md BR-10, BR-10a, BR-10b", "Sick ledger", "SALARY BF/BG"],
        "annual_leave_pay": ["docs/requirements.md BR-10, BR-10a, BR-10b", "SALARY BH/BI"],
        "salary_difference": ["docs/requirements.md FR-PAY-8", "SALARY!BE28:BE44"],
        "advance_repayment_current": ["docs/requirements.md BR-12", "سلف ledger and salary BL"],
        "advance_repayment_old": ["docs/requirements.md BR-12", "SALARY!BM28:BM44"],
        "other_deductions": ["docs/requirements.md BR-9 and BR-16", "خصومات ledger"],
        "social_security": ["docs/requirements.md BR-9a, BR-9c, BR-9d", "SALARY!BK28:BK44"],
        "income_tax": ["qa/coverage/GAPS.md G-28 (TAX-JO2026 workaround)", "api/db/seed/p5/tax-brackets.ts data: JORDAN_2026_INCOME_TAX_BRACKETS and INCOME_TAX_ANNUAL_EXEMPTION", "docs/phases/DECISIONS.md DD-5"],
        "gross": ["docs/requirements.md BR-1, BR-2, BR-3, BR-10, BR-11"],
        "net": ["docs/requirements.md BR-9a, BR-12, BR-13", "INV-12 person-level net"],
        "bank_net": ["docs/requirements.md BR-13"],
    }
    ss_metadata = {"enrolled": alias in SS_ENROLLED, "hire_date": "2026-01-01" if alias in SS_ENROLLED else "2026-05-01"}
    if alias in SS_ENROLLED:
        ss_metadata.update({"registered_wage": text(SS_REGISTERED_WAGE), "employee_rate": "0.075"})
    if alias in SS_CLIENT_INPUT:
        ss_metadata["client_input_required"] = True

    def pair(category: str, workbook_amount: Decimal, system_amount: Decimal,
             system_status: str = "derived", basis: str = "", quantity: Decimal | None = None,
             workbook_basis: str = "SALARY cached value; formula recomputed by the reference self-check.",
             extra_system: dict[str, Any] | None = None,
             extra_workbook: dict[str, Any] | None = None) -> dict[str, Any]:
        wb = line(workbook_amount, "reference", workbook_sources.get(category, []), workbook_basis, quantity)
        if extra_workbook:
            wb.update(extra_workbook)
        sys_line = line(system_amount, system_status, system_sources.get(category, []), basis or "Written-rule computation from the source attendance and pay inputs.", quantity)
        if extra_system:
            sys_line.update(extra_system)
        return {"workbook": wb, "system_by_written_rule": sys_line}

    payslip_lines = {
        "basic": pair("basic", workbook_basic, system_basic, system_status="derived" if system_basic != 0 else "not_applicable", basis=basic_basis, quantity=basic_hours,
                       workbook_basis="SALARY!AV is the workbook's Basic output; shift formula reads basic hours plus a dead Friday!AX cell; daily formula uses 14 JOD per 8 h.",
                       extra_system={"folded_monthly_components": ["rest_entitlement", "holiday_allowance"], "folded_amount": "0"}),
        "overtime": pair("overtime", workbook_ot, system_ot, system_status="derived" if system_ot != 0 else "not_applicable", basis=ot_basis, quantity=overtime_hours,
                         workbook_basis="SALARY!AW; shift premiums use C÷248, daily OT is flat 1 JOD/hour.",
                         extra_workbook={"decided_difference": "PD-383"} if is_shift and workbook_ot != system_ot else None),
        "rest_day_work": pair("rest_day_work", workbook_rest, system_rest,
                              system_status="derived" if system_rest != 0 else "not_applicable",
                              basis=rest_basis, quantity=rest_hours,
                              workbook_basis="SALARY!AY; shift rest hours use C÷248×1.25; daily rest hours use 1 JOD/hour.",
                              extra_workbook={"decided_difference": "PD-383", "also_decided_by": "PD-428"} if is_shift and workbook_rest != system_rest else None),
        "public_holiday_work_pay": pair("public_holiday_work_pay", workbook_ph, system_ph,
                                        system_status="derived" if system_ph != 0 else "not_applicable",
                                        basis=ph_basis, quantity=ph_hours,
                                        workbook_basis="SALARY!AX; actual hours on PH-coded pattern dates are priced from C÷248×1.5.",
                                        extra_workbook={"decided_difference": "PD-383"} if is_shift and workbook_ph != system_ph else None),
        "holiday_allowance": pair("holiday_allowance", ZERO, ZERO, basis=holiday_allowance_basis,
                                  system_status="not_applicable",
                                  quantity=workbook_holiday_hours,
                                  workbook_basis=f"SALARY!AP={text(workbook_holiday_hours)} hours; it links through dead Friday!AU and is not a separate paid amount. Corpus profile rest_holiday=none; actual PH work remains a separate line.",
                                  extra_system={"entitled": False}),
        "allowances": pair("allowances", workbook_allowances, system_allowances, system_status="derived" if system_allowances != 0 else "not_applicable", basis="General D allowance × positive basic days ÷ numeric pattern workdays (BR-11), plus unprorated BB/BC.",
                           extra_workbook={"components": {"general": text(money(employee, "BA")), "personal": text(money(employee, "BB")), "bonus": text(money(employee, "BC"))}},
                           extra_system={"components": {"general": text(general_allowance), "personal": text(personal_allowance), "bonus": text(bonus)}}),
        "sick_leave_pay": pair("sick_leave_pay", workbook_sick, sick_system, system_status=sick_status,
                                basis=sick_basis, quantity=sick_hours,
                                workbook_basis="SALARY!BF41/BG41 are manual 0 despite Sick!B23:C23's undated 48 h (SI-009)." if sick_observed_hours else "No Sick hours matched to this person.",
                                extra_system={"observed_undated_hours": text(sick_observed_hours), "client_input_required": True} if sick_observed_hours else None),
        "annual_leave_pay": pair("annual_leave_pay", workbook_annual, system_annual, basis="No dated approved annual leave or annual-hours input is present.",
                                 system_status="not_applicable", quantity=annual_hours),
        "salary_difference": pair("salary_difference", money(employee, "BE"), salary_difference, system_status="derived" if salary_difference != 0 else "not_applicable", basis="No nonzero signed فروقات input is recorded."),
        "advance_repayment_current": pair("advance_repayment_current", workbook_current_advance, system_current_advance,
                                           system_status=system_advance_status, basis=advance_basis,
                                           extra_system={"ledger_grant_total": text(ledger_total), "ledger_rows": [row["row"] for row in ledger], "client_input_required": alias in ADVANCE_CLIENT_INPUT} if ledger_has_amount or alias in ADVANCE_CLIENT_INPUT else None),
        "advance_repayment_old": pair("advance_repayment_old", workbook_old_advance, system_old_advance,
                                       system_status="not_applicable", basis="No prior-balance amount appears in SALARY!BM; obtain opening/old balance separately if one exists."),
        "advance_repayment_total": pair("advance_repayment_total", workbook_current_advance + workbook_old_advance,
                                         system_current_advance + system_old_advance,
                                         system_status=system_advance_status, basis=advance_basis,
                                         extra_system={"ledger_grant_total": text(ledger_total), "ledger_rows": [row["row"] for row in ledger], "client_input_required": alias in ADVANCE_CLIENT_INPUT} if ledger_has_amount or alias in ADVANCE_CLIENT_INPUT else None),
        "other_deductions": pair("other_deductions", workbook_other_deductions, other_deductions,
                                 system_status="not_applicable",
                                 basis="No named deduction rows exist on خصومات and the mapped salary deduction BN is zero."),
        "social_security": pair("social_security", workbook_ss, system_ss, system_status=ss_status,
                                basis=ss_basis,
                                extra_system=ss_metadata if is_shift else None),
        "income_tax": pair("income_tax", ZERO, tax, system_status="convention",
                           basis="CONVENTION TAX-JO2026 / G-28: annualise this person's positive earning lines × 12, subtract 9,000 JOD annual exemption, apply the repo's annual progressive bracket table, then divide by 12. DD-5 says the accountant must confirm; this is a UI workaround.",
                           workbook_basis="SALARY has no separate tax column/line; workbook-side tax is 0/not applicable.",
                           extra_workbook={"status": "not_applicable", "status_note": "not_applicable_no_workbook_tax_line"},
                           extra_system={"taxable_monthly_base": text(system_gross), "annualised_base": text(system_gross * Decimal(12)), "annual_exemption": text(ANNUAL_TAX_EXEMPTION), "bracket_source": "api/db/seed/p5/tax-brackets.ts:29-65 (static exemption, brackets and taxable-line data only)", "confirmed": False}),
        "gross": pair("gross", workbook_gross, system_gross,
                      system_status="derived",
                      basis="Sum basic, premiums, allowances, dated leave, and salary differences. Undated G14 Sick input is not entered under SICK-NONE."),
        "net": pair("net", workbook_net, system_net,
                    system_status="client_input" if alias in SS_CLIENT_INPUT | ADVANCE_CLIENT_INPUT or sick_observed_hours else "convention",
                    basis="Gross less employee SS, posted current/old advance installments, other deductions, and TAX-JO2026 tax; numeric total uses the labelled SS-BK/ADV-BL/SICK-NONE and tax conventions."),
        "bank_net": pair("bank_net", workbook_bank_net, bank_net,
                         system_status="client_input" if alias in SS_CLIENT_INPUT | ADVANCE_CLIENT_INPUT or sick_observed_hours else "convention",
                         basis="TRUNC(net, 2) toward zero after the labelled input and tax conventions are applied (BR-13)."),
    }

    off_pattern = [day["date"] for day in days if day["system_by_written_rule"]["off_pattern_work"]]
    shortfall_dates = [day["date"] for day in days if dec(day["system_by_written_rule"]["rostered_shortfall_hours"]) > 0]
    person = {
        "alias": alias,
        "name": employee["name"]["value"],
        "employee_number": employee["employee_number"]["value"],
        "salary_row": employee["salary_row"],
        "attendance_type": attendance_type,
        "pay_model": "shifts" if is_shift else "daily_wage",
        "pattern": pattern,
        "required_hours": text(required),
        "salary_or_nominal_base_jod": text(nominal_salary),
        "basic_hourly_rate_candidate": text(hourly_shift_rate) if is_shift else text(Decimal(14) / Decimal(8)),
        "attendance_days": attendance_days,
        "first_positive_workbook_date": first,
        "last_positive_workbook_date": last,
        "days": days,
        "off_pattern_work_dates": off_pattern,
        "rostered_shortfall_dates": shortfall_dates,
        "classification_totals_hours": {key: text(value) for key, value in system_class_totals.items()},
        "payslip_lines": payslip_lines,
        "payslip_scope": "One alias maps to one SALARY row/person. INV-12 is evaluated at this person total, not per grid day or employee-number serial.",
    }
    return person


def build_acceptances(employees: list[dict[str, Any]]) -> dict[str, Any]:
    overtime: list[dict[str, str]] = []
    rest: list[dict[str, str]] = []
    public_holiday: list[dict[str, str]] = []
    shortfalls: list[dict[str, str]] = []
    ot_totals = {employee["alias"]: ZERO for employee in employees}
    rest_totals = {employee["alias"]: ZERO for employee in employees}
    ph_totals = {employee["alias"]: ZERO for employee in employees}
    shortfall_counts = {employee["alias"]: 0 for employee in employees}
    for employee in employees:
        nominal = Decimal(12) if employee["attendance_type"] == "شفتات" else Decimal(8)
        for day in employee["days"]:
            actual = dec(day["actual_hours"])
            roster_hours = dec(day["roster"]["hours"])
            roster_code = day["roster"]["code"]
            if roster_hours > 0 and actual > nominal:
                excess = actual - nominal
                overtime.append({"alias": employee["alias"], "date": day["date"], "actual_hours": text(actual) or "0",
                                 "nominal_hours": text(nominal) or "0", "authorisation_hours": text(excess) or "0",
                                 "expected_classification": "overtime"})
                ot_totals[employee["alias"]] += excess
            if roster_code != "PH" and roster_hours == 0 and actual > 0:
                rest.append({"alias": employee["alias"], "date": day["date"], "hours": text(actual) or "0",
                             "expected_classification": "rest_day_work"})
                rest_totals[employee["alias"]] += actual
            if employee["attendance_type"] == "شفتات" and "2026-05-25" <= day["date"] <= "2026-05-30" and roster_code == "PH" and actual > 0:
                public_holiday.append({"alias": employee["alias"], "date": day["date"], "hours": text(actual) or "0",
                                       "expected_classification": "public_holiday_work"})
                ph_totals[employee["alias"]] += actual
            if roster_code != "PH" and roster_hours > 0 and actual < roster_hours:
                shortfalls.append({"alias": employee["alias"], "date": day["date"],
                                   "rostered_hours": text(roster_hours) or "0", "actual_hours": text(actual) or "0",
                                   "shortfall_hours": text(roster_hours - actual) or "0",
                                   "state": "no_attendance" if actual == 0 else "partial_attendance"})
                shortfall_counts[employee["alias"]] += 1
    return {
        "timezone": "Asia/Amman",
        "source": "reference/employees.json; actual workbook daily hours and pattern roster",
        "overtime_authorisations": {
            "nominal_hours_by_attendance_type": {"شفتات": "12", "يوميات": "8"},
            "rule": "Any positive excess above the attendance type's nominal shift hours on a rostered date; includes PH dates if actual exceeds nominal.",
            "entries": overtime,
            "totals_by_person_hours": {alias: text(value) or "0" for alias, value in ot_totals.items()},
            "total_hours": text(sum(ot_totals.values(), ZERO)) or "0",
        },
        "rest_day_work_acceptances": {
            "rule": "Positive actual hours on blank-roster, non-PH dates; each is an off-pattern work acceptance.",
            "entries": rest,
            "totals_by_person_hours": {alias: text(value) or "0" for alias, value in rest_totals.items()},
            "total_hours": text(sum(rest_totals.values(), ZERO)) or "0",
        },
        "public_holiday_work_acceptances": {
            "rule": "Every positive Shifts actual on workbook PH codes from May 25 through May 30; K is excluded because its pattern has no PH overlay.",
            "entries": public_holiday,
            "totals_by_person_hours": {alias: text(value) or "0" for alias, value in ph_totals.items()},
            "total_hours": text(sum(ph_totals.values(), ZERO)) or "0",
        },
        "roster_shortfall_or_absence": {
            "rule": "Rostered non-PH date with no or partial attendance; PH overlay dates are not regular roster queue items.",
            "entries": shortfalls,
            "counts_by_person": shortfall_counts,
            "total_person_dates": len(shortfalls),
        },
    }


def build() -> dict[str, Any]:
    reference = read_json(REFERENCE)
    employees = [build_employee(employee) for employee in reference["employees"]]
    acceptance_lists = build_acceptances(employees)
    client_inputs = [
        {"id": "CI-GAS-EMPLOYMENT-DATES", "aliases": [employee["alias"] for employee in employees], "input": "Confirm hire/start dates; use 2026-05-01 placeholder for all 17 and no end date in setup."},
        {"id": "CI-GAS-SS-ENROLLMENT", "aliases": ["G11", "G14"], "input": "Confirm SS enrollment/registered wage; convention treats both blank-BK Shifts rows as not enrolled."},
        {"id": "CI-GAS-ADVANCE-LEDGER", "aliases": sorted(ADVANCE_CLIENT_INPUT), "input": "Confirm vouchers, person keys, current/old status, dates and installment; no recovery is modeled without posted BL."},
        {"id": "CI-GAS-SICK-G14", "aliases": ["G14"], "input": "Provide dated/approved Sick leave and balance if any; undated 48 h is not entered (SICK-NONE; SI-009)."},
        {"id": "CI-GAS-TAX", "aliases": [employee["alias"] for employee in employees], "input": "Accountant to confirm Jordan-2026 bracket/exemption basis; TAX-JO2026 is a coverage workaround under G-28/DD-5."},
        {"id": "CI-GAS-SITE-ENTITY-BILLING", "aliases": [employee["alias"] for employee in employees], "input": "Confirm registration/site/work package, canonical job titles and department, and any sale-rate/PO/invoice billing scope."},
    ]
    return {
        "schema_version": 1,
        "client": "gas",
        "period": PERIOD,
        "timezone": "Asia/Amman",
        "currency": "JOD",
        "source_workbook": reference["source_workbook"],
        "basis": {
            "written_rules": [
                "docs/requirements.md BR-1, BR-2, BR-3, BR-4, BR-6, BR-9a, BR-10a, BR-10b, BR-11, BR-12, BR-13, BR-21",
                "docs/PRD.md §5.4.2, §5.5.3",
                "docs/phases/DECISIONS.md PD-364, PD-383, PD-428",
                "qa/coverage/PROMPT.md lessons 21, 23, 26, 28",
                "docs/operations-guide/OPEN_QUESTIONS.md Q-22 / E2E-006",
                "qa/coverage/GAPS.md G-28, G-50, G-54, G-63, G-64",
            ],
            "workbook_reference": "qa/coverage/2026-05/gas/reference/employees.json",
            "expected_source_policy": "Workbook cached values and written requirements only; TAX-JO2026 uses static bracket/exemption table data in api/db/seed/p5/tax-brackets.ts, not API logic, database, UI, or running-system output.",
        },
        "rounding": {
            "attendance": "Exact source decimal hours; no clock or intermediate rounding.",
            "payroll_lines": "Decimal precision retained; no intermediate rounding. Rates are calculated at full Decimal precision.",
            "bank_net": "Truncate toward zero to 2 decimal places only after net is computed (BR-13).",
            "money_encoding": "Every system_by_written_rule amount is a decimal string; use 0 with status not_applicable, convention, or client_input where the chosen rule yields zero. No null system amount is emitted.",
        },
        "owner_ruling_needed": [],
        "client_inputs_needed": client_inputs,
        "source_inconsistency_decided_differences": [
            {"decision": "PD-383", "line_families": ["overtime", "rest_day_work", "public_holiday_work_pay"], "reason": "Workbook Shifts premiums use C÷248; the written-rule denominator is C÷required hours. PD-383 rejects GAS's inverted ratio; PD-428 sets rest-day work ×1.25."}
        ],
        "employees": employees,
        "pre_entry_ot_and_acceptances": acceptance_lists,
        "off_pattern_work_dates": [
            {"alias": employee["alias"], "date": day["date"], "hours": day["actual_hours"], "expected_classification": "rest_day_work"}
            for employee in employees for day in employee["days"] if day["system_by_written_rule"]["off_pattern_work"]
        ],
        "invariants": {
            "continuity": "For every person-day, basic + overtime + rest-day work + public-holiday work equals recorded actual hours.",
            "net_scope": "INV-12 is person-level; one distinct normalized SALARY row equals one person in this cohort.",
            "null_system_amount_count": 0,
        },
    }


def main() -> None:
    result = build()
    system_nulls = [
        f"{employee['alias']}/{category}"
        for employee in result["employees"]
        for category, sides in employee["payslip_lines"].items()
        if sides["system_by_written_rule"].get("amount") is None
    ]
    result["invariants"]["null_system_amount_count"] = len(system_nulls)
    if system_nulls:
        raise ValueError("Null written-rule amounts: " + ", ".join(system_nulls))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    ACCEPTANCES_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    ACCEPTANCES_OUTPUT.write_text(json.dumps(result["pre_entry_ot_and_acceptances"], ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}: {len(result['employees'])} people; {sum(len(p['days']) for p in result['employees'])} person-days")
    print(f"Wrote {ACCEPTANCES_OUTPUT.relative_to(ROOT)}: {len(result['pre_entry_ot_and_acceptances']['overtime_authorisations']['entries'])} OT authorisations; {len(result['pre_entry_ot_and_acceptances']['rest_day_work_acceptances']['entries'])} rest-day and {len(result['pre_entry_ot_and_acceptances']['public_holiday_work_acceptances']['entries'])} PH acceptances")


if __name__ == "__main__":
    main()
