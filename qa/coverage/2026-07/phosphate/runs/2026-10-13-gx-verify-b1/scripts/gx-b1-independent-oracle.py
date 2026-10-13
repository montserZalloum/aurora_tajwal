"""Independent pricing arithmetic from requirements/PRD, never importing app code.

The supplied snapshot's approved classification/roster quantities are pricing
inputs; this is not an independent re-verification of Stage-A classification.
Client/source discrepancies and fixture exclusions remain separate limitations.
Execute from the worktree root before reading payroll amounts.
"""
import json
from decimal import Decimal, ROUND_HALF_UP, getcontext
from pathlib import Path

getcontext().prec = 50
run = Path(__file__).resolve().parents[1]
data = json.loads((run / "data/gx-b1-independent-inputs.json").read_text(), parse_float=Decimal)
assert data["database"] == "tajwal_qa_gx_b1"
assert len(data["people"]) == 11
four = Decimal("0.0001")
zero = Decimal(0)
out = []
for person in data["people"]:
    assert len(person["contracts"]) == 1
    contract = person["contracts"][0]
    assert not contract["leave"] and not contract["allowances"]
    quantities = contract["classified"]
    rate = Decimal(str(contract["payRate"]))
    roster = next(row for row in contract["roster"] if row["face"] == "payroll")
    required = Decimal(roster["requiredSeconds"]) / 3600
    basic_hours = Decimal(quantities["basicSeconds"]) / 3600
    rest_hours = Decimal(quantities["restSeconds"]) / 3600
    approved_ot_hours = Decimal(quantities["authorizedOtSeconds"]) / 3600
    assert quantities["holidaySeconds"] == 0
    rest_entitlement = zero
    notes = []
    if contract["attendanceType"] == "شهري":
        # E04 plain 8h pattern: 208h = 26 available pattern-days.
        # PRD §4.3/§5.5.2 weighted weekly ratio Σworked/Σavailable.
        assert person["alias"] == "E04" and required == 208
        hourly = rate / (8 * 31)
        rest_entitlement = max(zero, 8 * Decimal(roster["employedDays"]) - required)
        rest_entitlement *= Decimal(quantities["basicPositiveDays"]) / (required / 8)
        basic = (basic_hours + rest_entitlement) * hourly
        multiplier = Decimal("1.5")
        notes.append("Basic includes monthly paid-rest gap × weighted completion ratio (BR-6a).")
    elif contract["attendanceType"] == "شفتات":
        hourly = rate / required
        basic = basic_hours * hourly
        multiplier = Decimal("1.25")
    else:
        assert contract["attendanceType"] == "يوميات"
        # Configured personal_flat_day, divisor 8; plain rest rate.
        hourly = rate / 8
        basic = basic_hours * hourly
        multiplier = Decimal(1)
    overtime = approved_ot_hours * hourly * Decimal("1.25")
    rest = rest_hours * hourly * multiplier
    # BR-9a/PD-715: monthly-salaried always after first employment month;
    # first month and daily workers need sixteen qualifying days.
    qualifies = quantities["workedDays"] >= 16
    if contract["attendanceType"] in ("شهري", "شفتات") and person["hireDate"] < "2026-07-01":
        qualifies = True
    ss = Decimal(str(person["ssRegisteredWage"])) * Decimal("0.075") if person["ssEnrolled"] and qualifies else zero
    gross = basic + overtime + rest
    due = sum((Decimal(str(inst["amount"])) for inst in person["julyInstalments"]
               if not inst["cancelled"] and inst["advanceStatus"] == "disbursed"), zero)
    advance = min(due, max(zero, gross - ss))
    if due:
        notes.append("E40 due 400; zero first-version entitlement caps recovery at zero. DERIVED +500 permits 400 on recompute.")
    if person["alias"] in ("E18", "E20", "E25", "E39"):
        notes.append("SS uses existing labelled QA hire-date workaround; real date remains G-32 CLIENT-INPUT.")
    if quantities["unauthorizedOtSeconds"]:
        notes.append("Unapproved OT excluded under configured mandatory authorization (FR-ATT-6); no document invented.")
    amounts = dict(basic=basic, overtime=overtime, rest=rest, leave=zero,
                   allowances=zero, ss=ss, advances=advance, net=gross-ss-advance)
    out.append({"alias": person["alias"],
                "amounts": {key: str(value.quantize(four, rounding=ROUND_HALF_UP)) for key, value in amounts.items()},
                "hourlyRateExact": str(hourly), "paidRestEntitlementHoursExact": str(rest_entitlement),
                "fixtureExcludedFromExcel": person["alias"] in ("E04", "E05", "E20", "E25", "E37", "E39"),
                "openOwnerQuestionObserveOnly": person["alias"] in ("E12", "E18", "E27"), "notes": notes})
result = {"provenance": "Written-rule pricing with audited configured inputs; not complete-source workbook equality",
          "sources": ["requirements.md BR-2/3/6a/9/10/11/12", "PRD §4.3/§5.5.2", "PD-715", "gx-b1-independent-inputs.json"],
          "conditions": ["Written Phosphate rest convention 1.5/1.25/1.0 applied before P-2",
                         "Owner-authorized income-tax-ignore configuration; otherwise calculation is blocked",
                         "Snapshot has no configured approved leave or allowances; absence is a setup/source difference",
                         "Four-decimal HALF_UP at final amount; investigate per-step precision differences separately"],
          "rows": out}
(run / "data/gx-b1-independent-oracle.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(out, ensure_ascii=False, indent=2))
