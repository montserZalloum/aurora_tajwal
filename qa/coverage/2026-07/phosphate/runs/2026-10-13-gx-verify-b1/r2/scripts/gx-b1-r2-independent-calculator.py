#!/usr/bin/env python3
"""Independent July payroll oracle from the compact, pre-P2 source readback.

This deliberately does not import product payroll code or read any payslip,
payroll-run, settlement, or prior expected-vs-actual output. It applies the
written Phosphate rules to the pre-run contract, roster, daily classification,
allowance, advance, and active convention inputs.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN, localcontext
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT = ROOT / "data" / "gx-b1-r2-independent-source.json"
DEFAULT_OUTPUT = ROOT / "data" / "gx-b1-r2-independent-expected.json"
PERIOD = "2026-07"
SITE_ID = "01M4KNA4WYMXDANX13CJ1AN29N"
FOUR_DP = Decimal("0.0001")
ZERO = Decimal("0")
HOURS_PER_DAY = Decimal("8")
SECONDS_PER_HOUR = Decimal("3600")

FIXTURE_EXCLUDED = {"E04", "E05", "E20", "E25", "E37", "E39"}
OWNER_QUESTIONS = {"E12", "E18", "E27"}


def dec(value: Any) -> Decimal:
    if value is None:
        return ZERO
    return Decimal(str(value))


def trunc4(value: Decimal) -> Decimal:
    return value.quantize(FOUR_DP, rounding=ROUND_DOWN)


def fmt(value: Decimal) -> str:
    return format(value, ".4f")


def parse_date(value: Any) -> date:
    return date.fromisoformat(str(value)[:10])


def targeting_matches(rule: dict[str, Any], context: dict[str, str]) -> bool:
    predicates = rule.get("targeting", {}).get("all", [])
    for item in predicates:
        if item.get("op") != "eq":
            return False
        attribute = str(item.get("attr"))
        if context.get(attribute) != str(item.get("value")):
            return False
    return True


def matching_rule(
    rules: list[dict[str, Any]], kind: str, context: dict[str, str]
) -> dict[str, Any]:
    matches = [
        rule
        for rule in rules
        if rule.get("kind") == kind
        and rule.get("parameters", {}).get("enabled") is True
        and targeting_matches(rule, context)
    ]
    if not matches:
        raise ValueError(f"No enabled {kind} rule matches full context {context}")
    # Apply matching conditions against the full person context first, then use
    # configured scope/priority and predicate specificity to select a winner.
    matches.sort(
        key=lambda rule: (
            int(rule.get("scopeLevel", 0)),
            int(rule.get("priority", 0)),
            len(rule.get("targeting", {}).get("all", [])),
        ),
        reverse=True,
    )
    return matches[0]


def rule_provenance(rule: dict[str, Any]) -> dict[str, Any]:
    criteria = rule.get("targeting", {})
    identity = {
        "kind": rule.get("kind"),
        "scopeLevel": rule.get("scopeLevel"),
        "priority": rule.get("priority"),
        "targeting": criteria,
        "parameters": rule.get("parameters", {}),
    }
    canonical = json.dumps(identity, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return {
        "ruleInputKey": hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16],
        "kind": rule.get("kind"),
        "scopeLevel": rule.get("scopeLevel"),
        "priority": rule.get("priority"),
        "targetingCriteria": criteria,
        "parameters": rule.get("parameters", {}),
    }


def classify_disposition(alias: str) -> tuple[str, bool, bool]:
    if alias in OWNER_QUESTIONS:
        return "observe-only-owner-question", False, True
    if alias in FIXTURE_EXCLUDED:
        return "fixture-excluded-from-Excel-equality", True, False
    return "written-rule-comparison", False, False


def saturday_week(date_value: date) -> date:
    # Saturday starts each roster week. Friday is included in that Saturday-
    # Friday bucket so a worked Friday can count toward the weekly ratio; only
    # roster-assigned work days count as available days.
    return date_value - timedelta(days=(date_value.weekday() - 5) % 7)


def day_is_worked(day: dict[str, Any]) -> bool:
    # The source readback carries the approved daily classification fact.
    # Completed approved leave counts when its configured flag says so;
    # FR-FRI-6 also counts actual work recorded on a roster rest day.
    if day.get("hasRecord") is True and day.get("qualifiesAsWorkedDay") is True:
        return True
    if day.get("approvedLeaveCountsTowardRest") is True:
        return True
    return (
        day.get("rosterDayKind") == "rest"
        and day.get("hasRecord") is True
        and int(day.get("actualSeconds") or 0) > 0
    )


def weekly_counts(days: list[dict[str, Any]]) -> dict[str, Any]:
    buckets: dict[date, dict[str, Any]] = defaultdict(
        lambda: {"dates": [], "availableDays": 0, "workedDays": 0}
    )
    for day in days:
        day_date = parse_date(day["date"])
        bucket = buckets[saturday_week(day_date)]
        bucket["dates"].append(day_date.isoformat())
        if day.get("rosterDayKind") == "work" and int(day.get("patternSeconds") or 0) > 0:
            bucket["availableDays"] += 1
        if day_is_worked(day):
            bucket["workedDays"] += 1

    weeks = []
    available_total = 0
    worked_total = 0
    for start, data in sorted(buckets.items()):
        available = data["availableDays"]
        worked = data["workedDays"]
        included = available > 0
        if included:
            available_total += available
            # The rule's weekly floor is zero for this site. Preserve raw
            # counts before applying the overall ratio cap.
            worked_total += worked
        weeks.append(
            {
                "weekStartSaturday": start.isoformat(),
                "datesInPeriod": sorted(data["dates"]),
                "workedDays": worked,
                "availableDays": available,
                "includedInWeightedRatio": included,
            }
        )
    raw_ratio = (
        Decimal(worked_total) / Decimal(available_total)
        if available_total
        else ZERO
    )
    applied_ratio = min(raw_ratio, Decimal("1"))
    return {
        "weeks": weeks,
        "workedDays": worked_total,
        "availableDays": available_total,
        "rawRatio": str(raw_ratio),
        "appliedRatio": str(applied_ratio),
    }


def active_allowances(contract: dict[str, Any]) -> tuple[Decimal, list[dict[str, Any]]]:
    total = ZERO
    rows = []
    for row in contract.get("personalAndOtherAllowanceWindows", []):
        if row.get("scope") != "personal":
            raise ValueError(
                f"Unsupported allowance scope in current source readback: {row.get('scope')}"
            )
        amount = dec(row.get("amount"))
        total += amount
        rows.append(
            {
                "scope": row.get("scope"),
                "amount": format(amount, ".4f"),
                "validFrom": row.get("validFrom"),
                "validTo": row.get("validTo"),
                # Keep this nullable source fact explicit. The source query
                # intentionally does not inner-join allowance_type.
                "allowanceTypeIdPresent": row.get("allowanceTypeIdPresent"),
                "proration": "none-personal-allowance",
            }
        )
    return total, rows


def calculate_person(
    person: dict[str, Any], rules: list[dict[str, Any]]
) -> dict[str, Any]:
    alias = person["alias"]
    contract = person["contract"]
    days = contract["days"]
    if not days:
        raise ValueError(f"No daily roster/classification inputs for {alias}")
    if any(int(day.get("holidaySeconds") or 0) for day in days):
        raise ValueError("This calculator expects July to have no PH work/allowance input")
    if contract.get("leaveRequests"):
        raise ValueError("This calculator expects no July leave requests")

    attendance_type = str(contract["attendanceType"])
    pay_kind = str(contract["payRateKind"])
    pay_rate = dec(contract["payRate"])
    rules_used: dict[str, Any] = {}
    person_context = {
        "legal_entity": "TAJWAL",
        "site": SITE_ID,
        "attendance_type": attendance_type,
    }
    selected_rules: list[dict[str, Any]] = []

    def use_rule(kind: str) -> dict[str, Any]:
        rule = matching_rule(rules, kind, person_context)
        selected_rules.append(rule_provenance(rule))
        return rule

    weekly = weekly_counts(days)
    employed_days = len(days)
    basic_seconds = sum(int(day.get("basicSeconds") or 0) for day in days)
    rest_work_seconds = sum(int(day.get("restDaySeconds") or 0) for day in days)
    unauthorised_ot_seconds = sum(
        int(day.get("unauthorisedOvertimeSeconds") or 0) for day in days
    )
    authorised_ot_seconds = 0
    for day in days:
        actual = int(day.get("actualSeconds") or 0)
        core = (
            int(day.get("basicSeconds") or 0)
            + int(day.get("restDaySeconds") or 0)
            + int(day.get("holidaySeconds") or 0)
        )
        residual_overtime = max(actual - core, 0)
        unauthorised = int(day.get("unauthorisedOvertimeSeconds") or 0)
        if residual_overtime < unauthorised:
            raise ValueError(f"{alias}: raw daily seconds do not reconcile to classified OT")
        authorised_ot_seconds += residual_overtime - unauthorised
    if authorised_ot_seconds != 0:
        raise ValueError(
            f"{alias}: source inputs show {authorised_ot_seconds} authorized OT seconds; this oracle requires the authorization facts before pricing them"
        )
    overtime_rule = use_rule("ot_authorization")
    if overtime_rule["parameters"].get("mode") != "required":
        raise ValueError("Unexpected overtime authorization policy")
    rules_used["overtimeAuthorizationMode"] = "required"
    rules_used["overtimeSourceReconciliation"] = (
        "actualSeconds - basicSeconds - restDaySeconds - holidaySeconds "
        "equals unauthorisedOvertimeSeconds for every source day; authorised residual is zero"
    )
    if attendance_type == "شهري":
        pay_model = use_rule("pay_model")
        nominal_hours = dec(pay_model["parameters"].get("denominator_hours_per_day", 8))
        rest_rule = use_rule("rest_proration")
        proration = rest_rule["parameters"]
        if (
            proration.get("weighting") != "weekly"
            or proration.get("partial_week_handling") != "weighted"
            or int(proration.get("min_qualifying_days", -1)) != 0
        ):
            raise ValueError("Active written rest-proration assumptions changed")
        multiplier_rule = use_rule("rest_day_multiplier")
        multiplier = dec(multiplier_rule["parameters"]["multiplier"])
        if multiplier != Decimal("1.5000"):
            raise ValueError("Phosphate monthly rest multiplier is not the written 1.50")
        roster_seconds = sum(int(day.get("patternSeconds") or 0) for day in days)
        gap_seconds = max(
            ZERO,
            nominal_hours * Decimal(employed_days) * SECONDS_PER_HOUR
            - Decimal(roster_seconds),
        )
        entitlement_seconds = gap_seconds * dec(weekly["appliedRatio"])
        hourly_rate = pay_rate / (nominal_hours * Decimal(employed_days))
        rules_used.update(
            {
                "nominalDayHours": str(nominal_hours),
                "restProration": "weighted-weekly-Saturday-start; roster-assigned days available; worked/available capped at 1",
                "restMultiplier": format(multiplier, ".4f"),
                "restEntitlementGapSeconds": str(gap_seconds),
                "restEntitlementSeconds": str(entitlement_seconds),
            }
        )
        basic_seconds_for_line = Decimal(basic_seconds) + entitlement_seconds
    elif attendance_type == "شفتات":
        pay_model = use_rule("pay_model")
        if pay_model["parameters"].get("premium_denominator_source") != "basic":
            raise ValueError("Shift premium denominator is not the written basic denominator")
        required_seconds = int(contract.get("payrollRequiredSeconds") or 0)
        if required_seconds <= 0:
            raise ValueError(f"Missing positive roster-required denominator for {alias}")
        roster_required_seconds = sum(
            int(day.get("patternSeconds") or 0)
            for day in days
            if day.get("rosterDayKind") == "work"
        )
        if required_seconds != roster_required_seconds:
            raise ValueError(
                f"{alias}: sourced roster denominator {required_seconds} != raw roster sum {roster_required_seconds}"
            )
        rest_rule = use_rule("rest_day_multiplier")
        multiplier = dec(rest_rule["parameters"]["multiplier"])
        if multiplier != Decimal("1.2500"):
            raise ValueError("Phosphate shifts rest multiplier is not the written 1.25")
        hourly_rate = pay_rate / (Decimal(required_seconds) / SECONDS_PER_HOUR)
        entitlement_seconds = ZERO
        basic_seconds_for_line = Decimal(basic_seconds)
        rules_used.update(
            {
                "payrollRequiredSeconds": str(required_seconds),
                "payrollRequiredHours": str(Decimal(required_seconds) / SECONDS_PER_HOUR),
                "requiredDenominatorCrossCheck": "raw roster pattern sum matches source projection",
                "restEntitlementSeconds": "0",
                "restMultiplier": format(multiplier, ".4f"),
            }
        )
    elif attendance_type == "يوميات":
        pay_model = use_rule("pay_model")
        parameters = pay_model["parameters"]
        if parameters.get("rate_source") != "personal_flat_day":
            raise ValueError("Daily pay rate source is not the Phosphate personal-flat-day profile")
        day_divisor = dec(parameters.get("day_divisor"))
        if day_divisor != Decimal("8"):
            raise ValueError("Phosphate daily divisor is not the written 8-hour divisor")
        rest_rule = use_rule("rest_day_multiplier")
        multiplier = dec(rest_rule["parameters"]["multiplier"])
        if multiplier != Decimal("1.0000"):
            raise ValueError("Phosphate daily rest multiplier is not the written 1.00")
        hourly_rate = pay_rate / day_divisor
        entitlement_seconds = ZERO
        basic_seconds_for_line = Decimal(basic_seconds)
        rules_used.update(
            {
                "dailyRateSource": parameters.get("rate_source"),
                "dailyDivisorHours": str(day_divisor),
                "restEntitlementSeconds": "0",
                "restMultiplier": format(multiplier, ".4f"),
            }
        )
    else:
        raise ValueError(f"Unexpected Phosphate attendance type {attendance_type!r}")

    tax_rule = use_rule("income_tax")
    if tax_rule["parameters"].get("applies") is not False:
        raise ValueError("Phosphate tax is not disabled by the recorded owner ruling")

    basic = trunc4((basic_seconds_for_line / SECONDS_PER_HOUR) * hourly_rate)
    overtime = trunc4(ZERO)  # source classification labels these seconds unauthorized
    rest = trunc4(
        (Decimal(rest_work_seconds) / SECONDS_PER_HOUR)
        * hourly_rate
        * (multiplier if attendance_type in {"شهري", "شفتات", "يوميات"} else ZERO)
    )
    leave = trunc4(ZERO)
    allowances_total, allowances = active_allowances(contract)
    allowances_line = trunc4(allowances_total)
    tax = trunc4(ZERO)

    ss_policy = use_rule("ss_policy")
    ss_params = ss_policy["parameters"]
    if ss_params.get("mode") != "by_employment_type":
        raise ValueError("Unexpected SS policy mode")
    attended_dates = sorted(
        {
            parse_date(day["date"]).isoformat()
            for day in days
            if day.get("hasRecord") is True
        }
    )
    is_monthly_salaried = attendance_type in {"شهري", "شفتات"}
    first_employment_month = str(person.get("hireDate", ""))[:7] == PERIOD
    day_threshold = int(ss_params.get("first_month_threshold", 16))
    coverage = bool(person.get("ssEnrolled"))
    if is_monthly_salaried and first_employment_month:
        coverage = coverage and len(attended_dates) >= day_threshold
    elif not is_monthly_salaried:
        coverage = coverage and len(attended_dates) >= int(ss_params.get("min_distinct_days", 16))
    ss_rate = dec(ss_params.get("employee_rate"))
    employer_rate = dec(ss_params.get("employer_rate"))
    registered_wage = dec(person.get("ssRegisteredWage"))
    ss = trunc4(registered_wage * ss_rate) if coverage else trunc4(ZERO)
    employer_ss = trunc4(registered_wage * employer_rate) if coverage else trunc4(ZERO)

    gross = trunc4(basic + overtime + rest + leave + allowances_line)
    net_before_advance = trunc4(gross - ss - tax)
    eligible_installments = [
        item
        for item in contract.get("julyAdvanceInstallments", [])
        if item.get("cancelled") is not True and item.get("posted") is not True
    ]
    due_advance = sum((dec(item.get("amount")) for item in eligible_installments), ZERO)
    advance = trunc4(min(due_advance, max(net_before_advance, ZERO)))
    net = trunc4(gross - ss - tax - advance)

    disposition, excluded, owner_question = classify_disposition(alias)
    return {
        "alias": alias,
        "attendanceType": attendance_type,
        "payRateKind": pay_kind,
        "rawInputs": {
            "hireDate": person.get("hireDate"),
            "ssEnrolled": person.get("ssEnrolled"),
            "ssEnrolledFrom": person.get("ssEnrolledFrom"),
            "ssRegisteredWage": format(registered_wage, ".4f"),
            "contractPayRate": format(pay_rate, ".4f"),
            "employedDays": employed_days,
            "basicSeconds": basic_seconds,
            "restDayWorkSeconds": rest_work_seconds,
            "unauthorisedOvertimeSeconds": unauthorised_ot_seconds,
            "authorisedOvertimeSeconds": authorised_ot_seconds,
            "unauthorisedOvertimePrice": "0.0000",
            "payrollRequiredSeconds": contract.get("payrollRequiredSeconds"),
            "personalAllowanceWindows": allowances,
            "julyAdvanceInstallments": contract.get("julyAdvanceInstallments", []),
            "distinctAttendanceDates": attended_dates,
            "weeklyRestProrationInputs": weekly,
        },
        "derived": {
            "basicHourlyRate": str(hourly_rate),
            "restMultiplier": rules_used.get("restMultiplier"),
            "restEntitlementSeconds": rules_used.get("restEntitlementSeconds"),
            "restEntitlementGapSeconds": rules_used.get("restEntitlementGapSeconds"),
            "incomeTaxApplies": False,
            "socialSecurityCovered": coverage,
            "socialSecurityDistinctAttendanceDays": len(attended_dates),
            "firstEmploymentMonth": first_employment_month,
            "grossBeforeDeductions": fmt(gross),
            "netBeforeAdvance": fmt(net_before_advance),
            "lineAmountTruncation": "TRUNC toward zero at 4 dp per payslip line",
            "settlementNetPayable": format(net.quantize(Decimal("0.01"), rounding=ROUND_DOWN), ".2f"),
        },
        "rulesUsed": rules_used,
        "resolvedRuleInputs": selected_rules,
        "expected": {
            "basic": fmt(basic),
            "overtime": fmt(overtime),
            "rest": fmt(rest),
            "leave": fmt(leave),
            "allowances": fmt(allowances_line),
            "ss": fmt(ss),
            "advances": fmt(advance),
            "net": fmt(net),
            "employerSsDisplay": fmt(employer_ss),
            "tax": fmt(tax),
        },
        "comparisonDisposition": disposition,
        "excludedFromExcelEquality": excluded,
        "openOwnerQuestionObserveOnly": owner_question,
        "ownerQuestion": (
            "Record the system value; no workbook PASS/FAIL"
            if owner_question
            else None
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    raw_bytes = args.input.read_bytes()
    source = json.loads(raw_bytes)
    if source.get("month") != PERIOD:
        raise ValueError(f"Expected {PERIOD} source inputs, got {source.get('month')!r}")
    people = source.get("people", [])
    aliases = [person.get("alias") for person in people]
    expected_aliases = {"E04", "E05", "E12", "E16", "E18", "E20", "E25", "E27", "E37", "E39", "E40"}
    if set(aliases) != expected_aliases or len(aliases) != len(expected_aliases):
        raise ValueError(f"Source cohort mismatch: {sorted(aliases)}")

    with localcontext() as context:
        context.prec = 50
        rows = [calculate_person(person, source["activeRuleInputs"]) for person in people]

    result = {
        "oracle": "gx-b1-r2-independent-written-rule-calculator",
        "version": 1,
        "period": PERIOD,
        "provenance": {
            "sourceReadback": args.input.name,
            "sourceSha256": hashlib.sha256(raw_bytes).hexdigest(),
            "sourceDatabase": source.get("database"),
            "sourceCapturedAt": source.get("capturedAt"),
            "noPayrollOutputsRead": True,
            "inputs": [
                "approved daily classification and raw roster inputs from the pre-P2 readback",
                "effective-dated employment/contract rates and SS registration",
                "nullable allowance rows retained without an allowance_type inner join",
                "July due advance instalments and active Phosphate rule inputs",
            ],
        },
        "formulaBasis": [
            "requirements.md BR-6a: paid rest hours = max(0, 8 * employed days - PH-inclusive roster hours) * configured completion ratio; weekly ratio is weighted worked days / own-roster available days, capped at 1",
            "requirements.md BR-9a: statutory SS coverage by employment type, first employment month threshold for monthly-salaried workers, and 16 distinct attendance days for daily workers",
            "requirements.md BR-11: personal allowance is never prorated",
            "Overtime is priced only when authorized; source daily actual-minus-basic/rest/PH seconds reconcile exactly to classified unauthorized overtime on all 11 people, so authorized seconds and expected overtime pay are zero under the required-authorization rule",
            "docs/PRD.md §5.5.1-§5.5.2, §5.5.5-§5.5.6, PRD-INV-6, PD-383/429; Phosphate rest matrix monthly 1.50 / shifts 1.25 / daily 1.00",
        ],
        "rounding": "No rounding. Truncate each line toward zero to 4 dp; settlement payable is shown separately at TRUNC(net,2).",
        "fixtureExcludedAliases": sorted(FIXTURE_EXCLUDED),
        "ownerQuestionAliases": ["E12", "E18", "E27"],
        "ownerQuestionAliasNotes": {"E27": "C24 zero attendance"},
        "people": rows,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(f"wrote {args.output}")
    print("alias basic overtime rest leave allowances ss advances net disposition")
    for row in rows:
        exp = row["expected"]
        print(
            row["alias"],
            exp["basic"], exp["overtime"], exp["rest"], exp["leave"],
            exp["allowances"], exp["ss"], exp["advances"], exp["net"],
            row["comparisonDisposition"],
        )
    for row in rows:
        if row["attendanceType"] == "شهري":
            ratio = row["rawInputs"]["weeklyRestProrationInputs"]
            print(
                "monthly-rest-weekly-counts",
                row["alias"],
                "worked/available",
                f"{ratio['workedDays']}/{ratio['availableDays']}",
                "ratio",
                ratio["appliedRatio"],
                "weeks",
                json.dumps(ratio["weeks"], ensure_ascii=False, separators=(",", ":")),
            )


if __name__ == "__main__":
    main()
