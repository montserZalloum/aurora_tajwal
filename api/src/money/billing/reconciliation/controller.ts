import { Body, Controller, NotFoundException, Post, Req } from '@nestjs/common'
import {
  reconciliationStatementSchema,
  type ReconciliationStatement,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createReconciliationClassifier } from '../reconciliation.factories.js'

@Controller('billing/reconciliation')
export class BillingReconciliationController {
  @RequirePermission('billing.reconciliation.classify')
  @Post('classify')
  async classify(
    @Body(zodBody(reconciliationStatementSchema)) body: ReconciliationStatement,
    @Req() request: HttpRequest,
  ) {
    const scope = requestScope(request)
    await assertStatementInScope(body, scope)
    return createReconciliationClassifier().classify(body)
  }
}

async function assertStatementInScope(
  statement: ReconciliationStatement,
  ctx: ScopeContext,
): Promise<void> {
  if (statement.site_id !== undefined) {
    const query = scoped(
      {
        text: 'SELECT s.id FROM site s WHERE s.id = $1',
        values: [statement.site_id],
      },
      ctx,
      { legal_entity: 's.legal_entity_id' },
    )
    const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
    if (!rows[0]) throw new NotFoundException('site is not in the caller scope')
  }

  if (statement.commercial_contract_id !== undefined) {
    const query = scoped(
      {
        text: 'SELECT cc.id FROM commercial_contract cc WHERE cc.id = $1',
        values: [statement.commercial_contract_id],
      },
      ctx,
      { legal_entity: 'cc.legal_entity_id' },
    )
    const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
    if (!rows[0]) throw new NotFoundException('commercial contract is not in the caller scope')
  }

  if (statement.site_id !== undefined && statement.commercial_contract_id !== undefined) {
    const query = scoped(
      {
        text:
          'SELECT cc.id FROM commercial_contract cc ' +
          'JOIN site s ON s.id = $2 ' +
          'WHERE cc.id = $1 ' +
          'AND s.legal_entity_id = cc.legal_entity_id ' +
          'AND s.client_id = cc.client_id',
        values: [statement.commercial_contract_id, statement.site_id],
      },
      ctx,
      { legal_entity: 'cc.legal_entity_id' },
    )
    const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
    if (!rows[0]) throw new NotFoundException('site and commercial contract are not related')
  }
}
