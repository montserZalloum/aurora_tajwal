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
      let basicHours = new Dec(input.basicSeconds).div(3600)

      if (input.fingerprintExempt) {
        // PD-673 §12.2 items 2 and 3 — the fixed salary is the CONTRACT's monthly pay, so
        // it is measured against the period's calendar days and the days the contract was
        // actually live in it. A hire on the 20th of a 31-day month on 600 is paid
        // 600 × 12/31, exactly as the `شهري` path measures employment
        // (`inputs.ts:652`'s `employedDays` — PD-436/PD-39, the same half-open window the
        // rostering walk uses) instead of a full month's 600 for twelve days of work.
        //
        // UNPAID LEAVE DEDUCTS FROM THE SAME DENOMINATOR (§12.2 item 3), which is why it
        // is one expression and not two adjustments: paid leave is inside the salary, so
        // the only day that must come off is one whose tier pays 0 %. The monthly path
        // reaches the same answer for free (an unpaid day carries no basic seconds, so
        // `basic` shrinks); a fixed salary does not shrink by itself.
        //
        // ONE division, at full precision (BR-7/PD-380), for the same reason the monthly
        // pricer has it: a full month must land on exactly `600.0000` and never 599.9999.
        const unpaidLeaveDays = input.fixedPayUnpaidLeaveDays ?? 0
        const paidEmployedDays = Math.max(0, input.employedDays - unpaidLeaveDays)
        const prorated = input.calendarDays > 0
          ? salary.mul(new Dec(paidEmployedDays)).div(new Dec(input.calendarDays))
          : salary
        const proratedExact = prorated.toString()
        const built = toPayslipLines([
          {
            lineType: 'basic',
            hourClass: 'basic',
            quantitySeconds: input.basicSeconds,
            quantity: null,
            unitRate: null,
            exactAmount: proratedExact,
            ruleId: input.ruleId,
            sequence: 0,
          },
        ])
        const fullMonth = paidEmployedDays === input.calendarDays && unpaidLeaveDays === 0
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
              label: 'unpaid_leave_days',
              value: String(unpaidLeaveDays),
              from: 'kernel/leave/tier-pct.ts: a leave day whose tier pays 0 %',
            },
            {
              kind: 'formula',
              label: 'formula',
              expr: fullMonth
                ? `${minimal(salary)} (fixed salary, hours documentary)`
                : `${minimal(salary)} × ${paidEmployedDays}/${input.calendarDays} ` +
                  `(employed ${input.employedDays} − unpaid leave ${unpaidLeaveDays})`,
              value: built[0]?.amount ?? '0.0000',
              from: 'fingerprint_exempt_policy.fixed_salary_no_premiums: ' +
                'basic = salary prorated over the days the contract was live and paid for',
              unit: 'money',
            },
            roundingStep(built[0]?.amount ?? '0.0000'),
            overrideStep(),
          ],
        }
      }

      // PD-562 (26 Sep 2026, RE-010) — a multi-window contract-period (its days resolved
      // more than one rule set — see `PayModelEvaluationInput.premiumWindows`) prices its
      // `ot_rule`/`rest_day_multiplier`/`ph_multiplier` premiums PER WINDOW, each at that
      // window's own rule; the common single-window case is the UNCHANGED path below
      // (PD-407's `foldUnpricedWork` + one `buildPremiumLines` call).
      const multiWindow = (input.premiumWindows?.length ?? 0) > 0
      let folded: PayModelEvaluationInput
      let foldSteps: ResolutionTraceStep[]
      let windowPremiumLines: EvaluatedLine[] = []
      let windowSteps: ResolutionTraceStep[] = []
      if (multiWindow) {
        const priced = priceMultiWindowPremiums(input)
        windowPremiumLines = priced.lines
        windowSteps = priced.steps
        folded =
          priced.additionalBasicSeconds > 0
            ? { ...input, basicSeconds: input.basicSeconds + priced.additionalBasicSeconds }
            : input
        foldSteps = []
      } else {
        // PD-407 (P5-FIX-06): worked holiday/rest hours no rule prices as a premium are
        // BASIC hours — the day's kind stays phase 4's, the hours are never silently unpaid.
        const unpriced = foldUnpricedWork(input)
        folded = unpriced.input
        foldSteps = unpriced.steps
      }
      const pricer = payModelPricerFor(folded.templateCode)
      const priced: EvaluatedLine[] = multiWindow
        ? [...pricer.price(folded), ...windowPremiumLines]
        : [...pricer.price(folded), ...buildPremiumLines(folded)]
      const built = toPayslipLines(priced)
      basicHours = new Dec(folded.basicSeconds).div(3600)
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
        ...foldSteps,
        ...windowSteps,
        // A pricer may carry its own trace steps on a line (BR-20's flat_cycle names the
        // overtime hours it priced at the plain rate); they ride the contract trace here.
        ...priced.flatMap((entry) => entry.trace ?? []),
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
          expr: formulaExpr(folded, salary, basicHours, restHours, holidayHours),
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

/**
 * PD-407: a `holiday_work` line needs a `ph_multiplier`, a `rest_day_work` line a
 * `rest_day_multiplier` (spec §2.4); where the resolved rules carry neither (GAS, the
 * cementra daily sites, tadamon — spec §6.5 «none»), the hours were still worked and the
 * files count them in the basic column. The fold moves the seconds into `basicSeconds`
 * for PRICING only — the classification row keeps the day's kind — and the trace says so.
 */
function foldUnpricedWork(input: PayModelEvaluationInput): {
  input: PayModelEvaluationInput
  steps: ResolutionTraceStep[]
} {
  const steps: ResolutionTraceStep[] = []
  let basicSeconds = input.basicSeconds
  let holidaySeconds = input.holidaySeconds
  let restDaySeconds = input.restDaySeconds
  if (input.phMultiplier === null && holidaySeconds > 0) {
    basicSeconds += holidaySeconds
    steps.push({
      kind: 'input',
      label: 'holiday_hours_as_basic',
      value: stated4(new Dec(holidaySeconds).div(3600)),
      from: 'PD-407: no ph_multiplier rule resolves for this contract — the worked holiday hours are priced as basic hours',
    })
    holidaySeconds = 0
  }
  if (input.restDayMultiplier === null && input.restDayFlatHourly == null && restDaySeconds > 0) {
    basicSeconds += restDaySeconds
    steps.push({
      kind: 'input',
      label: 'rest_day_hours_as_basic',
      value: stated4(new Dec(restDaySeconds).div(3600)),
      from: 'PD-407: no rest_day_multiplier rule resolves for this contract — the worked rest-day hours are priced as basic hours',
    })
    restDaySeconds = 0
  }
  if (steps.length === 0) return { input, steps }
  return { input: { ...input, basicSeconds, holidaySeconds, restDaySeconds }, steps }
}

/**
 * PD-562 (26 Sep 2026, RE-010) — the multi-window twin of `foldUnpricedWork` +
 * `buildPremiumLines`, for a contract-period whose days resolved MORE THAN ONE rule set
 * (`input.premiumWindows`, populated only then). For EACH window: fold that window's own
 * unpriced holiday/rest seconds into a basic-seconds ADDITION (PD-407's rule, applied per
 * window instead of once — a window with no `ph_multiplier` folds only ITS holiday hours,
 * not the whole period's), then price that window's own authorised/unauthorised OT and
 * remaining rest/holiday seconds with the SAME `buildPremiumLines` every single-window run
 * uses, tagging every resulting line with the window's OWN `ruleSetId`/`ruleSetVersion`
 * (`EvaluatedLine.ruleSetId`, PD-562) instead of the run's decision-date snapshot. A
 * period with exactly one window and the SAME seconds/multipliers as the flat fields
 * produces byte-identical lines to the single-window path — this function only runs when
 * a real mid-period rule-set boundary exists.
 */
function priceMultiWindowPremiums(input: PayModelEvaluationInput): {
  lines: EvaluatedLine[]
  additionalBasicSeconds: number
  steps: ResolutionTraceStep[]
} {
  const windows = input.premiumWindows ?? []
  let additionalBasicSeconds = 0
  const lines: EvaluatedLine[] = []
  const windowNotes: string[] = []
  for (const w of windows) {
    let restDaySeconds = w.restDaySeconds
    let holidaySeconds = w.holidaySeconds
    if (w.phMultiplier === null && holidaySeconds > 0) {
      additionalBasicSeconds += holidaySeconds
      holidaySeconds = 0
    }
    if (w.restDayMultiplier === null && w.restDayFlatHourly == null && restDaySeconds > 0) {
      additionalBasicSeconds += restDaySeconds
      restDaySeconds = 0
    }
    const windowedInput: PayModelEvaluationInput = {
      ...input,
      authorisedOvertimeSeconds: w.authorisedOvertimeSeconds,
      unauthorisedOvertimeSeconds: w.unauthorisedOvertimeSeconds,
      overtimeSeconds: w.overtimeSeconds,
      restDaySeconds,
      holidaySeconds,
      otRuleParameters: w.otRuleParameters,
      restDayMultiplier: w.restDayMultiplier,
      restDayRuleId: w.restDayRuleId,
      restDayFlatHourly: w.restDayFlatHourly,
      phMultiplier: w.phMultiplier,
    }
    for (const line of buildPremiumLines(windowedInput)) {
      lines.push({ ...line, ruleSetId: w.ruleSetId, ruleSetVersion: w.ruleSetVersion })
    }
    windowNotes.push(
      `${w.ruleSetId}@v${w.ruleSetVersion}: authorised_ot=${w.authorisedOvertimeSeconds}s ` +
        `rest=${w.restDaySeconds}s holiday=${w.holidaySeconds}s`,
    )
  }
  const steps: ResolutionTraceStep[] = windowNotes.map((note, index) => ({
    kind: 'input',
    label: 'premium_window',
    value: `window ${index + 1}/${windowNotes.length}`,
    from: `PD-562: ${note}`,
  }))
  if (additionalBasicSeconds > 0) {
    steps.push({
      kind: 'input',
      label: 'premium_window_unpriced_as_basic',
      value: stated4(new Dec(additionalBasicSeconds).div(3600)),
      from:
        'PD-407/PD-562: a window with no ph_multiplier/rest_day_multiplier rule prices its ' +
        'worked holiday/rest hours as basic hours',
    })
  }
  return { lines, additionalBasicSeconds, steps }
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
