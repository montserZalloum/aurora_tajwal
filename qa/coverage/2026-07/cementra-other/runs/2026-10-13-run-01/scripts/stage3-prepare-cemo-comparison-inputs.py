#!/usr/bin/env python3
"""Build run-local comparator inputs without modifying REF-owned calc/ files."""
import copy
import json
from decimal import Decimal
from pathlib import Path

RUN = Path(__file__).resolve().parent.parent
EXPECTED = RUN / "calc" / "expected.json"
DATA = RUN / "data"
DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
source = json.loads(EXPECTED.read_text(encoding="utf-8"))

def add_numeric(left, right):
    try:
        return format(Decimal(str(left or "0")) + Decimal(str(right or "0")), "f")
    except Exception:
        return left if left is not None else right

def merge_contracts(primary, secondary):
    result = copy.deepcopy(primary)
    result["contract_count"] = 1
    result["input_contracts_merged_by_c12_ruling"] = [
        {"contract": primary.get("contract"), "salary_row": primary.get("salary_row")},
        {"contract": secondary.get("contract"), "salary_row": secondary.get("salary_row")},
    ]
    result["source_contract_codes"] = [primary.get("contract"), secondary.get("contract")]
    result["hours_summary"] = {
        key: add_numeric(primary.get("hours_summary", {}).get(key), secondary.get("hours_summary", {}).get(key))
        for key in set(primary.get("hours_summary", {})) | set(secondary.get("hours_summary", {}))
    }
    for key in ("daily_hours",):
        by_date = {}
        for entry in [*primary.get(key, []), *secondary.get(key, [])]:
            row = by_date.setdefault(entry["date"], {"date": entry["date"], "hours": "0", "sources": []})
            row["hours"] = add_numeric(row["hours"], entry.get("hours"))
            if entry.get("source"):
                row["sources"].append(entry["source"])
        result[key] = [by_date[date] for date in sorted(by_date)]

    classifications = {}
    for entry in [*primary.get("classification_by_day", []), *secondary.get("classification_by_day", [])]:
        row = classifications.setdefault(entry["date"], {"date": entry["date"]})
        for key, value in entry.items():
            if key == "date":
                continue
            if key in {"workbook_sources"}:
                row.setdefault(key, []).extend(value if isinstance(value, list) else [])
            elif key.endswith("_hours"):
                row[key] = add_numeric(row.get(key), value)
            elif key == "classification_source":
                row[key] = value
    result["classification_by_day"] = [classifications[date] for date in sorted(classifications)]

    merged_lines = {}
    for category in set(primary.get("payslip_lines", {})) | set(secondary.get("payslip_lines", {})):
        merged = {}
        for side in ("workbook", "system_by_written_rule"):
            details = [contract.get("payslip_lines", {}).get(category, {}).get(side, {}) for contract in (primary, secondary)]
            values = [detail.get("amount") for detail in details if detail.get("amount") is not None]
            merged[side] = {
                "amount": add_numeric(values[0] if values else "0", sum((Decimal(str(value or "0")) for value in values[1:]), Decimal(0))) if values else None,
                "status": "derived_sum_under_c12_one_contract_ruling",
                "sources": [source for detail in details for source in detail.get("sources", [])],
                "basis": "C12 ruling: one primary contract; source SALARY rows 42 and 47 are non-overlapping segments aggregated on that contract.",
            }
        merged_lines[category] = merged
    result["payslip_lines"] = merged_lines
    result["system_money"] = {
        key: add_numeric(primary.get("system_money", {}).get(key), secondary.get("system_money", {}).get(key))
        for key in set(primary.get("system_money", {})) | set(secondary.get("system_money", {}))
    }
    return result

# Delta-1 review accepts C12's duplicate non-overlapping SALARY row as one contract.
adjusted = copy.deepcopy(source)
c12 = next(employee for employee in adjusted["employees"] if employee["alias"] == "C12")
if len(c12.get("contracts", [])) == 2:
    primary = next(row for row in c12["contracts"] if row.get("contract") == "P")
    secondary = next(row for row in c12["contracts"] if row.get("contract") == "S")
    c12["contracts"] = [merge_contracts(primary, secondary)]
    c12["contract_count"] = 1
    c12["salary_rows"] = [primary["salary_row"]]
    c12["source_ruling_applied"] = "C12 one contract; Jul 23 4 h + Jul 27 8 h both at 1.125 JOD/h on the primary contract; allowance expected 25 × 2/26 = 1.92 JOD rounded to 2 dp."
adjusted["comparison_adjustments"] = [{
    "alias": "C12", "class": "source_inconsistency (workbook)",
    "source": "Delta-2 accepted review of SALARY rows 42/47: same title/rate, non-overlapping dates; row 47 is not a second contract.",
    "expected_contracts": 1,
    "expected_basic": "13.50",
    "expected_allowance_2dp": "1.92",
}]
(DATA / "stage3-cemo-payslip-expected-with-c12-ruling.json").write_text(json.dumps(adjusted, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# compare_hours.py's salary-family branch is person/day based; convert the REF oracle's
# explicit expected_classification_by_day fields into its accepted JPMC-style schema.
hours = {"schema_version": 1, "client": "cementra-other", "period": source.get("period"),
         "derived_from": str(EXPECTED.relative_to(RUN)), "basis": "REF expected_classification_by_day copied without changing workbook or written-rule values; per-contract records are retained in system/attendance.json.",
         "employees": []}
for employee in source.get("employees", []):
    days = []
    for day in employee.get("expected_classification_by_day", []):
        workbook = copy.deepcopy(day.get("workbook", {}))
        written = copy.deepcopy(day.get("system_by_written_rule", {}))
        # compare_hours.py expects source labels grouped by class; CEMO REF keeps
        # the original workbook source cells as one list, so leave labels in calc/.
        workbook.pop("sources", None)
        written.pop("sources", None)
        days.append({
            "date": day["date"], "actual_hours": day.get("actual_hours", "0"),
            "classification": {
                "workbook": workbook,
                "system_by_written_rule": written,
            },
            "source_contract_rows": [contract.get("salary_row") for contract in employee.get("contracts", [])],
        })
    hours["employees"].append({"alias": employee["alias"], "pay_type": "daily_wage/personal_hourly",
                                "owner_ruling_needed": employee.get("owner_ruling_needed", []), "days": days})
(DATA / "stage3-cemo-hours-expected.json").write_text(json.dumps(hours, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

line_map = {"allowances": ["allowance_general"]}
(DATA / "stage3-cemo-line-map.json").write_text(json.dumps(line_map, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# Contract-scope hours comparison: REF stores contract classification_by_day; the
# per-person converter above is retained because it exposes the FR-EMP-16 aggregate view.
contract_hours = {"schema_version": 1, "client": "cementra-other", "period": source.get("period"),
                  "derived_from": "calc/expected.json employees[].contracts[].classification_by_day",
                  "basis": "Per-contract classification readback; C12 source rows 42/47 are aggregated into one P contract per the accepted ruling.",
                  "employees": []}
for employee in adjusted.get("employees", []):
    for contract in employee.get("contracts", []):
        alias = str(contract.get("contract_key") or f"{employee['alias']}:{contract.get('contract', 'P')}")
        days = []
        for day in contract.get("classification_by_day", []):
            values = {
                "basic": day.get("basic_hours", "0"),
                "overtime": day.get("overtime_hours", "0"),
                "rest_day": day.get("rest_day_hours", "0"),
                "public_holiday": day.get("public_holiday_hours", "0"),
            }
            days.append({"date": day["date"], "actual_hours": day.get("actual_hours", "0"),
                         "classification": {"workbook": copy.deepcopy(values), "system_by_written_rule": copy.deepcopy(values)}})
        contract_hours["employees"].append({"alias": alias, "pay_type": "daily_wage/personal_hourly", "days": days})
(DATA / "stage3-cemo-hours-expected-per-contract.json").write_text(json.dumps(contract_hours, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

system_attendance = json.loads((RUN / "system" / "attendance.json").read_text(encoding="utf-8"))
per_contract_records = []
for record in system_attendance.get("records", []):
    row = copy.deepcopy(record)
    contract_code = "P" if record.get("contract") == "primary" else "S"
    row["alias"] = f"{record.get('alias')}:{contract_code}"
    per_contract_records.append(row)
per_contract_attendance = {**system_attendance, "source": system_attendance.get("source", "") + " Per-contract alias view for compare_hours.py.",
                           "records": per_contract_records, "contract_scope": True}
(DATA / "stage3-cemo-attendance-per-contract.json").write_text(json.dumps(per_contract_attendance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

system_payslips = json.loads((RUN / "system" / "payslips.json").read_text(encoding="utf-8"))
per_contract_people = []
for person in system_payslips.get("people", []):
    for contract in person.get("contracts", []):
        lines = copy.deepcopy(contract.get("lines", []))
        contract_code = "P" if contract.get("contract") == "primary" else "S"
        alias = f"{person.get('alias')}:{contract_code}"
        for line in lines:
            line["alias"] = alias
        per_contract_people.append({"alias": alias, "job_number": person.get("job_number"), "person_id": person.get("person_id"),
                                    "contract": contract.get("contract"), "contract_code": contract.get("contract"),
                                    "contract_key": contract.get("contract_key"), "contract_id": contract.get("contract_id"),
                                    "salary_row": contract.get("salary_row"), "payslip_id": contract.get("payslip_id"),
                                    "status": contract.get("status"), "gross": contract.get("gross"),
                                    "deductions": contract.get("deductions"), "net": contract.get("net"),
                                    "ss_employee_amount": format(sum((Decimal(str(line.get("amount", "0"))) for line in lines if line.get("line_type") == "ss_employee"), Decimal(0)), "f"),
                                    "lines": lines})
per_contract_payslips = {**system_payslips, "people": per_contract_people, "contract_scope": True,
                         "source": system_payslips.get("source", "") + " Per-contract alias view for compare_hours.py."}
(DATA / "stage3-cemo-payslips-per-contract.json").write_text(json.dumps(per_contract_payslips, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"source_calc_unchanged": str(EXPECTED), "c12_expected_contracts": len(c12.get("contracts", [])),
                  "hours_employees": len(hours["employees"]), "person_days": sum(len(row["days"]) for row in hours["employees"]),
                  "per_contract_hours_employees": len(contract_hours["employees"]),
                  "line_map": line_map, "derived": ["data/stage3-cemo-payslip-expected-with-c12-ruling.json", "data/stage3-cemo-hours-expected.json", "data/stage3-cemo-hours-expected-per-contract.json", "data/stage3-cemo-attendance-per-contract.json", "data/stage3-cemo-payslips-per-contract.json", "data/stage3-cemo-line-map.json"]}, ensure_ascii=False))
