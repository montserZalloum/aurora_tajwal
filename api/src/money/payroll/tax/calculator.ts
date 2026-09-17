import { ulid } from 'ulid'
import {
  Dec,
  NoRuleResolves,
  TaxBracketsMissing,
  incomeTaxParameters,
  type DecimalValue,
  type IncomeTaxBracketRow,
  type IncomeTaxParameters,
  type ResolutionTraceStep,
} from '@tajwal/contracts'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { loadIncomeTaxBrackets } from './brackets.service.js'
import type {
  EvaluatedLine,
  IncomeTaxCalculator,
  PersonLevelPassInput,
} from '../index.js'

/**
 * P5-T12 — the income-tax calculator (spec §1.6, §2.10; DD-5, PD-360; INV-20).
 *
 * THE METHOD (`method = annualised_monthly`, the only v2 value): annual base =
 * `taxableBase × 12 − annual_exemption` floored at 0; the seeded ladder prices the
 * slice of that annual base in `[lower, upper)` per bracket by `sequence`; the
 * monthly tax is `annualTax ÷ 12`. The taxable base is the RUN's sum over the
 * person's earning lines per `taxable_base_definition` (§2.10) — handed in as
 * `taxableBase`; the unit form takes it as given, it is never re-derived here.
 *
 * THE EMPTY SET IS A HALT (`spec.md:260-263`, DD-5): `brackets.length === 0` throws
 * the contracts' `TaxBracketsMissing`. The run maps it to the `tax_brackets_empty`
 * halt on the primary slip plus a `tax_brackets_missing` queue item
 * (`run/compute.ts`); nothing is ever paid untaxed by default.
 *
 * ONE LINE PER PERSON-MONTH (INV-20, PD-388): the line is posted through
 * `person_month_deduction(line_type = 'income_tax')`. This calculator RESERVES the row
 * (or, when the primary slip is in this run, RE-OWNS it — a later version of the
 * primary's period re-prices the tax and the ledger must follow the run that carries
 * the line); the run turns `reserved` into `posted` with the line id it mints
 * (`run/compute.ts` — the run writes, PD-363). The UNIQUE
 * `person_month_deduction_one_per_person_month_type` is what makes the SECOND
 * department's run read the row instead of deducting twice.
 *
 * PD-390: the bracket walk travels as trace steps on the line (`EvaluatedLine.trace`).
 *
 * `exactAmount` is the full-precision Dec string; the line builder (INV-6) truncates
 * it to the stored 4 dp. This file never truncates.
 */

function lastDayOfMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
}

type ResolvedIncomeTax = IncomeTaxParameters & { ruleId: string | null }

/**
 * The unit form's parameters. There is no run snapshot behind a bare
 * `{personId, periodRef, taxableBase}`, so this resolves the live `income_tax` rule
 * for the period (the kernel resolver, `kernel/rules/resolver.ts`); a period with no
 * rule set at all is the template's own defaults (`applies = true`,
 * `bracket_source = table`), which is what makes the empty-bracket halt reachable
 * for an unconfigured database rather than a silent NoRuleResolves.
 */
async function resolveUnitParameters(
  periodRef: string,
  legalEntityId: string | null,
): Promise<ResolvedIncomeTax> {
  const asOfDate = lastDayOfMonth(periodRef)
  const entityId = legalEntityId ?? (await defaultEntityId())
  const { rows } = await (currentTx() ?? appPool()).query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [entityId],
  )
  const code = rows[0]?.code
  if (code === undefined) return { ...incomeTaxParameters.parse({}), ruleId: null }
  try {
    const resolution = await createResolver().resolve(
      'income_tax',
      { legal_entity: code, tags: [], date: asOfDate },
      asOfDate,
    )
    return { ...incomeTaxParameters.parse(resolution.parameters), ruleId: resolution.rule.id }
  } catch (error) {
    if (error instanceof NoRuleResolves) return { ...incomeTaxParameters.parse({}), ruleId: null }
    throw error
  }
}

async function defaultEntityId(): Promise<string | null> {
  const { rows } = await (currentTx() ?? appPool()).query<{ id: string }>(
    'SELECT default_legal_entity_id() AS id',
  )
  return rows[0]?.id ?? null
}

/**
 * The ladder walk, full precision. The first bracket carries the annual exemption
 * (every seeded row carries the same 9,000 figure); the annual base is floored at 0;
 * the top bracket is open-ended (`upper = null`).
 */
function computeMonthlyTax(
  taxableBase: string,
  brackets: readonly IncomeTaxBracketRow[],
): { monthlyTax: DecimalValue; steps: ResolutionTraceStep[] } {
  const exemption = new Dec(brackets[0]!.annual_exemption)
  const annualBase = new Dec(taxableBase).mul(12).sub(exemption)
  const base = annualBase.isNegative() ? new Dec(0) : annualBase
  const steps: ResolutionTraceStep[] = [
    {
      kind: 'input',
      label: 'taxable_base',
      value: taxableBase,
      from: 'Σ payslip_line.amount over the person-month per taxable_base_definition (PD-389)',
      unit: 'money',
    },
    {
      kind: 'parameter',
      label: 'annual_exemption',
      value: exemption.toString(),
      from: `income_tax_bracket (valid_from ${brackets[0]!.valid_from})`,
      unit: 'money',
    },
    {
      kind: 'formula',
      label: 'annual_base',
      expr: `max(0, ${taxableBase} × 12 − ${exemption.toString()})`,
      value: base.toString(),
      from: 'income_tax.method = annualised_monthly (spec §2.10)',
      unit: 'money',
    },
  ]
  let annualTax = new Dec(0)
  for (const bracket of brackets) {
    const lower = new Dec(bracket.lower)
    if (base.lessThanOrEqualTo(lower)) break
    const upper = bracket.upper === null ? null : new Dec(bracket.upper)
    const sliceTop = upper === null || base.lessThan(upper) ? base : upper
    const slice = sliceTop.sub(lower)
    if (!slice.isPositive()) continue
    const sliceTax = slice.mul(new Dec(bracket.rate))
    annualTax = annualTax.add(sliceTax)
    steps.push({
      kind: 'formula',
      label: `bracket_${bracket.sequence}`,
      expr: `(${sliceTop.toString()} − ${lower.toString()}) × ${bracket.rate}`,
      value: sliceTax.toString(),
      from: `income_tax_bracket sequence ${bracket.sequence} [${bracket.lower}, ${bracket.upper ?? '∞'})`,
      unit: 'money',
    })
  }
  const monthlyTax = annualTax.div(12)
  steps.push({
    kind: 'formula',
    label: 'monthly_tax',
    expr: `${annualTax.toString()} ÷ 12`,
    value: monthlyTax.toString(),
    from: 'income_tax.method = annualised_monthly (spec §2.10)',
    unit: 'money',
  })
  return { monthlyTax, steps }
}

/**
 * The INV-20 ledger row (PD-388). When the primary slip is in THIS run the row is
 * this run's — inserted, or re-owned from the earlier run whose line it named (a later
 * version of the primary's period re-prices the tax) — and the line may post; the run
 * marks it `posted` with the line id. When the primary slip is NOT in this run the
 * row is reserved if absent and nothing posts: the primary's run owns the deduction,
 * and the second department's run reads the row instead of deducting twice.
 */
async function reserveIncomeTax(
  pass: PersonLevelPassInput,
  legalEntityId: string | null,
): Promise<boolean> {
  const queryable = currentTx() ?? appPool()
  if (pass.primaryPayslipId !== null) {
    await queryable.query(
      `INSERT INTO person_month_deduction
         (id, legal_entity_id, person_id, year_month, line_type, payroll_run_id, status, reserved_at)
       VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, 'income_tax', $5,
               'reserved', now())
       ON CONFLICT ON CONSTRAINT person_month_deduction_one_per_person_month_type DO UPDATE
         SET payroll_run_id = EXCLUDED.payroll_run_id,
             status = 'reserved', reserved_at = now(),
             payslip_line_id = NULL, posted_at = NULL`,
      [ulid(), legalEntityId, pass.personId, pass.yearMonth, pass.payrollRunId],
    )
    return true
  }
  await queryable.query(
    `INSERT INTO person_month_deduction
       (id, legal_entity_id, person_id, year_month, line_type, payroll_run_id, status, reserved_at)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, 'income_tax', $5,
             'reserved', now())
     ON CONFLICT ON CONSTRAINT person_month_deduction_one_per_person_month_type DO NOTHING`,
    [ulid(), legalEntityId, pass.personId, pass.yearMonth, pass.payrollRunId],
  )
  return false
}

export function createIncomeTaxCalculator(): IncomeTaxCalculator {
  return {
    async compute(
      input: { personId: string; periodRef: string; taxableBase: string } | PersonLevelPassInput,
      ctx: WriteContext,
    ): Promise<EvaluatedLine[]> {
      const isPass = 'slips' in input
      const periodRef = isPass ? input.yearMonth : input.periodRef
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId ?? null
      const params = isPass
        ? {
            ...incomeTaxParameters.parse(
              (input as PersonLevelPassInput).resolved.income_tax ?? {},
            ),
            ruleId: (input as PersonLevelPassInput).resolvedRuleIds.income_tax ?? null,
          }
        : await resolveUnitParameters(periodRef, entityId)

      if (params.applies === false) return []

      const asOfDate = lastDayOfMonth(periodRef)
      const brackets = await loadIncomeTaxBrackets(entityId, asOfDate)
      if (brackets.length === 0) {
        throw new TaxBracketsMissing({ personId: input.personId, period: periodRef })
      }

      if (isPass) {
        const mayPost = await reserveIncomeTax(input as PersonLevelPassInput, entityId)
        if (!mayPost) return []
      }

      const { monthlyTax, steps } = computeMonthlyTax(input.taxableBase, brackets)
      return [
        {
          lineType: 'income_tax',
          hourClass: null,
          quantitySeconds: null,
          quantity: null,
          unitRate: null,
          exactAmount: monthlyTax.toString(),
          ruleId: params.ruleId,
          sequence: 1,
          trace: [
            {
              kind: 'pay_model',
              label: 'income_tax',
              from: params.ruleId ? `rule ${params.ruleId}` : 'template defaults (no rule resolved)',
              ...(params.ruleId ? { ruleId: params.ruleId } : {}),
              templateCode: 'income_tax',
            },
            ...steps,
            {
              kind: 'rounding',
              label: 'line_amount',
              value: monthlyTax.toString(),
              from: 'INV-6: the line truncates to its NUMERIC(18,4) scale — toward zero, never rounding',
              unit: 'money',
            },
          ],
        },
      ]
    },
  }
}
