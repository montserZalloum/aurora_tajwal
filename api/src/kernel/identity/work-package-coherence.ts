/**
 * Shared SQL scope for E-3's package picker and contract-write validation.
 *
 * Bind order is fixed: optional work-package id, site id, effective date, caller legal entity.
 * Passing NULL for the package id lists every coherent option; passing an id checks one.
 */
export const COHERENT_WORK_PACKAGE_FROM = `
  FROM work_package wp
  JOIN site s ON s.id = $2 AND s.legal_entity_id = $4
  JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
`

export const COHERENT_WORK_PACKAGE_WHERE = `
  ($1::text IS NULL OR wp.id = $1)
  AND wp.legal_entity_id = $4
  AND wp.client_id = s.client_id
  AND wp.status = 'active'
  AND cc.legal_entity_id = $4
  AND cc.client_id = wp.client_id
  AND wp.valid_from <= $3::date
  AND (wp.valid_to IS NULL OR $3::date < wp.valid_to)
  AND cc.valid_from <= $3::date
  AND (cc.valid_to IS NULL OR $3::date < cc.valid_to)
`
