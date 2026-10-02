#!/usr/bin/env python3
"""Independent Run 03 oracle from pseudonymized customer inputs and written rules.

Standard-library-only calculation. It does not import api/ or packages/ and reads
no product implementation. Input is data/qa-source-data.json, produced by the
source transformation script with private identities removed.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal, ROUND_HALF_UP, ROUND_DOWN
from pathlib import Path

RUN = Path(__file__).resolve().parents[2]
INPUT = RUN / 'data/qa-source-data.json'
OUT_JSON = RUN / 'data/oracle-expected.json'
OUT_MD = RUN / 'data/oracle-expected.md'
PERIOD_START = date(2026, 7, 1)
PERIOD_END = date(2026, 8, 1)
Q4 = Decimal('0.0001')
Q2 = Decimal('0.01')
ZERO = Decimal(0)
HOUR = Decimal(3600)

RULE_SOURCES = {
    'source_rate_and_shifts_model': 'docs/PRD.md §4.3 (shifts: monthly salary ÷ المطلوب); E2E-006 owner ruling (26 Sep 2026): the E-3 شفتات contract rate is the MONTHLY salary.',
    'required_hours_and_roster': 'docs/PRD.md §3.2.3, PRD-INV-22; docs/phases/phase-2-rostering/spec.md required-hours projection.',
    'exact_pairing_and_entry_date': 'docs/phases/phase-3-attendance/spec.md §§2.5–2.7; BR-5; PD-342 roster-aware rescue when source-supported; Asia/Amman.',
    'rounding': 'docs/phases/phase-3-attendance/spec.md §§2.5, 2.8, 3; default symmetric nearest quarter per day; exact device seconds retained.',
    'classification': 'docs/PRD.md §5.4.1 BR-1; PH > rest (roster=0) > basic=min(A,R), overtime=max(A−R,0).',
    'midnight_holiday': 'docs/PRD.md §5.4.3, PD-349, PD-621; physical local-midnight split; overtime_first default.',
    'overtime_authorization': 'docs/PRD.md §5.3.8 and §4.3; required by default, document-bearing cover pays the 1.25 premium, uncovered overtime stays visible and blocks close.',
    'multipliers': 'PD-428 (rest-day work on شفتات = 1.25); docs/PRD.md §5.4.2 (OT 1.25; PH 1.5).',
    'social_security': 'docs/PRD.md §5.5.6 BR-9a–BR-9c: 2026 ceiling JOD 3,733, employee 7.5%, employer 14.25%; treatment of shifts as monthly salaried is DD-7 inference.',
    'deductions_and_tax': 'docs/PRD.md PRD-INV-5/6 and docs/requirements.md BR-13: payslip lines truncate to NUMERIC(18,4) and bank net truncates to 2 dp; docs/PRD.md §5.5.6 and DD-5: source corpus lacks income-tax brackets/exemptions.',
}


def D(value: object) -> Decimal:
    return Decimal(str(value if value not in (None, '') else 0))


def fmt(value: Decimal | int | float | None, places: int = 4) -> str | None:
    if value is None:
        return None
    return f'{D(value):.{places}f}'


def round_to(value: Decimal, quantum: Decimal) -> Decimal:
    return value.quantize(quantum, rounding=ROUND_HALF_UP)


def stored_line(value: Decimal) -> Decimal:
    # PRD-INV-6 truncates payslip lines to NUMERIC(18,4); BR-13 truncates bank net to 2 dp.
    return value.quantize(Q4, rounding=ROUND_DOWN)


def trunc2(value: Decimal) -> Decimal:
    return value.quantize(Q2, rounding=ROUND_DOWN)


def punch_stamp(punch: dict) -> datetime:
    day = date.fromisoformat(str(punch['date'])[:10])
    raw = str(punch['time']).strip()
    parsed_time = None
    for pattern in ('%H:%M:%S', '%H:%M'):
        try:
            parsed_time = datetime.strptime(raw, pattern).time()
            break
        except ValueError:
            continue
    if parsed_time is None:
        raise ValueError(f"Unrecognized time for {punch['alias'] if 'alias' in punch else 'selected punch'}")
    return datetime.combine(day, parsed_time)


def kind(punch: dict) -> str:
    state = str(punch['state']).strip().casefold()
    if state == 'check in':
        return 'in'
    if state == 'check out':
        return 'out'
    raise ValueError('Selected source has an unknown punch state')


def clean_and_pair(employee: dict) -> tuple[dict, list[dict]]:
    events = []
    for punch in employee['punches']:
        events.append({
            'stamp': punch_stamp(punch),
            'kind': kind(punch),
            'source_row': int(punch['source_row']),
        })
    events.sort(key=lambda item: (item['stamp'], item['source_row']))

    duplicate_candidates: set[int] = set()
    noise_indices: set[int] = set()
    noise_pairs: list[list[int]] = []
    for i in range(1, len(events)):
        previous, current = events[i - 1], events[i]
        gap = current['stamp'] - previous['stamp']
        if previous['kind'] == current['kind'] and gap <= timedelta(minutes=3):
            duplicate_candidates.add(i)
        if previous['kind'] == 'in' and current['kind'] == 'out' and gap <= timedelta(minutes=5):
            noise_indices.update((i - 1, i))
            noise_pairs.append([previous['source_row'], current['source_row']])

    # Cleaning actions are disjoint: if a punch qualifies both ways, it is charged to noise.
    collapsed = duplicate_candidates - noise_indices
    kept = [event for i, event in enumerate(events) if i not in (collapsed | noise_indices)]
    intervals: list[dict] = []
    unmatched: list[dict] = []
    pending: list[dict] = []
    for event in kept:
        if event['kind'] == 'in':
            pending.append(event)
            continue
        if not pending:
            unmatched.append({'kind': 'orphan_out', 'source_row': event['source_row'], 'date': event['stamp'].date().isoformat()})
            continue
        candidates = [candidate for candidate in pending if timedelta(0) <= event['stamp'] - candidate['stamp'] <= timedelta(hours=20)]
        overlong = False
        chosen = candidates[0] if candidates else pending[0]
        if not candidates:
            overlong = True
        displaced = [candidate for candidate in pending if candidate is not chosen]
        for candidate in displaced:
            unmatched.append({'kind': 'stray_in', 'source_row': candidate['source_row'], 'date': candidate['stamp'].date().isoformat()})
        start, end = chosen['stamp'], event['stamp']
        seconds = Decimal(str((end - start).total_seconds()))
        if seconds < 0:
            raise ValueError('Out punch precedes selected in punch')
        intervals.append({
            'entry_date': start.date().isoformat(),
            'start_local': start.isoformat(timespec='minutes'),
            'end_local': end.isoformat(timespec='minutes'),
            'duration_seconds': int(seconds),
            'duration_hours_exact': seconds / HOUR,
            'crosses_midnight': start.date() != end.date(),
            'over_20h': overlong or seconds > Decimal(20 * 3600),
            'source_rows': [chosen['source_row'], event['source_row']],
        })
        pending = []
    for event in pending:
        unmatched.append({'kind': 'unpaired_in', 'source_row': event['source_row'], 'date': event['stamp'].date().isoformat()})

    cleaning = {
        'raw_event_count': len(events),
        'collapsed_duplicate_source_rows': [events[i]['source_row'] for i in sorted(collapsed)],
        'discarded_noise_source_rows': [events[i]['source_row'] for i in sorted(noise_indices)],
        'discarded_noise_pair_source_rows': noise_pairs,
        'kept_event_count': len(kept),
        'pair_count': len(intervals),
        'unmatched': unmatched,
        'cleaning_basis': '3-minute later same-state collapse; sub-5-minute IN→OUT noise pair discard; all other punches kept and queued when unpaired. A separate PD-342 pass may roster-rescue an older kept IN without erasing the noise verdict.',
        'pairing_basis': 'Oldest pending IN within 20 hours; exact seconds; entry date is the Amman date of the IN. Displaced and orphan punches remain listed.',
    }
    return cleaning, intervals


def apply_pd342_source_supported_rescues(employee: dict, cleaning: dict, intervals: list[dict]) -> None:
    """Apply the written PD-342 roster-aware rescue when the customer day total confirms it.

    Generic cleaning retains the sub-five-minute noise verdict. PD-342 permits the
    older kept IN to use that noise pair's OUT only when the customer daily-hours
    figure independently confirms the rounded interval and no later kept OUT exists.
    """
    punches = employee['punches']
    by_row = {int(p['source_row']): p for p in punches}
    noise_rows = {row for pair in cleaning['discarded_noise_pair_source_rows'] for row in pair}
    in_use = {row for interval in intervals for row in interval['source_rows']}
    unmatched_rows = {(item['date'], item['source_row']) for item in cleaning['unmatched']}
    rescues = []
    for noise_in_row, noise_out_row in cleaning['discarded_noise_pair_source_rows']:
        noise_in, noise_out = by_row[int(noise_in_row)], by_row[int(noise_out_row)]
        noise_date = str(noise_in['date'])[:10]
        supported_hours = D(employee['source_daily_hours_by_date'].get(noise_date, 0))
        if supported_hours <= ZERO or str(noise_out['date'])[:10] != noise_date:
            continue
        noise_in_stamp, noise_out_stamp = punch_stamp(noise_in), punch_stamp(noise_out)
        if noise_out_stamp - noise_in_stamp > timedelta(minutes=5):
            continue
        kept_ins = [p for p in punches if str(p['date'])[:10] == noise_date
                    and kind(p) == 'in' and int(p['source_row']) not in noise_rows
                    and int(p['source_row']) not in in_use
                    and (noise_date, int(p['source_row'])) in unmatched_rows]
        for kept_in in kept_ins:
            start, end = punch_stamp(kept_in), noise_out_stamp
            if not (timedelta(0) <= end - start <= timedelta(hours=20)):
                continue
            later_kept_out = [p for p in punches if str(p['date'])[:10] == noise_date
                              and kind(p) == 'out' and int(p['source_row']) not in noise_rows
                              and start < punch_stamp(p) <= start + timedelta(hours=20)]
            if later_kept_out:
                continue
            seconds = int((end - start).total_seconds())
            payable = Decimal(round_daily(seconds)) / HOUR
            if payable != supported_hours:
                continue
            rescues.append((kept_in, noise_out, seconds, start, end))
    # Ambiguous candidates are never selected by this independent oracle.
    if len(rescues) != 1:
        return
    kept_in, noise_out, seconds, start, end = rescues[0]
    kept_row, out_row = int(kept_in['source_row']), int(noise_out['source_row'])
    cleaning['unmatched'] = [u for u in cleaning['unmatched'] if not (u['date'] == start.date().isoformat() and u['source_row'] == kept_row)]
    cleaning['pd342_roster_aware_rescues'] = [{
        'entry_date': start.date().isoformat(),
        'kept_in_source_row': kept_row,
        'noise_in_source_row': int(noise_in_row),
        'noise_out_source_row': out_row,
        'duration_seconds': seconds,
        'duration_hours_exact': fmt(Decimal(seconds) / HOUR),
        'source_daily_hours': fmt(supported_hours),
        'rounded_hours_match_source': fmt(payable),
        'pairing_method': 'roster_window',
        'confidence': 'roster_assisted',
        'rule': 'PD-342; noise verdict retained, roster-window rescue credited because no later kept OUT exists and the source daily total agrees after quarter-hour rounding.',
    }]
    cleaning['pair_count'] += 1
    intervals.append({
        'entry_date': start.date().isoformat(), 'start_local': start.isoformat(timespec='minutes'),
        'end_local': end.isoformat(timespec='minutes'), 'duration_seconds': seconds,
        'duration_hours_exact': Decimal(seconds) / HOUR, 'crosses_midnight': start.date() != end.date(),
        'over_20h': False, 'source_rows': [kept_row, out_row], 'pairing_method': 'roster_window',
        'confidence': 'roster_assisted', 'source_supported_rule': 'PD-342',
    })


def round_daily(seconds: int) -> int:
    # Symmetric nearest-quarter rounding. Seconds are nonnegative in this data.
    units = (Decimal(seconds) / Decimal(900)).quantize(Decimal('1'), rounding=ROUND_HALF_UP)
    return int(units * Decimal(900))


def holiday_seconds(interval: dict, holiday_dates: set[str]) -> int:
    start = datetime.fromisoformat(interval['start_local'])
    end = datetime.fromisoformat(interval['end_local'])
    total = 0
    cursor = start
    while cursor < end:
        next_midnight = datetime.combine(cursor.date() + timedelta(days=1), time.min)
        segment_end = min(end, next_midnight)
        if cursor.date().isoformat() in holiday_dates:
            total += int((segment_end - cursor).total_seconds())
        cursor = segment_end
    return total


def classify(employee: dict, intervals: list[dict], holiday_dates: set[str], authorized_dates: set[str], correction: dict | None = None) -> dict:
    roster = {key: D(value) for key, value in employee['roster_hours_by_date'].items()}
    exact_seconds: dict[str, int] = defaultdict(int)
    pair_seconds_by_date: dict[str, list[dict]] = defaultdict(list)
    for interval in intervals:
        key = interval['entry_date']
        if not (PERIOD_START.isoformat() <= key < PERIOD_END.isoformat()):
            continue
        exact_seconds[key] += int(interval['duration_seconds'])
        pair_seconds_by_date[key].append(interval)

    classified_days = []
    buckets = {'basic': ZERO, 'overtime': ZERO, 'authorised_overtime': ZERO, 'unauthorised_overtime': ZERO, 'rest_day': ZERO, 'holiday': ZERO}
    absences = []
    for offset in range(31):
        day = PERIOD_START + timedelta(days=offset)
        key = day.isoformat()
        expected_roster = roster.get(key, ZERO)
        seconds = exact_seconds.get(key, 0)
        payable_seconds = round_daily(seconds)
        payable_hours = Decimal(payable_seconds) / HOUR
        correction_seconds = 0
        if correction and correction.get('date') == key:
            correction_seconds = int(correction['to_seconds']) - int(correction['from_seconds'])
            payable_seconds += correction_seconds
            payable_hours = Decimal(payable_seconds) / HOUR

        if expected_roster > ZERO and payable_seconds == 0:
            absences.append(key)

        base = {'basic': ZERO, 'overtime': ZERO, 'rest_day': ZERO, 'holiday': ZERO}
        if payable_hours > ZERO:
            if expected_roster == ZERO:
                base['rest_day'] = payable_hours
            else:
                base['basic'] = min(payable_hours, expected_roster)
                base['overtime'] = max(payable_hours - expected_roster, ZERO)

        ph_seconds = sum(holiday_seconds(interval, holiday_dates) for interval in pair_seconds_by_date.get(key, []))
        # If every physical second of a record falls inside a recognized PH, BR-1
        # makes the PH bucket equal the record's payable A after per-day rounding.
        # For a crossing record, only the exact PH segment moves; the rounded
        # residual remains in the non-PH bucket under PD-621's segment rule.
        wholly_holiday_work = seconds > 0 and ph_seconds == seconds
        ph_hours = payable_hours if wholly_holiday_work else min(Decimal(ph_seconds) / HOUR, payable_hours)
        if ph_hours > ZERO:
            # PD-349/PD-621: split at local midnight. PH seconds move from a rest bucket
            # on a roster rest entry; otherwise overtime_first then basic is the default.
            remaining = ph_hours
            take = min(base['rest_day'], remaining)
            base['rest_day'] -= take
            remaining -= take
            take = min(base['overtime'], remaining)
            base['overtime'] -= take
            remaining -= take
            take = min(base['basic'], remaining)
            base['basic'] -= take
            remaining -= take
            if remaining > Decimal('0.0001'):
                raise ValueError(f'PH split exceeds the source-supported base buckets on {key}')
            base['holiday'] += ph_hours

        auth_hours = min(base['overtime'], base['overtime']) if key in authorized_dates else ZERO
        unauth_hours = base['overtime'] - auth_hours
        row = {
            'date': key,
            'roster_hours': fmt(expected_roster),
            'device_seconds_exact': seconds,
            'payable_seconds_after_daily_rounding': payable_seconds - correction_seconds,
            'payable_hours_after_daily_rounding': fmt((Decimal(payable_seconds - correction_seconds) / HOUR)),
            'derived_correction_seconds': correction_seconds,
            'basic_hours': fmt(base['basic']),
            'authorised_overtime_hours': fmt(auth_hours),
            'unauthorised_overtime_hours': fmt(unauth_hours),
            'rest_day_hours': fmt(base['rest_day']),
            'holiday_hours': fmt(base['holiday']),
            'holiday_seconds_from_real_pair_spans': ph_seconds,
        }
        classified_days.append(row)
        buckets['basic'] += base['basic']
        buckets['overtime'] += base['overtime']
        buckets['authorised_overtime'] += auth_hours
        buckets['unauthorised_overtime'] += unauth_hours
        buckets['rest_day'] += base['rest_day']
        buckets['holiday'] += base['holiday']

    rostered_hours = sum(roster.get((PERIOD_START + timedelta(days=i)).isoformat(), ZERO) for i in range(31))
    required_hours = sum(
        roster.get((PERIOD_START + timedelta(days=i)).isoformat(), ZERO)
        for i in range(31)
        if (PERIOD_START + timedelta(days=i)).isoformat() not in holiday_dates
    )
    exact_july_seconds = sum(seconds for key, seconds in exact_seconds.items() if PERIOD_START.isoformat() <= key < PERIOD_END.isoformat())
    payable_july_seconds = sum(row['payable_seconds_after_daily_rounding'] + row['derived_correction_seconds'] for row in classified_days)
    return {
        'rostered_hours_ph_inclusive': fmt(rostered_hours),
        'required_hours_ph_exclusive': fmt(required_hours),
        'expected_worked_hours_exact_before_rounding': fmt(Decimal(exact_july_seconds) / HOUR),
        'expected_worked_hours_payable_after_rounding': fmt(Decimal(payable_july_seconds) / HOUR),
        'classification_buckets_hours': {key: fmt(value) for key, value in buckets.items()},
        'absence_days': absences,
        'rest_work_dates': [row['date'] for row in classified_days if D(row['rest_day_hours']) > ZERO],
        'overtime_dates': [row['date'] for row in classified_days if D(row['unauthorised_overtime_hours']) + D(row['authorised_overtime_hours']) > ZERO],
        'public_holiday_dates_in_variant': sorted(holiday_dates),
        'authorized_overtime_dates_in_variant': sorted(authorized_dates),
        'unmatched_punches': [], # attached from the cleaning ledger by caller
        'days': [row for row in classified_days if row['device_seconds_exact'] or row['roster_hours'] != '0.0000' or row['derived_correction_seconds']],
        '_required_hours_decimal': required_hours,
        '_buckets_decimal': buckets,
    }


def price(employee: dict, classification: dict) -> dict:
    rate = round_to(D(employee['source_rate_jod']), Q2)
    required = classification['_required_hours_decimal']
    buckets = classification['_buckets_decimal']
    hourly = rate / required if required else ZERO
    line_amounts = {
        'basic_pay': stored_line(buckets['basic'] * hourly),
        'authorised_overtime_pay': stored_line(buckets['authorised_overtime'] * hourly * Decimal('1.25')),
        'unauthorised_overtime_premium_pay': ZERO,
        'rest_day_pay': stored_line(buckets['rest_day'] * hourly * Decimal('1.25')),
        'holiday_work_premium': stored_line(buckets['holiday'] * hourly * Decimal('1.50')),
        'allowances': ZERO,
        'advances': ZERO,
        'other_deductions': ZERO,
    }
    gross = sum(line_amounts.values(), ZERO)
    ss_base = min(rate, Decimal('3733.00'))
    ss_employee = stored_line(ss_base * Decimal('0.075'))
    ss_employer = stored_line(ss_base * Decimal('0.1425'))
    net_pre_tax = trunc2(gross - ss_employee)
    return {
        'source_monthly_rate_jod': fmt(rate, 2),
        'pay_rate_interpretation': 'E-3 شفتات contract rate is the MONTHLY salary under the E2E-006 owner ruling (26 Sep 2026); basic hourly rate = monthly salary ÷ required hours.',
        'basic_hourly_rate_jod': fmt(hourly, 8),
        'basic_proration_factor': fmt((buckets['basic'] / required) if required else ZERO),
        'payroll_line_amounts_jod_4dp': {key: fmt(value) for key, value in line_amounts.items()},
        'gross_before_deductions_jod': fmt(gross),
        'social_security': {
            'status': 'conditional on DD-7 assumption that shifts are monthly-salaried for SS',
            'registered_wage_basis_jod': fmt(ss_base, 2),
            'employee_7_5_percent_jod': fmt(ss_employee),
            'employer_14_25_percent_jod': fmt(ss_employer),
        },
        'advances_jod': '0.0000 (source columns BK/BL are zero)',
        'other_deductions_jod': '0.0000 (source column BM is zero)',
        'income_tax_jod': None,
        'income_tax_status': 'UNRESOLVED: DD-5 brackets/exemptions are absent from the customer corpus; post-tax net is not asserted.',
        'net_before_tax_after_employee_ss_jod': fmt(net_pre_tax, 2),
        'net_after_tax_jod': None,
    }


def source_comparison(employee: dict) -> dict:
    return {
        'hours': {key: fmt(D(value)) for key, value in employee['source_hours'].items()},
        'money_jod': {key: fmt(D(value)) for key, value in employee['source_money_jod'].items()},
        'raw_source_values': {
            'source_monthly_rate_jod': str(employee['source_rate_jod']),
            'source_gross_jod': str(employee['source_money_jod']['gross']),
            'source_ss_employee_jod': str(employee['source_money_jod']['ss_employee']),
            'source_net_jod': str(employee['source_money_jod']['net']),
        },
    }


def employee_expected(employee: dict, holiday_dates: set[str], authorized_dates: set[str], correction: dict | None = None) -> dict:
    cleaning, intervals = clean_and_pair(employee)
    apply_pd342_source_supported_rescues(employee, cleaning, intervals)
    result = classify(employee, intervals, holiday_dates, authorized_dates, correction)
    result['unmatched_punches'] = cleaning['unmatched']
    money = price(employee, result)
    public_result = {key: value for key, value in result.items() if not key.startswith('_')}
    return {
        'alias': employee['alias'],
        'pattern_code': employee['pattern_code'],
        'source_references': {
            'transaction': f"Transaction_July_2026.xlsx!20260804 rows {employee['transaction_section_rows'][0]}–{employee['transaction_section_rows'][1]}",
            'payroll': f"Phosphate_Salary_7_2026.xlsx!SALARY row {employee['salary_row']}",
            'daily_hours': f"Phosphate_Salary_7_2026.xlsx!الدوام row {employee['attendance_row']}",
            'roster': f"Phosphate_Salary_7_2026.xlsx!Roster row {employee['roster_row']}",
        },
        'punch_cleaning_pairing': cleaning,
        'pairings': [{key: fmt(value) if isinstance(value, Decimal) else value for key, value in interval.items()} for interval in intervals],
        'hours_and_classification': public_result,
        'payroll': money,
        'customer_source_totals': source_comparison(employee),
    }


def reconciliation_note(alias: str) -> str:
    return {
        'QA-E01': 'Source and oracle gross components agree. Net differs by JOD 0.005 because the oracle truncates the final pre-tax net to 2 dp while the source retains 3 dp.',
        'QA-E02': 'Source basic pay uses 191.50 daily-source attendance hours; the written-rule oracle uses 191.25 basic hours after exact pairing and per-day quarter-hour rounding. Both show zero OT premium; SS is equal.',
        'QA-E03': 'Source basic pay uses 167 shift hours; oracle basic is 167.25 h (+JOD 2.0701). Source adds JOD 42.0696 for 6 h at OT 1.25 without an A-17 authorization, so oracle unauthorized-OT premium is zero (−JOD 42.0696). Source labels 48 h Eid 1.5 and pays JOD 336.5565; those dates are roster-rest dates, not July holidays. Oracle classifies 48.50 h as rest work at 1.25 and pays JOD 501.9967 (+JOD 165.4402 vs source Eid line). Net gross change: +JOD 125.4407; SS is equal; displayed net change is +JOD 125.4368 after final truncation.',
        'QA-E04': 'PD-342 roster-aware rescue uses kept source row 1684 at 06:10 through discarded-noise OUT row 1682 at 18:07 (11.95 exact / 12.00 payable h), matching the source daily total of 12 h; the noise verdict remains recorded. Oracle basic is 167.25 h (JOD 1,188.8687), 0.75 h below the 168 required/source full basic (−JOD 5.3313). Source also pays JOD 78.2490 for 13 h OT 1.25 without A-17 authorization; oracle leaves 14.75 h visible but pays no unauthorized premium (−JOD 78.2490). Together oracle − source is −JOD 83.5803 gross / −JOD 83.5840 displayed pre-tax net; employee SS is equal. The derived Jul 10 PH adds JOD 137.7923; corrected combined oracle and frozen P-4 gross both equal JOD 1,326.2509, while pre-tax net differs by JOD 0.0059 because oracle truncates to 2 dp.',
    }[alias]


def main() -> None:
    source = json.loads(INPUT.read_text(encoding='utf-8'))
    employees = source['employees']
    baseline = [employee_expected(employee, set(), set()) for employee in employees]
    for result in baseline:
        source_money = result['customer_source_totals']['money_jod']
        pay = result['payroll']
        oracle_lines = pay['payroll_line_amounts_jod_4dp']
        result['source_oracle_reconciliation'] = {
            'source_lines_jod': {
                'basic_pay': source_money['basic_pay'],
                'overtime_1_25_pay': source_money['overtime_1_25_pay'],
                'public_holiday_leave_pay': source_money['public_holiday_leave_pay'],
                'eid_1_5_pay': source_money['eid_1_5_pay'],
                'allowances': source_money['allowance_total'],
                'advances': fmt(D(source_money['current_advances']) + D(source_money['old_advances'])),
                'other_deductions': source_money['deductions'],
                'gross': source_money['gross'],
                'employee_ss': source_money['ss_employee'],
                'net_before_tax': source_money['net'],
            },
            'written_rule_oracle_lines_jod': {
                'basic_pay': pay['payroll_line_amounts_jod_4dp']['basic_pay'],
                'authorised_overtime_pay': oracle_lines['authorised_overtime_pay'],
                'unauthorised_overtime_premium_pay': oracle_lines['unauthorised_overtime_premium_pay'],
                'rest_day_pay': oracle_lines['rest_day_pay'],
                'holiday_work_premium': oracle_lines['holiday_work_premium'],
                'allowances': oracle_lines['allowances'],
                'advances': oracle_lines['advances'],
                'other_deductions': oracle_lines['other_deductions'],
                'gross': pay['gross_before_deductions_jod'],
                'employee_ss': pay['social_security']['employee_7_5_percent_jod'],
                'net_before_tax': pay['net_before_tax_after_employee_ss_jod'],
            },
            'oracle_minus_source_gross_jod': fmt(D(pay['gross_before_deductions_jod']) - D(source_money['gross'])),
            'oracle_minus_source_displayed_net_jod': fmt(D(pay['net_before_tax_after_employee_ss_jod']) - D(source_money['net'])),
            'explanation': reconciliation_note(result['alias']),
            'observed_ui': 'PENDING — AC-1 stops before payroll; no UI payroll result is claimed in Lane B.',
        }

    # Derived cases change one fact while keeping every source punch and date intact.
    ph_date = '2026-07-10'
    ph_variant = [employee_expected(employee, {ph_date}, set()) for employee in employees]
    auth_alias, auth_date = 'QA-E03', '2026-07-25'
    authorization_variant = [employee_expected(employee, set(), {auth_date} if employee['alias'] == auth_alias else set()) for employee in employees]

    # Source/daily comparison identifies a single 0.25 h delta for a controlled correction.
    e02 = next(employee for employee in employees if employee['alias'] == 'QA-E02')
    e02_baseline = next(result for result in baseline if result['alias'] == 'QA-E02')
    e02_day = next((row for row in e02_baseline['hours_and_classification']['days'] if row['date'] == '2026-07-04'), None)
    source_day_hours = D(e02['source_daily_hours_by_date'].get('2026-07-04', 0))
    observed_day_hours = D(e02_day['payable_hours_after_daily_rounding']) if e02_day else ZERO
    delta_hours = source_day_hours - observed_day_hours
    correction_variant = None
    correction = None
    if delta_hours != ZERO and abs(delta_hours) <= Decimal('0.25'):
        correction = {'date': '2026-07-04', 'from_seconds': int(observed_day_hours * HOUR), 'to_seconds': int(source_day_hours * HOUR), 'reason': 'DERIVED, one-day correction to the customer daily-hours figure; no signed correction document is supplied.'}
        correction_variant = employee_expected(e02, set(), set(), correction)
        correction_variant['derived_correction'] = {
            'date': correction['date'],
            'from_hours': fmt(observed_day_hours),
            'to_hours': fmt(source_day_hours),
            'change_hours': fmt(delta_hours),
            'source_pointer': 'Phosphate_Salary_7_2026.xlsx!الدوام row 25, day 4; source daily figure only, not a signed correction record.',
            'status': 'DERIVED — source-vs-punch reconciliation exercise; excluded from real-data baseline.',
        }

    combined_as_run = [
        employee_expected(
            employee,
            {ph_date},
            {auth_date} if employee['alias'] == auth_alias else set(),
            correction if employee['alias'] == 'QA-E02' else None,
        )
        for employee in employees
    ]
    for result in combined_as_run:
        result['hours_and_classification']['derived_manual_correction_hours'] = '0.0000'
        if result['alias'] == 'QA-E02' and correction:
            cls = result['hours_and_classification']
            raw_device_hours = D(cls['expected_worked_hours_exact_before_rounding'])
            correction_hours = D(correction['to_seconds'] - correction['from_seconds']) / HOUR
            cls['raw_source_device_hours_before_correction'] = fmt(raw_device_hours)
            cls['derived_manual_correction_hours'] = fmt(correction_hours)
            cls['expected_worked_hours_exact_before_rounding'] = fmt(raw_device_hours + correction_hours)

    out = {
        'oracle_independence': 'Python standard library only; reads pseudonymized customer source facts and the written rules listed below; imports no api/ or packages/ code.',
        'period': '2026-07',
        'timezone': 'Asia/Amman',
        'primary_baseline': 'Real source facts, July calendar has no public holiday, no source-authorized overtime documents, no attendance correction, no allowance or advances.',
        'rules': RULE_SOURCES,
        'global_ambiguities': [
            'E2E-006 is settled by the owner ruling of 26 Sep 2026: E-3 شفتات contract rate is the monthly salary. This oracle uses the source monthly amounts directly and derives the basic hourly rate as monthly salary ÷ required hours.',
            'DD-7 treats شفتات as monthly-salaried for social-security coverage by inference; figures below are conditional on that shipped default. The July source deductions themselves equal 7.5% of the source base.',
            'DD-5 income-tax brackets/exemptions are not in the corpus. Net after tax is intentionally null; net_before_tax_after_employee_ss is the headline net.',
            'The customer workbook labels QA-E03 48.00 hours as Eid 1.5, but July has no public-holiday dates and its matched roster shows zero scheduled hours on those work dates. The written BR-1/PD-428 classification treats this work as rest-day work at 1.25; source monetary totals are retained for three-way comparison and not forced to agree.',
            'Contract start/enrolment dates and A-17 approval documents are absent from supplied files. The UI plan uses visibly synthetic 2026-01-01 start/enrolment dates only to make July SS coverage deterministic; overtime is unauthorized in the real-source baseline.',
            'Source overtime is priced against 248 hours in the source workbook; BR-3 makes the shifts premium denominator equal to the basic denominator (required hours). The customer and oracle premium amounts therefore intentionally differ.',
        ],
        'baseline_expected': baseline,
        'combined_as_run_expected': {
            'status': 'The three explicitly derived cases are applied together for the C0/C1 UI comparison; source device punches and source roster are unchanged.',
            'applied_cases': [
                'DERIVED synthetic QA-only holiday on 2026-07-10',
                'DERIVED A-17 document authorization for QA-E03 on 2026-07-25',
                'DERIVED QA-E02 T-1 correction on 2026-07-04 (+0.25 h)',
            ],
            'employees': combined_as_run,
        },
        'derived_variants': {
            'synthetic_public_holiday_2026_07_10': {
                'status': 'DERIVED — one calendar fact changes; all source punches and roster dates remain unchanged.',
                'change': 'Add and confirm isolated QA calendar holiday on 2026-07-10; it is not a real July 2026 holiday.',
                'real_shift_witness': 'QA-E01 has real BioTime overnight intervals crossing into and out of 2026-07-10; PD-621 counts each physical holiday segment once.',
                'expected': ph_variant,
            },
            'synthetic_overtime_authorization_QA_E03_2026_07_25': {
                'status': 'DERIVED — one authorization document/reason is added over real overtime; punch facts do not change.',
                'change': 'Document-bearing A-17 grant for QA-E03 on 2026-07-25; source has no authorization document.',
                'expected': authorization_variant,
            },
            'source_difference_correction_QA_E02_2026_07_04': {
                'status': 'DERIVED — one payable-hours value changes; raw punch events remain in evidence.',
                'change': 'Adjust the July 4 payable total to the customer daily-work value if the 0.25 h source delta is reproduced.',
                'expected': correction_variant,
            },
        },
    }
    OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    lines = [
        '# Independent oracle — Phosphate July 2026',
        '',
        '**Primary baseline:** real source facts only; no July public holiday, no source OT authorization, no manual correction, no allowance/advance. The JSON also holds three explicitly derived variants. Computed from pseudonymized workbooks and written rules; no product implementation is imported.',
        '',
        '| Alias | Pattern | Roster / required h | Device events | Kept → pairs | Unmatched | Worked exact / payable h | Basic h | Auth / unauth OT h | Rest h | PH h | Basic pay JOD | OT premium JOD | Rest pay JOD | SS emp. JOD | Net before tax JOD | Source gross / net JOD |',
        '|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ]
    for result in baseline:
        cls = result['hours_and_classification']
        pay = result['payroll']
        source_money = result['customer_source_totals']['money_jod']
        source_hours = result['customer_source_totals']['hours']
        cleaning = result['punch_cleaning_pairing']
        worked = f"{cls['expected_worked_hours_exact_before_rounding']} / {cls['expected_worked_hours_payable_after_rounding']}"
        ot = f"{cls['classification_buckets_hours']['authorised_overtime']} / {cls['classification_buckets_hours']['unauthorised_overtime']}"
        src = f"{source_money['gross']} / {source_money['net']}"
        lines.append(
            f"| {result['alias']} | {result['pattern_code']} | {cls['rostered_hours_ph_inclusive']} / {cls['required_hours_ph_exclusive']} | {cleaning['raw_event_count']} | {cleaning['kept_event_count']} → {cleaning['pair_count']} | {len(cleaning['unmatched'])} | {worked} | {cls['classification_buckets_hours']['basic']} | {ot} | {cls['classification_buckets_hours']['rest_day']} | {cls['classification_buckets_hours']['holiday']} | {pay['payroll_line_amounts_jod_4dp']['basic_pay']} | {pay['payroll_line_amounts_jod_4dp']['authorised_overtime_pay']} | {pay['payroll_line_amounts_jod_4dp']['rest_day_pay']} | {pay['social_security']['employee_7_5_percent_jod']} | {pay['net_before_tax_after_employee_ss_jod']} | {src} |"
        )
    lines += [
        '',
        '## Per-employee oracle and source totals',
        '',
        'Hours use the written BR-1/PD-562/PD-428 precedence and date-specific roster. Money is JOD. Source totals are transcribed from the customer workbook and appear beside, but do not override, the independent oracle.',
        '',
        '| Alias | Punch cleanup / pairing | Absence dates | Source attendance / shift / required h | Oracle basic / authorised OT / unauthorised OT / rest / PH h |',
        '|---|---|---|---:|---:|',
    ]
    for result in baseline:
        cls = result['hours_and_classification']
        buckets = cls['classification_buckets_hours']
        cleaning = result['punch_cleaning_pairing']
        cleanup = f"{cleaning['raw_event_count']} raw; {cleaning['kept_event_count']} kept; {cleaning['pair_count']} pairs; {len(cleaning['unmatched'])} unmatched"
        if cleaning.get('pd342_roster_aware_rescues'):
            rescue = cleaning['pd342_roster_aware_rescues'][0]
            cleanup += f" (includes PD-342 roster rescue source rows {rescue['kept_in_source_row']}→{rescue['noise_out_source_row']})"
        if cleaning['collapsed_duplicate_source_rows']:
            cleanup += f"; collapsed source rows {', '.join(str(x) for x in cleaning['collapsed_duplicate_source_rows'])}"
        if cleaning['discarded_noise_source_rows']:
            cleanup += f"; discarded short noise rows {', '.join(str(x) for x in cleaning['discarded_noise_source_rows'])}"
        if cleaning['unmatched']:
            cleanup += '; ' + ', '.join(f"{x['kind']} {x['date']} (source row {x['source_row']})" for x in cleaning['unmatched'])
        absence = ', '.join(cls['absence_days']) if cls['absence_days'] else 'none'
        src_hours = result['customer_source_totals']['hours']
        source_triplet = f"{src_hours['attendance_hours']} / {src_hours['shift_hours']} / {src_hours['required_hours']}"
        expected_buckets = ' / '.join(buckets[k] for k in ('basic', 'authorised_overtime', 'unauthorised_overtime', 'rest_day', 'holiday'))
        lines.append(f"| {result['alias']} | {cleanup} | {absence} | {source_triplet} | {expected_buckets} |")
    lines += [
        '',
        '| Alias | Basic proration factor | Source OT 1.25 / Eid 1.5 h | Oracle basic / authorised OT / unauthorized OT premium / rest / PH pay | Oracle allowances / advances / other deductions | Oracle gross | SS employee / employer | Oracle net before tax | Source gross / SS employee / net | Source allowances / advances / other deductions |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ]
    for result in baseline:
        source_hours = result['customer_source_totals']['hours']
        source_money = result['customer_source_totals']['money_jod']
        pay = result['payroll']
        lines.append(
            f"| {result['alias']} | {pay['basic_proration_factor']} | {source_hours['overtime_1_25_hours']} / {source_hours['eid_1_5_hours']} | "
            f"{pay['payroll_line_amounts_jod_4dp']['basic_pay']} / {pay['payroll_line_amounts_jod_4dp']['authorised_overtime_pay']} / "
            f"{pay['payroll_line_amounts_jod_4dp']['unauthorised_overtime_premium_pay']} / {pay['payroll_line_amounts_jod_4dp']['rest_day_pay']} / "
            f"{pay['payroll_line_amounts_jod_4dp']['holiday_work_premium']} | "
            f"{pay['payroll_line_amounts_jod_4dp']['allowances']} / {pay['payroll_line_amounts_jod_4dp']['advances']} / {pay['payroll_line_amounts_jod_4dp']['other_deductions']} | "
            f"{pay['gross_before_deductions_jod']} | {pay['social_security']['employee_7_5_percent_jod']} / {pay['social_security']['employer_14_25_percent_jod']} | "
            f"{pay['net_before_tax_after_employee_ss_jod']} | {source_money['gross']} / {source_money['ss_employee']} / {source_money['net']} | "
            f"{source_money['allowance_total']} / {D(source_money['current_advances']) + D(source_money['old_advances']):.4f} / {source_money['deductions']} |"
        )
    lines += [
        '',
        '## Three-way source / oracle / later UI comparison',
        '',
        'Each row shows customer source lines, the independent written-rule oracle, and the observed UI slot reserved for the later payroll stage. Difference is oracle − source. Lane B stops at AC-1, so observed UI payroll is pending and no payroll PASS is implied. Differences are evidence for comparison, not forced into agreement.',
        '',
        '| Alias | Customer source lines (JOD) | Independent written-rule oracle lines (JOD) | Oracle − source gross / net (JOD) | Line-by-line explanation | Observed UI |',
        '|---|---|---|---:|---|---|',
    ]
    for result in baseline:
        source_money = result['customer_source_totals']['money_jod']
        pay = result['payroll']
        src_lines = (
            f"Basic {source_money['basic_pay']}; OT 1.25 {source_money['overtime_1_25_pay']}; Eid 1.5 {source_money['eid_1_5_pay']}; "
            f"allowances {source_money['allowance_total']}; advances {D(source_money['current_advances']) + D(source_money['old_advances']):.4f}; "
            f"other deductions {source_money['deductions']}; employee SS {source_money['ss_employee']}; "
            f"gross {source_money['gross']}; net {source_money['net']}"
        )
        oracle_lines = (
            f"Basic {pay['payroll_line_amounts_jod_4dp']['basic_pay']}; authorised OT {pay['payroll_line_amounts_jod_4dp']['authorised_overtime_pay']}; "
            f"unauthorised OT premium {pay['payroll_line_amounts_jod_4dp']['unauthorised_overtime_premium_pay']}; rest {pay['payroll_line_amounts_jod_4dp']['rest_day_pay']}; "
            f"PH {pay['payroll_line_amounts_jod_4dp']['holiday_work_premium']}; allowances {pay['payroll_line_amounts_jod_4dp']['allowances']}; "
            f"advances {pay['payroll_line_amounts_jod_4dp']['advances']}; other deductions {pay['payroll_line_amounts_jod_4dp']['other_deductions']}; "
            f"employee SS {pay['social_security']['employee_7_5_percent_jod']}; gross {pay['gross_before_deductions_jod']}; "
            f"net {pay['net_before_tax_after_employee_ss_jod']}"
        )
        bridge = result['source_oracle_reconciliation']
        delta = f"{bridge['oracle_minus_source_gross_jod']} / {bridge['oracle_minus_source_displayed_net_jod']}"
        lines.append(
            f"| {result['alias']} | {src_lines} | {oracle_lines} | {delta} | {bridge['explanation']} | {bridge['observed_ui']} |"
        )
    lines += [
        '',
        '## Rules and limits',
        '',
        '- Exact device seconds are preserved; the default rounding policy is symmetric nearest quarter per day. A record is classified against the exact date-specific roster slice. July has no public holiday in the selected source calendar.',
        '- Uncovered overtime remains classified but receives no 1.25 premium and blocks close. The derived A-17 variant authorizes only QA-E03 on July 25; other OT remains unauthorized.',
        '- Rest-day hours for Shifts are priced at 1.25 (PD-428); authorized OT at 1.25; PH work at 1.5. Premium denominator equals the Shifts basic denominator (BR-3). Shifts receive no monthly rest entitlement or unworked-PH allowance.',
        '- SS uses 7.5% employee / 14.25% employer, cap JOD 3,733, conditional on DD-7 treating Shifts as monthly salaried. Advances, source allowances, and other source deductions are zero for this cohort.',
        '- Net after tax is not computed because DD-5 is unresolved. The reported net is gross less employee SS and sourced advances/other deductions before income tax, truncated to 2 dp.',
        "- Source totals are shown alongside the oracle, not used to override it. Source-vs-oracle differences are expected in E03's 48-hour “Eid 1.5” label, source premium denominator 248, and exact-punch vs payroll daily-hour measurements.",
        '',
        '## Derived variants',
        '',
        '| Variant | One changed input | Why it is derived |',
        '|---|---|---|',
        '| Synthetic PH — 2026-07-10 | Mark one real-work date as a QA-only public holiday; punches stay unchanged. | No selected source employee has a real July PH; QA-E01 provides real overnight intervals crossing into and out of the date boundary. |',
        '| OT authorization — QA-E03, 2026-07-25 | Add an A-17 document/reason over real overtime. | The customer files contain overtime but no authorization document. |',
        '| Correction — QA-E02, 2026-07-04 | Set payable hours to the source daily-work value when the measured delta is exactly 0.25 h. | The workbook supplies a daily total, not a signed correction record. |',
        '',
        '| Alias | PH variant hours / pay at 1.5 JOD | A-17 variant authorised OT h / pay JOD |',
        '|---|---:|---:|',
    ]
    for ph_result, auth_result in zip(ph_variant, authorization_variant):
        ph_cls = ph_result['hours_and_classification']
        ph_pay = ph_result['payroll']['payroll_line_amounts_jod_4dp']
        auth_cls = auth_result['hours_and_classification']
        auth_pay = auth_result['payroll']['payroll_line_amounts_jod_4dp']
        lines.append(
            f"| {ph_result['alias']} | {ph_cls['classification_buckets_hours']['holiday']} / {ph_pay['holiday_work_premium']} | "
            f"{auth_cls['classification_buckets_hours']['authorised_overtime']} / {auth_pay['authorised_overtime_pay']} |"
        )
    if correction_variant:
        correction_cls = correction_variant['hours_and_classification']
        correction_pay = correction_variant['payroll']
        lines += [
            '',
            f"Correction variant for QA-E02 on 2026-07-04: {correction_variant['derived_correction']['from_hours']} → {correction_variant['derived_correction']['to_hours']} h (+{correction_variant['derived_correction']['change_hours']} h); month payable total {correction_cls['expected_worked_hours_payable_after_rounding']} h; basic {correction_cls['classification_buckets_hours']['basic']} h; net before tax {correction_pay['net_before_tax_after_employee_ss_jod']} JOD.",
        ]
    lines += [
        '',
        'Full per-day buckets, every source row pointer, pairing, cleaning action, money line, source-total fields, and each derived variant are in this folder’s `oracle-expected.json`.',
        '',
        '## Combined expected payroll for the observed derived case set',
        '',
        'The table below applies the synthetic Jul 10 PH, QA-E03 Jul 25 A-17 authorization, and QA-E02 Jul 4 +0.25 h T-1 correction together. This is the expected C1 comparison basis; the primary baseline and each one-variable variant remain separate above/in JSON.',
        '',
        '| Alias | Roster / required h | Worked exact / payable h | Basic / auth OT / unauth OT / rest / PH h | Basic pay / auth OT / rest / PH JOD | Gross / SS employee / net before tax JOD |',
        '|---|---:|---:|---:|---:|---:|',
    ]
    for result in combined_as_run:
        cls = result['hours_and_classification']
        buckets = cls['classification_buckets_hours']
        pay = result['payroll']
        money = pay['payroll_line_amounts_jod_4dp']
        lines.append(
            f"| {result['alias']} | {cls['rostered_hours_ph_inclusive']} / {cls['required_hours_ph_exclusive']} | "
            f"{cls['expected_worked_hours_exact_before_rounding']} / {cls['expected_worked_hours_payable_after_rounding']} | "
            f"{buckets['basic']} / {buckets['authorised_overtime']} / {buckets['unauthorised_overtime']} / {buckets['rest_day']} / {buckets['holiday']} | "
            f"{money['basic_pay']} / {money['authorised_overtime_pay']} / {money['rest_day_pay']} / {money['holiday_work_premium']} | "
            f"{pay['gross_before_deductions_jod']} / {pay['social_security']['employee_7_5_percent_jod']} / {pay['net_before_tax_after_employee_ss_jod']} |"
        )
    lines += [
        '',
        '## Settled and unresolved business inputs',
        '',
        'E2E-006 is settled by the owner ruling of 26 Sep 2026: the E-3 شفتات contract rate is the monthly salary. E-3 setup and the oracle both use each source monthly salary; basic hourly rate is monthly salary ÷ المطلوب. DD-5 (tax brackets/exemptions) and DD-7 (Shifts SS treatment) remain unresolved; net stays before tax and SS remains explicitly conditional on the monthly-salaried inference.',
    ]
    OUT_MD.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f"Wrote independent oracle for {len(employees)} aliases: {OUT_JSON.name} and {OUT_MD.name}.")


if __name__ == '__main__':
    main()
