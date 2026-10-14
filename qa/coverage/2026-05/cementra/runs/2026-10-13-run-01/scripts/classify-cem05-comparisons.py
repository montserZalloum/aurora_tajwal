#!/usr/bin/env python3
"""Add run-local adjudication to the CEM05 read-only comparison outputs."""
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path

RUN = Path(__file__).resolve().parents[1]
read = lambda rel: json.loads((RUN / rel).read_text())
write = lambda rel, obj: (RUN / rel).write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")

payslip = read("compare/payslips/comparison.json")
hours = read("compare/hours/comparison.json")
attendance = read("system/attendance.json")
world = read("system/world.json")
expected = read("calc/expected.json")
pay_types = {row["alias"]: row.get("pay_type") for row in expected["employees"]}
people = {row["alias"]: row for row in payslip["rows"] if row["category"] == "basic"}
attendance_by_id = {row["record_id"]: row for row in attendance["records"]}
be_by_alias = {
    row["alias"]: Decimal(row["workbook_expected"])
    for row in payslip["rows"]
    if row["category"] == "salary_difference" and row.get("workbook_expected") is not None
    and Decimal(row["workbook_expected"]) != 0
}
person_ph_days = {
    alias
    for alias, rows in __import__("itertools").groupby(
        sorted(attendance["records"], key=lambda row: row["alias"]), key=lambda row: row["alias"]
    )
    if any(
        row.get("out_of_roster") and not row.get("out_of_roster_accepted_by")
        and row.get("date") in {"2026-05-25", "2026-05-26", "2026-05-30"}
        for row in rows
    )
}

def decimal(value):
    return Decimal(str(value)) if value not in (None, "") else None

def classify_money(row):
    alias, category = row["alias"], row["category"]
    if row["status"] == "match":
        return None, [], "System equals the compared workbook amount."
    if alias == "M61" or row["status"] == "missing_system_person":
        return "owner_ruling_needed", ["OR-01"], "M61 is intentionally excluded: duplicate normalized name, no salary rate/pattern/hours, outside totals."
    if category == "salary_difference":
        return "input", ["P-7 deferred"], "The signed BE item was not entered: P-7 requires a compiled payslip_id for the target May period; all ten amounts are deferred."
    if category == "sick_leave_pay":
        return "input", ["OR-06"], "M33's 72 manual sick hours have no dates in the Sick evidence, so no leave or sick-pay input was created."
    if category == "allowances" and alias in {"M17", "M59"}:
        return "owner_ruling_needed", ["OR-10"], "The general-allowance D cell is blank; only a manual SALARY BA value exists, and the ruling says to enter no allowance."
    if category == "allowances":
        return "product", ["G-58 (related precision behavior)"], "The allowance rule says rounding_dp=2; read-back stores amounts at four decimal places (for example 21.428571… as 21.4285), below the two-decimal amount."
    if category == "basic" and pay_types.get(alias) == "daily":
        return "input", ["PH work left open"], "The K person-day is public-holiday work left out-of-roster/unaccepted as directed; P-2 has zero payable seconds for it. The 1.125 JOD/h rate is otherwise resolved."
    if category == "overtime" and pay_types.get(alias) == "daily":
        return "input", ["PH work left open"], "The K person-day is public-holiday work left out-of-roster/unaccepted as directed; the missing OT hours were not payable in P-2. The same-rate 1.125 JOD/h is resolved."
    if category == "basic":
        return "product", ["G-55 (rest calculation)", "G-65 (proposed)"], "Monthly basic line amount is not basic hours × 290/248: P-2 folds rest_entitlement and holiday_allowance hours into the basic amount while their own lines are zero."
    if category == "overtime":
        return "product", ["G-60 (related precision behavior)"], "Monthly OT exact amount is reduced to the payslip line's four-decimal amount; the observed deltas are below 0.0001 JOD per line."
    if category == "rest_day_friday":
        return "product", ["G-55", "G-65 (proposed)"], "BR-6a weekly rest differs from the expected per-person hours, and P-2's rest_entitlement amount is zero while its hours are included in basic. Rest-day work on the eight Friday cells is a separate rest_day_work line."
    if category == "holiday":
        return "input", ["PH work left open"], "The May 25/26/30 record is marked out-of-roster with payable_seconds=0 and no acceptance. It was left open under the instruction not to dismiss holiday work."
    if category == "holiday_allowance":
        if decimal(row.get("written_rule_expected")) not in (None, Decimal("0")):
            return "product", ["G-65 (proposed)", "OR-11"], "For the five qualifying M people the rule expects holiday allowance, but the allowance line is zero; 40h is instead reflected in basic. Workbook's historic lump is 48h (OR-11)."
        return "owner_ruling_needed", ["OR-11"], "The workbook's 48h Eid lump conflicts with the written cutoff/continuity rule (which expects zero for this person); no extra historical lump was applied."
    if category in {"gross", "net"}:
        extras = []
        if alias in person_ph_days:
            extras.append("input (PH work left open)")
        if alias in be_by_alias:
            extras.append("input (P-7 deferred BE)")
        if alias == "M33":
            extras.append("input (OR-06 sick dates absent)")
        if pay_types.get(alias) == "daily":
            return "input", extras or ["input (PH work left open)"], "The aggregate is short only because its PH-day inputs remained unaccepted; daily rate and OT rate resolve to 1.125 JOD/h."
        return "product", extras, "The aggregate includes the monthly basic/rest/holiday line behavior documented in its component rows; any PH, deferred BE, and M33 sick inputs are listed as additional classes."
    return "uncertain", [], "No more specific row-level cause was established from the saved comparison and read-back."

money_differences = []
for row in payslip["rows"]:
    cls, related, reason = classify_money(row)
    if cls is None:
        continue
    row["classification"] = cls
    row["related_classes_or_findings"] = related
    row["classification_reason"] = reason
    if row["category"] == "net" and row.get("system_actual") is not None:
        be = be_by_alias.get(row["alias"], Decimal("0"))
        wb = decimal(row.get("workbook_expected"))
        wr = decimal(row.get("written_rule_expected"))
        system = decimal(row.get("system_actual"))
        row["deferred_BE_signed"] = str(be)
        row["workbook_expected_without_deferred_BE"] = str(wb - be) if wb is not None else None
        row["written_rule_expected_without_deferred_BE"] = str(wr - be) if wr is not None else None
        row["system_delta_vs_workbook_without_deferred_BE"] = str(system - (wb - be)) if wb is not None else None
        row["system_delta_vs_written_rule_without_deferred_BE"] = str(system - (wr - be)) if wr is not None else None
    money_differences.append(row)

hour_differences = []
for row in hours["rows"]:
    d_wb = decimal(row.get("system_vs_workbook_diff_hours")) or Decimal("0")
    d_wr = decimal(row.get("system_vs_written_rule_diff_hours")) or Decimal("0")
    if d_wb == 0 and d_wr == 0:
        continue
    alias = row["alias"]
    records = [attendance_by_id.get(key) for key in row.get("system_record_ids", [])]
    record = next((item for item in records if item), None)
    if alias == "M61":
        cls, related = "owner_ruling_needed", ["OR-01"]
        reason = "Workbook-only M61 person-day: OR-01 excludes the no-rate/no-pattern row, so the system has no corresponding contract or attendance record."
    elif record and record.get("out_of_roster") and not record.get("out_of_roster_accepted_by") and record.get("payable_seconds") == 0:
        cls, related = "input", ["PH work left open"]
        reason = f"Public-holiday work remains out-of-roster and unaccepted per instruction; attendance record {record['record_id']} has payable_seconds=0. No PH cell was dismissed."
    else:
        cls, related = "uncertain (synthetic)", []
        reason = "Difference could not be tied to a saved queue or an accepted source fact from the available read-back."
    row["class"] = cls
    row["classification_reason"] = reason
    row["related_classes_or_findings"] = related
    hour_differences.append(row)

line_differences = []
for row in hours.get("payslip_line_rows", []):
    d_wb = decimal(row.get("system_vs_workbook_diff_hours")) or Decimal("0")
    d_wr = decimal(row.get("system_vs_written_rule_diff_hours")) or Decimal("0")
    if d_wb == 0 and d_wr == 0:
        continue
    alias = row["alias"]
    if alias == "M61":
        cls, related, reason = "owner_ruling_needed", ["OR-01"], "M61 has no system contract/payslip under OR-01."
    elif pay_types.get(alias) == "daily" or row.get("line_code") == "holiday_work":
        cls, related, reason = "input", ["PH work left open"], "PH work records remain unaccepted/out-of-roster with zero payable seconds."
    elif row.get("line_code") in {"basic", "rest_day_work"}:
        cls, related, reason = "product", ["G-55", "G-65 (proposed)"], "Monthly basic/rest line read-back shows BR-6a/rest hours priced or categorized differently from the written-rule expectation."
    else:
        cls, related, reason = "product", ["G-60 (related precision behavior)"], "The compared monthly pay-model line is reduced to four decimal places in the saved line amount."
    row["class"] = cls
    row["classification_reason"] = reason
    row["related_classes_or_findings"] = related
    line_differences.append(row)

money_counts = Counter(row["classification"] for row in money_differences)
hour_counts = Counter(row["class"] for row in hour_differences)
line_counts = Counter(row["class"] for row in line_differences)
be_net = []
for row in payslip["rows"]:
    if row["category"] != "net" or row.get("system_actual") is None:
        continue
    alias = row["alias"]
    be = be_by_alias.get(alias, Decimal("0"))
    wb = decimal(row.get("workbook_expected"))
    wr = decimal(row.get("written_rule_expected"))
    system = decimal(row.get("system_actual"))
    row["deferred_BE_signed"] = str(be)
    row["workbook_expected_without_deferred_BE"] = str(wb - be) if wb is not None else None
    row["written_rule_expected_without_deferred_BE"] = str(wr - be) if wr is not None else None
    row["system_delta_vs_workbook_without_deferred_BE"] = str(system - (wb - be)) if wb is not None else None
    row["system_delta_vs_written_rule_without_deferred_BE"] = str(system - (wr - be)) if wr is not None else None
    be_net.append(row)
classified = {
    "database": pay_type_database if (pay_type_database := payslip.get("database")) else attendance.get("database"),
    "period": "2026-05",
    "basis": "Rows link the shared comparison outputs to immutable _snap_computed read-backs; no comparator inputs were changed except run-local schema adapters.",
    "money": {"rows": money_differences, "count_by_class": dict(money_counts)},
    "hours": {"rows": hour_differences, "count_by_class": dict(hour_counts)},
    "payslip_line_hours": {"rows": line_differences, "count_by_class": dict(line_counts)},
    "net_without_deferred_BE": [
        {key: row.get(key) for key in ["alias", "status", "workbook_expected", "deferred_BE_signed", "workbook_expected_without_deferred_BE", "system_actual", "system_delta_vs_workbook_without_deferred_BE", "written_rule_expected_without_deferred_BE", "system_delta_vs_written_rule_without_deferred_BE", "classification", "related_classes_or_findings"]}
        for row in be_net
    ],
}
write("compare/classifications.json", classified)
with (RUN / "compare/net-without-deferred-BE.csv").open("w") as handle:
    import csv
    columns = ["alias", "status", "workbook_expected", "deferred_BE_signed", "workbook_expected_without_deferred_BE", "system_actual", "system_delta_vs_workbook_without_deferred_BE", "written_rule_expected_without_deferred_BE", "system_delta_vs_written_rule_without_deferred_BE", "classification", "related_classes_or_findings"]
    writer = csv.DictWriter(handle, fieldnames=columns)
    writer.writeheader()
    for row in be_net:
        out = {key: row.get(key) for key in columns}
        if isinstance(out["related_classes_or_findings"], list):
            out["related_classes_or_findings"] = "; ".join(out["related_classes_or_findings"])
        writer.writerow(out)
print(json.dumps({"money": len(money_differences), "moneyClasses": dict(money_counts), "hourRows": len(hour_differences), "hourClasses": dict(hour_counts), "lineRows": len(line_differences), "lineClasses": dict(line_counts), "BEAdjustedNetRows": len(be_net)}, indent=2))
