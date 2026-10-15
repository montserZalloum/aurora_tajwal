#!/usr/bin/env python3
"""Build run-local Golden adapters and run the shared payslip/hour comparators."""
from __future__ import annotations

import copy
import hashlib
import json
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

RUN = Path(__file__).resolve().parent.parent
REPO = RUN.parents[5]
DATA = RUN / "data"
SYSTEM = RUN / "system"
COMPARE = RUN / "compare"
EXPECTED_PATH = RUN / "calc" / "expected.json"
expected_bytes = EXPECTED_PATH.read_bytes()
expected = json.loads(expected_bytes)
world = json.loads((SYSTEM / "world2.json").read_text(encoding="utf-8"))
attendance = json.loads((SYSTEM / "attendance.json").read_text(encoding="utf-8"))
payslips = json.loads((SYSTEM / "payslips.json").read_text(encoding="utf-8"))

if payslips.get("database") != "tajwal_qa_maint05_202605_snap_computed_r2" or payslips.get("sequence") != 2:
    raise SystemExit("Maint comparison requires sequence-2 payslips from _snap_computed_r2.")
if attendance.get("database") != payslips.get("database") or attendance.get("runId") != payslips.get("run", {}).get("id"):
    raise SystemExit("Golden comparison requires the same immutable snapshot and sequence-2 payroll run.")

person_by_alias = {str(row["alias"]): row for row in world["persons"]}
contract_by_id = {str(row["id"]): row for row in world["contracts"]}
salary_row_by_alias = {str(row["alias"]): row.get("salary_row") for row in expected.get("employees", [])}
settlement_type = {
    "فروقات راتب — MAINT05 May 2026": "salary_difference",
    "خصم يدوي — MAINT05 May 2026": "manual_deduction",
}

def line_for_compare(line: dict, slip: dict) -> dict:
    original_type = str(line.get("lineType", ""))
    compare_type = original_type
    exact_amount = line.get("exactAmount") if line.get("exactAmount") is not None else line.get("amount")
    compare_amount = exact_amount
    if original_type == "settlement_component":
        try:
            compare_type = settlement_type[str(line["settlementCategory"])]
        except KeyError as error:
            raise ValueError(f"Unknown MAINT05 settlement category on line {line.get('id')}: {line.get('settlementCategory')}") from error
        # The oracle's `other_deductions` category is a positive deduction magnitude;
        # P-7 persists the adjustment with the signed negative pay effect. Normalize
        # only this comparator field and retain the negative persisted amount below.
        if compare_type == "manual_deduction":
            compare_amount = str(abs(Decimal(str(exact_amount))))
    elif original_type == "leave_pay":
        leave_name = str(line.get("leaveType") or "")
        if leave_name == "إجازة سنوية":
            compare_type = "annual_leave_pay"
        elif leave_name == "إجازة مرضية":
            compare_type = "sick_leave_pay"
        else:
            raise ValueError(f"Unknown leave type on MAINT05 leave-pay line {line.get('id')}: {leave_name!r}")
    return {
        "id": line.get("id"),
        "payslip_id": slip.get("payslipId"),
        "alias": slip.get("alias"),
        "contract_code": slip.get("contractKey"),
        "contract_key": slip.get("contractKey"),
        "contract_id": slip.get("contractId"),
        "salary_row": slip.get("salaryRow"),
        "line_type": compare_type,
        "original_line_type": original_type,
        "settlement_category": line.get("settlementCategory"),
        "hour_class": line.get("hourClass"),
        "quantity_seconds": line.get("quantitySeconds"),
        "quantity": line.get("quantity"),
        "quantity_hours": None if line.get("quantitySeconds") is None else str(line.get("quantitySeconds") / 3600),
        "unit_rate": line.get("unitRate"),
        # Compare full precision while retaining the four-decimal persisted amount.
        "amount": compare_amount,
        "exact_amount": exact_amount,
        "signed_amount": line.get("amount"),
        "persisted_amount": line.get("amount"),
        "payable": line.get("payable"),
        "source_status": line.get("sourceStatus"),
        "rule_id": line.get("ruleId"),
        "rule_set_id": line.get("ruleSetId"),
        "rule_set_version": line.get("ruleSetVersion"),
        "trace_id": line.get("traceId"),
        "adjustment_status": line.get("adjustmentStatus"),
        "sequence": line.get("sequence"),
    }

flat_lines: list[dict] = []
people: list[dict] = []
per_person = {str(row["alias"]): row for row in payslips.get("perPerson", [])}
for slip in payslips.get("slips", []):
    person = person_by_alias.get(str(slip.get("alias")))
    contract = contract_by_id.get(str(slip.get("contractId")))
    if not person or not contract:
        raise ValueError(f"Unmapped Maint slip alias/contract: {slip.get('alias')}/{slip.get('contractId')}")
    lines = [line_for_compare(line, slip) for line in slip.get("lines", [])]
    flat_lines.extend(lines)
    people.append({
        "alias": slip["alias"],
        "person_id": person["id"],
        "job_number": person["jobNumber"],
        "person_name": person["nameAr"],
        "payslip_id": slip["payslipId"],
        "status": slip["status"],
        "gross": slip["gross"],
        "deductions": slip["deductions"],
        "net": slip["net"],
        "ss_employee_amount": per_person[slip["alias"]]["ssEmployee"],
        "contract_code": slip["contractKey"],
        "contract_key": slip["contractKey"],
        "contract_id": slip["contractId"],
        "salary_row": salary_row_by_alias.get(slip["alias"]),
        "lines": lines,
    })

normalized = {
    "database": payslips["database"],
    "period": payslips["period"],
    "client": payslips.get("client"),
    "site": payslips.get("site"),
    "department": payslips.get("department"),
    "run_id": payslips["run"]["id"],
    "payroll_run_id": payslips["run"]["id"],
    "run_status": payslips["run"]["status"],
    "sequence": 2,
    "slip_granularity": payslips["slipGranularity"],
    "people": people,
    "lines": flat_lines,
    "social_security": payslips.get("socialSecurity", []),
    "advance_schedules": payslips.get("advances", []),
    "source_adapter": {
        "source": "system/payslips.json",
        "source_sha256": hashlib.sha256((SYSTEM / "payslips.json").read_bytes()).hexdigest(),
        "purpose": "Normalize settlement categories and leave types for the shared category-to-line comparator; deduction comparison uses positive magnitude per oracle convention while signed persisted amount remains on each line.",
        "settlement_category_mapping": settlement_type,
    },
}

# The product presents BL and BM instalments on one per-person advance_repayment
# line. Compare that persisted total against the independent oracle's BL+BM sum,
# while preserving the 41-row current/older split in system/payslips.json.
expected_adapter = copy.deepcopy(expected)
for employee in expected_adapter.get("employees", []):
    categories = employee.get("payslip_lines", {})
    current = categories.pop("advance_recovery", {})
    older = categories.pop("old_advance_recovery", {})
    combined = {}
    for side in ("workbook", "system_by_written_rule"):
        current_row = current.get(side, {}) if isinstance(current, dict) else {}
        older_row = older.get(side, {}) if isinstance(older, dict) else {}
        amounts = [Decimal(str(row.get("amount") or "0")) for row in (current_row, older_row)]
        combined[side] = {"amount": format(sum(amounts, Decimal(0)), "f"),
            "status": "derived", "sources": list(current_row.get("sources", [])) + list(older_row.get("sources", [])),
            "basis": "Adapter sum of current BL and older BM May instalments; individual plans and sequence-2 binding remain in the SQL readback."}
    categories["advance_repayment_total"] = combined

HOUR_MAP = {
    "basic": "basic",
    "overtime": "overtime",
    "rest_day": "rest_day_work",
    "public_holiday": "public_holiday_work",
}

def expected_day(day: dict, salary_row: int | None) -> dict:
    def map_classes(side: str) -> dict:
        source = day.get(side, {}).get("classes", {})
        return {target: source.get(source_key, "0") for target, source_key in HOUR_MAP.items()}
    return {
        "date": day["date"],
        "actual_hours": day.get("actual_hours", "0"),
        "owner_ruling_needed": day.get("owner_ruling_needed", []),
        "classification": {
            "workbook": map_classes("workbook"),
            "system_by_written_rule": map_classes("system_by_written_rule"),
        },
        "source_contract_rows": [salary_row] if salary_row is not None else [],
    }

expected_hours = copy.deepcopy(expected)
expected_hours["employees"] = [
    {
        "alias": employee["alias"],
        "owner_ruling_needed": employee.get("owner_ruling_needed", []),
        "days": [expected_day(day, employee.get("salary_row")) for day in employee.get("days", [])],
    }
    for employee in expected.get("employees", [])
]
expected_hours["source_adapter"] = {
    "source": "calc/expected.json employees[].days[].workbook/system_by_written_rule.classes",
    "source_sha256": hashlib.sha256(expected_bytes).hexdigest(),
    "purpose": "Map Maint rest_day_work/public_holiday_work labels to compare_hours.py's JPMC rest_day/public_holiday keys, copying hour values unchanged.",
    "class_mapping": HOUR_MAP,
}

line_map = {
    "basic": ["basic"],
    "overtime": ["overtime"],
    "rest_day_work": ["rest_day_work"],
    "rest_entitlement": ["rest_entitlement"],
    "holiday_allowance": ["holiday_allowance"],
    # The payslip schema persists this component as `holiday_work`.
    "public_holiday_work": ["holiday_work"],
    "allowances": ["allowance_general", "allowance_personal", "allowance_purpose"],
    "salary_difference": ["salary_difference"],
    "other_deductions": ["manual_deduction"],
    "annual_leave_pay": ["annual_leave_pay"],
    "sick_leave_pay": ["sick_leave_pay"],
    "advance_repayment_total": ["advance_repayment"],
    "social_security": ["ss_employee"],
    "income_tax": ["income_tax"],
}

def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

write_json(DATA / "stage2-maint05-payslips-comparator.json", normalized)
write_json(DATA / "stage2-maint05-hours-expected-adapter.json", expected_hours)
write_json(DATA / "stage2-maint05-line-map.json", line_map)
write_json(DATA / "stage2-maint05-payslips-expected-adapter.json", expected_adapter)
compare_payslips = REPO / "qa" / "coverage" / "tools" / "compare_payslips.py"
compare_hours = REPO / "qa" / "coverage" / "tools" / "compare_hours.py"
commands = [
    [sys.executable, str(compare_payslips), "--expected", str(DATA / "stage2-maint05-payslips-expected-adapter.json"),
     "--payslips", str(DATA / "stage2-maint05-payslips-comparator.json"),
     "--line-map", str(DATA / "stage2-maint05-line-map.json"), "--out-dir", str(COMPARE / "payslips")],
    [sys.executable, str(compare_hours), "--expected", str(DATA / "stage2-maint05-hours-expected-adapter.json"),
     "--attendance", str(SYSTEM / "attendance.json"), "--payslips", str(DATA / "stage2-maint05-payslips-comparator.json"),
     "--out-dir", str(COMPARE / "hours")],
]
for command in commands:
    subprocess.run(command, check=True)

print(json.dumps({"payslip_people": len(people), "payslip_lines": len(flat_lines),
    "attendance_records": len(attendance.get("records", [])), "hour_person_days": sum(len(row.get("days", [])) for row in expected_hours["employees"]),
    "outputs": ["compare/payslips", "compare/hours"]}, ensure_ascii=False))
