import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CreateIdentifierInput,
  type CreatedIdentifierRow,
  type PersonIdentifierRow,
  type UpdateIdentifierValidityInput,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { createAuditWriter } from '../audit/index.js'
import type { ScopeContext } from '../iam/index.js'
import type { IdentifierService } from './index.js'
import { reprocessAfterBadgeMapped } from './onboarding/badge-mapped-hooks.js'
import { closeCoveredOpenBadgeSightings } from './onboarding/unresolved-badge.service.js'
import {
  insertIdentifier,
  assertIdentifierWriteAllowed,
  listIdentifiersFor,
  listIdentifiersForPage,
  mapIdentifierRow,
  readIdentifierRowOrThrow,
  updateIdentifierValidity,
} from './identifier.repository.js'
import { readPersonRowOrThrow } from './person.repository.js'
import { assertNoClosedPeriodOver } from './closed-period-guard.js'

type ValidityWindow = { from: string; to: string | null }

/** The exact days in `window` absent from `other`, preserving half-open boundaries. */
function subtractWindow(window: ValidityWindow, other: ValidityWindow): ValidityWindow[] {
  if ((window.to !== null && window.to <= other.from) ||
      (other.to !== null && other.to <= window.from)) return [window]
  const pieces: ValidityWindow[] = []
  if (window.from < other.from) pieces.push({ from: window.from, to: other.from })
  if (other.to !== null && (window.to === null || other.to < window.to)) {
    pieces.push({ from: other.to > window.from ? other.to : window.from, to: window.to })
  }
  return pieces
}

/**
 * `IdentifierService` — the four parallel chains (P1-T05, spec §1.2, migration 0103).
 *
 * Resolver-visible writes are checked against the resolver's specificity order before the
 * database insert: overlapping rows at the same tier conflict, while a device exception may
 * coexist with a site default. Same-kind exclusions remain the database backstop, and both
 * paths return the same named `IdentifierConflict` refusal.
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
    requestId = '',
  ): Promise<CreatedIdentifierRow> {
    const row = await inTransaction(async (tx) => {
      // FR-EMP-8, as E-4's sighting map already refuses it (unresolved-badge.service.ts): a
      // badge the resolver matches must not attribute punches to a person nobody approved.
      // Only the resolver's kinds — the job-number chain is not a badge.
      if (input.kind === 'client_badge' || input.kind === 'biotime_id') {
        const person = await readPersonRowOrThrow(tx, personId)
        if (person.status === 'draft' || person.status === 'archived') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'لا يمكن ربط بصمة بشخص مسودة أو مؤرشف',
            messageEn: `person ${personId} is ${person.status} and cannot take a badge`,
            details: { person_id: personId, status: person.status },
          })
        }
      }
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

      await closeCoveredOpenBadgeSightings(tx, row, ctx.principal.userAccountId)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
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

      return row
    })

    // AFTER the commit (`badge-mapped-hooks.ts`): a resolver kind re-resolves the punches it
    // now covers at once; any other kind answers an empty outcome without running anything.
    const reprocess = await reprocessAfterBadgeMapped({
      identifier: row,
      actor: {
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? '',
        realm: ctx.principal.realm,
        requestId,
      },
    })
    return { ...mapIdentifierRow(row), reprocess }
  }

  async updateValidity(
    id: string,
    input: UpdateIdentifierValidityInput,
    ctx: ScopeContext,
  ): Promise<PersonIdentifierRow> {
    return inTransaction(async (tx) => {
      const before = await readIdentifierRowOrThrow(tx, id)
      // A changed badge window can reassign punches on replay. Guard only dates whose
      // resolver answer changes, intersected with the person's dated contracts.
      // A closed month after a contract ended cannot be affected by that contract.
      const oldWindow = { from: before.valid_from, to: before.valid_to }
      const newWindow = { from: input.valid_from, to: input.valid_to }
      const changed = [
        ...subtractWindow(oldWindow, newWindow),
        ...subtractWindow(newWindow, oldWindow),
      ]
      for (const window of changed) {
        const { rows } = await tx.query<{
          department_id: string
          effective_from: string
          effective_to: string | null
        }>(
          `SELECT DISTINCT department_id, effective_from::text AS effective_from,
                  effective_to::text AS effective_to
             FROM employment_contract
            WHERE person_id = $1 AND department_id IS NOT NULL
              AND ($3::date IS NULL OR effective_from < $3::date)
              AND (effective_to IS NULL OR effective_to > $2::date)`,
          [before.person_id, window.from, window.to],
        )
        for (const contract of rows) {
          const from = contract.effective_from > window.from ? contract.effective_from : window.from
          const to = contract.effective_to !== null &&
            (window.to === null || contract.effective_to < window.to)
            ? contract.effective_to : window.to
          await assertNoClosedPeriodOver(tx, [contract.department_id], from, to)
        }
      }
      await assertIdentifierWriteAllowed(tx, {
        personId: before.person_id,
        kind: before.kind,
        value: before.value,
        scopeDeviceSerial: before.scope_device_serial,
        scopeSiteId: before.scope_site_id,
        validFrom: input.valid_from,
        validTo: input.valid_to,
      }, id)
      await updateIdentifierValidity(tx, id, input.valid_from, input.valid_to)
      const after = await readIdentifierRowOrThrow(tx, id)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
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
