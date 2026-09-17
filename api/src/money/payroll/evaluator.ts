import { ContinuityViolation, Dec, Money, type DecimalValue, type ResolutionTraceStep } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { EvaluatedContract, EvaluatedLine, PayModelEvaluationInput, PayrollEvaluator } from './index.js'
import { payModelPricerFor } from './templates/pay-model/index.js'
import { buildPremiumLines } from './templates/premiums.js'
import { toPayslipLines } from './templates/line-builder.js'
import { holidayAllowanceSeconds, entitledRational, minimal, stated4 } from './templates/pay-model/common.js'

/**
 * T06's `PayrollEvaluator` (spec §2.3-§2.4, PD-363).
 *
 * PURE OVER ITS INPUT except for the rule resolution the run already performed: every
 * value a formula reads is a field on `PayModelEvaluationInput` (PD-363 — the run reads,
 * the pricer prices, the run writes). The phase-5 derived inputs (`restEntitlementSeconds`,
 * `holidayAllowanceSeconds`) are T07's outputs the run hands in; this evaluator never
 * calls T07.
 *
 * The identity (INV-1) is re-checked here because a rollup whose buckets do not sum to
 * actual is a HALT, never a repair.
 */
export function createPayrollEvaluator(): PayrollEvaluator {
  return {
    async evaluate(input: PayModelEvaluationInput, _ctx: WriteContext): Promise<EvaluatedContract> {
      const bucketSum =
        input.basicSeconds + input.overtimeSeconds + input.restDaySeconds + input.holidaySeconds
      if (bucketSum !== input.actualSeconds) {
        throw new ContinuityViolation({
          subject: {
            employmentContractId: input.employmentContractId,
            personId: input.personId,
            periodRef: input.periodRef,
          },
          reason:
            `INV-1: basic + overtime + rest_day + holiday = ${bucketSum}s but actual = ` +
            `${input.actualSeconds}s — the classification identity is broken`,
        })
      }
      if (input.authorisedOvertimeSeconds + input.unauthorisedOvertimeSeconds !== input.overtimeSeconds) {
        throw new ContinuityViolation({
          subject: {
            employmentContractId: input.employmentContractId,
            personId: input.personId,
            periodRef: input.periodRef,
          },
          reason:
            `INV-1: authorised + unauthorised = ` +
            `${input.authorisedOvertimeSeconds + input.unauthorisedOvertimeSeconds}s but overtime = ` +
            `${input.overtimeSeconds}s`,
        })
      }

      const source = `employment_contract#${input.employmentContractId}`
      const salary = Money.of(input.payRate).value
      const rest = entitledRational(input)
      const restHours = rest.numerator.div(rest.denominator).div(3600)
      const holidayHours = holidayAllowanceSeconds(input).div(3600)
      const basicHours = new Dec(input.basicSeconds).div(3600)

      if (input.fingerprintExempt) {
        const built = toPayslipLines([
          {
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: input.basicSeconds,
            quantity: null,
            unitRate: null,
            exactAmount: salary.toString(),
            ruleId: input.ruleId,
            sequence: 0,
          },
        ])
        return {
          lines: built,
          trace: [
            payModelStep(input),
            {
              kind: 'input',
              label: 'hours',
              value: stated4(basicHours),
              from: 'documentary (fingerprint_exempt_policy.fixed_salary_no_premiums)',
            },
            {
              kind: 'formula',
              label: 'formula',
              expr: `${minimal(salary)} (fixed salary, hours documentary)`,
              value: built[0]?.amount ?? '0.0000',
              from: 'fingerprint_exempt_policy.fixed_salary_no_premiums: basic = salary',
              unit: 'money',
            },
            roundingStep(built[0]?.amount ?? '0.0000'),
            overrideStep(),
          ],
        }
      }

      const pricer = payModelPricerFor(input.templateCode)
      const priced: EvaluatedLine[] = [...pricer.price(input), ...buildPremiumLines(input)]
      const built = toPayslipLines(priced)
      const basicLine = built.find((entry) => entry.lineType === 'basic')
      const basicAmount = basicLine?.amount ?? '0.0000'

      const steps: ResolutionTraceStep[] = [
        payModelStep(input),
        {
          kind: 'parameter',
          label: 'calendar_days',
          value: String(input.calendarDays),
          from: 'computed(period)',
        },
        {
          kind: 'parameter',
          label: 'employed_days',
          value: String(input.employedDays),
          from: `${source} live for ${input.employedDays} of ${input.calendarDays} days`,
        },
        {
          kind: 'parameter',
          label: 'salary',
          value: stated4(salary),
          from: source,
          unit: 'money',
        },
        {
          kind: 'input',
          label: 'basic_hours',
          value: stated4(basicHours),
          from: 'day_classification rollup (phase 4)',
        },
        {
          kind: 'input',
          label: 'rest_entitlement',
          value: stated4(restHours),
          from: restFrom(input),
        },
        {
          kind: 'input',
          label: 'holiday_allowance',
          value: stated4(holidayHours),
          from:
            "BR-8 + FR-FRI-11: this contract's holiday calendar recognises no PH inside " +
            'the period. NOT an assertion that the month has none.',
        },
        {
          kind: 'input',
          label: 'authorised_overtime_hours',
          value: stated4(new Dec(input.authorisedOvertimeSeconds).div(3600)),
          from: 'FR-ATT-6: the authorised out-of-roster hours this period',
        },
        ...(input.authorisationGateOff && input.unauthorisedOvertimeSeconds > 0
          ? [
              {
                kind: 'input' as const,
                label: 'authorisation_gate',
                value: 'off',
                from: 'gate: off (historical) — the unauthorised seconds are priced as authorised (PD-13)',
              },
            ]
          : []),
        {
          kind: 'formula',
          label: 'formula',
          expr: formulaExpr(input, salary, basicHours, restHours, holidayHours),
          value: basicAmount,
          from: `${input.templateCode} (spec §2.3): computed at full precision, cut once at the end`,
          unit: 'money',
        },
        roundingStep(basicAmount),
        overrideStep(),
      ]

      return { lines: built, trace: steps }
    },
  }
}

function payModelStep(input: PayModelEvaluationInput): ResolutionTraceStep {
  return {
    kind: 'pay_model',
    label: 'pay_model',
    from: input.resolutionFrom ?? 'scope=system',
    ...(input.ruleId ? { ruleId: input.ruleId } : {}),
    ruleSetVersion: input.ruleSetVersion,
    templateCode: input.templateCode,
  }
}

function roundingStep(value: string): ResolutionTraceStep {
  return {
    kind: 'rounding',
    label: 'line_amount',
    value,
    from: 'INV-6: the line truncates to its NUMERIC(18,4) scale — toward zero, never rounding',
    unit: 'money',
  }
}

function overrideStep(): ResolutionTraceStep {
  return {
    kind: 'override',
    label: 'override',
    value: 'false',
    from: 'no override applied — none proposed for this subject and period',
  }
}

function restFrom(input: PayModelEvaluationInput): string {
  const detail = input.restEntitlementDetail
  if (detail && typeof detail === 'object') {
    const from = (detail as { from?: unknown }).from
    if (typeof from === 'string' && from.length > 0) return from
  }
  return 'BR-6a rest proration (phase 5, per contract)'
}

function formulaExpr(
  input: PayModelEvaluationInput,
  salary: DecimalValue,
  basicHours: DecimalValue,
  restHours: DecimalValue,
  holidayHours: DecimalValue,
): string {
  switch (input.templateCode) {
    case 'monthly': {
      const parameters = input.parameters as { denominator_hours_per_day?: unknown }
      const nominal = parameters.denominator_hours_per_day ?? 8
      return (
        `${minimal(salary)} ÷ (${nominal} × ${input.calendarDays}) × ` +
        `(${minimal(basicHours)} + ${minimal(restHours)} + ${minimal(holidayHours)})`
      )
    }
    case 'shifts':
      return `${minimal(new Dec(input.basicSeconds).div(3600))} × ${minimal(salary)} ÷ ${minimal(
        new Dec(input.requiredSeconds).div(3600),
      )}`
    default:
      return `${input.templateCode}: ${minimal(basicHours)} h (+ ${minimal(restHours)} rest + ${minimal(
        holidayHours,
      )} holiday)`
  }
}
