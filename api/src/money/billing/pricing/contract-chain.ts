/**
 * SQL predicate for a price-list owner that is the current commercial contract
 * or one of its predecessors. Arguments must be trusted SQL expressions.
 */
function contractChainCteSql(name: string, seed: string): string {
  return `${name}(id, legal_entity_id, supersedes_id) AS (
    ${seed}
    UNION
    SELECT predecessor.id, predecessor.legal_entity_id,
           predecessor.supersedes_commercial_contract_id
      FROM commercial_contract predecessor
      JOIN ${name} successor
        ON successor.supersedes_id = predecessor.id
       AND successor.legal_entity_id = predecessor.legal_entity_id
  )`
}

export function priceListOwnersInContractChainCteSql(
  currentContractIds: string,
  legalEntityId: string,
): string {
  return contractChainCteSql(
    'scoped_contract_chain',
    `SELECT cc.id, cc.legal_entity_id, cc.supersedes_commercial_contract_id
       FROM commercial_contract cc
      WHERE cc.legal_entity_id = ${legalEntityId}
        AND cc.id = ANY(${currentContractIds}::text[])`,
  )
}

export function priceListOwnerInContractChainSql(
  currentContractId: string,
  legalEntityId: string,
  ownerContractId: string,
): string {
  return `EXISTS (
    WITH RECURSIVE ${contractChainCteSql(
      'price_list_owner_chain',
      `SELECT current_contract.id, current_contract.legal_entity_id,
              current_contract.supersedes_commercial_contract_id
         FROM commercial_contract current_contract
        WHERE current_contract.id = ${currentContractId}
          AND current_contract.legal_entity_id = ${legalEntityId}`,
    )}
    SELECT 1
      FROM price_list_owner_chain
     WHERE price_list_owner_chain.id = ${ownerContractId}
       AND price_list_owner_chain.legal_entity_id = ${legalEntityId}
  )`
}
