import { writeData, appendJourney } from './AR-lib.mjs'

const trunc4 = (numerator, denominator) => {
  const scaled = BigInt(numerator) * 10_000n / BigInt(denominator)
  return `${scaled / 10_000n}.${String(scaled % 10_000n).padStart(4, '0')}`
}
const priceRational = (rate, totalSecondsNumerator, totalSecondsDenominator) =>
  trunc4(BigInt(rate) * BigInt(totalSecondsNumerator), 248n * 3600n * BigInt(totalSecondsDenominator))
const hoursToSeconds = (value) => Math.round(value * 3600)

const baseline = {
  scope: 'A2 / CEM-D04 / August 2026',
  formula: 'monthly basic = rate ÷ (8 nominal h × 31 calendar days) × (classified basic h + BR-6a paid-rest h + holiday allowance h), truncating money to 4 decimals',
  sources: ['phase-5-payroll/spec.md §2.3', 'phase-5-payroll/spec.md §2.5', 'PRD.md §5.5.2–5.5.3', 'DECISIONS.md PD-593'],
  seq1_reproduction: {
    rate: '468.0000', denominator_hours: 248,
    classified_basic_seconds: hoursToSeconds(183.25),
    roster_seconds: hoursToSeconds(216), gap_seconds: hoursToSeconds(32),
    weekly_worked_available: [{ worked: 5, available: 6 }, { worked: 6, available: 6 }, { worked: 5, available: 6 }, { worked: 4, available: 5 }, { worked: 3, available: 3 }],
    completion_ratio: '23/26',
    paid_rest_exact_hours: '32 × 23/26 = 368/13',
    paid_rest_trace_seconds: Math.floor(hoursToSeconds(32) * 23 / 26),
    holiday_allowance_seconds: hoursToSeconds(8),
  },
  predecessor: {
    live_dates: '[2026-08-01, 2026-08-16)', employed_days: 15, calendar_days: 31,
    rate: '468.0000', nominal_hours: 8, roster_hours: 104, gap_hours: 16,
    week_fragments: [{ worked: 5, available: 6 }, { worked: 6, available: 6 }, { worked: 0, available: 1 }],
    completion_ratio: '11/13', paid_rest_exact_hours: '16 × 11/13 = 176/13',
    paid_rest_trace_seconds: Math.floor(hoursToSeconds(16) * 11 / 13),
    classified_basic_hours: '87.7500', holiday_allowance_hours: '0.0000',
  },
  successor: {
    live_dates: '[2026-08-16, 2026-09-01)', employed_days: 16, calendar_days: 31,
    rate: '520.0000', nominal_hours: 8, roster_hours: 112, gap_hours: 16,
    week_fragments: [{ worked: 5, available: 5 }, { worked: 4, available: 5 }, { worked: 3, available: 3 }],
    completion_ratio: '12/13', paid_rest_exact_hours: '16 × 12/13 = 192/13',
    paid_rest_trace_seconds: Math.floor(hoursToSeconds(16) * 12 / 13),
    classified_basic_hours: '95.5000', holiday_allowance_hours: '8.0000',
  },
}

const seq1SecondsNumerator = (baseline.seq1_reproduction.classified_basic_seconds + baseline.seq1_reproduction.holiday_allowance_seconds) * 26 + hoursToSeconds(32) * 23
const predecessorSecondsNumerator = hoursToSeconds(87.75) * 13 + hoursToSeconds(16) * 11
const successorSecondsNumerator = (hoursToSeconds(95.5) + hoursToSeconds(8)) * 13 + hoursToSeconds(16) * 12
baseline.seq1_reproduction.expected_basic = priceRational(468, seq1SecondsNumerator, 26)
baseline.seq1_reproduction.observed_basic_from_prior_seq1 = '414.3266'
baseline.seq1_reproduction.matches = baseline.seq1_reproduction.expected_basic === baseline.seq1_reproduction.observed_basic_from_prior_seq1
baseline.predecessor.expected_basic = priceRational(468, predecessorSecondsNumerator, 13)
baseline.successor.expected_basic = priceRational(520, successorSecondsNumerator, 13)
baseline.expected_total_basic = trunc4(BigInt(Math.round(Number(baseline.predecessor.expected_basic) * 10_000)) + BigInt(Math.round(Number(baseline.successor.expected_basic) * 10_000)), 10_000n)
baseline.expected_person_deductions = { ss_employee_once_on_primary_successor: '30.8014', income_tax: '0.0000', advances: '0.0000' }
baseline.expected_combined_net = trunc4(BigInt(Math.round(Number(baseline.expected_total_basic) * 10_000)) - 308014n, 10_000n)
baseline.status = 'EXPECTED-COMPUTED-BEFORE-NEW-BUILD-PAYMENT-RUN'

if (!baseline.seq1_reproduction.matches) throw new Error('Independent seq1 reproduction did not match the saved prior result.')
writeData('AR05-A2-independent-expected.json', baseline)
appendJourney('AR05', 'Independent expected value', 'QA executor', 'read-only baseline + PRD/spec/PD rules', 'Compute A2 monthly basic before the e4e84ab0 payment run.', 'Reproduce seq 1 and derive each contract-period from live dates, roster hours, weekly ratio, holiday allowance, and 4dp truncation.', `Seq 1 reproduces at ${baseline.seq1_reproduction.expected_basic}; expected predecessor=${baseline.predecessor.expected_basic}; successor=${baseline.successor.expected_basic}; combined basic=${baseline.expected_total_basic}; expected combined net=${baseline.expected_combined_net}.`, '../data/AR05-A2-independent-expected.json', 'PASS')
console.log(JSON.stringify(baseline, null, 2))
