#!/usr/bin/env python3
"""Export the accepted per-person money inputs and contract dates."""
import csv
import json
from pathlib import Path

RUN = Path(__file__).resolve().parents[1]
world = json.loads((RUN / "system/world.json").read_text())
fields = [
    "alias", "job_number", "attendance_type", "pattern", "salary_C", "contract_rate", "rate_unit",
    "general_D", "personal_BB", "bonus_BC", "salary_difference_BE", "current_advance_BL",
    "old_principal_BM_plus_BQ", "old_instalment_BM", "remaining_old_BQ", "ss_BK",
    "ss_enrolled", "registered_wage", "contract_start", "contract_end", "hire_date", "hire_date_reason",
]
path = RUN / "data/stage2-cem05-money-inputs.csv"
with path.open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=fields)
    writer.writeheader()
    for person in world["persons"]:
        money = person["salaryMoneyInputs"]
        contract = person["contract"]
        value = lambda key: money.get(key, {}).get("value") if money.get(key) else None
        old_total = sum((float(value(key) or 0) for key in ("BM", "BQ")))
        hire_override = contract.get("hireDateOverride") or {}
        writer.writerow({
            "alias": person["alias"],
            "job_number": person["jobNumber"],
            "attendance_type": contract["attendanceType"],
            "pattern": person["source"].get("patternCode"),
            "salary_C": value("C"),
            "contract_rate": contract.get("payRate"),
            "rate_unit": contract.get("payRateInterpretation"),
            "general_D": value("D"),
            "personal_BB": value("BB"),
            "bonus_BC": value("BC"),
            "salary_difference_BE": value("BE"),
            "current_advance_BL": value("BL"),
            "old_principal_BM_plus_BQ": f"{old_total:.4f}" if old_total else "0.0000",
            "old_instalment_BM": value("BM"),
            "remaining_old_BQ": value("BQ"),
            "ss_BK": value("BK"),
            "ss_enrolled": contract.get("socialSecurityEnrolled", person.get("socialSecurity", {}).get("enrolled")),
            "registered_wage": person.get("socialSecurity", {}).get("registeredWage"),
            "contract_start": contract.get("startDate"),
            "contract_end": contract.get("endDate"),
            "hire_date": contract.get("hireDate"),
            "hire_date_reason": hire_override.get("reason"),
        })
print(json.dumps({"output": str(path), "people": len(world["persons"]), "fields": fields}))
