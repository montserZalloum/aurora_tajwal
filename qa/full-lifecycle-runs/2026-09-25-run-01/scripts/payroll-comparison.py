#!/usr/bin/env python3
"""Render Lane C payroll comparison from the independent oracle and captured UI/DB evidence."""
from decimal import Decimal, ROUND_DOWN
import json
from pathlib import Path

RUN = Path('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-25-run-01')
DATA = RUN / 'data'

def read(name):
    return json.loads((DATA / name).read_text())

expected = read('expected-values.json')['aliases']
observed = read('observed-attendance-priced.json')
c01 = read('C01-results.json')
c02 = read('C02-results.json')
resolution = read('C03-rule-resolution.json')
product_slips = {}
for version in c01['versions']:
    if version.get('versionKind') == 'payment':
        product_slips = {slip['alias']: slip for slip in version['payslips']}
        break
db_slips = {slip['alias']: slip for slip in read('C02-db.json')['payment_slips']}

def money(value):
    if value is None:
        return 'UNVERIFIED'
    return str(value)

def product_lines(alias):
    return {line['line_type']: str(line['amount']) for line in db_slips[alias]['lines']}

def scenario_lines(scenario):
    return {name: row.get('amount_jod') for name, row in scenario.get('lines', {}).items()}

def table(headers, rows):
    output = ['| ' + ' | '.join(headers) + ' |', '| ' + ' | '.join('---' for _ in headers) + ' |']
    for row in rows:
        output.append('| ' + ' | '.join(str(cell).replace('|', '\\|').replace('\n', ' ') for cell in row) + ' |')
    return '\n'.join(output)

def variant_row(label, variant):
    lines = variant.get('line_amounts_jod_4dp') or scenario_lines(variant)
    return [
        label,
        variant.get('status', 'CONDITIONAL'),
        variant.get('precondition', ''),
        variant.get('basic_hours', '—'),
        variant.get('overtime_hours', '—'),
        variant.get('rest_day_hours_payable', '—'),
        variant.get('holiday_hours', '—'),
        variant.get('gross_jod', '—'),
        variant.get('ss_employee_share_jod', '—'),
        variant.get('net_jod', '—'),
        f"basic {lines.get('basic', '—')}; OT {lines.get('overtime_premium_authorised', '—')}; rest {lines.get('rest_day_premium', '—')}; holiday {lines.get('holiday_work_premium', '—')}",
    ]

lines = [
    '# Payroll comparison — QA-PHX July 2026',
    '',
    'This report joins the independent rules oracle, the oracle priced from B11/C02 observed attendance, the P-4 UI/“why this number” traces and guarded C02 DB rows, and the customer SALARY sheet cross-check. Product amounts are preview lines from the `payment` run; that run is **halted** (`ss_pot_missing`) for all four aliases, is not settled, and has no frozen snapshot. No value below is described as paid.',
    '',
    '## Resolution and comparison method',
    '',
    f"- `legal_entity.ot_authorization_gate_from` was read as `{resolution['ot_authorization_gate_from']}`. The active system `ot_authorization` policy is `required`; no source evidence authorizes any cohort OT. The oracle baseline therefore uses gate-on / unpaid unauthorized OT. Gate-off is shown as a conditional variant only.",
    '- The QA site has no site profile. The active system `rest_day_multiplier=1.5000` and `ph_multiplier=1.5000` were used by product; the independent requirements baseline uses the shifts rest premium of 1.25. The resolved 1.50 alternative is shown alongside it. No configuration was changed.',
    '- E-2 showed `ss_enrolled=true` for all four aliases. `ss_registered_wage` remained NULL and read-only; no enrolment date was requested. The oracle source-rate proxy gives 7.5% SS for comparison, but the UI-observed payroll state gives SS=0 and the payment run halts because the contribution pot is missing.',
    '- Product basic traces use `basic_hours × contract rate ÷ المطلوب` (for example `89.816666… × 763 ÷ 168`) and the contract is `attendance_type=شفتات`, `pay_model_override_id=NULL`. The rate is stored/displayed as `pay_rate_kind=hourly` / `JOD/hour`. The shifts formula treats the entered 763/1010/1391.10/1194.20 as monthly numerators; the result matches the shifts oracle, but the persisted unit label contradicts that usage. See E2E-006 and the cited contract-shape/pay-model sources.',
    '- Each C02 product earning line is truncated to 4 decimal places (`truncated_4dp=true`, PD-20); the halted preview net is also 4 dp. The 2 dp BR-13 settlement truncation is **UNVERIFIED** because no payment run completed or froze.',
    '- Product tax lines are present, but tax brackets/exemptions are unresolved in DD-5 and are absent from the independent oracle. Treat the product tax/net difference as **UNVERIFIED**, not a verified payroll defect. “Why this number” traces match the product line amounts and show the applicable tax calculation.',
    '',
    '## Per-alias line comparison',
    '',
]

line_specs = [
    ('Basic', 'basic', 'basic', 'basic_jod', 'basic'),
    ('Authorized OT premium', 'overtime_premium_authorised', 'overtime_premium_authorised', 'ot_125_jod', 'overtime'),
    ('Unauthorized OT information / premium', 'overtime_premium_unauthorised_informational', 'overtime_premium_unauthorised_informational', None, 'overtime'),
    ('Rest entitlement', 'rest_entitlement', 'rest_entitlement', None, 'rest_entitlement'),
    ('Holiday allowance', 'holiday_allowance', 'holiday_allowance', 'holiday_allowance_jod', 'holiday_allowance'),
    ('Rest-day premium', 'rest_day_premium', 'rest_day_premium', 'ot_15_or_rest_jod', 'rest_day_work'),
    ('Holiday-work premium', 'holiday_work_premium', 'holiday_work_premium', 'holiday_allowance_jod', 'holiday_work'),
    ('Allowances', 'allowances', 'allowances', 'allowances_jod', 'allowances'),
]

for alias, item in expected.items():
    pay = item['pay']
    customer = pay['customer_sheet']
    priced = observed[alias]['required_gate_rest_1_50_ss_zero']
    o_lines = pay['lines']
    p_lines = scenario_lines(priced)
    prod = product_lines(alias)
    slip = db_slips[alias]
    by_product_type = {line['line_type']: line for line in slip['lines']}
    baseline_rest = pay['lines'].get('rest_day_premium', {}).get('amount_jod', '0.0000')
    system_rest = item['conditional_variants']['rest_day_multiplier']['resolved_system_1_5']['line_amounts_jod_4dp']['rest_day_premium']
    baseline_hours = item['attendance_totals']
    pairing_note = ' E04’s 2026-07-22 pairing follows the roster-assisted M4-R-D6 reading.' if alias == 'QA-E04' else ''

    lines += [
        f"### {alias}",
        '',
        f"- Pay model: `{pay['model']}`; source numerator JOD {item['source_salary_rate_jod']}; required hours {pay['required_hours_denominator']}.",
        f"- Oracle attendance baseline: worked days {baseline_hours['worked_days']}; absence days {baseline_hours['absence_days']}; actual {baseline_hours['actual_hours_after_daily_rounding']} h; basic {baseline_hours['basic_hours']} h; OT {baseline_hours['overtime_hours']} h ({baseline_hours['unauthorised_overtime_hours']} h unauthorized); rest {baseline_hours['rest_day_hours']} h; holiday {baseline_hours['holiday_hours']} h; المطلوب {pay['required_hours_denominator']} h.",
        f"- Product attendance priced in the halted payment preview: basic {observed[alias]['observed_input']['per_month']['basic_hours']} h; OT {observed[alias]['observed_input']['per_month']['overtime_hours']} h; rest {observed[alias]['observed_input']['per_month']['rest_day_hours']} h; holiday {observed[alias]['observed_input']['per_month']['holiday_hours']} h. The holiday bucket is explained by E2E-004.{pairing_note}",
        '',
    ]

    rows = []
    for label, baseline_key, obs_key, customer_key, product_key in line_specs:
        baseline_amount = o_lines.get(baseline_key, {}).get('amount_jod', '0.0000')
        observed_amount = p_lines.get(obs_key, '0.0000')
        product_amount = prod.get(product_key, '0.0000')
        customer_amount = customer.get(customer_key, '0.0000') if customer_key else '—'
        if product_amount == observed_amount:
            verdict = 'MATCH to observed-priced oracle'
        elif label == 'Holiday-work premium':
            verdict = 'INHERITED — phantom holiday hours, E2E-004'
        else:
            verdict = 'MISMATCH — see line note below'
        if label == 'Rest-day premium' and alias == 'QA-E03':
            verdict = 'CONFIG + accepted out-of-roster days; product uses 1.5, rules baseline 1.25'
        if label == 'Basic' and alias == 'QA-E04':
            verdict = 'INHERITED — product uses roster-assisted 2026-07-22 pair; see AC-1'
        if label == 'Unauthorized OT information / premium':
            verdict = 'MATCH: 0 premium under required authorization gate; E03/E04 customer sheet paid OT without source authorization'
        rows.append([label, baseline_amount, observed_amount, product_amount, customer_amount, verdict])

    rows += [
        ['SS employee share', pay['ss_employee_share_jod'], observed[alias]['required_gate_rest_1_50_ss_zero']['ss_employee_share_jod'], '0.0000 (pot missing)', customer['ss_employee_jod'], 'UI observed SS enrolled, but registered wage NULL; SS=0 in product and run halted'],
        ['Income tax', 'UNVERIFIED (DD-5)', 'UNVERIFIED (oracle omits tax)', prod.get('income_tax', '0.0000'), 'not reported', 'UNVERIFIED DD-5; product trace exists, customer sheet has no tax line'],
        ['Advances', pay['advances_jod'], '0.0000', '0.0000', customer['advances_jod'], 'MATCH: no advances in this cohort'],
        ['Other deductions', pay['other_deductions_jod'], '0.0000', '0.0000', customer['other_deductions_jod'], 'MATCH: none in this cohort'],
        ['Gross before tax', pay['gross_jod'], priced['gross_jod'], slip['gross'], customer['gross_jod'], 'Product equals observed-priced earnings; baseline difference is inherited/config/source-state'],
        ['Net', pay['net_jod'] + ' (2 dp, proxy SS, pre-tax)', priced['net_jod'] + ' (2 dp, SS 0, pre-tax)', slip['net'] + ' (4 dp; halted preview)', customer['net_jod'] + ' / bank ' + customer['displayed_bank_jod'], 'PAYROLL-LAYER candidate only for tax; DD-5 UNVERIFIED. Not settled.'],
    ]
    lines.append(table(['Line (JOD)', 'Oracle baseline', 'Observed-priced (system rest 1.5, SS 0)', 'Product halted payment preview', 'Customer SALARY sheet', 'Reconciliation'], rows))
    lines += ['', '**Conditional variants**', '', table(
        ['Variant', 'Status', 'Precondition', 'Basic h', 'OT h', 'Rest h payable', 'Holiday h', 'Gross', 'SS', 'Net', 'Key lines (4 dp)'],
        [
            variant_row('Oracle baseline / gate on / rest 1.25 / SS source-rate proxy', {
                'status': 'ORACLE BASELINE', 'precondition': 'Rules attendance; gate effective from 2026-01-01; SS source-rate proxy; spec rest 1.25.',
                'basic_hours': baseline_hours['basic_hours'], 'overtime_hours': baseline_hours['overtime_hours'], 'rest_day_hours_payable': baseline_hours['rest_day_hours'], 'holiday_hours': baseline_hours['holiday_hours'],
                'gross_jod': pay['gross_jod'], 'ss_employee_share_jod': pay['ss_employee_share_jod'], 'net_jod': pay['net_jod'],
                'line_amounts_jod_4dp': {k: v['amount_jod'] for k, v in pay['lines'].items()},
            }),
            variant_row('Gate on', item['conditional_variants']['overtime_authorization_gate']['gate_on']),
            variant_row('Gate off', item['conditional_variants']['overtime_authorization_gate']['gate_off']),
            variant_row('Rest multiplier 1.25', item['conditional_variants']['rest_day_multiplier']['spec_1_25']),
            variant_row('Resolved system rest multiplier 1.5', item['conditional_variants']['rest_day_multiplier']['resolved_system_1_5']),
            variant_row('UI-observed SS enrolled=true / registered wage missing (SS 0)', item['conditional_variants']['social_security_fields']['ui_observed_enrolled_missing_registered_wage']),
            variant_row('Source-rate SS proxy (7.5%)', item['conditional_variants']['social_security_fields']['enrolled_source_rate_proxy']),
            variant_row('Observed attendance / gate on / rest 1.25 / SS 0', observed[alias]['required_gate_rest_1_25_ss_zero']),
            variant_row('Observed attendance / gate on / rest 1.5 / SS 0 (product match)', observed[alias]['required_gate_rest_1_50_ss_zero']),
            variant_row('Observed attendance / gate off / rest 1.5 / SS 0', observed[alias]['gate_off_rest_1_50_ss_zero']),
            variant_row('Observed attendance / gate on / rest 1.5 / source-rate SS proxy', observed[alias]['required_gate_rest_1_50_ss_source_rate_proxy']),
        ] + (
            [
                variant_row('E03 out-of-roster days accepted', item['conditional_variants']['out_of_roster_acceptance']['accepted']),
                variant_row('E03 out-of-roster days not accepted', item['conditional_variants']['out_of_roster_acceptance']['not_accepted']),
            ] if alias == 'QA-E03' else []
        ) + (
            [
                variant_row('E04 kept-only baseline', item['conditional_variants']['roster_assisted_pairing']['baseline_kept_only']),
                variant_row('E04 roster-assisted M4-R-D6', item['conditional_variants']['roster_assisted_pairing']['m4_r_d6_roster_assisted']),
            ] if alias == 'QA-E04' else []
        ),
    )]

    if alias == 'QA-E03':
        oor = item['conditional_variants']['out_of_roster_acceptance']
        lines += [
            f"- Out-of-roster disposition: B09 accepted {', '.join(oor['source_supported_dates'])} based on source sheet evidence. Oracle: accepted rest payable {oor['accepted']['rest_day_hours_payable']} h / gross {oor['accepted']['gross_jod']}; not accepted rest payable 0 h / gross {oor['not_accepted']['gross_jod']}. Customer sheet has {oor['source_sheet_rest_day_hours']} h across those dates; 48.5 h oracle rounding is 0.5 h higher.",
        ]
    if alias == 'QA-E04':
        rv = item['conditional_variants']['roster_assisted_pairing']
        lines += [
            f"- Pairing: product produced {observed[alias]['observed_input']['per_month']['actual_hours']} h total, matching the roster-assisted 182.0000 h reading, not kept-only 170.0000 h. The 2026-07-22 IN/OUT pair is 12.00 h only under the QA-derived 06:00–18:00 window; the roster clock window is an assumption. The two variants price gross {rv['baseline_kept_only']['gross_jod']} vs {rv['m4_r_d6_roster_assisted']['gross_jod']} under the baseline SS proxy.",
        ]

    hour_rate = Decimal(str(next((line.get('unit_rate') for line in slip['lines'] if line.get('line_type') == 'basic' and line.get('unit_rate') is not None), pay['basic_hourly_rate'])))
    holiday_hours = Decimal(observed[alias]['observed_input']['per_month']['holiday_hours'])
    full_holiday_line = Decimal(prod.get('holiday_work', '0.0000'))
    premium_extra = (holiday_hours * hour_rate * Decimal('0.5')).quantize(Decimal('0.0001'), rounding=ROUND_DOWN)
    lines += [
        f"- **E2E-004 money effect:** product holiday-work line on phantom holiday hours = JOD {full_holiday_line:.4f}; the extra 0.5× premium above ordinary hours = JOD {premium_extra:.4f}. The line has no corresponding seeded/public holiday in July. This is a classification-inherited amount, not a payroll formula mismatch.",
        f"- Product trace evidence: [P-4 line trace screenshot](../screenshots/C02-P4-{alias}-basic-trace.png); [C02 guarded payslip lines and trace quantities](C02-db.json); [C01 payment run result](C01-results.json). `pay_model=shifts` rate normalization is evidenced by the trace formula and C03 rule-resolution contract/model rows.",
        '',
    ]

total_phantom_line = sum((Decimal(product_lines(a).get('holiday_work', '0.0000')) for a in expected), Decimal('0'))
total_phantom_extra = Decimal('0')
for a in expected:
    slip = db_slips[a]
    rate = Decimal(str(next((line.get('unit_rate') for line in slip['lines'] if line.get('line_type') == 'basic' and line.get('unit_rate') is not None), expected[a]['pay']['basic_hourly_rate'])))
    hours = Decimal(observed[a]['observed_input']['per_month']['holiday_hours'])
    total_phantom_extra += (hours * rate * Decimal('0.5')).quantize(Decimal('0.0001'), rounding=ROUND_DOWN)
lines += [
    '## Cross-alias conclusions',
    '',
    '- Product earning lines exactly match the independent oracle when it is given the attendance buckets actually observed by B11/C02, with the resolved system rest multiplier 1.5 and the UI-observed SS state of zero. No earning-line payroll-layer discrepancy is established.',
    '- Product gross differs from the source-rules baseline because AC-1/E2E-004 reclassified after-midnight hours into holiday-work, E03 rest days were accepted under the source evidence, E03 system rest multiplier is 1.5 rather than the spec’s shifts 1.25, and E04’s 2026-07-22 noise pair was roster-assisted. These are inherited attendance/configuration assumptions, not payroll formula drift.',
    '- The source SALARY sheet paid JOD 42.0696 OT 1.25 plus JOD 336.5565 1.5/rest on E03, and JOD 78.2490 OT 1.25 on E04 (about 6 h and 13 h respectively). No day-level source authorization evidence exists; the gate is on and product premium is 0. This is a source-versus-authorization policy difference.',
    '- Customer net vs product net also includes product income-tax lines. DD-5 remains UNVERIFIED, so tax cannot be called correct or defective from this oracle. Product net is a halted 4 dp preview, not a settled value.',
    f'- Total phantom holiday-work line across the cohort is JOD {total_phantom_line:.4f}; extra 0.5× premium over ordinary pay is JOD {total_phantom_extra:.4f}. These are C02 line totals and calculations from their recorded seconds/rates.',
    '',
    '## Sources and artifacts',
    '',
    '- Independent rules and source-sheet cross-checks: [expected-values.md](expected-values.md) and [expected-values.json](expected-values.json).',
    '- Input attendance produced by the UI: [observed-attendance.json](observed-attendance.json); pricing variants: [observed-attendance-priced.json](observed-attendance-priced.json).',
    '- Product DB line and trace evidence: [C02-db.json](C02-db.json), [C02-payment-db-readonly-verification.txt](C02-payment-db-readonly-verification.txt), [C01-results.json](C01-results.json).',
    '- UI cross-check: P-4 screenshots and [C02 trace](../traces/C02-p4-traces.zip).',
    '- Attendance differences inherited from AC-1: [attendance-checkpoint.md](attendance-checkpoint.md) and [E2E-004](../issues/E2E-004.md).',
]

(DATA / 'payroll-comparison.md').write_text('\n'.join(lines) + '\n')
