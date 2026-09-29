import { contractScopeClause } from '../../kernel/identity/index.js'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * The WRITE-side scope rule every manual attendance path shares (T-1 cell and paste, T-2,
 * T-3, T-10's offline replay, T-6's repair, the timesheet import): the contract the write
 * lands on must sit in the caller's legal entity AND, when the caller holds any
 * contract-level grant (`client`/`site`/`department`/`work_package`), inside at least one
 * of them — `contractScopeClause`'s own «estate unless narrowed, grants OR'ed» reading
 * (`kernel/identity/person.repository.ts`), so a write can never reach a contract the same
 * caller's E-1/E-2 would not show him.
 *
 * Until now the attendance writers checked the legal entity only (CONVENTIONS §3's
 * «scoped by legal_entity»), and the grid's site/department picker was the only thing
 * keeping U-121 (site = سمنترا) off another site's rows — a filter, not a guard.
 *
 * Refusal is the module's «does not exist» (PD-223): `notFoundOn404` turns it into the
 * same 404 a missing contract answers, never a 403 that confirms the row is there.
 */
export async function assertContractInWriteScope(tx: Tx, scope: ScopeContext, contractId: string): Promise<void> {
  const values: unknown[] = [contractId, scope.principal.legalEntityId]
  const narrowed = contractScopeClause(scope, values, 'ec')
  const { rows } = await tx.query<{ id: string }>(
    `SELECT ec.id
       FROM employment_contract ec
      WHERE ec.id = $1 AND ec.legal_entity_id = $2${narrowed ? ` AND ${narrowed}` : ''}`,
    values,
  )
  if (!rows[0]) throw new Error(`employment contract ${contractId} does not exist`)
}
