import csv
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path


BASE = Path(__file__).resolve().parents[1]
queue = json.loads((BASE / "data/stage3-cemo05-queue-read.json").read_text())
queue_path = BASE / "data/stage3-cemo05-queue-dispositions.csv"
queue_fields = [
    "record_type", "item_id", "status", "kind", "alias", "contract", "salary_row",
    "entry_date", "actual_hours", "roster_hours", "authorised_hours", "unauthorised_hours",
    "overview_count", "ui_list_count", "classification", "rule_text", "evidence",
]
queue_rows = []

for auth in queue["overtimeAuthorizationReadback"]["rows"]:
    queue_rows.append({
        "record_type": "resolved_overtime_authorization",
        "item_id": auth["id"],
        "status": auth["status"],
        "kind": auth["kind"],
        "alias": auth["alias"],
        "contract": auth["contractKey"],
        "salary_row": auth["salaryRow"],
        "entry_date": auth["entryDate"],
        "authorised_hours": auth["hours"],
        "unauthorised_hours": "0",
        "classification": "our_input; exact K-006 excess; A-17 authorization attached and T-7 item resolved",
        "rule_text": "authorisation_attached; requester=QA-CEMO05-SUPERVISOR; authorizer=U-140 project manager",
        "evidence": "data/stage3-cemo05-overtime-authorizations.json; data/stage3-cemo05-queue-read.json; sql/1791973917513-stage3-cemo05-t7-ot-closure-readback.txt",
    })

for item in queue["items"]:
    evidence = item.get("evidence") or {}
    period = item["entryDate"]
    if period == "2026-05":
        classification = "our_input; K-009 SALARY blank/short dates and/or K-006 excess; T-7 row is period-level without a day-specific absence reason"
    else:
        classification = "our_input; post-May roster noise on open-ended contracts; no end date was supplied (lesson 24)"
    queue_rows.append({
        "record_type": "open_roster_mismatch",
        "item_id": item["id"],
        "status": item["status"],
        "kind": item["kind"],
        "alias": item["alias"],
        "contract": item["contractKey"],
        "salary_row": item.get("salaryRow"),
        "entry_date": period,
        "actual_hours": str(Decimal(evidence.get("actual_seconds", 0)) / Decimal(3600)),
        "roster_hours": str(Decimal(evidence.get("roster_seconds", 0)) / Decimal(3600)),
        "classification": classification,
        "rule_text": "roster_mismatch; period-level item; no item-specific date or absence text is present",
        "evidence": "data/stage3-cemo05-queue-read.json; punches/README.md; reference/cases.md",
    })

over16 = queue["over16Discrepancy"]
queue_rows.append({
    "record_type": "overview_only_not_item",
    "status": "no detail row",
    "kind": "over_16h_person_day",
    "overview_count": over16["overviewCount"],
    "ui_list_count": over16["uiListCount"],
    "classification": "uncertain; overview count 1, UI list 0, SQL open rows 0; no item text, person, contract, or date to ground a product claim",
    "rule_text": "No matching item was available in the UI or open-item SQL read-back.",
    "evidence": "data/stage3-cemo05-queue-read.json; sql/1791973917489-stage3-cemo05-t7-open-queue-readback.txt",
})

if queue["overview"]["totals"].get("open") != queue["uiItemCount"]:
    queue_rows.append({
        "record_type": "overview_vs_list_count",
        "status": "unresolved aggregate discrepancy",
        "kind": "all_open_items",
        "overview_count": queue["overview"]["totals"].get("open"),
        "ui_list_count": queue["uiItemCount"],
        "classification": "uncertain; overview aggregate says 0 while UI and database item lists each contain 22 open roster_mismatch rows",
        "rule_text": "Single T-7 checkpoint only; no additional read was taken to infer a cause.",
        "evidence": "data/stage3-cemo05-queue-read.json",
    })

with queue_path.open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=queue_fields)
    writer.writeheader()
    writer.writerows(queue_rows)

comparison = json.loads((BASE / "compare/payslips/comparison.json").read_text())
money_path = BASE / "data/stage3-cemo05-money-line-classifications.csv"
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

    if category in ("basic", "overtime"):
        classes.append("source_inconsistency")
        reasons.append("SALARY AV presents all row hours times rate on basic and AW is blank/zero; the written rule and system split 1,912 basic plus 402 OT at the same rate, so the line presentation differs while total pay follows the rule.")
    elif category == "allowances":
        allowance_exception = salary_row in (29, 31, 38) or (scope == "person" and alias in ("O02", "O03", "O09"))
        if allowance_exception:
            classes.append("owner_ruling_needed")
            reasons.append("The selected rule is D times positive-basic days divided by 31, while SALARY BA29/BA31/BA38 retains a conflicting manual or cached value; keep both oracle columns pending the allowance ruling.")
        if Decimal(str(row["delta_vs_written_rule"])) != 0:
            classes.append("product")
            reasons.append("Read-back has exact_amount and stored amount at four decimals; the residual against exact division is a precision behavior already tracked under G-58.")
    elif category == "advance_recovery" and scope == "contract" and alias == "O02":
        classes.append("input")
        reasons.append("The owner-ratified ADV convention is person-level: the full 200 JOD May recovery is posted to O02 primary P, not split P 150/S 50 as the workbook rows display; person total matches.")
    elif category in ("income_tax", "total_deductions") and alias == "O04":
        classes.append("environment")
        reasons.append("O04 P has 8.40 JOD income tax from the labelled, unconfirmed Jordan-2026 workaround (G-28).")
    elif category in ("gross", "net"):
        allowance_rows = (29, 30, 31, 37, 38)
        allowance_persons = ("O02", "O03", "O08", "O09")
        allowance_contributor = (scope == "contract" and salary_row in allowance_rows) or (scope == "person" and alias in allowance_persons)
        if allowance_contributor and Decimal(str(row["delta_vs_written_rule"])) != 0:
            if salary_row in (29, 31, 38) or (scope == "person" and alias in ("O02", "O03", "O09")):
                classes.append("owner_ruling_needed")
                reasons.append("This total carries the BA29/BA31/BA38 workbook-vs-rule choice; D times positive-basic days divided by 31 is the written-rule comparator.")
            classes.append("product")
            reasons.append("The associated allowance exact amount is stored to four decimals; the residual is shown in the payslip read-back and falls under existing G-58 precision behavior.")
        if category == "net" and scope == "contract" and alias == "O02":
            classes.append("input")
            reasons.append("The person-level ADV ruling assigns O02's 200 JOD recovery to primary P; contract-net values therefore shift by 50 JOD while the person-level net remains the comparison basis.")
        if alias == "O04" and category == "net":
            classes.append("environment")
            reasons.append("The 8.40 JOD net difference is the O04 P income-tax line from the labelled Jordan-2026 workaround (G-28).")
    elif category == "total_deductions" and scope == "contract" and alias == "O02":
        classes.append("input")
        reasons.append("The person-level ADV ruling moves the O02 200 JOD recovery to P; the source-row expectation is P 150/S 50.")

    if not classes:
        classes.append("uncertain")
        reasons.append("The comparator marks this row different from the workbook; no separate cause was confirmed for the residual.")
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
            "evidence": "compare/payslips/comparison.json; system/payslips-r2.json; reference/calc/expected.json",
        })

with money_path.open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=money_fields)
    writer.writeheader()
    writer.writerows(money_rows)

class_counts = Counter(name for row in money_rows for name in row["classification"].split("; "))
queue_counts = Counter(row["record_type"] for row in queue_rows)
print("queue dispositions", len(queue_rows), dict(queue_counts))
print("money difference rows", len(money_rows), dict(class_counts))
