#!/usr/bin/env python3
"""Phase D — compare the July v4 payroll read-back with the verified reference.

Inputs (all inside this run folder):
  calc/expected.json            workbook + system_by_written_rule per alias/line
  calc/ui-cohort.json           the 11 UI aliases
  system/payslips.json          P-4 read-back, run 01M46DQA3TNC2326GW1HYCKAND (v4)
  system/attendance.json        T-4 read-back per alias/day
Outputs:
  compare/comparison.json, compare/comparison.md, compare/attendance-days.md

Every non-match carries exactly one class (programme brief §3 Phase D):
  product | input | owner_ruling (ruled divergence, incl. 5 Oct owner rulings) |
  source_inconsistency | harness | environment | uncertain.
The class and its explanation are set per (alias, line) in CLASSIFY below — written
by the orchestrator after the DB read-back review — and every amount is computed here.
"""
import json
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path

RUN = Path(__file__).resolve().parent.parent
Q4 = D('0.0001')
TOL = D('0.01')


def q(x):
    return D(str(x)).quantize(Q4, ROUND_HALF_UP)


expected = json.loads((RUN / 'calc/expected.json').read_text())
cohort = [e['alias'] for e in json.loads((RUN / 'calc/ui-cohort.json').read_text())['employees']]
payslips = json.loads((RUN / 'system/payslips.json').read_text())
attendance = json.loads((RUN / 'system/attendance.json').read_text())['days']

# --- system amounts per alias / reference line id -------------------------------------
KIND_TO_LINE = {
    'basic': 'basic_pay',
    'overtime': 'overtime_pay',
    'rest_day_work': 'rest_day_work_pay',
    'public_holiday': 'public_holiday_work_pay',
    'personal_allowance': 'personal_allowance',
    'ss_employee': 'ss_employee',
    'advance_recovery': 'advance_repayment_total',
    'sick_leave': 'sick_leave_pay',
    'annual_leave': 'annual_leave_pay',
    'other_deduction': 'other_deduction',
}
IGNORED_KINDS = {'rest_day_entitlement', 'ss_employer'}  # inside basic (§2.5 identity) / informational

sys_amt, sys_secs, sys_tot, unknown_kinds = {}, {}, {}, set()
for line in payslips['lines']:
    a, k = line['alias'], line['line_kind']
    if k in IGNORED_KINDS:
        continue
    lid = KIND_TO_LINE.get(k)
    if lid is None:
        unknown_kinds.add(k)
        continue
    sys_amt.setdefault(a, {}).setdefault(lid, D('0'))
    sys_amt[a][lid] += D(line['amount'])
    if line.get('quantity_seconds') is not None:
        sys_secs.setdefault(a, {}).setdefault(lid, 0)
        # overtime: only paid seconds count toward the paid-hours figure
        if lid != 'overtime_pay' or D(line['amount']) != 0:
            sys_secs[a][lid] += line['quantity_seconds']
for e in payslips['employees']:
    sys_tot[e['alias']] = {'gross': D(e['gross']), 'total_deductions': D(e['deductions']), 'net': D(e['net'])}
if unknown_kinds:
    raise SystemExit(f'unmapped payslip line kinds: {sorted(unknown_kinds)}')

# --- per-day attendance differences ------------------------------------------------------
day_rows = {}
for d in attendance:
    day_rows.setdefault(d['alias'], {}).setdefault(d['date'], D('0'))
    day_rows[d['alias']][d['date']] += D(d['payableSeconds'] or 0) / 3600  # exact; 'hours' is a 1-dp display string

# --- orchestrator classification ----------------------------------------------------------
# (alias, line) -> (class, explanation, refs). Lines not listed and not matching → 'uncertain'.
JUL1 = ('input', 'July 1 still priced at the monthly salary mistakenly entered as a daily rate; E-3 accepts the corrected rate only from July 2. '
        'Residue = July-1 hours × (wrong − corrected hourly rate).', ['F-10'])
REST = ('product', 'Rest-day (out-of-roster) work was never accepted: the sheets were signed before acceptance (our order error) and '
        'after full client approval there is no return route (F-02); the returned July 30 cell stays locked (F-03).', ['F-02', 'F-03'])
LEAVE = ('product', 'Approved leave carries a 0.00 % tier snapshot from the empty A-7 setup (our input error); P-5 offers no cancel/reverse '
         'of an approved request, so the corrected tiers could not be applied.', ['F-05'])
CLASSIFY = {
    ('E04', 'basic_pay'): ('uncertain', 'Monthly identity salary ÷ 248 × (basic 200 h + rest entitlement 38.46 h) = 952.12 is correct for the '
                           'hours the system holds. The 8 h basic shortfall is July 27 (system 0 h vs typed 11 h; roster 8 h) — the '
                           'day has no attendance after the T-6 replacements; cause not established (missing pair after correction?).', ['F-11']),
    ('E04', 'overtime_pay'): ('owner_ruling', 'Rate equals the workbook (salary ÷ 248 × 1.25). Paid 62.75 h vs 67 h: the authorised 67 h ceiling is '
                              'only partly reached because July 27 is empty and July 16 holds 9.75 h vs 11 h (F-11); remaining gap is '
                              'quarter-hour rounding (R-ROUNDING, owner 5 Oct).', ['F-11', 'R-ROUNDING']),
    ('E04', 'rest_day_work_pay'): REST,
    ('E05', 'basic_pay'): ('uncertain', 'Hourly rate equals the workbook (41.0526 ÷ 8 = 1170 ÷ 228). 12.25 h short: July 22 has no attendance '
                           '(system 0 h vs 12 h typed) — not explained by the run evidence. Excess punch time on other days is '
                           'unauthorised OT (R-OT-AUTHORIZATION) and does not offset basic.', ['F-11']),
    ('E12', 'basic_pay'): ('input', JUL1[1] + ' E12 residue 1137.00 − 12 h × 2.3395 = 1108.93; the other −28.07 is July 3 '
                           '(0 h vs 12 h typed: an orphan_out hold left without a pair).', ['F-10', 'F-11']),
    ('E12', 'rest_day_work_pay'): REST,
    ('E18', 'basic_pay'): ('product', 'Rate equals salary ÷ required (945.6 ÷ 204). 58.75 h short: July 2/12/29 (30 h) have no attendance — '
                           'their OUT punches on the Karaj reader stayed unknown_badge because E-4 maps only a device-scoped badge and its '
                           'overlap check refuses the second reader (verified product defect, F-04; PD-133 wants one site-scoped id). '
                           'July 1 and 3 (24 h) are also empty; July 26 holds 1.75 h vs 8 h (F-11).', ['F-04', 'F-11']),
    ('E18', 'overtime_pay'): ('owner_ruling', 'Ruled divergence PD-383/PD-429: system OT = salary ÷ required_hours × 1.25 (5.7941/h) vs the '
                              'workbook ÷ 248 (4.7661/h). Paid 14.25 h of the 21 h authorised (missing days above).', ['PD-383', 'PD-429', 'F-04']),
    ('E18', 'rest_day_work_pay'): REST,
    ('E20', 'basic_pay'): ('owner_ruling', 'Rate equals the workbook; the hours gap is punch time (rounded per day to the quarter-hour, '
                           'FR-ATT-14, R-ROUNDING owner 5 Oct) vs the client\'s typed hours — see day breakdown.', ['R-ROUNDING']),
    ('E20', 'annual_leave_pay'): LEAVE,
    ('E20', 'other_deduction'): ('input', 'The one-off 102 JOD deduction (BM) was not entered. The designed path exists: an A-6 «فئات التسويات» '
                                 'negative category, then a −102 P-7 settlement_component on the open, unfrozen July slip (spec §2.13; '
                                 'components.service.ts). The QA world had no settlement category, and the lane read P-7 as post-payroll only. '
                                 'Orchestrator verification overturns F-09\'s product class.', ['F-09']),
    ('E25', 'basic_pay'): ('owner_ruling', 'Rate equals the workbook; +0.5 h is punch time vs typed hours (R-ROUNDING) — see day breakdown.', ['R-ROUNDING']),
    ('E25', 'annual_leave_pay'): LEAVE,
    ('E37', 'basic_pay'): JUL1,
    ('E39', 'basic_pay'): ('owner_ruling', 'Rate equals the workbook; −0.5 h is punch time vs typed hours (R-ROUNDING) — see day breakdown.', ['R-ROUNDING']),
    ('E39', 'sick_leave_pay'): LEAVE,
    ('E39', 'annual_leave_pay'): LEAVE,
    ('E40', 'basic_pay'): ('product', 'C22 (MM, no fingerprint): manual attendance could not be entered because the approved sheets cannot be '
                           'returned (F-02); 0 h for the month.', ['F-02']),
    ('E40', 'ss_employee'): ('product', 'Consequence of E40\'s 0 attendance (no qualifying days, BR-9a/PD-673) — follows F-02.', ['F-02']),
    ('E40', 'advance_repayment_total'): ('product', 'C15 older-advance recovery: the E-9 opening-balance batch failed to post (HTTP 500 twice), '
                                         'so no plan exists to recover from.', ['F-01']),
    ('E27', 'ss_employee'): ('owner_ruling', 'Ruled divergence: the workbook deducts SS on typed zeros (COUNT includes zeros → net −59.625); '
                             'the written rule (BR-9a, PD-673 qualifying days) deducts nothing with zero attendance. System follows the rule.', ['PD-673', 'R-SOCIAL-SECURITY']),
}
TOTAL_LINES = ('gross', 'total_deductions', 'net')

rows = []
for e in expected['employees']:
    a = e['alias']
    if a not in cohort:
        continue
    lines = {l['line_id']: l for l in e['lines']}
    for lid, l in lines.items():
        if lid in ('income_tax', 'unworked_public_holiday_billing', 'ss_employer_display', 'bank_net',
                   'advance_balance_remaining', 'advance_repayment_current', 'advance_repayment_old',
                   'site_allowance', 'allowance_total', 'salary_difference'):
            continue  # out of scope (tax ruling), billing, informational, or folded into another compared line
        wb = q(l['workbook']['value'] or '0')
        rule_v = l['system_by_written_rule'].get('value')
        rule_v = q(rule_v) if rule_v is not None else None
        sysv = sys_tot[a][lid] if lid in TOTAL_LINES else sys_amt.get(a, {}).get(lid, D('0'))
        sysv = q(sysv)
        diff = sysv - wb
        if abs(diff) <= TOL:
            cls, why, refs = 'match', '', []
        elif lid in TOTAL_LINES:
            cls, why, refs = 'derived', 'Sum of the component differences above.', []
        else:
            cls, why, refs = CLASSIFY.get((a, lid), ('uncertain', 'No classification recorded — needs review.', []))
        if lid == 'basic_pay' and cls not in ('match',):
            dd = [(dt, day_rows.get(a, {}).get(dt, D('0')) - D(c['source_actual_hours']))
                  for dt, c in ((c['date'], c) for c in e['system_calculation']['daily_classification'])]
            small = [x for x in dd if x[1] != 0 and abs(x[1]) <= D('0.25')]
            big = [x for x in dd if abs(x[1]) > D('0.25')]
            why = (why + f" Day breakdown (system − typed): {len(small)} day(s) within ±0.25 h (net {sum((x[1] for x in small), D('0')):+}); "
                   + (', '.join(f"{dt[-2:]} Jul {v:+}" for dt, v in big) or 'no larger day differences') + '.')
        rows.append({
            'alias': a, 'line': lid, 'workbook': str(wb), 'system': str(sysv),
            'written_rule': (str(rule_v) if rule_v is not None else None),
            'diff_vs_workbook': str(q(diff)), 'class': cls, 'explanation': why, 'refs': refs,
            'system_paid_hours': (str(q(D(sys_secs[a][lid]) / 3600)) if lid in sys_secs.get(a, {}) else None),
        })

# July-1 residue for the يوميات F-10 cases (hours × (wrong − corrected hourly rate))
residue = {}
for line in payslips['lines']:
    if line['contract_slip'] == 'sibling' and line['line_kind'] == 'basic' and D(line['amount']) != 0:
        residue[line['alias']] = q(D(line['amount']))

days_out = []
for e in expected['employees']:
    a = e['alias']
    if a not in cohort:
        continue
    ed = {c['date']: D(c['source_actual_hours']) for c in e['system_calculation']['daily_classification']}
    sd = day_rows.get(a, {})
    for dt in sorted(set(ed) | set(sd)):
        w, s = ed.get(dt, D('0')), sd.get(dt, D('0'))
        if w != s:
            kind = 'rounding (≤0.25 h)' if abs(s - w) <= D('0.25') else ('system above typed' if s > w else 'system below typed')
            days_out.append({'alias': a, 'date': dt, 'system_h': str(s), 'typed_h': str(w), 'kind': kind})

summary = {}
for r in rows:
    summary[r['class']] = summary.get(r['class'], 0) + 1
out = {'run_id': payslips['run_id'], 'summary_by_class': summary, 'rows': rows,
       'july1_sibling_basic': {k: str(v) for k, v in residue.items()}, 'attendance_day_differences': days_out}
(RUN / 'compare/comparison.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))

md = ['# Phase D comparison — July 2026 v4 payroll vs verified reference', '',
      f"Run `{payslips['run_id']}` (v4). Amounts JOD, 4 dp. `written_rule` is the reference's system_by_written_rule where it could "
      'be computed from the workbook alone; otherwise blank (depends on UI inputs — the explanation states the rule applied).', '',
      '| Class | Rows |', '|---|---|'] + [f'| {k} | {v} |' for k, v in sorted(summary.items())] + ['',
      '| Alias | Line | Workbook | System | Written rule | Diff | Class | Refs | Explanation |', '|---|---|---|---|---|---|---|---|---|']
for r in rows:
    if r['class'] == 'match':
        continue
    md.append(f"| {r['alias']} | {r['line']} | {r['workbook']} | {r['system']} | {r['written_rule'] or ''} | {r['diff_vs_workbook']} | "
              f"{r['class']} | {', '.join(r['refs'])} | {r['explanation']} |")
md += ['', f"Matching lines: {summary.get('match', 0)} (listed in comparison.json).", '',
       'July 1 sibling-contract basic (F-10 residue source): ' + ', '.join(f'{k} {v}' for k, v in residue.items())]
(RUN / 'compare/comparison.md').write_text('\n'.join(md) + '\n')

dmd = ['# Attendance days where system hours ≠ typed workbook hours', '', '| Alias | Date | System h | Typed h | Kind |', '|---|---|---|---|---|']
dmd += [f"| {d['alias']} | {d['date']} | {d['system_h']} | {d['typed_h']} | {d['kind']} |" for d in days_out]
(RUN / 'compare/attendance-days.md').write_text('\n'.join(dmd) + '\n')
print(json.dumps(summary, ensure_ascii=False))
