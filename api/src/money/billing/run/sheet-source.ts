import {
  DOMAIN_ERROR_CODES,
  DomainError,
  billingSheetSourceResponseSchema,
  classificationSourceParameters,
  type BillingSheetSourceQuery,
  type BillingSheetSourceResponse,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'

type SourceDbRow = {
  kind_source: string
  day_count: number
  rule_id: string | null
  rule_set_id: string
  rule_set_version: number
  parameters: unknown | null
}

/** Read the rules recorded by classification rows, never a new contract-level resolution (R-40). */
export async function readBillingSheetSource(
  ctx: ScopeContext,
  query: BillingSheetSourceQuery,
): Promise<BillingSheetSourceResponse> {
  const contractQuery = scoped(
    {
      text: 'SELECT cc.id FROM commercial_contract cc WHERE cc.id = $1',
      values: [query.contract],
    },
    ctx,
    { legal_entity: 'cc.legal_entity_id' },
  )
  const contractResult = await appPool().query<{ id: string }>(contractQuery.text, contractQuery.values)
  if (!contractResult.rows[0]) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 404,
      messageAr: 'العقد التجاري غير موجود',
      messageEn: 'commercial contract not found',
      details: { contract_id: query.contract },
    })
  }

  const sourceQuery = scoped(
    {
      text: `SELECT source_rows.kind_source, source_rows.day_count, source_rows.rule_id,
                    source_rows.rule_set_id, source_rows.rule_set_version, source_rows.parameters
               FROM (
                 SELECT dc.legal_entity_id,
                        dc.classification_source AS kind_source,
                        COUNT(DISTINCT dc.entry_date)::int AS day_count,
                        recorded.rule_id, dc.rule_set_id, dc.rule_set_version,
                        source_rule.parameters
                   FROM day_classification dc
                   JOIN employment_contract ec
                     ON ec.id = dc.employment_contract_id
                    AND ec.legal_entity_id = dc.legal_entity_id
                   JOIN work_package wp
                     ON wp.id = ec.work_package_id
                    AND wp.legal_entity_id = dc.legal_entity_id
                   JOIN commercial_contract cc
                     ON cc.id = wp.commercial_contract_id
                    AND cc.legal_entity_id = dc.legal_entity_id
                   LEFT JOIN resolution_trace rt
                     ON rt.id = dc.trace_id
                    AND rt.legal_entity_id = dc.legal_entity_id
                   LEFT JOIN LATERAL (
                     SELECT step.value ->> 'ruleId' AS rule_id
                       FROM jsonb_array_elements(rt.steps) AS step(value)
                      WHERE step.value ->> 'kind' = 'rule'
                        AND step.value ->> 'label' = 'classification_source'
                      LIMIT 1
                   ) recorded ON true
                   LEFT JOIN rule source_rule
                     ON source_rule.id = recorded.rule_id
                    AND source_rule.rule_set_id = dc.rule_set_id
                  WHERE cc.id = $1
                    AND dc.entry_date >= $2::date
                    AND dc.entry_date < ($2::date + INTERVAL '1 month')
                  GROUP BY dc.legal_entity_id, dc.classification_source, recorded.rule_id,
                           dc.rule_set_id, dc.rule_set_version, source_rule.parameters
               ) source_rows
              WHERE TRUE`,
      values: [query.contract, `${query.period}-01`],
    },
    ctx,
    { legal_entity: 'source_rows.legal_entity_id' },
  )
  const { rows } = await appPool().query<SourceDbRow>(sourceQuery.text, sourceQuery.values)

  return billingSheetSourceResponseSchema.parse({
    rows: rows.map((row) => {
      const parameters = row.parameters === null ? null : classificationSourceParameters.parse(row.parameters)
      if (parameters !== null && parameters.source !== row.kind_source) {
        throw new Error('billing sheet source: recorded rule parameters disagree with the persisted source')
      }
      return {
        kind_source: row.kind_source,
        day_count: row.day_count,
        rule_id: row.rule_id,
        rule_set_id: row.rule_set_id,
        rule_set_version: row.rule_set_version,
        parameters,
      }
    }),
  })
}
