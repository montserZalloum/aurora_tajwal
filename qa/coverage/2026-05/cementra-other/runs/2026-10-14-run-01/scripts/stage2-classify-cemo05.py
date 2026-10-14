import csv
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path


BASE = Path(__file__).resolve().parents[1]
queue = json.loads((BASE / "data/stage2-cemo05-queue-read.json").read_text())
queue_path = BASE / "data/stage2-cemo05-queue-dispositions.csv"
queue_fields = [
    "record_type", "item_id", "status", "kind", "alias", "contract", "salary_row",
    "entry_date", "actual_hours", "roster_hours", "authorised_hours", "unauthorised_hours",
    "overview_count", "ui_list_count", "classification", "rule_text", "evidence",
]

with queue_path.open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=queue_fields)
    writer.writeheader()
    for item in queue["items"]:
        evidence = item.get("evidence") or {}
        kind = item["kind"]
        common = {
            "record_type": "queue_item",
            "item_id": item["id"],
            "status": item["status"],
            "kind": kind,
            "alias": item["alias"],
            "contract": item["contractKey"],
            "salary_row": item.get("salaryRow"),
            "entry_date": item["entryDate"],
            "evidence": "data/stage2-cemo05-queue-read.json; sql/1791970264088-stage2-cemo05-t7-open-queue-readback.txt",
        }
        if kind == "unauthorised_overtime":
            writer.writerow({
                **common,
                "authorised_hours": Decimal(evidence.get("authorised_seconds", 0)) / Decimal(3600),
                "unauthorised_hours": Decimal(evidence.get("unauthorised_seconds", 0)) / Decimal(3600),
                "classification": "our_input; exact workbook excess; A-17 attempt blocked by G-75; not acknowledged",
                "rule_text": evidence.get("policy_note", "no_authorisation"),
            })
        else:
            actual = Decimal(evidence.get("actual_seconds", 0)) / Decimal(3600)
            roster = Decimal(evidence.get("roster_seconds", 0)) / Decimal(3600)
            date = item["entryDate"]
            classification = (
                "our_input; source shortfall against KK; no absence reason supplied; retain"
                if date == "2026-05"
                else "our_input; open-ended contract beyond May; no invented end date; retain"
            )
            writer.writerow({
                **common,
                "actual_hours": actual,
                "roster_hours": roster,
                "classification": classification,
                "rule_text": "roster_mismatch; compare attendance to the open KK roster",
            })

overview = next(row for row in queue["overview"]["kinds"] if row["kind"] == "over_16h_person_day")
ui_list = queue["uiListsByKind"]["over_16h_person_day"]
with queue_path.open("a", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=queue_fields)
    writer.writerow({
        "record_type": "overview_only_not_item",
        "status": "no item row",
        "kind": "over_16h_person_day",
        "overview_count": overview["open_count"],
        "ui_list_count": ui_list["count"],
        "classification": "uncertain; overview count is 1 but UI list and 73-item database readback have no detail row; do not resolve or report as a specific employee item",
        "rule_text": "No item text or subject, contract, or date is available in the list readback.",
        "evidence": "data/stage2-cemo05-queue-read.json; sql/1791970264088-stage2-cemo05-t7-open-queue-readback.txt",
    })

comparison = json.loads((BASE / "compare/payslips/comparison.json").read_text())
money_path = BASE / "data/stage2-cemo05-money-line-classifications.csv"
money_fields = [
    "scope", "alias", "contract", "salary_row", "line", "workbook_jod", "written_rule_jod",
    "system_jod", "delta_vs_workbook_jod", "delta_vs_written_rule_jod", "classification", "reason", "evidence",
]
money_rows = []


def classify(row, scope):
    category = row["category"]
    alias = row["alias"]
    salary_row = row.get("salary_row")
    contract = row.get("contract", "")
    classes = []
    reasons = []
    if category == "overtime":
        classes = ["environment"]
        reasons = ["Exact OT hours are present, but A-17 authorization failed before POST; P-2 therefore paid 0 for these hours (G-75 candidate)."]
    elif category == "basic":
        classes = ["source_inconsistency"]
        reasons = ["SALARY AV combines all hours at rate while AW is blank or zero; written-rule/system split excess to OT, so basic-only comparison differs."]
    elif category == "allowances":
        if salary_row in (29, 31, 38) or (scope == "person" and alias in ("O02", "O03", "O09")):
            classes = ["owner_ruling_needed"]
            reasons = ["Workbook BA exception (BA29/BA31/BA38) differs from D × positive-basic days ÷31; system follows the written rule; retain both pending the allowance ruling."]
        else:
            classes = ["product"]
            reasons = ["System stores prorated allowance to 4 decimal places; difference from exact ÷31 is below 0.0001 JOD and does not change the 2-decimal cash result (existing G-58 precision behavior)."]
    elif category in ("income_tax", "total_deductions") and alias == "O04":
        classes = ["environment"]
        reasons = ["O04 P has 8.40 JOD from the labelled, unconfirmed Jordan-2026 tax workaround (G-28)."]
    elif category == "advance_recovery":
        classes = ["input"]
        reasons = ["Per-person ADV ruling posts the full 200/200/100 JOD May recovery to each person primary P slip; contract allocation differs from workbook P/S provenance, while person total matches."]
    elif category in ("gross", "net", "total_deductions"):
        overtime_affects_this_row = alias in ("O01", "O05", "O06", "O10") or (
            alias == "O02" and (scope == "person" or contract == "S")
        )
        if category in ("gross", "net") and overtime_affects_this_row:
            classes.append("environment")
            reasons.append("Unauthorised workbook OT was not paid because the A-17 path was blocked (G-75 candidate).")
        if alias == "O04":
            classes.append("environment")
            reasons.append("8.40 JOD income tax comes from the unconfirmed Jordan-2026 workaround (G-28).")
        if category in ("gross", "net") and ((scope == "contract" and salary_row in (29, 31, 38)) or (scope == "person" and alias in ("O02", "O03", "O09"))):
            classes.append("owner_ruling_needed")
            reasons.append("Allowance differs from the workbook manual/formula value at BA29/BA31/BA38; the written rule and system use D × positive-basic days ÷31.")
        if scope == "contract" and alias == "O02":
            classes.append("input")
            reasons.append("The person-level ADV convention places the full person recovery on P; expected source-row split is P 150/S 50.")
        if alias in ("O02", "O03", "O08", "O09") and category in ("gross", "net"):
            classes.append("product")
            reasons.append("The contributing prorated allowance is stored to 4 decimal places; the residual against exact ÷31 is below 0.0001 JOD and does not change the 2-decimal cash result (existing G-58 precision behavior).")
        if not classes:
            delta = Decimal(str(row["delta_vs_written_rule"]))
            if abs(delta) < Decimal("0.0001"):
                classes = ["product"]
                reasons = ["System stores prorated allowance to 4 decimal places; the residual against exact ÷31 is below 0.0001 JOD and does not change the 2-decimal cash result (existing G-58 precision behavior)."]
            else:
                classes = ["uncertain"]
                reasons = ["Difference does not map to a separately observed rule or input; see comparator detail."]
    else:
        classes = ["uncertain"]
        reasons = ["Difference is retained with source and written-rule values; no independent cause read-back was captured."]
    return "; ".join(dict.fromkeys(classes)), " ".join(dict.fromkeys(reasons))


for scope, records in [
    ("person", comparison["rows"]),
    ("contract", comparison["contract_comparisons"]["contract_rows"]),
]:
    for row in records:
        delta_workbook = Decimal(str(row["delta_vs_workbook"]))
        delta_rule = Decimal(str(row["delta_vs_written_rule"]))
        if delta_workbook == 0 and delta_rule == 0:
            continue
        classification, reason = classify(row, scope)
        money_rows.append({
            "scope": scope,
            "alias": row["alias"],
            "contract": row.get("contract", ""),
            "salary_row": row.get("salary_row", ""),
            "line": row["category"],
            "workbook_jod": row["workbook_expected"],
            "written_rule_jod": row["written_rule_expected"],
            "system_jod": row["system_actual"],
            "delta_vs_workbook_jod": row["delta_vs_workbook"],
            "delta_vs_written_rule_jod": row["delta_vs_written_rule"],
            "classification": classification,
            "reason": reason,
            "evidence": "compare/payslips/comparison.json; compare/payslips/comparison.md; system/payslips.json",
        })

with money_path.open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=money_fields)
    writer.writeheader()
    writer.writerows(money_rows)
print("queue dispositions", sum(1 for _ in queue_path.open()) - 1, "including one overview-only observation")
print("money difference rows", len(money_rows), "classes", dict(Counter(c for row in money_rows for c in row["classification"].split("; "))))
