#!/usr/bin/env python3
"""Adapt GAS05's reference calculator and immutable payroll readback for shared comparators."""
import copy
import json
import subprocess
import sys
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

RUN = Path(__file__).resolve().parent.parent
DATA = RUN / "data"
SYSTEM = RUN / "system"
COMPARE = RUN / "compare"
EXPECTED_PATH = RUN / "calc" / "expected.json"
expected = json.loads(EXPECTED_PATH.read_text(encoding="utf-8"))
world = json.loads((SYSTEM / "world.json").read_text(encoding="utf-8"))
attendance = json.loads((SYSTEM / "attendance.json").read_text(encoding="utf-8"))
payslips = json.loads((SYSTEM / "payslips.json").read_text(encoding="utf-8"))

contract_by_id = {str(row["id"]): row for row in world["contracts"]}
person_by_alias = {str(row["alias"]): row for row in world["persons"]}


def payroll_classes(classification):
    classification = classification or {}
    return {
        "basic_seconds": int(classification.get("basicSeconds") or 0),
        "overtime_seconds": int(classification.get("overtimeSeconds") or 0),
        "rest_day_seconds": int(classification.get("restDaySeconds") or 0),
        "holiday_seconds": int(classification.get("holidaySeconds") or 0),
        "authorised_overtime_seconds": int(classification.get("authorizedOvertimeSeconds") or 0),
        "unauthorised_overtime_seconds": int(classification.get("unauthorizedOvertimeSeconds") or 0),
    }


HOUR_CLASSES = {
    "basic": "basic",
    "overtime": "overtime",
    "rest_day": "rest_day_work",
    "public_holiday": "public_holiday_work",
}


def expected_day(day, source_rows):
    def hour_text(value):
        # The reference calculator stores some two-decimal hours as binary-float tails (e.g. 2.8200000000000003).
        # Normalize only that representation noise to the source's hundredth-hour precision before the shared seconds comparator.
        return format(Decimal(str(value or "0")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")

    def classes(side):
        source = day.get(side, {}).get("classes", {})
        return {key: hour_text(source.get(source_key, "0")) for key, source_key in HOUR_CLASSES.items()}

    return {
        "date": day["date"],
        "actual_hours": hour_text(day.get("actual_hours", "0")),
        "classification": {
            "workbook": classes("workbook"),
            "system_by_written_rule": classes("system_by_written_rule"),
        },
        "source_contract_rows": source_rows,
    }


def write_json(path, value):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


person_hours = {
    "schema_version": 1,
    "client": expected.get("client"),
    "period": expected.get("period"),
    "derived_from": "calc/expected.json employees[].days[].workbook/system_by_written_rule.classes; source values are preserved.",
    "employees": [],
}
contract_hours = {
    "schema_version": 1,
    "client": expected.get("client"),
    "period": expected.get("period"),
    "derived_from": "calc/expected.json employees[].days plus the accepted one-P-contract world; GAS05 has one contract per person.",
    "employees": [],
}
contract_by_alias = {str(row["alias"]): row for row in world["contracts"]}
for employee in expected.get("employees", []):
    contract = contract_by_alias.get(str(employee["alias"]))
    if contract is None:
        raise ValueError(f"No accepted GAS05 contract maps to expected alias {employee['alias']}.")
    person_days = [expected_day(day, [employee.get("salary_row")]) for day in employee.get("days", [])]
    person_hours["employees"].append({
        "alias": employee["alias"],
        "pay_type": employee.get("pay_model"),
        "owner_ruling_needed": employee.get("owner_ruling_needed", []),
        "days": person_days,
    })
    contract_code = "P" if contract["contractRole"] == "primary" else "S"
    contract_hours["employees"].append({
        "alias": f"{employee['alias']}:{contract_code}",
        "pay_type": employee.get("pay_model"),
        "owner_ruling_needed": employee.get("owner_ruling_needed", []),
        "days": [expected_day(day, [contract.get("salaryRow")]) for day in employee.get("days", [])],
    })

attendance_person_rows = []
attendance_contract_rows = []
attendance_records = [record for contract in attendance.get("perContract", []) for record in contract.get("records", [])]
for record in attendance_records:
    contract = contract_by_id[str(record["contractId"])]
    contract_alias = f"{contract['alias']}:{'P' if contract['contractRole'] == 'primary' else 'S'}"
    classification = payroll_classes(record.get("classification"))
    row = {
        "record_id": record.get("recordId"),
        "attendance_record_ids": record.get("attendanceRecordIds", [record.get("recordId")]),
        "classification_id": record.get("classificationId"),
        "date": record["date"],
        "classification": classification,
        "payroll_classification": classification,
    }
    attendance_person_rows.append({**row, "alias": contract["alias"]})
    attendance_contract_rows.append({**row, "alias": contract_alias})

attendance_person = {**attendance, "records": attendance_person_rows, "contract_scope": False}
attendance_contract = {**attendance, "records": attendance_contract_rows, "contract_scope": True}


def normalize_line(line, slip, contract, alias, contract_alias):
    return {
        "id": line.get("id"),
        "payslip_id": slip.get("payslipId"),
        "alias": alias,
        "contract": "P" if contract["contractRole"] == "primary" else "S",
        "contract_code": "P" if contract["contractRole"] == "primary" else "S",
        "contract_key": contract_alias,
        "contract_id": contract["id"],
        "salary_row": contract.get("salaryRow"),
        "line_type": line.get("lineType"),
        "hour_class": line.get("hourClass"),
        "quantity_seconds": line.get("quantitySeconds"),
        "quantity": line.get("quantity"),
        "unit_rate": line.get("unitRate"),
        "exact_amount": line.get("exactAmount"),
        # PD-20 keeps a full-precision exact_amount beside the persisted 4-dp amount.
        # Compare the oracle to exact_amount; retain the persisted value for the separate precision read-back.
        "amount": line.get("exactAmount") if line.get("exactAmount") is not None else line.get("amount"),
        "persisted_amount": line.get("amount"),
        "payable": line.get("payable"),
        "source_status": line.get("sourceStatus"),
        "rule_id": line.get("ruleId"),
        "rule_set_id": line.get("ruleSetId"),
        "rule_set_version": line.get("ruleSetVersion"),
        "trace_id": line.get("traceId"),
        "sequence": line.get("sequence"),
    }


person_total_by_alias = {row["alias"]: row for row in payslips.get("perPerson", [])}
slips_by_alias = {}
for slip in payslips.get("slips", []):
    slips_by_alias.setdefault(slip["alias"], []).append(slip)

normalized_people = []
contract_people = []
all_lines = []
for alias in sorted(person_by_alias):
    person = person_by_alias[alias]
    person_total = person_total_by_alias[alias]
    person_contracts = []
    person_lines = []
    for slip in sorted(slips_by_alias.get(alias, []), key=lambda row: row["contractId"]):
        contract = contract_by_id[str(slip["contractId"])]
        code = "P" if contract["contractRole"] == "primary" else "S"
        contract_alias = f"{alias}:{code}"
        lines = [normalize_line(line, slip, contract, alias, contract_alias) for line in slip.get("lines", [])]
        ss_amount = sum(float(line["amount"] or 0) for line in lines if line["line_type"] == "ss_employee")
        contract_row = {
            "alias": alias,
            "person_id": person["id"],
            "job_number": person["jobNumber"],
            "contract": code,
            "contract_code": code,
            "contract_key": contract_alias,
            "contract_id": contract["id"],
            "salary_row": contract["salaryRow"],
            "payslip_id": slip["payslipId"],
            "status": slip["status"],
            "gross": slip["gross"],
            "deductions": slip["deductions"],
            "net": slip["net"],
            "ss_employee_amount": f"{ss_amount:.4f}",
            "lines": lines,
        }
        person_contracts.append(contract_row)
        person_lines.extend(lines)
        all_lines.extend(lines)
        contract_people.append({**contract_row, "alias": contract_alias})
    primary_slip = next((row for row in person_contracts if row["contract"] == "P"), person_contracts[0] if person_contracts else {})
    normalized_people.append({
        "alias": alias,
        "person_id": person["id"],
        "job_number": person["jobNumber"],
        "person_name": person["name"],
        "payslip_id": primary_slip.get("payslip_id"),
        "status": ",".join(sorted({str(row["status"]) for row in person_contracts})),
        "gross": person_total["gross"],
        "deductions": person_total["deductions"],
        "net": person_total["net"],
        "ss_employee_amount": person_total["ssEmployee"],
        "lines": person_lines,
        "contracts": person_contracts,
    })

normalized_payslips = {
    "database": payslips["database"],
    "period": payslips["period"],
    "client": world["scope"]["client"]["name"],
    "site": world["scope"]["site"]["name"],
    "department": world["scope"]["department"]["name"],
    "run_id": payslips["run"]["id"],
    "payroll_run_id": payslips["run"]["id"],
    "run_status": payslips["run"]["status"],
    "slip_granularity": payslips["slipGranularity"],
    "people": normalized_people,
    "lines": all_lines,
    "social_security": payslips.get("socialSecurity", []),
    "advance_schedules": payslips.get("advances", []),
    "source": "Run-local normalized view of the immutable GAS05 computed readback; aliases P/S from the accepted world contract role and SALARY row.",
}
contract_payslips = {**normalized_payslips, "people": contract_people, "lines": [
    {**line, "alias": f"{line['alias']}:{line['contract_code']}"} for line in all_lines
]}

line_map = {
    "allowances": ["allowance_general"],
    "advance_repayment_old": ["old_advance"],
    "holiday_allowance": [],
    "other_deductions": ["other_deduction"],
}
audit_expected = copy.deepcopy(expected)
for employee in audit_expected.get("employees", []):
    employee.get("payslip_lines", {}).pop("bank_net", None)
    for contract in employee.get("contracts", []):
        contract.get("payslip_lines", {}).pop("bank_net", None)
write_json(DATA / "stage2-gas05-hours-expected-person.json", person_hours)
write_json(DATA / "stage2-gas05-hours-expected-per-contract.json", contract_hours)
write_json(DATA / "stage2-gas05-attendance-person.json", attendance_person)
write_json(DATA / "stage2-gas05-attendance-per-contract.json", attendance_contract)
write_json(DATA / "stage2-gas05-payslip-expected-audit.json", audit_expected)
write_json(DATA / "stage2-gas05-payslips-comparator.json", normalized_payslips)
write_json(DATA / "stage2-gas05-payslips-per-contract.json", contract_payslips)
write_json(DATA / "stage2-gas05-line-map.json", line_map)

repo_root = Path(__file__).resolve().parents[7]
compare_payslips = repo_root / "qa" / "coverage" / "tools" / "compare_payslips.py"
compare_hours = repo_root / "qa" / "coverage" / "tools" / "compare_hours.py"
commands = [
    [sys.executable, str(compare_payslips), "--expected", str(DATA / "stage2-gas05-payslip-expected-audit.json"),
     "--payslips", str(DATA / "stage2-gas05-payslips-comparator.json"),
     "--line-map", str(DATA / "stage2-gas05-line-map.json"),
     "--out-dir", str(COMPARE / "payslips")],
    [sys.executable, str(compare_hours), "--expected", str(DATA / "stage2-gas05-hours-expected-person.json"),
     "--attendance", str(DATA / "stage2-gas05-attendance-person.json"),
     "--payslips", str(DATA / "stage2-gas05-payslips-comparator.json"),
     "--out-dir", str(COMPARE / "hours-person")],
    [sys.executable, str(compare_hours), "--expected", str(DATA / "stage2-gas05-hours-expected-per-contract.json"),
     "--attendance", str(DATA / "stage2-gas05-attendance-per-contract.json"),
     "--payslips", str(DATA / "stage2-gas05-payslips-per-contract.json"),
     "--out-dir", str(COMPARE / "hours-per-contract")],
]
for command in commands:
    subprocess.run(command, check=True)

print(json.dumps({
    "person_hours": len(person_hours["employees"]),
    "contract_hours": len(contract_hours["employees"]),
    "person_attendance_records": len(attendance_person_rows),
    "contract_attendance_records": len(attendance_contract_rows),
    "payslip_people": len(normalized_people),
    "payslip_contracts": len(contract_people),
    "outputs": ["compare/payslips", "compare/hours-person", "compare/hours-per-contract"],
}, ensure_ascii=False))
