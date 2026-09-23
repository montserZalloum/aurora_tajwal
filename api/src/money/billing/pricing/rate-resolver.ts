import {
  AmbiguousRuleResolution,
  Dec,
  type HourClass,
  type RateSource,
  type ResolutionTraceStep,
} from '@tajwal/contracts'
import type pg from 'pg'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type {
  HeldRate,
  RateResolution,
  RateResolver,
  RateResolverInput,
  ResolvedRate,
} from '../index.js'

type Queryable = Pick<pg.Pool, 'query'>

type CommercialContractRow = {
  legal_entity_id: string
  price_list_id: string | null
  billing_class_multipliers: Record<string, unknown>
}

type PriceListLineage = {
  legal_entity_id: string
  commercial_contract_id: string
  code: string
}

type PriceListRow = PriceListLineage & {
  id: string
}

type PriceListItemRow = {
  id: string
  price_list_id: string
  unit_rate: string
}

type ContractRateRow = {
  id: string
  billing_rate: string | null
  billing_class_multipliers: Record<string, unknown>
}

type DepartmentPriceRow = {
  department_id: string
  price_list_id: string
  price_list_item_id: string | null
  unit_rate: string | null
}

type DepartmentPointerRow = {
  price_list_override_id: string | null
}

type NonLaborItemRow = {
  id: string
  unit_rate: string
}

function queryable(): Queryable {
  return currentTx() ?? appPool()
}

function attempt(
  label: string,
  from: string,
  hit: boolean,
  expr?: string,
): ResolutionTraceStep {
  return {
    kind: 'formula',
    label,
    from,
    value: hit ? 'hit' : 'miss',
    ...(expr === undefined ? {} : { expr }),
  }
}

function multiplierFor(
  multipliers: Record<string, unknown>,
  hourClass: HourClass,
): string | null {
  if (hourClass === 'regular') return '1'
  const value = multipliers[hourClass]
  return typeof value === 'string' ? value : null
}

async function commercialContract(
  input: RateResolverInput,
): Promise<CommercialContractRow | undefined> {
  const { rows } = await queryable().query<CommercialContractRow>(
    `SELECT cc.legal_entity_id, cc.price_list_id, cc.billing_class_multipliers
       FROM commercial_contract cc
      WHERE cc.id = $1`,
    [input.commercialContractId],
  )
  return rows[0]
}

async function lineageFromPointer(
  pointerId: string | null,
  legalEntityId: string,
  commercialContractId: string,
): Promise<PriceListLineage | undefined> {
  if (pointerId === null) return undefined
  const { rows } = await queryable().query<PriceListLineage>(
    `SELECT pl.legal_entity_id, pl.commercial_contract_id, pl.code
       FROM price_list pl
      WHERE pl.id = $1
        AND pl.legal_entity_id = $2
        AND pl.commercial_contract_id = $3
      LIMIT 1`,
    [pointerId, legalEntityId, commercialContractId],
  )
  return rows[0]
}

/** A pointer names a list lineage; dates choose its one non-draft version. */
async function lineageVersionInForce(
  input: RateResolverInput,
  lineage: PriceListLineage,
): Promise<PriceListRow | undefined> {
  const { rows } = await queryable().query<PriceListRow>(
    `SELECT pl.id, pl.legal_entity_id, pl.commercial_contract_id, pl.code
       FROM price_list pl
      WHERE pl.legal_entity_id = $1
        AND pl.commercial_contract_id = $2
        AND pl.code = $3
        AND pl.status <> 'draft'
        AND pl.valid_from <= $4::date
        AND (pl.valid_to IS NULL OR $4::date < pl.valid_to)
      ORDER BY pl.id`,
    [lineage.legal_entity_id, lineage.commercial_contract_id, lineage.code, input.workDate],
  )
  if (rows.length > 1) {
    throw new AmbiguousRuleResolution({
      kind: 'price_list',
      subject: {
        commercial_contract: lineage.commercial_contract_id,
        code: lineage.code,
        work_date: input.workDate,
      },
      rules: [rows[0]!.id, rows[1]!.id],
    })
  }
  return rows[0]
}

async function departmentOverrideLineage(
  input: RateResolverInput,
  contract: CommercialContractRow | undefined,
): Promise<PriceListLineage | undefined> {
  if (input.departmentId === null || contract === undefined) return undefined
  const { rows } = await queryable().query<DepartmentPointerRow>(
    `SELECT d.price_list_override_id
       FROM department d
      WHERE d.id = $1
        AND d.legal_entity_id = $2
      LIMIT 1`,
    [input.departmentId, contract.legal_entity_id],
  )
  return lineageFromPointer(
    rows[0]?.price_list_override_id ?? null,
    contract.legal_entity_id,
    input.commercialContractId,
  )
}

async function contractPriceList(
  input: RateResolverInput,
  contract: CommercialContractRow | undefined,
): Promise<PriceListRow | undefined> {
  if (contract === undefined) return undefined

  const pointerId = input.priceListId ?? contract.price_list_id
  if (pointerId !== null) {
    const lineage = await lineageFromPointer(
      pointerId,
      contract.legal_entity_id,
      input.commercialContractId,
    )
    return lineage === undefined ? undefined : lineageVersionInForce(input, lineage)
  }

  const { rows } = await queryable().query<{ code: string }>(
    `SELECT DISTINCT pl.code
       FROM commercial_contract cc
       JOIN price_list pl
         ON pl.legal_entity_id = cc.legal_entity_id
        AND pl.commercial_contract_id = cc.id
      WHERE cc.id = $1
        AND pl.status <> 'draft'
        AND pl.valid_from <= $2::date
        AND (pl.valid_to IS NULL OR $2::date < pl.valid_to)
        AND NOT EXISTS (
          SELECT 1
            FROM department d
            JOIN price_list department_pl
              ON department_pl.id = d.price_list_override_id
             AND department_pl.legal_entity_id = cc.legal_entity_id
             AND department_pl.commercial_contract_id = cc.id
           WHERE d.legal_entity_id = cc.legal_entity_id
             AND department_pl.code = pl.code
        )
      ORDER BY pl.code`,
    [input.commercialContractId, input.workDate],
  )
  const versions: PriceListRow[] = []
  for (const row of rows) {
    const version = await lineageVersionInForce(input, {
      legal_entity_id: contract.legal_entity_id,
      commercial_contract_id: input.commercialContractId,
      code: row.code,
    })
    if (version !== undefined) versions.push(version)
  }
  if (versions.length > 1) {
    throw new AmbiguousRuleResolution({
      kind: 'price_list',
      subject: {
        commercial_contract: input.commercialContractId,
        work_date: input.workDate,
      },
      rules: [versions[0]!.id, versions[1]!.id],
    })
  }
  return versions[0]
}

async function priceListItem(
  input: RateResolverInput,
  priceListId: string | null,
  personId: string | null,
): Promise<PriceListItemRow | undefined> {
  if (priceListId === null) return undefined
  const { rows } = await queryable().query<PriceListItemRow>(
    `SELECT pli.id, pli.price_list_id, pli.unit_rate::text AS unit_rate
       FROM commercial_contract cc
       JOIN price_list pl
         ON pl.id = $1
        AND pl.legal_entity_id = cc.legal_entity_id
        AND pl.commercial_contract_id = cc.id
       JOIN price_list_item pli ON pli.price_list_id = pl.id
      WHERE cc.id = $2
        AND pl.status <> 'draft'
        AND pl.valid_from <= $3::date
        AND (pl.valid_to IS NULL OR $3::date < pl.valid_to)
        AND pli.billing_title_id = $4
        AND pli.grade_id IS NOT DISTINCT FROM $5::text
        AND pli.hour_class = $6
        AND pli.person_id IS NOT DISTINCT FROM $7::text
        AND pli.archived_at IS NULL
      ORDER BY pli.id
      LIMIT 1`,
    [
      priceListId,
      input.commercialContractId,
      input.workDate,
      input.billingTitleId,
      input.gradeId,
      input.hourClass,
      personId,
    ],
  )
  return rows[0]
}

async function employmentContractRate(
  input: RateResolverInput,
): Promise<ContractRateRow | undefined> {
  if (input.personId === null) return undefined
  const { rows } = await queryable().query<ContractRateRow>(
    `SELECT ec.id, ec.billing_rate::text AS billing_rate, cc.billing_class_multipliers
       FROM commercial_contract cc
       JOIN employment_contract ec
         ON ec.legal_entity_id = cc.legal_entity_id
        AND ec.person_id = $2
      WHERE cc.id = $1
        AND ec.effective_from <= $3::date
        AND (ec.effective_to IS NULL OR $3::date < ec.effective_to)
      ORDER BY ec.effective_from DESC, ec.id
      LIMIT 1`,
    [input.commercialContractId, input.personId, input.workDate],
  )
  return rows[0]
}

async function departmentPriceListItem(
  input: RateResolverInput,
  contract: CommercialContractRow | undefined,
): Promise<DepartmentPriceRow | undefined> {
  if (input.departmentId === null || contract === undefined) return undefined
  const lineage = await departmentOverrideLineage(input, contract)
  if (lineage === undefined) return undefined
  const priceList = await lineageVersionInForce(input, lineage)
  if (priceList === undefined) return undefined
  const { rows } = await queryable().query<DepartmentPriceRow>(
    `SELECT d.id AS department_id,
            pl.id AS price_list_id,
            pli.id AS price_list_item_id,
            pli.unit_rate::text AS unit_rate
       FROM commercial_contract cc
       JOIN department d
         ON d.id = $2
        AND d.legal_entity_id = cc.legal_entity_id
       JOIN price_list pl
         ON pl.id = $3
        AND pl.legal_entity_id = cc.legal_entity_id
        AND pl.commercial_contract_id = cc.id
        AND pl.status <> 'draft'
        AND pl.valid_from <= $4::date
        AND (pl.valid_to IS NULL OR $4::date < pl.valid_to)
       LEFT JOIN price_list_item pli
         ON pli.price_list_id = pl.id
        AND pli.billing_title_id = $5
        AND pli.grade_id IS NOT DISTINCT FROM $6::text
        AND pli.hour_class = $7
        AND pli.person_id IS NULL
        AND pli.archived_at IS NULL
      WHERE cc.id = $1
      ORDER BY pli.id
      LIMIT 1`,
    [
      input.commercialContractId,
      input.departmentId,
      priceList.id,
      input.workDate,
      input.billingTitleId,
      input.gradeId,
      input.hourClass,
    ],
  )
  return rows[0]
}

async function nonLaborItem(
  input: RateResolverInput,
): Promise<NonLaborItemRow | undefined> {
  if (input.nonLaborItemId === null || input.nonLaborItemId === undefined) return undefined
  const { rows } = await queryable().query<NonLaborItemRow>(
    `SELECT nli.id, nli.unit_rate::text AS unit_rate
       FROM commercial_contract cc
       JOIN non_labor_item nli
         ON nli.id = $2
        AND nli.commercial_contract_id = cc.id
        AND nli.legal_entity_id = cc.legal_entity_id
      WHERE cc.id = $1
        AND nli.valid_from <= $3::date
        AND (nli.valid_to IS NULL OR $3::date < nli.valid_to)
      LIMIT 1`,
    [input.commercialContractId, input.nonLaborItemId, input.workDate],
  )
  return rows[0]
}

function noRate(traceSteps: ResolutionTraceStep[]): HeldRate {
  return { hold_reason: 'no_rate', trace_steps: traceSteps }
}

function resolved(
  unitRate: string,
  rateSource: RateSource,
  priceListItemId: string | null,
  traceSteps: ResolutionTraceStep[],
): ResolvedRate {
  return {
    unit_rate: unitRate,
    rate_source: rateSource,
    price_list_item_id: priceListItemId,
    trace_steps: traceSteps,
  }
}

export function createRateResolverImpl(): RateResolver {
  return {
    async resolve(input): Promise<RateResolution> {
      const contract = await commercialContract(input)

      if (input.nonLaborItemId !== null && input.nonLaborItemId !== undefined) {
        const item = await nonLaborItem(input)
        const trace = [
          attempt(
            'non-labor item',
            `non_labor_item:${item?.id ?? input.nonLaborItemId}`,
            item !== undefined,
          ),
        ]
        if (item !== undefined) {
          return resolved(item.unit_rate, 'non_labor_item', null, trace)
        }
        return noRate([...trace, attempt('none', 'none', false, 'no applicable rate')])
      }

      const contractList = await contractPriceList(input, contract)
      const contractListId = contractList?.id ?? null
      const contractListTraceId =
        contractListId ?? input.priceListId ?? contract?.price_list_id ?? 'none'

      const personItem =
        input.personId === null
          ? undefined
          : await priceListItem(input, contractListId, input.personId)
      const traceSteps: ResolutionTraceStep[] = [
        attempt(
          'person',
          `price_list_item:${personItem?.id ?? 'none'};price_list:${contractListTraceId}`,
          personItem !== undefined,
          'person_id = input.personId',
        ),
      ]
      if (personItem !== undefined) {
        return resolved(personItem.unit_rate, 'person', personItem.id, traceSteps)
      }

      const contractRate = await employmentContractRate(input)
      let contractHit = false
      let contractRateValue: string | null = null
      let contractExpr: string
      if (contractRate?.billing_rate !== null && contractRate?.billing_rate !== undefined) {
        const multiplier = multiplierFor(contractRate.billing_class_multipliers ?? {}, input.hourClass)
        if (multiplier !== null) {
          contractHit = true
          contractRateValue =
            input.hourClass === 'regular'
              ? contractRate.billing_rate
              : new Dec(contractRate.billing_rate).mul(multiplier).toString()
          contractExpr =
            input.hourClass === 'regular'
              ? 'employment_contract.billing_rate'
              : `employment_contract.billing_rate × billing_class_multipliers[${input.hourClass}]`
        } else {
          contractExpr = `billing_class_multipliers[${input.hourClass}] is absent`
        }
      } else {
        contractExpr = 'employment_contract.billing_rate is absent'
      }
      traceSteps.push(
        attempt(
          'contract',
          `employment_contract:${contractRate?.id ?? 'none'}`,
          contractHit,
          contractExpr,
        ),
      )
      if (contractHit && contractRateValue !== null) {
        return resolved(contractRateValue, 'contract_rate', null, traceSteps)
      }

      const departmentItem = await departmentPriceListItem(input, contract)
      const departmentHit =
        departmentItem?.price_list_item_id !== null && departmentItem?.price_list_item_id !== undefined
      traceSteps.push(
        attempt(
          'department',
          `department:${departmentItem?.department_id ?? input.departmentId ?? 'none'};price_list_item:${departmentItem?.price_list_item_id ?? 'none'};price_list:${departmentItem?.price_list_id ?? 'none'}`,
          departmentHit,
          'department.price_list_override_id',
        ),
      )
      if (departmentHit && departmentItem?.unit_rate !== null && departmentItem?.unit_rate !== undefined) {
        return resolved(
          departmentItem.unit_rate,
          'department',
          departmentItem.price_list_item_id,
          traceSteps,
        )
      }

      const contractItem = await priceListItem(input, contractListId, null)
      const contractListHit = contractItem !== undefined
      traceSteps.push(
        attempt(
          'price list',
          `price_list_item:${contractItem?.id ?? 'none'};price_list:${contractListTraceId}`,
          contractListHit,
          'contract price list in force on workDate',
        ),
      )
      if (contractItem !== undefined) {
        return resolved(contractItem.unit_rate, 'price_list', contractItem.id, traceSteps)
      }

      return noRate([...traceSteps, attempt('none', 'none', false, 'no applicable rate')])
    },
  }
}
