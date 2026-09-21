import type {
  CreateIdentifierInput,
  PersonIdentifierRow,
  UpdateIdentifierValidityInput,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { createAuditWriter } from '../audit/index.js'
import type { ScopeContext } from '../iam/index.js'
import type { IdentifierService } from './index.js'
import {
  insertIdentifier,
  listIdentifiersFor,
  listIdentifiersForPage,
  mapIdentifierRow,
  readIdentifierRowOrThrow,
  updateIdentifierValidity,
} from './identifier.repository.js'

/**
 * `IdentifierService` — the four parallel chains (P1-T05, spec §1.2, migration 0103).
 *
 * `create()` and `updateValidity()` let `person_identifier_one_live_owner`'s
 * exclusion violation (SQLSTATE `23P01`) surface un-translated on a live duplicate
 * within the same `(kind, value, scope, period)` — 0103's own comment on the
 * constraint, and `a01-four-id-chains.spec.ts`'s own probes assert the SQLSTATE
 * directly rather than through this service. A future task may want a named
 * `DomainError` for it; none of `DOMAIN_ERROR_CODES` fits today without stretching
 * a code meant for something else, and inventing a new one is outside this file's
 * module (`packages/contracts` is untouched by P1-T05).
 */
export class PgIdentifierService implements IdentifierService {
  async listFor(personId: string, ctx: ScopeContext): Promise<PersonIdentifierRow[]> {
    const rows = await listIdentifiersFor(appPool(), personId, ctx)
    return rows.map(mapIdentifierRow)
  }

  async listForPage(
    personId: string,
    ctx: ScopeContext,
    page: { limit: number; offset: number },
  ): Promise<{ rows: PersonIdentifierRow[]; total_row_count: number; totals: { live_count: number } }> {
    const result = await listIdentifiersForPage(appPool(), personId, ctx, page)
    return {
      rows: result.rows.map(mapIdentifierRow),
      total_row_count: result.totalRowCount,
      totals: { live_count: result.liveCount },
    }
  }

  async create(
    personId: string,
    input: CreateIdentifierInput,
    ctx: ScopeContext,
  ): Promise<PersonIdentifierRow> {
    return inTransaction(async (tx) => {
      const id = await insertIdentifier(tx, {
        personId,
        kind: input.kind,
        value: input.value,
        scopeDeviceSerial: input.scope_device_serial,
        scopeSiteId: input.scope_site_id,
        validFrom: input.valid_from,
        validTo: input.valid_to,
        source: input.source,
        createdBy: ctx.principal.userAccountId,
      })
      const row = await readIdentifierRowOrThrow(tx, id)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'identifier',
        entityId: id,
        action: 'create',
        before: null,
        after: mapIdentifierRow(row),
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return mapIdentifierRow(row)
    })
  }

  async updateValidity(
    id: string,
    input: UpdateIdentifierValidityInput,
    ctx: ScopeContext,
  ): Promise<PersonIdentifierRow> {
    return inTransaction(async (tx) => {
      const before = await readIdentifierRowOrThrow(tx, id)
      await updateIdentifierValidity(tx, id, input.valid_from, input.valid_to)
      const after = await readIdentifierRowOrThrow(tx, id)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'identifier',
        entityId: id,
        action: 'update',
        before: mapIdentifierRow(before),
        after: mapIdentifierRow(after),
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return mapIdentifierRow(after)
    })
  }
}
