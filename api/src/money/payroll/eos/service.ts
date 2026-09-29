import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  Dec,
  DomainError,
  Money,
  NoRuleResolves,
  eosParameters,
  type EosAccrualResponse,
  type EosAccrualRow,
  type EosParameters,
  type EosQuery,
  type EosTemplateParameters,
  type ResolutionTraceStep,
  type TerminatePreviewInput,
  type TerminatePreviewResponse,
} from '@tajwal/contracts'
import { createResolver, createTraceStore } from '../../../kernel/rules/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx, inTransaction } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { EosService } from '../index.js'
import { toPayslipLine } from '../templates/line-builder.js'

/**
 * P5-T12 — end of service accrued from `person.hire_date` (spec §1.6, §2.11; DD-6,
 * PD-369, PD-372; FR-MIG-2).
 *
 * THE FORMULA (PD-369). `spec.md:547`'s literal `… × months_per_year_param ÷ 12` is
 * a defect: with `months_per_year = 1` the `÷ 12` gives a twelfth of DD-6's «one
 * month of the last basic wage per service year». PD-369 rules
 * `accrued = service_years × last_basic_wage × months_per_year`, so 1,157 service
 * days on 600 is 3.167693… × 600 = 1900.6160, not 158.3846.
 *
 * THE WAGE BASE IS MONTHLY ONLY. This phase supports `pay_rate_kind = 'monthly'`
 * contracts: the monthly-equivalent of a day/hour rate is a customer question, not
 * an invention, so a daily/hourly last contract answers 422
 * `ValidationFailed` with `details.reason = 'eos_wage_base_unsupported'`.
 *
 * THE ENROLLED SPLIT IS THE PERSON'S (PD-372). `person.ss_enrolled_from` splits the
 * span: days before it accrue at 1, days after at `enrolled_service_share` (shipped
 * 0, `unconfirmed`). An `ss_enrolled` person with a NULL date is «enrolled, date
 * unknown» and the WHOLE span is enrolled (0513's conservative reading — it accrues
 * less, never more), and the trace says so.
 *
 * PARAMETER PRECEDENCE. The v2 decimal `enrolled_service_share` WINS whenever it is
 * set; the v1 boolean `accrue_after_ssc_enrolment` is honoured as «false ⇒ share 0»
 * only where the decimal is absent or also 0 (the shipped default). This file
 * therefore reads the decimal and reports the boolean.
 *
 * `hire_date` is NOT NULL upstream (FR-MIG-2), so an accrual can never silently be
 * zero; the row's `hire_date` column is NOT NULL again (0509).
 */

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
}

async function defaultEntityId(): Promise<string | null> {
  const { rows } = await (currentTx() ?? appPool()).query<{ id: string }>(
    'SELECT default_legal_entity_id() AS id',
  )
  return rows[0]?.id ?? null
}

type PersonRow = {
  id: string
  legal_entity_id: string
  hire_date: string
  ss_enrolled: boolean
  ss_enrolled_from: string | null
}

type ContractRow = { pay_rate: string; pay_rate_kind: 'monthly' | 'daily' | 'hourly' }

function wageBaseUnsupported(payRateKind: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'لا يمكن حساب مكافأة نهاية الخدمة من أجر غير شهري — القاعدة المطلوبة تُسأل للعميل',
    messageEn:
      `the last contract's pay_rate_kind is ${payRateKind}; end of service supports a ` +
      'monthly wage_base only (the monthly-equivalent of a day/hour rate is a customer question)',
    details: { reason: 'eos_wage_base_unsupported', pay_rate_kind: payRateKind },
  })
}

/**
 * Resolves the `eos` parameters at `asOfDate`. No rule set at all (a fresh database)
 * is the template's own defaults (`months_per_year = 1`, `year_basis = 365.25`,
 * `enrolled_service_share = 0`), not a failure — E-10 must still show a figure with
 * its `unconfirmed` badge.
 */
async function resolveEosParameters(
  legalEntityId: string,
  asOfDate: string,
): Promise<{ parameters: EosParameters; ruleSetId: string | null; ruleSetVersion: number | null }> {
  const { rows } = await (currentTx() ?? appPool()).query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [legalEntityId],
  )
  const code = rows[0]?.code
  if (code === undefined) {
    return { parameters: eosParameters.parse({}), ruleSetId: null, ruleSetVersion: null }
  }
  try {
    const resolution = await createResolver().resolve(
      'eos',
      { legal_entity: code, tags: [], date: asOfDate },
      asOfDate,
    )
    return {
      parameters: eosParameters.parse(resolution.parameters),
      ruleSetId: resolution.rule.ruleSetId,
      ruleSetVersion: resolution.step.ruleSetVersion ?? null,
    }
  } catch (error) {
    if (error instanceof NoRuleResolves) {
      return { parameters: eosParameters.parse({}), ruleSetId: null, ruleSetVersion: null }
    }
    throw error
  }
}

type Computed = {
  row: EosAccrualRow
  parameters: EosParameters
  serviceDays: number
  serviceYears: string
  accrued: string
  lastBasicWage: string
}

async function computeAccrual(
  legalEntityId: string | null,
  personId: string,
  asOfDate: string,
): Promise<Computed> {
  const entityId = legalEntityId ?? (await defaultEntityId())
  return await inTransaction(async (tx) => {
    const personQuery = entityId
      ? `SELECT id, legal_entity_id, to_char(hire_date, 'YYYY-MM-DD') AS hire_date,
                ss_enrolled, to_char(ss_enrolled_from, 'YYYY-MM-DD') AS ss_enrolled_from
           FROM person WHERE id = $1 AND legal_entity_id = $2`
      : `SELECT id, legal_entity_id, to_char(hire_date, 'YYYY-MM-DD') AS hire_date,
                ss_enrolled, to_char(ss_enrolled_from, 'YYYY-MM-DD') AS ss_enrolled_from
           FROM person WHERE id = $1`
    const { rows: people } = await tx.query<PersonRow>(
      personQuery,
      entityId ? [personId, entityId] : [personId],
    )
    const person = people[0]
    if (!person) throw new Error(`person ${personId} does not exist`)

    // `as_of` is the exclusive service-day boundary in daysBetween(). The last
    // service day is therefore as_of - 1, still inside a contract ending at as_of.
    // Current `status` cannot select a historical wage after an amendment or close.
    const { rows: contracts } = await tx.query<ContractRow>(
      `SELECT pay_rate::text AS pay_rate, pay_rate_kind
         FROM employment_contract
        WHERE person_id = $1 AND legal_entity_id = $2
          AND effective_from < $3::date
          AND (effective_to IS NULL OR effective_to >= $3::date)
        ORDER BY is_primary DESC, effective_from DESC
        LIMIT 1`,
      [personId, person.legal_entity_id, asOfDate],
    )
    const contract = contracts[0]
    if (!contract) throw new Error(`person ${personId} has no contract on the last service day`)
    if (contract.pay_rate_kind !== 'monthly') throw wageBaseUnsupported(contract.pay_rate_kind)

    const { parameters, ruleSetId, ruleSetVersion } = await resolveEosParameters(
      person.legal_entity_id,
      asOfDate,
    )

    const serviceDays = daysBetween(person.hire_date, asOfDate)
    const yearBasis = new Dec(parameters.year_basis)
    const serviceYears = new Dec(serviceDays).div(yearBasis)
    const wage = new Dec(contract.pay_rate)

    // PD-372: the split is the person's own enrolment date. A NULL date with
    // `ss_enrolled = true` is «enrolled, date unknown» ⇒ the whole span is enrolled.
    let preEnrolmentDays = serviceDays
    let enrolledDays = 0
    const enrolmentDate = person.ss_enrolled ? person.ss_enrolled_from : null
    if (person.ss_enrolled) {
      if (enrolmentDate === null) {
        preEnrolmentDays = 0
        enrolledDays = serviceDays
      } else {
        const raw = daysBetween(person.hire_date, enrolmentDate)
        preEnrolmentDays = raw < 0 ? 0 : raw > serviceDays ? serviceDays : raw
        enrolledDays = serviceDays - preEnrolmentDays
      }
    }
    const share = new Dec(parameters.enrolled_service_share)
    const effectiveDays = new Dec(preEnrolmentDays).add(new Dec(enrolledDays).mul(share))
    const monthsPerYear = new Dec(parameters.months_per_year)

    // ONE division over the day counts, then the wage: (pre + enrolled × share) ÷ basis ×
    // wage × months — at full precision until the cut below.
    const accrued = effectiveDays.div(yearBasis).mul(wage).mul(monthsPerYear)
    // PD-392 / INV-6: the stored accrual is the amount the settlement's `eos_accrual` LINE
    // will carry, so it is cut by the line builder (INV-6's first site) and nowhere else —
    // a third truncation site is exactly what PRD-INV-6 forbids.
    const accruedStr = toPayslipLine({
      lineType: 'eos_accrual',
      hourClass: null,
      quantitySeconds: null,
      quantity: null,
      unitRate: null,
      exactAmount: accrued.toString(),
      ruleId: null,
      sequence: 0,
    }).amount
    const serviceYearsStr = serviceYears.toDecimalPlaces(6, Dec.ROUND_DOWN).toString()

    const steps: ResolutionTraceStep[] = [
      {
        kind: 'input',
        label: 'service',
        from: `person.hire_date ${person.hire_date}`,
        value: String(serviceDays),
        unit: 'يوم',
      },
    ]
    if (person.ss_enrolled) {
      steps.push({
        kind: 'input',
        label: 'ss_enrolment',
        from: enrolmentDate === null ? 'person.ss_enrolled_from (NULL)' : `person.ss_enrolled_from ${enrolmentDate}`,
        value: String(preEnrolmentDays),
        unit: 'يوم',
      })
      if (enrolmentDate === null) {
        steps.push({
          kind: 'input',
          label: 'ss_enrolment_reading',
          from: '0513 — enrolled, date unknown',
          value: 'the whole span counts as enrolled',
        })
      } else {
        steps.push({
          kind: 'input',
          label: 'ss_enrolment_split',
          from: `post-enrolment service at share ${parameters.enrolled_service_share}`,
          value: String(enrolledDays),
          unit: 'يوم',
        })
      }
    }
    steps.push({
      kind: 'parameter',
      label: 'eos',
      from: ruleSetId ?? 'template defaults (unconfirmed)',
      value:
        `months_per_year=${parameters.months_per_year}, year_basis=${parameters.year_basis}, ` +
        `enrolled_service_share=${parameters.enrolled_service_share}`,
      ruleId: ruleSetId ?? undefined,
    })
    steps.push({
      kind: 'formula',
      label: 'accrued',
      from: 'eos',
      expr: `${effectiveDays.toString()} ÷ ${parameters.year_basis} × ${contract.pay_rate} × ${parameters.months_per_year}`,
      value: accruedStr,
      unit: 'JOD',
    })

    let traceId: string | null = null
    if (ruleSetId !== null) {
      traceId = await createTraceStore().record({
        subject: { entity: 'person', person_id: personId, as_of: asOfDate },
        producedValue: {
          service_days: serviceDays,
          service_years: serviceYearsStr,
          accrued: accruedStr,
          template_code: 'eos',
        },
        steps,
        ruleSetId,
        ruleSetVersion: ruleSetVersion ?? 0,
      })
    }

    await tx.query(
      `INSERT INTO eos_accrual
         (id, legal_entity_id, person_id, as_of, hire_date, service_days, service_years,
          last_basic_wage, template_code, enrolment_date, enrolled_service_share, accrued,
          trace_id, confirmed)
       VALUES ($1, $2, $3, $4::date, $5::date, $6, $7::numeric, $8::numeric, 'eos', $9::date,
               $10::numeric, $11::numeric, $12, false)
       ON CONFLICT (person_id, as_of) DO UPDATE
          SET hire_date = EXCLUDED.hire_date, service_days = EXCLUDED.service_days,
              service_years = EXCLUDED.service_years, last_basic_wage = EXCLUDED.last_basic_wage,
              template_code = EXCLUDED.template_code, enrolment_date = EXCLUDED.enrolment_date,
              enrolled_service_share = EXCLUDED.enrolled_service_share,
              accrued = EXCLUDED.accrued, trace_id = EXCLUDED.trace_id`,
      [
        ulid(),
        person.legal_entity_id,
        personId,
        asOfDate,
        person.hire_date,
        serviceDays,
        serviceYearsStr,
        contract.pay_rate,
        enrolmentDate,
        parameters.enrolled_service_share,
        accruedStr,
        traceId,
      ],
    )

    const { rows: stored } = await tx.query<EosAccrualRow>(
      `SELECT id, legal_entity_id, person_id, to_char(as_of, 'YYYY-MM-DD') AS as_of,
              to_char(hire_date, 'YYYY-MM-DD') AS hire_date, service_days,
              service_years::text AS service_years, last_basic_wage::text AS last_basic_wage,
              template_code, to_char(enrolment_date, 'YYYY-MM-DD') AS enrolment_date,
              enrolled_service_share::text AS enrolled_service_share, accrued::text AS accrued,
              trace_id, confirmed
         FROM eos_accrual WHERE person_id = $1 AND as_of = $2::date`,
      [personId, asOfDate],
    )
    const row = stored[0]
    if (!row) throw new Error(`eos_accrual upsert for ${personId} did not land`)
    return {
      row,
      parameters,
      serviceDays,
      serviceYears: serviceYearsStr,
      accrued: accruedStr,
      lastBasicWage: contract.pay_rate,
    }
  })
}

function templateParameters(parameters: EosParameters): EosTemplateParameters {
  return {
    months_per_year: parameters.months_per_year,
    year_basis: parameters.year_basis,
    enrolled_service_share: parameters.enrolled_service_share,
    wage_base: parameters.wage_base,
    accrue_after_ssc_enrolment: parameters.accrue_after_ssc_enrolment,
    unconfirmed: true,
  }
}

function responseOf(computed: Computed): EosAccrualResponse {
  return {
    person_id: computed.row.person_id,
    as_of: computed.row.as_of,
    service_days: computed.serviceDays,
    service_years: computed.serviceYears,
    last_basic_wage: computed.lastBasicWage,
    accrued: computed.accrued,
    template_code: 'eos',
    template_parameters: templateParameters(computed.parameters),
    trace_id: computed.row.trace_id,
    confirmed: false,
  }
}

export function createEosService(): EosService {
  return {
    async accrual(ctx: ScopeContext, personId: string, query: EosQuery): Promise<EosAccrualResponse> {
      const computed = await computeAccrual(
        ctx.principal.legalEntityId,
        personId,
        query.as_of,
      )
      return responseOf(computed)
    },

    async terminate(
      personId: string,
      input: TerminatePreviewInput,
      ctx: WriteContext,
    ): Promise<TerminatePreviewResponse> {
      const legalEntityId = (ctx as { legalEntityId?: string }).legalEntityId ?? null
      const computed = await computeAccrual(legalEntityId, personId, input.termination_date)
      // The preview's net_payable is what 0510's CHECK `net_payable = trunc(net, 2)` will
      // hold once T13's site writes the settlement: the same expression, evaluated by the
      // database, never a second TypeScript cut (PD-392).
      const { rows } = await (currentTx() ?? appPool()).query<{ net_payable: string }>(
        `SELECT trunc($1::numeric, 2)::text AS net_payable`,
        [computed.accrued],
      )
      const netPayable = Money.of(rows[0]!.net_payable, 2).toString()
      return {
        eos_accrual: computed.row,
        settlement_preview: {
          gross: computed.accrued,
          deductions: '0.0000',
          net: computed.accrued,
          net_payable: netPayable,
        },
      }
    },
  }
}
