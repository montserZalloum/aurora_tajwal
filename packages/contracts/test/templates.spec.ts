import { describe, expect, it } from 'vitest'
import {
  PAY_MODEL_CODES,
  PAY_MODEL_TEMPLATE_SCHEMAS,
  payModelAllOrProrateParameters,
  payModelDailyWageParameters,
  payModelMonthlyParameters,
  payModelParametersFor,
} from '../src/rules/templates/pay_model.js'
import { restProrationParameters } from '../src/rules/templates/rest_proration.js'
import { holidayAllowanceParameters } from '../src/rules/templates/holiday_allowance.js'
import { allowanceProrationParameters } from '../src/rules/templates/allowance_proration.js'
import { ssPolicyParameters } from '../src/rules/templates/ss_policy.js'
import { ssAllocationParameters } from '../src/rules/templates/ss_allocation.js'
import { leavePolicyParameters } from '../src/rules/templates/leave_policy.js'
import { fingerprintExemptPolicyParameters } from '../src/rules/templates/fingerprint_exempt_policy.js'
import { incomeTaxParameters } from '../src/rules/templates/income_tax.js'
import { eosParameters } from '../src/rules/templates/eos.js'
import { otRuleParameters } from '../src/rules/templates/ot_rule.js'
import { restDayMultiplierParameters } from '../src/rules/templates/rest_day_multiplier.js'
import {
  QUEUE_KINDS_BLOCKING_CLOSE,
  queueSlaParameters,
} from '../src/rules/templates/queue_sla.js'
import { TEMPLATE_CURRENT_VERSION } from '../src/rules/templates/index.js'
import {
  QUEUE_KINDS,
  RESOLUTION_KINDS_BY_QUEUE_KIND,
} from '../src/attendance/enums.js'
import { PAYROLL_QUEUE_KINDS } from '../src/payroll/enums.js'
import { BILLING_QUEUE_KINDS } from '../src/billing/enums.js'

/**
 * Versioned rule-template parameter schemas (spec §3, PD-542).
 *
 * Guardrail 1: every parameter of every template carries a default, so `parse({})`
 * yields the shipped value for each. PD-358: a v1 rule's stored parameters must still
 * parse under the current schema (the new keys arrive from their defaults); an unknown key is
 * refused (strictObject). PD-359: `pay_model` has exactly the six codes. All queue kinds have
 * a resolution list, and six kinds block the close after PD-542.
 */

describe('phase 5 · pay_model codes (PD-359)', () => {
  it('has exactly the six documented codes', () => {
    expect([...PAY_MODEL_CODES]).toEqual([
      'monthly',
      'shifts',
      'daily_wage',
      'lump_sum',
      'all_or_prorate',
      'flat_cycle',
    ])
    expect(Object.keys(PAY_MODEL_TEMPLATE_SCHEMAS)).toEqual([...PAY_MODEL_CODES])
  })

  it('monthly is unchanged from phase 0 (PD-359)', () => {
    expect(payModelMonthlyParameters.parse({})).toEqual({
      enabled: true,
      salary: '600.0000',
      denominator_hours_per_day: 8,
    })
    expect(payModelParametersFor('monthly')).toBe(PAY_MODEL_TEMPLATE_SCHEMAS.monthly)
  })

  it('shifts defaults to the basic premium denominator (BR-3)', () => {
    expect(PAY_MODEL_TEMPLATE_SCHEMAS.shifts?.parse({})).toEqual({
      enabled: true,
      premium_denominator_source: 'basic',
      premium_denominator_hours: '0.0000',
    })
  })

  it('daily_wage defaults and refuses a day_divisor outside {8,12,16}', () => {
    expect(payModelDailyWageParameters.parse({})).toEqual({
      enabled: true,
      day_divisor: 8,
      rate_source: 'personal_flat_day',
      fixed_site_rate: '0.0000',
      ratio_numerator: '1.0000',
      ratio_denominator: '1.0000',
      days_param: 27,
      ot_rule_ref: null,
    })
    expect(payModelDailyWageParameters.safeParse({ day_divisor: 9 }).success).toBe(false)
  })

  it('lump_sum, all_or_prorate and flat_cycle defaults', () => {
    expect(PAY_MODEL_TEMPLATE_SCHEMAS.lump_sum?.parse({})).toEqual({
      enabled: true,
      amount: '0.0000',
      year_end_bonus_discretionary: true,
    })
    expect(PAY_MODEL_TEMPLATE_SCHEMAS.all_or_prorate?.parse({})).toEqual({
      enabled: true,
      threshold_hours: '0.0000',
      threshold_source: 'stored',
    })
    expect(PAY_MODEL_TEMPLATE_SCHEMAS.flat_cycle?.parse({})).toEqual({
      enabled: true,
      standard_day_hours: 12,
      daily_rate_source: 'participation_personal_rate',
    })
  })

  it('all_or_prorate.threshold_source defaults to `stored` and refuses anything else (PD-432)', () => {
    // PD-432: `stored` keeps `threshold_hours` as shipped; `pattern` reads the
    // contract's pattern. The enum is closed — a typo is refused, not silently defaulted.
    expect(payModelAllOrProrateParameters.parse({}).threshold_source).toBe('stored')
    expect(payModelAllOrProrateParameters.parse({ threshold_source: 'pattern' }).threshold_source)
      .toBe('pattern')
    expect(payModelAllOrProrateParameters.safeParse({ threshold_source: 'anything' }).success).toBe(false)
  })
})

describe('phase 5 · v2 schemas ship the spec §3 defaults', () => {
  it('rest_day_multiplier v2 selects multiplier by default and keeps the flat JOD/hour option', () => {
    expect(TEMPLATE_CURRENT_VERSION.rest_day_multiplier).toBe(2)
    expect(restDayMultiplierParameters.parse({})).toEqual({
      enabled: true,
      variant: 'multiplier',
      multiplier: '1.5000',
      flat_hourly: '1.0000',
    })
  })

  it('rest_proration', () => {
    expect(restProrationParameters.parse({})).toEqual({
      enabled: true,
      min_qualifying_days: 0,
      weighting: 'weekly',
      partial_week_handling: 'weighted',
      nominal_day_hours: 8,
    })
  })

  it('holiday_allowance', () => {
    expect(holidayAllowanceParameters.parse({})).toEqual({
      enabled: true,
      bonus_multiplier: '1.0000',
      source: 'roster_hours_of_day',
      fixed_hours_per_day: 8,
      denial_cutoff: 0,
      requires_continuity: true,
    })
  })

  it('allowance_proration', () => {
    expect(allowanceProrationParameters.parse({})).toEqual({
      enabled: true,
      denominator: 'pattern_days',
      numerator: 'worked_days',
      rounding_dp: 2,
      cap_percent: '100.0000',
    })
  })

  it('ss_policy', () => {
    expect(ssPolicyParameters.parse({})).toEqual({
      enabled: true,
      min_distinct_days: 16,
      mode: 'by_employment_type',
      day_threshold: 16,
      first_month_threshold: 16,
      threshold_operator: 'gte',
      employee_rate: '0.0750',
      employer_rate: '0.1425',
      pot_source: 'registered_wage',
      // PD-673 §12.3a — the entitled, non-attended states counted for an ATTENDANCE-BASED
      // contract. The default is the EMPTY list on purpose: BR-9b counts `attendance_record`
      // days only, so shipping this key changes no existing SS outcome. A fixed-pay exempt
      // contract is NOT governed by it (§12.3b counts its entitled days unconditionally).
      counted_entitled_states: [],
    })
  })

  it('ss_allocation defaults to primary_contract (spec §3)', () => {
    expect(ssAllocationParameters.parse({})).toEqual({
      enabled: true,
      strategy: 'primary_contract',
      fallback: 'earliest_active_contract',
    })
  })

  it('leave_policy ships the statutory sick tiers', () => {
    const parsed = leavePolicyParameters.parse({})
    expect(parsed.accrual_window).toBe('per_contract_year')
    expect(parsed.sick_carries_over).toBe(false)
    expect(parsed.cap_at_balance).toBe(true)
    expect(parsed.counts_toward_rest_week_by_type).toEqual({
      annual: true,
      sick: true,
      bereavement: true,
      unpaid: false,
    })
    expect(parsed.sick_tiers).toEqual([
      {
        sequence: 1,
        from_day: 1,
        to_day: 14,
        pay_percentage: '100.00',
        condition_kind: 'none',
        evidence_required: false,
      },
      {
        sequence: 2,
        from_day: 15,
        to_day: 28,
        pay_percentage: '100.00',
        condition_kind: 'hospitalised',
        evidence_required: true,
      },
      {
        sequence: 3,
        from_day: 15,
        to_day: 28,
        pay_percentage: '50.00',
        condition_kind: 'medical_committee',
        evidence_required: true,
      },
    ])
  })

  it('fingerprint_exempt_policy', () => {
    expect(fingerprintExemptPolicyParameters.parse({}).policy).toBe('standard')
  })

  it('income_tax keeps the superseded brackets parameter (PD-360)', () => {
    expect(incomeTaxParameters.parse({})).toEqual({
      enabled: true,
      brackets: [],
      applies: true,
      method: 'annualised_monthly',
      bracket_source: 'table',
    })
  })

  it('eos', () => {
    expect(eosParameters.parse({})).toEqual({
      enabled: true,
      months_per_year: 1,
      wage_base: 'last_basic_wage',
      accrue_after_ssc_enrolment: false,
      year_basis: '365.2500',
      enrolled_service_share: '0.0000',
    })
  })

  it('ot_rule keeps the five v1 fields and adds the §2.4 variant', () => {
    expect(otRuleParameters.parse({})).toEqual({
      enabled: true,
      basic_denominator: '1.0000',
      premium_denominator: '1.0000',
      basic_hourly: '1.0000',
      premium_flat_hourly: '1.7500',
      ot_base_includes_allowances: false,
      variant: 'multiplier',
      multiplier: '1.2500',
      base_override: null,
    })
  })
})

describe('phase 5 · v1 parameters parse under the v2 schema (PD-358)', () => {
  it('rest_day_multiplier v1 values still select the original multiplier behavior', () => {
    expect(restDayMultiplierParameters.parse({ enabled: true, multiplier: '1.5000' })).toEqual({
      enabled: true,
      variant: 'multiplier',
      multiplier: '1.5000',
      flat_hourly: '1.0000',
    })
  })

  const v1Cases: Array<[string, { schema: { parse: (v: unknown) => unknown }; v1: Record<string, unknown>; newKey: string }]> = [
    ['rest_proration', { schema: restProrationParameters, v1: { enabled: true, min_qualifying_days: 0, weighting: 'weekly' }, newKey: 'nominal_day_hours' }],
    ['holiday_allowance', { schema: holidayAllowanceParameters, v1: { enabled: true, bonus_multiplier: '1.0000', source: 'roster_hours_of_day' }, newKey: 'denial_cutoff' }],
    ['allowance_proration', { schema: allowanceProrationParameters, v1: { enabled: true, denominator: 'pattern_days', numerator: 'worked_days' }, newKey: 'rounding_dp' }],
    ['ss_policy', { schema: ssPolicyParameters, v1: { enabled: true, min_distinct_days: 16 }, newKey: 'day_threshold' }],
    ['ss_allocation', { schema: ssAllocationParameters, v1: { enabled: true, strategy: 'highest_wage' }, newKey: 'fallback' }],
    ['leave_policy', { schema: leavePolicyParameters, v1: { enabled: true, accrual_window: 'per_contract_year', annual_tiers: [{ from_year: 1, to_year: 5, days: 14 }] }, newKey: 'sick_tiers' }],
    ['fingerprint_exempt_policy', { schema: fingerprintExemptPolicyParameters, v1: { enabled: true, policy: 'standard' }, newKey: 'policy' }],
    ['income_tax', { schema: incomeTaxParameters, v1: { enabled: true, brackets: [{ up_to: '5000.0000', rate: '0.0500' }] }, newKey: 'applies' }],
    ['eos', { schema: eosParameters, v1: { enabled: true, months_per_year: 1, wage_base: 'last_basic_wage', accrue_after_ssc_enrolment: false }, newKey: 'year_basis' }],
    ['ot_rule', { schema: otRuleParameters, v1: { enabled: true, basic_denominator: '1.0000', premium_denominator: '1.0000', basic_hourly: '2.7500', premium_flat_hourly: '2.7500', ot_base_includes_allowances: false }, newKey: 'variant' }],
    ['queue_sla', { schema: queueSlaParameters, v1: { enabled: true, due_after_hours: 48, escalates_to_role: 'department_head', blocks_close: false }, newKey: 'by_kind' }],
  ]

  it.each(v1Cases)('%s: a v1-shaped object parses and gains the new key', (_name, entry) => {
    const parsed = entry.schema.parse(entry.v1) as Record<string, unknown>
    expect(Object.hasOwn(parsed, entry.newKey)).toBe(true)
    // The v1 keys keep their v1 values.
    for (const [key, value] of Object.entries(entry.v1)) {
      expect(parsed[key]).toEqual(value)
    }
  })
})

describe('phase 5 · strict refusal of an unknown parameter', () => {
  it('refuses a key no version declares', () => {
    for (const schema of Object.values(PAY_MODEL_TEMPLATE_SCHEMAS)) {
      expect(schema.safeParse({ not_a_parameter: 1 }).success).toBe(false)
    }
    expect(restProrationParameters.safeParse({ weighting_v2: 'weekly' }).success).toBe(false)
    expect(otRuleParameters.safeParse({ variant_v2: 'multiplier' }).success).toBe(false)
  })
})

describe('queue kinds (PD-542)', () => {
  it('QUEUE_KINDS has 32 entries, including payroll, billing, coverage, and overlap blockers', () => {
    // PD-673 R7 appended segment_conflict; G-93 appends the measured sick-leave/attendance
    // finding. Both are hard close blockers and neither admits a manual resolution.
    expect(QUEUE_KINDS).toHaveLength(32)
    expect([...PAYROLL_QUEUE_KINDS]).toEqual([
      'negative_net',
      'tax_brackets_missing',
      'roster_exceeds_nominal',
      'cycle_window_breach',
      'ss_pot_divergence',
      'advance_reconciliation_gap',
      'sick_leave_attendance_conflict',
    ])
    // Phase 7 (spec §2.2 step 5, §2.7) appended the billing run's two, both non-blocking.
    expect([...BILLING_QUEUE_KINDS]).toEqual(['billing_no_rate', 'billing_correction_choice'])
    expect([...QUEUE_KINDS].slice(-6)).toEqual([
      ...BILLING_QUEUE_KINDS,
      'classification_missing',
      'cross_contract_overlap',
      'segment_conflict',
      'sick_leave_attendance_conflict',
    ])
    expect(RESOLUTION_KINDS_BY_QUEUE_KIND.classification_missing).toEqual(['acknowledged'])
    expect(RESOLUTION_KINDS_BY_QUEUE_KIND.cross_contract_overlap).toEqual(['corrected'])
  })

  it('every queue kind has a resolution list', () => {
    for (const kind of QUEUE_KINDS) {
      const resolutions = RESOLUTION_KINDS_BY_QUEUE_KIND[kind]
      if (kind === 'cross_contract_overlap') {
        expect(resolutions, 'corrected requests the live re-check after repair').toEqual(['corrected'])
      } else if (kind === 'sick_leave_attendance_conflict') {
        expect(resolutions, 'the measured sick conflict has no manual resolution').toEqual([])
      } else {
        expect(resolutions.length, `${kind} admits no resolution`).toBeGreaterThan(0)
      }
    }
  })

  it('eight kinds block the close, and the generated default agrees', () => {
    expect([...QUEUE_KINDS_BLOCKING_CLOSE]).toEqual([
      'unauthorised_overtime',
      'negative_rest_gap',
      'negative_net',
      'tax_brackets_missing',
      'roster_exceeds_nominal',
      'classification_missing',
      'cross_contract_overlap',
      'sick_leave_attendance_conflict',
    ])
    const parsed = queueSlaParameters.parse({})
    const blocking = QUEUE_KINDS.filter((kind) => parsed.by_kind[kind]?.blocks_close === true)
    expect(blocking).toEqual([...QUEUE_KINDS_BLOCKING_CLOSE])
    expect(parsed.by_kind.classification_missing).toEqual({
      escalates_to_role: 'payroll_accountant',
      due_after_hours: 24,
      blocks_close: true,
      notify_role: 'project_manager',
    })
  })

  it('keeps the frozen v2 queue_sla parameter shape separate from v5 defaults', () => {
    expect(TEMPLATE_CURRENT_VERSION.queue_sla).toBe(5)
    const v2Parameters = {
      enabled: true,
      due_after_hours: 48,
      escalates_to_role: 'department_head',
      blocks_close: false,
      by_kind: {
        unauthorised_overtime: { blocks_close: true },
        negative_rest_gap: { blocks_close: true },
        negative_net: { blocks_close: true },
        tax_brackets_missing: { blocks_close: true },
        roster_exceeds_nominal: { blocks_close: true },
      },
    }
    const parsed = queueSlaParameters.parse(v2Parameters)
    expect(parsed.by_kind).toEqual(v2Parameters.by_kind)
    expect(parsed.by_kind.classification_missing).toBeUndefined()
  })
})
