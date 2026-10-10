import type { EmploymentContractWorkPackageOption, EmploymentContractWorkPackageOptionsResponse } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { ScopeContext } from '../iam/index.js'
import { COHERENT_WORK_PACKAGE_FROM, COHERENT_WORK_PACKAGE_WHERE } from './work-package-coherence.js'
import { commercialContractLabelSql } from '../org/contract-label.js'

/**
 * E-3's deliberately narrow package read. It shares the write-time coherence predicate,
 * and takes legal-entity scope from the authenticated caller rather than the query string.
 */
export async function listContractWorkPackageOptions(
  siteId: string,
  effectiveFrom: string,
  ctx: ScopeContext,
): Promise<EmploymentContractWorkPackageOptionsResponse> {
  const { rows } = await appPool().query<EmploymentContractWorkPackageOption>(
    `SELECT wp.id,
            wp.name AS name_ar,
            cl.name_ar AS client_name_ar,
            ${commercialContractLabelSql('cc', 'cl')} AS commercial_contract_code,
            wp.valid_from::text AS valid_from,
            wp.valid_to::text AS valid_to,
            cc.valid_from::text AS commercial_contract_valid_from,
            cc.valid_to::text AS commercial_contract_valid_to
       ${COHERENT_WORK_PACKAGE_FROM}
       JOIN client cl ON cl.id = wp.client_id
      WHERE ${COHERENT_WORK_PACKAGE_WHERE}
      ORDER BY wp.name, wp.id`,
    [null, siteId, effectiveFrom, ctx.principal.legalEntityId],
  )
  return { rows }
}
