#!/usr/bin/env python3
"""Independent July 2026 QA oracle.

Reads only the pseudonymized QA dataset, the original source workbooks through the
private crosswalk, and the written business rules. It has no imports from api/ or
packages/. Re-run with the corpus venv to regenerate expected-values.json/.md.
"""

from __future__ import annotations

import datetime as dt
import argparse
import json
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path
from zoneinfo import ZoneInfo

import openpyxl

RUN = Path(__file__).resolve().parents[1]
PRIVATE = Path('/Users/montaser/projects/corex-customers/tajwal-qa-work/private')
SOURCE = Path('/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them')
DATASET = json.loads((RUN / 'data/qa-dataset.json').read_text(encoding='utf-8'))
ALIAS_MAP = json.loads((PRIVATE / 'alias-map.json').read_text(encoding='utf-8'))['aliases']
TZ = ZoneInfo('Asia/Amman')
Q = Decimal('0.0001')

RULES = {
    'roster_required': 'docs/requirements.md §4.4 BR-4; docs/phases/phase-2-rostering/spec.md required-hours projection',
    'roster_hours': 'docs/PRD.md §3.2.3 / PRD-INV-22; docs/phases/phase-5-payroll/spec.md §2.5 BR-6a',
    'rounding': 'docs/requirements.md FR-ATT-14; qa/modules/M4-attendance/RULES.md §F, M4-R-F2',
    'cleaning': 'qa/modules/M4-attendance/RULES.md §C, M4-R-C1/C2/C3; docs/phases/phase-3-attendance/spec.md §§2.5–2.6; DECISIONS PD-342',
    'entry_day': 'docs/requirements.md §4.4 BR-5; qa/modules/M4-attendance/RULES.md §D, M4-R-D2',
    'classification': 'docs/requirements.md §4.4 BR-1; qa/modules/M5-classification/RULES.md §A, M5-R-A1–A3',
    'midnight_ph': 'docs/requirements.md §4.4 BR-5a; docs/PRD.md §5.4.3; qa/modules/M5-classification/RULES.md §C',
    'absence': 'docs/phases/DECISIONS.md PD-545; docs/phases/phase-5-payroll/spec.md §2.2',
    'pay_model': 'docs/requirements.md §4.6; docs/PRD.md §4.3; docs/phases/phase-5-payroll/spec.md §2.3',
    'premiums': 'docs/requirements.md §4.4 BR-2/BR-3; docs/phases/phase-5-payroll/spec.md §2.3',
    'rest_entitlement': 'docs/requirements.md BR-6/BR-6a; docs/phases/phase-5-payroll/spec.md §2.5',
    'holiday_allowance': 'docs/requirements.md BR-8; docs/phases/phase-5-payroll/spec.md §2.6',
    'allowances': 'docs/requirements.md BR-11; docs/phases/phase-5-payroll/spec.md §2.8',
    'ss': 'docs/requirements.md BR-9a–BR-9d; docs/phases/phase-5-payroll/spec.md §2.9; docs/phases/DECISIONS.md DD-7',
    'deductions': 'docs/requirements.md BR-12/BR-13; docs/phases/phase-5-payroll/spec.md §2.10/§2.12',
    'income_tax': 'docs/requirements.md FR-PAY-4; docs/PRD.md §11.2 DD-5; docs/phases/DECISIONS.md DD-5 (brackets/exemptions absent from corpus)',
    'truncation': 'docs/requirements.md BR-13; docs/phases/DECISIONS.md PD-20; docs/PRD.md PRD-INV-6',
}

def D(value: object) -> Decimal:
    return Decimal(str(value if value is not None else 0))

def trunc(value: Decimal, quantum: Decimal = Q) -> Decimal:
    return value.quantize(quantum, rounding=ROUND_DOWN)

def show(value: Decimal | int | float | None, places: int = 4) -> str | None:
    if value is None:
        return None
    return f'{D(value):.{places}f}'

def date_value(value: object) -> dt.date:
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    return dt.date.fromisoformat(str(value).strip())

def time_value(value: object) -> dt.time:
    if isinstance(value, dt.datetime):
        return value.time().replace(tzinfo=None)
    if isinstance(value, dt.time):
        return value.replace(tzinfo=None)
    text = str(value).strip()
    for fmt in ('%H:%M:%S', '%H:%M'):
        try:
            return dt.datetime.strptime(text, fmt).time()
        except ValueError:
            pass
    raise ValueError('unrecognized time cell')

def monthly_roster(row_no: int, sheet) -> dict[str, Decimal]:
    values: dict[str, Decimal] = {}
    for col in range(3, sheet.max_column + 1):
        header = sheet.cell(2, col).value
        if isinstance(header, (dt.date, dt.datetime)) and header.year == 2026 and header.month == 7:
            values[header.date().isoformat() if isinstance(header, dt.datetime) else header.isoformat()] = D(sheet.cell(row_no, col).value)
    return values

def attendance_sheet_hours(row_no: int, sheet) -> dict[str, Decimal]:
    return {f'2026-07-{day:02d}': D(sheet.cell(row_no, day + 3).value) for day in range(1, 32)}

def source_punch_date(alias: str, row_no: int, sheet) -> str:
    return date_value(sheet.cell(row_no, 1).value).isoformat()

def punch_records(alias: str, sheet) -> tuple[list[dict], list[dict], dict[str, dict], dict]:
    source_ref = ALIAS_MAP[alias]['source_refs']['transaction']
    events: list[dict] = []
    for row_no in range(source_ref['section_start_row'], source_ref['section_end_row'] + 1):
        first = sheet.cell(row_no, 1).value
        state = sheet.cell(row_no, 3).value
        if first in (None, '') or first == 'Date' or (isinstance(first, str) and first.startswith('Employee:')):
            continue
        day = date_value(first)
        time = time_value(sheet.cell(row_no, 2).value)
        stamp = dt.datetime.combine(day, time, tzinfo=TZ)
        state_text = str(state).strip().casefold()
        if state_text == 'check in':
            kind = 'in'
        elif state_text == 'check out':
            kind = 'out'
        else:
            raise ValueError(f'Unexpected punch state at selected source row {row_no}')
        events.append({'stamp': stamp, 'kind': kind, 'source_row': row_no})

    # The workbook sections are reverse-chronological. Time-sort before applying the
    # seeded M4 same-state and noise cleaning windows, then pair kept events only.
    events.sort(key=lambda event: (event['stamp'], event['source_row']))
    collapsed_candidates: set[int] = set()
    noise_punches: set[int] = set()
    noise_pairs: list[list[int]] = []
    for index in range(1, len(events)):
        previous, current = events[index - 1], events[index]
        gap = current['stamp'] - previous['stamp']
        if previous['kind'] == current['kind'] and gap <= dt.timedelta(minutes=3):
            collapsed_candidates.add(index)
        if previous['kind'] == 'in' and current['kind'] == 'out' and gap <= dt.timedelta(minutes=5):
            noise_punches.update((index - 1, index))
            noise_pairs.append([previous['source_row'], current['source_row']])

    # M4-C2/C3 actions are disjoint. If a later punch qualifies as both a duplicate
    # and one side of a noise pair, the spec charges it to discarded_noise.
    collapsed = collapsed_candidates - noise_punches
    cleaned_events = [event for index, event in enumerate(events) if index not in collapsed | noise_punches]
    cleaning = {
        'raw_event_count': len(events),
        'collapsed_duplicate_source_rows': [events[i]['source_row'] for i in sorted(collapsed)],
        'discarded_noise_source_rows': [events[i]['source_row'] for i in sorted(noise_punches)],
        'noise_pair_source_rows': noise_pairs,
        'overlap_charged_to_discarded_source_rows': [events[i]['source_row'] for i in sorted(collapsed_candidates & noise_punches)],
        'kept_event_count': len(cleaned_events),
        'baseline': 'M4-R-D1 kept-only machine after M4-R-C2/C3 cleaning.',
        'roster_assistance': 'Not applied: source roster supplies daily hours but no clock window; synthetic UI windows are not source evidence.',
        'roster_assistance_status': 'UNVERIFIED for discarded noise pairs under M4-R-D6 / PD-342; a source-supported unambiguous roster window could reconsider an adjacent discarded pair.',
        'rule_sources': [RULES['cleaning']],
    }
    intervals: list[dict] = []
    unmatched: list[dict] = []
    pending: list[dict] = []
    pairing_window = dt.timedelta(hours=20)
    for event in cleaned_events:
        if event['kind'] == 'in':
            pending.append(event)
        elif not pending:
            unmatched.append({'kind': 'orphan_out', 'source_row': event['source_row'], 'date': event['stamp'].date().isoformat()})
        else:
            candidates = [x for x in pending if dt.timedelta(0) <= event['stamp'] - x['stamp'] <= pairing_window]
            pending_in = candidates[0] if candidates else pending[0]
            pending.remove(pending_in)
            start, end = pending_in['stamp'], event['stamp']
            hours = D((end - start).total_seconds()) / D(3600)
            intervals.append({
                'entry_date': start.date().isoformat(),
                'start': start.isoformat(),
                'end': end.isoformat(),
                'hours': hours,
                'crosses_midnight': start.date() != end.date(),
                'source_rows': [pending_in['source_row'], event['source_row']],
            })
            if hours == 0:
                unmatched.append({'kind': 'noise_pair', 'source_row': event['source_row'], 'date': event['stamp'].date().isoformat()})
    for pending_in in pending:
        unmatched.append({'kind': 'unpaired_in', 'source_row': pending_in['source_row'], 'date': pending_in['stamp'].date().isoformat()})

    days: dict[str, dict] = {}
    for interval in intervals:
        day = interval['entry_date']
        row = days.setdefault(day, {'exact_seconds': Decimal(0), 'interval_count': 0, 'midnight_crossings': 0, 'source_rows': []})
        row['exact_seconds'] += interval['hours'] * D(3600)
        row['interval_count'] += 1
        row['midnight_crossings'] += int(interval['crosses_midnight'])
        row['source_rows'].extend(interval['source_rows'])
    return intervals, unmatched, days, cleaning

def round_quarter_hours(seconds: Decimal) -> Decimal:
    # Nearest 900 seconds; positive tie at exactly 450 seconds goes upward.
    units = (seconds / D(900)).quantize(D('1'), rounding=ROUND_HALF_UP)
    return units * D('0.25')

def bucket_hours(date: str, actual: Decimal, roster: Decimal, holiday_dates: set[str]) -> dict[str, Decimal]:
    if date in holiday_dates:
        return {'basic': D(0), 'overtime': D(0), 'rest_day': D(0), 'holiday': actual}
    if roster == 0:
        return {'basic': D(0), 'overtime': D(0), 'rest_day': actual, 'holiday': D(0)}
    return {'basic': min(actual, roster), 'overtime': max(actual - roster, D(0)), 'rest_day': D(0), 'holiday': D(0)}

def calculate_shift_pay(buckets: dict[str, Decimal], rate: Decimal, required: Decimal,
                        ss_basis: Decimal | None = None,
                        rest_day_multiplier: Decimal = D('1.25'),
                        holiday_multiplier: Decimal = D('1.50'),
                        overtime_multiplier: Decimal = D('1.25')) -> dict:
    """Price already classified hours using the written shifts rules."""
    hourly = rate / required if required else D(0)
    lines_exact = {
        'basic': buckets['basic'] * hourly,
        'rest_entitlement': D(0),
        'holiday_allowance': D(0),
        'overtime_premium_authorised': buckets.get('authorised_overtime', D(0)) * hourly * overtime_multiplier,
        'overtime_premium_unauthorised_informational': D(0),
        'rest_day_premium': buckets['rest_day'] * hourly * rest_day_multiplier,
        'holiday_work_premium': buckets['holiday'] * hourly * holiday_multiplier,
        'allowances': D(0),
    }
    lines = {k: {'exact_amount_jod': str(v), 'amount_jod': show(trunc(v))} for k, v in lines_exact.items()}
    gross = sum((D(v['amount_jod']) for v in lines.values()), D(0))
    basis = ss_basis if ss_basis is not None else rate
    ss = trunc(basis * D('0.075'))
    net = trunc(gross - ss, Decimal('0.01'))
    return {
        'required_hours_denominator': show(required),
        'hourly_basic_rate': str(hourly),
        'lines': lines,
        'gross_jod': show(gross),
        'ss_employee_share_jod': show(ss),
        'net_jod': show(net, 2),
        'net_scope': 'Gross less SS and entered deductions, before the unverified income-tax line (DD-5).',
    }

def variant_row(result: dict, totals: dict[str, Decimal], actual: Decimal,
                precondition: str, status: str = 'CONDITIONAL') -> dict:
    return {
        'status': status,
        'precondition': precondition,
        'actual_hours': show(actual),
        'basic_hours': show(totals.get('basic', D(0))),
        'overtime_hours': show(totals.get('overtime', D(0))),
        'rest_day_hours_payable': show(totals.get('rest_day', D(0))),
        'holiday_hours': show(totals.get('holiday', D(0))),
        'required_hours': result['required_hours_denominator'],
        'gross_jod': result['gross_jod'],
        'ss_employee_share_jod': result['ss_employee_share_jod'],
        'net_jod': result['net_jod'],
        'line_amounts_jod_4dp': {key: value['amount_jod'] for key, value in result['lines'].items()},
    }

def pay_given_observed_hours(observed: dict, roster: dict[str, Decimal],
                             holiday_dates: set[str], rate: Decimal,
                             required: Decimal, ss_basis: Decimal | None = None,
                             rest_day_multiplier: Decimal = D('1.25'),
                             holiday_multiplier: Decimal = D('1.50'),
                             overtime_multiplier: Decimal = D('1.25')) -> dict:
    """Second pass for later lanes: price a provided hour observation independently.

    Input shapes are either {"per_day": {"YYYY-MM-DD": hours, ...}} or
    {"per_month": {"basic_hours": ..., "overtime_hours": ..., "rest_day_hours": ...,
                    "holiday_hours": ..., "authorised_overtime_hours": ...}}.
    A monthly total without its BR-1 buckets is returned UNVERIFIED where it cannot
    distinguish rest-day hours from workday overtime.
    """
    if 'per_day' in observed:
        daily = {date: D(hours) for date, hours in observed['per_day'].items()}
        totals = {'basic': D(0), 'overtime': D(0), 'rest_day': D(0), 'holiday': D(0), 'authorised_overtime': D(0)}
        day_rows = []
        for day_no in range(1, 32):
            date = f'2026-07-{day_no:02d}'
            input_hours = daily.get(date, D(0))
            rounded = (input_hours * D(3600) / D(900)).quantize(D('1'), rounding=ROUND_HALF_UP) * D('0.25')
            buckets = bucket_hours(date, rounded, roster.get(date, D(0)), holiday_dates)
            for name in ('basic', 'overtime', 'rest_day', 'holiday'):
                totals[name] += buckets[name]
            day_rows.append({'date': date, 'input_hours': show(input_hours), 'rounded_hours': show(rounded), **{f'{k}_hours': show(v) for k, v in buckets.items()}})
        totals['authorised_overtime'] = D(0)
        result = calculate_shift_pay(totals, rate, required, ss_basis, rest_day_multiplier, holiday_multiplier, overtime_multiplier)
        return {'input_shape': 'per_day', 'status': 'computed', 'daily_buckets': day_rows,
                'attendance_totals': {f'{k}_hours': show(v) for k,v in totals.items()}, **result}
    if 'per_month' in observed:
        numeric_keys = {'actual_hours', 'basic_hours', 'overtime_hours', 'rest_day_hours',
                        'holiday_hours', 'authorised_overtime_hours'}
        monthly = {key: D(value) for key, value in observed['per_month'].items() if key in numeric_keys}
        needed = {'basic_hours', 'overtime_hours', 'rest_day_hours', 'holiday_hours'}
        if not needed.issubset(monthly):
            total = monthly.get('actual_hours')
            return {'input_shape': 'per_month', 'status': 'UNVERIFIED',
                    'reason': 'A month total alone cannot separate BR-1 workday basic, workday OT, rest-day and holiday buckets.',
                    'actual_hours': show(total) if total is not None else None}
        totals = {
            'basic': monthly['basic_hours'],
            'overtime': monthly['overtime_hours'],
            'rest_day': monthly['rest_day_hours'],
            'holiday': monthly['holiday_hours'],
            'authorised_overtime': monthly.get('authorised_overtime_hours', D(0)),
        }
        result = calculate_shift_pay(totals, rate, required, ss_basis, rest_day_multiplier, holiday_multiplier, overtime_multiplier)
        return {'input_shape': 'per_month', 'status': 'computed',
                'attendance_totals': {f'{k}_hours': show(v) for k,v in totals.items()},
                'actual_hours': show(sum((totals[k] for k in ('basic', 'overtime', 'rest_day', 'holiday')), D(0))),
                **result}
    return {'status': 'UNVERIFIED', 'reason': 'Supply per_day or classified per_month hours.'}

def source_customer_values(alias: str, refs: dict, salary_sheet) -> dict:
    row = refs['salary']['row']
    # The source sheet's stable July total columns are read from this one referenced row.
    return {
        'attendance_hours_total': D(salary_sheet.cell(row, 37).value),
        'required_hours': D(salary_sheet.cell(row, 38).value),
        'basic_hours': D(salary_sheet.cell(row, 39).value),
        'ot_125_hours': D(salary_sheet.cell(row, 40).value),
        'holiday_hours': D(salary_sheet.cell(row, 41).value),
        'rest_day_hours': D(salary_sheet.cell(row, 43).value),
        'basic_jod': D(salary_sheet.cell(row, 48).value),
        'ot_125_jod': D(salary_sheet.cell(row, 49).value),
        'holiday_allowance_jod': D(salary_sheet.cell(row, 50).value),
        'ot_15_or_rest_jod': D(salary_sheet.cell(row, 51).value),
        'overtime_total_jod': D(salary_sheet.cell(row, 52).value),
        'allowances_jod': D(salary_sheet.cell(row, 55).value),
        'gross_jod': D(salary_sheet.cell(row, 61).value),
        'ss_employee_jod': D(salary_sheet.cell(row, 62).value),
        'advances_jod': D(salary_sheet.cell(row, 63).value) + D(salary_sheet.cell(row, 64).value),
        'other_deductions_jod': D(salary_sheet.cell(row, 65).value),
        'total_deductions_jod': D(salary_sheet.cell(row, 66).value),
        'net_jod': D(salary_sheet.cell(row, 67).value),
        'displayed_bank_jod': D(salary_sheet.cell(row, 69).value),
    }

tx_wb = openpyxl.load_workbook(SOURCE / 'Transaction_July_2026.xlsx', data_only=True, read_only=True)
tx_sheet = tx_wb[tx_wb.sheetnames[0]]
salary_wb = openpyxl.load_workbook(SOURCE / 'Phosphate_Salary_7_2026.xlsx', data_only=True, read_only=True)
roster_sheet = salary_wb['Roster']
attendance_sheet = salary_wb['الدوام']
salary_sheet = salary_wb['SALARY']
holiday_dates = set(DATASET['seed_holidays']['july_2026_dates'])

output = {
    'run_id': DATASET['run_id'],
    'period': '2026-07',
    'method': {
        'independence': 'Python standard library + openpyxl only; no api/ or packages/ imports.',
        'cleaning': 'Apply M4-R-C2 same-state collapse (later raw consecutive punch within 3 minutes) and M4-R-C3 adjacent Check In→Check Out noise discard (both punches within 5 minutes); overlapping actions are charged to discarded_noise. The import itself remains unchanged. M4-R-D6/PD-342 roster assistance is not applied because source clock windows are absent; any possible override is marked UNVERIFIED.',
        'pairing': 'After cleaning, sort the reverse-chronological source sections by timestamp; M4-R-D1 closes the oldest pending Check In at Check Out (0–20 h candidate first, otherwise oldest pending). Selected spans are within 20 h; residual unmatched events remain anomalies.',
        'rounding': 'Sum raw paired seconds by entry date, then nearest 900 seconds, symmetric half-up.',
        'holiday_calendar': DATASET['seed_holidays']['status'],
        'absence_policy': 'Seed rule mode required; effective absence_policy parameters are incomplete_day=pending. No unresolved punch queue is observed for the E02 zero-hour scheduled date, so PD-545 yields absent there.',
        'overtime_authorisation': 'Seed mode required. No source authorisation/document is supplied; all overtime is unauthorised and contributes a zero-amount informational premium line.',
        'income_tax': 'UNVERIFIED: DD-5 says the brackets and exemptions are absent from the corpus; net values below are before tax.',
        'ss_basis': 'The customer SALARY sheet deducts 7.5% for each selected row, which is source evidence of enrolment. The registered wage and enrolment date are not separately stated. E-2 lets HR save ss_enrolled=true but its registered-wage field is read-only/NULL and it has no enrolled-from control; the observed payroll assessment therefore has pot=NULL and SS=0. The source-rate SS proxy remains a conditional variant, not baseline tuning. The QA fixture hire date is synthetic 2026-01-01, so the modeled QA month uses the ordinary 7.5% path. Whether the source workers qualify for the first-month <16-days rule is UNVERIFIED because source hire/effective dates are absent.',
        'contract_dates': 'Source contract/hire dates are not supplied; QA fixture dates are synthetic. Oracle assumes the fixture contract spans the whole period.',
        'open_decisions': [
            {'id': 'DD-3', 'status': 'UNVERIFIED', 'question': 'Qualifying-day value for absence and related payroll handling is unresolved; the seeded pending policy resolves the selected zero-hour absence only.'},
            {'id': 'DD-4', 'status': 'NOT_EXERCISED', 'question': 'Whether allowances enter the overtime base is unresolved; the selected source rows have no allowance.'},
            {'id': 'DD-5', 'status': 'UNVERIFIED', 'question': 'Income-tax brackets and exemptions are absent; net is before income tax.'},
            {'id': 'DD-6', 'status': 'NOT_EXERCISED', 'question': 'End-of-service treatment is outside this July attendance/payroll slice; no termination is represented.'},
            {'id': 'DD-7', 'status': 'UNVERIFIED', 'question': 'Social-security classification/basis for shifts is unresolved; salary is used as a disclosed proxy for the missing registered wage.'},
            {'id': 'DD-8', 'status': 'NOT_EXERCISED', 'question': 'Billing recognition is outside this payroll-only lane; no price list or billing calculation is included.'},
            {'id': 'DD-9', 'status': 'NOT_EXERCISED', 'question': 'Mid-period rate-change convention is unresolved; the source rows show no July rate change.'},
            {'id': 'DD-10', 'status': 'UNVERIFIED', 'question': 'Authoritative holiday-calendar ownership is unresolved; the QA seed has no July holiday.'},
            {'id': 'DD-14', 'status': 'NOT_EXERCISED', 'question': 'Allowance proration is unresolved; the selected source rows have no allowance.'},
            {'id': 'DD-15', 'status': 'NOT_EXERCISED', 'question': 'Leave treatment is outside this cohort slice; no selected leave row is entered.'},
            {'id': 'DD-16', 'status': 'UNVERIFIED', 'question': 'Rounding stage/granularity remains open; this oracle follows the requested per-day quarter-hour symmetric half-up calculation.'},
            {'id': 'DD-17', 'status': 'NOT_EXERCISED', 'question': 'Midnight/public-holiday bucket source is unresolved; no selected interval touches a public holiday.'},
        ],
    },
    'rules': RULES,
    'aliases': {},
}

for alias, person in DATASET['aliases'].items():
    refs = person['source_refs']
    roster = monthly_roster(refs['roster']['row'], roster_sheet)
    cust_hours = attendance_sheet_hours(refs['attendance']['row'], attendance_sheet)
    intervals, unmatched, punch_by_day, cleaning = punch_records(alias, tx_sheet)
    calendar = []
    for day_no in range(1, 32):
        date = f'2026-07-{day_no:02d}'
        R = roster.get(date, D(0))
        source_day = punch_by_day.get(date, {'exact_seconds': D(0), 'interval_count': 0, 'midnight_crossings': 0, 'source_rows': []})
        raw_hours = source_day['exact_seconds'] / D(3600)
        A = round_quarter_hours(source_day['exact_seconds'])
        buckets = bucket_hours(date, A, R, holiday_dates)
        unresolved_on_day = any(x['date'] == date for x in unmatched)
        if A > 0:
            attendance_status = 'present'
        elif R > 0 and unresolved_on_day:
            attendance_status = 'pending'
        elif R > 0:
            attendance_status = 'absent'
        elif date in holiday_dates:
            attendance_status = 'public_holiday'
        else:
            attendance_status = 'rest_day'
        calendar.append({
            'date': date,
            'roster_hours': show(R),
            'customer_attendance_hours': show(cust_hours[date]),
            'raw_paired_hours': show(raw_hours),
            'rounded_actual_hours': show(A),
            'rounded_minus_customer_hours': show(A - cust_hours[date]),
            'interval_count': source_day['interval_count'],
            'midnight_crossings': source_day['midnight_crossings'],
            'paired_punch_source_rows': source_day['source_rows'],
            'cleaning_source_rows': {
                'collapsed_duplicate': [row for row in cleaning['collapsed_duplicate_source_rows'] if source_punch_date(alias, row, tx_sheet) == date],
                'discarded_noise': [row for row in cleaning['discarded_noise_source_rows'] if source_punch_date(alias, row, tx_sheet) == date],
            },
            'basic_hours': show(buckets['basic']),
            'overtime_hours': show(buckets['overtime']),
            'rest_day_hours': show(buckets['rest_day']),
            'holiday_hours': show(buckets['holiday']),
            'absence_status': attendance_status,
            'rule_sources': [RULES['rounding'], RULES['entry_day'], RULES['classification'], RULES['absence'], RULES['midnight_ph']],
        })

    sum_decimal = lambda key: sum((D(d[key]) for d in calendar), D(0))
    roster_total = sum((D(d['roster_hours']) for d in calendar), D(0))
    required = sum((D(d['roster_hours']) for d in calendar if d['date'] not in holiday_dates), D(0))
    basic_hours = sum_decimal('basic_hours')
    ot_hours = sum_decimal('overtime_hours')
    rest_hours = sum_decimal('rest_day_hours')
    ph_hours = sum_decimal('holiday_hours')
    actual_hours = sum_decimal('rounded_actual_hours')
    worked_days = sum(1 for d in calendar if D(d['rounded_actual_hours']) > 0)
    rostered_days = sum(1 for d in calendar if D(d['roster_hours']) > 0 and d['date'] not in holiday_dates)
    absent_dates = [d['date'] for d in calendar if d['absence_status'] == 'absent']
    pending_dates = [d['date'] for d in calendar if d['absence_status'] == 'pending']

    source = source_customer_values(alias, refs, salary_sheet)
    income_tax_residual = source['gross_jod'] - source['ss_employee_jod'] - source['net_jod']
    if income_tax_residual == 0:
        income_tax_residual = D(0)
    rate = D(person['source_salary_rate_jod'])
    hourly_basic = rate / required if required else D(0)
    authorised_ot = D(0)  # Required policy; there is no document-backed cover in this fixture.
    unauthorised_ot = ot_hours - authorised_ot
    # Shifts receive no BR-6a rest entitlement or BR-8 unworked-PH allowance.
    rest_entitlement_hours = D(0)
    holiday_allowance_hours = D(0)
    priced = calculate_shift_pay({'basic': basic_hours, 'overtime': ot_hours, 'rest_day': rest_hours,
                                  'holiday': ph_hours, 'authorised_overtime': authorised_ot}, rate, required)
    lines = priced['lines']
    gross = D(priced['gross_jod'])
    ss_basis = rate
    ss = D(priced['ss_employee_share_jod'])
    advances = D(0)
    other_deductions = D(0)
    net = trunc(gross - ss - advances - other_deductions, Decimal('0.01'))

    # Conditional variants keep the original baseline untouched and expose the
    # decisions the acceptance reviewer identified. They are rule calculations,
    # not copies of product payroll code.
    baseline_buckets = {'basic': basic_hours, 'overtime': ot_hours, 'rest_day': rest_hours,
                        'holiday': ph_hours, 'authorised_overtime': authorised_ot}
    gate_off_buckets = {**baseline_buckets, 'authorised_overtime': ot_hours}
    gate_off_pay = calculate_shift_pay(gate_off_buckets, rate, required)
    gate_date = DATASET.get('qa_run_observations', {}).get('ot_authorization_gate_from')
    variants = {
        'overtime_authorization_gate': {
            'seed_gate_from_read_only': gate_date,
            'gate_on': variant_row(
                priced, baseline_buckets, actual_hours,
                f'Gate effective on or before July 2026 ({gate_date}); no source authorization evidence, so OT premium is unpaid.',
            ),
            'gate_off': variant_row(
                gate_off_pay, gate_off_buckets, actual_hours,
                'Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×.',
            ),
        },
        'social_security_fields': {
            'ui_observed_fields': DATASET.get('qa_run_observations', {}).get('ss_ui_fields', {}),
            'ui_observed_enrolled_missing_registered_wage': {
                **variant_row(calculate_shift_pay(baseline_buckets, rate, required, D(0)), baseline_buckets, actual_hours,
                              'E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0.'),
                'status': 'UI_OBSERVED_CONDITION',
                'ss_basis_jod': '0.0000',
                'registered_wage': None,
            },
            'not_enrolled': {
                **variant_row(calculate_shift_pay(baseline_buckets, rate, required, D(0)), baseline_buckets, actual_hours,
                              'Conditional comparison: if ss_enrolled=false, the BR-9 employee share is 0.'),
                'ss_basis_jod': '0.0000',
            },
            'enrolled_source_rate_proxy': {
                **variant_row(calculate_shift_pay(baseline_buckets, rate, required, rate), baseline_buckets, actual_hours,
                              'Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field.'),
                'status': 'CONDITIONAL_UNVERIFIED_BASE',
                'ss_basis_jod': show(rate, 2),
            },
            'source_evidence': 'The customer SALARY sheet deducts 7.5% for every selected row, which is source evidence of enrolment. The registered wage and enrolment date are not supplied; the E-2 UI saves ss_enrolled=true but exposes no registered-wage edit and no enrolled-from control.',
        },
    }
    rest_15_pay = calculate_shift_pay(baseline_buckets, rate, required, rate, D('1.50'))
    variants['rest_day_multiplier'] = {
        'spec_1_25': variant_row(
            priced, baseline_buckets, actual_hours,
            'Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline.',
        ),
        'resolved_system_1_5': {
            **variant_row(
                rest_15_pay, baseline_buckets, actual_hours,
                'Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile.',
            ),
            'status': 'CONFIGURATION_CONDITIONAL',
            'multiplier': '1.50',
        },
    }
    if alias == 'QA-E03':
        relevant_dates = {'2026-07-13', '2026-07-14', '2026-07-27', '2026-07-28'}
        accepted_rest = sum((D(d['rest_day_hours']) for d in calendar if d['date'] in relevant_dates), D(0))
        source_rest = source['rest_day_hours']
        accepted_buckets = {**baseline_buckets, 'rest_day': accepted_rest}
        not_accepted_buckets = {**baseline_buckets, 'rest_day': D(0)}
        accepted_pay = calculate_shift_pay(accepted_buckets, rate, required)
        not_accepted_pay = calculate_shift_pay(not_accepted_buckets, rate, required)
        variants['out_of_roster_acceptance'] = {
            'source_supported_dates': sorted(relevant_dates),
            'source_sheet_rest_day_hours': show(source_rest),
            'rules_rounded_rest_hours_for_these_dates': show(accepted_rest),
            'accepted': variant_row(
                accepted_pay, accepted_buckets, actual_hours,
                'A supervisor accepts all four source-supported out-of-roster dates (PRD §5.3.8(1), M4-R-F8, M5-R-A8); 48.5 rounded attendance hours remain payable under the independent per-day rounding rule. The customer sheet totals 48.0 h, a 0.5 h rounding difference.',
            ),
            'not_accepted': variant_row(
                not_accepted_pay, not_accepted_buckets, actual_hours,
                'No supervisor acceptance; payable rest-day hours are zero. Attendance classification still records the four out-of-roster days.',
            ),
        }
    if alias == 'QA-E04':
        assisted_actual = actual_hours + D(12)
        assisted_buckets = {**baseline_buckets, 'basic': basic_hours + D(12)}
        assisted_pay = calculate_shift_pay(assisted_buckets, rate, required)
        variants['roster_assisted_pairing'] = {
            'baseline_kept_only': variant_row(
                priced, baseline_buckets, actual_hours,
                'M4-R-C2/C3 kept-only baseline; the adjacent pair on 2026-07-22 is discarded as noise because no source clock window is supplied.',
            ),
            'm4_r_d6_roster_assisted': {
                **variant_row(
                    assisted_pay, assisted_buckets, assisted_actual,
                    'If the QA-derived 06:00–18:00 roster window is accepted and M4-R-D6/PD-342 pairs 06:10 IN with 18:07 OUT on 2026-07-22 as a 12.00 h shift.',
                ),
                'date': '2026-07-22',
                'rescued_hours': '12.0000',
                'status': 'UNVERIFIED_PRECONDITION',
            },
        }
    # Baseline numbers remain the script's original source-derived values. The
    # extra person field makes the duplicate pollution explicit without exposing IDs.
    if alias == 'QA-E03':
        variants['harness_duplicate_person_rows'] = {
            'approved_rows': 3,
            'extra_rows': 2,
            'canonical_selection': 'earliest-created; E-1 order matched creation order in the guarded read-only verification',
            'extras_have_contracts_or_biotime_badges': False,
            'status': 'HARNESS_POLLUTION',
        }

    customer_differences = {}
    for key, oracle_value in {
        'attendance_hours_total': actual_hours,
        'required_hours': required,
        'basic_hours': basic_hours,
        'rest_day_hours': rest_hours,
        'overtime_hours': ot_hours,
        'basic_jod': D(lines['basic']['amount_jod']),
        'ot_125_jod': D(lines['overtime_premium_authorised']['amount_jod']),
        'rest_or_ot_15_jod': D(lines['rest_day_premium']['amount_jod']),
        'allowances_jod': D(lines['allowances']['amount_jod']),
        'ss_employee_jod': ss,
        'gross_jod': gross,
        'net_jod': net,
    }.items():
        customer_key = {
            'attendance_hours_total': 'attendance_hours_total',
            'required_hours': 'required_hours',
            'basic_hours': 'basic_hours',
            'rest_day_hours': 'rest_day_hours',
            'overtime_hours': 'ot_125_hours',
            'basic_jod': 'basic_jod',
            'ot_125_jod': 'ot_125_jod',
            'rest_or_ot_15_jod': 'ot_15_or_rest_jod',
            'allowances_jod': 'allowances_jod',
            'ss_employee_jod': 'ss_employee_jod',
            'gross_jod': 'gross_jod',
            'net_jod': 'net_jod',
        }[key]
        cv = source[customer_key]
        customer_differences[key] = {
            'rules_oracle': show(oracle_value),
            'customer_sheet': show(cv),
            'difference': show(oracle_value - cv),
            'reason': {
                'attendance_hours_total': 'Possible punch-pairing/rounding-layer variance; per-day lines below isolate it.',
                'required_hours': 'BR-4 pattern slice excluding seeded public holidays; customer schedule column is compared directly.',
                'basic_hours': 'BR-1 min(actual, roster); difference follows any daily attendance-layer variance.',
                'rest_day_hours': 'BR-1 assigns work on zero-roster days to rest-day hours.',
                'overtime_hours': 'BR-1 assigns only workday excess to OT; source hours cross-check is the salary grid.',
                'basic_jod': 'Shifts model uses salary ÷ المطلوب; line truncation at 4 dp (PD-20).',
                'ot_125_jod': 'Required authorisation has no supplied cover: unauthorized OT premium is zero per payroll spec §2.3.',
                'rest_or_ot_15_jod': 'BR-3 uses the basic denominator (salary ÷ المطلوب), whereas the source sheet uses its legacy premium denominator.',
                'allowances_jod': 'No selected person has an allowance in the supplied allowance/payroll rows.',
                'ss_employee_jod': '7.5% of the proxy registered wage; see the SS basis uncertainty above.',
                'gross_jod': 'Rules-based earning lines; premium denominator and OT authorization differ from source sheet practice.',
                'net_jod': 'Net is gross less SS and entered deductions, truncated to 2 dp (BR-13).',
            }[key],
        }

    output['aliases'][alias] = {
        'source_refs': refs,
        'pay_type': 'شفتات / shifts',
        'source_salary_rate_jod': show(rate, 2),
        'roster': {
            'rostered_days': rostered_days,
            'required_hours': show(required),
            'customer_sheet_required_hours': show(source['required_hours']),
            'required_hours_difference': show(required - source['required_hours']),
            'roster_hours': show(roster_total),
            'customer_sheet_roster_hours': show(source['required_hours']),
            'public_holiday_dates_removed_from_required': sorted(holiday_dates),
            'rest_days': [d['date'] for d in calendar if D(d['roster_hours']) == 0 and d['date'] not in holiday_dates],
            'rule_sources': [RULES['roster_required'], RULES['roster_hours']],
        },
        'per_day_ledger': calendar,
        'attendance_totals': {
            'worked_days': worked_days,
            'absence_dates': absent_dates,
            'absence_days': len(absent_dates),
            'pending_dates': pending_dates,
            'actual_hours_after_daily_rounding': show(actual_hours),
            'basic_hours': show(basic_hours),
            'overtime_hours': show(ot_hours),
            'authorised_overtime_hours': show(authorised_ot),
            'unauthorised_overtime_hours': show(unauthorised_ot),
            'rest_day_hours': show(rest_hours),
            'holiday_hours': show(ph_hours),
            'lateness_count': None,
            'lateness_status': 'UNVERIFIED: the source roster gives daily hours but not scheduled clock starts; any count would invent a shift start.',
            'unmatched_punches': unmatched,
            'punch_cleaning': cleaning,
            'midnight_crossing_intervals': sum(i['crosses_midnight'] for i in intervals),
            'customer_sheet': {
                'actual_hours_total': show(source['attendance_hours_total']),
                'basic_hours': show(source['basic_hours']),
                'ot_125_hours': show(source['ot_125_hours']),
                'holiday_hours': show(source['holiday_hours']),
                'rest_day_hours': show(source['rest_day_hours']),
            },
            'customer_differences': {k: customer_differences[k] for k in ('attendance_hours_total','required_hours','basic_hours','rest_day_hours','overtime_hours')},
            'rule_sources': [RULES['absence'], RULES['rounding'], RULES['entry_day'], RULES['classification'], RULES['midnight_ph']],
        },
        'pay': {
            'model': 'shifts',
            'rate_jod': show(rate, 2),
            'required_hours_denominator': show(required),
            'basic_hourly_rate': str(hourly_basic),
            'rest_entitlement_hours': show(rest_entitlement_hours),
            'holiday_allowance_hours': show(holiday_allowance_hours),
            'lines': lines,
            'gross_jod': show(gross),
            'ss_basis_registered_wage_proxy_jod': show(ss_basis, 2),
            'ss_employee_rate': '0.075',
            'ss_employee_share_jod': show(ss),
            'advances_jod': show(advances),
            'other_deductions_jod': show(other_deductions),
            'net_jod': show(net, 2),
            'net_scope': 'Gross less SS and entered deductions, before unverified income tax (DD-5); not a final tax-complete net.',
            'income_tax': {
                'status': 'UNVERIFIED',
                'amount_jod': None,
                'reason': 'DD-5 income-tax brackets and exemptions are absent from the corpus; no source tax line is separately reported.',
                'customer_sheet_implied_residual_jod': show(income_tax_residual),
                'rule_source': RULES['income_tax'],
            },
            'customer_sheet': {
                'basic_jod': show(source['basic_jod']),
                'ot_125_jod': show(source['ot_125_jod']),
                'holiday_allowance_jod': show(source['holiday_allowance_jod']),
                'ot_15_or_rest_jod': show(source['ot_15_or_rest_jod']),
                'customer_overtime_total_jod': show(source['overtime_total_jod']),
                'allowances_jod': show(source['allowances_jod']),
                'gross_jod': show(source['gross_jod']),
                'ss_employee_jod': show(source['ss_employee_jod']),
                'advances_jod': show(source['advances_jod']),
                'other_deductions_jod': show(source['other_deductions_jod']),
                'total_deductions_jod': show(source['total_deductions_jod']),
                'net_jod': show(source['net_jod']),
                'income_tax_reported': False,
                'income_tax_implied_residual_jod': show(income_tax_residual),
                'displayed_bank_jod': show(source['displayed_bank_jod']),
            },
            'crosscheck': customer_differences,
            'unverified': [
                'Source hire/effective dates are absent; fixture dates are synthetic.',
                'First-month <16-days SS exception for the source employee is UNVERIFIED because source hire/effective dates are absent; the synthetic fixture starts before July.',
                'SS registered wage is not separately present; salary is used as a proxy, consistent with the source SS arithmetic.',
                'July seed calendar has no holiday, but the customer holiday calendar is unconfirmed.',
                f'Source overtime authorisation/document is absent; {show(unauthorised_ot)} overtime hours for this alias are priced at zero premium under the required policy.',
                'Clock-window start is not supplied, so lateness cannot be computed.',
                'DD-3 qualifying-day value; DD-4 allowance in OT base; DD-5 income-tax brackets/exemptions; DD-6 end-of-service; DD-7 shifts SS classification; DD-8 billing recognition; DD-9 mid-cycle rate convention; DD-10 holiday-calendar ownership; DD-14 allowance proration; DD-15 leave treatment; DD-16 rounding granularity/applied_at; DD-17 midnight/PH bucket source are open. DD-5 can change net; DD-7/DD-16 can change the modeled amount if their defaults change. DD-6/DD-8/DD-15 are not exercised by this slice. There is no July rate change shown, no cohort allowance, and no July PH crossing.',
                ('M4-R-D6/PD-342 may reconsider one adjacent discarded-noise pair when an unambiguous source roster clock window exists; source clock windows are absent, so the kept-only baseline is used and this attendance outcome is UNVERIFIED.' if cleaning['discarded_noise_source_rows'] else 'No same-state repeat within 3 minutes or in→out noise pair within 5 minutes occurs in this selected section; any unmatched punch remains preserved.'),
            ],
            'rule_sources': [RULES['pay_model'], RULES['premiums'], RULES['rest_entitlement'], RULES['holiday_allowance'], RULES['allowances'], RULES['ss'], RULES['deductions'], RULES['truncation']],
        },
        'pay_given_customer_attendance_hours': pay_given_observed_hours(
            {'per_day': {d: show(h) for d,h in cust_hours.items()}}, roster, holiday_dates, rate, required),
        'conditional_variants': variants,
    }

json_out = RUN / 'data/expected-values.json'
json_out.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def day_num(v: str | None) -> str:
    return 'UNVERIFIED' if v is None else v

md = [
    '# Independent expected values — July 2026',
    '',
    'Oracle basis: written rules only (see `rules` in the JSON). The script reads the original source rows by `file / sheet / row` through the private alias map; it does not import product or contract calculation code.',
    '',
    'Rule references used throughout: requirements §4.4 BR-1/4/5/5a and FR-ATT-14; requirements §4.6 BR-2/3/6/6a/8/9/11/12/13; PRD §4.3 and §5.4/§5.5; phase-5 payroll spec §§2.3, 2.5–2.9; DECISIONS PD-20 and PD-545; M4 attendance RULES §D/§F; M5 classification RULES §§A/C/D. Income tax is UNVERIFIED under requirements FR-PAY-4 and PRD/DECISIONS DD-5.',
    '',
    'Method notes: raw punches are kept unchanged in the import. The independent baseline applies M4-R-C2/C3 before pairing: later same-state repeats within 3 minutes collapse; adjacent Check In→Check Out pairs within 5 minutes are discarded, with overlaps charged to discarded_noise. Source sections are sorted by timestamp before M4-R-D1 oldest-plausible pairing. At each Check Out, the oldest pending Check In within 0–20 hours closes; if none is within the pairing window, the oldest pending Check In closes. Paired duration is credited to the entry date under BR-5. The paired seconds are summed per entry date, rounded to a quarter-hour using nearest/symmetric half-up, then classified under BR-1. M4-R-D6/PD-342 may reconsider discarded noise when an unambiguous roster clock window exists; the source contains roster hours but no clock windows, so such an override is UNVERIFIED and not applied. The seed calendar has no July 2026 holiday; calendar ownership/list remains unconfirmed. Open OT authorization is required and no authorisation evidence is in this cohort, so unauthorised OT has a zero-amount premium line. Line amounts are truncated to 4 decimals (PD-20). Net below is gross less SS and entered deductions, truncated to 2 dp (BR-13), before any income-tax line because DD-5 is unresolved.',
    '',
    'UNVERIFIED across all aliases: source contract/hire dates are absent, so the first-month <16-days SS rule cannot be resolved for the source workers; shift clock starts are absent (lateness not computable); SS registered wage is not separately stated (salary is used as a disclosed proxy); actual customer holiday ownership is unconfirmed; DD-5 income-tax brackets/exemptions are absent, so net is before tax. Open decisions: DD-3 qualifying-day value; DD-4 allowance in OT base; DD-5 income tax; DD-6 end-of-service (not exercised); DD-7 SS classification for shifts; DD-8 billing recognition (not exercised); DD-9 rate change (no July rate change shown); DD-10 holiday-calendar ownership; DD-14 allowance proration (no selected allowance); DD-15 leave treatment (not exercised); DD-16 rounding stage/granularity; DD-17 midnight/PH bucket source (no selected PH interval). DD-5 can change net; DD-7 can change SS for `شفتات`; DD-16 changes payable rounding if its shipped per-day default changes. The daily `الدوام` values are quarter-hour-compatible.',
    '',
]

for alias, item in output['aliases'].items():
    refs = item['source_refs']
    md += [
        f'## {alias}',
        '',
        f'Source refs: transaction `{refs["transaction"]["file"]}` / `{refs["transaction"]["sheet"]}` rows {refs["transaction"]["section_start_row"]}–{refs["transaction"]["section_end_row"]}; SALARY row {refs["salary"]["row"]}; الدوام row {refs["attendance"]["row"]}; Roster row {refs["roster"]["row"]}. No employee identity appears here.',
        '',
        f'Pay type: **شفتات (shifts)**; salary rate = **{item["source_salary_rate_jod"]} JOD**. Roster rule: BR-4 sums the July pattern slice excluding PH; BR-6a defines PH-inclusive `roster_hours`. No PH date is present in the QA seed for July.',
        '',
        '| Roster measure | Rules-oracle | Customer sheet | Difference | Rule / reason |',
        '|---|---:|---:|---:|---|',
        f'| Rostered days | {item["roster"]["rostered_days"]} | — | — | Roster row; source pattern hours > 0 |',
        f'| المطلوب (hours) | {item["roster"]["required_hours"]} | {item["roster"]["customer_sheet_required_hours"]} | {item["roster"]["required_hours_difference"]} | BR-4, July pattern sum excluding PH; source SALARY required-hours cell |',
        f'| roster_hours (hours) | {item["roster"]["roster_hours"]} | {item["roster"]["customer_sheet_roster_hours"]}* | 0.0000 | BR-6a; source SALARY stores المطلوب here; because there is no July PH the totals coincide. |',
        f'| Rest days | {len(item["roster"]["rest_days"])} dates | — | — | Roster hours = 0 |',
        '',
        '| Date | Roster h | Customer الدوام h | Raw paired h | Rounded actual A | A − customer | Basic | OT | Rest | Holiday | Pairs / midnight | PD-545 status |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|',
    ]
    for d in item['per_day_ledger']:
        pairtext = f'{d["interval_count"]} / {d["midnight_crossings"]}'
        md.append(f'| {d["date"]} | {d["roster_hours"]} | {d["customer_attendance_hours"]} | {d["raw_paired_hours"]} | {d["rounded_actual_hours"]} | {d["rounded_minus_customer_hours"]} | {d["basic_hours"]} | {d["overtime_hours"]} | {d["rest_day_hours"]} | {d["holiday_hours"]} | {pairtext} | {d["absence_status"]} |')
    at = item['attendance_totals']
    pay = item['pay']
    md += [
        '',
        '**Daily ledger reasoning:** each `Roster h` comes from the alias’s Roster row and each customer-hours value from the same date column in الدوام. The independent M4 baseline applies the cleaning actions listed below, then rounds kept paired time under FR-ATT-14; BR-5 assigns crossings to entry dates; BR-1 applies `basic=min(A,R)`, `OT=max(A−R,0)`, `rest=A` where R=0, and holiday=A only if R is a PH date. The PH buckets remain zero because July has no seed holiday. Per-day customer differences isolate attendance pairing/rounding from payroll pricing.',
        '',
        '| Month attendance measure | Rules-oracle | Customer sheet | Difference | Rule / reason |',
        '|---|---:|---:|---:|---|',
        f'| Worked days | {at["worked_days"]} | — | — | Count entry dates with rounded A > 0; BR-5/PD-545 |',
        f'| Absences | {at["absence_days"]} ({", ".join(at["absence_dates"]) or "none"}) | — | — | PD-545; seed `incomplete_day=pending`; unresolved event rows remain pending where no payable hours exist |',
        f'| Lateness count | UNVERIFIED | UNVERIFIED | UNVERIFIED | No roster clock-start times in source, so no lateness threshold comparison |',
        f'| Rounded actual | {at["actual_hours_after_daily_rounding"]} h | {at["customer_sheet"]["actual_hours_total"]} h | {show(D(at["actual_hours_after_daily_rounding"])-D(at["customer_sheet"]["actual_hours_total"]))} h | FR-ATT-14 vs customer daily attendance sheet |',
        f'| Basic | {at["basic_hours"]} h | {at["customer_sheet"]["basic_hours"]} h | {show(D(at["basic_hours"])-D(at["customer_sheet"]["basic_hours"]))} h | BR-1 |',
        f'| OT (unauthorised / authorised) | {at["unauthorised_overtime_hours"]} / {at["authorised_overtime_hours"]} h | {at["customer_sheet"]["ot_125_hours"]} h at OT 1.25 | — | `ot_authorization=required`; no authorization evidence supplied; only authorised OT earns premium |',
        f'| Rest-day work | {at["rest_day_hours"]} h | {at["customer_sheet"]["rest_day_hours"]} h | {show(D(at["rest_day_hours"])-D(at["customer_sheet"]["rest_day_hours"]))} h | BR-1 |',
        f'| Holiday work | {at["holiday_hours"]} h | {at["customer_sheet"]["holiday_hours"]} h | {show(D(at["holiday_hours"])-D(at["customer_sheet"]["holiday_hours"]))} h | BR-1/BR-5a; no July holiday rows |',
        f'| Midnight-crossing intervals | {at["midnight_crossing_intervals"]} | — | — | BR-5 entry-day attribution; no interval touches a July holiday, so BR-5a split is not triggered |',
    ]
    clean = at['punch_cleaning']
    md += [
        f'| Raw punches → kept | {clean["raw_event_count"]} → {clean["kept_event_count"]} | — | — | M4-R-C2/C3 baseline; source import rows remain unchanged |',
        f'| Collapsed duplicate source rows | {", ".join(map(str, clean["collapsed_duplicate_source_rows"])) or "none"} | — | — | M4-R-C2; later same-state event within 3 minutes |',
        f'| Discarded noise source rows | {", ".join(map(str, clean["discarded_noise_source_rows"])) or "none"} | — | — | M4-R-C3; adjacent IN→OUT within 5 minutes; overlaps charged here |',
        f'| Roster-assisted reconsideration | UNVERIFIED | — | — | M4-R-D6 / PD-342 needs an unambiguous roster clock window; source clock windows are absent |',
    ]
    if at['unmatched_punches']:
        md.append('| Punch anomaly | UNVERIFIED pairing outcome retained | Source rows ' + ', '.join(str(x['source_row']) for x in at['unmatched_punches']) + f' | — | Source anomaly is preserved; no repair or inferred duration |')
    else:
        md.append('| Punch anomaly | No unmatched IN/OUT | Source rows in transaction section | — | Paired interval counts match by state; unusual calendar-day edges are due to midnight crossings |')
    md += [
        '',
        '| Pay line | Rules-oracle exact JOD | Line JOD (4 dp) | Customer sheet JOD | Difference | Rule / reasoning |',
        '|---|---:|---:|---:|---:|---|',
    ]
    customer_pay = pay['customer_sheet']
    line_map = [
        ('Basic', 'basic', 'basic_jod', 'Shifts: basic hours × salary ÷ المطلوب; BR-3’s basic denominator.'),
        ('Rest entitlement', 'rest_entitlement', None, 'BR-6a is monthly-only; shifts receives zero.'),
        ('Holiday allowance', 'holiday_allowance', 'holiday_allowance_jod', 'BR-8 is monthly-only; July seed PH count is zero.'),
        ('Authorised OT premium', 'overtime_premium_authorised', 'ot_125_jod', 'BR-2 ×1.25, but no authorised OT evidence; zero paid premium.'),
        ('Unauthorised OT informational line', 'overtime_premium_unauthorised_informational', None, 'Phase-5 spec §2.3: zero amount; open queue/block-close.'),
        ('Rest-day premium', 'rest_day_premium', 'ot_15_or_rest_jod', 'Shifts rest multiplier 1.25 × salary ÷ المطلوب; BR-3 deliberately differs from the source premium denominator.'),
        ('Holiday-work premium', 'holiday_work_premium', None, 'No July PH work; BR-2 not exercised.'),
        ('Allowances', 'allowances', 'allowances_jod', 'No selected source allowance; DD-14 proration is not exercised.'),
    ]
    for label, key, cust_key, reason in line_map:
        line = pay['lines'][key]
        cval = '—' if cust_key is None else customer_pay[cust_key]
        diff = '—' if cust_key is None else show(D(line['amount_jod']) - D(cval))
        md.append(f'| {label} | {line["exact_amount_jod"]} | {line["amount_jod"]} | {cval} | {diff} | {reason} |')
    md += [
        f'| **Gross** | — | **{pay["gross_jod"]}** | **{customer_pay["gross_jod"]}** | **{show(D(pay["gross_jod"])-D(customer_pay["gross_jod"]))}** | Sum of 4-dp earnings lines. |',
        f'| SS employee share | {pay["ss_basis_registered_wage_proxy_jod"]} × 7.5% | **{pay["ss_employee_share_jod"]}** | **{customer_pay["ss_employee_jod"]}** | **{show(D(pay["ss_employee_share_jod"])-D(customer_pay["ss_employee_jod"]))}** | BR-9; salary proxy for missing registered wage; DD-7 remains an inference for شفتات. |',
        f'| Advances / other deductions | 0.0000 / 0.0000 | **0.0000 / 0.0000** | **0.0000 / 0.0000** | 0.0000 | None entered; there are no selected source deductions to represent in the UI. |',
        f'| Income tax | UNVERIFIED; amount not computed | — | Not separately reported; implied residual {pay["income_tax"]["customer_sheet_implied_residual_jod"]} | UNVERIFIED | DD-5 brackets/exemptions are absent; customer-sheet arithmetic does not confirm the required treatment. |',
        f'| **Net before unverified income tax** | — | **{pay["net_jod"]}** | **{customer_pay["net_jod"]}** (bank display {customer_pay["displayed_bank_jod"]}) | **{show(D(pay["net_jod"])-D(customer_pay["net_jod"]))}** | Gross less SS and entered deductions, truncated to 2 dp (BR-13); this is not tax-complete while DD-5 is open. |',
        f'| Pay using customer daily hours | — | gross {item["pay_given_customer_attendance_hours"]["gross_jod"]}; net {item["pay_given_customer_attendance_hours"]["net_jod"]} | customer sheet gross/net {customer_pay["gross_jod"]}/{customer_pay["net_jod"]} | — | Second function: observed-hours path, sourced per day from الدوام, then classified/priced by the same written rules. |',
        '',
        '**Known intentional source differences:** the oracle uses the BR-3 premium denominator `salary ÷ المطلوب` and the authorization gate; source OT/rest amounts use the legacy premium divisor and pay the sheet OT without authorization documents. Team BR-6a rest entitlement treatment also deliberately differs from the customer workbook’s treatment, but this cohort contains shifts-paid records only, so monthly rest entitlement is not exercised. The seeded holiday calendar is unconfirmed, though it has no July 2026 holiday.',
        '',
    ]
    variants = item['conditional_variants']
    baseline_hours = {
        'actual_hours': at['actual_hours_after_daily_rounding'],
        'basic_hours': at['basic_hours'],
        'overtime_hours': at['overtime_hours'],
        'rest_day_hours_payable': at['rest_day_hours'],
        'holiday_hours': at['holiday_hours'],
        'required_hours': item['roster']['required_hours'],
    }
    md += [
        '### Conditional variants (baseline above is unchanged)',
        '',
        'Variants below are independent rule scenarios. Each precondition is explicit; they are not substituted into the baseline ledger.',
        '',
        '| Variant | Actual h | Basic h | OT h | Payable rest h | Holiday h | المطلوب h | Gross JOD | SS JOD | Net JOD | Precondition / status |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
    ]

    def append_variant(label: str, value: dict) -> None:
        md.append(
            f'| {label} | {value.get("actual_hours", baseline_hours["actual_hours"])} | '
            f'{value.get("basic_hours", baseline_hours["basic_hours"])} | '
            f'{value.get("overtime_hours", baseline_hours["overtime_hours"])} | '
            f'{value.get("rest_day_hours_payable", baseline_hours["rest_day_hours_payable"])} | '
            f'{value.get("holiday_hours", baseline_hours["holiday_hours"])} | '
            f'{value.get("required_hours", baseline_hours["required_hours"])} | '
            f'{value.get("gross_jod", "—")} | {value.get("ss_employee_share_jod", "—")} | '
            f'{value.get("net_jod", "—")} | {value.get("status", "CONDITIONAL")}: {value.get("precondition", "—")} |'
        )

    append_variant('OT gate on', variants['overtime_authorization_gate']['gate_on'])
    append_variant('OT gate off', variants['overtime_authorization_gate']['gate_off'])
    if 'out_of_roster_acceptance' in variants:
        out = variants['out_of_roster_acceptance']
        append_variant('E03 out-of-roster accepted', out['accepted'])
        append_variant('E03 out-of-roster not accepted', out['not_accepted'])
        md.append(f'Accepted dates: {", ".join(out["source_supported_dates"])}. The source sheet reports {out["source_sheet_rest_day_hours"]} rest h; independent quarter-hour rounding yields {out["rules_rounded_rest_hours_for_these_dates"]} h on those dates, a 0.5 h difference retained rather than tuned away.')
    if 'roster_assisted_pairing' in variants:
        pair = variants['roster_assisted_pairing']
        append_variant('E04 kept-only baseline', pair['baseline_kept_only'])
        append_variant('E04 roster-assisted Jul 22', pair['m4_r_d6_roster_assisted'])
    ss = variants['social_security_fields']
    rest_variants = variants['rest_day_multiplier']
    append_variant('Rest premium per spec ×1.25', rest_variants['spec_1_25'])
    append_variant('Rest premium resolved system ×1.50', rest_variants['resolved_system_1_5'])
    append_variant('SS enrolled; registered wage missing (UI observed)', ss['ui_observed_enrolled_missing_registered_wage'])
    append_variant('SS not enrolled (conditional)', ss['not_enrolled'])
    append_variant('SS enrolled; source-rate basis proxy', ss['enrolled_source_rate_proxy'])
    md += [
        f'UI SS fields: `{json.dumps(ss["ui_observed_fields"], ensure_ascii=False, sort_keys=True)}`. The SALARY deduction is source evidence of enrolment, but the registered-wage amount remains unavailable; E-2 has no editable wage/date control. The current UI-observed state is enrolled=true with missing registered wage, which produced SS=0 in the payroll assessment; the source-rate proxy remains UNVERIFIED.',
    ]
    if 'harness_duplicate_person_rows' in variants:
        dup = variants['harness_duplicate_person_rows']
        md.append(f'QA-E03 harness pollution note: {dup["approved_rows"]} approved alias rows, {dup["extra_rows"]} extra retry-created rows; canonical is earliest-created; extras have no contracts or BioTime badges.')
    md.append('')

(RUN / 'data/expected-values.md').write_text('\n'.join(md) + '\n', encoding='utf-8')

parser = argparse.ArgumentParser(description='Regenerate expected values; optionally price a separate observed-hours JSON.')
parser.add_argument('--observed-json', type=Path, help='JSON mapping aliases to per_day or classified per_month hours.')
parser.add_argument('--observed-output', type=Path, help='Where to write optional observed-hours prices; requires --observed-json.')
args = parser.parse_args()
if args.observed_output and not args.observed_json:
    parser.error('--observed-output requires --observed-json')
if args.observed_json:
    input_data = json.loads(args.observed_json.read_text(encoding='utf-8'))
    observed_results = {}
    for alias, provided in input_data.items():
        if alias not in DATASET['aliases']:
            observed_results[alias] = {'status': 'UNVERIFIED', 'reason': 'Alias not present in qa-dataset.json.'}
            continue
        p = DATASET['aliases'][alias]
        refs = p['source_refs']
        rdays = monthly_roster(refs['roster']['row'], roster_sheet)
        req = sum((h for day,h in rdays.items() if day not in holiday_dates), D(0))
        rate = D(p['source_salary_rate_jod'])
        pricing_input = {'per_month': provided['per_month']} if 'per_month' in provided else provided
        observed_results[alias] = {
            'observed_input': provided,
            'required_gate_rest_1_25_ss_zero': pay_given_observed_hours(
                pricing_input, rdays, holiday_dates, rate, req, ss_basis=D(0), rest_day_multiplier=D('1.25')),
            'required_gate_rest_1_50_ss_zero': pay_given_observed_hours(
                pricing_input, rdays, holiday_dates, rate, req, ss_basis=D(0), rest_day_multiplier=D('1.50')),
            'gate_off_rest_1_50_ss_zero': pay_given_observed_hours(
                {'per_month': {**provided.get('per_month', {}),
                               'authorised_overtime_hours': provided.get('per_month', {}).get('overtime_hours', '0')}},
                rdays, holiday_dates, rate, req, ss_basis=D(0), rest_day_multiplier=D('1.50')),
            'required_gate_rest_1_50_ss_source_rate_proxy': pay_given_observed_hours(
                pricing_input, rdays, holiday_dates, rate, req, ss_basis=rate, rest_day_multiplier=D('1.50')),
        }
    if args.observed_output:
        args.observed_output.write_text(json.dumps(observed_results, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    else:
        print(json.dumps(observed_results, ensure_ascii=False, indent=2))
else:
    print(json.dumps({a: {'worked_days': x['attendance_totals']['worked_days'], 'absence_days': x['attendance_totals']['absence_days'], 'basic_hours': x['attendance_totals']['basic_hours'], 'ot_hours': x['attendance_totals']['overtime_hours'], 'rest_hours': x['attendance_totals']['rest_day_hours'], 'required_hours': x['roster']['required_hours'], 'gross_jod': x['pay']['gross_jod'], 'ss_jod': x['pay']['ss_employee_share_jod'], 'net_jod': x['pay']['net_jod'], 'customer_gross': x['pay']['customer_sheet']['gross_jod'], 'customer_net': x['pay']['customer_sheet']['net_jod']} for a,x in output['aliases'].items()}, ensure_ascii=False))
