import {
  DOMAIN_ERROR_CODES,
  DomainError,
  classificationSourceParameters,
  type BillingSheetSourceQuery,
  type BillingSheetSourceResponse,
  type TargetingSubject,
} from '@tajwal/contracts'
import { createResolver } from '../../../kernel/rules/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'

type ContractSubjectRow = {
  id: string
  client_id: string
  legal_entity_code: string
}

/** Resolve the same rule kind used when classification rows are built, as-of the first day. */
export async function readBillingSheetSource(
  ctx: ScopeContext,
  query: BillingSheetSourceQuery,
): Promise<BillingSheetSourceResponse> {
  const contractQuery = scoped(
    {
      text: `SELECT cc.id, cc.client_id, le.code AS legal_entity_code
               FROM commercial_contract cc
               JOIN legal_entity le ON le.id = cc.legal_entity_id
              WHERE cc.id = $1 AND cc.legal_entity_id = $2`,
      values: [query.contract, ctx.principal.legalEntityId],
    },
    ctx,
    { legal_entity: 'cc.legal_entity_id' },
  )
  const { rows } = await appPool().query<ContractSubjectRow>(contractQuery.text, contractQuery.values)
  const contract = rows[0]
  if (!contract) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 404,
      messageAr: 'العقد التجاري غير موجود',
      messageEn: 'commercial contract not found',
      details: { contract_id: query.contract },
    })
  }

  const asOf = `${query.period}-01`
  const subject: TargetingSubject = {
    legal_entity: contract.legal_entity_code,
    client: contract.client_id,
    commercial_contract: contract.id,
    tags: [],
    date: asOf,
  }
  const resolution = await createResolver().resolve('classification_source', subject, asOf)
  const parameters = classificationSourceParameters.parse(resolution.parameters)

  return {
    kind_source: parameters.source,
    parameters,
    rule_id: resolution.rule.id,
    rule_set_id: resolution.rule.ruleSetId,
  }
}
